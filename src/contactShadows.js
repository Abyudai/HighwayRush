import * as THREE from 'three';

// Soft radial contact-shadow decal. Real directional shadows remain the
// primary shadow source; these decals add the tight, dark occlusion directly
// under vehicles that shadow maps cannot resolve at typical resolutions.
let sharedTexture = null;

export function getContactShadowTexture() {
  if (sharedTexture) return sharedTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  // Layered radial falloff: dense core under the chassis, long soft penumbra.
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  gradient.addColorStop(0.0, 'rgba(0, 0, 0, 0.92)');
  gradient.addColorStop(0.32, 'rgba(0, 0, 0, 0.72)');
  gradient.addColorStop(0.62, 'rgba(0, 0, 0, 0.30)');
  gradient.addColorStop(0.85, 'rgba(0, 0, 0, 0.08)');
  gradient.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  sharedTexture = texture;
  return texture;
}

export function createContactShadowMaterial(opacity = 0.5) {
  return new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    color: 0x000000,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export function disposeContactShadowTexture() {
  if (sharedTexture) {
    sharedTexture.dispose();
    sharedTexture = null;
  }
}
