import {createHmac,timingSafeEqual} from 'node:crypto';
const sign=(secret,side,payload)=>createHmac('sha256',secret).update('lord-eval-v1/'+side+'/'+JSON.stringify(payload)).digest('hex');
export function evaluationLink(db,secret){
  db.exec('CREATE TABLE IF NOT EXISTS evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT)');
  function accept({request,mac}){
    const {nonce,at,report}=request??{};
    if(!secret||!Number.isSafeInteger(at)||Math.abs(Date.now()-at)>60000||typeof nonce!=='string'||!/^[a-f0-9-]{36}$/.test(nonce)||
       typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(secret,'request',request))))return;
    if(report){
      const fields=['chat','agent','remaining','connected','removedChat','removedAgent','removedAccounts'];
      if(!fields.every(k=>Number.isSafeInteger(report[k])&&report[k]>=0))return;
      db.prepare('INSERT INTO evaluation_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,report=excluded.report WHERE excluded.at>evaluation_status.at')
        .run(at,JSON.stringify(Object.fromEntries(fields.map(k=>[k,report[k]]))));
    }
    const reply={nonce};
    return {reply,mac:sign(secret,'reply',reply)};
  }
  function status(){
    const row=db.prepare('SELECT at,report FROM evaluation_status WHERE id=1').get();
    return row?{at:row.at,...JSON.parse(row.report)}:null;
  }
  return {accept,status};
}
