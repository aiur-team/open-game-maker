import { describe, expect, it, vi } from 'vitest';

import { channels, fakeContext } from './audio-output.test-support.js';
import { hostAudioOutput } from './audio-output.js';

describe('a tap inside the game', () => {
  it('passes a tap inside the game up to the app, which alone can restart its stopped sound', () => {
    // A tap in the game reaches only the frame; without this the app's sound stays off for the rest of play.
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(() => undefined);
    const app = fakeContext();
    const onGesture = vi.fn();
    const { stop } = hostAudioOutput(iframe, { context: app.context, destination: app.destination, onGesture });
    iframe.dispatchEvent(new Event('load'));
    channels.at(-1)!.port1.onmessage?.({ data: { gesture: true } });
    expect(onGesture).toHaveBeenCalledOnce();
    channels.at(-1)!.port1.onmessage?.({ data: { gesture: 'yes' } });
    expect(onGesture).toHaveBeenCalledOnce();
    stop();
  });
});
