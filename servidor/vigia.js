#!/usr/bin/env node
// Vigia do Scanner de Estrutura — versão para servidor próprio (Node 18+).
// Faz o mesmo que o vigia do Google Apps Script: de 5 em 5 minutos vai buscar o alertas-motor.js ao site
// e corre-o. As peças do Google (pedidos à internet, propriedades, cache) são imitadas aqui, por isso o
// motor é exatamente o mesmo ficheiro nos dois sítios.
//
//   node vigia.js           → corre para sempre (é assim que o serviço o arranca)
//   node vigia.js uma       → corre uma volta e sai
//   node vigia.js testar    → manda uma mensagem de teste para o Telegram
//   node vigia.js recomecar → apaga a memória local do vigia (a da conta fica)
'use strict';
const { Worker, isMainThread, workerData, MessageChannel, receiveMessageOnPort } = require('worker_threads');
try { require('dns').setDefaultResultOrder('ipv4first'); } catch (e) {}   // IPv4 primeiro: as ligações por IPv6 deste servidor às vezes falham

// ---------- ajudante: faz os pedidos à internet num fio à parte (para o motor os poder pedir "à espera", como no Google) ----------
if (!isMainThread) {
  const { port, sab } = workerData, flag = new Int32Array(sab);
  const one = async (q) => {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 60e3);
    try {
      const o = { method: String(q.method || 'get').toUpperCase(), headers: Object.assign({}, q.headers || {}), signal: ctl.signal };
      if (q.payload != null && o.method !== 'GET') {
        if (typeof q.payload === 'string') o.body = q.payload;
        else { o.body = new URLSearchParams(q.payload).toString(); if (!q.contentType) q.contentType = 'application/x-www-form-urlencoded'; }
        if (q.contentType) o.headers['Content-Type'] = q.contentType;
      }
      const r = await fetch(q.url, o);
      return { code: r.status, text: await r.text() };
    } catch (e) { return { err: String((e && e.message) || e) + ' — ' + String(q.url).split('?')[0] }; }
    finally { clearTimeout(tm); }
  };
  port.on('message', async (reqs) => {
    let out; try { out = await Promise.all(reqs.map(one)); } catch (e) { out = reqs.map(() => ({ err: String(e) })); }
    port.postMessage(out); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
  });
  return;
}

const fs = require('fs'), path = require('path');
const DIR = __dirname, CFG_F = path.join(DIR, 'config.json'), PROP_F = path.join(DIR, 'propriedades.json'), CACHE_F = path.join(DIR, 'cache.json');
const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a);
let cfg;
try { cfg = JSON.parse(fs.readFileSync(CFG_F, 'utf8')); } catch (e) { console.error('Falta o ficheiro ' + CFG_F + ' (com a chave e o endereço do motor, copiados da app — página Alertas).'); process.exit(2); }
if (!cfg.chave || !cfg.motor) { console.error('O config.json tem de ter "chave" e "motor".'); process.exit(2); }

// pedidos "à espera" (síncronos) através do fio ajudante
const sab = new SharedArrayBuffer(4), flag = new Int32Array(sab), { port1, port2 } = new MessageChannel();
const worker = new Worker(__filename, { workerData: { port: port2, sab }, transferList: [port2] }); worker.unref();
function syncReq(reqs) {
  Atomics.store(flag, 0, 0); port1.postMessage(reqs);
  if (Atomics.wait(flag, 0, 0, 180e3) === 'timed-out') throw new Error('sem resposta da internet (3 min)');
  const m = receiveMessageOnPort(port1); if (!m) throw new Error('resposta perdida');
  return m.message;
}
// como no Google: falha de rede = erro (os códigos HTTP passam)
const resp = (x) => { if (x.err) throw new Error(x.err); return { getResponseCode: () => x.code, getContentText: () => x.text, getHeaders: () => ({}) }; };

// ---------- as peças do Google, imitadas ----------
const readJ = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return {}; } };
const writeJ = (f, o) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f); };
let props = readJ(PROP_F), cache = readJ(CACHE_F);
const saveProps = () => writeJ(PROP_F, props), saveCache = () => writeJ(CACHE_F, cache);
global.UrlFetchApp = {
  fetch: (url, opt) => { const q = Object.assign({ url }, opt || {}); return resp(syncReq([q])[0]); },
  fetchAll: (reqs) => { const qs = reqs.map((r) => (typeof r === 'string' ? { url: r } : r)); return syncReq(qs).map((x) => resp(x)); },
};
const sp = {
  getProperty: (k) => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
  setProperty: (k, v) => { props[k] = String(v); saveProps(); return sp; },
  setProperties: (o, del) => { if (del) props = {}; for (const k of Object.keys(o)) props[k] = String(o[k]); saveProps(); return sp; },
  getProperties: () => Object.assign({}, props),
  deleteProperty: (k) => { delete props[k]; saveProps(); return sp; },
  deleteAllProperties: () => { props = {}; saveProps(); return sp; },
};
global.PropertiesService = { getScriptProperties: () => sp };
const sc = {
  get: (k) => { const e = cache[k]; return e && e.x > Date.now() ? e.v : null; },
  put: (k, v, secs) => { cache[k] = { v: String(v), x: Date.now() + 1000 * Math.min(21600, secs || 600) }; saveCache(); },
  remove: (k) => { delete cache[k]; saveCache(); },
};
global.CacheService = { getScriptCache: () => sc };
const sleepSab = new Int32Array(new SharedArrayBuffer(4));
global.Utilities = { sleep: (ms) => { Atomics.wait(sleepSab, 0, 0, Math.max(0, ms)); } };
global.Logger = { log: (...a) => log(...a) };

// ---------- o motor: vem do site em cada volta (como no Google), por isso basta publicar o alertas-motor.js novo ----------
// Se o site não responder (tenta 3 vezes), usa a última cópia boa guardada aqui no servidor: uma falha do site não pára o vigia.
const MOTOR_F = path.join(DIR, 'motor-guardado.js');
const compila = (txt) => new Function(txt + '\nreturn MSS_ALERTAS;')();
function motor() {
  let erro = '';
  for (let k = 0; k < 3; k++) {
    if (k) Utilities.sleep(5000 * k);
    const x = syncReq([{ url: cfg.motor + (cfg.motor.includes('?') ? '&' : '?') + 't=' + Date.now() }])[0];
    if (x.err) { erro = 'não consegui ir buscar o motor: ' + x.err; continue; }
    if (x.code !== 200) { erro = 'não encontrei o alertas-motor.js no site (' + x.code + ')'; continue; }
    try { const m = compila(x.text); try { fs.writeFileSync(MOTOR_F + '.tmp', x.text); fs.renameSync(MOTOR_F + '.tmp', MOTOR_F); } catch (e) {} return m; }
    catch (e) { erro = 'o alertas-motor.js do site tem um erro: ' + (e.message || e); break; }
  }
  try { const st = fs.statSync(MOTOR_F), m = compila(fs.readFileSync(MOTOR_F, 'utf8')); log('aviso: ' + erro + ' — usei o motor guardado de ' + new Date(st.mtimeMs).toISOString().slice(0, 16).replace('T', ' ')); return m; }
  catch (e) { throw new Error(erro + ' (e não há motor guardado)'); }
}
const OPT = () => ({ chave: cfg.chave, host: 'server', lim: cfg.lim || undefined });

function volta() {
  const t = Date.now();
  try {
    const hb = motor().vigiar(OPT());
    if (hb && hb.skip) log('—', hb.skip);
    else if (hb) log(`volta ok · ${hb.done ? hb.done.length : 0} de ${hb.act != null ? hb.act : hb.favs} ativos · ${Math.round((Date.now() - t) / 1000)} s` + (hb.off ? ' · ' + hb.off : '') + (hb.err && hb.err.length ? ' · avisos: ' + hb.err.slice(0, 3).join(' | ') : ''));
    return true;
  } catch (e) { log('ERRO na volta:', (e && e.stack) || e); return false; }
}

const cmd = process.argv[2] || '';
if (cmd === 'testar') { try { log(motor().testar(OPT())); process.exit(0); } catch (e) { log('ERRO:', e.message || e); process.exit(1); } }
else if (cmd === 'recomecar') { props = {}; saveProps(); cache = {}; saveCache(); log('memória local apagada'); process.exit(0); }
else if (cmd === 'uma') { process.exit(volta() ? 0 : 1); }
else {
  const EVERY = Math.max(60e3, (cfg.minutos || 5) * 60e3);
  log('vigia no servidor a arrancar — uma volta a cada ' + EVERY / 60e3 + ' min');
  const loop = () => { volta(); const now = Date.now(), next = Math.ceil((now + 5e3) / EVERY) * EVERY + 20e3; setTimeout(loop, next - now); };
  loop();
}
