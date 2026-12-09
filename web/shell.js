const legacyPaths = Object.freeze({
  '#plan':'/', '#lesson':'/course', '#catalog':'/library#catalog', '#sources':'/library',
  '#diagnostic':'/diagnostics', '#review':'/reviews', '#grammar':'/grammar', '#dictionary':'/dictionary',
  '#kana':'/kana', '#reading':'/reading', '#writing':'/writing', '#audio':'/listening',
  '#pronunciation':'/pronunciation', '#dialogue':'/dialogue', '#tutor':'/tutor', '#progress':'/progress', '#roadmap':'/'
});
export function legacyTarget(path, hash) { return path === '/' ? legacyPaths[hash] || null : null; }
export function markCurrentNavigation(document, pathname) {
  for (const link of document.querySelectorAll('nav a[href]')) {
    if (link.getAttribute('href') === pathname) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
}
export function mountInstallOffer(window,document) {
  const button=document.querySelector('#install-app'),status=document.querySelector('#install-status');
  if(!button || !status)return;
  let deferred=null,installed=false,busy=false,message='';
  const media=typeof window.matchMedia==='function'?window.matchMedia('(display-mode: standalone)'):null;
  const standalone=()=>Boolean(media?.matches);
  function update(){
    if(!button || !status)return;
    button.disabled=installed || standalone() || busy || !deferred;
    status.textContent=installed || standalone()?'Приложение открыто в установленном режиме или установка подтверждена браузером.':message || (deferred?'Браузер готов предложить установку. Нажмите кнопку, чтобы открыть его запрос.':'Браузер не предложил автоматическую установку. Если он поддерживает установку веб-приложений, откройте его меню и найдите «Установить приложение» или «Добавить на главный экран».');
  }
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferred=event;message='';update();});
  window.addEventListener('appinstalled',()=>{installed=true;deferred=null;message='';update();});
  if(media?.addEventListener)media.addEventListener('change',update);
  button?.addEventListener('click',async()=>{
    if(!deferred || busy || installed || standalone())return;
    const event=deferred;deferred=null;busy=true;message='Ожидаем ответ браузера…';update();
    try {await event.prompt();const choice=await event.userChoice;message=choice?.outcome==='dismissed'?'Установка отменена. Когда браузер снова предложит установку, кнопку можно будет использовать повторно.':'Запрос отправлен браузеру. Подтверждение установки ещё не получено.';}
    catch {message='Не удалось открыть запрос установки. Попробуйте через меню браузера.';}
    finally {busy=false;update();}
  });
  update();
}
export function announceShellUpdate(document,location) {
  const main=document.querySelector('#main');if(!main || document.querySelector('#shell-update'))return;
  const notice=document.createElement('section');notice.id='shell-update';notice.className='notice';notice.setAttribute('role','status');
  const text=document.createElement('p');text.textContent='Доступна обновлённая версия приложения. Сохраните незавершённый ввод перед обновлением страницы.';
  const button=document.createElement('button');button.type='button';button.textContent='Обновить страницу';button.addEventListener('click',()=>location.reload());notice.append(text,button);main.prepend(notice);
}
function redirectLegacy() {
  const target=legacyTarget(location.pathname,location.hash);
  if (target) location.replace(target);
}
window.addEventListener('hashchange',redirectLegacy);
{
  try {const saved=localStorage.getItem('theme');document.documentElement.dataset.theme=saved==='light'?'light':'dark';} catch {document.documentElement.dataset.theme='dark';}
  const theme=document.querySelector('#theme');
  theme?.addEventListener('click',()=>{
    const next=document.documentElement.dataset.theme==='light'?'dark':'light';document.documentElement.dataset.theme=next;
    try {localStorage.setItem('theme',next);} catch {}
  });
  markCurrentNavigation(document,location.pathname);
  mountInstallOffer(window,document);
  if ('serviceWorker' in navigator) {
    let hadController=Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(!hadController){hadController=true;return;}
      announceShellUpdate(document,location);
    });
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
  }
}
redirectLegacy();
