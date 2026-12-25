export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { phone } = req.body || {};
    if (!phone) return res.status(400).json({ error: 'Phone number required' });

    let to = String(phone).replace(/\D/g, '');
    if (to.startsWith('0')) to = '234' + to.slice(1);

    if (!to.startsWith('234') || to.length !== 13) {
      return res.status(400).json({ error: 'Enter a valid Nigerian phone number' });
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expires_at = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const supa = await fetch(`${process.env.SUPABASE_URL}/rest/v1/otp_codes`, {
      method: 'POST',
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({ phone: to, code, expires_at })
    });

    if (!supa.ok) throw new Error('Could not save OTP');

    const sms = await fetch('https://api.ng.termii.com/api/sms/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: process.env.TERMII_API_KEY,
        to,
        from: process.env.TERMII_SENDER_ID || 'Asaptrade',
        sms: `Your ASAP Trade verification code is ${code}. This code expires in 10 minutes. Do not share with anyone.`,
        type: 'plain',
        channel: 'generic'
      })
    });

    const data = await sms.json().catch(() => ({}));

    if (!sms.ok) {
      return res.status(502).json({
        error: data.message || 'SMS could not be sent yet. Sender ID may still be in review.'
      });
    }

    return res.status(200).json({ success: true, message: 'OTP sent' });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Server error' });
  }
}
