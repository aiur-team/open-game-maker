import type { GameManifest } from '@ogm/contracts/browser';
import type { ReactNode } from 'react';

import { GlassToolRail } from '../../components/glass';

const modeTools = [
  { id: 'select', label: 'Select', shape: <path d="M5 3l14 8-6 2-2 6z" /> },
  {
    id: 'place',
    label: 'Place',
    shape: (
      <>
        <path d="M12 3l9 5-9 5-9-5z" />
        <path d="M3 8v8l9 5 9-5V8" />
      </>
    ),
  },
  {
    id: 'brush',
    label: 'Paint terrain',
    shape: <path d="M18 3l3 3-9 9-3-3zM9 12l-4 1-2 8 8-2 1-4" strokeLinecap="round" />,
  },
  { id: 'erase', label: 'Erase', shape: <path d="M8 20h12M4 14l9-9 6 6-7 7H8z" strokeLinecap="round" /> },
] as const;

export function EditorToolRail({
  tools = [],
  active,
  readOnly,
  allowReadOnlyPlacement,
  canUndo,
  sceneOpen = false,
  onTool,
  onScenes,
  onUndo,
  className,
}: {
  tools?: readonly GameManifest['tools'][number][];
  active?: string;
  readOnly?: boolean;
  /** Preview pieces can be placed through an agent request without a writable editor lease. */
  allowReadOnlyPlacement?: boolean;
  canUndo?: boolean;
  sceneOpen?: boolean;
  onTool?(tool: GameManifest['tools'][number]): void;
  onScenes?(): void;
  onUndo?(): void;
  className?: string;
}) {
  return (
    <GlassToolRail
      className={className}
      label="Tools"
      tools={[
        ...modeTools.map(({ id, label, shape }) => {
          const declared = tools.includes(id);
          const available = !readOnly || id === 'select' || (id === 'place' && allowReadOnlyPlacement);
          return {
            id,
            label,
            icon: <ToolIcon>{shape}</ToolIcon>,
            pressed: declared && active === id,
            onClick: declared && available && onTool ? () => onTool(id) : undefined,
          };
        }),
        {
          id: 'scenes',
          label: 'Scenes',
          icon: (
            <ToolIcon>
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <circle cx="9" cy="10" r="1.8" />
              <path d="M21 16l-5-5-8 8" />
            </ToolIcon>
          ),
          pressed: sceneOpen,
          hideWhenCompact: true,
          onClick: onScenes,
        },
        {
          id: 'undo',
          label: 'Undo',
          icon: (
            <ToolIcon>
              <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" strokeLinecap="round" />
            </ToolIcon>
          ),
          onClick: canUndo && !readOnly ? onUndo : undefined,
        },
      ]}
    />
  );
}

function ToolIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
