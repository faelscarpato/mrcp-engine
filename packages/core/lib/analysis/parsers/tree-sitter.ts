import type { ExtractedFunction } from "./functions.js";
import {
  TreeSitterNode,
  LANGUAGE_WASM_MAP,
  EXTENSION_TO_LANGUAGE_MAP,
  initTreeSitter,
  getParser,
  loadLanguage,
} from "./tree-sitter-loader.js";
import {
  CallExpression,
  extractCallsWithTreeSitter,
} from "./tree-sitter-calls.js";
import {
  TreeSitterImportResult,
  extractImportsWithTreeSitter,
} from "./tree-sitter-imports.js";
import {
  computeFunctionMicroMetricsFromAst,
  computeFunctionMicroMetricsFromSource,
  extractParameterListFromAst,
  DEFAULT_FUNCTION_NODE_TYPES,
} from "../function-micro-metrics.js";
import { parseSuppression } from "../suppression-parser.js";

// Re-export everything for seamless backward compatibility
export * from "./tree-sitter-loader.js";
export * from "./tree-sitter-calls.js";
export * from "./tree-sitter-imports.js";

export interface TreeSitterParseResult {
  functions: ExtractedFunction[];
  /** Gramática gerou nós ERROR: parte do arquivo pode ter ficado fora. */
  hasParseError?: boolean;
}

function createSapFallbackFunctions(
  path: string,
  content: string,
  language: string,
): ExtractedFunction[] {
  const functions: ExtractedFunction[] = [];

  const add = (name: string, index: number) => {
    const line = content.slice(0, index).split(/\r?\n/).length;
    const suppression = parseSuppression(content, line);
    functions.push({
      name,
      path,
      language,
      line,
      startLine: line,
      endLine: line,
      complexity: 1,
      lines: 1,
      ...(suppression
        ? {
            forgivenMetrics: suppression.forgivenMetrics,
            ...(suppression.reason
              ? { forgivenReason: suppression.reason }
              : {}),
          }
        : {}),
    });
  };

  const normalized = language.toLowerCase();

  if (normalized === "abap" || normalized === "sap_abap") {
    const pattern = /^\s*METHOD\s+([A-Za-z_][A-Za-z0-9_]*)\s*\./gim;
    for (const match of content.matchAll(pattern)) {
      if (match.index !== undefined) {
        add(match[1], match.index);
      }
    }
    return functions;
  }

  if (normalized === "cds" || normalized === "sap_cds") {
    const patterns = [
      /^\s*DEFINE\s+(?:ROOT\s+)?VIEW(?:\s+ENTITY)?\s+([A-Za-z_][A-Za-z0-9_]*)/gim,
      /^\s*DEFINE\s+(?:ROOT\s+)?VIEW\s+ENTITY\s+([A-Za-z_][A-Za-z0-9_]*)/gim,
    ];

    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) {
        if (match.index !== undefined) {
          add(match[1], match.index);
        }
      }
    }

    return functions;
  }

  return functions;
}

export function isTreeSitterAvailable(langOrExt: string): boolean {
  if (!langOrExt) return false;
  const key = langOrExt.toLowerCase();
  const lang = EXTENSION_TO_LANGUAGE_MAP[key] || key;
  return Boolean(LANGUAGE_WASM_MAP[lang] || FUNCTION_NODE_TYPES[lang]);
}

const FUNCTION_NODE_TYPES: Record<string, string[]> = {
  javascript: [
    "function_declaration",
    "method_definition",
    "arrow_function",
    "function_expression",
    "generator_function_declaration",
  ],
  typescript: [
    "function_declaration",
    "method_definition",
    "arrow_function",
    "function_expression",
    "generator_function_declaration",
  ],
  tsx: [
    "function_declaration",
    "method_definition",
    "arrow_function",
    "function_expression",
    "generator_function_declaration",
  ],
  python: ["function_definition", "async_function_definition"],
  go: ["function_declaration", "method_declaration"],
  rust: ["function_item", "method_item"],
  java: ["method_declaration", "constructor_declaration"],
  cpp: ["function_definition", "function_declaration", "method_definition"],
  c: ["function_definition", "function_declaration"],
  php: ["function_definition", "method_declaration"],
  ruby: ["method", "def", "defs", "defp"],
  cobol: ["paragraph", "section"],
  pascal: [
    "function_declaration",
    "procedure_declaration",
    "subprogram_header",
    "type_declaration",
    "unit_declaration",
    "program_declaration",
  ],
  cds: ["view_entity_definition", "view_definition"],
  sap_cds: ["view_entity_definition", "view_definition"],
  abap: ["method_implementation", "method_definition_item", "report_statement"],
  sap_abap: [
    "method_implementation",
    "method_definition_item",
    "report_statement",
  ],
  plsql: [
    "package_definition",
    "package_body_definition",
    "procedure_definition",
    "function_definition",
    "trigger_definition",
    "anonymous_block",
  ],
  oracle_plsql: [
    "package_definition",
    "package_body_definition",
    "procedure_definition",
    "function_definition",
    "trigger_definition",
    "anonymous_block",
  ],
  rpgle: ["procedure_definition", "subroutine_definition"],
  pine: ["function_declaration", "user_defined_function"],
  jcl: ["job_statement", "exec_statement", "proc_statement"],
  powerquery: ["function_expression", "section_member"],
  powerquery_m: ["function_expression", "section_member"],
  dax: ["measure_definition", "evaluate_statement"],
  tsql: [
    "create_procedure_statement",
    "create_function_statement",
    "create_trigger_statement",
  ],
  structured_text: [
    "function_declaration",
    "function_block_declaration",
    "program_declaration",
  ],
  iec61131: [
    "function_declaration",
    "function_block_declaration",
    "program_declaration",
  ],
  mql5: ["function_definition", "method_definition"],
  openedge_abl: [
    "procedure_definition",
    "function_definition",
    "method_definition",
  ],
  abl: ["procedure_definition", "function_definition", "method_definition"],
  // Novas linguagens integradas
  c_sharp: [
    "method_declaration",
    "constructor_declaration",
    "class_declaration",
    "record_declaration",
    "struct_declaration",
    "interface_declaration",
    "property_declaration",
  ],
  cs: [
    "method_declaration",
    "constructor_declaration",
    "class_declaration",
    "record_declaration",
    "struct_declaration",
    "interface_declaration",
    "property_declaration",
  ],
  swift: [
    "function_declaration",
    "initializer_declaration",
    "class_declaration",
    "struct_declaration",
    "actor_declaration",
    "protocol_declaration",
    "enum_declaration",
    "extension_declaration",
  ],
  kotlin: [
    "function_declaration",
    "class_declaration",
    "object_declaration",
    "companion_object",
    "property_declaration",
  ],
  actionscript: [
    "method_definition",
    "class_definition",
    "interface_definition",
    "mxml_element",
    "package_definition",
  ],
  applescript: ["handler_definition", "script_object_definition"],
  ahk: [
    "function_definition",
    "hotkey_definition",
    "hotstring_definition",
    "class_definition",
    "method_definition",
    "property_definition",
  ],
  autoit: ["function_definition"],
  bicep: [
    "resource_declaration",
    "module_declaration",
    "parameter_declaration",
    "variable_declaration",
    "output_declaration",
    "type_declaration",
  ],
  pipeline: [
    "jenkins_stage_block",
    "jenkins_axis_block",
    "jenkins_parameter_declaration",
    "jenkins_env_assignment",
  ],
  cfml: [
    "script_function",
    "tag_function",
    "script_component",
    "tag_component",
    "cfquery_tag",
  ],
  verse: [
    "function_definition",
    "class_definition",
    "interface_definition",
    "module_definition",
  ],
  q: ["assignment_statement", "lambda", "table_literal"],
  modelica: ["class_definition", "component_declaration"],
  objectscript: [
    "class_definition",
    "method_definition",
    "trigger_definition",
    "query_definition",
    "label_definition",
  ],
  natural: ["subroutine_definition", "function_definition", "view_definition"],
  openscad: ["module_definition", "function_definition"],
  pawn: ["function_definition", "native_declaration", "forward_declaration"],
  apex: [
    "method_declaration",
    "constructor_declaration",
    "interface_method",
    "trigger_declaration",
    "class_declaration",
    "interface_declaration",
  ],
  sas: ["macro_definition", "data_step", "proc_step", "proc_sql_step"],
  scl: [
    "function_block_definition",
    "function_definition",
    "organization_block_definition",
    "data_block_definition",
    "type_definition",
  ],
  vba: [
    "sub_definition",
    "function_definition",
    "property_definition",
    "declare_statement",
    "type_definition",
    "enum_definition",
  ],
  vhdl: [
    "entity_declaration",
    "architecture_body",
    "process_statement",
    "subprogram_body",
    "package_declaration",
  ],
  web3: [
    "vyper_function_definition",
    "move_function_definition",
    "move_module_definition",
    "move_struct_definition",
    "vyper_struct_definition",
    "vyper_event_definition",
  ],
  vyper: [
    "vyper_function_definition",
    "vyper_struct_definition",
    "vyper_event_definition",
  ],
  move: [
    "move_function_definition",
    "move_module_definition",
    "move_struct_definition",
  ],
};

function getField(
  node: TreeSitterNode,
  fieldName: string,
): TreeSitterNode | null {
  // A API real do web-tree-sitter é childForFieldName; `field` era uma
  // suposição da interface local e fazia nome de arrow sair "anonymous".
  const anyNode = node as TreeSitterNode & {
    childForFieldName?: (name: string) => TreeSitterNode | null;
  };
  try {
    if (typeof anyNode.childForFieldName === "function") {
      return anyNode.childForFieldName(fieldName);
    }
    if (typeof node.field === "function") {
      return node.field(fieldName);
    }
  } catch {
    return null;
  }
  return null;
}

function extractFunctionName(
  node: TreeSitterNode,
  parent?: TreeSitterNode,
): string {
  const directFields = [
    "name",
    "label",
    "view_name",
    "output_datasets",
    "trigger",
    "routine",
    "subroutine",
    "subprogram",
    "program",
    "step_name",
    "instantiated_unit",
  ];
  for (const f of directFields) {
    const val = getField(node, f);
    if (val && val.text) return val.text;
  }

  const headerField = getField(node, "header");
  if (headerField) {
    const headerName = getField(headerField, "name");
    if (headerName && headerName.text) return headerName.text;
    for (const c of headerField.namedChildren ?? []) {
      if (c.type === "identifier" || c.type === "name") return c.text;
    }
  }

  if (
    node.type === "arrow_function" ||
    node.type === "function_expression" ||
    node.type === "generator_function" ||
    node.type === "lambda"
  ) {
    if (parent) {
      // const beta = () => {} / let beta = function() {}
      if (parent.type === "variable_declarator") {
        const parentName = getField(parent, "name");
        if (parentName?.text) return parentName.text;
      }
      // { beta: () => {} } (objeto) e campo de classe
      if (
        parent.type === "pair" ||
        parent.type === "public_field_definition" ||
        parent.type === "field_definition" ||
        parent.type === "property_definition"
      ) {
        const key = getField(parent, "key") ?? getField(parent, "name");
        if (key?.text) return key.text.replace(/^["']|["']$/g, "");
      }
      // beta = () => {} / exports.beta = () => {}
      if (
        parent.type === "assignment_expression" ||
        parent.type === "assignment"
      ) {
        const left = getField(parent, "left");
        if (left?.text) {
          const property = getField(left, "property");
          return (property?.text ?? left.text).split(".").pop() ?? left.text;
        }
      }
    }
  }

  for (const child of node.namedChildren ?? []) {
    if (
      child.type === "identifier" ||
      child.type === "name" ||
      child.type === "word" ||
      child.type === "symbol" ||
      child.type === "property_identifier" ||
      child.type === "function_declarator" ||
      child.type === "type_identifier"
    ) {
      if (child.type === "function_declarator") {
        return extractFunctionName(child);
      }
      return child.text;
    }
  }

  return "anonymous";
}

const CLASS_NODE_TYPES = new Set([
  "class_declaration",
  "class_definition",
  "class",
  "struct_declaration",
  "record_declaration",
  "interface_declaration",
  "impl_item",
  "trait_item",
]);

const METHOD_NODE_TYPES = new Set([
  "method_definition",
  "method_declaration",
  "constructor_declaration",
  "method_item",
]);

function classNameOf(node: TreeSitterNode): string | undefined {
  const name = getField(node, "name") ?? getField(node, "type");
  if (name?.text) return name.text.replace(/^[*&]+/, "").trim() || undefined;
  for (const child of node.namedChildren ?? []) {
    if (child.type === "identifier" || child.type === "type_identifier") {
      return child.text;
    }
  }
  return undefined;
}

function hasErrorDescendant(node: TreeSitterNode): boolean {
  if (node.type === "ERROR") return true;
  return (node.namedChildren ?? []).some(hasErrorDescendant);
}

function extractFunctions(
  node: TreeSitterNode,
  content: string,
  functionTypes: string[],
  filePath: string,
  language: string,
  parent?: TreeSitterNode,
  enclosingClass?: string,
  insideError = false,
): ExtractedFunction[] {
  const functions: ExtractedFunction[] = [];
  const currentClass = CLASS_NODE_TYPES.has(node.type)
    ? (classNameOf(node) ?? enclosingClass)
    : enclosingClass;

  // Nó dentro de região ERROR da gramática é artefato de parse (ex.: um
  // `foo()` virando method_definition), não função real do arquivo.
  if (functionTypes.includes(node.type) && !insideError) {
    const name = extractFunctionName(node, parent);
    const line = node.startPosition.row + 1;
    const endLine = node.endPosition.row + 1;
    const parameters = extractParameterListFromAst(
      node as Parameters<typeof extractParameterListFromAst>[0],
    );
    // Gramática com ERROR no corpo (ex.: `for` clássico em TS neste WASM)
    // subcontaria decisões na AST; o fallback léxico sobre o trecho é
    // mais fiel nesses casos.
    const metrics = hasErrorDescendant(node)
      ? computeFunctionMicroMetricsFromSource(
          content.slice(node.startIndex, node.endIndex),
          { language, parameters },
        )
      : computeFunctionMicroMetricsFromAst(
          node as Parameters<typeof computeFunctionMicroMetricsFromAst>[0],
          content,
          {
            language,
            parameters,
            functionNodeTypes: new Set([
              ...DEFAULT_FUNCTION_NODE_TYPES,
              ...functionTypes,
            ]),
          },
        );
    const suppression = parseSuppression(content, line);
    const isMethod =
      METHOD_NODE_TYPES.has(node.type) ||
      (enclosingClass !== undefined &&
        (node.type === "function_definition" ||
          node.type === "async_function_definition"));

    functions.push({
      name,
      path: filePath,
      language,
      line,
      startLine: line,
      endLine,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
      complexity: metrics.cyclomaticComplexity,
      lines: endLine - line + 1,
      parameters,
      isMethod,
      className: isMethod ? enclosingClass : undefined,
      nloc: metrics.nloc,
      tokenCount: metrics.tokenCount,
      parameterCount: metrics.parameterCount,
      maxNestingDepth: metrics.maxNestingDepth,
      cognitiveComplexity: metrics.cognitiveComplexity,
      ...(suppression
        ? {
            forgivenMetrics: suppression.forgivenMetrics,
            ...(suppression.reason
              ? { forgivenReason: suppression.reason }
              : {}),
          }
        : {}),
    });
  }

  for (const child of node.namedChildren ?? []) {
    functions.push(
      ...extractFunctions(
        child,
        content,
        functionTypes,
        filePath,
        language,
        node,
        currentClass,
        insideError || node.type === "ERROR",
      ),
    );
  }

  return functions;
}

export async function extractFunctionsWithTreeSitter(
  path: string,
  content: string,
  language: string,
): Promise<TreeSitterParseResult> {
  const ext = path.split(".").pop()?.toLowerCase() ?? language.toLowerCase();
  const treeSitterLang =
    EXTENSION_TO_LANGUAGE_MAP[ext] || language.toLowerCase();
  const functionTypes = FUNCTION_NODE_TYPES[treeSitterLang];

  const fallback = () =>
    createSapFallbackFunctions(path, content, treeSitterLang);

  if (!functionTypes || functionTypes.length === 0) {
    return { functions: fallback() };
  }

  await initTreeSitter();
  const parser = getParser();
  if (!parser) {
    return { functions: fallback() };
  }

  const loadedLanguage = await loadLanguage(treeSitterLang);
  if (!loadedLanguage) {
    return { functions: fallback() };
  }

  try {
    parser.setLanguage(loadedLanguage);
    const tree = parser.parse(content);
    if (!tree) {
      return { functions: fallback() };
    }

    const functions = extractFunctions(
      tree.rootNode,
      content,
      functionTypes,
      path,
      treeSitterLang,
    );

    return {
      functions: functions.length > 0 ? functions : fallback(),
      hasParseError: hasErrorDescendant(tree.rootNode),
    };
  } catch (error) {
    console.error(`Failed to parse ${path} with Tree-sitter:`, error);
    return { functions: fallback() };
  }
}
