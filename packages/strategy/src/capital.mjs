// Decimal-string boundary shared by browser and Worker. Representation limit, not a trading limit.
export function capitalAmount(value){
 if(typeof value!=="string"||!/^\d{1,16}(?:\.\d{1,8})?$/.test(value))return null;
 const [whole,fraction=""]=value.split("."),integer=whole.replace(/^0+(?=\d)/,""),decimal=fraction.replace(/0+$/,"");
 if(integer==="0"&&!decimal)return null;
 return integer+(decimal?"."+decimal:"");
}
export const validCapital=value=>capitalAmount(value)!==null;
