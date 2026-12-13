import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {authResponse,allowed} from "../apps/worker/auth.mjs";
const origin="https://trademind.example", now=1760000000000;
function setup(){
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(readFileSync(new URL("../migrations/0003_owner_auth.sql",import.meta.url),"utf8"));
 const db={prepare(sql){return {bind(...args){const s=sqlite.prepare(sql);return {async run(){return {meta:{changes:Number(s.run(...args).changes)}};},async first(){return s.get(...args)||null;}};}};},async batch(stmts){sqlite.exec("BEGIN");try{const result=[];for(const s of stmts)result.push(await s.run());sqlite.exec("COMMIT");return result;}catch(e){sqlite.exec("ROLLBACK");throw e;}}};
 return {sqlite,env:{DB:db,OWNER_USERNAME:"admin",OWNER_PASSWORD:"Example-test-only-secret-123456789"}};
}
const get=(path,cookie)=>new Request(origin+path,{headers:cookie?{cookie}:{}});
const post=(path,body,cookie,requestOrigin=origin,ip="192.0.2.1")=>new Request(origin+path,{method:"POST",headers:{origin:requestOrigin,"CF-Connecting-IP":ip,...(cookie?{cookie}:{})},body:body?new URLSearchParams(body):undefined});
test("private pages and API fail closed; login requires configuration",async()=>{
 const {sqlite,env}=setup();
 assert.equal((await authResponse(get("/"),env,now)).headers.get("location"),"/login");
 assert.equal((await authResponse(get("/api/state"),env,now)).status,401);
 assert.equal((await authResponse(get("/login"),{},now)).status,503);
 assert.equal((await authResponse(get("/login"),env,now)).status,200);
 assert.equal((await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD},null,"https://other.example"),env,now)).status,403);
 sqlite.close();
});
test("secure cookie, opaque token storage, expiry, rotation and revocation",async()=>{
 const {sqlite,env}=setup();
 const res=await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD}),env,now);
 assert.equal(res.status,303);
 const value=res.headers.get("set-cookie"),cookie=value.split(";")[0];
 assert.match(value,/Secure; HttpOnly; SameSite=Strict; Max-Age=43200/);
 const row=sqlite.prepare("SELECT * FROM auth_sessions").get();
 assert.notEqual(row.token_hash,cookie.split("=")[1]);
 assert.equal(await allowed(get("/api/state",cookie),env,now+1000),true);
 assert.equal(await authResponse(get("/api/state",cookie),env,now+1000),null);
 assert.equal(await allowed(get("/",cookie),env,now+43200000),false);
 assert.equal(await allowed(get("/",cookie),{...env,OWNER_PASSWORD:"New-example-test-only-secret-123456789"},now+1000),false);
 assert.equal((await authResponse(post("/logout",null,cookie,"https://other.example"),env,now+1000)).status,403);
 const logout=await authResponse(post("/logout",null,cookie),env,now+1000);
 assert.equal(logout.status,303);assert.match(logout.headers.get("set-cookie"),/Max-Age=0/);
 assert.equal(await allowed(get("/",cookie),env,now+2000),false);
 sqlite.close();
});
test("wrong credentials and atomic rate cap",async()=>{
 const {sqlite,env}=setup();
 for(let i=0;i<8;i++)assert.equal((await authResponse(post("/login",{username:"admin",password:"wrong-password"}),env,now)).status,401);
 assert.equal((await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD}),env,now)).status,429);
 assert.equal((await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD}),env,now+600000)).status,303);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM auth_sessions").get().n,1);
 sqlite.close();
});

test("six-digit PIN preserves leading zero, rejects other credentials, and caps attempts across IPs",async()=>{
 const {sqlite,env}=setup();env.OWNER_PASSWORD="037294";
 const at=Date.parse("2026-12-13T12:00:00Z");
 assert.equal((await authResponse(get("/login"),env,at)).status,200);
 assert.equal((await authResponse(get("/login"),{...env,OWNER_PASSWORD:"12345"},at)).status,503);
 assert.equal((await authResponse(get("/login"),{...env,OWNER_PASSWORD:"abcdef"},at)).status,200);
 for(let i=0;i<5;i++)assert.equal((await authResponse(post("/login",{username:"admin",password:"000000"},null,origin,"192.0.2."+i),env,at)).status,401);
 const blocked=await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD},null,origin,"192.0.2.100"),env,at);
 assert.equal(blocked.status,429);assert.equal(blocked.headers.get("retry-after"),"1800");
 const res=await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD}),env,at+1800000);
 assert.equal(res.status,303);assert.equal(await allowed(get("/",res.headers.get("set-cookie").split(";")[0]),env,at+1801000),true);
 for(let i=0;i<4;i++)assert.equal((await authResponse(post("/login",{username:"admin",password:"000000"}),env,at+1800000)).status,401);
 for(let i=0;i<2;i++)assert.equal((await authResponse(post("/login",{username:"admin",password:"000000"}),env,at+3600000)).status,401);
 assert.equal((await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD}),env,at+3600000)).status,429);
 assert.equal((await authResponse(post("/login",{username:"admin",password:env.OWNER_PASSWORD}),env,Date.parse("2026-12-14T00:00:00Z"))).status,303);
 sqlite.close();
});

test("configuration diagnostics are actionable and never disclose secret values",async()=>{
 const {sqlite,env}=setup();
 for(const [config,code] of [[{...env,OWNER_USERNAME:undefined},"AUTH-01"],[{...env,OWNER_USERNAME:"   "},"AUTH-02"],[{...env,OWNER_PASSWORD:undefined},"AUTH-03"],[{...env,OWNER_PASSWORD:"43210"},"AUTH-04"]]){
  const res=await authResponse(get("/login"),config,now),body=await res.text();
  assert.equal(res.status,503);assert.ok(body.includes(code));assert.ok(body.includes("Auth v4"));assert.ok(!body.includes("43210"));
 }
 sqlite.close();
});
test("numeric PIN normalization accepts Bengali digits and pasted whitespace without changing long password semantics",async()=>{
 const {sqlite,env}=setup();env.OWNER_USERNAME=" admin ";env.OWNER_PASSWORD=" ০৩৭২৯৪\n";
 const res=await authResponse(post("/login",{username:"admin",password:"037294"}),env,now);
 assert.equal(res.status,303);
 assert.equal(await allowed(get("/",res.headers.get("set-cookie").split(";")[0]),{...env,OWNER_USERNAME:"admin",OWNER_PASSWORD:"037294"},now+1000),true);
 sqlite.close();
});
test("six-character non-numeric password is supported with weak credential limits",async()=>{
 const {sqlite,env}=setup();env.OWNER_PASSWORD="Ab9x!Q";
 const res=await authResponse(post("/login",{username:"admin",password:"Ab9x!Q"}),env,now);
 assert.equal(res.status,303);
 assert.equal(sqlite.prepare("SELECT attempts FROM auth_attempts WHERE bucket='pin:global:30m'").get().attempts,1);
 sqlite.close();
});

test("native login form preserves same-origin POST Origin and still rejects missing or foreign origins",async()=>{
 const {sqlite,env}=setup();
 const page=await authResponse(get("/login"),env,now);
 assert.equal(page.headers.get("referrer-policy"),"same-origin");
 const credentials={username:"admin",password:env.OWNER_PASSWORD};
 for(const originValue of ["null","https://other.example"]){
  assert.equal((await authResponse(post("/login",credentials,null,originValue),env,now)).status,403);
 }
 const missing=new Request(origin+"/login",{method:"POST",body:new URLSearchParams(credentials)});
 assert.equal((await authResponse(missing,env,now)).status,403);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM auth_attempts").get().n,0);
 const success=await authResponse(post("/login",credentials),env,now);
 assert.equal(success.status,303);
 const session=success.headers.get("set-cookie").split(";")[0];
 assert.equal((await authResponse(post("/logout",null,session,"null"),env,now)).status,403);
 assert.equal(await allowed(get("/",session),env,now),true);
 assert.equal((await authResponse(post("/logout",null,session),env,now)).status,303);
 assert.equal(await allowed(get("/",session),env,now),false);
 sqlite.close();
});
test("authenticated dashboard also preserves native same-origin logout form",()=>{
 const source=readFileSync(new URL("../apps/worker/index.mjs",import.meta.url),"utf8");
 assert.ok(source.includes('headers.set("referrer-policy","same-origin")'));
});
