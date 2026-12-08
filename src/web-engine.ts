// The panel on a web page (marioyuste.com) and the icon on Rumor's website:
// the browser plays through Rumor's own audio engine, compiled to WebAssembly
// (web/README.md). Only built with `npm run build:web` / `build:site`; the
// Tauri app never loads this file.

import engineUrl from "../web/target/wasm32-unknown-unknown/release/rumor_web.wasm?url";
import type { Backend, Color, PanelState } from "./api";

export interface WebEngine {
  setPlaying(playing: boolean): void;
  setColor(color: Color): void;
  setVolume(volume: number): void;
  onBands(cb: (bands: number[]) => void): void;
  /**
   * El sistema (iOS: cascos fuera, llamada, pantalla de bloqueo) pausó o
   * reanudó el sonido por su cuenta; quien use el motor debe reflejarlo.
   */
  onSystemPlaying(cb: (playing: boolean) => void): void;
  /** Tells the page around the panel what is going on. */
  publish(state: PanelState): void;
  /** Lets the page around the panel press the panel's buttons. */
  connect(backend: Backend): void;
}

/**
 * Los mandos que el panel deja en `window.rumorControl` cuando está metido en
 * una página del mismo sitio (ver `connect`).
 */
export interface RumorControl {
  /** Play o pausa. */
  toggle(): void;
  /** Que suene este color: si ya sonaba otro, cambia; si estaba parado, arranca. */
  playColor(color: Color): void;
  /** Muestras por segundo de cada oído (las de la tarjeta de sonido), o `null` si aún no ha sonado. */
  sampleRate(): number | null;
}

/** Lo que sale en la pantalla de bloqueo y en los controles multimedia del sistema. */
export interface WebEngineOptions {
  title?: string;
  /** Dirección de una imagen cuadrada (PNG) para la pantalla de bloqueo. */
  artwork?: string;
}

const NEXT_COLOR: Record<Color, Color> = { pink: "brown", brown: "white", white: "pink" };

const COLOR_INDEX: Record<Color, number> = { pink: 0, brown: 1, white: 2 };

// El worklet va en su propio archivo; `new URL(..., import.meta.url)` hace que
// Vite lo publique con hash junto al resto (y que la CSP pueda ser 'self').
const workletUrl = new URL("./rumor-worklet.js", import.meta.url);

export function createWebEngine(options: WebEngineOptions = {}): WebEngine {
  const bandListeners: ((bands: number[]) => void)[] = [];
  const systemListeners: ((playing: boolean) => void)[] = [];
  // Last value of each control, replayed once the engine is up.
  const pending: [string, unknown][] = [];
  let port: MessagePort | null = null;
  let context: AudioContext | null = null;
  /**
   * Salida por un elemento <audio> (variante 2 de docs/web-spike.md): para iOS
   * es un reproductor de música, así que suena con el interruptor de silencio
   * y con la pantalla bloqueada. Cadena: worklet → stream → <audio>.
   */
  let audio: HTMLAudioElement | null = null;
  let stream: MediaStreamAudioDestinationNode | null = null;
  let playing = false;

  const send = (key: string, value: unknown) => {
    if (port) port.postMessage([key, value]);
    else {
      const i = pending.findIndex(([k]) => k === key);
      if (i >= 0) pending.splice(i, 1);
      pending.push([key, value]);
    }
  };

  /**
   * Lo que tiene que pasar dentro del mismo toque: iOS solo deja arrancar el
   * sonido en el clic, así que el contexto, el stream y el <audio> (con su
   * play()) se crean ya, de forma síncrona. El motor llega un poco después
   * (start), y mientras tanto el <audio> reproduce silencio.
   */
  const open = () => {
    const ac = (context = new AudioContext());
    stream = ac.createMediaStreamDestination();
    const el = (audio = new Audio());
    el.srcObject = stream.stream;
    watch(el);
    showMetadata();
    void start(ac).catch((e) => console.error(e));
  };

  // Downloads and compiles the engine, then plugs it into the stream.
  const start = async (ac: AudioContext) => {
    const [bytes] = await Promise.all([
      fetch(engineUrl).then((r) => {
        if (!r.ok) throw new Error(`engine: HTTP ${r.status}`);
        return r.arrayBuffer();
      }),
      ac.resume(),
      ac.audioWorklet.addModule(workletUrl),
    ]);
    const node = new AudioWorkletNode(ac, "rumor", {
      outputChannelCount: [2],
      processorOptions: { bytes, seed: crypto.getRandomValues(new Uint32Array(1))[0] },
    });
    if (stream) node.connect(stream);
    // El worklet manda dos cosas: las bandas del espectro (un array) y el
    // aviso de que el fundido de salida terminó ({ silent }).
    node.port.onmessage = ({ data }) => {
      if (Array.isArray(data)) bandListeners.forEach((cb) => cb(data));
      else if (data?.silent === true && !playing) audio?.pause();
    };
    port = node.port;
    pending.splice(0).forEach((m) => node.port.postMessage(m));
  };

  /**
   * Media Session solo con los datos (título e imagen), y a propósito SIN
   * `setActionHandler` (docs/web-spike.md): así iOS pausa y reanuda el <audio>
   * él mismo, al instante, y el motor lo sigue por los eventos del elemento.
   */
  const showMetadata = () => {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: options.title ?? "Rumor",
      artwork: options.artwork ? [{ src: new URL(options.artwork, location.href).href, sizes: "512x512" }] : [],
    });
  };

  /** Si el sistema pausa o reanuda el <audio>, el motor le sigue (regla 10). */
  const watch = (el: HTMLAudioElement) => {
    el.addEventListener("pause", () => {
      if (!playing) return; // lo pausamos nosotros, tras el fundido
      playing = false;
      send("playing", false);
      systemListeners.forEach((cb) => cb(false));
    });
    el.addEventListener("play", () => {
      if (playing) return; // lo arrancamos nosotros
      playing = true;
      send("playing", true);
      systemListeners.forEach((cb) => cb(true));
    });
  };

  addEventListener("pagehide", () => void context?.close());
  // If audio was started from the page around the panel, some browsers keep
  // it suspended until a click lands in here.
  addEventListener("pointerdown", () => void context?.resume());

  const host = parent !== window ? parent : null;
  // El último estado que se le contó a la página: los mandos directos
  // (`connect`) lo necesitan al momento, sin esperar a `getState`.
  let current: PanelState | null = null;
  const publish = (s: PanelState) => {
    current = s;
    host?.postMessage(
      { rumorState: { playing: s.playing, color: s.color, volume: s.volume, study: s.study?.run ?? null } },
      location.origin,
    );
  };

  return {
    setPlaying(next) {
      if (next === playing && context) return;
      playing = next;
      if (next) {
        if (!context) open();
        else void context.resume();
        // Dentro del toque: iOS solo deja arrancar el <audio> aquí.
        audio?.play().catch((e) => console.error(e));
      }
      // Al parar, el motor hace su fundido; el <audio> se pausa cuando el
      // worklet avisa de que la salida ya es silencio (ver `start`).
      send("playing", next);
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = next ? "playing" : "paused";
    },
    setColor: (color) => send("color", COLOR_INDEX[color]),
    setVolume: (volume) => send("volume", volume),
    onBands: (cb) => bandListeners.push(cb),
    onSystemPlaying: (cb) => systemListeners.push(cb),
    publish,
    connect(backend) {
      if (!host) return;
      // Mandos directos para la página de alrededor (la web de Rumor: el
      // botón «Escúchalo ya», el reproductor de abajo y las tarjetas de los
      // colores). Como es del mismo sitio, los llama como funciones normales
      // dentro de su propio clic, y así el sonido arranca dentro del toque,
      // que es lo único que deja iOS. Un postMessage llegaría después, fuera
      // del toque. Las funciones de `backend` son `async`, pero llegan sin
      // esperar a nada hasta `emit`, que es quien arranca el <audio>.
      const control: RumorControl = {
        toggle: () => void backend.toggle(),
        playColor(color) {
          if (current?.color !== color || current.ambient) void backend.setColor(color);
          if (!current?.playing) void backend.toggle();
        },
        sampleRate: () => context?.sampleRate ?? null,
      };
      (window as Window & { rumorControl?: RumorControl }).rumorControl = control;
      addEventListener("message", async (e) => {
        if (e.origin !== location.origin || e.source !== host) return;
        const command = e.data?.rumorCommand;
        if (command === "toggle") await backend.toggle();
        else if (command === "studyToggle") await backend.studyToggle();
        else if (command === "nextColor") {
          const s = await backend.getState();
          if (s) await backend.setColor(NEXT_COLOR[s.color]);
        }
      });
      void backend.getState().then((s) => s && publish(s));
    },
  };
}
