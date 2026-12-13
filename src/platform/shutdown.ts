// ==========================================
// 🛑 終了処理と未捕捉エラーの統一ハンドリング
// ==========================================
import { createErrorLogger, describeError } from "./log.js";

// 🛑 SIGINT/SIGTERM で1回だけ終了処理を回し、未捕捉の
// Promise 拒否はログに残して落とさない（配信を止めない）。
// 未捕捉例外は状態が壊れている可能性があるためログ後に終了する
export function installProcessHandlers(shutdown: () => void): void {
  const errorLog = createErrorLogger("main");
  let shuttingDown = false;
  const onSignal = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    shutdown();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("unhandledRejection", (reason) => {
    errorLog(`未処理の Promise 拒否: ${describeError(reason)}`);
  });
  process.on("uncaughtException", (err) => {
    errorLog(`未捕捉の例外: ${err.stack ?? describeError(err)}`);
    process.exit(1);
  });
}
