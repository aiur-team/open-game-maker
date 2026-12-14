import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GAME_DESCRIPTION_MAX_LENGTH, gameDescriptionSchema } from './game.js';
import ts from 'typescript';

function validateDescription(value: unknown, source: string): string[] {
  return gameDescriptionSchema.safeParse(value).success
    ? []
    : [`${source}: description must be 1–${GAME_DESCRIPTION_MAX_LENGTH} characters on one line`];
}

function unwrap(expression: ts.Expression | undefined): ts.Expression | undefined {
  while (
    expression &&
    (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isParenthesizedExpression(expression))
  )
    expression = expression.expression;
  return expression;
}

function objectProperty(object: ts.ObjectLiteralExpression, name: string) {
  return object.properties.find(
    (item) =>
      'name' in item &&
      item.name &&
      (((ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === name) ||
        (ts.isComputedPropertyName(item.name) &&
          ts.isStringLiteral(item.name.expression) &&
          item.name.expression.text === name)),
  );
}

function hasUnresolvedProperties(object: ts.ObjectLiteralExpression): boolean {
  const names = new Set<string>();
  for (const item of object.properties) {
    if (ts.isSpreadAssignment(item)) return true;
    if (!('name' in item) || !item.name) continue;
    if (ts.isComputedPropertyName(item.name) && !ts.isStringLiteral(item.name.expression)) return true;
    const key = ts.isComputedPropertyName(item.name) ? item.name.expression : item.name;
    if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return true;
    if (names.has(key.text)) return true;
    names.add(key.text);
  }
  return false;
}

function readSource(path: string): string {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('invalid manifest source');
  return readFileSync(path, 'utf8');
}

/** Check both source metadata and the static manifest used by the game. */
export function checkDescription(game: string): string[] {
  const jsonPath = join(game, 'gm.manifest.json');
  const manifestPath = join(game, 'src/manifest.ts');
  const gamePath = join(game, 'src/game.ts');
  const errors: string[] = [];
  if (existsSync(jsonPath)) {
    try {
      const data: unknown = JSON.parse(readSource(jsonPath));
      if (typeof data !== 'object' || data === null || Array.isArray(data))
        return ['gm.manifest.json: invalid manifest'];
      if ('description' in data) errors.push(...validateDescription(data.description, 'gm.manifest.json'));
    } catch {
      return ['gm.manifest.json: unable to read manifest'];
    }
  }
  for (const [path, variable] of [
    [manifestPath, 'manifest'],
    [gamePath, 'game'],
  ] as const) {
    if (!existsSync(path)) continue;
    const source = variable === 'game' ? 'src/game.ts' : 'src/manifest.ts';
    let content: string;
    try {
      content = readSource(path);
    } catch {
      errors.push(`${source}: unable to read manifest`);
      continue;
    }
    const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
    const importsJson = (name: string) =>
      existsSync(jsonPath) &&
      file.statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.importClause?.name?.text === name &&
          join(game, 'src', statement.moduleSpecifier.text) === jsonPath,
      );
    const importsManifest = (name: string) =>
      existsSync(manifestPath) &&
      file.statements.some((statement) => {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
        const resolved = join(game, 'src', statement.moduleSpecifier.text.replace(/\.js$/u, '.ts'));
        const bindings = statement.importClause?.namedBindings;
        return (
          resolved === manifestPath &&
          !!bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.some(
            (element) => element.name.text === name && (element.propertyName?.text ?? element.name.text) === 'manifest',
          )
        );
      });
    let declaration = file.statements
      .flatMap((statement) => (ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []))
      .find((entry) => ts.isIdentifier(entry.name) && entry.name.text === variable);
    let factoryExpression: ts.Expression | undefined;
    if (!declaration && variable === 'game') {
      const candidates: ts.VariableDeclaration[] = [];
      const directReturns: ts.Expression[] = [];
      let ambiguousFactory = false;
      const findModule = (node: ts.Node): void => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === 'module' &&
          node.initializer &&
          ts.isObjectLiteralExpression(unwrap(node.initializer)!) &&
          objectProperty(unwrap(node.initializer) as ts.ObjectLiteralExpression, 'manifest')
        )
          candidates.push(node);
        ts.forEachChild(node, findModule);
      };
      for (const statement of file.statements) {
        if (
          ts.isFunctionDeclaration(statement) &&
          statement.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)
        ) {
          let returns = 0;
          const countReturns = (node: ts.Node): void => {
            if (node !== statement && ts.isFunctionLike(node)) return;
            if (ts.isReturnStatement(node)) returns++;
            ts.forEachChild(node, countReturns);
          };
          countReturns(statement);
          for (const item of statement.body?.statements ?? []) {
            if (!ts.isReturnStatement(item) || !item.expression) continue;
            const returned = unwrap(item.expression);
            if (returned && ts.isObjectLiteralExpression(returned) && objectProperty(returned, 'manifest')) {
              directReturns.push(returned);
              if (returns !== 1) ambiguousFactory = true;
            }
          }
        }
        if (
          ts.isFunctionDeclaration(statement) &&
          statement.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword) &&
          statement.body?.statements.some((item) => {
            if (!ts.isReturnStatement(item) || !item.expression) return false;
            const returned = unwrap(item.expression);
            if (returned && ts.isIdentifier(returned)) return returned.text === 'module';
            return (
              !!returned &&
              ts.isObjectLiteralExpression(returned) &&
              returned.properties.some(
                (property) => ts.isShorthandPropertyAssignment(property) && property.name.text === 'module',
              )
            );
          })
        ) {
          let returns = 0;
          const countReturns = (node: ts.Node): void => {
            if (node !== statement && ts.isFunctionLike(node)) return;
            if (ts.isReturnStatement(node)) returns++;
            ts.forEachChild(node, countReturns);
          };
          countReturns(statement);
          if (returns !== 1) ambiguousFactory = true;
          findModule(statement);
        }
      }
      if (!ambiguousFactory && candidates.length + directReturns.length === 1) {
        declaration = candidates[0];
        factoryExpression = directReturns[0];
      }
    }
    let expression = unwrap(declaration?.initializer ?? factoryExpression);
    if (variable === 'manifest' && expression && ts.isIdentifier(expression) && existsSync(jsonPath)) {
      if (importsJson(expression.text)) continue;
    }
    if (variable === 'game' && expression && ts.isObjectLiteralExpression(expression)) {
      if (hasUnresolvedProperties(expression)) {
        errors.push(`${source}: unable to check description`);
        continue;
      }
      const property = objectProperty(expression, 'manifest');
      if (property && ts.isShorthandPropertyAssignment(property) && importsManifest(property.name.text)) continue;
      expression = property && ts.isPropertyAssignment(property) ? unwrap(property.initializer) : undefined;
      if (expression && ts.isIdentifier(expression) && importsManifest(expression.text)) continue;
    }
    if (!expression || !ts.isObjectLiteralExpression(expression) || hasUnresolvedProperties(expression)) {
      errors.push(`${source}: unable to check description`);
      continue;
    }
    const property = objectProperty(expression, 'description');
    if (!property) continue;
    if (
      ts.isPropertyAssignment(property) &&
      ts.isPropertyAccessExpression(property.initializer) &&
      property.initializer.name.text === 'description' &&
      ts.isIdentifier(property.initializer.expression) &&
      importsJson(property.initializer.expression.text)
    )
      continue;
    if (
      !ts.isPropertyAssignment(property) ||
      !(ts.isStringLiteral(property.initializer) || ts.isNoSubstitutionTemplateLiteral(property.initializer))
    ) {
      errors.push(`${source}: unable to check description`);
      continue;
    }
    errors.push(...validateDescription(property.initializer.text, source));
  }
  return errors;
}
