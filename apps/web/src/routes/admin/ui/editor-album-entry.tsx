import { useState } from 'react';

import { GlassBoardButton, GlassEditorAlbum, GlassEditorTrack } from '../../../components/glass';
import '../../../components/glass/glass-editor-board.css';
import { EditorIcon } from '../../../features/editor/shell/icons';
import type { Entry } from './collections/shared';

const TRACKS = [
  { name: 'Dark Whispers', time: '3:56' },
  { name: 'Twilight Sanctuary', time: '2:34' },
];

function AlbumDemo() {
  const [open, setOpen] = useState(TRACKS[0]!.name);
  return (
    <div className="ui-demo-editor">
      <div className="ogm-board cat ev">
        <div className="ab-albums">
          <GlassEditorAlbum
            label="Floors"
            note="Shuffled"
            count={TRACKS.length}
            action={
              <GlassBoardButton className="gb round" aria-label="Add a track">
                <EditorIcon name="plus" size={18} stroke={2.4} />
              </GlassBoardButton>
            }
          >
            {TRACKS.map(({ name, time }) => (
              <GlassEditorTrack
                key={name}
                name={name}
                current={name === open}
                onOpen={() => setOpen(name)}
                art={
                  <span className="ab-art">
                    <img src="/proto/art/town.png" alt="" />
                  </span>
                }
                action={
                  <GlassBoardButton className="gb round" aria-label={`Remove ${name}`}>
                    <EditorIcon name="minus" size={18} stroke={2.4} />
                  </GlassBoardButton>
                }
              >
                <span className="ab-tsub">
                  <span>{time}</span>
                </span>
              </GlassEditorTrack>
            ))}
          </GlassEditorAlbum>
        </div>
      </div>
    </div>
  );
}

export const EDITOR_ALBUM_ENTRY: Entry = {
  id: 'glass-editor-album',
  name: 'GlassEditorAlbum + GlassEditorTrack',
  status: 'use',
  rule: 'Only in the editor’s panel: a list such as the pool of scenes or a place’s music. Put albums in an .ab-albums.',
  importLine: "import { GlassEditorAlbum, GlassEditorTrack } from '../components/glass';",
  exports: ['GlassEditorAlbum', 'GlassEditorTrack'],
  material: 'flat',
  demo: () => <AlbumDemo />,
};
