// La historia del sonido (SPEC §10.2): cómo nace el ruido, contado al bajar.
//
// A un lado (arriba, en el móvil) hay un dibujo que se queda quieto en la
// pantalla: la onda, muestra a muestra, y debajo su espectro. Al otro, cinco
// pasos que van pasando al bajar, y cada uno cambia el dibujo:
//   1. números al azar: cada muestra, un palito con su punto;
//   2. ruido blanco: muchas muestras seguidas forman la onda; espectro plano;
//   3. rosa: los mismos números, filtrados; −3 dB por octava;
//   4. marrón: cada número se suma a lo que había; −6 dB por octava;
//   5. nunca se repite: el color que suena, y el contador de muestras nuevas.
//
// La onda se calcula de verdad, con los filtros de la app (noise.rs), pero es
// un dibujo: va muchísimo más despacio que el sonido (unos cientos de muestras
// por segundo en vez de 48 000), si no, no se vería nada. Los tres colores
// salen de los mismos números: al pasar de blanco a rosa se ve la misma onda
// suavizarse. Con «reducir movimiento», el dibujo cambia de paso pero no corre.

import type { Key } from "./i18n";
import type { Color, Player } from "./player";

type Step = "numbers" | "white" | "pink" | "brown" | "never";
/** Con qué se dibuja: un color, o «números sueltos» (gris). */
type Ink = Color | "plain";
const INKS: readonly Ink[] = ["plain", "white", "pink", "brown"];

/** Pendiente del espectro de cada uno, en dB por octava. */
const SLOPE: Record<Ink, number> = { plain: 0, white: 0, pink: -3, brown: -6 };
/** Lo que se lee junto al espectro. */
const SLOPE_TEXT: Record<Ink, Key> = {
  plain: "storySlopeNone",
  white: "storySlopeFlat",
  pink: "storySlope3",
  brown: "storySlope6",
};

/** Cuántas muestras se guardan (más de las que caben en el dibujo más ancho). */
const CAP = 1024;
/** Palitos que se ven en el paso de los números. */
const STICKS = 28;
/** En un dibujo más estrecho que esto (el del móvil), menos palitos y sin el número escrito. */
const SMALL = 220;
const STICKS_SMALL = 14;
/** Muestras que se ven en la onda. */
const SPAN = 420;
/** Muestras nuevas por segundo: despacio con los números, deprisa con la onda. */
const SLOW = 5;
const FAST = 260;
/** Lo que tarda el dibujo en pasar de un paso a otro (ms). */
const MORPH_MS = 450;
/**
 * El marrón del dibujo «olvida» lo que llevaba con este factor por muestra.
 * Es el de la app a 48 kHz pasado a la velocidad del dibujo: así se ve
 * moverse despacio dentro del dibujo, como se oye.
 */
const BROWN_LEAK = 0.97;
/** El espectro: de 20 Hz a 20 kHz son casi 10 octavas; ±30 dB llenan su alto. */
const OCTAVES = Math.log2(20_000 / 20);
const DB_RANGE = 30;

/** Lo que el resto de la página necesita de la historia. */
export interface Story {
  /** Vuelve a escribir sus textos (al cambiar de idioma). */
  render(): void;
}

/** Los generadores del dibujo: los tres a partir del mismo número al azar. */
class Painter {
  private b = new Float64Array(7);
  private brown = 0;
  /**
   * Lo «normal» de cada uno (su valor eficaz, RMS), para dibujarlos del mismo
   * alto. El del blanco es fijo: el de un número al azar entre −1 y 1, √(1/3).
   */
  private rms = { white: Math.sqrt(1 / 3), pink: 0.3, brown: 0.3 };
  readonly white = new Float32Array(CAP);
  readonly pink = new Float32Array(CAP);
  readonly brownOut = new Float32Array(CAP);
  /** Los números tal cual, entre −1 y 1 (para los palitos). */
  readonly raw = new Float32Array(CAP);
  /** Dónde se escribe la siguiente muestra (un búfer circular, como en C++). */
  head = 0;

  constructor() {
    // Unos miles de muestras de calentamiento: los filtros arrancan en 0 y
    // tardan un poco en tener su forma de verdad.
    for (let i = 0; i < 6000; i++) this.next();
  }

  next(): void {
    const w = Math.random() * 2 - 1;
    // El ruido rosa de Paul Kellet, con los números de Pink::sample (noise.rs).
    const b = this.b;
    b[0] = 0.99886 * b[0] + w * 0.0555179;
    b[1] = 0.99332 * b[1] + w * 0.0750759;
    b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856;
    b[4] = 0.55 * b[4] + w * 0.5329522;
    b[5] = -0.7616 * b[5] - w * 0.016898;
    const pink = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
    // El marrón: lo que había, olvidado un poco, más el número nuevo.
    this.brown = BROWN_LEAK * this.brown + w;

    // Cada uno, dividido por lo que suele medir: los tres, del mismo alto.
    const r = this.rms;
    r.pink = Math.sqrt(r.pink * r.pink + (pink * pink - r.pink * r.pink) * 0.002);
    r.brown = Math.sqrt(r.brown * r.brown + (this.brown * this.brown - r.brown * r.brown) * 0.002);

    const h = this.head;
    this.raw[h] = w;
    this.white[h] = w / r.white;
    this.pink[h] = pink / r.pink;
    this.brownOut[h] = this.brown / r.brown;
    this.head = (h + 1) % CAP;
  }

  /** La muestra de hace `ago` muestras (0 = la última). */
  at(buf: Float32Array, ago: number): number {
    return buf[(this.head - 1 - ago + CAP * 2) % CAP];
  }
}

export function initStory(player: Player, t: (key: Key) => string, locale: () => string): Story | null {
  const section = document.querySelector<HTMLElement>("[data-story]");
  const waveCanvas = section?.querySelector<HTMLCanvasElement>("[data-story-wave]");
  const specCanvas = section?.querySelector<HTMLCanvasElement>("[data-story-spectrum]");
  const stage = section?.querySelector<HTMLElement>("[data-story-stage]");
  const slopeLabel = section?.querySelector<HTMLElement>("[data-story-slope]");
  const waveCtx = waveCanvas?.getContext("2d");
  const specCtx = specCanvas?.getContext("2d");
  if (!section || !waveCanvas || !specCanvas || !stage || !waveCtx || !specCtx) return null;
  // Ya comprobados: desde aquí TypeScript sabe que no son null.
  const sec: HTMLElement = section;
  const stg: HTMLElement = stage;
  const wc: HTMLCanvasElement = waveCanvas;
  const sc: HTMLCanvasElement = specCanvas;
  const wx: CanvasRenderingContext2D = waveCtx;
  const sx: CanvasRenderingContext2D = specCtx;
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const steps = [...sec.querySelectorAll<HTMLElement>("[data-step]")];

  const painter = new Painter();
  let step: Step = "numbers";

  // ---------- Colores (de los tokens, regla 9) ----------

  /** Cada tinta en [r, g, b], para poder mezclarlas mientras cambia de paso. */
  const rgb: Record<Ink, [number, number, number]> = {
    plain: [200, 200, 200],
    white: [200, 200, 200],
    pink: [200, 200, 200],
    brown: [200, 200, 200],
  };
  let line = "rgba(255,255,255,0.1)";
  let mono = "monospace";

  /** Convierte cualquier color de CSS a [r, g, b]: el canvas lo traduce al leerlo. */
  function toRgb(css: string): [number, number, number] {
    wx.fillStyle = "#000";
    wx.fillStyle = css;
    const v = wx.fillStyle; // "#rrggbb" o "rgba(r, g, b, a)"
    if (v.startsWith("#")) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
    const n = v.match(/[\d.]+/g)?.map(Number) ?? [200, 200, 200];
    return [n[0], n[1], n[2]];
  }

  function readColors() {
    const s = getComputedStyle(root);
    const get = (name: string) => s.getPropertyValue(name).trim();
    rgb.plain = toRgb(get("--site-text-dim"));
    rgb.white = toRgb(get("--accent-white"));
    rgb.pink = toRgb(get("--accent-pink"));
    rgb.brown = toRgb(get("--accent-brown"));
    line = get("--site-line");
    mono = get("--site-font-mono") || "monospace";
  }

  // ---------- El paso y la mezcla ----------

  /** Qué tinta toca en cada paso; en el último, la del color que suena. */
  const inkOf = (s: Step): Ink => (s === "numbers" ? "plain" : s === "never" ? player.state().color : s);

  /** Cuánto pesa cada tinta ahora (suman 1): pasan de una a otra poco a poco. */
  const weight: Record<Ink, number> = { plain: 1, white: 0, pink: 0, brown: 0 };
  /** 1 = se ven los palitos de los números; 0 = la onda. */
  let sticks = 1;
  let slope = 0;
  /** Las muestras que ya han entrado (con decimales: entran poco a poco). */
  let fed = 0;

  function setStep(next: Step) {
    if (next === step) return;
    step = next;
    steps.forEach((el) => el.classList.toggle("is-active", el.dataset.step === next));
    const ink = inkOf(next);
    stg.dataset.ink = ink;
    if (slopeLabel) slopeLabel.textContent = t(SLOPE_TEXT[ink]);
    kick();
  }

  // ---------- Dibujar ----------

  /** Ajusta el canvas a su tamaño en pantalla (por píxel real, para que no se vea borroso). */
  function fit(cv: HTMLCanvasElement, c: CanvasRenderingContext2D) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    return { w, h };
  }

  /** La tinta de ahora: la mezcla de las cuatro según su peso. */
  function mixed(alpha: number) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const ink of INKS) {
      r += rgb[ink][0] * weight[ink];
      g += rgb[ink][1] * weight[ink];
      b += rgb[ink][2] * weight[ink];
    }
    return `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${alpha})`;
  }

  function drawWave() {
    const { w, h } = fit(wc, wx);
    const mid = h / 2;
    const amp = h * 0.42;
    const frac = fed - Math.floor(fed);

    // La línea del cero.
    wx.fillStyle = line;
    wx.fillRect(0, Math.round(mid), w, 1);

    // La onda: cada muestra, la mezcla de los colores según su peso.
    if (sticks < 0.99) {
      const dx = w / (SPAN - 1);
      wx.beginPath();
      for (let k = 0; k < SPAN; k++) {
        const v =
          painter.at(painter.white, k) * (weight.plain + weight.white) +
          painter.at(painter.pink, k) * weight.pink +
          painter.at(painter.brownOut, k) * weight.brown;
        const x = w - (k + frac) * dx;
        const y = mid - Math.max(-1, Math.min(1, v * 0.34)) * amp;
        if (k === 0) wx.moveTo(x, y);
        else wx.lineTo(x, y);
      }
      wx.lineWidth = 1.5;
      wx.lineJoin = "round";
      wx.strokeStyle = mixed(1 - sticks);
      wx.stroke();
    }

    // Los números sueltos: un palito por muestra, con su punto.
    if (sticks > 0.01) {
      const count = w < SMALL ? STICKS_SMALL : STICKS;
      const dx = w / count;
      wx.strokeStyle = mixed(sticks * 0.55);
      wx.fillStyle = mixed(sticks);
      wx.lineWidth = 1.5;
      for (let k = 0; k <= count; k++) {
        const v = painter.at(painter.raw, k);
        const x = w - dx / 2 - (k + frac) * dx;
        const y = mid - v * amp;
        wx.beginPath();
        wx.moveTo(x, mid);
        wx.lineTo(x, y);
        wx.stroke();
        wx.beginPath();
        wx.arc(x, y, 3, 0, Math.PI * 2);
        wx.fill();
      }
      // El último número, escrito: se ve que son números de verdad.
      if (w < SMALL) return;
      const v = painter.at(painter.raw, 0);
      const x = w - dx / 2 - frac * dx;
      wx.font = `12px ${mono}`;
      wx.textAlign = "right";
      wx.fillStyle = `rgba(${rgb.plain.join(", ")}, ${sticks})`;
      wx.fillText(v.toLocaleString(locale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 }), x - 8, v > 0 ? mid - v * amp - 8 : mid - v * amp + 18);
    }
  }

  let clock = 0;

  /**
   * La altura del espectro en un punto (0 = graves, 1 = agudos): la pendiente,
   * girando alrededor de 1 kHz, y un temblor suave para que respire.
   */
  function spectrumY(u: number, h: number, perDb: number) {
    const oct = u * OCTAVES;
    const wobble = reduced.matches ? 0 : Math.sin(oct * 1.7 - clock * 1.3) * 0.8 + Math.sin(oct * 3.1 + clock * 2.1) * 0.4;
    return h / 2 - (slope * (oct - Math.log2(1000 / 20)) + wobble) * perDb;
  }

  function drawSpectrum() {
    const { w, h } = fit(sc, sx);
    const pad = 8;
    const perDb = (h / 2 - pad) / DB_RANGE;
    // Las rayitas de cada década (100 Hz, 1 kHz, 10 kHz): dónde está cada cosa.
    sx.fillStyle = line;
    for (const f of [100, 1000, 10_000]) sx.fillRect(Math.round((Math.log2(f / 20) / OCTAVES) * w), pad, 1, h - 2 * pad);
    sx.fillRect(0, Math.round(h / 2), w, 1);

    // Con los números sueltos aún no hay espectro que enseñar: casi apagado.
    const alpha = 1 - sticks * 0.85;
    const n = 64;
    const trace = () => {
      sx.beginPath();
      for (let i = 0; i <= n; i++) {
        const y = spectrumY(i / n, h, perDb);
        if (i === 0) sx.moveTo(0, y);
        else sx.lineTo((i / n) * w, y);
      }
    };
    // Debajo, un velo de su color; encima, la línea con su brillo.
    trace();
    sx.save();
    sx.lineTo(w, h);
    sx.lineTo(0, h);
    sx.closePath();
    const fill = sx.createLinearGradient(0, 0, 0, h);
    fill.addColorStop(0, mixed(0.22 * alpha));
    fill.addColorStop(1, mixed(0));
    sx.fillStyle = fill;
    sx.fill();
    sx.restore();
    trace();
    sx.lineWidth = 2;
    sx.strokeStyle = mixed(alpha);
    sx.shadowColor = mixed(0.6 * alpha);
    sx.shadowBlur = 10;
    sx.stroke();
    sx.shadowBlur = 0;
  }

  // ---------- Animación ----------

  let raf = 0;
  let last = 0;
  let visible = false;

  const frame = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    const still = reduced.matches;
    const k = still ? 1 : 1 - Math.exp(-dt / (MORPH_MS / 3));

    // Hacia la tinta del paso de ahora.
    const goal = inkOf(step);
    let settling = false;
    for (const ink of INKS) {
      weight[ink] += ((ink === goal ? 1 : 0) - weight[ink]) * k;
      if (Math.abs((ink === goal ? 1 : 0) - weight[ink]) > 0.002) settling = true;
    }
    const stickGoal = step === "numbers" ? 1 : 0;
    sticks += (stickGoal - sticks) * k;
    slope += (SLOPE[goal] - slope) * k;
    if (Math.abs(stickGoal - sticks) > 0.002 || Math.abs(SLOPE[goal] - slope) > 0.01) settling = true;

    // Muestras nuevas: más despacio con los números, para verlos llegar.
    if (!still) {
      const before = Math.floor(fed);
      fed += ((SLOW + (FAST - SLOW) * (1 - sticks)) * dt) / 1000;
      for (let n = Math.min(CAP, Math.floor(fed) - before); n > 0; n--) painter.next();
      clock += dt / 1000;
    }

    drawWave();
    drawSpectrum();
    if (visible && (!still || settling)) raf = requestAnimationFrame(frame);
  };

  /** Arranca la animación (o pinta un fotograma, con «reducir movimiento»). */
  function kick() {
    if (!raf && visible) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  // Solo se anima mientras la sección se ve.
  new IntersectionObserver(
    (entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) kick();
      showCount();
    },
    { rootMargin: "100px 0px" },
  ).observe(sec);

  // El paso activo: el que cruza una raya horizontal de la pantalla. Con dos
  // columnas, la raya va un poco por debajo del centro. Con una (el móvil), el
  // dibujo se queda pegado arriba y tapa esa parte: la raya baja al centro de
  // lo que queda libre debajo de él, que es donde se lee el paso.
  let stepper: IntersectionObserver | null = null;
  function watchSteps() {
    stepper?.disconnect();
    let line = 50; // en % de la altura de la pantalla, desde arriba: el centro
    const css = getComputedStyle(stg);
    // El CSS centra el dibujo en la pantalla y alinea con él los pasos: para eso
    // necesita saber lo que mide. Se pone en el padre, que lo heredan los dos.
    stg.parentElement?.style.setProperty("--story-stage-h", `${stg.offsetHeight}px`);
    // Una columna = el dibujo está en la misma columna que los pasos (lo dice el CSS).
    if (css.gridColumnStart === "1") {
      const stuckBottom = parseFloat(css.top) + stg.offsetHeight;
      line = Math.round(((stuckBottom + innerHeight) / 2 / innerHeight) * 100);
      line = Math.max(50, Math.min(90, line));
    }
    stepper = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setStep((e.target as HTMLElement).dataset.step as Step);
      },
      { rootMargin: `-${line}% 0px -${100 - line}% 0px` },
    );
    steps.forEach((el) => stepper?.observe(el));
  }
  watchSteps();
  // Al cambiar el tamaño de la ventana, la raya se vuelve a calcular (con un
  // pequeño retraso, para no rehacerla en cada píxel del arrastre).
  let resizeTimer = 0;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(watchSteps, 200);
  });

  // Los colores cambian con el tema y con el color que suena (el acento).
  new MutationObserver(() => {
    readColors();
    kick();
  }).observe(root, { attributes: true, attributeFilter: ["data-theme", "data-noise"] });
  reduced.addEventListener("change", kick);

  // ---------- El contador ----------

  const count = sec.querySelector<HTMLElement>("[data-count]");
  const countText = sec.querySelector<HTMLElement>("[data-count-text]");
  const countPlay = sec.querySelector<HTMLButtonElement>("[data-count-play]");
  const countLabel = countPlay?.querySelector<HTMLElement>("[data-count-play-label]");
  let countTimer = 0;

  /** «3 min 12 s» (o «12 s» si aún no llega al minuto). */
  function duration(ms: number) {
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m > 0 ? `${m} min ${s} s` : `${s} s`;
  }

  /**
   * Las muestras nuevas desde que se le dio al play: lo que ha sonado, por
   * las muestras por segundo de cada oído, por los dos oídos (cada uno lleva
   * sus propios números, SPEC §3.1).
   */
  function showCount() {
    const ms = player.listened();
    const samples = Math.floor((ms / 1000) * player.sampleRate() * 2);
    if (count) count.textContent = samples.toLocaleString(locale());
    if (countText) countText.textContent = ms > 0 ? t("storyListened").replace("{time}", duration(ms)) : t("storyCountIdle");
    const playing = player.state().playing;
    countPlay?.toggleAttribute("data-on", playing);
    if (countLabel) countLabel.textContent = t(playing ? "listenPause" : "listen");
    // Mientras suena y se ve, se cuenta diez veces por segundo.
    const run = playing && visible;
    if (run && !countTimer) countTimer = window.setInterval(showCount, 100);
    if (!run && countTimer) {
      clearInterval(countTimer);
      countTimer = 0;
    }
  }

  countPlay?.addEventListener("click", () => player.toggle());
  player.onState(() => {
    // En el último paso, la onda toma el color que suena.
    if (step === "never") {
      stg.dataset.ink = inkOf(step);
      if (slopeLabel) slopeLabel.textContent = t(SLOPE_TEXT[inkOf(step)]);
    }
    kick();
    showCount();
  });

  // ---------- Arranque ----------

  function render() {
    if (slopeLabel) slopeLabel.textContent = t(SLOPE_TEXT[inkOf(step)]);
    showCount();
    kick();
  }

  readColors();
  stg.dataset.ink = "plain";
  steps[0]?.classList.add("is-active");
  new ResizeObserver(kick).observe(stg);
  render();
  return { render };
}
