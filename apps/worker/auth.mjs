import {createRemoteJWKSet,jwtVerify} from "jose";
let jwks,issuerCache;
export async function allowed(req,env){
 // Explicit local-only bypass: localhost + secret header. Never configure LOCAL_DEV_TOKEN on deployed Workers.
 const url=new URL(req.url);
 if(env.LOCAL_DEV_TOKEN&&["localhost","127.0.0.1","[::1]"].includes(url.hostname)&&req.headers.get("x-local-dev-token")===env.LOCAL_DEV_TOKEN)return true;
 const issuer=String(env.ACCESS_ISSUER||"").replace(/\/$/,"");
 const aud=env.ACCESS_AUD,email=String(env.ACCESS_EMAIL||"").toLowerCase();
 if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||!aud||!email)return false;
 const token=req.headers.get("Cf-Access-Jwt-Assertion");
 if(!token)return false;
 try{
  if(!jwks||issuerCache!==issuer){jwks=createRemoteJWKSet(new URL(issuer+"/cdn-cgi/access/certs"),{timeoutDuration:5000});issuerCache=issuer;}
  const {payload}=await jwtVerify(token,jwks,{issuer,audience:aud,algorithms:["RS256"],requiredClaims:["exp","iat","sub"]});
  return typeof payload.email==="string"&&payload.email.toLowerCase()===email;
 }catch{return false;}
}
