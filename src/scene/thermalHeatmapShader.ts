import * as THREE from 'three';

export interface ThermalHeatmapUniforms {
  uBalloonInvMat4: { value: THREE.Matrix4 };
  uBalloonSemiAxes: { value: THREE.Vector3 };
  /** x = rNeg40C, y = rNeg20C, z = r0C (in mm outside balloon outer wall) */
  uIsoRadii: { value: THREE.Vector3 };
  uCryoActive: { value: number };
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
    uWallBufferMm: { value: 0 },
    uHeatmapEnabled: { value: 1 },
    uSliceActive: { value: 0 },
    uSlicePlaneVec: { value: new THREE.Vector4(0, -1, 0, 9999) },
  };
}

/**
 * Injects a localized per-pixel thermal proximity heatmap + solid CT cross-section
 * back-face & cut-rim shading directly into any MeshStandardMaterial or MeshPhysicalMaterial
 * via `onBeforeCompile`. Works identically on procedural organs and loaded GLB/STL/OBJ assets.
 */
export function attachThermalHeatmapToMaterial(
  material: THREE.Material,
  sharedUniforms: ThermalHeatmapUniforms,
  options: {
    isTargetNerve: boolean;
    applyHeatmap: boolean;
    solidCutHex: string;
  },
): void {
  const mat = material as THREE.MeshStandardMaterial;
  if (!mat || !('onBeforeCompile' in mat)) return;
  if (mat.userData.__blizzardThermalPatched) return;

  const solidCutColor = new THREE.Color(options.solidCutHex).multiplyScalar(0.72);
  const cacheKey = `blizzard_thermal_${options.applyHeatmap ? (options.isTargetNerve ? 'target' : 'offtarget') : 'cutonly'}`;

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
    shader.uniforms.uWallBufferMm = sharedUniforms.uWallBufferMm;
    shader.uniforms.uHeatmapEnabled = sharedUniforms.uHeatmapEnabled;
    shader.uniforms.uSliceActive = sharedUniforms.uSliceActive;
    shader.uniforms.uSlicePlaneVec = sharedUniforms.uSlicePlaneVec;
    shader.uniforms.uSolidCutColor = { value: solidCutColor };
    shader.uniforms.uIsTargetNerve = { value: options.isTargetNerve ? 1.0 : 0.0 };
    shader.uniforms.uApplyHeatmap = { value: options.applyHeatmap ? 1.0 : 0.0 };

    // Vertex: pass world position to fragment shader
    shader.vertexShader =
      'varying vec3 vThermalWorldPos;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `
        #include <worldpos_vertex>
        vThermalWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `,
      );

    // Fragment: analytical ellipsoid surface distance -> localized PBR thermal gradient + CT cut rim
    const fragmentHeader = `
      varying vec3 vThermalWorldPos;
      uniform mat4 uBalloonInvMat4;
      uniform vec3 uBalloonSemiAxes;
      uniform vec3 uIsoRadii;
      uniform float uCryoActive;
      uniform float uWallBufferMm;
      uniform float uHeatmapEnabled;
      uniform float uSliceActive;
      uniform vec4 uSlicePlaneVec;
      uniform vec3 uSolidCutColor;
      uniform float uIsTargetNerve;
      uniform float uApplyHeatmap;

      float blizzardEllipsoidDistMm(vec3 worldPos) {
        vec3 p = (uBalloonInvMat4 * vec4(worldPos, 1.0)).xyz;
        vec3 r = max(uBalloonSemiAxes, vec3(0.5));
        float k0 = length(p / r);
        if (k0 <= 1.0) return 0.0;
        float k1 = length(p / (r * r));
        return max(0.0, k0 * (k0 - 1.0) / max(k1, 0.0001));
      }
    `;

    shader.fragmentShader =
      fragmentHeader +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>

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

        // Localized per-pixel thermal surface footprint
        if (uHeatmapEnabled > 0.5 && uApplyHeatmap > 0.5) {
          float rawDist = blizzardEllipsoidDistMm(vThermalWorldPos);
          float dEff = uIsTargetNerve > 0.5 ? rawDist : max(0.0, rawDist + uWallBufferMm);

          if (uIsTargetNerve > 0.5) {
            // Therapeutic vagal ablation footprint (cryo-cyan inside -20 °C, soft ice-blue to 0 °C)
            float ablateRadius = max(uIsoRadii.y, 0.1);
            float coolRadius = max(uIsoRadii.z + 2.5, 4.0);
            float ablateMix = (1.0 - smoothstep(ablateRadius * 0.65, ablateRadius + 1.4, dEff)) * uCryoActive;
            float coolMix = (1.0 - smoothstep(ablateRadius, coolRadius, dEff)) * uCryoActive * 0.55;
            vec3 cryoCyan = vec3(0.18, 0.82, 1.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, cryoCyan, clamp(ablateMix * 0.85 + coolMix * 0.4, 0.0, 0.92));
            totalEmissiveRadiance += cryoCyan * (ablateMix * 0.88 + coolMix * 0.25);
          } else {
            // Off-target collateral risk footprint: Crimson inside 0 °C iceball / < 3.5 mm -> Amber caution -> native tissue
            float dangerRadius = max(uIsoRadii.z * uCryoActive, 3.2);
            float cautionRadius = max(dangerRadius + 8.5, 13.5);
            float dangerFactor = 1.0 - smoothstep(dangerRadius * 0.55, dangerRadius + 1.8, dEff);
            float cautionFactor = (1.0 - smoothstep(dangerRadius * 0.8, cautionRadius, dEff)) * (0.45 + 0.55 * uCryoActive);

            vec3 crimson = vec3(0.96, 0.22, 0.36);
            vec3 amber = vec3(0.96, 0.62, 0.05);
            vec3 heatColor = mix(amber, crimson, clamp(dangerFactor * 1.15, 0.0, 1.0));
            float heatStrength = clamp(max(dangerFactor * 0.92, cautionFactor * 0.65), 0.0, 0.92);

            diffuseColor.rgb = mix(diffuseColor.rgb, heatColor, heatStrength * 0.78);
            totalEmissiveRadiance += heatColor * (dangerFactor * 0.65 + cautionFactor * 0.22);
          }
        }
        `,
      );
  };

  mat.needsUpdate = true;
}
