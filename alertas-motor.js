// alertas-motor.js — vigia do Scanner de Estrutura (gerado; não editar à mão). 2026-12-02T14:35:14Z
// Motor de estrutura de mercado (estilo ICT, quebras confirmadas por fecho do corpo)
// candles: [{t, o, h, l, c, v}] apenas velas FECHADAS, por ordem cronológica
(function (root) {
  const DEFAULTS = {
    lockBars: 2,      // velas sem novo extremo para fixar o topo/fundo da perna (início do recuo)
    minRetraceAtr: 0, // recuo mínimo (em ATR) para o extremo contar como swing: maior = escala externa
    pivotLen: 2,      // pivots usados só para arrancar a estrutura no início dos dados
    confirm: 1,       // fechos consecutivos para confirmar uma quebra (1 ou 2)
    volMult: 1.5,     // volume da vela da quebra >= volMult x média => "com volume"
    volLen: 20,
    atrLen: 14,
    requireDisp: false, // a quebra só conta com displacement (vela forte, FVG ou continuação)
    dispAtr: 1.0,       // vela forte: corpo >= dispAtr x ATR e >= 60% da vela; continuação: fecho >= dispAtr x ATR para lá do nível
    contBars: 3,        // velas de espera por continuação quando a vela da quebra não é forte
    fvgMinAtr: 0.3,     // FVG só conta como displacement se tiver pelo menos 0,3 x ATR
    contAtr: 1.0,       // continuação: fecho pelo menos contAtr x ATR para lá do nível
    closeMarginAtr: 0.3, // o fecho tem de ficar claramente para lá do nível (>= 0,3 x ATR); "logo acima" não chega
    acceptBars: 1,      // velas seguintes que também têm de fechar para lá do nível (aceitação); fechar de volta = sweep
    failBars: 4,
    legRatio: 0,        // swing pela proporção da perna: recuo >= legRatio x tamanho da perna que o formou (0 = só ATR)
    logScale: true,     // recuos dos swings medidos em % (escala log), não em dólares: num ativo que caiu de 368 para 45 o ATR em dólares ficava insuflado e "apagava" swings de +150%
    holdBars: 2,        // aceitação prolongada: N fechos seguidos para lá do nível (com margem) também confirmam a quebra        // quebra falhada: se nas N velas seguintes o preço fechar de volta para lá do nível, a quebra é anulada (0 = desligado)
  };

  // Displacement: 'ok' (conta), 'wait' (à espera de continuação) ou 'reject' (não conta)
  function makeDisp(candles, atr, fvgs, o) {
    const fn = function (dir, level, i, j) {
      const c = candles; fn.why = null;
      for (let k = i + 1; k <= j; k++) if (dir === 1 ? c[k].c <= level : c[k].c >= level) return 'reject';  // voltou para dentro
      const why = crit(dir, level, i, j);
      // o fecho atual tem de estar claramente para lá do nível, e já ter sido aceite pelas velas seguintes
      if (why && dir * (c[j].c - level) >= o.closeMarginAtr * (atr[i] || 0) && j - i >= o.acceptBars) { fn.why = why; return 'ok'; }
      return j - i >= Math.max(o.contBars, o.acceptBars) ? 'reject' : 'wait';
    };
    const crit = function (dir, level, i, j) {
      const c = candles;
      for (let k = i; k <= j; k++) {
        const body = c[k].c - c[k].o, rng = c[k].h - c[k].l || 1e-12;
        if (Math.sign(body) === dir && Math.abs(body) >= o.dispAtr * (atr[k] || 0) && Math.abs(body) / rng >= 0.6) return k === i ? 'vela forte' : 'vela forte a seguir';
      }
      // FVG de displacement: no sentido da quebra e com tamanho relevante (>= fvgMinAtr x ATR)
      if (fvgs.some((f) => f.dir === dir && f.created <= j && f.mid >= i - 1 && f.mid <= j && f.top - f.bot >= o.fvgMinAtr * (atr[f.created] || 0))) return 'FVG';
      if (dir * (c[j].c - level) >= o.contAtr * (atr[i] || 0)) return 'continuação';
      // aceitação prolongada: N fechos seguidos sem voltar para dentro do nível (a margem é verificada no fecho atual)
      if (o.holdBars > 0 && j - i >= o.holdBars - 1) return 'aceitação';
      return null;
    };
    return fn;
  }

  const hasMan = (ov) => !!(ov && ((ov.add && ov.add.size) || ov.start || (ov.yesBreak && ov.yesBreak.size)));

  function analyze(candles, options) {
    const o = Object.assign({}, DEFAULTS, options || {});
    const n = candles.length;
    const res = { n, swings: [], breaks: [], sweeps: [], fvgs: [], rejected: [], pending: null, state: null };
    if (options && options.ov && options.ov.blank && !options.ov.start && !(options.ov.add && options.ov.add.size)) { res.blank = true; return res; }   // estrutura apagada: à espera do ponto de partida
    if (n < 3 || (n < 10 && !hasMan(options && options.ov))) return res;   // séries curtas (ex.: anual): só com marcações manuais
    const H = (i) => candles[i].h, L = (i) => candles[i].l, C = (i) => candles[i].c;

    const pr = prep(candles, o), atr = pr.atr, volAvg = pr.volAvg;
    const fvgs = o.ov && o.ov.ignFvg && o.ov.ignFvg.size ? pr.fvgs.filter((f) => !o.ov.ignFvg.has(candles[f.mid].t)) : pr.fvgs;   // FVGs ignorados à mão
    res.fvgs = fvgs;
    const disp = makeDisp(candles, atr, fvgs, o);
    let pend = null, block = null;   // quebra à espera de displacement; nível bloqueado após rejeição
    const ov = o.ov || null, T = (i) => candles[i].t;
    const forcedNo = (i) => !!(ov && ov.noBreak && ov.noBreak.has(T(i)));
    const forcedYes = (i) => !!(ov && ov.yesBreak && ov.yesBreak.has(T(i)));
    const tagWhy = (w) => { const b = res.breaks[res.breaks.length - 1]; if (b) b.why = w; };

    const isPH = (i) => { if (i - o.pivotLen < 0 || i + o.pivotLen >= n) return false;
      for (let k = 1; k <= o.pivotLen; k++) { if (H(i - k) >= H(i) || H(i + k) > H(i)) return false; } return true; };
    const isPL = (i) => { if (i - o.pivotLen < 0 || i + o.pivotLen >= n) return false;
      for (let k = 1; k <= o.pivotLen; k++) { if (L(i - k) <= L(i) || L(i + k) < L(i)) return false; } return true; };
    // pontos ignorados à mão: essas velas não podem ser topo/fundo estrutural (o extremo passa para a vela seguinte mais alta/baixa)
    const ignP = (i) => !!(o.ov && o.ov.ign && o.ov.ign.size && o.ov.ign.has(candles[i].t));
    const lowest = (a, b) => { let m = -1; for (let i = a; i <= b; i++) if (!ignP(i) && (m < 0 || L(i) < L(m))) m = i; if (m < 0) m = a; return { p: L(m), i: m }; };
    const highest = (a, b) => { let m = -1; for (let i = a; i <= b; i++) if (!ignP(i) && (m < 0 || H(i) > H(m))) m = i; if (m < 0) m = a; return { p: H(m), i: m }; };
    const lowestRaw = (a, b) => { let m = a; for (let i = a; i <= b; i++) if (L(i) < L(m)) m = i; return { p: L(m), i: m }; };
    const highestRaw = (a, b) => { let m = a; for (let i = a; i <= b; i++) if (H(i) > H(m)) m = i; return { p: H(m), i: m }; };

    let trend = 0, kind = null;      // trend: 1 ascendente, -1 descendente; kind: 'BOS' | 'CHoCH'
    let prot = null;                 // nível protegido (fecho para lá dele inverte a estrutura)
    let ext = null;                  // extremo da perna atual (topo F numa subida, fundo numa descida)
    let target = null;               // nível que tem de ser quebrado para continuar a tendência
    let lastPH = null, lastPL = null, lastBroken = null;
    let cntWith = 0, cntAgainst = 0;
    let counter = null;              // extremo contrário desde o topo/fundo da perna (mede o recuo)
    const sweptLevels = new Set();
    const swing = (type, pt) => { if (!res.swings.some((s) => s.i === pt.i && s.type === type)) res.swings.push({ type, i: pt.i, p: pt.p }); };
    const addBreak = (type, dir, level, from, conf, i0) => {
      const i = i0 == null ? conf - o.confirm + 1 : i0;
      res.breaks.push({ type, dir, level, from, i, conf });
      lastBroken = level;
    };

    // trace: estado vela a vela (só com informação disponível até essa vela) — usado no teste histórico
    if (o.trace) res.trace = new Array(n);
    const rec = (j) => { res.trace[j] = { trend, kind, prot: prot && { p: prot.p, i: prot.i }, ext: ext && { p: ext.p, i: ext.i }, lb: res.breaks[res.breaks.length - 1] || null }; };
    const ms = manualSetup(candles, ov), s0 = ms.s0;
    const firstClose = (lvl, dir, a, b) => { for (let q = a; q <= b; q++) if (dir === 1 ? C(q) > lvl : C(q) < lvl) return q; return b; };
    let lastManH = null, lastManL = null;
    const lastMarked = !!(ov && ov.add && n > 0 && ov.add.has(T(n - 1)));   // marcação manual na última vela fechada
    for (let j = 0; j < n + (lastMarked ? 1 : 0); j++) {
      if (o.trace && j > 0) rec(j - 1);
      if (s0 >= 0 && j <= s0) {          // antes do ponto de partida não há estrutura
        if (j === s0) {
          const pt = ms.side === 'H' ? { p: H(j), i: j } : { p: L(j), i: j };
          res.swings.push({ type: ms.side, i: j, p: pt.p, manual: true, manualLabel: ms.label || 'Início', start: true, anchor: !!ms.anchor });
          if (ms.side === 'H') { lastPH = pt; lastManH = pt; } else { lastPL = pt; lastManL = pt; }
          // o início já diz o sentido: num fundo começa a subir, num topo começa a descer (protegido no próprio início)
          trend = ms.side === 'H' ? -1 : 1; prot = pt; ext = pt; target = null; counter = null; kind = null;
        }
        continue;
      }
      // 0) swing marcado à mão na vela anterior
      if (ov && ov.add && j >= 1 && ov.add.has(T(j - 1)) && (s0 < 0 || j - 1 > s0)) {
        const k = j - 1, lab = ov.add.get(T(k));
        const top = lab === 'HH' || lab === 'LH' || lab === 'H';
        const nd = lab === 'HH' || lab === 'HL' ? 1 : lab === 'LH' || lab === 'LL' ? -1 : (top ? 1 : -1);
        const pt = top ? { p: H(k), i: k } : { p: L(k), i: k };
        const was = trend;
        if (lab === 'HH' || lab === 'LL') {
          const ref = was === nd && target && target.i < k ? target : null;   // só um topo/fundo já confirmado conta como nível quebrado; a perna em curso não
          if (was === -nd && prot && nd * (pt.p - prot.p) > 0) {
            res.breaks.push({ type: 'CHoCH', dir: nd, level: prot.p, from: prot.i, i: firstClose(prot.p, nd, prot.i + 1, k), conf: Math.min(j, n - 1), manual: true, why: 'manual', mark: T(k) });
            lastBroken = prot.p; kind = 'CHoCH';
          } else if (ref && ref.i < k && nd * (pt.p - ref.p) > 0) {
            res.breaks.push({ type: 'BOS', dir: nd, level: ref.p, from: ref.i, i: firstClose(ref.p, nd, ref.i + 1, k), conf: Math.min(j, n - 1), manual: true, why: 'manual', mark: T(k) });
            lastBroken = ref.p; kind = 'BOS';
          } else kind = was === -nd ? 'CHoCH' : (kind || 'BOS');
          // novo nível protegido: o fundo (topo) marcado à mão desde a referência anterior, senão o extremo contrário
          const from = Math.max(0, s0, ref ? ref.i : prot ? prot.i : 0);
          const manOpp = nd === 1 ? lastManL : lastManH;
          let np = manOpp && manOpp.i >= from && manOpp.i < k ? manOpp : (k > from ? (nd === 1 ? lowest(from, k - 1) : highest(from, k - 1)) : null);
          if (np) { if (!(manOpp && np === manOpp)) { const ty = nd === 1 ? 'L' : 'H', had = res.swings.some((s) => s.i === np.i && s.type === ty); swing(ty, np); if (!had) { const fs = res.swings.find((s) => s.i === np.i && s.type === ty); if (fs) fs.filled = true; } } prot = np; }   // filled: ponto que a app pôs sozinha entre as tuas marcas
          else if (!prot) prot = nd === 1 ? { p: L(k), i: k } : { p: H(k), i: k };
          trend = nd; ext = { p: pt.p, i: k }; target = { p: pt.p, i: k }; counter = null;
        } else {
          if (was !== nd) kind = was ? 'CHoCH' : 'BOS';
          const prevExt = was === nd && ext && ext.i < k ? ext : (was === nd ? target : null);
          trend = nd; prot = pt;
          target = prevExt ? { p: prevExt.p, i: prevExt.i } : null;
          ext = nd === 1 ? highest(k, j - 1 >= k ? j - 1 : k) : lowest(k, j - 1 >= k ? j - 1 : k); counter = null;
          // HL/LH marcado antes de o topo/fundo da perna ser ultrapassado: a perna continua a ir até esse topo/fundo
          if (prevExt && (nd === 1 ? prevExt.p > ext.p : prevExt.p < ext.p)) ext = { p: prevExt.p, i: prevExt.i };
        }
        const ex = res.swings.findIndex((s) => s.i === k && s.type === (top ? 'H' : 'L'));
        if (ex >= 0) res.swings.splice(ex, 1);
        res.swings.push({ type: top ? 'H' : 'L', i: k, p: pt.p, conf: Math.min(j, n - 1), manual: true, manualLabel: lab.length === 2 ? lab : null });
        if (top) lastManH = pt; else lastManL = pt;
        pend = null; block = null; cntWith = cntAgainst = 0;
      }
      if (j === n) break;   // vela extra só para fechar uma marcação manual na última vela fechada
      // 1) atualizar o extremo da perna
      const frozen = ms.manAt(j);   // troço manual: o extremo da perna fica nas tuas marcas
      if (trend === 1 && !frozen) { if (H(j) > ext.p) { ext = { p: H(j), i: j }; counter = L(j); } else counter = Math.min(counter == null ? L(j) : counter, L(j)); }
      if (trend === -1 && !frozen) { if (L(j) < ext.p) { ext = { p: L(j), i: j }; counter = H(j); } else counter = Math.max(counter == null ? H(j) : counter, H(j)); }
      // 2) pivots (só para o arranque) e fixação do alvo após o recuo começar
      const pv = j - o.pivotLen;
      if (pv > s0 && pv >= 0 && !ignP(pv)) { if (isPH(pv)) lastPH = { p: H(pv), i: pv }; if (isPL(pv)) lastPL = { p: L(pv), i: pv }; }
      if (trend !== 0 && !target && j - ext.i >= o.lockBars && !ignP(ext.i) && !ms.manAt(j)) {   // topo/fundo ignorado: não é alvo de quebra

        const LG = !!pr.atrL, f = LG ? Math.log : (x) => x;   // em escala log os recuos e a perna são medidos em %
        const a = (LG ? pr.atrL[ext.i] || pr.atrL[j] : atr[ext.i] || atr[j]) || 0;
        const retr = counter == null ? 0 : Math.abs(f(ext.p) - f(counter));
        const need = !(o.legRatio > 0) ? o.minRetraceAtr * a
          : Math.max((o.floorAtr == null ? 1 : o.floorAtr) * a, Math.min(o.minRetraceAtr * a, o.legRatio * Math.abs(f(ext.p) - f(prot ? prot.p : ext.p))));
        if (retr >= need) target = { p: ext.p, i: ext.i };
      }

      if (ms.manAt(j)) continue;   // troço manual: só as marcas do utilizador
      // 3) arranque
      if (trend === 0) {
        if (lastPH && C(j) > lastPH.p) {
          const pl = lowest(lastPH.i, j); swing('H', lastPH); swing('L', pl);
          trend = 1; kind = 'BOS'; prot = pl; ext = highest(pl.i, j); target = null; counter = null;
          res.breaks.push({ type: 'BOS', dir: 1, level: lastPH.p, from: lastPH.i, i: j, conf: j, init: true }); lastBroken = lastPH.p;
        } else if (lastPL && C(j) < lastPL.p) {
          const ph = highest(lastPL.i, j); swing('L', lastPL); swing('H', ph);
          trend = -1; kind = 'BOS'; prot = ph; ext = lowest(ph.i, j); target = null; counter = null;
          res.breaks.push({ type: 'BOS', dir: -1, level: lastPL.p, from: lastPL.i, i: j, conf: j, init: true }); lastBroken = lastPL.p;
        }
        continue;
      }

      const d = trend;
      // sweeps: a wick passa o nível mas o corpo fecha para dentro
      const beyond = (lvl, dir, x) => (dir === 1 ? x > lvl : x < lvl);
      if (target && beyond(target.p, d, d === 1 ? H(j) : L(j)) && !beyond(target.p, d, C(j))) {
        const key = 't' + target.i; if (!sweptLevels.has(key)) { sweptLevels.add(key); res.sweeps.push({ dir: d, level: target.p, from: target.i, i: j, what: 'extremo' }); }
      }
      if (beyond(prot.p, -d, d === 1 ? L(j) : H(j)) && !beyond(prot.p, -d, C(j))) {
        const key = 'p' + prot.i; if (!sweptLevels.has(key)) { sweptLevels.add(key); res.sweeps.push({ dir: -d, level: prot.p, from: prot.i, i: j, what: 'protegido' }); }
      }

      const doCHoCH = (i0) => {             // CHoCH: a estrutura inverte
        // topo/fundo ignorado à mão: não aparece como ponto, mas o preço continua a ser a origem da nova tendência
        if (!ignP(ext.i)) swing(d === 1 ? 'H' : 'L', ext);
        addBreak('CHoCH', -d, prot.p, prot.i, j, i0);
        trend = -d; kind = 'CHoCH';
        prot = ext;
        const a2 = Math.min(prot.i + 1, j);
        ext = trend === 1 ? highest(a2, j) : lowest(a2, j);
        target = null; cntAgainst = cntWith = 0; counter = null;
        return true;
      };
      const doBOS = (i0) => {               // BOS: a tendência continua
        const segA = ms.segs.length ? ms.segs.filter((s) => s.i <= j).slice(-1)[0] : null;   // início do troço automático atual
        const a = Math.min(Math.max(target.i + 1, segA && segA.mode === 'auto' && segA.i > s0 ? segA.i : 0), j);
        const np = d === 1 ? lowestRaw(a, j) : highestRaw(a, j);
        // o recuo que esta quebra criaria (HL/LH) foi ignorado à mão: a quebra não conta (fica como sweep)
        if (ignP(np.i)) { res.rejected.push({ type: 'BOS', dir: d, level: target.p, from: target.i, i: i0 == null ? j - o.confirm + 1 : i0, end: j, manual: true, ign: true, ignAt: np.i }); block = { dir: d, level: target.p }; cntAgainst = cntWith = 0; return false; }
        // o swing marcado é o extremo real da perna (pode ter varrido o nível com a wick)
        const top = ms.manAt(target.i) ? target : d === 1 ? highest(target.i, Math.max(target.i, np.i - 1)) : lowest(target.i, Math.max(target.i, np.i - 1));
        swing(d === 1 ? 'H' : 'L', top); swing(d === 1 ? 'L' : 'H', np);
        addBreak('BOS', d, target.p, target.i, j, i0);
        kind = 'BOS'; prot = np;
        ext = d === 1 ? highest(np.i, j) : lowest(np.i, j);
        target = null; cntAgainst = cntWith = 0; counter = null;
        return true;
      };

      // quebra à espera de displacement
      if (pend) {
        const st = forcedYes(pend.i) ? 'ok' : disp(pend.dir, pend.level, pend.i, j);
        if (st === 'ok') { const w = forcedYes(pend.i) ? 'manual' : disp.why; const okB = pend.type === 'CHoCH' ? doCHoCH(pend.i) : target ? doBOS(pend.i) : false; if (okB) tagWhy(w); pend = null; continue; }
        if (st === 'wait') continue;
        res.rejected.push(Object.assign({ end: j }, pend)); block = { dir: pend.dir, level: pend.level }; pend = null;
      }
      if (block && !beyond(block.level, block.dir, C(j))) block = null;   // voltou para dentro: o nível pode voltar a ser quebrado

      const blocked = (lvl, dir) => block && block.dir === dir && block.level === lvl;
      cntAgainst = beyond(prot.p, -d, C(j)) && !blocked(prot.p, -d) ? cntAgainst + 1 : 0;
      cntWith = target && beyond(target.p, d, C(j)) && !blocked(target.p, d) ? cntWith + 1 : 0;

      const trigger = (type, dir, level, from) => {
        const i0 = j - o.confirm + 1;
        // nível marcado como "não foi quebrado" (ignoraste o HH/LL que essa quebra criava): nunca conta enquanto for este o nível
        const lk = T(from) + '|' + dir;
        const lkFull = ov && ov.noLvl && [...ov.noLvl].find((s) => typeof s === 'string' && (s === lk || s.startsWith(lk + '|')));
        if (lkFull) {
          const last = res.rejected[res.rejected.length - 1];
          if (last && last.lvl === lkFull) last.end = j; else res.rejected.push({ type, dir, level, from, i: i0, end: j, manual: true, lvl: lkFull });
          if (type === 'BOS' && target && !ignP(target.i)) swing(dir === 1 ? 'H' : 'L', target);   // o nível continua a ser um ponto da estrutura
          block = { dir, level }; cntAgainst = cntWith = 0; return;
        }
        if (forcedNo(i0)) { res.rejected.push({ type, dir, level, from, i: i0, end: j, manual: true }); block = { dir, level }; cntAgainst = cntWith = 0; return; }
        if (forcedYes(i0) || !o.requireDisp) { const okB = type === 'CHoCH' ? doCHoCH(i0) : doBOS(i0); if (okB && forcedYes(i0)) res.breaks[res.breaks.length - 1].manual = true; return; }
        const st = disp(dir, level, i0, j);
        if (st === 'ok') { const w = disp.why; const okB = type === 'CHoCH' ? doCHoCH(i0) : doBOS(i0); if (okB) tagWhy(w); return; }
        const pd = { type, dir, level, from, i: i0 };
        if (st === 'wait') pend = pd;
        else { res.rejected.push(Object.assign({ end: j }, pd)); block = { dir, level }; }
        cntAgainst = cntWith = 0;
      };
      if (cntAgainst >= o.confirm) trigger('CHoCH', -d, prot.p, prot.i);
      else if (cntWith >= o.confirm) trigger('BOS', d, target.p, target.i);
    }

    if (o.trace && n) rec(n - 1);
    if (pend) res.pending = Object.assign({ waited: n - 1 - pend.i, left: o.contBars - (n - 1 - pend.i) }, pend);
    // o extremo da perna já confirmado pelo recuo (alvo) também é um swing, mesmo antes de ser quebrado
    res.segs = ms.segs;
    if (target && !ms.lastIsMan && !res.swings.some((s) => s.i === target.i)) res.swings.push({ type: trend === 1 ? 'H' : 'L', i: target.i, p: target.p, provisional: true });
    labelStructural(res.swings, res.breaks);   // um fundo abaixo do anterior só é LL se houve quebra (senão foi sweep: HL)
    anchorRefLabel(res.swings, ms);
    enrich(res, candles, atr, volAvg, o);
    res.state = { trend, kind, prot, ext, target, lastBroken };
    markInvalidSweeps(res);
    return res;
  }


  function prep(candles, o) {
    const n = candles.length;
    const H = (i) => candles[i].h, L = (i) => candles[i].l, C = (i) => candles[i].c;
    // ATR (Wilder) e média de volume das velas anteriores
    const atr = new Array(n).fill(null), volAvg = new Array(n).fill(null);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const tr = i === 0 ? H(i) - L(i) : Math.max(H(i) - L(i), Math.abs(H(i) - C(i - 1)), Math.abs(L(i) - C(i - 1)));
      if (i < o.atrLen) { acc += tr; if (i === o.atrLen - 1) atr[i] = acc / o.atrLen; }
      else atr[i] = (atr[i - 1] * (o.atrLen - 1) + tr) / o.atrLen;
    }
    // o mesmo ATR, mas em escala log (fração do preço), para medir recuos em %
    let atrL = null;
    if (o.logScale !== false && candles.every((c) => c.l > 0 && c.h > 0 && c.c > 0)) {
      atrL = new Array(n).fill(null); let a2 = 0; const lH = (i) => Math.log(H(i)), lL = (i) => Math.log(L(i)), lC = (i) => Math.log(C(i));
      for (let i = 0; i < n; i++) {
        const tr = i === 0 ? lH(i) - lL(i) : Math.max(lH(i) - lL(i), Math.abs(lH(i) - lC(i - 1)), Math.abs(lL(i) - lC(i - 1)));
        if (i < o.atrLen) { a2 += tr; if (i === o.atrLen - 1) atrL[i] = a2 / o.atrLen; }
        else atrL[i] = (atrL[i - 1] * (o.atrLen - 1) + tr) / o.atrLen;
      }
    }
    let vs = 0;
    for (let i = 0; i < n; i++) {
      if (i >= o.volLen) volAvg[i] = vs / o.volLen;
      vs += candles[i].v || 0;
      if (i >= o.volLen) vs -= candles[i - o.volLen].v || 0;
    }
    // Fair value gaps (padrão de 3 velas) e respetivo preenchimento
    const fvgs = [];
    for (let i = 2; i < n; i++) {
      if (L(i) > H(i - 2)) fvgs.push({ dir: 1, top: L(i), bot: H(i - 2), mid: i - 1, created: i, atr: atr[i - 1] || atr[i] || null });
      if (H(i) < L(i - 2)) fvgs.push({ dir: -1, top: L(i - 2), bot: H(i), mid: i - 1, created: i, atr: atr[i - 1] || atr[i] || null });
    }
    for (const f of fvgs) {
      f.filled = null; f.touched = false;
      for (let j = f.created + 1; j < n; j++) {
        if (f.dir === 1) { if (L(j) <= f.top) f.touched = true; if (L(j) <= f.bot) { f.filled = j; break; } }
        else { if (H(j) >= f.bot) f.touched = true; if (H(j) >= f.top) { f.filled = j; break; } }
      }
    }
    return { atrL, atr, volAvg, fvgs };
  }

  // FVG "vivos": guarda quanto de cada FVG já foi preenchido e encolhe-o à parte que falta; preenchido a ≥ 75% conta como preenchido (filled = vela).
  // Corre DEPOIS da estrutura (a deteção de quebras fortes usa o tamanho original). Idempotente.
  function fvgLive(res, candles, k) {
    k = k == null ? 0.75 : k; if (!res || !res.fvgs) return res; const n = candles.length;
    for (const f of res.fvgs) {
      if (f.top0 == null) { f.top0 = f.top; f.bot0 = f.bot; }
      const top = f.top0, bot = f.bot0, sz = top - bot; let rt = top, rb = bot, fl = null;
      for (let j = f.created + 1; j < n && sz > 0; j++) {
        if (f.dir === 1) { rt = Math.min(rt, candles[j].l); if ((top - rt) / sz >= k) { fl = j; break; } }
        else { rb = Math.max(rb, candles[j].h); if ((rb - bot) / sz >= k) { fl = j; break; } }
      }
      f.filled = fl; f.fillPct = sz > 0 ? Math.max(0, Math.min(1, f.dir === 1 ? (top - rt) / sz : (rb - bot) / sz)) : 1;
      f.top = fl == null ? Math.max(rt, bot) : top; f.bot = fl == null ? Math.min(rb, top) : bot;
    }
    return res;
  }

  // rótulos HH/HL/LH/LL

  // ponto de partida manual e zona manual (do início até à última marca só contam as marcas do utilizador)
  // ponto de partida e modos (manual / automático) por troços: cada troço vai de uma mudança de modo até à seguinte
  function manualSetup(candles, ov) {
    const n = candles.length, r = { s0: -1, side: null, lastMan: -1, label: null, segs: [], manAt: () => false };
    if (!ov) return r;
    const idxOf = (t) => { let lo = 0, hi = n - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (candles[m].t === t) return m; if (candles[m].t < t) lo = m + 1; else hi = m - 1; } return -1; };
    const firstAtOrAfter = (t) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (candles[m].t < t) lo = m + 1; else hi = m; } return lo; };
    let mode0 = null;
    if (ov.start && ov.start.t != null) {
      const k = idxOf(ov.start.t);
      if (k >= 0 && k < n - 1) { r.s0 = k; r.side = ov.start.side === 'H' ? 'H' : 'L'; mode0 = ov.start.mode || 'legacy'; if (ov.start.anchor) { r.anchor = true; r.ref = ov.start.ref && ov.start.ref.p > 0 ? ov.start.ref : null; r.label = /^(HH|HL|LH|LL)$/.test(ov.start.label || '') ? ov.start.label : null; } }
    }
    // estrutura apagada e o utilizador marcou pontos sem escolher o início: a primeira marca passa a ser o início (manual)
    if (r.s0 < 0 && ov.blank && ov.add && ov.add.size) {
      for (let i = 0; i < n - 1; i++) if (ov.add.has(candles[i].t)) { const lab = ov.add.get(candles[i].t); r.s0 = i; r.side = lab === 'HH' || lab === 'LH' || lab === 'H' ? 'H' : 'L'; r.label = lab.length === 2 ? lab : null; mode0 = 'man'; break; }
    }
    if (r.s0 < 0) return r;
    if (ov.add) for (let i = r.s0 + 1; i < n; i++) if (ov.add.has(candles[i].t)) r.lastMan = i;
    // troços: o início abre o primeiro; cada mudança de modo (depois do início) abre o seguinte
    const segs = [];
    if (mode0 === 'legacy') { if (r.lastMan < 0) segs.push({ i: r.s0, mode: 'auto' }); else { segs.push({ i: r.s0, mode: 'man' }); if (r.lastMan + 1 < n) segs.push({ i: r.lastMan + 1, mode: 'auto', implicit: true }); } }
    else segs.push({ i: r.s0, mode: mode0 });
    if (mode0 !== 'legacy' && ov.modes && ov.modes.length) {
      for (const m of ov.modes.slice().sort((a, b) => a.t - b.t)) { const i = firstAtOrAfter(m.t); if (i > r.s0 && i < n) segs.push({ i, mode: m.mode === 'man' ? 'man' : 'auto' }); }
    }
    r.segs = segs;
    const modeAt = (j) => { let md = null; for (const s of r.segs) { if (s.i <= j) md = s.mode; else break; } return md; };
    r.manAt = (j) => j >= r.s0 && modeAt(j) === 'man';
    r.lastIsMan = r.segs.length ? r.segs[r.segs.length - 1].mode === 'man' : false;
    return r;
  }

  function labelSwings(swings) {
    swings.sort((a, b) => a.i - b.i);
    let pH = null, pL = null;
    for (const s of swings) {
      if (s.manualLabel) { s.label = s.manualLabel; if (s.type === 'H') pH = s.p; else pL = s.p; continue; }
      if (s.type === 'H') { s.label = pH == null ? 'H' : s.p > pH ? 'HH' : 'LH'; pH = s.p; }
      else { s.label = pL == null ? 'L' : s.p < pL ? 'LL' : 'HL'; pL = s.p; }
    }
  }

  // rótulos estruturais: um topo acima do anterior só é HH se houve quebra aceite na perna (ou a tendência já era de subida);
  // se só passou por sweep / quebra falhada numa descida, continua a ser LH. Espelho para os fundos.
  function labelStructural(swings, breaks) {
    swings.sort((a, b) => a.i - b.i);
    const trendAt0 = (i) => { let t = 0, bi = -1; for (const b of breaks) if (b.i <= i && b.i >= bi) { t = b.dir; bi = b.i; } return t; };
    // leitura retroativa: quando uma viragem (CHoCH) é aceite, os swings desde o extremo de onde partiu essa perna
    // até à quebra já pertencem ao movimento novo (ex.: fundos cada vez mais baixos antes do CHoCH ▼ são LL, não HL)
    const retro = [];
    const bs = breaks.slice().sort((a, b) => a.i - b.i);
    bs.forEach((b, n) => {
      if (b.type !== 'CHoCH') return;
      const prevI = n > 0 ? bs[n - 1].i : -1;
      let org = null;
      for (const s of swings) if (s.i > prevI && s.i < b.i && s.type === (b.dir === -1 ? 'H' : 'L') && (!org || (b.dir === -1 ? s.p > org.p : s.p < org.p))) org = s;
      if (org) retro.push({ from: org.i, to: b.i, dir: b.dir });
    });
    const trendAt = (i) => { for (const r of retro) if (i > r.from && i < r.to) return r.dir; return trendAt0(i); };
    let pH = null, pL = null, lastOpp = { H: null, L: null };
    for (const s of swings) {
      const legStart = s.type === 'H' ? lastOpp.L : lastOpp.H;
      if (s.manualLabel) { s.label = s.manualLabel; if (s.type === 'H') { pH = s.p; lastOpp.H = s.i; } else { pL = s.p; lastOpp.L = s.i; } continue; }
      if (s.type === 'H') {
        if (pH == null) s.label = 'H';
        else if (s.p > pH) {
          const brk = breaks.some((b) => b.dir === 1 && b.i <= s.i && (legStart == null || b.i > legStart));
          s.label = brk || trendAt(s.i) === 1 ? 'HH' : 'LH';
        } else s.label = 'LH';
        pH = s.p; lastOpp.H = s.i;
      } else {
        if (pL == null) s.label = 'L';
        else if (s.p < pL) {
          const brk = breaks.some((b) => b.dir === -1 && b.i <= s.i && (legStart == null || b.i > legStart));
          s.label = brk || trendAt(s.i) === -1 ? 'LL' : 'HL';
        } else s.label = 'HL';
        pL = s.p; lastOpp.L = s.i;
      }
    }
  }

  // detalhe de cada quebra: FVG, volume, tipo de vela
  // sweep invalidado: o mesmo nível acabou por ser quebrado (no mesmo sentido) depois do sweep — afinal não foi recolha de liquidez
  function markInvalidSweeps(res) {
    for (const sw of res.sweeps) sw.invalid = res.breaks.some((b) => b.dir === sw.dir && b.i >= sw.i && b.dir * (b.level - sw.level) >= -1e-9 * Math.abs(sw.level));   // quebra posterior no mesmo sentido, nesse nível ou para lá dele
  }
  function enrich(res, candles, atr, volAvg, o) {
    const n = candles.length;
    for (const b of res.breaks) {
      const i = b.i, c = candles[i];
      const f = res.fvgs.find((x) => x.dir === b.dir && x.mid >= i - 1 && x.mid <= Math.max(i, b.conf || i) + 1);   // FVG criado pela quebra (até à vela que a confirmou)
      b.fvg = f ? 'sim' : i + 2 >= n ? 'pendente' : 'não';
      b.volRatio = volAvg[i] ? (c.v || 0) / volAvg[i] : null;
      b.volume = b.volRatio == null ? '—' : b.volRatio >= o.volMult ? 'sim' : 'não';
      const body = Math.abs(c.c - c.o), range = c.h - c.l || 1e-12;
      b.bodyAtr = atr[i] ? body / atr[i] : null;
      b.candle = b.bodyAtr == null ? '—' : b.bodyAtr >= 1.0 && body / range >= 0.6 ? 'forte' : b.bodyAtr < 0.5 ? 'fraca' : 'normal';
      // a que distância do nível quebrado fechou a vela da quebra (em ATR); abaixo da margem = fecho colado
      b.closeAtr = atr[i] && b.level != null ? b.dir * (c.c - b.level) / atr[i] : null;
      b.closeTight = b.closeAtr != null && b.closeAtr < (o.closeMarginAtr || 0.3);
    }
  }

  // MOVIMENTO RECENTE: segue sempre os swings mais recentes.
  // Swings: zigzag — um topo/fundo fica confirmado quando o preço recua pelo menos minRetraceAtr x ATR.
  // Numa descida, vira para cima com fecho acima do último topo; numa subida, vira para baixo com fecho abaixo do último fundo.
  function analyzeRecent(candles, options) {
    const o = Object.assign({}, DEFAULTS, { minRetraceAtr: 2 }, options || {});
    const n = candles.length;
    const res = { n, swings: [], breaks: [], sweeps: [], fvgs: [], rejected: [], pending: null, state: null };
    if (options && options.ov && options.ov.blank && !options.ov.start && !(options.ov.add && options.ov.add.size)) { res.blank = true; return res; }   // estrutura apagada: à espera do ponto de partida
    if (n < 3 || (n < 20 && !hasMan(options && options.ov))) return res;
    const H = (i) => candles[i].h, L = (i) => candles[i].l, C = (i) => candles[i].c;
    const pr = prep(candles, o), atr = pr.atr, volAvg = pr.volAvg;
    const fvgs = o.ov && o.ov.ignFvg && o.ov.ignFvg.size ? pr.fvgs.filter((f) => !o.ov.ignFvg.has(candles[f.mid].t)) : pr.fvgs;   // FVGs ignorados à mão
    res.fvgs = fvgs;
    const disp = makeDisp(candles, atr, fvgs, o);
    let pend = null;   // quebra à espera de displacement
    // quebra em disputa: fechou claramente para lá do nível mas não foi aceite / falhou.
    // resolve-se pelo que o preço faz a seguir: fecho para lá do extremo da perna que quebrou = a quebra era real (conta desde a vela original);
    // fecho para lá do extremo do outro lado da perna = era mesmo sweep
    let dispute = null;
    let watch = null;  // última quebra, vigiada durante failBars velas
    // correções manuais (por hora da vela): ignorar swing, marcar swing, "não é quebra", "é quebra"
    const ov = o.ov || null, T = (i) => candles[i].t;
    const ignored = (i) => !!(ov && ov.ign && ov.ign.has(T(i)));
    const forcedNo = (i) => !!(ov && ov.noBreak && ov.noBreak.has(T(i)));
    const forcedYes = (i) => !!(ov && ov.yesBreak && ov.yesBreak.has(T(i)));
    const lowest = (a, b) => { let m = a; for (let i = a; i <= b; i++) if (L(i) < L(m)) m = i; return { p: L(m), i: m }; };
    const highest = (a, b) => { let m = a; for (let i = a; i <= b; i++) if (H(i) > H(m)) m = i; return { p: H(m), i: m }; };
    // swing: recuo >= legRatio x perna, mas nunca menos de floorAtr x ATR nem mais de minRetraceAtr x ATR (ATR insuflado em tendências fortes)
    // swings mínimos (timeframes curtos): numa lateralização o ATR de 14 velas encolhe e qualquer repique conta como swing;
    // com slowFloor > 0 o recuo nunca pode ser menor do que slowFloor x ATR médio das últimas 100 velas (que não encolhe)
    const LG = !!pr.atrL, F = LG ? Math.log : (x) => x, A = LG ? pr.atrL : atr;   // escala log: recuos em %
    const HH = (i) => F(H(i)), LLw = (i) => F(L(i)), CC = (i) => F(C(i));
    const slow = new Array(n).fill(null);
    if (o.slowFloor > 0) { let acc = 0; const q = []; for (let i = 0; i < n; i++) { const tr = i === 0 ? HH(i) - LLw(i) : Math.max(HH(i) - LLw(i), Math.abs(HH(i) - CC(i - 1)), Math.abs(LLw(i) - CC(i - 1))); q.push(tr); acc += tr; if (q.length > 100) acc -= q.shift(); slow[i] = acc / q.length; } }
    const sf = (i, j) => (o.slowFloor > 0 ? o.slowFloor * (slow[i] || slow[j] || 0) : 0);
    const thr = (i, j, leg) => {
      const a = A[i] || A[j] || (HH(j) - LLw(j));
      if (!(o.legRatio > 0)) return Math.max(o.minRetraceAtr * a, sf(i, j));
      return Math.max(sf(i, j), (o.floorAtr == null ? 1 : o.floorAtr) * a, Math.min(o.minRetraceAtr * a, o.legRatio * Math.abs(leg)));
    };
    let zLastH = H(0), zLastL = L(0);   // últimos pontos do zigzag (origem da perna atual)
    // o extremo da perna que quebrou estrutura é um ponto estrutural: basta o recuo mínimo (floorAtr) para contar como swing
    const flo = (i, j) => Math.max(sf(i, j), (o.floorAtr == null ? 1 : o.floorAtr) * (A[i] || A[j] || (HH(j) - LLw(j))));
    const brk = (dir, p) => o.breakSwing !== false && o.legRatio > 0 && trend === dir && lastBroken != null && dir * (p - lastBroken) > 0;

    let zdir = 0, hi = { p: H(0), i: 0 }, lo = { p: L(0), i: 0 };
    let lastSH = null, lastSL = null;
    let trend = 0, kind = null, lastBroken = null, cntUp = 0, cntDn = 0;

    // trace: estado vela a vela (causal) — usado no teste histórico
    const allBreaks = [];
    if (o.trace) res.trace = new Array(n);
    let tCache = null;
    const rec = (j) => {
      if (!trend) { res.trace[j] = { trend: 0 }; return; }
      const lb = res.breaks[res.breaks.length - 1];
      let pr = trend === 1 ? lastSL : lastSH;
      if (!pr || pr.broken || (lb && pr.i < lb.from)) pr = lb ? (trend === 1 ? lowest(lb.from, j) : highest(lb.from, j)) : null;
      if (!pr) { res.trace[j] = { trend: 0 }; return; }
      let ex;
      if (tCache && tCache.pi === pr.i && tCache.pp === pr.p && tCache.t === trend && tCache.j === j - 1) ex = trend === 1 ? (H(j) > tCache.ex.p ? { p: H(j), i: j } : tCache.ex) : (L(j) < tCache.ex.p ? { p: L(j), i: j } : tCache.ex);
      else ex = trend === 1 ? highest(pr.i, j) : lowest(pr.i, j);
      tCache = { pi: pr.i, pp: pr.p, t: trend, j, ex };
      res.trace[j] = { trend, kind, prot: { p: pr.p, i: pr.i }, ext: ex, lb: lb || null, pend: pend ? { dir: pend.dir, i: pend.i } : null };
    };
    const ms = manualSetup(candles, ov), s0 = ms.s0;
    const lastMarked = !!(ov && ov.add && n > 0 && ov.add.has(T(n - 1)));
    for (let j = 1; j < n + (lastMarked ? 1 : 0); j++) {
      if (o.trace && j > 1) rec(j - 1);
      if (s0 >= 0 && j <= s0) {          // antes do ponto de partida não há estrutura
        if (j === s0) {
          if (ms.side === 'H') { res.swings.push({ type: 'H', i: j, p: H(j), conf: j, manual: true, manualLabel: ms.label || 'Início', start: true, anchor: !!ms.anchor }); lastSH = { p: H(j), i: j, broken: false, swept: false }; zdir = -1; zLastH = H(j); trend = -1; }
          else { res.swings.push({ type: 'L', i: j, p: L(j), conf: j, manual: true, manualLabel: ms.label || 'Início', start: true, anchor: !!ms.anchor }); lastSL = { p: L(j), i: j, broken: false, swept: false }; zdir = 1; zLastL = L(j); trend = 1; }
          hi = { p: H(j), i: j }; lo = { p: L(j), i: j };
        }
        continue;
      }
      const manZone = ms.manAt(j);   // troço manual: o scanner não cria swings nem quebras
      // 0) swing marcado à mão na vela anterior
      if (ov && ov.add && ov.add.has(T(j - 1)) && (s0 < 0 || j - 1 > s0)) {
        const k = j - 1, lab = ov.add.get(T(k)), isH = lab === 'H' || lab === 'HH' || lab === 'LH';
        const manualLabel = lab.length === 2 ? lab : null;
        // HH / LL marcados à mão: a estrutura quebra (na 1.ª vela que fechou para lá do swing anterior)
        const force = (dir) => {
          const prev = dir === 1 ? lastSH : lastSL;
          let level, from, bi = k;
          if (prev && (dir === 1 ? H(k) > prev.p : L(k) < prev.p)) {
            level = prev.p; from = prev.i;
            for (let q = prev.i + 1; q <= k; q++) if (dir === 1 ? C(q) > level : C(q) < level) { bi = q; break; }
            prev.broken = true;
          } else { trend = dir; kind = trend === -dir ? 'CHoCH' : (kind || 'BOS'); pend = null; watch = null; cntUp = cntDn = 0; return; }   // nada para quebrar: só define o sentido
          const type = trend === -dir ? 'CHoCH' : 'BOS';
          const dup = res.breaks.find((b) => b.dir === dir && b.level === level);   // a quebra já tinha sido detetada: não duplicar
          if (dup) { trend = dir; kind = dup.type; lastBroken = level; pend = null; watch = null; cntUp = cntDn = 0; return; }
          res.breaks.push({ type, dir, level, from, i: bi, conf: Math.min(j, n - 1), manual: true, why: 'manual', mark: T(k) }); allBreaks.push(res.breaks[res.breaks.length - 1]);
          trend = dir; kind = type; lastBroken = level; pend = null; watch = null; cntUp = cntDn = 0;
        };
        if (isH) {
          if (lab === 'HH') force(1);
          res.swings.push({ type: 'H', i: k, p: H(k), conf: Math.min(j, n - 1), manual: true, manualLabel });
          lastSH = { p: H(k), i: k, broken: false, swept: false }; cntUp = 0; zdir = -1; lo = lowest(Math.min(k + 1, j, n - 1), Math.min(j, n - 1)); zLastH = H(k);
        } else {
          if (lab === 'LL') force(-1);
          res.swings.push({ type: 'L', i: k, p: L(k), conf: Math.min(j, n - 1), manual: true, manualLabel });
          lastSL = { p: L(k), i: k, broken: false, swept: false }; cntDn = 0; zdir = 1; hi = highest(Math.min(k + 1, j, n - 1), Math.min(j, n - 1)); zLastL = L(k);
        }
      }
      if (j === n) break;
      // 1) zigzag
      if (!manZone && zdir >= 0 && H(j) > hi.p) hi = { p: H(j), i: j };
      if (!manZone && zdir <= 0 && L(j) < lo.p) lo = { p: L(j), i: j };
      const isManual = (i) => !!(ov && ov.add && ov.add.has(T(i)));
      if (zdir >= 0 && j > hi.i && F(hi.p) - LLw(j) >= (brk(1, hi.p) ? flo(hi.i, j) : thr(hi.i, j, F(hi.p) - F(zLastL)))) {
        if (!manZone && !ignored(hi.i) && !isManual(hi.i)) { res.swings.push({ type: 'H', i: hi.i, p: hi.p, conf: j }); lastSH = { p: hi.p, i: hi.i, broken: false, swept: false }; cntUp = 0; }
        zLastH = hi.p; zdir = -1; lo = lowest(hi.i + 1, j);
      } else if (zdir <= 0 && j > lo.i && HH(j) - F(lo.p) >= (brk(-1, lo.p) ? flo(lo.i, j) : thr(lo.i, j, F(zLastH) - F(lo.p)))) {
        if (!manZone && !ignored(lo.i) && !isManual(lo.i)) { res.swings.push({ type: 'L', i: lo.i, p: lo.p, conf: j }); lastSL = { p: lo.p, i: lo.i, broken: false, swept: false }; cntDn = 0; }
        zLastL = lo.p; zdir = 1; hi = highest(lo.i + 1, j);
      }
      // 2) quebras (fecho do corpo, com displacement se exigido) e sweeps (só a wick)
      const openDispute = (b) => {
        let far = 0; for (let q = b.i; q <= j; q++) far = Math.max(far, b.dir * (C(q) - b.level));
        if (far < o.closeMarginAtr * (atr[b.i] || 0) || b.manual) return;     // só um toque: é sweep simples
        const lo = b.dir === -1 ? lowest(b.i, j) : highest(b.i, j);
        const opp = b.dir === -1 ? highest(Math.min(b.from, b.i), b.i) : lowest(Math.min(b.from, b.i), b.i);
        dispute = { type: b.type, dir: b.dir, level: b.level, from: b.from, i: b.i, conf: j, lo: lo.p, loI: lo.i, opp: opp.p, oppI: opp.i };
      };
      const doBreak = (dir, sw, i0) => {
        dispute = null;
        const type = trend === -dir ? 'CHoCH' : 'BOS';
        res.breaks.push({ type, dir, level: sw.p, from: sw.i, i: i0, conf: j, init: trend === 0 }); allBreaks.push(res.breaks[res.breaks.length - 1]);
        // guarda o estado anterior para poder anular a quebra se ela falhar
        watch = o.failBars > 0 && !forcedYes(i0) ? { dir, level: sw.p, i: i0, prev: { trend, kind, lastBroken }, brk: res.breaks[res.breaks.length - 1] } : null;
        sw.broken = true; lastBroken = sw.p; trend = dir; kind = type; cntUp = cntDn = 0;
      };
      // quebra falhada: o preço fechou de volta para lá do nível pouco depois da quebra -> era um sweep
      if (watch && j > watch.brk.conf) {
        if (j - watch.i > o.failBars) watch = null;
        else if (watch.dir * (C(j) - watch.level) <= -o.closeMarginAtr * (atr[watch.i] || 0)) {
          const b = watch.brk, k = res.breaks.indexOf(b);
          if (k >= 0) res.breaks.splice(k, 1);
          res.rejected.push({ type: b.type, dir: b.dir, level: b.level, from: b.from, i: b.i, end: j, failed: true });
          res.sweeps.push({ dir: b.dir, level: b.level, from: b.from, i: b.i, at: j, failed: true });
          trend = watch.prev.trend; kind = watch.prev.kind; lastBroken = watch.prev.lastBroken; cntUp = cntDn = 0;
          watch = null; openDispute(b);
        }
      }
      if (dispute && forcedNo(dispute.i)) dispute = null;   // marcada como sweep: não volta a contar
      if (dispute && j > dispute.conf && !manZone) {
        if (dispute.dir * (C(j) - dispute.lo) > 0) {          // a quebra confirmou-se: conta desde a vela original
          const b = { type: trend === -dispute.dir ? 'CHoCH' : 'BOS', dir: dispute.dir, level: dispute.level, from: dispute.from, i: dispute.i, conf: j, why: 'confirmada depois' };
          res.breaks.push(b); allBreaks.push(b);
          const k = res.rejected.findIndex((r) => r.i === dispute.i && r.level === dispute.level); if (k >= 0) res.rejected.splice(k, 1);
          trend = dispute.dir; kind = b.type; lastBroken = dispute.level; cntUp = cntDn = 0; pend = null; watch = null; dispute = null;
        } else if (-dispute.dir * (C(j) - dispute.opp) > 0) dispute = null;   // era mesmo sweep
      }
      if (pend) {
        const sw = pend.dir === 1 ? lastSH : lastSL;
        if (sw !== pend.sw || sw.broken) { const { sw: psw, ...rest } = pend; if (!psw.broken) res.rejected.push(Object.assign({ end: j }, rest)); pend = null; }
        else {
          const st = forcedYes(pend.i) ? 'ok' : disp(pend.dir, pend.level, pend.i, j);
          if (st === 'ok') { const w = forcedYes(pend.i) ? 'manual' : disp.why; doBreak(pend.dir, sw, pend.i); res.breaks[res.breaks.length - 1].why = w; pend = null; }
          else if (st === 'reject') { const { sw: _x, ...rest } = pend; res.rejected.push(Object.assign({ end: j }, rest)); sw.blocked = true; pend = null; openDispute(rest); }
        }
      }
      const side = (dir, sw) => {
        if (!sw || sw.broken) return;
        const beyondC = dir === 1 ? C(j) > sw.p : C(j) < sw.p;
        const beyondW = dir === 1 ? H(j) > sw.p : L(j) < sw.p;
        if (sw.blocked && !beyondC) sw.blocked = false;      // fechou de volta para dentro: pode voltar a ser quebrado
        let cnt = dir === 1 ? cntUp : cntDn;
        cnt = beyondC && !sw.blocked ? cnt + 1 : 0;
        if (!beyondC && beyondW && !sw.swept) { sw.swept = true; res.sweeps.push({ dir, level: sw.p, from: sw.i, i: j, at: j }); }
        if (dir === 1) cntUp = cnt; else cntDn = cnt;
        if (pend || cnt < o.confirm) return;
        const i0 = j - o.confirm + 1;
        const lk = T(sw.i) + '|' + dir;
        const lkFull = ov && ov.noLvl && [...ov.noLvl].find((s) => typeof s === 'string' && (s === lk || s.startsWith(lk + '|')));
        if (lkFull) {
          const last = res.rejected[res.rejected.length - 1];
          if (last && last.lvl === lkFull) last.end = j; else res.rejected.push({ type: trend === -dir ? 'CHoCH' : 'BOS', dir, level: sw.p, from: sw.i, i: i0, end: j, manual: true, lvl: lkFull });
          sw.blocked = true; if (dir === 1) cntUp = 0; else cntDn = 0; return;
        }
        if (forcedNo(i0)) { res.rejected.push({ type: trend === -dir ? 'CHoCH' : 'BOS', dir, level: sw.p, from: sw.i, i: i0, end: j, manual: true }); sw.blocked = true; if (dir === 1) cntUp = 0; else cntDn = 0; return; }
        if (forcedYes(i0)) { doBreak(dir, sw, i0); res.breaks[res.breaks.length - 1].manual = true; return; }
        if (!o.requireDisp) return doBreak(dir, sw, i0);
        const st = disp(dir, sw.p, i0, j);
        if (st === 'ok') { const w = disp.why; doBreak(dir, sw, i0); res.breaks[res.breaks.length - 1].why = w; return; }
        const pd = { type: trend === -dir ? 'CHoCH' : 'BOS', dir, level: sw.p, from: sw.i, i: i0 };
        if (st === 'wait') pend = Object.assign({ sw }, pd);
        else { res.rejected.push(Object.assign({ end: j }, pd)); sw.blocked = true; openDispute(pd); }
        if (dir === 1) cntUp = 0; else cntDn = 0;
      };
      if (!manZone) { side(1, lastSH); side(-1, lastSL); }
    }
    if (o.trace && n > 1) rec(n - 1);
    if (pend) { const { sw: _x, ...rest } = pend; res.pending = Object.assign({ waited: n - 1 - pend.i, left: o.contBars - (n - 1 - pend.i) }, rest); }
    labelStructural(res.swings, res.breaks);
    anchorRefLabel(res.swings, ms);
    enrich({ breaks: allBreaks, fvgs: res.fvgs }, candles, atr, volAvg, o);   // inclui quebras que depois falharam (para o trace)
    res.atr = atr[n - 1];
    res.dispute = dispute;
    res.segs = ms.segs;
    if (trend) {
      const lb = res.breaks[res.breaks.length - 1];
      // limite = último swing contrário ainda por quebrar (o "ponto 3")
      let prot = trend === 1 ? lastSL : lastSH;
      if (!prot || prot.broken || (lb && prot.i < lb.from)) prot = lb ? (trend === 1 ? lowest(lb.from, n - 1) : highest(lb.from, n - 1)) : (trend === 1 ? (lastSL || lowest(0, n - 1)) : (lastSH || highest(0, n - 1)));
      let ext = trend === 1 ? highest(prot.i, n - 1) : lowest(prot.i, n - 1);
      // topo/fundo marcado à mão antes do limite e ainda por quebrar: a perna vai até ele (não só até ao extremo depois do limite)
      const opp = trend === 1 ? lastSH : lastSL, isMan = (i) => !!(ov && ov.add && ov.add.has(T(i))) || (s0 >= 0 && i === s0);
      if (opp && !opp.broken && opp.i < prot.i && (isMan(opp.i) || isMan(prot.i)) && (trend === 1 ? opp.p > ext.p : opp.p < ext.p)) ext = { p: opp.p, i: opp.i };
      // Fibonacci da estrutura de gatilho: mede só a perna que fez a última quebra (origem dessa perna → extremo), não um repique qualquer entre topos e fundos
      let fibA = null, fibB = null;
      if (lb && lb.dir === trend && lb.from >= 0 && lb.i >= lb.from) { fibA = trend === 1 ? lowest(lb.from, lb.i) : highest(lb.from, lb.i); fibB = trend === 1 ? highest(fibA.i, n - 1) : lowest(fibA.i, n - 1); if (trend * (fibB.p - fibA.p) <= 0) fibA = fibB = null; }
      res.state = { trend, kind, prot: { p: prot.p, i: prot.i }, ext, target: null, lastBroken, fibA, fibB };
    }
    markInvalidSweeps(res);
    return res;
  }

  // Leitura atual com o preço ao vivo (a vela em formação não entra no cálculo da estrutura)
  function snapshot(res, price, nowIdx, lastClose) {
    const s = res.state;
    if (!s || !s.trend) return { label: res.blank ? 'Estrutura apagada — marca o início' : res.swings && res.swings.some((x) => x.start) ? 'Estrutura por definir' : 'Sem dados suficientes' };
    const d = s.trend;
    const ext = d === 1 ? Math.max(s.ext.p, price) : Math.min(s.ext.p, price);
    // correções medidas em escala logarítmica (como as Fibonacci em log do TradingView); linear só se houver preços ≤ 0
    const lg = ext > 0 && s.prot.p > 0 && price > 0 && s.ext.p > 0 && (!s.fibA || (s.fibA.p > 0 && s.fibB.p > 0));
    const F = lg ? Math.log : (x) => x, FI = lg ? Math.exp : (x) => x;
    const retr = (e, x, p0) => { const den = F(e) - F(p0); return den ? Math.max(0, (F(e) - F(x)) / den * 100) : 0; };
    const fA = s.fibA || s.prot, fB = s.fibB || s.ext, fExt = d === 1 ? Math.max(fB.p, price) : Math.min(fB.p, price);   // perna da Fibonacci (gatilho: a da última quebra)
    const pull = retr(fExt, price, fA.p);
    const invalid = d === 1 ? price < s.prot.p : price > s.prot.p;
    const newExt = d === 1 ? price > s.ext.p : price < s.ext.p;
    const recentExt = nowIdx - s.ext.i <= 1;   // novo extremo numa das 2 últimas velas fechadas
    const phase = invalid ? 'A testar o limite' : (newExt || recentExt || pull < 10) ? 'Em continuação' : 'Em correção';
    const lvl = (f) => FI(F(fExt) - f * (F(fExt) - F(fA.p)));
    const lb = res.breaks[res.breaks.length - 1];
    const lastSweep = res.sweeps[res.sweeps.length - 1] || null;
    // viragem por confirmar que já devolveu metade ou mais do movimento = range
    // decidido só com o FECHO da última vela fechada (wicks não contam)
    const lc = lastClose == null ? price : lastClose;
    const pullClosed = lg && lc > 0 ? retr(s.ext.p, lc, s.prot.p) : Math.max(0, (d === 1 ? s.ext.p - lc : lc - s.ext.p) / (Math.abs(s.ext.p - s.prot.p) || 1e-12) * 100);
    const isRange = s.kind === 'CHoCH' && pullClosed >= 50;
    return {
      trend: d, kind: s.kind, isRange,
      rangeLo: Math.min(s.prot.p, s.ext.p), rangeHi: Math.max(s.prot.p, s.ext.p),
      label: isRange ? 'Range' : s.kind === 'CHoCH' ? (d === 1 ? 'A virar para cima' : 'A virar para baixo') : d === 1 ? 'Subida' : 'Descida',
      phase, pullback: pull,
      fromBroken: s.lastBroken ? (price - s.lastBroken) / s.lastBroken * 100 : null,
      toInvalid: (price - s.prot.p) / price * 100,
      protected: s.prot.p, extreme: ext, protI: s.prot.i, extI: s.ext.i,
      levels: { 50: lvl(0.5), 618: lvl(0.618), 65: lvl(0.65), 786: lvl(0.786), 918: lvl(0.918) }, logScale: lg,
      lastBreak: lb ? Object.assign({ barsAgo: nowIdx - lb.i }, lb) : null,
      pending: res.pending || null,
      dispute: res.dispute ? { dir: res.dispute.dir, level: res.dispute.level, confirm: res.dispute.lo, sweep: res.dispute.opp, i: res.dispute.i, barsAgo: nowIdx - res.dispute.i } : null,
      lastSweep: lastSweep ? Object.assign({ barsAgo: nowIdx - lastSweep.i }, lastSweep) : null,
    };
  }

  // ---------- lateralização: caixa onde o preço anda há várias velas, com toques em cima e em baixo ----------
  // olha para as últimas W velas fechadas ANTES da última; devolve a caixa e o que a última vela fez (dentro, fechou acima, fechou abaixo)
  function rangeBox(closed, opt) {
    const W = (opt && opt.W) || 36, K = (opt && opt.maxAtr) || 4, n = closed.length; if (n < W + 20) return null;
    const a = closed.slice(n - 1 - W, n - 1), last = closed[n - 1];
    let hi = -Infinity, lo = Infinity; a.forEach((c) => { if (c.h > hi) hi = c.h; if (c.l < lo) lo = c.l; });
    let tr = 0, m = 0; for (let i = Math.max(1, n - 101); i < n - 1; i++) { const c = closed[i], p = closed[i - 1]; tr += Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)); m++; }
    const atr = tr / Math.max(1, m), hgt = hi - lo; if (!(atr > 0) || hgt > K * atr) return null;
    // pelo menos 2 toques em cima e 2 em baixo, separados (zona = 20% da altura da caixa junto à borda)
    const z = 0.2 * hgt, touches = (f) => { let t = 0, lastI = -9; a.forEach((c, i) => { if (f(c) && i - lastI > 3) { t++; lastI = i; } }); return t; };
    if (touches((c) => c.h >= hi - z) < 2 || touches((c) => c.l <= lo + z) < 2) return null;
    const state = last.c > hi ? 'up' : last.c < lo ? 'down' : 'inside';
    return { hi, lo, state, from: closed[n - 1 - W].t, to: last.t, bars: W };
  }


  // âncora automática (estrutura única): o Semanal começa no último topo/fundo confirmado do Mensal, o Diário no último do Semanal.
  // pres = estrutura do timeframe de cima, pc = velas fechadas dele, cc = velas fechadas deste. Devolve o início {t, side, label, mode:'auto', anchor:true} ou null.

  // âncora: o 1.º topo/fundo depois dela não tem com quem comparar neste timeframe — compara com o do timeframe de cima (o anterior à âncora)
  function anchorRefLabel(swings, ms) {
    if (!ms || !ms.anchor || !ms.ref || ms.s0 < 0) return;
    const ty = ms.ref.type, f = swings.filter((x) => x.i > ms.s0 && x.type === ty).sort((a, b) => a.i - b.i)[0];
    if (!f || (f.label !== 'H' && f.label !== 'L') || f.manualLabel) return;
    f.label = ty === 'L' ? (f.p < ms.ref.p ? 'LL' : 'HL') : (f.p > ms.ref.p ? 'HH' : 'LH'); f.refLbl = true;
  }
  function anchorFrom(pres, pc, cc, minAfter) {
    if (!pres || !pres.swings || !pc || !pc.length || !cc || cc.length < 3) return null;
    const sw = pres.swings.filter((s) => !s.provisional && s.i >= 0 && s.i < pc.length).sort((a, b) => a.i - b.i), need = Math.max(1, minAfter || 1);
    // do último topo/fundo confirmado para trás: se a perna de cima ainda é tão curta que este timeframe ficava quase sem velas (ex.: um ponto recente, pequeno), recua para o anterior
    for (let q = sw.length - 1; q >= 0; q--) {
      const s = sw[q], a = pc[s.i].t, b = s.i + 1 < pc.length ? pc[s.i + 1].t : (pc[s.i].ct != null ? pc[s.i].ct + 1 : a + 1);
      let k = -1;
      for (let j = 0; j < cc.length; j++) { const c = cc[j], ce = c.ct != null ? c.ct : c.t; if (ce < a || c.t >= b) continue; if (k < 0 || (s.type === 'H' ? c.h > cc[k].h : c.l < cc[k].l)) k = j; }
      if (k < 0) return null;   // antes do histórico deste timeframe
      if (cc.length - 1 - k < need) continue;
      const lab = s.manualLabel && /^(HH|HL|LH|LL)$/.test(s.manualLabel) ? s.manualLabel : s.label;
      const po = sw.slice(0, q).reverse().find((x) => x.type !== s.type), ref = po ? { p: po.p, type: po.type } : null;
      return { ref, t: cc[k].t, side: s.type === 'H' ? 'H' : 'L', label: /^(HH|HL|LH|LL)$/.test(lab || '') ? lab : null, mode: 'auto', anchor: true, pt: a, p: s.type === 'H' ? cc[k].h : cc[k].l, back: sw.length - 1 - q };
    }
    return null;
  }
  // força da perna pelos FVG: os FVG da perna que fez estrutura (limite → topo/fundo: HL→HH ou LH→LL) e da correção depois dela
  // cada FVG conta pela VELA DO MEIO (a vela forte que o abriu) · fav = no sentido da estrutura, con = contra · contam os criados (mesmo os já preenchidos)
  // k = tamanho mínimo em ATR do próprio timeframe (os vazios mais pequenos não contam)
  function fvgCount(res, k) {
    const s = res && res.state; if (!s || !s.trend || !s.prot || !res.fvgs) return null;
    const a = s.prot.i, b = s.ext && s.ext.i != null ? s.ext.i : Infinity, d = s.trend, kk = +k || 0, o = { dir: d, legF: 0, legC: 0, corF: 0, corC: 0, firstCon: null, a, b, list: [] };
    if (a == null) return o;
    for (const f of res.fvgs) {
      if (f.mid < a) continue;
      if (kk && f.atr && (f.top0 != null ? f.top0 - f.bot0 : f.top - f.bot) < kk * f.atr) continue;
      const fav = f.dir === d, leg = f.mid <= b;
      if (leg) { if (fav) o.legF++; else o.legC++; } else if (fav) o.corF++; else o.corC++;
      o.list.push({ f, leg, fav });
      if (!fav && (!o.firstCon || f.mid < o.firstCon.mid)) o.firstCon = f;
    }
    o.list.sort((x, y) => x.f.mid - y.f.mid || x.f.created - y.f.created);
    return o;
  }
  const api = { analyze, analyzeRecent, snapshot, rangeBox, DEFAULTS, anchorFrom, fvgLive, fvgCount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StructureEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);

globalThis.MSS_DEFAULTS = {"confirm":1,"lockBars":2,"extAtr":3,"intAtr":2,"prevLevels":true,"setups":[{"name":"Longo prazo","ctx":"1M","zone":"1w","trig":"4h","on":true},{"name":"Swing","ctx":"1w","zone":"1d","trig":"1h","on":true},{"name":"Day trade","ctx":"1d","zone":"4h","trig":"15m","on":true},{"name":"Scalp","ctx":"4h","zone":"1h","trig":"5m","on":true}],"btAssets":"BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, XRPUSDT","minRR":3,"feePct":0.1,"stopBufAtr":0.1,"dispInt":true,"dispExt":false,"dispAtr":1,"contBars":3,"fvgMinAtr":0.3,"contAtr":1,"closeMarginAtr":0.3,"acceptBars":1,"failBars":4,"failByTf":"5m:6, 15m:6, 1h:6, 4h:5, 1d:2, 1w:1, 1M:1, 3M:1, 6M:1, 1Y:1","favs":[],"legRatio":0.5,"floorAtr":1.5,"dayStart":"ny","sessions":"","showDayR":true,"showWeekR":true,"showAsiaR":true,"kzOn":true,"kzAsia":true,"kzLondon":true,"kzNy":true,"liqTfs":["1M","1w","1d","4h","1h","15m"],"volMult":1.5,"recent":5,"refresh":true,"tfs":["1Y","6M","3M","1M","1w","1d","4h","1h","15m","5m"],"showExt":true,"showInt":true,"kzProfile":"cripto","showLondonR":true,"divPivot":5,"pocD":false,"pocW":false,"emaOn":false,"smaOn":false,"kcOn":false,"rangesDW":false,"theme":"dark","rangeTolByTf":"5m:3, 15m:2, 1h:1, 4h:1, 1d:1"};
// Fibonacci automáticas (em escala log), a partir da estrutura de cada timeframe.
// Fibonacci atual = da perna em curso (limite → topo/fundo): retrações (entradas) e alvos (extensões).
// Fibonacci anterior = do mesmo limite até ao topo/fundo anterior já ultrapassado: só alvos, enquanto viva.
// Morre quando o preço chega a um alvo, inverte e volta ao nível anterior (ou à linha do 0), ou fecha para lá da origem (1).
// Usado pela app (no HTML) e pelo vigia (alertas-motor.js).
(function (root) {
  'use strict';
  const ENTRY = [0.618, 0.65], DEEP = 0.786, INVAL = 0.918;
  const TGT = [[-0.236, -0.268, 'Alvo 1'], [-0.618, -0.65, 'Alvo 2'], [-1, -1.032, 'Alvo 3']];
  const NEXT = { '1Y': '6M', '6M': '3M', '3M': '1M', '1M': '1w', '1w': '1d', '1d': '4h', '4h': '1h', '4hc': '1h', '1h': '15m', '15m': '5m' };
  // nível f de uma Fibonacci com 1 em A e 0 em B (negativos = para lá de B)
  const lv = (A, B, f) => (A > 0 && B > 0 ? Math.exp(Math.log(B) + f * (Math.log(A) - Math.log(B))) : B + f * (A - B));
  function make(A, B, dir, role) {
    const t = TGT.map(([f1, f2, name], k) => { const a = lv(A, B, f1), b = lv(A, B, f2); return { k, name, f: f1, lo: Math.min(a, b), hi: Math.max(a, b), near: a }; });
    return { dir, role, A, B, entry: { lo: Math.min(lv(A, B, ENTRY[0]), lv(A, B, ENTRY[1])), hi: Math.max(lv(A, B, ENTRY[0]), lv(A, B, ENTRY[1])) }, deep: lv(A, B, DEEP), inval: lv(A, B, INVAL), mid: lv(A, B, 0.5), targets: t };
  }
  // percorre as velas depois de B: alvos atingidos e se a Fibonacci morreu (regra do Richy)
  function life(f, cs, fromI) {
    const up = f.dir === 1; let hit = -1, hitJ = -1, dead = false;
    for (let j = fromI + 1; j < cs.length; j++) {
      const c = cs[j];
      if (up ? c.c < f.A : c.c > f.A) { dead = true; break; }   // fechou para lá da origem (1)
      if (hit >= 0 && j > hitJ) { const back = hit > 0 ? f.targets[hit - 1].near : f.B; if (up ? c.l <= back : c.h >= back) { dead = true; break; } }   // inverteu no alvo e voltou ao nível anterior / ao 0
      for (let k = f.targets.length - 1; k > hit; k--) if (up ? c.h >= f.targets[k].near : c.l <= f.targets[k].near) { hit = k; hitJ = j; break; }
    }
    f.targets.forEach((t) => { t.hit = t.k <= hit; });
    f.dead = dead; return f;
  }
  // as Fibonacci vivas de uma análise (res = resultado do motor; cs = velas fechadas; price = preço atual)
  function fibsOf(res, cs, price) {
    const s = res && res.state; if (!s || !s.trend || !cs || !cs.length) return [];
    const d = s.trend, A = s.fibA || s.prot, ext = s.fibB || s.ext, out = [];   // gatilho: perna da última quebra
    const cur = make(A.p, ext.p, d, 'atual'); cur.Ai = A.i; cur.Bi = ext.i;
    life(cur, cs, ext.i); out.push(cur);
    // topo/fundo anterior (já ultrapassado) depois do limite: Fibonacci só de alvos
    const sw = (res.swings || []).filter((x) => x.type === (d === 1 ? 'H' : 'L') && !x.provisional && x.i > A.i && x.i < ext.i && (d === 1 ? x.p < ext.p : x.p > ext.p)).sort((a, b) => b.i - a.i)[0];
    if (sw) { const pv = make(A.p, sw.p, d, 'anterior'); pv.Ai = A.i; pv.Bi = sw.i; life(pv, cs, sw.i); if (!pv.dead) out.push(pv); }
    return out;
  }
  // ---------- do Diário para cima: mais Fibonacci vivas (perna anterior e tendência) e as zonas onde coincidem (⭐ zona de reversão) ----------
  // perna anterior = a perna contra a tendência que acabou no limite (ex.: na descida, do fundo anterior até ao LH): só os alvos, abaixo/acima desse fundo/topo, enquanto não forem atingidos
  // tendência = do ponto onde a tendência atual começou até ao extremo atual: retrações e alvos
  function fibsMore(res, cs, price) {
    const s = res && res.state; if (!s || !s.trend || !cs || !cs.length) return [];
    const d = s.trend, A = s.prot, ext = s.ext, out = [], sw = (res.swings || []).filter((x) => !x.provisional).sort((a, b) => a.i - b.i);
    if (!A || !ext || A.i == null || ext.i == null) return [];
    const p0 = sw.filter((x) => x.i < A.i && x.type === (d === 1 ? 'H' : 'L')).slice(-1)[0];
    if (p0 && (d === 1 ? p0.p > A.p : p0.p < A.p)) { const f = make(A.p, p0.p, d, 'pernaAnt'); f.Ai = A.i; f.Bi = p0.i; life(f, cs, Math.max(p0.i, A.i)); f.targets = f.targets.filter((t) => !t.hit); if (!f.dead && f.targets.length) out.push(f); }
    // início da tendência: o extremo antes da 1.ª quebra a favor desta tendência (desde a última quebra contrária)
    const br = (res.breaks || []).slice().sort((a, b) => a.i - b.i);
    let k = br.length - 1; while (k >= 0 && br[k].dir === d) k--;
    const s0 = res.segs && res.segs[0] ? res.segs[0].i : 0, first = br[k + 1], from = Math.max(k >= 0 ? br[k].i : 0, s0);   // nunca antes do início/âncora
    if (first && first.i > from) {
      let o = -1; for (let j = from; j <= Math.min(first.i, cs.length - 1); j++) if (o < 0 || (d === 1 ? cs[j].l < cs[o].l : cs[j].h > cs[o].h)) o = j;
      const op = o >= 0 ? (d === 1 ? cs[o].l : cs[o].h) : null;
      if (op && o !== A.i && Math.abs(Math.log(op / A.p)) > 0.01) { const f = make(op, ext.p, d, 'tendencia'); f.Ai = o; f.Bi = ext.i; life(f, cs, ext.i); if (!f.dead) out.push(f); }
    }
    return out;
  }
  const ROLE_NM = { atual: 'perna atual', anterior: 'perna atual (alvo anterior)', pernaAnt: 'perna anterior', tendencia: 'tendência' };
  // zonas onde níveis de Fibonacci diferentes coincidem (±0,5%): limite, 50%, entrada 0,618–0,65, 0,786 e alvos por atingir
  function confZones(fibs, price) {
    const L = [], W = 0.005;
    for (const f of fibs || []) {
      if (f.dead) continue; const nm = ROLE_NM[f.role] || f.role, ret = f.role === 'atual' || f.role === 'tendencia';
      const pt = (p, what) => { if (p > 0) L.push({ lo: p * (1 - W), hi: p * (1 + W), p, f, what: `${what} da ${nm}` }); };
      if (f.role === 'atual') pt(f.A, 'limite');
      if (ret) { pt(f.mid, '50%'); L.push({ lo: f.entry.lo * (1 - W), hi: f.entry.hi * (1 + W), p: (f.entry.lo + f.entry.hi) / 2, f, what: `0,618–0,65 da ${nm}` }); pt(f.deep, '0,786'); }
      for (const t of f.targets) if (!t.hit) L.push({ lo: t.lo * (1 - W), hi: t.hi * (1 + W), p: t.near, f, what: `${t.name} (${String(t.f).replace('.', ',')}) da ${nm}`, tgt: true });
    }
    const out = [];
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j]; if (a.f === b.f) continue;
      const lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi); if (lo > hi) continue;
      const z = out.find((x) => x.lo <= hi && lo <= x.hi);
      if (z) { z.lo = Math.min(z.lo, a.p, b.p); z.hi = Math.max(z.hi, a.p, b.p); [a, b].forEach((x) => { if (!z.parts.includes(x.what)) z.parts.push(x.what); }); z.tgt = z.tgt || a.tgt || b.tgt; }
      else out.push({ lo: Math.min(a.p, b.p), hi: Math.max(a.p, b.p), parts: [a.what, b.what], tgt: !!(a.tgt || b.tgt) });
    }
    out.forEach((z) => { z.p = Math.sqrt(z.lo * z.hi); z.dist = price > 0 ? (z.p - price) / price : 0; });
    return out.sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist)).slice(0, 4);
  }
  // ---------- order blocks: a última vela contrária antes do impulso que partiu estrutura (inclui o de origem da perna); só os por mitigar ----------
  // de compra: última vela de descida antes da subida que fez um BOS/CHoCH para cima; mitigado quando um fecho passa abaixo dele. De venda: o contrário.
  function orderBlocks(res, cs, price) {
    if (!res || !cs || cs.length < 5) return [];
    const out = [], seen = new Set(), n = cs.length;
    const add = (dir, from, to) => {   // impulso de 'from' (origem) até 'to' (quebra)
      let o = from; for (let j = from; j <= to; j++) if (dir === 1 ? cs[j].l < cs[o].l : cs[j].h > cs[o].h) o = j;   // origem = extremo antes do impulso
      let k = -1; for (let j = o; j >= Math.max(0, o - 6); j--) if (Math.sign(cs[j].c - cs[j].o) === -dir) { k = j; break; }
      if (k < 0 || seen.has(k)) return; seen.add(k);
      const top = cs[k].h, bot = cs[k].l; if (!(top > bot)) return;
      for (let j = k + 1; j < n; j++) if (dir === 1 ? cs[j].c < bot : cs[j].c > top) return;   // mitigado (um fecho atravessou-o)
      out.push({ dir, top, bot, i: k, t: cs[k].t, brk: to, origin: false });
    };
    for (const b of res.breaks || []) if (b.i != null && b.from != null && b.i > b.from && b.i < n) add(b.dir, b.from, b.i);
    const s = res.state;   // origem da perna atual (o limite), mesmo que ainda não tenha partido nada
    if (s && s.trend && s.prot && s.prot.i != null && s.prot.i < n - 1) { const d = s.trend; add(d, s.prot.i, Math.min(n - 1, (s.ext && s.ext.i) || n - 1)); const o = out.find((x) => x.dir === d && x.i <= s.prot.i && x.i >= s.prot.i - 6); if (o) o.origin = true; }
    return out.sort((a, b) => a.i - b.i);
  }
  // o próximo order block por mitigar no sentido do recuo (abaixo do preço numa zona de compra, acima numa de venda), antes do limite
  function nextOB(obs, dir, price, limit) {
    const inn = (obs || []).filter((o) => o.dir === dir && price <= o.top && price >= o.bot).pop();   // o preço já está dentro de um
    if (inn) return Object.assign({ inside: true }, inn);
    const c = (obs || []).filter((o) => o.dir === dir && (dir === 1 ? o.top < price && (!(limit > 0) || o.top >= limit * 0.999) : o.bot > price && (!(limit > 0) || o.bot <= limit * 1.001)));
    return c.sort((a, b) => (dir === 1 ? b.top - a.top : a.bot - b.bot))[0] || null;
  }
  // ---------- regra dos setups (a do Richy): sem zona não há trade ----------
  // Cada setup tem SEMPRE a mesma sequência (contexto · zona → quebra) — a app nunca sobe a zona.
  // 1) o timeframe da zona está em zona (correção ≥ 50%, até ao limite) → setup a favor dele; se for contra o contexto, só vale porque o contexto ainda tem margem (não está em zona)
  // 2) bloqueio: um dos DOIS timeframes imediatamente acima da zona (nunca acima do Mensal) está em zona no sentido contrário → sem trade (manda o maior)
  // 3) a zona não está em zona mas o contexto está → 'ctxzone': sem trade aqui, possível reversão do contexto (ver Reversões)
  // 4) nenhum em zona → sem trade
  const CTX_UP = { '1M': '6M', '1w': '1M', '1d': '1w', '4h': '1d', '4hc': '1d', '1h': '4h', '15m': '1h', '5m': '15m' };
  const ORDER = ['1Y', '6M', '3M', '1M', '1w', '1d', '4h', '4hc', '1h', '15m', '5m'];
  const inZone = (s) => !!(s && s.trend && s.pullback >= 50 && s.pullback <= 100);
  // dois 4H: o 4H de quebra (todos os topos/fundos) dá a quebra do Longo prazo; o 4H de contexto ('4hc', só quebras) é a zona/contexto do Day trade e do Scalp
  const ZID = (dm, id) => (id === '4h' && dm['4hc'] && dm['4hc'].ext ? '4hc' : id);
  function resolveSetup(su, dm, cid, ok) {
    cid = ZID(dm, cid); su = Object.assign({}, su, { zone: ZID(dm, su.zone) });
    const P = (id) => id && dm[id] && dm[id].ext && dm[id].ext.snap, has = (id) => id && dm[id] && dm[id].ext && (!ok || ok(id === '4hc' ? '4h' : id));
    const cx = P(cid), z = P(su.zone);
    // os dois timeframes imediatamente acima da zona (até ao Mensal) que estão em zona do lado contrário
    const above = (tf, dir) => ORDER.slice(Math.max(ORDER.indexOf('1M'), 0), ORDER.indexOf(tf)).filter((id) => id !== tf && !(id === '4h' && dm['4hc']) && has(id)).slice(-2).filter((id) => inZone(P(id)) && P(id).trend !== dir)[0];
    const cxz = inZone(cx);
    if (z && z.trend && inZone(z)) {
      const dir = z.trend, bl = above(su.zone, dir), m = cx && cx.trend && cx.trend !== dir ? 'counter' : 'with';
      return { mode: bl ? 'blocked' : m, dir, zone: su.zone, trig: su.trig, ctx: cid, base: su.zone, block: bl || null, room: m === 'counter' && cx.levels ? cx.levels[50] : null, ctxZone: cxz };
    }
    if (cxz) return { mode: 'ctxzone', dir: cx.trend, zone: su.zone, trig: su.trig, ctx: cid, base: su.zone, ctxZone: true };
    if (!z || !z.trend) return null;
    return { mode: 'none', dir: (cx && cx.trend) || z.trend, zone: su.zone, trig: su.trig, ctx: cid, base: su.zone };
  }
  // retração (log) de um preço numa Fibonacci: 0 em B, 1 em A
  const retrOf = (f, p) => (f.A > 0 && f.B > 0 && p > 0 ? (Math.log(f.B) - Math.log(p)) / (Math.log(f.B) - Math.log(f.A)) : (f.B - p) / (f.B - f.A));
  // ⭐ confluência: um alvo (por atingir) do timeframe de baixo, a andar contra a tendência do de cima, cai na zona de entrada do de cima (61,8%–78,6%)
  function confluence(hiFib, loFibs) {
    if (!hiFib) return null;
    const zLo = Math.min(lv(hiFib.A, hiFib.B, ENTRY[0]), hiFib.deep), zHi = Math.max(lv(hiFib.A, hiFib.B, ENTRY[0]), hiFib.deep);
    let best = null;
    for (const f of loFibs || []) {
      if (f.dir === hiFib.dir) continue;   // o de baixo tem de estar a caminhar para a zona do de cima
      for (const t of f.targets) {
        if (t.hit) continue;
        const lo = Math.max(t.lo, zLo), hi = Math.min(t.hi, zHi);
        if (lo <= hi) { const p = (lo + hi) / 2, r = retrOf(hiFib, p) * 100; if (!best || Math.abs(r - 63.4) < Math.abs(best.retr - 63.4)) best = { tgt: t.name, f: t.f, lo: t.lo, hi: t.hi, p, retr: r, role: f.role, src: f }; }
      }
    }
    return best;
  }
  // nome do alvo com a origem: "Alvo 2 do Diário" (perna principal) ou "Alvo 2 do Diário (mov. recente)" (perna do movimento recente)
  const starName = (c, dl, tfName) => `${c.tgt} do ${tfName}${dl && (dl.fibsI || []).includes(c.src) && !(dl.fibs || []).includes(c.src) ? ' (mov. recente)' : ''}`;
  // ---------- FVG por setup (a mesma leitura na app e no vigia) ----------
  // tamanho mínimo do FVG, em ATR do próprio timeframe (Definições: fvgMinK)
  const FVG_K = { '1M': 0.05, '1w': 0.05, '1d': 0.2, '4hc': 0.2, '4h': 0.2, '1h': 0.3, '15m': 0.3, '5m': 0.3 };
  const fvgK = (id, S) => { const m = S && S.fvgMinK, v = m && m[id]; return v != null && v !== '' ? +v : FVG_K[id] != null ? FVG_K[id] : 0.2; };
  const fsz = (f) => (f.top0 != null ? f.top0 - f.bot0 : f.top - f.bot);
  const fvgsK = (d, k) => ((d && d.ext && d.ext.res && d.ext.res.fvgs) || []).filter((f) => !(k && f.atr && fsz(f) < k * f.atr)).slice().sort((a, b) => a.mid - b.mid || a.created - b.created);
  const fCount = (d, k) => { const E = root.StructureEngine; return d && d.ext && d.ext.res && E && E.fvgCount ? E.fvgCount(d.ext.res, k) : null; };
  const SERIES = 2, VALID = 10;   // série contra mínima antes do 1.º FVG a favor · validade em velas do gatilho
  // st = setup já resolvido (zone/trig com ids reais, '4hc' incluído). Devolve:
  //  disc  = FVG de desconto/prémio (último FVG a favor aberto dentro da zona) e se o preço já lhe tocou nesta correção
  //  react = ⚡ pronto pela reação: depois do toque, o gatilho criou o 1.º FVG a favor depois de ≥ 2 contra (valid: ≤ 10 velas, sem FVG contra depois)
  //  top   = ⚠ possível topo/fundo: o TF da zona criou o 1.º FVG contra depois de uma perna limpa; conf = o gatilho também (1.º contra depois de ≥ 2 a favor)
  function fvgSetup(dm, st, S) {
    const dz = dm[st.zone], dt = dm[st.trig]; if (!dz || !dz.ext || !dz.ext.res || !dz.closed || !dt || !dt.ext || !dt.ext.res || !dt.closed) return null;
    const sz = dz.ext.snap, d = sz && sz.trend; if (!d) return null;
    const kz = fvgK(st.zone, S), kt = fvgK(st.trig, S), cz = fCount(dz, kz), zc = dz.closed, tc = dt.closed, price = dz.price;
    const inZ = sz.pullback >= 50 && sz.pullback <= 100, o = { dir: d, cz, ct: fCount(dt, kt), inZ, disc: null, react: null, top: null };
    const tT = (f) => (tc[f.created] ? tc[f.created].t : 0), seqT = fvgsK(dt, kt);
    const lv50 = sz.levels && sz.levels[50], lim = sz.protected;
    if (inZ && lv50 != null && lim != null) {
      const lo = Math.min(lv50, lim), hi = Math.max(lv50, lim);
      const cs = fvgsK(dz, kz).filter((f) => f.dir === d && f.filled == null && f.top > lo && f.bot < hi);
      cs.sort((a, b) => Math.abs((a.top + a.bot) / 2 - price) - Math.abs((b.top + b.bot) / 2 - price));
      const f = cs[0];
      if (f) {
        let tI = -1; const from = Math.max(cz && isFinite(cz.b) ? cz.b + 1 : 0, f.created + 1);
        for (let i = from; i < zc.length; i++) if (d === 1 ? zc[i].l <= f.top : zc[i].h >= f.bot) { tI = i; break; }
        o.disc = { f, touched: tI >= 0, inside: price >= f.bot && price <= f.top, t: tI >= 0 ? zc[tI].t : null, dist: (d === 1 ? f.top - price : f.bot - price) / price * 100 };
        if (tI >= 0) for (let j = SERIES; j < seqT.length; j++) {
          const g = seqT[j]; if (g.dir !== d || tT(g) < o.disc.t) continue;
          let ok = true; for (let q = 1; q <= SERIES; q++) if (seqT[j - q].dir === d) ok = false;
          if (!ok) continue;
          const after = seqT.slice(j + 1), age = tc.length - 1 - g.created;
          o.react = { f: g, at: tT(g), age, valid: age <= VALID && !after.some((h) => h.dir !== d) && inZ, after: after.length };
          break;
        }
      }
    }
    if (cz && cz.firstCon && cz.legC + cz.corC === 1 && cz.legF >= 1) {
      const fc = cz.firstCon, t0 = zc[fc.mid] ? zc[fc.mid].t : 0;
      o.top = { f: fc, inLeg: fc.mid <= cz.b, at: zc[fc.created] ? zc[fc.created].t : 0, conf: null };
      for (let j = SERIES; j < seqT.length; j++) {
        const g = seqT[j]; if (g.dir === d || tT(g) < t0) continue;
        let ok = true; for (let q = 1; q <= SERIES; q++) if (seqT[j - q].dir !== d) ok = false;
        if (!ok) continue;
        const after = seqT.slice(j + 1), age = tc.length - 1 - g.created;
        o.top.conf = { f: g, at: tT(g), age, valid: age <= VALID && !after.some((h) => h.dir === d) };
        break;
      }
    }
    // 🔥 pelos dois: a quebra de estrutura do gatilho veio depois da reação pelos FVG
    const lb = dt.int && dt.int.snap && dt.int.snap.lastBreak;
    o.brkT = lb && lb.barsAgo != null && tc[tc.length - 1 - lb.barsAgo] ? tc[tc.length - 1 - lb.barsAgo].t : null;
    o.double = !!(o.react && o.brkT != null && o.brkT >= o.react.at && lb && lb.dir === d);
    return o;
  }
  root.MSS_FIB = { FVG_K, fvgK, fvgsK, fCount, fvgSetup, ZID, orderBlocks, nextOB, resolveSetup, inZone, CTX_UP, fibsMore, confZones, ROLE_NM, starName, ENTRY, DEEP, INVAL, TGT, NEXT, lv, make, fibsOf, confluence, retrOf };
})(typeof window !== 'undefined' ? window : globalThis);

// Padrão ICT "sweep → quebra rápida → FVG" (AMD: acumulação, manipulação, distribuição).
// 1) sweep: a sombra passa um nível de liquidez e, até 2 velas depois, uma vela fecha de volta para dentro;
// 2) quebra rápida: até 10 velas depois do sweep, fecho para lá do último topo interno (fractal de 3 velas) antes do extremo;
// 3) FVG no deslocamento (entre o extremo do sweep e a quebra), ainda aberto;
// entrada no toque do FVG, stop no outro lado do FVG por fecho.
// Liquidez: topos/fundos da estrutura (fractal 3+3) do próprio TF e do TF de cima (2+2), dia/semana/mês anteriores,
// iguais (2+ topos/fundos a ≤ 0,1×ATR) e o range da Ásia (20h–24h de Nova Iorque, válido até às 16h do dia seguinte).
// Tudo calculado só com o passado (sem olhar para o futuro). Usado pelo Backtest da app (e, depois, pelo vigia).
(function (root) {
  'use strict';
  const H = 36e5, D = 864e5, DUR = { '5m': 3e5, '15m': 9e5, '1h': H, '4h': 4 * H, '1d': D, '1w': 7 * D };
  const UP = { '5m': '1h', '15m': '4h', '1h': '4h', '4h': '1d', '1d': '1w' }, DOWN = { '1d': '1h', '4h': '15m', '1h': '5m' };
  // janelas por timeframe: m = velas para a manipulação fechar de volta para dentro · v = velas (depois do sweep) para a quebra
  const WIN = { '5m': [6, 24], '15m': [4, 16], '1h': [3, 12], '4h': [2, 8], '1d': [2, 6] };
  const winOf = (id, W) => { const w = (W && W[id]) || WIN[id] || [2, 10]; return { m: Math.max(1, +w[0] || 1), v: Math.max(1, +w[1] || 1) }; };
  const dst = {};
  function nyOff(t) { const y = new Date(t).getUTCFullYear(); let c = dst[y]; if (!c) { const sun = (m, k) => { const d = new Date(Date.UTC(y, m, 1)); return Date.UTC(y, m, 1 + ((7 - d.getUTCDay()) % 7) + 7 * (k - 1)); }; c = dst[y] = [sun(2, 2) + 7 * H, sun(10, 1) + 6 * H]; } return t >= c[0] && t < c[1] ? -4 * H : -5 * H; }
  const nyH = (t) => { const x = new Date(t + nyOff(t)); return x.getUTCHours() + x.getUTCMinutes() / 60; };
  const nyDay = (t) => Math.floor((t + nyOff(t)) / D);
  const sessOf = (t) => { const h = nyH(t); return h >= 20 ? 'Ásia' : h >= 2 && h < 5 ? 'Londres' : h >= 7 && h < 10 ? 'Nova Iorque' : 'fora das sessões'; };
  function atrOf(T, n) { const a = new Array(T.length).fill(0); let s = 0; for (let i = 1; i < T.length; i++) { const tr = Math.max(T[i].h - T[i].l, Math.abs(T[i].h - T[i - 1].c), Math.abs(T[i].l - T[i - 1].c)); if (i <= n) { s += tr; a[i] = s / i; } else a[i] = (a[i - 1] * (n - 1) + tr) / n; } a[0] = a[1] || 0; return a; }
  function pivots(T, k) { const hi = [], lo = []; for (let i = k; i < T.length - k; i++) { let h = true, l = true; for (let q = 1; q <= k; q++) { if (!(T[i].h > T[i - q].h && T[i].h >= T[i + q].h)) h = false; if (!(T[i].l < T[i - q].l && T[i].l <= T[i + q].l)) l = false; if (!h && !l) break; } if (h) hi.push({ i, p: T[i].h }); if (l) lo.push({ i, p: T[i].l }); } return { hi, lo }; }
  const mirror = (T) => T.map((x) => ({ t: x.t, o: -x.o, h: -x.l, l: -x.h, c: -x.c }));
  // FVG de 3 velas no sentido d (1 = de subida nas velas dadas) com tamanho mínimo k×ATR
  function fvgs(T, atr, k) { const up = [], dn = []; for (let m = 1; m < T.length - 1; m++) { const a = T[m - 1], b = T[m + 1], mn = k * (atr[m] || 0); if (b.l > a.h && b.l - a.h >= mn) up.push({ mid: m, bot: a.h, top: b.l }); if (a.l > b.h && a.l - b.h >= mn) dn.push({ mid: m, bot: b.h, top: a.l }); } return { up, dn }; }
  // listas ordenadas de níveis ativos (L = fundos por baixo do preço, H = topos por cima)
  function lb(arr, p) { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m].p < p) a = m + 1; else b = m; } return a; }
  function eqTag(arr, lv, tol) { for (let z = lb(arr, lv.p - tol); z < arr.length && arr[z].p <= lv.p + tol; z++) { const o = arr[z]; if (o.piv && !o.dead) { if (!o.ty.includes('iguais')) o.ty.push('iguais'); if (!lv.ty.includes('iguais')) lv.ty.push('iguais'); } } }
  function ins(arr, lv) { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m].p < lv.p) a = m + 1; else b = m; } arr.splice(a, 0, lv); }
  // padrões de subida (sweep de fundos) nas velas T (já espelhadas para os de descida); HT = velas do TF de cima (mesmo espelho)
  // O (opcional): { auto: { fr, htf, per, kz, eq }, levels: [{ p, side, ty, i }] (estáticos, já no espaço destas velas), lines: [{ ty, v: (t) => preço }] }
  // sem O = tudo automático (como no Backtest)
  function scanUp(T, HT, id, k, W, O) {
    const win = winOf(id, W), AU = (O && O.auto) || { fr: 1, htf: 1, per: 1, kz: 1, eq: 1 }, ULN = (O && O.lines) || [];
    const n = T.length, dur = DUR[id] || H, atr = atrOf(T, 14), F = fvgs(T, atr, k), pv3 = pivots(T, 3), pv1 = pivots(T, 1);
    const ev = new Map(), add = (j, lv) => { if (j < n) { if (!ev.has(j)) ev.set(j, []); ev.get(j).push(lv); } };
    if (AU.fr) { pv3.lo.forEach((x) => add(x.i + 4, { p: x.p, side: 'L', ty: ['estrutura'], piv: 1 })); pv3.hi.forEach((x) => add(x.i + 4, { p: x.p, side: 'H', ty: ['estrutura'], piv: 1 })); }
    { const bs = (tt) => { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (T[m].t < tt) a = m + 1; else b = m; } return a; };   // nível com hora (t) → 1.ª vela destas a partir dessa hora
      for (const lv of (O && O.levels) || []) { const i = lv.t != null ? bs(lv.t) : lv.i; if (i < n) add(Math.max(1, i), { p: lv.p, side: lv.side, ty: [lv.ty], piv: 1 }); } }   // HH/HL/LH/LL da estrutura da app
    if (AU.htf && HT && HT.length > 10) { const hd = DUR[UP[id]] || dur * 4, hp = pivots(HT, 2); let q = 0; const at = (tt) => { while (q < n && T[q].t < tt) q++; return q; };
      const evs = hp.lo.map((x) => ({ tt: HT[x.i + 2] ? HT[x.i + 2].t + hd : Infinity, lv: { p: x.p, side: 'L', ty: ['estrutura TF de cima'], piv: 1 } })).concat(hp.hi.map((x) => ({ tt: HT[x.i + 2] ? HT[x.i + 2].t + hd : Infinity, lv: { p: x.p, side: 'H', ty: ['estrutura TF de cima'], piv: 1 } }))).sort((a, b) => a.tt - b.tt);
      for (const e of evs) { if (!isFinite(e.tt)) continue; add(at(e.tt), e.lv); } }
    // dia / semana / mês anteriores
    const per = [[dur <= D, (t) => Math.floor(t / D), 'dia anterior', 'pd'], [dur < 7 * D, (t) => Math.floor((t / D + 3) / 7), 'semana anterior', 'pw'], [dur <= 7 * D, (t) => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }, 'mês anterior', 'pm']];   // no Diário, o dia anterior é a vela de ontem (sweep do máximo/mínimo de ontem)
    // só o período anterior conta (ICT clássico): os níveis do período P−1 entram no início de P e caducam no início de P+1; lab = de que dia/semana/mês é
    const dmY = (t) => { const d = new Date(t); return [d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear()]; }, MES = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
    const labOf = (pk, t0, t1) => { const a = dmY(t0), b = dmY(t1), p2 = (x) => String(x).padStart(2, '0');
      return pk === 'pd' ? `dia ${p2(a[0])}/${p2(a[1])}` : pk === 'pm' ? `mês de ${MES[a[1] - 1]} ${String(a[2]).slice(2)}` : a[1] === b[1] ? `semana de ${a[0]}–${b[0]}/${p2(b[1])}` : `semana de ${a[0]}/${p2(a[1])}–${b[0]}/${p2(b[1])}`; };
    for (const [on, key, nm, pk] of per) { if (!on || !(AU.per || AU[pk])) continue; let k0 = key(T[0].t), hi = -Infinity, lo = Infinity, j0 = 0, prev = null; for (let j = 0; j < n; j++) { const kk = key(T[j].t); if (kk !== k0) { if (prev) prev.forEach((x) => { x.until = j; }); prev = null; if (isFinite(lo) && j0 > 0) { const lab = labOf(pk, T[j0].t, T[j - 1].t), a = { p: lo, side: 'L', ty: [nm], lab, i0: j0 }, b = { p: hi, side: 'H', ty: [nm], lab, i0: j0 }; add(j, a); add(j, b); prev = [a, b]; } k0 = kk; hi = -Infinity; lo = Infinity; j0 = j; } hi = Math.max(hi, T[j].h); lo = Math.min(lo, T[j].l); } }
    // killzones (só no 5m, 15m e 1H): máx./mín. da Ásia (20h–24h NY), Londres (2h–5h) e Nova Iorque (7h–10h); valem até às 16h (Ásia, Londres) / 20h (NY) do mesmo dia
    const asia = new Map();
    if (dur <= H && AU.kz) for (const [nm, h0, h1, ex] of [['Ásia', 20, 24, 16], ['Londres', 2, 5, 16], ['Nova Iorque', 7, 10, 20]]) { let cur = null;
      for (let j = 0; j < n; j++) { const h = nyH(T[j].t), dd = nyDay(T[j].t), key = h0 >= 20 ? (h >= h0 ? dd + 1 : dd) : dd, inS = h0 >= 20 ? h >= h0 : h >= h0 && h < h1;
        if (inS) { if (!cur || cur.key !== key) cur = { key, hi: -Infinity, lo: Infinity }; cur.hi = Math.max(cur.hi, T[j].h); cur.lo = Math.min(cur.lo, T[j].l); }
        else if (cur && !cur.done && (h0 >= 20 ? dd === cur.key : dd === cur.key && h >= h1)) { cur.done = true; const a = { p: cur.lo, side: 'L', ty: [nm], exp: [dd, ex] }, b = { p: cur.hi, side: 'H', ty: [nm], exp: [dd, ex] }; add(j, a); add(j, b); asia.set(nm + dd, [a, b]); } } }
    const Ls = [], Hs = [], out = [], cands = [];
    let pend = null, ph = 0;   // ph: índice no pv1.hi do último topo interno confirmado
    const byMidDn = new Map(); F.dn.forEach((f) => byMidDn.set(f.mid + 1, (byMidDn.get(f.mid + 1) || []).concat([f])));
    for (let j = 1; j < n; j++) {
      const c = T[j], px = Math.min(T[j - 1].c, c.o), pxH = Math.max(T[j - 1].c, c.o);
      // níveis novos (só se ainda estiverem do lado certo do preço); iguais = 2+ topos/fundos de estrutura a ≤ 0,1×ATR
      for (const lv of ev.get(j) || []) { const tol = 0.1 * (atr[j] || 0); if (lv.side === 'L') { if (lv.p >= px) continue; if (lv.piv && AU.eq) eqTag(Ls, lv, tol); ins(Ls, lv); } else { if (lv.p <= pxH) continue; if (lv.piv && AU.eq) eqTag(Hs, lv, tol); ins(Hs, lv); } }
      if (asia.size) { const h = nyH(c.t), dd = nyDay(c.t); for (const [kk, a] of asia) { if (dd > a[0].exp[0] || (dd === a[0].exp[0] && h >= a[0].exp[1])) { a[0].dead = a[1].dead = true; asia.delete(kk); } } }
      while (ph < pv1.hi.length && pv1.hi[ph].i + 1 <= j) ph++;
      // topos consumidos (o preço passou por cima)
      while (Hs.length && Hs[0].p < c.h) Hs.shift();
      // fundos passados pela sombra
      const hit = []; while (Ls.length && Ls[Ls.length - 1].p > c.l) { const lv = Ls.pop(); if (!lv.dead && !(lv.until <= j)) hit.push(lv); }
      // as tuas linhas (valor na vela): contam enquanto o preço fechou por cima delas na vela anterior
      for (const ul of ULN) { const v = ul.v(c.t), v0 = ul.v(T[j - 1].t); if (!(isFinite(v) && isFinite(v0))) continue; if (T[j - 1].c > v0 && c.l < v) hit.push({ p: v, ty: [ul.ty], user: 1 }); }
      if (hit.length) { if (!pend) pend = { j0: j, top: -Infinity, ext: c.l, extI: j, ty: new Set(), lab: new Set(), i0: null }; for (const lv of hit) { if (lv.i0 != null) pend.i0 = pend.i0 == null ? lv.i0 : Math.min(pend.i0, lv.i0); pend.top = Math.max(pend.top, lv.p); lv.ty.forEach((x) => pend.ty.add(x)); if (lv.lab) pend.lab.add(lv.lab); } }
      if (pend) { if (c.l <= pend.ext) { pend.ext = c.l; pend.extI = j; }
        if (c.c > pend.top) { // sweep confirmado: o último topo interno antes do extremo é a linha a quebrar
          let b = null; for (let q = ph - 1; q >= 0; q--) if (pv1.hi[q].i < pend.extI) { b = pv1.hi[q]; break; }
          if (b && b.p > c.c) cands.push({ j0: pend.j0, js: j, ext: pend.ext, extI: pend.extI, top: pend.top, ty: [...pend.ty], lab: [...pend.lab], i0: pend.i0, brk: b.p, brkI: b.i, sess: sessOf(T[pend.extI].t) });
          else if (b && b.p <= c.c) cands.push({ j0: pend.j0, js: j, ext: pend.ext, extI: pend.extI, top: pend.top, ty: [...pend.ty], lab: [...pend.lab], i0: pend.i0, brk: b.p, brkI: b.i, sess: sessOf(T[pend.extI].t), jb: j });
          pend = null; }
        else if (j - pend.j0 >= win.m - 1) pend = null; }
      // candidatos: quebra rápida (≤ 10 velas) e depois o FVG do deslocamento
      for (let q = cands.length - 1; q >= 0; q--) { const k2 = cands[q];
        if (k2.jb == null) { if (c.c < k2.ext || j - k2.js > win.v) { cands.splice(q, 1); continue; } if (j > k2.js && c.c > k2.brk) k2.jb = j; continue; }
        if (j < k2.jb + 1) continue;
        cands.splice(q, 1);
        const cand = F.up.filter((f) => f.mid > k2.extI && f.mid <= k2.jb).filter((f) => { for (let z = f.mid + 2; z <= j; z++) if (T[z].c < f.bot) return false; return true; });
        if (!cand.length) continue;
        const f = cand.reduce((a, b) => (b.top > a.top ? b : a)); if (out.some((o) => o.fvg.mid === f.mid)) continue;   // o mesmo FVG já veio de outro sweep da mesma perna
        const tg = (() => { for (let z = 0; z < Hs.length; z++) if (!Hs[z].dead && !(Hs[z].until <= j) && Hs[z].p > c.c) return Hs[z]; return null; })();
        out.push({ jc: j, jb: k2.jb, js: k2.js, brk: k2.brk, brkI: k2.brkI, ext: k2.ext, extI: k2.extI, j0: k2.j0, top: k2.top, ty: k2.ty, lab: k2.lab || [], i0: k2.i0, sess: k2.sess, fvg: f, tgt: tg ? tg.p : null, tgTy: tg ? tg.ty.join('+') : '' });
      }
    }
    return { pats: out, F, atr };
  }
  // simula a entrada no FVG (toque) a partir da vela jc+1 nas velas T; devolve os trades por variante de saída
  const EXITS = ['2b', 'liq'], MGS = [0, 2, 3, 5, 10], STPS = ['c', 't', 'x'];
  // stops: c = fecho do outro lado do FVG · t = toque no outro lado do FVG · x = toque no extremo do sweep (ext)
  function trade(T, F, from, f, tgt, cap, ext) {
    const n = T.length; let jt = -1;
    for (let j = from; j < Math.min(n, from + 50); j++) { const c = T[j]; if (tgt != null && c.h >= tgt) return { miss: 'fugiu' }; if (c.l <= f.top) { jt = j; break; } }
    if (jt < 0) return { miss: 'não voltou' };
    const c0 = T[jt], e = Math.min(c0.o, f.top); if (!(e > f.bot)) return { miss: 'abriu do outro lado' };
    const dnBy = new Map(); for (const g of F.dn) if (g.mid - 1 >= jt) dnBy.set(g.mid + 1, g);
    const res = [], held = {};
    for (const stp of STPS) { const sl = stp === 'x' ? ext : f.bot; if (sl == null || !(e > sl)) continue; const risk = e - sl;
      const hit = (j) => (stp === 'c' ? T[j].c < sl : T[j].l <= sl), px0 = (j) => (stp === 'c' ? T[j].c : j === jt ? sl : Math.min(T[j].o, sl));
      // segurou = +1 R a favor antes do stop (a vela da entrada só conta para o stop)
      let h = hit(jt) ? false : null; for (let j = jt + 1; j < n && h == null; j++) { if (hit(j)) h = false; else if (T[j].h >= e + risk) h = true; } held[stp] = h;
      for (const ex of EXITS) for (const mg of MGS) { if (ex === 'liq' && tgt == null) continue;
        const tps = [mg ? e + mg * risk : null, ex === 'liq' ? tgt : null].filter((x) => x != null), tp = tps.length ? Math.min(...tps) : null; let r = null;
        for (let j = jt; j < n; j++) { const c = T[j];
          if (hit(j)) { r = { px: px0(j), j, why: 'stop' }; break; }
          if (j > jt && tp != null && c.h >= tp) { r = { px: Math.max(c.o, tp), j, why: tp === tgt ? 'liquidez' : 'alvo ' + mg + ' R' }; break; }
          if (j > jt) { const g = dnBy.get(j - 1); if (g && c.c <= g.top) { r = { px: c.c, j, why: 'FVG contrário' }; break; } }
          if (j - jt > cap) { r = { px: c.c, j, why: 'tempo' }; break; } }
        if (r) res.push({ stp, ex, mg, R: (r.px - e) / risk, why: r.why, bars: r.j - jt, risk }); } }
    return { jt, e, held, res };
  }
  // corre tudo num ativo: P = { id: velas } (5m…1w); tfs = TFs do padrão; k(id) = tamanho mínimo do FVG em ATR
  function run(sym, P, tfs, k, W) {
    const out = [];
    for (const id of tfs) { const T0 = P[id]; if (!T0 || T0.length < 200) continue;
      for (const d of [1, -1]) {
        const T = d === 1 ? T0 : mirror(T0), HT0 = P[UP[id]], HT = HT0 ? (d === 1 ? HT0 : mirror(HT0)) : null, { pats, F } = scanUp(T, HT, id, k(id));
        const lid = DOWN[id], L0 = lid ? P[lid] : null, L = L0 && L0.length > 200 ? (d === 1 ? L0 : mirror(L0)) : null, LA = L ? atrOf(L, 14) : null, LF = L ? fvgs(L, LA, k(lid)) : null;
        for (const p of pats) {
          // rácio que se vê antes de entrar: da borda do FVG até à liquidez do outro lado, em múltiplos do risco (borda → outro lado do FVG)
          const rr0 = p.tgt != null ? (p.tgt - p.fvg.top) / (p.fvg.top - p.fvg.bot) : null, rrx = p.tgt != null ? (p.tgt - p.fvg.top) / (p.fvg.top - p.ext) : null;
          const base = { sym, tf: id, dir: d, ty: p.ty, sess: p.sess, t: T[p.jc].t, rr0, rrx };
          const tr = trade(T, F, p.jc + 1, p.fvg, p.tgt, 500, p.ext);
          out.push(Object.assign({ kind: 'pat', mode: 'd', touched: !tr.miss, miss: tr.miss || '', held: tr.held ? tr.held.c : null, heldT: tr.held ? tr.held.t : null, heldX: tr.held ? tr.held.x : null }, base));
          if (!tr.miss) for (const r of tr.res) out.push(Object.assign({ kind: 'tr', mode: 'd', stp: r.stp, R: r.R, ex: r.ex, mg: r.mg, why: r.why, bars: r.bars, rk: r.risk / Math.abs(tr.e) * 100, held: tr.held[r.stp], t1: T[tr.jt].t }, base));
          // entrada fina: no TF de baixo, o 1.º FVG do mesmo sentido que nasce com o preço dentro do FVG de cima
          if (L && T[p.jc].t + (DUR[id] || H) >= L[0].t && T[p.jc].t + (DUR[id] || H) < L[L.length - 1].t) { const t0 = T[p.jc].t + (DUR[id] || H), tEnd = t0 + 20 * (DUR[id] || H); let s0 = 0, a = 0, b = L.length; while (a < b) { const m = (a + b) >> 1; if (L[m].t < t0) a = m + 1; else b = m; } s0 = a;
            let ji = -1, ok = true; for (let j = s0; j < L.length && L[j].t < tEnd; j++) { if (p.tgt != null && L[j].h >= p.tgt) { ok = false; break; } if (L[j].c < p.fvg.bot) { ok = false; break; } if (L[j].l <= p.fvg.top) { ji = j; break; } }
            if (!ok || ji < 0) { out.push(Object.assign({ kind: 'pat', mode: 'f', lt: lid, touched: false, miss: ok ? 'não voltou' : 'fugiu/falhou' }, base)); continue; }
            const fs0 = p.fvg.top - p.fvg.bot, lf = LF.up.find((g) => g.mid + 1 >= ji && L[g.mid + 1] && L[g.mid + 1].t < tEnd && g.top <= p.fvg.top && g.bot >= p.fvg.bot - fs0);
            if (!lf) { out.push(Object.assign({ kind: 'pat', mode: 'f', lt: lid, touched: false, miss: 'sem FVG no TF de baixo' }, base)); continue; }
            const t2 = trade(L, LF, lf.mid + 2, lf, p.tgt, 2000, p.ext);
            out.push(Object.assign({ kind: 'pat', mode: 'f', lt: lid, touched: !t2.miss, miss: t2.miss || '', held: t2.held ? t2.held.c : null, heldT: t2.held ? t2.held.t : null, heldX: t2.held ? t2.held.x : null }, base));
            if (!t2.miss) for (const r of t2.res) out.push(Object.assign({ kind: 'tr', mode: 'f', lt: lid, stp: r.stp, R: r.R, ex: r.ex, mg: r.mg, why: r.why, bars: r.bars, rk: r.risk / Math.abs(t2.e) * 100, held: t2.held[r.stp], t1: L[t2.jt].t }, base)); }
        }
      }
    }
    return out;
  }
  // texto do tipo de liquidez com a data: "semana anterior" → "semana de 1–5/12" (o "anterior" conta a partir da vela do sweep, não de hoje)
  const tyTxt = (ty, lab) => ty.map((x) => { const k = x === 'dia anterior' ? 'dia ' : x === 'semana anterior' ? 'semana ' : x === 'mês anterior' ? 'mês ' : null; const l = k && (lab || []).find((z) => z.startsWith(k)); return l || x; }).join(' + ');
  // para o gráfico: padrões dos dois lados nas velas T (já fechadas), com o resultado (stop por fecho no FVG) e preços reais
  function detect(T, HT, id, k, W, O) {
    const out = [];
    if (!T || T.length < 60) return out;
    for (const d of [1, -1]) {
      const TT = d === 1 ? T : mirror(T), H2 = HT && HT.length > 10 ? (d === 1 ? HT : mirror(HT)) : null, P = (x) => (x == null ? null : d === 1 ? x : -x);
      const O2 = O ? { auto: O.auto, levels: (O.levels || []).map((l) => (d === 1 ? l : { p: -l.p, side: l.side === 'L' ? 'H' : 'L', ty: l.ty, i: l.i, t: l.t })), lines: (O.lines || []).map((l) => (d === 1 ? l : { ty: l.ty, v: (t) => -l.v(t) })) } : undefined;
      const { pats, F } = scanUp(TT, H2, id, k, W, O2);
      for (const p of pats) {
        const tr = trade(TT, F, p.jc + 1, p.fvg, p.tgt, 500, p.ext); let st = 'à espera', endI = null;
        if (tr.miss) { st = /fugiu/.test(tr.miss) ? 'fugiu sem voltar' : tr.miss === 'não voltou' && p.jc + 51 > TT.length ? 'à espera do toque' : tr.miss; }
        else { const r = (tr.res || []).find((x) => x.stp === 'c' && x.ex === '2b' && x.mg === 2); st = tr.held.c === true ? 'segurou' : tr.held.c === false ? 'falhou' : 'em curso'; if (r) endI = tr.jt + r.bars; }
        out.push({ dir: d, j0: p.j0, js: p.js, jb: p.jb, jc: p.jc, extI: p.extI, brkI: p.brkI, ty: tyTxt(p.ty, p.lab), tyA: p.ty.join(' + '), lvI: p.i0, sess: p.sess, lvl: P(p.top), ext: P(p.ext), brk: P(p.brk), tgt: P(p.tgt), fvgA: P(p.fvg.top), fvgB: P(p.fvg.bot), fvgI: p.fvg.mid, jt: tr.jt, endI, st, rr: p.tgt != null ? (p.tgt - p.fvg.top) / (p.fvg.top - p.fvg.bot) : null });
      }
    }
    return out.sort((a, b) => a.jc - b.jc);
  }
  // níveis da estrutura da app para o ICT no timeframe id: a estrutura do gráfico (no 4H, a de contexto = tendência principal);
  // o movimento recente entra nos timeframes de "rec" (no 4H = a estrutura do 4H de gatilho; nos outros, a camada interna se for diferente)
  // get(chave) devolve os dados do gráfico ({ ext, int }) — app: data[chave]; vigia: dm[chave]
  // níveis da estrutura da app para o ICT de um padrão no timeframe id: a estrutura do próprio timeframe e as de cima, nunca abaixo de "min"
  // (ex.: min '1h' → padrão no 5m procura sweeps nos topos/fundos do 1H, 4H e Diário). No 4H, a de contexto = tendência principal.
  // O movimento recente entra nos timeframes de estrutura em "rec" (no 4H = a estrutura do 4H de gatilho; nos outros, a camada interna se for diferente).
  // get(chave) devolve os dados do gráfico ({ ext, int, closed }) — app: data[chave]; vigia: dm[chave]. Cada nível leva a hora (t) a partir da qual já era conhecido.
  // a estrutura vai até ao Anual: um padrão no 5m pode varrer um topo/fundo do Semanal, Mensal, 3M, 6M ou Anual
  const S_ORD = ['5m', '15m', '1h', '4h', '1d', '1w', '1M', '3M', '6M', '1Y'], S_LBL = { '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': 'D', '1w': 'Semanal', '1M': 'Mensal', '3M': '3M', '6M': '6M', '1Y': 'Anual' }, S_DUR = { '1M': 30 * D, '3M': 91 * D, '6M': 182 * D, '1Y': 365 * D };
  function structLevels(get, id, rec, min) {
    const out = [], a = Math.max(S_ORD.indexOf(id), min && min !== 'own' ? S_ORD.indexOf(min) : -1);
    const sw = (d, cs, sid, nm) => { const dur = DUR[sid] || S_DUR[sid] || H; for (const s of d && d.res && d.res.swings ? d.res.swings : []) { if (s.provisional || !isFinite(s.p)) continue;
      const ci = Math.min(s.conf != null ? s.conf : s.i + 3, cs.length - 1); if (ci < 0 || !cs[ci]) continue;
      out.push({ p: s.p, side: s.type === 'H' ? 'H' : 'L', ty: `${s.label || s.type} ${S_LBL[sid]} ${nm}`, t: cs[ci].t + dur }); } };
    for (const sid of !min || min === 'own' ? [id] : S_ORD.slice(Math.max(0, a))) {   // "Própria": só a estrutura do próprio timeframe (como antes)
      const d = get(sid), c = sid === '4h' ? get('4hc') : null, R = (rec || []).includes(sid), cs = (x) => (x && (x.closed || x.candles)) || [];
      if (c) { sw(c.ext, cs(c), sid, '(estrutura)'); if (R && d) sw(d.ext, cs(d), sid, '(movimento recente)'); }
      else if (d) { sw(d.ext, cs(d), sid, '(estrutura)'); if (R && d.int && d.int !== d.ext) sw(d.int, cs(d), sid, '(movimento recente)'); }
    }
    return out;
  }
  root.MSS_AMD = { structLevels, detect, WIN, run, scanUp, mirror, sessOf, nyH, UP, DOWN, EXITS, MGS, STPS };
})(typeof window !== 'undefined' ? window : globalThis);

// Alertas do Scanner de Estrutura — a lógica (sem rede): recebe velas, definições e marcações; devolve as mensagens.
// Corre no vigia (Google Apps Script) e nos testes no computador. Usa o mesmo motor de estrutura da app (engine.js).
(function (root) {
  'use strict';
  const E = root.StructureEngine;
  const TF_MS = { '1Y': 365 * 864e5, '6M': 182 * 864e5, '3M': 91 * 864e5, '1M': 30 * 864e5, '1w': 7 * 864e5, '1d': 864e5, '4h': 144e5, '1h': 36e5, '15m': 9e5, '5m': 3e5 };
  const LBL = { '1Y': 'Anual', '6M': '6M', '3M': '3M', '1M': 'Mensal', '1w': 'Semanal', '1d': 'Diário', '4h': '4H', '4hc': '4H contexto', '1h': '1H', '15m': '15m', '5m': '5m' };
  const CTX_DEFAULT = { '1M': '6M', '1w': '1M', '1d': '1w', '4h': '1d', '1h': '4h', '15m': '1h', '5m': '15m' };
  const MAGG = { '3M': 3, '6M': 6, '1Y': 12 };
  // opções dos alertas (settings.alerts na app)
  const A_DEF = {
    on: true, tgToken: '', tgChat: '', relay: '',
    setupOn: true, confOn: true, setups: {}, minPull: 50, fOnlyFvg: false, fOnlyStrong: false, fOnlyVol: false, fOnlyCtx: false, fOnlySync: false,
    fvgOn: true,
    kzOn: true, kzLondon: true, kzNy: true, kzAsia: true, kzDay: true, kzLon: true,
    weekOn: true, dayOn: false, monthOn: true, weekSweep: true, weekClose: true,
    brkOn: true, brkTfs: ['1M', '1w', '1d'], brkBos: false,
    emaOn: true,   // cruzamento EMA 8/21 no Diário
    fvgrOn: true,   // FVG por setup: ⚡ pronto pela reação (o 🔥 FVG em sintonia é uma marca no título do PRONTO; filtro fOnlySync)
    fvgxMin: 1,   // 1.º FVG contrário: só nas posições abertas (📌 Trades), nos timeframes do setup da posição
    posOn: true, posK: { zona: true, quebra: true, lim: true, inv: true, stop: true, fvgx: true }, posTg: true,   // avisos das posições abertas
    fvglOn: true, fvglTfs: ['1M', '1w', '1d', '4hc', '1h'], fvglPct: 0.5,   // o preço entra num FVG colado a uma linha tua
    earnOn: true, earnDays: 2,   // resultados das empresas (todos os favoritos): aviso N dias antes
    lineAll: false, linePct: 0,   // linhas: todas as dos favoritos (sem 🔔) · distância por defeito (0 = automática: 1% do Diário para cima, 0,5% abaixo)
    nearOn: true, nearTfs: ['1M', '1w', '1d', '4h'], nearTfsR: ['1M', '1w', '1d'], nearPct: { '1Y': 8, '6M': 6, '3M': 5, '1M': 5, '1w': 3, '1d': 2, '4h': 1 }, nearInv: true, nearCont: false,
    smaOn: true, smaTfs: ['1w', '1d'], smaPre: 0, smaRearm: 5,
    tgtOn: true, tgtPct: 1, lineOn: true, lnTgOn: false,   // lnTgOn: linhas e alertas de preço também no Telegram (por defeito só na app; por ativo/lista em Alertas)
    revOn: false, revTfs: ['4h', '1d', '1w', '1M'], revMin: 5,
    // para quem vale cada alerta: ativos normais (forA) e rácios A/B (forR)
    forA: { setup: true, fvg: true, kz: true, week: true, near: true, sma: true, tgt: true, line: true, brk: true, ema: true, fvgl: true, fvgr: true },
    // rácios: só estrutura do Diário para cima e as tuas linhas (forRv2: o padrão novo substituiu o antigo uma vez)
    forR: { setup: false, fvg: false, kz: false, week: false, near: true, sma: false, tgt: false, line: true, brk: true, ema: false, fvgl: true, fvgr: false },
  };
  const GRP_KEYS = { setup: ['setupOn', 'confOn'], fvg: ['fvgOn'], kz: ['kzOn'], week: ['weekOn', 'dayOn', 'monthOn'], near: ['nearOn'], sma: ['smaOn'], tgt: ['tgtOn'], line: ['lineOn'], brk: ['brkOn'], ema: ['emaOn'], fvgl: ['fvglOn'], fvgr: ['fvgrOn'] };
  const FB = root.MSS_FIB;
  // as escolhas de alertas que valem para este ativo (rácio ou não)
  function applyP(o, p) {
    const M = { lnt: 'lnTgOn', ema: 'emaOn', brk: 'brkOn', fvg: 'fvgOn', kz: 'kzOn', near: 'nearOn', sma: 'smaOn', tgt: 'tgtOn', line: 'lineOn', rev: 'revOn', fvgl: 'fvglOn', fvgr: 'fvgrOn' };
    for (const k in M) if (p[k] != null) o[M[k]] = !!p[k];
    if (p.week === false) { o.weekOn = false; o.dayOn = false; o.monthOn = false; } else if (p.week === true && !o.weekOn && !o.dayOn && !o.monthOn) { o.weekOn = true; o.monthOn = true; }
    const sus = Object.keys(p).filter((k) => k.indexOf('su:') === 0);
    if (sus.length) { o.setups = Object.assign({}, o.setups); sus.forEach((k) => { o.setups[k.slice(3)] = !!p[k]; }); o.setupOn = sus.some((k) => p[k]); }
  }
  function effA(A, sym, S) {
    const r = /^[^/\s]+\/[^/\s]+$/.test(String(sym || '')), g = Object.assign({}, r ? A_DEF.forR : A_DEF.forA, (r ? (A.forRv2 ? A.forR : null) : A.forA) || {}), o = Object.assign({}, A);
    if (r) o.nearTfs = (A.nearTfsR || A_DEF.nearTfsR).slice();   // rácios: timeframes próprios no Perto da inversão
    for (const k in GRP_KEYS) if (g[k] === false) GRP_KEYS[k].forEach((x) => { o[x] = false; });
    // escolhas por ativo (página Alertas → Por ativo): mandam sobre o resto
    const p = A.per && A.per[sym];
    if (p) { const q = Object.assign({}, p); if (q.week === true) delete q.week; applyP(o, q); }
    o.posOn = o.posOn !== false;
    return o;
  }
  // este ativo tem algum alerta ligado? (senão o vigia nem o analisa)
  function anyOn(A, sym, S) {
    return true;   // a aba Sinais da app mostra todos os alertas de todos os favoritos: o vigia analisa sempre todos
    if (((S && S.pos) || []).some((p) => p.sym === sym) || (((S && S.ictA) || {})[sym] || []).length) return true;
    const e = effA(A, sym, S), su = e.setupOn && ((S && S.setups) || []).some((x) => x.on && (e.setups || {})[x.name] !== false);
    const ln = (e.lineOn && (((S && S.lines) || {})[sym] || []).some((l) => l.alert || e.lineAll)) || ((S && S.pAlerts) || {})[sym] && S.pAlerts[sym].length;
    return !!(su || e.fvglOn || e.fvgrOn || e.emaOn || e.brkOn || e.kzOn || e.weekOn || e.dayOn || e.monthOn || e.nearOn || e.smaOn || e.revOn || ln);
  }
  const KZ_PROFILES = { ict: { asia: [20, 24], londres: [2, 5], ny: [7, 10], fecho: [10, 12] }, cripto: { asia: [20, 24], londres: [2, 5], ny: [8.5, 11] } };

  // ---------- hora de Nova Iorque (regras de mudança de hora dos EUA, sem depender do Intl) ----------
  function nyOffsetH(ms) {
    const y = new Date(ms).getUTCFullYear();
    const sun = (mo, nth) => { const wd = new Date(Date.UTC(y, mo, 1)).getUTCDay(); return 1 + (7 - wd) % 7 + 7 * (nth - 1); };
    const start = Date.UTC(y, 2, sun(2, 2), 7), end = Date.UTC(y, 10, sun(10, 1), 6);   // 2.º domingo de março 2h → 1.º domingo de novembro 2h
    return ms >= start && ms < end ? -4 : -5;
  }
  function nyParts(ms) { const d = new Date(ms + nyOffsetH(ms) * 36e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours() + d.getUTCMinutes() / 60, wd: (d.getUTCDay() + 6) % 7 }; }
  function dayKey(S, ms) { if (S.dayStart === 'utc') return Math.floor(ms / 864e5); const p = nyParts(ms); return Date.UTC(p.y, p.m - 1, p.d) / 864e5; }
  function weekKey(S, ms) { const dk = dayKey(S, ms); const wd = S.dayStart === 'utc' ? (new Date(dk * 864e5).getUTCDay() + 6) % 7 : nyParts(ms).wd; return dk - wd; }
  function sessionsCfg(S) {
    const m = Object.assign({}, KZ_PROFILES[S.kzProfile] || KZ_PROFILES.cripto);
    String(S.sessions || '').split(/[,;]+/).forEach((p) => { const r = /(\w+)\s*:\s*([\d.]+)\s*-\s*([\d.]+)/.exec(p.trim()); if (r) m[r[1].toLowerCase()] = [+r[2], +r[3]]; });
    return m;
  }
  const inSess = (h, s) => (s[0] <= s[1] ? h >= s[0] && h < s[1] : h >= s[0] || h < s[1]);

  // ---------- números como na app (pt-PT) ----------
  function fmt(p) {
    if (p == null || !isFinite(p)) return '—';
    const d = p >= 1000 ? 0 : p >= 100 ? 1 : p >= 1 ? 2 : p >= 0.01 ? 4 : 6;
    const s = Math.abs(p).toFixed(d).split('.');
    const int = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (p < 0 ? '-' : '') + int + (s[1] ? ',' + s[1] : '');
  }
  const pct = (x) => (x == null || !isFinite(x) ? '—' : x.toFixed(1).replace('.', ',') + '%');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // ---------- marcações (o mesmo formato que a app grava na conta) ----------
  function deserEd(r) {
    const L = (x) => ({ ign: new Set((x && x.ign) || []), add: new Map((x && x.add) || []), noBreak: new Set((x && x.noBreak) || []), yesBreak: new Set((x && x.yesBreak) || []), start: (x && x.start) || null, modes: (x && x.modes) || [], noLvl: new Set((x && x.noLvl) || []), blank: !!(x && x.blank), range: (x && x.range) || null, hideAuto: (x && x.hideAuto) || {} });
    return { fvg: new Set(r.fvg || []), int: L(r.int), ext: L(r.ext) };
  }
  // a hora mais antiga referida pelas marcações (para saber se é preciso ir buscar mais história)
  function earliestEdit(ed) {
    if (!ed) return Infinity;
    let m = Infinity; const see = (t) => { if (typeof t === 'number' && t < m) m = t; };
    for (const L of [ed.int, ed.ext]) {
      L.ign.forEach(see); L.add.forEach((v, k) => see(k)); L.noBreak.forEach(see); L.yesBreak.forEach(see); L.noLvl.forEach(see);
      if (L.start) see(L.start.t); (L.modes || []).forEach((x) => see(x && x.t));
    }
    ed.fvg.forEach(see);
    return m;
  }
  function failFor(S, id) {
    const m = {}; String(S.failByTf || '').split(/[,;\s]+/).forEach((p) => { const kv = p.split(':'); if (kv[0] && kv[1] != null && kv[1] !== '' && isFinite(+kv[1])) m[kv[0].trim()] = +kv[1]; });
    return m[id] != null ? m[id] : +S.failBars;
  }
  // a mesma conta da app (computeTf): tendência principal e movimento recente, só com velas fechadas
  // estrutura única: uma só estrutura por timeframe (o zigzag do "movimento recente"), com sensibilidade por grupo de timeframes (1 = mais pontos … 5 = menos pontos)
  const UNI_LV = { 1: { atr: 1.5, leg: 0.4, floor: 1.25 }, 2: { atr: 2, leg: 0.5, floor: 1.5 }, 3: { atr: 2.5, leg: 0.55, floor: 1.75 }, 4: { atr: 3, leg: 0.6, floor: 2 }, 5: { atr: 3.5, leg: 0.7, floor: 2.5 } };
  const UNI_GRP = { '1Y': 'ctx', '6M': 'ctx', '3M': 'ctx', '1M': 'ctx', '1w': 'ctx', '1d': 'mid', '4h': 'mid', '1h': 'trig', '15m': 'trig', '5m': 'trig' };
  const UNI_DEF = { ctx: 4, mid: 3, trig: 2 };
  const uniOn = (S) => S.uniStruct !== false;   // por defeito: UMA estrutura por gráfico — contexto (Anual→Diário, só quebras) e gatilho (4H→5m, todos os topos/fundos)
  // "Pontos" no modo das duas estruturas: sensibilidade da TENDÊNCIA PRINCIPAL (1 = mais pontos … 3 = cálculo clássico … 5 = menos)
  // Pontos da tendência principal: 1 e 2 = todos os topos/fundos de cada perna (motor do movimento recente, com correções mínimas maiores); 3 = só as pernas que quebram estrutura, sensível; 4 = cálculo clássico; 5 = menos pontos
  // 1 e 2: [múltiplo do ATR, proporção da perna, mínimo em ATR] por tipo de timeframe — nos timeframes largos a vela é grande face às correções, por isso o limite em ATR desce
  // (BTC Mensal no 1: 25-01 HH 110k · 25-04 HL 75k · 25-10 HH 126k; Semanais ~8 pontos/ano; Diário ~30/ano)
  const PRI_LV = { 1: { zz: 1, M: [1.5, 0.3, 0.8], W: [2.5, 0.5, 1.5], D: [3, 0.6, 2] }, 2: { zz: 1, M: [2, 0.4, 1.25], W: [3, 0.6, 2], D: [3.5, 0.7, 2.5] }, 3: { m: 0.5, leg: 0.35, floor: 1 }, 5: { m: 1.4, leg: 0.6, floor: 2 } };
  const zzOf = (pl, id) => pl[['1Y', '6M', '3M', '1M'].includes(id) ? 'M' : id === '1w' ? 'W' : 'D'];
  const priLevel = (S, id, sym) => { const g = UNI_GRP[id] || 'mid', per = sym && S.priSensPer && S.priSensPer[sym]; return +((per && per[g]) || (S.priSens && S.priSens[g]) || 1); };   // padrão: 1 (mais pontos) em todos os grupos — Definições
  // estrutura única: 2 grupos — contexto (zona, Fibonacci) e gatilho (sinal); Pontos na mesma escala da tendência principal (1–2 todos os topos/fundos · 3 só quebras · 4 clássico · 5 menos)
  const UNI2_GRP = { '1Y': 'ctx', '6M': 'ctx', '3M': 'ctx', '1M': 'ctx', '1w': 'ctx', '1d': 'ctx', '4hc': 'ctx', '4h': 'trig', '1h': 'trig', '15m': 'trig', '5m': 'trig' };
  const UNI2_DEF = { ctx: 3, trig: 1 };
  const uniG = (id) => UNI2_GRP[id] || 'trig';
  const uniL = (id) => (uniG(id) === 'ctx' ? 'ext' : 'int');   // marcas: contexto guarda-as na camada da antiga principal, gatilho na do antigo recente
  const uniLevel = (S, id, sym) => { const g = uniG(id), per = sym && S.uniSensPer && S.uniSensPer[sym]; return +((per && per[g]) || (S.uniSens && S.uniSens[g]) || UNI2_DEF[g]); };
  // âncora automática (igual à app): Semanal começa no último topo/fundo confirmado do Mensal; Diário no último do Semanal
  const ANCH_MIN = { '1w': 8, '1d': 15, '4hc': 20 };   // mínimo de velas depois da âncora (Semanal ~2 meses, Diário ~3 semanas); com menos, recua para o ponto anterior
  const ANCH = { '1w': '1M', '1d': '1w', '4hc': '1d' };   // '4hc' = 4H de contexto (só quebras), ancorado ao Diário
  function computeTf(cs, id, S, ed, now, sym, par) {
    cs.forEach((c) => (c.tt = Math.floor(c.t / 1000)));
    const closed = cs.filter((c) => c.ct < now);
    const price = cs[cs.length - 1].c;
    const base = { confirm: +S.confirm, lockBars: +S.lockBars, volMult: +S.volMult, dispAtr: +S.dispAtr, contBars: +S.contBars, fvgMinAtr: +S.fvgMinAtr, contAtr: +S.contAtr, closeMarginAtr: +S.closeMarginAtr, acceptBars: +S.acceptBars, failBars: failFor(S, id), legRatio: +S.legRatio, floorAtr: +S.floorAtr };
    // swings mínimos nos timeframes curtos (só o movimento recente): recuo >= swFloor x ATR médio de 100 velas
    const sfl = ['5m', '15m'].includes(id) ? ((S.swFloor == null ? 1 : +S.swFloor) || 0) : 0;
    const layer = (fn, atrMult, reqDisp, ov, xo) => {
      const res = fn(closed, Object.assign({}, base, { minRetraceAtr: +atrMult, requireDisp: !!reqDisp, ov: ov || null, slowFloor: fn === E.analyzeRecent ? sfl : 0 }, xo || {}));
      if (E.fvgLive) E.fvgLive(res, closed);   // FVG: só a parte por preencher; ≥ 75% preenchido sai
      return { res, snap: E.snapshot(res, price, closed.length - 1, closed.length ? closed[closed.length - 1].c : price) };
    };
    if (uniOn(S)) {   // estrutura única (igual à app)
      const lvl = uniLevel(S, id, sym), pu = PRI_LV[lvl], L = uniL(id), eL = ed && ed[L];
      let ov = ed && Object.assign({ ignFvg: ed.fvg }, ed[L]), anc = null;
      if (ANCH[id] && par && S.uniAnchor !== false && !(eL && (eL.start || eL.blank))) {
        try { const pp = par(ANCH[id]); if (pp && (pp.pd || (pp.cs && pp.cs.length > 2))) { const pd = pp.pd || computeTf(pp.cs, ANCH[id], S, pp.ed || null, now, sym, par); anc = E.anchorFrom(pd.ext.res, pd.closed, closed, ANCH_MIN[id]); if (anc) { anc.from = ANCH[id]; ov = Object.assign({}, ov || {}, { start: anc, modes: [] }); } } } catch (e) { anc = null; }
      }
      const one = pu && pu.zz ? layer(E.analyzeRecent, zzOf(pu, id)[0], S.dispInt, ov, { legRatio: zzOf(pu, id)[1], floorAtr: zzOf(pu, id)[2] })
        : layer(E.analyze, +S.extAtr * (pu ? pu.m : 1), S.dispExt, ov, pu ? { legRatio: pu.leg, floorAtr: pu.floor } : null);
      const d1 = { candles: cs, closed, price, ext: one, int: one, uni: true, anchor: anc };
      if (FB) { try { d1.fibs = FB.fibsOf(one.res, closed, price); } catch (e) { d1.fibs = []; } d1.fibsI = d1.fibs; }
      try { d1.obs = FB && FB.orderBlocks ? FB.orderBlocks(one.res, closed, price) : []; } catch (e) { d1.obs = []; }
      d1.fibsX = []; d1.fibConf = []; if (FB && FB.fibsMore && ['1Y', '6M', '3M', '1M', '1w', '1d', '4hc'].includes(id)) try { d1.fibsX = FB.fibsMore(one.res, closed, price); d1.fibConf = FB.confZones(d1.fibs.concat(d1.fibsX), price); } catch (e) {}
      return d1;
    }
    const pl = PRI_LV[priLevel(S, id, sym)];
    const d = { candles: cs, closed, price, ext: pl && pl.zz ? layer(E.analyzeRecent, zzOf(pl, id)[0], S.dispExt, ed && Object.assign({ ignFvg: ed.fvg }, ed.ext), { legRatio: zzOf(pl, id)[1], floorAtr: zzOf(pl, id)[2] }) : layer(E.analyze, +S.extAtr * (pl ? pl.m : 1), S.dispExt, ed && Object.assign({ ignFvg: ed.fvg }, ed.ext), pl ? { legRatio: pl.leg, floorAtr: pl.floor } : null), int: layer(E.analyzeRecent, S.intAtr, S.dispInt, ed && Object.assign({ ignFvg: ed.fvg }, ed.int)) };
    if (FB) { try { d.fibs = FB.fibsOf(d.ext.res, closed, price); d.fibsI = FB.fibsOf(d.int.res, closed, price); } catch (e) { d.fibs = []; d.fibsI = []; } }
    try { d.obs = FB && FB.orderBlocks ? FB.orderBlocks(d.ext.res, closed, price) : []; } catch (e) { d.obs = []; }
    d.fibsX = []; d.fibConf = []; if (FB && FB.fibsMore && ['1Y', '6M', '3M', '1M', '1w', '1d'].includes(id)) try { d.fibsX = FB.fibsMore(d.ext.res, closed, price); d.fibConf = FB.confZones(d.fibs.concat(d.fibsX), price); } catch (e) {}
    return d;
  }
  // a Yahoo às vezes devolve velas semanais quando se pedem mensais (ex.: COIN): nesse caso refaz o mensal a partir do diário (ou das semanais)
  function monthlyFix(got) {
    const m = got && got['1mo']; if (!m || !m.rows || m.rows.length < 3) return;
    const r = m.rows, sp = []; for (let i = 1; i < r.length; i++) sp.push(r[i][0] - r[i - 1][0]); sp.sort((a, b) => a - b);
    if (sp[sp.length >> 1] >= 20 * 864e5) return;
    const d = got['1d'] && got['1d'].rows, src = d && d.length && d[0][0] <= r[0][0] + 31 * 864e5 ? d : r, out = []; let key = null, cur = null;
    for (const q of src) { if (!(q[2] > 0)) continue; const dt = new Date(q[0]), k = dt.getUTCFullYear() * 12 + dt.getUTCMonth();
      if (k !== key) { key = k; cur = [q[0], q[1], q[2], q[3], q[4], q[5] || 0]; out.push(cur); } else { cur[2] = Math.max(cur[2], q[2]); cur[3] = Math.min(cur[3], q[3]); cur[4] = q[4]; cur[5] += q[5] || 0; } }
    if (out.length > 2) m.rows = out;
  }
  // ---------- Opção A: Semanal e Mensal das ações/futuros construídos a partir do Diário (+ verificação das velas) ----------
  // dia local da bolsa: com o fuso que a Yahoo dá (off, em segundos) ou, sem ele, uma aproximação que serve às velas diárias (hora de abertura) e às semanais/mensais (meia-noite local)
  const dqDay = (t, off, mid) => Math.floor((t + (off != null ? off * 1000 : (mid ? 12 : 6) * 36e5)) / 864e5);
  const dqMonth = (day) => { const d = new Date(day * 864e5); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const dqSpacingOk = (rows, minDays) => { if (!rows || rows.length < 3) return false; const sp = []; for (let i = 1; i < rows.length; i++) sp.push(rows[i][0] - rows[i - 1][0]); sp.sort((a, b) => a - b); return sp[sp.length >> 1] >= minDays * 864e5; };
  // a Yahoo, com range=max, troca o timeframe pedido por um mais largo (diário → semanal/mensal): velas com o espaçamento errado são recusadas
  function validateIv(got) {
    const EXP = { '1d': 3, '1wk': 10, '1mo': 40, '1h': 1 / 12, '15m': 1 / 48, '5m': 1 / 144 };   // espaço mediano máximo aceitável, em dias
    for (const iv of Object.keys(EXP)) { const g = got && got[iv]; if (!g || !g.rows || g.rows.length < 5) continue;
      const r = g.rows, sp = []; for (let i = 1; i < r.length; i++) sp.push(r[i][0] - r[i - 1][0]); sp.sort((a, b) => a - b);
      const med = sp[sp.length >> 1] / 864e5; if (med > EXP[iv]) got[iv] = { error: `a Yahoo devolveu velas de ~${med >= 1 ? Math.round(med) + ' dias' : Math.round(med * 24) + ' h'} em vez de ${iv}`, bad: true }; }
  }
  // velas diárias "lisas" (abertura = máximo = mínimo = fecho) que a Yahoo às vezes dá em ações pouco negociadas, quando nas velas de 1H desse dia há movimento:
  // refaz abertura/máximo/mínimo a partir do 1H (fica o fecho oficial do dia). Devolve quantas corrigiu.
  // + picos falsos (ex.: WREE.L a 24/12, meia sessão em Londres): um máximo/mínimo (ou abertura) muito fora do que as velas de 1H desse dia mostram passa a ser o do 1H;
  //   sem 1H nesse dia, um pavio isolado com mais de 5× a amplitude normal e > 6% para lá do corpo e das velas vizinhas é cortado ao corpo. dd.spk = dias corrigidos.
  // ---------- futuros ajustados (ex.: NG1! = NG=F sem os saltos das mudanças de contrato) ----------
  // A Yahoo junta os contratos sem ajuste: no dia em que passa ao contrato seguinte o preço salta (no gás 5–10%).
  // Deteta cada mudança (o maior gap de abertura perto do vencimento, bem acima dos gaps normais) e multiplica tudo o que veio antes
  // por novo ÷ velho, como o "back-adjust" do TradingView: o preço de hoje fica o verdadeiro, os antigos ficam deslocados.
  const ADJF = { 'NG1!': 'NG=F' };
  function futAdjust(got) {
    const dd = got && got['1d'], D = dd && dd.rows; if (!D || D.length < 40) return [];
    const bd = (x) => { const w = x.getUTCDay(); return w !== 0 && w !== 6; };
    const expOf = (y, m) => { const x = new Date(Date.UTC(y, m + 1, 1)); let n = 0; while (n < 3) { x.setUTCDate(x.getUTCDate() - 1); if (bd(x)) n++; } return x.getTime(); };   // gás: vence 3 dias úteis antes do dia 1 do mês de entrega
    const g = D.map((r, i) => (i && r[1] > 0 && D[i - 1][4] > 0 ? Math.log(r[1] / D[i - 1][4]) : 0)), best = {};
    for (let i = 6; i < D.length; i++) {
      const a = Math.abs(g[i]); if (a < 0.01) continue;
      const dt = new Date(D[i][0] + 12 * 36e5), y = dt.getUTCFullYear(), m = dt.getUTCMonth(), day = Date.UTC(y, m, dt.getUTCDate());
      const E = expOf(y, m); if (day < E - 6 * 864e5 || day > E + 4 * 864e5) continue;
      const w = g.slice(Math.max(1, i - 20), i).map(Math.abs).sort((p, q) => p - q), med = w[w.length >> 1] || 0; if (a < Math.max(0.01, 2.5 * med)) continue;
      const k = y * 12 + m; if (!best[k] || a > best[k].a) best[k] = { i, a };
    }
    const rolls = Object.values(best).map((b) => ({ t: D[b.i][0], f: D[b.i][1] / D[b.i - 1][4] })).filter((r) => r.f > 0.5 && r.f < 2).sort((p, q) => p.t - q.t);
    if (!rolls.length) return rolls;
    for (const iv of Object.keys(got)) {
      const R = got[iv] && got[iv].rows; if (!R || !R.length) continue;
      const intra = iv !== '1d' && iv !== '1wk' && iv !== '1mo';
      const cuts = rolls.map((r) => { if (!intra) return { t: r.t, f: r.f };
        let bi = -1, bg = 0; for (let j = 1; j < R.length; j++) { const t = R[j][0]; if (t < r.t - 12 * 36e5 || t > r.t + 30 * 36e5) continue; const q = R[j - 1][4] > 0 && R[j][1] > 0 ? Math.abs(Math.log(R[j][1] / R[j - 1][4])) : 0; if (q > bg) { bg = q; bi = j; } }
        return { t: bi > 0 ? R[bi][0] : r.t - 6 * 36e5, f: r.f }; });
      let F = 1, c = cuts.length - 1;
      for (let j = R.length - 1; j >= 0; j--) { while (c >= 0 && R[j][0] < cuts[c].t) { F *= cuts[c].f; c--; } if (F !== 1) for (let x = 1; x <= 4; x++) if (R[j][x] > 0) R[j][x] *= F; }
    }
    dd.adj = rolls.length; return rolls;
  }
  function dailyFix(got) {
    const dd = got && got['1d'], d = dd && dd.rows; if (!d || !d.length) return 0;
    const hr = (got && got['1h'] && got['1h'].rows) || [], off = dd.off, by = new Map();
    for (const q of hr) { if (!(q[2] > 0)) continue; const k = dqDay(q[0], off, false); const a = by.get(k); if (!a) by.set(k, [q[1], q[2], q[3], q[4], 1]); else { a[1] = Math.max(a[1], q[2]); a[2] = Math.min(a[2], q[3]); a[3] = q[4]; a[4]++; } }
    let n = 0; const spk = [];
    for (const r of d) { if (!(r[2] > 0) || r[2] - r[3] > Math.abs(r[2]) * 1e-6) continue; const a = by.get(dqDay(r[0], off, false)); if (!a || !(a[1] > a[2])) continue;
      r[1] = a[0]; r[2] = Math.max(a[1], r[4]); r[3] = Math.min(a[2], r[4]); n++; }
    const fmtD = (t) => new Date(dqDay(t, off, false) * 864e5).toISOString().slice(0, 10).split('-').reverse().join('/');
    for (let i = 0; i < d.length; i++) { const r = d[i]; if (!(r[2] > 0 && r[3] > 0 && r[4] > 0)) continue;
      const a = by.get(dqDay(r[0], off, false)), was = [r[1], r[2], r[3]];
      if (a && a[4] >= 3 && a[1] > a[2]) {
        // com 1H suficiente: o que passar mais de 1,5% para lá do 1H é pico falso
        if (r[1] > a[1] * 1.015 || r[1] < a[2] / 1.015) r[1] = a[0];
        if (r[2] > Math.max(a[1], r[1], r[4]) * 1.015) r[2] = Math.max(a[1], r[1], r[4]);
        if (r[3] < Math.min(a[2], r[1], r[4]) / 1.015) r[3] = Math.min(a[2], r[1], r[4]);
      } else if (i >= 20 && r[0] > Date.now() - 400 * 864e5) {   // só no último ano: o histórico antigo fica como a Yahoo o dá
        // sem 1H: pavio isolado muito maior do que o normal, longe do corpo e das velas vizinhas
        const rg = []; for (let j = i - 20; j < i; j++) if (d[j][2] > 0) rg.push(d[j][2] - d[j][3]); rg.sort((x, y) => x - y); const med = rg[rg.length >> 1]; if (!(med > 0)) continue;
        const top = Math.max(r[1], r[4]), bot = Math.min(r[1], r[4]), p = d[i - 1], nx = d[i + 1];
        const nbH = Math.max(p[2], nx ? nx[2] : 0), nbL = Math.min(p[3], nx ? nx[3] : Infinity);
        if (r[2] - top > 5 * med && r[2] > top * 1.06 && r[2] > nbH * 1.06) r[2] = Math.max(top, nbH > top && nbH < r[2] ? Math.min(nbH, top * 1.02) : top);
        if (bot - r[3] > 5 * med && r[3] < bot / 1.06 && r[3] < nbL / 1.06) r[3] = Math.min(bot, nbL < bot && nbL > r[3] ? Math.max(nbL, bot / 1.02) : bot);
      }
      if (r[1] !== was[0] || r[2] !== was[1] || r[3] !== was[2]) spk.push(`${fmtD(r[0])} (máx. ${+was[1].toPrecision(6)} → ${+r[2].toPrecision(6)}${r[3] !== was[2] ? `, mín. ${+was[2].toPrecision(6)} → ${+r[3].toPrecision(6)}` : ''}${r[1] !== was[0] ? `, abertura ${+was[0].toPrecision(6)} → ${+r[1].toPrecision(6)}` : ''})`);
    }
    // vela inteira fora do sítio (ex.: WREE.L, vela "lisa" a 4017 entre velas a ~3100): as vizinhas concordam entre si e a vela fica toda > 6% longe delas → é tirada (só no último ano)
    for (let i = d.length - 2; i >= 1; i--) { const r = d[i], p = d[i - 1], nx = d[i + 1]; if (!(r[2] > 0) || !(p[4] > 0) || !(nx[1] > 0) || r[0] < Date.now() - 400 * 864e5) continue;
      const a1 = p[4], a2 = nx[1], lo = Math.min(a1, a2), hi = Math.max(a1, a2); if ((hi - lo) / lo > 0.03) continue;
      const flat = r[2] - r[3] <= Math.abs(r[2]) * 1e-6, far = flat ? 0.03 : 0.06;
      if (r[3] > hi * (1 + far) || r[2] < lo / (1 + far)) { spk.push(`${fmtD(r[0])} (vela${flat ? ' lisa' : ''} a ${+r[4].toPrecision(6)} entre velas a ~${+a1.toPrecision(6)} — tirada)`); d.splice(i, 1); } }
    // fecho fora do máximo/mínimo (futuros: a Yahoo dá o preço de liquidação como fecho, sem acertar o máximo/mínimo) → o máximo/mínimo é esticado até à abertura/fecho; velas a zero ficam como estão (são erro a sério)
    let ohf = 0; for (const r of d) { const o = r[1], h = r[2], l = r[3], c = r[4]; if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue; const H2 = Math.max(o, h, l, c), L2 = Math.min(o, h, l, c); if (H2 !== h || L2 !== l) { r[2] = H2; r[3] = L2; ohf++; } }
    dd.ohf = ohf;
    dd.fixed = n; dd.spk = spk; return n + spk.length + ohf;
  }
  // velas curtas (1H, 15m, 5m) da Yahoo com picos falsos (ex.: Platina/Ouro a 24/12, alerta de toque no teto do canal sem o preço lá ter ido):
  // vela inteira fora do sítio com as vizinhas de acordo entre si → tirada; pavio isolado muito maior do que o normal, longe do corpo e das vizinhas → cortado ao corpo.
  // got[iv].spk = quantas corrigiu (e os exemplos). O 4H é feito a partir do 1H, por isso fica corrigido também.
  function intraFix(got) {
    let tot = 0;
    for (const iv of ['1h', '15m', '5m']) {
      const g = got && got[iv], d = g && g.rows; if (!d || d.length < 40) continue;
      const P = iv === '1h' ? { far: 0.04, farF: 0.02, wk: 0.03 } : { far: 0.03, farF: 0.015, wk: 0.02 }, ex = []; let n = 0;
      for (let i = d.length - 2; i >= 1; i--) { const r = d[i], p = d[i - 1], nx = d[i + 1]; if (!(r[2] > 0) || !(p[4] > 0) || !(nx[1] > 0)) continue;
        const a1 = p[4], a2 = nx[1], lo = Math.min(a1, a2), hi = Math.max(a1, a2); if ((hi - lo) / lo > P.far / 2) continue;
        const flat = r[2] - r[3] <= Math.abs(r[2]) * 1e-6, far = flat ? P.farF : P.far;
        if (r[3] > hi * (1 + far) || r[2] < lo / (1 + far)) { d.splice(i, 1); n++; if (ex.length < 3) ex.push(r[0]); } }
      for (let i = 30; i < d.length; i++) { const r = d[i]; if (!(r[2] > 0 && r[3] > 0)) continue;
        const rg = []; for (let j = i - 30; j < i; j++) if (d[j][2] > 0) rg.push(d[j][2] - d[j][3]); rg.sort((x, y) => x - y); const med = rg[rg.length >> 1]; if (!(med > 0)) continue;
        const top = Math.max(r[1], r[4]), bot = Math.min(r[1], r[4]), p = d[i - 1], nx = d[i + 1], nbH = Math.max(p[2], nx ? nx[2] : 0), nbL = Math.min(p[3], nx ? nx[3] : Infinity); let ch = false;
        if (r[2] - top > 6 * med && r[2] > top * (1 + P.wk) && r[2] > nbH * (1 + P.wk)) { r[2] = Math.max(top, Math.min(nbH, top * (1 + P.wk / 2))); ch = true; }
        if (bot - r[3] > 6 * med && r[3] < bot / (1 + P.wk) && r[3] < nbL / (1 + P.wk)) { r[3] = Math.min(bot, Math.max(nbL, bot / (1 + P.wk / 2))); ch = true; }
        if (ch) { n++; if (ex.length < 3) ex.push(r[0]); } }
      g.spk = n; g.spkEx = ex; tot += n;
    }
    return tot;
  }
  function deriveWM(got) {
    const dd = got && got['1d'], d = dd && dd.rows; if (!d || d.length < 30) { if (typeof monthlyFix === 'function') monthlyFix(got); return; }
    const off = dd.off;
    for (const kind of ['1wk', '1mo']) {
      const wk = kind === '1wk', keyD = (t) => { const day = dqDay(t, off, false); return wk ? Math.floor((day + 3) / 7) : dqMonth(day); };
      // velas da Yahoo à meia-noite local; com a hora de verão ficam às 23:00 do dia anterior no fuso de inverno: +6 h põe-nas sempre no dia certo
      const keyN = (t) => { const day = dqDay(t + 6 * 36e5, off, true); return wk ? Math.floor((day + 3) / 7) : dqMonth(day); };
      const nat = (got[kind] && got[kind].rows) || [], natOk = dqSpacingOk(nat, wk ? 5 : 20), natBy = new Map();
      if (natOk) for (const q of nat) natBy.set(keyN(q[0]), q);
      const built = []; let key = null, cur = null;
      for (const q of d) { if (!(q[2] > 0)) continue; const k = keyD(q[0]);
        if (k !== key) { key = k; cur = [q[0], q[1], q[2], q[3], q[4], q[5] || 0, k]; built.push(cur); }
        else { cur[2] = Math.max(cur[2], q[2]); cur[3] = Math.min(cur[3], q[3]); cur[4] = q[4]; cur[5] += q[5] || 0; } }
      if (!built.length) continue;
      // a 1.ª vela construída pode estar incompleta (o Diário começa a meio da semana/mês): aí vale a da Yahoo, se for boa
      const k0 = built[0][6]; if (natBy.has(k0)) built.shift();
      const older = natOk ? nat.filter((q) => keyN(q[0]) < (built.length ? built[0][6] : Infinity)) : [];
      const rows = older.map((q) => q.slice(0, 6)).concat(built.map((b) => {
        const n = natBy.get(b[6]);
        let t = n ? n[0] : b[0];   // mesma hora da vela da Yahoo: as marcas que já fizeste continuam no sítio
        if (!n && off != null) { const day0 = wk ? b[6] * 7 - 3 : Math.floor(Date.UTC(Math.floor(b[6] / 12), b[6] % 12, 1) / 864e5); t = day0 * 864e5 - off * 1000; }
        return [t, b[1], b[2], b[3], b[4], b[5]];
      }));
      got[kind] = Object.assign({}, got[kind] || {}, { rows, built: true });
    }
  }
  // verificação das velas diárias: { lvl: 'ok'|'warn'|'bad', msgs: [{ lvl, txt }] }
  function dataCheck(dd, now) {
    const out = { lvl: 'ok', msgs: [] }, rows = dd && dd.rows; if (!rows || rows.length < 10) return out;
    const off = dd.off, n = rows.length, day = rows.map((q) => dqDay(q[0], off, false)), fmtD = (dy) => new Date(dy * 864e5).toISOString().slice(0, 10).split('-').reverse().join('/');
    const add = (lvl, txt) => { out.msgs.push({ lvl, txt }); if (lvl === 'bad' || (lvl === 'warn' && out.lvl === 'ok')) out.lvl = lvl === 'bad' ? 'bad' : (out.lvl === 'bad' ? 'bad' : 'warn'); };
    const today = dqDay(now, off, false), recentFrom = n - 60;
    // 1) dias em falta (últimos 3 anos): mais de 4 dias seguidos sem vela
    const gaps = []; for (let i = 1; i < n; i++) if (rows[i][0] > now - 3 * 365 * 864e5 && day[i] - day[i - 1] > 4) gaps.push([day[i - 1], day[i], i]);
    if (gaps.length) add(gaps.some((g) => g[2] >= recentFrom) ? 'warn' : 'warn', `Diário: ${gaps.length} buraco${gaps.length > 1 ? 's' : ''} sem velas — ${gaps.slice(-3).map((g) => `${fmtD(g[0] + 1)} a ${fmtD(g[1] - 1)}`).join('; ')}`);
    // 2) dados parados
    if (today - day[n - 1] > 4) add('bad', `Diário parado: última vela de ${fmtD(day[n - 1])}`);
    let same = 1; for (let i = n - 1; i > 0 && rows[i][1] === rows[i - 1][1] && rows[i][2] === rows[i - 1][2] && rows[i][3] === rows[i - 1][3] && rows[i][4] === rows[i - 1][4]; i--) same++;
    if (same >= 5) add('bad', `Diário encravado: ${same} velas seguidas exatamente iguais`);
    if (dd.ohf) add('ok', `Diário: ${dd.ohf} vela${dd.ohf > 1 ? 's' : ''} com o fecho fora do máximo/mínimo acertada${dd.ohf > 1 ? 's' : ''} (normal nos futuros: o fecho é o preço de liquidação)`);
    // 3) velas impossíveis
    const imp = []; for (let i = 0; i < n; i++) { const [, o, h, l, c] = rows[i]; if (!(o > 0 && h > 0 && l > 0 && c > 0) || h < l || h < Math.max(o, c) * 0.9999 || l > Math.min(o, c) * 1.0001) imp.push(i); }
    if (imp.length) add(imp.some((i) => i >= recentFrom) ? 'bad' : 'warn', `Diário: ${imp.length} vela${imp.length > 1 ? 's' : ''} impossíve${imp.length > 1 ? 'is' : 'l'} (máximo/mínimo/fecho incoerentes ou a zero) — ${imp.slice(-3).map((i) => fmtD(day[i])).join(', ')}`);
    // 4) picos falsos: a vela salta para longe das vizinhas e volta logo
    const spk = []; for (let i = 1; i < n - 1; i++) { const [, o, h, l, c] = rows[i], pc = rows[i - 1][4], no = rows[i + 1][1], nc = rows[i + 1][4];
      const ref = Math.max(pc, no), refL = Math.min(pc, no), lo = Math.min(o, c, l), hi = Math.max(o, c, h);
      let k = 0; if (lo > 1.4 * ref || hi < refL / 1.4) k = (lo > 2.5 * ref || hi < refL / 2.5) ? 2 : 1;
      else { const body = [o, c, pc, nc]; if (h > 2 * Math.max(...body) || l < 0.5 * Math.min(...body)) k = (h > 4 * Math.max(...body) || l < 0.25 * Math.min(...body)) ? 2 : 1; }
      if (k) spk.push([i, k]); }
    if (spk.length) add(spk.some(([i, k]) => k === 2 && i >= recentFrom) ? 'bad' : 'warn', `Diário: ${spk.length} pico${spk.length > 1 ? 's' : ''} suspeito${spk.length > 1 ? 's' : ''} (vela que salta e volta no dia seguinte) — ${spk.slice(-3).map(([i]) => fmtD(day[i])).join(', ')}`);
    // 5) histórico cortado
    if (dd.first && rows[0][0] > dd.first * 1000 + 40 * 864e5) add('warn', `Diário começa em ${fmtD(day[0])}, mas o ativo negoceia desde ${fmtD(dqDay(dd.first * 1000, off, false))}${dd.first ? '' : ''}`);
    else if (!dd.first && rows[0][0] > now - 5.2 * 365 * 864e5 && rows[0][0] < now - 4.8 * 365 * 864e5) add('warn', 'Diário com só 5 anos de histórico — atualiza o servidor de dados (worker da Cloudflare) para ter tudo');
    // 6) preço atual
    if (dd.px > 0 && Math.abs(rows[n - 1][4] - dd.px) / dd.px > 0.03) add('warn', `Último fecho do Diário (${rows[n - 1][4]}) longe da cotação atual (${dd.px})`);
    return out;
  }
  function aggregateMonths(cs, k) {
    const out = []; let key = null, cur = null;
    for (const c of cs) {
      const d = new Date(c.t), kk = d.getUTCFullYear() * 12 + Math.floor(d.getUTCMonth() / k) * k;
      if (kk !== key) { key = kk; cur = { t: c.t, ct: c.ct, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }; out.push(cur); }
      else { cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; cur.v += c.v; cur.ct = c.ct; }
    }
    if (out.length) { const last = out[out.length - 1], d = new Date(last.t), end = Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / k) * k + k, 1) - 1; last.ct = Math.max(last.ct, end); }
    return out;
  }
  function aggregateSession(cs, k) {   // 1H → 4H nas ações, a contar da abertura de cada sessão
    const out = []; let day = null, n = 0, cur = null;
    for (const c of cs) {
      const d = new Date(c.t).toISOString().slice(0, 10);
      if (d !== day) { day = d; n = 0; }
      if (n % k === 0) { cur = { t: c.t, ct: c.ct, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }; out.push(cur); }
      else { cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; cur.v += c.v; cur.ct = c.ct; }
      n++;
    }
    return out;
  }
  // ---------- rácios (A/B) ----------
  const isRatio = (s) => /^[^/\s]+\/[^/\s]+$/.test(String(s || ''));
  const R_BASE = { '1Y': '1M', '6M': '1M', '3M': '1M', '1M': '1M', '1w': '1w', '1d': '1d', '4h': '1h', '1h': '1h', '15m': '15m', '5m': '5m' };
  const R_KEY = {
    '1M': (t) => { const d = new Date(t + 6 * 36e5); return d.getUTCFullYear() * 12 + d.getUTCMonth(); },
    '1w': (t) => Math.floor((t - 2.5 * 864e5) / (7 * 864e5)),
    '1d': (t) => Math.floor((t + 6 * 36e5) / 864e5),
    '1h': (t) => Math.floor(t / 36e5), '15m': (t) => Math.floor(t / 9e5), '5m': (t) => Math.floor(t / 3e5),
  };
  function ratioJoin(a, b, key, timeFromA) {
    const m = new Map(); for (const y of b) m.set(key(y.t), y);
    const out = []; let lastK = null;
    for (const x of a) {
      const k = key(x.t), y = m.get(k);
      if (!y || !(y.o > 0 && y.h > 0 && y.l > 0 && y.c > 0) || !(x.o > 0 && x.c > 0)) continue;
      const o = x.o / y.o, c = x.c / y.c;
      const r = { t: timeFromA ? x.t : y.t, ct: Math.max(x.ct, y.ct), o, c, h: Math.max(o, c, x.h / y.h), l: Math.min(o, c, x.l / y.l), v: 0 };
      if (k === lastK) out[out.length - 1] = r; else out.push(r);
      lastK = k;
    }
    return out.sort((p, q) => p.t - q.t);
  }
  function agg4h(cs) {
    const g = new Map(), k = 4 * 36e5;
    for (const c of cs) { const key = Math.floor(c.t / k) * k, x = g.get(key); if (!x) g.set(key, { t: key, ct: key + k - 1, o: c.o, h: c.h, l: c.l, c: c.c, v: 0 }); else { x.h = Math.max(x.h, c.h); x.l = Math.min(x.l, c.l); x.c = c.c; } }
    return [...g.values()];
  }
  // velas do rácio por timeframe, a partir das velas base (1M, 1w, 1d, 1h, 15m, 5m) de cada perna
  function ratioRaw(ga, gb, tfs, timeFromA) {
    if (ga._err || gb._err) return { _err: ga._err || gb._err };
    const r = {}, out = {};
    for (const id of tfs) { const b = R_BASE[id]; if (!b || r[b] || !ga[b] || !gb[b]) continue; r[b] = ratioJoin(ga[b], gb[b], R_KEY[b], timeFromA); }
    for (const b in r) out[b] = r[b];
    for (const id of tfs) { const cs = r[R_BASE[id]]; if (!cs) continue; out[id] = id === '4h' ? agg4h(cs) : MAGG[id] ? aggregateMonths(cs, MAGG[id]) : cs; }
    return out;
  }
  const baseTfs = (tfs) => [...new Set(tfs.map((id) => R_BASE[id]).filter(Boolean))];
  const ctxOf = (su) => su.ctx || CTX_DEFAULT[su.zone] || null;
  // timeframes de que os alertas precisam
  // 🧪 setups "só para testes": analisados para a aba Testes, sem alertas, sem aparecer nos Sinais (só no servidor — no Google de reserva ficam de fora, para não pesar)
  let TONLY = [];
  const suList = (S, A) => { const on = (S.setups || []).filter((x) => x.on && A.setups[x.name] !== false); if (!TONLY.length) return on;
    return on.concat((S.setups || []).filter((x) => x && !on.includes(x) && TONLY.includes(x.name)).map((x) => Object.assign({}, x, { _t: 1 }))); };
  function neededTfs(S, A) {
    const s = new Set();
    if ((S.pos || []).length) ['1M', '1w', '1d'].concat((S.pos || []).map((p) => p.zone), (S.pos || []).map((p) => p.trig)).filter(Boolean).forEach((id) => s.add(id === '4hc' ? '4h' : id));
    if (A.setupOn || A.fvgOn) suList(S, A).forEach((x) => { s.add(x.zone); s.add(x.trig); if (ctxOf(x)) s.add(ctxOf(x)); if (FB && FB.NEXT[x.zone]) { s.add(FB.NEXT[x.zone]); if (FB.NEXT[FB.NEXT[x.zone]]) s.add(FB.NEXT[FB.NEXT[x.zone]]); } });
    if (A.lineOn) Object.values(S.lines || {}).forEach((ls) => (ls || []).forEach((l) => { if (l.alert || A.lineAll) lnTfs(l).forEach((id) => s.add(id)); }));
    if (A.fvglOn) (A.fvglTfs || A_DEF.fvglTfs).forEach((id) => s.add(id === '4hc' ? '4h' : id));
    if (A.kzOn) { s.add('5m'); s.add('1h'); }
    if (A.weekOn || A.dayOn || A.monthOn) s.add('1h');
    if (A.monthOn) s.add('1d');
    if (A.nearOn) (A.nearTfs || []).concat(A.nearTfsR || A_DEF.nearTfsR).forEach((id) => s.add(id));
    if (A.brkOn !== false) (A.brkTfs || A_DEF.brkTfs).forEach((id) => s.add(id));
    if (A.emaOn !== false) s.add('1d');
    if (A.smaOn) (A.smaTfs || []).forEach((id) => s.add(id));
    const anyP = (k) => Object.values(A.per || {}).some((p) => p && p[k] === true);
    if (A.revOn || anyP('rev')) (A.revTfs || A_DEF.revTfs).forEach((id) => { s.add(id); if (REV_UP[id] && REV_UP[id] !== '3M') s.add(REV_UP[id]); if (FB && FB.NEXT[id]) s.add(FB.NEXT[id]); });
    Object.keys(S.lines || {}).forEach((sy) => ictLineTfs(S, sy).forEach((id) => s.add(id)));
    (S.favs || []).forEach((sy) => { const p = ictPOf(S, sy); if (p && p.st.length) p.tfs.concat(p.st).forEach((id) => s.add(id)); });
    Object.entries(S.ictA || {}).forEach(([sy, t]) => (t || []).forEach((id) => { s.add(id); { const O5 = ['5m', '15m', '1h', '4h', '1d', '1w', '1M', '3M', '6M', '1Y'], mn = ((S.ictMin || {})[sy]) || 'own'; if (mn !== 'own') O5.slice(Math.max(O5.indexOf(id), O5.indexOf(mn))).forEach((x) => s.add(x)); } if (S.ictAuto && S.ictAuto.htf && root.MSS_AMD && root.MSS_AMD.UP[id]) s.add(root.MSS_AMD.UP[id]); }));
    if (uniOn(S) && S.uniAnchor !== false) { if (s.has('1d')) s.add('1w'); if (s.has('1w')) s.add('1M'); }   // a âncora do Diário/Semanal precisa do Semanal/Mensal
    return [...s];
  }

  // ---------- indicadores para a linha de confluência ----------
  function smaLast(v, n) { if (v.length < n) return null; let s = 0; for (let i = v.length - n; i < v.length; i++) s += v[i]; return s / n; }
  function emaLast(v, n) { if (v.length < n) return null; let e = 0; for (let i = 0; i < n; i++) e += v[i]; e /= n; const k = 2 / (n + 1); for (let i = n; i < v.length; i++) e = v[i] * k + e * (1 - k); return e; }
  function atrLast(cs, n) { if (cs.length <= n) return null; let a = 0; for (let i = 0; i < cs.length; i++) { const c = cs[i], tr = i ? Math.max(c.h - c.l, Math.abs(c.h - cs[i - 1].c), Math.abs(c.l - cs[i - 1].c)) : c.h - c.l; if (i < n) { a += tr; if (i === n - 1) a /= n; } else a = (a * (n - 1) + tr) / n; } return a; }
  function confluence(dm, ids, price) {
    const out = [];
    for (const id of ids) {
      const d = dm[id]; if (!d || d.candles.length < 30) continue;
      const cl = d.candles.map((c) => c.c), atr = atrLast(d.candles, 14);
      if (atr) for (const n of [200, 100, 50]) { const m = smaLast(cl, n); if (m != null && Math.abs(price - m) <= 0.5 * atr) { out.push(`SMA ${n} (${LBL[id]}) a ${pct(Math.abs(price - m) / price * 100)}`); break; } }
      const mid = emaLast(cl, 20), a10 = atrLast(d.candles, 10);
      if (mid != null && a10) { if (price > mid + 3 * a10) out.push(`acima do Keltner +3ATR (${LBL[id]})`); else if (price < mid - 3 * a10) out.push(`abaixo do Keltner −3ATR (${LBL[id]})`); }
    }
    return out;
  }

  // ---------- liquidez: dia e semana anteriores, sessões Ásia e Londres (velas de 1H) ----------
  function levels(cs, S, now) {
    const out = {};
    const group = (keyFn, id, label) => {
      const cur = keyFn(now); let k = null; const g = [];
      for (let i = cs.length - 1; i >= 0; i--) { const kk = keyFn(cs[i].t); if (kk >= cur) continue; if (k == null) k = kk; if (kk !== k) break; g.push(cs[i]); }
      if (g.length) out[id] = { id, label, top: Math.max(...g.map((c) => c.h)), bot: Math.min(...g.map((c) => c.l)), t1: g[0].ct + 1 };
    };
    group((ms) => dayKey(S, ms), 'day', 'dia anterior');
    group((ms) => weekKey(S, ms), 'week', 'semana anterior');
    const sessRange = (id, label, s) => {
      let g = [], kk = null;
      for (let i = cs.length - 1; i >= 0; i--) {
        const c = cs[i], inS = inSess(nyParts(c.t).h, s);
        if (!g.length) { if (inS && c.ct < now) { g.push(c); kk = c.t; } else continue; }
        else if (inS && kk - c.t <= 36e5 * 12) { g.push(c); kk = c.t; } else break;
      }
      if (g.length && cs.some((c) => c.t > g[0].t && !inSess(nyParts(c.t).h, s))) out[id] = { id, label, top: Math.max(...g.map((c) => c.h)), bot: Math.min(...g.map((c) => c.l)), t1: g[0].ct + 1 };
    };
    const sc = sessionsCfg(S);
    sessRange('asia', 'Ásia', sc.asia);
    sessRange('london', 'Londres', sc.londres);
    return out;
  }

  // ---------- 1) setups: zona com correção ≥ X% e quebra no timeframe de gatilho, no fecho da vela ----------
  function setupAlerts(sym, dm, S, A, st, now, out) {
    const same = new Set();   // dois setups que dão o mesmo trade (mesma zona, gatilho e lado) só avisam uma vez — o maior
    for (const su0 of suList(S, A)) {
      // regra dos setups (alerts/fib.js): só há trade com um timeframe em zona; reversão do contexto quando é ele que está em zona
      const rsv = dm[su0.zone] && dm[su0.trig] && FB && FB.resolveSetup ? FB.resolveSetup(su0, dm, ctxOf(su0)) : null;
      if (!rsv || !['rev', 'with', 'counter'].includes(rsv.mode)) continue;
      const su = Object.assign({}, su0, { zone: rsv.zone, trig: rsv.trig, ctx: rsv.ctx || undefined });
      const dz = dm[su.zone], dt = dm[su.trig]; if (!dz || !dt) continue;
      const z = dz.ext.snap; if (!z.trend) continue;
      const dir = rsv.dir, t = dt.int.snap;
      { const k = su.zone + '|' + su.trig + '|' + dir; if (same.has(k)) continue; same.add(k); }
      let lb = t.lastBreak;
      // lateralização no gatilho (5m/15m/1H): as viragens dentro da caixa não contam; o gatilho é o fecho fora dela, no sentido do setup
      const bx = ['5m', '15m', '1h'].includes(su.trig) && E.rangeBox ? E.rangeBox(dt.closed) : null;
      if (bx) {
        if (!((bx.state === 'up' && dir === 1) || (bx.state === 'down' && dir === -1))) continue;
        const k = dt.closed.length - 1, c = dt.closed[k];
        let tr = 0; for (let i = Math.max(1, k - 14); i < k; i++) { const x = dt.closed[i], p = dt.closed[i - 1]; tr += Math.max(x.h - x.l, Math.abs(x.h - p.c), Math.abs(x.l - p.c)); }
        const atr = tr / 14 || 1, lvl = dir === 1 ? bx.hi : bx.lo, fv = (dt.int.res.fvgs || []).some((f) => f.dir === dir && f.mid >= k - 2);
        const bk = `bx|${sym}|${su.name}|${dir}`, last = st.seen[bk + '|t'] || 0;   // uma saída de caixa avisa uma vez (as velas seguintes também ficam fora da caixa nova)
        if (c.t - last < bx.bars * TF_MS[su.trig]) continue;
        if (!st.silent) st.seen[bk + '|t'] = c.t;
        if (t.lastBreak && t.lastBreak.dir === dir && dt.closed[t.lastBreak.i]) st.seen[`s|${sym}|${su.name}|${dt.closed[t.lastBreak.i].t}|${dir}`] = now;   // a quebra interna da mesma vela não repete
        lb = { box: bx, type: 'fecho fora da lateralização', dir, level: lvl, i: k, conf: k, fvg: fv ? 'sim' : 'não', candle: Math.abs(c.c - c.o) >= (+S.dispAtr || 1) * atr ? 'forte' : 'normal', closeAtr: dir * (c.c - lvl) / atr, closeTight: dir * (c.c - lvl) / atr < 0.3 };
      } else if (!lb || lb.dir !== dir || t.trend !== dir) continue;
      const cl = dt.closed, bc = cl[lb.i], cc = cl[Math.min(cl.length - 1, lb.conf != null ? lb.conf : lb.i)];
      if (!bc || !cc) continue;
      const key = `s|${sym}|${su.name}|${bc.t}|${dir}`;
      if (st.seen[key]) continue;
      st.seen[key] = now;
      // a zona tem de estar em correção ≥ mínimo; quebras antigas (vigia desligado, 1.ª volta) ficam vistas sem aviso
      if (!(z.pullback >= Math.max(50, +A.minPull || 50)) || z.pullback > 100) continue;   // zona: dos 50% ao limite (acima de 91,8% avisa que a margem é curta)
      if (cc.ct < now - (TF_MS[su.trig] + 40 * 6e4) || st.silent) continue;
      const f = dt.int.res.fvgs.find((x) => x.dir === dir && x.mid >= lb.i - 1 && x.mid <= Math.max(lb.i, lb.conf || lb.i) + 1);
      const cid = ctxOf(su), cx = cid && dm[cid] && dm[cid].ext.snap;
      const ctxFav = !!(cx && cx.trend === dir);
      // 🧪 trades de teste: o Pronto entra aqui, antes dos filtros de aviso (os testes não dependem do que escolheste para o Telegram)
      try { if (st._pc) { const zc = dz.closed, from = z.extI != null ? z.extI : zc.length - 1; let ext = null; for (let i = Math.max(0, from); i < zc.length; i++) ext = ext == null ? (dir === 1 ? zc[i].l : zc[i].h) : dir === 1 ? Math.min(ext, zc[i].l) : Math.max(ext, zc[i].h);
        const l618 = z.levels && z.levels[618], deep = !!(l618 && ext != null && (dir === 1 ? ext <= l618 : ext >= l618)), tg0 = z.extreme, e0 = cc.c;
        // obstáculos medidos em R (1 R = entrada → limite): só contam se estiverem antes do alvo e a menos de 1,5 R — mais longe, a trade já pode valer a pena
        const rk0 = Math.abs(e0 - z.protected), far0 = dir === 1 ? e0 + 1.5 * rk0 : e0 - 1.5 * rk0, before = (v) => v > 0 && (dir === 1 ? v > e0 && v < tg0 && v < far0 : v < e0 && v > tg0 && v > far0);
        const opp = rk0 > 0 && [].concat((dz.ext.res.fvgs || []), (dt.int.res.fvgs || [])).some((g) => g && g.dir === -dir && g.filled == null && before(dir === 1 ? g.bot : g.top));
        // caminho livre (S15): alvo a 1,5 R ou mais e nada pelo meio antes disso — FVG contrário, SMA 200 (D/S/M), linhas tuas, topos/fundos da estrutura por partir
        const room = (() => { if (!(rk0 > 0) || (tg0 > 0 && (dir === 1 ? tg0 < far0 : tg0 > far0))) return false; if (opp) return false;
          for (const id of ['1d', '1w', '1M']) { const q = dm[id] && dm[id].closed; if (q && q.length >= 200 && before(smaAt(q, q.length - 1))) return false; }
          for (const l of ((S.lines || {})[sym] || []).filter((x) => x && lnLive(x, now) && x.p1 > 0 && x.p2 > 0)) { const f = lnAt(l, now); for (const v of (l.type === 'chan' ? [f(0), f(l.off || 0)] : [f(0)])) if (before(v)) return false; }
          for (const [dd, lay] of [[dz, dz.ext], [dt, dt.int]]) { const sw = ((lay && lay.res && lay.res.swings) || []).filter((w) => w.type === (dir === 1 ? 'H' : 'L')).slice(-30), cl2 = dd.closed;
            for (const w of sw) { if (!before(w.p)) continue; let br = false; for (let j = w.i + 1; j < cl2.length; j++) if (dir === 1 ? cl2[j].c > w.p : cl2[j].c < w.p) { br = true; break; } if (!br) return false; } }
          return true; })();
        const line = lineConf(S, sym, dt.price, now).length > 0, str = (() => { const k = keltOf(dt.closed); return k ? (dir === 1 ? e0 > k.m + 3 * k.a : e0 < k.m - 3 * k.a) : null; })();
        const dv = [dz, dt].some((q) => divsOf(q, S).some((v) => v.live && v.dir === dir)), dvC = [dz, dt].some((q) => divsOf(q, S).some((v) => v.live && v.dir === -dir));
        // quantas vezes o preço entrou na zona (passou os 50%) nesta perna: 1 = primeiro toque, 2+ = re-teste
        const lv50 = z.levels && z.levels[50]; let vis = 0, inZ = false; if (lv50) for (let i = Math.max(0, from); i < zc.length; i++) { const now1 = dir === 1 ? zc[i].l <= lv50 : zc[i].h >= lv50; if (now1 && !inZ) vis++; inZ = now1; }
        const eq = isEqS(sym), er = st.earn && st.earn[sym], erDays = er && er.t ? (er.t - now) / 864e5 : null, earn5 = erDays != null && erDays >= -1 && erDays <= 5;
        const TXo = st.tx || {}, mk = mktDir(TXo, sym), rsN = TXo.rs && TXo.rs.s ? TXo.rs.s[sym] : null;
        // leitura da Decisão (aproximada no vigia): 3+ confluências e nenhum alarme
        const sm = (() => { const v = zc.map((q) => q.c); if (v.length < 200) return null; let t2 = 0; for (let i = v.length - 200; i < v.length; i++) t2 += v[i]; return t2 / 200; })();
        const zLo = Math.min(z.protected, lv50 || z.protected), zHi = Math.max(z.protected, lv50 || z.protected);
        const valOk = !!(sm && Math.abs(e0 - sm) / sm <= 0.02) || [].concat(dz.ext.res.fvgs || [], (dz.int && dz.int.res.fvgs) || []).some((g) => g && g.dir === dir && g.filled == null && g.top >= zLo && g.bot <= zHi);
        const swOk = [dz, dt].some((x) => x && [...((x.int && x.int.res.sweeps) || []), ...((x.ext && x.ext.res.sweeps) || [])].some((w) => !w.invalid && w.dir === -dir && w.i >= x.closed.length - 6));
        const nConf = [line, ctxFav, valOk, dv, swOk].filter(Boolean).length;
        const oppNear = opp;   // FVG contrário antes do alvo e a menos de 1,5 R (antes era a menos de 8%)
        const alarms = (eq && earn5) || (cx && cx.trend === -dir) || oppNear || dvC || str === true || mk === -dir;
        pcPush(st, { g: 'su', su: su.name, dir, ztf: su.zone, tf: su.trig, et: cc.t, e: e0, lim: z.protected, tg: tg0, f: { fvg: lb.fvg === 'sim', ctx: ctxFav, clear: !opp, deep, line, str, dv, vis, noEarn: eq && !!st.earn && !earn5, mkt: mk === dir, room, rs: rsN != null && (dir === 1 ? rsN >= 70 : rsN <= 30), dec: nConf >= 3 && !alarms } }); } } catch (e) {}
      if (su0._t) continue;   // 🧪 só para testes: daqui para baixo é o alerta — não sai
      if (A.fOnlyFvg && lb.fvg !== 'sim') continue;
      if (A.fOnlyStrong && lb.candle !== 'forte') continue;
      if (A.fOnlyVol && lb.volume !== 'sim') continue;
      if (A.fOnlyCtx && !ctxFav) continue;
      // 🔥 FVG em sintonia: antes desta quebra já tinha havido a reação pelos FVG (⚡ pronto pela reação) — o sinal mais forte
      let sync = false; try { const fs = FB && FB.fvgSetup ? FB.fvgSetup(dm, su, S) : null; sync = !!(fs && fs.dir === dir && fs.react && fs.react.at <= bc.t); } catch (e) {}
      if (A.fOnlySync && !sync) continue;
      const up = dir === 1, side = up ? 'LONG' : 'SHORT';
      const fvgTxt = lb.fvg === 'sim' && f ? `FVG ✔ ${fmt(f.bot)} – ${fmt(f.top)}` : lb.fvg === 'pendente' ? 'FVG a formar' : 'sem FVG';
      const vela = lb.candle === 'forte' ? 'vela forte' : lb.candle === 'fraca' ? 'vela fraca' : 'vela normal';
      const vol = lb.volRatio ? `vol ${lb.volRatio.toFixed(1).replace('.', ',')}×${lb.volume === 'sim' ? ' (alto)' : ''}` : '';
      const fecho = lb.closeAtr == null ? '' : lb.closeTight ? 'fecho colado ⚠' : `fecho ${lb.closeAtr.toFixed(1).replace('.', ',')} ATR além`;
      const ctxTxt = !(cx && cx.trend) ? 'sem dados' : ctxFav ? (cx.pullback > 78.6 ? `✔ em sintonia · ${LBL[cid]} ${cx.trend === 1 ? '▲' : '▼'} ${pct(cx.pullback)} — fundo, perto de virar` : `✔ em sintonia · ${LBL[cid]} ${cx.trend === 1 ? '▲' : '▼'} ${pct(cx.pullback)}`) : `⚠ contra, com margem · ${LBL[cid]} ${cx.trend === 1 ? '▲' : '▼'} ${pct(cx.pullback)}${rsv.room ? ' — alvo na zona dele (' + fmt(rsv.room) + ')' : ''}`;
      // 💧 a quebra veio depois de um sweep do lado oposto (até 20 velas antes), como na app
      const swept = (dt.int.res.sweeps || []).some((sw) => !sw.invalid && sw.dir === -lb.dir && sw.i <= lb.i && lb.i - sw.i <= 20);
      const conf = confluence(dm, [...new Set([su.zone, cid].filter(Boolean))], dt.price).concat(lineConf(S, sym, dt.price, now));
      const prot = t.protected;
      // 💪 quebra forte: a principal do gatilho também quebrou a favor depois de começar a correção da zona
      // estrutura única: conta a estrutura do timeframe logo acima do gatilho (1H → 4H, 15m → 1H, 5m → 15m)
      const sTf = dt.uni ? ({ '1h': '4h', '15m': '1h', '5m': '15m' })[su.trig] : su.trig, ds = sTf && dm[sTf];
      const xs = ds && ds.ext && (dt.uni || !ds.uni) ? ds.ext.snap : null, xb = xs && xs.lastBreak, zx = dz.ext.res.state && dz.ext.res.state.ext, scl = ds ? ds.closed : cl;
      const strong = !!(xb && xb.dir === dir && xs.trend === dir && scl[xb.i] && (!zx || !dz.closed[zx.i] || scl[xb.i].t >= dz.closed[zx.i].t));
      const lines = [
        `${up ? '🟢' : '🔴'} <b>PRONTO · ${side} · ${esc(su.name)} · ${esc(sym)}${sync ? ' · 🔥 FVG em sintonia' : ''}</b>${rsv.mode === 'counter' && cx ? ' ⚠ contra o ' + LBL[cid] : ''}`,
        `TF do Setup (${LBL[su.zone]}): ${up ? 'zona de desconto (Long)' : 'zona de prémio (Short)'} · correção ${pct(z.pullback)}${z.pullback > 78.6 ? (() => { const ob = FB && FB.nextOB ? FB.nextOB(dz.obs, dir, dz.price, z.protected) : null; return ` · ${up ? 'desconto' : 'prémio'} profundo${ob ? (ob.inside ? ` · dentro do order block ${fmt(ob.bot)}–${fmt(ob.top)}` : ` · possível ida ao order block em ${fmt(ob.bot)}–${fmt(ob.top)}`) : ''}`; })() : ''}`,
        lb.box ? `Quebra no TF de Entrada (${LBL[su.trig]}): quebrou a lateralização ${up ? 'para cima' : 'para baixo'} — caixa ${fmt(lb.box.lo)} – ${fmt(lb.box.hi)} (${lb.box.bars} velas), fecho ${fmt(bc.c)}` : `Quebra no TF de Entrada (${LBL[su.trig]}): ${lb.type} ${up ? 'para cima' : 'para baixo'} em ${fmt(lb.level)} (fecho ${fmt(bc.c)})`,
        `Extra: ${[swept ? '💧 depois de sweep' : '', fvgTxt, vela, vol, fecho].filter(Boolean).join(' · ')}`,
        `TF de Contexto: ${ctxTxt}`,
      ].filter((x) => x !== '');
      if (strong) lines.splice(3, 0, dt.uni ? `💪 Quebra forte: a estrutura do ${LBL[sTf]} também quebrou a favor (${xb.type} em ${fmt(xb.level)})` : `💪 Quebra forte: a tendência principal do ${LBL[su.trig]} também quebrou a favor (${xb.type} em ${fmt(xb.level)})`);
      if (conf.length) lines.push(`Confluência: ${conf.join(' · ')}`);
      // Fibonacci da zona: entrada ótima / profunda, ⭐ confluência com o timeframe de baixo, alvos
      const zf = dz.fibs && dz.fibs[0];
      if (zf) {
        const zp = z.pullback, ent = zp >= 61.8 && zp <= 65 ? ' · ✔ entrada ótima (61,8–65%)' : zp > 78.6 ? ' · profunda (> 78,6%)' : '';
        if (ent) lines[1] += ent;
        const okLo = (x) => !dz.uni || ['1M', '1w', '1d', '4h'].includes(x);   // estrutura única: só Fibonacci de pernas que contam (até ao 4H)
        let lo = FB.NEXT[su.zone], dl = lo && okLo(lo) && dm[lo], star = dl ? FB.confluence(zf, [...(dl.fibs || []), ...(dl.fibsI || [])]) : null;
        if (!star && lo && FB.NEXT[lo] && okLo(FB.NEXT[lo]) && dm[FB.NEXT[lo]]) { const l2 = FB.NEXT[lo], d2 = dm[l2], s2 = FB.confluence(zf, d2.fibs || []); if (s2) { star = s2; lo = l2; dl = d2; } }   // 2 degraus abaixo: só a principal
        if (star) lines.push(`⭐ ${FB.starName(star, dl, LBL[lo])} (${fmt(star.lo)} – ${fmt(star.hi)}) cai na zona do ${LBL[su.zone]} (retração ${pct(star.retr)})`);
        lines.push(`Alvos (${LBL[su.zone]}): topo/fundo da perna ${fmt(zf.B)} · ${zf.targets.map((x) => `${x.name.replace('Alvo ', 'A')} ${fmt(x.lo)}–${fmt(x.hi)}`).join(' · ')}`);
        if (A.tgtOn) {
          st.tgw = (st.tgw || []).filter((x) => !(x.sym === sym && x.name === su.name));
          const tg = [{ name: up ? 'topo da perna' : 'fundo da perna', near: zf.B }].concat(zf.targets.filter((x) => !x.hit).map((x) => ({ name: x.name, near: x.near, lo: x.lo, hi: x.hi })));
          tg.forEach((x) => st.tgw.push({ sym, name: su.name, tf: su.zone, dir, origin: zf.A, tname: x.name, near: x.near, lo: x.lo, hi: x.hi, at: now }));
        }
      }
      if (prot != null) lines.push(`Invalida ${up ? 'abaixo' : 'acima'} de ${fmt(prot)}`);
      if (A.fvgOn) lines.push('<i>A seguir: aviso quando o preço tocar num FVG para lá dos 50% da pernada.</i>');
      if (sync) lines.splice(1, 0, '🔥 Antes desta quebra o preço já tinha reagido no FVG de ' + (up ? 'desconto' : 'prémio') + ' e o gatilho fez o 1.º FVG a favor.');
      out.push({ kind: 'setup', sym, tf: su.zone, su: su.name, sync, text: lines.join('\n') });
      // segue o pullback desta quebra (alerta 4)
      const s0 = dt.int.res.state;
      if (s0 && s0.prot) {
        st.trk = st.trk.filter((x) => !(x.sym === sym && x.name === su.name));
        st.trk.push({ sym, name: su.name, tf: su.trig, dir, origin: s0.prot.p, originT: cl[s0.prot.i] ? cl[s0.prot.i].t : bc.t, since: cc.ct, at: now, done: [] });
      }
    }
  }

  // ---------- 1b) confirmação: dentro da zona de um setup, o movimento recente do timeframe da zona (Diário/Semanal…) vira a favor ----------
  // não é gatilho (esse é o 1H/4H, mais cedo e com stop mais curto): é o sinal de que o movimento ganhou força — "segunda oportunidade"
  function confAlerts(sym, dm, S, A, st, now, out) {
    for (const su0 of (S.setups || []).filter((x) => x.on && A.setups[x.name] !== false)) {
      const rsv = dm[su0.zone] && dm[su0.trig] && FB && FB.resolveSetup ? FB.resolveSetup(su0, dm, ctxOf(su0)) : null;
      if (!rsv || !['with', 'counter'].includes(rsv.mode) || (TF_MS[rsv.zone] || 0) < TF_MS['1d']) continue;   // reversão: a confirmação já é o próprio gatilho
      const su = Object.assign({}, su0, { zone: rsv.zone, trig: rsv.trig, ctx: rsv.ctx || undefined });
      const dz = dm[su.zone]; if (!dz || !dz.ext || !dz.int) continue;
      // duas estruturas: o recente do timeframe da zona; estrutura única: a estrutura do timeframe logo abaixo (zona do Diário → 4H)
      const cTf = dz.uni ? FB && FB.NEXT[su.zone] : su.zone, dc = cTf && dm[cTf]; if (!dc || !dc.ext) continue;
      const z = dz.ext.snap, n = dz.uni ? dc.ext.snap : dz.int.snap; if (!z.trend) continue;
      const dir = rsv.dir, lb = n.lastBreak, cl = dc.closed;
      if (!lb || lb.dir !== dir || n.trend !== dir || lb.type !== 'CHoCH') continue;
      const ex = dz.ext.res.state && dz.ext.res.state.ext; if (ex && dz.closed[ex.i] && cl[lb.i] && cl[lb.i].t <= dz.closed[ex.i].t) continue;   // a viragem tem de vir depois do topo/fundo da perna (dentro da correção)
      const bc = cl[Math.min(cl.length - 1, lb.conf != null ? lb.conf : lb.i)]; if (!bc) continue;
      const key = `cf|${sym}|${su.name}|${bc.t}|${dir}`; if (st.seen[key]) continue; st.seen[key] = now;
      if (!(z.pullback >= Math.max(50, +A.minPull || 50)) || z.pullback > 100) continue;
      if (st.silent || bc.ct < now - (TF_MS[cTf] + 2 * 36e5)) continue;
      const up = dir === 1;
      out.push({ kind: 'conf', sym, tf: su.zone, text: [
        `✅ <b>Confirmação · ${esc(su.name)} ${up ? 'Long' : 'Short'} · ${esc(sym)}</b>`,
        `TF do Setup (${LBL[su.zone]}, tendência principal ${up ? 'em subida' : 'em descida'}): correção ${pct(z.pullback)}`,
        `${dz.uni ? `A estrutura do ${LBL[cTf]}` : `O movimento recente do ${LBL[su.zone]}`} virou ${up ? 'para cima' : 'para baixo'} (CHoCH em ${fmt(lb.level)}, fecho ${fmt(bc.c)}): o movimento ganhou força.`,
        `É uma entrada mais tardia do que a do TF de Entrada (${LBL[su.trig]}): stop mais longe, risco/retorno pior.`,
        z.protected != null ? `Invalida ${up ? 'abaixo' : 'acima'} de ${fmt(z.protected)}` : '',
      ].filter(Boolean).join('\n') });
    }
  }
  // ---------- 4) depois do alerta de setup: o preço toca num FVG do gatilho para lá dos 50% da pernada ----------
  function trackerAlerts(sym, dm, A, st, now, out, S) {
    st.trk = st.trk.filter((tr) => {
      if (tr.sym !== sym) return true;
      const d = dm[tr.tf]; if (!d) return true;
      const up = tr.dir === 1, cs = d.candles, title = `${up ? 'LONG' : 'SHORT'} · ${esc(tr.name)} · ${esc(sym)}`;
      const after = cs.filter((c) => c.t > tr.since);
      const inv = after.some((c) => (up ? c.l < tr.origin : c.h > tr.origin));
      const sn = d.int.snap;
      if (inv || (sn.trend && sn.trend !== tr.dir)) {
        if (A.fvgOn && !st.silent) out.push({ kind: 'invalid', sym, tf: tr.tf, text: `⚪ <b>Invalidado · ${title}</b>\n${inv ? `O preço passou a origem da pernada (${fmt(tr.origin)}).` : `O ${LBL[tr.tf]} voltou a quebrar ${up ? 'para baixo' : 'para cima'}.`} Deixo de seguir este setup.` });
        return false;
      }
      if (now - tr.at > 14 * 864e5) return false;
      if (!A.fvgOn) return true;
      const leg = cs.filter((c) => c.t >= tr.originT);
      if (!leg.length) return true;
      const ext = up ? Math.max(...leg.map((c) => c.h)) : Math.min(...leg.map((c) => c.l));
      const size = Math.abs(ext - tr.origin); if (!size) return true;
      const l50 = ext > 0 && tr.origin > 0 ? Math.sqrt(ext * tr.origin) : up ? ext - size / 2 : ext + size / 2;   // 50% da pernada em escala log (média geométrica)
      const cl = d.closed;
      const fv = d.int.res.fvgs.filter((f) => f.dir === tr.dir && cl[f.mid] && cl[f.mid].t >= tr.originT).filter((f) => {
        for (let j = f.created + 1; j < cl.length; j++) if (up ? cl[j].c < f.bot : cl[j].c > f.top) return false;   // ainda não atravessado por um fecho
        return up ? f.bot < l50 : f.top > l50;
      });
      for (const f of fv) {
        const fk = String(cl[f.mid].t); if (tr.done.indexOf(fk) >= 0) continue;
        // conta o toque na parte do FVG que já está para lá dos 50% (um FVG que começa antes dos 50% só conta a partir deles)
        const edge = up ? Math.min(f.top, l50) : Math.max(f.bot, l50);
        let j = -1; for (let k = f.created + 1; k < cs.length; k++) if (up ? cs[k].l <= edge : cs[k].h >= edge) { j = k; break; }
        if (j < 0) continue;
        tr.done.push(fk);
        if (cs[j].t <= tr.since || cs[j].t < now - (TF_MS[tr.tf] + 40 * 6e4) || st.silent) continue;   // tocado antes da quebra ou aviso atrasado
        const touch = edge;
        const corr = Math.abs(ext - touch) / size * 100;
        out.push({ kind: 'fvg', sym, tf: tr.tf, text: [
          `🎯 <b>FVG de Entrada · ${title}</b>`,
          `O preço tocou o FVG ${LBL[tr.tf]} ${fmt(f.bot)} – ${fmt(f.top)}`,
          `Correção da pernada: ${pct(corr)} (origem ${fmt(tr.origin)} → ${up ? 'topo' : 'fundo'} ${fmt(ext)})`,
          `Invalida ${up ? 'abaixo' : 'acima'} de ${fmt(tr.origin)}`,
          ...(S ? lineConf(S, sym, touch, now).map((x) => 'Confluência: ' + x) : []),
        ].join('\n') });
      }
      return true;
    });
  }

  // ---------- 2) killzones: liquidez apanhada dentro das horas de Londres / NY (velas de 5m) ----------
  function kzAlerts(sym, c5, c1h, S, A, st, now, out) {
    if (!A.kzOn || !c5 || !c1h) return;
    const sc = sessionsCfg(S), lv = levels(c1h, S, now);
    const kzs = [['Londres', sc.londres, A.kzLondon], ['NY', sc.ny, A.kzNy]].filter((k) => k[2] && k[1]);
    for (const kz of kzs) {
      const cand = [A.kzAsia && lv.asia, A.kzDay && lv.day, kz[0] === 'NY' && A.kzLon && lv.london].filter(Boolean);
      for (const r of cand) for (const side of [1, -1]) {
        const p = side === 1 ? r.top : r.bot;
        let j = -1; for (let k = 0; k < c5.length; k++) { const c = c5[k]; if (c.t < r.t1 || c.ct >= now) continue; if (side === 1 ? c.h > p : c.l < p) { j = k; break; } }
        if (j < 0) continue;
        const c = c5[j];
        const np = nyParts(c.t);
        if (!inSess(np.h, kz[1])) continue;   // apanhada fora desta killzone
        if (np.wd >= 5) continue;             // sábado e domingo: não há sessões de Londres / NY
        const key = `k|${sym}|${r.id}|${r.t1}|${side}`;
        if (st.seen[key]) continue;
        st.seen[key] = now;
        if (c.ct < now - 40 * 6e4 || st.silent) continue;
        const nm = `${side === 1 ? 'topo' : 'fundo'} ${r.id === 'day' ? 'do dia anterior' : r.id === 'asia' ? 'da Ásia' : 'de Londres'}`;
        const back = side === 1 ? c.c <= p : c.c >= p;
        out.push({ kind: 'kz', sym, tf: '5m', text: [
          `⏱ <b>Killzone ${kz[0]} · ${esc(sym)}</b>`,
          back ? `💧 Sweep do ${nm} (${fmt(p)}): a vela de 5m fechou de volta ${side === 1 ? 'abaixo' : 'acima'} (${fmt(c.c)})`
            : `${side === 1 ? '▲' : '▼'} ${nm[0].toUpperCase() + nm.slice(1)} (${fmt(p)}) apanhado: a vela de 5m fechou ${side === 1 ? 'acima' : 'abaixo'} (${fmt(c.c)})`,
        ].join('\n') });
      }
    }
  }

  // ---------- 3) liquidez semanal: máximo / mínimo da semana anterior, decidido pelo fecho de 1H ----------
  function weekAlerts(sym, c1h, c5, S, A, st, now, out, c1d) {
    if (!c1h) return;
    const lv = levels(c1h, S, now), sc = sessionsCfg(S);
    // mês anterior: máximo/mínimo do mês de calendário anterior, pelas velas diárias (as de 1H não chegam para trás um mês inteiro)
    if (A.monthOn && c1d && c1d.length) { const mk = (t) => { const x = new Date(t); return x.getUTCFullYear() * 12 + x.getUTCMonth(); }, cur = mk(now), g = c1d.filter((c) => mk(c.t) === cur - 1);
      if (g.length) { const x = new Date(now); lv.month = { id: 'month', top: Math.max(...g.map((c) => c.h)), bot: Math.min(...g.map((c) => c.l)), t1: Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1) }; } }
    // dia anterior apanhado dentro de uma killzone ligada: já foi avisado no ponto 3 (vela de 5m) — aqui não se repete
    const kzOnly = (p, side, t1) => {
      if (!A.kzOn || !A.kzDay || !c5) return false;
      const kzs = [A.kzLondon && sc.londres, A.kzNy && sc.ny].filter(Boolean);
      for (const c of c5) { if (c.t < t1 || c.ct >= now) continue; if (side === 1 ? c.h > p : c.l < p) return kzs.some((z) => inSess(nyParts(c.t).h, z)); }
      return false;
    };
    for (const [id, on] of [['month', A.monthOn], ['week', A.weekOn], ['day', A.dayOn]]) {
      const r = lv[id]; if (!on || !r) continue;
      for (const side of [1, -1]) {
        const p = side === 1 ? r.top : r.bot;
        let j = -1; for (let k = 0; k < c1h.length; k++) { const c = c1h[k]; if (c.t < r.t1 || c.ct >= now) continue; if (side === 1 ? c.h > p : c.l < p) { j = k; break; } }
        if (j < 0) continue;
        const c = c1h[j], key = `${id === 'week' ? 'w' : id === 'month' ? 'mo' : 'd'}|${sym}|${r.t1}|${side}`;
        if (st.seen[key]) continue;
        st.seen[key] = now;
        if (c.ct < now - 3 * 36e5 || st.silent) continue;
        if (id === 'day' && kzOnly(p, side, r.t1)) continue;
        const back = side === 1 ? c.c <= p : c.c >= p;
        if (back ? !A.weekSweep : !A.weekClose) continue;
        const nm = (side === 1 ? 'Máximo' : 'Mínimo') + (id === 'week' ? ' da semana anterior' : id === 'month' ? ' do mês anterior' : ' do dia anterior');
        out.push({ kind: id, sym, tf: id === 'week' ? '4h' : id === 'month' ? '1d' : '1h', text: [
          `${back ? '💧' : side === 1 ? '▲' : '▼'} <b>Liquidez ${id === 'week' ? 'semanal' : id === 'month' ? 'mensal' : 'diária'} · ${esc(sym)}</b>`,
          back ? `${nm} (${fmt(p)}) varrido — <b>sweep</b>: a vela de 1H fechou de volta ${side === 1 ? 'abaixo' : 'acima'} (${fmt(c.c)})`
            : `${nm} (${fmt(p)}) apanhado <b>com vela</b>: a vela de 1H fechou ${side === 1 ? 'acima' : 'abaixo'} (${fmt(c.c)})`,
        ].join('\n') });
      }
    }
  }

  // ---------- 5) perto da quebra da tendência principal (inversão = limite / continuação = topo-fundo da perna) ----------
  // ---------- 4b: quebra confirmada — um fecho partiu a estrutura (CHoCH: vira; BOS opcional: continua) no Diário, Semanal ou Mensal ----------
  function brkAlerts(sym, dm, A, st, now, out) {
    if (!A.brkOn) return;
    for (const id of A.brkTfs || A_DEF.brkTfs) {
      const d = dm[id]; if (!d || !d.closed || !d.closed.length || !d.ext || !d.ext.res) continue;
      const cl = d.closed, lb = (d.ext.res.breaks || []).filter((b) => b.type === 'CHoCH' || (A.brkBos && b.type === 'BOS')).slice(-1)[0];
      if (!lb || lb.i == null || lb.i < 0 || lb.i >= cl.length) continue;
      const c = cl[lb.i], end = c.ct != null ? c.ct : c.t + (TF_MS[id] || 864e5);
      if (now - end > 4 * 864e5) continue;   // só quebras de um fecho recente (fim de semana incluído)
      const key = `b|${sym}|${id}|${lb.type}|${lb.dir}|${c.t}`;
      if (st.seen[key]) continue; st.seen[key] = now;
      if (st.silent) continue;
      const up = lb.dir === 1, ch = lb.type === 'CHoCH';
      out.push({ kind: 'brk', sym, tf: id, text: [
        `${ch ? '🔄' : '➡️'} <b>Quebra confirmada · ${LBL[id]} · ${esc(sym)}</b>`,
        `${lb.type} ${up ? '▲' : '▼'}: fecho ${fmt(c.c)} ${up ? 'acima' : 'abaixo'} de ${fmt(lb.level)}.`,
        ch ? `A estrutura do ${LBL[id]} virou ${up ? 'para cima' : 'para baixo'}.` : `A ${up ? 'subida' : 'descida'} do ${LBL[id]} continua.`,
      ].join('\n') });
    }
  }

  // posições abertas (declaradas na app): o que está a acontecer contra / a favor — avisos só uma vez por acontecimento
  function posAlerts(sym, dm, P, st, now, out, A, S) {
    const K = Object.assign({}, A_DEF.posK, (A && A.posK) || {}), N = Math.max(1, +((A && A.fvgxMin) || 1));
    const Z = (id) => (id === '4h' && dm['4hc'] ? '4hc' : id), anyD = dm['1d'] || dm[Object.keys(dm)[0]], px = (P[0] && dm[P[0].trig] && dm[P[0].trig].price) || (anyD && anyD.price);
    if (!px) return;
    for (const p of P) {
      const side = p.dir === 1 ? 'LONG' : 'SHORT', head = `📌 <b>Posição ${side} · ${esc(sym)}</b> (entrada ${fmt(p.px)} · ${pctS(p.dir * (px - p.px) / p.px * 100)})`;
      const say = (key, line, tf) => { if (st.seen[key]) return; st.seen[key] = now; if (st.silent) return; out.push({ kind: 'pos', sym, tf: tf || p.trig, su: p.su, text: head + '\n' + line }); };
      if (K.zona) for (const id of ['1M', '1w', '1d', Z(p.zone)]) { const d = dm[id], z = d && d.ext && d.ext.snap; if (!z || z.trend !== -p.dir || !(z.pullback >= 50 && z.pullback <= 100)) continue;
        say(`pz|${p.id}|${id}|${z.extreme}`, `⚠ O preço entrou em zona de ${p.dir === 1 ? 'VENDA' : 'COMPRA'} no ${LBL[id] || id} (correção ${z.pullback.toFixed(1).replace('.', ',')}%) — contra a tua posição.`); }
      const tz = dm[p.trig] && dm[p.trig].ext && dm[p.trig].ext.snap, lb = tz && tz.lastBreak;
      if (K.quebra && tz && tz.trend === -p.dir && lb) say(`pb|${p.id}|${p.trig}|${lb.level}`, `⚠ Quebra de estrutura contra a posição, no TF de Entrada (${LBL[p.trig] || p.trig}): ${lb.type || 'quebra'} ${p.dir === 1 ? 'para baixo' : 'para cima'}${lb.level ? ' em ' + fmt(lb.level) : ''}.`);
      const zd = dm[Z(p.zone)], zz = zd && zd.ext && zd.ext.snap;
      const KI = A && A.posK && A.posK.inv != null ? !!A.posK.inv : !!K.lim;   // o limite tem agora caixa própria (antes ia com o topo)
      if (zz && zz.trend === p.dir) {
        // topo/fundo da perna: um só aviso, na aproximação (a menos de 2%)
        if (K.lim && zz.extreme && (p.dir === 1 ? px >= zz.extreme * 0.98 : px <= zz.extreme * 1.02)) say(`pe|${p.id}|${zz.extreme}`, `🎯 A aproximar-se do ${p.dir === 1 ? 'topo' : 'fundo'} da perna do ${LBL[Z(p.zone)] || p.zone} (${fmt(zz.extreme)}, ${pctS((zz.extreme - px) / px * 100)}) — zona para realizar lucro ou ${p.dir === 1 ? 'subir' : 'baixar'} o stop.`);
        if (KI && zz.protected && Math.abs(zz.protected - px) / px < 0.02) say(`pl|${p.id}|${zz.protected}`, `⚠ Perto do limite que invalida o setup, no ${LBL[Z(p.zone)] || p.zone} (${fmt(zz.protected)}, ${pctS((zz.protected - px) / px * 100)}): um fecho para lá dele invalida o setup.`);
      }
      if (K.stop && p.stop && Math.abs(p.stop - px) / px < 0.01) say(`ps|${p.id}`, `⚠ Perto do teu stop (${fmt(p.stop)}, ${pctS((p.stop - px) / px * 100)}).`);
      if (K.stop && p.tgt && Math.abs(p.tgt - px) / px < 0.01) say(`pt|${p.id}`, `🎯 Perto do teu alvo (${fmt(p.tgt)}, ${pctS((p.tgt - px) / px * 100)}).`);
      // 1.º FVG contrário à posição, nos timeframes do setup: na zona = aviso forte (a perna onde entraste está a cansar) · no gatilho = aviso cedo
      if (K.fvgx) for (const [id, forte] of [[Z(p.zone), true], [p.trig, false]]) {
        const d = dm[id]; if (!id || !d || !d.closed || d.closed.length < 5 || !d.ext) continue;
        const c = fvgCnt(d, id, S), sn = d.ext.snap; if (!c || c.dir !== p.dir || !c.firstCon || !sn || !sn.trend) continue;
        const fc = c.firstCon, n = d.closed.length; if (fc.created < n - 2 || c.legF < N || !d.closed[fc.created]) continue;   // só logo a seguir ao fecho da vela que criou o FVG
        const up = p.dir === 1, inLeg = fc.mid <= c.b;
        say(`pfx|${p.id}|${id}|${d.closed[fc.created].t}`, [
          `${forte ? '⚠️ <b>Aviso forte</b>' : '⚠️ Aviso cedo'} · <b>1.º FVG contrário no ${LBL[id] || id}</b> (${forte ? 'TF do Setup' : 'TF de Entrada'} · ${esc(p.su || 'setup')})`,
          `Depois de ${c.legF} FVG de ${up ? 'subida' : 'descida'} e nenhum contra, nasceu o primeiro de ${up ? 'descida' : 'subida'} (${fmt(fc.bot0 != null ? fc.bot0 : fc.bot)}–${fmt(fc.top0 != null ? fc.top0 : fc.top)}) ${inLeg ? 'ainda dentro da perna' : 'na correção'}.`,
          `A ${up ? 'subida' : 'descida'} do ${LBL[id] || id} pode estar a esgotar-se — pondera proteger a posição. Limite da estrutura: ${fmt(sn.protected)}.`,
        ].join('\n'), id);
      }
    }
  }
  const pctS = (v) => (v >= 0 ? '+' : '') + v.toFixed(1).replace('.', ',') + '%';

  // cruzamento da EMA 8 com a EMA 21 no fecho da vela diária (de alta ou de baixa)
  function emaArr(v, n) { const o = new Array(v.length).fill(null); if (v.length < n) return o; let e = 0; for (let i = 0; i < n; i++) e += v[i]; e /= n; o[n - 1] = e; const k = 2 / (n + 1); for (let i = n; i < v.length; i++) { e = v[i] * k + e * (1 - k); o[i] = e; } return o; }
  function emaAlerts(sym, dm, A, st, now, out) {
    if (!A.emaOn) return; const d = dm['1d']; if (!d || !d.closed || d.closed.length < 30) return;
    const cl = d.closed, v = cl.map((c) => c.c), a = emaArr(v, 8), b = emaArr(v, 21), n = v.length;
    const s1 = Math.sign(a[n - 1] - b[n - 1]), s0 = Math.sign(a[n - 2] - b[n - 2]); if (!s1 || s1 === s0) return;
    const c = cl[n - 1], end = c.ct != null ? c.ct : c.t + 864e5; if (now - end > 4 * 864e5) return;
    const key = `e|${sym}|${c.t}|${s1}`; if (st.seen[key]) return; st.seen[key] = now; if (st.silent) return;
    const up = s1 === 1;
    out.push({ kind: 'ema', sym, tf: '1d', text: [
      `${up ? '🟢' : '🔴'} <b>Cruzamento EMA 8/21 · Diário · ${esc(sym)}</b>`,
      `Cruzamento ${up ? 'de alta (bull)' : 'de baixa (bear)'}: no fecho de ${fmt(c.c)}, a EMA 8 (${fmt(a[n - 1])}) passou para ${up ? 'cima' : 'baixo'} da EMA 21 (${fmt(b[n - 1])}).`,
    ].join('\n') });
  }

  function nearAlerts(sym, dm, A, st, now, out) {
    if (!A.nearOn) return;
    const P = Object.assign({}, A_DEF.nearPct, A.nearPct || {});
    for (const id of A.nearTfs || []) {
      const d = dm[id]; if (!d) continue;
      const s = d.ext.snap; if (!s.trend) continue;
      const up = s.trend === 1, price = d.price, thr = price * (P[id] != null ? +P[id] : 0.5) / 100;
      const kinds = [];
      if (A.nearInv && s.protected != null) kinds.push(['inv', s.protected]);
      if (A.nearCont && s.extreme != null) kinds.push(['cont', s.extreme]);
      for (const [kind, lvl] of kinds) {
        // uma vez por perna: a continuação guarda-se pela origem da perna (o limite), não pelo topo/fundo — que sobe/desce a cada máximo/mínimo novo
        const key = kind === 'cont' ? `n|${sym}|${id}|cont|${s.protected != null ? s.protected : lvl}|${up ? 1 : -1}` : `n|${sym}|${id}|${kind}|${lvl}`;
        // do lado certo do nível: inversão — acima do limite numa subida; continuação — abaixo do topo numa subida
        const gap = kind === 'inv' ? (up ? price - lvl : lvl - price) : (up ? lvl - price : price - lvl);
        if (gap < 0) continue;                                   // já passou (a quebra é avisada pela própria estrutura)
        if (st.seen[key] && gap > 2 * thr) { delete st.seen[key]; continue; }   // afastou-se: volta a poder avisar
        if (gap > thr || st.seen[key]) continue;
        st.seen[key] = now;
        if (st.silent) continue;
        const inv = kind === 'inv';
        out.push({ kind: 'near', sym, tf: id, lo: lvl, hi: lvl, bd: (2 * thr) / price, text: [
          `${inv ? '⚠️' : '↗'} <b>Perto da ${inv ? 'inversão' : 'continuação'} · ${LBL[id]} · ${esc(sym)}</b>`,
          `${d.uni ? 'Estrutura' : 'Tendência principal'} ${up ? 'em subida' : 'em descida'}: o preço (${fmt(price)}) está a ${pct(gap / price * 100)} ${inv ? 'do limite' : (up ? 'do topo da perna' : 'do fundo da perna')} ${fmt(lvl)}.`,
          inv ? `Um fecho ${up ? 'abaixo' : 'acima'} = CHoCH: a tendência do ${LBL[id]} vira para ${up ? 'baixo' : 'cima'}.` : `Um fecho ${up ? 'acima' : 'abaixo'} = BOS: a tendência do ${LBL[id]} continua.`,
        ].join('\n') });
      }
    }
  }

  // ---------- 6: o preço chega à SMA 200 (a descer: possível compra; a subir: teste à média) ----------
  // fica "armado" quando o preço está a mais de smaRearm% da média; avisa uma vez quando um pavio chega à média (ou a smaPre% dela)
  function smaAlerts(sym, raw, dm, A, st, now, out) {
    if (!A.smaOn) return;
    st.sma = st.sma || {};
    const pre = Math.max(0, +A.smaPre || 0) / 100, rearm = Math.max(0.5, +A.smaRearm || 5) / 100;
    for (const id of A.smaTfs || []) {
      const cs = raw[id]; if (!cs || cs.length < 200) continue;
      let sum = 0; for (let i = cs.length - 200; i < cs.length; i++) sum += cs[i].c;
      const sma = sum / 200, price = cs[cs.length - 1].c, dist = (price - sma) / sma, key = sym + '|' + id;
      let rec = st.sma[key];
      if (!rec) { st.sma[key] = { side: dist >= 0 ? 1 : -1, armed: Math.abs(dist) > rearm, at: now }; continue; }
      if (!rec.armed) { if (Math.abs(dist) > rearm) { rec.side = dist >= 0 ? 1 : -1; rec.armed = true; rec.at = now; } continue; }
      // velas mais finas desde que ficou armado: um pavio que chegou à média (ou à distância de aviso) conta
      const fine = raw['5m'] || raw['1h'] || cs, lvl = rec.side === 1 ? sma * (1 + pre) : sma * (1 - pre);
      const hit = fine.some((c) => c.ct > rec.at && (rec.side === 1 ? c.l <= lvl : c.h >= lvl)) || (rec.side === 1 ? price <= lvl : price >= lvl);
      if (!hit) { if ((dist >= 0 ? 1 : -1) !== rec.side) { rec.side = dist >= 0 ? 1 : -1; rec.at = now; } continue; }   // mudou de lado sem pavio na média (salto): passa a contar do lado novo
      rec.armed = false; rec.at = now;
      if (st.silent) continue;
      const down = rec.side === 1, d = dm[id], sn = d && d.ext && d.ext.snap;
      const tr = sn && sn.trend ? `${d && d.uni ? 'Estrutura' : 'Tendência principal'} do ${LBL[id]}: ${sn.trend === 1 ? '▲ subida' : '▼ descida'}${sn.pullback != null ? ` · correção ${pct(sn.pullback)}` : ''}` : '';
      out.push({ kind: 'sma', sym, tf: id, lo: lvl, hi: lvl, bd: (+A.smaRearm || 5) / 100, text: [
        `${down ? '💰' : '🧱'} <b>SMA 200 · ${LBL[id]} · ${esc(sym)}</b>`,
        down ? `O preço desceu até à SMA 200 (${fmt(sma)}) — está a ${pct(Math.abs(dist) * 100)} dela. Possível zona de compra.` : `O preço subiu até à SMA 200 (${fmt(sma)}) — está a ${pct(Math.abs(dist) * 100)} dela. Teste à média: resistência ou recuperação.`,
        tr,
      ].filter(Boolean).join('\n') });
    }
  }

  // ---------- um ativo: velas em bruto → mensagens ----------
  // raw: { tfId: [{t, ct, o, h, l, c, v}] } (já com 3M/6M/1Y agrupados); edits: { 'SYM|tf': ed }
  // ---------- 11: reversão provável — zona de correção ≥ 50% com vários sinais a favor (sem depender do gatilho) ----------
  const REV_UP = { '1h': '4h', '4h': '1d', '1d': '1w', '1w': '1M', '1M': '3M' };
  function revAlerts(sym, dm, A, st, now, out, S) {
    if (!A.revOn || !FB) return;
    st.rev = st.rev || {};
    for (const id of A.revTfs || []) {
      const d = dm[id]; if (!d || !d.ext) continue; const z = d.ext.snap, f = d.fibs && d.fibs[0];
      if (!z.trend || !f || !(z.pullback >= 50 && z.pullback <= 91.8)) continue;
      const dir = z.trend, p = d.price, cl = d.closed, ok = [];
      const r = FB.retrOf(f, p) * 100; if (r >= 61.8 && r <= 80) ok.push('Fib 0,618–0,786');
      const lo = FB.NEXT[id], dl = lo && dm[lo]; if (dl && FB.confluence(f, [...(dl.fibs || []), ...(dl.fibsI || [])])) ok.push('⭐ alvo do ' + LBL[lo]);
      const m50 = f.A > 0 && f.B > 0 ? Math.exp((Math.log(f.A) + Math.log(f.B)) / 2) : (f.A + f.B) / 2, zl = Math.min(f.A, m50), zh = Math.max(f.A, m50);
      if ([...(d.ext.res.fvgs || []), ...(d.int.res.fvgs || [])].some((x) => x.dir === dir && x.filled == null && x.top >= zl && x.bot <= zh)) ok.push('FVG na zona');
      const sm = smaLast(cl.map((c) => c.c), 200); if (sm && Math.abs(p - sm) / sm <= 0.02) ok.push('SMA 200');
      const mid = emaLast(cl.map((c) => c.c), 20), a = atrLast(cl, 10), l3 = cl.slice(-3);
      if (mid && a && (dir === 1 ? Math.min(...l3.map((c) => c.l)) <= mid - 3 * a : Math.max(...l3.map((c) => c.h)) >= mid + 3 * a)) ok.push('Keltner ±3ATR');
      const swOf = (x) => x && [...(x.int.res.sweeps || []), ...(x.ext.res.sweeps || [])].some((w) => !w.invalid && w.dir === -dir && w.i >= x.closed.length - 6);
      if (swOf(d) || swOf(dl)) ok.push('💧 sweep');
      if (S && lineConf(S, sym, p, now).length) ok.push('linha tua');
      const up = dm[REV_UP[id]]; if (up && up.ext && up.ext.snap.trend === dir) ok.push('contexto ' + LBL[REV_UP[id]]);
      const N = 8, key = `${sym}|${id}|${f.A.toPrecision(6)}|${f.B.toPrecision(6)}`;
      if (ok.length < (+A.revMin || 5) || st.rev[key]) continue;
      st.rev[key] = now; if (st.silent) continue;
      out.push({ kind: 'rev', sym, tf: id, lo: zl, hi: zh, bd: 0.01, text: [
        `🔄 <b>Reversão provável · ${LBL[id]} · ${esc(sym)}</b> — ${ok.length}/${N} sinais`,
        `${dir === 1 ? 'Zona de Long' : 'Zona de Short'} · correção ${pct(z.pullback)} · preço ${fmt(p)}`,
        `A favor: ${ok.map((x) => '✔ ' + x).join(' · ')}`,
        `Ainda falta a quebra no timeframe de baixo — é um aviso para olhares, não um setup.`,
        `Invalida ${dir === 1 ? 'abaixo' : 'acima'} de ${fmt(f.A)}`,
      ].join('\n') });
    }
    for (const k of Object.keys(st.rev)) if (now - st.rev[k] > 400 * 864e5) delete st.rev[k];
  }
  // ---------- 7: perto de um alvo de um setup avisado ----------
  function targetAlerts(sym, raw, A, st, now, out) {
    if (!st.tgw || !st.tgw.length) return;
    const any = raw['5m'] || raw['1h'] || raw['4h'] || raw['1d'] || Object.values(raw).find((x) => x && x.length); if (!any || !any.length) return;
    const price = any[any.length - 1].c, pc = Math.max(0.1, +A.tgtPct || 1) / 100;
    st.tgw = st.tgw.filter((x) => {
      if (x.sym !== sym) return true;
      if (now - x.at > 120 * 864e5) return false;
      const up = x.dir === 1;
      if (up ? price < x.origin : price > x.origin) return false;   // passou a origem: setup invalidado
      const reached = up ? price >= x.near * (1 - pc) : price <= x.near * (1 + pc);
      if (!reached) return true;
      if (A.tgtOn && !st.silent) out.push({ kind: 'tgt', sym, tf: x.tf, lo: x.near, hi: x.near, bd: 2 * pc, text: `🎯 <b>Perto do alvo · ${esc(x.name)} · ${esc(sym)}</b>\n${x.tname === 'topo da perna' || x.tname === 'fundo da perna' ? `O preço (${fmt(price)}) chegou perto do ${x.tname} do ${LBL[x.tf]} (${fmt(x.near)})` : `O preço (${fmt(price)}) chegou ao ${x.tname} do ${LBL[x.tf]} (${fmt(x.lo)} – ${fmt(x.hi)})`}. Pensa em realizar ou subir o stop.` });
      return false;
    });
  }
  // ---------- 8: linhas diagonais e canais desenhados (só os com 🔔) ----------
  // linhas medidas em velas (como o TradingView e a app): cs = velas onde se mede; sem velas (ou desligado nas Definições) mede no tempo
  let curRaw = null, curS = null;
  function idxIn(cs, t) {
    const n = cs ? cs.length : 0; if (n < 2) return null;
    const k = Math.min(200, n - 1), sE = (cs[n - 1].t - cs[n - 1 - k].t) / k || 864e5, sS = (cs[k].t - cs[0].t) / k || 864e5;
    if (t >= cs[n - 1].t) return n - 1 + (t - cs[n - 1].t) / sE;
    if (t <= cs[0].t) return (t - cs[0].t) / sS;
    let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cs[m].t <= t) lo = m; else hi = m - 1; }
    return lo + (t - cs[lo].t) / ((cs[lo + 1].t - cs[lo].t) || sE);
  }
  const lnCs = (l) => { if (!curRaw) return null; const ids = (Array.isArray(l.tfs) && l.tfs.length ? l.tfs : [l.tf]).filter((id) => curRaw[id] && curRaw[id].length > 1).sort((a, b) => TF_MS[a] - TF_MS[b]); return ids.length ? curRaw[ids[0]] : null; };
  const lnAt = (l, t, cs) => {
    const lg = l.p1 > 0 && l.p2 > 0, F = lg ? Math.log : (x) => x, FI = lg ? Math.exp : (x) => x;
    if (cs === undefined) cs = lnCs(l);
    let k = (t - l.t1) / ((l.t2 - l.t1) || 1);
    if (cs && !(curS && curS.lnBars === false)) { const a = idxIn(cs, l.t1), b = idxIn(cs, l.t2), x = idxIn(cs, t); if (a != null && b != null && x != null && Math.abs(b - a) > 1e-9) k = (x - a) / (b - a); }
    return (off) => FI(F(l.p1) + (F(l.p2) - F(l.p1)) * k + (off || 0));
  };
  // linha com fim (segmento) só conta até ao 2.º ponto; prolongada (ou linhas antigas) conta sempre
  const lnLive = (l, t) => l.ext !== false || t <= Math.max(l.t1, l.t2);
  const lnTfs = (l) => (Array.isArray(l.tfs) && l.tfs.length ? l.tfs : [l.tf]).filter((id) => TF_MS[id]).sort((a, b) => TF_MS[a] - TF_MS[b]);
  // as minhas linhas perto do preço (para a linha "Confluência" dos alertas): usa a distância escolhida em cada linha
  function lineConf(S, sym, price, now) {
    const out = [];
    for (const l of ((S.lines || {})[sym] || []).filter((x) => lnLive(x, now))) {
      const f = lnAt(l, now), pc = (+l.pct || (TF_MS[l.tf] >= 864e5 ? 1 : 0.5)) / 100, tl = lnTfs(l).map((id) => LBL[id]).join('/');
      const sides = l.type === 'chan' ? [[f(0), 0], [f(l.off || 0), 1]] : [[f(0), -1]];
      const hi = l.type === 'chan' ? Math.max(sides[0][0], sides[1][0]) : null;
      for (const [v] of sides) { if (!v || !isFinite(v)) continue; const d = Math.abs(price - v) / v; if (d > pc) continue;
        out.push(`${l.type === 'chan' ? (v === hi ? 'teto do teu canal' : 'chão do teu canal') : 'a tua diagonal'} ${tl} em ${fmt(v)} a ${pct(d * 100)}`); }
    }
    return out;
  }
  // ---------- toque exato (como no TradingView): as máximas/mínimas das velas desde a última volta — a sombra conta ----------
  const TOUCH_TFS = ['5m', '15m', '1h', '4h', '1d', '1w'];
  const lowCs = (raw) => { for (const id of TOUCH_TFS) if (raw[id] && raw[id].length > 1) return { id, cs: raw[id] }; return null; };
  // velas a ver: as que acabam depois da última volta (na primeira volta, só a vela atual)
  const sinceCs = (cs, since, from) => { const lo = Math.max(since || 0, from || 0); const r = since ? cs.filter((c) => (c.ct || c.t) > lo) : cs.slice(-1).filter((c) => (c.ct || c.t) > (from || 0)); return r.filter((c) => c.t >= (from || 0)); };   // só velas abertas depois de o alerta ser criado/movido: a vela em curso já trazia máximos/mínimos de antes (o alerta disparava logo ao ser criado)
  const firedRec = (o) => Object.assign({ at: Date.now() }, o);
  // ---------- salto por cima/por baixo (gap): o preço passa para o outro lado do nível sem nenhuma vela lhe tocar (como o "Crossing" do TradingView) ----------
  // st.sd[chave] = [lado, quando]: de que lado do nível estava o preço na última volta. Na 1.ª vez, os alertas "uma vez" olham para o preço quando foram criados
  // (assim um alerta antigo que o preço já ultrapassou por salto também dispara); os "sempre" começam no lado de agora.
  const tMid = (c) => c.t + ((c.ct || c.t) - c.t) / 2;
  const sdOf = (p, v) => (v > 0 && p > 0 ? (p > v ? 1 : p < v ? -1 : 0) : 0);
  function sideAt(raw, t, vAt) {   // o lado do preço no momento t: o fecho da última vela que acabou antes de t, no timeframe mais fino que lá chegue
    if (!(t > 0)) return 0;
    for (const id of TOUCH_TFS) { const cs = raw[id]; if (!cs || cs.length < 2 || cs[0].t > t) continue;
      let c = null; for (let i = cs.length - 1; i >= 0; i--) if ((cs[i].ct || cs[i].t) <= t) { c = cs[i]; break; }
      if (c) return sdOf(c.c, vAt(tMid(c))); }
    return 0;
  }
  function jumpCheck(st, key, nowSd, initSd) {   // devolve o lado novo se o preço mudou de lado desde a última volta
    st.sd = st.sd || {}; const r = st.sd[key], prev = r ? r[0] : (initSd || nowSd);
    if (nowSd) st.sd[key] = [nowSd, Date.now()]; else if (!r && prev) st.sd[key] = [prev, Date.now()];
    return prev && nowSd && prev !== nowSd ? nowSd : 0;
  }
  // linhas "sempre": depois de avisar, só voltam a avisar quando o preço se afastar a sério (conforme o timeframe da linha) e já passou um mínimo de tempo
  const lnRearm = (tf) => (/^(1w|1M|3M|6M|1Y)$/.test(tf) ? { pct: 0.015, gap: 864e5 } : tf === '1d' ? { pct: 0.01, gap: 12 * 36e5 } : /^4h/.test(tf) ? { pct: 0.005, gap: 4 * 36e5 } : { pct: 0.005, gap: 36e5 });
  function touchLine(sym, raw, l, A, st, now, out, ak, once) {
    const lc = lowCs(raw); if (!lc) return;
    st.tt = st.tt || {}; const since = st.tt[ak]; st.tt[ak] = now;
    const sides = l.type === 'chan' ? [0, l.off || 0] : [0];
    let hit = null;
    for (const c of sinceCs(lc.cs, since, l.alAt || 0)) {
      for (const off of sides) { const v = lnAt(l, c.t + ((c.ct || c.t) - c.t) / 2)(off); if (v > 0 && c.l <= v && c.h >= v) { hit = { c, v, off }; break; } }
      if (hit) break;
    }
    // salto: de que lado está o preço agora (última vela) e de que lado estava na volta anterior (ou quando o alerta foi criado)
    const lastC = lc.cs[lc.cs.length - 1]; let jump = null;
    sides.forEach((off) => { const vA = (t) => lnAt(l, t)(off), ns = sdOf(lastC.c, vA(tMid(lastC))), j = jumpCheck(st, ak + '|s' + off, ns, once ? sideAt(raw, l.alAt || l.at || 0, vA) : 0);
      if (j && !hit && !jump) jump = { c: lastC, v: vA(tMid(lastC)), off, dir: j }; });
    if (!hit && jump) {   // se alguma vela desde o alerta tocou mesmo no nível (o vigia só não a viu a tempo), é um toque e não um salto
      const late = lc.cs.filter((c) => c.t >= (l.alAt || l.at || 0)).reverse().find((c) => { const v = lnAt(l, tMid(c))(jump.off); return v > 0 && c.l <= v && c.h >= v; });
      hit = late ? (since && (late.ct || late.t) <= since ? null : { c: late, v: lnAt(l, tMid(late))(jump.off), off: jump.off, late: 1 }) : jump; }   // toque já visto numa volta anterior: nada de novo
    const RA = lnRearm(l.home || l.tf);
    if (!hit) { if (!once && st.ta && st.ta[ak + '|w']) { const p = lc.cs[lc.cs.length - 1].c, d = Math.min(...sides.map((off) => { const v = lnAt(l, now)(off); return v > 0 ? Math.abs(p - v) / v : 1; })); if (d > RA.pct) st.ta[ak + '|a'] = 1; } return; }
    if (!hit.dir && !hit.late && !once && st.ta && st.ta[ak + '|w'] && !(st.ta[ak + '|a'] && now - st.ta[ak + '|w'] >= RA.gap)) return;   // "sempre": volta a avisar depois de o preço se afastar a sério e de passar o tempo mínimo
    st.ta = st.ta || {}; st.ta[once ? ak : ak + '|w'] = now; delete st.ta[ak + '|a'];
    if (once) st.ta[ak + '|w'] = now;   // a vigilância geral ("todas as linhas") só volta a avisar depois de o preço se afastar e voltar
    if (st.silent) return;
    const tq = hit.c.t + ((hit.c.ct || hit.c.t) - hit.c.t) / 2, chHi = l.type === 'chan' ? Math.max(lnAt(l, tq)(0), lnAt(l, tq)(l.off || 0)) : null, vNow = lnAt(l, tq)(hit.off);   // teto/chão no momento do toque
    const what = l.hz ? 'o teu alerta de preço' : l.type === 'chan' ? (l.rect ? (vNow === chHi ? 'o topo da tua zona' : 'o fundo da tua zona') : (vNow === chHi ? 'o teto do teu canal' : 'o chão do teu canal')) : 'a tua diagonal';
    const mode = l.tg === true ? 'both' : l.tg === false ? 'app' : 'auto';
    out.push({ kind: 'line', sym, tf: l.home || l.tf, lo: hit.v, hi: hit.v, bd: 0.01, tgL: l.tg, text: `🔔 <b>${esc(sym)} · ${LBL[l.home || l.tf] || l.home || l.tf}</b>\n${hit.dir ? `O preço passou ${hit.dir === 1 ? 'para cima' : 'para baixo'} d${what} em ${fmt(hit.v)} sem lhe tocar (salto — agora a ${fmt(hit.c.c)})` : `O preço tocou ${what} em ${fmt(hit.v)}`}${l.name ? ' · ' + esc(l.name) : ''}.${once ? '\n<i>Alerta de preço: avisa uma vez e sai do gráfico (com o ICT ligado fica roxo a tracejado, só com o ICT). Para voltar a vigiar: ↺ reativar em Disparados.</i>' : ''}`,
      fire: firedRec({ k: once ? ak : ak + '|' + hit.c.t, sym, kind: 'line', id: l.id, alAt: l.alAt || l.at || 0, v: hit.v, t: hit.c.t, tf: l.home || l.tf, ctf: lc.id, name: l.name || '', what, mode, once, jump: hit.dir || 0 }) });
  }
  // alertas de preço (linha horizontal criada com o botão direito no gráfico)
  function priceAlerts(sym, raw, S, A, st, now, out) {
    const ps = ((S.pAlerts || {})[sym] || []).filter((p) => p && p.p > 0); if (!ps.length) return;
    const lc = lowCs(raw); if (!lc) return;
    st.ta = st.ta || {}; st.tt = st.tt || {};
    for (const p of ps) {
      const once = p.rep !== 'always', ak = sym + '|' + p.id + '|' + (p.at || 0);
      if (once && st.ta[ak]) continue;
      const since = st.tt[ak]; st.tt[ak] = now;
      let hit = sinceCs(lc.cs, since, p.at || 0).find((c) => c.l <= p.p && c.h >= p.p), jump = 0;
      { const lastC = lc.cs[lc.cs.length - 1], j = jumpCheck(st, ak + '|s', sdOf(lastC.c, p.p), once ? sideAt(raw, p.at || 0, () => p.p) : 0);
        if (j && !hit) { const late = lc.cs.filter((c) => c.t >= (p.at || 0)).reverse().find((c) => c.l <= p.p && c.h >= p.p); if (late) { if (!(since && (late.ct || late.t) <= since)) { hit = late; jump = -9; } } else { hit = lastC; jump = j; } } }   // -9: toque que o vigia não viu a tempo
      if (!hit) { if (!once && st.ta[ak + '|w'] && Math.abs(lc.cs[lc.cs.length - 1].c - p.p) / p.p > 0.003) delete st.ta[ak + '|w']; continue; }
      if (!jump && !once && st.ta[ak + '|w']) continue;
      if (jump === -9) jump = 0;
      st.ta[once ? ak : ak + '|w'] = now;
      if (st.silent) continue;
      const mode = p.mode || 'both';
      out.push({ kind: 'palert', sym, text: `🔔 <b>${esc(sym)}</b>\n${jump ? `O preço passou ${jump === 1 ? 'para cima' : 'para baixo'} de ${fmt(p.p)} sem lhe tocar (salto — agora a ${fmt(hit.c)})` : `O preço tocou ${fmt(p.p)}`}${p.name ? ' · ' + esc(p.name) : ''}.${once ? '\n<i>Alerta apagado (era só uma vez).</i>' : ''}`,
        fire: firedRec({ k: once ? ak : ak + '|' + hit.t, sym, kind: 'price', id: p.id, alAt: p.at || 0, v: p.p, t: hit.t, ctf: lc.id, name: p.name || '', mode, once, jump }) });
    }
  }
  const hasTouch = (S, sym) => (((S.pAlerts || {})[sym] || []).length > 0) || (((S.lines || {})[sym] || []).some((l) => l.alert));
  function lineAlerts(sym, raw, S, A, st, now, out) {
    // uma linha pode estar em vários timeframes: um só alerta por linha; o fecho fora do canal conta no timeframe mais pequeno marcado (e vigiado)
    // as TUAS linhas e alertas de preço são vigiados em qualquer timeframe (o "vigiar a partir de" só conta para o que a app procura sozinha); se as velas do timeframe da linha não vieram nesta volta, usa as que houver (as mais pequenas)
    const rawTfs = Object.keys(raw || {}).filter((id) => TF_MS[id] && raw[id] && raw[id].length).sort((a, b) => TF_MS[a] - TF_MS[b]);
    const ls = ((S.lines || {})[sym] || []).filter((l) => l.alert && lnLive(l, now)).map((l) => { const t = lnTfs(l).filter((id) => !(A.tfOff && A.tfOff[id])); if (!t.length) return null; const own = t.find((id) => raw[id] && raw[id].length), tf = own || rawTfs[0] || t[0]; return Object.assign({}, l, { tf, home: l.tf, own: !!own }); }).filter(Boolean);
    if (!A.lineOn || !ls.length) return;
    st.ln = st.ln || {};
    for (const l of ls) {
      const cs = raw[l.tf]; if (!cs || !cs.length) continue;
      // alertas de preço (linha horizontal): avisam UMA vez e ficam em espera ("✓ disparou") até apagares o aviso em Disparados (sai a linha) ou a arrastares (alerta novo)
      // diagonais, canais e zonas: ficam no gráfico e voltam a avisar depois de o preço se afastar
      const once = !!l.hz, ak = sym + '|' + l.id + '|' + (l.alAt || l.at || 0);
      const n0 = out.length; if (!(once && st.ta && st.ta[ak])) touchLine(sym, raw, l, A, st, now, out, ak, once);
      // salto + fecho do outro lado na mesma volta: uma só mensagem (a do salto, com a quebra acrescentada)
      const merge = () => { const j = out.findIndex((o, i) => i >= n0 && i < out.length - 1 && o.fire && o.fire.jump); if (j >= 0) { out[j].text += '\n' + out[out.length - 1].text.split('\n').slice(1).join('\n'); out.pop(); } };
      // o fecho do outro lado só conta nas velas do timeframe da própria linha (com velas mais pequenas, um preço a oscilar em cima da linha dava um aviso por vela)
      if (l.type !== 'chan' && !l.hz && l.own) {   // quebra da diagonal: uma vela fecha do outro lado da linha
        const cl = cs.filter((c) => c.ct < now), lc = cl[cl.length - 1]; if (lc) {
          const v = lnAt(l, lc.t + (lc.ct - lc.t) / 2, cs)(0), side = lc.c > v ? 1 : lc.c < v ? -1 : 0, key = sym + '|' + l.id + '|x', rec = st.ln[key];
          if (!rec) st.ln[key] = { side, t: lc.t };
          else if (side && rec.side && side !== rec.side && rec.t !== lc.t) {
            if (!st.silent) out.push({ kind: 'line', sym, text: `📐 <b>${esc(sym)} · ${LBL[l.tf]}</b>\nFechou ${side === 1 ? 'acima' : 'abaixo'} da tua diagonal (${fmt(lc.c)} ${side === 1 ? '>' : '<'} ${fmt(v)}): quebra para ${side === 1 ? 'cima' : 'baixo'}.${l.name ? ' · ' + esc(l.name) : ''}` }); merge();
            rec.side = side; rec.t = lc.t;
          } else if (side) { rec.side = side; rec.t = lc.t; }
        }
      }
      if (l.type === 'chan' && l.own) {   // quebra do canal: fecho de uma vela fora
        const cl = cs.filter((c) => c.ct < now), lc = cl[cl.length - 1]; if (!lc) continue;
        const g = lnAt(l, lc.t + (lc.ct - lc.t) / 2, cs), a = g(0), b = g(l.off || 0), hi = Math.max(a, b), lo = Math.min(a, b);
        const key = sym + '|' + l.id + '|out', side = lc.c > hi ? 1 : lc.c < lo ? -1 : 0, rec = st.ln[key] || (st.ln[key] = { side });
        if (side && side !== rec.side && !st.silent) out.push({ kind: 'line', sym, text: `📐 <b>${esc(sym)} · ${LBL[l.tf]}</b>\nFechou ${side === 1 ? 'acima' : 'abaixo'} do canal (${fmt(lc.c)}): quebra ${side === 1 ? 'para cima' : 'para baixo'}.${l.name ? ' · ' + esc(l.name) : ''}` }); merge();
        rec.side = side;
      }
    }
  }
  // ---------- FVG: contagem da perna (usada no 1.º FVG contrário das posições) ----------
  const FVX_ORDER = ['1M', '1w', '1d', '4hc', '1h', '15m', '5m'];
  const fvgCnt = (d, id, S) => (d && d.ext && d.ext.res && E.fvgCount ? E.fvgCount(d.ext.res, FB && FB.fvgK ? FB.fvgK(id, S) : 0) : null);
  const cntTxt = (id, d, S) => { const c = fvgCnt(d, id, S); if (!c) return null; const up = c.dir === 1; return `${LBL[id]} (${up ? 'sobe' : 'desce'}): perna 🟢 ${up ? c.legF : c.legC} · 🔴 ${up ? c.legC : c.legF}${c.corF + c.corC ? ` · correção 🟢 ${up ? c.corF : c.corC} · 🔴 ${up ? c.corC : c.corF}` : ''}`; };
  // ---------- FVG por setup: ⚡ pronto pela reação (o 🔥 FVG em sintonia é uma marca no título do PRONTO) ----------
  function fvgSuAlerts(sym, dm, S, A, st, now, out) {
    if (!A.fvgrOn || !FB || !FB.fvgSetup) return;
    const seen = new Set();
    for (const su0 of suList(S, A)) {
      const rsv = dm[FB.ZID(dm, su0.zone)] && dm[su0.trig] ? FB.resolveSetup(su0, dm, ctxOf(su0)) : null; if (!rsv) continue;
      const su = Object.assign({}, su0, { zone: rsv.zone, trig: rsv.trig }), k0 = su.zone + '|' + su.trig; if (seen.has(k0)) continue; seen.add(k0);
      const fs = FB.fvgSetup(dm, su, S); if (!fs) continue;
      const up = fs.dir === 1, side = up ? 'LONG' : 'SHORT', Z = LBL[su.zone], G = LBL[su.trig], dz = dm[su.zone], sz = dz.ext.snap;
      const fz = (f) => `${fmt(f.bot0 != null ? f.bot0 : f.bot)}–${fmt(f.top0 != null ? f.top0 : f.top)}`;
      if (fs.react && fs.react.valid && rsv.mode !== 'blocked' && fs.react.age <= 2 && A.fvgrOn) {
        const key = `fr|${sym}|${su.name}|${fs.react.at}`;
        if (!st.seen[key]) { st.seen[key] = now; try { const tc = dm[su.trig].closed, lc = tc[tc.length - 1]; if (lc) pcPush(st, { g: 'fv', su: su.name, dir: fs.dir, ztf: su.zone, tf: su.trig, et: lc.t, e: lc.c, lim: sz.protected, tg: sz.extreme }); } catch (e) {}
          if (!st.silent && !su0._t) out.push({ kind: 'fvgr', sym, tf: su.trig, su: su.name, text: [
          `⚡ <b>Pronto pela reação · ${side} · ${esc(su.name)} · ${esc(sym)}</b>`,
          `TF do Setup: ${Z} em zona de ${up ? 'compra' : 'venda'} (${pct(sz.pullback)}) · o preço tocou o FVG de Entrada ${fz(fs.disc.f)}.`,
          `TF de Entrada: o ${G} criou o 1.º FVG ${up ? 'verde' : 'vermelho'} (${fz(fs.react.f)}) depois de uma série de FVG contra.`,
          `Falta para o PRONTO normal: a quebra de estrutura ${up ? 'para cima' : 'para baixo'} no ${G}. É um sinal antecipado.`,
        ].join('\n') }); }
      }
    }
  }
  // ---------- o preço entra num FVG colado a uma linha tua ----------
  function fvglAlerts(sym, dm, S, A, st, now, out) {
    if (!A.fvglOn) return; const ls = ((S.lines || {})[sym] || []).filter((l) => lnLive(l, now)); if (!ls.length) return;
    const tfs = (A.fvglTfs || A_DEF.fvglTfs).filter((id) => !(A.tfOff && A.tfOff[id])), k = (+A.fvglPct || 0.5) / 100;
    st.fl = st.fl || {}; const cand = [];
    for (const id of tfs) {
      const d = dm[id]; if (!d || !d.ext || !d.ext.res) continue; const price = d.price;
      for (const f of (d.ext.res.fvgs || []).filter((g) => g.filled == null)) {
        const lo = f.bot, hi = f.top; if (!(hi > lo)) continue;
        let hit = null;
        for (const l of ls) {
          const g = lnAt(l, now), vs = l.type === 'chan' ? [[g(0), l], [g(l.off || 0), l]] : [[g(0), l]];
          const hiC = l.type === 'chan' ? Math.max(vs[0][0], vs[1][0]) : null;
          for (const [v] of vs) { if (!(v > 0)) continue; const dist = v >= lo && v <= hi ? 0 : Math.min(Math.abs(v - lo), Math.abs(v - hi)) / v;
            if (dist <= k && (!hit || dist < hit.dist)) hit = { dist, v, l, fem: l.type !== 'chan', what: l.type === 'chan' ? (v === hiC ? 'teto do teu canal' : 'chão do teu canal') : 'tua diagonal' }; }
        }
        if (!hit) continue;
        const key = `fl|${sym}|${id}|${d.closed[f.created] ? d.closed[f.created].t : f.created}`, inside = price >= lo && price <= hi, was = st.fl[key] || {};
        // depois de avisar, só volta a avisar quando o preço se afastar a sério do FVG (o maior de 0,5% do preço ou 1/4 do FVG) e voltar a entrar, e no máximo 1 vez por dia
        const m = Math.max(price * 0.005, (hi - lo) * 0.25), away = price < lo - m || price > hi + m;
        let armed = was.armed != null ? was.armed : !was.in;
        if (away) armed = true;
        const fire = inside && armed && !(was.ft && now - was.ft < 864e5);
        st.fl[key] = { armed: fire ? false : armed, ft: fire ? now : was.ft, in: inside, at: now };
        if (!fire) continue;
        cand.push({ id, f, lo, hi, hit, price });
      }
    }
    // um só aviso por linha: junta os FVG (de vários timeframes) colados à mesma linha nesta volta;
    // e a mesma linha só volta a avisar 12 h depois, ou depois de o preço se afastar dela (> 1%) e voltar
    { const p0 = (Object.values(dm).find((d) => d && d.price > 0) || {}).price;   // em cada volta: se o preço se afastou (> 1%) de uma linha já avisada, essa linha volta a poder avisar
      if (p0) for (const kk in st.fl) if (kk.startsWith(`fln|${sym}|`)) { const w = st.fl[kk]; if (w && w.v > 0 && Math.abs(p0 - w.v) / w.v > 0.01) w.armed = true; } }
    const byLn = new Map();
    for (const c of cand) { const lk = `${c.hit.l.id || ''}|${c.hit.what}`; if (!byLn.has(lk)) byLn.set(lk, []); byLn.get(lk).push(c); }
    for (const [lk, cs] of byLn) {
      const hit = cs.reduce((m, c) => (c.hit.dist < m.dist ? c.hit : m), cs[0].hit), price = cs[0].price, skey = `fln|${sym}|${lk}`, was = st.fl[skey] || {};
      const armed = was.armed != null ? was.armed : true;
      const ok = armed || !was.ft || now - was.ft >= 12 * 36e5;
      if (!ok) { st.fl[skey] = Object.assign({}, was, { at: now }); continue; }
      st.fl[skey] = { armed: false, ft: now, at: now, v: hit.v };
      if (st.silent) continue;
      const tl = lnTfs(hit.l).map((x) => LBL[x]).join('/'), dirs = new Set(cs.map((c) => c.f.dir));
      const zones = new Map();   // mesma zona em vários timeframes → uma linha só
      for (const c of cs) { const zk = `${c.f.dir}|${fmt(c.lo)}|${fmt(c.hi)}`; if (!zones.has(zk)) zones.set(zk, { c, tfs: [] }); zones.get(zk).tfs.push(LBL[c.id]); }
      const zl = [...zones.values()].map(({ c, tfs }) => `FVG ${c.f.dir === 1 ? 'verde (de subida)' : 'vermelho (de descida)'} ${fmt(c.lo)}–${fmt(c.hi)} (${tfs.join(', ')})`);
      const allTf = [...new Set(cs.map((c) => LBL[c.id]))].join(' + ');
      out.push({ kind: 'fvgl', sym, tf: cs.map((x) => x.id).sort((p, q) => (TF_MS[p === '4hc' ? '4h' : p] || 0) - (TF_MS[q === '4hc' ? '4h' : q] || 0))[0], text: [
        `🎯 <b>FVG colado a uma linha tua · ${allTf} · ${esc(sym)}</b>`,
        `O preço (${fmt(price)}) está ${zl.length > 1 ? 'nos' : 'no'} ${zl.join(' e ')}, ${hit.dist === 0 ? (hit.fem ? 'atravessado pela' : 'atravessado pelo') : (hit.fem ? 'colado à' : 'colado ao')} ${hit.what} ${tl} (${fmt(hit.v)}).${hit.l.name ? ' · ' + esc(hit.l.name) : ''}`,
        dirs.size > 1 ? 'FVG dos dois lados na mesma linha: zona de decisão.' : `É a confluência mais forte: ${dirs.has(1) ? 'possível apoio' : 'possível resistência'}.`,
      ].join('\n') });
    }
  }
  // ---------- resultados das empresas: aviso N dias antes (todos os favoritos; a data vem do worker) ----------
  // ---------- padrão ICT (sweep → quebra rápida → FVG) nas tuas linhas/canais/zonas e na estrutura, nos timeframes escolhidos por ativo (Definições → ICT) ----------
  // avisa: padrão formado (um por timeframe, do menor para o maior; os maiores do mesmo sweep vêm como "reforço"), toque no FVG e "falhou"
  const ICT_ORD = ['5m', '15m', '1h', '4h', '1d'];
  // linhas com ICT ligado num ativo sem a tabela ICT: vigia o padrão nessas linhas no 15m (se o ativo é vigiado a partir de 15m ou menos), 1H e 4H
  const ictLnOn = (l) => l.ictOff === false && (!l.type || l.type === 'line' || l.type === 'chan');   // ICT ligado de propósito (as linhas novas nascem assim; as antigas ficaram desligadas)
  // menu novo (S.ictV2): o ICT decide-se por lista — S.ictL[lista] = { m: 'off' | 'lines' | 'full', tfs: velas onde se procura o padrão, st: timeframes da estrutura forte }
  // um ativo em várias listas soma-as; devolve { tfs, st } (st vazio = só as tuas linhas), null = sem ICT, undefined = menu antigo
  function ictPOf(S, sym) {
    if (!S || !S.ictV2) return undefined;
    const IL = S.ictL || {}, tfs = new Set(), st = new Set(), au = {}; let any = false;
    for (const L of S.lists || []) { if (!(L.syms || []).includes(sym)) continue; const c = IL[L.id] || {}, m = c.m || 'lines'; if (m === 'off') continue; any = true;
      (Array.isArray(c.tfs) ? c.tfs : ['1d']).forEach((x) => tfs.add(x)); if (m === 'full') { (Array.isArray(c.st) ? c.st : ['1d', '1w', '1M']).forEach((x) => st.add(x)); Object.keys(c.au || {}).forEach((k) => { if (c.au[k]) au[k] = true; }); } }
    return any && tfs.size ? { tfs: [...tfs], st: [...st], au } : null;   // au: liquidez extra (dia/semana/mês anteriores, killzones) das listas em “linhas + estrutura"
  }
  function ictLineTfs(S, sym) {
    if (!S.ictV2 && (S.ictNo || {})[sym]) return [];
    { const p = ictPOf(S, sym); if (p !== undefined) { if (!p || !((S.lines || {})[sym] || []).some((l) => ictLnOn(l) && lnLive(l, Date.now()))) return []; return ICT_ORD.filter((id) => (p.tfs || []).indexOf(id) >= 0); } }   // ICT desligado na lista do ativo (menu novo)
    if (!((S.lines || {})[sym] || []).some((l) => ictLnOn(l) && lnLive(l, Date.now()))) return [];
    const t = Array.isArray(S.ictLnTfs) ? S.ictLnTfs : ['4h', '1d'];
    return ICT_ORD.filter((id) => t.indexOf(id) >= 0);
  }
  function ictAlerts(sym, raw, dm, S, A, st, now, out) {
    const AM = root.MSS_AMD, IP = ictPOf(S, sym); let cfg = IP !== undefined ? [] : ((S.ictA || {})[sym] || []).filter((id) => ICT_ORD.includes(id) && !(A.tfOff && A.tfOff[id])), lnOnly = false;
    const stF = IP && (IP.st || []).length ? IP.st : null;   // linhas + estrutura forte
    if (stF) cfg = ICT_ORD.filter((id) => (IP.tfs || []).indexOf(id) >= 0);
    else if (!cfg.length && ictLineTfs(S, sym).length) { cfg = ictLineTfs(S, sym).filter((id) => !(A.tfOff && A.tfOff[id])); lnOnly = true; }   // só as tuas linhas com ICT ligado
    if (!AM || !cfg.length) return;
    const lnOnly0 = lnOnly, AU = lnOnly ? {} : IP ? IP.au || {} : S.ictAuto || {}, rec = Array.isArray(S.ictRecent) ? S.ictRecent : ['4h'], now0 = now;
    st.ict = st.ict || {}; const blocks = []; let itf = null;
    const lines = [];
    for (const l of ((S.lines || {})[sym] || []).filter((x) => (lnOnly0 || IP !== undefined ? ictLnOn(x) : !x.ictOff && x.ict !== false))) {
      const t0 = Math.min(l.t1, l.t2), t1 = Math.max(l.t1, l.t2), ext = l.ext !== false, tl = lnTfs(l).map((id) => LBL[id]).join('/');
      const nm = l.type === 'chan' ? (l.rect ? 'a tua zona' : 'o teu canal') : 'a tua linha';
      for (const off of l.type === 'chan' ? [0, l.off || 0] : [0]) lines.push({ ty: `${nm} ${tl}${l.name ? ' · ' + l.name : ''}`, tg: l.tg, id: l.id, name: l.name || '', v: (t) => (t < t0 || (!ext && t > t1) ? NaN : lnAt(l, t)(off)) });
    }
    const fires = [];   // padrões nas TUAS linhas: ficam também na lista "Disparados" da app (aba 🔔 e painel 📋)
    const fireOf = (p, id, what, T) => { const ln = lines.find((x) => String(p.ty).indexOf(x.ty) >= 0); if (!ln) return; fires.push({ k: 'ict|' + sym + '|' + id + '|' + p.dir + '|' + T[p.js].t + '|' + what, sym, kind: 'ict', id: ln.id, alAt: 0, v: p.lvl, t: T[Math.min(T.length - 1, p.jc)].t, tf: id, ctf: id, name: ln.name, what: (what === 'f' ? 'padrão ICT formado' : what === 't' ? 'toque no FVG do padrão ICT' : 'padrão ICT falhou') + ' · ' + (p.dir > 0 ? 'LONG' : 'SHORT') + ' · ' + ln.ty, mode: 'auto', once: false }); };
    let tgL;   // ICT só das tuas linhas: segue a regra das linhas (só na app, salvo 📲 na linha ou na lista)
    const side = (d) => (d > 0 ? 'LONG' : 'SHORT');
    for (const id of ICT_ORD.filter((x) => cfg.includes(x))) {
      const d = dm[id]; if (!d || !d.closed || d.closed.length < 60) continue;
      const T = d.closed, n = T.length, up = AM.UP[id], HT = AU.htf && raw[up] ? raw[up].filter((c) => (c.ct || c.t + TF_MS[up]) < now0) : null;
      const O = { auto: IP !== undefined ? { per: false, pd: !!AU.pd || !!AU.per, pw: !!AU.pw || !!AU.per, pm: !!AU.pm || !!AU.per, kz: !!AU.kz } : { fr: !!AU.fr, htf: !!AU.htf, per: !!AU.per, kz: !!AU.kz, eq: !!AU.eq },
        levels: lnOnly ? [] : stF ? [].concat(...stF.map((sid) => AM.structLevels((k) => dm[k], sid, rec, 'own'))) : AM.structLevels((k) => dm[k], id, rec, ((S.ictMin || {})[sym]) || 'own'), lines };
      if (lnOnly && !lines.length) continue;
      let P; try { P = AM.detect(T, HT, id, FB ? FB.fvgK(id, S) : 0.3, S.amdWin, O); } catch (e) { continue; }
      const recent = (j) => j != null && j >= n - 3;
      for (const p of P) {
        if (p.jc < n - 60) continue;
        const key = sym + '|' + id + '|' + p.dir + '|' + T[p.js].t + '|' + fmt(p.fvgA); let e = st.ict[key];
        const hi = Math.max(p.fvgA, p.fvgB), lo = Math.min(p.fvgA, p.fvgB), far = p.dir > 0 ? lo : hi, tExt = T[p.extI].t;
        const head = (ic, what) => `${ic} <b>ICT ${what} · ${side(p.dir)} · ${sym} · ${LBL[id]}</b>`;
        const rx = p.tgt != null ? Math.abs(p.tgt - (p.dir > 0 ? hi : lo)) / Math.abs((p.dir > 0 ? hi : lo) - p.ext) : null;
        const alvo = p.tgt != null ? `Alvo: ${fmt(p.tgt)} (próxima liquidez do outro lado${rx != null && isFinite(rx) ? ` · rácio ~${rx.toFixed(1).replace('.', ',')}:1 entrando no FVG com o stop no extremo do sweep` : ''})` : 'Alvo: sem alvo à vista (não há liquidez do outro lado neste timeframe)';
        const inval = `Invalida se fechar ${p.dir > 0 ? 'abaixo' : 'acima'} de ${fmt(far)} (fora do FVG) ou passar o extremo do sweep (${fmt(p.ext)}).`;
        // um só aviso por padrão: o toque no FVG (a entrada) — o sweep e a formação já se veem pelos teus alertas de preço nesses níveis
        if (!e) {
          if (!(recent(p.jc) || (p.jt != null && recent(p.jt)))) continue;
          e = st.ict[key] = { s: sym, tf: id, dir: p.dir, tExt, at: now, f: now };
          if (st.silent) { if (p.jt != null) e.t = now; continue; }
        }
        // toque no FVG
        if (!e.t && p.jt != null && p.jt < n) { e.t = now;
          if (recent(p.jt) && !st.silent) { try { const ty = String(p.ty || ''), lv = /a tua linha|o teu canal|a tua zona/.test(ty) ? 4 : /\b(Semanal|Mensal|3M|6M|Anual) \((estrutura|movimento recente)\)/.test(ty) ? 2 : /\bD \((estrutura|movimento recente)\)/.test(ty) ? 3 : 5;   // nível varrido: 4 = tua linha, 2 = Semanal+, 3 = Diário, 5 = outros (cada padrão só num grupo)
            pcPush(st, { g: 'ict', su: 'ICT ' + LBL[id], dir: p.dir, tf: id, et: T[p.jt].t, e: p.dir > 0 ? hi : lo, sl: p.ext, tg: p.tgt, far, lv, lvT: ty.slice(0, 60) }); } catch (e) {} fireOf(p, id, 't', T); if (lnOnly && lines.some((x) => x.tg === true && String(p.ty).indexOf(x.ty) >= 0)) tgL = true; if (!itf) itf = id;
            blocks.push([head('🎯', 'toque no FVG — entrada'), `Sweep: ${p.ty} em ${fmt(p.lvl)} · extremo ${fmt(p.ext)}`, `Quebra rápida em ${fmt(p.brk)} → FVG ${fmt(lo)}–${fmt(hi)}`, `O preço voltou agora ao FVG.`, inval, alvo].join('\n')); } }
        // falhou: depois do toque, fecho além do FVG ou passagem do extremo do sweep
        if (e.t && !e.x && p.jt != null) {
          let jf = null; for (let j = p.jt; j < n; j++) { const c = T[j]; if (p.dir > 0 ? c.c < far || c.l < p.ext : c.c > far || c.h > p.ext) { jf = j; break; } if (p.tgt != null && (p.dir > 0 ? c.h >= p.tgt : c.l <= p.tgt)) { jf = -1; break; } }
          if (jf === -1) e.x = 'alvo';
          else if (jf != null) e.x = now;   // falhou: só fica registado (sem aviso)
        }
      }
    }
    if (!blocks.length) return;
    out.push({ kind: 'ict', sym, tf: itf || cfg[cfg.length - 1], lnIct: lnOnly, tgL, fires: fires.length ? fires : null, text: blocks.length === 1 ? blocks[0] : `🧲 <b>ICT · ${sym}</b> (${blocks.length} avisos)\n\n` + blocks.join('\n\n') });
  }
  function earnAlerts(earn, S, A, st, now) {
    const out = []; if (!A.earnOn || !earn) return out; const days = +A.earnDays || 2;
    for (const sym of S.favs || []) {
      const e = earn[sym]; if (!e || !e.t) continue; const left = (e.t - now) / 864e5; if (left <= 0 || left > days) continue;
      const key = `er|${sym}|${e.t}`; if (st.seen[key]) continue; st.seen[key] = now; if (st.silent) continue;
      const dt = new Date(e.t), dd = `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`, n = Math.ceil(left);
      out.push({ kind: 'earn', sym, text: `📅 <b>Resultados · ${esc(sym)}</b>\nApresenta resultados a ${dd} (${n <= 1 ? 'amanhã' : 'daqui a ' + n + ' dias'}${e.est ? '; data ainda estimada' : ''}). Um salto nesse dia pode atravessar a zona e o limite de uma vez.` });
    }
    return out;
  }
  // monitorização por timeframe (Definições → Monitorização → Por timeframe): Monitorizar e Alertas desligados tiram esse timeframe dos alertas
  const TFK = (id, role) => (id === '4h' && role !== 'trig' ? '4hc' : id);
  function tfOffOf(S, sym) {
    const o = (S && S.monTfs && S.monTfs[sym]) || null, off = {}; if (!o) return null;
    for (const k in o) if (o[k] && (o[k].m === false || o[k].a === false)) off[k] = true;
    return Object.keys(off).length ? off : null;
  }
  // monitorização (Definições): abaixo do timeframe escolhido para o ativo nada é vigiado — setups com gatilho mais baixo, killzones (5m) e listas de timeframes
  function monA(A0, S, sym) {
    let A = A0; const off = tfOffOf(S, sym);
    if (off) {
      A = Object.assign({}, A0, { tfOff: off }); A.setups = Object.assign({}, A0.setups || {});
      (S.setups || []).forEach((x) => { if (off[TFK(x.zone, 'zone')] || off[TFK(x.trig, 'trig')] || (ctxOf(x) && off[TFK(ctxOf(x), 'ctx')])) A.setups[x.name] = false; });
      ['nearTfs', 'brkTfs', 'smaTfs', 'revTfs'].forEach((k) => { if (Array.isArray(A0[k])) A[k] = A0[k].filter((id) => !off[id]); });
      if (off['1d']) A.emaOn = false;
    }
    const SY = root.MSS_SYNTH; if (!SY || !SY.monOf) return A;
    const minMs = TF_MS[SY.monOf(S, sym)] || 0; if (minMs <= TF_MS['5m']) return A;
    const B = Object.assign({}, A), ok = (id) => (TF_MS[id] || 0) >= minMs;
    B.setups = Object.assign({}, A.setups || {});
    (S.setups || []).forEach((x) => { if (!ok(x.trig)) B.setups[x.name] = false; });
    B.kzOn = false;
    ['nearTfs', 'brkTfs', 'smaTfs', 'revTfs'].forEach((k) => { if (Array.isArray(A[k])) B[k] = A[k].filter(ok); });
    B.lineMinMs = minMs;
    return B;
  }
  // tudo ligado (para a app): os números e timeframes continuam a ser os dos Ajustes
  function allOn(o, S) {
    o = Object.assign({}, o); o.setups = Object.assign({}, o.setups); (S.setups || []).forEach((x) => { if (x.on) o.setups[x.name] = true; });
    ['setupOn', 'confOn', 'fvgOn', 'kzOn', 'weekOn', 'monthOn', 'nearOn', 'smaOn', 'tgtOn', 'lineOn', 'brkOn', 'emaOn', 'fvglOn', 'fvgrOn', 'revOn'].forEach((k) => { o[k] = true; });
    return o;
  }
  // este aviso vai também para o Telegram? (as caixas de Alertas → Por ativo / por lista)
  function tgOf(A, m) {
    const su = (n) => A.setupOn && (!n || (A.setups || {})[n] !== false);
    switch (m.kind) {
      case 'setup': return su(m.su);   // o 🔥 FVG em sintonia é uma marca no título do PRONTO
      case 'conf': return su(m.su) && A.confOn !== false;
      case 'fvg': case 'invalid': return !!A.fvgOn;
      case 'kz': return !!A.kzOn; case 'week': return !!A.weekOn; case 'day': return !!A.dayOn; case 'month': return !!A.monthOn;
      case 'brk': return !!A.brkOn; case 'ema': return !!A.emaOn; case 'near': return !!A.nearOn; case 'sma': return !!A.smaOn;
      case 'tgt': return !!A.tgtOn; case 'rev': return !!A.revOn;
      case 'fvgl': return !!A.fvglOn; case 'fvgr': return !!A.fvgrOn;
      case 'pos': return A.posTg !== false;   // avisos das posições abertas (📌 Trades)
      case 'line': case 'palert': return m.tgL != null ? !!m.tgL : !!A.lnTgOn;
      case 'ict': { const p = A.per && A.per[m.sym]; if (p && p.ict != null) return !!p.ict || m.tgL === true; }   // menu novo: a caixa 📲 ICT da lista (ou 📲 na própria linha)
        return m.lnIct ? (m.tgL != null ? !!m.tgL : !!A.lnTgOn) : true;   // tabela ICT do ativo: Telegram como antes; só linhas: como as linhas   // linhas/alertas de preço: só na app, salvo 📲 na linha ou a caixa do ativo/lista
      default: return true;   // ICT (tabela própria), resultados
    }
  }
  // ---------- 🧪 TESTES: trades de teste daqui para a frente (só regista; não avisa no Telegram) ----------
  // cada sinal abre trades virtuais com regras fixas; o vigia fecha-as sozinho e grava tudo na conta (meta/tests) para a aba Testes da app
  const TX_COST = 0.001;   // custo por trade (comissão + spread, ida e volta): 0,1% do preço
  const r6 = (x) => (x == null || !isFinite(x) ? null : +(+x).toPrecision(7));
  const pcPush = (st, o) => { if (st._pc && !st.silent) st._pc.push(o); };
  function txOpen(TX, sym, o, code, x, now) {
    if (String(sym).includes('/') && !/^(L1|C1)/.test(code)) return;   // rácios: só as tuas linhas e canais (as outras estratégias não fazem sentido num rácio)
    const k = sym + '|' + code + '|' + (o.su || '');
    if (TX.open.some((t) => t.k === k)) return;   // uma trade aberta de cada vez por ativo, estratégia e setup
    const ref = o.sl != null ? o.sl : o.lim;
    if (!(o.e > 0) || ref == null || !(ref > 0)) return;
    const risk = Math.abs(o.e - ref); if (!(risk > o.e * 0.0005) || risk > o.e * 0.6) return;   // stop colado ou absurdo: não conta
    if (o.dir === 1 ? ref >= o.e : ref <= o.e) return;
    let tg = o.tg; if (tg != null && (o.dir === 1 ? tg <= o.e : tg >= o.e)) tg = null;
    TX.open.push({ k, g: o.g, s: code, x, sym, su: o.su || '', dir: o.dir, tf: o.tf, z: o.ztf || null, et: o.et, e: r6(o.e), sl: o.sl != null ? r6(o.sl) : null, lim: o.lim != null ? r6(o.lim) : null, tg: 'AHMCDEX'.includes(x) && tg != null ? r6(tg) : null, rk: r6(risk), far: o.far != null ? r6(o.far) : null, km: o.km || undefined, ln: o.ln || null, ma: o.ma || null, lvT: o.lvT || undefined, at: now, last: o.et });
    TX.dirty = true;
  }
  function txClose(TX, t, xt, xp, why) {
    const rr = (p) => (t.dir * (p - t.e)) / t.rk, r = (t.half != null ? 0.5 * rr(t.half) + 0.5 * rr(xp) : rr(xp)) - (t.e * TX_COST) / t.rk;
    TX.open = TX.open.filter((o) => o !== t);
    const d = Object.assign({}, t, { xt, xp: r6(xp), why, r: +r.toFixed(3) }); delete d.k; delete d.last; delete d.at;
    (TX.newDone = TX.newDone || []).unshift(d); TX.dirty = true;   // as fechadas vão para meta/tests (só se lê/grava esse documento quando fecha uma trade)
  }
  // nível de estrutura mais perto no sentido da trade (alvo das linhas e da SMA 200)
  function txTarget(d, dir, e) { const sn = d && d.ext && d.ext.snap; if (!sn || !sn.trend) return null; const c = [sn.extreme, sn.protected, sn.rangeHi, sn.rangeLo].filter((v) => v > 0 && (dir === 1 ? v > e * 1.001 : v < e * 0.999)); if (!c.length) return null; return dir === 1 ? Math.min(...c) : Math.max(...c); }
  // RSI 14 e divergências como na app (pontos no próprio RSI, n velas de cada lado, linha limpa, 5 a 60 velas) — só velas fechadas
  function rsiArr(cs, len) { len = len || 14; const out = new Array(cs.length).fill(null); let g = 0, l = 0; for (let i = 1; i < cs.length; i++) { const ch = cs[i].c - cs[i - 1].c, up = Math.max(ch, 0), dn = Math.max(-ch, 0); if (i <= len) { g += up; l += dn; if (i === len) { g /= len; l /= len; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } else { g = (g * (len - 1) + up) / len; l = (l * (len - 1) + dn) / len; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } return out; }
  function divsOf(d, S) {
    if (!d || !d.closed || d.closed.length < 40) return [];
    if (d._dv && d._dvN === d.closed.length) return d._dv;
    const cl = d.closed, r = rsiArr(cl), n = cl.length, P = Math.max(2, +(S && S.divPivot) || 5), out = [];
    const isPiv = (i, lo) => { if (r[i] == null || i - P < 0 || i + P >= n) return false; for (let k = 1; k <= P; k++) { const x = r[i - k], y = r[i + k]; if (x == null || y == null) return false; if (lo ? (x < r[i] || y < r[i]) : (x > r[i] || y > r[i])) return false; } return true; };
    for (const lo of [true, false]) {
      const piv = []; for (let i = P; i < n - P; i++) if (isPiv(i, lo)) piv.push(i);
      for (let k = 1; k < piv.length; k++) {
        const a = piv[k - 1], b = piv[k], dist = b - a; if (dist < 5 || dist > 60) continue;
        const ra = r[a], rb = r[b], pa = lo ? cl[a].l : cl[a].h, pb = lo ? cl[b].l : cl[b].h;
        if (!(lo ? rb > ra && pb < pa : rb < ra && pb > pa)) continue;
        let clean = true; for (let j = a + 1; j < b && clean; j++) { const line = ra + ((rb - ra) * (j - a)) / dist; if (r[j] == null || (lo ? r[j] < line - 0.01 : r[j] > line + 0.01)) clean = false; }
        if (!clean) continue;
        let live = k === piv.length - 1; if (live) for (let j = b + 1; j < n; j++) if (lo ? cl[j].l < pb : cl[j].h > pb) { live = false; break; }
        out.push({ dir: lo ? 1 : -1, b, pb, conf: b + P, live });
      }
    }
    d._dv = out; d._dvN = n; return out;
  }
  // gaps como na aba Gaps da app: Diário = buraco entre pavios (≥ 0,1%), Semanal = entre corpos (≥ 3%, expira em 312 velas); deixa de contar com 75% preenchido
  const GAP_K = { '1d': { min: 0.001, wick: true, exp: 0 }, '1w': { min: 0.03, wick: false, exp: 312 } };
  function gapsOpen(cl, id) { const K = GAP_K[id], open = []; if (!cl || cl.length < 3) return open; const hi = (c) => (K.wick ? c.h : Math.max(c.o, c.c)), lo = (c) => (K.wick ? c.l : Math.min(c.o, c.c));
    for (let i = 1; i < cl.length; i++) { const c = cl[i];
      for (let k = open.length - 1; k >= 0; k--) { const g = open[k]; if (K.exp && i - g.i >= K.exp) { open.splice(k, 1); continue; } const fill = g.near + (g.far - g.near) * 0.75; if (g.dir === 1 ? c.l <= fill : c.h >= fill) open.splice(k, 1); }
      const p = cl[i - 1]; if (lo(c) > hi(p) * (1 + K.min)) open.push({ dir: 1, near: lo(c), far: hi(p), i, t: c.t }); else if (hi(c) < lo(p) * (1 - K.min)) open.push({ dir: -1, near: hi(c), far: lo(p), i, t: c.t }); }
    return open; }
  const isCr = (s) => !String(s).includes('/') && /(USDT|USDC|BUSD|FDUSD)$/.test(s);
  const isEqS = (s) => !!s && !String(s).includes('/') && !isCr(s) && !/=F$|1!$|=X$|^\^|\.D$/.test(s) && !/^(TOTAL|TOTAL\d|BTC\.D|STABLE\.D)$/i.test(s);
  const MKT_EQ = ['ES=F', '^GSPC', 'SPY'];
  function mktDir(TX, sym) { const M = TX.mkt || {}; if (isCr(sym) && sym !== 'BTCUSDT') return M.BTCUSDT || 0; if (isEqS(sym)) { for (const x of MKT_EQ) if (M[x]) return M[x]; } return 0; }
  const keltOf = (cl) => { const m = emaLast(cl.map((c) => c.c), 20), a = atrLast(cl, 10); return m && a ? { m, a } : null; };
  const smaAt = (cl, i) => { if (i < 199) return null; let s = 0; for (let j = i - 199; j <= i; j++) s += cl[j].c; return s / 200; };
  function paperAsset(sym, raw, dm, S, A, st, now) {
    const TX = st.tx; if (!TX) return;
    // tendência do Diário do Bitcoin e do S&P 500 (para o filtro "mercado a favor"), guardada quando estes ativos são analisados
    if (sym === 'BTCUSDT' || MKT_EQ.includes(sym)) { const tr = (dm['1d'] && dm['1d'].ext && dm['1d'].ext.snap.trend) || 0; TX.mkt = TX.mkt || {}; if (TX.mkt[sym] !== tr) { TX.mkt[sym] = tr; TX.dirty = true; } }
    const clOf = (id) => (dm[id] && dm[id].closed) || (raw[id] ? raw[id].filter((c) => c.ct < now) : null);
    // ---- 1) fechar as trades abertas deste ativo ----
    for (const t of TX.open.filter((o) => o.sym === sym)) {
      const cl = clOf(t.tf); if (!cl || !cl.length) continue;
      const ex = [];   // [tempo, preço, motivo, prioridade]
      for (const c of cl) {
        if (c.t <= t.last || c.t <= t.et) continue;
        const L = t.dir === 1;
        if (t.x === 'E' && t.z && c.t >= t.et + 10 * (TF_MS[t.z] || 864e5)) { ex.push([c.t, c.c, 'tempo máximo (10 velas do TF do Setup)', 2]); break; }
        if (t.x === 'C' && t.half == null && t.tg != null && !(L ? c.l <= (t.sl != null ? t.sl : -Infinity) : c.h >= (t.sl != null ? t.sl : Infinity)) && (L ? c.h >= t.tg : c.l <= t.tg)) { t.half = r6(L ? Math.max(t.tg, c.o) : Math.min(t.tg, c.o)); t.halfT = c.t; TX.dirty = true; continue; }
        const hitS = t.sl != null && (t.x !== 'B' || t.g === 'ict' || t.g === 'eq' || t.g === 'fvf') && (L ? c.l <= t.sl : c.h >= t.sl);   // na saída B das linhas e da SMA 200 manda o fecho do outro lado (o pavio não conta)
        const hitT = t.tg != null && t.x !== 'C' && (L ? c.h >= t.tg : c.l <= t.tg);
        if (hitS) { ex.push([c.t, L ? Math.min(t.sl, c.o) : Math.max(t.sl, c.o), hitT ? 'stop (stop e alvo na mesma vela)' : t.be ? 'stop na entrada (depois de +1 R)' : 'stop', 0]); break; }
        if (hitT) { ex.push([c.t, L ? Math.max(t.tg, c.o) : Math.min(t.tg, c.o), 'alvo', 1]); break; }
        if (t.x === 'H' && t.lim != null && (L ? c.c < t.lim : c.c > t.lim)) { ex.push([c.t, c.c, 'fecho além do limite (stop duro)', 0]); break; }
        if (t.x === 'D' && !t.be && (L ? c.h >= t.e + t.rk : c.l <= t.e - t.rk)) { t.be = 1; t.sl = t.e; TX.dirty = true; }   // +1 R a favor: o stop passa para a entrada (vale a partir da vela seguinte)
        if (t.x === 'B' && t.g === 'gap' && t.far != null && (L ? c.c < t.far : c.c > t.far)) { ex.push([c.t, c.c, 'fechou além do gap', 0]); break; }
        if (t.x === 'B' && t.g === 'fvf' && t.far != null && (L ? c.c < t.far : c.c > t.far)) { ex.push([c.t, c.c, 'fechou além do FVG do TF do Setup', 0]); break; }
        if (t.x === 'B' && t.g === 'eq' && t.far != null && (L ? c.c < t.far : c.c > t.far)) { ex.push([c.t, c.c, 'fechou de volta para lá do nível varrido', 0]); break; }
        if (t.x === 'B' && t.g === 'ob' && t.far != null && (L ? c.c < t.far : c.c > t.far)) { ex.push([c.t, c.c, 'fechou além do order block', 0]); break; }
        if (t.x === 'B' && t.km) { const i = cl.indexOf(c), k = i > 25 ? keltOf(cl.slice(0, i + 1)) : null; if (k && (L ? c.c < k.m : c.c > k.m)) { ex.push([c.t, c.c, 'fechou do outro lado do meio do Keltner', 0]); break; } }
        if (t.x === 'B' && t.g === 'ict' && t.far != null && (L ? c.c < t.far : c.c > t.far)) { ex.push([c.t, c.c, 'fechou fora do FVG', 0]); break; }
        if (t.x === 'B' && t.ln) { const cs = raw[t.ln.tf] || cl, v = lnAt(t.ln, c.t + (c.ct - c.t) / 2, cs)(t.ln.o || 0); if (v > 0 && (L ? c.c < v : c.c > v)) { ex.push([c.t, c.c, 'fechou do outro lado da linha', 0]); break; } }
        if (t.x === 'B' && t.g === 'ema') { const i = cl.indexOf(c); if (i > 22) { const v = cl.slice(0, i + 1).map((q) => q.c), e8 = emaArr(v, 8), e21 = emaArr(v, 21); if (Math.sign(e8[i] - e21[i]) === -t.dir) { ex.push([c.t, c.c, 'cruzamento contrário da EMA 8/21', 0]); break; } } }
        if (t.x === 'B' && t.ma) { const i = cl.indexOf(c), m = smaAt(cl, i); if (m && (L ? c.c < m : c.c > m)) { ex.push([c.t, c.c, 'fechou do outro lado da SMA 200', 0]); break; } }
      }
      // saídas pela estrutura (setups e ⚡ FVG): a quebra confirmada do limite do TF do Setup (A e B) e a quebra contra no TF de Entrada (B)
      if (t.g === 'su' || t.g === 'fv' || t.g === 'div' || t.g === 'ema' || t.g === 'rev' || t.g === 'rsi' || t.g === 'ob' || t.g === 'fib' || t.g === 'fvf' || t.g === 'eq') {
        const dz = t.z && dm[t.z], zs = dz && dz.ext && dz.ext.snap;
        if (t.x !== 'H' && zs && zs.trend && zs.trend !== t.dir && zs.lastBreak && zs.lastBreak.dir === -t.dir) { const c = dz.closed[Math.min(dz.closed.length - 1, zs.lastBreak.conf != null ? zs.lastBreak.conf : zs.lastBreak.i)]; if (c && c.t > t.et) ex.push([c.t, c.c, 'quebra confirmada do limite (TF do Setup)', 0]); }
        if ((t.x === 'B' || (t.x === 'C' && t.half != null)) && t.g !== 'ema' && t.g !== 'ob' && t.g !== 'fvf' && t.g !== 'eq') { const dt = dm[t.tf], ts = dt && dt.int && dt.int.snap, lb = ts && ts.lastBreak; if (lb && lb.dir === -t.dir) { const c = dt.closed[Math.min(dt.closed.length - 1, lb.conf != null ? lb.conf : lb.i)]; if (c && c.t > t.et && c.t > (t.halfT || 0)) ex.push([c.t, c.c, t.x === 'C' ? 'resto: quebra contra no TF de Entrada' : 'quebra contra no TF de Entrada', 1]); } }
      }
      if (ex.length) { ex.sort((a, b) => a[0] - b[0] || a[3] - b[3]); txClose(TX, t, ex[0][0], ex[0][1], ex[0][2]); }
      else { const lc = cl[cl.length - 1]; if (lc && lc.t > t.last) t.last = lc.t; }   // só na memória: não obriga a gravar
    }
    if (st.silent) return;
    const seen = (k) => { if (TX.seen[k]) return true; TX.seen[k] = now; TX.dirty = true; return false; };
    // ---- 2) sinais apanhados nesta volta (Pronto, ⚡ pela reação, ICT) ----
    for (const o of st._pc || []) {
      if (o.g === 'su') {
        if (seen('su|' + sym + '|' + o.su + '|' + o.et + '|' + o.dir)) continue;
        const F = o.f || {}, V = [['S1', true], ['S2', F.fvg], ['S3', F.ctx], ['S4', F.ctx && F.clear], ['S5', F.deep], ['S6', F.line], ['S8', F.str === false], ['S9', F.dv], ['S10', F.vis === 1], ['S11', F.vis >= 2], ['S12', F.noEarn], ['S13', F.mkt], ['S14', F.rs], ['S15', F.room], ['X1', F.dec]];
        V.forEach(([c, ok]) => { if (!ok) return; txOpen(TX, sym, o, c + 'A', 'A', now); txOpen(TX, sym, o, c + 'B', 'B', now); });
        if (isCr(sym) && o.et) { try { const sc = sessionsCfg(S), h = nyParts(o.et).h, kz = [sc.londres, sc.ny].some((w) => w && inSess(h, w)), zc = kz ? 'Z1' : 'Z2'; txOpen(TX, sym, o, zc + 'A', 'A', now); txOpen(TX, sym, o, zc + 'B', 'B', now); } catch (e) {} }
        txOpen(TX, sym, o, 'S1H', 'H', now); txOpen(TX, sym, o, 'S1C', 'C', now); txOpen(TX, sym, o, 'S1D', 'D', now); txOpen(TX, sym, o, 'S1E', 'E', now);
      } else if (o.g === 'fv') {
        if (seen('fv|' + sym + '|' + o.su + '|' + o.et + '|' + o.dir)) continue;
        txOpen(TX, sym, o, 'F1A', 'A', now); txOpen(TX, sym, o, 'F1B', 'B', now);
      } else if (o.g === 'ict') {
        if (seen('ict|' + sym + '|' + o.su + '|' + o.et + '|' + o.dir + '|' + o.e)) continue;
        txOpen(TX, sym, o, 'I1A', 'A', now); txOpen(TX, sym, o, 'I1B', 'B', now);
        if (o.lv) { txOpen(TX, sym, o, 'I' + o.lv + 'A', 'A', now); txOpen(TX, sym, o, 'I' + o.lv + 'B', 'B', now); }
      }
    }
    // ---- 3) S7: entrada direta aos 61,8% da correção do TF do Setup (sem esperar a quebra) ----
    try {
      const done7 = new Set();
      for (const su0 of suList(S, A)) {
        const rsv = dm[su0.zone] && dm[su0.trig] && FB && FB.resolveSetup ? FB.resolveSetup(su0, dm, ctxOf(su0)) : null;
        if (!rsv || !['with', 'counter', 'rev'].includes(rsv.mode)) continue;
        const dz = dm[rsv.zone], dt = dm[rsv.trig], z = dz && dz.ext && dz.ext.snap; if (!z || !z.trend || z.trend !== rsv.dir || !dt || !dt.closed.length) continue;
        if (!(z.pullback >= 61.8 && z.pullback <= 100) || !z.levels || !(z.levels[618] > 0)) continue;
        const k7 = rsv.zone + '|' + rsv.trig + '|' + rsv.dir; if (done7.has(k7)) continue; done7.add(k7);
        const lv = z.levels[618], tc = dt.closed, last3 = tc.slice(-3), hit = last3.find((c) => (rsv.dir === 1 ? c.l <= lv : c.h >= lv));
        if (!hit || hit.ct < now - (TF_MS[rsv.trig] || 36e5) - 2 * 36e5) continue;
        const legT = dz.closed[z.extI] ? dz.closed[z.extI].t : 0;
        if (seen('s7|' + sym + '|' + su0.name + '|' + legT + '|' + rsv.dir)) continue;
        txOpen(TX, sym, { g: 'su', su: su0.name, dir: rsv.dir, ztf: rsv.zone, tf: rsv.trig, et: hit.t, e: lv, lim: z.protected, tg: z.extreme }, 'S7A', 'A', now);
      }
    } catch (e) {}
    // ---- 4) as tuas linhas: toque com reação (a linha tem de existir antes do sinal; a posição fica fotografada na entrada) ----
    try {
      for (const l of ((S.lines || {})[sym] || []).filter((x) => x && x.id && lnLive(x, now) && x.p1 > 0 && x.p2 > 0)) {
        if (!TX.lnSeen[l.id]) { TX.lnSeen[l.id] = now; TX.dirty = true; continue; }
        const tf = l.tf && raw[l.tf] ? l.tf : null; if (!tf) continue;
        const cs = raw[tf], cl = cs.filter((c) => c.ct < now), n = cl.length; if (n < 3) continue;
        const c = cl[n - 1], p = cl[n - 2]; if (c.t <= TX.lnSeen[l.id] || c.ct < now - (TF_MS[tf] || 864e5) - 2 * 36e5) continue;
        const offs = l.type === 'chan' ? [0, l.off || 0] : [0], mid = (x) => x.t + (x.ct - x.t) / 2;
        const nmL = l.type === 'chan' ? (l.rect ? 'zona' : 'canal') : l.hz ? 'linha horizontal' : 'diagonal';
        for (const off of offs) {
          const g = (x) => lnAt(l, mid(x), cs)(off), v = g(c), vp = g(p); if (!(v > 0) || !(vp > 0)) continue;
          const dir = p.c > vp && c.l <= v && c.c > v ? 1 : p.c < vp && c.h >= v && c.c < v ? -1 : 0; if (!dir) continue;
          if (seen('ln|' + sym + '|' + l.id + '|' + off + '|' + c.t)) continue;
          let tg = null; if (l.type === 'chan') { const o2 = off ? 0 : l.off || 0, v2 = lnAt(l, mid(c), cs)(o2); if (dir === 1 ? v2 > c.c : v2 < c.c) tg = v2; }
          if (tg == null) tg = txTarget(dm[tf], dir, c.c);
          const o = { g: 'ln', su: nmL + ' ' + (LBL[tf] || tf) + (l.name ? ' · ' + l.name : ''), dir, tf, et: c.t, e: c.c, sl: dir === 1 ? c.l : c.h, tg, ln: { tf, type: l.type, t1: l.t1, p1: l.p1, t2: l.t2, p2: l.p2, o: off } };
          txOpen(TX, sym, Object.assign({}, o, { su: o.su + '|' + l.id + '|' + off }), 'L1A', 'A', now); txOpen(TX, sym, Object.assign({}, o, { su: o.su + '|' + l.id + '|' + off }), 'L1B', 'B', now);
          // C1 (só rácios): o canal/zona teu é a base; a estrutura do timeframe da linha só tem de não estar contra; alvo = o outro lado do canal
          if (isRatio(sym) && l.type === 'chan') { const ts = dm[tf] && dm[tf].ext && dm[tf].ext.snap; const o2 = off ? 0 : l.off || 0, v2 = lnAt(l, mid(c), cs)(o2);
            if ((!ts || ts.trend !== -dir) && (dir === 1 ? v2 > c.c : v2 < c.c)) { const oc = Object.assign({}, o, { g: 'rat', tg: v2, su: o.su + '|' + l.id + '|' + off }); txOpen(TX, sym, oc, 'C1A', 'A', now); txOpen(TX, sym, oc, 'C1B', 'B', now); } }
        }
      }
    } catch (e) {}
    // ---- 6) por setup ligado: divergência ⭐ em zona (D1) e toque no Keltner ±3 ATR em zona com reação (K1), no TF do Setup ----
    try {
      const doneZ = new Set();
      for (const su0 of suList(S, A)) {
        const rsv = dm[su0.zone] && dm[su0.trig] && FB && FB.resolveSetup ? FB.resolveSetup(su0, dm, ctxOf(su0)) : null;
        if (!rsv || !['with', 'counter', 'rev'].includes(rsv.mode)) continue;
        const dz = dm[rsv.zone], z = dz && dz.ext && dz.ext.snap; if (!z || !z.trend || z.trend !== rsv.dir || !(z.pullback >= 50 && z.pullback <= 100)) continue;
        const kz = rsv.zone + '|' + rsv.trig + '|' + rsv.dir; if (doneZ.has(kz)) continue; doneZ.add(kz);
        const cl = dz.closed, n = cl.length, last = cl[n - 1]; if (!last || last.ct < now - (TF_MS[rsv.zone] || 864e5) - 2 * 36e5) continue;
        const v = divsOf(dz, S).filter((x) => x.live && x.dir === rsv.dir && x.conf >= n - 2 && x.conf <= n - 1).pop();
        if (v && !seen('d1|' + sym + '|' + su0.name + '|' + cl[v.b].t + '|' + v.dir)) {
          const c = cl[v.conf] || last, o = { g: 'div', su: su0.name, dir: rsv.dir, ztf: rsv.zone, tf: rsv.trig, et: c.t, e: c.c, sl: v.pb, lim: z.protected, tg: z.extreme };
          txOpen(TX, sym, o, 'D1A', 'A', now); txOpen(TX, sym, o, 'D1B', 'B', now);
        }
        const k = keltOf(cl.slice(0, n - 1)), kNow = keltOf(cl);
        if (k && kNow) { const lo = k.m - 3 * k.a, hi = k.m + 3 * k.a, d0 = rsv.dir;
          const hit = d0 === 1 ? last.l <= lo && last.c > lo : last.h >= hi && last.c < hi;
          if (hit && !seen('k1|' + sym + '|' + su0.name + '|' + last.t + '|' + d0)) {
            const o = { g: 'kc', su: su0.name, dir: d0, ztf: rsv.zone, tf: rsv.zone, et: last.t, e: last.c, sl: d0 === 1 ? last.l : last.h };
            txOpen(TX, sym, Object.assign({}, o, { tg: d0 === 1 ? kNow.m + 3 * kNow.a : kNow.m - 3 * kNow.a }), 'K1A', 'A', now);
            txOpen(TX, sym, Object.assign({}, o, { tg: kNow.m }), 'K1M', 'M', now);
          } }
        // K2: em zona no TF do Setup, o TF de Entrada já virou a favor e o preço volta ao meio do Keltner (EMA 20) e segura
        const dt2 = dm[rsv.trig], ct2 = dt2 && dt2.closed, m2 = ct2 ? ct2.length : 0;
        if (m2 > 30 && dt2.int && dt2.int.snap && dt2.int.snap.trend === rsv.dir) { const lt = ct2[m2 - 1], pv = ct2[m2 - 2], kt = keltOf(ct2), kp = keltOf(ct2.slice(0, m2 - 1)), d2 = rsv.dir;
          if (kt && kp && lt.ct >= now - (TF_MS[rsv.trig] || 36e5) - 2 * 36e5 && (d2 === 1 ? lt.l <= kt.m && lt.c > kt.m && pv.c > kp.m : lt.h >= kt.m && lt.c < kt.m && pv.c < kp.m) && !seen('k2|' + sym + '|' + su0.name + '|' + lt.t + '|' + d2)) {
            const o = { g: 'kc', su: su0.name, dir: d2, ztf: rsv.zone, tf: rsv.trig, et: lt.t, e: lt.c, sl: d2 === 1 ? lt.l : lt.h, lim: z.protected, tg: z.extreme, km: 1 };
            txOpen(TX, sym, o, 'K2A', 'A', now); txOpen(TX, sym, o, 'K2B', 'B', now); } }
        // O1: em zona (50–100%), o preço toca um order block por mitigar do TF do Setup e fecha de volta a favor (no TF de Entrada)
        if (m2 > 2 && dz.obs && dz.obs.length) { const lt = ct2[m2 - 1], d3 = rsv.dir, l50 = z.levels && z.levels[50];
          const ob = dz.obs.filter((b) => b.dir === d3 && (d3 === 1 ? lt.l <= b.top && lt.l >= b.bot - (b.top - b.bot) && lt.c > b.top && (!l50 || b.top <= l50) : lt.h >= b.bot && lt.h <= b.top + (b.top - b.bot) && lt.c < b.bot && (!l50 || b.bot >= l50))).sort((a, b) => (d3 === 1 ? b.top - a.top : a.bot - b.bot))[0];
          if (ob && lt.ct >= now - (TF_MS[rsv.trig] || 36e5) - 2 * 36e5 && !seen('o1|' + sym + '|' + su0.name + '|' + ob.t + '|' + d3)) {
            const o = { g: 'ob', su: su0.name, dir: d3, ztf: rsv.zone, tf: rsv.trig, et: lt.t, e: lt.c, sl: d3 === 1 ? ob.bot : ob.top, far: d3 === 1 ? ob.bot : ob.top, lim: z.protected, tg: z.extreme };
            txOpen(TX, sym, o, 'O1A', 'A', now); txOpen(TX, sym, o, 'O1B', 'B', now); } }
        // ---- estratégias novas (dez/26): Fibonacci (Fb1–Fb3), FVG dentro de FVG (F2), topos/fundos iguais varridos (T1), breaker (O2) ----
        try { if (m2 > 30 && z.levels && z.levels[618] > 0 && z.levels[786] > 0 && z.levels[50] > 0) {
          const lt = ct2[m2 - 1], d4 = rsv.dir, fresh = lt.ct >= now - (TF_MS[rsv.trig] || 36e5) - 2 * 36e5, L4 = d4 === 1;
          const l50 = z.levels[50], l618 = z.levels[618], l786 = z.levels[786], zLo = Math.min(l618, l786), zHi = Math.max(l618, l786);
          const lg = !!z.logScale && l50 > 0 && l618 > 0, Fz = lg ? Math.log : (x) => x, FI = lg ? Math.exp : (x) => x, D = (Fz(l50) - Fz(l618)) / 0.118, Fe = Fz(l50) + 0.5 * D, lvF = (f) => FI(Fe - f * D);
          const legT = dz.closed[z.extI] ? dz.closed[z.extI].t : 0, base = { su: su0.name, dir: d4, ztf: rsv.zone, tf: rsv.trig, et: lt.t, e: lt.c, lim: z.protected };
          const inB = (top, bot) => top >= zLo && bot <= zHi;   // toca a banda 61,8–78,6%
          // Fb1: o preço chega à zona ótima (61,8–78,6%) do TF do Setup e uma vela do TF de Entrada fecha a favor (vela a favor, acima/abaixo dos 78,6%)
          if (fresh && (L4 ? lt.l <= l618 && lt.l > z.protected && lt.c > lt.o && lt.c > l786 : lt.h >= l618 && lt.h < z.protected && lt.c < lt.o && lt.c < l786) && !seen('fb|' + sym + '|' + su0.name + '|' + legT + '|' + d4)) {
            const ext127 = lvF(-0.272), oA = Object.assign({ g: 'fib', sl: z.protected, tg: z.extreme }, base), oX = Object.assign({}, oA, { tg: ext127 });
            const op = (c) => { txOpen(TX, sym, oA, c + 'A', 'A', now); txOpen(TX, sym, oX, c + 'X', 'X', now); };
            op('Fb1');
            // Fb2: um alvo de extensão (−0,236 / −0,618 / −1) da perna contrária do timeframe de baixo cai na zona ótima
            const dl = FB.NEXT && dm[FB.NEXT[rsv.zone]], zf = dz.fibs && dz.fibs[0];
            if (dl && zf && zf.dir === d4 && FB.confluence(zf, [...(dl.fibs || []), ...(dl.fibsI || [])])) op('Fb2');
            // Fb3: Fibonacci + outro sinal na zona ótima (cada um à parte)
            const fv = [...((dz.ext && dz.ext.res.fvgs) || []), ...((dz.int && dz.int.res.fvgs) || []), ...((dt2.ext && dt2.ext.res.fvgs) || [])].some((x) => x.dir === d4 && x.filled == null && inB(x.top, x.bot)) || (dz.obs || []).some((b) => b.dir === d4 && inB(b.top, b.bot));
            if (fv) op('Fb3F');
            if (lineConf(S, sym, L4 ? lt.l : lt.h, now).length || lineConf(S, sym, (zLo + zHi) / 2, now).length) op('Fb3L');
            const dD = dm['1d'], swD = dD && dD.ext && dD.ext.res && (dD.ext.res.swings || []).some((w) => !w.provisional && w.p >= zLo && w.p <= zHi);
            const smaIn = ['1d', '1w', '1M'].some((id) => { const c = clOf(id); if (!c || c.length < 200) return false; const m = smaAt(c, c.length - 1); return m >= zLo && m <= zHi; });
            if (swD || smaIn) op('Fb3S');
          }
          // F2: FVG de Entrada dentro de um FVG do TF do Setup (ambos por preencher, na zona); toque no de baixo e fecho a favor
          if (fresh) { const zF = [...((dz.ext && dz.ext.res.fvgs) || []), ...((dz.int && dz.int.res.fvgs) || [])].filter((x) => x.dir === d4 && x.filled == null && (L4 ? x.top <= l50 : x.bot >= l50));
            const tF = [...((dt2.ext && dt2.ext.res.fvgs) || []), ...((dt2.int && dt2.int.res.fvgs) || [])].filter((x) => x.dir === d4 && x.created < m2 - 1 && (x.filled == null || x.filled >= m2 - 1));
            let pick = null;
            for (const a of tF) { const at = a.top0 != null ? a.top0 : a.top, ab = a.bot0 != null ? a.bot0 : a.bot;
              const zz = zF.find((b) => at <= b.top * 1.0005 && ab >= b.bot * 0.9995); if (!zz) continue;
              if (L4 ? lt.l <= at && lt.l >= zz.bot && lt.c > at : lt.h >= ab && lt.h <= zz.top && lt.c < ab) { pick = [a, zz]; break; } }
            if (pick && !seen('f2|' + sym + '|' + su0.name + '|' + lt.t + '|' + d4)) { const zz = pick[1], far = L4 ? zz.bot : zz.top;
              const o = Object.assign({ g: 'fvf', sl: far, far, tg: z.extreme }, base); txOpen(TX, sym, o, 'F2A', 'A', now); txOpen(TX, sym, o, 'F2B', 'B', now); } }
          // T1: dois ou mais fundos (topos, num Short) quase iguais no TF de Entrada, por varrer; a vela passa-os com o pavio e fecha de volta para dentro
          if (fresh) { const lo = (j) => (L4 ? ct2[j].l : -ct2[j].h), P = [];
            for (let j = Math.max(1, m2 - 60); j < m2 - 2; j++) if (lo(j) < lo(j - 1) && lo(j) <= lo(j + 1)) P.push(j);
            let lvl = null;
            for (let a = P.length - 1; a >= 1 && lvl == null; a--) for (let b = a - 1; b >= 0; b--) { const pa = lo(P[a]), pb = lo(P[b]), ref = Math.abs(L4 ? pa : -pa);
              if (Math.abs(pa - pb) / ref > 0.0015 || P[a] - P[b] < 3) continue; const m = Math.min(pa, pb); let ok = true;
              for (let j = P[b] + 1; j < m2 - 1; j++) if (lo(j) < m) { ok = false; break; }
              if (ok) { lvl = L4 ? m : -m; break; } }
            if (lvl != null && (L4 ? lt.l < lvl && lt.c > lvl : lt.h > lvl && lt.c < lvl) && !seen('t1|' + sym + '|' + su0.name + '|' + lt.t + '|' + d4)) {
              const aT = atrLast(ct2, 14) || 0, o = Object.assign({ g: 'eq', sl: L4 ? lt.l - 0.25 * aT : lt.h + 0.25 * aT, far: lvl, tg: z.extreme }, base); txOpen(TX, sym, o, 'T1A', 'A', now); txOpen(TX, sym, o, 'T1B', 'B', now); } }
          // O2: breaker — um order block do lado contrário que foi partido (fecho através dele) e é re-testado do outro lado, na zona
          if (fresh && dz.ext && dz.ext.res) { const cs = dz.closed, nn = cs.length, br = [];
            for (const b of dz.ext.res.breaks || []) { if (b.i == null || b.from == null || b.dir !== -d4 || !(b.i > b.from) || b.i >= nn) continue;
              let o = b.from; for (let j = b.from; j <= b.i; j++) if (b.dir === 1 ? cs[j].l < cs[o].l : cs[j].h > cs[o].h) o = j;
              let k = -1; for (let j = o; j >= Math.max(0, o - 6); j--) if (Math.sign(cs[j].c - cs[j].o) === -b.dir) { k = j; break; } if (k < 0) continue;
              const top = cs[k].h, bot = cs[k].l; let mi = -1; for (let j = k + 1; j < nn; j++) if (b.dir === 1 ? cs[j].c < bot : cs[j].c > top) { mi = j; break; }
              if (mi < 0 || mi < nn - 150) continue; let dead = false; for (let j = mi + 1; j < nn; j++) if (L4 ? cs[j].c < bot : cs[j].c > top) { dead = true; break; }
              if (!dead && (L4 ? top <= l50 : bot >= l50)) br.push({ top, bot, t: cs[k].t }); }
            const bk = br.filter((x) => (L4 ? lt.l <= x.top && lt.l >= x.bot - (x.top - x.bot) && lt.c > x.top : lt.h >= x.bot && lt.h <= x.top + (x.top - x.bot) && lt.c < x.bot)).sort((a, b) => (L4 ? b.top - a.top : a.bot - b.bot))[0];
            if (bk && !seen('o2|' + sym + '|' + su0.name + '|' + bk.t + '|' + d4)) { const far = L4 ? bk.bot : bk.top;
              const o = Object.assign({ g: 'ob', sl: far, far, tg: z.extreme }, base); txOpen(TX, sym, o, 'O2A', 'A', now); txOpen(TX, sym, o, 'O2B', 'B', now); } }
        } } catch (e) {}
        // Q1: o RSI 14 do TF do Setup sai de baixo de 30 (Long) / de cima de 70 (Short) com o preço em zona
        const rs = rsiArr(cl), r1 = rs[n - 1], r0 = rs[n - 2], d1 = rsv.dir;
        if (r1 != null && r0 != null && (d1 === 1 ? r0 < 30 && r1 >= 30 : r0 > 70 && r1 <= 70) && !seen('q1|' + sym + '|' + su0.name + '|' + last.t + '|' + d1)) {
          const o = { g: 'rsi', su: su0.name, dir: d1, ztf: rsv.zone, tf: rsv.trig, et: last.t, e: last.c, lim: z.protected, tg: z.extreme };
          txOpen(TX, sym, o, 'Q1A', 'A', now); txOpen(TX, sym, o, 'Q1B', 'B', now);
        }
      }
    } catch (e) {}
    // ---- 8) Reversão provável (como o sinal do vigia): correção 50–91,8% com confluências; entra quando o timeframe de baixo quebra a favor ----
    try {
      for (const id of A.revTfs || A_DEF.revTfs) {
        const d = dm[id], lo = FB && FB.NEXT[id], dl = lo && dm[lo]; if (!d || !d.ext || !dl || !dl.int) continue;
        const z = d.ext.snap, f = d.fibs && d.fibs[0]; if (!z.trend || !f || !(z.pullback >= 50 && z.pullback <= 91.8)) continue;
        const dir = z.trend, lb = dl.int.snap.lastBreak; if (!lb || lb.dir !== dir) continue;
        const ci = Math.min(dl.closed.length - 1, lb.conf != null ? lb.conf : lb.i), cc = dl.closed[ci]; if (!cc || ci < dl.closed.length - 2 || cc.ct < now - (TF_MS[lo] || 36e5) - 2 * 36e5) continue;
        const p = d.price, cl = d.closed, ok = [];
        const r = FB.retrOf(f, p) * 100; if (r >= 61.8 && r <= 80) ok.push('fib');
        if (FB.confluence(f, [...(dl.fibs || []), ...(dl.fibsI || [])])) ok.push('star');
        const m50 = f.A > 0 && f.B > 0 ? Math.exp((Math.log(f.A) + Math.log(f.B)) / 2) : (f.A + f.B) / 2, zl = Math.min(f.A, m50), zh = Math.max(f.A, m50);
        if ([...(d.ext.res.fvgs || []), ...(d.int.res.fvgs || [])].some((x) => x.dir === dir && x.filled == null && x.top >= zl && x.bot <= zh)) ok.push('fvg');
        const smv = smaLast(cl.map((c) => c.c), 200); if (smv && Math.abs(p - smv) / smv <= 0.02) ok.push('sma');
        const mid = emaLast(cl.map((c) => c.c), 20), a = atrLast(cl, 10), l3 = cl.slice(-3);
        if (mid && a && (dir === 1 ? Math.min(...l3.map((c) => c.l)) <= mid - 3 * a : Math.max(...l3.map((c) => c.h)) >= mid + 3 * a)) ok.push('kc');
        const swOf = (x) => x && [...(x.int.res.sweeps || []), ...(x.ext.res.sweeps || [])].some((w) => !w.invalid && w.dir === -dir && w.i >= x.closed.length - 6);
        if (swOf(d) || swOf(dl)) ok.push('sw');
        if (lineConf(S, sym, p, now).length) ok.push('ln');
        const up = dm[REV_UP[id]]; if (up && up.ext && up.ext.snap.trend === dir) ok.push('ctx');
        if (ok.length < 2 || seen('r1|' + sym + '|' + id + '|' + cc.t + '|' + dir)) continue;
        const o = { g: 'rev', su: 'Reversão ' + (LBL[id] || id), dir, ztf: id, tf: lo, et: cc.t, e: cc.c, lim: z.protected, tg: z.extreme };
        txOpen(TX, sym, o, 'R1A', 'A', now); txOpen(TX, sym, o, 'R1B', 'B', now);
        if (ok.length >= 3) { txOpen(TX, sym, o, 'R2A', 'A', now); txOpen(TX, sym, o, 'R2B', 'B', now); }
      }
    } catch (e) {}
    // ---- 9) Gaps (Diário e Semanal): toque no gap aberto com reação ----
    try {
      for (const id of ['1d', '1w']) {
        const cl = clOf(id); if (!cl || cl.length < 20) continue;
        const n = cl.length, c = cl[n - 1]; if (c.ct < now - (TF_MS[id] || 864e5) - 12 * 36e5) continue;
        const G = gapsOpen(cl.slice(0, n - 1), id); let best = null;
        for (const g of G) { const fill = g.near + (g.far - g.near) * 0.75, dir = g.dir;
          const hit = dir === 1 ? c.l <= g.near && c.c > g.near && c.l > fill : c.h >= g.near && c.c < g.near && c.h < fill;
          if (hit && (!best || Math.abs(g.near - c.c) < Math.abs(best.near - c.c))) best = g; }
        if (!best || seen('g1|' + sym + '|' + id + '|' + c.t + '|' + best.t)) continue;
        const dir = best.dir, o = { g: 'gap', su: 'Gap ' + (id === '1d' ? 'Diário · pavios' : 'Semanal · corpos'), dir, tf: id, et: c.t, e: c.c, sl: best.far, far: best.far, tg: txTarget(dm[id], dir, c.c) };
        txOpen(TX, sym, o, 'G1A', 'A', now); txOpen(TX, sym, o, 'G1B', 'B', now);
      }
    } catch (e) {}
    // ---- 7) EMA 8/21 do Diário: cruzamento a favor da tendência principal do Diário (E1) e só com o Diário em zona 50–100% (E2) ----
    try {
      const d = dm['1d'], z = d && d.ext && d.ext.snap;
      if (d && d.closed && d.closed.length >= 30 && z && z.trend) {
        const cl = d.closed, v = cl.map((c) => c.c), a = emaArr(v, 8), b = emaArr(v, 21), n = v.length, s1 = Math.sign(a[n - 1] - b[n - 1]), s0 = Math.sign(a[n - 2] - b[n - 2]), c = cl[n - 1];
        if (s1 && s1 !== s0 && s1 === z.trend && c.ct >= now - 864e5 - 12 * 36e5 && !seen('e1|' + sym + '|' + c.t + '|' + s1)) {
          const o = { g: 'ema', su: 'EMA 8/21 Diário', dir: s1, ztf: '1d', tf: '1d', et: c.t, e: c.c, lim: z.protected, tg: z.extreme };
          txOpen(TX, sym, o, 'E1A', 'A', now); txOpen(TX, sym, o, 'E1B', 'B', now);
          if (z.pullback >= 50 && z.pullback <= 100) { txOpen(TX, sym, o, 'E2A', 'A', now); txOpen(TX, sym, o, 'E2B', 'B', now); }
        }
      }
    } catch (e) {}
    // ---- 5) SMA 200 (Diário, Semanal, Mensal): toque com reação ----
    try {
      for (const id of ['1d', '1w', '1M']) {
        const cl = clOf(id); if (!cl || cl.length < 202) continue;
        const n = cl.length, c = cl[n - 1], p = cl[n - 2], m = smaAt(cl, n - 1), mp = smaAt(cl, n - 2); if (!m || !mp) continue;
        if (c.ct < now - (TF_MS[id] || 864e5) - 12 * 36e5) continue;
        const dir = p.c > mp && c.l <= m && c.c > m ? 1 : p.c < mp && c.h >= m && c.c < m ? -1 : 0; if (!dir) continue;
        if (seen('sma|' + sym + '|' + id + '|' + c.t)) continue;
        const o = { g: 'sma', su: 'SMA 200 ' + LBL[id], dir, tf: id, et: c.t, e: c.c, sl: dir === 1 ? c.l : c.h, tg: txTarget(dm[id], dir, c.c), ma: 1 };
        txOpen(TX, sym, o, 'M1A', 'A', now); txOpen(TX, sym, o, 'M1B', 'B', now);
      }
    } catch (e) {}
  }
  function evaluateAsset(sym, raw, S, A0, edits, st, now) {
    // TODOS os alertas são calculados para todos os favoritos (aparecem sempre na aba Sinais da app); as escolhas de cada ativo/lista decidem só o que vai também para o Telegram
    const Atg = monA(effA(A0, sym, S), S, sym), A = monA(allOn(effA(A0, sym, S), S), S, sym), out = [], dm = {}, myPos = A0.posOn === false ? [] : ((S && S.pos) || []).filter((p) => p.sym === sym);
    curRaw = raw; curS = S;   // linhas medidas nas velas deste ativo
    st._pc = [];   // 🧪 sinais desta volta para as trades de teste
    const setupTfs = new Set();
    suList(S, A).forEach((x) => { setupTfs.add(x.zone); setupTfs.add(x.trig); const c = ctxOf(x); if (c) { setupTfs.add(c); if (FB && FB.NEXT[c] && FB.NEXT[FB.NEXT[c]]) setupTfs.add(FB.NEXT[FB.NEXT[c]]); if (FB && FB.CTX_UP[c]) setupTfs.add(FB.CTX_UP[c]); } if ((TF_MS[x.zone] || 0) < TF_MS['1M']) setupTfs.add('1M'); });
    if (A.nearOn) (A.nearTfs || []).forEach((id) => setupTfs.add(id));
    if (A.brkOn) (A.brkTfs || A_DEF.brkTfs).forEach((id) => setupTfs.add(id));
    if (A.emaOn) setupTfs.add('1d');
    if (A.fvglOn) (A.fvglTfs || A_DEF.fvglTfs).forEach((id) => setupTfs.add(id === '4hc' ? '4h' : id));
    if (myPos.length) myPos.forEach((p) => { ['1M', '1w', '1d'].forEach((id) => setupTfs.add(id)); if (p.zone) setupTfs.add(p.zone === '4hc' ? '4h' : p.zone); if (p.trig) setupTfs.add(p.trig === '4hc' ? '4h' : p.trig); });
    if (A.revOn) (A.revTfs || []).forEach((id) => { setupTfs.add(id); if (FB && FB.NEXT[id]) setupTfs.add(FB.NEXT[id]); if (REV_UP[id] && REV_UP[id] !== '3M') setupTfs.add(REV_UP[id]); });
    if (FB) [...setupTfs].forEach((id) => { if (FB.NEXT[id] && raw[FB.NEXT[id]]) setupTfs.add(FB.NEXT[id]); });
    ictLineTfs(S, sym).forEach((id) => { if (raw[id]) setupTfs.add(id); });
    { const p = ictPOf(S, sym); if (p && (p.st || []).length) (p.tfs || []).concat(p.st).forEach((id) => { if (raw[id]) setupTfs.add(id); }); }
    { const ia = (S.ictA || {})[sym] || [], mn = ((S.ictMin || {})[sym]) || 'own', O5 = ['5m', '15m', '1h', '4h', '1d', '1w', '1M', '3M', '6M', '1Y']; ia.forEach((id) => setupTfs.add(id)); if (ia.length && mn !== 'own') { const lo = Math.min(...ia.map((x) => O5.indexOf(x))), a = Math.max(lo, mn === 'own' ? lo : O5.indexOf(mn)); O5.slice(a).forEach((id) => { if (raw[id]) setupTfs.add(id); }); } }
    for (const id of setupTfs) if (raw[id] && raw[id].length > (MAGG[id] ? 5 : 30)) { try { dm[id] = computeTf(raw[id], id, S, edits[sym + '|' + id] || null, now, sym, (pid) => (raw[pid] ? { cs: raw[pid], ed: edits[sym + '|' + pid] || null } : null)); } catch (e) {} }
    // 4H de contexto (igual à app): as velas do 4H com a estrutura de contexto, ancorada ao Diário — zona do Day trade, contexto do Scalp
    if (uniOn(S) && dm['4h'] && raw['4h']) { try { dm['4hc'] = computeTf(raw['4h'], '4hc', S, edits[sym + '|4hc'] || null, now, sym, (pid) => (pid === '1d' && dm['1d'] ? { pd: dm['1d'] } : null)); } catch (e) {} }
    trackerAlerts(sym, dm, A, st, now, out, S);   // primeiro os setups já seguidos (podem ser substituídos por uma quebra nova)
    if (A.setupOn) setupAlerts(sym, dm, S, A, st, now, out);
    if (A.setupOn && A.confOn !== false) confAlerts(sym, dm, S, A, st, now, out);
    // #172: com a tabela ICT ligada neste ativo, as Killzones e a liquidez do dia/semana/mês já vêm dentro do ICT (Liquidez extra) — os alertas antigos calam-se para não repetir
    const IPh = S.ictV2 ? ictPOf(S, sym) : null, ictHere = S.ictV2 ? !!((IPh || {}).st || []).length : ((S.ictA || {})[sym] || []).length > 0, AUx = S.ictV2 ? (IPh && IPh.au) || {} : S.ictAuto || {};
    if (!(ictHere && AUx.kz)) kzAlerts(sym, raw['5m'], raw['1h'], S, A, st, now, out);
    if (!(ictHere && (AUx.per || AUx.pd || AUx.pw || AUx.pm))) weekAlerts(sym, raw['1h'], raw['5m'], S, A, st, now, out, raw['1d']);
    brkAlerts(sym, dm, A, st, now, out);
    emaAlerts(sym, dm, A, st, now, out);
    if (myPos.length) posAlerts(sym, dm, myPos, st, now, out, A0, S);
    nearAlerts(sym, dm, A, st, now, out);
    smaAlerts(sym, raw, dm, A, st, now, out);
    targetAlerts(sym, raw, A, st, now, out);
    revAlerts(sym, dm, A, st, now, out, S);
    lineAlerts(sym, raw, S, A, st, now, out);
    priceAlerts(sym, raw, S, A, st, now, out);
    fvgSuAlerts(sym, dm, S, A, st, now, out);
    fvglAlerts(sym, dm, S, A, st, now, out);
    try { ictAlerts(sym, raw, dm, S, A, st, now, out); } catch (e) {}
    // todos os avisos dizem o preço atual: os que não o mencionam ganham uma linha logo a seguir ao título
    { const pid = ['5m', '15m', '1h', '4h', '1d', '1w', '1M'].find((id) => raw[id] && raw[id].length), px = pid ? raw[pid][raw[pid].length - 1].c : null;
      if (px != null && isFinite(px)) out.forEach((m) => { if (!m.text || /[Pp]reço\s*\(|Preço agora/.test(m.text)) return; const L = m.text.split('\n'); L.splice(1, 0, `Preço agora: <b>${fmt(px)}</b>`); m.text = L.join('\n'); }); }
    out.forEach((m) => { const t = tgOf(Atg, m); m.tg = t; m.noTg = !t; });
    try { if (st.tx) paperAsset(sym, raw, dm, S, A, st, now); } catch (e) {}   // 🧪 trades de teste
    delete st._pc;
    return out;
  }
  function pruneState(st, now) {
    for (const o of [st.ta, st.tt]) if (o) for (const k of Object.keys(o)) if (now - (o[k] || 0) > 90 * 864e5) delete o[k];
    if (st.sd) for (const k of Object.keys(st.sd)) if (now - ((st.sd[k] || [])[1] || 0) > 90 * 864e5) delete st.sd[k];
    if (st.fl) for (const k of Object.keys(st.fl)) if (now - (st.fl[k].at || 0) > 30 * 864e5) delete st.fl[k];
    if (st.ict) for (const k of Object.keys(st.ict)) if (now - (st.ict[k].at || 0) > 30 * 864e5) delete st.ict[k];
    for (const k of Object.keys(st.seen)) if (now - st.seen[k] > 12 * 864e5) delete st.seen[k];
    st.trk = st.trk.filter((x) => now - x.at < 15 * 864e5);
  }

  // a vela diária (e semanal) das ações fecha à hora de fecho da bolsa, e não quando abre a vela seguinte (antes: a de segunda só contava como fechada na terça à abertura)
  const CLOSE_MIN = { 'America/New_York': 960, 'America/Toronto': 960, 'Europe/London': 990, 'Europe/Lisbon': 990, 'Europe/Dublin': 990, 'Europe/Amsterdam': 1050, 'Europe/Paris': 1050, 'Europe/Berlin': 1050, 'Europe/Brussels': 1050, 'Europe/Madrid': 1050, 'Europe/Rome': 1050, 'Europe/Zurich': 1050, 'Europe/Stockholm': 1050, 'Europe/Vienna': 1050, 'Europe/Copenhagen': 1020, 'Europe/Oslo': 980, 'Europe/Helsinki': 1110, 'Australia/Sydney': 960, 'Asia/Tokyo': 930, 'Asia/Hong_Kong': 960, 'Asia/Singapore': 1020 };
  function stockCloseFix(cs, iv, sym, tz, off) {
    if (!cs || !cs.length || (iv !== '1d' && iv !== '1wk') || !tz || off == null || CLOSE_MIN[tz] == null || /=F$|1!$|=X$|^\^|\.NYB$|-USD/.test(sym)) return cs;
    const L = cs[cs.length - 1], o = off * 1000, day0 = Math.floor((L.t + o) / 864e5) * 864e5, ce = day0 + (iv === '1wk' ? 4 * 864e5 : 0) + CLOSE_MIN[tz] * 6e4 - o + 20 * 6e4 - 1;   // +20 min para a Yahoo fixar o fecho
    if (ce > L.t && ce < L.ct) L.ct = ce;
    return cs;
  }
  root.MSS_ALERT_CORE = { setTestOnly: (l) => { TONLY = Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []; }, _posA: posAlerts, ictLineTfs, ictPOf, ictLnOn, stockCloseFix, hasTouch, lnAtT: (l, t) => lnAt(l, t, null), lnLive, _touch: (sym, raw, S, A, st, now) => { const out = []; curRaw = raw; curS = S; lineAlerts(sym, raw, S, A, st, now, out); priceAlerts(sym, raw, S, A, st, now, out); return out; }, _fl: fvglAlerts, _ict: ictAlerts, earnAlerts, fvgCnt, anyOn, effA, isRatio, ratioRaw, baseTfs, A_DEF, TF_MS, LBL, MAGG, nyParts, nyOffsetH, fmt, deserEd, earliestEdit, computeTf, aggregateMonths, aggregateSession, monthlyFix, deriveWM, dataCheck, validateIv, dailyFix, futAdjust, ADJF, intraFix, neededTfs, levels, evaluateAsset, pruneState, ctxOf };
})(typeof window !== 'undefined' ? window : globalThis);

// Ativos sintéticos (índices que não existem na Binance nem na Yahoo), por agora só o STABLE.D = USDT.D + USDC.D.
// Histórico: CSV exportados do TradingView (gravados na conta em meta/sd_<tf>).
// Daqui para a frente: pontos de 5 em 5 minutos gravados pelo vigia a partir da CoinGecko (meta/sd_live),
// acertados à escala do TradingView no ponto em que se juntam.
// Usado pela app (no HTML) e pelo vigia (alertas-motor.js).
(function (root) {
  'use strict';
  const SYN = { 'STABLE.D': { name: 'USDT.D + USDC.D (domínio das stablecoins)', cg: ['usdt', 'usdc'], key: 'sd' },
    'TOTAL': { name: 'Capitalização total do mercado cripto (CRYPTOCAP:TOTAL)', cg: 'total', key: 'tot' } };
  const keyOf = (s) => (SYN[s] && SYN[s].key) || 'sd';   // prefixo dos documentos na conta (meta/<key>_<tf>, meta/<key>_live)
  const isSynth = (s) => Object.prototype.hasOwnProperty.call(SYN, s);
  const HIST_TFS = ['1M', '1w', '1d', '4h', '1h', '15m'];   // timeframes guardados (o 15m só pela consolidação do vigia)
  const BASE_TFS = ['1M', '1w', '1d', '4h', '1h', '15m', '5m'];
  const MSI = { '5m': 3e5, '15m': 9e5, '1h': 36e5, '4h': 144e5 };
  const MAGG = { '3M': 3, '6M': 6, '1Y': 12 };
  const KEEP = { '1h': 6000, '15m': 4000, '4h': 4000 };      // velas máximas guardadas por timeframe (o resto, tudo)

  function bucket(tf, t) {
    if (MSI[tf]) return Math.floor(t / MSI[tf]) * MSI[tf];
    const d = new Date(t), day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (tf === '1d') return day;
    if (tf === '1w') return day - ((d.getUTCDay() + 6) % 7) * 864e5;   // semana a começar à segunda (como o TradingView)
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  function bucketEnd(tf, b) {
    if (MSI[tf]) return b + MSI[tf] - 1;
    if (tf === '1d') return b + 864e5 - 1;
    if (tf === '1w') return b + 7 * 864e5 - 1;
    const d = new Date(b); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 1;
  }
  // CSV do TradingView ("Exportar dados do gráfico") → { tf, rows: [[t(ms), o, h, l, c]] }
  function parseCsv(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
    if (lines.length < 3) throw new Error('ficheiro vazio ou sem velas');
    const head = lines[0].split(',').map((x) => x.trim().toLowerCase().replace(/"/g, ''));
    const ix = (n) => head.indexOf(n);
    const iT = ix('time'), iO = ix('open'), iH = ix('high'), iL = ix('low'), iC = ix('close');
    if ([iT, iO, iH, iL, iC].some((i) => i < 0)) throw new Error('não encontrei as colunas time, open, high, low, close');
    const rows = [];
    for (let k = 1; k < lines.length; k++) {
      const c = lines[k].split(',');
      const tv = c[iT].trim().replace(/"/g, '');
      let t = /^\d+(\.\d+)?$/.test(tv) ? +tv : Date.parse(tv);
      if (!isFinite(t)) continue;
      if (t < 1e12) t *= 1000;
      const r = [t, +c[iO], +c[iH], +c[iL], +c[iC]];
      if (r.slice(1).some((x) => !isFinite(x))) continue;
      rows.push(r.map((x, j) => (j ? Math.round(x * 1e6) / 1e6 : x)));
    }
    rows.sort((a, b) => a[0] - b[0]);
    const out = rows.filter((r, k) => !k || r[0] !== rows[k - 1][0]);
    if (out.length < 3) throw new Error('poucas velas no ficheiro');
    const gaps = out.slice(1).map((r, k) => r[0] - out[k][0]).sort((a, b) => a - b), med = gaps[gaps.length >> 1];
    let tf = null;
    if (med >= 27 * 864e5 && med <= 32 * 864e5) tf = '1M';
    else { const opts = [['5m', 3e5], ['15m', 9e5], ['1h', 36e5], ['4h', 144e5], ['1d', 864e5], ['1w', 6048e5]]; for (const [id, ms] of opts) if (Math.abs(med - ms) / ms < 0.05) tf = id; }
    if (!tf) throw new Error('não reconheci o timeframe (intervalo entre velas: ' + Math.round(med / 6e4) + ' min)');
    return { tf, rows: out };
  }
  // fator de escala: o valor do TradingView no fim do histórico ÷ o valor da CoinGecko nesse momento
  function finest(hist) { return HIST_TFS.slice().reverse().find((tf) => hist[tf] && hist[tf].length) || null; }
  function factorOf(hist, live) {
    const fin = finest(hist); if (!fin || !live || !live.length) return 1;
    const last = hist[fin][hist[fin].length - 1], end = bucketEnd(fin, last[0]);
    let p = null;
    for (const q of live) if (q[0] >= last[0] && q[0] <= end) p = q;   // o último ponto dentro da última vela do histórico
    if (!p) p = live.find((q) => q[0] > end);                            // senão, o primeiro depois dela
    return p && p[1] > 0 && last[4] > 0 ? last[4] / p[1] : 1;
  }
  function aggMonths(cs, k) {
    const out = []; let key = null, cur = null;
    for (const c of cs) {
      const d = new Date(c.t), kk = d.getUTCFullYear() * 12 + Math.floor(d.getUTCMonth() / k) * k;
      if (kk !== key) { key = kk; cur = { t: c.t, ct: c.ct, o: c.o, h: c.h, l: c.l, c: c.c, v: 0 }; out.push(cur); }
      else { cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; cur.ct = c.ct; }
    }
    if (out.length) { const last = out[out.length - 1], d = new Date(last.t); last.ct = Math.max(last.ct, Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / k) * k + k, 1) - 1); }
    return out;
  }
  // velas por timeframe: histórico + pontos novos (já na escala do TradingView)
  function buildBase(hist, live) {
    const f = factorOf(hist, live), fin = finest(hist);
    const from = fin ? hist[fin][hist[fin].length - 1][0] : 0;
    const pts = (live || []).filter((q) => q[1] > 0).map((q) => [q[0], q[1] * f]);
    const base = {};
    for (const tf of BASE_TFS) {
      const out = (hist[tf] || []).map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: 0 }));
      const min = out.length ? from : -Infinity;   // num TF com histórico, só os pontos depois do fim do histórico mais fino
      for (const [t, v] of pts) {
        if (t < min) continue;
        const b = bucket(tf, t), last = out[out.length - 1];
        if (last && b < last.t) continue;
        if (last && b === last.t) { last.h = Math.max(last.h, v); last.l = Math.min(last.l, v); last.c = v; }
        else { const o = last ? last.c : v; out.push({ t: b, o, h: Math.max(o, v), l: Math.min(o, v), c: v, v: 0 }); }
      }
      out.forEach((c) => { c.ct = bucketEnd(tf, c.t); });
      base[tf] = out;
    }
    return { base, factor: f };
  }
  function build(hist, live, tfIds) {
    const { base } = buildBase(hist, live), out = {};
    for (const id of tfIds) out[id] = MAGG[id] ? aggMonths(base['1M'] || [], MAGG[id]) : base[id] || [];
    return out;
  }
  // consolidação (vigia): passa os pontos com mais de 3 dias para o histórico, para o ficheiro de pontos não crescer
  function consolidate(hist, live, now) {
    const { base } = buildBase(hist, live), nh = {};
    for (const tf of HIST_TFS) { let cs = base[tf] || []; if (KEEP[tf] && cs.length > KEEP[tf]) cs = cs.slice(-KEEP[tf]); nh[tf] = cs.map((c) => [c.t, ...[c.o, c.h, c.l, c.c].map((x) => Math.round(x * 1e6) / 1e6)]); }
    const keepFrom = now - 3 * 864e5;
    return { hist: nh, live: live.filter((q) => q[0] >= keepFrom) };
  }
  // valor atual a partir da resposta /global da CoinGecko
  function cgValue(sym, j) {
    if (SYN[sym].cg === 'total') { const t = j && j.data && j.data.total_market_cap && j.data.total_market_cap.usd; return t > 0 ? Math.round(t) : null; }
    const p = j && j.data && j.data.market_cap_percentage; if (!p) return null;
    let v = 0; for (const k of SYN[sym].cg) { if (!(p[k] > 0)) return null; v += p[k]; }
    return Math.round(v * 1e5) / 1e5;
  }
  // nomes legíveis dos ativos mais comuns (a app e o vigia usam os mesmos)
  const NAMES = { 'NG1!': 'Gás Natural', 'GC=F': 'Ouro', 'SI=F': 'Prata', 'PL=F': 'Platina', 'PA=F': 'Paládio', 'HG=F': 'Cobre', 'NG=F': 'Gás natural', 'BZ=F': 'Brent', 'CL=F': 'Petróleo WTI', 'CC=F': 'Cacau', 'ES=F': 'S&P 500', 'NQ=F': 'Nasdaq 100', 'BTCUSDT': 'Bitcoin', 'ETHUSDT': 'Ethereum', 'SOLUSDT': 'Solana', 'XRPUSDT': 'XRP', 'NICK.L': 'Níquel', 'STABLE.D': 'Domínio stablecoins', 'TOTAL': 'Mercado cripto total', 'COCO.L': 'Cacau (ETC)' };
  // nomes curtos para os rácios (cabem numa linha: Ouro/Bitcoin, AGAP/BTC…)
  const SHORT = { 'NG1!': 'Gás', 'GC=F': 'Ouro', 'SI=F': 'Prata', 'PL=F': 'Platina', 'PA=F': 'Paládio', 'HG=F': 'Cobre', 'NG=F': 'Gás', 'BZ=F': 'Brent', 'CL=F': 'WTI', 'CC=F': 'Cacau', 'ES=F': 'S&P', 'NQ=F': 'Nasdaq', 'BTCUSDT': 'BTC', 'ETHUSDT': 'ETH', 'SOLUSDT': 'SOL', 'XRPUSDT': 'XRP', 'NICK.L': 'Níquel', 'STABLE.D': 'Stable.D', 'TOTAL': 'Cripto total', 'COCO.L': 'Cacau ETC' };
  function nameOf(sym, own) {
    const one = (x) => (own && own[x]) || NAMES[x] || x;
    const sh = (x) => (own && own[x] && own[x].length <= 12 ? own[x] : SHORT[x] || String(x).replace(/\.L$/, '').replace(/USDT$/, ''));
    if (own && own[sym]) return own[sym];
    return /^[^/\s]+\/[^/\s]+$/.test(String(sym)) ? String(sym).split('/').map(sh).join('/') : one(sym);
  }
  // ---------- monitorização: a partir de que timeframe cada favorito é vigiado ----------
  // grupos: c = cripto, s = ações e ETFs, f = futuros (=F), r = rácios. Exceções por ativo em S.mon.per
  const MON_TFS = ['5m', '15m', '1h', '4h'];
  const MON_MS = { '5m': 3e5, '15m': 9e5, '1h': 36e5, '4h': 144e5 };
  const MON_DEF = { grp: { c: '1h', s: '1h', f: '1h', r: '4h' }, per: { BTCUSDT: '5m' }, v2: 1 };   // 15m e 5m (Day trade e Scalp) só nos "ativos com intraday" — por defeito só o BTC
  // passagem única para o novo padrão: tudo a partir de 1H, exceto o BTC (e as exceções que já vigiavas a partir de 1H ou 4H)
  function monMigrate(S) {
    if (!S || (S.mon && S.mon.v2)) return false;
    const m = S.mon || {}, grp = Object.assign({}, MON_DEF.grp, m.grp || {}), per = Object.assign({}, m.per || {});
    ['c', 's', 'f', 'r'].forEach((g) => { if (!MON_MS[grp[g]] || MON_MS[grp[g]] < MON_MS['1h']) grp[g] = g === 'r' ? '4h' : '1h'; });
    Object.keys(per).forEach((k) => { if (k !== 'BTCUSDT' && (!MON_MS[per[k]] || MON_MS[per[k]] < MON_MS['1h'])) delete per[k]; });
    per.BTCUSDT = '5m';
    S.mon = { grp, per, v2: 1 }; return true;
  }
  const isCryptoSym = (s) => /^[A-Z0-9]{2,20}(USDT|USDC|FDUSD|BTC|ETH|BNB|EUR)$/.test(s) && !s.includes(':');
  const monGroup = (s) => (s.includes('/') ? 'r' : isCryptoSym(s) || isSynth(s) ? 'c' : /=F$|1!$/.test(s) ? 'f' : 's');
  function monOf(S, s) {
    const m = (S && S.mon) || MON_DEF, per = m.per || {};   // sem configuração ainda: os valores recomendados (ES=F em 5m)
    if (per[s] && MON_MS[per[s]]) return per[s];
    // listas: o timeframe mais baixo das listas onde o ativo está (ex.: lista Cripto a partir de 5m) — antes do grupo
    { const ml = m.lst || {}; let best = null; for (const L of (S && S.lists) || []) { const tf = ml[L.id]; if (tf && MON_MS[tf] && (L.syms || []).indexOf(s) >= 0 && (!best || MON_MS[tf] < MON_MS[best])) best = tf; } if (best) return best; }
    if (m.noList && MON_MS[m.noList] && !((S && S.lists) || []).some((L) => (L.syms || []).indexOf(s) >= 0)) return m.noList;   // favoritos fora de qualquer lista
    const g = Object.assign({}, MON_DEF.grp, m.grp || {})[monGroup(s)];
    return MON_MS[g] ? g : '1h';
  }
  // de quanto em quanto tempo o vigia volta a analisar: 5m a cada volta; 15m depois de fechar uma vela de 15m; 1H/4H de hora a hora
  const monEvery = (tf) => (tf === '5m' ? 0 : tf === '15m' ? 9e5 : 36e5);
  root.MSS_SYNTH = { MON_TFS, MON_MS, MON_DEF, monMigrate, monGroup, monOf, monEvery, NAMES, nameOf, SYN, isSynth, keyOf, HIST_TFS, parseCsv, build, buildBase, factorOf, consolidate, cgValue, bucket };
})(typeof window !== 'undefined' ? window : globalThis);

// Vigia (Google Apps Script): lê as definições e marcações da conta, vai buscar as velas, corre os alertas e manda para o Telegram.
// Este ficheiro é descarregado do site da app em cada volta (alertas-motor.js), por isso as melhorias chegam sem mexer no Apps Script.
(function (root) {
  'use strict';
  const C = root.MSS_ALERT_CORE, DEF = root.MSS_DEFAULTS, SYN = root.MSS_SYNTH;
  const API_KEY = 'AIzaSyAKXOPF_s_ffOQLIqFS7K-FqEq9G1djRJA', PROJECT = 'scanner-estrutura';
  const FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
  const BINANCE = 'https://data-api.binance.vision';
  const STOCK_API = 'https://scanner-data.pedrojs70.workers.dev';
  const BUDGET = 45;            // pedidos de velas por volta: 288 voltas × ~50 pedidos cabe na quota diária do Google (20 000)
  const MAX_ASSETS = 12;        // ativos diferentes descarregados por volta (as pernas dos rácios contam uma vez)
  const MAX_AN = 18;            // análises por volta (cada favorito, rácio ou não) — tempo de execução diário do Google: 90 min
  const TIME_MAX = 240e3;       // não começa ativos novos depois de 4 minutos (máximo do Google: 6)
  // quanto tempo um sinal fica na aba Sinais (pelo timeframe do alerta)
  const SIG_EXP = { '5m': 12 * 36e5, '15m': 12 * 36e5, '1h': 2 * 864e5, '4h': 5 * 864e5, '4hc': 5 * 864e5, '1d': 14 * 864e5, '1w': 42 * 864e5, '1M': 120 * 864e5, '3M': 120 * 864e5, '6M': 120 * 864e5, '1Y': 120 * 864e5 };
  const TF_TXT = [['4H contexto', '4hc'], ['Anual', '1Y'], ['Mensal', '1M'], ['Semanal', '1w'], ['Diário', '1d'], ['6M', '6M'], ['3M', '3M'], ['4H', '4h'], ['1H', '1h'], ['15m', '15m'], ['5m', '5m']];
  const tfFromText = (t) => { const l = String(t || '').split('\n')[0]; const f = TF_TXT.find(([w]) => l.indexOf(w) >= 0); return f ? f[1] : null; };
  const isCrypto = (s) => /^[A-Z0-9]{2,20}(USDT|USDC|FDUSD|BTC|ETH|BNB|EUR)$/.test(s) && !s.includes(':');
  const API_IV = { '1M': '1M', '1w': '1w', '1d': '1d', '4h': '4h', '1h': '1h', '15m': '15m', '5m': '5m' };

  function http(url, opt) { const r = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, opt || {})); return { code: r.getResponseCode(), text: r.getContentText() }; }
  function auth(chave) {
    const cache = CacheService.getScriptCache(), c = cache.get('idtok');
    if (c) return JSON.parse(c);
    const r = http('https://securetoken.googleapis.com/v1/token?key=' + API_KEY, { method: 'post', contentType: 'application/x-www-form-urlencoded', payload: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(chave) });
    if (r.code !== 200) throw new Error('a chave não foi aceite (' + r.code + '). Na app, página Alertas, copia de novo o código do vigia e cola-o no Apps Script.');
    const j = JSON.parse(r.text), a = { tok: j.id_token, uid: j.user_id };
    cache.put('idtok', JSON.stringify(a), 3000);
    return a;
  }
  const H = (a) => ({ Authorization: 'Bearer ' + a.tok });
  function fsGet(a, path) {
    const r = http(FS + '/users/' + a.uid + '/' + path, { headers: H(a) });
    if (r.code === 404) return null;
    if (r.code !== 200) throw new Error('conta (' + r.code + ') a ler ' + path);
    const j = JSON.parse(r.text); return j.fields && j.fields.json ? j.fields.json.stringValue : null;
  }
  function fsList(a, col) {
    const out = []; let tok = '';
    for (let g = 0; g < 20; g++) {
      const r = http(FS + '/users/' + a.uid + '/' + col + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { headers: H(a) });
      if (r.code !== 200) throw new Error('conta (' + r.code + ') a ler ' + col);
      const j = JSON.parse(r.text); (j.documents || []).forEach((d) => out.push(d.fields || {}));
      if (!j.nextPageToken) break; tok = j.nextPageToken;
    }
    return out;
  }
  function fsSet(a, path, json) {
    const r = http(FS + '/users/' + a.uid + '/' + path, { method: 'patch', contentType: 'application/json', headers: H(a), payload: JSON.stringify({ fields: { json: { stringValue: json }, at: { integerValue: String(Date.now()) } } }) });
    return r.code === 200 ? null : 'conta (' + r.code + ') a gravar ' + path;
  }
  // estado do vigia (o que já foi avisado, setups seguidos): nas propriedades do script, em pedaços
  function loadState() {
    const p = PropertiesService.getScriptProperties(), n = +(p.getProperty('st_n') || 0);
    if (!n) return null;
    let s = ''; for (let i = 0; i < n; i++) s += p.getProperty('st_' + i) || '';
    try { return JSON.parse(s); } catch (e) { return null; }
  }
  function saveState(st) {
    const s = JSON.stringify(st), p = PropertiesService.getScriptProperties(), props = {}, sz = 3000, n = Math.max(1, Math.ceil(s.length / sz));
    for (let i = 0; i < n; i++) props['st_' + i] = s.slice(i * sz, (i + 1) * sz);
    props.st_n = String(n);
    p.setProperties(props);
  }
  // botões por baixo do alerta: abrem a app no ativo / no gráfico maior, no timeframe do alerta
  const APP_URL = 'https://scanner.myfoliotrack.co.uk/';
  function tfOfMsg(m) {
    const head = String(m.text || '').split('\n')[0];
    let tf = m.tf || '';
    if (!tf) for (const id of Object.keys(C.LBL)) if (new RegExp('(^|[^\\wÀ-ú])' + C.LBL[id] + '($|[^\\wÀ-ú])').test(head)) { tf = id; break; }
    return tf;
  }
  // experiência: link visível no fim da mensagem (o texto é o próprio endereço, por isso o Telegram abre sem perguntar)
  function linkLine(A, m) {
    if (!m || !m.sym || m.kind !== 'setup') return '';
    const tf = tfOfMsg(m), url = String(A.appUrl || APP_URL) + '?g=' + m.sym + (tf ? '&tf=' + tf : '');
    return '\n📈 ' + url.replace(/&/g, '&amp;');
  }
  function kbd(A, m) {
    if (!m || !m.sym) return null;
    const tf = tfOfMsg(m);
    const base = String(A.appUrl || APP_URL) + '?a=' + encodeURIComponent(m.sym) + (tf ? '&tf=' + tf : '');
    const h = String(m.text || '').split('\n')[0].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').slice(0, 120);
    const ai = base + '&v=ai' + (m.at ? '&al=' + m.at : '') + '&k=' + encodeURIComponent(m.kind || '') + '&h=' + encodeURIComponent(h);
    return { inline_keyboard: [[{ text: '📈 Abrir gráfico', url: base + '&v=chart' }, { text: 'Abrir ativo', url: base + '&v=asset' }], [{ text: '🤖 Análise IA', url: ai }]] };
  }
  function tg(A, text, m) {
    const url = 'https://api.telegram.org/bot' + A.tgToken + '/sendMessage', body = { chat_id: A.tgChat, text, parse_mode: 'HTML', disable_web_page_preview: true }, kb = kbd(A, m);
    if (kb) body.reply_markup = kb;
    const opt = { method: 'post', contentType: 'application/json', payload: JSON.stringify(body) };
    let r = http(url, opt);
    if (r.code === 429) { Utilities.sleep(1500); r = http(url, opt); }
    return r.code === 200 ? null : 'Telegram ' + r.code + ': ' + r.text.slice(0, 120);
  }

  // ---------- velas ----------
  const rowsOf = (rows) => rows.map((r) => ({ t: r[0], ct: r[6], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
  // a Binance costuma recusar os servidores do Google (erro 451/403): nesse caso as velas vêm pelo Worker scanner-data
  let viaProxy = null;
  const binUrl = (q) => (viaProxy ? STOCK_API + '/klines?' : BINANCE + '/api/v3/klines?') + q;
  function pickRoute() {
    if (viaProxy != null) return;
    const p = PropertiesService.getScriptProperties(), saved = p.getProperty('binRoute');
    if (saved && Date.now() - +(saved.split('|')[1] || 0) < 864e5) { viaProxy = saved[0] === 'p'; return; }
    const r = http(BINANCE + '/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1');
    viaProxy = r.code !== 200;
    if (viaProxy) { const q = http(STOCK_API + '/klines?symbol=BTCUSDT&interval=1d&limit=1'); if (q.code !== 200) throw new Error('a Binance recusa o Google (' + r.code + ') e a Cloudflare (' + q.code + '): põe o endereço do intermediário (Vercel) na página Alertas da app'); }
    p.setProperty('binRoute', (viaProxy ? 'p' : 'd') + '|' + Date.now());
  }
  // pelo intermediário no Vercel (Dublin): um pedido por ativo com todos os timeframes
  function relayCandles(relay, syms, tfs, edits) {
    const base = relay.replace(/\/+$/, '') + '/api/velas?';
    const api = [...new Set(tfs.map((id) => (C.MAGG[id] ? '1M' : id)))].filter((id) => API_IV[id]);
    const res = UrlFetchApp.fetchAll(syms.map((s) => ({ url: base + 'symbol=' + s + '&i=' + api.join(',') + '&limit=1000', muteHttpExceptions: true })));
    const out = {};
    const conv = (rows) => rows.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], ct: r[6] }));
    res.forEach((r, k) => {
      const s = syms[k], o = (out[s] = {});
      if (r.getResponseCode() !== 200) { o._err = 'intermediário ' + r.getResponseCode(); return; }
      const j = JSON.parse(r.getContentText());
      for (const id of api) {
        const v = j[id];
        if (!Array.isArray(v)) { o._err = (v && v.error) || ('sem velas ' + id); return; }
        let cs = conv(v);
        const need = Math.min(...tfs.filter((t) => (C.MAGG[t] ? '1M' : t) === id).map((t) => C.earliestEdit(edits[s + '|' + t])));
        for (let g = 0; g < 4 && cs.length && need < cs[0].t; g++) {
          const rr = http(base + 'symbol=' + s + '&i=' + id + '&limit=1000&endTime=' + (cs[0].t - 1));
          if (rr.code !== 200) break; const m = JSON.parse(rr.text)[id]; if (!Array.isArray(m) || !m.length) break; cs = conv(m).concat(cs);
        }
        o[id] = cs;
      }
      for (const id of tfs) if (C.MAGG[id] && o['1M']) o[id] = C.aggregateMonths(o['1M'], C.MAGG[id]);
    });
    return out;
  }
  function cryptoCandles(syms, tfs, edits) {
    const reqs = [], keys = [];
    const api = [...new Set(tfs.map((id) => (C.MAGG[id] ? '1M' : id)))].filter((id) => API_IV[id]);
    pickRoute();
    syms.forEach((s) => api.forEach((id) => { reqs.push({ url: binUrl('symbol=' + s + '&interval=' + API_IV[id] + '&limit=1000'), muteHttpExceptions: true }); keys.push([s, id]); }));
    const res = reqs.length ? UrlFetchApp.fetchAll(reqs) : [], out = {};
    res.forEach((r, k) => {
      const [s, id] = keys[k]; out[s] = out[s] || {};
      if (r.getResponseCode() !== 200) { out[s]._err = 'Binance ' + r.getResponseCode() + (viaProxy ? ' (pelo Worker)' : ''); if (!viaProxy) PropertiesService.getScriptProperties().deleteProperty('binRoute'); return; }
      let cs = rowsOf(JSON.parse(r.getContentText()));
      // marcações mais antigas do que as 1000 velas: vai buscar mais história (até 4 páginas)
      const need = Math.min(...tfs.filter((t) => (C.MAGG[t] ? '1M' : t) === id).map((t) => C.earliestEdit(edits[s + '|' + t])));
      for (let g = 0; g < 4 && cs.length && need < cs[0].t; g++) {
        const rr = http(binUrl('symbol=' + s + '&interval=' + API_IV[id] + '&limit=1000&endTime=' + (cs[0].t - 1)));
        if (rr.code !== 200) break; const more = rowsOf(JSON.parse(rr.text)); if (!more.length) break; cs = more.concat(cs);
      }
      out[s][id] = cs;
    });
    for (const s of syms) { const o = out[s] || {}; if (o['1M']) for (const id of tfs) if (C.MAGG[id]) o[id] = C.aggregateMonths(o['1M'], C.MAGG[id]); }
    return out;
  }
  // ações e metais: Yahoo, através do Worker scanner-data (o mesmo que a app usa)
  const Y_IV = { '1M': '1mo', '1w': '1wk', '1d': '1d', '1h': '1h', '15m': '15m', '5m': '5m' };
  const Y_MS = { '1mo': 31 * 864e5, '1wk': 7 * 864e5, '1d': 864e5, '1h': 36e5, '15m': 9e5, '5m': 3e5 };
  const PREFIX = { NASDAQ: '', NYSE: '', AMEX: '', NYSEARCA: '', NYSEAMERICAN: '', CBOE: '', BATS: '', OTC: '', XETR: '.DE', FWB: '.F', GETTEX: '.DE', LSE: '.L', LSIN: '.L', MIL: '.MI', BME: '.MC', SIX: '.SW', OMXSTO: '.ST', OMXHEX: '.HE', OMXCOP: '.CO', OSL: '.OL', TSX: '.TO', ASX: '.AX', VIE: '.VI', WSE: '.WA', ATHEX: '.AT', ISE: '.IR', EURONEXTLISBON: '.LS' };
  function yahooSym(s) {
    if (C.ADJF && C.ADJF[s]) return C.ADJF[s];
    const p = PropertiesService.getScriptProperties(), map = JSON.parse(p.getProperty('ymap') || '{}');
    if (map[s]) return map[s];
    let y = s; const m = /^([A-Z]+):(.+)$/.exec(s);
    if (m) {
      if (PREFIX[m[1]] != null) y = m[2].replace(/\./g, '-') + PREFIX[m[1]];
      else {
        const r = http(STOCK_API + '/search?q=' + encodeURIComponent(m[2])), res = r.code === 200 ? (JSON.parse(r.text).results || []) : [];
        const hit = res.find((x) => x.type === 'EQUITY' && x.symbol.split('.')[0] === m[2] && /\.(AS|PA|BR|LS|IR|OL)$/.test(x.symbol)) || res.find((x) => x.symbol.split('.')[0] === m[2]) || res[0];
        y = hit ? hit.symbol : m[2];
      }
    }
    map[s] = y; p.setProperty('ymap', JSON.stringify(map)); return y;
  }
  function stockCandles(sym, tfs) {
    const y = yahooSym(sym), ivs = new Set();
    tfs.forEach((id) => { if (Y_IV[id]) ivs.add(Y_IV[id]); if (id === '4h') ivs.add('1h'); if (C.MAGG[id]) ivs.add('1mo'); });
    if (!ivs.size) return {};
    if (ivs.has('1mo') || ivs.has('1wk')) ivs.add('1d');   // o Semanal e o Mensal constroem-se a partir do Diário (opção A)
    const r = http(STOCK_API + '/candles?s=' + encodeURIComponent(y) + '&i=' + [...ivs].join(','));
    if (r.code !== 200) return { _err: 'Yahoo ' + r.code };
    const got = JSON.parse(r.text)[y] || {}, out = {}; C.validateIv(got); C.dailyFix(got); C.intraFix(got); if (C.ADJF && C.ADJF[sym]) C.futAdjust(got); C.deriveWM(got);
    if (got['1d'] && got['1d'].rows) { const dq = C.dataCheck(got['1d'], Date.now()); if (dq.lvl === 'bad') return { _err: 'alertas suspensos — dados suspeitos: ' + dq.msgs.filter((m) => m.lvl === 'bad').map((m) => m.txt).join(' · ') }; }
    for (const id of tfs) {
      const iv = Y_IV[id] || (id === '4h' ? '1h' : C.MAGG[id] ? '1mo' : null); if (!iv || !got[iv] || !got[iv].rows) continue;
      const rows = got[iv].rows;
      let cs = rows.map((q, k) => ({ t: q[0], ct: (rows[k + 1] ? rows[k + 1][0] : q[0] + Y_MS[iv]) - 1, o: q[1], h: q[2], l: q[3], c: q[4], v: q[5] }));
      { const g1 = got['1d'] || got[iv]; C.stockCloseFix(cs, iv, sym, g1.tz, g1.off); }
      if (id === '4h') cs = C.aggregateSession(cs, 4);
      if (C.MAGG[id]) cs = C.aggregateMonths(cs, C.MAGG[id]);
      out[id] = cs;
    }
    return out;
  }

  // ---------- ativos sintéticos (STABLE.D): um ponto da CoinGecko por volta; histórico na conta ----------
  function synthHist(a, sym) {
    const h = {}, K = SYN.keyOf(sym);
    for (const tf of SYN.HIST_TFS) { const j = fsGet(a, 'meta/' + K + '_' + tf); if (j) { try { h[tf] = JSON.parse(j); } catch (e) {} } }
    return h;
  }
  // uma só chamada à CoinGecko por volta serve todos os sintéticos (STABLE.D, TOTAL)
  function synthRecord(a, A, hb, now, syms) {
    const r = http('https://api.coingecko.com/api/v3/global' + (A.cgKey ? '?x_cg_demo_api_key=' + encodeURIComponent(A.cgKey) : ''));
    let j = null;
    if (r.code !== 200) hb.err.push('CoinGecko ' + r.code + (A.cgKey ? '' : ' — põe a chave grátis na página Alertas'));
    else { try { j = JSON.parse(r.text); } catch (e) {} }
    const out = {};
    for (const sym of syms) {
      const K = SYN.keyOf(sym);
      let live = []; try { live = JSON.parse(fsGet(a, 'meta/' + K + '_live') || '[]'); } catch (e) {}
      if (j) { const v = SYN.cgValue(sym, j); if (v == null) hb.err.push('CoinGecko sem valor para ' + sym); else live.push([now, v]); }
      let hist = null;
      // uma vez por dia: os pontos com mais de 3 dias passam para o histórico (o ficheiro de pontos fica pequeno)
      if (live.length && now - live[0][0] > 4 * 864e5) {
        hist = synthHist(a, sym);
        const c = SYN.consolidate(hist, live, now);
        for (const tf of SYN.HIST_TFS) if (c.hist[tf] && c.hist[tf].length) { const e = fsSet(a, 'meta/' + K + '_' + tf, JSON.stringify(c.hist[tf])); if (e) hb.err.push(e); }
        hist = c.hist; live = c.live;
      }
      const e = fsSet(a, 'meta/' + K + '_live', JSON.stringify(live)); if (e) hb.err.push(e);
      out[sym] = { live, hist };
    }
    return out;
  }

  // ---------- uma volta ----------
  function vigiar(cfg) {
    const t0 = Date.now(), now = t0;
    // onde corre: 'gas' (Google Apps Script, por defeito) ou 'server' (servidor próprio, sem os limites do Google)
    const host = cfg && cfg.host === 'server' ? 'server' : 'gas';
    const LIM = Object.assign({ maxDl: MAX_ASSETS, maxAn: MAX_AN, budget: BUDGET, timeMax: TIME_MAX, dayMs: 80 * 6e4, capMin: 6, capMax: 24 }, host === 'server' ? { maxDl: 400, maxAn: 400, budget: 3000, timeMax: 270e3, dayMs: 1e12, capMin: 400, capMax: 400 } : {}, (cfg && cfg.lim) || {});
    const a = auth(cfg.chave);
    // quem está a vigiar: se o servidor correu há menos de 15 min, o vigia do Google não faz nada (fica de reserva — assume sozinho se o servidor parar)
    let vh = null; try { vh = JSON.parse(fsGet(a, 'meta/vhost') || 'null'); } catch (e) {}
    if (host === 'gas' && vh && vh.host === 'server' && now - (vh.at || 0) < 15 * 6e4) return { skip: 'o servidor está a vigiar' };
    const takeover = !!(vh && vh.host && vh.host !== host);
    const sj = fsGet(a, 'meta/settings');
    const S = Object.assign({}, DEF, sj ? JSON.parse(sj) : {});
    try { SYN.monMigrate(S); } catch (e) {}
    if (!S.uniV2) { S.uniStruct = true; S.uniSens = { ctx: 3, trig: 1 }; S.uniSensPer = {}; }   // uma estrutura por gráfico (igual à app nova), mesmo antes de a abrires   // 15m/5m só nos ativos com intraday (BTC), mesmo antes de abrires a app nova
    const A = Object.assign({}, C.A_DEF, S.alerts || {}); A.setups = A.setups || {};
    // 🧪 setups só para testes (por defeito o Swing): só no servidor — no Google (reserva) não, para não gastar a quota
    try { C.setTestOnly(host === 'server' ? (Array.isArray(S.tstOnly) ? S.tstOnly : ['Swing']) : []); } catch (e) {}
    // memória do vigia (o que já foi avisado): fica neste vigia e também na conta; quando o outro vigia estava ativo, começa pela memória da conta (sem avisos repetidos)
    let st = takeover ? null : loadState();
    if (!st) { try { st = JSON.parse(fsGet(a, 'meta/vstate') || 'null'); } catch (e) { st = null; } }
    const first = !st;
    st = st || { seen: {}, trk: [], cur: 0, known: {}, log: [] };
    st.known = st.known || {}; st.log = st.log || []; st.sig = st.sig || [];
    const favs = (S.favs || []).slice();
    const hb = { lastRun: now, favs: favs.length, done: [], err: [], host };
    const keep = () => { saveState(st); try { const e1 = fsSet(a, 'meta/vstate', JSON.stringify(st)); if (e1) hb.err.push('memória: ' + e1); fsSet(a, 'meta/vhost', JSON.stringify({ host, at: now })); } catch (e) { hb.err.push('memória: ' + (e.message || e)); } };
    if (!A.on || !A.tgToken || !A.tgChat) {
      hb.off = !A.on ? 'alertas desligados na app' : 'falta ligar o Telegram na app';
      fsSet(a, 'meta/alertlog', JSON.stringify(Object.assign(hb, { log: st.log, sig: st.sig }))); keep(); return hb;
    }
    if (takeover) { try {
      if (host === 'gas' && vh.host === 'server') tg(A, '⚠️ <b>O servidor do vigia parou</b> (última volta há ' + Math.round((now - (vh.at || 0)) / 6e4) + ' min).\nO vigia do Google assumiu, por agora — com os limites do Google (menos ativos por volta). Vê se o servidor está ligado.');
      else if (host === 'server') tg(A, '🖥️ <b>O vigia está a correr no servidor.</b>\nO vigia do Google fica de reserva: só assume se o servidor parar mais de 15 min.');
    } catch (e) {} }
    st.trk = st.trk.filter((x) => favs.indexOf(x.sym) >= 0);
    const edits = {};
    try { fsList(a, 'edits').forEach((f) => { const k = f.key && f.key.stringValue, j = f.json && f.json.stringValue; if (k && j) { try { edits[k] = C.deserEd(JSON.parse(j)); } catch (e) {} } }); }
    catch (e) { hb.err.push(String(e.message || e)); }
    // 🧪 trades de teste: lidas da conta no início da volta e gravadas no fim (se a leitura falhar, esta volta não mexe nos testes)
    // dois documentos: meta/testsx (trades abertas e o que já foi visto — pequeno, lido em cada volta) e meta/tests (as fechadas — só quando fecha alguma)
    try { const tj = fsGet(a, 'meta/testsx'); st.tx = tj ? JSON.parse(tj) : { v: 1, since: now, open: [], seen: {}, lnSeen: {} }; if (!Array.isArray(st.tx.open)) st.tx.open = []; st.tx.seen = st.tx.seen || {}; st.tx.lnSeen = st.tx.lnSeen || {}; st.tx.since = st.tx.since || now; st.tx.newDone = []; if (!tj) st.tx.dirty = true; try { const rj = fsGet(a, 'meta/rsx'); st.tx.rs = rj ? JSON.parse(rj) : null; } catch (e) { st.tx.rs = null; } }
    catch (e) { st.tx = null; hb.err.push('testes: ' + (e.message || e)); }
    const tfs = C.neededTfs(S, A);
    const relay = String(A.relay || '').trim();
    // cada favorito é uma análise; cada ativo diferente (as pernas dos rácios incluídas) é um download, feito uma só vez por volta
    const legsOf = (s) => (C.isRatio(s) ? s.split('/') : [s]);
    const synSyms = [...new Set(favs.flatMap((s) => s.split('/')).filter(SYN.isSynth))];
    const syn = synSyms.length ? synthRecord(a, A, hb, now, synSyms) : null;
    const anyRatio = favs.some(C.isRatio), ftfs = anyRatio ? [...new Set(tfs.concat(C.baseTfs(tfs)))] : tfs;
    const costOf = (s) => (isCrypto(s) && !relay ? new Set(ftfs.map((id) => (C.MAGG[id] ? '1M' : id))).size : 1);
    // primeiro os ativos com setups a seguir (o toque no FVG não pode esperar), depois os outros à vez
    // só os favoritos com algum alerta ligado são analisados (os outros ficam só na app)
    const act = favs.filter((s) => C.anyOn(A, s, S) || st.trk.some((x) => x.sym === s) || (st.tgw || []).some((x) => x.sym === s));
    hb.act = act.length;
    // monitorização: cada favorito só é analisado quando "lhe toca" (5m a cada volta; 15m depois de fechar uma vela de 15m; 1H/4H de hora a hora)
    st.lastAn = st.lastAn || {};
    // o ICT num timeframe mais baixo do que a monitorização do ativo puxa a monitorização para baixo (ex.: ICT no 15m → analisado a cada vela de 15m)
    // ICT só nas tuas linhas: quando o preço está perto (< 1%) de uma linha tua com ICT ligado, o ativo é visto ao ritmo do timeframe ICT mais curto escolhido em "As tuas linhas" (ex.: 5m) — longe das linhas, volta ao ritmo normal
    const icLn = (s) => { try { if (!S.ictV2 && ((S.ictA || {})[s] || []).length) return null; const t = C.ictLineTfs(S, s); if (!t.length) return null; const q = qOf(s); if (!q || !(q.p > 0)) return null;
      const near = ((S.lines || {})[s] || []).filter((l) => C.ictLnOn(l) && C.lnLive(l, now)).some((l) => { const v = C.lnAtT(l, now); return [v(0)].concat(l.type === 'chan' ? [v(l.off || 0)] : []).some((x) => x > 0 && Math.abs(x - q.p) / q.p < 0.01); });
      return near ? t[0] : null; } catch (e) { return null; } };
    const monX = (s) => { const m = SYN.monOf(S, s), ip = S.ictV2 ? C.ictPOf(S, s) : undefined, t = ip !== undefined ? (ip && ip.st.length ? ip.tfs : []) : ((S.ictA || {})[s] || []), lo = ['5m', '15m', '1h', '4h'].find((x) => t.indexOf(x) >= 0); let r = lo && SYN.MON_MS[lo] < (SYN.MON_MS[m] || 36e5) ? lo : m; const il = icLn(s); if (il && SYN.MON_MS[il] && SYN.MON_MS[il] < (SYN.MON_MS[r] || 36e5)) r = il; return r; };
    const due = (s) => { const ev = SYN.monEvery(monX(s)), l = st.lastAn[s]; return !ev || !l || Math.floor(now / ev) > Math.floor(l / ev); };
    // ---- #208 · cotações rápidas: UM pedido para todas as cripto (Binance, preço e máx./mín. de 24 h) e um por cada 50 ações (worker → Yahoo, com o máx./mín. do dia e a hora do último negócio)
    const quick = {};
    if (!relay) try { const cs = [...new Set(act.flatMap(legsOf).filter((x) => isCrypto(x) && !SYN.isSynth(x)))];
      if (cs.length) pickRoute();   // a Binance pode recusar o Google: nesse caso vai pelo Worker
      for (let i = 0; i < cs.length; i += 100) { const q = 'symbols=' + encodeURIComponent(JSON.stringify(cs.slice(i, i + 100))), r = http(viaProxy ? STOCK_API + '/ticker?' + q : BINANCE + '/api/v3/ticker/24hr?type=MINI&' + q);
        if (r.code === 200) JSON.parse(r.text).forEach((q) => { if (+q.lastPrice > 0) quick[q.symbol] = { p: +q.lastPrice, h: +q.highPrice, l: +q.lowPrice }; }); else hb.err.push('cotações cripto: ' + r.code); } }
    catch (e) { hb.err.push('cotações cripto: ' + (e.message || e)); }
    try { const eq = [...new Set(act.flatMap(legsOf).filter((x) => !isCrypto(x) && !SYN.isSynth(x)))].map((x) => [x, yahooSym(x)]).filter(([, y]) => /^[A-Za-z0-9.\-=^]{1,20}$/.test(y));
      for (let i = 0; i < eq.length; i += 50) { const g = eq.slice(i, i + 50), r = http(STOCK_API + '/quotes?s=' + g.map(([, y]) => encodeURIComponent(y)).join(','));
        if (r.code === 200) { const j = JSON.parse(r.text); g.forEach(([x, y]) => { if (j[y] && j[y].p > 0) quick[x] = j[y]; }); } else hb.err.push('cotações ações: ' + r.code); } }
    catch (e) { hb.err.push('cotações ações: ' + (e.message || e)); }
    const qOf = (s) => { if (!C.isRatio(s)) return quick[s] || null; const [a1, b1] = s.split('/'), A1 = quick[a1], B1 = quick[b1]; if (!A1 || !B1) return null;
      return { p: A1.p / B1.p, h: A1.h && B1.l ? A1.h / B1.l : A1.p / B1.p, l: A1.l && B1.h ? A1.l / B1.h : A1.p / B1.p, t: A1.t && B1.t ? Math.max(A1.t, B1.t) : null }; };
    // há preço novo desde a última análise? (ações com a bolsa fechada: não — só se analisam uma vez depois do fecho)
    const fresh = (s) => { const q = qOf(s), l = st.lastAn[s]; return !(q && q.t && l && q.t < l); };
    // níveis dos alertas (preço, linhas, canais) neste momento — aproximação pelo tempo, só para decidir quem vê primeiro
    const lvls = (s) => { const out = []; ((S.pAlerts || {})[s] || []).forEach((p) => { if (p && p.p > 0) out.push(+p.p); });
      ((S.lines || {})[s] || []).filter((l) => l.alert && C.lnLive(l, now)).forEach((l) => { try { const v = C.lnAtT(l, now); out.push(v(0)); if (l.type === 'chan') out.push(v(l.off || 0)); } catch (e) {} });
      return out.filter((x) => x > 0 && isFinite(x)); };
    // "quente": o preço está a menos de 3% de um nível, ou o máx./mín. recente já lhe tocou → vê nesta volta; "frio": vê à vez, pelo menos de hora a hora
    const isHot = (s) => { const q = qOf(s); if (!q) return true; return lvls(s).some((v) => Math.abs(v - q.p) / q.p < 0.03 || (q.l > 0 && q.h > 0 && q.l <= v && v <= q.h)); };
    const byAge = (xs) => xs.slice().sort((x, y) => (st.lastAn[x] || 0) - (st.lastAn[y] || 0));   // quem está há mais tempo sem ser visto vai primeiro (nenhum fica esquecido)
    const touch = act.filter((s) => C.hasTouch(S, s) && fresh(s)), hotT = byAge(touch.filter(isHot)), coldT = byAge(touch.filter((s) => !isHot(s) && now - (st.lastAn[s] || 0) >= 55 * 6e4));
    // ordem: setups seguidos → alertas 🔔 perto do preço → alertas 🔔 longe e sem ser vistos há ~1 hora (os mais antigos primeiro) → o resto à vez
    const order = [...new Set(st.trk.map((x) => x.sym).concat(hotT, coldT))].filter((s) => act.indexOf(s) >= 0), rotK = {};
    for (let k = 0; k < act.length; k++) { const s = act[(st.cur + k) % act.length]; if (order.indexOf(s) < 0 && due(s) && fresh(s)) { order.push(s); rotK[s] = k; } }
    hb.due = order.length; hb.quick = Object.keys(quick).length; hb.hot = hotT.length; hb.touch = act.filter((s) => C.hasTouch(S, s)).length;
    // ativos que ficaram tempo a mais sem ser vistos (com a bolsa aberta) — a app mostra-os na página Alertas
    hb.stale = act.filter((s) => fresh(s)).map((s) => { const ev = Math.max(2 * 36e5, 3 * (SYN.monEvery(monX(s)) || 0)), l = st.lastAn[s] || 0; return l && now - l > ev ? [s, Math.round((now - l) / 6e4)] : null; }).filter(Boolean).sort((x, y) => y[1] - x[1]).slice(0, 10);
    // quantos ativos cabem nesta volta: o Google dá ~90 min de execução por dia; a app reparte o que falta pelas voltas que faltam até à meia-noite (UTC),
    // pelo tempo médio que cada análise tem levado — com a bolsa fechada as voltas são leves e sobra para as horas de bolsa (entre 6 e 24 ativos por volta)
    const dKey = Math.floor(now / 864e5); if (!st.rt || st.rt.d !== dKey) st.rt = { d: dKey, ms: 0 };
    const perAn = Math.max(300, st.avgAn || 1200), leftMs = Math.max(0, LIM.dayMs - st.rt.ms), leftRounds = Math.max(1, Math.ceil(((dKey + 1) * 864e5 - now) / 3e5));
    const cap = Math.max(LIM.capMin, Math.min(LIM.capMax, Math.floor(leftMs / leftRounds / perAn))); hb.cap = cap;
    const batch = [], dl = new Set(); let used = 0;
    for (const s of order) {
      const nw = legsOf(s).filter((x) => !dl.has(x)), c = nw.reduce((n, x) => n + costOf(x), 0);
      if (batch.length && (used + c > LIM.budget || dl.size + nw.length > Math.max(LIM.maxDl, cap) || batch.length >= Math.max(LIM.maxAn, cap + 6))) break;
      batch.push(s); nw.forEach((x) => dl.add(x)); used += c;
    }
    batch.forEach((s) => { st.lastAn[s] = now; });
    for (const k of Object.keys(st.lastAn)) if (favs.indexOf(k) < 0) delete st.lastAn[k];
    // a rotação avança só até ao último ativo que entrou POR ELA (antes avançava também pelos 🔔 e saltava ativos)
    const rk = batch.filter((s) => rotK[s] != null).map((s) => rotK[s]);
    st.cur = act.length ? (st.cur + (rk.length ? Math.max(...rk) + 1 : 0)) % act.length : 0;
    hb.dl = dl.size; hb.an = batch.length; hb.maxDl = LIM.maxDl; hb.maxAn = LIM.maxAn;
    hb.needDl = new Set([].concat(...act.map(legsOf))).size;
    const legs = [...dl], crypto = legs.filter(isCrypto);
    const synH = {}; if (syn) for (const k in syn) if (syn[k].hist) synH[k] = syn[k].hist;
    // 15m e 5m só se descarregam para os ativos vigiados a partir deles (por defeito só o BTC)
    const lowMs = {}; batch.forEach((s) => { const ms = SYN.MON_MS[monX(s)] || 0; legsOf(s).forEach((x) => { lowMs[x] = Math.min(lowMs[x] == null ? 1e15 : lowMs[x], ms); }); });
    const tfsFor = (x) => ftfs.filter((id) => !(id === '15m' || id === '5m') || (C.TF_MS[id] || 0) >= (lowMs[x] == null ? 0 : lowMs[x]));
    const cdata = {}, cgrp = {}; crypto.forEach((x) => { const k = tfsFor(x).join(','); (cgrp[k] = cgrp[k] || []).push(x); });
    for (const k in cgrp) { const t = k ? k.split(',') : []; Object.assign(cdata, relay ? relayCandles(relay, cgrp[k], t, edits) : cryptoCandles(cgrp[k], t, edits)); }
    const sdata = {};
    const legData = (x) => { if (SYN.isSynth(x)) { const sy = syn && syn[x]; if (!sy) return { _err: 'sem dados' }; if (!synH[x]) synH[x] = synthHist(a, x); if (!Object.keys(synH[x]).length && !sy.live.length) return { _err: 'importa o histórico (CSV do TradingView) na app' }; return SYN.build(synH[x], sy.live, tfsFor(x)); } if (isCrypto(x)) return cdata[x] || { _err: 'sem dados' }; if (!sdata[x]) { try { sdata[x] = stockCandles(x, tfsFor(x)); } catch (e) { sdata[x] = { _err: String(e.message || e) }; } } return sdata[x]; };
    const msgs = [], fires = [];
    for (const s of batch) {
      if (Date.now() - t0 > LIM.timeMax) { hb.err.push('sem tempo para ' + s); break; }
      try {
        let raw;
        if (C.isRatio(s)) { const [A1, B1] = s.split('/'); raw = C.ratioRaw(legData(A1), legData(B1), tfs, isCrypto(A1) || !isCrypto(B1)); }
        else raw = legData(s);
        if (raw._err) { hb.err.push(s + ': ' + raw._err); continue; }
        st.silent = first || !st.known[s];
        const out = C.evaluateAsset(s, raw, S, A, edits, st, now);
        st.known[s] = st.known[s] || now;
        out.forEach((m) => msgs.push(m));
        hb.done.push(s);
      } catch (e) { hb.err.push(s + ': ' + (e.message || e)); }
    }
    st.silent = false;
    // resultados das empresas: as datas vêm do worker de 12 em 12 h (só ações; o worker responde "none" aos outros)
    try {
      if (A.earnOn !== false) {
        const eq = favs.filter((s) => !C.isRatio(s) && !isCrypto(s) && !SYN.isSynth(s) && /^[A-Za-z0-9.\-]{1,15}$/.test(s));
        if (eq.length && (!st.earnAt || now - st.earnAt > 12 * 36e5)) {
          const got = {};
          for (let i = 0; i < eq.length; i += 25) { const r = http(STOCK_API + '/earnings?s=' + eq.slice(i, i + 25).map(encodeURIComponent).join(',')); if (r.code === 200) Object.assign(got, JSON.parse(r.text)); }
          st.earn = {}; for (const k in got) if (got[k] && got[k].t) st.earn[k] = { t: got[k].t, est: !!got[k].est };
          st.earnAt = now;
        }
        if (st.earn) C.earnAlerts(st.earn, S, A, st, now).forEach((m) => msgs.push(m));
      }
    } catch (e) { hb.err.push('resultados: ' + (e.message || e)); }
    if (first) msgs.push({ kind: 'info', sym: '', text: '✅ <b>Vigia ligado</b>\nA vigiar ' + favs.length + ' favoritos de 5 em 5 minutos. A partir de agora recebes aqui os alertas que escolheste na app.' });
    const own = Object.assign({}, S.autoNames || {}, S.names || {});
    for (const m of msgs) {
      if (m.sym) { const n = SYN.nameOf(m.sym, own); if (n && n !== m.sym) m.text = m.text.split('· ' + m.sym + '</b>').join('· ' + n + ' (' + m.sym + ')</b>').split('<b>' + m.sym + ' ·').join('<b>' + n + ' (' + m.sym + ') ·'); }
      m.at = now; if (m.fire) fires.push(Object.assign(m.fire, { at: now, text: m.text })); if (m.fires) m.fires.forEach((x) => fires.push(Object.assign(x, { at: now, text: m.text })));
      if (!m.noTg) { const e = tg(A, m.text + linkLine(A, m), m); if (e) hb.err.push(e); }
      st.log.unshift({ at: now, kind: m.kind, sym: m.sym, text: m.text, tg: !m.noTg });
      // aba Sinais: cada aviso fica enquanto for válido (tempo pelo timeframe; os de estado, a app confirma ao vivo)
      if (m.sym && m.kind !== 'info') st.sig.unshift({ at: now, kind: m.kind, sym: m.sym, tf: m.tf || tfFromText(m.text) || '1d', su: m.su || null, sync: m.sync || undefined, lo: m.lo, hi: m.hi, bd: m.bd, tg: !m.noTg, text: String(m.text || '').slice(0, 700) });
    }
    st.log = st.log.slice(0, 200);
    st.sig = (st.sig || []).filter((x) => now - x.at < (SIG_EXP[x.tf] || 14 * 864e5)).slice(0, 700);
    // alertas 🔔 disparados (linhas e preços): ficam na conta (meta/fired) para a app mostrar na aba 🔔 e desligar os de "uma vez"
    try {
      const dsig = JSON.stringify([S.firedClr || 0, (S.firedDel || []).length, (S.firedDel || []).slice(-3)]);
      if (fires.length || dsig !== st.fdsig) {
        let fl = []; try { fl = JSON.parse(fsGet(a, 'meta/fired') || '[]'); } catch (e) {}
        const del = new Set(S.firedDel || []), clr = +S.firedClr || 0, seen = new Set();
        fl = fires.concat(fl).filter((x) => x && x.k && !del.has(x.k) && x.at > clr && !seen.has(x.k) && seen.add(x.k)).slice(0, 150);
        const e = fsSet(a, 'meta/fired', JSON.stringify(fl)); if (e) hb.err.push(e); else st.fdsig = dsig;
      }
    } catch (e) { hb.err.push('alertas 🔔: ' + (e.message || e)); }
    // 🧪 grava as trades de teste (só se algo mudou); as de ativos que saíram dos favoritos deixam de contar
    try { const TX = st.tx; if (TX) { const n0 = TX.open.length; TX.open = TX.open.filter((t) => favs.indexOf(t.sym) >= 0); if (TX.open.length !== n0) TX.dirty = true;
      const all = (TX.newDone || []).concat(TX.pend || []);
      if (all.length) { let ok = false; try { const dj = JSON.parse(fsGet(a, 'meta/tests') || 'null'); const done = all.concat((dj && dj.done) || []).slice(0, 1500); const e = fsSet(a, 'meta/tests', JSON.stringify({ v: 1, done, at: now })); if (e) hb.err.push('testes: ' + e); else ok = true; } catch (e) { hb.err.push('testes: ' + (e.message || e)); }
        TX.pend = ok ? [] : all.slice(0, 300); TX.dirty = true; }   // se a gravação falhar, as fechadas ficam guardadas para a volta seguinte (nada se perde)
      if (TX.dirty) { for (const k of Object.keys(TX.seen)) if (now - TX.seen[k] > 120 * 864e5) delete TX.seen[k]; for (const k of Object.keys(TX.lnSeen)) if (now - TX.lnSeen[k] > 400 * 864e5) delete TX.lnSeen[k];
        delete TX.rs; const o = { v: 1, since: TX.since, open: TX.open, seen: TX.seen, lnSeen: TX.lnSeen, mkt: TX.mkt || undefined, pend: TX.pend && TX.pend.length ? TX.pend : undefined, at: now }; const e = fsSet(a, 'meta/testsx', JSON.stringify(o)); if (e) hb.err.push('testes: ' + e); }
      hb.tx = { open: TX.open.length, closed: (TX.newDone || []).length }; } } catch (e) { hb.err.push('testes: ' + (e.message || e)); }
    delete st.tx;
    C.pruneState(st, now);
    for (const k of Object.keys(st.known)) if (favs.indexOf(k) < 0) delete st.known[k];
    if (st.sma) for (const k of Object.keys(st.sma)) if (favs.indexOf(k.split('|')[0]) < 0) delete st.sma[k];
    if (st.ln) for (const k of Object.keys(st.ln)) if (favs.indexOf(k.split('|')[0]) < 0) delete st.ln[k];
    if (st.tgw) st.tgw = st.tgw.filter((x) => favs.indexOf(x.sym) >= 0);
    for (const o of [st.fibz, st.kc, st.rev, st.ta, st.tt]) if (o) for (const k of Object.keys(o)) if (favs.indexOf(k.split('|')[0]) < 0) delete o[k];
    { const ms = Date.now() - t0; try { st.rt.ms += ms; if (hb.done && hb.done.length) st.avgAn = Math.round(0.8 * (st.avgAn || ms / hb.done.length) + 0.2 * (ms / hb.done.length)); } catch (e) {} }   // tempo gasto hoje (quota diária do Google)
    keep();
    hb.ms = Date.now() - t0;
    const e = fsSet(a, 'meta/alertlog', JSON.stringify(Object.assign(hb, { log: st.log, sig: st.sig })));
    if (e) console.log(e);
    return hb;
  }
  function testar(cfg) {
    const a = auth(cfg.chave), sj = fsGet(a, 'meta/settings'), S = Object.assign({}, DEF, sj ? JSON.parse(sj) : {});
    const A = Object.assign({}, C.A_DEF, S.alerts || {});
    if (!A.tgToken || !A.tgChat) throw new Error('falta ligar o Telegram na página Alertas da app');
    const e = tg(A, '🔔 <b>Teste do vigia</b>\n' + (cfg && cfg.host === 'server' ? 'O servidor' : 'O Apps Script') + ' consegue ler a tua conta e falar com o Telegram. Favoritos: ' + (S.favs || []).length + '.');
    if (e) throw new Error(e);
    return 'ok';
  }
  function reset() { PropertiesService.getScriptProperties().deleteAllProperties(); CacheService.getScriptCache().remove('idtok'); }
  root.MSS_ALERTAS = { vigiar, testar, reset, version: '1' };
})(typeof window !== 'undefined' ? window : globalThis);
