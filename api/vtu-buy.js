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
  return [];
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!SUPABASE_URL || !SERVICE_KEY || !VTU_KEY) {
    return res.status(500).json({ error: "Server keys missing in Vercel" });
  }

  const token = String(req.headers.authorization || "").replace("Bearer ", "");
  if (!token) return res.status(401).json({ error: "Please login first" });

  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
  });
  const user = await userRes.json().catch(() => null);
  if (!userRes.ok || !user?.id) {
    return res.status(401).json({ error: "Session expired, login again" });
  }

  const type = String(req.body?.type || "").toLowerCase();
  const network = String(req.body?.network || "").toLowerCase().replace("9mobile", "t2mobile");
  const phone = String(req.body?.phone || "").replace(/\s+/g, "");
  const variationCode = String(req.body?.variation_code || "");
  let amount = Number(req.body?.amount || 0);
  let planName = "";

  if (!["airtime", "data"].includes(type)) {
    return res.status(400).json({ error: "Invalid type" });
  }
  if (!["mtn", "airtel", "glo", "t2mobile"].includes(network)) {
    return res.status(400).json({ error: "Invalid network" });
  }
  if (!/^(\+234|0)[789][01]\d{8}$/.test(phone)) {
    return res.status(400).json({ error: "Enter a correct Nigerian phone number" });
  }

  if (type === "airtime") {
    if (!amount || amount < 50 || amount > 50000) {
      return res.status(400).json({ error: "Airtime amount must be ₦50 to ₦50,000" });
    }
  } else {
    if (!variationCode) return res.status(400).json({ error: "Select a data plan" });

    const planRes = await fetch(
      `https://api.vtu.ng/v1/bills/data-plans?network=${encodeURIComponent(network)}`,
      { headers: { Authorization: `Bearer ${VTU_KEY}` } }
    );
    const planData = await planRes.json().catch(() => ({}));
    const plan = findPlans(planData).find(
      (p) => String(p.variation_code || p.code || p.id) === variationCode
    );
    if (!plan) return res.status(400).json({ error: "Data plan not available, refresh plans" });

    amount = Number(plan.amount?.raw ?? plan.amount ?? plan.price ?? 0);
    planName = String(plan.name || variationCode);
    if (!amount) return res.status(400).json({ error: "Could not confirm plan price" });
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
  const title =
    type === "airtime"
      ? `${network.toUpperCase()} Airtime ₦${amount} to ${phone}`
      : `${network.toUpperCase()} Data ${planName} to ${phone}`;

  await supabase("/rest/v1/orders", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: orderId,
      user_id: user.id,
      title,
      amount,
      status: "processing",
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
    const endpoint =
      type === "airtime"
        ? "https://api.vtu.ng/v1/bills/airtime"
        : "https://api.vtu.ng/v1/bills/data";

    const payload =
      type === "airtime"
        ? { network, phone, amount }
        : { network, phone, variation_code: variationCode };

    const vtuRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${VTU_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(payload),
    });
    const vtu = await vtuRes.json().catch(() => ({}));

    if (!vtuRes.ok) {
      const balance = await refund();
      return res.status(400).json({
        error: vtu?.error?.message || "Delivery failed, wallet refunded",
        refunded: true,
        balance,
      });
    }

    const reference = vtu?.transaction?.reference || orderId;
    let status = vtu?.transaction?.status?.value || "processing";

    for (let i = 0; i < 3 && status === "processing"; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const check = await fetch(
        `https://api.vtu.ng/v1/transactions/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${VTU_KEY}` } }
      );
      const checked = await check.json().catch(() => ({}));
      status = checked?.transaction?.status?.value || status;
    }

    if (status === "failed" || status === "refunded" || status === "cancelled") {
      const balance = await refund();
      return res.status(400).json({
        error: "Delivery failed, wallet refunded",
        refunded: true,
        balance,
        reference,
      });
    }

    await supabase(`/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status }),
    }).catch(() => null);

    return res.status(200).json({
      success: true,
      message:
        status === "completed"
          ? "Delivered successfully"
          : "Purchase processing, delivery in progress",
      reference,
      order_id: orderId,
      amount,
      balance: balanceAfterDebit,
      status,
      title,
    });
  } catch (error) {
    const balance = await refund();
    return res.status(500).json({
      error: "Network error, wallet refunded",
      refunded: true,
      balance,
    });
  }
}
