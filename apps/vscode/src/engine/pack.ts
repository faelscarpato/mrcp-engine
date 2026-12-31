import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

/**
 * MRCP Pack (2.10.0) na extensão do VS Code — só por inclusão.
 *
 * A extensão não importa o core (motor próprio em engine/), então o
 * empacotador vive aqui também, no mesmo formato do core: manifest.json
 * (digest < 8 KB com executivo, índice de seções e hashes) +
 * sections/*.json com o documento completo fatiado por chave de topo.
 * O relatório .md atual continua sendo gerado; o pack é a entrega
 * consultável por partes para a IA, abrindo pelo manifest.
 */

export interface VscodePackSectionIndex {
  id: string;
  path: string;
  sizeBytes: number;
  items: number;
  hash: string;
}

export interface VscodePackManifest {
  outputFormat: "digest";
  packFormatVersion: number;
  tool: string;
  engineVersion: string;
  generatedAt: string;
  snapshotHash: string;
  fullSizeBytes: number;
  executive: Record<string, unknown>;
  topFindings: unknown[];
  limitations: string[];
  sections: VscodePackSectionIndex[];
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`)
    .join(",")}}`;
}

function packHash(value: unknown): string {
  return crypto
    .createHash("sha256")
    .update(canonicalStringify(value))
    .digest("hex");
}

function sectionFileName(id: string): string {
  const kebab = id
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${kebab || "section"}.json`;
}

function shallowScalars(
  source: Record<string, unknown>,
  maxKeys: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (Object.keys(out).length >= maxKeys) break;
    if (
      value === null ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      out[key] = value;
    } else if (typeof value === "string") {
      out[key] = value.length > 160 ? `${value.slice(0, 160)}…` : value;
    }
  }
  return out;
}

export interface WrittenVscodePack {
  packDir: string;
  manifestPath: string;
  manifest: VscodePackManifest;
}

/**
 * Grava o pack do resultado da suíte em
 * `<workspaceRoot>/.mrcp/reports/<tool>-<timestamp>/`.
 */
export function writeVscodePack(
  tool: string,
  result: Record<string, unknown>,
  workspaceRoot: string,
  engineVersion: string,
): WrittenVscodePack {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const packDir = path.join(
    workspaceRoot,
    ".mrcp",
    "reports",
    `${tool.replace(/[^a-zA-Z0-9-_]+/g, "-")}-${stamp}`,
  );
  const sectionsDir = path.join(packDir, "sections");
  fs.mkdirSync(sectionsDir, { recursive: true });

  const index: VscodePackSectionIndex[] = [];
  for (const [id, value] of Object.entries(result)) {
    if (value === undefined) continue;
    const relPath = `sections/${sectionFileName(id)}`;
    fs.writeFileSync(
      path.join(packDir, relPath),
      `${JSON.stringify(value, null, 2)}\n`,
      "utf8",
    );
    index.push({
      id,
      path: relPath,
      sizeBytes: Buffer.byteLength(JSON.stringify(value) ?? "null", "utf8"),
      items: Array.isArray(value)
        ? value.length
        : value && typeof value === "object"
          ? Object.keys(value).length
          : 1,
      hash: packHash(value),
    });
  }

  const summary =
    result.summary && typeof result.summary === "object"
      ? (result.summary as Record<string, unknown>)
      : {};
  const godModules = Array.isArray(result.godModules)
    ? result.godModules.slice(0, 5)
    : [];
  const securityIssues = Array.isArray(result.securityIssues)
    ? result.securityIssues.slice(0, 5)
    : [];

  const manifest: VscodePackManifest = {
    outputFormat: "digest",
    packFormatVersion: 1,
    tool,
    engineVersion,
    generatedAt: new Date().toISOString(),
    snapshotHash: packHash(index.map((s) => [s.id, s.hash])),
    fullSizeBytes: Buffer.byteLength(JSON.stringify(result), "utf8"),
    executive: shallowScalars(summary, 24),
    topFindings: [
      ...godModules.map((item) =>
        item && typeof item === "object"
          ? {
              section: "godModules",
              ...shallowScalars(item as Record<string, unknown>, 8),
            }
          : { section: "godModules", value: item },
      ),
      ...securityIssues.map((item) =>
        item && typeof item === "object"
          ? {
              section: "securityIssues",
              ...shallowScalars(item as Record<string, unknown>, 8),
            }
          : { section: "securityIssues", value: item },
      ),
    ],
    limitations: [],
    sections: index,
  };

  const maxBytes = 7500;
  while (
    Buffer.byteLength(JSON.stringify(manifest), "utf8") > maxBytes &&
    manifest.topFindings.length > 0
  ) {
    manifest.topFindings.pop();
  }

  const manifestPath = path.join(packDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  return { packDir, manifestPath, manifest };
}
