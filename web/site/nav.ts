// La barra de arriba (SPEC §10.2).
//
// Dos cosas: arriba del todo se funde con la portada y, al bajar, se vuelve
// una cápsula de cristal; y un tubo de luz se desliza hasta el enlace de la
// sección que se está leyendo. Aquí solo se miden y se ponen atributos: los
// colores y las transiciones están en site.css.

/** A partir de cuántos píxeles de scroll la barra se vuelve de cristal. */
const GLASS_AFTER = 24;

export function initNav(): void {
  const nav = document.querySelector<HTMLElement>(".nav");
  if (!nav) return;

  // ---------- El cristal ----------

  const showGlass = () => nav.toggleAttribute("data-glass", scrollY > GLASS_AFTER);
  // `passive`: promete no frenar el scroll, así el navegador no tiene que esperar.
  addEventListener("scroll", showGlass, { passive: true });
  showGlass();

  // ---------- El tubo de la sección ----------

  // Fuera de la portada, la barra no lleva enlaces: solo hace falta el cristal.
  const list = nav.querySelector<HTMLElement>(".nav__links");
  if (!list) return;

  // De cada sección a su enlace (como un std::map<string, HTMLElement*>).
  const links = new Map<string, HTMLAnchorElement>();
  list.querySelectorAll<HTMLAnchorElement>("a").forEach((a) => links.set(a.hash.slice(1), a));
  let active: HTMLAnchorElement | null = null;

  /** Lleva el tubo debajo del enlace activo. Si no hay, se apaga donde está. */
  function placeTube() {
    list?.toggleAttribute("data-lit", active !== null);
    // Con la barra estrecha los enlaces están ocultos y miden 0: nada que colocar.
    if (!active || !active.offsetWidth) return;
    list?.style.setProperty("--tube-x", `${active.offsetLeft}px`);
    list?.style.setProperty("--tube-w", `${active.offsetWidth}px`);
  }

  function setActive(next: HTMLAnchorElement | null) {
    if (next === active) return;
    active?.removeAttribute("aria-current");
    next?.setAttribute("aria-current", "location");
    active = next;
    placeTube();
  }

  // La sección activa es la que cruza una raya a media pantalla. Se miran
  // todas, también las que no tienen enlace (la portada, los ambientes…):
  // en esas, el tubo se apaga.
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(links.get(e.target.id) ?? null);
    },
    { rootMargin: "-50% 0px -50% 0px" },
  );
  document.querySelectorAll("main > section[id]").forEach((el) => io.observe(el));

  // Al cambiar de idioma o de tamaño, los enlaces miden otra cosa.
  const sizes = new ResizeObserver(placeTube);
  links.forEach((a) => sizes.observe(a));
}
