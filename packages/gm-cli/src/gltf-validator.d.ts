/** The Khronos glTF validator ships JavaScript with no types; this covers the part `gm assets validate` uses. */
declare module 'gltf-validator' {
  export type ValidationMessage = {
    code: string;
    message: string;
    severity: number;
    pointer?: string;
    offset?: number;
  };
  export type ValidationReport = {
    issues: {
      numErrors: number;
      numWarnings: number;
      numInfos: number;
      numHints: number;
      messages: ValidationMessage[];
    };
    info?: Record<string, unknown>;
  };
  export function validateBytes(
    data: Uint8Array,
    options?: {
      uri?: string;
      externalResourceFunction?: (uri: string) => Promise<Uint8Array>;
      writeTimestamp?: boolean;
      maxIssues?: number;
      ignoredIssues?: string[];
    },
  ): Promise<ValidationReport>;
  export function version(): string;
}
