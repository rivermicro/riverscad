import type { BinaryOperator, Binding, Comprehension, Element, Expression, Statement, UnaryOperator } from './ast';
import type { Token } from './lexer';
import type { Span, SyntaxProblem } from './source';

export interface Parsed {
  statements: Statement[];
  problems: SyntaxProblem[];
  /** There is an `include` inside a statement, which was left out: it takes the text of that file to know what it means. */
  includeInside: boolean;
  /** The file ends where a module's body should be. OpenSCAD takes that as an empty body. */
  bodyMissing: boolean;
}

const PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3, '!=': 3,
  '<': 4, '<=': 4, '>': 4, '>=': 4,
  '|': 5,
  '&': 6,
  '<<': 7, '>>': 7,
  '+': 8, '-': 8,
  '*': 9, '/': 9, '%': 9,
};

const MODIFIERS = new Set(['!', '#', '%', '*']);
const EXPRESSION_START = new Set(['name', 'number', 'string', 'true', 'false', 'undef', '(', '[', '-', '+', '!', '~', 'function', 'let', 'assert', 'echo']);
const MODULE_NAMES = new Set(['name', 'for', 'let', 'assert', 'echo', 'each']);
const COMPREHENSION_START = new Set(['for', 'if', 'each']);
const CLOSING: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** Thrown after reporting a problem, to get back to where parsing can go on. */
class Recover extends Error {}

/** Parses the tokens of a file. Never fails: it reports every problem that it finds and carries on. */
export function parse(tokens: Token[]): Parsed {
  return new Parser(tokens).parse();
}

class Parser {
  private readonly tokens: Token[];
  private readonly result: Parsed;
  private index = 0;
  private token: Token;
  /** The last token that was used. */
  private previous: Token;
  /** Where the innermost statement starts. */
  private statement: Token;

  constructor(all: Token[]) {
    this.tokens = withoutInnerIncludes(all);
    this.result = { statements: [], problems: [], includeInside: this.tokens.length < all.length, bodyMissing: false };
    this.token = this.previous = this.statement = this.tokens[0]!;
  }

  parse(): Parsed {
    const { statements } = this.result;
    while (this.token.type !== 'end') {
      const { type } = this.token;
      if (type === 'use' || type === 'include') {
        const { text: path, file, start, end } = this.next();
        statements.push({ kind: type, path, file, start, end });
      } else if (type === '}') {
        this.report('This "}" closes nothing');
        this.next();
      } else {
        this.recovering(() => this.parseStatement(statements));
      }
    }
    return this.result;
  }

  // ---- Tokens

  private next(): Token {
    const token = (this.previous = this.token);
    if (token.type !== 'end') this.token = this.tokens[++this.index]!;
    return token;
  }

  private accept(type: string): boolean {
    if (this.token.type !== type) return false;
    this.next();
    return true;
  }

  private peek(): string {
    return this.tokens[this.index + 1]?.type ?? 'end';
  }

  /** The end of a node that has just been read. With an include inside, that can be in another file than its start. */
  private endOf(start: Token): number {
    return this.previous.file === start.file ? this.previous.end : start.end;
  }

  // ---- Problems

  private report(message: string, place: Span = this.token, found: Token = this.token): void {
    const last = this.result.problems.at(-1);
    const foundAt = place.file === found.file ? found.start : place.start;
    // One mistake can be noticed several times on the way out of nested code.
    if (last && last.file === place.file && last.foundAt === foundAt) return;
    // A string may span lines, but when something is wrong, then that is likely why.
    for (const token of [this.previous, this.token]) {
      const text = token.type === 'string' ? token.file.text.slice(token.start, token.end) : '';
      if (!text.includes('\n')) continue;
      message = 'This string has no " at the end of its line';
      place = { file: token.file, start: token.start, end: token.start + text.search(/\r?\n/) };
      break;
    }
    this.result.problems.push({ message, file: place.file, start: place.start, end: place.end, foundAt });
  }

  private unexpected(expected: string): never {
    const { type, text, file, start, end } = this.token;
    if (type === 'bad') this.report(text);
    else if (type === 'end' || this.startsNewStatement()) this.report(`Expected ${expected} after this`, this.previous);
    else this.report(`Expected ${expected}, but found ${shorten(file.text.slice(start, end))}`);
    throw new Recover();
  }

  private expect(type: string, expected = type): void {
    if (!this.accept(type)) this.unexpected(expected);
  }

  /** Expects the other half of a bracket. */
  private close(opening: Token, expected = CLOSING[opening.type]!): void {
    if (this.accept(CLOSING[opening.type]!)) return;
    if (this.token.type === 'end' || this.startsNewStatement()) {
      this.report(`This ${opening.type} is never closed`, opening);
      throw new Recover();
    }
    this.unexpected(expected);
  }

  private endStatement(): void {
    if (this.accept(';')) return;
    if (this.token.type === 'bad') this.unexpected(';');
    this.report('Expected ; after this', this.previous);
    // If another statement follows, then nothing else is wrong.
    if (!this.startsNewStatement()) throw new Recover();
  }

  /** Whether another statement seems to start here, though the current one is not complete. */
  private startsNewStatement(): boolean {
    const { type, file, start } = this.token;
    const next = this.peek();
    if (type === 'module' || type === 'use' || type === 'include') return true;
    if (type === 'function' ? next !== 'name' : type !== 'name' || (next !== '=' && next !== '(')) return false;
    // It is on a new line, and not indented like the rest of a statement would be.
    const from = this.statement;
    if (file !== from.file) return true;
    const here = file.position(start);
    const there = file.position(from.start);
    return here.line > there.line && here.column <= there.column;
  }

  /** Runs a parser. After a problem, goes to where the next statement seems to start. */
  private recovering(parse: () => void): void {
    const before = this.index;
    try {
      parse();
      return;
    } catch (error) {
      if (error instanceof RangeError) this.report('This is nested too deeply');
      else if (!(error instanceof Recover)) throw error;
    }
    let braces = 0;
    for (; this.token.type !== 'end'; this.next()) {
      const { type } = this.token;
      if (this.index > before && this.startsNewStatement()) return;
      if (type === '{') braces++;
      else if (type === '}') {
        // This one belongs to the code around the statement.
        if (braces === 0) return;
        if (--braces > 0) continue;
        this.next();
        return;
      } else if (type === ';' && braces === 0) {
        this.next();
        return;
      }
    }
  }

  // ---- Statements

  /** Adds to a list, as there can be none or a group of them. */
  private parseStatement(list: Statement[]): void {
    const start = (this.statement = this.token);
    const { file } = start;
    if (start.type === 'module') {
      this.next();
      const name = this.parseName();
      const params = this.parseParameters();
      const paramsEnd = this.previous.start;
      const body: Statement[] = [];
      if (this.token.type === 'end') this.result.bodyMissing = true;
      else this.parseStatement(body);
      const end = this.endOf(start);
      list.push({ kind: 'moduleDefinition', name: name.text, nameStart: name.start, params, paramsEnd, body, file, start: start.start, end });
    } else if (start.type === 'function') {
      this.next();
      const name = this.parseName();
      const params = this.parseParameters();
      this.expect('=');
      const body = this.parseExpression();
      this.endStatement();
      const end = this.endOf(start);
      list.push({ kind: 'functionDefinition', name: name.text, nameStart: name.start, params, body, file, start: start.start, end });
    } else if (start.type === '{') {
      this.parseBlock(() => this.parseStatement(list));
    } else {
      this.parseChild(list);
    }
  }

  /** What the braces after a module call may contain: modules and functions can't be defined there. */
  private parseChild(list: Statement[]): void {
    const start = (this.statement = this.token);
    if (start.type === ';') {
      this.next();
    } else if (start.type === '{') {
      this.parseBlock(() => this.parseChild(list));
    } else if (start.type === 'name' && this.peek() === '=') {
      this.next();
      this.next();
      const value = this.parseExpression();
      this.endStatement();
      list.push({ kind: 'assignment', name: start.text, value, file: start.file, start: start.start, end: this.endOf(start) });
    } else {
      if (start.type === 'module' || start.type === 'function') {
        this.report(`A ${start.type} can't be defined here, only at the top level or directly in a module`);
        throw new Recover();
      }
      list.push(this.parseModuleCall());
    }
  }

  private parseBlock(parseInner: () => void): void {
    const opening = this.next();
    while (this.token.type !== '}') {
      if (this.token.type === 'end') {
        // If something else took the rest of the file, then that is the problem.
        if (this.previous.type !== 'bad') this.report('This { is never closed', opening);
        return;
      }
      this.recovering(parseInner);
    }
    this.next();
  }

  private parseModuleCall(): Statement {
    let modifiers = '';
    while (MODIFIERS.has(this.token.type)) modifiers += this.next().type;
    const start = this.token;
    const { file } = start;

    if (this.token.type === 'if') {
      this.next();
      const condition = this.parseCondition();
      const then = this.parseChildren();
      const otherwise = this.accept('else') ? this.parseChildren() : undefined;
      return { kind: 'ifStatement', modifiers, condition, then, else: otherwise, file, start: start.start, end: this.endOf(start) };
    }
    if (!MODULE_NAMES.has(this.token.type)) this.unexpected('a statement');
    const name = this.next();
    if (this.token.type !== '(') this.unexpected(name.type === 'name' && !modifiers ? '( or =' : '(');
    const args = this.parseArguments();
    const children = this.parseChildren();
    return { kind: 'moduleCall', modifiers, name: name.text || name.type, nameStart: name.start, args, children, file, start: start.start, end: this.endOf(start) };
  }

  /** The part of a module call or `if` after the parentheses. */
  private parseChildren(): Statement[] {
    const children: Statement[] = [];
    const { type } = this.token;
    if (type === ';') this.next();
    else if (type === '{') this.parseBlock(() => this.parseChild(children));
    else if (type === 'name' && this.peek() === '=') {
      this.report('Expected ; after this', this.previous, this.tokens[this.index + 1]);
      if (!this.startsNewStatement()) throw new Recover();
    } else if (type === 'if' || MODULE_NAMES.has(type) || MODIFIERS.has(type)) children.push(this.parseModuleCall());
    else this.endStatement();
    return children;
  }

  // ---- Lists of parameters and arguments

  private parseName(): Token {
    if (this.token.type !== 'name') this.unexpected('a name');
    return this.next();
  }

  private parseParameters(): Binding[] {
    if (this.token.type !== '(') this.unexpected('(');
    const opening = this.next();
    const params = this.parseBindings([')'], false);
    this.close(opening, ', or )');
    return params;
  }

  private parseArguments(): Binding[] {
    if (this.token.type !== '(') this.unexpected('(');
    const opening = this.next();
    const args = this.parseBindings([')'], true);
    this.close(opening, ', or )');
    return args;
  }

  /** Reads up to one of the closing tokens, or up to what does not fit. There may be one comma too many. */
  private parseBindings(closing: string[], values: boolean): Binding[] {
    const list: Binding[] = [];
    while (!closing.includes(this.token.type)) {
      const start = this.token;
      const { file } = start;
      let name: string | undefined;
      let value: Expression | undefined;
      if (!values || (start.type === 'name' && this.peek() === '=')) {
        name = this.parseName().text;
        if (this.accept('=')) value = this.parseExpression();
      } else {
        value = this.parseExpression();
      }
      list.push({ name, value, file, start: start.start, end: this.endOf(start) });
      if (!this.accept(',')) break;
    }
    return list;
  }

  private parseCondition(): Expression {
    if (this.token.type !== '(') this.unexpected('(');
    const opening = this.next();
    const condition = this.parseExpression();
    this.close(opening);
    return condition;
  }

  // ---- Expressions

  private parseExpression(): Expression {
    const start = this.token;
    const { file } = start;
    switch (start.type) {
      case 'function': {
        this.next();
        const params = this.parseParameters();
        const body = this.parseExpression();
        return { kind: 'function', params, body, file, start: start.start, end: this.endOf(start) };
      }
      case 'let': {
        this.next();
        const args = this.parseArguments();
        const body = this.parseExpression();
        return { kind: 'let', args, body, file, start: start.start, end: this.endOf(start) };
      }
      case 'assert':
      case 'echo': {
        this.next();
        const args = this.parseArguments();
        const body = EXPRESSION_START.has(this.token.type) ? this.parseExpression() : undefined;
        return { kind: start.type, args, body, file, start: start.start, end: this.endOf(start) };
      }
    }
    const condition = this.parseBinary(1);
    if (!this.accept('?')) return condition;
    const then = this.parseExpression();
    this.expect(':');
    const otherwise = this.parseExpression();
    return { kind: 'conditional', condition, then, else: otherwise, file, start: start.start, end: this.endOf(start) };
  }

  /** Reads operators that bind at least as strongly as `minimum`. */
  private parseBinary(minimum: number): Expression {
    const start = this.token;
    let left = this.parseUnary();
    for (;;) {
      const precedence = PRECEDENCE[this.token.type];
      if (precedence === undefined || precedence < minimum) return left;
      const operator = this.next().type as BinaryOperator;
      const right = this.parseBinary(precedence + 1);
      left = { kind: 'binary', operator, left, right, file: start.file, start: start.start, end: this.endOf(start) };
    }
  }

  private parseUnary(): Expression {
    const start = this.token;
    const { type, file } = start;
    if (type === '+') {
      this.next();
      return this.parseUnary(); // it does nothing, not even check for a number
    }
    if (type === '-' || type === '!' || type === '~') {
      this.next();
      const operand = this.parseUnary();
      return { kind: 'unary', operator: type satisfies UnaryOperator, operand, file, start: start.start, end: this.endOf(start) };
    }
    const left = this.parsePostfix();
    if (!this.accept('^')) return left;
    // So -a^b is -(a^b), and a^-b^c is a^(-(b^c)).
    const right = this.parseUnary();
    return { kind: 'binary', operator: '^', left, right, file, start: start.start, end: this.endOf(start) };
  }

  private parsePostfix(): Expression {
    const start = this.token;
    const { file } = start;
    let object = this.parsePrimary();
    for (;;) {
      if (this.token.type === '(') {
        const args = this.parseArguments();
        object = { kind: 'call', callee: object, args, file, start: start.start, end: this.endOf(start) };
      } else if (this.token.type === '[') {
        const opening = this.next();
        const index = this.parseExpression();
        this.close(opening);
        object = { kind: 'index', object, index, file, start: start.start, end: this.endOf(start) };
      } else if (this.accept('.')) {
        const name = this.parseName().text;
        object = { kind: 'member', object, name, file, start: start.start, end: this.endOf(start) };
      } else {
        return object;
      }
    }
  }

  private parsePrimary(): Expression {
    const token = this.token;
    const { type, file, start, end } = token;
    switch (type) {
      case 'name':
        if (this.peek() === '=' && this.startsNewStatement()) {
          this.report('Expected a value after this', this.previous, this.tokens[this.index + 1]);
          throw new Recover();
        }
        this.next();
        return { kind: 'name', name: token.text, file, start, end };
      case 'number':
        this.next();
        return { kind: 'literal', value: token.value, file, start, end };
      case 'string':
        this.next();
        return { kind: 'literal', value: token.text, file, start, end };
      case 'true':
      case 'false':
        this.next();
        return { kind: 'literal', value: type === 'true', file, start, end };
      case 'undef':
        this.next();
        return { kind: 'literal', value: undefined, file, start, end };
      case '(': {
        this.next();
        const inner = this.parseExpression();
        this.close(token);
        return inner;
      }
      case '[':
        return this.parseVector();
      case 'let':
      case 'assert':
      case 'echo':
      case 'function':
        this.report(`Put ( ) around this ${type} and what follows it`);
        throw new Recover();
      case 'for':
      case 'if':
      case 'each':
        this.report(`"${type}" can only be used directly in a list, or as a statement`);
        throw new Recover();
      default:
        return this.unexpected('a value');
    }
  }

  // ---- Lists

  private parseVector(): Expression {
    const opening = this.next();
    const { file, start } = opening;
    const items: Element[] = [];
    while (this.token.type !== ']') {
      const isValue = !this.startsComprehension(this.index, true);
      const item = this.parseElement();
      if (items.length === 0 && isValue && this.accept(':')) {
        const begin = item as Expression;
        const second = this.parseExpression();
        const third = this.accept(':') ? this.parseExpression() : undefined;
        this.close(opening, third ? ']' : ': or ]');
        const end = this.endOf(opening);
        return { kind: 'range', begin, step: third && second, last: third ?? second, file, start, end };
      }
      items.push(item);
      if (!this.accept(',')) break;
    }
    this.close(opening, ', or ]');
    return { kind: 'vector', items, file, start, end: this.endOf(opening) };
  }

  /** Whether what starts at a token is for, if or each, possibly after let(...) and in parentheses. */
  private startsComprehension(index: number, maybeInParentheses: boolean): boolean {
    for (;;) {
      const { type } = this.tokens[index]!;
      if (COMPREHENSION_START.has(type)) return true;
      if (type === '(' && maybeInParentheses) {
        maybeInParentheses = false;
        index++;
      } else if (type === 'let' && this.tokens[index + 1]!.type === '(') {
        maybeInParentheses = true;
        let depth = 0;
        do {
          index++;
          const { type: inner } = this.tokens[index]!;
          if (inner === '(') depth++;
          else if (inner === ')') depth--;
          else if (inner === 'end') return false;
        } while (depth > 0);
        index++;
      } else {
        return false;
      }
    }
  }

  private parseElement(): Element {
    if (!this.startsComprehension(this.index, true)) return this.parseExpression();
    if (this.token.type !== '(') return this.parseComprehension();
    const opening = this.next();
    const inner = this.parseComprehension();
    this.close(opening);
    return inner;
  }

  private parseComprehension(): Comprehension {
    const start = this.next();
    const { type, file } = start;
    if (type === 'each') {
      const body = this.parseElement();
      return { kind: 'each', body, file, start: start.start, end: this.endOf(start) };
    }
    if (type === 'if') {
      const condition = this.parseCondition();
      const then = this.parseElement();
      const otherwise = this.accept('else') ? this.parseElement() : undefined;
      return { kind: 'if', condition, then, else: otherwise, file, start: start.start, end: this.endOf(start) };
    }
    if (type === 'let') {
      const args = this.parseArguments();
      const body = this.parseElement() as Comprehension; // or this would have been an expression
      return { kind: 'letEach', args, body, file, start: start.start, end: this.endOf(start) };
    }
    if (this.token.type !== '(') this.unexpected('(');
    const opening = this.next();
    const args = this.parseBindings([')', ';'], true);
    if (this.accept(';')) {
      const condition = this.parseExpression();
      this.expect(';');
      const update = this.parseBindings([')'], true);
      this.close(opening, ', or )');
      const body = this.parseElement();
      return { kind: 'loop', init: args, condition, update, body, file, start: start.start, end: this.endOf(start) };
    }
    this.close(opening, ', ; or )');
    const body = this.parseElement();
    return { kind: 'for', args, body, file, start: start.start, end: this.endOf(start) };
  }
}

const shorten = (text: string) => (text.length > 30 ? `${text.slice(0, 28)}...` : text);

/** Keeps only an `include` that stands between statements at the top level. */
function withoutInnerIncludes(tokens: Token[]): Token[] {
  if (!tokens.some((token) => token.type === 'include')) return tokens;
  let depth = 0;
  let between = true;
  let inner = false;
  const kept = tokens.filter(({ type }) => {
    if (type === 'include') {
      if (!between) inner = true;
      return between;
    }
    if (type === '(' || type === '[' || type === '{') depth++;
    else if (type === ')' || type === ']' || type === '}') depth = Math.max(0, depth - 1);
    between = depth === 0 && (type === ';' || type === '}' || type === 'use');
    return true;
  });
  return inner ? kept : tokens;
}
