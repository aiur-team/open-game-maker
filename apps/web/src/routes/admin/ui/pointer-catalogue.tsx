import { GlassHostPointerPreview } from '../../../components/glass';

import type { Entry } from './catalogue';

export const POINTER_ENTRY: Entry = {
  id: 'host-pointer',
  name: 'Host pointer controls',
  status: 'use',
  rule: 'A pointer set keeps touch and gamepad cursors. PC walk and look bindings show the keyboard and mouse legend once.',
  importLine: "import { GlassHostPointerPreview } from '../components/glass';",
  exports: ['GlassHostPointerPreview'],
  material: 'glass',
  demo: () => (
    <>
      <GlassHostPointerPreview />
      <GlassHostPointerPreview pc />
    </>
  ),
};
