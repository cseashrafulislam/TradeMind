export async function sendTelegram(env,text,fetcher=fetch){
 const res=await fetcher("https://api.telegram.org/bot"+env.TELEGRAM_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text}),signal:AbortSignal.timeout(7000)});
 const data=await res.json();
 if(!res.ok||data?.ok!==true)throw new Error("Telegram delivery failed");
}
export async function deliver(env,now){
 if(!env.TELEGRAM_TOKEN||!env.TELEGRAM_CHAT_ID)return;
 const rows=await env.DB.prepare("SELECT o.id,o.attempts,s.action,s.payload FROM notification_outbox o JOIN signals s ON s.id=o.id WHERE o.status='pending' AND o.next_attempt<=? ORDER BY s.created_at LIMIT 3").bind(now).all();
 for(const r of rows.results){
  const p=JSON.parse(r.payload);
  const msg=r.action==="PAPER_BUY"?
    "TradeMind | PAPER BUY (simulation)\n"+p.symbol+"\nEntry: "+p.entry+"\nTarget bid: "+p.target+"\nStop bid: "+p.stop+"\nBudget: "+(p.cost_micro/1e6).toFixed(4)+" USDT":
    "TradeMind | PAPER SELL (simulation)\n"+p.symbol+"\nExit: "+p.exit+"\nNet P&L: "+(p.pnl_micro/1e6).toFixed(4)+" USDT\nReason: "+p.reason;
  try{
   await sendTelegram(env,msg+"\nSignal: "+r.id);
   await env.DB.prepare("UPDATE notification_outbox SET status='sent',attempts=attempts+1,last_error=NULL WHERE id=? AND status='pending'").bind(r.id).run();
  }catch{
   // Telegram has no idempotency key; timeout may cause a duplicate delivery, not a duplicate trade.
   await env.DB.prepare("UPDATE notification_outbox SET attempts=attempts+1,status=CASE WHEN attempts>=7 THEN 'failed' ELSE 'pending' END,next_attempt=?,last_error='Delivery failed' WHERE id=? AND status='pending'").bind(now+Math.min(3600000,30000*2**r.attempts),r.id).run();
  }
 }
}
