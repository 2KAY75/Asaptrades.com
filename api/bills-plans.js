const VTU_KEY =
  process.env.VTU_NG_API_KEY ||
  process.env.VTU_API_KEY ||
  process.env.VTUNG_API_KEY ||
  process.env.VTU_SECRET_KEY ||
  process.env.VTU_NG_SECRET_KEY ||
  process.env.VTUNG_SECRET_KEY ||
  process.env.VTU_KEY;

function findArray(obj) {
  if (Array.isArray(obj)) return obj;
  if (!obj || typeof obj !== "object") return [];
  for (const key of ["plans", "packages", "items", "data", "results", "variations"]) {
    const found = findArray(obj[key]);
    if (found.length) return found;
  }
  for (const value of Object.values(obj)) {
    const found = findArray(value);
    if (found.length) return found;
  }
  return [];
}

function amountValue(p) {
  const raw = p.amount ?? p.price ?? p.cost ?? p.fee ?? 0;
  if (raw && typeof raw === "object") {
    return Number(raw.raw ?? raw.value ?? raw.amount ?? 0);
  }
  return Number(String(raw).replace(/[^0-9.]/g, ""));
}

function cleanName(name) {
  return String(name || "Plan").replace(/\s*-\s*[\d,]+$/, "").trim();
}

function descriptionFor(name, category, provider, serviceType) {
  const n = name.toLowerCase();
  if (category === "cable") {
    if (n.includes("add-on") || n.includes("addon")) return "Add-on service • Instant activation";
    if (n.includes("streaming")) return "Streaming subscription • Watch on supported devices";
    if (n.includes("french")) return "French channels included • Monthly subscription";
    if (n.includes("sport")) return "Live sports channels • Monthly subscription";
    if (n.includes("premium")) return "Premium channels and movies • Monthly subscription";
    if (n.includes("compact")) return "Family entertainment channels • Monthly subscription";
    if (n.includes("family")) return "Family channels • Monthly subscription";
    if (n.includes("access") || n.includes("starter")) return "Starter channels • Monthly subscription";
    return "Monthly cable subscription • Instant activation";
  }
  if (provider === "jamb") {
    if (n.includes("mock only")) return "Mock exam only • Profile ID required";
    if (n.includes("with mock")) return "UTME registration with mock • Profile ID required";
    if (n.includes("without mock")) return "UTME registration without mock • Profile ID required";
    return "UTME registration PIN • Profile ID required";
  }
  if (serviceType === "registration") return "Registration PIN • Instant delivery";
  return "Result checker PIN • Instant delivery";
}

function normalize(list, category, provider, serviceType) {
  return list.map((p) => {
    const name = cleanName(p.name || p.title || p.plan_name || p.description);
    const amount = amountValue(p);
    return {
      name,
      description: p.purpose || p.details ||
        descriptionFor(name, category, provider, p.service_type || serviceType),
      amount,
      variation_code: String(
        p.variation_code || p.variationCode || p.plan_code ||
        p.package_code || p.service_code || p.code || p.slug || p.id || ""
      ),
      service_type: p.service_type || p.serviceType || serviceType || "",
      image: p.image || p.image_url || p.icon || "",
    };
  }).filter((p) =>
    p.amount > 0 &&
    p.variation_code &&
    !(category === "cable" && p.amount > 150000)
  );
}

async function fetchVtu(url) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${VTU_KEY}`,
      "Content-Type": "application/json",
    },
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  try {
    if (req.method !== "GET") {
      return res.status(405).json({ success: false, error: "Method not allowed", plans: [] });
    }
    if (!VTU_KEY) {
      return res.status(500).json({ success: false, error: "VTU key not configured", plans: [] });
    }

    const category = String(req.query.category || req.query.type || "cable").toLowerCase().trim();
    const provider = String(req.query.provider || "dstv").toLowerCase().trim();
    const isExam = category === "exam" || category === "education";

    let requests = [];
    if (isExam && provider === "jamb") {
      requests = ["jamb", "registration", "result_checker", ""].map((serviceType) => ({
        serviceType,
        url: "https://api.vtu.ng/v1/bills/education-plans?provider=jamb" +
          (serviceType ? `&service_type=${serviceType}` : ""),
      }));
    } else if (isExam) {
      requests = ["result_checker", "registration", ""].map((serviceType) => ({
        serviceType,
        url: `https://api.vtu.ng/v1/bills/education-plans?provider=${provider}` +
          (serviceType ? `&service_type=${serviceType}` : ""),
      }));
    } else {
      requests = [{
        serviceType: "",
        url: `https://api.vtu.ng/v1/bills/cable-packages?provider=${provider}`,
      }];
    }

    let plans = [];
    let statuses = [];
    let lastError = "";

    for (const request of requests) {
      const r = await fetchVtu(request.url);
      statuses.push(r.status);
      if (r.ok) {
        plans.push(...normalize(
          findArray(r.data),
          isExam ? "exam" : "cable",
          provider,
          request.serviceType
        ));
      } else {
        lastError = r.data?.error?.message || r.data?.message || `VTU error ${r.status}`;
      }
    }

    const seen = new Set();
    plans = plans.filter((p) => {
      const key = isExam
        ? p.name.toLowerCase() + "|" + p.amount
        : p.variation_code;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => a.amount - b.amount);

    return res.status(200).json({
      success: plans.length > 0,
      category: isExam ? "exam" : category,
      provider,
      plans,
      error: plans.length
        ? ""
        : (lastError || `Provider returned no plans (${statuses.join("/")})`),
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: "Could not load plans", plans: [] });
  }
}
