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
        message: "VTU API key missing",
      });
    }

    const category = String(req.query.category || "").toLowerCase();
    const provider = String(req.query.provider || "").toLowerCase();
    const serviceType = String(req.query.service_type || "");

    let path = "";

    if (category === "cable") {
      if (!["ds" + "tv", "go" + "tv", "startimes"].includes(provider)) {
        return res.status(400).json({
          success: false,
          message: "Select cable provider",
        });
      }
      path = "/bills/cable-packages?provider=" + encodeURIComponent(provider);
    } else if (category === "exam") {
      if (!["waec", "jamb"].includes(provider)) {
        return res.status(400).json({
          success: false,
          message: "Select WAEC or JAMB",
        });
      }

      const type =
        serviceType ||
        (provider === "waec" ? "result_checker" : "utme");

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
        message: "Unknown bill type",
      });
    }

    const vtuRes = await fetch("https://api.vtu.ng/v1" + path, {
      headers: {
        Authorization: "Bearer " + apiKey,
        Accept: "application/json",
      },
    });

    const data = await vtuRes.json().catch(() => null);

    if (!vtuRes.ok) {
      return res.status(vtuRes.status).json({
        success: false,
        code: data?.error?.code || "",
        message:
          data?.error?.message ||
          data?.message ||
          "VTU.ng could not load plans",
        raw: data,
      });
    }

    function findPlans(obj) {
      if (Array.isArray(obj)) return obj;
      if (Array.isArray(obj?.data)) return obj.data;
      if (Array.isArray(obj?.plans)) return obj.plans;
      if (Array.isArray(obj?.packages)) return obj.packages;
      if (Array.isArray(obj?.variations)) return obj.variations;
      if (Array.isArray(obj?.data?.plans)) return obj.data.plans;
      if (Array.isArray(obj?.data?.packages)) return obj.data.packages;
      if (Array.isArray(obj?.data?.variations)) return obj.data.variations;
      if (Array.isArray(obj?.data?.providers)) return obj.data.providers;
      if (Array.isArray(obj?.providers)) return obj.providers;
      return [];
    }

    const plans = findPlans(data).map((p) => ({
      ...p,
      variation_code: String(
        p.variation_code || p.code || p.slug || p.id || ""
      ),
      name: p.name || p.title || p.package_name || "",
      amount: Number(p.amount || p.price || 0),
    }));

    return res.status(200).json({
      success: true,
      category,
      provider,
      plans,
      raw: category === "electricity" ? data : undefined,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      message: "Server error loading plans",
    });
  }
}
