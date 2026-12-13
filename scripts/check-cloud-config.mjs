import {readFileSync} from "node:fs";
const text=readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8");
const id=text.match(/^database_id\s*=\s*"([a-f0-9-]+)"\s*$/mi)?.[1];
if(!id||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(id)||id==="00000000-0000-0000-0000-000000000000") {
 console.error("Create the TradeMind D1 database in Cloudflare and replace the placeholder database_id in wrangler.toml before deployment.");
 process.exit(1);
}
console.log("D1 configuration is present. Cloudflare will verify the account and database during migration.");
