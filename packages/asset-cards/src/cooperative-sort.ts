/** Stable merge sort that gives the event loop a turn between bounded batches. */
export async function cooperativeSort<T>(items: readonly T[], compare: (a: T, b: T) => number): Promise<T[]> {
  let source = items.slice();
  let target = new Array<T>(source.length);
  let work = 0;
  for (let width = 1; width < source.length; width *= 2) {
    for (let start = 0; start < source.length; start += width * 2) {
      const middle = Math.min(start + width, source.length);
      const end = Math.min(start + width * 2, source.length);
      let left = start;
      let right = middle;
      for (let at = start; at < end; at++) {
        if (++work % 1024 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
        target[at] =
          right >= end || (left < middle && compare(source[left]!, source[right]!) <= 0)
            ? source[left++]!
            : source[right++]!;
      }
    }
    [source, target] = [target, source];
  }
  return source;
}
