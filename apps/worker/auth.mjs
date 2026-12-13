const enc=new TextEncoder(), COOKIE="__Host-trademind_session", TTL=43200, WINDOW=600000;
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const validText=(x,min,max)=>typeof x==="string"&&x.length>=min&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
// Only numeric credentials are normalized; non-numeric passwords stay exact.
function normalizePassword(value){
 if(typeof value!=="string")return value;
 const digits=value.trim().replace(/[০-৯]/g,c=>String(c.charCodeAt(0)-0x09e6));
 return /^[0-9]{6,128}$/.test(digits)?digits:value;
}
const ownerPassword=env=>normalizePassword(env.OWNER_PASSWORD);
const ownerUsername=env=>typeof env.OWNER_USERNAME==="string"?env.OWNER_USERNAME.trim():env.OWNER_USERNAME;
function configurationError(env){
 if(env.OWNER_USERNAME==null||env.OWNER_USERNAME==="")return "AUTH-01: OWNER_USERNAME is missing. Set a runtime Text variable.";
 if(!validText(ownerUsername(env),1,100))return "AUTH-02: OWNER_USERNAME format is invalid.";
 if(env.OWNER_PASSWORD==null||env.OWNER_PASSWORD==="")return "AUTH-03: OWNER_PASSWORD is missing. Set a runtime Secret.";
 if(!validText(ownerPassword(env),6,128))return "AUTH-04: OWNER_PASSWORD must contain 6–128 valid characters. Re-enter the Secret without surrounding quotes.";
 return null;
}
const configured=env=>configurationError(env)===null;
const weakCredential=value=>typeof value==="string"&&(value.length<24||/^[0-9]+$/.test(value));
const keyFor=password=>crypto.subtle.importKey("raw",enc.encode(password),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
async function hash(key,value){return hex(await crypto.subtle.sign("HMAC",key,enc.encode(value)));}
async function passwordMatches(env,password){
 password=normalizePassword(password);
 if(!configured(env)||!validText(password,1,128))return false;
 const correct=await keyFor(ownerPassword(env)),candidate=await keyFor(password),challenge=enc.encode("TradeMind password check v1");
 return crypto.subtle.verify("HMAC",correct,await crypto.subtle.sign("HMAC",candidate,challenge),challenge);
}
function cookieToken(req){
 const matches=(req.headers.get("cookie")||"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
 if(matches.length!==1)return null;
 const token=matches[0].slice(COOKIE.length+1);
 return /^[0-9a-f]{64}$/.test(token)?token:null;
}
const cookie=(token,maxAge)=>COOKIE+"="+token+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+maxAge;
const secure=req=>new URL(req.url).protocol==="https:";
const sameOrigin=req=>secure(req)&&req.headers.get("origin")===new URL(req.url).origin;
async function sessionHash(env,token){return hash(await keyFor(ownerPassword(env)),"TradeMind session v1:"+JSON.stringify(ownerUsername(env))+":"+token);}
export async function allowed(req,env,now=Date.now()){
 if(!configured(env)||!secure(req))return false;
 const token=cookieToken(req);
 if(!token)return false;
 return !!await env.DB.prepare("SELECT 1 ok FROM auth_sessions WHERE token_hash=? AND expires_at>?").bind(await sessionHash(env,token),now).first();
}
const headers=()=>new Headers({"cache-control":"private, no-store, max-age=0","pragma":"no-cache","x-content-type-options":"nosniff","x-frame-options":"DENY","referrer-policy":"same-origin","strict-transport-security":"max-age=31536000","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
function redirect(path,value){
 const h=headers();h.set("location",path);if(value)h.set("set-cookie",value);
 return new Response(null,{status:303,headers:h});
}
function page(message="",status=200,ready=true,retryAfter=600){
 const h=headers();h.set("content-type","text/html; charset=utf-8");if(status===429)h.set("retry-after",String(retryAfter));
 const form=ready?'<form action="/login" method="post"><label for="username">Username</label><input id="username" name="username" autocomplete="username" required maxlength="100" autofocus><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="128"><button type="submit">Sign in</button></form>':"";
 // Messages are exclusively server-defined constants; no request data is rendered.
 return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0b1220"><title>Sign in | TradeMind</title><style>
 *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0,#193a4c,#0b1220 65%);color:#e4edf8;font:14px/1.5 system-ui,sans-serif}.panel{width:100%;max-width:420px;background:#111d30;border:1px solid #2c405b;border-radius:18px;padding:32px;box-shadow:0 20px 65px #0005}.logo{width:48px;height:48px;display:grid;place-items:center;background:#24b7a5;color:#081721;border-radius:12px;font-size:26px;font-weight:800}h1{margin:18px 0 3px;font-size:28px;letter-spacing:-.6px}p{margin:0 0 24px;color:#9fb1c9}label{display:block;font-weight:600;margin:16px 0 6px}input{width:100%;padding:12px;background:#0b1425;color:#e4edf8;border:1px solid #374d68;border-radius:8px;font:inherit}input:focus{outline:2px solid #24b7a5;outline-offset:1px}button{width:100%;margin:24px 0 12px;padding:12px;border:0;border-radius:8px;background:#24b7a5;color:#071a20;font:inherit;font-weight:700;cursor:pointer}.message{padding:12px;background:#39212a;color:#ffb1b1;border:1px solid #75414a;border-radius:8px;margin:10px 0 20px}.foot{font-size:12px;color:#8fa2ba;margin-top:16px}
 </style></head><body><main class="panel"><div class="logo">T</div><h1>TradeMind</h1><p>Sign in to your private market intelligence workspace.</p>${message?'<div role="alert" class="message">'+message+'</div>':""}${form}<div class="foot">Owner access only · Paper trading research · Auth v4</div></main></body></html>`,{status,headers:h});
}
async function takeAttempt(db,bucket,start,limit){
 const r=await db.prepare("INSERT INTO auth_attempts(bucket,window_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET window_start=excluded.window_start,attempts=CASE WHEN auth_attempts.window_start=excluded.window_start THEN auth_attempts.attempts+1 ELSE 1 END WHERE auth_attempts.window_start<excluded.window_start OR (auth_attempts.window_start=excluded.window_start AND auth_attempts.attempts<?)").bind(bucket,start,limit).run();
 return r.meta.changes===1;
}
async function attemptRetryAfter(req,env,now){
 const remaining=period=>Math.max(1,Math.ceil((Math.floor(now/period)*period+period-now)/1000));
 if(weakCredential(ownerPassword(env))){
  // Short or numeric credentials use strict global limits across all IPs.
  // Attempts (including successful logins) are counted; do not reset on success.
  const halfHour=1800000,day=86400000;
  const start=Math.floor(now/halfHour)*halfHour,dayStart=Math.floor(now/day)*day;
  if(!await takeAttempt(env.DB,"pin:global:30m",start,5))return remaining(halfHour);
  if(!await takeAttempt(env.DB,"pin:global:day",dayStart,12))return remaining(day);
 }else{
  const start=Math.floor(now/WINDOW)*WINDOW;
  if(!await takeAttempt(env.DB,"global",start,60))return remaining(WINDOW);
  const bucket="ip:"+await hash(await keyFor(ownerPassword(env)),"TradeMind login bucket v1:"+(req.headers.get("CF-Connecting-IP")||"unknown"));
  if(!await takeAttempt(env.DB,bucket,start,8))return remaining(WINDOW);
 }
 // Keep daily counters for their entire window, including across configuration changes.
 await env.DB.prepare("DELETE FROM auth_attempts WHERE window_start<?").bind(now-172800000).run();
 return 0;
}
async function credentials(req){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers.get("content-type")||""))return null;
 const length=req.headers.get("content-length");
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>4096))return null;
 if(!req.body)return null;
 const reader=req.body.getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}parts.push(value);}}finally{reader.releaseLock();}
 const buf=new Uint8Array(size);let offset=0;
 for(const p of parts){buf.set(p,offset);offset+=p.length;}
 const params=new URLSearchParams(new TextDecoder().decode(buf));
 if(params.getAll("username").length!==1||params.getAll("password").length!==1)return null;
 const username=params.get("username").trim(),password=normalizePassword(params.get("password"));
 return validText(username,1,100)&&validText(password,1,128)?{username,password}:null;
}
async function login(req,env,now){
 const configError=configurationError(env);
 if(configError)return page(configError,503,false);
 if(!sameOrigin(req))return page("Request rejected.",403);
 const retry=await attemptRetryAfter(req,env,now);
 if(retry)return page("Too many sign-in attempts. Try again after "+Math.ceil(retry/60)+" minute(s).",429,true,retry);
 const c=await credentials(req);
 if(!c)return page("Invalid sign-in request.",400);
 const matches=await passwordMatches(env,c.password);
 if(!matches||c.username!==ownerUsername(env))return page("Invalid username or password.",401);
 const token=hex(crypto.getRandomValues(new Uint8Array(32))),id=await sessionHash(env,token);
 const previous=cookieToken(req),statements=[env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at<=?").bind(now)];
 if(previous)statements.push(env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(await sessionHash(env,previous)));
 statements.push(env.DB.prepare("INSERT INTO auth_sessions(token_hash,created_at,expires_at) VALUES(?,?,?)").bind(id,now,now+TTL*1000));
 await env.DB.batch(statements);
 return redirect("/",cookie(token,TTL));
}
async function logout(req,env){
 if(!sameOrigin(req))return page("Request rejected.",403);
 const token=cookieToken(req);
 if(token&&configured(env))await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(await sessionHash(env,token)).run();
 return redirect("/login",cookie("",0));
}
export async function authResponse(req,env,now=Date.now()){
 const url=new URL(req.url);
 if(!secure(req))return new Response("HTTPS required",{status:403,headers:headers()});
 if(url.pathname==="/login"){
  if(req.method==="POST")return login(req,env,now);
  if(req.method==="GET"||req.method==="HEAD"){
   const configError=configurationError(env);
 if(configError)return page(configError,503,false);
   return await allowed(req,env,now)?redirect("/"):page();
  }
  return new Response("Method not allowed",{status:405,headers:headers()});
 }
 if(url.pathname==="/logout")return req.method==="POST"?logout(req,env):new Response("Method not allowed",{status:405,headers:headers()});
 if(await allowed(req,env,now))return null;
 if(url.pathname.startsWith("/api/"))return Response.json({error:"Authentication required"},{status:401,headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});
 if(req.method==="GET"||req.method==="HEAD")return redirect("/login");
 return new Response("Authentication required",{status:401,headers:headers()});
}
