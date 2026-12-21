# Ideas

Lista de ideas sin decidir. Lo que aparece aquí **no es un compromiso**: cuando una idea se decide, pasa a `SPEC.md` (qué es y cómo) y a `ROADMAP.md` (cuándo), y se borra de esta lista.

Apuntadas el 2026-12-08.

## 1. Mejorar Ajustes y Estadísticas ← prioridad

- **Estadísticas:** terminar la tercera entrega (SPEC §4.3d): pestaña Año (mapa de cuadraditos y 12 barras mensuales), ruido favorito y frases sobre el ruido.
- **Ajustes:** la revisión prevista en la v0.2 para «después del feedback de la beta». Se puede adelantar.
- **Por concretar:** qué se quiere mejorar exactamente, si el aspecto o lo que hacen. Una opción es una revisión crítica con capturas de las dos ventanas, en tema claro y oscuro, con lo que se mejoraría ordenado por impacto.

## 2. Más sonidos

- Ya en marcha: v0.3, «Ambientes» (SPEC §3.5). Falta publicar las cuatro lluvias (release `ambients-v1`); después, olas, fuego y viento.
- El principio no cambia: el ruido se genera; lo demás se graba (grabaciones reales, sin compresión y sin un bucle que se note).

## 3. Música desde el panel (Spotify y otros)

- **Con los controles multimedia de Windows** (`GlobalSystemMediaTransportControlsSessionManager`): Rumor lee en local lo que suena en cualquier app (Spotify, YouTube en el navegador…) y muestra título, artista y portada, con pausa, siguiente y anterior.
- **Sin red ni cuentas**, así que cumple la regla 8. La API web de Spotify se descarta: obliga a iniciar sesión, a usar la red y a tener Premium, y solo sirve para Spotify.
- Es lo contrario de lo planeado en la v0.2: allí Rumor aparece en el panel multimedia de Windows; aquí Rumor lee el de otras apps.
- **Por decidir:**
  - Una franja pequeña en el panel que solo aparezca cuando suena algo, desactivable en Ajustes.
  - Bajar el ruido mientras suena música, con rampa suave.

## 4. Tareas de estudio (un «Todoist» dentro)

- No una app de tareas general, sino **tareas unidas al Modo estudio**: eliges la tarea, estudias y Rumor apunta el tiempo que le dedicas. En Estadísticas se ve el tiempo por tarea.
- Parte del módulo Estudio (se desactiva con él, regla 12). Los datos van en la misma SQLite (`db.rs`).
- **Panel:** solo la tarea actual en la fila de Estudio. **Lista completa:** en una ventana propia, como Estadísticas.
- **Añadir sin IA:** un atajo global abre una casilla y se escribe «mañana repasar tema 3 #redes». Rumor entiende la fecha y la etiqueta él solo.
- **Con IA, un servidor MCP local** (`rumor-mcp.exe`, por stdin/stdout, sin puertos ni red):
  - Tres herramientas cortas: `add_tasks` (varias en una llamada), `list_tasks` y `complete_task`. Así gasta muy pocos tokens.
  - Sin herramienta para borrar.
- **Por decidir:**
  - ¿Solo tareas de estudio, o una lista general?
  - ¿Convive con Todoist? Si es así, sin sincronizar con él, por la regla 8.

## 5. Diseños de panel (modo pixel y otros)

- Viable porque todo sale de `tokens.css`: cada diseño es un juego de tokens activado con un atributo (`data-skin="pixel"`), igual que el tema claro y el oscuro.
- **Lo que pide el modo pixel además de los tokens:**
  - Una fuente pixel con licencia OFL incluida en la app (Silkscreen, Press Start 2P…).
  - Bordes rectos y sin sombras suaves.
  - El espectro y la esfera dibujados en bloques.
  - Fondo sólido en vez de Mica.
- **Lo difícil:** el escalado de Windows (125 % y 150 %) emborrona el pixel art. Hay que ajustar cada píxel a los píxeles reales de la pantalla y probarlo al 100, 150 y 200 %.
- **Alcance propuesto:** el panel y el mini reloj. Ajustes y Estadísticas siguen con el estilo normal.
- **Candidato a Rumor Plus** (SPEC §10.5): es puramente estético, así que lo gratis no pierde nada.
  - Idea: probarlo en vivo desde Ajustes → Apariencia antes de comprarlo.
  - Tiene que salir a la vez que Plus o después. Si saliera gratis y luego pasara a ser de pago, «lo gratis empeoraría».

## 6. Ilustraciones en vez del espectro

- **Dibujos movidos por el sonido real**, no un sustituto del análisis:
  - Marrón: olas lentas que siguen a los graves.
  - Rosa: viento entre hojas.
  - Blanco: lluvia fina o estática suave.
  - Ambientes: la lluvia y los relámpagos que ya dibuja la web, importados y no copiados (`docs/SURFACES.md`).
- En Ajustes → Apariencia, «mostrar espectro» pasaría a ser un selector: **Espectro / Ilustración / Nada**.
- Cada diseño de panel tendría su versión (en pixel, olas de bloques).
- **Riesgo:** que quede infantil. Tiene que ser sutil, con trazo fino, los colores del acento y movimiento suave.

## Pendiente de decidir

- **¿Los ambientes son gratis o de Plus?** La SPEC (§10.5) los pone como ejemplo de extra de Plus, pero la v0.3 los prepara para salir gratis. Opciones:
  - Gratis para siempre.
  - Unos gratis y otros Plus (por ejemplo, la lluvia suave gratis).
  - Esperar a Plus para publicarlos.
- **Rumor es MIT:** el código de lo que sea Plus estará en el repositorio público, y quien compile podrá activarlo. Hay que asumirlo conscientemente al diseñar Plus (fase W4).
