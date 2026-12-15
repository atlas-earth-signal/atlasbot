// ==========================================
// 停電の市区町村別バッジ判定
// ==========================================
// ------------------
// 前回投稿した市区町村の状態と比べて変化を判定する。
// ------------------
// 集約 DTO（PowerOutageEvent）には市区町村単位の差分が無いため、
// Bot 側で前回投稿分を保持して比較する（保持は notify.ts）。
// バッジは「新たに / 増加 / 継続 / 復旧」の4種に閉じる。戸数が
// 減ったが停電が続く市区町村は「継続」とする（復旧ではないため）。
import type {PowerOutageMunicipality} from './types.js';

export type PowerOutageBadge = '新たに' | '増加' | '継続' | '復旧';

export interface PowerOutageDiffEntry {
  name: string;
  // ------------------
  // 表示用の戸数ラベル。復旧分は前回のラベルを持つ。
  // ------------------
  householdsLabel: string;
  badge: PowerOutageBadge;
}

// ------------------
// 戸数の増加を断定できるか
// ------------------
// 「約10戸未満」のような未満表記は上限値であり実数ではないため、
// 未満表記が絡む比較では増加を断定せず「継続」に倒す
function grew(
  prev: PowerOutageMunicipality,
  next: PowerOutageMunicipality,
): boolean {
  if (prev.households === null || next.households === null) return false;
  if (prev.lessThan || next.lessThan) return false;
  return next.households > prev.households;
}

// ------------------
// 市区町村別の差分一覧
// ------------------
// prev が null（初回投稿）は全件「新たに」。現在分は入力の並びを
// 保ち、復旧分（前回にあって現在に無い市区町村）は末尾へ付ける
export function diffPowerOutageMunicipalities(
  prev: readonly PowerOutageMunicipality[] | null,
  current: readonly PowerOutageMunicipality[],
): PowerOutageDiffEntry[] {
  const prevByName = new Map((prev ?? []).map(m => [m.name, m]));
  const entries: PowerOutageDiffEntry[] = current.map(m => {
    const before = prevByName.get(m.name);
    const badge: PowerOutageBadge =
      before === undefined ? '新たに' : grew(before, m) ? '増加' : '継続';
    return {name: m.name, householdsLabel: m.householdsLabel, badge};
  });
  if (prev !== null) {
    const currentNames = new Set(current.map(m => m.name));
    for (const m of prev) {
      if (!currentNames.has(m.name)) {
        entries.push({
          name: m.name,
          householdsLabel: m.householdsLabel,
          badge: '復旧',
        });
      }
    }
  }
  return entries;
}

// ------------------
// バッジつきの表示行
// ------------------
// 例: 「前橋市: 約100戸」「高崎市: 約50戸（前回）」
export function powerOutageDiffLines(
  entries: readonly PowerOutageDiffEntry[],
  limit: number,
): string[] {
  return entries.slice(0, limit).map(entry => {
    const label = entry.householdsLabel
      ? `: ${entry.householdsLabel}${entry.badge === '復旧' ? '（前回）' : ''}`
      : '';
    return `${entry.name}${label}`;
  });
}
