function frame() {
  if (ogm.tick === 10) throw new RangeError('boom');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
