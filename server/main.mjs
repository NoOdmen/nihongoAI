import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const assets = new Map([['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']], ['/style.css',['style.css','text/css']]]);
export function createApp({dataRoot = resolve(root,'data'), webRoot = resolve(root,'dist')} = {}) {
  return http.createServer(async (req,res) => {
    const port = res.socket.localPort;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control','no-store');
    const send = (status, body, type='application/json') => {res.writeHead(status, {'Content-Type':type+'; charset=utf-8'});res.end(type === 'application/json' ? JSON.stringify(body) : body);};
    if (!hosts.includes(req.headers.host) || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) return send(403,{error:'Запрещённый Host или Origin'});
    if (req.method !== 'GET') return send(405,{error:'Метод не поддерживается'});
    let url;
    try {url = new URL(req.url,`http://${req.headers.host}`);} catch {return send(400,{error:'Некорректный адрес'});}
    try {
      if (url.pathname === '/api/v1/health') return send(200,{status:'ok',cloudAI:false,version:'0.1.0'});
      if (url.pathname === '/api/v1/sources') {
        try { return send(200,JSON.parse(await readFile(resolve(dataRoot,'manifest.json'),'utf8'))); }
        catch(e) {if(e.code==='ENOENT') return send(200,{files:[],count:0,bytes:0}); throw e;}
      }
      const asset = assets.get(url.pathname);
      if (!asset) return send(404,{error:'Не найдено'});
      return send(200,await readFile(resolve(webRoot,asset[0])),asset[1]);
    } catch {send(500,{error:'Не удалось загрузить данные. Проверьте сборку и реестр источников.'});}
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Некорректный PORT');
  createApp().listen(port,'127.0.0.1',()=>console.log(`Nihongo AI: http://127.0.0.1:${port}`));
}
