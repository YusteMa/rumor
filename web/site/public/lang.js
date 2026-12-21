// El idioma de quien llega (SPEC §10.2), decidido antes de pintar nada.
//
// La dirección principal está en español. A quien eligió inglés con el botón,
// o no lo ha elegido y tiene el navegador en otro idioma, se le lleva a la
// misma página en inglés. Al revés no: quien abre un enlace en inglés lo ve en
// inglés. Los buscadores y las redes ven cada página tal cual: para ellos
// están los <link hreflang>, de donde sale también la dirección inglesa.
(function () {
  var english = document.querySelector('link[hreflang="en"]');
  if (document.documentElement.lang !== "es" || !english) return;
  if (/bot|crawl|spider|preview|externalhit|whatsapp|lighthouse/i.test(navigator.userAgent)) return;
  // `?lang=es` o `?lang=en` manda sobre lo demás: así se puede enlazar a uno.
  var lang = new URLSearchParams(location.search).get("lang");
  try {
    lang = lang || localStorage.getItem("rumor-site-lang");
  } catch (e) {
    // localStorage puede no estar (modo privado estricto): decide el navegador.
  }
  lang = lang || (/^es/i.test(navigator.language) ? "es" : "en");
  // `replace` no deja rastro en el historial: «atrás» sale de la web, no vuelve aquí.
  if (lang === "en") location.replace(new URL(english.href).pathname + location.hash);
})();
