const Razorpay=require("razorpay"),{get,put}=require("@vercel/blob");
const {DEFAULT_SETTINGS,normalizeSettings,normalizeOrderCosts}=require("./_lib/unit-economics");
const PATH="interval/manual-orders.json",COST_PATH="interval/unit-economics.json";
function auth(req){return !!process.env.INTERVAL_ADMIN_KEY&&req.headers["x-admin-key"]===process.env.INTERVAL_ADMIN_KEY}
async function manual(){try{const r=await get(PATH,{access:"private",useCache:false});if(!r)return[];const a=JSON.parse(await new Response(r.stream).text()||"[]");return Array.isArray(a)?a.map(o=>({...o,type:"manual"})):[]}catch(e){if(e&&(e.statusCode===404||e.code==="BLOB_NOT_FOUND"))return[];throw e}}
async function readCostState(){try{const r=await get(COST_PATH,{access:"private",useCache:false});if(!r)return{settings:{...DEFAULT_SETTINGS},orders:{}};const a=JSON.parse(await new Response(r.stream).text()||"{}");return{settings:normalizeSettings(a.settings||{},DEFAULT_SETTINGS),orders:a.orders&&typeof a.orders==="object"&&!Array.isArray(a.orders)?a.orders:{}}}catch(e){if(e&&(e.statusCode===404||e.code==="BLOB_NOT_FOUND"))return{settings:{...DEFAULT_SETTINGS},orders:{}};throw e}}
async function writeCostState(s){await put(COST_PATH,JSON.stringify(s,null,2),{access:"private",addRandomSuffix:false,allowOverwrite:true,contentType:"application/json"})}
module.exports=async function handler(req,res){if(!auth(req))return res.status(401).json({error:"Unauthorised"});try{
 if(req.method==="GET" && (req.query?.view==="analytics" || new URL(req.url,"https://readinterval.in").searchParams.get("view")==="analytics")){
 const token=process.env.VERCEL_ANALYTICS_TOKEN;
 if(!token)return res.status(200).json({setupRequired:true});
 const days=Math.max(1,Math.min(90,Number(req.query?.days||new URL(req.url,"https://readinterval.in").searchParams.get("days")||30)));
 const until=new Date(),since=new Date(Date.now()-days*86400000);
 const base=new URL("https://api.vercel.com/v1/query/web-analytics/");
 const common={projectId:process.env.VERCEL_PROJECT_ID||"prj_keg2a35pWM4zSIY6twUWl1uqhgXW",teamId:process.env.VERCEL_TEAM_ID||"team_W6XraHtNPHo4zQZZXDuspJkU",since:since.toISOString(),until:until.toISOString()};
 async function query(path,extra={}){const u=new URL(path,base);for(const [k,v] of Object.entries({...common,...extra}))u.searchParams.set(k,String(v));const response=await fetch(u,{headers:{Authorization:"Bearer "+token}});if(!response.ok){const body=await response.text();throw new Error("Vercel Analytics API returned "+response.status+": "+body.slice(0,250));}return response.json();}
 const [counts,daily,pages,referrers]=await Promise.all([
 query("visits/count"),
 query("visits/aggregate",{by:"day",limit:90}),
 query("visits/aggregate",{by:"requestPath",limit:10}),
 query("visits/aggregate",{by:"referrerHostname",limit:10})
 ]);
 const rows=x=>Array.isArray(x?.data)?x.data:Array.isArray(x?.data?.data)?x.data.data:[];
 const label=(o,k)=>o[k]||o.dimension||o.name||"(direct / unknown)";
 const normalize=(items,k)=>rows(items).map(o=>({label:label(o,k),pageviews:o.pageviews??o.count??0,visitors:o.visitors??0}));
 res.setHeader("Cache-Control","private, max-age=300");
 return res.status(200).json({totals:counts.data||counts,pages:normalize(pages,"requestPath"),referrers:normalize(referrers,"referrerHostname"),daily:rows(daily)});
 }
 if(req.method==="GET"){const m=await manual();let paid=[];if(process.env.RAZORPAY_KEY_ID&&process.env.RAZORPAY_KEY_SECRET){const r=new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET}),x=await r.orders.all({count:100});paid=await Promise.all((x.items||[]).filter(o=>o.status==="paid"&&o.notes?.product_key).map(async o=>{let gatewayFee=null,paymentId="",paymentMethod="";try{const payments=await r.orders.fetchPayments(o.id),captured=(payments.items||[]).filter(p=>p.status==="captured");if(captured.length&&captured.every(p=>p.fee!==null&&p.fee!==undefined)){gatewayFee=captured.reduce((sum,p)=>sum+Number(p.fee||0),0)/100;paymentId=captured.map(p=>p.id).join(", ");paymentMethod=[...new Set(captured.map(p=>p.method).filter(Boolean))].join(", ");}}catch(e){console.error("Razorpay fee lookup failed for",o.id,e?.message)}if(gatewayFee===null&&o.notes.razorpay_fee_paise!==undefined)gatewayFee=Number(o.notes.razorpay_fee_paise)/100;return{id:o.id,date:o.created_at,type:"paid",amount:o.amount,status:o.notes.shipping_status||"Paid",shippedAt:o.notes.shipped_at||"",deliveredAt:o.notes.delivered_at||"",tracking:o.notes.tracking_number||"",trackingEmailSentAt:o.notes.tracking_email_sent_at||"",gatewayFee,paymentId,paymentMethod,name:o.notes.name||"",email:o.notes.email||"",phone:o.notes.phone||"",address:o.notes.address||"",city:o.notes.city||"",state:o.notes.state||"",pin:o.notes.pin||"",product:o.notes.product_short||o.notes.product||""}}))}const state=await readCostState();res.setHeader("Cache-Control","no-store");return res.status(200).json({orders:[...m,...paid],costState:state})}
 if(req.method==="PUT"){const b=typeof req.body==="string"?JSON.parse(req.body||"{}"):(req.body||{}),state=await readCostState();if(b.action==="settings"){state.settings=normalizeSettings(b.settings,state.settings);await writeCostState(state);return res.status(200).json({settings:state.settings})}if(b.action==="order"){const id=String(b.order_id||"").trim();if(!id||id.length>120)return res.status(400).json({error:"A valid order ID is required."});const costs=normalizeOrderCosts(b.costs,id);state.orders[id]=costs;await writeCostState(state);return res.status(200).json({costs})}return res.status(400).json({error:"Unknown cost-tracking action."})}
 return res.status(405).json({error:"Method not allowed"});
 }catch(e){if(e instanceof SyntaxError||/valid non-negative|Order costs/.test(String(e.message)))return res.status(400).json({error:e.message});console.error("Admin orders error:",e);return res.status(500).json({error:"Could not access orders or cost records."})}};
