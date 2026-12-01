const { get, put } = require("@vercel/blob");
const { DEFAULT_SETTINGS, normalizeSettings, normalizeOrderCosts } = require("./_lib/unit-economics");

const PATH = "interval/unit-economics.json";
function authorised(req) {
  return !!process.env.INTERVAL_ADMIN_KEY && req.headers["x-admin-key"] === process.env.INTERVAL_ADMIN_KEY;
}
async function readState() {
  try {
    const result = await get(PATH, { access: "private", useCache: false });
    if (!result) return { settings: { ...DEFAULT_SETTINGS }, orders: {} };
    const parsed = JSON.parse(await new Response(result.stream).text() || "{}");
    return {
      settings: normalizeSettings(parsed.settings || {}, DEFAULT_SETTINGS),
      orders: parsed.orders && typeof parsed.orders === "object" && !Array.isArray(parsed.orders) ? parsed.orders : {}
    };
  } catch (error) {
    if (error && (error.statusCode === 404 || error.code === "BLOB_NOT_FOUND")) return { settings: { ...DEFAULT_SETTINGS }, orders: {} };
    throw error;
  }
}
async function writeState(state) {
  await put(PATH, JSON.stringify(state, null, 2), {
    access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json"
  });
}
module.exports = async function handler(req, res) {
  if (!authorised(req)) return res.status(401).json({ error: "Unauthorised" });
  try {
    if (req.method === "GET") {
      const state = await readState();
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(state);
    }
    if (req.method !== "PUT") return res.status(405).json({ error: "Method not allowed" });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const state = await readState();
    if (body.action === "settings") {
      state.settings = normalizeSettings(body.settings, state.settings);
      await writeState(state);
      return res.status(200).json({ settings: state.settings });
    }
    if (body.action === "order") {
      const orderId = String(body.order_id || "").trim();
      if (!orderId || orderId.length > 120) return res.status(400).json({ error: "A valid order ID is required." });
      const costs = normalizeOrderCosts(body.costs, orderId);
      state.orders[orderId] = costs;
      await writeState(state);
      return res.status(200).json({ costs });
    }
    return res.status(400).json({ error: "Unknown cost-tracking action." });
  } catch (error) {
    if (error instanceof SyntaxError || /valid non-negative|Order costs/.test(String(error.message))) return res.status(400).json({ error: error.message });
    console.error("Unit economics storage error:", error);
    return res.status(500).json({ error: "Could not save business costs." });
  }
};
