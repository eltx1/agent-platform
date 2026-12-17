// Serialized and executed on operator.read inside one isolated workspace.
// The caller has already resolved and checked the exact project session.
// OpenClaw v2026.12.6 does not advertise sessions.usage.timeseries.
export async function sessionMetrics(rpc,key,role,sessionId){
  if(!['coding','marketing','research','data'].includes(role)||typeof key!=='string'||
    !key.startsWith('agent:'+role+':openai-user:')||!/^agent:[a-z]+:openai-user:[a-f0-9]{64}$/.test(key)||
    typeof sessionId!=='string'||!sessionId||sessionId.trim()!==sessionId||sessionId.length>512)
    return {usage:null,tools:null};
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  async function usageReport(){
    const report=await rpc('sessions.usage.timeseries',{key,agentId:role});
    if(report?.sessionId!==sessionId||!Array.isArray(report.points)||!report.points.length||report.points.length>200)return null;
    const totals={tokens:0,input:0,output:0,cacheRead:0,cacheWrite:0};
    const recent=[];
    let last=0;
    for(const point of report.points){
      const at=point?.timestamp,tokens=point?.totalTokens;
      if(!count(at)||!at||at<last||at>8640000000000000||!count(tokens))return null;
      // OpenClaw preserves explicit provider totals. They need not equal
      // input + output + cacheRead + cacheWrite for every provider.
      totals.tokens+=tokens;
      if(!count(totals.tokens)||point.cumulativeTokens!==undefined&&point.cumulativeTokens!==totals.tokens)return null;
      for(const field of ['input','output','cacheRead','cacheWrite']){
        if(!count(point[field]))return null;
        totals[field]+=point[field];
        if(!count(totals[field]))return null;
      }
      recent.push({at,tokens});
      last=at;
    }
    return {...totals,recent:recent.slice(-12)};
  }
  async function effectiveTools(){
    const inventory=await rpc('tools.effective',{sessionKey:key,agentId:role});
    if(inventory?.agentId!==role||!Array.isArray(inventory.groups))return null;
    const found=new Map();
    for(const group of inventory.groups){
      if(!Array.isArray(group?.tools))return null;
      for(const tool of group.tools){
        if(typeof tool?.id!=='string'||!tool.id||!['core','plugin','channel','mcp'].includes(tool.source)||
          group.source!==undefined&&group.source!==tool.source||
          tool.deniedBySession!==undefined&&typeof tool.deniedBySession!=='boolean')return null;
        if(!['browser','session_status'].includes(tool.id))continue;
        // A custom tool with a colliding name never grants availability.
        if(!(tool.source==='core'&&tool.pluginId===undefined||
          tool.source==='plugin'&&tool.id==='browser'&&tool.pluginId==='browser'))continue;
        if(found.has(tool.id))return null;
        found.set(tool.id,tool.deniedBySession!==true);
      }
    }
    return {browser:found.get('browser')===true,sessionStatus:found.get('session_status')===true};
  }
  const [usage,tools]=await Promise.all([usageReport().catch(()=>null),effectiveTools().catch(()=>null)]);
  return {usage,tools};
}

// Validate and rebuild both closed projections at the Docker boundary.
// Reject unexpected keys even in nested records. Raw tool details, identifiers,
// cost estimates and API errors can never be handed to the web service.
export function cleanMetrics(value){
  const exact=(obj,fields)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
    Object.keys(obj).length===fields.length&&fields.every(k=>Object.hasOwn(obj,k));
  const invalid=()=>{throw Error('Unverified session metrics')};
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(!exact(value,['usage','tools']))invalid();
  const {usage,tools}=value;
  if(tools!==null&&(!exact(tools,['browser','sessionStatus'])||
     typeof tools.browser!=='boolean'||typeof tools.sessionStatus!=='boolean'))invalid();
  const result={tools:tools===null?null:{browser:tools.browser,sessionStatus:tools.sessionStatus},usage:null};
  if(usage===null)return result;
  const fields=['tokens','input','output','cacheRead','cacheWrite'];
  if(!exact(usage,[...fields,'recent'])||!fields.every(k=>count(usage[k]))||
    !Array.isArray(usage.recent)||usage.recent.length<1||usage.recent.length>12)invalid();
  const recent=[];
  let last=0,sum=0;
  for(const row of usage.recent){
    if(!exact(row,['at','tokens'])||!count(row.at)||!row.at||row.at>8640000000000000||
       row.at<last||!count(row.tokens))invalid();
    sum+=row.tokens;
    if(sum>usage.tokens)invalid();
    last=row.at;
    recent.push({at:row.at,tokens:row.tokens});
  }
  if(recent.length<12&&sum!==usage.tokens)invalid();
  const {tokens,input,output,cacheRead,cacheWrite}=usage;
  result.usage={tokens,input,output,cacheRead,cacheWrite,recent};
  return result;
}
