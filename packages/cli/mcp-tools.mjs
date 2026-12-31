export const MCP_TOOLS = [
  {
    name: "analyze_repository",
    description:
      "Analyzes the structural AST graph of a GitHub repository. Returns nodes, edges, metrics, hotspots, and architecture insights. Use this to understand a codebase without reading raw files.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description:
            "Full URL of the GitHub repository (e.g., https://github.com/user/project) or a local path.",
        },
        raw: {
          type: "boolean",
          description:
            "When true, returns the compact JSON analysis instead of the AI-formatted summary. Use for programmatic consumers.",
          default: false,
        },
        outputFormat: {
          type: "string",
          enum: ["digest", "full", "section"],
          description:
            "MRCP Pack delivery: 'digest' returns only the pack manifest (<8 KB: executive, top findings, section index with hashes), 'section' returns only the sections listed in 'sections', absent/'full' returns the complete document as before.",
        },
        sections: {
          type: "array",
          items: { type: "string" },
          description:
            "Section ids to return when outputFormat is 'section' (ids come from the digest manifest).",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "get_repository_skills_contract",
    description:
      "Returns actionable skill contracts for hotspot files. Each contract includes language-specific directives for refactoring critical modules.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_run_full_repository_suite",
    description:
      "Runs all 14 repository intelligence tools in a single automated pipeline (AST Graph, Skills Contracts, Code Health, Security Audit, Architecture Drift, Test Gaps, Dead Code, Env Validator, API Contracts, Monorepo Topology, Docstrings, SQL Schema, Document Intelligence, Duplicate Code).",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository or local directory",
        },
        taskContext: {
          type: "string",
          description: "Optional context or task description",
        },
        outputFormat: {
          type: "string",
          enum: ["digest", "full", "section"],
          description:
            "MRCP Pack delivery: 'digest' returns only the pack manifest (<8 KB: executive, top findings, section index with hashes), 'section' returns only the sections listed in 'sections', absent/'full' returns the complete document as before.",
        },
        sections: {
          type: "array",
          items: { type: "string" },
          description:
            "Section ids to return when outputFormat is 'section' (ids come from the digest manifest).",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_impact_analysis",
    description:
      "Calculates the AST Blast Radius of code changes before committing.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
        modifiedFiles: {
          type: "array",
          items: { type: "string" },
          description: "List of modified file paths",
        },
      },
      required: ["repo", "modifiedFiles"],
    },
  },
  {
    name: "mrcp_security_compliance_audit",
    description:
      "Performs static AST security audit (OWASP, hardcoded secrets, unsafe execution).",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_architectural_drift_detector",
    description:
      "Detects architectural drift, circular dependencies, and cross-layer violations.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_auto_test_coverage_gap_finder",
    description:
      "Maps high-complexity function nodes against tests to identify uncovered gaps and generate stubs.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_context_pruning_pack",
    description:
      "Slices a minimal, hyper-focused AST context prompt pack for a specific task.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
        taskDescription: {
          type: "string",
          description: "Description of the task",
        },
        outputFormat: {
          type: "string",
          enum: ["digest", "full", "section"],
          description:
            "MRCP Pack delivery: 'digest' returns only the pack manifest (<8 KB: executive, top findings, section index with hashes), 'section' returns only the sections listed in 'sections', absent/'full' returns the complete document as before.",
        },
        sections: {
          type: "array",
          items: { type: "string" },
          description:
            "Section ids to return when outputFormat is 'section' (ids come from the digest manifest).",
        },
      },
      required: ["repo", "taskDescription"],
    },
  },
  {
    name: "mrcp_ast_refactor_applier",
    description:
      "Applies deterministic AST refactoring in batch without LLM token cost.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string" },
        targetSymbol: { type: "string" },
        newSymbolName: { type: "string" },
      },
      required: ["action", "targetSymbol"],
    },
  },
  {
    name: "mrcp_type_signature_extractor",
    description:
      "Extracts only TypeScript .d.ts interfaces and type signatures from files.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_git_diff_semantic_summarizer",
    description:
      "Strips formatting noise from git diffs and summarizes changes by business domain.",
    inputSchema: {
      type: "object",
      properties: { diffContent: { type: "string" } },
      required: ["diffContent"],
    },
  },
  {
    name: "mrcp_dependency_compatibility_resolver",
    description:
      "Resolves SemVer package version compatibility and peer dependency mismatches.",
    inputSchema: {
      type: "object",
      properties: { packageName: { type: "string" } },
      required: ["packageName"],
    },
  },
  {
    name: "mrcp_dead_code_pruner",
    description:
      "Performs AST tree-shaking reachability analysis to identify unreferenced exports.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_sql_schema_orm_contract_generator",
    description:
      "Parses SQL DDL or ORM schemas to expose typed DB tables and queries.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
    },
  },
  {
    name: "mrcp_api_contract_generator",
    description:
      "Extracts API routes and generates OpenAPI 3.0 specs and TypeScript client SDKs.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_code_metrics_health_scorer",
    description:
      "Calculates Maintainability Index (MI 0-100), technical debt score, and top 5 hotspot refactoring priorities.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
        maxCcn: {
          type: "number",
          description:
            "Optional cyclomatic-complexity threshold for function hotspots",
        },
        maxNesting: {
          type: "number",
          description:
            "Optional max nesting-depth threshold for function hotspots",
        },
        maxParams: {
          type: "number",
          description:
            "Optional parameter-count threshold for function hotspots",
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
  {
    name: "mrcp_env_secret_contract_validator",
    description:
      "Scans codebase for environment variables, validates against .env.example, checks leaks, and generates typed Zod schemas.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_monorepo_package_graph_analyzer",
    description:
      "Maps monorepo workspace packages, internal dependencies, topological build order, and affected packages.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_docstring_api_doc_generator",
    description:
      "Generates standardized TSDoc / JSDoc / Python docstrings and markdown API reference tables for undocumented public functions.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "Full URL of the GitHub repository",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_document_analyzer",
    description:
      "Parses non-code document repositories (CSV, TSV, TXT, MD, DOCX, XLSX, XLS, PDF, JSON, YAML, XML, LOG). Extracts structured knowledge graph, tabular schemas, data quality metrics, broken links, and LLM context contracts without requiring OCR.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description:
            "Full URL or path of the document repository or local directory",
        },
        filterExtensions: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional array of file extensions to include (e.g. ['csv', 'md', 'docx', 'pdf'])",
        },
        maxFiles: {
          type: "number",
          default: 500,
          description:
            "Maximum number of document files to analyze (default: 500)",
        },
        outputFormat: {
          type: "string",
          enum: ["digest", "full", "section"],
          description:
            "MRCP Pack delivery: 'digest' returns only the pack manifest (<8 KB: executive, top findings, section index with hashes), 'section' returns only the sections listed in 'sections', absent/'full' returns the complete document as before.",
        },
        sections: {
          type: "array",
          items: { type: "string" },
          description:
            "Section ids to return when outputFormat is 'section' (ids come from the digest manifest).",
        },
      },
      required: ["repo"],
    },
  },
  {
    name: "mrcp_clone_page",
    description:
      "[Category: Web & Front-end Intelligence] Clones and reverse-engineers any web page into design tokens, semantic components, layout tree, purpose classification, completion needs, and an ultra-faithful AI prompt for code reconstruction.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Target website URL to clone and analyze",
        },
        html: {
          type: "string",
          description: "Optional raw HTML string instead of URL",
        },
        format: {
          type: "string",
          enum: ["json", "prompt", "full"],
          default: "full",
          description: "Output format: 'full', 'json', or 'prompt'",
        },
        customSkillsRepo: {
          type: "string",
          description: "Optional custom skills repository URL",
        },
        outputFormat: {
          type: "string",
          enum: ["digest", "full", "section"],
          description:
            "MRCP Pack delivery: 'digest' returns only the pack manifest (<8 KB: executive, top findings, section index with hashes), 'section' returns only the sections listed in 'sections', absent/'full' returns the complete document as before.",
        },
        sections: {
          type: "array",
          items: { type: "string" },
          description:
            "Section ids to return when outputFormat is 'section' (ids come from the digest manifest).",
        },
      },
    },
  },
];
