// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（common）
// ==========================================
// 📌 Embed（src/discord/embeds/common.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
//
// ------------------------------------------
// 🕐 時刻・文字列の整形
// ------------------------------------------
// 🕐 ISO 8601 の日時を JST の "YYYY/MM/DD HH:mm" 表記にする。
// 解釈できなければ原文を返す
export function isoToJstLabel(iso: string): string {
  // 📌 タイムゾーン指定のない表記（竜巻の validUntil 等の JST 壁時計
  // "YYYY/MM/DD HH:mm:ss"）は JST として解釈する。そのまま Date に
  // 渡すと実行環境のタイムゾーン（UTC 等）で解釈され9時間ずれる
  const naive =
    /^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
      iso.trim(),
    );
  const d = naive
    ? new Date(
        Date.UTC(
          Number(naive[1]),
          Number(naive[2]) - 1,
          Number(naive[3]),
          Number(naive[4]) - 9,
          Number(naive[5]),
          Number(naive[6] ?? 0),
        ),
      )
    : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

// ------------------------------------------
// 📝 未判明プレースホルダの扱い
// ------------------------------------------
// 📌 ハブ側変換は地域名・官署名等が取れない場合に「不明」を入れる
// ことがある（土砂災害の prefName/cityName 等）。そのまま出すと
// 「不明不明」のような見出しになるため、表示側では未判明として
// 項目ごと伏せる。空文字・内部文字列（null / undefined / N/A）も
// 同じ扱いにする
const UNKNOWN_DISPLAY_NAMES = new Set([
  '',
  '不明',
  '不明不明',
  'null',
  'undefined',
  'N/A',
  '-',
]);

export function knownDisplayName(
  value: string | null | undefined,
): string | null {
  const text = (value ?? '').trim();
  return UNKNOWN_DISPLAY_NAMES.has(text) ? null : text;
}

// 📍 都道府県名＋市区町村名の表示名。どちらか未判明なら判明して
// いる側だけ、市区町村名が都道府県名で始まる場合は重複させない
export function placeDisplayName(
  prefName: string | null | undefined,
  cityName: string | null | undefined,
): string | null {
  const pref = knownDisplayName(prefName);
  const city = knownDisplayName(cityName);
  if (pref && city) return city.startsWith(pref) ? city : `${pref}${city}`;
  return pref ?? city;
}

// ------------------------------------------
// 📝 対象地域の羅列
// ------------------------------------------
// 📌 地域名の列を「、」でつなぐ。重複と未判明プレースホルダを
// 落とし、上限を超えた分は名前の途中で切らず「ほかN件」で示す
// （文字数上限で切る場合は末尾の名前を落として件数に回す）
export function formatNameList(
  names: readonly (string | null | undefined)[],
  opts: {maxItems?: number; maxLength?: number; restUnit?: string} = {},
): string {
  const maxItems = opts.maxItems ?? 12;
  const maxLength = opts.maxLength ?? 1000;
  const unit = opts.restUnit ?? '件';
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const known = knownDisplayName(name);
    if (known && !seen.has(known)) {
      seen.add(known);
      unique.push(known);
    }
  }
  if (unique.length === 0) return '';
  let shown = unique.slice(0, maxItems);
  const render = (list: string[]): string => {
    const rest = unique.length - list.length;
    return list.join('、') + (rest > 0 ? `、ほか${rest}${unit}` : '');
  };
  while (shown.length > 1 && render(shown).length > maxLength) {
    shown = shown.slice(0, -1);
  }
  const text = render(shown);
  return text.length > maxLength
    ? `${text.slice(0, Math.max(0, maxLength - 1))}…`
    : text;
}
