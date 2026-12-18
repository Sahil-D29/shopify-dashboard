/** Chatbot step definitions, shared by the engine, the API and the editor. */

export type ChatbotStepType = 'message' | 'buttons' | 'list';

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
  text: string;
  /** message steps: step that follows right away; empty ends the chat. */
  next?: string | null;
  /** buttons (1-3) and list (1-10) steps. */
  options?: ChatbotOption[];
  /** list steps: label of the button that opens the list. */
  listButton?: string;
}

export const LIMITS = {
  text: 1024,
  buttons: 3,
  buttonTitle: 20,
  listRows: 10,
  listTitle: 24,
  listDescription: 72,
  listButton: 20,
} as const;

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
    if (!['message', 'buttons', 'list'].includes(step?.type)) {
      errors.push(`"${name}" has an unknown type`);
      continue;
    }
    if (!step.text?.trim()) errors.push(`"${name}" needs message text`);
    if (step.text && step.text.length > LIMITS.text) errors.push(`"${name}" text is longer than ${LIMITS.text} characters`);

    if (step.type === 'message') {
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
