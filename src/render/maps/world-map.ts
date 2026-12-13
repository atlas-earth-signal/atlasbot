// ==========================================
// 🌏 オリジナル世界地図（自前描画）
// ==========================================
// 📌 レポート図の概観図はタイル地図（OSM／国土地理院）を使って
// きたが、遠方の国外地震では「世界のどこか」が伝わらない。
// 本モジュールは同梱の国別ポリゴン（Natural Earth 110m、
// パブリックドメイン。assets/world/countries-50m.json）から
// 世界地図を自前で描く。タイル取得が不要で、出典も自前表記に
// 統一できる。
// 📐 投影は日本中心（中心経度 140°E）の正距円筒図法。大陸の
// 切れ目は大西洋（西経40°）に来るため、ロシア・アラスカも
// 分断されない。
// 🎨 配色はレポート図のパネルに合わせた暗色基調: 海は濃紺、
// 陸は淡色、日本だけをアクセント色で塗る。
import {createCanvas, type SKRSContext2D} from '@napi-rs/canvas';
import {readFileSync} from 'node:fs';
import {assetPath} from '../../platform/assets.js';
import {drawHypocenterMark, FONT} from './core.js';
import {drawTrenchLines} from './trenches.js';

// 🌏 世界地図の中心経度（日本中心）
export const WORLD_CENTER_LON = 140;
// 🎌 ハイライトする国（日本）の Natural Earth 数値コード
const JAPAN_ID = '392';
export const JAPAN_COUNTRY_ID = JAPAN_ID;

// 📍 概観図を世界地図に切り替える震源の範囲。日本周辺の広域
// ビュー（広域概観図）で位置関係が伝わる範囲はそちらを使い、
// 範囲外の遠方だけ世界地図にする
export const WORLD_OVERVIEW_BOX = {
  latMin: -10,
  latMax: 60,
  lonMin: 115,
  lonMax: 170,
};
export function useWorldOverview(
  hypo: {lat: number; lon: number} | null,
): boolean {
  if (!hypo) return false;
  const b = WORLD_OVERVIEW_BOX;
  return (
    hypo.lat < b.latMin ||
    hypo.lat > b.latMax ||
    hypo.lon < b.lonMin ||
    hypo.lon > b.lonMax
  );
}

// ------------------------------------------
// 🗂️ 国別ポリゴンの読み込み
// ------------------------------------------
export interface WorldCountry {
  id: string | null;
  name: string;
  // 📍 ポリゴン列（ポリゴン＝リング列、リング＝[lon, lat] 列）
  polys: [number, number][][][];
}

interface WorldDataFile {
  source: string;
  // 📌 id は Natural Earth の数値コード（JSON では数値で届く）
  countries: {
    id: string | number | null;
    name: string;
    polys: [number, number][][][];
  }[];
}

let cachedCountries: WorldCountry[] | null = null;

// 📂 同梱データを読む（モジュール位置からリポジトリルート基準で
// 解決。フォントと同じ作法）。失敗したら空配列（地図を止めない）
export function loadWorldCountries(): WorldCountry[] {
  if (cachedCountries) return cachedCountries;
  try {
    const raw = readFileSync(assetPath('world', 'countries-50m.json'), 'utf8');
    const data = JSON.parse(raw) as WorldDataFile;
    cachedCountries = Array.isArray(data.countries)
      ? data.countries.map(c => ({
          ...c,
          id: c.id == null ? null : String(c.id),
        }))
      : [];
  } catch {
    cachedCountries = [];
  }
  return cachedCountries;
}

// ------------------------------------------
// 📐 投影（日本中心の正距円筒図法）
// ------------------------------------------
export interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 📐 描画矩形に対する投影パラメータ。経度 360° を矩形幅に
// 割り付け、緯度は同縮尺で上下中央に置く（矩形が横長なら
// 緯度方向は余り、縦長なら経度方向が余る）
export function worldProjection(rect: WorldRect): {
  scale: number;
  x0: number;
  y0: number;
  project: (lat: number, lon: number) => {x: number; y: number};
} {
  const scale = Math.min(rect.w / 360, rect.h / 180);
  const mapW = 360 * scale;
  const mapH = 180 * scale;
  const x0 = rect.x + (rect.w - mapW) / 2;
  const y0 = rect.y + (rect.h - mapH) / 2;
  const project = (lat: number, lon: number): {x: number; y: number} => {
    const shifted = ((lon - WORLD_CENTER_LON + 540) % 360) / 360;
    return {x: x0 + shifted * mapW, y: y0 + ((90 - lat) / 180) * mapH};
  };
  return {scale, x0, y0, project};
}

// ------------------------------------------
// 🎨 世界地図の描画（ドットマトリクス様式）
// ------------------------------------------
// 📌 「かなりオリジナルに」という要望に応えた ATLAS 独自様式。
// 陸地をベタ塗りではなくドットの集合で描くドットマトリクス
// 世界地図にし、タイル地図とも一般的なベクタ世界地図とも
// 見分けがつく見た目にする。要素:
// - 🌊 海: 濃紺の縦グラデーション＋ごく淡いドットの質感
// - 🟢 陸: 淡いミント色のドット。日本だけアクセント色の
//   大きめドットで浮かせる
// - 🧭 経緯線: 破線（30°ごと）。大きな図では経度ラベル付き
// - 📍 震源: × 印＋同心円リング
// ⚙️ ドット判定は、国別ポリゴンを一度だけラスタ化した
// マスク（陸／日本）をサンプリングして行う（描画は軽い）。
const SEA_TOP = '#0a1c29';
const SEA_BOTTOM = '#10303f';
const DOT_LAND = '#a9cbb2';
const DOT_JAPAN = '#f5a83c';
const DOT_SEA = 'rgba(190,220,235,0.05)';
const GRATICULE_COLOR = 'rgba(255,255,255,0.13)';

// 🗂️ ラスタマスクの解像度（6px/度。海岸線や小島の形を
// ドットへ写すための細かさ）
const RASTER_W = 2160;
const RASTER_H = 1080;

interface WorldMasks {
  land: Uint8Array;
  japan: Uint8Array;
}

let cachedMasks: WorldMasks | null = null;

// 🖨️ 国別ポリゴンを標準正距円筒（経度 -180〜180）のマスクへ
// ラスタ化する。切れ目をまたぐ国は経度アンラップ＋±幅複製で
// 描く（ベタ塗り版で確立した処理と同じ）
function buildWorldMasks(): WorldMasks {
  if (cachedMasks) return cachedMasks;
  const mk = (onlyJapan: boolean): Uint8Array => {
    const canvas = createCanvas(RASTER_W, RASTER_H);
    const c = canvas.getContext('2d');
    c.fillStyle = '#ffffff';
    const px = (lon: number): number => ((lon + 180) / 360) * RASTER_W;
    const py = (lat: number): number => ((90 - lat) / 180) * RASTER_H;
    for (const country of loadWorldCountries()) {
      if ((country.id === JAPAN_ID) !== onlyJapan) continue;
      for (const poly of country.polys) {
        for (const ring of poly) {
          // 📌 経度を連続化してから描く（日付変更線またぎ対策）
          const pts: [number, number][] = [];
          let prev = 0;
          ring.forEach(([lon, lat], i) => {
            let l = lon;
            if (i > 0) {
              while (l - prev > 180) l -= 360;
              while (l - prev < -180) l += 360;
            }
            pts.push([l, lat]);
            prev = l;
          });
          for (const dx of [-RASTER_W, 0, RASTER_W]) {
            c.beginPath();
            pts.forEach(([lon, lat], i) => {
              const x = px(lon) + dx;
              const y = py(lat);
              if (i === 0) c.moveTo(x, y);
              else c.lineTo(x, y);
            });
            c.closePath();
            c.fill();
          }
        }
      }
    }
    const img = c.getImageData(0, 0, RASTER_W, RASTER_H);
    const alpha = new Uint8Array(RASTER_W * RASTER_H);
    for (let i = 0; i < alpha.length; i++) alpha[i] = img.data[i * 4 + 3];
    return alpha;
  };
  cachedMasks = {land: mk(false), japan: mk(true)};
  return cachedMasks;
}

// 🔍 マスク参照（緯度経度→陸か日本か）。テストからも使う
export function worldMaskAt(
  kind: 'land' | 'japan',
  lat: number,
  lon: number,
): boolean {
  const masks = buildWorldMasks();
  // 📌 land マスクは日本を除いた陸、japan マスクが日本単独。
  // 「陸か」は両者の和で答える
  if (kind === 'japan') return maskAt(masks.japan, lat, lon);
  return maskAt(masks.land, lat, lon) || maskAt(masks.japan, lat, lon);
}

function maskAt(mask: Uint8Array, lat: number, lon: number): boolean {
  const x = Math.min(
    RASTER_W - 1,
    Math.max(0, Math.floor(((lon + 180) / 360) * RASTER_W)),
  );
  const y = Math.min(
    RASTER_H - 1,
    Math.max(0, Math.floor(((90 - lat) / 180) * RASTER_H)),
  );
  return mask[y * RASTER_W + x] > 0;
}

// 📏 描画矩形の大きさに応じたドット間隔
export function worldDotSpacing(rectW: number): number {
  if (rectW >= 2000) return 9;
  if (rectW >= 900) return 8;
  if (rectW >= 500) return 7;
  if (rectW >= 260) return 5;
  return 4;
}

/**
 * 🌏 世界地図を指定矩形へ描く（概観図サイズ・全画面のどちらでも
 * 使える）。震源があれば × 印＋同心円、日本はアクセント色の
 * ドットで示す。
 */
export function drawWorldMap(
  ctx: SKRSContext2D,
  rect: WorldRect,
  hypo: {lat: number; lon: number} | null,
  opts: {credit?: boolean; trenches?: boolean} = {},
): void {
  const proj = worldProjection(rect);
  const {project} = proj;
  const mapW = 360 * proj.scale;
  const mapH = 180 * proj.scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  // 🌊 海（縦グラデーション）
  const grad = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
  grad.addColorStop(0, SEA_TOP);
  grad.addColorStop(1, SEA_BOTTOM);
  ctx.fillStyle = grad;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  // 🧭 経緯線（破線、30°ごと）
  ctx.strokeStyle = GRATICULE_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  for (let lon = -180; lon < 180; lon += 30) {
    const a = project(90, lon);
    const b = project(-90, lon);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const a = project(lat, WORLD_CENTER_LON - 180);
    const b = project(lat, WORLD_CENTER_LON + 180);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  // 🔢 大きな図では下端に経度ラベルを付ける（日本中心の明示）
  if (rect.w >= 500) {
    ctx.font = `${rect.w >= 2000 ? 20 : 11}px ${FONT}`;
    ctx.fillStyle = 'rgba(200,220,235,0.55)';
    ctx.textAlign = 'center';
    for (let lon = -150; lon <= 180; lon += 30) {
      const p = project(-90, lon);
      // 📝 左下のクレジット表記と重なるラベルは省く
      if (p.x < rect.x + rect.w * 0.14) continue;
      const label =
        lon === WORLD_CENTER_LON
          ? '東経140°（日本中心）'
          : lon > 0
            ? `東経${lon}°`
            : lon < 0
              ? `西経${-lon}°`
              : '0°';
      ctx.fillText(label, p.x, Math.min(rect.y + rect.h - 4, p.y + 14));
    }
  }
  // 🟢 ドットマトリクス（陸・日本・海の質感）
  const masks = buildWorldMasks();
  const spacing = worldDotSpacing(rect.w);
  const dotR = spacing * 0.32;
  const xStart = proj.x0 + spacing / 2;
  const yStart = proj.y0 + spacing / 2;
  for (let gy = 0; gy * spacing < mapH; gy++) {
    const y = yStart + gy * spacing;
    const lat = 90 - ((y - proj.y0) / mapH) * 180;
    for (let gx = 0; gx * spacing < mapW; gx++) {
      const x = xStart + gx * spacing;
      let lon = ((x - proj.x0) / mapW) * 360 + WORLD_CENTER_LON - 180;
      if (lon > 180) lon -= 360;
      const isJapan = maskAt(masks.japan, lat, lon);
      const isLand = isJapan || maskAt(masks.land, lat, lon);
      ctx.beginPath();
      if (isJapan) {
        ctx.fillStyle = DOT_JAPAN;
        ctx.arc(x, y, dotR * 1.25, 0, Math.PI * 2);
      } else if (isLand) {
        ctx.fillStyle = DOT_LAND;
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
      } else {
        // 🌊 海の質感ドットは間引いて（2マスごと）ごく淡く
        if (gx % 2 !== 0 || gy % 2 !== 0) continue;
        ctx.fillStyle = DOT_SEA;
        ctx.arc(x, y, 1, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
  // 🌋 海溝線（PB2002 由来。任意）。暗い海の上でも読める淡い
  // 青で、ドットマトリクスより上・震源マーカーより下に引く
  if (opts.trenches) {
    drawTrenchLines(
      ctx,
      project,
      null,
      'rgba(140,190,235,0.55)',
      Math.max(1, rect.w / 900),
    );
  }
  // 📍 震源（同心円リング＋×印）
  if (hypo) {
    const p = project(hypo.lat, hypo.lon);
    ctx.strokeStyle = 'rgba(240,64,64,0.85)';
    ctx.lineWidth = 1.6;
    const ringScale = rect.w >= 500 ? rect.w / 1200 : 0.55;
    for (const r of [10, 18, 26]) {
      ctx.globalAlpha = r === 10 ? 0.9 : r === 18 ? 0.55 : 0.3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * ringScale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    drawHypocenterMark(ctx, p.x, p.y, Math.max(6, Math.min(10, rect.w / 36)));
  }
  // 📝 出典（自前描画のため、自前表記にする）
  if (opts.credit !== false) {
    ctx.font = `${rect.w >= 2000 ? 18 : rect.w >= 500 ? 10 : 9}px ${FONT}`;
    ctx.fillStyle = 'rgba(223,233,245,0.75)';
    ctx.textAlign = 'left';
    const base = project(-90, WORLD_CENTER_LON - 180);
    ctx.fillText(
      '出典: Natural Earth より作成',
      rect.x + 5,
      Math.min(rect.y + rect.h - 5, base.y - 4),
    );
  }
  ctx.restore();
}

/**
 * 🖼️ 世界地図だけの PNG（1280×720）を生成する。サンプル確認や
 * 将来の単独利用のための入口で、暗色の背景に世界地図を大きく
 * 描き、震源 × と日本ハイライトを示す。
 */
export async function buildWorldMapPng(
  hypo: {lat: number; lon: number} | null,
  opts: {title?: string; subtitle?: string} = {},
): Promise<Buffer> {
  // 📐 単独図は 2560×1440 で描く。ドットが細かくなり、海岸線や
  // 島の形が現実に近づく
  const W = 2560;
  const H = 1440;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b141b';
  ctx.fillRect(0, 0, W, H);
  drawWorldMap(ctx, {x: 48, y: 168, w: W - 96, h: H - 240}, hypo, {});
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.font = `bold 60px ${FONT}`;
  const title = opts.title ?? '世界地図';
  ctx.fillText(title, 48, 96);
  if (opts.subtitle) {
    // 📐 サブタイトルの開始位置は、タイトルのフォントのまま測る
    const titleW = ctx.measureText(title).width;
    ctx.font = `32px ${FONT}`;
    ctx.fillStyle = '#b9c9d6';
    ctx.fillText(opts.subtitle, 48 + titleW + 32, 96);
  }
  return canvas.toBuffer('image/png');
}
