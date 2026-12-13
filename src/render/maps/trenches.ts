// ==========================================
// 🌋 海溝線データ（PB2002 プレート境界モデル由来）
// ==========================================
// 📌 海が主役のレポート地図（津波・地震・EEW・台風・火山・
// 海上系）に、海溝・沈み込み帯の線を薄く重ねるための同梱
// データ。生成は scripts/build-trenches.mjs（PB2002 の
// Type="subduction" 境界＋相模トラフ OK-PS を抽出）。
// 出典とライセンス（ODC-By 1.0）の正式な帰属表示は
// CREDITS.md が正。
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {assetsDir} from '../../platform/assets.js';
import type {SKRSContext2D} from '@napi-rs/canvas';

export interface TrenchSegment {
  // 📝 プレート境界名（原典の表記。例: "PA/OK"）
  name: string;
  // 📍 ポリライン（[lon, lat] の列）
  points: [number, number][];
}

interface TrenchDataFile {
  source: string;
  license: string;
  segments: TrenchSegment[];
}

let cachedSegments: TrenchSegment[] | null = null;

// 📂 同梱データを読む（モジュール位置からリポジトリルート基準で
// 解決。世界地図の国別ポリゴンと同じ作法）。失敗したら空配列
// （地図を止めない）
export function loadTrenches(): TrenchSegment[] {
  if (cachedSegments) return cachedSegments;
  try {
    const base = assetsDir();
    const parsed = JSON.parse(
      readFileSync(join(base, 'trenches.json'), 'utf8'),
    ) as TrenchDataFile;
    cachedSegments = Array.isArray(parsed.segments)
      ? parsed.segments.filter(
          s =>
            typeof s?.name === 'string' &&
            Array.isArray(s?.points) &&
            s.points.length >= 2,
        )
      : [];
  } catch {
    cachedSegments = [];
  }
  return cachedSegments;
}

// ------------------------------------------
// 🏷️ 日本周辺の海溝名ラベル
// ------------------------------------------
// 📌 アンカーは全て同梱データの実頂点（線の上にあることを
// 生成時に照合済み）。データ側の線に合わせた値であり、
// ラベル位置の都合で線を動かすことはしない。
export interface TrenchLabel {
  name: string;
  lat: number;
  lon: number;
}

export const TRENCH_LABELS: TrenchLabel[] = [
  {name: '千島海溝', lat: 44.187, lon: 150.339},
  {name: '日本海溝', lat: 38.71, lon: 144.061},
  {name: '伊豆・小笠原海溝', lat: 31.315, lon: 142.159},
  {name: '相模トラフ', lat: 34.631, lon: 140.44},
  {name: '南海トラフ', lat: 32.46, lon: 135.356},
  {name: '琉球海溝', lat: 27.709, lon: 130.523},
];

// 🗾 ラベルを出す「日本周辺の画角」かどうか。世界図のような
// 広い画角では海溝名がノイズになるため、範囲と表示幅の両方で
// 絞る（アンカーが画角内にあるかは描画側が別に判定する）
export function isJapanTrenchFrame(view: {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}): boolean {
  return (
    view.maxLon - view.minLon <= 32 &&
    view.minLon >= 118 &&
    view.maxLon <= 162 &&
    view.minLat >= 18 &&
    view.maxLat <= 52
  );
}

// ------------------------------------------
// 🖌️ 海溝線の描画（各レンダラー共通）
// ------------------------------------------
// 📌 view を渡すと画角と重なるセグメントだけを引く（null は
// 全セグメント。クリップは呼び出し側の矩形に任せる）。線の色と
// 太さは下地の明暗に合わせて呼び出し側が決める
export function drawTrenchLines(
  ctx: SKRSContext2D,
  project: (lat: number, lon: number) => {x: number; y: number},
  view: {minLon: number; maxLon: number; minLat: number; maxLat: number} | null,
  color: string,
  width: number,
): void {
  const segments = loadTrenches();
  if (segments.length === 0) return;
  ctx.save();
  ctx.beginPath();
  for (const seg of segments) {
    if (view) {
      let minLon = Infinity,
        maxLon = -Infinity,
        minLat = Infinity,
        maxLat = -Infinity;
      for (const [lo, la] of seg.points) {
        if (lo < minLon) minLon = lo;
        if (lo > maxLon) maxLon = lo;
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
      }
      if (
        maxLon < view.minLon ||
        minLon > view.maxLon ||
        maxLat < view.minLat ||
        minLat > view.maxLat
      )
        continue;
    }
    seg.points.forEach(([lon, lat], i) => {
      const p = project(lat, lon);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}
