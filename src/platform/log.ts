// ==========================================
// 📝 ログ出力（コンポーネント付き）
// ==========================================
// 📌 形式は ATLAS ファミリー標準（ATLAS ハブ src/util.ts と同一）:
//   `2026-12-02 14:19:33 JST [WARN] [cwa] 本文`
// - 時刻は JST の壁時計表記（UTC の ISO は運用時に読みにくいため）
// - レベルタグ [INFO]/[WARN]/[ERROR] で grep と目視の両方をしやすくする
// - ソースタグ（コンポーネント名）で発生元を一目で分かるようにする
// モジュールごとにコンポーネント名を決めて createLogger で
// ロガーを作り、依存先へ注入する。本文の言語はプロファイルの
// 言語（日本語プロファイルは日本語、英語プロファイルは英語）。

// 🕐 時刻を JST 壁時計表記にする（例: 2026-12-02 14:19:33 JST）
export function formatLogTime(d: Date): string {
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} JST`;
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

// 📝 ログレベルの閾値（LOG_LEVEL 環境変数。設定読み込み後に
// setLogLevel で反映する。既定は info）
const LEVEL_ORDER: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};
let threshold: LogLevel = 'INFO';

export function setLogLevel(level: 'debug' | 'info' | 'warn' | 'error'): void {
  threshold = level.toUpperCase() as LogLevel;
}

function enabled(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[threshold];
}

// 📝 1行分のログ文字列を組み立てる
export function formatLogLine(
  level: LogLevel,
  msg: string,
  tag?: string,
  date: Date = new Date(),
): string {
  /* ------------------
     外部由来の文字列に改行が混ざっても、偽のログ行を
     作れないよう1行へ寄せる。
     ------------------ */
  const oneLine = msg.replace(/[\r\n]+/g, ' ');
  return `${formatLogTime(date)} [${level}]${tag ? ` [${tag}]` : ''} ${oneLine}`;
}

// 🧯 エラーを原因チェーン (cause) まで 1 行に展開する。
// Node の fetch は本体の message が "fetch failed" しか言わず、
// DNS なのか接続タイムアウトなのか TLS なのかが cause 側にしか
// 無いため、そのままでは切り分けられない。例:
//   fetch failed ← ConnectTimeoutError: Connect Timeout Error (UND_ERR_CONNECT_TIMEOUT)
export function describeError(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; depth < 4 && cur != null; depth++) {
    if (cur instanceof Error) {
      const code = (cur as {code?: unknown}).code;
      let s = cur.message || cur.name;
      if (
        parts.length > 0 &&
        cur.name &&
        cur.name !== 'Error' &&
        !s.startsWith(cur.name)
      ) {
        s = `${cur.name}: ${s}`;
      }
      if (typeof code === 'string' && code !== '' && !s.includes(code))
        s += ` (${code})`;
      parts.push(s);
      cur = (cur as {cause?: unknown}).cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  return parts.join(' ← ');
}

// 📝 ログ関数の型。各モジュールはこの型でロガーを受け取る
export type LogFn = (message: string) => void;

// 📝 指定コンポーネントのロガーを作る（INFO・標準出力）
export function createLogger(component: string): LogFn {
  return (message: string) => {
    if (enabled('INFO')) console.log(formatLogLine('INFO', message, component));
  };
}

// 📝 デバッグレベルのロガーを作る（DEBUG・標準出力。
// LOG_LEVEL=debug のときだけ出る）
export function createDebugLogger(component: string): LogFn {
  return (message: string) => {
    if (enabled('DEBUG'))
      console.log(formatLogLine('DEBUG', message, component));
  };
}

// 📝 警告レベルのロガーを作る（WARN・標準出力）
export function createWarnLogger(component: string): LogFn {
  return (message: string) => {
    if (enabled('WARN'))
      console.warn(formatLogLine('WARN', message, component));
  };
}

// 📝 エラーレベルのロガーを作る（ERROR・標準エラー出力）
export function createErrorLogger(component: string): LogFn {
  return (message: string) => {
    if (enabled('ERROR'))
      console.error(formatLogLine('ERROR', message, component));
  };
}
