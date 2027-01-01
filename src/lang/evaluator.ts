// Runs a model: what its statements do. Expressions are next door.

import type { Statement } from './ast';
import {
  type Block,
  ExpressionCompiler,
  type Frame,
  isSpecial,
  type Library,
  type ModuleDefinition,
  type Produce as ProduceAny,
  ScadError,
  type Scope,
  UNSET,
  up,
} from './expressions.ts';
import type { FunctionContext } from './functions';
import type { Log } from './log';
import { type BuiltinModule, type ModuleContext, modules } from './modules.ts';
import { constantNumber } from './print.ts';
import { Random } from './random.ts';
import type { Span } from './source';
import type { TreeNode } from './tree';
import { isTrue, print, Range, type Value } from './values.ts';

/** A model, or a file that one uses. */
export interface FileProgram {
  /** Without `include`. */
  statements: Statement[];
  /** The files that it uses, in order. */
  uses: FileProgram[];
}

/** The children of a module call, and where they were written. */
interface Children {
  block: Block;
  frame: Frame;
}

type Produce = ProduceAny<TreeNode>;
type ModuleCall = Statement & { kind: 'moduleCall' };

// A module has these in its frame, before its parameters.
const CHILDREN = 1;
const COUNT = 2;
const FIRST_PARAMETER = 3;

/** A range of children is to have fewer than this. */
const MAX_CHILDREN = 10_000;
/** Of a long trace, this many from both ends. */
const SHOWN_FRAMES = 12;

export interface EvaluatorOptions {
  log: Log;
  /** `$` variables that are set from the start, such as $preview. */
  specials: Record<string, Value>;
  /** Where a data file is that is named in a source file. */
  findFile(name: string, from: string): string;
  readFile(path: string): string | undefined;
  /** For random numbers without a seed. */
  seed: number;
}

export class Evaluator extends ExpressionCompiler {
  private readonly moduleStack: string[] = [];
  private readonly libraries = new Map<FileProgram, Library>();
  protected readonly context: FunctionContext & ModuleContext;

  constructor({ log, specials, findFile, readFile, seed }: EvaluatorOptions) {
    super(log);
    for (const [name, value] of Object.entries(specials)) this.cells[this.cellFor(name)] = value;
    this.context = {
      warn: (message, hasPlace = true) => this.warn(message, hasPlace ? this.place : undefined),
      error: (message, hasPlace = true) => log.report('ERROR', message, hasPlace ? this.place : undefined),
      deprecate: (message, hasPlace = true) => log.report('DEPRECATED', message, hasPlace ? this.place : undefined),
      special: (name) => {
        const value = this.cells[this.cellFor(name)];
        return value === UNSET ? undefined : value;
      },
      findFile: (name) => findFile(name, this.place.file.path),
      readFile,
      random: new Random(seed),
      moduleStack: this.moduleStack,
      impure: false,
    };
  }

  /** Runs a model. After an error, the result is what there was until then. */
  run(program: FileProgram): TreeNode[] {
    const nodes: TreeNode[] = [];
    try {
      const { template, assign, calls } = this.compileBlock(program.statements, this.newFileScope(program));
      const frame = template!.slice();
      for (const run of assign) run(frame);
      for (const call of calls as Produce[]) call(frame, nodes);
    } catch (error) {
      const known = this.traced(error, '', program.statements[0]!, 'the model');
      if (!(known instanceof ScadError)) throw error;
      known.trace.pop();
      this.report(known);
    }
    return nodes;
  }

  private report({ message, place, trace }: ScadError): void {
    this.log.report('ERROR', message, place);
    const excluded = trace.length - 2 * SHOWN_FRAMES;
    for (const [i, [text, at]] of trace.entries()) {
      if (excluded > 0 && i === SHOWN_FRAMES) this.log.report('TRACE', `  *** Excluding ${excluded} frames ***`);
      if (text && (i < SHOWN_FRAMES || i >= trace.length - SHOWN_FRAMES)) this.log.report('TRACE', text, at);
    }
  }

  // ---- Files

  private newFileScope(program: FileProgram): Scope {
    const scope = this.newScope(undefined, true);
    scope.libraries = program.uses.map((used) => {
      const known = this.libraries.get(used);
      if (known) return known;
      const library: Library = { scope: undefined!, statements: used.statements };
      this.libraries.set(used, library);
      library.scope = this.newFileScope(used);
      this.define(used.statements, library.scope);
      return library;
    });
    return scope;
  }

  /** Makes functions and modules known. They can be used before the place where they are defined. */
  private define(statements: Statement[], scope: Scope): void {
    for (const node of statements) {
      if (node.kind === 'functionDefinition') {
        const { name, params, body, file, start, end } = node;
        scope.functions ??= new Map();
        scope.functions.set(name, this.defineFunction({ kind: 'function', params, body, file, start, end }, scope, name));
      } else if (node.kind === 'moduleDefinition') {
        scope.modules ??= new Map();
        scope.modules.set(node.name, { node, ...this.newDefinition(node.name, scope, node.params) });
      }
    }
  }

  /** The variables of a used file. OpenSCAD works them out again each time that something in it is called. */
  protected enter(library: Library): Frame {
    if (library.frame) return library.frame;
    const { context } = this;
    const before = context.impure;
    context.impure = false;
    const block = (library.block ??= this.compileBlock(library.statements, library.scope));
    const frame = block.template!.slice();
    const saved = this.save(block.cells);
    for (const assign of block.assign) assign(frame);
    this.restore(saved);
    // The difference can only be seen by what else this does, or depends on.
    if (!context.impure) library.frame = frame;
    context.impure ||= before;
    return frame;
  }

  // ---- Statements

  /** Compiles statements that belong in a scope, and need one. */
  private compileBlock(statements: Statement[], scope: Scope, params: string[] = []): Block {
    if (!scope.functions && !scope.modules) this.define(statements, scope);

    // The last value counts, in the place of the first.
    const assignments = new Map<string, { node: Statement & { kind: 'assignment' }; place: Span }>();
    for (const node of statements) {
      if (node.kind !== 'assignment') continue;
      assignments.set(node.name, { node, place: assignments.get(node.name)?.place ?? node });
      if (!isSpecial(node.name)) this.addVariable(scope, node.name);
    }
    const cells: number[] = [];
    const assign = Array.from(assignments, ([name, { node, place }]) => {
      const value = this.compile(node.value, scope);
      const isLiteral = node.value.kind === 'literal' || constantNumber(node.value) !== undefined;
      const overwritten = isLiteral && params.includes(name);
      const evaluate = (frame: Frame) => {
        if (overwritten) this.warn(`Parameter "${name}" is overwritten with a literal`, node);
        try {
          return value(frame);
        } catch (error) {
          if (place === node) throw this.traced(error, `assignment to "${name}"`, node);
          this.traced(error, `overwritten assignment to "${name}" (this is where the assignment is evaluated)`, place);
          throw this.traced(error, `overwriting assignment to "${name}"`, node);
        }
      };
      if (!isSpecial(name)) {
        const slot = scope.variables.get(name)!;
        return (frame: Frame) => void (frame[slot] = evaluate(frame));
      }
      const cell = this.cellFor(name);
      cells.push(cell);
      return (frame: Frame) => void (this.cells[cell] = evaluate(frame));
    });
    const calls = statements.flatMap((node) => this.compileStatement(node, scope) ?? []);
    return { template: Array<Value>(scope.size).fill(UNSET), cells, assign, calls };
  }

  /** Compiles what is between braces. */
  private compileInner(statements: Statement[], parent: Scope): Block {
    if (statements.some((node) => node.kind === 'assignment')) return this.compileBlock(statements, this.newScope(parent, true));
    return { cells: [], assign: [], calls: statements.flatMap((node) => this.compileStatement(node, parent) ?? []) };
  }

  /** Runs all of a block, or only some of its module calls. */
  private runBlock({ template, cells, assign, calls: all }: Block, outer: Frame, out: TreeNode[], only?: number[]): void {
    const calls = all as Produce[];
    if (!template) {
      if (only) for (const index of only) calls[index]!(outer, out);
      else for (const call of calls) call(outer, out);
      return;
    }
    const frame = template.slice();
    frame[0] = outer;
    const saved = cells.length ? this.save(cells) : undefined;
    for (const run of assign) run(frame);
    if (only) for (const index of only) calls[index]!(frame, out);
    else for (const call of calls) call(frame, out);
    if (saved) this.restore(saved);
  }

  private compileStatement(node: Statement, scope: Scope): Produce | undefined {
    if (node.kind !== 'moduleCall' && node.kind !== 'ifStatement') return undefined;
    if (node.modifiers.includes('*')) return undefined;
    const run = node.kind === 'ifStatement' ? this.compileIf(node, scope) : this.compileModuleCall(node, scope);
    const name = node.kind === 'ifStatement' ? 'if' : node.name;
    return (frame, out) => {
      try {
        run(frame, out);
      } catch (error) {
        throw this.traced(error, `called by '${name}'`, node, `module '${name}'`);
      }
    };
  }

  private compileIf(node: Statement & { kind: 'ifStatement' }, scope: Scope): Produce {
    const condition = this.compile(node.condition, scope);
    const then = this.compileInner(node.then, scope);
    const otherwise = node.else && this.compileInner(node.else, scope);
    return (frame, out) => {
      const chosen = isTrue(condition(frame)) ? then : otherwise;
      if (!chosen) return;
      const group = newGroup(node);
      this.runBlock(chosen, frame, group.children);
      out.push(group);
    };
  }

  private compileModuleCall(node: ModuleCall, scope: Scope): Produce {
    const { name } = node;
    let depth = 0;
    for (let s: Scope | undefined = scope; s; s = s.parent) {
      const own = s.modules?.get(name);
      if (own) return this.compileUserModule(node, scope, own, up(depth));
      if (s.owner === s) depth++;
      for (const library of [...(s.libraries ?? [])].reverse()) {
        const used = library.scope.modules?.get(name);
        if (used) return this.compileUserModule(node, scope, used, () => this.enter(library));
      }
    }
    switch (name) {
      case 'for':
      case 'intersection_for':
        return this.compileForModule(node, scope);
      case 'let':
        return this.compileLetModule(node, scope);
      case 'echo':
      case 'assert':
        return this.compileEchoOrAssert(node, scope);
      case 'children':
        return this.compileChildren(node, scope);
    }
    const builtin = modules.get(name);
    if (builtin) return this.compileBuiltinModule(node, scope, builtin);
    return () => {
      if (name === 'roof') this.warn(`Experimental builtin module '${name}' is not enabled`, node);
      this.warn(`Ignoring unknown module '${name}'`, node);
    };
  }

  private compileUserModule(
    node: ModuleCall,
    scope: Scope,
    original: ModuleDefinition,
    findFrame: (frame: Frame) => Frame,
  ): Produce {
    const plan = this.plan(original.params, node.args);
    const definition = this.withOthers(original, plan);
    const args = this.compileArguments(node.args, scope);
    const children = this.compileInner(node.children, scope);
    const { name, params } = original;
    const first = FIRST_PARAMETER;
    // OpenSCAD gives the line where the parameters end.
    const { file, paramsEnd } = definition.node;
    const place = { file, start: paramsEnd, end: paramsEnd + 1 };
    return (caller, out) => {
      const outer = findFrame(caller);
      const body = definition.body ?? this.compileModuleBody(definition);
      const frame = body.template!.slice();
      frame[0] = outer;
      frame[CHILDREN] = { block: children, frame: caller } satisfies Children;
      frame[COUNT] = children.calls.length;
      const saved = this.bind(definition, plan, args, caller, outer, frame, first, node);
      const savedOwn = body.cells.length ? this.save(body.cells) : undefined;
      const group = newGroup(node);
      this.moduleStack.push(name);
      // For the trace, should anything go wrong in there.
      const given = params.map(({ cell }, i) => (cell === undefined ? frame[first + i] : this.cells[cell]));
      for (const assign of body.assign) assign(frame);
      try {
        for (const call of body.calls as Produce[]) call(frame, group.children);
      } catch (error) {
        const shown = params.map((param, i) => `${param.name} = ${print(given[i])}`).join(', ');
        throw this.traced(error, `call of '${name}(${shown})'`, place);
      }
      this.moduleStack.pop();
      if (savedOwn) this.restore(savedOwn);
      if (saved) this.restore(saved);
      out.push(group);
    };
  }

  private compileModuleBody(definition: ModuleDefinition): Block {
    const scope = this.newScope(definition.scope, true);
    scope.isModule = true;
    scope.size = COUNT;
    this.addVariable(scope, '$children');
    this.declareParams(scope, definition);
    const params = ['$children', ...definition.params.map(({ name }) => name)];
    return (definition.body = this.compileBlock(definition.node.body, scope, params));
  }

  private compileBuiltinModule(node: ModuleCall, scope: Scope, { params, takesChildren, build }: BuiltinModule): Produce {
    const plan = this.plan(
      params.map((name) => ({ name })),
      node.args,
    );
    const args = this.compileArguments(node.args, scope);
    const block = takesChildren ? this.compileInner(node.children, scope) : undefined;
    const hasUseless = !takesChildren && this.hasCalls(node.children);
    return (frame, out) => {
      const values = Array<Value>(params.length).fill(undefined);
      const saved = this.bind(undefined, plan, args, frame, frame, values, 0, node);
      this.place = node;
      if (hasUseless) this.warnAboutChildren(node);
      const shape = build(values, this.context);
      const made = Object.assign(shape, { children: [], modifiers: node.modifiers, source: node }) as TreeNode;
      if (block) this.runBlock(block, frame, made.children);
      if (saved) this.restore(saved);
      out.push(made);
    };
  }

  private compileForModule(node: ModuleCall, scope: Scope): Produce {
    if (!node.args.length) return (_, out) => void out.push(newGroup(node, node.name === 'for' ? 'group' : 'intersection'));
    const loop = this.compileFor<TreeNode>(node.args, scope, node, node.children, (inner) => {
      const block = this.compileInner(node.children, inner);
      return (frame, out) => this.runBlock(block, frame, out);
    });
    return (frame, out) => {
      const group = newGroup(node, node.name === 'for' ? 'group' : 'intersection');
      loop(frame, group.children);
      out.push(group);
    };
  }

  private compileLetModule(node: ModuleCall, scope: Scope): Produce {
    const { inner, enter, cells } = this.compileLet(node.args, scope, node);
    const block = this.compileInner(node.children, inner);
    return (frame, out) => {
      const group = newGroup(node);
      const saved = cells.length ? this.save(cells) : undefined;
      this.runBlock(block, enter(frame), group.children);
      if (saved) this.restore(saved);
      out.push(group);
    };
  }

  private compileEchoOrAssert(node: ModuleCall, scope: Scope): Produce {
    const check = node.name === 'echo' ? this.compileEcho(node.args, scope) : this.compileAssert(node.args, scope, node);
    const block = this.compileInner(node.children, scope);
    return (frame, out) => {
      check(frame);
      if (!block.calls.length) return;
      const group = newGroup(node);
      this.runBlock(block, frame, group.children);
      if (group.children.length) out.push(group);
    };
  }

  private compileChildren(node: ModuleCall, scope: Scope): Produce {
    let module: Scope | undefined = scope;
    let depth = 0;
    while (module && !module.isModule) {
      if (module.owner === module) depth++;
      module = module.parent;
    }
    const args = this.compileArguments(node.args, scope);
    const hasOwn = this.hasCalls(node.children);
    if (!module) return () => hasOwn && this.warnAboutChildren(node);
    const findFrame = up(depth);
    return (caller, out) => {
      if (hasOwn) this.warnAboutChildren(node);
      const { block, frame } = findFrame(caller)[CHILDREN] as Children;
      const values = args.map((arg) => arg(caller));
      const only = values.length ? this.toChildIndexes(values[0], block.calls.length, node) : undefined;
      if (values.length && !only) return;
      const group = newGroup(node);
      this.runBlock(block, frame, group.children, only);
      out.push(group);
    };
  }

  private hasCalls(statements: Statement[]): boolean {
    return statements.some((node) => node.kind === 'moduleCall' || node.kind === 'ifStatement');
  }

  private warnAboutChildren(node: ModuleCall): void {
    this.warn(`module ${node.name}() does not support child modules`, node);
  }

  /** Which children are asked for. Undefined if that makes no sense. */
  private toChildIndexes(value: Value, count: number, place: Span): number[] | undefined {
    const problem = (v: Value, end = '') => this.warn(`Bad parameter type (${print(v)}) for children, only accept: empty, number, vector, range${end}`, place);
    const check = (number: number): number[] => {
      const index = Math.trunc(number);
      if (index >= 0 && index < count) return [index];
      this.warn(`Children index (${index}) out of bounds (${count} children)`, place);
      return [];
    };
    if (typeof value === 'number') {
      const found = check(value);
      return found.length ? found : undefined;
    }
    if (Array.isArray(value)) {
      return value.flatMap((item) => {
        if (typeof item === 'number') return check(item);
        problem(item, '.');
        return [];
      });
    }
    if (value instanceof Range) {
      const { length } = value;
      if (length >= MAX_CHILDREN) {
        this.warn(`Bad range parameter for children: too many elements (${toCount(length)})`, place);
        return undefined;
      }
      return Array.from({ length }, (_, i) => check(value.at(i))).flat();
    }
    problem(value);
    return undefined;
  }
}

const toCount = (length: number) => Math.min(length, 0xffffffff);

const newGroup = (source: Statement & { modifiers: string }, type: 'group' | 'intersection' = 'group'): TreeNode => ({
  type,
  children: [],
  modifiers: source.modifiers,
  source,
});
