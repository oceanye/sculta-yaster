import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkCellPicker from '@kitware/vtk.js/Rendering/Core/CellPicker';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkFullScreenRenderWindow from '@kitware/vtk.js/Rendering/Misc/FullScreenRenderWindow';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import vtkCutter from '@kitware/vtk.js/Filters/Core/Cutter';
import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkPoints from '@kitware/vtk.js/Common/Core/Points';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeProperty from '@kitware/vtk.js/Rendering/Core/VolumeProperty';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import { parseLegacyVtk, parseVtu, getSource } from './legacy_vtk';
import './style.css';

const dom = {
  title: document.getElementById('title'),
  status: document.getElementById('status'),
  run: document.getElementById('run'),
  field: document.getElementById('field'),
  viewMode: document.getElementById('view-mode'),
  sliceAxis: document.getElementById('slice-axis'),
  slicePosition: document.getElementById('slice-position'),
  sliceLabel: document.getElementById('slice-label'),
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
  slicePlane: null,
  cutter: null,
  sliceMapper: null,
  sliceActor: null,
  volumeMapper: null,
  volumeActor: null,
  volumeProperty: null,
  volumePreviewMapper: null,
  volumePreviewActor: null,
  playTimer: null,
  frameCache: new Map(),
  loadSerial: 0,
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
  throw new Error('The browser adapter accepts legacy ASCII .vtk and ASCII/base64/zlib VTU frames');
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

function sourceField(dataset, name) {
  const source = getSource(dataset);
  if (!source) return null;
  return source.cellArrays.get(name) || source.pointArrays.get(name) || null;
}

function cellCenters(dataset) {
  const source = getSource(dataset);
  if (!source) return [];
  return source.cells.map((ids) => {
    const center = [0, 0, 0];
    ids.forEach((id) => {
      center[0] += Number(source.points[id * 3] || 0);
      center[1] += Number(source.points[id * 3 + 1] || 0);
      center[2] += Number(source.points[id * 3 + 2] || 0);
    });
    const scale = Math.max(1, ids.length);
    return center.map((value) => value / scale);
  });
}

function cellValues(dataset, name) {
  const source = getSource(dataset);
  if (!source) return null;
  const cell = source.cellArrays.get(name);
  if (cell && cell.count === source.cells.length) return cell;
  const point = source.pointArrays.get(name);
  if (!point || point.count < source.points.length / 3) return null;
  const values = new Array(source.cells.length * point.components).fill(0);
  source.cells.forEach((ids, cellIndex) => {
    ids.forEach((id) => {
      for (let component = 0; component < point.components; component += 1) values[cellIndex * point.components + component] += Number(point.values[id * point.components + component] || 0);
    });
    for (let component = 0; component < point.components; component += 1) values[cellIndex * point.components + component] /= Math.max(1, ids.length);
  });
  return { values, components: point.components, count: source.cells.length };
}

function makeVolumeData(dataset, fieldName) {
  const centers = cellCenters(dataset);
  const valuesMeta = cellValues(dataset, fieldName);
  if (!centers.length || !valuesMeta) return null;
  const coordinateKey = (value) => Number(value.toPrecision(9));
  const axes = [0, 1, 2].map((axis) => [...new Set(centers.map((center) => coordinateKey(center[axis])))].sort((a, b) => a - b));
  const dimensions = axes.map((axis) => axis.length);
  const completeGrid = dimensions.every((size) => size > 0) && dimensions.reduce((a, b) => a * b, 1) === centers.length;
  const image = vtkImageData.newInstance();
  if (completeGrid) {
    const spacing = axes.map((axis) => axis.length > 1 ? axis[1] - axis[0] : 1);
    const uniform = axes.every((axis, axisIndex) => axis.every((value, index) => index === 0 || Math.abs(value - axis[0] - index * spacing[axisIndex]) < Math.max(1e-8, Math.abs(spacing[axisIndex]) * 1e-5)));
    if (uniform) {
      image.setDimensions(...dimensions);
      image.setOrigin(axes.map((axis) => axis[0]));
      image.setSpacing(spacing);
      const scalarValues = new Float32Array(dimensions.reduce((a, b) => a * b, 1) * valuesMeta.components);
      centers.forEach((center, cellIndex) => {
        const ix = axes[0].indexOf(coordinateKey(center[0]));
        const iy = axes[1].indexOf(coordinateKey(center[1]));
        const iz = axes[2].indexOf(coordinateKey(center[2]));
        const offset = (ix + dimensions[0] * (iy + dimensions[1] * iz)) * valuesMeta.components;
        for (let component = 0; component < valuesMeta.components; component += 1) scalarValues[offset + component] = Number(valuesMeta.values[cellIndex * valuesMeta.components + component] || 0);
      });
      image.getPointData().setScalars(vtkDataArray.newInstance({ name: fieldName, numberOfComponents: valuesMeta.components, values: scalarValues }));
      return { dataset: image, mode: 'volume', cells: centers.length };
    }
  }
  // Irregular grids retain all cell centers in a point-cloud preview. This keeps
  // large and mixed meshes inspectable without inventing a voxelization.
  const points = vtkPoints.newInstance({ numberOfComponents: 3 });
  points.setData(new Float32Array(centers.flat()), 3);
  const verts = vtkCellArray.newInstance();
  centers.forEach((_, index) => verts.insertNextCell([index]));
  const cloud = vtkPolyData.newInstance();
  cloud.setPoints(points); cloud.setVerts(verts);
  cloud.getPointData().addArray(vtkDataArray.newInstance({ name: fieldName, numberOfComponents: valuesMeta.components, values: new Float32Array(valuesMeta.values) }));
  return { dataset: cloud, mode: 'cell-center', cells: centers.length };
}

function ensureSlicePointField(dataset, fieldName) {
  const existing = dataset.getPointData().getArrayByName(fieldName);
  if (existing) return fieldName;
  const meta = cellValues(dataset, fieldName);
  const source = getSource(dataset);
  if (!meta || !source) return null;
  const values = new Array(source.points.length / 3 * meta.components).fill(0);
  const counts = new Array(source.points.length / 3).fill(0);
  source.cells.forEach((ids, cellIndex) => ids.forEach((id) => {
    counts[id] += 1;
    for (let component = 0; component < meta.components; component += 1) values[id * meta.components + component] += Number(meta.values[cellIndex * meta.components + component] || 0);
  }));
  counts.forEach((count, id) => { for (let component = 0; component < meta.components; component += 1) values[id * meta.components + component] /= Math.max(1, count); });
  const name = `__sculta_slice_${fieldName}`;
  dataset.getPointData().addArray(vtkDataArray.newInstance({ name, numberOfComponents: meta.components, values: new Float32Array(values) }));
  return name;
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

function setSliceField(dataset, name) {
  const pointName = ensureSlicePointField(dataset, name);
  if (!pointName) return false;
  const found = getArray(dataset, pointName);
  const cut = state.cutter.getOutputData();
  if (!cut || !found.array) return false;
  state.sliceMapper.setInputData(cut);
  state.sliceMapper.setScalarModeToUsePointFieldData();
  state.sliceMapper.setColorByArrayName(pointName);
  state.sliceMapper.setScalarVisibility(true);
  const [min, max] = getRange(found.array);
  state.lut.setMappingRange(min, Math.abs(max - min) < 1e-15 ? min + 1 : max);
  state.sliceMapper.setScalarRange(min, Math.abs(max - min) < 1e-15 ? min + 1 : max);
  state.lut.modified();
  return true;
}

function updateSlice(dataset) {
  const bounds = dataset.getPoints?.().getBounds?.() || [0, 1, 0, 1, 0, 1];
  const axis = dom.sliceAxis.value || 'x';
  const axisIndex = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const min = bounds[axisIndex * 2];
  const max = bounds[axisIndex * 2 + 1];
  const value = min + Number(dom.slicePosition.value || 0.5) * (max - min);
  const origin = [0.5 * (bounds[0] + bounds[1]), 0.5 * (bounds[2] + bounds[3]), 0.5 * (bounds[4] + bounds[5])];
  origin[axisIndex] = value;
  const normal = [0, 0, 0]; normal[axisIndex] = 1;
  state.slicePlane.setOrigin(origin); state.slicePlane.setNormal(normal);
  state.cutter.setInputData(dataset); state.cutter.update();
  state.sliceActor.setVisibility(setSliceField(dataset, state.fieldName));
  dom.sliceLabel.textContent = `${axis.toUpperCase()}=${value.toPrecision(6)}`;
}

function updateVolume(dataset) {
  const result = makeVolumeData(dataset, state.fieldName);
  state.volumeActor.setVisibility(false);
  state.volumePreviewActor.setVisibility(false);
  if (!result) {
    dom.sliceLabel.textContent = 'Volume unavailable for this field';
    return;
  }
  if (result.mode === 'volume') {
    state.volumeMapper.setInputData(result.dataset);
    const array = result.dataset.getPointData().getArrayByName(state.fieldName);
    const [min, max] = getRange(array);
    state.lut.setMappingRange(min, Math.abs(max - min) < 1e-15 ? min + 1 : max);
    state.volumeProperty.setRGBTransferFunction(0, state.lut);
    const opacity = vtkPiecewiseFunction.newInstance();
    opacity.addPoint(min, 0.03); opacity.addPoint(min + (max - min) * 0.35, 0.18); opacity.addPoint(max, 0.75);
    state.volumeProperty.setScalarOpacity(0, opacity);
    state.volumeProperty.setScalarOpacityUnitDistance(0, Math.max(0.01, Math.abs(result.dataset.getSpacing?.()[0] || 1)));
    state.volumeActor.setVisibility(true);
    dom.sliceLabel.textContent = `Structured volume · ${result.cells.toLocaleString()} cells`;
  } else {
    state.volumePreviewMapper.setInputData(result.dataset);
    state.volumePreviewMapper.setScalarModeToUsePointFieldData();
    state.volumePreviewMapper.setColorByArrayName(state.fieldName);
    state.volumePreviewMapper.setScalarVisibility(true);
    state.volumePreviewActor.setVisibility(true);
    dom.sliceLabel.textContent = `Cell-center volume preview · ${result.cells.toLocaleString()} cells`;
  }
}

function resetReviewCamera() {
  const renderer = state.render.getRenderer();
  // vtk.js resolves mapper bounds lazily, so render once before measuring the
  // visible props. An oblique view keeps long axial models readable instead of
  // reducing them to a small cross-section when the default view looks down Z.
  state.render.getRenderWindow().render();
  renderer.resetCamera();
  const bounds = renderer.computeVisiblePropBounds?.();
  if (!bounds || bounds.length !== 6 || bounds[0] >= bounds[1] || bounds[2] >= bounds[3] || bounds[4] >= bounds[5]) return;
  const center = [
    0.5 * (bounds[0] + bounds[1]),
    0.5 * (bounds[2] + bounds[3]),
    0.5 * (bounds[4] + bounds[5]),
  ];
  const extent = Math.max(bounds[1] - bounds[0], bounds[3] - bounds[2], bounds[5] - bounds[4]);
  const camera = renderer.getActiveCamera();
  camera.setFocalPoint(...center);
  camera.setPosition(center[0] + 1.2 * extent, center[1] + 1.2 * extent, center[2] + 1.2 * extent);
  camera.setViewUp(0, 0, 1);
  renderer.resetCameraClippingRange();
}

function updateView(dataset) {
  const mode = dom.viewMode.value;
  state.actor.setVisibility(mode === 'surface');
  state.sliceActor.setVisibility(false);
  state.volumeActor.setVisibility(false);
  state.volumePreviewActor.setVisibility(false);
  if (mode === 'slice') updateSlice(dataset);
  if (mode === 'volume') updateVolume(dataset);
  if (mode === 'surface') dom.sliceLabel.textContent = 'Boundary surface';
  resetReviewCamera();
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
  updateView(dataset);
  state.render.getRenderWindow().render();
}

async function loadFrame() {
  const run = currentRun();
  const frame = currentFrame();
  if (!run || !frame) return;
  const serial = ++state.loadSerial;
  setStatus(`Loading ${run.name} frame ${state.frameIndex + 1}/${run.frames.length}…`);
  let dataset = state.frameCache.get(frame.url);
  if (!dataset) {
    dataset = await loadDataSet(frame.url);
    state.frameCache.set(frame.url, dataset);
    while (state.frameCache.size > 3) state.frameCache.delete(state.frameCache.keys().next().value);
  }
  if (serial !== state.loadSerial) return;
  const fields = frameFields(run);
  if (!state.fieldName || !fields.includes(state.fieldName)) state.fieldName = fields[0] || '';
  renderFrame(dataset, frame);
  const points = dataset.getPoints?.().getNumberOfPoints?.() || 0;
  const cells = dataset.getNumberOfCells?.() || 0;
  const threshold = Number(state.manifest?.large_mesh_threshold || 250000);
  const suffix = points > threshold || cells > threshold ? ` · large mesh ${points.toLocaleString()} points/${cells.toLocaleString()} cells, lazy cache active` : '';
  setStatus(`Loaded ${run.name} at ${(Number(frame.time_s || 0) * 1000).toFixed(6)} ms${suffix}`);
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
  state.slicePlane = vtkPlane.newInstance();
  state.cutter = vtkCutter.newInstance();
  state.cutter.setCutFunction(state.slicePlane);
  state.sliceMapper = vtkMapper.newInstance();
  state.sliceMapper.setLookupTable(state.lut);
  state.sliceMapper.setUseLookupTableScalarRange(true);
  state.sliceActor = vtkActor.newInstance();
  state.sliceActor.setMapper(state.sliceMapper);
  state.sliceActor.getProperty().setLineWidth(2);
  renderer.addActor(state.sliceActor);
  state.volumeMapper = vtkVolumeMapper.newInstance();
  state.volumeProperty = vtkVolumeProperty.newInstance();
  state.volumeProperty.setInterpolationTypeToLinear();
  state.volumeActor = vtkVolume.newInstance();
  state.volumeActor.setMapper(state.volumeMapper);
  state.volumeActor.setProperty(state.volumeProperty);
  renderer.addVolume(state.volumeActor);
  state.volumePreviewMapper = vtkMapper.newInstance();
  state.volumePreviewMapper.setLookupTable(state.lut);
  state.volumePreviewMapper.setUseLookupTableScalarRange(true);
  state.volumePreviewActor = vtkActor.newInstance();
  state.volumePreviewActor.setMapper(state.volumePreviewMapper);
  state.volumePreviewActor.getProperty().setPointSize(5);
  renderer.addActor(state.volumePreviewActor);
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
dom.viewMode.addEventListener('change', () => { if (state.dataset) { updateView(state.dataset); state.render.getRenderWindow().render(); } });
dom.sliceAxis.addEventListener('change', () => { if (state.dataset && dom.viewMode.value === 'slice') { updateSlice(state.dataset); state.render.getRenderWindow().render(); } });
dom.slicePosition.addEventListener('input', () => { if (state.dataset && dom.viewMode.value === 'slice') { updateSlice(state.dataset); state.render.getRenderWindow().render(); } });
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
