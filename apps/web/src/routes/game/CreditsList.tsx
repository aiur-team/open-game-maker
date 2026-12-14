import type { CreditPack } from '@ogm/contracts/browser';

import './credits-list.css';

/** `gm assets variant` credits a derivative as `<game>:derived:<pack>+<pack>`; name the packs it came from. */
function creditTitle(pack: CreditPack): string {
  const derived = /^[^:]+:derived:(.+)$/.exec(pack.pack)?.[1];
  if (derived === undefined) return pack.title;
  return derived
    .split('+')
    .map((slug) =>
      slug
        .split('-')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' '),
    )
    .join(', ');
}

/** One game's credits, rolled like a film's: each role once over its packs, who made them, their licences. */
export function CreditsList({ packs }: { packs: readonly CreditPack[] }) {
  const rows = packs
    .map((pack) => ({ pack, title: creditTitle(pack), role: pack.contributes?.join(' · ') ?? '' }))
    .sort((left, right) => left.role.localeCompare(right.role) || left.title.localeCompare(right.title));

  return (
    <ul className="credits-list">
      {rows.map(({ pack, title, role }, index) => (
        <li key={pack.pack}>
          {role && role !== rows[index - 1]?.role ? <span className="credits-role">{role}</span> : null}
          <h4>
            {pack.source.url ? (
              <a href={pack.source.url} target="_blank" rel="noreferrer">
                {title}
              </a>
            ) : (
              title
            )}
          </h4>
          {pack.attribution !== 'none required' && pack.attribution !== title ? <span>{pack.attribution}</span> : null}
          <span className="credits-license">{pack.license}</span>
        </li>
      ))}
    </ul>
  );
}
