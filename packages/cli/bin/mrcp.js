#!/usr/bin/env node

/**
 * MRCP-Engine CLI
 *
 * Modos de uso:
 *   npx mrcp-engine https://github.com/user/repo   → Analisa e salva mrcp-analysis.json
 *   npx mrcp-engine duplicates <repo|path> [--min-tokens 70] [--min-lines 6] [--max-clones N] [--json] [--out <arquivo.json>] [--no-save]
 *                                                   → Detector de código duplicado (clones); salva
 *                                                     reports/mrcp-duplicates.json salvo --no-save
 *   npx mrcp-engine setup                           → Auto-configura MCP nas IDEs instaladas
 *   npx mrcp-engine (sem args)                      → Inicia servidor MCP local (stdio)
 */

import { createRequire } from "module";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "fs";
import { join, resolve, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createInterface } from "readline";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const MRCP_API_BASE = "https://mrcp-engine.vercel.app";
const CACHE_FILE = "mrcp-analysis.json";

/**
 * MRCP Pack (2.10.0): --pack grava manifest.json + sections/*.json em
 * .mrcp/reports/<tool>-<timestamp>/ e imprime SÓ o digest (manifest) em
 * stdout; o caminho do pack vai para stderr. --full junto grava também o
 * full.json (JSON único atual). Sem --pack, nada muda no comportamento.
 */
async function writePackAndPrintDigest(tool, result, argv, importPath) {
  const { writeMrcpPack, packDirName } = await import(importPath).catch((e) => {
    throw new Error(
      `Core local indisponivel (${e.message}). Rode: pnpm --filter @mrcp/core build`,
    );
  });
  let document = result;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const keys = Object.keys(result).filter((k) => k !== "status");
    if (
      keys.length === 1 &&
      result[keys[0]] &&
      typeof result[keys[0]] === "object"
    ) {
      document = result[keys[0]];
    }
  }
  const packDir = join(process.cwd(), ".mrcp", "reports", packDirName(tool));
  const written = writeMrcpPack(tool, document, packDir, {
    full: argv.includes("--full"),
  });
  console.error(`\n✅ MRCP Pack salvo em: ${packDir}`);
  console.error(`   Manifest: ${written.manifestPath}`);
  if (written.fullPath) console.error(`   Full:     ${written.fullPath}`);
  process.stdout.write(`${JSON.stringify(written.pack.manifest, null, 2)}\n`);
}

const args = process.argv.slice(2);

/**
 * Busca soberana (2.11.0): `mrcp-engine search <consulta...>` lista ranqueada;
 * `mrcp-engine smart-search <consulta...> [--top N] [--pack] [--full]` abre os
 * melhores links, raspa o texto e entrega o documento de pesquisa. Cache em
 * arquivo .mrcp/cache/search-cache.json com TTL declarado (10 min).
 */
async function runSovereignSearchCli(argv, coreDistPrefix) {
  const smart = argv[0] === "smart-search";
  const flags = new Set(["--pack", "--full", "--json"]);
  const topIdx = argv.indexOf("--top");
  const topN = topIdx >= 0 ? Number(argv[topIdx + 1]) || 3 : 3;
  const query = argv
    .slice(1)
    .filter(
      (a, i, arr) => !flags.has(a) && a !== "--top" && arr[i - 1] !== "--top",
    )
    .join(" ")
    .trim();
  if (!query) {
    console.error(
      "❌ Uso: npx mrcp-engine search <consulta> | smart-search <consulta> [--top N] [--pack]",
    );
    process.exit(1);
  }
  const cacheDir = join(process.cwd(), ".mrcp", "cache");
  const cacheFile = join(cacheDir, "search-cache.json");
  const cacheKey = `${smart ? "smart" : "web"}:${query.toLowerCase()}:${smart ? topN : ""}`;
  const ttlMs = 10 * 60 * 1000;
  let cacheStore = {};
  try {
    cacheStore = JSON.parse(readFileSync(cacheFile, "utf-8"));
  } catch {}
  const hit = cacheStore[cacheKey];
  if (hit && Date.now() - hit.storedAt <= ttlMs) {
    const doc = {
      ...hit.value,
      cache: { cacheHit: true, ageMs: Date.now() - hit.storedAt, ttlMs },
    };
    if (smart && argv.includes("--pack")) {
      await writePackAndPrintDigest(
        "mrcp_web_smart_search",
        doc,
        argv,
        `${coreDistPrefix}/reports/pack-writer.js`,
      );
    } else {
      process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
    }
    process.exit(0);
  }
  try {
    const mod = await import(`${coreDistPrefix}/web/sovereign-search.js`);
    const doc = smart
      ? await mod.sovereignSmartSearch(query, { topN, cacheTtlMs: 0 })
      : await mod.sovereignWebSearch(query, { cacheTtlMs: 0 });
    doc.cache = { cacheHit: false, ageMs: 0, ttlMs };
    try {
      mkdirSync(cacheDir, { recursive: true });
      cacheStore[cacheKey] = { storedAt: Date.now(), value: doc };
      writeFileSync(cacheFile, JSON.stringify(cacheStore), "utf-8");
    } catch {}
    if (smart && argv.includes("--pack")) {
      await writePackAndPrintDigest(
        "mrcp_web_smart_search",
        doc,
        argv,
        `${coreDistPrefix}/reports/pack-writer.js`,
      );
    } else {
      process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
    }
    process.exit(0);
  } catch (err) {
    const structured =
      err && err.code === "SEARCH_SOURCES_UNAVAILABLE"
        ? { error_code: err.code, message: err.message, sources: err.sources }
        : {
            error_code: "SEARCH_UNEXPECTED_ERROR",
            message: err?.message ?? String(err),
          };
    console.error(JSON.stringify(structured, null, 2));
    process.exit(1);
  }
}

// ─────────────────────────────────────────────
//  Modo 0: Modo Autônomo (Tríade Tech Lead & Gatekeeper)
// ─────────────────────────────────────────────
if (args[0] === "search" || args[0] === "smart-search") {
  await runSovereignSearchCli(args, "../../core/dist");
} else if (args[0] === "auto" || args[0] === "autonomous") {
  const autoScriptPath = resolve(__dirname, "mrcp-autonomous.ts");
  const { spawn } = await import("child_process");

  const child = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["tsx", `"${autoScriptPath}"`, ...args.slice(1)],
    { stdio: "inherit", cwd: process.cwd(), shell: true },
  );

  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

// ─────────────────────────────────────────────
//  Modo 0.1: Detector de código duplicado (clones)
//  Alvo local roda o core compilado aqui; alvo remoto usa /api/duplicate-code.
// ─────────────────────────────────────────────
else if (args[0] === "duplicates" || args[0] === "duplicate-code") {
  const repoUrl = args[1] || "";
  if (!repoUrl || repoUrl.startsWith("-")) {
    console.error(
      "❌ Erro: alvo (path local ou URL do repositório) é obrigatório.",
    );
    console.error(
      "   Exemplo: npx mrcp-engine duplicates . --min-tokens 70 --min-lines 6",
    );
    process.exit(1);
  }
  const flagMap = {
    "--min-tokens": "minTokens",
    "--min-lines": "minLines",
    "--max-clones": "maxClones",
  };
  const options = {};
  for (let i = 2; i < args.length; i++) {
    const [flag, inlineValue] = args[i].split("=", 2);
    const key = flagMap[flag];
    if (!key) continue;
    const raw = inlineValue !== undefined ? inlineValue : args[++i];
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      console.error(
        `❌ Erro: ${flag} deve ser um número positivo (recebido: ${raw ?? "nada"}).`,
      );
      process.exit(1);
    }
    options[key] = Math.floor(value);
  }
  const asJson = args.includes("--json");
  const noSave = args.includes("--no-save");
  const isRemote = /^https?:\/\//.test(repoUrl);

  try {
    let result;
    if (isRemote) {
      const query = new URLSearchParams({ repo: repoUrl });
      for (const [key, value] of Object.entries(options)) {
        query.set(key, String(value));
      }
      const response = await fetch(
        `${MRCP_API_BASE}/api/duplicate-code?${query.toString()}`,
      );
      const data = await response.json();
      if (!response.ok || data.status === "error") {
        console.error(
          `❌ Erro da API (HTTP ${response.status}): ${data.message || data.error_code || "erro desconhecido"}`,
        );
        process.exit(1);
      }
      result = data.duplicate_code || data;
    } else {
      const { detectDuplicateCodeInRepo } =
        await import("@mrcp/core/analysis/duplicate-detector").catch((e) => {
          throw new Error(
            `Core local indisponivel (${e.message}). Rode: pnpm --filter @mrcp/core build`,
          );
        });
      result = await detectDuplicateCodeInRepo(repoUrl, {
        ...options,
        githubToken: process.env.GITHUB_TOKEN,
      });
    }

    if (asJson) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else {
      console.log(
        `\n👯 Código duplicado: ${result.duplicationPercentage}% (${result.duplicatedTokens}/${result.totalTokens} tokens) — ${result.totalCloneGroups} grupo(s) em ${result.totalFilesAnalyzed} arquivo(s)`,
      );
      for (const clone of (result.clones || []).slice(0, 10)) {
        const occ = (clone.occurrences || [])
          .slice(0, 4)
          .map((o) => `${o.file}:${o.startLine}-${o.endLine}`)
          .join(" ↔ ");
        const extra =
          (clone.occurrences || []).length > 4
            ? ` (+${clone.occurrences.length - 4} ocorrência(s))`
            : "";
        console.log(
          `   ${clone.id} (${clone.linesCount} linhas, impacto ${clone.impact}): ${occ}${extra}`,
        );
        if (clone.suggestion) console.log(`      ${clone.suggestion}`);
      }
      if ((result.clones || []).length > 10) {
        console.log(`   … e mais ${result.clones.length - 10} grupo(s).`);
      }
      for (const lim of result.limitations || []) {
        console.log(`   ⚠️  ${lim}`);
      }
    }

    // Relatório completo em arquivo próprio (não sobrescreve o
    // mrcp-analysis.json da suíte): reports/mrcp-duplicates.json + cópia
    // na raiz, ou só no caminho de --out. Com --json, o caminho vai para
    // stderr para o stdout continuar sendo só JSON.
    if (!noSave) {
      let outArg = null;
      for (let i = 0; i < args.length; i++) {
        if (args[i] === "--out") outArg = args[i + 1] || null;
        else if (args[i].startsWith("--out="))
          outArg = args[i].slice(6) || null;
      }
      const json = JSON.stringify({ duplicate_code: result }, null, 2);
      const paths = [];
      if (outArg) {
        const target = resolve(process.cwd(), outArg);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, json, "utf-8");
        paths.push(target);
      } else {
        const reportsDir = join(process.cwd(), "reports");
        mkdirSync(reportsDir, { recursive: true });
        const inReports = join(reportsDir, "mrcp-duplicates.json");
        const inRoot = join(process.cwd(), "mrcp-duplicates.json");
        writeFileSync(inReports, json, "utf-8");
        writeFileSync(inRoot, json, "utf-8");
        paths.push(inReports, inRoot);
      }
      for (const p of paths) {
        if (asJson) console.error(`✅ Relatório salvo em: ${p}`);
        else console.log(`\n✅ Relatório salvo em: ${p}`);
      }
    } else if (!asJson) {
      console.log(`\n(--no-save: nenhum arquivo gravado)`);
    }
    process.exit(0);
  } catch (err) {
    console.error(`\n❌ Erro no detector de duplicados: ${err.message}`);
    process.exit(1);
  }
}

// ─────────────────────────────────────────────
//  Modo 1: Análise de repositório via URL
// ─────────────────────────────────────────────
else if (args.length >= 1 && args[0].startsWith("http")) {
  const repoUrl = args[0];
  const noSave = args.includes("--no-save");

  console.log(`\n🔍 [MRCP-Engine] Analisando: ${repoUrl}\n`);
  console.log(`   Delegando processamento para ${MRCP_API_BASE}...\n`);

  try {
    const apiUrl = `${MRCP_API_BASE}/api/analyze?repo=${encodeURIComponent(repoUrl)}`;
    const response = await fetch(apiUrl);

    if (!response.ok) {
      const errorBody = await response.text();
      console.error(`❌ Erro da API (HTTP ${response.status}): ${errorBody}`);
      process.exit(1);
    }

    const data = await response.json();

    if (args.includes("--pack")) {
      await writePackAndPrintDigest(
        "analyze_repository",
        data,
        args,
        "@mrcp/core/reports/pack-writer",
      );
      process.exit(0);
    }

    // Imprime o JSON na saída padrão
    console.log(JSON.stringify(data, null, 2));

    // Salvar automaticamente (Opção B: sempre salva, --no-save para desabilitar)
    if (!noSave) {
      const outPath = join(process.cwd(), CACHE_FILE);
      try {
        writeFileSync(outPath, JSON.stringify(data, null, 2), "utf-8");
        console.log(`\n✅ Análise salva em: ${outPath}`);
      } catch (saveErr) {
        // Fallback interativo se falhar ao salvar
        console.warn(
          `\n⚠️  Não foi possível salvar automaticamente: ${saveErr.message}`,
        );
        const rl = createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        const answer = await new Promise((res) => {
          rl.question("   Deseja tentar salvar em outro local? (s/N): ", res);
        });
        rl.close();

        if (answer.toLowerCase() === "s") {
          const altPath = join(
            process.env.HOME || process.env.USERPROFILE || ".",
            CACHE_FILE,
          );
          try {
            writeFileSync(altPath, JSON.stringify(data, null, 2), "utf-8");
            console.log(`   ✅ Salvo em: ${altPath}`);
          } catch (e2) {
            console.error(`   ❌ Falha ao salvar: ${e2.message}`);
          }
        }
      }
    }

    process.exit(0);
  } catch (err) {
    console.error(`\n❌ Erro de conexão: ${err.message}`);
    console.error("   Verifique sua conexão com a internet e tente novamente.");
    process.exit(1);
  }
}

// ─────────────────────────────────────────────
//  Modo 2: Setup automático de IDEs
// ─────────────────────────────────────────────
else if (args[0] === "setup") {
  console.log("\n🔧 [MRCP-Engine] Auto-configuração de MCP nas IDEs\n");

  const home = process.env.HOME || process.env.USERPROFILE || "";
  const mcpEntry = {
    "mrcp-engine": {
      url: `${MRCP_API_BASE}/api/mcp`,
    },
  };

  // Mapa de IDEs conhecidas e seus arquivos de configuração
  const ideConfigs = [
    {
      name: "Claude Desktop",
      paths: [
        join(
          home,
          "AppData",
          "Roaming",
          "Claude",
          "claude_desktop_config.json",
        ), // Windows
        join(
          home,
          "Library",
          "Application Support",
          "Claude",
          "claude_desktop_config.json",
        ), // macOS
        join(home, ".config", "claude", "claude_desktop_config.json"), // Linux
      ],
      key: "mcpServers",
    },
    {
      name: "Cursor",
      paths: [join(home, ".cursor", "mcp.json")],
      key: "mcpServers",
    },
    {
      name: "Windsurf",
      paths: [join(home, ".codeium", "windsurf", "mcp_config.json")],
      key: "mcpServers",
    },
  ];

  let configured = 0;

  for (const ide of ideConfigs) {
    for (const configPath of ide.paths) {
      try {
        let config = {};
        if (existsSync(configPath)) {
          config = JSON.parse(readFileSync(configPath, "utf-8"));
        }

        if (!config[ide.key]) {
          config[ide.key] = {};
        }

        // Verifica se já está configurado
        if (config[ide.key]["mrcp-engine"]) {
          console.log(`   ✅ ${ide.name} — Já configurado`);
          configured++;
          break;
        }

        // Adiciona a entrada MCP
        config[ide.key]["mrcp-engine"] = mcpEntry["mrcp-engine"];

        // Cria diretórios pai se necessário
        const configDir = dirname(configPath);
        const { mkdirSync } = await import("fs");
        mkdirSync(configDir, { recursive: true });

        writeFileSync(configPath, JSON.stringify(config, null, 2), "utf-8");
        console.log(`   ✅ ${ide.name} — Configurado em ${configPath}`);
        configured++;
        break;
      } catch (e) {
        // Tenta o próximo path
        continue;
      }
    }
  }

  if (configured === 0) {
    console.log("   ⚠️  Nenhuma IDE compatível encontrada automaticamente.");
    console.log("   Adicione manualmente ao seu config MCP:\n");
    console.log(JSON.stringify({ mcpServers: mcpEntry }, null, 2));
  } else {
    console.log(
      `\n   🎉 ${configured} IDE(s) configurada(s)! Reinicie a IDE para ativar o MRCP-Engine.`,
    );
  }

  console.log("\n   📖 Para uso manual, adicione esta URL MCP ao seu cliente:");
  console.log(`   ${MRCP_API_BASE}/api/mcp\n`);

  process.exit(0);
}

// ─────────────────────────────────────────────
//  Modo 3: Servidor MCP local (stdio)
//  Usado por IDEs que preferem processo local
// ─────────────────────────────────────────────
else {
  // Importa e roda o servidor MCP
  // No Windows o loader ESM exige file:// para caminho absoluto;
  // passar "E:\..." direto quebra com ERR_UNSUPPORTED_ESM_URL_SCHEME.
  const mcpServerPath = pathToFileURL(
    resolve(__dirname, "../mcp-server.mjs"),
  ).href;
  await import(mcpServerPath);
}
