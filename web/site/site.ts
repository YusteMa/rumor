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
import { initPlayer, type Theme } from "./player";
import { initHero } from "./hero";
import { initColors } from "./colors";
import { initDock } from "./dock";
import { initFeatures, initSpotlight } from "./features";
import { initAmbients } from "./ambients";
import { initReveal } from "./reveal";
import { initStory } from "./story";
import { initGuide } from "./guide";
import { initKeys } from "./keys";
import { initTab } from "./tab";

/**
 * La última versión de Windows, leída al compilar (vite.site.config.ts).
 * `declare const` es como un `extern` en C++: la variable existe, pero la
 * define otro (aquí, Vite, que pone el valor al compilar).
 */
declare const __RUMOR_RELEASE__: { version: string; url: string } | null;

const RELEASES_URL = "https://github.com/YusteMa/rumor/releases";
const LANG_KEY = "rumor-site-lang";
/** La misma clave que lee public/theme.js antes de pintar. */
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
  showTheme();
  player?.setLang(lang);
  ambients?.setLang(lang);
  colors?.render();
  dock?.render();
  story?.render();
  guide?.render();
  tab?.render();
  showClock();
  showDevice();
  showActions();
  showRelease();
}

document.querySelector("[data-lang-toggle]")?.addEventListener("click", () => {
  lang = lang === "es" ? "en" : "es";
  save(LANG_KEY, lang);
  applyLang();
});

// ---------- Tema ----------

// public/theme.js ya lo puso antes de pintar: el elegido con el botón o, si
// no se eligió ninguno, el del sistema.
let theme: Theme = root.dataset.theme === "light" ? "light" : "dark";
const systemLight = matchMedia("(prefers-color-scheme: light)");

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
  player?.setTheme(next);
}

document.querySelector("[data-theme-toggle]")?.addEventListener("click", () => {
  applyTheme(theme === "dark" ? "light" : "dark");
  save(THEME_KEY, theme);
});

// Si nunca se ha pulsado el botón, la web sigue al sistema también en vivo.
systemLight.addEventListener("change", () => {
  if (!load(THEME_KEY)) applyTheme(systemLight.matches ? "light" : "dark");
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
/** En el móvil aún no hay app que instalar: se escucha aquí y se manda al PC. */
const mobile = platform === "ios" || platform === "android";

/**
 * «¿Dónde lo quieres?»: una tarjeta sale abierta, la primera, en grande y con
 * sus pasos (`platform--open`); las demás quedan en pequeño debajo. La del
 * visitante lleva la marca «Tu dispositivo».
 *
 * La abierta es la del visitante, salvo en el móvil: ahí la app aún no existe
 * y empezar por «Próximamente» sería decirle que no es para él. Se abre la de
 * Windows, con el botón de mandárselo al PC, y la suya va justo debajo.
 */
function showDevice() {
  const open = mobile ? "windows" : platform;
  const cards = [...document.querySelectorAll<HTMLElement>("[data-platform]")];
  for (const card of cards) {
    card.classList.toggle("platform--open", card.dataset.platform === open);
    card.querySelector<HTMLElement>(".badge--yours")?.toggleAttribute("hidden", card.dataset.platform !== platform);
  }
  const find = (p: string) => cards.find((card) => card.dataset.platform === p);
  const list = cards[0]?.parentElement;
  // `prepend` mueve el elemento (no lo copia): pasa a ser el primero de la
  // lista. Primero la del visitante y, delante de ella, la abierta.
  const mine = find(platform);
  const opened = find(open);
  if (mine) list?.prepend(mine);
  if (opened) list?.prepend(opened);
}

// ---------- Los botones de la portada ----------

const listen = document.querySelector<HTMLButtonElement>("[data-listen]");
const listenLabel = listen?.querySelector<HTMLElement>("[data-listen-label]");

/**
 * Qué botones se ven, según el equipo:
 *   - Windows: «Descargar para Windows» y, al lado, «Escúchalo ya».
 *   - Móvil: «Escúchalo ya» (el principal) y «Envíalo a tu PC».
 *   - Mac y Linux: solo «Escúchalo ya».
 * En el móvil, la tarjeta de Windows también cambia la descarga del .exe
 * (que no sirve en un teléfono) por «Envíatelo a tu PC».
 */
function showActions() {
  const windows = platform === "windows";
  document.querySelector("[data-windows-cta]")?.toggleAttribute("hidden", !windows);
  document.querySelector("[data-windows-download]")?.toggleAttribute("hidden", mobile);
  document.querySelectorAll<HTMLElement>("[data-share]").forEach((b) => (b.hidden = !mobile));
  if (listen) {
    listen.hidden = false;
    // El botón claro es el principal: en Windows lo es la descarga.
    listen.classList.toggle("button--light", !windows);
  }
  showListen();
}

/** «Escúchalo ya» se convierte en «Pausar» mientras suena. */
function showListen() {
  const playing = player?.state().playing ?? false;
  listen?.toggleAttribute("data-on", playing);
  if (listenLabel) listenLabel.textContent = t(playing ? "listenPause" : "listen");
}

listen?.addEventListener("click", () => player?.toggle());

/**
 * Mandarse el enlace al PC: el menú de compartir del móvil (WhatsApp, correo,
 * lo que tenga), sin pedir ningún dato. Donde no existe, se copia el enlace.
 */
async function share(button: HTMLButtonElement) {
  const url = `${location.origin}/`;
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

document
  .querySelectorAll<HTMLButtonElement>("[data-share]")
  .forEach((button) => button.addEventListener("click", () => void share(button)));

// ---------- Descarga de Windows ----------

/** El instalador de la última versión o, si no se supo al compilar, la página de versiones. */
const windowsUrl = () => __RUMOR_RELEASE__?.url ?? RELEASES_URL;

function showRelease() {
  const link = document.querySelector<HTMLAnchorElement>("[data-windows-download]");
  if (link) link.href = windowsUrl();
  const meta = document.querySelector<HTMLElement>("[data-windows-meta]");
  if (meta && __RUMOR_RELEASE__) meta.textContent = t("windowsMeta").replace("{version}", __RUMOR_RELEASE__.version);
  // La versión, también en el pie (si al compilar no se supo, no se enseña).
  const footer = document.querySelector<HTMLElement>("[data-footer-version]");
  if (footer && __RUMOR_RELEASE__) {
    footer.textContent = t("footerVersion").replace("{version}", __RUMOR_RELEASE__.version);
    footer.hidden = false;
  }
}

// ---------- Enlaces a una pregunta ----------

/**
 * Un enlace a una pregunta (#faq-privacidad, en el pie) la abre, además de
 * bajar hasta ella: si no, se llegaría a una pregunta cerrada.
 */
function openLinkedQuestion() {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (target instanceof HTMLDetailsElement) target.open = true;
}
addEventListener("hashchange", openLinkedQuestion);
openLinkedQuestion();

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

const player = initPlayer();
if (player) {
  initHero(player);
  player.onState(showListen);
}
const colors = player ? initColors(player) : null;
const dock = player ? initDock(player, t) : null;
// La historia escribe las cifras en el formato del idioma (48 000 o 48,000).
const story = player ? initStory(player, t, () => lang) : null;
// Al cambiar de respuesta, su botón de escuchar cambia de color: colors.ts lo pone al día.
const guide = initGuide(t, () => colors?.render());
const tab = player ? initTab(player, t) : null;
if (player) initKeys(player);
const ambients = initAmbients();
initFeatures();
initSpotlight();

applyLang();
// Al final, cuando ya están todas las tarjetas (también las de los ambientes).
initReveal();
