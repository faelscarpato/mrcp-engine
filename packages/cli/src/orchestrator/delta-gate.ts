/**
 * Delta Gate (Fase 6, especificação travada v2) — não-regressão pareada.
 *
 * Filosofia: teto estático vale para função NOVA; função legada acima do teto
 * passa desde que não regrida contra o baseline (catraca: o teto novo é o
 * valor aprovado menor). Subir 1 ponto de CCN ou nesting sem
 * `forgivenMetrics` bloqueia, com instrução cirúrgica de extrair sub-função.
 *
 * Módulo puro e testável: sem fs, sem relógio implícito (capturedAt é
 * parâmetro), sem importar o core. A persistência em
 * `.mrcp/gatekeeper-baseline.json` é responsabilidade do MrcpGatekeeper.
 */

export type DeltaForgivenMetric =
  "ccn" | "nloc" | "nesting" | "params" | "cognitive" | "all";

export interface DeltaGateFunctionInput {
  filePath: string;
  className?: string | null;
  funcName: string;
  occurrenceIndex?: number;
  ccn: number;
  maxNestingDepth?: number;
  parameterCount?: number;
  nloc?: number;
  cognitiveComplexity?: number;
  forgivenMetrics?: DeltaForgivenMetric[];
  forgivenReason?: string;
  /** Só para ordenar ocorrências homônimas; nunca entra na chave estável. */
  line?: number;
}

export interface BaselineFunctionMetrics {
  ccn: number;
  maxNestingDepth: number;
  parameterCount: number;
  nloc: number;
}

export interface BaselineFileEntry {
  fileComplexity: number;
  functions: Record<string, BaselineFunctionMetrics>;
}

export interface GatekeeperBaseline {
  headCommit?: string;
  capturedAt: number;
  files: Record<string, BaselineFileEntry>;
  /** Extensão opcional para o gate de clones (ausente = não medido). */
  duplicationPercentage?: number;
  totalCloneGroups?: number;
}

export interface DeltaGateThresholds {
  /** Teto de CCN para função nova. Padrão 15. */
  maxCcn?: number;
  /** Teto de nesting para função nova. Padrão 4. */
  maxNestingDepth?: number;
  /** Teto de parâmetros para função nova. Padrão 5. */
  maxParameterCount?: number;
  /** Aumento tolerado de grupos de clones. Padrão 0. */
  cloneGroupTolerance?: number;
  /** Aumento tolerado (pontos percentuais) de duplicação. Padrão 0. */
  duplicationPercentageTolerance?: number;
}

export interface DeltaGateCurrentInput {
  functions: DeltaGateFunctionInput[];
  fileComplexities?: Record<string, number>;
  duplicationPercentage?: number;
  totalCloneGroups?: number;
}

export interface DeltaGateViolation {
  ruleId: string;
  filePath: string;
  funcName?: string;
  stableKey?: string;
  metric: "ccn" | "nesting" | "params" | "duplicate";
  baselineValue: number | null;
  currentValue: number;
  limit?: number;
  message: string;
  instruction: string;
}

export interface DeltaGateImprovement {
  stableKey: string;
  filePath: string;
  funcName: string;
  metric: "ccn" | "nesting";
  baselineValue: number;
  currentValue: number;
}

export interface DeltaGateResult {
  approved: boolean;
  /** true quando não há baseline: observa, não inventa regressão. */
  observation: boolean;
  violations: DeltaGateViolation[];
  improvements: DeltaGateImprovement[];
  newFunctions: string[];
  removedFunctions: string[];
  warnings: string[];
  limitations: string[];
}

export const DEFAULT_DELTA_THRESHOLDS: Required<DeltaGateThresholds> = {
  maxCcn: 15,
  maxNestingDepth: 4,
  maxParameterCount: 5,
  cloneGroupTolerance: 0,
  duplicationPercentageTolerance: 0,
};

export function normalizeDeltaFilePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Identidade estável da função entre baseline e estado atual, sem linha:
 * mover a função dentro do arquivo não a transforma em função nova.
 * `filePath + "::" + (className || "<module>") + "::" + funcName + "#" + occurrenceIndex`
 */
export function buildStableFunctionKey(fn: {
  filePath: string;
  className?: string | null;
  funcName: string;
  occurrenceIndex?: number;
}): string {
  return (
    `${normalizeDeltaFilePath(fn.filePath)}::` +
    `${fn.className || "<module>"}::` +
    `${fn.funcName}#${fn.occurrenceIndex ?? 0}`
  );
}

/**
 * Atribui occurrenceIndex a homônimas (mesmo arquivo+classe+nome) na ordem de
 * linha quando disponível. Quem já traz occurrenceIndex mantém o seu.
 */
export function assignOccurrenceIndexes(
  functions: DeltaGateFunctionInput[],
): Array<DeltaGateFunctionInput & { occurrenceIndex: number }> {
  const groups = new Map<string, number[]>();
  functions.forEach((fn, idx) => {
    const groupKey = `${normalizeDeltaFilePath(fn.filePath)}::${fn.className || "<module>"}::${fn.funcName}`;
    const list = groups.get(groupKey) ?? [];
    list.push(idx);
    groups.set(groupKey, list);
  });

  const result = functions.map((fn) => ({
    ...fn,
    filePath: normalizeDeltaFilePath(fn.filePath),
    occurrenceIndex: fn.occurrenceIndex ?? 0,
  }));

  for (const indexes of groups.values()) {
    const ordered = [...indexes].sort((a, b) => {
      const lineA = functions[a].line ?? Number.MAX_SAFE_INTEGER;
      const lineB = functions[b].line ?? Number.MAX_SAFE_INTEGER;
      return lineA - lineB || a - b;
    });
    ordered.forEach((originalIdx, occurrence) => {
      if (functions[originalIdx].occurrenceIndex === undefined) {
        result[originalIdx].occurrenceIndex = occurrence;
      }
    });
  }
  return result;
}

function isForgiven(
  fn: DeltaGateFunctionInput,
  metric: DeltaForgivenMetric,
): boolean {
  const metrics = fn.forgivenMetrics ?? [];
  return metrics.includes("all") || metrics.includes(metric);
}

function toBaselineMetrics(
  fn: DeltaGateFunctionInput,
): BaselineFunctionMetrics {
  return {
    ccn: fn.ccn,
    maxNestingDepth: fn.maxNestingDepth ?? 0,
    parameterCount: fn.parameterCount ?? 0,
    nloc: fn.nloc ?? 0,
  };
}

export interface BuildBaselineOptions {
  headCommit?: string;
  capturedAt?: number;
  fileComplexities?: Record<string, number>;
  duplicationPercentage?: number;
  totalCloneGroups?: number;
}

/**
 * Monta a foto do baseline na estrutura travada v2. `fileComplexity` vem do
 * mapa fornecido (complexidade do nó de arquivo); sem mapa, é a soma dos CCNs
 * das funções do arquivo — derivação declarada, não medição inventada.
 */
export function buildBaselineSnapshot(
  functions: DeltaGateFunctionInput[],
  options: BuildBaselineOptions = {},
): GatekeeperBaseline {
  const files: Record<string, BaselineFileEntry> = {};
  for (const fn of assignOccurrenceIndexes(functions)) {
    const entry = (files[fn.filePath] ??= {
      fileComplexity: 0,
      functions: {},
    });
    entry.functions[buildStableFunctionKey(fn)] = toBaselineMetrics(fn);
  }
  for (const [filePath, entry] of Object.entries(files)) {
    const provided = options.fileComplexities?.[filePath];
    entry.fileComplexity =
      provided ??
      Object.values(entry.functions).reduce((sum, f) => sum + f.ccn, 0);
  }
  // Arquivos medidos sem função também entram na foto.
  for (const [filePath, complexity] of Object.entries(
    options.fileComplexities ?? {},
  )) {
    const normalized = normalizeDeltaFilePath(filePath);
    if (!files[normalized]) {
      files[normalized] = { fileComplexity: complexity, functions: {} };
    }
  }
  return {
    headCommit: options.headCommit,
    capturedAt: options.capturedAt ?? Date.now(),
    files,
    duplicationPercentage: options.duplicationPercentage,
    totalCloneGroups: options.totalCloneGroups,
  };
}

function extractInstruction(
  fn: DeltaGateFunctionInput,
  metricLabel: string,
  before: number | null,
  after: number,
  limit: number,
  rule: DeltaForgivenMetric,
): string {
  const delta =
    before === null
      ? `${metricLabel} ${after} (teto ${limit})`
      : `${metricLabel} ${before} → ${after} (teto ${limit})`;
  return (
    `Extraia uma sub-função de \`${fn.funcName}\` em ${fn.filePath} (${delta}): ` +
    `mova branches/blocos aninhados para uma função auxiliar até voltar a ` +
    `${metricLabel} ≤ ${before === null ? limit : Math.min(limit, before)}, ` +
    `ou registre \`// mrcp-forgive[${rule}]: motivo\` acima da função se a ` +
    `densidade for intencional.`
  );
}

/**
 * Avalia o estado atual contra o baseline.
 *
 * - Sem baseline: modo observação (aprova com aviso).
 * - Função nova: ccn ≤ 15, nesting ≤ 4, params ≤ 5, salvo forgivenMetrics.
 * - Legada: acima do teto passa se não regredir ccn nem nesting; subir
 *   1 ponto sem perdão bloqueia. Params legada só bloqueia se estourar o
 *   teto E piorar vs baseline.
 * - Clones: aumento de grupos/percentual além da tolerância bloqueia,
 *   apenas quando medido nos dois lados.
 */
export function evaluateDeltaGate(
  baseline: GatekeeperBaseline | null,
  current: DeltaGateCurrentInput,
  thresholds: DeltaGateThresholds = {},
): DeltaGateResult {
  const limits = { ...DEFAULT_DELTA_THRESHOLDS, ...thresholds };
  const currentFunctions = assignOccurrenceIndexes(current.functions);
  const currentKeys = new Set(currentFunctions.map(buildStableFunctionKey));

  if (!baseline) {
    return {
      approved: true,
      observation: true,
      violations: [],
      improvements: [],
      newFunctions: [...currentKeys],
      removedFunctions: [],
      warnings: [
        "Delta Gate em modo observação: sem baseline, nenhuma regressão foi avaliada. Capture a foto inicial para ativar a catraca.",
      ],
      limitations: [],
    };
  }

  const violations: DeltaGateViolation[] = [];
  const improvements: DeltaGateImprovement[] = [];
  const newFunctions: string[] = [];
  const limitations: string[] = [];
  const baselineKeys = new Set<string>();
  for (const entry of Object.values(baseline.files)) {
    for (const key of Object.keys(entry.functions)) baselineKeys.add(key);
  }

  for (const fn of currentFunctions) {
    const stableKey = buildStableFunctionKey(fn);
    const base = baseline.files[fn.filePath]?.functions[stableKey];

    if (!base) {
      newFunctions.push(stableKey);
      if (fn.ccn > limits.maxCcn && !isForgiven(fn, "ccn")) {
        violations.push({
          ruleId: "DELTA-NEW-CCN",
          filePath: fn.filePath,
          funcName: fn.funcName,
          stableKey,
          metric: "ccn",
          baselineValue: null,
          currentValue: fn.ccn,
          limit: limits.maxCcn,
          message: `Função nova \`${fn.funcName}\` em ${fn.filePath} nasceu com CCN ${fn.ccn}, acima do teto ${limits.maxCcn}.`,
          instruction: extractInstruction(
            fn,
            "CCN",
            null,
            fn.ccn,
            limits.maxCcn,
            "ccn",
          ),
        });
      }
      if (fn.maxNestingDepth === undefined) {
        limitations.push(
          `Nesting de \`${fn.funcName}\` (${fn.filePath}) não medido; teto de nesting não avaliado para esta função.`,
        );
      } else if (
        fn.maxNestingDepth > limits.maxNestingDepth &&
        !isForgiven(fn, "nesting")
      ) {
        violations.push({
          ruleId: "DELTA-NEW-NESTING",
          filePath: fn.filePath,
          funcName: fn.funcName,
          stableKey,
          metric: "nesting",
          baselineValue: null,
          currentValue: fn.maxNestingDepth,
          limit: limits.maxNestingDepth,
          message: `Função nova \`${fn.funcName}\` em ${fn.filePath} nasceu com nesting ${fn.maxNestingDepth}, acima do teto ${limits.maxNestingDepth}.`,
          instruction: extractInstruction(
            fn,
            "nesting",
            null,
            fn.maxNestingDepth,
            limits.maxNestingDepth,
            "nesting",
          ),
        });
      }
      if (fn.parameterCount === undefined) {
        limitations.push(
          `Parâmetros de \`${fn.funcName}\` (${fn.filePath}) não medidos; teto de params não avaliado para esta função.`,
        );
      } else if (
        fn.parameterCount > limits.maxParameterCount &&
        !isForgiven(fn, "params")
      ) {
        violations.push({
          ruleId: "DELTA-NEW-PARAMS",
          filePath: fn.filePath,
          funcName: fn.funcName,
          stableKey,
          metric: "params",
          baselineValue: null,
          currentValue: fn.parameterCount,
          limit: limits.maxParameterCount,
          message: `Função nova \`${fn.funcName}\` em ${fn.filePath} nasceu com ${fn.parameterCount} parâmetros, acima do teto ${limits.maxParameterCount}.`,
          instruction:
            `Agrupe os parâmetros de \`${fn.funcName}\` em ${fn.filePath} num objeto de opções ` +
            `(params ${fn.parameterCount} → ≤ ${limits.maxParameterCount}), ou registre ` +
            `\`// mrcp-forgive[params]: motivo\` acima da função se a assinatura for intencional.`,
        });
      }
      continue;
    }

    // Legada: catraca — melhorar ou manter aprova mesmo acima do teto.
    if (fn.ccn < base.ccn) {
      improvements.push({
        stableKey,
        filePath: fn.filePath,
        funcName: fn.funcName,
        metric: "ccn",
        baselineValue: base.ccn,
        currentValue: fn.ccn,
      });
    } else if (fn.ccn > base.ccn && !isForgiven(fn, "ccn")) {
      violations.push({
        ruleId: "DELTA-CCN-REGRESSION",
        filePath: fn.filePath,
        funcName: fn.funcName,
        stableKey,
        metric: "ccn",
        baselineValue: base.ccn,
        currentValue: fn.ccn,
        limit: limits.maxCcn,
        message: `\`${fn.funcName}\` em ${fn.filePath} regrediu: CCN ${base.ccn} → ${fn.ccn}.`,
        instruction: extractInstruction(
          fn,
          "CCN",
          base.ccn,
          fn.ccn,
          limits.maxCcn,
          "ccn",
        ),
      });
    }

    if (fn.maxNestingDepth !== undefined) {
      if (fn.maxNestingDepth < base.maxNestingDepth) {
        improvements.push({
          stableKey,
          filePath: fn.filePath,
          funcName: fn.funcName,
          metric: "nesting",
          baselineValue: base.maxNestingDepth,
          currentValue: fn.maxNestingDepth,
        });
      } else if (
        fn.maxNestingDepth > base.maxNestingDepth &&
        !isForgiven(fn, "nesting")
      ) {
        violations.push({
          ruleId: "DELTA-NESTING-REGRESSION",
          filePath: fn.filePath,
          funcName: fn.funcName,
          stableKey,
          metric: "nesting",
          baselineValue: base.maxNestingDepth,
          currentValue: fn.maxNestingDepth,
          limit: limits.maxNestingDepth,
          message: `\`${fn.funcName}\` em ${fn.filePath} regrediu: nesting ${base.maxNestingDepth} → ${fn.maxNestingDepth}.`,
          instruction: extractInstruction(
            fn,
            "nesting",
            base.maxNestingDepth,
            fn.maxNestingDepth,
            limits.maxNestingDepth,
            "nesting",
          ),
        });
      }
    }

    if (
      fn.parameterCount !== undefined &&
      fn.parameterCount > limits.maxParameterCount &&
      fn.parameterCount > base.parameterCount &&
      !isForgiven(fn, "params")
    ) {
      violations.push({
        ruleId: "DELTA-PARAMS-REGRESSION",
        filePath: fn.filePath,
        funcName: fn.funcName,
        stableKey,
        metric: "params",
        baselineValue: base.parameterCount,
        currentValue: fn.parameterCount,
        limit: limits.maxParameterCount,
        message: `\`${fn.funcName}\` em ${fn.filePath} regrediu: params ${base.parameterCount} → ${fn.parameterCount} (teto ${limits.maxParameterCount}).`,
        instruction:
          `Agrupe os parâmetros novos de \`${fn.funcName}\` em ${fn.filePath} num objeto de opções ` +
          `(params ${base.parameterCount} → ${fn.parameterCount}), ou registre ` +
          `\`// mrcp-forgive[params]: motivo\` acima da função se a assinatura for intencional.`,
      });
    }
  }

  const removedFunctions = [...baselineKeys].filter(
    (key) => !currentKeys.has(key),
  );

  // Clones: só avalia quando medido nos dois lados.
  if (
    baseline.totalCloneGroups !== undefined &&
    current.totalCloneGroups !== undefined
  ) {
    if (
      current.totalCloneGroups >
      baseline.totalCloneGroups + limits.cloneGroupTolerance
    ) {
      violations.push({
        ruleId: "DELTA-CLONES",
        filePath: "<workspace>",
        metric: "duplicate",
        baselineValue: baseline.totalCloneGroups,
        currentValue: current.totalCloneGroups,
        message: `Grupos de código duplicado aumentaram: ${baseline.totalCloneGroups} → ${current.totalCloneGroups}.`,
        instruction:
          "Extraia o bloco clonado novo para um helper compartilhado em vez de copiar; " +
          "rode o detector de duplicados para localizar os pares antes/depois.",
      });
    }
  } else if (
    baseline.totalCloneGroups !== undefined ||
    current.totalCloneGroups !== undefined
  ) {
    limitations.push(
      "Clones medidos só de um lado (baseline ou atual); gate de duplicação não avaliado.",
    );
  }
  if (
    baseline.duplicationPercentage !== undefined &&
    current.duplicationPercentage !== undefined &&
    current.duplicationPercentage >
      baseline.duplicationPercentage + limits.duplicationPercentageTolerance
  ) {
    violations.push({
      ruleId: "DELTA-DUPLICATION",
      filePath: "<workspace>",
      metric: "duplicate",
      baselineValue: baseline.duplicationPercentage,
      currentValue: current.duplicationPercentage,
      message: `Duplicação aumentou: ${baseline.duplicationPercentage}% → ${current.duplicationPercentage}%.`,
      instruction:
        "Extraia os blocos clonados novos para helpers compartilhados até a duplicação voltar ao baseline.",
    });
  }

  return {
    approved: violations.length === 0,
    observation: false,
    violations,
    improvements,
    newFunctions,
    removedFunctions,
    warnings: [],
    limitations,
  };
}

/**
 * Catraca: devolve um novo baseline atualizando SOMENTE as entradas dos
 * arquivos informados (targetFiles/arquivo alterado aprovado). O teto novo
 * dessas funções é o valor aprovado — menor ou igual ao anterior para
 * legadas sem perdão. Arquivo atualizado sem funções sai do baseline.
 */
export function ratchetBaseline(
  baseline: GatekeeperBaseline,
  current: DeltaGateCurrentInput,
  filePathsToUpdate: string[],
  options: BuildBaselineOptions = {},
): GatekeeperBaseline {
  const next: GatekeeperBaseline = {
    headCommit: options.headCommit ?? baseline.headCommit,
    capturedAt: options.capturedAt ?? Date.now(),
    files: JSON.parse(JSON.stringify(baseline.files)) as Record<
      string,
      BaselineFileEntry
    >,
    duplicationPercentage:
      options.duplicationPercentage ?? baseline.duplicationPercentage,
    totalCloneGroups: options.totalCloneGroups ?? baseline.totalCloneGroups,
  };

  const currentFunctions = assignOccurrenceIndexes(current.functions);
  for (const rawPath of filePathsToUpdate) {
    const filePath = normalizeDeltaFilePath(rawPath);
    const fileFunctions = currentFunctions.filter(
      (fn) => fn.filePath === filePath,
    );
    const providedComplexity =
      options.fileComplexities?.[filePath] ??
      current.fileComplexities?.[filePath];
    if (fileFunctions.length === 0 && providedComplexity === undefined) {
      delete next.files[filePath];
      continue;
    }
    const functions: Record<string, BaselineFunctionMetrics> = {};
    for (const fn of fileFunctions) {
      functions[buildStableFunctionKey(fn)] = toBaselineMetrics(fn);
    }
    next.files[filePath] = {
      fileComplexity:
        providedComplexity ??
        fileFunctions.reduce((sum, fn) => sum + fn.ccn, 0),
      functions,
    };
  }
  return next;
}
