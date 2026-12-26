import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray.js';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray.js';
import vtkPoints from '@kitware/vtk.js/Common/Core/Points.js';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData.js';
import { decompressSync } from 'fflate';

const CELL_FACES = {
  5: (ids) => [[ids[0], ids[1], ids[2]]],
  8: (ids) => [[ids[0], ids[1], ids[2], ids[3]]],
  9: (ids) => [[ids[0], ids[1], ids[2], ids[3]]],
  10: (ids) => [[ids[0], ids[2], ids[1]], [ids[0], ids[1], ids[3]], [ids[1], ids[2], ids[3]], [ids[2], ids[0], ids[3]]],
  12: (ids) => [[ids[0], ids[1], ids[2], ids[3]], [ids[4], ids[7], ids[6], ids[5]], [ids[0], ids[4], ids[5], ids[1]], [ids[1], ids[5], ids[6], ids[2]], [ids[2], ids[6], ids[7], ids[3]], [ids[4], ids[0], ids[3], ids[7]]],
  13: (ids) => [[ids[0], ids[2], ids[1]], [ids[3], ids[4], ids[5]], [ids[0], ids[1], ids[4], ids[3]], [ids[1], ids[2], ids[5], ids[4]], [ids[2], ids[0], ids[3], ids[5]]],
  14: (ids) => [[ids[0], ids[3], ids[2], ids[1]], [ids[0], ids[1], ids[4]], [ids[1], ids[2], ids[4]], [ids[2], ids[3], ids[4]], [ids[3], ids[0], ids[4]]],
};
const SOURCE_BY_DATASET = new WeakMap();

function buildSurface(points, cells, cellTypes, pointArrays, cellArrays) {
  if (!points.length || !cells.length || cellTypes.length !== cells.length) throw new Error('VTK mesh sections are incomplete');
  const faces = [];
  const faceMap = new Map();
  cells.forEach((ids, cellIndex) => {
    const makeFaces = CELL_FACES[cellTypes[cellIndex]];
    if (!makeFaces) return;
    for (const face of makeFaces(ids)) {
      const key = [...face].sort((a, b) => a - b).join(',');
      const old = faceMap.get(key);
      if (old) old.count += 1;
      else { const entry = { face, cellIndex, count: 1 }; faceMap.set(key, entry); faces.push(entry); }
    }
  });
  const surface = faces.filter((face) => face.count === 1 || face.face.length < 4 || cells[face.cellIndex].length <= 4);
  const vtk = vtkPolyData.newInstance();
  const vtkPointsArray = vtkPoints.newInstance({ numberOfComponents: 3 });
  vtkPointsArray.setData(new Float32Array(points), 3);
  vtk.setPoints(vtkPointsArray);
  const polys = vtkCellArray.newInstance();
  surface.forEach((face) => polys.insertNextCell(face.face));
  vtk.setPolys(polys);
  for (const [name, meta] of pointArrays) vtk.getPointData().addArray(vtkDataArray.newInstance({ name, numberOfComponents: meta.components, values: new Float32Array(meta.values) }));
  for (const [name, meta] of cellArrays) {
    if (meta.count !== cells.length) continue;
    const values = new Float32Array(surface.length * meta.components);
    surface.forEach((face, outputIndex) => {
      const sourceOffset = face.cellIndex * meta.components;
      values.set(meta.values.slice(sourceOffset, sourceOffset + meta.components), outputIndex * meta.components);
    });
    vtk.getCellData().addArray(vtkDataArray.newInstance({ name, numberOfComponents: meta.components, values }));
  }
  // Keep the original unstructured representation for section and volume views.
  // The rendered PolyData remains the boundary surface used by the existing picker.
  SOURCE_BY_DATASET.set(vtk, { points, cells, cellTypes, pointArrays, cellArrays });
  return vtk;
}

function parseLegacyVtk(text) {
  if (!/\bASCII\b/i.test(text)) throw new Error('Only ASCII legacy VTK is supported by the browser adapter');
  const tokens = text.match(/\S+/g) || [];
  let index = 0;
  const next = () => tokens[index++];
  const points = [];
  const cells = [];
  const cellTypes = [];
  const pointArrays = new Map();
  const cellArrays = new Map();
  let active = null;
  const readNumbers = (count) => {
    const values = new Array(count);
    for (let i = 0; i < count; i += 1) values[i] = Number(next());
    return values;
  };
  const readAttribute = (location, count) => {
    const kind = next();
    if (kind === 'SCALARS') {
      const name = next();
      next();
      let components = Number(next());
      if (!Number.isFinite(components)) { components = 1; index -= 1; }
      if (next() === 'LOOKUP_TABLE') next(); else index -= 1;
      const values = readNumbers(count * components);
      (location === 'POINT' ? pointArrays : cellArrays).set(name, { values, components, count });
    } else if (kind === 'VECTORS' || kind === 'NORMALS') {
      const name = next(); next();
      const values = readNumbers(count * 3);
      (location === 'POINT' ? pointArrays : cellArrays).set(name, { values, components: 3, count });
    } else if (kind === 'FIELD') {
      const fields = Number(next());
      for (let i = 0; i < fields; i += 1) {
        const name = next(); const components = Number(next()); const tuples = Number(next()); next();
        const values = readNumbers(components * tuples);
        (location === 'POINT' ? pointArrays : cellArrays).set(name, { values, components, count: tuples });
      }
    } else if (kind === 'COLOR_SCALARS') {
      const name = next(); const components = Number(next());
      const values = readNumbers(count * components);
      (location === 'POINT' ? pointArrays : cellArrays).set(name, { values, components, count });
    } else if (kind === 'LOOKUP_TABLE') {
      next(); readNumbers(count * 4);
    } else {
      throw new Error(`Unsupported legacy VTK attribute ${kind}`);
    }
  };
  while (index < tokens.length) {
    const token = next();
    if (token === 'POINTS') {
      const count = Number(next()); next(); points.push(...readNumbers(count * 3));
    } else if (token === 'CELLS') {
      const count = Number(next()); next();
      for (let i = 0; i < count; i += 1) {
        const n = Number(next()); cells.push(readNumbers(n));
      }
    } else if (token === 'CELL_TYPES') {
      cellTypes.push(...readNumbers(Number(next())));
    } else if (token === 'POINT_DATA') {
      active = { location: 'POINT', count: Number(next()) };
    } else if (token === 'CELL_DATA') {
      active = { location: 'CELL', count: Number(next()) };
    } else if ((token === 'SCALARS' || token === 'VECTORS' || token === 'NORMALS' || token === 'FIELD' || token === 'COLOR_SCALARS' || token === 'LOOKUP_TABLE') && active) {
      index -= 1; readAttribute(active.location, active.count);
    }
  }
  return buildSurface(points, cells, cellTypes, pointArrays, cellArrays);
}

const VTK_TYPES = {
  Int8: { bytes: 1, read: (view, offset, little) => view.getInt8(offset, little) },
  UInt8: { bytes: 1, read: (view, offset, little) => view.getUint8(offset, little) },
  Int16: { bytes: 2, read: (view, offset, little) => view.getInt16(offset, little) },
  UInt16: { bytes: 2, read: (view, offset, little) => view.getUint16(offset, little) },
  Int32: { bytes: 4, read: (view, offset, little) => view.getInt32(offset, little) },
  UInt32: { bytes: 4, read: (view, offset, little) => view.getUint32(offset, little) },
  Int64: { bytes: 8, read: (view, offset, little) => Number(view.getBigInt64(offset, little)) },
  UInt64: { bytes: 8, read: (view, offset, little) => Number(view.getBigUint64(offset, little)) },
  Float32: { bytes: 4, read: (view, offset, little) => view.getFloat32(offset, little) },
  Float64: { bytes: 8, read: (view, offset, little) => view.getFloat64(offset, little) },
};

function decodeBase64(value) {
  const clean = value.replace(/\s+/g, '');
  // ParaView may concatenate separately encoded header and zlib blocks. Each
  // segment can therefore contain padding before the next base64 segment.
  const segments = clean.split(/(?<==)(?=[A-Za-z0-9+/])/g).filter(Boolean);
  const decoded = segments.map((segment) => atob(segment));
  const bytes = new Uint8Array(decoded.reduce((sum, item) => sum + item.length, 0));
  let offset = 0;
  decoded.forEach((raw) => { for (let index = 0; index < raw.length; index += 1) bytes[offset + index] = raw.charCodeAt(index); offset += raw.length; });
  return bytes;
}

function readHeaderValue(view, offset, headerType) {
  return headerType === 'UInt64' ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true);
}

function decompressVtkZlib(bytes, headerType) {
  const wordSize = headerType === 'UInt64' ? 8 : 4;
  const headerWords = 3;
  if (bytes.length < wordSize * headerWords) throw new Error('Compressed VTU payload is missing its block header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blockCount = readHeaderValue(view, 0, headerType);
  const blockSize = readHeaderValue(view, wordSize, headerType);
  const lastBlockSize = readHeaderValue(view, wordSize * 2, headerType);
  if (!Number.isFinite(blockCount) || blockCount < 1 || blockCount > 1000000) throw new Error('Compressed VTU block count is invalid');
  const headerBytes = wordSize * (headerWords + blockCount);
  if (headerBytes > bytes.length) throw new Error('Compressed VTU block header is truncated');
  const outputSize = (blockCount - 1) * blockSize + (lastBlockSize || blockSize);
  const output = new Uint8Array(outputSize);
  let compressedOffset = headerBytes;
  let outputOffset = 0;
  for (let index = 0; index < blockCount; index += 1) {
    const compressedSize = readHeaderValue(view, wordSize * (headerWords + index), headerType);
    if (compressedSize < 1 || compressedOffset + compressedSize > bytes.length) throw new Error('Compressed VTU block is truncated');
    const inflated = decompressSync(bytes.subarray(compressedOffset, compressedOffset + compressedSize));
    const expected = index === blockCount - 1 && lastBlockSize ? lastBlockSize : blockSize;
    if (inflated.length !== expected) throw new Error(`Compressed VTU block ${index} has ${inflated.length} bytes, expected ${expected}`);
    output.set(inflated, outputOffset);
    outputOffset += inflated.length;
    compressedOffset += compressedSize;
  }
  return output;
}

function directText(element) {
  let value = '';
  for (const child of element.childNodes || []) if (child.nodeType === 3) value += child.nodeValue || '';
  return value;
}

function parseVtu(text) {
  if (!/<VTKFile[^>]+type=["']UnstructuredGrid["']/i.test(text)) throw new Error('VTU is not an UnstructuredGrid file');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  const root = xml.documentElement;
  const byteOrder = (root.getAttribute('byte_order') || 'LittleEndian').toLowerCase() === 'littleendian';
  const headerType = root.getAttribute('header_type') || 'UInt32';
  if (headerType !== 'UInt32' && headerType !== 'UInt64') throw new Error(`VTU header_type ${headerType} is not supported by the browser adapter`);
  const compressor = root.getAttribute('compressor') || '';
  if (compressor && compressor !== 'vtkZLibDataCompressor') throw new Error(`VTU compressor ${compressor} is not supported by the browser adapter`);
  let appended = null;
  let appendedEncoded = null;
  const appendedElement = root.querySelector('AppendedData');
  if (appendedElement) {
    if ((appendedElement.getAttribute('encoding') || 'base64').toLowerCase() !== 'base64') throw new Error('Raw appended VTU is not supported by the browser adapter');
    appendedEncoded = (appendedElement.textContent || '').replace(/^\s*_/, '').replace(/\s+/g, '');
    appended = decodeBase64(appendedEncoded);
  }
  const parseArray = (element) => {
    const type = VTK_TYPES[element.getAttribute('type') || 'Float32'];
    if (!type) throw new Error(`VTU data type ${element.getAttribute('type')} is not supported`);
    const format = (element.getAttribute('format') || 'ascii').toLowerCase();
    let values;
    if (format === 'ascii') {
      values = directText(element).trim().split(/\s+/).filter(Boolean).map(Number);
    } else {
      let bytes;
      if (format === 'binary') bytes = decodeBase64(directText(element));
      else if (format === 'appended') {
        if (!appended) throw new Error('VTU appended DataArray has no AppendedData block');
        const offset = Number(element.getAttribute('offset'));
        const appendedLength = appendedEncoded ? appendedEncoded.length : appended.length;
        if (!Number.isInteger(offset) || offset < 0 || offset >= appendedLength) throw new Error('Invalid VTU appended offset');
        const offsets = [...piece.querySelectorAll('DataArray[format="appended"]')]
          .map((item) => Number(item.getAttribute('offset')))
          .filter((item) => Number.isInteger(item) && item >= offset)
          .sort((a, b) => a - b);
        const next = offsets.find((item) => item > offset);
        if (compressor) {
          // Compressed appended arrays contain the VTK zlib block header directly.
          // The next offset is available from the XML, so slice that exact range.
          bytes = appendedEncoded
            ? decodeBase64(appendedEncoded.substring(offset, next === undefined ? appendedEncoded.length : next))
            : appended.subarray(offset, next === undefined ? appended.length : next);
        } else {
          if (appendedEncoded) {
            bytes = decodeBase64(appendedEncoded.substring(offset, next === undefined ? appendedEncoded.length : next));
          } else {
            const length = new DataView(appended.buffer, appended.byteOffset + offset, 4).getUint32(0, byteOrder);
            bytes = appended.subarray(offset + 4, offset + 4 + length);
          }
        }
      } else throw new Error(`VTU DataArray format ${format} is not supported`);
      const payload = compressor ? decompressVtkZlib(bytes, headerType) : (() => {
        const headerBytes = headerType === 'UInt64' ? 8 : 4;
        if (bytes.length < headerBytes) throw new Error('VTU binary DataArray is missing its length prefix');
        const headerView = new DataView(bytes.buffer, bytes.byteOffset, headerBytes);
        const length = headerType === 'UInt64' ? Number(headerView.getBigUint64(0, byteOrder)) : headerView.getUint32(0, byteOrder);
        if (length > bytes.length - headerBytes) throw new Error('VTU binary DataArray length exceeds payload');
        return bytes.subarray(headerBytes, headerBytes + length);
      })();
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      values = [];
      for (let offset = 0; offset + type.bytes <= payload.byteLength; offset += type.bytes) values.push(type.read(view, offset, byteOrder));
    }
    const components = Number(element.getAttribute('NumberOfComponents') || 1);
    return { values, components, count: values.length / components };
  };
  const piece = xml.querySelector('UnstructuredGrid > Piece') || xml.querySelector('Piece');
  if (!piece) throw new Error('VTU Piece is missing');
  const pointsElement = piece.querySelector('Points > DataArray');
  const pointsMeta = pointsElement && parseArray(pointsElement);
  const points = pointsMeta?.values || [];
  const cellBlock = piece.querySelector('Cells');
  const connectivity = cellBlock?.querySelector('DataArray[Name="connectivity"]');
  const offsets = cellBlock?.querySelector('DataArray[Name="offsets"]');
  const types = cellBlock?.querySelector('DataArray[Name="types"]');
  if (!connectivity || !offsets || !types) throw new Error('VTU Cells connectivity, offsets or types are missing');
  const connectivityValues = parseArray(connectivity).values;
  const offsetsValues = parseArray(offsets).values;
  const cellTypes = parseArray(types).values;
  const cells = [];
  let start = 0;
  for (const end of offsetsValues) { cells.push(connectivityValues.slice(start, end)); start = end; }
  const readDataArrays = (selector) => {
    const result = new Map();
    const parent = piece.querySelector(selector);
    if (!parent) return result;
    for (const element of parent.querySelectorAll(':scope > DataArray')) {
      const name = element.getAttribute('Name');
      if (!name) continue;
      result.set(name, parseArray(element));
    }
    return result;
  };
  return buildSurface(points, cells, cellTypes, readDataArrays('PointData'), readDataArrays('CellData'));
}

function getSource(dataset) { return SOURCE_BY_DATASET.get(dataset) || null; }

export { parseLegacyVtk, parseVtu, getSource };
