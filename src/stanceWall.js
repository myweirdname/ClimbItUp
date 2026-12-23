// Step 1, building step 2: the wall as plain data. A wall shape (wallShape.js, hallShape.js) consists of functions, and those cannot be sent to a worker or stored.
//   wallData(shape, id) → { id, blocks } or { id, plane }        openWall(data) → a shape again, bit for bit the same numbers for the hall
import { Vector3 } from './three.js';
import { planeShape } from './wallShape.js';
import { unionShape } from './hall/hallShape.js';

const arr = (v) => [v.x, v.y, v.z], isV = (o) => 'x' in o && 'y' in o && 'z' in o && Object.keys(o).length === 3;
const revive = (o) => (Array.isArray(o) ? o.map(revive) : o && typeof o === 'object' ? (isV(o) ? new Vector3(o.x, o.y, o.z) : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, revive(v)]))) : o);

export function wallData(shape, id) {
  if (shape.blocks) return { id, blocks: structuredClone(shape.blocks) };
  return { id, plane: shape.o ? { o: arr(shape.o), n: arr(shape.n) } : { o: [0, 0, 0], n: [0, 0, 1] } }; // (no point and normal: the natural wall, plane z = 0)
}
export function openWall({ id, blocks, plane }) {
  if (blocks) return unionShape(revive(blocks), id);
  return planeShape(new Vector3(...plane.o), new Vector3(...plane.n));
}
