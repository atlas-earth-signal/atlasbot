// ==========================================
// 警報音つき動画の対象判定と警報音の合成
// ==========================================
// ------------------
// 音源は使わず、正弦波の合成音を自前で生成する。
// ------------------
// 権利確認が取れない既存の警報音・チャイム音源は使わない。ここで
// 合成するのは単純な二音の繰り返しで、特定機関の警報音の再現では
// ない。動画化（mp4 への変換）は render 層が ffmpeg で行い、
// ffmpeg が無い環境では生成を諦めて通常投稿だけになる。
import type {NotifiableEvent} from './types.js';
import {eventIdentity} from './types.js';

// ------------------
// 警報音つき動画の対象かどうか
// ------------------
// 重大時のみ: 緊急地震速報（警報）/ 国内の最大震度5弱以上 /
// 津波警報・大津波警報。メンション条件と同じ厳格な閉じ方にする
export function isAlertVideoTarget(event: NotifiableEvent): boolean {
  switch (event.kind) {
    case 'eew':
      return event.isWarn && !event.cancel;
    case 'quake':
      return !event.foreign && event.maxScale >= 45;
    case 'tsunami':
      return (
        !event.cancelled &&
        (event.grade === 'MajorWarning' || event.grade === 'Warning')
      );
    default:
      return false;
  }
}

// ------------------
// 系列単位の重複防止キー
// ------------------
// 同じ系列で動画を何度も投稿しないためのキー。津波は警報から
// 大津波警報への格上げで改めて対象になるためグレードを含め、
// 地震・EEW は系列で1回だけにする
export function alertVideoSeriesKey(event: NotifiableEvent): string {
  if (event.kind === 'eew') {
    const series =
      typeof event.eventId === 'string' && event.eventId !== ''
        ? `eew:${event.eventId}`
        : typeof event.id === 'string' && event.id !== ''
          ? event.id
          : event.baseKey;
    return `eew\n${series}`;
  }
  if (event.kind === 'tsunami') {
    return `tsunami\n${eventIdentity(event)}\n${event.grade}`;
  }
  return `${event.kind}\n${eventIdentity(event)}`;
}

// ------------------
// 警報音の長さと音量
// ------------------
// 約4秒、二音（1046Hz / 784Hz）を0.4秒ずつ交互に鳴らす。
// 音量は最大振幅の約25%に抑え、各音の前後に短いフェードを入れて
// クリック音を避ける
export const ALERT_TONE_DURATION_SEC = 4;
const SAMPLE_RATE = 44100;
const TONE_FREQUENCIES = [1046.5, 784] as const;
const TONE_SEGMENT_SEC = 0.4;
const AMPLITUDE = 0.25;

// ------------------
// 警報音の WAV（PCM 16bit モノラル）を合成する
// ------------------
// 外部音源・外部依存なしの純粋な生成。戻り値は WAV ファイル全体の
// バイト列で、そのまま ffmpeg の入力に渡せる
export function synthesizeAlertWav(
  durationSec = ALERT_TONE_DURATION_SEC,
): Buffer {
  const sampleCount = Math.floor(SAMPLE_RATE * durationSec);
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  // ------------------
  // WAV ヘッダ（RIFF / fmt / data）。
  // ------------------
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // モノラル
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  const segmentSamples = Math.floor(SAMPLE_RATE * TONE_SEGMENT_SEC);
  const fadeSamples = Math.floor(SAMPLE_RATE * 0.02);
  for (let i = 0; i < sampleCount; i++) {
    const segment = Math.floor(i / segmentSamples);
    const frequency = TONE_FREQUENCIES[segment % TONE_FREQUENCIES.length];
    const posInSegment = i % segmentSamples;
    // ------------------
    // 音の切替点と全体の末尾でフェードする。
    // ------------------
    let envelope = 1;
    if (posInSegment < fadeSamples) envelope = posInSegment / fadeSamples;
    if (segmentSamples - posInSegment < fadeSamples) {
      envelope = Math.min(
        envelope,
        (segmentSamples - posInSegment) / fadeSamples,
      );
    }
    const remaining = sampleCount - i;
    if (remaining < fadeSamples) {
      envelope = Math.min(envelope, remaining / fadeSamples);
    }
    const sample =
      Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE) *
      AMPLITUDE *
      envelope;
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buffer;
}
