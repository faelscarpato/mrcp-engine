import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  isTestFilePath,
  hasSiblingTest,
  sanitizeModuleIdentifier,
  extractBalancedTypeSignatures,
  extractGenericRoutes,
  classifySecretContext,
  architectureRecognition,
} from "./recognizers-2-9.js";
import { findTestCoverageGaps } from "./test-gap-analysis.js";
import { generateApiContract } from "./api-contract-generator.js";
import { extractTypeSignatures } from "./type-signature-extractor.js";

// Fixture estilo Pulse: módulo .mjs com .test.ts ao lado, routes-*.mjs,
// tipos além da letra C e assinatura longa multilinha.
let fixtureDir = "";

beforeAll(() => {
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "mrcp-pulse-fixture-"));
  fs.mkdirSync(path.join(fixtureDir, "server"), { recursive: true });
  fs.mkdirSync(path.join(fixtureDir, "src/components"), { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDir, "server/midia.mjs"),
    "export function midia() { return 1; }\n",
  );
  fs.writeFileSync(
    path.join(fixtureDir, "server/midia.test.ts"),
    "import { describe, it, expect } from 'vitest';\ndescribe('midia', () => { it('ok', () => expect(1).toBe(1)); });\n",
  );
  fs.writeFileSync(
    path.join(fixtureDir, "server/ia-custos.mjs"),
    "export function custo() { return 2; }\n",
  );
  fs.writeFileSync(
    path.join(fixtureDir, "server/routes-admin.mjs"),
    [
      "export function createAdminRouter(app) {",
      "  app.get('/api/admin/pacientes', handler);",
      "  router.post('/api/admin/agenda/:id/confirmar', handler);",
      "  if (pathname === '/api/admin/financeiro' && req.method === 'POST') return handler(req);",
      "}",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(fixtureDir, "src/components/ZebraPanel.tsx"),
    [
      "export type ZebraConfig = {",
      "  id: string;",
      "  nested: { deep: boolean; label: string };",
      "  mode: 'a' | 'b';",
      "};",
      "export interface ZebraProps { config: ZebraConfig; onClose: () => void }",
    ].join("\n"),
  );
  for (const letter of [
    "A",
    "B",
    "C",
    "D",
    "E",
    "F",
    "G",
    "H",
    "I",
    "J",
    "K",
    "L",
    "M",
    "N",
    "O",
    "P",
  ]) {
    fs.writeFileSync(
      path.join(fixtureDir, `src/components/${letter}Panel.tsx`),
      `export interface ${letter}Props { value: string }\n`,
    );
  }
});

describe("MRCP 2.9.0 recognizers (Pulse evidence)", () => {
  it("recognizes sibling test files in all common conventions", () => {
    expect(isTestFilePath("server/midia.test.ts")).toBe(true);
    expect(isTestFilePath("src/App.spec.tsx")).toBe(true);
    expect(isTestFilePath("pkg/main_test.go")).toBe(true);
    expect(
      hasSiblingTest("server/midia.mjs", new Set(["server/midia.test.ts"])),
    ).toBe(true);
    expect(
      hasSiblingTest("server/ia-custos.mjs", new Set(["server/midia.test.ts"])),
    ).toBe(false);
  });

  it("sanitizes hyphenated module names into valid identifiers", () => {
    expect(sanitizeModuleIdentifier("ia-custos.mjs")).toBe("iaCustos");
    expect(sanitizeModuleIdentifier("cbo-liberados")).toBe("cboLiberados");
  });

  it("extracts long multiline type aliases without truncation", () => {
    const sigs = extractBalancedTypeSignatures(
      "export type Acao = {\n  id: string;\n  nested: { x: number };\n};\nexport type B = string;\n",
    );
    expect(sigs).toHaveLength(2);
    expect(sigs[0].signatureCode).toContain("nested: { x: number }");
    expect(sigs[0].truncated).toBe(false);
    expect(sigs[1].name).toBe("B");
  });

  it("marks truly unterminated signatures as truncated", () => {
    const sigs = extractBalancedTypeSignatures(
      "export type Broken = {\n  id: string;\n",
    );
    expect(sigs[0].truncated).toBe(true);
    expect(sigs[0].signatureCode).toContain("truncada");
  });

  it("recognizes generic routes in routes-*.mjs style files", () => {
    const routes = extractGenericRoutes(
      "app.get('/api/a', h); router.post('/api/b/:id', h); if (pathname === '/api/c' && req.method === 'DELETE') h();",
    );
    expect(routes.map((r) => `${r.method} ${r.path}`)).toContain("GET /api/a");
    expect(routes.map((r) => `${r.method} ${r.path}`)).toContain(
      "POST /api/b/{id}",
    );
    expect(routes.map((r) => `${r.method} ${r.path}`)).toContain(
      "DELETE /api/c",
    );
  });

  it("classifies secret context without downgrading", () => {
    expect(classifySecretContext("server/seed.mjs")).toBe("seed-or-demo");
    expect(classifySecretContext("server/auth.mjs")).toBe("production-path");
  });

  it("architecture recognition requires layer markers", () => {
    expect(
      architectureRecognition([
        "src/pages/Admin.tsx",
        "server/routes-admin.mjs",
      ]).recognized,
    ).toBe(false);
    expect(
      architectureRecognition([
        "src/domain/user.ts",
        "src/infrastructure/db.ts",
      ]).recognized,
    ).toBe(true);
  });

  it("test-gap does not flag modules with sibling tests and stubs are valid", async () => {
    const result = await findTestCoverageGaps({ repoUrl: fixtureDir });
    const gapPaths = result.gaps.map((g) => g.filePath);
    expect(gapPaths).not.toContain("server/midia.mjs");
    expect(result.recognizedTestFilesCount).toBeGreaterThanOrEqual(1);
    expect(result.measurementNote).toContain("módulo");
    const custos = result.gaps.find((g) => g.filePath.includes("ia-custos"));
    if (custos?.generatedStubCode) {
      expect(custos.generatedStubCode).toContain("iaCustosModule");
      expect(custos.generatedStubCode).not.toContain("ia-custosModule");
      expect(custos.unitKind).toBe("module");
    }
  }, 60000);

  it("api contract finds routes in server/routes-admin.mjs", async () => {
    const result = await generateApiContract({ repoUrl: fixtureDir });
    const keys = result.routes.map((r) => `${r.method} ${r.path}`);
    expect(keys).toContain("GET /api/admin/pacientes");
    expect(keys).toContain("POST /api/admin/agenda/{id}/confirmar");
    expect(result.detectionNote).toBeTruthy();
  }, 60000);

  it("type extractor scans beyond the first 15 files and letter C", async () => {
    const result = await extractTypeSignatures({ repoUrl: fixtureDir });
    const names = result.signatures.map((s) => s.name);
    expect(names).toContain("ZebraConfig");
    expect(names).toContain("PProps");
    expect(result.scanComplete).toBe(true);
    expect(result.tokensSavedBasis).toContain("arquivo(s) lidos");
    const zebra = result.signatures.find((s) => s.name === "ZebraConfig");
    expect(zebra?.signatureCode).toContain("mode: 'a' | 'b'");
    expect(zebra?.truncated).toBe(false);
  }, 60000);
});
