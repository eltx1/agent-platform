// No API, signed-in HTML or private workspace data is cached.
const cacheName='agent-platform-offline-v1';
self.addEventListener('install',event=>event.waitUntil(caches.open(cacheName).then(cache=>cache.add('/offline.html'))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('agent-platform-offline-')&&k!==cacheName).map(k=>caches.delete(k))))));
self.addEventListener('fetch',event=>{
  if(event.request.mode==='navigate' && new URL(event.request.url).origin===self.location.origin)
    event.respondWith(fetch(event.request).catch(()=>caches.match('/offline.html')));
});
