// A one-use viewer connects directly to websockify in the private container.
// No stream contents go through the model, logs, or task persistence.
export function installViewer(server,pool,authorized){
  server.on('upgrade',(req,socket,head)=>{
    const h=req.headers;
    const deny=()=>socket.destroy();
    socket.on('error',deny);
    if(req.url!=='/viewer'||!authorized(req)||h.upgrade?.toLowerCase()!=='websocket'||
       !/^[A-Za-z0-9+/]{22}==$/.test(h['sec-websocket-key']||''))return deny();
    try{
      pool.connect(h['x-owner'],h['x-session'],h['x-ticket'],(target,touch)=>{
        const child=target.open();
        const close=()=>{socket.destroy();child.kill()};
        child.on('error',close).on('exit',deny);
        child.stdin.on('error',close);child.stdout.on('error',close);
        socket.on('close',close);
        child.stdin.write(['GET / HTTP/1.1','Host: 127.0.0.1:6080','Upgrade: websocket','Connection: Upgrade',
          'Sec-WebSocket-Version: 13','Sec-WebSocket-Protocol: binary','Sec-WebSocket-Key: '+h['sec-websocket-key'],'',''].join('\r\n'));
        if(head.length)child.stdin.write(head);
        const keep=setInterval(touch,30000);
        socket.on('close',()=>clearInterval(keep));
        socket.pipe(child.stdin);
        child.stdout.pipe(socket);
        return {close};
      });
    }catch{deny()}
  });
}
