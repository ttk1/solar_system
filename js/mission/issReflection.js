// ISS の映り込み。カメラ座標で見た明るい円盤を、鏡面反射の向きで引く。
// 円盤の向き・縁（中心からの角度の余弦）・輝度を渡すので、窓越しの反射にも使える。
// 粗い面では縁を広げ、斜めに見るほど反射が増す。裏側の暗い空からは光が来ない。
import * as THREE from '../../vendor/three/three.module.js';

export const discReflection = `
  vec3 issDiscReflection(vec3 axis, float edge, vec3 radiance, vec3 N, vec3 V, vec3 f0, float rough) {
    float mu = clamp(dot(N, V), 0.0, 1.0);
    float a = dot(reflect(-V, N), axis);
    float blur = 0.035 + 1.55 * rough * rough;
    float disc = smoothstep(edge - blur, edge + blur, a);
    float q = 1.0 - mu;
    vec3 fresnel = mix(f0, vec3(1.0), q * q * q * q * q);
    return radiance * fresnel * (disc * (1.0 - 0.8 * rough * rough));
  }
`;

// localScene の半球光は地球照 1 つ。Three がカメラ座標に変換した向きと、その時の色・強さを共用する。
// 高度約 400 km では地球の半径の見かけの角度は約 70°。円盤の輝度は正対する面の照度を
// π × sin²(70°) で割った値。縁の方では大気で少し白む。細かな雲の分布までは描かない。
// ガラスを斜めから見ると表面の反射が増す分だけ奥のセルが見えにくくなる。裏の粗い基板には適用しない。
// 直射は影の判定を通った分だけを使う。しわの傾きだけで裏に光点が出ないよう元の法線でも向きを確かめ、
// 細い管や箔で画素より小さい反射が白く飛ぶのを抑える。
const exterior = `
  #ifdef ISS_COVER_GLASS
    float issGrazing = 1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
    float issThrough = 1.0 - (1.0 - smoothstep(0.4, 0.64, material.roughness))
      * issGrazing * issGrazing * issGrazing * issGrazing * issGrazing;
    reflectedLight.directDiffuse *= issThrough;
    reflectedLight.indirectDiffuse *= issThrough;
  #endif
  #if NUM_HEMI_LIGHTS > 0
    vec3 issDown = hemisphereLights[0].direction;
    vec3 issSky = hemisphereLights[0].skyColor;
    float issLimb = 1.0 - smoothstep(0.32, 0.82, dot(reflect(-geometryViewDir, geometryNormal), issDown));
    vec3 issRadiance = 0.36 * issSky * mix(vec3(0.81, 0.94, 1.09), vec3(1.62, 1.37, 1.14), issLimb);
    reflectedLight.indirectSpecular += issFinish.x * issDiscReflection(
      issDown, 0.34, issRadiance, geometryNormal, geometryViewDir, material.specularColorBlended, material.roughness);
  #endif
  #if NUM_DIR_LIGHTS > 0
    float issLit = smoothstep(0.0, 0.085, dot(nonPerturbedNormal, directionalLights[0].direction));
    reflectedLight.directDiffuse *= issLit;
    vec3 issGlint = reflectedLight.directSpecular * (issLit * issFinish.y);
    float issPeak = max(issGlint.r, max(issGlint.g, issGlint.b));
    reflectedLight.directSpecular = issGlint / (1.0 + issPeak * issFinish.z);
  #endif
`;

/** 外装の標準材質に、地球の映り込みと直射の反射の強さ・上限（線形 HDR）を設定する。 */
export function outerReflection(material, earth, sun, peak, glass = false) {
  const finish = new THREE.Vector3(earth, sun, 1 / Math.max(peak, 0.001));
  if (glass) material.defines.ISS_COVER_GLASS = 1;
  material.onBeforeCompile = shader => {
    shader.uniforms.issFinish = { value: finish };
    shader.fragmentShader = 'uniform vec3 issFinish;\n' + discReflection + shader.fragmentShader.replace(
      '#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + exterior);
  };
  return material;
}
