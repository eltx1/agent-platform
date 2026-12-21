import {firebaseGoogle} from './firebase-google.mjs';
import {createHash, createPublicKey, randomBytes, randomUUID, verify} from 'node:crypto';

function reject(status=401) {
  throw Object.assign(new Error('google_failed'), {status,code:'google_failed'});
}

function decode(part) {
  try { return JSON.parse(Buffer.from(part,'base64url').toString('utf8')); }
  catch { reject(); }
}

export function googleSignIn(db, clientId, fetchKeys=fetch, nativeClientIds=[],firebaseProject) {
  const verifyFirebase=firebaseProject&&firebaseGoogle(db,firebaseProject,fetchKeys);
  const presenters=new Set([clientId,...nativeClientIds.filter(Boolean)]);
  db.exec(`CREATE TABLE IF NOT EXISTS google_accounts(
    subject TEXT PRIMARY KEY, user TEXT UNIQUE NOT NULL REFERENCES users(id)
  ); CREATE TABLE IF NOT EXISTS google_link_challenges (
    session TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), nonce TEXT NOT NULL, expires INTEGER NOT NULL
  ); CREATE TABLE IF NOT EXISTS google_login_challenges (
    nonce TEXT PRIMARY KEY, proof TEXT NOT NULL, expires INTEGER NOT NULL
  ); CREATE INDEX IF NOT EXISTS google_login_expiry ON google_login_challenges(expires)`);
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
  async function verifiedClaims(credential) {
    if(!clientId)reject(503);
    if(verifyFirebase&&credential&&typeof credential==='object')return verifyFirebase(credential);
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
       claims.aud!==clientId || (claims.azp!==undefined && !presenters.has(claims.azp)) ||
       claims.email_verified!==true || !Number.isInteger(claims.exp)||claims.exp<=now ||
       !Number.isInteger(claims.iat)||claims.iat>now+60 ||
       typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255)reject();
    return claims;
  }

  function proof(verifier) {
    if(typeof verifier!=='string'||!/^[a-f0-9]{64}$/.test(verifier))reject();
    return createHash('sha256').update(verifier).digest('hex');
  }
  async function login(credential,verifier,createSession=id=>id,allowSignup=true) {
    const {sub,nonce,consume}=await verifiedClaims(credential);
    if(typeof nonce!=='string'||!/^login_[-\w]{43}$/.test(nonce))reject();
    const digest=proof(verifier);
    db.exec('BEGIN IMMEDIATE');
    try {
      const challenge=db.prepare('DELETE FROM google_login_challenges WHERE nonce=? AND proof=? AND expires>? RETURNING expires')
        .get(nonce,digest,Date.now());
      if(!challenge)reject();
      consume?.(challenge.expires-10*60000);
      const existing=db.prepare('SELECT user FROM google_accounts WHERE subject=?').get(sub);
      // A returning password member may have chosen Google before linking their account.
      if(!existing&&!allowSignup)throw Object.assign(Error('google_new'),{status:409,code:'google_new'});
      const id=existing?.user??randomUUID();
      if(!existing){
        // A random public handle avoids exposing an email or claiming an existing username.
        const handle='member_'+randomBytes(8).toString('hex');
        db.prepare('INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)').run(id,handle,'','');
        db.prepare('INSERT INTO google_accounts(subject,user) VALUES(?,?)').run(sub,id);
      }
      // A failed session insertion must leave neither a new account nor a used nonce.
      const result=createSession(id);
      db.exec('COMMIT');
      return result;
    } catch(error) {
      if(db.isTransaction)db.exec('ROLLBACK');
      throw error;
    }
  }
  // The verifier stays in the initiating page. Google receives only a distinct nonce.
  login.begin = verifier => {
    if(!clientId)reject(503);
    const digest=proof(verifier);
    const nonce='login_'+randomBytes(32).toString('base64url');
    const now=Date.now();
    db.prepare('DELETE FROM google_login_challenges WHERE expires<=?').run(now);
    db.prepare('INSERT INTO google_login_challenges VALUES(?,?,?)').run(nonce,digest,now+10*60000);
    return nonce;
  };
  login.status = user => Boolean(db.prepare('SELECT 1 FROM google_accounts WHERE user=?').get(user));
  login.beginLink = (user,session) => {
    if(!clientId)reject(503);
    if(login.status(user))reject(409);
    const nonce='link_'+randomBytes(32).toString('hex');
    db.prepare('DELETE FROM google_link_challenges WHERE expires<=?').run(Date.now());
    db.prepare('INSERT OR REPLACE INTO google_link_challenges(session,user,nonce,expires) VALUES(?,?,?,?)')
      .run(session,user,nonce,Date.now()+5*60000);
    return nonce;
  };
  login.completeLink = async (user,session,credential) => {
    // A linking credential is only valid for this short-lived, password-verified session.
    const {sub,nonce,consume}=await verifiedClaims(credential);
    if(typeof nonce!=='string'||!/^link_[a-f0-9]{64}$/.test(nonce))reject();
    db.exec('BEGIN IMMEDIATE');
    let linked=false;
    try {
      const now=Date.now();
      const current=db.prepare('SELECT 1 FROM sessions WHERE token=? AND user=? AND expires>?').get(session,user,now);
      const challenge=current&&db.prepare('DELETE FROM google_link_challenges WHERE session=? AND user=? AND nonce=? AND expires>? RETURNING expires')
        .get(session,user,nonce,now);
      if(challenge) {
        consume?.(challenge.expires-5*60000);
        // Never move a Google identity, replace one already linked, or merge accounts.
        linked=Boolean(db.prepare('INSERT OR IGNORE INTO google_accounts(subject,user) VALUES(?,?)').run(sub,user).changes);
        db.exec('COMMIT');
      } else {
        db.exec('ROLLBACK');
        reject();
      }
    } catch(error) {
      if(db.isTransaction)db.exec('ROLLBACK');
      throw error;
    }
    if(!linked)throw Object.assign(new Error('google_conflict'),{status:409,code:'google_conflict'});
  };
  return login;
}
