// "Play together, live": one film holds the four screens side by side, so the phones always stay in step. It loads when
// the section comes near, stops when it leaves, and never starts when motion is reduced: then the stills stay.
const section = document.getElementById('live')!;
const shots = [...section.querySelectorAll<HTMLElement>('.dv-phone')];

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (!still && 'requestVideoFrameCallback' in HTMLVideoElement.prototype) {
  const film = document.createElement('video');
  film.muted = film.loop = film.playsInline = true;
  film.ariaHidden = 'true';
  /* Safari plays only a film that is in the page. */
  shots[0]!.prepend(film);
  const screens = shots.map(() => document.createElement('canvas').getContext('2d')!);
  const draw = () => {
    const width = film.videoWidth / shots.length;
    screens.forEach((screen, index) => {
      if (screen.canvas.width !== width) {
        screen.canvas.width = width;
        screen.canvas.height = film.videoHeight;
      }
      screen.drawImage(film, index * width, 0, width, film.videoHeight, 0, 0, width, film.videoHeight);
      /* The still is the film's first picture, so nothing jumps when the film takes over. */
      if (!screen.canvas.isConnected) shots[index]!.append(screen.canvas);
    });
    film.requestVideoFrameCallback(draw);
  };
  film.requestVideoFrameCallback(draw);
  new IntersectionObserver(
    ([entry]) => {
      if (!entry!.isIntersecting) return film.pause();
      film.src ||= '/home/match-loop.mp4';
      void film.play().catch(() => undefined);
    },
    { rootMargin: '200px' },
  ).observe(section);
}
