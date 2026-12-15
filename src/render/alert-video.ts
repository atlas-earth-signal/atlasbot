// ==========================================
// 警報音つき動画（mp4）の生成
// ==========================================
// ------------------
// カード画像＋自前合成の警報音を短い mp4 にする。
// ------------------
// 変換には ffmpeg（外部コマンド）を使う。ffmpeg が無い・失敗した
// 場合は null を返し、通知は通常投稿だけになる（呼び出し側は
// 文章とカードを先に届けた後でこれを呼ぶため、生成の遅れや失敗が
// 本体の通知を遅らせることはない）。
// 有効化は ATLASBOT_ALERT_VIDEO_ENABLED=1 の明示 opt-in（config.ts）。
// 本番で使う場合は ffmpeg の導入が前提になる。
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  ALERT_TONE_DURATION_SEC,
  synthesizeAlertWav,
} from '../domain/alert-video.js';
import type {AlertVideoProvider, OutgoingAttachment} from '../domain/ports.js';
import type {NotifiableEvent} from '../domain/types.js';
import {describeError, type LogFn} from '../platform/log.js';

// ------------------
// 生成の上限
// ------------------
// 重大情報の追随投稿であり、本体の通知を待たせないため短く切る
const FFMPEG_TIMEOUT_MS = 10000;
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;

export interface AlertVideoOptions {
  // ------------------
  // ffmpeg の実行ファイル（既定は PATH 上の ffmpeg）。
  // ------------------
  ffmpegPath?: string;
  log?: LogFn;
  // ------------------
  // テスト用の差し替え口（ffmpeg の実行そのもの）。
  // ------------------
  runFfmpeg?: (args: string[]) => Promise<void>;
}

// ------------------
// ffmpeg を1回実行する
// ------------------
// 失敗（不在・非ゼロ終了・時間切れ）は例外にする。呼び出し側が
// 受けて null へ倒す
function runFfmpegProcess(ffmpegPath: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(
        new Error(`ffmpeg が ${FFMPEG_TIMEOUT_MS}ms 以内に終わりませんでした`),
      );
    }, FFMPEG_TIMEOUT_MS);
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf-8')).slice(-2000);
    });
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else {
        reject(
          new Error(
            `ffmpeg が終了コード ${code} で失敗しました: ${stderr.trim().slice(-500)}`,
          ),
        );
      }
    });
  });
}

// ------------------
// ffmpeg の引数を組み立てる
// ------------------
// 画像入力はカード画像（PNG 想定）。カードが無い場合は単色の
// 背景を生成する。映像は H.264 を第一候補とし、使えない環境では
// MPEG-4 へ倒す（Discord での再生は H.264 が確実なため）
export function alertVideoFfmpegArgs(input: {
  cardPath: string | null;
  wavPath: string;
  outPath: string;
  videoCodec: 'libx264' | 'mpeg4';
}): string[] {
  const duration = String(ALERT_TONE_DURATION_SEC);
  const videoInput =
    input.cardPath !== null
      ? ['-loop', '1', '-framerate', '10', '-i', input.cardPath]
      : ['-f', 'lavfi', '-i', `color=c=0x7f1d1d:s=1280x720:r=10:d=${duration}`];
  return [
    '-y',
    ...videoInput,
    '-i',
    input.wavPath,
    '-t',
    duration,
    '-vf',
    "scale='min(1280,trunc(iw/2)*2)':-2,format=yuv420p",
    '-c:v',
    input.videoCodec,
    ...(input.videoCodec === 'libx264'
      ? ['-preset', 'veryfast', '-crf', '28']
      : ['-q:v', '5']),
    '-r',
    '10',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    '-shortest',
    input.outPath,
  ];
}

// ------------------
// 警報音つき動画の生成器を作る
// ------------------
// ffmpeg の不在は初回失敗で覚え、以降は生成を試みず即座に null を
// 返す（重大情報のたびに失敗ログと待ち時間を繰り返さないため）
export function createAlertVideoProvider(
  options: AlertVideoOptions = {},
): AlertVideoProvider {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg';
  const log = options.log ?? (() => {});
  const run = options.runFfmpeg ?? (args => runFfmpegProcess(ffmpegPath, args));
  let unavailable = false;
  return {
    async generate(
      _event: NotifiableEvent,
      card: OutgoingAttachment | undefined,
    ): Promise<OutgoingAttachment | null> {
      if (unavailable) return null;
      let dir: string | null = null;
      try {
        dir = await mkdtemp(join(tmpdir(), 'atlasbot-alert-video-'));
        const wavPath = join(dir, 'alert.wav');
        const outPath = join(dir, 'alert.mp4');
        await writeFile(wavPath, synthesizeAlertWav());
        let cardPath: string | null = null;
        if (card && card.data.length > 0) {
          cardPath = join(dir, 'card.png');
          await writeFile(cardPath, card.data);
        }
        try {
          await run(
            alertVideoFfmpegArgs({
              cardPath,
              wavPath,
              outPath,
              videoCodec: 'libx264',
            }),
          );
        } catch (err) {
          // ------------------
          // H.264 が使えない環境では MPEG-4 で再試行する。
          // ------------------
          // ffmpeg 自体が無い場合は再試行も失敗し、外側で諦める
          log(
            `警報音つき動画の H.264 生成に失敗しました。MPEG-4 で再試行します: ${describeError(err)}`,
          );
          await run(
            alertVideoFfmpegArgs({
              cardPath,
              wavPath,
              outPath,
              videoCodec: 'mpeg4',
            }),
          );
        }
        const data = await readFile(outPath);
        if (data.length === 0 || data.length > MAX_VIDEO_BYTES) {
          log(
            `警報音つき動画のサイズが想定外のため添付しません（${data.length} bytes）`,
          );
          return null;
        }
        return {name: 'alert.mp4', data};
      } catch (err) {
        // ------------------
        // 生成失敗は通常投稿へのフォールバック。
        // ------------------
        // ENOENT（ffmpeg 不在）は以降の試行も止める
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          unavailable = true;
          log(
            'ffmpeg が見つからないため警報音つき動画を無効化しました（通常投稿のみ）',
          );
        } else {
          log(
            `警報音つき動画の生成に失敗しました（通常投稿のみ）: ${describeError(err)}`,
          );
        }
        return null;
      } finally {
        if (dir !== null) {
          await rm(dir, {recursive: true, force: true}).catch(() => {});
        }
      }
    },
  };
}
