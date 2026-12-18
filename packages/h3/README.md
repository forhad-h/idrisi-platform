# @idrisi/h3

H3 hexagonal indexing helpers shared by `apps/api` and `apps/worker`, built on
[`h3-js`](https://github.com/uber/h3-js) 4.x.

**Status:** complete, [Plan 01](../../design/build-roadmap.md#plan-01--h3-indexing-utility-packagesh3).

## Why a wrapper

`h3-js` is already small. This package exists so every service indexes the
same way, with the same defaults and the same failure behaviour:

- **One default resolution** (7) for track indexing, defined once.
- **Named coordinates.** Points are `{ lat, lon }` objects. Boundaries are
  GeoJSON (`[lon, lat]`, closed, counter-clockwise). No bare tuples whose
  order is easy to swap.
- **Validated input.** Out-of-range coordinates, invalid cells, bad
  resolutions or a negative `k` throw `H3InputError` (a `RangeError`)
  instead of returning a wrong-but-plausible cell.
- **Database-ready.** `cellToBigInt` / `bigIntToCell` convert to and from the
  `tracks.h3_cell BIGINT` column (README §8). H3 keeps the top bit of every
  index at 0, so cells always fit a signed `BIGINT`.

## Usage

```ts
import {
  latLngToCell,
  cellToLatLng,
  cellToBoundary,
  kRing,
  compactCells,
  uncompactCells,
  cellToBigInt,
} from "@idrisi/h3";

const cell = latLngToCell(40.7128, -74.006); // "872a1072cffffff" (resolution 7)
const fine = latLngToCell(40.7128, -74.006, 9); // "892a1072893ffff"

cellToLatLng(cell); // { lat: 40.723…, lon: -74.001… }  (the cell's center)
cellToBoundary(cell); // { type: "Polygon", coordinates: [[[lon, lat], …, first]] }

const nearby = kRing(cell, 2); // 19 cells: the cell plus two rings around it

const covering = compactCells(nearby); // 13 cells: complete sibling sets merged into parents
uncompactCells(covering, 7); // back to the 19 resolution-7 cells

cellToBigInt(cell); // 608725951840255999n, the value stored in tracks.h3_cell
```

| Function                            | Returns                                                     |
| ----------------------------------- | ----------------------------------------------------------- |
| `latLngToCell(lat, lon, res = 7)`   | The cell containing the point.                              |
| `cellToLatLng(cell)`                | The cell's center as `{ lat, lon }`.                        |
| `cellToBoundary(cell)`              | The cell's outline as a closed GeoJSON `Polygon`.           |
| `kRing(cell, k)`                    | Every cell within `k` steps, origin included.               |
| `compactCells(cells)`               | The smallest mixed-resolution set covering the same area.   |
| `uncompactCells(cells, res)`        | Every descendant at `res`; the inverse of `compactCells`.   |
| `cellToBigInt` / `bigIntToCell`     | Lossless conversion to and from the `BIGINT` column.        |
| `isValidCell(x)` / `getResolution`  | Checks; `isValidCell` never throws.                         |
| `DEFAULT_RESOLUTION`, `H3InputError` | The default (7) and the error every helper throws on bad input. |

### Things to know

- **`kRing` size.** Away from the 12 pentagons per resolution, `kRing(cell, k)`
  has `3k² + 3k + 1` cells (1, 7, 19, 37, …). Within `k` steps of a
  pentagon it has fewer.
- **Pentagons.** Their boundaries have more than 7 positions; code must not
  assume six vertices.
- **Antimeridian.** A cell that straddles ±180° keeps its raw longitudes, so
  its polygon jumps across the map. Split it before rendering with a library
  that does not handle that.
- **Compaction input** must share one resolution; `uncompactCells` rejects a
  target finer cells cannot reach.

## Resolution guide

Averages from H3; real cells vary by up to about 2× in area with latitude.

| Res | Avg hexagon area | Avg edge length | Typical use here                                     |
| --: | ---------------: | --------------: | ---------------------------------------------------- |
|   0 |    4,357,449 km² |        1,281 km | Continent-scale rollups                              |
|   2 |       86,802 km² |          183 km | Country / sea-region heatmaps                        |
|   4 |        1,770 km² |           26 km | Regional density (HexagonLayer at low zoom)          |
|   5 |          253 km² |          9.9 km | Metro-area rollups, coarse geofence prefilter        |
|   6 |           36 km² |          3.7 km | City-district heatmaps                               |
| **7** |     **5.16 km²** |     **1.41 km** | **Default: `tracks.h3_cell`, proximity, geofences** |
|   8 |         0.74 km² |           531 m | Neighbourhood-scale analysis                         |
|   9 |        0.105 km² |           201 m | Port berths, airport aprons                          |
|  10 |       15,048 m²  |            76 m | Building / vessel scale                              |
|  12 |          307 m²  |            11 m | Rarely needed; near GPS precision                    |
|  15 |          0.9 m²  |           0.6 m | Finest H3 resolution; not used                       |

Rule of thumb: each step finer divides area by about 7 and edge length by
about √7 ≈ 2.65.

## Consuming the package

`@idrisi/h3` is a source-only workspace package: its `exports` point at
`src/index.ts`, so `tsc`, Vitest and (later) Next.js read the TypeScript
directly and there is no build step. Plain `node` can also load it on
Node 22.18+, where type stripping is on by default. Plan 04 decides how the
API and worker are bundled for their containers.

## Tests

```sh
pnpm -F @idrisi/h3 test
```

The suite checks golden fixtures (the worked example from the H3 docs plus
recorded cells around the globe, including the antimeridian and near the
pole), round-trips, `kRing` sizes, GeoJSON shape and winding,
compact/uncompact inversion, the `BIGINT` conversion and input validation.
`apps/api` and `apps/worker` each carry a small test importing the package,
which proves the workspace link at typecheck and at runtime.
