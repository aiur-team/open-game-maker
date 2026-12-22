import { CommandScopeSchema, ControlResultSchema, parseContract } from './schemas.js';

// The part of the client's authenticated fetch these reads use.
type FetchResponse = (
  method: string,
  path: string,
  request?: { body?: unknown; write?: boolean; supervisor?: boolean; bearer?: string; signal?: AbortSignal },
) => Promise<{ body: unknown }>;

export type BuildOrderScope = { kind: 'feature' | 'epic'; key: string };

// Kept separately until a host route can resolve a game's authoritative Aiur scope.
export interface AiurBuildOrderClient {
  buildOrderFeatures(signal?: AbortSignal): Promise<string[]>;
  scopedBuildOrder(principal: string, scope: BuildOrderScope, signal?: AbortSignal): Promise<unknown>;
}

export type BuildActivityRead =
  | { resource: 'snapshot'; limit?: string }
  | { resource: 'history'; cursor: string; limit?: string }
  | { resource: 'build-order'; root?: string };

export interface AiurBuildActivityClient {
  // Reads Aiur's Build Activity projection for exactly `members` of one repository.
  buildActivity(
    principal: string,
    scope: { repository: string; members: string[] },
    read: BuildActivityRead,
    signal?: AbortSignal,
  ): Promise<unknown>;
}

// The reads behind the build views, over the client's authenticated fetch.
export function buildViews(fetchResponse: FetchResponse): AiurBuildOrderClient & AiurBuildActivityClient {
  return {
    async buildOrderFeatures(signal) {
      const { body } = await fetchResponse('POST', '/api/v1/control', {
        body: {
          contract: 'aiur.control.call',
          contract_version: 1,
          expression: 'Aiur.AgentControlCLI.feature(op: :show, json: true)',
          max_scope: 'read',
        },
        write: true,
        signal,
      });
      const result = parseContract(ControlResultSchema, body);
      if (typeof result.output !== 'string') throw new Error('aiur_feature_registry_invalid');
      const line = result.output.split('\n').find((value) => value.trimStart().startsWith('{'));
      const listing: unknown = JSON.parse(line ?? 'null');
      if (!listing || typeof listing !== 'object' || !('features' in listing) || !Array.isArray(listing.features))
        throw new Error('aiur_feature_registry_invalid');
      const keys: string[] = [];
      for (const feature of listing.features) {
        if (
          !feature ||
          typeof feature !== 'object' ||
          !('key' in feature) ||
          typeof feature.key !== 'string' ||
          !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(feature.key)
        )
          throw new Error('aiur_feature_registry_invalid');
        keys.push(feature.key);
      }
      return keys;
    },
    async scopedBuildOrder(principal, scope, signal) {
      const { body: grant } = await fetchResponse('POST', '/api/v1/build-order/scope', {
        body: { principal, build_order: scope, expires_in: 60 },
        supervisor: true,
        write: true,
        signal,
      });
      const { token } = CommandScopeSchema.parse(grant);
      const { body } = await fetchResponse('GET', '/api/v1/build-order/embed', { bearer: token, signal });
      if (
        !body ||
        typeof body !== 'object' ||
        !('contract' in body) ||
        body.contract !== 'aiur.build_order' ||
        !('contract_version' in body) ||
        body.contract_version !== 1
      )
        throw new Error('aiur_build_order_invalid');
      return body;
    },
    async buildActivity(principal, scope, { resource, ...query }, signal) {
      const project = { project: scope.repository };
      const { body: grant } = await fetchResponse(
        'POST',
        `/api/v1/build-activity/grants?${new URLSearchParams(project)}`,
        { body: { principal, ...scope, expires_in: 60 }, supervisor: true, write: true, signal },
      );
      const { token } = CommandScopeSchema.parse(grant);
      const { body } = await fetchResponse(
        'GET',
        `/api/v1/build-activity/${resource}?${new URLSearchParams({ ...query, ...project })}`,
        { bearer: token, signal },
      );
      return body;
    },
  };
}
