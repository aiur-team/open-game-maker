globalThis.fingerprintCorpus = [
  ['null', null],
  ['zero', 0],
  ['negative zero', -0],
  ['floating point sum', 0.1 + 0.2],
  ['large exponent', 1e21],
  ['small exponent', 5e-7],
  ['Unicode', 'é\u2028🎮'],
  ['nested and unsorted keys', { z: [null, { b: 4, a: 3 }], a: { 10: 2, 2: 1 } }],
  ['undefined array item', [undefined]],
  ['undefined object property', { a: undefined }],
];
globalThis.state = fingerprintCorpus.map(([, value]) => __ogmFingerprint(value));
