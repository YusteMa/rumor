// Aparecer al bajar (SPEC §10.2): los títulos y las tarjetas suben un poco y
// se encienden justo antes de llegar a la pantalla. Las que llegan a la vez,
// una detrás de otra.
//
// Solo se esconden si hay JavaScript (el atributo `data-reveal` lo pone este
// archivo): sin él, todo se ve desde el principio. Con «reducir movimiento»,
// no se hace nada.

/** Lo que entra al bajar. La portada y el monitor tienen su propia entrada. */
const SELECTOR =
  ".heading, .noise-card, .ambient-card, .tile, .platform, .step, .trust, .ambient-soon, .tray-note, .guide, .story__stage, .compare, .faq__item";

export function initReveal(): void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const root = document.documentElement;
  const style = getComputedStyle(root);
  // Lo que dura la entrada y lo que se espera entre una y la siguiente (tokens.css).
  const duration = parseFloat(style.getPropertyValue("--site-appear")) || 600;
  const stagger = parseFloat(style.getPropertyValue("--site-appear-stagger")) || 50;

  const io = new IntersectionObserver(
    (entries) => {
      let order = 0;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        io.unobserve(el);
        // Las que entran en el mismo momento, escalonadas: 0, 1, 2…
        el.style.setProperty("--reveal-order", String(order));
        el.classList.add("is-in");
        // Al acabar se quitan las clases: así cada tarjeta recupera sus propias
        // transiciones (la luz, el borde) sin arrastrar las de la entrada.
        window.setTimeout(() => el.classList.remove("reveal", "is-in"), duration + order * stagger + 50);
        // Como mucho tres turnos: la última de una fila larga no se hace esperar.
        order = Math.min(order + 1, 3);
      }
    },
    // Empieza cuando aún le falta un poco para asomar por abajo.
    { rootMargin: "0px 0px 12% 0px" },
  );

  document.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
    el.classList.add("reveal");
    io.observe(el);
  });
  root.toggleAttribute("data-reveal", true);
}
