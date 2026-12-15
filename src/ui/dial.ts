// The sphere (SPEC §4.3b): the study card's clock and, small, the mini
// clock's button. A ring on the accent's soft tint round a raised face; on
// the ring, the Pomodoro phase as an arc with a knob at its tip, or the
// stopwatch's short trail going round once a minute. The knob glides from
// one second to the next (`--dur-tick`); every size comes from tokens.css.

const NS = "http://www.w3.org/2000/svg";

export interface DialView {
  /** Pomodoro phase done, 0–1; `null` without a phase. */
  progress: number | null;
  /** Stopwatch: seconds worked, for the trail; `null` without one. */
  trail: number | null;
  look: "running" | "paused" | "break" | "idle";
}

/** Token names for each size of sphere. */
const SIZES = {
  panel: { size: "--dial-size", stroke: "--dial-stroke", knob: "--dial-knob", ring: "--dial-knob-ring", gap: "--dial-face-gap" },
  mini: { size: "--mini-dial", stroke: "--mini-dial-stroke", knob: "--mini-knob", ring: "--mini-knob-ring", gap: "--mini-face-gap" },
} as const;

function token(name: string): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** El salto más grande que se desliza, en grados: dos segundos y medio de
 *  estela. Un tic normal son 6°; más que esto es tiempo que no se vio pasar. */
const MAX_GLIDE = 15;

/**
 * Mueve una marca del anillo hasta un ángulo. De un tic al siguiente se
 * desliza (la transición CSS de `--dur-tick`), pero se coloca de golpe si:
 *   - es el primer dibujo: no hay un sitio anterior del que venir;
 *   - retrocede: empieza otra fase u otra sesión;
 *   - el salto es grande: el panel estaba cerrado y Rust no le mandaba los
 *     tics. Deslizarse ahí sería dar en un segundo todas las vueltas perdidas.
 *
 * `draw` escribe el ángulo en el estilo del nodo. Devuelve dos funciones que
 * comparten `last`, como los métodos de una clase de C++ con un dato privado.
 */
function glider(node: SVGElement, draw: (deg: number) => void) {
  let last: number | null = null;

  const jump = (deg: number) => {
    node.style.transition = "none";
    draw(deg);
    // Obliga al navegador a aplicar el estilo ya, sin transición. Sin esto
    // juntaría los dos cambios de `transition` y se deslizaría igual.
    void node.getBoundingClientRect();
    node.style.transition = "";
  };

  return {
    to(deg: number) {
      if (last === null || deg < last || deg - last > MAX_GLIDE) jump(deg);
      else draw(deg);
      last = deg;
    },
    /** Termina ya lo que se estuviera deslizando. */
    settle() {
      if (last !== null) jump(last);
    },
  };
}

export function dial(host: HTMLElement, kind: keyof typeof SIZES) {
  const t = SIZES[kind];
  const size = token(t.size);
  const stroke = token(t.stroke);
  const knob = token(t.knob);
  const c = size / 2;
  const r = c - stroke / 2 - 1;
  const face = r - stroke / 2 - token(t.gap);
  const tail = token("--dial-tail");

  const root = svg("svg", { class: "dial-svg", viewBox: `0 0 ${size} ${size}`, width: size, height: size, "aria-hidden": "true" });
  const ring = (cls: string, extra: Record<string, string | number> = {}) =>
    svg("circle", { class: cls, cx: c, cy: c, r, "stroke-width": stroke, pathLength: 100, ...extra });
  const tip = () => svg("circle", { class: "dial-knob", cx: c + r, cy: c, r: knob, "stroke-width": token(t.ring) });

  // From the top, clockwise: the ring is drawn turned a quarter back.
  const rotor = svg("g", { class: "dial-marks", transform: `rotate(-90 ${c} ${c})` });
  const arc = ring("dial-arc", { "stroke-dasharray": "100 100", "stroke-dashoffset": 100 });
  const hand = svg("g", { class: "dial-hand" });
  hand.append(tip());
  const trail = svg("g", { class: "dial-hand dial-trail" });
  trail.append(ring("dial-tail", { "stroke-dasharray": `${tail} ${100 - tail}`, "stroke-dashoffset": tail }), tip());
  rotor.append(arc, hand, trail);
  root.append(ring("dial-track"), svg("circle", { class: "dial-face", cx: c, cy: c, r: face }), rotor);
  host.prepend(root);

  const turn = (group: SVGGElement) => glider(group, (deg) => (group.style.transform = `rotate(${deg}deg)`));
  // El arco va con su bola: mismo ángulo y misma regla, para no separarse.
  const arcGlide = glider(arc, (deg) => (arc.style.strokeDashoffset = String(100 - (deg / 360) * 100)));
  const handGlide = turn(hand);
  const trailGlide = turn(trail);

  // Con la ventana oculta, el navegador congela las transiciones aunque sigan
  // llegando tics (el mini reloj los recibe siempre). Al volver a verse, cada
  // marca se pone en su sitio en vez de recuperar el camino. No hace falta
  // quitar el aviso: la esfera dura lo mismo que su página.
  document.addEventListener("visibilitychange", () => {
    for (const g of [arcGlide, handGlide, trailGlide]) g.settle();
  });

  return {
    render(v: DialView) {
      host.dataset.look = v.look;
      const p = v.progress;
      hand.style.visibility = arc.style.visibility = p === null ? "hidden" : "";
      trail.style.visibility = v.trail === null ? "hidden" : "";
      if (p !== null) {
        arcGlide.to(p * 360);
        handGlide.to(p * 360);
      }
      // Una vuelta por minuto: 6° por segundo.
      if (v.trail !== null) trailGlide.to(v.trail * 6);
    },
  };
}
