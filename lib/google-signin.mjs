import {createPublicKey, randomBytes, randomUUID, verify} from 'node:crypto';

function reject(status=401) {
  throw Object.assign(new Error('google_failed'), {status,code:'google_failed'});
}

function decode(part) {
  try { return JSON.parse(Buffer.from(part,'base64url').toString('utf8')); }
  catch { reject(); }
}

export function googleSignIn(db, clientId, fetchKeys=fetch) {
  db.exec(`CREATE TABLE IF NOT EXISTS google_accounts(
    subject TEXT PRIMARY KEY, user TEXT UNIQUE NOT NULL REFERENCES users(id)
  )`);
  let keys=[], expires=0, refreshed=0, pending;
  async function refresh() {
    try {
      const response=await fetchKeys('https://www.googleapis.com/oauth2/v3/certs',{signal:AbortSignal.timeout(6000)});
      if(!response.ok)reject(503);
      const body=await response.json();
      if(!Array.isArray(body.keys))reject(503);
      const maxAge=response.headers.get('cache-control')?.match(/max-age=(\d+)/i);
      keys=body.keys.filter(k=>k.kty==='RSA' && k.alg==='RS256' && k.use==='sig');
      refreshed=Date.now();
      expires=refreshed+1000*Math.min(86400,Number(maxAge?.[1]??300));
    } catch { reject(503); }
  }
  async function subject(credential) {
    if(!clientId)reject(503);
    if(typeof credential!=='string'||credential.length>12000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(credential))reject();
    const [head,body,signature]=credential.split('.');
    const header=decode(head);
    if(header?.alg!=='RS256'||typeof header.kid!=='string')reject();
    const matches=k=>k.kid===header.kid;
    if(Date.now()>=expires||(!keys.some(matches)&&Date.now()-refreshed>60000)){
      pending??=refresh().finally(()=>{pending=undefined;});
      await pending;
    }
    const key=keys.find(matches);
    if(!key || !verify('RSA-SHA256',Buffer.from(head+'.'+body),
      createPublicKey({key,format:'jwk'}),Buffer.from(signature,'base64url')))reject();
    const claims=decode(body);
    const now=Math.floor(Date.now()/1000);
    if(!['accounts.google.com','https://accounts.google.com'].includes(claims?.iss) ||
       claims.aud!==clientId || (claims.azp!==undefined && claims.azp!==clientId) ||
       !Number.isInteger(claims.exp)||claims.exp<=now ||
       !Number.isInteger(claims.iat)||claims.iat>now+60 ||
       typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255)reject();
    return claims.sub;
  }

  return async credential=>{
    const sub=await subject(credential);
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing=db.prepare('SELECT user FROM google_accounts WHERE subject=?').get(sub);
      const id=existing?.user??randomUUID();
      if(!existing){
        // A random public handle avoids exposing an email or claiming an existing username.
        const handle='member_'+randomBytes(8).toString('hex');
        db.prepare('INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)').run(id,handle,'','');
        db.prepare('INSERT INTO google_accounts(subject,user) VALUES(?,?)').run(sub,id);
      }
      db.exec('COMMIT');
      return id;
    } catch(error) {db.exec('ROLLBACK');throw error;}
  };
}
