// ==========================================
// 📳 長周期地震動階級の表示部品
// ==========================================
// 📌 長周期地震動階級は震度階級とは別の尺度で、1〜4 の素の整数。
// 震度のラベル表（scale.ts）は使わず、素の整数のまま出す
// （仕様.6）。階級3以上は強い長周期の揺れとして目立たせる。

// 📳 階級1件の表示（例: 階級3）。階級3以上は太字にする
export function lgClassLabel(lgInt: number): string {
  return lgInt >= 3 ? `**階級${lgInt}**` : `階級${lgInt}`;
}

// 📳 予想の範囲表示（例: 階級2〜3、単一値なら階級3）
export function lgRangeLabel(
  from: number,
  to: number | null | undefined,
): string {
  if (to === null || to === undefined || to === from) return lgClassLabel(from);
  const lo = from >= 3 ? `**${from}**` : `${from}`;
  const hi = to >= 3 ? `**${to}**` : `${to}`;
  return `階級${lo}〜${hi}`;
}

// 📳 階級3以上を含むかどうか（強調表示の判定）
export function lgIsStrong(lgInt: number): boolean {
  return lgInt >= 3;
}
