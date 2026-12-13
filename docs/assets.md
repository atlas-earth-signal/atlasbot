# 地図素材（assets/）の取得と配置

レポート地図（1280×720 の速報画像）の描画素材は、容量の都合で
「リポジトリ同梱」と「別途配置」に分かれている。素材が無い
環境でも Bot は起動し、地図はフォールバック描画（海色の下地＋
重畳・マーカー・パネル、フォントは sans-serif）になる。
起動時ログに `assets: fonts=... osmstyle=... world=... trenches=...`
と有無が出る。配置先は既定でリポジトリ直下の `assets/`、
`ATLASBOT_ASSETS_DIR` で上書きできる。

## 一覧

| 配置先 | 内容 | 同梱 | 無い場合 |
|---|---|---|---|
| `assets/trenches.json` | 海溝・沈み込み帯ポリライン（PB2002 由来、約24KB） | ✅ 同梱 | 海溝線を描かない |
| `assets/fonts/` | BIZ UDPGothic（主）・Noto Sans JP・Noto Sans TC の TTF（各 Regular/Bold）と OFL ライセンス文 | ❌ 別途配置 | sans-serif フォールバック（日本語が豆腐になる環境あり） |
| `assets/osmstyle/` | 簡易行政地図の下地データ一式（Natural Earth 10m 陸地・湖沼・行政界・地名・海域名、国別高精度行政界、標高グリッド `elev*`、水深グリッド `bathy*`、`index.json` が索引） | ❌ 別途配置 | 下地は海色のみ（陸地・境界・地名・陰影なし） |
| `assets/world/countries-50m.json` | 世界概況図の国別ポリゴン（Natural Earth / world-atlas countries-50m） | ❌ 別途配置 | 世界概況図・地域概況図の陸地ドットが出ない |

出典とライセンスの正式な帰属表示は [CREDITS.md](../CREDITS.md) が正。

## 同梱しない理由（確認結果）

ライセンス上は再配布可能な素材が大半だが、容量と生成手段の
都合でリポジトリには同梱せず、別途配置を正規手順とする。

| 素材 | ライセンス | 同梱しない理由 |
|---|---|---|
| `assets/fonts/` | SIL Open Font License 1.1（再配布可、ライセンス文の同梱が条件） | TTF 6ファイルで合計数十MB級になり、リポジトリ履歴を恒常的に圧迫する。公式配布から取得できるため別途配置とする |
| `assets/world/countries-50m.json` | Natural Earth（パブリックドメイン） | 元データは公開されているが、Bot形式への変換成果物は本リポジトリに生成スクリプトが無く、変換結果の検証なしに同梱できない |
| `assets/osmstyle/` | Natural Earth（PD）・国土数値情報・geoBoundaries（CC BY 4.0）・台湾内政部国土測繪中心・標高/水深グリッド等の複合 | 複数出典を専用形式へ変換・分割した一式で、生成パイプラインが本リポジトリに含まれていない。再生成・検証ができない成果物を同梱しない |
| `assets/trenches.json` | ODC-By 1.0（帰属は CREDITS.md） | 約24KBと小さく、生成スクリプト（`scripts/build-trenches.mjs`）もあるため同梱する |

代替として、取得元と配置先を下記の取得手順に明記し、素材が
無い環境でもフォールバック描画で起動・通知が止まらない設計に
している。素材依存テストの skip もこの方針によるもので、
skip 理由には本ドキュメントへの参照が付く。

## 取得手順

### フォント（assets/fonts/）

いずれも SIL Open Font License 1.1。ライセンス文も一緒に置く。

- BIZ UDPGothic: 公式配布 <https://github.com/googlefonts/morisawa-biz-ud-gothic>
  （v1.051、`fonts/ttf/`）から `BIZUDPGothic-Regular.ttf` /
  `BIZUDPGothic-Bold.ttf` を配置し、ライセンス文を
  `OFL-BIZ-UDPGothic.txt` として置く。
- Noto Sans JP / Noto Sans TC: Google Fonts から
  `NotoSansJP-Regular.ttf` / `NotoSansJP-Bold.ttf` /
  `NotoSansTC-Regular.ttf` / `NotoSansTC-Bold.ttf` を配置し、
  ライセンス文を `OFL.txt` として置く。

どれか1つでもあれば登録され、無いフォントはフォールバック
チェーンから外れるだけ（`src/render/fonts.ts`）。

### 世界概況図（assets/world/）

Natural Earth（パブリックドメイン）の world-atlas
countries-50m を、Bot の形式
`{ source, countries: [{ id, name, polys }] }`（polys は
`[lon, lat]` リング列）へ変換して
`assets/world/countries-50m.json` に置く。

### 簡易行政地図（assets/osmstyle/）

下地データは複数出典（Natural Earth 10m、国土数値情報 N03、
台湾・内政部国土測繪中心、geoBoundaries、標高・水深グリッド）
を Bot 専用形式へ変換・分割したもので、生成パイプラインは
本リポジトリに含まれていない（水深グリッドと海溝線の生成
スクリプトだけ `scripts/build-bathymetry.mjs` /
`scripts/build-trenches.mjs` がある）。`assets/osmstyle/` 一式を
そのまま配置するのが正規の手順。`index.json` がデータセット名→分割ファイル列の
索引で、ローダー（`src/render/maps/street-map.ts`）は欠落時に
空データへ倒れる。

## テストとの関係

素材依存のテスト（ゴールデン画像17件＋下地・世界図・海底地形
など計43件）は、素材が無い環境では理由付きで skip され、
揃った環境では全件実行される（`tests/helpers/assets.ts`）。
ゴールデンの再生成は素材が揃った環境で `UPDATE_GOLDENS=1` を
付けたときだけ行う。
