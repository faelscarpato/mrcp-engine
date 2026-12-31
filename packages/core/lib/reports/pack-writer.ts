import fs from "fs";
import path from "path";
import { buildMrcpPack, type MrcpPack } from "./pack.js";

/**
 * Escrita do MRCP Pack em disco (CLI/npx e superfícies locais).
 *
 * Grava `manifest.json` + `sections/*.json` na pasta do pack e, só quando
 * pedido, o `full.json` de compatibilidade — sem duplicar à toa: as seções
 * já são o documento completo fatiado.
 */
export interface WritePackOptions {
  /** Grava também o full.json (JSON único atual). Padrão: false. */
  full?: boolean;
}

export interface WrittenPack {
  packDir: string;
  manifestPath: string;
  sectionPaths: string[];
  fullPath: string | null;
  pack: MrcpPack;
}

export function writeMrcpPack(
  tool: string,
  result: unknown,
  packDir: string,
  options: WritePackOptions = {},
): WrittenPack {
  const pack = buildMrcpPack(tool, result);
  const sectionsDir = path.join(packDir, "sections");
  fs.mkdirSync(sectionsDir, { recursive: true });

  const manifestPath = path.join(packDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(pack.manifest, null, 2)}\n`,
    "utf8",
  );

  const sectionPaths: string[] = [];
  for (const section of pack.manifest.sections) {
    const sectionPath = path.join(packDir, section.path);
    fs.writeFileSync(
      sectionPath,
      `${JSON.stringify(pack.sections[section.id], null, 2)}\n`,
      "utf8",
    );
    sectionPaths.push(sectionPath);
  }

  let fullPath: string | null = null;
  if (options.full) {
    fullPath = path.join(packDir, "full.json");
    fs.writeFileSync(fullPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  }

  return { packDir, manifestPath, sectionPaths, fullPath, pack };
}

/**
 * Nome de pasta do pack: `<tool>-<timestamp>` saneado para qualquer SO.
 * O chamador decide a raiz (ex.: `.mrcp/reports/`).
 */
export function packDirName(tool: string, date = new Date()): string {
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  const safeTool = tool.replace(/[^a-zA-Z0-9-_]+/g, "-");
  return `${safeTool}-${stamp}`;
}
