export interface CampaignLogFacts {
  status: string;
  stepIndex: number;
  whatsappMessageId: string | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  clickedAt: Date | null;
}

const ENGAGED = ['CLICKED', 'REPLIED', 'CONVERTED'];

/**
 * One set of numbers for a campaign. A person who clicked has also read and received the
 * message, so each stage counts everyone who got at least that far. People are counted on
 * the first message; follow-ups have their own funnel. Clicks count from any message.
 */
export function summarizeLogs(logs: CampaignLogFacts[]) {
  const result = { sent: 0, delivered: 0, read: 0, clicked: 0, failed: 0 };
  for (const log of logs) {
    if (log.clickedAt || log.status === 'CLICKED') result.clicked++;
    if (log.stepIndex !== 0) continue;
    const engaged = ENGAGED.includes(log.status) || !!log.clickedAt;
    const read = engaged || !!log.readAt || log.status === 'READ';
    const delivered = read || !!log.deliveredAt || log.status === 'DELIVERED';
    if (delivered || log.whatsappMessageId || log.status === 'SUCCESS') result.sent++;
    if (delivered) result.delivered++;
    if (read) result.read++;
    if (log.status === 'FAILED') result.failed++;
  }
  return result;
}
