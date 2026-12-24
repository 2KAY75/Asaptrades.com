export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    return res.status(500).json({ ok: false, error: 'Telegram not configured' });
  }

  const o = req.body || {};
  const amount = o.amount ? '₦' + Number(o.amount).toLocaleString() : '-';

  const text =
    '🔔 NEW ASAP TRADE ORDER\n\n' +
    'Order ID: ' + (o.id || '-') + '\n' +
    'Order: ' + (o.title || '-') + '\n' +
    'Amount: ' + amount + '\n' +
    'Status: ' + (o.status || 'Pending Confirmation') + '\n' +
    'Date: ' + (o.date || new Date().toLocaleString());

  try {
    const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: text })
    });
    const data = await r.json();
    if (!data.ok) {
      return res.status(500).json({ ok: false, error: data.description || 'Telegram failed' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Send failed' });
  }
}
