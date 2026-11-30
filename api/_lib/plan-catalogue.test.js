const test=require("node:test");
const assert=require("node:assert/strict");
const {PLANS,getPlan}=require("./subscription-plans");
test("Regular plan amounts and issue quantities match agreed prices",()=>{
 assert.deepEqual([PLANS.regular_monthly.billingAmount,PLANS.regular_quarterly.billingAmount,PLANS.regular_annual.billingAmount],[44900,120000,450000]);
 assert.deepEqual([PLANS.regular_monthly.issuesPerPeriod,PLANS.regular_quarterly.issuesPerPeriod,PLANS.regular_annual.issuesPerPeriod],[1,3,12]);
});
test("Pocket plans match agreed prices",()=>{
 assert.deepEqual([PLANS.pocket_monthly.billingAmount,PLANS.pocket_quarterly.billingAmount,PLANS.pocket_annual.billingAmount],[29900,79800,300000]);
 assert.deepEqual([PLANS.pocket_monthly.pricePerIssue,PLANS.pocket_quarterly.pricePerIssue,PLANS.pocket_annual.pricePerIssue],[29900,26600,25000]);
});
test("unknown plan is rejected",()=>assert.equal(getPlan("bogus"),null));

const fs=require("node:fs");
const path=require("node:path");
test("database migration seeds all six checkout plans with matching amounts",()=>{
 const sql=fs.readFileSync(path.join(__dirname,"migrations/006-seed-subscription-plans.sql"),"utf8");
 for(const [code,amount] of Object.entries({
  regular_monthly:44900,regular_quarterly:120000,regular_annual:450000,
  pocket_monthly:29900,pocket_quarterly:79800,pocket_annual:300000
 })){
  assert.match(sql,new RegExp("\\('"+code+"'.*?"+amount+"\\s*, 'INR'","s"));
 }
});

test("all plans use the 100-year Razorpay subscription duration",()=>{
 assert.deepEqual([PLANS.regular_monthly.totalCount,PLANS.regular_quarterly.totalCount,PLANS.regular_annual.totalCount],[1200,400,100]);
 assert.deepEqual([PLANS.pocket_monthly.totalCount,PLANS.pocket_quarterly.totalCount,PLANS.pocket_annual.totalCount],[1200,400,100]);
});
