// The syntax tree. Every node knows the exact piece of source that it came from.

import type { Span } from './source';

/** `name = value`, a parameter with or without a default, or an argument with or without a name. */
export interface Binding extends Span {
  name?: string;
  value?: Expression;
}

export type UnaryOperator = '-' | '!' | '~';
export type BinaryOperator =
  | '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '|' | '&' | '<<' | '>>' | '+' | '-' | '*' | '/' | '%' | '^';

export type Expression = Span &
  (
    | { kind: 'literal'; value: number | string | boolean | undefined }
    | { kind: 'name'; name: string }
    | { kind: 'unary'; operator: UnaryOperator; operand: Expression }
    | { kind: 'binary'; operator: BinaryOperator; left: Expression; right: Expression }
    | { kind: 'conditional'; condition: Expression; then: Expression; else: Expression }
    | { kind: 'vector'; items: Element[] }
    | { kind: 'range'; begin: Expression; step?: Expression; last: Expression }
    | { kind: 'index'; object: Expression; index: Expression }
    | { kind: 'member'; object: Expression; name: string }
    | { kind: 'call'; callee: Expression; args: Binding[] }
    | { kind: 'function'; params: Binding[]; body: Expression }
    | { kind: 'let'; args: Binding[]; body: Expression }
    | { kind: 'assert' | 'echo'; args: Binding[]; body?: Expression }
  );

/** What only a vector can contain, as it stands for any number of values. */
export type Comprehension = Span &
  (
    | { kind: 'for'; args: Binding[]; body: Element }
    | { kind: 'loop'; init: Binding[]; condition: Expression; update: Binding[]; body: Element }
    | { kind: 'if'; condition: Expression; then: Element; else?: Element }
    | { kind: 'each'; body: Element }
    | { kind: 'letEach'; args: Binding[]; body: Comprehension }
  );

export type Element = Expression | Comprehension;

/** In the order of the source. Braces that only group statements leave no trace, as they have no meaning. */
export type Statement = Span &
  (
    | { kind: 'assignment'; name: string; value: Expression }
    | { kind: 'functionDefinition'; name: string; nameStart: number; params: Binding[]; body: Expression }
    | { kind: 'moduleDefinition'; name: string; nameStart: number; params: Binding[]; paramsEnd: number; body: Statement[] }
    | { kind: 'moduleCall'; modifiers: string; name: string; nameStart: number; args: Binding[]; children: Statement[] }
    | { kind: 'ifStatement'; modifiers: string; condition: Expression; then: Statement[]; else?: Statement[] }
    | { kind: 'use' | 'include'; path: string }
  );
