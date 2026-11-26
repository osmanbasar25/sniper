import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export class AssetLoader {
  constructor(renderer) {
    this.renderer = renderer;
    this.gltfLoader = new GLTFLoader();
    this.rgbeLoader = new RGBELoader();
    this.texLoader = new THREE.TextureLoader();
    this.cache = new Map();
  }

  async loadGLTF(url) {
    if (this.cache.has(url)) {
      return this.cache.get(url);
    }
    const gltf = await this.gltfLoader.loadAsync(url);
    gltf.scene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.material && obj.material.map) {
          obj.material.map.anisotropy = 4;
        }
      }
    });
    this.cache.set(url, gltf);
    return gltf;
  }

  async loadEnvironmentHDRI(url) {
    const hdr = await this.rgbeLoader.loadAsync(url);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    return hdr;
  }

  loadPBRTextureSet(basePath, repeatX = 1, repeatY = 1) {
    const loadTex = (file, isSRGB = false) => {
      const tex = this.texLoader.load(`${basePath}/${file}`);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = 8;
      if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    return {
      map: loadTex('Diffuse.jpg', true),
      normalMap: loadTex('nor_gl.jpg', false),
      roughnessMap: loadTex('Rough.jpg', false),
    };
  }

  /**
   * Clones a loaded GLTF scene, normalizes pivot to bottom-center, and scales to targetHeight.
   */
  instantiateProp(gltf, targetHeight = null) {
    const clone = gltf.scene.clone(true);
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const wrapper = new THREE.Group();
    clone.position.set(-center.x, -box.min.y, -center.z);
    wrapper.add(clone);

    if (targetHeight && size.y > 0.001) {
      const s = targetHeight / size.y;
      wrapper.scale.setScalar(s);
    }
    return wrapper;
  }

  /**
   * Extracts a specific named node (or prefix group) from a modular kit glTF,
   * resets its pivot to bottom-center, and scales to targetHeight.
   */
  instantiateNodePrefix(gltf, prefix, targetHeight = null) {
    const group = new THREE.Group();
    gltf.scene.traverse((obj) => {
      if (obj.isMesh && obj.name && obj.name.startsWith(prefix)) {
        const clonedMesh = obj.clone(true);
        // Apply world transform relative to scene root
        obj.updateWorldMatrix(true, false);
        clonedMesh.applyMatrix4(obj.matrixWorld);
        clonedMesh.castShadow = true;
        clonedMesh.receiveShadow = true;
        group.add(clonedMesh);
      }
    });

    if (group.children.length === 0) {
      return this.instantiateProp(gltf, targetHeight);
    }

    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const wrapper = new THREE.Group();
    group.position.set(-center.x, -box.min.y, -center.z);
    wrapper.add(group);

    if (targetHeight && size.y > 0.001) {
      wrapper.scale.setScalar(targetHeight / size.y);
    }
    return wrapper;
  }

  /**
   * Clones rigged Soldier.glb using SkeletonUtils so each enemy plays independent skeletal animations.
   */
  instantiateSoldier(gltf) {
    const model = SkeletonUtils.clone(gltf.scene);
    model.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    return {
      model,
      animations: gltf.animations,
    };
  }
}
