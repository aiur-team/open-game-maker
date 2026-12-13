import ts from 'typescript';

import { JSLOOP_BRIDGE_KEY } from './runtime.js';

export const jsLoopRewrites = [
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'now',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'addKeyListener',
  'removeKeyListener',
  'getGamepads',
  'audioContext',
  'audioDestination',
  'audioResume',
  'storage',
  'afterDraw',
  'nativePause',
  'disabledMethod',
  'worker',
  'wallNow',
] as const;
export type JsLoopRewrite = (typeof jsLoopRewrites)[number];
export interface JsLoopModuleTransform {
  readonly path: string;
  readonly expect: Partial<Record<JsLoopRewrite, number>>;
  readonly audioReceivers?: readonly string[];
  readonly audioConstructors?: readonly string[];
  readonly draw?: string | readonly string[];
  readonly disabledMethods?: readonly string[];
  readonly wallClockMethods?: readonly string[];
  readonly workers?: Readonly<Record<string, string>>;
  readonly nativePause?: string | readonly string[];
}

const CLOCK = new Set<string>([
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
]);
const BRIDGE = '__ogmJsLoopV1';

/** Resolve lexical bindings with the compiler so a user-owned parameter or import is never interposed. */
export function transformJsLoopModules(
  sources: ReadonlyMap<string, string>,
  profiles: readonly JsLoopModuleTransform[],
) {
  const root = '/ogm-jsloop/';
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleDetection: ts.ModuleDetectionKind.Force,
    allowJs: true,
    noLib: true,
    noResolve: true,
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (fileName, languageVersion) => {
    const source = sources.get(fileName.slice(root.length));
    return source === undefined ? undefined : ts.createSourceFile(fileName, source, languageVersion);
  };
  const program = ts.createProgram(
    profiles.map(({ path }) => root + path),
    options,
    host,
  );
  const checker = program.getTypeChecker();
  const rewritten = new Map<string, string>();
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });

  for (const profile of profiles) {
    const source = program.getSourceFile(root + profile.path);
    if (!source) throw new Error(`JS-loop transform module missing: ${profile.path}`);
    const syntax = program.getSyntacticDiagnostics(source)[0];
    if (syntax)
      throw new Error(
        `JS-loop transform syntax ${profile.path}: ${ts.flattenDiagnosticMessageText(syntax.messageText, ' ')}`,
      );
    const count = new Map<JsLoopRewrite, number>();
    const match = (kind: JsLoopRewrite) => count.set(kind, (count.get(kind) ?? 0) + 1);
    const global = (node: ts.Node, name: string): boolean =>
      ts.isIdentifier(node) && node.text === name && checker.getSymbolAtLocation(node) === undefined;
    const pageGlobal = (node: ts.Node): boolean => ['window', 'globalThis', 'self'].some((name) => global(node, name));
    const globalMember = (node: ts.Expression, name: string): boolean =>
      global(node, name) ||
      (ts.isPropertyAccessExpression(node) && pageGlobal(node.expression) && node.name.text === name);
    const property = (node: ts.Expression, object: string, member: string): boolean =>
      ts.isPropertyAccessExpression(node) && globalMember(node.expression, object) && node.name.text === member;
    const fail = (node: ts.Node, message: string): never => {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      throw new Error(`JS-loop transform ${profile.path}:${line + 1}: ${message}`);
    };

    const result = ts.transform(source, [
      (context) => {
        const f = context.factory;
        const bridge = (...members: string[]): ts.Expression =>
          members.reduce<ts.Expression>(
            (expr, member) => f.createPropertyAccessExpression(expr, member),
            f.createIdentifier(BRIDGE),
          );
        function methodId(node: ts.Node): string | undefined {
          const parent = node.parent;
          if (
            ts.isMethodDeclaration(node) &&
            ts.isClassDeclaration(parent) &&
            parent.name &&
            ts.isIdentifier(node.name)
          ) {
            return `${parent.name.text}.${node.name.text}`;
          }
          return undefined;
        }
        function isWallClock(node: ts.Node): boolean {
          for (let parent = node.parent; parent; parent = parent.parent) {
            const method = methodId(parent);
            if (method && profile.wallClockMethods?.includes(method)) return true;
          }
          return false;
        }
        const nativePause = typeof profile.nativePause === 'string' ? [profile.nativePause] : profile.nativePause;
        function visit(node: ts.Node): ts.VisitResult<ts.Node> {
          if (ts.isMethodDeclaration(node) && profile.disabledMethods?.includes(methodId(node) ?? '')) {
            match('disabledMethod');
            return f.updateMethodDeclaration(
              node,
              node.modifiers,
              node.asteriskToken,
              node.name,
              node.questionToken,
              node.typeParameters,
              node.parameters,
              node.type,
              f.createBlock([], false),
            );
          }
          if (ts.isIdentifier(node) && node.text === BRIDGE) fail(node, `reserved name ${BRIDGE}`);
          if ((ts.isExpression(node) || ts.isIfStatement(node)) && nativePause?.includes(node.getText(source))) {
            match('nativePause');
            return ts.isIfStatement(node) ? f.createEmptyStatement() : f.createFalse();
          }
          if (ts.isCallExpression(node)) {
            const target = node.expression;
            const arguments_ = () => node.arguments.map((argument) => ts.visitNode(argument, visit, ts.isExpression)!);
            const call = (kind: JsLoopRewrite, callee: ts.Expression, args = arguments_()) => {
              if (ts.isOptionalChain(node)) fail(node, `optional ${kind} is unsupported`);
              match(kind);
              return f.createCallExpression(callee, undefined, args);
            };
            const clock = [...CLOCK].find((name) => globalMember(target, name));
            if (clock)
              return call(clock as JsLoopRewrite, bridge('clock', clock.startsWith('clear') ? 'clearTimer' : clock));
            if (property(target, 'performance', 'now')) {
              if (!isWallClock(node)) return call('now', bridge('clock', 'now'));
              match('wallNow');
              return node;
            }
            if (property(target, 'navigator', 'getGamepads'))
              return call('getGamepads', bridge('input', 'getGamepads'));
            const first = node.arguments[0];
            if (first && ts.isStringLiteral(first) && ['keydown', 'keyup'].includes(first.text)) {
              if (globalMember(target, 'addEventListener'))
                return call('addKeyListener', bridge('input', 'addKeyListener'));
              if (globalMember(target, 'removeEventListener'))
                return call('removeKeyListener', bridge('input', 'removeKeyListener'));
              if (
                property(target, 'document', 'addEventListener') ||
                property(target, 'document', 'removeEventListener')
              ) {
                fail(node, 'keyboard listeners must use the staged window binding');
              }
            }
            if (
              ts.isPropertyAccessExpression(target) &&
              target.name.text === 'resume' &&
              profile.audioReceivers?.includes(target.expression.getText(source))
            ) {
              return call('audioResume', bridge('audio', 'resume'), [
                ts.visitNode(target.expression, visit, ts.isExpression)!,
              ]);
            }
            if (
              typeof profile.draw === 'string'
                ? target.getText(source) === profile.draw
                : profile.draw?.includes(target.getText(source))
            ) {
              const render = f.updateCallExpression(node, node.expression, node.typeArguments, arguments_());
              return call('afterDraw', bridge('afterDraw'), [
                f.createArrowFunction(undefined, undefined, [], undefined, undefined, render),
              ]);
            }
            if (
              ts.isPropertyAccessExpression(target) &&
              target.name.text === 'register' &&
              property(target.expression, 'navigator', 'serviceWorker')
            ) {
              fail(node, 'service workers are unsupported in staged modules');
            }
          }
          if (ts.isNewExpression(node) && globalMember(node.expression, 'Worker')) {
            const [target, options] = node.arguments ?? [];
            if (!target || !ts.isNewExpression(target) || !globalMember(target.expression, 'URL')) {
              return fail(node, 'workers require a declared module URL');
            }
            const [entry, base] = target.arguments ?? [];
            const id =
              entry && ts.isStringLiteral(entry) && profile.workers && Object.hasOwn(profile.workers, entry.text)
                ? profile.workers[entry.text]
                : undefined;
            if (
              !id ||
              !entry ||
              !ts.isStringLiteral(entry) ||
              !/^(\.\/|\.\.\/)/u.test(entry.text) ||
              !base ||
              !ts.isPropertyAccessExpression(base) ||
              base.name.text !== 'url' ||
              !ts.isMetaProperty(base.expression) ||
              base.expression.keywordToken !== ts.SyntaxKind.ImportKeyword ||
              target.arguments?.length !== 2
            ) {
              return fail(node, 'workers require an exact declared relative entry and import.meta.url');
            }
            const type = options && ts.isObjectLiteralExpression(options) ? options.properties[0] : undefined;
            if (
              node.arguments?.length !== 2 ||
              !options ||
              !ts.isObjectLiteralExpression(options) ||
              options.properties.length !== 1 ||
              !type ||
              !ts.isPropertyAssignment(type) ||
              (!ts.isIdentifier(type.name) && !ts.isStringLiteral(type.name)) ||
              type.name.text !== 'type' ||
              !ts.isStringLiteral(type.initializer) ||
              type.initializer.text !== 'module'
            ) {
              return fail(node, 'workers require the literal options { type: "module" }');
            }
            match('worker');
            return f.createCallExpression(bridge('worker'), undefined, [f.createStringLiteral(id)]);
          }
          if (
            ts.isNewExpression(node) &&
            (globalMember(node.expression, 'AudioContext') ||
              globalMember(node.expression, 'webkitAudioContext') ||
              profile.audioConstructors?.includes(node.expression.getText(source)))
          ) {
            match('audioContext');
            return f.createCallExpression(
              bridge('audio', 'context'),
              undefined,
              node.arguments?.map((argument) => ts.visitNode(argument, visit, ts.isExpression)!),
            );
          }
          if (
            ts.isExpression(node) &&
            property(node, 'navigator', 'getGamepads') &&
            ts.isConditionalExpression(node.parent) &&
            node.parent.condition === node
          ) {
            match('getGamepads');
            return bridge('input', 'getGamepads');
          }
          if (
            ts.isPropertyAccessExpression(node) &&
            node.name.text === 'destination' &&
            profile.audioReceivers?.includes(node.expression.getText(source))
          ) {
            if (ts.isOptionalChain(node)) fail(node, 'optional audioDestination is unsupported');
            match('audioDestination');
            return f.createCallExpression(bridge('audio', 'destination'), undefined, [
              ts.visitNode(node.expression, visit, ts.isExpression)!,
            ]);
          }
          if (
            ts.isExpression(node) &&
            globalMember(node, 'localStorage') &&
            !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
            !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
          ) {
            match('storage');
            return bridge('storage');
          }
          if (
            ts.isElementAccessExpression(node) &&
            (pageGlobal(node.expression) ||
              globalMember(node.expression, 'performance') ||
              globalMember(node.expression, 'navigator')) &&
            ts.isStringLiteral(node.argumentExpression) &&
            [
              ...CLOCK,
              'now',
              'getGamepads',
              'localStorage',
              'AudioContext',
              'webkitAudioContext',
              'serviceWorker',
            ].includes(node.argumentExpression.text)
          ) {
            fail(node, `computed access to ${node.argumentExpression.text} is unsupported`);
          }
          if (
            ts.isExpression(node) &&
            ([...CLOCK].some((name) => globalMember(node, name)) ||
              property(node, 'performance', 'now') ||
              property(node, 'navigator', 'getGamepads')) &&
            !(ts.isCallExpression(node.parent) && node.parent.expression === node) &&
            !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          ) {
            fail(node, 'indirect clock or gamepad call is unsupported');
          }
          return ts.visitEachChild(node, visit, context);
        }
        return (file) => ts.visitEachChild(file, visit, context);
      },
    ]);
    try {
      for (const kind of jsLoopRewrites) {
        const expected = profile.expect[kind] ?? 0;
        const actual = count.get(kind) ?? 0;
        if (expected !== actual)
          throw new Error(`JS-loop transform ${profile.path}: ${kind} expected ${expected} sites, found ${actual}`);
      }
      const prefix =
        count.size === 0 ? '' : `const ${BRIDGE} = globalThis[Symbol.for(${JSON.stringify(JSLOOP_BRIDGE_KEY)})];\n`;
      rewritten.set(profile.path, prefix + printer.printFile(result.transformed[0]!));
    } finally {
      result.dispose();
    }
  }
  return rewritten;
}
