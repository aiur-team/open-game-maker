import ts from 'typescript';

export const limits = { file: 500, function: 100, component: 250 };

const scriptExtension = /\.(?:[jt]sx?|[cm][jt]s)$/;
const sourceExtension = /\.(?:css|c|h|py|sh|ex|exs)$/;
const excludedDirectory = /(?:^|\/)(?:__fixtures__|__snapshots__|dist|fixtures|generated|vendor)(?:\/|$)/;

export function isSourceFile(path) {
  return (
    (scriptExtension.test(path) || sourceExtension.test(path)) &&
    !/^(?:assets-local|docs|prototypes|third_party)\//.test(path) &&
    !excludedDirectory.test(path) &&
    !/\.(?:generated|min)\./.test(path)
  );
}

function dottedName(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (node.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (ts.isPropertyAccessExpression(node)) {
    const receiver = dottedName(node.expression);
    return receiver && `${receiver}.${node.name.text}`;
  }
}

function outerExpression(node) {
  return ts.isOuterExpression(node.parent) && node.parent.expression === node;
}

function spanName(node) {
  if (node.name) return node.name.getText();
  let expression = node;
  let parent = node.parent;
  let callback;
  let secondary = false;
  while (outerExpression(expression) || ts.isCallExpression(parent)) {
    if (ts.isCallExpression(parent)) {
      const callee = parent.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : (dottedName(callee) ?? 'call');
      const [first] = parent.arguments;
      const argument = parent.arguments.indexOf(expression);
      if (argument >= 0 && first && ts.isStringLiteralLike(first)) {
        const label = `${name}(${first.getText()})`;
        return argument === 1 ? label : `${label} callback ${argument + 1}`;
      }
      if (argument >= 0 && !callback) {
        callback = `${dottedName(callee) ?? name} callback ${argument + 1}`;
        secondary = argument > 0;
      }
    }
    expression = parent;
    parent = parent.parent;
  }
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
    const binding = parent.name.getText();
    return secondary ? `${binding} > ${callback}` : binding;
  }
  return ts.isExportAssignment(parent) || isDefaultExport(node) ? 'default' : (callback ?? '(anonymous)');
}

function isDefaultExport(node) {
  return node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
}

function reactImports(sourceFile) {
  const names = new Map();
  const namespaces = new Set();
  for (const node of sourceFile.statements) {
    if (!ts.isImportDeclaration(node) || node.moduleSpecifier.text !== 'react') continue;
    const bindings = node.importClause?.namedBindings;
    if (node.importClause?.name) namespaces.add(node.importClause.name.text);
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) names.set(item.name.text, item.propertyName?.text ?? item.name.text);
    }
  }
  return (node, ...reactNames) => {
    if (!node) return false;
    if (ts.isIdentifier(node)) return reactNames.includes(names.get(node.text));
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      return namespaces.has(node.expression.text) && reactNames.includes(node.name.text);
    }
    if (ts.isQualifiedName(node) && ts.isIdentifier(node.left)) {
      return namespaces.has(node.left.text) && reactNames.includes(node.right.text);
    }
    return false;
  };
}

function rendersReact(node, isReact, inResult = false) {
  if (ts.isFunctionLike(node) || ts.isClassLike(node)) return false;
  if (inResult && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const [argument] = node.arguments;
    const method = node.expression.name.text;
    if (argument && (method === 'map' || method === 'flatMap')) {
      const callback = ts.skipOuterExpressions(argument);
      if (ts.isFunctionLike(callback) && callback.body && rendersReact(callback.body, isReact, true)) return true;
    }
  }
  return (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node) ||
    (ts.isCallExpression(node) && isReact(node.expression, 'createElement')) ||
    ts.forEachChild(node, (child) => rendersReact(child, isReact, inResult || ts.isReturnStatement(node)))
  );
}

function isReactType(type, isReact) {
  if (!type) return false;
  if (ts.isParenthesizedTypeNode(type)) return isReactType(type.type, isReact);
  if (ts.isUnionTypeNode(type)) return type.types.some((member) => isReactType(member, isReact));
  return (
    ts.isTypeReferenceNode(type) &&
    isReact(type.typeName, 'FC', 'FunctionComponent', 'ComponentType', 'ReactElement', 'ReactNode')
  );
}

function isComponent(node, name, isReact) {
  if (ts.isClassLike(node)) {
    return node.heritageClauses?.some(
      (clause) =>
        clause.token === ts.SyntaxKind.ExtendsKeyword &&
        clause.types.some((type) => isReact(type.expression, 'Component', 'PureComponent')),
    );
  }
  let expression = node;
  let typed = isReactType(node.type, isReact);
  while (outerExpression(expression)) {
    expression = expression.parent;
    typed ||= isReactType(expression.type, isReact);
  }
  const parent = expression.parent;
  if (ts.isCallExpression(parent)) {
    return parent.arguments[0] === expression && isReact(parent.expression, 'memo', 'forwardRef');
  }
  return (
    (/^[A-Z]/.test(name) || name === 'default' || isDefaultExport(node)) &&
    (typed ||
      (ts.isVariableDeclaration(parent) && isReactType(parent.type, isReact)) ||
      rendersReact(node.body, isReact, !ts.isBlock(node.body)))
  );
}

function isClassRender(node, isReact) {
  let expression = node;
  while (outerExpression(expression)) expression = expression.parent;
  const member = ts.isPropertyDeclaration(expression.parent) ? expression.parent : node;
  return (
    (ts.isMethodDeclaration(member) || ts.isPropertyDeclaration(member)) &&
    member.name.getText() === 'render' &&
    !member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword) &&
    ts.isClassLike(member.parent) &&
    isComponent(member.parent, '', isReact)
  );
}

export function measureSource(path, source) {
  const lines = source === '' ? 0 : source.split(/\r\n|\r|\n/).length - Number(/[\r\n]$/.test(source));
  const spans = [];
  if (!scriptExtension.test(path)) return { lines, spans };

  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const isReact = reactImports(file);
  function visit(node, scope, names) {
    const callable = ts.isFunctionLike(node) && node.body;
    const classLike = ts.isClassLike(node);
    if (!callable && !classLike) {
      ts.forEachChild(node, (child) => visit(child, scope, names));
      return;
    }

    const name = spanName(node);
    // Count all occurrences in source order so a smaller sibling cannot claim an allowance.
    const occurrence = (names.get(name) ?? 0) + 1;
    names.set(name, occurrence);
    const nextScope = [...scope, occurrence === 1 ? name : `${name} (occurrence ${occurrence})`];
    const component = isComponent(node, name, isReact);
    // The React class budget covers its render method or field. Nested helpers have a function budget.
    if (component || (callable && !isClassRender(node, isReact))) {
      const start = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      const end = file.getLineAndCharacterOfPosition(node.getEnd() - 1).line + 1;
      spans.push({
        kind: component ? 'component' : 'function',
        name: nextScope.join(' > '),
        start,
        lines: end - start + 1,
      });
    }
    const nestedNames = new Map();
    ts.forEachChild(node, (child) => visit(child, nextScope, nestedNames));
  }
  visit(file, [], new Map());
  return { lines, spans };
}
