const SUPABASE_URL = String(
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  ''
).replace(/\s/g, '').replace(/\/$/, '');

const SERVICE_KEY = String(
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  ''
).replace(/\s/g, '');

const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const TELEGRAM_CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || '').trim();

function cleanText(value, max = 500) {
  if (value && typeof value === 'object') {
    try { value = JSON.stringify(value); } catch (e) { value = ''; }
  }
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

async function supabase(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  return { ok: res.ok, status: res.status, data };
}

async function getUser(req) {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return null;

  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) return null;
  const user = await res.json().catch(() => null);
  if (!user || !user.id || !user.email) return null;
  return user;
}

function parseDetails(details) {
  try { return JSON.parse(details || '{}'); }
  catch (e) { return { details: String(details || '') }; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!SUPABASE_URL || !SERVICE_KEY) {
    return res.status(500).json({ ok: false, error: 'Server not configured' });
  }

  try {
    const user = await getUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Login required' });
    }

    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) { body = {}; }
    }

    const type = cleanText(body.type, 30).toLowerCase();
    const title = cleanText(body.title, 160);
    const note = cleanText(body.details, 1000);
    const amount = Math.round(Number(body.amount) * 100) / 100;

    if (!['crypto', 'payment'].includes(type)) {
      return res.status(400).json({ ok: false, error: 'Invalid order type' });
    }
    if (!title) {
      return res.status(400).json({ ok: false, error: 'Order title required' });
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
      return res.status(400).json({ ok: false, error: 'Invalid amount' });
    }

    const details = JSON.stringify({
      title,
      email: String(user.email).toLowerCase(),
      details: note,
    });

    const since = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const recent = await supabase(
      `/rest/v1/orders?select=id,user_id,type,amount,status,reference,details,created_at` +
      `&user_id=eq.${encodeURIComponent(user.id)}` +
      `&type=eq.${encodeURIComponent(type)}` +
      `&status=eq.pending` +
      `&created_at=gte.${encodeURIComponent(since)}` +
      `&order=created_at.desc&limit=5`
    );

    if (recent.ok && Array.isArray(recent.data)) {
      const duplicate = recent.data.find(order =>
        Number(order.amount) === amount &&
        String(order.details || '') === details
      );

      if (duplicate) {
        return res.status(200).json({
          ok: true,
          duplicate: true,
          telegramSent: false,
          order: {
            id: duplicate.id,
            reference: duplicate.reference,
            type: duplicate.type,
            title,
            amount: Number(duplicate.amount),
            status: duplicate.status,
            created_at: duplicate.created_at,
          },
        });
      }
    }

    const prefix = type === 'crypto' ? 'CRY' : 'PAY';
    const reference =
      prefix +
      Date.now().toString(36).toUpperCase() +
      Math.random().toString(36).slice(2, 8).toUpperCase();

    const inserted = await supabase('/rest/v1/orders', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: user.id,
        type,
        amount,
        status: 'pending',
        reference,
        details,
      }),
    });

    if (!inserted.ok || !Array.isArray(inserted.data) || !inserted.data[0]) {
      return res.status(500).json({ ok: false, error: 'Could not save order' });
    }

    const order = inserted.data[0];
    const saved = parseDetails(order.details);
    let telegramSent = false;

    if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
      const message = [
        'New ASAP Trade order',
        `Reference: ${order.reference}`,
        `Type: ${order.type}`,
        `Title: ${saved.title || title}`,
        `Amount: ₦${Number(order.amount || 0).toLocaleString()}`,
        `Status: ${order.status}`,
        `Email: ${saved.email || user.email}`,
        saved.details ? `Details: ${saved.details}` : '',
      ].filter(Boolean).join('\n');

      const tg = await fetch(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: TELEGRAM_CHAT_ID,
            text: message,
          }),
        }
      ).catch(() => null);

      telegramSent = !!(tg && tg.ok);
    }

    return res.status(200).json({
      ok: true,
      telegramSent,
      order: {
        id: order.id,
        reference: order.reference,
        type: order.type,
        title: saved.title || title,
        amount: Number(order.amount),
        status: order.status,
        created_at: order.created_at,
      },
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Order failed' });
  }
}
