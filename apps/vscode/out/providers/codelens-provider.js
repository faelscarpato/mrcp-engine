"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MrcpCodeLensProvider = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const ast_extractors_1 = require("../engine/ast-extractors");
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
class MrcpCodeLensProvider {
    _onDidChangeCodeLenses = new vscode.EventEmitter();
    onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;
    currentResult;
    cache = new Map();
    constructor() {
        vscode.workspace.onDidChangeConfiguration(() => {
            this._onDidChangeCodeLenses.fire();
        });
    }
    update(result) {
        this.currentResult = result;
        this._onDidChangeCodeLenses.fire();
    }
    symbolsFor(document) {
        const key = document.uri.toString();
        const cached = this.cache.get(key);
        if (cached && cached.version === document.version) {
            return cached.symbols;
        }
        const ext = path.extname(document.fileName).toLowerCase();
        let symbols = [];
        try {
            symbols = (0, ast_extractors_1.extractTypedAstSymbols)(document.getText(), document.fileName, ext, false, new Set()).filter((s) => (s.kind === "function" || s.kind === "method") &&
                s.nloc !== undefined &&
                s.maxNestingDepth !== undefined);
        }
        catch {
            symbols = [];
        }
        this.cache.set(key, { version: document.version, symbols });
        return symbols;
    }
    provideCodeLenses(document, token) {
        const config = vscode.workspace.getConfiguration("mrcp");
        if (!config.get("enableCodeLens", true)) {
            return [];
        }
        if (token.isCancellationRequested) {
            return [];
        }
        const codeLenses = [];
        const lines = document.getText().split("\n");
        for (const sym of this.symbolsFor(document)) {
            const lineIdx = sym.line - 1;
            if (lineIdx < 0 || lineIdx >= lines.length)
                continue;
            const range = new vscode.Range(lineIdx, 0, lineIdx, lines[lineIdx].length);
            const params = sym.parameterCount ?? sym.parameters?.length ?? 0;
            const forgiven = sym.forgivenMetrics && sym.forgivenMetrics.length > 0
                ? ` · perdoada (${sym.forgivenMetrics.join(", ")})`
                : "";
            codeLenses.push(new vscode.CodeLens(range, {
                title: `MRCP: CCN ${sym.complexity} · NLOC ${sym.nloc} · ` +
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
            }));
            codeLenses.push(new vscode.CodeLens(range, {
                title: "Copiar para IA",
                command: "mrcp.copyFileContext",
                tooltip: "Copia a assinatura e contexto deste arquivo para prompt de IA",
            }));
        }
        return codeLenses;
    }
}
exports.MrcpCodeLensProvider = MrcpCodeLensProvider;
//# sourceMappingURL=codelens-provider.js.map