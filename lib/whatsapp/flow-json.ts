/**
 * Converts the Flow builder's definition into Meta's Flow JSON, and maps a
 * submitted flow reply back to the builder's field labels.
 *
 * Static flow (no data endpoint): answers are carried screen to screen in the
 * navigate payload and returned to us in the final "complete" payload, which
 * WhatsApp delivers to the inbound webhook as an `nfm_reply` message.
 */

export interface BuilderFlowElement {
  id: string;
  type: 'text-input' | 'textarea' | 'radio' | 'checkbox' | 'dropdown' | 'date-picker';
  label: string;
  placeholder?: string;
  required: boolean;
  options?: string[];
  validation?: { maxLength?: number; pattern?: string };
}

export interface BuilderFlowScreen {
  id: string;
  title: string;
  description?: string;
  elements: BuilderFlowElement[];
  navigation: { type: 'next' | 'complete'; nextScreenId?: string };
}

export interface BuilderFlowDefinition {
  screens: BuilderFlowScreen[];
}

export const FLOW_JSON_VERSION = '6.3';

/** Prefix of the flow_token we send, so replies can be matched to our flow. */
export const FLOW_TOKEN_PREFIX = 'dorza:';

/** Meta screen ids may only contain letters and underscores. */
function metaScreenId(index: number): string {
  let n = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `SCREEN_${letters}`;
}

function fieldName(screenIndex: number, elementIndex: number): string {
  return `field_${screenIndex}_${elementIndex}`;
}

const LABEL_LIMITS: Record<BuilderFlowElement['type'], number> = {
  'text-input': 20,
  textarea: 20,
  dropdown: 20,
  radio: 30,
  checkbox: 30,
  'date-picker': 40,
};

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value);

const isArrayField = (type: BuilderFlowElement['type']) => type === 'checkbox';
const hasOptions = (type: BuilderFlowElement['type']) =>
  type === 'radio' || type === 'checkbox' || type === 'dropdown';

interface FieldInfo {
  name: string;
  label: string;
  element: BuilderFlowElement;
  screenIndex: number;
}

/** Order screens the way a user walks them, starting from the first screen. */
function walkScreens(definition: BuilderFlowDefinition): { order: number[]; errors: string[] } {
  const errors: string[] = [];
  const byId = new Map(definition.screens.map((s, i) => [s.id, i]));
  const order: number[] = [];
  const seen = new Set<number>();
  let index: number | undefined = 0;

  while (index !== undefined) {
    if (seen.has(index)) {
      errors.push('Screens loop back to an earlier screen; the last screen must end the flow.');
      break;
    }
    seen.add(index);
    order.push(index);
    const screen: BuilderFlowScreen = definition.screens[index];
    if (screen.navigation?.type === 'next') {
      const next = screen.navigation.nextScreenId ? byId.get(screen.navigation.nextScreenId) : undefined;
      if (next === undefined) {
        errors.push(`Screen "${screen.title}" has no next screen selected.`);
        break;
      }
      index = next;
    } else {
      index = undefined;
    }
  }

  return { order, errors };
}

export function validateFlowDefinition(definition: BuilderFlowDefinition | null | undefined): string[] {
  const errors: string[] = [];
  if (!definition?.screens?.length) return ['Flow must have at least one screen'];

  for (const screen of definition.screens) {
    const name = screen.title?.trim() || screen.id;
    if (!screen.title?.trim()) errors.push(`Screen "${screen.id}" is missing a title`);
    if (!screen.elements?.length) errors.push(`Screen "${name}" must have at least one element`);
    for (const element of screen.elements ?? []) {
      if (!element.label?.trim()) errors.push(`A field on screen "${name}" is missing a label`);
      if (hasOptions(element.type)) {
        const options = (element.options ?? []).filter(o => o.trim());
        if (options.length === 0) errors.push(`"${element.label || 'Field'}" on screen "${name}" needs at least one option`);
      }
    }
  }

  errors.push(...walkScreens(definition).errors);
  return errors;
}

function fieldsOf(definition: BuilderFlowDefinition, screenIndex: number): FieldInfo[] {
  return (definition.screens[screenIndex].elements ?? []).map((element, elementIndex) => ({
    name: fieldName(screenIndex, elementIndex),
    label: element.label.trim(),
    element,
    screenIndex,
  }));
}

function component(field: FieldInfo): Record<string, unknown>[] {
  const { element, name } = field;
  const limit = LABEL_LIMITS[element.type];
  const label = clip(field.label, limit);
  // A label too long for the component is shown in full as text just above it.
  const lead: Record<string, unknown>[] =
    field.label.length > limit ? [{ type: 'TextBody', text: field.label }] : [];
  const required = Boolean(element.required);
  const helper = element.placeholder?.trim() ? { 'helper-text': clip(element.placeholder.trim(), 80) } : {};
  const dataSource = (element.options ?? [])
    .map(o => o.trim())
    .filter(Boolean)
    .map((title, i) => ({ id: `o${i}`, title: clip(title, 30) }));

  switch (element.type) {
    case 'text-input':
      return [...lead, {
        type: 'TextInput', name, label, required, 'input-type': 'text', ...helper,
        ...(element.validation?.maxLength ? { 'max-chars': element.validation.maxLength } : {}),
      }];
    case 'textarea':
      return [...lead, {
        type: 'TextArea', name, label, required, ...helper,
        ...(element.validation?.maxLength ? { 'max-length': element.validation.maxLength } : {}),
      }];
    case 'dropdown':
      return [...lead, { type: 'Dropdown', name, label, required, 'data-source': dataSource }];
    case 'radio':
      return [...lead, { type: 'RadioButtonsGroup', name, label, required, 'data-source': dataSource }];
    case 'checkbox':
      return [...lead, { type: 'CheckboxGroup', name, label, required, 'data-source': dataSource }];
    case 'date-picker':
      return [...lead, { type: 'DatePicker', name, label, required, ...helper }];
    default:
      return [];
  }
}

/** Build Meta Flow JSON. Call validateFlowDefinition first. */
export function buildMetaFlowJson(definition: BuilderFlowDefinition): Record<string, unknown> {
  const { order } = walkScreens(definition);
  const screens: Record<string, unknown>[] = [];
  const carried: FieldInfo[] = []; // answers from screens already passed

  order.forEach((screenIndex, position) => {
    const screen = definition.screens[screenIndex];
    const fields = fieldsOf(definition, screenIndex);
    const isLast = position === order.length - 1;

    const data: Record<string, unknown> = {};
    for (const field of carried) {
      data[field.name] = isArrayField(field.element.type)
        ? { type: 'array', items: { type: 'string' }, __example__: [] }
        : { type: 'string', __example__: '' };
    }

    const payload: Record<string, string> = {};
    for (const field of carried) payload[field.name] = `\${data.${field.name}}`;
    for (const field of fields) payload[field.name] = `\${form.${field.name}}`;

    const children: Record<string, unknown>[] = [];
    if (screen.description?.trim()) children.push({ type: 'TextBody', text: screen.description.trim() });
    for (const field of fields) children.push(...component(field));
    children.push({
      type: 'Footer',
      label: isLast ? 'Submit' : 'Continue',
      'on-click-action': isLast
        ? { name: 'complete', payload }
        : {
            name: 'navigate',
            next: { type: 'screen', name: metaScreenId(position + 1) },
            payload,
          },
    });

    screens.push({
      id: metaScreenId(position),
      title: clip(screen.title.trim(), 30),
      ...(isLast ? { terminal: true, success: true } : {}),
      ...(Object.keys(data).length ? { data } : {}),
      layout: { type: 'SingleColumnLayout', children },
    });

    carried.push(...fields);
  });

  return { version: FLOW_JSON_VERSION, screens };
}

export function firstMetaScreenId(): string {
  return metaScreenId(0);
}

/**
 * Turn a flow reply ({ field_0_0: "o1", ... }) into { "<label>": "<answer>" }
 * using the flow's definition.
 */
export function mapFlowReply(
  definition: BuilderFlowDefinition,
  reply: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const used = new Set<string>();

  definition.screens.forEach((screen, screenIndex) => {
    (screen.elements ?? []).forEach((element, elementIndex) => {
      const name = fieldName(screenIndex, elementIndex);
      if (!(name in reply)) return;
      used.add(name);
      const options = (element.options ?? []).map(o => o.trim()).filter(Boolean);
      const toTitle = (value: unknown) => {
        const match = typeof value === 'string' ? /^o(\d+)$/.exec(value) : null;
        return match && hasOptions(element.type) ? options[Number(match[1])] ?? value : value;
      };
      const raw = reply[name];
      let key = element.label?.trim() || name;
      while (key in result) key = `${key} `;
      result[key] = Array.isArray(raw) ? raw.map(toTitle) : toTitle(raw);
    });
  });

  for (const [key, value] of Object.entries(reply)) {
    if (key !== 'flow_token' && !used.has(key) && !(key in result)) result[key] = value;
  }
  return result;
}
