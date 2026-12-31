import { runAnalysis } from "./pipeline.js";
import { getCachedAnalysis } from "../cache.js";
import { fetchRepoFile } from "./repo-fetcher.js";

export interface ContextPackOptions {
  repoUrl: string;
  taskDescription: string;
  maxTokenBudget?: number;
}

export interface ContextItem {
  filePath: string;
  relevanceReason: string;
  extractedCodeSnippet: string;
  tokenCount: number;
}

export interface ContextPackResult {
  repoUrl: string;
  taskDescription: string;
  isApplicable: boolean;
  message?: string;
  estimatedTotalTokens: number;
  pruningEfficiency: string;
  contextPack: ContextItem[];
  compactPromptPayload: string;
  warnings: string[];
  /** 2.11.0: teto pedido e prova de que a estimativa entregue o respeita. */
  tokenBudget: number;
  budgetRespected: boolean;
  tokenEstimateMethod: string;
  omittedFiles: string[];
  truncatedFiles: string[];
}

/** Estimativa declarada: caracteres / 3.8, arredondado para cima. */
export function estimateContextTokens(text: string): number {
  return Math.max(0, Math.ceil(text.length / 3.8));
}

/**
 * Aplica o teto de tokens por prioridade determinística (a ordem dos itens
 * é a prioridade: primeiro os que casam com a tarefa, depois complexidade).
 * Corta linhas do fim dos itens menos prioritários e omite itens inteiros
 * quando necessário, declarando o que ficou de fora. Nunca entrega acima
 * do teto pela estimativa declarada.
 */
export function enforceTokenBudget(
  items: ContextItem[],
  maxTokenBudget: number,
  reservedTokens = 0,
): { items: ContextItem[]; omittedFiles: string[]; truncatedFiles: string[] } {
  const budget = Math.max(0, Math.floor(maxTokenBudget) - reservedTokens);
  const kept: ContextItem[] = [];
  const omittedFiles: string[] = [];
  const truncatedFiles: string[] = [];
  let used = 0;
  for (const item of items) {
    const remaining = budget - used;
    if (remaining <= 0) {
      omittedFiles.push(item.filePath);
      continue;
    }
    if (item.tokenCount <= remaining) {
      kept.push(item);
      used += item.tokenCount;
      continue;
    }
    // Corta o snippet linha a linha até caber no restante.
    const maxChars = Math.floor(remaining * 3.8);
    if (maxChars < 200) {
      omittedFiles.push(item.filePath);
      continue;
    }
    let snippet = item.extractedCodeSnippet.slice(0, maxChars);
    const lastNewline = snippet.lastIndexOf("\n");
    if (lastNewline > 100) snippet = snippet.slice(0, lastNewline);
    snippet += "\n// ... [trecho cortado pelo teto de tokens do MRCP]";
    while (estimateContextTokens(snippet) > remaining && snippet.length > 100) {
      snippet = snippet.slice(0, Math.floor(snippet.length * 0.9));
    }
    const tokenCount = estimateContextTokens(snippet);
    kept.push({ ...item, extractedCodeSnippet: snippet, tokenCount });
    truncatedFiles.push(item.filePath);
    used += tokenCount;
  }
  return { items: kept, omittedFiles, truncatedFiles };
}

function sliceRelevantCode(content: string, keywords: string[]): string {
  const lines = content.split("\n");
  if (lines.length <= 60) {
    return content;
  }

  const selectedLines = new Set<number>();

  // 1. Mantém os imports do topo
  for (let i = 0; i < Math.min(15, lines.length); i++) {
    if (
      lines[i].startsWith("import ") ||
      lines[i].startsWith("from ") ||
      lines[i].startsWith("require(")
    ) {
      selectedLines.add(i);
    }
  }

  // 2. Busca linhas que contêm palavras-chave da tarefa ou declarações de tipos/funções
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const matchesKw = keywords.some((kw) => line.toLowerCase().includes(kw));
    const isDeclaration =
      line.includes("export ") ||
      line.includes("interface ") ||
      line.includes("type ") ||
      line.includes("function ") ||
      line.includes("class ");

    if (matchesKw || isDeclaration) {
      // Pega uma janela de contexto ao redor da linha
      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length - 1, i + 6);
      for (let j = start; j <= end; j++) {
        selectedLines.add(j);
      }
    }
  }

  const sortedIndices = Array.from(selectedLines).sort((a, b) => a - b);
  if (sortedIndices.length === 0) {
    return (
      lines.slice(0, 40).join("\n") +
      "\n// ... [restante do arquivo omitido pelo MRCP Context Pruner]"
    );
  }

  const resultSnippets: string[] = [];
  let prevIdx = -1;

  for (const idx of sortedIndices) {
    if (prevIdx !== -1 && idx > prevIdx + 1) {
      resultSnippets.push(
        "\n  // ... [linhas intermediárias filtradas pelo MRCP Engine]\n",
      );
    }
    resultSnippets.push(lines[idx]);
    prevIdx = idx;
  }

  return resultSnippets.join("\n");
}

export async function buildContextPack(
  options: ContextPackOptions,
): Promise<ContextPackResult> {
  const { repoUrl, taskDescription, maxTokenBudget = 8000 } = options;
  const warnings: string[] = [];

  let graphData = await getCachedAnalysis(repoUrl, false);
  if (!graphData) {
    graphData = await runAnalysis({
      repoUrl,
      githubToken: process.env.GITHUB_TOKEN,
      maxFiles: 2000,
    });
  }

  const nodes: any[] = graphData?.analysis?.nodes || graphData?.nodes || [];
  const taskKeywords = taskDescription
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .map((w) => w.replace(/[^a-z0-9]/g, ""));

  const matchedNodes: any[] = [];
  for (const node of nodes) {
    if (node.kind !== "file") continue;

    const label = (node.label || "").toLowerCase();
    const nodePath = (node.path || node.id || "").toLowerCase();

    const matches = taskKeywords.some(
      (kw) => label.includes(kw) || nodePath.includes(kw),
    );
    if (matches || (node.complexity && node.complexity > 30)) {
      matchedNodes.push(node);
    }
  }

  if (matchedNodes.length === 0 && nodes.length > 0) {
    // Pega os arquivos de maior relevância / complexidade
    const sortedByComplexity = [...nodes]
      .filter((n) => n.kind === "file")
      .sort((a, b) => (b.complexity || 0) - (a.complexity || 0));
    if (sortedByComplexity.length > 0) {
      matchedNodes.push(sortedByComplexity[0]);
    }
  }

  if (matchedNodes.length === 0) {
    return {
      repoUrl,
      taskDescription,
      isApplicable: false,
      message: `Não se aplica a esse repositório: Nenhum arquivo de código foi encontrado para gerar o pacote de contexto para a tarefa '${taskDescription}'.`,
      estimatedTotalTokens: 0,
      pruningEfficiency: "0% (0 de 0 tokens estimados)",
      contextPack: [],
      compactPromptPayload: "",
      warnings,
      tokenBudget: maxTokenBudget,
      budgetRespected: true,
      tokenEstimateMethod: "ceil(caracteres / 3.8)",
      omittedFiles: [],
      truncatedFiles: [],
    };
  }

  // Prioridade determinística: casa com a tarefa primeiro, depois maior
  // complexidade. É esta ordem que o teto de tokens respeita ao cortar.
  const prioritizedNodes = [...matchedNodes].sort((a, b) => {
    const aMatch = taskKeywords.some((kw) =>
      `${a.label || ""} ${a.path || a.id || ""}`.toLowerCase().includes(kw),
    );
    const bMatch = taskKeywords.some((kw) =>
      `${b.label || ""} ${b.path || b.id || ""}`.toLowerCase().includes(kw),
    );
    if (aMatch !== bMatch) return aMatch ? -1 : 1;
    return (b.complexity || 0) - (a.complexity || 0);
  });
  const selectedNodes = prioritizedNodes.slice(0, 6);
  const contextPack: ContextItem[] = [];
  let totalRawChars = 0;
  let totalSnippetChars = 0;

  for (const node of selectedNodes) {
    const rawPath = node.path || node.id || node.label || "";
    const filePath = rawPath.replace(/^file:/, "").replace(/^mod:/, "");
    const fetched = await fetchRepoFile(repoUrl, filePath);

    if (!fetched || !fetched.content) {
      warnings.push(
        `Arquivo '${filePath}' não pôde ser recuperado para inclusão no Context Pack.`,
      );
      continue;
    }

    if (fetched.isCorrupted) {
      warnings.push(`Arquivo '${filePath}' está corrompido.`);
    }

    totalRawChars += fetched.content.length;
    const realSnippet = sliceRelevantCode(fetched.content, taskKeywords);
    totalSnippetChars += realSnippet.length;

    const tokens = Math.max(1, estimateContextTokens(realSnippet));

    contextPack.push({
      filePath,
      relevanceReason: `Módulo relevante para '${taskDescription}' (Complexidade: ${node.complexity || 1})`,
      extractedCodeSnippet: realSnippet,
      tokenCount: tokens,
    });
  }

  // Teto respeitado (2.11.0): reserva estimativa do cabeçalho do payload
  // e corta por prioridade até a estimativa entregue caber no orçamento.
  const payloadOverheadTokens = 220;
  const enforced = enforceTokenBudget(
    contextPack,
    maxTokenBudget,
    payloadOverheadTokens,
  );
  const budgetedPack = enforced.items;
  if (enforced.omittedFiles.length > 0) {
    warnings.push(
      `Teto de ${maxTokenBudget} tokens: ${enforced.omittedFiles.length} arquivo(s) omitido(s) por prioridade: ${enforced.omittedFiles.join(", ")}.`,
    );
  }
  if (enforced.truncatedFiles.length > 0) {
    warnings.push(
      `Teto de ${maxTokenBudget} tokens: trecho(s) truncado(s): ${enforced.truncatedFiles.join(", ")}.`,
    );
  }
  const totalTokens = budgetedPack.reduce(
    (acc, item) => acc + item.tokenCount,
    0,
  );
  const rawTokensEstimate = Math.max(
    totalTokens,
    Math.round(totalRawChars / 3.8),
  );
  const reductionPct =
    rawTokensEstimate > 0
      ? Math.round(
          ((rawTokensEstimate - totalTokens) / rawTokensEstimate) * 100,
        )
      : 0;
  const pruningEfficiency = `${Math.max(0, Math.min(95, reductionPct))}% de redução (${totalTokens} de ${rawTokensEstimate} tokens estimados dos arquivos completos selecionados; método: ceil(caracteres / 3.8))`;

  const savedTokens = Math.max(0, rawTokensEstimate - totalTokens);
  const costSaved = ((savedTokens / 1000) * 0.003).toFixed(2);

  const compactPromptPayload = `=== MRCP AST CONTEXT PACK ===
Task Objective: ${taskDescription}
Repository: ${repoUrl}

[MRCP Token ROI & Efficiency Proof]
- Raw Tokens Baseline (Full Files): ~${rawTokensEstimate.toLocaleString()} tokens
- MRCP Pruned Tokens: ~${totalTokens.toLocaleString()} tokens
- Direct Savings: ~${savedTokens.toLocaleString()} tokens (${pruningEfficiency})
- Estimated Cost Saved: ~$${costSaved} USD (basis: $0.003 per 1,000 saved tokens, illustrative)
- Token Budget: ${maxTokenBudget} tokens (respected: ${totalTokens + payloadOverheadTokens <= maxTokenBudget}; estimate method: ceil(characters / 3.8), payload header reserved)
${enforced.omittedFiles.length ? `- Omitted by budget: ${enforced.omittedFiles.join(", ")}\n` : ""}${enforced.truncatedFiles.length ? `- Truncated by budget: ${enforced.truncatedFiles.join(", ")}\n` : ""}
Target Modules Sliced (${budgetedPack.length}):
${budgetedPack.map((item) => `--- File: ${item.filePath} (${item.relevanceReason}) ---\n${item.extractedCodeSnippet}`).join("\n\n")}
=== END AST CONTEXT PACK ===`;

  return {
    repoUrl,
    taskDescription,
    isApplicable: true,
    estimatedTotalTokens: totalTokens,
    pruningEfficiency,
    contextPack: budgetedPack,
    compactPromptPayload,
    warnings,
    tokenBudget: maxTokenBudget,
    budgetRespected: totalTokens + payloadOverheadTokens <= maxTokenBudget,
    tokenEstimateMethod: "ceil(caracteres / 3.8)",
    omittedFiles: enforced.omittedFiles,
    truncatedFiles: enforced.truncatedFiles,
  };
}
