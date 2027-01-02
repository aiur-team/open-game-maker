import { useMemo, useState } from 'react';

import type { ReapplyReport } from '@ogm/contracts/browser';
import { GlassButton, GlassDevControl, GlassDialog, GlassSegmented } from '../../components/glass';
import type { ReapplyAnswer } from './reapply-api';
import { lostChanges } from './builds';
import { reapplyRows, type ReapplyNames, type ReapplyOption } from './reapply-rows';
import { editorSfx } from './sfx';
import './reapply-card.css';

type ReapplyCardProps = ReapplyNames & {
  report: ReapplyReport;
  onConfirm(answers: ReapplyAnswer[]): Promise<void>;
};

/** Asks the maker, before a new build opens, which of two values each setting keeps that both of them changed. */
export function ReapplyCard({ report, manifest, doc, onConfirm }: ReapplyCardProps) {
  const rows = useMemo(() => reapplyRows(report, { manifest, doc }), [report, manifest, doc]);
  const [picked, setPicked] = useState<Readonly<Record<string, ReapplyAnswer['choice']>>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const lost = lostChanges(report);
  /* The maker's own value, or the nearest to it, stands first. */
  const choiceOf = ({ keys, options }: (typeof rows)[number]) =>
    (options.find(({ choice }) => choice === picked[keys[0]!]) ?? options[0]!).choice;
  const open = async () => {
    editorSfx('confirm');
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm(rows.flatMap((row) => row.keys.map((key) => ({ key, choice: choiceOf(row) }))));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <GlassDialog
      inline
      title="The new version changes things you set"
      className="reapply-card"
      backdropClassName="reapply-card-scrim"
      /* The version has arrived, so there is nothing to go back to. */
      onClose={() => undefined}
    >
      {rows.length > 0 && (
        <div className="reapply-card-rows">
          {rows.map((row) => (
            <GlassDevControl key={row.keys[0]} label={row.label} note={row.of}>
              <GlassSegmented
                label={row.of ? `${row.label}, ${row.of}` : row.label}
                value={choiceOf(row)}
                disabled={busy}
                options={row.options.map((option) => ({ value: option.choice, label: <OptionLabel {...option} /> }))}
                onValueChange={(choice) =>
                  setPicked((now) => ({ ...now, [row.keys[0]!]: choice as ReapplyAnswer['choice'] }))
                }
              />
            </GlassDevControl>
          ))}
        </div>
      )}
      {lost > 0 && <p>{lost === 1 ? '1 change no longer fits' : `${lost} changes no longer fit`}</p>}
      {failed && <p role="alert">The new version could not be opened. Try again.</p>}
      <GlassButton tone="go" block disabled={busy} onClick={() => void open()}>
        Open the new version
      </GlassButton>
    </GlassDialog>
  );
}

function OptionLabel({ name, text, color }: ReapplyOption) {
  if (color)
    return (
      <>
        {name}: <i role="img" aria-label={color} style={{ backgroundColor: color }} />
      </>
    );
  return text === undefined ? name : `${name}: ${text}`;
}
