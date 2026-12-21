# Superficies de Rumor

Rumor se ve en cinco sitios: la **app de Windows**, la **web** (`rumor.marioyuste.com/`), la **app web** (`/app/`, desde la W2), **GitHub** y el **portafolio** (`marioyuste.com/proyectos/rumor/`). Este mapa dice de dónde sale cada cosa y qué hay que revisar cuando cambia.

**La regla:** cada cosa vive en **un solo sitio**. Los demás la importan o la enlazan, nunca la copian. Si algo no se puede importar (GitHub, el portafolio), se apunta aquí en «Copias a mano».

## 1. Fuentes únicas (se comparten solas)

| Qué | Fuente única | La usan |
|---|---|---|
| Colores, tamaños, radios, duraciones | `src/styles/tokens.css` | app, web (`web/site/page.ts` lo importa), app web |
| Motor de sonido (DSP) | `src-tauri/src/audio/noise.rs`, `smoothing.rs`, `bell.rs`, `analysis.rs` | app, y web y app web vía WASM (`web/src/lib.rs`) |
| Lógica de Estudio | `src-tauri/src/study/machine.rs`, `stats.rs` | app, app web vía WASM (W3) |
| Componentes del panel | `src/ui/` | app, app web, y el panel de verdad de la web (`/panel/`: `npm run build:web` → `web/dist`, que `vite.site.config.ts` sirve y copia) |
| Última versión y su instalador | `latest.json` de la rama `updater` | auto-actualización de la app, botón de descarga de la web (`vite.site.config.ts`) |
| Lista de ambientes | `CATALOG` de `src-tauri/src/ambients.rs` | app, y la sección «Ambientes» de la web (`vite.site.config.ts` la lee al compilar) |
| Nombres de los ambientes | `src/i18n/*.json` (`ambient…`, `hint…`) | panel, y la web (`vite.site.config.ts` los lee al compilar, junto con el catálogo) |
| Icono de la app | `scripts/gen-app-icon.mjs` → `src-tauri/icons/` | instalador, bandeja, README, y `/icon.png` y `/favicon.ico` de la web (los sirve `vite.site.config.ts`) |
| Textos de la web, en los dos idiomas | `web/site/i18n.ts` | todas sus páginas, sus títulos y descripciones para buscadores y redes (`web/site-pages.ts` los escribe al compilar) |
| Barra, bandeja dibujada y pie de la web | `web/site/parts/` | la portada y la página de descarga |
| Reglas para agentes | `CLAUDE.md` | Claude Code, y Codex vía `AGENTS.md` (solo remite a `CLAUDE.md`) |

## 2. Copias a mano (hay que revisarlas)

Ningún build las actualiza. Cuando cambie su fuente, se revisan una por una.

| Copia | Sale de | Cuándo revisarla |
|---|---|---|
| `web/site/public/favicon.svg` (y su `?v=` en `index.html`, `descargar/index.html` y `404.html`, para saltarse la caché) | dibujo del icono de `gen-app-icon.mjs` | al cambiar el icono |
| Logo de la web (`.logo` en `site.css`: tesela y alturas de las barras; colores `--logo-*` en `tokens.css`) | el icono de `gen-app-icon.mjs` | al cambiar el icono |
| Textos de producto: lema, descripción, lista de funciones | `src/i18n/*.json` (app) y `web/site/i18n.ts` (web), por separado | al cambiar qué hace Rumor o cómo se describe |
| Imagen al compartir (`web/site/public/og-es.jpg` y `og-en.jpg`) | la portada, con `node scripts/gen-og-image.mjs` | al cambiar el logo, el titular, la letra o la luz de la portada |
| Capturas `docs/screenshots/*` y `demo.gif` | la app de verdad | al cambiar algo visible en el panel, Ajustes, Estadísticas o el mini reloj |
| Dibujos de «Cómo funciona» en `web/site/index.html`: tramos del temporizador (25, 50 y 90 min), la esfera del Estudio, el aviso de cascos y las teclas del atajo | el panel (`src/ui/`), `src/i18n/*.json` y el atajo por defecto de `settings.rs` (`Ctrl+Alt+P`) | al cambiar los tramos, la esfera, ese aviso o el atajo por defecto |
| Icono de la bandeja dibujado en el monitor de la web (alturas `--site-tray-bar-*` en `tokens.css`) | `src-tauri/src/tray_glyph.rs` (`ACTIVE`, `IDLE`) | al cambiar el dibujo del icono de la bandeja |
| «Próximamente» de Ambientes (olas, fuego, viento) en `index.html` | SPEC §3.5 | al publicar uno de ellos o cambiar el orden (y entonces, el título «¿Prefieres la lluvia?», que solo habla de lluvia) |
| Trozo de código de «Abierto y tuyo» (`index.html`) | `Pink::sample` en `src-tauri/src/audio/noise.rs` | al cambiar esa función |
| Dibujo de «Cómo nace el ruido» (`web/site/story.ts`: coeficientes del rosa de Kellet y la fuga del marrón, a otro ritmo para que se vea) | `Pink` y `Brown` en `src-tauri/src/audio/noise.rs` | al cambiar cómo se genera un color |
| Icono que se mueve en la pestaña (`BARS` y colores en `web/site/tab.ts`) | `web/site/public/favicon.svg` | al cambiar el favicon |
| Preguntas frecuentes y tabla «¿Y por qué no un vídeo de YouTube?» (`web/site/i18n.ts`: `faq…`, `cmp…`) | lo que hace la app (sin internet, sin datos, gratis), el instalador sin firmar (§7) y las fechas del ROADMAP | al cambiar una de esas cosas, firmar el instalador o mover el móvil o el Mac de fase |
| Diálogo de SmartScreen dibujado (`index.html` y `descargar/index.html`) | el aviso real de Windows | si Windows cambia el aviso, o cuando el instalador vaya firmado (entonces sobra el paso 2) |
| Tamaño del instalador en la página de descarga («4 MB», `dlLead` en `i18n.ts`) | el `.exe` de la última versión | si cambia mucho al publicar una versión |
| Qué hace cada clic en el icono (`win3Text` y `dl3` en `i18n.ts`) | el clic izquierdo por defecto de `settings.rs` | al cambiar ese ajuste por defecto |
| `README.md` (capturas, funciones, enlaces) | la app, `docs/screenshots/` | al añadir o quitar funciones, o al cambiar las capturas |
| GitHub: descripción del repo, *topics* e imagen de vista previa (*social preview*) | a mano en Settings del repo | al cambiar el lema o el icono |
| Notas de versión (`releaseBody` en `.github/workflows/release.yml`) | `ROADMAP.md` | en cada release |
| Portafolio, `marioyuste.com/proyectos/rumor/` (otro repo) | capturas, lema y funciones | al cambiar el lema, el icono o las funciones |

## 3. «Si cambias X, revisa Y»

| Tipo de cambio | Se actualiza solo | Revisar a mano |
|---|---|---|
| **Sonido** (DSP) | app, web, app web | el dibujo de `web/site/story.ts` si cambia cómo se genera un color (y `cargo test`, y que el panel de la web suene sin clics) |
| **Un token** (color, tamaño) | app, web, app web | capturas, README, *social preview*, portafolio |
| **Icono** | instalador, bandeja, README, `/icon.png` de la web | `favicon.svg` (y su copia en `web/site/tab.ts`), la imagen al compartir, *social preview*, portafolio |
| **Algo visible del panel o las ventanas** | app, el panel de la web (tras `npm run build:web`) y, si se comparte el componente, app web | dibujos de «Cómo funciona», capturas y `demo.gif`, README, portafolio |
| **Una función nueva o quitada** | — | `src/i18n`, `web/site/i18n.ts` e `index.html` (sección «Cómo funciona», preguntas frecuentes y tabla frente a YouTube), README, notas de versión, portafolio |
| **Atajo por defecto** | la app | las teclas y el paso 3 de Windows de la web (`index.html`, `web/site/i18n.ts`) |
| **Lema o descripción** | — | `src/i18n`, `web/site/i18n.ts`, la imagen al compartir, README, descripción de GitHub, portafolio |
| **Un ambiente nuevo** | la web (tarjeta con lluvia genérica) | su nombre y pista en `src/i18n`, su dibujo en `web/site/ambients.ts` (`WEATHER`) si no es lluvia, quitarlo de «Próximamente», README (créditos) |
| **Nueva versión** | botón de descarga de la web, auto-actualización | notas de versión |

## 4. Pendiente para reducir copias

- Unificar los textos de producto que comparten la app y la web en un solo archivo.
- Que el portafolio use las imágenes publicadas en `rumor.marioyuste.com` en vez de copias propias (está en otro repo).
- Hecho el 2026-11-30: la web sirve el icono de la app sin copiarlo, y `AGENTS.md` solo remite a `CLAUDE.md`.
