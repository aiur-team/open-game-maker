import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { apiResourceCredentials, apiResourceUrl } from '../../lib/api/origin';

export function sceneImageUrl(image: HTMLImageElement, url: string): string {
  const credentials = apiResourceCredentials(url);
  if (credentials) image.crossOrigin = credentials;
  return apiResourceUrl(url);
}

export function loadSceneModel(loader: GLTFLoader, url: string) {
  if (apiResourceCredentials(url) === 'use-credentials')
    loader.setWithCredentials(true).setCrossOrigin('use-credentials');
  return loader.loadAsync(apiResourceUrl(url));
}
