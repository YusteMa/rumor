// La página de descarga (SPEC §10.2). Casi todo viene ya escrito en el HTML
// (web/site-pages.ts): aquí solo se ponen la luz, la hora de la barra de tareas
// dibujada y la entrada de las tarjetas al bajar.

import { lang } from "./page";
import { showClock } from "./clock";
import { initSpotlight } from "./features";
import { initHero } from "./hero";
import { initNav } from "./nav";
import { initReveal } from "./reveal";

initHero();
initNav();
initSpotlight();
showClock(lang);
initReveal();
