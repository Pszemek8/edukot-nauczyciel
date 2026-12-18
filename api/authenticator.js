import { createHash, createCipheriv, createDecipheriv, randomBytes, createHmac, timingSafeEqual } from "node:crypto";

const send=(res,status,data)=>res.status(status).json(data);
const hash=s=>createHash("sha256").update(String(s)).digest("hex");
const b32="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf){let bits=0,value=0,out="";for(const byte of buf){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=b32[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=b32[(value<<(5-bits))&31];return out;}
function unbase32(s){let bits=0,value=0,out=[];for(const c of s){const n=b32.indexOf(c);if(n<0)continue;value=(value<<5)|n;bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);}
async function redis(command){const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;if(!url||!token)throw new Error("Brakuje ustawień Upstash Redis w Vercel.");const r=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(command)});const j=await r.json();if(!r.ok||j.error)throw new Error("Błąd połączenia z bazą Upstash.");return j.result;}
function encrypt(secret){const key=createHash("sha256").update("edukot-totp:"+process.env.UPSTASH_REDIS_REST_TOKEN).digest(),iv=randomBytes(12),c=createCipheriv("aes-256-gcm",key,iv),data=Buffer.concat([c.update(secret,"utf8"),c.final()]);return [iv.toString("base64url"),c.getAuthTag().toString("base64url"),data.toString("base64url")].join(".");}
function decrypt(value){const [iv,tag,data]=value.split("."),key=createHash("sha256").update("edukot-totp:"+process.env.UPSTASH_REDIS_REST_TOKEN).digest(),d=createDecipheriv("aes-256-gcm",key,Buffer.from(iv,"base64url"));d.setAuthTag(Buffer.from(tag,"base64url"));return Buffer.concat([d.update(Buffer.from(data,"base64url")),d.final()]).toString("utf8");}
function totp(secret,step=Math.floor(Date.now()/30000)){const key=unbase32(secret),msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(step));const h=createHmac("sha1",key).update(msg).digest(),o=h[h.length-1]&15,n=(h.readUInt32BE(o)&0x7fffffff)%100000000;return String(n).padStart(8,"0");}
function valid(secret,code){if(!/^\d{8}$/.test(String(code||"")))return false;for(let drift=-1;drift<=1;drift++){const a=Buffer.from(totp(secret,Math.floor(Date.now()/30000)+drift)),b=Buffer.from(String(code));if(timingSafeEqual(a,b))return true;}return false;}
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST")return send(res,405,{error:"Niedozwolona metoda."});
 let body=req.body||{};if(typeof body==="string"){try{body=JSON.parse(body)}catch{return send(res,400,{error:"Nieprawidłowe dane."})}}
 const code=String(req.headers["x-sync-code"]||"").trim(),action=String(body.action||"");
 if(code.length<4||code.length>100)return send(res,401,{error:"Brak prawidłowego kodu synchronizacji."});
 const key="edukot:totp:"+hash(code),attemptKey="edukot:totp-attempts:"+hash(code);
 try{
  const attempts=Number(await redis(["GET",attemptKey]))||0;
  if(attempts>=10)return send(res,429,{error:"Za dużo prób. Spróbuj ponownie za 15 minut."});
  const badCode=async()=>{const n=await redis(["INCR",attemptKey]);if(Number(n)===1)await redis(["EXPIRE",attemptKey,900]);};
  const saved=await redis(["GET",key]);
  if(action==="status")return send(res,200,{enabled:!!saved});
  if(action==="setup"){
   if(saved)return send(res,409,{error:"Authenticator jest już skonfigurowany. Usuń go najpierw."});
   const secret=base32(randomBytes(20)),label=encodeURIComponent("EduKot Nauczyciel"),issuer=encodeURIComponent("EduKot");
   const uri="otpauth://totp/"+label+"?secret="+secret+"&issuer="+issuer+"&algorithm=SHA1&digits=8&period=30";
   return send(res,200,{secret,uri});
  }
  if(action==="confirm-setup"){
   if(saved)return send(res,409,{error:"Authenticator jest już skonfigurowany."});
   const secret=String(body.secret||"").toUpperCase();
   if(!/^[A-Z2-7]{32}$/.test(secret)||!valid(secret,body.token)){await badCode();return send(res,401,{error:"Kod nieprawidłowy. Sprawdź zegar telefonu i spróbuj ponownie."});}
   await redis(["SET",key,encrypt(secret)]);await redis(["DEL",attemptKey]);
   return send(res,200,{ok:true});
  }
  if(action==="verify"){
   if(!saved)return send(res,404,{error:"Authenticator nie jest skonfigurowany."});
   if(!valid(decrypt(saved),body.token)){await badCode();return send(res,401,{error:"Nieprawidłowy kod Authenticatora."});}
   await redis(["DEL",attemptKey]);return send(res,200,{ok:true});
  }
  if(action==="remove"){
   if(!saved)return send(res,404,{error:"Authenticator nie jest skonfigurowany."});
   if(!valid(decrypt(saved),body.token)){await badCode();return send(res,401,{error:"Nieprawidłowy kod Authenticatora."});}
   await redis(["DEL",key]);await redis(["DEL",attemptKey]);return send(res,200,{ok:true});
  }
  return send(res,404,{error:"Nieznana akcja Authenticatora."});
 }catch(e){return send(res,500,{error:e.message||"Błąd Authenticatora."})}
}
