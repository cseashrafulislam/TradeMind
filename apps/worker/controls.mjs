export function validateControls(v){
 if(!v||typeof v!=="object"||Array.isArray(v))return null;
 const {paused,risk_bps,daily_loss_bps,min_score,revision}=v;
 if(typeof paused!=="boolean"||!Number.isInteger(risk_bps)||risk_bps<10||risk_bps>100||
 !Number.isInteger(daily_loss_bps)||daily_loss_bps<risk_bps||daily_loss_bps>200||
 !Number.isInteger(min_score)||min_score<80||min_score>100||!Number.isSafeInteger(revision)||revision<1)return null;
 return {paused:Number(paused),risk_bps,daily_loss_bps,min_score,revision};
}
export async function controls(db){
 const row=await db.prepare("SELECT * FROM operating_controls WHERE id=1").first();
 if(!row)throw Error("Operating controls missing");
 return row;
}
export async function updateControls(db,body,now){
 const v=validateControls(body);
 if(!v)return {status:400,error:"Invalid controls"};
 const result=await db.prepare("UPDATE operating_controls SET paused=?,risk_bps=?,daily_loss_bps=?,min_score=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=?").bind(v.paused,v.risk_bps,v.daily_loss_bps,v.min_score,now,v.revision).run();
 if(result.meta.changes!==1)return {status:409,error:"Settings changed. Reload and retry."};
 return {status:200,controls:await controls(db)};
}
export function riskOptions(c){return {maxRiskPct:c.risk_bps/100,dailyLossPct:c.daily_loss_bps/100,minScore:c.min_score};}
export function riskBudget(state,c){
 return Math.max(0,Math.min(state.available_micro*c.risk_bps/10000,state.session_start_micro*c.daily_loss_bps/10000+Math.min(0,state.session_pnl)))/1e6;
}
