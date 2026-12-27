import {createHmac,timingSafeEqual} from 'node:crypto';
const sign=(secret,side,payload)=>createHmac('sha256',secret).update('lord-eval-v1/'+side+'/'+JSON.stringify(payload)).digest('hex');
export function evaluationLink(db,secret,scores=()=>[],ingest=()=>{}){
  db.exec('CREATE TABLE IF NOT EXISTS evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT)');
  function accept({request,mac}){
    const {nonce,at,report}=request??{};
    if(!secret||!Number.isSafeInteger(at)||Math.abs(Date.now()-at)>60000||typeof nonce!=='string'||!/^[a-f0-9-]{36}$/.test(nonce)||
       typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(secret,'request',request))))return;
    if(report){
      const fields=['chat','agent','remaining','connected','removedChat','removedAgent','removedAccounts'];
      if(!fields.every(k=>Number.isSafeInteger(report[k])&&report[k]>=0))return;
      const benchmarks=[];
      for(const row of Array.isArray(report.benchmarks)?report.benchmarks.slice(0,96):[]){
        if(typeof row?.model!=='string'||!/^[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model))continue;
        const grades={},retries={};
        for(const task of ['simple','reasoning','coding','browser','document','json','review','summary','light']){
          const g=row.grades?.[task];
          if(!Array.isArray(g)||g.length!==3||!Number.isInteger(g[1])||g[1]<0||g[1]>3||
              !(g[1]===0?g[0]===null:Number.isInteger(g[0])&&g[0]>=0&&g[0]<=100)||![0,1].includes(g[2]))continue;
          const reason=row.retries?.[task];
          if(typeof reason==='string'&&/^(?:http-\d{3}|timeout|transport|identity|not-provisioned|unverified)$/.test(reason))retries[task]=reason;
          grades[task]=g;
        }
        benchmarks.push({model:row.model,...(Object.keys(retries).length?{retries}:{}),agent:row.agent===true,chat:row.chat===true,grades});
      }
      const facts={};
      for(const k of ['logged','identified','history','usage']){
        const n=report.evidence?.facts?.[k];
        if(Number.isInteger(n)&&n>=0&&n<=1024)facts[k]=n;
      }
      if(report.evidence)try{ingest(report.evidence,benchmarks)}catch{}
      db.prepare('INSERT INTO evaluation_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,report=excluded.report WHERE excluded.at>evaluation_status.at')
        .run(at,JSON.stringify({...Object.fromEntries(fields.map(k=>[k,report[k]])),benchmarks,...(Object.keys(facts).length?{facts}:{})}));
    }
    let feedback=[];
    if(report)try{feedback=scores()}catch{}
    const reply={nonce,feedback};
    return {reply,mac:sign(secret,'reply',reply)};
  }
  function status(){
    const row=db.prepare('SELECT at,report FROM evaluation_status WHERE id=1').get();
    return row?{at:row.at,...JSON.parse(row.report)}:null;
  }
  return {accept,status};
}
