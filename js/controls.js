// 年スライダーと再生ボタン
export const PLAY_TOTAL_MS = 10_000; // 2020→2070 を約10秒

export function initYearSlider({ years, initialYear, onChange }) {
  const slider = document.getElementById("yearSlider");
  const ticks = document.getElementById("yearTicks");
  const labels = document.getElementById("tickLabels");
  const playButton = document.getElementById("playButton");

  slider.min = 0;
  slider.max = years.length - 1;
  slider.step = 1;
  slider.value = years.indexOf(initialYear);

  ticks.innerHTML = years.map((_, i) => `<option value="${i}"></option>`).join("");
  labels.innerHTML = years.map((y) => `<span>${y}</span>`).join("");

  const stepMs = PLAY_TOTAL_MS / (years.length - 1);
  let timer = null;

  const setPlaying = (playing) => {
    playButton.setAttribute("aria-pressed", String(playing));
    playButton.setAttribute("aria-label", playing ? "一時停止" : "2020年から2070年まで再生");
    playButton.textContent = playing ? "❚❚" : "▶";
  };

  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    setPlaying(false);
  };

  const go = (index, duration) => {
    slider.value = index;
    onChange(years[index], duration);
  };

  const play = () => {
    // 2070年で止まっているときは 2020年から
    if (Number(slider.value) >= years.length - 1) go(0, 0);
    setPlaying(true);
    timer = setInterval(() => {
      const next = Number(slider.value) + 1;
      go(next, stepMs * 0.9); // 次の年まで、ほぼ途切れずに高さを変える
      if (next >= years.length - 1) stop();
    }, stepMs);
  };

  playButton.addEventListener("click", () => (timer === null ? play() : stop()));
  // 再生中にスライダーを触ったら止める
  slider.addEventListener("pointerdown", stop);
  slider.addEventListener("keydown", stop);
  slider.addEventListener("input", () => {
    stop();
    onChange(years[Number(slider.value)]);
  });
  setPlaying(false);
}
