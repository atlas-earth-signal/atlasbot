// ==========================================
// 🔢 震度の表示変換
// ==========================================
// 📝 震度コード（10=震度1、45=5弱、55=6弱、70=震度7、-1=不明）の表示変換。
// 表記は 5- / 5+ / 6- / 6+ 形式（確立済みの表記ルール）。

const SCALE_LABELS: Record<number, string> = {
  10: '1',
  20: '2',
  30: '3',
  40: '4',
  45: '5-',
  50: '5+',
  55: '6-',
  60: '6+',
  70: '7',
};

// ------------------------------------------
// 🔢 震度・深さ・マグニチュードの表示変換
// ------------------------------------------
// 📝 震度コードを表示用ラベルにする。不明（-1 や未知の値）は「不明」
export function scaleLabel(scale: number): string {
  return SCALE_LABELS[scale] ?? '不明';
}

// 📝 EEW の予想震度レンジ表記（下限〜上限、99 は「〜程度以上」）
export function scaleRangeLabel(scale: number, scaleTo: number | null): string {
  const from = scaleLabel(scale);
  if (scaleTo === null) return from;
  if (scaleTo === 99) return `${from}程度以上`;
  return `${from}〜${scaleLabel(scaleTo)}`;
}

// 📝 深さの表示。null は不明、0 は「ごく浅い」
export function depthLabel(depthKm: number | null): string {
  if (depthKm === null || !Number.isFinite(depthKm) || depthKm < 0) {
    return '不明';
  }
  if (depthKm === 0) return 'ごく浅い';
  return `約${depthKm}km`;
}

// 📝 マグニチュードの表示。null は不明
export function magnitudeLabel(magnitude: number | null): string {
  if (magnitude === null || !Number.isFinite(magnitude)) return '不明';
  return `M${magnitude.toFixed(1)}`;
}

// ------------------------------------------
// 🌊 津波の見通しの表示変換
// ------------------------------------------
// 📝 津波の見通し（tsunamiKind の語彙）の表示文の正規対応表。
// Embed と地図パネルが別々に表を持ち、同じ "Unknown" に Embed は
// 「調査中」、パネルは「確認中」と食い違う文言を出していたため
// 、対応表をここへ一本化した。両者は必ずこの表の
// 同じ行から文言を取る:
// - term: 短い正規語（地図パネル用）
// - embed: Embed 用の文
// 📌 "Unknown" と "Checking" はどちらも未確定を表す語彙で、
// 正規語は「調査中」（気象庁の用語に合わせる）。ただし国外
// イベントの "Unknown" は「情報が無い」の意味（津波情報を
// 含まないデータセット由来）であり、tsunamiKindTerm /
// tsunamiKindLabel が foreign 指定時に「情報なし」へ振り替える
// 📌 網羅の規則: この表は、ハブ（ATLAS）が tsunamiKind として
// 出しうる全ての値を必ず含むこと。P2P 経路は P2P の
// domesticTsunami を原文のまま通すため、P2P の語彙
// （None / Checking / NonEffective / Forecast / Advisory /
// Warning / Unknown）がそのまま届く。DMDSS 経路は
// None / Checking / Forecast / Advisory / Warning / Unknown、
// 国外経路（USGS / EMSC / BMKG / CWA）は None / Warning /
// Unknown を出す。欠けた値は、Embed では "Unknown" の文へ
// 倒れて意味が落ち、パネルでは津波の行自体が消える（フォール
// バックが原文を返すと、アリューシャン列島 M7.5 の実例のように
// "NonEffective" が Embed にそのまま漏れる）。
// ハブ側に新しい値が増えたら、この表と回帰テストの列挙も
// 同時に更新すること
// 📌 "Watch" と "MajorWarning" は地震の tsunamiKind としては
// ハブの変換器が出さないが、津波情報（552）のグレード語彙
// であり、語彙全体をこの表で引けるよう併せて収めてある
export const TSUNAMI_KIND_TEXTS: Readonly<
  Record<string, {term: string; embed: string}>
> = {
  None: {term: '心配なし', embed: '津波の心配はありません'},
  NonEffective: {
    term: '若干の海面変動（心配なし）',
    embed: '若干の海面変動が予想されますが、津波被害の心配はありません',
  },
  Forecast: {term: '若干の海面変動', embed: '若干の海面変動の可能性があります'},
  Watch: {term: '津波予報', embed: '津波予報が発表されています'},
  Advisory: {term: '津波注意報', embed: '津波注意報が発表されています'},
  Warning: {term: '津波警報', embed: '津波警報が発表されています'},
  MajorWarning: {term: '大津波警報', embed: '大津波警報が発表されています'},
  Unknown: {term: '情報なし', embed: '情報なし'},
  Checking: {term: '調査中', embed: '調査中'},
};

// 📝 津波の見通しの正規語（短い形）。未知の値・未設定は null
// 📌 国外イベントの "Unknown" は意味が違う: CWA / EMSC のデータ
// セットには津波情報そのものが含まれず、ハブは「情報が無い」
// ことを "Unknown" で表す。国内の「調査中」（気象庁が調査中）と
// 同じ語で出すと状況を誤らせるため、国外では「情報なし」とする
// 。Embed 側（tsunamiKindLabel）も同じ規則
export function tsunamiKindTerm(
  kind: string | null | undefined,
  foreign = false,
): string | null {
  if (!kind) return null;
  if (foreign && kind === 'Unknown') return '情報なし';
  return TSUNAMI_KIND_TEXTS[kind]?.term ?? null;
}

// 📍 震源座標の表示（例: 北緯24.7度・東経121.8度）
export function coordsLabel(lat: number, lon: number): string {
  const la = `${lat >= 0 ? '北緯' : '南緯'}${Math.abs(lat).toFixed(1)}度`;
  const lo = `${lon >= 0 ? '東経' : '西経'}${Math.abs(lon).toFixed(1)}度`;
  return `${la}・${lo}`;
}
