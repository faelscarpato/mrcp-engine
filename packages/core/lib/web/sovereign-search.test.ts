import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bm25Scores,
  clearSovereignSearchCache,
  extractSearchTerms,
  extractTextFromHtml,
  normalizeUrlForDedupe,
  scoreCandidate,
  sovereignSmartSearch,
  sovereignWebSearch,
  SovereignSearchError,
} from "./sovereign-search.js";
import { applyPackOutputFormat } from "../reports/pack.js";

/** Testes sem rede real: fetch injetado com respostas gravadas em forma. */

function jsonRes(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function htmlRes(status: number, body: string): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => ({}),
    text: async () => body,
  } as unknown as Response;
}

const MWMBL_BODY = [
  {
    url: "https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html",
    title: [{ value: "TypeScript 4.9 satisfies operator", is_bold: true }],
    extract: [
      { value: "The satisfies operator checks types.", is_bold: false },
    ],
    source: "mwmbl",
  },
  {
    url: "https://exemplo.dev/typescript-satisfies?utm_source=x",
    title: [{ value: "Satisfies na prática", is_bold: false }],
    extract: [
      { value: "Guia do operador satisfies em TypeScript.", is_bold: false },
    ],
    source: "mwmbl",
  },
  {
    url: "https://www.linkedin.com/posts/typescript-satisfies",
    title: [{ value: "TypeScript satisfies", is_bold: false }],
    extract: [{ value: "Post sobre satisfies.", is_bold: false }],
    source: "mwmbl",
  },
];

const MARGINALIA_BODY = {
  results: [
    {
      url: "https://typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html/",
      title: "TypeScript 4.9",
      description:
        "Release notes with the satisfies operator explained in detail.",
    },
    {
      url: "https://blog.exemplo.dev/satisfies",
      title: "Operador satisfies",
      description: "Texto sobre TypeScript e satisfies.",
    },
  ],
};

const PAGE_HTML = `<html><head><title>Satisfies explicado</title></head><body>
<nav>menu</nav><main><h1>Operador satisfies</h1>
<p>O operador satisfies do TypeScript valida que uma expressão corresponde a um tipo sem alargar o tipo inferido da expressão declarada.</p>
<p>Ele foi introduzido no TypeScript 4.9 e ajuda em objetos de configuração tipados com segurança e precisão.</p>
<pre>const x = 1 satisfies number;</pre></main><footer>rodape</footer></body></html>`;

function discoveryFetch(marginaliaStatus = 200) {
  return vi.fn(async (url: string) => {
    if (url.includes("api.mwmbl.org")) return jsonRes(200, MWMBL_BODY);
    if (url.includes("marginalia")) {
      return marginaliaStatus === 200
        ? jsonRes(200, MARGINALIA_BODY)
        : htmlRes(marginaliaStatus, "QPM Limit Exceeded");
    }
    return htmlRes(200, PAGE_HTML);
  }) as never;
}

afterEach(() => {
  clearSovereignSearchCache();
  vi.restoreAllMocks();
});

describe("busca soberana — pontuação e termos", () => {
  it("extrai termos sem stopwords PT/EN e sem acento", () => {
    expect(extractSearchTerms("Como funciona a injeção plástica?")).toEqual([
      "funciona",
      "injecao",
      "plastica",
    ]);
    expect(extractSearchTerms("how does the satisfies operator work")).toEqual([
      "does",
      "satisfies",
      "operator",
      "work",
    ]);
  });

  it("pontua por campo com decomposição e bônus de frase", () => {
    const terms = extractSearchTerms("typescript satisfies operator");
    const score = scoreCandidate("typescript satisfies operator", terms, {
      title: "TypeScript satisfies operator guide",
      url: "https://exemplo.dev/satisfies",
      snippet: "About the operator.",
    });
    expect(score.title).toBe(9);
    expect(score.url).toBe(2);
    expect(score.snippet).toBe(1);
    expect(score.phraseBonus).toBe(5);
    expect(score.total).toBe(17);
    expect(score.coverage).toBe(1);
    expect(score.missingTerms).toEqual([]);
  });

  it("normaliza URL para dedupe (www, tracking, barra final)", () => {
    expect(
      normalizeUrlForDedupe("https://www.exemplo.dev/a/?utm_source=x#topo"),
    ).toBe(normalizeUrlForDedupe("https://exemplo.dev/a"));
  });
});

describe("busca soberana — descoberta", () => {
  it("combina as duas fontes, dedup por URL e declara fonte por resultado", async () => {
    const doc = await sovereignWebSearch("typescript satisfies operator", {
      fetchImpl: discoveryFetch(),
      cacheTtlMs: 0,
    });
    expect(doc.discoverySources.map((s) => s.status)).toEqual(["ok", "ok"]);
    const ts = doc.results.find((r) => r.url.includes("typescriptlang.org"));
    expect(ts?.sources).toEqual(["mwmbl", "marginalia"]);
    expect(doc.results[0].score.total).toBeGreaterThan(0);
    expect(doc.cache.cacheHit).toBe(false);
  });

  it("uma fonte caída (429) não derruba a busca e é declarada", async () => {
    const doc = await sovereignWebSearch("typescript satisfies operator", {
      fetchImpl: discoveryFetch(429),
      cacheTtlMs: 0,
    });
    expect(doc.results.length).toBeGreaterThan(0);
    const marg = doc.discoverySources.find((s) => s.source === "marginalia");
    expect(marg?.status).toBe("rate_limited");
    expect(doc.limitations.join(" ")).toContain("marginalia");
  });

  it("as duas fontes caídas geram erro estruturado, nunca lista vazia", async () => {
    const fetchImpl = vi.fn(async () => htmlRes(503, "fora")) as never;
    await expect(
      sovereignWebSearch("qualquer coisa", { fetchImpl, cacheTtlMs: 0 }),
    ).rejects.toMatchObject({ code: "SEARCH_SOURCES_UNAVAILABLE" });
    await expect(
      sovereignWebSearch("qualquer coisa", { fetchImpl, cacheTtlMs: 0 }),
    ).rejects.toBeInstanceOf(SovereignSearchError);
  });

  it("cache com TTL: segunda chamada bate, expira pelo relógio injetado", async () => {
    let now = 1_000_000;
    const fetchImpl = discoveryFetch();
    const opts = { fetchImpl, cacheTtlMs: 60_000, now: () => now };
    const first = await sovereignWebSearch("typescript satisfies", opts);
    const second = await sovereignWebSearch("typescript satisfies", opts);
    expect(first.cache.cacheHit).toBe(false);
    expect(second.cache.cacheHit).toBe(true);
    expect(second.cache.ttlMs).toBe(60_000);
    now += 61_000;
    const third = await sovereignWebSearch("typescript satisfies", opts);
    expect(third.cache.cacheHit).toBe(false);
  });
});

describe("busca soberana — smart search", () => {
  it("raspa texto sem código/nav/footer, re-pontua e extrai trechos", async () => {
    const doc = await sovereignSmartSearch("typescript satisfies operator", {
      fetchImpl: discoveryFetch(),
      topN: 2,
      cacheTtlMs: 0,
    });
    expect(doc.executive.pagesScrapedOk).toBe(2);
    const best = doc.sources.find((s) => s.ok);
    expect(best?.text).toContain("operador satisfies");
    expect(best?.text).not.toContain("const x");
    expect(best?.text).not.toContain("rodape");
    expect(best?.textScore).toBeGreaterThan(0);
    expect(best?.excerpts.length).toBeGreaterThan(0);
    expect(doc.unknownUrls).toEqual([]);
    expect(doc.executive.tokenEstimateMethod).toContain("/ 4");
  });

  it("pula domínio de login e tenta o próximo candidato (fallback)", async () => {
    const doc = await sovereignSmartSearch("typescript satisfies", {
      fetchImpl: discoveryFetch(),
      topN: 3,
      cacheTtlMs: 0,
    });
    const linkedin = doc.sources.find((s) => s.url.includes("linkedin.com"));
    if (linkedin) {
      expect(linkedin.ok).toBe(false);
      expect(linkedin.failure?.kind).toBe("login_domain_skipped");
    }
    expect(doc.executive.attempts).toBeGreaterThanOrEqual(3);
  });

  it("página casca JS é falha declarada, não texto inventado", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("api.mwmbl.org"))
        return jsonRes(200, MWMBL_BODY.slice(0, 1));
      if (url.includes("marginalia")) return htmlRes(429, "limite");
      return htmlRes(
        200,
        `<html><body><div id="root"></div><script src="/app.js"></script></body></html>`,
      );
    }) as never;
    const doc = await sovereignSmartSearch("typescript satisfies", {
      fetchImpl,
      topN: 1,
      cacheTtlMs: 0,
    });
    expect(doc.executive.pagesScrapedOk).toBe(0);
    expect(doc.sources[0].failure?.kind).toBe("empty_or_js_shell");
    expect(doc.limitations.join(" ")).toContain("Nenhuma página");
  });

  it("outputFormat digest/section do smart_search via pack", async () => {
    const doc = await sovereignSmartSearch("typescript satisfies operator", {
      fetchImpl: discoveryFetch(),
      topN: 2,
      cacheTtlMs: 0,
    });
    const digest = applyPackOutputFormat(
      "mrcp_web_smart_search",
      doc,
      "digest",
    ) as { outputFormat: string; sections: Array<{ id: string }> };
    expect(digest.outputFormat).toBe("digest");
    expect(digest.sections.map((s) => s.id)).toContain("sources");
    const section = applyPackOutputFormat(
      "mrcp_web_smart_search",
      doc,
      "section",
      ["executive"],
    ) as { sections: Record<string, unknown> };
    expect(Object.keys(section.sections)).toEqual(["executive"]);
  });

  it("BM25 ordena documento com mais termos relevantes primeiro", () => {
    const scores = bm25Scores(
      ["satisfies", "typescript"],
      [
        "satisfies typescript satisfies typescript operador tipos",
        "receita de bolo de chocolate com cobertura",
      ],
    );
    expect(scores[0]).toBeGreaterThan(scores[1]);
  });

  it("extractTextFromHtml remove código e navegação", async () => {
    const { text } = await extractTextFromHtml(PAGE_HTML, "fallback");
    expect(text).toContain("operador satisfies");
    expect(text).not.toContain("const x");
    expect(text).not.toContain("menu");
  });
});
