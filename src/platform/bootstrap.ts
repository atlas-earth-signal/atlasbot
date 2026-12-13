// ==========================================
// 🚀 起動時の共通初期化
// ==========================================
// 📌 3エントリポイント（index / index-global / index-dedicated）が
// 共通で行う初期化: ログレベル・素材配置の反映と、素材の有無・
// 配信ゲート状態の起動時ログ。
import type {Config} from '../config/config.js';
import {describeAssets, setAssetsDir} from './assets.js';
import {createLogger, setLogLevel} from './log.js';

export function bootstrap(config: Config): void {
  setLogLevel(config.logLevel);
  setAssetsDir(config.assetsDir);
  const log = createLogger('main');
  log(
    `profile=${config.profile} delivery=${config.deliveryEnabled ? 'enabled' : 'dry-run'}`,
  );
  log(describeAssets());
}
