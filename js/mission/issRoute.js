// ISS の船内の道筋（線分の集まり）の上の、点から点への行き方。THREE・DOM に依存しない。
// 道筋は js/mission/issModules.js の rails（モジュールの軸と、ハッチをくぐる線）。端の点を共有する線分どうしがつながる。
// 点は { seg: 線分の番号, s: 線分の始まりからの距離 [m] } で表す。

const EPS2 = 1e-6;          // 端の点が同じとみなす距離の 2 乗 [m²]（js/mission/issView.js の stepWalk と同じ）
const dist2 = (p, q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;

/** 点 p にいちばん近い、道筋の上の点。d は p からの距離 [m] */
export function nearestOnRails(rails, p) {
  let best = { seg: 0, s: 0, d: Infinity };
  for (let k = 0; k < rails.length; k++) {
    const { a, b, len } = rails[k];
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, uz = (b.z - a.z) / len;
    const s = Math.max(0, Math.min(len, (p.x - a.x) * ux + (p.y - a.y) * uy + (p.z - a.z) * uz));
    const d = Math.hypot(a.x + ux * s - p.x, a.y + uy * s - p.y, a.z + uz * s - p.z);
    if (d < best.d) best = { seg: k, s, d };
  }
  return best;
}

/**
 * from から to へ、道筋の上のいちばん短い行き方。
 * @param {{a:{x:number,y:number,z:number}, b:{x:number,y:number,z:number}, len:number}[]} rails
 * @returns {{legs:{seg:number, s0:number, s1:number}[], length:number}|null}
 *   legs: 通る線分と、その中の進み方（s0 → s1）。つながっていなければ null
 */
export function findRoute(rails, from, to) {
  if (from.seg === to.seg) return { legs: [{ seg: from.seg, s0: from.s, s1: to.s }], length: Math.abs(to.s - from.s) };
  // 線分の端を節にした最短経路（線分は数十本なので、毎回総当たりで足りる）。節は 線分の番号 × 2 ＋（終わりの端なら 1）
  const n = rails.length * 2;
  const pt = v => (v & 1 ? rails[v >> 1].b : rails[v >> 1].a), at = v => (v & 1 ? rails[v >> 1].len : 0);
  const cost = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
  cost[from.seg * 2] = from.s;
  cost[from.seg * 2 + 1] = rails[from.seg].len - from.s;
  for (;;) {
    let v = -1;
    for (let i = 0; i < n; i++) if (!done[i] && cost[i] < Infinity && (v < 0 || cost[i] < cost[v])) v = i;
    if (v < 0) break;
    done[v] = true;
    const relax = (w, c) => { if (c < cost[w]) { cost[w] = c; prev[w] = v; } };
    relax(v ^ 1, cost[v] + rails[v >> 1].len);                                    // 同じ線分の反対の端
    for (let w = 0; w < n; w++) if (w >> 1 !== v >> 1 && dist2(pt(v), pt(w)) < EPS2) relax(w, cost[v]);   // つながっている端
  }
  const ends = [to.seg * 2, to.seg * 2 + 1], left = v => Math.abs(at(v) - to.s);
  const last = cost[ends[0]] + left(ends[0]) <= cost[ends[1]] + left(ends[1]) ? ends[0] : ends[1];
  if (!(cost[last] < Infinity)) return null;
  const nodes = [];
  for (let v = last; v >= 0; v = prev[v]) nodes.unshift(v);
  const legs = [{ seg: from.seg, s0: from.s, s1: at(nodes[0]) }];
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i] >> 1 === nodes[i - 1] >> 1) legs.push({ seg: nodes[i] >> 1, s0: at(nodes[i - 1]), s1: at(nodes[i]) });
  }
  legs.push({ seg: to.seg, s0: at(last), s1: to.s });
  return { legs: legs.filter(l => Math.abs(l.s1 - l.s0) > 1e-9), length: cost[last] + left(last) };
}

// 進み方: ゆっくり動き出し、曲がり角で緩め、行き先の手前から緩めて止まる
const ACCEL = 1.2;                           // 速さの変え方 [m/s²]
const CRUISE_MIN = 0.9, CRUISE_MAX = 1.8;    // 途中の速さ [m/s]（遠いほど速く。5 秒ほどで着く距離までは、いちばん遅い方）
const CORNER_SPEED = 0.5;                    // 直角に曲がる時の速さ [m/s]
const BRAKE = 3;                             // 途中で行き先を変えた時の、緩め方の上限 [m/s²]

/** findRoute の行き方を、速さ v で進み始める。seg・s は、いまの場所 */
function startRoute(rails, from, { legs, length }, v = 0) {
  const dir = ({ seg, s0, s1 }) => {
    const { a, b, len } = rails[seg], k = Math.sign(s1 - s0) / len;
    return [(b.x - a.x) * k, (b.y - a.y) * k, (b.z - a.z) * k];
  };
  // 区間の終わりでの速さの上限。まっすぐ続くなら緩めず、直角より鋭い角では CORNER_SPEED。最後は止まる
  const caps = legs.map((l, i) => {
    if (i === legs.length - 1) return 0;
    const p = dir(l), q = dir(legs[i + 1]), c = Math.max(0, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
    return CORNER_SPEED + (CRUISE_MAX - CORNER_SPEED) * c;
  });
  return { legs, caps, i: 0, seg: from.seg, s: from.s, v, cruise: Math.max(CRUISE_MIN, Math.min(CRUISE_MAX, length / 5)), next: null };
}

/** 加速度 a で緩めて、この先の角と行き先に間に合う、いまの速さの上限 [m/s] */
function speedLimit({ legs, caps, i, s }, a) {
  let lim = Infinity, d = 0;
  for (let j = i; j < legs.length; j++) {
    d += Math.abs(legs[j].s1 - (j === i ? s : legs[j].s0));
    lim = Math.min(lim, Math.sqrt(caps[j] ** 2 + 2 * a * d));
  }
  return lim;
}

/**
 * to へ進み始める。返すものを、毎コマ stepRoute に渡す（行けなければ、run のまま）。
 * 進んでいる途中（run）で、向きが逆か、近すぎて止まりきれない所を選んだ時は、いまの道の先でいったん止まってから向かう
 * @param {{seg:number, s:number}} from いまの場所
 */
export function goTo(rails, from, to, run = null) {
  const r = findRoute(rails, from, to);
  if (!r) return run;
  if (!run || run.v < 0.05 || !run.legs.length) return startRoute(rails, from, r);
  const old = run.legs[run.i], first = r.legs[0];
  if (first && first.seg === old.seg && (first.s1 - first.s0) * (old.s1 - old.s0) > 0) {
    const go = startRoute(rails, from, r, run.v);
    if (run.v <= speedLimit(go, BRAKE)) return go;
  }
  run.next = to;
  return run;
}

/** dt 秒だけ進める。いまの場所は run.seg と run.s。着いたら true */
export function stepRoute(rails, run, dt) {
  const { legs } = run;
  let arrived = !legs.length;
  if (!arrived) {
    const want = run.next ? 0 : Math.min(run.v + ACCEL * dt, run.cruise, speedLimit(run, ACCEL));
    run.v = Math.max(want, run.v - BRAKE * dt);
    let rem = run.v * dt;
    for (;;) {
      const l = legs[run.i], left = Math.abs(l.s1 - run.s);
      run.seg = l.seg;
      if (rem < left - 1e-4) { run.s += Math.sign(l.s1 - l.s0) * rem; break; }
      run.s = l.s1;
      if (run.i === legs.length - 1) { arrived = true; break; }
      rem -= Math.min(rem, left);
      run.s = legs[++run.i].s0;
    }
  }
  if (!run.next) return arrived;
  // 行き先を変えた: 止まった所から、新しい行き先へ
  if (arrived || run.v === 0) Object.assign(run, startRoute(rails, run, findRoute(rails, run, run.next)));
  return false;
}
