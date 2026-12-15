// ISS の船内の道筋の上の行き方（js/mission/issRoute.js）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findRoute, nearestOnRails, goTo, stepRoute } from '../js/mission/issRoute.js';

const P = (x, y, z = 0) => ({ x, y, z });
const rail = (a, b) => ({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) });
// T 字に枝が出て、先で輪になる道筋と、離れた 1 本:
//   0: (0,0)→(4,0)   1: (8,0)→(4,0)（向きが逆）   2: (4,0)→(4,3)   3: (4,3)→(8,3)   4: (8,3)→(8,0)   5: 離れた線分
const rails = [rail(P(0, 0), P(4, 0)), rail(P(8, 0), P(4, 0)), rail(P(4, 0), P(4, 3)), rail(P(4, 3), P(8, 3)), rail(P(8, 3), P(8, 0)), rail(P(20, 0), P(22, 0))];
const pos = ({ seg, s }, on = rails) => { const { a, b, len } = on[seg]; return [a.x + (b.x - a.x) * s / len, a.y + (b.y - a.y) * s / len]; };

/** 行き方が途切れていない（前の区間の終わりと、次の区間の始まりが同じ点） */
function checkContinuous(route, from, to) {
  let p = pos(from), sum = 0;
  for (const l of route.legs) {
    const q = pos({ seg: l.seg, s: l.s0 });
    assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6, `途切れている: ${p} → ${q}`);
    p = pos({ seg: l.seg, s: l.s1 });
    sum += Math.abs(l.s1 - l.s0);
  }
  const q = pos(to);
  assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6, '行き先に着かない');
  assert.ok(Math.abs(sum - route.length) < 1e-9, `長さ ${sum} と ${route.length}`);
}

test('船内の道筋: 分かれ道をたどる、いちばん短い行き方になる', () => {
  const cases = [
    [{ seg: 0, s: 1 }, { seg: 0, s: 3 }, 2],        // 同じ線分の中
    [{ seg: 0, s: 1 }, { seg: 1, s: 3 }, 4],        // 向きが逆の線分へまっすぐ
    [{ seg: 0, s: 1 }, { seg: 2, s: 2 }, 5],        // 枝へ曲がる
    [{ seg: 0, s: 4 }, { seg: 4, s: 2 }, 5],        // 輪の近い側（下: 4 ＋ 1。上なら 3 ＋ 4 ＋ 2）
    [{ seg: 0, s: 4 }, { seg: 3, s: 1 }, 4],        // 輪のもう片方（上: 3 ＋ 1）
  ];
  for (const [from, to, length] of cases) {
    const r = findRoute(rails, from, to);
    assert.ok(Math.abs(r.length - length) < 1e-9, `長さ ${r.length}（期待 ${length}）`);
    checkContinuous(r, from, to);
  }
});

test('船内の道筋: つながっていない所へは行けない。同じ点なら動かない', () => {
  assert.equal(findRoute(rails, { seg: 0, s: 1 }, { seg: 5, s: 1 }), null);
  assert.equal(findRoute(rails, { seg: 0, s: 1 }, { seg: 0, s: 1 }).length, 0);
  assert.equal(findRoute(rails, { seg: 0, s: 4 }, { seg: 2, s: 0 }).length, 0);
});

test('船内の道筋: 滑らかに動き出し、角で緩め、飛ばずに行き先で止まる（コマの速さによらない）', () => {
  const from = { seg: 0, s: 0 }, to = { seg: 3, s: 4 };            // まっすぐ 4 m → 直角に 3 m → 直角に 4 m
  for (const dt of [1 / 120, 1 / 60, 0.1]) {
    const run = goTo(rails, from, to);
    let p = pos(from), v0 = 0, t = 0, vmax = 0, corner = Infinity, done = false;
    while (!done && t < 60) {
      done = stepRoute(rails, run, dt);
      t += dt;
      const q = pos(run), d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      assert.ok(d <= 1.8 * dt + 1e-3, `1 コマで ${d} m 飛んだ`);
      assert.ok(run.v - v0 <= 1.2 * dt + 1e-9, '急に速くなった');
      if (Math.hypot(q[0] - 4, q[1]) < 0.02) corner = Math.min(corner, run.v);
      vmax = Math.max(vmax, run.v);
      p = q; v0 = run.v;
    }
    assert.ok(done && Math.hypot(p[0] - 8, p[1] - 3) < 1e-9, `着かない: ${p}（${t} 秒）`);
    assert.ok(vmax > 1.4 && t > 6 && t < 14, `速さ ${vmax}・時間 ${t}`);
    if (dt < 0.02) assert.ok(corner < 0.6, `角で緩まない: ${corner}`);
  }
  assert.equal(stepRoute(rails, goTo(rails, from, from), 0.1), true);   // 動かない時は、すぐ終わる
});

test('船内の道筋: 進んでいる途中で行き先を変えても、急に止まらず・飛ばずに着く', () => {
  // まっすぐな 3 本の線分（2 本目は向きが逆）。x = 10 と 12 が継ぎ目
  const long = [rail(P(0, 0), P(10, 0)), rail(P(12, 0), P(10, 0)), rail(P(12, 0), P(30, 0))], dt = 1 / 60;
  const at = x => (x <= 10 ? { seg: 0, s: x } : x <= 12 ? { seg: 1, s: 12 - x } : { seg: 2, s: x - 12 });
  // 右端へ進んでいて、x を過ぎた時に行き先を変える: 先、来た側、止まりきれないほど近く、継ぎ目のすぐ手前、もう着く所
  for (const [x, x1] of [[6, 20], [6, 2], [6, 6.5], [9.98, 3], [11.99, 12.1], [29.9, 1]]) {
    let run = goTo(long, at(0), at(30)), p = 0, w = 0, done = false, k = 0, turned = false, far = 0;
    while (!done && k++ < 6000) {
      if (!turned && p >= x) { turned = true; run = goTo(long, { seg: run.seg, s: run.s }, at(x1), run); }
      done = stepRoute(long, run, dt);
      const q = pos(run, long)[0], now = (q - p) / dt;                     // 右へ向かう速さ
      assert.ok(Math.abs(now - w) <= 3 * dt + 1e-6, `${x} で ${x1} へ: 速さが ${w} → ${now} に飛んだ`);
      p = q; w = now; far = Math.max(far, p);
    }
    assert.ok(turned && done && Math.abs(p - x1) < 1e-9 && Math.abs(w) < 0.06, `${x1} に着いて止まらない（${p}、${w} m/s）`);
    assert.ok(far <= Math.max(x1, x + 0.65), `行き過ぎた: ${far}`);
  }
});

test('船内の道筋: 点にいちばん近い道筋の上の点', () => {
  assert.deepEqual(nearestOnRails(rails, P(1, -0.5)), { seg: 0, s: 1, d: 0.5 });
  const n = nearestOnRails(rails, P(6, 3.2));
  assert.equal(n.seg, 3);
  assert.ok(Math.abs(n.s - 2) < 1e-9 && Math.abs(n.d - 0.2) < 1e-9);
  assert.equal(nearestOnRails(rails, P(-3, 0)).s, 0);   // 端の外は、端に留める
});
