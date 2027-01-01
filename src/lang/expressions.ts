// Turns expressions into JavaScript functions, which then run as often as needed.
// What a name refers to is worked out once, at that time.

import type { Binding, Comprehension, Element, Expression, Statement } from './ast';
import { type NamedFunction, namedFunctions } from './drawings.ts';
import { type BuiltinFunction, EXPERIMENTAL, type FunctionContext, functions, MAX_RANGE } from './functions.ts';
import type { Log } from './log';
import * as operators from './operators.ts';
import { constantNumber, printExpression } from './print.ts';
import type { Span } from './source';
import { characterAt, FunctionValue, isEqual, isTrue, print, Range, toCharacters, typeName, type Value } from './values.ts';

/** The variables of one scope while it runs. The first is the frame of the scope around it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Frame = any[];

/** In place of a value, for a variable whose assignment has not run yet. */
export const UNSET = null as unknown as Value;

export type Evaluate = (frame: Frame) => Value;
/** Adds any number of results. */
export type Produce<T> = (frame: Frame, out: T[]) => void;

export interface Scope {
  parent?: Scope;
  /** Places in the frame. */
  variables: Map<string, number>;
  /** The scope whose frame this one uses, often itself. */
  owner: Scope;
  /** Of the frame, if it is its own. */
  size: number;
  /** Whether variables may be read before they are set. */
  sequential: boolean;
  isModule: boolean;
  functions?: Map<string, FunctionDefinition>;
  modules?: Map<string, ModuleDefinition>;
  libraries?: Library[];
}

/** What functions and modules have in common. */
export interface Definition {
  name: string;
  scope: Scope;
  /** With a cell for `$` variables, which are known to all that is called. */
  params: { name: string; cell?: number }[];
  bindings: Binding[];
  /** Worked out from the bindings when it is first needed. */
  defaults?: (Evaluate | undefined)[];
  /** For calls with other arguments than there are parameters, by their names. */
  versions?: Map<string, Definition>;
  /** The `$` variables among the parameters, by position. */
  cells: { param: number; cell: number }[];
}

export interface FunctionDefinition extends Definition {
  node: Expression & { kind: 'function' };
  body?: Evaluate;
  /** Of its frame. */
  size: number;
}

export interface ModuleDefinition extends Definition {
  node: Statement & { kind: 'moduleDefinition' };
  body?: Block;
}

/** A list of statements, ready to run. */
export interface Block {
  /** What its frame looks like at the start. Not there if it needs no frame of its own. */
  template?: Frame;
  /** The `$` variables that it sets. */
  cells: number[];
  assign: ((frame: Frame) => void)[];
  calls: Produce<never>[];
}

/** A file that is used. */
export interface Library {
  scope: Scope;
  statements: Statement[];
  block?: Block;
  /** Its variables, if they can be kept. */
  frame?: Frame;
}

/** Ends the run. */
export class ScadError extends Error {
  readonly place: Span;
  readonly trace: [string, Span][] = [];

  constructor(message: string, place: Span) {
    super(message);
    this.place = place;
  }
}

/** How the arguments of a call fit the parameters. */
export interface Plan {
  /** The parameter for each argument, or -1. */
  targets: number[];
  /** Parameters without an argument. */
  missing: number[];
  /** Arguments for `$` variables that are not parameters. */
  extras: { argument: number; cell: number }[];
  /** Names of arguments that are no parameters. Their targets come after those of the parameters. */
  others: string[];
  warnings: string[];
  /** Whether there is nothing to do but to put values in their places. */
  isSimple: boolean;
}

/** Values of `$` variables to return to. */
export type Saved = { cell: number; value: Value }[];

/** From a function that ends with a call: the caller is to make that call instead, so that it takes no space. */
const TAIL = { toString: () => 'tail call' } as unknown as Value;
const MAX_CALLS = 1_000_000;
const MAX_ROUNDS = 1_000_000;

export const isSpecial = (name: string) => name[0] === '$' && name !== '$children';
/** Regular expressions are compiled when they are first used, and say it in their own way. They are of no use here either. */
const isStackOverflow = (error: unknown) =>
  (error instanceof RangeError && error.message.includes('call stack')) ||
  (error instanceof SyntaxError && error.message.endsWith('Stack overflow'));

const constants = new WeakMap<Evaluate, { value: Value }>();
function constant(value: Value): Evaluate {
  const evaluate = () => value;
  constants.set(evaluate, { value });
  return evaluate;
}

const withFunctions = new WeakMap<object, boolean>();
/** Whether there is a function in there that can outlive a round of the loop around it, with its variables. */
function hasFunction(node: object): boolean {
  let known = withFunctions.get(node);
  if (known === undefined) {
    known =
      (node as Expression).kind === 'function' ||
      Object.entries(node).some(([key, part]) => key !== 'file' && typeof part === 'object' && part !== null && hasFunction(part as object));
    withFunctions.set(node, known);
  }
  return known;
}

/** Finds a frame around the current one. */
export function up(depth: number): (frame: Frame) => Frame {
  switch (depth) {
    case 0:
      return (frame) => frame;
    case 1:
      return (frame) => frame[0];
    case 2:
      return (frame) => frame[0][0];
    default:
      return (frame) => {
        for (let i = 0; i < depth; i++) frame = frame[0];
        return frame;
      };
  }
}

export abstract class ExpressionCompiler {
  protected readonly log: Log;
  /** The current values of `$` variables. */
  protected readonly cells: Value[] = [];
  private readonly cellNumbers = new Map<string, number>();
  /** What built-in functions are told about. */
  protected abstract readonly context: FunctionContext;
  /** The call of the built-in function or module that is running. */
  protected place!: Span;
  private tailDefinition!: FunctionDefinition;
  private tailFrame!: Frame;
  private tailName!: string;
  private tailPlace!: Span;

  constructor(log: Log) {
    this.log = log;
  }

  /** The variables of a file that is used. */
  protected abstract enter(library: Library): Frame;

  // ---- Messages

  protected warn(message: string, place?: Span): void {
    this.context.impure = true;
    this.log.report('WARNING', message, place);
  }

  /** Adds to an error where it came through, on its way out. */
  protected traced(error: unknown, what: string, place: Span, callee?: string): unknown {
    const known = callee && isStackOverflow(error) ? new ScadError(`Recursion detected calling ${callee}`, place) : error;
    if (known instanceof ScadError) known.trace.push([what, place]);
    return known;
  }

  // ---- Scopes

  protected cellFor(name: string): number {
    let number = this.cellNumbers.get(name);
    if (number === undefined) {
      number = this.cells.length;
      this.cellNumbers.set(name, number);
      this.cells.push(UNSET);
    }
    return number;
  }

  protected save(cells: number[]): Saved {
    return cells.map((cell) => ({ cell, value: this.cells[cell]! }));
  }

  protected restore(saved: Saved): void {
    for (let i = saved.length - 1; i >= 0; i--) this.cells[saved[i]!.cell] = saved[i]!.value;
  }

  protected newScope(parent: Scope | undefined, sequential: boolean): Scope {
    const scope: Scope = { parent, variables: new Map(), owner: undefined!, size: 1, sequential, isModule: false };
    scope.owner = scope;
    return scope;
  }

  /** For variables that can be in the frame around them, as only one value is needed at a time. */
  protected newSharedScope(parent: Scope, sequential = false): Scope {
    return { parent, variables: new Map(), owner: parent.owner, size: 0, sequential, isModule: false };
  }

  protected addVariable(scope: Scope, name: string): number {
    let slot = scope.variables.get(name);
    if (slot === undefined) scope.variables.set(name, (slot = scope.owner.size++));
    return slot;
  }

  protected newDefinition(name: string, scope: Scope, bindings: Binding[]): Definition {
    const params = bindings.map(({ name: param }) => ({ name: param!, cell: isSpecial(param!) ? this.cellFor(param!) : undefined }));
    return { name, scope, params, bindings, cells: params.flatMap(({ cell }, param) => (cell === undefined ? [] : { param, cell })) };
  }

  protected defineFunction(node: Expression & { kind: 'function' }, scope: Scope, name: string): FunctionDefinition {
    return { node, size: 0, ...this.newDefinition(name, scope, node.params) };
  }

  private compileDefaults(definition: Definition): (Evaluate | undefined)[] {
    return (definition.defaults = definition.bindings.map(({ value }) => {
      if (!value) return undefined;
      // In a frame of its own, as the function can be called again while this is being worked out.
      const scope = this.newScope(definition.scope, false);
      const evaluate = this.compile(value, scope);
      return constants.has(evaluate) ? evaluate : (frame) => evaluate([frame]);
    }));
  }

  /** Gives parameters their places, which are in order, from the next free one. */
  protected declareParams(scope: Scope, { params }: Definition): void {
    for (const { name } of params) {
      if (isSpecial(name) || scope.variables.has(name)) scope.size++;
      else this.addVariable(scope, name);
    }
  }

  private compileFunctionBody(definition: FunctionDefinition): Evaluate {
    const scope = this.newScope(definition.scope, false);
    this.declareParams(scope, definition);
    definition.body = this.compile(definition.node.body, scope, true);
    definition.size = scope.size;
    return definition.body;
  }

  // ---- Expressions

  /** With `tail`, the result may be TAIL. */
  protected compile(node: Expression, scope: Scope, tail = false): Evaluate {
    switch (node.kind) {
      case 'literal':
        return constant(node.value);
      case 'name':
        return this.compileName(node.name, scope, node);
      case 'unary':
        return this.compileUnary(node, scope);
      case 'binary':
        return this.compileBinary(node, scope);
      case 'conditional': {
        const condition = this.compile(node.condition, scope);
        const then = this.compile(node.then, scope, tail);
        const otherwise = this.compile(node.else, scope, tail);
        return (frame) => (isTrue(condition(frame)) ? then(frame) : otherwise(frame));
      }
      case 'vector':
        return this.compileVector(node, scope);
      case 'range':
        return this.compileRange(node, scope);
      case 'index':
        return this.compileIndex(node, scope);
      case 'member':
        return this.compileMember(node, scope);
      case 'call':
        return this.compileCall(node, scope, tail);
      case 'function': {
        const definition = this.defineFunction(node, scope, '');
        return (frame) => new FunctionValue(definition, frame);
      }
      case 'let': {
        const { inner, enter, cells } = this.compileLet(node.args, scope, node);
        const body = this.compile(node.body, inner, tail && !cells.length);
        if (!cells.length) return (frame) => body(enter(frame));
        return (frame) => {
          const saved = this.save(cells);
          const value = body(enter(frame));
          this.restore(saved);
          return value;
        };
      }
      case 'assert':
      case 'echo': {
        const check = node.kind === 'echo' ? this.compileEcho(node.args, scope) : this.compileAssert(node.args, scope, node);
        const body = node.body ? this.compile(node.body, scope, tail) : constant(undefined);
        return (frame) => {
          check(frame);
          return body(frame);
        };
      }
    }
  }

  private unknown(name: string, place: Span): Evaluate {
    if (name === 'PI') return constant(Math.PI);
    return () => {
      this.warn(`Ignoring unknown variable "${name}"`, place);
      return undefined;
    };
  }

  /** `quiet` is for asking whether there is such a variable. */
  private compileName(name: string, scope: Scope, place: Span, quiet = false): Evaluate {
    const unknown = quiet ? constant(undefined) : this.unknown(name, place);
    if (name === '$parent_modules') {
      return (frame) => {
        this.context.impure = true;
        return this.context.moduleStack.length || unknown(frame);
      };
    }
    if (!isSpecial(name)) return this.findVariable(name, scope, 0, unknown);
    const { cells, context } = this;
    const cell = this.cellFor(name);
    return (frame) => {
      context.impure = true;
      const value = cells[cell];
      return value === UNSET ? unknown(frame) : value;
    };
  }

  private findVariable(name: string, from: Scope | undefined, depth: number, otherwise: Evaluate): Evaluate {
    for (let scope = from; scope; scope = scope.parent) {
      const slot = scope.variables.get(name);
      const next = scope.owner === scope ? depth + 1 : depth;
      if (slot !== undefined) return scope.sequential ? readIfSet(depth, slot, this.findVariable(name, scope.parent, next, otherwise)) : read(depth, slot);
      depth = next;
    }
    return otherwise;
  }

  private compileUnary(node: Expression & { kind: 'unary' }, scope: Scope): Evaluate {
    const number = constantNumber(node);
    if (number !== undefined) return constant(number);
    const operand = this.compile(node.operand, scope);
    const warn = (message: string, hasPlace = true) => this.warn(message, hasPlace ? node : undefined);
    switch (node.operator) {
      case '!':
        return (frame) => !isTrue(operand(frame));
      case '-':
        return (frame) => {
          const value = operand(frame);
          return typeof value === 'number' ? -value : operators.negate(value, warn);
        };
      case '~':
        return (frame) => operators.invert(operand(frame), warn);
    }
  }

  private compileBinary(node: Expression & { kind: 'binary' }, scope: Scope): Evaluate {
    const { operator } = node;
    const left = this.compile(node.left, scope);
    const right = this.compile(node.right, scope);
    const warn = (message: string, hasPlace = true) => this.warn(message, hasPlace ? node : undefined);
    switch (operator) {
      case '&&':
        return (frame) => isTrue(left(frame)) && isTrue(right(frame));
      case '||':
        return (frame) => isTrue(left(frame)) || isTrue(right(frame));
      case '==':
        return (frame) => isEqual(left(frame), right(frame));
      case '!=':
        return (frame) => !isEqual(left(frame), right(frame));
      case '+':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a + b : operators.add(a, b, warn);
        };
      case '-':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a - b : operators.subtract(a, b, warn);
        };
      case '*':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a * b : operators.multiply(a, b, warn);
        };
      case '/':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a / b : operators.divide(a, b, warn);
        };
      case '%':
        return (frame) => operators.modulo(left(frame), right(frame), warn);
      case '^':
        return (frame) => operators.power(left(frame), right(frame), warn);
      case '<':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a < b : operators.order('<', a, b, warn);
        };
      case '>':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a > b : operators.order('>', a, b, warn);
        };
      case '<=':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a <= b : operators.order('<=', a, b, warn);
        };
      case '>=':
        return (frame) => {
          const a = left(frame);
          const b = right(frame);
          return typeof a === 'number' && typeof b === 'number' ? a >= b : operators.order('>=', a, b, warn);
        };
      default:
        return (frame) => operators.bitwise(operator, left(frame), right(frame), warn);
    }
  }

  private compileIndex(node: Expression & { kind: 'index' }, scope: Scope): Evaluate {
    const object = this.compile(node.object, scope);
    const index = this.compile(node.index, scope);
    return (frame) => {
      const from = object(frame);
      const at = index(frame);
      if (typeof at !== 'number' || !(at >= 0)) return undefined;
      const whole = Math.trunc(at);
      if (Array.isArray(from)) return whole < from.length ? from[whole] : undefined;
      if (typeof from === 'string') return characterAt(from, whole);
      return from instanceof Range ? [from.begin, from.step, from.end][whole] : undefined;
    };
  }

  private compileMember(node: Expression & { kind: 'member' }, scope: Scope): Evaluate {
    const object = this.compile(node.object, scope);
    const { name } = node;
    const index = ['x', 'y', 'z'].indexOf(name);
    return (frame) => {
      const from = object(frame);
      if (Array.isArray(from)) return index >= 0 && index < from.length ? from[index] : undefined;
      return from instanceof Range && (name === 'begin' || name === 'step' || name === 'end') ? from[name] : undefined;
    };
  }

  private compileRange(node: Expression & { kind: 'range' }, scope: Scope): Evaluate {
    const begin = this.compile(node.begin, scope);
    const step = node.step && this.compile(node.step, scope);
    const last = this.compile(node.last, scope);
    // It is common for a range to have no values, but not if that can be seen right there.
    const isConstant = [node.begin, node.step ?? node.begin, node.last].every((part) => constantNumber(part) !== undefined);
    return (frame) => {
      const a = begin(frame);
      const s = step ? step(frame) : 1;
      const b = last(frame);
      if (typeof a !== 'number' || typeof b !== 'number' || typeof s !== 'number') return undefined;
      if (isConstant && s > 0 && b < a) this.warn('begin is greater than the end, but step is positive', node);
      if (isConstant && s < 0 && b > a) this.warn('begin is smaller than the end, but step is negative', node);
      return new Range(a, s, b);
    };
  }

  // ---- Vectors

  private compileVector(node: Expression & { kind: 'vector' }, scope: Scope): Evaluate {
    if (node.items.some(isComprehension)) {
      const parts = node.items.map((item) => this.compileElement(item, scope));
      return (frame) => {
        const out: Value[] = [];
        for (const part of parts) part(frame, out);
        return out;
      };
    }
    const items = node.items.map((item) => this.compile(item as Expression, scope));
    if (items.every((item) => constants.has(item))) return constant(items.map((item) => constants.get(item)!.value));
    const [a, b, c] = items as [Evaluate, Evaluate, Evaluate];
    if (items.length === 2) return (frame) => [a(frame), b(frame)];
    if (items.length === 3) return (frame) => [a(frame), b(frame), c(frame)];
    return (frame) => {
      const out: Value[] = [];
      for (let i = 0; i < items.length; i++) out.push(items[i]!(frame));
      return out;
    };
  }

  private compileElement(node: Element, scope: Scope): Produce<Value> {
    switch (node.kind) {
      case 'for':
        return this.compileFor(node.args, scope, node, node.body, (inner) => this.compileElement(node.body, inner));
      case 'loop':
        return this.compileLoop(node, scope);
      case 'if': {
        const condition = this.compile(node.condition, scope);
        const then = this.compileElement(node.then, scope);
        const otherwise = node.else && this.compileElement(node.else, scope);
        return (frame, out) => {
          if (isTrue(condition(frame))) then(frame, out);
          else otherwise?.(frame, out);
        };
      }
      case 'each': {
        const body = this.compileElement(node.body, scope);
        return (frame, out) => {
          const values: Value[] = [];
          body(frame, values);
          for (const value of values) this.forEach(value, node, (item) => out.push(item));
        };
      }
      case 'letEach': {
        const { inner, enter, cells } = this.compileLet(node.args, scope, node);
        const body = this.compileElement(node.body, inner);
        return (frame, out) => {
          const saved = cells.length ? this.save(cells) : undefined;
          body(enter(frame), out);
          if (saved) this.restore(saved);
        };
      }
      default: {
        const value = this.compile(node, scope);
        return (frame, out) => void out.push(value(frame));
      }
    }
  }

  private forEach(value: Value, place: Span, run: (item: Value) => void): void {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) run(value[i]);
    } else if (value instanceof Range) {
      const { length } = value;
      if (length >= MAX_RANGE) {
        this.warn(`Bad range parameter in for statement: too many elements (${Math.min(length, 0xffffffff)})`, place);
        return;
      }
      for (let i = 0; i < length; i++) run(value.at(i));
    } else if (typeof value === 'string') {
      for (const character of toCharacters(value)) run(character);
    } else if (value !== undefined) {
      run(value);
    }
  }

  /** A loop over the values of any number of variables. `content` is all that is in the loop. */
  protected compileFor<T>(args: Binding[], scope: Scope, place: Span, content: object, compileBody: (scope: Scope) => Produce<T>): Produce<T> {
    const isShared = !hasFunction(content) && !hasFunction(args);
    const compileFrom = (i: number, outer: Scope): Produce<T> => {
      const arg = args[i];
      if (!arg) return compileBody(outer);
      const values = this.compile(arg.value!, outer);
      const name = arg.name ?? '';
      if (isSpecial(name)) {
        const body = compileFrom(i + 1, outer);
        const cell = this.cellFor(name);
        return (frame, out) => {
          const saved = this.cells[cell]!;
          this.forEach(values(frame), place, (item) => {
            this.cells[cell] = item;
            body(frame, out);
          });
          this.cells[cell] = saved;
        };
      }
      const inner = isShared ? this.newSharedScope(outer) : this.newScope(outer, false);
      const slot = this.addVariable(inner, name);
      const body = compileFrom(i + 1, inner);
      return (frame, out) =>
        this.forEach(values(frame), place, (item) => {
          const own = isShared ? frame : [frame];
          own[slot] = item;
          body(own, out);
        });
    };
    return compileFrom(0, scope);
  }

  /** The loop that is written as in C. */
  private compileLoop(node: Comprehension & { kind: 'loop' }, scope: Scope): Produce<Value> {
    const isShared = !hasFunction(node);
    const inner = isShared ? this.newSharedScope(scope, true) : this.newScope(scope, true);
    const cells = new Set<number>();
    // What is in the loop can be read before it is set, which then finds what is outside.
    const slots = [...node.init, ...node.update].flatMap(({ name }) => (name === undefined || isSpecial(name) ? [] : this.addVariable(inner, name)));
    const compileAll = (bindings: Binding[]) =>
      bindings.map(({ name, value }): ((frame: Frame) => void) => {
        const evaluate = this.compile(value!, inner);
        if (name === undefined) return (frame) => this.warn(`Assignment without variable name ${print(evaluate(frame))}`, node);
        if (!isSpecial(name)) {
          const slot = this.addVariable(inner, name);
          return (frame) => void (frame[slot] = evaluate(frame));
        }
        const cell = this.cellFor(name);
        cells.add(cell);
        return (frame) => void (this.cells[cell] = evaluate(frame));
      });
    const init = compileAll(node.init);
    const update = compileAll(node.update);
    const condition = this.compile(node.condition, inner);
    const body = this.compileElement(node.body, inner);
    const special = [...cells];
    return (frame, out) => {
      const saved = special.length ? this.save(special) : undefined;
      let own = isShared ? frame : [frame];
      for (const slot of slots) own[slot] = UNSET;
      for (const set of init) set(own);
      for (let round = 0; isTrue(condition(own)); round++) {
        if (round >= MAX_ROUNDS) throw new ScadError('For loop counter exceeded limit', node);
        body(own, out);
        if (!isShared) own = own.slice();
        for (const set of update) set(own);
      }
      if (saved) this.restore(saved);
    };
  }

  // ---- let, echo and assert

  /** `cells` are the `$` variables that are to be restored afterwards. */
  protected compileLet(args: Binding[], scope: Scope, node: Span): { inner: Scope; enter: (frame: Frame) => Frame; cells: number[] } {
    const isShared = !hasFunction(node);
    const inner = isShared ? this.newSharedScope(scope) : this.newScope(scope, false);
    const cells: number[] = [];
    const seen = new Set<string>();
    const steps = args.map(({ name, value }): ((frame: Frame) => void) => {
      const evaluate = this.compile(value!, inner);
      if (name === undefined) return (frame) => this.warn(`Assignment without variable name ${print(evaluate(frame))}`, node);
      if (seen.has(name)) return (frame) => this.warn(`Ignoring duplicate variable assignment "${name}" = ${print(evaluate(frame))}`, node);
      seen.add(name);
      if (!isSpecial(name)) {
        const slot = this.addVariable(inner, name);
        return (frame) => void (frame[slot] = evaluate(frame));
      }
      const cell = this.cellFor(name);
      cells.push(cell);
      return (frame) => void (this.cells[cell] = evaluate(frame));
    });
    const [only] = steps;
    if (isShared && steps.length === 1) {
      const enterOne = (frame: Frame) => {
        only!(frame);
        return frame;
      };
      return { inner, enter: enterOne, cells };
    }
    const enter = (frame: Frame) => {
      const own = isShared ? frame : [frame];
      for (let i = 0; i < steps.length; i++) steps[i]!(own);
      return own;
    };
    return { inner, enter, cells };
  }

  protected compileEcho(args: Binding[], scope: Scope): (frame: Frame) => void {
    const values = this.compileArguments(args, scope);
    return (frame) => {
      const text = values.map((value, i) => `${args[i]!.name === undefined ? '' : `${args[i]!.name} = `}${print(value(frame))}`).join(', ');
      this.context.impure = true;
      this.log.echo(text);
    };
  }

  protected compileAssert(args: Binding[], scope: Scope, node: Span): (frame: Frame) => void {
    const plan = this.plan([{ name: 'condition' }, { name: 'message' }], args);
    const values = this.compileArguments(args, scope);
    const condition = args[plan.targets.lastIndexOf(0)]?.value;
    const hasMessage = plan.targets.includes(1);
    return (frame) => {
      const given: Value[] = [undefined, undefined];
      this.bind(undefined, plan, values, frame, frame, given, 0, node);
      if (isTrue(given[0])) return;
      const what = condition ? ` '${printExpression(condition)}'` : '';
      throw new ScadError(`Assertion${what} failed${hasMessage ? `: ${print(given[1])}` : ''}`, node);
    };
  }

  // ---- Calls

  protected compileArguments(args: Binding[], scope: Scope): Evaluate[] {
    return args.map(({ value }) => (value ? this.compile(value, scope) : constant(undefined)));
  }

  protected plan(params: Definition['params'], args: Binding[]): Plan {
    const plan: Plan = { targets: [], missing: [], extras: [], others: [], warnings: [], isSimple: false };
    /** How each parameter got its value. */
    const given: ('name' | 'position' | undefined)[] = params.map(() => undefined);
    let position = 0;
    let tooMany = false;
    const others = new Set<string>();
    for (const [argument, { name }] of args.entries()) {
      let target = -1;
      if (name !== undefined) {
        target = params.findIndex((param) => param.name === name);
        if (target < 0) {
          if (others.has(name)) plan.warnings.push(`argument "${name}" supplied more than once`);
          else if (!isSpecial(name)) plan.warnings.push(`variable "${name}" not specified as parameter`);
          others.add(name);
          if (isSpecial(name)) plan.extras.push({ argument, cell: this.cellFor(name) });
          else target = params.length + [...others].filter((other) => !isSpecial(other)).indexOf(name);
        } else {
          if (given[target] === 'name') plan.warnings.push(`argument "${name}" supplied more than once`);
          if (given[target] === 'position') plan.warnings.push(`argument "${name}" overrides positional argument`);
          given[target] = 'name';
        }
      } else {
        while (position < params.length && given[position]) position++;
        if (position < params.length) {
          target = position++;
          given[target] = 'position';
        } else if (!tooMany) {
          tooMany = true;
          plan.warnings.push('Too many unnamed arguments supplied');
        }
      }
      plan.targets.push(target);
    }
    given.forEach((how, param) => {
      if (!how) plan.missing.push(param);
    });
    plan.others = [...others].filter((name) => !isSpecial(name));
    plan.isSimple = !plan.extras.length && !plan.warnings.length && params.every(({ cell }) => cell === undefined);
    return plan;
  }

  /**
   * Evaluates arguments and defaults, and puts them in their places in `frame`, from `first`.
   * Returns what to restore afterwards if that set any `$` variables.
   */
  protected bind(
    definition: Definition | undefined,
    plan: Plan,
    args: Evaluate[],
    caller: Frame,
    outer: Frame,
    frame: Frame,
    first: number,
    place: Span,
  ): Saved | undefined {
    const { targets, missing, extras, warnings } = plan;
    let extraValues: Value[] | undefined;
    for (let i = 0; i < args.length; i++) {
      const value = args[i]!(caller);
      const target = targets[i]!;
      if (target >= 0) frame[first + target] = value;
      else if (extras.length) (extraValues ??= [])[i] = value;
    }
    for (let i = 0; i < warnings.length; i++) this.warn(warnings[i]!, place);
    if (definition && missing.length) {
      const defaults = definition.defaults ?? this.compileDefaults(definition);
      for (let i = 0; i < missing.length; i++) frame[first + missing[i]!] = defaults[missing[i]!]?.(outer);
    }
    if (plan.isSimple) return undefined;
    const saved: Saved = [];
    const set = (cell: number, value: Value) => {
      saved.push({ cell, value: this.cells[cell]! });
      this.cells[cell] = value;
    };
    for (const { argument, cell } of extras) set(cell, extraValues![argument]);
    for (const { param, cell } of definition?.cells ?? []) set(cell, frame[first + param]);
    return saved.length ? saved : undefined;
  }

  /** Arguments that are not parameters become variables nonetheless. That takes a version of its own. */
  protected withOthers<T extends Definition>(definition: T, { others }: Plan): T {
    if (!others.length) return definition;
    const key = others.join();
    definition.versions ??= new Map();
    let version = definition.versions.get(key) as T | undefined;
    if (!version) {
      const params = [...definition.params, ...others.map((name) => ({ name }))];
      version = { ...definition, params, body: undefined, versions: undefined };
      definition.versions.set(key, version);
    }
    return version;
  }

  private compileCall(node: Expression & { kind: 'call' }, scope: Scope, tail: boolean): Evaluate {
    const { callee } = node;
    if (callee.kind === 'name') return this.compileNamedCall(node, callee.name, scope, tail);
    const find = this.compile(callee, scope);
    const call = this.compileValueCall(node, scope, '', tail);
    return (frame) => {
      const value = find(frame);
      if (value instanceof FunctionValue) return call(frame, value);
      this.warn(`Can't call function on ${typeName(value)}`, node);
      return undefined;
    };
  }

  private compileNamedCall(node: Expression & { kind: 'call' }, name: string, scope: Scope, tail: boolean): Evaluate {
    /** Variables that are closer than any definition. They only count if they hold a function. */
    const variables: Evaluate[] = [];
    if (isSpecial(name)) variables.push(this.compileName(name, scope, node, true));
    let call: Evaluate | undefined;
    let depth = 0;
    for (let s: Scope | undefined = scope; s && !call; s = s.parent) {
      const own = s.functions?.get(name);
      const slot = s.variables.get(name);
      if (own) call = this.compileDefinedCall(node, scope, own, up(depth), tail);
      else if (slot !== undefined) variables.push(read(depth, slot));
      if (s.owner === s) depth++;
      for (let i = (s.libraries?.length ?? 0) - 1; i >= 0 && !call; i--) {
        const library = s.libraries![i]!;
        const used = library.scope.functions?.get(name);
        if (used) call = this.compileDefinedCall(node, scope, used, () => this.enter(library), tail);
      }
    }
    call ??= this.compileBuiltinCall(node, name, scope);
    if (!variables.length) return call;
    const callValue = this.compileValueCall(node, scope, name, tail);
    const otherwise = call;
    return (frame) => {
      for (let i = 0; i < variables.length; i++) {
        const value = variables[i]!(frame);
        if (value instanceof FunctionValue) return callValue(frame, value);
      }
      return otherwise(frame);
    };
  }

  private compileBuiltinCall(node: Expression & { kind: 'call' }, name: string, scope: Scope): Evaluate {
    const named = namedFunctions.get(name);
    if (named) return this.compileNativeCall(node, name, named, scope);
    const run: BuiltinFunction | undefined = functions.get(name);
    if (!run) {
      return () => {
        if (EXPERIMENTAL.has(name)) this.warn(`Experimental builtin function '${name}' is not enabled`, node);
        this.warn(`Ignoring unknown function '${name}'`, node);
        return undefined;
      };
    }
    const [first] = node.args;
    const isQuestion = name === 'is_undef' && node.args.length === 1 && first?.value?.kind === 'name';
    const args = isQuestion ? [this.compileName((first!.value as { name: string }).name, scope, node, true)] : this.compileArguments(node.args, scope);
    const { context } = this;
    const what = `called by '${name}'`;
    return (frame) => {
      const values: Value[] = [];
      try {
        for (let i = 0; i < args.length; i++) values.push(args[i]!(frame));
      } catch (error) {
        throw this.traced(error, what, node);
      }
      this.place = node;
      return run(values, context);
    };
  }

  private compileNativeCall(node: Expression & { kind: 'call' }, name: string, { params, defaults, run }: NamedFunction, scope: Scope): Evaluate {
    const args = this.compileArguments(node.args, scope);
    const plan = this.plan(params, node.args);
    return (frame) => {
      const values = defaults.slice();
      try {
        const saved = this.bind(undefined, plan, args, frame, frame, values, 0, node);
        if (saved) this.restore(saved);
      } catch (error) {
        throw this.traced(error, `called by '${name}'`, node);
      }
      this.place = node;
      return run(values, this.context);
    };
  }

  private compileDefinedCall(
    node: Expression & { kind: 'call' },
    scope: Scope,
    definition: FunctionDefinition,
    findFrame: (frame: Frame) => Frame,
    tail: boolean,
  ): Evaluate {
    const args = this.compileArguments(node.args, scope);
    const plan = this.plan(definition.params, node.args);
    const version = this.withOthers(definition, plan);
    return (frame) => this.call(version, plan, args, frame, findFrame(frame), node, tail, definition.name);
  }

  /** A call of a function that is only known when it comes to it. */
  private compileValueCall(node: Expression & { kind: 'call' }, scope: Scope, name: string, tail: boolean): (frame: Frame, callee: FunctionValue) => Value {
    const args = this.compileArguments(node.args, scope);
    const plans = new Map<FunctionDefinition, Plan>();
    let last: FunctionDefinition | undefined;
    let plan!: Plan;
    let version!: FunctionDefinition;
    return (frame, { definition, frame: outer }) => {
      if (definition !== last) {
        plan = plans.get(definition) ?? this.plan(definition.params, node.args);
        plans.set(definition, plan);
        version = this.withOthers(definition, plan);
        last = definition;
      }
      return this.call(version, plan, args, frame, outer, node, tail, name);
    };
  }

  private call(
    definition: FunctionDefinition,
    plan: Plan,
    args: Evaluate[],
    caller: Frame,
    outer: Frame,
    place: Span,
    tail: boolean,
    name: string,
  ): Value {
    // Of the calls that were made one after the other, the last one is in the trace.
    let lastName = name;
    let lastPlace = place;
    try {
      let body = definition.body ?? this.compileFunctionBody(definition);
      const frame: Frame = new Array(definition.size);
      frame[0] = outer;
      const saved = this.bind(definition, plan, args, caller, outer, frame, 1, place);
      if (tail && !saved) {
        this.tailDefinition = definition;
        this.tailFrame = frame;
        this.tailName = name;
        this.tailPlace = place;
        return TAIL;
      }
      let value = body(frame);
      for (let calls = 0; value === TAIL; calls++) {
        const next = this.tailDefinition;
        lastName = this.tailName;
        lastPlace = this.tailPlace;
        if (calls >= MAX_CALLS) throw new ScadError(`Recursion detected calling function '${lastName}'`, lastPlace);
        body = next.body ?? this.compileFunctionBody(next);
        value = body(this.tailFrame);
      }
      if (saved) this.restore(saved);
      return value;
    } catch (error) {
      throw this.traced(error, `called by '${lastName}'`, lastPlace, `function '${lastName}'`);
    }
  }
}

const isComprehension = ({ kind }: Element): boolean => kind === 'for' || kind === 'loop' || kind === 'if' || kind === 'each' || kind === 'letEach';

function read(depth: number, slot: number): Evaluate {
  switch (depth) {
    case 0:
      return (frame) => frame[slot];
    case 1:
      return (frame) => frame[0][slot];
    case 2:
      return (frame) => frame[0][0][slot];
    default: {
      const find = up(depth);
      return (frame) => find(frame)[slot];
    }
  }
}

function readIfSet(depth: number, slot: number, otherwise: Evaluate): Evaluate {
  const find = read(depth, slot);
  return (frame) => {
    const value = find(frame);
    return value === UNSET ? otherwise(frame) : value;
  };
}
