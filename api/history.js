const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY;

async function supabase(path) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, data };
}

function tokenOf(text) {
  const m = String(text || "").match(/\d{20}/);
  return m ? m[0] : "";
}

function detailsOf(row) {
  const parts = [
    row.bank_name, row.bank, row.account_number, row.account_name,
    row.sender_name ? "Sender: " + row.sender_name : "",
    row.sender ? "Sender: " + row.sender : "",
    row.depositor_name ? "Sender: " + row.depositor_name : "",
    row.phone, row.phone_number, row.meter_number, row.smartcard_number,
    row.note,
  ];

  for (const key of ["details", "metadata", "meta", "extra", "data"]) {
    const v = row[key];
    if (!v) continue;
    if (typeof v === "string") {
      parts.push(v);
    } else if (typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        if (val === null || val === undefined || typeof val === "object") continue;
        if (["id", "user_id", "token"].includes(k)) continue;
        parts.push(String(val));
      }
    }
  }

  return parts
    .filter(Boolean)
    .map(String)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join(" • ");
}

function normalize(row, table) {
  const rawType = String(row.type || row.category || row.service_type || "").toLowerCase();
  let type = "bill";

  if (table === "bill_history") type = "bill";
  else if (rawType.includes("deposit") || rawType === "credit" || rawType.includes("fund")) type = "deposit";
  else if (rawType.includes("withdraw")) type = "withdrawal";
  else if (rawType.includes("airtime")) type = "airtime";
  else if (rawType.includes("data")) type = "data";
  else if (rawType) type = rawType;

  const title = row.title || row.description || row.plan_name || row.service ||
    row.product || row.network ||
    (type === "deposit" ? "Deposit" :
     type === "withdrawal" ? "Withdrawal" :
     type === "airtime" ? "Airtime" :
     type === "data" ? "Data" : "Bill Payment");

  return {
    id: String(row.id || ""),
    type,
    title: String(title),
    details: detailsOf(row),
    amount: Number(row.amount || row.price || row.total || row.value || 0),
    status: String(row.status || row.state || "success").toLowerCase(),
    reference: String(row.reference || row.ref || row.order_ref || row.transaction_reference || ""),
    token: tokenOf(row.token || title),
    created_at: row.created_at || row.createdAt || row.submitted_at || row.date || row.updated_at || new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  try {
    if (req.method !== "GET") {
      return res.status(405).json({ success: false, error: "Method not allowed" });
    }
    if (!SUPABASE_URL || !SERVICE_KEY) {
      return res.status(500).json({ success: false, error: "Server not configured" });
    }

    const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return res.status(401).json({ success: false, error: "Login required" });

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
    });
    const user = await userRes.json().catch(() => null);
    if (!userRes.ok || !user?.id) {
      return res.status(401).json({ success: false, error: "Session expired" });
    }

    const prof = await supabase(`/rest/v1/profiles?id=eq.${user.id}&select=balance`);
    const balance = Number((Array.isArray(prof.data) && prof.data[0]?.balance) || 0);

    let items = [];
    for (const table of ["bill_history", "orders"]) {
      const r = await supabase(
        `/rest/v1/${table}?user_id=eq.${user.id}&select=*&order=created_at.desc&limit=200`
      );
      if (r.ok && Array.isArray(r.data)) {
        items.push(...r.data.map((row) => normalize(row, table)));
      }
    }

    const seen = new Set();
    items = items
      .filter((x) => x.amount > 0)
      .filter((x) => {
        const key = x.token || x.reference ||
          (x.type + "|" + x.amount + "|" + x.created_at + "|" + x.title);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    return res.status(200).json({
      success: true,
      balance,
      email: user.email,
      items,
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: "Could not load history" });
  }
}
