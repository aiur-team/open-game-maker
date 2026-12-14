import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/** Flag common CSS canvas stretching in pixel-art games. Runtime capture covers dynamic sizing. */
export function checkPixelScale(game: string): string[] {
  const files: { path: string; text: string }[] = [];
  function scan(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['node_modules', 'dist', 'test', 'tests', '__tests__'].includes(entry.name))
        continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) scan(path);
      else if (/\.(?:html|css|[jt]sx?)$/u.test(entry.name)) files.push({ path, text: readFileSync(path, 'utf8') });
    }
  }
  scan(game);
  let declaredPixelArt = false;
  for (const name of ['gm.lock.json', 'gm.manifest.json']) {
    const path = join(game, name);
    if (!existsSync(path)) continue;
    try {
      const value = JSON.parse(readFileSync(path, 'utf8')) as { family?: string; pixelArt?: boolean; tags?: unknown };
      declaredPixelArt ||=
        value.family === 'pixel-art' ||
        value.pixelArt === true ||
        (Array.isArray(value.tags) &&
          value.tags.some((tag: unknown) => typeof tag === 'string' && /^pixel[ -]art$/iu.test(tag)));
    } catch {
      /* Other manifest gates report malformed JSON. */
    }
  }
  const pixel =
    declaredPixelArt ||
    files.some(({ text }) =>
      /(?:image-rendering\s*:\s*(?:pixelated|crisp-edges)|imageRendering\s*[:=]\s*['"](?:pixelated|crisp-edges)['"]|pixelArt\s*:\s*true)/iu.test(
        text,
      ),
    );
  if (!pixel) return [];
  const errors: string[] = [];
  const canvasCount = files.reduce((count, file) => count + [...file.text.matchAll(/<canvas\b/giu)].length, 0);
  // A single declared canvas can be identified unambiguously. Runtime verification
  // still checks that the helper actually overrode the declaration.
  const canvasIds = files.flatMap(({ text }) =>
    [...text.matchAll(/<canvas\b[^>]*\bid\s*=\s*["']([^"']+)["']/giu)].map((match) => match[1]!),
  );
  const fitted =
    canvasCount === 1 &&
    files.some(({ path, text }) => {
      if (!/\.[jt]sx?$/u.test(path)) return false;
      const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      const imported = source.statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          /^@gm\/sdk(?:\/core)?$/u.test(statement.moduleSpecifier.text) &&
          !!statement.importClause?.namedBindings &&
          ts.isNamedImports(statement.importClause.namedBindings) &&
          statement.importClause.namedBindings.elements.some(
            (item) => item.name.text === 'fitIntegerPixels' && !item.propertyName,
          ),
      );
      if (!imported) return false;
      const bindings = new Map<ts.Node, Map<string, boolean>>();
      const queriesCanvas = (value: ts.Expression): boolean => {
        let expression = value;
        while (
          ts.isAsExpression(expression) ||
          ts.isTypeAssertionExpression(expression) ||
          ts.isNonNullExpression(expression) ||
          ts.isParenthesizedExpression(expression)
        )
          expression = expression.expression;
        if (
          !ts.isCallExpression(expression) ||
          !ts.isPropertyAccessExpression(expression.expression) ||
          !ts.isIdentifier(expression.expression.expression) ||
          expression.expression.expression.text !== 'document' ||
          expression.arguments.length !== 1 ||
          !ts.isStringLiteral(expression.arguments[0]!)
        )
          return false;
        const selector = expression.arguments[0]!.text;
        if (expression.expression.name.text === 'getElementById') return canvasIds.includes(selector);
        return (
          expression.expression.name.text === 'querySelector' &&
          (selector === 'canvas' || canvasIds.some((id) => selector === `#${id}`))
        );
      };
      const visitBindings = (node: ts.Node): void => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
          let scope: ts.Node | undefined = node.parent;
          const isVar =
            ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.BlockScoped) === 0;
          while (
            scope &&
            !ts.isSourceFile(scope) &&
            !(ts.isBlock(scope) && (!isVar || ts.isFunctionLike(scope.parent)))
          )
            scope = scope.parent;
          if (scope) {
            const entries = bindings.get(scope) ?? new Map<string, boolean>();
            entries.set(node.name.text, !!node.initializer && queriesCanvas(node.initializer));
            bindings.set(scope, entries);
          }
        }
        ts.forEachChild(node, visitBindings);
      };
      visitBindings(source);
      const targetsBinding = (argument: ts.Identifier): boolean => {
        let scope: ts.Node | undefined = argument.parent;
        while (scope) {
          if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
            const found = bindings.get(scope)?.get(argument.text);
            if (found !== undefined) return found;
          }
          if (
            ts.isFunctionLike(scope) &&
            scope.parameters.some((param) => ts.isIdentifier(param.name) && param.name.text === argument.text)
          )
            return false;
          scope = scope.parent;
        }
        return false;
      };
      let called = false;
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'fitIntegerPixels' &&
          node.arguments[0]
        ) {
          const argument = node.arguments[0];
          const target = (ts.isIdentifier(argument) && targetsBinding(argument)) || queriesCanvas(argument);
          let ancestor: ts.Node | undefined = node.parent;
          while (ancestor && !ts.isFunctionLike(ancestor) && !ts.isSourceFile(ancestor)) ancestor = ancestor.parent;
          const mount = ancestor && ts.isMethodDeclaration(ancestor) && ancestor.name.getText(source) === 'mount';
          if (target && ancestor && (ts.isSourceFile(ancestor) || mount)) called = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return called;
    });
  const relativeSizes = (text: string): string[] =>
    [...text.matchAll(/\b(?:width|height)\s*:[^;{}]*[\d.]+(?:%|v[wh])[^;{}]*/giu)].map((match) => match[0]);
  const unsafe = (text: string) => relativeSizes(text).some((value) => !fitted || /!important/iu.test(value));
  const selectors = new Set<string>();
  for (const { path, text } of files) {
    for (const canvas of text.matchAll(/<canvas\b([^>]*)>/giu)) {
      const attributes = canvas[1]!;
      const id = /\bid\s*=\s*["']([^"']+)["']/iu.exec(attributes)?.[1];
      const inline = /\bstyle\s*=\s*["']([^"']*)["']/iu.exec(attributes)?.[1];
      if (inline && unsafe(inline))
        errors.push(`${relative(game, path)}: pixel-art canvas uses relative CSS sizing; use fitIntegerPixels`);
      if (id) selectors.add(`#${id}`);
      const classes = /\bclass\s*=\s*["']([^"']+)["']/iu.exec(attributes)?.[1];
      for (const name of classes?.split(/\s+/u) ?? []) selectors.add(`.${name}`);
    }
  }
  for (const { path, text } of files) {
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      const selector = rule[1]!;
      const targetsCanvas = /\bcanvas\b/iu.test(selector) || [...selectors].some((name) => selector.includes(name));
      if (targetsCanvas && unsafe(rule[2]!))
        errors.push(`${relative(game, path)}: pixel-art canvas uses relative CSS sizing; use fitIntegerPixels`);
    }
    if (!fitted && /\bcanvas\.style\.(?:width|height)\s*=\s*['"][\d.]+(?:%|v[wh])['"]/iu.test(text))
      errors.push(`${relative(game, path)}: pixel-art canvas may use relative CSS sizing; use fitIntegerPixels`);
  }
  return errors;
}

/** Advisory (#2337): fractional `setScale` on sprites in a `family: pixel-art` game resamples its pixels. */
export function fractionalSetScale(game: string): string[] {
  const pixelArt = ['gm.lock.json', 'assets.lock.json'].some((name) => {
    try {
      return (JSON.parse(readFileSync(join(game, name), 'utf8')) as { family?: unknown }).family === 'pixel-art';
    } catch {
      return false;
    }
  });
  if (!pixelArt || !existsSync(join(game, 'src'))) return [];
  const hits: string[] = [];
  const scan = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') scan(path);
      } else if (/\.[jt]sx?$/u.test(entry.name)) {
        readFileSync(path, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            for (const call of line.matchAll(/\bsetScale\(\s*([-\d.]+)(?:\s*,\s*([-\d.]+))?\s*\)/gu))
              if (call.slice(1).some((value) => value !== undefined && !Number.isInteger(Number(value))))
                hits.push(`${relative(game, path)}:${index + 1} ${call[0]}`);
          });
      }
    }
  };
  scan(join(game, 'src'));
  if (!hits.length) return [];
  return [
    `${hits.length} fractional setScale call(s) on sprites in a pixel-art game (${hits.slice(0, 3).join('; ')}${hits.length > 3 ? '; ...' : ''}); render sprites at the game's hero_px instead (gm-sprite-forge pixel-scale contract)`,
  ];
}
