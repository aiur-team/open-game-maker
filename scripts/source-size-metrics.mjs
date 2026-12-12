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

function spanName(node) {
  if (node.name) return node.name.getText();
  let expression = node;
  let parent = node.parent;
  let callback;
  while (ts.isParenthesizedExpression(parent) || ts.isCallExpression(parent)) {
    if (ts.isCallExpression(parent)) {
      const callee = parent.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : 'call';
      const [first] = parent.arguments;
      if (first && ts.isStringLiteralLike(first)) return `${name}(${first.getText()})`;
      const argument = parent.arguments.indexOf(expression);
      if (argument >= 0) callback ??= `${name} callback ${argument + 1}`;
    }
    expression = parent;
    parent = parent.parent;
  }
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
    return parent.name.getText();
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

function rendersReact(node, isReact) {
  if (ts.isFunctionLike(node) || ts.isClassLike(node)) return false;
  return (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node) ||
    (ts.isCallExpression(node) && isReact(node.expression, 'createElement')) ||
    ts.forEachChild(node, (child) => rendersReact(child, isReact))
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
  let argument = node;
  while (ts.isParenthesizedExpression(argument.parent)) argument = argument.parent;
  const parent = argument.parent;
  const type = ts.isVariableDeclaration(parent) ? parent.type : node.type;
  const componentType =
    type &&
    ts.isTypeReferenceNode(type) &&
    isReact(type.typeName, 'FC', 'FunctionComponent', 'ComponentType', 'ReactElement', 'ReactNode');
  return (
    (ts.isCallExpression(parent) &&
      parent.arguments[0] === argument &&
      isReact(parent.expression, 'memo', 'forwardRef')) ||
    ((/^[A-Z]/.test(name) || name === 'default' || isDefaultExport(node)) &&
      (componentType || rendersReact(node.body, isReact)))
  );
}

export function measureSource(path, source) {
  const lines = source === '' ? 0 : source.split(/\r\n|\r|\n/).length - Number(/[\r\n]$/.test(source));
  const spans = [];
  if (!scriptExtension.test(path)) return { lines, spans };

  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const isReact = reactImports(file);
  function visit(node, scope = [], inReactClass = false) {
    const callable = ts.isFunctionLike(node) && node.body;
    const classLike = ts.isClassLike(node);
    if (!callable && !classLike) {
      ts.forEachChild(node, (child) => visit(child, scope));
      return;
    }

    const name = spanName(node);
    const nextScope = [...scope, name];
    const component = isComponent(node, name, isReact);
    // The React class budget covers its render method. Other methods and nested helpers still have a function budget.
    if (component || (callable && !(inReactClass && ts.isMethodDeclaration(node) && name === 'render'))) {
      const start = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      const end = file.getLineAndCharacterOfPosition(node.getEnd() - 1).line + 1;
      spans.push({
        kind: component ? 'component' : 'function',
        name: nextScope.join(' > '),
        start,
        lines: end - start + 1,
      });
    }
    ts.forEachChild(node, (child) => visit(child, nextScope, classLike && component));
  }
  visit(file);
  return { lines, spans };
}
