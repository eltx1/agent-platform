import {createHash,createPublicKey,verify} from 'node:crypto';

const certificates='https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

function reject(status=401){
  throw Object.assign(Error('google_failed'),{status,code:'google_failed'});
}

function parse(part){
  try{return JSON.parse(Buffer.from(part,'base64url').toString('utf8'))}
  catch{reject()}
}

// Separate issuers and signing keys. A Firebase session is accepted only after
// a recent Google sign-in, never via password, custom token, or another IdP.
export function firebaseGoogle(db,project,fetchKeys){
  db.exec(`CREATE TABLE IF NOT EXISTS google_firebase_used (
    proof TEXT PRIMARY KEY, expires INTEGER NOT NULL
  ); CREATE INDEX IF NOT EXISTS google_firebase_expiry ON google_firebase_used(expires)`);
  let keys=new Map(),expires=0,refreshed=0,pending;
  async function refresh(){
    try {
      const response=await fetchKeys(certificates,{signal:AbortSignal.timeout(6000),redirect:'error'});
      if(!response.ok)reject(503);
      const next=new Map();
      for(const [kid,pem] of Object.entries(await response.json())){
        const key=createPublicKey(pem);
        if(key.asymmetricKeyType==='rsa')next.set(kid,key);
      }
      if(!next.size)reject(503);
      keys=next;
      refreshed=Date.now();
      const age=response.headers.get('cache-control')?.match(/max-age=(\d+)/i);
      expires=refreshed+1000*Math.min(86400,Number(age?.[1]??300));
    }catch{reject(503)}
  }

  return async credential=>{
    const {idToken,nonce}=credential;
    if(credential.provider!=='firebase-google'||typeof idToken!=='string'||idToken.length>12000||
       !/^[-\w]+\.[-\w]+\.[-\w]+$/.test(idToken))reject();
    const [header,payload,signature]=idToken.split('.');
    const h=parse(header);
    if(h?.alg!=='RS256'||typeof h.kid!=='string'||!h.kid)reject();
    if(Date.now()>=expires||(!keys.has(h.kid)&&Date.now()-refreshed>60000)){
      pending??=refresh().finally(()=>{pending=undefined});
      await pending;
    }
    const key=keys.get(h.kid);
    if(!key||!verify('RSA-SHA256',Buffer.from(header+'.'+payload),key,Buffer.from(signature,'base64url')))reject();
    const c=parse(payload),now=Math.floor(Date.now()/1000);
    const ids=c?.firebase?.identities?.['google.com'];
    if(c?.iss!=='https://securetoken.google.com/'+project||c.aud!==project||
       typeof c.sub!=='string'||!c.sub||c.sub.length>128||c.email_verified!==true||
       !Number.isInteger(c.exp)||c.exp<=now||!Number.isInteger(c.iat)||c.iat>now+5||c.iat>=c.exp||
       !Number.isInteger(c.auth_time)||c.auth_time>now+5||c.auth_time<now-120||c.auth_time>c.iat+5||
       c.firebase?.sign_in_provider!=='google.com'||c.firebase.tenant!==undefined||
       !Array.isArray(ids)||ids.length!==1||typeof ids[0]!=='string'||!ids[0]||ids[0].length>255)reject();

    // Firebase's ID token has no Lord nonce. Bind the browser challenge using
    // the existing proof/session and reject pre-challenge or reused auth events,
    // even after token refresh or when switching between login and linking.
    const sub=ids[0];
    const proof=createHash('sha256').update(JSON.stringify([sub,c.auth_time])).digest('hex');
    return {sub,nonce,consume(issuedAt){
      const time=Date.now();
      if(c.auth_time*1000<issuedAt-5000||c.exp*1000<=time)reject();
      db.prepare('DELETE FROM google_firebase_used WHERE expires<=?').run(time);
      if(!db.prepare('INSERT OR IGNORE INTO google_firebase_used VALUES(?,?)')
        .run(proof,(c.auth_time+130)*1000).changes)reject();
    }};
  };
}
