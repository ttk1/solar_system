// 天体データ。THREE・DOM に依存しない。
//
//  pos/vel: NASA/JPL HORIZONS (DE441) から取得した元期（2000-01-01 00:00:00 TDB, JD 2451544.5）の
//           太陽系重心 (SSB) 基準の状態ベクトル。座標系は黄道面・J2000.0。pos [AU], vel [AU/day]。
//           取得の手順は README の「初期天体データの取得方法」。
//  gm:      重力パラメータ GM [m^3/s^2]。質量 × G ではなく GM を直接持つ（観測から高精度に決まるのは GM）。
//           惑星は「惑星系重心」の GM（本体＋衛星）。地球・月だけ本体の GM。冥王星も冥王星系。
//           どれも JPL の暦 DE441 のヘッダーの定数（GMS・GM1〜GM9・GMB と EMRAT・MA0001 など。単位 AU³/日² を
//           AU = 149597870.7 km で直した値。https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de441/header.441、2026-12-14 に取得）。
//           地球と月は GMB（地球＋月）を EMRAT（地球/月）で分けた値。
//           注意: HORIZONS の天体の物理データの欄に出る GM は、木星などでは本体だけ（衛星を含まない）の値で、
//           惑星系重心の位置と組み合わせると力が足りない（木星で 0.02%。2100 年に、地球が太陽から見て 約 440 km、
//           木星が 約 2 万 km ずれていた。docs/implementation.md の「物理」）。
//  radiusKm:   実際の（体積等価の）半径 [km]
//  showRadius: 誇張表示の半径 [描画ユニット]（見やすさ優先。実スケール表示では radiusKm から計算する）
//  flattening: 扁平率（赤道半径に対する極方向のつぶれ）。木星・土星で目に見える
//  pole:    IAU の自転モデル（WGCCRE 2015）。北極の赤経 ra・赤緯 dec [度, ICRF]、本初子午線の角 w0 [度] と
//           その速さ wRate [度/日]（J2000.0 TDB からの日数 d に対し W = w0 + wRate·d）。
//           地球だけは歳差つきの専用の式を使う（js/sim/orientation.js）。
//  texture: textures/ の画像（Solar System Scope, CC BY 4.0）。読めない時は手続き生成の絵で代える。
export const BODIES = [
  { id: 'sun', name: '太陽', en: 'Sun', kind: 'star', gm: 1.32712440041279419e20,
    radiusKm: 695700, showRadius: 12, color: 0xffcc33, flattening: 0,
    pole: { ra: 286.13, dec: 63.87, w0: 84.176, wRate: 14.1844 },
    texture: 'textures/2k_sun.jpg',
    pos: [-7.139867342351966e-3, -2.792293024590130e-3, 2.063456515496323e-4],
    vel: [5.374261984736907e-6, -7.410968933449048e-6, -9.423856739196387e-8] },
  { id: 'mercury', name: '水星', en: 'Mercury', kind: 'planet', gm: 2.20318685514e13,
    radiusKm: 2439.7, showRadius: 2.2, color: 0xa9a9a9, flattening: 0,
    pole: { ra: 281.0103, dec: 61.4155, w0: 329.5988, wRate: 6.1385108 },
    texture: 'textures/2k_mercury.jpg',
    pos: [-1.478679470531864e-1, -4.466932510516238e-1, -2.313921354816243e-2],
    vel: [2.117424562091145e-2, -7.105386389490768e-3, -2.522925269286375e-3] },
  { id: 'venus', name: '金星', en: 'Venus', kind: 'planet', gm: 3.2485859200e14,
    radiusKm: 6051.8, showRadius: 3.6, color: 0xe8c87a, flattening: 0,
    pole: { ra: 272.76, dec: 67.16, w0: 160.20, wRate: -1.4813688 },
    texture: 'textures/2k_venus_atmosphere.jpg', atmosphere: { color: [1.0, 0.86, 0.6], strength: 0.9, height: 0.035 },
    pos: [-7.257700842628457e-1, -2.529609371887610e-2, 4.137818693791793e-2],
    vel: [5.189070091302415e-4, -2.031355259141011e-2, -3.072687586355490e-4] },
  { id: 'earth', name: '地球', en: 'Earth', kind: 'planet', gm: 3.9860043550702266e14,
    radiusKm: 6371.0, showRadius: 3.8, color: 0x2a6dd6, flattening: 0,
    texture: 'textures/2k_earth_daymap.jpg', textureHi: 'textures/8k_earth_daymap.jpg',
    night: 'textures/2k_earth_nightmap.jpg', nightHi: 'textures/8k_earth_nightmap.jpg',
    clouds: 'textures/2k_earth_clouds.jpg',
    atmosphere: { color: [0.35, 0.6, 1.0], strength: 1.0, height: 0.025 },
    pos: [-1.756645157282301e-1, 9.659910118824406e-1, 2.022251612712026e-4],
    vel: [-1.722857157049219e-2, -3.015071218794761e-3, -5.861283850800269e-8] },
  // 月: 地球の運動（本体と地球‐月重心の違い）を正しく扱うため、質点として積分する。
  { id: 'moon', name: '月', en: 'Moon', kind: 'moon', parent: 'earth', gm: 4.9028001184575496e12,
    radiusKm: 1737.4, showRadius: 1.4, color: 0xb0b0b0, flattening: 0,
    pole: { ra: 269.9949, dec: 66.5392, w0: 38.3213, wRate: 13.17635815 },
    texture: 'textures/2k_moon.jpg',
    pos: [-1.777878764405764e-1, 9.643741227174606e-1, 4.465857454550972e-4],
    vel: [-1.690468993845242e-2, -3.477070757639961e-3, -1.005406895923388e-6] },
  { id: 'mars', name: '火星', en: 'Mars', kind: 'planet', gm: 4.28283758157561e13,
    radiusKm: 3389.5, showRadius: 2.8, color: 0xc1440e, flattening: 0.00589,
    pole: { ra: 317.681, dec: 52.887, w0: 176.630, wRate: 350.89198226 },
    texture: 'textures/2k_mars.jpg', atmosphere: { color: [0.9, 0.55, 0.4], strength: 0.35, height: 0.02 },
    pos: [1.383221198696930e+0, -2.380201528263098e-2, -3.441166875780344e-2],
    vel: [7.533013826049672e-4, 1.517888771847333e-2, 2.996589800130572e-4] },
  { id: 'jupiter', name: '木星', en: 'Jupiter', kind: 'planet', gm: 1.267127641e17,
    radiusKm: 69911, showRadius: 9, color: 0xd2a679, flattening: 0.06487,
    pole: { ra: 268.056595, dec: 64.495303, w0: 284.95, wRate: 870.536 },
    texture: 'textures/2k_jupiter.jpg', atmosphere: { color: [0.9, 0.8, 0.65], strength: 0.25, height: 0.02 },
    pos: [3.996320240617948e+0, 2.932561322812968e+0, -1.016166899919226e-1],
    vel: [-4.558099055829463e-3, 6.439346910520061e-3, 7.536227172818839e-5] },
  { id: 'saturn', name: '土星', en: 'Saturn', kind: 'planet', gm: 3.79405848418e16,
    radiusKm: 58232, showRadius: 8, color: 0xe3d9a6, flattening: 0.09796,
    pole: { ra: 40.589, dec: 83.537, w0: 38.90, wRate: 810.7939024 },
    texture: 'textures/2k_saturn.jpg', atmosphere: { color: [0.95, 0.88, 0.7], strength: 0.25, height: 0.02 },
    // 環: 画像（Solar System Scope の 2k_saturn_ring_alpha.png）は、内側 → 外側の色と不透明度の帯。
    // 帯の左端・右端が土星の中心から何 km に当たるかは、画像の中のカッシーニの間隙（117,580〜122,170 km）と
    // A 環の外縁（136,775 km）の位置から割り出した（左端 約 70,400 km、右端 約 141,000 km。C 環の内縁と F 環も合う）。
    // inner / outer は赤道半径に対する比
    rings: { inner: 70439 / 60268, outer: 141009 / 60268, texture: 'textures/2k_saturn_ring_alpha.png' },
    pos: [6.401414860101278e+0, 6.565251849775630e+0, -3.689215367531211e-1],
    vel: [-4.285745446165197e-3, 3.884169714004272e-3, 1.027825501934837e-4] },
  { id: 'uranus', name: '天王星', en: 'Uranus', kind: 'planet', gm: 5.7945564e15,
    radiusKm: 25362, showRadius: 5.5, color: 0x9fdce3, flattening: 0.02293,
    pole: { ra: 257.311, dec: -15.175, w0: 203.81, wRate: -501.1600928 },
    texture: 'textures/2k_uranus.jpg', atmosphere: { color: [0.6, 0.9, 0.95], strength: 0.3, height: 0.02 },
    pos: [1.442337762564843e+1, -1.373845004643807e+1, -2.379229549751449e-1],
    vel: [2.683754231364985e-3, 2.665031702164245e-3, -2.487086513248259e-5] },
  { id: 'neptune', name: '海王星', en: 'Neptune', kind: 'planet', gm: 6.8365271005804e15,
    radiusKm: 24622, showRadius: 5.3, color: 0x3f66c9, flattening: 0.01708,
    pole: { ra: 299.36, dec: 43.46, w0: 249.978, wRate: 541.1397757 },
    texture: 'textures/2k_neptune.jpg', atmosphere: { color: [0.4, 0.55, 1.0], strength: 0.35, height: 0.02 },
    pos: [1.680361743975454e+1, -2.499544359984831e+1, 1.274771802323617e-1],
    vel: [2.584743826368553e-3, 1.769358367628613e-3, -9.600326572966503e-5] },
];

// 重力源としてだけ参加する天体（冥王星と主な小惑星）。描画・直列の判定には出さない。
// DE441 などの暦も小惑星を質点として含む。主な 4 個だけでは寄与はごく小さいが、より本物に近いモデルにする。
// DE441 が含むほかの小天体（小惑星・カイパーベルトの天体、合わせて GM が太陽の 約 9e-8）は入れていない。そのうち
// エリス（太陽から 約 96 AU、GM は太陽の 8.4e-9）のぶんだけ、太陽系重心の位置が DE441 と 約 120 km ずれる
// （全天体が一緒にずれるだけなので、太陽・地球から見た位置には効かない。docs/implementation.md の「物理」）。
export const PERTURBERS = [
  { id: 'pluto', name: 'Pluto', gm: 9.755e11,
    pos: [-9.884006460487134e+0, -2.796081998964971e+1, 5.851008355643481e+0],
    vel: [3.034076299948153e-3, -1.545343061016808e-3, -7.122656089324716e-4] },
  { id: 'ceres', name: 'Ceres', gm: 6.262888864441e10,
    pos: [-2.384670160017479e+0, 7.979849433467894e-1, 4.630439590237156e-1],
    vel: [-3.600047968504067e-3, -1.058624433538979e-2, 3.378848061265286e-4] },
  { id: 'vesta', name: 'Vesta', gm: 1.728823287917e10,
    pos: [-1.365527753318191e+0, -1.672221471290490e+0, 2.155802232419442e-1],
    vel: [9.610352589661171e-3, -7.434583262277168e-3, -9.426532268841708e-4] },
  { id: 'pallas', name: 'Pallas', gm: 1.366587814597e10,
    pos: [-8.424063924047979e-1, 1.653001909633650e+0, -1.075587845059179e+0],
    vel: [-1.174474843421834e-2, -4.104535510998074e-3, 3.801225226581635e-3] },
  { id: 'hygiea', name: 'Hygiea', gm: 5.625147645385e9,
    pos: [-2.384253191822651e+0, -1.461885924698006e+0, -1.780903340597545e-1],
    vel: [6.099000124059932e-3, -8.966636323506472e-3, 2.554707610148175e-4] },
];

// 実在の彗星。試験粒子として積分する（重力は受けるが、惑星へは影響しない）。
//  pos/vel: HORIZONS の、元期（2000-01-01 00:00 TDB）・太陽系重心基準・黄道 J2000 の状態ベクトル [AU, AU/day]。
//           取得の形は README の「初期天体データの取得方法」（COMMAND='DES=C/1995 O1;' など。ハレー彗星は
//           1986 年の回帰の軌道解 'DES=1P; CAP<2000;'）。
//  perihelionJD / perihelionAU: 近日点通過の時刻（JD, TDB）と距離。HORIZONS の、近日点の日の日心の接触軌道要素
//           （EPHEM_TYPE='ELEMENTS', CENTER='500@10'）の Tp と QR。テストで、積分した結果と突き合わせる参照値。
//  showAt: 見ごろの日時（UTC）。「見に行く」で移動する先。from は、その時に空に見える地表の場所の例。
//  activity: 尾の明るさ・長さの目安（1 が並みの大彗星。絶対等級の違いをざっくり反映した表示用の係数）
//  非重力効果（ガスの噴出による加速）は入れていないので、元期から離れるほど日単位でずれうる。
export const COMETS = [
  { id: 'halley', name: 'ハレー彗星', en: '1P/Halley', activity: 0.9, perihelionJD: 2446470.958961, perihelionAU: 0.587104,
    showAt: '1986-03-10T19:30Z', note: '約 76 年周期。次の回帰は 2061 年',
    pos: [-1.739252951017343e+1, 1.697528814847330e+1, -7.577434631157570e+0],
    vel: [-1.202343780244329e-3, 2.184005926506089e-3, -6.914017687183939e-4] },
  { id: 'hyakutake', name: '百武彗星', en: 'C/1996 B2', activity: 0.8, perihelionJD: 2450204.894615, perihelionAU: 0.230227,
    showAt: '1996-03-25T12:00Z', note: '1996 年 3 月、地球に 0.10 AU まで接近',
    pos: [-4.547140482628762e+0, -7.525959961768611e+0, -9.759382675061426e+0],
    vel: [-3.124818678449381e-3, -3.711361246329482e-3, -4.626102623742905e-3] },
  { id: 'halebopp', name: 'ヘール・ボップ彗星', en: 'C/1995 O1', activity: 2.2, perihelionJD: 2450539.633099, perihelionAU: 0.914170,
    showAt: '1997-04-01T10:30Z', note: '1997 年春、18 か月にわたり肉眼で見えた大彗星',
    pos: [1.240248202672314e-1, -1.072631952754429e+0, -1.007706356362628e+1],
    vel: [5.877504378565349e-4, -2.990880968242668e-3, -6.893263225735029e-3] },
  { id: 'mcnaught', name: 'マクノート彗星', en: 'C/2006 P1', activity: 1.6, perihelionJD: 2454113.298753, perihelionAU: 0.170732,
    showAt: '2007-01-20T10:30Z', note: '2007 年 1 月、昼間にも見えた。南半球で巨大な尾',
    pos: [-1.906859390562571e+0, -1.983691586584571e+1, -4.683641233261554e+0],
    vel: [5.959975327830290e-4, 5.071669058030625e-3, 1.691803292757250e-3] },
  { id: 'neowise', name: 'ネオワイズ彗星', en: 'C/2020 F3', activity: 1.0, perihelionJD: 2459034.178898, perihelionAU: 0.294651,
    showAt: '2020-07-14T19:30Z', note: '2020 年 7 月、北半球の夕方・明け方の空に',
    pos: [-3.014597017701714e+1, -1.561609019018813e+1, -2.330883425071576e+1],
    vel: [2.650327319752786e-3, 1.650122899576146e-3, 1.884890078772786e-3] },
  { id: 'tsuchinshan', name: '紫金山・アトラス彗星', en: 'C/2023 A3', activity: 1.2, perihelionJD: 2460581.242030, perihelionAU: 0.391423,
    showAt: '2024-10-14T09:15Z', note: '2024 年 10 月、夕方の西の空に長い尾',
    pos: [-2.461459249298172e+1, -3.496376471747115e+1, 2.036696342568448e+1],
    vel: [1.566879626916876e-3, 2.692680257344729e-3, -1.673569443467436e-3] },
];

export const ALL_BODIES = BODIES.concat(PERTURBERS);
export const N_VISIBLE = BODIES.length;

export const SUN = 0;
export const EARTH = BODIES.findIndex(b => b.id === 'earth');
export const MOON = BODIES.findIndex(b => b.id === 'moon');
export const SATURN = BODIES.findIndex(b => b.id === 'saturn');
/** 直列の判定などに使う「惑星」の index（太陽と月を除く） */
export const PLANETS = BODIES.map((b, i) => (b.kind === 'planet' ? i : -1)).filter(i => i >= 0);

export function bodyIndex(id) {
  return BODIES.findIndex(b => b.id === id);
}
