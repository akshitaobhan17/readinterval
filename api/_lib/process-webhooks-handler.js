const {getDb}=require("./db");
const json=(res,s,b)=>res.status(s).json(b);
const statusMap={"subscription.authenticated":"authenticated","subscription.activated":"active","subscription.charged":"active","subscription.pending":"pending","subscription.halted":"halted","subscription.cancelled":"cancelled","subscription.paused":"paused","subscription.resumed":"active","subscription.completed":"completed","subscription.expired":"expired"};
const unixDate=v=>Number.isFinite(Number(v))&&Number(v)>0?new Date(Number(v)*1000).toISOString():null;
const {sendSubscriptionEmail}=require("./subscription-emails");
module.exports=async function handler(req,res){
 if(req.method!=="POST"){res.setHeader("Allow","POST");return json(res,405,{error:"Method not allowed"});}
 if(!process.env.DATABASE_URL||(!process.env.SUBSCRIPTION_WORKER_SECRET&&!process.env.CRON_SECRET))return json(res,503,{error:"Worker not configured"});
 const authorization=req.headers.authorization;
 const workerAuthorized=Boolean(process.env.SUBSCRIPTION_WORKER_SECRET&&authorization==="Bearer "+process.env.SUBSCRIPTION_WORKER_SECRET);
 const cronAuthorized=Boolean(process.env.CRON_SECRET&&authorization==="Bearer "+process.env.CRON_SECRET);
 if(!workerAuthorized&&!cronAuthorized)return json(res,401,{error:"Unauthorized"});
 const db=getDb();
 try{
  const rows=await db`WITH due AS (SELECT id FROM webhook_events WHERE ((processing_status IN ('received','failed') AND (next_attempt_at IS NULL OR next_attempt_at<=now())) OR (processing_status='processing' AND locked_at < now()-interval '10 minutes')) ORDER BY received_at FOR UPDATE SKIP LOCKED LIMIT 25)
  UPDATE webhook_events e SET processing_status='processing',locked_at=now(),last_attempt_at=now(),attempts=attempts+1 FROM due WHERE e.id=due.id RETURNING e.*`;
  let processed=0,failed=0,ignored=0;
  for(const e of rows){
   try{
    const p=e.payload||{},type=e.event_type,sub=p.payload?.subscription?.entity,payment=p.payload?.payment?.entity,invoice=p.payload?.invoice?.entity,sid=sub?.id||payment?.subscription_id||invoice?.subscription_id;
    if(!sid){await db`UPDATE webhook_events SET processing_status='ignored',processed_at=now(),error='No subscription ID' WHERE id=${e.id}`;ignored++;continue;}
    const local=await db`SELECT id FROM subscriptions WHERE razorpay_subscription_id=${sid} LIMIT 1`;
    if(!local.length){await db`UPDATE webhook_events SET processing_status='failed',error='Subscription mapping not found',next_attempt_at=now()+interval '5 minutes',locked_at=NULL WHERE id=${e.id}`;failed++;continue;}
    const mapped=statusMap[type];
    if(Number(p.created_at)>0)await db`UPDATE subscriptions SET status=CASE WHEN ${Boolean(mapped)} AND status NOT IN ('cancelled','completed','expired') THEN ${mapped||'active'} ELSE status END,provider_status=COALESCE(${sub?.status||mapped||null},provider_status),provider_event_at=to_timestamp(${p.created_at}),start_at=COALESCE(start_at,CASE WHEN ${sub?.start_at||0}>0 THEN to_timestamp(${sub.start_at}) END),current_period_start=CASE WHEN ${sub?.current_start||0}>0 THEN to_timestamp(${sub.current_start}) ELSE current_period_start END,current_period_end=CASE WHEN ${sub?.current_end||0}>0 THEN to_timestamp(${sub.current_end}) ELSE current_period_end END,next_charge_at=CASE WHEN ${sub?.charge_at||0}>0 THEN to_timestamp(${sub.charge_at}) ELSE next_charge_at END,updated_at=now() WHERE id=${local[0].id} AND (provider_event_at IS NULL OR provider_event_at<=to_timestamp(${p.created_at}))`;
    if(payment){
     const captured=type==="subscription.charged"||payment.status==="captured";
     const periodStart=unixDate(invoice?.billing_start||invoice?.start_at||sub?.current_start||payment?.created_at),periodEnd=unixDate(invoice?.billing_end||invoice?.end_at||sub?.current_end);
     const paymentId=payment.id||null,invoiceId=invoice?.id||null;
     const existing=paymentId?await db`SELECT id FROM subscription_payments WHERE razorpay_payment_id=${paymentId}`:invoiceId?await db`SELECT id FROM subscription_payments WHERE razorpay_invoice_id=${invoiceId}`:[];
     if(existing.length){
      await db`UPDATE subscription_payments SET status=CASE WHEN ${captured} THEN 'captured' WHEN ${payment.status==="failed"} THEN 'failed' ELSE status END,paid_at=CASE WHEN ${captured} THEN COALESCE(paid_at,now()) ELSE paid_at END,provider_status=${payment.status||type},billing_period_start=COALESCE(billing_period_start,${periodStart}),billing_period_end=COALESCE(billing_period_end,${periodEnd}),raw_data=${payment}::jsonb WHERE id=${existing[0].id}`;
     }else{
      await db`INSERT INTO subscription_payments(subscription_id,razorpay_payment_id,razorpay_invoice_id,amount_paise,currency,status,paid_at,provider_status,raw_data,billing_period_start,billing_period_end)
      VALUES(${local[0].id},${paymentId},${invoiceId},${payment.amount||invoice?.amount||0},${payment.currency||invoice?.currency||"INR"},${captured?"captured":payment.status==="failed"?"failed":"authorized"},CASE WHEN ${captured} THEN now() ELSE NULL END,${payment.status||type},${payment}::jsonb,${periodStart},${periodEnd}) ON CONFLICT DO NOTHING`;
     }
     if(type==="subscription.charged"&&captured){
      const customer=await db`SELECT s.id AS subscription_id,s.plan_code,c.id AS customer_id,c.email,c.full_name FROM subscriptions s JOIN customers c ON c.id=s.customer_id WHERE s.id=${local[0].id} LIMIT 1`;
      if(customer.length){
       const prior=await db`SELECT count(*)::int AS n FROM subscription_payments WHERE subscription_id=${local[0].id} AND status='captured'`;
       const first=Number(prior[0]?.n||0)<=1;
       const plan=String(customer[0].plan_code||"").replace(/_/g," ");
       const period=periodEnd?new Date(periodEnd).toLocaleDateString("en-IN",{day:"numeric",month:"long",year:"numeric"}):"your next billing date";
       await sendSubscriptionEmail({db,eventKey:"razorpay:"+e.event_id,eventType:first?"subscription_welcome":"subscription_renewal",subscriptionId:customer[0].subscription_id,customerId:customer[0].customer_id,to:customer[0].email,subject:first?"Welcome to The Interval":"Your next Interval is sorted",headline:first?"You're on the list.":"Another Interval is on its way.",paragraphs:["Hi "+(customer[0].full_name||"there")+",",first?"Your subscription is now paid and in motion. We're delighted to have you between the pages.":"Your subscription payment has come through. Your next issue is covered.","We'll let you know when your issue is dispatched."],details:[{label:"Plan",value:plan},{label:"Paid",value:((Number(payment.amount||0))/100).toLocaleString("en-IN",{style:"currency",currency:"INR"})},{label:"Covered through",value:period}]});
      }
     }
     if((type==="subscription.pending"||type==="subscription.halted")&&payment?.status==="failed"){
      const customer=await db`SELECT s.id AS subscription_id,c.id AS customer_id,c.email,c.full_name FROM subscriptions s JOIN customers c ON c.id=s.customer_id WHERE s.id=${local[0].id} LIMIT 1`;
      if(customer.length)await sendSubscriptionEmail({db,eventKey:"razorpay:"+e.event_id,eventType:"subscription_payment_failed",subscriptionId:customer[0].subscription_id,customerId:customer[0].customer_id,to:customer[0].email,subject:"A little payment hiccup",headline:"Looks like a payment hiccup.",paragraphs:["Hi "+(customer[0].full_name||"there")+",","Razorpay couldn't complete your latest subscription payment. Your next issue may be affected until the payment is successful.","Please check your payment method or retry through your Razorpay subscription link. If you need a hand, write to readinterval.in@gmail.com."]});
     }
    }
    await db`UPDATE webhook_events SET processing_status='processed',processed_at=now(),error=NULL,next_attempt_at=NULL,locked_at=NULL WHERE id=${e.id}`;processed++;
   }catch(err){await db`UPDATE webhook_events SET processing_status='failed',error=${String(err.message).slice(0,500)},next_attempt_at=now()+interval '5 minutes',locked_at=NULL WHERE id=${e.id}`;failed++;}
  }
  return json(res,200,{claimed:rows.length,processed,failed,ignored});
 }catch(e){console.error("webhook worker failed",e.message);return json(res,500,{error:"Webhook processing failed"});}
};
