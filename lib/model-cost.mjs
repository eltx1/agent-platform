// Existing rate fields are cents per million. A hundredth of a cent per
// million costs one ten-billionth of a dollar per token.
export function rateUnits(cents){
  if(typeof cents!=='number'||!Number.isFinite(cents)||cents<0||cents>1e8)return null;
  const units=Math.round(cents*100);
  return units/100===cents?units:null;
}
export const meteredTokens=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
export function modelCost(p,usage,input,output){
  const a=rateUnits(p.input),b=rateUnits(p.output),c=rateUnits(p.cached);
  const cached=usage?.prompt_tokens_details?.cached_tokens??usage?.input_tokens_details?.cached_tokens;
  if(a==null||b==null||!meteredTokens(input)||!meteredTokens(output)||input+output===0)return;
  if(cached!=null&&(!meteredTokens(cached)||cached>input))return;
  // A discounted rate needs an explicit split. Missing evidence is not a cache miss.
  if(c!=null&&c!==a&&input>0&&cached==null)return;
  const hit=cached??0;
  const raw=BigInt(input-hit)*BigInt(a)+BigInt(hit)*BigInt(c??a)+BigInt(output)*BigInt(b);
  const micro=(raw+5000n)/10000n;
  return {micro:Number(micro),residual:Number(raw-micro*10000n),hit,a,b,c};
}
