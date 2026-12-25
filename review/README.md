# Sculta Yaster Review prototype

This package adds a browser review surface to the Sculta repository for Yaster
legacy VTK time series. It uses Sculta as the geometry and review shell while
loading Yaster `Result`/VTK frames with a small ASCII legacy VTK adapter and
`@kitware/vtk.js`.

## Bundle contract

The app reads `?manifest=/path/to/sculta-vtk-manifest.json`. The manifest contains
`runs`, each with `name` and `frames`. A frame has a relative `url`, a native
`time_s` value, and optional `fields` entries. Optional `history.series` stores
probe series as `{name, points:[{time_s, value}]}`. The viewer preserves the
native frame order and field names. It does not interpolate solver output.

Example frame entry

```json
{
  "name": "screen",
  "frames": [
    {"url": "runs/screen/caseA001.vtk", "time_s": 0.0,
     "fields": [{"name": "3DELEM_Pressure", "association": "CELL"}]}
  ]
}
```

## Development

```powershell
npm install
npm run dev -- --host 127.0.0.1
npm run build
```

The current implementation provides a 3D surface view of legacy ASCII VTK
unstructured cells, field selection, native time-step slider, play/pause,
scalar range and probe-history summary. It deliberately rejects binary VTK and
VTU until the adapter is extended, and currently extracts the boundary surface
of solid cells for browser rendering. Native VTK files remain the source of
truth. Clipping, section views, native-ID picking, result packet metadata and
large-mesh performance tests are next acceptance gates.
