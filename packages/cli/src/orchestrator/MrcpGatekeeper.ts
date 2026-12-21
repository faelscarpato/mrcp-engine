/**
 * MRCP Engine — MrcpGatekeeper (MCP Native)
 *
 * A Medula Espinhal & Guardião de Qualidade em Tempo Real da Tríade.
 * Atua como Middleman entre o TechLeadOrchestrator e a LLM da IDE.
 * Monitora o File System (FS Watcher) e intercepta mutações de código.
 * Executa o motor AST interno do MRCP (detecção de ciclos, deriva arquitetural,
 * limites de complexidade ciclomática e violação de camadas).
 *
 * Se houver falha: Rejeita a mutação e injeta a crítica em .mrcp/GATEKEEPER_CRITIQUE.md
 * para que a LLM da IDE leia e refaça (Loop de Auto-Correção).
 * Se passar: Certifica a mutação e notifica o Orquestrador para avançar de fase.
 */

import fs from "fs";
import path from "path";
import { detectArchitectureDrift } from "@mrcp/core/analysis/architecture-drift";
import { calculateCodeHealth } from "@mrcp/core/analysis/code-health";
import { runAnalysis } from "@mrcp/core/analysis/pipeline";
import { detectDuplicateCodeInRepo } from "@mrcp/core/analysis/duplicate-detector";
import {
  buildBaselineSnapshot,
  evaluateDeltaGate,
  normalizeDeltaFilePath,
  ratchetBaseline,
  DeltaGateCurrentInput,
  DeltaGateFunctionInput,
  DeltaGateThresholds,
  GatekeeperBaseline,
} from "./delta-gate.js";
import {
  AgentTask,
  GatekeeperValidationResult,
  GatekeeperViolation,
} from "./types.js";
import { TechLeadOrchestrator } from "./TechLeadOrchestrator.js";

export interface DeltaGateGatekeeperOptions {
  /** Padrão: true quando o objeto é passado (opt-in explícito). */
  enabled?: boolean;
  /** Padrão: `<targetDirectory>/.mrcp/gatekeeper-baseline.json`. */
  baselinePath?: string;
  thresholds?: DeltaGateThresholds;
  /**
   * Catraca v2: ao aprovar, atualiza o baseline só dos targetFiles da
   * tarefa ativa e/ou do arquivo alterado. Padrão: true (quando habilitado).
   */
  updateBaselineOnApprove?: boolean;
  /**
   * Alimenta o gate de clones com o detector do core (minTokens=70,
   * minLines=6 por padrão, alinhado ao Lizard). Padrão: true quando o
   * Delta Gate está habilitado; `false` desliga só a medição de clones.
   */
  checkDuplicates?: boolean;
  minDuplicateTokens?: number;
  minDuplicateLines?: number;
}

export interface GatekeeperOptions {
  targetDirectory: string;
  orchestrator: TechLeadOrchestrator;
  debounceMs?: number;
  maxAllowedCyclicDependencies?: number;
  /**
   * Delta Gate (Fase 6) é opt-in: sem esta opção o comportamento é idêntico
   * ao anterior. `true` ou objeto habilita; a foto inicial do baseline é
   * criada no `start()` se ainda não existir.
   */
  deltaGate?: boolean | DeltaGateGatekeeperOptions;
}

export class MrcpGatekeeper {
  private readonly targetDirectory: string;
  private readonly orchestrator: TechLeadOrchestrator;
  private readonly debounceMs: number;
  private readonly maxAllowedCyclicDependencies: number;
  private readonly deltaGateOptions: DeltaGateGatekeeperOptions | null;
  private readonly deltaBaselinePath: string;

  private isWatching: boolean = false;
  private nativeWatcher: fs.FSWatcher | null = null;
  private chokidarWatcher: any = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private isAnalyzing: boolean = false;

  constructor(options: GatekeeperOptions) {
    this.targetDirectory = path.resolve(options.targetDirectory);
    this.orchestrator = options.orchestrator;
    this.debounceMs = options.debounceMs ?? 800;
    this.maxAllowedCyclicDependencies =
      options.maxAllowedCyclicDependencies ?? 0;
    this.deltaGateOptions =
      options.deltaGate === true
        ? {}
        : options.deltaGate && options.deltaGate.enabled !== false
          ? options.deltaGate
          : null;
    const configuredBaseline = this.deltaGateOptions?.baselinePath;
    this.deltaBaselinePath = configuredBaseline
      ? path.isAbsolute(configuredBaseline)
        ? configuredBaseline
        : path.join(this.targetDirectory, configuredBaseline)
      : path.join(this.targetDirectory, ".mrcp", "gatekeeper-baseline.json");
  }

  /**
   * Inicia o File System Watcher em tempo real.
   */
  public async start(): Promise<void> {
    if (this.isWatching) return;
    this.isWatching = true;

    if (this.deltaGateOptions) {
      await this.ensureDeltaBaseline();
    }

    console.log(
      `[MrcpGatekeeper] 🛡️ Ativando QA Watcher em: ${this.targetDirectory}`,
    );

    // Tenta carregar chokidar dinamicamente, caso disponível; senão usa fs.watch nativo
    try {
      const chokidar = await import("chokidar");
      this.chokidarWatcher = chokidar.watch(this.targetDirectory, {
        ignored: [
          /(^|[/\\])\../, // arquivos ocultos
          /node_modules/,
          /\.git/,
          /\.mrcp/,
          /dist/,
          /build/,
        ],
        persistent: true,
        ignoreInitial: true,
      });

      this.chokidarWatcher.on("all", (event: string, filePath: string) => {
        if (event === "add" || event === "change" || event === "unlink") {
          this.handleFileEvent(filePath);
        }
      });
      console.log(`[MrcpGatekeeper] 👁️ Engine de observação: Chokidar ativo.`);
    } catch {
      // Fallback para fs.watch nativo (suportado com recursive no Windows e macOS)
      try {
        this.nativeWatcher = fs.watch(
          this.targetDirectory,
          { recursive: true },
          (_eventType, filename) => {
            if (filename) {
              const fullPath = path.join(this.targetDirectory, filename);
              this.handleFileEvent(fullPath);
            }
          },
        );
        console.log(
          `[MrcpGatekeeper] 👁️ Engine de observação: fs.watch nativo (recursive).`,
        );
      } catch (err: any) {
        console.warn(
          `[MrcpGatekeeper] ⚠️ Falha ao registrar watcher nativo: ${err.message}. Modo manual ativo.`,
        );
      }
    }
  }

  /**
   * Para o watcher e limpa recursos
   */
  public stop(): void {
    this.isWatching = false;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.chokidarWatcher) {
      this.chokidarWatcher.close();
      this.chokidarWatcher = null;
    }
    if (this.nativeWatcher) {
      this.nativeWatcher.close();
      this.nativeWatcher = null;
    }
    console.log(`[MrcpGatekeeper] 🛑 Watcher finalizado.`);
  }

  /**
   * Processa evento de mutação de arquivo com debounce para esperar o salvamento completo
   */
  private handleFileEvent(filePath: string): void {
    // Ignora pastas internas do sistema e arquivos de controle do MRCP
    const normalized = filePath.replace(/\\/g, "/");
    if (
      normalized.includes("/.git/") ||
      normalized.includes("/node_modules/") ||
      normalized.includes("/.mrcp/") ||
      normalized.includes("/dist/")
    ) {
      return;
    }

    // Apenas arquivos relevantes para o AST
    const ext = path.extname(filePath).toLowerCase();
    if (
      ![".ts", ".tsx", ".js", ".jsx", ".json", ".prisma", ".sql"].includes(ext)
    ) {
      return;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.validateWorkspace("MUTATION_DETECTED", filePath);
    }, this.debounceMs);
  }

  /**
   * Dispara a validação AST completa do workspace.
   */
  public async validateWorkspace(
    triggerReason: string,
    changedFile?: string,
  ): Promise<GatekeeperValidationResult> {
    if (this.isAnalyzing) {
      return {
        isValid: false,
        timestamp: Date.now(),
        checkedFiles: [],
        violations: [],
        metrics: {
          cyclicDependenciesCount: 0,
          layerViolationsCount: 0,
          godModulesCount: 0,
          totalFilesChecked: 0,
        },
        formattedCritique: "Análise AST já está em andamento. Aguarde.",
      };
    }

    this.isAnalyzing = true;
    const startTime = Date.now();

    console.log(
      `\n────────────────────────────────────────────────────────────────`,
    );
    console.log(`🔍 [MRCP GATEKEEPER] Interceptando mutação no File System...`);
    if (changedFile) {
      console.log(
        `📝 Arquivo alterado: ${path.relative(this.targetDirectory, changedFile)}`,
      );
    }
    console.log(
      `⚙️ Executando motor AST: verificação de ciclos, camadas e complexidade...`,
    );

    const violations: GatekeeperViolation[] = [];
    let cyclicCount = 0;
    let layerViolations = 0;
    let godModules = 0;
    let totalFiles = 0;
    let deltaSummary: GatekeeperValidationResult["deltaGate"];
    let deltaCurrent: DeltaGateCurrentInput | null = null;
    let deltaBaseline: GatekeeperBaseline | null = null;

    try {
      // 1. Detecção de Deriva Arquitetural e Dependências Circulares
      const driftResult = await detectArchitectureDrift({
        repoUrl: this.targetDirectory,
        maxAllowedCyclicDependencies: this.maxAllowedCyclicDependencies,
      });

      cyclicCount = driftResult.cyclicDependenciesFound || 0;

      for (const v of driftResult.violations || []) {
        if (v.violationType === "CIRCULAR_DEPENDENCY") {
          violations.push({
            ruleId: v.ruleId || "ARCH-CYCLIC-001",
            file: `${v.sourceModule} <--> ${v.targetModule}`,
            message: `Dependência circular detectada entre ${v.sourceModule} e ${v.targetModule}.`,
            severity: "ERROR",
            explanation:
              v.explanation ||
              "Dependências cíclicas quebram o isolamento e provocam deadlocks de importação.",
            suggestedFix:
              "Extraia as interfaces compartilhadas para uma camada inferior (ex: src/core/types) para quebrar o ciclo.",
          });
        } else if (v.violationType === "UNAUTHORIZED_CROSS_LAYER_IMPORT") {
          layerViolations++;
          violations.push({
            ruleId: v.ruleId || "ARCH-LAYER-002",
            file: v.sourceModule,
            message: `Violação de Camada Arquitetural: ${v.sourceModule} está importando ${v.targetModule}.`,
            severity: "ERROR",
            explanation:
              v.explanation ||
              "Módulos de negócio/domínio não podem depender diretamente de camadas de infraestrutura ou UI.",
            suggestedFix:
              "Inverta a dependência utilizando interfaces ou repositórios intermediários.",
          });
        }
      }

      // 2. Cálculo de Saúde do Código e Complexidade Ciclomática
      try {
        const healthResult = await calculateCodeHealth({
          repoUrl: this.targetDirectory,
        });

        totalFiles = healthResult.summary?.totalFiles || 0;
        godModules = healthResult.summary?.godModulesCount || 0;

        for (const hotspot of healthResult.topRefactoringPriorities || []) {
          if (hotspot.cyclomaticComplexity > 60) {
            violations.push({
              ruleId: "COMPLEXITY-GOD-MODULE",
              file: hotspot.file,
              message: `Complexidade ciclomática excessiva (${hotspot.cyclomaticComplexity}) em ${hotspot.file}.`,
              severity: "ERROR",
              explanation:
                hotspot.primaryIssue ||
                "God Module detectado: arquivo concentra muitas responsabilidades.",
              suggestedFix:
                hotspot.recommendedAction ||
                "Decomponha este arquivo em funções menores ou submódulos especializados.",
            });
          }
        }
      } catch {
        // Se a base for incipiente, o cálculo de saúde pode retornar parcial sem quebrar
      }

      // 2b. Delta Gate (opt-in): não-regressão pareada contra o baseline.
      if (this.deltaGateOptions) {
        const delta = await this.evaluateDeltaGateStep(violations);
        deltaSummary = delta.summary;
        deltaCurrent = delta.current;
        deltaBaseline = delta.baseline;
      }

      // 3. Validação das Restrições Específicas da Tarefa Ativa
      const currentState = this.orchestrator.getState();
      const activeTask = currentState.tasks.find(
        (t) => t.id === currentState.activeTaskId,
      );

      if (activeTask) {
        this.validateTaskBoundaries(activeTask, violations);
      }
    } catch (err: any) {
      console.warn(
        `[MrcpGatekeeper] ⚠️ Erro durante execução AST: ${err.message}`,
      );
    } finally {
      this.isAnalyzing = false;
    }

    const isValid =
      violations.filter((v) => v.severity === "ERROR").length === 0;

    // Catraca v2: aprovado => baseline sobe só nos arquivos da aprovação
    // (targetFiles da tarefa ativa e/ou arquivo alterado), nunca no resto.
    if (
      this.deltaGateOptions &&
      deltaSummary &&
      deltaCurrent &&
      deltaBaseline &&
      !deltaSummary.observation &&
      isValid &&
      this.deltaGateOptions.updateBaselineOnApprove !== false
    ) {
      const stateForRatchet = this.orchestrator.getState();
      const taskForRatchet = stateForRatchet.tasks.find(
        (t) => t.id === stateForRatchet.activeTaskId,
      );
      const filesToUpdate = new Set<string>();
      if (changedFile) {
        filesToUpdate.add(
          normalizeDeltaFilePath(
            path.isAbsolute(changedFile)
              ? path.relative(this.targetDirectory, changedFile)
              : changedFile,
          ),
        );
      }
      for (const target of taskForRatchet?.targetFiles ?? []) {
        filesToUpdate.add(normalizeDeltaFilePath(target));
      }
      if (filesToUpdate.size > 0) {
        try {
          const ratcheted = ratchetBaseline(
            deltaBaseline,
            deltaCurrent,
            [...filesToUpdate],
            {
              headCommit: this.readHeadCommit(),
              duplicationPercentage: deltaCurrent.duplicationPercentage,
              totalCloneGroups: deltaCurrent.totalCloneGroups,
            },
          );
          this.writeDeltaBaseline(ratcheted);
          deltaSummary.baselineUpdatedFiles = [...filesToUpdate];
        } catch (err: any) {
          deltaSummary.limitations.push(`Catraca não gravada: ${err.message}`);
        }
      } else {
        deltaSummary.limitations.push(
          "Baseline não atualizado: nenhum targetFile/arquivo alterado identificado nesta aprovação.",
        );
      }
    }

    const result: GatekeeperValidationResult = {
      isValid,
      timestamp: Date.now(),
      checkedFiles: [changedFile || this.targetDirectory],
      violations,
      metrics: {
        cyclicDependenciesCount: cyclicCount,
        layerViolationsCount: layerViolations,
        godModulesCount: godModules,
        totalFilesChecked: totalFiles,
      },
      formattedCritique: this.buildFormattedCritique(
        isValid,
        violations,
        startTime,
        deltaSummary,
      ),
      deltaGate: deltaSummary,
    };

    // Atualiza artefatos no disco
    this.persistValidationArtifacts(result);

    // Notifica o orquestrador
    const currentState = this.orchestrator.getState();
    const activeTaskId = currentState.activeTaskId;

    if (isValid) {
      console.log(
        `✅ [MRCP GATEKEEPER] APROVADO! O código atende a todos os contratos AST.`,
      );
      console.log(`⏱️ Tempo de verificação: ${Date.now() - startTime}ms\n`);
      if (activeTaskId) {
        this.orchestrator.approveCurrentTask(activeTaskId);
      }
    } else {
      console.log(
        `❌ [MRCP GATEKEEPER] REJEITADO! Encontradas ${violations.length} violações estruturais.`,
      );
      console.log(`📄 Relatório gerado em: .mrcp/GATEKEEPER_CRITIQUE.md`);
      console.log(`🔄 Instruindo LLM da IDE a corrigir o código...\n`);
      if (activeTaskId) {
        this.orchestrator.rejectCurrentTask(
          activeTaskId,
          result.formattedCritique,
        );
      }
    }

    return result;
  }

  /**
   * Verifica restrições estritas da tarefa ativa inspecionando os arquivos alvos
   */
  private validateTaskBoundaries(
    task: AgentTask,
    violations: GatekeeperViolation[],
  ): void {
    for (const relFile of task.targetFiles) {
      const fullPath = path.isAbsolute(relFile)
        ? relFile
        : path.join(this.targetDirectory, relFile);

      if (!fs.existsSync(fullPath)) continue;

      try {
        const content = fs.readFileSync(fullPath, "utf-8");

        // Regra: Database e Backend nunca devem importar React ou bibliotecas de frontend
        if (task.role === "DATABASE" || task.role === "BACKEND") {
          if (
            content.includes('from "react"') ||
            content.includes("from 'react'") ||
            content.includes('from "react-dom"') ||
            content.includes("from 'react-dom'")
          ) {
            violations.push({
              ruleId: "ARCH-NO-FRONTEND-IN-BACKEND",
              file: relFile,
              message: `Importação proibida de React/UI detectada em arquivo de ${task.role}: ${relFile}`,
              severity: "ERROR",
              explanation:
                "Módulos de backend e banco de dados devem ser desacoplados de qualquer camada visual.",
              suggestedFix: "Remova as referências a React deste arquivo.",
            });
          }
        }

        // Regra: Frontend não deve importar Prisma ou drivers de banco
        if (task.role === "FRONTEND") {
          if (
            content.includes('from "@prisma/client"') ||
            content.includes("from '@prisma/client'") ||
            content.includes('from "prisma"') ||
            content.includes('from "pg"')
          ) {
            violations.push({
              ruleId: "ARCH-NO-DATABASE-IN-FRONTEND",
              file: relFile,
              message: `Importação direta de banco de dados detectada no Frontend: ${relFile}`,
              severity: "ERROR",
              explanation:
                "O Frontend nunca deve conectar diretamente ao banco. Consuma a API via HTTP.",
              suggestedFix:
                "Utilize o cliente de API (src/client/services/api-client.ts) em vez de drivers de banco.",
            });
          }
        }
      } catch {
        // Ignora falha de leitura pontual
      }
    }
  }

  private buildFormattedCritique(
    isValid: boolean,
    violations: GatekeeperViolation[],
    startTime: number,
    deltaSummary?: GatekeeperValidationResult["deltaGate"],
  ): string {
    const elapsed = Date.now() - startTime;
    const deltaLines = this.buildDeltaCritiqueLines(deltaSummary);
    if (isValid) {
      return [
        `# ✅ MRCP GATEKEEPER — CÓDIGO VALIDADO E APROVADO`,
        `> **Timestamp:** ${new Date().toISOString()}`,
        `> **Duração da Análise AST:** ${elapsed}ms`,
        "",
        `O motor de inteligência AST do MRCP não encontrou violações de arquitetura, dependências circulares ou god modules.`,
        `Este passo está certificado e pronto para a próxima fase.`,
        ...deltaLines,
      ].join("\n");
    }

    const lines: string[] = [
      `# 🛑 MRCP GATEKEEPER — REJEIÇÃO DE MUTACÃO (LOOP DE AUTO-CORREÇÃO)`,
      `> **Status:** BLOQUEADO — O código gerado não cumpre os contratos de blindagem estrutural.`,
      `> **Duração da Análise AST:** ${elapsed}ms`,
      "",
      `## 🚨 Violações Detectadas (${violations.length})`,
      "",
    ];

    for (const v of violations) {
      lines.push(`### ❌ [${v.ruleId}] ${v.file}`);
      lines.push(`- **Mensagem:** ${v.message}`);
      lines.push(`- **Explicação:** ${v.explanation}`);
      if (v.suggestedFix) {
        lines.push(
          `- **👉 Instrução de Correção para a LLM:** ${v.suggestedFix}`,
        );
      }
      lines.push("");
    }

    lines.push(...deltaLines);
    lines.push("---");
    lines.push("### ⚠️ Diretriz Obrigatória para a LLM da IDE:");
    lines.push("1. Abra imediatamente os arquivos apontados acima.");
    lines.push("2. Aplique as correções estruturais indicadas.");
    lines.push(
      "3. Salve os arquivos. O MRCP Gatekeeper validará novamente em tempo real.",
    );

    return lines.join("\n");
  }

  private buildDeltaCritiqueLines(
    summary?: GatekeeperValidationResult["deltaGate"],
  ): string[] {
    if (!summary) return [];
    const lines = ["", "## Delta Gate (não-regressão)"];
    if (summary.observation) {
      lines.push(
        summary.baselineCreated
          ? `- Foto inicial do baseline criada em \`${summary.baselinePath}\`; regressões passam a ser avaliadas a partir da próxima validação.`
          : "- Modo observação: sem baseline válido, nenhuma regressão foi avaliada.",
      );
    } else {
      lines.push(
        `- Baseline: \`${summary.baselinePath}\` · violações: ${summary.violationsCount} · melhorias: ${summary.improvementsCount}.`,
      );
    }
    if (summary.baselineUpdatedFiles.length > 0) {
      lines.push(
        `- Catraca aplicada (baseline atualizado só nestes arquivos): ${summary.baselineUpdatedFiles.join(", ")}.`,
      );
    }
    for (const limitation of summary.limitations) {
      lines.push(`- Limitação: ${limitation}`);
    }
    return lines;
  }

  /**
   * Extrai métricas por função da análise local real (grafo do core).
   * Nós sintéticos (fallback determinístico) são descartados: métrica
   * inventada não entra no baseline nem aprova regressão fingindo medição.
   */
  private async extractDeltaCurrent(): Promise<{
    current: DeltaGateCurrentInput;
    limitation?: string;
  }> {
    const result = await runAnalysis({ repoUrl: this.targetDirectory });
    const analysis: any = result?.analysis ?? {};
    const nodes: any[] = analysis.nodes ?? [];
    if (analysis.sourceUsed === "deterministic") {
      return {
        current: { functions: [] },
        limitation:
          "Análise caiu no fallback determinístico (nós sintéticos); métricas por função não medidas.",
      };
    }
    const functions: DeltaGateFunctionInput[] = [];
    const fileComplexities: Record<string, number> = {};
    let missingNesting = 0;
    for (const node of nodes) {
      if (node.synthetic) continue;
      if (node.kind === "file" && node.path) {
        if (typeof node.complexity === "number") {
          fileComplexities[normalizeDeltaFilePath(node.path)] = node.complexity;
        }
        continue;
      }
      if (node.kind !== "function" || !node.path || !node.label) continue;
      const data = node.functionData ?? {};
      if (typeof data.maxNestingDepth !== "number") missingNesting++;
      functions.push({
        filePath: normalizeDeltaFilePath(node.path),
        className: data.className ?? null,
        funcName: node.label,
        ccn: typeof node.complexity === "number" ? node.complexity : 1,
        maxNestingDepth:
          typeof data.maxNestingDepth === "number"
            ? data.maxNestingDepth
            : undefined,
        parameterCount:
          typeof data.parameterCount === "number"
            ? data.parameterCount
            : Array.isArray(data.parameters)
              ? data.parameters.length
              : undefined,
        nloc: typeof data.nloc === "number" ? data.nloc : node.loc,
        cognitiveComplexity:
          typeof data.cognitiveComplexity === "number"
            ? data.cognitiveComplexity
            : undefined,
        forgivenMetrics: Array.isArray(data.forgivenMetrics)
          ? data.forgivenMetrics
          : undefined,
        forgivenReason: data.forgivenReason,
        line: typeof data.line === "number" ? data.line : undefined,
      });
    }
    const limitations: string[] = [];
    if (missingNesting > 0) {
      limitations.push(
        `${missingNesting} função(ões) sem maxNestingDepth medido pelo core; nesting delas não foi avaliado.`,
      );
    }
    const current: DeltaGateCurrentInput = { functions, fileComplexities };
    if (this.deltaGateOptions?.checkDuplicates !== false) {
      try {
        const duplicates = await detectDuplicateCodeInRepo(
          this.targetDirectory,
          {
            minTokens: this.deltaGateOptions?.minDuplicateTokens ?? 70,
            minLines: this.deltaGateOptions?.minDuplicateLines ?? 6,
          },
        );
        if (duplicates.totalFilesAnalyzed > 0) {
          current.duplicationPercentage = duplicates.duplicationPercentage;
          current.totalCloneGroups = duplicates.totalCloneGroups;
        } else {
          limitations.push(
            "Detector de clones não leu nenhum arquivo; duplicação não foi avaliada.",
          );
        }
        for (const limitation of duplicates.limitations ?? []) {
          limitations.push(`Clones: ${limitation}`);
        }
      } catch (err: any) {
        limitations.push(
          `Detector de clones falhou (${err.message}); duplicação não foi avaliada.`,
        );
      }
    }
    return {
      current,
      limitation: limitations.length > 0 ? limitations.join(" ") : undefined,
    };
  }

  private readHeadCommit(): string | undefined {
    try {
      const head = fs
        .readFileSync(path.join(this.targetDirectory, ".git", "HEAD"), "utf-8")
        .trim();
      if (!head.startsWith("ref:")) return head || undefined;
      const ref = head.slice(4).trim();
      const refPath = path.join(this.targetDirectory, ".git", ref);
      if (fs.existsSync(refPath)) {
        return fs.readFileSync(refPath, "utf-8").trim() || undefined;
      }
      const packed = path.join(this.targetDirectory, ".git", "packed-refs");
      if (fs.existsSync(packed)) {
        for (const line of fs.readFileSync(packed, "utf-8").split("\n")) {
          const [sha, name] = line.trim().split(/\s+/);
          if (name === ref) return sha;
        }
      }
    } catch {
      // Sem .git legível: headCommit fica ausente, sem inventar valor.
    }
    return undefined;
  }

  /**
   * Garante `.mrcp/` no .gitignore do alvo SOMENTE se ele já tem um
   * .gitignore (padrão do projeto). Sem .gitignore, não cria arquivo
   * invasivo — a decisão fica registrada aqui e no relatório da entrega.
   */
  private ensureMrcpIgnored(): void {
    try {
      const gitignorePath = path.join(this.targetDirectory, ".gitignore");
      if (!fs.existsSync(gitignorePath)) return;
      const content = fs.readFileSync(gitignorePath, "utf-8");
      const alreadyIgnored = content
        .split("\n")
        .some((line) => /^\.mrcp\/?$/.test(line.trim()));
      if (!alreadyIgnored) {
        fs.appendFileSync(
          gitignorePath,
          `${content.endsWith("\n") ? "" : "\n"}\n# MRCP Gatekeeper (baseline local)\n.mrcp/\n`,
          "utf-8",
        );
      }
    } catch {
      // .gitignore ilegível não pode derrubar a validação.
    }
  }

  private writeDeltaBaseline(baseline: GatekeeperBaseline): void {
    const dir = path.dirname(this.deltaBaselinePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.deltaBaselinePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(baseline, null, 2), "utf-8");
    fs.renameSync(tmpPath, this.deltaBaselinePath);
    this.ensureMrcpIgnored();
  }

  private readDeltaBaseline(): {
    baseline: GatekeeperBaseline | null;
    corrupt?: string;
  } {
    if (!fs.existsSync(this.deltaBaselinePath)) return { baseline: null };
    try {
      const parsed = JSON.parse(
        fs.readFileSync(this.deltaBaselinePath, "utf-8"),
      );
      if (!parsed || typeof parsed !== "object" || !parsed.files) {
        return { baseline: null, corrupt: "estrutura sem `files`" };
      }
      return { baseline: parsed as GatekeeperBaseline };
    } catch (err: any) {
      return { baseline: null, corrupt: err.message };
    }
  }

  /** Foto inicial ao iniciar (v2): cria o baseline se ainda não existir. */
  private async ensureDeltaBaseline(): Promise<void> {
    if (fs.existsSync(this.deltaBaselinePath)) return;
    try {
      const { current, limitation } = await this.extractDeltaCurrent();
      if (current.functions.length === 0) {
        console.warn(
          `[MrcpGatekeeper] Delta Gate: foto inicial não criada (${limitation ?? "nenhuma função medida"}).`,
        );
        return;
      }
      this.writeDeltaBaseline(
        buildBaselineSnapshot(current.functions, {
          headCommit: this.readHeadCommit(),
          fileComplexities: current.fileComplexities,
          duplicationPercentage: current.duplicationPercentage,
          totalCloneGroups: current.totalCloneGroups,
        }),
      );
      console.log(
        `[MrcpGatekeeper] Delta Gate: baseline inicial criado em ${this.deltaBaselinePath}.`,
      );
    } catch (err: any) {
      console.warn(
        `[MrcpGatekeeper] Delta Gate: falha ao criar baseline inicial: ${err.message}`,
      );
    }
  }

  private async evaluateDeltaGateStep(
    violations: GatekeeperViolation[],
  ): Promise<{
    summary: NonNullable<GatekeeperValidationResult["deltaGate"]>;
    current: DeltaGateCurrentInput | null;
    baseline: GatekeeperBaseline | null;
  }> {
    const limitations: string[] = [];
    const { baseline, corrupt } = this.readDeltaBaseline();

    if (corrupt) {
      violations.push({
        ruleId: "DELTA-BASELINE-CORRUPT",
        file: this.deltaBaselinePath,
        message: `Baseline do Delta Gate ilegível (${corrupt}); regressões não foram avaliadas e o arquivo não foi sobrescrito.`,
        severity: "ERROR",
        explanation:
          "Sem baseline confiável, aprovar seria fingir não-regressão. Corrija ou apague o baseline para capturar uma nova foto inicial.",
        suggestedFix: `Inspecione ${this.deltaBaselinePath}; para recapturar, apague o arquivo e reinicie o Gatekeeper.`,
      });
      return {
        summary: {
          approved: false,
          observation: false,
          violationsCount: 1,
          improvementsCount: 0,
          baselinePath: this.deltaBaselinePath,
          baselineCreated: false,
          baselineUpdatedFiles: [],
          limitations,
        },
        current: null,
        baseline: null,
      };
    }

    let extracted: Awaited<ReturnType<typeof this.extractDeltaCurrent>>;
    try {
      extracted = await this.extractDeltaCurrent();
    } catch (err: any) {
      extracted = {
        current: { functions: [] },
        limitation: `Extração de métricas por função falhou: ${err.message}`,
      };
    }
    const { current } = extracted;
    if (extracted.limitation) limitations.push(extracted.limitation);

    // Sem baseline: cria a foto inicial agora e observa (não inventa regressão).
    if (!baseline) {
      let baselineCreated = false;
      if (current.functions.length > 0) {
        try {
          this.writeDeltaBaseline(
            buildBaselineSnapshot(current.functions, {
              headCommit: this.readHeadCommit(),
              fileComplexities: current.fileComplexities,
              duplicationPercentage: current.duplicationPercentage,
              totalCloneGroups: current.totalCloneGroups,
            }),
          );
          baselineCreated = true;
        } catch (err: any) {
          limitations.push(`Foto inicial não gravada: ${err.message}`);
        }
      } else {
        limitations.push(
          "Nenhuma função medida; foto inicial não criada e Delta Gate em observação.",
        );
      }
      return {
        summary: {
          approved: true,
          observation: true,
          violationsCount: 0,
          improvementsCount: 0,
          baselinePath: this.deltaBaselinePath,
          baselineCreated,
          baselineUpdatedFiles: [],
          limitations,
        },
        current,
        baseline: null,
      };
    }

    const baselineFunctionCount = Object.values(baseline.files).reduce(
      (sum, entry) => sum + Object.keys(entry.functions).length,
      0,
    );
    if (current.functions.length === 0 && baselineFunctionCount > 0) {
      violations.push({
        ruleId: "DELTA-NO-METRICS",
        file: this.targetDirectory,
        message:
          "Delta Gate não mediu nenhuma função no estado atual, mas o baseline tem funções; regressão não verificável.",
        severity: "ERROR",
        explanation:
          extracted.limitation ??
          "A análise local não retornou nós de função; aprovar fingiria não-regressão.",
        suggestedFix:
          "Verifique se o alvo é um diretório local analisável e se o core retorna nós de função com functionData.",
      });
      return {
        summary: {
          approved: false,
          observation: false,
          violationsCount: 1,
          improvementsCount: 0,
          baselinePath: this.deltaBaselinePath,
          baselineCreated: false,
          baselineUpdatedFiles: [],
          limitations,
        },
        current,
        baseline,
      };
    }

    const result = evaluateDeltaGate(
      baseline,
      current,
      this.deltaGateOptions?.thresholds,
    );
    limitations.push(...result.limitations);
    for (const v of result.violations) {
      violations.push({
        ruleId: v.ruleId,
        file: v.filePath,
        message: v.message,
        severity: "ERROR",
        explanation: `Delta Gate: ${v.metric} ${v.baselineValue ?? "novo"} → ${v.currentValue}${v.limit !== undefined ? ` (teto ${v.limit})` : ""}.`,
        suggestedFix: v.instruction,
      });
    }
    return {
      summary: {
        approved: result.approved,
        observation: result.observation,
        violationsCount: result.violations.length,
        improvementsCount: result.improvements.length,
        baselinePath: this.deltaBaselinePath,
        baselineCreated: false,
        baselineUpdatedFiles: [],
        limitations,
      },
      current,
      baseline,
    };
  }

  private persistValidationArtifacts(result: GatekeeperValidationResult): void {
    const mrcpDir = path.join(this.targetDirectory, ".mrcp");
    if (!fs.existsSync(mrcpDir)) {
      fs.mkdirSync(mrcpDir, { recursive: true });
    }

    const critiqueFile = path.join(mrcpDir, "GATEKEEPER_CRITIQUE.md");
    const approvalFile = path.join(mrcpDir, "GATEKEEPER_APPROVAL.md");
    const jsonStatus = path.join(mrcpDir, "gatekeeper_status.json");

    fs.writeFileSync(jsonStatus, JSON.stringify(result, null, 2), "utf-8");

    if (result.isValid) {
      fs.writeFileSync(approvalFile, result.formattedCritique, "utf-8");
      if (fs.existsSync(critiqueFile)) {
        try {
          fs.unlinkSync(critiqueFile);
        } catch {
          /* ignore cleanup error */
        }
      }
    } else {
      fs.writeFileSync(critiqueFile, result.formattedCritique, "utf-8");
      if (fs.existsSync(approvalFile)) {
        try {
          fs.unlinkSync(approvalFile);
        } catch {
          /* ignore cleanup error */
        }
      }
    }
  }
}
