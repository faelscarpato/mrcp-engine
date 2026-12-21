// `null` nestas métricas significa "não medido" (etapa falhou ou sem dados).
// O relatório textual precisa dizer isso, senão o `null` vira afirmação falsa.
const NA = "indisponível (não medido)";

export function formatSecurityAudit(header: string, sec: any): string {
  const auditPassed = sec.auditPassed;
  const statusLine =
    auditPassed === true
      ? "🟢 **APROVADA (0 Vulnerabilidades Críticas/Altas)**"
      : auditPassed === false
        ? "🔴 **VULNERABILIDADES DETECTADAS**"
        : "⚪ **INCONCLUSIVA (nenhum conteúdo inspecionado)**";
  const lines = [
    header,
    `## 🛡️ Auditoria Estática de Segurança & Conformidade`,
    ``,
    `* **Status da Auditoria:** ${statusLine}`,
    `* **Total de Alertas:** ${sec.totalVulnerabilities ?? NA}`,
    `* **Resumo:** Críticos: ${sec.summary?.critical ?? 0} | Altos: ${sec.summary?.high ?? 0} | Médios: ${sec.summary?.medium ?? 0} | Baixos: ${sec.summary?.low ?? 0}`,
    ``,
    `### 📋 Detalhamento dos Alertas`,
    ``,
  ];

  if (sec.vulnerabilities && sec.vulnerabilities.length > 0) {
    lines.push(
      `| ID | Severidade | Categoria | Arquivo:Linha | Descrição | Remediação Recomendada |`,
    );
    lines.push(`| :-: | :-: | :-: | :--- | :--- | :--- |`);
    for (const v of sec.vulnerabilities) {
      lines.push(
        `| \`${v.id || "SEC"}\` | **${v.severity}** | \`${v.category}\` | \`${v.file}:${v.line || 1}\` | ${v.description} | \`${v.remediationSnippet || "Verificar código"}\` |`,
      );
    }
  } else if (auditPassed === null) {
    lines.push(
      `* ⚪ Auditoria não concluída: nenhum arquivo teve conteúdo lido e inspecionado. A ausência de alertas **não** significa ausência de vulnerabilidades.`,
    );
  } else {
    lines.push(
      `* ✅ Nenhuma vulnerabilidade ou segredo exposto detectado no repositório.`,
    );
  }
  return lines.join("\n");
}

export function formatCodeHealth(header: string, ch: any): string {
  const debt = ch.technicalDebtScore;
  const lines = [
    header,
    `## 📊 Métricas de Saúde de Código & Débito Técnico`,
    ``,
    `| Métrica | Valor | Avaliação |`,
    `| :--- | :--- | :--- |`,
    `| **Maintainability Index (MI)** | **${ch.maintainabilityIndex === null || ch.maintainabilityIndex === undefined ? NA : `${ch.maintainabilityIndex}/100`}** | ${ch.letterGrade === null || ch.letterGrade === undefined ? `Nota ${NA}` : `Nota **${ch.letterGrade}** (${ch.maintainabilityRating ?? NA})`} |`,
    `| **Débito Técnico Estimado** | **${debt === null || debt === undefined ? NA : `${debt}%`}** | ${debt === null || debt === undefined ? NA : debt < 30 ? "🟢 Baixo" : "🔴 Alto"} |`,
    `| **Total de Arquivos** | **${ch.summary?.totalFiles ?? NA}** | ${ch.summary?.totalLinesOfCode == null ? NA : `~${ch.summary.totalLinesOfCode.toLocaleString()} LOC`} |`,
    `| **God Modules Detectados** | **${ch.summary?.godModulesCount ?? NA}** | Arquivos com alta complexidade |`,
    ``,
    `### 🎯 Prioridades de Refatoração Recomendadas`,
    ``,
  ];

  if (ch.topRefactoringPriorities && ch.topRefactoringPriorities.length > 0) {
    for (const p of ch.topRefactoringPriorities) {
      lines.push(
        `* **\`${p.file}\`** (Complexidade Ciclomática: ${p.cyclomaticComplexity}, Linhas: ${p.linesOfCode})`,
      );
      lines.push(`  * *Problema:* ${p.primaryIssue}`);
      lines.push(`  * *Ação:* ${p.recommendedAction}`);
    }
  } else {
    lines.push(`* ✅ Nenhum hotspot crítico detectado.`);
  }
  // Micro-métricas por função só entram quando a etapa as mediu; sem elas,
  // o relatório por arquivo permanece exatamente como antes.
  if (
    Array.isArray(ch.functionHotspots) ||
    Array.isArray(ch.forgivenFunctions) ||
    typeof ch.forgivenCount === "number"
  ) {
    lines.push(``, formatFunctionMicroMetrics("", ch));
  }
  return lines.join("\n");
}

export function formatTestCoverage(header: string, tg: any): string {
  const lines = [
    header,
    `## 🧪 Análise de Lacunas de Testes Unitários`,
    ``,
    `* **Funções de Alta Complexidade Descobertas:** ${tg.totalUncovered ?? tg.uncoveredFunctions?.length ?? 0}`,
    `* **Stubs de Testes Gerados:** ${tg.stubsGenerated ? "Sim (Vitest/Jest)" : "Não"}`,
    ``,
  ];

  if (tg.uncoveredFunctions && tg.uncoveredFunctions.length > 0) {
    lines.push(`### ⚠️ Funções Críticas Sem Cobertura de Testes:`);
    for (const fn of tg.uncoveredFunctions.slice(0, 10)) {
      lines.push(
        `* **\`${fn.name || fn.functionName}\`** em \`${fn.file || fn.filePath}\` (Complexidade: ${fn.complexity ?? "Alta"})`,
      );
    }
  }

  if (tg.generatedTestStubCode) {
    lines.push(
      ``,
      `### 📝 Esboço de Testes Auto-Gerado`,
      ``,
      `\`\`\`typescript`,
      tg.generatedTestStubCode,
      `\`\`\``,
    );
  }
  return lines.join("\n");
}

export function formatImpactAnalysis(header: string, ia: any): string {
  const lines = [
    header,
    `## 💥 Análise de Impacto de Mudanças (Blast Radius)`,
    ``,
    `* **Arquivos Modificados:** ${ia.modifiedFiles?.length || 0}`,
    `* **Arquivos Dependentes Impactados:** ${ia.downstreamImpactedFiles?.length || 0}`,
    `* **Testes que Devem Ser Executados:** ${ia.impactedTests?.length || 0}`,
    ``,
  ];
  if (ia.downstreamImpactedFiles && ia.downstreamImpactedFiles.length > 0) {
    lines.push(`### ⚠️ Arquivos Impactados:`);
    for (const f of ia.downstreamImpactedFiles) {
      lines.push(`* \`${f}\``);
    }
  }
  return lines.join("\n");
}

/** Escapa texto livre para célula de tabela Markdown (pipe, crase, quebra). */
function escapeCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return NA;
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/\r?\n/g, " ");
}

function metricCell(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString()
    : NA;
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((v) => v !== null && v !== undefined && v !== "");
}

/**
 * Tabela de micro-métricas por função (hotspots do code-health).
 * Aceita os nomes do contrato (`functionHotspots`) e aliases históricos,
 * sem inventar valor: campo ausente vira "indisponível (não medido)".
 */
export function formatFunctionMicroMetrics(
  header: string,
  source: any,
  maxRows = 20,
): string {
  const hotspots: any[] = Array.isArray(source)
    ? source
    : (source?.functionHotspots ?? []);
  const forgiven: any[] = Array.isArray(source?.forgivenFunctions)
    ? source.forgivenFunctions
    : [];
  const forgivenCount =
    typeof source?.forgivenCount === "number"
      ? source.forgivenCount
      : forgiven.length > 0
        ? forgiven.length
        : null;

  const lines = [
    header,
    `## 🔬 Micro-Métricas por Função (Hotspots)`,
    ``,
    `* **Funções perdoadas (mrcp-forgive):** ${forgivenCount === null ? NA : forgivenCount}`,
    ``,
  ];

  if (hotspots.length === 0) {
    lines.push(
      `* Nenhum hotspot de função acima dos limiares (ou etapa sem dados de função).`,
    );
  } else {
    lines.push(
      `| Função | Arquivo:Linha | CCN | Cognitiva | NLOC | Tokens | Params | Nesting | Motivo |`,
      `| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |`,
    );
    for (const fn of hotspots.slice(0, maxRows)) {
      const name = firstDefined(fn.name, fn.functionName, fn.label, fn.id);
      const file = firstDefined(fn.file, fn.filePath, fn.path);
      const line = firstDefined(fn.line, fn.startLine, fn.functionData?.line);
      const reasons = Array.isArray(fn.reasons)
        ? fn.reasons.join(", ")
        : Array.isArray(fn.violations)
          ? fn.violations.join(", ")
          : firstDefined(fn.reason, fn.primaryIssue);
      lines.push(
        `| \`${escapeCell(name)}\` | \`${escapeCell(file)}${line === undefined ? "" : `:${escapeCell(line)}`}\` | ${metricCell(firstDefined(fn.ccn, fn.cyclomaticComplexity, fn.complexity))} | ${metricCell(firstDefined(fn.cognitiveComplexity, fn.cognitive))} | ${metricCell(firstDefined(fn.nloc, fn.linesOfCode, fn.loc))} | ${metricCell(fn.tokenCount)} | ${metricCell(firstDefined(fn.parameterCount, fn.params, fn.parameters?.length))} | ${metricCell(firstDefined(fn.maxNestingDepth, fn.nesting, fn.nestingDepth))} | ${escapeCell(reasons)} |`,
      );
    }
    if (hotspots.length > maxRows) {
      lines.push(
        ``,
        `* … e mais ${hotspots.length - maxRows} função(ões) omitida(s) desta tabela (total: ${hotspots.length}).`,
      );
    }
  }

  if (forgiven.length > 0) {
    lines.push(``, `### 🙏 Funções Perdoadas (fora da penalidade)`, ``);
    for (const fn of forgiven.slice(0, maxRows)) {
      const name = firstDefined(fn.name, fn.functionName, fn.label, fn.id);
      const file = firstDefined(fn.file, fn.filePath, fn.path);
      const line = firstDefined(fn.line, fn.startLine, fn.functionData?.line);
      const forgivenMetrics =
        fn.forgivenMetrics ?? fn.functionData?.forgivenMetrics;
      const rules = Array.isArray(forgivenMetrics)
        ? forgivenMetrics.join(", ")
        : forgivenMetrics;
      const reason = firstDefined(
        fn.forgivenReason,
        fn.functionData?.forgivenReason,
        fn.reason,
      );
      lines.push(
        `* \`${escapeCell(name)}\` em \`${escapeCell(file)}${line === undefined ? "" : `:${escapeCell(line)}`}\`${rules ? ` — métricas perdoadas: ${escapeCell(rules)}` : ""}${reason ? ` — ${escapeCell(reason)}` : ""}`,
      );
    }
    if (forgiven.length > maxRows) {
      lines.push(
        `* … e mais ${forgiven.length - maxRows} função(ões) perdoada(s) omitida(s) (total: ${forgiven.length}).`,
      );
    }
  }

  return lines.join("\n");
}

/** Relatório Markdown do detector de código duplicado (clones). */
export function formatDuplicateCode(
  header: string,
  report: any,
  maxClones = 20,
  maxOccurrences = 6,
): string {
  const clones: any[] = Array.isArray(report?.clones) ? report.clones : [];
  const lines = [
    header,
    `## 👯 Código Duplicado (Clones)`,
    ``,
    `| Métrica | Valor |`,
    `| :--- | :--- |`,
    `| **Duplicação** | **${typeof report?.duplicationPercentage === "number" ? `${report.duplicationPercentage}%` : NA}** |`,
    `| **Grupos de clones** | ${metricCell(report?.totalCloneGroups)} |`,
    `| **Arquivos analisados** | ${metricCell(report?.totalFilesAnalyzed)} |`,
    `| **Tokens duplicados / total** | ${metricCell(report?.duplicatedTokens)} / ${metricCell(report?.totalTokens)} |`,
    ``,
  ];

  if (clones.length === 0) {
    lines.push(
      report?.totalCloneGroups === 0
        ? `* ✅ Nenhum bloco duplicado acima dos limiares foi encontrado.`
        : `* ${NA} — nenhum clone foi reportado pela etapa.`,
    );
  } else {
    lines.push(
      `| Clone | Linhas | Tokens | Ocorrências | Impacto | Sugestão |`,
      `| :--- | ---: | ---: | :--- | ---: | :--- |`,
    );
    for (const clone of clones.slice(0, maxClones)) {
      const occurrences: any[] = Array.isArray(clone.occurrences)
        ? clone.occurrences
        : [];
      const shown = occurrences
        .slice(0, maxOccurrences)
        .map(
          (o) =>
            `\`${escapeCell(o.file)}:${escapeCell(o.startLine)}-${escapeCell(o.endLine)}\``,
        )
        .join("<br>");
      const extra =
        occurrences.length > maxOccurrences
          ? `<br>… +${occurrences.length - maxOccurrences} ocorrência(s)`
          : "";
      lines.push(
        `| \`${escapeCell(clone.id)}\` | ${metricCell(clone.linesCount)} | ${metricCell(clone.tokenCount)} | ${shown || NA}${extra} | ${metricCell(clone.impact)} | ${escapeCell(clone.suggestion)} |`,
      );
    }
    if (clones.length > maxClones) {
      lines.push(
        ``,
        `* … e mais ${clones.length - maxClones} grupo(s) de clones omitido(s) desta tabela (total reportado: ${clones.length}).`,
      );
    }
  }

  const limitations: string[] = Array.isArray(report?.limitations)
    ? report.limitations
    : [];
  if (limitations.length > 0) {
    lines.push(``, `**Limitações:**`, ``);
    for (const lim of limitations) lines.push(`* ⚠️ ${escapeCell(lim)}`);
  }

  return lines.join("\n");
}
