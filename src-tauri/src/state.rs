//! Shared `AppState` and the coordinator: every user action (tray, shortcut,
//! panel, Settings) goes through here, which updates the engine and the study
//! module and then everything that shows the state. Sound and Study never
//! call each other: the linking between them lives here (CLAUDE.md rule 12).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, RwLock, RwLockReadGuard};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

use crate::ambients::{self, AmbientView, Status};
use crate::audio::device_watch::{OutputKind, PauseReason, SystemEvent};
use crate::audio::engine::{AudioEngine, EngineConfig, EngineEvent};
use crate::audio::noise::{Controls, NoiseColor};
use crate::ear_break::EarBreak;
use crate::i18n::{Lang, Strings};
use crate::settings::{self, BreakNoise, LanguageChoice, Settings};
use crate::study::db::{DbError, SessionError, Tag};
use crate::study::machine::{Mode, Phase, Run};
use crate::study::stats::{CsvLabels, MonthView, SessionPage, WeekView};
use crate::study::{self, Study, StudyView};
use crate::timer::Timer;
use crate::update::{self, UpdateView};
use crate::{mini, panel, settings_window, shortcut, stats_window, tray};

/// Volume shortcuts move the slider by this much.
const VOLUME_STEP: f32 = 0.05;

/// What is playing, as the tray shows it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sound {
    pub color: NoiseColor,
    /// The ambient playing instead of the noise (its catalogue id).
    pub ambient: Option<&'static str>,
    /// Slider position in 0..=1.
    pub volume: f32,
}

/// The stopwatch, as the tray shows it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StudyBrief {
    pub run: Run,
    pub phase: Phase,
    pub worked_secs: u64,
    pub phase_left_secs: Option<u64>,
    /// "¿Seguías estudiando?" waits for an answer.
    pub idle_pending: bool,
}

/// Everything the tray needs to draw itself.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Snapshot {
    pub playing: bool,
    pub sound: Sound,
    pub paused_for: Option<PauseReason>,
    pub timer_remaining: Option<u64>,
    /// `None` with "Modo estudio" off.
    pub study: Option<StudyBrief>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputSummary {
    pub name: String,
    pub kind: OutputKind,
}

/// The full state the panel renders (`get_state`, `state-changed`).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelState {
    pub playing: bool,
    pub color: NoiseColor,
    /// The ambient playing instead of the noise, if any.
    pub ambient: Option<String>,
    /// Every ambient and whether it is downloaded.
    pub ambients: Vec<AmbientView>,
    pub volume: f32,
    pub timer_minutes: u32,
    pub timer_presets: [u32; 3],
    pub timer_remaining: Option<u64>,
    pub paused_for: Option<PauseReason>,
    pub output: Option<OutputSummary>,
    pub shortcut: Option<String>,
    /// The preferred shortcut, when another app owns it.
    pub shortcut_taken: Option<String>,
    pub lang: Lang,
    pub mica: bool,
    /// How the panel fits its screen: whole, compact or scrolling.
    pub fit: panel::Fit,
    pub appearance: settings::Appearance,
    /// Windows' accent colour, when Settings → Appearance asks for it.
    pub system_accent: Option<String>,
    /// The study card; `None` with "Modo estudio" off (SPEC §4.3c).
    pub study: Option<StudyView>,
    /// Noise and stopwatch go together (the study card's link button).
    pub linked: bool,
    /// La campana de la tarjeta de Estudio: `Some(true)`, se estudia en papel y
    /// no se pregunta por la inactividad. `None` si ese aviso está apagado en
    /// Ajustes: entonces el botón no sale, porque no habría nada que callar.
    pub paper: Option<bool>,
    /// The mini clock is out (the study card's pop-out button).
    pub mini_out: bool,
    /// A newer version, once a check found one.
    pub update: Option<UpdateView>,
}

/// What the coordinator did on its own, to undo it at the right moment.
#[derive(Debug, Default)]
struct Link {
    /// A Pomodoro break ("Pausar") paused the noise; the next work block
    /// plays it again.
    noise_paused_for_break: bool,
    /// Locking the PC paused the stopwatch; unlocking continues it.
    study_paused_by_lock: bool,
    /// An update interrupted the noise on this output: play again once the
    /// engine opens it, and only there.
    resume_on: Option<String>,
    /// The panel's link button chose differently from Settings for this
    /// session: `Some(false)` keeps noise and stopwatch apart, `Some(true)`
    /// joins them. Gone when the session ends or the setting changes.
    session_link: Option<bool>,
    /// Esta sesión es en papel (el botón de la campana): no se vigila la
    /// inactividad. Se olvida al terminar la sesión o al cambiar el ajuste.
    paper: bool,
}

pub struct AppState {
    pub engine: AudioEngine,
    strings: RwLock<Strings>,
    lang: Mutex<Lang>,
    settings: Mutex<Settings>,
    timer: Mutex<Timer>,
    study: Mutex<Study>,
    link: Mutex<Link>,
    ears: Mutex<EarBreak>,
    downloads: Mutex<Downloads>,
}

/// Ambient downloads in flight and the last ones that failed.
#[derive(Debug, Default)]
struct Downloads {
    /// Where ambients are kept; `None` if there is no data folder.
    dir: Option<PathBuf>,
    /// Progress (0..=1) of each download in flight.
    active: HashMap<&'static str, f32>,
    failed: Vec<&'static str>,
    /// The ambient the user picked last: a download that finishes plays only
    /// if it is still this one.
    wanted: Option<&'static str>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The link in force: this session's choice, or else the setting.
fn resolve_link(setting: bool, session: Option<bool>) -> bool {
    session.unwrap_or(setting)
}

/// What to remember after the link button asks for `linked`: nothing when
/// it matches the setting, so the setting is back in charge.
fn session_choice(setting: bool, linked: bool) -> Option<bool> {
    (linked != setting).then_some(linked)
}

/// Cuánto rato sin tocar el PC hace falta para preguntar, o `None` si no hay
/// que vigilar: el ajuste está a 0 o la sesión es en papel. (`Option` es como
/// `std::optional` en C++.)
fn idle_after(minutes: u32, paper: bool) -> Option<Duration> {
    (minutes > 0 && !paper).then(|| Duration::from_secs(u64::from(minutes) * 60))
}

fn resolve_lang(choice: LanguageChoice) -> Lang {
    match choice {
        LanguageChoice::Auto => Lang::system(),
        LanguageChoice::Es => Lang::Es,
        LanguageChoice::En => Lang::En,
    }
}

fn engine_config(s: &Settings) -> EngineConfig {
    EngineConfig {
        on_output_change: s.playback.on_output_change,
        resume_on_reconnect: s.playback.resume_on_reconnect,
        on_lock: s.playback.on_lock,
        output_device: s.advanced.output_device.clone(),
        buffer_ms: s.advanced.buffer.millis(),
    }
}

impl AppState {
    pub fn strings(&self) -> RwLockReadGuard<'_, Strings> {
        self.strings.read().unwrap_or_else(|e| e.into_inner())
    }

    pub fn lang(&self) -> Lang {
        *lock(&self.lang)
    }

    pub fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }

    fn study_on(&self) -> bool {
        lock(&self.settings).study.enabled
    }

    /// Noise and stopwatch play and pause together: what Settings says,
    /// unless the panel's link button changed it for this session.
    fn linked(&self) -> bool {
        let session = lock(&self.link).session_link;
        let s = lock(&self.settings);
        s.study.enabled && resolve_link(s.study.link_noise, session)
    }

    /// El estado del botón de la campana; `None` si no tiene que salir.
    fn paper(&self) -> Option<bool> {
        let paper = lock(&self.link).paper;
        let s = lock(&self.settings);
        (s.study.enabled && s.study.idle_minutes > 0).then_some(paper)
    }

    pub fn snapshot(&self) -> Snapshot {
        let now = Instant::now();
        let (sound, study_on) = {
            let settings = lock(&self.settings);
            (
                Sound {
                    color: settings.last.color,
                    ambient: settings
                        .last
                        .ambient
                        .as_deref()
                        .and_then(ambients::find)
                        .map(|a| a.id),
                    volume: settings.last.volume,
                },
                settings.study.enabled,
            )
        };
        let study = study_on.then(|| {
            let st = lock(&self.study);
            StudyBrief {
                run: st.run(),
                phase: st.phase(),
                worked_secs: st.worked(now).as_secs(),
                phase_left_secs: st.phase_left_secs(now),
                idle_pending: st.idle_pending(),
            }
        });
        Snapshot {
            playing: self.engine.is_playing(),
            sound,
            paused_for: self.engine.paused_for(),
            timer_remaining: lock(&self.timer).remaining_secs(now),
            study,
        }
    }

    fn ambient_views(&self) -> Vec<AmbientView> {
        let d = lock(&self.downloads);
        ambients::CATALOG
            .iter()
            .map(|a| {
                let (status, progress) = if let Some(p) = d.active.get(a.id) {
                    (Status::Downloading, *p)
                } else if a.bytes == 0 {
                    (Status::Unavailable, 0.0)
                } else if d
                    .dir
                    .as_deref()
                    .is_some_and(|dir| ambients::is_ready(dir, a))
                {
                    (Status::Ready, 1.0)
                } else if d.failed.contains(&a.id) {
                    (Status::Failed, 0.0)
                } else {
                    (Status::Missing, 0.0)
                };
                AmbientView {
                    id: a.id,
                    status,
                    progress,
                    bytes: a.bytes,
                }
            })
            .collect()
    }

    /// The label a study session keeps (SPEC §4.3d): the ambient's id, or
    /// the noise colour.
    fn sound_label(&self) -> &'static str {
        let s = lock(&self.settings);
        s.last
            .ambient
            .as_deref()
            .and_then(ambients::find)
            .map_or(s.last.color.name(), |a| a.id)
    }

    fn study_view(&self) -> Option<StudyView> {
        self.study_on()
            .then(|| lock(&self.study).view(Instant::now()))
    }
}

pub fn panel_state(app: &AppHandle) -> Option<PanelState> {
    let state = app.try_state::<AppState>()?;
    let snapshot = state.snapshot();
    let settings = state.settings();
    Some(PanelState {
        playing: snapshot.playing,
        color: snapshot.sound.color,
        ambient: settings.last.ambient.clone(),
        ambients: state.ambient_views(),
        volume: snapshot.sound.volume,
        timer_minutes: lock(&state.timer).minutes(),
        timer_presets: settings.timer.presets,
        timer_remaining: snapshot.timer_remaining,
        paused_for: snapshot.paused_for,
        output: state.engine.output().map(|o| OutputSummary {
            name: o.endpoint.name,
            kind: o.endpoint.kind,
        }),
        shortcut: shortcut::label(app, settings::ShortcutAction::Toggle),
        shortcut_taken: shortcut::preferred_taken(app),
        lang: state.lang(),
        mica: panel::uses_mica(app),
        fit: panel::fit_of(app),
        system_accent: (settings.appearance.accent == settings::AccentChoice::System)
            .then(crate::taskbar::system_accent)
            .flatten(),
        appearance: settings.appearance,
        study: state.study_view(),
        linked: state.linked(),
        paper: state.paper(),
        mini_out: mini::is_out(app),
        update: update::view(app),
    })
}

/// The study card's live numbers (`study-tick`, `study_totals`).
pub fn study_view(app: &AppHandle) -> Option<StudyView> {
    app.try_state::<AppState>()?.study_view()
}

pub fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let mut settings = settings::load(app);
    let color = settings.start_color();
    settings.last.color = color;
    let playing = settings.start_playing();
    let resume_on = settings.last.resume_after_update.take();
    let fade = settings.sound.fade_ms as f32;
    let lang = resolve_lang(settings.appearance.language);

    let events = app.clone();
    let spectrum = app.clone();
    let engine = AudioEngine::start(
        Controls {
            playing,
            color,
            volume: settings.effective_volume(settings.last.volume),
            fade_in_ms: fade,
            fade_out_ms: fade,
            mono: settings.sound.mono,
            ..Controls::default()
        },
        engine_config(&settings),
        move |event| on_engine_event(&events, event),
        move |bands| panel::emit_spectrum(&spectrum, &bands),
    )?;
    let mut timer = Timer::default();
    timer.set(settings.last.timer_minutes, playing, Instant::now());
    let data_dir = settings::dev_data_dir().or_else(|| {
        app.path()
            .app_data_dir()
            .map_err(|e| log::error!("no data folder for the study history: {e}"))
            .ok()
    });
    let study = Study::open(
        data_dir.as_deref(),
        settings.last.study_mode,
        settings.study.plan(),
        settings.last.study_tag,
    );
    let ambients_dir = data_dir.as_ref().map(|d| d.join("ambients"));
    // The ambient from last time, if its file is still there.
    let ambient = settings
        .last
        .ambient
        .as_deref()
        .and_then(ambients::find)
        .zip(ambients_dir.as_deref())
        .filter(|(a, dir)| ambients::is_ready(dir, a))
        .map(|(a, dir)| (a.id, ambients::path(dir, a)));
    settings.last.ambient = ambient.as_ref().map(|(id, _)| (*id).to_owned());
    if let Some((_, path)) = ambient {
        engine.set_ambient(Some(path));
    }
    let welcome = !settings.onboarded;
    settings.onboarded = true;
    settings::save(app, &settings);
    let launch_at_login = settings.startup.launch_at_login;

    app.manage(AppState {
        engine,
        strings: RwLock::new(Strings::new(lang)),
        lang: Mutex::new(lang),
        settings: Mutex::new(settings),
        timer: Mutex::new(timer),
        study: Mutex::new(study),
        link: Mutex::new(Link {
            resume_on,
            ..Link::default()
        }),
        ears: Mutex::new(EarBreak::default()),
        downloads: Mutex::new(Downloads {
            dir: ambients_dir,
            ..Downloads::default()
        }),
    });
    // Shortcuts first, so the tray and panel can show them.
    shortcut::register_all(app);
    tray::create(app)?;
    panel::init(app);
    mini::init(app);
    sync_autostart(app, launch_at_login);
    start_ticker(app);
    update::start(app);
    if let Some(output) = app.state::<AppState>().engine.output() {
        resume_after_update(app, &output.endpoint.id);
    }
    if welcome {
        let state = app.state::<AppState>();
        let strings = state.strings();
        notify(app, "Rumor", strings.get("welcome"));
    }
    #[cfg(debug_assertions)]
    dev_overrides(app);
    Ok(())
}

/// Development knobs for screenshots, debug builds only:
/// `RUMOR_DEV_SILENT=1` renders and analyses but sends silence to the device,
/// `RUMOR_DEV_PLAY=1` starts playing, `RUMOR_DEV_TIMER=<minutes>` arms the timer.
#[cfg(debug_assertions)]
fn dev_overrides(app: &AppHandle) {
    let state = app.state::<AppState>();
    if std::env::var("RUMOR_DEV_SILENT").is_ok_and(|v| v == "1") {
        state.engine.set_output_muted(true);
    }
    if let Some(minutes) = std::env::var("RUMOR_DEV_TIMER")
        .ok()
        .and_then(|v| v.parse().ok())
    {
        set_timer(app, minutes);
    }
    if std::env::var("RUMOR_DEV_PLAY").is_ok_and(|v| v == "1") {
        set_playing(app, true);
    }
}

/// Keeps the Windows "Run" entry in line with the setting (re-registered on
/// every start, so it follows the executable if it moved).
fn sync_autostart(app: &AppHandle, enabled: bool) {
    let manager = app.autolaunch();
    let result = if enabled {
        manager.enable()
    } else if manager.is_enabled().unwrap_or(false) {
        manager.disable()
    } else {
        Ok(())
    };
    if let Err(e) = result {
        log::warn!("launch at login: {e}");
    }
}

/// Runs on the engine's control thread.
fn on_engine_event(app: &AppHandle, event: EngineEvent) {
    let Some(state) = app.try_state::<AppState>() else {
        // Setup hasn't managed the state yet; it refreshes everything itself.
        return;
    };
    match &event {
        EngineEvent::StreamError(e) => log::warn!("engine: {e}"),
        EngineEvent::AutoPaused(_) => {
            lock(&state.timer).on_playing(false, Instant::now());
            remember(app, |last| last.was_playing = false);
            // Headphones out, PC locked or asleep: the stopwatch stops too.
            if state.linked() {
                study_pause_only(app);
            }
        }
        EngineEvent::AutoResumed => {
            lock(&state.timer).on_playing(true, Instant::now());
            remember(app, |last| last.was_playing = true);
            // Continues a paused session; never starts a new one by itself.
            if state.linked() && lock(&state.study).run() == Run::Paused {
                study_start_only(app);
            }
        }
        EngineEvent::OutputChanged(output) => {
            if let Some(output) = output {
                apply_output_volume(app, &output.endpoint.id);
                resume_after_update(app, &output.endpoint.id);
            }
            settings_window::emit_changed(app);
        }
        EngineEvent::Session(event) => on_session(app, *event),
    }
    refresh(app);
}

/// Locked or asleep time never counts as study (SPEC §4.3b), linked or not.
fn on_session(app: &AppHandle, event: SystemEvent) {
    let state = app.state::<AppState>();
    if !state.study_on() {
        return;
    }
    match event {
        SystemEvent::Locked | SystemEvent::Suspending => {
            if lock(&state.study).run() == Run::Running {
                study_pause_only(app);
                // After sleep it stays paused, like the noise.
                lock(&state.link).study_paused_by_lock = event == SystemEvent::Locked;
            }
        }
        SystemEvent::Unlocked => {
            let by_lock = std::mem::take(&mut lock(&state.link).study_paused_by_lock);
            // Linked, it follows the noise: if the noise stayed paused (not
            // on headphones any more), so does the stopwatch.
            let follow = !state.linked() || state.engine.is_playing();
            if by_lock && follow && lock(&state.study).run() == Run::Paused {
                study_start_only(app);
            }
        }
        SystemEvent::Resumed | SystemEvent::OutputChanged => {}
    }
}

/// Volume per output (SPEC §3.3): a device keeps its own volume; one never
/// used before starts at the current volume.
fn apply_output_volume(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    let settings = state.settings();
    if !settings.sound.per_output_volume {
        return;
    }
    match settings.last.output_volumes.get(id).copied() {
        Some(saved) if saved != settings.last.volume => {
            log::info!("volume for this output: {:.0} %", saved * 100.0);
            // The engine's volume smoothing makes this a soft change.
            state.engine.set_volume(settings.effective_volume(saved));
            remember(app, |last| last.volume = saved);
        }
        Some(_) => {}
        None => {
            let id = id.to_owned();
            remember(app, |last| {
                last.output_volumes.insert(id, last.volume);
            });
        }
    }
}

/// Updates and stores what Rumor remembers between runs.
fn remember(app: &AppHandle, f: impl FnOnce(&mut settings::LastSession)) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let mut current = lock(&state.settings);
    f(&mut current.last);
    settings::save(app, &current);
}

/// Pushes the current state to everything that displays it.
pub fn refresh(app: &AppHandle) {
    tray::refresh(app);
    panel::emit_state(app);
    mini::sync(app);
    mini::emit_state(app);
    stats_window::emit_context(app);
}

/// The mini clock was dragged here.
pub fn remember_mini_position(app: &AppHandle, at: [i32; 2]) {
    remember(app, |last| last.mini_position = Some(at));
}

// ---- Noise ---------------------------------------------------------------------

/// Plays or pauses the noise, without touching the stopwatch.
fn noise_only(app: &AppHandle, playing: bool) {
    let state = app.state::<AppState>();
    // A user stop always uses the normal fade, even right after a timer end.
    state
        .engine
        .set_fade_out_ms(state.settings().sound.fade_ms as f32);
    state.engine.set_playing(playing);
    lock(&state.timer).on_playing(playing, Instant::now());
    remember(app, |last| last.was_playing = playing);
}

/// The noise changed by the user's hand: a linked stopwatch follows.
fn link_noise_to_study(app: &AppHandle, playing: bool) {
    let state = app.state::<AppState>();
    if !state.linked() {
        return;
    }
    if playing {
        study_start_only(app);
    } else {
        study_pause_only(app);
    }
}

pub fn toggle(app: &AppHandle) {
    let playing = app.state::<AppState>().engine.is_playing();
    set_playing(app, !playing);
}

pub fn set_playing(app: &AppHandle, playing: bool) {
    let state = app.state::<AppState>();
    noise_only(app, playing);
    // The user took over from whatever a break did.
    lock(&state.link).noise_paused_for_break = false;
    link_noise_to_study(app, playing);
    refresh(app);
}

/// Picking a colour also leaves any ambient: the noise comes back.
pub fn set_color(app: &AppHandle, color: NoiseColor) {
    let state = app.state::<AppState>();
    state.engine.set_color(color);
    state.engine.set_ambient(None);
    lock(&state.downloads).wanted = None;
    remember(app, |last| {
        last.color = color;
        last.ambient = None;
    });
    refresh(app);
}

/// Plays an ambient instead of the noise. One that isn't downloaded yet is
/// downloaded first (only now, on the user's click: CLAUDE.md rule 8) and
/// starts when it arrives, if it is still the one wanted.
pub fn set_ambient(app: &AppHandle, id: &str) {
    let Some(a) = ambients::find(id) else {
        return;
    };
    let state = app.state::<AppState>();
    let dir = {
        let mut d = lock(&state.downloads);
        d.wanted = Some(a.id);
        let Some(dir) = d.dir.clone() else {
            return;
        };
        if !ambients::is_ready(&dir, a) {
            if a.bytes > 0 && !d.active.contains_key(a.id) {
                d.failed.retain(|f| *f != a.id);
                d.active.insert(a.id, 0.0);
                start_download(app, dir, a);
            }
            drop(d);
            refresh(app);
            return;
        }
        dir
    };
    state.engine.set_ambient(Some(ambients::path(&dir, a)));
    remember(app, |last| last.ambient = Some(a.id.to_owned()));
    refresh(app);
}

fn start_download(app: &AppHandle, dir: PathBuf, a: &'static ambients::Ambient) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let progress_app = app.clone();
        // Redraw the panel every whole percent, not on every chunk.
        let last = std::sync::atomic::AtomicU32::new(0);
        let result = ambients::download(&dir, a, |done, total| {
            let pct = (done * 100 / total.max(1)) as u32;
            if last.swap(pct, std::sync::atomic::Ordering::Relaxed) != pct {
                let state = progress_app.state::<AppState>();
                lock(&state.downloads)
                    .active
                    .insert(a.id, done as f32 / total.max(1) as f32);
                panel::emit_state(&progress_app);
            }
        })
        .await;
        let state = app.state::<AppState>();
        let wanted = {
            let mut d = lock(&state.downloads);
            d.active.remove(a.id);
            if let Err(e) = &result {
                log::error!("ambient {}: download failed: {e}", a.id);
                d.failed.push(a.id);
            }
            d.wanted == Some(a.id)
        };
        if result.is_ok() && wanted {
            set_ambient(&app, a.id);
        } else {
            refresh(&app);
        }
    });
}

/// The next colour, for the "next colour" shortcut.
pub fn next_color(app: &AppHandle) {
    let current = app.state::<AppState>().settings().last.color;
    let next = NoiseColor::from_index(((current.index() + 1) % NoiseColor::ALL.len()) as u8);
    set_color(app, next);
}

/// `volume` is the slider position in 0..=1; the engine gets it scaled by the
/// maximum volume setting.
pub fn set_volume(app: &AppHandle, volume: f32) {
    if !volume.is_finite() {
        return;
    }
    let volume = volume.clamp(0.0, 1.0);
    let state = app.state::<AppState>();
    let settings = state.settings();
    state.engine.set_volume(settings.effective_volume(volume));
    let output = settings
        .sound
        .per_output_volume
        .then(|| state.engine.output().map(|o| o.endpoint.id))
        .flatten();
    remember(app, |last| {
        last.volume = volume;
        if let Some(id) = output {
            last.output_volumes.insert(id, volume);
        }
    });
    refresh(app);
}

/// Volume shortcuts: one step up or down.
pub fn nudge_volume(app: &AppHandle, up: bool) {
    let current = app.state::<AppState>().settings().last.volume;
    let step = if up { VOLUME_STEP } else { -VOLUME_STEP };
    set_volume(app, ((current + step) * 100.0).round() / 100.0);
}

pub fn set_timer(app: &AppHandle, minutes: u32) {
    let state = app.state::<AppState>();
    let playing = state.engine.is_playing();
    lock(&state.timer).set(minutes, playing, Instant::now());
    remember(app, |last| last.timer_minutes = minutes);
    refresh(app);
}

// ---- Study ---------------------------------------------------------------------

/// Starts or continues the stopwatch, without touching the noise. A new
/// session keeps the noise it starts with (SPEC §4.3d): the one playing, or
/// the one about to play with it when they are linked.
fn study_start_only(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.study_on() {
        return;
    }
    let noise = (state.engine.is_playing() || state.linked()).then(|| state.sound_label());
    lock(&state.study).start(Instant::now(), SystemTime::now(), noise);
    lock(&state.link).study_paused_by_lock = false;
}

fn study_pause_only(app: &AppHandle) {
    let state = app.state::<AppState>();
    lock(&state.study).pause(Instant::now());
}

/// The stopwatch's play/pause (panel, tray, `Ctrl+Alt+T`).
pub fn study_toggle(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.study_on() {
        return;
    }
    let running = lock(&state.study).run() == Run::Running;
    if running {
        study_pause_only(app);
        if state.linked() && state.engine.is_playing() {
            noise_only(app, false);
        }
    } else {
        study_start_only(app);
        // A break set to "Pausar" keeps the noise quiet until work resumes.
        let quiet_break = {
            let st = lock(&state.study);
            st.phase().is_break() && state.settings().study.break_noise == BreakNoise::Pause
        };
        if state.linked() && !state.engine.is_playing() && !quiet_break {
            noise_only(app, true);
        }
    }
    refresh(app);
}

/// Ends the session and stores it. Linked, the noise stops too: "I'm done".
pub fn study_finish(app: &AppHandle) {
    let state = app.state::<AppState>();
    let had_session = lock(&state.study).run() != Run::Stopped;
    lock(&state.study).finish(Instant::now());
    end_break_effects(app);
    if had_session && state.linked() && state.engine.is_playing() {
        noise_only(app, false);
    }
    // The link button's choice was for this session only.
    {
        let mut link = lock(&state.link);
        link.session_link = None;
        // Y la de la campana, igual.
        link.paper = false;
    }
    refresh(app);
}

/// El botón de la campana: estudiar en papel, sin que Rumor pregunte por no tocar
/// el PC, hasta que termine la sesión. Si la pregunta ya estaba esperando,
/// pulsarlo la contesta: se estaba estudiando, así que el tiempo cuenta.
pub fn study_set_paper(app: &AppHandle, paper: bool) {
    let state = app.state::<AppState>();
    if state.paper().is_none_or(|now| now == paper) {
        return;
    }
    lock(&state.link).paper = paper;
    log::info!(
        "idle detection {} for this session",
        if paper { "off (on paper)" } else { "on" }
    );
    {
        let mut study = lock(&state.study);
        if paper && study.idle_pending() {
            study.resolve_idle(true, Instant::now());
        }
    }
    refresh(app);
}

/// The study card's link button: joins or splits noise and stopwatch until
/// the session ends. Joining them evens them out at once: whichever is
/// running starts the other (a Pomodoro break still has its say).
pub fn study_set_linked(app: &AppHandle, linked: bool) {
    let state = app.state::<AppState>();
    if !state.study_on() {
        return;
    }
    let was = state.linked();
    let setting = state.settings().study.link_noise;
    lock(&state.link).session_link = session_choice(setting, linked);
    if was == linked {
        refresh(app);
        return;
    }
    log::info!(
        "noise and stopwatch {} for this session",
        if linked { "linked" } else { "apart" }
    );
    if linked {
        even_out(app);
    } else {
        end_break_effects(app);
    }
    refresh(app);
}

/// Just linked: the one that is still brings itself in line with the one
/// that runs.
fn even_out(app: &AppHandle) {
    let state = app.state::<AppState>();
    let run = lock(&state.study).run();
    let playing = state.engine.is_playing();
    match (run, playing) {
        (Run::Running, false) => {
            let in_break = lock(&state.study).phase().is_break();
            if in_break && state.settings().study.break_noise == BreakNoise::Pause {
                // Quiet until the next work block, which plays it.
                lock(&state.link).noise_paused_for_break = true;
            } else {
                noise_only(app, true);
            }
        }
        (Run::Paused | Run::Stopped, true) => study_start_only(app),
        _ => {}
    }
    let (run, phase) = {
        let st = lock(&state.study);
        (st.run(), st.phase())
    };
    if run == Run::Running && phase.is_break() {
        break_noise(app, phase);
    }
}

/// Undoes what a break did to the noise.
fn end_break_effects(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.engine.set_duck(false);
    lock(&state.link).noise_paused_for_break = false;
}

/// Between sessions only; the panel remembers the last one used.
pub fn study_set_mode(app: &AppHandle, mode: Mode) {
    let state = app.state::<AppState>();
    if lock(&state.study).set_mode(mode) {
        remember(app, |last| last.study_mode = mode);
        refresh(app);
    }
}

pub fn study_set_tag(app: &AppHandle, tag: Option<i64>) {
    let state = app.state::<AppState>();
    let tag = {
        let mut st = lock(&state.study);
        st.set_tag(tag);
        st.tag()
    };
    remember(app, |last| last.study_tag = tag);
    refresh(app);
}

/// "¿Seguías estudiando?": `keep` = "Sí, contar".
pub fn study_resolve_idle(app: &AppHandle, keep: bool) {
    let state = app.state::<AppState>();
    lock(&state.study).resolve_idle(keep, Instant::now());
    refresh(app);
}

pub fn tags(app: &AppHandle) -> Vec<Tag> {
    app.state::<AppState>()
        .study
        .lock()
        .map_or_else(|e| e.into_inner().tags().to_vec(), |st| st.tags().to_vec())
}

pub fn tags_upsert(
    app: &AppHandle,
    id: Option<i64>,
    name: &str,
    color: &str,
) -> Result<Tag, DbError> {
    let state = app.state::<AppState>();
    let tag = lock(&state.study).upsert_tag(id, name, color)?;
    refresh(app);
    settings_window::emit_changed(app);
    Ok(tag)
}

pub fn tags_delete(app: &AppHandle, id: i64) -> Result<(), DbError> {
    let state = app.state::<AppState>();
    let current = {
        let mut st = lock(&state.study);
        st.delete_tag(id)?;
        st.tag()
    };
    remember(app, |last| last.study_tag = current);
    refresh(app);
    settings_window::emit_changed(app);
    Ok(())
}

// ---- Statistics (SPEC §4.3d) ---------------------------------------------------------

pub fn stats_week(app: &AppHandle, offset: u32) -> Result<WeekView, DbError> {
    let state = app.state::<AppState>();
    let goal_hours = state.settings().study.weekly_goal_hours;
    lock(&state.study).week_view(offset, goal_hours, Instant::now())
}

pub fn stats_month(app: &AppHandle, offset: u32) -> Result<MonthView, DbError> {
    lock(&app.state::<AppState>().study).month_view(offset, Instant::now())
}

pub fn stats_sessions(
    app: &AppHandle,
    before: Option<i64>,
    days: usize,
) -> Result<SessionPage, DbError> {
    lock(&app.state::<AppState>().study).sessions_page(before, days, Instant::now())
}

/// After any change to the history: the panel's totals and Statistics.
fn history_changed(app: &AppHandle) {
    lock(&app.state::<AppState>().study).take_saved();
    refresh(app);
    stats_window::emit_changed(app);
}

pub fn session_update(
    app: &AppHandle,
    id: i64,
    secs: u64,
    tag: Option<i64>,
) -> Result<(), SessionError> {
    lock(&app.state::<AppState>().study).edit_session(id, secs, tag)?;
    history_changed(app);
    Ok(())
}

pub fn session_add(
    app: &AppHandle,
    start: i64,
    secs: u64,
    tag: Option<i64>,
) -> Result<(), SessionError> {
    lock(&app.state::<AppState>().study).add_session(start, secs, tag)?;
    history_changed(app);
    Ok(())
}

pub fn session_delete(app: &AppHandle, id: i64) -> Result<(), SessionError> {
    lock(&app.state::<AppState>().study).delete_session(id)?;
    history_changed(app);
    Ok(())
}

pub fn session_restore(app: &AppHandle, id: i64) -> Result<(), SessionError> {
    lock(&app.state::<AppState>().study).restore_session(id)?;
    history_changed(app);
    Ok(())
}

/// The whole history as CSV, in the user's language.
pub fn stats_csv(app: &AppHandle) -> Result<String, DbError> {
    let state = app.state::<AppState>();
    let labels = {
        let t = state.strings();
        let get = |k: &str| t.get(k).to_owned();
        let names = [
            ("pink", get("colorPink")),
            ("brown", get("colorBrown")),
            ("white", get("colorWhite")),
            ("rain-soft", get("ambientRainSoft")),
            ("rain", get("ambientRain")),
            ("storm", get("ambientStorm")),
            ("downpour", get("ambientDownpour")),
        ];
        let modes = [
            ("stopwatch", get("modeStopwatch")),
            ("pomodoro", get("modePomodoro")),
        ];
        CsvLabels {
            header: [
                "csvDate",
                "csvStart",
                "csvEnd",
                "csvDuration",
                "csvSeconds",
                "csvTag",
                "csvNoise",
                "csvMode",
                "csvEdited",
                "csvRunning",
            ]
            .map(get),
            no_tag: get("tagNone"),
            noise: Box::new(move |c| {
                names
                    .iter()
                    .find(|(k, _)| *k == c)
                    .map_or_else(|| c.to_owned(), |(_, v)| v.clone())
            }),
            mode: Box::new(move |m| {
                modes
                    .iter()
                    .find(|(k, _)| *k == m)
                    .map_or_else(|| m.to_owned(), |(_, v)| v.clone())
            }),
            edited: [String::new(), get("sessionEdited"), get("sessionAdded")],
            running: get("sessionRunning"),
        }
    };
    lock(&state.study).csv(&labels, Instant::now())
}

/// A Pomodoro phase began: tell the user, and (linked) do what Settings
/// says with the noise during breaks.
fn on_phase(app: &AppHandle, phase: Phase, cycle: u32, cycles: u32) {
    let state = app.state::<AppState>();
    let settings = state.settings();
    let (title, body) = {
        let t = state.strings();
        match phase {
            Phase::Work => (
                t.get("alertWorkTitle").to_owned(),
                t.format(
                    "alertWorkBody",
                    &[("n", &cycle.to_string()), ("total", &cycles.to_string())],
                ),
            ),
            Phase::ShortBreak => (
                t.get("alertBreakTitle").to_owned(),
                t.format(
                    "alertBreakBody",
                    &[("n", &(settings.study.short_break_min).to_string())],
                ),
            ),
            Phase::LongBreak => (
                t.get("alertLongBreakTitle").to_owned(),
                t.format(
                    "alertBreakBody",
                    &[("n", &(settings.study.long_break_min).to_string())],
                ),
            ),
        }
    };
    log::info!("pomodoro: {phase:?} {cycle}/{cycles}");
    alert(app, &title, &body);
    if state.linked() {
        break_noise(app, phase);
    }
}

/// Linked, what Settings says the noise does in a Pomodoro phase.
fn break_noise(app: &AppHandle, phase: Phase) {
    let state = app.state::<AppState>();
    if phase.is_break() {
        match state.settings().study.break_noise {
            BreakNoise::Half => state.engine.set_duck(true),
            BreakNoise::Pause if state.engine.is_playing() => {
                noise_only(app, false);
                lock(&state.link).noise_paused_for_break = true;
            }
            BreakNoise::Pause | BreakNoise::Keep => {}
        }
    } else {
        state.engine.set_duck(false);
        if std::mem::take(&mut lock(&state.link).noise_paused_for_break) {
            noise_only(app, true);
        }
    }
}

fn on_idle(app: &AppHandle, away: Duration) {
    let state = app.state::<AppState>();
    let minutes = away.as_secs().div_ceil(60);
    log::info!("back after {minutes} min without input");
    panel::emit_study_idle(app, minutes);
    // A discreet notification only; never a sound, never the panel.
    if state.settings().general.alerts.notification() {
        let t = state.strings();
        notify(
            app,
            t.get("idleTitle"),
            &t.format("idleBody", &[("n", &minutes.to_string())]),
        );
    }
}

/// The one "Avisos" setting: the bell, a notification, both or nothing.
fn alert(app: &AppHandle, title: &str, body: &str) {
    let state = app.state::<AppState>();
    let alerts = state.settings().general.alerts;
    if alerts.bell() {
        state.engine.ring();
    }
    if alerts.notification() {
        notify(app, title, body);
    }
}

// ---- Settings ------------------------------------------------------------------

/// Keys of the settings that only the app writes, or that have their own
/// command (`set_shortcut`), dropped from a Settings update.
const INTERNAL_KEYS: [&str; 4] = ["last", "onboarded", "version", "shortcuts"];

/// Applies a partial update from the Settings window, stores it, and
/// returns the new settings.
pub fn update_settings(app: &AppHandle, mut patch: Value) -> Result<Settings, String> {
    if let Some(object) = patch.as_object_mut() {
        for key in INTERNAL_KEYS {
            object.remove(key);
        }
    }
    let state = app.state::<AppState>();
    let (old, new) = {
        let mut current = lock(&state.settings);
        let old = current.clone();
        let new = old.merged(&patch).map_err(|e| e.to_string())?;
        *current = new.clone();
        (old, new)
    };
    settings::save(app, &new);
    apply(app, &old, &new);
    Ok(new)
}

/// Stores the shortcuts once `shortcut::set` has registered them.
pub fn set_shortcuts(app: &AppHandle, shortcuts: settings::Shortcuts) {
    let state = app.state::<AppState>();
    {
        let mut current = lock(&state.settings);
        current.shortcuts = shortcuts;
        settings::save(app, &current);
    }
    refresh(app);
    settings_window::emit_changed(app);
}

/// Replaces every setting (import or reset), keeping what Rumor remembers.
pub fn replace_settings(app: &AppHandle, mut new: Settings) {
    let state = app.state::<AppState>();
    let old = {
        let mut current = lock(&state.settings);
        new.last = current.last.clone();
        new.onboarded = true;
        std::mem::replace(&mut *current, new.clone())
    };
    settings::save(app, &new);
    settings::flush(app);
    apply(app, &old, &new);
}

/// Pushes setting changes to the parts they affect.
fn apply(app: &AppHandle, old: &Settings, new: &Settings) {
    let state = app.state::<AppState>();
    let config = engine_config(new);
    if engine_config(old) != config {
        state.engine.set_config(config);
    }
    if old.sound.fade_ms != new.sound.fade_ms {
        state.engine.set_fade_in_ms(new.sound.fade_ms as f32);
        state.engine.set_fade_out_ms(new.sound.fade_ms as f32);
    }
    if old.sound.mono != new.sound.mono {
        state.engine.set_mono(new.sound.mono);
    }
    if old.sound.max_volume != new.sound.max_volume {
        state
            .engine
            .set_volume(new.effective_volume(new.last.volume));
    }
    if old.appearance.language != new.appearance.language {
        let lang = resolve_lang(new.appearance.language);
        *lock(&state.lang) = lang;
        *state.strings.write().unwrap_or_else(|e| e.into_inner()) = Strings::new(lang);
    }
    if old.startup.launch_at_login != new.startup.launch_at_login {
        sync_autostart(app, new.startup.launch_at_login);
    }
    if old.appearance != new.appearance {
        panel::apply_appearance(app, &new.appearance);
        settings_window::apply_appearance(app, &new.appearance);
        stats_window::apply_appearance(app, &new.appearance);
        mini::apply_appearance(app, &new.appearance);
    }
    if old.study.plan() != new.study.plan() {
        lock(&state.study).set_plan(new.study.plan());
    }
    if old.study.weekly_goal_hours != new.study.weekly_goal_hours {
        // The ring, the goal line and the streak follow it at once.
        stats_window::emit_changed(app);
    }
    let was_linked = {
        let session = lock(&state.link).session_link;
        old.study.enabled && resolve_link(old.study.link_noise, session)
    };
    let study_off = old.study.enabled && !new.study.enabled;
    if study_off || old.study.link_noise != new.study.link_noise {
        // Settings speaks again: the link button's choice is over.
        lock(&state.link).session_link = None;
    }
    if study_off || old.study.idle_minutes != new.study.idle_minutes {
        lock(&state.link).paper = false;
    }
    let is_linked = {
        let session = lock(&state.link).session_link;
        new.study.enabled && resolve_link(new.study.link_noise, session)
    };
    if study_off {
        // "Modo estudio" off: the session in progress is stored and ends,
        // and nothing of the stopwatch is left anywhere (SPEC §4.3c).
        lock(&state.study).finish(Instant::now());
    }
    if was_linked && !is_linked {
        end_break_effects(app);
    }
    if old.study.enabled != new.study.enabled || old.shortcuts != new.shortcuts {
        shortcut::register_all(app);
    }
    if old.study.enabled != new.study.enabled {
        panel::resize(app);
    }
    refresh(app);
    settings_window::emit_changed(app);
}

// ---- Ticker --------------------------------------------------------------------

/// Polls the sleep timer, the Pomodoro, idle detection and the ear break, and
/// keeps the countdowns on screen. Every duration is `Instant`-based; this
/// only looks at the clocks.
fn start_ticker(app: &AppHandle) {
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("rumor-ticker".into())
        .spawn(move || {
            let mut last_shown = None;
            let mut last_second = Instant::now();
            loop {
                std::thread::sleep(Duration::from_millis(250));
                let state = app.state::<AppState>();
                let now = Instant::now();
                let (expired, remaining) = {
                    let mut timer = lock(&state.timer);
                    (timer.take_expired(now), timer.remaining_secs(now))
                };
                if expired {
                    timer_finished(&app);
                } else if remaining != last_shown {
                    tray::refresh(&app);
                    panel::emit_timer_tick(&app, remaining);
                }
                last_shown = remaining;

                study_tick(&app, now);
                // Saved every minute while running, and at the end:
                // Statistics follows.
                if lock(&state.study).take_saved() {
                    stats_window::emit_changed(&app);
                }
                if now.saturating_duration_since(last_second) >= Duration::from_secs(1) {
                    last_second = now;
                    ear_tick(&app, now);
                    if state.study_on() {
                        tray::refresh(&app);
                        if let Some(view) = state.study_view() {
                            panel::emit_study_tick(&app, &view);
                            mini::emit_study_tick(&app, &view);
                        }
                    }
                    mini::sync(&app);
                }
            }
        });
    if let Err(e) = spawned {
        log::error!("timer thread not started: {e}");
    }
}

fn study_tick(app: &AppHandle, now: Instant) {
    let state = app.state::<AppState>();
    let settings = state.settings();
    if !settings.study.enabled {
        return;
    }
    let idle_after = idle_after(settings.study.idle_minutes, lock(&state.link).paper);
    let events = lock(&state.study).tick(now, SystemTime::now(), idle_after);
    for event in &events {
        match *event {
            study::Event::Phase(change) => {
                on_phase(app, change.to, change.cycle, settings.study.cycles)
            }
            study::Event::Idle(away) => on_idle(app, away),
        }
    }
    if !events.is_empty() {
        refresh(app);
    }
}

/// SPEC §4.3b: after X hours on headphones, one reminder; it never stops
/// the noise.
fn ear_tick(app: &AppHandle, now: Instant) {
    let state = app.state::<AppState>();
    let hours = state.settings().general.ear_break_hours;
    let listening = state.engine.is_playing()
        && state
            .engine
            .output()
            .is_some_and(|o| o.endpoint.kind == OutputKind::Personal);
    let after = Duration::from_secs(u64::from(hours) * 3600);
    if hours > 0 && lock(&state.ears).update(now, listening, after) {
        log::info!("ear break reminder after {hours} h on headphones");
        let (title, body) = {
            let t = state.strings();
            (
                t.get("earBreakTitle").to_owned(),
                t.format("earBreakBody", &[("n", &hours.to_string())]),
            )
        };
        alert(app, &title, &body);
    }
}

fn timer_finished(app: &AppHandle) {
    log::info!("sleep timer finished");
    let state = app.state::<AppState>();
    let settings = state.settings();
    state
        .engine
        .set_fade_out_ms(settings.timer.end_fade_s as f32 * 1000.0);
    state.engine.set_playing(false);
    remember(app, |last| last.was_playing = false);
    if state.linked() {
        study_pause_only(app);
    }
    refresh(app);
    let (title, body) = {
        let t = state.strings();
        (
            t.get("timerEndedTitle").to_owned(),
            t.get("timerEndedBody").to_owned(),
        )
    };
    alert(app, &title, &body);
}

/// Fades out before exiting, so quitting never clicks. A study session in
/// progress is stored first.
pub fn quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    lock(&state.study).finish(Instant::now());
    let playing = state.engine.is_playing();
    // "As I left it" needs to know whether it was playing.
    remember(app, |last| last.was_playing = playing);
    settings::flush(app);
    panel::hide(app);
    settings_window::close(app);
    if !playing {
        app.exit(0);
        return;
    }
    let fade = state.settings().sound.fade_ms;
    state.engine.set_fade_out_ms(fade as f32);
    state.engine.set_playing(false);
    tray::refresh(app);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(u64::from(fade) + 150));
        app.exit(0);
    });
}

// ---- Updates -------------------------------------------------------------------

/// A check found a newer version (update.rs): show it, and announce each
/// version once.
pub fn update_found(app: &AppHandle, version: &str) {
    refresh(app);
    settings_window::emit_changed(app);
    let state = app.state::<AppState>();
    if state.settings().last.update_notified.as_deref() == Some(version) {
        return;
    }
    remember(app, |last| last.update_notified = Some(version.to_owned()));
    let (title, body) = {
        let t = state.strings();
        (
            t.get("updateTitle").to_owned(),
            t.format("updateBody", &[("v", version)]),
        )
    };
    notify(app, &title, &body);
}

/// The update is downloaded and about to install: store everything, close
/// the windows and fade out, as quitting does, and play again after the
/// restart if the noise was on. Returns whether it was.
pub fn prepare_for_update(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    lock(&state.study).finish(Instant::now());
    let playing = state.engine.is_playing();
    let output = state.engine.output().map(|o| o.endpoint.id);
    remember(app, |last| {
        last.was_playing = playing;
        last.resume_after_update = output.filter(|_| playing);
    });
    settings::flush(app);
    panel::hide(app);
    settings_window::close(app);
    if playing {
        let fade = state.settings().sound.fade_ms;
        state.engine.set_fade_out_ms(fade as f32);
        state.engine.set_playing(false);
        tray::refresh(app);
        std::thread::sleep(Duration::from_millis(u64::from(fade) + 150));
    }
    playing
}

/// The first output after an update: the noise comes back if it is where it
/// was playing. Only once, whichever of setup and the engine gets here first.
fn resume_after_update(app: &AppHandle, output: &str) {
    let state = app.state::<AppState>();
    let Some(id) = lock(&state.link).resume_on.take() else {
        return;
    };
    if id == output {
        log::info!("playing again after the update");
        noise_only(app, true);
        refresh(app);
    } else {
        log::info!("not playing after the update: the output changed");
    }
}

/// The installer didn't start: undo `prepare_for_update`.
pub fn update_failed(app: &AppHandle, was_playing: bool) {
    remember(app, |last| last.resume_after_update = None);
    if was_playing {
        noise_only(app, true);
    }
}

/// Someone launched Rumor again (single instance): show the panel.
///
/// Debug builds also take `--dev-hide`, `--dev-prepare` and
/// `--dev-color <pink|brown|white>`, to drive the panel for screenshots and
/// timings, `--dev-settings` to open Settings, `--dev-bell` to ring,
/// `--dev-study` / `--dev-study-finish` to drive the stopwatch,
/// `--dev-study-mode <stopwatch|pomodoro>` to pick its mode and
/// `--dev-study-skip` to end the Pomodoro phase now, `--dev-link <on|off>`
/// to press the study card's link button and `--dev-state` to log where
/// noise, stopwatch and link stand.
pub fn second_instance(app: &AppHandle, args: &[String]) {
    log::debug!("second instance: {args:?}");
    if cfg!(debug_assertions) {
        if args.iter().any(|a| a == "--dev-hide") {
            panel::hide(app);
            return;
        }
        // What hovering the tray icon does.
        if args.iter().any(|a| a == "--dev-prepare") {
            panel::prepare(app);
            return;
        }
        if args.iter().any(|a| a == "--dev-settings") {
            settings_window::open(app);
            return;
        }
        if args.iter().any(|a| a == "--dev-bell") {
            app.state::<AppState>().engine.ring();
            return;
        }
        if args.iter().any(|a| a == "--dev-study") {
            study_toggle(app);
            return;
        }
        if args.iter().any(|a| a == "--dev-study-finish") {
            study_finish(app);
            return;
        }
        // `end_phase` only exists in debug builds; `cfg!` alone still compiles this.
        #[cfg(debug_assertions)]
        if args.iter().any(|a| a == "--dev-study-skip") {
            lock(&app.state::<AppState>().study).end_phase(Instant::now());
            return;
        }
        let link = args
            .iter()
            .position(|a| a == "--dev-link")
            .and_then(|i| args.get(i + 1))
            .map(|v| v == "on");
        if let Some(linked) = link {
            study_set_linked(app, linked);
        }
        if link.is_some() || args.iter().any(|a| a == "--dev-state") {
            let state = app.state::<AppState>();
            let run = lock(&state.study).run();
            log::info!(
                "dev state: linked={} playing={} study={run:?}",
                state.linked(),
                state.engine.is_playing()
            );
            return;
        }
        let mode = args
            .iter()
            .position(|a| a == "--dev-study-mode")
            .and_then(|i| args.get(i + 1))
            .and_then(|m| serde_json::from_value(serde_json::Value::String(m.clone())).ok());
        if let Some(mode) = mode {
            study_set_mode(app, mode);
            return;
        }
        let color = args
            .iter()
            .position(|a| a == "--dev-color")
            .and_then(|i| args.get(i + 1))
            .and_then(|c| serde_json::from_value(serde_json::Value::String(c.clone())).ok());
        if let Some(color) = color {
            set_color(app, color);
        }
    }
    panel::open(app, None);
}

pub fn notify(app: &AppHandle, title: &str, body: &str) {
    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        log::warn!("notification failed: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn on_paper_nobody_watches_the_idle_time() {
        assert_eq!(idle_after(10, false), Some(Duration::from_secs(600)));
        assert_eq!(idle_after(10, true), None);
        // Con el aviso apagado en Ajustes no se vigila nunca.
        assert_eq!(idle_after(0, false), None);
        assert_eq!(idle_after(0, true), None);
    }

    #[test]
    fn the_session_choice_wins_over_the_setting() {
        assert!(resolve_link(true, None));
        assert!(!resolve_link(false, None));
        assert!(!resolve_link(true, Some(false)));
        assert!(resolve_link(false, Some(true)));
    }

    #[test]
    fn choosing_what_settings_says_hands_it_back_to_settings() {
        // Split for this session, then joined again: nothing left over.
        assert_eq!(session_choice(true, false), Some(false));
        assert_eq!(session_choice(true, true), None);
        // Apart by default, joined for this session.
        assert_eq!(session_choice(false, true), Some(true));
        assert_eq!(session_choice(false, false), None);
    }
}
