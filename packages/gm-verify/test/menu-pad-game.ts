import { boot } from '../../sdk/src/core/index';
import { createMenu } from '../../sdk/src/menu/index';

import { createCounterGame } from '../../sdk/src/test/fixtures/counter-game';
import { MENU_PAD_INPUTS } from './menu-pad-inputs';

/*
 * A game built on the SDK as the released ones are: its title asks for the control layout "none", its hero menu for a
 * set of its own, and then a hero walks. South and east are other actions of play than of the hero menu.
 */
const { module } = createCounterGame();
const runtime = await boot(
  { ...module, manifest: { ...module.manifest, inputs: MENU_PAD_INPUTS } },
  { hostOrigin: new URL(document.referrer).origin, build: 'test' },
);
const canvas = document.body.appendChild(document.createElement('canvas'));
Object.assign(canvas.style, { position: 'fixed', inset: 0, width: '100%', height: '100%' });
const context = canvas.getContext('2d')!;
const log: string[] = [];
let screen = '';
let hero = 0;
let sword = false;
function draw() {
  [canvas.width, canvas.height] = [innerWidth, innerHeight];
  context.fillStyle = { title: '#101830', hero: '#7a3c3c', play: '#3c7a3c' }[screen] ?? '#000';
  context.fillRect(0, 0, innerWidth, innerHeight);
  context.fillStyle = '#fff';
  if (screen === 'play') context.fillRect(innerWidth * 0.2 + hero, innerHeight * 0.4, 60, 60);
  if (screen === 'play' && sword) context.fillRect(innerWidth * 0.6, innerHeight * 0.15, 90, 90);
}
addEventListener('resize', draw);

let close = () => {};
function show(name: string, layout: string, items: Record<string, () => void>, onBack?: () => void) {
  close();
  screen = name;
  runtime.host.controls!.set({ layout });
  draw();
  const root = document.body.appendChild(document.createElement('div'));
  root.style.position = 'relative';
  const menu = createMenu({
    root,
    items: Object.entries(items).map(([label, act]) => ({ label, onSelect: () => (log.push(label), act()) })),
    ...(onBack ? { onBack: () => (log.push('back'), onBack()) } : { rootScreen: true }),
  });
  close = () => {
    menu.dispose();
    root.remove();
  };
}
const openTitle = () => show('title', 'none', { Play: openHero, Records: openRecords });
const openRecords = () => show('records', 'none', { Newest: () => {}, Oldest: () => {} }, openTitle);
const openHero = () => show('hero', 'menu', { Knight: play, Mage: play }, openTitle);
function play() {
  close();
  close = () => {};
  screen = 'play';
  runtime.host.controls!.set({ layout: 'gameplay' });
  draw();
}
let held = false;
runtime.host.input.on('move', (value) => {
  const pushed = typeof value === 'object' && Math.abs(value.x) > 0.3;
  if (screen === 'play' && pushed && !held) {
    hero = (hero + 90) % 180;
    draw();
  }
  held = pushed;
});
let attacking = false;
runtime.host.input.on('attack', (value) => {
  if (screen === 'play' && value === true && !attacking) {
    sword = !sword;
    draw();
  }
  attacking = value === true;
});
openTitle();

const game = {
  state: () => ({ screen, focused: document.querySelector('[data-gm-focus]')?.textContent ?? undefined }),
  log,
};
export type MenuPadGame = typeof game;
Object.assign(window, { __menuPadGame: game });
// The games host's frame observer reports a real game's first drawn frame; here the game does.
window.dispatchEvent(new Event('gm-frame-ready'));
