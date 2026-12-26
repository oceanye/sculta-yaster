import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { parseVtu } from '../src/legacy_vtk.js';
import { zlibSync } from 'fflate';

globalThis.DOMParser = DOMParser;

function encoded(values, type) {
  const bytes = type === 'Float32' ? 4 : type === 'Int32' ? 4 : 1;
  const body = Buffer.alloc(values.length * bytes);
  values.forEach((value, index) => {
    if (type === 'Float32') body.writeFloatLE(value, index * bytes);
    else if (type === 'Int32') body.writeInt32LE(value, index * bytes);
    else body.writeUInt8(value, index * bytes);
  });
  const length = Buffer.alloc(4); length.writeUInt32LE(body.length, 0);
  return Buffer.concat([length, body]).toString('base64');
}

function compressedEncoded(values, type, blockSize = 1024) {
  const bytes = type === 'Float32' ? 4 : type === 'Int32' ? 4 : 1;
  const body = Buffer.alloc(values.length * bytes);
  values.forEach((value, index) => {
    if (type === 'Float32') body.writeFloatLE(value, index * bytes);
    else if (type === 'Int32') body.writeInt32LE(value, index * bytes);
    else body.writeUInt8(value, index * bytes);
  });
  const blocks = [];
  for (let offset = 0; offset < body.length; offset += blockSize) {
    blocks.push(zlibSync(body.subarray(offset, Math.min(offset + blockSize, body.length))));
  }
  const header = Buffer.alloc(12 + blocks.length * 4);
  header.writeUInt32LE(blocks.length, 0);
  header.writeUInt32LE(blockSize, 4);
  header.writeUInt32LE(body.length % blockSize || blockSize, 8);
  blocks.forEach((block, index) => header.writeUInt32LE(block.length, 12 + index * 4));
  return Buffer.concat([header, ...blocks]).toString('base64');
}

function compressedBytes(values, type, blockSize = 1024) {
  return Buffer.from(compressedEncoded(values, type, blockSize), 'base64');
}

const ascii = `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian">
<UnstructuredGrid><Piece NumberOfPoints="4" NumberOfCells="1">
<Points><DataArray type="Float32" NumberOfComponents="3" format="ascii">0 0 0 1 0 0 1 1 0 0 1 0</DataArray></Points>
<Cells><DataArray type="Int32" Name="connectivity" format="ascii">0 1 2 3</DataArray><DataArray type="Int32" Name="offsets" format="ascii">4</DataArray><DataArray type="UInt8" Name="types" format="ascii">9</DataArray></Cells>
<CellData><DataArray type="Float32" Name="AIR_PRESSURE" format="ascii">101500</DataArray></CellData>
<PointData><DataArray type="Int32" Name="native_id" format="ascii">1 2 3 4</DataArray></PointData>
</Piece></UnstructuredGrid></VTKFile>`;
const data = parseVtu(ascii);
assert.equal(data.getPoints().getNumberOfPoints(), 4);
assert.equal(data.getNumberOfPolys(), 1);
assert.deepEqual(data.getCellData().getArrayByName('AIR_PRESSURE').getRange(), [101500, 101500]);

const binary = `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian" header_type="UInt32">
<UnstructuredGrid><Piece NumberOfPoints="4" NumberOfCells="1">
<Points><DataArray type="Float32" NumberOfComponents="3" format="binary">${encoded([0,0,0,1,0,0,1,1,0,0,1,0], 'Float32')}</DataArray></Points>
<Cells><DataArray type="Int32" Name="connectivity" format="binary">${encoded([0,1,2,3], 'Int32')}</DataArray><DataArray type="Int32" Name="offsets" format="binary">${encoded([4], 'Int32')}</DataArray><DataArray type="UInt8" Name="types" format="binary">${encoded([9], 'UInt8')}</DataArray></Cells>
<CellData><DataArray type="Float32" Name="AIR_PRESSURE" format="binary">${encoded([101500], 'Float32')}</DataArray></CellData>
</Piece></UnstructuredGrid></VTKFile>`;
const binaryData = parseVtu(binary);
assert.equal(binaryData.getPoints().getNumberOfPoints(), 4);
assert.deepEqual(binaryData.getCellData().getArrayByName('AIR_PRESSURE').getRange(), [101500, 101500]);

const compressed = `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian" header_type="UInt32" compressor="vtkZLibDataCompressor">
<UnstructuredGrid><Piece NumberOfPoints="4" NumberOfCells="1">
<Points><DataArray type="Float32" NumberOfComponents="3" format="binary">${compressedEncoded([0,0,0,1,0,0,1,1,0,0,1,0], 'Float32')}</DataArray></Points>
<Cells><DataArray type="Int32" Name="connectivity" format="binary">${compressedEncoded([0,1,2,3], 'Int32')}</DataArray><DataArray type="Int32" Name="offsets" format="binary">${compressedEncoded([4], 'Int32')}</DataArray><DataArray type="UInt8" Name="types" format="binary">${compressedEncoded([9], 'UInt8')}</DataArray></Cells>
<CellData><DataArray type="Float32" Name="AIR_PRESSURE" format="binary">${compressedEncoded([101500], 'Float32')}</DataArray></CellData>
</Piece></UnstructuredGrid></VTKFile>`;
const compressedData = parseVtu(compressed);
assert.equal(compressedData.getPoints().getNumberOfPoints(), 4);
assert.deepEqual(compressedData.getCellData().getArrayByName('AIR_PRESSURE').getRange(), [101500, 101500]);

const appendedChunks = [
  compressedBytes([0,0,0,1,0,0,1,1,0,0,1,0], 'Float32'),
  compressedBytes([0,1,2,3], 'Int32'),
  compressedBytes([4], 'Int32'),
  compressedBytes([9], 'UInt8'),
  compressedBytes([101500], 'Float32'),
].map((chunk) => chunk.toString('base64'));
const appendedOffsets = [];
let appendedOffset = 0;
for (const chunk of appendedChunks) { appendedOffsets.push(appendedOffset); appendedOffset += chunk.length; }
const appended = `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian" header_type="UInt32" compressor="vtkZLibDataCompressor">
<UnstructuredGrid><Piece NumberOfPoints="4" NumberOfCells="1">
<Points><DataArray type="Float32" NumberOfComponents="3" format="appended" offset="${appendedOffsets[0]}" /></Points>
<Cells><DataArray type="Int32" Name="connectivity" format="appended" offset="${appendedOffsets[1]}" /><DataArray type="Int32" Name="offsets" format="appended" offset="${appendedOffsets[2]}" /><DataArray type="UInt8" Name="types" format="appended" offset="${appendedOffsets[3]}" /></Cells>
<CellData><DataArray type="Float32" Name="AIR_PRESSURE" format="appended" offset="${appendedOffsets[4]}" /></CellData>
</Piece></UnstructuredGrid><AppendedData encoding="base64">_${appendedChunks.join('')}</AppendedData></VTKFile>`;
const appendedData = parseVtu(appended);
assert.equal(appendedData.getPoints().getNumberOfPoints(), 4);
assert.deepEqual(appendedData.getCellData().getArrayByName('AIR_PRESSURE').getRange(), [101500, 101500]);
console.log('ASCII, inline-base64 and zlib-compressed VTU parser smoke passed');
