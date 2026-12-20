// データのソースとレイヤ。背景地図を切り替えたら addDataLayers() を呼び直す
export const HEIGHT_PER_PERSON = 4; // m／人。全時点で同じスケール
export const SLIDER_ANIMATION_MS = 500; // 年を変えたときに柱の高さが変わる時間

const DATA_ATTRIBUTION =
  '人口：<a href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-mesh250r6.html" target="_blank" rel="noopener">国土数値情報 250mメッシュ別将来推計人口（R6国政局推計）</a>（CC BY 4.0）を加工 ／ 地区：<a href="https://www.e-stat.go.jp/gis" target="_blank" rel="noopener">政府統計の総合窓口(e-Stat) 境界データを加工して作成</a>';
const RIVER_ATTRIBUTION =
  '河川：© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>（ODbL）';

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const CLASSES = ["ge75", "50to75", "25to50", "lt25", "zero"];

// 色は「2070年までの維持率」の分類でメッシュごとに固定（年では変えない）
function classColorExpr() {
  const expr = ["match", ["get", "class"]];
  for (const c of CLASSES) expr.push(c, cssVar(`--class-${c}`));
  expr.push(cssVar("--class-zero"));
  return expr;
}

// 表示中の高さ＝各年の人口の重み付き和。アニメーションの途中も同じ形で表す
let weights = {};

function heightExpr(w) {
  const terms = Object.entries(w)
    .filter(([, k]) => k > 1e-6)
    .map(([year, k]) => ["*", ["get", `PTN_${year}`], k]);
  const sum = terms.length === 0 ? 0 : terms.length === 1 ? terms[0] : ["+", ...terms];
  return ["*", sum, HEIGHT_PER_PERSON];
}

const HEIGHT_2020 = ["*", ["get", "PTN_2020"], HEIGHT_PER_PERSON];

// 2020年の影は「選択年の柱の上から2020年の高さまで」＝失われた分だけを描く。柱と重ならないので柱の色が薄まらない。
// 2020年より増えたメッシュでは影の厚みは0（底面を高さで頭打ちにする）
function shadowBaseExpr(w) {
  return ["min", heightExpr(w), HEIGHT_2020];
}

const DIM_OPACITY = 0.25;

function zeroFilter(year) {
  return ["==", ["get", `PTN_${year}`], 0];
}

export function addDataLayers(map, { mesh, areas, rivers, year, selectedId = null, top18 = false }) {
  if (Object.keys(weights).length === 0) weights = { [year]: 1 };

  if (!map.getSource("areas")) map.addSource("areas", { type: "geojson", data: areas });
  if (!map.getSource("rivers")) map.addSource("rivers", { type: "geojson", data: rivers, attribution: RIVER_ATTRIBUTION });
  if (!map.getSource("mesh")) map.addSource("mesh", { type: "geojson", data: mesh, attribution: DATA_ATTRIBUTION });

  // 下から：大字の境界 → 河川 → 選択年の柱 → 2020年の影 → 推計上0の点線
  // 影は柱の上に積む（shadowBaseExpr）。柱を囲む形で先に描くと、半透明の面が奥行きの判定で中の柱を隠すため
  if (!map.getLayer("area-lines")) {
    map.addLayer({
      id: "area-lines",
      type: "line",
      source: "areas",
      paint: { "line-color": cssVar("--area-line"), "line-width": 1.2, "line-dasharray": [4, 2] },
    });
  }
  if (!map.getLayer("rivers")) {
    map.addLayer({
      id: "rivers",
      type: "line",
      source: "rivers",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": cssVar("--river"),
        "line-width": ["match", ["get", "waterway"], "river", 2.4, 1],
        "line-opacity": ["match", ["get", "waterway"], "river", 0.9, 0.6],
      },
    });
  }
  // 上位18ブロックの強調中だけ使う、上位18以外の柱（元の色のまま不透明度を下げる）。
  // fill-extrusion-opacity はメッシュごとに変えられないため、別のレイヤに分ける
  if (!map.getLayer("mesh-columns-dim")) {
    map.addLayer({
      id: "mesh-columns-dim",
      type: "fill-extrusion",
      source: "mesh",
      filter: ["!=", ["get", "top18"], true],
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-color": classColorExpr(),
        "fill-extrusion-height": heightExpr(weights),
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": DIM_OPACITY,
      },
    });
  }
  if (!map.getLayer("mesh-columns")) {
    map.addLayer({
      id: "mesh-columns",
      type: "fill-extrusion",
      source: "mesh",
      paint: {
        "fill-extrusion-color": classColorExpr(),
        "fill-extrusion-height": heightExpr(weights),
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.92,
      },
    });
  }
  if (!map.getLayer("mesh-shadow")) {
    map.addLayer({
      id: "mesh-shadow",
      type: "fill-extrusion",
      source: "mesh",
      paint: {
        "fill-extrusion-color": cssVar("--shadow-2020"),
        "fill-extrusion-height": HEIGHT_2020,
        "fill-extrusion-base": shadowBaseExpr(weights),
        "fill-extrusion-opacity": 0.15,
      },
    });
  }
  if (!map.getLayer("mesh-zero")) {
    map.addLayer({
      id: "mesh-zero",
      type: "line",
      source: "mesh",
      filter: zeroFilter(year),
      paint: { "line-color": cssVar("--zero-line"), "line-width": 1.5, "line-dasharray": [1.5, 1.5] },
    });
  }
  // クリックの受け皿（見えない面）。選択年に0で柱の無いメッシュもクリックできるようにする
  if (!map.getLayer("mesh-hit")) {
    map.addLayer({ id: "mesh-hit", type: "fill", source: "mesh", paint: { "fill-color": "#000", "fill-opacity": 0 } });
  }
  if (!map.getLayer("mesh-top18")) {
    map.addLayer({
      id: "mesh-top18",
      type: "line",
      source: "mesh",
      filter: ["==", ["get", "top18"], true],
      layout: { visibility: top18 ? "visible" : "none", "line-join": "round" },
      paint: { "line-color": cssVar("--top18"), "line-width": 3.5 },
    });
  }
  if (!map.getLayer("mesh-selected")) {
    map.addLayer({
      id: "mesh-selected",
      type: "line",
      source: "mesh",
      filter: ["==", ["get", "MESH_ID"], selectedId ?? ""],
      paint: { "line-color": cssVar("--selected"), "line-width": 3 },
    });
  }
}

export function setTop18(map, on) {
  if (map.getLayer("mesh-top18")) map.setLayoutProperty("mesh-top18", "visibility", on ? "visible" : "none");
  // 強調中は、上位18以外の柱を元の色のまま薄くする（推計上0の灰色と区別するため、灰色にはしない）
  if (map.getLayer("mesh-columns")) map.setFilter("mesh-columns", on ? ["==", ["get", "top18"], true] : null);
  if (map.getLayer("mesh-columns-dim")) map.setLayoutProperty("mesh-columns-dim", "visibility", on ? "visible" : "none");
}

export function setSelected(map, meshId) {
  if (map.getLayer("mesh-selected")) map.setFilter("mesh-selected", ["==", ["get", "MESH_ID"], meshId ?? ""]);
}

/** クリック位置のメッシュの属性（柱、なければ地面の面）。無ければ null */
export function meshAt(map, point) {
  const layers = ["mesh-columns", "mesh-columns-dim", "mesh-hit"].filter((id) => map.getLayer(id));
  const hit = map.queryRenderedFeatures(point, { layers })[0];
  return hit ? hit.properties : null;
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let frame = null;

// 柱の高さを今の表示から year の人口へ duration ミリ秒で変える。途中で呼ばれたら、その時点の高さから続ける。
// MapLibre はデータ駆動の高さを補間（transition）しないので、毎フレーム式を更新する。
export function setYear(map, year, duration = SLIDER_ANIMATION_MS) {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  const from = { ...weights };
  const to = { [year]: 1 };

  const apply = () => {
    for (const id of ["mesh-columns", "mesh-columns-dim"]) {
      if (map.getLayer(id)) map.setPaintProperty(id, "fill-extrusion-height", heightExpr(weights));
    }
    if (map.getLayer("mesh-shadow")) map.setPaintProperty("mesh-shadow", "fill-extrusion-base", shadowBaseExpr(weights));
  };
  // 推計上0の点線は、行き先の年に合わせてすぐ切り替える
  if (map.getLayer("mesh-zero")) map.setFilter("mesh-zero", zeroFilter(year));

  if (duration <= 0 || prefersReducedMotion()) {
    weights = to;
    apply();
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease-in-out
    const w = {};
    for (const [y, k] of Object.entries(from)) w[y] = k * (1 - e);
    w[year] = (w[year] ?? 0) + e;
    weights = t < 1 ? w : to;
    apply();
    frame = t < 1 ? requestAnimationFrame(step) : null;
  };
  frame = requestAnimationFrame(step);
}

// 駅のラベル（HTML マーカー。地区のラベルと同じ理由）
export function addStationLabels(map, stations) {
  return stations.features.map((f) => {
    const el = document.createElement("div");
    el.className = "station-label";
    el.innerHTML = `<span class="station-dot" aria-hidden="true"></span>${f.properties.name}`;
    return new maplibregl.Marker({ element: el, anchor: "left", offset: [-5, 0] })
      .setLngLat(f.geometry.coordinates)
      .addTo(map);
  });
}

// 地区（大字）のラベル。背景地図にグリフ（フォント）がないため、地図の文字ではなく HTML のマーカーで出す
export function addAreaLabels(map, areas) {
  return areas.features.map((f) => {
    const el = document.createElement("div");
    el.className = "area-label";
    el.textContent = f.properties.area;
    return new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([f.properties.label_lon, f.properties.label_lat])
      .addTo(map);
  });
}
