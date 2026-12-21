import { describe, it, expect } from "vitest";
import {
  parseSuppression,
  parseSuppressionLine,
  isMetricForgiven,
  annotateSuppression,
} from "./suppression-parser.js";
import { extractFunctionsFromCode } from "./parsers/functions.js";

describe("suppression-parser (contrato v2)", () => {
  it('sem colchetes perdoa tudo: ["all"]', () => {
    expect(parseSuppressionLine("// mrcp-forgive")?.forgivenMetrics).toEqual([
      "all",
    ]);
    expect(parseSuppressionLine("/* mrcp-forgive */")?.forgivenMetrics).toEqual(
      ["all"],
    );
    expect(parseSuppressionLine("# mrcp-forgive")?.forgivenMetrics).toEqual([
      "all",
    ]);
  });

  it("com colchetes perdoa só as métricas nomeadas, com motivo", () => {
    const found = parseSuppressionLine(
      "// mrcp-forgive[ccn, nesting]: parser binário de PDF",
    );
    expect(found?.forgivenMetrics).toEqual(["ccn", "nesting"]);
    expect(found?.reason).toBe("parser binário de PDF");
  });

  it("aliases são normalizados para o contrato v2", () => {
    const found = parseSuppressionLine(
      "// mrcp-forgive[complexity, parameterCount, maxNestingDepth, cognitiveComplexity, loc]",
    );
    expect(found?.forgivenMetrics).toEqual([
      "ccn",
      "params",
      "nesting",
      "cognitive",
      "nloc",
    ]);
  });

  it("compatibilidade #lizard forgives perdoa tudo", () => {
    expect(parseSuppressionLine("#lizard forgives")?.forgivenMetrics).toEqual([
      "all",
    ]);
    expect(
      parseSuppressionLine("// #lizard forgives")?.forgivenMetrics,
    ).toEqual(["all"]);
  });

  it("diretiva fora de comentário não vale", () => {
    expect(parseSuppressionLine('const s = "mrcp-forgive";')).toBeNull();
    expect(parseSuppressionLine("function f() {}")).toBeNull();
  });

  it("acha acima da assinatura, na mesma linha e na 1ª linha do bloco", () => {
    const above = [
      "// mrcp-forgive[nloc]: gerado",
      "function f() { return 1; }",
    ].join("\n");
    expect(parseSuppression(above, 2)?.forgivenMetrics).toEqual(["nloc"]);
    expect(parseSuppression(above, 2)?.reason).toBe("gerado");

    const sameLine = "function f() { return 1; } // mrcp-forgive";
    expect(parseSuppression(sameLine, 1)?.forgivenMetrics).toEqual(["all"]);

    const firstBlockLine = [
      "function f() {",
      "  // mrcp-forgive[params]",
      "  return 1;",
      "}",
    ].join("\n");
    expect(parseSuppression(firstBlockLine, 1)?.forgivenMetrics).toEqual([
      "params",
    ]);
  });

  it("comentário distante (linha em branco no meio) não perdoa", () => {
    const content = ["// mrcp-forgive", "", "function f() { return 1; }"].join(
      "\n",
    );
    expect(parseSuppression(content, 3)).toBeNull();
  });

  it("isMetricForgiven respeita all, lista e alias na consulta", () => {
    expect(isMetricForgiven(["all"], "ccn")).toBe(true);
    expect(isMetricForgiven(["ccn"], "complexity")).toBe(true);
    expect(isMetricForgiven(["ccn"], "nesting")).toBe(false);
    expect(isMetricForgiven(undefined, "ccn")).toBe(false);
    expect(isMetricForgiven([], "ccn")).toBe(false);
  });

  it("annotateSuppression anota sem mutar o original", () => {
    const content = "// mrcp-forgive[ccn]: legado\nfunction f() {}";
    const fn = { name: "f", line: 2 };
    const annotated = annotateSuppression(content, fn);
    expect(annotated.forgivenMetrics).toEqual(["ccn"]);
    expect(annotated.forgivenReason).toBe("legado");
    expect(fn).not.toHaveProperty("forgivenMetrics");
  });

  it("extração integrada carrega forgivenMetrics e motivo", async () => {
    const code = `
      class Svc {
        // mrcp-forgive[ccn, nesting]: parser binário
        run(a: number) {
          if (a) { return 1; }
          return 0;
        }
        other(a: number) {
          return a;
        }
      }
    `;
    const fns = await extractFunctionsFromCode(
      "src/svc.ts",
      code,
      "TypeScript",
    );
    const run = fns.find((f) => f.name === "run")!;
    expect(run.forgivenMetrics).toEqual(["ccn", "nesting"]);
    expect(run.forgivenReason).toBe("parser binário");
    const other = fns.find((f) => f.name === "other")!;
    expect(other.forgivenMetrics).toBeUndefined();
  });
});
