function assertClone(condition, label) {
  if (!condition) throw new Error(`structuredClone: ${label}`);
}

const shared = { name: 'key' };
const buffer = new ArrayBuffer(12);
const bytes = new Uint8Array(buffer, 2, 8);
bytes[2] = 9;
const words = new Uint16Array(buffer, 4, 2);
const date = new Date('2026-01-01T00:00:00Z');
const sparse = [];
sparse.length = 0xffff_ffff;
sparse[0xffff_fffd] = shared;
sparse.extra = shared;
const source = {
  shared,
  sparse,
  map: new Map([[shared, sparse]]),
  set: new Set([shared]),
  buffer,
  bytes,
  words,
  date,
  sameDate: date,
  invalidDate: new Date(NaN),
  undefined,
  number: -0,
  bigint: 1n << 70n,
  text: '🕹\uD800\0',
};
source.self = source;
source.map.set(source.map, source);
source.set.add(source.set);
source[Symbol('ignored')] = () => {};
Object.defineProperty(source, 'hidden', { value: () => {} });
Object.defineProperty(source, '__proto__', { value: shared, enumerable: true });
const value = structuredClone(source);
assertClone(value !== source && value.self === value, 'cycles');
assertClone(value.shared !== shared && value.shared.name === 'key', 'new objects');
assertClone(value.sparse.length === 0xffff_ffff && !(0 in value.sparse), 'sparse arrays');
assertClone(value.sparse[0xffff_fffd] === value.shared && value.sparse.extra === value.shared, 'array properties');
assertClone(value.map.get(value.shared) === value.sparse && value.map.get(value.map) === value, 'Map');
assertClone([...value.set][0] === value.shared && value.set.has(value.set), 'Set');
assertClone(
  value.buffer !== buffer && value.bytes.buffer === value.buffer && value.words.buffer === value.buffer,
  'shared backing buffers',
);
assertClone(
  value.bytes instanceof Uint8Array && value.bytes.byteOffset === 2 && value.bytes.length === 8 && value.bytes[2] === 9,
  'Uint8Array',
);
assertClone(
  value.words instanceof Uint16Array && value.words.byteOffset === 4 && value.words.length === 2,
  'Uint16Array',
);
value.bytes[2] = 6;
assertClone(bytes[2] === 9 && new Uint8Array(value.words.buffer)[4] === 6, 'copied bytes');
assertClone(value.date !== date && value.date.getTime() === date.getTime() && value.date === value.sameDate, 'Date');
assertClone(Number.isNaN(value.invalidDate.getTime()), 'invalid Date');
assertClone(Object.hasOwn(value, 'undefined') && value.undefined === undefined, 'undefined property');
assertClone(
  Object.is(value.number, -0) && value.bigint === source.bigint && value.text === source.text,
  'primitive values',
);
assertClone(
  Object.getOwnPropertySymbols(value).length === 0 && !Object.hasOwn(value, 'hidden'),
  'enumerable string keys',
);
assertClone(
  Object.getPrototypeOf(value) === Object.prototype && value.__proto__ === value.shared,
  'ordinary __proto__ property',
);

const pattern = /cpu/gi;
const mixed = structuredClone({ pattern, shared, samePattern: pattern, sameShared: shared });
assertClone(
  mixed.pattern !== pattern && mixed.pattern.source === pattern.source && mixed.pattern.flags === pattern.flags,
  'RegExp values',
);
assertClone(mixed.samePattern === mixed.pattern && mixed.sameShared === mixed.shared, 'aliases after a RegExp');

const readable = {
  get first() {
    delete this.deleted;
    return { nested: true };
  },
  deleted: 1,
};
Object.setPrototypeOf(readable, { deleted: 2, inherited: 3 });
const read = structuredClone(readable);
const descriptor = Object.getOwnPropertyDescriptor(read, 'first');
assertClone(
  read.first.nested && descriptor.writable && descriptor.enumerable && descriptor.configurable,
  'accessor snapshot',
);
assertClone(!Object.hasOwn(read, 'deleted') && !Object.hasOwn(read, 'inherited'), 'keys deleted during cloning');

const changing = new Map();
changing.set('first', {
  get mutate() {
    changing.clear();
    return true;
  },
});
changing.set('second', 2);
const snapshot = structuredClone(changing);
assertClone(snapshot.get('first').mutate && snapshot.get('second') === 2 && changing.size === 0, 'collection snapshot');

const iterated = new Map([
  ['gone', 0],
  ['kept', 1],
]);
const iterator = iterated.entries();
iterator.next();
iterated.delete('gone');
assertClone(structuredClone(iterated).get('kept') === 1, 'deleted entries with active iterators');
iterator.next();

const resizable = new ArrayBuffer(8, { maxByteLength: 16 });
const tracking = new Uint16Array(resizable, 2);
const resized = structuredClone({ resizable, tracking });
assertClone(resized.resizable.resizable && resized.tracking.buffer === resized.resizable, 'resizable backing buffer');
resized.resizable.resize(12);
assertClone(resized.tracking.length === 5 && tracking.length === 3, 'length-tracking typed array');

for (const unsupported of [() => {}, { nested: [() => {}] }, Symbol('value'), new WeakMap(), new Proxy({}, {})]) {
  let caught;
  try {
    structuredClone(unsupported);
  } catch (error) {
    caught = error;
  }
  assertClone(caught instanceof DOMException && caught.name === 'DataCloneError', 'uncloneable values');
}
const getterError = new Error('from getter');
try {
  structuredClone({
    get value() {
      throw getterError;
    },
  });
  assertClone(false, 'throwing getter');
} catch (error) {
  assertClone(error === getterError, 'getter errors propagate');
}

globalThis.state = { structuredClone: 'passed' };
