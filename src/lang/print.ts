// Writes expressions the way OpenSCAD shows them, as in the message of a failed assert.

import type { Binding, Element } from './ast';

/** OpenSCAD shows numbers with six digits. */
export function printNumber(value: number): string {
  if (Number.isInteger(value) && value < 1e6 && value > -1e6) return value === 0 ? '0' : String(value);
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : value < 0 ? '-inf' : 'nan';
  // JavaScript switches to exponents at other sizes.
  const [digits, exponent] = value.toExponential(5).split('e') as [string, string];
  const short = digits.replace(/\.?0+$/, '');
  if (+exponent < -5 || +exponent > 5) return `${short}e${+exponent < 0 ? '-' : '+'}${exponent.slice(1)}`;
  const text = value.toFixed(5 - +exponent);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

type PrintString = (text: string) => string;
const quote: PrintString = (text) => `"${text}"`;

export const printBindings = (list: Binding[], string = quote): string =>
  list.map(({ name, value }) => [name, value && printExpression(value, string)].filter((part) => part !== undefined).join(' = ')).join(', ');

export function printExpression(node: Element, string = quote): string {
  const print = (inner: Element) => printExpression(inner, string);
  const bindings = (list: Binding[]) => printBindings(list, string);
  switch (node.kind) {
    case 'literal':
      if (typeof node.value === 'number') return printNumber(node.value);
      return typeof node.value === 'string' ? string(node.value) : String(node.value ?? 'undef');
    case 'name':
      return node.name;
    case 'unary': {
      const negative = constantNumber(node);
      return negative === undefined ? `${node.operator}${print(node.operand)}` : printNumber(negative);
    }
    case 'binary':
      return `(${print(node.left)} ${node.operator} ${print(node.right)})`;
    case 'conditional':
      return `(${print(node.condition)} ? ${print(node.then)} : ${print(node.else)})`;
    case 'vector':
      return `[${node.items.map(print).join(', ')}]`;
    case 'range':
      return `[${[node.begin, node.step, node.last].flatMap((part) => (part ? print(part) : [])).join(' : ')}]`;
    case 'index':
      return `${print(node.object)}[${print(node.index)}]`;
    case 'member':
      return `${print(node.object)}.${node.name}`;
    case 'call':
      return `${node.callee.kind === 'name' ? node.callee.name : `(${print(node.callee)})`}(${bindings(node.args)})`;
    case 'function':
      return `function(${bindings(node.params)}) ${print(node.body)}`;
    case 'let':
      return `let(${bindings(node.args)}) ${print(node.body)}`;
    case 'assert':
    case 'echo':
      return `${node.kind}(${bindings(node.args)})${node.body ? ` ${print(node.body)}` : ''}`;
    case 'for':
      return `for(${bindings(node.args)}) (${print(node.body)})`;
    case 'loop':
      return `for(${bindings(node.init)};${print(node.condition)};${bindings(node.update)}) ${print(node.body)}`;
    case 'if':
      return `if(${print(node.condition)}) (${print(node.then)})${node.else ? ` else (${print(node.else)})` : ''}`;
    case 'each':
      return `each (${print(node.body)})`;
    case 'letEach':
      return `let(${bindings(node.args)}) (${print(node.body)})`;
  }
}

/** A number, possibly with minus signs in front. OpenSCAD takes those as part of the number. */
export function constantNumber(node: Element): number | undefined {
  if (node.kind === 'literal') return typeof node.value === 'number' ? node.value : undefined;
  if (node.kind !== 'unary' || node.operator !== '-') return undefined;
  const operand = constantNumber(node.operand);
  return operand === undefined ? undefined : -operand;
}
