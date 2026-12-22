const PLANS={
mtn_1gb_weekly:{network:'01',plan:'4',cost:410,sell:500,label:'MTN 1GB Weekly SME'},
mtn_1gb_monthly:{network:'01',plan:'10',cost:563,sell:650,label:'MTN 1GB Monthly SME'},
mtn_2gb_weekly:{network:'01',plan:'5',cost:820,sell:950,label:'MTN 2GB Weekly SME'},
mtn_2gb_monthly:{network:'01',plan:'11',cost:1117,sell:1250,label:'MTN 2GB Monthly SME'}
};
function rid(){const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${Math.random().toString(36).slice(2,10)}`;}
module.exports=async(req,res)=>{
if(req.method!=='POST')return res.status(405).json({ok:false,error:'Use POST'});
const{service,phone,plan,amount}=req.body||{};
if(!/^0\d{10}$/.test(phone||''))return res.status(400).json({ok:false,error:'Phone must be 11 digits'});
const dry=process.env.DRY_RUN!=='false',request_id=rid();
try{
if(service==='data'){
const p=PLANS[plan];if(!p)return res.status(400).json({ok:false,error:'Unknown plan',plans:Object.keys(PLANS)});
const url=new URL('https://www.nellobytesystems.com/APIDatabundleV1.asp');
url.searchParams.set('UserID',process.env.CLUBKONNECT_USER_ID||'');
url.searchParams.set('APIKey',process.env.CLUBKONNECT_API_KEY||'');
url.searchParams.set('MobileNetwork',p.network);
url.searchParams.set('DataPlan',p.plan);
url.searchParams.set('MobileNumber',phone);
url.searchParams.set('RequestID',request_id);
url.searchParams.set('CallBackURL',process.env.CALLBACK_URL||'https://asaptrades.com.ng/api/vtu-callback');
if(dry)return res.json({ok:true,mode:'DRY_RUN - no purchase',request_id,plan:p,phone,profit:p.sell-p.cost});
const r=await fetch(url);return res.json({ok:r.ok,request_id,plan:p,provider_response:await r.text()});
}
if(service==='airtime_vtpass_sandbox'){
const payload={request_id,serviceID:'mtn',amount:Number(amount||100),phone};
if(dry)return res.json({ok:true,mode:'DRY_RUN - no purchase',payload});
const r=await fetch('https://sandbox.vtpass.com/api/pay',{method:'POST',headers:{'Content-Type':'application/json','api-key':process.env.VTPASS_API_KEY||'','secret-key':process.env.VTPASS_SECRET_KEY||''},body:JSON.stringify(payload)});
return res.json({ok:r.ok,provider_response:await r.json().catch(()=>({}))});
}
return res.status(400).json({ok:false,error:'Unknown service'});
}catch(e){return res.status(500).json({ok:false,error:e.message,request_id});}
};
