// ¿Cuál elijo? (SPEC §10.2): una guía rápida debajo de los tres colores. Se
// elige para qué se quiere (estudiar, dormir…) y dice qué color probar y por
// qué, con un botón para escucharlo. El botón lleva `data-play-color`, así que
// lo maneja colors.ts igual que las tarjetas.

import type { Key } from "./i18n";
import type { Color } from "./player";

/** Cada uso, con su color y su porqué. */
const USES: Record<string, { color: Color; why: Key }> = {
  study: { color: "pink", why: "whyStudy" },
  sleep: { color: "brown", why: "whySleep" },
  voices: { color: "brown", why: "whyVoices" },
  loud: { color: "white", why: "whyLoud" },
  relax: { color: "pink", why: "whyRelax" },
};
/** El nombre de cada color, como en el reproductor de abajo («Ruido rosa»). */
const NAME: Record<Color, Key> = { pink: "noisePink", brown: "noiseBrown", white: "noiseWhite" };

export interface Guide {
  /** Vuelve a escribir sus textos (al cambiar de idioma). */
  render(): void;
}

/**
 * `changed` avisa cuando cambia el color del botón de escuchar, para que
 * colors.ts le ponga su estado (sonando o no).
 */
export function initGuide(t: (key: Key) => string, changed: () => void): Guide | null {
  const box = document.querySelector<HTMLElement>("[data-guide]");
  const answer = box?.querySelector<HTMLElement>("[data-guide-answer]");
  const name = box?.querySelector<HTMLElement>("[data-guide-name]");
  const why = box?.querySelector<HTMLElement>("[data-guide-why]");
  const play = box?.querySelector<HTMLButtonElement>("[data-guide-play]");
  if (!box || !answer || !name || !why || !play) return null;
  const chips = [...box.querySelectorAll<HTMLButtonElement>("[data-guide-use]")];
  let use = "study";

  function render() {
    const pick = USES[use] ?? USES.study;
    chips.forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.guideUse === use)));
    // El color de la respuesta (su punto, su luz) sale de `data-color` en el CSS.
    if (answer) answer.dataset.color = pick.color;
    if (name) name.textContent = t(NAME[pick.color]);
    if (why) why.textContent = t(pick.why);
    if (play) play.dataset.playColor = pick.color;
    changed();
  }

  chips.forEach((chip) =>
    chip.addEventListener("click", () => {
      if (chip.dataset.guideUse === use) return;
      use = chip.dataset.guideUse ?? "study";
      render();
      // La respuesta nueva entra con un gesto corto: se quita la clase, se
      // fuerza al navegador a enterarse (leyendo una medida) y se vuelve a poner.
      answer?.classList.remove("is-new");
      void answer?.offsetWidth;
      answer?.classList.add("is-new");
    }),
  );

  render();
  return { render };
}
