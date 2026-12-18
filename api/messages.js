import { createHash, randomUUID } from "node:crypto";
const send=(res,status,data)=>res.status(status).json(data);
async function redis(command){
 const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
 if(!url||!token)throw new Error("Brakuje ustawień Upstash Redis w Vercel.");
 const r=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(command)});
 const j=await r.json();if(!r.ok||j.error)throw new Error("Błąd bazy wiadomości.");return j.result;
}
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST")return send(res,405,{error:"Niedozwolona metoda."});
 let body=req.body||{};if(typeof body==="string"){try{body=JSON.parse(body)}catch{return send(res,400,{error:"Nieprawidłowe dane."})}}
 const code=String(req.headers["x-sync-code"]||"").trim();
 if(code.length<4||code.length>100)return send(res,401,{error:"Połącz aplikację kodem synchronizacji."});
 const const syncKey="dziennik-kotow:sync:"+createHash("sha256").update("dziennik-kotow:"+code).digest("hex");
    key="edukot:messages:"+createHash("sha256").update(syncKey).digest("hex");
 try{
  const action=String(body.action||"");
  if(action==="send"){
   const from=String(parent?parent.parentName:(body.from||"")).trim().slice(0,60),to=String(body.to||"").trim().slice(0,60),subject=String(body.subject||"").trim().slice(0,120),message=String(body.message||"").trim().slice(0,5000);
   if(!from||!to||!subject||!message)return send(res,400,{error:"Uzupełnij wszystkie pola."});
   const old=JSON.parse(await redis(["GET",key])||"[]");
   const item={id:randomUUID(),from,to,subject,message,createdAt:new Date().toISOString()};
   const next=[item,...(Array.isArray(old)?old:[])].slice(0,300);
   await redis(["SET",key,JSON.stringify(next)]);
   return send(res,200,{ok:true});
  }
  if(action==="inbox"){
   const name=String(parent?parent.parentName:(body.name||"")).trim().toLocaleLowerCase("pl-PL");
   if(!name)return send(res,400,{error:"Wpisz swoje imię, aby otworzyć skrzynkę."});
   const all=JSON.parse(await redis(["GET",key])||"[]");
   return send(res,200,{messages:(Array.isArray(all)?all:[]).filter(m=>String(m.to||"").trim().toLocaleLowerCase("pl-PL")===name)});
  }
  return send(res,400,{error:"Nieznana akcja."});
 }catch(e){return send(res,500,{error:e.message||"Błąd serwera."})}
}
