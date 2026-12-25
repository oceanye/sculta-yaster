import assert from 'node:assert/strict';
import { parseLegacyVtk } from '../src/legacy_vtk.js';

const fixture = `# vtk DataFile Version 3.0
fixture
ASCII
DATASET UNSTRUCTURED_GRID
FIELD FieldData 1
TIME 1 1 double
0.002
POINTS 8 float
0 0 0  1 0 0  1 1 0  0 1 0  0 0 1  1 0 1  1 1 1  0 1 1
CELLS 1 9
8 0 1 2 3 4 5 6 7
CELL_TYPES 1
12
CELL_DATA 1
SCALARS AIR_PRESSURE float 1
LOOKUP_TABLE default
101500
`;
const data = parseLegacyVtk(fixture);
assert.equal(data.getPoints().getNumberOfPoints(), 8);
assert.equal(data.getNumberOfPolys(), 6);
assert.deepEqual(data.getCellData().getArrayByName('AIR_PRESSURE').getRange(), [101500, 101500]);
console.log('legacy VTK parser smoke passed');

