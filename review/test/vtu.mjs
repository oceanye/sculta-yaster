import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { parseVtu } from '../src/legacy_vtk.js';

globalThis.DOMParser = DOMParser;
const fixture = `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian">
<UnstructuredGrid><Piece NumberOfPoints="4" NumberOfCells="1">
<Points><DataArray type="Float32" NumberOfComponents="3" format="ascii">0 0 0 1 0 0 1 1 0 0 1 0</DataArray></Points>
<Cells>
<DataArray type="Int32" Name="connectivity" format="ascii">0 1 2 3</DataArray>
<DataArray type="Int32" Name="offsets" format="ascii">4</DataArray>
<DataArray type="UInt8" Name="types" format="ascii">9</DataArray>
</Cells>
<CellData><DataArray type="Float32" Name="AIR_PRESSURE" format="ascii">101500</DataArray></CellData>
<PointData><DataArray type="Int32" Name="native_id" format="ascii">1 2 3 4</DataArray></PointData>
</Piece></UnstructuredGrid></VTKFile>`;
const data = parseVtu(fixture);
assert.equal(data.getPoints().getNumberOfPoints(), 4);
assert.equal(data.getNumberOfPolys(), 1);
assert.deepEqual(data.getCellData().getArrayByName('AIR_PRESSURE').getRange(), [101500, 101500]);
console.log('ASCII VTU parser smoke passed');
