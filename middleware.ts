// Inclusão aditiva v2.8.0: restaura o bloqueio de navegador.
// O MRCP é ferramenta para agentes de IA (API/MCP) e para humano via
// extensões/CLI — não é site. Navegador (Accept: text/html) cai na página
// da "maçonaria das IAs"; chamadas de agente (JSON/MCP) passam intactas.
// Páginas legais e o OpenAPI continuam públicas para revisão de marketplace.

export const config = {
  matcher: [
    "/((?!api/|privacy|terms|openapi\\.json|assets/|favicon|tree-sitter/|wasm/|knowledge/).*)",
  ],
};

const JOKE_PAGE = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>404 — MRCP Engine</title></head>
<body style="font-family:monospace;background:#101417;color:#9FEF00;display:grid;place-items:center;min-height:100vh;margin:0">
<main style="text-align:center;padding:2rem">
<h1>404</h1>
<p>Você achou a maçonaria das IAs.</p>
<p>Este endereço não é para humanos: aqui só entram agentes, via API e MCP.</p>
<p>Humano usa o MRCP pelo VS Code, pelo Chrome e pela CLI.</p>
</main>
</body>
</html>`;

export default function middleware(request: Request): Response | undefined {
  const accept = request.headers.get("accept") ?? "";
  const secFetchDest = request.headers.get("sec-fetch-dest") ?? "";
  const isBrowserNavigation =
    secFetchDest === "document" || accept.includes("text/html");
  if (!isBrowserNavigation) return undefined;
  return new Response(JOKE_PAGE, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}
