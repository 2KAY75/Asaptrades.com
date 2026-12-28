const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY;
const VTU_KEY = process.env.VTU_NG_API_KEY || process.env.VTU_API_KEY || process.env.VTUNG_API_KEY || process.env.VTU_SECRET_KEY;

async function supabase(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

function deepFind(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== "" && typeof v !== "object") return String(v);
  }
  for (const v of Object.values(obj)) {
    const found = deepFind(v, keys);
    if (found) return found;
  }
  return "";
}

function extractToken(data) {
  let token = deepFind(data, [
    "electricity_token", "electricityToken", "token_code", "main_token",
    "mainToken", "purchased_code", "vend_code", "credit_token",
    "recharge_token", "exam_pin", "pin_code", "token", "pin", "serial"
  ]);
  if (!token) {
    const m = JSON.stringify(data || {}).match(/\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}/);
    if (m) token = m[0].replace(/\D/g, "");
  }
  return token;
}

async function setBalance(userId, balance) {
  await supabase(`/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ balance }),
  });
}

async function addHistory(row) {
  const variants = [
    row,
    { user_id: row.user_id, type: row.type, description: row.title, amount: row.amount, status: row.status, reference: row.reference, created_at: row.created_at },
    { user_id: row.user_id, type: row.type, amount: row.amount, status: row.status, reference: row.reference, created_at: row.created_at },
    { user_id: row.user_id, description: row.title, amount: row.amount, status: row.status, reference: row.reference, created_at: row.created_at },
  ];
  for (const table of ["transactions", "wallet_transactions", "history"]) {
    for (const v of variants) {
      const r = await supabase(`/rest/v1/${table}`, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(v),
      });
      if (r.ok) return true;
    }
  }
  return false;
}

const DISCO_SLUGS = {
  ikeja: "ikedc", ikedc: "ikedc", eko: "ekedc", ekedc: "ekedc",
  abuja: "aedc", aedc: "aedc", ibadan: "ibedc", ibedc: "ibedc",
  enugu: "eedc", eedc: "eedc", portharcourt: "phed", "port-harcourt": "phed", phed: "phed",
  kaduna: "kaedco", kaedco: "kaedco", kano: "kedco", kedco: "kedco",
  jos: "jed", jed: "jed", benin: "bedc", bedc: "bedc",
  yola: "yedc", yedc: "yedc", aba: "abedc", abedc: "abedc",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({ success: false, error: "Method not allowed" });
    }
    if (!SUPABASE_URL || !SERVICE_KEY || !VTU_KEY) {
      return res.status(500).json({ success: false, error: "Server not configured" });
    }

    const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return res.status(401).json({ success: false, error: "Login required" });

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
    });
    const user = await userRes.json().catch(() => null);
    if (!userRes.ok || !user?.id) {
      return res.status(401).json({ success: false, error: "Session expired, login again" });
    }

    const b = req.body || {};
    const category = String(b.category || "").toLowerCase();
    const provider = String(b.provider || "").toLowerCase().trim();
    const variationCode = String(b.variation_code || b.variationCode || "").trim();
    const account = String(b.smartcard_number || b.iuc_number || b.account || b.profile_id || "").replace(/\s+/g, "");
    const discoRaw = String(b.disco_slug || b.disco || provider || "").toLowerCase().trim();
    const disco = DISCO_SLUGS[discoRaw] || discoRaw;
    const meterType = String(b.meter_type || "prepaid").toLowerCase();
    const meter = String(b.meter_number || b.meter || "").replace(/\s+/g, "");
    const phone = String(b.phone || "").trim();
    const amount = Number(b.amount || 0);
    const planName = String(b.plan_name || b.planName || "").trim();

    if (!amount || amount <= 0) {
      return res.status(400).json({ success: false, error: "Enter a valid amount" });
    }

    let endpoint = "";
    let payload = {};
    let title = planName;

    if (category.includes("electric")) {
      if (!disco || !meter) return res.status(400).json({ success: false, error: "Select provider and enter meter number" });
      endpoint = "https://api.vtu.ng/v1/bills/electricity";
      payload = { disco_slug: disco, meter_number: meter, meter_type: meterType, amount };
      title = title || `Electricity ${disco.toUpperCase()} ${meterType} ${meter}`;
    } else if (category.includes("cable") || category.includes("tv") || ["dstv", "gotv", "startimes"].includes(provider)) {
      if (!provider || !account) return res.status(400).json({ success: false, error: "Select provider and enter smartcard number" });
      endpoint = "https://api.vtu.ng/v1/bills/cable-tv";
      payload = { provider, smartcard_number: account, amount, subscription_type: variationCode ? "change" : "renew" };
      if (variationCode) payload.variation_code = variationCode;
      title = title || `${provider.toUpperCase()} subscription ${account}`;
    } else if (category.includes("exam") || category.includes("education") || ["waec", "jamb"].includes(provider)) {
      if (!provider || !variationCode) return res.status(400).json({ success: false, error: "Select an exam plan" });
      endpoint = "https://api.vtu.ng/v1/bills/education";
      payload = { provider, variation_code: variationCode, amount, quantity: 1 };
      if (b.service_type) payload.service_type = String(b.service_type);
      if (provider === "jamb" && account) payload.profile_id = account;
      title = title || `${provider.toUpperCase()} ${variationCode}`;
    } else {
      return res.status(400).json({ success: false, error: "Unknown bill category" });
    }

    const prof = await supabase(`/rest/v1/profiles?id=eq.${user.id}&select=balance`);
    const profile = Array.isArray(prof.data) ? prof.data[0] : null;
    if (!profile) return res.status(400).json({ success: false, error: "Wallet profile not found" });

    const balanceBefore = Number(profile.balance || 0);
    if (balanceBefore < amount) {
      return res.status(400).json({ success: false, error: "Insufficient wallet balance", balance: balanceBefore });
    }

    const balanceAfterDebit = balanceBefore - amount;
    const reference = "BILL-" + Date.now();
    await setBalance(user.id, balanceAfterDebit);

    const vtuRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${VTU_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(payload),
    });
    const vtuData = await vtuRes.json().catch(() => ({}));

    if (!vtuRes.ok) {
      await setBalance(user.id, balanceBefore);
      await addHistory({ user_id: user.id, type: "bill", title, amount, status: "failed", reference, created_at: new Date().toISOString() });
      const message = vtuData?.error?.message || vtuData?.message || "Payment failed, wallet refunded";
      return res.status(400).json({ success: false, error: message, balance: balanceBefore });
    }

    const vtuRef = vtuData?.transaction?.reference || reference;
    let finalData = vtuData;
    let status = String(vtuData?.transaction?.status?.value || vtuData?.transaction?.status || "processing").toLowerCase();

    for (let i = 0; i < 10 && !["completed", "failed", "refunded", "cancelled"].includes(status); i++) {
      await sleep(2000);
      const check = await fetch(`https://api.vtu.ng/v1/transactions/${encodeURIComponent(vtuRef)}`, {
        headers: { Authorization: `Bearer ${VTU_KEY}` },
      });
      const checkData = await check.json().catch(() => null);
      if (checkData) {
        finalData = checkData;
        status = String(checkData?.transaction?.status?.value || checkData?.transaction?.status || status).toLowerCase();
      }
    }

    if (["failed", "refunded", "cancelled"].includes(status)) {
      await setBalance(user.id, balanceBefore);
      await addHistory({ user_id: user.id, type: "bill", title, amount, status: "failed", reference: vtuRef, created_at: new Date().toISOString() });
      return res.status(400).json({ success: false, error: "Payment failed, wallet refunded", balance: balanceBefore, reference: vtuRef });
    }

    const tokenOut = extractToken(finalData);
    const units = deepFind(finalData, ["electricity_units", "units"]);
    const finalTitle = tokenOut ? `${title} Token: ${tokenOut}` : title;
    const historyStatus = status === "completed" ? "success" : "pending";

    await addHistory({ user_id: user.id, type: "bill", title: finalTitle, amount, status: historyStatus, reference: vtuRef, created_at: new Date().toISOString() });

    return res.status(200).json({
      success: true,
      status,
      message: status === "completed" ? "Delivered Successfully" : "Payment processing, token will appear in History shortly",
      token: tokenOut,
      units,
      reference: vtuRef,
      balance: balanceAfterDebit,
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: "Server error, check History before retrying" });
  }
}
