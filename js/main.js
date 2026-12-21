// 地図の初期化と状態管理
import { addAreaLabels, addDataLayers, addStationLabels, CLASSES, HEIGHT_PER_PERSON, meshAt, meshFrames, POP_CLASSES, popClass, setColorMode, setFocus, setPosition, setSelected, setShadowVisible, setTop18, setZeroYear } from "./layers.js?v=06163136";
import { initYearSlider } from "./controls.js?v=06163136";
import { BASEMAPS, DEFAULT_BASEMAP, muteBasemap, switchBasemap } from "./basemaps.js?v=06163136";
import { formatPop, formatRate, renderAreas, renderInsights, renderCensusCard, renderClusters, renderMesh, renderTown } from "./panel.js?v=06163136";

const DATA = {
  mesh: "./data/processed/yokoze_mesh.geojson",
  areas: "./data/processed/areas.geojson",
  rivers: "./data/processed/rivers.geojson",
  stations: "./data/processed/stations.geojson",
  summary: "./data/processed/summary.json",
};

const INITIAL_PITCH = 45;

// 地図のボタンの読み上げ名（MapLibre の locale）
const LOCALE = {
  "NavigationControl.ZoomIn": "拡大",
  "NavigationControl.ZoomOut": "縮小",
  "NavigationControl.ResetBearing": "方位を北に戻す（ドラッグで回転・傾き）",
  "AttributionControl.ToggleAttribution": "出典の表示を切り替え",
  "AttributionControl.MapFeedback": "地図へのフィードバック",
  "Popup.Close": "閉じる",
  "Map.Title": "地図",
  "Marker.Title": "地図のマーカー",
  "CooperativeGesturesHandler.WindowsHelpText": "Ctrl を押しながらスクロールで拡大・縮小",
  "CooperativeGesturesHandler.MacHelpText": "⌘ を押しながらスクロールで拡大・縮小",
  "CooperativeGesturesHandler.MobileHelpText": "2本の指で地図を動かせます",
};
const TOP_VIEW_MS = 800; // 真上／斜めの切り替え時間
const TOP_PITCH = 5; // 傾きがこの角度（度）未満なら「真上」とみなす（少し触っただけで切り替わらないように）

// 比較用：?theme=dark で背景を暗くした版。CSS 変数を読む前（レイヤ追加前）にクラスを付ける
const THEME = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
document.documentElement.classList.toggle("theme-dark", THEME === "dark");
const MOBILE = window.matchMedia("(max-width: 767px)");

const state = { focus: null, viewTop: false, colorMode: "rate", year: 2020, mesh: null, frames: null, areas: null, rivers: null, stations: null, summary: null, selectedId: null, top18: false, basemap: DEFAULT_BASEMAP };

const nf = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
const $ = (id) => document.getElementById(id);

function renderStat() {
  const pop = state.summary.town.population;
  const now = pop[String(state.year)];
  const base = pop["2020"];
  $("statYear").textContent = `${state.year}年`;
  $("statPop").textContent = `${nf.format(Math.round(now))}人`;
  const pct = ((now - base) / base) * 100;
  $("statDiff").textContent = state.year === 2020 ? "" : `2020年比 ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}

function selectedProps() {
  if (!state.selectedId) return null;
  return state.mesh.features.find((f) => f.properties.MESH_ID === state.selectedId)?.properties ?? null;
}

function renderPanel() {
  const { summary, year } = state;
  renderMesh($("meshSection"), summary, selectedProps(), year);
  renderTown($("townSection"), summary, year);
  renderAreas($("areaSection"), summary, year);
  renderClusters($("clusterSection"), summary, year);
  syncFocusButtons();
  updatePanelFade();
}

// ------------------------------------------- カード・地区名からの強調（data-focus）
// キー：town（全メッシュ）／area:<地区名>／cluster:isolated／cluster:main
function focusFilter(key) {
  if (key === "town") return ["has", "MESH_ID"];
  if (key.startsWith("area:")) return ["==", ["get", "area"], key.slice(5)];
  if (key === "cluster:isolated") return ["==", ["get", "isolated"], true];
  if (key === "cluster:main") return ["!=", ["get", "isolated"], true];
  return null;
}
function focusFeatures(key) {
  const fs = state.mesh.features;
  if (key.startsWith("area:")) return fs.filter((f) => f.properties.area === key.slice(5));
  if (key === "cluster:isolated") return fs.filter((f) => f.properties.isolated);
  if (key === "cluster:main") return fs.filter((f) => !f.properties.isolated);
  return fs;
}
function syncFocusButtons() {
  for (const b of document.querySelectorAll("[data-focus]")) {
    const on = b.dataset.focus === state.focus;
    if (b.tagName === "BUTTON") b.setAttribute("aria-pressed", String(on));
    else b.classList.toggle("is-active", on);
  }
}

function initFocus(map) {
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-focus]");
    if (!el) return;
    const key = el.dataset.focus;
    if (state.focus === key) {
      // もう一度押すと解除（視点はそのまま）
      state.focus = null;
      setFocus(map, null);
    } else {
      state.focus = key;
      setTop18UI(false); // 上位18の強調とは同時に使わない
      setFocus(map, focusFilter(key));
      if (MOBILE.matches) setSheetOpen(false); // スマホはシートを閉じて地図を見せる
      const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : TOP_VIEW_MS;
      const pitch = map.getPitch() < TOP_PITCH ? 0 : INITIAL_PITCH;
      map.easeTo({ ...cameraFor(map, focusFeatures(key), { pitch }), duration });
    }
    syncFocusButtons();
  });
}

/** パネルの下にまだ内容があるときだけ、下端をフェードさせる */
function updatePanelFade() {
  const panel = $("panel");
  panel.classList.toggle("has-more", panel.scrollTop + panel.clientHeight < panel.scrollHeight - 4);
}

// 凡例：維持率（斜め）は summary.json の class_counts、人口（真上）は表示中の年の区分ごとのメッシュ数
function renderLegend() {
  const { class_labels: labels, class_counts: counts } = state.summary;
  $("legendItems").innerHTML = CLASSES.map(
    (c) => `<li><span class="swatch swatch-${c}" aria-hidden="true"></span>${labels[c]}<span class="legend-count">${counts[c]}メッシュ</span></li>`,
  ).join("");
  renderPopLegend();
}

function renderPopLegend() {
  const n = Object.fromEntries(POP_CLASSES.map((c) => [c.key, 0]));
  for (const f of state.mesh.features) n[popClass(f.properties[`PTN_${state.year}`])]++;
  $("popLegendItems").innerHTML = POP_CLASSES.map(
    (c) => `<li><span class="swatch swatch-${c.key}" aria-hidden="true"></span>${c.label}<span class="legend-count">${n[c.key]}メッシュ</span></li>`,
  ).join("");
  $("popLegendYear").textContent = `${state.year}年`;
}

/** 見る角度（真上／斜め）：2020年の影と枠の表示と、角度ボタンの表示だけを変える（色は変えない） */
function applyTilt(map, top) {
  state.viewTop = top;
  setShadowVisible(map, !top);
  document.querySelector(".legend").classList.toggle("is-top", top);
  for (const b of document.querySelectorAll("[data-view-toggle]")) {
    b.textContent = top ? "斜めから見る" : "真上から見る";
    b.setAttribute("aria-pressed", String(top));
  }
}

/** 色の意味（rate＝維持率／pop＝人口）：地図の色・影の色・凡例・切り替えボタンをそろえる */
function applyColorMode(map, mode) {
  state.colorMode = mode;
  setColorMode(map, mode);
  document.querySelector(".legend").classList.toggle("is-pop", mode === "pop");
  for (const b of document.querySelectorAll("[data-color-mode]")) {
    b.setAttribute("aria-pressed", String(b.dataset.colorMode === mode));
  }  refreshTooltip();
}

function initColorSwitch(map) {
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-color-mode]");
    if (b && b.dataset.colorMode !== state.colorMode) applyColorMode(map, b.dataset.colorMode);
  });
  applyColorMode(map, state.colorMode);
}

const pctText = (to, from) => {
  const p = ((to - from) / from) * 100;
  return `${p >= 0 ? "+" : "−"}${Math.abs(p).toFixed(1)}%`;
};

/** 減少率（0〜1）を「n割以上」に。切り捨てなので「以上」が必ず正しい（例：0.632 → 6割以上） */
const declineWari = (to, from) => `${Math.floor(((from - to) / from) * 10)}割以上`;

// 見出し：数値と「n割以上」の表現は summary.json から計算する
function renderSummaryBar() {
  const { town, clusters } = state.summary;
  const p20 = town.population["2020"], p70 = town.population["2070"];
  const iso = clusters.isolated.population;
  const span = Number(state.summary.years.at(-1)) - Number(state.summary.years[0]);
  const verb = p70 < p20 ? `${declineWari(p70, p20)}減る` : `${pctText(p70, p20)}`;
  $("summaryHead").textContent = `横瀬町の人口は、${span}年で${verb}`;
  // 区切りごとに折り返す（途中で切れないように）
  $("summarySub").innerHTML =
    `<span class="nowrap">${nf.format(Math.round(p20))}人（2020年）→ ${nf.format(Math.round(p70))}人（2070年推計）</span>｜<span class="nowrap">離れた居住地は${declineWari(iso["2070"], iso["2020"])}減</span>`;
  // バーの高さ（折り返しで変わる）を CSS 変数に入れ、地図・パネル・凡例の上端をそろえる
  const bar = $("summaryBar");
  const setH = () => document.documentElement.style.setProperty("--bar-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  setH();
  new ResizeObserver(setH).observe(bar);
}

// 真上から見る／斜めから見る。PC は地図右上（ズームボタンの下）、スマホは下部パネルのボタン（どちらも data-view-toggle）
class ViewToggleControl {
  onAdd() {
    this._el = document.createElement("div");
    this._el.className = "maplibregl-ctrl maplibregl-ctrl-group view-toggle-ctrl";
    this._el.innerHTML = '<button type="button" class="view-toggle-btn" data-view-toggle aria-pressed="false">真上から見る</button>';
    return this._el;
  }
  onRemove() {
    this._el.remove();
  }
}

// 初期表示に戻る（PC はズームボタンの下）。視点・角度・色を最初の状態（斜め＋維持率）に戻す
class ResetViewControl {
  constructor(onReset) {
    this._onReset = onReset;
  }
  onAdd() {
    this._el = document.createElement("div");
    this._el.className = "maplibregl-ctrl maplibregl-ctrl-group reset-view-ctrl";
    this._el.innerHTML = '<button type="button" class="reset-view-btn" aria-label="初期表示に戻る" title="初期表示に戻る"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3.5 9.5 10 4l6.5 5.5M5.5 8v7.5h3.2v-4.2h2.6v4.2h3.2V8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg></button>';
    this._el.querySelector("button").addEventListener("click", () => this._onReset());
    return this._el;
  }
  onRemove() {
    this._el.remove();
  }
}

/**
 * 真上から見るときの視点。メインの塊に合わせて寄せ（色の付いた部分を大きく）、
 * そのうえで全メッシュが凡例・下部パネル・右上のボタンに重ならず地図内に収まるまでズームを下げる。
 * 真上（pitch 0）なので、画面上の位置は Web メルカトルの計算だけで求める（地図を仮に動かさない）。
 */
function topCamera(map, mesh) {
  const box = map.getContainer().getBoundingClientRect();
  const a = freeArea(map, 16);
  const ringsOf = (fs) => fs.map((f) => f.geometry.coordinates[0]);
  const bboxOf = (rings) => {
    const xs = rings.flat().map((c) => c[0]), ys = rings.flat().map((c) => c[1]);
    return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
  };
  const main = mesh.features.filter((f) => !f.properties.isolated);
  const cam = map.cameraForBounds(bboxOf(ringsOf(main)), {
    padding: { left: a.left, right: box.width - a.right, top: a.top, bottom: box.height - a.bottom },
    bearing: 0,
  });
  if (!cam) return null;
  const rel = (el) => {
    const r = el?.getBoundingClientRect();
    return r && r.width > 0 ? { l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top } : null;
  };
  const blocks = [rel(document.querySelector(".legend")), rel(document.querySelector(".controls")), rel(map.getContainer().querySelector(".maplibregl-ctrl-top-right"))].filter(Boolean);
  // 帰属表示（PC では地図の下端に2行）は色の付くメッシュだけが避ける。「2070年までに推計上0」の灰色は下に入ってよい
  const attrib = rel(map.getContainer().querySelector(".maplibregl-ctrl-bottom-right"));
  const center = maplibregl.MercatorCoordinate.fromLngLat(cam.center);
  const corners = mesh.features.flatMap((f) => {
    const [[w, s], [e, n]] = bboxOf([f.geometry.coordinates[0]]);
    const grey = f.properties.class === "zero";
    return [[w, s], [e, s], [e, n], [w, n]].map((c) => ({ m: maplibregl.MercatorCoordinate.fromLngLat(c), grey }));
  });
  const M = 2; // 余白（px）
  // ズーム z で中心を画面上 (dx, dy) ずらしたとき、全メッシュが地図内に収まり、凡例などに重ならないか
  const fits = (z, dx, dy) => {
    const scale = 512 * 2 ** z;
    const inside = (r, x, y) => x > r.l - M && x < r.r + M && y > r.t - M && y < r.b + M;
    return corners.every(({ m, grey }) => {
      const x = (m.x - center.x) * scale + box.width / 2 - dx;
      const y = (m.y - center.y) * scale + box.height / 2 - dy;
      if (x < M || y < M || x > box.width - M || y > box.height - M) return false;
      if (!grey && attrib && inside(attrib, x, y)) return false;
      return !blocks.some((r) => inside(r, x, y));
    });
  };
  // 大きいズームから順に、中心のずらし方（メインの塊の中心に近い順）を試し、最初に収まったものを使う
  const STEP = 16, RANGE = 240;
  const offsets = [];
  for (let dx = -RANGE; dx <= RANGE; dx += STEP) for (let dy = -RANGE; dy <= RANGE; dy += STEP) offsets.push([dx, dy]);
  offsets.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
  for (let z = cam.zoom; z > cam.zoom - 2; z -= 0.05) {
    const hit = offsets.find(([dx, dy]) => fits(z, dx, dy));
    if (hit) {
      const scale = 512 * 2 ** z;
      const c = new maplibregl.MercatorCoordinate(center.x + hit[0] / scale, center.y + hit[1] / scale).toLngLat();
      return { center: c, zoom: z, pitch: 0, bearing: 0 };
    }
  }
  return { center: cam.center, zoom: cam.zoom - 2, pitch: 0, bearing: 0 };
}

// 色の意味（PC：地図右上の「真上から見る」の下。スマホは下部パネルの同じ形のボタン）
class ColorModeControl {
  onAdd() {
    this._el = document.createElement("div");
    this._el.className = "maplibregl-ctrl color-seg color-seg-ctrl";
    this._el.setAttribute("role", "group");
    this._el.setAttribute("aria-label", "色の意味");
    this._el.innerHTML =
      '<span class="color-seg-label">色</span><span class="color-seg-buttons">' +
      '<button type="button" data-color-mode="rate" aria-pressed="true">維持率</button>' +
      '<button type="button" data-color-mode="pop" aria-pressed="false">人口</button></span>';
    return this._el;
  }
  onRemove() {
    this._el.remove();
  }
}

function initViewToggle(map, mesh) {
  let tilted = null; // 真上に切り替える前の視点（戻すときに使う）
  // 手で傾けたとき（pitchend）は影と枠の表示だけを変え、色は変えない
  const update = () => applyTilt(map, map.getPitch() < TOP_PITCH);
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-view-toggle]")) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : TOP_VIEW_MS;
    if (map.getPitch() < TOP_PITCH) {
      applyTilt(map, false); // 傾け始めと同時に影と枠を戻す
      applyColorMode(map, "rate"); // 角度ボタンで斜めにしたら、色の初期値は維持率（その後は色ボタンで自由に変えられる）
      map.easeTo({ ...(tilted ?? { pitch: INITIAL_PITCH }), duration });
    } else {
      applyTilt(map, true); // 真上へ動き始めと同時に影と枠を消す
      applyColorMode(map, "pop"); // 角度ボタンで真上にしたら、色の初期値は人口
      tilted = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      map.easeTo({ ...(topCamera(map, mesh) ?? {}), pitch: 0, bearing: 0, duration });
    }
  });
  map.on("pitchend", update);
  update();
}

// 凡例（スマホでは折りたたみ。初期状態は閉じて「凡例」ボタンだけ）
function initLegendToggle() {
  const legend = document.querySelector(".legend");
  const button = $("legendToggle");
  button.addEventListener("click", () => {
    const open = !legend.classList.contains("is-open");
    legend.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", String(open));
  });
}

// ホバーのツールチップ（マウスのある PC のみ）。年が変わったら表示中のものも書き換える（refreshTooltip）
const CAN_HOVER = window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 768px)");
let refreshTooltip = () => {};

function tooltipHTML(p) {
  const { year, summary } = state;
  const v = p[`PTN_${year}`];
  const popItem = POP_CLASSES.find((c) => c.key === popClass(v));
  // 人口モードでは、選択した年の人口の区分の色見本を付ける（地図の柱の色と同じ）
  const popSwatch = state.colorMode === "pop" ? `<span class="swatch swatch-${popItem.key}" aria-hidden="true" title="${popItem.label}"></span>` : "";
  const rate = p.class === "zero"
    ? summary.class_labels.zero
    : `維持率 <b class="tip-num">${formatRate(p.ratio_2070)}</b>（${summary.class_labels[p.class]}）`;
  return `<div class="tip-area">${p.area}</div>` +
    `<div class="tip-row">${popSwatch}${year}年 <b>${formatPop(v)}</b></div>` +
    (year === 2070 ? "" : `<div class="tip-row tip-sub">2070年 ${formatPop(p.PTN_2070)}</div>`) +
    `<div class="tip-class"><span class="swatch swatch-${p.class}" aria-hidden="true"></span>${rate}</div>`;
}

function initTooltip(map) {
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "mesh-tip", offset: 12, maxWidth: "260px" });
  let last = null; // 最後にホバーした位置（年が変わったときに同じ場所で描き直す）
  const show = (point, lngLat) => {
    const p = meshAt(map, point);
    if (!p) { popup.remove(); last = null; return; }
    last = { point, lngLat };
    popup.setLngLat(lngLat).setHTML(tooltipHTML(p)).addTo(map);
  };
  map.on("mousemove", (e) => {
    if (!CAN_HOVER.matches) return;
    show(e.point, e.lngLat);
  });
  map.getCanvas().addEventListener("mouseleave", () => { popup.remove(); last = null; });
  refreshTooltip = () => {
    if (last && popup.isOpen()) show(last.point, last.lngLat);
  };
}

function meshBounds(fc) {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of fc.features) {
    for (const [x, y] of f.geometry.coordinates[0]) {
      w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y);
    }
  }
  return [[w, s], [e, n]];
}

// ---------------------------------------------------- パネル（スマホはボトムシート）
function setSheetOpen(open) {
  $("panel").classList.toggle("is-open", open);
  $("panelOpen").setAttribute("aria-expanded", String(open));
}

function initPanelControls() {
  $("panelOpen").addEventListener("click", () => setSheetOpen(!$("panel").classList.contains("is-open")));
  $("panelClose").addEventListener("click", () => setSheetOpen(false));
  const dialog = $("aboutDialog");
  $("aboutButton").addEventListener("click", () => dialog.showModal());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // 外側のクリックで閉じる
}

// 発表モード（PC）：右パネルを畳んで地図を広げる。もう一度押すと戻る
function initPresentMode(map) {
  const button = $("presentButton");
  button.addEventListener("click", () => {
    const on = !document.body.classList.contains("is-presenting");
    document.body.classList.toggle("is-presenting", on);
    button.setAttribute("aria-pressed", String(on));
    button.textContent = on ? "パネルを表示" : "地図を広げる";
    map.resize();
  });
}

/** 地図の中で、凡例・下部パネル・右上のボタンを除いた「町を置ける領域」（地図コンテナ内の座標） */
function freeArea(map, topExtra) {
  const box = map.getContainer().getBoundingClientRect();
  const controls = document.querySelector(".controls").getBoundingClientRect();
  const legend = document.querySelector(".legend").getBoundingClientRect();
  return MOBILE.matches
    // スマホはデータを下に寄せる（fitCamera）ので、右上のズームボタンとは重ならない。左右は端まで使う
    ? { left: 10, right: box.width - 10, top: legend.bottom - box.top + topExtra, bottom: controls.top - box.top - 10 }
    : { left: legend.right - box.left + 16, right: box.width - 48, top: topExtra, bottom: controls.top - box.top - 16 };
}

/**
 * features（メッシュ）が「町を置ける領域」に収まる最大の大きさになる視点を求めて、地図をそこへ動かす（jumpTo）。
 * 傾けた状態で範囲の四隅と各メッシュの柱の頭（全年の最大の高さ）を画面に投影し、はみ出し・余りに応じてズームと中心を数回補正する
 * （柱の頭を入れるのは、背の高い柱が地図の上端＝結論バーの下で切れないようにするため）。
 * スマホは縦に余りが出やすいので、データを領域の下側に寄せる（下の空いた部分を使う）
 */
function fitCamera(map, features, { pitch = INITIAL_PITCH, maxZoom = 15 } = {}) {
  const target = freeArea(map, 14);
  const [[w, s], [e, n]] = meshBounds({ features });
  const ground = [[w, s], [e, s], [e, n], [w, n]].map((c) => ({ m: maplibregl.MercatorCoordinate.fromLngLat(c), h: 0 }));
  const tops = pitch < TOP_PITCH ? [] : features.map((f) => {
    const ring = f.geometry.coordinates[0];
    const lng = ring.reduce((a, c) => a + c[0], 0) / ring.length, lat = ring.reduce((a, c) => a + c[1], 0) / ring.length;
    const maxPop = Math.max(...state.summary.years.map((y) => f.properties[`PTN_${y}`]));
    return { m: maplibregl.MercatorCoordinate.fromLngLat([lng, lat]), h: maxPop * HEIGHT_PER_PERSON };
  });
  const points = [...ground, ...tops];
  // 高さ付きの投影（MapLibre の内部 API。無い版では地面の投影で代用）
  const project = (pt) => (typeof map.transform.coordinatePoint === "function"
    ? map.transform.coordinatePoint(pt.m, pt.h)
    : map.project(pt.m.toLngLat()));
  map.jumpTo({ center: [(w + e) / 2, (s + n) / 2], zoom: 12, pitch, bearing: 0 });
  for (let i = 0; i < 8; i++) {
    const pts = points.map(project);
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const dataH = Math.max(...ys) - Math.min(...ys);
    const k = Math.min((target.right - target.left) / (Math.max(...xs) - Math.min(...xs)), (target.bottom - target.top) / dataH);
    const mid = map.unproject([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
    const wantY = MOBILE.matches ? target.bottom - dataH / 2 : (target.top + target.bottom) / 2;
    const want = map.unproject([(target.left + target.right) / 2, wantY]);
    const c = map.getCenter();
    map.jumpTo({ center: [c.lng + (mid.lng - want.lng), c.lat + (mid.lat - want.lat)], zoom: Math.min(maxZoom, map.getZoom() + Math.log2(k)) });
  }
  return { center: map.getCenter(), zoom: map.getZoom(), pitch, bearing: 0 };
}

/** 現在の視点を動かさずに、features に合わせた視点を計算する */
function cameraFor(map, features, opts) {
  const now = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  const cam = fitCamera(map, features, opts);
  map.jumpTo(now);
  return cam;
}

/** パンできる範囲：メッシュの範囲を上下左右に広げた矩形（横瀬町の周辺） */
function panBounds(bounds) {
  const [[w, s], [e, n]] = bounds;
  const dx = (e - w) * 1.2, dy = (n - s) * 1.6;
  return [[w - dx, s - dy], [e + dx, n + dy]];
}

function initTop18(map) {
  const button = $("top18Button");
  const message = $("top18Message");
  const { top18, town } = state.summary;
  const inhabited2070 = state.mesh.features.filter((f) => f.properties.PTN_2070 > 0).length;
  message.innerHTML =
    `2070年の町全体 ${nf.format(Math.round(town.population["2070"]))}人 ≒ 2020年の上位18ブロック ${nf.format(Math.round(top18.population_2020))}人` +
    `<span class="top18-sub">黄色の枠の柱は2020年の高さ。2070年も${inhabited2070}メッシュに人が住む推計です</span>`;
  button.addEventListener("click", () => {
    setTop18UI(!state.top18);
    if (state.top18) {
      state.focus = null; // カードの強調は解除（setTop18 がレイヤ側も解除する）
      syncFocusButtons();
    }
    setTop18(map, state.top18);
  });
}

/** 上位18ボタンの表示と state だけを変える（レイヤは呼び出し側） */
function setTop18UI(on) {
  state.top18 = on;
  $("top18Button").setAttribute("aria-pressed", String(on));
  $("top18Message").hidden = !on;
}

// 背景地図の切り替え。年・選択メッシュ・上位18の状態は state に持ち、style.load で addDataLayers() が復元する
function initBasemapSwitch(map) {
  const box = $("basemapSwitch");
  for (const [key, b] of Object.entries(BASEMAPS)) {
    const label = document.createElement("label");
    label.innerHTML = `<input type="radio" name="basemap" value="${key}"${key === state.basemap ? " checked" : ""}><span>${b.label}</span>`;
    box.append(label);
  }
  box.addEventListener("change", (e) => {
    const key = e.target.value;
    if (key === state.basemap) return;
    state.basemap = key;
    switchBasemap(map, key);
  });
}

const fetchJSON = (url) =>
  fetch(url).then((r) => {
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.json();
  });

function hideLoading() {
  $("loading").hidden = true;
}

async function main() {
  // 人口（メッシュ）と集計は必須。河川・駅・地区境界は個別に読み、失敗しても地図は出す
  const optional = Promise.allSettled([DATA.areas, DATA.rivers, DATA.stations].map(fetchJSON));
  const [mesh, summary] = await Promise.all([fetchJSON(DATA.mesh), fetchJSON(DATA.summary)]);
  const [areas, rivers, stations] = (await optional).map((r, i) => {
    if (r.status === "fulfilled") return r.value;
    console.warn(`${["地区境界", "河川", "駅"][i]}を読み込めませんでした`, r.reason);
    return null;
  });
  Object.assign(state, { mesh, frames: meshFrames(mesh), areas, rivers, stations, summary, years: summary.years });
  renderSummaryBar();
  renderStat();
  renderLegend();
  renderPanel();
  renderCensusCard($("censusSection"), summary);
  renderInsights($("insightSection"), summary, mesh);
  syncFocusButtons();
  for (const el of document.querySelectorAll("[data-height-scale]")) {
    el.textContent = `高さ：1人＝${HEIGHT_PER_PERSON}m（100人＝${100 * HEIGHT_PER_PERSON}m）。建物や標高ではありません`;
  }
  initPanelControls();
  initLegendToggle();

  const bounds = meshBounds(mesh);
  const map = new maplibregl.Map({
    container: "map",
    style: BASEMAPS[state.basemap].style,
    center: [139.125, 35.975],
    zoom: 12,
    maxPitch: 70,
    attributionControl: { compact: true },
    locale: LOCALE,
  });
  map.once("load", hideLoading);
  map.setMaxBounds(panBounds(bounds));
  // 初期視点。帰属表示の行数（出典が届くと増える／スマホで畳むと減る）で下部パネルの位置が変わるので、
  // 利用者がまだ地図を動かしていない間は、そのたびに合わせ直す（refitInitial）
  let autoFit = true, fitting = false;
  const refitInitial = () => {
    if (!autoFit) return;
    fitting = true;
    fitCamera(map, mesh.features);
    fitting = false;
  };
  refitInitial();
  map.on("movestart", () => { if (!fitting) autoFit = false; });
  // スマホでは帰属表示を最初から畳む（ⓘで開閉）。MapLibre は compact でも、出典が届いた時点で開いた状態にするため、
  // 利用者がⓘを押すまでは、出典が更新されるたびに畳む
  if (MOBILE.matches) {
    let userToggled = false;
    const minimizeAttrib = () => {
      const el = map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
      if (!el || userToggled) return;
      el.classList.remove("maplibregl-compact-show");
      el.removeAttribute("open");
    };
    map.getContainer().addEventListener("click", (e) => {
      if (e.target.closest(".maplibregl-ctrl-attrib-button")) userToggled = true;
    }, true);
    map.on("styledata", minimizeAttrib);
    map.on("sourcedata", minimizeAttrib);
    map.once("load", minimizeAttrib);
  }
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  map.addControl(new ResetViewControl(() => {
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : TOP_VIEW_MS;
    applyTilt(map, false);
    applyColorMode(map, "rate");
    map.easeTo({ ...cameraFor(map, mesh.features), duration });
  }), "top-right");
  map.addControl(new ViewToggleControl(), "top-right");
  map.addControl(new ColorModeControl(), "top-right");
  window.yokozeMap = map; // デバッグ用

  // 下部の操作パネルが帰属表示（出典）を隠さないよう、帰属表示の高さを CSS 変数に入れる
  const attrib = map.getContainer().querySelector(".maplibregl-ctrl-bottom-right");
  if (attrib) {
    let lastH = null;
    new ResizeObserver(() => {
      const h = Math.ceil(attrib.getBoundingClientRect().height);
      document.documentElement.style.setProperty("--attrib-h", `${h}px`);
      if (h !== lastH) {
        lastH = h;
        refitInitial();
      }
    }).observe(attrib);
  }

  map.on("style.load", () => {
    muteBasemap(map, state.basemap);
    addDataLayers(map, state);
    setTop18(map, state.top18);
    hideLoading(); // 柱が出たら消す（背景のタイルの読み込み完了＝load は待たない）
  });
  addAreaLabels(map, areas);
  addStationLabels(map, stations);
  initTop18(map);
  initFocus(map);
  initBasemapSwitch(map);
  initPresentMode(map);
  initTooltip(map);
  initViewToggle(map, mesh);
  initColorSwitch(map);

  const selectMesh = (id) => {
    state.selectedId = id;
    setSelected(map, id);
    renderMesh($("meshSection"), summary, selectedProps(), state.year);
    if (id) {
      if (MOBILE.matches) setSheetOpen(true);
      $("meshSection").scrollIntoView({ block: "start", behavior: "smooth" }); // 詳細をパネルの上端に（カードの直下）
    }
    updatePanelFade();
  };
  map.on("click", (e) => selectMesh(meshAt(map, e.point)?.MESH_ID ?? null));
  $("meshSection").addEventListener("click", (e) => {
    if (e.target.closest("[data-mesh-close]")) selectMesh(null);
  });
  $("panel").addEventListener("scroll", updatePanelFade, { passive: true });
  new ResizeObserver(updatePanelFade).observe($("panel"));
  map.on("mousemove", (e) => {
    map.getCanvas().style.cursor = meshAt(map, e.point) ? "pointer" : "";
  });

  initYearSlider({
    years: summary.years,
    initialYear: state.year,
    // 毎フレーム：柱の高さだけ（式の差し替え）
    onPosition: (pos) => setPosition(map, summary.years, pos),
    // 表示する5年値が変わったときだけ：数字・点線・パネル・グラフ
    onYear: (year) => {
      state.year = year;
      setZeroYear(map, year);
      renderPopLegend();
      renderStat();
      renderPanel();
      refreshTooltip();
    },
  });
}

main().catch((err) => {
  console.error(err);
  $("statPop").textContent = "データを読み込めませんでした";
  $("loading").classList.add("is-error");
  $("loading").querySelector(".spinner").hidden = true;
  $("loadingText").textContent = "データを読み込めませんでした。ページを再読み込みしてください";
});
