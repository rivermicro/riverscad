// Measures shapes. Two engines may divide the same shape into different triangles, so
// they are judged by what they measure.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function boundsOf(points) {
  const min = points[0].map(() => Infinity);
  const max = points[0].map(() => -Infinity);
  for (const p of points) {
    p.forEach((v, k) => {
      min[k] = Math.min(min[k], v);
      max[k] = Math.max(max[k], v);
    });
  }
  return { min, max };
}

/** Measures a mesh as parseOff() returns it. */
export function measureMesh({ positions, indices }) {
  if (!indices.length) return undefined;
  const point = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const parent = Int32Array.from({ length: positions.length / 3 }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  // Every edge of a closed surface is used once in each direction.
  const edges = new Map();
  const used = [];
  let volume = 0;
  let area = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [indices[t], indices[t + 1], indices[t + 2]];
    const [a, b, c] = corners.map(point);
    used.push(a, b, c);
    volume += dot(a, cross(b, c)) / 6;
    const normal = cross(sub(b, a), sub(c, a));
    area += Math.sqrt(dot(normal, normal)) / 2;
    corners.forEach((from, k) => {
      const to = corners[(k + 1) % 3];
      parent[find(from)] = find(to);
      const key = from < to ? `${from} ${to}` : `${to} ${from}`;
      edges.set(key, (edges.get(key) ?? 0) + (from < to ? 1 : -1));
    });
  }
  const parts = new Set(Array.from(indices, find)).size;
  const closed = [...edges.values()].every((n) => n === 0);
  return { kind: '3D', ...boundsOf(used), volume, area, parts, closed };
}

/** Measures the outlines in an SVG file written by the engine. */
export function measureSvg(svg) {
  const outlines = Array.from(svg.matchAll(/\bd="([^"]*)"/g), (m) => m[1])
    .flatMap((d) => d.split(/[Mm]/).slice(1))
    .map((part) => Array.from(part.matchAll(/(-?[\d.]+(?:e[-+]?\d+)?),(-?[\d.]+(?:e[-+]?\d+)?)/gi), (m) => [+m[1], +m[2]]));
  return measureOutlines(outlines);
}

export function measureOutlines(all) {
  // Rounding can leave a line behind that goes there and back.
  const outlines = all.filter((outline) => !isSliver(outline));
  const points = outlines.flat();
  if (!points.length) return undefined;
  let area = 0;
  let length = 0;
  for (const outline of outlines) {
    outline.forEach(([x, y], i) => {
      const [nx, ny] = outline[(i + 1) % outline.length];
      area += (x * ny - nx * y) / 2;
      length += Math.hypot(nx - x, ny - y);
    });
  }
  return { kind: '2D', ...boundsOf(points), area: Math.abs(area), length, parts: outlines.length };
}

function isSliver(outline) {
  let area = 0;
  let length = 0;
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length];
    const [ox, oy] = outline[0];
    area += ((x - ox) * (ny - oy) - (nx - ox) * (y - oy)) / 2;
    length += Math.hypot(nx - x, ny - y);
  });
  return Math.abs(area) < 1e-5 * length ** 2;
}
