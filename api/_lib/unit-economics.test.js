const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_SETTINGS, normalizeSettings, normalizeOrderCosts, calculateOrder } = require("./unit-economics");

test("default assumptions match The Interval current costs", () => {
  assert.deepEqual(DEFAULT_SETTINGS, { selling_price: 449, printing: 200, sleeve: 10, brown_paper: 14, sticker: 3, gateway_fee: 10.60 });
});

test("settings retain existing values when a field is omitted", () => {
  assert.deepEqual(normalizeSettings({ printing: 195 }, DEFAULT_SETTINGS), { ...DEFAULT_SETTINGS, printing: 195 });
});

test("order costs preserve a blank shipping amount until actual postage is entered", () => {
  const costs = normalizeOrderCosts({ selling_price: 449, printing: 200, sleeve: 10, brown_paper: 14, sticker: 3, shipping: "", gateway_fee: 10.60 }, "order_1");
  assert.equal(costs.shipping, "");
  assert.equal(calculateOrder(costs).complete, false);
});

test("profit includes every supplied cost", () => {
  const costs = normalizeOrderCosts({ selling_price: 449, printing: 200, sleeve: 10, brown_paper: 14, sticker: 3, shipping: 28, gateway_fee: 10.60 }, "order_2");
  assert.equal(calculateOrder(costs).expenses, 265.60);
  assert.equal(calculateOrder(costs).profit, 183.40);
  assert.equal(calculateOrder(costs).complete, true);
});

test("invalid negative costs are rejected", () => {
  assert.throws(() => normalizeOrderCosts({ selling_price: 449, printing: -1 }, "order_3"), /non-negative/);
});
