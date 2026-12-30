import type { OfferContents } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { versionDay } from './version-day';
import './offered-changes.css';

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const KIND = { scene: 'Scene', preset: 'Preset', fight: 'Fight' } as const;

function Fold({ summary, lines, rest }: { summary: string; lines: string[]; rest: number }) {
  return (
    <details className="fd-feature">
      <summary>
        {summary}
        <Icon name="caretDown" />
      </summary>
      <ul>
        {lines.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
        {rest > 0 ? <li>and {rest} more</li> : null}
      </ul>
    </details>
  );
}

export const isEmptyOffer = ({ values, saved, assets, code }: OfferContents) =>
  values === 0 && saved.length === 0 && !assets && code.count === 0;

/** What is in an offer: for its maker before sending it, and with `from` for the original's owner before taking it. */
export function OfferedChanges({ contents, from }: { contents: OfferContents; from?: string }) {
  const { values, saved, assets, code, history } = contents;
  const { commits } = history;
  const automation = code.files.filter((file) => file.startsWith('.github/'));
  const files = code.files.filter((file) => !automation.includes(file));
  const count = code.count - automation.length;
  return (
    <div className="offered-changes">
      <ul>
        {values > 0 ? <li>{counted(values, 'setting')}</li> : null}
        {saved.map(({ kind, name, change }) => (
          <li key={`${kind}-${name}-${change}`}>
            {KIND[kind]} {name} <small>{change}</small>
          </li>
        ))}
        {assets ? <li>Asset choices</li> : null}
      </ul>
      {count > 0 ? (
        <>
          <Fold summary={`Code: ${counted(count, 'file')}`} lines={files} rest={count - files.length} />
          {from === undefined ? null : <p className="sub">Taking the offer runs {from}’s code in your game.</p>}
        </>
      ) : null}
      {automation.length > 0 ? (
        <Fold
          summary={`Code that isn’t taken: ${counted(automation.length, 'GitHub workflow file')}`}
          lines={automation}
          rest={0}
        />
      ) : null}
      {history.count > 0 ? (
        <Fold
          summary={`${counted(history.count, 'save')} ${history.count === 1 ? 'goes' : 'go'} along`}
          lines={commits.map(({ subject, at }) => `${versionDay(at)} · ${subject}`)}
          rest={history.count - commits.length}
        />
      ) : null}
    </div>
  );
}
