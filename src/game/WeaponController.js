import * as THREE from 'three';
import { WEAPONS } from './Missions.js';

export class WeaponController {
  constructor(camera, assetLoader) {
    this.camera = camera;
    this.assetLoader = assetLoader;
    this.root = new THREE.Group();
    this.camera.add(this.root);

    this.models = {};
    this.activeWeaponId = 'm24';

    // Animation state
    this.adsProgress = 0; // 0 hip, 1 scoped
    this.recoilOffset = 0;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.walkPhase = 0;

    // Ammo state per weapon
    this.ammo = {
      m24: { mag: WEAPONS.m24.magSize, reserve: WEAPONS.m24.reserveMax },
      amr50: { mag: WEAPONS.amr50.magSize, reserve: WEAPONS.amr50.reserveMax },
    };
  }

  async init() {
    for (const [id, spec] of Object.entries(WEAPONS)) {
      try {
        const gltf = await this.assetLoader.loadGLTF(spec.modelUrl);
        const raw = gltf.scene.clone(true);

        // Normalize rifle dimensions & orient barrel toward -Z
        const box = new THREE.Box3().setFromObject(raw);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const holder = new THREE.Group();
        raw.position.sub(center);

        // Determine longest axis so barrel aligns along -Z
        if (size.x >= size.y && size.x >= size.z) {
          raw.rotation.y = Math.PI / 2;
        } else if (size.z >= size.x && size.z >= size.y) {
          raw.rotation.y = Math.PI;
        }
        holder.add(raw);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const targetLength = id === 'amr50' ? 1.28 : 1.08;
        holder.scale.setScalar(targetLength / maxDim);

        holder.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
            if (obj.material) {
              obj.material.depthTest = true;
            }
          }
        });

        holder.visible = id === this.activeWeaponId;
        this.root.add(holder);
        this.models[id] = holder;
      } catch (err) {
        console.warn('Could not load rifle GLB, building fallback:', id, err);
        const fallback = this._buildFallbackRifle(id);
        fallback.visible = id === this.activeWeaponId;
        this.root.add(fallback);
        this.models[id] = fallback;
      }
    }
  }

  _buildFallbackRifle(id) {
    const g = new THREE.Group();
    const gunMetal = new THREE.MeshStandardMaterial({
      color: id === 'amr50' ? 0x2a2f35 : 0x1c2124,
      metalness: 0.78,
      roughness: 0.35,
    });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 0.75, 10), gunMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.02, -0.35);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.55), gunMetal);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.28, 12), gunMetal);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.09, -0.05);
    g.add(barrel, body, scope);
    return g;
  }

  getSpec() {
    return WEAPONS[this.activeWeaponId];
  }

  getAmmo() {
    return this.ammo[this.activeWeaponId];
  }

  resetAllAmmo() {
    this.ammo = {
      m24: { mag: WEAPONS.m24.magSize, reserve: WEAPONS.m24.reserveMax },
      amr50: { mag: WEAPONS.amr50.magSize, reserve: WEAPONS.amr50.reserveMax },
    };
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.recoilOffset = 0;
  }

  switchWeapon(id) {
    if (!WEAPONS[id] || id === this.activeWeaponId) return false;
    if (this.reloadTimer > 0) this.reloadTimer = 0;
    if (this.boltTimer > 0) this.boltTimer = 0;
    this.activeWeaponId = id;
    for (const [k, m] of Object.entries(this.models)) {
      m.visible = k === id;
    }
    return true;
  }

  canFire() {
    const a = this.getAmmo();
    return this.boltTimer <= 0 && this.reloadTimer <= 0 && a.mag > 0;
  }

  consumeRound() {
    const spec = this.getSpec();
    const a = this.getAmmo();
    a.mag = Math.max(0, a.mag - 1);
    this.recoilOffset = 1.0;
    this.boltTimer = spec.boltCycleTime;
  }

  startReload() {
    const spec = this.getSpec();
    const a = this.getAmmo();
    if (this.reloadTimer > 0 || a.mag >= spec.magSize || a.reserve <= 0) return false;
    this.reloadTimer = spec.reloadTime;
    this.boltTimer = 0;
    return true;
  }

  getMuzzleWorldPos() {
    const pos = new THREE.Vector3(0.14, -0.08, -0.95);
    return this.camera.localToWorld(pos);
  }

  update(dt, isScoped, isMoving, swayX, swayY) {
    // Bolt cycle countdown
    if (this.boltTimer > 0) {
      this.boltTimer = Math.max(0, this.boltTimer - dt);
    }

    // Reload countdown
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const spec = this.getSpec();
        const a = this.getAmmo();
        const needed = spec.magSize - a.mag;
        const take = Math.min(needed, a.reserve);
        a.mag += take;
        a.reserve -= take;
      }
    }

    // Smooth ADS lerp
    const targetAds = isScoped && this.reloadTimer <= 0 ? 1 : 0;
    this.adsProgress = THREE.MathUtils.lerp(this.adsProgress, targetAds, Math.min(1, dt * 14));

    // Recoil decay
    this.recoilOffset = THREE.MathUtils.lerp(this.recoilOffset, 0, Math.min(1, dt * 9));

    if (isMoving) {
      this.walkPhase += dt * 7.5;
    }

    const activeModel = this.models[this.activeWeaponId];
    if (!activeModel) return;

    // Hide 3D rifle mesh once optical scope lens fills view
    activeModel.visible = this.adsProgress < 0.72;

    // Hip vs ADS position
    const hipPos = new THREE.Vector3(0.24, -0.23, -0.46);
    const adsPos = new THREE.Vector3(0.0, -0.14, -0.34);
    const basePos = hipPos.lerp(adsPos, this.adsProgress);

    const bobX = isMoving ? Math.cos(this.walkPhase) * 0.012 * (1 - this.adsProgress * 0.8) : 0;
    const bobY = isMoving ? Math.abs(Math.sin(this.walkPhase)) * 0.014 * (1 - this.adsProgress * 0.8) : 0;

    // Reload dip
    const reloadDip = this.reloadTimer > 0 ? Math.sin((this.reloadTimer / this.getSpec().reloadTime) * Math.PI) * 0.18 : 0;

    // Bolt cycle tilt
    let boltTilt = 0;
    if (this.boltTimer > 0) {
      const p = this.boltTimer / this.getSpec().boltCycleTime;
      if (p < 0.75) {
        boltTilt = Math.sin((p / 0.75) * Math.PI) * 0.24;
      }
    }

    activeModel.position.set(
      basePos.x + bobX + swayX * 0.12,
      basePos.y - bobY - reloadDip + swayY * 0.12,
      basePos.z + this.recoilOffset * 0.09
    );

    activeModel.rotation.set(
      this.recoilOffset * 0.14 - reloadDip * 1.3,
      boltTilt * 0.35,
      -boltTilt
    );
  }
}
