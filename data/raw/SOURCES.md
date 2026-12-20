# data/raw の出典

このフォルダの ZIP は公式の配布ファイルを取得したままの原本です。変更・削除・上書きはしません。
SHA-256 は取得直後に計算した値です。

## 250mメッシュ別将来推計人口データ（R6国政局推計）埼玉県版

- 提供：国土交通省「国土数値情報」
- ダウンロードページ：https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-mesh250r6.html
- ファイルURL：https://nlftp.mlit.go.jp/ksj/gml/data/m250r6/m250r6-24/250m_mesh_2024_11_SHP.zip
- ファイル：`250m_mesh_2024_11_SHP.zip`（29,602,194 bytes、ページ表記 28.2MB、シェープ形式、世界測地系 JGD2011）
- SHA-256：`3952b5c62c9a6534676c09a29cb88e2dbdea48a2d5dfcf2c5f84e66bd497d614`
- 取得日：2026-12-20
- 使用許諾条件（ページ記載）：オープンデータ（CC_BY_4.0）
- 推計方法：https://nlftp.mlit.go.jp/ksj/gml/datalist/r6_about_future_population.pdf

## 鉄道データ（N02）2025年（令和7年）全国版

- 提供：国土交通省「国土数値情報」
- ダウンロードページ：https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html
- ファイルURL：https://nlftp.mlit.go.jp/ksj/gml/data/N02/N02-25/N02-25_GML.zip
- ファイル：`N02-25_GML.zip`（14,903,774 bytes、ページ表記 14.2MB、全国のみ、JGD2011）
- SHA-256：`aaf76af133b2e771e538fabc4646d2e443dc1d5a67b221382a28d744e706cc9f`
- 取得日：2026-12-20
- 使用許諾条件（ページ記載）：2020年（令和2年）以降：オープンデータ（CC_BY_4.0）
- 用途：横瀬駅・芦ヶ久保駅（西武秩父線）の位置。`N02-25_GML/UTF-8/N02-25_Station.shp` を encoding=utf-8 で読む

## 河川データ（W05）埼玉県版 ― 未取得（ライセンス確認待ち）

- ダウンロードページ：https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-W05.html
- 対象ファイル：`W05-08_11_GML.zip`（3.93MB、平成20年、JGD2000）
- 使用許諾条件（ページ記載）：**非商用**
- CC BY 4.0 での再配布と両立しないため、取得していない（2026-12-20）

## OpenStreetMap 水路（waterway=river / stream）― 表示専用

- 提供：© OpenStreetMap contributors
- ライセンス：ODbL 1.0（https://www.openstreetmap.org/copyright）。加工した `data/processed/rivers.geojson` も ODbL
- 用途：地図上の河川の線の表示だけ。谷区分の計算には使わない
- 取得方法：Overpass API（https://overpass-api.de/api/interpreter）に POST
- 取得日時：2026-12-20T06:51:38Z（レスポンスの timestamp_osm_base：2026-12-20T06:51:04Z）。1回目（06:51:12Z）は HTTP 502 だったので、同じエンドポイントで再試行した
- クエリ（bbox は横瀬町160メッシュの範囲に約0.01°の余白を加えたもの）：

  ```
  [out:json][timeout:90];(way["waterway"~"^(river|stream)$"](35.93,139.07,36.02,139.18););out geom;
  ```

- ファイル：`osm_waterways_yokoze_20261220.json`（540,967 bytes、229 way）
- SHA-256：`c25c842ea0025d9f9b17e41dfe0ec024bbd627f58bc199186c43d3e7b7f398b0`

## 令和7年国勢調査 速報（横瀬町 7,227人）

- 提供：埼玉県「令和7年国勢調査速報結果による人口及び世帯数」
- 発表日：2026年5月20日（URL の news2027052001 は埼玉県サイトのページ番号）
- URL：https://www.pref.saitama.lg.jp/a0206/news/page/news2027052001.html
- ファイルは取得せず、数値を出典つきで引用する
