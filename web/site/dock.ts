// El reproductor de abajo (SPEC §10.2): una cápsula de cristal pegada al
// borde de abajo, como la barra de una app de música. Aparece cuando ya ha
// sonado algo y el panel no se ve, para pausar o cambiar de color sin tener
// que volver arriba. Manda al mismo panel que todo lo demás (player.ts).

import type { Key } from "./i18n";
import type { Color, Player } from "./player";

/** El nombre largo de cada color («Ruido rosa»). */
const NAME: Record<Color, Key> = { pink: "noisePink", brown: "noiseBrown", white: "noiseWhite" };

/** Lo que el reproductor le da a site.ts. */
export interface Dock {
  /** Vuelve a escribir sus textos (al cambiar de idioma). */
  render(): void;
}

export function initDock(player: Player, t: (key: Key) => string): Dock | null {
  const found = document.querySelector<HTMLElement>("[data-dock]");
  const toggle = found?.querySelector<HTMLButtonElement>("[data-dock-toggle]");
  const name = found?.querySelector<HTMLElement>("[data-dock-name]");
  const status = found?.querySelector<HTMLElement>("[data-dock-status]");
  const panel = document.querySelector<HTMLElement>(".desk__panel");
  if (!found || !toggle || !name || !status || !panel) return null;
  const dock: HTMLElement = found;
  const colors = [...dock.querySelectorAll<HTMLButtonElement>("[data-dock-color]")];
  const bars = [...dock.querySelectorAll<HTMLElement>("[data-dock-bars] > i")];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  // Sin JavaScript no se ve (`hidden` en el HTML). Con él, existe siempre y se
  // enseña o se esconde con una transición; `inert` lo saca del teclado
  // mientras está escondido.
  dock.hidden = false;
  dock.inert = true;

  // ---------- Cuándo se ve ----------

  let panelInView = false;
  /** Se enseña si ya ha sonado algo y el panel no está a la vista. */
  function place() {
    const show = player.started() && !panelInView;
    dock.toggleAttribute("data-shown", show);
    dock.inert = !show;
  }
  new IntersectionObserver(
    (entries) => {
      panelInView = entries.some((e) => e.isIntersecting);
      place();
    },
    // Visible = al menos una cuarta parte del panel en pantalla.
    { threshold: 0.25 },
  ).observe(panel);

  // ---------- Lo que enseña ----------

  function render() {
    const s = player.state();
    dock.toggleAttribute("data-playing", s.playing);
    toggle?.setAttribute("aria-label", t(s.playing ? "listenPause" : "dockPlay"));
    if (name) name.textContent = t(NAME[s.color]);
    if (status) status.textContent = t(s.playing ? "dockPlaying" : "dockPaused");
    colors.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dockColor === s.color)));
  }

  player.onState(() => {
    render();
    place();
  });

  // Las cinco barritas: cinco tramos del espectro, de graves a agudos. Como
  // en los haces de la portada, lo que se ve es cuánto se aparta cada medida
  // de su media lenta: el pulso del sonido.
  const avg = bars.map(() => 0);
  let primed = false;
  player.onBands((bands) => {
    if (reduced.matches || bars.length === 0) return;
    const per = Math.floor(bands.length / bars.length);
    bars.forEach((bar, i) => {
      const slice = bands.slice(i * per, (i + 1) * per);
      const level = slice.reduce((sum, v) => sum + v, 0) / slice.length;
      avg[i] = primed ? avg[i] + (level - avg[i]) * 0.05 : level;
      const height = Math.min(1, Math.max(0.2, 0.55 + (level - avg[i]) * 0.15));
      bar.style.setProperty("--bar", height.toFixed(2));
    });
    primed = true;
  });

  // ---------- Los botones ----------

  toggle.addEventListener("click", () => player.toggle());
  colors.forEach((button) =>
    button.addEventListener("click", () => {
      const color = button.dataset.dockColor as Color;
      // El que ya suena se queda sonando: aquí solo se cambia de color.
      const s = player.state();
      if (!(s.playing && s.color === color)) player.playColor(color);
    }),
  );

  render();
  return { render };
}
