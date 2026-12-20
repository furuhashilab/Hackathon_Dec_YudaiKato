// 背景地図の定義と切り替え
// 帰属表示は各ソースが持つ（地理院タイルは下の attribution、OpenFreeMap はタイルの TileJSON の attribution）。
// setStyle で背景を替えると帰属表示も自動で入れ替わる。データの出典は addDataLayers() のソースが常に出す。

export const BASEMAPS = {
  pale: {
    label: "地理院 淡色",
    style: {
      version: 8,
      sources: {
        pale: {
          type: "raster",
          tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"],
          tileSize: 256,
          minzoom: 2,
          maxzoom: 18,
          attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>',
        },
      },
      layers: [{ id: "pale", type: "raster", source: "pale" }],
      // 彩度・不透明度・明るさは muteBasemap() が CSS 変数から入れる
    },
  },
  // OpenFreeMap（キー・登録不要、利用回数の制限なし、SLA なし）。帰属表示：OpenFreeMap © OpenMapTiles Data from OpenStreetMap
  osm: {
    label: "OpenFreeMap",
    style: "https://tiles.openfreemap.org/styles/positron",
  },
};

export const DEFAULT_BASEMAP = "pale";

const cssNum = (name, fallback) => {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
};

/**
 * 背景地図を控えめにする（データを主役にするため）。style.load のたびに呼ぶ。
 * 地理院淡色：グレー化と半透明（暗い版では明るさの上限を下げる）。
 * OpenFreeMap：もともと淡いので、文字・線・面の不透明度だけ下げる。
 */
export function muteBasemap(map, key) {
  if (key === "pale" && map.getLayer("pale")) {
    map.setPaintProperty("pale", "raster-saturation", cssNum("--basemap-saturation", -1));
    map.setPaintProperty("pale", "raster-opacity", cssNum("--basemap-opacity", 0.55));
    map.setPaintProperty("pale", "raster-brightness-max", cssNum("--basemap-brightness-max", 1));
    return;
  }
  if (key === "osm") {
    for (const layer of map.getStyle().layers) {
      try {
        if (layer.type === "symbol") {
          map.setPaintProperty(layer.id, "text-opacity", 0.55);
          map.setPaintProperty(layer.id, "icon-opacity", 0.55);
        } else if (layer.type === "line") {
          map.setPaintProperty(layer.id, "line-opacity", 0.5);
        } else if (layer.type === "fill") {
          map.setPaintProperty(layer.id, "fill-opacity", 0.6);
        }
      } catch {
        // 一部のレイヤでプロパティが使えなくても表示は続ける
      }
    }
  }
}

/**
 * 背景地図を切り替える。カメラ（中心・ズーム・傾き・向き）は切り替え後に戻す。
 * データのレイヤは呼び出し側の style.load で addDataLayers() により復元する。
 */
export function switchBasemap(map, key) {
  const camera = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  map.once("style.load", () => map.jumpTo(camera));
  map.setStyle(BASEMAPS[key].style, { diff: false });
}
