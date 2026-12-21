import { describe, it, expect } from "vitest";
import { mkdtemp, writeFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import {
  detectDuplicateCode,
  detectDuplicateCodeInRepo,
} from "./duplicate-detector.js";

// Bloco grande (>55 tokens, >6 linhas) reutilizado nos testes de clone.
const BIG_BLOCK = `
export function processOrders(orders, taxRate) {
  const results = [];
  let total = 0;
  for (const order of orders) {
    if (order.status === "paid" && order.amount > 100) {
      const taxed = order.amount * taxRate;
      total += taxed;
      results.push({ id: order.id, taxed: taxed, label: "ok" });
    } else if (order.status === "pending") {
      results.push({ id: order.id, taxed: 0, label: "waiting" });
    }
  }
  while (results.length > 50) {
    results.pop();
  }
  const summary = { count: results.length, total: total };
  console.log("processed", summary.count, summary.total);
  return summary;
}
`;

// Mesmo bloco com identificadores, strings e números trocados (Tipo 2).
const BIG_BLOCK_RENAMED = `
export function handleInvoices(invoices, feePercent) {
  const entries = [];
  let accumulated = 0;
  for (const invoice of invoices) {
    if (invoice.status === "settled" && invoice.amount > 999) {
      const taxed = invoice.amount * feePercent;
      accumulated += taxed;
      entries.push({ id: invoice.id, taxed: taxed, label: "done" });
    } else if (invoice.status === "open") {
      entries.push({ id: invoice.id, taxed: 42, label: "queued" });
    }
  }
  while (entries.length > 10) {
    entries.pop();
  }
  const summary = { count: entries.length, total: accumulated };
  console.log("finished", summary.count, summary.total);
  return summary;
}
`;

// Bloco menor, mas ainda acima do threshold padrão (estrutura distinta).
const SMALL_BLOCK = `
export function classify(code) {
  let label = "unknown";
  switch (code) {
    case 200:
      label = "success";
      break;
    case 404:
      label = "missing";
      break;
    case 500:
      label = "failure";
      break;
    default:
      label = "other";
      break;
  }
  try {
    JSON.parse(label);
  } catch (error) {
    label = "fallback";
  }
  return label.toUpperCase().trim();
}
`;

const SMALL_SNIPPET = `
function greet(name) {
  const message = "hello " + name;
  return message.trim();
}
`;

describe("duplicate-detector", () => {
  it("detecta clone exato (Tipo 1) entre dois arquivos", () => {
    const report = detectDuplicateCode([
      { path: "src/a.ts", content: `const alpha = 1;\n${BIG_BLOCK}` },
      {
        path: "src/b.ts",
        content: `const beta = 2;\nconst gamma = 3;\n${BIG_BLOCK}`,
      },
    ]);

    expect(report.totalCloneGroups).toBeGreaterThanOrEqual(1);
    const clone = report.clones[0];
    expect(clone.occurrences.map((o) => o.file).sort()).toEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
    expect(clone.tokenCount).toBeGreaterThanOrEqual(55);
    expect(clone.linesCount).toBeGreaterThanOrEqual(6);
    expect(clone.impact).toBe(clone.linesCount * clone.occurrences.length);
    expect(clone.suggestion).toContain("src/a.ts");
    expect(clone.suggestion).toContain("helper");
    for (const occurrence of clone.occurrences) {
      expect(occurrence.endLine).toBeGreaterThan(occurrence.startLine);
      expect(occurrence.tokenCount).toBe(clone.tokenCount);
    }
  });

  it("detecta clone Tipo 2 com nomes, strings e números trocados", () => {
    const report = detectDuplicateCode([
      { path: "src/orders.ts", content: BIG_BLOCK },
      { path: "src/invoices.ts", content: BIG_BLOCK_RENAMED },
    ]);

    expect(report.totalCloneGroups).toBeGreaterThanOrEqual(1);
    expect(report.clones[0].occurrences).toHaveLength(2);
    expect(report.duplicationPercentage).toBeGreaterThan(50);
  });

  it("não reporta bloco abaixo do threshold padrão", () => {
    const report = detectDuplicateCode([
      { path: "src/a.ts", content: SMALL_SNIPPET },
      { path: "src/b.ts", content: SMALL_SNIPPET },
    ]);

    expect(report.totalCloneGroups).toBe(0);
    expect(report.clones).toEqual([]);
    expect(report.duplicatedTokens).toBe(0);
    expect(report.duplicationPercentage).toBe(0);
  });

  it("respeita minTokens/minLines customizados", () => {
    const files = [
      { path: "src/a.ts", content: SMALL_SNIPPET },
      { path: "src/b.ts", content: SMALL_SNIPPET },
    ];

    const relaxed = detectDuplicateCode(files, { minTokens: 15, minLines: 3 });
    expect(relaxed.totalCloneGroups).toBeGreaterThanOrEqual(1);

    const strictLines = detectDuplicateCode(files, {
      minTokens: 15,
      minLines: 40,
    });
    expect(strictLines.totalCloneGroups).toBe(0);
  });

  it("não reporta bloco puro de imports nem de interfaces", () => {
    const imports = Array.from(
      { length: 10 },
      (_, i) => `import { value${i}, other${i} } from "./module-${i}.js";`,
    ).join("\n");
    const interfaces = Array.from(
      { length: 6 },
      (_, i) =>
        `export interface Shape${i} {\n  width: number;\n  height: number;\n  label: string;\n  visible: boolean;\n}`,
    ).join("\n");

    const report = detectDuplicateCode([
      {
        path: "src/a.ts",
        content: `${imports}\n${interfaces}\nexport const alpha = computeAlpha(1, 2);\n`,
      },
      {
        path: "src/b.ts",
        content: `${imports}\n${interfaces}\nexport const beta = computeBeta(3, 4, 5);\n`,
      },
    ]);

    expect(report.totalCloneGroups).toBe(0);
    expect(report.duplicatedTokens).toBe(0);
  });

  it("percentual é coerente com duplicatedTokens/totalTokens", () => {
    const report = detectDuplicateCode([
      { path: "src/a.ts", content: BIG_BLOCK },
      { path: "src/b.ts", content: BIG_BLOCK },
    ]);

    // Arquivos idênticos: tudo é duplicado.
    expect(report.duplicatedTokens).toBe(report.totalTokens);
    expect(report.duplicationPercentage).toBe(100);
    expect(report.totalFilesAnalyzed).toBe(2);

    const partial = detectDuplicateCode([
      { path: "src/a.ts", content: BIG_BLOCK },
      {
        path: "src/b.ts",
        content: `${BIG_BLOCK}\n${SMALL_BLOCK}\nconst unique = [1, 2, 3].map((n) => n * 7);\n`,
      },
    ]);
    const expected =
      Math.round((partial.duplicatedTokens / partial.totalTokens) * 100 * 100) /
      100;
    expect(partial.duplicationPercentage).toBe(expected);
    expect(partial.duplicationPercentage).toBeGreaterThan(0);
    expect(partial.duplicationPercentage).toBeLessThan(100);
    expect(partial.duplicatedTokens).toBeLessThanOrEqual(partial.totalTokens);
  });

  it("ordena clones por impacto decrescente", () => {
    const report = detectDuplicateCode([
      { path: "src/a.ts", content: BIG_BLOCK },
      { path: "src/b.ts", content: BIG_BLOCK_RENAMED },
      { path: "src/c.ts", content: SMALL_BLOCK },
      { path: "src/d.ts", content: SMALL_BLOCK },
    ]);

    expect(report.clones.length).toBeGreaterThanOrEqual(2);
    const impacts = report.clones.map((c) => c.impact);
    expect(impacts).toEqual([...impacts].sort((x, y) => y - x));
    // O bloco maior (mais linhas) vem primeiro.
    expect(report.clones[0].linesCount).toBeGreaterThanOrEqual(
      report.clones[1].linesCount,
    );
    expect(report.clones[0].id).toBe("clone-001");
  });

  it("arquivo único sem repetição interna não gera clone", () => {
    const report = detectDuplicateCode([
      { path: "src/only.ts", content: `${BIG_BLOCK}\n${SMALL_BLOCK}` },
    ]);

    expect(report.totalCloneGroups).toBe(0);
    expect(report.duplicationPercentage).toBe(0);
    expect(report.totalTokens).toBeGreaterThan(0);
  });

  it("detecta clone dentro do mesmo arquivo sem sobreposição", () => {
    const report = detectDuplicateCode([
      {
        path: "src/twice.ts",
        content: `${BIG_BLOCK}\nconst separator = true;\n${BIG_BLOCK}`,
      },
    ]);

    expect(report.totalCloneGroups).toBeGreaterThanOrEqual(1);
    const [first, second] = report.clones[0].occurrences;
    expect(first.file).toBe("src/twice.ts");
    expect(second.file).toBe("src/twice.ts");
    expect(second.startLine).toBeGreaterThan(first.endLine);
  });

  it("tabela de dados não vira clone de 100 ocorrências deslocadas", () => {
    // Mapa ext->linguagem: cada linha normaliza para $ID : $STR , e a
    // janela deslizante gerava ocorrências sobrepostas no mesmo arquivo.
    const rows = Array.from(
      { length: 60 },
      (_, i) => `  ext${i}: "Lang${i}",`,
    ).join("\n");
    const report = detectDuplicateCode([
      { path: "src/language.ts", content: `const EXT = {\n${rows}\n};\n` },
    ]);

    expect(report.totalCloneGroups).toBe(0);
    expect(report.duplicationPercentage).toBe(0);
  });

  it("ocorrências do mesmo grupo nunca se sobrepõem no mesmo arquivo", () => {
    const rows = Array.from(
      { length: 60 },
      (_, i) => `  ext${i}: "Lang${i}",`,
    ).join("\n");
    const report = detectDuplicateCode([
      {
        path: "src/a.ts",
        content: `${BIG_BLOCK}\nconst EXT = {\n${rows}\n};\n`,
      },
      { path: "src/b.ts", content: BIG_BLOCK_RENAMED },
    ]);

    expect(report.totalCloneGroups).toBeGreaterThanOrEqual(1);
    for (const clone of report.clones) {
      const byFile = new Map<string, typeof clone.occurrences>();
      for (const occ of clone.occurrences) {
        byFile.set(occ.file, [...(byFile.get(occ.file) ?? []), occ]);
      }
      for (const occs of byFile.values()) {
        const sorted = [...occs].sort((x, y) => x.startLine - y.startLine);
        for (let i = 1; i < sorted.length; i++) {
          expect(sorted[i].startLine).toBeGreaterThan(sorted[i - 1].endLine);
        }
      }
    }
  });

  it("detectDuplicateCodeInRepo lê um diretório local pelo repo-fetcher", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mrcp-duplicate-"));
    try {
      await writeFile(join(dir, "a.ts"), BIG_BLOCK, "utf-8");
      await writeFile(join(dir, "b.ts"), BIG_BLOCK_RENAMED, "utf-8");
      await writeFile(join(dir, "notes.md"), BIG_BLOCK, "utf-8");

      const report = await detectDuplicateCodeInRepo(dir);

      expect(report.repoUrl).toBe(dir);
      expect(report.totalFilesAnalyzed).toBe(2);
      expect(report.totalCloneGroups).toBeGreaterThanOrEqual(1);
      expect(report.duplicationPercentage).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
