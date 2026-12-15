// 2 つのフォルダーのスクリーンショット（同じ名前の PNG）を画素ごとに比べ、違いの大きさを表にする。
// e2e の撮り方を変えた時（待ち方・並列）に、絵が変わっていないことを確かめるためと、見た目の変更の前後の見比べに使う。
// npm のパッケージは使わず、Node 標準の zlib で PNG を読み書きする（Chromium のスクリーンショットの形: 8 bit の RGB・RGBA、
// インターレースなし。ほかの形は読まずに止まる）。
//
//   node tools/shotdiff.mjs <前のフォルダー> <後のフォルダー> [名前,…] [--out <フォルダー>]
//   --out を付けると、違いのある場面ごとに <名前>.png を書く: 前の絵を暗くして、違う画素（下の「違う画素」）を赤で塗ったもの。
//   どこが変わったかを、Read ツールで 1 枚見れば分かる
//   コンテナでの動かし方（比べるフォルダーは読み取り専用でマウントする。--out の先だけ書き込める）:
//     MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --label "$DOCKER_LABEL" --cap-drop ALL \
//       --security-opt no-new-privileges --user 1000:1000 -v "$(pwd -W):/work:ro" -v "C:/…/before:/a:ro" -v "C:/…/after:/b:ro" \
//       [-v "C:/…/diff:/out"] -w /work "$NODE_IMAGE" node tools/shotdiff.mjs /a /b [--out /out]
//
// 出す数: 違う画素の割合（どれかの色が 8 階調より大きく違う画素。ソフトウェア描画のアンチエイリアスの揺れを除くため）、
// 色の差の平均（0〜255）、いちばん大きい差。比べるのは RGB だけ（Chromium のスクリーンショットは不透明。透明度は比べない）。
// 絵としての違いは、数で当たりを付けてから、画像を開いて目で見る。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

/** PNG を読む。{ width, height, channels, data: Uint8Array（行ごとに詰めた画素） } */
export function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!sig.every((v, i) => buf[i] === v)) throw new Error('PNG ではない');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8), body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace !== 0) throw new Error(`読めない PNG の形（深さ ${depth}・色の型 ${type}・インターレース ${interlace}）`);
  const channels = type === 6 ? 4 : 3, stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[o + x - channels] : 0, b = y > 0 ? data[o - stride + x] : 0, c = x >= channels && y > 0 ? data[o - stride + x - channels] : 0;
      let v = src[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (f !== 0) throw new Error(`知らない行のフィルター ${f}`);
      data[o + x] = v & 255;
    }
  }
  return { width, height, channels, data };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const v of buf) c = CRC_TABLE[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** RGB の画素（行ごとに詰めたもの）を PNG にする（行のフィルターは使わない） */
export function encodePng(width, height, rgb) {
  const raw = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  const chunk = (kind, body) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(kind, 4, 'latin1');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** 2 枚の違い。大きさが違えば null。picture を true にすると、違いの絵（RGB。前の絵を暗くし、違う画素を赤に）も返す */
export function diffImages(a, b, tol = 8, picture = false) {
  if (a.width !== b.width || a.height !== b.height) return null;
  let over = 0, sum = 0, max = 0;
  const n = a.width * a.height, pic = picture ? new Uint8Array(n * 3) : null;
  for (let i = 0; i < n; i++) {
    let worst = 0;
    for (let k = 0; k < 3; k++) {
      const d = Math.abs(a.data[i * a.channels + k] - b.data[i * b.channels + k]);
      sum += d; if (d > worst) worst = d;
    }
    if (worst > tol) over++;
    if (worst > max) max = worst;
    if (pic) {
      if (worst > tol) { pic[i * 3] = 255; pic[i * 3 + 1] = pic[i * 3 + 2] = 0; }
      else for (let k = 0; k < 3; k++) pic[i * 3 + k] = a.data[i * a.channels + k] * 0.35;
    }
  }
  return { overPct: over / n * 100, mean: sum / (n * 3), max, picture: pic };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2), oi = args.indexOf('--out');
  const out = oi >= 0 ? args.splice(oi, 2)[1] : null;
  const [dirA, dirB, only] = args;
  if (!dirA || !dirB || (oi >= 0 && !out)) { console.error('使い方: node tools/shotdiff.mjs <前のフォルダー> <後のフォルダー> [名前,…] [--out <フォルダー>]'); process.exit(2); }
  const want = only ? new Set(only.split(',')) : null;
  const names = readdirSync(dirA).filter(f => f.endsWith('.png') && (!want || want.has(f.slice(0, -4)))).sort();
  const rows = [];
  for (const f of names) {
    let r, a;
    try { a = decodePng(readFileSync(join(dirA, f))); r = diffImages(a, decodePng(readFileSync(join(dirB, f))), 8, !!out); } catch (e) { rows.push([f, `読めない: ${e.message}`]); continue; }
    if (out && r && r.overPct > 0) writeFileSync(join(out, f), encodePng(a.width, a.height, r.picture));
    rows.push([f, r ? `${r.overPct.toFixed(3).padStart(8)} %  平均 ${r.mean.toFixed(3).padStart(7)}  最大 ${String(r.max).padStart(3)}` : '大きさが違う', r?.overPct ?? 1e9]);
  }
  rows.sort((x, y) => (y[2] ?? 1e9) - (x[2] ?? 1e9));
  for (const [f, s] of rows) console.log(`${f.slice(0, -4).padEnd(28)} ${s}`);
}
