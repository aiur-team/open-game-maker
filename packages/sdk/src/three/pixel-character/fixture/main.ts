import Phaser from 'phaser';
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

import { createPixelCharacters, type PixelCharacter, type PixelCharacterSystem } from '../system.js';
import { proceduralRig } from './rig.js';
import { createFrameMeter } from './metrics.js';

const basePalette = [
  '#1a1c2c',
  '#3b5275',
  '#6c8296',
  '#7c302f',
  '#a94f38',
  '#da8054',
  '#aa734f',
  '#e2ad78',
  '#f6d4a2',
  '#ffffff',
];
const params = new URLSearchParams(location.search);
// A representative large palette for the one/two/three-character performance probe.
const palette = params.has('full-palette')
  ? basePalette.flatMap((color) =>
      Array.from({ length: 12 }, (_, step) => {
        const scale = 0.4 + step / 15;
        return (
          '#' +
          [1, 3, 5]
            .map((at) =>
              Math.min(255, Math.round(parseInt(color.slice(at, at + 2), 16) * scale))
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')
        );
      }),
    )
  : basePalette;
const count = [1, 2, 3].includes(Number(params.get('characters'))) ? Number(params.get('characters')) : 2;
const manual = params.has('manual');
const output = document.querySelector<HTMLElement>('#metrics')!;
let system: PixelCharacterSystem;
const characters: PixelCharacter[] = [];
let equipment: Array<{ sword: Mesh; axe: Mesh }> = [];
let phase = 0;
let elapsed = 0;
const meter = createFrameMeter();
let chosen = false;

type DemoStats = ReturnType<PixelCharacterSystem['stats']> & {
  fps: number | null;
  frameMs: number | null;
  updateMs: number | null;
  heapBytes: number | null;
};
interface DemoBridge {
  ready: boolean;
  error: string | null;
  stats(): DemoStats;
  step(seconds: number): void;
  play(name: string, fadeSeconds: number): void;
  swap(): { removed: boolean; attached: boolean };
  sample(): Array<{ opaque: number; soft: number; colors: string[]; arm: number }>;
}
declare global {
  interface Window {
    __pixelCharacterDemo: DemoBridge;
  }
}

const bridge: DemoBridge = {
  ready: false,
  error: null,
  stats() {
    const { fps, frameMs, updateMs } = meter.stats();
    const memory = performance as Performance & { memory?: { usedJSHeapSize: number } };
    return {
      ...system.stats(),
      fps,
      frameMs,
      updateMs,
      heapBytes: memory.memory?.usedJSHeapSize ?? null,
    };
  },
  step(seconds) {
    system.update(seconds);
  },
  play(name, fadeSeconds) {
    for (const character of characters) character.play(name, { fadeSeconds, loop: name !== 'attack' });
  },
  swap() {
    chosen = !chosen;
    const first = characters[0]!;
    const previous = first.swapMesh('Hand', chosen ? equipment[0]!.axe : equipment[0]!.sword);
    return {
      removed: !!previous && !previous.parent,
      attached: !!first.model.getObjectByName('Hand')?.children.length,
    };
  },
  sample() {
    return characters.map((character) => {
      const texture = game.textures.get(character.sprite.texture.key) as Phaser.Textures.CanvasTexture;
      const data = texture.context.getImageData(0, 0, texture.width, texture.height).data;
      let opaque = 0;
      let soft = 0;
      const colors = new Set<string>();
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 255) {
          opaque += 1;
          colors.add(`#${[data[i], data[i + 1], data[i + 2]].map((n) => n!.toString(16).padStart(2, '0')).join('')}`);
        } else if (data[i + 3] !== 0) soft += 1;
      }
      return { opaque, soft, colors: [...colors], arm: character.model.getObjectByName('RightArm')!.quaternion.x };
    });
  },
};
window.__pixelCharacterDemo = bridge;

class Demo extends Phaser.Scene {
  async create() {
    try {
      system = createPixelCharacters(this);
      const rig = proceduralRig();
      const bytes = await new GLTFExporter().parseAsync(rig.scene, { binary: true, animations: rig.animations });
      const url = URL.createObjectURL(new Blob([bytes as ArrayBuffer], { type: 'model/gltf-binary' }));
      try {
        for (let i = 0; i < count; i += 1) {
          const character = await system.load(url, {
            key: `hero-${i}`,
            palette,
            x: 420 + (i - (count - 1) / 2) * 260,
            y: 180,
          });
          character.sprite.setScale(2);
          character.setDirection(i % 2 ? 'south-west' : 'south-east');
          character.play('walk');
          characters.push(character);
          const sword = new Mesh(new BoxGeometry(0.09, 0.7, 0.08), new MeshStandardMaterial({ color: '#d5d5d5' }));
          sword.position.y = -0.25;
          const axe = new Mesh(new BoxGeometry(0.3, 0.45, 0.12), new MeshStandardMaterial({ color: '#9ba8b2' }));
          axe.position.y = -0.16;
          equipment.push({ sword, axe });
          character.swapMesh('Hand', sword);
        }
      } finally {
        URL.revokeObjectURL(url);
      }
      system.update(0);
      bridge.ready = true;
      output.textContent = 'Collecting frame and memory measurements…';
      this.events.once('shutdown', () => {
        system.dispose();
        for (const pair of equipment)
          for (const mesh of [pair.sword, pair.axe]) {
            mesh.geometry.dispose();
            (mesh.material as MeshStandardMaterial).dispose();
          }
        equipment = [];
      });
    } catch (error) {
      bridge.error = String(error);
      output.textContent = `Demo failed: ${bridge.error}`;
    }
  }

  update(_time: number, delta: number) {
    if (!bridge.ready || manual) return;
    const started = performance.now();
    const dt = Math.min(delta / 1000, 0.1);
    elapsed += dt;
    const nextPhase = Math.floor(elapsed / 2) % 3;
    if (phase !== nextPhase) {
      phase = nextPhase;
      bridge.play(['walk', 'run', 'attack'][phase]!, 0.35);
      if (phase === 2) {
        chosen = !chosen;
        characters.forEach((character, i) =>
          character.swapMesh('Hand', chosen ? equipment[i]!.axe : equipment[i]!.sword),
        );
      }
    }
    system.update(dt);
    meter.record(started, performance.now() - started);
    if (meter.stats().elapsed >= 5000) {
      const stats = bridge.stats();
      output.textContent = JSON.stringify(stats, null, 2);
      console.info('[pixel-character benchmark]', JSON.stringify(stats));
      meter.reset();
    }
  }
}

const game = new Phaser.Game({
  type: Phaser.WEBGL,
  parent: 'game',
  width: 840,
  height: 360,
  backgroundColor: '#33404b',
  // Exercise the component's nearest filter even in a Phaser game with default antialiasing.
  pixelArt: false,
  audio: { noAudio: true },
  scene: Demo,
});
