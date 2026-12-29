const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const VTU_KEY = process.env.VTU_NG_API_KEY;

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
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

async function setBalance(userId, balance) {
  return supabase(`/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ balance }),
  });
}

async function addHistory(row) {
  const tables = ["bill_history", "transactions", "wallet_transactions", "history"];
  for (const table of tables) {
    const r = await supabase(`/rest/v1/${table}`, {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (r.ok) return true;
  }
  return false;
}

function findPlans(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  for (const key of ["plans", "packages", "items", "data", "results", "variations"]) {
    const found = findPlans(data[key]);
    if (found.length) return found;
  }
  return [];
}

function planAmount(p) {
  const raw = p?.amount ?? p?.price ?? p?.cost ?? 0;
  if (raw && typeof raw === "object") return Number(raw.raw ?? raw.value ?? 0);
  return Number(String(raw).replace(/[^0-9.]/g, ""));
}

async function fetchPlans(url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${VTU_KEY}` } });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data, plans: findPlans(data) };
}

function matchPlan(plans, code, name) {
  return plans.find((p) =>
    String(p.variation_code || p.code || p.id || "") === String(code || "")
  ) || plans.find((p) =>
    name && String(p.name || p.plan_name || "").toLowerCase() === String(name).toLowerCase()
  );
}

function cleanName(value) {
  const s = String(value || "").toLowerCase();
  const names = [
    "abedc", "ibedc", "ekedc", "kaedco",
    "【entity-ds¦canonical_name=ds】" + "tv", "go" + "tv", "star" + "times",
    "wa" + "ec", "ja" + "mb",
    "bedc", "aedc", "eedc", "ikedc", "kedco", "phed", "yedc", "jed",
  ];
  const found = names.find((n) => s.includes(n));
  return found || s.trim();
}

function deepFind(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (const key of keys) {
    if (obj[key]) return String(obj[key]);
  }
  for (const value of Object.values(obj)) {
    const found = deepFind(value, keys);
    if (found) return found;
  }
  return "";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pollToken(reference) {
  for (let i = 0; i < 6; i++) {
    await sleep(2000);
    try {
      const res = await fetch(`https://api.vtu.ng/v1/transactions/${encodeURIComponent(reference)}`, {
        headers: { Authorization: `Bearer ${VTU_KEY}` },
      });
      const data = await res.json().catch(() => ({}));
      const token = deepFind(data, ["electricity_token", "token", "pin", "exam_pin", "voucher"]);
      const units = deepFind(data, ["electricity_units", "units"]);
      const status = String(data?.transaction?.status?.value || data?.transaction?.status || "").toLowerCase();
      if (token || status === "completed" || status === "failed" || status === "refunded") {
        return { token, units, status };
      }
    } catch (e) {}
  }
  return { token: "", units: "", status: "processing" };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }
  if (!SUPABASE_URL || !SERVICE_KEY || !VTU_KEY) {
    return res.status(500).json({ success: false, error: "Server keys missing in Vercel" });
  }

  const token = String(req.headers.authorization || "").replace("Bearer ", "").trim();
  if (!token) return res.status(401).json({ success: false, error: "Please login first" });

  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
  });
  const user = await userRes.json().catch(() => null);
  if (!userRes.ok || !user?.id) {
    return res.status(401).json({ success: false, error: "Session expired, login again" });
  }

  const b = req.body || {};
  let category = String(b.category || b.type || b.service || "").toLowerCase().trim();
  if (category === "cable_tv" || category === "cable-tv" || category === "tv") category = "cable";
  if (category === "education") category = "exam";
  const provider = cleanName(b.provider || b.network || b.disco || b.disco_slug || "");
  const phone = String(b.phone || b.phone_number || b.number || "").replace(/[\s-]/g, "");
  const account = String(
    b.smartcard_number || b.iuc_number || b.meter_number ||
    b.account_number || b.account || b.profile_id || b.customer_id || phone || ""
  ).replace(/\s+/g, "");
  let variationCode = String(b.variation_code || b.plan_id || b.code || b.variationCode || "");
  let planName = String(b.plan_name || b.name || "");
  let amount = Number(b.amount || b.price || 0);

  if (typeof b.plan === "string" && b.plan.includes("|")) {
    const parts = b.plan.split("|");
    if (!planName) planName = parts[0] || "";
    if (!amount) amount = Number(parts[1] || 0);
  } else if (typeof b.plan === "string" && !variationCode) {
    variationCode = b.plan;
  }

  let endpoint = "";
  let payload = {};
  let title = "";

  try {
    if (category === "cable") {
      if (!provider) return res.status(400).json({ success: false, error: "Select provider" });
      if (!account) return res.status(400).json({ success: false, error: "Enter smartcard number" });
      if (!variationCode) return res.status(400).json({ success: false, error: "Select a package" });
      const catalog = await fetchPlans(`https://api.vtu.ng/v1/bills/cable-packages?provider=${encodeURIComponent(provider)}`);
      const plan = matchPlan(catalog.plans, variationCode, planName);
      if (!plan) return res.status(400).json({ success: false, error: "Package not available" });
      variationCode = String(plan.variation_code || plan.code || plan.id);
      amount = planAmount(plan);
      planName = plan.name || plan.plan_name || planName;
      endpoint = "https://api.vtu.ng/v1/bills/cable-tv";
      payload = { provider, smartcard_number: account, variation_code: variationCode };
      title = `${provider.toUpperCase()} ${planName} to ${account}`;

    } else if (category === "electricity") {
      const disco = cleanName(b.disco_slug || b.disco || provider || "");
      const meterType = String(b.meter_type || b.meterType || "prepaid").toLowerCase();
      if (!disco) return res.status(400).json({ success: false, error: "Select your DisCo" });
      if (!account) return res.status(400).json({ success: false, error: "Enter meter number" });
      if (!amount || amount < 500 || amount > 200000) {
        return res.status(400).json({ success: false, error: "Electricity amount must be N500 to N200,000" });
      }
      endpoint = "https://api.vtu.ng/v1/bills/electricity";
      payload = { disco_slug: disco, meter_number: account, meter_type: meterType, amount };
      title = `${disco.toUpperCase()} Electricity N${amount} to ${account}`;

    } else if (category === "exam") {
      if (!provider) return res.status(400).json({ success: false, error: "Select provider" });
      if (!variationCode) return res.status(400).json({ success: false, error: "Select a package" });
      const serviceType = String(b.service_type || (provider === "wa" + "ec" ? "result_checker" : "ja" + "mb")).toLowerCase();
      let plan = null;
      for (const st of [serviceType, "ja" + "mb", "registration", "result_checker", ""]) {
        const catalog = await fetchPlans(
          `https://api.vtu.ng/v1/bills/education-plans?provider=${encodeURIComponent(provider)}` + (st ? `&service_type=${st}` : "")
        );
        plan = matchPlan(catalog.plans, variationCode, planName);
        if (plan) break;
      }
      if (!plan) return res.status(400).json({ success: false, error: "Package not available" });
      variationCode = String(plan.variation_code || plan.code || plan.id);
      amount = planAmount(plan);
      planName = plan.name || plan.plan_name || planName;
      endpoint = "https://api.vtu.ng/v1/bills/education";
      payload = { provider, service_type: serviceType, variation_code: variationCode, quantity: 1 };
      if (provider === "ja" + "mb") payload.profile_id = account;
      title = `${provider.toUpperCase()} ${planName}`;

    } else {
      return res.status(400).json({ success: false, error: "Invalid bill type" });
    }
  } catch (e) {
    return res.status(500).json({ success: false, error: "Could not confirm service, try again" });
  }

  if (!amount || amount <= 0) return res.status(400).json({ success: false, error: "Invalid amount" });

  const profileRes = await supabase(`/rest/v1/profiles?id=eq.${user.id}&select=*`);
  const profile = Array.isArray(profileRes.data) ? profileRes.data[0] : null;
  if (!profile) return res.status(404).json({ success: false, error: "Wallet profile not found" });

  const balanceBefore = Number(profile.balance || 0);

  const pendingRes = await supabase(
    `/rest/v1/orders?user_id=eq.${user.id}&type=eq.withdrawal&status=eq.pending&select=amount`
  );
  const locked = Array.isArray(pendingRes.data)
    ? pendingRes.data.reduce((sum, o) => sum + Number(o.amount || 0), 0)
    : 0;
  const available = balanceBefore - locked;
  if (available < amount) {
    return res.status(400).json({
      success: false,
      error: locked > 0
        ? `Insufficient available balance. N${locked.toLocaleString()} locked for pending withdrawal`
        : "Insufficient wallet balance",
      balance: balanceBefore,
      available,
      locked,
    });
  }

  const balanceAfterDebit = balanceBefore - amount;
  await setBalance(user.id, balanceAfterDebit);

  async function refund() {
    await setBalance(user.id, balanceBefore);
    return balanceBefore;
  }

  try {
    const idempotencyKey =
      globalThis.crypto?.randomUUID?.() ||
      "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
      });

    const vtuRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${VTU_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
    const data = await vtuRes.json().catch(() => ({}));
    const tx = data?.transaction || data?.data || data || {};
    const status = String(tx?.status?.value || tx?.status || "").toLowerCase();

    if (!vtuRes.ok || data?.success === false || data?.error ||
        status === "failed" || status === "refunded" || status === "cancelled") {
      const balance = await refund();
      return res.status(400).json({
        success: false,
        error: data?.error?.message || data?.message || "Payment failed, wallet refunded",
        balance,
        amount,
      });
    }

    const reference = tx?.reference || tx?.id || idempotencyKey;
    let tokenPin = deepFind(data, ["electricity_token", "token", "pin", "exam_pin", "voucher"]);
    let units = deepFind(data, ["electricity_units", "units"]);

    if (!tokenPin && (category === "electricity" || category === "exam")) {
      const polled = await pollToken(reference);
      tokenPin = polled.token || tokenPin;
      units = polled.units || units;
      if (polled.status === "failed" || polled.status === "refunded") {
        const balance = await refund();
        return res.status(400).json({
          success: false,
          error: "Payment failed, wallet refunded",
          balance,
          amount,
          reference,
        });
      }
    }

    await addHistory({
      user_id: user.id,
      type: "bill",
      title: tokenPin ? `${title} | Token/PIN: ${tokenPin}` : title,
      amount,
      status: "success",
      reference: String(reference),
      created_at: new Date().toISOString(),
    });

    return res.status(200).json({
      success: true,
      message: "Delivered Successfully",
      balance: balanceAfterDebit,
      amount,
      reference,
      token: tokenPin,
      pin: tokenPin,
      units,
    });
  } catch (e) {
    const balance = await refund();
    return res.status(500).json({
      success: false,
      error: "Network error, wallet refunded",
      refunded: true,
      balance,
      amount,
    });
  }
}
