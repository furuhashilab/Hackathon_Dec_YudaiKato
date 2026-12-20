// データのソースとレイヤ。背景地図を切り替えたら addDataLayers() を呼び直す
export const HEIGHT_PER_PERSON = 4; // m／人。全時点で同じスケール

const DATA_ATTRIBUTION =
  '人口：<a href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-mesh250r6.html" target="_blank" rel="noopener">国土数値情報 250mメッシュ別将来推計人口（R6国政局推計）</a>（CC BY 4.0）を加工 ／ 地区：<a href="https://www.e-stat.go.jp/gis" target="_blank" rel="noopener">政府統計の総合窓口(e-Stat) 境界データを加工して作成</a>';

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function heightExpr(year) {
  return ["*", ["get", `PTN_${year}`], HEIGHT_PER_PERSON];
}

export function addDataLayers(map, { mesh, year }) {
  if (!map.getSource("mesh")) {
    map.addSource("mesh", { type: "geojson", data: mesh, attribution: DATA_ATTRIBUTION });
  }
  if (!map.getLayer("mesh-columns")) {
    map.addLayer({
      id: "mesh-columns",
      type: "fill-extrusion",
      source: "mesh",
      paint: {
        "fill-extrusion-color": cssVar("--column-base"),
        "fill-extrusion-height": heightExpr(year),
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.9,
      },
    });
  }
}

// 今夜は瞬時に切り替え。0.5秒の補間アニメーションは 12/21 に実装
export function setYear(map, year) {
  if (map.getLayer("mesh-columns")) {
    map.setPaintProperty("mesh-columns", "fill-extrusion-height", heightExpr(year));
  }
}
