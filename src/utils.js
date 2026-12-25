import * as THREE from 'three';

export function rand(min, max) {
  return min + Math.random() * (max - min);
}

export function randInt(min, max) {
  return Math.floor(rand(min, max + 1));
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Frame-rate independent smoothing. Larger `speed` reaches the target faster.
export function damp(current, target, speed, delta) {
  return lerp(current, target, 1 - Math.exp(-speed * delta));
}

const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));

function makeTileNoise(random, grid) {
  const data = new Float32Array(grid * grid);
  for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1;
  return (u, v) => {
    const x = u * grid;
    const y = v * grid;
    const x0 = Math.floor(x) % grid;
    const y0 = Math.floor(y) % grid;
    const x1 = (x0 + 1) % grid;
    const y1 = (y0 + 1) % grid;
    let tx = x - Math.floor(x);
    let ty = y - Math.floor(y);
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const a = data[y0 * grid + x0] * (1 - tx) + data[y0 * grid + x1] * tx;
    const b = data[y1 * grid + x0] * (1 - tx) + data[y1 * grid + x1] * tx;
    return a * (1 - ty) + b * ty;
  };
}

// Tileable, low-contrast natural surface texture. Unlike per-pixel white
// noise this is built from wrap-around value-noise octaves, so it reads as
// asphalt/grass/soil instead of a shimmering static pattern at speed.
export function createNaturalTexture({
  size = 512,
  base = [70, 72, 76],
  variation = 8,
  grain = 4,
  tint = [0, 0, 0],
  repeat = [1, 1],
  anisotropy = 8,
  random = Math.random,
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  const n1 = makeTileNoise(random, 4);
  const n2 = makeTileNoise(random, 11);
  const n3 = makeTileNoise(random, 29);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const coarse = n1(u, v) * 0.5 + n2(u, v) * 0.32 + n3(u, v) * 0.18;
      const fine = random() - 0.5;
      const tintWave = n2(u + 0.37, v + 0.61) * 0.5;
      const idx = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) {
        image.data[idx + c] = clampByte(
          base[c] + coarse * variation + fine * grain + tintWave * tint[c]
        );
      }
      image.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.anisotropy = anisotropy;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Yellow diamond warning sign used beside real road junctions.
export function createJunctionSignTexture(kind = 'fourway') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e7b62f';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#191b1f';
  ctx.lineWidth = 7;
  ctx.strokeRect(5, 5, 118, 118);
  ctx.strokeStyle = '#191b1f';
  ctx.lineWidth = 10;
  ctx.beginPath();
  if (kind === 'fourway') {
    ctx.moveTo(64, 22); ctx.lineTo(64, 106);
    ctx.moveTo(22, 64); ctx.lineTo(106, 64);
  } else {
    ctx.moveTo(64, 20); ctx.lineTo(64, 108);
    ctx.moveTo(64, 64); ctx.lineTo(106, 64);
  }
  ctx.stroke();
  ctx.fillStyle = '#e7b62f';
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Octagonal STOP sign with transparent corners for unsignalized junctions.
export function createStopSignTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  const octagon = (radius) => {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI / 8) + (i / 8) * Math.PI * 2;
      const px = 64 + Math.cos(angle) * radius;
      const py = 64 + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };
  octagon(62);
  ctx.fillStyle = '#b3202a';
  ctx.fill();
  ctx.lineWidth = 5;
  octagon(55);
  ctx.strokeStyle = '#f4f1ea';
  ctx.stroke();
  ctx.fillStyle = '#f4f1ea';
  ctx.font = '900 37px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('STOP', 64, 67);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Builds a small noise texture in a canvas. Used for asphalt, gravel and grass
// so we do not need to download any image files.
export function createNoiseTexture({
  size = 256,
  base = [70, 70, 74],
  variance = 12,
  repeat = [1, 1],
  srgb = true,
  streaks = false,
  random = Math.random,
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);

  for (let i = 0; i < image.data.length; i += 4) {
    const n = (random() - 0.5) * variance * 2;
    image.data[i] = clampByte(base[0] + n);
    image.data[i + 1] = clampByte(base[1] + n);
    image.data[i + 2] = clampByte(base[2] + n);
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  if (streaks) {
    ctx.globalAlpha = 0.07;
    ctx.strokeStyle = '#000000';
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      const x = random() * size;
      ctx.moveTo(x, 0);
      ctx.lineTo(x + (random() - 0.5) * 36, size);
      ctx.lineWidth = 0.4 + random() * 0.8;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.anisotropy = 4;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// A rough window pattern for distant buildings. The same texture is used as a
// colour map and an emissive map so windows can glow at night.
export function createWindowTexture(random = Math.random) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b2028';
  ctx.fillRect(0, 0, 64, 128);

  for (let y = 6; y < 128; y += 12) {
    for (let x = 6; x < 64; x += 12) {
      const lit = random() > 0.45;
      ctx.fillStyle = lit ? '#c9d8ef' : '#252c38';
      ctx.fillRect(x, y, 7, 7);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 4);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Small equirectangular sky gradient used as a cheap reflection source for
// glass and metallic paint. No image downloads required.
export function createEnvironmentMap() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#4d8fd8');
  gradient.addColorStop(0.42, '#bcd8ef');
  gradient.addColorStop(0.52, '#e8e2d2');
  gradient.addColorStop(0.58, '#6f835d');
  gradient.addColorStop(1, '#2f3a2b');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);

  const glow = ctx.createRadialGradient(360, 80, 4, 360, 80, 70);
  glow.addColorStop(0, 'rgba(255,244,210,0.95)');
  glow.addColorStop(1, 'rgba(255,244,210,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(280, 0, 160, 160);

  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Basic cleanup helper. Kept simple on purpose: everything we build is owned
// by the game and disposed only when a whole subsystem is rebuilt.
export function disposeTree(root) {
  root.traverse((object) => {
    if (object.geometry) object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      for (const key of ['map', 'emissiveMap', 'roughnessMap', 'normalMap', 'bumpMap', 'metalnessMap', 'aoMap', 'alphaMap', 'clearcoatNormalMap']) {
        if (material[key]) material[key].dispose();
      }
      material.dispose();
    }
  });
}
