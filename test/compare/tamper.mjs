// Small errors, of the kind a new engine could make. The comparison must notice each one.
// They return undefined if the result has nothing to get wrong in that way.

export const tamperings = {
  'a message left out': (result) => (result.log.length ? { ...result, log: result.log.slice(0, -1) } : undefined),

  'a last digit in a message': (result) => {
    const i = result.log.findIndex((line) => /\d/.test(line));
    if (i < 0) return undefined;
    result.log[i] = result.log[i].replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10));
    return result;
  },

  'a number in the tree off by 0.1%': (result) => {
    const csg = result.csg?.replace(/(?<![\w$.])[1-9][\d.]*(?![\w.])/, (n) => String(Number(n) * 1.001));
    return csg === result.csg ? undefined : { ...result, csg };
  },

  'a node missing from the tree': (result) => {
    const csg = result.csg?.replace(/^.*;\n/m, '');
    return csg === result.csg ? undefined : { ...result, csg };
  },

  'a shape 0.1% too long': ({ shape, ...result }) => {
    if (!shape) return undefined;
    const k = shape.max.findIndex((v, axis) => v - shape.min[axis] >= Math.max(...shape.max.map((w, a) => w - shape.min[a])));
    shape.max[k] += (shape.max[k] - shape.min[k]) * 0.001;
    return { ...result, shape };
  },

  // The volume of a very thin sheet is not known any better than this.
  'a shape 0.2% too light': ({ shape, ...result }) => {
    const measure = shape?.kind === '3D' ? 'volume' : 'area';
    return shape?.[measure] ? { ...result, shape: { ...shape, [measure]: shape[measure] * 0.998 } } : undefined;
  },

  'a hole in the surface': ({ shape, ...result }) =>
    shape?.closed ? { ...result, shape: { ...shape, closed: false } } : undefined,

  'no answer': () => ({ failure: 'timeout' }),
};
