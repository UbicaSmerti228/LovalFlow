const supported=()=>globalThis.isSecureContext&&window.top===window.self&&'serviceWorker' in navigator&&(/\.github\.io$/i.test(location.hostname)||['localhost','127.0.0.1'].includes(location.hostname));
const swURL=new URL('./cpu-isolation.js',import.meta.url),scope=new URL('./',import.meta.url);
export async function setupCPUIsolation(button,info){
 const viable=supported();if(!viable){info.textContent=crossOriginIsolated?'Многопоточность доступна.':'Обычный WASM. Turbo CPU доступен на открытой вкладке GitHub Pages в совместимом браузере.';return}
 let reg;try{reg=await navigator.serviceWorker.getRegistration(scope.href)}catch{}
 const own=reg?.active?.scriptURL===swURL.href||reg?.installing?.scriptURL===swURL.href||reg?.waiting?.scriptURL===swURL.href;
 const cores=navigator.hardwareConcurrency||1;
 button.hidden=!own&&(crossOriginIsolated||cores<2);
 button.textContent=own?'Отключить Turbo CPU':'Включить Turbo CPU';
 info.textContent=crossOriginIsolated?`Общая память доступна · до ${Math.min(4,Math.max(1,Math.floor(cores/2)))} потоков CPU.`:own?'Изоляция недоступна на этой странице. Отключите Turbo или откройте сайт напрямую.':'Дополнительный режим: общая память и до 4 потоков WebAssembly. Для включения требуется один перезапуск вкладки; проект сохраняется.';
 button.onclick=async()=>{button.disabled=true;try{if(own){await reg.unregister();location.reload();return}await navigator.serviceWorker.register(swURL.href,{scope:scope.href});await navigator.serviceWorker.ready;location.reload()}catch(e){button.disabled=false;info.textContent='Turbo CPU не запустился: '+e.message+' · обычный синтез продолжает работать.'}}
}
