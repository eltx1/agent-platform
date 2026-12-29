import {readApp} from '../public/interactive-app.js';

export function launchPage(res,item,manifest,version){
  const spec=readApp(item.body),ar=spec.language==='ar';
  const path='/api/lord/apps/'+item.id+'/';
  const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Vary':'Cookie'};
  if(manifest){
    res.writeHead(200,{...headers,'Content-Type':'application/manifest+json'});
    return res.end(JSON.stringify({id:path,start_url:path,scope:path,display:'standalone',
      name:spec.title,short_name:Array.from(spec.title).slice(0,15).join(''),lang:spec.language,dir:ar?'rtl':'ltr',
      icons:[192,512].map(n=>({src:'/icon-'+n+'.png',sizes:n+'x'+n,type:'image/png'}))}));
  }
  res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'});
  // Only static UI strings and the server asset revision enter the HTML.
  res.end('<!doctype html><html lang="'+spec.language+'" dir="'+(ar?'rtl':'ltr')+'"><head>'+
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<title>Lord Studio</title><link rel="manifest" href="./app.webmanifest" crossorigin="use-credentials">'+
    '<link rel="apple-touch-icon" href="/icon-192.png"><link rel="stylesheet" href="/studio-launch.css?v='+version+'">'+
    '<script type="module" src="/studio-launch.js?v='+version+'"></script></head><body>'+
    '<header><a href="/">Lord AI</a><span role="status" id="message"></span><button disabled>'+(ar?'حفظ':'Save')+
    '</button></header><main></main></body></html>');
}
