/** The commit of the copy that an offer was made from: it says what the original has once it took the offer. */
export const madeFrom = (message: string) =>
  /^offer: what is offered\n\nOffered-From: ([0-9a-f]{40})(?:\nOnto: [0-9a-f ]+)?$/u.exec(message.trim())?.[1];

/** The commit of the original that a takeover holds the files of. */
export const tookOver = (message: string) =>
  /^takeover: what the original released\n\nTaken-From: ([0-9a-f]{40})$/u.exec(message.trim())?.[1];
export const takeoverMessage = (released: string) =>
  `takeover: what the original released\n\nTaken-From: ${released}\n`;
