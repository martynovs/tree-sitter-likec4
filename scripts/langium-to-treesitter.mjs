#!/usr/bin/env node
// Translate LikeC4's Langium grammar (`like-c4.langium`) into a tree-sitter `grammar.js`.
// Usage: node scripts/langium-to-treesitter.mjs <path-to-like-c4.langium> <out-grammar.js>

import fs from "node:fs";

const [inputPath, outputPath] = process.argv.slice(2);
if (!inputPath || !outputPath) {
  console.error("Usage: langium-to-treesitter.mjs <like-c4.langium> <grammar.js>");
  process.exit(1);
}

const src = fs.readFileSync(inputPath, "utf8");

// ── Lexer for Langium grammar files ─────────────────────────────────────────

function tokenize(input) {
  const tokens = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];
    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // Line comment
    if (ch === "/" && input[i + 1] === "/") {
      while (i < n && input[i] !== "\n") i++;
      continue;
    }
    // Block comment
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < n && !(input[i] === "*" && input[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // Regex literal /.../
    if (ch === "/") {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        if (input[j] === "\\") {
          j += 2;
          continue;
        }
        if (input[j] === "[") inClass = true;
        else if (input[j] === "]") inClass = false;
        else if (input[j] === "/" && !inClass) break;
        j++;
      }
      tokens.push({ type: "REGEX", value: input.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    // String literal '...' or "..."
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let val = "";
      while (j < n && input[j] !== quote) {
        if (input[j] === "\\") {
          const next = input[j + 1];
          if (next === "n") val += "\n";
          else if (next === "r") val += "\r";
          else if (next === "t") val += "\t";
          else val += next;
          j += 2;
        } else {
          val += input[j++];
        }
      }
      tokens.push({ type: "STRING", value: val });
      i = j + 1;
      continue;
    }
    // Two-char punctuation
    const two = input.slice(i, i + 2);
    if (["+=", "?=", "->"].includes(two)) {
      tokens.push({ type: "PUNCT", value: two });
      i += 2;
      continue;
    }
    // Single-char punctuation
    if (":;|()*+?={}[]<>,.!@".includes(ch)) {
      tokens.push({ type: "PUNCT", value: ch });
      i++;
      continue;
    }
    // Identifier / keyword
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < n && /[a-zA-Z0-9_]/.test(input[j])) j++;
      tokens.push({ type: "IDENT", value: input.slice(i, j) });
      i = j;
      continue;
    }
    throw new Error(`Unexpected char ${JSON.stringify(ch)} at offset ${i}`);
  }
  return tokens;
}

// ── Recursive-descent parser for Langium ────────────────────────────────────

function parseLangium(tokens) {
  let pos = 0;
  const peek = (k = 0) => tokens[pos + k];
  const next = () => tokens[pos++];
  const is = (type, value) => {
    const t = peek();
    return t && t.type === type && (value === undefined || t.value === value);
  };
  const expect = (type, value) => {
    const t = next();
    if (!t || t.type !== type || (value !== undefined && t.value !== value)) {
      throw new Error(`Expected ${type} ${value ?? ""}, got ${JSON.stringify(t)} at token ${pos}`);
    }
    return t;
  };

  const rules = new Map();
  const fragments = new Map();
  const terminals = new Map();
  let entryRule = null;

  while (pos < tokens.length) {
    // grammar Name
    if (is("IDENT", "grammar")) {
      next();
      next();
      continue;
    }
    // interface Name { ... }
    if (is("IDENT", "interface")) {
      next();
      while (!is("PUNCT", "{")) next();
      let depth = 0;
      do {
        if (is("PUNCT", "{")) depth++;
        else if (is("PUNCT", "}")) depth--;
        next();
      } while (depth > 0);
      continue;
    }
    // type Name = ... ;
    if (is("IDENT", "type")) {
      next();
      while (!is("PUNCT", ";")) next();
      next();
      continue;
    }
    // hidden? terminal Name (returns Type)? : ... ;
    if (is("IDENT", "hidden") || is("IDENT", "terminal")) {
      const hidden = is("IDENT", "hidden");
      if (hidden) next();
      expect("IDENT", "terminal");
      const name = expect("IDENT").value;
      if (is("IDENT", "returns")) {
        next();
        next();
      }
      expect("PUNCT", ":");
      const body = [];
      while (!is("PUNCT", ";")) body.push(next());
      next();
      terminals.set(name, { name, hidden, body });
      continue;
    }

    // entry? fragment? RuleName (<params>)? (returns Type)? : expr ;
    let isEntry = false;
    let isFragment = false;
    if (is("IDENT", "entry")) {
      isEntry = true;
      next();
    }
    if (is("IDENT", "fragment")) {
      isFragment = true;
      next();
    }
    const name = expect("IDENT").value;
    const params = [];
    if (is("PUNCT", "<")) {
      next();
      while (!is("PUNCT", ">")) {
        params.push(expect("IDENT").value);
        if (is("PUNCT", ",")) next();
      }
      next();
    }
    let returnsType = null;
    if (is("IDENT", "returns") || is("IDENT", "infers")) {
      next();
      returnsType = expect("IDENT").value;
    }
    expect("PUNCT", ":");
    const expr = parseAlt();
    expect("PUNCT", ";");

    const def = { name, isEntry, isFragment, params, returnsType, expr };
    if (isEntry) entryRule = name;
    if (isFragment) fragments.set(name, def);
    else rules.set(name, def);
  }

  function parseAlt() {
    const branches = [parseSeq()];
    while (is("PUNCT", "|")) {
      next();
      branches.push(parseSeq());
    }
    return branches.length === 1 ? branches[0] : { kind: "alt", branches };
  }

  function parseSeq() {
    const items = [];
    while (pos < tokens.length && !is("PUNCT", "|") && !is("PUNCT", ")") && !is("PUNCT", ";")) {
      items.push(parsePostfix());
    }
    if (items.length === 0) return { kind: "empty" };
    return items.length === 1 ? items[0] : { kind: "seq", items };
  }

  function parsePostfix() {
    let node = parseAtom();
    while (is("PUNCT", "?") || is("PUNCT", "*") || is("PUNCT", "+")) {
      const op = next().value;
      node = { kind: "quant", op, expr: node };
    }
    return node;
  }

  function parseAtom() {
    // Guard <param> or <!param>
    if (is("PUNCT", "<")) {
      next();
      let negated = false;
      if (is("PUNCT", "!")) {
        negated = true;
        next();
      }
      const param = expect("IDENT").value;
      expect("PUNCT", ">");
      return { kind: "guard", param, negated };
    }
    // Action { ... }
    if (is("PUNCT", "{")) {
      next();
      let depth = 1;
      while (depth > 0) {
        if (is("PUNCT", "{")) depth++;
        else if (is("PUNCT", "}")) depth--;
        next();
      }
      return { kind: "empty" };
    }
    // Group (...)
    if (is("PUNCT", "(")) {
      next();
      const expr = parseAlt();
      expect("PUNCT", ")");
      return expr;
    }
    // String literal
    if (is("STRING")) {
      return { kind: "str", value: next().value };
    }
    // Cross-reference [Target:Rule] or [Target]
    if (is("PUNCT", "[")) {
      next();
      const target = expect("IDENT").value;
      let syntax = null;
      if (is("PUNCT", ":")) {
        next();
        syntax = expect("IDENT").value;
      }
      expect("PUNCT", "]");
      return { kind: "xref", target, syntax };
    }
    // Assignment: prop (= | += | ?=) atom   OR   rule call Name(<args>)?
    if (is("IDENT")) {
      const ident = next().value;
      if (is("PUNCT", "=") || is("PUNCT", "+=") || is("PUNCT", "?=")) {
        const op = next().value;
        const rhs = parseAtom();
        return { kind: "assign", field: ident, op, expr: rhs };
      }
      const args = [];
      if (is("PUNCT", "<")) {
        next();
        while (!is("PUNCT", ">")) {
          args.push(expect("IDENT").value);
          if (is("PUNCT", ",")) next();
        }
        next();
      }
      return { kind: "ref", name: ident, args };
    }
    throw new Error(`Unexpected token in atom: ${JSON.stringify(peek())} at ${pos}`);
  }

  return { entryRule, rules, fragments, terminals };
}

// ── Translation to tree-sitter grammar.js ───────────────────────────────────

function toSnake(name) {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

const { entryRule, rules, fragments, terminals } = parseLangium(tokenize(src));

// Map Langium rule name -> tree-sitter rule name
function tsName(name) {
  if (name === entryRule) return "source_file";
  return toSnake(name);
}

// Evaluate guard expressions for parameterized rules (e.g. Relation<true> / Relation<false>)
function resolveGuards(node, env) {
  if (!node) return { kind: "empty" };
  switch (node.kind) {
    case "empty":
    case "str":
    case "xref":
      return node;
    case "ref":
      return node;
    case "assign":
      return { ...node, expr: resolveGuards(node.expr, env) };
    case "quant": {
      const inner = resolveGuards(node.expr, env);
      if (inner.kind === "empty" || inner.kind === "never") return inner;
      return { ...node, expr: inner };
    }
    case "seq": {
      const out = [];
      for (const item of node.items) {
        if (item.kind === "guard") {
          const val = Boolean(env[item.param]);
          const ok = item.negated ? !val : val;
          if (!ok) return { kind: "never" };
          continue;
        }
        const resolved = resolveGuards(item, env);
        if (resolved.kind === "never") return { kind: "never" };
        if (resolved.kind !== "empty") out.push(resolved);
      }
      if (out.length === 0) return { kind: "empty" };
      return out.length === 1 ? out[0] : { kind: "seq", items: out };
    }
    case "alt": {
      const out = [];
      for (const b of node.branches) {
        const resolved = resolveGuards(b, env);
        if (resolved.kind !== "never") out.push(resolved);
      }
      if (out.length === 0) return { kind: "never" };
      return out.length === 1 ? out[0] : { kind: "alt", branches: out };
    }
    default:
      return node;
  }
}

// Inline fragments and track parameterized rule instantiations
const paramInstances = new Map(); // "Relation_true" -> { base, args }

// Declaration rules whose primary identifier field in like-c4.langium is named `kind`, `tag`, or `id`
// instead of `name`; exposing it as `field("name", ...)` lets tessera-cite address the whole declaration.
const NAME_FIELD_ALIASES = new Map([
  ["SpecificationElementKind", "kind"],
  ["SpecificationDeploymentNodeKind", "kind"],
  ["SpecificationRelationshipKind", "kind"],
  ["SpecificationTag", "tag"],
  ["GlobalStyle", "id"],
  ["GlobalStyleGroup", "id"],
]);

function emitExpr(node, inRule) {
  switch (node.kind) {
    case "empty":
      return null;
    case "str":
      return JSON.stringify(node.value);
    case "xref": {
      const target = node.syntax ?? "Id";
      return `$.${tsName(target)}`;
    }
    case "ref": {
      if (fragments.has(node.name)) {
        return emitExpr(fragments.get(node.name).expr, inRule);
      }
      if (node.args.length > 0) {
        const instName = `${node.name}_${node.args.join("_")}`;
        if (!paramInstances.has(instName)) {
          paramInstances.set(instName, { base: node.name, args: node.args });
        }
        return `$.${tsName(instName)}`;
      }
      return `$.${tsName(node.name)}`;
    }
    case "assign": {
      const inner = emitExpr(node.expr, inRule);
      if (!inner) return null;
      if (NAME_FIELD_ALIASES.get(inRule) === node.field) {
        return `field("name", ${inner})`;
      }
      // Preserve `name` field for tessera-cite item extraction, plus `key`/`kind` for queries.
      if (node.field === "name" || node.field === "key" || node.field === "kind") {
        // Avoid wrapping bare string literals that are fixed keywords like `name='model'`
        if (node.field === "name" && node.expr.kind === "str") return inner;
        return `field(${JSON.stringify(node.field)}, ${inner})`;
      }
      return inner;
    }
    case "quant": {
      const inner = emitExpr(node.expr, inRule);
      if (!inner) return null;
      if (node.op === "?") return `optional(${inner})`;
      if (node.op === "*") return `repeat(${inner})`;
      if (node.op === "+") return `repeat1(${inner})`;
      throw new Error(`Unknown quant ${node.op}`);
    }
    case "seq": {
      const parts = node.items.map((x) => emitExpr(x, inRule)).filter(Boolean);
      if (parts.length === 0) return null;
      if (parts.length === 1) return parts[0];
      return `seq(${parts.join(", ")})`;
    }
    case "alt": {
      const parts = node.branches.map((x) => emitExpr(x, inRule)).filter(Boolean);
      if (parts.length === 0) return null;
      if (parts.length === 1) return parts[0];
      return `choice(${parts.join(", ")})`;
    }
    default:
      throw new Error(`Unhandled AST node: ${JSON.stringify(node)}`);
  }
}

// Flatten data-type union rules like `Id` and `CustomColorId` into a deduplicated flat choice of
// terminals and keyword literals, avoiding reduce/reduce conflicts when two keyword enums share a word
// (e.g. `source` in both `Participant` and `RankValue`).
function collectFlatChoices(node, seen = new Set(), out = []) {
  if (!node) return out;
  switch (node.kind) {
    case "alt":
      for (const b of node.branches) collectFlatChoices(b, seen, out);
      break;
    case "str": {
      const code = JSON.stringify(node.value);
      if (!seen.has(code)) {
        seen.add(code);
        out.push(code);
      }
      break;
    }
    case "ref": {
      const def = rules.get(node.name);
      if (def && def.params.length === 0) {
        collectFlatChoices(def.expr, seen, out);
      } else {
        const code = `$.${tsName(node.name)}`;
        if (!seen.has(code)) {
          seen.add(code);
          out.push(code);
        }
      }
      break;
    }
    default:
      throw new Error(`Unexpected node in flattened choice: ${JSON.stringify(node)}`);
  }
  return out;
}

const FLATTENED_RULES = new Set(["Id", "CustomColorId"]);
// Langium encodes comma-separated lists with optional trailing commas as `X (',' X?)*`.
// In LR(1), `','` followed by an identifier (e.g. `include a, b` inside a dynamic view where
// a `StepStatement` can also start with an identifier) must prefer continuing the list over
// closing it on a trailing comma.
const COMMA_LIST_RULES = new Map([
  ["Expressions", `seq($.expression_v2, repeat(prec(1, seq(",", $.expression_v2))), optional(","))`],
  ["FqnExpressions", `seq($.fqn_expr, repeat(prec(1, seq(",", $.fqn_expr))), optional(","))`],
]);

// Build rule map (expanding parameterized rules on demand)
const emittedRules = new Map();

// Ensure source_file comes first
const orderedRuleNames = [entryRule, ...[...rules.keys()].filter((k) => k !== entryRule)];
for (const name of orderedRuleNames) {
  const def = rules.get(name);
  if (def.params.length > 0) continue; // emitted via paramInstances
  if (FLATTENED_RULES.has(name)) {
    const items = collectFlatChoices(def.expr);
    emittedRules.set(tsName(name), `choice(${items.join(", ")})`);
    continue;
  }
  if (COMMA_LIST_RULES.has(name)) {
    emittedRules.set(tsName(name), COMMA_LIST_RULES.get(name));
    continue;
  }
  const code = emitExpr(def.expr, name);
  if (code) emittedRules.set(tsName(name), code);
}

// Emit parameterized rule instances (fixpoint in case one calls another)
let expanded = true;
while (expanded) {
  expanded = false;
  for (const [instName, { base, args }] of [...paramInstances.entries()]) {
    const outName = tsName(instName);
    if (emittedRules.has(outName)) continue;
    const def = rules.get(base);
    const env = {};
    def.params.forEach((p, idx) => {
      env[p] = args[idx] === "true";
    });
    const resolved = resolveGuards(def.expr, env);
    const code = emitExpr(resolved, instName);
    if (code) {
      emittedRules.set(outName, code);
      expanded = true;
    }
  }
}

// Terminals (mapped from like-c4.langium's terminal section to tree-sitter-compatible tokens)
const terminalDefs = {
  comment: `token(choice(seq("//", /[^\\r\\n]*/), seq("/*", /[^*]*\\*+([^/*][^*]*\\*+)*/, "/")))`,
  boolean: `choice("true", "false")`,
  lib_icon: `/(aws|azure|bootstrap|gcp|md|tech):[-\\w]*/`,
  uri_with_schema: `/\\w+:\\/{2}\\S+/`,
  uri_relative: `/\\.{0,2}\\/[^\\/]\\S+/`,
  uri_alias: `/@[a-zA-Z0-9_-]*\\/[^\\s]+/`,
  dot_underscore: `token.immediate("._")`,
  dot_wildcard: `token.immediate(/\\.\\*{1,2}/)`,
  hash: `"#"`,
  sticky_dot: `token.immediate(".")`,
  dot: `"."`,
  not_equal: `/!=+?/`,
  eq: `/==?/`,
  percent: `/\\d+%/`,
  markdown_string: `token(choice(seq("'''", repeat(choice(/[^']/, /'[^']/, /''[^']/)), "'''"), seq('"""', repeat(choice(/[^"]/, /"[^"]/, /""[^"]/)), '"""')))`,
  string: `token(choice(seq('"', repeat(choice(/[^"\\\\]/, /\\\\./)), '"'), seq("'", repeat(choice(/[^'\\\\]/, /\\\\./)), "'")))`,
  float: `/\\d+\\.\\d+/`,
  number: `/\\d+/`,
  id_terminal: `/([a-zA-Z]|_+[a-zA-Z0-9])[-\\w]*/`,
  hex: `/[a-fA-F0-9]{3}[a-fA-F0-9]*/`,
};

// Verify every non-hidden terminal in like-c4.langium has a mapping
for (const [name, t] of terminals) {
  if (t.hidden) continue;
  if (!terminalDefs[tsName(name)]) {
    throw new Error(`Unmapped terminal in like-c4.langium: ${name} (${tsName(name)})`);
  }
}

// ── Emit grammar.js ─────────────────────────────────────────────────────────

const lines = [
  `// Generated from likec4/likec4 packages/language-server/src/like-c4.langium.`,
  `// Do not edit by hand; run scripts/langium-to-treesitter.mjs instead.`,
  ``,
  `module.exports = grammar({`,
  `  name: "likec4",`,
  ``,
  `  extras: ($) => [/[\\s\\uFEFF]+/, $.comment],`,
  ``,
  `  word: ($) => $.id_terminal,`,
  ``,
  `  conflicts: ($) => [`,
  `    [$.element_view],`,
  `    [$.directed_relation_expr],`,
  `    [$.finally_block],`,
  `    [$.catch_block],`,
  `    [$.view_rule_auto_layout],`,
  `    [$.where_element_or],`,
  `    [$.where_element_and],`,
  `    [$.where_relation_or],`,
  `    [$.where_relation_and],`,
  `    [$.relation_expr_or_where],`,
  `  ],`,
  ``,
  `  rules: {`,
];

for (const [name, code] of emittedRules) {
  lines.push(`    ${name}: ($) => ${code},`);
}
for (const [name, code] of Object.entries(terminalDefs)) {
  lines.push(`    ${name}: (_) => ${code},`);
}

lines.push(`  },`);
lines.push(`});`);
lines.push(``);

fs.writeFileSync(outputPath, lines.join("\n"));
console.log(`Generated ${outputPath}: ${emittedRules.size} rules, ${Object.keys(terminalDefs).length} terminals`);
