import { useLayoutEffect, useRef, type ReactNode, type RefCallback } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { ThingHead } from '../properties/ThingHead';
import { isWide } from '../settings/control-inputs';
import { useEditorShell, type EditorCrumb } from './context';
import { Crumbs } from './Crumbs';
import { EditorIcon } from './icons';
import { usePanelHeight } from './panel-height';

type PanelNavProps = {
  collapsed: boolean;
  onCollapse(collapsed: boolean): void;
  /** The group whose children are the chips now. */
  group?: string;
  /** What the gear opens; without it there is no gear. */
  gear?: 'scene' | 'category';
  trail: readonly EditorCrumb[];
  toolsRef: RefCallback<HTMLElement>;
  chipsRef: RefCallback<HTMLElement>;
  children: ReactNode;
  /** Under the cards on desktop: the picked thing's properties, or what Edit has without one. */
  section?: ReactNode;
  /** Without a desktop's room, `children` are that section and take the cards' place. */
  bare?: boolean;
  /** That section is the list of what is placed, which scrolls by itself under its search. */
  finds?: boolean;
  /** `children` have a search above what scrolls, and scroll by themselves. */
  headed?: boolean;
};

/**
 * The subcategories and what the open one shows: the bottom drawer on an upright phone, otherwise the right panel.
 * Copied from V2CellarArena.dc.html line 23 and its Landscape and Desktop. Never both, so there are at most three navs.
 * Closed it is gone, with no bar in its place (Kevin, 2027-01-02, #5150): its category's tile in the top bar opens it.
 */
export function PanelNav(props: PanelNavProps) {
  const { size } = useEditorShell();
  const { collapsed } = props;
  /* The keys and a controller go on from the tile that opens it again. */
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && collapsed && document.activeElement === document.body)
      document.querySelector<HTMLElement>('.ev .catnav .ctile[aria-pressed="true"]')?.focus();
    wasOpen.current = !collapsed;
  }, [collapsed]);
  if (collapsed) return null;
  return size === 'portrait' ? <Drawer {...props} /> : <RightPanel {...props} />;
}

function Drawer({ onCollapse, children, bare, finds, headed, ...panel }: PanelNavProps) {
  const height = usePanelHeight({ onFold: () => onCollapse(true) });
  return (
    <section className="pane strong drawer" data-editor-nav="bottom" aria-label="Catalogue" {...height}>
      <div className="grab" aria-hidden="true" />
      <Head {...panel} bare={bare} onCollapse={() => onCollapse(true)} />
      {bare ? null : <Chips {...panel} />}
      {finds || headed ? children : <div className="scr">{children}</div>}
    </section>
  );
}

function RightPanel({ onCollapse, children, section, bare, finds, headed, ...panel }: PanelNavProps) {
  const { thing, openProperties } = useEditorShell();
  const { scroll, isLow } = useLowPanel();
  return (
    <section className="pane strong rp" data-editor-nav="right" aria-label="Catalogue">
      <Head {...panel} bare={bare} onCollapse={() => onCollapse(true)} />
      {bare || isLow ? null : <Chips {...panel} />}
      {(bare && finds) || (headed && !isLow) ? (
        children
      ) : (
        <div className="scr" ref={scroll}>
          {isLow && !bare ? <Chips {...panel} /> : null}
          {children}
        </div>
      )}
      {section ? (
        <div className={finds ? 'sect fill' : 'sect'}>
          {thing ? (
            <ThingHead
              key={thing.id}
              thing={thing}
              close="Close properties"
              onClose={() => openProperties(undefined)}
            />
          ) : null}
          {finds ? section : <div className="scr">{section}</div>}
        </div>
      ) : null}
    </section>
  );
}

/**
 * On a phone on its side the chips scroll away with a list that has a wide setting, such as a curve, or settings that move
 * each other, as with a dial. Where those come first the list opens scrolled to them, so all that moves is in sight.
 */
function useLowPanel() {
  const { size, settings, category, subcategory, controls } = useEditorShell();
  const scroll = useRef<HTMLDivElement>(null);
  const list =
    settings === 'category'
      ? category?.settings
      : !settings && (subcategory?.kind === 'controls' || subcategory?.kind === 'look')
        ? subcategory
        : undefined;
  const shown = list?.controls as readonly string[] | undefined;
  const hasDials = (list?.dials as readonly unknown[] | undefined)?.length;
  const isTall = (id: string) =>
    controls.some((control) =>
      control.id === id ? isWide(control) || control.below !== undefined : control.below?.control === id,
    );
  const isLow = size === 'landscape' && Boolean(hasDials || shown?.some(isTall));
  const isFirst = isLow && Boolean(hasDials || isTall(shown![0]!));
  useLayoutEffect(() => {
    const box = scroll.current;
    const list = isFirst && box?.querySelector('.set');
    if (box && list) box.scrollTop += list.getBoundingClientRect().top - box.getBoundingClientRect().top;
  }, [isFirst, category?.id, subcategory?.id, settings]);
  return { scroll, isLow };
}

/** Where a thing's properties have the panel, its name does too. */
function Head({ bare, ...header }: Parameters<typeof Header>[0] & { bare?: boolean }) {
  const { thing } = useEditorShell();
  return bare && thing ? (
    <ThingHead key={thing.id} thing={thing} close="Collapse the panel" onClose={header.onCollapse} />
  ) : (
    <Header {...header} />
  );
}

function Header({ trail, toolsRef, onCollapse }: Pick<PanelNavProps, 'trail' | 'toolsRef'> & { onCollapse(): void }) {
  const { category, open, openSettings, settings, size } = useEditorShell();
  if (!category) return null;
  /* From an open scene's settings the category is one step up, at its own settings. */
  const up = () => (settings === 'scene' ? openSettings('category') : open(category.id));
  const crumbs: readonly EditorCrumb[] = [{ label: category.label, open: up }, ...trail];
  return (
    <div className="ab-navrow">
      <Crumbs crumbs={crumbs} />
      <div className="ab-tools">
        <span className="host" ref={toolsRef} />
        <GlassBoardButton
          className="gb round"
          aria-label="Collapse the panel"
          aria-expanded={true}
          onClick={onCollapse}
        >
          <EditorIcon name={size === 'portrait' ? 'down' : 'right'} size={18} />
        </GlassBoardButton>
      </div>
    </div>
  );
}

function Chips({ group, gear, chipsRef }: Pick<PanelNavProps, 'group' | 'gear' | 'chipsRef'>) {
  const { category, subcategory, settings, open, openSettings } = useEditorShell();
  if (!category) return null;
  const opened = settings ? undefined : category.subcategories.find(({ id }) => id === group);
  const chips = opened?.kind === 'group' ? opened.subcategories : category.subcategories;
  return (
    <div className="chiprow" role="group" aria-label="Subcategories">
      <div className="ab-facets">
        {chips.map(({ id, label }) => (
          <GlassBoardButton
            key={id}
            className="gb"
            aria-pressed={settings === undefined && id === subcategory?.id}
            onClick={() => {
              if (opened) open(category.id, opened.id, id);
              else open(category.id, id);
            }}
          >
            {label}
          </GlassBoardButton>
        ))}
      </div>
      <span className="host" ref={chipsRef} />
      {gear ? (
        <GlassBoardButton
          className="gb round"
          aria-label="Settings"
          aria-pressed={settings !== undefined}
          onClick={() => openSettings(settings ? undefined : gear)}
        >
          <EditorIcon name="gear" size={18} />
        </GlassBoardButton>
      ) : null}
    </div>
  );
}
