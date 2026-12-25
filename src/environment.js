import * as THREE from 'three';
import { ROAD } from './config.js';
import {
  clamp,
  createNaturalTexture,
  createJunctionSignTexture,
  createStopSignTexture,
  createWindowTexture,
  disposeTree,
} from './utils.js';
import {
  applyLeafTranslucency,
  applyParallaxOcclusion,
  createAsphaltHeightTexture,
} from './advancedMaterials.js';
import {
  WORLD,
  JUNCTIONS,
  SIDE_ROAD,
  INTERSECTION_HALF_Z,
  PlacementValidator,
  makeBox,
} from './placement.js';

const ASPHALT_REPEAT_Y = 64;
const ROAD_GAP_HALF = 11; // lane paint stops this far from a junction centre
// Match Ultra's vegetationScale (1.35) so Ultra renders genuinely denser
// foliage than High instead of clipping at the 1.0 pool size.
const VEGETATION_POOL_SCALE = 1.35;

// Soft, irregular foliage blob: a displaced, indexed sphere keeps smooth
// normals and an organic silhouette while still rendering as one instanced
// draw call per tree layer.
function makeFoliageGeometry(segW, segH, amount = 1) {
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = 1 + amount * (
      0.115 * Math.sin(v.x * 4.7 + v.y * 3.3 + 0.4)
      + 0.08 * Math.sin(v.z * 5.9 - v.x * 2.1)
      + 0.05 * Math.cos(v.y * 7.3 + v.z * 3.7)
    );
    pos.setXYZ(i, v.x * n, v.y * n * 0.92, v.z * n);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// One draw call per repeated object type. X positions are chosen once by the
// placement validator and NEVER changed when an instance wraps, so a valid
// layout stays valid forever.
class Scroller {
  constructor(mesh, items, span = ROAD.segment) {
    this.mesh = mesh;
    this.items = items;
    this.span = span;
    this.initialZ = items.map((item) => item.z);
    this.dummy = new THREE.Object3D();

    items.forEach((item, i) => {
      if (item.color) mesh.setColorAt(i, item.color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.write();
  }

  update(delta, speed) {
    const move = speed * delta;
    if (move === 0) return;
    for (const item of this.items) {
      item.z += move;
      while (item.z > 24) item.z -= this.span;
    }
    this.write();
  }

  write() {
    const d = this.dummy;
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      d.position.set(item.x, item.y || 0, item.z);
      d.rotation.set(0, item.rot || 0, 0);
      d.scale.set(item.sx ?? 1, item.sy ?? 1, item.sz ?? 1);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset() {
    this.items.forEach((item, i) => { item.z = this.initialZ[i]; });
    this.write();
  }
}

const sideBias = (z) => Math.sin(z * 0.0123 + 0.8) * 0.72 + Math.sin(z * 0.029 - 0.4) * 0.28;

export class Environment {
  constructor(scene, preset) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);

    this.preset = preset;
    this.span = ROAD.segment;
    this.scrollGroups = [];
    this.scrollers = [];
    this.streetLights = [];
    this.junctionViews = new Map();
    this.signalViews = new Map();
    this.nightFactor = 0;
    this.vegetationDensity = 1;
    this._nearestD = new Float32Array(4);
    this._nearestL = new Array(4).fill(null);

    // Deterministic, validated placement.
    this.placement = new PlacementValidator(this.span);
    this.random = () => this.placement.random();
    this.range = (a, b) => this.placement.range(a, b);
    this.pick = (list) => this.placement.pick(list);

    this.buildMaterials();
    this.buildGround();
    this.buildRoad();
    this.buildJunctions();
    this.buildStreetFurniture();
    this.buildRoadDetails();
    this.buildVegetation();
    this.buildBuildings();
    this.buildHorizon();
    this.buildDust();

    this.placementReport = this.placement.validateSection('highway');
    if (!this.placementReport.valid) {
      console.warn('Placement violations:', this.placementReport.violations.slice(0, 12));
    }

    this.setQuality(preset);
  }

  // -------------------------------------------------------------------------
  // Materials
  // -------------------------------------------------------------------------

  buildMaterials() {
    this.mats = {
      shoulder: new THREE.MeshStandardMaterial({
        map: createNaturalTexture({
          size: 256, base: [111, 104, 91], variation: 11, grain: 3, tint: [3, 2, 1],
          repeat: [2, 96], random: this.random,
        }),
        roughness: 1,
      }),
      grass: new THREE.MeshStandardMaterial({
        map: createNaturalTexture({
          size: 512, base: [83, 108, 65], variation: 14, grain: 3, tint: [5, 7, 2],
          repeat: [32, 32], random: this.random,
        }),
        roughness: 1,
      }),
      paint: new THREE.MeshStandardMaterial({ color: 0xd9d9d3, roughness: 0.78 }),
      yellow: new THREE.MeshStandardMaterial({ color: 0xd3ad4a, roughness: 0.8 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x8f989f, metalness: 0.72, roughness: 0.48 }),
      darkMetal: new THREE.MeshStandardMaterial({ color: 0x494f56, metalness: 0.58, roughness: 0.52 }),
      trunk: new THREE.MeshStandardMaterial({ color: 0x5a4534, roughness: 1 }),
      leaf: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96 }),
      bush: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }),
      rock: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
      lamp: new THREE.MeshStandardMaterial({
        color: 0xfff1c9, emissive: 0xffd88a, emissiveIntensity: 0.02, roughness: 0.4,
      }),
      signBlue: new THREE.MeshStandardMaterial({ color: 0x23598f, roughness: 0.62 }),
      signGreen: new THREE.MeshStandardMaterial({ color: 0x226444, roughness: 0.62 }),
      signWarning: new THREE.MeshStandardMaterial({
        map: createJunctionSignTexture('fourway'), roughness: 0.6,
      }),
      signWarningT: new THREE.MeshStandardMaterial({
        map: createJunctionSignTexture('t'), roughness: 0.6,
      }),
      stopSign: new THREE.MeshStandardMaterial({
        map: createStopSignTexture(), transparent: true, alphaTest: 0.45,
        roughness: 0.55, side: THREE.DoubleSide,
      }),
    };

    // Back-lit leaf translucency (quality-scaled through shared uniforms).
    applyLeafTranslucency(this.mats.leaf, { strength: 1 });
    applyLeafTranslucency(this.mats.bush, { strength: 0.8 });

    const windowTexture = createWindowTexture(this.random);
    this.mats.building = new THREE.MeshStandardMaterial({
      map: windowTexture,
      emissiveMap: windowTexture,
      emissive: 0xffffff,
      emissiveIntensity: 0,
      roughness: 0.9,
    });
  }

  // -------------------------------------------------------------------------
  // Ground and road
  // -------------------------------------------------------------------------

  buildGround() {
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500), this.mats.grass);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.set(0, -0.08, -280);
    this.ground.receiveShadow = true;
    this.root.add(this.ground);

    // Hills are placed irregularly rather than mirrored left/right.
    const hillMat = new THREE.MeshStandardMaterial({ color: 0x647b57, roughness: 1 });
    const hillGeo = new THREE.SphereGeometry(1, 12, 8);
    for (let i = 0; i < 24; i++) {
      const hill = new THREE.Mesh(hillGeo, hillMat);
      const side = this.random() < 0.5 ? -1 : 1;
      hill.position.set(
        side * this.range(70, 260),
        -2.4,
        -this.range(20, 640)
      );
      hill.scale.set(this.range(24, 76), this.range(4, 14), this.range(18, 58));
      hill.rotation.y = this.range(0, Math.PI);
      this.root.add(hill);
    }
  }

  buildRoad() {
    const asphaltMap = createNaturalTexture({
      size: 512,
      base: [67, 69, 73],
      variation: 7,
      grain: 4,
      tint: [2, 2, 3],
      repeat: [3, ASPHALT_REPEAT_Y],
      random: this.random,
    });
    this.asphaltMap = asphaltMap;
    this.asphaltTileLength = ROAD.visualLength / ASPHALT_REPEAT_Y;
    this.roadCenterZ = 40 - ROAD.visualLength / 2;

    // Procedural height field shared by the main and side asphalt for
    // parallax occlusion mapping (High / Ultra).
    this.asphaltHeightMap = createAsphaltHeightTexture(this.random, 256);
    const asphaltMat = new THREE.MeshStandardMaterial({
      map: asphaltMap, roughness: 0.94, metalness: 0.01,
    });
    applyParallaxOcclusion(asphaltMat, this.asphaltHeightMap, { depth: 0.0075 });
    this.asphaltMat = asphaltMat;
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD.width, ROAD.visualLength), asphaltMat
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, this.roadCenterZ);
    road.receiveShadow = true;
    this.root.add(road);

    const sideMap = asphaltMap.clone();
    sideMap.repeat.set(1, 7);
    sideMap.needsUpdate = true;
    this.sideAsphaltMap = sideMap;
    this.mats.sideAsphalt = new THREE.MeshStandardMaterial({
      map: sideMap, roughness: 0.94, metalness: 0.01,
    });
    applyParallaxOcclusion(this.mats.sideAsphalt, this.asphaltHeightMap, { depth: 0.0075 });

    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(
        new THREE.PlaneGeometry(ROAD.shoulder, ROAD.visualLength), this.mats.shoulder
      );
      shoulder.rotation.x = -Math.PI / 2;
      shoulder.position.set(side * (ROAD.width / 2 + ROAD.shoulder / 2), 0.004, this.roadCenterZ);
      shoulder.receiveShadow = true;
      this.root.add(shoulder);
    }

    const box = new THREE.BoxGeometry(1, 1, 1);
    this._boxGeometry = box;

    // Solid lines are periodic instanced segments with a clean gap through
    // every junction. They scroll with the road, so gaps always line up with
    // the moving junction geometry.
    this.addPeriodicSolidLine(-7.05, 0.15, this.mats.paint);
    this.addPeriodicSolidLine(7.05, 0.15, this.mats.paint);
    this.addPeriodicSolidLine(-0.16, 0.11, this.mats.yellow);
    this.addPeriodicSolidLine(0.16, 0.11, this.mats.yellow);

    // Dashed lane dividers: exactly 60 per side per 600 m period.
    const dashItems = [];
    for (const x of [-3.5, 3.5]) {
      for (let i = 0; i < 60; i++) {
        const z = 20 - i * 10;
        if (JUNCTIONS.some((j) => Math.abs(z - j.z) < ROAD_GAP_HALF + 3)) continue;
        dashItems.push({ x, y: 0.022, z, sx: 0.15, sy: 0.014, sz: 4.2 });
      }
    }
    const dashes = new THREE.InstancedMesh(box, this.mats.paint, dashItems.length);
    dashes.receiveShadow = true;
    this.scrollers.push(new Scroller(dashes, dashItems, ROAD.segment));
    this.root.add(dashes);

    // Guardrails are segmented at junction mouths so side roads can actually
    // connect to the highway. Posts skip the same gaps.
    for (const side of [-1, 1]) {
      const railItems = [];
      const gaps = JUNCTIONS.filter((j) => j.sides.includes(side)).map((j) => j.z);
      const gapHalf = SIDE_ROAD.halfWidth + 0.9;
      const start = 24 - ROAD.segment;
      let cursor = start;
      const intervals = [];
      for (const z of gaps.slice().sort((a, b) => a - b)) {
        if (z - gapHalf > cursor) intervals.push([cursor, z - gapHalf]);
        cursor = Math.max(cursor, z + gapHalf);
      }
      if (cursor < 24) intervals.push([cursor, 24]);
      for (const [a, b] of intervals) {
        const len = b - a;
        if (len < 0.2) continue;
        const z = (a + b) / 2;
        railItems.push({ x: side * WORLD.guardrailX, y: 0.82, z, sx: 0.12, sy: 0.28, sz: len });
        railItems.push({ x: side * WORLD.guardrailX, y: 0.52, z, sx: 0.12, sy: 0.28, sz: len });
      }
      const rails = new THREE.InstancedMesh(box, this.mats.metal, railItems.length);
      rails.castShadow = true;
      this.scrollers.push(new Scroller(rails, railItems, ROAD.segment));
      this.root.add(rails);

      const postItems = [];
      for (let i = 0; i < 120; i++) {
        const z = 20 - i * 5;
        if (gaps.some((jz) => Math.abs(z - jz) < gapHalf)) continue;
        postItems.push({
          x: side * WORLD.guardrailX, y: 0.45, z, sx: 0.13, sy: 0.9, sz: 0.13,
        });
      }
      const posts = new THREE.InstancedMesh(box, this.mats.darkMetal, postItems.length);
      posts.castShadow = true;
      this.scrollers.push(new Scroller(posts, postItems, ROAD.segment));
      this.root.add(posts);
    }
  }

  addPeriodicSolidLine(x, width, material) {
    const start = 24 - ROAD.segment;
    const items = [];
    let cursor = start;
    const sorted = JUNCTIONS.slice().sort((a, b) => a.z - b.z);
    for (const j of sorted) {
      const a = j.z - ROAD_GAP_HALF;
      if (a > cursor) {
        const b = a;
        items.push({ x, y: 0.021, z: (cursor + b) / 2, sx: width, sy: 0.012, sz: b - cursor });
      }
      cursor = Math.max(cursor, j.z + ROAD_GAP_HALF);
    }
    if (cursor < 24) {
      items.push({ x, y: 0.021, z: (cursor + 24) / 2, sx: width, sy: 0.012, sz: 24 - cursor });
    }
    const mesh = new THREE.InstancedMesh(this._boxGeometry, material, items.length);
    mesh.receiveShadow = true;
    this.scrollers.push(new Scroller(mesh, items, ROAD.segment));
    this.root.add(mesh);
  }

  addScrollGroup(group) {
    group.userData.wrapVersion = 0;
    this.root.add(group);
    this.scrollGroups.push({
      group, span: this.span, initialZ: group.position.z, wrapVersion: 0,
    });
  }

  // -------------------------------------------------------------------------
  // Real road junctions: geometry, markings, signals and signs
  // -------------------------------------------------------------------------

  makeSignalLensSet() {
    const make = (color, emissive) => new THREE.MeshStandardMaterial({
      color, emissive, emissiveIntensity: 0.04, roughness: 0.35,
    });
    return {
      red: make(0x621313, 0xff2727),
      amber: make(0x61420d, 0xffb21e),
      green: make(0x0e532a, 0x2cff78),
    };
  }

  applyLensState(set, state) {
    const boost = 2.8 + this.nightFactor * 0.9;
    set.red.emissiveIntensity = state === 'red' ? boost : 0.035;
    set.amber.emissiveIntensity = state === 'amber' ? boost : 0.035;
    set.green.emissiveIntensity = state === 'green' ? boost : 0.035;
  }

  setSignalState(junctionId, mainState, sideState) {
    const view = this.signalViews.get(junctionId);
    if (!view) return;
    if (view.mainState === mainState && view.sideState === sideState) return;
    view.mainState = mainState;
    view.sideState = sideState;
    this.applyLensState(view.main, mainState);
    this.applyLensState(view.side, sideState);
  }

  buildJunctions() {
    const box = this._boxGeometry;
    this.intersections = [];
    const lensGeometry = new THREE.SphereGeometry(0.135, 10, 8);
    this._lensGeometry = lensGeometry;
    const sideLength = SIDE_ROAD.length;
    const sideHalf = SIDE_ROAD.halfWidth;

    for (const junction of JUNCTIONS) {
      const group = new THREE.Group();
      group.position.z = junction.z;
      const addBox = (material, x, y, z, sx, sy, sz) => {
        const mesh = new THREE.Mesh(box, material);
        mesh.position.set(x, y, z);
        mesh.scale.set(sx, sy, sz);
        group.add(mesh);
        return mesh;
      };

      // --- Side-road carriageways connecting to the highway edges.
      for (const side of junction.sides) {
        const roadCenterX = side * (ROAD.width / 2 + sideLength / 2);
        const sideRoad = new THREE.Mesh(
          new THREE.PlaneGeometry(sideLength, sideHalf * 2), this.mats.sideAsphalt
        );
        sideRoad.rotation.x = -Math.PI / 2;
        sideRoad.position.set(roadCenterX, 0.012, 0);
        sideRoad.receiveShadow = true;
        group.add(sideRoad);

        // Side-road edge lines and double yellow centre line.
        const edgeCenter = side * (ROAD.width / 2 + 0.6 + (sideLength - 0.6) / 2);
        addBox(this.mats.paint, edgeCenter, 0.024, sideHalf - 0.28, sideLength - 0.9, 0.012, 0.12);
        addBox(this.mats.paint, edgeCenter, 0.024, -sideHalf + 0.28, sideLength - 0.9, 0.012, 0.12);
        const centerLen = sideLength - 20.5;
        const centerX = side * (17.2 + centerLen / 2);
        addBox(this.mats.yellow, centerX, 0.024, 0.14, centerLen, 0.012, 0.1);
        addBox(this.mats.yellow, centerX, 0.024, -0.14, centerLen, 0.012, 0.1);

        // Stop line across the incoming side-road lane (right-hand traffic).
        const incomingZ = side > 0 ? -2.6 : 2.6;
        addBox(this.mats.paint, side * SIDE_ROAD.stopLineX, 0.027, incomingZ, 0.42, 0.012, 4.6);

        // Side-road crosswalk (one instanced mesh per approach).
        const sideCross = new THREE.InstancedMesh(box, this.mats.paint, 11);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < 11; i++) {
          dummy.position.set(side * 12.2, 0.025, -4.6 + i * 0.92);
          dummy.scale.set(2.35, 0.012, 0.44);
          dummy.updateMatrix();
          sideCross.setMatrixAt(i, dummy.matrix);
        }
        sideCross.instanceMatrix.needsUpdate = true;
        group.add(sideCross);
      }

      // --- Main carriageway stop line and crosswalk on the approach side.
      // Unsignalized T-junctions give the highway priority, so only the
      // minor side road gets a stop line and STOP sign there.
      const dummy = new THREE.Object3D();
      if (junction.signalized) {
        addBox(this.mats.paint, 0, 0.027, SIDE_ROAD.stopLocalZ, 14.5, 0.012, 0.46);
        const mainCross = new THREE.InstancedMesh(box, this.mats.paint, 15);
        for (let i = 0; i < 15; i++) {
          dummy.position.set(-6.6 + i * 0.943, 0.025, 6.7);
          dummy.scale.set(0.46, 0.012, 2.5);
          dummy.updateMatrix();
          mainCross.setMatrixAt(i, dummy.matrix);
        }
        mainCross.instanceMatrix.needsUpdate = true;
        group.add(mainCross);
      } else {
        for (const side of junction.sides) {
          const postX = side * (SIDE_ROAD.stopLineX + 0.75);
          const postZ = side > 0 ? -(sideHalf + 0.75) : sideHalf + 0.75;
          addBox(this.mats.metal, postX, 1.35, postZ, 0.08, 2.7, 0.08);
          const panel = new THREE.Mesh(
            new THREE.PlaneGeometry(0.95, 0.95), this.mats.stopSign
          );
          panel.position.set(postX + side * 0.06, 2.72, postZ);
          panel.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          group.add(panel);
        }
      }

      // --- Traffic lights only at signalized junctions.
      if (junction.signalized) {
        const mainMats = this.makeSignalLensSet();
        const sideMats = this.makeSignalLensSet();
        const addLens = (parent, x, y, z, material) => {
          const lens = new THREE.Mesh(lensGeometry, material);
          lens.position.set(x, y, z);
          parent.add(lens);
        };
        const housingMat = this.mats.darkMetal;

        // Two mast arms on the far side, heads facing approaching (+Z) traffic.
        for (const side of [-1, 1]) {
          const poleX = side * 11.75;
          const armZ = -10.4;
          const headX = side * 4.3;
          addBox(housingMat, poleX, 3.35, armZ, 0.17, 6.7, 0.17);
          const armLen = Math.abs(poleX - headX) + 0.36;
          addBox(housingMat, (poleX + headX) / 2, 6.88, armZ, armLen, 0.15, 0.15);
          const housing = addBox(housingMat, headX, 6.05, armZ, 0.54, 1.48, 0.36);
          housing.castShadow = true;
          addLens(group, headX, 6.5, armZ + 0.2, mainMats.red);
          addLens(group, headX, 6.05, armZ + 0.2, mainMats.amber);
          addLens(group, headX, 5.6, armZ + 0.2, mainMats.green);
          this.placement.registerSignalPoint(poleX, junction.z + armZ, `${junction.id}-main-mast`);
        }

        // Side-approach signal heads on corner posts, facing their own road.
        for (const side of junction.sides) {
          const poleX = side * 15.9;
          const poleZ = side > 0 ? -6.35 : 6.35;
          addBox(housingMat, poleX, 2.1, poleZ, 0.13, 4.2, 0.13);
          const head = new THREE.Group();
          head.position.set(poleX, 3.65, poleZ);
          head.rotation.y = side * Math.PI / 2;
          group.add(head);
          const housing = new THREE.Mesh(box, housingMat);
          housing.scale.set(0.46, 1.3, 0.32);
          head.add(housing);
          addLens(head, 0, 0.4, 0.19, sideMats.red);
          addLens(head, 0, 0, 0.19, sideMats.amber);
          addLens(head, 0, -0.4, 0.19, sideMats.green);
          this.placement.registerSignalPoint(poleX, junction.z + poleZ, `${junction.id}-side-signal-${side}`);
        }

        this.signalViews.set(junction.id, {
          main: mainMats, side: sideMats, mainState: null, sideState: null,
        });
        this.setSignalState(junction.id, 'green', 'red');
      }

      this.addScrollGroup(group);
      this.junctionViews.set(junction.id, { group, descriptor: junction });
      this.intersections.push(group);

      // --- Junction warning signs placed just outside the protected zones.
      const signKind = junction.kind === 'fourway' ? 'fourway' : 't';
      this.addJunctionSign(13.2, junction.z + 13.3, signKind, `${junction.id}-main-sign`);
      for (const side of junction.sides) {
        this.addJunctionSign(
          side * 15.0,
          junction.z + (side > 0 ? -13.1 : 13.1),
          signKind,
          `${junction.id}-side-sign-${side}`
        );
      }
    }
  }

  addJunctionSign(x, z, kind, label) {
    const half = 0.5;
    const spotBox = makeBox(x, z, half, half);
    if (!this.placement.canPlace(spotBox, { label, record: false })) {
      this.placement.violations.push(`${label}: designated junction sign spot blocked`);
      return null;
    }
    this.placement.register(spotBox, label, true, 2.5);

    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 2.7, 7), this.mats.metal);
    pole.position.y = 1.35;
    pole.castShadow = true;
    group.add(pole);
    const panel = new THREE.Mesh(
      this._boxGeometry,
      kind === 'fourway' ? this.mats.signWarning : this.mats.signWarningT
    );
    panel.scale.set(0.9, 0.9, 0.065);
    panel.position.set(0, 2.7, 0.04);
    panel.rotation.z = Math.PI / 4;
    panel.castShadow = true;
    group.add(panel);
    group.position.set(x, 0, z);
    this.addScrollGroup(group);
    return group;
  }

  // -------------------------------------------------------------------------
  // Roadside furniture
  // -------------------------------------------------------------------------

  buildStreetFurniture() {
    const box = this._boxGeometry;
    const cylinder = new THREE.CylinderGeometry(1, 1, 1, 8);
    this._cylinderGeometry = cylinder;

    // Streetlights: arm reaches inward, so the full validation box is 2.8 m.
    for (let i = 0; i < 14; i++) {
      const spot = this.placement.findSpot(2.8, 0.5, {
        minX: WORLD.minPropX, maxX: 28, minSpacing: 3.5, label: 'streetlight', large: true,
        sideBias: (z) => -sideBias(z) * 0.5,
      });
      if (!spot) continue;
      const side = Math.sign(spot.x);
      const group = new THREE.Group();

      const pole = new THREE.Mesh(cylinder, this.mats.metal);
      pole.scale.set(0.11, 7.2, 0.11);
      pole.position.y = 3.6;
      pole.castShadow = true;
      group.add(pole);

      const arm = new THREE.Mesh(box, this.mats.metal);
      arm.scale.set(2.4, 0.1, 0.1);
      arm.position.set(-side * 1.15, 7.1, 0);
      group.add(arm);

      const bulb = new THREE.Mesh(box, this.mats.lamp);
      bulb.scale.set(0.7, 0.16, 0.4);
      bulb.position.set(-side * 2.2, 6.98, 0);
      group.add(bulb);

      group.position.set(spot.x, 0, spot.z);
      this.streetLights.push(group);
      this.addScrollGroup(group);
    }

    this.pointLights = [];
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xffd9a0, 0, 34, 2);
      this.root.add(light);
      this.pointLights.push(light);
    }

    // General roadside signs, validated with the same full-AABB system.
    for (let i = 0; i < 12; i++) {
      const spot = this.placement.findSpot(0.9, 0.4, {
        minX: WORLD.minPropX, maxX: 26, minSpacing: 3, label: 'road-sign', large: true,
        sideBias,
      });
      if (!spot) continue;
      const side = Math.sign(spot.x);
      const group = new THREE.Group();

      const pole = new THREE.Mesh(cylinder, this.mats.metal);
      pole.scale.set(0.06, 2.6, 0.06);
      pole.position.y = 1.3;
      pole.castShadow = true;
      group.add(pole);

      const isRound = i % 3 === 0;
      const panel = new THREE.Mesh(
        isRound ? new THREE.CylinderGeometry(0.55, 0.55, 0.1, 16) : box,
        i % 2 === 0 ? this.mats.signBlue : this.mats.signGreen
      );
      if (isRound) panel.rotation.x = Math.PI / 2;
      else panel.scale.set(1.3, 0.9, 0.1);
      panel.position.y = isRound ? 2.9 : 2.75;
      panel.castShadow = true;
      group.add(panel);

      group.position.set(spot.x, 0, spot.z);
      group.rotation.y = side < 0 ? 0.25 : -0.25;
      this.addScrollGroup(group);
    }
  }

  // Subtle irregular asphalt patches and sealed cracks break up the tiled
  // road surface without high-contrast shimmering at speed.
  buildRoadDetails() {
    const box = this._boxGeometry;
    const patchColors = [0x24272b, 0x2b2d31, 0x4a4c4e, 0x55575a, 0x3b3d41];
    const patchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.97, transparent: true, opacity: 0.19, depthWrite: false,
    });
    const patchItems = [];
    for (let i = 0; i < 64; i++) {
      const sx = this.range(0.5, 2.9);
      const sz = this.range(1.2, 6.5);
      patchItems.push({
        x: this.range(-8.0, 8.0),
        y: 0.006,
        z: 24 - this.random() * this.span,
        sx, sy: 0.004, sz,
        rot: this.range(-0.14, 0.14),
        color: new THREE.Color(this.pick(patchColors)),
      });
    }
    const patches = new THREE.InstancedMesh(box, patchMat, patchItems.length);
    patches.renderOrder = 0;
    this.scrollers.push(new Scroller(patches, patchItems, this.span));
    this.root.add(patches);
    this._patchMaterial = patchMat;

    const seamMat = new THREE.MeshStandardMaterial({
      color: 0x23262b, roughness: 0.86, transparent: true, opacity: 0.46, depthWrite: false,
    });
    const seamItems = [];
    for (let i = 0; i < 28; i++) {
      seamItems.push({
        x: this.range(-8.1, 8.1),
        y: 0.009,
        z: 24 - this.random() * this.span,
        sx: this.range(0.035, 0.085), sy: 0.004, sz: this.range(2.2, 9),
        rot: this.range(-0.22, 0.22),
      });
    }
    const seams = new THREE.InstancedMesh(box, seamMat, seamItems.length);
    seams.renderOrder = 1;
    this.scrollers.push(new Scroller(seams, seamItems, this.span));
    this.root.add(seams);
    this._seamMaterial = seamMat;
  }

  // -------------------------------------------------------------------------
  // Vegetation: full AABB validation + one-sided clustering for a natural,
  // non-symmetrical roadside.
  // -------------------------------------------------------------------------

  buildVegetation() {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.2, 1, 7);
    const coneGeo = new THREE.ConeGeometry(1, 1, 10);
    const leafGeo = makeFoliageGeometry(12, 8, 1);
    const bushGeo = makeFoliageGeometry(10, 6, 1.2);
    const grassGeo = new THREE.ConeGeometry(0.5, 1, 3);
    const flowerGeo = new THREE.SphereGeometry(1, 6, 4);
    const rockGeo = new THREE.IcosahedronGeometry(1, 0);
    this._vegetationGeometries = [trunkGeo, coneGeo, leafGeo, bushGeo, grassGeo, flowerGeo, rockGeo];

    const coniferTrunkItems = [];
    const broadTrunkItems = [];
    const coniferItems = [];
    const broadItems = [];
    const broadCrownPrefix = [0];
    const greenColors = [
      0x2f6b3a, 0x3d7d44, 0x4a874a, 0x2b5f38, 0x588a4b,
      0x667f3e, 0x738540, 0x366b3f, 0x4f7c39,
    ];
    const treeCount = Math.round(500 * VEGETATION_POOL_SCALE);
    const coniferCount = Math.round(245 * VEGETATION_POOL_SCALE);

    for (let i = 0; i < treeCount; i++) {
      const isConifer = i < coniferCount;
      const height = this.range(3.2, 12.2);
      const width = height * this.range(isConifer ? 0.2 : 0.27, isConifer ? 0.36 : 0.47);
      const half = width * (isConifer ? 1.05 : 1.2) + 0.2;
      const spot = this.placement.findSpot(half, half, {
        minX: WORLD.minVegetationX,
        maxX: 140,
        minSpacing: 3.2,
        label: isConifer ? 'conifer' : 'broadleaf-tree',
        large: true,
        attempts: 96,
        sideBias,
      });
      if (!spot) continue;

      const { x, z, side } = spot;
      const trunkItem = {
        x, z, y: height * 0.22,
        sx: this.range(0.7, 1.45), sy: height * 0.44, sz: this.range(0.7, 1.45),
      };

      if (isConifer) {
        coniferTrunkItems.push(trunkItem);
        coniferItems.push({
          x, z, y: height * 0.56,
          sx: width, sy: height * 0.62, sz: width,
          rot: this.range(0, Math.PI), color: new THREE.Color(this.pick(greenColors)),
        });
        coniferItems.push({
          x: x + this.range(-0.12, 0.12), z, y: height * 0.8,
          sx: width * 0.66, sy: height * 0.42, sz: width * 0.66,
          rot: this.range(0, Math.PI), color: new THREE.Color(this.pick(greenColors)),
        });
      } else {
        broadTrunkItems.push(trunkItem);
        broadItems.push({
          x, z, y: height * 0.7,
          sx: width, sy: width * this.range(0.82, 1.22), sz: width,
          rot: this.range(0, Math.PI), color: new THREE.Color(this.pick(greenColors)),
        });
        broadItems.push({
          x: x - side * this.range(0.25, 0.8), z: z + this.range(-0.8, 0.8),
          y: height * 0.86,
          sx: width * 0.7, sy: width * 0.62, sz: width * 0.72,
          rot: this.range(0, Math.PI), color: new THREE.Color(this.pick(greenColors)),
        });
        if (this.random() > 0.45) {
          broadItems.push({
            x: x + this.range(-0.75, 0.75), z: z - this.range(0.2, 0.75),
            y: height * 0.62,
            sx: width * 0.58, sy: width * 0.5, sz: width * 0.58,
            rot: this.range(0, Math.PI), color: new THREE.Color(this.pick(greenColors)),
          });
        }
        broadCrownPrefix.push(broadItems.length);
      }
    }

    this.vegetationMeshes = [];
    const addVegetationMesh = (geometry, material, items, castShadow = true, countForFraction = null) => {
      if (items.length === 0) return null;
      const mesh = new THREE.InstancedMesh(geometry, material, items.length);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = castShadow;
      this.scrollers.push(new Scroller(mesh, items, this.span));
      this.root.add(mesh);
      this.vegetationMeshes.push({ mesh, fullCount: items.length, countForFraction });
      return mesh;
    };

    const coniferTreeTotal = coniferTrunkItems.length;
    const broadTreeTotal = broadTrunkItems.length;
    addVegetationMesh(trunkGeo, this.mats.trunk, coniferTrunkItems, true,
      (f) => clamp(Math.floor(coniferTreeTotal * f), 1, coniferTreeTotal));
    addVegetationMesh(coneGeo, this.mats.leaf, coniferItems, true,
      (f) => clamp(Math.floor(coniferTreeTotal * f), 1, coniferTreeTotal) * 2);
    addVegetationMesh(trunkGeo, this.mats.trunk, broadTrunkItems, true,
      (f) => clamp(Math.floor(broadTreeTotal * f), 1, broadTreeTotal));
    addVegetationMesh(leafGeo, this.mats.leaf, broadItems, true,
      (f) => broadCrownPrefix[clamp(Math.floor(broadTreeTotal * f), 1, broadTreeTotal)]);

    // Irregular rocks / boulders close to the verge.
    const rockItems = [];
    const rockColors = [0x8a867c, 0x77756f, 0x9a9386, 0x6f6a61, 0x857a6c];
    const rockCount = Math.round(95 * VEGETATION_POOL_SCALE);
    for (let i = 0; i < rockCount; i++) {
      const size = this.range(0.25, 1.25);
      const spot = this.placement.findSpot(size * 0.95, size * 0.95, {
        minX: WORLD.shoulderOuter + 0.6, maxX: 52, minSpacing: 0.8, label: 'rock',
        sideBias: (z) => -sideBias(z) * 0.6,
      });
      if (!spot) continue;
      rockItems.push({
        x: spot.x, z: spot.z, y: size * 0.3,
        sx: size * this.range(0.85, 1.35), sy: size * this.range(0.55, 0.9), sz: size,
        rot: this.range(0, Math.PI * 2), color: new THREE.Color(this.pick(rockColors)),
      });
    }
    addVegetationMesh(rockGeo, this.mats.rock, rockItems);

    const bushItems = [];
    const bushColors = [0x3f7540, 0x4d8346, 0x5c8f4d, 0x376b3c, 0x6b8d45];
    const bushCount = Math.round(250 * VEGETATION_POOL_SCALE);
    for (let i = 0; i < bushCount; i++) {
      const size = this.range(0.45, 1.65);
      const half = size * 1.2;
      const spot = this.placement.findSpot(half, half, {
        minX: WORLD.minVegetationX, maxX: 48, minSpacing: 1.1, label: 'bush',
        sideBias,
      });
      if (!spot) continue;
      bushItems.push({
        x: spot.x, z: spot.z, y: size * 0.42,
        sx: size, sy: size * this.range(0.55, 0.9), sz: size * this.range(0.8, 1.3),
        rot: this.range(0, Math.PI), color: new THREE.Color(this.pick(bushColors)),
      });
    }
    addVegetationMesh(bushGeo, this.mats.bush, bushItems);

    const grassItems = [];
    const grassCount = Math.round(780 * VEGETATION_POOL_SCALE);
    for (let i = 0; i < grassCount; i++) {
      const h = this.range(0.25, 0.85);
      const spot = this.placement.findSpot(0.3, 0.3, {
        minX: WORLD.shoulderOuter + 0.7, maxX: 66, label: 'grass', sideBias,
      });
      if (!spot) continue;
      grassItems.push({
        x: spot.x, z: spot.z, y: h * 0.5,
        sx: this.range(0.35, 0.95), sy: h, sz: this.range(0.35, 0.95),
        rot: this.range(0, Math.PI),
        color: new THREE.Color(this.pick([0x5f9446, 0x6fa152, 0x4f853d, 0x76994f])),
      });
    }
    addVegetationMesh(grassGeo, this.mats.leaf, grassItems, false);

    const flowerItems = [];
    const flowerColors = [0xe0526b, 0xf2c14e, 0xb07de0, 0xf2f2f2, 0xe98b45];
    const flowerCount = Math.round(190 * VEGETATION_POOL_SCALE);
    for (let i = 0; i < flowerCount; i++) {
      const s = this.range(0.07, 0.15);
      const spot = this.placement.findSpot(0.2, 0.2, {
        minX: WORLD.shoulderOuter + 0.8, maxX: 46, label: 'flower', sideBias,
      });
      if (!spot) continue;
      flowerItems.push({
        x: spot.x, z: spot.z, y: 0.26, sx: s, sy: s, sz: s,
        color: new THREE.Color(this.pick(flowerColors)),
      });
    }
    addVegetationMesh(flowerGeo, this.mats.leaf, flowerItems, false);
  }

  buildBuildings() {
    this.buildings = [];
    const buildingBias = (z) => -sideBias(z + 140) * 0.5;
    for (let i = 0; i < 24; i++) {
      const width = this.range(8, 22);
      const height = this.range(9, 38);
      const depth = this.range(8, 19);
      const spot = this.placement.findSpot(width / 2, depth / 2, {
        minX: 55, maxX: 165, minSpacing: 6, label: 'building', large: true,
        sideBias: buildingBias,
      });
      if (!spot) continue;
      const building = new THREE.Mesh(
        new THREE.BoxGeometry(width, height, depth), this.mats.building
      );
      building.position.set(spot.x, height / 2 - 0.5, spot.z);
      building.castShadow = true;
      building.receiveShadow = true;
      this.buildings.push(building);
      this.addScrollGroup(building);
    }
  }

  buildHorizon() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x6a8194, roughness: 1, flatShading: true });
    for (let i = 0; i < 14; i++) {
      const mountain = new THREE.Mesh(
        new THREE.ConeGeometry(this.range(32, 78), this.range(42, 98), 5), mat
      );
      mountain.position.set(
        this.range(-300, 300), this.range(10, 28), -this.range(340, 520)
      );
      mountain.rotation.y = this.range(0, Math.PI);
      this.root.add(mountain);
    }
  }

  buildDust() {
    const count = 190;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const side = this.random() < 0.5 ? -1 : 1;
      positions[i * 3] = side * this.range(WORLD.shoulderOuter + 1, 55);
      positions[i * 3 + 1] = this.range(0.2, 3.5);
      positions[i * 3 + 2] = 24 - this.random() * this.span;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: 0xd8d0b6, size: 0.12, transparent: true, opacity: 0.3, depthWrite: false,
    });
    this.dust = new THREE.Points(geometry, material);
    this.dustInitial = positions.slice();
    this.dust.frustumCulled = false;
    this.root.add(this.dust);
  }

  // -------------------------------------------------------------------------
  // Runtime
  // -------------------------------------------------------------------------

  reset() {
    this.asphaltMap.offset.y = 0;
    for (const scroller of this.scrollers) scroller.reset();
    for (const item of this.scrollGroups) {
      item.group.position.z = item.initialZ;
      item.wrapVersion = 0;
      item.group.userData.wrapVersion = 0;
    }
    const dustPositions = this.dust.geometry.attributes.position;
    dustPositions.array.set(this.dustInitial);
    dustPositions.needsUpdate = true;
    for (const [id, view] of this.signalViews) {
      view.mainState = null;
      view.sideState = null;
      this.setSignalState(id, 'green', 'red');
    }
  }

  update(delta, speed) {
    const move = speed * delta;
    this.asphaltMap.offset.y = (this.asphaltMap.offset.y + move / this.asphaltTileLength) % 1;

    if (this.dust.visible) {
      const dustPositions = this.dust.geometry.attributes.position;
      for (let i = 0; i < dustPositions.count; i++) {
        let z = dustPositions.array[i * 3 + 2] + move * 0.75;
        while (z > 24) z -= this.span;
        dustPositions.array[i * 3 + 2] = z;
      }
      dustPositions.needsUpdate = true;
    }

    for (const scroller of this.scrollers) scroller.update(delta, speed);
    for (const item of this.scrollGroups) {
      item.group.position.z += move;
      if (item.group.position.z > 24) {
        while (item.group.position.z > 24) item.group.position.z -= item.span;
        item.wrapVersion++;
        item.group.userData.wrapVersion = (item.group.userData.wrapVersion || 0) + 1;
      }
    }

    this.updatePointLights();
  }

  updatePointLights() {
    const count = this.pointLights.length;
    if (count === 0) return;
    for (let i = 0; i < count; i++) {
      this._nearestD[i] = Infinity;
      this._nearestL[i] = null;
    }
    // Small fixed-size insertion sort of the nearest lamps: no allocations.
    for (let i = 0; i < this.streetLights.length; i++) {
      const lamp = this.streetLights[i];
      const d = Math.abs(lamp.position.z);
      for (let slot = 0; slot < count; slot++) {
        if (d < this._nearestD[slot]) {
          for (let k = count - 1; k > slot; k--) {
            this._nearestD[k] = this._nearestD[k - 1];
            this._nearestL[k] = this._nearestL[k - 1];
          }
          this._nearestD[slot] = d;
          this._nearestL[slot] = lamp;
          break;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const light = this.pointLights[i];
      const lamp = this._nearestL[i];
      if (!lamp) {
        light.intensity = 0;
        continue;
      }
      const bulbOffset = -Math.sign(lamp.position.x) * 2.2;
      light.position.set(lamp.position.x + bulbOffset, 6.7, lamp.position.z);
      light.intensity = this.nightFactor * 14;
    }
  }

  setNightFactor(night) {
    this.nightFactor = night;
    this.mats.lamp.emissiveIntensity = 0.02 + night * 3.2;
    this.mats.building.emissiveIntensity = night * 1.3;
    for (const view of this.signalViews.values()) {
      this.applyLensState(view.main, view.mainState || 'red');
      this.applyLensState(view.side, view.sideState || 'red');
    }
  }

  setQuality(preset) {
    this.preset = preset;
    this.applyVegetationDensity();
    this.pointLights.forEach((light, i) => {
      light.visible = i < preset.pointLights;
    });
    this.dust.visible = preset.particles;
    if (this._patchMaterial) this._patchMaterial.opacity = preset.label === 'Low' ? 0.13 : 0.19;
  }

  setVegetationDensity(factor) {
    this.vegetationDensity = factor;
    this.applyVegetationDensity();
  }

  applyVegetationDensity() {
    const fraction = clamp(
      (this.preset.vegetationScale * this.vegetationDensity) / VEGETATION_POOL_SCALE,
      0.05,
      1
    );
    for (const entry of this.vegetationMeshes) {
      entry.mesh.count = entry.countForFraction
        ? entry.countForFraction(fraction)
        : clamp(Math.floor(entry.fullCount * fraction), 1, entry.fullCount);
    }
  }

  dispose() {
    this.asphaltHeightMap?.dispose();
    this.asphaltHeightMap = null;
    disposeTree(this.root);
    this.root.removeFromParent();
  }
}
