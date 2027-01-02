import { join, relative } from 'node:path';

import ts from 'typescript';

/** One request in the app's code. `*` stands for a part that only the running app knows. */
export type AppRequest = { file: string; method: string; path: string };

const repo = join(import.meta.dirname, '../../..');
const web = join(repo, 'apps/web');
const src = join(web, 'src');
/** The functions of the app that send a request, and what each puts before the path it gets. */
const SENDERS: Readonly<Record<string, string>> = {
  api: '/api/v1',
  apiFetch: '/api/v1',
  optionalApi: '/api/v1',
  sse: '/api/v1',
  apiUrl: '',
};
const SENDER_FILES = ['lib/api/client.ts', 'lib/api/origin.ts'];
const UNKNOWN = '*';
const isTest = (file: string) => /\.(?:test|testing)\b|\/test\//u.test(file);

type Values = ReadonlyMap<ts.Symbol, readonly string[]>;
/** A function that passes one of its parameters on as a path. */
type Sender = { prefix: string; parameter: number; init?: number; methods?: readonly string[] };

/** Reads the app's code without running it. */
class AppReader {
  private readonly checker: ts.TypeChecker;
  private readonly sources: ts.SourceFile[];
  private readonly calls: ts.CallExpression[] = [];
  private readonly callsOf = new Map<ts.Symbol, ts.CallExpression[]>();
  private readonly senders = new Map<ts.Symbol, Sender>();
  readonly requests = new Map<string, AppRequest>();
  readonly unread = new Set<string>();

  constructor() {
    const config = ts.getParsedCommandLineOfConfigFile(join(web, 'tsconfig.json'), undefined, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (problem) => {
        throw new Error(ts.flattenDiagnosticMessageText(problem.messageText, '\n'));
      },
    })!;
    const files = config.fileNames.filter((file) => file.startsWith(`${src}/`) && !isTest(file));
    /* The sources of the contracts, because their path helpers are read too, and a fresh checkout has no build. */
    const contracts = {
      '@ogm/contracts': [`${repo}/packages/contracts/src/index.ts`],
      '@ogm/contracts/*': [`${repo}/packages/contracts/src/*`],
    };
    const program = ts.createProgram(files, {
      ...config.options,
      types: [],
      paths: { ...config.options.paths, ...contracts },
    });
    this.checker = program.getTypeChecker();
    this.sources = program.getSourceFiles().filter(({ fileName }) => files.includes(fileName));
    this.collect();
    this.lookAside();
    this.follow();
    /* Again, for the functions that became senders on the way. */
    this.lookAside();
  }

  private lookAside(): void {
    for (const source of this.sources) {
      const file = relative(src, source.fileName);
      if (!SENDER_FILES.includes(file)) this.aside(source, file);
    }
  }

  /** Every call in the app, and the senders it starts from. */
  private collect(): void {
    for (const file of this.sources) {
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          this.calls.push(node);
          const symbol = this.symbolOf(
            ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression,
          );
          if (symbol) this.callsOf.set(symbol, [...(this.callsOf.get(symbol) ?? []), node]);
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
      if (!SENDER_FILES.includes(relative(src, file.fileName))) continue;
      for (const symbol of this.checker.getExportsOfModule(this.checker.getSymbolAtLocation(file)!)) {
        const prefix = SENDERS[symbol.name];
        if (prefix !== undefined)
          this.senders.set(symbol, { prefix, parameter: 0, init: symbol.name === 'apiUrl' ? undefined : 1 });
      }
    }
  }

  /** What goes around the senders: one of them given away as a value, and an address of the API outside them. */
  private aside(node: ts.Node, file: string): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isCallExpression(node) && this.senders.has(this.symbolOf(node.expression) as ts.Symbol)) {
      node.arguments.slice(1).forEach((part) => this.aside(part, file));
      return;
    }
    const ownName = (node.parent as ts.NamedDeclaration | undefined)?.name === node;
    const sender = ts.isIdentifier(node) && !ownName ? this.senders.get(this.symbolOf(node) as ts.Symbol) : undefined;
    if (sender) {
      const { parent } = node;
      /* `request = api` as a default: whoever calls `request` sends. */
      const symbol = ts.isParameter(parent) && parent.initializer === node ? this.symbolOf(parent.name) : undefined;
      if (symbol) this.senders.set(symbol, sender);
      else this.unread.add(`${file}: ${parent.getText().split('\n')[0]}`);
    }
    const texts = ts.isTemplateExpression(node)
      ? [node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)]
      : [ts.isStringLiteralLike(node) ? node.text : ''];
    if (texts.some((text) => /^\/(?:api|blobs)\//u.test(text)))
      this.unread.add(`${file}: ${node.getText().split('\n')[0]}`);
    ts.forEachChild(node, (part) => this.aside(part, file));
  }

  /** A function that gets its path from its caller becomes a sender itself, so its callers are read in the next round. */
  private follow(): void {
    const done = new Set<string>();
    for (let known = 0; known !== this.senders.size;) {
      known = this.senders.size;
      for (const call of this.calls) {
        const symbol = this.symbolOf(
          ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression,
        );
        const sender = symbol && this.senders.get(symbol);
        const file = relative(src, call.getSourceFile().fileName);
        const key = `${file}:${call.pos}`;
        if (!sender || SENDER_FILES.includes(file) || done.has(key)) continue;
        done.add(key);
        this.take(call, sender, file);
      }
    }
  }

  /** Add the requests of one call of a sender, or make the function around it a sender. */
  private take(call: ts.CallExpression, sender: Sender, file: string): void {
    const argument = call.arguments[sender.parameter];
    const given = argument && ts.isNonNullExpression(argument) ? argument.expression : argument;
    const passed = given && ts.isIdentifier(given) ? this.symbolOf(given)?.valueDeclaration : undefined;
    if (passed && ts.isParameter(passed)) {
      const from = passed.parent;
      const name = ts.isFunctionDeclaration(from)
        ? from.name
        : ts.isVariableDeclaration(from.parent) && from.parent.name;
      const wrapper = name && this.symbolOf(name);
      if (wrapper) {
        const parameter = from.parameters.indexOf(passed);
        this.senders.set(wrapper, { prefix: sender.prefix, parameter, ...this.passedInit(call, sender, from) });
        return;
      }
    }
    const texts = [false, true].map((callers) => this.read(argument, new Map(), callers));
    for (const text of texts.find((found) => found.every((one) => one === '' || one.startsWith('/'))) ?? texts[1]!) {
      const path = text.split(/[?&]/u)[0]!;
      if (path === '') continue;
      if (!path.startsWith('/') || path === '/api/v1' || /[^/]\*/u.test(path))
        this.unread.add(`${file}: ${argument?.getText() ?? ''}`);
      else
        for (const method of this.methodsIn(call, sender)) {
          const request = { file, method, path: sender.prefix + path };
          this.requests.set(JSON.stringify(request), request);
        }
    }
  }

  private symbolOf(node: ts.Node): ts.Symbol | undefined {
    const symbol =
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
        : this.checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol;
  }
  private functionOf(symbol: ts.Symbol | undefined): ts.SignatureDeclaration | undefined {
    const declared = symbol?.valueDeclaration;
    if (!declared) return undefined;
    if (ts.isFunctionDeclaration(declared)) return declared;
    const value =
      ts.isVariableDeclaration(declared) || ts.isPropertyAssignment(declared) ? declared.initializer : undefined;
    return value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) ? value : undefined;
  }

  /** Whether `id ? …` or `id === undefined ? …` holds in a helper, by what its caller left out. */
  private isGiven(condition: ts.Expression, known: Values): boolean | undefined {
    const isNot =
      ts.isBinaryExpression(condition) && condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken;
    if (isNot && condition.right.getText() !== 'undefined') return undefined;
    const asked = isNot ? condition.left : condition;
    const symbol = ts.isIdentifier(asked) ? this.symbolOf(asked) : undefined;
    const given = symbol && known.get(symbol);
    return given && (given.length === 0) === isNot;
  }
  /** What the callers of a function give for one of its parameters. */
  private givenFor(parameter: ts.ParameterDeclaration): (ts.Expression | undefined)[] {
    const from = parameter.parent;
    const name = ts.isFunctionDeclaration(from) ? from.name : ts.isVariableDeclaration(from.parent) && from.parent.name;
    const symbol = name && this.symbolOf(name);
    return ((symbol && this.callsOf.get(symbol)) || []).map(
      (call) => call.arguments[from.parameters.indexOf(parameter)],
    );
  }

  /** What an expression can be, as texts with `*` for the unknown parts. `callers` also asks who calls the function. */
  private read(node: ts.Expression | undefined, known: Values, callers: boolean, depth = 0): readonly string[] {
    if (!node || depth > 12) return [UNKNOWN];
    const next = (part: ts.Expression | undefined, values = known) => this.read(part, values, callers, depth + 1);
    const joined = (left: readonly string[], right: readonly string[]) => [
      ...new Set(left.flatMap((a) => right.map((b) => a + b))),
    ];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isIdentifier(node) && node.text === 'undefined') return [];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
      return next(node.expression);
    if (ts.isTemplateExpression(node))
      return node.templateSpans.reduce<readonly string[]>(
        (text, span) => joined(joined(text, next(span.expression)), [span.literal.text]),
        [node.head.text],
      );
    if (ts.isConditionalExpression(node)) {
      const given = this.isGiven(node.condition, known);
      if (given !== undefined) return next(given ? node.whenTrue : node.whenFalse);
      return [...new Set([...next(node.whenTrue), ...next(node.whenFalse)])];
    }
    if (ts.isBinaryExpression(node)) {
      const { kind } = node.operatorToken;
      if (kind === ts.SyntaxKind.PlusToken) return joined(next(node.left), next(node.right));
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return next(node.right);
      if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken)
        return [...new Set([...next(node.left), ...next(node.right)])];
    }
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) return this.readName(node, known, callers, depth);
    if (ts.isCallExpression(node)) return this.readCall(node, known, callers, depth);
    return [UNKNOWN];
  }

  private readName(
    node: ts.Identifier | ts.PropertyAccessExpression,
    known: Values,
    callers: boolean,
    depth: number,
  ): readonly string[] {
    const next = (part: ts.Expression | undefined, values = known) => this.read(part, values, callers, depth + 1);
    const symbol = this.symbolOf(ts.isIdentifier(node) ? node : node.name);
    const given = symbol && known.get(symbol);
    if (given) return given.length > 0 ? given : [''];
    const declared = symbol?.valueDeclaration;
    if (!declared) return [UNKNOWN];
    if (ts.isShorthandPropertyAssignment(declared)) return next(declared.name);
    if (ts.isPropertyAssignment(declared)) return next(declared.initializer);
    /* A `let` can hold something else by the time it is sent. */
    const isConst = (ts.getCombinedNodeFlags(declared) & ts.NodeFlags.Const) !== 0;
    if (isConst && ts.isVariableDeclaration(declared) && ts.isIdentifier(declared.name) && declared.initializer)
      return next(declared.initializer);
    if (callers && ts.isParameter(declared)) {
      const given = this.givenFor(declared).flatMap((part) => (part ? next(part, new Map()) : []));
      if (given.length > 0) return [...new Set(given)];
    }
    return [UNKNOWN];
  }

  /** What a helper gives for these arguments. */
  private readCall(node: ts.CallExpression, known: Values, callers: boolean, depth: number): readonly string[] {
    const next = (part: ts.Expression | undefined, values = known) => this.read(part, values, callers, depth + 1);
    const callee = node.expression;
    const called = this.functionOf(this.symbolOf(ts.isPropertyAccessExpression(callee) ? callee.name : callee));
    const body = called && (called as ts.FunctionLikeDeclaration).body;
    /* `useMemo(() => path, …)` gives what its function gives. */
    const [inner] = node.arguments;
    if (ts.isIdentifier(callee) && callee.text === 'useMemo' && inner && ts.isArrowFunction(inner))
      return ts.isBlock(inner.body) ? [UNKNOWN] : next(inner.body);
    if (!body) return [UNKNOWN];
    const values = new Map(known);
    called.parameters.forEach((parameter, at) => {
      const symbol = ts.isIdentifier(parameter.name) && this.symbolOf(parameter.name);
      const given = node.arguments[at] ?? parameter.initializer;
      if (symbol) values.set(symbol, given ? next(given) : []);
    });
    if (!ts.isBlock(body)) return next(body, values);
    const returned: string[] = [];
    const visit = (part: ts.Node): void => {
      if (ts.isFunctionLike(part)) return;
      if (ts.isReturnStatement(part) && part.expression) returned.push(...next(part.expression, values));
      ts.forEachChild(part, visit);
    };
    visit(body);
    return returned.length > 0 ? [...new Set(returned)] : [UNKNOWN];
  }

  /** `method: undefined` sends a GET. */
  private methodNames(name: ts.Expression): readonly string[] {
    if (name.getText() === 'undefined') return ['GET'];
    if (ts.isConditionalExpression(name))
      return [...this.methodNames(name.whenTrue), ...this.methodNames(name.whenFalse)];
    return this.read(name, new Map(), true);
  }
  private methodsOf(init: ts.Expression | undefined, depth = 0): readonly string[] {
    if (!init || init.getText() === 'undefined') return ['GET'];
    if (depth > 4) return [UNKNOWN];
    if (ts.isIdentifier(init)) {
      const declared = this.symbolOf(init)?.valueDeclaration;
      if (declared && ts.isVariableDeclaration(declared) && declared.initializer)
        return this.methodsOf(declared.initializer, depth + 1);
      const given = declared && ts.isParameter(declared) ? this.givenFor(declared) : [];
      return given.length > 0 ? [...new Set(given.flatMap((part) => this.methodsOf(part, depth + 1)))] : [UNKNOWN];
    }
    if (ts.isParenthesizedExpression(init)) return this.methodsOf(init.expression, depth + 1);
    if (ts.isConditionalExpression(init))
      return [...new Set([init.whenTrue, init.whenFalse].flatMap((part) => this.methodsOf(part, depth + 1)))];
    /* `...(ready && { … })` */
    if (ts.isBinaryExpression(init)) return this.methodsOf(init.right, depth + 1);
    if (!ts.isObjectLiteralExpression(init)) return [UNKNOWN];
    let methods: readonly string[] = ['GET'];
    for (const property of init.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = this.methodsOf(property.expression, depth + 1);
        if (spread.join() !== 'GET') methods = spread;
      } else if (property.name?.getText() === 'method')
        methods = ts.isPropertyAssignment(property) ? this.methodNames(property.initializer) : [UNKNOWN];
    }
    return methods;
  }
  /** The options of a request: an argument of the sender, or for an address of the API, of the `fetch` around it. */
  private initOf(call: ts.CallExpression, sender: Sender): ts.Expression | 'unknown' | undefined {
    if (sender.init !== undefined) return call.arguments[sender.init];
    const { parent } = call;
    if (!ts.isCallExpression(parent) || !/^(?:window\.|globalThis\.)?fetch$/u.test(parent.expression.getText()))
      return 'unknown';
    return parent.arguments[1];
  }
  private methodsIn(call: ts.CallExpression, sender: Sender): readonly string[] {
    const init = this.initOf(call, sender);
    return sender.methods ?? (init === 'unknown' ? [UNKNOWN] : this.methodsOf(init));
  }
  /** Where a function that passes its caller's path on gets the options from: a parameter, or what it always sends. */
  private passedInit(call: ts.CallExpression, sender: Sender, from: ts.SignatureDeclaration): Partial<Sender> {
    const init = this.initOf(call, sender);
    const names = (part: typeof init): string[] => {
      if (!part || part === 'unknown') return [];
      if (ts.isIdentifier(part)) return [part.text];
      if (!ts.isObjectLiteralExpression(part) || part.properties.some(({ name }) => name?.getText() === 'method'))
        return [];
      return part.properties.flatMap((property) => (ts.isSpreadAssignment(property) ? names(property.expression) : []));
    };
    const at = from.parameters.findIndex(({ name }) => names(init).includes(name.getText()));
    return !sender.methods && at >= 0 ? { init: at } : { methods: this.methodsIn(call, sender) };
  }
}

/**
 * Every request of the app to the API. Follows constants, helpers that build a path, and functions that get the path from
 * their caller. `unread` names the places where the path stays unknown.
 */
export function appRequests(): { requests: AppRequest[]; unread: string[] } {
  const { requests, unread } = new AppReader();
  return { requests: [...requests.values()], unread: [...unread].sort() };
}
