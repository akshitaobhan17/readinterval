const DEFAULT_SETTINGS = Object.freeze({ selling_price: 449, printing: 200, sleeve: 10, brown_paper: 14, sticker: 3, gateway_fee: 0 });

function money(value, fallback) {
  if (value === "" || value === null || value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1000000) throw new Error("Amounts must be valid non-negative numbers.");
  return Math.round(number * 100) / 100;
}

function normalizeSettings(input, current) {
  const base = current || DEFAULT_SETTINGS;
  const source = input || {};
  return {
    selling_price: money(source.selling_price, base.selling_price),
    printing: money(source.printing, base.printing),
    sleeve: money(source.sleeve, base.sleeve),
    brown_paper: money(source.brown_paper, base.brown_paper),
    sticker: money(source.sticker, base.sticker),
    gateway_fee: money(source.gateway_fee, base.gateway_fee)
  };
}

function normalizeOrderCosts(input, orderId) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Order costs are required.");
  const shipping = input.shipping === "" || input.shipping === null || input.shipping === undefined
    ? ""
    : money(input.shipping, "");
  return {
    order_id: String(orderId),
    selling_price: money(input.selling_price, 0),
    printing: money(input.printing, 0),
    sleeve: money(input.sleeve, 0),
    brown_paper: money(input.brown_paper, 0),
    sticker: money(input.sticker, 0),
    shipping,
    gateway_fee: input.gateway_fee === "" || input.gateway_fee === null || input.gateway_fee === undefined ? "" : money(input.gateway_fee, 0),
    updated_at: new Date().toISOString()
  };
}

function calculateOrder(costs) {
  const shippingEntered = costs.shipping !== "" && costs.shipping !== null && costs.shipping !== undefined;
  const feeEntered = costs.gateway_fee !== "" && costs.gateway_fee !== null && costs.gateway_fee !== undefined;
  const expenses = costs.printing + costs.sleeve + costs.brown_paper + costs.sticker + (shippingEntered ? costs.shipping : 0) + (feeEntered ? costs.gateway_fee : 0);
  return {
    revenue: costs.selling_price,
    expenses: Math.round(expenses * 100) / 100,
    profit: Math.round((costs.selling_price - expenses) * 100) / 100,
    complete: shippingEntered && feeEntered
  };
}

module.exports = { DEFAULT_SETTINGS, money, normalizeSettings, normalizeOrderCosts, calculateOrder };
