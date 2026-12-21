// La luz de la portada (SPEC §10.2).
//
// Debajo del titular hay una luz con los tres colores del icono, vista a
// través de un cristal acanalado (light.ts la dibuja). Aquí se decide cómo se
// mueve: cuánto luce cada color y cuánto sube cada canal del cristal. El
// sonido lo pone el panel de verdad, metido en un <iframe> más abajo: cuando
// suena, cuenta qué color suena y cómo es su espectro (player.ts lo reparte).

import type { Color, Player } from "./player";
import { createLight, MAX_CHANNELS, type Light, type Place } from "./light";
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

// ---------- La luz ----------

/** Cuánto luce cada color (0 apagado, 1 encendido): con todo parado, y los que no suenan. */
const STOPPED = 0.42;
const OTHERS = 0.22;
/** Con el ratón encima de «Escúchalo ya»: cuánto luce el color que va a sonar y cuánto se sueltan las barras. */
const TEMPT_LEVEL = 0.8;
const TEMPT_LIFT = 0.22;
/** Cuánto suben y bajan los canales con las olas: en reposo y sonando (0,1 = un 10 %). */
const WAVE_REST = 0.24;
const WAVE_PLAYING = 0.28;
/** Cuánto más deprisa van las olas y el grano mientras suena. */
const FASTER = 2.2;
/** Cuánto sube un canal por cada desviación típica de su parte del sonido (pulse.ts). */
const SOUND_GAIN = 0.07;
/** El espectro, junto en tantas partes: cada canal del cristal sigue a una. */
const PARTS = 16;
/** El despegue de las barras, en milisegundos: del suelo a flotar (y la vuelta). */
const LIFT_MS = 1500;
/** Por dónde empieza: el sitio de cada color en la luz (0 izquierda, 1 derecha). */
const ORIGIN: Record<Color, number> = { pink: 0.1, brown: 0.5, white: 0.9 };
/** El fondo del monitor: ancho de sus canales, en px, y altura a la que flota la onda. */
const WALL_CHANNEL = 32;
const WALL_AXIS = 0.48;
/** Las barras del pie: a qué altura flotan mientras suena. */
const FOOTER_AXIS = 0.8;
/** La entrada, en milisegundos: lo que tarda en encenderse la luz. */
const INTRO_MS = 1800;
/** Al cargar, las barras nacen flotando (la onda) y, pasado este rato, caen al suelo. */
const FLOAT_MS = 1300;
/** Unos 60 fotogramas por segundo bastan: en una pantalla de 144 Hz, dibujar más no se nota y gasta. */
const FRAME_MS = 1000 / 60;

// ---------- El logo ----------

/** Cuánto late cada barra del logo por cada desviación típica de su tramo (pulse.ts). */
const LOGO_GAIN = 0.2;
/** Lo que más puede encogerse o estirarse una barra del logo (1 = su altura). */
const LOGO_MIN = 0.6;
const LOGO_MAX = 1.45;

/** El ratón, cuando no está encima de la luz. */
const AWAY = { x: 0, strength: 0 };

/** Media de unas bandas, en dB. */
const mean = (bands: number[], idx: number[]) => idx.reduce((s, i) => s + bands[i], 0) / idx.length;

/** Un sitio de la página donde se ve la luz. */
interface View {
  canvas: HTMLCanvasElement;
  light: Light;
  visible: boolean;
  /** Cuánto sube cada canal, y la parte que pone el sonido, ya suavizada. */
  bars: Float32Array;
  pushed: Float32Array;
}

/** Sin reproductor (la descarga, la página que no existe), la luz se queda en reposo. */
export function initHero(player?: Player): void {
  const canvas = document.querySelector<HTMLCanvasElement>("[data-light]");
  const wallpaper = document.querySelector<HTMLCanvasElement>("[data-wallpaper]");
  // La misma luz en tres sitios: la portada, el fondo de pantalla del monitor
  // (barras más finas y la onda más arriba, para que no la tape la barra de
  // tareas) y el pie, casi apagada (site.css). Se mueven a la vez.
  const views: View[] = [];
  const light = addView(canvas, {});
  addLater(wallpaper, { channel: WALL_CHANNEL, axis: WALL_AXIS, span: besidePanel });
  addLater(document.querySelector<HTMLCanvasElement>("[data-footer-light]"), { axis: FOOTER_AXIS });

  /**
   * Las que no se ven al llegar se preparan cuando se acercan a la pantalla:
   * cada una pide su contexto a la tarjeta gráfica, y eso para la página un momento.
   */
  function addLater(el: HTMLCanvasElement | null, place: Place) {
    if (!el) return;
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        near.disconnect();
        addView(el, place);
        const view = views.find((v) => v.canvas === el);
        if (view) watch(view);
      },
      { rootMargin: "60% 0px" },
    );
    near.observe(el);
  }

  /** Qué parte del monitor deja libre el panel: si no, taparía el lado del blanco. */
  function besidePanel(): number {
    const panel = document.querySelector<HTMLElement>(".desk__panel");
    if (!panel || !wallpaper?.clientWidth) return 1;
    // El panel va encogido con `scale`, que offsetWidth no cuenta.
    const scale = parseFloat(getComputedStyle(panel).scale) || 1;
    return Math.max(0.4, 1 - (panel.offsetWidth * scale) / wallpaper.clientWidth);
  }

  function addView(el: HTMLCanvasElement | null, place: Place): Light | null {
    const made = el && createLight(el, place);
    // Sin WebGL queda el degradado quieto de site.css.
    el?.toggleAttribute("data-ready", Boolean(made));
    if (!el || !made) return null;
    const view: View = {
      canvas: el,
      light: made,
      visible: el === canvas,
      bars: new Float32Array(MAX_CHANNELS),
      pushed: new Float32Array(MAX_CHANNELS),
    };
    views.push(view);
    return made;
  }
  const seen = () => views.some((v) => v.visible);
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  let playing = false;
  let color: Color = "pink";

  // «Escúchalo ya»: al pasar el ratón por encima, las barras del color que va a
  // sonar se encienden y empiezan a soltarse, como cogiendo impulso.
  let tempting = false;
  document.querySelectorAll<HTMLElement>("[data-listen]").forEach((button) => {
    button.addEventListener("pointerenter", (e) => {
      tempting = e.pointerType === "mouse";
      start();
    });
    button.addEventListener("pointerleave", () => (tempting = false));
    // Al pulsar ya no hay que tentar a nadie (y, al pausar, las barras caen del todo).
    button.addEventListener("click", () => (tempting = false));
  });

  // ---------- Lo que dice el panel ----------

  /** El nivel de cada tramo del sonido, y cuánto luce ahora cada color. */
  // El pulso de cada tramo para el logo, en el orden de COLORS.
  const logoPulse = new Pulse(COLORS.length);
  const tramos = [0, 0, 0];
  const shown: Record<Color, number> = { brown: STOPPED, pink: STOPPED, white: STOPPED };
  // El pulso de cada parte del espectro, para los canales del cristal.
  const partPulse = new Pulse(PARTS);
  const parts = Array.from({ length: PARTS }, (_, i) =>
    Array.from({ length: BANDS / PARTS }, (_, j) => (i * BANDS) / PARTS + j),
  );
  const partLevels = new Array<number>(PARTS).fill(0);
  let lastBands = 0;

  // Las barras del logo de la barra de arriba (rosa, marrón y blanco, en el
  // orden del icono): mientras suena, cada una late con su tramo del sonido,
  // como la luz. Parado, cada una a su altura.
  const logoBars = new Map<Color, HTMLElement>();
  const bars = document.querySelectorAll<HTMLElement>(".nav .logo > i");
  (["pink", "brown", "white"] as const).forEach((c, i) => {
    if (bars[i]) logoBars.set(c, bars[i]);
  });
  const pulse: Record<Color, number> = { brown: 1, pink: 1, white: 1 };

  player?.onState((s) => {
    // Al arrancar o cambiar de color, el pulso vuelve a empezar.
    if (s.playing !== playing || s.color !== color) {
      logoPulse.reset(performance.now());
      partPulse.reset(performance.now());
    }
    playing = s.playing;
    color = s.color;
    showState();
    start();
  });

  player?.onBands((bands) => {
    if (bands.length !== BANDS) return;
    COLORS.forEach((c, i) => (tramos[i] = mean(bands, RANGES[c])));
    lastBands = performance.now();
    logoPulse.push(tramos, lastBands);
    parts.forEach((idx, i) => (partLevels[i] = mean(bands, idx)));
    partPulse.push(partLevels, lastBands);
    start();
  });

  /** El estado en la página: el acento sigue al color, y la tarjeta del que suena se enciende. */
  function showState() {
    root.toggleAttribute("data-playing", playing);
    // Desde la primera vez que suena, «Escúchalo ya» deja de llamar la atención (site.css).
    if (playing) root.toggleAttribute("data-heard", true);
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
    // La luz cambia de color sin prisa: ~95 % del camino en algo más de un segundo.
    const slow = still ? 1 : 1 - Math.exp(-dt / 380);
    // El logo, más rápido (~120 ms): solo une un dato con el siguiente.
    const quick = still ? 1 : 1 - Math.exp(-dt / 40);
    const fresh = playing && now - lastBands < 400;

    let moving = false;
    COLORS.forEach((c, i) => {
      // Parado: los tres a media luz. Sonando: el color que suena se enciende
      // y los otros se quedan en brasa.
      let goal = tempting && c === color ? TEMPT_LEVEL : STOPPED;
      if (playing) goal = c === color ? 1 : OTHERS;
      shown[c] += (goal - shown[c]) * slow;
      if (Math.abs(goal - shown[c]) > 0.002) moving = true;

      let beat = 1;
      if (fresh && !still) beat = Math.max(LOGO_MIN, Math.min(LOGO_MAX, 1 + logoPulse.z[i] * LOGO_GAIN));
      pulse[c] += (beat - pulse[c]) * quick;
      if (Math.abs(beat - pulse[c]) > 0.002) moving = true;
      // `style.setProperty` (CSSOM) está permitido por la CSP, a diferencia de style="".
      logoBars.get(c)?.style.setProperty("--pulse", pulse[c].toFixed(3));
    });
    if (seen()) drawLight(now, dt, still, fresh);
    // Con la luz a la vista no se para nunca (menos con «reducir movimiento»).
    if (fresh || moving || (seen() && !still)) raf = requestAnimationFrame(tick);
  };

  let born = 0;
  let lastDraw = 0;
  /** El reloj de las olas. Es propio para poder acelerarlo sin que den un salto. */
  let clock = 0;
  let speed = 1;
  let wave = WAVE_REST;
  const frame = {
    levels: [0, 0, 0] as [number, number, number],
    grain: 0,
    intro: 0,
    pointer: { x: 0, strength: 0 },
    lift: 1,
    origin: ORIGIN.pink,
  };

  // El ratón encima de las barras: se levantan un poco por donde pasa. En el
  // resto de la portada no hacen caso. Con el dedo tampoco: ahí mover es bajar
  // por la página.
  const hero = canvas?.parentElement;
  const pointer = { x: 0, y: 0, inside: false };
  hero?.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    // Al entrar, la luz nace donde está el ratón: no viene corriendo de otro sitio.
    if (frame.pointer.strength < 0.05) frame.pointer.x = e.clientX;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.inside = true;
  });
  hero?.addEventListener("pointerleave", () => (pointer.inside = false));

  function drawLight(now: number, dt: number, still: boolean, fresh: boolean) {
    born ||= now;
    const ease = 1 - Math.exp(-dt / 500);
    speed += ((playing ? FASTER : 1) - speed) * ease;
    wave += ((playing ? WAVE_PLAYING : WAVE_REST) - wave) * ease;
    if (!still) clock += (dt / 1000) * speed;

    const follow = 1 - Math.exp(-dt / 110);
    for (const { light, visible, bars, pushed } of views) {
      if (!visible) continue;
      const n = light.channels();
      for (let i = 0; i < n; i++) {
        // Tres olas lentas de distinto largo que se cruzan: no se ve cuándo se repiten.
        const swell =
          0.42 * Math.sin(i * 0.52 + clock * 0.62) +
          0.28 * Math.sin(i * 0.21 - clock * 0.41 + 1.3) +
          0.42 * Math.sin(i * 1.63 + clock * 0.87 + 4.1);
        // Y, sonando, el pulso de su parte del espectro: graves a la izquierda.
        const part = Math.min(PARTS - 1, Math.floor((i / n) * PARTS));
        const goal = fresh && !still ? partPulse.z[part] * SOUND_GAIN : 0;
        pushed[i] += (goal - pushed[i]) * follow;
        bars[i] = (still ? 0 : swell * wave) + pushed[i];
      }
    }

    // El despegue avanza a paso fijo; el shader le da la curva a cada barra.
    // Flotan mientras suena y, recién cargada la página, un momento antes de caer.
    const entering = !still && now - born < FLOAT_MS;
    const goal = playing || entering ? 1 : tempting ? TEMPT_LIFT : 0;
    // El lado por el que empieza solo cambia con las barras quietas: a medias, darían un salto.
    if (frame.lift === 0 || frame.lift === 1) frame.origin = ORIGIN[color];
    const step = still ? 1 : dt / LIFT_MS;
    const left = goal - frame.lift;
    frame.lift = Math.abs(left) <= step ? goal : frame.lift + Math.sign(left) * step;

    // Sigue al ratón con un poco de retraso, y se apaga despacio cuando se va.
    const near = frame.pointer;
    let touch = 0;
    if (light && hero && pointer.inside && !still) {
      // La altura se mide en cada fotograma: al bajar, la portada se mueve debajo del ratón quieto.
      const box = hero.getBoundingClientRect();
      touch = light.over((pointer.y - box.top) / box.height, frame.lift);
    }
    near.x += (pointer.x - near.x) * (1 - Math.exp(-dt / 220));
    near.strength += (touch - near.strength) * (1 - Math.exp(-dt / 450));

    if (!still && frame.intro === 1 && now - lastDraw < FRAME_MS - 4) return;
    lastDraw = now;
    const p = still ? 1 : Math.min(1, (now - born) / INTRO_MS);
    frame.intro = 1 - (1 - p) ** 3;
    frame.levels[0] = shown.pink;
    frame.levels[1] = shown.brown;
    frame.levels[2] = shown.white;
    frame.grain = clock * 0.05;
    for (const view of views) {
      if (!view.visible) continue;
      // El ratón solo cuenta en la portada.
      const pointer = view.canvas === canvas ? frame.pointer : AWAY;
      view.light.draw({ ...frame, bars: view.bars, pointer });
    }
  }

  /** Fuera de la pantalla no se dibuja. */
  function watch(view: View) {
    new IntersectionObserver(([entry]) => {
      view.visible = entry.isIntersecting;
      if (view.visible) start();
    }).observe(view.canvas);
  }
  views.forEach(watch);
  // Al cambiar de tema, la luz coge los colores nuevos.
  new MutationObserver(() => views.forEach((v) => v.light.recolor())).observe(root, {
    attributeFilter: ["data-theme"],
  });

  function start() {
    if (!raf) {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  reduced.addEventListener("change", start);
  // El primer fotograma: empieza la entrada de la luz.
  start();
}
