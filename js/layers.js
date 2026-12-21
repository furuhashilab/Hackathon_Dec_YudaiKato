// データのソースとレイヤ。背景地図を切り替えたら addDataLayers() を呼び直す
export const HEIGHT_PER_PERSON = 6; // m／人。全時点で同じスケール（4・6・8m を比較して 6m に決定）

const DATA_ATTRIBUTION =
  '<a href="https://nlftp.mlit.go.jp/ksj/" target="_blank" rel="noopener">国土数値情報（将来推計人口・鉄道）</a>（CC BY 4.0）・<a href="https://www.e-stat.go.jp/gis" target="_blank" rel="noopener">政府統計の総合窓口(e-Stat) 境界データ</a>を加工して作成';
const RIVER_ATTRIBUTION =
  '河川：© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>（ODbL）';

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const CLASSES = ["ge75", "50to75", "25to50", "lt25", "zero"];

// 色の意味：rate＝2070年までの維持率（メッシュごとに固定）／pop＝選択した年の人口／aged＝選択した年の高齢化率。色のボタンで選ぶ
let colorMode = "rate";
// 高齢化率の地図の設定（summary.json の aged_map：区切り・参考値にする人口・年）と、表示中の5年（2020年は色を付けない）
let agedMap = { breaks: [0.3, 0.4, 0.5, 0.6, 0.7], small_threshold: 5, years: [] };
let agedYear = null;
// 2020年の影と枠を出すか（斜めのとき出す。真上＝傾き5°未満では出さない）
let shadowVisible = true;
// 横瀬川から500m未満の範囲（バッファー）を出すか。初期は非表示。背景地図を切り替えても保つ
let riverBufferOn = false;
// 上位18ブロックの強調中か（強調中は上位18の柱を2020年の高さで描く）
let top18On = false;
// カード・地区名から強調しているメッシュの条件（式）。null なら強調なし。上位18とは同時に使わない
let focusFilter = null;

// 人口の区切り（全年共通の固定）。0 は「推計上0」として維持率と同じ灰色
export const POP_BREAKS = [5, 20, 50, 100];
export const POP_CLASSES = [
  { key: "pop0", label: "推計上0" },
  { key: "pop1", label: "5人未満" },
  { key: "pop2", label: "5〜20人" },
  { key: "pop3", label: "20〜50人" },
  { key: "pop4", label: "50〜100人" },
  { key: "pop5", label: "100人以上" },
];
/** 人口 v の区分のキー（凡例の件数用。式の step と同じ区切り） */
export function popClass(v) {
  if (v === 0) return "pop0";
  const i = POP_BREAKS.findIndex((b) => v < b);
  return `pop${i === -1 ? 5 : i + 1}`;
}

// 色は「2070年までの維持率」の分類でメッシュごとに固定（年では変えない）
function classColorExpr() {
  const expr = ["match", ["get", "class"]];
  for (const c of CLASSES) expr.push(c, cssVar(`--class-${c}`));
  expr.push(cssVar("--class-zero"));
  return expr;
}

// 表示中の人口は feature-state の pop（スライダー位置で前後の5年値を直線補間した値）。
// 高さの式は固定し、毎フレーム feature-state だけを更新する（式の差し替えやデータの送り直しをしない）。
// feature-state がまだ無いとき（読み込み直後）は 2020年の値
let currentPos = 0;
let currentYears = null;
let meshFeatures = [];

const POP = ["coalesce", ["feature-state", "pop"], ["get", "PTN_2020"]];

// 選択した年（ドラッグ中は補間した値）の人口による色。feature-state の pop を使うので、年を動かしても式は差し替えない
function popColorExpr(value = POP) {
  const step = ["step", value, cssVar("--pop-1")];
  POP_BREAKS.forEach((b, i) => step.push(b, cssVar(`--pop-${i + 2}`)));
  return ["case", ["<=", value, 0], cssVar("--class-zero"), step];
}
// 高齢化率の色。feature-state の aged（前後の5年値の補間。色を付けないときは −1）と agedSmall（参考値の単位なら 1）
const AGED = ["coalesce", ["feature-state", "aged"], -1];
function agedColorExpr() {
  const step = ["step", AGED, cssVar("--aged-1")];
  agedMap.breaks.forEach((b, i) => step.push(b, cssVar(`--aged-${i + 2}`)));
  return ["case", ["<", AGED, 0], cssVar("--aged-none"), ["==", ["coalesce", ["feature-state", "agedSmall"], 0], 1], cssVar("--aged-small"), step];
}
/** 高齢化率 r の区分の番号（0〜5。凡例の件数用。式の step と同じ区切り） */
export function agedClass(r) {
  const i = agedMap.breaks.findIndex((b) => r < b);
  return i === -1 ? agedMap.breaks.length : i;
}
const colorExpr = () => (colorMode === "pop" ? popColorExpr() : colorMode === "aged" ? agedColorExpr() : classColorExpr());
// 上位18の柱（強調中）は2020年の高さなので、人口モードの色も2020年の人口で（高齢化率は選択した年の値）
const top18ColorExpr = () => (colorMode === "pop" ? popColorExpr(["get", "PTN_2020"]) : colorExpr());
const columnColorExpr = () => (top18On ? top18ColorExpr() : colorExpr());
// 2020年の影の色：維持率モードは維持率の色、人口モードは「その柱の2020年の人口の区分の色」（年を動かしても変わらない）、
// 高齢化率モードはその単位の選択した年の高齢化率の色
const shadowColorExpr = () => (colorMode === "pop" ? popColorExpr(["get", "PTN_2020"]) : colorExpr());

/** 人口が少なく参考値の単位（選択した5年の値。2020年・高齢化率モード以外は null＝なし） */
function agedSmallFilter() {
  if (colorMode !== "aged" || !agedYear || !agedMap.years.includes(agedYear)) return null;
  return ["all", ["has", `AGED_${agedYear}`], ["!=", ["get", `AGED_${agedYear}`], null], ["<", ["get", `AGEDPOP_${agedYear}`], agedMap.small_threshold]];
}
const HATCH = "aged-hatch";
/** 参考値の単位の斜線（灰色の地に濃い灰色の斜線） */
function addHatchImage(map) {
  if (map.hasImage(HATCH)) return;
  const n = 32;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d");
  g.fillStyle = cssVar("--aged-small");
  g.fillRect(0, 0, n, n);
  g.strokeStyle = cssVar("--aged-hatch");
  g.lineWidth = 5;
  for (const o of [-n, 0, n]) {
    g.beginPath();
    g.moveTo(o, n);
    g.lineTo(o + n, 0);
    g.stroke();
  }
  map.addImage(HATCH, g.getImageData(0, 0, n, n), { pixelRatio: 2 });
}
// 5人未満の輪郭は「真上 × 人口」のときだけ
// 高齢化率モードでも、真上のときは一番淡い区分（30%未満）と2020年の色なしの柱に同じ薄い輪郭を付ける
const outlineVisibility = () => ((colorMode === "pop" || colorMode === "aged") && !shadowVisible ? "visible" : "none");
const outlineOpacityExpr = () => (colorMode === "aged"
  ? ["case", ["all", [">", POP, 0], ["<", AGED, agedMap.breaks[0]], ["!=", ["coalesce", ["feature-state", "agedSmall"], 0], 1]], 1, 0]
  : ["case", ["all", [">", POP, 0], ["<", POP, POP_BREAKS[0]]], 1, 0]);
function heightExpr() {
  return ["*", POP, HEIGHT_PER_PERSON];
}

const HEIGHT_2020 = ["*", ["get", "PTN_2020"], HEIGHT_PER_PERSON];
const IS_TOP18 = ["==", ["get", "top18"], true];
const NOT_TOP18 = ["!=", ["get", "top18"], true];

// 2020年の影は「選択年の柱の上から2020年の高さまで」＝失われた分だけを描く。柱と重ならないので柱の色が薄まらない。
// 2020年より増えたメッシュでは影の厚みは0（底面を高さで頭打ちにする）
// 減った分が1m未満のメッシュは影を描かない（厚み0の面が柱の上面と重なり、上面がくすむため）
function noLoss() {
  return ["<", ["-", HEIGHT_2020, heightExpr()], 1];
}
function shadowBaseExpr() {
  return ["case", noLoss(), 0, ["min", heightExpr(), HEIGHT_2020]];
}
function shadowHeightExpr() {
  return ["case", noLoss(), 0, HEIGHT_2020];
}

const DIM_OPACITY = 0.25;

// メッシュの外周だけの枠（中を抜いた多角形）。上位18の柱の頭の黄色の枠に使う
// （2020年の高さの灰色の枠は、影の天面と重なってギザギザ（Zファイティング）が出るためやめた）
const TOP18_CAP_M = 12; // 上位18の黄色の枠の厚み（m）
const FRAME_INSET = 0.08; // 枠の幅＝メッシュの一辺の8%（約20m）

/** 各メッシュの外周の枠（外側の四角形から内側の四角形を抜いた多角形）。属性はそのまま引き継ぐ */
export function meshFrames(mesh) {
  return {
    type: "FeatureCollection",
    features: mesh.features.map((f) => {
      const ring = f.geometry.coordinates[0];
      const xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1]);
      const [w, e, s, n] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const dx = (e - w) * FRAME_INSET, dy = (n - s) * FRAME_INSET;
      const outer = [[w, s], [e, s], [e, n], [w, n], [w, s]];
      const inner = [[w + dx, s + dy], [w + dx, n - dy], [e - dx, n - dy], [e - dx, s + dy], [w + dx, s + dy]];
      return { type: "Feature", properties: f.properties, geometry: { type: "Polygon", coordinates: [outer, inner] } };
    }),
  };
}
const cssNumVar = (name, fallback) => {
  const v = parseFloat(cssVar(name));
  return Number.isFinite(v) ? v : fallback;
};

function zeroFilter(year) {
  return ["==", ["get", `PTN_${year}`], 0];
}

export function addDataLayers(map, { mesh, frames, areas, rivers, riverBuffer = null, year, years, selectedId = null, top18 = false, summary = null }) {
  if (summary?.aged_map) agedMap = summary.aged_map;
  if (agedYear === null) agedYear = year;
  meshFeatures = mesh.features;
  top18On = top18;
  if (!currentYears) {
    currentYears = years;
    currentPos = years.indexOf(year);
  }
  // 側面の陰影を弱め、柱の色（特に淡い 25〜50%）がくすまないようにする
  map.setLight({ anchor: "viewport", color: "#ffffff", intensity: 0.25, position: [1.15, 210, 30] });

  // 地区境界・河川は読み込めなかったとき（null）は描かない（地図と柱は出す）
  if (areas && !map.getSource("areas")) map.addSource("areas", { type: "geojson", data: areas });
  if (rivers && !map.getSource("rivers")) map.addSource("rivers", { type: "geojson", data: rivers, attribution: RIVER_ATTRIBUTION });
  // 横瀬川から500m未満の範囲（OSM の線から作った派生データ、ODbL）。読み込めなかったとき（null）は描かない
  if (riverBuffer && !map.getSource("river-buffer")) map.addSource("river-buffer", { type: "geojson", data: riverBuffer, attribution: RIVER_ATTRIBUTION });
  // promoteId：MESH_ID を feature-state の id にする
  if (!map.getSource("mesh")) map.addSource("mesh", { type: "geojson", data: mesh, attribution: DATA_ATTRIBUTION, promoteId: "MESH_ID" });
  if (!map.getSource("mesh-frame")) map.addSource("mesh-frame", { type: "geojson", data: frames, promoteId: "MESH_ID" });

  // 下から：大字の境界 → 河川 → 選択年の柱 → 2020年の影（維持率の色の半透明）→ 2020年の線 → 推計上0の点線
  // 影は柱の上に積む（shadowBaseExpr）。柱を囲む形で先に描くと、半透明の面が奥行きの判定で中の柱を隠すため
  if (areas && !map.getLayer("area-lines")) {
    map.addLayer({
      id: "area-lines",
      type: "line",
      source: "areas",
      paint: { "line-color": cssVar("--area-line"), "line-width": 1.2, "line-dasharray": [4, 2] },
    });
  }
  // 横瀬川500m圏：淡い青の面と細い外周線。河川の線・柱より下に置く
  if (riverBuffer && !map.getLayer("river-buffer-fill")) {
    const visibility = riverBufferOn ? "visible" : "none";
    map.addLayer({
      id: "river-buffer-fill",
      type: "fill",
      source: "river-buffer",
      layout: { visibility },
      paint: { "fill-color": cssVar("--river-buffer"), "fill-opacity": cssNumVar("--river-buffer-opacity", 0.12) },
    });
    map.addLayer({
      id: "river-buffer-line",
      type: "line",
      source: "river-buffer",
      layout: { visibility, "line-join": "round" },
      paint: { "line-color": cssVar("--river-buffer-line"), "line-width": 1, "line-opacity": 0.8 },
    });
  }
  if (rivers && !map.getLayer("rivers")) {
    map.addLayer({
      id: "rivers",
      type: "line",
      source: "rivers",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        // 横瀬川（本流）は他の水路より太く、濃い青に
        "line-color": ["case", ["==", ["get", "name"], "横瀬川"], cssVar("--river-main"), cssVar("--river")],
        "line-width": ["case", ["==", ["get", "name"], "横瀬川"], 4, ["==", ["get", "waterway"], "river"], 2.4, 1],
        "line-opacity": ["case", ["==", ["get", "name"], "横瀬川"], 1, ["==", ["get", "waterway"], "river"], 0.9, 0.6],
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
      filter: NOT_TOP18,
      layout: { visibility: top18 ? "visible" : "none" },
      paint: {
        "fill-extrusion-color": colorExpr(),
        "fill-extrusion-height": heightExpr(),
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
      ...(top18 ? { filter: IS_TOP18 } : {}),
      paint: {
        "fill-extrusion-color": columnColorExpr(),
        "fill-extrusion-height": top18 ? HEIGHT_2020 : heightExpr(),
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.92,
        "fill-extrusion-vertical-gradient": false,
      },
    });
  }
  // 高齢化率モードで、人口が少なく参考値の単位（斜線）。柱と同じ形・高さで、柱のレイヤからは外す（applyHighlight）
  addHatchImage(map);
  if (!map.getLayer("mesh-aged-small")) {
    map.addLayer({
      id: "mesh-aged-small",
      type: "fill-extrusion",
      source: "mesh",
      filter: ["==", ["get", "MESH_ID"], ""],
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-pattern": HATCH,
        "fill-extrusion-height": heightExpr(),
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.92,
        "fill-extrusion-vertical-gradient": false,
      },
    });
  }
  const shadowVisibility = shadowVisible ? "visible" : "none"; // 真上では2020年の影を出さない
  if (!map.getLayer("mesh-shadow")) {
    map.addLayer({
      id: "mesh-shadow",
      type: "fill-extrusion",
      source: "mesh",
      ...(top18 ? { filter: NOT_TOP18 } : {}),
      layout: { visibility: shadowVisibility },
      paint: {
        "fill-extrusion-color": shadowColorExpr(), // 維持率の色、または2020年の人口の色を半透明に
        "fill-extrusion-height": shadowHeightExpr(),
        "fill-extrusion-base": shadowBaseExpr(),
        "fill-extrusion-opacity": cssNumVar("--shadow-2020-opacity", 0.2),
        "fill-extrusion-vertical-gradient": false,
      },
    });
  }
  // 「真上 × 人口」のとき：「5人未満」（淡い黄色）のメッシュに、凡例の色見本と同じ薄い輪郭（地面の線。真上では柱の上面と重なる）。
  // feature-state の人口で判定するので年を動かしても式は変えない
  if (!map.getLayer("mesh-pop-outline")) {
    map.addLayer({
      id: "mesh-pop-outline",
      type: "line",
      source: "mesh",
      layout: { visibility: outlineVisibility() },
      paint: {
        "line-color": cssVar("--swatch-border"),
        "line-width": 1,
        "line-opacity": outlineOpacityExpr(),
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
  // カード・地区名で強調したメッシュの枠（地面の線）
  if (!map.getLayer("mesh-focus")) {
    map.addLayer({
      id: "mesh-focus",
      type: "line",
      source: "mesh",
      filter: focusFilter ?? ["==", ["get", "MESH_ID"], ""],
      layout: { visibility: focusFilter ? "visible" : "none", "line-join": "round" },
      paint: { "line-color": cssVar("--focus"), "line-width": 2.5 },
    });
  }
  // 上位18の柱の頭（2020年の高さ）に付ける黄色の枠。地面の黄色い線は柱に隠れるため
  if (!map.getLayer("mesh-top18-cap")) {
    map.addLayer({
      id: "mesh-top18-cap",
      type: "fill-extrusion",
      source: "mesh-frame",
      filter: IS_TOP18,
      layout: { visibility: top18 ? "visible" : "none" },
      paint: {
        "fill-extrusion-color": cssVar("--top18"),
        "fill-extrusion-height": ["+", HEIGHT_2020, 2],
        "fill-extrusion-base": ["max", 0, ["-", HEIGHT_2020, TOP18_CAP_M]],
        "fill-extrusion-opacity": 1,
        "fill-extrusion-vertical-gradient": false,
      },
    });
  }
  if (!map.getLayer("mesh-top18")) {
    map.addLayer({
      id: "mesh-top18",
      type: "line",
      source: "mesh",
      filter: IS_TOP18,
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
  // 背景地図の切り替えでソースを作り直すと feature-state が消えるので、表示中の位置を入れ直す
  applyPosition(map);
  applyHighlight(map);
}

/**
 * 強調の状態（上位18／カード・地区名の強調／なし）をレイヤに反映する。
 * 上位18：上位18の柱は選択した年に関係なく2020年の高さで描き、頭に黄色の枠を付ける。
 * カードの強調：対象の柱は選択した年の高さのまま、地面に枠を付ける。
 * どちらも、対象以外の柱は平らにせず、選択した年の高さのまま元の色で薄くする（推計上0の灰色と区別するため、灰色にはしない）
 */
function applyHighlight(map) {
  const target = top18On ? IS_TOP18 : focusFilter;
  for (const id of ["mesh-top18", "mesh-top18-cap"]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", top18On ? "visible" : "none");
  }
  if (map.getLayer("mesh-focus")) {
    map.setLayoutProperty("mesh-focus", "visibility", focusFilter && !top18On ? "visible" : "none");
    if (focusFilter) map.setFilter("mesh-focus", focusFilter);
  }
  // 高齢化率モードの参考値の単位は、柱のレイヤから外して斜線のレイヤで描く
  const small = agedSmallFilter();
  const both = (a, b) => (a && b ? ["all", a, b] : a ?? b);
  if (map.getLayer("mesh-aged-small")) {
    map.setLayoutProperty("mesh-aged-small", "visibility", small ? "visible" : "none");
    if (small) {
      map.setFilter("mesh-aged-small", both(target, small));
      map.setPaintProperty("mesh-aged-small", "fill-extrusion-height", top18On ? HEIGHT_2020 : heightExpr());
    }
  }
  if (map.getLayer("mesh-columns")) {
    map.setFilter("mesh-columns", both(target, small ? ["!", small] : null));
    map.setPaintProperty("mesh-columns", "fill-extrusion-height", top18On ? HEIGHT_2020 : heightExpr());
    map.setPaintProperty("mesh-columns", "fill-extrusion-color", columnColorExpr());
  }
  if (map.getLayer("mesh-columns-dim")) {
    map.setLayoutProperty("mesh-columns-dim", "visibility", target ? "visible" : "none");
    if (target) map.setFilter("mesh-columns-dim", ["!", target]);
  }
  // 2020年の影は、上位18（すでに2020年の高さ）には描かない
  if (map.getLayer("mesh-shadow")) map.setFilter("mesh-shadow", top18On ? NOT_TOP18 : null);
}

export function setTop18(map, on) {
  top18On = on;
  if (on) focusFilter = null;
  applyHighlight(map);
}

/** カード・地区名からの強調。filter はメッシュの条件の式（null で解除）。上位18の強調は解除する */
export function setFocus(map, filter) {
  focusFilter = filter;
  if (filter) top18On = false;
  applyHighlight(map);
}

export function setSelected(map, meshId) {
  if (map.getLayer("mesh-selected")) map.setFilter("mesh-selected", ["==", ["get", "MESH_ID"], meshId ?? ""]);
}

/** クリック位置のメッシュの属性（柱、なければ地面の面）。無ければ null */
export function meshAt(map, point) {
  const layers = ["mesh-columns", "mesh-aged-small", "mesh-columns-dim", "mesh-hit"].filter((id) => map.getLayer(id));
  const hit = map.queryRenderedFeatures(point, { layers })[0];
  return hit ? hit.properties : null;
}

/** スライダー位置 pos での各メッシュの人口（前後の5年値の直線補間）を feature-state に入れる */
function applyPosition(map) {
  if (!currentYears || !map.getSource("mesh")) return;
  const years = currentYears;
  const i0 = Math.min(Math.floor(currentPos), years.length - 2);
  const f = Math.min(1, Math.max(0, currentPos - i0));
  const k0 = `PTN_${years[i0]}`, k1 = `PTN_${years[i0 + 1]}`;
  const hasFrame = !!map.getSource("mesh-frame");
  // 高齢化率：表示中の5年が年齢別のデータのない年（2020年）なら色を付けない（−1）。
  // それ以外は前後の5年値の直線補間。2020〜2025年の間は2025年の値。片方が無い（推計上0）ときはもう片方
  const shownYear = years[Math.round(currentPos)];
  const hasAge = (y) => agedMap.years.includes(y);
  const ya = hasAge(years[i0]) ? years[i0] : years[i0 + 1];
  const fa = hasAge(years[i0]) ? f : 1;
  for (const feat of meshFeatures) {
    const p = feat.properties;
    const pop = p[k0] * (1 - f) + p[k1] * f;
    let aged = -1;
    let agedSmall = 0;
    if (hasAge(shownYear)) {
      const a0 = p[`AGED_${ya}`], a1 = p[`AGED_${years[i0 + 1]}`];
      const v = a0 == null ? a1 : a1 == null ? a0 : a0 * (1 - fa) + a1 * fa;
      if (v != null) aged = v;
      agedSmall = p[`AGED_${shownYear}`] != null && p[`AGEDPOP_${shownYear}`] < agedMap.small_threshold ? 1 : 0;
    }
    map.setFeatureState({ source: "mesh", id: p.MESH_ID }, { pop, aged, agedSmall });
    if (hasFrame) map.setFeatureState({ source: "mesh-frame", id: p.MESH_ID }, { pop });
  }
}

/**
 * スライダーの位置 pos（0＝最初の年、小数可）に合わせて柱の高さを変える。
 * 高さは前後の5年値の直線補間（例：pos=1.4 → 2025年×0.6＋2030年×0.4）。アニメーションは呼び出し側（controls.js）が持つ
 */
export function setPosition(map, years, pos) {
  currentYears = years;
  currentPos = pos;
  applyPosition(map);
}

/** 色の意味（rate＝維持率／pop＝人口）を切り替える。切り替えたときに1回だけ呼ぶ（年を動かしても式は変えない） */
export function setColorMode(map, mode) {
  if (mode === colorMode) return;
  colorMode = mode;
  applyHighlight(map); // 参考値の斜線のレイヤの表示（高齢化率モードだけ）
  if (map.getLayer("mesh-columns")) map.setPaintProperty("mesh-columns", "fill-extrusion-color", columnColorExpr());
  if (map.getLayer("mesh-columns-dim")) map.setPaintProperty("mesh-columns-dim", "fill-extrusion-color", colorExpr());
  if (map.getLayer("mesh-shadow")) map.setPaintProperty("mesh-shadow", "fill-extrusion-color", shadowColorExpr());
  if (map.getLayer("mesh-pop-outline")) {
    map.setLayoutProperty("mesh-pop-outline", "visibility", outlineVisibility());
    map.setPaintProperty("mesh-pop-outline", "line-opacity", outlineOpacityExpr());
  }
}

/** 2020年の影の表示（斜め＝表示、真上＝非表示） */
export function setShadowVisible(map, visible) {
  shadowVisible = visible;
  if (map.getLayer("mesh-shadow")) map.setLayoutProperty("mesh-shadow", "visibility", visible ? "visible" : "none");
  if (map.getLayer("mesh-pop-outline")) {
    map.setLayoutProperty("mesh-pop-outline", "visibility", outlineVisibility());
    map.setPaintProperty("mesh-pop-outline", "line-opacity", outlineOpacityExpr());
  }
}

/** 横瀬川500m圏の表示・非表示 */
export function setRiverBuffer(map, on) {
  riverBufferOn = on;
  for (const id of ["river-buffer-fill", "river-buffer-line"]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }
}

/** 高齢化率の参考値（斜線）の単位を、表示中の5年に合わせる */
export function setAgedYear(map, year) {
  agedYear = year;
  applyHighlight(map);
}

/** 「選択した年に推計上0」の点線を、表示中の5年に合わせる */
export function setZeroYear(map, year) {
  if (map.getLayer("mesh-zero")) map.setFilter("mesh-zero", zeroFilter(year));
}

// 駅のラベル（HTML マーカー。地区のラベルと同じ理由）
export function addStationLabels(map, stations) {
  if (!stations) return [];
  return stations.features.map((f) => {
    const el = document.createElement("div");
    el.className = "station-label";
    el.innerHTML = `<span class="station-dot" aria-hidden="true"></span>${f.properties.name}`;
    return new maplibregl.Marker({ element: el, anchor: "left", offset: [-5, 0] })
      .setLngLat(f.geometry.coordinates)
      .addTo(map);
  });
}

/**
 * 横瀬川のラベル：川の名前、芦ヶ久保側の「上流」、町の北西の端の「下流（荒川へ）」。HTML のマーカー（地区のラベルと同じ理由）。
 * 位置は OSM の name=横瀬川 の線から決める：メッシュの範囲の中にある点のうち、最も南＝上流側・最も北＝下流側。
 * 名前は2つの駅の間の、柱の少ない芦ヶ久保寄り（横瀬駅から 2/3）に最も近い点
 */
export function addRiverLabels(map, rivers, mesh, stations) {
  if (!rivers) return [];
  const pts = rivers.features.filter((f) => f.properties.name === "横瀬川").flatMap((f) => f.geometry.coordinates);
  if (!pts.length) return [];
  const all = mesh.features.flatMap((f) => f.geometry.coordinates[0]);
  const [w, e] = [Math.min(...all.map((c) => c[0])), Math.max(...all.map((c) => c[0]))];
  const [s, n] = [Math.min(...all.map((c) => c[1])), Math.max(...all.map((c) => c[1]))];
  const inside = pts.filter(([x, y]) => x >= w && x <= e && y >= s && y <= n);
  if (!inside.length) return [];
  const up = inside.reduce((a, b) => (b[1] < a[1] ? b : a));
  const down = inside.reduce((a, b) => (b[1] > a[1] ? b : a));
  const yz = stations?.features.find((f) => f.properties.name === "横瀬駅")?.geometry.coordinates;
  const ak = stations?.features.find((f) => f.properties.name === "芦ヶ久保駅")?.geometry.coordinates;
  const mid = yz && ak ? [yz[0] + (ak[0] - yz[0]) * (2 / 3), yz[1] + (ak[1] - yz[1]) * (2 / 3)] : inside[Math.floor(inside.length / 2)];
  const name = inside.reduce((a, b) => (Math.hypot(b[0] - mid[0], b[1] - mid[1]) < Math.hypot(a[0] - mid[0], a[1] - mid[1]) ? b : a));
  const make = (text, cls, lngLat, anchor, offset) => {
    const el = document.createElement("div");
    el.className = `river-label ${cls}`;
    el.textContent = text;
    return new maplibregl.Marker({ element: el, anchor, offset }).setLngLat(lngLat).addTo(map);
  };
  return [
    make("横瀬川", "is-name", name, "top", [0, 6]),
    make("上流", "is-dir", up, "bottom-left", [6, -2]), // 点の右上に（スマホで下部パネルに掛からないように）
    make("下流（荒川へ）", "is-dir", down, "left", [8, 0]),
  ];
}

// 地区（大字）のラベル。背景地図にグリフ（フォント）がないため、地図の文字ではなく HTML のマーカーで出す
export function addAreaLabels(map, areas) {
  if (!areas) return [];
  return areas.features.map((f) => {
    const el = document.createElement("div");
    el.className = "area-label";
    el.textContent = f.properties.area;
    return new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([f.properties.label_lon, f.properties.label_lat])
      .addTo(map);
  });
}
