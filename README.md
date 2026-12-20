# YOKOZE 2070

流域で読む、横瀬町のこれから。

横瀬町の250mメッシュ将来推計人口（2020〜2070年）を、流域（谷）の単位で読み解くWebマップです。
12月 YOKOZE Atlas ハッカソン by MORIGAWA の成果物です。

- 公開URL：<https://furuhashilab.github.io/Hackathon_Dec_YudaiKato/>（GitHub Pages、main の /(root)、2026-12-20 公開）
- 仕様：[docs/SPEC.md](docs/SPEC.md)

> 🚧 作成中（2026-12-20）。スクリーンショット、加工内容の詳細、注意事項は後で追記します。

## データの出典

- 国土交通省「国土数値情報 250mメッシュ別将来推計人口データ（R6国政局推計）」（CC BY 4.0）を加工して作成
- 駅：国土交通省「国土数値情報 鉄道データ（N02-25）」（CC BY 4.0）
- 河川の線（表示専用）：© OpenStreetMap contributors (ODbL)。`data/processed/rivers.geojson` は ODbL です。谷区分の計算には使っていません
- その他の元データ、取得日、ライセンスは [data/raw/SOURCES.md](data/raw/SOURCES.md) を参照

## データの再生成

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python scripts/build_data.py
```

## ローカルで起動

```sh
python3 -m http.server 8000
# http://localhost:8000/ を開く
```

## ライセンス

- データ・文章：CC BY 4.0（[LICENSE](LICENSE)）。ただし `data/processed/rivers.geojson` と `data/raw/osm_waterways_*.json` は ODbL
- コード：MIT（[LICENSE-CODE](LICENSE-CODE)）

CC BY 4.0 はソフトウェアへの適用が推奨されていないため、コードだけ MIT にしています。
外部の地図タイルとライブラリは、それぞれの利用規約・ライセンスに従います。
