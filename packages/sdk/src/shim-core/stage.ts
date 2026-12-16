export { replaceAnchors, replaceOnce } from './stage-patch.js';

/** Root-relative file identity. The family validates containment and bytes before staging. */
export interface ShimStageFileV1 {
  readonly path: string;
  readonly sha256: string;
}

export interface ShimStagePinsV1 {
  readonly upstreamVersion: string;
  readonly inputs: readonly ShimStageFileV1[];
}

export interface ShimStagedManifestV1 {
  readonly upstreamVersion: string;
  readonly outputs: readonly ShimStageFileV1[];
}

/** A Node entry verifies its input pins before making declared outputs available. */
export interface ShimStageV1<Config> {
  readonly family: string;
  readonly protocolVersion: 1;
  stage(config: Config, pins: ShimStagePinsV1): Promise<ShimStagedManifestV1>;
}
