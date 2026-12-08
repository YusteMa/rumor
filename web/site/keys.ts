// Atajos de teclado de la web (SPEC §10.2): espacio para escuchar o pausar,
// y 1, 2 y 3 para el rosa, el marrón y el blanco (en el orden de las
// tarjetas). Como en las tarjetas, la tecla del color que ya suena lo para.
//
// Solo cuando nadie más quiere la tecla: si se está escribiendo o hay un
// botón o un enlace enfocado (ahí el espacio ya hace algo), no se toca.

import type { Color, Player } from "./player";

const COLOR_KEYS: Record<string, Color> = { "1": "pink", "2": "brown", "3": "white" };
/** Donde el teclado ya tiene trabajo: escribir, pulsar o desplegar. */
const BUSY = "input, textarea, select, button, a, summary, [contenteditable], iframe";

export function initKeys(player: Player): void {
  addEventListener("keydown", (e) => {
    // Con Ctrl, Alt o Cmd es un atajo de otro (del navegador o del sistema).
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest(BUSY)) return;
    if (e.key === " ") {
      // Sin esto, el espacio también bajaría la página.
      e.preventDefault();
      player.toggle();
      return;
    }
    const color = COLOR_KEYS[e.key];
    if (color) player.playColor(color);
  });
}
