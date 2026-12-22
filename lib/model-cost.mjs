// Existing rate fields are cents per million. A hundredth of a cent per
// million costs one ten-billionth of a dollar per token.
export function rateUnits(cents){
  if(typeof cents!=='number'||!Number.isFinite(cents)||cents<0||cents>1e8)return null;
  const units=Math.round(cents*100);
  return units/100===cents?units:null;
}
export const meteredTokens=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
export function modelCost(p,usage,input,output){
  // No per-retention write tariffs are configured. Keep these calls pending.
  if(usage?.unpriced_cache_write||[usage?.input_tokens_details,usage?.prompt_tokens_details].some(d=>
    [d?.cache_write_tokens,d?.cache_write_tokens_details?.ttl_30m_tokens,d?.cache_write_tokens_details?.ttl_12h_tokens]
      .some(n=>n!=null&&n!==0)))return;
  const a=rateUnits(p.input),b=rateUnits(p.output),c=rateUnits(p.cached);
  const promptCache=usage?.prompt_tokens_details?.cached_tokens,inputCache=usage?.input_tokens_details?.cached_tokens;
  if(promptCache!=null&&inputCache!=null&&promptCache!==inputCache)return;
  const cached=promptCache??inputCache;
  if(a==null||b==null||!meteredTokens(input)||!meteredTokens(output)||input+output===0)return;
  if(cached!=null&&(!meteredTokens(cached)||cached>input))return;
  // A discounted rate needs an explicit split. Missing evidence is not a cache miss.
  if(c!=null&&c!==a&&input>0&&cached==null)return;
  const hit=cached??0;
  const raw=BigInt(input-hit)*BigInt(a)+BigInt(hit)*BigInt(c??a)+BigInt(output)*BigInt(b);
  const micro=(raw+5000n)/10000n;
  return {micro:Number(micro),residual:Number(raw-micro*10000n),hit,a,b,c};
}
