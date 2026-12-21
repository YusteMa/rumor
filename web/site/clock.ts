// La hora de la barra de tareas dibujada (parts/tray.html): la de quien mira.

/**
 * Enseña la hora y la fecha en el idioma de la página, como la barra de
 * verdad. Se vuelve a llamar sola justo al cambiar el minuto.
 */
export function showClock(lang: string): void {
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
  window.setTimeout(() => showClock(lang), 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()));
}
