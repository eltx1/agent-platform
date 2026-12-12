import {randomUUID} from 'node:crypto';
export function conversations(db){
  db.exec(`CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,updated INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS thread_owner ON conversations(user,archived,updated DESC);
  CREATE TABLE IF NOT EXISTS conversation_entries(work TEXT PRIMARY KEY REFERENCES work(id),thread TEXT NOT NULL REFERENCES conversations(id));
  CREATE INDEX IF NOT EXISTS entries_by_thread ON conversation_entries(thread);
  CREATE TABLE IF NOT EXISTS conversation_turns(user TEXT NOT NULL, request TEXT NOT NULL, thread TEXT NOT NULL REFERENCES conversations(id),PRIMARY KEY(user,request));
  BEGIN IMMEDIATE;
  INSERT OR IGNORE INTO conversations(id,user,title,updated) SELECT id,user,substr(title,1,80),created FROM work WHERE mode IN('reply','chat') AND id NOT IN (SELECT work FROM conversation_entries);
  INSERT OR IGNORE INTO conversation_entries SELECT id,id FROM work WHERE mode IN('reply','chat') AND id IN (SELECT id FROM conversations);
  COMMIT;`);
  const deny=()=>{throw Object.assign(new Error('not_found'),{status:404,code:'not_found'});};
  function get(user,id){
    if(typeof id!=='string')deny();
    return db.prepare('SELECT id,title,updated FROM conversations WHERE user=? AND id=? AND archived=0').get(user,id)||deny();
  }
  function create(user,title){
    const id=randomUUID();
    db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(id,user,title.slice(0,80),Date.now());return id;
  }
  function attach(id,work){
    db.prepare('INSERT INTO conversation_entries VALUES(?,?)').run(work,id);
    db.prepare('UPDATE conversations SET updated=? WHERE id=?').run(Date.now(),id);
  }
  function entries(id,limit=100){
    return db.prepare(`SELECT w.id,w.title,w.result,w.mode,w.created FROM conversation_entries e JOIN work w ON w.id=e.work
      WHERE e.thread=? ORDER BY w.created DESC,w.rowid DESC LIMIT ?`).all(id,limit).reverse();
  }
  function page(user,id,before,focus){
    get(user,id);
    const anchorKey=before||focus;
    const anchor=anchorKey&&db.prepare('SELECT w.created,w.rowid AS seq FROM work w JOIN conversation_entries e ON e.work=w.id WHERE w.id=? AND e.thread=? AND w.user=?').get(anchorKey,id,user);
    if(anchorKey&&!anchor)deny();
    const rows=db.prepare(`SELECT w.id,w.title,w.result,w.mode,w.created,f.name AS filename,coalesce(d.truncated,0) AS truncated FROM conversation_entries e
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
        SELECT 1 FROM conversation_entries e JOIN work w ON w.id=e.work LEFT JOIN chat_files f ON f.work=w.id
        WHERE e.thread=c.id AND (instr(lower(w.title),lower(?)) OR instr(lower(w.result),lower(?)) OR instr(lower(f.name),lower(?)))))
      ORDER BY c.updated DESC,c.rowid DESC LIMIT 50`).all(user,term,term,term,term);
  }
  function saveDraft(user,thread,prompt,saveFile=()=>{}){
    db.exec('BEGIN IMMEDIATE');
    try{
      const id=thread?get(user,thread).id:create(user,prompt);
      const work=randomUUID();db.prepare("INSERT INTO work VALUES(?,?,'chat',?,'',?)").run(work,user,prompt,Date.now());attach(id,work);saveFile(work);
      db.exec('COMMIT');return {id:work,thread:id};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  return {get,create,attach,entries,saveDraft,page,search,list(user){return db.prepare('SELECT id,title,updated FROM conversations WHERE user=? AND archived=0 ORDER BY updated DESC,rowid DESC LIMIT 200').all(user);}};
}
