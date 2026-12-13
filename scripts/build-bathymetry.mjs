// ==========================================
// 海底地形グリッド（assets/osmstyle/bathy-*.bin.gz）の生成スクリプト
// ==========================================
// 目的: レポート地図の海底陰影に使う水深グリッドを、NOAA NCEI の
// ETOPO1（1分グリッド）から再サンプリングして生成する。実行時に
// ネットワーク取得は行わず、このスクリプトで事前に生成した資産を
// リポジトリへ同梱する（描画側は資産を読むだけ）。
//
// 出典: ETOPO1 1 Arc-Minute Global Relief Model, Ice Surface,
// grid-registered, 2-byte integer 形式。
//   https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO1/data/ice_surface/grid_registered/binary/etopo1_ice_g_i2.zip
//   取得日: 2026-12-09
// ETOPO1 は米国政府（NOAA）の著作物でパブリックドメイン。
// 帰属表示は CREDITS.md に礼儀として記録する（ライセンス上の必須
// ではない）。
//
// 使い方:
//   node scripts/build-bathymetry.mjs [--source <etopo1_ice_g_i2.zip のパス>]
//   --source を省略すると上記 URL からダウンロードする（約308MB）。
//   展開には unzip コマンドを使う。
//
// 生成物（assets/osmstyle/ 配下）:
//   bathy.json       グリッドのメタ情報（標高グリッド elev.json と同じ形式）
//   bathy-N.bin.gz   int16 水深データ（陸は 0、海は負値）を gzip 圧縮し、
//                    git push の都合で 2.4MB 未満に分割したもの
//
// グリッド幾何は標高グリッド（elev.json）と完全に揃える:
//   lat 84 .. -60、step 0.05 度、7200 x 2880、セル中心配置、
//   行は北（latMax）から南へ。
// 再サンプリングは、対象セルの範囲に重なる原典ノード（1分間隔）を
// 台形重み（軸ごとに [0.5, 1, 1, 0.5] / 3）で平均する（セル平均の
// 近似）。平均が 0 以上のセルは陸として 0 を格納する（海底陰影は
// 海の画素にだけ付けるため、陸側の値は持たない）。
// 格納前に深さで段を分けた量子化を行う（200m 未満は 1m、2000m
// 未満は 5m、それ以深は 20m 単位）。陰影は 5km 先との差分から
// 勾配を読むため、この量子化が作る勾配誤差（最大でも 20m/10km）は
// その深さ帯の実勾配（海溝・海嶺で数百 m/10km）より十分小さい。
// 量子化で gzip 後の容量は約 23.7MB から約 14.6MB になる（実測）。
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';

const SOURCE_URL =
  'https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO1/data/ice_surface/grid_registered/binary/etopo1_ice_g_i2.zip';
const RETRIEVED = '2026-12-09';

// 対象グリッド（標高グリッド elev.json と同一幾何）
const LAT_MAX = 84;
const LAT_MIN = -60;
const STEP = 0.05;
const COLS = 7200;
const ROWS = 2880;
// git に載せる 1 ファイルの上限（標高グリッドと同じ 2.4MB）
const CHUNK_MAX = 2_400_000;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'assets', 'osmstyle');

async function obtainZip() {
  const argAt = process.argv.indexOf('--source');
  if (argAt >= 0 && process.argv[argAt + 1]) return process.argv[argAt + 1];
  const dest = join(tmpdir(), 'etopo1_ice_g_i2.zip');
  console.log(`ダウンロード: ${SOURCE_URL}`);
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`ダウンロード失敗: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(dest, buf);
  console.log(`保存: ${dest} (${buf.length} bytes)`);
  return dest;
}

function unzipText(zip, name) {
  return execFileSync('unzip', ['-p', zip, name], {
    encoding: 'utf8',
    maxBuffer: 1 << 24,
  });
}

function unzipBuffer(zip, name) {
  return execFileSync('unzip', ['-p', zip, name], {maxBuffer: 1 << 30});
}

function main(zipPath) {
  const names = execFileSync('unzip', ['-Z1', zipPath], {encoding: 'utf8'})
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean);
  const hdrName =
    names.find(n => /_i2\.hdr$/i.test(n)) ?? names.find(n => /\.hdr$/i.test(n));
  const binName =
    names.find(n => /_i2\.bin$/i.test(n)) ??
    names
      .filter(n => !/\.hdr$/i.test(n))
      .sort((a, b) => a.length - b.length)[0];
  if (!hdrName || !binName)
    throw new Error(`zip 内の構成が想定と異なる: ${names.join(', ')}`);

  const hdr = {};
  for (const line of unzipText(zipPath, hdrName).split('\n')) {
    const m = /^\s*(\w+)\s+(\S+)\s*$/.exec(line);
    if (m) hdr[m[1].toLowerCase()] = m[2];
  }
  const ncols = Number(hdr.ncols);
  const nrows = Number(hdr.nrows);
  const xll = Number(hdr.xllcenter ?? hdr.xllcorner);
  const yll = Number(hdr.yllcenter ?? hdr.yllcorner);
  const cell = Number(hdr.cellsize);
  if (!(ncols > 0 && nrows > 0 && cell > 0))
    throw new Error(`ヘッダを解釈できない: ${JSON.stringify(hdr)}`);
  console.log(
    `原典グリッド: ${ncols} x ${nrows}, xll=${xll}, yll=${yll}, cell=${cell}`,
  );

  const raw = unzipBuffer(zipPath, binName);
  if (raw.length !== ncols * nrows * 2) {
    throw new Error(
      `バイナリ長が不一致: ${raw.length} != ${ncols * nrows * 2}`,
    );
  }
  const src = new Int16Array(raw.buffer, raw.byteOffset, ncols * nrows);
  // 原典は grid-registered: ノード (sx, sy) の位置は
  // lon = xll + sx * cell, lat = (yll + (nrows - 1) * cell) - sy * cell
  // （先頭行が北端）。セル中心配置の対象グリッドとは半セルずれるため、
  // 対象セル中心を原典ノード座標へ写し、重なる 4x4 ノードを台形重みで平均する。
  const srcLatTop = yll + (nrows - 1) * cell;
  const out = new Int16Array(COLS * ROWS);
  const w = [0.5, 1, 1, 0.5];
  for (let j = 0; j < ROWS; j++) {
    const latC = LAT_MAX - (j + 0.5) * STEP;
    // 対象セルの緯度範囲 [latC - STEP/2, latC + STEP/2] に重なる
    // 原典ノード行の先頭（北側）。中心のノード指標は半端数になる
    const fy = (srcLatTop - latC) / cell; // ノード指標（実数、行方向）
    const sy0 = Math.round(fy - 1.5);
    for (let i = 0; i < COLS; i++) {
      const lonC = -180 + (i + 0.5) * STEP;
      const fx = (lonC - xll) / cell;
      const sx0 = Math.round(fx - 1.5);
      let sum = 0;
      let wsum = 0;
      for (let dy = 0; dy < 4; dy++) {
        const sy = sy0 + dy;
        if (sy < 0 || sy >= nrows) continue;
        for (let dx = 0; dx < 4; dx++) {
          const sx = sx0 + dx;
          if (sx < 0 || sx >= ncols) continue;
          const weight = w[dy] * w[dx];
          sum += src[sy * ncols + sx] * weight;
          wsum += weight;
        }
      }
      const mean = wsum > 0 ? sum / wsum : 0;
      if (mean >= 0) {
        out[j * COLS + i] = 0;
      } else {
        const a = -mean;
        const q = a < 200 ? 1 : a < 2000 ? 5 : 20;
        out[j * COLS + i] = Math.max(-32767, Math.round(mean / q) * q);
      }
    }
    if (j % 720 === 0) console.log(`再サンプリング中: 行 ${j} / ${ROWS}`);
  }

  const gz = gzipSync(Buffer.from(out.buffer, out.byteOffset, out.byteLength), {
    level: 9,
  });
  mkdirSync(outDir, {recursive: true});
  const chunks = [];
  for (let off = 0, n = 1; off < gz.length; off += CHUNK_MAX, n++) {
    const name = `bathy-${n}.bin.gz`;
    writeFileSync(
      join(outDir, name),
      gz.subarray(off, Math.min(gz.length, off + CHUNK_MAX)),
    );
    chunks.push(name);
  }
  const meta = {
    latMax: LAT_MAX,
    latMin: LAT_MIN,
    step: STEP,
    cols: COLS,
    rows: ROWS,
    chunks,
    source: {
      dataset:
        'ETOPO1 1 Arc-Minute Global Relief Model (Ice Surface, grid-registered)',
      provider: 'NOAA National Centers for Environmental Information (NCEI)',
      url: SOURCE_URL,
      retrieved: RETRIEVED,
      note: '米国政府の著作物（パブリックドメイン）。海のセルのみ負値（水深 m）を保持し、陸は 0。',
    },
  };
  writeFileSync(join(outDir, 'bathy.json'), JSON.stringify(meta));
  const total = chunks.reduce(
    (s, c) => s + readFileSync(join(outDir, c)).length,
    0,
  );
  console.log(
    `生成完了: ${chunks.join(', ')}（合計 ${total} bytes、gzip 前 ${out.byteLength} bytes）`,
  );
}

const zipPath = await obtainZip();
main(zipPath);
