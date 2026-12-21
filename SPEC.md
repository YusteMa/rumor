# Rumor — Especificación del producto

> Generador de ruido rosa, marrón y blanco **calculado en tiempo real** y **cronómetro de estudio** para Windows.
> Vive en la bandeja del sistema, se activa con un clic o un atajo y no reproduce ningún archivo de audio.
> Dos módulos (**Sonido** y **Estudio**) que funcionan juntos o por separado.

Nombre: **Rumor**. Versión objetivo de este documento: **v0.1.0-beta**.

---

## 1. El problema y la promesa

- El ruido rosa de YouTube o Spotify es **audio comprimido** (AAC/Opus). El ruido es aleatorio e incompresible, así que el códec lo degrada: suena burbujeante o metálico. Además suele ser un **bucle**, y el cerebro acaba detectando la repetición.
- El de iOS (Sonidos de fondo) suena limpio porque **se genera en el momento**.
- **Promesa de Rumor:** el mismo sonido limpio que el iPhone, en Windows, a **un clic o un atajo** de distancia, sin anuncios, sin cuenta, sin telemetría y open source.

**Usuario objetivo:** gente que estudia o trabaja con ruido de fondo (estudiantes, programadores, gente con TDAH), en Windows 10 y 11.

---

## 2. Arquitectura (decidida)

| Capa | Tecnología | Por qué |
|---|---|---|
| Shell de la app | **Tauri v2** | Binario de unos 5–10 MB, usa WebView2 (ya viene en Windows), bandeja y atajos nativos |
| Motor de audio | **Rust + `cpal`** (WASAPI) | El audio sigue sonando con el panel cerrado, tiene latencia estable, gasta muy poca CPU y no depende del WebView |
| Interfaz (panel) | **Vite + TypeScript sin framework** | El panel es pequeño y un framework sería peso muerto. Reutiliza el diseño de `docs/prototype.html` |
| Persistencia | `tauri-plugin-store` | Ajustes en JSON en `%APPDATA%` |
| Historial de estudio | **SQLite** (`rusqlite`, con `bundled`) | Sesiones en local; preparado para las estadísticas de v0.2 sin migrar datos |

**Principio clave:** la UI es solo un **mando a distancia**. Todo el estado vive en Rust; la UI envía comandos y recibe eventos.

```
┌──────────── Rust (proceso principal) ─────────────┐
│  AppState (Arc<…>)                                │
│   ├─ AudioEngine ── hilo de audio cpal (WASAPI)   │
│   │     └─ parámetros vía atómicos (sin locks)    │
│   ├─ Tray (icono + tooltip + clics)               │
│   ├─ GlobalShortcut                               │
│   ├─ Timer (apagado programado)                   │
│   └─ Settings (store)                             │
│        ▲ commands          │ events               │
└────────┼───────────────────┼──────────────────────┘
         │                   ▼
   Panel WebView2 (HTML/TS) — se crea al abrir, se oculta al perder el foco
```

### Descartado (y por qué)
- **Electron:** más de 150 MB para hacer ruido. No.
- **PWA (en Windows):** no puede poner icono en la bandeja ni registrar atajos globales. En el móvil, en cambio, es el camino elegido (§10).
- **Widgets de Windows 11:** solo admiten tarjetas tipo Adaptive Cards, requieren app empaquetada y casi nadie abre ese panel.
- **Audio en el WebView (AudioWorklet):** se cortaría al destruir la ventana y depende del throttling de WebView2.

---

## 3. Motor de audio (especificación técnica)

### 3.1 Generación
- **Blanco:** PRNG rápido (`fastrand` o xorshift128+ propio) → uniforme en [−1, 1].
- **Rosa:** filtro *refined* de **Paul Kellet** (7 polos, error de ±0,05 dB por encima de 9,2 Hz a 44,1 kHz). **Estado independiente por canal**, lo que da un estéreo realmente decorrelado y una sensación de amplitud.
- **Marrón:** integrador con fuga con el coeficiente **calculado según la frecuencia de muestreo** (codo en ~10 Hz), más un **filtro paso alto a ~20 Hz** para eliminar el DC y la deriva. (La versión con 0,02/1,02 fijos tenía el codo en ~150 Hz y no era marrón por debajo.)
- Funciona a la **frecuencia de muestreo nativa del dispositivo** (48 kHz normalmente). Nada de remuestrear.

### 3.2 Calidad (lo que lo hace "pulido")
- **Normalización de sonoridad entre colores:** a mismo volumen, rosa, marrón y blanco deben **sonar igual de fuertes**. Calibrar una ganancia por color con RMS, y como objetivo con ponderación K (tipo LUFS) a ±1 dB.
- **Sin clics nunca:**
  - Fundido de entrada y salida de unos **400 ms** (curva exponencial).
  - Cambios de volumen suavizados **muestra a muestra** (one-pole, unos 30 ms).
  - Cambio de color con **crossfade** de unos 150 ms (se generan ambos durante la transición).
- **Margen de seguridad:** pico ≤ −3 dBFS y un *soft clip* (tanh) como red de seguridad.
- **Volumen perceptual:** `gain = v²` o una curva en dB (−60 a 0 dB) sobre el slider del 0 al 100.

### 3.3 Robustez en Windows y cambio de salida de audio
- **Detección:** escuchar los cambios del dispositivo por defecto con `IMMNotificationClient` (crate `windows`, WASAPI), no solo esperar a que el stream de `cpal` falle. Leer el **tipo de salida** con `PKEY_AudioEndpoint_FormFactor` (cascos, headset o altavoces) para saber de dónde a dónde se ha cambiado.
- **Comportamiento al cambiar de salida** (ajuste *"Si se desconectan los cascos"*):

  | Opción | Qué hace |
  |---|---|
  | **Pausar si pasa a altavoces** *(por defecto)* | Igual que el móvil: quitas los cascos o se cae el Bluetooth → **se para** con un fundido rápido. Si cambias entre cascos, sigue |
  | Pausar siempre | Cualquier cambio de salida lo para |
  | Seguir sonando | Se reconecta a la nueva salida y continúa |

- Opción extra: **"Reanudar al volver a conectar los cascos"** (desactivada por defecto).
- La reconexión del stream al nuevo dispositivo se hace siempre (aunque esté pausado), para que el siguiente play funcione al instante.
- **Suspensión e hibernación:** al volver, reabrir el stream si murió y quedarse **en pausa**. El cronómetro de estudio no cuenta el tiempo suspendido.
- **Bloqueo del PC** (Win+L), ajuste *"Al bloquear el PC"* en Reproducción:

  | Opción | Qué hace |
  |---|---|
  | **Pausar y reanudar si hay cascos** *(por defecto)* | Al bloquear se pausan el ruido y el cronómetro. Al desbloquear vuelven **solo si la salida sigue siendo de cascos**; si ahora son altavoces, se quedan en pausa (regla 10) |
  | Pausar | Se pausa al bloquear y no se reanuda solo |
  | No hacer nada | Sigue sonando con el PC bloqueado |

  Una pausa del usuario durante el bloqueo, o una reproducción ya parada antes de bloquear, nunca se "reanuda".
- **Volumen por salida:** Rumor recuerda un volumen para cada dispositivo (los cascos, los altavoces, la tele por HDMI…) y lo aplica al cambiar de salida, con la misma transición suave que el slider. Un dispositivo que no se ha usado antes empieza con el volumen actual. Activado por defecto; se puede desactivar en Ajustes → Sonido. El volumen máximo permitido sigue siendo uno para todos.
- **Hilo de audio sin asignaciones de memoria, sin locks y sin logs.** Los parámetros se pasan con `AtomicU32` (bits de f32) o con un `rtrb`/`ringbuf` para los comandos.

### 3.4 Objetivos medibles
- CPU con el audio activo: **< 1 %** en un portátil moderno.
- RAM con el panel cerrado: **medir y documentar** (WebView2 es el coste principal; destruir el panel al cerrarlo si compensa).
- Arranque hasta que se ve el icono: **< 1 s**.

### 3.5 Ambientes (grabaciones reales)
Decidido el 2026-11-18. El ruido se genera; la lluvia y las tormentas se **graban**: sintetizadas no sonaban reales (se probó y se descartó). Así que los ambientes son **grabaciones de campo reales**, tratadas para que conserven la promesa de §1: **sin compresión con pérdida y sin un bucle que se note**.

- **Catálogo inicial** (todas con licencia **CC0** de freesound.org, con crédito en el README aunque no haga falta):

  | Id | Nombre | Grabación |
  |---|---|---|
  | `rain-soft` | Llovizna | *Forest cabin summer rain* 1–7, de giddster (lluvia desde una cabaña) |
  | `rain` | Lluvia | *rain in the forest atmo field recording*, de Garuda1982 |
  | `storm` | Tormenta | *Excellent thunder & rain 25 Sept '21*, de gepetto3548 (truenos fuertes, lluvia moderada) |
  | `downpour` | Aguacero | *Rain and thunder in Thailand*, de Felix Blume (mucha lluvia, truenos más suaves) |

  Se priorizan los sonidos que más busca la gente: lluvia, olas, pájaros, fuego, tormenta, viento… (encuesta Forbes Health/OnePoll 2023; en el Reino Unido, olas y lluvia en la ventana encabezan los más relajantes). Primero lluvia; después olas, fuego y viento.
- **Preparación** (`src-tauri/examples/ambient_prep.rs`): estéreo → 48 kHz → se recortan los extremos y los trozos con ruidos ajenos → las partes se unen con fundidos de 2 s → paso alto a 25 Hz → **misma sonoridad que los ruidos** (−24 dB K-RMS, mediana de ventanas de 400 ms para que los truenos no hundan la lluvia) → los picos raros por encima de −1 dBFS se suavizan → **FLAC de 16 bits con *dither* TPDF**. Más bits solo guardarían más ruido de fondo de la propia grabación, que está unos 30 dB por encima del *dither*.
- **Sin bucle audible** (`audio/ambient.rs`): nunca se reproduce el archivo de principio a fin. Se salta a **tramos al azar de 25–70 s**, unidos con **fundidos de igual potencia de 4 s**, evitando los tramos que acaban de sonar. Las grabaciones duran entre 8 y 12 minutos.
- **Reproducción** (`audio/ambient_feed.rs`): un hilo aparte decodifica (symphonia), mezcla los tramos y convierte a la frecuencia de la salida con un *resampler* polifásico propio (`audio/resample.rs`: plano hasta ~18 kHz, más de 90 dB de rechazo). Al hilo de audio le llega por una cola sin bloqueos (regla 1), con la marca de «ambiente sí/no» en cada muestra, para que el fundido ruido ↔ ambiente (1,2 s) empiece justo cuando llega el sonido nuevo. Si el hilo se retrasa, el ambiente se apaga en 8 ms y vuelve igual: nunca un clic.
- **Descarga** (`ambients.rs`): no van en el instalador. Cada ambiente se descarga **la primera vez que se pulsa**, de la release `ambients-v1` del repositorio, y solo se usa si su **tamaño y su SHA-256** coinciden con los del catálogo. Se guarda en la carpeta de datos de la app. Es la **única petición de red además de las actualizaciones** (CLAUDE.md, regla 8), y no envía nada del usuario.
- **En el panel:** sección **«Ambientes»** bajo los colores, con sus cuatro botones de dos en dos y **un único acento para todos** (`--accent-ambient`). Bajo cada nombre, lo que hará el clic («descargar · 80 MB», «descargando 43 %», «falló · reintentar») o, si ya está, cómo suena. Pulsar un color vuelve al ruido. Con un ambiente sonando, el espectro deja de dibujar la pendiente teórica (una grabación no la tiene).
- **Estadísticas:** la sesión guarda el id del ambiente en la misma columna `noise` que los colores; los ids nunca coinciden con un color.

---

## 4. Interacción

### 4.1 Bandeja del sistema (el "widget")
| Acción | Comportamiento por defecto | Configurable |
|---|---|---|
| **Clic izquierdo** | Activa o para el ruido | Sí: "alternar" / "abrir panel" |
| **Clic derecho** | Abre el **panel** junto al icono | — |
| **Pasar el ratón** | Tooltip: `Rumor · Rosa · 40 % · quedan 23:10` | — |

- **Icono con dos estados:** activo (con ondas) e inactivo (atenuado). Variantes para la barra clara y la oscura. Se dibuja en Rust al tamaño exacto del escalado.
- **Animación solo al cambiar de estado** (2026-10-31): al dar play las barras suben y al pausar bajan, en ~400 ms; mientras suena, el icono queda quieto para no distraer. Sin animación si Windows tiene desactivados los efectos de animación.
- **Icono de la app** (2026-10-31; relieve, 2026-12-08): tres barras redondeadas, una por ruido y en su acento oscuro (rosa, caramelo, perla), sobre una tesela cálida oscura en forma de *squircle*, con un degradado de `#2C2826` arriba a `#141211` abajo y un borde de 1 px que también se aclara arriba, para que no se funda con fondos oscuros. **Relieve suave** con la luz arriba a la izquierda: la tesela, con bisel; las barras, finas, planas en el centro y curvadas solo cerca del borde, un poco más claras arriba, con una sombra corta y un resplandor tenue de su color. Sin brillo, que las hacía parecer pastillas (Mario eligió esta versión, «Suave», entre cuatro, el 2026-12-08). El relieve crece con el tamaño: a 48 px o menos el icono es plano, porque el resplandor y la sombra emborronarían las barras. Lo genera `scripts/gen-app-icon.mjs`, cada tamaño en su rejilla de píxeles y promediado en luz lineal, con tramado contra las bandas y todos los tamaños que pide Windows de 100 % a 200 % (16–256 px), para que Windows nunca tenga que reescalar uno.
- Al **arrancar sin configuración**, mostrar una notificación de Windows: "Rumor está en la bandeja. Clic para activar, clic derecho para opciones".

### 4.2 Panel
- Ventana **sin marco**, de unos 360×480 px, **anclada a la bandeja** (`tauri-plugin-positioner`), siempre encima y fuera de la barra de tareas.
- Se **oculta al perder el foco** (como el panel de volumen de Windows).
- Efecto **Mica o Acrylic** en Windows 11 (`window-vibrancy`), con color sólido como alternativa en Windows 10.
- Sigue el **tema claro u oscuro de Windows** y su color de acento (opcional).
- Contenido (basado en `docs/prototype.html`):
  1. Botón grande de play/pausa.
  2. Color: **Rosa / Marrón / Blanco**.
  3. Volumen.
  4. Temporizador: **∞ / 25 / 50 / 90 min**, con cuenta atrás visible. Solo elegir un tiempo la reinicia; **pausar la congela y reproducir la continúa**. Cambiar de color o de volumen no la toca.
  5. Espectro en vivo (Rust envía unos 30 frames/s de bandas por evento; **solo con el panel visible**).
  6. Pie: ⚙ Ajustes · Salir.
- **Accesible:** navegable con teclado, foco visible, `Espacio` alterna y `Esc` cierra.

### 4.3 Atajos globales
- **`Ctrl + Alt + P`**: alternar el ruido. **`Ctrl + Alt + T`**: iniciar o pausar el cronómetro de estudio.
- Si un atajo está ocupado, avisar y proponer otro. Todos se configuran en los ajustes (capturando la combinación al pulsarla).
- **Ojo con AltGr:** en teclados españoles y de muchos países europeos, `Ctrl+Alt` equivale a **AltGr**. Los atajos por defecto **no pueden coincidir con un carácter** (`Ctrl+Alt+E` = €, `Ctrl+Alt+2` = @…). Validarlo al grabar un atajo nuevo y avisar.

### 4.3b Módulo Estudio
**Idea:** contar el tiempo que estudias **sin obligarte a ningún método**. Es un **"Modo estudio" opcional, desactivado por defecto** (§4.3c): Rumor es solo ruido hasta que lo activas. Por defecto es un **cronómetro** que cuenta hacia arriba; el **Pomodoro** existe para quien lo quiera, pero no se impone.

**Modos** (se elige en el panel con un selector pequeño):

| Modo | Qué hace |
|---|---|
| **Cronómetro** *(por defecto)* | Cuenta hacia arriba. Play, pausa y terminar sesión. Sin avisos ni descansos |
| **Pomodoro** | Bloques de trabajo y descanso **configurables** (por defecto 25/5, y descanso largo de 15 cada 4). Cambia de fase solo, con el aviso elegido. En los descansos el ruido se **baja a la mitad** *(por defecto)*, se **pausa** o **sigue igual** (un solo desplegable), siempre con fundido |

**Lo que se ve en el panel** (tarjeta de Estudio; rediseño aprobado el 2026-11-06, maqueta en `docs/design/study-sphere.html`):
- **La esfera** (100 px): un carril del tono suave del acento alrededor de una **cara** en relieve (la superficie de las tarjetas, apenas levantada). Dentro, **el tiempo** grande con `tabular-nums` (24 px; 18 px con horas, siempre con el mismo margen al anillo) y una línea debajo, **centrados como un solo bloque**.
  - **Pomodoro:** el tiempo que queda de la fase, «de 25:00» debajo, y la fase como **arco del acento con un tirador en la punta** (el del volumen, en redondo).
  - **Cronómetro:** el tiempo de la sesión, «Cronómetro» debajo, y una **estela corta** con su tirador que da la vuelta cada minuto.
  - El tirador avanza con suavidad, de segundo en segundo; con «movimiento reducido», sin animación.
  - **Descanso:** carril y arco en gris, uno que se lee en los dos temas (≥ 3:1 frente al carril). **En pausa:** el arco y el tirador a media intensidad y el tiempo en gris, en la tarjeta y en el mini reloj.
- **Al lado, una columna** que ocupa el resto del ancho: la esfera empieza en el borde izquierdo del panel, como «Estudio», el color o el volumen, y el botón de terminar acaba en el borde derecho, alineado con el desplegable de etiqueta (decidido el 2026-11-06). Nada se mueve entre estados:
  - antes de empezar, el selector **Cronómetro / Pomodoro** y **«Empezar»**;
  - durante la sesión, dónde estás («Trabajo 2 de 4» · «Sesión de 1:02:18»; «Estudiando» · «Desde las 15:12»; «Descanso» · «Después, trabajo 3 de 4»; «En pausa»), el botón principal del acento (**«Pausa»** / **«Seguir»**) ocupando la columna y **terminar** (el cuadrado) a su lado.
- Arriba, «Estudio» con el **eslabón** a su lado (ver «Juntar los dos módulos») y, si el aviso de inactividad está activado, la **campana** que lo apaga (ver «Detección de inactividad»). A la derecha, la **etiqueta** (si hay etiquetas) y, en el borde, el botón que **saca el mini reloj** (ver «Mini reloj flotante»). Abajo, **Hoy: 3 h 10 min · Semana: 12 h 40 min** y «Estadísticas».
- **Altura:** con la tarjeta, el panel mide 717 px (elegido el 2026-11-06 entre 757, 717 y 680 px, para no perder «Desde las…», la línea de sesión ni «Estadísticas»). **Pantallas bajas** (decidido el 2026-11-06): si no cabe entero, el panel usa un **espaciado compacto** (12 px entre bloques en vez de 16 y 16 px arriba y abajo en vez de 20; los laterales no cambian) y mide 680 px, así que en 1366×768 al 100 % cabe sin scroll en Windows 11 (barra de 48 px: 696 de sitio) y en Windows 10 (barra de 40: 704). En pantallas normales queda exactamente igual. Solo si ni así cabe, se recorta a la pantalla y su contenido se desplaza.

**Mini reloj flotante** (**solo cuando se pide**, con un botón del panel; decidido el 2026-11-10, antes era un ajuste):
- **Botón «sacar fuera»** en la fila de «Estudio», a la derecha del todo (desde el 2026-12-21; antes, junto al eslabón) y con el tamaño de este: un recuadro del que sale una flecha. Un clic saca el reloj; con el reloj fuera el icono queda en el acento (la flecha, un punto más fuera) y otro clic lo guarda. **Sin sesión está apagado** (atenuado, no hace nada) y su tooltip dice por qué.
- **Nunca aparece solo:** vale para la sesión en curso. Al terminarla se va, y en la siguiente hay que volver a pedirlo.
- Una pastilla con **la misma esfera en pequeño**, que hace de **botón de play/pausa**, y al lado el tiempo y la fase en pocas palabras («Trabajo 2/4», «Descanso», «En pausa», «Cronómetro»). Tema claro/oscuro y acento del ruido, como el panel.
- **Solo existe mientras hay una sesión** (contando o en pausa) y se ha pedido: se va con un fundido al guardarlo o al terminar la sesión. El resto del tiempo no hay ventana (ni memoria gastada).
- Por defecto **arriba a la derecha** de la pantalla principal; **se arrastra** a cualquier sitio y **recuerda** dónde se dejó (si esa posición ya no cae en ninguna pantalla, vuelve a la esquina).
- **Siempre encima**, fuera de la barra de tareas y de Alt+Tab, y **nunca roba el foco**: se puede pausar sin dejar de escribir en otra app.
- Con el ratón encima aparece una **×** que lo **guarda**, igual que el botón del panel. Un clic en el tiempo **abre el panel**.
- **Migración:** el ajuste «Mini reloj flotante» desaparece de Ajustes → Estudio; a quien lo tenía activado se le descarta sin más (ya no le aparece solo) y se conserva la posición donde lo dejó.

**Juntar los dos módulos** (solo con el Modo estudio activado; *"Vincular con el ruido"*, **activado por defecto**), **en los dos sentidos**:
- Play en el ruido arranca el cronómetro y play en el cronómetro arranca el ruido; igual con la pausa. Un solo clic para "me pongo a estudiar".
- Las pausas automáticas del ruido (cascos desconectados, bloqueo del PC, suspensión) también pausan el cronómetro. Los descansos del Pomodoro no: los gobierna el Pomodoro.
- Si no está vinculado, cada módulo va por libre.
- **Eslabón en el panel** (decidido el 2026-11-08): un icono de cadena junto a «Estudio» cambia la vinculación **solo para la sesión en curso**, para estudiar en silencio o escuchar ruido sin que cuente tiempo sin tocar Ajustes. Cerrado y en el acento: juntos; abierto y en gris (las dos mitades se apartan y el puente se desvanece): por separado. Al **terminar la sesión** (o al cambiar «Vincular con el ruido» en Ajustes) manda otra vez lo que diga Ajustes. Si se pulsa sin sesión, vale hasta que termine la siguiente.
- **Al volver a juntarlos se igualan al momento**: el que está parado se pone al paso del que va (ruido sonando → arranca el cronómetro; cronómetro contando → suena el ruido). En un descanso del Pomodoro manda el Pomodoro (con «Pausar», el ruido espera al siguiente bloque de trabajo).

**Lo que cuenta:** solo el **tiempo de trabajo**. Pausas, descansos del Pomodoro, el PC bloqueado o suspendido no suman a la sesión ni a los totales de hoy y de la semana.

**Detección de inactividad** (opcional, **desactivada por defecto**, porque si estudias con apuntes en papel no tocas el ordenador):
- Si no hay teclado ni ratón durante X minutos (por defecto 10; se lee con `GetLastInputInfo`), al volver se plantea la pregunta *"Has estado 14 min sin actividad."* → **Quitar 14 min** / **Mantener** (cada botón dice qué hace con el tiempo; nada de sí/no que se pueda leer al revés), **sin depender de las notificaciones ni interrumpir**:
  - El icono de la bandeja muestra un puntito y el tooltip dice *"¿Seguías estudiando?"* mientras la pregunta esté pendiente.
  - La pregunta espera en el panel hasta que lo abras. Rumor **nunca abre el panel solo ni quita el foco** a lo que estés haciendo.
  - Si las notificaciones están activadas, además se manda una discreta.
  - Si no contestas antes de terminar la sesión, el tiempo cuenta.
- **Campana en el panel** (decidido el 2026-12-21): junto al eslabón, apaga el aviso **solo para la sesión en curso**, para estudiar en papel sin tocar Ajustes. Normal y en gris: avisa; tachada y en el acento: no pregunta (la raya se dibuja al pulsarla). Al **terminar la sesión** (o al cambiar «Inactividad» en Ajustes) vuelve a avisar. Si se pulsa sin sesión, vale hasta que termine la siguiente.
  - Si la pregunta ya estaba esperando, tacharla la contesta: el tiempo **cuenta**.
  - **Solo sale con el aviso activado en Ajustes**: sin él no hay nada que apagar.
  - No toca los demás avisos (Pomodoro, temporizador y descanso de oídos).

**Al terminar una sesión**, se guarda en SQLite: inicio, fin, duración neta (sin pausas), modo, etiqueta el ruido con el que empezó y sus tramos de trabajo. **El tiempo cuenta en el día en que se estudió**, repartido por sus tramos si la sesión pasa de la medianoche (§4.3d). Una sesión en curso se guarda cada minuto, así que un cierre inesperado pierde como mucho un minuto. Al salir de Rumor la sesión se termina y se guarda. **Hoy** y **esta semana** se cuentan en hora local; la semana empieza el día que diga la configuración regional de Windows.

**Etiquetas** (opcionales): asignar la sesión a una asignatura o tema ("Cálculo", "EDA"…), elegida de una lista que creas en Ajustes. Si no las usas, no aparecen en ninguna parte.

**Avisos:** un **único ajuste para toda la app**, *"Avisos: Campana / Notificación / Las dos / Nada"*, que vale para el fin del temporizador de apagado, los cambios de fase del Pomodoro y el descanso de oídos. La **campana** es un **cuenco tibetano**: un *"bong"* suave con cola larga, **sintetizado en el momento** (parciales inarmónicos con caída exponencial, sin archivos de audio), a un volumen moderado que se mezcla encima del ruido sin cortarlo. Suena aunque el ruido esté en pausa.

**Descanso de oídos** (activado por defecto, desactivable): tras **X horas escuchando con cascos** (por defecto **3 h**, configurable) Rumor recuerda descansar con el aviso elegido. Cuenta solo el tiempo sonando por una salida de cascos; una pausa de **15 minutos o más** reinicia la cuenta. No para el ruido: solo avisa, una vez por tramo.

**Estadísticas:** en su propia ventana (§4.3d).

### 4.3c Módulos activables
- **Por defecto Rumor es solo ruido.** El cronómetro es un **"Modo estudio" opcional, desactivado por defecto**. Con él desactivado, **nada** del cronómetro aparece en el panel, la bandeja, el tooltip ni los atajos.
- Ajustes → **Estudio → Modo estudio** (sí/no) sustituye a la antigua sección "Módulos" (decidido el 2026-10-30): el ruido está siempre; el estudio se añade.
- **Desactivado:** el panel queda exactamente como el del ruido; el cronómetro no existe (ni su atajo ni su punto en la bandeja ni su tooltip).
- **Activado:** el ruido arriba (protagonista) y la tarjeta de Estudio debajo, compacta; el panel crece lo justo para ella.
- El **tooltip** se adapta: `Rumor · Rosa 40 % · Estudiando 1:23:45`. El icono lleva un punto **solo** mientras espera la pregunta «¿Seguías estudiando?» (§4.3b); con el cronómetro corriendo sin más, no hay punto (decidido el 2026-11-03).

### 4.3d Estadísticas de estudio
*Aprobada el 2026-11-05 con los ajustes de la segunda ronda de capturas (`docs/fotos/v0.2-estadisticas-entrega-1/ronda-2`) y los retoques de la tercera (`ronda-3`). Referencia visual: `docs/design/stats-mockup.html`.*

**Idea:** ver de un vistazo cuánto, cuándo y en qué estudias, con el mismo acabado que el resto de Rumor y **sin castigar el descanso**. Solo existe con el Modo estudio activado (§4.3c).

**Dónde:** una **ventana propia, "Estadísticas"**, como Ajustes: barra de título de Windows, Mica, una sola instancia, 820×720 px al abrirse (mínimo 560×480, siempre dentro de la pantalla), tema claro y oscuro. Se abre con un botón pequeño en la línea de totales de la tarjeta de Estudio del panel (*"Hoy 3 h 10 min · Semana 12 h 40 min"* y, a la derecha, un icono de barras con *"Estadísticas"*); el panel no cambia de alto y se cierra al abrirla, como con Ajustes.

**Cabecera:** título "Estadísticas", el periodo (*"27 oct – 2 nov"*) con flechas ‹ › para ir a periodos anteriores (› se apaga en el actual) y un segmentado con las pestañas **Semana** *(por defecto)* · **Mes** · **Año** · **Sesiones**. La ventana recuerda la última pestaña.

**Semana**
- **Total de la semana** grande, con la **comparación con la semana anterior** en una píldora (*"+18 % vs semana pasada"*: verde si sube, neutra si baja; nunca roja). En la semana en curso se compara **a la misma altura** (hasta el mismo día y hora de la anterior) y se dice al lado: *"hasta el jueves 20:44"*. Si la anterior, hasta ese punto, no llega a **30 min**, un porcentaje no significa nada: se da la diferencia en minutos (*"+25 min"*).
- Junto al total, el **anillo del objetivo semanal** (opcional, ver *Objetivo y racha*), con el porcentaje dentro y «de 12 h» debajo; se cierra al 100 % y sigue cerrado por encima.
- Debajo del total, **las últimas 8 semanas** en barras pequeñas (decidido el 2026-11-10): la que está en pantalla en el acento y las demás más suaves, con una **línea discontinua en «tu media»** (la media de las anteriores con estudio; hacen falta al menos 3). Al pasar el ratón o con el teclado, la semana y su total; **un clic lleva a esa semana**. Solo aparece cuando hay al menos dos semanas con estudio.
- Cuatro cifras: **media diaria** (entre los días transcurridos de la semana), **sesión media**, **sesiones** y **días con estudio**. Con objetivo semanal, la **racha** («3 semanas cumpliendo el objetivo») ocupa el sitio de *días con estudio* (decidido el 2026-11-10). El **ruido favorito** queda para la entrega del Año.
- **Horas por día:** barras verticales **apiladas por etiqueta**, en el orden de la leyenda, con:
  - **puntas redondeadas** arriba y base recta sobre el eje;
  - **2 px de separación** entre los tramos de cada etiqueta;
  - un **brillo lateral sutil** (gradiente horizontal: luz a la izquierda, un poco de sombra a la derecha) y una **sombra suave en la base**;
  - **línea discontinua del objetivo diario** (objetivo semanal ÷ 7) con su rótulo, solo si hay objetivo;
  - el día de hoy con la letra en negrita, y la cuadrícula en horas redondas con una **escala fija de al menos 6 h**, igual en todas las semanas para que las barras se puedan comparar al pasar de una a otra; solo crece si una semana la supera;
  - **al pasar el ratón** (o con el teclado: cada barra es enfocable), las demás barras se atenúan y sale una etiqueta flotante con el día, su total y el reparto por etiqueta. Con movimiento reducido, sin transiciones.
- **Por asignatura:** barras horizontales finas con nombre, tiempo y porcentaje, de más a menos; "Sin etiqueta" siempre al final. En Semana, cada una dice además **cuánto ha subido o bajado frente a la semana anterior** («▲ 40 min», «▼ 1 h 10 min»; a la misma altura en la semana en curso): verde si sube, gris si baja, nunca rojo, y nada si la diferencia no llega a 5 min. Si no usas etiquetas, esta tarjeta no aparece y las barras por día van en el color del acento.
- **Cuándo estudias más:** mapa de calor **hora × día** de las **últimas 8 semanas** hasta la mostrada (filas: días de la semana; columnas: de 6 a 23 h, una por hora, y una columna aparte **"noche"** para lo que cae entre las 23 y las 6 h), con 5 niveles de intensidad del acento, y debajo **"Tu mejor franja: 10 – 12 h"** (las 2 horas seguidas con más tiempo entre las 6 y las 23 h; la noche no es franja). Cada sesión va en la fila del día en que empezó, y su trabajo en las horas en que pasó de verdad. Sin al menos 5 sesiones y 5 h en esas semanas, la tarjeta no aparece.
- **Récords** (de todo el historial, sesiones terminadas): sesión más larga, mejor día, mejor semana y total histórico, cada uno con su fecha.
- **Así ha ido:** hasta 3 **frases automáticas**: las que **más se desvían de la media del propio usuario**, ordenadas por cuánto se desvían, con **un solo ▼ como mucho**: si hay candidatas neutras o positivas, van antes que un segundo descenso. Nunca repiten lo que ya está en pantalla (la píldora del %, el récord de sesión más larga, los días con estudio) y nunca salen con pocos datos (la semana necesita al menos 2 sesiones y 1 h). En la semana en curso todo se compara a la misma altura. Las candidatas:
  - una asignatura que baja o sube **dos semanas seguidas**, un 25 % o más cada vez, partiendo de al menos 1 h (*"Redes lleva dos semanas bajando"*). Solo con **semanas cerradas**: en la semana en curso se miran las tres anteriores, nunca la mitad que va de esta;
  - la semana frente a **tu semana media** de las 8 anteriores con estudio (al menos 4), si se aparta un 20 % o más. Como la píldora compara con la semana pasada, la frase dice su base: *"Llevas un 30 % más que tu media de las 6 semanas anteriores a estas alturas"* (en una semana pasada, *"Estudiaste un 30 % más que…"*);
  - la **duración de las sesiones** frente a la habitual (al menos 10 sesiones antes y 3 esta semana; un 20 % y 5 min de diferencia);
  - **el momento del día**: más por la mañana (< 14 h), por la tarde (< 20 h) o por la noche que de costumbre (25 puntos de diferencia);
  - **tu mejor día de la semana**, con al menos 4 semanas de historial (*"Los martes son tu mejor día"*), con menos peso porque cambia poco;
  - ruido (segunda entrega): *"Con ruido marrón tus sesiones duran un 20 % más que con blanco"*, solo con al menos 5 sesiones de cada color comparado y una diferencia de al menos un 15 %.
  - El tono siempre es positivo o neutro: un descenso se cuenta como dato, sin reproche. Marcadores: ▲ verde para lo que sube, ▼ caramelo para lo que baja y ● gris neutro para lo informativo; nunca rojo.

**Mes**
- **Calendario** del mes (semanas en filas y días en columnas, empezando el día que diga Windows), cada día **coloreado por intensidad** (5 niveles del acento, relativos al mejor día del mes) con su número; hoy, con contorno. Al pasar el ratón: fecha y total.
- **Total del mes** con **comparación con el mes anterior** (a la misma altura en el mes en curso: el mismo día, o el último si el mes anterior es más corto, y la misma hora; con el mismo umbral de 30 min), días con estudio (*"24 de 31"*, o de los días transcurridos en el mes en curso), media por día de estudio y mejor día.
- **Por asignatura** del mes, igual que en Semana.

**Año** *(segunda entrega)*
- **Mapa de cuadraditos tipo GitHub**: 53 columnas de semanas × 7 días, 5 niveles del acento y los meses rotulados arriba.
- **Evolución mensual**: 12 barras con el mismo estilo que las de Semana (sin apilar), con el total y la media del año.

**Sesiones**
- **Lista por días** (los más recientes arriba, con el total de cada día en su cabecera). Cada sesión muestra la hora de inicio y fin, la duración, la etiqueta (punto + nombre), el color de ruido si se guardó y una marca discreta "editada" o "añadida a mano".
- **Editar** una sesión, en la misma fila: corregir la **duración** o la **etiqueta**. El campo de duración lleva el formato a la vista (**"h:mm"** junto a la etiqueta y como texto de ayuda) y acepta también minutos sueltos (*"90"* = 1:30). Una sesión son sus **tramos de trabajo** (lo que hay entre pausas; sin pausas, un solo tramo del inicio al fin). Si acortas, se quitan minutos desde el final: primero del último tramo y, si no basta, del anterior. Si alargas, crece el último tramo, así que **el inicio nunca se mueve y solo cambia el fin**. Se valida igual que al añadir: no puede solaparse con otra sesión ni acabar en el futuro. El aviso de solape dice **con cuál**: *"Se solapa con la sesión de las 18:20"* (con el día delante si es de otro).
- **Borrar**, con "Deshacer" durante unos segundos en lugar de pedir confirmación (la sesión solo se marca; desaparece del todo al volver a abrir Rumor).
- **Añadir a mano** (*"+ Añadir sesión"*): fecha, hora de inicio, duración y etiqueta. No puede solaparse con otra sesión ni quedar en el futuro.
- **Exportar a CSV** (botón en esta pestaña): **todo el historial**, no solo lo visible, una fila por sesión con fecha, inicio y fin (hora local), duración (h:mm:ss), segundos, etiqueta, ruido, modo, si está editada o añadida a mano y si está en curso. Separador ",", UTF-8 con BOM y saltos CRLF, para que Excel en español lo abra bien.
- La sesión en curso aparece arriba como *"19:58 – ahora"* con la marca "En curso", y **no se puede editar ni borrar** hasta que termine.
- La lista se carga **por días** (14 cada vez, con "Ver más"), nunca el historial entero.

**Objetivo y racha** *(segunda entrega)*
- **Objetivo semanal** opcional (Ajustes → Estudio, desactivado por defecto; de 1 a 80 h). Sin objetivo no hay anillo, ni línea de objetivo diario, ni racha.
- **Racha por semanas, nunca por días:** cuántas semanas seguidas se ha cumplido el objetivo. La semana en curso suma en cuanto se cumple y no rompe la racha mientras no acabe. Descansar un día no castiga nada.
- **Ruido favorito:** el color con más tiempo de estudio en las últimas 4 semanas.

**Estados vacíos** (cuidados, nada de un simple "Sin datos"):
- **Sin ninguna sesión:** las barras de la semana dibujadas en fantasma (solo contorno) y el texto *"Aquí verás tus horas de estudio. Pulsa play en la tarjeta de Estudio del panel para empezar tu primera sesión."*
- **Semana o mes sin estudio, pero con historial:** las mismas barras en fantasma con *"Esta semana aún no has estudiado"* y *"Descansar también cuenta"*, un enlace a la última semana con datos y los récords visibles.
- Las pestañas Mes y Sesiones nunca parecen deshabilitadas; en Sesiones vacía está **"+ Añadir sesión"**, para cargar sesiones pasadas.
- **Pocos datos:** las tarjetas que los necesitan (mejor franja, frases) se ocultan en vez de mostrar cifras sin sentido.

**Datos y rendimiento**
- **Una sola agregación** (`study/stats.rs`, pura y testeada) alimenta el "Hoy" y "Semana" del panel, la ventana de Estadísticas y el CSV, así que siempre coinciden con la lista de sesiones. Editar, añadir, borrar o deshacer actualiza al momento todo lo que depende de esa sesión: semana, mes, panel, récords, mapa de calor y frases.
- **La sesión en curso, una sola regla** (decidido el 2026-11-05, tercera ronda): **suma como tiempo** en todo lo que es tiempo (el total, las barras, las asignaturas, la media diaria, la comparación, el mes y el "Hoy" del panel), así que el panel, la ventana y el CSV cuadran al segundo con lo que lleva trabajado. **No cuenta como sesión hasta que termina**: queda fuera del número de sesiones, la sesión media, los récords (incluido el mejor día del mes), las frases y "Cuándo estudias más".
- **El tiempo cuenta en el día local en que se estudió** (decidido el 2026-11-24; sustituye a «una sesión cuenta entera en el día en que empezó», del 2026-11-05): si una sesión cruza la medianoche, estudiando o en pausa toda la noche, su trabajo se reparte por sus tramos entre los días que toca. **La sesión en sí** (la lista, el número de sesiones, la sesión media y la más larga) sigue en el día en que empezó, así que en esas sesiones el total de la lista de un día puede no coincidir con su barra. Las fechas se guardan en UTC (milisegundos) y se agrupan en la hora local del sistema (Europe/Madrid en España): los días de cambio de hora tienen 23 o 25 horas y no se pierde nada.
- **"A la misma altura"**: las sesiones de la semana (o el mes) anterior que empezaron antes de ese punto, con el trabajo que llevaban hecho en ese instante.
- Migración 2 (reversible, `up` y `down`; **antes de migrar un historial existente se copia el archivo** a `study.sqlite3.v1.bak`): `sessions.noise`, `sessions.edited` (0 = no, 1 = editada, 2 = añadida a mano), `sessions.deleted_at` (borrado que aún se puede deshacer) e índice `sessions_by_start`. Las sesiones antiguas quedan con `noise = NULL`.
- **El ruido de una sesión es el del inicio** (decidido el 2026-11-05): el color que suena al empezar o, si está vinculada con el ruido, el que va a sonar con ella; `NULL` si se estudia en silencio. No se actualiza si cambias de color a mitad: es lo que eligió para ponerse a estudiar. **Se empieza a guardar en la primera entrega**, para que en la segunda ya haya datos para las frases.
- La ventana pide cada vista con un comando (`stats_week(offset)`, `stats_month(offset)`, `stats_sessions(before, days)`, `session_update`, `session_add`, `session_delete`, `session_restore`, `stats_export_csv`) y escucha `stats-changed` (al terminar, guardar cada minuto, editar, borrar o añadir una sesión) y `stats-context` (idioma, acento o Mica). Como siempre, el estado vive en Rust (regla 3).
- **Gráficas en SVG propio**, sin librerías. Todos los colores, radios, separaciones, opacidades y duraciones salen de `tokens.css` (tokens nuevos `--chart-*`, y `--tag-none` para "Sin etiqueta"); las etiquetas usan sus `--tag-*`, ya armonizados con el acento.
- Accesible: cada gráfica tiene un resumen en texto para lectores de pantalla y se puede recorrer con el teclado. **Contraste ≥ 4,5:1 en todo el texto** (decidido el 2026-11-05): el gris secundario de la app pasa a `#736863` en claro; los números del calendario van sobre niveles de intensidad que lo cumplen en claro y oscuro, y "Sin etiqueta" se distingue del fondo en los dos temas (≥ 3:1, como gráfico: `#988c87` en claro). La pestaña elegida lleva, además del fondo, una **raya corta del acento** (≥ 3:1 en claro y oscuro), porque el fondo solo no llega.

**Movimiento** (decidido el 2026-11-10): al llegar a una vista (otra pestaña, otra semana) las tarjetas entran con el fundido y el desplazamiento de 8 px del panel (180 ms), las barras suben desde el eje una tras otra (250 ms cada una, 15 ms entre ellas), el anillo se llena y el total cuenta hasta su valor (250 ms). Un refresco de la vista que ya está en pantalla (el guardado de cada minuto, una edición) cambia las cifras sin animar nada. El mapa de calor usa la misma etiqueta flotante que las barras. Con movimiento reducido, solo el fundido.

**Entregas**
1. **Primera:** la ventana, Semana (sin anillo, línea de objetivo, racha ni ruido favorito), Mes, Sesiones (editar, borrar, añadir y exportar a CSV), frases y estados vacíos; se empieza a guardar el ruido de cada sesión. La pestaña Año aún no aparece.
2. **Segunda** (2026-11-10): objetivo semanal con anillo y línea, racha por semanas, las últimas 8 semanas junto al total, la variación por asignatura y las entradas animadas.
3. **Tercera:** Año, ruido favorito y frases sobre el ruido.

### 4.4 Ajustes — sencillo por fuera, completo por dentro
El panel solo enseña lo que usas a diario. **Todo lo demás vive en Ajustes**, una ventana aparte (720×640 px al abrirse, como mínimo 520×440, y siempre dentro de la pantalla) con barra lateral de secciones. Cada opción tiene una línea de explicación debajo y un valor por defecto sensato: **nadie debería necesitar entrar para que la app funcione bien**.

| Sección | Opciones |
|---|---|
| **General** | Si se desconectan los cascos (§3.3): pausar *(por defecto)* / pausar y reanudar al reconectarlos / pausar con cualquier cambio de salida / seguir sonando · al bloquear el PC (§3.3) · **avisos**: campana / notificación / las dos *(por defecto)* / nada · **descanso de oídos**: desactivado / cada 2, 3 *(por defecto)* o 4 h · **modo mono** · al iniciar Rumor: no sonar *(por defecto)* / sonar siempre / como lo dejé · iniciar con Windows · reacción a otro audio (v0.2) |
| **Estudio** | **Modo estudio** (sí/no, desactivado por defecto). Solo con él activado: tiempos del Pomodoro (trabajo, descanso, descanso largo y bloques) · ruido en los descansos · vincular con el ruido · **objetivo semanal** (sin objetivo *(por defecto)* o de 1 a 80 h; §4.3d) · inactividad: desactivada / 10 / 15 / 20 / 30 min · etiquetas (crear, renombrar, colores) |
| **Atajos** | Alternar ruido (`Ctrl+Alt+P`) · subir y bajar volumen · siguiente color · abrir panel · cronómetro (`Ctrl+Alt+T`, solo con el Modo estudio) · acción del clic izquierdo en el icono. Se graban pulsando la combinación |
| **Apariencia** | Tema: sistema, claro u oscuro · acento: el del ruido *(por defecto)* o el del sistema · mostrar espectro · idioma |
| **Avanzado** | *Sonido:* color al iniciar · duración del fundido (0,2–3 s) · volumen máximo (el 100 % del slider equivale a ese máximo) · volumen de cada salida (§3.3) · ajuste fino de tono (v0.2). *Temporizador:* tiempos rápidos (25/50/90) · fundido final (unos 10 s). *Salida de audio:* dispositivo fijo · buffer · salida actual. *Ventana:* efecto Mica. *Mantenimiento:* exportar/importar ajustes (JSON) · registros · restablecer todo |
| **Acerca de** | Versión · enlace a GitHub · licencia · cómo reportar un fallo · **actualizaciones**: buscar (activado por defecto) y "Buscar ahora" / "Actualizar" (§7) |

- Los cambios se aplican **al instante**, sin botón de "Guardar".
- Decidido el 2026-10-29: el volumen máximo escala el slider; "empezar sonando" y "recordar el último estado" se funden en una sola opción; "empezar minimizado" se elimina (Rumor siempre arranca en la bandeja); el acento puede ser el del ruido o el del sistema.
- Decidido el 2026-10-30 (simplificación de Ajustes): de 11 secciones a 6. Se quitan "reducir animaciones" (manda el ajuste "Efectos de animación" de Windows), "tiempo restante en el tooltip" (se muestra siempre), "modo por defecto" del estudio (el panel recuerda el último) e "inicio de la semana" (se toma de la configuración regional de Windows: lunes en España). "Reanudar al reconectar" se junta con "si se desconectan los cascos"; "avisar al acabar" pasa al ajuste único de avisos.
- El **descanso de oídos** va en General y no en Estudio: protege los oídos de cualquiera que use cascos, tenga o no el Modo estudio activado.
- Idioma: **Español / English**, detectado del sistema (también en Ajustes → Apariencia).

### 4.5 Diseño visual

**Objetivo:** que dé **calma solo con verlo**. Sencillo a primera vista, fluido al usarlo y sin nada que sobre. Referencia de *sensación* (no de copia): la interfaz de Claude, con colores cálidos, mucho aire, tipografía limpia, una sola cosa importante en pantalla y animaciones suaves que nunca molestan.

**Principios**
1. **Una cosa protagonista por pantalla.** En el panel es el botón de play; todo lo demás es secundario y más discreto.
2. **Divulgación progresiva.** Lo diario está en el panel; lo avanzado, en Ajustes. Nunca al revés.
3. **Calidez, no frialdad.** Neutros con un toque cálido (nunca gris puro) y **un único acento a la vez**, que sigue al ruido (rosa polvo, caramelo tostado o gris perla azulado). Identidad propia, no un clon de nadie.
4. **El movimiento informa.** Cada animación explica algo (se abre, cambia o suena); ninguna es decorativa sin motivo.
5. **Nativo de Windows.** Debe sentirse parte de Windows 11, no una web metida en una ventana.

**Tokens** (en `src/styles/tokens.css`, ajustables durante la Fase 3)

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--bg` | `#FAF7F5` | `#1C1A19` | Fondo (sobre Mica si está activo) |
| `--surface` | `#FFFFFF` | `#262322` | Tarjetas y controles |
| `--ink` | `#2B2523` | `#F2ECE9` | Texto principal |
| `--muted` | `#857A76` | `#A39793` | Texto secundario |
| `--line` | `#ECE4E0` | `#38322F` | Bordes de 1 px |
| `--accent-pink` | `#C7647F` | `#E8899F` | Acento con ruido rosa (rosa polvo) |
| `--accent-brown` | `#B5733D` | `#E5A05E` | Acento con ruido marrón (caramelo tostado) |
| `--accent-white` | `#76859A` | `#AFBACB` | Acento con ruido blanco (gris perla azulado) |
| `--accent-*-soft` | `#F7E1E6` · `#F3E4D6` · `#E6EAF0` | `#3D2A2F` · `#3B2E23` · `#2B3038` | Halos, relleno del espectro y fondos de selección |

**El acento sigue al ruido** (2026-10-29): `--accent` y `--accent-soft` toman el par del ruido seleccionado y cambian con una transición de 300 ms (`--dur-accent`), sincronizada con la curva del espectro. Solo cambia el acento (play, halo, curva, selección, slider, foco); el texto queda neutro y el icono de la bandeja, monocromo. Contraste: ~3,5:1 sobre el fondo en claro (mínimo WCAG para elementos gráficos, 3:1) y ≥ 7:1 en oscuro; el texto sobre los tonos suaves supera 11:1. El rosa claro pasa de `#D4728C` a `#C7647F` porque el original daba 2,99:1. El marrón oscuro es `#E5A05E` (más saturado, 7,9:1), decidido el 2026-10-29.

- **Tipografía:** **Segoe UI Variable** (la del sistema en Windows 11; pesa 0 KB y queda nativa), con `system-ui` como respaldo. Números con `tabular-nums` para que la cuenta atrás no baile.
- **Escala:** 12 / 14 / 16 / 20 / 28 px. Espaciado en múltiplos de 4 px. Radio de 12 px en tarjetas y 999 px en el botón de play.
- **Sombras:** casi ninguna. La separación se hace con espacio y bordes de 1 px.

**Movimiento**
- **Abrir panel:** fundido y desplazamiento de 8 px hacia arriba en **180 ms** (`cubic-bezier(.2,.8,.2,1)`). Cerrar, en 120 ms.
- **Play:** el botón se transforma en pausa con un morph del icono, y aparece un **halo que "respira" muy lento** (ciclo de 4 s) mientras suena.
- **Cambiar de color:** el espectro se transforma suavemente hacia la nueva curva en lugar de saltar.
- **Hover y pulsación:** 120 ms. Nada tarda más de 250 ms salvo el halo.
- **`prefers-reduced-motion`** o "reducir animaciones" → sin halo ni desplazamientos, solo fundidos.

**Estados que hay que diseñar** (no solo el "feliz"): sonando · en pausa · temporizador activo · cascos desconectados (aviso discreto en el panel: "Pausado: se desconectaron los cascos") · sin dispositivo de audio · atajo ocupado.

---

## 5. Alcance de la beta (v0.1.0-beta)

✅ **Entra**
- Motor Rust: rosa, marrón y blanco; estéreo decorrelado; normalización; fundidos; crossfade.
- Detección del cambio de salida con **pausa al quitar los cascos** (configurable, §3.3).
- Ventana de **Ajustes** completa (§4.4) y **sistema de diseño** de §4.5.
- **Módulo Estudio** (§4.3b): cronómetro, Pomodoro configurable, totales de hoy y de la semana, vinculación con el ruido, inactividad opcional, etiquetas, avisos configurables, descanso de oídos y guardado en SQLite.
- Volumen por salida, pausa al bloquear el PC y modo mono (§3.3, §4.4).
- **Módulos activables** (§4.3c).
- Bandeja con dos estados, tooltip y clics.
- Panel con el diseño del prototipo, Mica, tema del sistema y cierre al perder el foco.
- Atajo global configurable.
- Temporizador con fundido de salida.
- Iniciar con Windows (opcional).
- Ajustes persistentes.
- **Instancia única** (`tauri-plugin-single-instance`): si se abre otra vez, se muestra el panel.
- ES/EN.
- Instalador NSIS (`.exe`) y `.msi` generados con **GitHub Actions** (`tauri-apps/tauri-action`) y publicados como **pre-release**.

❌ **Fuera de la beta** (va en ROADMAP.md)
- Firma de código, controles multimedia, ecualizador de tono, mezclador de sonidos, macOS y Linux.

---

## 6. Calidad y tests

- **Tests unitarios del DSP** (sin dispositivo de audio, renderizando a buffer):
  - La pendiente del rosa debe ser **−3 dB/octava ±0,5** entre 50 Hz y 10 kHz (FFT con `rustfft` en dev-deps, promediando unos 60 s de señal).
  - Marrón: **−6 dB/oct ±0,7**. Blanco: **0 ±0,5**.
  - Ningún NaN ni infinito tras 10 minutos simulados; pico < 1,0.
  - RMS ponderado entre colores con una diferencia **≤ 1 dB**.
  - Correlación entre los canales izquierdo y derecho **< 0,05**.
- `cargo clippy -- -D warnings` y `cargo fmt --check` limpios.
- Frontend: `tsc --noEmit` limpio.
- **Checklist manual** antes de cada release: `docs/QA.md` (quitar cascos con cable y Bluetooth con cada opción de §3.3, suspensión, atajo ocupado, tema claro y oscuro, escalado al 100/150/200 %, varios monitores, barra de tareas en otra posición).

---

## 7. Distribución

- **GitHub Releases** como canal principal; la beta va marcada como *pre-release*.
- **SmartScreen:** sin firmar, Windows mostrará "Windows protegió su PC". En la beta se documenta en el README ("Más información → Ejecutar de todas formas"). Opciones para la v1:
  - **SignPath Foundation**: firma gratuita para proyectos open source (requiere solicitud y aprobación).
  - Certificado de pago o Azure Trusted Signing (revisar si está disponible para particulares en España).
- **Después:** `winget` (manifiesto en `microsoft/winget-pkgs`) y quizá Microsoft Store.
- **Auto-actualización** (desde la 0.1.0-beta.2, decidido el 2026-11-05), con `tauri-plugin-updater`:
  - Busca versión nueva **30 s después de abrirse y cada 6 h**, activado por defecto (Ajustes → Acerca de lo desactiva). Es la única petición de red de Rumor y no envía nada del usuario.
  - Al encontrarla: **una notificación por versión** y, en el pie del panel, el botón **"Actualizar"** en lugar del texto del atajo (el panel no cambia de alto). También en Ajustes → Acerca de.
  - Un clic: descarga sin cortar el ruido, guarda la sesión de estudio y los ajustes, **funde el ruido**, instala en modo pasivo y **Rumor se vuelve a abrir solo**; si sonaba, sigue sonando, pero solo si la salida es la misma que antes (si se desenchufan los cascos durante la actualización, se queda en pausa: §3.3).
  - Los instaladores van **firmados con la clave del updater** (la privada en los secretos del repo, la pública en `tauri.conf.json`); sin firma válida no se instala nada.
  - El manifiesto `latest.json` vive en la rama `updater` (lo escribe el workflow de release), porque el enlace "latest release" de GitHub se salta las pre-releases.
  - Las compilaciones de desarrollo no buscan solas; solo con "Buscar ahora".

---

## 8. Repositorio

- **Licencia: MIT.**
- README con GIF de demo, el porqué (generado frente a comprimido), instalación, el aviso de SmartScreen y cómo compilar.
- `CONTRIBUTING.md`, plantillas de issues (bug y propuesta) y GitHub Discussions activado para el feedback de la beta.
- **Cero telemetría.** Es un argumento de venta: dilo en el README.

---

## 9. Decisiones

| # | Decisión | Elegido | Estado |
|---|---|---|---|
| 1 | Nombre | **Rumor** | Cerrada (2026-10-29) |
| 2 | Clic izquierdo por defecto | **Alternar** | Cerrada (2026-10-29) |
| 3 | Atajo por defecto | **`Ctrl+Alt+P`** | Cerrada (2026-10-29) |
| 4 | Espectro en el panel | **Sí** | Cerrada (2026-10-29) |
| 5 | Idioma del repo | **README en inglés con sección en español**; código y commits en inglés | Cerrada (2026-10-29) |
| 6 | Windows 10 | **Soportado** (sin Mica, color sólido) | Cerrada (2026-10-29) |
| 7 | Al desconectar los cascos | **Pausar si pasa a altavoces** | Cerrada (2026-10-29) |
| 8 | Modo de estudio por defecto | **Cronómetro** | Cerrada (2026-10-29) |
| 9 | Modo estudio y vinculación | **Modo estudio desactivado por defecto**; al activarlo, vinculado con el ruido en los dos sentidos | Cerrada (2026-10-30) |
| 10 | Icono de la app | **Tres barras de acento sobre tesela oscura con borde fino, con relieve suave** | Cerrada (2026-10-31; relieve, 2026-12-08) |
| 11 | Icono de la bandeja | **Animado solo al cambiar de estado** (~400 ms), quieto mientras suena | Cerrada (2026-10-31) |
| 12 | Auto-actualización | **Activada por defecto**, aviso en el panel + un clic (§7) | Cerrada (2026-11-05) |
| 13 | Separar ruido y estudio desde el panel | **Eslabón junto a «Estudio», solo para la sesión en curso**; al juntarlos de nuevo se igualan al momento (§4.3b) | Cerrada (2026-11-08) |
| 15 | Estadísticas, segunda entrega | **Objetivo semanal con anillo, línea diaria y racha por semanas; últimas 8 semanas junto al total; variación por asignatura; entradas animadas.** Año y ruido favorito, después (§4.3d) | Cerrada (2026-11-10) |
| 16 | Lluvia y otros ambientes | **Grabaciones reales CC0**, no sintetizadas; FLAC sin pérdida, tramos al azar con fundidos para que no se note el bucle; **se descargan al pulsarlos** (§3.5) | Cerrada (2026-11-18) |
| 14 | Mini reloj flotante | **Botón «sacar fuera» en el panel en vez de un ajuste**: sale solo cuando se pide y para esa sesión; apagado sin sesión; el mismo botón lo guarda; el ajuste antiguo se descarta (§4.3b) | Cerrada (2026-11-10) |
| 20 | Estudiar en papel con el aviso de inactividad activado | **Campana junto al eslabón que lo apaga solo para esa sesión**; el botón del mini reloj pasa a la derecha del todo (§4.3b) | Cerrada (2026-12-21) |
| 17 | Rumor en el móvil | **PWA en `rumor.marioyuste.com`** (web de Rumor en `/` y app en `/app/`), sin tiendas; primero una prueba en un iPhone real (§10) | Cerrada (2026-11-27) |
| 18 | Monetización | **Gratis y completo + «Rumor Plus» de pago único** con extras; **nunca anuncios**. Se diseña en la fase W4 (§10.5) | Cerrada (2026-11-27) |
| 19 | Audio en el móvil | **AudioWorklet → `<audio>`** y play/pausa gobernados por el sistema, sin `setActionHandler`; probado en un iPhone real (§10.3, `docs/web-spike.md`) | Cerrada (2026-11-27) |

---

## 10. Rumor en el móvil y en la web (decidido el 2026-11-27)

> La app de Windows sigue siendo el producto principal. Esto lo lleva a iPhone, iPad y Android **sin pasar por las tiendas** (99 €/año de Apple, 25 $ de Google), con el mismo motor de sonido.

### 10.1 Dos piezas en un mismo sitio
- **Dominio:** `rumor.marioyuste.com`, un proyecto propio de Cloudflare Pages desplegado desde este repo. Cuesta 0 € y tiene sus propios datos, separados de la web personal. Se publica sola (2026-12-15): `.github/workflows/deploy-site.yml` compila `main` y lo sube cuando cambia algo de lo que la web usa, tras cada versión nueva y a mano desde Actions; su clave de Cloudflare vive en el entorno `site` de GitHub, limitado a `main`.
- **`/`, la web de Rumor:** para informar. Qué es, por qué suena mejor y en qué dispositivos está.
- **`/app/`, la app para el móvil:** una PWA (`scope: /app/`) que se instala con «Añadir a pantalla de inicio».
- La página de marioyuste.com/proyectos/rumor/ sigue siendo el caso de estudio y enlaza aquí.
- **Ojo con mudarse de dominio:** el navegador guarda los datos (y la app instalada) atados a la dirección exacta. Cambiar de dominio los deja atrás, y por eso la app exporta e importa en JSON desde el primer día (§10.4).

### 10.2 La web de Rumor
- **Mismo sistema de diseño que la app** (§4.5, `tokens.css`, el icono y las fuentes), en HTML y TS sin framework, ligera y en ES/EN.
- **Letra:** dos, cada una con su papel. Los títulos, la marca, la portada, la barra y los botones van en **Instrument Sans** (Mario, 2026-12-15; sustituye a Bricolage Grotesque, del 2026-12-08, que no le acababa de gustar): es la voz de la web. El resto del texto, en la del sistema (Segoe UI Variable en Windows), que es la del panel metido en la página y la de los dibujos que imitan a la app o a Windows (la esfera, SmartScreen). La sirve la propia web (paquete `@fontsource-variable/instrument-sans`): no se pide nada a otros sitios (regla 8) y a la CSP le basta con `font-src 'self'`. Mientras carga, sale la del sistema.
- **Estilo (rediseño del 2026-12-08):** oscuro con luz, inspirado en Raycast, sobre un **grafito neutro, casi negro** (2026-12-15; sustituye al grafito morado del 2026-12-08: así el color lo pone la luz de la portada). Todo el fondo sale de un solo token, `--site-ink`, para poder aclararlo u oscurecerlo de una vez. **Dos temas** (Mario, 2026-12-08; sustituye a «siempre oscura», del mismo día): el oscuro y uno claro con el mismo estilo, en **tono papel** (2026-12-15, Mario: «el blanco es demasiado blanco nuclear»; antes, gris perla con tarjetas casi blancas): fondo cálido y apagado, tarjetas solo un poco más claras y ningún blanco puro en superficies grandes. Los textos pequeños de color se oscurecen para que se lean. Sigue al sistema hasta que se pulsa el botón de la barra (sol y luna), y la elección se guarda; `public/theme.js` lo pone antes de pintar para que no parpadee. El panel de la página cambia con ella. El logo es el icono de la app con la tesela oscura en el tema oscuro, y su versión clara (tesela blanca, barras en el acento fuerte del tema claro) en el claro. Mientras suena, las barras del logo de la barra de arriba laten con su tramo del sonido, como la luz de la portada.
- **Informativa y visual:** se recorre con el scroll y cuenta qué es Rumor, cómo está hecho y qué hace, con **visuales propios**, no capturas. Para escuchar en serio está `/app/`.
- **El panel de verdad, en un escritorio de Windows dibujado** (decidido el 2026-12-08, sustituye al «solo suena el icono» del 2026-11-27): el panel de la app compilado para el navegador (`npm run build:web` → `web/dist/`, servido como `/panel/` por `vite.site.config.ts`) va en un `<iframe>`, anclado sobre la bandeja de un monitor dibujado: pantalla en 16:10 con su marco, la luz de la portada como fondo de pantalla (2026-12-15: la misma, con su despegue al sonar, y los tres colores en el hueco que deja el panel; sustituye a las cintas inclinadas), dos iconos de escritorio y la barra de Windows 11 (Inicio, búsqueda, apps, bandeja y la hora y fecha de quien mira). El panel lleva **la tarjeta de Estudio** encendida (2026-12-15, `?study=1`), enlazada al ruido: al sonar, el cronómetro cuenta. Va a escala 0,72 para que quepa holgado; «Estadísticas» abre la ventana de ejemplo, y el botón del mini reloj no sale, porque en una web no hay dónde sacarlo. El monitor llega inclinado hacia atrás y se endereza al bajar; el panel sube desde la bandeja. La página ajusta el `<iframe>` a lo que mide el contenido del panel. Suena con el mismo motor WASM y salida por `<audio>` (variante 2 de `docs/web-spike.md`). Desde el `<iframe>`, el panel le cuenta a la página qué suena (`rumorState`) y su espectro (`rumorBands`), y la luz de la página le sigue (`hero.ts`). La página lo manda con `window.rumorControl` (`web-engine.ts`), llamado dentro del propio toque, que es lo único que deja iOS para arrancar el sonido; `player.ts` es lo único de la página que habla con él.
- **En el móvil, el panel va solo** (Mario, 2026-12-08: con el monitor «no se ve nada, no tiene ninguna utilidad»): hasta 640 px no hay monitor, barra ni iconos; el panel a su tamaño y sin la tarjeta de Estudio (2026-12-15: así cabe entero en la pantalla), con la luz de su color debajo y una nota con el icono de la bandeja: «En Windows vive junto al reloj».
- **Se escucha desde cualquier sitio** (2026-12-08): «Escúchalo ya» en la portada (que pasa a «Pausar»), las tarjetas de los colores (se tocan para que suene ese) y **el reproductor de abajo**, una cápsula de cristal con play, el nombre del ruido, cinco barritas que laten con el sonido y los tres colores. Aparece cuando ya ha sonado algo y el panel no se ve; en la portada, solo mientras suena, para que en pausa quede despejada (2026-12-15).
- **La luz que sigue al ratón** (2026-12-08): en las tarjetas, con ratón, una luz del color que suena sigue al puntero por dentro y enciende el borde. En pantallas táctiles se enciende la tarjeta que pasa por el centro de la pantalla, al bajar o al deslizar una fila.
- **Más movimiento** (Mario, 2026-12-08): los títulos y las tarjetas aparecen al bajar, subiendo un poco y encendiéndose, justo antes de asomar y sin desenfoque (2026-12-15: al bajar deprisa se veían huecos vacíos y textos borrosos); la raya de cada color está viva: en reposo la recorren tres olas lentas que se cruzan y, cuando suena su color, corren el doble de deprisa, crecen y además siguen al sonido, siempre como una curva suave (Mario: el temblor de la primera versión «es muy malo», y luego «más movimiento, aunque sea falso»). Con «reducir movimiento», todo quieto.
- **La barra de arriba:** el logo, cinco enlaces (Pruébalo, Los colores, El sonido, Cómo funciona, Preguntas), el tema, el idioma y «Descargar». Por debajo de 900 px los enlaces no caben y se quitan. Arriba del todo no tiene caja y se funde con la portada; al bajar se vuelve una cápsula de cristal, y un tubo de luz del color que suena se desliza hasta el enlace de la sección que se lee (`nav.ts`, 2026-12-15).
- **Detalles** (Mario, 2026-12-08):
  - **La pestaña que suena:** mientras suena, el título dice qué («▶ Ruido rosa · Rumor») y el icono de la pestaña mueve sus barras, para encontrarla entre muchas (`tab.ts`). El icono se dibuja como `data:` sin pedir nada a la red; por eso la CSP permite `img-src data:`.
  - **Atajos de teclado:** espacio para escuchar o pausar; 1, 2 y 3 para el rosa, el marrón y el blanco (la del color que suena lo para, como las tarjetas). Se anuncian en «Vive en tu bandeja», debajo de la frase (2026-12-15; antes, en la portada). No actúan si se está escribiendo, si hay un botón o un enlace enfocado, ni con Ctrl, Alt o Cmd.
  - **El reproductor de abajo** dice cuánto lleva sonando («Sonando 3:07»).
- **El móvil, rehecho** (2026-12-15; Mario: «está fatal hecha»). Sustituye a las filas que se deslizaban de lado, que cortaban las tarjetas y escondían la mitad. Hasta 640 px: la barra de arriba, pegada al borde; los títulos, a la izquierda; los tres colores, uno debajo de otro con el play a la izquierda; los ambientes, de dos en dos; las funciones, en lista con un dibujo pequeño (la primera y el Estudio, con el grande); y nada que haya que deslizar de lado.
- **La luz de la portada** (Mario, 2026-12-15; sustituye a los haces inclinados, que «llamaban demasiado la atención»): una luz con los tres colores del icono, fundidos de uno a otro, detrás de un **cristal acanalado** y hecha de **grano**, que es ruido. En las orillas se deshace en puntos. La dibuja un shader de WebGL 2 (`light.ts`); cómo se mueve lo decide `hero.ts`. **En reposo** está baja y a media luz, para no cansar, y tres olas lentas suben y bajan cada canal. **Sonando** se enciende el lado del color que suena, los otros quedan en brasa, las olas van más deprisa y cada canal sigue además a su parte del espectro (graves a la izquierda). Sigue un poco por debajo de la portada, apagándose, para que no haya un corte. En claro, tiñe el fondo en vez de sumarse a él. Con el ratón **encima de las barras** (y solo ahí) se levantan y se encienden un poco por donde pasa. Va a unos 60 fotogramas por segundo y fuera de la pantalla no se dibuja. **El despegue** (Mario, 2026-12-15: «me mola mucho»): en reposo las barras salen del suelo y, al sonar, se sueltan una tras otra desde el lado del color que suena hasta formar una onda que flota entre el texto y el final de la portada; al pausar, vuelven al suelo. **Al cargar la página** nacen como onda y, pasado algo más de un segundo, caen al suelo: es el gesto de entrada («¿qué ha pasado aquí?»). Con «reducir movimiento», quieta; sin WebGL 2, un degradado. Sus colores son los `--site-glow-*`.
- **Los textos** (2026-12-15): frases cortas, primero para qué sirve y luego cómo está hecho. Lo técnico (−3 dB por octava, muestras por segundo) va solo en «Cómo nace el ruido», y «sin anuncios, sin cuenta» no se repite en cada sección.
- **Lo que tiene, en este orden:**
  1. **Portada:** Rumor en una frase y la luz. Sin el panel, que va justo debajo. En el móvil, el texto arriba y los botones abajo, al alcance del pulgar; cuando sale el reproductor, le hacen sitio. En Windows, «Descargar para Windows» (lleva a «¿Dónde lo quieres?») y «Escúchalo ya»; en el móvil, «Escúchalo ya» y «Envíalo a tu PC» (el menú de compartir del móvil, sin pedir ningún dato; donde no hay, copia el enlace); en Mac y Linux, «Escúchalo ya». Ocupa la pantalla entera (al llegar solo se ve ella), con una señal abajo de que hay más (un botón redondo de cristal con una flecha, que le deja el sitio al reproductor cuando sale; no está en el móvil), y se desvanece al bajar. Para animar a darle al play (2026-12-15), «Escúchalo ya» respira con un halo hasta que suena por primera vez, y con el ratón encima las barras del color que va a sonar se encienden y empiezan a soltarse.
  2. **«Siempre a un clic»** (antes «Vive en tu bandeja»): el panel de verdad, que se puede tocar y suena.
  3. **Los tres colores:** una tarjeta por color, con su pendiente, a qué suena y para qué sirve. Se toca para escucharla (un círculo de su color en la esquina, lleno mientras suena). La del color que suena en el panel se enciende. Debajo, **«¿Cuál elijo?»** (2026-12-08): se elige para qué (estudiar → rosa, dormir → marrón, tapar conversaciones → marrón, oficina o cafetería → blanco, desconectar → rosa) y dice qué color probar, por qué y un botón para escucharlo. Al lado, una **escena animada** por uso, dibujada con el color del ruido (2026-12-21): un flexo y un libro, la luna con el sonido apagándose, voces que se desvanecen, una taza y un teclado, lluvia en la ventana. **El cuadro no cambia de tamaño** al cambiar de respuesta, y las escenas solo se mueven mientras se ven.
  4. **«Cómo nace el ruido»** (Mario, 2026-12-08, «la historia del sonido»): cinco pasos que se leen al bajar, junto a un dibujo que se queda quieto (en el móvil, arriba y bajito, con la onda y el espectro lado a lado, para no tapar los pasos). Arriba, la onda; abajo, su espectro con la pendiente («plano», «−3 dB por octava»…). Primero números al azar (palitos, con el valor del último); seguidos, ruido blanco; con un filtro, rosa; sumando, marrón; y nunca se repite. El dibujo usa el mismo cálculo que el motor (los coeficientes del rosa de Kellet y el marrón con fuga), más despacio para que se vea. Los tres colores tienen su «Escúchalo», y el último paso lleva un **contador en directo**: las muestras nuevas que ha sonado quien mira (segundos escuchados × muestras por segundo × dos oídos).
  5. **Ambientes**, con el título «¿Prefieres la lluvia?» (2026-12-08): una tarjeta por grabación, con su nombre, su pista y su lluvia dibujada (y relámpagos en las tormentas), sin créditos ni tamaños (Mario, 2026-12-08); debajo, los que vendrán (olas, fuego, viento). La lista sale sola del catálogo de la app (`ambients.rs`) y los nombres, de `src/i18n`; las dos cosas se leen al compilar. En el panel de la web los ambientes salen como «pronto»: el motor WASM solo hace ruido.
  6. **«¿Y por qué no un vídeo de YouTube?»** (Mario, 2026-12-08): una tabla de Rumor frente a un vídeo de ruido y una lista en streaming: si se repite, anuncios, sin internet, cuenta y calidad. Honesta: donde el vídeo gana (no pide cuenta), se dice. En el móvil, cara a cara: solo el vídeo y Rumor; la lista en streaming se queda para pantallas anchas.
  7. **Cómo funciona y funciones**, con el título «Hecho para olvidarte de él»: se calcula en el momento (frente al streaming muy comprimido y los bucles que se repiten, sin exagerar), nunca se repite, sin clics, la pausa al quitarse los cascos, el atajo, el temporizador, el Estudio, y sin anuncios, sin cuenta, sin telemetría y open source. Cada una con su visual propio.
  8. **«¿Dónde lo quieres?»:** un botón por dispositivo, y el del dispositivo del visitante sale marcado. Sale abierta (la primera, con sus pasos) la del visitante, salvo en el móvil: ahí se abre la de Windows, con «Envíatelo a tu PC» en vez del instalador, y la del móvil va justo debajo (empezar por «Próximamente» le decía que no era para él). En el móvil es compacta (2026-12-08): la abierta sin los pasos y las demás como filas de una línea:
     - **Windows** → una página de descarga propia (`/descargar/`): versión, requisitos, los pasos de SmartScreen (§7) ilustrados, el botón del instalador y un enlace a GitHub. La portada nunca descarga directamente.
     - **Navegador** → `/app/` («Abrir en el navegador», «Próximamente» hasta la W2).
     - **iPhone / iPad** → `/app/`, con instrucciones ilustradas de «Compartir → Añadir a pantalla de inicio».
     - **Android** → `/app/`, con el botón de instalar del navegador.
     - **Mac / Linux** → «Próximamente» (v1.0).
  9. **Preguntas** (2026-12-08): ocho, de una en una (al abrir una se cierra la otra): si ayuda a concentrarse, los oídos, la batería, sin internet, qué datos recoge, si es gratis, por qué avisa Windows y cuándo llega al móvil o al Mac. Cada una tiene su enlace (`#faq-privacidad`…), que la abre. Las respuestas dicen lo que hace la app de verdad: si la app cambia, se revisan (`docs/SURFACES.md`).
  10. **Pie** (2026-12-08; más corto desde el 2026-12-15, sin repetir los enlaces de la barra): Rumor en una frase y cuatro enlaces (el código, novedades, informar de un fallo y privacidad); debajo, quién lo hace, la licencia MIT, la versión publicada y «Volver arriba». Detrás, las barras de la portada casi apagadas, como despedida. No se repite el play antes del pie (Mario, 2026-12-15: «es demasiado»). Faltan las donaciones (Ko-fi o GitHub Sponsors, decidido el 2026-12-07), cuando exista la cuenta, y, más adelante, Rumor Plus.
- **La página de descarga** (2026-12-21): `/descargar/` y `/en/download/`. El botón del instalador con la versión y los requisitos; los tres pasos con lo que se ve en la pantalla en cada uno (el archivo bajado, los dos avisos de SmartScreen y el icono junto al reloj); y por qué fiarse (se compila en GitHub, a la vista). En el móvil, «Envíatelo a tu PC» en vez del instalador.
- **Versión inglesa estática** (2026-12-21) en `/en/`, generada en el build desde `i18n.ts` (`web/site-pages.ts`), con `hreflang`. El botón de idioma es un enlace a la misma página en el otro idioma, en la misma sección, y la elección se guarda. Quien llega a una página en español con el navegador en otro idioma y sin haber elegido pasa a la inglesa (`public/lang.js`); al revés, no: un enlace en inglés se ve en inglés.
- **Buscadores y redes** (2026-12-21): título, descripción, `canonical`, `og:*` y ficha de la app (JSON-LD) en cada página, `sitemap.xml` y `robots.txt`. La imagen al compartir es la portada de verdad, fotografiada por `scripts/gen-og-image.mjs`.
- **Una dirección que no existe** da un 404 de verdad, con su página («Aquí solo hay ruido»), en los dos idiomas.
- **Cabeceras** (2026-12-21, `public/_headers`): una CSP que solo deja cargar cosas de la propia web. `vite preview` manda las mismas, para probarla antes de publicar.

### 10.3 La app del móvil: sonido
- **El mismo DSP:** `web/src/lib.rs` incluye `noise.rs`, `smoothing.rs`, `bell.rs` y `analysis.rs` de la app. Cada mejora del sonido llega también a la web.
- **Lleva:** color, volumen, espectro, temporizador de apagado con fundido, y controles en la pantalla de bloqueo y en los cascos (Media Session).
- **No lleva:** bandeja, atajos, mini reloj, el pie de Windows ni el updater (el service worker se actualiza solo).
- **Diseño táctil:** zonas de 44 px o más, respeto del notch (`safe-area-inset`) y el tema del sistema.
- **Sin red una vez instalada:** el service worker guarda en caché todos los archivos (regla 8).
- **Salida por un `<audio>`** (decidido el 2026-11-27, tras la W0: `docs/web-spike.md`): AudioWorklet → `MediaStreamAudioDestinationNode` → `<audio>`. Si el AudioWorklet va directo a la salida, iOS lo apaga al bloquear la pantalla. Con el `<audio>`, en el iPhone sigue sonando bloqueado (15 min al 100 %) y con el interruptor de silencio. **Un bucle pregrabado no vale**, porque rompe la promesa de §1.
- **Play y pausa los gobierna el sistema:** Media Session solo lleva `metadata` (título e icono), sin `setActionHandler`. iOS pausa y reanuda el `<audio>` él mismo, y el motor lo sigue.
  - **Cascos fuera → pausa al instante** (§3.3), y **cascos dentro → vuelve solo**.
  - **Un vídeo o una llamada** lo pausan, y luego se reanuda a mano, como la música.
  - **El botón de la app** para el motor, espera su fundido de salida y después pausa el `<audio>`.

### 10.4 La app del móvil: Estudio
- **La misma lógica que en Windows:** `study/machine.rs` y `study/stats.rs` compilados a WASM, sin reescribirlos. En `wasm32` el `Instant` sale de `web_time`, porque `std::time::Instant::now()` no existe ahí.
- **Guardado en IndexedDB**, con el modelo de `db.rs` (sesiones, segmentos y etiquetas), y **exportar e importar en JSON**.
- **Avisos:** la campana con la app abierta. En iOS, con la pantalla bloqueada no hay avisos sin un servidor de *push*, y no se añade ninguno: se dice claro en la interfaz.

### 10.5 Rumor Plus (se diseña en la W4)
- **Lo gratis nunca empeora:** los tres ruidos, la calidad de sonido y el Estudio son siempre gratis.
- **Plus, de pago único:** extras como los ambientes, más colores o el resumen del año.
- **Cobro con un «merchant of record»** (Lemon Squeezy o Paddle), que se encarga del IVA europeo.
- **Licencia:** una clave firmada que se comprueba sin conexión y sin cuenta. A ser posible, la misma clave vale en Windows y en la web.
- Cuando se haga, hay que actualizar la regla 8 de `CLAUDE.md` (la compra se hace en la página del proveedor) y §1.
