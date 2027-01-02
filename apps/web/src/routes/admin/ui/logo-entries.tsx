import { GlassLogoOption } from '../../../components/glass';
import { entry } from './glass-entry';
import { ImageWorkingDemo, LogoOfferDemo, LogoPreviewsDemo } from './logo-demos';

export const LOGO_ENTRIES = [
  entry(
    'glass-logo-preview',
    ['GlassLogoPreview', 'GlassBackgroundPreview'],
    'Show the current logo on a transparency grid, or a background with the logo on top and an eye to hide it.',
    'flat',
    () => <LogoPreviewsDemo />,
  ),
  entry('glass-logo-option', ['GlassLogoOption'], 'Choose an image from a logo chat reply.', 'flat', () => (
    <GlassLogoOption label="Logo option 1" logo="/brand/logo.webp" selected onSelect={() => undefined} />
  )),
  entry(
    'glass-logo-loading',
    ['GlassLogoLoading', 'GlassWorkingLine'],
    "Hold an image's place while it generates; the working line is the agent's chat reply meanwhile.",
    'flat',
    () => <ImageWorkingDemo />,
  ),
  entry(
    'glass-logo-offer',
    ['GlassLogoOffer'],
    "On a renamed game's picture: make a logo with the new name, then take the old or the new one.",
    'flat',
    () => <LogoOfferDemo />,
  ),
];
