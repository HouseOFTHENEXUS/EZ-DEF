import { createIntervalGenerator, formatDuration } from "./timing-core.js";
import {
  RESPONSE_CLASSES,
  STRIKE_CODES,
  getStrikeDefinition,
  resolveIncomingHand,
} from "./defense-map.js";
import { createCueVoices } from "./audio-language.js";
import { createVolEngine } from "./vol-core.js";
import { createChallengeScorer } from "./scoring-core.js";
import {
  classifyObservableResponse,
  createAnticipationDetector,
  createFrameSignals,
  createTrackingGate,
} from "./vision-core.js";
import { createPoseAdapter } from "./pose-adapter.js";
import { ROPE_ACTIONS, createRopeSession } from "./rope-core.js";
import { createChassisTracker } from "./chassis-core.js";
import { createChallengeReport, createRoundReport } from "./report-core.js";

const APP_VERSION = "0.3.0";
const STORAGE = Object.freeze({ settings: "ezdit.settings.v1", history: "ezdit.history.v1" });
const STATES = Object.freeze({
  SETUP: "SETUP",
  STARTING: "STARTING",
  COUNTDOWN: "COUNTDOWN",
  CHALLENGE: "CHALLENGE",
  ROPE: "ROPE",
  REST: "REST",
  PAUSED: "PAUSED",
  COACH_PAUSE: "COACH_PAUSE",
  COMPLETE: "COMPLETE",
});
const DEFAULT_SETTINGS = Object.freeze({
  mode: "amateur",
  rounds: 3,
  volStance: "orthodox",
  cameraFacing: "user",
  roundDuration: 180,
  restDuration: 60,
  minInterval: 2.5,
  maxInterval: 6,
  responseWindow: 1.4,
  volume: 0.7,
  visualLabels: false,
  syntheticCamera: false,
});
const COUNTDOWN_MS = 3500;
const CUE_VISUAL_MS = 220;
const RESPONSE_FEEDBACK_MS = 650;
const ROUND_END_GUARD_MS = 1000;
const FRESH_ATTACK_DELAY_MS = 1000;
const FOLLOW_UP_MIN_MS = 420;
const FOLLOW_UP_MAX_MS = 820;
const VISION_FRAME_MS = 80;
const MAX_HISTORY = 100;
const COMMITMENT_CLASSES = new Set([
  RESPONSE_CLASSES.PARRY,
  RESPONSE_CLASSES.SLIP_LEFT,
  RESPONSE_CLASSES.SLIP_RIGHT,
  RESPONSE_CLASSES.PULL,
  RESPONSE_CLASSES.ELBOW_TUCK_LEFT,
  RESPONSE_CLASSES.ELBOW_TUCK_RIGHT,
  RESPONSE_CLASSES.HIGH_COVER,
  RESPONSE_CLASSES.ROLL,
]);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const dom = {
  views: $$('[data-view]'),
  setupView: $('#setup-view'),
  trainingView: $('#training-view'),
  form: $('#session-form'),
  formError: $('#form-error'),
  startButton: $('#start-session'),
  resetDefaults: $('#reset-defaults'),
  fullscreenButton: $('#enter-fullscreen'),
  fullscreenStatus: $('#fullscreen-status'),
  cameraPreview: $('#camera-preview'),
  cameraPreviewShell: $('.camera-preview-shell'),
  cameraPlaceholder: $('#camera-preview-placeholder'),
  poseOverlay: $('#pose-overlay'),
  cameraToggle: $('#camera-toggle'),
  cameraLight: $('#camera-light'),
  cameraStatus: $('#camera-gate-status'),
  cameraChecks: $$('[data-camera-check]'),
  roundLabel: $('#round-label'),
  modeLabel: $('#mode-label'),
  volStanceLive: $('#vol-stance-live'),
  audioStatus: $('#audio-status'),
  trackingStatus: $('#tracking-status'),
  phaseLabel: $('#phase-label'),
  timer: $('#main-timer'),
  hpPanel: $('#hp-panel'),
  hpFill: $('#hp-fill'),
  hpValue: $('#hp-value'),
  ropePanel: $('#rope-panel'),
  ropeProgress: $('#rope-progress'),
  ropePhase: $('#rope-phase-label'),
  ropeCode: $('#rope-code'),
  ropeDefense: $('#rope-defense'),
  ropeFeedback: $('#rope-feedback'),
  roundReport: $('#round-report'),
  roundReportTitle: $('#round-report-title'),
  roundReportScore: $('#round-report-score'),
  roundReportSuccess: $('#round-report-success'),
  roundReportWrong: $('#round-report-wrong'),
  roundReportHp: $('#round-report-hp'),
  roundReportChassis: $('#round-report-chassis'),
  roundReportTotal: $('#round-report-total'),
  roundReportContinue: $('#round-report-continue'),
  trainingControls: $('#training-controls'),
  pauseButton: $('#pause-button'),
  endButton: $('#end-button'),
  countdownOverlay: $('#countdown-overlay'),
  countdownPrompt: $('#countdown-overlay p'),
  countdownValue: $('#countdown-value'),
  cueOverlay: $('#cue-overlay'),
  cueWord: $('#cue-word'),
  cueContext: $('#cue-context'),
  responseFeedback: $('#response-feedback'),
  responseResult: $('#response-result'),
  responseDetail: $('#response-detail'),
  coachOverlay: $('#coach-pause-overlay'),
  coachTitle: $('#coach-pause-title'),
  coachReason: $('#coach-pause-reason'),
  coachProgress: $('#coach-pause-progress'),
  coachEndButton: $('#coach-end-button'),
  pauseOverlay: $('#pause-overlay'),
  pauseTitle: $('#pause-title'),
  pausePosition: $('#pause-position'),
  resumeButton: $('#resume-button'),
  pauseEndButton: $('#pause-end-button'),
  developerPanel: $('#developer-observation-panel'),
  endModal: $('#end-modal'),
  continueTraining: $('#continue-training'),
  confirmEnd: $('#confirm-end-session'),
  clearHistoryModal: $('#clear-history-modal'),
  cancelClearHistory: $('#cancel-clear-history'),
  confirmClearHistory: $('#confirm-clear-history'),
  resetDefaultsModal: $('#reset-defaults-modal'),
  cancelResetDefaults: $('#cancel-reset-defaults'),
  confirmResetDefaults: $('#confirm-reset-defaults'),
  historyList: $('#history-list'),
  historyEmpty: $('#history-empty'),
  clearHistory: $('#clear-history'),
  ratingForm: $('#rating-form'),
  ratingStatus: $('#rating-status'),
  runAgain: $('#run-again'),
  changeSettings: $('#change-settings'),
  summaryTitle: $('#summary-title'),
  summarySubtitle: $('#summary-subtitle'),
  statResult: $('#stat-result'),
  statScore: $('#stat-final-score'),
  statHp: $('#stat-hp'),
  statSuccesses: $('#stat-successes'),
  statWrong: $('#stat-wrong'),
  statAnticipation: $('#stat-anticipation'),
  statUnclear: $('#stat-unclear'),
  statCoachPauses: $('#stat-coach-pauses'),
  statRounds: $('#stat-rounds'),
  statChassis: $('#stat-chassis'),
  statDifficulty: $('#stat-difficulty'),
  statStance: $('#stat-stance'),
  reportMisses: $('#report-misses'),
  reportResponses: $('#report-responses'),
  reportRope: $('#report-rope'),
  auditionButtons: $$('[data-audition-code]'),
  auditionStatus: $('#audio-audition-status'),
  liveRegion: $('#live-region'),
};

const runtime = {
  state: STATES.SETUP,
  settings: { ...DEFAULT_SETTINGS },
  sessionId: null,
  sessionKind: null,
  sessionStartedAt: null,
  currentRound: 0,
  roundStartedAt: 0,
  roundEndsAt: 0,
  restEndsAt: 0,
  countdownStartedAt: 0,
  countdownPurpose: null,
  sessionRaf: 0,
  cueHideAt: 0,
  feedbackHideAt: 0,
  intervalGenerator: null,
  vol: null,
  scorer: null,
  rope: null,
  chassisByRound: new Map(),
  preparedThreat: null,
  nextThreatAt: null,
  activeThreat: null,
  ropeCueAt: null,
  ropeResponseDeadline: null,
  ropeNeutralFrames: 0,
  ropePaceMs: 1200,
  ropeCoachPauses: 0,
  roundReportAction: null,
  pauseSnapshot: null,
  coachSnapshot: null,
  startGeneration: 0,
  resumeGeneration: 0,
  activeHistoryId: null,
  wakeLock: null,
  wakeLockGeneration: 0,
  cameraAdapter: null,
  cameraLoading: false,
  cameraOn: false,
  cameraGeneration: 0,
  cameraRaf: 0,
  lastVisionAt: 0,
  trackingGate: createTrackingGate({ acquireFrames: 6, reacquireFrames: 10 }),
  anticipation: createAnticipationDetector(),
  cameraGreen: false,
  syntheticCamera: false,
  visionBaseline: null,
  lastSignals: null,
  commitmentSequence: 0,
  comboSequence: 0,
  audioReady: false,
};

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function secureRandom() {
  if (window.crypto?.getRandomValues) {
    const value = new Uint32Array(1);
    window.crypto.getRandomValues(value);
    return value[0] / 2 ** 32;
  }
  return Math.random();
}

function makeId(prefix) {
  return `${prefix}-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.floor(secureRandom() * 1e9)}`}`;
}

function deepCopy(value) {
  return JSON.parse(JSON.stringify(value));
}

function readStored(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function readHistory() {
  const history = readStored(STORAGE.history, []);
  if (!Array.isArray(history)) return [];
  return history.filter((entry) => entry
    && typeof entry === "object"
    && typeof entry.completedAt === "string"
    && (entry.report || (Number.isInteger(entry.rounds) && Number.isFinite(Number(entry.cueCount)))));
}

function migrateMode(candidate) {
  if (candidate.mode) return String(candidate.mode).toLowerCase();
  const legacy = String(candidate.intensity || "standard").toLowerCase();
  return ({ technical: "amateur", standard: "amateur", pressure: "pro", high: "champion" })[legacy] || "amateur";
}

function sanitizeSettings(candidate, strict = true) {
  const settings = {
    mode: migrateMode(candidate),
    rounds: Number(candidate.rounds),
    volStance: String(candidate.volStance || "orthodox").toLowerCase(),
    cameraFacing: String(candidate.cameraFacing || "user").toLowerCase(),
    roundDuration: Number(candidate.roundDuration),
    restDuration: Number(candidate.restDuration),
    minInterval: Number(candidate.minInterval),
    maxInterval: Number(candidate.maxInterval),
    responseWindow: Number(candidate.responseWindow ?? 1.4),
    volume: Number(candidate.volume),
    visualLabels: Boolean(candidate.visualLabels),
    syntheticCamera: Boolean(candidate.syntheticCamera),
  };
  const errors = [];
  if (!["rope", "amateur", "pro", "champion"].includes(settings.mode)) errors.push("Choose Rope, Amateur, Pro, or Champion.");
  if (!Number.isInteger(settings.rounds) || settings.rounds < 1 || settings.rounds > 12) errors.push("Choose between 1 and 12 challenge rounds.");
  if (!["orthodox", "southpaw", "mix"].includes(settings.volStance)) errors.push("Choose a valid VOL stance.");
  if (settings.mode === "rope" && settings.volStance === "mix") errors.push("Rope uses a fixed Orthodox or Southpaw VOL stance.");
  if (!["user", "environment"].includes(settings.cameraFacing)) errors.push("Choose a valid camera.");
  if (!Number.isFinite(settings.roundDuration) || settings.roundDuration < 15 || settings.roundDuration > 3600) errors.push("Round duration must be 15–3600 seconds.");
  if (!Number.isFinite(settings.restDuration) || settings.restDuration < 0 || settings.restDuration > 1800) errors.push("Rest duration must be 0–1800 seconds.");
  if (!Number.isFinite(settings.minInterval) || settings.minInterval < 0.5 || settings.minInterval > 30) errors.push("Minimum attack lull must be 0.5–30 seconds.");
  if (!Number.isFinite(settings.maxInterval) || settings.maxInterval < 0.6 || settings.maxInterval > 60 || settings.maxInterval <= settings.minInterval) errors.push("Maximum attack lull must be greater than the minimum and no more than 60 seconds.");
  if (!Number.isFinite(settings.responseWindow) || settings.responseWindow < 0.7 || settings.responseWindow > 3) errors.push("Threat response window must be 0.7–3 seconds.");
  if (!Number.isFinite(settings.volume) || settings.volume < 0 || settings.volume > 1) errors.push("Cue volume must be 0–100%.");
  if (!strict && errors.length) return { settings: { ...DEFAULT_SETTINGS }, errors: [] };
  return { settings, errors };
}

function loadSettings() {
  const stored = readStored(STORAGE.settings, {});
  const result = sanitizeSettings({ ...DEFAULT_SETTINGS, ...stored }, false).settings;
  result.syntheticCamera = false;
  return result;
}

function selectedDuration(name) {
  const select = dom.form?.elements.namedItem(name);
  return select?.value === "custom"
    ? Number(dom.form.elements.namedItem(`${name}Custom`)?.value)
    : Number(select?.value);
}

function getFormSettings() {
  const data = new FormData(dom.form);
  return sanitizeSettings({
    mode: data.get("mode"),
    rounds: dom.form.elements.namedItem("rounds")?.value,
    volStance: data.get("volStance"),
    cameraFacing: data.get("cameraFacing"),
    roundDuration: selectedDuration("roundDuration"),
    restDuration: selectedDuration("restDuration"),
    minInterval: data.get("minInterval"),
    maxInterval: data.get("maxInterval"),
    responseWindow: data.get("responseWindow"),
    volume: data.get("volume"),
    visualLabels: $('#dev-visual-labels')?.checked,
    syntheticCamera: $('#dev-synthetic-camera')?.checked,
  });
}

function setSelectDuration(name, value) {
  const select = dom.form?.elements.namedItem(name);
  if (!select) return;
  const exact = [...select.options].find((option) => Number(option.value) === Number(value));
  if (exact) select.value = exact.value;
  else {
    select.value = "custom";
    const custom = dom.form.elements.namedItem(`${name}Custom`);
    if (custom) custom.value = String(value);
  }
}

function setFormSettings(settings) {
  const setRadio = (name, value) => {
    const input = dom.form?.querySelector(`[name="${name}"][value="${value}"]`);
    if (input) input.checked = true;
  };
  setRadio("mode", settings.mode);
  setRadio("volStance", settings.volStance);
  setRadio("cameraFacing", settings.cameraFacing);
  const setValue = (name, value) => {
    const input = dom.form?.elements.namedItem(name);
    if (input) input.value = String(value);
  };
  setValue("rounds", settings.rounds);
  setValue("minInterval", settings.minInterval);
  setValue("maxInterval", settings.maxInterval);
  setValue("responseWindow", settings.responseWindow);
  setValue("volume", settings.volume);
  setSelectDuration("roundDuration", settings.roundDuration);
  setSelectDuration("restDuration", settings.restDuration);
  if ($('#dev-visual-labels')) $('#dev-visual-labels').checked = settings.visualLabels;
  if ($('#dev-synthetic-camera')) $('#dev-synthetic-camera').checked = false;
  updateFormUI();
}

function showFormErrors(errors = []) {
  if (!dom.formError) return;
  dom.formError.hidden = errors.length === 0;
  dom.formError.textContent = errors.join(" ");
  if (errors.length) {
    dom.formError.tabIndex = -1;
    dom.formError.focus();
  }
}

function persistForm() {
  const result = getFormSettings();
  if (result.errors.length) return;
  runtime.settings = result.settings;
  writeStored(STORAGE.settings, { ...result.settings, syntheticCamera: false });
}

function updateFormUI() {
  const mode = dom.form?.elements.namedItem("mode")?.value || "amateur";
  const rope = mode === "rope";
  $$('[data-challenge-only]').forEach((element) => element.classList.toggle("is-disabled", rope));
  const rounds = dom.form?.elements.namedItem("rounds");
  if (rounds) rounds.disabled = rope;
  const mix = dom.form?.querySelector('[name="volStance"][value="mix"]');
  if (mix) mix.disabled = rope;
  if (rope && mix?.checked) dom.form.querySelector('[name="volStance"][value="orthodox"]').checked = true;
  if ($('#round-duration-custom-field')) $('#round-duration-custom-field').hidden = $('#round-duration')?.value !== "custom";
  if ($('#rest-duration-custom-field')) $('#rest-duration-custom-field').hidden = $('#rest-duration')?.value !== "custom";
  const volume = Number(dom.form?.elements.namedItem("volume")?.value ?? 0);
  if ($('#volume-output')) $('#volume-output').textContent = `${Math.round(volume * 100)}%`;
  dom.form?.elements.namedItem("volume")?.style.setProperty("--range-progress", `${clamp(volume, 0, 1) * 100}%`);
  updateStartAvailability();
}

function showView(name, { focus = true } = {}) {
  dom.views.forEach((view) => {
    const active = view.dataset.view === name;
    view.hidden = !active;
    view.classList.toggle("is-active", active);
  });
  const training = name === "training";
  document.body.classList.toggle("training-active", training);
  $('#app-header').hidden = training;
  $('.site-footer').hidden = training;
  $('#app-nav').hidden = training;
  $$('#app-nav [data-view-target]').forEach((button) => {
    const selected = button.dataset.viewTarget === `${name}-view`;
    button.classList.toggle("is-current", selected);
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (focus) {
    const heading = $(`h1, h2, [data-focus-heading]`, $(`[data-view="${name}"]`));
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
  window.scrollTo?.({ top: 0, behavior: "instant" });
}

function announce(message) {
  if (!dom.liveRegion) return;
  dom.liveRegion.textContent = "";
  requestAnimationFrame(() => { dom.liveRegion.textContent = message; });
}

function setModal(modal, open, focusTarget = null) {
  if (!modal) return;
  if (open && !modal.open) modal.showModal();
  if (!open && modal.open) modal.close();
  if (open) requestAnimationFrame(() => focusTarget?.focus());
}

function displayTime(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function setMainTimer(milliseconds) {
  const safe = Math.max(0, milliseconds);
  dom.timer.textContent = displayTime(safe);
  dom.timer.dateTime = `PT${Math.ceil(safe / 1000)}S`;
}

function setRoundLabel(primary, secondary = "") {
  dom.roundLabel.replaceChildren(document.createTextNode(primary));
  if (secondary) {
    const span = document.createElement("span");
    span.textContent = ` ${secondary}`;
    dom.roundLabel.append(span);
  }
}

class ToneEngine {
  constructor() {
    this.context = null;
    this.output = null;
    this.volume = DEFAULT_SETTINGS.volume;
    this.available = true;
    this.previewSources = new Set();
  }

  async prepare() {
    if (!this.available) return false;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        this.available = false;
        return false;
      }
      if (!this.context) {
        this.context = new AudioContextClass({ latencyHint: "interactive" });
        this.output = this.context.createGain();
        this.output.gain.value = this.volume;
        this.output.connect(this.context.destination);
        this.context.addEventListener("statechange", () => handleAudioStateChange(this.context.state));
      }
      await this.context.resume();
      return this.context.state === "running";
    } catch {
      return false;
    }
  }

  setVolume(value) {
    this.volume = clamp(Number(value), 0, 1);
    if (this.output && this.context) this.output.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.01);
  }

  isReady() {
    return Boolean(this.context && this.output && this.context.state === "running");
  }

  tone({ frequency, endFrequency = frequency, start = 0, duration = 0.1, type = "sine", gain = 0.1, preview = false }) {
    if (!this.isReady()) return null;
    const begins = this.context.currentTime + start;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(Math.max(1, frequency), begins);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), begins + duration);
    envelope.gain.setValueAtTime(0.0001, begins);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), begins + Math.min(0.008, duration / 4));
    envelope.gain.exponentialRampToValueAtTime(0.0001, begins + duration);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    if (preview) {
      const source = { oscillator, envelope };
      this.previewSources.add(source);
      oscillator.addEventListener("ended", () => this.previewSources.delete(source), { once: true });
    }
    oscillator.start(begins);
    oscillator.stop(begins + duration + 0.02);
    return oscillator;
  }

  stopPreview() {
    const now = this.context?.currentTime;
    this.previewSources.forEach(({ oscillator, envelope }) => {
      try {
        if (Number.isFinite(now)) {
          envelope.gain.cancelScheduledValues(now);
          envelope.gain.setTargetAtTime(0.0001, now, 0.004);
          oscillator.stop(now + 0.018);
        } else oscillator.stop();
      } catch { /* The short preview may already have ended. */ }
    });
    this.previewSources.clear();
  }

  cue(code, { preview = false } = {}) {
    if (preview) this.stopPreview();
    createCueVoices(code).forEach((voice) => this.tone({ ...voice, preview }));
  }

  roundStart() {
    this.tone({ frequency: 540, duration: 0.08, type: "triangle", gain: 0.11 });
    this.tone({ frequency: 810, start: 0.11, duration: 0.16, type: "triangle", gain: 0.15 });
  }

  roundEnd() {
    this.tone({ frequency: 690, endFrequency: 520, duration: 0.46, type: "sine", gain: 0.16 });
    this.tone({ frequency: 345, endFrequency: 300, duration: 0.6, type: "triangle", gain: 0.1 });
  }

  complete() {
    [440, 554, 659].forEach((frequency, index) => this.tone({
      frequency,
      start: index * 0.13,
      duration: 0.3,
      type: "triangle",
      gain: 0.12,
    }));
  }
}

const audio = new ToneEngine();

async function requestWakeLock() {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  const generation = ++runtime.wakeLockGeneration;
  try {
    const sentinel = await navigator.wakeLock.request("screen");
    const wanted = generation === runtime.wakeLockGeneration
      && document.visibilityState === "visible"
      && ![STATES.SETUP, STATES.COMPLETE].includes(runtime.state);
    if (!wanted) {
      await sentinel.release().catch(() => {});
      return;
    }
    const previous = runtime.wakeLock;
    runtime.wakeLock = sentinel;
    sentinel.addEventListener("release", () => {
      if (runtime.wakeLock === sentinel) runtime.wakeLock = null;
    }, { once: true });
    if (previous && previous !== sentinel) await previous.release().catch(() => {});
  } catch {
    if (generation === runtime.wakeLockGeneration) runtime.wakeLock = null;
  }
}

async function releaseWakeLock() {
  runtime.wakeLockGeneration += 1;
  const sentinel = runtime.wakeLock;
  runtime.wakeLock = null;
  if (sentinel) await sentinel.release().catch(() => {});
}

function updateStartAvailability() {
  if (!dom.startButton) return;
  const volume = Number(dom.form?.elements.namedItem("volume")?.value ?? 0);
  const allowed = runtime.cameraGreen && volume > 0 && !runtime.cameraLoading
    && ![STATES.STARTING, STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE, STATES.REST].includes(runtime.state);
  dom.startButton.disabled = !allowed;
  const mode = dom.form?.elements.namedItem("mode")?.value || "amateur";
  const label = $('span', dom.startButton);
  if (label) {
    if (volume <= 0) label.textContent = "Raise cue volume to start";
    else if (!runtime.cameraGreen) label.textContent = "Camera green light required";
    else label.textContent = mode === "rope" ? "Start Rope" : `Start ${mode[0].toUpperCase()}${mode.slice(1)} challenge`;
  }
}

function handleAudioStateChange(state) {
  const running = state === "running";
  runtime.audioReady = running;
  dom.audioStatus.hidden = running;
  dom.audioStatus.textContent = running ? "" : "VOL AUDIO INTERRUPTED · SESSION FROZEN";
  const liveClock = [STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE].includes(runtime.state)
    || (runtime.state === STATES.REST && !runtime.roundReportAction);
  if (!running && liveClock) {
    pauseSession({ automatic: true });
    dom.pauseTitle.textContent = "VOL audio paused";
    dom.pausePosition.textContent = "No attacks can fire silently. Restore audio, then resume with a countdown.";
  }
}

function setCameraLight(status, label) {
  dom.cameraLight.dataset.status = status;
  dom.cameraLight.lastChild.textContent = ` ${label}`;
}

function setCameraStatus(message) {
  dom.cameraStatus.textContent = message;
}

function updateCameraChecks(signals, gateState) {
  const tracking = signals?.tracking || {};
  const values = {
    body: tracking.bodyTracked && tracking.bodyInFrame && !tracking.stepBack,
    hands: tracking.handsVisible && tracking.elbowsVisible,
    feet: tracking.feetVisible,
    light: tracking.lightingSufficient,
    stable: gateState?.greenLight,
  };
  dom.cameraChecks.forEach((item) => {
    const valid = Boolean(values[item.dataset.cameraCheck]);
    item.classList.toggle("is-valid", valid);
    item.dataset.checkStatus = valid ? "ready" : "pending";
    item.dataset.checkLabel ||= item.textContent.trim();
    item.setAttribute("aria-label", `${item.dataset.checkLabel}: ${valid ? "ready" : "pending"}`);
  });
}

function applyCameraGate(gateState, signals = runtime.lastSignals) {
  runtime.cameraGreen = Boolean(gateState?.greenLight);
  if (runtime.cameraGreen) {
    setCameraLight("green", runtime.syntheticCamera ? "DEV FIXTURE · GREEN" : "GREEN LIGHT");
    setCameraStatus(runtime.syntheticCamera
      ? "Synthetic vision fixture is active for deterministic testing. It is not a camera-recognition claim."
      : "Full body is stable. Start is unlocked while tracking stays green.");
  } else {
    setCameraLight(runtime.cameraOn || runtime.syntheticCamera ? "blocked" : "off", runtime.cameraOn ? "FRAMING" : "CAMERA OFF");
    setCameraStatus(gateState?.reason || "Camera must be on and stable before Start unlocks.");
  }
  updateCameraChecks(signals, gateState);
  dom.trackingStatus.classList.toggle("is-green", runtime.cameraGreen);
  dom.trackingStatus.classList.toggle("is-lost", !runtime.cameraGreen);
  dom.trackingStatus.lastChild.textContent = runtime.cameraGreen ? " TRACKING" : ` ${gateState?.reason || "TRACKING LOST"}`;
  updateStartAvailability();
}

function syntheticSignals() {
  return Object.freeze({
    tracking: Object.freeze({
      lightingSufficient: true,
      bodyTracked: true,
      bodyInFrame: true,
      feetVisible: true,
      handsVisible: true,
      elbowsVisible: true,
      torsoVisible: true,
      hipsVisible: true,
      stepBack: false,
    }),
    trackingConfidence: 1,
    evidence: Object.freeze({ ready: 1, restack: 1, compromised: 0 }),
    motionMagnitude: 0,
    commitmentMagnitude: 0,
    neutral: true,
    structure: Object.freeze({ leftHandHome: true, rightHandHome: true, organized: true, recovered: true, reliable: true }),
    geometry: null,
  });
}

async function stopRealCamera() {
  runtime.cameraGeneration += 1;
  cancelAnimationFrame(runtime.cameraRaf);
  runtime.cameraRaf = 0;
  if (runtime.cameraAdapter) await runtime.cameraAdapter.stop().catch(() => {});
  runtime.cameraOn = false;
  dom.cameraPreview.srcObject = null;
}

async function setSyntheticCamera(enabled) {
  if (enabled) await stopRealCamera();
  runtime.syntheticCamera = enabled;
  runtime.trackingGate.reset();
  runtime.visionBaseline = null;
  runtime.lastSignals = null;
  dom.cameraToggle.disabled = enabled;
  dom.cameraToggle.textContent = enabled ? "Synthetic fixture active" : "Turn camera on";
  $$('[name="cameraFacing"]').forEach((input) => { input.disabled = enabled; });
  if (enabled) {
    const signals = syntheticSignals();
    let gate;
    for (let index = 0; index < 6; index += 1) gate = runtime.trackingGate.update(signals, { timestampMs: performance.now() + index });
    runtime.lastSignals = signals;
    runtime.visionBaseline = signals;
    dom.cameraPlaceholder.hidden = false;
    dom.cameraPlaceholder.querySelector("strong").textContent = "DEV FIXTURE";
    dom.cameraPlaceholder.querySelector("span").textContent = "Synthetic observable events only";
    applyCameraGate(gate, signals);
  } else {
    dom.cameraPlaceholder.hidden = false;
    dom.cameraPlaceholder.querySelector("strong").textContent = "VOL’S EYES";
    dom.cameraPlaceholder.querySelector("span").textContent = "Video stays on this device";
    applyCameraGate(runtime.trackingGate.getState());
  }
  dom.developerPanel.hidden = !enabled || dom.trainingView.hidden;
}

function cameraErrorMessage(error) {
  if (error?.name === "NotAllowedError") return "CAMERA PERMISSION NEEDED · Allow camera access, then try again.";
  if (error?.name === "NotFoundError") return "NO CAMERA FOUND · Connect or enable a camera.";
  if (error?.name === "NotReadableError") return "CAMERA BUSY · Close other camera apps, then try again.";
  return "CAMERA COULD NOT START · Check browser camera support and try again.";
}

async function startRealCamera() {
  if (runtime.cameraLoading || runtime.syntheticCamera) return;
  runtime.cameraLoading = true;
  const generation = ++runtime.cameraGeneration;
  cancelAnimationFrame(runtime.cameraRaf);
  runtime.cameraRaf = 0;
  runtime.cameraOn = false;
  runtime.cameraGreen = false;
  runtime.trackingGate.reset();
  runtime.visionBaseline = null;
  runtime.lastSignals = null;
  dom.cameraToggle.disabled = true;
  dom.cameraToggle.textContent = "Loading camera…";
  $$('[name="cameraFacing"]').forEach((input) => { input.disabled = true; });
  setCameraLight("loading", "LOADING ON-DEVICE MODEL");
  setCameraStatus("Preparing local pose landmarks. The first start may take a moment.");
  updateStartAvailability();
  try {
    if (!runtime.cameraAdapter) runtime.cameraAdapter = await createPoseAdapter();
    if (generation !== runtime.cameraGeneration) return;
    const facing = dom.form?.elements.namedItem("cameraFacing")?.value || "user";
    await runtime.cameraAdapter.start(dom.cameraPreview, { facing });
    if (generation !== runtime.cameraGeneration) {
      await runtime.cameraAdapter.stop();
      return;
    }
    runtime.cameraOn = true;
    runtime.trackingGate.reset();
    runtime.visionBaseline = null;
    runtime.lastSignals = null;
    dom.cameraPreviewShell.dataset.facing = facing;
    dom.cameraPlaceholder.hidden = true;
    dom.cameraToggle.textContent = "Turn camera off";
    applyCameraGate(runtime.trackingGate.getState());
    runtime.cameraRaf = requestAnimationFrame(cameraLoop);
  } catch (error) {
    runtime.cameraOn = false;
    runtime.cameraGreen = false;
    runtime.trackingGate.reset();
    runtime.visionBaseline = null;
    runtime.lastSignals = null;
    dom.cameraPlaceholder.hidden = false;
    dom.cameraToggle.textContent = "Turn camera on";
    applyCameraGate(runtime.trackingGate.getState());
    setCameraLight("blocked", "CAMERA BLOCKED");
    setCameraStatus(cameraErrorMessage(error));
  } finally {
    runtime.cameraLoading = false;
    dom.cameraToggle.disabled = runtime.syntheticCamera;
    $$('[name="cameraFacing"]').forEach((input) => { input.disabled = runtime.syntheticCamera; });
    updateStartAvailability();
  }
}

async function toggleCamera() {
  if (runtime.cameraOn) {
    await stopRealCamera();
    runtime.trackingGate.reset();
    runtime.cameraGreen = false;
    runtime.visionBaseline = null;
    dom.cameraPlaceholder.hidden = false;
    dom.cameraToggle.textContent = "Turn camera on";
    applyCameraGate(runtime.trackingGate.getState());
  } else await startRealCamera();
}

function drawPose(landmarks) {
  const canvas = dom.poseOverlay;
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);
  if (!Array.isArray(landmarks)) return;
  context.fillStyle = "rgba(221,255,56,.78)";
  landmarks.forEach((point) => {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y) || (point.visibility ?? 1) < 0.65) return;
    context.beginPath();
    context.arc(point.x * width, point.y * height, Math.max(2, ratio * 2), 0, Math.PI * 2);
    context.fill();
  });
}

function cameraLoop(now) {
  runtime.cameraRaf = 0;
  if (!runtime.cameraOn || !runtime.cameraAdapter) return;
  if (now - runtime.lastVisionAt >= VISION_FRAME_MS) {
    runtime.lastVisionAt = now;
    try {
      const frame = runtime.cameraAdapter.detect(dom.cameraPreview, now);
      if (frame) {
        drawPose(frame.landmarks);
        const signals = createFrameSignals({
          landmarks: frame.landmarks,
          worldLandmarks: frame.worldLandmarks,
          brightness: frame.brightness,
          baseline: runtime.visionBaseline,
        });
        runtime.lastSignals = signals;
        const gate = runtime.trackingGate.update(signals, {
          active: [STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE].includes(runtime.state),
          timestampMs: now,
        });
        if (gate.greenLight && !runtime.visionBaseline) runtime.visionBaseline = signals;
        applyCameraGate(gate, signals);
        const trackedSessionState = [STATES.CHALLENGE, STATES.ROPE, STATES.COUNTDOWN].includes(runtime.state);
        const expiredRound = runtime.state === STATES.CHALLENGE && now >= runtime.roundEndsAt;
        if (expiredRound) {
          endChallengeRound(now);
        } else if (trackedSessionState && !gate.greenLight && (gate.coachPause || gate.event?.type === "trackingPause")) {
          enterCoachPause(gate.reason || "BODY OUT OF FRAME", now);
        } else if (gate.event?.type === "trackingResumeReady" && runtime.state === STATES.COACH_PAUSE) {
          runtime.visionBaseline = signals;
          beginCoachResume();
        }
        if (gate.greenLight && !expiredRound) processVisionFrame(signals, now);
      }
    } catch {
      if (runtime.state === STATES.CHALLENGE && now >= runtime.roundEndsAt) {
        endChallengeRound(now);
        runtime.cameraRaf = requestAnimationFrame(cameraLoop);
        return;
      }
      const invalid = {
        ...syntheticSignals(),
        tracking: { ...syntheticSignals().tracking, bodyTracked: false, bodyInFrame: false },
      };
      const active = [STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE].includes(runtime.state);
      const gate = runtime.trackingGate.update(invalid, { active, timestampMs: now });
      runtime.lastSignals = invalid;
      applyCameraGate(gate, invalid);
      if (active && !gate.greenLight) enterCoachPause(gate.reason || "BODY OUT OF FRAME", now);
    }
  }
  runtime.cameraRaf = requestAnimationFrame(cameraLoop);
}

function observationResultingState(observation, signals = runtime.lastSignals) {
  if (!observation?.clear || observation.responseClass === RESPONSE_CLASSES.UNCLEAR) return "UNCLEAR";
  if (observation.responseClass === RESPONSE_CLASSES.COMPROMISED) return "COMPROMISED";
  if ([RESPONSE_CLASSES.READY, RESPONSE_CLASSES.RESTACK].includes(observation.responseClass)) return "READY";
  if (observation.structure?.recovered || signals?.structure?.recovered) return "READY";
  if (observation.structure?.organized === false || signals?.structure?.organized === false) return "COMPROMISED";
  return "UNCLEAR";
}

function oppositeHandHomeForThreat(threat, observation) {
  const structure = observation?.structure;
  if (!threat || !structure || structure.reliable === false) return false;
  const incomingHand = resolveIncomingHand({
    volStance: threat.stanceContext.volStance,
    handRole: threat.handRole,
  });
  return incomingHand === "left"
    ? structure.rightHandHome === true
    : structure.leftHandHome === true;
}

function showCue(threat, label = "DEFEND") {
  dom.cueWord.textContent = runtime.settings.visualLabels && threat?.code ? threat.code : label;
  const definition = threat?.code ? getStrikeDefinition(threat.code) : null;
  dom.cueContext.textContent = runtime.settings.visualLabels && definition
    ? `${definition.label} · ${definition.handRole.toUpperCase()} HAND`
    : "READ · RESPOND · RECOVER";
  dom.cueOverlay.classList.add("is-visible");
  dom.cueOverlay.setAttribute("aria-hidden", "false");
  runtime.cueHideAt = performance.now() + CUE_VISUAL_MS;
}

function hideCue() {
  dom.cueOverlay.classList.remove("is-visible");
  dom.cueOverlay.setAttribute("aria-hidden", "true");
  runtime.cueHideAt = 0;
}

function showResponseFeedback(result, detail = "") {
  dom.responseResult.textContent = result;
  dom.responseDetail.textContent = detail;
  dom.responseFeedback.dataset.result = result.toLowerCase().replace(/\s+/g, "-");
  dom.responseFeedback.classList.toggle("is-wrong", /WRONG|HP|TRY AGAIN|ANTICIPATION|^-/.test(`${result} ${detail}`));
  dom.responseFeedback.classList.add("is-visible");
  dom.responseFeedback.setAttribute("aria-hidden", "false");
  runtime.feedbackHideAt = performance.now() + RESPONSE_FEEDBACK_MS;
}

function hideResponseFeedback() {
  dom.responseFeedback.classList.remove("is-visible");
  dom.responseFeedback.classList.remove("is-wrong");
  dom.responseFeedback.setAttribute("aria-hidden", "true");
  runtime.feedbackHideAt = 0;
}

function setTrainingState(state) {
  dom.trainingView.dataset.trainingState = state.toLowerCase().replaceAll("_", "-");
  runtime.state = state;
  const modalState = [STATES.PAUSED, STATES.COACH_PAUSE].includes(state);
  $$('.training-statusbar, .hp-panel, .timer-cluster, #rope-panel, #round-report, #training-controls, #developer-observation-panel', dom.trainingView)
    .forEach((element) => {
      element.toggleAttribute("inert", modalState);
      if (modalState) element.setAttribute("aria-hidden", "true");
      else element.removeAttribute("aria-hidden");
    });
  $('.skip-link')?.toggleAttribute("inert", modalState);
}

function updateHp(snapshot = runtime.scorer?.getSnapshot()) {
  const hp = snapshot?.hp ?? 20;
  dom.hpValue.textContent = String(hp);
  dom.hpFill.style.height = `${clamp(hp / 20, 0, 1) * 100}%`;
  dom.hpPanel.dataset.level = hp <= 5 ? "critical" : hp <= 10 ? "warning" : "ready";
  dom.hpPanel.classList.toggle("is-low", hp <= 5);
}

function updateVolIdentity(stance = runtime.vol?.getSnapshot()?.volStance || runtime.settings.volStance) {
  const mode = runtime.settings.mode === "rope" ? "ROPE" : runtime.settings.mode.toUpperCase();
  dom.modeLabel.textContent = `VOL · ${mode}`;
  dom.volStanceLive.textContent = `VOL: ${String(stance).toUpperCase()}`;
}

function resetSessionRuntime() {
  cancelAnimationFrame(runtime.sessionRaf);
  runtime.sessionRaf = 0;
  runtime.sessionId = makeId("vol-session");
  runtime.sessionKind = runtime.settings.mode === "rope" ? "rope" : "challenge";
  runtime.sessionStartedAt = new Date().toISOString();
  runtime.currentRound = 0;
  runtime.roundStartedAt = 0;
  runtime.roundEndsAt = 0;
  runtime.restEndsAt = 0;
  runtime.countdownStartedAt = 0;
  runtime.countdownPurpose = null;
  runtime.preparedThreat = null;
  runtime.nextThreatAt = null;
  runtime.activeThreat = null;
  runtime.ropeCueAt = null;
  runtime.ropeResponseDeadline = null;
  runtime.ropeNeutralFrames = 0;
  runtime.ropePaceMs = runtime.syntheticCamera ? 360 : 1200;
  runtime.ropeCoachPauses = 0;
  runtime.roundReportAction = null;
  runtime.pauseSnapshot = null;
  runtime.coachSnapshot = null;
  runtime.activeHistoryId = null;
  runtime.chassisByRound = new Map();
  runtime.commitmentSequence = 0;
  runtime.comboSequence = 0;
  runtime.audioReady = audio.isReady();
  runtime.anticipation.reset();
  runtime.intervalGenerator = createIntervalGenerator({
    minMs: runtime.settings.minInterval * 1000,
    maxMs: runtime.settings.maxInterval * 1000,
    rng: secureRandom,
  });
  if (runtime.sessionKind === "challenge") {
    runtime.scorer = createChallengeScorer({
      sessionId: runtime.sessionId,
      scheduledRounds: runtime.settings.rounds,
      mode: runtime.settings.mode,
    });
    runtime.vol = createVolEngine({
      mode: runtime.settings.mode.toUpperCase(),
      stance: runtime.settings.volStance.toUpperCase(),
      challengeId: runtime.sessionId,
      rng: secureRandom,
    });
    runtime.rope = null;
  } else {
    runtime.scorer = null;
    runtime.vol = null;
    runtime.rope = createRopeSession({ volStance: runtime.settings.volStance });
  }
}

function configureTrainingShell() {
  const challenge = runtime.sessionKind === "challenge";
  dom.trainingView.dataset.sessionKind = runtime.sessionKind;
  dom.hpPanel.hidden = !challenge;
  dom.ropePanel.hidden = challenge;
  dom.roundReport.hidden = true;
  dom.roundReportContinue.hidden = true;
  dom.phaseLabel.hidden = !challenge;
  dom.timer.hidden = !challenge;
  dom.developerPanel.hidden = !runtime.syntheticCamera;
  dom.audioStatus.hidden = true;
  dom.coachOverlay.classList.remove("is-visible");
  dom.coachOverlay.setAttribute("aria-hidden", "true");
  dom.pauseOverlay.classList.remove("is-visible");
  dom.pauseOverlay.setAttribute("aria-hidden", "true");
  hideCue();
  hideResponseFeedback();
  updateHp();
  updateVolIdentity();
  setRoundLabel(challenge ? "ROUND 1" : "ROPE · ROUND 1", challenge ? `/ ${runtime.settings.rounds}` : "COACH");
}

async function beginSession() {
  if (!runtime.cameraGreen) {
    showFormErrors(["Hold a stable full-body frame until the camera gate is green."]);
    return;
  }
  const result = getFormSettings();
  if (result.errors.length) {
    showFormErrors(result.errors);
    return;
  }
  if (result.settings.volume <= 0) {
    showFormErrors(["Raise cue volume above zero. Audio is the required attack signal."]);
    return;
  }
  const generation = ++runtime.startGeneration;
  runtime.previewGeneration = (runtime.previewGeneration || 0) + 1;
  audio.stopPreview();
  setTrainingState(STATES.STARTING);
  dom.startButton.disabled = true;
  showFormErrors([]);
  audio.setVolume(result.settings.volume);
  const ready = await audio.prepare();
  if (generation !== runtime.startGeneration || runtime.state !== STATES.STARTING) return;
  if (document.hidden) {
    runtime.state = STATES.SETUP;
    showFormErrors(["Return to this tab, then start again so the opening countdown remains visible."]);
    updateStartAvailability();
    return;
  }
  if (!runtime.cameraGreen) {
    runtime.state = STATES.SETUP;
    showFormErrors(["Tracking changed while audio was preparing. Re-establish the green camera gate, then start again."]);
    updateStartAvailability();
    return;
  }
  if (!ready) {
    runtime.state = STATES.SETUP;
    showFormErrors(["VOL audio is unavailable. Check browser audio permission or choose another browser, then try again."]);
    updateStartAvailability();
    return;
  }
  runtime.audioReady = true;
  dom.audioStatus.hidden = true;
  runtime.settings = result.settings;
  runtime.syntheticCamera = result.settings.syntheticCamera;
  writeStored(STORAGE.settings, { ...result.settings, syntheticCamera: false });
  resetSessionRuntime();
  configureTrainingShell();
  showView("training", { focus: false });
  requestWakeLock();
  startCountdown("sessionStart");
  runtime.sessionRaf = requestAnimationFrame(sessionTick);
}

function startCountdown(purpose) {
  runtime.countdownPurpose = purpose;
  runtime.countdownStartedAt = performance.now();
  setTrainingState(STATES.COUNTDOWN);
  dom.countdownOverlay.classList.add("is-visible");
  dom.countdownOverlay.setAttribute("aria-hidden", "false");
  dom.countdownPrompt.textContent = purpose === "coachResume" ? "TRACKING RESTORED" : "GET READY";
  dom.countdownValue.textContent = "";
  dom.phaseLabel.textContent = "GET READY";
  dom.pauseButton.disabled = false;
  announce("Get ready. Countdown begins.");
}

function finishCountdown(now) {
  if (!runtime.cameraGreen) {
    enterCoachPause(runtime.trackingGate.getState().reason || "TRACKING NOT READY", now);
    return;
  }
  const purpose = runtime.countdownPurpose;
  dom.countdownOverlay.classList.remove("is-visible");
  dom.countdownOverlay.setAttribute("aria-hidden", "true");
  runtime.countdownPurpose = null;
  if (purpose === "sessionStart") {
    if (runtime.sessionKind === "challenge") startChallengeRound(now);
    else startRopeRound(now);
    return;
  }
  if (purpose === "nextRound") {
    startChallengeRound(now);
    return;
  }
  if (purpose === "ropeRoundTwo") {
    runtime.rope.continueToRoundTwo();
    startRopeRound(now);
    return;
  }
  if (purpose === "coachResume") {
    resumeFromCoachPause(now);
    return;
  }
  if (purpose === "manualResume") resumeFromManualPause(now);
}

function updateCountdown(now) {
  const elapsed = now - runtime.countdownStartedAt;
  const remaining = COUNTDOWN_MS - elapsed;
  if (remaining <= 0) {
    finishCountdown(now);
    return;
  }
  dom.countdownValue.textContent = elapsed < 500 ? "" : String(Math.max(1, Math.ceil(remaining / 1000)));
}

function startChallengeRound(now) {
  runtime.currentRound += 1;
  runtime.roundStartedAt = now;
  runtime.roundEndsAt = now + runtime.settings.roundDuration * 1000;
  runtime.restEndsAt = 0;
  runtime.chassisByRound.set(runtime.currentRound, createChassisTracker());
  runtime.scorer.beginRound({ round: runtime.currentRound, timestampMs: now });
  runtime.anticipation.reset();
  runtime.anticipation.setEnabled(true);
  setTrainingState(STATES.CHALLENGE);
  dom.pauseButton.disabled = false;
  dom.roundReport.hidden = true;
  dom.phaseLabel.textContent = "READ · RESPOND · RECOVER";
  setRoundLabel(`ROUND ${runtime.currentRound}`, `/ ${runtime.settings.rounds}`);
  setMainTimer(runtime.roundEndsAt - now);
  updateHp();
  audio.roundStart();
  announce(`Round ${runtime.currentRound}. VOL is live.`);
  prepareNextChallengeThreat(now, { fresh: true });
}

function cancelPreparedVolThreat() {
  if (runtime.vol?.getPreparedThreat()) runtime.vol.cancelPreparedThreat();
  runtime.preparedThreat = null;
  runtime.nextThreatAt = null;
}

function closePendingVolAsUnclear() {
  const pending = runtime.vol?.getPendingThreat();
  if (pending) runtime.vol.closeThreatAsUnclear(pending.id);
}

function prepareNextChallengeThreat(now, { fresh = false } = {}) {
  if (runtime.state !== STATES.CHALLENGE || runtime.activeThreat || runtime.preparedThreat) return;
  if (now >= runtime.roundEndsAt - ROUND_END_GUARD_MS) return;
  const prepared = runtime.vol.prepareThreat({ round: runtime.currentRound });
  runtime.preparedThreat = prepared;
  updateVolIdentity(prepared.stanceContext.volStance);
  const delay = fresh
    ? FRESH_ATTACK_DELAY_MS
    : prepared.opponentContext.internalResetBefore
      ? runtime.intervalGenerator.next()
      : FOLLOW_UP_MIN_MS + secureRandom() * (FOLLOW_UP_MAX_MS - FOLLOW_UP_MIN_MS);
  runtime.nextThreatAt = now + delay;
  if (runtime.nextThreatAt >= runtime.roundEndsAt - ROUND_END_GUARD_MS) cancelPreparedVolThreat();
}

function fireChallengeThreat(now) {
  if (!runtime.preparedThreat || now >= runtime.roundEndsAt - ROUND_END_GUARD_MS) {
    cancelPreparedVolThreat();
    return;
  }
  const threat = runtime.vol.commitPreparedThreat({ actualTimestampMs: now, atMs: now });
  runtime.preparedThreat = null;
  runtime.nextThreatAt = null;
  let scorerState = runtime.scorer.getSnapshot();
  if (threat.opponentContext.internalResetBefore && scorerState.activeComboId) {
    runtime.scorer.closeCombo({
      comboId: scorerState.activeComboId,
      timestampMs: now,
      reason: "volReset",
    });
    scorerState = runtime.scorer.getSnapshot();
  }
  if (!scorerState.activeComboId) {
    runtime.comboSequence += 1;
    runtime.scorer.startCombo({
      comboId: `${runtime.sessionId}:combo-segment-${runtime.comboSequence}`,
      round: runtime.currentRound,
      timestampMs: now,
      intent: threat.intent,
      opponentState: threat.opponentContext,
    });
    scorerState = runtime.scorer.getSnapshot();
  }
  runtime.scorer.openThreatWindow({
    threatId: threat.id,
    comboId: scorerState.activeComboId,
    code: threat.code,
    volStance: threat.stanceContext.volStance,
    round: runtime.currentRound,
    cueTimestampMs: now,
    intent: threat.intent,
    opponentState: threat.opponentContext,
  });
  runtime.activeThreat = {
    threat,
    deadlineAt: now + runtime.settings.responseWindow * 1000,
    pendingPull: null,
    neutralFrames: 0,
  };
  audio.cue(threat.code);
  showCue(threat);
}

function recordChassisObservation(observation, { restack = false } = {}) {
  const tracker = runtime.chassisByRound.get(runtime.currentRound);
  if (!tracker) return;
  tracker.record({
    resultingState: observationResultingState(observation),
    clear: observation?.clear === true,
    restack,
    hardDisqualifiers: observation?.hardDisqualifiers || {},
  });
}

function resolveChallengeThreat(observation, now, { recovered = false } = {}) {
  const active = runtime.activeThreat;
  if (!active || runtime.state !== STATES.CHALLENGE) return;
  const responseClass = observation?.responseClass || RESPONSE_CLASSES.UNCLEAR;
  const resultingState = observationResultingState(observation);
  const resolution = runtime.scorer.recordResponse({
    threatId: active.threat.id,
    responseClass,
    responseTimestampMs: now,
    confidence: Number.isFinite(observation?.confidence) ? observation.confidence : null,
    oppositeHandHome: oppositeHandHomeForThreat(active.threat, observation),
    recovered,
    resultingState,
    chassisEvidence: observation?.structure || null,
  });
  runtime.vol.observeResponse({
    threatId: active.threat.id,
    evidence: resolution.outcome === "unclear" ? "UNCLEAR" : "CLEAR",
    outcome: resolution.outcome,
    responseClass: resolution.outcome === "unclear" ? null : responseClass,
  });
  recordChassisObservation(observation, { restack: recovered });
  runtime.activeThreat = null;
  hideCue();
  updateHp(resolution.snapshot);
  if (resolution.outcome === "correct") {
    showResponseFeedback(`+${resolution.scoreDelta}`, `CLEAR · CHAIN ${resolution.multiplierStep}`);
  } else if (resolution.outcome === "wrong") {
    showResponseFeedback(`${resolution.hpDelta} HP`, `${active.threat.code} · WRONG READ`);
  } else {
    showResponseFeedback("UNCLEAR", "NO HP OR LEARNING CHANGE");
  }
  if (resolution.snapshot.status === "ended" || resolution.snapshot.hp <= 0) {
    completeChallenge("hpDepleted", now);
    return;
  }
  prepareNextChallengeThreat(now);
}

function processChallengeFrame(signals, now) {
  if (runtime.state !== STATES.CHALLENGE) return;
  if (runtime.activeThreat) {
    if (runtime.activeThreat.pendingPull) {
      const recovery = classifyObservableResponse(signals, { phase: "recovery" });
      if (recovery.clear && [RESPONSE_CLASSES.RESTACK, RESPONSE_CLASSES.READY].includes(recovery.responseClass)) {
        resolveChallengeThreat({
          ...runtime.activeThreat.pendingPull,
          structure: recovery.structure,
          clear: true,
        }, now, { recovered: true });
      } else if (recovery.clear && recovery.responseClass === RESPONSE_CLASSES.COMPROMISED) {
        resolveChallengeThreat(runtime.activeThreat.pendingPull, now, { recovered: false });
      }
      return;
    }
    const response = classifyObservableResponse(signals);
    if (response.clear && COMMITMENT_CLASSES.has(response.responseClass)) {
      if (response.responseClass === RESPONSE_CLASSES.PULL) {
        runtime.activeThreat.pendingPull = response;
        showResponseFeedback("RECOVER", "RE-STACK TO COMPLETE THE PULL");
      } else resolveChallengeThreat(response, now);
      return;
    }
    const neutral = classifyObservableResponse(signals, { phase: "neutral" });
    runtime.activeThreat.neutralFrames = neutral.clear && neutral.responseClass === RESPONSE_CLASSES.READY
      ? runtime.activeThreat.neutralFrames + 1
      : 0;
    return;
  }

  const response = classifyObservableResponse(signals);
  const neutral = classifyObservableResponse(signals, { phase: "neutral" });
  const observation = response.clear && COMMITMENT_CLASSES.has(response.responseClass) ? response : neutral;
  const anticipation = runtime.anticipation.update(observation, { active: true, timestampMs: now });
  if (anticipation.event?.type === "anticipation") {
    runtime.commitmentSequence += 1;
    const result = runtime.scorer.recordAnticipation({
      commitmentId: `${runtime.sessionId}:commitment-${runtime.commitmentSequence}`,
      movementClass: anticipation.event.responseClass,
      timestampMs: now,
      commitmentStartedAtMs: now,
      isClearCommitment: true,
    });
    showResponseFeedback("-1", "ANTICIPATION · WAIT FOR VOL");
    updateHp(result.snapshot);
  } else if (neutral.clear && neutral.neutral && neutral.responseClass === RESPONSE_CLASSES.READY
    && runtime.anticipation.getState().armed) {
    runtime.scorer.rearmAnticipation({ timestampMs: now, observableState: RESPONSE_CLASSES.READY });
  }
}

function expireChallengeThreat(now) {
  if (!runtime.activeThreat) return;
  if (runtime.activeThreat.pendingPull) {
    resolveChallengeThreat(runtime.activeThreat.pendingPull, now, { recovered: false });
    return;
  }
  if (runtime.activeThreat.neutralFrames >= 3) {
    resolveChallengeThreat({
      responseClass: RESPONSE_CLASSES.READY,
      clear: true,
      confidence: 1,
      neutral: true,
      structure: runtime.lastSignals?.structure || { organized: true, reliable: true },
    }, now);
    return;
  }
  resolveChallengeThreat({
    responseClass: RESPONSE_CLASSES.UNCLEAR,
    clear: false,
    confidence: 0,
    neutral: false,
    structure: runtime.lastSignals?.structure || null,
  }, now);
}

function ropeDefenseLabel(rep) {
  return rep?.assignedDefenseLabel || "ANY CANONICAL DEFENSE";
}

function renderRopePresentation() {
  const state = runtime.rope.getState();
  const presentation = state.presentation;
  runtime.currentRound = state.round;
  setRoundLabel(`ROPE · ROUND ${state.round}`, state.round === 1 ? "COACH" : "RECOGNITION");
  dom.ropeProgress.textContent = `ROUND ${state.round} · ${state.round === 1 ? "COACH" : "RECOGNITION"} · REP ${state.repIndex + 1} / ${state.curriculumRepCount}`;
  dom.ropePhase.textContent = state.round === 1 ? "BUILD THE BLADE" : "HEAR IT FIRST";
  dom.ropeCode.textContent = presentation?.visibleCode || "?";
  if (presentation?.visibleDefenseAssignment) dom.ropeDefense.textContent = presentation.visibleDefenseAssignment;
  else if (presentation?.visibleDefenseOptions?.length) dom.ropeDefense.textContent = presentation.visibleDefenseOptions.join(" · ");
  else dom.ropeDefense.textContent = state.round === 2 ? "LISTEN · READ · RESPOND" : ropeDefenseLabel(state.currentRep);
  dom.ropeFeedback.textContent = presentation?.action || "SET · LISTEN";
}

function startRopeRound(now) {
  const state = runtime.rope.getState();
  runtime.currentRound = state.round;
  runtime.ropeCueAt = now + runtime.ropePaceMs;
  runtime.ropeResponseDeadline = null;
  runtime.ropeNeutralFrames = 0;
  setTrainingState(STATES.ROPE);
  dom.pauseButton.disabled = false;
  dom.roundReport.hidden = true;
  dom.roundReportContinue.hidden = true;
  renderRopePresentation();
  audio.roundStart();
  announce(`Rope round ${state.round}. ${state.round === 1 ? "Code and defense are shown before sound." : "Sound first."}`);
}

function fireRopeCue(now) {
  const rep = runtime.rope.getCurrentRep();
  if (!rep || runtime.rope.getState().phase !== "awaitingResponse") return;
  renderRopePresentation();
  runtime.rope.recordCuePlayed();
  runtime.ropeCueAt = null;
  runtime.ropeResponseDeadline = now + runtime.settings.responseWindow * 1000;
  runtime.ropeNeutralFrames = 0;
  audio.cue(rep.code);
  showCue({ code: rep.code });
}

function handleRopeAction(result, now) {
  renderRopePresentation();
  if (result.outcome === "wrong") {
    showResponseFeedback("TRY AGAIN", "SAME MAPPING · CLEAN REP REQUIRED");
    runtime.ropeCueAt = now + runtime.ropePaceMs;
    runtime.ropeResponseDeadline = null;
    return;
  }
  if (result.outcome === "unclear") {
    showResponseFeedback("UNCLEAR", "NO CORRECTION RECORDED · REPLAYING");
    runtime.ropeCueAt = now + runtime.ropePaceMs;
    runtime.ropeResponseDeadline = null;
    return;
  }
  if (result.action === ROPE_ACTIONS.RE_STACK) {
    showResponseFeedback("CLEAR", "RE-STACK BEFORE THE NEXT SOUND");
    runtime.ropeResponseDeadline = null;
    return;
  }
  if (result.action === ROPE_ACTIONS.NEXT_REP) {
    showResponseFeedback("READY", "NEXT CLEAN REP");
    runtime.ropeCueAt = now + runtime.ropePaceMs;
    runtime.ropeResponseDeadline = null;
    return;
  }
  if (result.action === ROPE_ACTIONS.ROUND_COMPLETE) {
    showRopeRoundBreak();
    return;
  }
  if (result.action === ROPE_ACTIONS.ROPE_COMPLETE) completeRope(true);
}

function processRopeFrame(signals, now) {
  if (runtime.state !== STATES.ROPE) return;
  const state = runtime.rope.getState();
  if (state.phase === "awaitingRestack") {
    const recovery = classifyObservableResponse(signals, { phase: "recovery" });
    if (recovery.clear) handleRopeAction(runtime.rope.recordRestack(recovery), now);
    return;
  }
  if (!runtime.ropeResponseDeadline) return;
  const response = classifyObservableResponse(signals);
  if (response.clear && COMMITMENT_CLASSES.has(response.responseClass)) {
    hideCue();
    handleRopeAction(runtime.rope.recordResponse({
      ...response,
      oppositeHandHome: oppositeHandHomeForThreat({
        ...state.currentRep,
        handRole: getStrikeDefinition(state.currentRep.code).handRole,
        stanceContext: { volStance: runtime.settings.volStance },
      }, response),
    }), now);
    return;
  }
  const neutral = classifyObservableResponse(signals, { phase: "neutral" });
  runtime.ropeNeutralFrames = neutral.clear && neutral.responseClass === RESPONSE_CLASSES.READY
    ? runtime.ropeNeutralFrames + 1
    : 0;
}

function expireRopeResponse(now) {
  if (!runtime.ropeResponseDeadline) return;
  const observation = runtime.ropeNeutralFrames >= 3
    ? { responseClass: RESPONSE_CLASSES.READY, confidence: 1, structure: runtime.lastSignals?.structure }
    : { responseClass: RESPONSE_CLASSES.UNCLEAR, confidence: 0, structure: runtime.lastSignals?.structure };
  hideCue();
  handleRopeAction(runtime.rope.recordResponse(observation), now);
}

function showRopeRoundBreak() {
  setTrainingState(STATES.REST);
  runtime.ropeCueAt = null;
  runtime.ropeResponseDeadline = null;
  const report = runtime.rope.getReadinessReport();
  dom.ropePanel.hidden = true;
  dom.roundReport.hidden = false;
  dom.roundReportTitle.textContent = "Rope Round 1 complete";
  dom.roundReportScore.textContent = "TEACH";
  dom.roundReportSuccess.textContent = String(report.cueResponseAccuracy.correct);
  dom.roundReportWrong.textContent = String(Object.values(report.correctionsByCode).reduce((sum, value) => sum + value, 0));
  dom.roundReportHp.textContent = "—";
  dom.roundReportChassis.textContent = `${report.cleanRestacks}/${report.restackOpportunities} RE-STACKS`;
  dom.roundReportTotal.textContent = String(report.observableRepsCompleted);
  dom.roundReportContinue.hidden = false;
  dom.pauseButton.disabled = true;
  dom.roundReportContinue.textContent = "Begin recognition round";
  runtime.roundReportAction = () => startCountdown("ropeRoundTwo");
  announce("Rope coach round complete. Press Begin recognition round when ready.");
  requestAnimationFrame(() => dom.roundReportContinue.focus());
}

function processVisionFrame(signals, now) {
  if (runtime.state === STATES.CHALLENGE) {
    if (now >= runtime.roundEndsAt) {
      endChallengeRound(now);
      return;
    }
    if (runtime.activeThreat && now >= runtime.activeThreat.deadlineAt) {
      expireChallengeThreat(now);
      return;
    }
    processChallengeFrame(signals, now);
  } else if (runtime.state === STATES.ROPE) {
    if (runtime.ropeResponseDeadline && now >= runtime.ropeResponseDeadline) {
      expireRopeResponse(now);
      return;
    }
    processRopeFrame(signals, now);
  }
}

function currentChassisGrade(round = runtime.currentRound) {
  return runtime.chassisByRound.get(round)?.snapshot().grade || "UNCLEAR";
}

function showChallengeRoundReport(report, finalRound) {
  setTrainingState(STATES.REST);
  runtime.restEndsAt = 0;
  dom.phaseLabel.textContent = "ROUND REPORT";
  dom.roundReport.hidden = false;
  dom.roundReportTitle.textContent = `Round ${report.round} complete`;
  dom.roundReportScore.textContent = String(report.roundScore);
  dom.roundReportSuccess.textContent = String(report.successfulDefenses);
  dom.roundReportWrong.textContent = String(report.wrongReads);
  dom.roundReportHp.textContent = String(report.hpRemaining);
  dom.roundReportChassis.textContent = report.chassisGrade;
  dom.roundReportTotal.textContent = String(report.runningScore);
  dom.roundReportContinue.hidden = false;
  dom.pauseButton.disabled = true;
  dom.roundReportContinue.textContent = finalRound
    ? "View session report"
    : runtime.settings.restDuration > 0 ? "Begin rest" : "Start next round";
  runtime.roundReportAction = finalRound
    ? () => completeChallenge("completed", performance.now())
    : () => {
      if (runtime.settings.restDuration > 0) beginRest(performance.now());
      else startCountdown("nextRound");
    };
  requestAnimationFrame(() => dom.roundReportContinue.focus());
}

function endChallengeRound(now) {
  if (runtime.state !== STATES.CHALLENGE) return;
  setMainTimer(0);
  closePendingVolAsUnclear();
  cancelPreparedVolThreat();
  runtime.activeThreat = null;
  hideCue();
  runtime.anticipation.setEnabled(false);
  const endedRound = runtime.currentRound;
  const result = runtime.scorer.endRound({ round: endedRound, timestampMs: now });
  audio.roundEnd();
  const report = createRoundReport({
    round: endedRound,
    events: runtime.scorer.getEvents(),
    scorerSnapshot: result.snapshot,
    chassisGrade: currentChassisGrade(endedRound),
  });
  showChallengeRoundReport(report, endedRound >= runtime.settings.rounds);
  announce(`Round ${endedRound} complete. Score ${report.roundScore}. ${report.hpRemaining} HP remaining. Press ${endedRound >= runtime.settings.rounds ? "View session report" : "Continue"} when ready.`);
}

function beginRest(now) {
  dom.roundReport.hidden = true;
  dom.roundReportContinue.hidden = true;
  setTrainingState(STATES.REST);
  dom.pauseButton.disabled = false;
  runtime.restEndsAt = now + runtime.settings.restDuration * 1000;
  dom.phaseLabel.textContent = "REST · RESET YOUR CHASSIS";
  setMainTimer(runtime.restEndsAt - now);
  setRoundLabel(`REST AFTER ROUND ${runtime.currentRound}`, `NEXT: ${runtime.currentRound + 1}`);
  announce(`Rest. Round ${runtime.currentRound + 1} is next.`);
}

function sessionTick(now) {
  runtime.sessionRaf = 0;
  if (runtime.cueHideAt && now >= runtime.cueHideAt) hideCue();
  if (runtime.feedbackHideAt && now >= runtime.feedbackHideAt) hideResponseFeedback();
  if (runtime.state === STATES.CHALLENGE && now >= runtime.roundEndsAt) endChallengeRound(now);
  if ([STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE].includes(runtime.state) && !audio.isReady()) {
    pauseSession({ automatic: true });
    dom.pauseTitle.textContent = "VOL audio paused";
    dom.pausePosition.textContent = "No attacks can fire silently. Restore audio, then resume with a countdown.";
  }
  if (runtime.state === STATES.COUNTDOWN) updateCountdown(now);
  else if (runtime.state === STATES.CHALLENGE) {
    setMainTimer(runtime.roundEndsAt - now);
    if (runtime.activeThreat && now >= runtime.activeThreat.deadlineAt) expireChallengeThreat(now);
    else if (runtime.preparedThreat && now >= runtime.nextThreatAt) fireChallengeThreat(now);
  } else if (runtime.state === STATES.ROPE) {
    if (runtime.ropeCueAt && now >= runtime.ropeCueAt) fireRopeCue(now);
    else if (runtime.ropeResponseDeadline && now >= runtime.ropeResponseDeadline) expireRopeResponse(now);
  } else if (runtime.state === STATES.REST && runtime.restEndsAt > 0) {
    setMainTimer(runtime.restEndsAt - now);
    if (now >= runtime.restEndsAt) {
      runtime.restEndsAt = 0;
      startCountdown("nextRound");
    }
  } else if (runtime.state === STATES.COACH_PAUSE) {
    const gate = runtime.trackingGate.getState();
    dom.coachProgress.textContent = gate.greenLight
      ? "Stable frame found. Preparing the restart countdown."
      : `${gate.stableFrames} / ${gate.requiredFrames} stable frames · timer, HP, score, and VOL remain frozen.`;
  }
  if (![STATES.SETUP, STATES.COMPLETE].includes(runtime.state)) {
    runtime.sessionRaf = requestAnimationFrame(sessionTick);
  }
}

function interruptChallenge(now, reason) {
  closePendingVolAsUnclear();
  cancelPreparedVolThreat();
  runtime.activeThreat = null;
  hideCue();
  const snapshot = runtime.scorer?.getSnapshot();
  if (snapshot?.currentRound !== null) {
    runtime.scorer.cancelActiveAttack({ timestampMs: now, reason });
  }
  runtime.anticipation.setEnabled(false);
}

function pauseSession({ automatic = false } = {}) {
  if (runtime.roundReportAction) return;
  if (![STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE, STATES.REST].includes(runtime.state)) return;
  const now = performance.now();
  if (runtime.state === STATES.CHALLENGE && now >= runtime.roundEndsAt) {
    endChallengeRound(now);
    return;
  }
  const previousState = runtime.state;
  runtime.resumeGeneration += 1;
  runtime.pauseSnapshot = {
    previousState,
    countdownPurpose: runtime.countdownPurpose,
    roundRemaining: Math.max(0, runtime.roundEndsAt - now),
    restRemaining: Math.max(0, runtime.restEndsAt - now),
    ropeCueRemaining: runtime.ropeCueAt ? Math.max(0, runtime.ropeCueAt - now) : null,
    automatic,
  };
  if (previousState === STATES.CHALLENGE) interruptChallenge(now, automatic ? "backgroundPause" : "manualPause");
  if (previousState === STATES.ROPE) {
    runtime.ropeCueAt = null;
    runtime.ropeResponseDeadline = null;
    hideCue();
  }
  setTrainingState(STATES.PAUSED);
  dom.countdownOverlay.classList.remove("is-visible");
  dom.countdownOverlay.setAttribute("aria-hidden", "true");
  dom.pauseTitle.textContent = automatic ? "Paused while away" : "Paused";
  dom.pausePosition.textContent = previousState === STATES.CHALLENGE
    ? `Round ${runtime.currentRound} · ${displayTime(runtime.pauseSnapshot.roundRemaining)} remaining`
    : previousState === STATES.REST
      ? `Rest · ${displayTime(runtime.pauseSnapshot.restRemaining)} remaining`
      : previousState === STATES.ROPE ? `Rope Round ${runtime.currentRound}` : "Countdown will restart";
  dom.pauseOverlay.classList.add("is-visible");
  dom.pauseOverlay.setAttribute("aria-hidden", "false");
  releaseWakeLock();
  requestAnimationFrame(() => dom.resumeButton.focus());
}

async function requestResume() {
  if (runtime.state !== STATES.PAUSED) return;
  const generation = ++runtime.resumeGeneration;
  dom.resumeButton.disabled = true;
  dom.pauseEndButton.disabled = true;
  const ready = await audio.prepare();
  if (generation !== runtime.resumeGeneration || runtime.state !== STATES.PAUSED || dom.endModal.open) return;
  dom.resumeButton.disabled = false;
  dom.pauseEndButton.disabled = false;
  if (document.hidden) {
    dom.pausePosition.textContent = "Return to this tab to resume safely.";
    return;
  }
  if (!runtime.cameraGreen) {
    dom.pausePosition.textContent = "Re-establish the green camera gate before resuming.";
    return;
  }
  if (!ready) {
    dom.pausePosition.textContent = "VOL audio is unavailable. Check audio permission before resuming.";
    return;
  }
  runtime.audioReady = true;
  dom.pauseOverlay.classList.remove("is-visible");
  dom.pauseOverlay.setAttribute("aria-hidden", "true");
  requestWakeLock();
  if (runtime.pauseSnapshot?.previousState === STATES.COUNTDOWN) {
    startCountdown(runtime.pauseSnapshot.countdownPurpose || "sessionStart");
  } else startCountdown("manualResume");
}

function resumeFromManualPause(now) {
  const snapshot = runtime.pauseSnapshot;
  runtime.pauseSnapshot = null;
  if (!snapshot) return;
  if (snapshot.previousState === STATES.CHALLENGE) {
    runtime.roundEndsAt = now + snapshot.roundRemaining;
    setTrainingState(STATES.CHALLENGE);
    runtime.anticipation.reset();
    prepareNextChallengeThreat(now, { fresh: true });
  } else if (snapshot.previousState === STATES.ROPE) {
    setTrainingState(STATES.ROPE);
    runtime.ropeCueAt = now + runtime.ropePaceMs;
    renderRopePresentation();
  } else if (snapshot.previousState === STATES.REST) {
    setTrainingState(STATES.REST);
    runtime.restEndsAt = now + snapshot.restRemaining;
  }
}

function enterCoachPause(reason, now = performance.now()) {
  if (![STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE].includes(runtime.state)) return;
  const previousState = runtime.state;
  const continuingResume = previousState === STATES.COUNTDOWN
    && runtime.countdownPurpose === "coachResume"
    && runtime.coachSnapshot;
  if (!continuingResume) {
    runtime.coachSnapshot = {
      previousState,
      countdownPurpose: runtime.countdownPurpose,
      roundRemaining: Math.max(0, runtime.roundEndsAt - now),
    };
  }
  if (previousState === STATES.CHALLENGE) {
    closePendingVolAsUnclear();
    cancelPreparedVolThreat();
    runtime.activeThreat = null;
    const scorerState = runtime.scorer.getSnapshot();
    if (scorerState.currentRound !== null && !scorerState.coachPaused) {
      runtime.scorer.coachPause({ timestampMs: now, reason, round: runtime.currentRound });
    }
    runtime.anticipation.setEnabled(false);
  } else if (previousState === STATES.ROPE) {
    runtime.ropeCoachPauses += 1;
    runtime.ropeCueAt = null;
    runtime.ropeResponseDeadline = null;
  }
  hideCue();
  setTrainingState(STATES.COACH_PAUSE);
  dom.countdownOverlay.classList.remove("is-visible");
  dom.countdownOverlay.setAttribute("aria-hidden", "true");
  dom.coachReason.textContent = reason;
  dom.coachOverlay.classList.add("is-visible");
  dom.coachOverlay.setAttribute("aria-hidden", "false");
  releaseWakeLock();
  announce(`Coach Pause. ${reason}. Session frozen.`);
  requestAnimationFrame(() => dom.coachEndButton.focus());
}

function beginCoachResume() {
  if (runtime.state !== STATES.COACH_PAUSE) return;
  dom.coachOverlay.classList.remove("is-visible");
  dom.coachOverlay.setAttribute("aria-hidden", "true");
  requestWakeLock();
  startCountdown("coachResume");
}

function resumeFromCoachPause(now) {
  const snapshot = runtime.coachSnapshot;
  if (!snapshot) return;
  runtime.coachSnapshot = null;
  if (snapshot.previousState === STATES.CHALLENGE) {
    runtime.scorer.resumeAfterCoachPause({ timestampMs: now, round: runtime.currentRound });
    runtime.roundEndsAt = now + snapshot.roundRemaining;
    setTrainingState(STATES.CHALLENGE);
    runtime.anticipation.reset();
    prepareNextChallengeThreat(now, { fresh: true });
  } else if (snapshot.previousState === STATES.ROPE) {
    setTrainingState(STATES.ROPE);
    renderRopePresentation();
    if (runtime.rope.getState().phase === "awaitingResponse") runtime.ropeCueAt = now + runtime.ropePaceMs;
  } else if (snapshot.previousState === STATES.COUNTDOWN) {
    startCountdown(snapshot.countdownPurpose || "sessionStart");
  }
}

function createHistoryEntry(report) {
  return {
    id: makeId("history"),
    appVersion: APP_VERSION,
    kind: runtime.sessionKind,
    completedAt: new Date().toISOString(),
    startedAt: runtime.sessionStartedAt,
    durationMs: Math.max(0, Date.now() - new Date(runtime.sessionStartedAt).getTime()),
    mode: runtime.settings.mode,
    stanceMode: runtime.settings.volStance,
    settings: deepCopy(runtime.settings),
    report: deepCopy(report),
    rating: null,
  };
}

function storeCompletedSession(report) {
  const entry = createHistoryEntry(report);
  const history = readHistory();
  history.unshift(entry);
  writeStored(STORAGE.history, history.slice(0, MAX_HISTORY));
  runtime.activeHistoryId = entry.id;
  return entry;
}

function formatCountMap(values, empty = "None") {
  const entries = Object.entries(values || {}).filter(([, count]) => Number(count) > 0);
  return entries.length ? entries.map(([key, count]) => `${key}: ${count}`).join(" · ") : empty;
}

function renderSummary(report) {
  const challenge = report.kind === "challenge";
  dom.summaryTitle.textContent = challenge ? "Challenge complete" : report.complete ? "Rope complete" : "Rope ended";
  dom.summarySubtitle.textContent = challenge
    ? "Observable response evidence, HP, and score from this challenge."
    : "Observable teaching evidence only. Rope does not issue a fight result or seed tactical memory.";
  dom.statResult.textContent = challenge ? report.result : report.complete ? "COMPLETE" : "NO FIGHT RESULT";
  dom.statScore.textContent = challenge ? String(report.finalScore) : "—";
  dom.statHp.textContent = challenge ? String(report.remainingHp) : "—";
  dom.statSuccesses.textContent = String(challenge ? report.successfulDefenses : report.cueResponseAccuracy.correct);
  dom.statWrong.textContent = String(challenge
    ? report.wrongReads
    : Object.values(report.correctionsByCode || {}).reduce((sum, count) => sum + count, 0));
  dom.statAnticipation.textContent = String(challenge ? report.anticipationErrors : 0);
  dom.statUnclear.textContent = String(challenge ? report.unclearCount : (report.unclearResponses + report.unclearRestacks));
  dom.statCoachPauses.textContent = String(challenge ? report.coachPauses : (report.coachPauses || 0));
  dom.statRounds.textContent = challenge
    ? `${report.roundsCompleted} / ${report.scheduledRounds}`
    : `${report.roundsCompleted} / 2`;
  dom.statChassis.textContent = challenge ? report.chassisGrade : "TEACHING MODE";
  dom.statDifficulty.textContent = challenge ? report.mode : "ROPE";
  dom.statStance.textContent = challenge ? report.stanceMode : runtime.settings.volStance.toUpperCase();
  dom.reportMisses.textContent = challenge
    ? `${formatCountMap(report.missesByCode)}${Object.keys(report.missesByFamily || {}).length ? ` · Families: ${formatCountMap(report.missesByFamily)}` : ""}`
    : "Rope does not record fight damage.";
  dom.reportResponses.textContent = challenge
    ? formatCountMap(report.responses, "No clear responses recorded.")
    : `${report.correctFirstResponses}/${report.clearFirstResponses} correct on first clear response · ${report.cleanRestacks}/${report.restackOpportunities} clean re-stacks`;
  dom.reportRope.textContent = challenge
    ? "Not a Rope session."
    : report.mostReinforcedCodesAndDefenses?.length
      ? report.mostReinforcedCodesAndDefenses.map((item) => `${item.code} ${item.defense} (${item.corrections})`).join(" · ")
      : "No mapping required reinforcement.";
  dom.ratingForm.reset();
  dom.ratingStatus.textContent = "";
}

function finishSession(report) {
  if (runtime.state === STATES.COMPLETE) return;
  cancelAnimationFrame(runtime.sessionRaf);
  runtime.sessionRaf = 0;
  runtime.startGeneration += 1;
  runtime.resumeGeneration += 1;
  runtime.state = STATES.COMPLETE;
  runtime.roundReportAction = null;
  storeCompletedSession(report);
  renderSummary(report);
  renderHistory();
  releaseWakeLock();
  stopRealCamera().finally(() => {
    runtime.cameraGreen = false;
    runtime.trackingGate.reset();
    dom.cameraToggle.textContent = "Turn camera on";
    applyCameraGate(runtime.trackingGate.getState());
  });
  runtime.syntheticCamera = false;
  showView("summary");
  audio.complete();
}

function completeChallenge(reason = "completed", now = performance.now()) {
  if (!runtime.scorer || runtime.state === STATES.COMPLETE) return;
  closePendingVolAsUnclear();
  cancelPreparedVolThreat();
  runtime.activeThreat = null;
  hideCue();
  let snapshot = runtime.scorer.getSnapshot();
  if (snapshot.status === "active") {
    snapshot = runtime.scorer.endSession({
      reason: reason === "completed" ? "completed" : "quit",
      timestampMs: now,
    }).snapshot;
  }
  const report = createChallengeReport({
    scorerSnapshot: snapshot,
    events: runtime.scorer.getEvents(),
    chassisGrades: [...runtime.chassisByRound.values()].map((tracker) => tracker.snapshot().grade),
    mode: runtime.settings.mode,
    stanceMode: runtime.settings.volStance,
  });
  finishSession(report);
}

function completeRope(completed = true) {
  if (!runtime.rope || runtime.state === STATES.COMPLETE) return;
  const report = {
    kind: "rope",
    ...deepCopy(runtime.rope.getReadinessReport()),
    complete: Boolean(completed && runtime.rope.getReadinessReport().complete),
    coachPauses: runtime.ropeCoachPauses,
    stanceMode: runtime.settings.volStance.toUpperCase(),
  };
  finishSession(report);
}

function formatHistoryTitle(entry) {
  const report = entry.report;
  if (report?.kind === "challenge") return `${report.mode || entry.mode?.toUpperCase() || "CHALLENGE"} · ${report.result || "FAIL"}`;
  if (report?.kind === "rope" || report?.reportType === "ropeObservableReadiness") return `ROPE · ${report.complete ? "COMPLETE" : "INCOMPLETE"}`;
  return `${String(entry.mode || "SESSION").toUpperCase()} · LEGACY`;
}

function historyMetric(label, value) {
  const wrapper = document.createElement("div");
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  detail.textContent = String(value);
  wrapper.append(term, detail);
  return wrapper;
}

function renderHistory() {
  const history = readHistory();
  dom.historyList.replaceChildren();
  dom.historyEmpty.hidden = history.length > 0;
  dom.clearHistory.disabled = history.length === 0;
  if (!history.length) {
    dom.historyList.append(dom.historyEmpty);
    return;
  }
  history.forEach((entry) => {
    const report = entry.report || {};
    const item = document.createElement("li");
    item.className = "history-card";
    const header = document.createElement("div");
    header.className = "history-card__header";
    const title = document.createElement("h2");
    title.textContent = formatHistoryTitle(entry);
    const date = document.createElement("time");
    const parsed = new Date(entry.completedAt);
    date.dateTime = entry.completedAt;
    date.textContent = Number.isNaN(parsed.getTime()) ? entry.completedAt : parsed.toLocaleString();
    header.append(title, date);
    const metrics = document.createElement("dl");
    metrics.className = "history-card__stats";
    if (report.kind === "challenge") {
      metrics.append(
        historyMetric("Score", report.finalScore),
        historyMetric("HP", report.remainingHp),
        historyMetric("Rounds", `${report.roundsCompleted}/${report.scheduledRounds}`),
        historyMetric("Chassis", report.chassisGrade),
      );
    } else if (report.kind === "rope") {
      metrics.append(
        historyMetric("Reps", report.observableRepsCompleted),
        historyMetric("First reads", `${report.correctFirstResponses}/${report.clearFirstResponses}`),
        historyMetric("Re-stacks", `${report.cleanRestacks}/${report.restackOpportunities}`),
        historyMetric("Extra reps", report.extraRepsNeeded),
      );
    } else {
      metrics.append(
        historyMetric("Rounds", entry.rounds ?? "—"),
        historyMetric("Cues", entry.cueCount ?? "—"),
        historyMetric("Duration", formatDuration(entry.elapsedMs || 0)),
      );
    }
    if (entry.rating) {
      metrics.append(historyMetric("Self-rating", `${entry.rating.organizationRating}/5 · ${entry.rating.caughtFrequency}`));
    }
    item.append(header, metrics);
    dom.historyList.append(item);
  });
}

function openEndConfirmation() {
  runtime.resumeGeneration += 1;
  if ([STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE, STATES.REST].includes(runtime.state)) pauseSession();
  setModal(dom.endModal, true, dom.continueTraining);
}

function fixtureObservation(responseClass, { clear = true, recovered = false } = {}) {
  return {
    responseClass,
    observableClass: responseClass,
    confidence: clear ? 1 : 0,
    clear,
    neutral: responseClass === RESPONSE_CLASSES.READY,
    motionMagnitude: COMMITMENT_CLASSES.has(responseClass) ? 1 : 0,
    commitmentMagnitude: COMMITMENT_CLASSES.has(responseClass) ? 1 : 0,
    structure: {
      leftHandHome: true,
      rightHandHome: true,
      organized: responseClass !== RESPONSE_CLASSES.COMPROMISED,
      recovered,
      reliable: clear,
    },
  };
}

function handleSyntheticChallenge(responseClass, now) {
  if (runtime.activeThreat) {
    if (runtime.activeThreat.pendingPull && responseClass === RESPONSE_CLASSES.READY) {
      resolveChallengeThreat({ ...runtime.activeThreat.pendingPull, ...fixtureObservation(RESPONSE_CLASSES.PULL, { recovered: true }) }, now, { recovered: true });
    } else if (responseClass === RESPONSE_CLASSES.PULL) {
      runtime.activeThreat.pendingPull = fixtureObservation(responseClass);
      showResponseFeedback("RECOVER", "CLICK READY TO RE-STACK");
    } else if (responseClass === RESPONSE_CLASSES.UNCLEAR) {
      resolveChallengeThreat(fixtureObservation(responseClass, { clear: false }), now);
    } else resolveChallengeThreat(fixtureObservation(responseClass), now);
    return;
  }
  if (COMMITMENT_CLASSES.has(responseClass)) {
    const observation = fixtureObservation(responseClass);
    const event = runtime.anticipation.update(observation, { active: true, timestampMs: now }).event;
    if (event) {
      runtime.commitmentSequence += 1;
      runtime.scorer.recordAnticipation({
        commitmentId: `${runtime.sessionId}:commitment-${runtime.commitmentSequence}`,
        movementClass: responseClass,
        timestampMs: now,
        commitmentStartedAtMs: now,
        isClearCommitment: true,
      });
      showResponseFeedback("-1", "ANTICIPATION · WAIT FOR VOL");
    }
  } else if (responseClass === RESPONSE_CLASSES.READY) {
    runtime.anticipation.reset();
    runtime.scorer.rearmAnticipation({ timestampMs: now, observableState: RESPONSE_CLASSES.READY });
    showResponseFeedback("READY", "ANTICIPATION RE-ARMED");
  }
}

function handleSyntheticRope(responseClass, now) {
  const state = runtime.rope.getState();
  if (state.phase === "awaitingRestack") {
    handleRopeAction(runtime.rope.recordRestack(fixtureObservation(responseClass, {
      clear: responseClass !== RESPONSE_CLASSES.UNCLEAR,
      recovered: responseClass === RESPONSE_CLASSES.READY,
    })), now);
  } else if (runtime.ropeResponseDeadline) {
    hideCue();
    handleRopeAction(runtime.rope.recordResponse(fixtureObservation(responseClass, {
      clear: responseClass !== RESPONSE_CLASSES.UNCLEAR,
    })), now);
  }
}

function handleSyntheticObservation(value) {
  const now = performance.now();
  if (runtime.state === STATES.CHALLENGE && now >= runtime.roundEndsAt) {
    endChallengeRound(now);
    return;
  }
  if (runtime.state === STATES.CHALLENGE && runtime.activeThreat && now >= runtime.activeThreat.deadlineAt) {
    expireChallengeThreat(now);
    return;
  }
  if (runtime.state === STATES.ROPE && runtime.ropeResponseDeadline && now >= runtime.ropeResponseDeadline) {
    expireRopeResponse(now);
    return;
  }
  if (value === "tracking_lost") {
    const lost = {
      ...syntheticSignals(),
      tracking: { ...syntheticSignals().tracking, feetVisible: false },
    };
    const gate = runtime.trackingGate.update(lost, { active: true, timestampMs: now });
    applyCameraGate(gate, lost);
    enterCoachPause(gate.reason || "FEET NOT VISIBLE", now);
    return;
  }
  const map = {
    parry: RESPONSE_CLASSES.PARRY,
    slip_left: RESPONSE_CLASSES.SLIP_LEFT,
    slip_right: RESPONSE_CLASSES.SLIP_RIGHT,
    pull: RESPONSE_CLASSES.PULL,
    tuck_left: RESPONSE_CLASSES.ELBOW_TUCK_LEFT,
    tuck_right: RESPONSE_CLASSES.ELBOW_TUCK_RIGHT,
    ready: RESPONSE_CLASSES.READY,
    compromised: RESPONSE_CLASSES.COMPROMISED,
    unclear: RESPONSE_CLASSES.UNCLEAR,
  };
  const responseClass = map[value];
  if (!responseClass) return;
  if (runtime.state === STATES.COACH_PAUSE && responseClass === RESPONSE_CLASSES.READY) {
    let gate;
    const signals = syntheticSignals();
    for (let index = 0; index < 10; index += 1) gate = runtime.trackingGate.update(signals, { active: true, timestampMs: now + index });
    applyCameraGate(gate, signals);
    beginCoachResume();
    return;
  }
  if (runtime.state === STATES.CHALLENGE) handleSyntheticChallenge(responseClass, now);
  else if (runtime.state === STATES.ROPE) handleSyntheticRope(responseClass, now);
}

function leaveSummaryForSetup() {
  runtime.state = STATES.SETUP;
  runtime.startGeneration += 1;
  runtime.resumeGeneration += 1;
  showView("setup");
  if ($('#dev-synthetic-camera')?.checked) setSyntheticCamera(true);
  else updateStartAvailability();
}

function trapOverlayFocus(event) {
  if (event.key !== "Tab") return;
  const overlay = runtime.state === STATES.PAUSED
    ? dom.pauseOverlay
    : runtime.state === STATES.COACH_PAUSE ? dom.coachOverlay : null;
  if (!overlay) return;
  const focusable = $$('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])', overlay)
    .filter((element) => !element.hidden);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable.at(-1);
  if (!overlay.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function bindEvents() {
  dom.form.addEventListener("submit", (event) => {
    event.preventDefault();
    beginSession();
  });
  dom.form.addEventListener("input", (event) => {
    if (runtime.state === STATES.STARTING) {
      runtime.startGeneration += 1;
      runtime.state = STATES.SETUP;
      updateStartAvailability();
    }
    updateFormUI();
    if (Number(dom.form.elements.namedItem("volume")?.value) <= 0) $('#advanced-settings').open = true;
    persistForm();
    if (event.target.id === "dev-synthetic-camera") setSyntheticCamera(event.target.checked);
  });
  dom.form.addEventListener("change", (event) => {
    updateFormUI();
    persistForm();
    if (event.target.name === "cameraFacing" && runtime.cameraOn) startRealCamera();
  });
  dom.cameraToggle.addEventListener("click", toggleCamera);

  dom.auditionButtons.forEach((button) => button.addEventListener("click", async () => {
    const volume = Number(dom.form.elements.namedItem("volume").value);
    if (volume <= 0) {
      dom.auditionStatus.textContent = "Cue volume is muted. Raise it before auditioning VOL.";
      return;
    }
    const generation = (runtime.previewGeneration || 0) + 1;
    runtime.previewGeneration = generation;
    audio.setVolume(volume);
    const ready = await audio.prepare();
    if (generation !== runtime.previewGeneration || runtime.state !== STATES.SETUP || dom.setupView.hidden) return;
    if (!ready) {
      dom.auditionStatus.textContent = "Audio is unavailable. Check browser audio permission.";
      return;
    }
    audio.cue(button.dataset.auditionCode, { preview: true });
    const definition = getStrikeDefinition(button.dataset.auditionCode);
    dom.auditionStatus.textContent = `Played ${definition.code}: ${definition.label}, ${definition.targetLevel} register.`;
  }));

  dom.pauseButton.addEventListener("click", () => pauseSession());
  dom.endButton.addEventListener("click", openEndConfirmation);
  dom.pauseEndButton.addEventListener("click", openEndConfirmation);
  dom.coachEndButton.addEventListener("click", openEndConfirmation);
  dom.resumeButton.addEventListener("click", requestResume);
  dom.roundReportContinue.addEventListener("click", () => {
    dom.roundReportContinue.disabled = true;
    const action = runtime.roundReportAction;
    runtime.roundReportAction = null;
    action?.();
    dom.roundReportContinue.disabled = false;
  });
  dom.continueTraining.addEventListener("click", (event) => {
    event.preventDefault();
    setModal(dom.endModal, false);
    if (runtime.state === STATES.PAUSED) requestResume();
  });
  dom.confirmEnd.addEventListener("click", (event) => {
    event.preventDefault();
    runtime.resumeGeneration += 1;
    setModal(dom.endModal, false);
    if (runtime.sessionKind === "challenge") {
      const snapshot = runtime.scorer.getSnapshot();
      const fullyCompleted = snapshot.completedRounds === snapshot.scheduledRounds && snapshot.hp > 0;
      completeChallenge(fullyCompleted ? "completed" : "quit", performance.now());
    } else completeRope(false);
  });
  dom.endModal.addEventListener("cancel", (event) => {
    event.preventDefault();
    setModal(dom.endModal, false);
    if (runtime.state === STATES.PAUSED) requestResume();
  });

  $$('[data-dev-observation]').forEach((button) => button.addEventListener("click", () => {
    handleSyntheticObservation(button.dataset.devObservation);
  }));

  $$('[data-view-target]').forEach((button) => button.addEventListener("click", () => {
    const view = button.dataset.viewTarget.replace(/-view$/, "");
    if (runtime.state === STATES.STARTING) {
      runtime.startGeneration += 1;
      runtime.state = STATES.SETUP;
      updateStartAvailability();
    }
    if ((runtime.cameraOn || runtime.cameraLoading) && view !== "setup") {
      stopRealCamera().finally(() => {
        runtime.trackingGate.reset();
        runtime.cameraGreen = false;
        dom.cameraPlaceholder.hidden = false;
        dom.cameraToggle.textContent = "Turn camera on";
        applyCameraGate(runtime.trackingGate.getState());
      });
    }
    showView(view);
    if (view === "history") renderHistory();
  }));

  dom.runAgain.addEventListener("click", leaveSummaryForSetup);
  dom.changeSettings.addEventListener("click", leaveSummaryForSetup);
  dom.ratingForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(dom.ratingForm);
    const organizationRating = Number(data.get("organizationRating"));
    const caughtFrequency = data.get("caughtFrequency");
    if (!Number.isInteger(organizationRating) || organizationRating < 1 || organizationRating > 5 || !caughtFrequency) {
      dom.ratingStatus.textContent = "Choose both self-rating fields.";
      return;
    }
    const history = readHistory();
    const entry = history.find((item) => item.id === runtime.activeHistoryId);
    if (!entry) {
      dom.ratingStatus.textContent = "This local session record is unavailable.";
      return;
    }
    entry.rating = { organizationRating, caughtFrequency: String(caughtFrequency) };
    writeStored(STORAGE.history, history);
    renderHistory();
    dom.ratingStatus.textContent = "Saved on this device.";
  });

  dom.clearHistory.addEventListener("click", () => setModal(dom.clearHistoryModal, true, dom.cancelClearHistory));
  dom.cancelClearHistory.addEventListener("click", () => setModal(dom.clearHistoryModal, false));
  dom.confirmClearHistory.addEventListener("click", () => {
    localStorage.removeItem(STORAGE.history);
    setModal(dom.clearHistoryModal, false);
    renderHistory();
    announce("Local session history cleared.");
  });
  dom.resetDefaults.addEventListener("click", () => {
    if (runtime.state === STATES.STARTING) {
      runtime.startGeneration += 1;
      runtime.state = STATES.SETUP;
      updateStartAvailability();
    }
    setModal(dom.resetDefaultsModal, true, dom.cancelResetDefaults);
  });
  dom.cancelResetDefaults.addEventListener("click", () => setModal(dom.resetDefaultsModal, false));
  dom.confirmResetDefaults.addEventListener("click", async () => {
    if (runtime.syntheticCamera) await setSyntheticCamera(false);
    else if (runtime.cameraOn || runtime.cameraLoading) {
      await stopRealCamera();
      runtime.trackingGate.reset();
      runtime.cameraGreen = false;
      runtime.visionBaseline = null;
      runtime.lastSignals = null;
      dom.cameraPlaceholder.hidden = false;
      dom.cameraToggle.disabled = false;
      dom.cameraToggle.textContent = "Turn camera on";
      applyCameraGate(runtime.trackingGate.getState());
    }
    runtime.settings = { ...DEFAULT_SETTINGS };
    setFormSettings(runtime.settings);
    writeStored(STORAGE.settings, runtime.settings);
    setModal(dom.resetDefaultsModal, false);
    announce("Default settings restored.");
  });

  dom.fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (typeof exit !== "function") throw new Error("Fullscreen exit is unsupported.");
        await exit.call(document);
      } else {
        const enter = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
        if (typeof enter !== "function") throw new Error("Fullscreen is unsupported.");
        await enter.call(document.documentElement);
      }
    } catch {
      dom.fullscreenStatus.textContent = "Fullscreen is unavailable in this browser.";
    }
  });
  const updateFullscreen = () => {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    dom.fullscreenButton.setAttribute("aria-pressed", String(active));
    dom.fullscreenStatus.textContent = active ? "Fullscreen active." : "Fullscreen ready.";
  };
  document.addEventListener("fullscreenchange", updateFullscreen);
  document.addEventListener("webkitfullscreenchange", updateFullscreen);
  document.addEventListener("keydown", trapOverlayFocus);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && [STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE, STATES.REST].includes(runtime.state)) {
      pauseSession({ automatic: true });
    } else if (!document.hidden && [STATES.COUNTDOWN, STATES.CHALLENGE, STATES.ROPE, STATES.REST].includes(runtime.state)) {
      requestWakeLock();
    }
  });
}

function initialize() {
  runtime.settings = loadSettings();
  setFormSettings(runtime.settings);
  if (runtime.settings.volume <= 0) $('#advanced-settings').open = true;
  audio.setVolume(runtime.settings.volume);
  bindEvents();
  renderHistory();
  showView("setup", { focus: false });
  applyCameraGate(runtime.trackingGate.getState());
  dom.fullscreenStatus.textContent = "Fullscreen ready.";
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
}

initialize();
