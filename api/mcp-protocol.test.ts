import { describe, expect, it } from "vitest";
import {
  negotiateProtocolVersion,
  SUPPORTED_PROTOCOL_VERSIONS,
} from "./mcp.js";
import { TOOLS } from "./mcp-tools.js";

describe("TODO 4 — negociação de protocolo MCP", () => {
  it("aceita versões correntes oferecidas pelo cliente", () => {
    expect(negotiateProtocolVersion("2025-06-18")).toBe("2025-06-18");
    expect(negotiateProtocolVersion("2025-03-26")).toBe("2025-03-26");
    expect(negotiateProtocolVersion("2024-11-05")).toBe("2024-11-05");
  });

  it("versão desconhecida cai para a mais recente suportada, declarada", () => {
    expect(negotiateProtocolVersion("1999-01-01")).toBe(
      SUPPORTED_PROTOCOL_VERSIONS[0],
    );
    expect(negotiateProtocolVersion(undefined)).toBe(
      SUPPORTED_PROTOCOL_VERSIONS[0],
    );
  });
});

describe("TODO 8 — annotations e outputSchema nas 28 ferramentas", () => {
  it("todas têm annotations e outputSchema", () => {
    expect(TOOLS.length).toBe(28);
    for (const tool of TOOLS as Array<Record<string, any>>) {
      expect(tool.annotations, tool.name).toBeDefined();
      expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations.destructiveHint).toBe("boolean");
      expect(typeof tool.annotations.idempotentHint).toBe("boolean");
      expect(typeof tool.annotations.openWorldHint).toBe("boolean");
      expect(tool.outputSchema?.type).toBe("object");
    }
  });

  it("refactor e pruner são destrutivos; busca web é read-only openWorld", () => {
    const byName = Object.fromEntries(
      (TOOLS as Array<Record<string, any>>).map((t) => [t.name, t]),
    );
    expect(byName.mrcp_ast_refactor_applier.annotations.destructiveHint).toBe(
      true,
    );
    expect(byName.mrcp_dead_code_pruner.annotations.destructiveHint).toBe(true);
    expect(byName.mrcp_triage_parse_resume.annotations.readOnlyHint).toBe(
      false,
    );
    expect(byName.mrcp_web_smart_search.annotations.readOnlyHint).toBe(true);
    expect(byName.mrcp_web_smart_search.annotations.openWorldHint).toBe(true);
  });
});
