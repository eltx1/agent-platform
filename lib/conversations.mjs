import {randomUUID} from 'node:crypto';
export function conversations(db){
  db.exec(`CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,updated INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS thread_owner ON conversations(user,archived,updated DESC);
  CREATE TABLE IF NOT EXISTS conversation_entries(work TEXT PRIMARY KEY REFERENCES work(id),thread TEXT NOT NULL REFERENCES conversations(id));
  CREATE INDEX IF NOT EXISTS entries_by_thread ON conversation_entries(thread);
  CREATE TABLE IF NOT EXISTS conversation_turns(user TEXT NOT NULL, request TEXT NOT NULL, thread TEXT NOT NULL REFERENCES conversations(id),PRIMARY KEY(user,request));
  CREATE TABLE IF NOT EXISTS branch_points(
    thread TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    parent TEXT NOT NULL REFERENCES conversations(id), anchor TEXT NOT NULL REFERENCES work(id),
    request TEXT NOT NULL, owner TEXT NOT NULL, UNIQUE(owner,request));
  CREATE TABLE IF NOT EXISTS branch_entries(
    thread TEXT NOT NULL REFERENCES branch_points(thread) ON DELETE CASCADE,work TEXT NOT NULL REFERENCES work(id),PRIMARY KEY(thread,work));
  CREATE VIEW IF NOT EXISTS thread_messages AS
    SELECT thread,work,0 inherited FROM conversation_entries UNION ALL
    SELECT thread,work,1 inherited FROM branch_entries;
  BEGIN IMMEDIATE;
  INSERT OR IGNORE INTO conversations(id,user,title,updated) SELECT id,user,substr(title,1,80),created FROM work WHERE mode IN('reply','chat') AND id NOT IN (SELECT work FROM conversation_entries);
  INSERT OR IGNORE INTO conversation_entries SELECT id,id FROM work WHERE mode IN('reply','chat') AND id IN (SELECT id FROM conversations);
  COMMIT;`);
  const deny=()=>{throw Object.assign(new Error('not_found'),{status:404,code:'not_found'});};
  function get(user,id){
    if(typeof id!=='string')deny();
    return db.prepare('SELECT id,title,updated FROM conversations WHERE user=? AND id=? AND archived=0').get(user,id)||deny();
  }
  function create(user,title,id=randomUUID()){
    db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(id,user,title.slice(0,80),Date.now());return id;
  }
  function attach(id,work){
    db.prepare('INSERT INTO conversation_entries VALUES(?,?)').run(work,id);
    db.prepare('UPDATE conversations SET updated=? WHERE id=?').run(Date.now(),id);
  }
  function entries(id,limit=100){
    return db.prepare(`SELECT w.id,w.title,w.result,w.mode,w.created FROM thread_messages e JOIN work w ON w.id=e.work
      WHERE e.thread=? ORDER BY w.created DESC,w.rowid DESC LIMIT ?`).all(id,limit).reverse();
  }
  function page(user,id,before,focus){
    get(user,id);
    const anchorKey=before||focus;
    const anchor=anchorKey&&db.prepare('SELECT w.created,w.rowid AS seq FROM work w JOIN thread_messages e ON e.work=w.id WHERE w.id=? AND e.thread=? AND w.user=?').get(anchorKey,id,user);
    if(anchorKey&&!anchor)deny();
    const rows=db.prepare(`SELECT w.id,w.title,w.result,w.mode,w.created,e.inherited,f.name AS filename,coalesce(d.truncated,0) AS truncated FROM thread_messages e
      JOIN work w ON w.id=e.work LEFT JOIN chat_files f ON f.work=w.id LEFT JOIN chat_reply_details d ON d.work=w.id
      WHERE e.thread=? AND (w.created,w.rowid)${focus&&!before?'<=':'<'}(?,?) ORDER BY w.created DESC,w.rowid DESC LIMIT 51`)
      .all(id,anchor?.created??Number.MAX_SAFE_INTEGER,anchor?.seq??Number.MAX_SAFE_INTEGER);
    const more=rows.length>50;const items=rows.slice(0,50).reverse();
    return {entries:items,before:more?items[0].id:null};
  }
  function search(user,query){
    const term=query.trim().slice(0,160);
    if(!term)return [];
    return db.prepare(`SELECT c.id,c.title,c.updated FROM conversations c WHERE c.user=? AND c.archived=0
      AND (instr(lower(c.title),lower(?)) OR EXISTS (
        SELECT 1 FROM thread_messages e JOIN work w ON w.id=e.work LEFT JOIN chat_files f ON f.work=w.id
        WHERE e.thread=c.id AND (instr(lower(w.title),lower(?)) OR instr(lower(w.result),lower(?)) OR instr(lower(f.name),lower(?)))))
      ORDER BY c.updated DESC,c.rowid DESC LIMIT 50`).all(user,term,term,term,term);
  }
  // Snapshot immutable work references up to the selected message (including
  // inherited messages). Never copy model usage, grants or native session IDs.
  function fork(user,parent,anchor,request){
    if(typeof anchor!=='string'||typeof request!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(request))deny();
    db.exec('BEGIN IMMEDIATE');
    try{
      const source=get(user,parent);
      const prior=db.prepare('SELECT thread,parent,anchor FROM branch_points WHERE owner=? AND request=?').get(user,request);
      if(prior){
        if(prior.parent!==parent||prior.anchor!==anchor)deny();
        const result=get(user,prior.thread);db.exec('COMMIT');return result;
      }
      const at=db.prepare(`SELECT w.created,w.rowid seq FROM thread_messages e JOIN work w ON w.id=e.work
        WHERE e.thread=? AND w.user=? AND w.id=?`).get(parent,user,anchor);
      if(!at)deny();
      const id=create(user,'↳ '+source.title);
      db.prepare('INSERT INTO branch_points VALUES(?,?,?,?,?)').run(id,parent,anchor,request,user);
      db.prepare(`INSERT INTO branch_entries(thread,work) SELECT ?,e.work FROM thread_messages e JOIN work w ON e.work=w.id
        WHERE e.thread=? AND w.user=? AND (w.created,w.rowid)<=(?,?)`).run(id,parent,user,at.created,at.seq);
      const result=get(user,id);db.exec('COMMIT');return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function origin(user,thread){
    return db.prepare(`SELECT b.anchor,c.id,c.title FROM branch_points b JOIN conversations c ON c.id=b.parent
      WHERE b.owner=? AND c.user=? AND b.thread=? AND c.archived=0`).get(user,user,thread);
  }
  function saveDraft(user,thread,prompt,saveFile=()=>{}){
    db.exec('BEGIN IMMEDIATE');
    try{
      const id=thread?get(user,thread).id:create(user,prompt);
      const work=randomUUID();db.prepare("INSERT INTO work VALUES(?,?,'chat',?,'',?)").run(work,user,prompt,Date.now());attach(id,work);saveFile(work);
      db.exec('COMMIT');return {id:work,thread:id};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  return {get,create,attach,entries,saveDraft,page,search,fork,origin,list(user){return db.prepare('SELECT id,title,updated FROM conversations WHERE user=? AND archived=0 ORDER BY updated DESC,rowid DESC LIMIT 200').all(user);}};
}
