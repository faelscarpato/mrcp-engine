# 🛡️ MRCP Engine — Relatório Diagnóstico do Workspace

- **Data do Diagnóstico:** 2026-12-31T01:05:02.898Z
- **Workspace:** `c:\Users\faels\Desktop\MUSE\mrcp-2.9\reports\Nova pasta\mrcp-engine`
- **Revisão Git:** `c74fadc3` (Fingerprint: `97bfc5b0ffa792de`)
- **Tempo de Execução:** 2197ms
- **Nota Geral:** **B** (72/100)
- **Índice de Manutenibilidade:** 82/100 (Cálculo SEI Standard)
- **Economia Estimada de Tokens LLM:** ~95% (21219 vs 392258 tokens)

---

## 📊 1. Resumo Executivo das Métricas

| Métrica | Valor | Avaliação |
|---|---|---|
| **Arquivos Analisados** | 213 | 48072 linhas de código |
| **Símbolos Extraídos** | 883 | Funções, classes, interfaces (AST tipado) |
| **Complexidade Média** | 8.6 | Ciclomática por função |
| **God Modules** | 29 | Arquivos monolíticos com alta complexidade/LOC |
| **Vulnerabilidades de Segurança** | 0 | Falhas / Segredos expostos |
| **Variáveis Ausentes (.env)** | 9 | Inconsistências de ambiente |
| **Ciclos de Dependência** | 0 | Arquitetura |
| **Gaps de Testes Unitários** | 60 | Funções de alta complexidade sem cobertura detectada |
| **Código Morto (Dead Code)** | 3 | Exports internos sem import ou referência cruzada |
| **Documentos Indexados (DQI)** | 41 | Qualidade Média: 89/100 |

---

## 🛡️ 2. Auditoria de Segurança & Segredos




* **[ENV_MISSING]**: Variável `process.env.GITHUB_WEBHOOK_SECRET` usada em `api/github/webhook.ts:6` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.MRCP_API_URL` usada em `bin/interactive-ui.js:7` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.MRCP_API_URL` usada em `bin/mrcp.js:33` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.GITHUB_APP_ID` usada em `packages/core/lib/github/github-app-runner.ts:11` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.GITHUB_PRIVATE_KEY` usada em `packages/core/lib/github/github-app-runner.ts:12` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.GA_MEASUREMENT_ID` usada em `packages/core/lib/telemetry.ts:5` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.GA_API_SECRET` usada em `packages/core/lib/telemetry.ts:6` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.GA_MEASUREMENT_ID` usada em `src/services/analytics.ts:6` mas não declarada no `.env`
* **[ENV_MISSING]**: Variável `process.env.GA_API_SECRET` usada em `src/services/analytics.ts:7` mas não declarada no `.env`

---

## 🏛️ 3. Módulos Monolíticos (God Modules) & Arquitetura


* 📁 `api/mcp-executor.ts` (838 linhas | Complexidade: 117)
  > **Diagnóstico:** Arquivo monolítico com 838 linhas (limite recomendado: 500)

* 📁 `api/routes.ts` (777 linhas | Complexidade: 18)
  > **Diagnóstico:** Arquivo monolítico com 777 linhas (limite recomendado: 500)

* 📁 `apps/vscode/src/engine/ast-extractors.ts` (372 linhas | Complexidade: 37)
  > **Diagnóstico:** Densidade excessiva de complexidade: 372 linhas com complexidade ciclomática acumulada de 37

* 📁 `apps/vscode/src/engine/ast-helpers.ts` (410 linhas | Complexidade: 110)
  > **Diagnóstico:** Densidade excessiva de complexidade: 410 linhas com complexidade ciclomática acumulada de 110

* 📁 `apps/vscode/src/engine/function-micro-metrics.ts` (828 linhas | Complexidade: 214)
  > **Diagnóstico:** Arquivo monolítico com 828 linhas (limite recomendado: 500)

* 📁 `bin/interactive-ui.js` (407 linhas | Complexidade: 34)
  > **Diagnóstico:** Densidade excessiva de complexidade: 407 linhas com complexidade ciclomática acumulada de 34

* 📁 `bin/mcp-handlers.mjs` (641 linhas | Complexidade: 130)
  > **Diagnóstico:** Densidade excessiva de complexidade: 641 linhas com complexidade ciclomática acumulada de 130

* 📁 `bin/mrcp.js` (767 linhas | Complexidade: 68)
  > **Diagnóstico:** Arquivo monolítico com 767 linhas (limite recomendado: 500)

* 📁 `mrcp-chrome-extension/engine/ast-extractors.js` (391 linhas | Complexidade: 43)
  > **Diagnóstico:** Densidade excessiva de complexidade: 391 linhas com complexidade ciclomática acumulada de 43

* 📁 `mrcp-chrome-extension/engine/function-micro-metrics.js` (719 linhas | Complexidade: 214)
  > **Diagnóstico:** Densidade excessiva de complexidade: 719 linhas com complexidade ciclomática acumulada de 214

* 📁 `mrcp-chrome-extension/sidepanel/sidepanel.js` (784 linhas | Complexidade: 80)
  > **Diagnóstico:** Arquivo monolítico com 784 linhas (limite recomendado: 500)

* 📁 `packages/cli/mcp-handlers.mjs` (643 linhas | Complexidade: 131)
  > **Diagnóstico:** Densidade excessiva de complexidade: 643 linhas com complexidade ciclomática acumulada de 131

* 📁 `packages/cli/src/orchestrator/delta-gate.ts` (594 linhas | Complexidade: 66)
  > **Diagnóstico:** Densidade excessiva de complexidade: 594 linhas com complexidade ciclomática acumulada de 66

* 📁 `packages/cli/src/orchestrator/MrcpGatekeeper.ts` (997 linhas | Complexidade: 0)
  > **Diagnóstico:** Arquivo monolítico com 997 linhas (limite recomendado: 500)

* 📁 `packages/core/lib/analysis/api-contract-generator.ts` (415 linhas | Complexidade: 47)
  > **Diagnóstico:** Densidade excessiva de complexidade: 415 linhas com complexidade ciclomática acumulada de 47

* 📁 `packages/core/lib/analysis/code-health.ts` (515 linhas | Complexidade: 62)
  > **Diagnóstico:** Densidade excessiva de complexidade: 515 linhas com complexidade ciclomática acumulada de 62

* 📁 `packages/core/lib/analysis/document-analyzer.ts` (438 linhas | Complexidade: 28)
  > **Diagnóstico:** Densidade excessiva de complexidade: 438 linhas com complexidade ciclomática acumulada de 28

* 📁 `packages/core/lib/analysis/documents/pdf-parser.ts` (700 linhas | Complexidade: 133)
  > **Diagnóstico:** Densidade excessiva de complexidade: 700 linhas com complexidade ciclomática acumulada de 133

* 📁 `packages/core/lib/analysis/duplicate-detector.ts` (1224 linhas | Complexidade: 230)
  > **Diagnóstico:** Arquivo monolítico com 1224 linhas (limite recomendado: 500)

* 📁 `packages/core/lib/analysis/full-suite.ts` (709 linhas | Complexidade: 47)
  > **Diagnóstico:** Densidade excessiva de complexidade: 709 linhas com complexidade ciclomática acumulada de 47

* 📁 `packages/core/lib/analysis/function-micro-metrics.ts` (966 linhas | Complexidade: 260)
  > **Diagnóstico:** Arquivo monolítico com 966 linhas (limite recomendado: 500)

* 📁 `packages/core/lib/analysis/parsers/functions.ts` (459 linhas | Complexidade: 40)
  > **Diagnóstico:** Densidade excessiva de complexidade: 459 linhas com complexidade ciclomática acumulada de 40

* 📁 `packages/core/lib/analysis/parsers/tree-sitter-imports.ts` (367 linhas | Complexidade: 113)
  > **Diagnóstico:** Densidade excessiva de complexidade: 367 linhas com complexidade ciclomática acumulada de 113

* 📁 `packages/core/lib/analysis/parsers/tree-sitter.ts` (634 linhas | Complexidade: 101)
  > **Diagnóstico:** Densidade excessiva de complexidade: 634 linhas com complexidade ciclomática acumulada de 101

* 📁 `packages/core/lib/analysis/security-audit.ts` (406 linhas | Complexidade: 44)
  > **Diagnóstico:** Densidade excessiva de complexidade: 406 linhas com complexidade ciclomática acumulada de 44

* 📁 `packages/core/lib/analysis/type-signature-extractor.ts` (411 linhas | Complexidade: 44)
  > **Diagnóstico:** Densidade excessiva de complexidade: 411 linhas com complexidade ciclomática acumulada de 44

* 📁 `packages/core/lib/web/page-cloner.ts` (1018 linhas | Complexidade: 142)
  > **Diagnóstico:** Arquivo monolítico com 1018 linhas (limite recomendado: 500)

* 📁 `packages/core/lib/web/scraper-tools.ts` (448 linhas | Complexidade: 34)
  > **Diagnóstico:** Densidade excessiva de complexidade: 448 linhas com complexidade ciclomática acumulada de 34

* 📁 `packages/tree-sitter-sap-abap/grammar.js` (965 linhas | Complexidade: 3)
  > **Diagnóstico:** Arquivo monolítico com 965 linhas (limite recomendado: 500)



---

## 🌐 4. Contratos de API & Métodos HTTP Detectados


* `[GET, POST, OPTIONS]` `/api/report` (em `api/routes.ts:70`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/export-report` (em `api/routes.ts:99`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/guidelines` (em `api/routes.ts:103`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/instructions` (em `api/routes.ts:115`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/analyze` (em `api/routes.ts:120`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/skills` (em `api/routes.ts:143`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/impact-analysis` (em `api/routes.ts:172`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/security-audit` (em `api/routes.ts:197`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/architecture-drift` (em `api/routes.ts:219`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/test-gap-analysis` (em `api/routes.ts:241`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/context-pack` (em `api/routes.ts:263`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/refactor-applier` (em `api/routes.ts:281`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/type-signature-extractor` (em `api/routes.ts:307`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/diff-summarizer` (em `api/routes.ts:329`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/dependency-resolver` (em `api/routes.ts:348`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/dead-code-pruner` (em `api/routes.ts:370`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/sql-orm-contract` (em `api/routes.ts:386`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/web-search` (em `api/routes.ts:404`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/scrape` (em `api/routes.ts:423`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/smart-search` (em `api/routes.ts:445`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/search` (em `api/routes.ts:467`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/api-contract` (em `api/routes.ts:499`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/code-health` (em `api/routes.ts:518`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/duplicate-code` (em `api/routes.ts:553`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/env-validator` (em `api/routes.ts:600`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/monorepo-graph` (em `api/routes.ts:619`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/doc-generator` (em `api/routes.ts:641`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/document-analyzer` (em `api/routes.ts:664`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/document-analysis` (em `api/routes.ts:689`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/doc-analyzer` (em `api/routes.ts:691`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/full-suite` (em `api/routes.ts:695`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/full-analysis` (em `api/routes.ts:716`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/deep-analysis` (em `api/routes.ts:718`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/clone` (em `api/routes.ts:722`)
  > Aceita GET, POST via dispatcher unificado
* `[GET, POST, OPTIONS]` `/api/page-prompt` (em `api/routes.ts:772`)
  > Aceita GET, POST via dispatcher unificado
* `[POST, GET, OPTIONS]` `/api/mcp` (em `api/mcp.ts:1`)
  > POST (JSON-RPC 2.0 execution) | GET (Discovery & Healthcheck)
* `[GET, POST, OPTIONS]` `/api/github/webhook` (em `api/github/webhook.ts:1`)
* `[GET, POST, OPTIONS]` `/api/mcp-executor` (em `api/mcp-executor.ts:1`)
* `[GET, POST, OPTIONS]` `/api/mcp-tools` (em `api/mcp-tools.ts:1`)
* `[GET, POST, OPTIONS]` `/api/routes` (em `api/routes.ts:1`)
* `[GET, POST, OPTIONS]` `/api/v2/cognitive/process` (em `api/v2/cognitive/process.ts:1`)

---

## 🧪 5. Gaps de Testes & Código Morto

* **Código Morto**: Símbolo `UserEntity` (interface) em `packages/cli/src/orchestrator/orchestrator.test.ts:190` - Símbolo exportado sem import ou referência cruzada no workspace.
* **Código Morto**: Símbolo `doSomething` (function) em `packages/cli/src/orchestrator/orchestrator.test.ts:143` - Símbolo exportado sem import ou referência cruzada no workspace.
* **Código Morto**: Símbolo `parseDocument` (function) em `src/lib/analysis/parsers/document.ts:67` - Símbolo exportado sem import ou referência cruzada no workspace.

* **Gap de Teste**: Função `executeTool()` (Complexidade: 112) em `api/mcp-executor.ts:44` sem teste unitário correspondente.
* **Gap de Teste**: Função `scanDir()` (Complexidade: 11) em `apps/vscode/src/engine/analyzer-helpers.ts:29` sem teste unitário correspondente.
* **Gap de Teste**: Função `processDocumentFiles()` (Complexidade: 7) em `apps/vscode/src/engine/analyzer-helpers.ts:60` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectDeadCode()` (Complexidade: 18) em `apps/vscode/src/engine/analyzer-helpers.ts:98` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectTestGaps()` (Complexidade: 9) em `apps/vscode/src/engine/analyzer-helpers.ts:158` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractApiRoutes()` (Complexidade: 25) em `apps/vscode/src/engine/api-scanner.ts:5` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractEnterpriseSymbols()` (Complexidade: 16) em `apps/vscode/src/engine/ast-enterprise.ts:3` sem teste unitário correspondente.
* **Gap de Teste**: Função `getLanguageName()` (Complexidade: 105) em `apps/vscode/src/engine/ast-helpers.ts:200` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectDuplicateModules()` (Complexidade: 9) em `apps/vscode/src/engine/metrics.ts:5` sem teste unitário correspondente.
* **Gap de Teste**: Função `resolveImportPaths()` (Complexidade: 6) em `apps/vscode/src/engine/metrics.ts:53` sem teste unitário correspondente.
* **Gap de Teste**: Função `getDashboardHtml()` (Complexidade: 8) em `apps/vscode/src/webview/dashboard-template.ts:3` sem teste unitário correspondente.
* **Gap de Teste**: Função `processDocumentFiles()` (Complexidade: 6) em `mrcp-chrome-extension/engine/analyzer-helpers.js:24` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectDeadCode()` (Complexidade: 19) em `mrcp-chrome-extension/engine/analyzer-helpers.js:54` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectTestGaps()` (Complexidade: 12) em `mrcp-chrome-extension/engine/analyzer-helpers.js:108` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractApiRoutes()` (Complexidade: 46) em `mrcp-chrome-extension/engine/api-scanner.js:5` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractEnterpriseSymbols()` (Complexidade: 10) em `mrcp-chrome-extension/engine/ast-enterprise.js:3` sem teste unitário correspondente.
* **Gap de Teste**: Função `getLanguageName()` (Complexidade: 36) em `mrcp-chrome-extension/engine/ast-helpers.js:94` sem teste unitário correspondente.
* **Gap de Teste**: Função `parseTypedParameters()` (Complexidade: 10) em `mrcp-chrome-extension/engine/ast-helpers.js:151` sem teste unitário correspondente.
* **Gap de Teste**: Função `calculateFunctionBodyComplexity()` (Complexidade: 6) em `mrcp-chrome-extension/engine/ast-helpers.js:223` sem teste unitário correspondente.
* **Gap de Teste**: Função `processSingleCodeFile()` (Complexidade: 35) em `mrcp-chrome-extension/engine/file-processor.js:8` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectDuplicateModules()` (Complexidade: 9) em `mrcp-chrome-extension/engine/metrics.js:5` sem teste unitário correspondente.
* **Gap de Teste**: Função `resolveImportPaths()` (Complexidade: 8) em `mrcp-chrome-extension/engine/metrics.js:44` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractParamsFromSource()` (Complexidade: 9) em `packages/core/lib/analysis/api-sdk-builder.ts:17` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractParamsFromBlock()` (Complexidade: 9) em `packages/core/lib/analysis/api-sdk-builder.ts:54` sem teste unitário correspondente.
* **Gap de Teste**: Função `buildTypeScriptSdkSnippet()` (Complexidade: 10) em `packages/core/lib/analysis/api-sdk-builder.ts:90` sem teste unitário correspondente.
* **Gap de Teste**: Função `generateDocumentation()` (Complexidade: 22) em `packages/core/lib/analysis/doc-generator.ts:27` sem teste unitário correspondente.
* **Gap de Teste**: Função `classifyCategory()` (Complexidade: 43) em `packages/core/lib/analysis/documents/types.ts:180` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractZipEntries()` (Complexidade: 8) em `packages/core/lib/analysis/documents/zip-extractor.ts:3` sem teste unitário correspondente.
* **Gap de Teste**: Função `detectCycles()` (Complexidade: 16) em `packages/core/lib/analysis/graph-advanced-metrics.ts:12` sem teste unitário correspondente.
* **Gap de Teste**: Função `computeAdvancedMetrics()` (Complexidade: 39) em `packages/core/lib/analysis/graph-advanced-metrics.ts:102` sem teste unitário correspondente.
* **Gap de Teste**: Função `identifyGodModules()` (Complexidade: 10) em `packages/core/lib/analysis/graph-advanced-metrics.ts:197` sem teste unitário correspondente.
* **Gap de Teste**: Função `processRepositoryHotspots()` (Complexidade: 5) em `packages/core/lib/analysis/mrcp-skill-injector.ts:103` sem teste unitário correspondente.
* **Gap de Teste**: Função `buildAliasMap()` (Complexidade: 13) em `packages/core/lib/analysis/parsers/alias-resolver.ts:14` sem teste unitário correspondente.
* **Gap de Teste**: Função `resolveAliasedImport()` (Complexidade: 8) em `packages/core/lib/analysis/parsers/alias-resolver.ts:65` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractFunctionCalls()` (Complexidade: 7) em `packages/core/lib/analysis/parsers/functions.ts:282` sem teste unitário correspondente.
* **Gap de Teste**: Função `resolveImport()` (Complexidade: 9) em `packages/core/lib/analysis/parsers/imports.ts:251` sem teste unitário correspondente.
* **Gap de Teste**: Função `resolveMonorepoRoots()` (Complexidade: 5) em `packages/core/lib/analysis/parsers/monorepo-detector.ts:149` sem teste unitário correspondente.
* **Gap de Teste**: Função `loadLanguage()` (Complexidade: 12) em `packages/core/lib/analysis/parsers/tree-sitter-loader.ts:248` sem teste unitário correspondente.
* **Gap de Teste**: Função `extractZipEntries()` (Complexidade: 8) em `packages/core/lib/analysis/parsers/utils.ts:4` sem teste unitário correspondente.
* **Gap de Teste**: Função `classifyCategory()` (Complexidade: 43) em `packages/core/lib/analysis/parsers/utils.ts:53` sem teste unitário correspondente.
* **Gap de Teste**: Função `fetchRepoFile()` (Complexidade: 18) em `packages/core/lib/analysis/repo-fetcher.ts:99` sem teste unitário correspondente.
* **Gap de Teste**: Função `findRepoFiles()` (Complexidade: 13) em `packages/core/lib/analysis/repo-fetcher.ts:203` sem teste unitário correspondente.
* **Gap de Teste**: Função `mapSqlTypeToTs()` (Complexidade: 13) em `packages/core/lib/analysis/sql-parsers.ts:7` sem teste unitário correspondente.
* **Gap de Teste**: Função `mapPrismaTypeToTs()` (Complexidade: 10) em `packages/core/lib/analysis/sql-parsers.ts:34` sem teste unitário correspondente.
* **Gap de Teste**: Função `sendFormattedResponse()` (Complexidade: 27) em `packages/core/lib/report-manager.ts:146` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatSecurityAudit()` (Complexidade: 7) em `packages/core/lib/reports/formatters/metrics-formatters.ts:5` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatCodeHealth()` (Complexidade: 8) em `packages/core/lib/reports/formatters/metrics-formatters.ts:47` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatTestCoverage()` (Complexidade: 5) em `packages/core/lib/reports/formatters/metrics-formatters.ts:87` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatFunctionMicroMetrics()` (Complexidade: 16) em `packages/core/lib/reports/formatters/metrics-formatters.ts:163` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatDuplicateCode()` (Complexidade: 11) em `packages/core/lib/reports/formatters/metrics-formatters.ts:250` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatApiContract()` (Complexidade: 5) em `packages/core/lib/reports/formatters/struct-formatters.ts:1` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatEnvContract()` (Complexidade: 5) em `packages/core/lib/reports/formatters/struct-formatters.ts:38` sem teste unitário correspondente.
* **Gap de Teste**: Função `formatDocumentAnalysis()` (Complexidade: 20) em `packages/core/lib/reports/formatters/struct-formatters.ts:132` sem teste unitário correspondente.
* **Gap de Teste**: Função `trackEvent()` (Complexidade: 7) em `packages/core/lib/telemetry.ts:1` sem teste unitário correspondente.
* **Gap de Teste**: Função `scoreCandidate()` (Complexidade: 7) em `packages/core/lib/triage/mcp-tools.ts:131` sem teste unitário correspondente.
* **Gap de Teste**: Função `generateAIPrompt()` (Complexidade: 16) em `packages/core/lib/web/page-cloner.ts:627` sem teste unitário correspondente.
* **Gap de Teste**: Função `clonePage()` (Complexidade: 13) em `packages/core/lib/web/page-cloner.ts:811` sem teste unitário correspondente.
* **Gap de Teste**: Função `parseDocument()` (Complexidade: 19) em `src/lib/analysis/parsers/document.ts:67` sem teste unitário correspondente.
* **Gap de Teste**: Função `trackEngineUsage()` (Complexidade: 7) em `src/services/analytics.ts:1` sem teste unitário correspondente.
* **Gap de Teste**: Função `analyzeCognitiveContext()` (Complexidade: 6) em `src/services/semanticRouter.ts:4` sem teste unitário correspondente.

---
*Gerado deterministicamente por MRCP-Engine v2.10.0 (Fingerprint: 97bfc5b0ffa792de)*
