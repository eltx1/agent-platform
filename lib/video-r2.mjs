// AYIN's R2 SigV4 pattern, scoped to this platform's private source and playback keys.
import {createHash,createHmac} from 'node:crypto';

const encode=value=>encodeURIComponent(value).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const digest=value=>createHash('sha256').update(value).digest('hex');
const hmac=(key,value)=>createHmac('sha256',key).update(value).digest();
export function videoR2(env=process.env,transport=fetch){
  if(!env.VIDEO_R2_BUCKET&&!env.VIDEO_R2_ACCOUNT_ID&&!env.VIDEO_R2_ACCESS_KEY_ID&&!env.VIDEO_R2_SECRET_ACCESS_KEY)return null;
  const {VIDEO_R2_BUCKET:bucket,VIDEO_R2_ACCOUNT_ID:account,VIDEO_R2_ACCESS_KEY_ID:key,VIDEO_R2_SECRET_ACCESS_KEY:secret}=env;
  if(!/^[a-f0-9]{32}$/.test(account||'')||!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket||'')||!key||!secret)
    throw Error('Configure an isolated VIDEO_R2 bucket, account ID and scoped access key pair');
  const host=account+'.r2.cloudflarestorage.com';
  function sign(method,object,headers={},seconds=180,now=new Date()){
    const stamp=now.toISOString().replace(/[:-]|\.\d{3}/g,'');
    const date=stamp.slice(0,8),scope=date+'/auto/s3/aws4_request';
    const names=Object.keys({host,...headers}).sort();
    const signed=names.join(';');
    const params={'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':key+'/'+scope,'X-Amz-Date':stamp,'X-Amz-Expires':String(seconds),'X-Amz-SignedHeaders':signed};
    const query=Object.keys(params).sort().map(k=>encode(k)+'='+encode(params[k])).join('&');
    const path='/'+encode(bucket)+'/'+object.split('/').map(encode).join('/');
    const request=[method,path,query,names.map(n=>n+':'+(n==='host'?host:String(headers[n]).trim())+'\n').join(''),signed,'UNSIGNED-PAYLOAD'].join('\n');
    const signing=hmac(hmac(hmac(hmac('AWS4'+secret,date),'auto'),'s3'),'aws4_request');
    const signature=createHmac('sha256',signing).update(['AWS4-HMAC-SHA256',stamp,scope,digest(request)].join('\n')).digest('hex');
    return 'https://'+host+path+'?'+query+'&X-Amz-Signature='+signature;
  }
  function request(method,object,headers={},body){
    return transport(sign(method,object,headers),{method,headers,body,redirect:'error',signal:AbortSignal.timeout(60000)});
  }
  function source(id){return 'social/source/'+id+'.mp4';}
  function canonical(id){return 'social/playback/'+id+'.mp4';}
  return {origin:'https://'+host,source,canonical,request,
    upload(id,size,seconds){
      const headers={'content-type':'video/mp4','if-none-match':'*'};
      // Browsers supply Content-Length for a File body; JS must not set it.
      return {url:sign('PUT',source(id),{...headers,'content-length':size},seconds),headers};
    }};
}
