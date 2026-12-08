import { MeshPhysicalMaterial, MeshStandardMaterial } from 'three';

const calibrated = new WeakMap();

// The author uses full subsurface scattering on the meat. Standard glTF PBR
// cannot reproduce that shader: compensate its diffuse response locally while
// retaining the original color, roughness and normal texture images.
export function prepareBurgerMaterials(scene) {
  scene.traverse(mesh => {
    if (mesh.isMesh && mesh.material?.name.endsWith(' | Plane.002')) {
      const source = mesh.material;
      if (source.userData.burgerLeafCalibration) return;
      if (!calibrated.has(source)) {
        const material = new MeshPhysicalMaterial();
        MeshStandardMaterial.prototype.copy.call(material, source);
        material.color.setRGB(0.78, 0.9, 0.62);
        material.normalScale.multiplyScalar(0.3);
        material.specularIntensity = 0.25;
        material.sheen = 0.25;
        material.sheenRoughness = 0.8;
        material.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.68);');
        };
        material.customProgramCacheKey = () => 'burger-leaf-soft-surface-v1';
        material.userData.burgerLeafCalibration = true;
        calibrated.set(source, material);
      }
      mesh.material = calibrated.get(source);
      return;
    }
    if (mesh.isMesh && / \| Plane\.00[45]$/.test(mesh.material?.name ?? '')) {
      const source = mesh.material;
      if (source.userData.burgerBaconCalibration) return;
      if (!calibrated.has(source)) {
        const material = new MeshPhysicalMaterial();
        MeshStandardMaterial.prototype.copy.call(material, source);
        material.color.setRGB(0.65, 0.32, 0.12);
        material.normalScale.multiplyScalar(0.55);
        material.roughness = 0.9;
        material.specularIntensity = 0.55;
        material.clearcoat = 0.08;
        material.clearcoatRoughness = 0.45;
        material.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor, 0.5, 0.8);');
        };
        material.customProgramCacheKey = () => 'burger-bacon-rounded-surface-v2';
        material.userData.burgerBaconCalibration = true;
        calibrated.set(source, material);
      }
      mesh.material = calibrated.get(source);
      return;
    }
    if (!mesh.isMesh || !mesh.material?.name.startsWith('meat | ')) return;
    const source = mesh.material;
    if (source.userData.burgerWebCalibration) return;
    if (!calibrated.has(source)) {
      const material = new MeshPhysicalMaterial();
      MeshStandardMaterial.prototype.copy.call(material, source);
      material.color.multiplyScalar(3);
      material.normalScale.multiplyScalar(0.65);
      // These optical properties come from the author's Principled BSDF.
      material.ior = 1.45;
      material.specularIntensity = 2 * 0.03727278113365173;
      material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.72);'
        );
      };
      material.customProgramCacheKey = () => 'burger-meat-web-calibration-v1';
      material.userData.burgerWebCalibration = true;
      calibrated.set(source, material);
    }
    mesh.material = calibrated.get(source);
  });
  return scene;
}
