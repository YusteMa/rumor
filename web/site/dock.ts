// El reproductor de abajo (SPEC §10.2): una cápsula de cristal pegada al
// borde de abajo, como la barra de una app de música. Aparece cuando ya ha
// sonado algo y el panel no se ve, para pausar o cambiar de color sin tener
// que volver arriba. Manda al mismo panel que todo lo demás (player.ts).

import type { Key } from "./i18n";
import { clockText, type Color, type Player } from "./player";
import { Pulse } from "./pulse";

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
  let heroInView = true;
  /**
   * Se enseña si ya ha sonado algo y el panel no está a la vista. En la
   * portada, solo mientras suena: en pausa vuelve a quedar despejada, y para
   * darle al play ya está su botón.
   */
  function place() {
    const show = player.started() && !panelInView && (!heroInView || player.state().playing);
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
  const hero = document.querySelector(".hero");
  if (hero) {
    new IntersectionObserver(
      ([entry]) => {
        heroInView = entry.isIntersecting;
        place();
      },
      { threshold: 0.4 },
    ).observe(hero);
  } else heroInView = false;

  // ---------- Lo que enseña ----------

  /** «Sonando 3:07» (o «En pausa»). Mientras suena, cada segundo. */
  let ticking = 0;
  function showStatus() {
    const playing = player.state().playing;
    if (status) status.textContent = playing ? `${t("dockPlaying")} ${clockText(player.listened())}` : t("dockPaused");
    if (playing && !ticking) ticking = window.setInterval(showStatus, 1000);
    if (!playing && ticking) {
      clearInterval(ticking);
      ticking = 0;
    }
  }

  function render() {
    const s = player.state();
    dock.toggleAttribute("data-playing", s.playing);
    toggle?.setAttribute("aria-label", t(s.playing ? "listenPause" : "dockPlay"));
    if (name) name.textContent = t(NAME[s.color]);
    showStatus();
    colors.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dockColor === s.color)));
  }

  // Las cinco barritas: cinco tramos del espectro, de graves a agudos. Lo
  // que se ve es el pulso de cada tramo (pulse.ts): cuánto se aparta ahora de
  // lo normal en él.
  const pulse = new Pulse(bars.length);
  const levels = bars.map(() => 0);
  let was = player.state();

  player.onState((s) => {
    // Al arrancar o cambiar de color, el pulso vuelve a empezar.
    if (s.playing !== was.playing || s.color !== was.color) pulse.reset(performance.now());
    was = s;
    render();
    place();
  });

  player.onBands((bands) => {
    if (reduced.matches || bars.length === 0) return;
    const per = Math.floor(bands.length / bars.length);
    for (let i = 0; i < bars.length; i++) {
      let sum = 0;
      for (let k = i * per; k < (i + 1) * per; k++) sum += bands[k];
      levels[i] = sum / per;
    }
    pulse.push(levels, performance.now());
    bars.forEach((bar, i) => {
      // Media altura en lo normal; con el pulso, de una quinta parte a entera.
      const height = Math.min(1, Math.max(0.2, 0.55 + pulse.z[i] * 0.18));
      bar.style.setProperty("--bar", height.toFixed(2));
    });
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
