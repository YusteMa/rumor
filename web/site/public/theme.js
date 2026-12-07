// Se ejecuta ANTES de pintar la página: se carga en el <head> sin `defer` ni
// `type="module"`, así que el navegador espera a que termine. Es un archivo
// aparte, y no un <script> escrito dentro del HTML, para que la política de
// seguridad (CSP) pueda ser solo 'self'.
//
// Desde el rediseño del 2026-12-08 la web es siempre oscura (en gris grafito),
// así que ya no hay tema que recordar: solo se marca el sistema.
//
// El sistema, también antes de pintar: cada uno usa su propia letra (Segoe en
// Windows, San Francisco en Apple, Roboto en Android) y el CSS ajusta el
// espaciado de los títulos a cada una (data-os, ver site.css). El iPad
// moderno dice ser un Mac: da igual, los dos usan San Francisco.
var ua = navigator.userAgent;
document.documentElement.dataset.os = /Windows/.test(ua)
  ? "windows"
  : /iPhone|iPad|iPod|Macintosh/.test(ua)
    ? "apple"
    : /Android/.test(ua)
      ? "android"
      : "other";
