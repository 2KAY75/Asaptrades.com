export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { phone, code, user_id } = req.body || {};
    if (!phone || !code) {
      return res.status(400).json({ error: 'Phone and code required' });
    }

    let to = String(phone).replace(/\D/g, '');
    if (to.startsWith('0')) to = '234' + to.slice(1);

    const baseUrl = String(process.env.SUPABASE_URL || '')
      .replace(/\s/g, '')
      .replace(/\/rest\/v1.*$/, '')
      .replace(/\/$/, '');

    const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').replace(/\s/g, '');

    const headers = {
      apikey: key,
      'Content-Type': 'application/json'
    };

    if (!key.startsWith('sb_')) {
      headers.Authorization = `Bearer ${key}`;
    }

    const url = `${baseUrl}/rest/v1/otp_codes?phone=eq.${to}&code=eq.${encodeURIComponent(code)}&expires_at=gt.${new Date().toISOString()}&order=created_at.desc&limit=1`;

    const r = await fetch(url, { headers });
    const rows = await r.json().catch(() => []);

    if (!r.ok || !rows.length) {
      return res.status(400).json({ error: 'Invalid or expired code' });
    }

    await fetch(`${baseUrl}/rest/v1/otp_codes?id=eq.${rows[0].id}`, {
      method: 'DELETE',
      headers
    });

    if (user_id) {
      await fetch(`${baseUrl}/rest/v1/profiles?id=eq.${user_id}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ phone: to, phone_verified: true })
      });
    }

    return res.status(200).json({ success: true, phone_verified: true });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Server error' });
  }
}
        },
        body: JSON.stringify({ phone: to, phone_verified: true })
      });
    }

    return res.status(200).json({ success: true, phone_verified: true });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Server error' });
  }
}
