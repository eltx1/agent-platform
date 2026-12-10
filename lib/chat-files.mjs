// Text-only message attachments stay in SQLite beside the account's private conversation.
import {createHash} from 'node:crypto';
const MAX_BYTES=24000;
export function chatFiles(db){
  db.exec(`CREATE TABLE IF NOT EXISTS chat_files(work TEXT PRIMARY KEY REFERENCES work(id),name TEXT NOT NULL,content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_file_requests(user TEXT NOT NULL,request TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(user,request));`);
  function parse(raw){
    if(raw==null)return null;
    if(typeof raw!=='object'||typeof raw.name!=='string'||!raw.name.trim()||raw.name.length>160||
       /[\\/\u0000-\u001f]/u.test(raw.name)||!(/\.(txt|md|csv)$/i.test(raw.name))||
       typeof raw.content!=='string'||!raw.content.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(raw.content)||
       Buffer.byteLength(raw.content)>MAX_BYTES)throw Object.assign(new Error('invalid_file'),{status:400,code:'invalid_file'});
    return {name:raw.name.trim(),content:raw.content};
  }
  const fingerprint=file=>file?createHash('sha256').update(JSON.stringify(file)).digest('hex'):'';
  function save(work,file){if(file)db.prepare('INSERT INTO chat_files VALUES(?,?,?)').run(work,file.name,file.content);}
  return {parse,save,fingerprint,
    reserve(user,req,file){if(file)db.prepare('INSERT INTO chat_file_requests VALUES(?,?,?)').run(user,req,fingerprint(file));},
    matches(user,req,file){const row=db.prepare('SELECT digest FROM chat_file_requests WHERE user=? AND request=?').get(user,req);return (row?.digest||'')===fingerprint(file);},
    message(title,file){return file?title+'\n\n'+JSON.stringify({filename:file.name,attachment_text:file.content}):title;}
  };
}
