import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { parseVtu } from '../src/legacy_vtk.js';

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
console.log('ASCII and inline-base64 VTU parser smoke passed');
