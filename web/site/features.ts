// «Calculado, no grabado» (SPEC §10.2): dos tiras de onda que pasan de
// derecha a izquierda. Arriba, una grabación en bucle: el mismo trozo una y
// otra vez, con una línea en cada costura. Abajo, Rumor: cada barra nueva se
// inventa en el momento, así que nunca se repite (de verdad: aquí tampoco hay
// bucle, se calcula al vuelo).
//
// Solo se anima mientras se ve. Con «reducir movimiento», se dibuja quieta.

/** Lo largo del trozo grabado, en barras: corto adrede, para que se vean las costuras. */
const LOOP_BARS = 46;
/** Barras por segundo que pasan. */
const SPEED = 26;

/**
 * Una barra de onda nueva: ruido filtrado (una media que se mueve despacio
 * más un poco de grano), en 0..1. Es un dibujo, no el DSP de la app.
 */
function nextBar(state: { slow: number }): number {
  state.slow += (Math.random() - 0.5) * 0.35;
  state.slow *= 0.9;
  return Math.min(1, Math.max(0.08, 0.45 + state.slow + (Math.random() - 0.5) * 0.5));
}

export function initFeatures(): void {
  const canvas = document.querySelector<HTMLCanvasElement>("[data-loops]");
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const cv: HTMLCanvasElement = canvas;
  const c: CanvasRenderingContext2D = ctx;
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  // El trozo grabado: se inventa una vez y se repite para siempre.
  const shape = { slow: 0 };
  const loop = Array.from({ length: LOOP_BARS }, () => nextBar(shape));
  // Rumor: una cola de barras; por la derecha entran nuevas, por la izquierda salen.
  const live: number[] = [];
  const liveShape = { slow: 0 };

  let offset = 0; // barras recorridas desde el principio (con decimales)
  let raf = 0;
  let last = 0;
  let visible = false;

  /** Lee los colores y medidas de los tokens (regla 9). */
  const css = () => getComputedStyle(root);

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    const style = css();
    const step = parseFloat(style.getPropertyValue("--site-wave-step")) || 6;
    const bar = parseFloat(style.getPropertyValue("--site-wave-bar")) || 3;
    const dim = style.getPropertyValue("--site-text-faint").trim();
    const seam = style.getPropertyValue("--site-line-strong").trim();
    const accent = style.getPropertyValue("--accent").trim();

    const count = Math.ceil(w / step) + 1;
    while (live.length < count + 1) live.push(nextBar(liveShape));

    const lane = h / 2;
    const whole = Math.floor(offset);
    const frac = offset - whole;

    for (let i = 0; i < count; i++) {
      const x = i * step - frac * step;
      // Arriba: la grabación (índice dentro del bucle). Una línea en cada costura.
      const k = (whole + i) % LOOP_BARS;
      if (k === 0) {
        c.fillStyle = seam;
        c.fillRect(x - step / 2, 4, 1, lane - 8);
      }
      const a = loop[k] * (lane * 0.42);
      c.fillStyle = dim;
      c.fillRect(x, lane / 2 - a / 2, bar, a);

      // Abajo: Rumor.
      const b = live[i] * (lane * 0.42);
      c.fillStyle = accent;
      c.fillRect(x, lane + lane / 2 - b / 2, bar, b);
    }
  }

  const frame = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    const before = Math.floor(offset);
    offset += (SPEED * dt) / 1000;
    // Por cada barra que sale por la izquierda, entra una nueva por la derecha.
    for (let n = Math.floor(offset) - before; n > 0; n--) {
      live.shift();
      live.push(nextBar(liveShape));
    }
    draw();
    if (visible && !reduced.matches) raf = requestAnimationFrame(frame);
  };

  function start() {
    draw();
    if (!raf && visible && !reduced.matches) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) start();
    else {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }).observe(cv);

  addEventListener("resize", () => draw());
  reduced.addEventListener("change", start);
}

/**
 * La luz que sigue al ratón dentro de las tarjetas (site.css, «La luz que
 * sigue al ratón»). Aquí solo se apunta dónde está el ratón dentro de la
 * tarjeta que tiene debajo; el dibujo y el fundido los hace el CSS.
 */
export function initSpotlight(): void {
  // Sin ratón (pantalla táctil) no hay nada que seguir: la luz sigue al scroll.
  if (!matchMedia("(hover: hover)").matches) {
    initScrollLight();
    return;
  }
  addEventListener(
    "pointermove",
    (e) => {
      // `closest` sube por los padres hasta dar con una tarjeta (o null).
      const card = (e.target as Element).closest<HTMLElement>(".tile, .noise-card, .ambient-card, .platform");
      if (!card) return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--spot-x", `${Math.round(e.clientX - box.left)}px`);
      card.style.setProperty("--spot-y", `${Math.round(e.clientY - box.top)}px`);
    },
    // `passive`: el navegador no tiene que esperar a esta función para mover la página.
    { passive: true },
  );
}

/** Las tarjetas que se encienden: con el ratón encima o, en el móvil, al pasar por el centro. */
const CARDS = ".tile, .noise-card, .ambient-card, .platform";

/**
 * La luz en las pantallas táctiles: sin ratón, se enciende la tarjeta que
 * pasa por el centro de la pantalla, al bajar o al deslizar una fila de
 * tarjetas. Es la misma luz que la del ratón (site.css), centrada en la
 * tarjeta; aquí solo se elige cuál y se le pone `data-lit`.
 */
function initScrollLight(): void {
  const cards = [...document.querySelectorAll<HTMLElement>(CARDS)];
  let lit: HTMLElement | null = null;
  let queued = false;

  const update = () => {
    queued = false;
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    let best: HTMLElement | null = null;
    let bestDistance = Infinity;
    for (const card of cards) {
      const r = card.getBoundingClientRect();
      // Fuera de la pantalla (también las de una fila que aún no se han deslizado).
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const distance = Math.hypot((r.left + r.right) / 2 - cx, (r.top + r.bottom) / 2 - cy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = card;
      }
    }
    // Solo si de verdad está cerca del centro (a menos de un tercio de pantalla).
    if (bestDistance > innerHeight / 3) best = null;
    if (best !== lit) {
      lit?.removeAttribute("data-lit");
      best?.setAttribute("data-lit", "");
      lit = best;
    }
  };

  // Como mucho una vez por fotograma, por mucho que se mueva.
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  };
  // `capture`: el scroll de las filas de tarjetas no sube hasta la ventana,
  // pero así también se oye.
  document.addEventListener("scroll", queue, { capture: true, passive: true });
  addEventListener("resize", queue);
  queue();
}
