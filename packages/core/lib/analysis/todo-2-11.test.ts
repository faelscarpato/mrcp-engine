import { describe, expect, it } from "vitest";
import {
  enforceTokenBudget,
  estimateContextTokens,
  type ContextItem,
} from "./context-pack.js";
import { summarizeGitDiff } from "./diff-summarizer.js";
import { detectSpaShell } from "../web/page-cloner.js";

/** Itens ampliados da 2.11.0 (TODO 3, 9, 10), sem rede. */

function item(filePath: string, chars: number): ContextItem {
  const snippet = "x".repeat(chars);
  return {
    filePath,
    relevanceReason: "teste",
    extractedCodeSnippet: snippet,
    tokenCount: estimateContextTokens(snippet),
  };
}

describe("TODO 3 — context pruning respeita o teto", () => {
  it.each([500, 1000, 4000, 8000])(
    "teto de %i tokens é respeitado com itens grandes",
    (budget) => {
      const items = [
        item("a.ts", 20000),
        item("b.ts", 20000),
        item("c.ts", 20000),
      ];
      const {
        items: kept,
        omittedFiles,
        truncatedFiles,
      } = enforceTokenBudget(items, budget, 220);
      const total = kept.reduce((acc, i) => acc + i.tokenCount, 0);
      expect(total + 220).toBeLessThanOrEqual(budget);
      expect(omittedFiles.length + truncatedFiles.length).toBeGreaterThan(0);
    },
  );

  it("prioridade: primeiro item entra inteiro, últimos são omitidos", () => {
    const items = [item("primeiro.ts", 3800), item("segundo.ts", 3800)];
    const {
      items: kept,
      omittedFiles,
      truncatedFiles,
    } = enforceTokenBudget(items, 1200, 0);
    expect(kept[0].filePath).toBe("primeiro.ts");
    expect(kept[0].tokenCount).toBe(1000);
    // O segundo só entra truncado no restante, ou é omitido — declarado.
    expect([...omittedFiles, ...truncatedFiles]).toContain("segundo.ts");
    expect(kept.reduce((acc, i) => acc + i.tokenCount, 0)).toBeLessThanOrEqual(
      1200,
    );
  });
});

describe("TODO 9 — functionsModified só com evidência", () => {
  it("import no cabeçalho do hunk não vira função alterada", async () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,3 +1,4 @@ import { x } from './x';",
      "+const y = 1;",
      "diff --git a/src/b.ts b/src/b.ts",
      "--- a/src/b.ts",
      "+++ b/src/b.ts",
      "@@ -10,3 +10,4 @@ export function calcularTotal(itens) {",
      "+  return itens.length;",
    ].join("\n");
    const result = await summarizeGitDiff({ diffContent: diff });
    const all = result.domainChanges.flatMap((d) => d.functionsModified);
    expect(all).toContain("calcularTotal");
    expect(all.join(" ")).not.toContain("import");
    expect(result.tokenReductionPercentage).toContain("de ");
    expect(result.tokenEstimateBasis).toContain("tokens");
  });
});

describe("TODO 10 — casca de SPA vazia", () => {
  it("shell com root vazio e bundle é detectado com evidências", () => {
    const { detected, evidence } = detectSpaShell({
      html: '<html><body><div id="root"></div><script src="/assets/index-abc.js"></script></body></html>',
      bodyText: "",
      visibleSections: 0,
      links: 0,
      images: 0,
      externalScripts: ["/assets/index-abc.js"],
    });
    expect(detected).toBe(true);
    expect(evidence.emptyRootElement).toBe("root");
    expect(evidence.scriptBundles).toBe(1);
  });

  it("página com conteúdo real não é casca", () => {
    const { detected } = detectSpaShell({
      html: "<html><body><main>conteúdo</main></body></html>",
      bodyText: "x".repeat(2000),
      visibleSections: 3,
      links: 12,
      images: 4,
      externalScripts: ["/app.js"],
    });
    expect(detected).toBe(false);
  });
});
