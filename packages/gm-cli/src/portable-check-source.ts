import { existsSync, globSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

import type { Profile } from '@ogm/contracts';
import type { PortableFinding } from './portable-check.js';
import { excludedFromPortableSnapshot } from './portable-source-snapshot.js';

const CODE = /\.(?:[cm]?[jt]sx?)$/iu;
const SOURCE = /\.(?:[cm]?[jt]sx?|html)$/iu;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/iu;
const HIDDEN = /(?:^|\/)(?:\.[^/]+|node_modules|dist|assets-local|__tests__|tests?)(?:\/|$)/u;
const INPUT = /<input(?=[\s/>])/iu;
const KEY_EVENT = /^(?:keydown|keyup|keypress)$/iu;
const RENDERER = /^(?:three|phaser|kaboom|@gm\/sdk\/(?:three|phaser))(?:\/|$)/u;
const CSS = /\.css(?:[?#].*)?$/iu;
const WORKER_CODE = /\.m?[jt]s$/u;
const SOURCE_EXTENSIONS: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

function stringValue(node: ts.Node | undefined): string | undefined {
  if (node && ts.isStringLiteralLike(node)) return node.text;
}

function nameOf(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return stringValue(node.argumentExpression);
}

function moduleName(node: ts.Node): string | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return stringValue(node.moduleSpecifier);
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference))
    return stringValue(node.moduleReference.expression);
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword || nameOf(node.expression) === 'require')
  )
    return stringValue(node.arguments[0]);
}

function isBrowserGlobal(node: ts.Node): boolean {
  if (!ts.isIdentifier(node) || !['document', 'window'].includes(node.text)) return false;
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node)
    return ['globalThis', 'self', 'window'].some((name) => nameOf(parent.expression) === name);
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  return true;
}

function portablePath(root: string, path: string): string | undefined {
  if (!existsSync(path) || !lstatSync(path).isFile()) return;
  const physical = realpathSync(path);
  const name = relative(root, physical).split(sep).join('/');
  if (isAbsolute(name) || name.startsWith('../') || HIDDEN.test(name)) return;
  return name;
}

function matches(root: string, pattern: string): string[] {
  if (isAbsolute(pattern) || /(?:^|\/)\.\.(?:\/|$)|[\\:\0]/u.test(pattern)) return [];
  return [
    ...new Set(
      globSync(pattern, { cwd: root }).flatMap((file) => {
        const path = portablePath(root, join(root, file));
        return path && SOURCE.test(path) && !TEST.test(path) ? [path] : [];
      }),
    ),
  ].sort();
}

function localImport(root: string, from: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return;
  const path = resolve(root, dirname(from), specifier);
  const extension = extname(path);
  const candidates = [
    ...(SOURCE_EXTENSIONS[extension] ?? []).map((ext) => path.slice(0, -extension.length) + ext),
    path,
    ...(!extension
      ? ['.ts', '.tsx', '.js', '.mts', '.cts', '/index.ts', '/index.tsx', '/index.js'].map((ext) => path + ext)
      : []),
  ];
  return candidates.map((candidate) => portablePath(root, candidate)).find((file) => file && CODE.test(file));
}

function workerPath(root: string, absolute: string): string | undefined {
  const local = relative(root, absolute).split(sep).join('/');
  if (
    !isAbsolute(local) &&
    !local.startsWith('../') &&
    !TEST.test(local) &&
    !excludedFromPortableSnapshot(local) &&
    portablePath(root, absolute) === local
  )
    return local;
}

function isWorkerCode(path: string): boolean {
  return WORKER_CODE.test(path) && !/\.d\.m?ts$/u.test(path);
}

/** Resolve the same contained modules for the worker check and for the Mini bundler. */
export function resolvePortableWorkerModule(root: string, from: string, specifier: string): string | undefined {
  if (!/^(?:\.\/|\.\.\/)/u.test(specifier) || /[\\:\0?#]/u.test(specifier)) return;
  const path = resolve(root, dirname(from), specifier);
  const extension = extname(path);
  const candidates = [
    path,
    ...(SOURCE_EXTENSIONS[extension] ?? []).map((ext) => path.slice(0, -extension.length) + ext),
    ...(!extension ? ['.ts', '.js', '.mts', '.mjs', '/index.ts', '/index.js'].map((ext) => path + ext) : []),
  ];
  for (const candidate of candidates) {
    if (!isWorkerCode(candidate) && !candidate.endsWith('.json')) continue;
    const module = workerPath(root, candidate);
    if (module !== undefined) return module;
  }
}

export function isInlineTypeOnlyImport({ importClause: clause, moduleSpecifier }: ts.ImportDeclaration): boolean {
  const bindings = clause?.namedBindings;
  return Boolean(
    ts.isStringLiteral(moduleSpecifier) &&
    !clause?.isTypeOnly &&
    !clause?.name &&
    bindings &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length &&
    bindings.elements.every((specifier) => specifier.isTypeOnly),
  );
}

function isTypeOnlyModule(node: ts.Node): boolean {
  if (ts.isTypeOnlyImportOrExportDeclaration(node)) return true;
  // esbuild resolves an inline `export { type T } from ...` as an ESM dependency.
  if (ts.isExportDeclaration(node)) return node.isTypeOnly;
  return ts.isImportDeclaration(node) && (node.importClause?.isTypeOnly === true || isInlineTypeOnlyImport(node));
}

export function checkPortableSource(
  root: string,
  options: {
    sim: readonly string[];
    entries: Partial<Record<Profile, string>>;
    miniWorker?: string;
    scoreboards: ReadonlySet<string>;
    needsMigration: boolean;
  },
): PortableFinding[] {
  const issues: PortableFinding[] = [];
  const files = new Map<string, ts.SourceFile | undefined>();
  const read = (path: string) => {
    if (files.has(path)) return files.get(path);
    let text: string;
    try {
      text = readFileSync(join(root, path), 'utf8');
    } catch {
      issues.push({
        severity: 'error',
        code: 'source-unreadable',
        file: path,
        message: 'Could not read this source file for the portable check.',
      });
      files.set(path, undefined);
      return;
    }
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    files.set(path, source);
    return source;
  };
  const scan = (path: string, inspect: (node: ts.Node, source: ts.SourceFile) => void) => {
    const source = read(path);
    if (!source) return;
    const visit = (node: ts.Node) => {
      inspect(node, source);
      node.forEachChild(visit);
    };
    visit(source);
  };
  const finding = (source: ts.SourceFile, position: number, code: string, message: string, profile?: Profile) => {
    issues.push({
      severity: 'error',
      code,
      profile,
      file: source.fileName,
      line: source.getLineAndCharacterOfPosition(position).line + 1,
      message,
    });
  };

  const checkFeatures = (node: ts.Node, source: ts.SourceFile, profile?: Profile) => {
    const position = node.getStart(source);
    const report = (code: string, message: string) => finding(source, position, code, message, profile);
    const jsx =
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'input';
    const text = ts.isStringLiteralLike(node)
      ? INPUT.exec(node.text)
      : ts.isTemplateHead(node)
        ? INPUT.exec(node.text)
        : null;
    if (jsx || text) report('text-input', 'Use host.textEntry for text input instead of an HTML input.');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const handler = nameOf(node.left);
      const event = handler?.startsWith('on') ? handler.slice(2) : undefined;
      if (event && KEY_EVENT.test(event))
        report('raw-key-listener', `Use host input actions instead of a raw ${event} listener.`);
    }
    if (!ts.isCallExpression(node)) return;
    const method = nameOf(node.expression);
    const arg = stringValue(node.arguments[0]);
    if (method === 'createElement' && arg?.toLowerCase() === 'input')
      report('text-input', 'Use host.textEntry for text input instead of creating an HTML input.');
    if (method === 'prompt') report('text-prompt', 'Use host.textEntry for text input instead of prompt().');
    if (method === 'addEventListener' && arg && KEY_EVENT.test(arg))
      report('raw-key-listener', `Use host input actions instead of a raw ${arg} listener.`);
    if (
      method === 'submit' &&
      ts.isPropertyAccessExpression(node.expression) &&
      nameOf(node.expression.expression) === 'scores' &&
      arg !== undefined &&
      !options.scoreboards.has(arg)
    )
      report('undeclared-scoreboard', `Declare scoreboard "${arg}" before submitting to it.`);
  };

  let migration = false;
  const projectSources = new Set([...matches(root, 'src/**/*'), ...matches(root, 'index.html')]);
  for (const path of projectSources) {
    if (/\.html$/iu.test(path)) {
      const source = read(path);
      if (!source) continue;
      const markup = source.text.replace(/<!--[\s\S]*?-->/gu, (comment) => comment.replace(/[^\n]/gu, ' '));
      const input = INPUT.exec(markup);
      if (input)
        finding(source, input.index, 'text-input', 'Use host.textEntry for text input instead of an HTML input.');
      continue;
    }
    scan(path, (node, source) => {
      checkFeatures(node, source);
      if (ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
        const key = ts.isIdentifier(node.name) ? node.name.text : stringValue(node.name);
        if (key === 'migrate') {
          migration ||=
            ts.isMethodDeclaration(node) ||
            ts.isShorthandPropertyAssignment(node) ||
            ts.isArrowFunction(node.initializer) ||
            ts.isFunctionExpression(node.initializer) ||
            ts.isIdentifier(node.initializer);
        }
      }
    });
  }
  if (options.needsMigration && !migration)
    issues.push({
      severity: 'error',
      code: 'save-migration-missing',
      file: 'gm.manifest.json',
      message: 'Declare a game instance migrate handler when setting migratesFrom.',
    });

  const checkGraph = (roots: readonly string[], profile?: Profile, worker = false) => {
    const visited = new Set<string>();
    const visit = (path: string) => {
      if (visited.has(path)) return;
      visited.add(path);
      const checkWorkerFeatures = worker && !projectSources.has(path);
      scan(path, (node, source) => {
        if (checkWorkerFeatures) checkFeatures(node, source, profile);
        const position = node.getStart(source);
        const imported = moduleName(node);
        if (worker) {
          if (isTypeOnlyModule(node)) return;
          if (
            (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) ||
            (ts.isCallExpression(node) &&
              (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                ['require', 'importScripts'].includes(nameOf(node.expression) ?? '')))
          ) {
            finding(source, position, 'worker-import', 'Use static imports for Mini worker dependencies.', profile);
          } else if (imported !== undefined) {
            const target = resolvePortableWorkerModule(root, path, imported);
            if (!target) {
              finding(
                source,
                position,
                'worker-import',
                `Worker import "${imported}" must resolve to executable JavaScript or TypeScript, or JSON, in the checked game source. Use export type for type-only re-exports.`,
                profile,
              );
            } else if (WORKER_CODE.test(target)) visit(target);
          }
        } else if (imported) {
          if (RENDERER.test(imported) || (profile && CSS.test(imported)))
            finding(
              source,
              position,
              'forbidden-import',
              `Import "${imported}" requires a browser presentation.`,
              profile,
            );
          const target = localImport(root, path, imported);
          if (target) visit(target);
        }
        if (isBrowserGlobal(node))
          finding(
            source,
            position,
            'dom-global',
            `Use an injected presentation API instead of ${node.getText(source)}.`,
            profile,
          );
      });
    };
    roots.forEach(visit);
  };

  const simulation = options.sim.flatMap((pattern) => {
    const sources = matches(root, pattern).filter((path) => CODE.test(path));
    if (!sources.length)
      issues.push({
        severity: 'error',
        code: 'sim-source-missing',
        file: 'gm.manifest.json',
        message: `Simulation pattern "${pattern}" has no source files in this game.`,
      });
    return sources;
  });
  checkGraph(simulation);
  for (const [profile, path] of Object.entries(options.entries) as [Profile, string][]) {
    const entry =
      !isAbsolute(path) && !/(?:^|\/)\.\.(?:\/|$)|[\\:\0]/u.test(path) && portablePath(root, resolve(root, path));
    if (entry && CODE.test(entry)) checkGraph([entry], profile);
    else
      issues.push({
        severity: 'error',
        code: 'profile-entry-missing',
        file: 'gm.manifest.json',
        profile,
        message: `Profile entry "${path}" must identify a local source file.`,
      });
  }
  if (options.miniWorker) {
    const entry = workerPath(root, resolve(root, options.miniWorker));
    if (entry && isWorkerCode(entry)) checkGraph([entry], 'mini', true);
    else {
      issues.push({
        severity: 'error',
        code: 'worker-entry-missing',
        file: 'gm.manifest.json',
        profile: 'mini',
        message: `Mini worker entry "${options.miniWorker}" must identify an executable JavaScript or TypeScript file in the checked game source.`,
      });
    }
  }
  return issues;
}
