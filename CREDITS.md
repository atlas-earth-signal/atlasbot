# CREDITS — 地図データの出典と帰属

本リポジトリが同梱し、自前描画地図（世界概況図・地域概況図・
シンプル行政地図）に使うデータの正式な帰属表示をここに集約する。
地図上のフッターには、ライセンスで掲示が必須の出典だけを短い
名前で表示する方針（`docs/COMMON-SPEC.md` §7）のため、正式な
出典・利用条件は本ファイルが正である。

## 国土数値情報（国土交通省）

- データ: 国土数値情報 行政区域データ（N03、2026 年版）の
  全市区町村ポリゴン（1,905 市区町村）
- 提供: 国土交通省 国土数値情報ダウンロードサービス
  （https://nlftp.mlit.go.jp/ksj/）
- 利用条件: 国土数値情報の利用約款に基づき、出典を明示すれば
  利用・加工・再配布が可能（CC BY 4.0 と互換の条件）。
- 帰属表示: 「国土数値情報（行政区域データ）（国土交通省）を
  加工して作成」
- 備考: 地震・緊急地震速報の地図では、細分区域の塗りの「形状」も
  本データの市区町村ポリゴンを束ねて描く（2026-12-09 追加）。
  区域の定義（どの区域が存在し、どの市区町村で構成されるか）は
  次項の NII Geoshape の細分区域ポリゴンが担い、本データは
  その形状を高精度化するための出典である

## geoBoundaries

- データ: geoBoundaries（gbOpen）の ADM2（無い国は ADM1）、
  200 か国分
- 提供: geoBoundaries（https://www.geoboundaries.org/）
- 利用条件: Creative Commons Attribution 4.0 International
  （CC BY 4.0）
- 帰属表示: "geoBoundaries"

## 内政部国土測繪中心（台湾）

- データ: 郷鎮市區界線（368 件、TWD97）
- 提供: 内政部国土測繪中心。政府資料開放平臺（data.gov.tw）
  データセット 7441（https://data.gov.tw/dataset/7441）
- 利用条件: 政府資料開放授權條款 第 1 版（Open Government Data
  License version 1.0、CC BY 4.0 と互換）
- 帰属表示: 「内政部国土測繪中心」

## NII Geoshape（気象庁防災情報発表区域データセット）

- データ: 『気象庁防災情報発表区域データセット』Geoshape
  リポジトリの細分区域ポリゴン（188 件）。気象庁の「GIS
  データ」を加工した概略形状。ATLAS のマスターデータ
  `eew-polygons` として取得し、警報系の地図の区域塗りに使う
  （Bot には同梱しない）。地震・緊急地震速報では区域の定義と
  構成市区町村の割り当て基準として使い、描く形状は前項の
  国土数値情報（N03）市区町村ポリゴンに差し替えた
  （2026-12-09。概略形状では海岸線の一般化が粗く小島が
  欠落したため）
- 提供: 国立情報学研究所（NII）Geoshape リポジトリ
- 利用条件: Creative Commons Attribution 4.0 International
  （CC BY 4.0）
- 帰属表示: 「NII Geoshape」

## 気象庁「予報区等GISデータ」

- データ: 気象庁「予報区等GISデータ」の一次細分区域等を
  簡略化したポリゴン。ATLAS のマスターデータ `primary-areas`
  として取得し、警報系の地図で一次細分区域を塗る最終段に
  使う（Bot には同梱しない）
- 提供: 気象庁
- 利用条件: 公共データ利用規約（第1.0版）
- 帰属表示: 「気象庁「予報区等GISデータ」を加工して作成」

## Natural Earth

- データ:
  - world-atlas countries-50m（国別ポリゴン）— 世界概況図・
    地域概況図の描画データ（`assets/world/`）
  - Natural Earth 10m ベクタ（陸地・湖沼・行政界 admin_1 /
    admin_2・地名・海域名 / 地域名ラベル）— シンプル行政地図の
    土台（`assets/osmstyle/`）
- 提供: Natural Earth（https://www.naturalearthdata.com/）
- 利用条件: パブリックドメイン（帰属表示はライセンス上不要。
  本ファイルに記録として記載する）

## 標高データ（陰影起伏用）

- データ: 世界標高グリッド（0.05°、緯度 84〜−60、int16）を
  シンプル行政地図の陰影起伏に使用（`assets/osmstyle/elev.json`
  と `elev-*.bin.gz`）
- 出典: AWS Terrain Tiles（terrarium 形式）を再サンプリング
  したもの。terrarium の基データは SRTM（NASA / USGS）、
  GMTED2010（USGS）等の公開標高データの合成である
  （`assets/osmstyle/README.md` の記載による）
- 利用条件: AWS Terrain Tiles は Amazon Web Services の
  Registry of Open Data で公開され、各基データの公開条件に
  従う。地図上への帰属掲示は行わない（COMMON-SPEC §7 の
  クレジット方式）。

## 海底地形データ（海底陰影用）

- データ: 世界水深グリッド（0.05°、緯度 84〜−60、int16。
  海のセルのみ負値）を津波・地震レポート図の海底陰影
  （深さの段階色＋陰影起伏）に使用（`assets/osmstyle/bathy.json`
  と `bathy-*.bin.gz`）
- 出典: NOAA National Centers for Environmental Information
  (NCEI) の ETOPO1 1 Arc-Minute Global Relief Model
  （Ice Surface、grid-registered）を再サンプリングしたもの。
  生成手順と原典 URL・取得日（2026-12-09）は
  `scripts/build-bathymetry.mjs` に記録する
- 利用条件: ETOPO1 は米国政府の著作物でパブリックドメイン
  （帰属表示はライセンス上不要。本節に礼儀として記録する）。
  地図上への帰属掲示は行わない（COMMON-SPEC §7 の
  クレジット方式）。

## 海溝線データ（PB2002）

- データ: 世界の海溝・沈み込み帯ポリライン（66 セグメント、
  1,306 点）を、海が主役のレポート地図（津波・地震・EEW・
  台風・火山・海上警報・海上予報・潮位）の海溝線オーバー
  レイに使用（`assets/trenches.json`）
- 出典: PB2002 プレート境界モデル — Bird, P. (2003) "An
  updated digital model of plate boundaries", Geochemistry,
  Geophysics, Geosystems, 4(3), 1027,
  doi:10.1029/2001GC000252。GeoJSON 変換版（Hugo Ahlenius /
  Nordpil、変換 csterling）を fraxen/tectonicplates
  （https://github.com/fraxen/tectonicplates）から取得した
  （取得日: 2026-12-09）。生成手順と抽出規則は
  `scripts/build-trenches.mjs` に記録する
- 利用条件: Open Data Commons Attribution License
  (ODC-By) 1.0。本節をもって帰属表示とする。あわせて同
  リポジトリの求めに従い、Hugo Ahlenius、Nordpil、Peter
  Bird をデータ源としてここに記す。地図上への帰属掲示は
  行わない（COMMON-SPEC §7 のクレジット方式。ODC-By は
  帰属の方法を媒体に適した形で認めている）

## フォント（地図描画）

- BIZ UDPGothic（主フォント）: モリサワ／タイプバンクの UD 書体。
  Copyright 2022 The BIZ UDGothic Project Authors
  （https://github.com/googlefonts/morisawa-biz-ud-gothic）。
  公式のオープンソース配布 v1.051 の TTF（Regular / Bold）を
  `assets/fonts/` に同梱する。ライセンスは SIL Open Font
  License 1.1（`assets/fonts/OFL-BIZ-UDPGothic.txt`）
- Noto Sans JP / Noto Sans TC（フォールバック）: SIL Open Font
  License 1.1（`assets/fonts/OFL.txt`）
