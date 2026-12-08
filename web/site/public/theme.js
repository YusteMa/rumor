// El tema de la web (SPEC §10.2), puesto antes de pintar nada: si esperara a
// site.ts, la página saldría un instante en oscuro y luego cambiaría (un
// parpadeo). Es un archivo aparte, y no un <script> dentro del HTML, para que
// la CSP pueda ser 'self'.
//
// El tema es el que se eligió con el botón o, si no se eligió, el del sistema.
(function () {
  var theme = null;
  try {
    theme = localStorage.getItem("rumor-site-theme");
  } catch (e) {
    // localStorage puede no estar (modo privado estricto): se usa el del sistema.
  }
  if (theme !== "light" && theme !== "dark") {
    theme = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  document.documentElement.dataset.theme = theme;
})();
