// Run GPT on a separate origin. The cookie API must work, but the host-only
// workspace session and the parent DOM must remain inaccessible.
import {recordProbe} from './placement-health.mjs';
import {randomBytes} from 'node:crypto';

export function publisherOrigin(origin){
  if(origin==='https://lordai.net')return 'https://www.lordai.net';
  if(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))return 'http://localhost:'+new URL(origin).port;
  return null;
}

export function placementFrame(res,req,settings,params,origin){
  const publisher=publisherOrigin(origin);
  const channel=params.get('surface'),position=params.get('slot');
  const probe=params.get('probe');
  const wrongHost=!publisher||req.headers.host!==new URL(publisher).host;
  if(wrongHost||(probe!==null&&!/^[a-f0-9]{32}$/.test(probe))||
      req.method!=='GET'||req.headers['sec-fetch-dest']!=='iframe'||
      req.headers['sec-fetch-site']!==(origin.startsWith('https:')?'same-site':'cross-site')||
      !['web','pwa'].includes(channel)||!['feed','rail'].includes(position)){
    if(probe)recordProbe(probe,wrongHost?'host':'metadata');
    res.writeHead(404,{'Cache-Control':'no-store'});res.end();return;
  }
  // The frame has no session. Its inventory must also match the permission
  // granted by the signed-in parent, immediately before GPT is loaded.
  const options=probe?{}:settings.delivery(null,channel);
  const path=options.enabled&&options[position];
  if(!probe&&!path){res.writeHead(204,{'Cache-Control':'private, no-store'});res.end();return}
  const nonce=randomBytes(18).toString('base64');
  const sizes=position==='rail'?[[300,250]]:[[300,250],[320,50]];
  const policy=[
    "sandbox allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    "frame-ancestors "+origin, "base-uri 'none'", "object-src 'none'", "form-action 'none'",
    "default-src 'none'", "script-src 'nonce-"+nonce+"' 'strict-dynamic' https://pagead2.googlesyndication.com",
    "frame-src https:", "connect-src https:", "img-src https: data:", "style-src 'unsafe-inline' https:", "font-src https:"
  ];
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy.join('; '),
    'Referrer-Policy':'no-referrer','Cache-Control':'private, no-store','Origin-Agent-Cluster':'?1',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()'});
  if(probe){
    recordProbe(probe,'served');
    return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Publisher check</title>
    <script nonce="${nonce}">
      (()=>{
        if(window===parent||location.origin!==${JSON.stringify(publisher)})return;
        let isolated=false,storage=false;
        try{void parent.document}catch(e){isolated=e.name==='SecurityError'}
        try{void document.cookie;storage=true}catch{}
        parent.postMessage({type:'lord-probe',id:'${probe}',ok:isolated&&storage},${JSON.stringify(origin)});
      })();
    </script></html>`);
  }
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Advertisement</title>
  <style>html,body{margin:0;padding:0;overflow:hidden}#placement{display:flex;justify-content:center}</style>
  <div id="placement"></div>
  <script nonce="${nonce}">
  (()=>{
    const owner=${JSON.stringify(origin)},unit=${JSON.stringify(path).replaceAll('<','\\u003c')};
    if(window===parent||location.origin!==${JSON.stringify(publisher)}||location.origin===owner)return;
    const finish=height=>parent.postMessage({type:'lord-gam',height},owner);
    function start(event){
      if(event.origin!==owner||event.source!==parent||event.data?.type!=='lord-start'||event.data.unit!==unit)return;
      removeEventListener('message',start);
      const sizes=${JSON.stringify(sizes)}.filter(size=>size[0]<=innerWidth);
      if(!sizes.length)return finish(0);
      const googletag=window.googletag={cmd:[]};
      googletag.cmd.push(function(){
        const slot=googletag.defineSlot(unit,sizes,'placement');
        if(!slot)return finish(0);
        const ads=googletag.pubads();
        ads.setPrivacySettings({limitedAds:true});
        ads.setForceSafeFrame(true);
        ads.addEventListener('slotRenderEnded',event=>{
          if(event.slot!==slot)return;
          finish(event.isEmpty?0:(event.size&&event.size[1]===50?50:250));
        });
        slot.addService(ads);
        googletag.enableServices();
        googletag.display('placement');
      });
      const script=document.createElement('script');
      script.async=true;script.crossOrigin='anonymous';
      script.onerror=()=>finish(0);
      script.src='https://pagead2.googlesyndication.com/tag/js/gpt.js';
      document.head.append(script);
    }
    addEventListener('message',start);
    parent.postMessage({type:'lord-ready'},owner);
  })();
  </script></html>`;
  res.end(html);
}
