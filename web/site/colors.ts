// Los tres colores (SPEC §10.2). Cada tarjeta:
//   - suena al tocarla (o se para, si ya sonaba ese color), con el panel de
//     verdad (player.ts);
//   - y su raya, la pendiente del espectro, está viva: siempre la recorren
//     tres olas, y cuando suena su color las olas se aceleran y crecen, y
//     encima se mueve con el sonido que sale del panel.
//
// La raya es un dibujo encima de la pendiente teórica de cada color, no el
// análisis completo: lo que cambia con el sonido es el «pulso» de cada punto,
// cuánto se aparta de lo normal en él (pulse.ts).
// Se dibuja como una curva continua (no como tramos rectos) para que se vea
// fluir y no temblar. Con «reducir movimiento», la raya se queda recta y quieta.

import type { Color, Player } from "./player";
import { Pulse } from "./pulse";

/** Dónde empieza y acaba la raya de cada color (en el viewBox de 200 × 80 del HTML). */
const SLOPE: Record<Color, [number, number]> = { pink: [22, 58], brown: [8, 72], white: [40, 40] };
/** Puntos de la raya, de graves (izquierda) a agudos (derecha). Entre uno y otro, una curva. */
const POINTS = 32;
/**
 * Las olas que recorren la raya: largo (unidades del dibujo), alto (la
 * tarjeta mide 80 de alto) y segundos por vuelta. No son el sonido, son
 * dibujo: dan vida a la raya también en reposo. La del medio va al revés
 * (periodo negativo): al cruzarse, la raya nunca repite la misma forma.
 */
const WAVES = [
  { length: 180, height: 4.5, period: 6 },
  { length: 90, height: 2.4, period: -3.8 },
  { length: 46, height: 1.1, period: 2.3 },
];
/** Cada color empieza sus olas en otro punto, para que las tres no vayan a la par. */
const PHASE: Record<Color, number> = { pink: 0, brown: 2.1, white: 4.2 };
/** Sonando: unidades por cada desviación típica del pulso (pulse.ts), y el tope. */
const LIVE_GAIN = 8;
const LIVE_MAX = 14;
/**
 * Cuánto tarda la raya en seguir al sonido (ms). Se suaviza dos veces
 * seguidas, como un muelle: así no tiembla, se mueve con inercia.
 */
const FOLLOW_MS = 180;
/** Cuánto tarda en pasar de las olas al sonido, y al revés (ms). */
const BLEND_MS = 600;
/** Sonando, las olas van más deprisa (veces) y crecen (veces). */
const LIVE_SPEED = 2.2;
const LIVE_SWELL = 1.5;
/** Cuántas bandas de cada lado escucha cada punto, y lo ancha que es su campana. */
const SPREAD = 8;
const SIGMA = 3.2;

interface Line {
  color: Color;
  path: SVGPathElement;
  /** Lo que el sonido mueve cada punto: el primer suavizado y el segundo (lo que se dibuja). */
  lag: number[];
  live: number[];
  /** De 0 (reposo) a 1 (sonando): para pasar de uno a otro sin saltos. */
  mix: number;
  /**
   * El reloj de sus olas (s). No es la hora: corre más deprisa mientras
   * suena. Si las olas usaran la hora y cambiaran de velocidad, saltarían.
   */
  clock: number;
  visible: boolean;
}

export interface Colors {
  /** Pone las etiquetas de los botones según lo que suena (al cambiar de idioma también). */
  render(): void;
}

export function initColors(player: Player): Colors {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-play-color]")];

  // ---------- Tocar para escuchar ----------

  buttons.forEach((button) =>
    button.addEventListener("click", () => player.playColor(button.dataset.playColor as Color)),
  );

  function render() {
    const s = player.state();
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(s.playing && b.dataset.playColor === s.color)));
  }
  player.onState(render);

  // ---------- La raya viva ----------

  const lines: Line[] = [];
  document.querySelectorAll<HTMLElement>("[data-noise-card]").forEach((card) => {
    const path = card.querySelector<SVGPathElement>(".noise-card__curve path");
    if (!path) return;
    lines.push({
      color: card.dataset.noiseCard as Color,
      path,
      lag: Array.from({ length: POINTS }, () => 0),
      live: Array.from({ length: POINTS }, () => 0),
      mix: 0,
      clock: 0,
      visible: false,
    });
  });
  if (lines.length === 0) return { render };

  // Lo que manda el panel son 64 bandas; la raya tiene POINTS puntos. Cada
  // punto escucha su banda y las de alrededor, pesadas con una campana (las
  // más cercanas cuentan más): así cada punto se parece a sus vecinos y la
  // raya ondula en vez de hacer picos. De esa mezcla se mide el pulso.
  // Más suave que el del logo: aquí importa que fluya, no que lata.
  const pulse = new Pulse(POINTS, 0.2);
  const mixed = new Float64Array(POINTS);
  /** Las bandas y pesos de cada punto (se calculan una vez, con el primer espectro). */
  let taps: { band: number; weight: number }[][] = [];
  let tapsFor = 0;
  let lastBands = 0;
  let was = player.state();
  player.onState((s) => {
    // Al arrancar o cambiar de color, el pulso vuelve a empezar.
    if (s.playing !== was.playing || s.color !== was.color) pulse.reset(performance.now());
    was = s;
  });

  /** La campana de cada punto para `n` bandas: qué bandas escucha y cuánto pesa cada una (suman 1). */
  function makeTaps(n: number) {
    return Array.from({ length: POINTS }, (_, i) => {
      const centre = (i * (n - 1)) / (POINTS - 1);
      const list: { band: number; weight: number }[] = [];
      for (let k = Math.floor(centre) - SPREAD; k <= Math.ceil(centre) + SPREAD; k++) {
        if (k >= 0 && k < n) list.push({ band: k, weight: Math.exp(-((k - centre) ** 2) / (2 * SIGMA * SIGMA)) });
      }
      const total = list.reduce((sum, t) => sum + t.weight, 0);
      list.forEach((t) => (t.weight /= total));
      return list;
    });
  }

  player.onBands((bands) => {
    if (tapsFor !== bands.length) {
      taps = makeTaps(bands.length);
      tapsFor = bands.length;
    }
    for (let i = 0; i < POINTS; i++) mixed[i] = taps[i].reduce((sum, t) => sum + t.weight * bands[t.band], 0);
    lastBands = performance.now();
    pulse.push(mixed, lastBands);
  });

  /** La altura de las olas de reposo en un punto (x en unidades del dibujo, t en segundos). */
  const waves = (x: number, t: number, phase: number) =>
    WAVES.reduce((y, w) => y + w.height * Math.sin((2 * Math.PI * x) / w.length - (2 * Math.PI * t) / w.period + phase), 0);

  /** Las alturas de cada punto, reutilizadas en cada fotograma (sin crear arrays nuevos). */
  const ys = Array.from({ length: POINTS }, () => 0);
  const STEP = 200 / (POINTS - 1);

  /**
   * Dibuja la raya como una curva que pasa por todos los puntos (Catmull-Rom
   * convertida a curvas de Bézier, que es lo que entiende SVG). Cada tramo
   * sale de su punto en la dirección que marcan el anterior y el siguiente:
   * no hay esquinas.
   */
  function draw(line: Line) {
    const y = (i: number) => ys[Math.max(0, Math.min(POINTS - 1, i))];
    let d = `M0 ${y(0).toFixed(2)}`;
    for (let i = 0; i < POINTS - 1; i++) {
      const x0 = i * STEP;
      const c1 = y(i) + (y(i + 1) - y(i - 1)) / 6;
      const c2 = y(i + 1) - (y(i + 2) - y(i)) / 6;
      d += `C${(x0 + STEP / 3).toFixed(2)} ${c1.toFixed(2)} ${(x0 + (2 * STEP) / 3).toFixed(2)} ${c2.toFixed(2)} ${(x0 + STEP).toFixed(2)} ${y(i + 1).toFixed(2)}`;
    }
    line.path.setAttribute("d", d);
  }

  let raf = 0;
  let last = 0;
  const frame = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    const follow = 1 - Math.exp(-dt / FOLLOW_MS);
    const blend = 1 - Math.exp(-dt / BLEND_MS);
    const s = player.state();
    const fresh = s.playing && now - lastBands < 400;

    for (const line of lines) {
      if (!line.visible) continue;
      const live = fresh && line.color === s.color;
      line.mix += ((live ? 1 : 0) - line.mix) * blend;
      // Mientras suena, las olas corren más y crecen; encima, el sonido.
      line.clock += (dt / 1000) * (1 + line.mix * (LIVE_SPEED - 1));
      const swell = 1 + line.mix * (LIVE_SWELL - 1);
      const [y0, y1] = SLOPE[line.color];
      for (let i = 0; i < POINTS; i++) {
        const x = i * STEP;
        // Más fuerte = más alto: en el dibujo, hacia arriba es negativo.
        const goal = live ? -Math.max(-LIVE_MAX, Math.min(LIVE_MAX, pulse.z[i] * LIVE_GAIN)) : 0;
        line.lag[i] += (goal - line.lag[i]) * follow;
        line.live[i] += (line.lag[i] - line.live[i]) * follow;
        ys[i] = y0 + ((y1 - y0) * x) / 200 + waves(x, line.clock, PHASE[line.color]) * swell + line.live[i];
      }
      draw(line);
    }
    if (lines.some((l) => l.visible) && !reduced.matches) raf = requestAnimationFrame(frame);
  };

  function start() {
    if (!raf && !reduced.matches && lines.some((l) => l.visible)) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  // Solo se anima lo que se ve.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const line = lines.find((l) => l.path.closest("[data-noise-card]") === e.target);
      if (line) line.visible = e.isIntersecting;
    }
    start();
  });
  lines.forEach((l) => {
    const card = l.path.closest("[data-noise-card]");
    if (card) io.observe(card);
  });

  reduced.addEventListener("change", () => {
    // Al pedir menos movimiento, las rayas vuelven a estar rectas.
    if (reduced.matches) {
      lines.forEach((l) => {
        const [y0, y1] = SLOPE[l.color];
        l.path.setAttribute("d", `M0 ${y0} L200 ${y1}`);
      });
    }
    start();
  });

  render();
  return { render };
}
