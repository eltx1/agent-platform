import {randomUUID} from 'node:crypto';

export function messaging(db){
  db.exec(`CREATE TABLE IF NOT EXISTS direct_messages(id TEXT PRIMARY KEY,sender TEXT NOT NULL REFERENCES users(id),recipient TEXT NOT NULL REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,request TEXT NOT NULL,UNIQUE(sender,request));
    CREATE INDEX IF NOT EXISTS dm_sent ON direct_messages(sender,recipient,created);
    CREATE INDEX IF NOT EXISTS dm_received ON direct_messages(recipient,sender,created);
    CREATE TABLE IF NOT EXISTS dm_reads(reader TEXT NOT NULL REFERENCES users(id),peer TEXT NOT NULL REFERENCES users(id),through TEXT NOT NULL REFERENCES direct_messages(id),PRIMARY KEY(reader,peer));`);
  const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
  function participant(user,handle){
    const other=typeof handle==='string' && db.prepare(`SELECT id,handle FROM users WHERE handle=? AND id<>?
      AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user=? AND target=users.id) OR (user=users.id AND target=?))`).get(handle.toLowerCase(),user.id,user.id,user.id);
    if(!other)fail(404,'not_found');
    return other;
  }
  function inbox(u){
    return db.prepare(`WITH mine AS (
      SELECT recipient peer,body,created,rowid n,0 incoming FROM direct_messages WHERE sender=$me
      UNION ALL SELECT sender,body,created,rowid,1 FROM direct_messages WHERE recipient=$me
    ), summary AS (
      SELECT m.*,row_number() OVER (PARTITION BY m.peer ORDER BY m.n DESC) rank,
        sum(CASE WHEN m.incoming=1 AND m.n>coalesce(mark.rowid,0) THEN 1 ELSE 0 END) OVER (PARTITION BY m.peer) unread
      FROM mine m LEFT JOIN dm_reads r ON r.reader=$me AND r.peer=m.peer
      LEFT JOIN direct_messages mark ON mark.id=r.through
      WHERE NOT EXISTS(SELECT 1 FROM blocks WHERE (user=$me AND target=m.peer) OR (user=m.peer AND target=$me))
    ) SELECT u.handle,s.created updated,substr(s.body,1,140) preview,s.incoming,s.unread
      FROM summary s JOIN users u ON u.id=s.peer WHERE rank=1 ORDER BY s.n DESC LIMIT 100`).all({me:u.id});
  }
  const pair='((m.sender=$me AND m.recipient=$other) OR (m.sender=$other AND m.recipient=$me))';
  function page(user,other,params,size){
    const before=params.get('before'),after=params.get('after');
    if(before!==null && after!==null)fail(400,'invalid');
    const cursor=before??after;
    let boundary='';
    const args={me:user.id,other:other.id,size:size+1};
    if(cursor!==null){
      const marker=db.prepare(`SELECT m.rowid n FROM direct_messages m WHERE m.id=$id AND ${pair}`).get({me:user.id,other:other.id,id:cursor});
      if(!marker)fail(404,'not_found');
      args.n=marker.n;boundary=after!==null?'AND m.rowid>$n':'AND m.rowid<$n';
    }
    const receipt=db.prepare(`SELECT m.id,m.rowid n FROM dm_reads r JOIN direct_messages m ON m.id=r.through WHERE r.reader=? AND r.peer=?`).get(other.id,user.id);
    const rows=db.prepare(`SELECT m.id,s.handle,m.body,m.created,(m.sender=$me AND m.rowid<=$seen) AS seen
      FROM direct_messages m JOIN users s ON s.id=m.sender WHERE ${pair} ${boundary}
      ORDER BY m.rowid ${after!==null?'ASC':'DESC'} LIMIT $size`).all({...args,seen:receipt?.n||0});
    const more=rows.length>size;
    if(more)rows.pop();
    if(after===null)rows.reverse();
    return {messages:rows,more,readThrough:receipt?.id||null};
  }
  function history(user,params){return page(user,participant(user,params.get('peer')),params,40);}
  function thread(user,handle){return page(user,participant(user,handle),new URLSearchParams(),100).messages;}
  function read(user,data){
    const other=participant(user,data.handle);
    if(typeof data.through!=='string')fail(400,'invalid');
    const found=db.prepare('SELECT id FROM direct_messages WHERE id=? AND recipient=? AND sender=?').get(data.through,user.id,other.id);
    if(!found)fail(404,'not_found');
    db.prepare(`INSERT INTO dm_reads(reader,peer,through) VALUES(?,?,?) ON CONFLICT(reader,peer) DO UPDATE SET through=excluded.through
      WHERE (SELECT rowid FROM direct_messages WHERE id=dm_reads.through)<(SELECT rowid FROM direct_messages WHERE id=excluded.through)`).run(user.id,other.id,found.id);
    return {ok:true};
  }
  function send(u,d){
    const p=participant(u,d.handle);
    if(typeof d.body!=='string'||!d.body.trim()||d.body.length>2000||typeof d.request!=='string'||!/^[a-f0-9-]{36}$/.test(d.request))fail(400,'invalid');
    const body=d.body.trim();
    db.prepare('INSERT INTO direct_messages(id,sender,recipient,body,created,request) VALUES(?,?,?,?,?,?) ON CONFLICT(sender,request) DO NOTHING').run(randomUUID(),u.id,p.id,body,Date.now(),d.request);
    const previous=db.prepare('SELECT id,recipient,body FROM direct_messages WHERE sender=? AND request=?').get(u.id,d.request);
    if(previous.recipient!==p.id||previous.body!==body)fail(409,'invalid');
    return {ok:true,id:previous.id};
  }
  return {inbox,thread,history,read,send};
}
