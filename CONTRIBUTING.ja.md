# ATLAS へのコントリビューション

[English](CONTRIBUTING.md) | [日本語](CONTRIBUTING.ja.md)

関心を持っていただきありがとうございます。このプロジェクトは統一された
開発ワークフローに従います。プルリクエストを開く前に読んでください。

## 開発ワークフロー

1. **まず Issue を開く。** すべての変更は Issue から始めます
   （Issue テンプレートを使ってください）。目的、予定する作業、
   完了の定義を書いてください。
2. **`main` からブランチを作る。** 名前は
   `<type>/<issue-number>-<slug>`、例: `feat/12-test-command`、
   `fix/9-summary-resend`、`docs/3-readme`。
3. **実装してテストする。** ローカルで `npm run check`（型チェック、
   import 境界、公開準備スキャン、全テスト）を実行し、通してください。
   地図素材に依存するテストは、素材が無い場合は理由付きでスキップ
   されます（docs/assets.md 参照）。
4. **プルリクエストを開く。** PR テンプレートを埋め、
   `Closes #<number>` で Issue と紐付けてください。
5. **「Rebase and merge」でマージ**して `main` の履歴を直線に保ち、
   ブランチを削除してください。

## コミットメッセージ

コミットメッセージは**英語の件名の Conventional Commits** です。

```
feat: add master data counts display and the /test command
fix: persist the daily summary posted date to stop re-sending after restarts
docs: update documentation for v1.0.0
```

使う type: `feat`、`fix`、`docs`、`test`、`chore`、`refactor`。

## コードコメント

コメントは ATLAS ハブのリポジトリの規約に従います。各モジュール冒頭の
絵文字タイトル付きバナー見出しと、実質的なコメントへの内容に合った
絵文字マーカー（📌 要点、📍 場所、🕐 時刻、🔢 件数、⚠️ 注意、
🔄 再接続・更新、📡 ストリーミング、🌊 津波・水、🏞️ 河川、
🌡️ 暑さ、🌀 台風、🌋 火山）です。記録された決定は DESIGN.md を
参照してください。

## リリース

リリースは `main` から切ります。バージョンを上げ、`vX.Y.Z` タグを付け、
ノートのみの GitHub Release を公開します（バイナリは添付しません）。

## バージョン管理

- バージョン番号はセマンティック バージョニングに従います。正本は
  `package.json` で、変更時はREADMEとテストもそろえます。
- 変更は `CHANGELOG.md` の `## [Unreleased]`（Keep a Changelog形式）に
  記録し、リリース時に `## [X.Y.Z] - YYYY-MM-DD` へ改名します。
- タグはGPG署名付き `vX.Y.Z` のみです。リリース文はMisskey形式
  （領域見出し＋1行の `Enhance:` / `Fix:` 項目）で書きます。

## 注意

- 秘密情報をコミットしないでください。設定は `.env` に書きます
  （`.env.example` 参照）。`.env` は git-ignore されています。
- Bot には稼働中の ATLAS ハブが必要です。セットアップは README を
  参照してください。
