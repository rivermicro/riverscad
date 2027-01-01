import type { LogLine, SourceLocation } from '../engine/protocol';

const KINDS = { error: 'error', warning: 'warning', echo: 'message' } as const;

const isTrace = ({ text }: LogLine) => text.startsWith('TRACE:');

/** The list of messages below the model. Errors always open it. */
export class Messages {
  private readonly button: HTMLElement;
  private readonly counts: HTMLElement;
  private readonly log: HTMLElement;

  constructor(
    private readonly section: HTMLElement,
    private isOpen: boolean,
    private readonly onToggle: (isOpen: boolean) => void,
    private readonly onPick: (location: SourceLocation) => void,
  ) {
    [this.button, this.counts, this.log] = ['#messagesBtn', '#counts', '#log'].map((id) => section.querySelector<HTMLElement>(id)!);
    this.button.addEventListener('click', () => {
      this.open(this.log.hidden);
      this.isOpen = !this.log.hidden;
      this.onToggle(this.isOpen);
    });
  }

  show(all: LogLine[]): void {
    const lines = all.filter((line) => line.severity !== 'info');
    this.section.hidden = !lines.length;
    this.counts.replaceChildren(
      ...Object.entries(KINDS).flatMap(([severity, name]) => {
        const count = lines.filter((line) => line.severity === severity && !isTrace(line)).length;
        if (!count) return [];
        const node = document.createElement('span');
        node.dataset.severity = severity;
        node.textContent = `${count} ${name}${count === 1 ? '' : 's'}`;
        return [node];
      }),
    );
    this.log.replaceChildren(...lines.map((line) => this.createLine(line)));
    this.open(this.isOpen || lines.some((line) => line.severity === 'error'));
  }

  private open(isOpen: boolean): void {
    this.log.hidden = !isOpen;
    this.button.setAttribute('aria-expanded', String(isOpen));
  }

  private createLine(line: LogLine): HTMLElement {
    const { text, severity, location } = line;
    const node = document.createElement(location ? 'button' : 'div');
    node.textContent = text;
    if (isTrace(line)) node.className = 'trace';
    else node.dataset.severity = severity;
    if (location) {
      node.title = 'Go to this line';
      node.addEventListener('click', () => {
        // Selecting text, to copy it, is no click.
        if (!getSelection()?.toString()) this.onPick(location);
      });
    }
    return node;
  }
}
