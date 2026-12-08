// La web de Rumor (SPEC §10.2): idioma, dispositivo del visitante, la
// descarga de Windows y la portada con el panel. Sin frameworks (regla 7):
// solo el DOM.

import "../../src/styles/tokens.css";
// La letra de los títulos (Bricolage Grotesque), servida por la propia web:
// Vite copia su archivo a /assets, sin pedir nada a otros sitios (regla 8).
// «opsz» es la versión que cambia el dibujo según el tamaño: más apretada y
// con más carácter en los titulares, más abierta en los títulos pequeños.
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "./site.css";
import { en, es, type Key, type Lang } from "./i18n";
import { initHero } from "./hero";
import { initFeatures, initSpotlight } from "./features";
import { initAmbients } from "./ambients";

/**
 * La última versión de Windows, leída al compilar (vite.site.config.ts).
 * `declare const` es como un `extern` en C++: la variable existe, pero la
 * define otro (aquí, Vite, que pone el valor al compilar).
 */
declare const __RUMOR_RELEASE__: { version: string; url: string } | null;

const RELEASES_URL = "https://github.com/YusteMa/rumor/releases";
const LANG_KEY = "rumor-site-lang";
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

// ---------- Idioma ----------

/** El idioma: el que se eligió antes, si no `?lang=`, si no el del navegador. */
function pickLang(): Lang {
  const asked = new URLSearchParams(location.search).get("lang");
  if (asked === "es" || asked === "en") return asked;
  const saved = load(LANG_KEY);
  if (saved === "es" || saved === "en") return saved;
  return navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
}

let lang: Lang = pickLang();
const t = (key: Key) => (lang === "es" ? es : en)[key];

/** Pone todos los textos de la página en el idioma actual. */
function applyLang() {
  root.lang = lang;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n as Key);
  });
  document.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria as Key));
  });
  document.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    el.setAttribute("title", t(el.dataset.i18nTitle as Key));
  });
  const toggle = document.querySelector<HTMLButtonElement>("[data-lang-toggle]");
  if (toggle) {
    toggle.textContent = lang === "es" ? "EN" : "ES";
    toggle.setAttribute("aria-label", t("langToggle"));
  }
  hero?.setLang(lang);
  ambients?.setLang(lang);
  showClock();
  showDevice();
  showRelease();
}

document.querySelector("[data-lang-toggle]")?.addEventListener("click", () => {
  lang = lang === "es" ? "en" : "es";
  save(LANG_KEY, lang);
  applyLang();
});

// ---------- Dispositivo del visitante ----------

type Platform = "windows" | "ios" | "android" | "desktop";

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

const platform = detectPlatform();

/**
 * Marca la tarjeta del dispositivo del visitante y la pone la primera: el CSS
 * la saca en grande, con sus pasos, y deja las demás en pequeño debajo.
 */
function showDevice() {
  document.querySelectorAll<HTMLElement>("[data-platform]").forEach((card) => {
    const mine = card.dataset.platform === platform;
    card.classList.toggle("platform--yours", mine);
    card.querySelector<HTMLElement>(".badge--yours")?.toggleAttribute("hidden", !mine);
    // `prepend` mueve el elemento (no lo copia): pasa a ser el primero de la lista.
    if (mine) card.parentElement?.prepend(card);
  });
}

// ---------- Descarga de Windows ----------

/** El instalador de la última versión o, si no se supo al compilar, la página de versiones. */
const windowsUrl = () => __RUMOR_RELEASE__?.url ?? RELEASES_URL;

function showRelease() {
  const link = document.querySelector<HTMLAnchorElement>("[data-windows-download]");
  if (link) link.href = windowsUrl();
  const meta = document.querySelector<HTMLElement>("[data-windows-meta]");
  if (meta && __RUMOR_RELEASE__) meta.textContent = t("windowsMeta").replace("{version}", __RUMOR_RELEASE__.version);
}

// ---------- La hora de la barra de tareas ----------

let clockTimer = 0;

/**
 * La barra de tareas dibujada enseña la hora y la fecha de quien mira, en el
 * idioma de la página, como la de verdad. Se vuelve a llamar sola justo al
 * cambiar el minuto.
 */
function showClock() {
  const time = document.querySelector<HTMLElement>("[data-clock-time]");
  const date = document.querySelector<HTMLElement>("[data-clock-date]");
  if (!time || !date) return;
  // El formato del navegador si es del mismo idioma (en-GB pone el día
  // primero, en-US el mes); si no, el genérico del idioma de la página.
  const locale = navigator.language.toLowerCase().startsWith(lang) ? navigator.language : lang;
  const now = new Date();
  time.textContent = now.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  // Con dos cifras (08/12/2026), como la barra de Windows.
  date.textContent = now.toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
  clearTimeout(clockTimer);
  clockTimer = window.setTimeout(showClock, 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()));
}

// ---------- Portada y panel ----------

const hero = initHero();
const ambients = initAmbients();
initFeatures();
initSpotlight();

applyLang();
