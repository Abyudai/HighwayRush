import * as THREE from 'three';
import { createSeededRandom } from './placement.js';

const MAX_BIRDS = 18;

// Instanced flocks: 2 draw calls total (bodies + wings) instead of 54 meshes.
// Birds stay far to the sides so they never feel like obstacles.
export class Birds {
  constructor(scene, count) {
    this.root = new THREE.Group();
    scene.add(this.root);

    this.bodyGeometry = new THREE.SphereGeometry(0.16, 6, 4);
    this.wingGeometry = new THREE.BoxGeometry(1, 0.06, 0.32);
    this.material = new THREE.MeshStandardMaterial({
      color: 0x2b3038, roughness: 0.95, flatShading: true,
    });

    this.bodyMesh = new THREE.InstancedMesh(this.bodyGeometry, this.material, MAX_BIRDS);
    this.wingMesh = new THREE.InstancedMesh(this.wingGeometry, this.material, MAX_BIRDS * 2);
    this.bodyMesh.frustumCulled = false;
    this.wingMesh.frustumCulled = false;
    this.root.add(this.bodyMesh, this.wingMesh);

    this._dummy = new THREE.Object3D();
    this._wingDummy = new THREE.Object3D();
    this._birdMatrix = new THREE.Matrix4();

    this.randomSeed = 0x42495244; // "BIRD"
    this.random = createSeededRandom(this.randomSeed);
    this.birds = [];
    for (let i = 0; i < MAX_BIRDS; i++) {
      const side = this.random() < 0.5 ? -1 : 1;
      const x = side * (28 + this.random() * 57);
      const y = 14 + this.random() * 24;
      const z = -(25 + this.random() * 155);
      this.birds.push({
        x, y, z,
        flap: 7 + this.random() * 4,
        phase: this.random() * Math.PI * 2,
        drift: this.random() * 3 - 1.5,
        initial: { x, y, z },
      });
    }
    this.activeCount = 0;
    this.setCount(count);
    this._writeAll(0);
  }

  _writeAll(elapsed) {
    const count = this.activeCount;
    const d = this._dummy;
    const w = this._wingDummy;
    const bm = this._birdMatrix;
    for (let i = 0; i < count; i++) {
      const bird = this.birds[i];
      const yaw = Math.sin(elapsed * 0.3 + bird.phase) * 0.25;
      d.position.set(bird.x, bird.y, bird.z);
      d.rotation.set(0, yaw, 0);
      d.scale.set(1, 0.7, 2.4);
      d.updateMatrix();
      this.bodyMesh.setMatrixAt(i, d.matrix);

      // Build unscaled parent frame for the two pivoting wings.
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      bm.copy(d.matrix);

      const flap = Math.sin(elapsed * bird.flap + bird.phase) * 0.55;
      for (let s = 0; s < 2; s++) {
        const side = s === 0 ? -1 : 1;
        const rotZ = side * flap;
        const cos = Math.cos(rotZ);
        const sin = Math.sin(rotZ);
        const offset = side * 0.45;
        w.position.set(side * 0.05 + offset * cos, offset * sin, 0);
        w.rotation.set(0, 0, rotZ);
        w.scale.set(1, 1, 1);
        w.updateMatrix();
        w.matrix.premultiply(bm);
        this.wingMesh.setMatrixAt(i * 2 + s, w.matrix);
      }
    }
    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.wingMesh.instanceMatrix.needsUpdate = true;
  }

  reset() {
    this.random = createSeededRandom(this.randomSeed);
    for (const bird of this.birds) {
      bird.x = bird.initial.x;
      bird.y = bird.initial.y;
      bird.z = bird.initial.z;
    }
    this._writeAll(0);
  }

  update(delta, speed, elapsed) {
    if (this.activeCount <= 0) return;
    for (let i = 0; i < this.activeCount; i++) {
      const bird = this.birds[i];
      bird.z += (speed * 0.35 + Math.abs(bird.drift)) * delta;
      bird.x += Math.sin(elapsed * 0.35 + bird.phase) * bird.drift * delta;
      bird.y += Math.sin(elapsed * 0.7 + bird.phase) * 0.35 * delta;

      if (bird.z > 14) {
        bird.z = -(90 + this.random() * 100);
        bird.x = (this.random() < 0.5 ? -1 : 1) * (28 + this.random() * 57);
        bird.y = 14 + this.random() * 24;
      }
    }
    this._writeAll(elapsed);
  }

  setCount(count) {
    this.activeCount = Math.max(0, Math.min(MAX_BIRDS, Math.round(count) || 0));
    this.bodyMesh.count = this.activeCount;
    this.wingMesh.count = this.activeCount * 2;
  }

  dispose() {
    this.bodyGeometry.dispose();
    this.wingGeometry.dispose();
    this.material.dispose();
    this.root.removeFromParent();
  }
}
