// 年スライダーと再生ボタン
// スライダーの位置は 0〜(年数−1) の小数で持つ（0＝2020年、1＝2025年…）。柱の高さは前後の5年値の直線補間で連続的に動かし、
// 年・人口などの表示は一番近い5年の値だけを出す（中間年の推計値は表示しない）。
export const PLAY_TOTAL_MS = 10_000; // 2020→2070 を約10秒
const SNAP_MS = 250; // 指を離したとき、一番近い5年へ戻る時間
const KEY_MS = 500; // キー操作で隣の5年へ動く時間
const STEP = 0.01; // ドラッグ中に連続的に動かすための細かい刻み

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * onPosition(pos)：柱の高さを更新する（毎フレーム呼ばれる。軽い処理だけにする）
 * onYear(year)：表示する5年値が変わったときだけ呼ばれる（数字・パネル・グラフの描き直し）
 */
export function initYearSlider({ years, initialYear, onPosition, onYear }) {
  const slider = document.getElementById("yearSlider");
  const ticks = document.getElementById("yearTicks");
  const labels = document.getElementById("tickLabels");
  const playButton = document.getElementById("playButton");
  const last = years.length - 1;

  slider.min = "0";
  slider.max = String(last);
  slider.step = String(STEP);
  ticks.innerHTML = years.map((_, i) => `<option value="${i}"></option>`).join("");
  labels.innerHTML = years.map((y) => `<span>${y}</span>`).join("");

  let pos = years.indexOf(initialYear);
  let shown = pos;
  let anim = null; // アニメーション（スナップ・キー操作・再生）の requestAnimationFrame
  let timer = null; // 動きを減らす設定での再生（setTimeout）
  let pending = null; // ドラッグ中の位置。1フレームに1回だけ反映する
  let playing = false;

  const setPos = (p, syncSlider = true) => {
    pos = Math.min(last, Math.max(0, p));
    if (syncSlider) slider.value = String(pos);
    onPosition(pos);
    const idx = Math.round(pos);
    if (idx !== shown) {
      shown = idx;
      onYear(years[idx]);
    }
    slider.setAttribute("aria-valuetext", `${years[idx]}年`);
  };

  const cancel = () => {
    if (anim !== null) cancelAnimationFrame(anim);
    if (timer !== null) clearTimeout(timer);
    anim = null;
    timer = null;
  };

  const animateTo = (target, duration, { linear = false, done } = {}) => {
    cancel();
    if (duration <= 0 || reducedMotion()) {
      setPos(target);
      done?.();
      return;
    }
    const from = pos;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      setPos(from + (target - from) * (linear ? t : easeInOut(t)));
      if (t < 1) anim = requestAnimationFrame(step);
      else {
        anim = null;
        done?.();
      }
    };
    anim = requestAnimationFrame(step);
  };

  const setPlaying = (on) => {
    playing = on;
    playButton.setAttribute("aria-pressed", String(on));
    playButton.setAttribute("aria-label", on ? "一時停止" : "2020年から2070年まで再生");
    playButton.textContent = on ? "❚❚" : "▶";
  };

  const stop = () => {
    cancel();
    if (playing) {
      setPlaying(false);
      // 途中で止めたら一番近い5年にそろえる
      animateTo(Math.round(pos), SNAP_MS);
    }
  };

  const play = () => {
    // 最初に再生したら、ボタンの光と横の一言を消す
    playButton.classList.remove("is-pulsing");
    document.getElementById("playHint")?.remove();
    if (pos >= last - 1e-6) setPos(0); // 2070年で止まっているときは 2020年から
    setPlaying(true);
    if (reducedMotion()) {
      // 動きを減らす設定では、5年ごとに切り替える
      const tick = () => {
        if (!playing) return;
        setPos(Math.min(last, Math.floor(pos + 1e-6) + 1));
        if (pos >= last) setPlaying(false);
        else timer = setTimeout(tick, PLAY_TOTAL_MS / last);
      };
      timer = setTimeout(tick, PLAY_TOTAL_MS / last);
      return;
    }
    // 2020→2070 を一定の速さで連続的に（残りの距離に比例した時間）
    animateTo(last, ((last - pos) / last) * PLAY_TOTAL_MS, { linear: true, done: () => setPlaying(false) });
  };

  playButton.addEventListener("click", () => (playing ? stop() : play()));

  // ドラッグ中：補間アニメーションなしで、指の位置にそのまま追従（1フレームに1回）
  slider.addEventListener("pointerdown", () => {
    if (playing) setPlaying(false);
    cancel();
  });
  slider.addEventListener("input", () => {
    if (playing) setPlaying(false);
    cancel();
    const first = pending === null;
    pending = Number(slider.value);
    if (first) {
      requestAnimationFrame(() => {
        const p = pending;
        pending = null;
        if (p !== null) setPos(p, false);
      });
    }
  });
  // 指を離したら一番近い5年へスナップ
  slider.addEventListener("change", () => {
    const p = pending ?? Number(slider.value);
    pending = null;
    pos = p;
    animateTo(Math.round(p), SNAP_MS);
  });
  // キー操作は5年ずつ（細かい刻みのままだと 0.01 ずつしか動かないため）
  slider.addEventListener("keydown", (e) => {
    const base = Math.round(pos);
    const target = {
      ArrowRight: base + 1, ArrowUp: base + 1, PageUp: base + 2,
      ArrowLeft: base - 1, ArrowDown: base - 1, PageDown: base - 2,
      Home: 0, End: last,
    }[e.key];
    if (target === undefined) return;
    e.preventDefault();
    if (playing) setPlaying(false);
    animateTo(Math.min(last, Math.max(0, target)), KEY_MS);
  });

  slider.value = String(pos);
  slider.setAttribute("aria-valuetext", `${years[pos]}年`);
  setPlaying(false);
}
