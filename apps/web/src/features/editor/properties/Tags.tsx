import { useState } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { NameForm } from '../settings/NameForm';
import { EditorIcon, useEditorShell } from '../shell';
import type { CanvasThings, PlacedThing } from '../tools/placed-things';

/** `Thing.tags` holds no more, and none is longer. */
const TAGS_MAX = 8;
const TAG_LENGTH = 32;

/** The tags of a thing: those the game acts on, with its mark, and the creator's own. */
export function Tags({
  things,
  thing,
  among,
  disabled,
}: {
  things: CanvasThings;
  thing: PlacedThing;
  /** The things a change is for, the shown one with them. */
  among: readonly PlacedThing[];
  disabled: boolean;
}) {
  const { manifest } = useEditorShell().editor;
  const [adding, setAdding] = useState(false);
  const own = thing.thing.tags ?? [];
  const declared = manifest.editor?.tags ?? [];
  const known = declared.filter(({ id, items }) => own.includes(id) || !items || items.includes(thing.kind));
  const used = things.marked(({ tags }) => tags !== undefined).flatMap((id) => things.thing(id)?.thing.tags ?? []);
  const free = [...new Set(used)].filter((tag) => !declared.some(({ id }) => id === tag)).sort();
  const isFull = own.length >= TAGS_MAX;
  const turn = (tag: string, on: boolean) =>
    things.set(
      among.map(({ id }) => id),
      {
        thing: ({ tags = [] }) => {
          const others = tags.filter((other) => other !== tag);
          return { tags: on ? [...others, tag].slice(0, TAGS_MAX) : others };
        },
      },
    );
  if (adding)
    return (
      <NameForm
        label="New tag"
        name=""
        maxLength={TAG_LENGTH}
        disabled={disabled}
        onSave={(name) => {
          setAdding(false);
          const same = (text: string) => text.toLowerCase() === name.toLowerCase();
          /* The word of one that is there already means that one. */
          turn(known.find(({ label }) => same(label))?.id ?? free.find(same) ?? name, true);
        }}
        onClose={() => setAdding(false)}
      />
    );
  return (
    <div className="labels" role="group" aria-label="Tags">
      {[...known, ...free.map((tag) => ({ id: tag, label: tag, isFree: true }))].map((tag) => {
        const isOn = own.includes(tag.id);
        return (
          <GlassBoardButton
            key={tag.id}
            aria-pressed={isOn}
            disabled={disabled || (isFull && !isOn)}
            onClick={() => turn(tag.id, !isOn)}
          >
            {'isFree' in tag ? null : <EditorIcon name="star" size={12} />}
            {tag.label}
          </GlassBoardButton>
        );
      })}
      <GlassBoardButton
        className="round"
        aria-label="New tag"
        disabled={disabled || isFull}
        onClick={() => setAdding(true)}
      >
        <EditorIcon name="plus" size={16} stroke={2.4} />
      </GlassBoardButton>
    </div>
  );
}
