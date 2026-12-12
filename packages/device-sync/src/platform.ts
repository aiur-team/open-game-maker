export interface DeviceFs {
  readText(path: string): string | null;
  writeAtomic(path: string, text: string, options?: { backup?: boolean }): void;
  appendText(path: string, text: string): void;
  list(dir: string): string[];
  mkdirp(dir: string): void;
  rename(from: string, to: string): void;
  remove(path: string): void;
}

export interface DevicePlatform {
  fs: DeviceFs;
  random(count: number): Uint8Array;
  now(): Date;
  clockTrusted(): boolean;
  root: string;
}

export type HttpFn = (request: {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
}) => Promise<{ status: number; body: string }>;

export function devicePath(root: string, ...parts: string[]): string {
  return [root.replace(/\/+$/, ''), ...parts].join('/');
}
