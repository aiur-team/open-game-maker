import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { StudioPageHeader } from '../../../app/StudioChrome';
import { Icon } from '../../../components/Icon';
import { GlassOrb, GlassSegmented, GlassTag } from '../../../components/glass';
import { FONT_SPECIMEN_STYLESHEET } from './canvas-catalogue';
import { COLLECTIONS, type Entry, type Status } from './catalogue';
import './ui-library.css';

type Backdrop = 'colour' | 'dark' | 'light';
type Width = 'phone' | 'desktop';

const STATUS_LABEL: Record<Status, string> = {
  preferred: 'Preferred',
  use: 'Use',
  discouraged: 'Discouraged',
  deprecated: 'Deprecated',
};

/** /settings/tools/ui: the UI library catalogue. Each collection has a stable link, /settings/tools/ui#<collection>. */
export function UiLibrary() {
  const [backdrop, setBackdrop] = useState<Backdrop>('colour');
  const [width, setWidth] = useState<Width>('desktop');
  const navigate = useNavigate();

  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <div className="ui-library-page">
      <link rel="stylesheet" href={FONT_SPECIMEN_STYLESHEET} />
      <StudioPageHeader bar="top" title="UI library" onBack={() => navigate('/settings/tools')} />
      <div className="ui-library">
        <header className="ui-library-head">
          <GlassSegmented
            label="Backdrop"
            value={backdrop}
            onValueChange={(value) => setBackdrop(value as Backdrop)}
            options={[
              { value: 'colour', label: 'Colour' },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
          />
          <GlassSegmented
            label="Width"
            value={width}
            onValueChange={(value) => setWidth(value as Width)}
            options={[
              { value: 'phone', label: 'Phone' },
              { value: 'desktop', label: 'Desktop' },
            ]}
          />
        </header>
        <nav aria-label="Collections" className="ui-library-nav">
          {COLLECTIONS.map((collection) => (
            <a key={collection.id} href={`#${collection.id}`}>
              {collection.title}
            </a>
          ))}
        </nav>
        {COLLECTIONS.map((collection) => (
          <section
            key={collection.id}
            id={collection.id}
            className="ui-collection"
            aria-labelledby={`${collection.id}-h`}
          >
            <h2 id={`${collection.id}-h`}>
              <a href={`#${collection.id}`}>{collection.title}</a>
            </h2>
            <p className="ui-collection-rule">{collection.rule}</p>
            {collection.entries.map((entry) => (
              <EntryView key={entry.id} entry={entry} backdrop={backdrop} width={width} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function EntryView({ entry, backdrop, width }: { entry: Entry; backdrop: Backdrop; width: Width }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard
      ?.writeText(entry.importLine)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => undefined); /* no clipboard (insecure origin): the line stays selectable */
  };
  return (
    <article id={entry.id} className={`ui-entry is-${entry.status}`}>
      <div className="ui-entry-head">
        <h3>{entry.name}</h3>
        <GlassTag className={`ui-status is-${entry.status}`}>{STATUS_LABEL[entry.status]}</GlassTag>
        <GlassTag className="ui-material">{entry.material === 'glass' ? 'Glass' : 'Flat'}</GlassTag>
      </div>
      <p className="ui-entry-rule">{entry.rule}</p>
      {entry.importLine !== '–' && (
        <div className="ui-entry-import">
          <code>{entry.importLine}</code>
          <GlassOrb aria-label={copied ? 'Copied' : 'Copy import'} size="sm" onClick={copy}>
            <Icon name={copied ? 'check' : 'copy'} />
          </GlassOrb>
        </div>
      )}
      {entry.demo && (
        <div className={`ui-specimen is-${backdrop} is-${width}`} data-testid={`specimen-${entry.id}`}>
          {entry.demo()}
        </div>
      )}
    </article>
  );
}
