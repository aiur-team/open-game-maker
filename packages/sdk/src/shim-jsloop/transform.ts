import ts from 'typescript';

import { JSLOOP_BRIDGE_KEY } from './runtime.js';
import { JsLoopTransformer, JSLOOP_TRANSFORM_BRIDGE } from './transform-visitor.js';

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

const ROOT = '/ogm-jsloop/';

function transformModule(program: ts.Program, profile: JsLoopModuleTransform, printer: ts.Printer): string {
  const source = program.getSourceFile(ROOT + profile.path);
  if (!source) throw new Error(`JS-loop transform module missing: ${profile.path}`);
  const syntax = program.getSyntacticDiagnostics(source)[0];
  if (syntax)
    throw new Error(
      `JS-loop transform syntax ${profile.path}: ${ts.flattenDiagnosticMessageText(syntax.messageText, ' ')}`,
    );
  const count = new Map<JsLoopRewrite, number>();
  const result = ts.transform(source, [
    (context) => {
      const transformer = new JsLoopTransformer(context, source, profile, program.getTypeChecker(), count);
      return (file) => ts.visitEachChild(file, transformer.visit, context);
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
      count.size === 0
        ? ''
        : `const ${JSLOOP_TRANSFORM_BRIDGE} = globalThis[Symbol.for(${JSON.stringify(JSLOOP_BRIDGE_KEY)})];\n`;
    return prefix + printer.printFile(result.transformed[0]!);
  } finally {
    result.dispose();
  }
}

/** Resolve lexical bindings with the compiler so a user-owned parameter or import is never interposed. */
export function transformJsLoopModules(
  sources: ReadonlyMap<string, string>,
  profiles: readonly JsLoopModuleTransform[],
) {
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
    const source = sources.get(fileName.slice(ROOT.length));
    return source === undefined ? undefined : ts.createSourceFile(fileName, source, languageVersion);
  };
  const program = ts.createProgram(
    profiles.map(({ path }) => ROOT + path),
    options,
    host,
  );
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
  return new Map(profiles.map((profile) => [profile.path, transformModule(program, profile, printer)]));
}
