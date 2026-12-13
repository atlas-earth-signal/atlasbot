// ==========================================
// 📌 pm2 用のプロセス定義（3インスタンス）
// ==========================================
// 📌 起動は `pm2 start ecosystem.config.cjs`（全インスタンス）
// または `pm2 start ecosystem.config.cjs --only atlasbot` の
// ように個別指定する。使うインスタンス分だけ env ファイル
// （.env / .env.global / .env.dedicated）を用意すること。
// メモリ上限 1024M の根拠は DESIGN.md: 512M ではダム通知の
// 集中＋地図描画で上限へ達し再起動ループになるため。
const app = (name, script, envFile) => ({
  name,
  script,
  cwd: __dirname,
  node_args: `--env-file=${envFile}`,
  autorestart: true,
  max_memory_restart: "1024M",
});

module.exports = {
  apps: [
    app("atlasbot", "dist/src/index.js", ".env"),
    app("atlas-global", "dist/src/index-global.js", ".env.global"),
    app("atlas-dedicated", "dist/src/index-dedicated.js", ".env.dedicated"),
  ],
};
