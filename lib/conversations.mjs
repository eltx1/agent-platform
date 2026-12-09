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
  function saveDraft(user,thread,prompt){
    db.exec('BEGIN IMMEDIATE');
    try{
      const id=thread?get(user,thread).id:create(user,prompt);
      const work=randomUUID();db.prepare("INSERT INTO work VALUES(?,?,'chat',?,'',?)").run(work,user,prompt,Date.now());attach(id,work);
      db.exec('COMMIT');return {id:work,thread:id};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  return {get,create,attach,entries,saveDraft,list(user){return db.prepare('SELECT id,title,updated FROM conversations WHERE user=? AND archived=0 ORDER BY updated DESC,rowid DESC LIMIT 200').all(user);}};
}
