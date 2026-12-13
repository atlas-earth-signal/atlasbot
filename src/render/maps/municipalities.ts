// ==========================================
// 🏙️ 市区町村マスターデータの解決（土砂災害・避難情報の地図用）
// ==========================================
// 📌 ATLAS /v1/master/municipalities（国土数値情報 行政区域データ
// から算出した市区町村ごとの代表点、1,898 件）を引く共有部品。
// 土砂災害警戒情報と避難情報はどちらも「都道府県名＋市区町村名
// （＋コード）」しか地理情報を持たないため、このマスターの代表
// 点を地理アンカーにする。
// 📌 解決の優先順位はコード → 名前。コードは土砂災害が気象庁の
// 7桁コード（先頭5桁が JIS 市区町村コード）、避難情報は埼玉県
// のみ JIS 5桁コードを持ち、他県は ""（名前で引く）。
// ⚠️ 名前だけの一致は、都道府県の手がかりが無い場合に複数県へ
// またがると曖昧なため採用しない（同名市区町村を誤って指さ
// ないため。区域名の解決と同じ方針）。
import {isValidCoord} from './core.js';

// 📦 ATLAS /v1/master/municipalities の形式（コード → 代表点）
export interface MunicipalityEntry {
  // 📍 JIS 市区町村コード（5桁）
  code: string;
  // 📍 市区町村名（政令市の区は「横浜市中区」の形で1件）
  name: string;
  // 📍 都道府県コード（JIS 2桁）
  prefCode: string;
  // 📍 都道府県名
  prefName: string;
  // 📍 代表点の緯度（最大ポリゴンの重心）
  lat: number;
  // 📍 代表点の経度
  lon: number;
}

export interface MunicipalitiesMaster {
  municipalities: Record<string, MunicipalityEntry>;
}

// 📌 コードを JIS 5桁へ正規化する。気象庁の市町村等コードは
// 7桁で先頭5桁が JIS コードに一致する（ハブ側の仕様）。
// 数字以外を含む・短いコードは使えないものとして null
export function normalizeMunicipalityCode(
  code: string | null | undefined,
): string | null {
  const digits = (code ?? '').trim();
  if (!/^\d{5,}$/.test(digits)) return null;
  return digits.slice(0, 5);
}

// 📌 エントリが使える形か（座標が有効なものだけを対象にする）
function usable(
  entry: MunicipalityEntry | undefined,
): entry is MunicipalityEntry {
  return (
    !!entry &&
    typeof entry.name === 'string' &&
    entry.name !== '' &&
    isValidCoord(entry.lat, entry.lon)
  );
}

/**
 * 📍 市区町村を解決する。コード（JIS 5桁化して）→ 都道府県の
 * 手がかりつき名前一致の順に試し、引けなければ null。
 * prefCode / prefName は名前一致の範囲を絞るための手がかりで、
 * どちらか一方でも一致すればよい（イベント側の表記に依存しな
 * いよう両方を見る）。
 */
export function resolveMunicipality(
  master: MunicipalitiesMaster['municipalities'] | null,
  query: {
    cityCode?: string | null;
    prefCode?: string | null;
    prefName?: string | null;
    cityName?: string | null;
  },
): MunicipalityEntry | null {
  if (!master) return null;
  const code = normalizeMunicipalityCode(query.cityCode);
  if (code) {
    const byCode = master[code];
    if (usable(byCode)) return byCode;
  }
  const cityName = (query.cityName ?? '').trim();
  if (!cityName) return null;
  const prefCode = (query.prefCode ?? '').trim();
  const prefName = (query.prefName ?? '').trim();
  const named = Object.values(master).filter(
    e => usable(e) && e.name === cityName,
  );
  if (named.length === 0) return null;
  if (prefCode || prefName) {
    const scoped = named.filter(
      e =>
        (prefCode !== '' && e.prefCode === prefCode) ||
        (prefName !== '' && e.prefName === prefName),
    );
    return scoped.length === 1 ? scoped[0] : null;
  }
  // 📌 手がかりが無ければ、全国で一意な場合だけ採用する
  return named.length === 1 ? named[0] : null;
}

/**
 * 📍 都道府県に属する全市区町村の代表点の外接矩形の四隅を返す
 * （ビュー決定専用の座標。都道府県全体を画角に収めるために
 * assembleReportMap の viewCoords へ渡す）。都道府県が引けな
 * ければ空配列。
 */
export function prefectureAnchors(
  master: MunicipalitiesMaster['municipalities'] | null,
  prefCode: string | null | undefined,
): {lat: number; lon: number}[] {
  if (!master || !prefCode) return [];
  let lonMin = Infinity;
  let lonMax = -Infinity;
  let latMin = Infinity;
  let latMax = -Infinity;
  for (const entry of Object.values(master)) {
    if (!usable(entry) || entry.prefCode !== prefCode) continue;
    lonMin = Math.min(lonMin, entry.lon);
    lonMax = Math.max(lonMax, entry.lon);
    latMin = Math.min(latMin, entry.lat);
    latMax = Math.max(latMax, entry.lat);
  }
  if (!Number.isFinite(lonMin)) return [];
  return [
    {lat: latMin, lon: lonMin},
    {lat: latMin, lon: lonMax},
    {lat: latMax, lon: lonMin},
    {lat: latMax, lon: lonMax},
  ];
}
