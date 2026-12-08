// «Ambientes» (SPEC §10.2 y §3.5): una tarjeta por cada grabación del catálogo
// de la app, cada una con su lluvia dibujada, y debajo los que vendrán.
//
// La lista no se escribe aquí: sale de src-tauri/src/ambients.rs al compilar,
// con su nombre y su pista sacados de los textos de la propia app
// (src/i18n/*.json); vite.site.config.ts lo deja todo en __RUMOR_AMBIENTS__.
// Si se añade un ambiente a la app, aparece aquí solo (docs/SURFACES.md).

import type { Lang } from "./i18n";

/** El catálogo, puesto por Vite al compilar (como `extern` en C++: lo define otro). */
declare const __RUMOR_AMBIENTS__: {
  id: string;
  name: Record<Lang, string>;
  hint: Record<Lang, string>;
}[];

// ---------- La lluvia de cada tarjeta ----------

/** Cómo llueve en cada ambiente: gotas por cada 100 px de ancho, velocidad
 *  (px/s), largo de la gota (px), opacidad y cada cuántos segundos cae un
 *  relámpago (0 = nunca). Es un dibujo, no la grabación. */
interface Weather {
  density: number;
  speed: number;
  length: number;
  alpha: number;
  flash: number;
}

const WEATHER: Record<string, Weather> = {
  "rain-soft": { density: 8, speed: 170, length: 8, alpha: 0.5, flash: 0 },
  rain: { density: 18, speed: 260, length: 12, alpha: 0.6, flash: 0 },
  storm: { density: 20, speed: 320, length: 14, alpha: 0.65, flash: 6 },
  downpour: { density: 38, speed: 400, length: 16, alpha: 0.6, flash: 11 },
};
/** Para un ambiente nuevo que aún no tiene dibujo propio. */
const FALLBACK = WEATHER.rain;
/** Cuánto se tuerce la lluvia: px de lado por cada px que cae. */
const WIND = 0.18;

interface Drop {
  x: number;
  y: number;
  /** Cada gota, un poco más o menos rápida y larga que la media (0,7–1,3). */
  k: number;
}

/** Una tarjeta en marcha: su lienzo, su tiempo y sus gotas. */
interface Sky {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  weather: Weather;
  drops: Drop[];
  visible: boolean;
  /** Cuándo cae el próximo relámpago y cuándo cayó el último (ms). */
  nextFlash: number;
  lastFlash: number;
}

/** El brillo del relámpago `t` ms después de caer: dos destellos y se apaga. */
function flashLevel(t: number): number {
  if (t < 0 || t > 700) return 0;
  if (t < 70) return t / 70;
  if (t < 140) return 1 - ((t - 70) / 70) * 0.75;
  if (t < 210) return 0.25 + ((t - 140) / 70) * 0.75;
  return 1 - (t - 210) / 490;
}

export interface AmbientCards {
  /** Pone los nombres y textos de las tarjetas en el idioma de la página. */
  setLang(lang: Lang): void;
}

export function initAmbients(): AmbientCards | null {
  const list = document.querySelector<HTMLElement>("[data-ambients]");
  if (!list) return null;
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  // Las tarjetas se crean una vez; al cambiar de idioma solo cambian sus textos.
  const cards = __RUMOR_AMBIENTS__.map((a) => {
    const item = document.createElement("li");
    item.className = "ambient-card";
    item.dataset.ambient = a.id;
    const canvas = document.createElement("canvas");
    canvas.className = "ambient-card__rain";
    canvas.setAttribute("aria-hidden", "true");
    const name = document.createElement("h3");
    const hint = document.createElement("p");
    hint.className = "ambient-card__sub";
    item.append(canvas, name, hint);
    list.append(item);
    return { a, canvas, name, hint };
  });

  const skies: Sky[] = cards.flatMap(({ a, canvas }) => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];
    const weather = WEATHER[a.id] ?? FALLBACK;
    const now = performance.now();
    return [{ canvas, ctx, weather, drops: [], visible: false, nextFlash: now + weather.flash * 600, lastFlash: -1e9 }];
  });

  // ---------- Dibujo ----------

  /** Ajusta el lienzo a su tamaño en pantalla y reparte las gotas si hace falta. */
  function fit(sky: Sky): { w: number; h: number } {
    const dpr = window.devicePixelRatio || 1;
    const w = sky.canvas.clientWidth;
    const h = sky.canvas.clientHeight;
    if (sky.canvas.width !== Math.round(w * dpr) || sky.canvas.height !== Math.round(h * dpr)) {
      sky.canvas.width = Math.round(w * dpr);
      sky.canvas.height = Math.round(h * dpr);
    }
    sky.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const want = Math.round((w / 100) * sky.weather.density);
    while (sky.drops.length < want) sky.drops.push({ x: Math.random() * w, y: Math.random() * h, k: 0.7 + Math.random() * 0.6 });
    sky.drops.length = want;
    return { w, h };
  }

  function draw(sky: Sky, now: number) {
    const { w, h } = fit(sky);
    const c = sky.ctx;
    const style = getComputedStyle(root);
    const ink = style.getPropertyValue("--accent-ambient").trim();
    const light = style.getPropertyValue("--site-light").trim();
    c.clearRect(0, 0, w, h);

    // El relámpago: un destello claro sobre todo el lienzo.
    const flash = flashLevel(now - sky.lastFlash);
    if (flash > 0) {
      c.globalAlpha = flash * 0.35;
      c.fillStyle = light;
      c.fillRect(0, 0, w, h);
    }

    c.strokeStyle = ink;
    c.lineWidth = 1;
    c.lineCap = "round";
    c.globalAlpha = sky.weather.alpha;
    c.beginPath();
    for (const d of sky.drops) {
      const len = sky.weather.length * d.k;
      c.moveTo(d.x, d.y);
      c.lineTo(d.x - len * WIND, d.y + len);
    }
    c.stroke();
    c.globalAlpha = 1;
  }

  /** Mueve las gotas `dt` ms; las que salen por abajo vuelven a entrar por arriba. */
  function step(sky: Sky, dt: number) {
    const w = sky.canvas.clientWidth;
    const h = sky.canvas.clientHeight;
    for (const d of sky.drops) {
      const dy = (sky.weather.speed * d.k * dt) / 1000;
      d.y += dy;
      d.x -= dy * WIND;
      if (d.y > h) {
        d.y -= h + sky.weather.length;
        d.x = Math.random() * (w + h * WIND);
      }
      if (d.x < 0) d.x += w;
    }
  }

  // ---------- Animación ----------

  let raf = 0;
  let last = 0;

  const frame = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    for (const sky of skies) {
      if (!sky.visible) continue;
      step(sky, dt);
      // Los relámpagos, a ratos y nunca dos seguidos iguales.
      if (sky.weather.flash && now >= sky.nextFlash) {
        sky.lastFlash = now;
        sky.nextFlash = now + sky.weather.flash * 1000 * (0.5 + Math.random());
      }
      draw(sky, now);
    }
    if (skies.some((s) => s.visible) && !reduced.matches) raf = requestAnimationFrame(frame);
  };

  function start() {
    // Con «reducir movimiento», la lluvia se dibuja quieta y sin relámpagos.
    for (const sky of skies) if (sky.visible) draw(sky, performance.now());
    if (!raf && !reduced.matches && skies.some((s) => s.visible)) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  // Solo llueve en las tarjetas que se ven.
  const watcher = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const sky = skies.find((s) => s.canvas === e.target);
      if (sky) sky.visible = e.isIntersecting;
    }
    start();
  });
  skies.forEach((s) => watcher.observe(s.canvas));
  addEventListener("resize", start);
  reduced.addEventListener("change", start);

  return {
    setLang(lang) {
      for (const { a, name, hint } of cards) {
        name.textContent = a.name[lang];
        hint.textContent = a.hint[lang];
      }
    },
  };
}
