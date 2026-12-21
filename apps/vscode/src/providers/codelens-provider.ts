import * as vscode from "vscode";
import * as path from "path";
import { MrcpSuiteResult, MrcpSymbol } from "../engine/types";
import { extractTypedAstSymbols } from "../engine/ast-extractors";

/**
 * CodeLens de micro-métricas por função (Fase 5).
 *
 * Fonte da métrica: símbolos analisados do próprio documento pelo motor local
 * (`extractTypedAstSymbols`), que mede o corpo completo da função — não mais
 * a contagem de tokens da linha da declaração. Calcular direto no documento
 * funciona sem dashboard/suite aberto e nunca mostra métrica velha de uma
 * análise anterior; `currentResult` continua aceito via `update()` para
 * compatibilidade com quem já chama, mas não é a fonte do lens.
 */
export class MrcpCodeLensProvider implements vscode.CodeLensProvider {
  private _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  public readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;
  private currentResult?: MrcpSuiteResult;
  private cache = new Map<string, { version: number; symbols: MrcpSymbol[] }>();

  constructor() {
    vscode.workspace.onDidChangeConfiguration(() => {
      this._onDidChangeCodeLenses.fire();
    });
  }

  update(result: MrcpSuiteResult): void {
    this.currentResult = result;
    this._onDidChangeCodeLenses.fire();
  }

  private symbolsFor(document: vscode.TextDocument): MrcpSymbol[] {
    const key = document.uri.toString();
    const cached = this.cache.get(key);
    if (cached && cached.version === document.version) {
      return cached.symbols;
    }
    const ext = path.extname(document.fileName).toLowerCase();
    let symbols: MrcpSymbol[] = [];
    try {
      symbols = extractTypedAstSymbols(
        document.getText(),
        document.fileName,
        ext,
        false,
        new Set<string>(),
      ).filter(
        (s) =>
          (s.kind === "function" || s.kind === "method") &&
          s.nloc !== undefined &&
          s.maxNestingDepth !== undefined,
      );
    } catch {
      symbols = [];
    }
    this.cache.set(key, { version: document.version, symbols });
    return symbols;
  }

  provideCodeLenses(
    document: vscode.TextDocument,
    token: vscode.CancellationToken,
  ): vscode.CodeLens[] | Thenable<vscode.CodeLens[]> {
    const config = vscode.workspace.getConfiguration("mrcp");
    if (!config.get<boolean>("enableCodeLens", true)) {
      return [];
    }
    if (token.isCancellationRequested) {
      return [];
    }

    const codeLenses: vscode.CodeLens[] = [];
    const lines = document.getText().split("\n");

    for (const sym of this.symbolsFor(document)) {
      const lineIdx = sym.line - 1;
      if (lineIdx < 0 || lineIdx >= lines.length) continue;
      const range = new vscode.Range(
        lineIdx,
        0,
        lineIdx,
        lines[lineIdx].length,
      );
      const params = sym.parameterCount ?? sym.parameters?.length ?? 0;
      const forgiven =
        sym.forgivenMetrics && sym.forgivenMetrics.length > 0
          ? ` · perdoada (${sym.forgivenMetrics.join(", ")})`
          : "";

      codeLenses.push(
        new vscode.CodeLens(range, {
          title:
            `MRCP: CCN ${sym.complexity} · NLOC ${sym.nloc} · ` +
            `Nesting ${sym.maxNestingDepth} · Params ${params}${forgiven}`,
          command: "mrcp.openDashboard",
          tooltip: [
            `${sym.name} — linhas ${sym.line}–${sym.endLine ?? sym.line}`,
            `Cognitive: ${sym.cognitiveComplexity ?? "não medido"} · Tokens: ${sym.tokenCount ?? "não medido"}`,
            sym.forgivenReason ? `Perdão: ${sym.forgivenReason}` : undefined,
            sym.complexityDetails.limitation,
          ]
            .filter(Boolean)
            .join("\n"),
        }),
      );

      codeLenses.push(
        new vscode.CodeLens(range, {
          title: "Copiar para IA",
          command: "mrcp.copyFileContext",
          tooltip:
            "Copia a assinatura e contexto deste arquivo para prompt de IA",
        }),
      );
    }

    return codeLenses;
  }
}
