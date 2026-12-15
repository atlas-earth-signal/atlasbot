// ==========================================
// 最大震度を観測した地点の一覧
// ==========================================
// ------------------
// 地震 Embed 本文へ最大震度地点を要約して載せる。
// ------------------
// 震度分布図（カード画像）にも地点は描かれるが、画像を開かなくても
// 読める・検索やコピーができる形で本文にも残す。分布図と重複する
// 追随投稿は作らず、既存の地震投稿の Embed 内で完結させる。
import type {QuakeEvent} from './types.js';
import {scaleLabel} from './scale.js';

// ------------------
// 本文に載せる地点名の上限
// ------------------
// 地点数が多い地震では上位（入力順の先頭）だけを載せ、残りは
// 「ほかN地点」と要約する
export const QUAKE_TOP_POINT_LIMIT = 12;

export interface QuakeTopPoints {
  // ------------------
  // 項目名（例: 最大震度5+の観測地点（3地点））。
  // ------------------
  fieldName: string;
  // ------------------
  // 都道府県ごとにまとめた地点名の一覧。
  // ------------------
  value: string;
  // ------------------
  // 最大震度に当たる地点の総数。
  // ------------------
  total: number;
}

// ------------------
// 最大震度地点の一覧を組み立てる
// ------------------
// 観測点（isArea=false）が最大震度にあれば観測点だけを載せ、
// 地域代表値しか無い段階（震度速報）では地域名を載せる。
// 最大震度が不明・地点が無い場合は null（項目ごと出さない）
export function quakeTopPoints(
  e: Pick<QuakeEvent, 'maxScale' | 'points'>,
  limit = QUAKE_TOP_POINT_LIMIT,
): QuakeTopPoints | null {
  if (!(e.maxScale > 0)) return null;
  const atMax = (e.points ?? []).filter(p => p.scale === e.maxScale);
  if (atMax.length === 0) return null;
  const stations = atMax.filter(p => !p.isArea);
  const chosen = stations.length > 0 ? stations : atMax;
  // ------------------
  // 同じ都道府県・同名の重複は1件に寄せる。
  // ------------------
  const seen = new Set<string>();
  const unique = chosen.filter(p => {
    const key = `${p.pref}\n${p.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const shown = unique.slice(0, limit);
  // ------------------
  // 都道府県ごとに「県名: 地点、地点」の形へまとめる。
  // ------------------
  const byPref = new Map<string, string[]>();
  for (const p of shown) {
    const names = byPref.get(p.pref) ?? [];
    names.push(p.name);
    byPref.set(p.pref, names);
  }
  const parts = [...byPref.entries()].map(
    ([pref, names]) => `${pref}: ${names.join('、')}`,
  );
  const rest = unique.length - shown.length;
  const unit = stations.length > 0 ? '観測地点' : '地域';
  return {
    fieldName: `最大震度${scaleLabel(e.maxScale)}の${unit}（${unique.length}地点）`,
    value: parts.join(' / ') + (rest > 0 ? ` ほか${rest}地点` : ''),
    total: unique.length,
  };
}
