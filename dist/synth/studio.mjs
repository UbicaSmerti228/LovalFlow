import { setupDiction } from './diction.mjs';
import { playGuide } from './preview.mjs';
import { saveBacking, readBacking, clearBacking } from './instrument.mjs';
import { loadAccents } from './accent.mjs';
import { SR, FRAME, freq, name, clamp, defaults, presets, textUnits, plan, articulation, phoneFrames } from './score.mjs';
import {
  CURVE_SIZE,
  cleanCurve,
  drawCurve,
  curveAt,
  manualFrames,
  axisIntent,
  transposeGroup,
  quantizeGroup,
  clipboardNotes,
  pasteNotes
} from './editing.mjs';
import { setupCPUIsolation } from './isolation.mjs';
import {
  fetchPresets,
  fetchPreset,
  decodeBytes,
  audioBytes,
  scoreSignature,
  canReuseRender,
  localPresetPlan,
  splicePreset
} from './presets.mjs';
import {
  track as createTrack,
  audibleTracks,
  harmonyNotes,
  doubleNotes,
  trackSummary,
  loopBounds,
  COLORS,
  MAX_TRACKS,
  automate,
  paintAutomation,
  expressionPad,
  addBreaths,
  smartQuantize
} from './arrangement.mjs';
const $ = (id) => document.getElementById(id);
const keyNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
for (const k of keyNames)
  for (const mode of ['major', 'minor'])
    $('key').add(new Option(k + ' ' + (mode === 'major' ? 'мажор' : 'минор'), k + ' ' + mode));
let bankFile = null,
  voiceUsed = false;
let notes = [],
  selected = null,
  params = { ...defaults },
  history = [],
  future = [],
  variant = 0,
  analysis = null,
  inst = null,
  instFile = null,
  voc = null,
  renderRevision = -1,
  revision = 0,
  ctx = null,
  worker = null,
  job = 0,
  busy = false,
  px = 100,
  playing = false,
  playSources = [],
  playStart = 0,
  playAt = 0,
  raf = 0,
  dict = null,
  projectTitle = 'VocaFlow',
  musicAnalysisWorker = null,
  loadingAudio = false;
const PITCH_TOP = 84,
  PITCH_LOW = 36,
  KEY = 52,
  RULER = 25;
let ROW = 26,
  HEIGHT = (PITCH_TOP - PITCH_LOW + 1) * ROW,
  selectedIds = new Set(),
  clip = [],
  timings = {},
  pendingNote = null;
let durMemo = null,
  rollWindow = null,
  baseDictPromise = null,
  englishPromise = null,
  saveTimer = null,
  waveMemo = null,
  perfMode = 'auto';
try {
  perfMode = localStorage.getItem('vf-perf-mode') || 'auto';
} catch {}
let presetEntries = [],
  presetRef = null,
  presetRendered = null,
  presetBase = null,
  presetLoading = false,
  presetManifestPromise = null;
let tracks = [createTrack('lead', 'Вокал 1', notes, params, 0)],
  activeTrack = 'lead',
  renderedTracks = new Map(),
  customDict = {},
  ghosts = true,
  metroTimer = null,
  metroNodes = [],
  playToken = 0;
const shortMedia = matchMedia('(orientation: landscape) and (max-height: 560px) and (min-width: 600px)');
const smallMedia = matchMedia('(max-width: 920px)');
const isMobile = () => smallMedia.matches || shortMedia.matches;
let toolMode = isMobile() ? 'pan' : 'move',
  inspectView = isMobile() ? 'mix' : 'note',
  rollShown = false,
  previousLandscape = shortMedia.matches;
const svg = (n) => `<svg class="icon" aria-hidden="true"><use href="../assets/icons.svg#${n}"/></svg>`;
const quantity = (n, one, few, many) =>
  n + ' ' + (n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many);
const syllableCount = (n) => quantity(n, 'слог', 'слога', 'слогов');
const noteTotal = (n) => quantity(n, 'нота', 'ноты', 'нот');
const stage = (s, detail = '', type = '') => {
  $('status').textContent = s;
  $('status').className = type;
  $('statusDetail').textContent = detail;
  document.body.dataset.status = type || 'normal';
};
function setInspector(view) {
  inspectView = view;
  for (const b of document.querySelectorAll('.mobile-nav [data-panel=right]'))
    b.setAttribute(
      'aria-selected',
      String(
        document.body.dataset.panel === 'right' &&
          (b.dataset.target === view || (b.dataset.target === 'note' && view === 'tune'))
      )
    );
  if (view === 'tune')
    getDict()
      .then(() => {
        if (inspectView === 'tune') renderPhoneTiming();
      })
      .catch(() => {});
  document.querySelector('.right').dataset.view = view;
  document
    .querySelectorAll('[data-inspect]')
    .forEach((b) => b.setAttribute('aria-selected', String(b.dataset.inspect === view)));
  document.querySelectorAll('.right-scroll [data-view]').forEach((e) => (e.hidden = e.dataset.view !== view));
  document.querySelector('.right-scroll').scrollTop = 0;
}
function mobilePanel(panel, view) {
  const studio = document.querySelector('.studio');
  studio.dataset.panel = panel;
  document.body.dataset.panel = panel;
  for (const b of document.querySelectorAll('.mobile-nav button'))
    b.setAttribute('aria-selected', String(b.dataset.panel === panel));
  $('drawerBackdrop').hidden = !(shortMedia.matches && panel !== 'center');
  if (panel === 'right') setInspector(view || inspectView);
  requestAnimationFrame(() => {
    drawRoll();
    drawWave();
    if (panel === 'center' && !rollShown) {
      revealNote();
      rollShown = true;
    }
  });
}
function setTool(t) {
  toolMode = t;
  $('roll').dataset.tool = t;
  $('toolHint').textContent = {
    pan: 'ЛИСТАТЬ',
    move: 'ДВИГАТЬ',
    resize: 'ДЛИНА',
    draw: 'НОВЫЕ НОТЫ',
    multi: 'ВЫБОР',
    pitch: 'PITCH'
  }[t];
  for (const [id, v] of [
    ['toolPan', 'pan'],
    ['toolMove', 'move'],
    ['toolResize', 'resize']
  ])
    $(id).setAttribute('aria-pressed', String(t === v));
  $('toolMore').setAttribute('aria-pressed', String(['draw', 'multi', 'pitch'].includes(t)));
  for (const b of document.querySelectorAll('[data-edit-mode]'))
    b.setAttribute('aria-pressed', String(b.dataset.editMode === t));
  pendingNote = null;
  document.querySelector('.n.preview')?.remove();
}
setupDiction($, () => customDict);
$('voiceOptions').onclick = () => {
  const panel = $('bankPanel');
  panel.open = !panel.open;
  $('voiceOptions').setAttribute('aria-expanded', String(panel.open));
};
$('bankPanel').ontoggle = () => $('voiceOptions').setAttribute('aria-expanded', String($('bankPanel').open));
$('voiceOptions').setAttribute('aria-expanded', 'false');
$('lyrics').addEventListener('focus', () => {
  if (isMobile()) $('lyrics').scrollIntoView({ block: 'nearest' });
});
if (isMobile()) {
  px = 156;
  ROW = 32;
  HEIGHT = (PITCH_TOP - PITCH_LOW + 1) * ROW;
  document.documentElement.style.setProperty('--row', ROW + 'px');
}
setTool(toolMode);
mobilePanel(shortMedia.matches ? 'center' : 'left');
document
  .querySelectorAll('.mobile-nav button')
  .forEach((b) => (b.onclick = () => mobilePanel(b.dataset.panel, b.dataset.target)));
document.querySelectorAll('[data-close-drawer]').forEach((b) => (b.onclick = () => mobilePanel('center')));
$('drawerBackdrop').onclick = () => mobilePanel('center');
document.querySelectorAll('[data-inspect]').forEach((b) => (b.onclick = () => setInspector(b.dataset.inspect)));
$('emptyCompose').onclick = () => mobilePanel('left');
$('quickSel').onclick = () => (selectedIds.size > 1 ? openMenu() : mobilePanel('right', 'note'));
$('quickUp').onclick = () => $('higher').click();
$('quickDown').onclick = () => $('lower').click();
$('toolPan').onclick = () => {
  setTool('pan');
  drawRoll();
};
$('toolMove').onclick = () => {
  setTool('move');
  drawRoll();
};
$('toolResize').onclick = () => {
  setTool('resize');
  drawRoll();
};
if (!['auto', 'fast', 'safe'].includes(perfMode)) perfMode = 'auto';
$('performanceMode').value = perfMode;
$('performanceMode').onchange = () => {
  stemCache.clear();
  perfMode = $('performanceMode').value;
  try {
    localStorage.setItem('vf-perf-mode', perfMode);
  } catch {}
  if (worker && !busy) {
    worker.terminate();
    worker = null;
  }
  stage('Режим движка изменён', 'Новый режим применяется при следующем синтезе.', 'ok');
};
$('bankFile').onchange = (e) => {
  stemCache.clear();
  bankFile = e.target.files[0] || null;
  $('bankStatus').textContent = bankFile ? bankFile.name : 'Автоматическая загрузка с официального источника';
  if (worker && !busy) {
    worker.terminate();
    worker = null;
  }
  buttons();
};
const getCtx = () => (ctx ??= new AudioContext());
const current = () => notes.find((n) => n.id === selected);
const copy = (x) => JSON.parse(JSON.stringify(x));
function active() {
  return tracks.find((t) => t.id === activeTrack) || tracks[0];
}
function syncTrack() {
  const t = active();
  if (!t) return;
  t.notes = notes;
  t.params = params;
  t.variant = variant;
  t.lyrics = $('lyrics').value;
  t.language = $('language').value;
  t.preset = $('preset').value;
}
function loadTrack(t) {
  activeTrack = t.id;
  notes = t.notes;
  params = { ...defaults, ...t.params };
  $('autoBreath').checked = !!params.autoBreath;
  variant = t.variant || 0;
  $('lyrics').value = t.lyrics || '';
  $('language').value = t.language || 'auto';
  $('preset').value = t.preset || 'classic';
  selected = notes[0]?.id || null;
  selectedIds = new Set([selected].filter(Boolean));
  pendingNote = null;
  syncSliders();
}
function snapshot() {
  syncTrack();
  return copy({ notes, params, tracks, activeTrack, selected, selectedIds: [...selectedIds], variant });
}
function restoreSelection(s) {
  durMemo = null;
  if (s.tracks) {
    tracks = s.tracks;
    activeTrack = s.activeTrack;
    loadTrack(active());
  }
  ({ notes, params, selected, variant } = s);
  selectedIds = new Set(s.selectedIds || [selected].filter(Boolean));
  syncTrack();
}
function normalizeSelection() {
  selectedIds = new Set([...selectedIds].filter((id) => notes.some((n) => n.id === id)));
  if (selected && !selectedIds.has(selected)) {
    selectedIds = new Set([selected]);
  }
  if (!selected || !notes.some((n) => n.id === selected)) {
    selected = [...selectedIds].at(-1) || null;
  }
}
function remember() {
  history.push(snapshot());
  if (history.length > 60) history.shift();
  future = [];
}
function dirty() {
  if (typeof stemCache !== 'undefined')
    for (const id of stemCache.keys()) if (!tracks.some((t) => t.id === id)) stemCache.delete(id);
  normalizeSelection();
  syncTrack();
  durMemo = null;
  if (presetRef) presetRef = { ...presetRef, ready: false };
  timings = {};
  pendingNote = null;
  revision++;
  renderRevision = -1;
  voc = null;
  renderedTracks.clear();
  stop();
  drawRoll();
  inspect();
  buttons();
  persist();
}
function applySnapshot(s) {
  restoreSelection(s);
  syncSliders();
  dirty();
}
function undo() {
  if (!history.length) return;
  future.push(snapshot());
  applySnapshot(history.pop());
}
function redo() {
  if (!future.length) return;
  history.push(snapshot());
  applySnapshot(future.pop());
}
$('undo').onclick = undo;
$('redo').onclick = redo;
function timeLabel(t) {
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;
}
function duration() {
  const key = [revision, inst?.duration || 0, renderRevision, renderedTracks.size].join('|');
  if (durMemo?.key === key) return durMemo.value;
  let d = Math.max(0, inst?.duration || 0);
  for (const t of tracks)
    for (const n of t.id === activeTrack ? notes : t.notes) d = Math.max(d, n.start + n.duration);
  for (const b of renderedTracks.values()) d = Math.max(d, b.duration);
  durMemo = { key, value: d };
  return d;
}
function buttons() {
  document.body.dataset.busy = String(busy);
  $('presetPartialBox').hidden = !presetBase || !tracks.some((t) => t.id === presetBase.id);
  $('presetPartial').disabled = busy;
  $('articulation').disabled = busy;
  $('bankFile').disabled = busy;
  $('musicFile').disabled = busy;
  $('projectHub').disabled = busy;
  $('presetShortcut').disabled = busy;
  $('presetOpen').disabled = busy || !presetEntries.length;
  $('newBlank').disabled = busy;
  $('projectFileOpen').disabled = busy;
  $('continueProject').disabled = busy;
  $('performanceMode').disabled = busy;
  document.body.dataset.playing = String(playing);
  document.body.dataset.inst = String(!!inst);
  document.body.dataset.audio = String(!!(inst || voc));
  $('undo').disabled = !history.length || busy;
  $('redo').disabled = !future.length || busy;
  for (const i of ['generate', 'variant', 'addNote', 'deleteNote', 'synthesize', 'openProject'])
    $(i).disabled = busy || (['synthesize'].includes(i) && !tracks.some((t) => t.notes.some((n) => !n.mute)));
  $('deleteNote').disabled = busy || !current();
  const playable = tracks.some((t) => t.notes.some((n) => !n.mute));
  $('play').disabled = busy || (!inst && !voc && !playable);
  $('play').title = !voc && playable ? 'Прослушать ноты' : 'Воспроизвести';
  if (!playing) $('play').setAttribute('aria-label', $('play').title);
  $('listen').options[0].textContent = !voc && playable ? (inst ? 'С битом' : 'Ноты') : 'Микс';
  $('listen').options[1].textContent = !voc && playable ? 'Мелодия' : 'Вокал';
  $('listen').options[2].disabled = !inst;
  if (!inst && $('listen').value === 'instrumental') $('listen').value = 'mix';
  const rebuild = voc && presetBase && !$('presetPartial').checked;
  $('synthesize').querySelector('span').textContent = rebuild ? 'Перепеть' : voc ? 'Обновить' : 'Синтез';
  $('synthesize').title = rebuild ? 'Заново спеть всю партию с выбранными переходами' : 'Синтезировать вокал';
  $('guideHint').hidden = !!voc || !playable || busy;
  $('guideHint').textContent = !bankFile && !voiceUsed ? 'Первый синтез ≈384 МБ' : 'Ноты без вокала';
  $('exportVocal').disabled = !voc || busy;
  $('exportTrack').disabled = busy || !renderedTracks.has(activeTrack);
  $('exportMix').disabled = busy || (!voc && !inst);
  $('exportMp3').disabled = busy || (!voc && !inst);
  $('exportMidi').disabled = !notes.length || busy;
  $('exportUstx').disabled = !notes.length || busy;
  $('cancel').hidden = !busy;
  $('noteCount').textContent = `${tracks.length} дор. · ${noteTotal(notes.length)} · ${timeLabel(duration())}`;
  $('activeTrackName').textContent = active().name;
  $('activeTrackColor').style.background = active().color;
  document.documentElement.style.setProperty('--track-color', active().color);
  const n = current();
  for (const id of ['quickSel', 'quickUp', 'quickDown']) $(id).disabled = !n || busy;
  $('quickNote').textContent =
    selectedIds.size > 1 ? `Выбрано: ${selectedIds.size}` : n ? `${n.label} · ${name(n.midi)}` : 'Нет ноты';
  updateMenu();
  refreshTrackButtons();
}

const sliderDef = [
  ['energy', 'Энергичность', 0, 1, 0.05],
  ['complexity', 'Сложность мелодии', 0, 1, 0.05],
  ['smooth', 'Плавность переходов', 0, 1, 0.05],
  ['vibrato', 'Вибрато', 0, 1, 0.05],
  ['tension', 'Напор', -0.6, 0.6, 0.05],
  ['breath', 'Придыхание', -0.5, 0.5, 0.05],
  ['speed', 'Скорость', 0.55, 1.8, 0.05]
];
for (const [id, label, min, max, step] of sliderDef) {
  const e = document.createElement('label');
  e.className = 'slider';
  e.innerHTML = `<span>${label}</span><output id="${id}Val"></output><input aria-label="${label}" id="param-${id}" type="range" min="${min}" max="${max}" step="${step}" />`;
  $('sliders').append(e);
  const input = $('param-' + id);
  input.oninput = () => {
    $(id + 'Val').value = Number(input.value).toFixed(2);
  };
  input.onchange = () => {
    remember();
    params[id] = Number(input.value);
    dirty();
  };
}
$('presetPartial').onchange = buttons;
$('articulation').onchange = () => {
  remember();
  if ($('articulation').value === 'flow') params.articulation = 'flow';
  else delete params.articulation;
  syncSliders();
  dirty();
  stage('Переходы изменены', 'Нажмите «Синтез», чтобы услышать новую версию дорожки.');
};
function syncSliders() {
  $('articulation').value = articulation(params);
  $('articulationHint').textContent = articulation(params) === 'classic'
    ? 'Голос переходит к новой ноте в начале слога. Учитываются и нарисованные кривые.'
    : 'Переход начинается до границы нот. Ноты с ручными кривыми звучат без сглаживания.';
  $('autoBreath').checked = !!params.autoBreath;
  for (const [id] of sliderDef) {
    $('param-' + id).value = params[id];
    $(id + 'Val').value = Number(params[id]).toFixed(2);
  }
  $('rangeLow').value = params.rangeLow;
  $('rangeHigh').value = params.rangeHigh;
  $('steps').value = params.steps;
}
$('autoBreath').onchange = () => {
  remember();
  params.autoBreath = $('autoBreath').checked;
  dirty();
};
$('preset').onchange = () => {
  remember();
  params = { ...params, ...presets[$('preset').value] };
  syncSliders();
  dirty();
};
for (const id of ['rangeLow', 'rangeHigh', 'steps'])
  $(id).onchange = () => {
    remember();
    params[id] = Number($(id).value);
    if (params.rangeLow >= params.rangeHigh) {
      params.rangeHigh = clamp(params.rangeLow + 1, 37, 88);
    }
    syncSliders();
    dirty();
  };
syncSliders();
const keyBox = $('keys');
for (let p = PITCH_TOP; p >= PITCH_LOW; p--) {
  const el = document.createElement('div');
  el.className = 'key' + ([1, 3, 6, 8, 10].includes(p % 12) ? ' black' : '') + (p % 12 === 0 ? ' c' : '');
  el.textContent = name(p);
  el.dataset.pitch = p;
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.setAttribute('aria-label', 'Прослушать ' + name(p));
  el.onclick = () => auditionPitch(p, el);
  el.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      auditionPitch(p, el);
    }
  };
  keyBox.append(el);
}
function revealNote(scrollX = false) {
  const roll = $('roll');
  if (!roll.clientHeight) return;
  const n = current() || notes[0];
  if (n) {
    roll.scrollTop = Math.max(0, (PITCH_TOP - n.midi) * ROW + RULER - (roll.clientHeight - ROW) / 2);
    if (scrollX) {
      roll.scrollLeft = Math.max(0, n.start * px - (roll.clientWidth - KEY) / 3);
    }
  } else {
    roll.scrollTop = Math.max(0, (PITCH_TOP - 68) * ROW - (roll.clientHeight - ROW) / 2);
  }
  positionEmpty();
}
function positionEmpty() {
  const r = $('roll');
  $('empty').style.top = Math.max(RULER + 20, r.scrollTop + Math.min(50, r.clientHeight * 0.16)) + 'px';
  $('empty').style.left = KEY + 16 + r.scrollLeft + 'px';
}
function drawRoll() {
  const roll = $('roll');
  if (!roll.clientWidth) {
    buttons();
    return;
  }
  const width = Math.max(roll.clientWidth, KEY + Math.max(8, duration() + 2) * px),
    grid = $('grid');
  grid.style.width = width + 'px';
  grid.style.height = HEIGHT + RULER + 'px';
  const area = $('notes'),
    ruler = $('ruler');
  ruler.innerHTML = '';
  const bpm = clamp(Number($('bpm').value) || 120, 50, 220),
    beat = 60 / bpm;
  area.style.backgroundImage = `repeating-linear-gradient(to right,#ffffff13 0,#ffffff13 1px,transparent 1px,transparent ${beat * px}px),repeating-linear-gradient(to right,#ffffff32 0,#ffffff32 1px,transparent 1px,transparent ${beat * 4 * px}px)`;
  renderRollWindow(true);
  buttons();
}
function inRollWindow(n) {
  return !rollWindow || (n.start + n.duration >= rollWindow.from && n.start <= rollWindow.to);
}
function renderRollWindow(force = false) {
  const roll = $('roll');
  if (!roll.clientWidth) return;
  const left = roll.scrollLeft / px,
    right = (roll.scrollLeft + roll.clientWidth) / px,
    span = roll.clientWidth / px;
  if (!force && rollWindow && left >= rollWindow.from + span * 0.4 && right <= rollWindow.to - span * 0.4) return;
  rollWindow = { from: left - span * 1.25, to: right + span * 1.25 };
  const area = $('notes'),
    ruler = $('ruler'),
    width = $('grid').clientWidth,
    bpm = clamp(Number($('bpm').value) || 120, 50, 220),
    beat = 60 / bpm;
  ruler.replaceChildren();
  for (
    let i = Math.max(0, Math.floor(rollWindow.from / (beat * 4)) * 4);
    i <= Math.min(Math.ceil((width - KEY) / px / beat), Math.ceil(rollWindow.to / beat));
    i += 4
  ) {
    const el = document.createElement('span');
    el.style.left = i * beat * px + 5 + 'px';
    el.textContent = `${i / 4 + 1} · ${Math.floor(i * beat)}s`;
    ruler.append(el);
  }
  area.replaceChildren();
  drawGhosts();
  for (const n of notes) {
    if (!inRollWindow(n)) continue;
    const e = document.createElement('div');
    e.className = 'n' + (selectedIds.has(n.id) ? ' sel' : '') + (n.mute ? ' muted' : '');
    e.style.left = n.start * px + 'px';
    e.style.top = (PITCH_TOP - n.midi) * ROW + 'px';
    e.style.width = Math.max(8, n.duration * px) + 'px';
    e.setAttribute('role', 'button');
    e.tabIndex = 0;
    e.setAttribute('aria-label', `${n.label}, ${name(n.midi)}`);
    e.setAttribute('aria-pressed', String(selectedIds.has(n.id)));
    e.title = `${n.label}: ${n.phones.join(' ')} · ${name(n.midi)}`;
    e.textContent = n.label;
    e.classList.toggle('strong', !!n.stress);
    const curve = document.createElement('div');
    curve.className = 'curve';
    e.append(curve);
    e.dataset.note = n.id;
    area.append(e);
    e.addEventListener('pointerdown', noteDown);
    e.addEventListener('click', (ev) => {
      if (busy) return;
      if (toolMode === 'multi' || ev.ctrlKey || ev.metaKey) selectNote(n.id, true);
      else if (['pan', 'draw'].includes(toolMode)) selectNote(n.id);
    });
    e.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectNote(n.id);
      mobilePanel('right', 'note');
    });
    e.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        selectNote(n.id);
        mobilePanel('right', 'note');
      }
    });
  }
  drawPitchLayer(width);
  if (pendingNote) showPending();
  $('empty').hidden = !!notes.length || toolMode === 'draw';
  $('playhead').style.left = KEY + playAt * px + 'px';
  positionEmpty();
}
function drawGhosts() {
  const box = $('ghostNotes');
  box.replaceChildren();
  if (!ghosts) return;
  for (const t of tracks) {
    if (t.id === activeTrack || t.mute) continue;
    for (const n of t.notes) {
      if (!inRollWindow(n)) continue;
      const e = document.createElement('span');
      e.className = 'ghost-note';
      e.style.cssText = `left:${n.start * px}px;top:${(PITCH_TOP - n.midi) * ROW + 3}px;width:${Math.max(3, n.duration * px)}px;height:${ROW - 6}px;color:${t.color}`;
      box.append(e);
    }
  }
}
function selectNote(id, toggle = false) {
  if (toggle) {
    if (selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
    selected = selectedIds.has(id) ? id : [...selectedIds].at(-1) || null;
  } else {
    selected = id;
    selectedIds = new Set(id ? [id] : []);
  }
  document.querySelectorAll('.n:not(.preview)').forEach((q) => {
    const sel = selectedIds.has(q.dataset.note);
    q.classList.toggle('sel', sel);
    q.setAttribute('aria-pressed', String(sel));
  });
  inspect();
  buttons();
  if (!isMobile() && inspectView !== 'tune') setInspector('note');
}
function noteDown(ev) {
  if (
    busy ||
    ['pan', 'draw', 'multi'].includes(toolMode) ||
    ev.button !== 0 ||
    !ev.isPrimary ||
    ev.ctrlKey ||
    ev.metaKey
  )
    return;
  if (toolMode === 'pitch') {
    pitchRollDown(ev);
    return;
  }
  ev.stopPropagation();
  ev.preventDefault();
  const el = ev.currentTarget,
    n = notes.find((x) => x.id === el.dataset.note);
  if (!n) return;
  selectNote(n.id);
  const resize =
    toolMode === 'resize' ||
    (!isMobile() && ev.clientX - el.getBoundingClientRect().left > el.clientWidth - 9 && el.clientWidth > 18);
  let moved = false;
  const start = n.start,
    pitch = n.midi,
    len = n.duration,
    x = ev.clientX,
    y = ev.clientY,
    before = snapshot(),
    pointer = ev.pointerId;
  el.setPointerCapture(pointer);
  const move = (e) => {
    const dx = e.clientX - x,
      dy = e.clientY - y;
    if (Math.abs(dx) + Math.abs(dy) < 6 && !moved) return;
    moved = true;
    const grid = 60 / (Number($('bpm').value) || 120) / 4,
      snap = (v) => ($('snap').getAttribute('aria-pressed') === 'true' ? Math.round(v / grid) * grid : v);
    if (resize) n.duration = clamp(snap(len + dx / px), 0.06, 20);
    else {
      n.start = Math.max(0, snap(start + dx / px));
      n.midi = clamp(Math.round(pitch - dy / ROW), PITCH_LOW, PITCH_TOP);
    }
    el.style.left = n.start * px + 'px';
    el.style.top = (PITCH_TOP - n.midi) * ROW + 'px';
    el.style.width = Math.max(8, n.duration * px) + 'px';
    $('noteStart').value = n.start.toFixed(3);
    $('noteLength').min = n.sourcePreset ? 0.025 : 0.06;
    $('noteLength').value = n.duration.toFixed(3);
    $('notePitch').value = n.midi;
    $('noteName').textContent = name(n.midi);
  };
  const cleanup = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', cancel);
  };
  const cancel = () => {
    cleanup();
    restoreSelection(before);
    drawRoll();
    inspect();
  };
  const up = () => {
    cleanup();
    if (moved) {
      if (overlap(notes)) {
        restoreSelection(before);
        stage('Ноты пересекаются', 'Переместите ноту на свободное место.', 'error');
        drawRoll();
        inspect();
        return;
      }
      history.push(before);
      future = [];
      dirty();
    } else inspect();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', cancel);
}
function pitchPath(n, w = px, row = ROW) {
  const points = cleanCurve(n.pitchCurve, n.pitchLimit || 200);
  return points
    .map(
      (v, i) =>
        `${i ? 'L' : 'M'}${(n.start * w + (i / (CURVE_SIZE - 1)) * Math.max(1, n.duration * w)).toFixed(2)} ${((PITCH_TOP - n.midi + 0.5) * row - (((n.pitchOffset || 0) + v) / 100) * row).toFixed(2)}`
    )
    .join(' ');
}
function drawPitchLayer(width) {
  const el = $('pitchLayer');
  el.setAttribute('width', Math.max(1, width - KEY));
  el.setAttribute('height', HEIGHT);
  el.replaceChildren();
  for (const n of notes) {
    if (!inRollWindow(n) || (!n.pitchCurve && !n.pitchOffset && toolMode !== 'pitch')) continue;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.dataset.note = n.id;
    path.setAttribute('d', pitchPath(n));
    el.append(path);
  }
}
function updatePitchPath(n) {
  const path = [...$('pitchLayer').children].find((p) => p.dataset.note === n.id);
  if (path) path.setAttribute('d', pitchPath(n));
  else drawPitchLayer($('grid').clientWidth);
}
function auditionPitch(m, el) {
  if (busy) return;
  const ac = getCtx();
  ac.resume()
    .then(() => {
      const o = ac.createOscillator(),
        g = ac.createGain(),
        t = ac.currentTime;
      o.type = 'sine';
      o.frequency.value = freq(m);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(g);
      g.connect(ac.destination);
      o.start(t);
      o.stop(t + 0.34);
      el.classList.add('auditioning');
      setTimeout(() => el.classList.remove('auditioning'), 180);
    })
    .catch(() => {});
}
function refreshTrackButtons() {
  const max = tracks.length >= MAX_TRACKS,
    n = active()?.notes.length || 0;
  for (const id of ['trackAdd', 'trackDouble', 'trackHarmonyUp', 'trackHarmonyDown'])
    $(id).disabled = busy || max || (id !== 'trackAdd' && !n);
  $('tracksOpen').disabled = busy;
  $('mixerTracks').disabled = busy;
  $('tracksCount').textContent = tracks.length + ' / ' + MAX_TRACKS + ' дорожек · ' + trackSummary(tracks) + ' нот';
}
function switchTrack(id) {
  if (busy || id === activeTrack) return;
  syncTrack();
  const t = tracks.find((t) => t.id === id);
  if (!t) return;
  loadTrack(t);
  drawRoll();
  inspect();
  drawWave();
  buttons();
  persist();
  requestAnimationFrame(() => revealNote(true));
}
function updateTrackMix() {
  const was = playing;
  stop(false);
  if (was) play();
  persist();
  buttons();
  drawRoll();
}
function drawTrackRows() {
  syncTrack();
  const list = $('trackRows');
  list.replaceChildren();
  for (const t of tracks) {
    const row = document.createElement('div');
    row.className = 'track-row' + (t.id === activeTrack ? ' active' : '');
    row.dataset.track = t.id;
    const head = document.createElement('div');
    head.className = 'track-row-head';
    const sw = document.createElement('button');
    sw.className = 'track-switch';
    sw.type = 'button';
    sw.setAttribute('aria-label', 'Редактировать ' + t.name);
    const dot = document.createElement('i');
    dot.className = 'track-swatch';
    dot.style.background = t.color;
    const b = document.createElement('strong');
    b.textContent = t.name;
    const meta = document.createElement('small');
    meta.textContent = t.notes.length + ' нот';
    sw.append(dot, b, meta);
    sw.onclick = () => {
      switchTrack(t.id);
      $('tracksDialog').close();
      mobilePanel('center');
    };
    head.append(sw);
    for (const [prop, label, title] of [
      ['mute', 'M', 'Отключить звук'],
      ['solo', 'S', 'Соло']
    ]) {
      const bot = document.createElement('button');
      bot.className = 'ms-btn';
      bot.textContent = label;
      bot.setAttribute('aria-label', title + ' ' + t.name);
      bot.setAttribute('aria-pressed', String(!!t[prop]));
      bot.onclick = () => {
        t[prop] = !t[prop];
        bot.setAttribute('aria-pressed', String(t[prop]));
        updateTrackMix();
      };
      head.append(bot);
    }
    const del = document.createElement('button');
    del.className = 'track-remove';
    del.textContent = '×';
    del.setAttribute('aria-label', 'Удалить ' + t.name);
    del.disabled = tracks.length < 2;
    del.onclick = () => {
      if (tracks.length < 2 || busy) return;
      remember();
      const removeActive = t.id === activeTrack;
      tracks = tracks.filter((q) => q.id !== t.id);
      if (removeActive) loadTrack(tracks[0]);
      dirty();
      drawTrackRows();
    };
    head.append(del);
    row.append(head);
    const settings = document.createElement('div');
    settings.className = 'track-row-settings';
    const name = document.createElement('input');
    name.className = 'track-row-name';
    name.value = t.name;
    name.maxLength = 36;
    name.setAttribute('aria-label', 'Имя ' + t.name);
    name.onchange = () => {
      t.name = name.value.trim() || 'Вокал';
      b.textContent = t.name;
      sw.setAttribute('aria-label', 'Редактировать ' + t.name);
      persist();
      buttons();
    };
    settings.append(name);
    for (const [prop, label, min, max, step] of [
      ['volume', 'Громкость', 0, 1.5, 0.01],
      ['pan', 'Панорама', -1, 1, 0.05]
    ]) {
      const l = document.createElement('label'),
        txt = document.createElement('span'),
        out = document.createElement('output'),
        input = document.createElement('input');
      txt.textContent = label;
      input.type = 'range';
      input.min = min;
      input.max = max;
      input.step = step;
      input.value = t[prop];
      input.setAttribute('aria-label', label + ' ' + t.name);
      const fmt = (v) => Math.round(Number(v) * 100) + (prop === 'volume' ? '%' : '');
      out.value = fmt(input.value);
      input.oninput = () => (out.value = fmt(input.value));
      input.onchange = () => {
        t[prop] = Number(input.value);
        updateTrackMix();
      };
      l.append(txt, out, input);
      settings.append(l);
    }
    row.append(settings);
    list.append(row);
  }
  refreshTrackButtons();
}
function openTracks() {
  if (busy) return;
  drawTrackRows();
  $('tracksDialog').showModal();
}
$('tracksOpen').onclick = openTracks;
$('mixerTracks').onclick = openTracks;
$('tracksClose').onclick = () => $('tracksDialog').close();
$('ghostToggle').onchange = () => {
  ghosts = $('ghostToggle').checked;
  drawRoll();
  persist();
};
function appendTrack(kind) {
  if (busy || tracks.length >= MAX_TRACKS) return;
  syncTrack();
  const src = active();
  if (kind !== 'blank' && !src.notes.length) return;
  remember();
  const n = tracks.length,
    id = 't' + crypto.randomUUID();
  let nn = [],
    name = 'Вокал ' + (n + 1),
    pa = { ...defaults };
  if (kind === 'double') {
    nn = doubleNotes(src.notes);
    name = src.name + ' · дубль';
    pa = copy(src.params);
  } else if (kind === 'high' || kind === 'low') {
    nn = harmonyNotes(src.notes, {
      key: $('key').value === 'auto' ? analysis?.key || 'C major' : $('key').value,
      analysis,
      direction: kind === 'high' ? 1 : -1
    });
    name = kind === 'high' ? 'Гармония ↑' : 'Гармония ↓';
    pa = copy(src.params);
  }
  const t = createTrack(id, name, nn, pa, n);
  if (kind === 'low') t.pan = -0.42;
  if (kind === 'double') {
    t.volume = 0.48;
    t.pan = -0.38;
  }
  tracks.push(t);
  loadTrack(t);
  dirty();
  drawTrackRows();
  stage(
    'Дорожка добавлена',
    kind === 'blank' ? 'Введите текст и создайте ноты.' : 'Партия будет синтезирована отдельно.',
    'ok'
  );
  $('tracksDialog').close();
  mobilePanel(kind === 'blank' ? 'left' : 'center');
  if (kind !== 'blank') requestAnimationFrame(() => revealNote(true));
}
$('trackAdd').onclick = () => appendTrack('blank');
$('trackDouble').onclick = () => appendTrack('double');
$('trackHarmonyUp').onclick = () => appendTrack('high');
$('trackHarmonyDown').onclick = () => appendTrack('low');
function openMenu() {
  updateMenu();
  const d = $('editMenu');
  if (!d.open) d.showModal();
}
function updateMenu() {
  if (!$('editMenu')) return;
  const count = selectedIds.size;
  $('selectionSummary').textContent = count ? `Выбрано нот: ${count}` : 'Выберите ноты на дорожке';
  for (const id of [
    'clearSelection',
    'copyNotes',
    'quantizeNotes',
    'smartQuantize',
    'batchDelete',
    'batchUp',
    'batchDown',
    'muteNotes',
    'retakeNotes'
  ])
    $(id).disabled = busy || !count;
  $('selectAll').disabled = busy || !notes.length;
  $('pasteNotes').disabled = busy || !clip.length;
  $('toolMore').disabled = busy;
}
$('toolMore').onclick = openMenu;
$('closeEditMenu').onclick = () => $('editMenu').close();
$('editMenu').onclick = (e) => {
  if (e.target === $('editMenu')) $('editMenu').close();
};
for (const b of document.querySelectorAll('[data-edit-mode]'))
  b.onclick = () => {
    setTool(b.dataset.editMode);
    $('editMenu').close();
    drawRoll();
    stage(
      'Инструмент: ' + b.textContent,
      b.dataset.editMode === 'multi'
        ? 'Коснитесь нот, затем откройте меню.'
        : b.dataset.editMode === 'draw'
          ? 'Коснитесь пустой позиции и нажмите на контур ноты.'
          : b.dataset.editMode === 'pitch'
            ? 'Проведите по ноте для настройки высоты.'
            : ''
    );
  };
function selectAll() {
  selectedIds = new Set(notes.map((n) => n.id));
  selected = notes.at(-1)?.id || null;
  drawRoll();
  inspect();
}
function groupEdit(next) {
  if (!next || busy) return false;
  if (overlap(next)) {
    stage('Ноты пересекаются', 'Выберите свободную позицию или отмените привязку.', 'error');
    return false;
  }
  remember();
  notes = next;
  dirty();
  return true;
}
function groupTranspose(delta) {
  groupEdit(transposeGroup(notes, selectedIds, delta, PITCH_LOW, PITCH_TOP));
}
function deleteChosen() {
  if (!selectedIds.size || busy) return;
  remember();
  notes = notes.filter((n) => !selectedIds.has(n.id));
  selectedIds.clear();
  selected = null;
  dirty();
}
$('selectAll').onclick = selectAll;
$('clearSelection').onclick = () => selectNote(null);
$('copyNotes').onclick = () => {
  clip = clipboardNotes(notes, selectedIds);
  updateMenu();
  stage('Ноты скопированы', `${clip.length} нот`);
};
$('pasteNotes').onclick = () => {
  const add = pasteNotes(clip, playAt, () => 'n' + crypto.randomUUID());
  if (!add.length) return;
  if (groupEdit([...notes, ...add])) {
    selected = add[0].id;
    selectedIds = new Set(add.map((n) => n.id));
    drawRoll();
    inspect();
    $('editMenu').close();
    revealNote(true);
  }
};
$('smartQuantize').onclick = () => {
  if (groupEdit(smartQuantize(notes, selectedIds, 60 / (Number($('bpm').value) || 120) / 4, 0.6)))
    $('editMenu').close();
};
$('quantizeNotes').onclick = () => {
  if (groupEdit(quantizeGroup(notes, selectedIds, 60 / (Number($('bpm').value) || 120) / 4))) $('editMenu').close();
};
$('batchDelete').onclick = () => {
  deleteChosen();
  $('editMenu').close();
};
$('batchUp').onclick = () => groupTranspose(1);
$('batchDown').onclick = () => groupTranspose(-1);
$('muteNotes').onclick = () => {
  const mute = notes.some((n) => selectedIds.has(n.id) && !n.mute);
  groupEdit(notes.map((n) => (selectedIds.has(n.id) ? { ...n, mute } : n)));
  $('editMenu').close();
};
$('retakeNotes').onclick = () => {
  groupEdit(notes.map((n) => (selectedIds.has(n.id) ? { ...n, take: ((Number(n.take) || 0) + 1) % 4 } : n)));
  $('editMenu').close();
};
function pitchStroke(ev, n, element, point) {
  if (busy || !n || ev.button !== 0 || !ev.isPrimary) return;
  ev.preventDefault();
  ev.stopPropagation();
  const before = snapshot(),
    pointer = ev.pointerId;
  let last = point(ev),
    min = last.t,
    max = last.t;
  n.pitchCurve = drawCurve(n.pitchCurve, last, last, n.pitchLimit || 200);
  updatePitchPath(n);
  drawPitchEditor();
  element.setPointerCapture(pointer);
  const change = (e) => {
    const now = point(e);
    min = Math.min(min, now.t);
    max = Math.max(max, now.t);
    n.pitchCurve = drawCurve(n.pitchCurve, last, now, n.pitchLimit || 200);
    last = now;
    updatePitchPath(n);
    drawPitchEditor();
  };
  const cleanup = () => {
    element.removeEventListener('pointermove', change);
    element.removeEventListener('pointerup', done);
    element.removeEventListener('pointercancel', cancel);
  };
  const done = (e) => {
    change(e);
    const a = n.pitchCurve,
      lo = Math.round(min * (CURVE_SIZE - 1)),
      hi = Math.round(max * (CURVE_SIZE - 1));
    if (lo <= 3) for (let i = 0; i < lo; i++) a[i] = a[lo];
    else for (let k = 1; k <= 2; k++) a[lo - k] = Math.round(a[lo] * (1 - k / 3) + (a[lo - k] * k) / 3);
    if (hi >= CURVE_SIZE - 4) for (let i = hi + 1; i < CURVE_SIZE; i++) a[i] = a[hi];
    else for (let k = 1; k <= 2; k++) a[hi + k] = Math.round(a[hi] * (1 - k / 3) + (a[hi + k] * k) / 3);
    cleanup();
    history.push(before);
    if (history.length > 60) history.shift();
    future = [];
    dirty();
  };
  const cancel = () => {
    cleanup();
    restoreSelection(before);
    drawRoll();
    inspect();
  };
  element.addEventListener('pointermove', change);
  element.addEventListener('pointerup', done);
  element.addEventListener('pointercancel', cancel);
}
function pitchRollDown(e) {
  const el = e.currentTarget,
    n = notes.find((x) => x.id === el.dataset.note);
  if (!n) return;
  selectNote(n.id);
  const r = el.getBoundingClientRect();
  pitchStroke(e, n, el, (p) => ({
    t: clamp((p.clientX - r.left) / r.width, 0, 1),
    cents: clamp(((r.top + r.height / 2 - p.clientY) / ROW) * 100, -(n.pitchLimit || 200), n.pitchLimit || 200)
  }));
}
function drawPitchEditor() {
  const n = current(),
    limit = n?.pitchLimit || 200,
    curve = cleanCurve(n?.pitchCurve, limit);
  $('pitchMaxLabel').textContent = '+' + limit;
  $('pitchMinLabel').textContent = '−' + limit;
  $('pitchDraw').setAttribute(
    'd',
    curve.map((v, i) => `${i ? 'L' : 'M'}${(i / (CURVE_SIZE - 1)) * 320} ${56 - (v / limit) * 46}`).join(' ')
  );
  $('pitchEditor').setAttribute('aria-disabled', String(!n || busy));
  $('tuneNote').textContent = n ? `${n.label} · ${name(n.midi)}` : 'Выберите ноту';
  for (const id of ['resetPitch', 'pitchMode', 'manualPhones', 'autoPhones']) $(id).disabled = !n || busy;
}
$('pitchEditor').onpointerdown = (e) => {
  const el = e.currentTarget,
    n = current(),
    r = el.getBoundingClientRect();
  pitchStroke(e, n, el, (p) => ({
    t: clamp((p.clientX - r.left) / r.width, 0, 1),
    cents: clamp(
      (((0.5 - (p.clientY - r.top) / r.height) * 112) / 46) * (n?.pitchLimit || 200),
      -(n?.pitchLimit || 200),
      n?.pitchLimit || 200
    )
  }));
};
$('resetPitch').onclick = () =>
  modify((n) => {
    delete n.pitchCurve;
    delete n.pitchOffset;
  });
$('pitchMode').onclick = () => {
  setTool('pitch');
  mobilePanel('center');
  drawRoll();
  revealNote(true);
};
function renderPhoneTiming() {
  const n = current(),
    bar = $('phoneTimingBar'),
    inputs = $('phoneTimingInputs');
  bar.replaceChildren();
  inputs.replaceChildren();
  if (!n) {
    $('phoneTimingMode').textContent = 'Авто';
    return;
  }
  const total = Math.max(n.phones.length, Math.round(n.duration / FRAME)),
    manual = manualFrames(n.phoneWeights, total, n.phones.length),
    actual = timings[n.id],
    fallback = phoneFrames(n.phones, total, dict?.types || {}),
    d = manual || actual || fallback,
    sum = d.reduce((a, b) => a + b, 0);
  $('phoneTimingMode').textContent = manual ? 'Ручной' : actual ? 'Из синтеза' : 'Авто';
  $('phoneTimingHint').textContent = manual
    ? 'Соотношение длительностей применяется при синтезе.'
    : actual
      ? 'Фактические длительности, рассчитанные моделью.'
      : 'Предварительная схема. Точные значения вычислит модель.';
  n.phones.forEach((ph, i) => {
    const label = ph.split('/').at(-1),
      piece = document.createElement('span');
    piece.className = 'phone-segment';
    piece.style.flexGrow = d[i];
    piece.style.flexBasis = '0';
    piece.textContent = label;
    piece.title = ph + ' · ' + Math.round(d[i] * FRAME * 1000) + ' мс';
    bar.append(piece);
    if (manual) {
      const l = document.createElement('label'),
        name = document.createElement('span'),
        r = document.createElement('input'),
        o = document.createElement('output');
      name.textContent = label;
      r.type = 'range';
      r.min = '1';
      r.max = '100';
      r.step = '1';
      r.value = clamp(Math.round(n.phoneWeights[i]), 1, 100);
      r.setAttribute('aria-label', 'Длительность ' + ph);
      r.disabled = busy;
      o.textContent = Math.round((d[i] / sum) * 100) + '%';
      r.oninput = () => {
        const w = n.phoneWeights.slice();
        w[i] = Number(r.value);
        const preview = manualFrames(w, total, w.length),
          sum = preview.reduce((a, b) => a + b, 0);
        [...bar.children].forEach((el, j) => (el.style.flexGrow = preview[j]));
        [...inputs.querySelectorAll('output')].forEach(
          (el, j) => (el.textContent = Math.round((preview[j] / sum) * 100) + '%')
        );
      };
      r.onchange = () =>
        modify((note) => {
          note.phoneWeights[i] = Number(r.value);
        });
      l.append(name, r, o);
      inputs.append(l);
    }
  });
}
$('manualPhones').onclick = () => {
  const n = current();
  if (!n) return;
  const raw =
      timings[n.id] ||
      phoneFrames(n.phones, Math.max(n.phones.length, Math.round(n.duration / FRAME)), dict?.types || {}),
    max = Math.max(...raw);
  modify((q) => (q.phoneWeights = raw.map((x) => Math.max(1, Math.round((x / max) * 70)))));
};
$('autoPhones').onclick = () => modify((n) => delete n.phoneWeights);
function overlap(arr) {
  const n = arr.slice().sort((a, b) => a.start - b.start);
  return n.some((q, i) => i > 0 && q.start < n[i - 1].start + n[i - 1].duration - 0.009);
}
function setPlay(t) {
  playAt = clamp(t, 0, duration());
  const label = timeLabel(playAt);
  if ($('position').textContent !== label) $('position').textContent = label;
  $('playhead').style.left = KEY + playAt * px + 'px';
  if (playing && $('roll').clientWidth) {
    const r = $('roll'),
      x = KEY + playAt * px;
    if (x > r.scrollLeft + r.clientWidth - 40) r.scrollLeft = Math.max(0, x - KEY - r.clientWidth * 0.3);
  }
  drawWave();
}
$('notes').addEventListener('dblclick', (e) => {
  if (e.target !== $('notes') || busy || toolMode === 'draw' || toolMode === 'pitch' || toolMode === 'multi')
    return;
  const r = $('notes').getBoundingClientRect(),
    t = Math.max(0, (e.clientX - r.left) / px),
    m = clamp(PITCH_TOP - Math.floor((e.clientY - r.top) / ROW), PITCH_LOW, PITCH_TOP);
  insert(t, m);
});
$('ruler').onclick = (e) => {
  const r = $('ruler').getBoundingClientRect();
  const was = playing;
  stop();
  setPlay((e.clientX - r.left) / px);
  if (was) play();
};
function zoomTo(value, anchor = null) {
  const r = $('roll'),
    old = px,
    at = anchor ?? Math.max(KEY, (r.clientWidth + KEY) / 2),
    time = (r.scrollLeft + at - KEY) / old;
  px = clamp(value, 34, 400);
  drawRoll();
  r.scrollLeft = Math.max(0, time * px - at + KEY);
  drawWave();
}
$('zoomIn').onclick = () => zoomTo(px * 1.25);
$('zoomOut').onclick = () => zoomTo(px / 1.25);
$('fitView').onclick = () => revealNote(true);
let pinch = null,
  panTouch = null;
const rollEl = $('roll');
function zoomAxes(newPx, newRow, x, y, time, pitch) {
  px = clamp(newPx, 34, 400);
  ROW = clamp(newRow, 16, 48);
  HEIGHT = (PITCH_TOP - PITCH_LOW + 1) * ROW;
  document.documentElement.style.setProperty('--row', ROW + 'px');
  drawRoll();
  rollEl.scrollLeft = Math.max(0, time * px - x + KEY);
  rollEl.scrollTop = Math.max(0, pitch * ROW - y + RULER);
  drawWave();
}
rollEl.addEventListener(
  'touchstart',
  (e) => {
    if (toolMode !== 'pan') return;
    const rect = rollEl.getBoundingClientRect();
    if (e.touches.length === 1) {
      const a = e.touches[0];
      panTouch = { x: a.clientX, y: a.clientY, left: rollEl.scrollLeft, top: rollEl.scrollTop, moved: false };
    } else if (e.touches.length === 2) {
      e.preventDefault();
      const a = e.touches[0],
        b = e.touches[1],
        x = (a.clientX + b.clientX) / 2 - rect.left,
        y = (a.clientY + b.clientY) / 2 - rect.top,
        dx = Math.abs(a.clientX - b.clientX),
        dy = Math.abs(a.clientY - b.clientY);
      pinch = {
        dx,
        dy,
        d: Math.max(1, Math.hypot(dx, dy)),
        px,
        row: ROW,
        axis: axisIntent(dx, dy),
        time: (rollEl.scrollLeft + x - KEY) / px,
        pitch: (rollEl.scrollTop + y - RULER) / ROW
      };
      panTouch = null;
    }
  },
  { passive: false }
);
rollEl.addEventListener(
  'touchmove',
  (e) => {
    if (toolMode !== 'pan') return;
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const a = e.touches[0],
        b = e.touches[1],
        rect = rollEl.getBoundingClientRect(),
        dx = Math.abs(a.clientX - b.clientX),
        dy = Math.abs(a.clientY - b.clientY),
        x = (a.clientX + b.clientX) / 2 - rect.left,
        y = (a.clientY + b.clientY) / 2 - rect.top,
        ratio = Math.hypot(dx, dy) / pinch.d;
      zoomAxes(
        pinch.px * (pinch.axis === 'both' ? ratio : pinch.axis === 'x' ? dx / Math.max(1, pinch.dx) : 1),
        pinch.row * (pinch.axis === 'both' ? ratio : pinch.axis === 'y' ? dy / Math.max(1, pinch.dy) : 1),
        x,
        y,
        pinch.time,
        pinch.pitch
      );
    } else if (panTouch && e.touches.length === 1) {
      const a = e.touches[0],
        dx = a.clientX - panTouch.x,
        dy = a.clientY - panTouch.y;
      if (panTouch.moved || Math.abs(dx) + Math.abs(dy) > 7) {
        e.preventDefault();
        panTouch.moved = true;
        rollEl.scrollLeft = panTouch.left - dx;
        rollEl.scrollTop = panTouch.top - dy;
      }
    }
  },
  { passive: false }
);
for (const evt of ['touchend', 'touchcancel'])
  rollEl.addEventListener(
    evt,
    (e) => {
      if (toolMode !== 'pan') return;
      if (pinch || panTouch?.moved) {
        if (e.cancelable) e.preventDefault();
      }
      if (e.touches.length < 2) pinch = null;
      if (!e.touches.length) panTouch = null;
    },
    { passive: false }
  );
let scrollQueued = false;
rollEl.addEventListener(
  'scroll',
  () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      renderRollWindow();
      positionEmpty();
      drawWave();
    });
  },
  { passive: true }
);
$('snap').onclick = () => {
  $('snap').setAttribute('aria-pressed', String($('snap').getAttribute('aria-pressed') !== 'true'));
};
function showPending() {
  document.querySelector('.n.preview')?.remove();
  if (!pendingNote) return;
  const d = Math.max(0.15, (0.25 * 60) / (Number($('bpm').value) || 120)),
    e = document.createElement('button');
  e.type = 'button';
  e.className = 'n preview';
  e.textContent = '+';
  e.style.left = pendingNote.start * px + 'px';
  e.style.top = (PITCH_TOP - pendingNote.midi) * ROW + 'px';
  e.style.width = Math.max(28, d * px) + 'px';
  e.setAttribute('aria-label', 'Создать ноту ' + name(pendingNote.midi));
  e.onclick = (ev) => {
    ev.stopPropagation();
    const n = pendingNote;
    pendingNote = null;
    insert(n.start, n.midi);
  };
  $('notes').append(e);
}
$('notes').addEventListener('click', (e) => {
  if (e.target !== $('notes') || busy) return;
  if (toolMode === 'draw') {
    const r = $('notes').getBoundingClientRect(),
      step = 60 / (Number($('bpm').value) || 120) / 4;
    let start = Math.max(0, (e.clientX - r.left) / px);
    if ($('snap').getAttribute('aria-pressed') === 'true') start = Math.floor(start / step) * step;
    pendingNote = { start, midi: clamp(PITCH_TOP - Math.floor((e.clientY - r.top) / ROW), PITCH_LOW, PITCH_TOP) };
    showPending();
  } else if (toolMode === 'multi') selectNote(null);
});
function insert(start, midi) {
  const d = (0.25 * 60) / (Number($('bpm').value) || 120);
  const n = {
    id: 'n' + crypto.randomUUID(),
    label: 'а',
    phones: ['ru/a'],
    start,
    duration: Math.max(0.15, d),
    midi,
    gain: 1,
    lang: 'ru',
    stress: true,
    word: 0,
    line: 0,
    pause: 0,
    expression: {}
  };
  if (overlap([...notes, n])) {
    stage('Занятая позиция', 'Добавьте ноту в свободное место.', 'error');
    return;
  }
  remember();
  notes.push(n);
  selected = n.id;
  selectedIds = new Set([n.id]);
  dirty();
  requestAnimationFrame(() => revealNote(true));
}
$('addNote').onclick = () => insert(Math.max(0, ...notes.map((n) => n.start + n.duration)), current()?.midi || 60);
$('deleteNote').onclick = deleteChosen;
function inspect() {
  drawPitchEditor();
  renderPhoneTiming();
  inspectExpression();
  drawAutomation();
  showExpressionMap();
  const n = current();
  $('selection').textContent = n ? name(n.midi) : 'Ничего не выбрано';
  for (const id of [
    'noteLabel',
    'notePitch',
    'noteStart',
    'noteLength',
    'notePhones',
    'applyNote',
    'pronounce',
    'pitchOffset',
    'noteGain',
    'higher',
    'lower',
    'softer',
    'harder',
    'split',
    'duplicate'
  ])
    $(id).disabled = !n || busy;
  if (!n) {
    $('noteName').textContent = '—';
    for (const id of ['noteLabel', 'notePitch', 'noteStart', 'noteLength', 'notePhones']) $(id).value = '';
    return;
  }
  $('noteLabel').value = n.label;
  $('notePitch').value = n.midi;
  $('noteName').textContent = name(n.midi);
  $('noteStart').value = n.start.toFixed(3);
  $('noteLength').min = n.sourcePreset ? 0.025 : 0.06;
  $('noteLength').value = n.duration.toFixed(3);
  $('notePhones').value = n.phones.join(' ');
  $('noteGain').value = n.gain ?? 1;
  $('pitchOffset').value = n.pitchOffset || 0;
}
const noteExp = [
  ['vibrato', 'Глубина вибрато', 0, 1, 0.05, 0.24],
  ['vibratoRate', 'Частота вибрато, Гц', 3, 9, 0.1, 5.25],
  ['vibratoDelay', 'Начало вибрато, с', 0, 1, 0.02, 0.19],
  ['gender', 'Тембр (ниже / выше)', -0.55, 0.55, 0.05, 0],
  ['scoop', 'Подъезд к ноте, пт', -1.5, 1.5, 0.1, 0],
  ['attack', 'Нарастание, с', 0, 0.25, 0.01, 0],
  ['release', 'Затухание, с', 0, 0.25, 0.01, 0],
  ['tension', 'Напор', -0.6, 0.6, 0.05, 0.15],
  ['breath', 'Придыхание', -0.5, 0.5, 0.05, -0.08]
];
for (const [id, title, min, max, step, def] of noteExp) {
  const l = document.createElement('label');
  l.className = 'note-exp';
  const t = document.createElement('span'),
    out = document.createElement('output'),
    r = document.createElement('input');
  t.textContent = title;
  out.id = 'nexpVal-' + id;
  r.id = 'nexp-' + id;
  r.type = 'range';
  r.min = min;
  r.max = max;
  r.step = step;
  r.value = def;
  r.setAttribute('aria-label', title);
  r.oninput = () => (out.value = Number(r.value).toFixed(2));
  r.onchange = () => modify((n) => (n.expression = { ...n.expression, [id]: Number(r.value) }));
  l.append(t, out, r);
  $('noteExpression').append(l);
}
function inspectExpression() {
  const n = current(),
    take = Number(n?.take) || 0;
  $('takeInfo').textContent = n ? ['Исходный', 'Мягкий', 'Напористый', 'Живой'][take] : 'Нет ноты';
  for (const b of document.querySelectorAll('[data-take]')) {
    b.disabled = busy || !n;
    b.setAttribute('aria-pressed', String(Number(b.dataset.take) === take));
  }
  for (const [id, , min, max, , def] of noteExp) {
    const r = $('nexp-' + id),
      v = n?.expression?.[id] ?? params[id] ?? def;
    r.disabled = !n || busy;
    r.value = clamp(Number(v), min, max);
    $('nexpVal-' + id).value = Number(r.value).toFixed(2);
  }
  $('resetExpression').disabled = !n || busy;
}
for (const b of document.querySelectorAll('[data-take]'))
  b.onclick = () => {
    const take = Number(b.dataset.take);
    if (selectedIds.size > 1) groupEdit(notes.map((n) => (selectedIds.has(n.id) ? { ...n, take } : n)));
    else modify((n) => (n.take = take));
  };
$('resetExpression').onclick = () =>
  modify((n) => {
    n.expression = {};
    delete n.take;
    delete n.expressionMap;
  });
function showExpressionMap() {
  const n = current(),
    xy = n?.expressionMap || [0.5, 0.5];
  $('expressionX').value = xy[0];
  $('expressionY').value = xy[1];
  $('mapDot').style.left = xy[0] * 100 + '%';
  $('mapDot').style.top = `calc((100% - 45px) * ${1 - xy[1]})`;
  $('expressionMap').setAttribute('aria-disabled', String(!n || busy));
  $('expressionX').disabled = $('expressionY').disabled = !n || busy;
}
function mapCommit(x, y) {
  modify((n) => {
    n.expression = expressionPad(x, y, n.expression);
    n.expressionMap = [x, y];
  });
}
$('expressionMap').onpointerdown = (e) => {
  if (e.target.matches('input') || !current() || busy) return;
  const r = e.currentTarget.getBoundingClientRect();
  mapCommit(
    clamp((e.clientX - r.left) / r.width, 0, 1),
    clamp(1 - (e.clientY - r.top) / Math.max(1, r.height - 45), 0, 1)
  );
};
for (const id of ['expressionX', 'expressionY'])
  $(id).onchange = () => mapCommit(Number($('expressionX').value), Number($('expressionY').value));
function drawAutomation() {
  const n = current(),
    key = $('automationKind').value,
    def = key === 'gain' ? 1 : 0.5,
    values = Array.from({ length: 33 }, (_, i) => automate(n || {}, key, i / 32, def));
  $('automationDraw').setAttribute('d', values.map((v, i) => `${i ? 'L' : 'M'}${i * 10} ${86 - v * 76}`).join(' '));
  $('automationEditor').setAttribute('aria-disabled', String(!n || busy));
  $('resetAutomation').disabled = !n || busy;
  $('automationKind').disabled = !n || busy;
}
$('automationKind').onchange = drawAutomation;
$('resetAutomation').onclick = () =>
  modify((n) => {
    if (n.automation) delete n.automation[$('automationKind').value];
  });
$('automationEditor').onpointerdown = (e) => {
  const el = e.currentTarget,
    n = current();
  if (!n || busy || e.button !== 0 || !e.isPrimary) return;
  e.preventDefault();
  const r = el.getBoundingClientRect(),
    key = $('automationKind').value,
    def = key === 'gain' ? 1 : 0.5,
    before = snapshot(),
    pointer = e.pointerId,
    point = (q) => ({
      t: clamp((q.clientX - r.left) / r.width, 0, 1),
      v: clamp((86 - ((q.clientY - r.top) / r.height) * 96) / 76, 0, 1)
    });
  let last = point(e),
    lo = last.t,
    hi = last.t;
  n.automation = { ...n.automation, [key]: paintAutomation(n.automation?.[key], last, last, def) };
  drawAutomation();
  el.setPointerCapture(pointer);
  const change = (q) => {
      const to = point(q);
      lo = Math.min(lo, to.t);
      hi = Math.max(hi, to.t);
      n.automation[key] = paintAutomation(n.automation[key], last, to, def);
      last = to;
      drawAutomation();
    },
    clean = () => {
      el.removeEventListener('pointermove', change);
      el.removeEventListener('pointerup', done);
      el.removeEventListener('pointercancel', cancel);
    },
    done = (q) => {
      change(q);
      const c = n.automation[key],
        i = Math.round(lo * 32),
        j = Math.round(hi * 32);
      if (i <= 2) for (let k = 0; k < i; k++) c[k] = c[i];
      if (j >= 30) for (let k = j + 1; k < 33; k++) c[k] = c[j];
      clean();
      history.push(before);
      if (history.length > 60) history.shift();
      future = [];
      dirty();
    },
    cancel = () => {
      clean();
      restoreSelection(before);
      drawRoll();
      inspect();
    };
  el.addEventListener('pointermove', change);
  el.addEventListener('pointerup', done);
  el.addEventListener('pointercancel', cancel);
};
function modify(fn) {
  let n = current();
  if (!n || busy) return;
  const b = snapshot();
  fn(n);
  if (overlap(notes)) {
    restoreSelection(b);
    stage('Ноты пересекаются', 'Измените длительность или начало.', 'error');
    inspect();
    return;
  }
  history.push(b);
  future = [];
  dirty();
}
$('applyNote').onclick = async () => {
  try {
    const d = await getDict(),
      phones = $('notePhones').value.trim().split(/\s+/).filter(Boolean);
    if (!phones.length || phones.some((p) => !(p in d.tokens)))
      throw Error('Фонемы не найдены в банке. Используйте обозначения ru/..., en/..., ja/...');
    const label = $('noteLabel').value.trim();
    const start = Number($('noteStart').value),
      length = Number($('noteLength').value),
      m = Number($('notePitch').value);
    if (
      !label ||
      !Number.isFinite(start) ||
      start < 0 ||
      !Number.isFinite(length) ||
      length < (current()?.sourcePreset ? 0.025 : 0.06) ||
      !Number.isFinite(m)
    )
      throw Error('Проверьте параметры ноты');
    modify((n) => {
      if (n.phones.join(' ') !== phones.join(' ')) delete n.phoneWeights;
      Object.assign(n, {
        label,
        phones,
        start,
        duration: length,
        midi: clamp(Math.round(m), PITCH_LOW, PITCH_TOP),
        pitchOffset: clamp(Number($('pitchOffset').value) || 0, -100, 100),
        gain: clamp(Number($('noteGain').value), 0, 1.5)
      });
    });
  } catch (e) {
    stage('Не удалось изменить ноту', e.message, 'error');
  }
};
$('pronounce').onclick = async () => {
  try {
    const n = current(),
      label = $('noteLabel').value,
      d = await getDict(label, n?.lang || 'auto');
    const p = textUnits(label, n.lang || 'auto', d).flatMap((x) => x.phones);
    if (p.some((x) => !(x in d.tokens))) throw Error('Нет фонемы в банке');
    modify((q) => {
      q.label = label;
      q.phones = p;
      delete q.phoneWeights;
    });
  } catch (e) {
    stage('Ошибка произношения', e.message, 'error');
  }
};
for (const [id, fn] of [
  ['higher', (n) => (n.midi = clamp(n.midi + 1, PITCH_LOW, PITCH_TOP))],
  ['lower', (n) => (n.midi = clamp(n.midi - 1, PITCH_LOW, PITCH_TOP))],
  [
    'softer',
    (n) => {
      n.expression = { ...n.expression, tension: -0.35, breath: 0.25 };
    }
  ],
  [
    'harder',
    (n) => {
      n.expression = { ...n.expression, tension: 0.4, breath: -0.12 };
    }
  ]
])
  $(id).onclick = () =>
    ['higher', 'lower'].includes(id) && selectedIds.size > 1
      ? groupTranspose(id === 'higher' ? 1 : -1)
      : modify(fn);
$('split').onclick = () =>
  modify((n) => {
    if (n.duration < 0.18) return;
    const next = copy(n);
    next.id = 'n' + crypto.randomUUID();
    next.start = n.start + n.duration / 2;
    next.duration = n.duration / 2;
    const d = notes[notes.indexOf(n)];
    d.duration /= 2;
    const v =
      n.phones.filter((x) => /\/(a|A|e|E|i|o|u|y|Y|aa|ah|iy|uw|eh|ae|ow)$/.test(x)).at(-1) || n.phones.at(-1);
    next.phones = [v];
    delete next.phoneWeights;
    delete n.phoneWeights;
    delete next.pitchCurve;
    delete n.pitchCurve;
    next.label = '~';
    notes.push(next);
  });
$('duplicate').onclick = () =>
  modify((n) => {
    const q = copy(n);
    q.id = 'n' + crypto.randomUUID();
    q.start = Math.max(...notes.map((n) => n.start + n.duration));
    notes.push(q);
    selected = q.id;
    selectedIds = new Set([q.id]);
  });
async function getDict(text = '', language = 'auto') {
  if (language === 'ru' || (language === 'auto' && /[а-яё]/i.test(text))) await loadAccents();
  const get = async (p) => {
    const r = await fetch(p);
    if (!r.ok) throw Error('Не удалось загрузить словарь ' + p);
    return r.json();
  };
  if (!dict) {
    baseDictPromise ??= Promise.all([get('ja.json'), get('symbols.json'), get('models/phonemes.json')])
      .then(([ja, types, tokens]) => (dict = { ja, types, tokens, cmu: null, custom: customDict }))
      .catch((e) => {
        baseDictPromise = null;
        throw e;
      });
    await baseDictPromise;
  }
  const needEnglish =
    language === 'en' || (language === 'auto' && /[a-zA-Z]/.test(String(text).replace(/\[[^\]]+\]/g, '')));
  if (needEnglish && !dict.cmu) {
    englishPromise ??= get('cmu.json')
      .then((cmu) => {
        dict.cmu = cmu;
        return cmu;
      })
      .catch((e) => {
        englishPromise = null;
        throw e;
      });
    await englishPromise;
  }
  return dict;
}

function drawDictionary() {
  $('dictList').replaceChildren();
  for (const key of Object.keys(customDict).sort()) {
    const row = document.createElement('div');
    row.className = 'dict-entry';
    const t = document.createElement('span');
    t.textContent = key + ' · ' + customDict[key].join(' ');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '×';
    b.setAttribute('aria-label', 'Удалить ' + key);
    b.onclick = () => {
      delete customDict[key];
      if (dict) dict.custom = customDict;
      drawDictionary();
      persist();
    };
    row.append(t, b);
    $('dictList').append(row);
  }
}
$('dictSave').onclick = async () => {
  try {
    const key = $('dictWord').value.trim().toLowerCase(),
      p = $('dictPhones').value.trim().split(/\s+/).filter(Boolean),
      d = await getDict();
    if (
      !/^[a-zа-яё\u3040-\u30ff]+$/i.test(key) ||
      key.length > 80 ||
      !p.length ||
      p.length > 30 ||
      p.some((x) => !Object.hasOwn(d.tokens, x))
    )
      throw Error('Введите одно слово и фонемы, которые есть в банке.');
    if (Object.keys(customDict).length >= 256 && !Object.hasOwn(customDict, key))
      throw Error('Словарь заполнен (256 слов)');
    customDict[key] = p;
    d.custom = customDict;
    drawDictionary();
    $('dictWord').value = '';
    $('dictPhones').value = '';
    persist();
    stage('Словарь обновлён', 'Новое произношение будет использоваться при генерации.', 'ok');
  } catch (e) {
    stage('Словарь', e.message, 'error');
  }
};
async function makeNotes(nextVariant = false) {
  try {
    if (busy) return;
    if (!$('lyrics').value.trim()) {
      $('lyrics').focus();
      $('variantInfo').textContent = 'Сначала введите слова.';
      return;
    }
    stage('Анализ текста', 'Определяю слоги, фонемы и гармонию…');
    const d = await getDict($('lyrics').value, $('language').value),
      u = textUnits($('lyrics').value, $('language').value, d);
    for (const q of u)
      for (const p of q.phones)
        if (!(p in d.tokens)) throw Error(`Банк не поддерживает фонему ${p} в «${q.label}»`);
    const mode = $('mode').value;
    if (mode === 'music' && !analysis) throw Error('Загрузите инструментал и дождитесь анализа.');
    let old = mode === 'continue' ? notes.slice().sort((a, b) => a.start - b.start) : [],
      anchor = old.at(-1)?.midi,
      start = old.length ? Math.max(...old.map((n) => n.start + n.duration)) : 0;
    const actual = {
      ...params,
      bpm: Number($('bpm').value),
      key: $('key').value === 'auto' ? analysis?.key : $('key').value,
      analysis: mode === 'words' ? null : analysis,
      variant: nextVariant ? variant + 1 : 0,
      anchor,
      start,
      maxDuration: inst && mode === 'music' ? inst.duration : undefined
    };
    if (u.length + old.length > 2000)
      throw Error('На дорожке помещается до 2 000 слогов. Разделите текст на части.');
    const p = plan(u, actual);
    remember();
    variant = actual.variant;
    notes = old.concat(p.notes.map((n, i) => ({ ...n, id: 'n' + crypto.randomUUID() })));
    selected = notes[0]?.id || null;
    selectedIds = new Set([selected].filter(Boolean));
    $('variantInfo').textContent = `Вариант ${variant + 1} · ${p.key} · ${syllableCount(u.length)} · ${p.bpm} BPM`;
    dirty();
    stage('Ноты готовы', `${syllableCount(u.length)}. Можно послушать ноты или нажать «Синтез».`, 'ok');
    mobilePanel('center');
    requestAnimationFrame(() => revealNote(true));
  } catch (e) {
    stage('Не удалось создать ноты', e.message, 'error');
    $('variantInfo').textContent = e.message;
    mobilePanel('left');
  }
}
$('generate').onclick = () => makeNotes();
$('variant').onclick = () => makeNotes(true);
function drawWave() {
  const c = $('wave'),
    w = c.clientWidth,
    h = c.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1),
    width = Math.round(w * dpr),
    height = Math.round(h * dpr);
  if (c.width !== width || c.height !== height) {
    c.width = width;
    c.height = height;
    waveMemo = null;
  }
  const offset = $('roll').scrollLeft / px,
    dur = inst?.duration || analysis?.duration || 0,
    arr = analysis?.wave,
    key = [w, h, dpr, px, offset, dur].join('|');
  if (waveMemo?.key !== key || waveMemo.arr !== arr) {
    const base = waveMemo?.base || document.createElement('canvas');
    if (base.width !== width || base.height !== height) {
      base.width = width;
      base.height = height;
    }
    const b = base.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.fillStyle = '#15191c';
    b.fillRect(0, 0, w, h);
    b.fillStyle = '#25282c';
    b.fillRect(0, 0, KEY, h);
    b.strokeStyle = '#405466';
    b.beginPath();
    b.moveTo(KEY, h / 2);
    b.lineTo(w, h / 2);
    b.stroke();
    if (arr?.length && dur) {
      b.strokeStyle = '#8cabc8';
      b.beginPath();
      for (let x = KEY; x < w; x++) {
        const t = offset + (x - KEY) / px;
        if (t > dur) break;
        const v = arr[Math.min(arr.length - 1, Math.floor((t / dur) * arr.length))] || 0;
        b.moveTo(x, h / 2 - v * h * 0.46);
        b.lineTo(x, h / 2 + v * h * 0.46);
      }
      b.stroke();
    }
    waveMemo = { key, arr, base };
  }
  const g = c.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(waveMemo.base, 0, 0);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const x = KEY + (playAt - offset) * px;
  if (x >= KEY && x <= w) {
    g.fillStyle = '#f0c4e0';
    g.fillRect(x, 0, 1, h);
  }
}

$('wave').onclick = (e) => {
  const r = $('wave').getBoundingClientRect(),
    was = playing;
  stop(false);
  setPlay(($('roll').scrollLeft + Math.max(0, e.clientX - r.left - KEY)) / px);
  drawWave();
  if (was) play();
};
let backingID = null,
  audioEpoch = 0,
  analysisCancel = null;
function resetBacking() {
  const old = backingID;
  backingID = null;
  audioEpoch++;
  analysisCancel?.();
  analysisCancel = null;
  musicAnalysisWorker?.terminate();
  musicAnalysisWorker = null;
  loadingAudio = false;
  if (old) clearBacking(old).catch(() => {});
  $('localState').textContent = '';
}
async function cacheBacking(file, info, epoch) {
  try {
    const id = crypto.randomUUID();
    await saveBacking(id, file, info);
    if (epoch !== audioEpoch || instFile !== file) {
      clearBacking(id).catch(() => {});
      return;
    }
    backingID = id;
    persistNow();
  } catch {
    if (epoch === audioEpoch) $('localState').textContent = 'Аудио не сохранилось на устройстве. Скачайте проект.';
  }
}
async function recoverBacking(id) {
  const epoch = audioEpoch;
  try {
    const saved = await readBacking(id);
    if (!saved) throw Error('Файл недоступен');
    if (epoch !== audioEpoch || inst || loadingAudio) return;
    const ab = await getCtx().decodeAudioData(await saved.file.arrayBuffer());
    if (epoch !== audioEpoch || inst || loadingAudio) return;
    attachInstrument(ab, saved.file, saved.analysis);
    backingID = id;
    drawRoll();
    drawWave();
    buttons();
    persistNow();
    stage('Проект восстановлен', 'Инструментал и настройки загружены с устройства.', 'ok');
  } catch {
    if (epoch === audioEpoch)
      $('localState').textContent = 'Загрузите инструментал заново или откройте файл проекта.';
  }
}
async function loadInstrument(file, fromProject = false) {
  if (!file) return;
  if (!fromProject) {
    presetRef = null;
    presetRendered = null;
    presetBase = null;
  }
  const epoch = ++audioEpoch;
  analysisCancel?.();
  musicAnalysisWorker?.terminate();
  loadingAudio = true;
  try {
    stage('Загрузка инструментала', 'Декодирование на устройстве…');
    const ab = await getCtx().decodeAudioData(await file.arrayBuffer());
    if (epoch !== audioEpoch) return;
    if (!ab.duration) throw Error('Пустой файл');
    const channels = Array.from({ length: ab.numberOfChannels }, (_, i) => ab.getChannelData(i));
    const d = VF.down(VF.mono(channels), ab.sampleRate);
    const w = new Worker('../worker.js');
    musicAnalysisWorker = w;
    const ar = await new Promise((resolve, reject) => {
      analysisCancel = () => reject(Error('Отменено'));
      w.onmessage = (e) => (e.data.ok ? resolve(e.data.result) : reject(Error(e.data.error)));
      w.onerror = (e) => reject(Error(e.message));
      w.postMessage({ kind: 'inst', data: d.data, sr: d.sr }, [d.data.buffer]);
    });
    if (epoch !== audioEpoch) return;
    stop();
    attachInstrument(ab, file, ar);
    if (!fromProject && ar.tempo) $('bpm').value = ar.tempo;
    $('localState').textContent = 'Сохраняю аудио…';
    backingID = null;
    drawRoll();
    drawWave();
    buttons();
    await cacheBacking(file, ar, epoch);
    if (epoch === audioEpoch) stage('Инструментал загружен', 'Анализ завершён.', 'ok');
  } catch (e) {
    if (epoch === audioEpoch) stage('Ошибка импорта', e.message, 'error');
  } finally {
    if (epoch === audioEpoch) {
      musicAnalysisWorker?.terminate();
      musicAnalysisWorker = null;
      analysisCancel = null;
      loadingAudio = false;
      $('musicFile').value = '';
      buttons();
    }
  }
}
$('musicFile').onchange = (e) => loadInstrument(e.target.files[0]);
function createWorker() {
  if (worker) return worker;
  worker = new Worker('worker.mjs', { type: 'module' });
  worker.onerror = (e) => {
    if (!busy) return;
    worker?.terminate();
    worker = null;
    stage(
      'Ошибка движка',
      e.message || 'Браузер не смог запустить WebAssembly. Попробуйте Chrome на компьютере.',
      'error'
    );
    busy = false;
    $('renderProgress').hidden = true;
    buttons();
    inspect();
  };
  return worker;
}
function endRender() {
  busy = false;
  $('renderProgress').hidden = true;
  buttons();
  inspect();
}
function renderPresetPatch(plan, patch) {
  const b = presetBase?.buffer;
  if (!b || !plan) return null;
  if (!plan.ranges.length) return b;
  const channels = [];
  for (let i = 0; i < b.numberOfChannels; i++)
    channels.push(
      splicePreset(
        b.getChannelData(i),
        patch?.getChannelData(Math.min(i, patch.numberOfChannels - 1)),
        plan.ranges,
        SR
      )
    );
  const out = getCtx().createBuffer(channels.length, channels[0].length, SR);
  channels.forEach((v, i) => out.copyToChannel(v, i));
  return out;
}
// Reuse existing AudioBuffers for complete unchanged parts. Do not copy them
// across the worker boundary. Exact keys include every note and parameter,
// but exclude volume, pan, solo and mute applied by the Web Audio mixer.
const stemCache = new Map();
function stemKey(part) {
  return JSON.stringify([part.params, part.notes]);
}
function keepStems(parts, partial) {
  const ready = new Map(),
    keys = new Map(),
    savedTimings = {},
    pending = [];
  for (const id of stemCache.keys()) if (!parts.some((p) => p.id === id)) stemCache.delete(id);
  for (const part of parts) {
    if (part.id === partial) {
      stemCache.delete(part.id);
      pending.push(part);
      continue;
    }
    const key = stemKey(part),
      saved = stemCache.get(part.id);
    keys.set(part.id, key);
    if (saved && saved.key === key) {
      ready.set(part.id, saved.buffer);
      Object.assign(savedTimings, saved.times);
    } else {
      stemCache.delete(part.id);
      pending.push(part);
    }
  }
  return { ready, keys, pending, savedTimings };
}
$('synthesize').onclick = () => {
  syncTrack();
  let parts = tracks.filter((t) => t.notes.some((n) => !n.mute));
  if (busy || !parts.length) return;
  stop();
  if (parts.some((t) => overlap(t.notes.filter((n) => !n.mute)))) {
    stage('Ноты пересекаются', 'Разведите ноты внутри одной дорожки перед синтезом.', 'error');
    return;
  }
  const source = presetBase && parts.find((t) => t.id === presetBase.id);
  // Never splice two different timing profiles into the same take.
  const base = source && $('presetPartial').checked &&
    articulation(source.params) === articulation(presetBase.params) && source;
  const plan = base ? localPresetPlan(presetBase, base) : null;
  const { ready, keys, pending, savedTimings } = keepStems(parts, base?.id);
  parts = pending;
  if (plan) {
    parts = parts.filter((t) => t.id !== base.id);
    if (plan.notes.length) parts.push({ ...base, notes: plan.notes });
    else ready.set(base.id, renderPresetPatch(plan, null));
  }
  const rev = revision,
    id = ++job,
    started = performance.now();
  function complete(m) {
    if (rev !== revision) {
      endRender();
      return;
    }
    const next = new Map(ready);
    timings = { ...savedTimings, ...m.timings };
    for (const q of m.tracks) {
      let b = getCtx().createBuffer(1, q.audio.length, m.sampleRate);
      b.copyToChannel(q.audio, 0);
      if (plan && q.id === base.id) b = renderPresetPatch(plan, b);
      else {
        const times = {};
        for (const n of tracks.find((t) => t.id === q.id).notes) {
          if (timings[n.id]) times[n.id] = timings[n.id];
          const breath = 'breath-' + n.id;
          if (timings[breath]) times[breath] = timings[breath];
        }
        stemCache.set(q.id, { buffer: b, key: keys.get(q.id), times });
      }
      next.set(q.id, b);
    }
    if (source && !base) {
      // Only replace the imported take after a successful complete render.
      // Otherwise saving can silently bring back the original audio.
      presetBase = null;
      presetRendered = null;
      if (presetRef) presetRef.ready = false;
    }
    renderedTracks = next;
    voc = next.values().next().value || null;
    renderRevision = revision;
    durMemo = null;
    const mtr = m.metrics || {},
      seconds = ((performance.now() - started) / 1000).toFixed(3);
    $('perfStatus').textContent =
      seconds +
      ' с · ' +
      (mtr.threads ? mtr.threads + ' CPU · ' : '') +
      'из памяти ' +
      ready.size +
      ' дор. и ' +
      ((mtr.exact || 0) + (mtr.raw || 0)) +
      ' фраз · вызовов ONNX: ' +
      (mtr.modelRuns ?? 0);
    const storage = Object.values(mtr.storage || {});
    if (storage.length)
      $('perfStorage').textContent = storage.some((x) => /quota/i.test(x))
        ? 'Браузер ограничил дисковый кеш. Часть весов может загружаться повторно.'
        : storage.filter((x) => x === 'binary cache').length +
          ' из ' +
          storage.length +
          ' моделей прочитано из бинарного кеша.';
    $('perfDetails').textContent =
      (mtr.phases || [])
        .map(
          (p) =>
            p.model +
            ': ' +
            p.ms +
            ' мс' +
            (p.reused ? ' / сессия в памяти' : '') +
            (p.hits ? ' / кеш ' + p.hits : '')
        )
        .join(' · ') || 'Полный результат из памяти.';
    const breaths = Object.keys(timings).filter((k) => k.startsWith('breath-')).length;
    stage(
      'Вокал готов · ' + seconds + ' с',
      plan
        ? 'Локальная правка · ' + noteTotal(plan.notes.length)
        : timeLabel(duration()) +
            ' · ' +
            next.size +
            ' дор.' +
            (breaths ? ' · ' + breaths + ' вдохов' : '') +
            ' · CHiAKi DiffSinger · 44,1 кГц.',
      'ok'
    );
    endRender();
    drawRoll();
  }
  if (!parts.length) {
    complete({ tracks: [] });
    return;
  }
  busy = true;
  buttons();
  inspect();
  $('renderProgress').hidden = false;
  $('renderProgress').value = 0;
  stage(
    'Запуск движка CHiAKi',
    plan
      ? 'Локальная правка · ' + noteTotal(plan.notes.length)
      : 'Синтез на устройстве. При первом запуске загрузится около 384 МБ.'
  );
  const w = createWorker();
  w.onmessage = (e) => {
    const m = e.data;
    if (m.id !== id) return;
    if (m.error) {
      stage('Ошибка синтеза', m.error + ' · Если не хватает памяти, выберите «Экономия памяти».', 'error');
      endRender();
      return;
    }
    if (m.tracks) {
      if (!bankFile) voiceUsed = true;
      try {
        complete(m);
      } catch (err) {
        endRender();
        stage('Ошибка обработки', err.message, 'error');
      }
      return;
    }
    if (m.stage) {
      $('renderProgress').value = m.progress;
      stage(m.stage, Math.round(m.progress * 100) + '% · Вычисления на устройстве');
    }
  };
  w.postMessage({
    id,
    tracks: parts.map((t) => ({
      id: t.id,
      notes: t.params.autoBreath ? addBreaths(t.notes) : t.notes,
      params: t.params
    })),
    bankFile,
    performanceMode: perfMode,
    mobile: isMobile()
  });
};
$('cancel').onclick = () => {
  if (!busy) return;
  job++;
  worker?.terminate();
  worker = null;
  stage('Синтез отменён', 'Ноты и ручные изменения сохранены.');
  endRender();
};
function addMixGraph(audioContext, buffer, start, vol, isVocal, dest, offset = 0, trackPan = 0, fx = true) {
  if (!buffer || offset >= buffer.duration) return null;
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  const gain = audioContext.createGain();
  gain.gain.value = vol;
  source.connect(gain);
  let last = gain;
  if (isVocal && fx && $('effects').checked) {
    const eq = audioContext.createBiquadFilter();
    eq.type = 'highpass';
    eq.frequency.value = 95;
    last.connect(eq);
    const hi = audioContext.createBiquadFilter();
    hi.type = 'highshelf';
    hi.frequency.value = 6500;
    hi.gain.value = -2;
    eq.connect(hi);
    const comp = audioContext.createDynamicsCompressor();
    comp.threshold.value = -17;
    comp.ratio.value = 3;
    comp.attack.value = 0.012;
    comp.release.value = 0.15;
    hi.connect(comp);
    last = comp;
  }
  if (isVocal && audioContext.createStereoPanner) {
    const pan = audioContext.createStereoPanner();
    pan.pan.value = clamp(Number($('pan').value) + trackPan, -1, 1);
    last.connect(pan);
    last = pan;
  }
  last.connect(dest);
  if (isVocal && fx && $('effects').checked) {
    const d = Number($('delay').value);
    if (d > 0) {
      const delay = audioContext.createDelay();
      delay.delayTime.value = 0.17;
      const dg = audioContext.createGain();
      dg.gain.value = d;
      last.connect(delay);
      delay.connect(dg);
      dg.connect(dest);
    }
    const dry = Number($('reverb').value);
    if (dry > 0) {
      const conv = audioContext.createConvolver(),
        len = Math.round(audioContext.sampleRate * 0.65),
        imp = audioContext.createBuffer(2, len, audioContext.sampleRate);
      for (let c = 0; c < 2; c++) {
        let a = imp.getChannelData(c),
          seed = 12345 + c * 33;
        for (let i = 0; i < len; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
          a[i] = (seed / 2147483648) * Math.pow(1 - i / len, 3);
        }
      }
      conv.buffer = imp;
      const wet = audioContext.createGain();
      wet.gain.value = dry;
      last.connect(conv);
      conv.connect(wet);
      wet.connect(dest);
    }
  }
  source.start(start, offset);
  return source;
}
function activeVocals() {
  return audibleTracks(tracks).filter((t) => renderedTracks.has(t.id));
}
function loopRange() {
  const start = Number($('loopStart').value),
    end = Number($('loopEnd').value),
    d = duration();
  return $('loopEnabled').checked &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end > start + 0.04 &&
    end <= d + 0.03
    ? [start, Math.min(end, d)]
    : null;
}
function updateLoop() {
  const q = loopRange();
  $('loopStatus').textContent = q
    ? `${q[0].toFixed(2)} – ${q[1].toFixed(2)} с`
    : $('loopEnabled').checked
      ? 'Недопустимый диапазон'
      : 'Весь проект';
  persist();
}
$('loopSelection').onclick = () => {
  const q = loopBounds(notes, selectedIds);
  if (!q) {
    stage('Выберите ноты', 'Диапазон устанавливается по выбранным нотам.', 'error');
    return;
  }
  $('loopStart').value = q[0].toFixed(3);
  $('loopEnd').value = q[1].toFixed(3);
  $('loopEnabled').checked = true;
  updateLoop();
};
for (const id of ['loopEnabled', 'loopStart', 'loopEnd']) $(id).onchange = updateLoop;
$('metro').onchange = () => {
  persist();
  if (playing) {
    stop(false);
    play();
  }
};
function startMetro(ac) {
  if (!$('metro').checked) return;
  let beat = 60 / clamp(Number($('bpm').value) || 120, 50, 220),
    index = Math.ceil(playAt / beat - 0.00001);
  const schedule = () => {
    if (!playing) return;
    while (playStart + index * beat <= ac.currentTime + 0.12) {
      const t = playStart + index * beat;
      if (t >= ac.currentTime - 0.01) {
        const o = ac.createOscillator(),
          g = ac.createGain();
        o.frequency.value = index % 4 === 0 ? 1500 : 1100;
        o.type = 'sine';
        g.gain.setValueAtTime(0.0001, Math.max(ac.currentTime, t));
        g.gain.exponentialRampToValueAtTime(index % 4 === 0 ? 0.12 : 0.07, Math.max(ac.currentTime, t) + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, Math.max(ac.currentTime, t) + 0.035);
        o.connect(g);
        g.connect(ac.destination);
        o.start(Math.max(ac.currentTime, t));
        o.stop(Math.max(ac.currentTime, t) + 0.04);
        metroNodes.push(o);
        o.onended = () => {
          metroNodes = metroNodes.filter((n) => n !== o);
        };
      }
      index++;
    }
  };
  schedule();
  metroTimer = setInterval(schedule, 35);
}
async function play() {
  if (playing) {
    stop(false);
    return;
  }
  try {
    if (busy || (!inst && !voc && !tracks.some((t) => t.notes.length))) return;
    const ac = getCtx(),
      token = ++playToken;
    await ac.resume();
    if (token !== playToken) return;
    const range = loopRange();
    if (range && (playAt < range[0] || playAt >= range[1] - 0.01)) playAt = range[0];
    else if (playAt >= duration() - 0.01) playAt = 0;
    const mode = $('listen').value;
    if (mode === 'vocal' && !voc && !tracks.some((t) => t.notes.length)) throw Error('Сначала создайте ноты.');
    if (mode === 'instrumental' && !inst) throw Error('Загрузите инструментал.');
    const out = ac.createDynamicsCompressor();
    out.threshold.value = -1;
    out.ratio.value = 16;
    out.connect(ac.destination);
    playStart = ac.currentTime - playAt;
    if (inst && mode !== 'vocal') {
      const s = addMixGraph(ac, inst, ac.currentTime, Number($('instVol').value), false, out, playAt);
      if (s) playSources.push(s);
    }
    if (mode !== 'instrumental' && !voc && tracks.some((t) => t.notes.length)) {
      playSources.push(playGuide(ac, out, audibleTracks(tracks), playAt, Number($('vocVol').value)));
      stage('Предпрослушивание нот', 'Для вокала нажмите «Синтез».');
    }
    if (mode !== 'instrumental')
      for (const t of activeVocals()) {
        const s = addMixGraph(
          ac,
          renderedTracks.get(t.id),
          ac.currentTime,
          Number($('vocVol').value) * t.volume,
          true,
          out,
          playAt,
          t.pan
        );
        if (s) playSources.push(s);
      }
    playing = true;
    $('play').innerHTML = svg('pause');
    $('play').dataset.playing = 'true';
    $('play').setAttribute('aria-label', 'Пауза');
    document.body.dataset.playing = 'true';
    startMetro(ac);
    const tick = () => {
      if (!playing) return;
      setPlay(ac.currentTime - playStart);
      const q = loopRange();
      if (q && playAt >= q[1] - 0.008) {
        stop(false);
        setPlay(q[0]);
        play();
        return;
      }
      if (playAt >= duration() - 0.01) {
        stop(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) {
    stage('Воспроизведение', e.message, 'error');
  }
}
function stop(reset = true) {
  if (playing && !voc && $('status').textContent === 'Предпрослушивание нот')
    stage('Ноты готовы', 'Можно послушать мелодию или запустить синтез.');
  playToken++;
  if (playing && !reset) playAt = clamp(getCtx().currentTime - playStart, 0, duration());
  for (const s of playSources)
    try {
      s.stop();
    } catch {}
  playSources = [];
  if (metroTimer !== null) clearInterval(metroTimer);
  metroTimer = null;
  for (const o of metroNodes)
    try {
      o.stop();
    } catch {}
  metroNodes = [];
  playing = false;
  cancelAnimationFrame(raf);
  $('play').innerHTML = svg('play');
  $('play').dataset.playing = 'false';
  $('play').setAttribute('aria-label', $('play').title);
  document.body.dataset.playing = 'false';
  if (reset) playAt = 0;
  setPlay(playAt);
}
$('play').onclick = play;
$('stop').onclick = () => stop(true);
for (const id of ['instVol', 'vocVol'])
  $(id).oninput = () => {
    $(id + 'Out').value = Math.round(Number($(id).value) * 100) + '%';
  };
for (const id of ['instVol', 'vocVol', 'pan', 'effects', 'reverb', 'delay', 'listen'])
  $(id).onchange = () => {
    const was = playing;
    stop(false);
    if (was) play();
    persist();
  };
function dl(filename, blob) {
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
async function mixed({ instrument = true, fx = true } = {}) {
  if (!inst && !voc) throw Error('Нет звука');
  const len = Math.ceil((duration() + (fx ? 0.7 : 0)) * SR),
    ac = new OfflineAudioContext(2, len, SR);
  if (inst && instrument) addMixGraph(ac, inst, 0, Number($('instVol').value), false, ac.destination);
  for (const t of activeVocals())
    addMixGraph(
      ac,
      renderedTracks.get(t.id),
      0,
      Number($('vocVol').value) * t.volume,
      true,
      ac.destination,
      0,
      t.pan,
      fx
    );
  return ac.startRendering();
}
$('exportVocal').onclick = async () => {
  try {
    if (!voc) return;
    const b = await mixed({ instrument: false, fx: false });
    dl(
      projectTitle + ' - vocals.wav',
      new Blob([VF.wav([b.getChannelData(0), b.getChannelData(1)], SR, true)], { type: 'audio/wav' })
    );
  } catch (e) {
    stage('Ошибка экспорта', e.message, 'error');
  }
};
$('exportTrack').onclick = () => {
  const b = renderedTracks.get(activeTrack);
  if (b)
    dl(
      projectTitle + ' - ' + active().name + '.wav',
      new Blob(
        [
          VF.wav(
            Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i)),
            b.sampleRate,
            false
          )
        ],
        { type: 'audio/wav' }
      )
    );
};
$('exportMix').onclick = async () => {
  try {
    const b = await mixed();
    dl(
      projectTitle + ' - mix.wav',
      new Blob([VF.wav([b.getChannelData(0), b.getChannelData(1)], SR, true)], { type: 'audio/wav' })
    );
  } catch (e) {
    stage('Ошибка экспорта', e.message, 'error');
  }
};
$('exportMp3').onclick = async () => {
  try {
    stage('Экспорт MP3', 'Кодирование микса…');
    const b = await mixed(),
      lib = await import('./mp3.mjs'),
      encoder = new lib.Mp3Encoder(2, SR, 192),
      a = b.getChannelData(0),
      c = b.getChannelData(1),
      parts = [];
    let peak = 0.001;
    for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]), Math.abs(c[i]));
    const g = 0.98 / peak;
    for (let i = 0; i < a.length; i += 1152) {
      const l = Int16Array.from(a.subarray(i, i + 1152), (v) => Math.round(clamp(v * g, -1, 1) * 32767)),
        r = Int16Array.from(c.subarray(i, i + 1152), (v) => Math.round(clamp(v * g, -1, 1) * 32767));
      const x = encoder.encodeBuffer(l, r);
      if (x.length) parts.push(x);
    }
    parts.push(encoder.flush());
    dl(projectTitle + ' - mix.mp3', new Blob(parts, { type: 'audio/mpeg' }));
    stage('MP3 экспортирован', '192 кбит/с · stereo', 'ok');
  } catch (e) {
    stage('Ошибка MP3', e.message, 'error');
  }
};
function vlq(v) {
  const x = [v & 127];
  while ((v >>= 7)) x.unshift((v & 127) | 128);
  return x;
}
function midiExport() {
  const bpm = Number($('bpm').value) || 120,
    tick = (s) => Math.round(((s * bpm) / 60) * 480),
    tempo = Math.round(60000000 / bpm),
    events = [{ t: 0, b: [255, 81, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] }];
  for (const n of notes) {
    const text = new TextEncoder().encode(n.label);
    events.push(
      { t: tick(n.start), b: [255, 5, ...vlq(text.length), ...text] },
      { t: tick(n.start), b: [144, n.midi, 90] },
      { t: tick(n.start + n.duration), b: [128, n.midi, 0] }
    );
  }
  events.sort((a, b) => a.t - b.t || (a.b[0] === 128 ? -1 : 0) - (b.b[0] === 128 ? -1 : 0));
  let p = 0,
    track = [];
  for (const e of events) {
    track.push(...vlq(e.t - p), ...e.b);
    p = e.t;
  }
  track.push(0, 255, 47, 0);
  const n = track.length;
  return new Uint8Array([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    1,
    224,
    77,
    84,
    114,
    107,
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
    ...track
  ]);
}
$('exportMidi').onclick = () => dl(projectTitle + '.mid', new Blob([midiExport()], { type: 'audio/midi' }));
function ustx() {
  const bpm = Number($('bpm').value) || 120,
    tick = (s) => Math.round(((s * bpm) / 60) * 480);
  const d = {
    name: projectTitle,
    comment: 'Vocal: CHiAKi (DiffSinger)',
    ustx_version: '0.6',
    resolution: 480,
    bpm,
    beat_per_bar: 4,
    beat_unit: 4,
    tempos: [{ position: 0, bpm }],
    time_signatures: [{ bar_position: 0, beat_per_bar: 4, beat_unit: 4 }],
    tracks: tracks.map((t) => ({
      singer: 'CHiAKi v1.8.3',
      phonemizer: 'OpenUtau.Core.DiffSinger.DiffSingerPhonemizer',
      renderer_settings: { renderer: 'DIFFSINGER' },
      track_name: t.name,
      mute: t.mute,
      solo: t.solo,
      volume: t.volume > 0 ? 20 * Math.log10(t.volume) : -24,
      pan: t.pan * 100
    })),
    voice_parts: tracks.map((t, index) => ({
      name: t.name,
      track_no: index,
      position: 0,
      duration: tick(duration()) + 480,
      notes: t.notes
        .slice()
        .sort((a, b) => a.start - b.start)
        .map((n) => ({
          position: tick(n.start),
          duration: Math.max(1, tick(n.duration)),
          tone: n.midi,
          lyric: n.label,
          phonetic_hint: n.phones.join(' '),
          tuning: Math.round(n.pitchOffset || 0),
          ...(n.pitchCurve
            ? {
                pitch: {
                  snap_first: false,
                  data: n.pitchCurve.map((y, i) => ({
                    x: (i / (CURVE_SIZE - 1)) * n.duration * 1000,
                    y: y / 10,
                    shape: 'l'
                  }))
                }
              }
            : {})
        }))
    })),
    wave_parts: []
  };
  return JSON.stringify(d, null, 2);
}
$('exportUstx').onclick = () => dl(projectTitle + '.ustx', new Blob([ustx()], { type: 'text/yaml' }));
function state() {
  syncTrack();
  return {
    version: 3,
    kind: 'vocaflow-synthesis',
    title: projectTitle,
    notes,
    params,
    tracks,
    activeTrack,
    customDict,
    ghosts,
    presetRef,
    transport: {
      metro: $('metro').checked,
      loopEnabled: $('loopEnabled').checked,
      loopStart: Number($('loopStart').value),
      loopEnd: Number($('loopEnd').value)
    },
    lyrics: $('lyrics').value,
    language: $('language').value,
    bpm: Number($('bpm').value),
    key: $('key').value,
    preset: $('preset').value,
    mix: Object.fromEntries(
      ['instVol', 'vocVol', 'pan', 'effects', 'reverb', 'delay'].map((k) => [
        k,
        k === 'effects' ? $(k).checked : Number($(k).value)
      ])
    ),
    variant
  };
}
function persistNow() {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const snapshot = state();
    snapshot.backingID = backingID;
    localStorage.setItem('vf-v17-score', JSON.stringify(snapshot));
    if (backingID) $('localState').textContent = 'Аудио сохранено на устройстве';
  } catch {
    $('localState').textContent = 'Автосохранение недоступно. Скачайте проект.';
  }
}
function persist() {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 350);
}
window.addEventListener('pagehide', () => {
  if (saveTimer !== null) persistNow();
});
function restore(data) {
  presetBase = null;
  const requestedRef = data?.presetRef && typeof data.presetRef.id === 'string' ? { ...data.presetRef } : null;
  presetRef = null;
  presetRendered = null;
  if (data.kind !== 'vocaflow-synthesis' || !Array.isArray(data.notes) || data.notes.length > 2000)
    throw Error('Это не проект VocaFlow Studio');
  const cleanNotes = (source) => {
    if (!Array.isArray(source) || source.length > 2000) throw Error('Повреждённая дорожка');
    return source.map((n) => {
      if (
        !Array.isArray(n.phones) ||
        !n.phones.length ||
        !Number.isFinite(n.start) ||
        n.start < 0 ||
        !Number.isFinite(n.duration) ||
        n.duration < (n.sourcePreset ? 0.025 : 0.06) ||
        !Number.isFinite(n.midi)
      )
        throw Error('Повреждённая нота');
      const safe = { ...n };
      if (safe.automation) {
        const a = {};
        for (const k of ['gain', 'tension', 'breath'])
          if (Array.isArray(safe.automation[k]) && safe.automation[k].length === 33)
            a[k] = safe.automation[k].map((v) => clamp(Number.isFinite(Number(v)) ? Number(v) : 0.5, 0, 1));
        safe.automation = a;
      }
      if (safe.pitchLimit != null) safe.pitchLimit = clamp(Number(safe.pitchLimit) || 200, 200, 1200);
      if (Array.isArray(safe.pitchCurve)) safe.pitchCurve = cleanCurve(safe.pitchCurve, safe.pitchLimit || 200);
      else delete safe.pitchCurve;
      if (!manualFrames(safe.phoneWeights, Math.round(n.duration / FRAME), n.phones.length))
        delete safe.phoneWeights;
      return {
        ...safe,
        midi: clamp(Math.round(n.midi), PITCH_LOW, PITCH_TOP),
        ...(n.gain == null ? {} : { gain: clamp(Number.isFinite(Number(n.gain)) ? Number(n.gain) : 1, 0, 1.5) })
      };
    });
  };
  const clean = cleanNotes(data.notes);
  if (overlap(clean)) throw Error('Ноты проекта пересекаются');
  const restored =
    Array.isArray(data.tracks) && data.tracks.length
      ? data.tracks.slice(0, MAX_TRACKS).map((t, i) => {
          const nn = cleanNotes(t.notes);
          if (overlap(nn)) throw Error('Ноты дорожки пересекаются');
          return {
            ...createTrack(
              typeof t.id === 'string' ? t.id : 't' + i,
              String(t.name || 'Вокал ' + (i + 1)).slice(0, 36),
              nn,
              { ...defaults, ...t.params },
              i
            ),
            volume: clamp(Number.isFinite(Number(t.volume)) ? Number(t.volume) : 1, 0, 1.5),
            pan: clamp(Number(t.pan) || 0, -1, 1),
            mute: !!t.mute,
            solo: !!t.solo,
            lyrics: String(t.lyrics || ''),
            language: t.language || 'auto',
            preset: t.preset || 'classic',
            variant: t.variant || 0
          };
        })
      : [createTrack('lead', 'Вокал 1', clean, { ...defaults, ...data.params }, 0)];
  if (new Set(restored.map((t) => t.id)).size !== restored.length) throw Error('Повтор идентификатора дорожки');
  tracks = restored;
  activeTrack = tracks.some((t) => t.id === data.activeTrack) ? data.activeTrack : tracks[0].id;
  loadTrack(active());
  if (!data.tracks) {
    notes = clean;
    params = { ...defaults, ...data.params };
  }
  customDict = Object.create(null);
  for (const [k, v] of Object.entries(data.customDict || {}).slice(0, 256)) {
    if (typeof k === 'string' && Array.isArray(v) && v.length && v.every((x) => typeof x === 'string'))
      customDict[k] = v.slice(0, 30);
  }
  if (dict) dict.custom = customDict;
  drawDictionary();
  ghosts = data.ghosts !== false;
  $('ghostToggle').checked = ghosts;
  $('metro').checked = false;
  $('loopEnabled').checked = false;
  $('loopStart').value = 0;
  $('loopEnd').value = 1;
  for (const [k, v] of Object.entries(data.transport || {})) {
    if (['metro', 'loopEnabled'].includes(k)) $(k).checked = !!v;
    else if (['loopStart', 'loopEnd'].includes(k)) $(k).value = Number(v);
  }
  projectTitle = data.title || 'VocaFlow';
  $('lyrics').value = data.tracks ? active().lyrics : data.lyrics || '';
  $('language').value = data.tracks ? active().language : data.language || 'auto';
  $('bpm').value = data.bpm || 120;
  $('key').value = data.key || 'auto';
  $('preset').value = data.tracks ? active().preset : data.preset || 'classic';
  variant = data.tracks ? active().variant : data.variant || 0;
  selected = notes[0]?.id || null;
  selectedIds = new Set([selected].filter(Boolean));
  for (const [k, v] of Object.entries(data.mix || {})) {
    if ($(k)) {
      if (k === 'effects') $(k).checked = !!v;
      else $(k).value = v;
    }
  }
  history = [];
  future = [];
  syncSliders();
  dirty();
  updateLoop();
  presetRef = requestedRef;
  if (presetRef && !canReuseRender(presetRef, tracks)) presetRef.ready = false;
  persist();
}
$('lyrics').oninput = persist;
for (const k of ['language', 'mode', 'key', 'bpm'])
  $(k).onchange = () => {
    persist();
    drawRoll();
  };
$('saveProject').onclick = async () => {
  try {
    const s = copy(state());
    if (instFile) {
      const data = new Uint8Array(await instFile.arrayBuffer());
      const parts = [];
      for (let i = 0; i < data.length; i += 24576)
        parts.push(btoa(String.fromCharCode(...data.subarray(i, i + 24576))));
      s.instrumental = { name: instFile.name, type: instFile.type, base64: parts.join('') };
    }
    if (
      renderRevision === revision &&
      renderedTracks.size === 1 &&
      renderedTracks.has(presetRef?.track ?? activeTrack)
    ) {
      const target = presetRef?.track ?? activeTrack;
      const signature = scoreSignature(tracks),
        original = canReuseRender(presetRef, tracks) && !!presetRendered,
        b = renderedTracks.get(target);
      let audio = presetRendered;
      if (!original) {
        const blob = new Blob(
          [
            VF.wav(
              Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i)),
              b.sampleRate,
              false
            )
          ],
          { type: 'audio/wav' }
        );
        audio = await new Promise((ok, err) => {
          const reader = new FileReader();
          reader.onload = () => ok(reader.result);
          reader.onerror = err;
          reader.readAsDataURL(blob);
        });
      }
      const profile = presetBase?.id === target
        ? presetBase.profile
        : articulation(tracks.find(t => t.id === target)?.params);
      s.cachedVocal = { track: target, signature, audio, original, profile };
      s.presetAnalysis = analysis;
    }
    dl(projectTitle + '.vocaflow', new Blob([JSON.stringify(s)], { type: 'application/json' }));
  } catch (e) {
    stage('Не удалось сохранить', e.message, 'error');
  }
};
$('openProject').onclick = openProjectHub;
$('projectHub').onclick = openProjectHub;
$('presetShortcut').onclick = () => openProjectHub(true);
$('projectFileOpen').onclick = () => {
  $('projectDialog').close();
  $('projectFile').click();
};
$('projectFile').onchange = async (e) => {
  try {
    const f = e.target.files[0];
    if (!f) return;
    if (f.name.toLowerCase().endsWith('.ustx')) {
      await openUstx(await f.text());
      return;
    }
    if (/\.midi?$/i.test(f.name)) {
      const mod = await import('./midi.mjs'),
        ustx = await import('./ustx.mjs');
      const data = mod.parseMidi(await f.arrayBuffer());
      data.name = f.name.replace(/\.midi?$/i, '');
      await chooseImport(ustx, data, 'MIDI');
      return;
    }
    const data = JSON.parse(await f.text());
    restore(data);
    clearAudio();
    $('fileName').textContent = 'Выбрать WAV / MP3 / FLAC';
    $('musicDuration').textContent = '0:00';
    if (data.instrumental) {
      const u = decodeBytes(data.instrumental.base64);
      const file = new File([u], data.instrumental.name, { type: data.instrumental.type });
      if (data.cachedVocal && data.presetAnalysis) {
        const ab = await getCtx().decodeAudioData(u.buffer.slice(0));
        attachInstrument(ab, file, data.presetAnalysis);
        await cacheBacking(file, analysis, audioEpoch);
      } else {
        await loadInstrument(file, true);
      }
    }
    let ready = false;
    if (
      data.cachedVocal &&
      data.cachedVocal.signature === scoreSignature(tracks) &&
      (!presetRef || data.cachedVocal.track === presetRef.track) &&
      tracks.some((t) => t.id === data.cachedVocal.track)
    ) {
      const uri = data.cachedVocal.audio,
        raw = audioBytes(uri),
        b = await toEngineRate(await getCtx().decodeAudioData(raw.bytes.buffer.slice(0)));
      attachReadyVocal(b, uri, data.cachedVocal.track,
        data.cachedVocal.original !== false && !!presetRef?.ready, data.cachedVocal.profile);
      ready = true;
    }
    drawRoll();
    drawWave();
    stage(
      'Проект открыт',
      ready
        ? 'Готовый вокал уже загружен. Можно воспроизвести без синтеза.'
        : 'Ноты восстановлены. Для звука запустите синтез.',
      'ok'
    );
    mobilePanel('center');
    persist();
  } catch (e) {
    stage('Ошибка открытия', e.message, 'error');
  } finally {
    e.target.value = '';
  }
};
function manifest() {
  return (presetManifestPromise ??= fetchPresets().then((items) => {
    presetEntries = items;
    const list = $('presetList'),
      select = $('presetSelect');
    select.replaceChildren(...items.map((p) => new Option(p.title, p.id)));
    list.hidden = !items.length;
    $('presetShortcut').hidden = !items.length;
    if (items.length) {
      $('presetShortcutTitle').textContent = (items.find((p) => p.featured) || items[0]).title;
      select.value = (items.find((p) => p.featured) || items[0]).id;
      describePreset();
    }
    buttons();
    return items;
  }));
}
function describePreset() {
  const p = presetEntries.find((p) => p.id === $('presetSelect').value);
  $('presetDescription').textContent = p?.subtitle || '';
}
$('presetSelect').onchange = describePreset;
async function openProjectHub(focusPreset = false) {
  if (busy) return;
  await manifest();
  if (busy) return;
  const d = $('projectDialog');
  $('replaceWarning').hidden = !(tracks.some((t) => t.notes.length) || inst || voc || $('lyrics').value.trim());
  $('continueProject').hidden = !tracks.some((t) => t.notes.length) && !inst && !voc && !$('lyrics').value.trim();
  $('presetLoadStatus').textContent = '';
  if (!d.open) d.showModal();
  if (focusPreset === true && !$('presetList').hidden) $('presetSelect').focus();
}
function closeProjectHub() {
  if (presetLoading) {
    job++;
    presetLoading = false;
    busy = false;
    $('renderProgress').hidden = true;
    stage('Открытие отменено', 'Текущая рабочая копия сохранена.');
    buttons();
  }
  $('projectDialog').close();
}
$('projectClose').onclick = closeProjectHub;
$('continueProject').onclick = closeProjectHub;
$('projectDialog').addEventListener('cancel', (e) => {
  e.preventDefault();
  closeProjectHub();
});
function clearAudio() {
  stemCache.clear();
  resetBacking();
  presetBase = null;
  stop();
  musicAnalysisWorker?.terminate();
  musicAnalysisWorker = null;
  inst = null;
  instFile = null;
  analysis = null;
  voc = null;
  renderedTracks.clear();
  durMemo = null;
  waveMemo = null;
  $('musicFile').value = '';
  $('fileName').textContent = 'Загрузить аудио';
  $('musicDuration').textContent = '0:00';
  $('analysisInfo').textContent = 'Без инструментала можно создавать вокальную фразу.';
  $('chordInfo').textContent = 'Аккорды после анализа';
}
$('newBlank').onclick = () => {
  if (busy) return;
  try {
    localStorage.setItem('vf-start-preference', 'blank');
  } catch {}
  presetRef = null;
  presetRendered = null;
  presetBase = null;
  clearAudio();
  restore({
    kind: 'vocaflow-synthesis',
    title: 'VocaFlow',
    notes: [],
    params: { ...defaults },
    lyrics: '',
    language: 'auto',
    bpm: 120,
    key: 'auto',
    preset: 'classic',
    mix: { instVol: 0.8, vocVol: 1, pan: 0, effects: true, reverb: 0.08, delay: 0.04 },
    transport: { metro: false, loopEnabled: false, loopStart: 0, loopEnd: 1 }
  });
  $('variantInfo').textContent = '';
  $('projectDialog').close();
  mobilePanel('left');
  stage('Новый проект', 'Загрузите инструментал или введите текст.', 'ok');
  drawWave();
  persist();
};
function attachInstrument(buffer, file, storedAnalysis) {
  inst = buffer;
  instFile = file;
  analysis = storedAnalysis;
  durMemo = null;
  waveMemo = null;
  $('fileName').textContent = file.name;
  $('musicDuration').textContent = timeLabel(buffer.duration);
  $('analysisInfo').textContent =
    `${analysis?.tempo ? analysis.tempo + ' BPM' : 'Темп не определён'} · ${analysis?.key?.name || 'Тональность не определена'} · анализ сохранён в проекте.`;
  $('chordInfo').textContent =
    analysis?.harmony
      ?.filter((h) => h.name)
      .slice(0, 12)
      .map((h) => h.name)
      .join(' · ') || 'Аккорды не определены';
}
function attachReadyVocal(buffer, uri, id, original = true, profile = null) {
  const t = tracks.find((q) => q.id === id);
  if (!t) throw Error('Дорожка рендера не найдена');
  presetBase = { id, notes: copy(t.notes), params: copy(t.params), buffer, profile };
  // Older exports lack a profile. Preserve their audio for playback, but
  // a deliberate re-render must not silently return an unknown cached take.
  $('presetPartial').checked = original || profile === articulation(t.params);
  renderedTracks.clear();
  renderedTracks.set(id, buffer);
  voc = buffer;
  renderRevision = revision;
  durMemo = null;
  timings = {};
  presetRendered = uri;
  if (presetRef) presetRef = { ...presetRef, ready: original, signature: scoreSignature(tracks) };
  $('perfStatus').textContent = 'Готовый вокальный рендер · без ONNX';
  $('perfDetails').textContent = 'Ноты редактируются; при изменении партии нажмите «Синтез».';
  buttons();
  inspect();
  drawRoll();
  drawWave();
}
async function toEngineRate(buffer) {
  if (buffer.sampleRate === SR) return buffer;
  const offline = new OfflineAudioContext(buffer.numberOfChannels, Math.ceil(buffer.duration * SR), SR),
    src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start();
  return offline.startRendering();
}
async function decodePresetAudio(project) {
  const a = audioBytes(project.inst),
    v = audioBytes(project.voc);
  const ac = getCtx();
  const [instrument, vocal] = await Promise.all([
    ac.decodeAudioData(a.bytes.buffer.slice(0)),
    ac.decodeAudioData(v.bytes.buffer.slice(0))
  ]);
  if (!instrument.duration || !vocal.duration) throw Error('Шаблон содержит пустой аудиофайл');
  return {
    instrument,
    vocal: await toEngineRate(vocal),
    file: new File([a.bytes], project.instName || 'instrumental.mp3', { type: a.mime })
  };
}
async function openReadyPreset(entry) {
  if (!entry || busy) return;
  busy = true;
  presetLoading = true;
  const id = ++job;
  buttons();
  $('presetLoadStatus').textContent = 'Открываю готовый вокал и ноты…';
  stage('Загрузка проекта', 'Нейросинтез не запускается.');
  try {
    const [{ project, score }, mod, d] = await Promise.all([
      fetchPreset(entry),
      import('./ustx.mjs'),
      getDict('', 'ru')
    ]);
    const p = mod.parseUstx(score),
      option = mod.trackOptions(p)[0];
    if (!option) throw Error('В шаблоне нет вокальной партии');
    let i = 0;
    const imported = mod.importTrack(p, option.i, { ...d, custom: {} }, 'ru', () => entry.id + '-' + ++i, {
      preserveTiming: true,
      preservePitch: true
    });
    const audio = await decodePresetAudio(project);
    if (id !== job) return;
    clearAudio();
    presetRef = null;
    presetRendered = null;
    const mix = {
      instVol: 10 ** (Number(project.settings?.instGain ?? -5) / 20),
      vocVol: 10 ** (Number(project.settings?.vocGain ?? 0) / 20),
      pan: 0,
      effects: false,
      reverb: 0,
      delay: 0
    };
    restore({
      kind: 'vocaflow-synthesis',
      title: entry.title,
      notes: imported.notes,
      params: { ...defaults },
      lyrics: project.lyrics || '',
      language: 'ru',
      bpm: project.analysis?.tempo || imported.bpm,
      key: 'auto',
      preset: 'classic',
      mix
    });
    attachInstrument(audio.instrument, audio.file, project.analysis);
    syncTrack();
    presetRef = { id: entry.id, track: activeTrack, ready: true, signature: scoreSignature(tracks) };
    try {
      localStorage.removeItem('vf-start-preference');
    } catch {}
    attachReadyVocal(audio.vocal, project.voc, activeTrack);
    $('variantInfo').textContent = noteTotal(imported.notes.length) + ' · исходная партия OpenUtau';
    $('projectDialog').close();
    mobilePanel('center');
    stage(
      'Готовый вокал загружен',
      `${timeLabel(audio.vocal.duration)} · ${noteTotal(imported.notes.length)} · инструментал и вокал готовы.`,
      'ok'
    );
    setPlay(0);
    requestAnimationFrame(() => revealNote(true));
    persist();
  } catch (e) {
    if (id === job) {
      $('presetLoadStatus').textContent = 'Не удалось открыть: ' + e.message;
      stage('Ошибка открытия', e.message, 'error');
    }
  } finally {
    if (id === job) {
      presetLoading = false;
      busy = false;
      buttons();
      inspect();
    }
  }
}
$('presetOpen').onclick = () => openReadyPreset(presetEntries.find((p) => p.id === $('presetSelect').value));
async function restorePresetAudio(saved) {
  const ref = presetRef;
  if (!ref) return;
  const entries = await manifest(),
    entry = entries.find((x) => x.id === ref.id);
  if (!entry) return;
  const startRevision = revision;
  try {
    const { project, score } = await fetchPreset(entry),
      audio = await decodePresetAudio(project);
    if (revision !== startRevision || presetRef?.id !== ref.id || busy) return;
    attachInstrument(audio.instrument, audio.file, project.analysis);
    if (canReuseRender(ref, tracks)) {
      attachReadyVocal(audio.vocal, project.voc, ref.track);
      stage('Готовый вокал восстановлен', 'Можно сразу прослушать или изменить проект.', 'ok');
    } else {
      if (tracks.some((t) => t.id === ref.track)) {
        const mod = await import('./ustx.mjs'),
          d = await getDict('', 'ru'),
          p = mod.parseUstx(score),
          option = mod.trackOptions(p)[0];
        let i = 0;
        const imported = mod.importTrack(p, option.i, { ...d, custom: {} }, 'ru', () => entry.id + '-' + ++i, {
          preserveTiming: true,
          preservePitch: true
        });
        presetBase = { id: ref.track, notes: imported.notes, params: { ...defaults }, buffer: audio.vocal };
        $('presetPartial').checked = true;
      }
      buttons();
      drawRoll();
      drawWave();
      stage('Проект восстановлен', 'Инструментал и исходный рендер загружены; синтез обновит правки.', 'ok');
    }
    persist();
  } catch (e) {
    stage('Не удалось восстановить рендер', e.message + ' · откройте шаблон через «Проекты».', 'error');
  }
}
async function initProjectHub(saved) {
  await manifest();
  const requested = new URL(location.href).searchParams.get('preset');
  if (requested && presetEntries.some((p) => p.id === requested)) {
    $('presetSelect').value = requested;
    describePreset();
    if (saved && presetRef?.id === requested) await restorePresetAudio(saved);
    else if (!saved) await openReadyPreset(presetEntries.find((p) => p.id === requested));
    else await openProjectHub(true);
    return;
  }
  if (saved && presetRef && !backingID) {
    restorePresetAudio(saved);
    return;
  }
  let preferBlank = false;
  try {
    preferBlank = localStorage.getItem('vf-start-preference') === 'blank';
  } catch {}
  if (!saved && presetEntries.length && !preferBlank) openProjectHub(true);
}
let ustxPending = null;
async function openUstx(text) {
  const mod = await import('./ustx.mjs');
  await chooseImport(mod, mod.parseUstx(text), 'OpenUtau');
}
async function chooseImport(mod, p, format) {
  const options = mod.trackOptions(p);
  if (!options.length) throw Error('В файле нет нот.');
  ustxPending = { mod, p, format };
  $('importTitle').textContent = 'Импорт ' + format;
  $('ustxTrack').replaceChildren(...options.map((t) => new Option(t.name + ' · ' + t.count + ' нот', t.i)));
  $('ustxDialog').showModal();
}
function closeUstx() {
  $('ustxDialog').close();
  ustxPending = null;
}
$('ustxClose').onclick = closeUstx;
$('ustxCancel').onclick = closeUstx;
$('ustxImport').onclick = async () => {
  if (!ustxPending || busy) return;
  try {
    const { mod, p, format } = ustxPending,
      lang = $('language').value,
      d = await getDict(
        p.voice_parts
          .filter((q) => Number(q.track_no) === Number($('ustxTrack').value))
          .flatMap((q) => q.notes || [])
          .map((n) => n.lyric || '')
          .join(' '),
        lang
      ),
      result = mod.importTrack(p, Number($('ustxTrack').value), d, lang, undefined,
        format === 'OpenUtau' ? { preserveTiming: true, preservePitch: true } : {});
    if (result.notes.some(n => n.duration < 0.025)) throw Error('Есть ноты короче 25 мс. Увеличьте их длительность в исходной партии.');
    clearAudio();
    $('fileName').textContent = 'Загрузить аудио';
    $('musicDuration').textContent = '0:00';
    $('analysisInfo').textContent = 'Инструментал не импортирован из USTX.';
    $('chordInfo').textContent = 'Аккорды после анализа';
    $('musicFile').value = '';
    restore({
      kind: 'vocaflow-synthesis',
      title: result.title,
      notes: result.notes,
      params: { ...defaults },
      bpm: result.bpm,
      language: lang,
      lyrics: result.notes.map((n) => n.label).join(' ')
    });
    closeUstx();
    mobilePanel('center');
    drawWave();
    requestAnimationFrame(() => revealNote(true));
    stage(
      'Импорт ' + format + ' готов',
      result.notes.length +
        ' нот · CHiAKi' +
        (result.changes
          ? ' · позиции сохранены с изменениями темпа; сетка по первому BPM.'
          : ' · исходные позиции и ноты сохранены.'),
      'ok'
    );
  } catch (e) {
    stage('Ошибка импорта нот', e.message, 'error');
    closeUstx();
  }
};
window.addEventListener('resize', () => {
  const now = shortMedia.matches;
  if (now !== previousLandscape) {
    previousLandscape = now;
    mobilePanel('center');
    requestAnimationFrame(() => revealNote());
  } else {
    drawRoll();
    drawWave();
  }
});
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (
    e.target.matches('input,textarea,select,button,a,summary') ||
    $('editMenu').open ||
    $('ustxDialog').open ||
    $('tracksDialog').open ||
    $('projectDialog').open
  )
    return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    selectAll();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedIds.size) {
    clip = clipboardNotes(notes, selectedIds);
    updateMenu();
    e.preventDefault();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clip.length) {
    $('pasteNotes').click();
    e.preventDefault();
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    play();
  } else if (e.key === 'Delete') $('deleteNote').click();
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  }
});
setupCPUIsolation($('cpuTurbo'), $('threadInfo')).catch(() => {});
let saved = null;
try {
  const st = localStorage.getItem('vf-v17-score');
  if (st) {
    const data = JSON.parse(st);
    restore(data);
    if (typeof data.backingID === 'string') {
      backingID = data.backingID;
      recoverBacking(backingID);
    }
    if (
      data.backingID ||
      data.notes?.length ||
      data.tracks?.some((t) => t.notes?.length) ||
      data.lyrics?.trim() ||
      data.presetRef
    )
      saved = data;
  }
} catch {}
drawRoll();
drawWave();
inspect();
buttons();
requestAnimationFrame(() => {
  if ($('roll').clientWidth) {
    revealNote();
    rollShown = true;
  }
});
initProjectHub(saved).catch(() => {});
