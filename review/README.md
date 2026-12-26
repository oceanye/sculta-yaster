# Sculta Yaster Review prototype

This package adds a browser review surface to the Sculta repository for Yaster
legacy VTK and VTU time series. It uses Sculta as the geometry and review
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

The current implementation provides a 3D boundary surface view, a plane slice,
and a volume view. Regular cell-center grids use vtk.js volume ray casting.
Irregular or mixed meshes use an explicit cell-center volume preview so no
voxel values are invented. Field selection, native time-step slider,
play/pause, scalar range, probe-history summary, and native-ID picking are
available in every frame. ASCII, inline base64, base64-appended, and
`vtkZLibDataCompressor` VTU are accepted, including UInt64 headers and Int64
connectivity. Raw-appended VTU and binary legacy VTK remain rejected because
the browser adapter has no safe streaming path for those encodings. Native
VTK/VTU files remain the source of truth.

The manifest supports `frame_stride` and `max_frames` for an explicit review
sample. The viewer loads frames lazily and keeps a three-frame cache. It never
decimates fields or cells silently, and records source versus selected frame
counts in `run.sampling`. Large-mesh status is reported in the UI. Boundary
surface cuts are derived from the supplied surface representation. A volume
view is a review rendering of cell values and should be cross-checked against
ParaView for final acceptance.
