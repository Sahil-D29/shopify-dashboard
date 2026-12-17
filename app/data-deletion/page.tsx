export const metadata = {
  title: 'Data Deletion - DorZa',
};

const h2 = { fontSize: '20px', marginBottom: '8px' } as const;
const section = { marginBottom: '24px' } as const;
const list = { paddingLeft: '20px', lineHeight: '1.8' } as const;

export default function DataDeletionPage() {
  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '40px 20px', fontFamily: 'system-ui, sans-serif', color: '#333', lineHeight: 1.6 }}>
      <h1 style={{ fontSize: '28px', marginBottom: '8px' }}>User Data Deletion</h1>
      <p style={{ color: '#666', marginBottom: '32px' }}>Last updated: December 17, 2026</p>

      <section style={section}>
        <h2 style={h2}>How to delete your data</h2>
        <p>If you connected DorZa with Facebook Login / WhatsApp Embedded Signup, or used DorZa in any other way, you can have your data deleted at any time:</p>
        <ul style={list}>
          <li><strong>Disconnect WhatsApp:</strong> in DorZa go to Settings → WhatsApp and disconnect. We delete the stored WhatsApp access token immediately.</li>
          <li><strong>Remove the app from Facebook:</strong> in Facebook go to Settings &amp; privacy → Settings → Business integrations (or Apps and websites), select &quot;Dorec integration&quot; and remove it. This revokes our access to your WhatsApp Business Account.</li>
          <li><strong>Delete everything:</strong> email us using the contact address in our <a href="/privacy-policy">Privacy Policy</a> from the email address on your DorZa account, with the subject &quot;Data deletion request&quot;.</li>
        </ul>
      </section>

      <section style={section}>
        <h2 style={h2}>What we delete</h2>
        <p>Your DorZa account, connected store and WhatsApp settings, access tokens, contacts, conversations and messages, campaigns, journeys, and uploaded media. We confirm by email once deletion is complete, normally within 30 days. Records we must keep by law (for example invoices) are kept only for the required period.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>Your customers</h2>
        <p>If you are a customer of a business that uses DorZa, reply STOP to its WhatsApp messages to opt out, and contact that business to have your data deleted; we act on the business&apos;s instruction.</p>
      </section>
    </div>
  );
}
