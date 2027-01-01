// What the names in a file stand for, as far as that file tells. Works on tokens rather than
// on the syntax tree, as it is needed most while the code around the cursor is not finished.

import { type Token, tokenize } from '../lang/lexer.ts';
import type { SourceFile } from '../lang/source';

export type Kind = 'variable' | 'function' | 'module';

export interface Definition {
  kind: Kind;
  name: string;
  file: SourceFile;
  /** Where the name is. */
  start: number;
  end: number;
  /** Where the whole definition starts, with its comment before that. */
  from: number;
  /** In functions and modules, and in variables with a function as their value. */
  params?: Parameter[];
  /** It can only be used after this place. */
  visibleFrom: number;
}

export interface Parameter {
  definition: Definition;
  /** As it is in the source, with the default value. */
  text: string;
}

export interface Scope {
  start: number;
  end: number;
  parent?: Scope;
  definitions: Definition[];
}

export interface Call {
  kind: 'function' | 'module';
  name: string;
  nameStart: number;
  /** Just after the opening parenthesis, and just before the closing one. */
  start: number;
  end: number;
  args: { start: number; name?: string }[];
  scope: Scope;
}

/** A name in the source, and what it could stand for there. */
export interface Reference {
  name: string;
  start: number;
  end: number;
  scope: Scope;
  /** `new` is where something gets its name, and `member` is the x in v.x. */
  role: 'value' | 'call' | 'module' | 'argument' | 'new' | 'member';
  /** The call that this is an argument of, if the argument starts with it. */
  call?: Call;
}

export interface FileReference {
  kind: 'use' | 'include';
  path: string;
  start: number;
  end: number;
}

export interface Outline {
  file: SourceFile;
  /** What the file offers to others, in the order of the source. */
  top: (Definition | FileReference)[];
  root: Scope;
  /** Inner ones after those around them. */
  scopes: Scope[];
  references: Reference[];
  calls: Call[];
  files: FileReference[];
}

export function readOutline(file: SourceFile): Outline {
  return new Reader(file).read();
}

const MODIFIERS = new Set(['!', '#', '%', '*']);
const STATEMENT_WORDS = new Set(['let', 'for', 'echo', 'assert', 'each']);
/** What can only come after the end of an expression, however broken that is. */
const EXPRESSION_END = new Set([',', ')', ']', '{', '}', ';', 'end', 'module', 'use', 'include']);

class Reader {
  private readonly file: SourceFile;
  private readonly tokens: Token[];
  private readonly outline: Outline;
  private index = 0;

  constructor(file: SourceFile) {
    this.file = file;
    this.tokens = tokenize(file).tokens;
    const root: Scope = { start: 0, end: file.text.length, definitions: [] };
    this.outline = { file, top: [], root, scopes: [root], references: [], calls: [], files: [] };
  }

  read(): Outline {
    const { root } = this.outline;
    try {
      while (this.type !== 'end') {
        const before = this.index;
        this.readStatement(root);
        if (this.index === before) this.index++; // it fits nowhere
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error; // nested too deeply: what was found so far has to do
    }
    return this.outline;
  }

  // ---- Tokens

  private get token(): Token {
    return this.tokens[this.index]!;
  }

  private get type(): string {
    return this.token.type;
  }

  private peek(offset = 1): string {
    return this.tokens[this.index + offset]?.type ?? 'end';
  }

  private next(): Token {
    const { token } = this;
    if (token.type !== 'end') this.index++;
    return token;
  }

  private accept(type: string): boolean {
    if (this.type !== type) return false;
    this.next();
    return true;
  }

  /** The end of what has been read so far. While typing, the cursor is often after it, but belongs to it. */
  private here(): number {
    return this.token.start;
  }

  // ---- Results

  private open(parent: Scope): Scope {
    const scope: Scope = { start: this.here(), end: this.file.text.length, parent, definitions: [] };
    this.outline.scopes.push(scope);
    return scope;
  }

  private define(scope: Scope, kind: Kind, { text: name, start, end }: Token, from = start, visibleFrom = scope.start): Definition {
    const definition: Definition = { kind, name, file: this.file, start, end, from, visibleFrom };
    scope.definitions.push(definition);
    if (scope === this.outline.root) this.outline.top.push(definition);
    return definition;
  }

  private refer({ text: name, start, end }: Token, scope: Scope, role: Reference['role'], call?: Call): void {
    this.outline.references.push({ name, start, end, scope, role, call });
  }

  // ---- Statements

  private readStatement(scope: Scope): void {
    const { token } = this;
    switch (token.type) {
      case 'use':
      case 'include': {
        this.next();
        const reference: FileReference = { kind: token.type, path: token.text, start: token.start, end: token.end };
        this.outline.files.push(reference);
        this.outline.top.push(reference);
        return;
      }
      case 'module':
        this.next();
        this.readModule(scope, token);
        return;
      case 'function':
        this.next();
        this.readFunction(scope, token);
        return;
      case '{':
        this.readBlock(scope);
        return;
      case 'name':
        if (this.peek() === '=') {
          this.next();
          this.next();
          this.refer(token, scope, 'new');
          const definition = this.define(scope, 'variable', token);
          definition.params = this.readValue(scope);
          this.accept(';');
          return;
        }
    }
    this.readModuleCall(scope);
  }

  /** Braces on their own only group statements. */
  private readBlock(scope: Scope): void {
    this.next();
    while (this.type !== '}' && this.type !== 'end') {
      const before = this.index;
      this.readStatement(scope);
      if (this.index === before) this.index++;
    }
    this.accept('}');
  }

  private readModule(scope: Scope, { start }: Token): void {
    if (!this.token.text) return;
    const name = this.next();
    this.refer(name, scope, 'new');
    const definition = this.define(scope, 'module', name, start);
    if (this.type !== '(') return;
    const inner = this.open(scope);
    definition.params = this.readParameters(inner);
    if (this.peek(0) !== 'end') this.readStatement(inner);
    inner.end = this.here();
  }

  private readFunction(scope: Scope, { start }: Token): void {
    if (!this.token.text) return;
    const name = this.next();
    this.refer(name, scope, 'new');
    const definition = this.define(scope, 'function', name, start);
    if (this.type !== '(') return;
    const inner = this.open(scope);
    definition.params = this.readParameters(inner);
    if (this.accept('=')) this.readExpression(inner);
    inner.end = this.here();
    this.accept(';');
  }

  private readModuleCall(scope: Scope): void {
    while (MODIFIERS.has(this.type)) this.next();
    const { token } = this;
    if (token.type === 'if') {
      this.next();
      if (this.type === '(') this.readGroup(scope);
      this.readChildren(scope);
      if (this.accept('else')) this.readChildren(scope);
      return;
    }
    if (token.type !== 'name' && !STATEMENT_WORDS.has(token.type)) return;
    // Another one follows, so the code before it is not finished.
    if (this.peek() === '=') return;
    this.next();
    const binds = token.type === 'for' || token.type === 'let' || token.text === 'intersection_for';
    this.refer(token, scope, 'module');
    if (this.type !== '(') return;
    if (binds) {
      const inner = this.open(scope);
      this.readBindings(inner);
      this.readChildren(inner);
      inner.end = this.here();
    } else {
      this.readArguments(scope, 'module', token);
      this.readChildren(scope);
    }
  }

  /** What belongs to a module call has names of its own. */
  private readChildren(parent: Scope): void {
    if (this.accept(';') || this.type === 'end' || this.type === '}') return;
    const scope = this.open(parent);
    if (this.type === '{') this.readBlock(scope);
    else this.readModuleCall(scope);
    scope.end = this.here();
  }

  // ---- Expressions

  /** Returns the parameters if the value is a function. */
  private readValue(scope: Scope): Parameter[] | undefined {
    if (this.type !== 'function' || this.peek() !== '(') {
      this.readExpression(scope);
      return undefined;
    }
    this.next();
    return this.readFunctionValue(scope);
  }

  private readFunctionValue(scope: Scope): Parameter[] {
    const inner = this.open(scope);
    const params = this.readParameters(inner);
    this.readExpression(inner);
    inner.end = this.here();
    return params;
  }

  private readExpression(scope: Scope): void {
    // Which "?" and "if" are still without their other half. What comes after let(...)
    // goes as far as it can, but not past a ":" or "else" that belongs to the code around it.
    let questions = 0;
    let conditions = 0;
    let previous = '';
    for (;;) {
      const { token } = this;
      const { type } = token;
      if (EXPRESSION_END.has(type)) return;
      if (type === ':' && questions-- === 0) return;
      if (type === 'else' && conditions-- === 0) return;
      if (type === '(' || type === '[') {
        this.readGroup(scope);
      } else if (type === 'function') {
        if (this.peek() === 'name') return;
        this.next();
        if (this.type !== '(') return;
        this.readFunctionValue(scope);
      } else if ((type === 'let' || type === 'for') && this.peek() === '(') {
        this.next();
        const inner = this.open(scope);
        this.readBindings(inner);
        this.readExpression(inner);
        inner.end = this.here();
      } else if (token.text && type !== 'string' && type !== 'number') {
        if (type === 'name' && this.peek() === '=') return; // another statement
        this.next();
        if (type === 'if') conditions++;
        if (previous === '.') {
          this.refer(token, scope, 'member');
        } else if (this.type === '(') {
          this.refer(token, scope, 'call');
          if (type !== 'if') this.readArguments(scope, 'function', token);
        } else {
          this.refer(token, scope, 'value');
        }
      } else {
        if (type === '?') questions++;
        this.next();
      }
      previous = type;
    }
  }

  /** Anything in brackets that is not about parameters. */
  private readGroup(scope: Scope): void {
    const closing = this.next().type === '(' ? ')' : ']';
    for (;;) {
      // f(1)(x = 2) gives an argument to something that has no name.
      if (this.type === 'name' && this.peek() === '=') {
        this.refer(this.next(), scope, 'argument');
        this.next();
      }
      this.readExpression(scope);
      if (this.accept(closing)) return;
      if (!this.accept(',') && !this.accept(':')) return;
    }
  }

  private readArguments(scope: Scope, kind: Call['kind'], { text: name, start: nameStart }: Token): void {
    const start = this.next().end;
    const call: Call = { kind, name, nameStart, start, end: this.file.text.length, args: [], scope };
    this.outline.calls.push(call);
    do {
      const { token } = this;
      if (token.type === ')') break;
      const isNamed = token.type === 'name' && this.peek() === '=';
      call.args.push({ start: token.start, name: isNamed ? token.text : undefined });
      if (isNamed) {
        this.refer(token, scope, 'argument', call);
        this.next();
        this.next();
      }
      const first = this.outline.references.length;
      this.readExpression(scope);
      const reference = this.outline.references[first];
      if (!isNamed && reference?.start === token.start) reference.call = call;
    } while (this.accept(','));
    call.end = this.here();
    this.accept(')');
  }

  /** What `for` and `let` define. Each can be used in the ones after it. */
  private readBindings(scope: Scope): void {
    this.next();
    let updates = false;
    for (;;) {
      const { token } = this;
      if (token.type === ')') break;
      if (token.type === 'name' && ['=', ',', ';', ')', 'end'].includes(this.peek())) {
        this.next();
        // for (i = 0; i < 5; i = i + 1) changes i, rather than defining another.
        const known = updates && scope.definitions.some(({ name }) => name === token.text);
        this.refer(token, scope, known ? 'value' : 'new');
        const definition = known ? undefined : this.define(scope, 'variable', token, token.start, Infinity);
        const params = this.accept('=') ? this.readValue(scope) : undefined;
        if (definition) {
          definition.params = params;
          definition.visibleFrom = this.here();
        }
      } else {
        this.readExpression(scope);
      }
      if (this.accept(';')) updates = true;
      else if (!this.accept(',')) break;
    }
    this.accept(')');
  }

  private readParameters(scope: Scope): Parameter[] {
    this.next();
    const params: Parameter[] = [];
    while (this.type === 'name') {
      const name = this.next();
      this.refer(name, scope, 'new');
      const definition = this.define(scope, 'variable', name);
      if (this.accept('=')) this.readValue(scope);
      const end = this.tokens[this.index - 1]!.end;
      params.push({ definition, text: this.file.text.slice(name.start, end) });
      if (!this.accept(',')) break;
    }
    // A default value can't use the other parameters.
    for (const { definition } of params) definition.visibleFrom = this.here();
    this.accept(')');
    return params;
  }
}
