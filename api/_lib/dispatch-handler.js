const {getDb}=require("./db");
const json=(res,s,b)=>res.status(s).json(b);
const {sendSubscriptionEmail}=require("./subscription-emails");
const escapeHtml=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));
async function readJson(req){if(req.body&&typeof req.body==="object"&&!Buffer.isBuffer(req.body))return req.body;if(typeof req.body==="string")return JSON.parse(req.body);if(Buffer.isBuffer(req.body))return JSON.parse(req.body.toString("utf8"));const chunks=[];for await(const chunk of req)chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));const raw=Buffer.concat(chunks).toString("utf8");return raw?JSON.parse(raw):{};}\nasync function sendShippingEmail(db,row,dispatchId){
 const tracking=row.tracking_url?" Track it here: "+row.tracking_url:"";
 return sendSubscriptionEmail({db,eventKey:"dispatch:"+dispatchId+":shipped",eventType:"issue_dispatched",subscriptionId:row.subscription_id,dispatchId,customerId:row.customer_id,to:row.email,subject:"Your Interval is on its way",headline:"A little reading is on its way.",paragraphs:["Hi "+(row.full_name||"there")+",","Your "+(row.format==="pocket"?"Pocket":"Regular")+" issue "+row.issue_code+" has been dispatched.","Courier: "+(row.courier||"Not specified")+" · Tracking number: "+row.tracking_number+(tracking?" · "+tracking:"")]});
}
module.exports=async function(req,res){
 const key=process.env.INTERVAL_ADMIN_KEY;if(!key||req.headers["x-admin-key"]!==key)return json(res,401,{error:"Unauthorized"});
 if(req.method==="GET"){
  if(req.query?.emailHistory==="true"){
   const id=String(req.query?.subscriptionId||"").trim();
   if(!id)return json(res,400,{error:"subscriptionId required"});
   try{const db=getDb();const emails=await db`SELECT event_type,recipient_email,subject,status,error,created_at,sent_at FROM subscription_email_events WHERE subscription_id=${id} ORDER BY created_at DESC LIMIT 50`;return json(res,200,{emails});}
   catch(e){console.error(e.message);return json(res,500,{error:"Email history unavailable"});}
  }
  const issue=String(req.query?.issue||""),format=String(req.query?.format||"");
  if(!issue||!["regular","pocket"].includes(format))return json(res,400,{error:"issue and format are required"});
  try{const db=getDb();const rows=await db`SELECT e.id,e.issue_code,e.format,e.quantity,e.entitlement_status,c.email,c.full_name,d.id dispatch_id,d.status dispatch_status,d.tracking_number,e.subscription_id,e.customer_id,a.recipient_name,a.line1,a.line2,a.city,a.state,a.postal_code,a.country_code,a.phone FROM issue_entitlements e JOIN customers c ON c.id=e.customer_id JOIN subscription_payments p ON p.id=e.payment_id AND p.status='captured' JOIN issues i ON i.issue_code=e.issue_code AND i.entitlement_cutoff_at>=p.billing_period_start AND i.entitlement_cutoff_at<p.billing_period_end LEFT JOIN dispatches d ON d.entitlement_id=e.id LEFT JOIN subscriptions s ON s.id=e.subscription_id LEFT JOIN customer_addresses a ON a.id=s.address_id WHERE e.issue_code=${issue} AND e.format=${format} AND e.entitlement_status IN ('eligible','held','dispatched') ORDER BY c.email`;return json(res,200,{issue,format,rows});}catch(e){console.error(e.message);return json(res,500,{error:"Dispatch list unavailable"});}
 }
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 if(process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=="production")return json(res,403,{error:"Dispatch changes are disabled on preview deployments"});
 let b;try{b=await readJson(req);}catch{return json(res,400,{error:"Invalid dispatch request"});}\n const action=b.action,db=getDb();
 try{
  if(action==="create"){
   const issue=String(b.issue||""),format=String(b.format||""),batchCode=String(b.batchCode||"");
   if(!issue||!["regular","pocket"].includes(format)||!batchCode)return json(res,400,{error:"issue, format and batchCode required"});
   const rows=format==="regular"?await db`INSERT INTO dispatch_batches(issue_id,format,batch_code,status,created_by) SELECT id,${format},${batchCode},'draft','admin' FROM issues WHERE issue_code=${issue} AND regular_available=true RETURNING id,batch_code`:await db`INSERT INTO dispatch_batches(issue_id,format,batch_code,status,created_by) SELECT id,${format},${batchCode},'draft','admin' FROM issues WHERE issue_code=${issue} AND pocket_available=true RETURNING id,batch_code`;
   if(!rows.length)return json(res,404,{error:"Issue/format not found or unavailable"});
   const batch=rows[0];const result=await db`INSERT INTO dispatches(entitlement_id,issue_code,quantity,address_snapshot,batch_id,status) SELECT e.id,e.issue_code,e.quantity,COALESCE(s.address_snapshot,'{}'::jsonb),${batch.id},'queued' FROM issue_entitlements e JOIN subscriptions s ON s.id=e.subscription_id JOIN subscription_payments p ON p.id=e.payment_id AND p.status='captured' JOIN issues i ON i.issue_code=e.issue_code AND i.entitlement_cutoff_at>=p.billing_period_start AND i.entitlement_cutoff_at<p.billing_period_end WHERE e.issue_code=${issue} AND e.format=${format} AND e.entitlement_status='eligible' ON CONFLICT(entitlement_id) DO NOTHING RETURNING id`;
   return json(res,201,{batch:batch.batch_code,createdDispatches:result.length});
  }
  if(action==="delivered"){
   const id=String(b.dispatchId||"").trim();
   if(!id)return json(res,400,{error:"dispatchId required"});
   const rows=await db`SELECT d.id,d.issue_code,d.status,e.subscription_id,e.customer_id,c.email,c.full_name,e.format FROM dispatches d JOIN issue_entitlements e ON e.id=d.entitlement_id JOIN customers c ON c.id=e.customer_id WHERE d.id=${id} LIMIT 1`;
   if(!rows.length)return json(res,404,{error:"Dispatch not found"});
   if(rows[0].status!=="shipped"&&rows[0].status!=="delivered")return json(res,409,{error:"Mark this issue as dispatched before marking it delivered"});
   const row=rows[0];
   if(row.status!=="delivered")await db`UPDATE dispatches SET status='delivered',delivered_at=COALESCE(delivered_at,now()),updated_at=now() WHERE id=${id}`;
   const emailResult=await sendSubscriptionEmail({db,eventKey:"dispatch:"+id+":delivered",eventType:"issue_delivered",subscriptionId:row.subscription_id,dispatchId:id,customerId:row.customer_id,to:row.email,subject:"Your Interval has arrived",headline:"The latest Interval has landed.",paragraphs:["Hi "+(row.full_name||"there")+",","Your "+(row.format==="pocket"?"Pocket":"Regular")+" issue "+row.issue_code+" has been marked as delivered. We hope it finds a good spot on your table."]});
   return json(res,200,{success:true,status:"delivered",emailSent:!emailResult.duplicate,alreadySent:Boolean(emailResult.duplicate)});
  }
  if(action==="email-history"){
   const id=String(req.query?.dispatchId||req.query?.subscriptionId||"").trim();
   if(!id)return json(res,400,{error:"subscriptionId or dispatchId required"});
   const rows=req.query?.dispatchId
    ?await db`SELECT id,event_type,recipient_email,subject,status,resend_email_id,error,created_at,sent_at FROM subscription_email_events WHERE dispatch_id=${id} ORDER BY created_at DESC LIMIT 50`
    :await db`SELECT id,event_type,recipient_email,subject,status,resend_email_id,error,created_at,sent_at FROM subscription_email_events WHERE subscription_id=${id} ORDER BY created_at DESC LIMIT 50`;
   return json(res,200,{emails:rows});
  }
  if(action==="tracking"){
   const id=String(b.dispatchId||""),tracking=String(b.trackingNumber||"").trim(),courier=String(b.courier||"").trim(),url=String(b.trackingUrl||"").trim();
   if(!id||!tracking)return json(res,400,{error:"dispatchId and trackingNumber required"});
   if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM_EMAIL)return json(res,503,{error:"Shipping email is not configured"});
   // Reserve the one-time email before calling Resend. A failed send releases the
   // reservation so an admin can retry; a successful send permanently locks tracking.
   const rows=await db`UPDATE dispatches d SET tracking_number=${tracking},courier=${courier||null},tracking_url=${url||null},status='shipped',shipped_at=COALESCE(shipped_at,now()),shipping_email_sent_at=now(),updated_at=now()
    FROM issue_entitlements e JOIN customers c ON c.id=e.customer_id
    WHERE d.id=${id} AND e.id=d.entitlement_id AND d.status IN ('queued','packed','exception','shipped') AND d.shipping_email_sent_at IS NULL
    RETURNING d.id,d.issue_code,d.tracking_number,d.tracking_url,d.courier,e.format,e.subscription_id,e.customer_id,c.email,c.full_name`;
   if(!rows.length)return json(res,409,{error:"Dispatch not found, or its shipping email was already sent"});
   const row=rows[0];
   if(!row.email){await db`UPDATE dispatches SET shipping_email_sent_at=NULL WHERE id=${id} AND shipping_email_id IS NULL`;return json(res,409,{error:"No customer email is attached to this dispatch"});}
   await db`UPDATE issue_entitlements SET entitlement_status='dispatched',updated_at=now() WHERE id=(SELECT entitlement_id FROM dispatches WHERE id=${id})`;
   try{
    const emailResult=await sendShippingEmail(db,row,id);
    await db`UPDATE dispatches SET shipping_email_id=${emailResult.id||null},updated_at=now() WHERE id=${id}`;
    return json(res,200,{dispatch:{id:row.id,issue_code:row.issue_code,status:"shipped"},shippingEmailSent:true});
   }catch(emailError){
    await db`UPDATE dispatches SET shipping_email_sent_at=NULL,updated_at=now() WHERE id=${id} AND shipping_email_id IS NULL`;
    console.error("subscription shipping email failed",emailError.message);
    return json(res,502,{error:"Dispatch was marked shipped, but the email failed. Retry with the same tracking details."});
   }
  }
  return json(res,400,{error:"Unknown dispatch action"});
 }catch(e){console.error("dispatch admin",e.message);return json(res,500,{error:"Dispatch operation failed"});}
};
