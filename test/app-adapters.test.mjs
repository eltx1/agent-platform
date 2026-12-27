import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readApp,tokenGrant,appProviders,registration} from '../lib/app-connections.mjs';

// All providers use a synthetic transport. Never require a live account.
const access='fixture-only-access',device={access};
const env={LORD_WOO_SITES:'books.example, Tea.Example ',LORD_GOOGLE_ADS_DEVELOPER_TOKEN:'fixture-only-developer-token'};
const woo={key:'ck_'+'1'.repeat(40),access:'cs_'+'2'.repeat(40),resource:'tea.example'};
const shop={access,resource:'sample-store.myshopify.com'};
const wordpress={access,resource:'editor.example'};
const meta={access,resource:'12345678'};
const consent=grant=>({...grant,consent:true});
const hidden='private-field-do-not-copy';
const when='2026-12-28T11:00:00Z';
const fixtures={
  calendar:{
    endpoint:'www.googleapis.com/calendar/v3/calendars/primary/events',
    response:{items:[{summary:'Team',start:{dateTime:when},end:{date:'2026-12-29'},status:'confirmed',attendees:[hidden]}]},
    expected:{event:'Team',start:when,end:'2026-12-29',status:'confirmed'},
    check({params}){
      assert.equal(params.get('singleEvents'),'true');
      assert.equal(params.get('orderBy'),'startTime');
      assert.equal(params.get('maxResults'),'25');
      assert.equal(Date.parse(params.get('timeMax'))-Date.parse(params.get('timeMin')),7*86400000);
      assert.doesNotMatch(params.get('fields'),/attendees|description/);
    }
  },
  onedrive:{
    endpoint:'graph.microsoft.com/v1.0/me/drive/root/children',
    response:{value:[{name:'Projects',size:42,lastModifiedDateTime:when,folder:{childCount:0},'@microsoft.graph.downloadUrl':hidden}]},
    expected:{name:'Projects',bytes:42,modified:when,children:0},
    check({params}){assert.equal(params.get('$select'),'name,size,lastModifiedDateTime,folder')}
  },
  discord:{
    endpoint:'discord.com/api/v10/users/@me/guilds',
    response:[{name:'Server',id:hidden,approximate_member_count:8,approximate_presence_count:0,permissions:hidden}],
    expected:{name:'Server',members:8,online:0},
    check({params}){assert.equal(params.get('with_counts'),'true')}
  },
  notion:{
    endpoint:'api.notion.com/v1/search',data:{query:'خطة'},method:'POST',
    response:{results:[{properties:{Other:{type:'url',url:hidden},Name:{type:'title',title:[{plain_text:'Q1 '},{plain_text:'plan'}]}},
      last_edited_time:when,created_by:hidden}]},
    expected:{title:'Q1 plan',edited:when},
    check({body,headers}){
      assert.deepEqual(body,{query:'خطة',filter:{property:'object',value:'page'},page_size:25});
      assert.match(headers['Notion-Version'],/^\d{4}-\d{2}-\d{2}$/);
    }
  },
  wordpress:{
    endpoint:'public-api.wordpress.com/rest/v1.1/sites/editor.example/posts/',grant:wordpress,
    response:{posts:[{title:'News',date:when,content:hidden,like_count:0}]},
    expected:{title:'News',date:when,likes:0},
    check({params}){assert.equal(params.get('status'),'publish');assert.equal(params.get('fields'),'title,date,like_count')}
  },
  shopify:{
    endpoint:'sample-store.myshopify.com/admin/api/2026-10/graphql.json',grant:shop,method:'POST',
    response:{data:{products:{nodes:[{title:'Book',status:'ACTIVE',vendor:'Print',updatedAt:when,bodyHtml:hidden}]}}},
    expected:{title:'Book',status:'ACTIVE',vendor:'Print',updated:when},
    check({body,headers}){
      assert.match(body.query,/^query .*products\(first: 25\)/);
      assert.doesNotMatch(body.query,/mutation|customers|orders/);
      assert.equal(headers['X-Shopify-Access-Token'],access);
      assert.equal(headers.Authorization,undefined);
    }
  },
  woocommerce:{
    endpoint:'tea.example/wp-json/wc/v3/products',grant:woo,
    response:[{name:'Tea',price:'15.00',stock_status:'instock',meta_data:hidden}],
    expected:{name:'Tea',price:'15.00',stock:'instock'},
    check({params,headers}){
      assert.equal(headers.Authorization,'Basic '+Buffer.from(woo.key+':'+woo.access).toString('base64'));
      assert.equal(params.get('_fields'),'name,price,stock_status');
    }
  },
  analytics:{
    endpoint:'analyticsdata.googleapis.com/v1beta/properties/1234:runReport',data:{resource:'1234'},method:'POST',
    response:{rows:[{dimensionValues:[{value:'20261220'}],metricValues:['14','21','36',hidden].map(value=>({value}))}]},
    expected:{date:'20261220',activeUsers:'14',sessions:'21',views:'36'},
    check({body}){
      assert.deepEqual(body.dateRanges,[{startDate:'7daysAgo',endDate:'yesterday'}]);
      assert.deepEqual(body.metrics.map(m=>m.name),['activeUsers','sessions','screenPageViews']);
    }
  },
  googleads:{
    endpoint:'googleads.googleapis.com/v26/customers/1234567890/googleAds:search',method:'POST',
    data:{resource:'1234567890',manager:'0987654321'},
    response:{results:[{campaign:{name:'Winter',resourceName:hidden},customer:{currencyCode:'EGP'},
      metrics:{impressions:'1234',clicks:'4',costMicros:'9007199254740993'}}]},
    expected:{campaign:'Winter',currency:'EGP',impressions:'1234',clicks:'4',costMicros:'9007199254740993'},
    check({body,headers}){
      assert.equal(headers['developer-token'],env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN);
      assert.equal(headers['login-customer-id'],'0987654321');
      assert.match(body.query,/^SELECT .* FROM campaign .*LAST_7_DAYS .* LIMIT 25$/);
    }
  },
  metaads:{
    endpoint:'graph.facebook.com/v27.0/act_12345678/insights',grant:meta,
    response:{data:[{campaign_name:'Retail',account_currency:'EGP',impressions:'17',clicks:'1',spend:'3.05',campaign_id:hidden}]},
    expected:{campaign:'Retail',currency:'EGP',impressions:'17',clicks:'1',spend:'3.05'},
    check({params}){assert.equal(params.get('level'),'campaign');assert.equal(params.get('date_preset'),'last_7d')}
  },
  admanager:{
    endpoint:'admanager.googleapis.com/v1/networks',
    response:{networks:[{displayName:'News',networkCode:'122',timeZone:'Africa/Cairo',currencyCode:'EGP',name:hidden}]},
    expected:{network:'News',code:'122',timeZone:'Africa/Cairo',currency:'EGP'},
    check({params}){assert.equal(params.get('pageSize'),'25')}
  }
};

for(const [provider,f] of Object.entries(fixtures))test(provider+' uses one fixed read and returns only projected fields',async()=>{
  let sent=0;
  const grant=f.grant??device;
  const result=await readApp(provider,f.data??{},grant,{env,send:async(raw,options)=>{
    sent++;
    const url=new URL(raw);
    assert.equal(url.protocol,'https:');
    assert.equal(url.host+url.pathname,f.endpoint);
    assert.equal(options.method??'GET',f.method??'GET');
    assert.equal(options.headers.Accept,'application/json');
    if(!['shopify','woocommerce'].includes(provider))assert.equal(options.headers.Authorization,'Bearer '+grant.access);
    if(!f.method)assert.equal(options.body,undefined);
    const body=options.body?JSON.parse(options.body):null;
    f.check({body,headers:options.headers,params:url.searchParams});
    for(const secret of [grant.access,grant.key,env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN].filter(Boolean)){
      assert.equal(raw.includes(secret),false);
      assert.equal(options.body?.includes(secret)??false,false);
    }
    return f.response;
  }});
  assert.equal(sent,1);
  assert.match(result.name,/\.json$/);
  assert.equal(result.partial,false);
  assert.deepEqual(JSON.parse(result.content),[f.expected]);
  assert.equal(result.content.includes(hidden),false);
});

test('each app adapter has a fixture, token providers require consent and retain only their fields',()=>{
  assert.deepEqual(Object.keys(fixtures).sort(),[...appProviders].sort());
  assert.equal(registration('googleads',{}).disabled,true);
  assert.equal(registration('woocommerce',{LORD_WOO_SITES:'not a host'}).disabled,true);
  for(const [p,data] of Object.entries({wordpress,notion:device,woocommerce:woo,shopify:shop,metaads:meta})){
    assert.deepEqual(tokenGrant(p,consent(data),env),data);
    for(const consent of [false,undefined,'true',1])assert.throws(()=>tokenGrant(p,{...data,consent},env),/invalid/);
    for(const access of [null,'short','line\nbreaks here','x'.repeat(4097)])assert.throws(()=>tokenGrant(p,consent({...data,access}),env),/invalid/);
  }
  assert.throws(()=>tokenGrant('calendar',consent(device),env),/invalid/);
  for(const [provider,data] of [['wordpress',{access,resource:'editor.example/posts'}],['shopify',{access,resource:'store.example'}],
    ['metaads',{access,resource:'123-4'}],['woocommerce',{...woo,key:'ck_wrong'}],['woocommerce',{...woo,resource:'other.example'}]])
    assert.throws(()=>tokenGrant(provider,consent(data),env),/invalid/);
});

test('missing entitlements, revoked store configuration and invalid resource selections fail before transport',async()=>{
  let sent=0;
  for(const [p,data,grant,config,pattern] of [
    ['woocommerce',{},woo,{},/forbidden/],['googleads',{resource:'1234567890'},device,{},/offline/],
    ['googleads',{resource:'1234567890',manager:'123'},device,env,/invalid/],
    ['analytics',{resource:'-4'},device,env,/invalid/],['notion',{query:'a'.repeat(101)},device,env,/invalid/],
    ['notion',{query:'line\nbreak'},device,env,/invalid/],['unknown',{},device,env,/invalid/]
  ])await assert.rejects(readApp(p,data,grant,{env:config,send:async()=>{sent++}}),pattern);
  assert.equal(sent,0);
});

test('projections reject malformed rows, provider errors and accidental credential echoes',async()=>{
  const run=(p,payload)=>readApp(p,fixtures[p].data??{},fixtures[p].grant??device,{env,send:async()=>payload});
  assert.deepEqual(await run('calendar',{items:[]}),{empty:true});
  assert.deepEqual(await run('notion',{results:[]}),{empty:true});
  for(const [p,payload] of [
    ['shopify',{...fixtures.shopify.response,errors:[{message:hidden}]}],['notion',{results:'wrong'}],
    ['discord',[null]],['onedrive',{value:[{name:{text:'wrong'}}]}],['wordpress',{posts:[{title:access}]}],
    ['woocommerce',[{name:woo.key}]],['woocommerce',[{name:woo.access}]],
    ['googleads',{results:[{campaign:{name:env.LORD_GOOGLE_ADS_DEVELOPER_TOKEN}}]}]
  ])await assert.rejects(run(p,payload),/external_failed/);
});

test('large provider results respect row, text and byte limits and mark partial data',async()=>{
  const run=items=>readApp('calendar',{},device,{env,send:async()=>({items})});
  const many=await run(Array.from({length:30},(_,i)=>({summary:'event '+i})));
  assert.equal(many.partial,true);
  assert.equal(JSON.parse(many.content).length,25);
  const limited=await run(Array.from({length:25},()=>({summary:'ت'.repeat(700)+'\n'})));
  assert.equal(limited.partial,true);
  assert.ok(Buffer.byteLength(limited.content)<=23000);
  assert.ok(JSON.parse(limited.content).length<25);
  assert.equal(JSON.parse(limited.content)[0].event.length,500);
  const plain=await run([{summary:'hello\u202Eworld\n!'}]);
  assert.deepEqual(JSON.parse(plain.content),[{event:'hello world !'}]);
});

test('provider pagination is disclosed without following links or exposing continuation tokens',async()=>{
  for(const [p,continuation] of [
    ['notion',{has_more:true,next_cursor:hidden}],['admanager',{nextPageToken:hidden}],
    ['onedrive',{'@odata.nextLink':hidden}],['metaads',{paging:{next:hidden}}]
  ]){
    let calls=0;
    const f=fixtures[p];
    const snapshot=await readApp(p,f.data??{},f.grant??device,{env,send:async()=>{calls++;return {...f.response,...continuation}}});
    assert.equal(calls,1);
    assert.equal(snapshot.partial,true);
    assert.deepEqual(JSON.parse(snapshot.content),[f.expected]);
  }
});

test('provider errors, inserted Basic headers and tokens straddling character limits cannot become a preview',async()=>{
  const header='Basic '+Buffer.from(woo.key+':'+woo.access).toString('base64');
  for(const [provider,response] of [
    ['calendar',null],['analytics',{error:{message:hidden}}],['woocommerce',[{name:header}]],
    ['onedrive',{value:[{name:'x'.repeat(492)+access}]}]
  ]){
    const f=fixtures[provider];
    await assert.rejects(readApp(provider,f.data??{},f.grant??device,{env,send:async()=>response}),/external_failed/);
  }
});
