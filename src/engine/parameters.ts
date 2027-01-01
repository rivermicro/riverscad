// A model's parameters: the top-level values of its main file that can be changed
// without editing it, as in OpenSCAD's Customizer.

import type { Parameter, ParameterValue, ParameterValues } from './protocol';

const isSame = (a: ParameterValue, b: ParameterValue) => JSON.stringify(a) === JSON.stringify(b);

const kindOf = (value: ParameterValue) => (Array.isArray(value) ? `vector ${value.length}` : typeof value);

/** Leaves out values that are the source's own, or that no longer fit a parameter there. */
export function changedValues(parameters: Parameter[], values: ParameterValues): ParameterValues {
  const changed = parameters.filter(({ name, initial }) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    return value !== undefined && kindOf(value) === kindOf(initial) && !isSame(value, initial);
  });
  return Object.fromEntries(changed.map(({ name }) => [name, values[name]]));
}
