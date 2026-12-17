// Serve the Google tag only in a separate, opaque sandbox. The parent never
// executes ad scripts or passes profile, chat, search or post data to Google.
import {randomBytes} from 'node:crypto';
export function placementFrame(res,req,settings,user,params,origin){
  const channel=params.get('surface'),position=params.get('slot');
  if(req.method!=='GET'||req.headers['sec-fetch-dest']!=='iframe'||
      req.headers['sec-fetch-site']!=='same-origin'||!['web','pwa'].includes(channel)||
      !['feed','rail'].includes(position)){
    res.writeHead(404,{'Cache-Control':'no-store'});res.end();return;
  }
  const options=settings.delivery(user,channel);
  const path=options.enabled&&options[position];
  if(!path){res.writeHead(204,{'Cache-Control':'private, no-store'});res.end();return}
  const nonce=randomBytes(18).toString('base64');
  const sizes=position==='rail'?[[300,250]]:[[300,250],[320,50]];
  const policy=[
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
    "frame-ancestors 'self'", "base-uri 'none'", "object-src 'none'", "form-action 'none'",
    "default-src 'none'", "script-src 'nonce-"+nonce+"' 'strict-dynamic' https://pagead2.googlesyndication.com",
    "frame-src https:", "connect-src https:", "img-src https: data:", "style-src 'unsafe-inline' https:", "font-src https:"
  ];
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy.join('; '),
    'Referrer-Policy':'no-referrer','Cache-Control':'private, no-store','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()'});
  // No auto-refresh, no publisher IDs tied to a visitor, no per-post targeting.
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Advertisement</title>
  <style>html,body{margin:0;padding:0;overflow:hidden}#placement{display:flex;justify-content:center}</style>
  <div id="placement"></div>
  <script nonce="${nonce}">
  const finish=height=>parent.postMessage({type:'lord-gam',height},${JSON.stringify(origin)});
  const googletag=window.googletag={cmd:[]};
  googletag.cmd.push(function(){
    const sizes=${JSON.stringify(sizes)}.filter(size=>size[0]<=innerWidth);
    if(!sizes.length)return finish(0);
    const slot=googletag.defineSlot(${JSON.stringify(path)},sizes,'placement');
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
  </script><script nonce="${nonce}" async crossorigin="anonymous" src="https://pagead2.googlesyndication.com/tag/js/gpt.js"></script></html>`;
  res.end(html);
}
