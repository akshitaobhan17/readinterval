const escapeHtml=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));
async function sendSubscriptionEmail({db,eventKey,eventType,subscriptionId=null,dispatchId=null,customerId=null,to,subject,headline,paragraphs=[],details=[],cta=null}){
 if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM_EMAIL)throw new Error("Resend is not configured");
 const inserted=await db`INSERT INTO subscription_email_events(event_key,subscription_id,dispatch_id,customer_id,event_type,recipient_email,subject,status)
 VALUES(${eventKey},${subscriptionId},${dispatchId},${customerId},${eventType},${to},${subject},'pending')
 ON CONFLICT(event_key) DO NOTHING RETURNING id`;
 let logId=inserted[0]?.id;
 if(!logId){
  const retry=await db`UPDATE subscription_email_events SET status='pending',error=NULL,updated_at=now()
   WHERE event_key=${eventKey} AND status='failed' RETURNING id`;
  if(!retry.length)return {sent:false,duplicate:true};
  logId=retry[0].id;
 }
 const detailHtml=details.length?'<table role="presentation" style="width:100%;border-collapse:collapse;margin:24px 0">'+details.map(x=>'<tr><td style="padding:9px 0;color:#777;border-bottom:1px solid #e9e4da">'+escapeHtml(x.label)+'</td><td style="padding:9px 0;text-align:right;border-bottom:1px solid #e9e4da;font-weight:600">'+escapeHtml(x.value)+'</td></tr>').join("")+'</table>':"";
 const html='<div style="background:#f6f2ea;padding:32px 12px;font-family:Arial,sans-serif;color:#1d2533"><div style="max-width:600px;margin:auto;background:#fff;padding:34px 30px;border:1px solid #e8e1d6"><p style="font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#8b7758">THE INTERVAL</p><h1 style="font-family:Georgia,serif;font-size:32px;line-height:1.15;font-weight:normal">'+escapeHtml(headline)+'</h1>'+paragraphs.map(p=>'<p style="font-size:15px;line-height:1.7">'+escapeHtml(p)+'</p>').join("")+detailHtml+(cta?'<p style="margin:26px 0"><a href="'+escapeHtml(cta.url)+'" style="background:#1d2533;color:white;padding:12px 18px;text-decoration:none">'+escapeHtml(cta.label)+'</a></p>':"")+'<p style="font-size:14px;line-height:1.6;margin-top:30px">Until the next page,<br><strong>The Interval</strong></p><hr style="border:0;border-top:1px solid #e9e4da;margin:28px 0"><p style="font-size:11px;color:#888">A little something to read between everything else.</p></div></div>';
 try{
  const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+process.env.RESEND_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({from:process.env.RESEND_FROM_EMAIL,to:[to],reply_to:process.env.CUSTOMER_SUPPORT_EMAIL||undefined,subject,html,text:[headline,...paragraphs,...details.map(x=>x.label+": "+x.value),"— The Interval"].join("\n\n")})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload.message||"Resend rejected email ("+response.status+")");
  await db`UPDATE subscription_email_events SET status='sent',resend_email_id=${payload.id||null},sent_at=now(),updated_at=now() WHERE id=${logId}`;
  return {sent:true,id:payload.id||null};
 }catch(error){
  await db`UPDATE subscription_email_events SET status='failed',error=${String(error.message).slice(0,500)},updated_at=now() WHERE id=${logId}`;
  throw error;
 }
}
module.exports={sendSubscriptionEmail};
