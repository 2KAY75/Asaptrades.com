const SUPABASE_URL = "https://icpimtzdnljzkdqsbtoh.supabase.co";
const SUPABASE_KEY = "sb_publishable_fneaGdd41a08wqgllM8-Dw_5d0WZ5u9";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  try {
    const body = req.body || {};
    const accessToken =
      body.access_token ||
      String(req.headers.authorization || "").replace("Bearer ", "").trim();

    const amount = Number(body.amount || 0);
    const category = String(body.category || body.type || "").trim();
    const provider = String(body.provider || "").trim();
    const customer = String(body.customer || body.customer_id || "").trim();

    if (!accessToken) {
      return res.status(401).json({ success: false, message: "Login first" });
    }
    if (!category || !provider || !customer) {
      return res.status(400).json({ success: false, message: "Missing bill details" });
    }
    if (!amount || amount < 100) {
      return res.status(400).json({ success: false, message: "Enter correct amount" });
    }

    const userRes = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + accessToken
      }
    });
    const user = await userRes.json().catch(() => ({}));
    if (!userRes.ok || !user.id) {
      return res.status(401).json({ success: false, message: "Session expired. Login again." });
    }

    const profileUrl =
      SUPABASE_URL +
      "/rest/v1/profiles?id=eq." +
      encodeURIComponent(user.id) +
      "&select=balance,email,phone";

    const profileRes = await fetch(profileUrl, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + accessToken
      }
    });
    const rows = await profileRes.json().catch(() => []);
    if (!profileRes.ok || !rows[0]) {
      return res.status(400).json({ success: false, message: "Wallet profile not found" });
    }

    const balance = Number(rows[0].balance || 0);
    if (amount > balance) {
      return res.status(400).json({
        success: false,
        message: "Insufficient wallet balance. Your balance is ₦" + balance.toLocaleString()
      });
    }

    if (!process.env.VTU_NG_API_KEY) {
      return res.status(500).json({
        success: false,
        message: "VTU_NG_API_KEY missing in Vercel. Wallet not debited."
      });
    }

    return res.status(501).json({
      success: false,
      message: "Bills provider endpoint not connected yet. Wallet not debited."
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Bills payment failed. Wallet not debited."
    });
  }
}
