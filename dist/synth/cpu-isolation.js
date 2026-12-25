/* VocaFlow optional, scoped cross-origin isolation for WASM shared memory.
   No asset caching; pass through all requests outside this app. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url),scope=new URL(self.registration.scope);
 if(u.origin!==scope.origin||!u.pathname.startsWith(scope.pathname)||req.method!=='GET'||req.cache==='only-if-cached'&&req.mode!=='same-origin')return;
 event.respondWith((async()=>{
  const r=await fetch(req);if(r.type==='opaque'||r.type==='opaqueredirect'||r.redirected)return r;
  const h=new Headers(r.headers);h.set('Cross-Origin-Embedder-Policy','credentialless');
  if(req.mode==='navigate')h.set('Cross-Origin-Opener-Policy','same-origin');
  return new Response(r.body,{status:r.status,statusText:r.statusText,headers:h});
 })())
});
