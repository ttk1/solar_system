// 太陽・惑星・月の描画。
//
// どの天体も、自前のシェーダーで「太陽だけが光源」の照明を計算する。計算は、天体の中心を原点にして
// 赤道半径を 1 とした、天体に固定した向きの座標系（以下「天体の系」。+y が北極）で行う。太陽の向き・
// 影を落とす天体の位置・カメラの位置は、CPU 側（倍精度）でこの系に直して uniform で渡す。こうすると、
// 天体が原点から数十ユニット離れていても、実スケールで半径が 0.002 ユニットしかなくても、float32 で精度が保てる。
//
//  - 昼夜: 太陽の向きとの内積。大気のある天体は境をやわらかく、無い天体（月・水星）は満月でも縁が暗くならない反射則。
//  - 日食・月食: 影を落とす球（地球にとっての月、月にとっての地球）が太陽の円盤をどれだけ隠すかを、画素ごとに計算する。
//  - 土星: 環が本体に落とす影と、本体が環に落とす影を、どちらも光線と平面・球の交差で計算する。
//  - 地球: 夜景・雲（と雲の影）・海の照り返し・大気の縁の光・夜の側の月明かり。
//  - 太陽: 粒状斑がゆらぐ表面（HDR の明るさ。ブルームで輝く）とコロナ。

import * as THREE from '../../vendor/three/three.module.min.js';
import { BODIES, SUN, EARTH, MOON } from '../sim/bodies.js';
import { bodyMatrix } from '../sim/orientation.js';
import { DAY } from '../sim/constants.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL } from './engine.js';
import { M2U, toScene, orientationToQuaternion } from './coords.js';
import { track } from './busy.js';
// 月明かり（地球の夜の側の雲と地表を照らす）の強さは js/sim/moonlight.js（満月・満ち欠け・距離の式と出典）、
// 見た目の持ち上げは sky.js の MOON_LIFT（地表の空・地面と共通）
import { moonlightRatio } from '../sim/moonlight.js';
import { MOON_LIFT } from './sky.js';

const N = BODIES.length;
// スマホ・タブレット（指で操作する端末）。重い細部を、「高画質」を入れた時だけにする
const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** 赤道半径 [km]（体積等価の半径と扁平率から） */
export function equatorialRadiusKm(b) {
  return b.radiusKm / Math.cbrt(1 - (b.flattening || 0));
}

// ---------------------------------------------------------------------------
// シェーダー
// ---------------------------------------------------------------------------
const BODY_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  uniform float uPolar;          // 極半径 / 赤道半径
  varying vec3 vP;               // 天体の系での位置（赤道半径 = 1 の楕円体の上）
  varying vec3 vN;               // 天体の系での法線
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vP = position * vec3(1.0, uPolar, 1.0);
    vN = normalize(position * vec3(1.0, 1.0 / uPolar, 1.0));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${LOGDEPTH_VERT}
  }
`;

// 太陽の円盤のうち、球 occ（xyz = 中心、w = 半径）に隠されていない割合
const SHADOW_GLSL = /* glsl */`
  float sunVisible(vec3 P, vec3 S, float rs, vec4 occ) {
    if (occ.w <= 0.0) return 1.0;
    vec3 toS = S - P, toO = occ.xyz - P;
    float ds = length(toS), dO = length(toO);
    float along = dot(toO, toS);
    if (along <= 0.0 || dO > ds) return 1.0;
    float aS = asin(clamp(rs / ds, 0.0, 1.0)), aO = asin(clamp(occ.w / dO, 0.0, 1.0));
    float sep = atan(length(cross(toS, toO)), along);
    float lo = abs(aO - aS), hi = aO + aS;
    if (sep >= hi) return 1.0;
    float deep = aO >= aS ? 0.0 : 1.0 - (aO * aO) / (aS * aS);
    return mix(deep, 1.0, smoothstep(0.0, 1.0, (sep - lo) / max(hi - lo, 1e-9)));
  }
`;

const BODY_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${SHADOW_GLSL}
  uniform sampler2D uMap; uniform float uHasMap; uniform vec3 uColor;
  uniform vec3 uSunDir;          // 太陽への向き（単位ベクトル）
  uniform vec3 uSunPos;          // 太陽の位置（赤道半径の単位）
  uniform float uSunRad;         // 太陽の半径（同上）
  uniform vec4 uOcc;             // 影を落とす球（無ければ w = 0）
  uniform vec3 uCamPos;          // カメラの位置（同上）
  uniform float uAmbient;        // 夜側の最低限の明るさ
  uniform float uAirless;        // 1 = 大気の無い天体の反射則
  uniform float uLimb;           // 縁の減光（ガス惑星）
  uniform vec3 uAtmoColor; uniform float uAtmo;
  uniform float uPolar;
  #ifdef RINGS
    uniform sampler2D uRingMap; uniform float uHasRing; uniform float uRingInner; uniform float uRingOuter;
  #endif
  #ifdef EARTH
    uniform sampler2D uNight; uniform float uHasNight;
    uniform sampler2D uClouds; uniform float uHasClouds; uniform float uCloudShift; uniform float uCloudDetail; uniform vec2 uCloudClock;
    uniform vec3 uMoonDir;         // 月への向き（地球の系の単位ベクトル）
    uniform vec3 uMoonLight;       // 月明かりの強さ（見た目のための持ち上げ込み。CPU 側の MOON_LIFT を参照）
    // 雲の細部（低い軌道から見下ろす時だけ）。雲の画像は 1 画素が 約 20 km で、高度 400 km から見ると輪郭の無い
    // 白いにじみになる。そこで、画像の濃さを、細かい模様（数 km〜数十 km の値ノイズの重ね合わせ）で削って、
    // 雲の縁とすき間を作る。どこに雲があるかは画像のまま。細かい形は見せかけで、実際の雲の形ではない
    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }
    float vnoise(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
        mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
        f.z);
    }
    // footprint: 1 画素が、いちばん粗い模様の何個ぶんに当たるか。画素より細かくなった段は、平均の値（0.5）に置き換える
    // （そのままだと、遠い所・地平線の近くで、模様がちらつく）
    // 戻り値: x = 5 段の重ね合わせ（0〜1、平均 0.5）、y = 粗い 3 段だけ、z = 消さずに残った段の割合（0〜1）
    // 細かい段ほど弱くする割合は 0.58（半分ずつより細部が残り、雲の縁がちぎれて見える）
    //
    // 時間とともに変わる: 模様を引く場所を、段ごとに違う向き・違う速さで、時刻に比例してずらす（uCloudClock.x = 時間）。
    // 粗い段は 1 時間に 約 1 個ぶん（雲のかたまりが流れる速さ）、細かい段ほど速く動くので、雲は流れながら、
    // 縁から湧いたり消えたりして形を変える。乱数を毎回引くのではなく、時刻から決まる模様なので、同じ日時なら同じ雲になる
    vec3 cloudNoise(vec3 p, float footprint) {
      float a = 1.0, total = 0.0, s = 0.0, s3 = 0.0, kept = 0.0, rate = 1.1;
      vec3 dir = vec3(0.8, 0.27, 0.53);
      for (int k = 0; k < 5; k++) {
        float keep = 1.0 - smoothstep(0.3, 0.8, footprint);
        s += a * mix(0.5, vnoise(p + dir * (uCloudClock.x * rate)), keep);
        kept += a * keep; total += a;
        if (k == 2) s3 = s / total;
        p = p * 2.07 + 13.7; footprint *= 2.07; a *= 0.58;
        dir = dir.yzx * vec3(1.0, -1.0, 1.0); rate *= 1.5;
      }
      return vec3(s / total, s3, kept / total);
    }
    // 粗い 3 段だけ（cloudNoise の y・z と同じ値）。戻り値: x = 重ね合わせ、y = 消さずに残った段の割合
    vec2 cloudNoise3(vec3 p, float footprint) {
      float a = 1.0, total = 0.0, s = 0.0, kept = 0.0, rate = 1.1;
      vec3 dir = vec3(0.8, 0.27, 0.53);
      for (int k = 0; k < 3; k++) {
        float keep = 1.0 - smoothstep(0.3, 0.8, footprint);
        s += a * mix(0.5, vnoise(p + dir * (uCloudClock.x * rate)), keep);
        kept += a * keep; total += a;
        p = p * 2.07 + 13.7; footprint *= 2.07; a *= 0.58;
        dir = dir.yzx * vec3(1.0, -1.0, 1.0); rate *= 1.5;
      }
      return vec2(s / total, kept / total);
    }
    // 画像の濃さ base（0〜1）を「その場所が雲に覆われる割合」と読み、模様の値 nx が濃さより小さい所だけに雲を置く
    // （淡い所はちぎれた小さな雲に、濃い所はすき間のある厚い雲になり、ならした量は元の画像とほぼ同じ）
    float cloudCover(float base, float nx) {
      float nn = clamp((nx - 0.5) * 2.6 + 0.5, 0.0, 1.0);
      return smoothstep(-0.12, 0.28, base * 1.2 - nn) * mix(0.8, 1.0, base);
    }
    // 雲の量の、大きなむら（1,500 km ほどの広がりで、数日かけて入れ替わる。uCloudClock.y = 日）。雲の画像は 1 枚きりなので、
    // そのままだと、何日たっても同じ所に同じ雲がある。場所ごとに、雲の濃さを 0.65〜1.35 倍の間でゆっくり増減させる
    float cloudWeather(vec3 n) {
      vec3 drift = vec3(0.6, 0.2, -0.45) * (uCloudClock.y * 0.16);
      float big = 0.65 * vnoise(n * 4.0 + drift) + 0.35 * vnoise(n * 9.0 + 7.3 - drift.zxy * 1.7);
      return 0.3 + 1.4 * big;
    }
  #endif
  #ifdef EARTH
    // 地表の細部（低い所から見下ろす時だけ。ISS・アルテミス II・降下帯）。8K の画像でも 1 画素が 約 5 km で、高度 400 km
    // から見ると、そのままの読み方（線形の補間）では、海岸線も陸の模様もぼやける。どこに何があるかは画像のままにして、
    //  1. 画像を、線形より鋭い補間（Catmull-Rom の 3 次）で読む（画素のあいだの形を、両隣の傾きから作る）
    //  2. 海岸: 陸と海の混ざった画素を、まわりの画素から「陸の色」と「海の色」に分け、混ざりの割合が半分の所で
    //     くっきり塗り分ける（境目の位置は画像のまま。1 画素より細かい凹凸だけを、模様で足す）
    //  3. 陸: 1 画素より細かい明るさのむらを、平均が変わらないように重ねる（まわりの画素の差が大きい所ほど強く）
    // 細かい形（2 の凹凸と 3 のむら）は見せかけで、実際の地形ではない。画面の 1 画素が画像の 1 画素より大きい所（遠い所・
    // 地平線の近く）では、どれも元の読み方に戻る（ちらつかないように）
    uniform float uSurfDetail;     // 0〜1（地心からの距離で決める。CPU 側）
    uniform vec2 uMapSize;         // 昼の画像の大きさ [画素]
    uniform vec2 uNightSize;       // 夜の画像の大きさ [画素]
    vec3 sampleSharp(sampler2D tex, vec2 uv, vec2 size, float lod) {
      // Catmull-Rom を、線形の補間 9 回の重ね合わせで読む（16 回読む代わり）
      vec2 sp = uv * size, t1 = floor(sp - 0.5) + 0.5, f = sp - t1;
      vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
      vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
      vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
      vec2 w3 = f * f * (-0.5 + 0.5 * f);
      vec2 w12 = w1 + w2;
      vec2 p0 = (t1 - 1.0) / size, p3 = (t1 + 2.0) / size, p12 = (t1 + w2 / w12) / size;
      vec3 c = texture2DLodEXT(tex, vec2(p0.x, p0.y), lod).rgb * w0.x * w0.y
             + texture2DLodEXT(tex, vec2(p12.x, p0.y), lod).rgb * w12.x * w0.y
             + texture2DLodEXT(tex, vec2(p3.x, p0.y), lod).rgb * w3.x * w0.y
             + texture2DLodEXT(tex, vec2(p0.x, p12.y), lod).rgb * w0.x * w12.y
             + texture2DLodEXT(tex, vec2(p12.x, p12.y), lod).rgb * w12.x * w12.y
             + texture2DLodEXT(tex, vec2(p3.x, p12.y), lod).rgb * w3.x * w12.y
             + texture2DLodEXT(tex, vec2(p0.x, p3.y), lod).rgb * w0.x * w3.y
             + texture2DLodEXT(tex, vec2(p12.x, p3.y), lod).rgb * w12.x * w3.y
             + texture2DLodEXT(tex, vec2(p3.x, p3.y), lod).rgb * w3.x * w3.y;
      return max(c, 0.0);     // 3 次の補間は、くっきりした境目の脇でわずかに負へ振れる
    }
    // 3 次の B スプラインで読む（線形の補間 4 回の重ね合わせ）。重みが負にならないので、暗い背景の上の明るい点（街の灯り）の
    // まわりに暗い輪ができない（Catmull-Rom は行き過ぎて輪ができる）。拡大した点は、四角ではなく丸いにじみになる
    vec3 sampleSmooth(sampler2D tex, vec2 uv, vec2 size, float lod) {
      vec2 sp = uv * size - 0.5, i = floor(sp), f = sp - i, f2 = f * f, f3 = f2 * f;
      vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
      vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, w3 = f3 / 6.0;
      vec2 g0 = w0 + w1, g1 = w2 + w3;
      vec2 h0 = (i - 0.5 + w1 / g0) / size, h1 = (i + 1.5 + w3 / g1) / size;
      return g0.y * (g0.x * texture2DLodEXT(tex, vec2(h0.x, h0.y), lod).rgb + g1.x * texture2DLodEXT(tex, vec2(h1.x, h0.y), lod).rgb)
           + g1.y * (g0.x * texture2DLodEXT(tex, vec2(h0.x, h1.y), lod).rgb + g1.x * texture2DLodEXT(tex, vec2(h1.x, h1.y), lod).rgb);
    }
    // 海らしさ（青が赤・緑より勝っている所）。下の海の照り返しと同じ決め方
    float wetness(vec3 c) { return smoothstep(0.0, 0.07, c.b - max(c.r, c.g)); }
    // 1 画素より細かい陸の模様を、同じ画像を縮めて敷いたものの「細かい明暗だけ」（明るさの高い周波数の成分）から取る。
    // 地形は大きさによらず似た形を繰り返す（尾根・谷・川の枝分かれ）ので、値ノイズの丸いむらより、地表らしい筋になる。
    // 縮めた画像は、南北は折り返して敷く（折り目は極の氷の上に来るので、目立たない）。東西は繰り返すが、画像の東西の端
    // （日付変更線）は少し食い違っていて、細かい明暗だけを取ると、継ぎ目が縮めた枚数ぶんの直線になって見える。そこで、
    // 半周期ずらした 2 枚を、それぞれの継ぎ目で重みが 0 になるように混ぜる
    float hpAt(sampler2D tex, vec2 s, float lod) {
      // 南北は、極の氷を除いた緯度 約 ±54° の帯だけを折り返して敷く（全部を敷くと、縮めた各枚の極の明るい氷の帯の縁が、
      // 細かい明暗として、敷いた周期（いちばん細かい段で 約 490 km）ごとの東西に長い明るい縞になり、陸の上に並んで見えた）
      vec2 u = vec2(s.x, 0.2 + 0.6 * (1.0 - abs(fract(s.y * 0.5) * 2.0 - 1.0)));
      vec3 lw = vec3(0.333);
      return dot(texture2DLodEXT(tex, u, lod).rgb, lw) - dot(texture2DLodEXT(tex, u, lod + 2.5).rgb, lw);
    }
    float detailHP(sampler2D tex, vec2 uv, float k, vec2 off, float tpp) {
      vec2 s = uv * k + off;
      float lod = max(log2(max(tpp * k, 1e-4)), 0.0);     // 縮めて敷いた画像の、画面の 1 画素に当たる段（拡大の時は 0）
      float wa = sin(3.14159265 * fract(s.x)); wa *= wa;  // 1 枚目の継ぎ目（s.x が整数）で 0
      float a = hpAt(tex, s, lod), b = hpAt(tex, s + vec2(0.5, 0.29), lod);
      return (a * wa + b * (1.0 - wa)) / sqrt(wa * wa + (1.0 - wa) * (1.0 - wa));   // 混ぜて弱まる分を戻す
    }
    // 1 画素より細かい模様（平均 0、だいたい ±0.5）。fp は、画面の 1 画素がいちばん粗い段の何個ぶんか。画素より細かくなった段は消す
    float subTexel(vec3 p, float fp) {
      float s = 0.0, a = 0.5;
      for (int k = 0; k < 4; k++) {
        s += a * (vnoise(p) - 0.5) * (1.0 - smoothstep(0.3, 0.8, fp));
        p = p * 2.03 + 7.1; fp *= 2.03; a *= 0.55;
      }
      return s * 1.6;
    }
  #endif
  #ifdef MOON
    uniform float uBump;
  #endif
  varying vec3 vP; varying vec3 vN; varying vec2 vUv;

  void main() {
    ${LOGDEPTH_FRAG}
    vec3 N = normalize(vN);
    vec3 L = uSunDir;
    vec3 V = normalize(uCamPos - vP);
    vec3 albedo = mix(uColor, texture2D(uMap, vUv).rgb, uHasMap);
    #ifdef EARTH
      // 地表の細部（上の sampleSharp・wetness・subTexel の説明）。画面の上の微分は、分岐の外で取る
      vec2 texel = vUv * uMapSize;
      float tpp = max(length(dFdx(texel)), length(dFdy(texel)));   // 画面の 1 画素が、画像の何画素ぶんか
      vec3 qs = normalize(vP) * 2600.0;                             // いちばん粗い段が 約 2.5 km（画像の 1 画素の半分ほど）
      float fpS = length(fwidth(qs));
      float mag = uHasMap > 0.5 ? uSurfDetail * (1.0 - smoothstep(0.8, 1.6, tpp)) : 0.0;
      // 効かない所（遠い・地平線の近く）は読まない。分岐の中の読み出しは、どれも段（LOD）を明示する（暗黙の微分を使わない）
      if (mag > 0.0) {
        float lod0 = max(log2(max(tpp, 1e-4)), 0.0);
        // 3 次の補間に、画像そのものの輪郭の強調（アンシャープマスク: ぼかした画像との差を足す）を重ねる。強めるのは画像に
        // ある明暗だけなので、地形の位置は変わらない
        vec3 cb = sampleSharp(uMap, vUv, uMapSize, lod0);
        vec3 cs = max(cb + (cb - texture2DLodEXT(uMap, vUv, lod0 + 1.5).rgb) * 0.55, 0.0);
        vec2 tx = 1.0 / uMapSize;
        vec3 c1 = texture2DLodEXT(uMap, vUv + vec2(tx.x, 0.0), lod0).rgb, c2 = texture2DLodEXT(uMap, vUv - vec2(tx.x, 0.0), lod0).rgb;
        vec3 c3 = texture2DLodEXT(uMap, vUv + vec2(0.0, tx.y), lod0).rgb, c4 = texture2DLodEXT(uMap, vUv - vec2(0.0, tx.y), lod0).rgb;
        // まわりのうち、いちばん陸らしい色といちばん海らしい色（境目の位置は、強調する前の補間 cb で決める。強調の
        // 行き過ぎで、画像に無い境目を作らないように）
        vec3 land = cb, sea = cb;
        float wl = wetness(cb), ws = wl;
        float w1 = wetness(c1), w2 = wetness(c2), w3 = wetness(c3), w4 = wetness(c4);
        if (w1 < wl) { wl = w1; land = c1; } if (w1 > ws) { ws = w1; sea = c1; }
        if (w2 < wl) { wl = w2; land = c2; } if (w2 > ws) { ws = w2; sea = c2; }
        if (w3 < wl) { wl = w3; land = c3; } if (w3 > ws) { ws = w3; sea = c3; }
        if (w4 < wl) { wl = w4; land = c4; } if (w4 > ws) { ws = w4; sea = c4; }
        // 海岸: 混ざりの割合 f（陸 0 〜 海 1。補間の上では位置に比例する）が半分の所で塗り分ける。境目は、画素の半分ほどまでの
        // 細かな凹凸で揺らす。縁のぼかしは画面の 1 画素ぶん（ぎざぎざにしない）
        vec3 dc = sea - land;
        float f = clamp(dot(cb - land, dc) / max(dot(dc, dc), 1e-5), 0.0, 1.0);
        float aa = clamp(tpp * 0.6, 0.03, 0.5);
        vec3 coast = mix(land, sea, smoothstep(0.5 - aa, 0.5 + aa, f + subTexel(qs, fpS) * 0.45));
        vec3 col = mix(cs, coast, smoothstep(0.35, 0.7, ws - wl));
        // 陸のむら: まわりの画素の明るさの差が大きい所（山・川・畑の入り組んだ所）ほど強く。海と氷・雪の平らな所は弱く
        // 縮める倍率は整数（地球を一周した所で、敷いた模様がつながる）
        float dry = 1.0 - wetness(col);
        if (dry > 0.01) {
          vec3 lw = vec3(0.333);
          float lc = dot(col, lw);
          float contrast = max(max(abs(dot(c1, lw) - lc), abs(dot(c2, lw) - lc)), max(abs(dot(c3, lw) - lc), abs(dot(c4, lw) - lc)));
          float hp = 0.7 * clamp(detailHP(uMap, vUv, 4.0, vec2(0.13, 0.77), tpp), -0.12, 0.12)
                   + clamp(detailHP(uMap, vUv, 13.0, vec2(0.37, 0.11), tpp), -0.12, 0.12)
                   + 0.6 * clamp(detailHP(uMap, vUv, 41.0, vec2(0.71, 0.53), tpp), -0.12, 0.12);
          // 暗くしすぎない（明るさの倍率に下限。黒い点や負の色を作らない）
          col *= max(1.0 + hp * dry * clamp(2.5 + contrast * 14.0, 2.5, 5.5), 0.35);
        }
        albedo = mix(albedo, col, mag);
      }
    #endif

    #ifdef MOON
      // 月面の起伏: 明るさの勾配を高さの勾配に見立てて法線を傾ける（近くで見た時に、欠け際のクレーターが浮き出る）。
      // 標高のデータではなく、見せかけ。球としての向き（傾ける前の法線）も取っておく: 傾けた法線だけで明るさを
      // 決めると、夜の側でも、傾きがたまたま太陽を向いた所（クレーターの縁）が光ってしまう
      float terminator = dot(N, L);
      vec2 px = vec2(1.0 / 4096.0, 1.0 / 2048.0);
      float hx = dot(texture2D(uMap, vUv + vec2(px.x, 0.0)).rgb - texture2D(uMap, vUv - vec2(px.x, 0.0)).rgb, vec3(0.333));
      float hy = dot(texture2D(uMap, vUv + vec2(0.0, px.y)).rgb - texture2D(uMap, vUv - vec2(0.0, px.y)).rgb, vec3(0.333));
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), N) + vec3(1e-6, 0.0, 0.0));
      vec3 north = cross(N, east);
      N = normalize(N - (east * hx + north * hy) * uBump * uHasMap);
    #endif

    float ndl = dot(N, L);
    float ndv = max(dot(N, V), 0.0);

    // 太陽がどれだけ見えているか（日食・月食の影）
    float vis = sunVisible(vP, uSunPos, uSunRad, uOcc);

    #ifdef RINGS
      // 環の影: この点から太陽へ向かう光線が、赤道面（y = 0）を環の範囲で横切れば、環の濃さだけ暗くなる
      if (uHasRing > 0.5 && L.y * vP.y < 0.0) {
        float t = -vP.y / L.y;
        float rho = length((vP + L * t).xz);
        float u = (rho - uRingInner) / (uRingOuter - uRingInner);
        if (u > 0.0 && u < 1.0) vis *= 1.0 - 0.92 * texture2D(uRingMap, vec2(u, 0.5)).a;
      }
    #endif

    // 拡散反射。大気のある天体は昼夜の境をやわらかく（薄明）。大気の無い天体は Lommel–Seeliger 則（満月の縁が暗くならない）
    float lambert = max(ndl, 0.0);
    float soft = smoothstep(-0.06, 0.18, ndl) * mix(0.55, 1.0, lambert);
    float seeliger = ndl > 0.0 ? 2.0 * ndl / (ndl + ndv + 1e-4) : 0.0;
    float diff = mix(mix(lambert, soft, clamp(uAtmo * 1.5, 0.0, 1.0)), min(seeliger, 1.3), uAirless);
    diff *= mix(1.0, pow(ndv, 0.45), uLimb);
    #ifdef MOON
      // 夜の側は暗いまま。起伏が光を受けるのは、欠け際のごく近くだけ（数 km の山の頂でも、欠け際から 4° ほどまで）
      diff *= smoothstep(-0.05, 0.07, terminator);
    #endif

    vec3 col;
    #ifdef EARTH
      // 雲（自転とは別に、ゆっくり流れる）。雲は地表を白く覆い、太陽の側へずらした位置の雲が地表に影を落とす
      vec2 cuv = vec2(vUv.x + uCloudShift, vUv.y);
      float cloud = texture2D(uClouds, cuv).r * uHasClouds;
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), N) + vec3(1e-6, 0.0, 0.0));
      vec3 north = cross(N, east);
      vec2 toSun = vec2(dot(L, east), dot(L, north));
      vec3 nP = normalize(vP);
      vec3 sunT = east * toSun.x + north * toSun.y;   // 太陽の向きの、地面に沿った成分（長さ = 太陽の天頂角の sin）

      // 雲の影: 地表のこの点に影を落とす雲は、太陽の側へずらした所にある。その所の雲の濃さを、雲そのものと
      // 同じ作り方（画像 × 大きなむら × 細部の模様）で読む。ずらす量（赤道半径の単位）は、
      //  - 遠くから（細部なし）: 64 km × sin(天頂角)。雲の画像の 1 画素（約 20 km）より大きくずらさないと
      //    影が雲の真下に隠れて見えないので、高さを誇張した見せかけ（以前からの描き方のまま）
      //  - 近くから（細部あり）: 雲の高さ × tan(天頂角)（= 高さ ÷ 太陽の高度の正接）。高さは 4 km とする
      //    （低い雲の頂 1〜2 km と、前線の厚い雲の 10 km 前後の間の目安。測った値ではない）。真昼は影が雲のすぐ脇に、
      //    朝夕は長く伸びる（高度 30° で 約 7 km、10° で 約 23 km）。太陽の高度 約 4.6° より下では伸ばさない
      //    （cos を 0.08 で切る。0 で割らない。いちばん長くて 約 50 km）
      // 地心から 1.6〜1.15 半径の間で、2 つの間をなだらかに移す（uCloudDetail）
      float cosZ = max(ndl, 0.08);
      vec3 off = sunT * mix(0.01, 0.000627 / cosZ, uCloudDetail);
      float cosLat = max(length(nP.xz), 0.05);        // 経度の 1 度が短くなる分（極の近くでも 0 で割らない）
      vec2 suv = cuv + vec2(dot(off, east) / (6.28318 * cosLat), dot(off, north) / 3.14159);
      float shadow = texture2D(uClouds, suv).r * uHasClouds;   // 画像を読むのは、分岐の外で（画面の上の微分が要る）

      // 大きなむらは、雲か影のある所でだけ計算する（1,500 km ほどの広がりなので、影の側も同じ値を使う）
      float weather = cloud > 0.004 || shadow > 0.004 ? cloudWeather(nP) : 1.0;
      if (cloud > 0.004) cloud = min(1.0, cloud * weather);
      if (shadow > 0.004) shadow = min(1.0, shadow * weather);
      vec3 q = nP * 200.0;                            // いちばん粗い模様の 1 つが 約 32 km（いちばん細かい段は 約 1.7 km）
      float footprint = length(fwidth(q));            // 画面の上の微分は、分岐の外で取る
      float cloudShade = 1.0;
      if (uCloudDetail > 0.0 && cloud > 0.004) {
        vec3 n = cloudNoise(q, footprint);
        float w = uCloudDetail * n.z;                 // 模様が画素より細かい所（遠く・地平線の近く）では、元の画像のまま
        float c2 = cloudCover(cloud, n.x);
        // 雲の上の明暗: 太陽の側へ少しずらした所の模様と比べて、盛り上がりの太陽の側を明るく、反対の側を暗くする
        float nb = cloudNoise3(q + sunT * 0.5, footprint).x;
        cloudShade = mix(1.0, clamp(1.0 + (n.y - nb) * 3.5, 0.62, 1.12), w);
        cloud = mix(cloud, c2, w);
      }
      // 影の側の細部は、粗い 3 段だけ（ノイズの呼び出しを 5 回から 3 回に。細かい 2 段は 約 3.6 km・1.7 km で、
      // 影の縁の細かなぎざぎざにしか効かない）。太陽が地平線の下の所では影が見えないので、計算しない
      if (uCloudDetail > 0.0 && shadow > 0.004 && ndl > 0.0) {
        vec2 ns = cloudNoise3(q + off * 200.0, footprint);
        shadow = mix(shadow, cloudCover(shadow, ns.x), uCloudDetail * ns.y);
      }
      // 海: 青が勝っていて暗い所。太陽の照り返し（鏡面反射）は海にだけ出る
      float ocean = smoothstep(0.0, 0.07, albedo.b - max(albedo.r, albedo.g)) * (1.0 - cloud);
      vec3 H = normalize(L + V + vec3(1e-6, 0.0, 0.0));     // 太陽の真反対を見ている時に、長さ 0 のベクトルを正規化しない
      float spec = pow(max(dot(N, H), 0.0), 220.0) * 1.3 + pow(max(dot(N, H), 0.0), 28.0) * 0.07;
      // 影の濃さ: 遠くからは控えめに（以前のまま）。近くでは、直射を遮られた所に空の散乱光だけが届く分、少し濃く
      // （海の上は、見下ろす向きの大気の散乱光が重なるので、真っ黒にはしない）
      vec3 surface = albedo * (1.0 - mix(0.45, 0.6, uCloudDetail) * shadow * (1.0 - cloud));
      surface = mix(surface, vec3(0.96) * cloudShade, cloud * 0.92);
      col = surface * diff * vis + vec3(1.0, 0.95, 0.85) * spec * ocean * step(0.0, ndl) * vis;
      // 大気: 昼の側の縁ほど青く霞む。昼夜の境は橙色（朝焼け・夕焼けの帯）
      // （累乗の底は 0 以上に切る。法線と視線が同じ向きの所では、内積が丸めで 1 をわずかに超え、底が負になる。
      //   負の数の累乗は、実機の GPU では NaN になり、光のにじみの計算で四角いブロックに広がって、ちらつく）
      float rim = pow(max(1.0 - ndv, 0.0), 2.6);
      vec3 airCol = mix(vec3(1.0, 0.42, 0.18), uAtmoColor, smoothstep(-0.02, 0.28, ndl));
      col = mix(col, airCol * smoothstep(-0.12, 0.22, ndl) * vis, clamp(rim * 0.75 + 0.06, 0.0, 1.0) * uAtmo);
      // 夜景: 太陽の裏側ほど強く。雲（細部つきの形）の下では、街の灯りの点は隠れ、雲の中で散らされた
      // ぼんやりした明かりだけが透ける（画像の縮小版 = ミップマップを 3 段粗く読んで、にじんだ光にする）
      float night = clamp(smoothstep(0.08, -0.12, ndl) + (1.0 - vis) * step(0.0, ndl), 0.0, 1.0);
      vec3 nl = texture2D(uNight, vUv).rgb;
      // 低い軌道から（地表の細部と同じ所だけ）は、灯りを 3 次の B スプラインで読む（線形の補間では、拡大した画素が四角くにじむ。
      // Catmull-Rom では、暗い背景の上の灯りのまわりに暗い輪ができた）
      if (mag > 0.0 && night > 0.0) {
        float tppN = tpp * uNightSize.x / uMapSize.x;
        nl = mix(nl, sampleSmooth(uNight, vUv, uNightSize, max(log2(max(tppN, 1e-4)), 0.0)), mag);
      }
      vec3 lights = nl * (1.0 - 0.9 * cloud) + texture2D(uNight, vUv, 3.0).rgb * (0.22 * cloud);
      col += lights * uHasNight * night * 1.3;
      col += albedo * uAmbient * (1.0 - cloud) + vec3(uAmbient) * cloud;
      // 月明かり: 月の向きから、夜の側の雲と地表を照らす（拡散反射）。海には月の照り返しも出る。
      // 強さ（uMoonLight）は満ち欠け・距離・月食から CPU 側で決める（満月で太陽の 約 40 万分の 1 に、見た目のための
      // 持ち上げを掛けた値。sky.js の MOON_LIFT）。持ち上げは「暗さに慣れた目」の見立てなので、太陽の光が無い所
      // （夜の側・日食の影）にだけ足す。色の青みも見た目のため（暗い所では色が青く感じられる。月の光そのものは
      // 太陽の光とほぼ同じ色）
      if (night > 0.0 && uMoonLight.r > 0.0) {
        float ndm = dot(N, uMoonDir);
        vec3 moonCol = vec3(0.72, 0.84, 1.0) * (uMoonLight * night);
        col += mix(albedo, vec3(0.96), cloud * 0.92) * moonCol * max(ndm, 0.0);
        vec3 Hm = normalize(uMoonDir + V + vec3(1e-6, 0.0, 0.0));
        float hm = max(dot(N, Hm), 0.0);
        col += moonCol * (pow(hm, 220.0) * 1.3 + pow(hm, 28.0) * 0.07) * ocean * step(0.0, ndm);
      }
    #else
      col = albedo * diff * vis + albedo * uAmbient;
      #ifdef MOON
        // 月食: 地球の大気で曲げられた赤い光が、本影の中の月を銅色に染める
        col += albedo * vec3(0.55, 0.13, 0.04) * (1.0 - vis) * max(ndl, 0.0) * 0.42;
      #endif
      // 大気のある惑星: 昼の側の縁を、大気の色でほんのり霞ませる
      float rim = pow(max(1.0 - ndv, 0.0), 3.0);
      col = mix(col, uAtmoColor * smoothstep(-0.05, 0.3, ndl) * vis, rim * 0.5 * uAtmo);
    #endif
    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * 目の高さ h [m] での、地球の大気の殻の濃さ（0〜1）。低い所の空は SkyDome と地面が描くので、殻は 90 km から上で
 * 少しずつ現れる（1 つの高さで切り替えると、上昇の途中で空が一瞬で明るくなる）
 */
export function airShell(h) {
  const t = Math.min(1, Math.max(0, (h - 9e4) / 11e4));
  return t * t * (3 - 2 * t);
}

// 大気の殻（本体より少し大きい球の裏面）。視線が天体の縁をかすめる所ほど明るい光の輪になる
const ATMO_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform vec3 uSunDir; uniform vec3 uCamPos; uniform vec3 uAtmoColor; uniform float uAtmo; uniform float uHeight; uniform float uPolar;
  varying vec3 vP;
  void main() {
    ${LOGDEPTH_FRAG}
    // 扁平な天体は、極方向を引き伸ばして球に直してから計算する
    vec3 s = vec3(1.0, 1.0 / uPolar, 1.0);
    vec3 C = uCamPos * s, P = vP * s;
    vec3 dir = normalize(P - C);
    float tca = -dot(C, dir);
    float d = sqrt(max(dot(C, C) - tca * tca, 0.0));
    // 視線が地表からどれだけ離れて通るか。0 より下（視線が本体に当たる）は 0 として描く: そこは本体の絵が手前に
    // あって隠すが、本体は多角形なので、縁では計算上の球よりわずかに内側になる。捨てると、その隙間に背景の黒が
    // のぞいて、縁に沿った破線に見える（低い軌道から地平線を見ると目立つ）
    // カメラが殻の中にいて水平より上を向く時（tca < 0）は、視線はカメラから離れるほど高くなるので、カメラの高さを使う
    bool rising = tca <= 0.0;
    float sh = uHeight * 0.28, h = max((rising ? length(C) : d) - 1.0, 0.0);
    float glow = exp(-h / sh) * (1.0 - smoothstep(uHeight * 0.6, uHeight, h));
    // 縁をかすめる道のり全部のうち、カメラより先にある空気の割合。濃さが高さで指数的に減る空気では、道のりに沿って
    // 正規分布（幅 √(2 d sh)）になるので、その積分（erfc）。遠くからは 1、水平で 1/2、上を向くほど 0 へ近づく
    float x = abs(tca) / sqrt(2.0 * max(d, 0.5) * sh);
    float tail = 1.1284 / (x + sqrt(x * x + 1.1284 * 1.1284));   // exp(x²) erfc(x) の近似
    glow *= rising ? 0.5 * tail : 1.0 - 0.5 * tail * exp(-x * x);
    vec3 Q = normalize(C + dir * max(tca, 0.0));    // 視線が最も近づく点（縁。殻の中から上を向く時はカメラの所）
    float sun = dot(Q, normalize(uSunDir * s));
    float lit = smoothstep(-0.28, 0.25, sun);
    vec3 col = mix(vec3(1.0, 0.45, 0.2), uAtmoColor, smoothstep(-0.1, 0.35, sun));
    gl_FragColor = vec4(col * glow * lit * uAtmo * 0.9, 1.0);
  }
`;

const RING_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  attribute float aU;
  varying float vU; varying vec3 vP;
  void main() {
    vU = aU; vP = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${LOGDEPTH_VERT}
  }
`;
const RING_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform sampler2D uRingMap; uniform float uHasRing; uniform vec3 uColor;
  uniform vec3 uSunDir; uniform vec3 uCamPos; uniform float uPolar;
  varying float vU; varying vec3 vP;
  void main() {
    ${LOGDEPTH_FRAG}
    vec4 tex = texture2D(uRingMap, vec2(vU, 0.5));
    // 画像が読めない時の代わり: 主な環と間隙をそれらしく
    float band = smoothstep(0.06, 0.1, vU) * (1.0 - smoothstep(0.93, 0.94, vU)) * (1.0 - 0.9 * smoothstep(0.665, 0.672, vU) * (1.0 - smoothstep(0.695, 0.702, vU)));
    vec4 fall = vec4(uColor * (0.75 + 0.25 * sin(vU * 180.0)), band * (0.35 + 0.5 * smoothstep(0.3, 0.34, vU)));
    tex = mix(fall, tex, uHasRing);
    vec3 L = uSunDir;
    vec3 V = normalize(uCamPos - vP);
    // 本体の影: この点から太陽へ向かう光線が本体（極方向を引き伸ばして球に直す）に当たるか
    vec3 s = vec3(1.0, 1.0 / uPolar, 1.0);
    vec3 Ls = normalize(L * s);
    float b = dot(vP, Ls);
    float d = sqrt(max(dot(vP, vP) - b * b, 0.0));
    float shadow = b < 0.0 ? 1.0 - smoothstep(0.985, 1.015, d) : 0.0;
    // 視線が環を斜めに通るほど、粒の重なりで濃く見える
    float a = 1.0 - pow(1.0 - tex.a, 1.0 / max(abs(V.y), 0.12));
    // 太陽と同じ側から見れば反射光、反対側から見れば透過光（濃い環ほど暗く、薄い環が光る）
    float sameSide = step(0.0, L.y * V.y);
    float sunH = abs(L.y);
    float reflect_ = 0.25 + 0.75 * smoothstep(0.0, 0.3, sunH);
    float through = 3.2 * tex.a * (1.0 - tex.a) * (0.3 + 0.7 * smoothstep(0.0, 0.3, sunH));
    float light = mix(through, reflect_, sameSide) * (1.0 - 0.96 * shadow) + 0.012;
    gl_FragColor = vec4(tex.rgb * light * 1.15, a);
  }
`;

const SUN_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform sampler2D uMap; uniform float uHasMap; uniform vec3 uCamPos; uniform float uTime; uniform float uGain;
  varying vec3 vP; varying vec3 vN; varying vec2 vUv;
  void main() {
    ${LOGDEPTH_FRAG}
    vec3 N = normalize(vN);
    float ndv = max(dot(N, normalize(uCamPos - vP)), 0.0);
    // 粒状斑: 細かい模様がゆっくり沸き立つ
    float g1 = fbm(N * 9.0 + vec3(0.0, uTime * 0.05, 0.0));
    float g2 = fbm(N * 42.0 + vec3(uTime * 0.11, 0.0, uTime * 0.07));
    vec3 tex = mix(vec3(1.0, 0.72, 0.36), texture2D(uMap, vUv + (g1 - 0.5) * 0.004).rgb * 1.5, uHasMap);
    float gran = 0.74 + 0.36 * g1 + 0.22 * (g2 - 0.5);
    // 周辺減光: 縁ほど暗く、赤く
    float limb = 0.32 + 0.68 * pow(ndv, 0.55);
    vec3 col = tex * gran * limb * mix(vec3(1.0, 0.55, 0.3), vec3(1.0), pow(ndv, 0.4));
    gl_FragColor = vec4(col * uGain, 1.0);
  }
`;

// コロナ: 太陽の中心を通る、常にカメラを向いた板に描く。板は太陽の球の中心を通るので、円盤の内側は球に隠れる
const CORONA_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  uniform float uSize;           // 板の半分の大きさ（太陽の半径の何倍か）
  varying vec2 vXY;
  void main() {
    vXY = position.xy * uSize;
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float r = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));   // 太陽の描画上の半径
    mv.xy += position.xy * uSize * r;
    gl_Position = projectionMatrix * mv;
    ${LOGDEPTH_VERT}
  }
`;
const CORONA_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform float uTime; uniform float uGain; uniform float uSize;
  varying vec2 vXY;
  void main() {
    ${LOGDEPTH_FRAG}
    float r = length(vXY);
    if (r < 0.98) discard;
    float ang = atan(vXY.y, vXY.x);
    // 放射状の流線（極より赤道の側に長く伸びる）
    vec3 q = vec3(cos(ang) * 2.2, sin(ang) * 2.2, uTime * 0.02);
    float streak = fbm(q * 2.0 + vec3(0.0, 0.0, r * 0.35));
    float fine = fbm(vec3(cos(ang) * 14.0, sin(ang) * 14.0, r * 1.5 - uTime * 0.03));
    float equatorial = 0.75 + 0.25 * cos(2.0 * ang);
    float x = max(r - 1.0, 0.0);
    float inner = exp(-x * 9.0) * 1.6;                                       // 彩層のすぐ外の明るい層
    float outer = pow(r, -3.2) * (0.35 + 0.9 * streak * equatorial) * (0.7 + 0.5 * fine);
    float edge = 1.0 - smoothstep(uSize * 0.55, uSize * 0.98, r);            // 板の端でなだらかに消す
    vec3 col = vec3(1.0, 0.93, 0.82) * (inner + outer) * edge;
    gl_FragColor = vec4(col * uGain, 1.0);
  }
`;

// 遠くの太陽の輝き: 画面上で一定の大きさの点。実スケールでは、太陽系全体を見る距離だと太陽は 1 画素に満たず、
// 球とコロナだけでは見えなくなる（実際には、どの惑星から見ても太陽はまぶしい点）。球の手前の面のすぐ外に置くので、
// 手前を横切る天体には隠される
const GLARE_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  uniform float uPx;
  void main() {
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float r = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));   // 太陽の描画上の半径
    mv.xyz -= normalize(mv.xyz) * r * 1.02;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uPx;
    ${LOGDEPTH_VERT}
  }
`;
const GLARE_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform float uGain;
  void main() {
    ${LOGDEPTH_FRAG}
    float d = 2.0 * length(gl_PointCoord - 0.5);
    if (d >= 1.0) discard;
    float core = exp(-d * d * 120.0);                 // 鋭い芯（ブルームがにじませる）
    float halo = pow(1.0 - d, 3.0) * 0.012;           // ごく淡い広がり
    gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * (core * 40.0 + halo * 40.0) * uGain, 1.0);
  }
`;

// ---------------------------------------------------------------------------
// 画像の読み込み（読めない時は null。天体は基本色で描く）
// ---------------------------------------------------------------------------
const loader = new THREE.TextureLoader();
function loadTexture(url, renderer, { srgb = true } = {}) {
  return new Promise(resolve => {
    loader.load(url, tex => {
      if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      tex.wrapS = THREE.RepeatWrapping;
      resolve(tex);
    }, undefined, () => resolve(null));
  });
}

const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
BLACK.needsUpdate = true;

// ---------------------------------------------------------------------------
export class Bodies {
  /** @param {import('./engine.js').Engine} engine */
  constructor(engine) {
    this.engine = engine;
    this.realScale = false;
    /** 天体ごとの入れ物（位置と大きさ）。position が天体の描画の位置 */
    this.groups = [];
    /** 天体ごとの、いまの描画上の赤道半径 */
    this.radius = new Float64Array(N);
    /** 地表の空と地面、ISS も同じコマの月明かりを使う（線形 RGB） */
    this.moonLight = new THREE.Vector3();
    this._oriented = [];      // 姿勢（クォータニオン）を持つ入れ物
    this._materials = [];     // 本体のマテリアル
    this._atmos = [];         // 大気の殻のマテリアル（無ければ null）
    this._ringMat = null;
    this._m = new Float64Array(9);
    this._texCache = new Map();
    this.hiRes = false;

    const sphere = new THREE.SphereGeometry(1, 128, 64);
    const sphereHi = new THREE.SphereGeometry(1, 360, 180);   // 地球と月（地表・フライバイで間近に見る）
    const renderer = engine.renderer;

    BODIES.forEach((b, i) => {
      const group = new THREE.Group();
      const oriented = new THREE.Group();
      group.add(oriented);
      engine.scene.add(group);
      this.groups.push(group);
      this._oriented.push(oriented);
      const polar = 1 - (b.flattening || 0);
      const color = new THREE.Color(b.color);

      let material;
      if (i === SUN) {
        material = new THREE.ShaderMaterial({
          vertexShader: BODY_VERT, fragmentShader: SUN_FRAG,
          uniforms: {
            uPolar: { value: 1 }, uMap: { value: BLACK }, uHasMap: { value: 0 }, uCamPos: { value: new THREE.Vector3() },
            uTime: { value: 0 }, uGain: { value: 9 },
          },
        });
        const corona = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
          vertexShader: CORONA_VERT, fragmentShader: CORONA_FRAG,
          uniforms: { uTime: { value: 0 }, uGain: { value: 1 }, uSize: { value: 9 } },
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        corona.frustumCulled = false;
        corona.renderOrder = 2;
        group.add(corona);
        this._corona = corona;
        // 遠くから見た太陽の輝き（実スケールで太陽が数画素より小さくなった時に、画面上で一定の大きさの光を足す）
        const glare = new THREE.Points(
          new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)),
          new THREE.ShaderMaterial({
            vertexShader: GLARE_VERT, fragmentShader: GLARE_FRAG,
            uniforms: { uPx: { value: 56 }, uGain: { value: 0 } },
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
          }));
        glare.frustumCulled = false;
        glare.renderOrder = 3;
        group.add(glare);
        this._glare = glare;
      } else {
        const defines = {};
        if (b.rings) defines.RINGS = 1;
        if (i === EARTH) defines.EARTH = 1;
        if (i === MOON) defines.MOON = 1;
        const a = b.atmosphere;
        material = new THREE.ShaderMaterial({
          vertexShader: BODY_VERT, fragmentShader: BODY_FRAG, defines,
          uniforms: {
            uPolar: { value: polar }, uMap: { value: BLACK }, uHasMap: { value: 0 }, uColor: { value: color },
            uSunDir: { value: new THREE.Vector3(1, 0, 0) }, uSunPos: { value: new THREE.Vector3(1e4, 0, 0) }, uSunRad: { value: 1 },
            uOcc: { value: new THREE.Vector4(0, 0, 0, 0) }, uCamPos: { value: new THREE.Vector3(0, 0, 10) },
            uAmbient: { value: 0.02 }, uAirless: { value: a ? 0 : 1 }, uLimb: { value: b.flattening > 0.01 ? 1 : 0 },
            uAtmoColor: { value: new THREE.Vector3(...(a ? a.color : [0, 0, 0])) }, uAtmo: { value: a ? a.strength : 0 },
            uRingMap: { value: BLACK }, uHasRing: { value: 0 },
            uRingInner: { value: b.rings ? b.rings.inner : 1 }, uRingOuter: { value: b.rings ? b.rings.outer : 2 },
            uNight: { value: BLACK }, uHasNight: { value: 0 }, uClouds: { value: BLACK }, uHasClouds: { value: 0 }, uCloudShift: { value: 0 }, uCloudDetail: { value: 0 }, uCloudClock: { value: new THREE.Vector2() },
            uSurfDetail: { value: 0 }, uMapSize: { value: new THREE.Vector2(2048, 1024) }, uNightSize: { value: new THREE.Vector2(2048, 1024) },
            uMoonDir: { value: new THREE.Vector3(1, 0, 0) }, uMoonLight: { value: this.moonLight },
            uBump: { value: 2.2 },
          },
        });
      }
      this._materials.push(material);
      const mesh = new THREE.Mesh(i === EARTH || i === MOON ? sphereHi : sphere, material);
      mesh.scale.set(1, polar, 1);
      oriented.add(mesh);

      // 大気の殻
      if (b.atmosphere) {
        const a = b.atmosphere;
        const atmo = new THREE.ShaderMaterial({
          vertexShader: BODY_VERT, fragmentShader: ATMO_FRAG,
          uniforms: {
            uPolar: { value: polar }, uSunDir: material.uniforms.uSunDir, uCamPos: material.uniforms.uCamPos,
            uAtmoColor: material.uniforms.uAtmoColor, uAtmo: { value: a.strength }, uHeight: { value: a.height * 2.5 },
          },
          side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        });
        const shell = new THREE.Mesh(sphere, atmo);
        const k = 1 + a.height * 2.5;
        shell.scale.set(k, polar * k, k);
        // BODY_VERT は「赤道半径 1 の楕円体」を前提に vP を作るので、殻の大きさは uPolar に入れず、
        // 頂点の側で k を掛ける代わりに vP を k 倍して渡す（下の onBeforeCompile ではなく、専用の uniform で）
        atmo.uniforms.uPolar.value = polar;
        atmo.vertexShader = BODY_VERT.replace('vP = position * vec3(1.0, uPolar, 1.0);', `vP = position * vec3(1.0, uPolar, 1.0) * ${k.toFixed(5)};`);
        shell.renderOrder = 1;
        oriented.add(shell);
        this._atmos.push({ material: atmo, shell });
      } else {
        this._atmos.push(null);
      }

      // 土星の環（赤道面 = 天体の系の xz 平面）
      if (b.rings) {
        const seg = 256, geo = new THREE.BufferGeometry();
        const pos = new Float32Array((seg + 1) * 2 * 3), u = new Float32Array((seg + 1) * 2), idx = [];
        for (let s = 0; s <= seg; s++) {
          const th = s / seg * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th);
          pos.set([c * b.rings.inner, 0, sn * b.rings.inner, c * b.rings.outer, 0, sn * b.rings.outer], s * 6);
          u[s * 2] = 0; u[s * 2 + 1] = 1;
          if (s < seg) { const k = s * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
        }
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aU', new THREE.BufferAttribute(u, 1));
        geo.setIndex(idx);
        this._ringMat = new THREE.ShaderMaterial({
          vertexShader: RING_VERT, fragmentShader: RING_FRAG,
          uniforms: {
            uRingMap: { value: BLACK }, uHasRing: { value: 0 }, uColor: { value: color },
            uSunDir: material.uniforms.uSunDir, uCamPos: material.uniforms.uCamPos, uPolar: { value: polar },
          },
          side: THREE.DoubleSide, transparent: true, depthWrite: false,
        });
        const ring = new THREE.Mesh(geo, this._ringMat);
        ring.renderOrder = 1;
        oriented.add(ring);
      }

      // 画像を読み込む（読めるまでは基本色）
      // （8K を先に頼まれていたら、後から読み終えた 2K で上書きしない）
      const wantsHi = () => this.hiRes || (i === EARTH && !!this.earthDetail);
      if (b.texture) this._load(b.texture).then(tex => { if (tex && !(wantsHi() && b.textureHi)) this._setMap(i, tex); });
      if (b.night) this._load(b.night).then(tex => { if (tex && !wantsHi()) { material.uniforms.uNight.value = tex; material.uniforms.uHasNight.value = 1; if (tex.image?.width) material.uniforms.uNightSize.value.set(tex.image.width, tex.image.height); } });
      if (b.clouds) this._load(b.clouds).then(tex => {
        if (!tex) return;
        material.uniforms.uClouds.value = tex;
        this._cloudsLoaded = true;
        material.uniforms.uHasClouds.value = this.cloudsOn === false ? 0 : 1;
      });
      if (b.rings) this._load(b.rings.texture).then(tex => {
        if (!tex) return;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        for (const m of [material, this._ringMat]) { m.uniforms.uRingMap.value = tex; m.uniforms.uHasRing.value = 1; }
      });
    });

    this._q = new THREE.Quaternion();
    this._qi = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._sunScene = new THREE.Vector3();
    this.setRealScale(false);
  }

  _load(url) {
    if (!this._texCache.has(url)) this._texCache.set(url, track(loadTexture(url, this.engine.renderer)));
    return this._texCache.get(url);
  }
  _setMap(i, tex) {
    const u = this._materials[i].uniforms;
    u.uMap.value = tex; u.uHasMap.value = 1;
    if (u.uMapSize && tex.image?.width) u.uMapSize.value.set(tex.image.width, tex.image.height);
  }

  /**
   * 地球の昼・夜の画像（いま貼っているもの。高画質・ISS の表示で 8K に切り替えていれば 8K）。
   * まだ読めていない方は null。地表モードの足元の地面が、観測地点のまわりを読むのに使う（js/render/ground.js）
   */
  earthImages() {
    const u = this._materials[EARTH].uniforms;
    const img = (has, t) => (has.value && t.value?.image?.width ? t.value.image : null);
    return { day: img(u.uHasMap, u.uMap), night: img(u.uHasNight, u.uNight) };
  }

  /** 地球の雲を描く・描かない（雲の画像は、ある日の雲の様子で、表示している日時の天気ではない） */
  setClouds(on) {
    this.cloudsOn = !!on;
    if (this._cloudsLoaded) this._materials[EARTH].uniforms.uHasClouds.value = on ? 1 : 0;
  }

  /** 高画質: 地球（昼・夜）と月を 8K に差し替える。読み終えたら解決する（読めなければ false） */
  setHiRes(on) {
    this.hiRes = on;
    return this._applyResolution();
  }
  /**
   * 地球だけを 8K にする（「高画質」の設定とは別に。低い軌道から地球を見下ろす ISS の表示が、出している間だけ入れる。
   * 2K の画像は 1 画素が 約 20 km で、高度 400 km からは海岸線がにじむ）。読み終えたら解決する
   */
  setEarthDetail(on) {
    this.earthDetail = on;
    return this._applyResolution();
  }
  async _applyResolution() {
    const hi = this.hiRes, earthHi = hi || !!this.earthDetail;
    const ticket = this._resTicket = (this._resTicket ?? 0) + 1;
    const earth = BODIES[EARTH], moon = BODIES[MOON];
    const pick = key => (earthHi && earth[key + 'Hi']) || earth[key];
    const [day, night, moonTex] = await Promise.all([
      this._load(pick('texture')), this._load(pick('night')), this._load(hi ? 'textures/8k_moon.jpg' : moon.texture),
    ]);
    if (ticket !== this._resTicket) return true;   // 読んでいる間に切り替えられた
    if (day) this._setMap(EARTH, day);
    if (night) { const u = this._materials[EARTH].uniforms; u.uNight.value = night; u.uHasNight.value = 1; if (night.image?.width) u.uNightSize.value.set(night.image.width, night.image.height); }
    if (moonTex) this._setMap(MOON, moonTex);
    return !!(day && night && moonTex);
  }

  /** 実スケール（実際の半径比）と誇張表示を切り替える */
  setRealScale(on) {
    this.realScale = on;
    for (let i = 0; i < N; i++) {
      const b = BODIES[i];
      this.radius[i] = on ? equatorialRadiusKm(b) * 1000 * M2U : b.showRadius;
      this.groups[i].scale.setScalar(this.radius[i]);
      // 夜の側の最低限の明るさ。月は地球照（地球に照らされた淡い光）があるので、実スケールでも少し残す
      this._materials[i].uniforms.uAmbient && (this._materials[i].uniforms.uAmbient.value = !on ? 0.025 : i === MOON ? 0.012 : 0.004);
    }
    // 誇張表示の太陽は画面の中で大きい（内惑星の軌道の近くまである）ので、輝きとコロナを控えめにする
    this._materials[SUN].uniforms.uGain.value = on ? 12 : 2.6;
    this._corona.material.uniforms.uSize.value = on ? 9 : 2.6;
    this._corona.material.uniforms.uGain.value = on ? 1 : 0.3;
  }

  /** i 番目の天体の描画の位置 */
  position(i) { return this.groups[i].position; }

  /**
   * 毎フレーム、最初に呼ぶ。天体の描画の位置だけを更新する（カメラの追従は、この位置を見て動く。
   * 照明の計算はカメラの位置を使うので、カメラを動かした後に update を呼ぶ）。
   */
  place(sys) {
    const { groups, _v: v } = this;
    for (let i = 0; i < N; i++) toScene(sys.p, i, groups[i].position);
    // 誇張表示では、月を地球の誇張した半径の外へ出す（向きは実際のまま、距離だけ表示用に伸ばす）
    if (!this.realScale) {
      const e = groups[EARTH].position, mo = groups[MOON].position;
      v.subVectors(mo, e).normalize();
      mo.copy(e).addScaledVector(v, BODIES[EARTH].showRadius * 2.7);
    }
  }

  /**
   * 毎フレーム、カメラを動かした後に呼ぶ。sys の状態から、姿勢・照明の uniform を更新する。
   * @param {import('../sim/nbody.js').NBody} sys
   * @param {THREE.Camera} camera
   * @param {{time:number, earthAir?:number, sunGlare?:boolean, viewportHeight?:number, pixelRatio?:number}} opts
   *   earthAir は、宇宙から見た地球の大気の殻の濃さ（0〜1。既定 1。airShell の値）。
   *   time は実時間の秒（太陽のゆらぎ）。sunGlare = false で、遠くの太陽の輝きを出さない（地表・ミッションの表示）
   */
  update(sys, camera, opts) {
    const { groups, _oriented: oriented, _materials: mats, _q: q, _qi: qi, _v: v, _m: m, radius } = this;
    const real = this.realScale;
    this._sunScene.copy(groups[SUN].position);
    const sunR = radius[SUN];

    for (let i = 0; i < N; i++) {
      const b = BODIES[i], u = mats[i].uniforms, R = radius[i];
      orientationToQuaternion(bodyMatrix(b, sys.t, m), q);
      oriented[i].quaternion.copy(q);
      qi.copy(q).invert();
      // カメラの位置（天体の系・赤道半径の単位）
      u.uCamPos.value.subVectors(camera.position, groups[i].position).applyQuaternion(qi).divideScalar(R);
      if (i === SUN) {
        u.uTime.value = opts.time;
        // 露出の自動調整: 遠くの太陽は強く輝かせ、画面いっぱいに寄った時は絞って表面の模様（粒状斑・黒点）を見せる
        const dist = u.uCamPos.value.length();                                  // 太陽の半径の単位
        const frac = Math.asin(Math.min(1, 1 / Math.max(dist, 1))) / (camera.fov * Math.PI / 360);   // 画面の高さの半分に対する見かけの半径
        const k = Math.min(1, Math.max(0, (frac - 0.04) / 0.5));
        const far = real ? 12 : 2.6;
        u.uGain.value = far + (1.25 - far) * k * k * (3 - 2 * k);
        this._corona.material.uniforms.uGain.value = (real ? 1 : 0.3) * (1 - 0.6 * k);
        // 遠くの輝き: 太陽の見かけの半径が 2 画素より小さい時に出し、10 画素まででなだらかに消す
        const rpx = frac * (opts.viewportHeight ?? 800) / 2;
        const g = opts.sunGlare === false ? 0 : 1 - Math.min(1, Math.max(0, (rpx - 2) / 8));
        this._glare.material.uniforms.uGain.value = g * g * (3 - 2 * g);
        this._glare.material.uniforms.uPx.value = 56 * (opts.pixelRatio ?? 1);
        this._glare.visible = g > 0;
        continue;
      }
      // 太陽（位置は実際の幾何で。誇張表示で動かした月も、照らされる向きは実際の位置から計算する）
      v.subVectors(this._sunScene, groups[i].position).applyQuaternion(qi);
      u.uSunPos.value.copy(v).divideScalar(R);
      u.uSunDir.value.copy(v).normalize();
      u.uSunRad.value = sunR / R;
      // 日食・月食の影は、大きさと距離が実際の比になる実スケール表示の時だけ
      if (i === EARTH || i === MOON) {
        const o = i === EARTH ? MOON : EARTH;
        if (real) {
          v.subVectors(groups[o].position, groups[i].position).applyQuaternion(qi).divideScalar(R);
          u.uOcc.value.set(v.x, v.y, v.z, radius[o] / R * (i === MOON ? 1.02 : 1));   // 地球の影は大気のぶん 2% 大きい
        } else {
          u.uOcc.value.w = 0;
        }
      }
      if (i === EARTH) {
        u.uCloudShift.value = (sys.t / DAY * 0.02) % 1;
        // 雲の模様の時計（時間と日）。単精度で細かさを保てるよう、一巡させる（1,024 時間・4,096 日に 1 回、模様が入れ替わる）
        const wrap = (x, m) => ((x % m) + m) % m;
        u.uCloudClock.value.set(wrap(sys.t / 3600, 1024), wrap(sys.t / DAY, 4096));
        // 雲の細部は、低い所から見る時だけ（地心から 1.15 半径より近くで全部、1.6 半径より遠くでは無し）
        const d = u.uCamPos.value.length();
        const k = Math.max(0, Math.min(1, (1.6 - d) / 0.45));
        u.uCloudDetail.value = k * k * (3 - 2 * k);
        // 地表の細部は、もう少し遠くから（地心から 3 半径より近くで出始め、1.3 半径より近くで全部）。画面の上で画像の 1 画素が
        // 画面の 1 画素より小さい所では、シェーダーの側で元の読み方に戻る
        // スマホ・タブレットでは、「高画質」を入れた時だけ（8K に切り替えないのと同じ考え。近くの陸の画素ごとに画像を 27 回ほど
        // 読むので、画素の多い端末では重い。2K の画像は拡大が大きく、かえって細部の計算が効く側に入る）
        const ks = COARSE_POINTER && !this.hiRes ? 0 : Math.max(0, Math.min(1, (3 - d) / 1.7));
        u.uSurfDetail.value = ks * ks * (3 - 2 * ks);
        // 月明かり（夜の側の雲と地表）。向きと強さは、物理の位置（倍精度、誇張表示で動かす前）から
        const p = sys.p, e3 = EARTH * 3, m3 = MOON * 3;
        const mx = p[m3] - p[e3], my = p[m3 + 1] - p[e3 + 1], mz = p[m3 + 2] - p[e3 + 2];   // 地球 → 月
        const { ratio, red } = moonlightRatio(p, EARTH, MOON, SUN, sys.v);
        // 本影の光は月面の銅色に寄せる（見た目の色）。ふだんは白。
        this.moonLight.set(1, 1 - 0.8 * red, 1 - 0.94 * red).multiplyScalar(ratio * MOON_LIFT);
        u.uMoonDir.value.set(mx, mz, -my).applyQuaternion(qi).normalize();   // 物理 → 描画の向き（toScene と同じ並べ替え）→ 地球の系
      }
      if (this._atmos[i]) {
        const k = i === EARTH ? opts.earthAir ?? 1 : 1;
        this._atmos[i].shell.visible = k > 0;
        this._atmos[i].material.uniforms.uAtmo.value = b.atmosphere.strength * k;
      }
    }
    this._corona.material.uniforms.uTime.value = opts.time;
  }
}
