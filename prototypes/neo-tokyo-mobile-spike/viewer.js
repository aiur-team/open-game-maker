// Minimal viewer for one exported Neo Tokyo street: load a .glb, drag to orbit, pinch/scroll to zoom. No gameplay.
// ?scene=<file under /scene/> (default area.glb), ?tour=1 flies a fixed loop for measurement, ?dpr=<n> caps the
// pixel ratio. window.__nt carries the load marks and renderer stats that measure.mjs reads.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const params = new URLSearchParams(location.search);
const nt = (window.__nt = { t0: performance.now(), marks: {}, ready: false });
const mark = (name) => (nt.marks[name] = Math.round(performance.now() - nt.t0));

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, Number(params.get('dpr') ?? 2)));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.info.autoReset = false;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0d1a);
scene.fog = new THREE.Fog(0x0b0d1a, 60, 220);
scene.add(new THREE.HemisphereLight(0xb8c4ff, 0x40303a, 2.2));
const sun = new THREE.DirectionalLight(0xffe6f0, 2.4);
sun.position.set(30, 60, 20);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const loader = new GLTFLoader()
  .setMeshoptDecoder(MeshoptDecoder)
  .setKTX2Loader(new KTX2Loader().setTranscoderPath('/three/examples/jsm/libs/basis/').detectSupport(renderer));

mark('start');
const gltf = await loader.loadAsync(`/scene/${params.get('scene') ?? 'area.glb'}`);
mark('loaded');
scene.add(gltf.scene);
if (params.get('mat') === 'basic') {
  // Stand-in for baked lighting: colour textures only, no per-pixel lighting.
  gltf.scene.traverse((o) => {
    if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ map: o.material.map, color: o.material.color });
  });
}

// Aim at the street, not the bounding box: the box also spans tall buildings at the edges. The median of every
// mesh instance's position sits where the props are dense.
const xs = [];
const zs = [];
const ys = [];
const p = new THREE.Vector3();
const m = new THREE.Matrix4();
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const n = o.isInstancedMesh ? o.count : 1;
  for (let i = 0; i < n; i += 1) {
    if (o.isInstancedMesh) o.getMatrixAt(i, m);
    else m.identity();
    p.setFromMatrixPosition(m.premultiply(o.matrixWorld));
    xs.push(p.x);
    ys.push(p.y);
    zs.push(p.z);
  }
});
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
const center = new THREE.Vector3(median(xs), median(ys), median(zs));
const box = new THREE.Box3().setFromObject(gltf.scene);
const size = box.getSize(new THREE.Vector3());
const radius = 14;
const eye = center.y + 1.7;
controls.target.set(center.x, eye, center.z);
camera.position.set(center.x + radius, eye + 3, center.z + radius);
nt.bounds = { size: size.toArray().map((v) => Math.round(v)) };

await renderer.compileAsync(scene, camera);
mark('compiled');

// GPU time per frame (EXT_disjoint_timer_query_webgl2), independent of how starved the main thread is.
const gl = renderer.getContext();
const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const gpuMs = [];
let query = null;
const tour = params.has('tour');
let first = true;
const frameTimes = [];
let last = performance.now();
renderer.setAnimationLoop((now) => {
  if (tour) {
    const a = (now / 1000) * 0.25;
    camera.position.set(center.x + Math.cos(a) * radius, eye + 3, center.z + Math.sin(a) * radius);
  }
  controls.update();
  renderer.info.reset();
  if (query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
    if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuMs.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
    gl.deleteQuery(query);
    query = null;
    if (gpuMs.length > 600) gpuMs.shift();
  }
  const timing = timer && !query;
  if (timing) {
    query = gl.createQuery();
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
  }
  renderer.render(scene, camera);
  if (timing) gl.endQuery(timer.TIME_ELAPSED_EXT);
  if (first) {
    first = false;
    mark('frame0');
    nt.ready = true;
  }
  frameTimes.push(now - last);
  last = now;
  if (frameTimes.length > 600) frameTimes.shift();
  nt.stats = {
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
  };
  nt.frameTimes = frameTimes;
  nt.gpuMs = timer ? gpuMs : null;
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
