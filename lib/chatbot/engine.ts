/**
 * Chatbot engine. Runs inside the WhatsApp inbound webhook, so replies go out
 * immediately (not via the journey cron). Timeouts run in the automation tick.
 *
 * - A message matching an active chatbot's trigger keyword (re)starts that chatbot.
 * - A tapped bot button / list row (from any message of that bot) goes where it points.
 * - While a step waits for an answer:
 *     buttons/list: typed option title or number picks it;
 *     question: any typed text is the answer (saved to the contact);
 *     flow: the submitted WhatsApp Flow continues the chat (see handleChatbotFlowReply).
 *   Anything else gets the fallback text and the same question again.
 * - Waiting steps can time out (no reply in N minutes) and go to another step.
 * - Sessions older than 24h are ignored (WhatsApp would not deliver the reply anyway).
 * - A "hand over" step, or an agent replying from Live Chat, pauses the bot for that contact.
 */
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { sendWhatsAppMessage } from '@/lib/whatsapp/send-message';
import { normalizePhone } from '@/lib/whatsapp/normalize-phone';
import { createTrackedLink, setLinksMessageId, trackTextLinks, type LinkTracking } from '@/lib/links/tracking';
import { LIMITS, WAITING_TYPES, type ChatbotOption, type ChatbotStep } from './types';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CHAIN = 10;
const DEFAULT_FALLBACK = "Sorry, I didn't get that. Please pick one of the options below.";
const DEFAULT_QUESTION_FALLBACK = 'Please type your answer.';
const REPLY_ID_PREFIX = 'cb:';

type ChatbotRow = Awaited<ReturnType<typeof prisma.chatbot.findMany>>[number];
type SessionRow = NonNullable<Awaited<ReturnType<typeof prisma.chatbotSession.findUnique>>>;

interface InboundContext {
  storeId: string;
  contactId: string;
  conversationId: string;
  phone: string;
}

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);
const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

export function stepsOf(bot: { steps: unknown }): ChatbotStep[] {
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

async function bumpStat(chatbotId: string, stepId: string, field: 'reached' | 'answered' | 'timedOut') {
  try {
    await prisma.chatbotStepStat.upsert({
      where: { chatbotId_stepId: { chatbotId, stepId } },
      create: { chatbotId, stepId, [field]: 1 },
      update: { [field]: { increment: 1 } },
    });
  } catch (error) {
    console.warn('[chatbot] stat update failed:', error);
  }
}

/** Merge values into the contact's custom fields (shown on the contact profile, usable in segments). */
async function saveToContact(contactId: string, values: Record<string, unknown>) {
  const entries = Object.entries(values).filter(([key]) => key.trim());
  if (!entries.length) return;
  const contact = await prisma.contact.findUnique({ where: { id: contactId }, select: { customFields: true } });
  const current =
    contact?.customFields && typeof contact.customFields === 'object' && !Array.isArray(contact.customFields)
      ? (contact.customFields as Record<string, unknown>)
      : {};
  await prisma.contact.update({
    where: { id: contactId },
    data: { customFields: { ...current, ...Object.fromEntries(entries.map(([k, v]) => [k.trim(), v])) } as Prisma.InputJsonValue },
  });
}

async function sendStep(ctx: InboundContext, step: ChatbotStep, bot: { id: string; name: string }): Promise<boolean> {
  const tracking: LinkTracking = {
    storeId: ctx.storeId,
    source: 'chatbot',
    sourceId: bot.id,
    sourceName: bot.name,
    stepId: step.id,
    phone: ctx.phone,
    contactId: ctx.contactId,
  };
  // Links typed into the message are swapped for tracked short links.
  let linkIds: string[] = [];
  let text = clip(step.text.trim(), LIMITS.text);
  try {
    const tracked = await trackTextLinks(text, tracking);
    text = clip(tracked.text, LIMITS.text);
    linkIds = tracked.linkIds;
  } catch (error) {
    console.warn('[chatbot] link tracking failed, sending the original text:', error);
  }
  const options = step.options ?? [];
  const done = async (result: { success: boolean; whatsappMessageId?: string }) => {
    if (result.success) await setLinksMessageId(linkIds, result.whatsappMessageId).catch(() => {});
    return result.success;
  };

  if (step.type === 'link') {
    const label = clip(step.linkLabel?.trim() || 'Open link', LIMITS.linkLabel);
    let url = step.linkUrl ?? '';
    try {
      const link = await createTrackedLink(tracking, url);
      linkIds.push(link.id);
      url = link.url;
    } catch (error) {
      console.warn('[chatbot] link tracking failed, sending the original link:', error);
    }
    const result = await sendWhatsAppMessage({
      ...ctx,
      type: 'interactive',
      content: text,
      interactiveButtons: [label],
      interactive: {
        type: 'cta_url',
        body: { text },
        action: { name: 'cta_url', parameters: { display_text: label, url } },
      },
    });
    return done(result);
  }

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
    return done(result);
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
    return done(result);
  }

  if (step.type === 'flow') {
    const cta = clip(step.flowCta?.trim() || 'Open form', LIMITS.flowCta);
    try {
      const { sendFlowMessage } = await import('@/lib/whatsapp/flow-handler');
      const sent = await sendFlowMessage({
        flowId: step.flowId!,
        storeId: ctx.storeId,
        phone: ctx.phone,
        bodyText: text,
        ctaText: cta,
      });
      // Show it in Live Chat like other bot messages.
      await prisma.message.create({
        data: {
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          storeId: ctx.storeId,
          direction: 'OUTBOUND',
          type: 'INTERACTIVE',
          content: text,
          whatsappMessageId: sent.messageId,
          status: 'SENT',
          metadata: { templateButtons: [cta], interactive: true, flowId: step.flowId },
        },
      });
      await prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { lastMessageAt: new Date(), lastMessagePreview: text.slice(0, 100) },
      });
      return true;
    } catch (error) {
      console.error('[chatbot] flow step failed:', error);
      return false;
    }
  }

  // message, question, handover: plain text
  const result = await sendWhatsAppMessage({ ...ctx, type: 'text', content: text });
  return done(result);
}

/** Send steps starting at stepId until one waits for a reply, hands over, or the chat ends. */
async function runFrom(ctx: InboundContext, bot: ChatbotRow, sessionId: string, stepId: string | null | undefined) {
  const steps = stepsOf(bot);
  let current = stepId ? steps.find(s => s.id === stepId) : undefined;

  for (let i = 0; current && i < MAX_CHAIN; i++) {
    const sent = await sendStep(ctx, current, bot);
    if (!sent) {
      // e.g. outside the 24h window: stop instead of looping on errors.
      await prisma.chatbotSession.update({ where: { id: sessionId }, data: { status: 'ENDED' } });
      return;
    }
    await bumpStat(bot.id, current.id, 'reached');

    if (current.type === 'handover') {
      await prisma.chatbotSession.update({
        where: { id: sessionId },
        data: { status: 'PAUSED', currentStepId: null, lastInteractionAt: new Date() },
      });
      await prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { status: 'OPEN', unreadCount: { increment: 1 } },
      });
      await prisma.chatbot.update({ where: { id: bot.id }, data: { totalCompleted: { increment: 1 } } });
      return;
    }
    if (WAITING_TYPES.includes(current.type)) {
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

/** Start (or restart) a chatbot for a contact from its first step. */
async function startBot(ctx: InboundContext, bot: ChatbotRow, isTest = false) {
  if (!bot.startStepId) return;
  const session = await prisma.chatbotSession.upsert({
    where: { storeId_contactId: { storeId: ctx.storeId, contactId: ctx.contactId } },
    create: {
      storeId: ctx.storeId,
      chatbotId: bot.id,
      contactId: ctx.contactId,
      conversationId: ctx.conversationId,
      currentStepId: bot.startStepId,
      status: 'ACTIVE',
      isTest,
    },
    update: {
      isTest,
      chatbotId: bot.id,
      conversationId: ctx.conversationId,
      currentStepId: bot.startStepId,
      status: 'ACTIVE',
      lastInteractionAt: new Date(),
    },
  });
  await prisma.chatbot.update({ where: { id: bot.id }, data: { totalStarted: { increment: 1 } } });
  await runFrom(ctx, bot, session.id, bot.startStepId);
}

async function finish(bot: ChatbotRow, sessionId: string) {
  await prisma.chatbotSession.update({
    where: { id: sessionId },
    data: { status: 'ENDED', currentStepId: null, lastInteractionAt: new Date() },
  });
  await prisma.chatbot.update({ where: { id: bot.id }, data: { totalCompleted: { increment: 1 } } });
}

/** The customer answered `step`: record it and move on. */
async function answered(ctx: InboundContext, bot: ChatbotRow, session: SessionRow, step: ChatbotStep, next: string | null | undefined) {
  await bumpStat(bot.id, step.id, 'answered');
  if (next) await runFrom(ctx, bot, session.id, next);
  else await finish(bot, session.id);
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

  // 1. Trigger keyword: (re)start that chatbot, even if it was handed over or paused.
  const triggered = bots.find(bot => matchesTrigger(bot, text));
  if (triggered && triggered.startStepId) {
    await startBot(base, triggered);
    return true;
  }

  // 2. Replies to a running (or finished) chat with this contact.
  const session = await prisma.chatbotSession.findUnique({
    where: { storeId_contactId: { storeId: base.storeId, contactId: base.contactId } },
  });
  // No chat yet, or an agent took over: leave it to the agent / auto-replies.
  if (!session || session.status === 'PAUSED') return false;
  // Test chats (from "Send test") keep working while the bot is switched off.
  const bot =
    bots.find(b => b.id === session.chatbotId) ??
    (session.isTest ? await prisma.chatbot.findFirst({ where: { id: session.chatbotId, storeId: base.storeId } }) : null);
  if (!bot) return false;
  const steps = stepsOf(bot);

  // A tapped button / list row from any message of this chatbot, even an older one or
  // after the chat ended: the tap says exactly what the customer wants.
  if (replyId?.startsWith(REPLY_ID_PREFIX)) {
    const tappedStep = steps.find(s => s.id === replyId.split(':')[1] && (s.type === 'buttons' || s.type === 'list'));
    const tapped = tappedStep ? pickOption(tappedStep, '', replyId) : null;
    if (tappedStep && tapped) {
      if (tappedStep.saveAs) await saveToContact(base.contactId, { [tappedStep.saveAs]: tapped.title });
      await answered(base, bot, session, tappedStep, tapped.next);
      return true;
    }
  }

  // Typed replies only count while the chat is waiting for an answer.
  if (session.status !== 'ACTIVE' || !session.currentStepId) return false;
  if (Date.now() - session.lastInteractionAt.getTime() > SESSION_TTL_MS) {
    await prisma.chatbotSession.update({ where: { id: session.id }, data: { status: 'ENDED' } });
    return false;
  }
  const step = steps.find(s => s.id === session.currentStepId);
  if (!step || !WAITING_TYPES.includes(step.type)) {
    await prisma.chatbotSession.update({ where: { id: session.id }, data: { status: 'ENDED' } });
    return false;
  }

  if (step.type === 'question') {
    const answer = text.trim();
    if (answer) {
      if (step.saveAs) await saveToContact(base.contactId, { [step.saveAs]: answer });
      await answered(base, bot, session, step, step.next);
      return true;
    }
    await sendWhatsAppMessage({ ...base, type: 'text', content: bot.fallbackText?.trim() || DEFAULT_QUESTION_FALLBACK });
    return true;
  }

  if (step.type === 'flow') {
    // Waiting for the form; a typed message here is for a human, not the bot.
    return false;
  }

  const option = pickOption(step, text, replyId);
  if (option) {
    if (step.saveAs) await saveToContact(base.contactId, { [step.saveAs]: option.title });
    await answered(base, bot, session, step, option.next);
    return true;
  }

  // 3. Not one of the options: say so and ask again.
  await sendWhatsAppMessage({ ...base, type: 'text', content: bot.fallbackText?.trim() || DEFAULT_FALLBACK });
  await runFrom(base, bot, session.id, step.id);
  return true;
}

/** A WhatsApp Flow was submitted: continue the chatbot that sent it. */
export async function handleChatbotFlowReply(
  ctx: InboundContext & { flowId: string; answers: Record<string, unknown> },
): Promise<boolean> {
  const { flowId, answers, ...base } = ctx;
  const session = await prisma.chatbotSession.findUnique({
    where: { storeId_contactId: { storeId: base.storeId, contactId: base.contactId } },
  });
  if (!session || session.status !== 'ACTIVE' || !session.currentStepId) return false;
  const bot = await prisma.chatbot.findFirst({
    where: { id: session.chatbotId, ...(session.isTest ? {} : { isActive: true }) },
  });
  if (!bot) return false;
  const step = stepsOf(bot).find(s => s.id === session.currentStepId);
  if (!step || step.type !== 'flow' || step.flowId !== flowId) return false;

  if (step.saveAnswers) await saveToContact(base.contactId, answers);
  await answered(base, bot, session, step, step.next);
  return true;
}

/** An agent replied from Live Chat: stop the chatbot talking over them. */
export async function pauseChatbotForContact(storeId: string, contactId: string): Promise<void> {
  await prisma.chatbotSession.updateMany({
    where: { storeId, contactId, status: 'ACTIVE' },
    data: { status: 'PAUSED' },
  });
}

/**
 * Start a chatbot for one phone number from the builder ("Send test"), whether or not
 * the bot is switched on. WhatsApp only delivers it within 24h of that number's last message.
 */
export async function startChatbotForPhone(storeId: string, chatbotId: string, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  if (phone.length < 10) throw new Error('Enter a valid phone number with country code');
  const bot = await prisma.chatbot.findFirst({ where: { id: chatbotId, storeId } });
  if (!bot) throw new Error('Chatbot not found');
  if (!bot.startStepId || !stepsOf(bot).length) throw new Error('Add a first step before testing');

  const contact = await prisma.contact.upsert({
    where: { storeId_phone: { storeId, phone } },
    update: {},
    create: { storeId, phone, source: 'MANUAL', optInStatus: 'PENDING', tags: [], customFields: {} },
  });
  const conversation = await prisma.conversation.upsert({
    where: { storeId_contactId: { storeId, contactId: contact.id } },
    update: {},
    create: { storeId, contactId: contact.id, status: 'OPEN' },
  });

  const ctx = { storeId, contactId: contact.id, conversationId: conversation.id, phone };
  await startBot(ctx, bot, true);

  const session = await prisma.chatbotSession.findUnique({
    where: { storeId_contactId: { storeId, contactId: contact.id } },
  });
  // runFrom ends the session when the first send fails (most often: outside the 24h window).
  const firstFailed = session?.status === 'ENDED' && session.currentStepId === bot.startStepId;
  if (firstFailed) {
    const last = await prisma.message.findFirst({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
      select: { status: true, errorMessage: true },
    });
    throw new Error(
      last?.status === 'FAILED' && last.errorMessage
        ? last.errorMessage
        : `WhatsApp didn't accept the message. ${phone} must have messaged your business number in the last 24 hours.`,
    );
  }
  return { phone };
}

/** Automation tick: move chats whose waiting step got no reply in time. */
export async function processChatbotTimeouts(): Promise<{ timedOut: number }> {
  const bots = await prisma.chatbot.findMany({ where: { isActive: true } });
  let timedOut = 0;

  for (const bot of bots) {
    const timed = stepsOf(bot).filter(s => WAITING_TYPES.includes(s.type) && s.timeoutMinutes);
    if (!timed.length) continue;
    const sessions = await prisma.chatbotSession.findMany({
      where: { chatbotId: bot.id, status: 'ACTIVE', currentStepId: { in: timed.map(s => s.id) } },
      take: 200,
    });

    for (const session of sessions) {
      const step = timed.find(s => s.id === session.currentStepId)!;
      if (Date.now() - session.lastInteractionAt.getTime() < step.timeoutMinutes! * 60_000) continue;

      // Claim it so a parallel tick or a late reply doesn't double-handle it.
      const claimed = await prisma.chatbotSession.updateMany({
        where: { id: session.id, status: 'ACTIVE', currentStepId: step.id, lastInteractionAt: session.lastInteractionAt },
        data: { lastInteractionAt: new Date() },
      });
      if (!claimed.count) continue;
      timedOut++;
      await bumpStat(bot.id, step.id, 'timedOut');

      if (!step.timeoutNext) {
        await finish(bot, session.id);
        continue;
      }
      const contact = await prisma.contact.findUnique({ where: { id: session.contactId }, select: { phone: true } });
      if (!contact) continue;
      try {
        await runFrom(
          { storeId: session.storeId, contactId: session.contactId, conversationId: session.conversationId, phone: contact.phone },
          bot,
          session.id,
          step.timeoutNext,
        );
      } catch (error) {
        console.error('[chatbot] timeout step failed:', error);
      }
    }
  }
  return { timedOut };
}
