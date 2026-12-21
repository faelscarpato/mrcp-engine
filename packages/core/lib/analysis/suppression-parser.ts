// Supressão inline de métricas por função (Fase 3 — MRCP × Lizard).
//
// Diretivas aceitas, em comentário imediatamente acima da assinatura, na
// própria linha da assinatura ou na primeira linha do bloco:
//
//   // mrcp-forgive
//   /* mrcp-forgive */
//   # mrcp-forgive
//   // mrcp-forgive[ccn, nesting]: parser binário de PDF
//   #lizard forgives            (compatibilidade com o Lizard)
//   // #lizard forgives
//
// Contrato v2: sem colchetes (ou `#lizard forgives`) perdoa tudo
// (`forgivenMetrics: ["all"]`); com colchetes perdoa só as métricas
// nomeadas. Aliases são normalizados (`complexity` -> `ccn`,
// `parameterCount` -> `params`, `maxNestingDepth` -> `nesting`,
// `cognitiveComplexity` -> `cognitive`, `loc` -> `nloc`).
// A função continua existindo no grafo; a supressão só a tira de hotspots,
// penalidades e bloqueios da métrica correspondente.

export type ForgivenMetric =
  "ccn" | "nloc" | "nesting" | "params" | "cognitive" | "all";

export const FORGIVEN_METRICS: readonly ForgivenMetric[] = [
  "ccn",
  "nloc",
  "nesting",
  "params",
  "cognitive",
  "all",
];

const METRIC_ALIASES: Record<string, ForgivenMetric> = {
  ccn: "ccn",
  complexity: "ccn",
  cyclomatic: "ccn",
  cyclomaticcomplexity: "ccn",
  nloc: "nloc",
  loc: "nloc",
  lines: "nloc",
  nesting: "nesting",
  nd: "nesting",
  depth: "nesting",
  maxnestingdepth: "nesting",
  params: "params",
  parameters: "params",
  parametercount: "params",
  cognitive: "cognitive",
  cognitivecomplexity: "cognitive",
  all: "all",
  "*": "all",
};

export interface Suppression {
  /** Métricas perdoadas; `["all"]` = todas. */
  forgivenMetrics: ForgivenMetric[];
  /** Motivo declarado depois de `:` (ou texto livre), quando houver. */
  reason?: string;
  /** Linha (1-based) onde a diretiva foi encontrada. */
  line: number;
  /** Texto bruto da linha da diretiva, aparado. */
  raw: string;
}

/**
 * Normaliza um nome de métrica para o contrato v2. Devolve `null` para
 * nomes fora do contrato (ex.: `tokens`, que não é perdoável na v2).
 */
export function normalizeForgivenMetric(metric: string): ForgivenMetric | null {
  const key = metric
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  return METRIC_ALIASES[key] ?? null;
}

const DIRECTIVE_RE =
  /(?:\bmrcp-forgive(?:\[([^\]]*)\])?|#\s*lizard\s+forgives\b)\s*(?::\s*|\s+-\s+|\s+)?(.*?)\s*$/i;

/**
 * Procura a diretiva numa única linha de texto. Devolve `null` se a linha
 * não contém `mrcp-forgive` nem `#lizard forgives` dentro de comentário.
 */
export function parseSuppressionLine(
  lineText: string,
  line = 0,
): Suppression | null {
  const match = DIRECTIVE_RE.exec(lineText);
  if (!match) return null;
  // A diretiva só vale dentro de comentário, não em string/código da linha.
  const prefix = lineText.slice(0, match.index);
  if (!/(\/\/|\/\*|#|^\s*\*)/.test(prefix) && !match[0].startsWith("#")) {
    return null;
  }

  let forgivenMetrics: ForgivenMetric[];
  if (match[1] === undefined) {
    forgivenMetrics = ["all"];
  } else {
    const parsed = match[1]
      .split(/[,\s]+/)
      .map((m) => m.trim())
      .filter(Boolean)
      .map(normalizeForgivenMetric)
      .filter((m): m is ForgivenMetric => m !== null);
    // `mrcp-forgive[]` (lista vazia) perdoa tudo, igual à forma sem lista.
    // Lista só com nomes fora do contrato perdoa nada ([]), sem inventar.
    forgivenMetrics =
      match[1].trim().length === 0 ? ["all"] : [...new Set(parsed)];
    if (forgivenMetrics.includes("all")) forgivenMetrics = ["all"];
  }

  const reason = (match[2] ?? "").replace(/\*\/\s*$/, "").trim();

  return {
    forgivenMetrics,
    ...(reason ? { reason } : {}),
    line,
    raw: lineText.trim(),
  };
}

function isCommentOnlyLine(lineText: string): boolean {
  const trimmed = lineText.trim();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*")
  );
}

/**
 * Procura a diretiva de supressão de uma função cuja assinatura começa em
 * `functionLine` (1-based): bloco de comentários contíguo imediatamente
 * acima, a própria linha da assinatura, ou a primeira linha do bloco
 * (quando a assinatura ainda não fechou o corpo na mesma linha).
 */
export function parseSuppression(
  content: string,
  functionLine: number,
): Suppression | null {
  if (!content || functionLine < 1) return null;
  const lines = content.split(/\r?\n/);
  const idx = functionLine - 1;
  if (idx >= lines.length) return null;

  // Bloco de comentários contíguo acima da assinatura (doc comment incluso).
  for (let i = idx - 1; i >= 0 && idx - i <= 10; i--) {
    if (!isCommentOnlyLine(lines[i])) break;
    const found = parseSuppressionLine(lines[i], i + 1);
    if (found) return found;
  }

  // Na própria linha da assinatura (comentário ao final dela).
  const sameLine = parseSuppressionLine(lines[idx], functionLine);
  if (sameLine) return sameLine;

  // Primeira linha do bloco: só se ela for comentário e o corpo ainda
  // estiver aberto (senão o comentário pertence à próxima declaração).
  const signature = lines[idx];
  const opens = (signature.match(/\{/g) ?? []).length;
  const closes = (signature.match(/\}/g) ?? []).length;
  const bodyStillOpen = opens === 0 || opens > closes;
  if (
    bodyStillOpen &&
    idx + 1 < lines.length &&
    isCommentOnlyLine(lines[idx + 1])
  ) {
    return parseSuppressionLine(lines[idx + 1], idx + 2);
  }

  return null;
}

/**
 * A métrica está perdoada? Aceita a lista do contrato, uma Suppression ou
 * um nó/objeto com `forgivenMetrics`. Alias também é aceito na consulta.
 */
export function isMetricForgiven(
  source:
    | readonly string[]
    | Pick<Suppression, "forgivenMetrics">
    | { forgivenMetrics?: readonly string[] }
    | null
    | undefined,
  metric: ForgivenMetric | string,
): boolean {
  if (!source) return false;
  const list: readonly string[] = Array.isArray(source)
    ? source
    : ((source as { forgivenMetrics?: readonly string[] }).forgivenMetrics ??
      []);
  if (list.includes("all")) return true;
  const normalized = normalizeForgivenMetric(metric);
  return normalized !== null && list.includes(normalized);
}

/**
 * Anota um objeto com `line` (ex.: ExtractedFunction) com os campos de
 * supressão do contrato v2, quando houver diretiva. Não muta o original.
 */
export function annotateSuppression<T extends { line: number }>(
  content: string,
  fn: T,
): T & { forgivenMetrics?: ForgivenMetric[]; forgivenReason?: string } {
  const suppression = parseSuppression(content, fn.line);
  if (!suppression) return { ...fn };
  return {
    ...fn,
    forgivenMetrics: suppression.forgivenMetrics,
    ...(suppression.reason ? { forgivenReason: suppression.reason } : {}),
  };
}
