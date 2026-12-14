import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindAssetFrame } from './asset-frame.js';

class FakePort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  start = vi.fn();
  close = vi.fn();
  receive(data: unknown, ports: MessagePort[] = []) {
    this.onmessage?.({ data, ports } as unknown as MessageEvent);
  }
}

function fixture() {
  const frame = new EventTarget() as HTMLIFrameElement;
  const sandbox = new Set(['allow-scripts']);
  const child = { postMessage: vi.fn() };
  Object.defineProperties(frame, {
    sandbox: { value: { contains: (value: string) => sandbox.has(value) } },
    contentWindow: { value: child },
    hasAttribute: { value: () => false },
  });
  const port1 = new FakePort();
  const port2 = new FakePort();
  const channel = { port1, port2 } as unknown as MessageChannel;
  const stop = vi.fn();
  const startBroker = vi.fn(() => stop);
  const bind = () => bindAssetFrame(frame, 'game', 'build', { createChannel: () => channel, startBroker });
  return { frame, child, sandbox, port1, port2, startBroker, stop, bind };
}

afterEach(() => vi.useRealTimers());

describe('frame asset channel ownership', () => {
  it('allows a slow navigation while bounding the proof handshake after the document loads', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const binding = f.bind();
    f.frame.dispatchEvent(new Event('load'));
    binding.arm();
    await vi.advanceTimersByTimeAsync(20_000);
    f.frame.dispatchEvent(new Event('load'));
    f.port1.receive({ type: 'ogm.asset.ready', proof: binding.proof });
    expect(await binding.connected).toBe(true);
    binding.dispose();

    const slowProof = fixture();
    const late = slowProof.bind();
    slowProof.frame.dispatchEvent(new Event('load'));
    late.arm();
    await vi.advanceTimersByTimeAsync(20_000);
    slowProof.frame.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await late.connected).toBe(false);
  });
  it('passes trusted progress reporting to the broker after authentication', () => {
    const f = fixture();
    const onProgress = vi.fn();
    const binding = bindAssetFrame(f.frame, 'game', 'build', {
      createChannel: () => ({ port1: f.port1, port2: f.port2 }) as unknown as MessageChannel,
      startBroker: f.startBroker,
      onProgress,
    });
    f.frame.dispatchEvent(new Event('load'));
    binding.arm();
    f.frame.dispatchEvent(new Event('load'));
    f.port1.receive({ type: 'ogm.asset.ready', proof: binding.proof });
    expect(f.startBroker).toHaveBeenCalledWith(f.port1, 'game', 'build', { onProgress });
    binding.dispose();
  });
  it('starts the broker only after the private proof and stops on the next load', () => {
    const f = fixture();
    const binding = f.bind();
    f.frame.dispatchEvent(new Event('load'));
    expect(f.child.postMessage).not.toHaveBeenCalled();
    binding.arm();
    f.frame.dispatchEvent(new Event('load'));
    expect(f.child.postMessage).toHaveBeenCalledWith({ type: 'ogm.asset.init' }, '*', [f.port2]);
    expect(f.startBroker).not.toHaveBeenCalled();
    f.port1.receive({ type: 'ogm.asset.ready', proof: binding.proof });
    expect(f.startBroker).toHaveBeenCalledOnce();
    expect(f.startBroker).toHaveBeenCalledWith(f.port1, 'game', 'build');
    f.port1.receive({ type: 'ogm.asset.ready', proof: binding.proof });
    expect(f.startBroker).toHaveBeenCalledOnce();
    f.frame.dispatchEvent(new Event('load'));
    binding.dispose();
    expect(f.stop).toHaveBeenCalledOnce();
    expect(f.port1.close).toHaveBeenCalledOnce();
    expect(f.port2.close).toHaveBeenCalledOnce();
  });

  it('retires invalid, late, timed out or navigated handshakes without starting the broker', () => {
    vi.useFakeTimers();
    const bad = fixture();
    const badBinding = bad.bind();
    bad.frame.dispatchEvent(new Event('load'));
    badBinding.arm();
    bad.frame.dispatchEvent(new Event('load'));
    bad.port1.receive({ type: 'ogm.asset.ready', proof: 'wrong' });
    bad.port1.receive({ type: 'ogm.asset.ready', proof: badBinding.proof });
    expect(bad.startBroker).not.toHaveBeenCalled();
    expect(bad.port1.close).toHaveBeenCalledOnce();

    const timeout = fixture();
    const timeoutBinding = timeout.bind();
    timeout.frame.dispatchEvent(new Event('load'));
    timeoutBinding.arm();
    timeout.frame.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(10_000);
    timeout.port1.receive({ type: 'ogm.asset.ready', proof: timeoutBinding.proof });
    expect(timeout.startBroker).not.toHaveBeenCalled();

    const navigation = fixture();
    const navigationBinding = navigation.bind();
    navigation.frame.dispatchEvent(new Event('load'));
    navigationBinding.arm();
    navigation.frame.dispatchEvent(new Event('load'));
    navigation.frame.dispatchEvent(new Event('load'));
    navigation.port1.receive({ type: 'ogm.asset.ready', proof: navigationBinding.proof });
    expect(navigation.startBroker).not.toHaveBeenCalled();
  });

  it('requires the opaque sandbox before binding and again when loading', () => {
    const f = fixture();
    f.sandbox.add('allow-same-origin');
    expect(f.bind).toThrow('opaque sandbox');
    f.sandbox.delete('allow-same-origin');
    const binding = f.bind();
    expect(() => binding.arm()).toThrow('not ready');
    f.frame.dispatchEvent(new Event('load'));
    binding.arm();
    f.sandbox.add('allow-same-origin');
    f.frame.dispatchEvent(new Event('load'));
    expect(f.child.postMessage).not.toHaveBeenCalled();
  });

  it('requires a fresh frame and resolves readiness false if disposed before the blank load', async () => {
    const connected = fixture();
    Object.defineProperty(connected.frame, 'isConnected', { value: true });
    expect(() => connected.bind()).toThrow('fresh and unnavigated');
    const fresh = fixture();
    const binding = fresh.bind();
    binding.dispose();
    expect(await binding.ready).toBe(false);
    expect(fresh.child.postMessage).not.toHaveBeenCalled();
  });
});
