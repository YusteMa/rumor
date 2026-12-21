# Rumor — Hoja de ruta

## Fases de la beta (v0.1.0-beta)

Cada fase termina **compilando, con los tests en verde y con un commit**. No se pasa a la siguiente sin cumplir sus criterios.

### Fase 0 — Esqueleto
- `create-tauri-app` con Vite + TypeScript sin framework, Tauri v2.
- Estructura de carpetas de `CLAUDE.md`, licencia MIT, `.gitignore`, README provisional.
- CI básico en GitHub Actions: `cargo fmt --check`, `clippy`, `cargo test` y `tsc` en `windows-latest`.

**Hecho cuando:** `npm run tauri dev` abre una ventana y el CI pasa.

### Fase 1 — Motor de audio (lo más importante)
- `audio/noise.rs`: generadores blanco, rosa (Kellet refined) y marrón (+HPF), con estado por canal.
- `audio/smoothing.rs`: one-pole para volumen y rampas para fundidos y crossfade.
- `audio/engine.rs`: stream `cpal`, parámetros atómicos, reconstrucción ante errores o cambio de dispositivo.
- `audio/device_watch.rs`: `IMMNotificationClient` + tipo de salida (cascos/altavoces) → política de SPEC §3.3 (**por defecto: pausar al pasar a altavoces**).
- Calibrar la ganancia de normalización por color.
- **Tests del DSP de SPEC §6.**

**Hecho cuando:** los tests pasan, suena limpio, no hay clics al cambiar nada y **al quitar los cascos (con cable y Bluetooth) se pausa**; con "Seguir sonando" continúa por los altavoces.

### Fase 2 — Bandeja y atajo
- Icono con estado activo e inactivo (y variantes para la barra clara y oscura), tooltip dinámico.
- Clic izquierdo para alternar; clic derecho de momento con un menú provisional (Alternar / Salir).
- Atajo global `Ctrl+Alt+P` con detección de conflictos.
- Instancia única.

**Hecho cuando:** se puede usar la app entera sin ver ninguna ventana.

### Fase 3 — Panel
- Crear `src/styles/tokens.css` con los tokens de SPEC §4.5 **antes** de maquetar nada.
- Portar la estructura de `docs/prototype.html` a `src/` aplicando el **sistema de diseño de SPEC §4.5** (los colores del prototipo se sustituyen por los tokens nuevos). TS modular, sin Web Audio: todo vía `invoke` y eventos.
- Animaciones de §4.5 (apertura, morph de play, halo, transición del espectro) y modo de movimiento reducido.
- Todos los estados de §4.5, incluido "Pausado: se desconectaron los cascos".
- Ventana sin marco anclada a la bandeja, ocultar al perder el foco, Mica en Win11 y sólido en Win10.
- Tema del sistema y color de acento.
- Espectro: Rust calcula unas 64 bandas logarítmicas a ~30 fps y las emite **solo con el panel visible**.
- Clic derecho → panel (sustituye al menú provisional).

**Hecho cuando:** el panel se abre en menos de 150 ms, se cierra al hacer clic fuera, se ve bien al 100/150/200 % de escalado y con la barra de tareas en cualquier lado.

### Fase 3b — Módulo Estudio
- `study/`: máquina de estados (parado → contando → en pausa → terminado; y en Pomodoro, trabajo ↔ descanso), basada en `Instant` (nunca sumando ticks, para que no derive).
- SQLite (`rusqlite` con `bundled`): tabla `sessions` y tabla `tags`, con migraciones versionadas desde el principio.
- Vinculación con el ruido en los dos sentidos; inactividad opcional con `GetLastInputInfo` y la pregunta al volver (puntito en la bandeja y pregunta en el panel, sin abrir nada solo).
- Ruido en los descansos del Pomodoro: bajar a la mitad (por defecto) / pausar / seguir igual. Solo cuenta el tiempo de trabajo.
- Tarjeta de Estudio en el panel, totales de hoy y de la semana, atajo `Ctrl+Alt+T`.
- Módulos activables (SPEC §4.3c) e icono y tooltip adaptados.
- Tests: la máquina de estados (pausas, fases del Pomodoro, sesión que cruza la medianoche) y que la suma diaria sea correcta.

- **Modo estudio opcional, desactivado por defecto**: sin él no aparece nada del cronómetro.
- Avisos con un único ajuste para toda la app (campana / notificación / las dos / nada). La campana es un **cuenco tibetano sintetizado** (parciales inarmónicos, caída exponencial, sin archivos).
- Recordatorio de descanso de oídos tras X horas con cascos (por defecto 3 h, desactivable).
- El cronómetro se pausa al bloquear el PC y no cuenta el tiempo suspendido.

- Ajustes simplificados (SPEC §4.4, 2026-10-30): 6 secciones (General · Estudio · Atajos · Apariencia · Avanzado · Acerca de).

**Hecho cuando:** dejas el cronómetro 2 h con pausas y el total coincide al segundo con un reloj; el Pomodoro cambia de fase sin intervención; desactivar el Modo estudio lo hace desaparecer por completo; la campana suena limpia encima del ruido sin cortarlo; con el Modo estudio desactivado no queda rastro del cronómetro.

### Fase 4 — Temporizador, ajustes e idioma
- Temporizador en Rust (sigue funcionando sin panel), con fundido al acabar y notificación.
- **Ventana de Ajustes** con todas las secciones de SPEC §4.4, cambios al instante y el mismo sistema de diseño que el panel.
- `tauri-plugin-store` para la persistencia, más **exportar/importar ajustes en JSON**.
- i18n ES/EN.
- Notificación de bienvenida en el primer arranque.
- **Volumen por salida:** un volumen recordado para cada dispositivo, aplicado con suavidad al cambiar.
- **Bloqueo del PC:** pausa al bloquear (Win+L) y, al desbloquear, reanuda solo si la salida sigue siendo de cascos. Configurable en Reproducción.
- **Modo mono** en Sonido, para un solo auricular.

### Fase 5 — Pulido y release
- Iconos definitivos (app, bandeja e instalador).
  - Revisar el cambio de icono de la bandeja según el feedback de la prueba de la Fase 2.
- `docs/QA.md` completo y pasado a mano.
- README final con GIF, capturas y aviso de SmartScreen.
- Workflow de release con `tauri-action`: al hacer push de un tag `v*` → pre-release con `.exe` (NSIS) y `.msi`.
- Plantillas de issues y Discussions.
- **Tag `v0.1.0-beta.1`.**

- Decidido (2026-10-31): icono de app con tres barras (rosa, caramelo, perla) y borde de 1 px; el icono de la bandeja anima solo el cambio de estado. Antes de hacer público el repo, revisión de datos personales (correo de los commits, rutas, logs, capturas). El GIF del README sale del mock y es provisional hasta una grabación real.

---

## Fallos conocidos (v0.1.0-beta.9)

Lo que se ha visto en uso real y aún no está corregido. Al arreglar uno, táchalo y apunta la versión.

- ~~**La esfera da vueltas de más al volver a verla**~~ (apuntado el 2026-12-10) → corregido el 2026-12-15, sale en la 0.1.0-beta.9.
  - *Causa:* con el panel cerrado Rust no le manda tics; al abrirlo, la estela (6° por segundo) recorría en un segundo todas las vueltas perdidas. Con menos de un minuto cerrado apenas se notaba, y por eso parecía intermitente. Pasaba también en el primer dibujo del panel o del mini reloj con la sesión ya empezada: salía de 0.
  - *Arreglo:* `dial.ts` solo desliza los saltos de un tic normal; en los demás, y al volver a verse la ventana, coloca la marca en su sitio. Comprobación en `docs/QA.md`.

---

## Después de la beta

### v0.2 — "Que no tenga que abrirlo"
- **Controles multimedia de Windows** (SMTC, crate `souvlaki`): aparece en el panel multimedia de Windows 11 y responde a las **teclas play/pausa** del teclado y de los cascos Bluetooth.
- ~~**Auto-actualización**~~ → adelantada a la **0.1.0-beta.2** (SPEC §7): `tauri-plugin-updater` con firma de Tauri y `latest.json` en la rama `updater`.
- **Slider de tono** continuo (filtro *tilt*): de oscuro a brillante sin cambiar de preset.
- **Estadísticas de estudio** (SPEC §4.3d), en dos entregas: (1) ventana propia con Semana, Mes, Sesiones editables, frases automáticas y CSV; (2, hecha el 2026-11-10) objetivo semanal con anillo y línea, racha por semanas, tendencia de 8 semanas, variación por asignatura y entradas animadas; (3) Año, ruido favorito y frases sobre el ruido ("con ruido marrón tus sesiones duran un 20 % más…").

- **Reacción a otro audio** (vídeos, llamadas): bajar el volumen (cuánto, configurable) / pausar / nada, con transiciones suaves como en iOS. Se detecta con las sesiones de audio de WASAPI.
- ~~**Rediseño del cronómetro**~~ (la tarjeta de Estudio del panel): hecho, la esfera (SPEC §4.3b).
- ~~**Estudiar en papel sin que pregunte**~~: hecho el 2026-12-21, sale en la 0.1.0-beta.9. Una campana en la tarjeta de Estudio apaga el aviso de inactividad en esa sesión (SPEC §4.3b).
- ~~**Mini widget flotante opcional**~~ con el tiempo de estudio: hecho, el mini reloj (SPEC §4.3b); desde el 2026-11-10 se saca con un botón del panel, no con un ajuste.
- **Revisión de Ajustes**: **después del feedback de la beta**, no antes; se ordenan y simplifican las secciones con lo que digan los usuarios.
- **Modo focalizado** (minimizar las apps que distraen mientras cuenta el cronómetro): **aparcado** el 2026-11-06. En Windows es difícil de hacer bien y la idea aún no convence; se retomará más adelante.

### v0.3 — "Más sonidos, mismo principio"
- **Ambientes** (SPEC §3.5): grabaciones reales CC0 en FLAC, tramos al azar con fundidos para que no se note el bucle, descargadas al pulsarlas. Primera entrega: cuatro lluvias (lluvia suave, lluvia, tormenta, aguacero). **Hecha:** los archivos se publicaron el 2026-11-18 (release `ambients-v1`) y salieron en la 0.1.0-beta.6. Después: olas, fuego y viento.
- Más colores: gris (ecualizado a la sensibilidad del oído), azul y violeta.

### v1.0
- Firma de código (SignPath Foundation).
- Publicación en `winget`.
- Builds para macOS y Linux (Tauri lo permite casi gratis).

---

## Rumor en el móvil y en la web (SPEC §10, decidido el 2026-11-27)

Va en paralelo a las versiones de Windows, una fase cada vez y con los mismos criterios (tests, clippy, fmt y tsc en verde, y `npm run build:web`).

### ~~Fase W0 — Prueba en un iPhone real (sí o no)~~ → hecha el 2026-11-27
**Resultado** (`docs/web-spike.md`): en el iPhone vale la **variante 2** (salida por `<audio>`). Android se prueba en la W2, con la app ya hecha.

- Una página mínima en una URL de vista previa de Cloudflare Pages (https), con tres variantes de salida:
  1. el AudioWorklet directo, como la demo;
  2. el AudioWorklet → `MediaStreamAudioDestinationNode` → `<audio>`, con Media Session;
  3. la 2, más `navigator.audioSession.type = "playback"`.
- Se prueba en el iPhone (como PWA instalada y en Safari) y en Android con Chrome:
  - 30 min con la pantalla bloqueada,
  - cambiar de app,
  - una llamada entrante,
  - quitarse los AirPods (tiene que pausar),
  - el interruptor de silencio.
- Los resultados se apuntan en `docs/web-spike.md`.

**Hecho cuando:** se sabe qué variante sigue sonando con la pantalla bloqueada en cada sistema y se decide el camino. Si iOS no lo permite: la PWA sale para Android, en iOS con el aviso de «mantén la pantalla encendida», y la app nativa (Tauri v2 móvil) se adelanta a la W4.

### Fase W1 — La web de Rumor (`rumor.marioyuste.com/`)
**Beta publicada el 2026-11-27** (`web/site/`, `npm run build:site`). El primer rediseño (icono que suena, tema con botón) no convenció: «muy básica, parece hecha por IA». **Segundo rediseño, del 2026-12-08** (SPEC §10.2): oscuro con luz al estilo de Raycast, en gris grafito; los haces de luz de las tres barras; y el panel de verdad en un escritorio de Windows dibujado. Se hace por tandas:

- **Tanda 1, para publicar:**
  - A. Portada y base: haces de luz, el panel de verdad en el escritorio dibujado, los tres colores.
  - B. Letra en el móvil (decide Mario).
  - E. «¿Dónde lo quieres?», `/descargar/` y pie (hecha el 2026-12-21).
  - F. `/en/` estática, `og:image`, SEO, JSON-LD y la página 404 (hecha el 2026-12-21).
  - G. `_headers` (CSP) y Lighthouse, hechos el 2026-12-21: buenas prácticas y SEO, 100; accesibilidad, 97 en la portada (los pasos apagados de «Cómo nace el ruido», a propósito) y 100 en la descarga; rendimiento en móvil, 81–87 en la portada (antes, 75). Lo que falta hasta 95 es sobre todo abrir WebGL en un navegador recién arrancado, como hace el medidor (130 ms; con el navegador en marcha, 6 ms).
  - **Falta:** la lista de pruebas del iPhone (con Mario).
- **Tanda 1b, el móvil y el tema claro (2026-12-08, hecha):** el panel solo, sin monitor, en el móvil; «Escúchalo ya» y «Envíalo a tu PC»; el reproductor de abajo; las tarjetas de colores que suenan; filas que se deslizan; la descarga pensada para el móvil; el logo con la tesela oscura; el tema claro con su botón; y más movimiento (luz al bajar en el móvil, rayas vivas, aparecer al bajar).
- **Tanda 2:**
  - C. La historia del sonido con animaciones de scroll (hecha el 2026-12-08: «Cómo nace el ruido», con su contador en directo).
  - D. Funciones con visuales propios (`charts.ts`, `dial.ts`). Adelantada a la tanda 1 en el rediseño del 2026-12-08.
- **Tanda 2b, más información y detalles (2026-12-08, hecha):** «¿Cuál elijo?», la tabla frente a YouTube y el streaming, las preguntas frecuentes, el pie de verdad, la descarga compacta en el móvil, la pestaña que suena, los atajos de teclado, el tiempo en el reproductor de abajo y rayas de color con más movimiento.
- Proyecto de Cloudflare Pages con el dominio personalizado.

**Hecho cuando:**
- Se ve premium en móvil, tablet y escritorio, en `/` y `/en/`.
- Cada botón lleva a su sitio (Windows, a `/descargar/`).
- El panel suena sin clics, también con el interruptor de silencio del iPhone, y la luz de la página le sigue.
- Lighthouse en móvil: rendimiento ≥ 95; accesibilidad, buenas prácticas y SEO = 100.
- Hasta la W2, «Abrir en el navegador» y los botones del móvil dicen «Próximamente».

### Fase W2 — La app del móvil: sonido (`/app/`)
- Un modo de Vite `pwa`, siguiendo `vite.web.config.ts`.
- `manifest.webmanifest`, con los iconos de `scripts/gen-app-icon.mjs` (maskable y Apple touch).
- Un service worker que lo guarda todo en caché.
- El panel adaptado al tacto (SPEC §10.3), Media Session y el temporizador de apagado.

**Hecho cuando:** se instala en el iPhone y en Android, funciona sin conexión, suena como en Windows y responde a los controles de la pantalla de bloqueo.

### Fase W3 — La app del móvil: Estudio
- `study/machine.rs` y `stats.rs` compilados a WASM, con `web_time::Instant` en `wasm32`.
- IndexedDB, y exportar e importar en JSON.
- La campana con la app abierta.

**Hecho cuando:** una sesión de 2 h con pausas cuadra al segundo, y exportar → borrar → importar lo deja todo igual.

### Fase W4 — Rumor Plus
- Con su propio plan: qué es Plus, el proveedor de pago, la licencia sin conexión y los cambios de la regla 8 y de SPEC §1.
- Mario consulta la parte fiscal con un gestor.

---

## Cómo medir si la beta va bien
- Issues abiertos y la calidad del feedback en Discussions (no hay telemetría, a propósito).
- Estrellas y descargas de la release en GitHub.
- Sitios donde publicarla: r/Windows11, r/software, r/opensource, r/ADHD (el ruido rosa es muy popular ahí) y, en España, Twitter/X y Menéame.
