"""YOKOZE 2070: Web 用データを data/raw/ の原本から再生成する。

使い方（リポジトリのルートで）:
    .venv/bin/python scripts/build_data.py

入力（変更しない）:
    data/raw/250m_mesh_2024_11_SHP.zip        250mメッシュ将来推計人口（CC BY 4.0）
    data/raw/N02-25_GML.zip                   鉄道データ（CC BY 4.0）
    data/raw/osm_waterways_yokoze_20261220.json  OSM 水路（ODbL。表示と、横瀬川からの距離の分析）
    data/raw/A002005212020DDSWC11361-JGD2011.zip  令和2年国勢調査 小地域境界（e-Stat、横瀬町の大字2件）
    data/reference/yokoze-population-250m.geojson  照合用

出力（data/processed/）:
    yokoze_mesh.geojson, yokoze_mesh.parquet, areas.geojson, rivers.geojson, stations.geojson,
    summary.json, validation.md
    横瀬川からの距離の分析（OSM 由来のため ODbL。人口の出力とは別ファイル）:
    yokozegawa_buffer_500m.geojson, river_distance_mesh.geojson, river_distance_summary.json
"""

from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
from shapely.geometry import LineString, box
from shapely.ops import linemerge, unary_union

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed"
REF = ROOT / "data" / "reference" / "yokoze-population-250m.geojson"

POP_ZIP = RAW / "250m_mesh_2024_11_SHP.zip"
POP_SHP = f"/vsizip/{POP_ZIP}/250m_mesh_2024_11.shp"
N02_ZIP = RAW / "N02-25_GML.zip"
N02_STATION = f"/vsizip/{N02_ZIP}/N02-25_GML/UTF-8/N02-25_Station.shp"
OSM_JSON = RAW / "osm_waterways_yokoze_20261220.json"
AREA_ZIP = RAW / "A002005212020DDSWC11361-JGD2011.zip"
AREA_SHP = f"/vsizip/{AREA_ZIP}/r2ka11361.shp"
AREA_ATTRIBUTION = "政府統計の総合窓口(e-Stat) 境界データを加工して作成"
# 国勢調査の小地域（大字）→ 画面の地区名。表記は駅名と同じ「芦ヶ久保」（小さい「ヶ」）に揃える
AREA_LABEL = {"大字横瀬": "横瀬地区", "大字芦ケ久保": "芦ヶ久保地区"}
AREA_ORDER = list(AREA_LABEL.values())

SHICODE = "11361"  # 横瀬町
YEARS = list(range(2020, 2075, 5))
AGE_YEARS = YEARS[1:]  # 年齢属性は 2025 年以降のみ
TOP_N = 18
# 高齢化率の地図（合算グループ単位）。区切りは全年共通、人口（PT00 の合計）がこれ未満の単位は参考値
AGED_BREAKS = [0.30, 0.40, 0.50, 0.60, 0.70]
AGED_SMALL = 5
TOL = 1e-4
PROJ_CRS = "EPSG:6677"  # 平面直角座標系 第IX系（距離・重心計算用）

# 横瀬川からの距離の分析（OSM の name=横瀬川 の線だけ。支流・名前のない水路は含めない）
RIVER_NAME = "横瀬川"
RIVER_BUFFER_M = 500
# 距離の区分：メッシュの中心点から河川ラインまでの最短直線距離（下限以上・上限未満）
RIVER_BANDS = [
    ("lt250", "250m未満", 0, 250),
    ("250to500", "250〜500m", 250, 500),
    ("500to1000", "500m〜1km", 500, 1000),
    ("ge1000", "1km以上", 1000, None),
]
RIVER_GROUPS = [("lt500", "500m未満", 0, 500), ("ge500", "500m以上", 500, None)]
# OSM の取得範囲（SOURCES.md のクエリの bbox：南, 西, 北, 東）。範囲外の川がより近い可能性がないかの確認に使う
OSM_BBOX = (35.93, 139.07, 36.02, 139.18)
OSM_LICENSE = "ODbL-1.0"
OSM_ATTRIBUTION = "© OpenStreetMap contributors（ODbL）"
RIVER_DATA_ATTRIBUTION = [
    "河川：© OpenStreetMap contributors（ODbL 1.0, https://www.openstreetmap.org/copyright）",
    "人口：国土数値情報（将来推計人口）（CC BY 4.0）を加工して作成",
]

# 1/4 地域メッシュ（250m）の大きさ：緯度 7.5秒、経度 11.25秒
MESH_DLAT = 1 / 480
MESH_DLON = 1 / 320

CLASS_ORDER = ["zero", "lt25", "25to50", "50to75", "ge75"]
CLASS_LABEL = {
    "zero": "2070年までに推計上0",
    "lt25": "25%未満",
    "25to50": "25〜50%",
    "50to75": "50〜75%",
    "ge75": "75%以上",
}

CENSUS_2025 = {
    "value": 7227,
    "label": "令和7年国勢調査 速報値（横瀬町）",
    "publisher": "埼玉県",
    "title": "令和7年国勢調査速報結果による人口及び世帯数",
    "published": "2026-05-20",
    "url": "https://www.pref.saitama.lg.jp/a0206/news/page/news2027052001.html",
}

log_lines: list[str] = []


def log(msg: str = "") -> None:
    print(msg)
    log_lines.append(msg)


def ptn(y: int) -> str:
    return f"PTN_{y}"


# ---------------------------------------------------------------- population
def load_population() -> tuple[gpd.GeoDataFrame, dict]:
    info = pyogrio.read_info(POP_SHP)
    log(f"[pop] source CRS={info['crs']} features(埼玉県)={info['features']} encoding={info['encoding']}")
    gdf = pyogrio.read_dataframe(POP_SHP, where=f"SHICODE = '{SHICODE}'")
    log(f"[pop] SHICODE={SHICODE} で抽出: {len(gdf)} メッシュ")
    gdf["MESH_ID"] = gdf["MESH_ID"].astype(str)
    if gdf["MESH_ID"].duplicated().any():
        sys.exit("MESH_ID が重複しています")

    fields = list(info["fields"])
    age_fields = [f for f in fields if f.startswith(("PT0", "PT1", "PT2", "PTA", "PTB", "PTC", "PTD", "PTE", "RT"))]
    age = {
        "all_fields": fields,
        "age_fields_sample": sorted({f.rsplit("_", 1)[0] for f in age_fields}),
        "null_counts": {},
        "hitoku_nonnull": {},
        "gassan_nonnull": {},
        "ptn_vs_pt00_maxdiff": {},
        "agegroup_sum_maxdiff": {},
        "abc_sum_maxdiff": {},
        "rtc_vs_calc_maxdiff": {},
    }
    numeric = [c for c in gdf.columns if c not in ("MESH_ID", "SHICODE", "geometry") and not c.startswith(("HITOKU", "GASSAN"))]
    nulls = gdf[numeric].isna().sum()
    age["null_counts"] = {k: int(v) for k, v in nulls[nulls > 0].items()}
    for y in AGE_YEARS:
        h, g = gdf[f"HITOKU{y}"], gdf[f"GASSAN{y}"]
        hm = h.notna() & (h.astype(str).str.strip() != "")
        age["hitoku_nonnull"][y] = dict(zip(gdf.loc[hm, "MESH_ID"], gdf.loc[hm, f"HITOKU{y}"].astype(str).str.strip()))
        gm = g.notna() & (g.astype(str).str.strip() != "")
        age["gassan_nonnull"][y] = dict(zip(gdf.loc[gm, "MESH_ID"], gdf.loc[gm, f"GASSAN{y}"].astype(str).str.strip()))
        age["ptn_vs_pt00_maxdiff"][y] = float((gdf[ptn(y)] - gdf[f"PT00_{y}"]).abs().max())
        age.setdefault("sum_ptn_minus_pt00", {})[y] = float(gdf[ptn(y)].sum() - gdf[f"PT00_{y}"].sum())
        five = gdf[[f"PT{i:02d}_{y}" for i in range(1, 21)]].sum(axis=1)
        age["agegroup_sum_maxdiff"][y] = float((five - gdf[f"PT00_{y}"]).abs().max())
        abc = gdf[[f"PTA_{y}", f"PTB_{y}", f"PTC_{y}"]].sum(axis=1)
        age["abc_sum_maxdiff"][y] = float((abc - gdf[f"PT00_{y}"]).abs().max())
        with np.errstate(divide="ignore", invalid="ignore"):
            calc = np.where(gdf[f"PT00_{y}"] > 0, gdf[f"PTC_{y}"] / gdf[f"PT00_{y}"], np.nan)
        rtc = gdf[f"RTC_{y}"].where(gdf[f"PT00_{y}"] > 0)
        age["rtc_vs_calc_maxdiff"][y] = float(np.nanmax(np.abs(calc - rtc)))

    log(f"[pop] 列数={len(fields)}  年齢属性の列（接頭辞）={age['age_fields_sample']}")
    log(f"[pop] 欠損のある数値列: {age['null_counts'] or 'なし'}")
    for y in AGE_YEARS:
        codes = list(age["hitoku_nonnull"][y].values())
        log(f"[pop] {y} 秘匿: '*'（合算元）{codes.count('*')} / '@'（合算先）{codes.count('@')} / その他 {len(codes) - codes.count('*') - codes.count('@')}")
    targets = {t for y in AGE_YEARS for t in age["gassan_nonnull"][y].values()}
    outside = sorted(targets - set(gdf["MESH_ID"]))
    age["gassan_outside"] = outside
    log(f"[pop] 町外を指す合算先: {outside or 'なし'}")

    gdf = gdf.set_crs(info["crs"], allow_override=True).to_crs("EPSG:4326")
    return gdf, age


def derive(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    out = gdf[["MESH_ID"] + [ptn(y) for y in YEARS] + ["geometry"]].copy()

    # 高齢化率の集計用（秘匿で合算済みの値なので、メッシュ単位では出力しない）
    for y in AGE_YEARS:
        out[f"_P65_{y}"] = gdf[f"PTC_{y}"]
        out[f"_PT00_{y}"] = gdf[f"PT00_{y}"]

    p20, p70 = out[ptn(2020)], out[ptn(2070)]
    out["ratio_2070"] = (p70 / p20).where(p20 > 0)

    def classify(row) -> str:
        if row[ptn(2070)] == 0:
            return "zero"
        r = row["ratio_2070"]
        if r is None or (isinstance(r, float) and math.isnan(r)):
            return "zero"  # 2020 年が 0（現データには無い）
        if r < 0.25:
            return "lt25"
        if r < 0.50:
            return "25to50"
        if r < 0.75:
            return "50to75"
        return "ge75"

    out["class"] = out.apply(classify, axis=1)

    # 推計上0になる最初の年（0にならなければ null）
    def first_zero(row):
        for y in YEARS:
            if row[ptn(y)] == 0:
                return y
        return None

    out["zero_from"] = out.apply(first_zero, axis=1).astype("Int64")

    rank = out[ptn(2020)].rank(ascending=False, method="first")
    out["rank_2020"] = rank.astype(int)
    out["top18"] = rank <= TOP_N
    return out


# ------------------------------------------------- clusters / areas
def connected_components(gdf: gpd.GeoDataFrame) -> pd.Series:
    """メッシュ格子の8近傍で連結成分を求める。"""
    c = gdf.geometry.centroid if gdf.crs.is_projected else gdf.to_crs(PROJ_CRS).geometry.centroid.to_crs(gdf.crs)
    rows = np.floor(c.y.to_numpy() / MESH_DLAT).astype(int)
    cols = np.floor(c.x.to_numpy() / MESH_DLON).astype(int)
    cell = {(r, q): i for i, (r, q) in enumerate(zip(rows, cols))}
    if len(cell) != len(gdf):
        sys.exit("格子位置が重複しています（メッシュ格子の計算を確認）")

    parent = list(range(len(gdf)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for (r, q), i in cell.items():
        for dr in (-1, 0, 1):
            for dq in (-1, 0, 1):
                j = cell.get((r + dr, q + dq))
                if j is not None and j != i:
                    a, b = find(i), find(j)
                    if a != b:
                        parent[a] = b
    roots = [find(i) for i in range(len(gdf))]
    return pd.Series(roots, index=gdf.index)


def assign_clusters(out: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, pd.DataFrame, dict]:
    """cluster（8近傍の連結成分）と isolated（メインの塊以外）を割り当てる。"""
    roots = connected_components(out)
    # 2020 年人口の多い成分から A01, A02 ... と番号をつける（同数ならメッシュ数、最小 MESH_ID）
    tmp = pd.DataFrame({"root": roots, "pop": out[ptn(2020)], "mid": out["MESH_ID"]})
    stats = tmp.groupby("root").agg(n=("pop", "size"), pop2020=("pop", "sum"), first=("mid", "min"))
    stats = stats.sort_values(["pop2020", "n", "first"], ascending=[False, False, True])
    names = {root: f"A{i + 1:02d}" for i, root in enumerate(stats.index)}
    out["cluster"] = roots.map(names)
    main_cluster = names[stats["n"].idxmax()]  # メッシュ数が最大の塊をメインとする
    out["isolated"] = out["cluster"] != main_cluster
    comp = (
        out.groupby("cluster")
        .agg(meshes=("MESH_ID", "size"), pop2020=(ptn(2020), "sum"), pop2070=(ptn(2070), "sum"))
        .loc[[names[r] for r in stats.index]]
    )
    return out, comp, {"main_cluster": main_cluster}


def load_areas() -> gpd.GeoDataFrame:
    """e-Stat の令和2年国勢調査 小地域境界（横瀬町）。大字2件であることを確かめる。"""
    info = pyogrio.read_info(AREA_SHP)
    b = pyogrio.read_dataframe(AREA_SHP)
    log(f"[area] source CRS={info['crs']} features={len(b)} encoding={info['encoding']}")
    names = sorted(b["S_NAME"].tolist())
    if names != sorted(AREA_LABEL):
        sys.exit(f"小地域が想定（{sorted(AREA_LABEL)}）と違います：{names}")
    if not (b["CITY"] == "361").all() or not (b["PREF"] == "11").all():
        sys.exit("横瀬町（11361）以外の小地域が含まれています")
    b = b.set_crs(info["crs"], allow_override=True)
    b["area_src"] = b["S_NAME"]
    b["area"] = b["S_NAME"].map(AREA_LABEL)
    b["census_2020_population"] = b["JINKO"].astype(int)
    b["census_2020_households"] = b["SETAI"].astype(int)
    for _, r in b.iterrows():
        log(f"[area] {r.KEY_CODE} {r.area_src} → {r.area}（国勢調査2020 人口 {r.census_2020_population:,}、世帯 {r.census_2020_households:,}）")
    # 地図のラベル位置（ポリゴンの内側に必ず入る点）。平面直角座標で求めて経緯度に戻す
    label = b.to_crs(PROJ_CRS).geometry.representative_point().to_crs("EPSG:4326")
    b["label_lon"] = label.x.round(6)
    b["label_lat"] = label.y.round(6)
    cols = ["KEY_CODE", "area", "area_src", "census_2020_population", "census_2020_households", "label_lon", "label_lat", "geometry"]
    return b[cols].to_crs("EPSG:4326")


def assign_areas(out: gpd.GeoDataFrame, areas: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, dict]:
    """メッシュの中心点が入る大字を area にする。どれにも入らなければ最寄りの大字（中心点からの距離）。"""
    pts = gpd.GeoDataFrame({"MESH_ID": out["MESH_ID"].values}, geometry=out.to_crs(PROJ_CRS).geometry.centroid.values, crs=PROJ_CRS)
    poly = areas[["area", "area_src", "geometry"]].to_crs(PROJ_CRS)
    within = gpd.sjoin(pts, poly, predicate="within", how="left")
    dup = within["MESH_ID"].duplicated(keep=False)
    if dup.any():
        sys.exit(f"複数の大字に入るメッシュがあります：{sorted(within.loc[dup, 'MESH_ID'].unique())}")
    within = within.set_index("MESH_ID")

    outside = within[within["area"].isna()].index.tolist()
    nearest_rows = []
    if outside:
        miss = pts[pts["MESH_ID"].isin(outside)]
        near = gpd.sjoin_nearest(miss, poly, how="left", distance_col="distance_m").set_index("MESH_ID")
        if near.index.duplicated().any():
            sys.exit(f"最寄りの大字が同距離で決まらないメッシュがあります：{sorted(near.index[near.index.duplicated()])}")
        for mid in outside:
            within.loc[mid, ["area", "area_src"]] = near.loc[mid, ["area", "area_src"]].values
            nearest_rows.append((mid, near.loc[mid, "area_src"], float(near.loc[mid, "distance_m"])))
            log(f"[area] {mid} の中心点はどの大字にも入らない → 最寄りの {near.loc[mid, 'area_src']}（距離 {near.loc[mid, 'distance_m']:.1f} m）")

    out["area"] = out["MESH_ID"].map(within["area"])
    out["area_src"] = out["MESH_ID"].map(within["area_src"])
    out["area_method"] = np.where(out["MESH_ID"].isin(outside), "nearest", "within")
    if out["area"].isna().any():
        sys.exit("area が空のメッシュがあります")

    census_total = int(areas["census_2020_population"].sum())
    mesh_total = float(out[ptn(2020)].sum())
    info = {
        "nearest": nearest_rows,
        "census_total": census_total,
        "mesh_total_2020": mesh_total,
        "census_match": abs(mesh_total - census_total) < 0.5,
    }
    log(f"[area] 国勢調査2020 の2大字の人口合計 {census_total:,} / メッシュの2020年合計 {mesh_total:.4f}（{'一致' if info['census_match'] else '不一致'}）")
    for a in AREA_ORDER:
        g = out[out["area"] == a]
        log(f"[area] {a}: {len(g)} メッシュ、2020年 {g[ptn(2020)].sum():.4f}、2070年 {g[ptn(2070)].sum():.4f}")
    return out, info


# --------------------------------------------------------- rivers / stations
def build_rivers() -> gpd.GeoDataFrame:
    data = json.loads(OSM_JSON.read_text(encoding="utf-8"))
    recs = []
    for el in data["elements"]:
        if el.get("type") != "way" or "geometry" not in el:
            continue
        coords = [(p["lon"], p["lat"]) for p in el["geometry"]]
        if len(coords) < 2:
            continue
        tags = el.get("tags", {})
        recs.append(
            {
                "osm_id": f"way/{el['id']}",
                "waterway": tags.get("waterway"),
                "name": tags.get("name"),
                "geometry": LineString(coords),
            }
        )
    gdf = gpd.GeoDataFrame(recs, geometry="geometry", crs="EPSG:4326")
    log(f"[rivers] OSM way {len(gdf)} 本（river {int((gdf.waterway == 'river').sum())} / stream {int((gdf.waterway == 'stream').sum())}、名前あり {int(gdf.name.notna().sum())}）")
    return gdf


# ------------------------------------------------- 横瀬川からの距離（ODbL の派生データ）
def river_distance(out: gpd.GeoDataFrame, rivers: gpd.GeoDataFrame):
    """メッシュの中心点から横瀬川の線までの最短直線距離（EPSG:6677、m）で区分し、区分ごとに集計する。
    町境界で川を切らない（取得した線をそのまま使う）。区分はバッファーとの重なりではなく中心点の距離だけで決める"""
    riv = rivers[rivers["name"] == RIVER_NAME].to_crs(PROJ_CRS)
    if riv.empty:
        sys.exit(f"{RIVER_NAME} の線が OSM データにない")
    line = linemerge(unary_union(list(riv.geometry)))
    parts = len(getattr(line, "geoms", [line]))
    log(f"[river] {RIVER_NAME}: OSM way {len(riv)} 本 → つないで {parts} 本、長さ {line.length:,.1f} m（EPSG:6677）")

    m = out.to_crs(PROJ_CRS)
    cen = m.geometry.centroid
    dist = cen.distance(line)
    # 取得範囲（bbox）の外の川で区分が変わらないか。取得していない way は bbox の完全に外にあるので、
    # 中心点から bbox の縁までの距離より近くにはない。1km未満のメッシュは「縁までの距離 > 川までの距離」（距離も確定）、
    # 1km以上のメッシュは「縁までの距離 ≥ 1km」（区分は確定。距離の値は取得範囲内の川までの値）を確かめる
    s, w, n, e = OSM_BBOX
    edge = gpd.GeoSeries([box(w, s, e, n).exterior], crs="EPSG:4326").to_crs(PROJ_CRS).iloc[0]
    edge_d = cen.distance(edge)
    last_lo = RIVER_BANDS[-1][2]
    near = dist < last_lo
    if (edge_d[near] <= dist[near]).any() or (edge_d[~near] < last_lo).any():
        sys.exit("OSM の取得範囲の外の横瀬川で距離の区分が変わりうるメッシュがある（取得範囲を広げて取り直す必要）")
    log(f"[river] {last_lo}m未満のメッシュ：bbox の縁までの距離 − 川までの距離 の最小値 {(edge_d - dist)[near].min():,.1f} m（距離も確定）")
    unsure = out.loc[(~near) & (edge_d <= dist), "MESH_ID"].tolist()
    log(f"[river] {last_lo}m以上のメッシュ：bbox の縁までの最小距離 {edge_d[~near].min():,.1f} m（区分は確定）。"
        f"縁の方が近く、距離の値が取得範囲内の川までの値になるメッシュ {len(unsure)} 件：{', '.join(unsure)}")

    def band_of(d: float) -> str:
        for key, _, lo, hi in RIVER_BANDS:
            if d >= lo and (hi is None or d < hi):
                return key
        raise ValueError(d)

    dm = pd.DataFrame({"MESH_ID": out["MESH_ID"].values, "river_dist_m": dist.values})
    dm["river_band"] = dm["river_dist_m"].map(band_of)
    dm["within_500m"] = dm["river_dist_m"] < RIVER_BUFFER_M
    full = out.drop(columns="geometry").merge(dm, on="MESH_ID", validate="1:1")
    if len(full) != len(out) or full["river_band"].isna().any():
        sys.exit("距離の区分に漏れがある")

    town = {str(y): float(out[ptn(y)].sum()) for y in YEARS}

    def block(g: pd.DataFrame) -> dict:
        pop = {str(y): float(g[ptn(y)].sum()) for y in YEARS}
        return {
            "meshes": int(len(g)),
            "main_meshes": int((~g["isolated"]).sum()),
            "isolated_meshes": int(g["isolated"].sum()),
            "zero_by_2070": int((g[ptn(2070)] == 0).sum()),
            "population": pop,
            "retention": {y: (v / pop["2020"] if pop["2020"] > 0 else None) for y, v in pop.items()},
            "share_of_town": {y: (v / town[y] if town[y] > 0 else None) for y, v in pop.items()},
        }

    def bounds_txt(lo, hi):
        return f"{lo} m 以上" + (f"・{hi} m 未満" if hi is not None else "")

    bands = [{"key": k, "label": lb, "min_m": lo, "max_m": hi, "range": bounds_txt(lo, hi)} | block(full[full["river_band"] == k]) for k, lb, lo, hi in RIVER_BANDS]
    groups = []
    for k, lb, lo, hi in RIVER_GROUPS:
        sel = (full["river_dist_m"] >= lo) & ((full["river_dist_m"] < hi) if hi is not None else True)
        groups.append({"key": k, "label": lb, "min_m": lo, "max_m": hi, "range": bounds_txt(lo, hi)} | block(full[sel]))

    # 照合：全メッシュが重複なく1つの区分に入り、区分の人口の合計が全年で町全体と一致する
    if sum(b["meshes"] for b in bands) != len(out) or sum(g["meshes"] for g in groups) != len(out):
        sys.exit("距離の区分のメッシュ数の合計が全メッシュ数と合わない")
    for y in YEARS:
        for sets in (bands, groups):
            if abs(sum(b["population"][str(y)] for b in sets) - town[str(y)]) >= TOL:
                sys.exit(f"{y}: 距離の区分の人口の合計が町全体と合わない")

    within = groups[0]
    iso_total = int(out["isolated"].sum())
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "license": OSM_LICENSE,
        "license_note": "OpenStreetMap 由来の横瀬川の線を使って作成した派生データのため ODbL 1.0。人口（国土数値情報、CC BY 4.0）とは別のファイルにしている",
        "attribution": RIVER_DATA_ATTRIBUTION,
        "river": {
            "name": RIVER_NAME,
            "osm_ways": sorted(riv["osm_id"].tolist()),
            "length_m": round(line.length, 1),
            "source": OSM_JSON.name,
        },
        "method": {
            "crs": PROJ_CRS,
            "distance": "250mメッシュの中心点から横瀬川の河川ライン（OSM の name=横瀬川 の way をつないだ線）までの最短直線距離（m）。町境界で線を切らない",
            "classification": "中心点の距離だけで区分（バッファーとメッシュの重なりは見ない）。各区分は下限以上・上限未満",
            "buffer_m": RIVER_BUFFER_M,
            "buffer": "横瀬川の河川ラインから両側 500m（EPSG:6677 で作成）。水文学的な流域界ではない",
        },
        "years": YEARS,
        "town_population": town,
        "bands": bands,
        "groups": groups,
        "insights": {
            "base_year": 2020,
            "share_within_500m": within["share_of_town"]["2020"],
            "meshes_within_500m": within["meshes"],
            "meshes_total": int(len(out)),
            "isolated_within_500m": within["isolated_meshes"],
            "isolated_total": iso_total,
        },
        "notes": [
            "距離は250mメッシュの中心点から河川ラインまでの直線距離。メッシュ内の個々の住民の住所や川からの距離を示すものではない",
            "500mの範囲は水文学的な流域界ではない",
            "川との近さが人口減少の原因であるとは言えない",
            "OpenStreetMap の河川データの整備状況に依存する",
            "将来推計人口は確定した未来ではない",
            "人口は小数のまま集計している（画面で表示するときだけ丸める）",
        ],
    }
    for b in bands + groups:
        log(f"[river] {b['label']}: {b['meshes']} メッシュ（離れた居住地 {b['isolated_meshes']}）、2020年 {b['population']['2020']:.4f}、2070年 {b['population']['2070']:.4f}、維持率 {b['retention']['2070']:.4f}")

    # 出力用：メッシュの中心点（距離を測った点）と距離・区分
    cen4326 = gpd.GeoSeries(cen.values, crs=PROJ_CRS).to_crs("EPSG:4326")
    mesh_out = gpd.GeoDataFrame(
        dm.assign(river_dist_m=dm["river_dist_m"].round(1)),
        geometry=cen4326.values,
        crs="EPSG:4326",
    ).sort_values("MESH_ID").reset_index(drop=True)
    buf = gpd.GeoDataFrame(
        {
            "name": [f"{RIVER_NAME}から{RIVER_BUFFER_M}m未満の範囲"],
            "buffer_m": [RIVER_BUFFER_M],
            "license": [OSM_LICENSE],
            "attribution": [OSM_ATTRIBUTION],
        },
        geometry=[line.buffer(RIVER_BUFFER_M, quad_segs=16)],
        crs=PROJ_CRS,
    ).to_crs("EPSG:4326")
    return mesh_out, buf, summary, full


def build_stations() -> gpd.GeoDataFrame:
    st = pyogrio.read_dataframe(N02_STATION, encoding="utf-8")
    sel = st[(st["N02_004"] == "西武鉄道") & (st["N02_003"] == "西武秩父線") & (st["N02_005"].isin(["横瀬", "芦ヶ久保"]))].copy()
    if len(sel) != 2:
        sys.exit(f"N02 から横瀬駅・芦ヶ久保駅を特定できません（{len(sel)} 件）")
    sel = sel.set_crs("EPSG:6668", allow_override=True)
    # 駅は線（ホーム）なので、平面直角座標で中心を取り点にする
    pts = sel.to_crs(PROJ_CRS).geometry.centroid.to_crs("EPSG:4326")
    out = gpd.GeoDataFrame(
        {
            "name": sel["N02_005"] + "駅",
            "line": sel["N02_003"],
            "operator": sel["N02_004"],
            "station_code": sel["N02_005c"],
            "source": "国土数値情報 鉄道データ N02-25（CC BY 4.0）",
        },
        geometry=pts.values,
        crs="EPSG:4326",
    ).reset_index(drop=True)
    log(f"[stations] {', '.join(out['name'])}")
    return out


# ---------------------------------------------- 高齢化率（合算グループ単位）
def aged_units(out: gpd.GeoDataFrame, age: dict) -> gpd.GeoDataFrame:
    """
    メッシュごとに、その年の高齢化率の計算単位の値を付ける（2025年以降）。
    単位：秘匿で合算された `*` とその合算先 `@` をまとめたグループ（同じ値）、それ以外はメッシュ単独。
    AGED_20XX＝単位の Σ PTC ÷ Σ PT00（PT00 の合計が0なら null）、AGEDPOP_20XX＝単位の Σ PT00、AGEDN_20XX＝単位のメッシュ数
    """
    out = out.copy()
    for y in AGE_YEARS:
        gassan = age["gassan_nonnull"][y]
        if any(age["hitoku_nonnull"][y].get(m) != "*" for m in gassan):
            sys.exit(f"{y}: 合算先を持つのに '*' でないメッシュがあります")
        if any(age["hitoku_nonnull"][y].get(t) != "@" for t in gassan.values()):
            sys.exit(f"{y}: 合算先が '@' ではありません")
        unit = out["MESH_ID"].map(lambda m: gassan.get(m, m))
        g = out.groupby(unit)
        pt00 = unit.map(g[f"_PT00_{y}"].sum())
        p65 = unit.map(g[f"_P65_{y}"].sum())
        out[f"AGED_{y}"] = (p65 / pt00).where(pt00 > 0)
        out[f"AGEDPOP_{y}"] = pt00
        out[f"AGEDN_{y}"] = unit.map(g.size()).astype(int)
    return out


def aged_unit_table(out: gpd.GeoDataFrame) -> dict:
    """年ごとの、高齢化率の区分ごとの単位数（参考値＝人口 AGED_SMALL 未満は別に数える）。validation 用"""
    labels = aged_labels()
    res = {}
    for y in AGE_YEARS:
        # 単位の代表：単独メッシュは自身、グループ（2メッシュ以上）は同じ値・人口を持つので1つにまとめる
        cols = [f"AGED_{y}", f"AGEDPOP_{y}", f"AGEDN_{y}"]
        single = out.loc[out[f"AGEDN_{y}"] == 1, cols]
        grouped = out.loc[out[f"AGEDN_{y}"] > 1, cols].drop_duplicates()
        if int((grouped[f"AGEDN_{y}"]).sum()) != int((out[f"AGEDN_{y}"] > 1).sum()):
            sys.exit(f"{y}: 合算グループのまとめ方を確認（メッシュ数が合わない）")
        units = pd.concat([single, grouped])
        units = units[units[f"AGED_{y}"].notna()]
        small = units[f"AGEDPOP_{y}"] < AGED_SMALL
        idx = np.searchsorted(AGED_BREAKS, units.loc[~small, f"AGED_{y}"].to_numpy(), side="right")
        counts = {labels[i]: int((idx == i).sum()) for i in range(len(labels))}
        res[y] = {"units": int(len(units)), "small": int(small.sum()), "counts": counts,
                  "meshes_with_value": int(out[f"AGED_{y}"].notna().sum())}
    return res


def aged_labels() -> list[str]:
    b = [round(x * 100) for x in AGED_BREAKS]
    return [f"{b[0]}%未満"] + [f"{lo}〜{hi}%" for lo, hi in zip(b, b[1:])] + [f"{b[-1]}%以上"]


# ------------------------------------------------------------------- outputs
def aged_rate(g: pd.DataFrame) -> dict:
    """65歳以上人口 / 総数（いずれも秘匿処理後の PTC・PT00 の合計）。2025年以降。"""
    res = {}
    for y in AGE_YEARS:
        tot = float(g[f"_PT00_{y}"].sum())
        res[str(y)] = float(g[f"_P65_{y}"].sum()) / tot if tot > 0 else None
    return res


def group_block(g: pd.DataFrame) -> dict:
    return {
        "meshes": int(len(g)),
        "population": {str(y): float(g[ptn(y)].sum()) for y in YEARS},
    }


def summary(out: gpd.GeoDataFrame, areas: gpd.GeoDataFrame, info: dict, area_info: dict) -> dict:
    town = {str(y): float(out[ptn(y)].sum()) for y in YEARS}
    census = areas.set_index("area")
    area_blocks = {}
    for a in AREA_ORDER:
        g = out[out["area"] == a]
        p = group_block(g)["population"]
        area_blocks[a] = group_block(g) | {
            "area_src": census.loc[a, "area_src"],
            "aged_65_rate": aged_rate(g),
            "change_2020_2070": p["2070"] / p["2020"] - 1 if p["2020"] > 0 else None,
            "census_2020_population": int(census.loc[a, "census_2020_population"]),
            "nearest_assigned": [m for m, src, _ in area_info["nearest"] if AREA_LABEL[src] == a],
        }
    iso = out[out["isolated"]]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "years": YEARS,
        "mesh_count": int(len(out)),
        "town": {"population": town, "aged_65_rate": aged_rate(out)},
        "areas": area_blocks,
        "area_order": AREA_ORDER,
        "census_2020_check": {
            "census_total": area_info["census_total"],
            "mesh_total_2020": area_info["mesh_total_2020"],
            "match": area_info["census_match"],
        },
        "clusters": {
            "main": {"cluster": info["main_cluster"]} | group_block(out[~out["isolated"]]),
            "isolated": {"clusters": sorted(iso["cluster"].unique().tolist())} | group_block(iso),
        },
        "top18": {
            "mesh_ids": out.loc[out.top18].sort_values("rank_2020")["MESH_ID"].tolist(),
            "population_2020": float(out.loc[out.top18, ptn(2020)].sum()),
        },
        "class_counts": {k: int((out["class"] == k).sum()) for k in CLASS_ORDER},
        "class_labels": CLASS_LABEL,
        "census_2025_preliminary": CENSUS_2025,
        "aged_map": {"breaks": AGED_BREAKS, "labels": aged_labels(), "small_threshold": AGED_SMALL, "years": AGE_YEARS},
        "notes": [
            "人口は国土数値情報 250mメッシュ別将来推計人口（R6国政局推計、CC BY 4.0）の PTN_20XX（秘匿を除く総数）の合計。小数のまま保持",
            "2020年は国勢調査に基づく値、2025年以降は推計値",
            "area は令和2年国勢調査の小地域（大字）境界（e-Stat）にメッシュの中心点が入るかで割り当て。どれにも入らないメッシュは最寄りの大字。表示名は 大字横瀬→横瀬地区、大字芦ケ久保→芦ヶ久保地区（表記を「芦ヶ久保」に統一）",
            f"area の境界：{AREA_ATTRIBUTION}",
            "cluster はメッシュ格子の8近傍の連結成分。isolated はメインの塊以外（離れた居住地）",
            "aged_65_rate は 65歳以上人口÷総数（2025年以降のみ。2020年は年齢属性なし）。秘匿のため近隣メッシュと合算された値を含む",
            "メッシュの AGED_20XX は高齢化率の計算単位（秘匿で合算された * とその合算先 @ のグループ、それ以外はメッシュ単独）の Σ PTC ÷ Σ PT00。グループ内のメッシュは同じ値。AGEDPOP_20XX は単位の Σ PT00（aged_map.small_threshold 人未満は参考値）、AGEDN_20XX は単位のメッシュ数",
        ],
    }


def validate(out: gpd.GeoDataFrame, age: dict, comp: pd.DataFrame, info: dict, areas: gpd.GeoDataFrame, area_info: dict, river: dict | None = None) -> str:
    ref = gpd.read_file(REF)
    ref["MESH_ID"] = ref["MESH_ID"].astype(str)
    raw_ids, ref_ids = set(out.MESH_ID), set(ref.MESH_ID)
    m = out.merge(ref.drop(columns="geometry"), on="MESH_ID", how="inner", suffixes=("", "_ref"))

    L = []
    L.append("# データ照合結果（validation.md）")
    L.append("")
    L.append(f"`scripts/build_data.py` が自動生成。生成日時（UTC）：{datetime.now(timezone.utc).isoformat(timespec='seconds')}")
    L.append("")
    L.append("## 1. メッシュの抽出")
    L.append("")
    L.append(f"- 入力：`{POP_ZIP.relative_to(ROOT)}`、条件 `SHICODE == \"{SHICODE}\"`（境界での切断・按分なし）")
    L.append(f"- 抽出数：RAW {len(raw_ids)} 件 / 照合用 {len(ref_ids)} 件 / 共通 {len(raw_ids & ref_ids)} 件")
    L.append(f"- RAW にだけある MESH_ID：{sorted(raw_ids - ref_ids) or 'なし'}")
    L.append(f"- 照合用にだけある MESH_ID：{sorted(ref_ids - raw_ids) or 'なし'}")
    L.append("")
    L.append(f"## 2. 各年の人口（PTN_20XX）と照合用データの比較（許容誤差：差の絶対値 < {TOL:g}）")
    L.append("")
    L.append("| 年 | RAW合計 | 照合用合計 | RAW合計（四捨五入） | メッシュ単位の最大差 | 判定 |")
    L.append("|---|---:|---:|---:|---:|:---:|")
    all_ok = True
    for y in YEARS:
        d = float((m[ptn(y)] - m[f"{ptn(y)}_ref"]).abs().max())
        ok = d < TOL
        all_ok &= ok
        L.append(f"| {y} | {out[ptn(y)].sum():.4f} | {ref[ptn(y)].sum():.4f} | {round(out[ptn(y)].sum()):,} | {d:.2e} | {'OK' if ok else 'NG'} |")
    L.append("")
    L.append(f"- 全メッシュ・全年で一致：{'はい' if all_ok and raw_ids == ref_ids else 'いいえ'}")
    L.append("")
    L.append("## 3. 維持率（PTN_2070 / PTN_2020）の分類")
    L.append("")
    L.append("区間は下限を含む（例：25〜50% は 0.25 ≤ r < 0.50）。PTN_2070 が 0 なら「2070年までに推計上0」。")
    L.append("")
    L.append("| 分類 | メッシュ数 |")
    L.append("|---|---:|")
    for k in CLASS_ORDER:
        L.append(f"| {CLASS_LABEL[k]} | {int((out['class'] == k).sum())} |")
    L.append(f"| 2020年が0（維持率を計算できない） | {int((out[ptn(2020)] == 0).sum())} |")
    near = out.loc[out.ratio_2070.notna() & out.ratio_2070.apply(lambda r: any(abs(r - b) < 1e-6 for b in (0.25, 0.5, 0.75))), "MESH_ID"].tolist()
    L.append("")
    L.append(f"- 境界値（25%・50%・75%）ちょうどのメッシュ：{near or 'なし'}")
    L.append("")
    L.append("## 4. 上位18ブロック")
    L.append("")
    t = out.loc[out.top18].sort_values("rank_2020")
    th = out.sort_values("rank_2020")
    L.append(f"- 2020年人口の上位{TOP_N}メッシュの合計：{t[ptn(2020)].sum():.4f}（四捨五入 {round(t[ptn(2020)].sum()):,}）")
    L.append(f"- 2070年の町全体：{out[ptn(2070)].sum():.4f}（四捨五入 {round(out[ptn(2070)].sum()):,}）")
    L.append(f"- 18位と19位の2020年人口：{th.iloc[TOP_N - 1][ptn(2020)]:.4f} / {th.iloc[TOP_N][ptn(2020)]:.4f}（同順位なし）")
    L.append("")
    L.append("## 5. 推計上0になるメッシュ")
    L.append("")
    zf = out["zero_from"].dropna().astype(int)
    L.append(f"- いずれかの年で推計上0：{len(zf)} メッシュ")
    L.append("- 推計上0になる最初の年の内訳：" + "、".join(f"{y}年 {n}" for y, n in zf.value_counts().sort_index().items()))
    back = [mid for mid, row in out.set_index("MESH_ID").iterrows() if any(row[ptn(a)] == 0 and row[ptn(b)] > 0 for a, b in zip(YEARS, YEARS[1:]))]
    L.append(f"- 一度0になった後に再び0より大きくなるメッシュ：{back or 'なし'}")
    drops = []
    for _, row in out.iterrows():
        if pd.isna(row["zero_from"]) or row["zero_from"] == 2020:
            continue
        prev = row[ptn(int(row["zero_from"]) - 5)]
        drops.append(prev)
    if drops:
        L.append(f"- 0になる直前の年の人口：最小 {min(drops):.4f}、最大 {max(drops):.4f}、中央値 {float(np.median(drops)):.4f}")
    L.append("")
    L.append("## 6. 連結成分（cluster）")
    L.append("")
    L.append(f"`cluster`：メッシュ格子の8近傍（辺または角で接する）の連結成分。2020年人口の多い順に A01, A02, … と命名。メッシュ数が最大の {info['main_cluster']} をメインの塊とし、それ以外を `isolated = true`（離れた居住地）とする。")
    L.append("")
    L.append("| cluster | isolated | メッシュ数 | 2020年人口 | 2070年人口 |")
    L.append("|---|---|---:|---:|---:|")
    for k, r in comp.iterrows():
        L.append(f"| {k} | {'false' if k == info['main_cluster'] else 'true'} | {int(r.meshes)} | {r.pop2020:.4f} | {r.pop2070:.4f} |")
    L.append("")
    L.append("## 6b. 地区（area）")
    L.append("")
    L.append(f"入力：`{AREA_ZIP.relative_to(ROOT)}`（令和2年国勢調査 小地域（町丁・字等）境界、e-Stat）。横瀬町の小地域は大字単位の2件。出典表記：{AREA_ATTRIBUTION}")
    L.append("")
    L.append("割り当て：メッシュの中心点（EPSG:6677 で計算）が入る大字。どれにも入らないメッシュは、中心点から最も近い大字。表示名は 大字横瀬→横瀬地区、大字芦ケ久保→芦ヶ久保地区（表記を駅名と同じ「芦ヶ久保」に統一）。")
    L.append("")
    L.append("| area | area_src | KEY_CODE | メッシュ数 | 2020年人口（メッシュ） | 2070年人口（メッシュ） | 2020→2070 | 国勢調査2020 人口 |")
    L.append("|---|---|---|---:|---:|---:|---:|---:|")
    census = areas.set_index("area")
    for a in AREA_ORDER:
        g = out[out["area"] == a]
        p20, p70 = g[ptn(2020)].sum(), g[ptn(2070)].sum()
        L.append(f"| {a} | {census.loc[a, 'area_src']} | {census.loc[a, 'KEY_CODE']} | {len(g)} | {p20:.4f} | {p70:.4f} | {(p70 / p20 - 1) * 100:.1f}% | {int(census.loc[a, 'census_2020_population']):,} |")
    L.append("")
    L.append(f"- 中心点がどの大字にも入らず、最寄りの大字に割り当てたメッシュ：{len(area_info['nearest'])} 件")
    for mid, src, dist in area_info["nearest"]:
        L.append(f"  - {mid} → {src}（{AREA_LABEL[src]}）、大字の境界までの距離 {dist:.1f} m")
    L.append(f"- area が空のメッシュ：{int(out["area"].isna().sum())}")
    L.append(f"- 国勢調査2020 の2大字の人口合計：{area_info['census_total']:,}人 ／ メッシュの PTN_2020 合計：{area_info['mesh_total_2020']:.4f}（四捨五入 {round(area_info['mesh_total_2020']):,}）→ {'一致' if area_info['census_match'] else '不一致'}")
    L.append("- 大字ごとの国勢調査の人口とメッシュの合計は、メッシュが大字の境界をまたぐため一致しない（中心点で割り当てているため）")
    L.append("")
    L.append("## 7. 年齢属性")
    L.append("")
    L.append("Shapefile の列（20XX は 2025〜2070 の5年ごと。2020年は PTN_2020 のみで年齢属性なし）。定義はダウンロードページの「属性情報」による。")
    L.append("")
    L.append("| 列 | 内容 |")
    L.append("|---|---|")
    L.append("| HITOKU20XX | 秘匿記号（秘匿対象の合算先メッシュを示す記号） |")
    L.append("| GASSAN20XX | 合算先メッシュ（秘匿対象の人口を加算する先のメッシュコード） |")
    L.append("| PTN_20XX | 総数人口（秘匿なし）＝秘匿を除く総数 |")
    L.append("| PT00_20XX | 総数人口 |")
    L.append("| PT01_20XX〜PT20_20XX | 5歳階級別人口（0〜4歳 … 90〜94歳、95歳以上） |")
    L.append("| PTA / PTB / PTC / PTD / PTE_20XX | 0〜14歳 / 15〜64歳 / 65歳以上 / 75歳以上 / 80歳以上 |")
    L.append("| RTA / RTB / RTC / RTD / RTE_20XX | 上記の比率 |")
    L.append("")
    L.append("横瀬町160メッシュでの確認結果：")
    L.append("")
    L.append(f"- 数値列の欠損：{age['null_counts'] or 'なし'}")
    L.append("- 秘匿処理：`HITOKU20XX` が `*` のメッシュは、PT00 と年齢属性がすべて0になり、人口は `GASSAN20XX` の示す `@` のメッシュに合算されている。PTN_20XX（秘匿なし）は秘匿の影響を受けない")
    L.append(f"- 町外のメッシュを指す合算先：{age['gassan_outside'] or 'なし'}")
    L.append("")
    vmap = dict(zip(out["MESH_ID"], out["area"]))
    L.append("| 年 | `*` 合算元 | `@` 合算先 | 合算が area をまたぐ組 | Σ(PTN)−Σ(PT00) | 最大差 PTN−PT00 | 最大差 5歳階級の和−PT00 | 最大差 PTA+PTB+PTC−PT00 | 最大差 RTC−PTC/PT00 |")
    L.append("|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    for y in AGE_YEARS:
        codes = list(age["hitoku_nonnull"][y].values())
        cross = sum(1 for src, dst in age["gassan_nonnull"][y].items() if vmap.get(src) != vmap.get(dst))
        L.append(f"| {y} | {codes.count('*')} | {codes.count('@')} | {cross} | {age['sum_ptn_minus_pt00'][y]:.4f} | {age['ptn_vs_pt00_maxdiff'][y]:.2e} | {age['agegroup_sum_maxdiff'][y]:.2e} | {age['abc_sum_maxdiff'][y]:.2e} | {age['rtc_vs_calc_maxdiff'][y]:.2e} |")
    L.append("")
    L.append("秘匿メッシュの一覧（年ごと、`MESH_ID→合算先`）：")
    L.append("")
    for y in AGE_YEARS:
        pairs = ", ".join(f"{a}→{b}" for a, b in sorted(age["gassan_nonnull"][y].items()))
        recv = ", ".join(sorted(m for m, c in age["hitoku_nonnull"][y].items() if c == "@"))
        L.append(f"- {y}：`*` {pairs} ／ `@` {recv}")
    L.append("")
    L.append("- `summary.json` の `aged_65_rate`（町全体・地区ごと、2025年以降）＝ Σ PTC_20XX ÷ Σ PT00_20XX")
    L.append("- 地図の高齢化率（`AGED_20XX`）は、秘匿で合算された `*` とその合算先 `@` をまとめたグループ単位で計算し、グループ内のメッシュは同じ値。それ以外はメッシュ単独")
    L.append("")
    L.append(f"高齢化率の区分ごとの単位数（人口 {AGED_SMALL}人未満の単位は「参考値」として別に数える）：")
    L.append("")
    tab = aged_unit_table(out)
    labels = aged_labels()
    L.append("| 年 | 単位数 | 値のあるメッシュ | 参考値（" + str(AGED_SMALL) + "人未満） | " + " | ".join(labels) + " |")
    L.append("|---|---:|---:|---:|" + "---:|" * len(labels))
    for y in AGE_YEARS:
        t = tab[y]
        L.append(f"| {y} | {t['units']} | {t['meshes_with_value']} | {t['small']} | " + " | ".join(str(t["counts"][k]) for k in labels) + " |")
    L.append("- 合算が地区をまたぐ組がある年は、地区ごとの高齢化率にその分の誤差が入る（町全体には影響しない）")
    if river:
        L.append("")
        L.append(f"## 8. 横瀬川からの距離（{river['method']['crs']}、メッシュ中心点 → 河川ライン）")
        L.append("")
        L.append(f"- 対象：OSM の name={river['river']['name']} の way {len(river['river']['osm_ways'])} 本（長さ {river['river']['length_m']:,.1f} m）。支流・名前のない水路は含めない")
        L.append(f"- 区分のメッシュ数の合計：{sum(b['meshes'] for b in river['bands'])}（全 {river['insights']['meshes_total']} メッシュ、重複なし）")
        L.append(f"- 区分の人口の合計と町全体の差：全{len(YEARS)}年で < {TOL:g}")
        L.append(f"- ライセンス：{river['license']}（OSM 由来の派生データ）")
        L.append("")
        L.append("| 区分 | メッシュ | メインの塊 | 離れた居住地 | 2070年までに推計上0 | 2020年 | 2070年 | 2070年維持率 | 2020年の町全体に占める割合 |")
        L.append("|---|---:|---:|---:|---:|---:|---:|---:|---:|")
        for b in river["bands"] + river["groups"]:
            L.append(
                f"| {b['label']} | {b['meshes']} | {b['main_meshes']} | {b['isolated_meshes']} | {b['zero_by_2070']} | "
                f"{b['population']['2020']:.4f} | {b['population']['2070']:.4f} | {b['retention']['2070'] * 100:.1f}% | {b['share_of_town']['2020'] * 100:.1f}% |"
            )
        L.append("")
        L.append("各年の人口（区分ごと）：")
        L.append("")
        L.append("| 区分 | " + " | ".join(str(y) for y in YEARS) + " |")
        L.append("|---|" + "---:|" * len(YEARS))
        for b in river["bands"]:
            L.append(f"| {b['label']} | " + " | ".join(f"{b['population'][str(y)]:.2f}" for y in YEARS) + " |")
        L.append("")
    L.append("")
    L.append("## 9. 実行ログ")
    L.append("")
    L.append("```")
    L.extend(log_lines)
    L.append("```")
    L.append("")
    return "\n".join(L)


def write_geojson(gdf: gpd.GeoDataFrame, path: Path, precision: int) -> None:
    if path.exists():
        path.unlink()
    pyogrio.write_dataframe(gdf, path, driver="GeoJSON", layer_options={"COORDINATE_PRECISION": precision, "RFC7946": "YES"})


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    pop, age = load_population()
    out = derive(pop)
    out, comp, info = assign_clusters(out)
    areas = load_areas()
    out, area_info = assign_areas(out, areas)
    out = aged_units(out, age)

    rivers = build_rivers()
    stations = build_stations()
    river_mesh, river_buf, river_sum, _ = river_distance(out, rivers)

    cols = (
        ["MESH_ID"]
        + [ptn(y) for y in YEARS]
        + ["ratio_2070", "class", "zero_from", "rank_2020", "top18", "cluster", "isolated", "area", "area_src", "area_method"]
        + [f"{k}_{y}" for y in AGE_YEARS for k in ("AGED", "AGEDPOP", "AGEDN")]
        + ["geometry"]
    )
    mesh = out[cols].sort_values("MESH_ID").reset_index(drop=True)
    write_geojson(mesh, OUT / "yokoze_mesh.geojson", 8)
    mesh.to_parquet(OUT / "yokoze_mesh.parquet")
    write_geojson(areas.assign(attribution=AREA_ATTRIBUTION), OUT / "areas.geojson", 6)
    write_geojson(rivers, OUT / "rivers.geojson", 6)
    write_geojson(stations, OUT / "stations.geojson", 6)
    write_geojson(river_buf, OUT / "yokozegawa_buffer_500m.geojson", 6)
    write_geojson(river_mesh, OUT / "river_distance_mesh.geojson", 7)
    (OUT / "river_distance_summary.json").write_text(json.dumps(river_sum, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (OUT / "summary.json").write_text(json.dumps(summary(out, areas, info, area_info), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"[out] {', '.join(sorted([p.name for p in OUT.iterdir() if p.is_file() and not p.name.startswith('.') and p.name != 'validation.md'] + ['validation.md']))}")
    (OUT / "validation.md").write_text(validate(out, age, comp, info, areas, area_info, river_sum), encoding="utf-8")


if __name__ == "__main__":
    main()
