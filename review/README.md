# Sculta Yaster Review prototype

This package adds a browser review surface to the Sculta repository for Yaster
legacy VTK and ASCII VTU time series. It uses Sculta as the geometry and review
shell while loading Yaster `Result`/VTK frames with a small browser adapter and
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

The current implementation provides a 3D surface view of legacy ASCII VTK and
ASCII VTU unstructured cells, field selection, native time-step slider,
play/pause, scalar range and probe-history summary. ASCII, inline base64 and
base64-appended uncompressed VTU are accepted. Compressed or raw-appended VTU
and binary VTK are rejected. The viewer extracts the boundary surface of solid
cells for browser rendering. Native VTK/VTU files remain the source of truth.
Boundary-face clicks report the preserved
`ELEMENT_ID` or `native_id` when present. Clipping, section views, result packet
metadata and large-mesh performance tests are next acceptance gates.
