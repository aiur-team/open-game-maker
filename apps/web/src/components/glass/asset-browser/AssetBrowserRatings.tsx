import { Fragment, useEffect, useRef, useState } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassInput, GlassOrb, GlassRow } from '../Glass';
import { GlassMenu } from '../GlassChrome';
import { GlassDialog } from '../GlassDialog';
import { BrowserImage, itemArtKey, itemImage } from './AssetBrowserCards';
import { AssetBrowserVoteButtons } from './AssetBrowserVoteButtons';
import './asset-browser-ratings.css';
import type { AssetBrowserItem, AssetBrowserRating, AssetBrowserRatings, AssetBrowserVote } from './types';
import { useAnchoredDialog } from './use-anchored-dialog';

/** Everything rated so far, to re-rate, annotate or remove. */
export function AssetBrowserRatingsDialog({
  ratings,
  anchor,
  onClose,
}: {
  ratings: AssetBrowserRatings;
  anchor: HTMLElement;
  onClose(): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // A row that loses its thumb stays until this closes, so it can still get the other one.
  const [items, setItems] = useState(() => ratings.entries.map(({ item }) => item));
  const entries = new Map(ratings.entries.map((entry) => [entry.item.id, entry]));
  useAnchoredDialog(list, anchor, { maxWidth: 440, align: 'start', clear: true });
  const remove = (item: AssetBrowserItem, button: HTMLElement) => {
    const row = button.closest('.asset-browser-rating');
    const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
    neighbour?.querySelector<HTMLElement>('.asset-browser-rating-remove')?.focus();
    // A note on its own leaves the rating that the game has.
    ratings.onChange(item, entries.get(item.id)?.vote ? null : undefined, '');
    const rest = items.filter(({ id }) => id !== item.id);
    if (rest.length) setItems(rest);
    else onClose();
  };
  return (
    <GlassDialog
      title="Ratings"
      className="asset-browser-ratings"
      backdropClassName="asset-browser-review-scrim"
      closeOnBackdrop
      onClose={onClose}
      renderHeading={(title, id) => (
        <div className="asset-browser-ratings-head">
          <h2 id={id}>{title}</h2>
          <GlassOrb size="sm" tone="quiet" aria-label="Close ratings" onClick={onClose}>
            <CatalogueIcon name="close" size={20} />
          </GlassOrb>
        </div>
      )}
    >
      <div ref={list} className="asset-browser-ratings-scroll">
        <GlassMenu label="Rated assets" layout="list">
          {items.map((item) => (
            <RatingRow
              key={item.id}
              rating={{ ...entries.get(item.id), item }}
              readOnly={ratings.readOnly}
              noteOnDislike={ratings.noteOnDislike}
              onChange={(vote, note) => ratings.onChange(item, vote, note)}
              onRemove={(button) => remove(item, button)}
            />
          ))}
        </GlassMenu>
      </div>
    </GlassDialog>
  );
}

function RatingRow({
  rating: { item, vote, note = '' },
  readOnly,
  noteOnDislike,
  onChange,
  onRemove,
}: {
  rating: AssetBrowserRating;
  readOnly?: boolean;
  noteOnDislike?: boolean;
  onChange(vote: AssetBrowserVote | null | undefined, note?: string): void;
  onRemove(button: HTMLElement): void;
}) {
  const [draft, setDraft] = useState(note);
  // A thumbs-up can drop the note.
  useEffect(() => setDraft(note), [note]);
  const save = () => {
    if (draft.trim() !== note) onChange(undefined, draft.trim());
  };
  return (
    <GlassRow className="asset-browser-rating">
      <span className="asset-browser-rating-art">
        <BrowserImage image={itemImage(item)} icon={item.kind} artKey={itemArtKey(item)} />
      </span>
      <span className="asset-browser-rating-text">
        <span className="asset-browser-rating-name">
          {item.name.split(/(?<=_)/).map((part, index) => (
            <Fragment key={index}>
              <wbr />
              {part}
            </Fragment>
          ))}
        </span>
        <GlassInput
          variant="flat"
          aria-label={`Note on ${item.name}`}
          placeholder="Note"
          value={draft}
          maxLength={500}
          disabled={noteOnDislike && vote !== 'avoid'}
          readOnly={readOnly}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            // Escape closes the list, which would drop the note before it loses focus.
            if (event.key === 'Enter' || event.key === 'Escape') save();
          }}
        />
      </span>
      <AssetBrowserVoteButtons
        vote={vote}
        target={item.name}
        canAllow={item.canAllow !== false}
        disabled={readOnly}
        onVote={(next) => onChange(next === vote ? null : next)}
      />
      <GlassOrb
        tone="quiet"
        className="asset-browser-rating-remove"
        aria-label={`Remove ${item.name}`}
        disabled={readOnly}
        onClick={(event) => onRemove(event.currentTarget)}
      >
        <CatalogueIcon name="close" size={16} />
      </GlassOrb>
    </GlassRow>
  );
}
