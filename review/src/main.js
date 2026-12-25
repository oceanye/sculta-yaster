import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkCellPicker from '@kitware/vtk.js/Rendering/Core/CellPicker';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkFullScreenRenderWindow from '@kitware/vtk.js/Rendering/Misc/FullScreenRenderWindow';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import { parseLegacyVtk, parseVtu } from './legacy_vtk';
import './style.css';

const dom = {
  title: document.getElementById('title'),
  status: document.getElementById('status'),
  run: document.getElementById('run'),
  field: document.getElementById('field'),
  time: document.getElementById('time'),
  timeLabel: document.getElementById('time-label'),
  play: document.getElementById('play'),
  frameLabel: document.getElementById('frame-label'),
  rangeLabel: document.getElementById('range-label'),
  source: document.getElementById('source-label'),
  association: document.getElementById('association-label'),
  tuple: document.getElementById('tuple-label'),
  ids: document.getElementById('id-label'),
  picked: document.getElementById('picked-label'),
  history: document.getElementById('history'),
  historyLabel: document.getElementById('history-label'),
  vtk: document.getElementById('vtk-container'),
};

const state = {
  manifest: null,
  runs: [],
  runIndex: 0,
  fieldName: '',
  frameIndex: 0,
  dataset: null,
  array: null,
  association: '',
  render: null,
  actor: null,
  mapper: null,
  lut: null,
  picker: null,
  playTimer: null,
};

function setStatus(message, error = false) {
  dom.status.textContent = message;
  dom.status.style.color = error ? '#ff9a9a' : '';
}

function resolveUrl(base, value) {
  if (!value) return value;
  try { return new URL(value, base).href; } catch { return value; }
}

function currentRun() { return state.runs[state.runIndex] || null; }
function currentFrame() { return currentRun()?.frames?.[state.frameIndex] || null; }

function frameFields(run) {
  const names = new Set();
  for (const frame of run?.frames || []) {
    for (const field of frame.fields || []) names.add(typeof field === 'string' ? field : field.name);
  }
  if (!names.size && run?.fields) {
    for (const field of run.fields) names.add(typeof field === 'string' ? field : field.name);
  }
  return [...names];
}

function normalizeManifest(raw, manifestUrl) {
  const runs = (raw.runs || []).map((run) => ({
    ...run,
    frames: (run.frames || []).map((frame) => ({
      ...frame,
      url: resolveUrl(manifestUrl, frame.url || frame.path),
      time_s: Number(frame.time_s ?? frame.time ?? 0),
    })),
  })).filter((run) => run.frames.length);
  return { ...raw, runs };
}

function getArray(dataset, name) {
  const cell = dataset.getCellData?.().getArrayByName?.(name);
  if (cell) return { array: cell, association: 'CELL' };
  const point = dataset.getPointData?.().getArrayByName?.(name);
  if (point) return { array: point, association: 'POINT' };
  return { array: null, association: '' };
}

async function loadDataSet(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} while loading ${url}`);
  if (/\.vtk(?:$|\?)/i.test(url)) return parseLegacyVtk(await response.text());
  if (/\.vtu(?:$|\?)/i.test(url)) return parseVtu(await response.text());
  throw new Error('The browser adapter accepts legacy ASCII .vtk and ASCII .vtu frames');
}

function getRange(array) {
  const range = array?.getRange?.();
  if (range && Number.isFinite(range.min) && Number.isFinite(range.max)) return [range.min, range.max];
  const data = array?.getData?.() || [];
  let min = Infinity, max = -Infinity;
  for (const value of data) {
    const number = Number(value);
    if (Number.isFinite(number)) { min = Math.min(min, number); max = Math.max(max, number); }
  }
  return Number.isFinite(min) ? [min, max] : [0, 1];
}

function setMapperField(dataset, name) {
  const found = getArray(dataset, name);
  if (!found.array) throw new Error(`Field ${name} is not present in this frame`);
  state.array = found.array;
  state.association = found.association;
  state.mapper.setInputData(dataset);
  if (found.association === 'CELL') state.mapper.setScalarModeToUseCellFieldData();
  else state.mapper.setScalarModeToUsePointFieldData();
  state.mapper.setColorByArrayName(name);
  state.mapper.setScalarVisibility(true);
  const [min, max] = getRange(found.array);
  if (Math.abs(max - min) < 1e-15) {
    state.lut.setMappingRange(min - 1, max + 1);
    state.mapper.setScalarRange(min - 1, max + 1);
  } else {
    state.lut.setMappingRange(min, max);
    state.mapper.setScalarRange(min, max);
  }
  state.lut.modified();
  return [min, max];
}

function renderFrame(dataset, frame) {
  state.dataset = dataset;
  const [min, max] = setMapperField(dataset, state.fieldName);
  const tupleCount = Math.round((state.array.getData?.().length || 0) / Math.max(1, state.array.getNumberOfComponents?.() || 1));
  dom.source.textContent = frame.url;
  dom.association.textContent = state.association;
  dom.tuple.textContent = tupleCount.toLocaleString();
  const ids = dataset.getCellData?.().getArrayByName?.('native_id') || dataset.getPointData?.().getArrayByName?.('native_id') || dataset.getCellData?.().getArrayByName?.('ID') || dataset.getPointData?.().getArrayByName?.('ID');
  dom.ids.textContent = ids ? `${ids.getRange().min}–${ids.getRange().max}` : 'not supplied';
  const time = Number(frame.time_s || 0);
  dom.timeLabel.textContent = `${(time * 1000).toFixed(6)} ms`;
  dom.frameLabel.textContent = `${currentRun()?.name || 'run'} · frame ${state.frameIndex + 1}/${currentRun().frames.length}`;
  dom.rangeLabel.textContent = `${min.toPrecision(6)} … ${max.toPrecision(6)}`;
  dom.rangeLabel.style.color = '#b8dcff';
  state.render.getRenderWindow().render();
}

async function loadFrame() {
  const run = currentRun();
  const frame = currentFrame();
  if (!run || !frame) return;
  setStatus(`Loading ${run.name} frame ${state.frameIndex + 1}/${run.frames.length}…`);
  const dataset = await loadDataSet(frame.url);
  const fields = frameFields(run);
  if (!state.fieldName || !fields.includes(state.fieldName)) state.fieldName = fields[0] || '';
  renderFrame(dataset, frame);
  setStatus(`Loaded ${run.name} at ${(Number(frame.time_s || 0) * 1000).toFixed(6)} ms`);
}

function populateFields() {
  const fields = frameFields(currentRun());
  dom.field.replaceChildren();
  for (const name of fields) {
    const option = document.createElement('option');
    option.value = name; option.textContent = name; dom.field.appendChild(option);
  }
  if (fields.length) {
    state.fieldName = state.fieldName && fields.includes(state.fieldName) ? state.fieldName : fields[0];
    dom.field.value = state.fieldName;
  }
}

function populateRuns() {
  dom.run.replaceChildren();
  state.runs.forEach((run, index) => {
    const option = document.createElement('option');
    option.value = index; option.textContent = run.name || `run ${index + 1}`; dom.run.appendChild(option);
  });
  dom.run.value = String(state.runIndex);
  const run = currentRun();
  dom.time.max = String(Math.max(0, (run?.frames.length || 1) - 1));
  dom.time.value = String(state.frameIndex = 0);
  populateFields();
}

function drawHistory(series = []) {
  const canvas = dom.history;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = '#0d151f'; ctx.fillRect(0, 0, w, h);
  if (!series.length) { ctx.fillStyle = '#9aabbd'; ctx.fillText('No probe history attached', 16, 24); return; }
  const xs = series.flatMap((item) => item.points.map((p) => Number(p.time_s ?? p.time_ms / 1000)));
  const ys = series.flatMap((item) => item.points.map((p) => Number(p.value ?? p.pressure_kpa ?? p.pressure_Pa)));
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(0, ...ys), ymax = Math.max(...ys);
  const left = 44, top = 12, right = 12, bottom = 28;
  const sx = (x) => left + (x - xmin) / Math.max(1e-12, xmax - xmin) * (w - left - right);
  const sy = (y) => top + (ymax - y) / Math.max(1e-12, ymax - ymin) * (h - top - bottom);
  ctx.strokeStyle = '#536b84'; ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, h-bottom); ctx.lineTo(w-right, h-bottom); ctx.stroke();
  const colors = ['#59c3ff', '#f4a261', '#8be28b', '#ff7aa2', '#c5a3ff'];
  series.forEach((item, index) => {
    ctx.strokeStyle = colors[index % colors.length]; ctx.lineWidth = 2; ctx.beginPath();
    item.points.forEach((p, i) => { const x = sx(Number(p.time_s ?? p.time_ms / 1000)); const y = sy(Number(p.value ?? p.pressure_kpa ?? p.pressure_Pa)); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.stroke();
  });
  dom.historyLabel.textContent = `${series.length} series · ${(xmin * 1000).toFixed(3)}–${(xmax * 1000).toFixed(3)} ms`;
}

function setupRenderer() {
  state.render = vtkFullScreenRenderWindow.newInstance({
    rootContainer: dom.vtk,
    containerStyle: { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%' },
    background: [0.055, 0.08, 0.11],
  });
  const renderer = state.render.getRenderer();
  state.mapper = vtkMapper.newInstance();
  state.lut = vtkColorTransferFunction.newInstance();
  state.lut.addRGBPoint(0, 0.12, 0.32, 0.92);
  state.lut.addRGBPoint(0.5, 0.95, 0.95, 0.95);
  state.lut.addRGBPoint(1, 0.85, 0.10, 0.08);
  state.mapper.setLookupTable(state.lut);
  state.mapper.setUseLookupTableScalarRange(true);
  state.actor = vtkActor.newInstance();
  state.actor.setMapper(state.mapper);
  renderer.addActor(state.actor);
  state.picker = vtkCellPicker.newInstance();
  state.picker.setPickFromList(true);
  state.picker.initializePickList();
  state.picker.addPickList(state.actor);
  dom.vtk.addEventListener('click', (event) => {
    const bounds = dom.vtk.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = bounds.height - (event.clientY - bounds.top);
    state.picker.pick([x, y, 0], renderer);
    const cellId = state.picker.getCellId();
    if (cellId < 0 || !state.dataset) {
      dom.picked.textContent = 'no surface cell';
      return;
    }
    const ids = state.dataset.getCellData().getArrayByName('ELEMENT_ID')
      || state.dataset.getCellData().getArrayByName('native_id')
      || state.dataset.getCellData().getArrayByName('ID');
    const value = ids?.getTuple?.(cellId)?.[0];
    dom.picked.textContent = value === undefined ? `surface cell ${cellId}` : `cell ${cellId} · native ${value}`;
  });
  renderer.resetCamera();
  state.render.getRenderWindow().render();
}

async function loadManifest() {
  const url = new URLSearchParams(location.search).get('manifest') || '/sculta-vtk-manifest.json';
  const raw = await fetch(url).then((response) => { if (!response.ok) throw new Error(`${response.status} ${response.statusText}`); return response.json(); });
  state.manifest = normalizeManifest(raw, new URL(url, location.href));
  state.runs = state.manifest.runs;
  if (!state.runs.length) throw new Error('Manifest has no VTK frames');
  dom.title.textContent = state.manifest.title || 'Sculta Yaster Review';
  populateRuns();
  drawHistory(state.manifest.history?.series || []);
  await loadFrame();
}

dom.run.addEventListener('change', async () => { state.runIndex = Number(dom.run.value); state.frameIndex = 0; dom.time.value = '0'; dom.time.max = String(Math.max(0, currentRun().frames.length - 1)); populateFields(); await loadFrame(); });
dom.field.addEventListener('change', async () => { state.fieldName = dom.field.value; await loadFrame(); });
dom.time.addEventListener('input', async () => { state.frameIndex = Number(dom.time.value); await loadFrame(); });
dom.play.addEventListener('click', () => {
  if (state.playTimer) { clearInterval(state.playTimer); state.playTimer = null; dom.play.textContent = 'Play'; return; }
  dom.play.textContent = 'Pause';
  state.playTimer = setInterval(async () => {
    const run = currentRun(); if (!run) return;
    state.frameIndex = (state.frameIndex + 1) % run.frames.length;
    dom.time.value = String(state.frameIndex);
    await loadFrame();
  }, 180);
});

setupRenderer();
loadManifest().catch((error) => { console.error(error); setStatus(error.message, true); });
