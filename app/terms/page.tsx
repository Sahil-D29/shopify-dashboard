export const metadata = {
  title: 'Terms of Service - DorZa',
};

const h2 = { fontSize: '20px', marginBottom: '8px' } as const;
const section = { marginBottom: '24px' } as const;
const list = { paddingLeft: '20px', lineHeight: '1.8' } as const;

export default function TermsPage() {
  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '40px 20px', fontFamily: 'system-ui, sans-serif', color: '#333', lineHeight: 1.6 }}>
      <h1 style={{ fontSize: '28px', marginBottom: '8px' }}>Terms of Service</h1>
      <p style={{ color: '#666', marginBottom: '32px' }}>Last updated: December 17, 2026</p>

      <section style={section}>
        <h2 style={h2}>1. About the service</h2>
        <p>DorZa (app.dorza.io), operated by Dorec (&quot;we&quot;, &quot;us&quot;), is a WhatsApp Business messaging platform for online stores. It lets businesses connect their WhatsApp Business Account through Meta&apos;s Embedded Signup, manage message templates, chat with their customers, and send order updates, reminders and campaigns. By creating an account or using the service you agree to these terms.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>2. Your account</h2>
        <ul style={list}>
          <li>You must provide accurate information and keep your login details secure.</li>
          <li>You are responsible for everything done under your account, including by team members you invite.</li>
          <li>You must have the authority to connect the Shopify store, WhatsApp Business Account and other services you link to DorZa.</li>
        </ul>
      </section>

      <section style={section}>
        <h2 style={h2}>3. Acceptable use and WhatsApp policies</h2>
        <ul style={list}>
          <li>You must follow the WhatsApp Business Messaging Policy, WhatsApp Commerce Policy and Meta&apos;s terms.</li>
          <li>Only message people who have opted in to receive WhatsApp messages from your business, and honour opt-out requests (for example a reply of STOP) promptly. DorZa records opt-ins and opt-outs to help you do this.</li>
          <li>Do not send spam, unlawful, misleading, harmful or infringing content, or use the service to collect data you are not entitled to.</li>
          <li>We may suspend sending or the account if we see abuse, policy violations or a risk to the WhatsApp number&apos;s quality rating.</li>
        </ul>
      </section>

      <section style={section}>
        <h2 style={h2}>4. Your data</h2>
        <p>You keep ownership of your store, customer and message data. You give us permission to process it only to provide the service, as described in our <a href="/privacy-policy">Privacy Policy</a>. You are responsible for having a lawful basis to share your customers&apos; data with us. You can request deletion at any time — see <a href="/data-deletion">Data deletion</a>.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>5. Plans, billing and third-party charges</h2>
        <ul style={list}>
          <li>Paid plans are billed in advance for each billing period, through Shopify for stores that installed DorZa from the Shopify App Store, or through Razorpay otherwise. You can change or cancel your plan from the Billing page.</li>
          <li>Meta charges for WhatsApp template conversations separately, according to Meta&apos;s pricing; those charges are not included in DorZa plans unless stated.</li>
          <li>Fees already paid are non-refundable except where required by law.</li>
        </ul>
      </section>

      <section style={section}>
        <h2 style={h2}>6. Availability and changes</h2>
        <p>We work to keep the service available but do not guarantee it will be uninterrupted. WhatsApp delivery depends on Meta and may be delayed, limited or blocked by Meta. We may change or discontinue features; we will give notice of material changes to these terms by updating this page.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>7. Limitation of liability</h2>
        <p>To the extent permitted by law, the service is provided &quot;as is&quot;, and we are not liable for indirect or consequential losses, lost profits or data, or for actions taken by Meta, Shopify or other third parties. Our total liability is limited to the fees you paid us in the three months before the claim.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>8. Termination</h2>
        <p>You can stop using DorZa and delete your account at any time. We may suspend or end access for breach of these terms. On termination, we delete or anonymise your data as described in the Privacy Policy, except where we must keep it by law.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>9. Governing law</h2>
        <p>These terms are governed by the laws of India.</p>
      </section>

      <section style={section}>
        <h2 style={h2}>10. Contact</h2>
        <p>Questions about these terms: see the contact details in our <a href="/privacy-policy">Privacy Policy</a>.</p>
      </section>
    </div>
  );
}
