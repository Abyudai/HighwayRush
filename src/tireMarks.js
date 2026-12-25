import * as THREE from 'three';

const MAX_MARKS = 180;
const MARK_LIFE = 2.6;

// Single-draw-call instanced skid/tire marks on the asphalt surface.
// Spawns during hard braking, aggressive lane changes, or post-impact traction loss.
export class TireMarkSystem {
  constructor(scene) {
    this.geometry = new THREE.PlaneGeometry(0.18, 1.0);
    this.geometry.rotateX(-Math.PI / 2);

    this.material = new THREE.MeshBasicMaterial({
      color: 0x111215,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_MARKS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);

    this.marks = Array.from({ length: MAX_MARKS }, () => ({
      active: false,
      x: 0,
      z: 0,
      yaw: 0,
      length: 0.5,
      age: 0,
    }));
    this.cursor = 0;
    this.spawnAccum = 0;
    this.dummy = new THREE.Object3D();
    this.reset();
  }

  reset() {
    for (const m of this.marks) m.active = false;
    this.cursor = 0;
    this.spawnAccum = 0;
    this.writeMatrices();
  }

  emit(x, z, yaw, length) {
    const m = this.marks[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_MARKS;
    m.active = true;
    m.x = x;
    m.z = z;
    m.yaw = yaw;
    m.length = Math.max(0.35, length);
    m.age = 0;
  }

  update(delta, speed, bikeX, physics, loss = 0) {
    if (!(delta > 0)) return;
    const move = speed * delta;

    for (let i = 0; i < MAX_MARKS; i++) {
      const m = this.marks[i];
      if (!m.active) continue;
      m.z += move;
      m.age += delta;
      if (m.age >= MARK_LIFE || m.z > 20) m.active = false;
    }

    const hardBrake = physics.brake > 0.65 && speed > 8;
    const hardTurn = Math.abs(physics.lateralVelocity) > 6.4 && speed > 10;
    const slip = loss > 0.25 && speed > 5;

    if (hardBrake || hardTurn || slip) {
      this.spawnAccum += move;
      if (this.spawnAccum >= 0.45) {
        const len = Math.min(1.6, this.spawnAccum + 0.15);
        this.spawnAccum = 0;
        const yaw = -Math.atan2(physics.lateralVelocity, Math.max(8, speed));
        this.emit(bikeX, 1.25, yaw, len);
      }
    } else {
      this.spawnAccum = 0;
    }

    this.writeMatrices();
  }

  writeMatrices() {
    const d = this.dummy;
    for (let i = 0; i < MAX_MARKS; i++) {
      const m = this.marks[i];
      if (!m.active) {
        d.position.set(0, -10, 0);
        d.scale.set(0, 0, 0);
      } else {
        const fade = 1 - m.age / MARK_LIFE;
        d.position.set(m.x, 0.016, m.z);
        d.rotation.set(0, m.yaw, 0);
        d.scale.set(fade, 1, m.length);
      }
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
