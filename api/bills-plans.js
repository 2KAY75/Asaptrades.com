export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  try {
    const apiKey =
      process.env.VTU_NG_API_KEY ||
      process.env.VTU_SECRET_KEY ||
      process.env.VTU_API_KEY ||
      "";

    if (!apiKey) {
      return res.status(500).json({
        success: false,
        message: "VTU API key missing in Vercel"
      });
    }

    const category = String(req.query.category || "").trim().toLowerCase();
    const provider = String(req.query.provider || "").trim().toLowerCase();
    const serviceType = String(req.query.service_type || "").trim().toLowerCase();

    let path = "";

    if (category === "cable") {
      if (!["dstv", "gotv", "startimes"].includes(provider)) {
        return res.status(400).json({
          success: false,
          message: "Select DStv, GOtv, or StarTimes"
        });
      }

      path = "/bills/cable-packages?provider=" + encodeURIComponent(provider);
    } else if (category === "exam" || category === "education") {
      if (!["waec", "jamb"].includes(provider)) {
        return res.status(400).json({
          success: false,
          message: "Select WAEC or JAMB"
        });
      }

      const type =
        serviceType ||
        (provider === "waec" ? "result_checker" : "jamb");

      path =
        "/bills/education-plans?provider=" +
        encodeURIComponent(provider) +
        "&service_type=" +
        encodeURIComponent(type);
    } else if (category === "electricity") {
      path = "/bills/catalog?type=electricity";
    } else {
      return res.status(400).json({
        success: false,
        message: "Unknown bill category"
      });
    }

    const vtuRes = await fetch("https://api.vtu.ng/v1" + path, {
      headers: {
        Authorization: "Bearer " + apiKey,
        Accept: "application/json"
      }
    });

    const data = await vtuRes.json().catch(() => ({}));

    if (!vtuRes.ok) {
      return res.status(vtuRes.status).json({
        success: false,
        code: data?.error?.code || "",
        message:
          data?.error?.message ||
          data?.message ||
          "VTU.ng could not load packages"
      });
    }

    const rawPlans =
      data?.data?.plans ||
      data?.data?.packages ||
      data?.plans ||
      data?.packages ||
      data?.data ||
      [];

    const plans = Array.isArray(rawPlans)
      ? rawPlans
          .map((plan) => ({
            id: plan.variation_code || plan.code || plan.id || "",
            variation_code:
              plan.variation_code || plan.code || plan.id || "",
            name: plan.name || plan.plan_name || plan.title || "Package",
            amount: Number(plan.amount || plan.price || plan.cost || 0)
          }))
          .filter((plan) => plan.id)
      : [];

    return res.status(200).json({
      success: true,
      category,
      provider,
      plans
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Could not load packages"
    });
  }
}
