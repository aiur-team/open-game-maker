import {
  Fragment,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { ThingHead } from '../properties/ThingHead';
import { useEditorShell, type EditorCrumb } from './context';
import { EditorIcon } from './icons';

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
};

/**
 * The subcategories and what the open one shows: the bottom drawer on an upright phone, otherwise the right panel.
 * Copied from V2CellarArena.dc.html line 23 and its Landscape and Desktop. Never both, so there are at most three navs.
 */
export function PanelNav(props: PanelNavProps) {
  const { size } = useEditorShell();
  if (size === 'portrait') return <Drawer {...props} />;
  return props.collapsed ? <Strip {...props} /> : <RightPanel {...props} />;
}

/** As far as the chat sheet's own swipe. */
const SWIPE = 48;

/** Swiping the drawer's handle, header or chips down folds it, and up opens it. Its content scrolls instead. */
export function useSwipe(onSwipe: (down: boolean) => void) {
  const from = useRef<{ x: number; y: number }>(undefined);
  return {
    onPointerDown: ({ target, clientX, clientY }: PointerEvent) => {
      from.current = (target as Element).closest('.scr') ? undefined : { x: clientX, y: clientY };
    },
    onPointerUp: ({ clientX, clientY }: PointerEvent) => {
      const start = from.current;
      from.current = undefined;
      if (!start) return;
      const down = clientY - start.y;
      if (Math.abs(down) >= SWIPE && Math.abs(down) > Math.abs(clientX - start.x)) onSwipe(down > 0);
    },
    onPointerCancel: () => {
      from.current = undefined;
    },
  };
}

function Drawer({ collapsed, onCollapse, children, bare, ...panel }: PanelNavProps) {
  const swipe = useSwipe((down) => {
    if (down !== collapsed) onCollapse(down);
  });
  if (collapsed)
    return (
      <section className="pane strong drawer" data-editor-nav="bottom" aria-label="Catalogue" {...swipe}>
        <Chips {...panel} onOpen={() => onCollapse(false)}>
          <GlassBoardButton
            className="gb round"
            aria-label="Expand the panel"
            aria-expanded={false}
            onClick={() => onCollapse(false)}
          >
            <EditorIcon name="up" size={18} />
          </GlassBoardButton>
        </Chips>
      </section>
    );
  return (
    <section className="pane strong drawer" data-editor-nav="bottom" aria-label="Catalogue" {...swipe}>
      <div className="grab" aria-hidden="true" />
      <Head {...panel} bare={bare} onCollapse={() => onCollapse(true)} />
      {bare ? null : <Chips {...panel} />}
      <div className="scr">{children}</div>
    </section>
  );
}

function RightPanel({ onCollapse, children, section, bare, ...panel }: PanelNavProps) {
  const { thing, openProperties } = useEditorShell();
  return (
    <section className="pane strong rp" data-editor-nav="right" aria-label="Catalogue">
      <Head {...panel} bare={bare} onCollapse={() => onCollapse(true)} />
      {bare ? null : <Chips {...panel} />}
      <div className="scr">{children}</div>
      {section ? (
        <div className="sect">
          {thing ? (
            <ThingHead
              key={thing.id}
              thing={thing}
              close="Close properties"
              onClose={() => openProperties(undefined)}
            />
          ) : null}
          <div className="scr">{section}</div>
        </div>
      ) : null}
    </section>
  );
}

/** The right panel folded to its icons (V2NavCollapsedLandscape). */
function Strip({ group, gear, onCollapse }: PanelNavProps) {
  const { category, subcategory, settings, open, openSettings } = useEditorShell();
  if (!category) return null;
  const picked = group ?? subcategory?.id;
  return (
    <nav className="pane strong strip" data-editor-nav="right" aria-label="Subcategories">
      <div className="icons">
        {category.subcategories.map(({ id, label, icon }) => (
          <GlassBoardButton
            key={id}
            className="pick"
            aria-label={label}
            aria-pressed={settings === undefined && id === picked}
            onClick={() => {
              open(category.id, id);
              onCollapse(false);
            }}
          >
            <EditorIcon name={icon ?? category.icon} />
          </GlassBoardButton>
        ))}
      </div>
      {gear ? (
        <GlassBoardButton
          className="pick"
          aria-label="Settings"
          aria-pressed={settings !== undefined}
          onClick={() => {
            openSettings(gear);
            onCollapse(false);
          }}
        >
          <EditorIcon name="gear" />
        </GlassBoardButton>
      ) : null}
      <GlassBoardButton
        className="navx"
        aria-label="Show the panel"
        aria-expanded={false}
        onClick={() => onCollapse(false)}
      >
        <EditorIcon name="left" size={18} />
      </GlassBoardButton>
    </nav>
  );
}

/**
 * A path too long for its row shows its end, where the creator is, as the asset browser's does (#3880). The row also
 * narrows when a card in hand adds a button beside it.
 */
function useShownEnd(row: RefObject<HTMLElement | null>, path: string) {
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const show = () => {
      element.scrollLeft = 0;
      /* The row's own padding may lie outside it, as on V2SceneSettings. Only a cut-off end moves the path. */
      const here = element.lastElementChild?.getBoundingClientRect().right ?? 0;
      if (here > element.getBoundingClientRect().right) element.scrollLeft = element.scrollWidth;
    };
    show();
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(show);
    resize.observe(element);
    return () => resize.disconnect();
  }, [row, path]);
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
  const path = useRef<HTMLElement>(null);
  useShownEnd(path, [category?.label, ...trail.map(({ label }) => label)].join('/'));
  if (!category) return null;
  /* From an open scene's settings the category is one step up, at its own settings. */
  const up = () => (settings === 'scene' ? openSettings('category') : open(category.id));
  const crumbs: readonly EditorCrumb[] = [{ label: category.label, open: up }, ...trail];
  return (
    <div className="ab-navrow">
      <nav ref={path} className="ab-crumbs" aria-label="Breadcrumbs">
        {crumbs.map((crumb, index) => {
          const here = index === crumbs.length - 1;
          return (
            <Fragment key={`${index}-${crumb.label}`}>
              {index > 0 ? <EditorIcon className="sep" name="crumb" size={14} stroke={2.4} /> : null}
              <GlassBoardButton
                className="ab-crumb"
                aria-current={here ? 'page' : undefined}
                onClick={here ? undefined : () => crumb.open?.()}
              >
                {crumb.label}
              </GlassBoardButton>
            </Fragment>
          );
        })}
      </nav>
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

function Chips({
  group,
  gear,
  chipsRef,
  onOpen,
  children,
}: Pick<PanelNavProps, 'group' | 'gear' | 'chipsRef'> & {
  /** Set while the drawer is folded: any chip opens it. */
  onOpen?(): void;
  children?: ReactNode;
}) {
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
              onOpen?.();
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
          onClick={() => {
            openSettings(settings && !onOpen ? undefined : gear);
            onOpen?.();
          }}
        >
          <EditorIcon name="gear" size={18} />
        </GlassBoardButton>
      ) : null}
      {children}
    </div>
  );
}
