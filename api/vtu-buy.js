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

async function rpc(name, body) {
  return supabase(`/rest/v1/rpc/${name}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function findPlans(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.plans)) return data.plans;
  if (Array.isArray(data?.data?.plans)) return data.data.plans;
  if (Array.isArray(data?.data?.packages)) return data.data.packages;
  if (Array.isArray(data?.packages)) return data.packages;
  return [];
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!SUPABASE_URL || !SERVICE_KEY || !VTU_KEY) {
    return res.status(500).json({ error: "Server keys missing in Vercel" });
  }

  const token = String(req.headers.authorization || "").replace("Bearer ", "").trim();
  if (!token) return res.status(401).json({ error: "Please login first" });

  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
  });
  const user = await userRes.json().catch(() => null);
  if (!userRes.ok || !user?.id) {
    return res.status(401).json({ error: "Session expired, login again" });
  }

  const b = req.body || {};
  const category = String(b.category || b.type || "").toLowerCase();
  const provider = String(b.provider || "").toLowerCase().trim();
  const variationCode = String(b.variation_code || b.code || b.plan_id || b.id || "");
  const account = String(
    b.smartcard_number || b.iuc_number || b.meter_number ||
    b.account_number || b.customer_id || b.phone || ""
  ).replace(/\s+/g, "");
  const disco = String(b.disco_slug || b.disco || provider || "").toLowerCase().trim();
  const meterType = String(b.meter_type || "prepaid").toLowerCase();
  let amount = Number(b.amount || 0);
  let planName = String(b.plan_name || b.name || "");

  let endpoint = "";
  let payload = {};
  let title = "";

  if (category === "cable") {
    if (!["【entity-dstv¦canonical_name=DStv】", "gotv", "startimes"].includes(provider)) {
      return res.status(400).json({ error: "Select 【entity-DStv¦canonical_name=DStv】, GOtv, or StarTimes" });
    }
    if (!account) return res.status(400).json({ error: "Enter smartcard / IUC number" });
    if (!variationCode) return res.status(400).json({ error: "Select a package" });

    const planRes = await fetch(
      `https://api.vtu.ng/v1/bills/cable-packages?provider=${encodeURIComponent(provider)}`,
      { headers: { Authorization: `Bearer ${VTU_KEY}` } }
    );
    const planData = await planRes.json().catch(() => ({}));
    const plan = findPlans(planData).find(
      (p) => String(p.variation_code || p.code || p.id) === variationCode
    );
    if (!plan) return res.status(400).json({ error: "Package not available, reload packages" });

    amount = Number(plan.amount ?? plan.price ?? plan.cost ?? 0);
    planName = plan.name || plan.plan_name || planName;
    if (!amount) return res.status(400).json({ error: "Could not confirm package price" });

    endpoint = "https://api.vtu.ng/v1/bills/cable-tv";
    payload = { provider, smartcard_number: account, variation_code: variationCode };
    title = `${provider.toUpperCase()} ${planName} to ${account}`;

  } else if (category === "electricity") {
    if (!disco) return res.status(400).json({ error: "Select your DisCo" });
    if (!account) return res.status(400).json({ error: "Enter meter number" });
    if (!["prepaid", "postpaid"].includes(meterType)) {
      return res.status(400).json({ error: "Select prepaid or postpaid" });
    }
    if (!amount || amount < 500 || amount > 200000) {
      return res.status(400).json({ error: "Electricity amount must be ₦500 to ₦200,000" });
    }
    endpoint = "https://api.vtu.ng/v1/bills/electricity";
    payload = { disco_slug: disco, meter_number: account, meter_type: meterType, amount };
    title = `${disco.toUpperCase()} Electricity ₦${amount} to ${account}`;

  } else if (category === "exam" || category === "education") {
    if (!["waec", "jamb"].includes(provider)) {
      return res.status(400).json({ error: "Select WAEC or JAMB" });
    }
    if (!variationCode) return res.status(400).json({ error: "Select a package" });

    const serviceType = String(
      b.service_type || (provider === "waec" ? "result_checker" : "jamb")
    ).toLowerCase();

    const planRes = await fetch(
      `https://api.vtu.ng/v1/bills/education-plans?provider=${encodeURIComponent(provider)}&service_type=${encodeURIComponent(serviceType)}`,
      { headers: { Authorization: `Bearer ${VTU_KEY}` } }
    );
    const planData = await planRes.json().catch(() => ({}));
    if (!planRes.ok) {
      return res.status(400).json({
        error: planData?.error?.message || "Education service temporarily unavailable",
      });
    }
    const plan = findPlans(planData).find(
      (p) => String(p.variation_code || p.code || p.id) === variationCode
    );
    if (!plan) return res.status(400).json({ error: "Package not available" });

    amount = Number(plan.amount ?? plan.price ?? plan.cost ?? 0);
    planName = plan.name || plan.plan_name || planName;
    if (!amount) return res.status(400).json({ error: "Could not confirm package price" });

    endpoint = "https://api.vtu.ng/v1/bills/education";
    payload = { provider, service_type: serviceType, variation_code: variationCode, phone: account };
    title = `${provider.toUpperCase()} ${planName}`;

  } else {
    return res.status(400).json({ error: "Invalid bill type" });
  }

  const debit = await rpc("debit_wallet", { p_user_id: user.id, p_amount: amount });
  if (!debit.ok) {
    return res.status(400).json({
      error: "Insufficient wallet balance. Fund your wallet first.",
      amount,
    });
  }
  const balanceAfterDebit = Number(debit.data);
  const orderId = "ASAP" + Date.now();

  await supabase("/rest/v1/orders", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: orderId, user_id: user.id, title, amount, status: "processing",
    }),
  }).catch(() => null);

  const refund = async () => {
    const credit = await rpc("credit_wallet", { p_user_id: user.id, p_amount: amount });
    await supabase(`/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "refunded" }),
    }).catch(() => null);
    return Number(credit.data ?? balanceAfterDebit + amount);
  };

  try {
    const vtuRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${VTU_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": orderId,
      },
      body: JSON.stringify(payload),
    });
    const data = await vtuRes.json().catch(() => ({}));
    const d = data?.data || data || {};

    if (!vtuRes.ok || data?.success === false || data?.error) {
      const balance = await refund();
      return res.status(400).json({
        error: data?.error?.message || data?.message || "Bill payment failed, wallet refunded",
        balance,
        amount,
      });
    }

    const tokenPin = d.token || d.pin || d.voucher || d.code || "";
    const reference = d.reference || d.transaction_id || d.id || orderId;

    await supabase(`/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "delivered",
        title: tokenPin ? `${title} | Token/PIN: ${tokenPin}` : title,
      }),
    }).catch(() => null);

    return res.status(200).json({
      success: true,
      message: "Delivered Successfully",
      balance: balanceAfterDebit,
      amount,
      reference,
      token: tokenPin,
      pin: tokenPin,
    });
  } catch (e) {
    const balance = await refund();
    return res.status(500).json({
      error: "Bill payment failed, wallet refunded",
      balance,
      amount,
    });
  }
}
      error: "Network error, wallet refunded",
      refunded: true,
      balance,
    });
  }
}
