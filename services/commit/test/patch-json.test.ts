import { expect, it } from 'vitest';

import { patchJson } from '../src/ops/patch-json.js';

/* As a person or prettier leaves a design file: short lists on one line, and keys in their own order. */
const file = `{
  "schemaVersion": 1,
  "globals": {
    "waves": [[1, 2, 3], [4, 5, 6]],
    "look": { "tint": "#fff", "size": 1.0 },
    "text": "a \\"quoted\\" {brace}, [list]",
    "speed": 3
  },
  "entities": {
    "e_1": { "prefab": "gob", "props": { "pose": { "position": [0, 0, 0] } } }
  }
}
`;
type Doc = { globals: Record<string, unknown>; entities: Record<string, unknown> };
const change = (edit: (doc: Doc) => void, source = file) => {
  const doc = JSON.parse(source) as Doc;
  edit(doc);
  const text = patchJson(source, doc);
  expect(JSON.parse(text)).toEqual(doc);
  return text;
};
/** The lines that differ, as a commit would show them. */
const diff = (text: string, source = file) => {
  const [before, after] = [source.split('\n'), text.split('\n')];
  return {
    removed: before.filter((line) => !after.includes(line)),
    added: after.filter((line) => !before.includes(line)),
  };
};

it('changes the one line of a setting', () => {
  expect(diff(change(({ globals }) => (globals.speed = 4)))).toEqual({
    removed: ['    "speed": 3'],
    added: ['    "speed": 4'],
  });
  expect(change(({ globals }) => ((globals.waves as number[][])[1]![2] = 9))).toContain('[[1, 2, 3], [4, 5, 9]],');
  expect(change(({ globals }) => ((globals.look as Record<string, unknown>).tint = '#000'))).toContain(
    '"look": { "tint": "#000", "size": 1.0 },',
  );
  expect(change(() => undefined)).toBe(file);
});

it('adds and takes out keys without touching their neighbours', () => {
  expect(
    diff(
      change(({ globals }) => {
        globals.tracks = [{ id: 'a' }];
        globals.extra = {};
      }),
    ),
  ).toEqual({
    removed: ['    "speed": 3'],
    added: ['    "speed": 3,', '    "tracks": [{ "id": "a" }],', '    "extra": {}'],
  });
  expect(diff(change(({ globals }) => delete globals.waves))).toEqual({
    removed: ['    "waves": [[1, 2, 3], [4, 5, 6]],'],
    added: [],
  });
  expect(
    diff(
      change(({ globals }) => {
        delete globals.look;
        delete globals.text;
      }),
    ),
  ).toEqual({ removed: file.split('\n').slice(4, 6), added: [] });
  const swapped = change(({ globals }) => {
    delete globals.waves;
    delete globals.speed;
    globals.next = 1;
  });
  expect(diff(swapped).added).toEqual(['    "next": 1']);
});

it('writes a changed list and a new thing in the file’s own way', () => {
  expect(change(({ globals }) => (globals.waves = [[1]]))).toContain('    "waves": [[1]],');
  expect(change(({ entities }) => (entities.e_2 = { prefab: 'orc' }))).toContain('    "e_2": { "prefab": "orc" }\n  }');
  const long = change(({ entities }) => (entities.e_2 = { prefab: 'o'.repeat(120) }));
  expect(long).toContain('    "e_2": {\n      "prefab"');
  expect(change(({ entities }) => delete entities.e_1)).toContain('"entities": {}');
  expect(change(({ entities }) => (entities.a = 1), '{"globals":{},"entities":{}}')).toBe(
    '{"globals":{},"entities":{ "a": 1 }}',
  );
});

it('reads a key that stands twice as JSON.parse does', () => {
  const twice = '{ "globals": { "a": 1, "a": 2 }, "entities": {} }';
  expect(change(({ globals }) => (globals.a = 3), twice)).toBe('{ "globals": { "a": 3, "a": 3 }, "entities": {} }');
});
