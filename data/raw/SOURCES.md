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

## OpenStreetMap 水路（waterway=river / stream）― 表示と横瀬川からの距離の分析

- 提供：© OpenStreetMap contributors
- ライセンス：ODbL 1.0（https://www.openstreetmap.org/copyright）。加工した `data/processed/rivers.geojson` も ODbL
- 用途：地図上の河川の線の表示。地区・塊の区分には使わない
- 用途（2026-12-22 追加）：name=横瀬川 の way（24本）だけを使い、メッシュ中心点から横瀬川までの距離の区分・集計と、500m圏のバッファーを作る（`scripts/build_data.py` の `river_distance`）。出力の `yokozegawa_buffer_500m.geojson`・`river_distance_mesh.geojson`・`river_distance_summary.json` も ODbL。取得し直しはしていない（同じ原本を使う）
- 取得範囲の確認：横瀬川の way は bbox からはみ出す部分も含めて全形状が返る（北端 36.0231°）。取得していない way は bbox の完全に外にあるので、1km未満のメッシュの距離は確定（川までの距離より bbox の縁の方が 1,056m 以上遠い）、1km以上のメッシュも区分は確定（bbox の縁まで 1,719m 以上）。build_data.py で毎回確かめる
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

## 令和2年国勢調査 小地域（町丁・字等）境界データ 横瀬町

- 提供：総務省統計局「政府統計の総合窓口（e-Stat）」地図で見る統計（統計GIS）境界データ
- ファイルURL：https://www.e-stat.go.jp/gis/statmap-search/data?dlserveyId=A002005212020&code=11361&coordSys=1&format=shape&downloadType=5&datum=2011
  （令和2年国勢調査 小地域（町丁・字等）、横瀬町 11361、世界測地系緯度経度、Shapefile、JGD2011）
- ファイル：`A002005212020DDSWC11361-JGD2011.zip`（21,217 bytes。中身 `r2ka11361.shp/.shx/.dbf/.prj`、EPSG:6668、UTF-8）
- SHA-256：`0f6c4c03325269d8849de56fd2ffe9d771dd610c0a0b79ba5b18c29380d0d21b`
- 取得日時：2026-12-20T07:23:37Z（HTTP 200、1回目で取得）
- 利用条件：e-Stat 利用規約（https://www.e-stat.go.jp/terms-of-use）。政府標準利用規約（第2.0版）に準拠し、CC BY 4.0 と互換。出典の記載と、加工した場合はその旨の記載が必要
- 出典表記：「政府統計の総合窓口(e-Stat) 境界データを加工して作成」
- 内容：小地域 2 件（大字単位）
  - 113610010 大字横瀬（JINKO 7,559、SETAI 2,917、AREA 26,185,928.592 m²）
  - 113610020 大字芦ケ久保（JINKO 420、SETAI 163、AREA 22,974,033.707 m²）
  - 表記は「芦ケ久保」（大きい「ケ」）。駅名（N02）は「芦ヶ久保」
