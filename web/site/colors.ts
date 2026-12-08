// Los tres colores (SPEC §10.2). Cada tarjeta:
//   - suena al tocarla (o se para, si ya sonaba ese color), con el panel de
//     verdad (player.ts);
//   - y su raya, la pendiente del espectro, está viva: en reposo ondula
//     despacio, como un espectro de verdad, y cuando suena su color se mueve
//     con el sonido que sale del panel.
//
// La raya es un dibujo encima de la pendiente teórica de cada color, no el
// análisis completo: lo que cambia con el sonido es cuánto se aparta cada
// banda de su media lenta (el mismo «pulso» que siguen los haces de la portada).
// Con «reducir movimiento», la raya se queda recta y quieta.

import type { Color, Player } from "./player";

/** Dónde empieza y acaba la raya de cada color (en el viewBox de 200 × 80 del HTML). */
const SLOPE: Record<Color, [number, number]> = { pink: [22, 58], brown: [8, 72], white: [40, 40] };
/** Puntos de la raya, de graves (izquierda) a agudos (derecha). */
const POINTS = 48;
/** Cuánto ondula en reposo (unidades del dibujo; la tarjeta mide 80 de alto). */
const IDLE = 1.8;
/** Sonando: unidades por cada dB que una banda se aparta de su media, y el tope. */
const LIVE_GAIN = 1.6;
const LIVE_MAX = 10;
/** Lo que tarda la ondulación en cambiar de forma (ms). */
const DRIFT_MS = 320;

interface Line {
  color: Color;
  path: SVGPathElement;
  /** La ondulación de reposo de cada punto: un paseo al azar que vuelve a 0. */
  drift: number[];
  /** Lo que se dibuja ahora, ya suavizado. */
  shown: number[];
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
      drift: Array.from({ length: POINTS }, () => 0),
      shown: Array.from({ length: POINTS }, () => 0),
      visible: false,
    });
  });
  if (lines.length === 0) return { render };

  // Lo que manda el panel: cuánto se aparta cada banda de su media lenta (dB).
  let bandAvg: number[] = [];
  let bandDev: number[] = [];
  let lastBands = 0;
  player.onBands((bands) => {
    if (bandAvg.length !== bands.length) bandAvg = [...bands];
    bandDev = bands.map((v, i) => {
      bandAvg[i] += (v - bandAvg[i]) * 0.05;
      return v - bandAvg[i];
    });
    lastBands = performance.now();
  });

  /** La desviación (dB) que le toca a un punto de la raya: su banda y las dos de al lado. */
  const devAt = (i: number) => {
    const b = Math.round((i * (bandDev.length - 1)) / (POINTS - 1));
    const at = (k: number) => bandDev[Math.max(0, Math.min(bandDev.length - 1, k))] ?? 0;
    return (at(b - 1) + 2 * at(b) + at(b + 1)) / 4;
  };

  function draw(line: Line) {
    const [y0, y1] = SLOPE[line.color];
    let d = "";
    for (let i = 0; i < POINTS; i++) {
      const x = (i * 200) / (POINTS - 1);
      const y = y0 + ((y1 - y0) * x) / 200 + line.shown[i];
      d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    line.path.setAttribute("d", d);
  }

  let raf = 0;
  let last = 0;
  const frame = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    // El paseo al azar: cada fotograma se olvida un poco de dónde estaba y da
    // un paso nuevo. Con este reparto se queda siempre alrededor de ±1.
    const keep = Math.exp(-dt / DRIFT_MS);
    const step = Math.sqrt(1 - keep * keep) * Math.sqrt(12);
    // ~95 % del camino en unos 250 ms: se mueve suave, sin saltos.
    const ease = 1 - Math.exp(-dt / 80);
    const s = player.state();
    const fresh = s.playing && now - lastBands < 400;

    for (const line of lines) {
      if (!line.visible) continue;
      const live = fresh && s.color === line.color;
      for (let i = 0; i < POINTS; i++) line.drift[i] = line.drift[i] * keep + (Math.random() - 0.5) * step;
      for (let i = 0; i < POINTS; i++) {
        // Cada punto con sus vecinos: una ondulación, no dientes de sierra.
        const a = line.drift[Math.max(0, i - 1)];
        const b = line.drift[Math.min(POINTS - 1, i + 1)];
        let goal = ((a + 2 * line.drift[i] + b) / 4) * IDLE;
        // Más alto = más fuerte: en el dibujo, y hacia arriba es negativo.
        if (live) goal = goal / 2 - Math.max(-LIVE_MAX, Math.min(LIVE_MAX, devAt(i) * LIVE_GAIN));
        line.shown[i] += (goal - line.shown[i]) * ease;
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
        l.shown.fill(0);
        draw(l);
      });
    }
    start();
  });

  render();
  return { render };
}
