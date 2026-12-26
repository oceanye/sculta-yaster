# Sculta build and review requirements

## Core project

- Rust 1.82 or newer with Cargo
- A C11 compiler for the optional native JPEG feature

## Yaster VTK review app

- Node.js 20 or newer and npm
- `npm install` from `review/`
- `@kitware/vtk.js` 38.3.3 and `fflate` 0.8.2 are installed from
  `review/package-lock.json`
- Validation commands are `npm test` and `npm run build` from `review/`

## ParaView cross-check

ParaView 6.2.1 with `pvpython` is optional. It is used to recompute point and
cell counts, bounds, field ranges, and native time values from the same VTK or
VTU frames. ParaView is not required to build Sculta or to run the browser
review prototype.
