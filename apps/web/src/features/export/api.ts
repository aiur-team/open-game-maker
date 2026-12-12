import {
  exportBlockedSchema,
  exportCompatSchema,
  exportResponseSchema,
  exportsPath,
  type ExportBlocker,
  type ExportRequest,
  type ExportResponse,
} from '@ogm/contracts/handheld';
import type { ExportTarget } from '@ogm/contracts/input-profile';

import { api, apiFetch, ApiError, type ApiInit } from '../../lib/api/client';

export class ExportError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    public readonly blockers: readonly ExportBlocker[],
  ) {
    super(`Export request failed (${status})`);
    this.name = 'ExportError';
  }
}

async function request(path: string, init: ApiInit): Promise<unknown> {
  try {
    return await api<unknown>(path, init);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const { body, status } = error;
    const blocked = exportBlockedSchema.safeParse(body);
    const code =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : undefined;
    throw new ExportError(status, code, blocked.success ? blocked.data.details.blockers : []);
  }
}

export async function getCompat(gameId: string, target: ExportTarget, signal?: AbortSignal) {
  const query = new URLSearchParams({ target });
  return exportCompatSchema.parse(await request(`${exportsPath(gameId)}/compat?${query}`, { signal }));
}

export async function createExport(gameId: string, body: ExportRequest, signal?: AbortSignal) {
  return exportResponseSchema.parse(await request(exportsPath(gameId), { method: 'POST', json: body, signal }));
}

/** Use the app's authenticated API origin for the attachment, including when the response contains an absolute URL. */
export function downloadPath(result: ExportResponse) {
  return `/api/v1${exportsPath(result.gameId, result.exportId)}/download`;
}

export async function fetchExportFile(result: ExportResponse, path: string, signal?: AbortSignal): Promise<Blob> {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const response = await apiFetch(`${exportsPath(result.gameId, result.exportId)}/files/${encodedPath}`, { signal });
  if (!response.ok) throw new ExportError(response.status, undefined, []);
  return response.blob();
}
