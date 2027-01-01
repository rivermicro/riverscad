import { changedValues } from '../engine/parameters';
import type { Parameter, ParameterValue, ParameterValues } from '../engine/protocol';
import { fromSet, type ParameterSet, type ParameterSets, toSet } from '../parameterSets';

function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

interface Callbacks {
  onChange(values: ParameterValues): void;
  onSelect(set: string | undefined): void;
  /** Without a name, the user is to be asked for one. */
  onSave(set: ParameterSet, name?: string): void;
  onDelete(name: string): void;
}

const IN_CODE = 'Values in the code';

/** Lets the user try other values for a model's parameters. The source stays as it is. */
export class ParameterPanel {
  private parameters: Parameter[] = [];
  private readonly closedGroups = new Set<string>();
  private sets: ParameterSets = {};
  private problem: string | undefined;
  private readonly setsBar = create('div', { className: 'sets' });

  constructor(
    private readonly container: HTMLElement,
    private values: ParameterValues,
    /** The saved set that was chosen last. The values may have been changed since. */
    private selected: string | undefined,
    private readonly callbacks: Callbacks,
  ) {}

  /** Shows the saved sets. `saved` is the one that now has the values on screen. */
  setSets(sets: ParameterSets, problem?: string, saved?: string): void {
    this.sets = sets;
    this.problem = problem;
    if (saved !== undefined) this.select(saved);
    else if (this.selected !== undefined && !Object.hasOwn(sets, this.selected)) this.select(undefined);
    this.showSets();
  }

  /** Shows the parameters of an edited model, and keeps the values that still apply. */
  setParameters(parameters: Parameter[]): void {
    const before = JSON.stringify(this.values);
    this.values = changedValues(parameters, this.values);
    if (JSON.stringify(parameters) !== JSON.stringify(this.parameters)) {
      this.parameters = parameters;
      this.build();
    }
    this.showSets();
    if (JSON.stringify(this.values) !== before) this.callbacks.onChange(this.values);
  }

  private set(name: string, value: ParameterValue): void {
    this.values = changedValues(this.parameters, { ...this.values, [name]: value });
    this.markChanged();
    this.callbacks.onChange(this.values);
  }

  /** Goes back to the source's value for one parameter. */
  private reset(name: string): void {
    const { [name]: _, ...others } = this.values;
    this.replace(others);
  }

  private replace(values: ParameterValues): void {
    this.values = values;
    this.build();
    this.callbacks.onChange(this.values);
  }

  private select(name: string | undefined): void {
    this.selected = name;
    this.callbacks.onSelect(name);
  }

  /** What a saved set means for the model as it is now. */
  private valuesOf(name: string | undefined): ParameterValues {
    return name === undefined ? {} : changedValues(this.parameters, fromSet(this.parameters, this.sets[name] ?? {}));
  }

  private showSets(): void {
    const { selected } = this;
    const names = Object.keys(this.sets);
    const changed = JSON.stringify(this.valuesOf(selected)) !== JSON.stringify(this.values);
    const label = selected ?? IN_CODE;

    const choices = [undefined, ...names];
    const select = create('select', {}, ...choices.map((name) => create('option', {}, name ?? IN_CODE)));
    select.setAttribute('aria-label', 'Saved values');
    // A separate entry, so that choosing the real one brings its values back.
    if (changed) select.prepend(create('option', { hidden: true }, `${label} (changed)`));
    select.selectedIndex = changed ? 0 : choices.indexOf(selected);
    select.addEventListener('change', () => {
      const name = choices[select.selectedIndex - (changed ? 1 : 0)];
      this.select(name);
      this.replace(this.valuesOf(name));
    });

    const button = (text: string, title: string, onClick: () => void) => {
      const node = create('button', { type: 'button', title }, text);
      node.addEventListener('click', onClick);
      return node;
    };
    const current = () => toSet(this.parameters, this.values);
    this.setsBar.replaceChildren(select);
    if (selected !== undefined && changed) {
      // OpenSCAD may have stored values that are not listed here, such as hidden ones.
      const save = () => this.callbacks.onSave({ ...this.sets[selected], ...current() }, selected);
      this.setsBar.append(button('Save', `Save in "${selected}"`, save));
    }
    this.setsBar.append(button('Save as…', 'Save these values under a name', () => this.callbacks.onSave(current())));
    if (selected !== undefined) {
      this.setsBar.append(button('Delete', `Delete "${selected}"`, () => this.callbacks.onDelete(selected)));
    }
    if (this.problem) this.setsBar.append(create('div', { className: 'problem' }, this.problem));
  }

  private markChanged(): void {
    for (const row of this.container.querySelectorAll<HTMLElement>('[data-name]')) {
      row.querySelector<HTMLElement>('.reset')!.hidden = !Object.hasOwn(this.values, row.dataset.name!);
    }
    this.showSets();
  }

  private build(): void {
    const { scrollTop } = this.container;
    const groups = new Map<string, HTMLElement>();
    for (const parameter of this.parameters) {
      let group = groups.get(parameter.group);
      if (!group) groups.set(parameter.group, (group = this.createGroup(parameter.group)));
      group.append(this.createRow(parameter));
    }
    this.container.replaceChildren(this.setsBar, ...groups.values());
    this.markChanged();
    this.container.scrollTop = scrollTop;
  }

  private createGroup(name: string): HTMLElement {
    const group = create('details', { open: !this.closedGroups.has(name) }, create('summary', {}, name));
    group.addEventListener('toggle', () => {
      if (group.open) this.closedGroups.delete(name);
      else this.closedGroups.add(name);
    });
    return group;
  }

  private createRow(parameter: Parameter): HTMLElement {
    const { name, caption } = parameter;
    const reset = create('button', { type: 'button', className: 'reset', textContent: '↺' });
    reset.title = `Back to the value in the code: ${JSON.stringify(parameter.initial)}`;
    reset.setAttribute('aria-label', `Reset ${name}`);
    reset.addEventListener('click', () => this.reset(name));

    const row = create('div', { className: 'parameter' }, create('div', { className: 'name', title: name }, create('span', {}, name), reset));
    row.dataset.name = name;
    if (caption) row.append(create('div', { className: 'caption' }, caption));
    const value = Object.hasOwn(this.values, name) ? this.values[name] : parameter.initial;
    const controls = create('div', { className: 'controls' });
    controls.append(...createControls(parameter, value, (v) => this.set(name, v)));
    for (const control of controls.querySelectorAll('input, select')) control.setAttribute('aria-label', name);
    row.append(controls);
    const slider = controls.querySelector('.slider');
    if (slider) row.append(slider);
    if (Array.isArray(value) && value.length > 1) row.classList.add('wide');
    return row;
  }
}

function createControls(
  parameter: Parameter,
  value: ParameterValue,
  onInput: (value: ParameterValue) => void,
): HTMLElement[] {
  const { options } = parameter;
  if (options) {
    const select = create('select', {}, ...options.map((o) => create('option', {}, o.name)));
    select.selectedIndex = options.findIndex((o) => o.value === value);
    select.addEventListener('change', () => onInput(options[select.selectedIndex].value));
    return [select];
  }
  if (Array.isArray(value)) {
    const current = [...value];
    return value.map((item, i) =>
      createNumber(parameter, item, (v) => {
        current[i] = v;
        onInput([...current]);
      }),
    );
  }
  switch (typeof value) {
    case 'boolean': {
      const box = create('input', { type: 'checkbox', checked: value });
      box.addEventListener('change', () => onInput(box.checked));
      return [box];
    }
    case 'string': {
      const text = create('input', { type: 'text', value });
      if (parameter.maxLength) text.maxLength = parameter.maxLength;
      text.addEventListener('input', () => onInput(text.value));
      return [text];
    }
    default: {
      const { min, max, step } = parameter;
      if (min === undefined || max === undefined) return [createNumber(parameter, value, onInput)];
      const slider = create('input', { type: 'range', className: 'slider' });
      // The limits go first, as the browser fits the value to them.
      Object.assign(slider, { min: String(min), max: String(max), step: String(step ?? 'any'), value: String(value) });
      const showFilled = () => slider.style.setProperty('--filled', `${((slider.valueAsNumber - min) / (max - min || 1)) * 100}%`);
      showFilled();
      const number = createNumber(parameter, value, (v) => {
        slider.value = String(v);
        showFilled();
        onInput(v);
      });
      slider.addEventListener('input', () => {
        showFilled();
        number.value = slider.value;
        onInput(slider.valueAsNumber);
      });
      return [slider, number];
    }
  }
}

/** The limits are for the arrows; typing a number outside them is allowed, as it is in the code. */
function createNumber({ min, max, step }: Parameter, value: number, onInput: (value: number) => void): HTMLInputElement {
  const input = create('input', { type: 'number' });
  Object.assign(input, { min: String(min ?? ''), max: String(max ?? ''), step: String(step ?? 'any') });
  input.value = String(value);
  let last = value;
  input.addEventListener('input', () => {
    if (Number.isFinite(input.valueAsNumber)) onInput((last = input.valueAsNumber));
  });
  // Empty or half-typed numbers are ignored, so do not leave them standing.
  input.addEventListener('change', () => {
    if (!Number.isFinite(input.valueAsNumber)) input.value = String(last);
  });
  return input;
}
