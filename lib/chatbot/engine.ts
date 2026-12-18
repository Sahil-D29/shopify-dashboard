/**
 * Chatbot engine. Runs inside the WhatsApp inbound webhook, so replies go out
 * immediately (not via the journey cron).
 *
 * - A message matching an active chatbot's trigger keyword (re)starts that chatbot.
 * - Otherwise, a contact with an ACTIVE session gets the step their reply leads to:
 *   a tapped button / list row, or typed text equal to an option title or its number.
 * - Anything else gets the fallback text and the same question again.
 * - Sessions older than 24h are ignored (WhatsApp would not deliver the reply anyway).
 * - An agent replying from Live Chat pauses the session (see pauseChatbotForContact).
 */
import { prisma } from '@/lib/prisma';
import { sendWhatsAppMessage } from '@/lib/whatsapp/send-message';
import { LIMITS, type ChatbotOption, type ChatbotStep } from './types';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CHAIN = 10;
const DEFAULT_FALLBACK = "Sorry, I didn't get that. Please pick one of the options below.";
const REPLY_ID_PREFIX = 'cb:';

type ChatbotRow = Awaited<ReturnType<typeof prisma.chatbot.findMany>>[number];

interface InboundContext {
  storeId: string;
  contactId: string;
  conversationId: string;
  phone: string;
}

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);
const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

function stepsOf(bot: ChatbotRow): ChatbotStep[] {
  return Array.isArray(bot.steps) ? (bot.steps as unknown as ChatbotStep[]) : [];
}

function matchesTrigger(bot: ChatbotRow, text: string): boolean {
  const message = norm(text);
  if (!message) return false;
  return bot.triggerKeywords.some(keyword => {
    const k = norm(keyword);
    if (!k) return false;
    return bot.matchType === 'contains' ? message.includes(k) : message === k;
  });
}

function pickOption(step: ChatbotStep, text: string, replyId: string | null): ChatbotOption | null {
  const options = step.options ?? [];
  if (replyId?.startsWith(REPLY_ID_PREFIX)) {
    const [, stepId, optionId] = replyId.split(':');
    if (stepId === step.id) {
      const byId = options.find(o => o.id === optionId);
      if (byId) return byId;
    }
  }
  const typed = norm(text);
  if (!typed) return null;
  const byTitle = options.find(o => norm(o.title) === typed);
  if (byTitle) return byTitle;
  const number = Number(typed);
  if (Number.isInteger(number) && number >= 1 && number <= options.length) return options[number - 1];
  return null;
}

async function sendStep(ctx: InboundContext, step: ChatbotStep): Promise<boolean> {
  const text = clip(step.text.trim(), LIMITS.text);
  const options = step.options ?? [];

  if (step.type === 'buttons') {
    const result = await sendWhatsAppMessage({
      ...ctx,
      type: 'interactive',
      content: text,
      interactiveButtons: options.map(o => clip(o.title.trim(), LIMITS.buttonTitle)),
      interactive: {
        type: 'button',
        body: { text },
        action: {
          buttons: options.map(o => ({
            type: 'reply',
            reply: { id: `${REPLY_ID_PREFIX}${step.id}:${o.id}`, title: clip(o.title.trim(), LIMITS.buttonTitle) },
          })),
        },
      },
    });
    return result.success;
  }

  if (step.type === 'list') {
    const button = clip(step.listButton?.trim() || 'Choose', LIMITS.listButton);
    const result = await sendWhatsAppMessage({
      ...ctx,
      type: 'interactive',
      content: text,
      interactiveButtons: [button],
      interactive: {
        type: 'list',
        body: { text },
        action: {
          button,
          sections: [{
            title: clip(button, LIMITS.listTitle),
            rows: options.map(o => ({
              id: `${REPLY_ID_PREFIX}${step.id}:${o.id}`,
              title: clip(o.title.trim(), LIMITS.listTitle),
              ...(o.description?.trim() ? { description: clip(o.description.trim(), LIMITS.listDescription) } : {}),
            })),
          }],
        },
      },
    });
    return result.success;
  }

  const result = await sendWhatsAppMessage({ ...ctx, type: 'text', content: text });
  return result.success;
}

/** Send steps starting at stepId until one waits for a reply or the chat ends. */
async function runFrom(ctx: InboundContext, bot: ChatbotRow, sessionId: string, stepId: string | null | undefined) {
  const steps = stepsOf(bot);
  let current = stepId ? steps.find(s => s.id === stepId) : undefined;

  for (let i = 0; current && i < MAX_CHAIN; i++) {
    const sent = await sendStep(ctx, current);
    if (!sent) {
      // e.g. outside the 24h window: stop instead of looping on errors.
      await prisma.chatbotSession.update({ where: { id: sessionId }, data: { status: 'ENDED' } });
      return;
    }
    if (current.type !== 'message') {
      await prisma.chatbotSession.update({
        where: { id: sessionId },
        data: { currentStepId: current.id, status: 'ACTIVE', lastInteractionAt: new Date() },
      });
      return;
    }
    const nextId: string | null | undefined = current.next;
    current = nextId ? steps.find(s => s.id === nextId) : undefined;
  }

  await prisma.chatbotSession.update({
    where: { id: sessionId },
    data: { status: 'ENDED', currentStepId: null, lastInteractionAt: new Date() },
  });
  await prisma.chatbot.update({ where: { id: bot.id }, data: { totalCompleted: { increment: 1 } } });
}

/**
 * Handle an inbound customer message. Returns true when a chatbot replied
 * (so keyword auto-replies should not also fire).
 */
export async function handleChatbotInbound(
  ctx: InboundContext & { text: string; replyId: string | null },
): Promise<boolean> {
  const { text, replyId, ...base } = ctx;

  const bots = await prisma.chatbot.findMany({
    where: { storeId: base.storeId, isActive: true },
    orderBy: { createdAt: 'asc' },
  });

  // 1. Trigger keyword: (re)start that chatbot, even if the agent had paused it.
  const triggered = bots.find(bot => matchesTrigger(bot, text));
  if (triggered && triggered.startStepId) {
    const session = await prisma.chatbotSession.upsert({
      where: { storeId_contactId: { storeId: base.storeId, contactId: base.contactId } },
      create: {
        storeId: base.storeId,
        chatbotId: triggered.id,
        contactId: base.contactId,
        conversationId: base.conversationId,
        currentStepId: triggered.startStepId,
        status: 'ACTIVE',
      },
      update: {
        chatbotId: triggered.id,
        conversationId: base.conversationId,
        currentStepId: triggered.startStepId,
        status: 'ACTIVE',
        lastInteractionAt: new Date(),
      },
    });
    await prisma.chatbot.update({ where: { id: triggered.id }, data: { totalStarted: { increment: 1 } } });
    await runFrom(base, triggered, session.id, triggered.startStepId);
    return true;
  }

  // 2. Replies to a running (or finished) chat with this contact.
  const session = await prisma.chatbotSession.findUnique({
    where: { storeId_contactId: { storeId: base.storeId, contactId: base.contactId } },
  });
  // No chat yet, or an agent took over from Live Chat: leave it to the agent / auto-replies.
  if (!session || session.status === 'PAUSED') return false;
  const bot = bots.find(b => b.id === session.chatbotId);
  if (!bot) return false;

  const finish = async () => {
    await prisma.chatbotSession.update({
      where: { id: session.id },
      data: { status: 'ENDED', currentStepId: null, lastInteractionAt: new Date() },
    });
    await prisma.chatbot.update({ where: { id: bot.id }, data: { totalCompleted: { increment: 1 } } });
  };
  const follow = async (option: ChatbotOption) => {
    if (option.next) await runFrom(base, bot, session.id, option.next);
    else await finish();
  };

  // A tapped button / list row from any message of this chatbot, even an older one or
  // after the chat ended: the tap says exactly what the customer wants.
  if (replyId?.startsWith(REPLY_ID_PREFIX)) {
    const tappedStep = stepsOf(bot).find(s => s.id === replyId.split(':')[1] && s.type !== 'message');
    const tapped = tappedStep ? pickOption(tappedStep, '', replyId) : null;
    if (tapped) {
      await follow(tapped);
      return true;
    }
  }

  // Typed replies only count while the chat is waiting for an answer.
  if (session.status !== 'ACTIVE' || !session.currentStepId) return false;
  if (Date.now() - session.lastInteractionAt.getTime() > SESSION_TTL_MS) {
    await prisma.chatbotSession.update({ where: { id: session.id }, data: { status: 'ENDED' } });
    return false;
  }
  const step = stepsOf(bot).find(s => s.id === session.currentStepId);
  if (!step || step.type === 'message') {
    await prisma.chatbotSession.update({ where: { id: session.id }, data: { status: 'ENDED' } });
    return false;
  }

  const option = pickOption(step, text, replyId);
  if (option) {
    await follow(option);
    return true;
  }

  // 3. Not one of the options: say so and ask again.
  await sendWhatsAppMessage({ ...base, type: 'text', content: bot.fallbackText?.trim() || DEFAULT_FALLBACK });
  await runFrom(base, bot, session.id, step.id);
  return true;
}

/** An agent replied from Live Chat: stop the chatbot talking over them. */
export async function pauseChatbotForContact(storeId: string, contactId: string): Promise<void> {
  await prisma.chatbotSession.updateMany({
    where: { storeId, contactId, status: 'ACTIVE' },
    data: { status: 'PAUSED' },
  });
}
