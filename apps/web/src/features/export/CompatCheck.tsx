import type { ExportBlocker, ExportCompat } from '@ogm/contracts/handheld';

import { GlassChecklistMark, GlassRow, GlassRowList, GlassTag } from '../../components/glass';
import { HandheldGlyph } from './HandheldGlyph';

const kibibyte = 1024;
const mebibyte = kibibyte * kibibyte;

export function formatExportBytes(bytes: number): string {
  if (bytes < kibibyte) return `${bytes} B`;
  const unit = bytes < mebibyte ? kibibyte : mebibyte;
  return `${Math.round((bytes * 10) / unit) / 10} ${unit === kibibyte ? 'KB' : 'MB'}`;
}

function checkState(passed: boolean | undefined): 'skip' | 'pass' | 'fail' {
  return passed === undefined ? 'skip' : passed ? 'pass' : 'fail';
}

function kindFailure(reason: string | undefined, requires3d: boolean) {
  if (reason && reason !== 'No published Mini package') {
    if (/^requires webgl2$/i.test(reason)) return requires3d ? 'Needs 3D graphics' : 'Requires WebGL 2';
    return /three\.js|3d/i.test(reason) ? 'Needs 3D graphics' : reason;
  }
  return requires3d ? 'Needs 3D graphics' : 'Not built for handhelds yet';
}

function packDetails(blockers: readonly ExportBlocker[]) {
  const packs = new Map<string, Set<string>>();
  for (const { pack, assetId, license, reason } of blockers) {
    const name = pack ?? assetId ?? 'Unlisted pack';
    const details = packs.get(name) ?? new Set<string>();
    packs.set(name, details);
    details.add(license ? `${license} · ${reason}` : reason);
  }
  return packs;
}

export function CompatCheck({
  compat,
  personalBlockers,
  isOwner,
  requires3d = false,
  isGbaRom = false,
}: {
  compat: ExportCompat;
  /** The server may report updated rights after the initial check. */
  personalBlockers?: readonly ExportBlocker[];
  isOwner: boolean;
  requires3d?: boolean;
  isGbaRom?: boolean;
}) {
  const kind = compat.checks.find((check) => check.key === 'kind');
  const rights = compat.checks.find((check) => check.key === 'rights')?.modes;
  const size = compat.checks.find((check) => check.key === 'size');
  const personalBlocked = !!personalBlockers || rights?.personal.allowed === false;
  const personalOnly = !personalBlocked && rights?.shareable.allowed === false;
  const visibleBlockers = personalBlocked
    ? (personalBlockers ?? rights?.personal.blockers)
    : isOwner
      ? rights?.shareable.blockers
      : undefined;
  const packs = packDetails(visibleBlockers ?? []);
  const sizeLabel = size?.bytes === undefined ? size?.reason : formatExportBytes(size.bytes);
  const checks = [
    {
      title: 'Game type',
      state: checkState(kind?.ok),
      value: kind?.ok ? (isGbaRom ? 'Game Boy Advance' : 'Canvas 2D') : kindFailure(kind?.reason, requires3d),
    },
    ...(!rights ? [{ title: 'Rights', state: 'skip' as const, value: undefined }] : []),
    {
      title: 'Size',
      state: checkState(size?.ok),
      value:
        size?.ok === false && size.limit !== undefined && size.bytes !== undefined
          ? `${sizeLabel} of ${formatExportBytes(size.limit)}`
          : sizeLabel,
    },
  ];

  return (
    <div className="handheld-export-checks">
      <GlassRowList role="list" aria-label="Checks">
        {checks.map(({ title, state, value }) => (
          <GlassRow key={title} role="listitem" data-state={state}>
            <GlassChecklistMark state={state} />
            <span className="ogm-list-title">{title}</span>
            {state !== 'skip' && value && <span className="ogm-list-value">{value}</span>}
          </GlassRow>
        ))}
      </GlassRowList>
      {rights && (
        <GlassRowList>
          <GlassRow
            role="status"
            className="handheld-export-licence"
            data-state={personalOnly ? 'warn' : personalBlocked ? 'fail' : 'pass'}
          >
            <HandheldGlyph name={personalOnly || personalBlocked ? 'warning' : 'licensed'} size={28} />
            <div className="ogm-list-title">
              <div>
                {personalBlocked
                  ? 'Download blocked by asset rights'
                  : personalOnly
                    ? 'Personal use only'
                    : 'Licensed for publishing'}
              </div>
              {personalOnly && (
                <div className="ogm-list-detail">Some assets are not licensed for publishing or resale</div>
              )}
            </div>
          </GlassRow>
        </GlassRowList>
      )}
      {packs.size > 0 && (
        <section className="handheld-export-section" aria-label="Packs">
          <h3 className="handheld-export-caption">
            Packs <GlassTag>{packs.size}</GlassTag>
          </h3>
          <GlassRowList role="list" aria-label="Blocked packs">
            {[...packs].map(([pack, details]) => (
              <GlassRow key={pack} role="listitem">
                <span className="ogm-list-icon">
                  <HandheldGlyph name="pack" size={20} />
                </span>
                <div className="ogm-list-title">
                  <div>{pack}</div>
                  {[...details].map((detail) => (
                    <div className="ogm-list-detail" key={detail}>
                      {detail}
                    </div>
                  ))}
                </div>
              </GlassRow>
            ))}
          </GlassRowList>
        </section>
      )}
    </div>
  );
}
