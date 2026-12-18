import {randomUUID} from 'node:crypto';

function reject(status,code){throw Object.assign(new Error(code),{status,code})}

// A report points to one existing output. No copies of prompts, sessions or attachments.
// An account request initiates manual review, never a cascading delete or a lockout.
export function userRequests(db,isAdmin){
  db.exec(`
    CREATE TABLE IF NOT EXISTS reply_flags(
      id TEXT PRIMARY KEY,
      work TEXT UNIQUE NOT NULL REFERENCES work(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, reviewed INTEGER
    );
    CREATE INDEX IF NOT EXISTS reply_flags_open ON reply_flags(created) WHERE reviewed IS NULL;
    CREATE TABLE IF NOT EXISTS erasure_requests(
      id TEXT PRIMARY KEY, user TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, acknowledged INTEGER
    );
    CREATE INDEX IF NOT EXISTS erasure_queue ON erasure_requests(acknowledged,created);
  `);
  function member(user){if(!user?.id)reject(401,'login')}
  function admin(user){if(!isAdmin(user))reject(403,'forbidden')}
  function submitFlag(user,{id}){
    member(user);
    if(typeof id!=='string'||id.length>64)reject(400,'invalid');
    const ok=db.prepare(`SELECT 1 FROM work w WHERE id=? AND w.user=? AND length(w.result)>0
      AND (mode='reply' OR (mode='agent' AND EXISTS(
        SELECT 1 FROM agent_jobs j WHERE j.id=w.id AND j.owner=w.user AND j.state='complete')))`).get(id,user.id);
    if(!ok)reject(404,'not_found');
    db.prepare('INSERT INTO reply_flags(id,work,created) VALUES(?,?,?) ON CONFLICT(work) DO NOTHING')
      .run(randomUUID(),id,Date.now());
    return {ok:true};
  }
  function status(user){
    member(user);
    const row=db.prepare('SELECT created,acknowledged FROM erasure_requests WHERE user=?').get(user.id);
    return {handle:user.handle,requested:row?.created??null,acknowledged:row?.acknowledged??null};
  }
  function deletion(user,{confirmHandle}){
    member(user);
    if(confirmHandle!==user.handle)reject(400,'invalid');
    db.prepare('INSERT INTO erasure_requests(id,user,created) VALUES(?,?,?) ON CONFLICT(user) DO NOTHING')
      .run(randomUUID(),user.id,Date.now());
    return status(user);
  }
  function queue(user){
    admin(user);
    return {
      reports:db.prepare(`SELECT f.id,f.created,w.mode FROM reply_flags f JOIN work w ON w.id=f.work
        WHERE f.reviewed IS NULL ORDER BY f.created,f.id LIMIT 50`).all(),
      requests:db.prepare(`SELECT e.id,e.created,e.acknowledged,u.handle FROM erasure_requests e JOIN users u ON u.id=e.user
        ORDER BY e.acknowledged IS NOT NULL,e.created,e.id LIMIT 100`).all()
    };
  }
  function review(user,{action,id}){
    admin(user);
    if(typeof id!=='string'||id.length!==36||!['read','review','acknowledge'].includes(action))reject(400,'invalid');
    const now=Date.now();
    db.exec('BEGIN IMMEDIATE');
    try{
      let result={ok:true};
      if(action==='read'){
        const row=db.prepare(`SELECT w.result FROM reply_flags f JOIN work w ON w.id=f.work
          WHERE f.id=? AND f.reviewed IS NULL`).get(id);
        if(!row)reject(404,'not_found');
        result={result:row.result};
      }else{
        const stmt=action==='review'
          ? 'UPDATE reply_flags SET reviewed=? WHERE id=? AND reviewed IS NULL'
          : 'UPDATE erasure_requests SET acknowledged=? WHERE id=? AND acknowledged IS NULL';
        if(!db.prepare(stmt).run(now,id).changes)reject(409,'stale');
      }
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)')
        .run(user.id,action==='acknowledge'?'erasure-start':'flag-'+action,id,now);
      db.exec('COMMIT');
      return result;
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  return {submitFlag,status,deletion,queue,review};
}
