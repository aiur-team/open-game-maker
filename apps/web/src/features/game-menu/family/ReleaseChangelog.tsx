import type { Release } from '@ogm/contracts/browser';

function safeUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function ReleaseChangelog({ releases }: { releases: Release[] }) {
  return (
    <div className="mf-changelog">
      {releases.map((release) => {
        const items = release.changelog?.items ?? [];
        const fallback = release.changelog?.summary;
        const notes = items.length ? items : fallback && fallback !== 'Updates' ? [{ text: fallback }] : [];
        return (
          <section key={release.id} aria-label={`Changes in v${release.version}`}>
            <h3>v{release.version}</h3>
            {notes.length ? (
              <ul>
                {notes.map((note, index) => {
                  const url = safeUrl('url' in note ? note.url : undefined);
                  return (
                    <li key={`${index}-${note.text}`}>
                      {url ? (
                        <a href={url} target="_blank" rel="noreferrer">
                          {note.text}
                        </a>
                      ) : (
                        note.text
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>No changes recorded.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
