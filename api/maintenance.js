import { redis } from "../edukot-kv.js";
const send=(res,n,d)=>res.status(n).json(d);
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store, max-age=0');
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET,OPTIONS');
  if(req.method==='OPTIONS')return res.status(204).end();
  if(req.method!=='GET')return send(res,405,{error:'Niedozwolona metoda'});
  try{
    const raw=await redis(['GET','edukot:maintenance']);
    if(!raw)return send(res,200,{enabled:false,message:''});
    const state=JSON.parse(raw);
    return send(res,200,{enabled:!!state.enabled,emoji:String(state.emoji||'🛠️'),title:String(state.title||'Przerwa techniczna'),message:String(state.message||''),footer:String(state.footer||'Spróbuj ponownie za chwilę. 🐾')});
  }catch{return send(res,500,{enabled:false})}
}
