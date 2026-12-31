import {createHash} from 'node:crypto';

// The client self-reports its route. A web view, successful callback or listener
// rating cannot establish hardware identity, accent or microphone acoustics.
const routes=['android-bridge','ios-bridge','android-web','ios-web','browser'];
const keys=['mic','heard','listenMs','words','errors','phrases',
  'device','devicePlayed','deviceRated','deviceClear','deviceMs',
  'server','serverPlayed','serverRated','serverClear','serverMs'];
const columns=keys.map(k=>k+' INTEGER NOT NULL').join(',');
const increments=keys.map(k=>k+'='+k+'+excluded.'+k).join(',');
const oneDay=86400000;
const digest=s=>createHash('sha256').update(s).digest('hex');
const invalid=()=>{throw Object.assign(Error('invalid'),{status:400,code:'invalid'})};
const shape=(d,expected)=>d&&typeof d==='object'&&!Array.isArray(d)&&
  Object.keys(d).length===expected.length&&expected.every(k=>Object.hasOwn(d,k));

export function setupSpeechFeedback(db,now=Date.now()){
  // Only per-day totals and short-lived duplicate suppression digests. No
  // user/session keys, raw nonces, user agents, audio, transcripts or phrases.
  db.exec(`CREATE TABLE IF NOT EXISTS speech_totals(
    day INTEGER NOT NULL,route TEXT NOT NULL,reports INTEGER NOT NULL,${columns},PRIMARY KEY(day,route));
    CREATE TABLE IF NOT EXISTS speech_dedupe(ticket TEXT PRIMARY KEY,day INTEGER NOT NULL,proof TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS speech_retention ON speech_dedupe(day);
    CREATE TRIGGER IF NOT EXISTS trim_speech AFTER INSERT ON speech_dedupe BEGIN
      DELETE FROM speech_totals WHERE day<NEW.day-6;
      DELETE FROM speech_dedupe WHERE day<NEW.day-6;
    END;`);
  const floor=Math.floor(now/oneDay)-6;
  db.prepare('DELETE FROM speech_totals WHERE day<?').run(floor);
  db.prepare('DELETE FROM speech_dedupe WHERE day<?').run(floor);
}

export function shareSpeechFeedback(db,payload,now=Date.now()){
  const today=Math.floor(now/oneDay);
  if(!shape(payload,['version','locale','route','approved','nonce','day','metrics'])||
    payload.version!==2||payload.locale!=='ar-EG'||!routes.includes(payload.route)||payload.approved!==true||
    typeof payload.nonce!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(payload.nonce)||
    !Number.isSafeInteger(payload.day)||Math.abs(today-payload.day)>1||!shape(payload.metrics,keys))invalid();
  const {route,nonce,metrics:m}=payload;
  if(!keys.every(k=>Number.isSafeInteger(m[k])&&m[k]>=0))invalid();
  const attempts=m.mic+m.device+m.server;
  if(attempts<1||attempts>256||m.heard>m.mic||m.phrases>Math.min(m.heard,4)||
    m.listenMs>m.mic*300000||m.words<m.heard||m.words>m.heard*100||m.errors>m.heard*1000)invalid();
  for(const k of ['device','server']){
    if(m[k+'Played']>m[k]||m[k+'Rated']>Math.min(m[k+'Played'],4)||
      m[k+'Clear']>m[k+'Rated']||m[k+'Ms']>m[k]*300000)invalid();
  }
  const values=keys.map(k=>m[k]);
  const ticket=digest(nonce),proof=digest(JSON.stringify([nonce,payload.day,route,values]));
  db.exec('SAVEPOINT speech_feedback');
  try{
    const inserted=db.prepare('INSERT OR IGNORE INTO speech_dedupe VALUES(?,?,?)').run(ticket,today,proof).changes;
    if(!inserted){
      if(db.prepare('SELECT proof FROM speech_dedupe WHERE ticket=?').get(ticket)?.proof!==proof)
        throw Object.assign(Error('conflict'),{status:409,code:'conflict'});
    }else{
      db.prepare(`INSERT INTO speech_totals(day,route,reports,${keys.join(',')})
        VALUES(?,?,1,${keys.map(()=>'?').join(',')})
        ON CONFLICT(day,route) DO UPDATE SET reports=reports+1,${increments}`).run(today,route,...values);
    }
    db.exec('RELEASE speech_feedback');
    return {ok:true};
  }catch(e){db.exec('ROLLBACK TO speech_feedback; RELEASE speech_feedback');throw e}
}

// Read-only operator snapshot. Never mix device ratings and server voices.
export function reportedVoice(db,now){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='speech_totals'").get())return null;
  const today=Math.floor(now/oneDay);
  const rows=db.prepare(`SELECT route,sum(reports) reports,${keys.map(k=>'sum('+k+') '+k).join(',')}
    FROM speech_totals WHERE day BETWEEN ? AND ? AND route IN (${routes.map(()=>'?').join(',')})
    GROUP BY route`).all(today-6,today,...routes);
  return Object.fromEntries(routes.map(route=>{
    const row=rows.find(r=>r.route===route);
    return [route,row?Object.fromEntries(['reports',...keys].map(k=>[k,row[k]])):null];
  }));
}
