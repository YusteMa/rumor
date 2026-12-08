// La luz de la portada (SPEC §10.2).
//
// Detrás del titular, las tres barras del icono de Rumor se vuelven haces de
// luz. El sonido lo pone el panel de verdad, metido en un <iframe> más abajo:
// cuando suena, el panel cuenta qué color suena y cómo es su espectro
// (player.ts lo reparte), y los haces le siguen. Cada haz es una parte del sonido:
//   marrón → graves (20–250 Hz), rosa → medios (250 Hz–2 kHz), blanco → agudos.

import type { Color, Player } from "./player";

// ---------- Bandas del espectro ----------

// Las 64 bandas que manda el panel, repartidas en escala logarítmica entre
// 20 Hz y 20 kHz (como en src/api.ts). Aquí solo hace falta saber qué bandas
// caen en cada tramo del sonido.
const BANDS = 64;
const F_MIN = 20;
const F_MAX = 20_000;
const centre = (i: number) => F_MIN * (F_MAX / F_MIN) ** ((i + 0.5) / BANDS);
/** Índices de las bandas entre dos frecuencias. */
const between = (lo: number, hi: number) =>
  Array.from({ length: BANDS }, (_, i) => i).filter((i) => centre(i) >= lo && centre(i) < hi);

const RANGES: Record<Color, number[]> = {
  brown: between(20, 250),
  pink: between(250, 2000),
  white: between(2000, 20_000),
};
const COLORS: readonly Color[] = ["brown", "pink", "white"];
/** Nivel de los tres haces con el sonido parado (0 apagados, 1 encendidos). */
const STOPPED = 0.45;

/** Media de unas bandas, en dB. */
const mean = (bands: number[], idx: number[]) => idx.reduce((s, i) => s + bands[i], 0) / idx.length;

export function initHero(player: Player): void {
  const beams = new Map<Color, HTMLElement>();
  document.querySelectorAll<HTMLElement>("[data-beam]").forEach((el) => beams.set(el.dataset.beam as Color, el));
  if (beams.size !== 3) return;
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  let playing = false;
  let color: Color = "pink";

  // ---------- Lo que dice el panel ----------

  /** Nivel de cada tramo: la medida (cruda) y lo que se enseña (suavizado). */
  const raw: Record<Color, number> = { brown: 0, pink: 0, white: 0 };
  const avg: Record<Color, number> = { brown: 0, pink: 0, white: 0 };
  const shown: Record<Color, number> = { brown: STOPPED, pink: STOPPED, white: STOPPED };
  let lastBands = 0;

  player.onState((s) => {
    playing = s.playing;
    color = s.color;
    showState();
    start();
  });

  player.onBands((bands) => {
    if (bands.length !== BANDS) return;
    for (const c of COLORS) {
      raw[c] = mean(bands, RANGES[c]);
      // La media lenta: el ruido es constante, así que lo que se ve es
      // cuánto se aparta cada medida de lo normal (el «pulso»).
      avg[c] = lastBands ? avg[c] + (raw[c] - avg[c]) * 0.05 : raw[c];
    }
    lastBands = performance.now();
    start();
  });

  /** El estado en la página: el acento sigue al color, y la tarjeta del que suena se enciende. */
  function showState() {
    root.toggleAttribute("data-playing", playing);
    if (color === "pink") delete root.dataset.noise;
    else root.dataset.noise = color;
    document.querySelectorAll<HTMLElement>("[data-noise-card]").forEach((card) => {
      card.toggleAttribute("data-on", playing && card.dataset.noiseCard === color);
    });
  }

  // ---------- Animación ----------

  let raf = 0;
  let last = 0;

  const tick = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    const still = reduced.matches;
    // ~95 % del camino en unos 450 ms: los cambios entran suaves, sin saltos.
    const k = still ? 1 : 1 - Math.exp(-dt / 150);
    const fresh = playing && now - lastBands < 400;

    let moving = false;
    for (const c of COLORS) {
      // Nivel 0 = el brillo mínimo (--site-beam-rest), 1 = encendido del
      // todo. Parado: los tres a medias. Sonando: el haz del color que suena
      // se enciende, los otros se apagan y, con movimiento, laten con su tramo.
      let goal = STOPPED;
      if (playing) goal = c === color ? 1 : 0;
      if (fresh && !still) goal += Math.max(-0.2, Math.min(0.35, (raw[c] - avg[c]) * 0.12));
      shown[c] += (goal - shown[c]) * k;
      if (Math.abs(goal - shown[c]) > 0.002) moving = true;
      // `style.setProperty` (CSSOM) está permitido por la CSP, a diferencia de style="".
      beams.get(c)?.style.setProperty("--beam-level", shown[c].toFixed(3));
    }
    if (fresh || moving) raf = requestAnimationFrame(tick);
  };

  function start() {
    if (!raf) {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  reduced.addEventListener("change", start);
  // Un primer fotograma: pone los haces en su nivel de reposo.
  start();
}
