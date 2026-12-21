// Micro-métricas intra-função (Fase 2 — MRCP × Lizard).
//
// Determinístico, zero dependências novas, dois caminhos:
//   (a) AST tree-sitter, quando o parser já tem o nó da função;
//   (b) fallback léxico sobre o trecho da função (assinatura até o fim do
//       bloco), para linguagens sem WASM ou extração por regex.
//
// Regras adotadas (documentadas porque métrica sem regra é opinião):
//   - CCN (cyclomaticComplexity): base 1 + 1 por if/else-if, for, while,
//     do-while (conta 1), case, catch, ternário e cada operador lógico
//     &&, ||, ?? (e and/or em Python). Função aninhada NÃO vaza: o corpo
//     dela é excluído de todas as métricas da função externa.
//   - cognitiveComplexity: estrutura de controle soma 1 + nível de
//     aninhamento; else/else-if somam 1 fixo (sem nível); case soma 0
//     (o switch já contou); sequência de operadores lógicos iguais soma 1
//     por sequência (`a && b && c` = 1; `a && b || c` = 2), como no
//     modelo cognitivo do Sonar. Ternário soma 1 + nível.
//   - maxNestingDepth: profundidade máxima de estruturas de controle
//     (if/for/while/do/switch/catch/try) dentro da função. Corpo direto
//     da função = 0; um if = 1; if dentro de if = 2.
//   - nloc: linhas com código, sem linhas em branco nem só-comentário.
//   - tokenCount: tokens léxicos não-triviais (identificadores, números,
//     strings como 1 token, operadores e pontuação), sem comentários.
//   - parameterCount: parâmetros formais; desestruturação `{a, b}: Props`
//     conta 1; `this` de TypeScript não conta (não é parâmetro real).

export interface FunctionMicroMetrics {
  nloc: number;
  cyclomaticComplexity: number;
  cognitiveComplexity: number;
  maxNestingDepth: number;
  parameterCount: number;
  tokenCount: number;
}

export interface MicroMetricsOptions {
  /** Lista de parâmetros já extraída ou texto bruto entre parênteses. */
  parameters?: string[] | string;
  /** Linguagem/extensão, para comentários `#` e strings de Python/Ruby. */
  language?: string;
  /** Tipos de nó que delimitam função aninhada (caminho AST). */
  functionNodeTypes?: Iterable<string>;
}

/** Nó estrutural mínimo de tree-sitter (sem importar o loader: sem ciclo). */
export interface AstNodeLike {
  type: string;
  text?: string;
  startIndex?: number;
  endIndex?: number;
  startPosition?: { row: number; column: number };
  endPosition?: { row: number; column: number };
  namedChildren?: AstNodeLike[];
  children?: AstNodeLike[];
  childCount?: number;
  child?: (index: number) => AstNodeLike | null;
  field?: (name: string) => AstNodeLike | null;
  childForFieldName?: (name: string) => AstNodeLike | null;
  isNamed?: boolean;
}

export const DEFAULT_FUNCTION_NODE_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
  "function_definition",
  "async_function_definition",
  "method_declaration",
  "constructor_declaration",
  "function_item",
  "method_item",
  "lambda",
  "lambda_expression",
  "anonymous_function",
  "closure_expression",
]);

// ---------------------------------------------------------------------------
// Parâmetros: split balanceado
// ---------------------------------------------------------------------------

/**
 * Divide uma lista de parâmetros nas vírgulas de nível superior, sem
 * quebrar desestruturação `{a, b}`, arrays `[a, b]`, generics
 * `Map<string, number>`, tuplas ou defaults com vírgula/chamada.
 */
export function splitParameterList(raw: string): string[] {
  const text = stripCommentsAndStrings(raw ?? "");
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let depthAngle = 0;
  let current = "";

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1] ?? "";

    if (ch === "(") depthParen++;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
    else if (ch === "[") depthBracket++;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "{") depthBrace++;
    else if (ch === "}") depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === "<") {
      // Só é generic se colado num identificador/`>`/`]` (Map<, Array<Array<).
      const prev = current.replace(/\s+$/, "").slice(-1);
      if (/[\w$>\]]/.test(prev)) depthAngle++;
    } else if (ch === ">" && next !== "=" && current.slice(-1) !== "=") {
      if (depthAngle > 0) depthAngle--;
    }

    if (
      ch === "," &&
      depthParen === 0 &&
      depthBracket === 0 &&
      depthBrace === 0 &&
      depthAngle === 0
    ) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);

  return parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !/^this(\s*:.*)?$/.test(p));
}

export function countParameters(
  parameters: string[] | string | undefined,
): number {
  if (parameters === undefined) return 0;
  if (Array.isArray(parameters)) {
    return parameters.filter(
      (p) => p.trim().length > 0 && !/^this(\s*:.*)?$/.test(p.trim()),
    ).length;
  }
  return splitParameterList(parameters).length;
}

// ---------------------------------------------------------------------------
// Limpeza léxica: comentários fora, strings viram um token só
// ---------------------------------------------------------------------------

function isHashCommentLanguage(language?: string): boolean {
  const lang = (language ?? "").toLowerCase();
  return [
    "py",
    "python",
    "rb",
    "ruby",
    "sh",
    "bash",
    "php",
    "pl",
    "perl",
    "r",
  ].includes(lang);
}

/**
 * Remove comentários (preservando quebras de linha, para NLOC e linhas
 * baterem com o original) e colapsa strings/template literals em `""`.
 * Assim keyword dentro de string/comentário nunca conta como decisão.
 */
export function stripCommentsAndStrings(
  source: string,
  language?: string,
): string {
  const hashComments = isHashCommentLanguage(language);
  const isPython = ["py", "python"].includes((language ?? "").toLowerCase());
  let out = "";
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1] ?? "";

    // Comentário de linha
    if ((ch === "/" && next === "/") || (hashComments && ch === "#")) {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    // Comentário de bloco
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i = Math.min(n, i + 2);
      out += " ";
      continue;
    }
    // Strings (inclui template literal e triple-quote de Python)
    if (ch === '"' || ch === "'" || ch === "`") {
      const triple =
        isPython &&
        (source.startsWith('"""', i) || source.startsWith("'''", i));
      const quote = triple ? source.slice(i, i + 3) : ch;
      i += quote.length;
      out += '""';
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source.startsWith(quote, i)) {
          i += quote.length;
          break;
        }
        if (source[i] === "\n") {
          out += "\n";
          if (!triple && ch !== "`") {
            i++;
            break; // string não fechada na linha: não engole o resto
          }
        }
        i++;
      }
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

const TOKEN_RE =
  /[A-Za-z_$][\w$]*|\d[\w.]*|""|===|!==|==|!=|>=|<=|&&|\|\||\?\?|\?\.|=>|\+\+|--|\+=|-=|\*=|\/=|%=|\*\*|<<|>>|\.\.\.|::|->|[^\s]/g;

export function tokenize(source: string, language?: string): string[] {
  return stripCommentsAndStrings(source, language).match(TOKEN_RE) ?? [];
}

function countNloc(cleanedSource: string): number {
  return cleanedSource.split("\n").filter((line) => line.trim().length > 0)
    .length;
}

// ---------------------------------------------------------------------------
// Trecho da função a partir da linha da assinatura (fallback)
// ---------------------------------------------------------------------------

export interface FunctionSnippet {
  source: string;
  startLine: number;
  endLine: number;
}

/**
 * Índice da `{` que abre o corpo, ignorando chaves de desestruturação
 * (dentro dos parênteses), tipo de retorno objeto (`): { a: number } {`)
 * e defaults. Devolve -1 se não houver corpo com chaves.
 */
export function findBodyBraceIndex(cleaned: string): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === "{" && parenDepth === 0 && bracketDepth === 0) {
      const prev = cleaned.slice(0, i).replace(/\s+$/, "").slice(-1);
      // `): {` tipo objeto, `= {` objeto/default, `, {` idem: não é corpo.
      if (prev === ":" || prev === "=" || prev === "," || prev === "?") {
        // Pula até o fechamento dessa chave e continua procurando.
        let depth = 0;
        for (let j = i; j < cleaned.length; j++) {
          if (cleaned[j] === "{") depth++;
          else if (cleaned[j] === "}") {
            depth--;
            if (depth === 0) {
              i = j;
              break;
            }
          }
        }
        continue;
      }
      return i;
    }
  }
  return -1;
}

/**
 * Extrai o trecho da função que começa em `startLine` (1-based).
 * Com `endLine`, fatia direto. Sem ele: brace-matching a partir da
 * primeira `{` da assinatura (respeitando strings/comentários), ou bloco
 * indentado para `def` de Python, ou a própria linha (arrow de expressão).
 */
export function extractFunctionSnippet(
  content: string,
  startLine: number,
  endLine?: number,
  language?: string,
): FunctionSnippet {
  const lines = content.split(/\r?\n/);
  const startIdx = Math.max(0, startLine - 1);

  if (endLine !== undefined && endLine >= startLine) {
    const endIdx = Math.min(lines.length - 1, endLine - 1);
    return {
      source: lines.slice(startIdx, endIdx + 1).join("\n"),
      startLine,
      endLine: endIdx + 1,
    };
  }

  const firstLine = lines[startIdx] ?? "";

  // Python/Ruby: bloco indentado abaixo do def.
  if (
    /^\s*(async\s+)?def\s+/.test(firstLine) ||
    isHashCommentLanguage(language)
  ) {
    if (/^\s*(async\s+)?def\s+/.test(firstLine)) {
      const baseIndent = firstLine.match(/^\s*/)?.[0].length ?? 0;
      let endIdx = startIdx;
      for (let i = startIdx + 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim().length === 0) continue;
        const indent = line.match(/^\s*/)?.[0].length ?? 0;
        if (indent <= baseIndent) break;
        endIdx = i;
      }
      return {
        source: lines.slice(startIdx, endIdx + 1).join("\n"),
        startLine,
        endLine: endIdx + 1,
      };
    }
  }

  // Brace-matching sobre o texto limpo (strings/comentários não contam).
  const fromStart = lines.slice(startIdx).join("\n");
  const cleaned = stripCommentsAndStrings(fromStart, language);
  const openIdx = findBodyBraceIndex(cleaned);
  if (openIdx === -1) {
    return { source: firstLine, startLine, endLine: startLine };
  }
  // Assinatura multilinha: a `{` pode estar algumas linhas abaixo; se ela
  // estiver longe demais, provavelmente é de outra declaração.
  const openLineOffset = cleaned.slice(0, openIdx).split("\n").length - 1;
  if (openLineOffset > 10) {
    return { source: firstLine, startLine, endLine: startLine };
  }

  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < cleaned.length; i++) {
    if (cleaned[i] === "{") depth++;
    else if (cleaned[i] === "}") {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx === -1) closeIdx = cleaned.length - 1;

  const snippetLines = fromStart.slice(0, closeIdx + 1).split("\n").length;
  const endIdx = Math.min(lines.length - 1, startIdx + snippetLines - 1);
  return {
    source: lines.slice(startIdx, endIdx + 1).join("\n"),
    startLine,
    endLine: endIdx + 1,
  };
}

// ---------------------------------------------------------------------------
// Fallback léxico
// ---------------------------------------------------------------------------

const CONTROL_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "do",
  "switch",
  "catch",
]);

/** Apaga (preservando linhas) os corpos de funções aninhadas no trecho. */
function blankNestedFunctions(cleaned: string): string {
  const chars = cleaned.split("");
  const outerOpen = findBodyBraceIndex(cleaned);
  const searchFrom = outerOpen === -1 ? 0 : outerOpen + 1;

  const nestedPatterns: RegExp[] = [
    // function nome(...) { / function(...) {
    /\bfunction\s*\*?\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*(?::[^{]+)?\{/g,
    // const nome = (...) => { / const nome = x => {
    /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>\s*\{/g,
    // callback (...) => {
    /\([^)]*\)\s*(?::[^=]+)?=>\s*\{/g,
    // método de classe/objeto no início da linha: nome(...) {
    /^[ \t]*(?:(?:public|private|protected|static|async|get|set|override|readonly)\s+)*[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(?::[^{]+)?\{/gm,
    // def aninhado (Python): apaga até o fim do bloco indentado
    /^[ \t]+(?:async\s+)?def\s+[A-Za-z_][\w]*\s*\([^)]*\)\s*(?:->[^:]*)?:/gm,
  ];

  const blankRange = (from: number, to: number) => {
    for (let i = from; i <= to && i < chars.length; i++) {
      if (chars[i] !== "\n") chars[i] = " ";
    }
  };

  for (const pattern of nestedPatterns) {
    pattern.lastIndex = searchFrom;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(cleaned)) !== null) {
      const start = match.index;
      if (start < searchFrom) continue;
      // Não apaga o que já foi apagado por um padrão anterior.
      if (chars[start] === " " && cleaned[start] !== " ") continue;

      const head = match[0];
      if (
        /^\s*(?:async\s+)?def\s+/.test(head) ||
        /^[ \t]+(?:async\s+)?def\s+/.test(head)
      ) {
        // Python: apaga da linha do def até a última linha mais indentada.
        const lineStart = cleaned.lastIndexOf("\n", start) + 1;
        const indent =
          cleaned.slice(lineStart).match(/^[ \t]*/)?.[0].length ?? 0;
        let pos = cleaned.indexOf("\n", start);
        if (pos === -1) pos = cleaned.length;
        let end = pos;
        while (pos < cleaned.length) {
          const nextNl = cleaned.indexOf("\n", pos + 1);
          const lineEnd = nextNl === -1 ? cleaned.length : nextNl;
          const line = cleaned.slice(pos + 1, lineEnd);
          if (line.trim().length > 0) {
            const lineIndent = line.match(/^[ \t]*/)?.[0].length ?? 0;
            if (lineIndent <= indent) break;
            end = lineEnd;
          }
          if (nextNl === -1) break;
          pos = nextNl;
        }
        blankRange(lineStart, end);
        continue;
      }

      // Método: keyword de controle não é função aninhada.
      const nameMatch = head.match(/([A-Za-z_$][\w$]*)\s*\(/);
      if (
        nameMatch &&
        CONTROL_KEYWORDS.has(nameMatch[1]) &&
        !head.includes("function") &&
        !head.includes("=>")
      ) {
        continue;
      }

      const braceIdx = start + head.lastIndexOf("{");
      let depth = 0;
      let end = braceIdx;
      for (let i = braceIdx; i < cleaned.length; i++) {
        if (cleaned[i] === "{") depth++;
        else if (cleaned[i] === "}") {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
        end = i;
      }
      blankRange(start, end);
    }
  }

  return chars.join("");
}

function lexicalMetrics(
  source: string,
  options: MicroMetricsOptions,
): FunctionMicroMetrics {
  const cleaned = blankNestedFunctions(
    stripCommentsAndStrings(source, options.language),
  );
  const tokens = cleaned.match(TOKEN_RE) ?? [];

  let ccn = 1;
  let cognitive = 0;
  let maxNestingDepth = 0;

  // Pilha de blocos `{`: true = bloco de controle (conta aninhamento).
  const braceStack: boolean[] = [];
  let pendingControl: string | null = null; // controle aguardando o `{`
  let pendingElse = false;
  let lastLogicalOp: string | null = null;
  let parenDepth = 0;
  const depthInside = () => {
    // O primeiro `{` é o corpo da função (não é controle). Controles
    // abertos dentro dele definem o aninhamento corrente.
    let depth = 0;
    for (let i = 1; i < braceStack.length; i++) {
      if (braceStack[i]) depth++;
    }
    return depth;
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    if (tok === "(") parenDepth++;
    else if (tok === ")") parenDepth = Math.max(0, parenDepth - 1);

    if (tok === "{") {
      const isControl = pendingControl !== null || pendingElse;
      braceStack.push(braceStack.length === 0 ? false : isControl);
      if (braceStack.length > 1 && isControl) {
        maxNestingDepth = Math.max(maxNestingDepth, depthInside());
      }
      pendingControl = null;
      pendingElse = false;
      lastLogicalOp = null;
      continue;
    }
    if (tok === "}") {
      braceStack.pop();
      lastLogicalOp = null;
      continue;
    }
    if (tok === ";" || tok === "," || tok === "(" || tok === ")") {
      lastLogicalOp = null;
      // `;` dentro do cabeçalho do for não cancela o bloco que vem aí.
      if (tok === ";" && parenDepth === 0) {
        pendingControl = null;
        pendingElse = false;
      }
      continue;
    }

    const nesting = depthInside();

    if (tok === "else") {
      if (next === "if") {
        // else-if: CCN conta o if; cognitivo soma 1 fixo pelo else-if.
        ccn += 1;
        cognitive += 1;
        pendingControl = "if";
        i++; // consome o `if`
      } else {
        cognitive += 1;
        pendingElse = true;
      }
      lastLogicalOp = null;
      continue;
    }

    if (CONTROL_KEYWORDS.has(tok)) {
      // `while` de um do-while não conta de novo: o `do` já contou.
      const isDoWhileTail = tok === "while" && prev === "}";
      if (!isDoWhileTail) {
        // Switch não conta no CCN: quem conta é cada case.
        if (tok !== "switch") ccn += 1;
        cognitive += 1 + nesting;
      }
      pendingControl = tok;
      maxNestingDepth = Math.max(maxNestingDepth, nesting + 1);
      lastLogicalOp = null;
      continue;
    }

    if (tok === "try") {
      pendingControl = "try";
      maxNestingDepth = Math.max(maxNestingDepth, nesting + 1);
      continue;
    }

    if (tok === "case") {
      ccn += 1; // cognitivo: 0 (switch já contou)
      lastLogicalOp = null;
      continue;
    }

    if (tok === "?") {
      // Ternário (?? e ?. já são tokens próprios). Em tipo `a?: T` dentro
      // dos parâmetros o fallback pode contar a mais; o caminho AST é exato.
      ccn += 1;
      cognitive += 1 + nesting;
      lastLogicalOp = null;
      continue;
    }

    if (
      tok === "&&" ||
      tok === "||" ||
      tok === "??" ||
      tok === "and" ||
      tok === "or"
    ) {
      ccn += 1;
      if (lastLogicalOp !== tok) cognitive += 1;
      lastLogicalOp = tok;
      continue;
    }
  }

  const parameterCount =
    options.parameters !== undefined
      ? countParameters(options.parameters)
      : countParameters(extractParameterText(source));

  return {
    nloc: countNloc(cleaned),
    cyclomaticComplexity: ccn,
    cognitiveComplexity: cognitive,
    maxNestingDepth,
    parameterCount,
    tokenCount: tokens.length,
  };
}

/** Texto bruto dos parâmetros da assinatura no início do trecho. */
export function extractParameterText(source: string): string {
  const cleaned = stripCommentsAndStrings(source);
  const openIdx = cleaned.indexOf("(");
  if (openIdx === -1) {
    // Arrow de parâmetro único: `x => ...`
    const single = cleaned.match(/^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*=>/);
    return single ? single[1] : "";
  }
  let depth = 0;
  for (let i = openIdx; i < cleaned.length; i++) {
    if (cleaned[i] === "(") depth++;
    else if (cleaned[i] === ")") {
      depth--;
      if (depth === 0) return cleaned.slice(openIdx + 1, i);
    }
  }
  return cleaned.slice(openIdx + 1);
}

/** Micro-métricas pelo fallback léxico sobre o trecho da função. */
export function computeFunctionMicroMetricsFromSource(
  source: string,
  options: MicroMetricsOptions = {},
): FunctionMicroMetrics {
  return lexicalMetrics(source ?? "", options);
}

// ---------------------------------------------------------------------------
// Caminho AST (tree-sitter)
// ---------------------------------------------------------------------------

function fieldOf(node: AstNodeLike, name: string): AstNodeLike | null {
  try {
    if (typeof node.childForFieldName === "function") {
      return node.childForFieldName(name);
    }
    if (typeof node.field === "function") return node.field(name);
  } catch {
    return null;
  }
  return null;
}

function childrenOf(node: AstNodeLike): AstNodeLike[] {
  if (Array.isArray(node.children) && node.children.length > 0) {
    return node.children;
  }
  if (typeof node.child === "function" && typeof node.childCount === "number") {
    const out: AstNodeLike[] = [];
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (child) out.push(child);
    }
    if (out.length > 0) return out;
  }
  return node.namedChildren ?? [];
}

function namedChildrenOf(node: AstNodeLike): AstNodeLike[] {
  if (Array.isArray(node.namedChildren)) return node.namedChildren;
  return childrenOf(node).filter((c) => c.isNamed !== false);
}

/** Lista de parâmetros a partir do nó AST da função, quando identificável. */
export function extractParameterListFromAst(
  node: AstNodeLike,
): string[] | undefined {
  const paramsNode =
    fieldOf(node, "parameters") ??
    namedChildrenOf(node).find((c) =>
      ["formal_parameters", "parameters", "parameter_list"].includes(c.type),
    ) ??
    null;

  if (paramsNode?.text) {
    const text = paramsNode.text.trim();
    const inner =
      text.startsWith("(") && text.endsWith(")") ? text.slice(1, -1) : text;
    return splitParameterList(inner);
  }

  // Arrow de parâmetro único: campo `parameter` é o próprio identificador.
  const single = fieldOf(node, "parameter");
  if (single?.text) return [single.text.trim()];

  // C/C++: function_declarator guarda os parâmetros.
  const declarator = namedChildrenOf(node).find(
    (c) => c.type === "function_declarator",
  );
  if (declarator) return extractParameterListFromAst(declarator);

  return undefined;
}

const AST_DECISION_TYPES = new Set([
  "if_statement",
  "for_statement",
  "for_in_statement",
  "for_of_statement",
  "while_statement",
  "do_statement",
  "catch_clause",
  "catch_statement",
  "conditional_expression",
  "ternary_expression",
  "case_clause",
  "switch_case",
  "when_clause",
  "when_branch",
  "elsif_clause",
  "elif_clause",
  "match_arm",
  "guard_statement",
  "repeat_statement",
  "loop_statement",
]);

const AST_CONTROL_TYPES = new Set([
  "if_statement",
  "for_statement",
  "for_in_statement",
  "for_of_statement",
  "while_statement",
  "do_statement",
  "switch_statement",
  "switch_expression",
  "catch_clause",
  "catch_statement",
  "try_statement",
  "match_expression",
  "match_statement",
]);

const LOGICAL_OPERATORS = new Set(["&&", "||", "??", "and", "or"]);

function logicalOperatorOf(node: AstNodeLike): string | null {
  if (node.type === "logical_and") return "&&";
  if (node.type === "logical_or") return "||";
  if (
    node.type !== "binary_expression" &&
    node.type !== "boolean_operator" &&
    node.type !== "logical_expression"
  ) {
    return null;
  }
  const operatorNode = fieldOf(node, "operator");
  if (operatorNode?.text && LOGICAL_OPERATORS.has(operatorNode.text.trim())) {
    return operatorNode.text.trim();
  }
  for (const child of childrenOf(node)) {
    const text = (child.text ?? "").trim();
    if (LOGICAL_OPERATORS.has(text) && (child.childCount ?? 0) === 0) {
      return text;
    }
  }
  return null;
}

function isBlockNode(node: AstNodeLike): boolean {
  return [
    "statement_block",
    "block",
    "compound_statement",
    "body",
    "suite",
    "switch_body",
    "match_body",
  ].includes(node.type);
}

/**
 * Micro-métricas a partir do nó AST da função. `source` é o conteúdo do
 * arquivo (para NLOC/tokens com exclusão de aninhadas); sem ele usa
 * `node.text`. Funções aninhadas são excluídas de todas as métricas.
 */
export function computeFunctionMicroMetricsFromAst(
  node: AstNodeLike,
  source?: string,
  options: MicroMetricsOptions = {},
): FunctionMicroMetrics {
  const functionTypes = new Set(
    options.functionNodeTypes ?? DEFAULT_FUNCTION_NODE_TYPES,
  );

  let ccn = 1;
  let cognitive = 0;
  let maxNestingDepth = 0;
  const nestedRanges: Array<{ start: number; end: number }> = [];

  const walk = (
    current: AstNodeLike,
    nesting: number,
    isRoot: boolean,
    parentLogicalOp: string | null,
    isElseIf: boolean,
  ): void => {
    if (!isRoot && functionTypes.has(current.type)) {
      if (
        typeof current.startIndex === "number" &&
        typeof current.endIndex === "number"
      ) {
        nestedRanges.push({ start: current.startIndex, end: current.endIndex });
      }
      return; // aninhada não vaza
    }

    const type = current.type;
    const logicalOp = logicalOperatorOf(current);

    const isDefaultClause =
      (type === "case_clause" || type === "switch_case") &&
      /^default\b/.test((current.text ?? "").trim());
    if (AST_DECISION_TYPES.has(type) && !isDefaultClause) ccn += 1;
    if (logicalOp) {
      ccn += 1;
      // Sequência de operadores iguais conta 1 no cognitivo.
      if (parentLogicalOp !== logicalOp) cognitive += 1;
    }

    let childNesting = nesting;

    if (type === "if_statement") {
      cognitive += isElseIf ? 1 : 1 + nesting;
      maxNestingDepth = Math.max(maxNestingDepth, nesting + 1);
      const alternative = fieldOf(current, "alternative");
      for (const child of namedChildrenOf(current)) {
        if (alternative && child === alternative) {
          if (child.type === "if_statement") {
            walk(child, nesting, false, null, true);
          } else if (child.type === "else_clause") {
            cognitive += 1;
            for (const grand of namedChildrenOf(child)) {
              walk(grand, nesting + 1, false, null, false);
            }
          } else {
            cognitive += 1; // else sem else_clause (ex.: Python)
            walk(child, nesting + 1, false, null, false);
          }
        } else if (child.type === "else_clause") {
          const inner = namedChildrenOf(child);
          const innerIf = inner.find((c) => c.type === "if_statement");
          if (innerIf && inner.length === 1) {
            walk(innerIf, nesting, false, null, true);
          } else {
            cognitive += 1;
            for (const grand of inner)
              walk(grand, nesting + 1, false, null, false);
          }
        } else if (isBlockNode(child)) {
          walk(child, nesting + 1, false, null, false);
        } else {
          walk(child, nesting, false, null, false);
        }
      }
      return;
    }

    if (type === "else_clause") {
      cognitive += 1;
      childNesting = nesting + 1;
    } else if (
      type === "conditional_expression" ||
      type === "ternary_expression"
    ) {
      cognitive += 1 + nesting;
      childNesting = nesting + 1;
    } else if (AST_CONTROL_TYPES.has(type)) {
      if (type !== "try_statement") cognitive += 1 + nesting;
      maxNestingDepth = Math.max(maxNestingDepth, nesting + 1);
      // Cabeçalho/condição fica no nível corrente; corpo entra um nível.
      for (const child of namedChildrenOf(current)) {
        if (child.type === "catch_clause" || child.type === "catch_statement") {
          walk(child, nesting, false, null, false);
        } else if (
          isBlockNode(child) ||
          type === "switch_statement" ||
          type === "switch_expression"
        ) {
          walk(child, nesting + 1, false, null, false);
        } else {
          walk(child, nesting, false, null, false);
        }
      }
      return;
    }

    for (const child of namedChildrenOf(current)) {
      walk(child, childNesting, false, logicalOp, false);
    }
  };

  walk(node, 0, true, null, false);

  // NLOC/tokens sobre o texto da função, com aninhadas apagadas.
  const rootStart = node.startIndex ?? 0;
  let text =
    source !== undefined &&
    typeof node.startIndex === "number" &&
    typeof node.endIndex === "number"
      ? source.slice(node.startIndex, node.endIndex)
      : (node.text ?? "");

  if (nestedRanges.length > 0 && text.length > 0) {
    const chars = text.split("");
    for (const range of nestedRanges) {
      const from = Math.max(0, range.start - rootStart);
      const to = Math.min(chars.length, range.end - rootStart);
      for (let i = from; i < to; i++) {
        if (chars[i] !== "\n") chars[i] = " ";
      }
    }
    text = chars.join("");
  }

  const cleaned = stripCommentsAndStrings(text, options.language);
  const tokens = cleaned.match(TOKEN_RE) ?? [];

  const parameterCount =
    options.parameters !== undefined
      ? countParameters(options.parameters)
      : countParameters(extractParameterListFromAst(node) ?? []);

  return {
    nloc: countNloc(cleaned),
    cyclomaticComplexity: ccn,
    cognitiveComplexity: cognitive,
    maxNestingDepth,
    parameterCount,
    tokenCount: tokens.length,
  };
}
