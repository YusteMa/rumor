// La luz de la portada (SPEC §10.2).
//
// Detrás del titular, las tres barras del icono de Rumor se vuelven haces de
// luz. El sonido lo pone el panel de verdad, metido en un <iframe> más abajo:
// cuando suena, el panel cuenta qué color suena y cómo es su espectro
// (player.ts lo reparte), y los haces le siguen. Cada haz es una parte del sonido:
//   marrón → graves (20–250 Hz), rosa → medios (250 Hz–2 kHz), blanco → agudos.

import type { Color, Player } from "./player";
import { Pulse } from "./pulse";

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

/** Cuánto late cada barra del logo por cada desviación típica de su tramo (pulse.ts). */
const LOGO_GAIN = 0.2;
/** Lo que más puede encogerse o estirarse una barra del logo (1 = su altura). */
const LOGO_MIN = 0.6;
const LOGO_MAX = 1.45;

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
  // El pulso de cada tramo para el logo, en el orden de COLORS.
  const logoPulse = new Pulse(COLORS.length);
  const tramos = [0, 0, 0];
  const shown: Record<Color, number> = { brown: STOPPED, pink: STOPPED, white: STOPPED };
  let lastBands = 0;

  // Las barras del logo de la barra de arriba (rosa, marrón y blanco, en el
  // orden del icono): mientras suena, cada una late con su tramo del sonido,
  // como los haces. Parado, cada una a su altura.
  const logoBars = new Map<Color, HTMLElement>();
  const bars = document.querySelectorAll<HTMLElement>(".nav .logo > i");
  (["pink", "brown", "white"] as const).forEach((c, i) => {
    if (bars[i]) logoBars.set(c, bars[i]);
  });
  const pulse: Record<Color, number> = { brown: 1, pink: 1, white: 1 };

  player.onState((s) => {
    // Al arrancar o cambiar de color, el pulso vuelve a empezar.
    if (s.playing !== playing || s.color !== color) logoPulse.reset(performance.now());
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
    COLORS.forEach((c, i) => (tramos[i] = raw[c]));
    lastBands = performance.now();
    logoPulse.push(tramos, lastBands);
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
    // El logo, más rápido (~120 ms): solo une un dato con el siguiente.
    const quick = still ? 1 : 1 - Math.exp(-dt / 40);
    const fresh = playing && now - lastBands < 400;

    let moving = false;
    COLORS.forEach((c, i) => {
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

      let beat = 1;
      if (fresh && !still) beat = Math.max(LOGO_MIN, Math.min(LOGO_MAX, 1 + logoPulse.z[i] * LOGO_GAIN));
      pulse[c] += (beat - pulse[c]) * quick;
      if (Math.abs(beat - pulse[c]) > 0.002) moving = true;
      logoBars.get(c)?.style.setProperty("--pulse", pulse[c].toFixed(3));
    });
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
