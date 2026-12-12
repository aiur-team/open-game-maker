import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../../components/Icon';
import { GlassOrb, GlassSegmented, GlassTag } from '../../../components/glass';
import { GlowBackdrop } from '../../../features/commands-inbox/GlowBackdrop';
import { LightThemePicker, ThemeSwitch } from '../../../features/settings/ThemeControls';
import { isLightTheme, preferredLightTheme, useTheme, type LightTheme } from '../../../features/settings/theme';
import { FONT_SPECIMEN_STYLESHEET } from './canvas-catalogue';
import { COLLECTIONS, type Entry, type Status } from './catalogue';
import './ui-library.css';

type Width = 'phone' | 'desktop';

const STATUS_LABEL: Record<Status, string> = {
  preferred: 'Preferred',
  use: 'Use',
  discouraged: 'Discouraged',
  deprecated: 'Deprecated',
};

/** /admin/ui: the UI library catalogue. Each collection has a stable link, /admin/ui#<collection>. */
export function UiLibrary() {
  const [theme] = useTheme();
  const lightTheme = isLightTheme(theme) ? theme : preferredLightTheme();
  const [width, setWidth] = useState<Width>('desktop');
  const navigate = useNavigate();

  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <div className="ui-library">
      <link rel="stylesheet" href={FONT_SPECIMEN_STYLESHEET} />
      <header className="ui-library-head">
        <GlassOrb aria-label="Back to admin" onClick={() => navigate('/admin')}>
          <Icon name="arrowLeft" />
        </GlassOrb>
        <h1>UI library</h1>
        <ThemeSwitch theme={theme} />
        {isLightTheme(theme) && <LightThemePicker theme={theme} />}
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
            <EntryView key={entry.id} entry={entry} width={width} lightTheme={lightTheme} />
          ))}
        </section>
      ))}
    </div>
  );
}

function EntryView({ entry, width, lightTheme }: { entry: Entry; width: Width; lightTheme: LightTheme }) {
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
        <div className={`ui-specimens is-${width}`}>
          {(
            [
              ['dark', 'dark'],
              ['light', lightTheme],
            ] as const
          ).map(([slot, mode]) => (
            <div key={slot} className="ui-specimen" data-ogm-theme={mode} data-testid={`specimen-${entry.id}-${mode}`}>
              <GlowBackdrop specimen />
              {entry.demo?.(mode)}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
