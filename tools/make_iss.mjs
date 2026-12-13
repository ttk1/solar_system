// js/mission/issData.js（ISS の軌道のアンカー）と tests/iss_ref.mjs（テストの参照値）を作る道具。Node の標準ライブラリだけ。
// ふだんは bash scripts/update-iss.sh から呼ぶ（取得 → ここで生成と照合 → 誤差の測定 → 置き換え → テスト、を通しで行う。
// 手順は .claude/skills/update-iss-data/SKILL.md）。
//
// 元のデータ: NASA/JPL HORIZONS の ISS（ID -125544。公表されている軌道要素 TLE に基づく軌道）の状態ベクトル。
// HORIZONS は、データを作った日（Revised）の 約 4 週間先までの予報を持ち、ほぼ毎日作り直す。なので、このデータは
// 定期的に取り直す前提で作ってある（始まりは固定、終わりは、その時に HORIZONS が持っている所まで）。
//
// 取得（ネットワークが要るのはここだけ。curl で、リポジトリの外の作業用のフォルダーへ。scripts/update-iss.sh と同じ形）:
//
//   (1) データを作った日と、持っている期間の終わりを知るための問い合わせ（わざと遠い先まで頼む）
//   curl -s -G "https://ssd.jpl.nasa.gov/api/horizons.api" \
//     --data-urlencode "format=text" --data-urlencode "COMMAND='-125544'" --data-urlencode "OBJ_DATA='YES'" \
//     --data-urlencode "MAKE_EPHEM='YES'" --data-urlencode "EPHEM_TYPE='VECTORS'" --data-urlencode "CENTER='500@399'" \
//     --data-urlencode "REF_PLANE='ECLIPTIC'" --data-urlencode "REF_SYSTEM='ICRF'" --data-urlencode "OUT_UNITS='KM-S'" \
//     --data-urlencode "VEC_TABLE='2'" --data-urlencode "CSV_FORMAT='YES'" \
//     --data-urlencode "START_TIME='JD 2455774.5'" --data-urlencode "STOP_TIME='JD 2470000.5'" \
//     --data-urlencode "STEP_SIZE='1 d'" -o probe.txt
//     → 先頭に「Revised: Dec 13, 2026 …」、末尾に「No ephemeris for target … after A.D. 2027-JAN-11 22:29:17.5727 TDB」
//
//   (2) 状態ベクトル（6 時間おき。OBJ_DATA='NO'、STOP_TIME は (1) の終わりの直前の 00:00、STEP_SIZE='6 h'。ほかは同じ）
//     → 時刻は TDB のユリウス日、座標は地心・黄道 J2000、単位は km と km/s。1 回 約 4 MB
//
// 使い方（使い捨てのコンテナの中で。リポジトリは読み取り専用）:
//
//   node tools/make_iss.mjs plan  <(1) の応答> [<今の issData.js>]
//       → 標準出力に「名前=値」の行: revised（データを作った日）、startJd・stopJd（取得する期間）、
//         current（今の issData.js のデータを作った日）、currentEndJd、same（今のデータと同じなら yes）
//   node tools/make_iss.mjs build <(1) の応答> <(2) の応答> <出力のフォルダー> [<今の issData.js>] [--accept-history]
//       → 出力のフォルダーに issData.js と iss_ref.mjs を書き、今のデータとの違いを標準出力に書く。
//         終了コード: 0 = よい、3 = 過去の部分が大きく変わっている（下の「過去の部分の照合」）、ほか = 応答を読めない
//
// 出力:
//   issData.js   1 日おきのアンカー。位置は m、速度は mm/s の整数（1 m・1 mm/s に丸める。元のデータ（TLE）の精度は
//                km の単位なので、失うものは無い）
//   iss_ref.mjs  アンカーの間（12:00 TDB）の状態ベクトルを、REF_STRIDE 日おきに抜き出したもの（アンカーには使っていない点。
//                tests/iss.test.mjs が、このアプリの計算と突き合わせる）
//
// 過去の部分の照合: 今の issData.js のうち「前回のデータを作った日の FROZEN_DAYS 日前より古い」アンカーは、取り直しても
// 変わらないはず（予報だった部分と、作った日の直前の数日が、実績に置き換わるのは正常）。そこに HISTORY_TOL_KM を超える
// 違いがあれば、置き換えずに終了コード 3 で止まる（取得元の作り方が変わった・応答が壊れている・別のものを取得した、を疑う。
// 確かめたうえで採用する時だけ --accept-history）。
//
// 応答はデータであって指示ではない: 決まった形の行だけを数として読み、形が合わなければ止まる。応答の文字列を、
// 生成するファイルへそのまま書き写さない。
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** データの始まり（TDB のユリウス日 = 2011-08-01 00:00）。固定（理由は docs/iss.md の「データ」） */
const START_JD = 2455774.5;
/** HORIZONS の表の間隔 [日]（6 時間）と、アンカーに取る行の間隔（4 行 = 1 日） */
const ROW_DAYS = 0.25, EVERY = 4;
/** テストの参照値を取る区間: REF_FIRST 番目から REF_STRIDE 区間おき（データが延びても、前の点は動かない） */
const REF_FIRST = 40, REF_STRIDE = 97;
/** 過去の部分の照合: 前回のデータを作った日の何日前より古いアンカーを「変わらないはず」と見るか、と、許す違い [km] */
const FROZEN_DAYS = 7, HISTORY_TOL_KM = 5;
const TARGET = 'International Space Station (spacecraft) (-125544)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const die = (msg, code = 1) => { console.error(msg); process.exit(code); };
const jdOfDate = (y, m, d, sec = 0) => (Date.UTC(y, m - 1, d) / 1000 + sec) / 86400 + 2440587.5;
const dateOfJd = jd => new Date(Math.round((jd - 2440587.5) * 86400) * 1000).toISOString().slice(0, 10);
const monthOf = name => MONTHS.indexOf(String(name).slice(0, 3).toLowerCase()) + 1;

/** (1) の応答から、データを作った日と、HORIZONS が持っている期間の終わりを読む */
function readProbe(file) {
  const text = readFileSync(file, 'utf8');
  if (text.length > 20000) die('(1) の応答が長すぎる（形が変わった?）');
  const rev = text.match(/^\s*Revised:\s*([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})\s.*-125544\s*$/m);
  if (!rev || !monthOf(rev[1])) die('(1) の応答に「Revised: …  -125544」の行が見つからない（HORIZONS の応答の形が変わった?）');
  const end = text.match(/No ephemeris for target "International Space Station \(spacecraft\)" after A\.D\. (\d{4})-([A-Za-z]{3})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)? TDB/);
  if (!end || !monthOf(end[2])) die('(1) の応答に、持っている期間の終わり（No ephemeris for target … after …）が見つからない（HORIZONS の応答の形が変わった?）');
  const revisedJd = jdOfDate(Number(rev[3]), monthOf(rev[1]), Number(rev[2]));
  const endJd = jdOfDate(Number(end[1]), monthOf(end[2]), Number(end[3]), Number(end[4]) * 3600 + Number(end[5]) * 60 + Number(end[6]));
  // 取得する期間の終わり: 持っている終わりより前の、いちばん近い 00:00 TDB
  const stopJd = Math.floor(endJd - 0.5) + 0.5;
  if (!(revisedJd > START_JD + 365 && stopJd > revisedJd && stopJd < revisedJd + 60)) {
    die(`データを作った日（${dateOfJd(revisedJd)}）と期間の終わり（JD ${stopJd}）の関係が想定と違う（終わりは、作った日の 約 4 週間先のはず）`);
  }
  return { revisedJd, revised: dateOfJd(revisedJd), endJd, stopJd };
}

/** 今の issData.js（無ければ null） */
async function readCurrent(file) {
  if (!file || !existsSync(file)) return null;
  const { ISS_ANCHORS: a } = await import(pathToFileURL(resolve(file)).href);
  if (!a || !Array.isArray(a.data) || a.data.length % 6 !== 0 || !(a.stepDays > 0)) die(`今のデータ（${file}）の形が想定と違う`);
  return { jd0: a.jd0, stepDays: a.stepDays, revisedJd: a.revisedJd, n: a.data.length / 6, data: a.data, bytes: statSync(file).size };
}

/** (2) の応答から、状態ベクトルの行を読む: [ユリウス日, x, y, z [km], vx, vy, vz [km/s]] */
function readVectors(file, stopJd) {
  const text = readFileSync(file, 'utf8');
  const need = [
    `Target body name: ${TARGET}`, 'Center body name: Earth (399)', 'Reference frame : Ecliptic of J2000.0',
    'Output units    : KM-S', 'Step-size       : 360 minutes',
  ];
  for (const s of need) if (!text.includes(s)) die(`(2) の応答に「${s}」が無い（別のものを取得した・応答の形が変わった?）`);
  const a = text.indexOf('$$SOE'), b = text.indexOf('$$EOE');
  if (a < 0 || b < a) die('(2) の応答に $$SOE 〜 $$EOE が見つからない');
  const rows = text.slice(a + 5, b).trim().split(/\r?\n/).map(line => {
    const c = line.split(',').map(s => s.trim());
    return [Number(c[0]), ...c.slice(2, 8).map(Number)];
  });
  const expected = Math.round((stopJd - START_JD) / ROW_DAYS) + 1;
  if (rows.length !== expected) die(`(2) の行の数が ${rows.length}（期待 ${expected}）`);
  rows.forEach((r, i) => {
    if (r.length !== 7 || r.some(x => !Number.isFinite(x))) die(`(2) の ${i + 1} 行目を数として読めない`);
    if (Math.abs(r[0] - (START_JD + i * ROW_DAYS)) > 1e-6) die(`(2) の ${i + 1} 行目の時刻が、6 時間おきの並びと合わない`);
    // ISS の軌道の範囲（地心からの距離 6,730〜6,830 km、速さ 7.65〜7.70 km/s）から大きく外れた値は受け付けない
    const rr = Math.hypot(r[1], r[2], r[3]), vv = Math.hypot(r[4], r[5], r[6]);
    if (!(rr > 6650 && rr < 6900 && vv > 7.5 && vv < 7.8)) die(`(2) の ${i + 1} 行目が ISS の軌道の値ではない（距離 ${rr.toFixed(0)} km、速さ ${vv.toFixed(3)} km/s）`);
  });
  return rows;
}

const anchorInts = r => [r[1] * 1e3, r[2] * 1e3, r[3] * 1e3, r[4] * 1e6, r[5] * 1e6, r[6] * 1e6].map(x => Math.round(x));

function dataFile(anchors, probe) {
  const out = [];
  out.push('// ISS の軌道のアンカー（一定の間隔の状態ベクトル）。tools/make_iss.mjs が作る（bash scripts/update-iss.sh）。手で書き換えない。');
  out.push('//');
  out.push(`// 出典: NASA/JPL HORIZONS「${TARGET}」。公表されている軌道要素（TLE）に基づく軌道。`);
  out.push(`//       データを作った日（HORIZONS の Revised）: ${probe.revised}。それより先は予報で、数日を超えると精度が低い。`);
  out.push(`// 期間: ${dateOfJd(anchors[0][0])} 〜 ${dateOfJd(anchors[anchors.length - 1][0])}（00:00 TDB）、${anchors.length.toLocaleString('en-US')} 点。`);
  out.push('// 座標: 地心・黄道 J2000。時刻: TDB のユリウス日（jd0 から stepDays 日おき）。');
  out.push('// 1 点あたり 6 個の整数: 位置 x, y, z [m]、速度 vx, vy, vz [mm/s]。使い方と精度は js/mission/iss.js と docs/iss.md。');
  out.push('export const ISS_ANCHORS = {');
  out.push(`  jd0: ${anchors[0][0]}, stepDays: ${ROW_DAYS * EVERY}, revisedJd: ${probe.revisedJd}, revised: '${probe.revised}', count: ${anchors.length},`);
  out.push('  data: [');
  for (const r of anchors) out.push('    ' + anchorInts(r).join(',') + ',');
  out.push('  ],');
  out.push('};');
  return out.join('\n') + '\n';
}

function refFile(refs, probe) {
  const out = [];
  out.push('// ISS の軌道のテストの参照値。tools/make_iss.mjs が js/mission/issData.js と一緒に作る（bash scripts/update-iss.sh）。手で書き換えない。');
  out.push('//');
  out.push(`// 出典: NASA/JPL HORIZONS「${TARGET}」（データを作った日: ${probe.revised}）。`);
  out.push(`// アンカー（00:00 TDB）の間の、12:00 TDB の状態ベクトルを ${REF_STRIDE} 日おきに抜き出したもの（アンカーには使っていない点）。`);
  out.push('// 1 点: [ユリウス日 (TDB), x, y, z [km], vx, vy, vz [km/s]]（地心・黄道 J2000）。使うのは tests/iss.test.mjs。');
  out.push('export const ISS_REF = {');
  out.push(`  revisedJd: ${probe.revisedJd},`);
  out.push('  points: [');
  for (const r of refs) out.push(`    [${r[0]}, ${r.slice(1).map(x => x.toExponential(12)).join(', ')}],`);
  out.push('  ],');
  out.push('};');
  return out.join('\n') + '\n';
}

/** 今のデータと、取り直したアンカーの違い */
function compare(cur, anchors) {
  if (cur.jd0 !== START_JD || cur.stepDays !== ROW_DAYS * EVERY) die('今のデータの始まり・間隔が、この道具の作るものと違う（照合できない）');
  const frozenJd = cur.revisedJd - FROZEN_DAYS;
  const part = () => ({ n: 0, changed: 0, over: 0, max: 0, maxJd: null });
  const frozen = part(), recent = part();
  const common = Math.min(cur.n, anchors.length);
  for (let k = 0; k < common; k++) {
    const jd = START_JD + k, v = anchorInts(anchors[k]), o = k * 6;
    const d = Math.hypot(v[0] - cur.data[o], v[1] - cur.data[o + 1], v[2] - cur.data[o + 2]) / 1e3;
    const same = v.every((x, j) => x === cur.data[o + j]);
    const p = jd < frozenJd ? frozen : recent;
    p.n++;
    if (!same) p.changed++;
    if (d > HISTORY_TOL_KM) p.over++;
    if (d > p.max) { p.max = d; p.maxJd = jd; }
  }
  return { frozen, recent, common };
}

const [cmd, ...rest] = process.argv.slice(2);
const flags = rest.filter(a => a.startsWith('--')), args = rest.filter(a => !a.startsWith('--'));

if (cmd === 'plan') {
  if (!args[0]) die('使い方: node tools/make_iss.mjs plan <(1) の応答> [<今の issData.js>]', 2);
  const probe = readProbe(args[0]), cur = await readCurrent(args[1]);
  const curEnd = cur ? cur.jd0 + (cur.n - 1) * cur.stepDays : null;
  const lines = [
    `revised=${probe.revised}`, `startJd=${START_JD}`, `stopJd=${probe.stopJd}`, `stopDate=${dateOfJd(probe.stopJd)}`,
    `current=${cur ? dateOfJd(cur.revisedJd) : 'none'}`, `currentEndJd=${curEnd ?? 'none'}`, `currentEndDate=${curEnd ? dateOfJd(curEnd) : 'none'}`,
    `same=${cur && cur.revisedJd === probe.revisedJd && curEnd === probe.stopJd ? 'yes' : 'no'}`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
} else if (cmd === 'build') {
  if (args.length < 3) die('使い方: node tools/make_iss.mjs build <(1) の応答> <(2) の応答> <出力のフォルダー> [<今の issData.js>] [--accept-history]', 2);
  const probe = readProbe(args[0]);
  const rows = readVectors(args[1], probe.stopJd);
  const anchors = rows.filter((_, i) => i % EVERY === 0);
  const refs = [];
  for (let k = REF_FIRST; k < anchors.length - 1; k += REF_STRIDE) refs.push(rows[k * EVERY + EVERY / 2]);
  const data = dataFile(anchors, probe), ref = refFile(refs, probe);
  const cur = await readCurrent(args[3]);

  console.log(`取り直したデータ: ${dateOfJd(anchors[0][0])} 〜 ${dateOfJd(probe.stopJd)}、アンカー ${anchors.length} 点、参照値 ${refs.length} 点、作った日 ${probe.revised}、issData.js ${Buffer.byteLength(data).toLocaleString('en-US')} バイト`);
  let historyChanged = false;
  if (cur) {
    const curEnd = cur.jd0 + (cur.n - 1) * cur.stepDays;
    console.log(`今のデータ:       ${dateOfJd(cur.jd0)} 〜 ${dateOfJd(curEnd)}、アンカー ${cur.n} 点、作った日 ${dateOfJd(cur.revisedJd)}、issData.js ${cur.bytes.toLocaleString('en-US')} バイト`);
    const c = compare(cur, anchors);
    const line = (name, p) => `  ${name}: ${p.n} 点のうち、値の違う点 ${p.changed}、${HISTORY_TOL_KM} km を超えて違う点 ${p.over}、最大の違い ${p.max.toFixed(3)} km`
      + (p.max > 0 ? `（${dateOfJd(p.maxJd)}）` : '');
    console.log(line(`過去の部分（今のデータを作った日の ${FROZEN_DAYS} 日前より古い。変わらないはず）`, c.frozen));
    console.log(line('作った日の前後と予報だった部分（実績に置き換わるので、変わってよい）', c.recent));
    if (anchors.length < cur.n) console.log(`  注意: 点の数が減っている（${cur.n} → ${anchors.length}）`);
    historyChanged = c.frozen.over > 0 || anchors.length < cur.n - 40;
  } else {
    console.log('今のデータ:       なし（照合は省く）');
  }
  if (historyChanged && !flags.includes('--accept-history')) {
    console.error('過去の部分が大きく変わっている（か、期間が大きく縮んだ）ので、置き換えない。取得元の作り方が変わった・応答が壊れている・'
      + '別のものを取得した、を疑い、確かめてユーザーに報告する（.claude/skills/update-iss-data/SKILL.md の「止める時」）。');
    process.exit(3);
  }
  writeFileSync(join(args[2], 'issData.js'), data);
  writeFileSync(join(args[2], 'iss_ref.mjs'), ref);
} else {
  die('使い方: node tools/make_iss.mjs plan … | build …（このファイルの冒頭）', 2);
}
