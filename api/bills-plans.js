export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  return res.status(501).json({
    success: false,
    message: "Cable packages not connected yet. Confirm VTU.ng bills API endpoint first."
  });
}
