import { creditRows, type CreditPack } from '@ogm/contracts/browser';

import './credits-list.css';

type CreditsListProps = {
  /** The game's own lines, from its manifest. */
  lines?: readonly string[];
  packs?: readonly CreditPack[];
  /** The credits have arrived, so nothing to list means that there is nothing to credit. */
  loaded?: boolean;
};

/** One game's credits, rolled like a film's: its own lines, then each role once over its packs and who made them. */
export function CreditsList({ lines = [], packs = [], loaded }: CreditsListProps) {
  const rows = creditRows(packs);
  if (lines.length === 0 && rows.length === 0)
    return loaded ? <p className="mf-note">No credits for this game</p> : null;

  return (
    <ul className="credits-list">
      {lines.length > 0 ? (
        <li className="credits-lines">
          {lines.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </li>
      ) : null}
      {rows.map(({ pack, title, role, url, maker, license }, index) => (
        <li key={pack}>
          {role && role !== rows[index - 1]?.role ? <span className="credits-role">{role}</span> : null}
          <h4>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {title}
              </a>
            ) : (
              title
            )}
          </h4>
          {maker ? <span>{maker}</span> : null}
          {license ? <span className="credits-license">{license}</span> : null}
        </li>
      ))}
    </ul>
  );
}
