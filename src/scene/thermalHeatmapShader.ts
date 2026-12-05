import * as THREE from 'three';
import type { BioTissueSpec } from './biologicalMaterials';

export interface ThermalHeatmapUniforms {
  uBalloonInvMat4: { value: THREE.Matrix4 };
  uBalloonSemiAxes: { value: THREE.Vector3 };
  /** x = rNeg40C, y = rNeg20C, z = r0C (in mm outside balloon outer wall) */
  uIsoRadii: { value: THREE.Vector3 };
  uCryoActive: { value: number };
  uFreezeProgress: { value: number };
  uWallBufferMm: { value: number };
  uHeatmapEnabled: { value: number };
  uSliceActive: { value: number };
  /** Clipping plane normal (xyz) and constant (w) matching activeClippingPlane */
  uSlicePlaneVec: { value: THREE.Vector4 };
}

export function createThermalHeatmapUniforms(): ThermalHeatmapUniforms {
  return {
    uBalloonInvMat4: { value: new THREE.Matrix4() },
    uBalloonSemiAxes: { value: new THREE.Vector3(20, 20, 20) },
    uIsoRadii: { value: new THREE.Vector3(0, 0, 0) },
    uCryoActive: { value: 1 },
    uFreezeProgress: { value: 1 },
    uWallBufferMm: { value: 0 },
    uHeatmapEnabled: { value: 1 },
    uSliceActive: { value: 0 },
    uSlicePlaneVec: { value: new THREE.Vector4(0, -1, 0, 9999) },
  };
}

export interface ThermalAndBioShaderOptions {
  isTargetNerve: boolean;
  applyHeatmap: boolean;
  solidCutHex: string;
  bioSpec?: BioTissueSpec;
  /** World-per-local scale multiplier so 3D tissue features stay in millimeter scale */
  coordScale?: number;
  /** True for the gastric/esophageal wall: renders timer-ramped icy frost glow near balloon */
  isStomachWall?: boolean;
  /** Smoothly ghost lower small-bowel coils (Y < 48 mm) & upper thoracic esophagus (Y > 224 mm) */
  ghostLowerBowel?: boolean;
}

/**
 * Injects BOTH:
 * 1) 3D object-space procedural biological tissue shading (parenchymal mottling,
 *    acinar lobules, sub-serosal capillaries, dFdx/dFdy normal perturbation,
 *    roughness modulation, and Fresnel subsurface-like scatter — zero UV dependency), and
 * 2) Localized per-pixel thermal proximity heatmap + gastric wall icy frost glow +
 *    solid CT cross-section back-face & cut-rim shading
 * directly into any MeshStandardMaterial or MeshPhysicalMaterial via `onBeforeCompile`.
 */
export function attachThermalHeatmapToMaterial(
  material: THREE.Material,
  sharedUniforms: ThermalHeatmapUniforms,
  options: ThermalAndBioShaderOptions,
): void {
  const mat = material as THREE.MeshStandardMaterial;
  if (!mat || !('onBeforeCompile' in mat)) return;
  if (mat.userData.__blizzardThermalPatched) return;

  const solidCutColor = new THREE.Color(options.solidCutHex).multiplyScalar(0.72);
  const bio = options.bioSpec;
  const bioAccentColor = new THREE.Color(bio?.accentHex ?? '#5A2222');
  const bioVeinColor = new THREE.Color(bio?.veinHex ?? '#3A1114');
  const bioSssColor = new THREE.Color(bio?.sssHex ?? '#C94A44');

  const modeTag = options.isStomachWall
    ? options.ghostLowerBowel
      ? 'stomach_ghost'
      : 'stomach'
    : options.applyHeatmap
      ? options.isTargetNerve
        ? 'target'
        : 'offtarget'
      : 'cutonly';
  const cacheKey = `blizzard_bio_thermal_${modeTag}`;

  mat.userData.__blizzardThermalPatched = true;
  mat.customProgramCacheKey = () => cacheKey;

  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(mat, shader, renderer);
    }

    shader.uniforms.uBalloonInvMat4 = sharedUniforms.uBalloonInvMat4;
    shader.uniforms.uBalloonSemiAxes = sharedUniforms.uBalloonSemiAxes;
    shader.uniforms.uIsoRadii = sharedUniforms.uIsoRadii;
    shader.uniforms.uCryoActive = sharedUniforms.uCryoActive;
    shader.uniforms.uFreezeProgress = sharedUniforms.uFreezeProgress;
    shader.uniforms.uWallBufferMm = sharedUniforms.uWallBufferMm;
    shader.uniforms.uHeatmapEnabled = sharedUniforms.uHeatmapEnabled;
    shader.uniforms.uSliceActive = sharedUniforms.uSliceActive;
    shader.uniforms.uSlicePlaneVec = sharedUniforms.uSlicePlaneVec;
    shader.uniforms.uSolidCutColor = { value: solidCutColor };
    shader.uniforms.uIsTargetNerve = { value: options.isTargetNerve ? 1.0 : 0.0 };
    shader.uniforms.uApplyHeatmap = { value: options.applyHeatmap ? 1.0 : 0.0 };
    shader.uniforms.uIsStomachWall = { value: options.isStomachWall ? 1.0 : 0.0 };
    shader.uniforms.uGhostLowerBowel = { value: options.ghostLowerBowel ? 1.0 : 0.0 };

    // Biological 3D procedural tissue uniforms
    shader.uniforms.uBioProfile = { value: bio ? bio.profile : 0.0 };
    shader.uniforms.uBioScale = { value: bio ? bio.featureScale : 0.12 };
    shader.uniforms.uBioBumpStrength = { value: bio ? bio.bumpStrength : 0.0 };
    shader.uniforms.uBioSssStrength = { value: bio ? bio.sssStrength : 0.0 };
    shader.uniforms.uBioVeinStrength = { value: bio ? bio.veinStrength : 0.0 };
    shader.uniforms.uBioCoordScale = { value: options.coordScale ?? 1.0 };
    shader.uniforms.uBioAccentColor = { value: bioAccentColor };
    shader.uniforms.uBioVeinColor = { value: bioVeinColor };
    shader.uniforms.uBioSssColor = { value: bioSssColor };

    // Vertex: pass world position + mm-scaled local tissue position
    shader.vertexShader =
      'varying vec3 vThermalWorldPos;\nvarying vec3 vBioLocalPos;\nuniform float uBioCoordScale;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `
        #include <worldpos_vertex>
        vThermalWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vBioLocalPos = transformed * uBioCoordScale;
        `,
      );

    // Fragment header: 3D procedural biological tissue + ellipsoid thermal distance
    const fragmentHeader = `
      varying vec3 vThermalWorldPos;
      varying vec3 vBioLocalPos;

      uniform mat4 uBalloonInvMat4;
      uniform vec3 uBalloonSemiAxes;
      uniform vec3 uIsoRadii;
      uniform float uCryoActive;
      uniform float uFreezeProgress;
      uniform float uWallBufferMm;
      uniform float uHeatmapEnabled;
      uniform float uSliceActive;
      uniform vec4 uSlicePlaneVec;
      uniform vec3 uSolidCutColor;
      uniform float uIsTargetNerve;
      uniform float uApplyHeatmap;
      uniform float uIsStomachWall;
      uniform float uGhostLowerBowel;

      uniform float uBioProfile;
      uniform float uBioScale;
      uniform float uBioBumpStrength;
      uniform float uBioSssStrength;
      uniform float uBioVeinStrength;
      uniform vec3 uBioAccentColor;
      uniform vec3 uBioVeinColor;
      uniform vec3 uBioSssColor;

      float bioHash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float bioNoise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(bioHash(i + vec3(0.0, 0.0, 0.0)), bioHash(i + vec3(1.0, 0.0, 0.0)), f.x),
            mix(bioHash(i + vec3(0.0, 1.0, 0.0)), bioHash(i + vec3(1.0, 1.0, 0.0)), f.x),
            f.y
          ),
          mix(
            mix(bioHash(i + vec3(0.0, 0.0, 1.0)), bioHash(i + vec3(1.0, 0.0, 1.0)), f.x),
            mix(bioHash(i + vec3(0.0, 1.0, 1.0)), bioHash(i + vec3(1.0, 1.0, 1.0)), f.x),
            f.y
          ),
          f.z
        );
      }

      float bioFbm3(vec3 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 3; i++) {
          v += a * bioNoise3(p);
          p = p * 2.07 + vec3(13.7, 29.3, 7.1);
          a *= 0.48;
        }
        return v;
      }

      float bioVein3(vec3 p) {
        vec3 warp = vec3(
          bioNoise3(p * 0.65),
          bioNoise3(p * 0.65 + vec3(7.3, 1.9, 4.1)),
          bioNoise3(p * 0.65 + vec3(2.1, 8.7, 5.4))
        );
        vec3 q = p + (warp - 0.5) * 1.45;
        float r1 = 1.0 - abs(bioNoise3(q) * 2.0 - 1.0);
        float r2 = 1.0 - abs(bioNoise3(q * 2.15 + vec3(4.2, 9.1, 3.3)) * 2.0 - 1.0);
        return clamp(pow(r1, 6.5) * 0.72 + pow(r2, 7.5) * 0.55, 0.0, 1.0);
      }

      void bioEvalTissue(
        vec3 posMm,
        float profile,
        float scale,
        out float outMottle,
        out float outVein,
        out float outHeight
      ) {
        vec3 p = posMm * scale;
        float nMacro = bioFbm3(p);
        float nMicro = bioNoise3(p * 3.1 + vec3(5.2, 1.7, 8.3));
        float vein = bioVein3(p * 0.85);

        if (profile < 1.5) {
          // Liver: hepatic parenchymal lobulation + fine Glisson capsule vessels
          float lobule = smoothstep(0.32, 0.72, nMacro);
          float microPore = 1.0 - abs(nMicro * 2.0 - 1.0);
          outMottle = lobule * 0.55 + nMicro * 0.25;
          outVein = vein;
          outHeight = nMacro * 0.45 + microPore * 0.22 - vein * 0.35;
        } else if (profile < 2.5) {
          // Spleen: trabecular mottling + sub-capsular vessels
          outMottle = smoothstep(0.28, 0.75, nMacro) * 0.65 + nMicro * 0.2;
          outVein = vein * 1.1;
          outHeight = nMacro * 0.5 + nMicro * 0.25 - vein * 0.32;
        } else if (profile < 3.5) {
          // Pancreas: distinct glandular acinar lobules
          float acini1 = 1.0 - abs(bioNoise3(p * 1.65) * 2.0 - 1.0);
          float acini2 = 1.0 - abs(bioNoise3(p * 3.1 + vec3(2.4, 6.1, 1.3)) * 2.0 - 1.0);
          float lobules = pow(acini1, 1.5) * 0.65 + pow(acini2, 1.6) * 0.35;
          outMottle = (1.0 - lobules) * 0.85;
          outVein = vein * 0.9;
          outHeight = lobules * 0.95 - (1.0 - lobules) * 0.25;
        } else if (profile < 4.5) {
          // Kidneys: smooth renal cortex + stellate venules
          outMottle = nMacro * 0.45 + nMicro * 0.15;
          outVein = vein * 0.85;
          outHeight = nMacro * 0.35 + nMicro * 0.15 - vein * 0.28;
        } else if (profile < 5.5) {
          // Gallbladder: reticular biliary sheen
          float net = bioVein3(p * 1.3);
          outMottle = nMacro * 0.5 + net * 0.3;
          outVein = vein * 0.7;
          outHeight = nMacro * 0.3 + net * 0.25;
        } else if (profile < 6.5) {
          // Stomach / Esophagus: longitudinal muscularis grain + gastroepiploic vessels
          float fibers = bioNoise3(vec3(p.x * 2.2, p.y * 0.85, p.z * 2.2));
          outMottle = nMacro * 0.45 + fibers * 0.32;
          outVein = vein * 1.15;
          outHeight = fibers * 0.42 + nMacro * 0.28 - vein * 0.3;
        } else if (profile < 7.5) {
          // Diaphragm: radial muscle striations
          vec3 radialP = vec3(
            length(posMm.xz - vec2(65.0, 85.0)) * 0.16,
            atan(posMm.z - 85.0, posMm.x - 65.0) * 14.0,
            posMm.y * 0.08
          );
          float striation = bioNoise3(radialP + vec3(nMacro * 1.8));
          outMottle = striation * 0.62 + nMacro * 0.25;
          outVein = vein * 0.85;
          outHeight = striation * 0.68 + nMacro * 0.22;
        } else if (profile < 8.5) {
          // Heart / Major vessels
          float myo = bioNoise3(vec3(p.x * 1.8, p.y * 1.1, p.z * 1.8));
          outMottle = nMacro * 0.42 + myo * 0.22;
          outVein = vein * 0.8;
          outHeight = myo * 0.35 + nMacro * 0.2;
        } else {
          // Nerves: fine longitudinal fascicles
          float fascicle = bioNoise3(vec3(p.x * 2.4, p.y * 0.4, p.z * 2.4));
          outMottle = fascicle * 0.38;
          outVein = 0.0;
          outHeight = fascicle * 0.35;
        }
      }

      vec3 bioPerturbNormal(vec3 surfPos, vec3 surfNorm, float h, float bumpScale, float faceDir) {
        vec3 dPosX = dFdx(surfPos);
        vec3 dPosY = dFdy(surfPos);
        float lenX = max(length(dPosX), 1e-4);
        float lenY = max(length(dPosY), 1e-4);
        vec3 vSigmaX = dPosX / lenX;
        vec3 vSigmaY = dPosY / lenY;
        float dHx = dFdx(h) / lenX;
        float dHy = dFdy(h) / lenY;

        vec3 r1 = cross(vSigmaY, surfNorm);
        vec3 r2 = cross(surfNorm, vSigmaX);
        float fDet = dot(vSigmaX, r1) * faceDir;
        if (abs(fDet) < 1e-6) return surfNorm;
        vec3 vGrad = sign(fDet) * (dHx * r1 + dHy * r2);
        return normalize(abs(fDet) * surfNorm - bumpScale * vGrad);
      }

      float blizzardEllipsoidDistMm(vec3 worldPos) {
        vec3 p = (uBalloonInvMat4 * vec4(worldPos, 1.0)).xyz;
        vec3 a = max(uBalloonSemiAxes, vec3(0.5));
        float normR = dot(p / a, p / a);
        if (normR <= 1.0) return 0.0;
        float lo = 0.0;
        float hi = max(length(p) * max(a.x, max(a.y, a.z)), 1.0);
        for (int i = 0; i < 12; i++) {
          float lam = 0.5 * (lo + hi);
          vec3 q = (a * a * p) / (lam + a * a);
          if (dot(q / a, q / a) > 1.0) lo = lam;
          else hi = lam;
        }
        float lam = 0.5 * (lo + hi);
        vec3 surfPt = (a * a * p) / (lam + a * a);
        return length(p - surfPt);
      }
    `;

    let frag = shader.fragmentShader;

    frag = frag.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      if (uIsStomachWall > 0.5 && uGhostLowerBowel > 0.5) {
        float bowelFade = smoothstep(34.0, 52.0, vThermalWorldPos.y);
        float esophTopFade = 1.0 - smoothstep(214.0, 244.0, vThermalWorldPos.y);
        float giRegionMask = bowelFade * esophTopFade;
        diffuseColor.a *= giRegionMask;
        if (diffuseColor.a < 0.012) discard;
      }
      float bioMottle = 0.0;
      float bioVein = 0.0;
      float bioHeight = 0.0;
      if (uBioProfile > 0.5) {
        bioEvalTissue(vBioLocalPos, uBioProfile, uBioScale, bioMottle, bioVein, bioHeight);
        diffuseColor.rgb = mix(diffuseColor.rgb, uBioAccentColor, clamp(bioMottle * 0.46, 0.0, 0.62));
        diffuseColor.rgb = mix(diffuseColor.rgb, uBioVeinColor, clamp(bioVein * uBioVeinStrength, 0.0, 0.65));
      }
      `,
    );

    frag = frag.replace(
      '#include <roughnessmap_fragment>',
      `
      #include <roughnessmap_fragment>
      if (uBioProfile > 0.5) {
        roughnessFactor = clamp(roughnessFactor + (bioMottle - 0.42) * 0.14 - bioVein * 0.07, 0.12, 0.90);
      }
      `,
    );

    frag = frag.replace(
      '#include <normal_fragment_maps>',
      `
      #include <normal_fragment_maps>
      if (uBioProfile > 0.5 && uBioBumpStrength > 0.001) {
        normal = bioPerturbNormal(-vViewPosition, normal, bioHeight, uBioBumpStrength, faceDirection);
      }
      `,
    );

    frag = frag.replace(
      '#include <clearcoat_normal_fragment_maps>',
      `
      #include <clearcoat_normal_fragment_maps>
      #ifdef USE_CLEARCOAT
      if (uBioProfile > 0.5 && uBioBumpStrength > 0.001) {
        clearcoatNormal = bioPerturbNormal(-vViewPosition, clearcoatNormal, bioHeight, uBioBumpStrength * 0.22, faceDirection);
      }
      #endif
      `,
    );

    frag = frag.replace(
      '#include <emissivemap_fragment>',
      `
      #include <emissivemap_fragment>

      // Subtle biological subsurface-like Fresnel wrap rim
      if (uBioProfile > 0.5 && uBioSssStrength > 0.001) {
        vec3 bioViewDir = normalize(vViewPosition);
        float bioRim = pow(1.0 - clamp(abs(dot(normal, bioViewDir)), 0.0, 1.0), 2.5);
        totalEmissiveRadiance += uBioSssColor * bioRim * uBioSssStrength;
      }

      // Solid cross-section back-face shading & crisp CT cut-edge rim when sliced
      if (uSliceActive > 0.5) {
        float planeDist = abs(dot(vThermalWorldPos, uSlicePlaneVec.xyz) + uSlicePlaneVec.w);
        if (!gl_FrontFacing) {
          diffuseColor.rgb = mix(diffuseColor.rgb, uSolidCutColor, 0.85);
          totalEmissiveRadiance += uSolidCutColor * 0.24;
        }
        float rimBand = 1.0 - smoothstep(0.0, 1.6, planeDist);
        totalEmissiveRadiance += vec3(0.22, 0.74, 0.97) * rimBand * 0.55;
      }

      // Timer-ramped expanding white crystalline frost spread across the gastric wall & cardia entrance
      if (uIsStomachWall > 0.5 && uCryoActive > 0.01) {
        float dWall = blizzardEllipsoidDistMm(vThermalWorldPos);
        float crystal = bioNoise3(vThermalWorldPos * 0.42) * 0.55 + bioNoise3(vThermalWorldPos * 1.18) * 0.45;
        float frostRadius = 3.5 + uCryoActive * 7.5 + max(uIsoRadii.z, 0.0) * 1.45 + uFreezeProgress * 6.5;
        float frostCore = (1.0 - smoothstep(0.0, max(3.6, frostRadius * 0.58), dWall)) * uCryoActive;
        float frostHalo = (1.0 - smoothstep(0.8, frostRadius + crystal * 4.2, dWall)) * uCryoActive;
        vec3 iceRim = vec3(0.74, 0.93, 1.0);
        vec3 iceWhite = vec3(0.97, 0.99, 1.0);
        vec3 frostCol = mix(iceRim, iceWhite, clamp(frostCore * 0.85 + crystal * 0.35, 0.0, 1.0));
        float frostBlend = clamp(frostHalo * 0.84 + frostCore * 0.60, 0.0, 0.96);
        diffuseColor.rgb = mix(diffuseColor.rgb, frostCol, frostBlend);
        diffuseColor.a = clamp(diffuseColor.a + frostHalo * 0.44, 0.0, 0.90);
        totalEmissiveRadiance += frostCol * (frostCore * 0.78 + frostHalo * 0.42);
      }

      // Localized per-pixel thermal surface footprint + spreading white freeze front
      if ((uHeatmapEnabled > 0.5 || uCryoActive > 0.01) && uApplyHeatmap > 0.5 && uIsStomachWall < 0.5) {
        float rawDist = blizzardEllipsoidDistMm(vThermalWorldPos);
        float dEff = uIsTargetNerve > 0.5 ? rawDist : max(0.0, rawDist + uWallBufferMm);

        if (uIsTargetNerve > 0.5) {
          // Therapeutic vagal frost/ablation footprint (bright ice-white frost inside -20 °C, frost-cyan to 0 °C)
          float ablateRadius = max(uIsoRadii.y + 1.5, 4.5);
          float coolRadius = max(uIsoRadii.z + 6.0, 11.5);
          float ablateMix = (1.0 - smoothstep(ablateRadius * 0.55, ablateRadius + 2.4, dEff)) * uCryoActive;
          float coolMix = (1.0 - smoothstep(ablateRadius * 0.8, coolRadius, dEff)) * uCryoActive * 0.68;
          vec3 cryoCyan = vec3(0.32, 0.88, 1.0);
          vec3 cryoWhite = vec3(0.96, 0.99, 1.0);
          vec3 nerveFrost = mix(cryoCyan, cryoWhite, clamp(ablateMix * 0.72 + uFreezeProgress * 0.25, 0.0, 1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, nerveFrost, clamp(ablateMix * 0.95 + coolMix * 0.52, 0.0, 0.97));
          totalEmissiveRadiance += nerveFrost * (ablateMix * 0.96 + coolMix * 0.36);
        } else {
          // Spreading ice-white freeze glaze inside 0 °C iceball + optional Heatmap collateral risk overlay
          float iceSpreadRadius = max(uIsoRadii.z + 2.2, 3.0) * uCryoActive;
          float crystal = bioNoise3(vThermalWorldPos * 0.48) * 0.5 + 0.5;
          float whiteFrost = (1.0 - smoothstep(max(0.8, iceSpreadRadius * 0.35), iceSpreadRadius + crystal * 3.0, dEff)) * uCryoActive;

          if (uHeatmapEnabled > 0.5) {
            float dangerRadius = max(uIsoRadii.z * uCryoActive, 3.2);
            float cautionRadius = max(dangerRadius + 8.5, 13.5);
            float dangerFactor = 1.0 - smoothstep(dangerRadius * 0.55, dangerRadius + 1.8, dEff);
            float cautionFactor = (1.0 - smoothstep(dangerRadius * 0.8, cautionRadius, dEff)) * (0.45 + 0.55 * uCryoActive);

            vec3 crimson = vec3(0.96, 0.22, 0.36);
            vec3 amber = vec3(0.96, 0.62, 0.05);
            vec3 heatColor = mix(amber, crimson, clamp(dangerFactor * 1.15, 0.0, 1.0));
            float heatStrength = clamp(max(dangerFactor * 0.92, cautionFactor * 0.65), 0.0, 0.92);

            diffuseColor.rgb = mix(diffuseColor.rgb, heatColor, heatStrength * 0.72);
            totalEmissiveRadiance += heatColor * (dangerFactor * 0.52 + cautionFactor * 0.20);
          }

          if (whiteFrost > 0.01) {
            vec3 frostIce = vec3(0.94, 0.98, 1.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, frostIce, whiteFrost * 0.76);
            totalEmissiveRadiance += frostIce * (whiteFrost * 0.46);
          }
        }
      }
      `,
    );

    shader.fragmentShader = fragmentHeader + frag;
  };

  mat.needsUpdate = true;
}
