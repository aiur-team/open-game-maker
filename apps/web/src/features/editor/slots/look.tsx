import { Hd2dSections } from '../look/Hd2dSections';
import { lightOf } from '../look/light';
import { SearchAssets } from '../SearchAssets';
import { SettingsList } from '../settings/SettingsList';
import { useEditorShell, type EditorPanelProps } from '../shell';

/**
 * How the game looks (prototypes/ui/editor-look): its looks as pictures, the light of the running scene, then the game's
 * own settings of the chip. A game without such a light has only its settings.
 */
export default function Look({ category, subcategory }: EditorPanelProps<'look'>) {
  const { controls: all, editor, scene } = useEditorShell();
  const { id, controls, actions, presets, dials } = subcategory;
  /* A map scene lies over the running one, whose light would change unseen. */
  const light = scene === undefined ? lightOf(all, editor.frame?.state().hd2d) : undefined;
  return (
    <>
      {category.canvas ? <SearchAssets path={[]} /> : null}
      <SettingsList
        id={`${category.id}/${id}`}
        {...{ controls, actions, presets, dials }}
        look={{
          light,
          rows: (list, compare) =>
            light ? (
              /* A drag belongs to the scene it began in. */
              <Hd2dSections key={light.scene} light={light} list={list} compare={compare} />
            ) : null,
        }}
      />
    </>
  );
}
