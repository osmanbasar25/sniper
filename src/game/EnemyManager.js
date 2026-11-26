import * as THREE from 'three';
import { getTerrainHeight } from './TerrainWorld.js';

export class EnemyManager {
  constructor(scene, assetLoader, vfx, sound) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.vfx = vfx;
    this.sound = sound;
    this.enemies = [];
    this.hitMeshes = [];
    this.soldierGLTF = null;
    this.thermalMode = false;
    this.alertLevel = 0; // 0..1 global compound alert
    this.compoundAlertTimer = 0;
  }

  async init() {
    this.soldierGLTF = await this.assetLoader.loadGLTF('/models/soldier.glb');
  }

  spawnMissionEnemies(mission, world, playerPos) {
    this.clear();
    const total = mission.enemyCount;

    // Combine guard spots & patrol routes
    for (let i = 0; i < total; i++) {
      const isPatrol = i >= world.guardSpots.length || (i % 2 === 1 && world.patrolRoutes.length > 0);
      const armored = Math.random() < mission.armoredRatio;
      let startPos;
      let route = null;

      if (isPatrol) {
        route = world.patrolRoutes[i % world.patrolRoutes.length];
        startPos = route[0].clone();
        startPos.y = getTerrainHeight(startPos.x, startPos.z);
      } else {
        const g = world.guardSpots[i % world.guardSpots.length];
        startPos = new THREE.Vector3(g.x, g.y || getTerrainHeight(g.x, g.z), g.z);
      }

      this._createEnemy(i, startPos, route, armored, playerPos);
    }
  }

  _createEnemy(id, startPos, route, armored, playerPos) {
    const { model, animations } = this.assetLoader.instantiateSoldier(this.soldierGLTF);
    const root = new THREE.Group();
    root.position.copy(startPos);

    // Soldier.glb faces -Z by default in Three.js example, adjust scale to realistic ~1.8m
    model.scale.setScalar(1.0);
    root.add(model);

    // Save original materials so Thermal FLIR mode can swap cleanly
    const origMaterials = [];
    const thermalMat = new THREE.MeshBasicMaterial({ color: armored ? 0xffaa33 : 0xffe46b });
    model.traverse((obj) => {
      if (obj.isMesh) {
        origMaterials.push({ mesh: obj, mat: obj.material });
        if (armored && obj.material && obj.material.clone) {
          const darkMat = obj.material.clone();
          darkMat.color.multiplyScalar(0.65);
          obj.material = darkMat;
          origMaterials[origMaterials.length - 1].mat = darkMat;
        }
      }
    });

    // Accurate invisible raycast hitboxes (Head sphere + Torso box)
    const headHitbox = new THREE.Mesh(
      new THREE.SphereGeometry(0.19, 8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    headHitbox.position.set(0, 1.62, 0);
    headHitbox.userData = { enemyId: id, zone: 'head' };

    const bodyHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 1.15, 0.36),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    bodyHitbox.position.set(0, 0.92, 0);
    bodyHitbox.userData = { enemyId: id, zone: 'body' };

    root.add(headHitbox);
    root.add(bodyHitbox);

    // Optional spotter ping diamond above head when tagged with [F]
    const tagMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshBasicMaterial({ color: 0xff4d4d, wireframe: true })
    );
    tagMarker.position.set(0, 2.25, 0);
    tagMarker.visible = false;
    root.add(tagMarker);

    this.scene.add(root);

    // Animation Mixer (Soldier.glb has clips: Idle, Run, TPose, Walk)
    const mixer = new THREE.AnimationMixer(model);
    const clips = {};
    animations.forEach((clip) => {
      clips[clip.name] = mixer.clipAction(clip);
    });
    const idleAction = clips.Idle || Object.values(clips)[0];
    if (idleAction) idleAction.play();

    const enemy = {
      id,
      root,
      model,
      mixer,
      clips,
      activeClip: idleAction,
      headHitbox,
      bodyHitbox,
      tagMarker,
      tagged: false,
      origMaterials,
      thermalMat,
      armored,
      hp: armored ? 140 : 75,
      alive: true,
      deathTimer: 0,
      state: 'UNAWARE', // UNAWARE | SUSPICIOUS | COMBAT
      route,
      routeIndex: 0,
      alertPos: null,
      fireCooldown: 1.5 + Math.random() * 2.0,
      suspicionTimer: 0,
    };

    if (!route) {
      root.lookAt(playerPos.x, startPos.y, playerPos.z);
    }

    this.enemies.push(enemy);
    this.hitMeshes.push(headHitbox, bodyHitbox);
  }

  _switchClip(enemy, clipName) {
    const target = enemy.clips[clipName];
    if (!target || target === enemy.activeClip) return;
    target.reset().fadeIn(0.2).play();
    if (enemy.activeClip) enemy.activeClip.fadeOut(0.2);
    enemy.activeClip = target;
  }

  setThermal(enabled) {
    this.thermalMode = enabled;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      for (const pair of e.origMaterials) {
        pair.mesh.material = enabled ? e.thermalMat : pair.mat;
      }
    }
  }

  getEnemyById(id) {
    return this.enemies.find((e) => e.id === id);
  }

  damageEnemy(enemy, damage, zone, impactPoint) {
    if (!enemy || !enemy.alive) return { killed: false };
    enemy.hp -= damage;

    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.tagMarker.visible = false;
      enemy.headHitbox.visible = false;
      enemy.bodyHitbox.visible = false;
      // Remove from raycast hit list
      this.hitMeshes = this.hitMeshes.filter((m) => m.userData.enemyId !== enemy.id);
      if (enemy.activeClip) enemy.activeClip.stop();
      // Alert nearby comrades if loud or visible death
      this.alertNearby(enemy.root.position, 28, 'SUSPICIOUS');
      return { killed: true, headshot: zone === 'head' };
    } else {
      // Survived body shot -> immediate combat alert!
      enemy.state = 'COMBAT';
      this.alertNearby(enemy.root.position, 45, 'COMBAT');
      return { killed: false, headshot: false };
    }
  }

  alertNearby(origin, radius, level = 'SUSPICIOUS', playerPos = null) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.root.position.distanceTo(origin) <= radius) {
        if (level === 'COMBAT') {
          e.state = 'COMBAT';
          this.compoundAlertTimer = 18;
        } else if (e.state === 'UNAWARE') {
          e.state = 'SUSPICIOUS';
          e.suspicionTimer = 9;
          e.alertPos = origin.clone();
        }
      }
    }
    if (level === 'COMBAT' && playerPos) {
      this.compoundAlertTimer = 20;
    }
  }

  notifyPlayerShot(playerPos, noiseRadius) {
    // Unsuppressed shots or close shots alert compound
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const dist = e.root.position.distanceTo(playerPos);
      if (dist <= noiseRadius) {
        e.state = 'COMBAT';
        this.compoundAlertTimer = 20;
      } else if (noiseRadius > 150 && dist <= noiseRadius * 1.4) {
        if (e.state === 'UNAWARE') {
          e.state = 'SUSPICIOUS';
          e.suspicionTimer = 10;
        }
      }
    }
  }

  update(dt, playerPos, isPlayerCrouched, onPlayerHit) {
    let anyCombat = false;
    let anySuspicious = false;

    if (this.compoundAlertTimer > 0) {
      this.compoundAlertTimer -= dt;
    }

    for (const e of this.enemies) {
      if (!e.alive) {
        // Ragdoll-style topple animation
        if (e.deathTimer < 0.45) {
          e.deathTimer += dt;
          e.model.rotation.x = THREE.MathUtils.lerp(0, -Math.PI / 2, e.deathTimer / 0.45);
          e.model.position.y = THREE.MathUtils.lerp(0, 0.18, e.deathTimer / 0.45);
        }
        continue;
      }

      e.mixer.update(dt);
      if (e.tagMarker.visible) {
        e.tagMarker.rotation.y += dt * 2.2;
      }

      if (e.state === 'COMBAT') {
        anyCombat = true;
        // Face sniper ridge and fire suppressing bursts
        e.root.lookAt(playerPos.x, e.root.position.y, playerPos.z);
        this._switchClip(e, 'Idle');

        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0) {
          e.fireCooldown = 1.6 + Math.random() * 1.9;
          const muzzle = e.root.position.clone().add(new THREE.Vector3(0, 1.45, 0));
          this.vfx.spawnMuzzleFlash(muzzle);

          // Accuracy depends on distance and whether player is crouched/moving
          const dist = muzzle.distanceTo(playerPos);
          const spread = (isPlayerCrouched ? 5.8 : 3.2) + dist * 0.012;
          const targetPt = playerPos.clone().add(
            new THREE.Vector3(
              (Math.random() - 0.5) * spread,
              (Math.random() - 0.5) * spread * 0.65,
              (Math.random() - 0.5) * spread
            )
          );
          this.vfx.spawnTracer(muzzle, targetPt, 0xff5533, 0.18);
          this.sound.playBulletWhiz();

          // Direct hit check if spread lands close
          if (targetPt.distanceTo(playerPos) < (isPlayerCrouched ? 0.65 : 1.05)) {
            onPlayerHit(isPlayerCrouched ? 7 : 12);
          }
        }

        if (this.compoundAlertTimer <= 0) {
          e.state = 'SUSPICIOUS';
          e.suspicionTimer = 7;
        }
      } else if (e.state === 'SUSPICIOUS') {
        anySuspicious = true;
        e.suspicionTimer -= dt;
        if (e.alertPos) {
          e.root.lookAt(e.alertPos.x, e.root.position.y, e.alertPos.z);
        }
        this._switchClip(e, 'Idle');
        if (e.suspicionTimer <= 0) {
          e.state = 'UNAWARE';
        }
      } else {
        // Patrol or guard
        if (e.route && e.route.length > 1) {
          const wp = e.route[e.routeIndex];
          const targetPos = new THREE.Vector3(wp.x, getTerrainHeight(wp.x, wp.z), wp.z);
          const dir = targetPos.clone().sub(e.root.position);
          dir.y = 0;
          const dist = dir.length();
          if (dist < 0.7) {
            e.routeIndex = (e.routeIndex + 1) % e.route.length;
          } else {
            dir.normalize();
            e.root.position.addScaledVector(dir, 2.1 * dt);
            e.root.position.y = getTerrainHeight(e.root.position.x, e.root.position.z);
            e.root.lookAt(targetPos.x, e.root.position.y, targetPos.z);
            this._switchClip(e, 'Walk');
          }
        } else {
          this._switchClip(e, 'Idle');
        }
      }
    }

    const targetAlert = anyCombat ? 1.0 : anySuspicious ? 0.45 : 0.0;
    this.alertLevel = THREE.MathUtils.lerp(this.alertLevel, targetAlert, dt * 2.5);
  }

  getAliveCount() {
    return this.enemies.filter((e) => e.alive).length;
  }

  clear() {
    for (const e of this.enemies) {
      this.scene.remove(e.root);
    }
    this.enemies = [];
    this.hitMeshes = [];
    this.alertLevel = 0;
    this.compoundAlertTimer = 0;
  }
}
