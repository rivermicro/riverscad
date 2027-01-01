// Named sets of parameter values, in the format OpenSCAD itself uses: a .json file
// named after the model, in which every value is text.

import type { Parameter, ParameterValue, ParameterValues } from './engine/protocol';

export type ParameterSet = Record<string, unknown>;
export type ParameterSets = Record<string, ParameterSet>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parse(text: string): Record<string, unknown> | undefined {
  const content: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  return isObject(content) && isObject(content.parameterSets) ? content : undefined;
}

/** Throws if the text is not JSON. There are no sets in a file that is about something else. */
export function readSets(text: string): ParameterSets {
  const sets = parse(text)?.parameterSets ?? {};
  return Object.fromEntries(Object.entries(sets).filter((entry): entry is [string, ParameterSet] => isObject(entry[1])));
}

/**
 * The file's new text after replacing one set, or removing it if `set` is undefined.
 * Throws rather than lose anything in a file that is not for parameter sets.
 */
export function changeSet(text: string | undefined, name: string, set: ParameterSet | undefined): string {
  const content = text?.trim() ? parse(text) : { parameterSets: {}, fileFormatVersion: '1' };
  if (!content) throw new Error('it holds something other than OpenSCAD parameters');
  const others = Object.entries(content.parameterSets as ParameterSets).filter(([key]) => set || key !== name);
  const parameterSets = Object.fromEntries(set ? [...others, [name, set]] : others);
  return `${JSON.stringify({ ...content, parameterSets }, undefined, 4)}\n`;
}

/** A complete set, so that it keeps its meaning when the values in the code change. */
export function toSet(parameters: Parameter[], values: ParameterValues): Record<string, string> {
  return Object.fromEntries(
    parameters.map(({ name, initial }) => {
      const value = Object.hasOwn(values, name) ? values[name] : initial;
      return [name, Array.isArray(value) ? `[${value.join(', ')}]` : String(value)];
    }),
  );
}

/** The values in a set that fit the model. OpenSCAD too falls back to the code for the others. */
export function fromSet(parameters: Parameter[], set: ParameterSet): ParameterValues {
  return Object.fromEntries(
    parameters.flatMap((parameter) => {
      if (!Object.hasOwn(set, parameter.name)) return [];
      const value = toValue(set[parameter.name], parameter);
      return value === undefined ? [] : [[parameter.name, value]];
    }),
  );
}

function toValue(stored: unknown, { initial, options }: Parameter): ParameterValue | undefined {
  const text = Array.isArray(stored) ? JSON.stringify(stored) : String(stored);
  if (Array.isArray(initial)) {
    const items = /^\s*\[(.*)\]\s*$/.exec(text)?.[1].split(',').map(toNumber);
    if (items?.length !== initial.length || items.includes(undefined)) return undefined;
    return items as number[];
  }
  if (typeof initial === 'boolean') return { true: true, false: false }[text];
  const value = typeof initial === 'number' ? toNumber(text) : text;
  return !options || options.some((o) => o.value === value) ? value : undefined;
}

function toNumber(text: string): number | undefined {
  const value = text.trim() ? Number(text) : NaN;
  return Number.isFinite(value) ? value : undefined;
}
