const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A small JSON header and the game's bytes behind it. Readable on purpose; the live module may pack tighter. */
export function pack(header: unknown, body: Uint8Array = new Uint8Array()): Uint8Array {
  const head = encoder.encode(JSON.stringify(header));
  const frame = new Uint8Array(4 + head.length + body.length);
  new DataView(frame.buffer).setUint32(0, head.length);
  frame.set(head, 4);
  frame.set(body, 4 + head.length);
  return frame;
}

export function unpack<Header>(frame: Uint8Array): { header: Header; body: Uint8Array } {
  const end = 4 + new DataView(frame.buffer, frame.byteOffset).getUint32(0);
  return { header: JSON.parse(decoder.decode(frame.subarray(4, end))) as Header, body: frame.slice(end) };
}
