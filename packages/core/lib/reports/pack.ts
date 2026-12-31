import { createHash } from "crypto";
import { getEngineVersion } from "../analysis/engine-version.js";

/**
 * MRCP Pack (2.10.0) — camada de entrega, só por inclusão.
 *
 * O resultado completo de uma ferramenta pesada continua sendo o documento
 * de pesquisa-base: nada é resumido à força nem apagado. O pack apenas
 * fatia esse mesmo documento em seções consultáveis por partes:
 *
 *   manifest.json        digest: executivo, top achados, limitações e o
 *                        índice de seções (caminho, tamanho, itens, hash)
 *   sections/<id>.json   uma seção por chave de topo do resultado original
 *   full.json            opcional, compatibilidade com o formato atual
 *
 * A IA lê o manifest (< 8 KB), decide o que precisa e abre só aquela seção.
 * O hash por seção + snapshotHash provam que as partes pertencem ao mesmo
 * documento, e `reconstructFromSections` remonta o resultado original
 * número com número a partir das seções.
 */

export const PACK_FORMAT_VERSION = 1;

/** Ferramentas pesadas que aceitam `outputFormat` na API/MCP. */
export const PACK_HEAVY_TOOLS = [
  "analyze_repository",
  "mrcp_run_full_repository_suite",
  "mrcp_document_analyzer",
  "mrcp_clone_page",
  "mrcp_context_pruning_pack",
  // 2.11.0: o documento de pesquisa da busca soberana também fatia em pack.
  "mrcp_web_smart_search",
] as const;

/**
 * Seções voláteis (2.11.0): mudam a cada chamada sem o documento mudar.
 * Ficam fora do snapshotHash para o mesmo documento gerar o mesmo hash
 * entre chamadas — antes timestamp/duração entravam no cálculo e o hash
 * não provava "mesmo documento". As seções continuam no pack e no índice.
 */
export const PACK_VOLATILE_SECTION_IDS = new Set([
  "timestamp",
  "totalDurationMs",
  "generatedAt",
  "durationMs",
  "elapsedMs",
  "cache",
]);

/**
 * Mapa aba do cockpit VS Code -> seções do pack (2.11.0). A aba é a
 * vitrine agrupada; a seção é o arquivo. Contagens somam os itens das
 * seções ligadas, batendo com os números das abas.
 */
export const COCKPIT_TAB_SECTIONS: Array<{
  tab: string;
  sectionIds: string[];
}> = [
  {
    tab: "Visão Geral & Hotspots",
    sectionIds: ["summary", "executiveSummary", "files"],
  },
  { tab: "God Modules", sectionIds: ["godModules"] },
  { tab: "Segurança & Segredos", sectionIds: ["securityIssues", "envIssues"] },
  { tab: "Gaps & Código Morto", sectionIds: ["testGaps", "deadCodeItems"] },
  { tab: "Documentos & DQI", sectionIds: ["documents"] },
  { tab: "Contratos de API", sectionIds: ["apiRoutes"] },
];

export interface CockpitTabIndex {
  tab: string;
  sections: string[];
  count: number;
}

export type PackOutputFormat = "digest" | "full" | "section";

export interface PackSectionIndex {
  id: string;
  path: string;
  sizeBytes: number;
  items: number;
  hash: string;
}

export interface PackManifest {
  outputFormat: "digest";
  packFormatVersion: number;
  tool: string;
  engineVersion: string;
  generatedAt: string;
  /** Hash do conjunto de seções: identifica o documento fatiado. */
  snapshotHash: string;
  /** Tamanho do documento completo (full), em bytes de JSON. */
  fullSizeBytes: number;
  executive: Record<string, unknown>;
  topFindings: unknown[];
  limitations: string[];
  sections: PackSectionIndex[];
  /** 2.11.0: abas do cockpit ligadas às seções, com contagem somada. */
  cockpitTabs?: CockpitTabIndex[];
}

export interface MrcpPack {
  manifest: PackManifest;
  /** id da seção -> valor original daquela chave de topo. */
  sections: Record<string, unknown>;
}

export interface BuildPackOptions {
  engineVersion?: string;
  generatedAt?: string;
  /** Teto do manifest serializado; padrão 7.500 bytes (< 8 KB). */
  manifestMaxBytes?: number;
}

const FINDING_KEYS = [
  "topFindings",
  "findings",
  "violations",
  "securityIssues",
  "godModules",
  "hotspots",
  "issues",
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON canônico (chaves ordenadas) para hash estável entre execuções. */
export function canonicalStringify(value: unknown): string {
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

export function packHash(value: unknown): string {
  return createHash("sha256").update(canonicalStringify(value)).digest("hex");
}

function sectionFileName(id: string): string {
  const kebab = id
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${kebab || "section"}.json`;
}

function countItems(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (isPlainObject(value)) return Object.keys(value).length;
  return 1;
}

function truncateString(value: string, max = 240): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** Só escalares (e arrays curtos de escalares), para o executivo caber. */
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
      out[key] = truncateString(value, 160);
    } else if (
      Array.isArray(value) &&
      value.length <= 5 &&
      value.every(
        (item) =>
          item === null ||
          ["number", "boolean", "string"].includes(typeof item),
      )
    ) {
      out[key] = value.map((item) =>
        typeof item === "string" ? truncateString(item, 120) : item,
      );
    }
  }
  return out;
}

function extractExecutive(
  result: Record<string, unknown>,
): Record<string, unknown> {
  for (const key of ["executiveSummary", "summary", "executive"]) {
    if (isPlainObject(result[key])) {
      return shallowScalars(result[key], 24);
    }
  }
  return shallowScalars(result, 20);
}

function compactFinding(section: string, item: unknown): unknown {
  if (typeof item === "string")
    return { section, message: truncateString(item) };
  if (!isPlainObject(item)) return { section, value: item };
  return { section, ...shallowScalars(item, 8) };
}

function extractTopFindings(result: Record<string, unknown>): unknown[] {
  const findings: unknown[] = [];
  const scopes: Array<[string, Record<string, unknown>]> = [["", result]];
  if (isPlainObject(result.reports)) {
    for (const [name, report] of Object.entries(result.reports)) {
      if (isPlainObject(report)) scopes.push([name, report]);
    }
  }
  for (const [scope, source] of scopes) {
    for (const key of FINDING_KEYS) {
      const value = source[key];
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (findings.length >= 10) return findings;
        findings.push(compactFinding(scope ? `${scope}.${key}` : key, item));
      }
    }
  }
  return findings;
}

function extractLimitations(result: Record<string, unknown>): string[] {
  const raw = result.limitations;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .slice(0, 10)
    .map((item) => truncateString(item));
}

/**
 * Fatia o resultado completo num pack. Não altera o resultado original:
 * as seções referenciam os mesmos valores, chave de topo a chave de topo.
 */
export function buildMrcpPack(
  tool: string,
  result: unknown,
  options: BuildPackOptions = {},
): MrcpPack {
  const document: Record<string, unknown> = isPlainObject(result)
    ? result
    : { result };

  const sections: Record<string, unknown> = {};
  const index: PackSectionIndex[] = [];
  for (const [id, value] of Object.entries(document)) {
    if (value === undefined) continue;
    sections[id] = value;
    index.push({
      id,
      path: `sections/${sectionFileName(id)}`,
      sizeBytes: Buffer.byteLength(JSON.stringify(value) ?? "null", "utf8"),
      items: countItems(value),
      hash: packHash(value),
    });
  }

  const manifest: PackManifest = {
    outputFormat: "digest",
    packFormatVersion: PACK_FORMAT_VERSION,
    tool,
    engineVersion: options.engineVersion ?? getEngineVersion(),
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    snapshotHash: packHash(
      index
        .filter((s) => !PACK_VOLATILE_SECTION_IDS.has(s.id))
        .map((s) => [s.id, s.hash]),
    ),
    fullSizeBytes: Buffer.byteLength(JSON.stringify(document), "utf8"),
    executive: extractExecutive(document),
    topFindings: extractTopFindings(document),
    limitations: extractLimitations(document),
    sections: index,
    cockpitTabs: COCKPIT_TAB_SECTIONS.map(({ tab, sectionIds }) => {
      const present = sectionIds.filter((id) => index.some((s) => s.id === id));
      return {
        tab,
        sections: present,
        // Visão Geral não soma executivo: a contagem dela é a de arquivos.
        count:
          tab === "Visão Geral & Hotspots"
            ? (index.find((s) => s.id === "files")?.items ?? 0)
            : present.reduce(
                (sum, id) => sum + (index.find((s) => s.id === id)?.items ?? 0),
                0,
              ),
      };
    }).filter((entry) => entry.sections.length > 0),
  };

  // Teto duro do manifest: corta achados e depois chaves do executivo,
  // deterministicamente, até caber. O índice de seções nunca é cortado —
  // é ele que diz à IA o que ela ainda não viu.
  const maxBytes = options.manifestMaxBytes ?? 7500;
  const manifestBytes = () =>
    Buffer.byteLength(JSON.stringify(manifest), "utf8");
  while (manifestBytes() > maxBytes && manifest.topFindings.length > 0) {
    manifest.topFindings.pop();
  }
  while (manifestBytes() > maxBytes) {
    const keys = Object.keys(manifest.executive);
    if (keys.length === 0) break;
    delete manifest.executive[keys[keys.length - 1]];
  }

  return { manifest, sections };
}

/** Remonta o documento original a partir das seções do pack. */
export function reconstructFromSections(
  sections: Record<string, unknown>,
): Record<string, unknown> {
  return { ...sections };
}

export function isPackOutputFormat(value: unknown): value is PackOutputFormat {
  return value === "digest" || value === "full" || value === "section";
}

/**
 * Aplica `outputFormat` sobre o resultado completo de uma ferramenta.
 * - ausente/"full": resultado original, intacto (compatibilidade).
 * - "digest": só o manifest do pack.
 * - "section": só as seções pedidas, com snapshotHash e origem declarada.
 *   Na API sem estado a seção é recalculada deterministicamente da mesma
 *   análise; `source` declara isso em vez de fingir cache.
 * Valor inválido ou seção desconhecida: erro explícito, nunca padrão mudo.
 */
export function applyPackOutputFormat(
  tool: string,
  result: unknown,
  outputFormat: unknown,
  requestedSections?: unknown,
): unknown {
  if (outputFormat === undefined || outputFormat === null) return result;
  if (!isPackOutputFormat(outputFormat)) {
    throw new Error(
      `'outputFormat' must be one of: digest, full, section (received: ${String(outputFormat)}).`,
    );
  }
  if (outputFormat === "full") return result;

  const pack = buildMrcpPack(tool, result);
  if (outputFormat === "digest") {
    return { ...pack.manifest, source: "recomputed" as const };
  }

  const wanted = Array.isArray(requestedSections)
    ? requestedSections.map((s) => String(s))
    : [];
  if (wanted.length === 0) {
    throw new Error(
      `'outputFormat: "section"' requires 'sections' with at least one section id. Available: ${pack.manifest.sections.map((s) => s.id).join(", ")}.`,
    );
  }
  const unknown = wanted.filter((id) => !(id in pack.sections));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown section(s): ${unknown.join(", ")}. Available: ${pack.manifest.sections.map((s) => s.id).join(", ")}.`,
    );
  }
  const sections: Record<string, unknown> = {};
  for (const id of wanted) sections[id] = pack.sections[id];
  return {
    outputFormat: "section" as const,
    tool,
    engineVersion: pack.manifest.engineVersion,
    snapshotHash: pack.manifest.snapshotHash,
    source: "recomputed" as const,
    sections,
  };
}
