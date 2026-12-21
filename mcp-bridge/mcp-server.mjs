#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// Instancia o Servidor MCP
const server = new Server(
  { name: "mrcp-engine-bridge", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

// 1. Diz à IA quais ferramentas existem
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "analyze_repository",
        description:
          "Fetches the structural AST graph of a repository to avoid AI Tax.",
        inputSchema: {
          type: "object",
          properties: {
            repo: {
              type: "string",
              description:
                "URL of the repository to analyze (e.g., https://github.com/user/project)",
            },
          },
          required: ["repo"],
        },
      },
      {
        name: "mrcp_duplicate_code_detector",
        description:
          "[Category: Predictive & Security Engineering] Detects duplicated code blocks (Type-1/Type-2 clones) across the repository using normalized token sequences and rolling hashes. Returns duplication percentage, clone groups with file/line occurrences ranked by impact, and extraction suggestions. Runs on demand; it is not part of the basic analyze_repository graph.",
        inputSchema: {
          type: "object",
          properties: {
            repo: {
              type: "string",
              description: "Full URL or path of the repository",
            },
            minTokens: {
              type: "integer",
              default: 70,
              description:
                "Optional minimum normalized-token window for a clone block (default: 70)",
            },
            minLines: {
              type: "integer",
              default: 6,
              description:
                "Optional minimum line span for a clone block (default: 6)",
            },
            maxClones: {
              type: "integer",
              description: "Optional maximum number of clone groups to return",
            },
          },
          required: ["repo"],
        },
      },
    ],
  };
});

// 2. Executa a chamada para a sua API na Vercel quando a IA pedir
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === "analyze_repository") {
    const repoUrl = request.params.arguments.repo;
    const apiUrl = `https://mrcp-engine.vercel.app/api/analyze?repo=${encodeURIComponent(repoUrl)}`;

    try {
      const response = await fetch(apiUrl);
      const data = await response.json();

      return {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching structural data: ${error.message}`,
          },
        ],
        isError: true,
      };
    }
  }
  if (request.params.name === "mrcp_duplicate_code_detector") {
    const args = request.params.arguments || {};
    if (!args.repo) {
      return {
        content: [
          { type: "text", text: "Error: 'repo' parameter is required." },
        ],
        isError: true,
      };
    }
    try {
      const response = await fetch(
        "https://mrcp-engine.vercel.app/api/duplicate-code",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repo: args.repo,
            minTokens: args.minTokens,
            minLines: args.minLines,
            maxClones: args.maxClones,
          }),
        },
      );
      const data = await response.json();
      if (!response.ok || data.status === "error") {
        return {
          content: [
            {
              type: "text",
              text: `Error detecting duplicate code (${response.status}): ${data.message || data.error_code || "unknown error"}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error detecting duplicate code: ${error.message}`,
          },
        ],
        isError: true,
      };
    }
  }
  throw new Error("Tool not found");
});

// Inicia a comunicação via terminal (STDIO)
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("MRCP-Engine MCP Bridge running on stdio");
