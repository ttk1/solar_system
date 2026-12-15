// 観測地点から見える ISS の通過を、このアプリのモデル（js/mission/issPass.js）で並べる。外部の予報（Heavens-Above など）と
// 突き合わせる時に使う（docs/iss.md の「地表から見上げる ISS」）。
//
// 動かし方（コンテナの中で。リポジトリを読み取り専用でマウントする）:
//   MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none -v "$(pwd -W):/work:ro" -w /work <scripts/_images.sh の NODE_IMAGE> \
//     node tools/list_iss_passes.mjs 2026-12-15T00:00Z 10 35.68 139.77 [最小の仰角 度]
// 出力: 1 行に 1 通過。見え始め・いちばん高い時・見え終わりの UTC と方位・仰角、明るさ（目安）。
import { searchVisiblePass, sunDirSampler, issSkyAt } from '../js/mission/issPass.js';
import { runSync } from '../js/sim/events.js';
import { DAY, DEG } from '../js/sim/constants.js';
import { systemAt, utc, iso } from '../tests/helpers.mjs';

const [from = '2026-12-15T00:00Z', daysArg = '10', latArg = '35.68', lonArg = '139.77', minAltArg = '10'] = process.argv.slice(2);
const lat = Number(latArg), lon = Number(lonArg), days = Number(daysArg), minAlt = Number(minAltArg) * DEG;
const t0 = utc(from), end = t0 + days * DAY;
const sunAt = sunDirSampler(systemAt(from), t0, end + DAY);
const sun = [0, 0, 0];
const altAz = t => { const s = issSkyAt(t, lat, lon, sunAt(t, sun)); return `${(s.az / DEG).toFixed(0).padStart(3)}° ${(s.alt / DEG).toFixed(0).padStart(2)}°`; };
let t = t0;
while (t < end) {
  const r = runSync(searchVisiblePass(t, lat, lon, sunAt, { days: (end - t) / DAY, minAlt }));
  if (!r.pass) break;
  const p = r.pass;
  console.log(`${iso(p.tStart)} ${altAz(p.tStart)}  最大 ${iso(p.tMax)} ${p.az.toFixed(0).padStart(3)}° ${p.alt.toFixed(0).padStart(2)}°  ${iso(p.tEnd)} ${altAz(p.tEnd)}  ${p.mag.toFixed(1)} 等`);
  t = p.tEnd + 60;
}
