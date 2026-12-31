import { runAnalysis } from "./pipeline.js";
import { getCachedAnalysis } from "../cache.js";
import { architectureRecognition } from "./recognizers-2-9.js";

export interface ArchitectureDriftOptions {
  repoUrl: string;
  architectureType?:
    "CLEAN_ARCHITECTURE" | "HEXAGONAL" | "FEATURE_FIRST" | "LAYERED";
  maxAllowedCyclicDependencies?: number;
}

export interface ArchitectureViolation {
  ruleId: string;
  sourceModule: string;
  targetModule: string;
  violationType:
    | "UNAUTHORIZED_CROSS_LAYER_IMPORT"
    | "CIRCULAR_DEPENDENCY"
    | "GOD_MODULE_EXPANSION";
  severity: "WARNING" | "ERROR";
  explanation: string;
}

export interface ArchitectureDriftResult {
  repoUrl: string;
  architectureType: string;
  /** null = padrão não reconhecido com confiança (2.9.0), sem nota inventada. */
  complianceScore: number | null;
  cyclicDependenciesFound: number;
  violations: ArchitectureViolation[];
  complianceStatus?: "scored" | "indeterminate";
  recognitionMarkers?: string[];
  /** 2.11.0: tipo pedido/declarado vs. tipo reconhecido por evidência. */
  declaredArchitectureType?: string;
  recognitionStatus?: "recognized" | "indeterminate";
  message?: string;
}

export async function detectArchitectureDrift(
  options: ArchitectureDriftOptions,
): Promise<ArchitectureDriftResult> {
  const {
    repoUrl,
    architectureType = "CLEAN_ARCHITECTURE",
    maxAllowedCyclicDependencies = 0,
  } = options;

  let graphData = await getCachedAnalysis(repoUrl, false);
  if (!graphData) {
    graphData = await runAnalysis({
      repoUrl,
      githubToken: process.env.GITHUB_TOKEN,
      maxFiles: 2000,
    });
  }

  const nodes: any[] = graphData?.analysis?.nodes || graphData?.nodes || [];
  const edges: any[] = graphData?.analysis?.edges || graphData?.edges || [];

  const violations: ArchitectureViolation[] = [];
  let cyclicCount = 0;

  // 1. Detecção de Ciclos Diretos (A -> B e B -> A)
  const edgeSet = new Set<string>();
  for (const edge of edges) {
    edgeSet.add(`${edge.source}->${edge.target}`);
  }

  for (const edge of edges) {
    const reverseKey = `${edge.target}->${edge.source}`;
    if (edgeSet.has(reverseKey) && edge.source < edge.target) {
      cyclicCount++;
      violations.push({
        ruleId: "ARCH-CYCLIC-001",
        sourceModule: edge.source,
        targetModule: edge.target,
        violationType: "CIRCULAR_DEPENDENCY",
        severity: "ERROR",
        explanation: `Dependência circular direta detectada entre ${edge.source} e ${edge.target}.`,
      });
    }
  }

  // 2. Validação de Regras de Camadas (Clean Architecture)
  for (const edge of edges) {
    const src = edge.source.toLowerCase();
    const tgt = edge.target.toLowerCase();

    // Regra: Módulos de domínio/core não devem importar módulos de infraestrutura/UI
    if (
      (src.includes("core") || src.includes("domain")) &&
      (tgt.includes("ui") || tgt.includes("app") || tgt.includes("vscode"))
    ) {
      violations.push({
        ruleId: "ARCH-LAYER-002",
        sourceModule: edge.source,
        targetModule: edge.target,
        violationType: "UNAUTHORIZED_CROSS_LAYER_IMPORT",
        severity: "ERROR",
        explanation: `Violação da Clean Architecture: Módulo de núcleo/domínio (${edge.source}) importando módulo de camada externa (${edge.target}).`,
      });
    }
  }

  // 3. Verificação de expansão de God Modules
  for (const node of nodes) {
    if (node.complexity && node.complexity > 110) {
      violations.push({
        ruleId: "ARCH-GOD-003",
        sourceModule: node.id,
        targetModule: node.group || "root",
        violationType: "GOD_MODULE_EXPANSION",
        severity: "WARNING",
        explanation: `God Module em expansão detectado: ${node.path || node.label} com complexidade ${node.complexity}.`,
      });
    }
  }

  const penalty = violations.reduce(
    (acc, v) => acc + (v.severity === "ERROR" ? 15 : 5),
    0,
  );
  // 2.9.0: sem estrutura de camadas reconhecível, cravar 0 (caso Pulse)
  // punia o projeto por uma régua que ele não declarou seguir. As
  // violações concretas continuam listadas; a nota fica indeterminada.
  const recognition = architectureRecognition(
    nodes.map((n: any) => String(n.path || n.id || n.label || "")),
  );
  const indeterminate = !recognition.recognized;
  const complianceScore = indeterminate ? null : Math.max(0, 100 - penalty);

  return {
    repoUrl,
    // Zero marcadores: rótulo indeterminado declarado, nunca afirmado.
    // Se o chamador declarou o tipo explicitamente, ele é preservado como
    // declaração dele (declaredArchitectureType), não como reconhecimento.
    architectureType:
      indeterminate && options.architectureType === undefined
        ? "INDETERMINATE"
        : architectureType,
    declaredArchitectureType: architectureType,
    recognitionStatus: indeterminate ? "indeterminate" : "recognized",
    complianceScore,
    cyclicDependenciesFound: cyclicCount,
    violations,
    complianceStatus: indeterminate ? "indeterminate" : "scored",
    recognitionMarkers: recognition.markers,
    message: indeterminate
      ? "Padrão arquitetural não reconhecido com confiança nos caminhos do repositório: nota de compliance indeterminada (null), violações concretas listadas separadamente."
      : undefined,
  };
}
