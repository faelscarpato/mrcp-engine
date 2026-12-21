import { describe, it, expect } from "vitest";
import {
  computeFunctionMicroMetricsFromSource,
  splitParameterList,
  countParameters,
  extractFunctionSnippet,
} from "./function-micro-metrics.js";
import {
  extractFunctionsFromCode,
  CONTROL_KEYWORDS,
  FUNCTION_PATTERNS,
} from "./parsers/functions.js";

describe("splitParameterList / countParameters", () => {
  it("não quebra desestruturação, generics nem default com vírgula", () => {
    const params = splitParameterList(
      "{a, b}: Props, opts: Map<string, number>, cb = (x, y) => x, ...rest: string[]",
    );
    expect(params).toHaveLength(4);
    expect(params[0]).toBe("{a, b}: Props");
    expect(params[1]).toBe("opts: Map<string, number>");
  });

  it("this de TypeScript não conta como parâmetro", () => {
    expect(countParameters("this: Foo, a: number")).toBe(1);
    expect(countParameters("")).toBe(0);
    expect(countParameters([])).toBe(0);
  });
});

describe("micro-métricas léxicas", () => {
  it("CCN conta if, &&, ||, ??, ternário, case e catch", () => {
    const metrics = computeFunctionMicroMetricsFromSource(`
      function f(a, b) {
        if (a && b || a ?? b) {
          return a ? b : 0;
        }
        switch (a) {
          case 1: break;
          case 2: break;
          default: break;
        }
        try { g(); } catch (e) { h(); }
        return 0;
      }
    `);
    // base 1 + if + && + || + ?? + ternário + 2 case + catch
    expect(metrics.cyclomaticComplexity).toBe(9);
  });

  it("função aninhada não vaza para a externa", () => {
    const metrics = computeFunctionMicroMetricsFromSource(`
      function outer(a) {
        const inner = () => {
          if (a) { if (a > 1) { if (a > 2) { return 1; } } }
          return 0;
        };
        if (a) { return inner(); }
        return 0;
      }
    `);
    expect(metrics.cyclomaticComplexity).toBe(2);
    expect(metrics.cognitiveComplexity).toBe(1);
    expect(metrics.maxNestingDepth).toBe(1);
  });

  it("cognitivo: switch limpo é leve, ifs aninhados pesam", () => {
    const cleanSwitch = computeFunctionMicroMetricsFromSource(`
      function f(x) {
        switch (x) {
          case 1: return 1;
          case 2: return 2;
          case 3: return 3;
          default: return 0;
        }
      }
    `);
    expect(cleanSwitch.cognitiveComplexity).toBe(1);
    expect(cleanSwitch.cyclomaticComplexity).toBe(4);
    expect(cleanSwitch.maxNestingDepth).toBe(1);

    const nestedIfs = computeFunctionMicroMetricsFromSource(`
      function f(a) {
        if (a) {
          if (a > 1) {
            if (a > 2) { return 1; }
          }
        }
        return 0;
      }
    `);
    // 1 + 2 + 3 (incremento + nível de aninhamento)
    expect(nestedIfs.cognitiveComplexity).toBe(6);
    expect(nestedIfs.cyclomaticComplexity).toBe(4);
    expect(nestedIfs.maxNestingDepth).toBe(3);
  });

  it("else-if e else somam 1 fixo no cognitivo", () => {
    const metrics = computeFunctionMicroMetricsFromSource(`
      function f(a) {
        if (a === 1) { return 1; }
        else if (a === 2) { return 2; }
        else { return 3; }
      }
    `);
    expect(metrics.cognitiveComplexity).toBe(3);
    expect(metrics.cyclomaticComplexity).toBe(3);
  });

  it("sequência de operadores lógicos iguais conta 1 no cognitivo", () => {
    const metrics = computeFunctionMicroMetricsFromSource(
      "function f(a, b, c, d) { return a && b && c || d; }",
    );
    expect(metrics.cognitiveComplexity).toBe(2);
    expect(metrics.cyclomaticComplexity).toBe(4);
  });

  it("nloc ignora branco e comentários; tokenCount é determinístico", () => {
    const metrics = computeFunctionMicroMetricsFromSource(`
      function f() {
        // comentário
        const a = 1; // inline

        /* bloco
           bloco */
        return a;
      }
    `);
    // function, const, return, }
    expect(metrics.nloc).toBe(4);

    const small = computeFunctionMicroMetricsFromSource(
      "function f(a) { return a + 1; }",
    );
    expect(small.tokenCount).toBe(12);
    expect(small.parameterCount).toBe(1);
  });

  it("keyword dentro de string/comentário não conta como decisão", () => {
    const metrics = computeFunctionMicroMetricsFromSource(`
      function f() {
        const s = "if (x) { while (y) {} }";
        // if (z) { for (;;) {} }
        return s;
      }
    `);
    expect(metrics.cyclomaticComplexity).toBe(1);
    expect(metrics.cognitiveComplexity).toBe(0);
  });

  it("snippet acha o corpo mesmo com desestruturação na assinatura", () => {
    const content = [
      "class Svc {",
      "  run({a, b}: Props, opts: Map<string, number>) {",
      "    return a;",
      "  }",
      "}",
    ].join("\n");
    const snippet = extractFunctionSnippet(content, 2, undefined, "ts");
    expect(snippet.endLine).toBe(4);
    expect(snippet.source).toContain("return a");
  });
});

describe("extração integrada (tree-sitter + fallback)", () => {
  it("keyword de controle não vira função; método real continua", async () => {
    // Unidade do filtro: o padrão genérico captura `if`, o filtro remove.
    const generic = FUNCTION_PATTERNS.ts[FUNCTION_PATTERNS.ts.length - 1];
    const names = [..."if (x) { } run() { }".matchAll(generic.regex)].map(
      (m) => generic.extract(m)?.name,
    );
    expect(names).toContain("if");
    expect(names.filter((n) => n && !CONTROL_KEYWORDS.has(n))).toEqual(["run"]);

    const code = `
      class Svc {
        run(xs: number[]) {
          for (const x of xs) {
            if (x > 0) { return x; }
          }
          try { g(); } catch (e) { h(); }
          return 0;
        }
      }
    `;
    const fns = await extractFunctionsFromCode(
      "src/svc.ts",
      code,
      "TypeScript",
    );
    const names2 = fns.map((f) => f.name);
    expect(names2).toContain("run");
    for (const keyword of ["if", "for", "while", "catch", "switch"]) {
      expect(names2).not.toContain(keyword);
    }
    const run = fns.find((f) => f.name === "run")!;
    expect(run.isMethod).toBe(true);
    expect(run.className).toBe("Svc");
    expect(run.startLine).toBe(run.line);
    expect(run.endLine).toBeGreaterThan(run.line);
  });

  it("arrow atribuída ganha o nome da variável, não anonymous", async () => {
    const fns = await extractFunctionsFromCode(
      "src/b.ts",
      "const beta = (x: number) => {\n  if (x) { return 1; }\n  return 0;\n};\n",
      "TypeScript",
    );
    expect(fns.map((f) => f.name)).toContain("beta");
    const beta = fns.find((f) => f.name === "beta")!;
    expect(beta.parameterCount).toBe(1);
    expect(beta.complexity).toBe(2);
    expect(beta.endLine).toBe(4);
  });

  it("CCN via AST conta operadores lógicos e ternário sem vazar aninhada", async () => {
    const code = `
      export function alpha(a: number, b: number): number {
        if (a > 0 && b > 0 || a === b) {
          return a ? b : 0;
        }
        const inner = () => { if (a) { if (b) { return 1; } } return 0; };
        return inner();
      }
    `;
    const fns = await extractFunctionsFromCode("src/a.ts", code, "TypeScript");
    const alpha = fns.find((f) => f.name === "alpha")!;
    // base 1 + if + && + || + ternário; inner não vaza
    expect(alpha.complexity).toBe(5);
    expect(alpha.parameterCount).toBe(2);
    expect(alpha.maxNestingDepth).toBe(1);
    const inner = fns.find((f) => f.name === "inner")!;
    expect(inner.complexity).toBe(3);
    expect(inner.maxNestingDepth).toBe(2);
  });

  it("parâmetros desestruturados contam certo na extração", async () => {
    const code = `
      class Svc {
        run({a, b}: Props, opts: Map<string, number>) {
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
    expect(run.parameterCount).toBe(2);
    expect(run.parameters).toHaveLength(2);
  });
});
