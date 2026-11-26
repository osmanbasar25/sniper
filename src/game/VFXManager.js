import * as THREE from 'three';

export class VFXManager {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.tracers = [];
    this.shells = [];
    this.windDust = null;
    this.smokePlumes = [];

    this._boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this._sphereGeo = new THREE.SphereGeometry(0.5, 6, 6);
    this._shellGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.055, 6);
    this._shellMat = new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      metalness: 0.9,
      roughness: 0.25,
    });

    this._initWindDust();
  }

  _initWindDust() {
    const count = 420;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 340;
      positions[i * 3 + 1] = Math.random() * 34 + 1;
      positions[i * 3 + 2] = Math.random() * 420 - 260;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xc9d2d8,
      size: 0.45,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.windDust = new THREE.Points(geo, mat);
    this.scene.add(this.windDust);
  }

  spawnTracer(start, end, color = 0xffd27d, duration = 0.14) {
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    if (len < 0.05) return;

    const geo = new THREE.CylinderGeometry(0.025, 0.045, len, 5);
    geo.translate(0, len * 0.5, 0);
    geo.rotateX(Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(start);
    mesh.lookAt(end);
    this.scene.add(mesh);

    this.tracers.push({ mesh, life: duration, maxLife: duration });
  }

  spawnShellCasing(origin, rightVec, upVec) {
    const mesh = new THREE.Mesh(this._shellGeo, this._shellMat);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    const vel = rightVec
      .clone()
      .multiplyScalar(1.8 + Math.random() * 0.7)
      .addScaledVector(upVec, 2.2 + Math.random() * 0.6);

    this.shells.push({
      mesh,
      vel,
      rotVel: new THREE.Vector3(Math.random() * 16, Math.random() * 16, Math.random() * 16),
      life: 2.2,
    });
  }

  spawnImpact(pos, type = 'ground') {
    const count = type === 'headshot' ? 14 : type === 'body' ? 10 : 12;
    const color =
      type === 'headshot' || type === 'body'
        ? 0x8b1111
        : type === 'metal'
        ? 0xffc857
        : 0x9e9585;

    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.92,
      });
      const mesh = new THREE.Mesh(this._sphereGeo, mat);
      const scale = type === 'metal' ? 0.08 : 0.16 + Math.random() * 0.22;
      mesh.scale.setScalar(scale);
      mesh.position.copy(pos);
      this.scene.add(mesh);

      const speed = type === 'metal' ? 7 + Math.random() * 7 : 2.5 + Math.random() * 4.5;
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * speed,
        Math.random() * speed * 0.9 + 1.2,
        (Math.random() - 0.5) * speed
      );

      this.particles.push({
        mesh,
        vel,
        gravity: type === 'metal' ? 14 : 7,
        drag: 0.95,
        grow: type === 'ground' ? 2.2 : 0.2,
        life: type === 'metal' ? 0.38 : 0.65,
        maxLife: type === 'metal' ? 0.38 : 0.65,
      });
    }
  }

  spawnExplosion(pos) {
    // Shockwave flash light
    const light = new THREE.PointLight(0xff7b29, 45, 55);
    light.position.copy(pos).add(new THREE.Vector3(0, 2, 0));
    this.scene.add(light);
    setTimeout(() => this.scene.remove(light), 280);

    // Fireballs + dark smoke
    for (let i = 0; i < 36; i++) {
      const isFire = i < 18;
      const mat = new THREE.MeshBasicMaterial({
        color: isFire ? (i % 2 === 0 ? 0xff7722 : 0xffcc44) : 0x26282a,
        transparent: true,
        opacity: isFire ? 0.95 : 0.78,
      });
      const mesh = new THREE.Mesh(this._sphereGeo, mat);
      mesh.scale.setScalar(isFire ? 1.2 + Math.random() * 1.4 : 1.4 + Math.random() * 1.8);
      mesh.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * 1.5, 0.8, (Math.random() - 0.5) * 1.5));
      this.scene.add(mesh);

      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        4 + Math.random() * 11,
        (Math.random() - 0.5) * 14
      );
      const maxLife = isFire ? 0.65 + Math.random() * 0.35 : 1.9 + Math.random() * 1.1;
      this.particles.push({
        mesh,
        vel,
        gravity: isFire ? -1.5 : -2.2, // buoyant rise
        drag: 0.92,
        grow: isFire ? 2.8 : 3.5,
        life: maxLife,
        maxLife,
      });
    }

    // Add persistent rising smoke plume source
    this.smokePlumes.push({ pos: pos.clone(), timer: 0, remaining: 14 });
  }

  spawnMuzzleFlash(pos) {
    const light = new THREE.PointLight(0xffb84d, 14, 18);
    light.position.copy(pos);
    this.scene.add(light);
    setTimeout(() => this.scene.remove(light), 65);
  }

  clear() {
    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
      t.mesh.geometry.dispose();
      t.mesh.material.dispose();
    }
    this.tracers = [];
    for (const s of this.shells) {
      this.scene.remove(s.mesh);
    }
    this.shells = [];
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      p.mesh.material.dispose();
    }
    this.particles = [];
    this.smokePlumes = [];
  }

  update(dt, windVec) {
    // Wind dust advection
    if (this.windDust) {
      const attr = this.windDust.geometry.attributes.position;
      const arr = attr.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += windVec.x * dt * 1.9;
        arr[i + 2] += windVec.z * dt * 1.9;
        arr[i + 1] += Math.sin(performance.now() * 0.001 + i) * dt * 0.3;
        if (arr[i] > 170) arr[i] = -170;
        if (arr[i] < -170) arr[i] = 170;
        if (arr[i + 2] > 160) arr[i + 2] = -260;
        if (arr[i + 2] < -260) arr[i + 2] = 160;
      }
      attr.needsUpdate = true;
    }

    // Smoke plumes drifting in wind
    for (let i = this.smokePlumes.length - 1; i >= 0; i--) {
      const sp = this.smokePlumes[i];
      sp.remaining -= dt;
      sp.timer -= dt;
      if (sp.timer <= 0) {
        sp.timer = 0.22;
        const mat = new THREE.MeshBasicMaterial({
          color: 0x1e2022,
          transparent: true,
          opacity: 0.45,
        });
        const mesh = new THREE.Mesh(this._sphereGeo, mat);
        mesh.scale.setScalar(1.1);
        mesh.position.copy(sp.pos).add(new THREE.Vector3(0, 1.0, 0));
        this.scene.add(mesh);
        this.particles.push({
          mesh,
          vel: new THREE.Vector3(windVec.x * 0.75, 3.2 + Math.random() * 1.4, windVec.z * 0.75),
          gravity: 0,
          drag: 0.99,
          grow: 1.9,
          life: 2.6,
          maxLife: 2.6,
        });
      }
      if (sp.remaining <= 0) this.smokePlumes.splice(i, 1);
    }

    // Update tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      t.mesh.material.opacity = Math.max(0, t.life / t.maxLife);
      if (t.life <= 0) {
        this.scene.remove(t.mesh);
        t.mesh.geometry.dispose();
        t.mesh.material.dispose();
        this.tracers.splice(i, 1);
      }
    }

    // Update shell casings
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      s.vel.y -= 9.81 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.rotVel.x * dt;
      s.mesh.rotation.y += s.rotVel.y * dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        this.shells.splice(i, 1);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vel.y -= p.gravity * dt;
      p.vel.multiplyScalar(p.drag);
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.addScalar(p.grow * dt);
      p.mesh.material.opacity = Math.max(0, (p.life / p.maxLife) * 0.88);
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }
}
