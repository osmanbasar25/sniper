import * as THREE from 'three';
import { AssetLoader } from './AssetLoader.js';
import { TerrainWorld, getTerrainHeight } from './TerrainWorld.js';
import { EnemyManager } from './EnemyManager.js';
import { WeaponController } from './WeaponController.js';
import { BallisticsSystem } from './Ballistics.js';
import { VFXManager } from './VFXManager.js';
import { MISSIONS, WEAPONS } from './Missions.js';
import { SoundEngine } from '../audio/SoundEngine.js';

const ZOOM_LEVELS = [4, 8, 12, 16];
const ZERO_LEVELS = [100, 200, 300, 400];

export class SniperGame {
  constructor(canvas, ui) {
    this.canvas = canvas;
    this.ui = ui;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.08, 950);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.sound = new SoundEngine();
    this.assetLoader = new AssetLoader(this.renderer);
    this.vfx = new VFXManager(this.scene);
    this.world = new TerrainWorld(this.scene, this.assetLoader);
    this.enemies = new EnemyManager(this.scene, this.assetLoader, this.vfx, this.sound);
    this.weapons = new WeaponController(this.camera, this.assetLoader);
    this.ballistics = new BallisticsSystem(this.scene, this.vfx, this.sound);

    this.raycaster = new THREE.Raycaster();
    this.clock = new THREE.Clock();

    // Game & Mission state
    this.state = 'MENU'; // MENU | PLAYING | PAUSED | ENDED
    this.missionIdx = 0;
    this.mission = MISSIONS[0];
    this.score = 0;
    this.longestShot = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.headshots = 0;
    this.sabotageDone = 0;
    this.sabotageTotal = 2;

    // Player state
    this.playerPos = new THREE.Vector3(0, 23.6, 114);
    this.yaw = 0; // looking -Z toward compound
    this.pitch = -0.11;
    this.hp = 100;
    this.crouched = false;
    this.keys = new Set();

    // Optics & Breath
    this.isScoped = false;
    this.zoomIndex = 1; // 8x default
    this.zeroIndex = 1; // 200m default
    this.holdingBreath = false;
    this.breathStamina = 1.0; // 0..1
    this.breathExhausted = false;
    this.heartbeatTimer = 0;
    this.thermalActive = false;

    // Wind simulation
    this.windVec = new THREE.Vector3(3, 0, 0);
    this.windTime = 0;

    // Camera recoil & sway
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.swayTime = 0;
    this.damageFlash = 0;

    // Kill Cam state
    this.killCam = null; // { timer, projectile, targetPos }

    // Settings
    this.settings = {
      sensitivity: 1.0,
      scopeSensitivity: 0.7,
      adsToggle: true,
      invertY: false,
      killCamEnabled: true,
    };

    // Lighting refs
    this.sunLight = null;
    this.hemiLight = null;
    this.envTexture = null;

    this._bindEvents();
  }

  async init() {
    this.ui.setPrompt('LOADING 3D MODELS & BALLISTIC ENVIRONMENT...');
    // Load HDRI + core GLBs
    const [hdr] = await Promise.all([
      this.assetLoader.loadEnvironmentHDRI('/hdri/abandoned_tank_farm_01_1k.hdr').catch(() => null),
      this.enemies.init(),
      this.weapons.init(),
    ]);

    if (hdr) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.envTexture = pmrem.fromEquirectangular(hdr).texture;
      this.scene.environment = this.envTexture;
      this.scene.background = this.envTexture;
      this.scene.backgroundBlurriness = 0.08;
      hdr.dispose();
      pmrem.dispose();
    }

    await this.loadMission(0, false);
    this.ui.clearPrompt();
    this._loop();
  }

  async loadMission(idx, startPlaying = true) {
    this.missionIdx = idx;
    this.mission = MISSIONS[idx];

    // Clear previous scene world meshes except camera
    const toRemove = [];
    this.scene.traverse((obj) => {
      if (obj.parent === this.scene && obj !== this.camera && obj !== this.vfx.windDust) {
        toRemove.push(obj);
      }
    });
    for (const obj of toRemove) this.scene.remove(obj);

    this.ballistics.clear();
    this.enemies.clear();
    this.vfx.clear();

    // Setup atmosphere & lighting
    this._setupLighting(this.mission);

    // Build terrain & 3D compound
    await this.world.build(this.mission);

    // Reset player on ridge
    this.playerPos.set(0, getTerrainHeight(0, 114) + 1.72, 114);
    this.yaw = 0;
    this.pitch = -0.095;
    this.hp = 100;
    this.crouched = false;
    this.isScoped = false;
    this.zoomIndex = 1;
    this.zeroIndex = 1;
    this.breathStamina = 1.0;
    this.breathExhausted = false;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.killCam = null;

    this.score = 0;
    this.longestShot = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.headshots = 0;
    this.sabotageDone = 0;
    this.sabotageTotal = this.mission.sabotageCount;

    this.weapons.resetAllAmmo();
    this.enemies.spawnMissionEnemies(this.mission, this.world, this.playerPos);

    this.setThermal(this.mission.defaultThermal, true);

    if (startPlaying) {
      this.state = 'PLAYING';
      this.sound.init();
      this.ui.showHUD(true);
      this.ui.showMenu(false);
      this.ui.showEndModal(false);
      this._requestPointerLock();
    } else {
      // Idle scenic camera preview behind menu
      this.state = 'MENU';
      this.camera.position.copy(this.playerPos);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    }

    this._syncUI();
  }

  _setupLighting(m) {
    const phi = THREE.MathUtils.degToRad(90 - m.sunElevation);
    const theta = THREE.MathUtils.degToRad(m.sunAzimuth);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);

    this.sunLight = new THREE.DirectionalLight(m.sunColor, m.sunIntensity);
    this.sunLight.position.copy(sunDir).multiplyScalar(260);
    this.sunLight.position.z -= 40;
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 520;
    this.sunLight.shadow.camera.left = -160;
    this.sunLight.shadow.camera.right = 160;
    this.sunLight.shadow.camera.top = 180;
    this.sunLight.shadow.camera.bottom = -180;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0xa8c6df, 0x3b352d, m.ambientIntensity);
    this.scene.add(this.hemiLight);

    this.scene.fog = new THREE.FogExp2(m.fogColor, m.fogDensity);
    if (m.id === 2) {
      // Twilight blackout mission uses dark blue sky
      this.scene.background = new THREE.Color(0x0c141f);
    } else if (this.envTexture) {
      this.scene.background = this.envTexture;
    }
  }

  setThermal(enabled, silent = false) {
    this.thermalActive = enabled;
    this.enemies.setThermal(enabled);
    document.getElementById('thermal-overlay').classList.toggle('hidden', !enabled);
    if (!silent) this.sound.playThermalToggle();
    this._syncUI();
  }

  _requestPointerLock() {
    if (document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (!locked && this.state === 'PLAYING') {
        this.pauseGame();
      }
    });

    document.addEventListener('mousemove', (e) => {
      if (this.state !== 'PLAYING' || document.pointerLockElement !== this.canvas) return;
      if (this.killCam) return;

      const zoomFactor = this.isScoped ? (1 / ZOOM_LEVELS[this.zoomIndex]) * 2.4 * this.settings.scopeSensitivity : 1.0;
      const sens = 0.0019 * this.settings.sensitivity * zoomFactor;
      const ySign = this.settings.invertY ? 1 : -1;

      this.yaw -= e.movementX * sens;
      this.pitch += e.movementY * sens * ySign;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI * 0.44, Math.PI * 0.44);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.state !== 'PLAYING') return;
      this.sound.init();
      if (document.pointerLockElement !== this.canvas) {
        this._requestPointerLock();
        return;
      }

      if (e.button === 0) {
        this._fireShot();
      } else if (e.button === 2) {
        if (this.settings.adsToggle) {
          this.isScoped = !this.isScoped;
        } else {
          this.isScoped = true;
        }
        this.sound.playScopeClick(this.isScoped);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 2 && !this.settings.adsToggle && this.isScoped) {
        this.isScoped = false;
      }
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('wheel', (e) => {
      if (this.state !== 'PLAYING' || !this.isScoped) return;
      if (e.deltaY < 0) {
        this.zoomIndex = Math.min(ZOOM_LEVELS.length - 1, this.zoomIndex + 1);
      } else if (e.deltaY > 0) {
        this.zoomIndex = Math.max(0, this.zoomIndex - 1);
      }
      this.sound.playScopeClick(true);
      this._syncUI();
    });

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (this.state !== 'PLAYING') {
        if ((e.code === 'KeyP' || e.code === 'Escape') && this.state === 'PAUSED') {
          this.resumeGame();
        }
        return;
      }

      switch (e.code) {
        case 'KeyC':
        case 'ControlLeft':
          this.crouched = !this.crouched;
          break;
        case 'KeyR':
          if (this.weapons.startReload()) {
            this.isScoped = false;
            this.sound.playReload();
            this.ui.setPrompt('RELOADING...');
          }
          break;
        case 'KeyQ':
        case 'BracketLeft':
          this.zeroIndex = Math.max(0, this.zeroIndex - 1);
          this.sound.playScopeClick(false);
          break;
        case 'KeyE':
        case 'BracketRight':
          this.zeroIndex = Math.min(ZERO_LEVELS.length - 1, this.zeroIndex + 1);
          this.sound.playScopeClick(true);
          break;
        case 'KeyT':
        case 'KeyN':
          this.setThermal(!this.thermalActive);
          break;
        case 'Digit1':
          if (this.weapons.switchWeapon('m24')) {
            this.isScoped = false;
            this.sound.playScopeClick(false);
          }
          break;
        case 'Digit2':
          if (this.weapons.switchWeapon('amr50')) {
            this.isScoped = false;
            this.sound.playScopeClick(true);
          }
          break;
        case 'KeyF':
          this._spotterLaserPing();
          break;
        case 'KeyM': {
          const muted = this.sound.toggleMute();
          this.ui.addFeedEntry(muted ? 'AUDIO MUTED' : 'AUDIO ACTIVE', false);
          break;
        }
        case 'KeyP':
          this.pauseGame();
          break;
      }
      this._syncUI();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  _fireShot() {
    if (this.killCam) return;
    if (!this.weapons.canFire()) {
      if (this.weapons.getAmmo().mag === 0 && this.weapons.reloadTimer <= 0) {
        if (this.weapons.startReload()) {
          this.isScoped = false;
          this.sound.playReload();
          this.ui.setPrompt('RELOADING...');
        }
      }
      return;
    }

    const spec = this.weapons.getSpec();
    this.weapons.consumeRound();
    this.shotsFired++;

    this.sound.playShot(spec.id);
    this.sound.playBoltCycle();

    const muzzlePos = this.weapons.getMuzzleWorldPos();
    this.vfx.spawnMuzzleFlash(muzzlePos);

    // Eject brass shell casing
    const right = new THREE.Vector3(1, 0, 0).applyEuler(this.camera.rotation);
    const up = new THREE.Vector3(0, 1, 0).applyEuler(this.camera.rotation);
    this.vfx.spawnShellCasing(muzzlePos, right, up);

    // Direction straight out of camera optical axis
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const zeroDist = ZERO_LEVELS[this.zeroIndex];

    // Pre-check if crosshair aims close to an enemy for long-range Kill Cam trigger
    let eligibleKillCam = false;
    if (this.settings.killCamEnabled && this.isScoped) {
      this.raycaster.set(this.camera.position, dir);
      this.raycaster.far = 450;
      const hits = this.raycaster.intersectObjects(this.enemies.hitMeshes, false);
      if (hits.length > 0 && hits[0].distance > 125) {
        eligibleKillCam = true;
      }
    }

    this.ballistics.fire({
      origin: this.camera.position.clone(),
      direction: dir,
      weapon: spec,
      zeroDist,
      windVec: this.windVec,
      isLongRangeKillCamEligible: eligibleKillCam,
    });

    // Notify AI of gunshot sound
    this.enemies.notifyPlayerShot(this.playerPos, spec.stealthNoiseRadius);

    // Apply physical weapon recoil kick
    this.recoilPitch += spec.recoilPitch;
    this.recoilYaw += (Math.random() - 0.5) * spec.recoilYaw * 2;
    this._syncUI();
  }

  _spotterLaserPing() {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.raycaster.set(this.camera.position, dir);
    this.raycaster.far = 500;

    // Check enemy proximity to laser line
    let bestEnemy = null;
    let bestDistToRay = 4.0;
    for (const e of this.enemies.enemies) {
      if (!e.alive) continue;
      const center = e.root.position.clone().add(new THREE.Vector3(0, 1.1, 0));
      const d = this.raycaster.ray.distanceToPoint(center);
      if (d < bestDistToRay) {
        bestDistToRay = d;
        bestEnemy = e;
      }
    }

    if (bestEnemy) {
      bestEnemy.tagged = true;
      bestEnemy.tagMarker.visible = true;
      const range = Math.round(this.camera.position.distanceTo(bestEnemy.root.position));
      this.sound.playScopeClick(true);
      this.ui.addFeedEntry(`TARGET TAGGED · ${range}m ${bestEnemy.armored ? '(ARMORED)' : ''}`, false);
    } else {
      const hits = this.raycaster.intersectObjects(this.world.collidables, true);
      if (hits.length > 0) {
        const range = Math.round(hits[0].distance);
        this.sound.playScopeClick(false);
        this.ui.addFeedEntry(`LASER RANGE · ${range}m`, false);
      }
    }
  }

  _handlePropHit(prop, dist) {
    if (prop.hp <= 0 && !prop.destroyed) {
      prop.destroyed = true;
      if (prop.extraMesh) prop.extraMesh.visible = false;
      prop.mesh.visible = false;

      this.vfx.spawnExplosion(prop.position);
      this.sound.playExplosion(dist);

      // Blast damage to nearby enemies!
      const blastRadius = prop.type === 'barrel' ? 14 : 10;
      for (const e of this.enemies.enemies) {
        if (!e.alive) continue;
        const d = e.root.position.distanceTo(prop.position);
        if (d <= blastRadius) {
          const res = this.enemies.damageEnemy(e, 200, 'body', prop.position);
          if (res.killed) {
            this.score += 220;
            this.ui.addFeedEntry(`BLAST KILL · ${Math.round(this.playerPos.distanceTo(e.root.position))}m`, true);
          }
        }
      }
      this.enemies.alertNearby(prop.position, 85, 'COMBAT', this.playerPos);

      if (prop.isObjective) {
        this.sabotageDone++;
        this.score += 400;
        this.ui.addFeedEntry(
          `SABOTAGE CONFIRMED (${this.sabotageDone}/${this.sabotageTotal})`,
          true
        );
      } else {
        this.score += 150;
        this.ui.addFeedEntry(`FUEL BARREL DETONATED · ${dist}m`, false);
      }
      this._checkMissionEnd();
    }
  }

  _handleEnemyHit({ enemy, zone, distance, killed, headshot, point, projectile }) {
    this.shotsHit++;
    this.ui.showHitmarker(headshot);

    if (distance > this.longestShot) {
      this.longestShot = distance;
    }

    if (killed) {
      if (headshot) this.headshots++;
      const pts = (headshot ? 300 : 150) + Math.round(distance * 1.1);
      this.score += pts;

      this.ui.addFeedEntry(
        `${headshot ? 'HEADSHOT' : 'ELIMINATED'} · ${distance}m (+${pts})`,
        headshot
      );

      if (projectile.eligible && headshot && this.settings.killCamEnabled) {
        this.killCam = {
          timer: 1.45,
          focusPos: point.clone(),
          camOffset: new THREE.Vector3(2.8, 1.4, 3.6),
          text: `${distance}m · HEADSHOT · WIND ${this.windVec.length().toFixed(1)} m/s`,
        };
        this.ui.showKillCamBanner(this.killCam.text);
      }
    } else {
      this.ui.addFeedEntry(`HIT ${zone.toUpperCase()} · ${distance}m`, false);
    }

    this._checkMissionEnd();
  }

  _checkMissionEnd() {
    if (this.state !== 'PLAYING') return;
    const alive = this.enemies.getAliveCount();
    if (alive === 0 && this.sabotageDone >= this.sabotageTotal) {
      this._finishMission(true);
    }
  }

  _finishMission(victory) {
    this.state = 'ENDED';
    this.isScoped = false;
    document.exitPointerLock?.();
    this.ui.showHUD(false);
    this.ui.showEndModal(true, {
      victory,
      missionCode: this.mission.code,
      score: this.score,
      longestShot: this.longestShot,
      accuracy: this.shotsFired > 0 ? Math.round((this.shotsHit / this.shotsFired) * 100) : 0,
      headshots: this.headshots,
    });
  }

  pauseGame() {
    if (this.state !== 'PLAYING') return;
    this.state = 'PAUSED';
    this.isScoped = false;
    this.ui.showMenu(true, true);
  }

  resumeGame() {
    if (this.state !== 'PAUSED') return;
    this.state = 'PLAYING';
    this.ui.showMenu(false, true);
    this._requestPointerLock();
  }

  _updateWind(dt) {
    this.windTime += dt;
    const gust =
      Math.sin(this.windTime * 0.37) * this.mission.windGustVariance +
      Math.cos(this.windTime * 0.83) * (this.mission.windGustVariance * 0.45);
    const speed = Math.max(0.5, this.mission.baseWindSpeed + gust);
    const rad = THREE.MathUtils.degToRad(this.mission.windDirectionDeg + Math.sin(this.windTime * 0.2) * 14);
    this.windVec.set(Math.cos(rad) * speed, 0, Math.sin(rad) * speed);
  }

  _updatePlayerMovement(dt) {
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const move = new THREE.Vector3();

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) move.add(forward);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) move.sub(forward);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) move.add(right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) move.sub(right);

    const isMoving = move.lengthSq() > 0.001;
    if (isMoving) {
      move.normalize();
      const speed = this.isScoped ? 1.8 : this.crouched ? 2.4 : 4.2;
      this.playerPos.addScaledVector(move, speed * dt);

      // Keep player on tactical Sniper Ridge bounds
      this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x, -26, 26);
      this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z, 102, 128);
    }

    const groundY = getTerrainHeight(this.playerPos.x, this.playerPos.z);
    const eyeHeight = this.crouched ? 1.04 : 1.72;
    this.playerPos.y = THREE.MathUtils.lerp(this.playerPos.y, groundY + eyeHeight, Math.min(1, dt * 12));
    return isMoving;
  }

  _updateOpticsAndBreath(dt) {
    const wantHold = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && this.isScoped;
    if (wantHold && !this.breathExhausted && this.breathStamina > 0.02) {
      if (!this.holdingBreath) {
        this.sound.playBreath('in');
      }
      this.holdingBreath = true;
      this.breathStamina = Math.max(0, this.breathStamina - dt * 0.24);
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.sound.playHeartbeat();
        this.heartbeatTimer = 0.72;
      }
      if (this.breathStamina <= 0.02) {
        this.breathExhausted = true;
        this.holdingBreath = false;
        this.sound.playBreath('gasp');
      }
    } else {
      this.holdingBreath = false;
      this.breathStamina = Math.min(1.0, this.breathStamina + dt * 0.18);
      if (this.breathExhausted && this.breathStamina > 0.35) {
        this.breathExhausted = false;
      }
    }

    // Smooth camera FOV for scope magnification
    const targetFov = this.isScoped ? 58 / ZOOM_LEVELS[this.zoomIndex] : 62;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 16));
    this.camera.updateProjectionMatrix();

    // Update optical scope overlay visibility
    const showScope = this.isScoped && this.weapons.adsProgress > 0.55 && !this.killCam;
    this.ui.setScopeVisible(showScope);
    this.ui.setHipCrosshairVisible(!this.isScoped && this.state === 'PLAYING' && !this.killCam);

    // Breathing sway
    this.swayTime += dt * (this.breathExhausted ? 3.2 : 1.35);
    const stanceMult = this.crouched ? 0.52 : 1.0;
    const breathMult = this.holdingBreath ? 0.12 : this.breathExhausted ? 2.2 : 1.0;
    const scopeSwayScale = this.isScoped ? 0.0038 : 0.0014;
    const swayX = Math.sin(this.swayTime * 1.1) * scopeSwayScale * stanceMult * breathMult;
    const swayY = (Math.cos(this.swayTime * 1.7) * 0.7 + Math.sin(this.swayTime * 0.8) * 0.3) * scopeSwayScale * stanceMult * breathMult;

    // Recoil decay
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, Math.min(1, dt * 8));
    this.recoilYaw = THREE.MathUtils.lerp(this.recoilYaw, 0, Math.min(1, dt * 8));

    return { swayX, swayY };
  }

  _updateScopeTelemetry() {
    if (!this.isScoped) return;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.raycaster.set(this.camera.position, dir);
    this.raycaster.far = 500;

    let distStr = '---m';
    let targetDist = ZERO_LEVELS[this.zeroIndex];

    const eHits = this.raycaster.intersectObjects(this.enemies.hitMeshes, false);
    if (eHits.length > 0) {
      targetDist = Math.round(eHits[0].distance);
      distStr = `${targetDist}m`;
    } else {
      const wHits = this.raycaster.intersectObjects(this.world.collidables, true);
      if (wHits.length > 0) {
        targetDist = Math.round(wHits[0].distance);
        distStr = `${targetDist}m`;
      }
    }

    const spec = this.weapons.getSpec();
    const zeroDist = ZERO_LEVELS[this.zeroIndex];
    const tTarget = targetDist / spec.muzzleVelocity;
    const tZero = zeroDist / spec.muzzleVelocity;
    const dropAtTarget = 0.5 * 9.81 * spec.gravityScale * tTarget * tTarget;
    const zeroCompAtTarget = (0.5 * 9.81 * spec.gravityScale * tZero * tZero) * (targetDist / zeroDist);
    const netDropMeters = dropAtTarget - zeroCompAtTarget;

    // Lateral wind drift in meters
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const crossWind = this.windVec.dot(right);
    const windDriftMeters = 0.5 * crossWind * 0.14 * spec.windSensitivity * tTarget * tTarget;

    // Convert meters offset to MILs -> reticle SVG pixels (1 MIL = 22px)
    const dropMils = (netDropMeters / Math.max(10, targetDist)) * 1000;
    const windMils = (windDriftMeters / Math.max(10, targetDist)) * 1000;

    this.ui.updateScopeReadout({
      mag: ZOOM_LEVELS[this.zoomIndex],
      zero: zeroDist,
      dist: distStr,
      windSpeed: this.windVec.length(),
      crossWind,
      thermal: this.thermalActive,
      breath: this.breathStamina,
      hintX: 500 - windMils * 22,
      hintY: 500 + dropMils * 22,
    });
  }

  _loop() {
    requestAnimationFrame(() => this._loop());

    const rawDt = Math.min(0.05, this.clock.getDelta());
    const simDt = this.killCam ? rawDt * 0.22 : rawDt;
    const elapsed = this.clock.elapsedTime;

    this._updateWind(simDt);
    this.world.updateWindVisuals(elapsed, this.windVec);
    this.vfx.update(simDt, this.windVec);
    this.sound.updateAmbient(this.windVec.length(), this.enemies.alertLevel, this.isScoped);

    if (this.state === 'PLAYING') {
      if (this.weapons.reloadTimer <= 0) {
        this.ui.clearPrompt();
      }

      const isMoving = this._updatePlayerMovement(simDt);
      const { swayX, swayY } = this._updateOpticsAndBreath(rawDt);

      if (this.killCam) {
        this.killCam.timer -= rawDt;
        const camPos = this.killCam.focusPos.clone().add(this.killCam.camOffset);
        this.camera.position.lerp(camPos, Math.min(1, rawDt * 7));
        this.camera.lookAt(this.killCam.focusPos);
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 38, rawDt * 6);
        this.camera.updateProjectionMatrix();
        if (this.killCam.timer <= 0) {
          this.killCam = null;
          this.ui.hideKillCamBanner();
        }
      } else {
        this.camera.position.copy(this.playerPos);
        this.camera.rotation.set(
          this.pitch + this.recoilPitch + swayY,
          this.yaw + this.recoilYaw + swayX,
          0,
          'YXZ'
        );
      }

      this.weapons.update(rawDt, this.isScoped && !this.killCam, isMoving, swayX, swayY);

      this.ballistics.update(simDt, this.world, this.enemies, {
        onEnemyHit: (info) => this._handleEnemyHit(info),
        onPropHit: (prop, dist) => this._handlePropHit(prop, dist),
      });

      this.enemies.update(simDt, this.playerPos, this.crouched, (dmg) => {
        this.hp = Math.max(0, this.hp - dmg);
        this.damageFlash = 1.0;
        this.ui.setDamageVignette(1.0);
        if (this.hp <= 0) {
          this._finishMission(false);
        }
      });

      if (this.damageFlash > 0) {
        this.damageFlash = Math.max(0, this.damageFlash - rawDt * 2.4);
        this.ui.setDamageVignette(this.damageFlash);
      }

      this._updateScopeTelemetry();
      this._syncUI();
    } else if (this.state === 'MENU') {
      // Slow cinematic ridge pan while in briefing menu
      this.camera.position.set(Math.sin(elapsed * 0.14) * 5, getTerrainHeight(0, 114) + 2.4, 115);
      this.camera.lookAt(0, 3, -120);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _syncUI() {
    const spec = this.weapons.getSpec();
    const ammo = this.weapons.getAmmo();
    const alive = this.enemies.getAliveCount();
    const windAngleDeg = THREE.MathUtils.radToDeg(Math.atan2(this.windVec.x, -this.windVec.z));

    this.ui.updateHUD({
      missionCode: this.mission.code,
      objectives: [
        {
          label: `Neutralize compound hostiles (${this.mission.enemyCount - alive}/${this.mission.enemyCount})`,
          done: alive === 0,
        },
        {
          label: `Sabotage ${this.mission.sabotageTargetType === 'generator' ? 'generators' : 'fuel depots'} (${this.sabotageDone}/${this.sabotageTotal})`,
          done: this.sabotageDone >= this.sabotageTotal,
        },
      ],
      score: this.score,
      longestShot: this.longestShot,
      enemiesAlive: alive,
      alertLevel: this.enemies.alertLevel,
      windSpeed: this.windVec.length(),
      windAngleDeg,
      hp: this.hp,
      breath: this.breathStamina,
      crouched: this.crouched,
      weaponName: spec.name,
      mag: ammo.mag,
      reserve: ammo.reserve,
      zeroDist: ZERO_LEVELS[this.zeroIndex],
      soundMuted: this.sound.muted,
    });
  }
}
