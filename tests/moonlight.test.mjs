import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EARTH, MOON, SUN } from '../js/sim/bodies.js';
import { lunarEclipseInfo } from '../js/sim/events.js';
import { PHYS_DT } from '../js/sim/nbody.js';
import { moonlightRatio, moonPhaseLaw, MOON_FULL_TO_SUN, MOON_MEAN_DIST_M } from '../js/sim/moonlight.js';
import { systemAt, utc } from './helpers.mjs';

// 距離と満ち欠けの変化を除いて、影による減光だけを比べる。
function transmission(sys) {
  const { ratio, alpha, red } = moonlightRatio(sys.p, EARTH, MOON, SUN, sys.v);
  const d = sys.dist(MOON, EARTH);
  const clear = MOON_FULL_TO_SUN * moonPhaseLaw(alpha) * (MOON_MEAN_DIST_M / d) ** 2;
  return { light: ratio / clear, red, alpha };
}

test('月明かり: 2028-12-31 の半影・部分・皆既月食で暗くなり、食の後は元に戻る', () => {
  const sys = systemAt('2028-12-31T12:52:00Z');
  const at = (time, kind) => {
    sys.advanceTo(utc(`2028-12-31T${time}:00Z`), PHYS_DT);
    assert.equal(lunarEclipseInfo(sys).kind, kind, time);
    return transmission(sys);
  };
  const before = at('12:52', 'none'), pen = at('14:52', 'penumbral'), part = at('15:52', 'partial');
  const total = at('16:52', 'total'), after = at('20:52', 'none');
  assert.equal(before.light, 1);
  assert.ok(1 > pen.light && pen.light > part.light && part.light > total.light);
  assert.ok(total.light > 0 && total.light <= 1.001e-4);
  assert.equal(total.red, 1);
  assert.equal(after.light, 1);
  assert.equal(after.red, 0);
});

test('月明かり: 食でない満月では満ち欠けと距離の式のまま', () => {
  const sys = systemAt('2026-06-29T15:00:00Z');
  const { light, red, alpha } = transmission(sys);
  assert.equal(lunarEclipseInfo(sys).kind, 'none');
  assert.ok(alpha < 10);
  assert.equal(light, 1);
  assert.equal(red, 0);
});
