/** Chatbot step definitions, shared by the engine, the API and the editor. */

export type ChatbotStepType = 'message' | 'link' | 'buttons' | 'list' | 'question' | 'flow' | 'handover';

export interface ChatbotOption {
  id: string;
  title: string;
  description?: string;
  /** Step to go to when this option is picked; empty ends the chat. */
  next?: string | null;
}

export interface ChatbotStep {
  id: string;
  name: string;
  type: ChatbotStepType;
  /** Message text (for flow steps: the message above the "open form" button). */
  text: string;
  /** message / link / question / flow: step that follows; empty ends the chat. */
  next?: string | null;
  /** buttons (1-3) and list (1-10) steps. */
  options?: ChatbotOption[];
  /** list steps: label of the button that opens the list. */
  listButton?: string;
  /** question, buttons, list: save the answer to this contact field (e.g. "city"). */
  saveAs?: string;
  /** flow steps: WhatsApp Flow to send, its button label, and whether to save answers to the contact. */
  flowId?: string;
  flowCta?: string;
  saveAnswers?: boolean;
  /** link steps: the website button (opens linkUrl; clicks and purchases are tracked). */
  linkUrl?: string;
  linkLabel?: string;
  /** Steps that wait for a reply: after this many minutes without one, go to timeoutNext (empty: end chat). */
  timeoutMinutes?: number | null;
  timeoutNext?: string | null;
  /** Position on the builder canvas. */
  position?: { x: number; y: number };
}

export const WAITING_TYPES: ChatbotStepType[] = ['buttons', 'list', 'question', 'flow'];

export const STEP_TYPE_LABELS: Record<ChatbotStepType, string> = {
  message: 'Text message',
  link: 'Link button',
  buttons: 'Reply buttons',
  list: 'List',
  question: 'Ask a question',
  flow: 'WhatsApp Flow form',
  handover: 'Hand over to Live Chat',
};

export const LIMITS = {
  text: 1024,
  buttons: 3,
  buttonTitle: 20,
  listRows: 10,
  listTitle: 24,
  listDescription: 72,
  listButton: 20,
  flowCta: 20,
  linkLabel: 20,
  /** Replies only reach customers within 24h of their last message. */
  timeoutMaxMinutes: 23 * 60,
} as const;

const FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_ ]{0,39}$/;

export function validateChatbot(input: {
  name?: unknown;
  steps?: unknown;
  startStepId?: unknown;
  triggerKeywords?: unknown;
  isActive?: unknown;
}): string[] {
  const errors: string[] = [];
  if (typeof input.name !== 'string' || !input.name.trim()) errors.push('Give the chatbot a name');

  const steps = Array.isArray(input.steps) ? (input.steps as ChatbotStep[]) : [];
  const ids = new Set(steps.map(s => s?.id));
  if (ids.size !== steps.length) errors.push('Every step needs a unique id');

  if (input.isActive) {
    if (!steps.length) errors.push('Add at least one step before turning the chatbot on');
    const keywords = Array.isArray(input.triggerKeywords) ? input.triggerKeywords : [];
    if (!keywords.some(k => typeof k === 'string' && k.trim())) errors.push('Add at least one trigger keyword before turning the chatbot on');
  }
  if (steps.length && (typeof input.startStepId !== 'string' || !ids.has(input.startStepId))) {
    errors.push('Choose the first step');
  }

  const checkNext = (next: unknown, where: string) => {
    if (next && (typeof next !== 'string' || !ids.has(next))) errors.push(`${where} points to a step that doesn't exist`);
  };

  for (const step of steps) {
    const name = step?.name?.trim() || step?.id || 'A step';
    if (!(step?.type in STEP_TYPE_LABELS)) {
      errors.push(`"${name}" has an unknown type`);
      continue;
    }
    if (!step.text?.trim()) errors.push(`"${name}" needs message text`);
    if (step.text && step.text.length > LIMITS.text) errors.push(`"${name}" text is longer than ${LIMITS.text} characters`);
    if (step.saveAs && !FIELD_KEY.test(step.saveAs.trim())) {
      errors.push(`"${name}": save-to field must start with a letter and use only letters, numbers, spaces or _ (max 40)`);
    }
    if (WAITING_TYPES.includes(step.type) && step.timeoutMinutes != null) {
      const minutes = Number(step.timeoutMinutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > LIMITS.timeoutMaxMinutes) {
        errors.push(`"${name}": no-reply timeout must be 1 to ${LIMITS.timeoutMaxMinutes} minutes (WhatsApp's 24-hour window)`);
      }
      checkNext(step.timeoutNext, `"${name}" (no reply)`);
    }

    if (step.type === 'message' || step.type === 'question') {
      checkNext(step.next, `"${name}"`);
      if (step.type === 'question' && !step.saveAs?.trim()) errors.push(`"${name}" needs a field to save the answer to`);
      continue;
    }
    if (step.type === 'handover') continue;
    if (step.type === 'link') {
      const label = step.linkLabel?.trim() ?? '';
      if (!label) errors.push(`"${name}" needs a button label`);
      if (label.length > LIMITS.linkLabel) errors.push(`"${name}" button label is longer than ${LIMITS.linkLabel} characters`);
      let ok = false;
      try {
        ok = /^https?:$/.test(new URL(step.linkUrl ?? '').protocol);
      } catch {
        ok = false;
      }
      if (!ok) errors.push(`"${name}" needs a full link starting with https://`);
      checkNext(step.next, `"${name}"`);
      continue;
    }
    if (step.type === 'flow') {
      if (!step.flowId) errors.push(`"${name}": choose which WhatsApp Flow to send`);
      if ((step.flowCta?.trim().length ?? 0) > LIMITS.flowCta) errors.push(`"${name}" button label is longer than ${LIMITS.flowCta} characters`);
      checkNext(step.next, `"${name}"`);
      continue;
    }

    const options = Array.isArray(step.options) ? step.options : [];
    const max = step.type === 'buttons' ? LIMITS.buttons : LIMITS.listRows;
    const titleMax = step.type === 'buttons' ? LIMITS.buttonTitle : LIMITS.listTitle;
    if (options.length < 1 || options.length > max) {
      errors.push(`"${name}" needs 1 to ${max} ${step.type === 'buttons' ? 'buttons' : 'list options'}`);
    }
    const titles = new Set<string>();
    for (const option of options) {
      const title = option?.title?.trim() ?? '';
      if (!title) errors.push(`"${name}" has an option without a title`);
      if (title.length > titleMax) errors.push(`"${name}": "${title}" is longer than ${titleMax} characters`);
      if (titles.has(title.toLowerCase())) errors.push(`"${name}" has two options called "${title}"`);
      titles.add(title.toLowerCase());
      if ((option?.description?.length ?? 0) > LIMITS.listDescription) {
        errors.push(`"${name}": description of "${title}" is longer than ${LIMITS.listDescription} characters`);
      }
      checkNext(option?.next, `"${name}" → "${title}"`);
    }
    if (step.type === 'list' && (step.listButton?.trim().length ?? 0) > LIMITS.listButton) {
      errors.push(`"${name}" list button label is longer than ${LIMITS.listButton} characters`);
    }
  }

  return errors;
}
