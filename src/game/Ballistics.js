import * as THREE from 'three';

export class BallisticsSystem {
  constructor(scene, vfx, sound) {
    this.scene = scene;
    this.vfx = vfx;
    this.sound = sound;
    this.projectiles = [];
    this.raycaster = new THREE.Raycaster();

    this._bulletGeo = new THREE.SphereGeometry(0.06, 6, 6);
  }

  /**
   * Computes upward elevation angle (radians) to zero the scope for zeroDist meters.
   */
  static computeZeroPitch(zeroDist, muzzleVelocity, gravityScale = 1.0) {
    const g = 9.81 * gravityScale;
    const t = zeroDist / muzzleVelocity;
    const drop = 0.5 * g * t * t;
    return Math.atan2(drop, zeroDist);
  }

  /**
   * Spawns a physically simulated sniper projectile with gravity & wind drift.
   */
  fire({ origin, direction, weapon, zeroDist, windVec, isLongRangeKillCamEligible }) {
    const zeroPitch = BallisticsSystem.computeZeroPitch(
      zeroDist,
      weapon.muzzleVelocity,
      weapon.gravityScale
    );

    // Apply upward zero compensation in camera local up plane
    const right = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0, 1, 0)).normalize();
    const localUp = new THREE.Vector3().crossVectors(right, direction).normalize();
    const launchDir = direction
      .clone()
      .addScaledVector(localUp, Math.tan(zeroPitch))
      .normalize();

    const velocity = launchDir.multiplyScalar(weapon.muzzleVelocity);

    const mesh = new THREE.Mesh(
      this._bulletGeo,
      new THREE.MeshBasicMaterial({ color: weapon.tracerColor })
    );
    mesh.position.copy(origin);
    this.scene.add(mesh);

    this.projectiles.push({
      pos: origin.clone(),
      startPos: origin.clone(),
      vel: velocity,
      weapon,
      windVec: windVec.clone(),
      mesh,
      age: 0,
      maxAge: 2.8,
      killCamActive: false,
      eligible: isLongRangeKillCamEligible,
    });
  }

  update(dt, world, enemyManager, callbacks) {
    const subSteps = 4;
    const subDt = dt / subSteps;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      let hitSomething = false;

      for (let s = 0; s < subSteps; s++) {
        p.age += subDt;
        const prevPos = p.pos.clone();

        // Gravity & crosswind acceleration
        p.vel.y -= 9.81 * p.weapon.gravityScale * subDt;
        p.vel.x += p.windVec.x * 0.14 * p.weapon.windSensitivity * subDt;
        p.vel.z += p.windVec.z * 0.14 * p.weapon.windSensitivity * subDt;

        p.pos.addScaledVector(p.vel, subDt);

        const segVec = new THREE.Vector3().subVectors(p.pos, prevPos);
        const segLen = segVec.length();
        if (segLen <= 0.0001) continue;

        this.raycaster.set(prevPos, segVec.clone().normalize());
        this.raycaster.near = 0;
        this.raycaster.far = segLen;

        // 1. Check enemies first
        const enemyHits = this.raycaster.intersectObjects(enemyManager.hitMeshes, false);
        if (enemyHits.length > 0) {
          const hit = enemyHits[0];
          const { enemyId, zone } = hit.object.userData;
          const enemy = enemyManager.getEnemyById(enemyId);
          const dist = Math.round(p.startPos.distanceTo(hit.point));

          if (enemy && enemy.alive) {
            const rawDmg = zone === 'head' ? p.weapon.damageHead : p.weapon.damageBody;
            const dmg = enemy.armored && zone !== 'head' ? rawDmg * p.weapon.armorPenetration : rawDmg;
            const res = enemyManager.damageEnemy(enemy, dmg, zone, hit.point);

            this.vfx.spawnImpact(hit.point, zone === 'head' ? 'headshot' : 'body');
            this.vfx.spawnTracer(p.startPos.clone().addScaledVector(p.vel.clone().normalize(), 4), hit.point, p.weapon.tracerColor, 0.12);
            this.sound.playImpact(dist, zone === 'head' ? 'headshot' : 'body');

            callbacks.onEnemyHit({
              enemy,
              zone,
              distance: dist,
              killed: res.killed,
              headshot: res.headshot,
              point: hit.point,
              projectile: p,
            });
            hitSomething = true;
            break;
          }
        }

        // 2. Check destructible barrels & generators
        for (const d of world.destructibles) {
          if (d.destroyed) continue;
          const closest = new THREE.Vector3();
          new THREE.Line3(prevPos, p.pos).closestPointToPoint(d.position, true, closest);
          if (closest.distanceTo(d.position) <= d.radius) {
            const dist = Math.round(p.startPos.distanceTo(closest));
            d.hp -= p.weapon.damageBody;
            this.vfx.spawnImpact(closest, 'metal');
            this.sound.playImpact(dist, 'metal');
            callbacks.onPropHit(d, dist);
            hitSomething = true;
            break;
          }
        }
        if (hitSomething) break;

        // 3. Check terrain & static cover props
        const envHits = this.raycaster.intersectObjects(world.collidables, true);
        if (envHits.length > 0) {
          const hit = envHits[0];
          const dist = Math.round(p.startPos.distanceTo(hit.point));
          const isMetal = hit.object.name && hit.object.name.includes('fence');
          this.vfx.spawnImpact(hit.point, isMetal ? 'metal' : 'ground');
          this.vfx.spawnTracer(p.startPos.clone().addScaledVector(p.vel.clone().normalize(), 4), hit.point, p.weapon.tracerColor, 0.1);
          this.sound.playImpact(dist, isMetal ? 'metal' : 'ground');
          enemyManager.alertNearby(hit.point, 18, 'SUSPICIOUS');
          hitSomething = true;
          break;
        }
      }

      p.mesh.position.copy(p.pos);

      if (hitSomething || p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  clear() {
    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
    }
    this.projectiles = [];
  }
}
