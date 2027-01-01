// Writes our syntax tree the way OpenSCAD writes its own with `-o file.ast`, but without
// layout. That format has no modifiers, and leaves out what `*` disables.

import * as own from '../../src/lang/print.ts';

// Messages show text as it is, but here it is as in the source.
const printString = (text) => `"${text.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r')}"`;
const print = (node) => own.printExpression(node, printString);
const printBindings = (list) => own.printBindings(list, printString);

/** In OpenSCAD's order: functions, modules, assignments and then calls. The last value of a name counts, in the first place. */
function printScope(statements) {
  const functions = [];
  const modules = [];
  const assignments = new Map();
  const calls = [];
  for (const node of statements) {
    if (node.kind === 'functionDefinition') functions.push(`function ${node.name}(${printBindings(node.params)}) = ${print(node.body)};`);
    else if (node.kind === 'moduleDefinition') modules.push(`module ${node.name}(${printBindings(node.params)}) { ${printScope(node.body).join(' ')} }`);
    else if (node.kind === 'assignment') assignments.set(node.name, `${node.name} = ${print(node.value)};`);
    else if (node.modifiers?.includes('*')) continue;
    else if (node.kind === 'ifStatement') {
      calls.push(`if(${print(node.condition)})${printChildren(node.then)}${node.else ? ` else${printChildren(node.else)}` : ''}`);
    } else if (node.kind === 'moduleCall') calls.push(`${node.name}(${printBindings(node.args)})${printChildren(node.children)}`);
  }
  return [...functions, ...modules, ...assignments.values(), ...calls];
}

function printChildren(statements) {
  const printed = printScope(statements);
  if (printed.length === 0) return ';';
  return printed.length === 1 ? ` ${printed[0]}` : ` { ${printed.join(' ')} }`;
}

export const printTree = (statements) => withoutLayout(printScope(statements).join(' '));

/** Makes the two comparable. Also leaves out the comments that OpenSCAD adds for the Customizer. */
export const withoutLayout = (text) => text.replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, '');
