// Closed pilot credits. No payment provider, blockchain or redemption.
import { randomUUID } from 'node:crypto';
export function wallet(db){
  const enabled=process.env.DEMO_WALLET==='1';
  db.exec(`CREATE TABLE IF NOT EXISTS demo_transfers(
    id TEXT PRIMARY KEY, sender TEXT REFERENCES users(id), recipient TEXT NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL CHECK(amount>0), request TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(sender,request));
    CREATE UNIQUE INDEX IF NOT EXISTS demo_grant ON demo_transfers(recipient) WHERE sender IS NULL;
    CREATE INDEX IF NOT EXISTS demo_recipient ON demo_transfers(recipient,created)`);
  function balance(id){
    return db.prepare('SELECT coalesce(sum(CASE WHEN recipient=? THEN amount ELSE -amount END),0) amount FROM demo_transfers WHERE recipient=? OR sender=?').get(id,id,id).amount;
  }
  function grant(id){db.prepare("INSERT OR IGNORE INTO demo_transfers VALUES(?,NULL,?,100,'pilot',?)").run(randomUUID(),id,Date.now());}
  function reject(status,code){throw Object.assign(new Error(code),{status,code});}
  function get(user){
    if(!enabled)reject(404,'not_found');
    if(!user)reject(401,'login');
    grant(user.id);
    return {balance:balance(user.id),history:db.prepare(`SELECT x.id,x.created,x.amount,s.handle sender,r.handle recipient
      FROM demo_transfers x LEFT JOIN users s ON s.id=x.sender JOIN users r ON r.id=x.recipient
      WHERE x.sender=? OR x.recipient=? ORDER BY x.created DESC,x.rowid DESC LIMIT 30`).all(user.id,user.id)};
  }
  function send(u,d){
    if(!enabled)reject(404,'not_found');
    if(!Number.isSafeInteger(d.amount)||d.amount<=0||d.amount>1000000||typeof d.handle!=='string'||typeof d.request!=='string'||!/^[a-f0-9-]{36}$/.test(d.request))reject(400,'invalid');
    const target=db.prepare('SELECT id FROM users WHERE handle=?').get(d.handle.toLowerCase());
    if(!target||target.id===u.id)reject(400,'invalid');
    db.exec('BEGIN IMMEDIATE');
    try{
      const previous=db.prepare('SELECT * FROM demo_transfers WHERE sender=? AND request=?').get(u.id,d.request);
      if(previous && (previous.recipient!==target.id||previous.amount!==d.amount))reject(409,'invalid');
      if(!previous){
        grant(u.id);
        if(balance(u.id)<d.amount)reject(409,'balance');
        db.prepare('INSERT INTO demo_transfers VALUES(?,?,?,?,?,?)').run(randomUUID(),u.id,target.id,d.amount,d.request,Date.now());
      }
      db.exec('COMMIT');return {ok:true};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  return {enabled,get,send};
}
