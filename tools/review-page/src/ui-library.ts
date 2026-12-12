import { posix } from 'node:path';
import ts from 'typescript';

import { isGatedSource, sourceRules, stripComments } from '../../../apps/web/tools/ui-gate.mjs';

/**
 * What a UI PR's diff takes from the OGM UI library, for its review card: the library components its changes use,
 * and the files where it adds styling outside the library. The CI gate is the enforcement; this summarizes its rules.
 */
const libraryPath = 'apps/web/src/components/glass';
const barrelPath = `${libraryPath}/index.ts`;

function exportNames(source: string): string[] {
  return [...source.matchAll(/export\s*\{([\s\S]*?)\}\s*from/g)]
    .flatMap(([, names]) => names!.split(',').map(exportName))
    .filter((name): name is string => name !== undefined);
}

function exportName(specifier: string): string | undefined {
  const match = specifier.trim().match(/^(?!type\s)(\w+)(?:\s+as\s+(\w+))?$/);
  return match?.[2] ?? match?.[1];
}

const gitEscapes: Record<string, string> = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

function decodeGitPath(value: string): string {
  // Git quotes special characters and may write UTF-8 as octal bytes.
  return value.startsWith('"')
    ? Buffer.concat(
        [...value.slice(1, -1).matchAll(/\\(?:([0-7]{3})|(.))|([^\\]+)/g)].map(([, octal, escape, plain]) =>
          octal ? Buffer.from([Number.parseInt(octal, 8)]) : Buffer.from(plain ?? gitEscapes[escape!] ?? escape!),
        ),
      ).toString('utf8')
    : value;
}

export interface UiLibraryUse {
  used: string[];
  outside: string[];
  available: boolean;
  incomplete?: true;
}

function changedFiles(diff: string) {
  const files = new Map<string, { added: Map<number, string>; newlyGated?: true }>();
  let file = '';
  let renameFrom: string | undefined;
  let lineNumber = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      file = '';
      renameFrom = undefined;
      lineNumber = 0;
      continue;
    }
    if (!lineNumber) {
      if (line.startsWith('rename from ')) renameFrom = decodeGitPath(line.slice('rename from '.length));
      else if (line.startsWith('rename to ')) {
        const destination = decodeGitPath(line.slice('rename to '.length));
        if (renameFrom && !isGatedSource(renameFrom) && isGatedSource(destination)) {
          files.set(destination, { added: new Map(), newlyGated: true });
        }
      } else if (line.startsWith('+++ ')) {
        file = decodeGitPath(line.slice(4).split('\t', 1)[0]!).replace(/^b\//, '');
        continue;
      }
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) lineNumber = Number(hunk[1]);
    if (!lineNumber || !isGatedSource(file)) continue;
    if (line.startsWith('+')) {
      if (!files.has(file)) files.set(file, { added: new Map() });
      files.get(file)!.added.set(lineNumber, line.slice(1));
    }
    if (line.startsWith('+') || line.startsWith(' ')) lineNumber++;
  }
  return files;
}

function changedLibraryUses(file: string, source: string, changedLine: (line: number) => boolean): Set<string> {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const touchesChangedLine = (node: ts.Node) => {
    const first = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    const last = tree.getLineAndCharacterOfPosition(node.getEnd() - 1).line + 1;
    for (let line = first; line <= last; line++) if (changedLine(line)) return true;
    return false;
  };

  const names = new Map<string, { exported: string; changed: boolean }>();
  const namespaces = new Map<string, boolean>();
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const from = statement.moduleSpecifier.text;
    if (!from.startsWith('.')) continue;
    const resolved = posix.join(posix.dirname(file), from);
    if (resolved !== libraryPath && !resolved.startsWith(`${libraryPath}/`)) continue;
    const clause = statement.importClause;
    if (!clause?.namedBindings || clause.isTypeOnly) continue;
    const bindings = clause.namedBindings;
    const pathChanged = touchesChangedLine(statement.moduleSpecifier);
    if (ts.isNamespaceImport(bindings)) {
      namespaces.set(bindings.name.text, pathChanged || touchesChangedLine(bindings));
      continue;
    }
    for (const specifier of bindings.elements) {
      if (specifier.isTypeOnly) continue;
      names.set(specifier.name.text, {
        exported: (specifier.propertyName ?? specifier.name).text,
        changed: pathChanged || touchesChangedLine(specifier),
      });
    }
  }

  const used = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName;
      if (ts.isIdentifier(tag)) {
        const binding = names.get(tag.text);
        if (binding && (binding.changed || touchesChangedLine(node))) used.add(binding.exported);
      } else if (ts.isPropertyAccessExpression(tag) && ts.isIdentifier(tag.expression)) {
        const changed = namespaces.get(tag.expression.text);
        if (changed !== undefined && (changed || touchesChangedLine(node))) used.add(tag.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  if (names.size || namespaces.size) visit(tree);
  return used;
}

export function uiLibraryUse(diff: string, readHead: (file: string) => string): UiLibraryUse {
  const files = changedFiles(diff);
  const used = new Set<string>();
  const outside = new Set<string>();
  const candidates = new Set<string>();
  let available = files.size === 0;
  let incomplete = false;
  for (const [file, { added, newlyGated }] of files) {
    try {
      const source = readHead(file);
      const lines = source.split(/\r?\n/);
      if ([...added].some(([line, expected]) => lines[line - 1] !== expected)) {
        incomplete = true;
        continue;
      }
      available = true;
      const changedLine = (line: number) => newlyGated === true || added.has(line);
      const rules = sourceRules(file, source);
      if (rules.some((atLine, index) => atLine.length && changedLine(index + 1))) outside.add(file);
      if (!/\.[jt]sx$/.test(file)) continue;
      for (const name of changedLibraryUses(file, source, changedLine)) candidates.add(name);
    } catch {
      incomplete = true;
    }
  }
  if (candidates.size) {
    try {
      const components = new Set(exportNames(stripComments(readHead(barrelPath))));
      for (const name of candidates) if (components.has(name)) used.add(name);
    } catch {
      incomplete = true;
    }
  }
  return {
    used: [...used].sort(),
    outside: [...outside].sort(),
    available,
    ...(incomplete ? { incomplete: true } : {}),
  };
}
