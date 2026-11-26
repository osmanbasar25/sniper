import * as THREE from 'three';

/**
 * Computes deterministic canyon terrain height at world (x, z).
 * - Player ridge: z in [96, 138], x in [-42, 42] at y ~ 22m
 * - Compound valley: z in [-260, 48], x in [-90, 90] at y = 0m
 * - Surrounding canyon peaks: rise smoothly up to +65m
 */
export function getTerrainHeight(x, z) {
  // Smooth step helper
  const smooth = (edge0, edge1, val) => {
    const t = Math.max(0, Math.min(1, (val - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  // Player Sniper Ridge plateau (south side, looking north toward -Z)
  const ridgeZ = smooth(55, 98, z) * (1 - smooth(138, 165, z));
  const ridgeX = 1 - smooth(38, 68, Math.abs(x));
  const ridgeHeight = 22.0 * ridgeZ * ridgeX;

  // Surrounding canyon cliffs outside compound valley
  const wallX = smooth(86, 210, Math.abs(x));
  const northDist = Math.max(0, -z - 235);
  const northWall = smooth(0, 135, northDist);
  const southDist = Math.max(0, z - 142);
  const southWall = smooth(0, 95, southDist);

  // Multi-frequency rocky canyon ridges
  const noise =
    Math.sin(x * 0.032) * Math.cos(z * 0.028) * 14 +
    Math.sin(x * 0.075 + 1.4) * Math.sin(z * 0.068) * 6.5 +
    Math.cos((x + z) * 0.14) * 2.2;

  const canyonRise = Math.max(wallX, northWall, southWall) * (46 + noise);

  // Subtle valley perimeter undulation outside paved yard
  const inYard = Math.abs(x) < 62 && z > -220 && z < 38;
  const micro = inYard ? 0 : (Math.sin(x * 0.09) * Math.cos(z * 0.09) * 0.7);

  // Smooth transition slope between ridge and valley
  return Math.max(0, ridgeHeight + canyonRise + micro);
}

export class TerrainWorld {
  constructor(scene, assetLoader) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.collidables = [];
    this.destructibles = [];
    this.windFlags = [];
    this.compoundLights = [];
    this.patrolRoutes = [];
    this.guardSpots = [];
  }

  async build(mission) {
    this._clear();

    // 1. Load PBR textures & build terrain mesh
    const grassPBR = this.assetLoader.loadPBRTextureSet('/textures/aerial_grass_rock', 26, 30);
    const asphaltPBR = this.assetLoader.loadPBRTextureSet('/textures/asphalt_02', 6, 18);

    const terrainGeo = new THREE.PlaneGeometry(520, 620, 140, 160);
    terrainGeo.rotateX(-Math.PI / 2);
    // Center terrain around z = -80 so it covers z = [-390, +230]
    terrainGeo.translate(0, 0, -80);

    const pos = terrainGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      pos.setY(i, getTerrainHeight(vx, vz));
    }
    terrainGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      map: grassPBR.map,
      normalMap: grassPBR.normalMap,
      roughnessMap: grassPBR.roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
      color: 0xaab4a8,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.name = 'terrain';
    this.scene.add(terrainMesh);
    this.collidables.push(terrainMesh);

    // 2. Compound Asphalt Yard & Access Road
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltPBR.map,
      normalMap: asphaltPBR.normalMap,
      roughnessMap: asphaltPBR.roughnessMap,
      roughness: 0.85,
      metalness: 0.08,
      color: 0x8f9499,
    });
    const yard = new THREE.Mesh(new THREE.PlaneGeometry(92, 165), roadMat);
    yard.rotation.x = -Math.PI / 2;
    yard.position.set(0, 0.06, -125);
    yard.receiveShadow = true;
    yard.name = 'compound_yard';
    this.scene.add(yard);
    this.collidables.push(yard);

    // 3. Load gathered 3D GLTF models (gracefully fallback if any asset fails)
    const modelPaths = {
      barrier: '/models/ph/concrete_road_barrier/concrete_road_barrier_1k.gltf',
      milCrate: '/models/ph/old_military_crate/old_military_crate_1k.gltf',
      woodCrate: '/models/ph/wooden_military_crate/wooden_military_crate_1k.gltf',
      ammoBox: '/models/ph/ammo_box/ammo_box_1k.gltf',
      barrel: '/models/ph/barrel_03/barrel_03_1k.gltf',
      generator: '/models/ph/portable_generator/portable_generator_1k.gltf',
      car: '/models/ph/covered_car/covered_car_1k.gltf',
      fence: '/models/ph/modular_chainlink_fence/modular_chainlink_fence_1k.gltf',
      fort: '/models/ph/modular_fort_01/modular_fort_01_1k.gltf',
      boulder: '/models/ph/boulder_01/boulder_01_1k.gltf',
      floodLight: '/models/ph/flood_lights/flood_lights_1k.gltf',
      radio: '/models/ph/vintage_radio_transceiver/vintage_radio_transceiver_1k.gltf',
      shrub: '/models/ph/shrub_01/shrub_01_1k.gltf',
    };

    const loaded = {};
    await Promise.all(
      Object.entries(modelPaths).map(async ([key, url]) => {
        try {
          loaded[key] = await this.assetLoader.loadGLTF(url);
        } catch (err) {
          console.warn(`Optional model failed to load (${key}):`, err);
        }
      })
    );

    // 4. Populate Player Sniper Ridge (z = 104..126, y = ~22m)
    this._populateSniperRidge(loaded);

    // 5. Populate Enemy Compound (z = -50 to -220)
    this._populateCompound(loaded, mission);

    // 6. Populate Canyon Foliage & Boulders
    this._populateNature(loaded);
  }

  _placeProp(gltf, x, z, rotY = 0, targetHeight = null, yOffset = 0, addCollider = true) {
    if (!gltf) return null;
    const obj = this.assetLoader.instantiateProp(gltf, targetHeight);
    const y = getTerrainHeight(x, z) + yOffset;
    obj.position.set(x, y, z);
    obj.rotation.y = rotY;
    this.scene.add(obj);
    if (addCollider) {
      this.collidables.push(obj);
    }
    return obj;
  }

  _placeKitPiece(gltf, prefix, x, z, rotY = 0, targetHeight = null, yOffset = 0, addCollider = true) {
    if (!gltf) return null;
    const obj = this.assetLoader.instantiateNodePrefix(gltf, prefix, targetHeight);
    const y = getTerrainHeight(x, z) + yOffset;
    obj.position.set(x, y, z);
    obj.rotation.y = rotY;
    this.scene.add(obj);
    if (addCollider) {
      this.collidables.push(obj);
    }
    return obj;
  }

  _populateSniperRidge(m) {
    // Protective concrete barriers & sniper hideout props on ridge
    this._placeProp(m.barrier, -7.5, 108, 0.12, 1.15);
    this._placeProp(m.barrier, 7.5, 108, -0.14, 1.15);
    this._placeProp(m.boulder, -13, 111, 0.8, 2.2);
    this._placeProp(m.boulder, 14, 110, 2.1, 2.4);

    // Tactical sniper nest gear (ammo box, crates, field radio)
    this._placeProp(m.woodCrate, -4.2, 114.5, 0.35, 0.72);
    this._placeProp(m.ammoBox, -2.8, 113.8, -0.4, 0.34);
    this._placeProp(m.radio, -4.1, 114.5, 0.45, 0.42, 0.72, false);
    this._placeProp(m.milCrate, 5.1, 115.2, -0.22, 0.85);
    this._placeProp(m.shrub, -9.8, 107.2, 0.5, 1.1, 0, false);
    this._placeProp(m.shrub, 10.2, 107.5, 1.9, 1.2, 0, false);

    // Wind indicator pennant right near the ridge edge so player sees crosswind visually
    this._createWindFlag(-10.5, 106.5);
  }

  _populateCompound(m, mission) {
    // Fortified round watchtowers & bunker walls (extracted cleanly from modular_fort_01 kit)
    this._placeKitPiece(m.fort, 'modular_fort_01_tower_round', -24, -155, 0.0, 11.0);
    this._placeKitPiece(m.fort, 'modular_fort_01_tower_round', 26, -172, Math.PI * 0.5, 11.0);
    this._placeKitPiece(m.fort, 'modular_fort_01_tower_round', 0, -205, 0.0, 11.5);
    this._placeKitPiece(m.fort, 'modular_fort_01_wall_thick_straight_01', -14, -205, Math.PI / 2, 6.2);
    this._placeKitPiece(m.fort, 'modular_fort_01_wall_thick_straight_01', 14, -205, Math.PI / 2, 6.2);

    // Perimeter chainlink fences along south/east/west compound edges
    for (let x = -38; x <= 38; x += 6.2) {
      if (Math.abs(x) < 7) continue; // front gate opening
      this._placeKitPiece(m.fence, 'modular_chainlink_fence_double', x, -46, 0, 2.8);
    }
    for (let z = -52; z >= -200; z -= 6.2) {
      this._placeKitPiece(m.fence, 'modular_chainlink_fence_double', -44, z, Math.PI / 2, 2.8);
      this._placeKitPiece(m.fence, 'modular_chainlink_fence_double', 44, z, Math.PI / 2, 2.8);
    }

    // Gate checkpoints & roadblocks
    this._placeProp(m.barrier, -7.2, -46, 0.08, 1.25);
    this._placeProp(m.barrier, 7.2, -46, -0.08, 1.25);
    this._placeProp(m.barrier, -14, -92, 0.3, 1.25);
    this._placeProp(m.barrier, 15, -108, -0.25, 1.25);
    this._placeProp(m.barrier, 0, -142, 0.0, 1.25);

    // Tactical vehicles
    this._placeProp(m.car, -16, -72, 0.55, 1.85);
    this._placeProp(m.car, 18, -135, -0.8, 1.85);
    this._placeProp(m.car, -8, -184, 1.4, 1.85);

    // Supply stacks & crates
    const crateSpots = [
      [-10, -68, 0.2], [-8.5, -69.5, 1.1], [11, -78, -0.3],
      [-21, -112, 0.5], [22, -118, 0.9], [-12, -160, 0.1],
      [10, -166, -0.4], [4, -192, 0.7], [-18, -195, -0.6],
    ];
    crateSpots.forEach(([x, z, r], i) => {
      this._placeProp(i % 2 === 0 ? m.milCrate : m.woodCrate, x, z, r, 1.1 + (i % 3) * 0.15);
    });

    // Flood lights illuminating the yard (especially atmospheric in night mission)
    const lightSpots = [
      [-11, -50, 0.3], [11, -50, -0.3],
      [-28, -118, 1.2], [28, -118, -1.2],
      [0, -176, 0],
    ];
    lightSpots.forEach(([x, z, r]) => {
      this._placeKitPiece(m.floodLight, 'flood_lights_standing_double_a', x, z, r, 3.0);
      const pt = new THREE.PointLight(0xffedd5, mission.id === 2 ? 42 : 12, 52, 1.4);
      pt.position.set(x, getTerrainHeight(x, z) + 3.1, z);
      this.scene.add(pt);
      this.compoundLights.push(pt);
    });

    // Compound wind flag on central roof/tower pole
    this._createWindFlag(0, -178, 8.5);

    // Explosive Fuel Barrels (shootable tactical hazard!)
    const barrelClusters = [
      { x: -13.5, z: -74 },
      { x: 14.2, z: -102 },
      { x: -20.5, z: -138 },
      { x: 19.0, z: -162 },
      { x: 5.5, z: -186 },
    ];
    barrelClusters.forEach((c, idx) => {
      const obj = this._placeProp(m.barrel, c.x, c.z, idx * 0.8, 1.15);
      // Tint red hazard ring on explosive barrels so snipers can spot them
      const tag = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 0.22, 12),
        new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.45 })
      );
      tag.position.set(c.x, getTerrainHeight(c.x, c.z) + 0.65, c.z);
      this.scene.add(tag);

      this.destructibles.push({
        id: `barrel_${idx}`,
        type: 'barrel',
        isObjective: mission.sabotageTargetType === 'barrel_cluster' && idx < mission.sabotageCount,
        mesh: obj || tag,
        extraMesh: tag,
        position: new THREE.Vector3(c.x, getTerrainHeight(c.x, c.z) + 0.6, c.z),
        radius: 1.0,
        hp: 40,
        destroyed: false,
      });
    });

    // High-Value Sabotage Generators
    const genSpots = [
      { x: -26, z: -124, rot: 0.4 },
      { x: 25, z: -152, rot: -0.6 },
    ];
    genSpots.forEach((g, idx) => {
      const obj = this._placeProp(m.generator, g.x, g.z, g.rot, 1.65);
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xffaa00 })
      );
      const gy = getTerrainHeight(g.x, g.z);
      beacon.position.set(g.x, gy + 1.8, g.z);
      this.scene.add(beacon);

      this.destructibles.push({
        id: `gen_${idx}`,
        type: 'generator',
        isObjective: mission.sabotageTargetType === 'generator',
        mesh: obj || beacon,
        extraMesh: beacon,
        position: new THREE.Vector3(g.x, gy + 0.85, g.z),
        radius: 1.35,
        hp: 90,
        destroyed: false,
      });
    });

    // Enemy tactical guard positions & patrol waypoints
    this.guardSpots = [
      { x: -24, y: 9.25, z: -155, facing: 0 },     // Left tower upper post
      { x: 26, y: 9.25, z: -172, facing: 0 },      // Right tower upper post
      { x: 0, y: 9.68, z: -205, facing: 0 },       // Rear command tower
      { x: -7.5, y: 0, z: -48, facing: 0.2 },     // Gate west guard
      { x: 7.5, y: 0, z: -48, facing: -0.2 },     // Gate east guard
      { x: -25, y: 0, z: -121, facing: 0.5 },     // Generator 1 guard
      { x: 24, y: 0, z: -149, facing: -0.5 },     // Generator 2 guard
    ];

    this.patrolRoutes = [
      [new THREE.Vector3(-18, 0, -64), new THREE.Vector3(16, 0, -64)],
      [new THREE.Vector3(-14, 0, -96), new THREE.Vector3(-14, 0, -134), new THREE.Vector3(10, 0, -134)],
      [new THREE.Vector3(18, 0, -86), new THREE.Vector3(24, 0, -128)],
      [new THREE.Vector3(-12, 0, -172), new THREE.Vector3(14, 0, -172)],
      [new THREE.Vector3(-28, 0, -80), new THREE.Vector3(-28, 0, -148)],
    ];
  }

  _populateNature(m) {
    // Deterministic pseudo-random scatter along canyon flanks & valley perimeter
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 42; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (48 + rand() * 88);
      const z = 75 - rand() * 320;
      const h = 7 + rand() * 6;
      const tree = this._createPineTree(h);
      tree.position.set(x, getTerrainHeight(x, z) - 0.2, z);
      tree.rotation.y = rand() * Math.PI * 2;
      this.scene.add(tree);
    }

    for (let i = 0; i < 26; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (32 + rand() * 80);
      const z = 85 - rand() * 300;
      this._placeProp(m.boulder, x, z, rand() * Math.PI * 2, 1.8 + rand() * 2.8, -0.2, true);
    }

    for (let i = 0; i < 34; i++) {
      const x = (rand() - 0.5) * 140;
      const z = 90 - rand() * 300;
      if (Math.abs(x) < 38 && z < -44 && z > -210) continue; // keep paved yard clean
      this._placeProp(m.shrub, x, z, rand() * Math.PI * 2, 1.0 + rand() * 0.9, 0, false);
    }
  }

  _createPineTree(height = 9) {
    const group = new THREE.Group();
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3f2e21, roughness: 0.92 });
    const needleMat = new THREE.MeshStandardMaterial({ color: 0x263a29, roughness: 0.88 });

    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(height * 0.022, height * 0.042, height * 0.45, 7),
      trunkMat
    );
    trunk.position.y = height * 0.22;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);

    const tiers = 4;
    for (let t = 0; t < tiers; t++) {
      const frac = t / tiers;
      const radius = height * (0.24 - frac * 0.14);
      const coneH = height * (0.36 - frac * 0.05);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, coneH, 8), needleMat);
      cone.position.y = height * (0.34 + frac * 0.17);
      cone.castShadow = true;
      cone.receiveShadow = true;
      group.add(cone);
    }
    return group;
  }

  _createWindFlag(x, z, extraY = 0) {
    const baseY = getTerrainHeight(x, z) + extraY;
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 4.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.7, roughness: 0.4 })
    );
    pole.position.set(x, baseY + 2.1, z);
    this.scene.add(pole);

    const clothGeo = new THREE.PlaneGeometry(1.5, 0.65, 8, 2);
    clothGeo.translate(0.75, 0, 0);
    const clothMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    const cloth = new THREE.Mesh(clothGeo, clothMat);
    cloth.position.set(x, baseY + 3.85, z);
    this.scene.add(cloth);
    this.windFlags.push({ cloth, basePositions: clothGeo.attributes.position.array.slice() });
  }

  updateWindVisuals(time, windVec) {
    const speed = windVec.length();
    const angle = Math.atan2(-windVec.z, windVec.x);
    for (const wf of this.windFlags) {
      wf.cloth.rotation.y = angle;
      const attr = wf.cloth.geometry.attributes.position;
      const base = wf.basePositions;
      for (let i = 0; i < attr.count; i++) {
        const bx = base[i * 3];
        const by = base[i * 3 + 1];
        const flutter = Math.sin(time * (4 + speed * 1.4) - bx * 3.8) * (0.04 + speed * 0.025) * bx;
        const droop = (1 - Math.min(1, speed / 7)) * -0.18 * bx;
        attr.setZ(i, flutter);
        attr.setY(i, by + droop);
      }
      attr.needsUpdate = true;
    }
  }

  _clear() {
    this.collidables = [];
    this.destructibles = [];
    this.windFlags = [];
    this.compoundLights = [];
  }
}
