/**
 * Ready-made Utility templates for replying to ONE customer after the 24h window closed.
 * Submitted to Meta from Live Chat → "Add ready-made follow-up templates". Variables are
 * filled by the agent in the template panel. Meta requires text before the first and after
 * the last variable, and example values for every variable.
 */
type StarterTemplate = {
  name: string;
  language: string;
  category: 'UTILITY';
  components: Array<Record<string, unknown>>;
};

const continueButton = (text: string) => ({ type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text }] });

export const STARTER_FOLLOW_UP_TEMPLATES: StarterTemplate[] = [
  {
    name: 'support_followup',
    language: 'en',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, this is {{2}} from {{3}} regarding your query: {{4}}. Reply here to continue the conversation.',
        example: { body_text: [['Priya', 'Aman', 'Maatram', 'your saree size M is back in stock']] },
      },
      continueButton('Continue chat'),
    ],
  },
  {
    name: 'support_followup',
    language: 'hi',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'नमस्ते {{1}}, मैं {{2}}, {{3}} से। आपके सवाल के बारे में: {{4}}। बातचीत जारी रखने के लिए यहाँ जवाब दें।',
        example: { body_text: [['प्रिया', 'अमन', 'Maatram', 'साइज़ M फिर से उपलब्ध है']] },
      },
      continueButton('बातचीत जारी रखें'),
    ],
  },
  {
    name: 'order_update_personal',
    language: 'en',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, here is an update on your order {{2}}: {{3}}. Reply here if you have any questions.',
        example: { body_text: [['Priya', '#1042', 'it has been shipped and arrives by Friday']] },
      },
      continueButton('I have a question'),
    ],
  },
  {
    name: 'order_update_personal',
    language: 'hi',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'नमस्ते {{1}}, आपके ऑर्डर {{2}} की जानकारी: {{3}}। कोई सवाल हो तो यहाँ जवाब दें।',
        example: { body_text: [['प्रिया', '#1042', 'ऑर्डर भेज दिया गया है, शुक्रवार तक पहुँचेगा']] },
      },
      continueButton('मेरा एक सवाल है'),
    ],
  },
  {
    name: 'we_replied',
    language: 'en',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, our team has replied to your message. Tap below to view the reply and continue.',
        example: { body_text: [['Priya']] },
      },
      continueButton('View reply'),
    ],
  },
  {
    name: 'we_replied',
    language: 'hi',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'नमस्ते {{1}}, हमारी टीम ने आपके संदेश का जवाब दिया है। जवाब देखने और बात जारी रखने के लिए नीचे टैप करें।',
        example: { body_text: [['प्रिया']] },
      },
      continueButton('जवाब देखें'),
    ],
  },
];
