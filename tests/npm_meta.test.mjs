import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNpmMeta } from '../tools/npm_meta.mjs';

// 同梱している版（vendor/three/README.md の記録）の値で作った、レジストリの応答の形。
// 公開日は、その版のもの（README の記録は日付だけなので、時刻は形の確かめ用）
const VER = '0.161.0';
const INTEGRITY = 'sha512-LC28VFtjbOyEu5b93K0bNRLw1rQlMJ85lilKsYj6dgTu+7i17W+JCCEbvrpmNHF1F3NAUqDSWq50UD7w9H2xQw==';
const meta = () => ({ name: 'three', version: VER, license: 'MIT',
  dist: { integrity: INTEGRITY, tarball: `https://registry.npmjs.org/three/-/three-${VER}.tgz` } });
const all = () => ({ name: 'three', time: { [VER]: '2024-01-31T12:34:56.789Z' } });

test('npm のメタデータ: 決まった形の値だけを取り出す', () => {
  assert.deepEqual(readNpmMeta(VER, meta(), all()), {
    integrity: INTEGRITY, tarball: `https://registry.npmjs.org/three/-/three-${VER}.tgz`, license: 'MIT', published: '2024-01-31T12:34:56.789Z',
  });
});

test('npm のメタデータ: 形の違う応答は、理由を付けて止める', () => {
  const bad = (name, fn, re) => {
    const m = meta(), a = all();
    fn(m, a);
    assert.throws(() => readNpmMeta(VER, m, a), re, name);
  };
  bad('別のパッケージ', m => { m.name = 'three-evil'; }, /ものではない/);
  bad('別の版', m => { m.version = '0.162.0'; }, /ものではない/);
  bad('integrity が sha1', m => { m.dist.integrity = 'sha1-abc'; }, /sha512 の形/);
  bad('integrity に改行', m => { m.dist.integrity = INTEGRITY + '\nlicense=MIT'; }, /sha512 の形/);
  bad('tarball が別の場所', m => { m.dist.tarball = 'https://example.invalid/three.tgz'; }, /tarball の場所/);
  bad('ライセンスが物', m => { m.license = { type: 'MIT' }; }, /ライセンス/);
  bad('ライセンスに改行', m => { m.license = 'MIT\npublished=2000-01-01T00:00:00Z'; }, /ライセンス/);
  bad('公開日が無い', (m, a) => { delete a.time[VER]; }, /公開日/);
  bad('公開日の形が違う', (m, a) => { a.time[VER] = 'yesterday'; }, /公開日/);
  bad('全体が別のパッケージ', (m, a) => { a.name = 'other'; }, /全体のメタデータ/);
  assert.throws(() => readNpmMeta('0.161.0; rm', meta(), all()), /版の形/);
});
