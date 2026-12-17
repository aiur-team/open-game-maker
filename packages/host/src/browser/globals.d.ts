interface Window {
  __liveEditFixture: {
    id: string;
    ticks: number;
    renders: number;
    pauses: number;
    scene: string;
    entity: string;
    tile: string;
  };
  __host: {
    frame: import('../frame.js').GameFrame;
    errors: unknown[];
    ready: { id: string }[];
    relays: unknown[];
    loads: string[];
    system: string[];
    forge(): void;
  };
  __frames: { source?: string }[];
  __taps: number;
  __cacheReady: Promise<unknown>;
  __started: boolean;
  __drawFirstFrame: () => void;
  __pad: { buttons: { pressed: boolean; touched: boolean; value: number }[] };
  __pointerGame: {
    stats: {
      samples: import('@gm/sdk/input').ExternalPointerEvent[];
      dom: { type: string; button: number; buttons: number }[];
      nativeActions: number;
      nativePauses: number;
      pauses: number;
      pcFrames: import('@ogm/contracts/input').ActionFrame[];
      pcActions: import('@ogm/contracts/input').ActionFrame['actions'];
    };
    hide(): void;
    show(): void;
  };
  __pointerPad: {
    connected: boolean;
    axes: number[];
    buttons: { pressed: boolean; touched: boolean; value: number }[];
  };
}
