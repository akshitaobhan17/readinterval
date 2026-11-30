const Razorpay=require("razorpay");
const {getDb}=require("./db");
const json=(res,s,b)=>res.status(s).json(b);\nconst {sendSubscriptionEmail}=require("./subscription-emails");
async function readJson(req){if(req.body&&typeof req.body==="object"&&!Buffer.isBuffer(req.body))return req.body;if(typeof req.body==="string")return JSON.parse(req.body);if(Buffer.isBuffer(req.body))return JSON.parse(req.body.toString("utf8"));const chunks=[];for await(const chunk of req)chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));const raw=Buffer.concat(chunks).toString("utf8");return raw?JSON.parse(raw):{};}
module.exports=async function(req,res){
 const key=process.env.INTERVAL_ADMIN_KEY;
 if(!key||req.headers["x-admin-key"]!==key)return json(res,401,{error:"Unauthorized"});
 if(process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=="production")return json(res,403,{error:"Subscription changes are disabled on preview deployments"});
 if(req.method!=="POST"){res.setHeader("Allow","POST");return json(res,405,{error:"Method not allowed"});}
 if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET||!process.env.DATABASE_URL)return json(res,503,{error:"Subscription cancellation is not configured"});
 let body;try{body=await readJson(req);}catch{return json(res,400,{error:"Invalid cancellation request"});}
 const localId=String(body.subscriptionId||"").trim();
 if(!/^[0-9a-f-]{36}$/i.test(localId))return json(res,400,{error:"A valid subscription ID is required"});
 const db=getDb();
 try{
  const rows=await db`SELECT s.id,s.razorpay_subscription_id,s.status,s.current_period_end,s.next_charge_at,s.cancel_at_period_end,s.cancellation_effective_at,EXISTS(SELECT 1 FROM subscription_payments p WHERE p.subscription_id=s.id AND p.status='captured') AS has_paid FROM subscriptions s WHERE s.id=${localId} LIMIT 1`;
  if(!rows.length)return json(res,404,{error:"Subscription not found"});
  const sub=rows[0];
  if(sub.cancel_at_period_end)return json(res,409,{error:"Cancellation is already scheduled",effectiveAt:sub.cancellation_effective_at});
  if(["cancelled","completed","expired"].includes(sub.status))return json(res,409,{error:"This subscription has already ended"});
  const cancelAtCycleEnd=Boolean(sub.has_paid)&&["active","authenticated","pending","halted","paused"].includes(sub.status);
  if(!cancelAtCycleEnd&&!["created","authenticated","active","pending","halted","paused"].includes(sub.status))return json(res,409,{error:"This subscription status cannot be cancelled automatically. Please review it in Razorpay."});
  const rz=new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET});
  const provider=await rz.subscriptions.cancel(sub.razorpay_subscription_id,{cancel_at_cycle_end:cancelAtCycleEnd});
  const effectiveAt=cancelAtCycleEnd
   ? (Number(provider.current_end)>0?new Date(Number(provider.current_end)*1000).toISOString():sub.current_period_end||sub.next_charge_at||null)
   : new Date().toISOString();
  const updated=await db`UPDATE subscriptions SET status=CASE WHEN ${!cancelAtCycleEnd} THEN 'cancelled' ELSE status END,cancel_at_period_end=${cancelAtCycleEnd},cancellation_effective_at=${effectiveAt},cancelled_at=CASE WHEN ${!cancelAtCycleEnd} THEN now() ELSE cancelled_at END,updated_at=now() WHERE id=${localId} RETURNING id,status,cancel_at_period_end,cancellation_effective_at`;
  await db`INSERT INTO subscription_audit_log(actor_type,actor_id,entity_type,entity_id,action,details) VALUES('admin','subscription-desk','subscription',${localId},'cancellation_requested',${JSON.stringify({providerSubscriptionId:sub.razorpay_subscription_id,cancelAtCycleEnd,effectiveAt,status:provider.status||null})}::jsonb)`;
  try{\n   const customer=await db`SELECT c.id AS customer_id,c.email,c.full_name,s.plan_code FROM subscriptions s JOIN customers c ON c.id=s.customer_id WHERE s.id=${localId} LIMIT 1`;
  if(customer.length)await sendSubscriptionEmail({db,eventKey:"subscription:"+localId+":cancellation-requested",eventType:"subscription_cancellation",subscriptionId:localId,customerId:customer[0].customer_id,to:customer[0].email,subject:"Your Interval subscription update",headline:cancelAtCycleEnd?"Your subscription is set to wind down.":"Your subscription has been cancelled.",paragraphs:["Hi "+(customer[0].full_name||"there")+",",cancelAtCycleEnd?"We've scheduled your subscription to end at the close of your current paid period. Any issues already covered by that payment will still be fulfilled.":"Your unpaid subscription attempt has been cancelled. No paid issues are outstanding.","If this wasn't what you intended, write to orders@readinterval.in."],details:[{label:"Plan",value:String(customer[0].plan_code||"").replace(/_/g," ")},{label:"Ends",value:effectiveAt?new Date(effectiveAt).toLocaleDateString("en-IN"):"Immediately"}]});
\n  }catch(emailError){console.error("subscription cancellation email failed",emailError.message);}\n  return json(res,200,{success:true,cancelAtCycleEnd,effectiveAt,providerStatus:provider.status||null,subscription:updated[0]});
 }catch(e){console.error("subscription cancellation failed",e.message);return json(res,502,{error:"Razorpay could not confirm the cancellation. No local cancellation was recorded."});}
};
