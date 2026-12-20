// Local in-memory test only. An outbound request fails the test. Run after a dry build.
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import fs from "node:fs";
import assert from "node:assert/strict";
const origin="https://test.example",password=crypto.randomUUID();
const version=crypto.randomUUID();
let outbound=0;
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"mock",modules:true,scriptPath:".wrangler/dry-run/index.js",compatibilityDate:"2026-12-01",
 bindings:{CF_VERSION_METADATA:{id:version},OWNER_USERNAME:"fixture",OWNER_PASSWORD:password},d1Databases:["DB"],
 durableObjects:{COORDINATOR:{className:"Coordinator",useSQLite:true}},outboundService:async()=>{outbound++;return new Response(null,{status:403});}}]}));
try{
 const d=await mf.getD1Database("DB");
 for(const s of fs.readFileSync("migrations/0003_owner_auth.sql","utf8").split(";").filter(v=>v.trim()))await d.prepare(s).run();
 const get=(path,headers={})=>mf.dispatchFetch(origin+path,{headers,redirect:"manual"});
 const publicLogin=await get("/login");
 assert.equal(publicLogin.status,200);assert.equal(publicLogin.headers.get("x-trademind-version"),version);
 assert.equal((await get("/api/demo-status")).status,401);
 const anon=await get("/api/research/btc-net");assert.equal(anon.status,401);
 const login=await mf.dispatchFetch(origin+"/login",{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({username:"fixture",password}).toString(),redirect:"manual"});
 assert.ok([302,303].includes(login.status),login.status);
 const headers={cookie:login.headers.get("set-cookie").split(";")[0]};
 for(const path of ["/api/research/btc-net","/api/research/btc"]){
  const r=await get(path,headers);assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");
  const data=await r.json();assert.equal(data.decision,"NO TRADE");assert.deepEqual(data.rows,[]);
  if(path==="/api/research/btc"){
   assert.equal(data.payoffStudy.status,"AWAITING");
   assert.equal(data.payoffStudy.decision,"NO TRADE");
   assert.equal(data.payoffStudy.paperTradesCredited,0);
   assert.equal(data.quantity,"0");
  }
  assert.equal((await get(path+"?before=bad",headers)).status,400);
 }
 const status=await (await get("/api/demo-status",headers)).json();
 assert.equal(status.admission.entries,false);assert.equal(status.admission.live,false);
 assert.equal(outbound,0);
 console.log("Worker local checks passed. Anonymous 401, owner 200, malformed cursor 400, no-store, no external requests.");
}finally{await mf.dispose();}
