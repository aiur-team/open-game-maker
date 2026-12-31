import { useQuery } from '@tanstack/react-query';
import type { AgreedScope } from '@ogm/contracts';
import { GlassPane, GlassTag } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { fetchFontAssets, type FontSelection } from './font-catalog';
import { fontFaceStyle, fontStyle, fontWeightRange } from './font-style';
import { useFontPreview } from './useFontPreview';
import './finished-card.css';

export type CardArt = { logo?: string; background?: string };

const LINE_LIMIT = 60;

/** The agent's one line for the card. Without one, the summary's first sentence, cut at a word. */
export function cardLine({ tagline, summary }: Pick<AgreedScope, 'tagline' | 'summary'>): string {
  if (tagline) return tagline;
  const sentence = /^.+?[.!?](?=\s|$)/su.exec(summary)?.[0] ?? summary;
  if (sentence.length <= LINE_LIMIT) return sentence;
  const start = sentence.slice(0, LINE_LIMIT + 1);
  return `${(/^.*\S(?=[\s])/su.exec(start)?.[0] ?? start.slice(0, LINE_LIMIT)).replace(/[,;:]$/u, '')}…`;
}

/** The game as it stands once the plan is ready: its picture, its name in the chosen text font, one line, the picks. */
export function FinishedCard({
  scope,
  art,
  font,
  picks,
}: {
  scope: AgreedScope;
  art: CardArt;
  font?: FontSelection;
  picks: string[];
}) {
  const fonts = useQuery({
    queryKey: ['catalog', 'fonts', true],
    queryFn: ({ signal }) => fetchFontAssets(signal, true, () => undefined),
    enabled: !!font,
    retry: false,
  });
  const face = fonts.data?.find(({ id }) => id === font?.assetId);
  const family = useFontPreview(face?.previews.source, fontWeightRange(face), fontFaceStyle(face));
  return (
    <GlassPane className="finished-card" role="region" aria-label={scope.title}>
      {(art.logo || art.background) && (
        <div className="finished-card-art">
          {art.background && <img {...apiMediaProps(art.background)} alt="" />}
          {art.logo && <img className="finished-card-logo" {...apiMediaProps(art.logo)} alt="" />}
        </div>
      )}
      <div className="finished-card-text">
        <h2 style={fontStyle(family, font)}>{scope.title}</h2>
        <p>{cardLine(scope)}</p>
        {picks.length > 0 && (
          <div className="finished-card-picks" role="group" aria-label="Your picks">
            {picks.map((pick) => (
              <GlassTag key={pick}>{pick}</GlassTag>
            ))}
          </div>
        )}
      </div>
    </GlassPane>
  );
}
