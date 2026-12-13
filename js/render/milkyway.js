// 天の川（手続き生成）。画像は使わず、視線の向きを銀河座標に直して、シェーダーで模様を作る。
//
//   描画の向き → 黄道 J2000 → 赤道 J2000 → 銀河座標（銀経 l・銀緯 b）
//
// 向きは実際の空に合わせてある（銀河中心 = いて座の方向。はくちょう座・わし座・いて座・さそり座・南十字を通る）。
// 模様そのもの（雲の濃淡・暗黒帯の細部）は fbm による「それらしい」もので、実際の星雲の配置ではない。
// ただし大づかみな構造は実物に寄せてある: 銀河中心側が明るく太い（バルジ）、はくちょう座からいて座にかけての
// 暗黒帯（大きな裂け目）、大小マゼラン雲。肉眼で見た暗い空の印象に、色を少しだけ足す程度の控えめな明るさにする。

import * as THREE from '../../vendor/three/three.module.min.js';
import { SKY_RADIUS } from './coords.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL } from './engine.js';

// 赤道座標（J2000）→ 銀河座標の回転行列（行優先）。1 行目 = 銀河中心（赤経 266.40499°・赤緯 −28.93617°）、
// 3 行目 = 銀河北極（赤経 192.85948°・赤緯 +27.12825°）の向き
const EQ_TO_GAL = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762,
];
const EPS = 84381.448 * Math.PI / 648000;   // 黄道傾斜角（HORIZONS の黄道 J2000 と同じ定義）

function mul3(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}

/** 描画の座標の向き → 銀河座標の向き、の回転行列（行優先の長さ 9） */
export function sceneToGalacticMatrix() {
  const c = Math.cos(EPS), s = Math.sin(EPS);
  const sceneToEcl = [1, 0, 0, 0, 0, -1, 0, 1, 0];      // 描画 (x, y, z) → 黄道 (x, −z, y)
  const eclToEq = [1, 0, 0, 0, c, -s, 0, s, c];         // 黄道 → 赤道（x 軸まわりに +ε）
  return mul3(EQ_TO_GAL, mul3(eclToEq, sceneToEcl));
}

const VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${LOGDEPTH_VERT}
  }
`;

const FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform mat3 uToGal;
  uniform float uBright;
  varying vec3 vDir;

  // 小さな星雲状の光（マゼラン雲）。c は中心の向き（銀河座標の単位ベクトル）、w は半径 [rad]
  float blob(vec3 g, vec3 c, float w) {
    float d = acos(clamp(dot(g, c), -1.0, 1.0));
    return exp(-d * d / (w * w));
  }

  void main() {
    ${LOGDEPTH_FRAG}
    vec3 g = normalize(uToGal * normalize(vDir));
    float b = asin(clamp(g.z, -1.0, 1.0));              // 銀緯
    float l = atan(g.y, g.x);                           // 銀経（−π〜π。0 が銀河中心）

    // 大マゼラン雲（l=280.5°, b=−32.9°）と小マゼラン雲（l=302.8°, b=−44.3°）
    float lmc = blob(g, vec3(0.15275, -0.82566, -0.54303), 0.060);
    float smc = blob(g, vec3(0.38756, -0.60126, -0.69881), 0.034);
    float clouds = lmc * 0.55 + smc * 0.36;

    // 帯から遠い所は何も描かない（全画面の大半を占めるので、ここで早く抜ける）
    if (abs(b) > 0.70 && clouds < 0.002) discard;

    // 銀河中心側かどうか（1 = 中心、0 = 反対側）
    float cl = g.x / max(length(g.xy), 1e-4);
    float cf = pow(0.5 + 0.5 * cl, 3.0);

    // 帯の中心線を少し波打たせる（実際の天の川も銀緯 0° にぴったりは沿わない）
    float warp = (fbm(g * 2.6 + 4.1) - 0.5) * 0.07;
    float bw = b + warp;

    // 円盤: 銀緯方向に指数関数で薄れる。中心側ほど明るく太い
    float thick = mix(0.100, 0.170, cf);
    float disk = exp(-abs(bw) / thick) * (0.26 + 0.74 * cf);
    // バルジ: 銀河中心のふくらみ（銀経 ±14°・銀緯 ±8° ほど）
    float bulge = exp(-(l * l) / (0.25 * 0.25) - (bw * bw) / (0.135 * 0.135));

    // 星の雲の濃淡（大きな斑と、細かい粒）
    float n1 = fbm(g * 4.7 + 11.0);
    float n2 = fbm(g * 13.0 + 2.0);
    float n3 = fbm(g * 46.0);
    float mottle = 0.30 + 1.60 * n1 * (0.45 + 1.10 * n2);

    // 暗黒帯。はくちょう座（l≈80°）からいて座（l≈0°）を経てケンタウルス座（l≈−50°）にかけての
    // 「大きな裂け目」を強く、それ以外の中央面にも弱い筋を入れる。まっすぐな 1 本の線にならないよう、
    // 中心線・幅・濃さをノイズで揺らし、所々で途切れさせる
    float rift = smoothstep(-1.05, -0.45, l) * (1.0 - smoothstep(1.25, 1.75, l));
    float lane0 = 0.018 + 0.028 * sin(l * 2.0 + 0.4) + (fbm(g * 5.5 + 9.0) - 0.5) * 0.10;
    float laneW = mix(0.020, 0.052, rift) * (0.55 + 0.95 * fbm(g * 7.0 + 1.2));
    float lane = exp(-pow((bw - lane0) / laneW, 2.0));
    float dn = fbm(g * 8.5 + 3.3);
    float dust = lane * (0.05 + 0.95 * rift) * smoothstep(0.36, 0.66, dn + 0.20 * lane);
    // 中央面から離れた所の、糸状の暗い雲
    float fil = smoothstep(0.54, 0.76, fbm(g * 6.3 + 7.7)) * exp(-abs(bw) / 0.14) * (0.25 + 0.50 * cf);
    dust = clamp(dust * 0.95 + fil, 0.0, 0.86);

    float I = (disk * mottle + bulge * 1.25) * (1.0 - dust);
    I *= (0.82 + 0.36 * n3) * (0.86 + 0.28 * fbm(g * 120.0 + 5.0));   // 分解しきれない星の粒状感（望遠でものっぺりしないように）
    // 帯の縁はなだらかに 0 へ
    I *= 1.0 - smoothstep(0.50, 0.70, abs(b));

    // 色: 円盤は青白、中心側は古い星の暖色。塵を通った光は赤っぽくなる
    vec3 col = mix(vec3(0.70, 0.81, 1.00), vec3(1.00, 0.89, 0.72), clamp(bulge * 1.1 + cf * 0.35, 0.0, 1.0));
    col = mix(col, col * vec3(1.0, 0.91, 0.82), dust);

    vec3 outc = col * I * 0.150;
    outc += vec3(0.78, 0.86, 1.0) * clouds * (0.30 + 1.4 * n2 * (0.5 + n3)) * 0.070;
    gl_FragColor = vec4(outc * uBright, 1.0);
  }
`;

export class MilkyWay {
  constructor() {
    const m = sceneToGalacticMatrix();
    this.uniforms = {
      uToGal: { value: new THREE.Matrix3().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]) },
      uBright: { value: 1 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    /** 天球（裏面・加算合成）。呼ぶ側が scene に足す */
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS * 0.98, 48, 32), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;   // 恒星・星座線より先（奥）に描く
  }

  /** 全体の明るさ（1 が既定。星の明るさのつまみや、昼の空で絞るのに使う） */
  setBrightness(x) {
    this.uniforms.uBright.value = x;
    this.mesh.visible = x > 0.001;
  }
}
