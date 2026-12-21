// La página de la que sale la imagen para compartir (og.html): la portada con
// su luz quieta, en el idioma de `?lang=`. Solo existe en desarrollo.

import "../../src/styles/tokens.css";
import "@fontsource-variable/instrument-sans/wght.css";
import "./site.css";
import { en, es } from "./i18n";
import { createLight, MAX_CHANNELS } from "./light";

const texts = new URLSearchParams(location.search).get("lang") === "en" ? en : es;
const put = (selector: string, text: string) => {
  const el = document.querySelector(selector);
  if (el) el.textContent = text;
};
put("[data-title]", texts.heroTitle);
put("[data-lead]", texts.heroLead);

const canvas = document.querySelector<HTMLCanvasElement>("[data-light]");
const light = canvas && createLight(canvas);
canvas?.toggleAttribute("data-ready", Boolean(light));

// Los canales a distinta altura, como las olas de hero.ts pero congeladas.
const bars = Float32Array.from(
  { length: MAX_CHANNELS },
  (_, i) => 0.12 * Math.sin(i * 0.52) + 0.07 * Math.sin(i * 0.21 + 1.3) + 0.11 * Math.sin(i * 1.63 + 4.1),
);

// La letra tiene que estar cargada antes de la foto: el script espera a `data-ready`.
await document.fonts.load("600 92px 'Instrument Sans Variable'");
await document.fonts.ready;

// Se repinta en cada fotograma: WebGL borra el lienzo después de enseñarlo, y
// la foto podría caer justo entre medias.
const paint = () => {
  light?.draw({
    levels: [0.7, 0.7, 0.7],
    bars,
    grain: 0,
    intro: 1,
    pointer: { x: 0, strength: 0 },
    lift: 0,
    origin: 0,
  });
  document.documentElement.toggleAttribute("data-ready", Boolean(light));
  requestAnimationFrame(paint);
};
paint();
