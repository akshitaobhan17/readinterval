const test=require("node:test");const assert=require("node:assert/strict");const {PLANS}=require("./subscription-plans");
test("all six subscription plans renew for Razorpay's maximum 100-year duration",()=>{
 assert.deepEqual([PLANS.regular_monthly.totalCount,PLANS.regular_quarterly.totalCount,PLANS.regular_annual.totalCount],[1200,400,100]);
 assert.deepEqual([PLANS.pocket_monthly.totalCount,PLANS.pocket_quarterly.totalCount,PLANS.pocket_annual.totalCount],[1200,400,100]);
});
