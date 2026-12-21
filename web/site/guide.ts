// ¿Cuál elijo? (SPEC §10.2): una guía rápida debajo de los tres colores. Se
// elige para qué se quiere (estudiar, dormir…) y dice qué color probar y por
// qué, con un botón para escucharlo y una escena animada (parts/scenes.html). El botón lleva `data-play-color`, así que
// lo maneja colors.ts igual que las tarjetas.

import type { Color } from "./player";

/** El color que se propone para cada uso. Los textos están en el HTML. */
const USES: Record<string, Color> = {
  study: "pink",
  sleep: "brown",
  voices: "brown",
  loud: "white",
  relax: "pink",
};

/**
 * `changed` avisa cuando cambia el color de la respuesta, para que colors.ts
 * ponga al día su botón (sonando o no).
 */
export function initGuide(changed: () => void): void {
  const box = document.querySelector<HTMLElement>("[data-guide]");
  const answer = box?.querySelector<HTMLElement>("[data-guide-answer]");
  const play = box?.querySelector<HTMLButtonElement>("[data-guide-play]");
  if (!box || !answer || !play) return;
  const chips = [...box.querySelectorAll<HTMLButtonElement>("[data-guide-use]")];
  const names = [...box.querySelectorAll<HTMLElement>("[data-guide-name]")];
  const whys = [...box.querySelectorAll<HTMLElement>("[data-guide-why]")];
  const scenes = [...box.querySelectorAll<SVGElement>("[data-guide-scene]")];

  function show(use: string) {
    const color = USES[use] ?? USES.study;
    chips.forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.guideUse === use)));
    // No se escribe ningún texto: están todos en su sitio y se enseña uno.
    names.forEach((n) => n.classList.toggle("is-on", n.dataset.guideName === color));
    whys.forEach((w) => w.classList.toggle("is-on", w.dataset.guideWhy === use));
    scenes.forEach((s) => s.classList.toggle("is-on", s.dataset.guideScene === use));
    // El color de la respuesta (su punto, su luz, su escena) sale de `data-color`.
    if (answer) answer.dataset.color = color;
    if (play) play.dataset.playColor = color;
    changed();
  }

  chips.forEach((chip) =>
    chip.addEventListener("click", () => {
      // Desde el primer clic, el texto que aparece entra con un gesto corto (CSS).
      answer.classList.add("is-new");
      show(chip.dataset.guideUse ?? "study");
    }),
  );

  // Las escenas solo se mueven mientras se ven en pantalla.
  new IntersectionObserver((entries) => {
    answer.classList.toggle("is-live", entries[entries.length - 1].isIntersecting);
  }).observe(answer);
}
