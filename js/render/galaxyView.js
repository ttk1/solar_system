// 銀河スケールの表示: 天の川銀河の中を、太陽がどう動くか。
//
// 太陽の軌道は js/sim/galaxy.js が、観測値を初期値に、公表されている重力ポテンシャルの中で積分したもの。
// ここは、それを銀河の絵の上に描く。絵は「想像図」（外から撮った写真は無い）だが、形は観測に寄せてある:
//   - 渦状腕: Reid et al. (2019) の、メーザーの三角視差に当てはめた対数らせん。測定のある範囲は濃く、
//             当てはめを延ばした部分は淡く描く
//   - 棒: 半分の長さ 5 kpc、太陽と銀河中心を結ぶ線から 30°（Wegg, Gerhard & Portail 2015）
//   - 円盤: 尺度長 2.6 kpc、厚みの尺度 0.3 kpc（Bland-Hawthorn & Gerhard 2016）
// 腕の位置は「いまの姿」で固定して描く（腕の模様も回るが、その速さは確定していないので、時刻を動かしても回さない）。
//
// 単位は kpc。銀河の座標 (x, y, z)（js/sim/galaxy.js）→ 描画の座標 (x, z × 上下の誇張, −y)。
// 銀河北極（描画の +Y）から見下ろすと、太陽は時計回りに回る。
//
// 自分のシーンとカメラを持ち、setActive(true) の間だけ engine.scene / engine.camera を差し替えて描く
// （HDR・ブルームの経路はエンジンのものをそのまま使う）。

import * as THREE from '../../vendor/three/three.module.min.js';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL } from './engine.js';
import {
  sunOrbit, orbitProperties, galaxyFacts, ARMS, BAR, DISK, MARKERS, SOURCES, armRadius, azimuthToXY,
  LY_PER_KPC, SOLAR_SYSTEM_AGE_MYR, SUN_NOW,
  SCALE_STAGES, PLANET_ORBITS, KUIPER_BELT, VOYAGERS, HELIOPAUSE_AU, OORT_CLOUD, NEARBY_STARS, BRIGHT_STARS, LOCAL_BUBBLE,
  AU_PER_KPC, AU_PER_LY, LY_PER_PC, LIGHT_SEC_PER_AU, equatorialToGalactic, eclipticToGalactic, fmtLightTime, fmtLength,
} from '../sim/galaxy.js';

// 画面上で一定の大きさの点（近くの恒星・オールトの雲）
const FIXED_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  attribute float aPx;           // 点の大きさ [px]
  uniform float uPxRatio;
  varying vec3 vColor;
  void main() {
    vColor = color;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aPx * uPxRatio;
    ${LOGDEPTH_VERT}
  }
`;
const FIXED_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform float uAlpha;
  varying vec3 vColor;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 d = gl_PointCoord - 0.5;
    float a = exp(-dot(d, d) * 18.0) - 0.011;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vColor * a * uAlpha, 1.0);
  }
`;
/** 縮尺（画面の高さ [AU] の常用対数 L）が [a, b] で現れ、[c, d] で消える、台形の濃さ */
function band(L, [a, b, c, d]) {
  if (L <= a || L >= d) return 0;
  if (L < b) return (L - a) / (b - a);
  if (L > c) return (d - L) / (d - c);
  return 1;
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** スケールの旅で、太陽を見る向き（太陽 → カメラ。描画の座標）: 銀河中心が画面の上、銀河面から 55° 上 */
const SCALE_DIR = [-Math.cos(55 * Math.PI / 180), Math.sin(55 * Math.PI / 180), 0];
/** 縮尺 L（画面の短い辺 [AU] の常用対数）の範囲 */
const L_MIN = 0.3, L_MAX = 10.35;
/** 海王星の軌道の直径 [AU] */
const NEPTUNE_DIAMETER = 2 * PLANET_ORBITS[7].au;
/** 大きな数の日本語の表記（有効 2 桁。「21 万」「3.4 億」） */
function fmtBig(x) {
  const r = v => Number(v.toPrecision(2));
  if (x >= 1e12) return `${r(x / 1e12).toLocaleString('ja-JP')} 兆`;
  if (x >= 1e8) return `${r(x / 1e8).toLocaleString('ja-JP')} 億`;
  if (x >= 1e4) return `${r(x / 1e4).toLocaleString('ja-JP')} 万`;
  return r(x).toLocaleString('ja-JP');
}
/** 画面に出す物差し: raw [AU] 以下で、いちばん大きい切りのよい長さ（1・2・5 × 10ⁿ の AU か光年） */
function niceLength(rawAU) {
  const pick = x => { const e = Math.pow(10, Math.floor(Math.log10(x))), m = x / e; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * e; };
  if (rawAU >= AU_PER_LY) {
    const ly = pick(rawAU / AU_PER_LY);
    return { au: ly * AU_PER_LY, text: ly >= 1e4 ? `${ly / 1e4} 万光年` : `${ly.toLocaleString('ja-JP')} 光年` };
  }
  const au = pick(rawAU);
  return { au, text: au >= 1e4 ? `${au / 1e4} 万 AU` : `${Number(au.toPrecision(1)).toLocaleString('ja-JP')} AU` };
}

const DEG = Math.PI / 180;
/** 測定のある範囲の外へ腕を延ばす時のピッチ角 [度]（Reid et al. 2019: 主な腕の平均は 10°）。延ばした部分は淡く描く */
const EXT_TAN = Math.tan(10 * DEG);
/** 軌道を計算する範囲 [百万年]（現在 = 0）と、点の間隔 */
const RANGE = { min: -500, max: 500 };
const ORBIT_STEP = 0.5;

// 決まった乱数（毎回同じ絵になるように）
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

/**
 * 腕ごとの、描く範囲。測定の範囲 [beta0, beta1] の外は、端の半径から平均のピッチ角（10°）のらせんで延ばす:
 * 外へ（β の小さい側）は半径 15.5 kpc まで、内へ（β の大きい側）は棒の端のあたり（3.4 kpc）まで。
 * 局所腕（オリオン腕）は主な腕の間の短い枝なので、ほとんど延ばさない。
 * こうして延ばすと、じょうぎ腕は外縁腕へつながる（同論文の「Norma–Outer」と合う）。
 */
function armExtent(arm) {
  const limit = arm.id === 'local' ? 18 : 330;
  const rLo = armRadius(arm, arm.beta[0]), rHi = armRadius(arm, arm.beta[1]);
  const dLo = Math.max(0, Math.min(limit, Math.log(15.5 / rLo) / EXT_TAN / DEG));
  const dHi = Math.max(0, Math.min(limit, Math.log(rHi / 3.4) / EXT_TAN / DEG));
  return { lo: arm.beta[0] - dLo, hi: arm.beta[1] + dHi, rLo, rHi };
}
/** 延ばした部分も含めた、腕の半径 [kpc] */
function armR(arm, ext, beta) {
  if (beta < arm.beta[0]) return ext.rLo * Math.exp((arm.beta[0] - beta) * DEG * EXT_TAN);
  if (beta > arm.beta[1]) return ext.rHi * Math.exp(-(beta - arm.beta[1]) * DEG * EXT_TAN);
  return armRadius(arm, beta);
}
/** 腕の上の方位角 beta での濃さ（測定の範囲は 1、延ばした部分は 0.5 から端へ向かって 0） */
function armWeight(arm, ext, beta) {
  if (beta < arm.beta[0]) return 0.5 * (beta - ext.lo) / Math.max(1, arm.beta[0] - ext.lo);
  if (beta > arm.beta[1]) return 0.5 * (ext.hi - beta) / Math.max(1, ext.hi - arm.beta[1]);
  return 1;
}

// 腕の形（Reid et al. 2019 の対数らせん。延ばした部分を含む）と、腕の内側の縁の塵の筋。
// 板の光（GLOW_FRAG）と粒（POINT_VERT）が、同じ式を使う（筋の場所で、板の光も粒も暗くなるように）。
// 使う側で、先に NOISE_GLSL（fbm）を入れておく
const SPIRAL_GLSL = /* glsl */`
  #define N_ARMS ${ARMS.length}
  uniform vec4 uArm[N_ARMS];     // (折れ目の方位 [rad], 折れ目の半径, tan(ピッチ・内), tan(ピッチ・外))
  uniform vec4 uArmExt[N_ARMS];  // (描く範囲の下端, 上端, 測定の下端, 上端) [rad]
  uniform vec2 uArmEdge[N_ARMS]; // 測定の範囲の下端・上端での半径 [kpc]
  uniform float uArmW[N_ARMS];   // 幅 [kpc]
  uniform float uExtTan;         // 延ばした部分のピッチ角の tan
  // 銀河の座標 g (x, y) [kpc] での、腕の光の強さ（x）と、塵の筋の強さ（y）。むらを掛ける前の値。
  // 塵の筋は、腕の中心線から内側（銀河中心の側）へ幅の約半分ずらした細い帯（渦巻銀河の写真で、筋が腕の内側の縁に
  // 沿って見えるのに寄せた、見た目の表現。天の川銀河の塵の分布の測定に合わせたものではない）
  vec2 spiralArms(vec2 g) {
    float R = length(g);
    // 原点では方位が決まらない（atan(0, 0) は実機の GPU で NaN になりうる）ので、少しずらす
    vec2 q = R > 1e-5 ? g : vec2(-1e-5, 0.0);
    float beta = atan(q.y, -q.x);
    float arms = 0.0, lane = 0.0;
    for (int i = 0; i < N_ARMS; i++) {
      for (int k = -2; k <= 2; k++) {
        float b = beta + 6.2831853 * float(k);
        if (b < uArmExt[i].x || b > uArmExt[i].y) continue;
        float Ra, wt;
        if (b < uArmExt[i].z) {
          // 測定の範囲の端では、濃さをなめらかにつなぐ（段があると、寄った時に、銀河中心から伸びるまっすぐな境目に見える）
          Ra = uArmEdge[i].x * exp((uArmExt[i].z - b) * uExtTan);
          float u = (b - uArmExt[i].x) / max(uArmExt[i].z - uArmExt[i].x, 0.02);
          wt = 0.5 * u + (1.0 - 0.5 * u) * (1.0 - smoothstep(0.0, 0.2, uArmExt[i].z - b)) * u;
        } else if (b > uArmExt[i].w) {
          Ra = uArmEdge[i].y * exp(-(b - uArmExt[i].w) * uExtTan);
          float u = (uArmExt[i].y - b) / max(uArmExt[i].y - uArmExt[i].w, 0.02);
          wt = 0.5 * u + (1.0 - 0.5 * u) * (1.0 - smoothstep(0.0, 0.2, b - uArmExt[i].w)) * u;
        } else {
          float tn = b <= uArm[i].x ? uArm[i].z : uArm[i].w;
          Ra = uArm[i].y * exp(-(b - uArm[i].x) * tn);
          wt = 1.0;
        }
        // 光の太さは、表 2 の幅に比例させる（係数は絵のため。太くすると、太陽のそばの縮尺で腕どうしが重なって、
        // 腕の間の暗い所が無くなる）
        float w = uArmW[i] * 1.4 + 0.1;
        float d = (R - Ra) / w;
        arms += exp(-d * d) * wt;
        float dl = (d + 0.6) / 0.3;
        lane += exp(-dl * dl) * wt;
      }
    }
    return vec2(arms, lane);
  }
  // 塵の筋の濃さ（0〜1）。長いかたまりで途切れさせ（細かく途切れさせると、輪に沿った破線に見える。中心の側の
  // 短い腕では特に目立つので、途切れの大きさは 0.6 kpc ほどにする）、中心の膨らみの近くでは弱める
  float dustLane(vec2 g, float lane) {
    return clamp(lane, 0.0, 1.0) * smoothstep(0.34, 0.6, fbm(vec3(g * 1.6, 3.1))) * smoothstep(2.5, 5.0, length(g));
  }
`;

const POINT_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  ${NOISE_GLSL}
  ${SPIRAL_GLSL}
  attribute float aSize;         // 粒の大きさ [kpc]
  uniform float uPxPerRad;       // 画面の高さ [px] / 画角 [rad]
  uniform float uVScale;         // 上下の誇張
  varying vec3 vColor;
  void main() {
    vColor = color;
    // 板の光と同じ式で、腕と塵の筋の場所を求める（粒は描画の座標 (x, z, −y) で持っている）
    vec2 g = vec2(position.x, -position.z);
    float R = length(g);
    vec2 sp = spiralArms(g);
    // 塵の筋の上の星は暗くする（筋の後ろの星が隠れる）。塵の層は星の層より薄いので、銀河面の近くの粒だけ
    float h = position.y;          // 銀河面からの高さ [kpc]（誇張の前）
    vColor *= 1.0 - 0.8 * dustLane(g, sp.y) * exp(-h * h / 0.03);
    // 腕の間の粒は控えめに、腕の上は少し明るく（腕の濃淡を、粒でもなぞる）。中心の膨らみの中は変えない
    vColor *= mix(1.0, 0.5 + 0.65 * clamp(sp.x, 0.0, 1.0), smoothstep(3.0, 5.0, R));
    vec4 mv = modelViewMatrix * vec4(position.x, position.y * uVScale, position.z, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = aSize / max(-mv.z, 0.05) * uPxPerRad;
    // 小さくなりすぎた粒は、大きさを保つ代わりに暗くする（遠くから見ても総光量が変わらないように）
    float k = clamp(px / 1.6, 0.05, 1.0);
    vColor *= k * k;
    // 寄っても、粒は大きな玉にしない（細かい点のまま、暗くする）。数万光年の縮尺で、ぼやけた玉が画面を埋めて、
    // 腕の濃淡が読めなくなっていた。腕の形は、下の「円盤の淡い光」が受け持つ
    vColor /= pow(max(px / 4.0, 1.0), 0.45);
    gl_PointSize = clamp(px, 1.6, 4.5);
    // 上下を誇張している間は、中心の膨らみ（バルジ・棒）を描かない（縦に伸びた柱に見えてしまうため）
    // 同じく誇張している間は、銀河面から離れた粒（主に厚い円盤の星）と、円盤の外縁の粒を淡くする。20 倍にすると、
    // 厚い円盤（厚みの尺度 0.9 kpc）が画面の上下いっぱいの霧になり、軌道の波が埋もれるため。
    // 薄い円盤（0.3 kpc）の粒は、厚みの尺度の高さで 3 割ほど残す（太陽の波（高さ 0.1 kpc ほど）は、ほぼ減らない所に
    // あるので、円盤の厚みの内側に収まっている関係は見える）
    vColor *= mix(1.0, exp(-h * h / 0.08) * (1.0 - 0.8 * smoothstep(10.0, 14.5, R)), step(2.5, uVScale));
    ${LOGDEPTH_VERT}
  }
`;
const POINT_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform float uGain; uniform float uFade;
  varying vec3 vColor;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 d = gl_PointCoord - 0.5;
    float a = exp(-dot(d, d) * 16.0) - 0.018;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vColor * a * uGain * uFade, 1.0);
  }
`;

// 円盤の淡い光（銀河面に置いた板に、指数関数の円盤・棒・腕の明るさを式で描く）
const GLOW_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  varying vec2 vG;               // 銀河の座標 (x, y) [kpc]
  void main() {
    vG = position.xy;            // 板は XY 平面の円を寝かせたもの。寝かせる前の (x, y) が、そのまま銀河の (x, y)
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${LOGDEPTH_VERT}
  }
`;
const GLOW_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  ${SPIRAL_GLSL}
  uniform float uBarAngle; uniform float uGain; uniform float uTilt; uniform float uFade;
  varying vec2 vG;
  void main() {
    ${LOGDEPTH_FRAG}
    float R = length(vG);
    vec2 sp = spiralArms(vG);
    float armIn = clamp(sp.x, 0.0, 1.0);          // 腕の中か（むらを掛ける前）
    // むら（数百〜数千光年の大きさ）: 腕の光を、かたまりの連なりにする（幅を広げて、明暗をはっきりさせる）
    // 大きなむらだけだと、数万光年の縮尺で、にじんだ雲の形に見える。細かいむら（約 150 光年）を重ねて、
    // 星の雲のざらつきにする。塵の筋にも細かいむらを掛け、縁をほぐす
    float fine = fbm(vec3(vG * 6.5, 4.4));
    float clump = 0.7 * fbm(vec3(vG * 1.6, 0.0)) + 0.3 * fine;
    float arms = sp.x * clamp(0.35 + 1.3 * clump, 0.2, 1.8);
    float lane = dustLane(vG, sp.y) * (0.55 + 0.9 * fine);
    // 若い星の集まり（腕の上の、青白い小さなかたまり）
    float knots = smoothstep(0.6, 0.82, fbm(vec3(vG * 3.3, 7.7))) * clamp(arms, 0.0, 1.0);
    // 星を生む領域（HII）の赤い光: 腕の中心の上に、青白いかたまりより小さく、まばらに。塵の筋の上には出さない
    // （渦巻銀河の写真の一般的な見え方に寄せた、見た目の表現。位置は実際の HII 領域と対応しない）
    float hii = smoothstep(0.64, 0.84, fbm(vec3(vG * 5.2, 2.3))) * smoothstep(0.35, 0.85, armIn) * (1.0 - clamp(lane, 0.0, 1.0));
    float disc = exp(-R / ${DISK.scaleLength.toFixed(2)});
    // 棒とバルジ（棒の向きに引き伸ばした楕円）
    float ca = cos(uBarAngle), sa = sin(uBarAngle);
    vec2 p = vec2(-vG.x * ca + vG.y * sa, vG.x * sa + vG.y * ca);   // 棒に沿った向き・直交する向き
    float bar = exp(-sqrt(p.x * p.x / (2.3 * 2.3) + p.y * p.y / (0.75 * 0.75)));
    float bulge = exp(-R / 0.55);
    // 色: 渦巻銀河の写真の一般的な見え方に寄せる（見た目の表現）。古い星の多い中心の側は黄み、外側ほど白に近く、
    // 若い星の多い腕は青白い。腕の間は、古い星の淡い光だけにして暗くする
    vec3 oldCol = mix(vec3(1.0, 0.8, 0.54), vec3(0.88, 0.87, 0.86), smoothstep(2.5, 9.0, R));
    vec3 col = vec3(1.0, 0.84, 0.6) * (bar * 0.4 + bulge * 0.55)
             + oldCol * disc * (0.11 + 0.2 * armIn)
             + vec3(0.38, 0.58, 1.0) * arms * (0.06 + disc * 0.75)
             + vec3(0.74, 0.86, 1.0) * knots * (0.07 + disc * 0.45)
             + vec3(1.0, 0.42, 0.56) * hii * (0.13 + disc * 0.6);
    // 塵の筋: 光を減らす（加算で重ねる板なので、暗くすることで表す）。青い光ほど強く減らして、筋を赤茶に透かす
    col *= exp(-1.3 * lane * vec3(0.55, 0.85, 1.25));
    float edge = 1.0 - smoothstep(15.0, 19.5, R);
    // 真横に近い角度から見ると板が線になって不自然なので、傾きに応じて消す（厚みは粒が受け持つ）
    gl_FragColor = vec4(col * uGain * edge * uTilt * uFade, 1.0);
  }
`;

export class GalaxyView {
  /** @param {import('./engine.js').Engine} engine */
  constructor(engine) {
    this.engine = engine;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, engine.width / Math.max(1, engine.height), 0.02, 600);
    this.controls = new OrbitControls(this.camera, engine.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1.2e-8;      // 約 2.5 AU（スケールの旅で、地球の軌道まで寄れるように）
    this.controls.maxDistance = 240;
    this.controls.zoomSpeed = 1.6;
    this.controls.enabled = false;
    // 利用者が自分で寄り引きを始めたら、段階への自動の寄り引きはやめる
    this.controls.addEventListener('start', () => { this._zoom = null; });
    this.active = false;

    /** 時刻（現在 = 0、単位は百万年）と再生 */
    this.tMyr = 0;
    this.playing = false;
    this.myrPerSecond = 20;
    this.range = { ...RANGE };

    this.verticalScale = 1;
    this.view = 'top';
    this._fly = null;
    this._zoom = null;        // スケールの旅の、寄り引きの演出: { from, to, t, dur }（カメラの距離の自然対数）
    this._logField = 9.7;     // いまの縮尺: 太陽の位置での、画面の短い辺の長さ [AU] の常用対数
    this._pxRatio = { value: 1 };
    this._sunPrev = new THREE.Vector3();
    /** スケールの旅の段階（太陽系 → 銀河）: { id, label, field, sizeText, note, source: { text, url } }。field は、画面の短い辺に収める長さ [AU] */
    this.stages = SCALE_STAGES.map(s => ({ ...s, source: SOURCES[s.source] }));

    // 軌道（計算は起動時に 1 回。±5 億年ぶんで数ミリ秒）
    this.orbit = sunOrbit({ fromMyr: RANGE.min, toMyr: RANGE.max, stepMyr: ORBIT_STEP });
    this.props = orbitProperties();
    /** 事実と出典の一覧（画面にそのまま並べられる） */
    this.facts = galaxyFacts(this.props);
    /** 軌道の上の目印 */
    this.markers = MARKERS.map(m => ({ ...m, source: SOURCES[m.source] }));
    /** 絵についての注記（画面のどこかに小さく出す） */
    this.notes = [
      '銀河の絵は想像図（天の川銀河を外から撮った写真は無い）。腕の形は Reid et al. (2019) の測定、棒は Wegg, Gerhard & Portail (2015)、円盤は Bland-Hawthorn & Gerhard (2016) による。',
      '濃い腕は測定のある範囲、淡い部分は当てはめた式を延ばしたもの。腕の位置は「いまの姿」で、時刻を動かしても回していない（腕の模様が回る速さは確定していない）。',
      '太陽の軌道は、軸対称で時間変化しない重力のモデル（Irrgang et al. 2013）での計算。腕・棒・分子雲との遭遇は入っていない。観測値の誤差だけでも、6600 万年前の位置は 約 0.2 kpc、2.5 億年前は 約 0.6 kpc ばらつく。',
      'スケールの旅: 距離と向きは実際の値（惑星は平均の距離の円で、実際は少しつぶれた楕円）。太陽・恒星・探査機の印の大きさは実寸ではない。オールトの雲の粒と、ヘリオポーズ・局所泡の丸い形は模式図（オールトの雲は直接の観測が無く、広がりは推定。ヘリオポーズと局所泡は、実際は球ではない）。恒星・探査機・ヘリオポーズ・局所泡は現在の姿なので、時刻を動かしている間は消える。',
    ];

    this._build();
    this._buildLocal();
    this.setTime(0);
    this.setView('top', true);
  }

  // -------------------------------------------------------------------------
  // 絵を作る
  // -------------------------------------------------------------------------
  _build() {
    const r = rng(20261213);
    const pos = [], col = [], size = [];
    const push = (x, y, z, c, s, b) => { pos.push(x, z, -y); col.push(c[0] * b, c[1] * b, c[2] * b); size.push(s); };
    const sech2 = h => { const u = Math.min(0.999, Math.max(0.001, r())); return h * 0.5 * Math.log(u / (1 - u)); };
    // 星を生む領域（HII）の赤は控えめに（数を絞り、彩度を落とす。赤い粒が目立つと、絵がざらついて見える）
    const OLD = [1.0, 0.88, 0.7], BULGE = [1.0, 0.8, 0.52], YOUNG = [0.62, 0.78, 1.0], HII = [1.0, 0.58, 0.62];

    // 円盤の星（指数関数の面密度。薄い円盤が主で、厚い円盤が少し）
    for (let i = 0; i < 46000; i++) {
      const R = -DISK.scaleLength * Math.log((1 - r()) * (1 - r()));
      if (R > 17 || R < 0.3) continue;
      const th = r() * 2 * Math.PI, thick = r() < 0.12;
      push(R * Math.cos(th), R * Math.sin(th), sech2(thick ? DISK.thickScaleHeight : DISK.thinScaleHeight), OLD, 0.1 + 0.1 * r(), 0.05 + 0.08 * r());
    }
    // 棒とバルジ
    const ca = Math.cos(BAR.angleDeg * DEG), sa = Math.sin(BAR.angleDeg * DEG);
    for (let i = 0; i < 20000; i++) {
      let u, v, w;
      if (r() < 0.55) { u = gauss(r) * 1.9; v = gauss(r) * 0.55; w = gauss(r) * 0.38; if (Math.abs(u) > BAR.halfLength) continue; }
      else { u = gauss(r) * 0.75; v = gauss(r) * 0.6; w = gauss(r) * 0.5; }
      // 棒の手前の端は、太陽の側（−x）で、銀経の正の側（+y）
      push(-u * ca - v * sa, u * sa - v * ca, w, BULGE, 0.1 + 0.12 * r(), 0.07 + 0.1 * r());
    }
    // 腕（若い星と、星を生む領域の赤い光）
    this._armExt = ARMS.map(armExtent);
    ARMS.forEach((arm, k) => {
      const ext = this._armExt[k], span = ext.hi - ext.lo;
      const count = Math.round(span * (arm.id === 'local' ? 55 : 80));
      for (let i = 0; i < count; i++) {
        const b = ext.lo + r() * span, wt = armWeight(arm, ext, b);
        if (r() > wt) continue;
        const R = armR(arm, ext, b) + gauss(r) * (arm.width * 1.5 + 0.1);
        const [x, y] = azimuthToXY(b + gauss(r) * 0.6, R);
        const hii = r() < 0.04;
        push(x, y, gauss(r) * 0.09, hii ? HII : YOUNG, hii ? 0.12 + 0.08 * r() : 0.07 + 0.09 * r(), hii ? 0.2 + 0.16 * r() : 0.12 + 0.22 * r());
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    // 腕の形の uniform（板の光と粒で、同じものを共有する）
    this._armUniforms = {
      uArm: { value: ARMS.map(a => new THREE.Vector4(a.betaKink * DEG, a.rKink, Math.tan(a.psiLo * DEG), Math.tan(a.psiHi * DEG))) },
      uArmExt: { value: ARMS.map((a, k) => new THREE.Vector4(this._armExt[k].lo * DEG, this._armExt[k].hi * DEG, a.beta[0] * DEG, a.beta[1] * DEG)) },
      uArmEdge: { value: ARMS.map((a, k) => new THREE.Vector2(this._armExt[k].rLo, this._armExt[k].rHi)) },
      uArmW: { value: ARMS.map(a => a.width) },
      uExtTan: { value: EXT_TAN },
    };
    this._pointUniforms = { ...this._armUniforms, uPxPerRad: { value: 1000 }, uVScale: { value: 1 }, uGain: { value: 0.55 }, uFade: { value: 1 } };
    const stars = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this._pointUniforms, vertexShader: POINT_VERT, fragmentShader: POINT_FRAG,
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    stars.frustumCulled = false;
    this.scene.add(stars);

    // 円盤の淡い光
    this._glowUniforms = {
      ...this._armUniforms,
      uBarAngle: { value: BAR.angleDeg * DEG }, uGain: { value: 0.5 }, uTilt: { value: 1 }, uFade: { value: 1 },
    };
    const glow = new THREE.Mesh(new THREE.CircleGeometry(20, 96), new THREE.ShaderMaterial({
      uniforms: this._glowUniforms, vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    glow.rotation.x = -Math.PI / 2;
    glow.renderOrder = -1;
    this.scene.add(glow);

    // 距離の輪（銀河中心から 1 万光年ごと）
    this._labels = [];
    const ringMat = new THREE.LineBasicMaterial({ color: 0x8fa3c8, transparent: true, opacity: 0.16, depthWrite: false });
    for (let k = 1; k <= 5; k++) {
      const R = k * 1e4 / LY_PER_KPC, pts = [];
      for (let i = 0; i <= 180; i++) { const a = i / 180 * 2 * Math.PI; pts.push(new THREE.Vector3(R * Math.cos(a), 0, R * Math.sin(a))); }
      this.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat));
      const l = this._addLabel(`${k} 万光年`, [R * Math.cos(-50 * DEG), R * Math.sin(-50 * DEG), 0], '#7f93b8', 12, 0.75);
      l.userData.kind = 'map';
      l.userData.prio = 7;
    }
    // 名前。腕の名前は、測定のある範囲の上に置く。置き場所の候補を腕に沿って幾つか持ち、
    // 画面でほかの文字と重ならない所を、視点ごとに選ぶ（_declutter）
    this._addLabel('銀河中心（いて座 A*）', [0, 0, 0], '#ffe2b0', 14, 1, -18).userData.kind = 'far';
    // 「棒」だけでは何のことか伝わらないので、言い切った名前にする（中心を貫く、星が細長く集まった部分）。候補は棒の両端
    const barEnds = [BAR.angleDeg, BAR.angleDeg + 180].map(a => azimuthToXY(a, 3.4).concat(0));
    const bar = this._addLabel('中心の棒状構造（バー）', barEnds[0], '#e8c890', 13, 0.9);
    Object.assign(bar.userData, { kind: 'map', prio: 6, cands: barEnds, ci: 0 });
    const labelBeta = { norma: 10, sctcen: 72, sgrcar: 48, local: 34, perseus: 100, outer: 62 };
    for (const arm of ARMS) {
      const [b0, b1] = arm.beta, first = labelBeta[arm.id];
      // 候補は、範囲の両端を少し避けて 10 か所。最初に選んだ方位に近い順に試す
      const betas = [first, ...Array.from({ length: 10 }, (_, i) => b0 + (b1 - b0) * (0.06 + 0.09 * i))
        .sort((p, q) => Math.abs(p - first) - Math.abs(q - first))];
      const cands = betas.map(b => azimuthToXY(b, armRadius(arm, b)).concat(0));
      const l = this._addLabel(arm.name, cands[0], '#a9c4ee', 13, 0.9);
      // 太陽のいる腕を先に残す
      Object.assign(l.userData, { kind: 'map', prio: arm.id === 'local' ? 4 : 5, cands, ci: 0 });
    }

    // 太陽の軌道（通ってきた側は明るく、これからの側は淡く。色は setTime で塗る）
    const n = this.orbit.n;
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    og.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this._orbitLine = new THREE.Line(og, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this._orbitLine.frustumCulled = false;
    this._orbitLine.renderOrder = 3;
    this.scene.add(this._orbitLine);
    // 軌道から銀河面へ下ろした「幕」。上下の波が、銀河面のどちら側にどれだけ出ているかを見せる
    // （真上から見ると線に重なって見えない。斜め・横から見ると、北側は暖色、南側は寒色の帯になる）
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    cg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    const idx = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    cg.setIndex(idx);
    this._curtain = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    this._curtain.frustumCulled = false;
    this._curtain.renderOrder = 2;
    this.scene.add(this._curtain);

    // 太陽（いまの時刻の位置）と、現在（t = 0）の位置の印
    const dot = (color, px) => this._addDot(color, px);
    this._sunDot = dot('rgba(255,214,120,0.95)', 30);
    this._nowDot = dot('rgba(150,200,255,0.7)', 14);
    this._sunLabel = this._addLabel('太陽系', [0, 0, 0], '#ffe9b8', 15, 1, 16);
    this._sunLabelNear = this._addLabel('太陽', [0, 0, 0], '#ffe9b8', 15, 1, 16);     // 太陽系の中まで寄った時の名前
    this._nowLabel = this._addLabel('現在の位置', [-SUN_NOW.R0, 0, SUN_NOW.z0], '#a8c8f0', 12, 0.9, -14);
    this._nowDot.userData.g = [-SUN_NOW.R0, 0, SUN_NOW.z0];
    // 進む向きの矢印
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3), 3));
    this._arrow = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false }));
    this._arrow.frustumCulled = false;
    this._arrow.renderOrder = 5;
    this.scene.add(this._arrow);
    // 目印
    this._markerObjs = this.markers.map((m, k) => {
      const p = this._stateAt(m.tMyr);
      const d = dot('rgba(255,150,130,0.8)', 12);
      d.userData.g = [p[0], p[1], p[2]];
      d.userData.kind = 'marker';
      // 文字は、印の上と下に交互に置く（軌道の上で近くに並ぶことがあるので）
      const l = this._addLabel(m.label, [p[0], p[1], p[2]], '#f0b8a8', 12, 0.9, k === 0 ? -15 : 15);
      l.userData.kind = 'marker';
      l.userData.tMyr = m.tMyr;
      return { d, l };
    });
    this._applyVerticalScale();
  }

  // -------------------------------------------------------------------------
  // スケールの旅: 太陽のまわりのもの（惑星の軌道 → 太陽圏 → オールトの雲 → 近くの恒星 → 局所泡）
  // -------------------------------------------------------------------------
  // 入れ物（this._local）を毎フレーム太陽の位置へ動かし、中は AU か光年の座標で持つ（kpc のままでは桁が足りない）。
  // それぞれ、縮尺 L（画面の短い辺 [AU] の常用対数）の決まった範囲でだけ出す。
  _buildLocal() {
    const root = this._local = new THREE.Group();
    const au = new THREE.Group(), ly = new THREE.Group();
    au.scale.setScalar(1 / AU_PER_KPC);
    ly.scale.setScalar(1 / LY_PER_KPC);
    root.add(au, ly);
    this.scene.add(root);
    this._fades = [];           // { obj, band, max, now, set(不透明度) }
    // 現在の姿しか分からないもの（探査機・ヘリオポーズ・恒星・局所泡・腕）は、時刻を動かしている間は出さない。
    // 作っている間このフラグを立てておくと、その印がつく
    this._nowOnly = false;

    const g2s = g => new THREE.Vector3(g[0], g[2], -g[1]);                     // 銀河の座標 → 描画の座標
    const E = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(e => g2s(eclipticToGalactic(e)));   // 黄道座標の 3 軸
    const ecl = (x, y, z = 0) => new THREE.Vector3().addScaledVector(E[0], x).addScaledVector(E[1], y).addScaledVector(E[2], z);
    const GX = new THREE.Vector3(1, 0, 0), GZ = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0);   // 銀河面の 2 軸と、銀河北極
    const fade = (obj, mat, range, max) => {
      obj.frustumCulled = false;
      this._fades.push({ obj, band: range, max, now: this._nowOnly, set: a => { mat.opacity = a; } });
    };
    const circle = (parent, radius, u, v, color, opacity, range) => {
      const pts = [];
      for (let i = 0; i <= 160; i++) {
        const a = i / 160 * 2 * Math.PI;
        pts.push(new THREE.Vector3().addScaledVector(u, radius * Math.cos(a)).addScaledVector(v, radius * Math.sin(a)));
      }
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
      line.renderOrder = 3;
      parent.add(line);
      fade(line, mat, range, opacity);
      return line;
    };
    // 太陽からの位置（描画の座標、単位は kpc）に置く文字。range は、出す縮尺の範囲
    const label = (text, offsetKpc, css, px, range, lift = 0) => {
      const sp = this._addLabel(text, [0, 0, 0], css, px, 0.95, lift);
      delete sp.userData.g;
      sp.userData.local = offsetKpc;
      sp.userData.range = range;
      sp.userData.now = this._nowOnly;
      return sp;
    };
    const auV = v => v.clone().multiplyScalar(1 / AU_PER_KPC), lyV = v => v.clone().multiplyScalar(1 / LY_PER_KPC);

    // 惑星の軌道（黄道面の円。半径は平均の距離）
    const PLANET_COLOR = [0xb8aa98, 0xe6cf98, 0x6fb4ff, 0xe88a66, 0xdcbc94, 0xe6d6a6, 0x94dce6, 0x6a94ff];
    PLANET_ORBITS.forEach((p, k) => {
      const inner = k < 4;
      circle(au, p.au, E[0], E[1], PLANET_COLOR[k], 0.85, inner ? [-2, -1, 1.7, 2.3] : [-2, -1, 3.0, 3.6]);
      // 名前は、軌道の上の、互いに重ならない方位に置く
      const a = (inner ? 205 + k * 38 : 20 + (k - 4) * 34) * DEG;
      const text = k === 2 ? '地球（1 AU）' : `${p.name}（${p.au.toFixed(p.au < 10 ? 2 : 1)} AU）`;
      label(text, auV(ecl(p.au * Math.cos(a), p.au * Math.sin(a))), '#cfe0ff', 12, inner ? [-2, 1.25] : [1.25, 2.6], 12);
    });
    // カイパーベルト（主な領域を、黄道面の帯で）
    {
      const pos = [], idx = [], n = 128;
      for (let i = 0; i <= n; i++) {
        const a = i / n * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
        const p0 = ecl(KUIPER_BELT.inner * c, KUIPER_BELT.inner * s), p1 = ecl(KUIPER_BELT.outer * c, KUIPER_BELT.outer * s);
        pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        if (i < n) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ color: 0x6fa4e0, transparent: true, opacity: 0.06, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      const mesh = new THREE.Mesh(g, mat);
      mesh.renderOrder = 2;
      au.add(mesh);
      fade(mesh, mat, [1.2, 1.6, 3.0, 3.6], 0.06);
      label(`カイパーベルト（${KUIPER_BELT.inner}〜${KUIPER_BELT.outer} AU）`, auV(ecl(40 * Math.cos(250 * DEG), 40 * Math.sin(250 * DEG))), '#9fc0ee', 12, [1.6, 2.5]);
    }
    // ヘリオポーズ（太陽風が届く果て。ボイジャーが越えた距離の球を、3 つの輪で）
    this._nowOnly = true;
    for (const [u, v] of [[E[0], E[1]], [E[0], E[2]], [E[1], E[2]]]) circle(au, HELIOPAUSE_AU, u, v, 0xffb070, 0.4, [1.9, 2.3, 3.6, 4.2]);
    label(`ヘリオポーズ（約 ${HELIOPAUSE_AU} AU）`, auV(ecl(HELIOPAUSE_AU * Math.cos(130 * DEG), HELIOPAUSE_AU * Math.sin(130 * DEG))), '#ffc890', 12, [2.3, 3.5], 12);
    // ボイジャー 1 号・2 号（太陽からの線と、現在の位置）
    {
      const pts = [];
      for (const v of VOYAGERS) {
        const p = g2s(eclipticToGalactic(v.pos));
        pts.push(new THREE.Vector3(), p);
        const d = this._addDot('rgba(170,255,200,0.9)', 11);
        d.userData.local = auV(p);
        d.userData.range = [2.0, 4.3];
        d.userData.now = true;
        label(`${v.name}（${Math.hypot(...v.pos).toFixed(0)} AU）`, auV(p), '#b8ffd0', 12, [2.3, 3.7], 13);
      }
      const mat = new THREE.LineBasicMaterial({ color: 0x9cf0b8, transparent: true, opacity: 0.55, depthWrite: false, depthTest: false });
      const seg = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat);
      seg.renderOrder = 3;
      au.add(seg);
      fade(seg, mat, [1.9, 2.3, 3.8, 4.4], 0.55);
    }
    this._nowOnly = false;
    // 物差しの輪（黄道面）: 1,000 AU と 1 万 AU
    for (const [r, text] of [[1000, `1,000 AU（光で ${fmtLightTime(1000 * LIGHT_SEC_PER_AU)}）`], [10000, `1 万 AU（光で ${fmtLightTime(10000 * LIGHT_SEC_PER_AU)}）`]]) {
      const L0 = Math.log10(r);
      circle(au, r, E[0], E[1], 0x8fa3c8, 0.4, [L0 - 0.1, L0 + 0.3, L0 + 1.1, L0 + 1.6]);
      label(text, auV(ecl(r * Math.cos(300 * DEG), r * Math.sin(300 * DEG))), '#9fb2d4', 12, [L0 + 0.3, L0 + 1.2]);
    }
    // オールトの雲（推定の広がりの中に、粒をまく。向きは球で一様。半径の分布は絵としてのもので、根拠のある値ではない）
    {
      const r = rng(4567), pos = [], col = [], px = [];
      const k = Math.log(OORT_CLOUD.outer / OORT_CLOUD.inner);
      for (let i = 0; i < 7000; i++) {
        const R = OORT_CLOUD.inner * Math.exp(Math.pow(r(), 0.5) * k), cz = 2 * r() - 1, sz = Math.sqrt(1 - cz * cz), a = r() * 2 * Math.PI;
        pos.push(R * sz * Math.cos(a), R * cz, R * sz * Math.sin(a));
        const b = 0.14 + 0.2 * r();
        col.push(0.6 * b, 0.78 * b, 1.0 * b);
        px.push(2.2 + 2.2 * r());
      }
      // 雲が画面の上で小さくなる縮尺では、早めに淡くする（粒が重なって、白い玉になってしまうため）
      this._fixedPoints(au, pos, col, px, [3.3, 3.9, 5.6, 6.5]);
      label('オールトの雲（推定。直接は観測されていない）', auV(new THREE.Vector3(0, 1, 0).multiplyScalar(60000)), '#a8c4f0', 12, [4.5, 5.9], 12);
    }
    // 物差しの輪（銀河面）: 1・10・100・1,000 光年
    for (const r of [1, 10, 100, 1000]) {
      const L0 = Math.log10(r * AU_PER_LY);
      circle(ly, r, GX, GZ, 0x8fa3c8, 0.42, [L0 - 0.35, L0 + 0.05, L0 + 1.2, L0 + 1.5]);
      const text = r === 1 ? `1 光年（${(AU_PER_LY / 1e4).toFixed(1)} 万 AU）` : `${r.toLocaleString('ja-JP')} 光年`;
      label(text, lyV(new THREE.Vector3(-0.5, 0, 0.866).multiplyScalar(r)), '#9fb2d4', 12, [L0 + 0.05, L0 + 1.35]);
    }
    // 恒星（星表の位置。太陽を通る、銀河面に平行な面へ下ろした線で、面からの高さを見せる）
    this._nowOnly = true;
    const stars = (list, range) => {
      const pos = [], col = [], px = [], stalk = [];
      for (const s of list) {
        const dLy = s.pc * LY_PER_PC, p = g2s(equatorialToGalactic(s.ra, s.dec)).multiplyScalar(dLy);
        pos.push(p.x, p.y, p.z);
        // 色は色指数 B−V から（青白 → 白 → 橙）、大きさは絶対等級から（見やすい大きさで、実寸ではない）
        const t = Math.max(0, Math.min(1, (s.ci + 0.1) / 1.9));
        const b = 1.5;
        col.push(b * (0.72 + 0.28 * Math.min(1, t * 2.2)), b * (0.82 + 0.14 * Math.min(1, t * 2.2) - 0.42 * Math.max(0, t - 0.4)), b * (1.0 - 0.75 * t));
        const abs = s.mag - 5 * Math.log10(s.pc / 10);
        px.push(Math.max(7, Math.min(16, 14 - 0.55 * abs)));
        stalk.push(p.clone(), new THREE.Vector3(p.x, 0, p.z));
        if (s.label) {
          const L0 = Math.log10(dLy * AU_PER_LY);
          const text = `${s.name}（${dLy < 20 ? dLy.toFixed(1) : dLy < 100 ? dLy.toFixed(0) : Math.round(dLy / 10) * 10} 光年）`;
          // 名前は、その星までの距離が、画面の短い辺の 13〜62 % にあたる縮尺でだけ出す（中心で重ならないように）
          label(text, lyV(p), '#fff0d0', 12, [L0 - Math.log10(0.62), L0 - Math.log10(0.13)], s.name === 'ケンタウルス座 α 星' ? -13 : 13);
        }
      }
      this._fixedPoints(ly, pos, col, px, range);
      const mat = new THREE.LineBasicMaterial({ color: 0x7088b0, transparent: true, opacity: 0.3, depthWrite: false, depthTest: false });
      const seg = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(stalk), mat);
      seg.renderOrder = 2;
      ly.add(seg);
      fade(seg, mat, range, 0.3);
    };
    stars(NEARBY_STARS, [5.3, 5.7, 7.5, 8.1]);
    stars(BRIGHT_STARS, [6.1, 6.5, 8.5, 9.0]);
    // 太陽の近くの渦状腕の名前（オリオン腕の縮尺で出す。銀河全体の縮尺では、_build で置いた名前に替わる）
    {
      const sun0 = this._stateAt(0);
      for (const [id, b] of [['sctcen', 3], ['sgrcar', 3], ['local', -6], ['perseus', -6], ['outer', -6]]) {
        const arm = ARMS.find(a => a.id === id), [x, y] = azimuthToXY(b, armRadius(arm, b));
        label(arm.name, new THREE.Vector3(x - sun0[0], -sun0[2], -(y - sun0[1])), '#a9c4ee', 13, [8.75, 9.5]).userData.scaleOnly = true;
      }
    }
    // 局所泡（太陽を含む、気体の薄い空洞。半径 約 500 光年の球を、2 つの輪で）
    circle(ly, LOCAL_BUBBLE.radiusLy, GX, GZ, 0xc890ff, 0.5, [7.2, 7.6, 8.8, 9.2]);
    circle(ly, LOCAL_BUBBLE.radiusLy, GZ, UP, 0xc890ff, 0.3, [7.2, 7.6, 8.8, 9.2]);
    label(`局所泡（幅 約 ${(LOCAL_BUBBLE.radiusLy * 2).toLocaleString('ja-JP')} 光年。実際はいびつな形）`, lyV(new THREE.Vector3(0.5, 0, -0.866).multiplyScalar(LOCAL_BUBBLE.radiusLy)), '#d8b0ff', 12, [7.6, 8.7], 12);

    // 銀河を回る向きの矢印（長さは、いつも画面の短い辺の 2 割ほど。update で大きさを合わせる）
    {
      const s = this._stateAt(0), v = Math.hypot(s[3], s[4], s[5]);
      const d = new THREE.Vector3(s[3], s[5], -s[4]).multiplyScalar(1 / v);
      const side = new THREE.Vector3().crossVectors(d, UP).normalize();
      const pts = [new THREE.Vector3(), d.clone(),
        d.clone(), d.clone().multiplyScalar(0.88).addScaledVector(side, 0.05),
        d.clone(), d.clone().multiplyScalar(0.88).addScaledVector(side, -0.05)];
      const mat = new THREE.LineBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false });
      this._dirArrow = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat);
      this._dirArrow.renderOrder = 5;
      root.add(this._dirArrow);
      fade(this._dirArrow, mat, [-2, -1, 8.0, 8.5], 0.9);
      this._dirVec = d;
      this._dirLabel = label(`銀河を回る向き（秒速 ${v.toFixed(0)} km）`, new THREE.Vector3(), '#ffe9b8', 12, [-2, 8.3], 12);
    }
    this._nowOnly = false;
  }

  // 画面上で一定の大きさの点の集まり（parent の座標で）
  _fixedPoints(parent, pos, col, px, range) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aPx', new THREE.Float32BufferAttribute(px, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uPxRatio: this._pxRatio, uAlpha: { value: 1 } }, vertexShader: FIXED_VERT, fragmentShader: FIXED_FRAG,
      vertexColors: true, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 4;
    parent.add(pts);
    this._fades.push({ obj: pts, band: range, max: 1, now: this._nowOnly, set: a => { mat.uniforms.uAlpha.value = a; } });
    return pts;
  }

  // 光る点の印（画面上で一定の大きさ）
  _addDot(color, px) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const ctx = cv.getContext('2d'), gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr; ctx.fillRect(0, 0, 64, 64);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false, blending: THREE.AdditiveBlending,
    }));
    sp.userData = { px, aspect: 1 };
    sp.renderOrder = 6;
    this.scene.add(sp);
    this._labels.push(sp);
    return sp;
  }

  // 文字（画面上で一定の大きさ、常にカメラ向き）。g は銀河の座標、lift は文字を上へずらす量 [px]
  _addLabel(text, g, cssColor, px, opacity = 1, lift = 0) {
    const fs = 40, pad = 8;
    const cv = document.createElement('canvas');
    let ctx = cv.getContext('2d');
    const font = `${fs}px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", sans-serif`;
    ctx.font = font;
    cv.width = Math.ceil(ctx.measureText(text).width) + pad * 2;
    cv.height = fs + pad * 2;
    ctx = cv.getContext('2d');
    // 文字の下に、暗い板を敷く（星の粒の上でも読めるように）
    ctx.fillStyle = 'rgba(4, 6, 12, 0.62)';
    ctx.beginPath();
    ctx.roundRect(0, 4, cv.width, cv.height - 8, 12);
    ctx.fill();
    ctx.font = font; ctx.textBaseline = 'middle';
    ctx.fillStyle = cssColor;
    ctx.fillText(text, pad, cv.height / 2 + 2);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    // 色を 1 より明るくしておく（トーンマッピングで沈むぶんを補う。文字がまわりの星に埋もれないように）
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color: new THREE.Color(1.9, 1.9, 1.9), transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false, opacity,
    }));
    // px は文字の大きさ。スプライトの高さは、余白のぶん（キャンバスの高さ / 文字の高さ）だけ大きい
    sp.userData = { px: px * cv.height / fs, aspect: cv.width / cv.height, g: g.slice(), lift, text: true };
    sp.renderOrder = 7;
    this.scene.add(sp);
    this._labels.push(sp);
    return sp;
  }

  /** 銀河の座標 → 描画の座標（上下の誇張つき） */
  _toScene(g, out) { return out.set(g[0], g[2] * this.verticalScale, -g[1]); }

  _applyVerticalScale() {
    this._pointUniforms.uVScale.value = this.verticalScale;
    // 上下を誇張している間は、星の粒を控えめにする（縦に伸びた粒の雲で、軌道が埋もれないように）
    this._pointUniforms.uGain.value = this.verticalScale > 2.5 ? 0.22 : 0.55;
    const p = this.orbit.pos, arr = this._orbitLine.geometry.attributes.position.array;
    const cur = this._curtain.geometry.attributes.position.array;
    for (let i = 0; i < this.orbit.n; i++) {
      const x = p[i * 3], y = p[i * 3 + 2] * this.verticalScale, z = -p[i * 3 + 1];
      arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z;
      cur[i * 6] = x; cur[i * 6 + 1] = y; cur[i * 6 + 2] = z;
      cur[i * 6 + 3] = x; cur[i * 6 + 4] = 0; cur[i * 6 + 5] = z;
    }
    this._orbitLine.geometry.attributes.position.needsUpdate = true;
    this._curtain.geometry.attributes.position.needsUpdate = true;
    for (const sp of this._labels) if (sp.userData.g) this._toScene(sp.userData.g, sp.position);
    this._placeSun();
  }

  /** 時刻 t [百万年] の太陽の状態（位置 kpc 3 つ、速度 km/s 3 つ）。軌道の点の間は直線で補う */
  _stateAt(t) {
    const o = this.orbit;
    const x = Math.max(0, Math.min(o.n - 1.000001, (t - o.t[0]) / ORBIT_STEP)), i = Math.floor(x), f = x - i;
    const out = new Array(6);
    for (let k = 0; k < 3; k++) {
      out[k] = o.pos[i * 3 + k] * (1 - f) + o.pos[(i + 1) * 3 + k] * f;
      out[3 + k] = o.vel[i * 3 + k] * (1 - f) + o.vel[(i + 1) * 3 + k] * f;
    }
    return out;
  }

  _placeSun() {
    const s = this._stateAt(this.tMyr);
    this._sun = s;
    this._toScene(s, this._sunDot.position);
    for (const l of [this._sunLabel, this._sunLabelNear]) {
      l.userData.g = [s[0], s[1], s[2]];
      l.position.copy(this._sunDot.position);
    }
    // 進む向きの矢印（長さ 1.3 kpc。先に小さな矢じり）
    const v = Math.hypot(s[3], s[4], s[5]) || 1, L = 1.3;
    const d = [s[3] / v, s[4] / v, s[5] / v];
    const tip = [s[0] + d[0] * L, s[1] + d[1] * L, s[2] + d[2] * L];
    const side = [-d[1], d[0], 0], h = 0.22;
    const a = this._arrow.geometry.attributes.position.array, P = new THREE.Vector3();
    const set = (k, g) => { this._toScene(g, P); a[k * 3] = P.x; a[k * 3 + 1] = P.y; a[k * 3 + 2] = P.z; };
    set(0, s); set(1, tip);
    set(2, tip); set(3, [tip[0] - d[0] * h + side[0] * h * 0.5, tip[1] - d[1] * h + side[1] * h * 0.5, tip[2] - d[2] * h]);
    set(4, tip); set(5, [tip[0] - d[0] * h - side[0] * h * 0.5, tip[1] - d[1] * h - side[1] * h * 0.5, tip[2] - d[2] * h]);
    this._arrow.geometry.attributes.position.needsUpdate = true;
  }

  // -------------------------------------------------------------------------
  // 公開の操作
  // -------------------------------------------------------------------------
  /** 銀河スケールの表示に入る・出る。入っている間は、エンジンが描くシーンとカメラをこの表示のものに差し替える */
  setActive(on) {
    if (on === this.active) return;
    const e = this.engine;
    this.active = on;
    if (on) {
      this._saved = { scene: e.scene, camera: e.camera, local: e.localActive, controls: e.controls.enabled };
      e.scene = this.scene; e.camera = this.camera; e.localActive = false;
      e.controls.enabled = false;
      this.controls.enabled = true;
    } else {
      e.scene = this._saved.scene; e.camera = this._saved.camera; e.localActive = this._saved.local;
      e.controls.enabled = this._saved.controls;
      this.controls.enabled = false;
      this.playing = false;
    }
  }

  /** 時刻を合わせる [百万年]（現在 = 0。負は過去） */
  setTime(tMyr) {
    this.tMyr = Math.max(this.range.min, Math.min(this.range.max, tMyr));
    this._placeSun();
    // 軌道の色: いまの時刻より過去の側は暖かい白（古いほど淡く）、未来の側は淡い青
    const o = this.orbit, c = this._orbitLine.geometry.attributes.color.array, cc = this._curtain.geometry.attributes.color.array;
    for (let i = 0; i < o.n; i++) {
      const dt = o.t[i] - this.tMyr;
      let r, g, b;
      // 太陽を追う視点では、いまの時刻の前後 1 周あまりだけを見せる（何周ぶんも重なると、波が読めなくなる）
      const win = this.view === 'follow' ? Math.exp(-(dt / 130) * (dt / 130)) : 1;
      if (dt <= 0) { const f = (0.18 + 0.82 * Math.exp(dt / 260)) * win; r = 1.0 * f; g = 0.86 * f; b = 0.6 * f; }
      else { const f = (0.1 + 0.2 * Math.exp(-dt / 200)) * (this.view === 'follow' ? 2.2 * win : 1); r = 0.5 * f; g = 0.7 * f; b = 1.0 * f; }
      c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b;
      // 幕: 銀河面の北側は暖色、南側は寒色。いまの時刻から離れるほど淡く。銀河面の側の縁は暗く（上へ向かって濃くなる）
      const north = o.pos[i * 3 + 2] >= 0, fade = 0.2 * Math.exp(-Math.abs(dt) / 220) * win;
      cc[i * 6] = (north ? 1.0 : 0.35) * fade; cc[i * 6 + 1] = (north ? 0.7 : 0.6) * fade; cc[i * 6 + 2] = (north ? 0.35 : 1.0) * fade;
      cc[i * 6 + 3] = cc[i * 6] * 0.25; cc[i * 6 + 4] = cc[i * 6 + 1] * 0.25; cc[i * 6 + 5] = cc[i * 6 + 2] * 0.25;
    }
    this._orbitLine.geometry.attributes.color.needsUpdate = true;
    this._curtain.geometry.attributes.color.needsUpdate = true;
  }

  /**
   * スケールの旅: 太陽を画面の中心に置いて、縮尺を変える。
   * @param {string|number} x 段階の id（stages の id。'earth'・'planets'・…・'galaxy'）か、
   *   画面の短い辺に収める長さ [AU] の常用対数（0.5 ≈ 地球の軌道、10 ≈ 銀河全体）
   * @param {boolean} [instant] 真なら、寄り引きの動きを省いて、すぐその縮尺にする
   * 別の視点から呼ぶと、視点を 'scale' に切り替え、時刻を現在に戻す（恒星や探査機は、現在の位置しか分からないため）
   */
  setScale(x, instant = false) {
    const st = typeof x === 'string' ? this.stages.find(s => s.id === x) : null;
    if (typeof x === 'string' && !st) return;
    const L = Math.max(L_MIN, Math.min(L_MAX, st ? Math.log10(st.field) : Number(x)));
    if (!Number.isFinite(L)) return;
    if (this.view !== 'scale') this.setView('scale', true);
    this._fly = null;
    const to = Math.log(this._distanceFor(L));
    _v2.subVectors(this.camera.position, this.controls.target);
    const from = Math.log(Math.max(1e-12, _v2.length()));
    if (instant) {
      this._scaleTarget(Math.exp(to), this._toScene(this._sun, _v3), this.controls.target);
      this.camera.position.copy(this.controls.target).addScaledVector(_v2.normalize(), Math.exp(to));
      this._zoom = null;
      this._updateScale();
      return;
    }
    // 1 桁あたり 0.6 秒。長い旅でも 6 秒まで
    const dur = Math.max(0.6, Math.min(6, Math.abs(to - from) / Math.LN10 * 0.6));
    this._zoom = { from, to, t: 0, dur };
  }

  /** 縮尺 L（画面の短い辺 [AU] の常用対数）にするための、カメラと注視点の距離 [kpc] */
  _distanceFor(L) {
    const aspect = this.camera.aspect;
    return Math.pow(10, L) / AU_PER_KPC / (2 * Math.tan(this.camera.fov * DEG / 2)) * Math.max(1, 1 / aspect);
  }

  /**
   * スケールの旅の注視点: ふだんは太陽。銀河全体が入る縮尺（短い辺が 3 万〜11 万光年）にかけて、銀河中心（原点）へ移す
   * （太陽を中心にしたままだと、銀河が画面の片側に寄ってしまうため）。dist はカメラと注視点の距離 [kpc]
   */
  _scaleTarget(dist, sun, out) {
    const L = Math.log10(2 * dist * Math.tan(this.camera.fov * DEG / 2) * Math.min(1, this.camera.aspect) * AU_PER_KPC);
    return out.copy(sun).multiplyScalar(1 - smooth(9.3, 9.85, L));
  }

  /** いまのカメラの位置から、縮尺・手前の切り取り面・縮尺ごとの出し分けを決める */
  _updateScale() {
    const cam = this.camera, sun = this._toScene(this._sun, _v3), scale = this.view === 'scale';
    // 縮尺は、スケールの旅では画面の中心（注視点）までの距離から、ほかの視点では太陽までの距離から決める
    const d = Math.max(1e-12, cam.position.distanceTo(scale ? this.controls.target : sun));
    const shortSide = 2 * d * Math.tan(cam.fov * DEG / 2) * Math.min(1, cam.aspect);    // [kpc]
    const L = this._logField = Math.log10(shortSide * AU_PER_KPC);
    // 手前の切り取り面は、注視点までの距離に合わせる（太陽系の中まで寄っても、目の前のものが切れないように）
    const near = Math.min(0.02, cam.position.distanceTo(this.controls.target) * 0.01);
    if (Math.abs(cam.near - near) > near * 1e-3) { cam.near = near; cam.updateProjectionMatrix(); }

    // 太陽のまわりのもの。現在の姿しか分からないもの（now の印つき）は、時刻を動かしている間は出さない
    const nowOn = Math.abs(this.tMyr) < 1e-3;
    this._local.position.copy(sun);
    for (const f of this._fades) {
      const a = f.max * band(L, f.band);
      f.obj.visible = a > 0.004 && (nowOn || !f.now);
      f.set(a);
    }
    const arrowLen = shortSide * 0.2;
    this._dirArrow.scale.setScalar(arrowLen);
    this._dirLabel.userData.local.copy(this._dirVec).multiplyScalar(arrowLen);

    // 銀河の絵は、太陽の近くまで寄ったら消す（粒は 1 個が数百光年の大きさの模式図なので、近くでは意味を持たない）
    // スケールの旅で、腕が見える縮尺（数千〜数万光年）では、粒を控えめにして、式で描いた腕の光を強める（粒の大きさが目立つので）
    const far = smooth(7.4, 8.4, L), mid = scale ? 1 - smooth(9.1, 9.8, L) : 0;
    this._pointUniforms.uFade.value = far * (1 - 0.82 * mid);
    this._glowUniforms.uFade.value = smooth(8.05, 8.8, L) * (1 + 0.8 * mid);
    const line = smooth(6.4, 7.4, L), curtain = smooth(8.3, 8.9, L);
    this._orbitLine.material.opacity = line;
    this._curtain.material.opacity = curtain;
    this._orbitLine.visible = line > 0.004;
    this._curtain.visible = curtain > 0.004;
    this._arrow.visible = L > 8.3;

    // 地図の文字（腕・距離の輪）と、軌道の上の目印。真横からは隠す（円盤に重なって読めない）。
    // スケールの旅では、銀河全体が入る縮尺でだけ地図の文字を出し、目印は出さない（時間の話なので）
    const map = scale ? L > 9.5 : L > 8.7 && this.view !== 'side';
    const marker = !scale && L > 8.7 && this.view !== 'side';
    for (const sp of this._labels) {
      const u = sp.userData;
      if (u.local) sp.position.copy(sun).add(u.local);
      if (u.range) sp.visible = (nowOn || !u.now) && (scale || !u.scaleOnly) && L >= u.range[0] && L <= u.range[1];
      else if (u.kind === 'map') sp.visible = map;
      // いまの時刻がその目印のすぐそばの時は、文字を出さない（太陽の名前と重なる。画面の時刻の横に名前が出る）
      else if (u.kind === 'marker') sp.visible = marker && !(u.tMyr !== undefined && Math.abs(this.tMyr - u.tMyr) < 4);
      else if (u.kind === 'far') sp.visible = L > 8.3;
    }
    // 「現在の位置」の印は、いまの時刻が現在から離れている時だけ出す（重なって読めなくなるので）
    this._nowDot.visible = this._nowLabel.visible = L > 8.3 && Math.abs(this.tMyr) > 3;
    this._sunLabel.visible = L > 3.6;
    this._sunLabelNear.visible = L <= 3.6;
  }

  /** 上下方向の誇張（1 = 実寸）。上下の波は銀河の大きさに対して小さいので、横から見る時は誇張する */
  setVerticalScale(x) {
    this.verticalScale = Math.max(1, Math.min(40, x));
    this._applyVerticalScale();
  }

  /**
   * 視点: 'top'（銀河北極から見下ろす。太陽が下、銀河中心が上。時計回りに回る）・
   *       'side'（真横から。円盤の薄さと、上下の波）・'follow'（太陽のそばで、進む先を見る）・
   *       'scale'（スケールの旅。太陽を中心に、銀河全体が入る縮尺から始める。縮尺は setScale で変える）
   * 'follow' は、上下方向を誇張する（呼んだ後に setVerticalScale で変えられる）
   */
  setView(name, instant = false) {
    this.view = name;
    this._zoom = null;
    // スケールの旅では、ホイール 1 目盛りの寄り引きを大きくする（10 桁を行き来するので）。注視点は太陽に固定
    this.controls.zoomSpeed = name === 'scale' ? 5 : 1.6;
    this.controls.enablePan = name !== 'scale';
    if (name === 'scale') { this.playing = false; this.setTime(0); }
    const sun = this._toScene(this._sun, new THREE.Vector3());
    let pos, target;
    if (name === 'scale') {
      this.setVerticalScale(1);
      this._toScene(this._sun, sun);
      const d = this._distanceFor(Math.log10(this.stages[this.stages.length - 1].field));
      target = this._scaleTarget(d, sun, new THREE.Vector3());
      pos = target.clone().addScaledVector(_v2.fromArray(SCALE_DIR), d);
    } else if (name === 'side') {
      // 真横からは実寸で（円盤の薄さそのものを見せる。上下の波は、この縮尺ではほとんど見えないのが実際）
      this.setVerticalScale(1);
      target = new THREE.Vector3(0, 0, 0); pos = new THREE.Vector3(0, 1.2, 46);
    } else if (name === 'follow') {
      // 太陽の外側の低い所から、銀河中心の向きを見る。上下を誇張すると、軌道の輪が銀河面を縫って波打つのが見える。
      // 時刻を進めると、視点も太陽と一緒に銀河を回る（update）
      this.setVerticalScale(20);
      this._toScene(this._sun, sun);
      const v = new THREE.Vector3(this._sun[3], 0, -this._sun[4]).normalize();      // 進む向き（銀河面の中）
      const out = new THREE.Vector3(this._sun[0], 0, -this._sun[1]).normalize();    // 銀河中心から外へ
      target = new THREE.Vector3(sun.x * 0.45, 0, sun.z * 0.45);
      pos = new THREE.Vector3(sun.x, 0, sun.z).addScaledVector(out, 14).addScaledVector(v, -4).add(new THREE.Vector3(0, 9, 0));
    } else {
      this.setVerticalScale(1);
      target = new THREE.Vector3(0, 0, 0); pos = new THREE.Vector3(-0.02, 52, 0);
    }
    this._sunPrev.copy(this._toScene(this._sun, sun));
    // 出す文字は、視点と縮尺から _updateScale が決める（真横からは、地図の文字と目印を隠す。円盤に重なって読めない）
    this.setTime(this.tMyr);       // 軌道の色（見せる範囲）を、視点に合わせて塗り直す
    if (instant) { this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); this._fly = null; }
    else this._fly = { t: 0, fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone(), pos, target };
  }

  /** 毎フレーム呼ぶ。realDt は実時間の秒 */
  update(realDt) {
    if (!this.active) return;
    const e = this.engine;
    if (this.playing) {
      const t = this.tMyr + this.myrPerSecond * realDt;
      if (t >= this.range.max || t <= this.range.min) this.playing = false;
      this.setTime(t);
    }
    const sun = this._toScene(this._sun, _v1);
    if (this._fly) {
      const f = this._fly;
      f.t = Math.min(1, f.t + realDt / 0.9);
      const k = 1 - Math.pow(1 - f.t, 3);
      this.camera.position.lerpVectors(f.fromPos, f.pos, k);
      this.controls.target.lerpVectors(f.fromTarget, f.target, k);
      if (f.t >= 1) this._fly = null;
    } else if (this.view === 'follow') {
      // 太陽が銀河中心のまわりを回ったぶん、注視点とカメラも銀河中心のまわりに回す（いつも太陽の外側から見る）。
      // 内外へ動いたぶんは、そのまま足す
      const d = Math.atan2(sun.z, sun.x) - Math.atan2(this._sunPrev.z, this._sunPrev.x);
      const c = Math.cos(d), s = Math.sin(d);
      for (const p of [this.camera.position, this.controls.target, this._sunPrev]) {
        const x = p.x * c - p.z * s, z = p.x * s + p.z * c;
        p.x = x; p.z = z;
      }
      _v2.set(sun.x - this._sunPrev.x, 0, sun.z - this._sunPrev.z);
      this.camera.position.add(_v2); this.controls.target.addScaledVector(_v2, 0.45);
    } else if (this.view === 'scale') {
      // 画面の中心は太陽（時刻を動かしたら、視点も太陽と一緒に動く）。銀河全体が入る縮尺では、中心を銀河中心へ移す
      _v2.subVectors(this.camera.position, this.controls.target);     // 注視点 → カメラ
      const z = this._zoom;
      if (z) {
        // 段階への寄り引き: 距離の対数を、なめらかに動かす（どの桁も同じ速さで通り過ぎる）
        z.t = Math.min(1, z.t + realDt / z.dur);
        const k = z.t * z.t * (3 - 2 * z.t);
        _v2.setLength(Math.exp(z.from + (z.to - z.from) * k));
        if (z.t >= 1) this._zoom = null;
      }
      this._scaleTarget(_v2.length(), sun, this.controls.target);
      this.camera.position.copy(this.controls.target).add(_v2);
    }
    this._sunPrev.copy(sun);
    this.controls.update();

    const aspect = e.width / Math.max(1, e.height);
    if (Math.abs(this.camera.aspect - aspect) > 1e-6) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
    const fovRad = this.camera.fov * DEG;
    this._pxRatio.value = e.renderer.getPixelRatio();
    this._updateScale();
    this._pointUniforms.uPxPerRad.value = e.height * e.renderer.getPixelRatio() / fovRad;
    // 円盤の淡い光は、真横に近い角度では消す
    _v2.subVectors(this.camera.position, this.controls.target).normalize();
    this._glowUniforms.uTilt.value = Math.min(1, Math.abs(_v2.y) * 3.5);
    // 文字と印の大きさを、画面の高さに対して一定に保つ
    const k = 2 * Math.tan(fovRad / 2) / e.height;
    for (const sp of this._labels) {
      const s = sp.userData.px * k;
      sp.scale.set(s * sp.userData.aspect, s, 1);
      if (sp.userData.lift) sp.center.set(0.5, 0.5 - sp.userData.lift / sp.userData.px);
    }
    this._declutter();
  }

  /**
   * 画面の上で重なった地図の文字（腕・棒・銀河中心・距離の輪・目印）は、大事でない方を隠す。
   * 腕の名前の置き場所は真上から見て選んでいるが、斜めから見ると奥行きが潰れて重なるので、視点ごとに決める。
   * kind の無い文字（太陽・現在の位置・スケールの旅の名前）は、場所を変えずにいつも出し、ほかの文字がそれを避ける。
   * 順位は userData.prio（小さいほど残す。目印 2、銀河中心 3、オリオン腕 4、ほかの腕 5、棒 6、距離の輪 7）
   */
  _declutter() {
    const e = this.engine, W = e.width, H = e.height;
    this.camera.updateMatrixWorld();
    // 画面の画素で、文字の板の四角（スプライトは中心から lift だけ上にずれる。板は上下に 4/56 ずつ余白がある）。後ろなら null
    const rectAt = (u, pos) => {
      _v2.copy(pos).project(this.camera);
      if (_v2.z > 1 || _v2.z < -1) return null;
      const h = u.px * (1 - 8 / 56), w = u.px * u.aspect;
      const cx = _v2.x * W / 2, cy = _v2.y * H / 2 + (u.lift || 0);
      const r = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
      // 半分以上が画面の外に出る場所は選ばない（腕は見えているのに、名前だけ画面の外に置かれないように）
      return cx < -W / 2 || cx > W / 2 || cy < -H / 2 || cy > H / 2 ? null : r;
    };
    const items = [];
    for (const sp of this._labels) {
      const u = sp.userData;
      if (!u.text || !sp.visible) continue;
      const prio = !u.kind ? -1 : u.prio ?? (u.kind === 'marker' ? 2 : u.kind === 'far' ? 3 : 5);
      items.push({ sp, u, prio });
    }
    items.sort((a, b) => a.prio - b.prio);
    const placed = [];
    const hits = (r, m) => placed.some(p => r.x0 - m < p.x1 && r.x1 + m > p.x0 && r.y0 - m < p.y1 && r.y1 + m > p.y0);
    for (const { sp, u, prio } of items) {
      if (prio < 0) { const r = rectAt(u, sp.position); if (r) placed.push(r); continue; }
      // 候補のある文字は、いちばん良い場所 → いまの場所 → ほかの候補の順に試す。いまの場所以外へ移る・隠した文字を戻すのは、
      // まわりと少し離れている時だけ（境目で点滅したり、行ったり来たりしないように）
      const order = u.cands ? [0, u.ci, ...u.cands.keys()].filter((k, i, a) => a.indexOf(k) === i) : [-1];
      let ok = -2, rect = null;
      for (const k of order) {
        const pos = k < 0 ? sp.position : this._toScene(u.cands[k], _v4);
        const r = rectAt(u, pos);
        if (!r) continue;
        const m = u.culled || (u.cands && k !== u.ci) ? 6 : -2;
        if (!hits(r, m)) { ok = k; rect = r; break; }
      }
      u.culled = ok === -2;
      if (u.culled) { sp.visible = false; continue; }
      if (ok >= 0 && ok !== u.ci) { u.ci = ok; u.g = u.cands[ok].slice(); this._toScene(u.g, sp.position); }
      placed.push(rect);
    }
  }

  /**
   * いまの時刻の値（画面の読み出し用）。
   * @returns {{tMyr:number, R:number, Rly:number, z:number, zly:number, speed:number, vR:number, vZ:number,
   *            lapsFromNow:number, lapsSinceBirth:number, verticalScale:number,
   *            logField:number, fieldAU:number, widthAU:number, heightAU:number, widthText:string, lightTimeText:string,
   *            neptuneText:string, scaleBar:{px:number, text:string, lightTimeText:string}, stageId:string,
   *            zooming:boolean, nowShown:boolean}}
   *   縮尺: logField は画面の短い辺の長さ [AU] の常用対数（太陽の位置で）、widthText は画面の幅（「96 AU」「2.6 万光年」）、
   *   lightTimeText は光がその幅を進む時間、neptuneText は海王星の軌道が画面でどれだけの大きさか、
   *   scaleBar は画面に引く物差し（px は CSS の画素、text は「10 AU」「1,000 光年」）、stageId はいちばん近い段階、
   *   zooming は段階への寄り引きの途中か、nowShown は現在の姿のもの（恒星・探査機など）を出しているか（時刻が現在の時だけ）。
   *   R は kpc、z は pc、速さは km/s。vR は外向きが正、vZ は銀河北極向きが正。
   *   lapsFromNow は現在から数えた周回の数（過去は負）、lapsSinceBirth は太陽系の誕生から数えた目安
   */
  readout() {
    const s = this._sun, R = Math.hypot(s[0], s[1]);
    // 縮尺（太陽の位置での、画面の幅と高さ。遠近のある絵なので、太陽より手前・奥では少し違う）
    const e = this.engine, aspect = this.camera.aspect;
    const fieldAU = Math.pow(10, this._logField);
    const heightAU = fieldAU / Math.min(1, aspect), widthAU = heightAU * aspect;
    const pxPerAU = Math.max(1, e.height) / heightAU;
    const bar = niceLength(140 / pxPerAU);
    const nepPx = NEPTUNE_DIAMETER * pxPerAU;
    const neptuneText = nepPx >= Math.min(e.width, e.height) ? '海王星の軌道は、画面に収まらない'
      : nepPx >= 1 ? `海王星の軌道（直径 ${NEPTUNE_DIAMETER.toFixed(0)} AU）は、画面の上で 約 ${Math.round(nepPx).toLocaleString('ja-JP')} 画素`
        : `海王星の軌道（直径 ${NEPTUNE_DIAMETER.toFixed(0)} AU）は、1 画素の 約 ${fmtBig(1 / nepPx)} 分の 1`;
    let stage = this.stages[0];
    for (const st of this.stages) if (Math.abs(Math.log10(st.field) - this._logField) < Math.abs(Math.log10(stage.field) - this._logField)) stage = st;
    return {
      logField: this._logField, fieldAU, widthAU, heightAU,
      widthText: fmtLength(widthAU),
      lightTimeText: fmtLightTime(widthAU * LIGHT_SEC_PER_AU),
      neptuneText,
      scaleBar: { px: bar.au * pxPerAU, text: bar.text, lightTimeText: fmtLightTime(bar.au * LIGHT_SEC_PER_AU) },
      stageId: stage.id,
      zooming: !!this._zoom,
      nowShown: Math.abs(this.tMyr) < 1e-3,
      tMyr: this.tMyr,
      R, Rly: R * LY_PER_KPC, z: s[2] * 1000, zly: s[2] * LY_PER_KPC,
      speed: Math.hypot(s[3], s[4], s[5]),
      vR: (s[0] * s[3] + s[1] * s[4]) / R, vZ: s[5],
      lapsFromNow: this.tMyr / this.props.azimuthalPeriod,
      lapsSinceBirth: (SOLAR_SYSTEM_AGE_MYR + this.tMyr) / this.props.azimuthalPeriod,
      verticalScale: this.verticalScale,
    };
  }
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
