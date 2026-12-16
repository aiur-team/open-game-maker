import type { Camera, Scene, WebGLRenderer } from 'three';
import type Phaser from 'phaser';
import type { TestArt } from './testart.js';
import type { Hd2dQuality } from '../quality.js';

export interface MountContext {
  renderer: 'phaser' | 'three';
  phaser?: { scene: Phaser.Scene };
  three?: { renderer: WebGLRenderer; scene: Scene; camera: Camera };
  art: TestArt;
  quality: Hd2dQuality;
  seed: number;
}

export interface Mounted {
  update(timeMs: number): void;
  dispose(): void;
}

export type Mount = (ctx: MountContext) => Mounted;
