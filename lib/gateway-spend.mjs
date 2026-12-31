// One signed numeric snapshot. No API identifiers, headers or messages.
// Model names may only come from the prevalidated inventory. Never persist
// the raw telemetry payload, names or identifiers from historical sources.
export function setupGatewaySpend(db){
  db.exec('CREATE TABLE IF NOT EXISTS gateway_spend(id INTEGER PRIMARY KEY CHECK(id=1),at INTEGER NOT NULL,summary TEXT NOT NULL)');
}
function measure(x,fields){
  const out={};
  for(const f of fields.split(' ')){
    if(!Number.isSafeInteger(x[f])||x[f]<0||x[f]>20000)throw Error();
    out[f]=x[f];
  }
  return out;
}
function money(v,count){
  if(!count&&v===null)return null;
  if(!count||typeof v!=='string'||!/^\d{1,12}\.\d{10}$/.test(v))throw Error();
  return v;
}
function bill(x,source){
  if(x===null)return null;
  const y=measure(x,'count failed priced zeros provider estimate unpriced');
  if(y.count!==y.failed+y.priced+y.unpriced||y.provider+y.estimate!==y.priced||y.zeros>y.priced||
     source==='ledger'&&(y.zeros||y.provider))throw Error();
  y.usd=money(x.usd,y.priced);y.providerUSD=money(x.providerUSD,y.provider);
  if(y.provider&&BigInt(y.providerUSD.replace('.',''))>BigInt(y.usd.replace('.','')))throw Error();
  if(y.priced&&((y.zeros===y.priced)!==(Number(y.usd)===0)))throw Error();
  return y;
}
const units=v=>v===null?0n:BigInt(v.replace('.',''));
function breakdown(rows,labels,source,total){
  if(!Array.isArray(rows)||!rows.length||rows.length>17||!total)return;
  const seen=new Set(),result=[];
  let count=0,priced=0,zeros=0,providers=0,amount=0n,reported=0n;
  for(const x of rows){
    if(!Array.isArray(x)||x.length!==7)return;
    const [id,c,p,z,n,usd,providerUSD]=x;
    if(!Number.isSafeInteger(id)||!c)return;
    const name=id===-1?null:labels[id>=0?id:-2-id];
    if(id!==-1&&typeof name!=='string')return;
    const vendor=name?.split('/')[0]??null,model=id>=0?name.slice(name.indexOf('/')+1):null;
    const key=JSON.stringify([vendor,model]);
    if(seen.has(key))return;
    seen.add(key);
    const g=bill({count:c,failed:0,priced:p,zeros:z,provider:n,estimate:p-n,unpriced:c-p,usd,providerUSD},source);
    count+=g.count;priced+=p;zeros+=z;providers+=n;amount+=units(usd);reported+=units(providerUSD);
    result.push({vendor,model,success:c,priced:p,provider:n,usd,providerUSD});
  }
  if(count!==total.count-total.failed||priced!==total.priced||zeros!==total.zeros||providers!==total.provider||
    amount!==units(total.usd)||reported!==units(total.providerUSD))return;
  return result;
}
export function noteGatewaySpend(db,raw,at,labels=[]){
  try{
    if(!Number.isSafeInteger(at)||!Number.isSafeInteger(raw?.at)||raw.at>at||raw.at<at-60000||
       !Array.isArray(raw.months)||raw.months.length!==2)return;
    const d=new Date(raw.at);
    const months=raw.months.map((x,i)=>{
      const month=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+i-1,1)).toISOString().slice(0,7);
      if(month!==x.month)throw Error();
      const logs=x.logs===null?null:measure(x.logs,'count reported upstream linked chat');
      if(logs&&Object.values(logs).some(n=>n>logs.count))throw Error();
      const result={month,history:bill(x.history,'history'),ledger:bill(x.ledger,'ledger'),logs};
      for(const source of ['history','ledger']){
        try{
          const groups=breakdown(x[source]?.byModel,labels,source,result[source]);
          if(groups)result[source].byModel=groups;
        }catch{/* Reject an invalid optional split independently of the trusted source totals. */}
      }
      return result;
    });
    db.prepare(`INSERT INTO gateway_spend VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,summary=excluded.summary
      WHERE excluded.at>gateway_spend.at`).run(raw.at,JSON.stringify(months));
  }catch{/* Reject the snapshot independently of model evaluation. */}
}
export function readGatewaySpend(db,now){
  try{
    const row=db.prepare('SELECT at,summary FROM gateway_spend WHERE id=1 AND at BETWEEN ? AND ?').get(now-86400000,now);
    if(row)return {at:row.at,months:JSON.parse(row.summary)};
  }catch{}
  return null;
}
