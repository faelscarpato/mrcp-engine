import { fetchRepoFile, findRepoFiles } from "./repo-fetcher.js";
import { extractBalancedTypeSignatures } from "./recognizers-2-9.js";

export interface TypeSignatureExtractorOptions {
  repoUrl: string;
  targetFilePath?: string;
}

export interface ExtractedTypeSignature {
  kind:
    | "INTERFACE"
    | "TYPE_ALIAS"
    | "ENUM"
    | "FUNCTION_DECLARATION"
    | "CLASS_DECLARATION"
    | "STRUCT"
    | "TRAIT";
  name: string;
  filePath: string;
  signatureCode: string;
  line: number;
  /** 2.9.0: true só quando o fechamento não existe no arquivo. */
  truncated?: boolean;
}

export interface TypeSignatureExtractorResult {
  repoUrl: string;
  targetFilePath?: string;
  isApplicable: boolean;
  message?: string;
  totalSignaturesCount: number;
  tokensSavedEstimate: number;
  signatures: ExtractedTypeSignature[];
  warnings: string[];
  /** 2.9.0: base honesta da estimativa. */
  filesFound?: number;
  filesScanned?: number;
  scanComplete?: boolean;
  tokensSavedBasis?: string;
  /** 2.11.0: base e unidade da estimativa, na mesma régua (chars/4). */
  rawTokensEstimate?: number;
  signatureTokensEstimate?: number;
}

function extractSignaturesFromSource(
  content: string,
  filePath: string,
): ExtractedTypeSignature[] {
  const signatures: ExtractedTypeSignature[] = [];
  const lines = content.split("\n");
  const ext = filePath.split(".").pop()?.toLowerCase() || "";

  // 1. TypeScript (.ts, .tsx, .d.ts)
  if (ext === "ts" || ext === "tsx" || filePath.endsWith(".d.ts")) {
    // 2.9.0: interface/type/enum com balanceamento (sem corte no meio).
    for (const sig of extractBalancedTypeSignatures(content)) {
      signatures.push({ ...sig, filePath });
    }
    let match: RegExpExecArray | null;
    // 2.9.0: caminho legado preservado, desativado em favor do balanceamento.
    const useLegacyTypeExtraction: boolean = false;
    if (useLegacyTypeExtraction) {
      // Interfaces (caminho anterior preservado)
      const ifaceRegex =
        /(?:export\s+)?interface\s+([a-zA-Z0-9_$]+)(?:<[^>]+>)?(?:\s+extends\s+[^{]+)?\s*\{([\s\S]*?)\n\}/g;
      while ((match = ifaceRegex.exec(content)) !== null) {
        const line = content.substring(0, match.index).split("\n").length;
        signatures.push({
          kind: "INTERFACE",
          name: match[1],
          filePath,
          signatureCode: match[0].trim(),
          line,
        });
      }

      // Type aliases
      const typeRegex =
        /(?:export\s+)?type\s+([a-zA-Z0-9_$]+)(?:<[^>]+>)?\s*=\s*([^;\n]+(?:;|\n))/g;
      while ((match = typeRegex.exec(content)) !== null) {
        const line = content.substring(0, match.index).split("\n").length;
        signatures.push({
          kind: "TYPE_ALIAS",
          name: match[1],
          filePath,
          signatureCode: match[0].trim(),
          line,
        });
      }

      // Enums
      const enumRegex =
        /(?:export\s+)?enum\s+([a-zA-Z0-9_$]+)\s*\{([\s\S]*?)\n\}/g;
      while ((match = enumRegex.exec(content)) !== null) {
        const line = content.substring(0, match.index).split("\n").length;
        signatures.push({
          kind: "ENUM",
          name: match[1],
          filePath,
          signatureCode: match[0].trim(),
          line,
        });
      }
    }
    // Exported function signatures (stripped bodies)
    const funcRegex =
      /export\s+(?:async\s+)?function\s+([a-zA-Z0-9_$]+)(?:<[^>]+>)?\s*\(([\s\S]*?)\)(?:\s*:\s*([^{]+))?\s*\{/g;
    while ((match = funcRegex.exec(content)) !== null) {
      const line = content.substring(0, match.index).split("\n").length;
      const funcName = match[1];
      const params = match[2].trim().replace(/\s+/g, " ");
      const returnType = match[3] ? `: ${match[3].trim()}` : "";
      signatures.push({
        kind: "FUNCTION_DECLARATION",
        name: funcName,
        filePath,
        signatureCode: `export function ${funcName}(${params})${returnType};`,
        line,
      });
    }

    // Exported classes (signature header only)
    const classRegex =
      /export\s+(?:abstract\s+)?class\s+([a-zA-Z0-9_$]+)(?:<[^>]+>)?(?:\s+extends\s+[^{]+)?(?:\s+implements\s+[^{]+)?\s*\{/g;
    while ((match = classRegex.exec(content)) !== null) {
      const line = content.substring(0, match.index).split("\n").length;
      signatures.push({
        kind: "CLASS_DECLARATION",
        name: match[1],
        filePath,
        signatureCode: `export declare class ${match[1]} { /* public methods & fields */ }`,
        line,
      });
    }
  }

  // 2. Python (.py)
  else if (ext === "py") {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const classMatch = line.match(
        /^class\s+([a-zA-Z0-9_]+)(?:\(([^)]*)\))?:/,
      );
      if (classMatch) {
        signatures.push({
          kind: "CLASS_DECLARATION",
          name: classMatch[1],
          filePath,
          signatureCode: line.trim(),
          line: i + 1,
        });
      }
      const funcMatch = line.match(
        /^(?:async\s+)?def\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)(?:\s*->\s*([^:]+))?:/,
      );
      if (funcMatch) {
        signatures.push({
          kind: "FUNCTION_DECLARATION",
          name: funcMatch[1],
          filePath,
          signatureCode: line.trim(),
          line: i + 1,
        });
      }
    }
  }

  // 3. Go (.go)
  else if (ext === "go") {
    const goIfaceRegex =
      /type\s+([a-zA-Z0-9_]+)\s+interface\s*\{([\s\S]*?)\n\}/g;
    let match: RegExpExecArray | null;
    while ((match = goIfaceRegex.exec(content)) !== null) {
      const line = content.substring(0, match.index).split("\n").length;
      signatures.push({
        kind: "INTERFACE",
        name: match[1],
        filePath,
        signatureCode: match[0].trim(),
        line,
      });
    }
    const goStructRegex = /type\s+([a-zA-Z0-9_]+)\s+struct\s*\{([\s\S]*?)\n\}/g;
    while ((match = goStructRegex.exec(content)) !== null) {
      const line = content.substring(0, match.index).split("\n").length;
      signatures.push({
        kind: "STRUCT",
        name: match[1],
        filePath,
        signatureCode: match[0].trim(),
        line,
      });
    }
  }

  // 4. Rust (.rs)
  else if (ext === "rs") {
    const rustTraitRegex =
      /pub\s+trait\s+([a-zA-Z0-9_]+)(?:<[^>]+>)?\s*\{([\s\S]*?)\n\}/g;
    let match: RegExpExecArray | null;
    while ((match = rustTraitRegex.exec(content)) !== null) {
      const line = content.substring(0, match.index).split("\n").length;
      signatures.push({
        kind: "TRAIT",
        name: match[1],
        filePath,
        signatureCode: match[0].trim(),
        line,
      });
    }
    const rustStructRegex =
      /pub\s+struct\s+([a-zA-Z0-9_]+)(?:<[^>]+>)?\s*\{([\s\S]*?)\n\}/g;
    while ((match = rustStructRegex.exec(content)) !== null) {
      const line = content.substring(0, match.index).split("\n").length;
      signatures.push({
        kind: "STRUCT",
        name: match[1],
        filePath,
        signatureCode: match[0].trim(),
        line,
      });
    }
  }

  // 5. JavaScript (.js, .jsx, .mjs)
  else if (ext === "js" || ext === "jsx" || ext === "mjs") {
    // Classes ES6
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const classMatch = line.match(/(?:export\s+)?class\s+([a-zA-Z0-9_$]+)/);
      if (classMatch) {
        signatures.push({
          kind: "CLASS_DECLARATION",
          name: classMatch[1],
          filePath,
          signatureCode: line.trim(),
          line: i + 1,
        });
      }
      const funcMatch = line.match(
        /export\s+(?:async\s+)?function\s+([a-zA-Z0-9_$]+)\s*\(([^)]*)\)/,
      );
      if (funcMatch) {
        signatures.push({
          kind: "FUNCTION_DECLARATION",
          name: funcMatch[1],
          filePath,
          signatureCode: `export function ${funcMatch[1]}(${funcMatch[2]});`,
          line: i + 1,
        });
      }
    }
  }

  return signatures;
}

export async function extractTypeSignatures(
  options: TypeSignatureExtractorOptions,
): Promise<TypeSignatureExtractorResult> {
  const { repoUrl, targetFilePath } = options;
  const warnings: string[] = [];
  const allSignatures: ExtractedTypeSignature[] = [];
  let totalRawChars = 0;
  let filesFoundCount = targetFilePath ? 1 : 0;
  let filesScannedCount = targetFilePath ? 1 : 0;

  // 1. Se um arquivo específico foi requisitado
  if (targetFilePath) {
    const fetched = await fetchRepoFile(repoUrl, targetFilePath);
    if (!fetched) {
      return {
        repoUrl,
        targetFilePath,
        isApplicable: false,
        message: `Não se aplica: O arquivo '${targetFilePath}' não foi encontrado no repositório.`,
        totalSignaturesCount: 0,
        tokensSavedEstimate: 0,
        signatures: [],
        warnings: [`Arquivo '${targetFilePath}' inexistente.`],
      };
    }

    if (fetched.isCorrupted) {
      warnings.push(
        `Arquivo '${targetFilePath}' está corrompido ou contém bytes inválidos.`,
      );
    }

    totalRawChars += fetched.content.length;
    const extracted = extractSignaturesFromSource(
      fetched.content,
      targetFilePath,
    );
    allSignatures.push(...extracted);

    if (allSignatures.length === 0) {
      const ext = targetFilePath.split(".").pop()?.toLowerCase();
      const reason =
        ext === "js" || ext === "jsx"
          ? `O arquivo '${targetFilePath}' é JavaScript puro sem tipagens TypeScript ou interfaces exportadas.`
          : `Nenhuma interface, tipo ou declaração pública exportada foi encontrada em '${targetFilePath}'.`;

      return {
        repoUrl,
        targetFilePath,
        isApplicable: false,
        message: `Não se aplica a esse arquivo: ${reason}`,
        totalSignaturesCount: 0,
        tokensSavedEstimate: 0,
        signatures: [],
        warnings,
      };
    }
  }

  // 2. Se nenhum arquivo foi especificado, escaneia os principais arquivos de código do repositório
  else {
    const files = await findRepoFiles(repoUrl, (p) => {
      const ext = p.split(".").pop()?.toLowerCase() || "";
      return (
        ["ts", "tsx", "py", "go", "rs", "js", "jsx", "mjs"].includes(ext) &&
        !p.includes(".test.") &&
        !p.includes(".spec.")
      );
    });

    if (files.length === 0) {
      return {
        repoUrl,
        isApplicable: false,
        message:
          "Não se aplica a esse repositório: Nenhum arquivo de código-fonte suportado foi encontrado.",
        totalSignaturesCount: 0,
        tokensSavedEstimate: 0,
        signatures: [],
        warnings,
      };
    }

    // 2.9.0: varre o repositório inteiro (antes: só os 15 primeiros,
    // o que no Pulse parava na letra C), em lotes concorrentes.
    filesFoundCount = files.length;
    const maxFilesToScan = files;
    for (
      let batchStart = 0;
      batchStart < maxFilesToScan.length;
      batchStart += 8
    ) {
      const batch = maxFilesToScan.slice(batchStart, batchStart + 8);
      await Promise.all(
        batch.map(async (filePath) => {
          const fetched = await fetchRepoFile(repoUrl, filePath);
          if (fetched && fetched.content) {
            if (fetched.isCorrupted) {
              warnings.push(`Arquivo '${filePath}' está corrompido.`);
            }
            totalRawChars += fetched.content.length;
            const extracted = extractSignaturesFromSource(
              fetched.content,
              filePath,
            );
            allSignatures.push(...extracted);
            filesScannedCount++;
          }
        }),
      );
    }

    if (allSignatures.length === 0) {
      return {
        repoUrl,
        isApplicable: false,
        message:
          "Não se aplica a esse repositório: Nenhuma assinatura de tipo ou interface TypeScript/AST foi encontrada nos arquivos analisados.",
        totalSignaturesCount: 0,
        tokensSavedEstimate: 0,
        signatures: [],
        warnings,
      };
    }
  }

  // 3. Cálculo de economia de tokens real
  const signatureChars = allSignatures.reduce(
    (acc, s) => acc + s.signatureCode.length,
    0,
  );
  // Teto lógico (2.11.0): a economia estimada nunca passa do tamanho do
  // documento base (arquivos lidos), na mesma unidade declarada.
  const rawTokensEstimate = Math.round(totalRawChars / 4);
  const signatureTokensEstimate = Math.round(signatureChars / 4);
  const tokensSavedEstimate = Math.min(
    rawTokensEstimate,
    Math.max(0, rawTokensEstimate - signatureTokensEstimate),
  );

  const scanComplete = filesScannedCount >= filesFoundCount;
  if (!scanComplete) {
    warnings.push(
      `Varredura parcial: ${filesScannedCount}/${filesFoundCount} arquivos lidos; a estimativa de tokens vale só para os arquivos lidos.`,
    );
  }
  return {
    repoUrl,
    targetFilePath,
    isApplicable: true,
    totalSignaturesCount: allSignatures.length,
    tokensSavedEstimate,
    rawTokensEstimate,
    signatureTokensEstimate,
    signatures: allSignatures,
    warnings,
    filesFound: filesFoundCount,
    filesScanned: filesScannedCount,
    scanComplete,
    tokensSavedBasis: `Estimativa em tokens (chars/4): base = ${rawTokensEstimate} tokens dos ${filesScannedCount} arquivo(s) lidos; assinaturas = ${signatureTokensEstimate} tokens de ${allSignatures.length} assinatura(s); economia estimada = base - assinaturas, limitada à base. Não é economia medida em uso real.`,
  };
}
