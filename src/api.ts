// The panel's only link to Rust: commands out, events in (CLAUDE.md rule 3).
// Outside Tauri (a plain browser, for design work) a mock backend stands in.
import type { WebEngine } from "./web-engine";

export type Color = "pink" | "brown" | "white";
export type PauseReason =
  | "headphonesDisconnected"
  | "outputChanged"
  | "noOutput"
  | "suspended"
  | "locked";
export type Lang = "es" | "en";

/** One ambient (SPEC §3.5) and whether it is downloaded. */
export interface AmbientView {
  id: string;
  status: "missing" | "downloading" | "ready" | "failed" | "unavailable";
  /** 0..1 while downloading. */
  progress: number;
  /** Download size. */
  bytes: number;
}
export type StudyMode = "stopwatch" | "pomodoro";
export type StudyRun = "stopped" | "running" | "paused";
export type StudyPhase = "work" | "shortBreak" | "longBreak";

export interface Tag {
  id: number;
  name: string;
  /** A `--tag-*` token name. */
  color: string;
}

/** The study card (SPEC §4.3b); absent with "Modo estudio" off. */
export interface StudyView {
  run: StudyRun;
  mode: StudyMode;
  phase: StudyPhase;
  cycle: number;
  cycles: number;
  workedSecs: number;
  phaseLeftSecs: number | null;
  phaseSecs: number | null;
  /** A Pomodoro work block, as planned (shown before starting). */
  workSecs: number;
  /** When the session started (ms since the epoch), while there is one. */
  startedAt: number | null;
  todaySecs: number;
  weekSecs: number;
  tag: number | null;
  tags: Tag[];
  /** Minutes away while "¿Seguías estudiando?" waits. */
  idleMinutes: number | null;
}

export interface PanelState {
  playing: boolean;
  color: Color;
  /** The ambient playing instead of the noise, if any. */
  ambient: string | null;
  ambients: AmbientView[];
  /** Slider position in 0..1. */
  volume: number;
  timerMinutes: number;
  timerRemaining: number | null;
  pausedFor: PauseReason | null;
  output: { name: string; kind: "personal" | "public" } | null;
  shortcut: string | null;
  shortcutTaken: string | null;
  lang: Lang;
  mica: boolean;
  /** How the panel fits its screen: whole, with the compact spacing of a
   *  short screen, or cut to it and scrolling. */
  fit: "full" | "compact" | "scroll";
  timerPresets: [number, number, number];
  appearance: Appearance;
  systemAccent: string | null;
  study: StudyView | null;
  /** Noise and stopwatch go together (the study card's link button). */
  linked: boolean;
  /** La campana: true (tachada), se estudia en papel y no se pregunta por la inactividad.
   *  null si el aviso está apagado en Ajustes: el botón no sale. */
  paper: boolean | null;
  /** The mini clock is out (the study card's pop-out button). */
  miniOut: boolean;
  /** A newer version, once a check found one. */
  update: UpdateView | null;
}

export interface UpdateView {
  version: string;
  phase: "available" | "installing" | "failed";
}

export interface Appearance {
  theme: "system" | "light" | "dark";
  accent: "noise" | "system";
  mica: boolean;
  spectrum: boolean;
  language: "auto" | "es" | "en";
}

export interface Backend {
  getState(): Promise<PanelState | null>;
  toggle(): Promise<void>;
  setColor(color: Color): Promise<void>;
  /** Plays an ambient instead of the noise, downloading it first if needed. */
  setAmbient(id: string): Promise<void>;
  setVolume(volume: number): Promise<void>;
  setTimer(minutes: number): Promise<void>;
  studyToggle(): Promise<void>;
  studyFinish(): Promise<void>;
  studySetMode(mode: StudyMode): Promise<void>;
  studySetTag(tag: number | null): Promise<void>;
  studyResolveIdle(keep: boolean): Promise<void>;
  /** Noise and stopwatch together or apart, for this session only. */
  studySetLinked(linked: boolean): Promise<void>;
  /** Estudiar en papel, sin el aviso de inactividad, solo en esta sesión. */
  studySetPaper(paper: boolean): Promise<void>;
  /** Brings the mini clock out for the session in progress, or puts it away. */
  miniSetShown(shown: boolean): Promise<void>;
  hide(): Promise<void>;
  quit(): Promise<void>;
  openSettings(): Promise<void>;
  /** The Statistics window (SPEC §4.3d). */
  openStats(): Promise<void>;
  /** Downloads and installs the update; Rumor reopens on its own. */
  installUpdate(): Promise<void>;
  /** The page has rendered its first state. */
  ready(): Promise<void>;
  /** The first frame after being shown is on screen (timing). */
  painted(): Promise<void>;
  onState(cb: (s: PanelState) => void): void;
  /** 64 band levels in dB (power density), ~30 per second while visible. */
  onSpectrum(cb: (bands: number[]) => void): void;
  onTimerTick(cb: (remaining: number | null) => void): void;
  /** Once a second while visible, with "Modo estudio" on. */
  onStudyTick(cb: (study: StudyView) => void): void;
  onShown(cb: () => void): void;
  onHiding(cb: () => void): void;
}

export const BANDS = 64;
export const F_MIN = 20;
export const F_MAX = 20_000;

/** Centre frequency of each band, as in `audio/analysis.rs`. */
export const bandCentres = Array.from(
  { length: BANDS },
  (_, i) => F_MIN * (F_MAX / F_MIN) ** ((i + 0.5) / BANDS),
);

export const isTauri = "__TAURI_INTERNALS__" in window;

async function tauriBackend(): Promise<Backend> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const call = (cmd: string, args?: Record<string, unknown>) =>
    invoke<void>(cmd, args).catch((e) => console.error(cmd, e));
  return {
    getState: () => invoke<PanelState | null>("get_state"),
    toggle: () => call("toggle"),
    setColor: (color) => call("set_color", { color }),
    setAmbient: (id) => call("set_ambient", { id }),
    setVolume: (volume) => call("set_volume", { volume }),
    setTimer: (minutes) => call("set_timer", { minutes }),
    studyToggle: () => call("study_toggle"),
    studyFinish: () => call("study_finish"),
    studySetMode: (mode) => call("study_set_mode", { mode }),
    studySetTag: (tag) => call("study_set_tag", { tag }),
    studyResolveIdle: (keep) => call("study_resolve_idle", { keep }),
    studySetLinked: (linked) => call("study_set_linked", { linked }),
    studySetPaper: (paper) => call("study_set_paper", { paper }),
    miniSetShown: (shown) => call("mini_set_shown", { shown }),
    hide: () => call("hide_panel"),
    quit: () => call("quit"),
    openStats: () => call("open_stats"),
    installUpdate: () => call("update_install"),
    openSettings: () => call("open_settings"),
    ready: () => call("panel_ready"),
    painted: () => call("panel_painted"),
    onState: (cb) => void listen<PanelState>("state-changed", (e) => cb(e.payload)),
    onSpectrum: (cb) => void listen<number[]>("spectrum", (e) => cb(e.payload)),
    onTimerTick: (cb) =>
      void listen<{ remaining: number | null }>("timer-tick", (e) => cb(e.payload.remaining)),
    onStudyTick: (cb) => void listen<StudyView>("study-tick", (e) => cb(e.payload)),
    onShown: (cb) => void listen("panel-shown", () => cb()),
    onHiding: (cb) => void listen("panel-hiding", () => cb()),
  };
}

/**
 * Browser-only stand-in with a plausible spectrum, for design work. With an
 * `engine` (the web build), it plays through the real engine and shows its
 * spectrum.
 */
function mockBackend(engine?: WebEngine): Backend {
  const params = new URLSearchParams(location.search);
  const state: PanelState = {
    playing: params.get("playing") === "1",
    color: (params.get("color") as Color) ?? "pink",
    // ?ambient=rain plays one; the rest start ready, except the last (?get=1
    // shows them all to download).
    ambient: params.get("ambient"),
    ambients: [
      ["rain-soft", 31e6],
      ["rain", 78e6],
      ["storm", 62e6],
      ["downpour", 84e6],
    ].map(([id, bytes], i) => ({
      id: id as string,
      // En la web (con motor) los ambientes aún no suenan: el motor WASM solo
      // hace ruido. Salen como «pronto», sin poder elegirlos (SPEC §10.2).
      status: engine ? "unavailable" : params.get("get") || i === 3 ? "missing" : "ready",
      progress: 0,
      bytes: bytes as number,
    })),
    volume: 0.4,
    timerMinutes: Number(params.get("timer") ?? 0),
    timerRemaining: null,
    pausedFor: (params.get("paused") as PauseReason) ?? null,
    output: params.get("nooutput") ? null : { name: "Auriculares", kind: "personal" },
    shortcut: "Ctrl+Alt+P",
    shortcutTaken: params.get("taken") ? "Ctrl+Alt+P" : null,
    lang: (params.get("lang") as Lang) ?? (navigator.language.startsWith("es") ? "es" : "en"),
    mica: false,
    fit: (params.get("fit") as PanelState["fit"]) ?? "full",
    timerPresets: [25, 50, 90],
    appearance: {
      theme: "system",
      accent: params.get("accent") === "system" ? "system" : "noise",
      mica: true,
      spectrum: params.get("spectrum") !== "0",
      language: "auto",
    },
    systemAccent: params.get("accent") === "system" ? "#0078d4" : null,
    study: null,
    linked: params.get("linked") !== "0",
    // ?paper=0 enseña la campana y ?paper=1, tachada.
    paper: params.has("paper") ? params.get("paper") === "1" : null,
    miniOut: false,
    update: params.get("update")
      ? { version: "0.1.0-beta.4", phase: params.get("update") as UpdateView["phase"] }
      : null,
  };
  // ?study=1 shows the card; ?study=pomodoro, ?idle=14 and ?tags=1 vary it,
  // ?run=running|paused starts a session ?worked=<seconds> in, ?rest=1 in a break.
  const study: StudyView | null = params.get("study")
    ? {
        run: "stopped",
        mode: params.get("study") === "pomodoro" ? "pomodoro" : "stopwatch",
        phase: "work",
        cycle: 1,
        cycles: 4,
        workedSecs: 0,
        phaseLeftSecs: null,
        phaseSecs: null,
        workSecs: 25 * 60,
        startedAt: null,
        todaySecs: 3 * 3600 + 10 * 60,
        weekSecs: 12 * 3600 + 40 * 60,
        tag: null,
        tags: params.get("tags")
          ? [
              { id: 1, name: "Cálculo", color: "sky" },
              { id: 2, name: "EDA", color: "sage" },
              { id: 3, name: "Física", color: "amber" },
            ]
          : [],
        idleMinutes: params.get("idle") ? Number(params.get("idle")) : null,
      }
    : null;
  state.study = study;
  // On a web page the totals start at zero: the sample ones would read as real.
  if (engine && study) study.todaySecs = study.weekSecs = 0;
  let workSince = 0;
  let workedBefore = 0;
  const POMODORO = [25 * 60, 5 * 60];
  const studyTick = () => {
    if (!study) return;
    const now = Date.now();
    const running = study.run === "running" && study.phase === "work";
    study.workedSecs = workedBefore + (running ? Math.floor((now - workSince) / 1000) : 0);
    if (study.mode === "pomodoro" && study.run !== "stopped") {
      const total = POMODORO[study.phase === "work" ? 0 : 1];
      study.phaseSecs = total;
      study.phaseLeftSecs = Math.max(0, total - (study.workedSecs % total));
      study.cycle = Math.min(study.cycles, Math.floor(study.workedSecs / POMODORO[0]) + 1);
    } else {
      study.phaseSecs = study.phaseLeftSecs = null;
    }
  };
  // Same rule as timer.rs: choosing restarts, pausing freezes, playing continues.
  let deadline = 0;
  let frozen = 0;
  const arm = () => {
    frozen = 0;
    deadline = state.playing && state.timerMinutes ? Date.now() + state.timerMinutes * 60_000 : 0;
  };
  const onPlaying = () => {
    if (state.playing && state.timerMinutes && !deadline) {
      deadline = Date.now() + (frozen || state.timerMinutes * 60_000);
      frozen = 0;
    } else if (!state.playing && deadline) {
      frozen = Math.max(0, deadline - Date.now());
      deadline = 0;
    }
  };
  arm();
  const listeners = { state: [] as ((s: PanelState) => void)[], spectrum: [] as ((b: number[]) => void)[] };
  // Metido en otra página (la web de Rumor lo enseña dentro de un <iframe>),
  // el panel le cuenta qué suena y cómo, para que la luz de detrás le siga.
  // Solo a una página del mismo sitio (`location.origin`): a nadie más.
  const embedded = !!engine && parent !== window;
  const toPage = (message: object) => {
    if (embedded) parent.postMessage(message, location.origin);
  };
  const emit = () => {
    engine?.setColor(state.color);
    engine?.setVolume(state.volume);
    engine?.setPlaying(state.playing);
    engine?.publish(state);
    listeners.state.forEach((cb) => cb({ ...state }));
    toPage({ rumorState: { playing: state.playing, color: state.color } });
  };
  engine?.onBands((bands) => {
    listeners.spectrum.forEach((cb) => cb(bands));
    toPage({ rumorBands: bands });
  });
  const slopes: Record<Color, number> = { pink: -3, brown: -6, white: 0 };
  setInterval(() => {
    if (!state.playing || engine) return;
    const gain = 40 * Math.log10(Math.max(state.volume, 1e-3));
    const bands = bandCentres.map(
      (f) => -70 + gain + slopes[state.color] * Math.log2(f / 1000) + (Math.random() - 0.5) * 2,
    );
    listeners.spectrum.forEach((cb) => cb(bands));
  }, 33);
  setInterval(() => {
    const left = deadline ? deadline - Date.now() : frozen;
    state.timerRemaining = deadline || frozen ? Math.max(0, Math.ceil(left / 1000)) : null;
    studyTick();
    emit();
  }, 1000);
  // Linked by default (?linked=0 starts apart): noise and stopwatch play and
  // pause together.
  const studyRun = (run: StudyRun) => {
    if (!study || study.run === run) return;
    if (study.run === "stopped") study.startedAt = Date.now() - workedBefore * 1000;
    if (run === "stopped") study.startedAt = null;
    if (run === "running") workSince = Date.now();
    else {
      studyTick();
      workedBefore = run === "stopped" ? 0 : study.workedSecs;
      if (run === "stopped") study.todaySecs += study.workedSecs;
    }
    study.run = run;
    studyTick();
  };
  if (study && params.get("run")) {
    workedBefore = Number(params.get("worked") ?? 0);
    if (params.get("rest")) study.phase = "shortBreak";
    studyRun("running");
    if (params.get("run") === "paused") studyRun("paused");
  }
  const backend: Backend = {
    getState: async () => ({ ...state }),
    toggle: async () => {
      state.playing = !state.playing;
      state.pausedFor = null;
      onPlaying();
      if (state.linked) studyRun(state.playing ? "running" : "paused");
      emit();
    },
    setColor: async (c) => {
      state.color = c;
      state.ambient = null;
      emit();
    },
    setAmbient: async (id) => {
      const a = state.ambients.find((x) => x.id === id);
      if (!a) return;
      if (a.status === "ready") {
        state.ambient = id;
        emit();
        return;
      }
      if (a.status === "downloading") return;
      // A pretend download, two seconds long.
      a.status = "downloading";
      const started = Date.now();
      const step = setInterval(() => {
        a.progress = Math.min(1, (Date.now() - started) / 2000);
        if (a.progress >= 1) {
          clearInterval(step);
          a.status = "ready";
          state.ambient = id;
        }
        emit();
      }, 100);
    },
    setVolume: async (v) => {
      state.volume = v;
      emit();
    },
    setTimer: async (m) => {
      state.timerMinutes = m;
      arm();
      emit();
    },
    studyToggle: async () => {
      if (!study) return;
      const run = study.run === "running" ? "paused" : "running";
      studyRun(run);
      if (state.linked) {
        state.playing = run === "running";
        onPlaying();
      }
      emit();
    },
    studyFinish: async () => {
      const linked = state.linked;
      studyRun("stopped");
      if (linked) {
        state.playing = false;
        onPlaying();
      }
      state.linked = params.get("linked") !== "0";
      if (state.paper !== null) state.paper = false;
      state.miniOut = false;
      emit();
    },
    studySetMode: async (mode) => {
      if (study && study.run === "stopped") study.mode = mode;
      studyTick();
      emit();
    },
    studySetTag: async (tag) => {
      if (study) study.tag = tag;
      emit();
    },
    studySetLinked: async (linked) => {
      if (!study || state.linked === linked) return;
      state.linked = linked;
      // Joined: whichever runs starts the other.
      if (linked && study.run === "running" && !state.playing) {
        state.playing = true;
        onPlaying();
      } else if (linked && state.playing && study.run !== "running") {
        studyRun("running");
      }
      emit();
    },
    studySetPaper: async (paper) => {
      if (state.paper === null) return;
      state.paper = paper;
      // Como en Rust: si estaba preguntando, el tiempo se queda contado.
      if (paper && study) study.idleMinutes = null;
      emit();
    },
    miniSetShown: async (shown) => {
      state.miniOut = shown && !!study && study.run !== "stopped";
      emit();
    },
    studyResolveIdle: async (keep) => {
      if (study && study.idleMinutes && !keep) workedBefore = Math.max(0, workedBefore - study.idleMinutes * 60);
      if (study) study.idleMinutes = null;
      studyTick();
      emit();
    },
    hide: async () => {},
    quit: async () => {},
    // On a web page, the page around the panel opens Statistics (with the
    // same colour and theme) in a window of its own.
    openStats: async () => {
      if (engine && parent !== window) {
        const theme = document.documentElement.dataset.theme;
        parent.postMessage({ rumorOpen: "stats", color: state.color, theme, lang: state.lang }, location.origin);
      } else {
        window.open(`stats.html?color=${state.color}`, "_blank");
      }
    },
    installUpdate: async () => {
      if (state.update) state.update = { ...state.update, phase: "installing" };
      emit();
    },
    openSettings: async () => {},
    ready: async () => {},
    painted: async () => {},
    onState: (cb) => listeners.state.push(cb),
    onSpectrum: (cb) => listeners.spectrum.push(cb),
    onTimerTick: () => {},
    onStudyTick: () => {},
    onShown: (cb) => queueMicrotask(cb),
    onHiding: () => {},
  };
  engine?.connect(backend);
  // El sistema pausó o reanudó el sonido (cascos, pantalla de bloqueo): el
  // panel lo refleja como si se hubiera pulsado el botón, con el Estudio ligado.
  engine?.onSystemPlaying((playing) => {
    if (playing !== state.playing) void backend.toggle();
  });
  return backend;
}

// `npm run build:web` (mode "web") is the panel on marioyuste.com, with the
// engine compiled to WebAssembly. Vite drops this branch from the app build.
export const backend: Promise<Backend> = isTauri
  ? tauriBackend()
  : import.meta.env.MODE === "web"
    ? Promise.all([import("./web-engine"), import("./web-page")]).then(([m, page]) => {
        // El tema y los estilos del panel en una página web. Antes los ponía
        // createWebEngine(); ahora el motor también lo usa la web de Rumor,
        // que tiene su propio tema, así que se ponen aquí.
        page.webPage();
        return mockBackend(m.createWebEngine());
      })
    : Promise.resolve(mockBackend());
