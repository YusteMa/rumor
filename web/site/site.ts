// La portada de la web de Rumor (SPEC §10.2): el panel, los botones, y las
// tarjetas de «¿Dónde lo quieres?».
// Lo común a todas las páginas (idioma, tema, compartir) está en page.ts.
// Sin frameworks (regla 7): solo el DOM.

import { lang, mobile, onTheme, platform, t } from "./page";
import { initPlayer } from "./player";
import { initHero } from "./hero";
import { showClock } from "./clock";
import { initColors } from "./colors";
import { initDock } from "./dock";
import { initFeatures, initSpotlight } from "./features";
import { initAmbients } from "./ambients";
import { initReveal } from "./reveal";
import { initStory } from "./story";
import { initGuide } from "./guide";
import { initKeys } from "./keys";
import { initNav } from "./nav";
import { initTab } from "./tab";

// ---------- «¿Dónde lo quieres?» ----------

/**
 * Una tarjeta sale abierta, la primera, en grande y con sus pasos
 * (`platform--open`); las demás quedan en pequeño debajo. La del visitante
 * lleva la marca «Tu dispositivo».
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

const listens = document.querySelectorAll<HTMLButtonElement>("[data-listen]");

/**
 * Qué botones se ven, según el equipo:
 *   - Windows: «Descargar para Windows» y, al lado, «Escúchalo ya».
 *   - Móvil: «Escúchalo ya» (el principal) y «Envíalo a tu PC» (page.ts).
 *   - Mac y Linux: solo «Escúchalo ya».
 */
function showActions() {
  const windows = platform === "windows";
  document.querySelectorAll("[data-windows-cta]").forEach((a) => a.toggleAttribute("hidden", !windows));
  listens.forEach((listen) => {
    listen.hidden = false;
    // El botón claro es el principal: en Windows lo es la descarga.
    listen.classList.toggle("button--light", !windows);
  });
  showListen();
}

/** «Escúchalo ya» se convierte en «Pausar» mientras suena. */
function showListen() {
  const playing = player?.state().playing ?? false;
  listens.forEach((listen) => {
    listen.toggleAttribute("data-on", playing);
    const label = listen.querySelector<HTMLElement>("[data-i18n]");
    if (label) label.textContent = t(playing ? "listenPause" : "listen");
  });
}

listens.forEach((listen) => listen.addEventListener("click", () => player?.toggle()));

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

// ---------- En marcha ----------

const player = initPlayer();
if (player) {
  initHero(player);
  player.onState(showListen);
  // El panel arranca en el idioma de la página y cambia de tema con ella.
  player.setLang(lang);
  onTheme(player.setTheme);
  const colors = initColors(player);
  initDock(player, t)?.render();
  // La historia escribe las cifras en el formato del idioma (48 000 o 48,000).
  initStory(player, t, () => lang)?.render();
  // Al cambiar de respuesta, su botón de escuchar cambia de color: colors.ts lo pone al día.
  initGuide(t, () => colors.render())?.render();
  colors.render();
  initTab(player, t).render();
  initKeys(player);
}
initAmbients()?.setLang(lang);
initNav();
initFeatures();
initSpotlight();
showClock(lang);
showDevice();
showActions();
// Al final, cuando ya están todas las tarjetas (también las de los ambientes).
initReveal();
