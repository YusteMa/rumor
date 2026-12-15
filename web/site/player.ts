// El panel de verdad, visto desde la página (SPEC §10.2).
//
// El panel de la app vive en un <iframe> (web/dist, servido como /panel/).
// Este módulo es lo único de la página que habla con él:
//   - lo que cuenta el panel (qué suena y su espectro) llega por mensajes y
//     se reparte a quien lo pida (la luz, las tarjetas, el reproductor);
//   - los botones de la página (portada, tarjetas de colores, reproductor de
//     abajo) lo mandan con `window.rumorControl`, que deja el panel
//     (src/web-engine.ts, `connect`);
//   - y ajusta el <iframe> a lo que mide su contenido.

import type { RumorControl } from "../../src/web-engine";
import type { Lang } from "./i18n";

export type Color = "pink" | "brown" | "white";

/** Lo que suena: si suena y qué color. */
export interface PlayerState {
  playing: boolean;
  color: Color;
}

/** Lo que el panel le da al resto de la página. */
export interface Player {
  /** El estado ahora mismo (una copia). */
  state(): PlayerState;
  /** ¿Ha sonado alguna vez en esta visita? */
  started(): boolean;
  /** Cuánto ha sonado en esta visita, en milisegundos (sumando cada vez que sonó). */
  listened(): number;
  /** Muestras por segundo de cada oído; mientras no se sepa, las 48 000 habituales. */
  sampleRate(): number;
  /** Play o pausa. */
  toggle(): void;
  /** Que suene este color (o que pare, si ya sonaba ese). */
  playColor(color: Color): void;
  /** Avisa cuando cambia lo que suena. */
  onState(cb: (s: PlayerState) => void): void;
  /** Las 64 bandas del espectro, unas 30 veces por segundo mientras suena. */
  onBands(cb: (bands: number[]) => void): void;
  /** Pone el panel en el idioma de la página (lo recarga). */
  setLang(lang: Lang): void;
  /** Pone el panel en el tema de la página (sin recargarlo). */
  setTheme(theme: Theme): void;
}

/** Hasta este ancho, la página usa el diseño del móvil (como en site.css). */
const PHONE = "(max-width: 640px)";

export type Theme = "light" | "dark";

/** Un rato en milisegundos, como en un reproductor: «3:07» o «1:02:45». */
export function clockText(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function initPlayer(): Player | null {
  const frame = document.querySelector<HTMLIFrameElement>("[data-panel]");
  if (!frame) return null;
  // Desde aquí, `panel` es el <iframe> y TypeScript sabe que no es null
  // (como pasar de un puntero comprobado a una referencia en C++).
  const panel: HTMLIFrameElement = frame;

  const state: PlayerState = { playing: false, color: "pink" };
  let theme: Theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  let started = false;
  // Lo que ha sonado: lo de las veces anteriores y cuándo empezó la de ahora.
  let listenedBefore = 0;
  let playingSince = 0;
  const stateListeners: ((s: PlayerState) => void)[] = [];
  const bandListeners: ((bands: number[]) => void)[] = [];
  const tell = () => stateListeners.forEach((cb) => cb({ ...state }));

  // ---------- Lo que dice el panel ----------

  addEventListener("message", (e: MessageEvent) => {
    // Solo se escucha al propio panel: mismo sitio y el mismo <iframe>.
    if (e.origin !== location.origin || e.source !== panel.contentWindow) return;
    const data = e.data as { rumorState?: PlayerState; rumorBands?: number[]; rumorOpen?: string };
    // «Estadísticas», en la tarjeta de Estudio: la ventana de la app con datos
    // de ejemplo (ella misma lo avisa), en el idioma, el color y el tema de ahora.
    if (data.rumorOpen === "stats") {
      const lang = document.documentElement.lang === "en" ? "en" : "es";
      open(`/panel/stats.html?${new URLSearchParams({ color: state.color, theme, lang })}`, "_blank");
    }
    const next = data.rumorState;
    if (next && (next.playing !== state.playing || next.color !== state.color)) {
      const now = performance.now();
      if (next.playing && !state.playing) playingSince = now;
      if (!next.playing && state.playing) listenedBefore += now - playingSince;
      state.playing = next.playing;
      state.color = next.color;
      if (state.playing) started = true;
      tell();
    }
    if (Array.isArray(data.rumorBands)) {
      const bands = data.rumorBands;
      bandListeners.forEach((cb) => cb(bands));
    }
  });

  // ---------- Los mandos ----------

  /** Los mandos del panel, si ya ha cargado (si no, `undefined`). */
  const control = () => (panel.contentWindow as (Window & { rumorControl?: RumorControl }) | null)?.rumorControl;

  /**
   * El panel aún no ha cargado (el <iframe> se carga cuando se acerca a la
   * pantalla): se carga ya y se baja hasta él, para darle al play allí.
   */
  function wake() {
    panel.loading = "eager";
    panel.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---------- El tamaño del <iframe> ----------

  // El <iframe> no sabe lo que mide su contenido. Como es del mismo sitio, la
  // página puede mirar dentro y ajustarlo a la altura real del panel, también
  // cuando cambia (por ejemplo, al abrir la pestaña de ambientes).
  //
  // No vale `body.scrollHeight`: el panel (src/styles/panel.css) ocupa el
  // 100 % de su ventana y recorta lo que sobra, así que siempre mediría lo
  // mismo que el <iframe>. Lo que cuenta es dónde acaba su último bloque.
  let sizer: ResizeObserver | null = null;
  let watcher: MutationObserver | null = null;

  /** Lo que mide el contenido del panel: hasta el final de su último bloque, más el margen de abajo. */
  function contentHeight(main: HTMLElement): number {
    const top = main.getBoundingClientRect().top;
    let bottom = 0;
    for (const child of main.children) bottom = Math.max(bottom, child.getBoundingClientRect().bottom - top);
    return Math.ceil(bottom + parseFloat(getComputedStyle(main).paddingBottom));
  }

  panel.addEventListener("load", () => {
    sizer?.disconnect();
    watcher?.disconnect();
    const main = panel.contentDocument?.querySelector<HTMLElement>(".panel");
    if (!main) return;
    const fit = () => {
      panel.style.height = `${contentHeight(main)}px`;
    };
    // Se vigila cada bloque: si uno crece, encoge, aparece o se oculta, se vuelve a medir.
    sizer = new ResizeObserver(fit);
    const watchAll = () => {
      sizer?.disconnect();
      for (const child of main.children) sizer?.observe(child);
      fit();
    };
    // Y si el panel añade o quita bloques, se vigilan los nuevos.
    watcher = new MutationObserver(watchAll);
    watcher.observe(main, { childList: true });
    watchAll();
  });

  // El panel se carga cuando se acerca a la pantalla. Pero desde más abajo
  // (la historia, los atajos) también se le puede dar al play, así que, cuando
  // la página ya ha cargado y el navegador está libre, se carga igualmente.
  const eager = () => {
    panel.loading = "eager";
  };
  addEventListener("load", () => {
    // Safari no tiene requestIdleCallback: ahí, a los dos segundos.
    if (typeof requestIdleCallback === "function") requestIdleCallback(eager, { timeout: 4000 });
    else setTimeout(eager, 2000);
  });

  return {
    state: () => ({ ...state }),
    started: () => started,
    listened: () => listenedBefore + (state.playing ? performance.now() - playingSince : 0),
    sampleRate: () => control()?.sampleRate?.() ?? 48_000,
    toggle() {
      const c = control();
      if (c) c.toggle();
      else wake();
    },
    playColor(color) {
      const c = control();
      if (!c) wake();
      // El que ya suena: se para. Si no, suena este.
      else if (state.playing && state.color === color) c.toggle();
      else c.playColor(color);
    },
    onState: (cb) => stateListeners.push(cb),
    onBands: (cb) => bandListeners.push(cb),
    setLang(lang) {
      // El panel elige su idioma al arrancar (`?lang=`): para cambiarlo se recarga.
      // La primera vez no tiene src todavía: se toma la dirección de data-src.
      const url = new URL(panel.getAttribute("src") ?? panel.dataset.src ?? "/panel/index.html", location.href);
      if (panel.hasAttribute("src") && url.searchParams.get("lang") === lang) return;
      url.searchParams.set("lang", lang);
      // En el móvil, el panel va sin la tarjeta de Estudio: así cabe entero en la pantalla.
      if (matchMedia(PHONE).matches) url.searchParams.delete("study");
      // Y que arranque ya en el tema de la página, sin pasar por el otro.
      url.searchParams.set("theme", theme);
      panel.src = url.pathname + url.search;
      // El panel nuevo arranca parado.
      if (state.playing) {
        listenedBefore += performance.now() - playingSince;
        state.playing = false;
        tell();
      }
    },
    setTheme(next) {
      theme = next;
      // El panel ya sabe cambiar de tema con un mensaje (src/web-page.ts).
      panel.contentWindow?.postMessage({ rumorTheme: next }, location.origin);
    },
  };
}
