import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { MrcpGatekeeper } from "./MrcpGatekeeper.js";
import { TechLeadOrchestrator } from "./TechLeadOrchestrator.js";
import {
  buildStableFunctionKey,
  buildBaselineSnapshot,
  evaluateDeltaGate,
  ratchetBaseline,
  DeltaGateFunctionInput,
} from "./delta-gate.js";

function fn(
  overrides: Partial<DeltaGateFunctionInput> = {},
): DeltaGateFunctionInput {
  return {
    filePath: "src/a.ts",
    funcName: "process",
    ccn: 5,
    maxNestingDepth: 2,
    parameterCount: 2,
    nloc: 40,
    line: 10,
    ...overrides,
  };
}

describe("buildStableFunctionKey", () => {
  it("monta filePath::classe::nome#ocorrência, sem linha", () => {
    expect(
      buildStableFunctionKey({
        filePath: "src\\a.ts",
        className: "Parser",
        funcName: "parse",
        occurrenceIndex: 1,
      }),
    ).toBe("src/a.ts::Parser::parse#1");
    expect(
      buildStableFunctionKey({ filePath: "./src/a.ts", funcName: "parse" }),
    ).toBe("src/a.ts::<module>::parse#0");
  });

  it("função movida de linha mantém a mesma chave e não vira nova", () => {
    const baseline = buildBaselineSnapshot([fn({ line: 10 })], {
      capturedAt: 1,
    });
    const result = evaluateDeltaGate(baseline, {
      functions: [fn({ line: 400 })],
    });
    expect(result.approved).toBe(true);
    expect(result.newFunctions).toEqual([]);
    expect(result.removedFunctions).toEqual([]);
  });
});

describe("evaluateDeltaGate — catraca legada", () => {
  it("legado 70 → 65 aprova mesmo acima do teto e registra melhoria", () => {
    const baseline = buildBaselineSnapshot([fn({ ccn: 70 })], {
      capturedAt: 1,
    });
    const result = evaluateDeltaGate(baseline, {
      functions: [fn({ ccn: 65 })],
    });
    expect(result.approved).toBe(true);
    expect(result.improvements).toEqual([
      expect.objectContaining({
        metric: "ccn",
        baselineValue: 70,
        currentValue: 65,
      }),
    ]);
  });

  it("legado que mantém 70 aprova; subir 1 ponto bloqueia com instrução", () => {
    const baseline = buildBaselineSnapshot([fn({ ccn: 70 })], {
      capturedAt: 1,
    });
    expect(
      evaluateDeltaGate(baseline, { functions: [fn({ ccn: 70 })] }).approved,
    ).toBe(true);

    const result = evaluateDeltaGate(baseline, {
      functions: [fn({ ccn: 71 })],
    });
    expect(result.approved).toBe(false);
    expect(result.violations[0]).toMatchObject({
      ruleId: "DELTA-CCN-REGRESSION",
      baselineValue: 70,
      currentValue: 71,
    });
    expect(result.violations[0].message).toContain("process");
    expect(result.violations[0].instruction).toContain("sub-função");
    expect(result.violations[0].instruction).toContain("70 → 71");
  });

  it("pequeno 5 → 28 rejeita com antes/depois e instrução cirúrgica", () => {
    const baseline = buildBaselineSnapshot([fn({ ccn: 5 })], {
      capturedAt: 1,
    });
    const result = evaluateDeltaGate(baseline, {
      functions: [fn({ ccn: 28 })],
    });
    expect(result.approved).toBe(false);
    expect(result.violations[0].instruction).toContain("5 → 28");
    expect(result.violations[0].instruction).toContain("mrcp-forgive[ccn]");
  });

  it("nesting legado que sobe bloqueia; que mantém acima do teto aprova", () => {
    const baseline = buildBaselineSnapshot([fn({ maxNestingDepth: 6 })], {
      capturedAt: 1,
    });
    expect(
      evaluateDeltaGate(baseline, {
        functions: [fn({ maxNestingDepth: 6 })],
      }).approved,
    ).toBe(true);
    const result = evaluateDeltaGate(baseline, {
      functions: [fn({ maxNestingDepth: 7 })],
    });
    expect(result.approved).toBe(false);
    expect(result.violations[0].ruleId).toBe("DELTA-NESTING-REGRESSION");
  });
});

describe("evaluateDeltaGate — função nova e perdão", () => {
  it("nova acima dos tetos (ccn/nesting/params) rejeita em cada métrica", () => {
    const baseline = buildBaselineSnapshot([], { capturedAt: 1 });
    const result = evaluateDeltaGate(baseline, {
      functions: [
        fn({
          funcName: "nova",
          ccn: 16,
          maxNestingDepth: 5,
          parameterCount: 6,
        }),
      ],
    });
    expect(result.approved).toBe(false);
    expect(result.newFunctions).toEqual(["src/a.ts::<module>::nova#0"]);
    expect(result.violations.map((v) => v.ruleId)).toEqual([
      "DELTA-NEW-CCN",
      "DELTA-NEW-NESTING",
      "DELTA-NEW-PARAMS",
    ]);
  });

  it("nova dentro dos tetos aprova", () => {
    const baseline = buildBaselineSnapshot([], { capturedAt: 1 });
    const result = evaluateDeltaGate(baseline, {
      functions: [fn({ ccn: 15, maxNestingDepth: 4, parameterCount: 5 })],
    });
    expect(result.approved).toBe(true);
  });

  it("forgivenMetrics perdoa só a métrica listada; 'all' perdoa tudo", () => {
    const baseline = buildBaselineSnapshot([fn({ ccn: 70 })], {
      capturedAt: 1,
    });
    expect(
      evaluateDeltaGate(baseline, {
        functions: [fn({ ccn: 80, forgivenMetrics: ["ccn"] })],
      }).approved,
    ).toBe(true);
    // Perdão de nesting não cobre regressão de CCN.
    expect(
      evaluateDeltaGate(baseline, {
        functions: [fn({ ccn: 80, forgivenMetrics: ["nesting"] })],
      }).approved,
    ).toBe(false);
    expect(
      evaluateDeltaGate(buildBaselineSnapshot([], { capturedAt: 1 }), {
        functions: [
          fn({ ccn: 99, maxNestingDepth: 9, forgivenMetrics: ["all"] }),
        ],
      }).approved,
    ).toBe(true);
  });

  it("sem baseline entra em observação e aprova com aviso", () => {
    const result = evaluateDeltaGate(null, {
      functions: [fn({ ccn: 999 })],
    });
    expect(result.approved).toBe(true);
    expect(result.observation).toBe(true);
    expect(result.warnings[0]).toContain("observação");
  });
});

describe("evaluateDeltaGate — clones e baseline v2", () => {
  it("clone novo rejeita quando medido nos dois lados", () => {
    const baseline = buildBaselineSnapshot([fn()], {
      capturedAt: 1,
      totalCloneGroups: 2,
      duplicationPercentage: 3,
    });
    const result = evaluateDeltaGate(baseline, {
      functions: [fn()],
      totalCloneGroups: 3,
      duplicationPercentage: 3,
    });
    expect(result.approved).toBe(false);
    expect(result.violations[0].ruleId).toBe("DELTA-CLONES");
  });

  it("baseline segue a estrutura v2 por arquivo", () => {
    const baseline = buildBaselineSnapshot([fn({ ccn: 7 })], {
      capturedAt: 123,
      headCommit: "abc",
      fileComplexities: { "src/a.ts": 21 },
    });
    expect(baseline).toMatchObject({
      headCommit: "abc",
      capturedAt: 123,
      files: {
        "src/a.ts": {
          fileComplexity: 21,
          functions: {
            "src/a.ts::<module>::process#0": {
              ccn: 7,
              maxNestingDepth: 2,
              parameterCount: 2,
              nloc: 40,
            },
          },
        },
      },
    });
  });

  it("catraca atualiza só o arquivo aprovado e baixa o teto", () => {
    const baseline = buildBaselineSnapshot(
      [
        fn({ ccn: 70 }),
        fn({ filePath: "src/b.ts", funcName: "other", ccn: 9 }),
      ],
      { capturedAt: 1 },
    );
    const next = ratchetBaseline(
      baseline,
      {
        functions: [
          fn({ ccn: 65 }),
          fn({ filePath: "src/b.ts", funcName: "other", ccn: 30 }),
        ],
      },
      ["src/a.ts"],
      { capturedAt: 2 },
    );
    expect(
      next.files["src/a.ts"].functions["src/a.ts::<module>::process#0"].ccn,
    ).toBe(65);
    // Arquivo fora da aprovação não é tocado, mesmo tendo piorado.
    expect(
      next.files["src/b.ts"].functions["src/b.ts::<module>::other#0"].ccn,
    ).toBe(9);
    expect(next.capturedAt).toBe(2);
  });
});

describe("MrcpGatekeeper + Delta Gate (integração)", () => {
  it("cria foto inicial, bloqueia regressão de CCN e aplica catraca ao aprovar", async () => {
    // Sob o cwd, não em os.tmpdir(): o core ignora caminhos com segmento
    // "tmp"/"temp" (IGNORED_DIRECTORIES) e a análise voltaria vazia.
    const dir = fs.mkdtempSync(
      path.join(process.cwd(), "test-workspace-delta-"),
    );
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      const file = path.join(dir, "src", "a.ts");
      fs.writeFileSync(
        file,
        "export function process(x: number) {\n  if (x > 0) return 1;\n  return 0;\n}\n",
        "utf-8",
      );
      const orchestrator = new TechLeadOrchestrator("Delta", dir);
      const gatekeeper = new MrcpGatekeeper({
        targetDirectory: dir,
        orchestrator,
        deltaGate: true,
      });

      const first = await gatekeeper.validateWorkspace("TEST", file);
      expect(first.deltaGate?.observation).toBe(true);
      expect(first.deltaGate?.baselineCreated).toBe(true);
      const baselinePath = path.join(dir, ".mrcp", "gatekeeper-baseline.json");
      expect(fs.existsSync(baselinePath)).toBe(true);
      const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf-8"));
      expect(baseline.files["src/a.ts"]).toBeDefined();

      // Regressão: CCN sobe sem perdão.
      fs.writeFileSync(
        file,
        "export function process(x: number) {\n  if (x > 0) return 1;\n  if (x < 0) return -1;\n  if (x === 0) return 0;\n  return 9;\n}\n",
        "utf-8",
      );
      const regressed = await gatekeeper.validateWorkspace("TEST", file);
      expect(regressed.isValid).toBe(false);
      expect(
        regressed.violations.some((v) => v.ruleId.startsWith("DELTA-")),
      ).toBe(true);

      // Volta ao estado do baseline: aprova e a catraca atualiza só src/a.ts.
      fs.writeFileSync(
        file,
        "export function process(x: number) {\n  if (x > 0) return 1;\n  return 0;\n}\n",
        "utf-8",
      );
      const approved = await gatekeeper.validateWorkspace("TEST", file);
      expect(approved.isValid).toBe(true);
      expect(approved.deltaGate?.baselineUpdatedFiles).toEqual(["src/a.ts"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
