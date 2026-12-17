// Store text extracts privately. JPEG pixels are used for this turn only.
import {createHash} from 'node:crypto';
const MAX_BYTES=24000;
export function chatFiles(db){
  db.exec(`CREATE TABLE IF NOT EXISTS chat_files(work TEXT PRIMARY KEY REFERENCES work(id),name TEXT NOT NULL,content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_file_requests(user TEXT NOT NULL,request TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(user,request));`);
  function parse(raw,vision=false){
    if(raw==null)return null;
    if(typeof raw!=='object'||typeof raw.name!=='string'||!raw.name.trim()||raw.name.length>160||
       /[\\/\u0000-\u001f]/u.test(raw.name)||!(/\.(txt|md|csv)$/i.test(raw.name))||
       typeof raw.content!=='string'||!raw.content.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(raw.content)||
       Buffer.byteLength(raw.content)>MAX_BYTES)throw Object.assign(new Error('invalid_file'),{status:400,code:'invalid_file'});
    const images=raw.images;
    if(images!==undefined){
      const invalid=()=>{throw Object.assign(Error('invalid_file'),{status:400,code:'invalid_file'})};
      if(!vision||!Array.isArray(images)||!images.length||images.length>3)invalid();
      let bytes=0;
      for(const url of images){
        if(typeof url!=='string'||url.length>1000000||(bytes+=url.length)>2000000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(url))invalid();
        const data=Buffer.from(url.slice(23),'base64');
        if(data.length<100||data.readUInt16BE(data.length-2)!==0xffd9)invalid();
      }
    }
    return {name:raw.name.trim(),content:raw.content,...(images?{images}:{})};
  }
  const fingerprint=file=>file?createHash('sha256').update(JSON.stringify(file)).digest('hex'):'';
  function save(work,file){if(file)db.prepare('INSERT INTO chat_files VALUES(?,?,?)').run(work,file.name,file.content);}
  return {parse,save,fingerprint,
    reserve(user,req,file){if(file)db.prepare('INSERT INTO chat_file_requests VALUES(?,?,?)').run(user,req,fingerprint(file));},
    matches(user,req,file){const row=db.prepare('SELECT digest FROM chat_file_requests WHERE user=? AND request=?').get(user,req);return (row?.digest||'')===fingerprint(file);},
    message(title,file){return file?title+'\n\n'+JSON.stringify({filename:file.name,attachment_text:file.content}):title;}
  };
}
