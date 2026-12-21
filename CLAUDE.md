# YOKOZE 2070

横瀬町の250mメッシュ将来推計人口（2020〜2070年）を、国勢調査の大字（横瀬地区／芦ヶ久保地区）と、メッシュのつながり方（メインの塊／離れた居住地）で分析するWebマップ。
12月 YOKOZE Atlas ハッカソンの成果物。仕様は docs/SPEC.md が正。迷ったらSPECに従い、SPECにないことは私に聞く。

## 守ること
- data/raw/ の公式ZIPは原本。変更・削除・上書きしない
- data/reference/ の取得済みGeoJSONは照合用。RAWデータとして扱わない
- Webが読むデータは必ず scripts/build_data.py で生成する。手で編集しない
- 推計値は小数のまま保持し、UIで表示するときだけ丸める
- 人口0は「推計上0」と表記する。「消滅」「無人化」と断定する表現は使わない
- 数値を報告するときは、スクリプトの実行結果から引用する。推測で書かない
- データのダウンロードに失敗したら、別の取得先を探さずに止めて報告する
- ライセンスが不明なデータは使う前に報告して確認を取る
- 新しいライブラリを追加する前に理由を書いて確認を取る（フロントはCDNのMapLibre GL JSのみが原則）
- 画面（CSS・JS）を変更したら、コミット前に scripts/set_asset_version.py を実行する

## 技術
- フロント：ビルドなしの静的サイト（HTML/CSS/素のJavaScript）、MapLibre GL JS（CDN、バージョン固定）
- データ処理：Python 3.11+、geopandas、pyogrio、shapely
- ローカル確認：python -m http.server
- 公開：GitHub Pages