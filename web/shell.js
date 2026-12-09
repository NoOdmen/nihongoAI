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
  if ('serviceWorker' in navigator) {
    const hadController=Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(!hadController)return;
      try {if(sessionStorage.getItem('nihongo-shell-refreshed'))return;sessionStorage.setItem('nihongo-shell-refreshed','1');location.reload();} catch {}
    });
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
  }
}
redirectLegacy();
