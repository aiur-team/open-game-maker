import { parsePage, visibleText } from './common.ts';

/** Unity renders its current release in the public product details section. */
export function parse(html: string) {
  const observation = parsePage(html);
  const text = visibleText(html);
  const version = /\bLatest version\s+v?(\d+(?:\.\d+){0,3})\b/i.exec(text)?.[1];
  const releaseDate = /\bLatest release date\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})\b/i.exec(text)?.[1];
  const date = releaseDate ? new Date(`${releaseDate} UTC`) : null;
  if (version) observation.version = version;
  if (date && Number.isFinite(date.getTime())) observation.updated = date.toISOString().slice(0, 10);
  return observation;
}
