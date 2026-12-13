# atlasbot 設計書

## 1. 位置づけ

ATLAS から受け取った防災情報を Discord に届ける Bot。取り込み・
正規化・重複排除は ATLAS に集約されており、本 Bot は ATLAS の
クライアントとして、購読管理・通知整形・地図描画・送信だけを担う。
情報源は ATLAS のみで、P2P / Wolfx 等のフィードへ直接は接続しない。

表示名は日本語プロファイルが ATLAS、英語プロファイルが
ATLAS Global。専用ギルド固定の dedicated プロファイルも同一
コードベースで、3インスタンスの差分は env とエントリポイント
だけで表す。

## 2. アーキテクチャ

層分離し、依存方向は `scripts/check-boundaries.mjs` が強制する。

- `src/config/` — 環境変数の読み込みと検証（プロファイル
  ja/global/dedicated、配信 opt-in / dry-run、未知キー検出）
- `src/platform/` — ログ（LOG_LEVEL）、素材配置の解決、
  起動初期化、終了処理。discord.js に依存しない
- `src/domain/` — 純粋ロジック: イベント型（ATLAS 契約）、
  状態トラッカー、購読ストア、ATLAS クライアント
  （`domain/atlas/`）、表示ラベル・色（`domain/presentation/`）、
  global プロファイルの判定系（`domain/global/`）
- `src/render/` — canvas 描画: フォント登録とレポート形式
  マップ（`render/maps/`、共通エンジンは `render/maps/core/`）。
  discord.js に依存しない
- `src/discord/` — Discord アダプタ: コマンド、Embed、
  通知調停、定期投稿、プレゼンス、配信ゲート。
  discord.js を import する唯一の層
- `src/index.ts` / `src/index-global.ts` / `src/index-dedicated.ts`
  — 3インスタンスの薄いエントリポイント（合成ルート）。
  インスタンス差分は env（ATLASBOT_PROFILE 等）だけで表す

## 3. 通知仕様

- **取り込み**: ATLAS のみ。SSE `/v1/stream`＋再接続時の REST
  回収（`since=`、updatedAt 昇順、replay=false として通知対象）。
  再接続は指数バックオフ 1秒→60秒。SSE の `ready` 前は
  replay=true として通知せず、既見取り込みと状態構築だけに使う。
  heartbeat（コメント行）は無視し、フレームは空行区切り・
  `\r\n` 許容・data 行連結。key/kind を欠くイベントと JSON
  解析失敗は読み飛ばす。認証は全リクエストに
  `Authorization: Bearer`。
- **重複排除**: (安定ID, updatedAt)。イベントの同一性はハブが
  採番する安定ID（`id`）を優先し、ID を持たないイベントだけ
  `key` へフォールバックする。updatedAt が進んだ続報だけ
  再通知する。保持上限 5,000 件（挿入順に間引き）。例外として、
  タイルを県単位へ集約したイベント（土砂 `sediment-tile:` /
  洪水 `flood-tile:` / 雷活動度 `lightning:`）は集約 `key` で
  同一視する: 集約 DTO の `id` は最新更新メンバーのものへ
  付け替わり、updatedAt もスナップショットごとに進むため、
  節目判定（レベル上昇・対象変化・解除）を通らない更新は
  状態トラッカー側で抑える。
- **対象種別**: Bot が通知するのは全28種別。ATLAS ハブが提供する
  種別は全34種別で、残りの6種別（forecast / userquake /
  air-quality / wave / global-alert / tide-info）はハブ専用で
  Bot は描画しないため、購読トグルも持たない。種別が Bot の
  描画対象になったら、そのカテゴリのグループへサブコマンドを
  足す。
- **通知文面**: 全28種別の Embed のタイトル・色・フィールド・
  出典フッター（「｜ATLAS 編集電文」形式）、震度表記
  （5-/5+/6-/6+）、EEW 行動ガイドの3段階、警報系の「発表・
  切替のみ通知、個別解除は通知せず、全解除を1件だけ」、河川の
  遷移通知（氾濫注意以上への悪化のみ。低下・回復は通知せず、
  観測所ごとの3時間クールダウンと水系単位の集約つき。欠測は
  回復として扱わない）、ダムの放流開始のみ（停止は通知しない）。
- **地震の古さガード**: 発生から60分以上経った地震は初回検知で
  通知せず記録だけし、更新は「取り込み済みの最大震度」
  （最大値で保持する比較基準）を上回った場合だけ通知する。
  ちょうど60分は古い側。震度不明（-1）は最小値として記録し、
  実震度が判明した更新は通知する。発生時刻が解釈できない
  イベントにはガードを掛けない。国外地震は originTime、
  国内地震は time を使う。比較基準はメモリ保持で、再起動時は
  SSE 再生分から再構築する。
- **レポート形式マップ**: 1280×720、左に詳細図・右に黒パネル・
  パネル下に全国概観図。遠方地域（南西諸島・小笠原）は本土と
  混在する場合のみ左下へ差し込み図を分離する。下地は境界
  データから自前描画する簡易行政地図で、外部タイルは実行時に
  取得しない。クレジット表記（「地図: 国土地理院 / …｜ATLAS
  編集電文」）を含む体裁・パネル項目の並びを種別間で揃える。
  座標は改変せず、マーカーの近接分離は描画位置の調整に限る。
  EEW の細分区域の代表座標の導出規則（キーワード＋方角、
  中央値による部分集合、23区の特例、最後の方角を採用、
  部分集合3件未満は導出しない）と、津波予報区の名称正規化
  （「沿岸」の付け外し）を含む。
- **コマンド**: /subscribe /unsubscribe /status /help /quake
  /forecast /monitor /stats /test の9コマンド（global は
  /subscribe /unsubscribe /subscriptions /latest /status /test
  /help の7コマンド）。
- **日刊サマリー**: 毎日 07:00 JST に前日分を集計して地震購読
  チャンネルへ投稿する。投稿済み日付は `summary-state.json` に
  永続化し、再起動で再送しない。
- **プレゼンス**: 「ATLAS | {ping}ms | 接続中 / 再接続中」
  （Watching）。ATLAS 接続状態の表示であり、起動直後と60秒
  ごとに更新する。global は「ATLAS Global | {ping}ms |
  Connected / Reconnecting」。
- **/test のサンプル**: 架空日時 2099/01/01、実在の観測点名・
  細分区域・津波予報区を使い、実パイプライン（Embed 変換・
  地図生成・送信）を通す。テスト表記（本文冒頭の注意文＋
  フッター末尾「｜テスト用サンプル」）は冪等に付ける。

## 4. ATLAS 接続

- SSE は `event: ready` を境に再生/実イベントを区別する。
  切断時は指数バックオフで再接続し、再接続時（初回を除く）は
  まず REST で `since=<最終 updatedAt>` の回収を行う。
- REST のエラーは例外とし、呼び出し側で文言化する
  （`ATLAS <path> が <status> を返しました`）。
- 起動時はベースライン（既知イベントの登録）を確立してから
  ライブ配信を始め、起動前の既知情報を新規通知しない。

## 5. 購読モデル

- 購読はチャンネル単位。変更には「チャンネルの管理」権限が
  必要（/subscribe /unsubscribe /test）。
- フィルタは2段: 種別 ON/OFF → （地震のみ）最小震度。
  最大震度不明の地震もフィルタを通過する。
- /subscribe は種別ごとのサブコマンドで切り替える。カテゴリ別
  のサブコマンドグループ（earthquake / tsunami / weather /
  water / infrastructure）に、Bot が通知する全28種別を1つずつ
  サブコマンドとして置き、各サブコマンドは対象種別だけを
  部分更新する。状態表示はグループ外の `/subscribe list`。
- 種別ごとの購読既定値: 未設定の種別の解決値は
  `src/domain/store.ts` の `KIND_DEFAULTS` が正で、種別ごとに
  既定 ON / OFF を宣言する。雷活動度・危険度分布・災害被害報・
  海上警報・海上予報・見通し情報・潮位観測情報・交通量異常は
  既定 OFF（明示的に有効化したチャンネルだけに届く）。既定 OFF
  の種別も /subscribe のサブコマンドと状態表示（OFF の列挙）に
  現れるため、「利用可能だが既定で無効」と分かる。状態表示で
  全種別が有効と解決される場合にだけ「全種別: ON」と出す
  （既定 OFF の種別を有効と誤認させない）。**ハブ専用種別を
  Bot の通知対象へ追加するときは、KIND_DEFAULTS への既定宣言を
  必須とし、配信量の多い種別は既定 OFF で始める**（宣言が無い
  種別は型エラーになる）。
- 設定コマンド（/subscribe /unsubscribe）の説明文・選択肢名・
  応答文は日本語とし、応答はすべて ephemeral（実行した人だけが
  見える）とする。英語のまま残すのは識別子（コマンド名・
  グループ名・サブコマンド名・オプション名）だけで、グループの
  表示名（ラベル）も日本語にする。対象は設定コマンドだけで、
  他のコマンドと通知も日本語。/test はチャンネルへの投稿自体が
  目的なので ephemeral 化の対象外、/status は読み取り専用
  コマンドとして対象外とする。
- quake サブコマンドの `min_scale` と `enabled` の優先順位:
  `enabled` の明示値が正。`enabled` 省略時は ON として解決する
  ため、`min_scale` だけを指定すると地震情報は ON になる
  （min_scale の指定は有効化を含意する）。OFF のまま震度だけ
  変えたい場合は `enabled=false` を明示し、その場合も
  `min_scale` は更新される。
- 保存形式は `data/subscriptions.json` に
  `{"subscriptions":[...]}` を 2 スペースインデント＋末尾改行で、
  一時ファイル経由の rename で原子的に書き換える。保存先
  ディレクトリは自動作成する。ファイルが壊れていたら退避
  ファイルへ移してから空で起動し、必ずログに残す。レコードは
  必須項目と型を検証し、候補値のある項目は候補と照合する。
  不正なレコードは読み飛ばす。専用インスタンスモードの
  購読絞り込みはメモリ上のみで、保存ファイルは書き換えない。

## 6. マスターデータ

- ハブが配信するマスターデータセット（stations /
  station-prefs / tsunami-stations / tsunami-zones / coastline /
  eew-polygons / volcanoes / rivers / amedas / marine-areas
  など）を ATLAS から取得する。Bot 側にデータセットは同梱
  しない。
- 起動時に stations と station-prefs を読み込んで索引化し、
  他は遅延取得＋キャッシュ（失敗はキャッシュせず再試行）。
- 地図素材（フォント・下地データ等）は容量のため別途配置とし、
  取得手順と欠落時のフォールバックは
  [docs/assets.md](docs/assets.md) に定める。

## 7. 開発手順

すべての変更は Issue → ブランチ（`<type>/<issue番号>-<slug>`）→
PR（`Closes #<番号>`）→ CI green → Rebase and merge で main に
取り込む。詳細は CONTRIBUTING.md。コミットメッセージは
Conventional Commits ＋英語。リリースは main 上でバージョンを
上げ、タグ `vX.Y.Z` とノートのみの GitHub Release を作る。

## 8. 運用・規約

### ランタイム

- TypeScript（ESM）+ discord.js v14 系 + Node.js 22 以上で動く。
- tsconfig は `strict: true`、モジュール解決は NodeNext とする。
- `package.json` のスクリプトは `build`（tsc）、`test`
  （ビルド + `node --test`）、`start`（`--env-file=.env` で
  起動）、`deploy`（コマンド登録）を備える。

### 設定

- 必須の環境変数は `DISCORD_TOKEN` と `ATLAS_TOKEN` とする。
- `ATLAS_BASE_URL` は任意とし、既定は `http://localhost:8730`、
  末尾スラッシュは取り除く。
- 購読ファイルの保存先は `SUBSCRIPTIONS_FILE` で変更でき、既定は
  `data/subscriptions.json` とする。
- コードが読む環境変数はすべて `.env.example` と README の
  設定表に載せる。未知の `ATLASBOT_*` キー・不正な ID/URL/
  `LOG_LEVEL` は起動時エラーとする（typo 検出）。
- トークンはログ、リポジトリ、テストデータのどこにも出さない。
  ATLAS へは `Authorization: Bearer` で送る。
- 通知配信は既定で dry-run とし、`ATLASBOT_DELIVERY_ENABLED=1`
  の明示 opt-in で有効化する。`ATLASBOT_DRY_RUN=1` は opt-in
  より優先して送信をログ出力だけに倒す。コマンドへの返信
  （利用者操作への応答）は配信ではないため対象外。

### コマンド

- コマンドは起動時に自動登録し、失敗しても Bot は落とさない。
  単体登録スクリプトも備える。
- 購読変更とテスト投稿のコマンドは、定義側の
  `ManageChannels` 指定と実行時の再確認の両方で守る。
- 管理操作・権限エラー・ヘルプへの応答は ephemeral とし、
  情報照会への応答は公開を既定とする。
- `/status` には ATLAS 接続状態、稼働時間、このチャンネルの
  購読状態を含める（稼働時間は /monitor と同じ `uptimeLabel`）。
- `/help` は Embed で出す。
- `/test` の投稿は、通常通知と見分けられる表示（テスト明示）に
  する。
- コマンド例外時はログに残し、未応答なら ephemeral でエラー文を
  返す。

### ログ

- ログは `[<ISO時刻>] [<コンポーネント>] <本文>` の形式で出す。
  本文の言語は日本語（global プロファイルは英語）。
- 起動時は「購読読み込み → ログイン → コマンド登録 →
  ベースライン/マスター → ATLAS 接続」の順に、状態が分かる行を
  出す。
- トークンや秘密情報をログに出さない。

### Embed

- フッターには実際の情報源を特定できる出典と、ATLAS 経由で
  あることを書く。
- 色は主指標の深刻度で段階を決める。
- イベント Embed の `setTimestamp` には発生時刻を設定し、本文
  にも絶対時刻を併記する。
- 視覚補助（地図など）を付けられない場合はリンクまたは
  テキストのみへ縮退し、通知自体は止めない。

### エラー処理と運用

- 復旧は ATLAS 再接続ループ、discord.js の再接続、pm2 の
  autorestart の 3 層に限定し、自前のウォッチドッグは作らない。
- SIGINT / SIGTERM では取り込み停止と Discord 切断を行う
  graceful shutdown をする。
- 送信失敗は購読ごとに捕捉し、他の購読への配信を止めない。
- 起動時の一部機能（マスター取得、seed、コマンド登録）の
  失敗では Bot 全体を落とさない。
- 起動形態はリポジトリ内の `ecosystem.config.cjs` で宣言する
  （名前、スクリプト、env ファイル、autorestart、メモリ上限）。
  systemd 雛形は `deploy/atlasbot.service`。
- メモリ上限は 1024M とする。地図描画は通知集中時に 512M を
  大きく超えるため。
- ビルドスクリプト（`build.sh` / `build.bat`）は、失敗で
  止まり、依存導入、テスト、ビルド、成果物表示を行う。

### リポジトリ / 文書

- README は英語版を主、日本語版を従とし、両版の冒頭にメタ表
  （バージョン / 実装）を置く。
- CHANGELOG は `未リリース` 節を常設し、版見出しと分類の型を
  固定する。
- LICENSE は MIT とする。`SECURITY.md` と
  `CODE_OF_CONDUCT.md` を置く。
- Issue テンプレートには `config.yml` を置き、種別ラベルを
  自動付与する。
- CI は `push(main)` / `pull_request` / `workflow_dispatch` で、
  `npm ci` → 型チェック・境界チェック・公開チェック → ビルド →
  テストを実行する。
- リリースは `main` で版を上げ、`vX.Y.Z` タグ、ノートのみの
  GitHub Release とする。
- 開発手順は Issue → ブランチ → PR → CI → Rebase and merge と
  する。コミットは Conventional Commits（英語）。

### テスト

- テストは Node 標準の `node:test` で書き、ファイル名は対象
  モジュールに対応させる。
- ガード、重複排除、購読フィルタ、ストアの破損復旧は、境界値を
  含めてテストで固定する。
- 地図素材に依存するテストは、素材欠落時に理由付きで skip する。

### コメント

- すべてのソースファイルはバナーと、絵文字 + モジュール名の
  見出しで始める。コメント見出し・区切りは
  `------- ○○ -----------` / `=========== ○○ ======` の1行
  形式、または上下を区切り線で挟む複数行ブロック形式とする。
- 節見出しと項目コメントには、対象に合った絵文字マーカーを
  付ける。
- コメントの言語は日本語とする。
