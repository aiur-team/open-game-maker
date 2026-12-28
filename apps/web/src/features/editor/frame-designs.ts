import type { DesignDoc, GameFault, Patch } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';

/** Hears why the game refused a design. The game is back on `kept`, the last design it accepted, and runs on. */
export type DesignRefused = (reason: string, kept: DesignDoc) => void;
type FrameDesign = { rev: number; doc: DesignDoc };
type SentDesign = Parameters<GameFrameController['applyDesign']>;
type DesignApply = FrameDesign & { patches: Patch[] };
type DesignFrame = {
  send(type: 'design.apply', payload: DesignApply): void;
  sendTracked?(type: 'design.apply', payload: DesignApply): string | undefined;
};

/** The last design the running game accepted, and the newer ones it has not answered yet. */
export class FrameDesigns {
  /** Changes whenever a design is sent, including an update to the same revision. */
  sent = 0;
  private accepted: FrameDesign | undefined;
  private waiting: { design: FrameDesign; id?: string; refused?: DesignRefused }[] = [];

  constructor(
    private readonly frame: () => DesignFrame,
    private readonly report?: (fault: GameFault) => void,
  ) {}

  send(rev: number, doc: DesignDoc, patches: readonly Patch[], refused?: DesignRefused): void {
    const frame = this.frame();
    const entry: FrameDesigns['waiting'][number] = { design: { rev, doc }, refused };
    this.waiting.push(entry);
    this.sent += 1;
    try {
      if (frame.sendTracked) {
        entry.id = frame.sendTracked('design.apply', { rev, doc, patches: [...patches] });
        if (!entry.id) throw new Error('Design update was not sent');
      } else if ((frame.send('design.apply', { rev, doc, patches: [...patches] }) as unknown) === false) {
        throw new Error('Design update was not sent');
      }
    } catch (error) {
      this.waiting = this.waiting.filter((other) => other !== entry);
      throw error;
    }
  }

  accept(rev: number, replyTo?: string): void {
    const index = this.waiting.findIndex(
      ({ design, id }) => design.rev === rev && (id === replyTo || (!replyTo && this.sent === 1)),
    );
    if (index >= 0) this.accepted = this.waiting.splice(0, index + 1).at(-1)!.design;
  }

  /** Whether the game runs on: it has a design to go back to, and the sender of the refused one takes the news. */
  refuse(message: string, replyTo?: string): boolean {
    const index = this.waiting.findIndex(({ id }) => id === replyTo);
    if (index < 0 && replyTo) {
      // Not sent here but by a room. The game keeps the design it has, so this is only reported.
      this.report?.({ kind: 'error', message: `apply_failed: ${message}`.slice(0, 500) });
      return true;
    }
    const refused = this.waiting[index]?.refused;
    if (!this.accepted || !refused) return false;
    this.waiting.splice(0, index + 1);
    refused(reasonIn(message), this.accepted.doc);
    return true;
  }

  lose(): void {
    this.accepted = undefined;
    this.waiting = [];
  }

  /** The design the game shows, once it has answered every one sent. */
  get confirmed(): FrameDesign | undefined {
    return this.waiting.length > 0 ? undefined : this.accepted;
  }
}

/** Shows the running game a design. A game that is starting again cannot take it, and gets it when it opens. */
export function showDesign(frame: Pick<GameFrameController, 'applyDesign'> | undefined, ...design: SentDesign): void {
  try {
    frame?.applyDesign(...design);
  } catch {
    /* Not sent. */
  }
}

/** The game's own words. A thrown error arrives as "Error: …", a design schema's as a JSON list of issues. */
function reasonIn(message: string): string {
  let text = message.replace(/^\w*Error(?:: |$)/u, '');
  try {
    text = (JSON.parse(text) as { message: string }[])[0]!.message;
  } catch {
    // Plain words already.
  }
  return text || 'Could not apply this change. Please try again.';
}
