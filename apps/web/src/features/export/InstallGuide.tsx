import type { ExportResponse } from '@ogm/contracts/handheld';

import { GlassPictureSteps, GlassRow, GlassRowList, GlassTag } from '../../components/glass';
import { formatExportBytes } from './CompatCheck';
import { HandheldGlyph } from './HandheldGlyph';

export function InstallGuide({ result, isGbaRom = false }: { result: ExportResponse; isGbaRom?: boolean }) {
  const minui = result.firmware === 'minui';
  const art = minui ? 'minui' : 'spruce';
  const gameArt = isGbaRom ? 'gba' : art;
  const folders = minui ? 'Tools' : result.firmware === 'allium' ? 'Apps' : 'App';
  const cardArt = !isGbaRom && result.firmware === 'allium' ? 'allium' : gameArt;
  const open = isGbaRom ? 'Open Game Boy Advance' : minui ? 'Open Tools → OGM' : 'Open Apps → OGM';
  return (
    <>
      <GlassRowList>
        <GlassRow>
          <HandheldGlyph name="zip" />
          <div className="ogm-list-title">
            <div className="handheld-export-filename">{result.fileName}</div>
            <div className="ogm-list-detail handheld-export-file-detail">
              {formatExportBytes(result.sizeBytes)}
              {result.includesPairing && (
                <GlassTag>
                  <HandheldGlyph name="link" size={13} /> {isGbaRom ? 'Private pairing file' : 'Pairs to you'}
                </GlassTag>
              )}
            </div>
          </div>
        </GlassRow>
      </GlassRowList>
      {isGbaRom && <p className="ogm-list-detail">Skip replacing existing .sav or .srm files.</p>}
      <GlassPictureSteps
        className="handheld-export-guide"
        aria-label="Installation steps"
        steps={[
          {
            title: 'Unzip to the card',
            image: `/handheld/guide-1-${cardArt}.webp`,
            imageAlt: `${isGbaRom ? 'Roms and Saves' : `${folders} and OGM`} folders at the root of the SD card`,
          },
          {
            title: 'Card into the Flip',
            image: `/handheld/guide-2-${art}.webp`,
            imageAlt: 'The SD card slides into the side of the Flip',
          },
          {
            title: open,
            image: `/handheld/guide-3-${gameArt}.webp`,
            imageAlt: isGbaRom ? 'Game Boy Advance selected on the handheld' : 'OGM selected on the handheld',
          },
        ]}
      />
    </>
  );
}
