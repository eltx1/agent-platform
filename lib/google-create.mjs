import {randomBytes} from 'node:crypto';

const api='https://www.googleapis.com/';
const mail='https://gmail.googleapis.com/gmail/v1/users/me/';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};

// Retain each existing read scope. Extra consent is specific to one connector.
export function googleScopes(provider,create){
  if(provider!=='drive'&&provider!=='gmail')fail();
  const names=[provider+'.readonly'];
  if(create)names.push(provider==='drive'?'drive.file':'gmail.compose');
  return names.map(s=>api+'auth/'+s);
}

export async function googleIdentity(provider,token,send){
  const drive=provider==='drive';
  const r=await send(drive?api+'drive/v3/about?fields=user(permissionId,emailAddress)':mail+'profile?fields=emailAddress',
    {headers:{Authorization:'Bearer '+token.access}});
  const email=drive?r.user?.emailAddress:r.emailAddress;
  const id=drive?r.user?.permissionId:email?.toLowerCase?.();
  if(typeof email!=='string'||!/^\S+@\S+$/.test(email)||typeof id!=='string'||!id)fail(403,'identity');
  return {id,email};
}

function draft(title,body){
  // Fold encoded words at character boundaries for subjects in any language.
  const words=[];
  let part='';
  for(const ch of title){
    if(Buffer.byteLength(part+ch)>42){words.push(part);part=''}
    part+=ch;
  }
  words.push(part);
  const subject=words.map(s=>'=?UTF-8?B?'+Buffer.from(s).toString('base64')+'?=').join('\r\n ');
  const encoded=Buffer.from(body.replaceAll('\n','\r\n')).toString('base64');
  const message=['Subject: '+subject,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64','',...encoded.match(/.{1,76}/g)].join('\r\n');
  return {url:mail+'drafts',type:'application/json',
    body:JSON.stringify({message:{raw:Buffer.from(message).toString('base64url')}})};
}
function file(title,body){
  const boundary=randomBytes(24).toString('hex');
  const metadata=JSON.stringify({name:title,mimeType:'text/plain'});
  return {url:api+'upload/drive/v3/files?uploadType=multipart&fields=id',type:'multipart/related; boundary='+boundary,
    body:['--'+boundary,'Content-Type: application/json; charset=UTF-8','',metadata,
      '--'+boundary,'Content-Type: text/plain; charset=UTF-8','',body,'--'+boundary+'--',''].join('\r\n')};
}
export function googleCreates(send){
  // Tickets carry no user content. A restart discards all pending proposals.
  const pending=new Map();
  function clear(owner,provider){
    for(const [ticket,x] of pending){
      if(x.expires<=Date.now()||x.owner===owner&&x.provider===provider)pending.delete(ticket);
    }
  }
  async function action(owner,session,d,token,valid){
    const {provider,title,body}=d;
    if(!session||!token.create||!token.link||!token.email||!valid())fail(403,'forbidden');
    if(d.action==='previewCreate'){
      if(typeof title!=='string'||!title.trim()||title.length>150||typeof body!=='string'||
          !body.trim()||body.length>12000||Buffer.byteLength(body)>24000||
          /[\x00-\x1f\x7f\u2028\u2029]/u.test(title)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(body)||
          /[\u202a-\u202e\u2066-\u2069]/u.test(title+body)||
          !title.isWellFormed()||!body.isWellFormed())fail();
      clear(owner,provider);
      if(pending.size>=300)fail(429,'busy');
      const ticket=randomBytes(32).toString('base64url');
      const preview={title:title.trim(),body:body.replace(/\r\n?/g,'\n'),email:token.email};
      pending.set(ticket,{owner,session,provider,link:token.link,preview,expires:Date.now()+300000});
      return {ticket,...preview};
    }
    const x=pending.get(d.ticket);
    if(!x||x.owner!==owner||x.session!==session||x.provider!==provider||x.link!==token.link||
       x.expires<=Date.now()||d.action!=='confirmCreate'||d.approved!==true||
       Object.keys(d).some(k=>!['provider','action','ticket','approved'].includes(k)))fail(409,'stale');
    // Claim synchronously before any remote mutation, even on a lost reply.
    pending.delete(d.ticket);
    const out=(provider==='gmail'?draft:file)(x.preview.title,x.preview.body);
    const result=await send(out.url,{method:'POST',headers:{Authorization:'Bearer '+token.access,
      'Content-Type':out.type},body:out.body});
    if(!valid()||typeof result?.id!=='string'||!result.id)fail(409,'unconfirmed');
    return {created:true};
  }
  return {action,clear};
}
