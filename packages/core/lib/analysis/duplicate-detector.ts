/**
 * Detector de código duplicado (clones Tipo 1 e Tipo 2), inspirado no
 * `lizard -Eduplicate` (lizard_ext/lizardduplicate.py +
 * duplicate_unified_tokens.py), reimplementado de forma determinística e
 * zero-dependências sobre o conteúdo dos arquivos.
 *
 * Como funciona:
 * 1. Tokenização normalizada própria: espaços e comentários somem;
 *    identificadores viram `$ID`, strings/template literals viram `$STR`,
 *    números viram `$NUM` e regex literals viram `$REGEX`. Keywords
 *    estruturais, operadores e pontuação são mantidos. Nomes de membro após
 *    `.`, `->` ou `::` são mantidos verbatim (mesma escolha do Lizard:
 *    a API chamada faz parte da forma do bloco; a variável que a recebe, não).
 * 2. Blocos puros de boilerplate — `import ... from "..."`, `export ... from
 *    "..."`, declarações `interface` e aliases `type X = ...;` — são
 *    removidos do fluxo e quebram a sequência: nenhuma janela de clone cruza
 *    um bloco desses.
 * 3. Rolling hash (janela deslizante O(N) sobre os tokens) com mapa
 *    hash -> ocorrências; colisões são resolvidas comparando os tokens de
 *    verdade. Cada grupo-semente é expandido ao máximo (esquerda e direita)
 *    enquanto todas as ocorrências compartilharem o mesmo token, sem que
 *    ocorrências no mesmo arquivo se sobreponham.
 * 4. Clones contidos em clones maiores são descartados; os restantes são
 *    ordenados por impacto (`linesCount * occurrences`).
 *
 * Denominador do percentual: `duplicationPercentage =
 * duplicatedTokens / totalTokens * 100`, onde `totalTokens` é o total de
 * tokens normalizados analisados (já sem comentários e sem os blocos de
 * boilerplate acima) e `duplicatedTokens` é a união (intervalos fundidos por
 * arquivo) dos tokens cobertos por clones — token em dois clones conta uma
 * vez só. O percentual é calculado sobre todos os clones encontrados, mesmo
 * quando a lista reportada é cortada por `maxClones`.
 *
 * Limites honestos do tokenizador (sem AST): template literals são um único
 * `$STR` (expressões `${...}` internas não são tokenizadas); a distinção
 * regex literal × divisão é heurística pelo token anterior; comentários e
 * strings de linguagens exóticas podem escapar das regras de `//`, `#`
 * (só em extensões onde `#` é comentário) e `/* ... *\/`.
 */

import { fetchRepoFile, findRepoFiles } from "./repo-fetcher.js";
import { isIgnoredPath, isSourceFile } from "./parsers/language.js";

export interface DuplicateDetectorOptions {
  /** Janela mínima de tokens normalizados para um clone. Padrão: 70 (alinhado ao Lizard). */
  minTokens?: number;
  /** Linhas mínimas (span) de cada ocorrência. Padrão: 6. */
  minLines?: number;
  /** Máximo de grupos reportados em `clones`. Padrão: 50. */
  maxClones?: number;
}

export interface CloneOccurrence {
  file: string;
  startLine: number;
  endLine: number;
  tokenCount: number;
}

export interface CloneGroup {
  id: string;
  linesCount: number;
  tokenCount: number;
  occurrences: CloneOccurrence[];
  impact: number;
  suggestion: string;
}

export interface DuplicateCodeReport {
  duplicationPercentage: number;
  /** Grupos encontrados antes do corte de `maxClones`. */
  totalCloneGroups: number;
  totalFilesAnalyzed: number;
  totalTokens: number;
  duplicatedTokens: number;
  clones: CloneGroup[];
  limitations?: string[];
}

const DEFAULT_MIN_TOKENS = 70;
const DEFAULT_MIN_LINES = 6;
const DEFAULT_MAX_CLONES = 50;
const DEFAULT_MAX_FILES = 500;
/** Teto de tokens por arquivo: acima disso o arquivo é truncado (com limitation). */
const MAX_TOKENS_PER_FILE = 200_000;
/** Teto de tamanho de arquivo buscado no modo repo. */
const MAX_FILE_BYTES = 1_000_000;
/** Salvaguardas contra explosão combinatória em código ultra-repetitivo. */
const MAX_POSITIONS_PER_HASH = 100;
const MAX_SEED_GROUPS = 20_000;

const KEYWORDS = new Set([
  // JS/TS e família C
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "function",
  "const",
  "let",
  "var",
  "class",
  "extends",
  "new",
  "delete",
  "typeof",
  "instanceof",
  "in",
  "of",
  "try",
  "catch",
  "finally",
  "throw",
  "async",
  "await",
  "yield",
  "import",
  "export",
  "from",
  "as",
  "type",
  "interface",
  "enum",
  "implements",
  "public",
  "private",
  "protected",
  "static",
  "readonly",
  "abstract",
  "void",
  "null",
  "true",
  "false",
  "undefined",
  "this",
  "super",
  "namespace",
  "declare",
  "keyof",
  "infer",
  "is",
  "satisfies",
  "get",
  "set",
  "constructor",
  // Tipos primitivos (ajudam a reconhecer interfaces/assinaturas)
  "string",
  "number",
  "boolean",
  "any",
  "unknown",
  "never",
  "object",
  "symbol",
  "bigint",
  // Python / Ruby
  "def",
  "lambda",
  "pass",
  "with",
  "raise",
  "global",
  "nonlocal",
  "assert",
  "del",
  "and",
  "or",
  "not",
  "None",
  "True",
  "False",
  "elif",
  "end",
  "module",
  "require",
  "include",
  "attr_accessor",
  "begin",
  "rescue",
  "ensure",
  "then",
  "unless",
  "until",
  "self",
  "nil",
  // Go / Rust / outros
  "func",
  "go",
  "defer",
  "select",
  "chan",
  "map",
  "struct",
  "package",
  "range",
  "fn",
  "mut",
  "impl",
  "trait",
  "match",
  "pub",
  "use",
  "mod",
  "where",
  "loop",
  "ref",
  "move",
  "Self",
  "crate",
  "virtual",
  "override",
  "final",
  "sealed",
  "internal",
  "fun",
  "val",
  "object",
  "when",
  "data",
  "init",
  "guard",
  "protocol",
  "extension",
  "throws",
  "rethrows",
  "inout",
  "foreach",
  "using",
  "lock",
  "unsafe",
  "sizeof",
  "typedef",
  "union",
  "volatile",
  "extern",
  "inline",
  "constexpr",
  "template",
  "typename",
  "nullptr",
  "goto",
  "signed",
  "unsigned",
  "char",
  "int",
  "float",
  "double",
  "long",
  "short",
  "bool",
  "auto",
  "vararg",
]);

/** Extensões em que `#` inicia comentário de linha (em JS/TS é campo privado). */
const HASH_COMMENT_EXTS = new Set([
  "py",
  "rb",
  "sh",
  "bash",
  "zsh",
  "pl",
  "perl",
  "r",
  "jl",
  "ex",
  "exs",
  "yaml",
  "yml",
  "toml",
]);

const MULTI_CHAR_OPERATORS = [
  ">>>=",
  "===",
  "!==",
  "**=",
  "<<=",
  ">>=",
  ">>>",
  "...",
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "**",
  "<<",
  ">>",
  "::",
  "->",
  ":=",
  "??=",
];

interface Token {
  value: string;
  line: number;
  boilerplate: boolean;
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127;
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127;
}

/** Token anterior permite regex literal? (senão `/` é divisão) */
function regexAllowedAfter(prev: string | null): boolean {
  if (prev === null) return true;
  if (/^[A-Za-z_$]/.test(prev)) {
    return [
      "return",
      "typeof",
      "case",
      "delete",
      "void",
      "in",
      "of",
      "instanceof",
      "new",
      "throw",
      "else",
      "do",
      "yield",
      "await",
    ].includes(prev);
  }
  return !["$ID", "$STR", "$NUM", "$REGEX", ")", "]", "}", "++", "--"].includes(
    prev,
  );
}

function tokenize(content: string, path: string): Token[] {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const hashComments = HASH_COMMENT_EXTS.has(ext);
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const n = content.length;
  let prevValue: string | null = null;

  const push = (value: string, tokenLine: number) => {
    tokens.push({ value, line: tokenLine, boilerplate: false });
    prevValue = value;
  };

  while (i < n) {
    const ch = content[i];

    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (
      ch === " " ||
      ch === "\t" ||
      ch === "\r" ||
      ch === "\f" ||
      ch === "\v"
    ) {
      i++;
      continue;
    }

    // Comentários
    if (ch === "/" && content[i + 1] === "/") {
      while (i < n && content[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && content[i + 1] === "*") {
      i += 2;
      while (i < n && !(content[i] === "*" && content[i + 1] === "/")) {
        if (content[i] === "\n") line++;
        i++;
      }
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === "#" && hashComments) {
      while (i < n && content[i] !== "\n") i++;
      continue;
    }

    const startLine = line;

    // Strings simples/duplas e template literals
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      // Python: aspas triplas
      const triple =
        (quote === '"' || quote === "'") &&
        content[i + 1] === quote &&
        content[i + 2] === quote;
      i += triple ? 3 : 1;
      let templateDepth = 0;
      while (i < n) {
        const c = content[i];
        if (c === "\\") {
          if (content[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (c === "\n") {
          line++;
          i++;
          // String comum não atravessa linha: fecha à força (código quebrado
          // ou apóstrofo em texto) para não engolir o resto do arquivo.
          if (quote !== "`" && !triple) break;
          continue;
        }
        if (quote === "`" && c === "$" && content[i + 1] === "{") {
          templateDepth++;
          i += 2;
          continue;
        }
        if (quote === "`" && c === "}" && templateDepth > 0) {
          templateDepth--;
          i++;
          continue;
        }
        if (c === quote && templateDepth === 0) {
          if (triple) {
            if (content[i + 1] === quote && content[i + 2] === quote) {
              i += 3;
              break;
            }
            i++;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      push("$STR", startLine);
      continue;
    }

    // Regex literal (heurística) × divisão
    if (ch === "/" && regexAllowedAfter(prevValue)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const c = content[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "\n") break;
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          closed = true;
          j++;
          break;
        }
        j++;
      }
      if (closed) {
        while (j < n && /[a-z]/i.test(content[j])) j++; // flags
        i = j;
        push("$REGEX", startLine);
        continue;
      }
      // Não fechou: cai para operador `/` abaixo.
    }

    // Números (hex/bin/oct, float, expoente, separador _, sufixo bigint)
    if (
      /[0-9]/.test(ch) ||
      (ch === "." && /[0-9]/.test(content[i + 1] ?? ""))
    ) {
      let j = i;
      if (content[j] === "0" && /[xXbBoO]/.test(content[j + 1] ?? "")) {
        j += 2;
        while (j < n && /[0-9a-fA-F_]/.test(content[j])) j++;
      } else {
        while (j < n && /[0-9_]/.test(content[j])) j++;
        if (content[j] === "." && /[0-9]/.test(content[j + 1] ?? "")) {
          j++;
          while (j < n && /[0-9_]/.test(content[j])) j++;
        }
        if (/[eE]/.test(content[j] ?? "")) {
          let k = j + 1;
          if (content[k] === "+" || content[k] === "-") k++;
          if (/[0-9]/.test(content[k] ?? "")) {
            j = k;
            while (j < n && /[0-9_]/.test(content[j])) j++;
          }
        }
      }
      if (content[j] === "n") j++; // bigint
      i = j;
      push("$NUM", startLine);
      continue;
    }

    // Identificadores e keywords
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(content[j])) j++;
      const word = content.slice(i, j);
      i = j;
      const afterMemberAccess =
        prevValue === "." || prevValue === "->" || prevValue === "::";
      if (KEYWORDS.has(word)) push(word, startLine);
      else if (afterMemberAccess) push(word, startLine);
      else push("$ID", startLine);
      continue;
    }

    // Operadores multi-caractere e pontuação
    const op = MULTI_CHAR_OPERATORS.find((candidate) =>
      content.startsWith(candidate, i),
    );
    if (op) {
      i += op.length;
      push(op, startLine);
      continue;
    }
    i++;
    push(ch, startLine);
  }

  markBoilerplate(tokens);
  return tokens;
}

/**
 * Marca import/export-from, interfaces e aliases de tipo como boilerplate.
 * Esses tokens saem do denominador e quebram a sequência de janelas.
 */
function markBoilerplate(tokens: Token[]): void {
  const mark = (from: number, toExclusive: number) => {
    for (let k = from; k < toExclusive && k < tokens.length; k++) {
      tokens[k].boilerplate = true;
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].boilerplate) continue;
    const value = tokens[i].value;

    if (value === "import" && tokens[i + 1]?.value !== "(") {
      // import ... from $STR ; | import $STR ; | import x (python, até o fim da linha)
      let end = -1;
      for (let j = i + 1; j < Math.min(tokens.length, i + 200); j++) {
        if (tokens[j].value === "$STR") {
          end = tokens[j + 1]?.value === ";" ? j + 2 : j + 1;
          break;
        }
        if (tokens[j].value === ";") {
          end = j + 1;
          break;
        }
      }
      if (end === -1) {
        end = i + 1;
        while (end < tokens.length && tokens[end].line === tokens[i].line)
          end++;
      }
      mark(i, end);
      i = end - 1;
      continue;
    }

    if (value === "from") {
      // Python: from x import y (sem $STR) — só quando `import` vem logo depois.
      let hasImport = false;
      for (let j = i + 1; j < Math.min(tokens.length, i + 8); j++) {
        if (tokens[j].value === "import") {
          hasImport = true;
          break;
        }
        if (tokens[j].line !== tokens[i].line) break;
      }
      if (hasImport) {
        let end = i + 1;
        while (end < tokens.length && tokens[end].line === tokens[i].line)
          end++;
        mark(i, end);
        i = end - 1;
        continue;
      }
    }

    if (value === "export") {
      // export { ... } from $STR ; | export * from $STR ;
      let end = -1;
      for (let j = i + 1; j < Math.min(tokens.length, i + 200); j++) {
        if (tokens[j].value === "from" && tokens[j + 1]?.value === "$STR") {
          end = tokens[j + 2]?.value === ";" ? j + 3 : j + 2;
          break;
        }
        if (tokens[j].value === ";" || tokens[j].value === "=") break;
        if (
          [
            "function",
            "class",
            "const",
            "let",
            "var",
            "async",
            "default",
          ].includes(tokens[j].value)
        ) {
          break;
        }
      }
      if (end !== -1) {
        mark(i, end);
        i = end - 1;
        continue;
      }
      // export interface/type: cai nas regras abaixo a partir do próximo token.
      continue;
    }

    if (value === "interface") {
      // interface Nome ... { ... } (chaves balanceadas)
      let j = i + 1;
      while (
        j < tokens.length &&
        tokens[j].value !== "{" &&
        tokens[j].value !== ";"
      )
        j++;
      if (tokens[j]?.value === "{") {
        let depth = 0;
        let end = j;
        for (; end < tokens.length; end++) {
          if (tokens[end].value === "{") depth++;
          else if (tokens[end].value === "}") {
            depth--;
            if (depth === 0) {
              end++;
              break;
            }
          }
        }
        // Inclui um `export` imediatamente anterior.
        mark(tokens[i - 1]?.value === "export" ? i - 1 : i, end);
        i = end - 1;
        continue;
      }
    }

    if (
      value === "type" &&
      (tokens[i + 1]?.value === "$ID" ||
        /^[A-Za-z_$]/.test(tokens[i + 1]?.value ?? "")) &&
      ["=", "<"].includes(tokens[i + 2]?.value ?? "")
    ) {
      // type Nome = ...; (até o ; em profundidade zero)
      let depth = 0;
      let end = i + 1;
      for (; end < tokens.length; end++) {
        const v = tokens[end].value;
        if (v === "{" || v === "(" || v === "[") depth++;
        else if (v === "}" || v === ")" || v === "]") depth--;
        else if (v === ";" && depth === 0) {
          end++;
          break;
        }
      }
      mark(tokens[i - 1]?.value === "export" ? i - 1 : i, end);
      i = end - 1;
      continue;
    }
  }
}

interface Segment {
  fileIndex: number;
  /** Valores normalizados dos tokens do segmento. */
  values: string[];
  /** Linha de cada token do segmento. */
  lines: number[];
  /** Índice de cada token no fluxo completo do arquivo (p/ fundir intervalos). */
  fileTokenIndex: number[];
}

interface Position {
  segment: number;
  start: number;
}

interface RawClone {
  /** Ocorrências como [segmento, início, fimExclusivo]. */
  occurrences: Array<{ segment: number; start: number; end: number }>;
  tokenCount: number;
}

export function detectDuplicateCode(
  files: Array<{ path: string; content: string }>,
  options?: DuplicateDetectorOptions,
): DuplicateCodeReport {
  const limitations: string[] = [];
  const minTokens = Math.max(
    3,
    Math.floor(options?.minTokens ?? DEFAULT_MIN_TOKENS),
  );
  const minLines = Math.max(
    1,
    Math.floor(options?.minLines ?? DEFAULT_MIN_LINES),
  );
  const maxClones = Math.max(
    0,
    Math.floor(options?.maxClones ?? DEFAULT_MAX_CLONES),
  );

  // --- Tokenização + segmentos (boilerplate quebra a sequência) ---
  const segments: Segment[] = [];
  let totalTokens = 0;

  files.forEach((file, fileIndex) => {
    let tokens = tokenize(file.content, file.path);
    if (tokens.length > MAX_TOKENS_PER_FILE) {
      limitations.push(
        `${file.path}: ${tokens.length} tokens excedem o teto de ${MAX_TOKENS_PER_FILE}; arquivo truncado na análise de duplicados.`,
      );
      tokens = tokens.slice(0, MAX_TOKENS_PER_FILE);
    }
    let current: Segment | null = null;
    tokens.forEach((token, tokenIndex) => {
      if (token.boilerplate) {
        current = null;
        return;
      }
      totalTokens++;
      if (!current) {
        current = { fileIndex, values: [], lines: [], fileTokenIndex: [] };
        segments.push(current);
      }
      current.values.push(token.value);
      current.lines.push(token.line);
      current.fileTokenIndex.push(tokenIndex);
    });
  });

  const emptyReport = (): DuplicateCodeReport => ({
    duplicationPercentage: 0,
    totalCloneGroups: 0,
    totalFilesAnalyzed: files.length,
    totalTokens,
    duplicatedTokens: 0,
    clones: [],
    ...(limitations.length ? { limitations } : {}),
  });

  if (totalTokens === 0 || segments.every((s) => s.values.length < minTokens)) {
    return emptyReport();
  }

  // --- Rolling hash das janelas de minTokens ---
  const tokenIds = new Map<string, number>();
  const idOf = (value: string): number => {
    let id = tokenIds.get(value);
    if (id === undefined) {
      id = tokenIds.size + 1;
      tokenIds.set(value, id);
    }
    return id;
  };
  const segmentIds = segments.map((segment) => segment.values.map(idOf));

  const BASE = 1_000_003;
  let basePow = 1;
  for (let k = 0; k < minTokens - 1; k++) basePow = Math.imul(basePow, BASE);

  const positionsByHash = new Map<number, Position[]>();
  let hashOverflow = 0;
  segments.forEach((segment, segmentIndex) => {
    const ids = segmentIds[segmentIndex];
    if (ids.length < minTokens) return;
    let hash = 0;
    for (let k = 0; k < minTokens; k++) {
      hash = (Math.imul(hash, BASE) + ids[k]) | 0;
    }
    const addPosition = (start: number, h: number) => {
      const list = positionsByHash.get(h);
      if (!list) {
        positionsByHash.set(h, [{ segment: segmentIndex, start }]);
      } else if (list.length < MAX_POSITIONS_PER_HASH) {
        list.push({ segment: segmentIndex, start });
      } else {
        hashOverflow++;
      }
    };
    addPosition(0, hash);
    for (let start = 1; start + minTokens <= ids.length; start++) {
      hash =
        (Math.imul(hash - Math.imul(ids[start - 1], basePow), BASE) +
          ids[start + minTokens - 1]) |
        0;
      addPosition(start, hash);
    }
  });
  if (hashOverflow > 0) {
    limitations.push(
      `${hashOverflow} janela(s) em trechos ultra-repetitivos foram ignoradas (teto de ${MAX_POSITIONS_PER_HASH} ocorrências por hash); o percentual pode estar subestimado nesses trechos.`,
    );
  }

  const windowEquals = (a: Position, b: Position): boolean => {
    const segA = segments[a.segment].values;
    const segB = segments[b.segment].values;
    for (let k = 0; k < minTokens; k++) {
      if (segA[a.start + k] !== segB[b.start + k]) return false;
    }
    return true;
  };

  // --- Sementes -> expansão maximal ---
  const rawClones: RawClone[] = [];
  const seenCloneKeys = new Set<string>();
  let seedGroupsProcessed = 0;
  let seedGroupsSkipped = 0;

  const seedGroups: Position[][] = [];
  for (const positions of positionsByHash.values()) {
    if (positions.length < 2) continue;
    // Particiona por igualdade real dos tokens (colisão de hash não vira clone).
    const partitions: Position[][] = [];
    for (const position of positions) {
      const partition = partitions.find((p) => windowEquals(p[0], position));
      if (partition) partition.push(position);
      else partitions.push([position]);
    }
    for (const partition of partitions) {
      if (partition.length >= 2) seedGroups.push(partition);
    }
  }
  seedGroups.sort(
    (a, b) => a[0].segment - b[0].segment || a[0].start - b[0].start,
  );

  const coveredByExistingClone = (group: Position[]): boolean =>
    rawClones.some((clone) =>
      group.every((position) =>
        clone.occurrences.some(
          (occ) =>
            occ.segment === position.segment &&
            occ.start <= position.start &&
            position.start + minTokens <= occ.end,
        ),
      ),
    );

  for (const group of seedGroups) {
    if (seedGroupsProcessed >= MAX_SEED_GROUPS) {
      seedGroupsSkipped++;
      continue;
    }
    if (coveredByExistingClone(group)) continue;

    // Posições-semente sobrepostas no mesmo arquivo são deslocamentos da
    // mesma região (tabela de dados: cada linha normaliza para o mesmo
    // desenho e a janela desliza de 1 em 1 token). Sem podar, uma tabela
    // vira "100 ocorrências" do mesmo trecho. Fica a primeira de cada
    // região; as deslocadas saem antes da expansão.
    const fileStartOf = (position: Position): number =>
      segments[position.segment].fileTokenIndex[position.start];
    const pruned: Position[] = [];
    const lastKeptEndByFile = new Map<number, number>();
    for (const position of [...group].sort(
      (a, b) =>
        segments[a.segment].fileIndex - segments[b.segment].fileIndex ||
        fileStartOf(a) - fileStartOf(b),
    )) {
      const fileIndex = segments[position.segment].fileIndex;
      const start = fileStartOf(position);
      if (start < (lastKeptEndByFile.get(fileIndex) ?? -1)) continue;
      pruned.push(position);
      lastKeptEndByFile.set(fileIndex, start + minTokens);
    }
    if (pruned.length < 2) continue;
    seedGroupsProcessed++;

    // Intervalos [start, end) por ocorrência, expandidos ao máximo em conjunto.
    const ranges = pruned.map((position) => ({
      segment: position.segment,
      start: position.start,
      end: position.start + minTokens,
    }));

    const sameFileOverlap = (
      candidate: Array<{ segment: number; start: number; end: number }>,
    ): boolean => {
      const byFile = new Map<number, Array<{ start: number; end: number }>>();
      for (const range of candidate) {
        const fileIndex = segments[range.segment].fileIndex;
        const list = byFile.get(fileIndex) ?? [];
        // Converte para coordenadas do arquivo p/ comparar segmentos distintos.
        const seg = segments[range.segment];
        list.push({
          start: seg.fileTokenIndex[range.start],
          end: seg.fileTokenIndex[range.end - 1] + 1,
        });
        byFile.set(fileIndex, list);
      }
      for (const list of byFile.values()) {
        list.sort((a, b) => a.start - b.start);
        for (let k = 1; k < list.length; k++) {
          if (list[k].start < list[k - 1].end) return true;
        }
      }
      return false;
    };

    // Expande para a esquerda enquanto todas compartilharem o token anterior.
    for (;;) {
      if (ranges.some((r) => r.start === 0)) break;
      const prevValue = segments[ranges[0].segment].values[ranges[0].start - 1];
      if (
        !ranges.every(
          (r) => segments[r.segment].values[r.start - 1] === prevValue,
        )
      ) {
        break;
      }
      const candidate = ranges.map((r) => ({ ...r, start: r.start - 1 }));
      if (sameFileOverlap(candidate)) break;
      ranges.forEach((r) => r.start--);
    }
    // Expande para a direita enquanto todas compartilharem o próximo token.
    for (;;) {
      if (ranges.some((r) => r.end >= segments[r.segment].values.length)) break;
      const nextValue = segments[ranges[0].segment].values[ranges[0].end];
      if (
        !ranges.every((r) => segments[r.segment].values[r.end] === nextValue)
      ) {
        break;
      }
      const candidate = ranges.map((r) => ({ ...r, end: r.end + 1 }));
      if (sameFileOverlap(candidate)) break;
      ranges.forEach((r) => r.end++);
    }

    // Cada ocorrência precisa abranger pelo menos minLines linhas.
    const valid = ranges.filter((range) => {
      const seg = segments[range.segment];
      const span = seg.lines[range.end - 1] - seg.lines[range.start] + 1;
      return span >= minLines;
    });
    if (valid.length < 2) continue;

    // Sequência com período curto (<= 16 tokens repetindo a janela inteira)
    // é tabela/lista de dados — mapa de extensões, lista de strings —, não
    // lógica copiada: cada linha normaliza para o mesmo desenho. Clone de
    // código de verdade não é periódico nesse nível.
    const cloneValues = segments[valid[0].segment].values.slice(
      valid[0].start,
      valid[0].end,
    );
    let isDataTable = false;
    for (
      let period = 1;
      period <= 16 && period < cloneValues.length;
      period++
    ) {
      let matches = 0;
      for (let i = period; i < cloneValues.length; i++) {
        if (cloneValues[i] === cloneValues[i - period]) matches++;
      }
      if (matches === cloneValues.length - period) {
        isDataTable = true;
        break;
      }
    }
    if (isDataTable) continue;

    const key = valid
      .map((r) => `${r.segment}:${r.start}-${r.end}`)
      .sort()
      .join("|");
    if (seenCloneKeys.has(key)) continue;
    seenCloneKeys.add(key);
    rawClones.push({
      occurrences: valid,
      tokenCount: valid[0].end - valid[0].start,
    });
  }
  if (seedGroupsSkipped > 0) {
    limitations.push(
      `${seedGroupsSkipped} grupo(s)-semente além do teto de ${MAX_SEED_GROUPS} não foram expandidos; clones adicionais podem existir.`,
    );
  }

  // --- Remove clones contidos em clones maiores (ou iguais com mais ocorrências) ---
  const occurrenceFileRange = (occ: RawClone["occurrences"][number]) => {
    const seg = segments[occ.segment];
    return {
      fileIndex: seg.fileIndex,
      start: seg.fileTokenIndex[occ.start],
      end: seg.fileTokenIndex[occ.end - 1] + 1,
    };
  };
  const sortedBySize = [...rawClones].sort(
    (a, b) =>
      b.tokenCount - a.tokenCount ||
      b.occurrences.length - a.occurrences.length,
  );
  const kept: RawClone[] = [];
  for (const clone of sortedBySize) {
    const contained = kept.some((bigger) =>
      clone.occurrences.every((occ) => {
        const range = occurrenceFileRange(occ);
        return bigger.occurrences.some((bigOcc) => {
          const bigRange = occurrenceFileRange(bigOcc);
          return (
            bigRange.fileIndex === range.fileIndex &&
            bigRange.start <= range.start &&
            range.end <= bigRange.end
          );
        });
      }),
    );
    if (!contained) kept.push(clone);
  }

  // --- duplicatedTokens: união dos intervalos por arquivo ---
  const intervalsByFile = new Map<
    number,
    Array<{ start: number; end: number }>
  >();
  for (const clone of kept) {
    for (const occ of clone.occurrences) {
      const range = occurrenceFileRange(occ);
      const list = intervalsByFile.get(range.fileIndex) ?? [];
      list.push({ start: range.start, end: range.end });
      intervalsByFile.set(range.fileIndex, list);
    }
  }
  let duplicatedTokens = 0;
  for (const list of intervalsByFile.values()) {
    list.sort((a, b) => a.start - b.start);
    let mergedStart = -1;
    let mergedEnd = -1;
    for (const interval of list) {
      if (interval.start > mergedEnd) {
        if (mergedEnd > mergedStart)
          duplicatedTokens += mergedEnd - mergedStart;
        mergedStart = interval.start;
        mergedEnd = interval.end;
      } else if (interval.end > mergedEnd) {
        mergedEnd = interval.end;
      }
    }
    if (mergedEnd > mergedStart) duplicatedTokens += mergedEnd - mergedStart;
  }

  // --- Monta os grupos reportados ---
  const groups: CloneGroup[] = kept.map((clone) => {
    const occurrences: CloneOccurrence[] = clone.occurrences
      .map((occ) => {
        const seg = segments[occ.segment];
        return {
          file: files[seg.fileIndex].path,
          startLine: seg.lines[occ.start],
          endLine: seg.lines[occ.end - 1],
          tokenCount: occ.end - occ.start,
        };
      })
      .sort(
        (a, b) => a.file.localeCompare(b.file) || a.startLine - b.startLine,
      );
    const linesCount = Math.max(
      ...occurrences.map((o) => o.endLine - o.startLine + 1),
    );
    const places = occurrences
      .map((o) => `${o.file}:${o.startLine}-${o.endLine}`)
      .join(", ");
    return {
      id: "",
      linesCount,
      tokenCount: clone.tokenCount,
      occurrences,
      impact: linesCount * occurrences.length,
      suggestion:
        `Extrair o bloco duplicado de ${linesCount} linha(s) ` +
        `(${clone.tokenCount} tokens) presente em ${places} para um helper ` +
        `compartilhado e reutilizá-lo nas ${occurrences.length} ocorrências.`,
    };
  });

  groups.sort(
    (a, b) =>
      b.impact - a.impact ||
      b.tokenCount - a.tokenCount ||
      a.occurrences[0].file.localeCompare(b.occurrences[0].file) ||
      a.occurrences[0].startLine - b.occurrences[0].startLine,
  );

  const totalCloneGroups = groups.length;
  const reported = groups.slice(0, maxClones);
  reported.forEach((group, index) => {
    group.id = `clone-${String(index + 1).padStart(3, "0")}`;
  });
  if (totalCloneGroups > reported.length) {
    limitations.push(
      `${totalCloneGroups} grupos de clones encontrados; reportados os ${reported.length} de maior impacto (maxClones). O percentual considera todos.`,
    );
  }

  const duplicationPercentage =
    totalTokens > 0
      ? Math.round((duplicatedTokens / totalTokens) * 100 * 100) / 100
      : 0;

  return {
    duplicationPercentage,
    totalCloneGroups,
    totalFilesAnalyzed: files.length,
    totalTokens,
    duplicatedTokens,
    clones: reported,
    ...(limitations.length ? { limitations } : {}),
  };
}

export async function detectDuplicateCodeInRepo(
  repoUrl: string,
  options?: DuplicateDetectorOptions & {
    githubToken?: string;
    maxFiles?: number;
  },
): Promise<DuplicateCodeReport & { repoUrl: string }> {
  const limitations: string[] = [];
  const maxFiles = Math.max(
    1,
    Math.floor(options?.maxFiles ?? DEFAULT_MAX_FILES),
  );

  const allPaths = await findRepoFiles(
    repoUrl,
    (path) => isSourceFile(path) && !isIgnoredPath(path),
    options?.githubToken,
  );
  const sortedPaths = [...allPaths].sort((a, b) => a.localeCompare(b));
  const selectedPaths = sortedPaths.slice(0, maxFiles);
  if (sortedPaths.length > selectedPaths.length) {
    limitations.push(
      `${sortedPaths.length} arquivos de código encontrados; analisados os primeiros ${selectedPaths.length} em ordem alfabética (maxFiles=${maxFiles}).`,
    );
  }
  if (sortedPaths.length === 0) {
    limitations.push(
      "Nenhum arquivo de código foi encontrado para o alvo informado (repositório vazio, inacessível ou sem arquivos-fonte reconhecidos); duplicação não medida.",
    );
  }

  const files: Array<{ path: string; content: string }> = [];
  let skippedUnreadable = 0;
  let skippedTooLarge = 0;
  const BATCH_SIZE = 8;
  for (let offset = 0; offset < selectedPaths.length; offset += BATCH_SIZE) {
    const batch = selectedPaths.slice(offset, offset + BATCH_SIZE);
    const fetched = await Promise.all(
      batch.map(async (path) => ({
        path,
        file: await fetchRepoFile(repoUrl, path, options?.githubToken),
      })),
    );
    for (const { path, file } of fetched) {
      if (!file || file.isCorrupted || file.content.length === 0) {
        skippedUnreadable++;
        continue;
      }
      if (file.size > MAX_FILE_BYTES || file.content.length > MAX_FILE_BYTES) {
        skippedTooLarge++;
        continue;
      }
      files.push({ path, content: file.content });
    }
  }
  if (skippedUnreadable > 0) {
    limitations.push(
      `${skippedUnreadable} arquivo(s) não puderam ser lidos (ou estavam vazios/corrompidos) e ficaram fora da análise.`,
    );
  }
  if (skippedTooLarge > 0) {
    limitations.push(
      `${skippedTooLarge} arquivo(s) acima de ${MAX_FILE_BYTES} bytes foram ignorados.`,
    );
  }

  const report = detectDuplicateCode(files, options);
  return {
    ...report,
    repoUrl,
    limitations: [...limitations, ...(report.limitations ?? [])].length
      ? [...limitations, ...(report.limitations ?? [])]
      : undefined,
  };
}
