import { createHash, randomUUID } from "node:crypto";

const send=(res,status,data)=>res.status(status).json(data);
const hash=value=>createHash("sha256").update(String(value)).digest("hex");
async function redis(command){
  const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
  if(!url||!token)throw new Error("Brakuje ustawień Upstash Redis w Vercel.");
  const r=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(command)});
  const j=await r.json();
  if(!r.ok||j.error)throw new Error("Błąd bazy wiadomości.");
  return j.result;
}
const syncKey=code=>"dziennik-kotow:sync:"+hash("dziennik-kotow:"+code);
const teacherProfileKey=key=>"edukot:teacher-profile:"+hash(key);

export default async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Access-Control-Allow-Origin","*");
  res.setHeader("Access-Control-Allow-Headers","Content-Type,x-sync-code,x-parent-session");
  res.setHeader("Access-Control-Allow-Methods","POST,OPTIONS");
  if(req.method==="OPTIONS")return res.status(204).end();
  if(req.method!=="POST")return send(res,405,{error:"Niedozwolona metoda."});

  let body=req.body||{};
  if(typeof body==="string"){
    try{body=JSON.parse(body)}catch{return send(res,400,{error:"Nieprawidłowe dane."})}
  }

  try{
    let key="",parent=null,teacherName="";
    const session=String(req.headers["x-parent-session"]||"");
    if(session){
      const raw=await redis(["GET","edukot:session:"+hash(session)]);
      if(!raw)return send(res,401,{error:"Sesja rodzica wygasła."});
      parent=JSON.parse(raw);
      if(!parent.approved||!parent.syncKey||!parent.childId)return send(res,403,{error:"Brak zatwierdzonego dostępu."});
      key="edukot:messages:"+hash(parent.syncKey);
    }else{
      const code=String(req.headers["x-sync-code"]||"").trim();
      if(code.length<4||code.length>100)return send(res,401,{error:"Połącz aplikację kodem synchronizacji."});
      const journalKey=syncKey(code);
      key="edukot:messages:"+hash(journalKey);
      const profileRaw=await redis(["GET",teacherProfileKey(journalKey)]);
      teacherName=profileRaw?(JSON.parse(profileRaw).teacherName||""):"";
    }

    const action=String(body.action||"");
    if(action==="send"){
      const from=String(parent?parent.parentName:(teacherName||body.from||"")).trim().slice(0,60);
      const to=String(body.to||"").trim().slice(0,60);
      const subject=String(body.subject||"").trim().slice(0,120);
      const message=String(body.message||"").trim().slice(0,5000);
      if(!from||!to||!subject||!message)return send(res,400,{error:"Uzupełnij wszystkie pola."});
      const old=JSON.parse(await redis(["GET",key])||"[]");
      const item={id:randomUUID(),from,to,subject,message,createdAt:new Date().toISOString()};
      const next=[item,...(Array.isArray(old)?old:[])].slice(0,300);
      await redis(["SET",key,JSON.stringify(next)]);
      return send(res,200,{ok:true});
    }

    if(action==="delete"){
      const id=String(body.id||"");
      if(!id)return send(res,400,{error:"Brak identyfikatora wiadomości."});
      const all=JSON.parse(await redis(["GET",key])||"[]");
      const item=(Array.isArray(all)?all:[]).find(m=>m.id===id);
      if(!item)return send(res,404,{error:"Wiadomość nie istnieje albo została już usunięta."});
      const same=(a,b)=>String(a||"").trim().toLocaleLowerCase("pl-PL")===String(b||"").trim().toLocaleLowerCase("pl-PL");
      const allowed=parent?(same(item.from,parent.parentName)||same(item.to,parent.parentName)):(!!teacherName&&(same(item.from,teacherName)||same(item.to,teacherName)));
      if(!allowed)return send(res,403,{error:"Możesz usuwać tylko wiadomości ze swojej skrzynki."});
      await redis(["SET",key,JSON.stringify(all.filter(m=>m.id!==id))]);
      return send(res,200,{ok:true});
    }

    if(action==="inbox"){
      const name=String(parent?parent.parentName:(body.name||"")).trim().toLocaleLowerCase("pl-PL");
      if(!name)return send(res,400,{error:"Wpisz swoje imię, aby otworzyć skrzynkę."});
      const all=JSON.parse(await redis(["GET",key])||"[]");
      return send(res,200,{messages:(Array.isArray(all)?all:[]).filter(m=>String(m.to||"").trim().toLocaleLowerCase("pl-PL")===name)});
    }
    return send(res,400,{error:"Nieznana akcja."});
  }catch(e){
    return send(res,500,{error:e.message||"Błąd serwera."});
  }
}
