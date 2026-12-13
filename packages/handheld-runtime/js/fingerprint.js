(() => {
  const orderedEntries = (value) => Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  // Keep canonical() and fingerprintText() in sync with packages/host/src/replay.ts.
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object')
      return `{${orderedEntries(value)
        .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
        .join(',')}}`;
    return JSON.stringify(value) ?? 'undefined';
  }

  function snapshotState(value) {
    if (Array.isArray(value)) return value.map(snapshotState);
    if (value && typeof value === 'object') {
      return Object.fromEntries(orderedEntries(value).map(([key, item]) => [key, snapshotState(item)]));
    }
    return value;
  }

  function stateJson(value) {
    if (Array.isArray(value)) {
      const items = Array.from({ length: value.length }, (_, index) => stateJson(value[index]) ?? 'null');
      return `[${items.join(',')}]`;
    }
    if (value && typeof value === 'object') {
      const fields = [];
      for (const [key, item] of orderedEntries(value)) {
        const text = stateJson(item);
        if (text !== undefined) fields.push(`${JSON.stringify(key)}:${text}`);
      }
      return `{${fields.join(',')}}`;
    }
    if (typeof value !== 'function') return JSON.stringify(value);
  }

  function fingerprintText(input) {
    const words = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5];
    for (let index = 0; index < input.length; index += 1) {
      const code = input.charCodeAt(index);
      for (let lane = 0; lane < words.length; lane += 1) {
        words[lane] = Math.imul(words[lane] ^ (code + lane * 0x9e37), 0x01000193 + lane * 2) >>> 0;
        words[lane] = (words[lane] ^ (words[lane] >>> 13)) >>> 0;
      }
    }
    return words.map((word) => word.toString(16).padStart(8, '0')).join('');
  }

  const readState = globalThis.__ogmState;
  globalThis.__ogmCanonical = canonical;
  globalThis.__ogmFingerprint = (state) => fingerprintText(canonical(state));
  globalThis.__ogmStateJson = (tick, trace) => {
    const state = readState();
    if (trace) return `{"tick":${tick},"fingerprint":"${fingerprintText(canonical(state))}"}`;
    const snapshot = snapshotState(state);
    const hash = fingerprintText(canonical(snapshot));
    // Fingerprints can include JavaScript-only values. Project the captured
    // data into JSON without invoking custom serializers on the snapshot.
    const json = stateJson(snapshot) ?? 'null';
    return `{"tick":${tick},"state":${json},"fingerprint":"${hash}"}`;
  };
})();
