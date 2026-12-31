import { describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  applyPackOutputFormat,
  buildMrcpPack,
  packHash,
  reconstructFromSections,
} from "./pack.js";
import { writeMrcpPack } from "./pack-writer.js";

/** Fixture realista no formato da suite: executivo + relatórios pesados. */
function suiteFixture() {
  const nodes = Array.from({ length: 2000 }, (_, i) => ({
    id: `file-${i}.ts`,
    kind: "module",
    complexity: (i * 7) % 160,
    lines: 40 + (i % 900),
    imports: [`file-${(i + 1) % 2000}.ts`, `file-${(i + 2) % 2000}.ts`],
  }));
  const edges = Array.from({ length: 6000 }, (_, i) => ({
    from: `file-${i % 2000}.ts`,
    to: `file-${(i + 3) % 2000}.ts`,
    kind: i % 2 === 0 ? "call" : "import",
  }));
  return {
    repoUrl: "https://github.com/example/project",
    timestamp: "2026-12-30T23:00:00.000Z",
    totalDurationMs: 1876,
    pipelineStatus: [
      { step: "AST Graph Analysis", status: "SUCCESS", durationMs: 900 },
      { step: "Duplicate Code", status: "SUCCESS", durationMs: 400 },
    ],
    executiveSummary: {
      maintainabilityIndex: 74,
      letterGrade: "B",
      technicalDebtScore: 41,
      totalFilesAnalyzed: 213,
      totalLinesOfCode: 39350,
      godModulesCount: 3,
      securityIssuesCount: 0,
      duplicationPercent: 20.75,
    },
    limitations: ["JS inline em HTML fora das métricas AST"],
    reports: {
      graph: { nodes, edges },
      duplicates: {
        duplicationPercent: 20.75,
        groups: Array.from({ length: 114 }, (_, i) => ({
          id: i,
          lines: 122 - (i % 100),
          occurrences: [`a-${i}.ts:10`, `b-${i}.ts:44`],
        })),
      },
      security: { vulnerabilities: 0, securityIssues: [] },
      godModules: [
        { file: "src/big.ts", complexity: 154, linesCount: 2100 },
        { file: "src/huge.ts", complexity: 136, linesCount: 1800 },
      ],
    },
  };
}

describe("MRCP Pack", () => {
  it("manifest da suite fica abaixo de 8 KB mesmo com documento pesado", () => {
    const result = suiteFixture();
    const pack = buildMrcpPack("mrcp_run_full_repository_suite", result);
    const manifestBytes = Buffer.byteLength(
      JSON.stringify(pack.manifest),
      "utf8",
    );
    expect(pack.manifest.fullSizeBytes).toBeGreaterThan(500_000);
    expect(manifestBytes).toBeLessThan(8192);
    expect(pack.manifest.executive.maintainabilityIndex).toBe(74);
    expect(pack.manifest.limitations).toContain(
      "JS inline em HTML fora das métricas AST",
    );
    expect(pack.manifest.sections.map((s) => s.id)).toContain("reports");
  });

  it("hash por seção confere e snapshot é estável", () => {
    const result = suiteFixture();
    const a = buildMrcpPack("suite", result);
    const b = buildMrcpPack("suite", result);
    for (const section of a.manifest.sections) {
      expect(section.hash).toBe(packHash(a.sections[section.id]));
      expect(section.path.startsWith("sections/")).toBe(true);
      expect(section.path.endsWith(".json")).toBe(true);
    }
    expect(a.manifest.snapshotHash).toBe(b.manifest.snapshotHash);
  });

  it("reconstrução a partir das seções bate com o documento original", () => {
    const result = suiteFixture();
    const pack = buildMrcpPack("suite", result);
    expect(reconstructFromSections(pack.sections)).toEqual(result);
  });

  it("full e ausente retornam o resultado original intacto", () => {
    const result = suiteFixture();
    expect(applyPackOutputFormat("suite", result, undefined)).toBe(result);
    expect(applyPackOutputFormat("suite", result, "full")).toBe(result);
  });

  it("digest retorna só o manifest, com origem declarada", () => {
    const result = suiteFixture();
    const digest = applyPackOutputFormat("suite", result, "digest") as any;
    expect(digest.outputFormat).toBe("digest");
    expect(digest.source).toBe("recomputed");
    expect(digest.reports).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(digest), "utf8")).toBeLessThan(
      8192,
    );
  });

  it("section retorna só o pedido, com snapshotHash", () => {
    const result = suiteFixture();
    const out = applyPackOutputFormat("suite", result, "section", [
      "executiveSummary",
    ]) as any;
    expect(Object.keys(out.sections)).toEqual(["executiveSummary"]);
    expect(out.sections.executiveSummary.maintainabilityIndex).toBe(74);
    expect(out.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(out.source).toBe("recomputed");
  });

  it("outputFormat inválido e seção desconhecida são erro explícito", () => {
    const result = suiteFixture();
    expect(() => applyPackOutputFormat("suite", result, "resumo")).toThrow(
      /outputFormat/,
    );
    expect(() =>
      applyPackOutputFormat("suite", result, "section", ["nao-existe"]),
    ).toThrow(/Unknown section/);
    expect(() => applyPackOutputFormat("suite", result, "section")).toThrow(
      /requires 'sections'/,
    );
  });

  it("writer grava manifest + seções e full só quando pedido", () => {
    const result = suiteFixture();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrcp-pack-"));
    try {
      const written = writeMrcpPack("suite", result, path.join(dir, "pack"));
      expect(fs.existsSync(written.manifestPath)).toBe(true);
      expect(written.fullPath).toBeNull();
      expect(fs.existsSync(path.join(dir, "pack", "full.json"))).toBe(false);
      const manifest = JSON.parse(
        fs.readFileSync(written.manifestPath, "utf8"),
      );
      const rebuilt: Record<string, unknown> = {};
      for (const section of manifest.sections) {
        rebuilt[section.id] = JSON.parse(
          fs.readFileSync(path.join(dir, "pack", section.path), "utf8"),
        );
        expect(packHash(rebuilt[section.id])).toBe(section.hash);
      }
      expect(rebuilt).toEqual(result);

      const withFull = writeMrcpPack("suite", result, path.join(dir, "p2"), {
        full: true,
      });
      expect(withFull.fullPath).not.toBeNull();
      expect(
        JSON.parse(fs.readFileSync(withFull.fullPath as string, "utf8")),
      ).toEqual(result);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
