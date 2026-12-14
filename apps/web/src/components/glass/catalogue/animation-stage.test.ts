import * as THREE from 'three';
import { expect, it } from 'vitest';
import { assertCompatibleClip, neutralizeMannequin, resourceResolver } from './animation-stage';

it('renders a marked mannequin in a neutral finish without touching other rigs', () => {
  const mannequinMaterial = new THREE.MeshStandardMaterial({ color: '#ff9900' });
  const heroMaterial = new THREE.MeshStandardMaterial({ color: '#cc2211' });
  const mannequin = new THREE.Mesh(new THREE.BoxGeometry(), mannequinMaterial);
  const hero = new THREE.Mesh(new THREE.BoxGeometry(), heroMaterial);
  document.documentElement.style.setProperty('--catalogue-mannequin', '#82796c');
  neutralizeMannequin(mannequin);
  document.documentElement.style.removeProperty('--catalogue-mannequin');
  expect(mannequinMaterial.color.getHexString()).toBe('82796c');
  expect(hero.material.color.getHexString()).toBe('cc2211');
});

it('resolves declared glTF buffers while blocking other network resources', () => {
  const resolve = resourceResolver('/api/catalog/assets/ship/media/source', undefined, [
    { path: 'ship.bin', url: '/api/catalog/assets/ship/media/source-file-0' },
  ]);
  expect(resolve('/api/catalog/assets/ship/media/ship.bin')).toBe('/api/catalog/assets/ship/media/source-file-0');
  expect(resolve('https://example.com/private.bin')).toBe('/api/catalog/unavailable-resource');
});

it('resolves clip and rig resources relative to their own sources', () => {
  const resolve = resourceResolver(
    '/api/catalog/assets/clip/media/source',
    '/api/catalog/assets/hero/media/source',
    [{ path: 'clip.bin', url: '/api/catalog/assets/clip/media/source-file-0' }],
    [{ path: 'hero.bin', url: '/api/catalog/assets/hero/media/source-file-0' }],
  );
  expect(resolve('/api/catalog/assets/clip/media/clip.bin')).toBe('/api/catalog/assets/clip/media/source-file-0');
  expect(resolve('/api/catalog/assets/hero/media/hero.bin')).toBe('/api/catalog/assets/hero/media/source-file-0');
  expect(resolve('/api/catalog/assets/hero/media/not-declared.bin')).toBe('/api/catalog/unavailable-resource');
});

it('rejects a clip when the hero rig lacks a named animation node', () => {
  const hero = new THREE.Group();
  const bone = new THREE.Bone();
  bone.name = 'hand';
  hero.add(bone);
  const compatible = new THREE.AnimationClip('wave', 1, [
    new THREE.NumberKeyframeTrack('hand.position[x]', [0, 1], [0, 1]),
  ]);
  const incompatible = new THREE.AnimationClip('wave', 1, [
    new THREE.NumberKeyframeTrack('foot.position[x]', [0, 1], [0, 1]),
  ]);
  const missingBone = new THREE.AnimationClip('wave', 1, [
    new THREE.NumberKeyframeTrack('.bones[foot].position[x]', [0, 1], [0, 1]),
  ]);
  expect(() => assertCompatibleClip(hero, compatible)).not.toThrow();
  expect(() => assertCompatibleClip(hero, incompatible)).toThrow('foot');
  expect(() => assertCompatibleClip(hero, missingBone)).toThrow('foot');
});
