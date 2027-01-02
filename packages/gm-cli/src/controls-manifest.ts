import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';

import { askedControls, type ControlSet } from '@ogm/contracts/input';

export function findControlsGame(cwd: string): string | undefined {
  let current = resolve(cwd);
  for (;;) {
    if (
      ['gm.manifest.json', 'src/manifest.ts', 'src/game.ts', '.gm/game.json'].some((name) =>
        existsSync(join(current, name)),
      )
    )
      return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/** The manifest builds its inputs while it runs, so its source does not show them. */
class NotStatic extends Error {}

/** Where the source stops being static, and what is there. */
function notStatic(node: ts.Node, what: string): NotStatic {
  const file = node.getSourceFile();
  const { line } = file.getLineAndCharacterOfPosition(node.getStart());
  return new NotStatic(`${file.fileName}:${line + 1} ${what}, so \`inputs\` is not static`);
}

/**
 * The inputs whose control sets are checked: from the source, or from the built copy where the source builds them while it
 * runs. `note` says so. Throws with what to change where neither shows them.
 */
export function checkedInputs(game: string): { inputs: unknown; note?: string } {
  try {
    return { inputs: readControlInputs(game) };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    const built = error instanceof NotStatic ? builtInputs(game) : undefined;
    if (built && 'inputs' in built)
      return {
        inputs: built.inputs,
        note: `control sets checked in the built copy, dist/manifest.json: ${why}. Build again after a change`,
      };
    const fix = `; write them as a literal there, with no spread or computed key beside them, or import them whole from gm.manifest.json. Or build the game: then ${BUILT} is checked`;
    throw new Error(
      `control sets not checked: ${why}${built ? `, and ${built.unfit}` : ''}${error instanceof NotStatic ? fix : ''}`,
      { cause: error },
    );
  }
}

const BUILT = 'dist/manifest.json';

/** What the built copy declares, or why it cannot stand for the source. */
function builtInputs(game: string): { inputs: unknown } | { unfit: string } | undefined {
  const path = join(game, BUILT);
  if (!existsSync(path)) return undefined;
  const builtAt = statSync(path).mtimeMs;
  const newer = ['src/manifest.ts', 'src/game.ts', 'gm.manifest.json'].find(
    (name) => existsSync(join(game, name)) && statSync(join(game, name)).mtimeMs > builtAt,
  );
  if (newer) return { unfit: `${BUILT} is older than ${newer}` };
  const inputs = jsonInputsOf(game, BUILT);
  if (inputs === undefined) return { unfit: `${BUILT} has no inputs` };
  const declared = jsonInputsOf(game, 'gm.manifest.json');
  if (declared !== undefined && !isDeepStrictEqual(declared, inputs))
    return { unfit: `inputs in gm.manifest.json and in ${BUILT} differ` };
  return { inputs };
}

function jsonInputsOf(game: string, name: string): unknown {
  const path = join(game, name);
  if (!existsSync(path)) return undefined;
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${name} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  return manifest && typeof manifest === 'object' && 'inputs' in manifest ? manifest.inputs : undefined;
}

/** Read control inputs without executing a game's manifest module. Dynamic expressions fail closed. */
export function readControlInputs(game: string): unknown {
  const json = join(game, 'gm.manifest.json');
  const jsonInputs = jsonInputsOf(game, 'gm.manifest.json');
  for (const name of ['src/manifest.ts', 'src/game.ts']) {
    const path = join(game, name);
    if (!existsSync(path)) continue;
    const file = ts.createSourceFile(name, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const findInputs = (node: ts.Node): ts.Expression | undefined => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        (node.name.text === 'manifest' || node.name.text === 'game') &&
        node.initializer
      ) {
        const root = unwrap(node.initializer);
        if (node.name.text === 'manifest' && ts.isIdentifier(root)) return root;
        if (ts.isObjectLiteralExpression(root)) {
          const manifest = node.name.text === 'game' ? property(root, 'manifest') : root;
          if (manifest) {
            const value = unwrap(manifest);
            if (ts.isIdentifier(value)) return value;
            if (ts.isObjectLiteralExpression(value)) return property(value, 'inputs');
          }
        }
      }
      return ts.forEachChild(node, findInputs);
    };
    const expression = findInputs(file);
    if (expression) {
      const value = unwrap(expression);
      const imported = ts.isIdentifier(value)
        ? value
        : ts.isPropertyAccessExpression(value) && value.name.text === 'inputs' && ts.isIdentifier(value.expression)
          ? value.expression
          : undefined;
      const isJsonImport =
        imported &&
        file.statements.some(
          (statement) =>
            ts.isImportDeclaration(statement) &&
            ts.isStringLiteral(statement.moduleSpecifier) &&
            resolve(dirname(path), statement.moduleSpecifier.text) === resolve(json) &&
            statement.importClause?.name?.text === imported.text,
        );
      if (isJsonImport && jsonInputs !== undefined) return jsonInputs;
      const resolved = literal(value);
      if (jsonInputs !== undefined && !isDeepStrictEqual(jsonInputs, JSON.parse(JSON.stringify(resolved))))
        throw new Error(`inputs in ${name} and in gm.manifest.json differ; keep one of them`);
      return resolved;
    }
    if (name === 'src/manifest.ts') throw new NotStatic(`${name} shows no static \`inputs\``);
  }
  if (jsonInputs !== undefined) return jsonInputs;
  throw new NotStatic('neither src/manifest.ts, src/game.ts nor gm.manifest.json shows static `inputs`');
}

function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    node = node.expression;
  return node;
}

function property(node: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  let value: ts.Expression | undefined;
  for (const item of node.properties) {
    // A spread or computed key could override the inputs after the literal we inspected.
    if (ts.isSpreadAssignment(item)) throw notStatic(item, 'spreads another object');
    if (ts.isShorthandPropertyAssignment(item) && item.name.text === name)
      throw notStatic(item, `takes \`${name}\` from a variable`);
    if (item.name && ts.isComputedPropertyName(item.name)) throw notStatic(item, 'has a computed key');
    if (
      ts.isPropertyAssignment(item) &&
      (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) &&
      item.name.text === name
    ) {
      if (value) throw notStatic(item, `declares ${name} twice`);
      value = item.initializer;
    }
  }
  return value;
}

function literal(expression: ts.Expression): unknown {
  const node = unwrap(expression);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isArrayLiteralExpression(node))
    return node.elements.map((item) => {
      if (ts.isSpreadElement(item) || ts.isOmittedExpression(item)) throw notStatic(item, 'spreads another list');
      return literal(item);
    });
  if (ts.isObjectLiteralExpression(node)) {
    const value: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const item of node.properties) {
      if (ts.isSpreadAssignment(item)) throw notStatic(item, 'spreads another object');
      if (!ts.isPropertyAssignment(item) || !(ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)))
        throw notStatic(item, 'has a computed or shortened key');
      value[item.name.text] = literal(item.initializer);
    }
    return value;
  }
  throw notStatic(node, `uses ${node.getText().split('\n')[0]!.slice(0, 40)}`);
}

/** The host maps a controller from `externalGamepadMappings` alone once it exists, so a set without an entry gets a dead controller. */
export function setsWithoutPadMapping(inputs: unknown, controls: Record<string, ControlSet> = {}): string[] {
  const mappings = (inputs as { externalGamepadMappings?: unknown }).externalGamepadMappings;
  if (!mappings || typeof mappings !== 'object') return [];
  return Object.keys(askedControls(controls))
    .filter((name) => !Object.hasOwn(mappings, name))
    .map((name) => `inputs.externalGamepadMappings: ${name} has no entry, so a controller does nothing there`);
}

/** A set that stands in sideways has to be one the host can swap in without the game knowing. */
export function landscapeErrors(controls: Record<string, ControlSet> = {}): string[] {
  return Object.entries(controls).flatMap(([name, set]) => {
    if (!set.landscape) return [];
    const other = Object.hasOwn(controls, set.landscape) ? controls[set.landscape]! : undefined;
    const at = `inputs.controls.${name}: landscape ${set.landscape}`;
    /* The game asks for `gameplay` and SDK menus ask for `menu` by name. */
    if (!other || other === set || ['gameplay', 'menu'].includes(set.landscape))
      return [`${at} must name another declared set, never gameplay or menu`];
    return [
      ...(other.landscape ? [`${at} must not name a landscape set itself`] : []),
      ...(set.pointer || other.pointer ? [`${at} must not swap a set with a pointer`] : []),
    ];
  });
}
