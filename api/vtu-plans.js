export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const key = process.env.VTU_NG_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "VTU_NG_API_KEY is missing in Vercel" });
  }

  const network = String(req.query.network || "mtn").toLowerCase();
  const allowed = ["mtn", "airtel", "glo", "t2mobile", "smile"];

  if (!allowed.includes(network)) {
    return res.status(400).json({ error: "Invalid network" });
  }

  try {
    const response = await fetch(
      `https://api.vtu.ng/v1/bills/data-plans?network=${encodeURIComponent(network)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || "VTU.ng request failed",
        code: data?.error?.code || null,
      });
    }

    return res.status(200).json({
      network,
      plans: data.data || data.plans || data,
    });
  } catch (error) {
    return res.status(500).json({ error: "Could not connect to VTU.ng" });
  }
}
