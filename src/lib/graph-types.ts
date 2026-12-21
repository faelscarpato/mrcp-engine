export type NodeKind = "module" | "file" | "function" | "external" | "config";

export type AnalysisQuality = "full" | "partial" | "degraded";
export type AnalysisSourceId =
  | "github-api"
  | "github-raw"
  | "deterministic"
  | "local-dir"
  | "website"
  | "none";

/** Monorepo tool detected during analysis, or "none" for single-package repos. */
export type MonorepoTool =
  | "pnpm"
  | "npm"
  | "yarn"
  | "turbo"
  | "nx"
  | "go-work"
  | "cargo-workspace"
  | "lerna"
  | "none";

export interface GraphNode {
  id: string;
  label: string;
  kind: NodeKind;
  path?: string;
  loc?: number;
  complexity?: number;
  group?: string;
  language?: string;
  entrypoint?: boolean;
  // Nó gerado por heurística (fallback determinístico), não por leitura do
  // arquivo. Qualquer consumidor de métricas tem que ignorá-lo: o loc/complexity
  // aqui vêm de um PRNG semeado pela URL, não do repositório.
  synthetic?: boolean;
  // Additional metadata for functions
  functionData?: {
    parameters?: string[];
    isMethod?: boolean;
    className?: string;
    line?: number;
    /** Linha final (1-based) do corpo da função. */
    endLine?: number;
    /** Linhas de código da função, sem brancos nem comentários (Lizard NLOC). */
    nloc?: number;
    /** Tokens léxicos não-triviais da função, sem comentários. */
    tokenCount?: number;
    /** Número de parâmetros formais (desestruturação conta como 1). */
    parameterCount?: number;
    /** Profundidade máxima de estruturas de controle aninhadas. */
    maxNestingDepth?: number;
    /** Complexidade cognitiva (incremento + nível de aninhamento). */
    cognitiveComplexity?: number;
    /**
     * Métricas perdoadas por supressão inline (`mrcp-forgive` /
     * `#lizard forgives`). `["all"]` = todas. Ausente = sem supressão.
     */
    forgivenMetrics?: Array<
      "ccn" | "nloc" | "nesting" | "params" | "cognitive" | "all"
    >;
    /** Motivo declarado na diretiva de supressão, quando houver. */
    forgivenReason?: string;
  };
}

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
  kind: "import" | "call" | "config";
}

export interface AdvancedModuleMetrics {
  module: string;
  afferentCoupling: number;
  efferentCoupling: number;
  instability: number;
  abstractness: number;
  distance: number;
  totalComplexity: number;
  isGodModule?: boolean;
}

export interface Cycle {
  nodes: string[];
  moduleLabels: string[];
}

export interface AnalysisMetrics {
  nodes: number;
  edges: number;
  modules: number;
  files: number;
  functions: number;
  externals: number;
  avgDegree: number;
  density: number;
  maxComplexity: number;
  warnings: string[];
  topByDegree?: Array<{ id: string; label: string; degree: number }>;
  hotspots?: Array<{ id: string; label: string; complexity: number }>;
  languages?: Record<string, number>;
  /** Per-module advanced architecture metrics (Sprint 4) */
  moduleMetrics?: AdvancedModuleMetrics[];
  /** Detected cyclic dependencies between modules */
  cycles?: Cycle[];
  /** Modules flagged as God Modules */
  godModules?: string[];
}

export interface Analysis {
  id: string;
  repoUrl: string;
  owner: string;
  repo: string;
  branch: string;
  createdAt: number;
  status: "success" | "partial" | "error";
  quality: AnalysisQuality;
  sourceUsed: AnalysisSourceId;
  attempted?: Array<{ id: AnalysisSourceId; ok: boolean; reason?: string }>;
  limitations?: string[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  metrics: AnalysisMetrics;
  /** Detected monorepo tool, or "none" for single-package repos. */
  monorepoTool?: MonorepoTool;
  /** Concrete workspace root directories (e.g. `packages/ui`, `apps/web`). */
  monorepoRoots?: string[];
}
