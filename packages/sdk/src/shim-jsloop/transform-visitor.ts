import ts from 'typescript';

import type { JsLoopModuleTransform, JsLoopRewrite } from './transform.js';

const CLOCK = new Set<string>([
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
]);
export const JSLOOP_TRANSFORM_BRIDGE = '__ogmJsLoopV1';

export class JsLoopTransformer {
  private readonly nativePause: readonly string[] | undefined;

  constructor(
    private readonly context: ts.TransformationContext,
    private readonly source: ts.SourceFile,
    private readonly profile: JsLoopModuleTransform,
    private readonly checker: ts.TypeChecker,
    private readonly count: Map<JsLoopRewrite, number>,
  ) {
    this.nativePause = typeof profile.nativePause === 'string' ? [profile.nativePause] : profile.nativePause;
  }

  private match(kind: JsLoopRewrite): void {
    this.count.set(kind, (this.count.get(kind) ?? 0) + 1);
  }

  private global(node: ts.Node, name: string): boolean {
    return ts.isIdentifier(node) && node.text === name && this.checker.getSymbolAtLocation(node) === undefined;
  }

  private pageGlobal(node: ts.Node): boolean {
    return ['window', 'globalThis', 'self'].some((name) => this.global(node, name));
  }

  private globalMember(node: ts.Expression, name: string): boolean {
    return (
      this.global(node, name) ||
      (ts.isPropertyAccessExpression(node) && this.pageGlobal(node.expression) && node.name.text === name)
    );
  }

  private property(node: ts.Expression, object: string, member: string): boolean {
    return (
      ts.isPropertyAccessExpression(node) && this.globalMember(node.expression, object) && node.name.text === member
    );
  }

  private fail(node: ts.Node, message: string): never {
    const { line } = this.source.getLineAndCharacterOfPosition(node.getStart(this.source));
    throw new Error(`JS-loop transform ${this.profile.path}:${line + 1}: ${message}`);
  }

  private bridge(...members: string[]): ts.Expression {
    const f = this.context.factory;
    return members.reduce<ts.Expression>(
      (expr, member) => f.createPropertyAccessExpression(expr, member),
      f.createIdentifier(JSLOOP_TRANSFORM_BRIDGE),
    );
  }

  private methodId(node: ts.Node): string | undefined {
    const parent = node.parent;
    if (ts.isMethodDeclaration(node) && ts.isClassDeclaration(parent) && parent.name && ts.isIdentifier(node.name)) {
      return `${parent.name.text}.${node.name.text}`;
    }
    return undefined;
  }

  private isWallClock(node: ts.Node): boolean {
    for (let parent = node.parent; parent; parent = parent.parent) {
      const method = this.methodId(parent);
      if (method && this.profile.wallClockMethods?.includes(method)) return true;
    }
    return false;
  }

  readonly visit = (node: ts.Node): ts.VisitResult<ts.Node> => {
    const f = this.context.factory;
    if (ts.isMethodDeclaration(node) && this.profile.disabledMethods?.includes(this.methodId(node) ?? '')) {
      this.match('disabledMethod');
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
    if (ts.isIdentifier(node) && node.text === JSLOOP_TRANSFORM_BRIDGE) {
      this.fail(node, `reserved name ${JSLOOP_TRANSFORM_BRIDGE}`);
    }
    if ((ts.isExpression(node) || ts.isIfStatement(node)) && this.nativePause?.includes(node.getText(this.source))) {
      this.match('nativePause');
      return ts.isIfStatement(node) ? f.createEmptyStatement() : f.createFalse();
    }
    const rewritten = ts.isCallExpression(node)
      ? this.visitCall(node)
      : ts.isNewExpression(node)
        ? this.visitNew(node)
        : undefined;
    if (rewritten) return rewritten;
    const expression = this.visitExpression(node);
    return expression ?? ts.visitEachChild(node, this.visit, this.context);
  };

  private visitCall(node: ts.CallExpression): ts.Node | undefined {
    const f = this.context.factory;
    const target = node.expression;
    const arguments_ = () => node.arguments.map((argument) => ts.visitNode(argument, this.visit, ts.isExpression)!);
    const call = (kind: JsLoopRewrite, callee: ts.Expression, args = arguments_()) => {
      if (ts.isOptionalChain(node)) this.fail(node, `optional ${kind} is unsupported`);
      this.match(kind);
      return f.createCallExpression(callee, undefined, args);
    };
    const clock = [...CLOCK].find((name) => this.globalMember(target, name));
    if (clock)
      return call(clock as JsLoopRewrite, this.bridge('clock', clock.startsWith('clear') ? 'clearTimer' : clock));
    if (this.property(target, 'performance', 'now')) {
      if (!this.isWallClock(node)) return call('now', this.bridge('clock', 'now'));
      this.match('wallNow');
      return node;
    }
    if (this.property(target, 'navigator', 'getGamepads'))
      return call('getGamepads', this.bridge('input', 'getGamepads'));
    const first = node.arguments[0];
    if (first && ts.isStringLiteral(first) && ['keydown', 'keyup'].includes(first.text)) {
      if (this.globalMember(target, 'addEventListener'))
        return call('addKeyListener', this.bridge('input', 'addKeyListener'));
      if (this.globalMember(target, 'removeEventListener'))
        return call('removeKeyListener', this.bridge('input', 'removeKeyListener'));
      if (
        this.property(target, 'document', 'addEventListener') ||
        this.property(target, 'document', 'removeEventListener')
      ) {
        this.fail(node, 'keyboard listeners must use the staged window binding');
      }
    }
    if (
      ts.isPropertyAccessExpression(target) &&
      target.name.text === 'resume' &&
      this.profile.audioReceivers?.includes(target.expression.getText(this.source))
    ) {
      return call('audioResume', this.bridge('audio', 'resume'), [
        ts.visitNode(target.expression, this.visit, ts.isExpression)!,
      ]);
    }
    if (
      typeof this.profile.draw === 'string'
        ? target.getText(this.source) === this.profile.draw
        : this.profile.draw?.includes(target.getText(this.source))
    ) {
      const render = f.updateCallExpression(node, node.expression, node.typeArguments, arguments_());
      return call('afterDraw', this.bridge('afterDraw'), [
        f.createArrowFunction(undefined, undefined, [], undefined, undefined, render),
      ]);
    }
    if (
      ts.isPropertyAccessExpression(target) &&
      target.name.text === 'register' &&
      this.property(target.expression, 'navigator', 'serviceWorker')
    ) {
      this.fail(node, 'service workers are unsupported in staged modules');
    }
    return undefined;
  }

  private visitNew(node: ts.NewExpression): ts.Node | undefined {
    const f = this.context.factory;
    if (this.globalMember(node.expression, 'Worker')) {
      const [target, options] = node.arguments ?? [];
      if (!target || !ts.isNewExpression(target) || !this.globalMember(target.expression, 'URL')) {
        return this.fail(node, 'workers require a declared module URL');
      }
      const [entry, base] = target.arguments ?? [];
      const id =
        entry && ts.isStringLiteral(entry) && this.profile.workers && Object.hasOwn(this.profile.workers, entry.text)
          ? this.profile.workers[entry.text]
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
        return this.fail(node, 'workers require an exact declared relative entry and import.meta.url');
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
        return this.fail(node, 'workers require the literal options { type: "module" }');
      }
      this.match('worker');
      return f.createCallExpression(this.bridge('worker'), undefined, [f.createStringLiteral(id)]);
    }
    if (
      this.globalMember(node.expression, 'AudioContext') ||
      this.globalMember(node.expression, 'webkitAudioContext') ||
      this.profile.audioConstructors?.includes(node.expression.getText(this.source))
    ) {
      this.match('audioContext');
      return f.createCallExpression(
        this.bridge('audio', 'context'),
        undefined,
        node.arguments?.map((argument) => ts.visitNode(argument, this.visit, ts.isExpression)!),
      );
    }
    return undefined;
  }

  private visitExpression(node: ts.Node): ts.Node | undefined {
    const f = this.context.factory;
    if (
      ts.isExpression(node) &&
      this.property(node, 'navigator', 'getGamepads') &&
      ts.isConditionalExpression(node.parent) &&
      node.parent.condition === node
    ) {
      this.match('getGamepads');
      return this.bridge('input', 'getGamepads');
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'destination' &&
      this.profile.audioReceivers?.includes(node.expression.getText(this.source))
    ) {
      if (ts.isOptionalChain(node)) this.fail(node, 'optional audioDestination is unsupported');
      this.match('audioDestination');
      return f.createCallExpression(this.bridge('audio', 'destination'), undefined, [
        ts.visitNode(node.expression, this.visit, ts.isExpression)!,
      ]);
    }
    if (
      ts.isExpression(node) &&
      this.globalMember(node, 'localStorage') &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    ) {
      this.match('storage');
      return this.bridge('storage');
    }
    if (
      ts.isElementAccessExpression(node) &&
      (this.pageGlobal(node.expression) ||
        this.globalMember(node.expression, 'performance') ||
        this.globalMember(node.expression, 'navigator')) &&
      ts.isStringLiteral(node.argumentExpression) &&
      [...CLOCK, 'now', 'getGamepads', 'localStorage', 'AudioContext', 'webkitAudioContext', 'serviceWorker'].includes(
        node.argumentExpression.text,
      )
    ) {
      this.fail(node, `computed access to ${node.argumentExpression.text} is unsupported`);
    }
    if (
      ts.isExpression(node) &&
      ([...CLOCK].some((name) => this.globalMember(node, name)) ||
        this.property(node, 'performance', 'now') ||
        this.property(node, 'navigator', 'getGamepads')) &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    ) {
      this.fail(node, 'indirect clock or gamepad call is unsupported');
    }
    return undefined;
  }
}
