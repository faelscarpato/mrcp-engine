/**
 * Busca soberana do MRCP (2.11.0) — só por inclusão.
 *
 * Desenho de Rafael: a IA tem busca sem abrir navegador. O MRCP descobre
 * candidatos em índices independentes (sem buscador padrão, sem chave),
 * pontua deterministicamente quais batem mais com as palavras da busca,
 * escolhe e abre os links, raspa o conteúdo de TEXTO (não código),
 * re-pontua pelo texto inteiro e entrega estruturado e econômico.
 *
 * Fontes de descoberta (índice próprio, API JSON pública):
 *  - Mwmbl:      GET https://api.mwmbl.org/search/?s=<query>
 *  - Marginalia: GET https://api2.marginalia-search.com/search?query=<q>
 *                com header `API-Key: public` (chave compartilhada de
 *                experimentação; pode responder 429 por limite global),
 *                fallback para a API antiga api.marginalia.nu/public/...
 *
 * Sem IA dentro: pontuação por palavra com decomposição visível, BM25
 * determinístico sobre o texto raspado, cache com TTL declarado e erro
 * estruturado quando as duas fontes caem — nunca lista vazia fingindo
 * sucesso, nunca HTTP 500 pelado.
 */

export type DiscoverySourceId = "mwmbl" | "marginalia";

export interface SourceStatus {
  source: DiscoverySourceId;
  status: "ok" | "error" | "rate_limited" | "timeout";
  httpStatus: number | null;
  results: number;
  durationMs: number;
  detail?: string;
}

export interface ScoreBreakdown {
  total: number;
  title: number;
  snippet: number;
  url: number;
  phraseBonus: number;
  coverage: number;
  matchedTerms: string[];
  missingTerms: string[];
}

export interface SovereignResult {
  title: string;
  url: string;
  snippet: string;
  /** Fontes de descoberta que encontraram esta URL. */
  sources: DiscoverySourceId[];
  score: ScoreBreakdown;
}

export interface CacheInfo {
  cacheHit: boolean;
  ageMs: number;
  ttlMs: number;
}

export interface WebSearchDocument {
  query: string;
  terms: string[];
  results: SovereignResult[];
  discoverySources: SourceStatus[];
  cache: CacheInfo;
  provenance: {
    engine: "sovereign-search";
    sourcesConsulted: DiscoverySourceId[];
    totalDurationMs: number;
    limits: Record<string, number>;
  };
  limitations: string[];
  timestamp: string;
  totalDurationMs: number;
}

export type PageFailureKind =
  | "login_domain_skipped"
  | "http_error"
  | "timeout"
  | "anti_bot"
  | "empty_or_js_shell"
  | "paywall_or_login"
  | "network_error";

export interface ScrapedSource {
  url: string;
  title: string;
  ok: boolean;
  failure?: {
    kind: PageFailureKind;
    detail: string;
    httpStatus: number | null;
  };
  /** Score de descoberta (título/trecho/URL) que escolheu esta página. */
  discoveryScore: ScoreBreakdown;
  /** BM25 sobre o texto completo raspado (0 quando a raspagem falhou). */
  textScore: number;
  matchedTerms: string[];
  excerpts: string[];
  text: string;
  wordCount: number;
  truncated: boolean;
  estimatedTokens: number;
  durationMs: number;
}

export interface SmartSearchDocument {
  query: string;
  terms: string[];
  executive: {
    sourcesDiscovered: number;
    pagesScrapedOk: number;
    pagesFailed: number;
    attempts: number;
    estimatedTokensTotal: number;
    tokenEstimateMethod: string;
    bestSourceUrl: string | null;
  };
  topFindings: Array<{ url: string; title: string; textScore: number }>;
  results: SovereignResult[];
  sources: ScrapedSource[];
  discoverySources: SourceStatus[];
  unknownUrls: string[];
  cache: CacheInfo;
  provenance: {
    engine: "sovereign-search";
    sourcesConsulted: DiscoverySourceId[];
    totalDurationMs: number;
    limits: Record<string, number>;
  };
  limitations: string[];
  timestamp: string;
  totalDurationMs: number;
}

/** Erro estruturado: as duas fontes de descoberta caíram. */
export class SovereignSearchError extends Error {
  readonly code = "SEARCH_SOURCES_UNAVAILABLE" as const;
  readonly sources: SourceStatus[];
  constructor(message: string, sources: SourceStatus[]) {
    super(message);
    this.name = "SovereignSearchError";
    this.sources = sources;
  }
}

export interface SovereignSearchOptions {
  maxResults?: number;
  /** topN do smart search (padrão 3, teto 8). */
  topN?: number;
  minScore?: number;
  sourceTimeoutMs?: number;
  pageTimeoutMs?: number;
  cacheTtlMs?: number;
  /** Injetável para testes; padrão é o fetch global. */
  fetchImpl?: typeof fetch;
  /** Relógio injetável para testes de TTL. */
  now?: () => number;
}

const DEFAULTS = {
  maxResults: 20,
  topN: 3,
  maxTopN: 8,
  sourceTimeoutMs: 9000,
  marginaliaFallbackTimeoutMs: 5000,
  pageTimeoutMs: 8000,
  cacheTtlMs: 10 * 60 * 1000,
  maxPageChars: 12000,
  maxHtmlBytes: 2_000_000,
};

const LOGIN_DOMAINS = [
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "threads.com",
  "threads.net",
  "youtube.com",
];

const STOPWORDS = new Set([
  // PT
  "o",
  "a",
  "os",
  "as",
  "um",
  "uma",
  "uns",
  "umas",
  "de",
  "do",
  "da",
  "dos",
  "das",
  "em",
  "no",
  "na",
  "nos",
  "nas",
  "por",
  "para",
  "com",
  "sem",
  "que",
  "como",
  "e",
  "ou",
  "mas",
  "se",
  "ate",
  "sobre",
  "ao",
  "aos",
  "qual",
  "quais",
  "onde",
  "quando",
  "isso",
  "esse",
  "essa",
  "este",
  "esta",
  // EN
  "the",
  "an",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "with",
  "how",
  "what",
  "why",
  "when",
  "where",
  "is",
  "are",
  "be",
  "by",
  "at",
  "from",
  "this",
  "that",
  "it",
  "as",
]);

export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractSearchTerms(query: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const word of normalizeSearchText(query).split(" ")) {
    if (word.length > 1 && !STOPWORDS.has(word) && !seen.has(word)) {
      seen.add(word);
      terms.push(word);
    }
  }
  return terms;
}

/** URL normalizada para dedupe: sem www, sem tracking, sem barra final. */
export function normalizeUrlForDedupe(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    url.hostname = url.hostname.replace(/^www\./, "").toLowerCase();
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|source$)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const qs = url.searchParams.toString();
    return `${url.protocol}//${url.hostname}${path}${qs ? `?${qs}` : ""}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

/**
 * Pontuação determinística por palavra, com decomposição visível.
 * Pesos por campo: título 3, URL 2, trecho 1; frase exata no título +5,
 * no trecho +3. Cobertura = termos encontrados / termos da consulta.
 */
export function scoreCandidate(
  query: string,
  terms: string[],
  candidate: { title: string; url: string; snippet: string },
): ScoreBreakdown {
  const normTitle = normalizeSearchText(candidate.title);
  const normUrl = normalizeSearchText(candidate.url);
  const normSnippet = normalizeSearchText(candidate.snippet);
  const phrase = normalizeSearchText(query);
  let title = 0;
  let url = 0;
  let snippet = 0;
  const matched: string[] = [];
  for (const term of terms) {
    let hit = false;
    if (normTitle.includes(term)) {
      title += 3;
      hit = true;
    }
    if (normUrl.includes(term)) {
      url += 2;
      hit = true;
    }
    if (normSnippet.includes(term)) {
      snippet += 1;
      hit = true;
    }
    if (hit) matched.push(term);
  }
  let phraseBonus = 0;
  if (phrase.length > 2 && terms.length > 1) {
    if (normTitle.includes(phrase)) phraseBonus += 5;
    if (normSnippet.includes(phrase)) phraseBonus += 3;
  }
  const total = title + url + snippet + phraseBonus;
  return {
    total,
    title,
    snippet,
    url,
    phraseBonus,
    coverage: terms.length
      ? Number((matched.length / terms.length).toFixed(2))
      : 0,
    matchedTerms: matched,
    missingTerms: terms.filter((t) => !matched.includes(t)),
  };
}

function segmentsToText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) =>
        part && typeof part === "object" && "value" in part
          ? String((part as { value: unknown }).value ?? "")
          : String(part ?? ""),
      )
      .join("");
  }
  return "";
}

interface RawCandidate {
  title: string;
  url: string;
  snippet: string;
  source: DiscoverySourceId;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function classifySourceError(
  source: DiscoverySourceId,
  err: unknown,
  startedAt: number,
  now: () => number,
): SourceStatus {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : String(err);
  const isTimeout = name === "AbortError" || /abort|timeout/i.test(message);
  return {
    source,
    status: isTimeout ? "timeout" : "error",
    httpStatus: null,
    results: 0,
    durationMs: now() - startedAt,
    detail: message,
  };
}

async function discoverMwmbl(
  query: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => number,
): Promise<{ candidates: RawCandidate[]; status: SourceStatus }> {
  const startedAt = now();
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `https://api.mwmbl.org/search/?s=${encodeURIComponent(query)}`,
      { headers: { Accept: "application/json" } },
      timeoutMs,
    );
    if (!res.ok) {
      return {
        candidates: [],
        status: {
          source: "mwmbl",
          status: res.status === 429 ? "rate_limited" : "error",
          httpStatus: res.status,
          results: 0,
          durationMs: now() - startedAt,
          detail: `HTTP ${res.status}`,
        },
      };
    }
    const data: unknown = await res.json();
    const list = Array.isArray(data) ? data : [];
    const candidates: RawCandidate[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const url = typeof rec.url === "string" ? rec.url : "";
      if (!url.startsWith("http")) continue;
      candidates.push({
        url,
        title: segmentsToText(rec.title).trim() || url,
        snippet: segmentsToText(rec.extract).trim(),
        source: "mwmbl",
      });
    }
    return {
      candidates,
      status: {
        source: "mwmbl",
        status: "ok",
        httpStatus: res.status,
        results: candidates.length,
        durationMs: now() - startedAt,
      },
    };
  } catch (err) {
    return {
      candidates: [],
      status: classifySourceError("mwmbl", err, startedAt, now),
    };
  }
}

function parseMarginalia(data: unknown): RawCandidate[] {
  const list =
    data &&
    typeof data === "object" &&
    Array.isArray((data as { results?: unknown }).results)
      ? (data as { results: unknown[] }).results
      : Array.isArray(data)
        ? data
        : [];
  const candidates: RawCandidate[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = typeof rec.url === "string" ? rec.url : "";
    if (!url.startsWith("http")) continue;
    candidates.push({
      url,
      title: segmentsToText(rec.title).trim() || url,
      snippet: segmentsToText(
        rec.description ?? rec.snippet ?? rec.extract,
      ).trim(),
      source: "marginalia",
    });
  }
  return candidates;
}

async function discoverMarginalia(
  query: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => number,
): Promise<{ candidates: RawCandidate[]; status: SourceStatus }> {
  const startedAt = now();
  let primaryDetail = "";
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `https://api2.marginalia-search.com/search?query=${encodeURIComponent(query)}&count=20`,
      { headers: { Accept: "application/json", "API-Key": "public" } },
      timeoutMs,
    );
    if (res.ok) {
      const candidates = parseMarginalia(await res.json());
      return {
        candidates,
        status: {
          source: "marginalia",
          status: "ok",
          httpStatus: res.status,
          results: candidates.length,
          durationMs: now() - startedAt,
        },
      };
    }
    primaryDetail = `api2 HTTP ${res.status}${res.status === 429 ? " (limite da chave public compartilhada)" : ""}`;
    if (res.status !== 429 && res.status < 500) {
      return {
        candidates: [],
        status: {
          source: "marginalia",
          status: "error",
          httpStatus: res.status,
          results: 0,
          durationMs: now() - startedAt,
          detail: primaryDetail,
        },
      };
    }
  } catch (err) {
    primaryDetail = err instanceof Error ? err.message : String(err);
  }
  // Fallback: API antiga sem header. Timeout curto e declarado — se ela
  // também cair, o status carrega os dois erros, sem fingir sucesso.
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `https://api.marginalia.nu/public/search/${encodeURIComponent(query)}?count=20`,
      { headers: { Accept: "application/json" } },
      Math.min(timeoutMs, DEFAULTS.marginaliaFallbackTimeoutMs),
    );
    if (!res.ok) throw new Error(`api antiga HTTP ${res.status}`);
    const candidates = parseMarginalia(await res.json());
    return {
      candidates,
      status: {
        source: "marginalia",
        status: "ok",
        httpStatus: res.status,
        results: candidates.length,
        durationMs: now() - startedAt,
        detail: `fallback api antiga após: ${primaryDetail}`,
      },
    };
  } catch (err) {
    const fallbackDetail = err instanceof Error ? err.message : String(err);
    const rateLimited = /429/.test(primaryDetail);
    return {
      candidates: [],
      status: {
        source: "marginalia",
        status: rateLimited
          ? "rate_limited"
          : /abort|timeout/i.test(fallbackDetail)
            ? "timeout"
            : "error",
        httpStatus: rateLimited ? 429 : null,
        results: 0,
        durationMs: now() - startedAt,
        detail: `${primaryDetail}; fallback: ${fallbackDetail}`,
      },
    };
  }
}

// --- Cache em memória com TTL declarado ---
interface CacheEntry {
  storedAt: number;
  ttlMs: number;
  value: unknown;
}
const memoryCache = new Map<string, CacheEntry>();

export function clearSovereignSearchCache(): void {
  memoryCache.clear();
}

function cacheGet<T>(
  key: string,
  now: () => number,
): { value: T; info: CacheInfo } | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  const ageMs = now() - entry.storedAt;
  if (ageMs > entry.ttlMs) {
    memoryCache.delete(key);
    return null;
  }
  return {
    value: structuredClone(entry.value) as T,
    info: { cacheHit: true, ageMs, ttlMs: entry.ttlMs },
  };
}

function cacheSet(
  key: string,
  value: unknown,
  ttlMs: number,
  now: () => number,
): void {
  if (ttlMs <= 0) return;
  memoryCache.set(key, {
    storedAt: now(),
    ttlMs,
    value: structuredClone(value),
  });
}

async function discover(
  query: string,
  options: Required<
    Pick<SovereignSearchOptions, "maxResults" | "sourceTimeoutMs">
  > & {
    fetchImpl: typeof fetch;
    now: () => number;
  },
): Promise<{
  results: SovereignResult[];
  sources: SourceStatus[];
  terms: string[];
}> {
  const terms = extractSearchTerms(query);
  const [mwmbl, marginalia] = await Promise.all([
    discoverMwmbl(
      query,
      options.fetchImpl,
      options.sourceTimeoutMs,
      options.now,
    ),
    discoverMarginalia(
      query,
      options.fetchImpl,
      options.sourceTimeoutMs,
      options.now,
    ),
  ]);
  const sources = [mwmbl.status, marginalia.status];
  const anyOk = sources.some((s) => s.status === "ok");
  if (!anyOk) {
    throw new SovereignSearchError(
      `Busca soberana indisponível: nenhuma fonte de descoberta respondeu (${sources
        .map(
          (s) => `${s.source}: ${s.status}${s.detail ? ` — ${s.detail}` : ""}`,
        )
        .join("; ")}).`,
      sources,
    );
  }
  const byUrl = new Map<string, SovereignResult>();
  for (const candidate of [...mwmbl.candidates, ...marginalia.candidates]) {
    const key = normalizeUrlForDedupe(candidate.url);
    const existing = byUrl.get(key);
    if (existing) {
      if (!existing.sources.includes(candidate.source)) {
        existing.sources.push(candidate.source);
      }
      if (candidate.snippet.length > existing.snippet.length) {
        existing.snippet = candidate.snippet;
      }
      continue;
    }
    byUrl.set(key, {
      title: candidate.title,
      url: candidate.url,
      snippet: candidate.snippet,
      sources: [candidate.source],
      score: scoreCandidate(query, terms, candidate),
    });
  }
  const results = [...byUrl.values()]
    .map((r) => ({ ...r, score: scoreCandidate(query, terms, r) }))
    .sort(
      (a, b) =>
        b.score.total - a.score.total || b.sources.length - a.sources.length,
    )
    .slice(0, options.maxResults);
  if (results.length === 0 && terms.length > 2) {
    // Índices independentes têm cobertura menor (ex.: português técnico):
    // uma retentativa determinística com os 2 primeiros termos, declarada
    // no status das fontes, em vez de devolver vazio de primeira.
    const shorter = terms.slice(0, 2).join(" ");
    const retry = await discover(shorter, options);
    for (const status of sources) {
      status.detail = `${status.detail ? `${status.detail}; ` : ""}consulta original sem resultados; retentativa com "${shorter}"`;
    }
    return { results: retry.results, sources, terms };
  }
  return { results, sources, terms };
}

function resolveOptions(options: SovereignSearchOptions) {
  return {
    maxResults: Math.min(
      Math.max(options.maxResults ?? DEFAULTS.maxResults, 1),
      50,
    ),
    topN: Math.min(
      Math.max(options.topN ?? DEFAULTS.topN, 1),
      DEFAULTS.maxTopN,
    ),
    minScore: options.minScore ?? 0,
    sourceTimeoutMs: options.sourceTimeoutMs ?? DEFAULTS.sourceTimeoutMs,
    pageTimeoutMs: options.pageTimeoutMs ?? DEFAULTS.pageTimeoutMs,
    cacheTtlMs: options.cacheTtlMs ?? DEFAULTS.cacheTtlMs,
    fetchImpl: options.fetchImpl ?? fetch,
    now: options.now ?? Date.now,
  };
}

export async function sovereignWebSearch(
  query: string,
  options: SovereignSearchOptions = {},
): Promise<WebSearchDocument> {
  const opts = resolveOptions(options);
  const startedAt = opts.now();
  const cacheKey = `web:${normalizeSearchText(query)}:${opts.maxResults}`;
  const cached = cacheGet<WebSearchDocument>(cacheKey, opts.now);
  if (cached) return { ...cached.value, cache: cached.info };

  const { results, sources, terms } = await discover(query, opts);
  const duration = opts.now() - startedAt;
  const doc: WebSearchDocument = {
    query,
    terms,
    results,
    discoverySources: sources,
    cache: { cacheHit: false, ageMs: 0, ttlMs: opts.cacheTtlMs },
    provenance: {
      engine: "sovereign-search",
      sourcesConsulted: ["mwmbl", "marginalia"],
      totalDurationMs: duration,
      limits: {
        maxResults: opts.maxResults,
        sourceTimeoutMs: opts.sourceTimeoutMs,
      },
    },
    limitations: sources
      .filter((s) => s.status !== "ok")
      .map(
        (s) =>
          `Fonte ${s.source} não respondeu (${s.status}${s.detail ? `: ${s.detail}` : ""}); resultados vêm da(s) outra(s) fonte(s).`,
      ),
    timestamp: new Date(opts.now()).toISOString(),
    totalDurationMs: duration,
  };
  cacheSet(cacheKey, doc, opts.cacheTtlMs, opts.now);
  return doc;
}

// --- Scrape de texto (não código) ---
async function loadCheerio(): Promise<any> {
  try {
    const mod = await import("cheerio");
    return (mod as { default?: unknown }).default ?? mod;
  } catch {
    return null;
  }
}

export async function extractTextFromHtml(
  html: string,
  fallbackTitle: string,
): Promise<{ title: string; text: string }> {
  const cheerio = await loadCheerio();
  if (cheerio) {
    const $ = cheerio.load(html);
    $(
      "script, style, nav, footer, header, aside, iframe, noscript, svg, form, button, code, pre",
    ).remove();
    const title = $("title").text().trim() || fallbackTitle;
    const main = $("main, article").first();
    const raw = (main.length ? main.text() : $("body").text()) || "";
    return { title, text: raw.replace(/\s+/g, " ").trim() };
  }
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
    .replace(/<code[\s\S]*?<\/code>/gi, " ")
    .replace(/<pre[\s\S]*?<\/pre>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return {
    title: titleMatch
      ? titleMatch[1].replace(/<[^>]+>/g, "").trim()
      : fallbackTitle,
    text,
  };
}

const PAYWALL_MARKERS =
  /paywall|subscribe to (read|continue)|assin(e|atura) para (ler|continuar)|sign in to continue|faça login para continuar/i;
const CHALLENGE_MARKERS =
  /anomaly|unusual traffic|are you a robot|captcha|challenge-form|just a moment/i;

function isLoginDomain(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return LOGIN_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

async function scrapeCandidate(
  candidate: SovereignResult,
  opts: ReturnType<typeof resolveOptions>,
): Promise<Omit<ScrapedSource, "textScore" | "matchedTerms" | "excerpts">> {
  const startedAt = opts.now();
  const base = {
    url: candidate.url,
    title: candidate.title,
    discoveryScore: candidate.score,
    text: "",
    wordCount: 0,
    truncated: false,
    estimatedTokens: 0,
  };
  if (isLoginDomain(candidate.url)) {
    return {
      ...base,
      ok: false,
      failure: {
        kind: "login_domain_skipped",
        detail: "Domínio exige login; raspagem pulada deterministicamente.",
        httpStatus: null,
      },
      durationMs: opts.now() - startedAt,
    };
  }
  let res: Response;
  try {
    res = await fetchWithTimeout(
      opts.fetchImpl,
      candidate.url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        },
      },
      opts.pageTimeoutMs,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout =
      (err instanceof Error && err.name === "AbortError") ||
      /abort|timeout/i.test(message);
    return {
      ...base,
      ok: false,
      failure: {
        kind: isTimeout ? "timeout" : "network_error",
        detail: message,
        httpStatus: null,
      },
      durationMs: opts.now() - startedAt,
    };
  }
  let html: string;
  try {
    html = (await res.text()).slice(0, DEFAULTS.maxHtmlBytes);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...base,
      ok: false,
      failure: {
        kind: /abort|timeout|terminated/i.test(message)
          ? "timeout"
          : "network_error",
        detail: `Falha ao ler o corpo da página: ${message}`,
        httpStatus: res.status,
      },
      durationMs: opts.now() - startedAt,
    };
  }
  if (
    res.status === 202 ||
    res.status === 403 ||
    res.status === 429 ||
    CHALLENGE_MARKERS.test(html)
  ) {
    return {
      ...base,
      ok: false,
      failure: {
        kind: "anti_bot",
        detail: `Alvo bloqueou a raspagem (HTTP ${res.status}).`,
        httpStatus: res.status,
      },
      durationMs: opts.now() - startedAt,
    };
  }
  if (!res.ok) {
    return {
      ...base,
      ok: false,
      failure: {
        kind: "http_error",
        detail: `HTTP ${res.status}`,
        httpStatus: res.status,
      },
      durationMs: opts.now() - startedAt,
    };
  }
  const { title, text } = await extractTextFromHtml(html, candidate.title);
  if (text.length < 200) {
    return {
      ...base,
      title,
      ok: false,
      failure: {
        kind: PAYWALL_MARKERS.test(html)
          ? "paywall_or_login"
          : "empty_or_js_shell",
        detail: `Texto extraído com ${text.length} caracteres (< 200): página provavelmente monta via JavaScript ou exige login/paywall.`,
        httpStatus: res.status,
      },
      durationMs: opts.now() - startedAt,
    };
  }
  const truncated = text.length > DEFAULTS.maxPageChars;
  const kept = truncated ? text.slice(0, DEFAULTS.maxPageChars) : text;
  return {
    ...base,
    title,
    ok: true,
    text: kept,
    wordCount: kept.split(" ").length,
    truncated,
    estimatedTokens: Math.ceil(kept.length / 4),
    durationMs: opts.now() - startedAt,
  };
}

/** BM25 simples e determinístico sobre os textos raspados. */
export function bm25Scores(terms: string[], documents: string[]): number[] {
  const tokenized = documents.map((doc) =>
    normalizeSearchText(doc)
      .split(" ")
      .filter((w) => w.length > 1),
  );
  const avgLen =
    tokenized.reduce((sum, doc) => sum + doc.length, 0) /
    Math.max(tokenized.length, 1);
  const k1 = 1.5;
  const b = 0.75;
  return tokenized.map((doc) => {
    if (doc.length === 0 || terms.length === 0) return 0;
    const freq = new Map<string, number>();
    for (const word of doc) freq.set(word, (freq.get(word) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const tf = freq.get(term) ?? 0;
      if (tf === 0) continue;
      const df = tokenized.filter((d) => d.includes(term)).length;
      const idf = Math.log(1 + (tokenized.length - df + 0.5) / (df + 0.5));
      score +=
        (idf * (tf * (k1 + 1))) /
        (tf + k1 * (1 - b + (b * doc.length) / Math.max(avgLen, 1)));
    }
    return Number(score.toFixed(3));
  });
}

function extractExcerpts(text: string, terms: string[], max = 3): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.length > 40);
  const scored = sentences
    .map((sentence) => {
      const norm = normalizeSearchText(sentence);
      const hits = terms.filter((t) => norm.includes(t)).length;
      return { sentence, hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  const seen = new Set<string>();
  const excerpts: string[] = [];
  for (const { sentence } of scored) {
    const trimmed = sentence.trim().slice(0, 320);
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    excerpts.push(trimmed);
    if (excerpts.length >= max) break;
  }
  return excerpts;
}

export async function sovereignSmartSearch(
  query: string,
  options: SovereignSearchOptions = {},
): Promise<SmartSearchDocument> {
  const opts = resolveOptions(options);
  const startedAt = opts.now();
  const cacheKey = `smart:${normalizeSearchText(query)}:${opts.topN}:${opts.minScore}:${opts.maxResults}`;
  const cached = cacheGet<SmartSearchDocument>(cacheKey, opts.now);
  if (cached) return { ...cached.value, cache: cached.info };

  const { results, sources, terms } = await discover(query, opts);
  const eligible = results.filter((r) => r.score.total >= opts.minScore);
  const maxAttempts = Math.min(
    eligible.length,
    Math.max(opts.topN * 3, opts.topN),
    12,
  );

  const scraped: Array<
    Omit<ScrapedSource, "textScore" | "matchedTerms" | "excerpts">
  > = [];
  let attempts = 0;
  // Lotes determinísticos: abre os melhores; se falharem, tenta os próximos
  // candidatos até completar topN páginas boas ou bater o teto de tentativas.
  while (
    scraped.filter((p) => p.ok).length < opts.topN &&
    attempts < maxAttempts
  ) {
    const batchSize = Math.min(
      opts.topN - scraped.filter((p) => p.ok).length,
      maxAttempts - attempts,
    );
    const batch = eligible.slice(attempts, attempts + batchSize);
    attempts += batch.length;
    scraped.push(
      ...(await Promise.all(batch.map((c) => scrapeCandidate(c, opts)))),
    );
  }

  const okPages = scraped.filter((p) => p.ok);
  const scores = bm25Scores(
    terms,
    okPages.map((p) => p.text),
  );
  let okIndex = 0;
  const pages: ScrapedSource[] = scraped.map((page) => {
    if (!page.ok)
      return { ...page, textScore: 0, matchedTerms: [], excerpts: [] };
    const textScore = scores[okIndex++] ?? 0;
    const norm = normalizeSearchText(page.text);
    return {
      ...page,
      textScore,
      matchedTerms: terms.filter((t) => norm.includes(t)),
      excerpts: extractExcerpts(page.text, terms),
    };
  });
  pages.sort(
    (a, b) => Number(b.ok) - Number(a.ok) || b.textScore - a.textScore,
  );

  // Guarda de proveniência: toda URL entregue existe nas fontes descobertas.
  const discoveredUrls = new Set(
    results.map((r) => normalizeUrlForDedupe(r.url)),
  );
  const unknownUrls = pages
    .map((p) => p.url)
    .filter((url) => !discoveredUrls.has(normalizeUrlForDedupe(url)));

  const duration = opts.now() - startedAt;
  const estimatedTokensTotal = pages.reduce(
    (sum, p) => sum + p.estimatedTokens,
    0,
  );
  const limitations: string[] = sources
    .filter((s) => s.status !== "ok")
    .map(
      (s) =>
        `Fonte ${s.source} não respondeu (${s.status}${s.detail ? `: ${s.detail}` : ""}).`,
    );
  if (okPages.length === 0) {
    limitations.push(
      "Nenhuma página pôde ser raspada; o documento traz só os resultados de descoberta (título/trecho), sem texto completo.",
    );
  }
  const bestPage = pages.find((p) => p.ok);
  if (
    bestPage &&
    terms.length > 0 &&
    bestPage.matchedTerms.length < Math.ceil(terms.length / 2)
  ) {
    limitations.push(
      `Relevância fraca: a melhor página raspada casa ${bestPage.matchedTerms.length} de ${terms.length} termos da consulta. Índices independentes têm cobertura menor, especialmente em português técnico; confira as fontes antes de usar.`,
    );
  }
  if (pages.some((p) => p.truncated)) {
    limitations.push(
      `Texto por página limitado a ${DEFAULTS.maxPageChars} caracteres; páginas truncadas estão marcadas com truncated: true.`,
    );
  }

  const doc: SmartSearchDocument = {
    query,
    terms,
    executive: {
      sourcesDiscovered: results.length,
      pagesScrapedOk: okPages.length,
      pagesFailed: pages.length - okPages.length,
      attempts,
      estimatedTokensTotal,
      tokenEstimateMethod: "ceil(caracteres do texto entregue / 4)",
      bestSourceUrl: pages.find((p) => p.ok)?.url ?? null,
    },
    topFindings: pages
      .filter((p) => p.ok)
      .slice(0, 5)
      .map((p) => ({ url: p.url, title: p.title, textScore: p.textScore })),
    results,
    sources: pages,
    discoverySources: sources,
    unknownUrls,
    cache: { cacheHit: false, ageMs: 0, ttlMs: opts.cacheTtlMs },
    provenance: {
      engine: "sovereign-search",
      sourcesConsulted: ["mwmbl", "marginalia"],
      totalDurationMs: duration,
      limits: {
        maxResults: opts.maxResults,
        topN: opts.topN,
        maxAttempts,
        sourceTimeoutMs: opts.sourceTimeoutMs,
        pageTimeoutMs: opts.pageTimeoutMs,
        maxPageChars: DEFAULTS.maxPageChars,
      },
    },
    limitations,
    timestamp: new Date(opts.now()).toISOString(),
    totalDurationMs: duration,
  };
  cacheSet(cacheKey, doc, opts.cacheTtlMs, opts.now);
  return doc;
}
