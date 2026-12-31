import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types";
import { saveEndpointOutput } from "../packages/core/lib/cache.js";
import { getEngineVersion } from "../packages/core/lib/analysis/engine-version.js";
import { trackEngineUsage } from "../src/services/analytics.js";

/**
 * MRCP-Engine — Endpoint MCP via Streamable HTTP (Stateless)
 *
 * Compatível com Vercel Serverless. Cada request cria um contexto MCP efêmero,
 * processa a chamada e responde. Sem SSE, sem conexão persistente.
 *
 * Uso: POST https://mrcp-engine.vercel.app/api/mcp
 *      GET  https://mrcp-engine.vercel.app/api/mcp  → Discovery/Health
 */

// ─── Tool Definitions ───────────────────────────
import { TOOLS } from "./mcp-tools.js";
import { executeTool } from "./mcp-executor.js";

const SERVER_INSTRUCTIONS =
  "MRCP Engine is a deterministic code-intelligence server for AI agents. It analyzes repositories (AST graph, security audit, code health, test gaps, env validation, dead code, API and SQL contracts, document intelligence) and returns structured research documents, optionally sliced into an MRCP Pack digest with consultable sections. It also provides sovereign web search over independent indexes with deterministic ranking and clean-text extraction. Heavy tools accept outputFormat digest|full|section; absent/full returns the complete document. Metrics declare their basis, unit and method in the result itself.";

/** Versões do protocolo MCP aceitas na negociação (2.11.0). */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export function negotiateProtocolVersion(requested: unknown): string {
  return typeof requested === "string" &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
    ? requested
    : SUPPORTED_PROTOCOL_VERSIONS[0];
}

export default async function handler(req: any, res: any) {
  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  trackEngineUsage(null, "mrcp_engine_request", {
    method: req.method,
    endpoint: "/api/mcp",
  });

  // GET → Discovery endpoint (retorna info do servidor e tools disponíveis)
  if (req.method === "GET") {
    return res.status(200).json({
      name: "mrcp-engine",
      version: getEngineVersion(),
      description:
        "Machine-Readable Context Protocol Engine — Structural intelligence for AI agents",
      protocol: "MCP/Streamable-HTTP",
      tools: TOOLS,
      endpoints: {
        analyze: "GET /api/analyze?repo=<url>",
        skills: "GET /api/skills?repo=<url>",
        docs: "GET /api/document-analyzer?repo=<url>",
        mcp: "POST /api/mcp (JSON-RPC 2.0)",
      },
      instructions: SERVER_INSTRUCTIONS,
    });
  }

  // POST → JSON-RPC 2.0 (MCP protocol)
  if (req.method === "POST") {
    try {
      const body = req.body;
      const { jsonrpc, method, id, params } = body;

      if (jsonrpc !== "2.0") {
        return res.status(400).json({
          jsonrpc: "2.0",
          id: id || null,
          error: {
            code: -32600,
            message: "Invalid Request: jsonrpc must be '2.0'",
          },
        });
      }

      // tools/list
      if (method === "tools/list") {
        return res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: { tools: TOOLS },
        });
      }

      // tools/call
      if (method === "tools/call") {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};

        if (!toolName) {
          return res.status(400).json({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: "Invalid params: 'name' is required",
            },
          });
        }

        const result = await executeTool(toolName, toolArgs);

        // outputSchema declarado (2.11.0): quando o texto é um objeto JSON,
        // ele também vai como structuredContent, sem remover o content.
        try {
          const text = result?.content?.[0]?.text;
          if (typeof text === "string" && !result?.isError) {
            const parsed = JSON.parse(text);
            if (
              parsed &&
              typeof parsed === "object" &&
              !Array.isArray(parsed)
            ) {
              result.structuredContent = parsed;
            }
          }
        } catch {
          // Texto não-JSON (ex.: prompt do clone): só content, como antes.
        }

        return res.status(200).json({
          jsonrpc: "2.0",
          id,
          result,
        });
      }

      // initialize (handshake)
      if (method === "initialize") {
        return res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: negotiateProtocolVersion(params?.protocolVersion),
            capabilities: { tools: {} },
            serverInfo: {
              name: "mrcp-engine",
              version: getEngineVersion(),
            },
            instructions: SERVER_INSTRUCTIONS,
          },
        });
      }

      // notifications/initialized: notificação não tem resposta JSON-RPC;
      // o transporte Streamable HTTP responde 202 Accepted sem corpo.
      if (method === "notifications/initialized") {
        return res.status(202).end();
      }

      // Unknown method
      return res.status(200).json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    } catch (err: any) {
      return res.status(500).json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: `Internal error: ${err.message}` },
      });
    }
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
