import {
  BoxGeometry,
  BufferAttribute,
  Color,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  WebGLRenderer,
  type Material,
} from 'three';

import type { Runtime } from '../../core/runtime.js';
import { bindLook } from '../three.js';
import type { Figures } from './game.js';

const GREEN = '#68a040';

export function startThree(runtime: Runtime<unknown, unknown>, parent: HTMLElement): Promise<Figures> {
  const renderer = new WebGLRenderer({ preserveDrawingBuffer: true });
  renderer.setSize(640, 160);
  parent.append(renderer.domElement);
  const scene = new Scene();
  const camera = new OrthographicCamera(0, 640, 160, 0, -100, 100);
  const places = new Map<string, number>();
  const box = new BoxGeometry(40, 40, 40);
  const place = (name: string, node: Mesh | Sprite) => {
    const x = 35 + places.size * 64;
    node.position.set(x, 80, 0);
    places.set(name, x);
    scene.add(node);
    return node;
  };
  /* One material on both, as models of one pack have. */
  const shared = new MeshBasicMaterial({ color: GREEN });
  bindLook(runtime.looks, place('scout', new Mesh(box, shared)), { kind: 'scout', group: 'enemy' });
  bindLook(runtime.looks, place('hero', new Mesh(box, shared)), { kind: 'hero', group: 'player' });

  const painted = box.clone();
  const green = new Color(GREEN).toArray();
  const colours = Float32Array.from({ length: painted.attributes.position!.count * 3 }, (_, at) => green[at % 3]!);
  painted.setAttribute('color', new BufferAttribute(colours, 3));
  bindLook(runtime.looks, place('vertices', new Mesh(painted, new MeshBasicMaterial({ vertexColors: true }))), {
    group: 'enemy',
  });

  const sprite = place('sprite', new Sprite(new SpriteMaterial({ color: GREEN })));
  sprite.scale.set(40, 40, 1);
  bindLook(runtime.looks, sprite, { group: 'enemy' });

  /* No light, so only what glows is seen. */
  const struck = place('struck', new Mesh(box, new MeshStandardMaterial({ color: GREEN }))) as Mesh;
  bindLook(runtime.looks, struck, { group: 'enemy' });

  /* A pooled figure: bound, let go and bound again, with its materials kept. */
  const pooled = place('pooled', new Mesh(box, new MeshBasicMaterial({ color: GREEN })));
  const letGo = bindLook(runtime.looks, pooled, { group: 'enemy' }, { own: true });
  renderer.render(scene, camera);
  letGo();
  bindLook(runtime.looks, pooled, { group: 'enemy' }, { own: true });

  const copied = place('copied', (scene.children[0] as Mesh).clone());
  bindLook(runtime.looks, copied, { group: 'enemy' });

  const own = new ShaderMaterial({
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }',
  });
  bindLook(runtime.looks, place('shader', new Mesh(box, own)), { group: 'enemy' });

  runtime.onFrame(() => renderer.render(scene, camera));
  return Promise.resolve({
    pixel(figure) {
      renderer.render(scene, camera);
      const pixel = new Uint8Array(4);
      const gl = renderer.getContext();
      gl.readPixels(places.get(figure)!, 80, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Promise.resolve([...pixel.slice(0, 3)]);
    },
    spawn: () => void bindLook(runtime.looks, place('late', new Mesh(box, shared)), { kind: 'scout', group: 'enemy' }),
    flash: (on) => void (struck.material as Material & { emissive: Color }).emissive.set(on ? '#ffffff' : '#000000'),
  });
}
