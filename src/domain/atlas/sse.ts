// ==========================================
// 📡 SSE フレームの解析
// ==========================================
// 📌 SSE フレームの解析（純粋関数。テスト対象）。
// 📡 ATLAS の /v1/stream は `event: <kind>` + `data: <JSON>` のフレームと、
// 25秒ごとのコメント行 heartbeat（`: ping ...`）、最後に `event: ready`
// を送る。

// ------------------------------------------
// 📡 SSE フレーム
// ------------------------------------------
export interface SseFrame {
  // 📡 フレームのイベント種別（event: 行の値）
  event: string;
  // 📦 フレームのデータ（data: 行を連結した文字列）
  data: string;
}

// 📌 テキストバッファから完結したフレームを取り出す。
// 戻り値の rest は未完の残り（次のチャンクと連結して再利用する）。
export function parseSseFrames(buffer: string): {
  frames: SseFrame[];
  rest: string;
} {
  const frames: SseFrame[] = [];
  // 📌 フレーム区切りは空行（\n\n）。\r\n にも対応する
  const normalized = buffer.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');
  const rest = parts.pop() ?? '';
  for (const part of parts) {
    if (!part.trim()) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of part.split('\n')) {
      if (line.startsWith(':')) continue; // 📌 heartbeat 等のコメント行
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0 || event !== 'message') {
      frames.push({event, data: dataLines.join('\n')});
    }
  }
  return {frames, rest};
}
