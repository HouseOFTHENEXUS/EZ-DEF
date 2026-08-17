import {
  calculateCueStats,
  createIntervalGenerator,
  formatDuration,
  isCueEligible,
} from './timing-core.js';
import {
  INTENSITY_IDS,
  applyOpponentStateTimingBias,
  createThreatEngine,
  getTimingConfigForIntensity,
} from './threat-core.js';

const APP_VERSION = '0.2.0';
const STORAGE = Object.freeze({
  settings: 'ezdit.settings.v1',
  history: 'ezdit.history.v1',
});

const STATES = Object.freeze({
  SETUP: 'SETUP',
  COUNTDOWN: 'COUNTDOWN',
  ACTIVE_ROUND: 'ACTIVE_ROUND',
  REST: 'REST',
  PAUSED: 'PAUSED',
  SESSION_COMPLETE: 'SESSION_COMPLETE',
});

const WORK_STATES = Object.freeze({
  FREE_WORK: 'FREE_WORK',
  DEFENSIVE_CUE: 'DEFENSIVE_CUE',
  RECOVERY_LOCKOUT: 'RECOVERY_LOCKOUT',
});

const DEFAULT_SETTINGS = Object.freeze({
  rounds: 3,
  intensity: 'standard',
  roundDuration: 180,
  restDuration: 60,
  minInterval: 2.5,
  maxInterval: 6,
  recoveryLockout: 1.25,
  cueMode: 'both',
  volume: 0.7,
});

const COUNTDOWN_MS = 3500;
const BOX_LABEL_MS = 650;
const CUE_STRONG_MS = 220;
const CUE_WORD_MS = 500;
const END_GUARD_MS = 1000;
const MAX_HISTORY = 100;
const STRIKE_LABELS = Object.freeze({
  jab: 'JAB',
  rearStraight: 'REAR 2',
  hook: 'HOOK',
});

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const dom = {
  app: $('#app'),
  header: $('#app-header'),
  footer: $('.site-footer'),
  nav: $('#app-nav'),
  views: $$('[data-view]'),
  setupView: $('#setup-view'),
  trainingView: $('#training-view'),
  summaryView: $('#summary-view'),
  historyView: $('#history-view'),
  philosophyView: $('#philosophy-view'),
  form: $('#session-form'),
  formError: $('#form-error'),
  startButton: $('#start-session'),
  fullscreenButton: $('#enter-fullscreen'),
  fullscreenStatus: $('#fullscreen-status'),
  resetDefaults: $('#reset-defaults'),
  phaseLabel: $('#phase-label'),
  roundLabel: $('#round-label'),
  timer: $('#main-timer'),
  modeLabel: $('#mode-label'),
  audioStatus: $('#audio-status'),
  trainingStatus: $('#training-status'),
  trainingControls: $('#training-controls'),
  countdownOverlay: $('#countdown-overlay'),
  countdownValue: $('#countdown-value'),
  countdownPrompt: $('#countdown-overlay p'),
  restContext: $('#rest-context'),
  nextRoundLabel: $('#next-round-label'),
  restReady: $('#rest-ready'),
  pauseButton: $('#pause-button'),
  endButton: $('#end-button'),
  cueOverlay: $('#cue-overlay'),
  cueWord: $('#cue-word'),
  cueContext: $('#cue-context'),
  pauseOverlay: $('#pause-overlay'),
  pausePosition: $('#pause-position'),
  resumeButton: $('#resume-button'),
  pauseEndButton: $('#pause-end-button'),
  endModal: $('#end-modal'),
  continueTraining: $('#continue-training'),
  confirmEnd: $('#confirm-end-session'),
  summaryStats: $('#summary-stats'),
  statRounds: $('#stat-total-rounds'),
  statTrainingTime: $('#stat-training-time'),
  statCueCount: $('#stat-total-cues'),
  statCuesPerRound: $('#stat-cues-per-round'),
  statAverage: $('#stat-average-interval'),
  statShortest: $('#stat-shortest-interval'),
  statLongest: $('#stat-longest-interval'),
  ratingForm: $('#rating-form'),
  ratingStatus: $('#rating-status'),
  saveRating: $('#save-rating'),
  runAgain: $('#run-again'),
  changeSettings: $('#change-settings'),
  historyList: $('#history-list'),
  historyEmpty: $('#history-empty'),
  clearHistory: $('#clear-history'),
  clearHistoryModal: $('#clear-history-modal'),
  cancelClearHistory: $('#cancel-clear-history'),
  confirmClearHistory: $('#confirm-clear-history'),
  resetDefaultsModal: $('#reset-defaults-modal'),
  cancelResetDefaults: $('#cancel-reset-defaults'),
  confirmResetDefaults: $('#confirm-reset-defaults'),
  auditionButtons: $$('[data-audition-family][data-audition-level]'),
  auditionStatus: $('#audio-audition-status'),
  liveRegion: $('#live-region'),
};

class ToneEngine {
  constructor() {
    this.context = null;
    this.output = null;
    this.volume = DEFAULT_SETTINGS.volume;
    this.available = true;
    this.previewSources = new Set();
  }

  prepare() {
    if (!this.available) return Promise.resolve(false);
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        this.available = false;
        return Promise.resolve(false);
      }
      if (!this.context) {
        this.context = new AudioContextClass({ latencyHint: 'interactive' });
        this.output = this.context.createGain();
        this.output.gain.value = this.volume;
        this.output.connect(this.context.destination);
      }
      return this.context.resume().then(() => true).catch(() => false);
    } catch {
      this.available = false;
      return Promise.resolve(false);
    }
  }

  setVolume(value) {
    this.volume = clamp(Number(value), 0, 1);
    if (this.output && this.context) {
      this.output.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.01);
    }
  }

  isReady() {
    return Boolean(this.context && this.output && this.context.state === 'running');
  }

  tone({ frequency, endFrequency = frequency, start = 0, duration = 0.1, type = 'sine', gain = 0.2, preview = false }) {
    if (!this.context || !this.output || this.context.state !== 'running') return;
    const now = this.context.currentTime + start;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), now + duration);
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), now + Math.min(0.008, duration / 4));
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    if (preview) {
      const source = { oscillator, envelope };
      this.previewSources.add(source);
      oscillator.addEventListener('ended', () => this.previewSources.delete(source), { once: true });
    }
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
    return oscillator;
  }

  stopPreview() {
    const now = this.context?.currentTime;
    this.previewSources.forEach(({ oscillator, envelope }) => {
      try {
        if (Number.isFinite(now)) {
          if (typeof envelope.gain.cancelAndHoldAtTime === 'function') {
            envelope.gain.cancelAndHoldAtTime(now);
            envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.012);
          } else {
            envelope.gain.cancelScheduledValues(now);
            envelope.gain.setTargetAtTime(0.0001, now, 0.004);
          }
          oscillator.stop(now + 0.018);
        } else oscillator.stop();
      } catch { /* The sample may already have ended. */ }
    });
    this.previewSources.clear();
  }

  threat({ strikeFamily, targetLevel }, { preview = false } = {}) {
    if (preview) this.stopPreview();
    const register = targetLevel === 'head' ? 720 : 320;
    const voice = (options) => this.tone({ ...options, preview });

    // Family is encoded by temporal shape/timbre. Target level only transposes
    // that same family shape between a high and low register.
    if (strikeFamily === 'jab') {
      voice({ frequency: register * 1.14, endFrequency: register, duration: 0.082, type: 'sine', gain: 0.14 });
      voice({ frequency: register * 0.57, endFrequency: register * 0.5, duration: 0.07, type: 'triangle', gain: 0.055 });
      return;
    }
    if (strikeFamily === 'rearStraight') {
      voice({ frequency: register * 0.78, endFrequency: register, duration: 0.075, type: 'triangle', gain: 0.095 });
      voice({ frequency: register * 1.08, endFrequency: register * 0.9, start: 0.065, duration: 0.105, type: 'sine', gain: 0.13 });
      return;
    }
    if (strikeFamily === 'hook') {
      voice({ frequency: register * 0.68, endFrequency: register * 1.28, duration: 0.145, type: 'triangle', gain: 0.105 });
      voice({ frequency: register * 1.24, endFrequency: register * 0.82, start: 0.072, duration: 0.105, type: 'sine', gain: 0.075 });
    }
  }

  roundStart() {
    this.tone({ frequency: 540, duration: 0.08, type: 'triangle', gain: 0.13 });
    this.tone({ frequency: 810, start: 0.11, duration: 0.16, type: 'triangle', gain: 0.18 });
  }

  roundEnd() {
    this.tone({ frequency: 690, endFrequency: 520, duration: 0.48, type: 'sine', gain: 0.19 });
    this.tone({ frequency: 345, endFrequency: 300, duration: 0.62, type: 'triangle', gain: 0.12 });
  }

  complete() {
    [440, 554, 659].forEach((frequency, index) => {
      this.tone({ frequency, start: 0.56 + index * 0.13, duration: 0.34, type: 'triangle', gain: 0.15 });
    });
  }
}

const audio = new ToneEngine();
let auditionGeneration = 0;

function sessionAudioEnabled() {
  return runtime.settings.cueMode !== 'visual' && runtime.audioReady && audio.isReady();
}

const runtime = {
  state: STATES.SETUP,
  workState: WORK_STATES.FREE_WORK,
  settings: { ...DEFAULT_SETTINGS },
  currentRound: 0,
  roundStartedAt: 0,
  roundEndsAt: 0,
  restEndsAt: 0,
  countdownStartedAt: 0,
  countdownPurpose: 'start',
  intervalGenerator: null,
  threatEngine: null,
  nextCueAt: null,
  lastCueAnchorAt: 0,
  cueStartedAt: 0,
  lockoutEndsAt: 0,
  boxLabelUntil: 0,
  cueEvents: [],
  lastThreat: null,
  roundCueCounts: [],
  pauseSnapshot: null,
  countdownPausedPurpose: null,
  endDialogPaused: false,
  autoPaused: false,
  rafId: 0,
  wakeLock: null,
  wakeLockGeneration: 0,
  audioReady: false,
  activeHistoryId: null,
  sessionStartedWallTime: null,
  startGuard: false,
  startGeneration: 0,
  resumeGuard: false,
  resumeGeneration: 0,
  sessionGeneration: 0,
};

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function secureRandom() {
  if (window.crypto?.getRandomValues) {
    const value = new Uint32Array(1);
    window.crypto.getRandomValues(value);
    return value[0] / 4294967296;
  }
  return Math.random();
}

function readStored(key, fallback) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function readHistory() {
  const value = readStored(STORAGE.history, []);
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => entry
    && typeof entry === 'object'
    && typeof entry.completedAt === 'string'
    && Number.isInteger(entry.rounds)
    && entry.rounds > 0
    && Number.isFinite(Number(entry.roundDuration))
    && Number.isFinite(Number(entry.cueCount)));
}

function writeStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function loadSettings() {
  const stored = readStored(STORAGE.settings, {});
  return sanitizeSettings({ ...DEFAULT_SETTINGS, ...stored }, false).settings;
}

function sanitizeSettings(candidate, strict = true) {
  const settings = {
    rounds: Number(candidate.rounds),
    intensity: String(candidate.intensity || DEFAULT_SETTINGS.intensity).toLowerCase(),
    roundDuration: Number(candidate.roundDuration),
    restDuration: Number(candidate.restDuration),
    minInterval: Number(candidate.minInterval),
    maxInterval: Number(candidate.maxInterval),
    recoveryLockout: Number(candidate.recoveryLockout),
    cueMode: String(candidate.cueMode || 'both'),
    volume: Number(candidate.volume),
  };

  const errors = [];
  if (!Number.isInteger(settings.rounds) || settings.rounds < 1 || settings.rounds > 12) {
    errors.push('Choose between 1 and 12 rounds.');
  }
  if (!INTENSITY_IDS.includes(settings.intensity)) {
    errors.push('Choose a valid intensity.');
  }
  if (!Number.isFinite(settings.roundDuration) || settings.roundDuration < 15 || settings.roundDuration > 3600) {
    errors.push('Round duration must be between 15 seconds and 60 minutes.');
  }
  if (!Number.isFinite(settings.restDuration) || settings.restDuration < 0 || settings.restDuration > 1800) {
    errors.push('Rest duration must be between 0 and 30 minutes.');
  }
  if (!Number.isFinite(settings.minInterval) || settings.minInterval < 0.5 || settings.minInterval > 30) {
    errors.push('Minimum cue interval must be between 0.5 and 30 seconds.');
  }
  if (!Number.isFinite(settings.maxInterval) || settings.maxInterval < 0.6 || settings.maxInterval > 60) {
    errors.push('Maximum cue interval must be between 0.6 and 60 seconds.');
  }
  if (Number.isFinite(settings.minInterval) && Number.isFinite(settings.maxInterval) && settings.maxInterval <= settings.minInterval) {
    errors.push('Maximum cue interval must be greater than the minimum.');
  }
  if (!Number.isFinite(settings.recoveryLockout) || settings.recoveryLockout < 0.25 || settings.recoveryLockout > 10) {
    errors.push('Recovery lockout must be between 0.25 and 10 seconds.');
  }
  if (Number.isFinite(settings.recoveryLockout) && Number.isFinite(settings.minInterval) && settings.recoveryLockout > settings.minInterval) {
    errors.push('Recovery lockout cannot exceed the minimum cue interval.');
  }
  if (!['both', 'visual', 'audio'].includes(settings.cueMode)) {
    errors.push('Choose a valid cue type.');
  }
  if (!Number.isFinite(settings.volume) || settings.volume < 0 || settings.volume > 1) {
    errors.push('Volume must be between 0 and 100%.');
  }

  if (!strict && errors.length) return { settings: { ...DEFAULT_SETTINGS }, errors: [] };
  return { settings, errors };
}

function getFormSettings() {
  const formData = new FormData(dom.form);
  const selectedRoundDuration = formData.get('roundDuration');
  const selectedRestDuration = formData.get('restDuration');
  return sanitizeSettings({
    rounds: formData.get('rounds'),
    intensity: formData.get('intensity') ?? DEFAULT_SETTINGS.intensity,
    roundDuration: selectedRoundDuration === 'custom' ? formData.get('roundDurationCustom') : selectedRoundDuration,
    restDuration: selectedRestDuration === 'custom' ? formData.get('restDurationCustom') : selectedRestDuration,
    minInterval: formData.get('minInterval'),
    maxInterval: formData.get('maxInterval'),
    recoveryLockout: formData.get('recoveryLockout') ?? DEFAULT_SETTINGS.recoveryLockout,
    cueMode: formData.get('cueMode'),
    volume: Number(formData.get('volume')),
  });
}

function setFormSettings(settings) {
  if (!dom.form) return;
  const values = {
    rounds: settings.rounds,
    roundDuration: settings.roundDuration,
    restDuration: settings.restDuration,
    minInterval: settings.minInterval,
    maxInterval: settings.maxInterval,
    recoveryLockout: settings.recoveryLockout,
    volume: settings.volume,
  };
  Object.entries(values).forEach(([name, value]) => {
    const input = dom.form.elements.namedItem(name);
    if (!input) return;
    if ((name === 'roundDuration' || name === 'restDuration') && ![...input.options].some((option) => Number(option.value) === Number(value))) {
      input.value = 'custom';
      const custom = dom.form.elements.namedItem(`${name}Custom`);
      if (custom) custom.value = String(value);
    } else {
      input.value = String(value);
    }
  });
  const cue = dom.form.querySelector(`[name="cueMode"][value="${settings.cueMode}"]`);
  if (cue) cue.checked = true;
  const intensity = dom.form.querySelector(`[name="intensity"][value="${settings.intensity}"]`);
  if (intensity) intensity.checked = true;
  updateVolumeOutput();
  updateCustomDurationFields();
  updateIntervalValidation();
  updatePresetSelection();
}

function showFormErrors(errors = []) {
  if (!dom.formError) return;
  dom.formError.textContent = errors.join(' ');
  dom.formError.hidden = errors.length === 0;
  if (errors.length) {
    dom.formError.setAttribute('tabindex', '-1');
    dom.formError.focus();
  }
}

function updateIntervalValidation() {
  const minimumInput = $('#min-interval');
  const maximumInput = $('#max-interval');
  const lockoutInput = $('#recovery-lockout');
  const intervalError = $('#interval-error');
  if (!minimumInput || !maximumInput || !intervalError) return;
  const minimum = Number(minimumInput.value);
  const maximum = Number(maximumInput.value);
  const invalid = Number.isFinite(minimum) && Number.isFinite(maximum) && maximum <= minimum;
  intervalError.hidden = !invalid;
  minimumInput.setAttribute('aria-invalid', String(invalid));
  maximumInput.setAttribute('aria-invalid', String(invalid));
  if (Number.isFinite(minimum)) maximumInput.min = String(Math.min(60, minimum + 0.1));
  if (lockoutInput && Number.isFinite(minimum)) {
    lockoutInput.max = String(Math.min(10, minimum));
    lockoutInput.setAttribute('aria-invalid', String(Number(lockoutInput.value) > minimum));
  }
}

function persistFormIfValid() {
  const result = getFormSettings();
  if (!result.errors.length) {
    runtime.settings = result.settings;
    writeStored(STORAGE.settings, result.settings);
    showFormErrors();
  }
}

function cancelPendingStart() {
  if (!runtime.startGuard) return;
  runtime.startGeneration += 1;
  runtime.startGuard = false;
}

function cancelAudition({ resetStatus = false } = {}) {
  auditionGeneration += 1;
  audio.stopPreview();
  dom.auditionButtons.forEach((button) => { button.disabled = false; });
  if (resetStatus && dom.auditionStatus) {
    dom.auditionStatus.textContent = 'Select a cue to audition it.';
  }
}

function showView(name, { focus = true } = {}) {
  if (name !== 'setup') cancelAudition();
  if (runtime.startGuard && name !== 'training') {
    runtime.startGeneration += 1;
    runtime.startGuard = false;
  }
  dom.views.forEach((view) => {
    const active = view.dataset.view === name;
    view.hidden = !active;
    view.classList.toggle('is-active', active);
  });
  const isTraining = name === 'training';
  document.body.classList.toggle('training-active', isTraining);
  if (dom.nav) dom.nav.hidden = isTraining;
  if (dom.header) dom.header.hidden = isTraining;
  if (dom.footer) dom.footer.hidden = isTraining;
  $$('#app-nav [data-view-target]').forEach((button) => {
    const selected = button.dataset.viewTarget === `${name}-view`;
    button.classList.toggle('is-active', selected);
    button.classList.toggle('is-current', selected);
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (focus) {
    const view = $(`[data-view="${name}"]`);
    const heading = $('h1, h2, [data-focus-heading]', view);
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }
  window.scrollTo?.({ top: 0, behavior: 'instant' });
}

function announce(message) {
  if (!dom.liveRegion) return;
  dom.liveRegion.textContent = '';
  requestAnimationFrame(() => { dom.liveRegion.textContent = message; });
}

function setAudioFallback(active) {
  runtime.audioReady = !active && audio.isReady();
  if (dom.audioStatus) {
    dom.audioStatus.hidden = !active;
    dom.audioStatus.textContent = active ? 'AUDIO UNAVAILABLE · VISUAL CUES ACTIVE' : '';
  }
}

function setTrainingControlsInteractive(interactive) {
  if (!dom.trainingControls) return;
  dom.trainingControls.inert = !interactive;
  dom.trainingControls.setAttribute('aria-hidden', String(!interactive));
}

function setModal(modal, open, focusTarget = null) {
  if (!modal) return;
  if (typeof modal.showModal === 'function' && typeof modal.close === 'function') {
    if (open && !modal.open) modal.showModal();
    if (!open && modal.open) modal.close();
  } else {
    modal.hidden = !open;
    modal.setAttribute('aria-hidden', String(!open));
  }
  if (open) requestAnimationFrame(() => focusTarget?.focus());
}

function displayTime(milliseconds, ceil = true) {
  const seconds = Math.max(0, ceil ? Math.ceil(milliseconds / 1000) : Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function setMainTimer(milliseconds) {
  if (!dom.timer) return;
  const safeMilliseconds = Math.max(0, milliseconds);
  dom.timer.textContent = displayTime(safeMilliseconds);
  dom.timer.dateTime = `PT${Math.ceil(safeMilliseconds / 1000)}S`;
}

function setRoundLabel(primary, secondary = '') {
  if (!dom.roundLabel) return;
  dom.roundLabel.replaceChildren(document.createTextNode(primary));
  if (secondary) {
    const suffix = document.createElement('span');
    suffix.textContent = ` ${secondary}`;
    dom.roundLabel.append(suffix);
  }
}

function updateVolumeOutput() {
  const input = dom.form?.elements.namedItem('volume');
  const output = $('#volume-output');
  if (input && output) {
    output.textContent = `${Math.round(Number(input.value) * 100)}%`;
    input.style.setProperty('--range-progress', `${clamp(Number(input.value), 0, 1) * 100}%`);
  }
}

function updateCustomDurationFields() {
  const roundSelect = $('#round-duration');
  const restSelect = $('#rest-duration');
  const roundField = $('#round-duration-custom-field');
  const restField = $('#rest-duration-custom-field');
  if (roundField && roundSelect) roundField.hidden = roundSelect.value !== 'custom';
  if (restField && restSelect) restField.hidden = restSelect.value !== 'custom';
}

function updatePresetSelection() {
  $$('[data-preset-target][data-preset-value]').forEach((button) => {
    const input = dom.form?.elements.namedItem(button.dataset.presetTarget);
    const active = input && Number(input.value) === Number(button.dataset.presetValue);
    button.classList.toggle('is-selected', Boolean(active));
    button.setAttribute('aria-pressed', String(Boolean(active)));
  });
}

function applyIntensityPreset(intensity) {
  const timing = getTimingConfigForIntensity(intensity);
  const values = {
    minInterval: timing.minCueIntervalMs / 1000,
    maxInterval: timing.maxCueIntervalMs / 1000,
    recoveryLockout: timing.recoveryLockoutMs / 1000,
  };
  Object.entries(values).forEach(([name, value]) => {
    const input = dom.form?.elements.namedItem(name);
    if (input) input.value = String(value);
  });
  updateIntervalValidation();
}

function createGenerator(settings) {
  return createIntervalGenerator({
    minMs: settings.minInterval * 1000,
    maxMs: settings.maxInterval * 1000,
    rng: secureRandom,
  });
}

function nextIntervalMs() {
  if (!runtime.intervalGenerator) runtime.intervalGenerator = createGenerator(runtime.settings);
  let interval;
  if (typeof runtime.intervalGenerator === 'function') interval = runtime.intervalGenerator();
  else if (typeof runtime.intervalGenerator.next === 'function') interval = runtime.intervalGenerator.next();
  else throw new Error('Interval generator is unavailable.');

  if (!runtime.threatEngine) return interval;
  return applyOpponentStateTimingBias(interval, {
    intensity: runtime.settings.intensity,
    state: runtime.threatEngine.getState(),
    minMs: runtime.settings.minInterval * 1000,
    maxMs: runtime.settings.maxInterval * 1000,
  });
}

function scheduleNextCue(anchorTime) {
  runtime.nextCueAt = anchorTime + nextIntervalMs();
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  const generation = ++runtime.wakeLockGeneration;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    const wanted = generation === runtime.wakeLockGeneration
      && document.visibilityState === 'visible'
      && [STATES.COUNTDOWN, STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state);
    if (!wanted) {
      try { await sentinel.release(); } catch { /* It may have been released while pending. */ }
      return;
    }
    const previous = runtime.wakeLock;
    runtime.wakeLock = sentinel;
    sentinel.addEventListener('release', () => {
      if (runtime.wakeLock === sentinel) runtime.wakeLock = null;
    }, { once: true });
    if (previous && previous !== sentinel) {
      try { await previous.release(); } catch { /* Already released. */ }
    }
  } catch {
    if (generation === runtime.wakeLockGeneration) runtime.wakeLock = null;
  }
}

async function releaseWakeLock() {
  runtime.wakeLockGeneration += 1;
  const lock = runtime.wakeLock;
  runtime.wakeLock = null;
  if (lock) {
    try { await lock.release(); } catch { /* Already released by the browser. */ }
  }
}

async function enterFullscreen() {
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (!request) {
    if (dom.fullscreenStatus) dom.fullscreenStatus.textContent = 'Fullscreen is not available in this browser. Training will still work.';
    return;
  }
  try {
    await request.call(root);
    if (dom.fullscreenButton) dom.fullscreenButton.setAttribute('aria-pressed', 'true');
    if (dom.fullscreenStatus) dom.fullscreenStatus.textContent = 'Fullscreen ready.';
  } catch {
    if (dom.fullscreenStatus) dom.fullscreenStatus.textContent = 'Fullscreen was not enabled. Training will still work.';
  }
}

function resetRuntime(settings) {
  cancelAnimationFrame(runtime.rafId);
  const sessionGeneration = runtime.sessionGeneration + 1;
  Object.assign(runtime, {
    state: STATES.SETUP,
    workState: WORK_STATES.FREE_WORK,
    settings,
    currentRound: 0,
    roundStartedAt: 0,
    roundEndsAt: 0,
    restEndsAt: 0,
    countdownStartedAt: 0,
    countdownPurpose: 'start',
    intervalGenerator: createGenerator(settings),
    threatEngine: createThreatEngine({ rng: secureRandom, intensity: settings.intensity }),
    nextCueAt: null,
    lastCueAnchorAt: 0,
    cueStartedAt: 0,
    lockoutEndsAt: 0,
    boxLabelUntil: 0,
    cueEvents: [],
    lastThreat: null,
    roundCueCounts: Array(settings.rounds).fill(0),
    pauseSnapshot: null,
    countdownPausedPurpose: null,
    endDialogPaused: false,
    autoPaused: false,
    rafId: 0,
    activeHistoryId: null,
    sessionStartedWallTime: new Date().toISOString(),
    audioReady: false,
    resumeGuard: false,
    sessionGeneration,
  });
}

function cancelPendingResume() {
  runtime.resumeGeneration += 1;
  runtime.resumeGuard = false;
  if (dom.resumeButton) dom.resumeButton.disabled = false;
}

async function beginSession(settings) {
  if (runtime.startGuard || ![STATES.SETUP, STATES.SESSION_COMPLETE].includes(runtime.state)) return;
  cancelAudition();
  runtime.startGuard = true;
  const originState = runtime.state;
  const generation = ++runtime.startGeneration;
  audio.setVolume(settings.volume);
  const audioReady = settings.cueMode === 'visual' ? false : await audio.prepare();
  if (generation !== runtime.startGeneration || runtime.state !== originState) {
    if (generation === runtime.startGeneration) runtime.startGuard = false;
    return;
  }
  if (settings.cueMode === 'audio' && !audioReady) {
    runtime.startGuard = false;
    showView('setup');
    showFormErrors(['Audio is unavailable in this browser right now. Choose a visual cue mode or try again after enabling audio.']);
    return;
  }
  resetRuntime(settings);
  runtime.audioReady = audioReady;
  requestWakeLock();
  showView('training', { focus: false });
  if (dom.pauseButton) dom.pauseButton.disabled = true;
  if (dom.endButton) dom.endButton.disabled = false;
  hideCue();
  hideBoxLabel();
  beginCountdown('start');
  setAudioFallback(settings.cueMode === 'both' && !audioReady);
  if (document.hidden) pauseCountdown({ automatic: true });
  window.setTimeout(() => { runtime.startGuard = false; }, 500);
}

function beginCountdown(purpose) {
  runtime.state = STATES.COUNTDOWN;
  runtime.countdownPurpose = purpose;
  runtime.countdownStartedAt = performance.now();
  runtime.resumeGuard = false;
  if (dom.resumeButton) dom.resumeButton.disabled = false;
  if (dom.trainingView) dom.trainingView.dataset.trainingState = 'countdown';
  if (dom.countdownOverlay) {
    dom.countdownOverlay.classList.add('is-visible');
    dom.countdownOverlay.setAttribute('aria-hidden', 'false');
  }
  if (dom.pauseOverlay) {
    dom.pauseOverlay.classList.remove('is-visible');
    dom.pauseOverlay.setAttribute('aria-hidden', 'true');
  }
  setTrainingControlsInteractive(true);
  const resumingRest = purpose === 'resume' && runtime.pauseSnapshot?.state === STATES.REST;
  if (dom.phaseLabel) dom.phaseLabel.textContent = resumingRest ? 'RESUMING REST' : purpose === 'resume' ? 'RESUMING' : 'GET READY';
  if (dom.roundLabel) {
    if (resumingRest) setRoundLabel(`REST · NEXT ROUND ${runtime.currentRound + 1}`);
    else {
      const roundNumber = purpose === 'start' ? 1 : runtime.currentRound;
      setRoundLabel(`ROUND ${roundNumber}`, `/ ${runtime.settings.rounds}`);
    }
  }
  if (dom.trainingStatus) dom.trainingStatus.textContent = resumingRest ? 'Rest timer will resume' : purpose === 'resume' ? 'Return to stance' : 'Set your space';
  ensureLoop();
}

function updateCountdown(now) {
  const elapsed = now - runtime.countdownStartedAt;
  let label = '';
  if (elapsed >= 500 && elapsed < 1500) label = '3';
  else if (elapsed >= 1500 && elapsed < 2500) label = '2';
  else if (elapsed >= 2500) label = '1';
  if (dom.countdownPrompt) {
    const resumingRest = runtime.countdownPurpose === 'resume' && runtime.pauseSnapshot?.state === STATES.REST;
    dom.countdownPrompt.textContent = elapsed < 500 ? (resumingRest ? 'RESUMING REST' : runtime.countdownPurpose === 'resume' ? 'RESUMING' : 'GET READY') : '';
  }
  if (dom.countdownValue) dom.countdownValue.textContent = label;
  if (elapsed < COUNTDOWN_MS) return;

  if (runtime.countdownPurpose === 'resume') restoreAfterPause(now);
  else startRound(now, true);
}

function startRound(now, incrementRound = true) {
  if (incrementRound) runtime.currentRound += 1;
  runtime.state = STATES.ACTIVE_ROUND;
  runtime.workState = WORK_STATES.FREE_WORK;
  runtime.roundStartedAt = now;
  runtime.roundEndsAt = now + runtime.settings.roundDuration * 1000;
  runtime.lastCueAnchorAt = now;
  runtime.cueStartedAt = 0;
  runtime.lockoutEndsAt = 0;
  scheduleNextCue(now);
  runtime.boxLabelUntil = now + BOX_LABEL_MS;
  if (dom.trainingView) dom.trainingView.dataset.trainingState = 'active';
  showBoxLabel();
  if (sessionAudioEnabled()) audio.roundStart();
  if (dom.pauseButton) dom.pauseButton.disabled = false;
  if (dom.phaseLabel) dom.phaseLabel.textContent = '';
  setRoundLabel(`ROUND ${runtime.currentRound}`, `/ ${runtime.settings.rounds}`);
  if (dom.trainingStatus) dom.trainingStatus.textContent = 'FREE BOXING';
  announce(`Round ${runtime.currentRound}. Box.`);
}

function showBoxLabel() {
  if (dom.countdownOverlay) {
    dom.countdownOverlay.classList.add('is-visible');
    dom.countdownOverlay.setAttribute('aria-hidden', 'false');
  }
  if (dom.countdownPrompt) dom.countdownPrompt.textContent = '';
  if (dom.countdownValue) dom.countdownValue.textContent = 'BOX';
}

function hideBoxLabel() {
  if (dom.countdownOverlay) {
    dom.countdownOverlay.classList.remove('is-visible');
    dom.countdownOverlay.setAttribute('aria-hidden', 'true');
  }
}

function fireCue(now) {
  if (runtime.state !== STATES.ACTIVE_ROUND || runtime.workState !== WORK_STATES.FREE_WORK) return;
  const eligible = isCueEligible({
    nowMs: now,
    scheduledCueAtMs: runtime.nextCueAt,
    roundEndsAtMs: runtime.roundEndsAt,
    lastCueAtMs: runtime.cueStartedAt || null,
    recoveryLockoutMs: runtime.settings.recoveryLockout * 1000,
    endGuardMs: END_GUARD_MS,
  });
  if (!eligible) {
    if (runtime.roundEndsAt - now <= END_GUARD_MS) runtime.nextCueAt = null;
    return;
  }

  if (runtime.roundEndsAt - now <= END_GUARD_MS) {
    runtime.nextCueAt = null;
    return;
  }

  const actualInterval = now - runtime.lastCueAnchorAt;
  const sessionRelativeAtMs = (runtime.currentRound - 1) * runtime.settings.roundDuration * 1000
    + Math.max(0, now - runtime.roundStartedAt);
  const scheduledTimestampMs = runtime.nextCueAt;
  const threat = runtime.threatEngine.nextThreat({
    round: runtime.currentRound,
    actualTimestampMs: now,
    atMs: sessionRelativeAtMs,
  });
  const cueEvent = Object.freeze({
    ...threat,
    timestamp: now,
    scheduledTimestampMs,
    intervalMs: actualInterval,
  });
  runtime.cueEvents.push(cueEvent);
  runtime.lastThreat = cueEvent;
  runtime.roundCueCounts[runtime.currentRound - 1] += 1;
  runtime.lastCueAnchorAt = now;
  runtime.cueStartedAt = now;
  runtime.lockoutEndsAt = now + runtime.settings.recoveryLockout * 1000;
  runtime.workState = WORK_STATES.DEFENSIVE_CUE;
  scheduleNextCue(now);

  const audibleWanted = runtime.settings.cueMode !== 'visual';
  const audible = audibleWanted && runtime.audioReady && audio.isReady();
  const visual = runtime.settings.cueMode !== 'audio' || (audibleWanted && !audible);
  if (audibleWanted && !audible) {
    setAudioFallback(true);
    const sessionGeneration = runtime.sessionGeneration;
    audio.prepare().then((ready) => {
      if (sessionGeneration !== runtime.sessionGeneration || ![STATES.COUNTDOWN, STATES.ACTIVE_ROUND, STATES.REST, STATES.PAUSED].includes(runtime.state)) return;
      runtime.audioReady = ready;
      if (ready && dom.audioStatus) {
        dom.audioStatus.hidden = true;
        dom.audioStatus.textContent = '';
      }
    });
  }
  if (visual) showCue(cueEvent);
  if (audible) audio.threat(cueEvent);
  if (dom.trainingStatus) dom.trainingStatus.textContent = 'DEFEND · RECOVER';
}

function showCue(threat = runtime.lastThreat) {
  if (!dom.cueOverlay) return;
  dom.cueOverlay.classList.add('is-visible');
  dom.cueOverlay.classList.remove('is-receding');
  dom.cueOverlay.classList.add('is-active', 'is-strong');
  dom.cueOverlay.setAttribute('aria-hidden', 'false');
  if (dom.trainingView) dom.trainingView.dataset.cueActive = 'true';
  if (dom.cueWord) {
    const family = STRIKE_LABELS[threat?.strikeFamily] || 'DEFEND';
    const level = threat?.targetLevel?.toUpperCase();
    dom.cueWord.textContent = level ? `${family}\n${level}` : family;
  }
  if (dom.cueContext) {
    const role = threat?.handRole?.toUpperCase();
    dom.cueContext.textContent = role
      ? `${role} HAND · INTERRUPT / SOLVE / RESET`
      : 'INTERRUPT / SOLVE / RESET';
  }
}

function hideCue() {
  if (!dom.cueOverlay) return;
  dom.cueOverlay.classList.remove('is-visible', 'is-active', 'is-strong', 'is-receding');
  dom.cueOverlay.setAttribute('aria-hidden', 'true');
  if (dom.trainingView) dom.trainingView.dataset.cueActive = 'false';
}

function updateCueState(now) {
  if (runtime.workState === WORK_STATES.DEFENSIVE_CUE) {
    const elapsed = now - runtime.cueStartedAt;
    if (elapsed >= CUE_STRONG_MS && dom.cueOverlay) {
      dom.cueOverlay.classList.remove('is-strong');
      dom.cueOverlay.classList.add('is-receding');
    }
    if (elapsed >= CUE_WORD_MS) {
      hideCue();
      runtime.workState = WORK_STATES.RECOVERY_LOCKOUT;
    }
  }

  if (runtime.workState === WORK_STATES.RECOVERY_LOCKOUT && now >= runtime.lockoutEndsAt) {
    runtime.workState = WORK_STATES.FREE_WORK;
    if (dom.trainingStatus) dom.trainingStatus.textContent = 'FREE BOXING';
  }
}

function updateActiveRound(now) {
  const remaining = runtime.roundEndsAt - now;
  if (remaining <= 0) {
    finishRound(now);
    return;
  }

  setMainTimer(remaining);
  if (runtime.boxLabelUntil && now >= runtime.boxLabelUntil) {
    runtime.boxLabelUntil = 0;
    hideBoxLabel();
  }

  updateCueState(now);
  if (
    runtime.workState === WORK_STATES.FREE_WORK
    && runtime.nextCueAt !== null
    && now >= runtime.nextCueAt
  ) {
    fireCue(now);
  }
}

function finishRound(now) {
  hideCue();
  hideBoxLabel();
  runtime.nextCueAt = null;
  runtime.workState = WORK_STATES.FREE_WORK;
  if (runtime.currentRound >= runtime.settings.rounds) {
    completeSession();
    return;
  }

  if (sessionAudioEnabled()) audio.roundEnd();
  runtime.state = STATES.REST;
  runtime.restEndsAt = now + runtime.settings.restDuration * 1000;
  if (dom.trainingView) dom.trainingView.dataset.trainingState = 'rest';
  if (dom.phaseLabel) dom.phaseLabel.textContent = 'REST';
  setRoundLabel(`ROUND ${runtime.currentRound} COMPLETE`);
  if (dom.trainingStatus) dom.trainingStatus.textContent = `NEXT: ROUND ${runtime.currentRound + 1}`;
  if (dom.nextRoundLabel) dom.nextRoundLabel.textContent = `NEXT: ROUND ${runtime.currentRound + 1}`;
  if (runtime.settings.restDuration <= 0) startRound(now, true);
  else announce(`Rest. Next, round ${runtime.currentRound + 1}.`);
}

function updateRest(now) {
  const remaining = runtime.restEndsAt - now;
  if (remaining <= 0) {
    startRound(now, true);
    return;
  }
  setMainTimer(remaining);
  if (dom.phaseLabel) dom.phaseLabel.textContent = 'REST';
  if (dom.trainingStatus) {
    dom.trainingStatus.textContent = remaining <= 10000
      ? `GET READY · ROUND ${runtime.currentRound + 1}`
      : `NEXT: ROUND ${runtime.currentRound + 1}`;
  }
  if (dom.nextRoundLabel) dom.nextRoundLabel.textContent = `NEXT: ROUND ${runtime.currentRound + 1}`;
  if (dom.restReady) dom.restReady.hidden = remaining > 10000;
}

function pauseSession({ automatic = false } = {}) {
  if (![STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state)) return;
  const now = performance.now();
  runtime.pauseSnapshot = {
    state: runtime.state,
    workState: runtime.workState,
    roundRemaining: Math.max(0, runtime.roundEndsAt - now),
    restRemaining: Math.max(0, runtime.restEndsAt - now),
    nextCueRemaining: runtime.nextCueAt === null ? null : Math.max(0, runtime.nextCueAt - now),
    cueElapsed: runtime.cueStartedAt ? Math.max(0, now - runtime.cueStartedAt) : 0,
    lockoutRemaining: runtime.lockoutEndsAt ? Math.max(0, runtime.lockoutEndsAt - now) : 0,
    boxRemaining: runtime.boxLabelUntil ? Math.max(0, runtime.boxLabelUntil - now) : 0,
    lastCueAnchorElapsed: runtime.lastCueAnchorAt ? Math.max(0, now - runtime.lastCueAnchorAt) : 0,
  };
  runtime.state = STATES.PAUSED;
  runtime.autoPaused = automatic;
  hideCue();
  hideBoxLabel();
  if (dom.trainingView) dom.trainingView.dataset.trainingState = 'paused';
  if (dom.pauseOverlay) {
    dom.pauseOverlay.classList.add('is-visible');
    dom.pauseOverlay.setAttribute('aria-hidden', 'false');
  }
  if (dom.pausePosition) {
    const remaining = runtime.pauseSnapshot.state === STATES.REST
      ? runtime.pauseSnapshot.restRemaining
      : runtime.pauseSnapshot.roundRemaining;
    dom.pausePosition.textContent = automatic
      ? `Paused when the app left the foreground · ${displayTime(remaining)} remaining`
      : runtime.pauseSnapshot.state === STATES.REST
        ? `Rest · ${displayTime(remaining)} remaining`
        : `Round ${runtime.currentRound} · ${displayTime(remaining)} remaining`;
  }
  if (dom.pauseButton) dom.pauseButton.disabled = true;
  setTrainingControlsInteractive(false);
  cancelAnimationFrame(runtime.rafId);
  runtime.rafId = 0;
  releaseWakeLock();
  dom.resumeButton?.focus();
  announce('Training paused.');
}

function pauseCountdown({ automatic = false } = {}) {
  if (runtime.state !== STATES.COUNTDOWN) return;
  runtime.countdownPausedPurpose = runtime.countdownPurpose;
  runtime.state = STATES.PAUSED;
  runtime.autoPaused = automatic;
  if (dom.trainingView) dom.trainingView.dataset.trainingState = 'paused';
  hideBoxLabel();
  if (dom.pauseOverlay) {
    dom.pauseOverlay.classList.add('is-visible');
    dom.pauseOverlay.setAttribute('aria-hidden', 'false');
  }
  if (dom.pausePosition) {
    dom.pausePosition.textContent = automatic
      ? 'Countdown paused when the app left the foreground.'
      : 'Countdown paused.';
  }
  setTrainingControlsInteractive(false);
  cancelAnimationFrame(runtime.rafId);
  runtime.rafId = 0;
  releaseWakeLock();
  dom.resumeButton?.focus();
}

async function requestResume() {
  if (runtime.state !== STATES.PAUSED || runtime.resumeGuard) return;
  runtime.resumeGuard = true;
  const generation = ++runtime.resumeGeneration;
  if (dom.resumeButton) dom.resumeButton.disabled = true;
  let resumedAudioReady = runtime.audioReady;
  if (runtime.settings.cueMode !== 'visual') {
    resumedAudioReady = await audio.prepare();
  }
  if (generation !== runtime.resumeGeneration || runtime.state !== STATES.PAUSED) {
    runtime.resumeGuard = false;
    if (dom.resumeButton) dom.resumeButton.disabled = false;
    return;
  }
  if (document.hidden) {
    runtime.resumeGuard = false;
    if (dom.resumeButton) dom.resumeButton.disabled = false;
    if (dom.pausePosition) dom.pausePosition.textContent = 'Resume is ready when the app returns to the foreground.';
    return;
  }
  runtime.audioReady = resumedAudioReady;
  if (runtime.settings.cueMode !== 'visual') setAudioFallback(!resumedAudioReady);
  requestWakeLock();
  if (runtime.countdownPausedPurpose) {
    const purpose = runtime.countdownPausedPurpose;
    runtime.countdownPausedPurpose = null;
    beginCountdown(purpose);
    return;
  }
  if (!runtime.pauseSnapshot) return;
  beginCountdown('resume');
}

function restoreAfterPause(now) {
  const snapshot = runtime.pauseSnapshot;
  if (!snapshot) return;
  runtime.state = snapshot.state;
  runtime.workState = snapshot.workState;
  runtime.roundEndsAt = now + snapshot.roundRemaining;
  runtime.restEndsAt = now + snapshot.restRemaining;
  runtime.nextCueAt = snapshot.nextCueRemaining === null ? null : now + snapshot.nextCueRemaining;
  runtime.cueStartedAt = snapshot.cueElapsed ? now - snapshot.cueElapsed : 0;
  runtime.lastCueAnchorAt = snapshot.lastCueAnchorElapsed ? now - snapshot.lastCueAnchorElapsed : now;
  runtime.roundStartedAt = now - Math.max(0, runtime.settings.roundDuration * 1000 - snapshot.roundRemaining);
  runtime.lockoutEndsAt = snapshot.lockoutRemaining ? now + snapshot.lockoutRemaining : 0;
  runtime.boxLabelUntil = snapshot.boxRemaining ? now + snapshot.boxRemaining : 0;
  runtime.pauseSnapshot = null;
  runtime.autoPaused = false;
  if (dom.pauseButton) dom.pauseButton.disabled = false;
  if (runtime.state === STATES.ACTIVE_ROUND) {
    if (dom.trainingView) dom.trainingView.dataset.trainingState = 'active';
    if (runtime.workState === WORK_STATES.DEFENSIVE_CUE && runtime.settings.cueMode !== 'audio') showCue();
    if (runtime.boxLabelUntil) showBoxLabel();
    if (dom.phaseLabel) dom.phaseLabel.textContent = '';
    setRoundLabel(`ROUND ${runtime.currentRound}`, `/ ${runtime.settings.rounds}`);
    if (dom.trainingStatus) dom.trainingStatus.textContent = runtime.workState === WORK_STATES.FREE_WORK ? 'FREE BOXING' : 'DEFEND · RECOVER';
  } else {
    if (dom.trainingView) dom.trainingView.dataset.trainingState = 'rest';
    if (dom.phaseLabel) dom.phaseLabel.textContent = 'REST';
    if (dom.trainingStatus) dom.trainingStatus.textContent = `NEXT: ROUND ${runtime.currentRound + 1}`;
  }
  if (runtime.state === STATES.ACTIVE_ROUND) {
    runtime.boxLabelUntil = now + BOX_LABEL_MS;
    showBoxLabel();
    if (sessionAudioEnabled()) audio.roundStart();
    announce('Box.');
  } else {
    hideBoxLabel();
    announce('Rest resumed.');
  }
}

function openEndConfirmation() {
  if (![STATES.COUNTDOWN, STATES.ACTIVE_ROUND, STATES.REST, STATES.PAUSED].includes(runtime.state)) return;
  cancelPendingResume();
  runtime.endDialogPaused = runtime.state !== STATES.PAUSED;
  if (runtime.state === STATES.COUNTDOWN) pauseCountdown();
  else if ([STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state)) pauseSession();
  setModal(dom.endModal, true, dom.continueTraining);
}

function endSession() {
  cancelPendingResume();
  setModal(dom.endModal, false);
  cancelAnimationFrame(runtime.rafId);
  runtime.rafId = 0;
  hideCue();
  hideBoxLabel();
  if (dom.pauseOverlay) {
    dom.pauseOverlay.classList.remove('is-visible');
    dom.pauseOverlay.setAttribute('aria-hidden', 'true');
  }
  runtime.state = STATES.SETUP;
  runtime.endDialogPaused = false;
  runtime.countdownPausedPurpose = null;
  releaseWakeLock();
  showView('setup');
  dom.startButton?.focus();
  announce('Session ended.');
}

function cueStats() {
  return calculateCueStats(runtime.cueEvents);
}

function normalizedStats() {
  const raw = cueStats();
  const intervals = runtime.cueEvents.map((event) => event.intervalMs);
  return {
    count: raw.totalCues ?? raw.count ?? intervals.length,
    averageMs: raw.averageMs ?? raw.averageIntervalMs ?? raw.average ?? null,
    shortestMs: raw.shortestMs ?? raw.shortestIntervalMs ?? raw.shortest ?? null,
    longestMs: raw.longestMs ?? raw.longestIntervalMs ?? raw.longest ?? null,
  };
}

function formatStatSeconds(milliseconds) {
  return milliseconds === null || !Number.isFinite(milliseconds) ? '—' : `${(milliseconds / 1000).toFixed(1)} sec`;
}

function summarizeThreats(events) {
  const summary = {
    strikeFamily: { jab: 0, rearStraight: 0, hook: 0 },
    targetLevel: { head: 0, body: 0 },
    opponentState: { read: 0, probe: 0, pressure: 0, reset: 0 },
  };
  events.forEach((event) => {
    if (Object.hasOwn(summary.strikeFamily, event.strikeFamily)) summary.strikeFamily[event.strikeFamily] += 1;
    if (Object.hasOwn(summary.targetLevel, event.targetLevel)) summary.targetLevel[event.targetLevel] += 1;
    const state = event.opponentContext?.state;
    if (Object.hasOwn(summary.opponentState, state)) summary.opponentState[state] += 1;
  });
  return summary;
}

function completeSession() {
  runtime.state = STATES.SESSION_COMPLETE;
  cancelAnimationFrame(runtime.rafId);
  runtime.rafId = 0;
  hideCue();
  hideBoxLabel();
  releaseWakeLock();
  if (sessionAudioEnabled()) {
    audio.roundEnd();
    audio.complete();
  }

  const stats = normalizedStats();
  const historyEntry = {
    id: window.crypto?.randomUUID?.() || `${Date.now()}-${Math.round(secureRandom() * 1e9)}`,
    version: APP_VERSION,
    completedAt: new Date().toISOString(),
    startedAt: runtime.sessionStartedWallTime,
    rounds: runtime.settings.rounds,
    intensity: runtime.settings.intensity,
    roundDuration: runtime.settings.roundDuration,
    activeTrainingSeconds: runtime.settings.rounds * runtime.settings.roundDuration,
    cueCount: runtime.cueEvents.length,
    interruptionsPerRound: [...runtime.roundCueCounts],
    averageIntervalMs: stats.averageMs,
    shortestIntervalMs: stats.shortestMs,
    longestIntervalMs: stats.longestMs,
    settings: { ...runtime.settings },
    threatSchemaVersion: 1,
    threatSummary: summarizeThreats(runtime.cueEvents),
    selfRating: null,
  };
  runtime.activeHistoryId = historyEntry.id;
  const history = readHistory();
  history.unshift(historyEntry);
  writeStored(STORAGE.history, history.slice(0, MAX_HISTORY));
  renderSummary(historyEntry);
  renderHistory();
  showView('summary');
  announce('Session complete.');
}

function statCard(label, value) {
  const item = document.createElement('div');
  item.className = 'stat-card';
  const term = document.createElement('dt');
  term.textContent = label;
  const detail = document.createElement('dd');
  detail.textContent = value;
  item.append(term, detail);
  return item;
}

function renderSummary(entry) {
  if (dom.statRounds) dom.statRounds.textContent = String(entry.rounds);
  if (dom.statTrainingTime) dom.statTrainingTime.textContent = formatDuration(entry.activeTrainingSeconds * 1000);
  if (dom.statCueCount) dom.statCueCount.textContent = String(entry.cueCount);
  if (dom.statCuesPerRound) {
    dom.statCuesPerRound.textContent = entry.interruptionsPerRound
      .map((count, index) => `R${index + 1} ${count}`)
      .join(' · ');
  }
  if (dom.statAverage) dom.statAverage.textContent = formatStatSeconds(entry.averageIntervalMs);
  if (dom.statShortest) dom.statShortest.textContent = formatStatSeconds(entry.shortestIntervalMs);
  if (dom.statLongest) dom.statLongest.textContent = formatStatSeconds(entry.longestIntervalMs);
  if (dom.ratingForm) dom.ratingForm.reset();
  if (dom.ratingStatus) dom.ratingStatus.textContent = '';
}

function saveSelfRating() {
  if (!runtime.activeHistoryId || !dom.ratingForm) return;
  const data = new FormData(dom.ratingForm);
  const organization = data.get('organizationRating');
  const caught = data.get('caughtFrequency');
  if (!organization && !caught) return;
  const history = readHistory();
  const entry = history.find((item) => item.id === runtime.activeHistoryId);
  if (!entry) return;
  entry.selfRating = {
    organization: organization ? Number(organization) : null,
    caught: caught || null,
  };
  writeStored(STORAGE.history, history);
  if (dom.ratingStatus) dom.ratingStatus.textContent = 'Subjective rating saved on this device.';
  renderHistory();
}

function readableDate(iso) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function historyCard(entry) {
  const item = document.createElement('li');
  item.className = 'history-entry';
  const details = document.createElement('dl');
  details.className = 'history-entry__stats';
  const cell = (label, value) => {
    const wrapper = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    wrapper.append(term, detail);
    return wrapper;
  };
  const ratingPieces = [];
  if (entry.selfRating?.organization) ratingPieces.push(`Organization ${entry.selfRating.organization}/5`);
  if (entry.selfRating?.caught) ratingPieces.push(`Caught: ${entry.selfRating.caught}`);
  details.append(
    cell('Session', `${readableDate(entry.completedAt)} · ${(entry.intensity || entry.settings?.intensity || 'legacy').toUpperCase()}${ratingPieces.length ? ` · ${ratingPieces.join(' · ')}` : ''}`),
    cell('Rounds / time', `${entry.rounds} · ${formatDuration((entry.activeTrainingSeconds ?? entry.rounds * entry.roundDuration) * 1000)}`),
    cell('Interruptions', String(entry.cueCount)),
    cell('Average interval', formatStatSeconds(entry.averageIntervalMs)),
  );
  item.append(details);
  return item;
}

function renderHistory() {
  if (!dom.historyList) return;
  const history = readHistory();
  if (history.length) {
    dom.historyList.replaceChildren(...history.map(historyCard));
  } else if (dom.historyEmpty) {
    dom.historyEmpty.hidden = false;
    dom.historyList.replaceChildren(dom.historyEmpty);
  } else {
    dom.historyList.replaceChildren();
  }
  if (dom.clearHistory) dom.clearHistory.disabled = history.length === 0;
}

function clearHistory() {
  writeStored(STORAGE.history, []);
  runtime.activeHistoryId = null;
  setModal(dom.clearHistoryModal, false);
  renderHistory();
  announce('Session history cleared.');
}

function ensureLoop() {
  if (!runtime.rafId) runtime.rafId = requestAnimationFrame(tick);
}

function tick(now) {
  runtime.rafId = 0;
  if (runtime.state === STATES.COUNTDOWN) updateCountdown(now);
  else if (runtime.state === STATES.ACTIVE_ROUND) updateActiveRound(now);
  else if (runtime.state === STATES.REST) updateRest(now);

  if ([STATES.COUNTDOWN, STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state)) {
    runtime.rafId = requestAnimationFrame(tick);
  }
}

async function auditionThreat(button) {
  if (!button || !dom.setupView || dom.setupView.hidden) return;
  cancelPendingStart();
  const generation = ++auditionGeneration;
  dom.auditionButtons.forEach((item) => { item.disabled = true; });
  if (dom.auditionStatus) dom.auditionStatus.textContent = 'Preparing sound…';
  audio.stopPreview();
  const volume = Number(dom.form?.elements.namedItem('volume')?.value ?? DEFAULT_SETTINGS.volume);
  audio.setVolume(volume);
  if (volume <= 0) {
    dom.auditionButtons.forEach((item) => { item.disabled = false; });
    if (dom.auditionStatus) dom.auditionStatus.textContent = 'Cue volume is muted. Raise the volume to audition a sound.';
    return;
  }
  const ready = await audio.prepare();

  const setupVisible = dom.setupView && !dom.setupView.hidden
    && [STATES.SETUP, STATES.SESSION_COMPLETE].includes(runtime.state);
  if (generation !== auditionGeneration || !setupVisible) return;

  dom.auditionButtons.forEach((item) => { item.disabled = false; });
  const family = button.dataset.auditionFamily;
  const targetLevel = button.dataset.auditionLevel;
  const familyLabel = STRIKE_LABELS[family] === 'REAR 2' ? 'Rear straight' : STRIKE_LABELS[family];
  if (!ready) {
    if (dom.auditionStatus) dom.auditionStatus.textContent = 'Audio is unavailable. Check browser audio permission and try again.';
    return;
  }

  audio.threat({ strikeFamily: family, targetLevel }, { preview: true });
  if (dom.auditionStatus) {
    dom.auditionStatus.textContent = `Played ${familyLabel} — ${targetLevel} register.`;
  }
}

function wireEvents() {
  dom.form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = getFormSettings();
    showFormErrors(result.errors);
    if (result.errors.length) return;
    runtime.settings = result.settings;
    writeStored(STORAGE.settings, result.settings);
    beginSession(result.settings);
  });

  dom.form?.addEventListener('input', (event) => {
    cancelPendingStart();
    if (event.target.name === 'intensity') applyIntensityPreset(event.target.value);
    if (event.target.name === 'volume') updateVolumeOutput();
    if (event.target.name === 'roundDuration' || event.target.name === 'restDuration') updateCustomDurationFields();
    if (['minInterval', 'maxInterval', 'recoveryLockout'].includes(event.target.name)) updateIntervalValidation();
    updatePresetSelection();
    persistFormIfValid();
  });

  dom.form?.addEventListener('change', updateCustomDurationFields);

  $$('[data-preset-target][data-preset-value]').forEach((button) => {
    button.addEventListener('click', () => {
      const input = dom.form?.elements.namedItem(button.dataset.presetTarget);
      if (!input) return;
      input.value = button.dataset.presetValue;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });

  const applyDefaults = () => {
    runtime.settings = { ...DEFAULT_SETTINGS };
    setFormSettings(runtime.settings);
    writeStored(STORAGE.settings, runtime.settings);
    showFormErrors();
    setModal(dom.resetDefaultsModal, false);
    announce('Settings reset to defaults.');
  };
  dom.resetDefaults?.addEventListener('click', () => {
    cancelPendingStart();
    cancelAudition();
    setModal(dom.resetDefaultsModal, true, dom.cancelResetDefaults);
  });
  dom.cancelResetDefaults?.addEventListener('click', () => setModal(dom.resetDefaultsModal, false));
  dom.confirmResetDefaults?.addEventListener('click', applyDefaults);

  dom.auditionButtons.forEach((button) => {
    button.addEventListener('click', () => auditionThreat(button));
  });

  dom.fullscreenButton?.addEventListener('click', enterFullscreen);
  dom.pauseButton?.addEventListener('click', () => pauseSession());
  dom.resumeButton?.addEventListener('click', requestResume);
  dom.pauseEndButton?.addEventListener('click', openEndConfirmation);
  dom.endButton?.addEventListener('click', openEndConfirmation);
  dom.continueTraining?.addEventListener('click', () => {
    setModal(dom.endModal, false);
    const shouldResume = runtime.endDialogPaused;
    runtime.endDialogPaused = false;
    if (shouldResume) requestResume();
  });
  dom.confirmEnd?.addEventListener('click', endSession);
  dom.ratingForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSelfRating();
  });
  dom.runAgain?.addEventListener('click', () => beginSession(runtime.settings));
  dom.changeSettings?.addEventListener('click', () => {
    runtime.state = STATES.SETUP;
    showView('setup');
  });
  dom.clearHistory?.addEventListener('click', () => setModal(dom.clearHistoryModal, true, dom.cancelClearHistory));
  dom.cancelClearHistory?.addEventListener('click', () => setModal(dom.clearHistoryModal, false));
  dom.confirmClearHistory?.addEventListener('click', clearHistory);

  $$('[data-view-target]').forEach((button) => {
    button.addEventListener('click', () => {
      if (![STATES.SETUP, STATES.SESSION_COMPLETE].includes(runtime.state)) return;
      const target = button.dataset.viewTarget.replace(/-view$/, '');
      showView(target);
      if (target === 'history') renderHistory();
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && runtime.state === STATES.COUNTDOWN) {
      pauseCountdown({ automatic: true });
    } else if (document.hidden && [STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state)) {
      pauseSession({ automatic: true });
    } else if (!document.hidden && runtime.state !== STATES.PAUSED && [STATES.COUNTDOWN, STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state)) {
      requestWakeLock();
    }
  });

  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (dom.fullscreenButton) dom.fullscreenButton.setAttribute('aria-pressed', String(active));
    if (dom.fullscreenStatus) dom.fullscreenStatus.textContent = active ? 'Fullscreen ready.' : 'Fullscreen exited. Training will still work.';
  });
  document.addEventListener('webkitfullscreenchange', () => {
    const active = Boolean(document.webkitFullscreenElement || document.fullscreenElement);
    if (dom.fullscreenButton) dom.fullscreenButton.setAttribute('aria-pressed', String(active));
    if (dom.fullscreenStatus) dom.fullscreenStatus.textContent = active ? 'Fullscreen ready.' : 'Fullscreen exited. Training will still work.';
  });

  document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'p' && [STATES.ACTIVE_ROUND, STATES.REST].includes(runtime.state)) {
      event.preventDefault();
      pauseSession();
    }
  });

  dom.endModal?.addEventListener('cancel', (event) => {
    event.preventDefault();
    setModal(dom.endModal, false);
    const shouldResume = runtime.endDialogPaused;
    runtime.endDialogPaused = false;
    if (shouldResume) requestResume();
  });
  dom.clearHistoryModal?.addEventListener('cancel', (event) => {
    event.preventDefault();
    setModal(dom.clearHistoryModal, false);
  });
  dom.resetDefaultsModal?.addEventListener('cancel', (event) => {
    event.preventDefault();
    setModal(dom.resetDefaultsModal, false);
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline installation is an enhancement; the live trainer remains usable.
    });
  });
}

function initialize() {
  runtime.settings = loadSettings();
  setFormSettings(runtime.settings);
  audio.setVolume(runtime.settings.volume);
  wireEvents();
  renderHistory();
  showView('setup', { focus: false });
  registerServiceWorker();
}

initialize();
