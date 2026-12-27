// Only named operations live here. No user-supplied host, provider request
// body, bearer in a URL, or raw provider response crosses this boundary.
const reject=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const google={calendar:'calendar.events.readonly',analytics:'analytics.readonly',googleads:'adwords',admanager:'admanager.readonly'};
export const googleApps=Object.keys(google);
export const oauthApps=[...googleApps,'onedrive','discord'];
export const tokenApps=['notion','wordpress','shopify','woocommerce','metaads'];
export const appProviders=[...oauthApps,...tokenApps];
export function registration(p,env){
  if(p==='onedrive')return {prefix:'LORD_MICROSOFT',base:'https://login.microsoftonline.com/common/oauth2/v2.0/',scope:'Files.Read',offline:true};
  if(p==='discord')return {prefix:'LORD_DISCORD',base:'https://discord.com/api/oauth2/',scope:'guilds'};
  if(googleApps.includes(p))return {scope:'https://www.googleapis.com/auth/'+google[p],
    disabled:p==='googleads'&&!env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN};
  if(tokenApps.includes(p))return {local:true,disabled:p==='woocommerce'&&!stores(env).length};
  return {};
}
const stores=env=>(env.LORD_WOO_SITES||'').split(',').map(x=>x.trim().toLowerCase()).filter(x=>
  x.length<=180&&/^(?:[a-z0-9][a-z0-9-]{0,61}[a-z0-9]?\.)+[a-z]{2,24}$/.test(x));
function match(s,pattern){
  if(typeof s!=='string'||!pattern.test(s))reject();
  return s;
}
const number=s=>match(s,/^[1-9]\d{0,19}$/);
const validSite=s=>match(s,/^(?=.{1,180}$)(?:[a-z0-9][a-z0-9-]{0,61}[a-z0-9]?\.)+[a-z]{2,24}$/);
export function tokenGrant(provider,d,env){
  if(!tokenApps.includes(provider)||d.consent!==true)reject();
  const access=match(d.access,/^[a-zA-Z0-9._~+\/|=-]{12,4096}$/);
  switch(provider){
    case 'woocommerce':{
      if(!stores(env).includes(d.resource))reject();
      const key=match(d.key,/^ck_[a-f0-9]{40}$/);
      return {access:match(access,/^cs_[a-f0-9]{40}$/),key,resource:d.resource};
    }
    case 'shopify':return {access,resource:match(d.resource,/^[a-z0-9][a-z0-9-]{0,58}\.myshopify\.com$/)};
    case 'wordpress':return {access,resource:validSite(d.resource)};
    case 'metaads':return {access,resource:number(d.resource)};
    default:return {access};
  }
}
function projectRows(items,project,guard){
  if(!Array.isArray(items))reject(502,'external_failed');
  return items.slice(0,25).map(item=>{
    if(!item||typeof item!=='object')reject(502,'external_failed');
    const out=Object.fromEntries(Object.entries(project(item)).filter(([,v])=>typeof v==='string'||typeof v==='number'||typeof v==='boolean')
      .map(([k,v])=>[k,typeof v==='string'?guard(v).replace(/[\x00-\x1F\u202A-\u202E\u2066-\u2069]/g,' ').slice(0,500):v]));
    if(!Object.keys(out).length)reject(502,'external_failed');
    return out;
  });
}
const params=values=>'?'+new URLSearchParams(values);
export async function readApp(p,d,grant,{env,send}){
  const {access,resource}=grant;
  const headers={Authorization:'Bearer '+access,Accept:'application/json','User-Agent':'LordAI-Workspace'};
  let partial=false;
  const guard=value=>{
    if([access,grant.key,headers.Authorization,env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN].some(s=>s&&value.includes(s)))reject(502,'external_failed');
    if(value.length>500)partial=true;
    return value;
  };
  const rows=(items,project)=>projectRows(items,project,guard);
  const fetchData=async(url,options)=>{
    const r=await send(url,options);
    if(!r||typeof r!=='object'||r.error)reject(502,'external_failed');
    if(r.has_more||r.nextPageToken||r['@odata.nextLink']||r.paging?.next)partial=true;
    return r;
  };
  const get=url=>fetchData(url,{headers});
  const post=(url,body)=>fetchData(url,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  let result,label;
  switch(p){
    case 'calendar':{
      const start=Date.now(),r=await get('https://www.googleapis.com/calendar/v3/calendars/primary/events'+params({
        singleEvents:'true',orderBy:'startTime',maxResults:'25',timeMin:new Date(start).toISOString(),
        timeMax:new Date(start+7*86400000).toISOString(),fields:'nextPageToken,items(summary,start,end,status)'}));
      label='Calendar · 7 days';
      result=rows(r.items??[],x=>({event:x.summary,start:x.start?.dateTime||x.start?.date,end:x.end?.dateTime||x.end?.date,status:x.status}));
      break;
    }
    case 'onedrive':{
      const r=await get('https://graph.microsoft.com/v1.0/me/drive/root/children?$top=25&$select=name,size,lastModifiedDateTime,folder');
      label='OneDrive · root';
      result=rows(r.value,x=>({name:x.name,bytes:x.size,modified:x.lastModifiedDateTime,children:x.folder?.childCount}));
      break;
    }
    case 'discord':{
      const r=await get('https://discord.com/api/v10/users/@me/guilds?limit=25&with_counts=true');
      label='Discord · servers';
      result=rows(r,x=>({name:x.name,members:x.approximate_member_count,online:x.approximate_presence_count}));
      break;
    }
    case 'notion':{
      headers['Notion-Version']='2025-09-03';
      const query=d.query===undefined?'':match(d.query,/^[^\x00-\x1f]{0,100}$/);
      const r=await post('https://api.notion.com/v1/search',{page_size:25,filter:{property:'object',value:'page'},...(query?{query}:{})});
      label='Notion · pages';
      result=rows(r.results,x=>{
        const title=Object.values(x.properties||{}).find(v=>v?.type==='title')?.title;
        return {title:Array.isArray(title)?title.map(t=>t?.plain_text).join(''):undefined,edited:x.last_edited_time};
      });
      break;
    }
    case 'wordpress':{
      const r=await get('https://public-api.wordpress.com/rest/v1.1/sites/'+validSite(resource)+'/posts/?number=25&status=publish&fields=title,date,like_count');
      label='WordPress.com · posts';
      result=rows(r.posts,x=>({title:x.title,date:x.date,likes:x.like_count}));
      break;
    }
    case 'shopify':{
      const host=match(resource,/^[a-z0-9][a-z0-9-]{0,58}\.myshopify\.com$/);
      delete headers.Authorization;
      headers['X-Shopify-Access-Token']=access;
      const r=await post('https://'+host+'/admin/api/2026-10/graphql.json',{query:'query LordProducts { products(first: 25) { nodes { title status vendor updatedAt } } }'});
      if(r.errors?.length)reject(502,'external_failed');
      label='Shopify · products';
      result=rows(r.data?.products?.nodes,x=>({title:x.title,status:x.status,vendor:x.vendor,updated:x.updatedAt}));
      break;
    }
    case 'woocommerce':{
      if(!stores(env).includes(resource))reject(403,'forbidden');
      headers.Authorization='Basic '+Buffer.from(grant.key+':'+access).toString('base64');
      const r=await get('https://'+resource+'/wp-json/wc/v3/products?per_page=25&_fields=name,price,stock_status');
      label='WooCommerce · products';
      result=rows(r,x=>({name:x.name,price:x.price,stock:x.stock_status}));
      break;
    }
    case 'analytics':{
      const id=number(d.resource);
      const r=await post('https://analyticsdata.googleapis.com/v1beta/properties/'+id+':runReport',{
        dateRanges:[{startDate:'7daysAgo',endDate:'yesterday'}],dimensions:[{name:'date'}],
        metrics:[{name:'activeUsers'},{name:'sessions'},{name:'screenPageViews'}],limit:'7'});
      label='Google Analytics · 7 days';
      result=rows(r.rows??[],x=>({date:x.dimensionValues?.[0]?.value,activeUsers:x.metricValues?.[0]?.value,
        sessions:x.metricValues?.[1]?.value,views:x.metricValues?.[2]?.value}));
      break;
    }
    case 'googleads':{
      const id=match(d.resource,/^\d{10}$/);
      if(!env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN)reject(503,'offline');
      headers['developer-token']=env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN;
      if(d.manager)headers['login-customer-id']=match(d.manager,/^\d{10}$/);
      const r=await post('https://googleads.googleapis.com/v26/customers/'+id+'/googleAds:search',{
        query:'SELECT campaign.name, customer.currency_code, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign WHERE segments.date DURING LAST_7_DAYS ORDER BY metrics.cost_micros DESC LIMIT 25'});
      label='Google Ads · 7 days';
      result=rows(r.results??[],x=>({campaign:x.campaign?.name,currency:x.customer?.currencyCode,impressions:x.metrics?.impressions,
        clicks:x.metrics?.clicks,costMicros:x.metrics?.costMicros}));
      break;
    }
    case 'metaads':{
      const r=await get('https://graph.facebook.com/v27.0/act_'+number(resource)+'/insights?level=campaign&date_preset=last_7d&limit=25&fields=campaign_name,account_currency,impressions,clicks,spend');
      label='Meta Ads · 7 days';
      result=rows(r.data,x=>({campaign:x.campaign_name,currency:x.account_currency,impressions:x.impressions,clicks:x.clicks,spend:x.spend}));
      break;
    }
    case 'admanager':{
      const r=await get('https://admanager.googleapis.com/v1/networks?pageSize=25');
      label='Ad Manager · networks';
      result=rows(r.networks??[],x=>({network:x.displayName,code:x.networkCode,timeZone:x.timeZone,currency:x.currencyCode}));
      break;
    }
    default:reject();
  }
  if(!result.length)return {empty:true};
  const safe=result.slice();
  while(safe.length&&Buffer.byteLength(JSON.stringify(safe,null,2))>23000)safe.pop();
  return {name:label+'.json',content:JSON.stringify(safe,null,2),partial:partial||safe.length<result.length||result.length>=25};
}
