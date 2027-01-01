// The functions that read numbers from DXF files.

import { type DxfFile, parseDxf } from '../import/dxfFile.ts';
import { findCross, measureDimension } from '../import/dxf.ts';
import type { FunctionContext } from './functions';
import type { Vector2 } from './tree';
import { print, type Value } from './values.ts';

export interface NamedFunction {
  params: { name: string }[];
  /** Values for parameters that are not given. */
  defaults: Value[];
  run(args: Value[], context: FunctionContext): Value;
}

const params = ['file', 'layer', 'origin', 'scale', 'name'].map((name) => ({ name }));
const defaults: Value[] = ['', '', [0, 0], 1, ''];

/** What was read in this run. */
const known = new WeakMap<FunctionContext, Map<string, DxfFile>>();

/** These know their parameters by name, unlike other built-in functions. */
export const namedFunctions = new Map<string, NamedFunction>([
  measure('dxf_dim', (file, { title, layer, name, ...placement }, { warn }) => {
    const size = measureDimension(file, name, layer, placement);
    if (typeof size === 'number') return size;
    if (size) warn(`Dimension '${name}' in '${title}', layer '${layer}' has unsupported type!`);
    else warn(`Can't find dimension '${name}' in '${title}', layer '${layer}'!`);
    return undefined;
  }),
  measure('dxf_cross', (file, { title, layer, ...placement }, { warn }) => {
    const point = findCross(file, layer, placement);
    if (!point) warn(`Can't find cross in '${title}', layer '${layer}'!`);
    return point;
  }),
]);

interface Options {
  /** The file as the model calls it. */
  title: string;
  layer: string;
  name: string;
  origin: Vector2;
  scale: number;
}

function measure(functionName: string, take: (file: DxfFile, options: Options, context: FunctionContext) => Value): [string, NamedFunction] {
  const run = ([given, layer, origin, scale, name]: Value[], context: FunctionContext): Value => {
    context.impure = true; // the file can change
    const title = typeof given === 'string' ? given : print(given);
    const toText = (value: Value) => (typeof value === 'string' ? value : '');
    const isPoint = Array.isArray(origin) && origin.length === 2 && origin.every(Number.isFinite);
    if (!isPoint) context.warn(`${functionName}(..., origin=${print(origin)}) could not be converted`);
    const file = find(title, context);
    if (!file) {
      context.warn(`Can't open DXF file '${title}'!`);
      return undefined;
    }
    const options: Options = {
      title,
      layer: toText(layer),
      name: toText(name),
      origin: isPoint ? (origin as Vector2) : [0, 0],
      scale: typeof scale === 'number' ? scale : 1,
    };
    return take(file, options, context);
  };
  return [functionName, { params, defaults, run }];
}

function find(name: string, context: FunctionContext): DxfFile | undefined {
  const path = context.findFile(name);
  const text = context.readFile(path);
  if (text === undefined) return undefined;
  let files = known.get(context);
  if (!files) known.set(context, (files = new Map()));
  let file = files.get(path);
  if (!file) files.set(path, (file = parseDxf(text, path, context.warn)));
  return file;
}
