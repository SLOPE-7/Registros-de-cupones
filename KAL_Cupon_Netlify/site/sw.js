// Service worker de KAL: permite abrir la app sin conexión.
// - V137 · La página sale de la copia guardada de esta versión; las novedades llegan al instalarse la siguiente.
// - V100 · Estilos y lógica (JS/CSS) salen de la copia guardada de ESTA versión (abre mucho más rápido): cada
//   versión nueva cambia CACHE, se instala con todo fresco y la app se recarga sola para usarla.
// - Iconos y manifiesto se sirven desde la caché.
// - Las funciones del servidor (/api/…) nunca se guardan: siempre van a la red.
const CACHE = 'kal-v200';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png', '/icons/favicon-32.png',
  '/css/01-base.css',
  '/css/02-tema-claro.css',
  '/css/03-ficha-partido.css',
  '/css/04-mercados-compactos.css',
  '/css/05-compacto.css',
  '/css/06-tema-oscuro-componentes.css',
  '/css/07-cupones-app.css',
  '/css/08-estadisticas.css',
  '/css/09-avisos-presupuesto.css',
  '/css/10-buscador-guardado.css',
  '/css/11-progreso.css',
  '/css/12-cabecera-partido.css',
  '/css/13-imagenes.css',
  '/css/14-pulido.css',
  '/css/15-animaciones.css',
  '/css/16-analista.css',
  '/css/17-control.css',
  '/css/18-logos.css',
  '/css/19-graficas.css',
  '/css/20-inicio-pro.css',
  '/css/21-informe.css',
  '/css/22-ia.css',
  '/css/23-estilo-casa.css',
  '/css/24-diseno-v65.css',
  '/css/25-rediseno.css',
  '/img/estadio.webp',
  '/img/estadio-pie.webp',
  '/img/banner.webp',
  '/js/tsdb.mjs',
  '/js/00-lz-string.js',
  '/js/01-nucleo.js',
  '/js/02-lector-cupones.js',
  '/js/03-reglas-cupones.js',
  '/js/04-escudos.js',
  '/js/05-nuevo-cupon-resultados.js',
  '/js/06-agenda-mercados.js',
  '/js/07-logos-jugadores.js',
  '/js/08-cupones-casas-estadisticas.js',
  '/js/09-nube.js',
  '/js/10-ficha-partido.js',
  '/js/11-navegacion-eventos.js',
  '/js/12-tema.js',
  '/js/13-app-instalable.js',
  '/js/14-avisos-presupuesto.js',
  '/js/15-guardado-rapido.js',
  '/js/16-buscador.js',
  '/js/17-progreso.js',
  '/js/18-cabecera-partido.js',
  '/js/19-imagenes.js',
  '/js/20-animaciones.js',
  '/js/21-espacio.js',
  '/js/22-analista.js',
  '/js/23-control-apuestas.js',
  '/js/24-valor.js',
  '/js/25-datos-partido.js',
  '/js/26-copias-novedades.js',
  '/js/27-marcador.js',
  '/js/28-analista-cupon.js',
  '/js/29-paises.js',
  '/js/30-partido-en-vivo.js',
  '/js/31-registros.js',
  '/js/32-banca-y-cuotas.js',
  '/js/33-captura.js',
  '/js/34-etiquetas.js',
  '/js/35-nuevo-comienzo.js',
  '/js/36-corregir-resultado.js',
  '/js/37-ficha-jugador.js',
  '/js/38-buscar-jugador.js',
  '/js/39-favorito.js',
  '/js/40-picks-ia.js',
  '/js/41-graficas.js',
  '/js/42-inicio-pro.js',
  '/js/43-objetivo-ia.js',
  '/js/44-informe.js',
  '/js/45-cobros.js',
  '/js/46-seguimiento.js',
  '/js/47-ia.js',
  '/js/48-deslizar-partidos.js',
  '/js/49-creditos.js',
  '/js/50-estadisticas-oficiales.js',
  '/js/51-lectura.js',
  '/js/52-aprendizaje.js',
  '/js/53-compartir.js',
  '/js/54-reserva.js',
  '/js/55-diseno-v65.js',
  '/js/56-lista-mercados.js',
  '/js/57-auditoria.js',
  '/js/58-laboratorio.js',
  '/js/59-modelos.js',
  '/js/60-modelo-ficha.js',
  '/js/61-radiografia.js',
  '/js/62-alertas.js',
  '/js/63-tendencias.js',
  '/js/64-marcador-espn.js',
  '/js/65-ganados.js',
  '/js/66-radar.js',
  '/js/67-bono.js',
  '/js/68-acciones.js',
  '/js/69-ajustes.js',
  '/js/70-ficha-pestana.js',
  '/js/71-espn-elegir.js',
  '/js/72-completos.js',
  '/js/73-bank-al-dia.js',
  '/js/74-logos-directo.js',
  '/js/75-cupon-vivo.js',
  '/js/76-avisos-salud.js',
  '/js/77-cobros-claros.js',
  '/js/78-femenino.js',
  '/js/79-widget.js',
  '/js/80-sincronizar.js',
  '/js/81-alineaciones.js',
  '/js/82-rediseno-resumen.js',
  '/js/83-rediseno-pantallas.js',
  '/js/99-arranque.js'];

// V138 · Al instalarse, junta la página, los estilos y la lógica en UN solo archivo. En el iPhone, pedir más de 100
// archivos al abrir dejaba la pantalla en blanco mucho rato. Cada archivo sigue en su propia etiqueta (mismo orden y
// mismo funcionamiento). Si algo falla, queda la página de siempre.
async function empaquetar(cache) {
  const texto = async ruta => {
    const r = await cache.match('/' + ruta);
    if (!r) throw new Error('falta ' + ruta);
    return r.text();
  };
  let html = await (await cache.match('/')).text();
  const hojas = /<link rel="stylesheet" href="(css\/[^"]+)">/g, logicas = /<script src="(js\/[^"]+)" defer><\/script>/g;
  const css = await Promise.all([...html.matchAll(hojas)].map(m => texto(m[1])));
  const js = await Promise.all([...html.matchAll(logicas)].map(m => texto(m[1])));
  let i = 0;
  // Las rutas «../img/…» eran relativas a css/: dentro de la página pasan a ser desde la raíz.
  html = html.replace(hojas, () => '<style>' + css[i++].replace(/url\((["']?)\.\.\//g, 'url($1/') + '</style>');
  const todo = js.map(t => '<script>' + t.replace(/<\/script/gi, '<\\/script') + '\n</script>').join('\n');
  html = html.replace(logicas, '').replace('</body>', () => todo + '\n</body>');
  await cache.put('/', new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
}

// V139 · Rescate: si KAL no llega a arrancar dos veces seguidas, la siguiente vez sale una página muy ligera que solo
// sirve para SACAR tus datos (no escribe ni borra nada). La app avisa «listo» cuando arranca bien y se vuelve a contar.
const ESTADO = 'kal-estado';
async function fallos(nuevo) {
  const c = await caches.open(ESTADO);
  if (nuevo != null) return c.put('/fallos', new Response(String(nuevo)));
  const r = await c.match('/fallos');
  return r ? Number(await r.text()) || 0 : 0;
}
self.addEventListener('message', event => {
  if (event.data?.kal === 'listo') event.waitUntil(fallos(0));
});
const RESCATE = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>KAL · Rescate</title>
<style>html{background:#070b14;color:#fff;font:17px/1.45 system-ui}body{margin:0;padding:calc(env(safe-area-inset-top,0px) + 28px) 20px 40px}button,a{display:block;width:100%;box-sizing:border-box;margin:12px 0;padding:16px;border-radius:14px;border:1px solid #2b3a55;background:#141c2e;color:#fff;font:700 17px system-ui;text-align:center;text-decoration:none}button{background:#22e58b;color:#04210f;border:0}button:disabled{opacity:.5}</style>
<h2>KAL no pudo abrir</h2><p>Primero <b>guarda tus datos</b>. Esta pantalla no borra ni cambia nada.</p><p id="info">Leyendo tus datos…</p>
<button id="g" disabled>💾 Guardar mi respaldo</button><a href="/?abrir=1">Intentar abrir KAL</a>
<script src="/js/00-lz-string.js"></script>
<script>
(async function () {
  var info = document.getElementById('info'), boton = document.getElementById('g');
  var leer = function (k, def) { try { return JSON.parse(localStorage.getItem(k)) || def; } catch (e) { return def; } };
  var local = null, espejo = null;
  try {
    var s = localStorage.getItem('kal_coupon_organizer_v2');
    if (s) local = JSON.parse(s.indexOf('LZ1:') === 0 ? LZString.decompressFromUTF16(s.slice(4)) : s);
  } catch (e) {}
  try {
    var base = await new Promise(function (ok, ko) {
      var r = indexedDB.open('kal-copias', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = ko;
    });
    var m = await new Promise(function (ok, ko) {
      var q = base.transaction('kv').objectStore('kv').get('espejo');
      q.onsuccess = function () { ok(q.result); };
      q.onerror = ko;
    });
    if (m && m.data) espejo = JSON.parse(m.data);
  } catch (e) {}
  var validos = [local, espejo].filter(function (d) { return d && Array.isArray(d.coupons); });
  validos.sort(function (a, b) { return String(b.savedAt || '').localeCompare(String(a.savedAt || '')); });
  var db = validos[0];
  if (!db) { info.textContent = 'No encontré datos en este teléfono. No borres la app y avisa.'; return; }
  var texto = JSON.stringify({ version: 3, exportedAt: new Date().toISOString(), db: db, logos: {
    dir: leer('kal_saved_crest_directory_v1', {}), hidden: leer('kal_hidden_teams_v1', []), trash: leer('kal_logo_trash_v1', {}),
    images: leer('kal_images_v1', {}) } });
  info.textContent = 'Encontré ' + db.coupons.length + ' cupones (' + (texto.length / 1048576).toFixed(1) + ' MB).';
  boton.disabled = false;
  boton.onclick = async function () {
    var nombre = 'kal-respaldo-' + new Date().toISOString().slice(0, 10) + '.json';
    try {
      var f = new File([texto], nombre, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) return await navigator.share({ files: [f] });
    } catch (e) { if (e.name === 'AbortError') return; }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
})();
</script></html>`;

self.addEventListener('install', event => {
  // cache: 'reload' → siempre la copia nueva del servidor (no una vieja de la caché del navegador).
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))).then(() => empaquetar(cache).catch(() => {}))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && !k.startsWith('kal-historico') && k !== ESTADO).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/.netlify/') || url.pathname.startsWith('/api/')) return;
  // V100 · JS y CSS: primero la copia de esta versión; si falta, la red (y se guarda).
  if (/\.(js|css)$/i.test(url.pathname) && url.pathname !== '/sw.js' && !url.search) {
    event.respondWith(
      caches.open(CACHE).then(cache => cache.match(url.pathname).then(hit => hit || fetch(req).then(res => {
        if (res.ok) cache.put(url.pathname, res.clone());
        return res;
      })))
    );
    return;
  }
  // V137 · Página: primero la copia de ESTA versión (abre al instante aunque la señal sea mala). Las versiones
  // nuevas llegan por el propio service worker: se instala la nueva y la app se recarga sola.
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    const pagina = () => caches.open(CACHE).then(cache => cache.match('/').then(hit => hit || fetch(req).then(res => {
      if (res.ok) cache.put('/', res.clone());
      return res;
    })));
    event.respondWith((async () => {
      try {
        const n = url.searchParams.has('abrir') ? 0 : await fallos();
        if (n >= 2) return new Response(RESCATE, { headers: { 'content-type': 'text/html; charset=utf-8' } });
        await fallos(n + 1);
      } catch {}
      return pagina();
    })());
    return;
  }
  // Otros (manifiesto…): primero la red y, sin conexión, la copia guardada. Imágenes: primero la copia guardada.
  const isImage = /\.(png|jpe?g|svg|webp|ico)$/i.test(url.pathname);
  if (!isImage) {
    const cacheKey = req.mode === 'navigate' || url.pathname === '/' ? '/index.html' : url.pathname;
    event.respondWith(
      fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(cache => cache.put(cacheKey, copy)); }
        return res;
      }).catch(() => caches.match(cacheKey).then(r => r || caches.match('/')))
    );
    return;
  }
  event.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(cache => cache.put(req, copy)); }
    return res;
  })));
});

// Notificaciones de partidos enviadas por la función programada "avisos-envio".
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'KAL', body: event.data ? event.data.text() : '' }; }
  // V112 · Si KAL está abierta, también se lo pasa a la app para la ventana emergente con el marcador.
  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title || 'KAL', {
      body: data.body || '',
      tag: data.tag || 'kal',
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url || '/' }
    }),
    self.clients.matchAll({ type: 'window' })
      .then(list => list.forEach(c => c.postMessage({ kal: 'push', data })))
      .catch(() => {})
  ]));
});

// Al tocar la notificación se abre KAL (o se trae al frente si ya está abierta).
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const client of list) {
      if (new URL(client.url).origin === self.location.origin) { client.navigate(target).catch(() => {}); return client.focus(); }
    }
    return self.clients.openWindow(target);
  }));
});
