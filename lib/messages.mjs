import {randomUUID} from 'node:crypto';
export function messaging(db){
  db.exec(`CREATE TABLE IF NOT EXISTS direct_messages(id TEXT PRIMARY KEY,sender TEXT NOT NULL REFERENCES users(id),recipient TEXT NOT NULL REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,request TEXT NOT NULL,UNIQUE(sender,request));
    CREATE INDEX IF NOT EXISTS dm_sent ON direct_messages(sender,recipient,created);
    CREATE INDEX IF NOT EXISTS dm_received ON direct_messages(recipient,sender,created);`);
  const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
  const peer=handle=>typeof handle==='string'&&db.prepare('SELECT id,handle FROM users WHERE handle=?').get(handle.toLowerCase());
  const blocked=(id,other)=>db.prepare('SELECT 1 FROM blocks WHERE (user=? AND target=?) OR (user=? AND target=?)').get(id,other,other,id);
  function inbox(u){
    return db.prepare(`WITH peers AS (SELECT CASE WHEN sender=$me THEN recipient ELSE sender END peer,max(created) updated
      FROM direct_messages WHERE sender=$me OR recipient=$me GROUP BY peer)
      SELECT u.handle,p.updated FROM peers p JOIN users u ON u.id=p.peer WHERE u.id NOT IN(SELECT target FROM blocks WHERE user=$me)
      ORDER BY p.updated DESC LIMIT 100`).all({me:u.id});
  }
  function thread(u,handle){
    const p=peer(handle);if(!p||p.id===u.id||blocked(u.id,p.id))fail(404,'not_found');
    return db.prepare(`SELECT s.handle,m.body,m.created FROM direct_messages m JOIN users s ON s.id=m.sender
      WHERE (m.sender=? AND m.recipient=?) OR (m.sender=? AND m.recipient=?) ORDER BY m.created DESC,m.rowid DESC LIMIT 100`).all(u.id,p.id,p.id,u.id).reverse();
  }
  function send(u,d){
    const p=peer(d.handle);
    if(!p||p.id===u.id||blocked(u.id,p.id))fail(404,'not_found');
    if(typeof d.body!=='string'||!d.body.trim()||d.body.length>2000||typeof d.request!=='string'||!/^[a-f0-9-]{36}$/.test(d.request))fail(400,'invalid');
    const previous=db.prepare('SELECT recipient,body FROM direct_messages WHERE sender=? AND request=?').get(u.id,d.request);
    if(previous&&(previous.recipient!==p.id||previous.body!==d.body.trim()))fail(409,'invalid');
    if(!previous)db.prepare('INSERT INTO direct_messages VALUES(?,?,?,?,?,?)').run(randomUUID(),u.id,p.id,d.body.trim(),Date.now(),d.request);
    return {ok:true};
  }
  return {inbox,thread,send};
}
