// engine/function-micro-metrics.js - MRCP Engine micro-métricas (porte fiel do motor do VS Code, ESM)
/**
 * Micro-métricas intra-função do motor local da extensão (Fase 5, estilo Lizard).
 *
 * Determinístico e zero-dependências: um lexer próprio mascara comentários,
 * strings, template literals e regex literals (preservando comprimento e
 * quebras de linha) e depois varre os tokens do corpo real da função.
 *
 * Limites honestos (regex-scanner, não AST):
 * - Template literals são mascarados por inteiro: branches dentro de `${...}`
 *   não contam.
 * - Regex literal é detectado por heurística do token anterior; divisão após
 *   `}` pode ser confundida em casos raros.
 * - Funções aninhadas (function/arrow/método) são excluídas do CCN, do
 *   cognitive e do nesting da função externa, mas suas linhas/tokens continuam
 *   no NLOC/tokenCount do span externo (como no Lizard).
 * - Nesting de corpo sem chaves (`if (x) if (y) f();`) é aproximado pela
 *   sequência de keywords de controle pendentes.
 */
const RULE_ALIASES = {
    complexity: "ccn",
    ccn: "ccn",
    cyclomatic: "ccn",
    nesting: "nesting",
    nd: "nesting",
    maxnestingdepth: "nesting",
    params: "params",
    parameters: "params",
    parametercount: "params",
    cognitive: "cognitive",
    cognitivecomplexity: "cognitive",
    nloc: "nloc",
    length: "nloc",
    all: "all",
    "*": "all",
};
/** Normaliza uma regra da diretiva; `null` = regra fora do contrato V2. */
function normalizeForgivenRule(rule) {
    const key = rule
        .trim()
        .toLowerCase()
        .replace(/[-_\s]/g, "");
    return RULE_ALIASES[key] ?? null;
}
/**
 * Lê diretivas de supressão imediatamente acima da declaração (linhas de
 * comentário contíguas, tolerando decoradores entre comentário e função),
 * na própria linha da declaração ou na primeira linha do corpo:
 *   // mrcp-forgive
 *   // mrcp-forgive[complexity, nesting]: parser binário intencional
 *   // #lizard forgives        (compatibilidade Lizard)
 *   #lizard forgives           (Python/shell)
 */
function parseForgivenDirective(content, declarationIndex) {
    const before = content.slice(0, declarationIndex);
    const linesBefore = before.split("\n");
    // linesBefore[last] é o trecho da linha da declaração antes do índice.
    const candidates = [];
    // Linha da declaração inteira (comentário trailing) + primeira linha do corpo.
    const declLineStart = before.lastIndexOf("\n") + 1;
    const declLineEnd = content.indexOf("\n", declarationIndex);
    candidates.push(content.slice(declLineStart, declLineEnd === -1 ? content.length : declLineEnd));
    if (declLineEnd !== -1) {
        const nextEnd = content.indexOf("\n", declLineEnd + 1);
        candidates.push(content.slice(declLineEnd + 1, nextEnd === -1 ? content.length : nextEnd));
    }
    // Linhas de comentário contíguas acima (decoradores @... são atravessados).
    for (let i = linesBefore.length - 2; i >= 0; i--) {
        const trimmed = linesBefore[i].trim();
        if (trimmed === "")
            break;
        if (trimmed.startsWith("@"))
            continue;
        if (trimmed.startsWith("//") ||
            trimmed.startsWith("#") ||
            trimmed.startsWith("/*") ||
            trimmed.startsWith("*")) {
            candidates.push(linesBefore[i]);
            continue;
        }
        break;
    }
    const rules = new Set();
    let reason;
    for (const line of candidates) {
        const mrcp = line.match(/mrcp-forgive(?:\[([^\]]*)\])?\s*(?::\s*(.+?))?\s*(?:\*\/)?\s*$/);
        if (mrcp) {
            if (mrcp[1] && mrcp[1].trim()) {
                for (const r of mrcp[1].split(",")) {
                    const normalized = r.trim() ? normalizeForgivenRule(r) : null;
                    if (normalized)
                        rules.add(normalized);
                }
            }
            else {
                rules.add("all");
            }
            if (mrcp[2] && !reason)
                reason = mrcp[2].trim();
            continue;
        }
        if (/#?\s*lizard\s+forgives\b/.test(line)) {
            rules.add("all");
        }
    }
    return {
        forgivenMetrics: [...rules],
        forgivenReason: reason,
    };
}
/** Conta parâmetros separando por vírgulas de nível superior (destructuring = 1). */
function countParameters(raw) {
    const trimmed = raw.trim();
    if (!trimmed)
        return 0;
    let depth = 0;
    let count = 1;
    let lastSignificant = "";
    for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (ch === "(" || ch === "{" || ch === "[")
            depth++;
        else if (ch === ")" || ch === "}" || ch === "]")
            depth = Math.max(0, depth - 1);
        else if (ch === "<" && /[A-Za-z0-9_$]$/.test(lastSignificant))
            depth++;
        else if (ch === ">" && depth > 0 && trimmed[i - 1] !== "=")
            depth--;
        else if (ch === "," && depth === 0)
            count++;
        if (!/\s/.test(ch))
            lastSignificant = ch;
    }
    // Vírgula final não cria parâmetro fantasma.
    if (trimmed.endsWith(","))
        count--;
    return Math.max(0, count);
}
/**
 * Mascara comentários/strings/template/regex com espaços, preservando
 * comprimento, quebras de linha e os delimitadores (para o tokenizador contar
 * cada literal como 1 token).
 */
function maskNonCode(content, options = {}) {
    const out = content.split("");
    const blank = (from, to) => {
        for (let i = from; i < to && i < out.length; i++) {
            if (out[i] !== "\n")
                out[i] = " ";
        }
    };
    const regexAllowedAfterWord = new Set([
        "return",
        "typeof",
        "case",
        "delete",
        "void",
        "in",
        "instanceof",
        "new",
        "yield",
        "await",
        "else",
        "do",
    ]);
    let i = 0;
    let lastSignificant = "";
    let lastWord = "";
    while (i < content.length) {
        const ch = content[i];
        const next = content[i + 1] ?? "";
        // Comentários
        if (ch === "/" && next === "/") {
            const end = content.indexOf("\n", i);
            const stop = end === -1 ? content.length : end;
            blank(i, stop);
            i = stop;
            continue;
        }
        if (ch === "/" && next === "*") {
            const end = content.indexOf("*/", i + 2);
            const stop = end === -1 ? content.length : end + 2;
            blank(i, stop);
            i = stop;
            continue;
        }
        if (options.hashComments && ch === "#") {
            const end = content.indexOf("\n", i);
            const stop = end === -1 ? content.length : end;
            blank(i, stop);
            i = stop;
            continue;
        }
        // Strings / char / template (incl. triple-quote Python)
        if (ch === '"' || ch === "'" || ch === "`") {
            const triple = options.hashComments &&
                content.startsWith(ch.repeat(3), i) &&
                ch !== "`";
            if (triple) {
                const close = content.indexOf(ch.repeat(3), i + 3);
                const stop = close === -1 ? content.length : close + 3;
                blank(i + 3, Math.max(i + 3, stop - 3));
                i = stop;
            }
            else {
                let j = i + 1;
                while (j < content.length) {
                    if (content[j] === "\\") {
                        j += 2;
                        continue;
                    }
                    if (content[j] === ch)
                        break;
                    if (content[j] === "\n" && ch !== "`")
                        break;
                    j++;
                }
                const stop = Math.min(j + 1, content.length);
                blank(i + 1, Math.max(i + 1, stop - 1));
                i = stop;
            }
            lastSignificant = ch;
            lastWord = "";
            continue;
        }
        // Regex literal (heurística pelo token anterior)
        if (ch === "/") {
            const prevAllowsRegex = lastSignificant === "" ||
                "(,=:[!&|?{};+-*%<>^~".includes(lastSignificant) ||
                regexAllowedAfterWord.has(lastWord);
            if (prevAllowsRegex) {
                let j = i + 1;
                let inClass = false;
                let closed = false;
                while (j < content.length) {
                    const c = content[j];
                    if (c === "\\") {
                        j += 2;
                        continue;
                    }
                    if (c === "\n")
                        break;
                    if (c === "[")
                        inClass = true;
                    else if (c === "]")
                        inClass = false;
                    else if (c === "/" && !inClass) {
                        closed = true;
                        break;
                    }
                    j++;
                }
                if (closed) {
                    let stop = j + 1;
                    while (stop < content.length && /[a-z]/i.test(content[stop]))
                        stop++;
                    blank(i + 1, j);
                    blank(j + 1, stop);
                    i = stop;
                    lastSignificant = "/";
                    lastWord = "";
                    continue;
                }
            }
        }
        if (/[A-Za-z_$]/.test(ch)) {
            let j = i;
            while (j < content.length && /[\w$]/.test(content[j]))
                j++;
            lastWord = content.slice(i, j);
            lastSignificant = content[j - 1];
            i = j;
            continue;
        }
        if (!/\s/.test(ch)) {
            lastSignificant = ch;
            if (!/[\w$]/.test(ch))
                lastWord = "";
        }
        i++;
    }
    return out.join("");
}
const TOKEN_REGEX = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`]*`|\/[ ]*\/|[A-Za-z_$][\w$]*|\d[\w.]*|===|!==|=>|&&|\|\||\?\?|\?\.|==|!=|<=|>=|\+\+|--|\+=|-=|\*=|\/=|%=|\*\*|<<|>>|\.\.\.|[^\s]/g;
function tokenize(masked, from, to) {
    const tokens = [];
    const slice = masked.slice(from, to);
    TOKEN_REGEX.lastIndex = 0;
    let m;
    while ((m = TOKEN_REGEX.exec(slice)) !== null) {
        tokens.push({
            value: m[0],
            start: from + m.index,
            end: from + m.index + m[0].length,
        });
    }
    return tokens;
}
const CONTROL_KEYWORDS = new Set([
    "if",
    "for",
    "while",
    "switch",
    "catch",
    "do",
    "else",
    "try",
]);
const METHOD_PREV_TOKENS = new Set([
    "{",
    ",",
    ";",
    "}",
    "async",
    "get",
    "set",
    "static",
    "public",
    "private",
    "protected",
    "readonly",
    "abstract",
    "override",
    "export",
    "default",
]);
/** Índice do token `}` que fecha o `{` em `openIdx`, ou -1. */
function matchingBraceToken(tokens, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < tokens.length; i++) {
        if (tokens[i].value === "{")
            depth++;
        else if (tokens[i].value === "}") {
            depth--;
            if (depth === 0)
                return i;
        }
    }
    return -1;
}
/**
 * Se o token `idx` inicia uma função aninhada (function/class/arrow/método),
 * devolve o índice do último token dela; senão -1.
 */
function nestedFunctionEnd(tokens, idx) {
    const value = tokens[idx].value;
    if (value === "function" || value === "class") {
        for (let i = idx + 1; i < tokens.length; i++) {
            if (tokens[i].value === "{") {
                const close = matchingBraceToken(tokens, i);
                return close === -1 ? tokens.length - 1 : close;
            }
            if (tokens[i].value === ";")
                return i;
        }
        return tokens.length - 1;
    }
    if (value === "=>") {
        const next = tokens[idx + 1];
        if (!next)
            return idx;
        if (next.value === "{") {
            const close = matchingBraceToken(tokens, idx + 1);
            return close === -1 ? tokens.length - 1 : close;
        }
        // Corpo-expressão: até , ou ; no mesmo nível, ou fechamento externo.
        let depth = 0;
        for (let i = idx + 1; i < tokens.length; i++) {
            const v = tokens[i].value;
            if (v === "(" || v === "[" || v === "{")
                depth++;
            else if (v === ")" || v === "]" || v === "}") {
                if (depth === 0)
                    return i - 1;
                depth--;
            }
            else if ((v === "," || v === ";") && depth === 0) {
                return i - 1;
            }
        }
        return tokens.length - 1;
    }
    // Método shorthand: nome [<...>] ( ... ) [: tipo] { ... }
    if (/^[A-Za-z_$][\w$]*$/.test(value) &&
        !CONTROL_KEYWORDS.has(value) &&
        value !== "return" &&
        value !== "new" &&
        value !== "typeof") {
        const prev = idx > 0 ? tokens[idx - 1].value : "{";
        if (!METHOD_PREV_TOKENS.has(prev))
            return -1;
        let i = idx + 1;
        if (tokens[i]?.value === "<") {
            let angle = 0;
            while (i < tokens.length) {
                if (tokens[i].value === "<")
                    angle++;
                else if (tokens[i].value === ">")
                    angle--;
                else if (tokens[i].value === ">>")
                    angle -= 2;
                i++;
                if (angle <= 0)
                    break;
            }
        }
        if (tokens[i]?.value !== "(")
            return -1;
        let paren = 0;
        while (i < tokens.length) {
            if (tokens[i].value === "(")
                paren++;
            else if (tokens[i].value === ")") {
                paren--;
                if (paren === 0) {
                    i++;
                    break;
                }
            }
            i++;
        }
        // Tipo de retorno opcional até a chave do corpo (ou ; = assinatura).
        while (i < tokens.length &&
            tokens[i].value !== "{" &&
            tokens[i].value !== ";") {
            i++;
        }
        if (tokens[i]?.value !== "{")
            return -1;
        const close = matchingBraceToken(tokens, i);
        return close === -1 ? tokens.length - 1 : close;
    }
    return -1;
}
function scanBodyTokens(tokens, bodyStartTokenIdx) {
    let complexity = 1;
    let cognitive = 0;
    let maxNesting = 0;
    let braceControlDepth = 0;
    let pendingControls = 0;
    const braceStack = [];
    let lastLogicalOp = "";
    let parenDepth = 0;
    for (let i = bodyStartTokenIdx; i < tokens.length; i++) {
        const value = tokens[i].value;
        const prev = i > 0 ? tokens[i - 1].value : "";
        // Função aninhada: fora do CCN/cognitive/nesting da externa.
        const nestedEnd = nestedFunctionEnd(tokens, i);
        if (nestedEnd >= i) {
            i = nestedEnd;
            pendingControls = 0;
            lastLogicalOp = "";
            continue;
        }
        if (value === "{") {
            const isControl = pendingControls > 0;
            braceStack.push(isControl);
            if (isControl) {
                braceControlDepth++;
                maxNesting = Math.max(maxNesting, braceControlDepth);
            }
            pendingControls = 0;
            lastLogicalOp = "";
            continue;
        }
        if (value === "}") {
            const wasControl = braceStack.pop();
            if (wasControl)
                braceControlDepth = Math.max(0, braceControlDepth - 1);
            pendingControls = 0;
            lastLogicalOp = "";
            continue;
        }
        if (value === "(")
            parenDepth++;
        else if (value === ")")
            parenDepth = Math.max(0, parenDepth - 1);
        if (value === ";" && parenDepth === 0) {
            // `;` dentro do cabeçalho do for não encerra o controle pendente.
            pendingControls = 0;
            lastLogicalOp = "";
            continue;
        }
        const effectiveDepth = braceControlDepth + pendingControls;
        switch (value) {
            case "if":
                complexity++;
                cognitive += prev === "else" ? 1 : 1 + effectiveDepth;
                pendingControls++;
                maxNesting = Math.max(maxNesting, effectiveDepth + 1);
                lastLogicalOp = "";
                break;
            case "for":
            case "while":
            case "catch":
                complexity++;
                cognitive += 1 + effectiveDepth;
                pendingControls++;
                maxNesting = Math.max(maxNesting, effectiveDepth + 1);
                lastLogicalOp = "";
                break;
            case "case":
                complexity++;
                lastLogicalOp = "";
                break;
            case "switch":
                cognitive += 1 + effectiveDepth;
                pendingControls++;
                maxNesting = Math.max(maxNesting, effectiveDepth + 1);
                lastLogicalOp = "";
                break;
            case "do":
                cognitive += 1 + effectiveDepth;
                pendingControls++;
                maxNesting = Math.max(maxNesting, effectiveDepth + 1);
                lastLogicalOp = "";
                break;
            case "else":
                // else-if conta no `if` seguinte; else puro soma 1 (Sonar).
                if (tokens[i + 1]?.value !== "if")
                    cognitive += 1;
                pendingControls++;
                lastLogicalOp = "";
                break;
            case "try":
                pendingControls++;
                maxNesting = Math.max(maxNesting, effectiveDepth + 1);
                lastLogicalOp = "";
                break;
            case "?":
                complexity++;
                cognitive += 1 + effectiveDepth;
                lastLogicalOp = "";
                break;
            case "&&":
            case "||":
            case "??":
                complexity++;
                if (lastLogicalOp !== value)
                    cognitive += 1;
                lastLogicalOp = value;
                break;
            default:
                break;
        }
    }
    return {
        complexity,
        cognitiveComplexity: cognitive,
        maxNestingDepth: maxNesting,
    };
}
function countNloc(masked, from, to) {
    return masked
        .slice(from, to)
        .split("\n")
        .filter((line) => line.trim().length > 0).length;
}
function lineOf(content, index) {
    return content.slice(0, Math.max(0, index)).split("\n").length;
}
function buildMetrics(content, masked, declarationIndex, bodyStartIndex, endIndex, parameterCount) {
    const tokens = tokenize(masked, declarationIndex, endIndex);
    const bodyStartTokenIdx = Math.max(0, tokens.findIndex((t) => t.start >= bodyStartIndex));
    const scan = scanBodyTokens(tokens, bodyStartTokenIdx === -1 ? tokens.length : bodyStartTokenIdx);
    const directive = parseForgivenDirective(content, declarationIndex);
    return {
        complexity: scan.complexity,
        nloc: countNloc(masked, declarationIndex, endIndex),
        tokenCount: tokens.length,
        parameterCount,
        maxNestingDepth: scan.maxNestingDepth,
        cognitiveComplexity: scan.cognitiveComplexity,
        endLine: lineOf(content, Math.max(declarationIndex, endIndex - 1)),
        endIndex,
        forgivenMetrics: directive.forgivenMetrics,
        forgivenReason: directive.forgivenReason,
    };
}
/** Métricas de função com corpo entre chaves (TS/JS/Go/Java/C#/etc.). */
function computeBraceFunctionMetrics(content, input) {
    const masked = maskNonCode(content);
    let depth = 0;
    let endIndex = content.length;
    for (let i = input.bodyOpenBraceIndex; i < masked.length; i++) {
        if (masked[i] === "{")
            depth++;
        else if (masked[i] === "}") {
            depth--;
            if (depth === 0) {
                endIndex = i + 1;
                break;
            }
        }
    }
    return buildMetrics(content, masked, input.declarationIndex, input.bodyOpenBraceIndex + 1, endIndex, input.parameterCount);
}
/** Métricas de arrow function com corpo-expressão (`=> a ? b : c`). */
function computeExpressionFunctionMetrics(content, input) {
    const masked = maskNonCode(content);
    let depth = 0;
    let endIndex = content.length;
    const statementStart = /^\s*(const|let|var|function|export|import|class|return)\b/;
    for (let i = input.bodyStartIndex; i < masked.length; i++) {
        const ch = masked[i];
        if (ch === "(" || ch === "[" || ch === "{")
            depth++;
        else if (ch === ")" || ch === "]" || ch === "}") {
            if (depth === 0) {
                endIndex = i;
                break;
            }
            depth--;
        }
        else if ((ch === ";" || ch === ",") && depth === 0) {
            endIndex = i;
            break;
        }
        else if (ch === "\n" && depth === 0) {
            // ASI: próxima linha começa outra declaração e a anterior não termina
            // em operador — a expressão acabou aqui.
            const prev = masked.slice(input.bodyStartIndex, i).trimEnd();
            const nextLine = masked.slice(i + 1, masked.indexOf("\n", i + 1) === -1
                ? masked.length
                : masked.indexOf("\n", i + 1));
            if (prev &&
                !/[+\-*/%&|^?:.,=<>]$/.test(prev) &&
                statementStart.test(nextLine)) {
                endIndex = i;
                break;
            }
        }
    }
    return buildMetrics(content, masked, input.declarationIndex, input.bodyStartIndex, endIndex, input.parameterCount);
}
/**
 * Métricas de função Python por indentação. CCN conta if/elif/for/while/
 * except/and/or; nesting e cognitive derivam do nível de indentação dos
 * blocos de controle; def/class aninhados são excluídos do CCN externo.
 */
function computeIndentFunctionMetrics(content, input) {
    const masked = maskNonCode(content, { hashComments: true });
    const declLineStart = content.lastIndexOf("\n", input.declarationIndex) + 1;
    const lines = masked.split("\n");
    const declLineIdx = masked.slice(0, declLineStart).split("\n").length - 1;
    const indentOf = (line) => {
        const m = line.match(/^[\t ]*/);
        return m ? m[0].replace(/\t/g, "    ").length : 0;
    };
    const baseIndent = indentOf(lines[declLineIdx] ?? "");
    let endLineIdx = declLineIdx;
    for (let i = declLineIdx + 1; i < lines.length; i++) {
        if (lines[i].trim() === "")
            continue;
        if (indentOf(lines[i]) <= baseIndent)
            break;
        endLineIdx = i;
    }
    let complexity = 1;
    let cognitive = 0;
    let maxNesting = 0;
    let skipIndent = null;
    const controlRe = /^\s*(if|elif|for|while|except|with|try)\b/;
    for (let i = declLineIdx + 1; i <= endLineIdx; i++) {
        const line = lines[i];
        if (line.trim() === "")
            continue;
        const indent = indentOf(line);
        if (skipIndent !== null) {
            if (indent > skipIndent)
                continue;
            skipIndent = null;
        }
        if (/^\s*(async\s+)?(def|class)\b/.test(line)) {
            skipIndent = indent;
            continue;
        }
        const depth = Math.max(0, Math.round((indent - baseIndent) / 4) - 1);
        const control = line.match(controlRe);
        if (control) {
            const kw = control[1];
            if (kw !== "with" && kw !== "try")
                complexity++;
            if (kw === "elif")
                cognitive += 1;
            else if (kw !== "with" && kw !== "try")
                cognitive += 1 + depth;
            maxNesting = Math.max(maxNesting, depth + 1);
        }
        const logicals = line.match(/\b(and|or)\b/g);
        if (logicals) {
            complexity += logicals.length;
            cognitive += new Set(logicals).size;
        }
    }
    const endIndex = lines.slice(0, endLineIdx + 1).join("\n").length;
    const tokens = tokenize(masked, input.declarationIndex, endIndex);
    const directive = parseForgivenDirective(content, input.declarationIndex);
    return {
        complexity,
        nloc: countNloc(masked, input.declarationIndex, endIndex),
        tokenCount: tokens.length,
        parameterCount: input.parameterCount,
        maxNestingDepth: maxNesting,
        cognitiveComplexity: cognitive,
        endLine: endLineIdx + 1,
        endIndex,
        forgivenMetrics: directive.forgivenMetrics,
        forgivenReason: directive.forgivenReason,
    };
}
export {
  normalizeForgivenRule,
  parseForgivenDirective,
  countParameters,
  maskNonCode,
  computeBraceFunctionMetrics,
  computeExpressionFunctionMetrics,
  computeIndentFunctionMetrics,
};
