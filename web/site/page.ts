// Lo que comparten todas las páginas de la web (SPEC §10.2): el idioma, el
// tema, el dispositivo del visitante y el botón de mandarse el enlace.
//
// Al importarlo se pone en marcha solo (los botones ya funcionan). Los estilos
// también entran por aquí, para que ninguna página se los olvide.

import "../../src/styles/tokens.css";
// La letra de la web (Instrument Sans), servida por la propia web: Vite copia
// su archivo a /assets, sin pedir nada a otros sitios (regla 8).
import "@fontsource-variable/instrument-sans/wght.css";
import "./site.css";
import { en, es, type Key, type Lang } from "./i18n";
import type { Theme } from "./player";

/** Las mismas claves que leen public/lang.js y public/theme.js antes de pintar. */
const LANG_KEY = "rumor-site-lang";
const THEME_KEY = "rumor-site-theme";
const root = document.documentElement;

/** localStorage puede no estar (modo privado estricto): entonces no se guarda nada. */
function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Se queda solo para esta visita.
  }
}

// Desde ahora, los enlaces a una sección bajan con suavidad (site.css). El
// medio segundo de margen es para el salto que hace el navegador al llegar.
const loaded = () => window.setTimeout(() => root.toggleAttribute("data-loaded", true), 500);
if (document.readyState === "complete") loaded();
else addEventListener("load", loaded, { once: true });

// ---------- Idioma ----------

/** El idioma de esta página: cada una ya viene escrita en el suyo (web/site-pages.ts). */
export const lang: Lang = root.lang === "en" ? "en" : "es";
export const t = (key: Key): string => (lang === "es" ? es : en)[key];

/**
 * El botón de idioma es un enlace a la misma página en el otro. Al pulsarlo se
 * recuerda la elección, y se llega a la misma sección que se estaba leyendo:
 * la que cruza la mitad de la pantalla.
 */
const toggle = document.querySelector<HTMLAnchorElement>("[data-lang-toggle]");
toggle?.addEventListener("click", () => {
  save(LANG_KEY, toggle.hreflang);
  const middle = innerHeight / 2;
  const section = [...document.querySelectorAll<HTMLElement>("main > section[id]")].find((el) => {
    const box = el.getBoundingClientRect();
    return box.top <= middle && box.bottom > middle;
  });
  // La portada es el principio de la página: no necesita ancla.
  toggle.hash = section && section.id !== "top" ? section.id : "";
});

// ---------- Tema ----------

// public/theme.js ya lo puso antes de pintar: el elegido con el botón o, si
// no se eligió ninguno, el del sistema.
let theme: Theme = root.dataset.theme === "light" ? "light" : "dark";
const systemLight = matchMedia("(prefers-color-scheme: light)");
const themeListeners: ((theme: Theme) => void)[] = [];

/** Avisa cuando cambia el tema (el panel de la portada cambia con él). */
export function onTheme(cb: (theme: Theme) => void): void {
  themeListeners.push(cb);
}

/** El botón dice a qué tema lleva, y la barra del navegador del móvil toma el color de la página. */
function showTheme() {
  document
    .querySelector("[data-theme-toggle]")
    ?.setAttribute("aria-label", t(theme === "dark" ? "themeToLight" : "themeToDark"));
  const ink = getComputedStyle(root).getPropertyValue("--site-ink").trim();
  if (ink) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ink);
}

/**
 * Cambia de tema. Todos los colores cambian a la vez (`theme-switch` apaga
 * las transiciones un fotograma) y el navegador funde la página vieja con la
 * nueva, donde sabe hacerlo (View Transitions). El panel cambia con ella.
 */
function applyTheme(next: Theme) {
  if (next === theme) return;
  theme = next;
  const swap = () => {
    root.classList.add("theme-switch");
    root.dataset.theme = next;
    showTheme();
    void root.offsetWidth; // aplica los colores nuevos ya, sin transiciones
    requestAnimationFrame(() => root.classList.remove("theme-switch"));
  };
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (document.startViewTransition && !calm) document.startViewTransition(swap);
  else swap();
  themeListeners.forEach((cb) => cb(next));
}

document.querySelector("[data-theme-toggle]")?.addEventListener("click", () => {
  applyTheme(theme === "dark" ? "light" : "dark");
  save(THEME_KEY, theme);
});

// Si nunca se ha pulsado el botón, la web sigue al sistema también en vivo.
systemLight.addEventListener("change", () => {
  if (!load(THEME_KEY)) applyTheme(systemLight.matches ? "light" : "dark");
});

showTheme();

// ---------- Dispositivo del visitante ----------

export type Platform = "windows" | "ios" | "android" | "desktop";

/**
 * Adivina el sistema por el «user agent», el texto con el que se presenta
 * el navegador. El iPad moderno dice ser un Mac, así que se le reconoce por
 * la pantalla táctil (`maxTouchPoints`).
 */
function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Windows/.test(ua)) return "windows";
  return "desktop";
}

export const platform = detectPlatform();
/** En el móvil aún no hay app que instalar: se escucha aquí y se manda al PC. */
export const mobile = platform === "ios" || platform === "android";

// ---------- Mandarse el enlace al PC ----------

// En un teléfono, el instalador de Windows no sirve: en su sitio va el botón
// de mandarse la página al PC.
document.querySelectorAll("[data-windows-download]").forEach((a) => a.toggleAttribute("hidden", mobile));

/**
 * El menú de compartir del móvil (WhatsApp, correo, lo que tenga), sin pedir
 * ningún dato. Donde no existe, se copia el enlace.
 */
async function share(button: HTMLButtonElement) {
  const url = location.origin + location.pathname;
  if (navigator.share) {
    // Cerrar el menú sin elegir nada cuenta como error: no pasa nada.
    await navigator.share({ title: "Rumor", text: t("shareText"), url }).catch(() => undefined);
    return;
  }
  const label = button.querySelector<HTMLElement>("[data-i18n]");
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    return;
  }
  if (!label) return;
  label.textContent = t("copied");
  window.setTimeout(() => (label.textContent = t(label.dataset.i18n as Key)), 2000);
}

document.querySelectorAll<HTMLButtonElement>("[data-share]").forEach((button) => {
  button.hidden = !mobile;
  button.addEventListener("click", () => void share(button));
});
