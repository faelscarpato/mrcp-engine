import { describe, it, expect, vi, beforeEach } from "vitest";

const cachedGraph = { current: null as unknown };

vi.mock("../cache.js", () => ({
  getCachedAnalysis: async () => cachedGraph.current,
  setCachedAnalysis: async () => {},
}));

vi.mock("./pipeline.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pipeline.js")>();
  return {
    ...actual,
    runAnalysis: async (opts: unknown) => {
      if (cachedGraph.current) {
        throw new Error(
          "runAnalysis não deveria ser chamado: grafo já no cache",
        );
      }
      return actual.runAnalysis(opts as never);
    },
  };
});

const { calculateCodeHealth } = await import("./code-health.js");

describe("MRCP Code Health & Maintainability Index Suite", () => {
  beforeEach(() => {
    cachedGraph.current = null;
  });

  it("should score local repository health accurately", async () => {
    const result = await calculateCodeHealth({
      repoUrl: ".",
    });

    expect(result).toBeDefined();
    expect(result.isApplicable).toBe(true);
    expect(result.maintainabilityIndex).toBeGreaterThan(70);
    expect(["A", "B"]).toContain(result.letterGrade);
    expect(result.summary.totalFiles).toBeGreaterThan(10);
    expect(Array.isArray(result.topRefactoringPriorities)).toBe(true);
  });

  // Regressão do fallback determinístico: ele semeia loc/complexidade por PRNG a
  // partir da URL. Se esses nós entrarem no cálculo, a API devolve um MI
  // inventado com aparência de medição real.
  it("não calcula Maintainability Index a partir de nós sintéticos", async () => {
    cachedGraph.current = {
      analysis: {
        nodes: [
          { id: "mod:a", label: "core", kind: "module", synthetic: true },
          {
            id: "file:src/core/index.ts",
            label: "index.ts",
            kind: "file",
            path: "src/core/index.ts",
            loc: 280,
            complexity: 14,
            synthetic: true,
          },
          {
            id: "file:src/core/types.ts",
            label: "types.ts",
            kind: "file",
            path: "src/core/types.ts",
            loc: 195,
            complexity: 9,
            synthetic: true,
          },
        ],
        edges: [
          { source: "mod:a", target: "file:src/core/index.ts", kind: "import" },
        ],
      },
    };

    const result = await calculateCodeHealth({ repoUrl: "acme/ghost" });

    expect(result.maintainabilityIndex).toBeNull();
    expect(result.letterGrade).toBeNull();
    expect(result.technicalDebtScore).toBeNull();
    // Nenhum agregado pode carregar os números semeados.
    expect(result.summary.totalLinesOfCode).toBeNull();
    expect(result.summary.averageComplexityPerFile).toBeNull();
    expect(result.limitations.join(" ")).toMatch(/LOC|complexidade|MI/i);
  });

  it("calcula MI normalmente quando os nós têm métricas reais", async () => {
    cachedGraph.current = {
      analysis: {
        nodes: [
          { id: "mod:a", label: "core", kind: "module" },
          {
            id: "file:src/core/index.ts",
            label: "index.ts",
            kind: "file",
            path: "src/core/index.ts",
            loc: 120,
            complexity: 4,
          },
        ],
        edges: [],
      },
    };

    const result = await calculateCodeHealth({ repoUrl: "acme/real" });

    expect(result.maintainabilityIndex).toBeGreaterThan(0);
    expect(result.summary.totalLinesOfCode).toBe(120);
  });
  it("functionHotspots usa thresholds v2 e só métricas não perdoadas, sem mudar o MI", async () => {
    const fileNode = {
      id: "file:src/core/index.ts",
      label: "index.ts",
      kind: "file",
      path: "src/core/index.ts",
      loc: 400,
      complexity: 20,
    };
    const fn = (name: string, complexity: number, functionData: object) => ({
      id: `func:src/core/index.ts:${name}:1`,
      label: name,
      kind: "function",
      path: "src/core/index.ts",
      loc: 50,
      complexity,
      functionData: { line: 1, ...functionData },
    });

    // MI da fixture conhecida (1 arquivo, loc 400, complexidade 20).
    cachedGraph.current = {
      analysis: { nodes: [fileNode], edges: [] },
    };
    const baseline = await calculateCodeHealth({ repoUrl: "acme/real" });
    expect(baseline.maintainabilityIndex).toBe(56);
    expect(baseline.functionHotspots).toEqual([]);
    expect(baseline.forgivenCount).toBe(0);

    cachedGraph.current = {
      analysis: {
        nodes: [
          fileNode,
          fn("hot", 20, {
            nloc: 150,
            maxNestingDepth: 5,
            parameterCount: 6,
            cognitiveComplexity: 30,
          }),
          fn("forgivenAll", 30, {
            nloc: 300,
            maxNestingDepth: 9,
            parameterCount: 9,
            forgivenMetrics: ["all"],
            forgivenReason: "gerado",
          }),
          fn("forgivenCcnOnly", 30, {
            nloc: 10,
            maxNestingDepth: 9,
            parameterCount: 1,
            forgivenMetrics: ["ccn"],
          }),
          fn("small", 2, { nloc: 5, maxNestingDepth: 1, parameterCount: 1 }),
        ],
        edges: [],
      },
    };
    const result = await calculateCodeHealth({ repoUrl: "acme/real" });

    // MI intacto: hotspot/perdão são leitura adicional, não fórmula nova.
    expect(result.maintainabilityIndex).toBe(baseline.maintainabilityIndex);
    expect(result.technicalDebtScore).toBe(baseline.technicalDebtScore);

    const hotspots = result.functionHotspots ?? [];
    expect(hotspots.map((h) => h.name)).toEqual(["forgivenCcnOnly", "hot"]);
    expect(hotspots[0].violations).toEqual(["nesting"]);
    expect(hotspots[1].violations).toEqual([
      "ccn",
      "nesting",
      "params",
      "nloc",
    ]);

    expect(result.forgivenCount).toBe(2);
    expect(result.forgivenFunctions?.map((f) => f.name)).toEqual([
      "forgivenAll",
      "forgivenCcnOnly",
    ]);
  });

  it("thresholds customizados mudam as violações sem quebrar chamadores", async () => {
    cachedGraph.current = {
      analysis: {
        nodes: [
          {
            id: "file:src/a.ts",
            label: "a.ts",
            kind: "file",
            path: "src/a.ts",
            loc: 100,
            complexity: 5,
          },
          {
            id: "func:src/a.ts:f:1",
            label: "f",
            kind: "function",
            path: "src/a.ts",
            complexity: 20,
            functionData: {
              line: 1,
              nloc: 50,
              maxNestingDepth: 2,
              parameterCount: 2,
            },
          },
        ],
        edges: [],
      },
    };

    const strict = await calculateCodeHealth({ repoUrl: "acme/real" });
    expect(strict.functionHotspots?.[0]?.violations).toEqual(["ccn"]);

    const relaxed = await calculateCodeHealth({
      repoUrl: "acme/real",
      maxCcn: 25,
    });
    expect(relaxed.functionHotspots).toEqual([]);
  });
});
