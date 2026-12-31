/* The mirrored frame drops its own `ended` events and waits for the app's report, one per sound (#4325). */

export function createEndedReport(
  post: (message: { ended: number[] }) => void,
  nodes: Map<number, unknown>,
  sources: Set<AudioScheduledSourceNode>,
) {
  const ids = new WeakMap<AudioNode, number>();
  const ended: number[] = [];
  /* Also for a sound that will never play: the game may be waiting for it to end. */
  const finish = (source: AudioNode) => {
    const id = ids.get(source);
    if (id === undefined) return;
    ids.delete(source);
    sources.delete(source as AudioScheduledSourceNode);
    nodes.delete(id);
    if (!ended.length) queueMicrotask(() => post({ ended: ended.splice(0) }));
    ended.push(id);
  };
  return {
    finish,
    track(id: number, node: AudioNode) {
      ids.set(node, id);
      if (node instanceof AudioScheduledSourceNode) node.onended = () => finish(node);
    },
  };
}
