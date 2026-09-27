import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname, resolve, relative, join } from "node:path";
import ts from "typescript";

// One structural check for production imports; behavioral tests own numerical contracts.
const root = resolve("packages/core/src");
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}
function resolveImport(file, specifier) {
  if (!specifier.startsWith(".")) return null;
  const path = resolve(dirname(file), specifier);
  return [path, `${path}.ts`, join(path, "index.ts")].find(candidate => existsSync(candidate) && statSync(candidate).isFile());
}
const graph = new Map(sourceFiles(root).filter(file => !file.includes("/__golden__/")).map(file => [file, []]));
const errors = [];
for (const [file, imports] of graph) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  for (const node of source.statements) {
    if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier) continue;
    const specifier = node.moduleSpecifier.text;
    const target = resolveImport(file, specifier);
    if (specifier.startsWith("@nudagitty/web") || target?.includes("/apps/web/")) errors.push(`${relative(root, file)} depends on the web app`);
    if (specifier === "@nudagitty/core" || target === join(root, "index.ts")) errors.push(`${relative(root, file)} imports the public core barrel`);
    if (node.isTypeOnly || node.importClause?.isTypeOnly) continue;
    const bindings = node.importClause?.namedBindings ?? node.exportClause;
    if (!node.importClause?.name && bindings?.elements?.length && bindings.elements.every(binding => binding.isTypeOnly)) continue;
    if (graph.has(target)) imports.push(target);
    const owner = relative(root, file);
    if (["data/registry.ts", "data/identity.ts"].includes(owner) && target && /^(model|fit|resolution|examples|compatibility)\//.test(relative(root, target))) {
      errors.push(`${owner} depends on higher-level ${relative(root, target)}`);
    }
    if (owner === "model/document.ts" && target && /^(examples|compatibility)\//.test(relative(root, target))) {
      errors.push(`Generic document constructor depends on ${relative(root, target)}`);
    }
  }
}
// Tarjan's strongly connected components: report each cycle once.
let next = 0;
const ids = new Map(), lows = new Map(), stack = [], active = new Set();
function visit(file) {
  ids.set(file, next);
  lows.set(file, next++);
  stack.push(file);
  active.add(file);
  for (const dependency of graph.get(file)) {
    if (!ids.has(dependency)) {
      visit(dependency);
      lows.set(file, Math.min(lows.get(file), lows.get(dependency)));
    } else if (active.has(dependency)) lows.set(file, Math.min(lows.get(file), ids.get(dependency)));
  }
  if (lows.get(file) !== ids.get(file)) return;
  const component = [];
  let member;
  do {
    member = stack.pop();
    active.delete(member);
    component.push(member);
  } while (member !== file);
  if (component.length > 1 || graph.get(file).includes(file)) errors.push(`Runtime import cycle: ${component.map(path => relative(root, path)).join(" -> ")}`);
}
for (const file of graph.keys()) if (!ids.has(file)) visit(file);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else console.log(`Core boundaries pass: ${graph.size} production modules, no runtime import cycles.`);
