import { redis } from "../edukot-kv.js";
import { createHash, createCipheriv, createDecipheriv, randomBytes, createHmac, timingSafeEqual } from "node:crypto";

const send=(res,status,data)=>res.status(status).json(data);
const hash=s=>createHash("sha256").update(String(s)).digest("hex");
const b32="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf){let bits=0,value=0,out="";for(const byte of buf){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=b32[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=b32[(value<<(5-bits))&31];return out;}
function unbase32(s){let bits=0,value=0,out=[];for(const c of s){const n=b32.indexOf(c);if(n<0)continue;value=(value<<5)|n;bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);}
import { redis } from "../edukot-kv.js";
