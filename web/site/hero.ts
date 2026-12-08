// La portada y el panel de la web (SPEC §10.2).
//
// Detrás del titular, las tres barras del icono de Rumor se vuelven haces de
// luz. El sonido lo pone el panel de verdad, metido en un <iframe> más abajo
// (web/dist, servido como /panel/): cuando suena, el panel le cuenta a esta
// página qué color suena y cómo es su espectro (src/api.ts, `toPage`), y los
// haces le siguen. Cada haz es una parte del sonido:
//   marrón → graves (20–250 Hz), rosa → medios (250 Hz–2 kHz), blanco → agudos.

export type Color = "pink" | "brown" | "white";

/** Lo que la portada le da a site.ts. */
export interface Hero {
  /** Pone el panel en el idioma de la página (lo recarga). */
  setLang(lang: "es" | "en"): void;
}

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

export function initHero(): Hero | null {
  const frame = document.querySelector<HTMLIFrameElement>("[data-panel]");
  const beams = new Map<Color, HTMLElement>();
  document.querySelectorAll<HTMLElement>("[data-beam]").forEach((el) => beams.set(el.dataset.beam as Color, el));
  if (!frame || beams.size !== 3) return null;
  // Desde aquí, `panel` es el <iframe> y TypeScript sabe que no es null
  // (como pasar de un puntero comprobado a una referencia en C++).
  const panel: HTMLIFrameElement = frame;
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

  addEventListener("message", (e: MessageEvent) => {
    // Solo se escucha al propio panel: mismo sitio y el mismo <iframe>.
    if (e.origin !== location.origin || e.source !== panel.contentWindow) return;
    const data = e.data as { rumorState?: { playing: boolean; color: Color }; rumorBands?: number[] };
    if (data.rumorState) {
      playing = data.rumorState.playing;
      color = data.rumorState.color;
      showState();
    }
    if (Array.isArray(data.rumorBands) && data.rumorBands.length === BANDS) {
      const bands = data.rumorBands;
      for (const c of COLORS) {
        raw[c] = mean(bands, RANGES[c]);
        // La media lenta: el ruido es constante, así que lo que se ve es
        // cuánto se aparta cada medida de lo normal (el «pulso»).
        avg[c] = lastBands ? avg[c] + (raw[c] - avg[c]) * 0.05 : raw[c];
      }
      lastBands = performance.now();
    }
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

  // ---------- El tamaño del panel ----------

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

  reduced.addEventListener("change", start);
  // Un primer fotograma: pone los haces en su nivel de reposo.
  start();

  return {
    setLang(lang) {
      // El panel elige su idioma al arrancar (`?lang=`): para cambiarlo se recarga.
      // La primera vez no tiene src todavía: se toma la dirección de data-src.
      const url = new URL(panel.getAttribute("src") ?? panel.dataset.src ?? "/panel/index.html", location.href);
      if (panel.hasAttribute("src") && url.searchParams.get("lang") === lang) return;
      url.searchParams.set("lang", lang);
      panel.src = url.pathname + url.search;
      playing = false;
      showState();
      start();
    },
  };
}
