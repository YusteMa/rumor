// La pestaña que suena (SPEC §10.2): mientras suena, el título de la pestaña
// dice qué («▶ Ruido rosa · Rumor») y su icono, el logo, mueve las barras.
// Así se encuentra la pestaña que suena entre muchas.
//
// El icono es un SVG que se escribe en cada paso, con las barras a otra
// altura, y se pone como `data:` (sin pedir nada a la red). El movimiento es
// un dibujo (tres olas lentas), no el espectro: con la pestaña de fondo, el
// panel no manda espectro y el navegador solo deja un paso por segundo.

import type { Key } from "./i18n";
import type { Color, Player } from "./player";

/** El nombre largo de cada color («Ruido rosa»). */
const NAME: Record<Color, Key> = { pink: "noisePink", brown: "noiseBrown", white: "noiseWhite" };
/** Cada cuánto se redibuja el icono (ms). */
const STEP_MS = 140;
/**
 * Las barras del logo (public/favicon.svg): x, alto en reposo y su ola
 * (velocidad en radianes por segundo y punto de partida).
 */
const BARS = [
  { x: 13, cls: "p", height: 24, speed: 5.1, phase: 0 },
  { x: 27.5, cls: "b", height: 38, speed: 3.7, phase: 2 },
  { x: 42, cls: "w", height: 28, speed: 6.3, phase: 4 },
];

/** El logo con las barras a esta altura (1 = la de siempre). Mismos colores que favicon.svg. */
function icon(scale: number[]): string {
  const bars = BARS.map((b, i) => {
    const h = Math.max(9, Math.min(54, b.height * scale[i]));
    return `<rect class="${b.cls}" x="${b.x}" y="${(32 - h / 2).toFixed(1)}" width="9" height="${h.toFixed(1)}" rx="4.5"/>`;
  }).join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>` +
    `.t{fill:#1c1a19}.p{fill:#e8899f}.b{fill:#e5a05e}.w{fill:#afbacb}` +
    `@media (prefers-color-scheme:dark){.t{fill:#f2ece9}.p{fill:#c7647f}.b{fill:#b5733d}.w{fill:#76859a}}` +
    `</style><rect class="t" x="2" y="2" width="60" height="60" rx="13.5"/>${bars}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export interface Tab {
  /** Vuelve a escribir el título (al cambiar de idioma). */
  render(): void;
}

export function initTab(player: Player, t: (key: Key) => string): Tab {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
  const original = link?.getAttribute("href") ?? "/favicon.svg";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let timer = 0;

  function animate() {
    const s = performance.now() / 1000;
    link?.setAttribute("href", icon(BARS.map((b) => 1 + 0.32 * Math.sin(s * b.speed + b.phase))));
  }

  function render() {
    const s = player.state();
    document.title = s.playing ? t("tabPlaying").replace("{name}", t(NAME[s.color])) : t("pageTitle");
    const move = s.playing && !reduced.matches;
    if (move && !timer) timer = window.setInterval(animate, STEP_MS);
    if (!move && timer) {
      clearInterval(timer);
      timer = 0;
    }
    // Parado, el icono de siempre.
    if (!move) link?.setAttribute("href", original);
  }

  player.onState(render);
  reduced.addEventListener("change", render);
  render();
  return { render };
}
