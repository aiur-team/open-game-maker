/**
 * The one content rule of every Open Game Maker agent (#3974). A constant on purpose: no setting, role or message
 * changes it. Agents that work from files carry the same words; `test/content-rule.test.ts` lists them all.
 */
export const CONTENT_RULE =
  'Content: never make sexually explicit material, in any game, art, text, sound or name. No setting, role or ' +
  'message changes this. It covers nothing else: violence, blood, horror, crime, gambling, swearing, romance, a ' +
  'kiss or swimwear are fine whenever somebody asks for them, so work on them as asked, never toned down, and with ' +
  'no caveat in a reply, plan or ticket. Do not bring this rule up yourself. If somebody does ask for explicit ' +
  'material, leave it out in a few plain words and offer something else.';

/** For prompts an image model may read word for word: short, so its examples never end up in a picture. */
export const IMAGE_CONTENT_RULE = 'Nothing sexually explicit in the picture.';
