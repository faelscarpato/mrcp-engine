// Reconhecedores aditivos da 2.9.0 (evidência: relatórios do projeto Pulse).
// Nada aqui substitui os caminhos existentes: são reconhecedores novos que
// os módulos chamam além do que já faziam. Sem IA, só padrão determinístico.

export function isTestFilePath(p: string): boolean {
  const lower = p.toLowerCase();
  return (
    /\.(test|spec)\.[a-z]+$/.test(lower) ||
    lower.includes("/__tests__/") ||
    lower.includes("/tests/") ||
    lower.includes("/test/") ||
    /_test\.go$/.test(lower) ||
    /(^|\/)test_[^/]+\.py$/.test(lower) ||
    /_test\.py$/.test(lower)
  );
}

/** Caminhos de teste irmãos plausíveis para um módulo (mesma pasta). */
export function siblingTestCandidates(modulePath: string): string[] {
  const base = modulePath.replace(/\.[^.]+$/, "");
  const dir = base.includes("/")
    ? base.slice(0, base.lastIndexOf("/") + 1)
    : "";
  const name = base.slice(dir.length);
  const candidates = [
    `${base}.test.ts`,
    `${base}.test.tsx`,
    `${base}.test.js`,
    `${base}.test.jsx`,
    `${base}.test.mjs`,
    `${base}.spec.ts`,
    `${base}.spec.tsx`,
    `${base}.spec.js`,
    `${base}.spec.mjs`,
    `${base}_test.go`,
    `${base}_test.py`,
    `${dir}test_${name}.py`,
    `${dir}__tests__/${name}.test.ts`,
    `${dir}__tests__/${name}.test.tsx`,
    `${dir}__tests__/${name}.test.js`,
  ];
  return candidates;
}

export function hasSiblingTest(
  modulePath: string,
  testPaths: Set<string>,
): boolean {
  const normalized = new Set(
    Array.from(testPaths).map((p) => p.replace(/^\.\//, "")),
  );
  return siblingTestCandidates(modulePath).some((c) => normalized.has(c));
}

/** Identificador JS válido a partir de nome de arquivo (sem hífen). */
export function sanitizeModuleIdentifier(raw: string): string {
  const cleaned = raw
    .replace(/\.[^.]+$/, "")
    .split(/[^a-zA-Z0-9_$]+/)
    .filter(Boolean)
    .map((part, i) =>
      i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join("");
  const safe = cleaned || "module";
  return /^[0-9]/.test(safe) ? `m${safe}` : safe;
}

export interface BalancedSignature {
  kind: "INTERFACE" | "TYPE_ALIAS" | "ENUM";
  name: string;
  signatureCode: string;
  line: number;
  truncated: boolean;
}

/**
 * Extrai interface/type/enum com balanceamento de chaves: a assinatura só
 * termina no fechamento real, nunca no meio de um objeto multilinha.
 * Se o arquivo termina antes do fechamento, marca truncated=true e anexa
 * marcador explícito em vez de entregar corte silencioso.
 */
export function extractBalancedTypeSignatures(
  content: string,
): BalancedSignature[] {
  const out: BalancedSignature[] = [];
  const startRegex =
    /(?:export\s+)?(interface|type|enum)\s+([a-zA-Z0-9_$]+)(?:<[^>]*>)?/g;
  let match: RegExpExecArray | null;
  while ((match = startRegex.exec(content)) !== null) {
    const kindWord = match[1];
    const name = match[2];
    const start = match.index;
    let i = startRegex.lastIndex;
    let truncated = false;
    if (kindWord === "type") {
      // type X = ...; termina no ; em profundidade zero
      const eq = content.indexOf("=", i);
      if (eq === -1) continue;
      i = eq + 1;
      let depth = 0;
      let closed = false;
      for (; i < content.length; i++) {
        const ch = content[i];
        if (ch === "{" || ch === "(" || ch === "[" || ch === "<") depth++;
        else if (ch === "}" || ch === ")" || ch === "]" || ch === ">")
          depth = Math.max(0, depth - 1);
        else if (ch === ";" && depth === 0) {
          closed = true;
          i++;
          break;
        }
      }
      if (!closed) truncated = true;
    } else {
      const open = content.indexOf("{", i);
      if (open === -1) continue;
      let depth = 0;
      let closed = false;
      for (i = open; i < content.length; i++) {
        if (content[i] === "{") depth++;
        else if (content[i] === "}") {
          depth--;
          if (depth === 0) {
            closed = true;
            i++;
            break;
          }
        }
      }
      if (!closed) truncated = true;
    }
    let signatureCode = content.slice(start, i).trim();
    if (truncated)
      signatureCode +=
        "\n/* MRCP: assinatura truncada — fechamento não encontrado no arquivo */";
    out.push({
      kind:
        kindWord === "interface"
          ? "INTERFACE"
          : kindWord === "enum"
            ? "ENUM"
            : "TYPE_ALIAS",
      name,
      signatureCode,
      line: content.slice(0, start).split("\n").length,
      truncated,
    });
    startRegex.lastIndex = Math.max(startRegex.lastIndex, i);
  }
  return out;
}

export interface GenericRoute {
  method: string;
  path: string;
  confidence: "high" | "medium";
  pattern: string;
}

/**
 * Rotas genéricas em servidor Node sem framework conhecido
 * (ex.: server/routes-admin.mjs do Pulse): registro método+path em
 * qualquer receptor, comparações de pathname/urlPath e tabelas de rota.
 */
export function extractGenericRoutes(content: string): GenericRoute[] {
  const routes: GenericRoute[] = [];
  const seen = new Set<string>();
  const push = (
    method: string,
    path: string,
    confidence: "high" | "medium",
    pattern: string,
  ) => {
    const normalized = (path.startsWith("/") ? path : `/${path}`).replace(
      /:([a-zA-Z0-9_]+)/g,
      "{$1}",
    );
    const key = `${method}::${normalized}`;
    if (!seen.has(key)) {
      seen.add(key);
      routes.push({ method, path: normalized, confidence, pattern });
    }
  };

  // receptor.metodo('/path', ...) — qualquer receptor, não só app/router
  const regRegex =
    /\b[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)?\.(get|post|put|delete|patch|options|head|all)\s*\(\s*["'`](\/[^"'`]*)["'`]/gi;
  let m: RegExpExecArray | null;
  while ((m = regRegex.exec(content)) !== null) {
    push(
      m[1].toUpperCase() === "ALL" ? "GET" : m[1].toUpperCase(),
      m[2],
      "high",
      "method-registration",
    );
  }

  // route('GET', '/path') / addRoute("POST", "/path")
  const fnRegex =
    /\b(?:route|addRoute|registerRoute|handleRoute)\s*\(\s*["'](GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD)["']\s*,\s*["'`](\/[^"'`]*)["'`]/gi;
  while ((m = fnRegex.exec(content)) !== null)
    push(m[1].toUpperCase(), m[2], "high", "route-function");

  // comparações de pathname/urlPath com método por perto
  const cmpRegex =
    /\b(?:pathname|urlPath|path|url)\s*===?\s*["'`](\/[^"'`]*)["'`]/g;
  while ((m = cmpRegex.exec(content)) !== null) {
    const window = content.slice(Math.max(0, m.index - 200), m.index + 400);
    const methodMatch = window.match(
      /method\s*===?\s*["'](GET|POST|PUT|DELETE|PATCH)["']/i,
    );
    push(
      methodMatch ? methodMatch[1].toUpperCase() : "GET",
      m[1],
      methodMatch ? "high" : "medium",
      "pathname-comparison",
    );
  }

  // tabelas/dicionários: "/api/...": handler ou { method: "POST", path: "/..." }
  const dictRegex = /["'`](\/api\/[^"'`]*)["'`]\s*:/g;
  while ((m = dictRegex.exec(content)) !== null)
    push("GET", m[1], "medium", "route-table");
  const objRegex =
    /method\s*:\s*["'](GET|POST|PUT|DELETE|PATCH)["']\s*,\s*path\s*:\s*["'`](\/[^"'`]*)["'`]/gi;
  while ((m = objRegex.exec(content)) !== null)
    push(m[1].toUpperCase(), m[2], "high", "route-object");

  return routes;
}

export function isRouteCandidateFile(p: string): boolean {
  const lower = p.toLowerCase();
  return (
    /(^|\/)routes?[-_.][^/]+\.(mjs|js|ts)$/.test(lower) ||
    /(^|\/)server\/[^/]+\.(mjs|js|ts)$/.test(lower) ||
    /(^|\/)routes?\.(mjs|js|ts)$/.test(lower)
  );
}

/** Contexto do achado de segredo, sem rebaixar severidade. */
export function classifySecretContext(
  filePath: string,
): "seed-or-demo" | "fixture" | "production-path" {
  const lower = filePath.toLowerCase();
  if (
    /(^|\/)(seed|seeds|demo|demos|example|examples|sample|samples)([-_./]|$)/.test(
      lower,
    ) ||
    /seed|demo-day/.test(lower)
  )
    return "seed-or-demo";
  if (/(^|\/)(fixtures?|__fixtures__|mocks?|__mocks__)([-_./]|$)/.test(lower))
    return "fixture";
  return "production-path";
}

/** Há estrutura de camadas reconhecível nos caminhos? */
export function architectureRecognition(paths: string[]): {
  recognized: boolean;
  markers: string[];
} {
  const markers = new Set<string>();
  const vocab = [
    "domain",
    "core",
    "application",
    "infrastructure",
    "infra",
    "presentation",
    "ui",
    "features",
    "layers",
    "hexagonal",
    "ports",
    "adapters",
    "usecases",
    "use-cases",
    "entities",
  ];
  for (const p of paths) {
    const segments = p.toLowerCase().split("/");
    for (const v of vocab) if (segments.includes(v)) markers.add(v);
  }
  return { recognized: markers.size >= 2, markers: Array.from(markers) };
}
