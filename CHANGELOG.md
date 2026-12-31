# 変更履歴

## [Unreleased]

- ドキュメントを日本語正本へ統一した: `CONTRIBUTING.md`・`SECURITY.md`・`CODE_OF_CONDUCT.md` は日本語版を正本ファイル名、英語版を `.en.md` とし、言語切替・参照リンクを更新した（旧 `.ja.md` は廃止）。英語のみだった `CODE_OF_CONDUCT.md` は日本語訳を新規作成した

### 追加
- 📌 READMEを日本語正本に統一した（日本語を `README.md`、英語を `README.en.md` とし、相互リンクと参照を更新）。

- CHANGELOGの未リリース節の表記を `[Unreleased]` に統一し、バージョン管理の手順をCONTRIBUTINGに明記した。
- Dependabotをminor/patchグループ化＋同時PR上限5に統一した（majorは個別PR）。

- ロールメンション（`/subscribe mention`、既定 OFF）: 緊急地震速報（警報）・最大震度5弱以上・津波警報／大津波警報の新規投稿でのみ、指定ロールへメンションする。条件は個別に切り替え可能で、`allowedMentions` はそのロールだけに限定し、編集の追従では再メンションしない。@everyone は指定不可
- 警報音つき動画（`ATLASBOT_ALERT_VIDEO_ENABLED=1` の opt-in、既定 OFF）: 重大情報の本体通知の後に、自前合成の警報音（正弦波）とカード画像から生成した短い mp4 を追随投稿する。生成には ffmpeg が必要で、失敗時は通常投稿だけにフォールバックする。チャンネル単位の可否は `/subscribe alert-video`
- 地震 Embed に最大震度を観測した地点の一覧（多い場合は上位を要約）を追加
- 停電 Embed に市区町村別の状況バッジ（新たに／増加／継続／復旧）を追加。前回投稿との比較で判定する
- 気象警報・注意報は都道府県単位で集約し、同一都道府県の更新は既存メッセージを編集して反映する（解除も編集で反映し、新規投稿を抑制）

### 修正

- 全コード見直しで、ATLASカード画像の取得（応答サイズ上限・途中で切れたPNG・リダイレクト追随の抑止）、REST/SSE接続（タイムアウト・応答上限・再接続バックオフの復帰・1件の処理失敗での切断防止）、重複排除（古い版での巻き戻し防止・停電集約の再送抑止）、EEW最終報後の表示逆行、dry-runでの編集追従と日刊投稿済み記録、終了時の重複排除保存、EmbedのDiscord上限・出典リンク・メンション抑止などを修正した
- 危険度分布・雷ナウキャストのタイル集約イベント（土砂 `sediment-tile:` / 洪水 `flood-tile:` / 雷活動度 `lightning:`）で、集約 key を同一性として扱うようにした。スナップショット更新で id が付け替わり updatedAt が進んでも、レベル・対象が変わらない更新は再投稿しない。土砂タイルはレベル上昇・対象変化・全解除、洪水タイルは深刻度の上昇・解除、雷活動度は活動度3以上への上昇・全解除を従来どおり通知する

### 変更

- google/gts（ESLint + Prettier）を導入し、全体を整形。`npm run lint` / `npm run fix` を追加し、`npm run check` と CI に lint 工程を含めた。推移的依存 `tmp` は overrides で `^0.2.7` に固定
- CI を actions/checkout v7・actions/setup-node v6・Node.js 22 に統一し、コメントを日本語化
- 地図素材（フォント・下地データ・世界概況図）を同梱しない理由（容量・生成パイプライン不在）と代替の取得手順を docs/assets.md と README に明記

## [1.0.0]

### 追加

- 初版。ATLAS ハブの正規化イベントストリーム（SSE `/v1/stream`＋REST 回収）を購読し、防災情報を Discord チャンネルへ通知する Bot
- 全28種別（地震情報・緊急地震速報・津波情報・気象警報・注意報・台風情報・指定河川洪水予報・土砂災害警戒情報・竜巻注意情報・記録的短時間大雨情報・顕著な大雨に関する情報・火山情報・河川情報・ダム諸量・熱中症警戒アラート・避難情報・地震関連の臨時・解説情報・気象情報・停電情報・通信障害情報・道路規制情報・雷活動度・危険度分布・災害被害報・海上警報・海上予報・見通し情報・潮位観測情報・交通量異常）の Embed 通知。種別ごとに購読の既定値（既定 ON / OFF）を宣言し、チャンネル単位で切り替え可能。地震は最小震度フィルタつき
- 全21種別のレポート形式マップ画像（1280×720、@napi-rs/canvas による自前描画）。対象地域・座標を特定できる場合に添付し、生成失敗時はテキストのみへ縮退
- 3インスタンス構成（ja / global / dedicated）を同一コードベースの env 差分として提供。global は国外地震専用の英語プロファイル（ATLAS Global）、dedicated は単一ギルド専用モード
- コマンド: /subscribe /unsubscribe /status /help /quake /forecast /monitor /stats /test（global は /subscribe /unsubscribe /subscriptions /latest /status /test /help）
- 地震の古さガード（発生から60分以上経った地震の初回検知は通知せず記録のみ）、警報系の全解除1件通知、河川・ダムの遷移通知とクールダウン、日刊地震サマリー（07:00 JST）
- 通知配信は既定で dry-run。`ATLASBOT_DELIVERY_ENABLED=1` の明示 opt-in で有効化し、`ATLASBOT_DRY_RUN=1` で強制抑制
- 設定検証: 未知の `ATLASBOT_*` キー・不正な ID/URL/`LOG_LEVEL` は起動時エラー
- 地図素材（フォント・下地データ等）の配置解決と、欠落時のフォールバック描画。取得手順は [docs/assets.md](docs/assets.md)
- pm2 定義（`ecosystem.config.cjs`）と systemd 雛形（`deploy/atlasbot.service`）
