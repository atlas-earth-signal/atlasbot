// ==========================================
// 🗺️ 地域別オリジナル詳細地図
// ==========================================
// 📌 世界地図（ドットマトリクス様式）の姉妹編。国外地震の震源
// 周辺を「かなり詳細に」示すため、世界を12地域に分け、各地域を
// 同じ様式のまま高精細に描く。
// - 🟢 陸はドット（日本はアクセント色）、海は濃紺グラデーション
// - 🧭 国境線を薄く重ね、大きな図では国名ラベル（日本語）も出す
// - 📐 データは世界地図と同じ同梱 50m ポリゴン。ドット判定は
//   点包含テストで直接行うため、地域ごとに細かいマスクが効く
import {createCanvas, type SKRSContext2D} from '@napi-rs/canvas';
import {drawHypocenterMark, FONT} from './core.js';
import {
  JAPAN_COUNTRY_ID,
  loadWorldCountries,
  type WorldCountry,
} from './world-map.js';
import {drawTrenchLines} from './trenches.js';

// ------------------------------------------
// 🗂️ 地域定義
// ------------------------------------------
export interface RegionDef {
  id: string;
  nameJa: string;
  nameEn: string;
  latMin: number;
  latMax: number;
  // 📌 lonMin > lonMax の場合は日付変更線をまたぐ範囲
  lonMin: number;
  lonMax: number;
}

export const WORLD_REGIONS: RegionDef[] = [
  {
    id: 'east-asia',
    nameJa: '東アジア',
    nameEn: 'East Asia',
    latMin: 18,
    latMax: 55,
    lonMin: 100,
    lonMax: 150,
  },
  {
    id: 'southeast-asia',
    nameJa: '東南アジア',
    nameEn: 'Southeast Asia',
    latMin: -12,
    latMax: 22,
    lonMin: 92,
    lonMax: 152,
  },
  {
    id: 'north-pacific',
    nameJa: '北太平洋',
    nameEn: 'North Pacific',
    latMin: 38,
    latMax: 78,
    lonMin: 135,
    lonMax: -150,
  },
  {
    id: 'oceania',
    nameJa: 'オセアニア',
    nameEn: 'Oceania',
    latMin: -50,
    latMax: 10,
    lonMin: 110,
    lonMax: -120,
  },
  {
    id: 'south-asia',
    nameJa: '南アジア',
    nameEn: 'South Asia',
    latMin: 5,
    latMax: 38,
    lonMin: 60,
    lonMax: 100,
  },
  {
    id: 'middle-east',
    nameJa: '中東',
    nameEn: 'Middle East',
    latMin: 10,
    latMax: 45,
    lonMin: 25,
    lonMax: 60,
  },
  {
    id: 'central-asia',
    nameJa: '中央アジア・シベリア',
    nameEn: 'Central Asia & Siberia',
    latMin: 38,
    latMax: 72,
    lonMin: 45,
    lonMax: 135,
  },
  {
    id: 'europe',
    nameJa: 'ヨーロッパ',
    nameEn: 'Europe',
    latMin: 34,
    latMax: 72,
    lonMin: -25,
    lonMax: 48,
  },
  {
    id: 'africa',
    nameJa: 'アフリカ',
    nameEn: 'Africa',
    latMin: -35,
    latMax: 38,
    lonMin: -20,
    lonMax: 52,
  },
  {
    id: 'north-america',
    nameJa: '北アメリカ',
    nameEn: 'North America',
    latMin: 5,
    latMax: 72,
    lonMin: -170,
    lonMax: -50,
  },
  {
    id: 'south-america',
    nameJa: '南アメリカ',
    nameEn: 'South America',
    latMin: -55,
    latMax: 12,
    lonMin: -82,
    lonMax: -33,
  },
  {
    id: 'south-pacific',
    nameJa: '南太平洋',
    nameEn: 'South Pacific',
    latMin: -55,
    latMax: -5,
    lonMin: 155,
    lonMax: -110,
  },
];

function lonInRange(lon: number, min: number, max: number): boolean {
  if (min <= max) return lon >= min && lon <= max;
  return lon >= min || lon <= max;
}

export function regionLonSpan(r: RegionDef): number {
  return r.lonMin <= r.lonMax
    ? r.lonMax - r.lonMin
    : 360 - (r.lonMin - r.lonMax);
}

// 📍 震源座標から属する地域を返す（定義順＝優先順）。どの地域
// にも入らなければ null（大洋の中央など）
export function regionForHypo(lat: number, lon: number): RegionDef | null {
  for (const r of WORLD_REGIONS) {
    if (
      lat >= r.latMin &&
      lat <= r.latMax &&
      lonInRange(lon, r.lonMin, r.lonMax)
    )
      return r;
  }
  return null;
}

export function regionById(id: string): RegionDef | null {
  return WORLD_REGIONS.find(r => r.id === id) ?? null;
}

// ------------------------------------------
// 🏷️ 国名ラベル（日本語）
// ------------------------------------------
const COUNTRY_NAME_JA: Record<string, string> = {
  Japan: '日本',
  China: '中国',
  Taiwan: '台湾',
  'South Korea': '韓国',
  'North Korea': '北朝鮮',
  Mongolia: 'モンゴル',
  Russia: 'ロシア',
  Philippines: 'フィリピン',
  Vietnam: 'ベトナム',
  Thailand: 'タイ',
  Indonesia: 'インドネシア',
  Malaysia: 'マレーシア',
  Singapore: 'シンガポール',
  Myanmar: 'ミャンマー',
  Cambodia: 'カンボジア',
  Laos: 'ラオス',
  India: 'インド',
  Pakistan: 'パキスタン',
  Bangladesh: 'バングラデシュ',
  Nepal: 'ネパール',
  'Sri Lanka': 'スリランカ',
  Bhutan: 'ブータン',
  Kazakhstan: 'カザフスタン',
  Uzbekistan: 'ウズベキスタン',
  Turkmenistan: 'トルクメニスタン',
  Kyrgyzstan: 'キルギス',
  Tajikistan: 'タジキスタン',
  Afghanistan: 'アフガニスタン',
  Iran: 'イラン',
  Iraq: 'イラク',
  'Saudi Arabia': 'サウジアラビア',
  Turkey: 'トルコ',
  Syria: 'シリア',
  Israel: 'イスラエル',
  Jordan: 'ヨルダン',
  Yemen: 'イエメン',
  Oman: 'オマーン',
  'United Arab Emirates': 'UAE',
  Qatar: 'カタール',
  Kuwait: 'クウェート',
  Georgia: 'ジョージア',
  Azerbaijan: 'アゼルバイジャン',
  Armenia: 'アルメニア',
  'United Kingdom': 'イギリス',
  Ireland: 'アイルランド',
  France: 'フランス',
  Spain: 'スペイン',
  Portugal: 'ポルトガル',
  Germany: 'ドイツ',
  Italy: 'イタリア',
  Greece: 'ギリシャ',
  Poland: 'ポーランド',
  Ukraine: 'ウクライナ',
  Romania: 'ルーマニア',
  Bulgaria: 'ブルガリア',
  Hungary: 'ハンガリー',
  Austria: 'オーストリア',
  Switzerland: 'スイス',
  Netherlands: 'オランダ',
  Belgium: 'ベルギー',
  Denmark: 'デンマーク',
  Norway: 'ノルウェー',
  Sweden: 'スウェーデン',
  Finland: 'フィンランド',
  Iceland: 'アイスランド',
  Czechia: 'チェコ',
  Slovakia: 'スロバキア',
  Croatia: 'クロアチア',
  Serbia: 'セルビア',
  Belarus: 'ベラルーシ',
  Lithuania: 'リトアニア',
  Latvia: 'ラトビア',
  Estonia: 'エストニア',
  Albania: 'アルバニア',
  Montenegro: 'モンテネグロ',
  Macedonia: '北マケドニア',
  'Bosnia and Herz.': 'ボスニア',
  Slovenia: 'スロベニア',
  Moldova: 'モルドバ',
  Egypt: 'エジプト',
  Libya: 'リビア',
  Algeria: 'アルジェリア',
  Morocco: 'モロッコ',
  Tunisia: 'チュニジア',
  Sudan: 'スーダン',
  'S. Sudan': '南スーダン',
  Ethiopia: 'エチオピア',
  Kenya: 'ケニア',
  Tanzania: 'タンザニア',
  Nigeria: 'ナイジェリア',
  'South Africa': '南アフリカ',
  Angola: 'アンゴラ',
  Mozambique: 'モザンビーク',
  Madagascar: 'マダガスカル',
  Zambia: 'ザンビア',
  Zimbabwe: 'ジンバブエ',
  Namibia: 'ナミビア',
  Botswana: 'ボツワナ',
  Uganda: 'ウガンダ',
  Ghana: 'ガーナ',
  Cameroon: 'カメルーン',
  Chad: 'チャド',
  Niger: 'ニジェール',
  Mali: 'マリ',
  Mauritania: 'モーリタニア',
  Senegal: 'セネガル',
  Somalia: 'ソマリア',
  Eritrea: 'エリトリア',
  Djibouti: 'ジブチ',
  'United States of America': 'アメリカ',
  Canada: 'カナダ',
  Mexico: 'メキシコ',
  Guatemala: 'グアテマラ',
  Cuba: 'キューバ',
  Honduras: 'ホンジュラス',
  Nicaragua: 'ニカラグア',
  'Costa Rica': 'コスタリカ',
  Panama: 'パナマ',
  Colombia: 'コロンビア',
  Venezuela: 'ベネゼエラ',
  Brazil: 'ブラジル',
  Peru: 'ペルー',
  Chile: 'チリ',
  Argentina: 'アルゼンチン',
  Bolivia: 'ボリビア',
  Paraguay: 'パラグアイ',
  Ecuador: 'エクアドル',
  Uruguay: 'ウルグアイ',
  Guyana: 'ガイアナ',
  Suriname: 'スリナム',
  Australia: 'オーストラリア',
  'New Zealand': 'ニュージーランド',
  'Papua New Guinea': 'パプアニューギニア',
  Fiji: 'フィジー',
  Vanuatu: 'バヌアツ',
  'Solomon Is.': 'ソロモン諸島',
  'Timor-Leste': '東ティモール',
  Brunei: 'ブルネイ',
  // 🏝️ 島嶼・海外領土など（bbox が広くラベル対象になりやすいもの）
  'N. Mariana Is.': '北マリアナ諸島',
  Guam: 'グアム',
  Greenland: 'グリーンランド',
  'New Caledonia': 'ニューカレドニア',
  'Marshall Is.': 'マーシャル諸島',
  Micronesia: 'ミクロネシア',
  Samoa: 'サモア',
  Tonga: 'トンガ',
  Palau: 'パラオ',
  Kiribati: 'キリバス',
  'Puerto Rico': 'プエルトリコ',
  Haiti: 'ハイチ',
  'Dominican Rep.': 'ドミニカ共和国',
  Jamaica: 'ジャマイカ',
  Bahamas: 'バハマ',
  'Trinidad and Tobago': 'トリニダード・トバゴ',
  'Falkland Is.': 'フォークランド諸島',
  'Fr. Polynesia': 'フランス領ポリネシア',
  'W. Sahara': '西サハラ',
  Palestine: 'パレスチナ',
  Lebanon: 'レバノン',
  Cyprus: 'キプロス',
  'N. Cyprus': '北キプロス',
  Kosovo: 'コソボ',
  Luxembourg: 'ルクセンブルク',
  Malawi: 'マラウイ',
  Lesotho: 'レソト',
  Liberia: 'リベリア',
  Guinea: 'ギニア',
  'Guinea-Bissau': 'ギニアビサウ',
  Togo: 'トーゴ',
  Benin: 'ベナン',
  'Burkina Faso': 'ブルキナファソ',
  'Central African Rep.': '中央アフリカ',
  "Côte d'Ivoire": 'コートジボワール',
  Congo: 'コンゴ',
  'Dem. Rep. Congo': 'コンゴ民主共和国',
  Gabon: 'ガボン',
  'Eq. Guinea': '赤道ギニア',
  Rwanda: 'ルワンダ',
  Burundi: 'ブルンジ',
  Mauritius: 'モーリシャス',
  Seychelles: 'セーシェル',
  Comoros: 'コモロ',
  Dominica: 'ドミニカ国',
  Grenada: 'グレナダ',
  'Saint Lucia': 'セントルシア',
  Antarctica: '南極',
  'U.S. Virgin Is.': '米領バージン諸島',
  'American Samoa': '米領サモア',
  'S. Geo. and the Is.': 'サウスジョージア・サウスサンドウィッチ諸島',
  'Br. Indian Ocean Ter.': '英領インド洋地域',
  'Saint Helena': 'セントヘレナ',
  'Pitcairn Is.': 'ピトケアン諸島',
  Anguilla: 'アンギラ',
  'Cayman Is.': 'ケイマン諸島',
  Bermuda: 'バミューダ',
  'British Virgin Is.': '英領バージン諸島',
  'Turks and Caicos Is.': 'タークス・カイコス諸島',
  Montserrat: 'モントセラト',
  Jersey: 'ジャージー',
  Guernsey: 'ガーンジー',
  'Isle of Man': 'マン島',
  eSwatini: 'エスワティニ',
  Somaliland: 'ソマリランド',
  'Sierra Leone': 'シエラレオネ',
  'São Tomé and Principe': 'サントメ・プリンシペ',
  'San Marino': 'サンマリノ',
  'St. Vin. and Gren.': 'セントビンセント・グレナディーン',
  'St. Kitts and Nevis': 'セントクリストファー・ネービス',
  Niue: 'ニウエ',
  'Cook Is.': 'クック諸島',
  Aruba: 'アルバ',
  Curaçao: 'キュラソー',
  Monaco: 'モナコ',
  Malta: 'マルタ',
  Liechtenstein: 'リヒテンシュタイン',
  Gambia: 'ガンビア',
  'St. Pierre and Miquelon': 'サンピエール・ミクロン',
  'Wallis and Futuna Is.': 'ウォリス・フツナ',
  'St-Martin': 'セント・マーチン',
  'St-Barthélemy': 'サン・バルテルミー',
  'Fr. S. Antarctic Lands': 'フランス領南方・南極地域',
  Åland: 'オーランド諸島',
  'El Salvador': 'エルサルバドル',
  'Faeroe Is.': 'フェロー諸島',
  Macao: 'マカオ',
  'Hong Kong': '香港',
  'Cabo Verde': 'カーボベルデ',
  Belize: 'ベリーズ',
  Barbados: 'バルバドス',
  Bahrain: 'バーレーン',
  'Indian Ocean Ter.': 'インド洋地域',
  'Heard I. and McDonald Is.': 'ハード島・マクドナルド諸島',
  'Norfolk Island': 'ノーフォーク島',
  'Antigua and Barb.': 'アンティグア・バーブーダ',
  Andorra: 'アンドラ',
  'Siachen Glacier': 'シアチェン氷河',
  'Sint Maarten': 'シント・マールテン',
};

export function countryNameJa(name: string): string {
  return COUNTRY_NAME_JA[name] ?? name;
}

// ------------------------------------------
// 📐 点包含テスト（ドット判定）
// ------------------------------------------
interface CountryIndex {
  country: WorldCountry;
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
}

let cachedIndex: CountryIndex[] | null = null;

function countryIndex(): CountryIndex[] {
  if (cachedIndex) return cachedIndex;
  cachedIndex = loadWorldCountries().map(country => {
    let lonMin = 180,
      lonMax = -180,
      latMin = 90,
      latMax = -90;
    for (const poly of country.polys)
      for (const ring of poly)
        for (const [lon, lat] of ring) {
          if (lon < lonMin) lonMin = lon;
          if (lon > lonMax) lonMax = lon;
          if (lat < latMin) latMin = lat;
          if (lat > latMax) latMax = lat;
        }
    return {country, lonMin, lonMax, latMin, latMax};
  });
  return cachedIndex;
}

// 📌 経度を基準経度の近くへ寄せる（±360 調整）
function unwrapNear(lon: number, near: number): number {
  let l = lon;
  while (l - near > 180) l -= 360;
  while (l - near < -180) l += 360;
  return l;
}

function pointInRing(
  lat: number,
  lon: number,
  ring: [number, number][],
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = unwrapNear(ring[i][0], lon),
      yi = ring[i][1];
    const xj = unwrapNear(ring[j][0], lon),
      yj = ring[j][1];
    if (
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    )
      inside = !inside;
  }
  return inside;
}

// 📍 その点を含む国を返す（無ければ null＝海）
export function countryAt(lat: number, lon: number): WorldCountry | null {
  for (const idx of countryIndex()) {
    if (lat < idx.latMin || lat > idx.latMax) continue;
    // 📌 経度は国の bbox と点を同じ巻きに揃えてから比較する
    const l = unwrapNear(lon, (idx.lonMin + idx.lonMax) / 2);
    if (l < idx.lonMin - 1 || l > idx.lonMax + 1) continue;
    for (const poly of idx.country.polys) {
      let inside = false;
      for (const ring of poly) {
        if (pointInRing(lat, l, ring)) inside = !inside;
      }
      if (inside) return idx.country;
    }
  }
  return null;
}

// ------------------------------------------
// 🎨 地域地図の描画
// ------------------------------------------
const SEA_TOP = '#0a1c29';
const SEA_BOTTOM = '#10303f';
const DOT_LAND = '#a9cbb2';
const DOT_JAPAN = '#f5a83c';
const DOT_SEA = 'rgba(190,220,235,0.05)';
const BORDER_COLOR = 'rgba(255,255,255,0.20)';
const GRATICULE_COLOR = 'rgba(255,255,255,0.13)';

export interface RegionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function regionDotSpacing(rectW: number): number {
  if (rectW >= 2000) return 7;
  if (rectW >= 900) return 6;
  if (rectW >= 500) return 5;
  if (rectW >= 260) return 3;
  return 3;
}

interface RegionProjection {
  scale: number;
  x0: number;
  y0: number;
  centerLon: number;
  project: (lat: number, lon: number) => {x: number; y: number};
}

function regionProjection(
  rect: RegionRect,
  region: RegionDef,
): RegionProjection {
  const lonSpan = regionLonSpan(region);
  const latSpan = region.latMax - region.latMin;
  const scale = Math.min(rect.w / lonSpan, rect.h / latSpan);
  const mapW = lonSpan * scale;
  const mapH = latSpan * scale;
  const x0 = rect.x + (rect.w - mapW) / 2;
  const y0 = rect.y + (rect.h - mapH) / 2;
  const centerLon = region.lonMin + lonSpan / 2;
  const project = (lat: number, lon: number): {x: number; y: number} => {
    const rel = unwrapNear(lon, centerLon) - (centerLon - lonSpan / 2);
    return {x: x0 + rel * scale, y: y0 + (region.latMax - lat) * scale};
  };
  return {scale, x0, y0, centerLon, project};
}

/**
 * 🗺️ 地域地図を指定矩形へ描く。世界地図と同じドットマトリクス
 * 様式で、国境線と（大きな図では）国名ラベルを重ねる。
 */
export function drawRegionMap(
  ctx: SKRSContext2D,
  rect: RegionRect,
  region: RegionDef,
  hypo: {lat: number; lon: number} | null,
  opts: {labels?: boolean; credit?: boolean; trenches?: boolean} = {},
): void {
  const proj = regionProjection(rect, region);
  const {project} = proj;
  const lonSpan = regionLonSpan(region);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  // 🌊 海
  const grad = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
  grad.addColorStop(0, SEA_TOP);
  grad.addColorStop(1, SEA_BOTTOM);
  ctx.fillStyle = grad;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  // 🧭 経緯線（10°ごと、破線）
  ctx.strokeStyle = GRATICULE_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  for (let d = 0; d <= lonSpan; d += 1) {
    const lon = region.lonMin + d;
    if (Math.round(lon) % 10 !== 0) continue;
    const a = project(region.latMax, lon);
    const b = project(region.latMin, lon);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  for (
    let lat = Math.ceil(region.latMin / 10) * 10;
    lat <= region.latMax;
    lat += 10
  ) {
    const a = project(lat, region.lonMin);
    const b = project(lat, region.lonMin + lonSpan);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  // 🟢 ドットマトリクス
  const spacing = regionDotSpacing(rect.w);
  const dotR = spacing * 0.32;
  const mapW = lonSpan * proj.scale;
  const mapH = (region.latMax - region.latMin) * proj.scale;
  for (let gy = 0; gy * spacing < mapH; gy++) {
    const y = proj.y0 + spacing / 2 + gy * spacing;
    const lat =
      region.latMax - ((y - proj.y0) / mapH) * (region.latMax - region.latMin);
    for (let gx = 0; gx * spacing < mapW; gx++) {
      const x = proj.x0 + spacing / 2 + gx * spacing;
      const lonRaw = region.lonMin + ((x - proj.x0) / mapW) * lonSpan;
      const lon = lonRaw > 180 ? lonRaw - 360 : lonRaw;
      const country = countryAt(lat, lon);
      ctx.beginPath();
      if (country && country.id === JAPAN_COUNTRY_ID) {
        ctx.fillStyle = DOT_JAPAN;
        ctx.arc(x, y, dotR * 1.25, 0, Math.PI * 2);
      } else if (country) {
        ctx.fillStyle = DOT_LAND;
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
      } else {
        if (gx % 3 !== 0 || gy % 3 !== 0) continue;
        ctx.fillStyle = DOT_SEA;
        ctx.arc(x, y, 1, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
  // 🗾 国境線（地域と交わる国だけ）。地図の範囲外（余白）に
  // はみ出さないよう、地図矩形でクリップする
  ctx.save();
  ctx.beginPath();
  ctx.rect(proj.x0, proj.y0, mapW, mapH);
  ctx.clip();
  ctx.strokeStyle = BORDER_COLOR;
  ctx.lineWidth = rect.w >= 900 ? 1 : 0.6;
  for (const idx of countryIndex()) {
    if (idx.latMax < region.latMin || idx.latMin > region.latMax) continue;
    const c = idx.country;
    for (const poly of c.polys) {
      for (const ring of poly) {
        ctx.beginPath();
        let started = false;
        for (const [lon, lat] of ring) {
          if (lat < region.latMin - 2 || lat > region.latMax + 2) {
            started = false;
            continue;
          }
          const p = project(lat, lon);
          if (p.x < rect.x - 40 || p.x > rect.x + rect.w + 40) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(p.x, p.y);
            started = true;
          } else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
    }
  }
  // 🌋 海溝線（PB2002 由来。任意）。国境線より上、国名ラベル
  // より下に、暗い海でも読める淡い青で引く
  if (opts.trenches) {
    drawTrenchLines(
      ctx,
      project,
      null,
      'rgba(140,190,235,0.55)',
      Math.max(1, rect.w / 900),
    );
  }
  // 🏷️ 国名ラベル（大きな図のみ。国の最大ポリゴンの中心付近）
  // 📌 読みやすさのため太字＋濃い角丸の背地にし、背地が地図の
  // 端からはみ出すラベルは出さない（端で途切れて見えるため）。
  // 震源マーカーと重なる場合は上へ逃がす
  if (opts.labels !== false && rect.w >= 900) {
    const fontSize = Math.max(15, Math.round(rect.w / 92));
    ctx.font = `bold ${fontSize}px ${FONT}`;
    ctx.textAlign = 'center';
    const hypoPx = hypo ? project(hypo.lat, hypo.lon) : null;
    // 📌 ラベル同士の重なり回避（置いた背地の矩形を記録する）
    const placed: {x0: number; y0: number; x1: number; y1: number}[] = [];
    for (const idx of countryIndex()) {
      if (idx.latMax < region.latMin || idx.latMin > region.latMax) continue;
      const spanLon = idx.lonMax - idx.lonMin;
      const spanLat = idx.latMax - idx.latMin;
      if (spanLon < 3.5 && spanLat < 3.5) continue;
      // 📍 最大リングの重心をラベル位置にする
      let best: [number, number][] | null = null;
      let bestLen = 0;
      for (const poly of idx.country.polys)
        for (const ring of poly) {
          if (ring.length > bestLen) {
            bestLen = ring.length;
            best = ring;
          }
        }
      if (!best) continue;
      let sx = 0,
        sy = 0;
      for (const [lon, lat] of best) {
        sx += unwrapNear(lon, proj.centerLon);
        sy += lat;
      }
      const clon = sx / best.length;
      const clat = sy / best.length;
      if (clat < region.latMin || clat > region.latMax) continue;
      if (
        !lonInRange(
          clon > 180 ? clon - 360 : clon,
          region.lonMin,
          region.lonMax,
        )
      )
        continue;
      const p = project(clat, clon);
      const label = countryNameJa(idx.country.name);
      const tw = ctx.measureText(label).width;
      const padX = 10;
      const boxH = fontSize * 1.55;
      // 📌 背地が地図の端からはみ出すなら出さない
      if (
        p.x - tw / 2 - padX < proj.x0 + 2 ||
        p.x + tw / 2 + padX > proj.x0 + mapW - 2
      )
        continue;
      if (p.y - boxH / 2 < proj.y0 + 2 || p.y + boxH / 2 > proj.y0 + mapH - 2)
        continue;
      // 📌 震源と重なる場合は上へ逃がす
      if (
        hypoPx &&
        Math.abs(p.x - hypoPx.x) < tw / 2 + 30 &&
        Math.abs(p.y - hypoPx.y) < fontSize * 1.6
      ) {
        p.y -= fontSize * 1.9;
        if (p.y - boxH / 2 < proj.y0 + 2) continue;
      }
      // 📌 他のラベルと重なる場合は下へずらし、それでも重なれば省く
      const overlaps = (cy: number): boolean =>
        placed.some(
          b =>
            p.x - tw / 2 - padX < b.x1 &&
            p.x + tw / 2 + padX > b.x0 &&
            cy - boxH / 2 < b.y1 &&
            cy + boxH / 2 > b.y0,
        );
      if (overlaps(p.y)) {
        const shifted = p.y + boxH * 1.15;
        if (shifted + boxH / 2 <= proj.y0 + mapH - 2 && !overlaps(shifted))
          p.y = shifted;
        else continue;
      }
      placed.push({
        x0: p.x - tw / 2 - padX,
        y0: p.y - boxH / 2,
        x1: p.x + tw / 2 + padX,
        y1: p.y + boxH / 2,
      });
      ctx.fillStyle = 'rgba(6,14,20,0.78)';
      ctx.beginPath();
      ctx.roundRect(
        p.x - tw / 2 - padX,
        p.y - boxH / 2,
        tw + padX * 2,
        boxH,
        6,
      );
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, p.x, p.y + fontSize * 0.36);
    }
  }
  ctx.restore();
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
    drawHypocenterMark(ctx, p.x, p.y, Math.max(6, Math.min(12, rect.w / 30)));
  }
  // 📝 出典
  if (opts.credit !== false) {
    ctx.font = `${rect.w >= 2000 ? 18 : rect.w >= 500 ? 10 : 9}px ${FONT}`;
    ctx.fillStyle = 'rgba(223,233,245,0.75)';
    ctx.textAlign = 'left';
    ctx.fillText(
      '出典: Natural Earth より作成',
      rect.x + 5,
      rect.y + rect.h - 6,
    );
  }
  ctx.restore();
}

/**
 * 🖼️ 地域地図だけの PNG（2560×1440）。タイトルに地域名を出す。
 */
export async function buildRegionMapPng(
  region: RegionDef,
  hypo: {lat: number; lon: number} | null,
  opts: {subtitle?: string} = {},
): Promise<Buffer> {
  const W = 2560;
  const H = 1440;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b141b';
  ctx.fillRect(0, 0, W, H);
  drawRegionMap(ctx, {x: 48, y: 168, w: W - 96, h: H - 240}, region, hypo, {});
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.font = `bold 60px ${FONT}`;
  const title = `${region.nameJa}詳細図`;
  ctx.fillText(title, 48, 96);
  if (opts.subtitle) {
    const titleW = ctx.measureText(title).width;
    ctx.font = `32px ${FONT}`;
    ctx.fillStyle = '#b9c9d6';
    ctx.fillText(opts.subtitle, 48 + titleW + 32, 96);
  }
  return canvas.toBuffer('image/png');
}
