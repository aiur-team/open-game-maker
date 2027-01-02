import type { CameraRig, EditorView } from '@ogm/contracts';
import { DesignDocSchema } from '@ogm/contracts/browser';
import { createPhaserView, createRig, PhaserEditorCamera, RigSet } from '@gm/sdk/camera';
import { createPaintedScenery } from '@gm/sdk/phaser';
import { sceneryFromDesign } from '@gm/sdk/scenery';
import Phaser from 'phaser';

import { WALKER_SIZE } from '../arena.js';
import { cameraView, game, getGameContext, type TemplateContext } from '../game.js';
import { GROUND_Y, PLAYER_HEIGHT, PLAYER_WIDTH, startsOf } from '../state.js';

export class Level extends Phaser.Scene {
  private readonly playerViews = new Map<number, Phaser.GameObjects.Rectangle>();
  private startViews: Phaser.GameObjects.Rectangle[] = [];
  private readonly walkerViews = new Map<string, Phaser.GameObjects.Rectangle>();
  private cameraRig: CameraRig | undefined;
  private cameraRigs: RigSet | undefined;
  private freeCamera: PhaserEditorCamera | undefined;
  private appliedCamera = '';
  private showView: ((view: EditorView) => void) | undefined;
  private shownView: EditorView | undefined;

  constructor() {
    super('level');
  }

  create(): void {
    const context = getGameContext();
    this.playerViews.clear();
    this.walkerViews.clear();
    const top = context.places.top();
    const levelWidth = context.design.globals['level.width'];
    this.data.set('level.bounds', { x: 0, y: top, width: levelWidth, height: 480 - top });

    if (context.sceneryAssets) {
      const loader = context.sceneryAssets;
      const scenery = createPaintedScenery(this, (id) => loader.resolve(id).url);
      context.pickScenery = scenery.pick;
      context.sceneryScreen = (position, parallax) =>
        context.view?.worldToScreen([
          position[0] + this.cameras.main.scrollX * (1 - parallax),
          position[1] + this.cameras.main.scrollY * (1 - parallax),
          position[2],
        ]) ?? null;
      context.updateScenery = () => {
        if (!context.design.globals['scenery.settings']) return;
        const backdrop = context.design.globals['scenery.backdrop'] as { assetId?: unknown } | undefined;
        const ids = Object.values(context.design.entities)
          .filter((entity) => entity.prefab.startsWith('scenery:'))
          .map((entity) => ({ id: entity.prefab.slice('scenery:'.length) }));
        if (typeof backdrop?.assetId === 'string') ids.push({ id: backdrop.assetId });
        try {
          const sceneryDoc = {
            ...context.design,
            entities: Object.fromEntries(
              Object.entries(context.design.entities).filter(([, entity]) => entity.prefab.startsWith('scenery:')),
            ),
          };
          const data = sceneryFromDesign(DesignDocSchema.parse(sceneryDoc), ids);
          void scenery.update(data).catch((error: unknown) => console.error('scenery update failed', error));
        } catch (error) {
          console.error('scenery update failed', error);
        }
      };
      context.updateScenery();
      this.scale.on(Phaser.Scale.Events.RESIZE, scenery.resize);
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
        this.scale.off(Phaser.Scale.Events.RESIZE, scenery.resize);
        context.updateScenery = undefined;
        context.pickScenery = undefined;
        context.sceneryScreen = undefined;
        scenery.dispose();
      });
    }

    this.add.rectangle(levelWidth / 2, GROUND_Y + 20, levelWidth, 40, 0x303746);
    for (const platform of context.state.platforms) {
      this.add.rectangle(platform.x, platform.y + platform.height / 2, platform.width, platform.height, 0x727c91);
    }

    this.startViews = startsOf(context.design).map(({ x, y }) =>
      this.add.rectangle(x, y, PLAYER_WIDTH, PLAYER_HEIGHT).setOrigin(0.5, 0).setStrokeStyle(3, 0xe5a34d),
    );
    this.syncViews(context);
    this.cameraRigs?.dispose();
    this.cameraRigs = new RigSet(() =>
      createRig(game.manifest.view, '2d', { phaser: { scene: this, camera: this.cameras.main } }),
    );
    context.view = {
      screenToWorld: (nx, ny) => {
        const { width, height } = this.cameras.main;
        const [across, down] = this.frameSize();
        const point = this.cameras.main.getWorldPoint(
          ((nx - 0.5) * across + 0.5) * width,
          ((ny - 0.5) * down + 0.5) * height,
        );
        return [point.x, point.y];
      },
      worldToScreen: (point) => {
        const at = this.cameraRig?.worldToScreen(point);
        const [across, down] = this.frameSize();
        return at ? { x: (at.x - 0.5) / across + 0.5, y: (at.y - 0.5) / down + 0.5 } : null;
      },
    };
    this.freeCamera = new PhaserEditorCamera(this.cameras.main, this.game.canvas);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.freeCamera?.disable());
    this.appliedCamera = '';
    this.shownView = undefined;
    this.showView = createPhaserView(this.cameras.main, () => {
      this.appliedCamera = '';
      this.follow(context);
    });
    const resized = () => void (this.shownView = undefined);
    this.scale.on(Phaser.Scale.Events.RESIZE, resized);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, resized));
    this.applyCamera(context);
  }

  /** The frame, in pictures: the picture keeps its shape in the middle of it, with room left beside or above it. */
  private frameSize(): [number, number] {
    const { parentSize, displaySize } = this.scale;
    return displaySize.width && displaySize.height
      ? [parentSize.width / displaySize.width, parentSize.height / displaySize.height]
      : [1, 1];
  }

  update(_time: number, delta: number): void {
    const context = getGameContext();
    context.places.settle();
    this.syncViews(context);
    this.applyCamera(context);
    this.cameraRigs?.update(delta / 1000, [
      {
        playerIndex: 0,
        tick: context.state.tick,
        source: 'keyboard',
        actions: {},
      },
    ]);
  }

  private applyCamera(context: TemplateContext): void {
    const shown = context.camera.view;
    const isAway = shown !== undefined && (shown.zoom !== 1 || shown.pan.some((by) => by !== 0));
    /* After a restart the camera first takes its own place, and the view starts from there. */
    if (!isAway || !this.appliedCamera) this.follow(context);
    if (!shown || shown === this.shownView) return;
    this.shownView = shown;
    const [across, down] = this.frameSize();
    const [x, y] = shown.pan;
    this.showView?.({ pan: [x * across, y * down], zoom: shown.zoom });
  }

  private follow(context: TemplateContext): void {
    const view = cameraView(context);
    if (!view || view.key === this.appliedCamera || !this.cameraRigs) return;
    if (view.mode === 'free') this.freeCamera?.enable();
    else {
      this.freeCamera?.disable();
      this.cameraRig = this.cameraRigs.attach(0, { position: view.position });
    }
    this.appliedCamera = view.key;
  }

  private syncViews(context: TemplateContext): void {
    this.syncWalkers(context);
    for (const view of this.startViews) view.setVisible(context.editing?.() ?? false);
    for (const [playerIndex, player] of context.state.players) {
      let view = this.playerViews.get(playerIndex);
      if (!view) {
        view = this.add.rectangle(player.pos.x, player.pos.y, PLAYER_WIDTH, PLAYER_HEIGHT, 0x56c7ff);
        view.setOrigin(0.5, 0);
        this.playerViews.set(playerIndex, view);
      }
      view.setPosition(player.pos.x, player.pos.y);
    }

    for (const [playerIndex, view] of this.playerViews) {
      if (context.state.players.has(playerIndex)) continue;
      view.destroy();
      this.playerViews.delete(playerIndex);
    }
  }

  private syncWalkers({ arena }: TemplateContext): void {
    for (const { id, x, y } of arena.walkers) {
      let view = this.walkerViews.get(id);
      if (!view) {
        view = this.add.rectangle(x, y, WALKER_SIZE, WALKER_SIZE, 0xe0675a).setOrigin(0.5, 1);
        this.walkerViews.set(id, view);
      }
      view.setPosition(x, y);
    }
    for (const [id, view] of this.walkerViews) {
      if (arena.walkers.some((walker) => walker.id === id)) continue;
      view.destroy();
      this.walkerViews.delete(id);
    }
  }
}
