// Route only /media/video/* on the application's hostname.
function failure(status){return new Response(null,{status,headers:{'Cache-Control':'private, no-store'}});}
function bounds(value,size){
  if(!value)return [0,size-1];
  const parts=/^bytes=(\d*)-(\d*)$/.exec(value);
  if(!parts||(!parts[1]&&!parts[2]))return null;
  const start=parts[1]?Number(parts[1]):Math.max(0,size-Number(parts[2]));
  const end=parts[1]&&parts[2]?Math.min(size-1,Number(parts[2])):size-1;
  return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<=end&&start<size?[start,end]:null;
}
export async function deliver(request,env,originFetch=fetch){
  const url=new URL(request.url),match=/^\/media\/video\/([a-f0-9-]{36})$/.exec(url.pathname);
  if(!match||url.origin!==env.APP_ORIGIN)return failure(404);
  if(!['HEAD','GET'].includes(request.method))return failure(405);
  if(!env.VIDEO_EDGE_SECRET||!env.SOCIAL_MEDIA)return failure(503);
  try{
    const cookie=request.headers.get('cookie')||'';
    const infoUrl=new URL('/api/videos/delivery-info',url.origin);infoUrl.searchParams.set('post',match[1]);
    const response=await originFetch(infoUrl,{headers:{cookie,'X-Video-Edge-Key':env.VIDEO_EDGE_SECRET},cache:'no-store',redirect:'error'});
    if(!response.ok)return failure(response.status===404?404:503);
    const info=await response.json(),range=request.headers.get('range');
    if(info.storage==='local'){
      const legacy=new URL('/api/videos/legacy',url.origin);legacy.searchParams.set('post',match[1]);
      return await originFetch(legacy,{method:request.method,headers:{cookie,...(range?{range}:{})},cache:'no-store',redirect:'error'});
    }
    const size=info.size;
    if(info.storage!=='r2'||!/^social\/playback\/[a-f0-9-]{36}\.mp4$/.test(info.key)||!Number.isSafeInteger(size)||size<1)return failure(503);
    const extent=bounds(range,size);
    const headers={'Content-Type':'video/mp4','Cache-Control':'private, no-store','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'};
    if(!extent)return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}});
    const [start,end]=extent,length=end-start+1;
    const head=request.method==='HEAD';
    const clip=head?await env.SOCIAL_MEDIA.head(info.key):await env.SOCIAL_MEDIA.get(info.key,range?{range:{offset:start,length}}:{});
    if(!clip||clip.size!==size||(!head&&!clip.body)){await clip?.body?.cancel();return failure(503);}
    headers['Content-Length']=String(length);
    if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
    return new Response(head?null:clip.body,{status:range?206:200,headers});
  }catch{return failure(503);}
}
export default {fetch(request,env){return deliver(request,env);}};
