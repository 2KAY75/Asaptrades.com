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

function normalize(row, table) {
  const rawType = String(row.type || row.category || "").toLowerCase();
  let type = rawType;
  if (table.includes("deposit")) type = "deposit";
  else if (table.includes("withdraw")) type = "withdrawal";
  else if (table.includes("bill")) type = "bill";
  else if (table.includes("airtime")) type = "airtime";
  else if (table.includes("data")) type = "data";
  if (!type) type = "bill";

  const title = row.title || row.description || row.plan_name || row.service ||
    (type === "deposit" ? "Deposit" : type === "withdrawal" ? "Withdrawal" :
     type === "airtime" ? "Airtime" : type === "data" ? "Data" : "Bill Payment");

  const details = [row.bank_name, row.bank, row.account_number, row.account_name,
    row.sender_name ? "Sender: " + row.sender_name : "", row.phone,
    row.meter_number, row.smartcard_number]
    .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" • ");

  return {
    id: String(row.id || ""),
    type,
    title: String(title),
    details,
    amount: Number(row.amount || 0),
    status: String(row.status || "success").toLowerCase(),
    reference: String(row.reference || row.ref || ""),
    token: tokenOf(row.token || title),
    created_at: row.created_at || row.date || new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  try {
    if (req.method !== "GET") return res.status(405).json({ success: false, error: "Method not allowed" });
    const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return res.status(401).json({ success: false, error: "Login required" });

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
    });
    const user = await userRes.json().catch(() => null);
    if (!userRes.ok || !user?.id) return res.status(401).json({ success: false, error: "Session expired" });

    const prof = await supabase(`/rest/v1/profiles?id=eq.${user.id}&select=balance`);
    const balance = Number((Array.isArray(prof.data) && prof.data[0]?.balance) || 0);

    const tables = ["bill_history", "transactions", "wallet_transactions", "history",
      "deposits", "withdrawals", "airtime_orders", "data_orders", "bills", "bill_payments"];
    let items = [];

    for (const table of tables) {
      for (const col of ["user_id", "email", "user_email"]) {
        const val = col === "user_id" ? user.id : encodeURIComponent(user.email || "");
        if (!val) continue;
        const r = await supabase(`/rest/v1/${table}?${col}=eq.${val}&select=*&order=created_at.desc&limit=100`);
        if (r.ok && Array.isArray(r.data)) {
          items.push(...r.data.map((row) => normalize(row, table)));
          break;
        }
      }
    }

    const seen = new Set();
    items = items.filter((x) => {
      const key = x.token || x.reference || (x.type + x.amount + x.created_at);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    return res.status(200).json({ success: true, balance, email: user.email, items });
  } catch (e) {
    return res.status(500).json({ success: false, error: "Could not load history" });
  }
}
