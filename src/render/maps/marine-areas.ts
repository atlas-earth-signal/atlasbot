// ==========================================
// 📚 地方海上予報区マスター（marine-areas）の解決
// ==========================================
// 📌 ATLAS マスターデータ「marine-areas」は、気象庁「予報区等
// GISデータ」の地方海上予報区（48海域）の区域ポリゴンを
// ハブが配信するもの。キー（海域コード）→ { name, polygons }
// の形のため、海域名をキーとする区域表（RegionPolygons）へ
// 写して区域塗りの仕組み（region-fill.ts）に載せる。
// 📌 海域名の解決は完全一致のみとする。電文の海域名は地方
// 海上予報区の正式名そのものであり、表記ゆれの正規化は
// しない（引けない名前は未解決として数え、推測で置かない）。
// 全般海上警報の対象は広域の海洋名（日本海・黄海など）と
// 現象名（低気圧など）が混ざり、大半はこのマスターに無い。
// その場合は塗れる海域だけを塗り、残りはパネルの注記で
// 件数を示す（気象情報の地図と同じ作法）。
import type {EewRegionEntry, RegionPolygons} from './region-fill.js';

// 📌 ATLAS /v1/master/marine-areas の形式
export interface MarineAreasMaster {
  // 📦 海域コード → 海域（名称・ポリゴン）
  areas: Record<
    string,
    {
      // 📝 海域名（地方海上予報区の正式名）
      name: string;
      // 📝 海域名の読み（表示には使わない）
      nameKana?: string;
      // 🗺️ ポリゴン列（[経度, 緯度] のリング列の列）
      polygons: [number, number][][][];
    }
  >;
}

// 📝 地方海上予報区ポリゴンの出典クレジット追記。
// 📌 地図フッターはライセンスで必須の出典を短い名前だけで
// 示す規約のため、
// ここも短名だけにする。正式な帰属表示（気象庁「予報区等
// GISデータ」を加工、公共データ利用規約（第1.0版））は
// CREDITS.md が正
export const MARINE_AREA_CREDIT_SUFFIX = '／区域：気象庁 予報区等GISデータ';

/**
 * 🗺️ marine-areas マスターを海域名キーの区域表へ写す。
 * 形が不正な海域は落とし、使える海域が無ければ null。
 */
export function marineAreaRegions(
  master: MarineAreasMaster | null,
): RegionPolygons | null {
  const areas = master?.areas;
  if (!areas || typeof areas !== 'object') return null;
  const regions: Record<string, EewRegionEntry> = {};
  for (const [code, entry] of Object.entries(areas)) {
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      entry.name === '' ||
      !Array.isArray(entry.polygons) ||
      entry.polygons.length === 0
    ) {
      continue;
    }
    regions[entry.name] = {
      code: Number(code),
      pref: '',
      polygons: entry.polygons,
    };
  }
  return Object.keys(regions).length > 0 ? regions : null;
}
