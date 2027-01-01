// What is in a DXF file: pairs of lines, of which the first is a number that tells what the second means.

import { Lines, toNumber } from './lines.ts';

export interface Entity {
  type: string;
  layer: string;
  /** Of the block that it inserts, or of the dimension. */
  name: string;
  /** In the order of the file, what each number means. */
  codes: number[];
  numbers: number[];
}

export interface DxfFile {
  path: string;
  entities: Entity[];
  blocks: Map<string, Entity[]>;
  dimensions: Entity[];
}

const SUPPORTED = new Set(['LINE', 'LWPOLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'INSERT', 'DIMENSION']);

/** Coordinates, sizes and angles, and a number that has flags or a type. */
const isNumeric = (code: number) => (code >= 10 && code < 60) || code === 70;

export function parseDxf(text: string, path: string, warn: (message: string) => void): DxfFile {
  const file: DxfFile = { path, entities: [], blocks: new Map(), dimensions: [] };
  const lines = new Lines(text);
  let section = '';
  /** Where entities go. */
  let list: Entity[] | undefined;
  let type = '';
  let entity: Entity | undefined;
  let isBroken = false;

  const finish = () => {
    if (!entity || isBroken) return;
    if (type === 'DIMENSION') file.dimensions.push(entity);
    else list!.push(entity);
  };

  for (;;) {
    let first = lines.read();
    while (first === '') first = lines.read();
    if (first === undefined) break;
    if (!/^[-+]?\d+$/.test(first)) {
      warn(`Illegal ID '${first}' in '${path}', line ${lines.number}`);
      break;
    }
    const code = Number(first);
    const value = lines.read();
    if (value === undefined) break;

    if (code === 0) {
      finish();
      entity = undefined;
      isBroken = false;
      type = value;
      if (type === 'EOF') return file;
      if (type === 'SECTION' || type === 'ENDSEC') section = '';
      else if (section === 'BLOCKS' && (type === 'BLOCK' || type === 'ENDBLK')) list = undefined;
      else if (list) entity = { type, layer: '', name: '', codes: [], numbers: [] };
      if (!section) list = undefined;
    } else if (code === 2 && type === 'SECTION') {
      section = value;
      list = section === 'ENTITIES' ? file.entities : undefined;
    } else if (code === 2 && type === 'BLOCK' && section) {
      list = [];
      file.blocks.set(value, list);
    } else if (!entity) {
      continue;
    } else if (code === 8) {
      entity.layer = value;
    } else if (code === (type === 'DIMENSION' ? 1 : 2)) {
      entity.name = value;
    } else if (isNumeric(code) && SUPPORTED.has(type)) {
      const number = toNumber(value);
      if (Number.isNaN(number)) {
        warn(`Illegal value '${value}' in '${path}', line ${lines.number}`);
        isBroken = true;
      }
      entity.codes.push(code);
      entity.numbers.push(number);
    }
  }
  finish();
  return file;
}

export const isSupported = ({ type }: Entity): boolean => SUPPORTED.has(type);

/** The last number with this meaning. */
export function numberOf({ codes, numbers }: Entity, code: number, otherwise = 0): number {
  const index = codes.lastIndexOf(code);
  return index < 0 ? otherwise : numbers[index]!;
}
