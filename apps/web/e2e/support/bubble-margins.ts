import type { Locator } from '@playwright/test';

/** How far a chat's bubbles stand from its sides, every distance once: the agent's on the left, the creator's right. */
export const bubbleMargins = (chat: Locator) =>
  chat.evaluate((holder) => {
    const edge = holder.getBoundingClientRect();
    const margins = (tone: 'agent' | 'self', side: 'left' | 'right') => [
      ...new Set(
        Array.from(holder.querySelectorAll(`[role="log"] .ogm-message-${tone}`), (bubble) =>
          Math.round(Math.abs(bubble.getBoundingClientRect()[side] - edge[side])),
        ),
      ),
    ];
    return { agent: margins('agent', 'left'), creator: margins('self', 'right') };
  });
