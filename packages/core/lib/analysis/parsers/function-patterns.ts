import type { ExtractedFunction } from "./functions.js";
import { splitParameterList } from "../function-micro-metrics.js";

export interface FunctionPattern {
  regex: RegExp;
  extract: (match: RegExpMatchArray) => ExtractedFunction | null;
}

function pattern(
  regex: RegExp,
  language: string,
  isMethod = false,
): FunctionPattern {
  return {
    regex,
    extract: (m) => ({
      name: m[1],
      path: "",
      line: 0,
      language,
      // Split balanceado: {a, b}: Props, generics e defaults com vírgula
      // contam como um parâmetro só.
      parameters: splitParameterList(m[2] ?? ""),
      isMethod,
    }),
  };
}

const TS_PATTERNS: FunctionPattern[] = [
  pattern(
    /(?:async\s+)?function\s*\*?\s*([a-zA-Z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?::[^{]+)?\{/g,
    "TypeScript",
  ),
  pattern(
    /(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^=]+)?=>/g,
    "TypeScript",
  ),
  // Método de classe/objeto. Keywords de controle (if/for/while/catch...)
  // casam aqui também; o filtro fica em extractFunctionsFromCode.
  pattern(
    /([a-zA-Z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?::[^{]+)?\{/g,
    "TypeScript",
    true,
  ),
];

const JS_PATTERNS: FunctionPattern[] = [
  pattern(
    /(?:async\s+)?function\s*\*?\s*([a-zA-Z_$][\w$]*)\s*\(([^)]*)\)\s*\{/g,
    "JavaScript",
  ),
  pattern(
    /(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/g,
    "JavaScript",
  ),
  pattern(/([a-zA-Z_$][\w$]*)\s*\(([^)]*)\)\s*\{/g, "JavaScript", true),
];

export const FUNCTION_PATTERNS: Record<string, FunctionPattern[]> = {
  ts: TS_PATTERNS,
  tsx: TS_PATTERNS,
  mts: TS_PATTERNS,
  cts: TS_PATTERNS,
  typescript: TS_PATTERNS,
  js: JS_PATTERNS,
  jsx: JS_PATTERNS,
  mjs: JS_PATTERNS,
  cjs: JS_PATTERNS,
  javascript: JS_PATTERNS,
  py: [
    pattern(/def\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:->[^:]*)?:/g, "Python"),
    pattern(
      /async\s+def\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:->[^:]*)?:/g,
      "Python",
    ),
  ],
  python: [
    pattern(/def\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:->[^:]*)?:/g, "Python"),
    pattern(
      /async\s+def\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:->[^:]*)?:/g,
      "Python",
    ),
  ],
  go: [
    pattern(/func\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*[^{]*\{/g, "Go"),
    pattern(
      /func\s*\([^)]+\)\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*[^{]*\{/g,
      "Go",
      true,
    ),
  ],
  rs: [
    pattern(
      /fn\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:->\s*[^{]+)?\s*\{/g,
      "Rust",
    ),
  ],
  java: [
    pattern(
      /(?:public|private|protected|static|final|native|synchronized|\s)\s*[\w<>[\]\s]+\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:throws[^{]+)?\{/g,
      "Java",
      true,
    ),
  ],
  c: [pattern(/[\w\s*]+\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*\{/g, "C")],
  cpp: [
    pattern(
      /(?:[\w:\s<>]+\s+)+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:const)?\s*\{/g,
      "C++",
    ),
  ],
  php: [
    pattern(
      /(?:public|private|protected|static|final|abstract)(?:\s+(?:public|private|protected|static|final|abstract))*\s+function\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?::[^{]+)?\{/g,
      "PHP",
      true,
    ),
    pattern(
      /function\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?::[^{]+)?\{/g,
      "PHP",
    ),
  ],
  rb: [
    {
      regex: /def\s+([a-zA-Z_][\w?]*)\s*\(?([^)\n]*)\)?/g,
      extract: (m) => ({
        name: m[1],
        path: "",
        line: 0,
        language: "Ruby",
        parameters: splitParameterList(m[2] ?? ""),
        isMethod: false,
      }),
    },
  ],
  swift: [
    pattern(
      /func\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?:->\s*[^{]+)?\s*\{/g,
      "Swift",
    ),
  ],
  kt: [
    pattern(
      /fun\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\s*\{/g,
      "Kotlin",
    ),
  ],
  scala: [
    pattern(
      /def\s+([a-zA-Z_][\w]*)\s*\(([^)]*)\)\s*(?::\s*[^=]+)?\s*=/g,
      "Scala",
    ),
  ],
};
