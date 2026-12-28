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
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  return { ok: res.ok, status: res.status, data };
}

function findPlans(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.plans)) return data.plans;
  if (Array.isArray(data?.data?.plans)) return data.data.plans;
  if (Array.isArray(data?.variations)) return data.variations;
  if (Array.isArray(data?.data?.variations)) return data.data.variations;
  return [];
}

function deepFind(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) {
    if (obj[k]) return String(obj[k]);
  }
  for (const v of Object.values(obj)) {
    const found = deepFind(v, keys);
    if (found) return found;
  }
  return "";
}

async function setBalance(userId, balance) {
  await supabase(`/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ balance }),
  });
}

async function addHistory(row) {
  const tables = ["transactions", "wallet_transactions", "history"];
  for (const table of tables) {
    const r = await supabase(`/rest/v1/${table}`, {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (r.ok) return;
  }
}

const DISCO_SLUGS = {
  ikeja: "ikeja-electric",
  eko: "eko-electric",
  abuja: "abuja-electric",
  ibadan: "ibadan-electric",
  enugu: "enugu-electric",
  portharcourt: "port-harcourt-electric",
  "port-harcourt": "port-harcourt-electric",
  kaduna: "kaduna-electric",
  kano: "kano-electric",
  jos: "jos-electric",
  benin: "benin-electric",
  yola: "yola-electric",
  aba: "aba-electric",
};

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({ success: false, error: "Method not allowed" });
    }
    if (!SUPABASE_URL || !SERVICE_KEY || !VTU_KEY) {
      return res.status(500).json({ success: false, error: "Server not configured" });
    }

    const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ success: false, error: "Please login first" });

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
    });
    const user = await userRes.json().catch(() => null);
    if (!userRes.ok || !user?.id) {
      return res.status(401).json({ success: false, error: "Session expired, login again" });
    }

    const b = req.body || {};
    const category = String(b.category || "");
    const provider = String(b.provider || "").toLowerCase();
    const variationCode = String(b.variation_code || b.variationCode || "");
    const account = String(
      b.smartcard_number || b.iuc_number || b.account_number || b.customer_id || ""
    ).replace(/\s+/g, "");
    const discoRaw = String(b.disco_slug || b.disco || "").toLowerCase();
    const disco = DISCO_SLUGS[discoRaw] || discoRaw;
    const meterType = String(b.meter_type || "prepaid").toLowerCase();
    const meter = String(b.meter_number || "").replace(/\s+/g, "");
    const phone = String(b.phone || "").replace(/\s+/g, "");
    let amount = Number(b.amount || 0);
    let planName = String(b.plan_name || "");

    let endpoint = "";
    let payload = {};
    let title = "";

    if (category === "cable") {
      if (!["ds" + "tv", "go" + "tv", "startimes"].includes(provider)) {
        return res.status(400).json({ success: false, error: "Invalid cable provider" });
      }
      if (!account) return res.status(400).json({ success: false, error: "Enter smartcard / IUC number" });
      if (!variationCode) return res.status(400).json({ success: false, error: "Select a package first" });

      const planRes = await fetch(
        `https://asaptrades.com.ng/api/bills-plans?category=cable&provider=${encodeURIComponent(provider)}`
      );
      const planData = await planRes.json().catch(() => null);
      const plan = findPlans(planData).find(
        (p) => String(p.variation_code || p.code || p.id) === variationCode
      );
      if (!plan) return res.status(400).json({ success: false, error: "Package not found, refresh and try again" });

      amount = Number(plan.amount || plan.price || amount);
      planName = plan.name || planName;
      if (!amount) return res.status(400).json({ success: false, error: "Invalid package amount" });

      endpoint = "https://api.vtu.ng/v1/bills/cable";
      payload = {
        provider,
        smartcard_number: account,
        iuc_number: account,
        variation_code: variationCode,
        phone,
        amount,
      };
      title = `Cable TV - ${planName} (${account})`;
    } else if (category === "electricity") {
      if (!disco) return res.status(400).json({ success: false, error: "Select electricity provider" });
      if (!meter) return res.status(400).json({ success: false, error: "Enter meter number" });
      if (!amount || amount < 500) {
        return res.status(400).json({ success: false, error: "Minimum electricity amount is ₦500" });
      }
      endpoint = "https://api.vtu.ng/v1/bills/electricity";
      payload = {
        provider: disco,
        disco_slug: disco,
        meter_number: meter,
        meter_type: meterType,
        phone,
        amount,
      };
      title = `Electricity - ${disco} (${meter})`;
    } else if (category === "exam") {
      if (!["waec", "jamb"].includes(provider)) {
        return res.status(400).json({ success: false, error: "Invalid exam provider" });
      }
      if (!variationCode) return res.status(400).json({ success: false, error: "Select a package first" });

      const planRes = await fetch(
        `https://asaptrades.com.ng/api/bills-plans?category=exam&provider=${encodeURIComponent(provider)}`
      );
      const planData = await planRes.json().catch(() => null);
      const plan = findPlans(planData).find(
        (p) => String(p.variation_code || p.code || p.id) === variationCode
      );
      if (plan) {
        amount = Number(plan.amount || plan.price || amount);
        planName = plan.name || planName;
      }
      if (!amount) return res.status(400).json({ success: false, error: "Invalid package amount" });

      endpoint = "https://api.vtu.ng/v1/bills/education";
      payload = {
        provider,
        variation_code: variationCode,
        phone,
        profile_id: account || phone,
        amount,
      };
      title = `Exam Pin - ${planName || provider.toUpperCase()}`;
    } else {
      return res.status(400).json({ success: false, error: "Invalid bill type" });
    }

    const profileRes = await supabase(
      `/rest/v1/profiles?id=eq.${user.id}&select=*`
    );
    const profile = Array.isArray(profileRes.data) ? profileRes.data[0] : null;
    if (!profile) return res.status(404).json({ success: false, error: "Wallet profile not found" });

    const balanceBefore = Number(profile.balance || 0);
    if (balanceBefore < amount) {
      return res.status(400).json({
        success: false,
        error: "Insufficient wallet balance",
        balance: balanceBefore,
      });
    }

    const balanceAfterDebit = balanceBefore - amount;
    await setBalance(user.id, balanceAfterDebit);

    const reference = `BILL-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    let vtuData = null;
    let vtuOk = false;

    try {
      const vtuRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VTU_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ ...payload, reference }),
      });
      vtuData = await vtuRes.json().catch(() => null);
      const status = String(
        vtuData?.data?.status?.value || vtuData?.data?.status ||
        vtuData?.status?.value || vtuData?.status || ""
      ).toLowerCase();
      vtuOk = vtuRes.ok && !["failed", "refunded", "cancelled"].includes(status);
    } catch (e) {
      vtuOk = false;
      vtuData = { error: { message: "Network error" } };
    }

    if (!vtuOk) {
      await setBalance(user.id, balanceBefore);
      await addHistory({
        user_id: user.id,
        type: "bill",
        title,
        amount,
        status: "failed",
        reference,
        created_at: new Date().toISOString(),
      });
      const message =
        vtuData?.error?.message || vtuData?.message ||
        "Payment failed, wallet refunded";
      return res.status(400).json({
        success: false,
        error: message,
        balance: balanceBefore,
      });
    }

    const tokenOut = deepFind(vtuData, [
      "token", "pin", "electricity_token", "exam_pin", "voucher_code",
    ]);

    await addHistory({
      user_id: user.id,
      type: "bill",
      title,
      amount,
      status: "success",
      reference,
      created_at: new Date().toISOString(),
    });

    return res.status(200).json({
      success: true,
      message: "Delivered Successfully",
      token: tokenOut,
      reference,
      balance: balanceAfterDebit,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      error: "Server error, check History before trying again",
    });
  }
}
