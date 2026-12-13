// 天の川銀河の中の太陽の軌道。THREE・DOM に依存しない（Node のテストからも読む）。
//
// 考え方は惑星と同じ「観測値を初期値に、あとは物理の計算で出す」:
//   - 初期値: 太陽のいまの位置と速度（観測値。下の SUN_NOW）
//   - 力: 天の川銀河の重力ポテンシャルのモデル（査読論文で公表されている解析的なもの。下の MODEL）
//   - 積分: 時間対称な Yoshida 4 次（過去へも未来へも同じ精度）
// すると、銀河中心のまわりを約 2 億年で回りながら、銀河面を上下に貫いて波打つ運動と、
// 動径方向の揺れ（周転円運動）が、計算の結果として出てくる。
//
// 限界（docs/galaxy.md に詳しく書く）: ポテンシャルは軸対称で時間変化しない。渦状腕・棒・巨大分子雲との遭遇・
// 銀河の成長は入っていない。数千万年より前後の位置は、観測値の誤差だけでも大きくばらつく（orbitSpread で測れる）。
//
// 座標（銀河中心が原点の直交座標）: x = 太陽から銀河中心へ向かう向き（銀経 0°）、y = 銀河の回転の向き（銀経 90°）、
// z = 銀河北極の向き。単位は kpc・百万年（Myr）。速度は、外へ出す時は km/s に直す。
// 太陽は (−R0, 0, z0) にいて、+y の向きへ進む（銀河北極から見て時計回り）。
//
// 出典は SOURCES にまとめ、定数のコメントからは id で指す。

/**
 * 出典の一覧（画面と文書にそのまま出せる形）。
 * url は「https://」を除いた形で持つ（js/ の中に外部の URL の文字列を置かない決まり — 実行時に外部を読み込んで
 * いないことを tools/check.mjs が機械的に確かめている — のため）。画面でリンクにする時は、先頭に https:// を付ける。
 * これらは出典を示すためのもので、アプリが読み込むことはない。
 */
export const SOURCES = {
  irrgang2013: {
    text: 'Irrgang, Wilcox, Tucker & Schiefelbein (2013) “Milky Way mass models for orbit calculations”, A&A 549, A137（表 1・モデル I）',
    url: 'arxiv.org/abs/1211.4353',
  },
  schoenrich2010: {
    text: 'Schönrich, Binney & Dehnen (2010) “Local kinematics and the local standard of rest”, MNRAS 403, 1829',
    url: 'arxiv.org/abs/0912.3693',
  },
  bennett2019: {
    text: 'Bennett & Bovy (2019) “Vertical waves in the solar neighbourhood in Gaia DR2”, MNRAS 482, 1417',
    url: 'arxiv.org/abs/1809.03507',
  },
  gravity2019: {
    text: 'GRAVITY Collaboration (2019) “A geometric distance measurement to the Galactic center black hole with 0.3% uncertainty”, A&A 625, L10',
    url: 'arxiv.org/abs/1904.05721',
  },
  reid2020: {
    text: 'Reid & Brunthaler (2020) “The Proper Motion of Sagittarius A*. III.”, ApJ 892, 39',
    url: 'arxiv.org/abs/2001.04386',
  },
  reid2019: {
    text: 'Reid et al. (2019) “Trigonometric Parallaxes of High-mass Star-forming Regions: Our View of the Milky Way”, ApJ 885, 131（表 2）',
    url: 'arxiv.org/abs/1910.03357',
  },
  bhg2016: {
    text: 'Bland-Hawthorn & Gerhard (2016) “The Galaxy in Context: Structural, Kinematic, and Integrated Properties”, ARA&A 54, 529',
    url: 'arxiv.org/abs/1602.07702',
  },
  planck2018: {
    text: 'Planck Collaboration (2020) “Planck 2018 results. I. Overview and the cosmological legacy of Planck”, A&A 641, A1（表 3）',
    url: 'arxiv.org/abs/1807.06205',
  },
  hipparcos: {
    text: 'ESA (1997) The Hipparcos and Tycho Catalogues, Vol. 1, 式 1.5.11（銀河座標の定義: IAU 1958 の J2000 での値）',
    url: 'www.cosmos.esa.int/web/hipparcos/catalogues',
  },
  bahcall1985: {
    text: 'Bahcall & Bahcall (1985) “The Sun’s motion perpendicular to the galactic plane”, Nature 316, 706',
    url: 'ui.adsabs.harvard.edu/abs/1985Natur.316..706B/abstract',
  },
  alves2020: {
    text: 'Alves et al. (2020) “A Galactic-scale gas wave in the solar neighbourhood”, Nature 578, 237',
    url: 'arxiv.org/abs/2001.08748',
  },
  konietzka2024: {
    text: 'Konietzka et al. (2024) “The Radcliffe Wave is oscillating”, Nature 628, 62',
    url: 'www.nature.com/articles/s41586-024-07127-3',
  },
  maconi2025: {
    text: 'Maconi et al. (2025) “The Solar System’s passage through the Radcliffe wave during the middle Miocene”, A&A 694, A167',
    url: 'arxiv.org/abs/2502.16360',
  },
  feng2013: {
    text: 'Feng & Bailer-Jones (2013) “Assessing the influence of the solar orbit on terrestrial biodiversity”, ApJ 768, 152',
    url: 'arxiv.org/abs/1303.6121',
  },
  plait2013: {
    text: 'Phil Plait (2013) “No, Our Solar System is NOT a ‘Vortex’”（天文学者による解説記事）',
    url: 'www.syfy.com/syfy-wire/no-our-solar-system-not-vortex',
  },
  renne2013: {
    text: 'Renne et al. (2013) “Time Scales of Critical Events Around the Cretaceous-Paleogene Boundary”, Science 339, 684',
    url: 'doi.org/10.1126/science.1230492',
  },
  burgess2014: {
    text: 'Burgess, Bowring & Shen (2014) “High-precision timeline for Earth’s most severe extinction”, PNAS 111, 3316',
    url: 'doi.org/10.1073/pnas.1317692111',
  },
  connelly2012: {
    text: 'Connelly et al. (2012) “The Absolute Chronology and Thermal Processing of Solids in the Solar Protoplanetary Disk”, Science 338, 651',
    url: 'doi.org/10.1126/science.1226919',
  },
  bailerjones2009: {
    text: 'Bailer-Jones (2009) “The evidence for and against astronomical impacts on climate change and mass extinctions: a review”, Int. J. Astrobiology 8, 213',
    url: 'arxiv.org/abs/0905.3919',
  },
  // ---- スケールの旅（太陽系から銀河まで）の出典 ----
  nasaFactSheet: { text: 'NASA Planetary Fact Sheet（惑星の太陽からの距離）', url: 'nssdc.gsfc.nasa.gov/planetary/factsheet/' },
  nasaKuiper: { text: 'NASA Science “Kuiper Belt: Facts”', url: 'science.nasa.gov/solar-system/kuiper-belt/facts/' },
  nasaOort: { text: 'NASA Science “Oort Cloud: Facts”', url: 'science.nasa.gov/solar-system/oort-cloud/facts/' },
  nasaVoyager: { text: 'NASA Science “Voyager: Interstellar Mission”（ヘリオポーズの通過: 1 号 2012-08-25、2 号 2018-11-05）', url: 'science.nasa.gov/mission/voyager/interstellar-mission/' },
  nasaLightDay: { text: 'NASA Science “Voyager 1: What is a Light-Day?”（2026-11-18 に地球から 1 光日）', url: 'science.nasa.gov/mission/voyager/voyager-1/voyager-1-what-is-a-light-day/' },
  horizons: { text: 'NASA/JPL HORIZONS（ボイジャー 1 号・2 号の位置。COMMAND=-31, -32）', url: 'ssd.jpl.nasa.gov/horizons/' },
  hyg: { text: 'HYG Database v4.1（David Nash / Astronomy Nexus。恒星の位置と距離。CC BY-SA 4.0）', url: 'www.astronexus.com/projects/hyg' },
  zucker2022: {
    text: 'Zucker et al. (2022) “Star formation near the Sun is driven by expansion of the Local Bubble”, Nature 601, 334',
    url: 'arxiv.org/abs/2201.05124',
  },
  cfaBubble: {
    text: 'Center for Astrophysics | Harvard & Smithsonian (2022) “How a bubble gives birth to young stars”（局所泡の大きさ: 幅 約 1000 光年）',
    url: 'news.harvard.edu/gazette/story/2022/01/astronomers-find-origin-of-stars-that-surround-earth',
  },
  nasaMilkyWay: { text: 'NASA Imagine the Universe “The Milky Way Galaxy”（円盤の直径 約 10 万光年）', url: 'imagine.gsfc.nasa.gov/science/objects/milkyway1.html' },
};

// ---------------------------------------------------------------------------
// 単位
// ---------------------------------------------------------------------------
const KM_PER_KPC = 3.0856775814913673e16;
const SEC_PER_MYR = 3.15576e13;                    // 1 ユリウス年 = 365.25 日
/** 1 km/s を kpc/Myr に直す係数 */
export const KMS = SEC_PER_MYR / KM_PER_KPC;       // ≈ 1.0227e-3
/** 1 kpc を光年に直す係数 */
export const LY_PER_KPC = 3261.5637769;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// 重力ポテンシャルのモデル: Irrgang et al. (2013) のモデル I（Allen & Santillán 1991 の形を、新しい観測で合わせ直したもの）
// ---------------------------------------------------------------------------
// 選んだ理由: (1) 3 成分とも初等関数で書けて、式とパラメータが論文の表にそのまま載っている。
// (2) いて座 A* の固有運動（太陽が銀河中心を回る角速度の直接の測定）・回転曲線・太陽近傍の密度と面密度に
//     合わせてあり、太陽の位置での角速度が、最新の測定（reid2020: 30.39 km/s/kpc）とよく合う。
// モデルの前提: 太陽の銀河中心距離 8.40 kpc、そこでの円運動の速さ 242.0 km/s。
// 質量の単位は Mgal = 2.325×10⁷ 太陽質量（G = 1 で、ポテンシャルが 100 km²/s² の単位になるように選ばれた単位）。
//   バルジ: Φ = −Mb / √(r² + bb²)                         （Plummer 球。r は銀河中心からの距離）
//   円盤:   Φ = −Md / √(R² + (ad + √(z² + bd²))²)          （Miyamoto–Nagai。R は回転軸からの距離）
//   ハロー: 半径 r の内側の質量 m(<r) = Mh (r/ah)² / (1 + r/ah)（r < Λ。外側は一定）
export const MODEL = {
  Mb: 409, bb: 0.23,                 // バルジ
  Md: 2856, ad: 4.22, bd: 0.292,     // 円盤
  Mh: 1018, ah: 2.562, lambda: 200,  // ハロー（暗黒物質）
  R0: 8.40,                          // モデルが前提にする、太陽の銀河中心距離 [kpc]
  v0: 242.0,                         // モデルの、太陽の位置での円運動の速さ [km/s]（表 1 の値。circularSpeed(R0) と一致する）
  source: 'irrgang2013',
};
/** ポテンシャルの単位（Mgal/kpc = 100 km²/s²）を (kpc/Myr)² に直す係数 */
const POT = 100 * KMS * KMS;

/** 位置 (x, y, z) [kpc] での加速度 [kpc/Myr²] を out に入れる */
export function acceleration(x, y, z, out) {
  const { Mb, bb, Md, ad, bd, Mh, ah, lambda } = MODEL;
  const R2 = x * x + y * y, r2 = R2 + z * z, r = Math.sqrt(r2);
  // バルジ
  const kb = Mb / Math.pow(r2 + bb * bb, 1.5);
  // 円盤
  const s = Math.sqrt(z * z + bd * bd), A = ad + s, D = Math.pow(R2 + A * A, 1.5);
  const kd = Md / D;
  // ハロー: −m(<r)/r² を位置の向きに。m(<r)/r³ = Mh / (ah² r (1 + r/ah))
  const rr = Math.min(r, lambda);
  const kh = r > 0 ? Mh * (rr / ah) * (rr / ah) / (1 + rr / ah) / (r2 * r) : 0;
  out[0] = -POT * (kb + kd + kh) * x;
  out[1] = -POT * (kb + kd + kh) * y;
  out[2] = -POT * (kb + kd * A / s + kh) * z;
  return out;
}

/** 位置 (x, y, z) [kpc] でのポテンシャル [(kpc/Myr)²] */
export function potential(x, y, z) {
  const { Mb, bb, Md, ad, bd, Mh, ah, lambda } = MODEL;
  const R2 = x * x + y * y, r2 = R2 + z * z, r = Math.sqrt(r2);
  const s = Math.sqrt(z * z + bd * bd), A = ad + s;
  const L = lambda / ah;
  const halo = r < lambda
    ? (Mh / ah) * (Math.log((1 + r / ah) / (1 + L)) - L / (1 + L))
    : -(Mh * L * L / (1 + L)) / r;
  return POT * (-Mb / Math.sqrt(r2 + bb * bb) - Md / Math.sqrt(R2 + A * A) + halo);
}

/** 銀河面の上で、銀河中心から R [kpc] の所の円運動の速さ [km/s] */
export function circularSpeed(R) {
  const a = acceleration(R, 0, 0, [0, 0, 0]);
  return Math.sqrt(-a[0] * R) / KMS;
}

// ---------------------------------------------------------------------------
// 太陽のいまの状態（観測値）
// ---------------------------------------------------------------------------
export const SUN_NOW = {
  /** 銀河中心からの距離 [kpc]。計算にはモデルの前提の値を使う（モデルと一貫させるため） */
  R0: MODEL.R0,
  /** 参考: 銀河中心のブラックホールを回る星 S2 の軌道から幾何学的に測った値 [kpc]（gravity2019: 8178 ± 13 ± 22 pc） */
  R0Measured: 8.178,
  /** 銀河面からの高さ [kpc]（bennett2019: 20.8 ± 0.3 pc。北側） */
  z0: 0.0208,
  /** 近くの星々の平均的な回転（局所静止基準）に対する太陽の速度 [km/s]（schoenrich2010）。
   *  U = 銀河中心向き、V = 回転の向き、W = 銀河北極向き。誤差は統計 (+0.69/−0.75, ±0.47, +0.37/−0.36)、系統 約 (1, 2, 0.5) */
  U: 11.1, V: 12.24, W: 7.25,
  /** 参考: いて座 A* の見かけの固有運動 [ミリ秒角/年]（reid2020: 銀河面に沿って −6.411 ± 0.008）。
   *  ほぼ全部が、太陽が銀河中心を回る運動の反映 */
  sgrAProperMotion: 6.411,
};
/** いて座 A* の固有運動から決まる、太陽が銀河中心を回る角速度 [km/s/kpc]（1 ミリ秒角/年 = 4.74047 km/s/kpc） */
export const SUN_ANGULAR_SPEED_MEASURED = 4.74047 * SUN_NOW.sgrAProperMotion;

/** 太陽の初期状態: 位置 [kpc] と速度 [kpc/Myr]。o で観測値をずらせる（誤差の影響を調べる用） */
export function sunInitialState(o = {}) {
  const R0 = o.R0 ?? SUN_NOW.R0, z0 = o.z0 ?? SUN_NOW.z0;
  const U = o.U ?? SUN_NOW.U, V = o.V ?? SUN_NOW.V, W = o.W ?? SUN_NOW.W;
  const vc = circularSpeed(R0);
  return Float64Array.from([-R0, 0, z0, U * KMS, (vc + V) * KMS, W * KMS]);
}

// ---------------------------------------------------------------------------
// 積分（Yoshida 4 次。時間対称）
// ---------------------------------------------------------------------------
const W1 = 1 / (2 - Math.cbrt(2)), W0 = -Math.cbrt(2) * W1;
const Y_C = [W1 / 2, (W0 + W1) / 2, (W0 + W1) / 2, W1 / 2], Y_D = [W1, W0, W1];
const _a = [0, 0, 0];
/** 状態 y（位置 3・速度 3）を dt [Myr] だけ進める（dt は負でもよい） */
export function step(y, dt) {
  for (let k = 0; k < 4; k++) {
    const c = Y_C[k] * dt;
    y[0] += y[3] * c; y[1] += y[4] * c; y[2] += y[5] * c;
    if (k < 3) {
      acceleration(y[0], y[1], y[2], _a);
      const d = Y_D[k] * dt;
      y[3] += _a[0] * d; y[4] += _a[1] * d; y[5] += _a[2] * d;
    }
  }
}
/** 状態 y を span [Myr] だけ進める（負なら過去へ）。積分の刻みは 0.1 Myr 以下に分ける */
export function advance(y, span) {
  const n = Math.ceil(Math.abs(span) / 0.1);
  for (let i = 0; i < n; i++) step(y, span / n);
  return y;
}
/** 単位質量あたりのエネルギー [(kpc/Myr)²]（保存の確かめ用） */
export function energy(y) {
  return 0.5 * (y[3] * y[3] + y[4] * y[4] + y[5] * y[5]) + potential(y[0], y[1], y[2]);
}

/**
 * 太陽の軌道。現在を 0 として、fromMyr（負 = 過去）から toMyr まで stepMyr ごとの位置と速度を返す。
 * @returns {{t:Float64Array, pos:Float64Array, vel:Float64Array, n:number}}
 *   pos は kpc（銀河中心の直交座標）、vel は km/s。どちらも 3 つずつ並ぶ
 */
export function sunOrbit({ fromMyr = -250, toMyr = 250, stepMyr = 0.5, init } = {}) {
  const n = Math.round((toMyr - fromMyr) / stepMyr) + 1;
  const t = new Float64Array(n), pos = new Float64Array(n * 3), vel = new Float64Array(n * 3);
  const put = (i, y) => {
    t[i] = fromMyr + i * stepMyr;
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = y[k]; vel[i * 3 + k] = y[3 + k] / KMS; }
  };
  // 現在（0）にいちばん近い番号から始めて、未来の側と過去の側へ、それぞれ積分する
  const start = Math.max(0, Math.min(n - 1, Math.round(-fromMyr / stepMyr)));
  const y0 = sunInitialState(init);
  advance(y0, fromMyr + start * stepMyr);
  put(start, y0);
  for (const dir of [1, -1]) {
    const y = Float64Array.from(y0);
    for (let i = start + dir; i >= 0 && i < n; i += dir) {
      advance(y, dir * stepMyr);
      put(i, y);
    }
  }
  return { t, pos, vel, n };
}

/**
 * 軌道の性質を、長く積分した結果から測る。
 * @returns {{azimuthalPeriod:number, radialPeriod:number, verticalPeriod:number, rMin:number, rMax:number, zMax:number,
 *            guidingRadius:number, speedNow:number, speedMin:number, speedMax:number}}
 *   周期は Myr、距離は kpc、速さは km/s。verticalPeriod は上下 1 往復（銀河面を横切るのはその半分ごと）
 */
export function orbitProperties({ spanMyr = 5000, init } = {}) {
  const dt = 0.05, y = sunInitialState(init);
  let phiPrev = Math.atan2(y[1], y[0]), phiSum = 0;
  let rPrev2 = Math.hypot(y[0], y[1]), rPrev = rPrev2, zPrev = y[2];
  let rMin = Infinity, rMax = 0, zMax = 0, sMin = Infinity, sMax = 0;
  const peri = [], up = [];
  const steps = Math.round(spanMyr / dt);
  for (let i = 1; i <= steps; i++) {
    step(y, dt);
    const t = i * dt, R = Math.hypot(y[0], y[1]), phi = Math.atan2(y[1], y[0]);
    let d = phi - phiPrev;
    if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
    phiSum += d; phiPrev = phi;
    if (rPrev < rPrev2 && rPrev <= R) peri.push(t - dt);            // 銀河中心に最も近づいた時
    if (zPrev < 0 && y[2] >= 0) up.push(t - dt * y[2] / (y[2] - zPrev));   // 南から北へ銀河面を横切った時
    rPrev2 = rPrev; rPrev = R; zPrev = y[2];
    rMin = Math.min(rMin, R); rMax = Math.max(rMax, R); zMax = Math.max(zMax, Math.abs(y[2]));
    const s = Math.hypot(y[3], y[4], y[5]) / KMS;
    sMin = Math.min(sMin, s); sMax = Math.max(sMax, s);
  }
  const mean = a => (a.length > 1 ? (a[a.length - 1] - a[0]) / (a.length - 1) : NaN);
  const y0 = sunInitialState(init);
  // 案内中心の半径: 同じ角運動量で円運動をする半径（円運動の速さ × 半径 = 角運動量、を二分法で解く）
  const Lz = Math.abs(y0[0] * y0[4] - y0[1] * y0[3]) / KMS;
  let lo = 1, hi = 30;
  for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (circularSpeed(mid) * mid < Lz) lo = mid; else hi = mid; }
  return {
    azimuthalPeriod: 2 * Math.PI * spanMyr / Math.abs(phiSum),
    radialPeriod: mean(peri), verticalPeriod: mean(up),
    rMin, rMax, zMax, guidingRadius: (lo + hi) / 2,
    speedNow: Math.hypot(y0[3], y0[4], y0[5]) / KMS, speedMin: sMin, speedMax: sMax,
  };
}

/**
 * 観測値の誤差が、過去・未来の位置にどれだけ響くか。初期値を誤差の幅だけずらした軌道を積分して、
 * 基準の軌道からの位置のずれの最大 [kpc] を、時刻ごとに返す（「どこまで当てになるか」の目安）。
 * ずらす幅: 太陽の速度 (U, V, W) は統計と系統の誤差を合わせて ±(1.3, 2.1, 0.6) km/s、高さは ±0.3 pc、
 * 銀河中心距離は ±0.08 kpc（モデルの表の誤差）。
 */
export function orbitSpread(timesMyr) {
  const variants = [{}];
  for (const [key, d] of [['U', 1.3], ['V', 2.1], ['W', 0.6], ['z0', 0.0003], ['R0', 0.08]]) {
    variants.push({ [key]: SUN_NOW[key] + d }, { [key]: SUN_NOW[key] - d });
  }
  return timesMyr.map(tm => {
    const ends = variants.map(v => {
      const y = sunInitialState(v), n = Math.ceil(Math.abs(tm) / 0.1), dt = n ? tm / n : 0;
      for (let i = 0; i < n; i++) step(y, dt);
      return y;
    });
    let worst = 0;
    for (let k = 1; k < ends.length; k++) worst = Math.max(worst, Math.hypot(ends[k][0] - ends[0][0], ends[k][1] - ends[0][1], ends[k][2] - ends[0][2]));
    return worst;
  });
}

// ---------------------------------------------------------------------------
// 座標の変換（銀河座標 ↔ 赤道 J2000 ↔ 黄道 J2000）
// ---------------------------------------------------------------------------
// 赤道座標（J2000）→ 銀河座標の回転行列（行優先。hipparcos）。1 行目 = 銀河中心の向き、3 行目 = 銀河北極の向き。
// js/render/milkyway.js と同じ値（描画側は THREE に依存するので、ここにも置く）
const EQ_TO_GAL = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762,
];
const EPS = 84381.448 * Math.PI / 648000;          // 黄道傾斜角（HORIZONS の「黄道 J2000」と同じ定義）
const COS_E = Math.cos(EPS), SIN_E = Math.sin(EPS);

/** 銀河座標のベクトル（x = 銀経 0°、y = 銀経 90°、z = 銀河北極）→ 黄道 J2000 のベクトル */
export function galacticToEcliptic(g, out = [0, 0, 0]) {
  const m = EQ_TO_GAL;
  const xe = m[0] * g[0] + m[3] * g[1] + m[6] * g[2];
  const ye = m[1] * g[0] + m[4] * g[1] + m[7] * g[2];
  const ze = m[2] * g[0] + m[5] * g[1] + m[8] * g[2];
  out[0] = xe; out[1] = ye * COS_E + ze * SIN_E; out[2] = -ye * SIN_E + ze * COS_E;
  return out;
}
/** 黄道 J2000 のベクトル → 銀河座標のベクトル */
export function eclipticToGalactic(e, out = [0, 0, 0]) {
  const m = EQ_TO_GAL;
  const xe = e[0], ye = e[1] * COS_E - e[2] * SIN_E, ze = e[1] * SIN_E + e[2] * COS_E;
  out[0] = m[0] * xe + m[1] * ye + m[2] * ze;
  out[1] = m[3] * xe + m[4] * ye + m[5] * ze;
  out[2] = m[6] * xe + m[7] * ye + m[8] * ze;
  return out;
}
/** ベクトル → 経度・緯度 [度]（銀河座標なら銀経・銀緯、黄道座標なら黄経・黄緯） */
export function toLonLat(v) {
  const r = Math.hypot(v[0], v[1], v[2]);
  return { lon: ((Math.atan2(v[1], v[0]) / DEG) + 360) % 360, lat: Math.asin(v[2] / r) / DEG };
}
function motion(vGal) {
  const speed = Math.hypot(vGal[0], vGal[1], vGal[2]);
  const dirGalactic = vGal.map(c => c / speed);
  const dirEcliptic = galacticToEcliptic(dirGalactic);
  const g = toLonLat(dirGalactic), e = toLonLat(dirEcliptic);
  return { speed, dirGalactic, dirEcliptic, l: g.lon, b: g.lat, eclLon: e.lon, eclLat: e.lat };
}

/**
 * 太陽系が銀河の中を進む速度（銀河中心に対して）。向きは銀経 約 88°（はくちょう座のあたり）。
 * dirEcliptic は黄道 J2000 の単位ベクトル（太陽系スケールの「らせんの軌跡」を、実際の向きへ流すのに使う）。
 * speed は km/s。
 */
export const SUN_GALACTIC_MOTION = motion([SUN_NOW.U, circularSpeed(SUN_NOW.R0) + SUN_NOW.V, SUN_NOW.W]);
/** 近くの星々（局所静止基準）に対する太陽の運動。向きが「太陽向点」（ヘルクレス座のあたり）。schoenrich2010 */
export const SUN_APEX_MOTION = motion([SUN_NOW.U, SUN_NOW.V, SUN_NOW.W]);
/** 宇宙マイクロ波背景放射（CMB）に対する太陽系の運動。369.82 ± 0.11 km/s、銀経 264.021°・銀緯 48.253° の向き（planck2018） */
export const SUN_CMB_MOTION = (() => {
  const l = 264.021 * DEG, b = 48.253 * DEG, v = 369.82;
  return motion([v * Math.cos(b) * Math.cos(l), v * Math.cos(b) * Math.sin(l), v * Math.sin(b)]);
})();
/** 黄道の北極の向き（銀河座標）と、黄道面と銀河面のなす角 [度]（座標の定義から決まる。約 60.2°） */
export const ECLIPTIC_POLE_GALACTIC = toLonLat(eclipticToGalactic([0, 0, 1]));
export const ECLIPTIC_TILT_DEG = 90 - ECLIPTIC_POLE_GALACTIC.lat;

// ---------------------------------------------------------------------------
// 銀河の形（絵に使う。観測に基づく値）
// ---------------------------------------------------------------------------
/**
 * 渦状腕（reid2019 の表 2。若い大質量星のメーザーの三角視差を、対数らせんで当てはめたもの）。
 *   ln(R / Rkink) = −(β − βkink) tan ψ
 * β は銀河中心から見た方位角（太陽の向きが 0、銀河の回転の向きに増える）[度]。ψ はピッチ角 [度]
 * （β ≤ βkink では psiLo、β > βkink では psiHi）。beta は測定のある範囲、width は腕の幅 [kpc]。
 * この論文は銀河中心距離 8.15 kpc を採っている。
 */
export const ARMS = [
  { id: 'norma', name: 'じょうぎ腕', beta: [5, 54], betaKink: 18, rKink: 4.46, psiLo: -1.0, psiHi: 19.5, width: 0.14 },
  { id: 'sctcen', name: 'たて・ケンタウルス腕', beta: [0, 104], betaKink: 23, rKink: 4.91, psiLo: 14.1, psiHi: 12.1, width: 0.23 },
  { id: 'sgrcar', name: 'いて・りゅうこつ腕', beta: [2, 97], betaKink: 24, rKink: 6.04, psiLo: 17.1, psiHi: 1.0, width: 0.27 },
  { id: 'local', name: 'オリオン腕（局所腕）', beta: [-8, 34], betaKink: 9, rKink: 8.26, psiLo: 11.4, psiHi: 11.4, width: 0.31 },
  { id: 'perseus', name: 'ペルセウス腕', beta: [-23, 115], betaKink: 40, rKink: 8.87, psiLo: 10.3, psiHi: 8.7, width: 0.35 },
  { id: 'outer', name: '外縁腕', beta: [-16, 71], betaKink: 18, rKink: 12.24, psiLo: 3.0, psiHi: 9.4, width: 0.65 },
];
/** 腕の上の、方位角 beta [度] の点の銀河中心からの距離 [kpc] */
export function armRadius(arm, betaDeg) {
  const psi = (betaDeg <= arm.betaKink ? arm.psiLo : arm.psiHi) * DEG;
  return arm.rKink * Math.exp(-(betaDeg - arm.betaKink) * DEG * Math.tan(psi));
}
/** 方位角 beta [度]・距離 R [kpc] の点の、銀河中心の直交座標 (x, y)。太陽の向きが beta = 0 */
export function azimuthToXY(betaDeg, R) {
  return [-R * Math.cos(betaDeg * DEG), R * Math.sin(betaDeg * DEG)];
}
/** 棒（バー）: 半分の長さ 5.0 ± 0.2 kpc、太陽と銀河中心を結ぶ線から 28〜33°（手前の端が銀経の正の側）。bhg2016（Wegg, Gerhard & Portail 2015） */
export const BAR = { halfLength: 5.0, angleDeg: 30 };
/** 円盤: 薄い円盤の尺度長 2.6 ± 0.5 kpc・厚みの尺度 300 ± 50 pc、厚い円盤の厚みの尺度 900 ± 180 pc、星の総質量 (5 ± 1)×10¹⁰ 太陽質量。bhg2016 */
export const DISK = { scaleLength: 2.6, thinScaleHeight: 0.30, thickScaleHeight: 0.90, stellarMass: 5e10 };

// ---------------------------------------------------------------------------
// スケールの旅: 太陽系から銀河まで、連続して引いていく時に見せるもの（すべて出典のある値）
// ---------------------------------------------------------------------------
/** 1 光年 = 63,241.077 AU、1 kpc = 206,264,806 AU（定義から） */
export const AU_PER_LY = 63241.077;
export const AU_PER_KPC = 206264806.247;
/** 光が 1 AU 進むのにかかる時間 [s] */
export const LIGHT_SEC_PER_AU = 499.004784;

/** 惑星の、太陽からの平均の距離 [AU]（nasaFactSheet の値 [百万 km] を 149.6 で割ったもの） */
export const PLANET_ORBITS = [
  { name: '水星', au: 57.9 / 149.6 }, { name: '金星', au: 108.2 / 149.6 }, { name: '地球', au: 1 },
  { name: '火星', au: 228.0 / 149.6 }, { name: '木星', au: 778.5 / 149.6 }, { name: '土星', au: 1432.0 / 149.6 },
  { name: '天王星', au: 2867.0 / 149.6 }, { name: '海王星', au: 4515.0 / 149.6 },
];
/** カイパーベルトの主な領域 [AU]（nasaKuiper: 内縁は海王星の軌道の約 30 AU、主な領域の外縁は約 50 AU） */
export const KUIPER_BELT = { inner: 30, outer: 50 };
/**
 * ボイジャー 1 号・2 号。pos は 2026-12-13 00:00 TDB の、太陽から見た位置 [AU]（黄道 J2000。horizons）。
 * heliopauseAU は、ヘリオポーズ（太陽風が星間物質に押し止められる境）を越えた日（nasaVoyager）の、太陽からの距離（horizons）。
 * 1 号は 2026-11-18 に、地球から 1 光日（173.14 AU）に達した（nasaLightDay）。
 */
export const VOYAGERS = [
  { name: 'ボイジャー 1 号', pos: [-32.25027660307349, -137.3984663447737, 99.40974277688380], heliopauseAU: 121.6, heliopauseDate: '2012-08-25' },
  { name: 'ボイジャー 2 号', pos: [40.06749222072871, -105.8581410529412, -90.18041678418243], heliopauseAU: 119.0, heliopauseDate: '2018-11-05' },
];
/** ヘリオポーズまでの距離の目安 [AU]（ボイジャー 2 機が越えた距離。向きによって違い、球ではない） */
export const HELIOPAUSE_AU = 120;
/** オールトの雲の広がり [AU]（nasaOort: 内縁は 2,000〜5,000 AU、外縁は 1 万〜10 万 AU と考えられている。直接は観測されていない） */
export const OORT_CLOUD = { inner: 2000, outer: 100000 };
/**
 * 近くの恒星（hyg の値。赤経 [時]・赤緯 [度]（J2000）、距離 [pc]、視等級、色指数 B−V）。
 * label が真のものは名前を出す。距離は光年に直すと、プロキシマ・ケンタウリ 4.23、シリウス 8.60、ベガ 25.0 など。
 */
export const NEARBY_STARS = [
  { name: 'プロキシマ・ケンタウリ', ra: 14.495985, dec: -62.679485, pc: 1.2959, mag: 11.01, ci: 1.807, label: true },
  { name: 'ケンタウルス座 α 星', ra: 14.660765, dec: -60.833976, pc: 1.3248, mag: -0.01, ci: 0.71, label: true },
  { name: 'バーナード星', ra: 17.963472, dec: 4.693388, pc: 1.8238, mag: 9.54, ci: 1.57, label: true },
  { name: 'ウォルフ 359', ra: 10.941484, dec: 7.01532, pc: 2.3906, mag: 13.45, ci: 2.0, label: false },
  { name: 'ラランド 21185', ra: 11.055632, dec: 35.969877, pc: 2.5469, mag: 7.49, ci: 1.502, label: false },
  { name: 'シリウス', ra: 6.752481, dec: -16.716116, pc: 2.6371, mag: -1.44, ci: 0.009, label: true },
  { name: 'ロス 154', ra: 18.830369, dec: -23.836232, pc: 2.9698, mag: 10.37, ci: 1.51, label: false },
  { name: 'ロス 248', ra: 23.698379, dec: 44.174924, pc: 3.1686, mag: 12.29, ci: 1.9, label: false },
  { name: 'エリダヌス座 ε 星', ra: 3.548848, dec: -9.458262, pc: 3.2161, mag: 3.72, ci: 0.881, label: true },
  { name: 'ラカーユ 9352', ra: 23.097531, dec: -35.853073, pc: 3.2759, mag: 7.35, ci: 1.483, label: false },
  { name: 'ロス 128', ra: 11.795666, dec: 0.804563, pc: 3.3553, mag: 11.12, ci: 1.746, label: false },
  { name: 'プロキオン', ra: 7.655033, dec: 5.224993, pc: 3.5142, mag: 0.4, ci: 0.432, label: true },
  { name: 'グルームブリッジ 34', ra: 0.306174, dec: 44.022954, pc: 3.5873, mag: 8.09, ci: 1.56, label: false },
  { name: 'ルイテン星', ra: 7.456805, dec: 5.225785, pc: 3.8026, mag: 9.84, ci: 1.573, label: false },
  { name: 'カプタイン星', ra: 5.194169, dec: -45.018417, pc: 3.9114, mag: 8.86, ci: 1.543, label: false },
  { name: 'クリューゲル 60', ra: 22.466642, dec: 57.695875, pc: 4.001, mag: 9.59, ci: 1.613, label: false },
  { name: 'エリダヌス座 ο² 星', ra: 4.254537, dec: -7.652871, pc: 4.9845, mag: 4.43, ci: 0.82, label: false },
  { name: 'アルタイル', ra: 19.846388, dec: 8.868322, pc: 5.1295, mag: 0.76, ci: 0.221, label: true },
  { name: 'カシオペヤ座 η 星', ra: 0.81826, dec: 57.815187, pc: 5.9531, mag: 3.46, ci: 0.587, label: false },
  { name: 'ベガ', ra: 18.61564, dec: 38.783692, pc: 7.6787, mag: 0.03, ci: -0.001, label: true },
  { name: 'フォーマルハウト', ra: 22.960838, dec: -29.622236, pc: 7.7036, mag: 1.17, ci: 0.145, label: true },
  { name: 'ポルックス', ra: 7.755277, dec: 28.026199, pc: 10.3584, mag: 1.16, ci: 0.991, label: true },
  { name: 'デネボラ', ra: 11.817663, dec: 14.57206, pc: 10.9999, mag: 2.14, ci: 0.09, label: false },
  { name: 'アークトゥルス', ra: 14.26103, dec: 19.18241, pc: 11.2575, mag: -0.05, ci: 1.239, label: true },
];
/**
 * もう少し遠くの、よく知られた明るい星（hyg の値。並びは NEARBY_STARS と同じ）。
 * 距離は主にヒッパルコス衛星の視差によるもので、遠い星ほど誤差が大きい。光年に直すと、カペラ 43、北極星 433、ベテルギウス 498、リゲル 863 など。
 */
export const BRIGHT_STARS = [
  { name: 'カペラ', ra: 5.27815, dec: 45.997991, pc: 13.1234, mag: 0.08, ci: 0.795, label: true },
  { name: 'アルデバラン', ra: 4.598677, dec: 16.509301, pc: 20.4332, mag: 0.87, ci: 1.538, label: true },
  { name: 'レグルス', ra: 10.139532, dec: 11.967207, pc: 24.3132, mag: 1.36, ci: -0.087, label: true },
  { name: 'アケルナル', ra: 1.628556, dec: -57.236757, pc: 42.7533, mag: 0.45, ci: -0.158, label: true },
  { name: 'スピカ', ra: 13.419883, dec: -11.161322, pc: 76.5697, mag: 0.98, ci: -0.235, label: true },
  { name: 'カノープス', ra: 6.399195, dec: -52.69566, pc: 94.7867, mag: -0.62, ci: 0.164, label: true },
  { name: '北極星', ra: 2.52975, dec: 89.264109, pc: 132.626, mag: 1.97, ci: 0.636, label: true },
  { name: 'ベテルギウス', ra: 5.919529, dec: 7.407063, pc: 152.6718, mag: 0.45, ci: 1.5, label: true },
  { name: 'アンタレス', ra: 16.490128, dec: -26.432002, pc: 169.7793, mag: 1.06, ci: 1.865, label: true },
  { name: 'リゲル', ra: 5.242298, dec: -8.20164, pc: 264.5503, mag: 0.18, ci: -0.03, label: true },
];
/** 1 pc を光年に直す係数 */
export const LY_PER_PC = LY_PER_KPC / 1000;
/** hyg に載っている、太陽から 20 光年以内・50 光年以内の恒星の数（暗い星の取りこぼしはある） */
export const NEARBY_COUNTS = { within20ly: 109, within50ly: 981 };
/** 局所泡: 太陽を含む、気体の薄い空洞。幅 約 1000 光年（cfaBubble・zucker2022） */
export const LOCAL_BUBBLE = { radiusLy: 500 };
/** 天の川銀河の、星の円盤の直径 [光年]（nasaMilkyWay） */
export const GALAXY_DIAMETER_LY = 100000;

/** 赤道座標（赤経 [時]・赤緯 [度]、J2000）の向き → 銀河座標の単位ベクトル */
export function equatorialToGalactic(raHours, decDeg, out = [0, 0, 0]) {
  const ra = raHours * 15 * DEG, dec = decDeg * DEG, c = Math.cos(dec);
  const x = c * Math.cos(ra), y = c * Math.sin(ra), z = Math.sin(dec), m = EQ_TO_GAL;
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}

/** 光が進む時間の日本語の表記（秒 → 「8 分 19 秒」「4.2 時間」「4.2 年」など） */
export function fmtLightTime(sec) {
  const yr = sec / (365.25 * 86400);
  if (yr >= 1e4) return `${(Math.round(yr / 1000) / 10).toLocaleString('ja-JP')} 万年`;
  if (yr >= 100) return `${(Math.round(yr / 10) * 10).toLocaleString('ja-JP')} 年`;
  if (yr >= 0.995) return `${yr.toFixed(yr >= 9.95 ? 0 : 1)} 年`;
  if (sec >= 2 * 86400) return `${(sec / 86400).toFixed(sec >= 20 * 86400 ? 0 : 1)} 日`;
  if (sec >= 2 * 3600) return `${(sec / 3600).toFixed(1)} 時間`;
  if (sec >= 120) return `${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒`;
  return `${sec.toFixed(0)} 秒`;
}
/** 長さ [AU] の日本語の表記（AU か光年の、読みやすい方で） */
export function fmtLength(au) {
  const ly = au / AU_PER_LY;
  if (ly >= 1e4) return `${(Math.round(ly / 1000) / 10).toLocaleString('ja-JP')} 万光年`;
  if (ly >= 100) return `${(Math.round(ly / 10) * 10).toLocaleString('ja-JP')} 光年`;
  if (ly >= 0.8) return `${ly.toFixed(ly >= 10 ? 0 : 1)} 光年`;
  if (au >= 1e4) return `${(Math.round(au / 1000) / 10).toLocaleString('ja-JP')} 万 AU`;
  if (au >= 100) return `${(Math.round(au / 10) * 10).toLocaleString('ja-JP')} AU`;
  return `${au.toFixed(au >= 10 ? 0 : 1)} AU`;
}

const _vd = VOYAGERS.map(v => Math.hypot(...v.pos));
/**
 * スケールの旅の段階。field は、その段階で画面の短い辺に収める長さ [AU]。
 * sizeText は大きさの一言、note は説明、source は SOURCES の id。
 */
export const SCALE_STAGES = [
  { id: 'earth', label: '地球の軌道', field: 3.4,
    sizeText: '半径 1 AU（1 億 4960 万 km）。光で 8 分 19 秒',
    note: '太陽と地球の距離が 1 天文単位（AU）。以下、この物差しで測る。黄道面（惑星の公転面）は、銀河面に対して約 60° 傾いている',
    source: 'nasaFactSheet' },
  { id: 'planets', label: '惑星の軌道', field: 96,
    sizeText: `海王星まで ${(4515.0 / 149.6).toFixed(1)} AU。光で ${fmtLightTime(4515.0 / 149.6 * LIGHT_SEC_PER_AU)}`,
    note: `8 つの惑星の軌道。その外に、氷の小天体が帯になったカイパーベルト（主な領域は ${KUIPER_BELT.inner}〜${KUIPER_BELT.outer} AU）が広がる`,
    source: 'nasaKuiper' },
  { id: 'helio', label: '太陽圏とボイジャー', field: 560,
    sizeText: `ヘリオポーズまで 約 ${HELIOPAUSE_AU} AU。ボイジャー 1 号は ${_vd[0].toFixed(0)} AU（光で ${fmtLightTime(_vd[0] * LIGHT_SEC_PER_AU)}）`,
    note: `太陽風が届く範囲（太陽圏）の果てがヘリオポーズ。ボイジャー 1 号は ${VOYAGERS[0].heliopauseAU} AU（2012 年）、2 号は ${VOYAGERS[1].heliopauseAU.toFixed(0)} AU（2018 年）で越えた。`
      + `人類がいちばん遠くへ送った探査機は、49 年かけて、光で 1 日の距離にいる（2026 年 12 月の位置。2 号は ${_vd[1].toFixed(0)} AU）`,
    source: 'nasaVoyager' },
  { id: 'oort', label: 'オールトの雲', field: 2.7e5,
    sizeText: `内縁 2,000〜5,000 AU、外縁は 1 万〜10 万 AU（${(OORT_CLOUD.outer / AU_PER_LY).toFixed(1)} 光年）`,
    note: '長周期の彗星のふるさとと考えられている、氷の小天体の殻。直接は観測されておらず、広がりは推定。太陽の重力が及ぶ範囲のおおよその果て。ボイジャー 1 号が内縁に着くのは約 300 年後',
    source: 'nasaOort' },
  { id: 'nearest', label: 'いちばん近い星', field: 26 * AU_PER_LY,
    sizeText: `プロキシマ・ケンタウリまで ${(NEARBY_STARS[0].pc * LY_PER_PC).toFixed(2)} 光年（${Math.round(NEARBY_STARS[0].pc * AU_PER_KPC / 1000 / 1000) / 10} 万 AU）`,
    note: `いちばん近い恒星でも、海王星までの距離の約 ${Math.round(NEARBY_STARS[0].pc * AU_PER_KPC / 1000 / (4515.0 / 149.6) / 100) * 100} 倍。ボイジャー 1 号の速さ（秒速 17 km）で約 7 万 5 千年かかる。シリウスまで ${(NEARBY_STARS[5].pc * LY_PER_PC).toFixed(1)} 光年`,
    source: 'hyg' },
  { id: 'neighbors', label: '近くの星々', field: 95 * AU_PER_LY,
    sizeText: `ベガまで ${(NEARBY_STARS[19].pc * LY_PER_PC).toFixed(0)} 光年、アークトゥルスまで ${(NEARBY_STARS[23].pc * LY_PER_PC).toFixed(0)} 光年`,
    note: `夜空の明るい星の多くは、数十光年の近所の星。星表（HYG）には、20 光年以内に ${NEARBY_COUNTS.within20ly} 個、50 光年以内に ${NEARBY_COUNTS.within50ly} 個の恒星が載っている（暗い星の取りこぼしはある）。絵に出しているのは、その一部`,
    source: 'hyg' },
  { id: 'bubble', label: '局所泡', field: 1700 * AU_PER_LY,
    sizeText: `幅 約 ${LOCAL_BUBBLE.radiusLy * 2} 光年`,
    note: '太陽は、気体の薄い大きな空洞（局所泡）の中にいる。約 1400 万年前から続いた超新星爆発が気体を押しのけて作ったもので、500 光年以内の若い星や星を生む雲は、ほとんどがこの泡の表面にある。'
      + `星表（HYG）の距離では、北極星が約 ${Math.round(BRIGHT_STARS[6].pc * LY_PER_PC / 10) * 10} 光年、ベテルギウスが約 ${Math.round(BRIGHT_STARS[7].pc * LY_PER_PC / 10) * 10} 光年（遠い星ほど誤差が大きい）`,
    source: 'cfaBubble' },
  { id: 'arm', label: 'オリオン腕', field: 25000 * AU_PER_LY,
    sizeText: `円盤の厚みは 約 ${Math.round(DISK.thinScaleHeight * 2 * LY_PER_KPC / 100) * 100} 光年（薄い円盤の尺度の 2 倍）`,
    note: '太陽は、いて腕とペルセウス腕の間の、短い枝（オリオン腕・局所腕）のあたりにいる。銀河の円盤は、広さに対してとても薄い',
    source: 'reid2019' },
  { id: 'galaxy', label: '天の川銀河', field: 125000 * AU_PER_LY,
    sizeText: `円盤の直径 約 ${GALAXY_DIAMETER_LY / 10000} 万光年。銀河中心まで ${f0round(SUN_NOW.R0Measured * LY_PER_KPC, 100)} 光年`,
    note: 'およそ 1000 億個の恒星の集まり。光でも、端から端まで 10 万年かかる。太陽系は、中心と円盤の端の中ほどを、2 億年あまりかけて回っている',
    source: 'nasaMilkyWay' },
];
function f0round(x, step) { return (Math.round(x / step) * step).toLocaleString('ja-JP'); }

// ---------------------------------------------------------------------------
// 軌道の上に置く目印（出典のある出来事だけ。「その時、太陽系は銀河のどこにいたか」を見るためのもの）
// ---------------------------------------------------------------------------
// 銀河の中の位置と、地球の出来事との因果関係は確かめられていない（feng2013: 大量絶滅の記録は、太陽の軌道の
// モデルでなくても、でたらめな分布で同じくらいよく説明できる）。目印は、時間の物差しとして置く。
export const MARKERS = [
  { tMyr: -13.6, label: 'ラドクリフ波を通過', when: '最も近づいたのは 1480〜1240 万年前', source: 'maconi2025' },
  { tMyr: -66.04, label: '恐竜の絶滅', when: '6604 万年前', source: 'renne2013' },
  { tMyr: -251.9, label: 'ペルム紀末の大量絶滅', when: '2 億 5190 万年前', source: 'burgess2014' },
];
/** 太陽系の年齢 [Myr]（最古の固体 CAI の年代。connelly2012: 4567.30 ± 0.16） */
export const SOLAR_SYSTEM_AGE_MYR = 4567.3;

// ---------------------------------------------------------------------------
// 事実の一覧（画面にそのまま並べられる形。数値は上の定数と、この計算の結果から作る）
// ---------------------------------------------------------------------------
const f0 = x => Math.round(x).toLocaleString('ja-JP');
/** 百万年の単位の長さ → 「2.26 億年」「8950 万年」のような日本語の表記 */
export function fmtMyr(myr, digits = 2) {
  const a = Math.abs(myr);
  if (a >= 100) return `${(a / 100).toFixed(digits)} 億年`;
  return `${(Math.round(a * 10) * 10).toLocaleString('ja-JP')} 万年`;
}
/**
 * @returns {{label:string, value:string, note:string, source:{text:string, url:string}, computed:boolean}[]}
 *   computed が真のものは「この計算の結果」（モデルに依存する値）、偽のものは観測値そのもの
 */
export function galaxyFacts(props = orbitProperties()) {
  const src = id => SOURCES[id];
  const g = SUN_GALACTIC_MOTION, apex = SUN_APEX_MOTION, cmb = SUN_CMB_MOTION;
  const measuredPeriod = 2 * Math.PI / (SUN_ANGULAR_SPEED_MEASURED * KMS);
  return [
    { label: '銀河中心までの距離', value: `${SUN_NOW.R0Measured.toFixed(3)} kpc（約 ${f0(SUN_NOW.R0Measured * LY_PER_KPC / 100) * 100} 光年）`,
      note: '銀河中心のブラックホール（いて座 A*）を回る星の軌道から、幾何学的に測った値。誤差は 0.3%。計算に使うモデルは 8.40 kpc を前提にしている',
      source: src('gravity2019'), computed: false },
    { label: '銀河面からの高さ', value: `北へ ${(SUN_NOW.z0 * 1000).toFixed(1)} pc（約 ${f0(SUN_NOW.z0 * LY_PER_KPC)} 光年）`,
      note: 'いま太陽は、銀河面のわずかに北側にいて、さらに北へ動いている', source: src('bennett2019'), computed: false },
    { label: '銀河を回る速さ', value: `秒速 約 ${f0(g.speed)} km（時速 約 ${f0(g.speed * 3600 / 1e4)} 万 km）`,
      note: `銀経 ${g.l.toFixed(0)}°・銀緯 ${g.b.toFixed(0)}°（はくちょう座のあたり）へ向かっている。銀河北極から見て時計回り`,
      source: src('irrgang2013'), computed: true },
    { label: '1 周にかかる時間（銀河年）', value: `約 ${fmtMyr(props.azimuthalPeriod)}`,
      note: `軌道を何周ぶんも計算して平均した値。いて座 A* の固有運動から直接求めた「いまの角速度」のままなら 1 周 ${fmtMyr(measuredPeriod)}`
        + '（いまは軌道の内側寄りにいて、平均より速く回っている）。総説では約 2.35 億年という値も使われてきた（Bailer-Jones 2009）',
      source: src('reid2020'), computed: true },
    { label: '上下の波', value: `約 ${fmtMyr(props.verticalPeriod)}で 1 往復、銀河面から最大 約 ${f0(props.zMax * 1000)} pc（${f0(props.zMax * LY_PER_KPC)} 光年）`,
      note: `円盤の星と気体の重力に引き戻されて、銀河面を約 ${fmtMyr(props.verticalPeriod / 2)}ごとに横切る。銀河を 1 周する間に、約 ${(props.azimuthalPeriod / props.verticalPeriod).toFixed(1)} 回上下する。`
        + '波の高さは円盤の厚み（尺度 約 300 pc）の内側で、円盤の外へ飛び出すわけではない。古典的な見積もりは、横切る間隔 2600〜3700 万年・最大の高さ 49〜93 pc',
      source: src('bahcall1985'), computed: true },
    { label: '内外の揺れ', value: `銀河中心から ${props.rMin.toFixed(2)}〜${props.rMax.toFixed(2)} kpc の間を、約 ${fmtMyr(props.radialPeriod)}で 1 往復`,
      note: '太陽は、近くの星々の平均より少し速く回っているので、軌道は真円ではなく、いまは銀河中心に最も近いあたりにいる。軌道は閉じず、花びらのような形を描く',
      source: src('schoenrich2010'), computed: true },
    { label: '太陽系が生まれてから', value: `約 ${f0(SOLAR_SYSTEM_AGE_MYR / props.azimuthalPeriod)} 周`,
      note: `太陽系の年齢 45 億 6730 万年を、この計算の 1 周の時間で割った目安（銀河も太陽の軌道も、この間に変わってきたはず）`,
      source: src('connelly2012'), computed: true },
    { label: '黄道面の傾き', value: `銀河面に対して 約 ${ECLIPTIC_TILT_DEG.toFixed(1)}°`,
      note: '惑星の公転面は、太陽系が進む向きに対して立っているわけでも寝ているわけでもなく、斜めに傾いている。だから惑星の軌跡は、進行方向に対して斜めに引き伸ばされたらせんになる',
      source: src('hipparcos'), computed: false },
    { label: '惑星は太陽の後ろを付いていくのではない', value: '太陽のまわりを回りながら、太陽の前にも後ろにも出る',
      note: '「太陽が先頭を走り、惑星が渦を巻いて引きずられる」という動画が広まったが、誤り。らせんを描くこと自体は正しいが、惑星どうしが渦のように影響し合っているわけではない',
      source: src('plait2013'), computed: false },
    { label: '近くの星々に対して', value: `秒速 約 ${apex.speed.toFixed(1)} km`,
      note: `まわりの星の平均の流れ（局所静止基準）から見た太陽の動き。向きは銀経 ${apex.l.toFixed(0)}°・銀緯 ${apex.b.toFixed(0)}°（ヘルクレス座のあたり。太陽向点）`,
      source: src('schoenrich2010'), computed: false },
    { label: '宇宙背景放射に対して', value: `秒速 ${cmb.speed.toFixed(2)} km`,
      note: `宇宙マイクロ波背景放射がわずかに片寄って見えることから測った、太陽系の動き。向きは銀経 ${cmb.l.toFixed(1)}°・銀緯 ${cmb.b.toFixed(1)}°（しし座とコップ座の境のあたり）。`
        + '地球の公転（秒速 約 30 km）、太陽の銀河公転、銀河そのものの動き、が重なっている',
      source: src('planck2018'), computed: false },
    { label: 'ラドクリフ波', value: '太陽の近くにある、長さ 約 2.7 kpc（約 9000 光年）の、波打つ気体の連なり',
      note: '2020 年に見つかった。星を生む雲が、銀河面を上下にうねりながら連なっている。波そのものが揺れ動いていることも分かった（2024 年）。太陽系は 1820〜1150 万年前（最も近づいたのは 1480〜1240 万年前）に、そのオリオン座のあたりを通り抜けたと見積もられている（2025 年）',
      source: src('alves2020'), computed: false },
  ];
}
