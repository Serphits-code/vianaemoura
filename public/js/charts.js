/* ============================================================
   SHARED DATA ENGINE & DASHBOARD CHARTS (PANEL + RETRATO)
   ============================================================ */
(function (global) {
  const PLANNED_FIELDS = ['cadastros', 'montados', 'avaliados', 'aprovados', 'lotes', 'contratados'];
  const METRIC_FIELDS = [
    'cadastros', 'montados', 'avaliados', 'aprovados', 'reversao',
    'lotes', 'nato', 'contratados', 'condicionados', 'reprovados', 'desistentes'
  ];

  const ESTEIRA_STEPS = [
    { key: 'paraEnquadrar', label: 'Para Enquadrar', tag: 'Imobiliária', desc: 'Escolha subiu para imobiliária; aguardando envio à Caixa.', color: '#64748b', badgeCls: 'badge-gray' },
    { key: 'enquadrado', label: 'Enquadrado', tag: 'Caixa D+2', desc: 'Enviado ao sistema Caixa; prazo médio de D+2 para conformidade.', color: '#0284c7', badgeCls: 'badge-info' },
    { key: 'conforme', label: 'Conforme', tag: 'Liberado', desc: 'Conformidade emitida; contrato pronto para rodar e assinar.', color: '#E4A123', badgeCls: 'badge-amber' },
    { key: 'pendente', label: 'Pendente para Enquadrar', tag: 'Pendência', desc: 'Devolvido antes de enquadrar (ex.: erro de assinatura na escolha).', color: '#d97706', badgeCls: 'badge-amber' },
    { key: 'inconforme', label: 'Inconforme', tag: 'Devolvido', desc: 'Retornou da Caixa com pendência; requer correção e reenvio.', color: '#B93136', badgeCls: 'badge-red' },
    { key: 'contratado', label: 'Contratado', tag: 'Assinado', desc: 'Contrato efetivamente assinado com a Caixa.', color: '#059669', badgeCls: 'badge-green' }
  ];

  function fmtNum(n) { return Math.round(Number(n || 0)).toLocaleString('pt-BR'); }
  function fmtDec(n) { return Number(n || 0).toFixed(1).replace('.', ','); }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  }

  function hasAnyRealizedValue(row) {
    if (!row) return false;
    return METRIC_FIELDS.some((f) => row[f] !== null && row[f] !== undefined && row[f] !== '');
  }

  function getRawPlannedMap(state, month, projId) {
    if (projId !== 'geral' || month.geralMode === 'direct') {
      return (month.planned && month.planned[projId]) || {};
    }
    const summed = {};
    month.days.forEach((d) => {
      const dk = String(d);
      const row = {};
      PLANNED_FIELDS.forEach((f) => {
        let hasVal = false;
        let total = 0;
        state.projects.forEach((p) => {
          const v = month.planned && month.planned[p.id] && month.planned[p.id][dk] ? month.planned[p.id][dk][f] : null;
          if (v !== null && v !== undefined && v !== '') {
            hasVal = true;
            total += Number(v);
          }
        });
        row[f] = hasVal ? total : null;
      });
      summed[dk] = row;
    });
    return summed;
  }

  function getEffectivePlannedCurve(state, month, projId) {
    const raw = getRawPlannedMap(state, month, projId);
    const days = month.days;
    const curve = {};
    days.forEach((d) => { curve[d] = {}; });

    PLANNED_FIELDS.forEach((f) => {
      const known = [];
      days.forEach((d, idx) => {
        const v = raw[String(d)] ? raw[String(d)][f] : null;
        if (v !== null && v !== undefined && v !== '') known.push({ idx, val: Number(v) });
      });
      if (known.length === 0) {
        days.forEach((d) => { curve[d][f] = 0; });
        return;
      }
      days.forEach((d, idx) => {
        const exact = known.find((k) => k.idx === idx);
        if (exact) { curve[d][f] = exact.val; return; }
        let prev = null, next = null;
        for (const k of known) {
          if (k.idx < idx) prev = k;
          if (k.idx > idx && !next) next = k;
        }
        if (!prev && next) curve[d][f] = Math.round(((idx + 1) / (next.idx + 1)) * next.val);
        else if (prev && next) {
          const t = (idx - prev.idx) / Math.max(1, next.idx - prev.idx);
          curve[d][f] = Math.round(prev.val + t * (next.val - prev.val));
        } else if (prev) curve[d][f] = prev.val;
        else curve[d][f] = 0;
      });
    });
    return curve;
  }

  function getFinalGoalsFromPlanned(state, month, projId) {
    const curve = getEffectivePlannedCurve(state, month, projId);
    const lastDay = month.days[month.days.length - 1];
    const end = curve[lastDay] || {};
    const wDays = month.weeklyDays || [];
    const weeklyCont = wDays.map((wd) => (curve[wd] ? curve[wd].contratados : 0));
    return {
      cadastros: end.cadastros || 0,
      montados: end.montados || 0,
      avaliados: end.avaliados || 0,
      aprovados: end.aprovados || 0,
      lotes: end.lotes || 0,
      contratados: end.contratados || 0,
      weeklyCont: weeklyCont.length === 4 ? weeklyCont : [0, 0, 0, end.contratados || 0]
    };
  }

  function getRawRealizedMap(state, month, projId) {
    if (projId !== 'geral' || month.geralMode === 'direct') {
      return (month.entries && month.entries[projId]) || {};
    }
    const summed = {};
    const activeDays = new Set();
    state.projects.forEach((p) => {
      const pm = (month.entries && month.entries[p.id]) || {};
      Object.keys(pm).forEach((dk) => {
        if (hasAnyRealizedValue(pm[dk])) activeDays.add(Number(dk));
      });
    });

    Array.from(activeDays).sort((a, b) => a - b).forEach((d) => {
      const row = { obs: '' };
      METRIC_FIELDS.forEach((f) => { row[f] = 0; });
      state.projects.forEach((p) => {
        const pm = (month.entries && month.entries[p.id]) || {};
        const pDays = Object.keys(pm).map(Number).filter((x) => x <= d && hasAnyRealizedValue(pm[String(x)])).sort((a, b) => a - b);
        if (pDays.length > 0) {
          const last = pm[String(pDays[pDays.length - 1])];
          METRIC_FIELDS.forEach((f) => { row[f] += Number(last[f] || 0); });
        }
      });
      summed[String(d)] = row;
    });
    return summed;
  }

  function getLatestSnapshot(state, month, projId) {
    const rawMap = getRawRealizedMap(state, month, projId);
    const daysFilled = Object.keys(rawMap)
      .map(Number)
      .filter((d) => month.days.includes(d) && hasAnyRealizedValue(rawMap[String(d)]))
      .sort((a, b) => a - b);

    const map = {};
    const running = {};
    METRIC_FIELDS.forEach((f) => { running[f] = 0; });
    daysFilled.forEach((d) => {
      const src = rawMap[String(d)];
      const out = { obs: src.obs || '' };
      METRIC_FIELDS.forEach((f) => {
        if (src[f] !== null && src[f] !== undefined && src[f] !== '') running[f] = Number(src[f]);
        out[f] = running[f];
      });
      map[String(d)] = out;
    });

    const origin = projId !== 'geral' ? 'individual' : (month.geralMode === 'auto' ? 'auto-sum' : 'direct-geral');
    if (daysFilled.length === 0) {
      const empty = {};
      METRIC_FIELDS.forEach((f) => { empty[f] = 0; });
      return { lastDay: null, lastDayIdx: -1, values: empty, daysFilled: [], origin, map };
    }
    const lastDay = daysFilled[daysFilled.length - 1];
    const lastDayIdx = month.days.indexOf(lastDay);
    return { lastDay, lastDayIdx, values: map[String(lastDay)], daysFilled, origin, map };
  }

  function semClass(pct) {
    if (pct >= 95) return { card: 'sem-green', badge: 'badge-green', color: '#059669', label: 'No Ritmo' };
    if (pct >= 70) return { card: 'sem-amber', badge: 'badge-amber', color: '#E4A123', label: 'Atenção' };
    return { card: 'sem-red', badge: 'badge-red', color: '#B93136', label: 'Abaixo' };
  }

  // Tooltip controller
  function createTooltipHelper(tooltipEl) {
    return {
      show(evt, html) {
        if (!tooltipEl) return;
        tooltipEl.innerHTML = html;
        tooltipEl.style.opacity = '1';
        const pad = 12;
        const r = tooltipEl.getBoundingClientRect();
        let x = evt.clientX + pad;
        let y = evt.clientY - r.height - pad;
        if (x + r.width > window.innerWidth - 10) x = evt.clientX - r.width - pad;
        if (y < 10) y = evt.clientY + pad;
        tooltipEl.style.left = `${x}px`;
        tooltipEl.style.top = `${y}px`;
      },
      hide() {
        if (tooltipEl) tooltipEl.style.opacity = '0';
      }
    };
  }

  function renderDailyChartSvg(svg, titleEl, month, planned, snap, metric, tip) {
    svg.innerHTML = '';
    const labelsMap = { montados: 'Montados', avaliados: 'Avaliados', aprovados: 'Aprovados', lotes: 'Lote Escolhido', contratados: 'Contratados', cadastros: 'Cadastros' };
    if (titleEl) titleEl.textContent = `Curva Diária Acumulada — ${labelsMap[metric]}: Previsto (P) × Realizado (R)`;

    const days = month.days;
    const pVals = days.map((d) => (planned[d] ? Number(planned[d][metric] || 0) : 0));
    const rVals = days.map((d) => (snap.map[String(d)] ? Number(snap.map[String(d)][metric] || 0) : null));
    const maxVal = Math.max(10, Math.max(...pVals), ...rVals.filter((x) => x !== null));
    const maxY = Math.ceil((maxVal * 1.14) / 5) * 5;

    const W = 1000, H = 255, padL = 52, padR = 26, padT = 26, padB = 36;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const innerPad = 24;
    const stepX = (plotW - innerPad * 2) / Math.max(1, days.length - 1);
    const xAt = (i) => padL + innerPad + i * stepX;
    const yAt = (val) => padT + plotH - (val / maxY) * plotH;

    for (let k = 0; k <= 4; k++) {
      const val = Math.round((maxY / 4) * k);
      const y = yAt(val);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#e7e2dd' }));
      const t = svgEl('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', fill: '#6b7280', 'font-size': 11 });
      t.textContent = fmtNum(val);
      svg.appendChild(t);
    }

    (month.weeklyDays || []).forEach((wd, wIdx) => {
      const idx = days.indexOf(wd);
      if (idx < 0) return;
      const x = xAt(idx);
      svg.appendChild(svgEl('line', { x1: x, y1: padT, x2: x, y2: padT + plotH, stroke: wIdx === 3 ? '#f3b5b7' : '#d1fae5', 'stroke-width': 1.5, 'stroke-dasharray': '3,3' }));
      const tag = svgEl('text', { x, y: padT - 7, 'text-anchor': 'middle', fill: wIdx === 3 ? '#B93136' : '#047857', 'font-size': 10, 'font-weight': 800 });
      tag.textContent = wIdx === 3 ? 'FIM' : `S${wIdx + 1}`;
      svg.appendChild(tag);
    });

    const pPath = pVals.map((val, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(val).toFixed(1)}`).join(' ');
    svg.appendChild(svgEl('path', { d: pPath, fill: 'none', stroke: '#9ca3af', 'stroke-width': 2.5, 'stroke-dasharray': '6,4' }));

    const bw = Math.min(24, Math.max(10, stepX * 0.45));
    days.forEach((d, i) => {
      const x = xAt(i);
      const pv = pVals[i];
      const rv = rVals[i];
      const isMilestone = (month.weeklyDays || []).includes(d);

      const lbl = svgEl('text', { x, y: H - 10, 'text-anchor': 'middle', fill: isMilestone ? '#18181b' : '#6b7280', 'font-size': days.length > 22 ? 9.5 : 11, 'font-weight': isMilestone ? 800 : 500 });
      lbl.textContent = days.length > 22 ? `D${d}` : `Dia ${d}`;
      svg.appendChild(lbl);

      if (rv !== null) {
        const ok = rv >= pv;
        const col = ok ? '#059669' : (pv > 0 && rv / pv >= 0.7 ? '#E4A123' : '#B93136');
        const h = (rv / maxY) * plotH;
        const bar = svgEl('rect', { x: x - bw / 2, y: yAt(rv), width: bw, height: Math.max(2, h), fill: col, rx: 4, opacity: 0.92, style: 'cursor:pointer' });
        const prevR = i > 0 ? rVals.slice(0, i).reverse().find((xVal) => xVal !== null) || 0 : 0;
        const delta = rv - prevR;
        bar.addEventListener('mousemove', (e) => tip.show(e, `<strong>Dia ${d}</strong><br/>Previsto (P): <b>${fmtNum(pv)}</b><br/>Realizado (R): <b>${fmtNum(rv)}</b> (${delta >= 0 ? '+' : ''}${delta} no dia)<br/>Desvio: <b>${rv - pv >= 0 ? '+' : ''}${rv - pv}</b>`));
        bar.addEventListener('mouseleave', () => tip.hide());
        svg.appendChild(bar);

        const vTxt = svgEl('text', { x, y: yAt(rv) - 6, 'text-anchor': 'middle', fill: '#18181b', 'font-size': 11, 'font-weight': 800 });
        vTxt.textContent = fmtNum(rv);
        svg.appendChild(vTxt);
      } else {
        const pDot = svgEl('circle', { cx: x, cy: yAt(pv), r: 3.5, fill: '#9ca3af', style: 'cursor:pointer' });
        pDot.addEventListener('mousemove', (e) => tip.show(e, `<strong>Dia ${d} (sem lançamento)</strong><br/>Previsto acumulado (P): <b>${fmtNum(pv)}</b>`));
        pDot.addEventListener('mouseleave', () => tip.hide());
        svg.appendChild(pDot);
      }
    });

    const endLbl = svgEl('text', { x: xAt(days.length - 1), y: yAt(pVals[days.length - 1]) - 8, 'text-anchor': 'end', fill: '#3f3f46', 'font-size': 11, 'font-weight': 800 });
    endLbl.textContent = `Meta: ${fmtNum(pVals[days.length - 1])}`;
    svg.appendChild(endLbl);
  }

  function renderTeamComparisonSection({ state, month, geralGoals, geralV, geralSnap, teamMetric, svg, titleEl, tableEl, tip, onSelectTeam }) {
    const labelsMap = { montados: 'Montados', aprovados: 'Aprovados', contratados: 'Contratados' };
    if (titleEl) titleEl.textContent = `Comparativo entre Equipes — ${labelsMap[teamMetric]}: Meta Prevista (P) × Realizado (R)`;

    const teamsData = state.projects.map((p) => {
      const pg = getFinalGoalsFromPlanned(state, month, p.id);
      const ps = getLatestSnapshot(state, month, p.id);
      const pCurve = getEffectivePlannedCurve(state, month, p.id);
      const pRefPlan = pCurve[ps.lastDay || month.days[0]] || { montados: 1 };
      return { p, pg, ps, pv: ps.values, pRefPlan };
    });

    svg.innerHTML = '';
    const maxVal = Math.max(10, ...teamsData.map((d) => Math.max(d.pg[teamMetric] || 0, d.pv[teamMetric] || 0)));
    const maxY = Math.ceil((maxVal * 1.18) / 5) * 5;
    const W = 1000, H = 220, padL = 48, padR = 24, padT = 24, padB = 42;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const gw = plotW / Math.max(1, teamsData.length);
    const yAt = (val) => padT + plotH - (val / maxY) * plotH;

    for (let k = 0; k <= 4; k++) {
      const val = Math.round((maxY / 4) * k);
      const y = yAt(val);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#e7e2dd' }));
      const t = svgEl('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', fill: '#6b7280', 'font-size': 11 });
      t.textContent = val;
      svg.appendChild(t);
    }

    teamsData.forEach((d, i) => {
      const gx = padL + i * gw;
      const bw = Math.min(34, gw * 0.24);
      const xP = gx + gw * 0.5 - bw - 3;
      const xR = gx + gw * 0.5 + 3;
      const pv = d.pg[teamMetric] || 0;
      const rv = d.pv[teamMetric] || 0;
      const hit = pv > 0 && rv >= pv;

      const barP = svgEl('rect', { x: xP, y: yAt(pv), width: bw, height: Math.max(2, (pv / maxY) * plotH), fill: '#dcd6cf', rx: 5, style: 'cursor:pointer' });
      const barR = svgEl('rect', { x: xR, y: yAt(rv), width: bw, height: Math.max(2, (rv / maxY) * plotH), fill: hit ? '#059669' : '#B93136', rx: 5, style: 'cursor:pointer' });

      const tipHtml = `<strong>Equipe ${d.p.name}</strong> (${d.p.team} promotores)<br/>Meta (P): <b>${pv}</b> · Realizado (R): <b>${rv}</b><br/>Por promotor: <b>${fmtDec(rv / Math.max(1, d.p.team))}</b>`;
      [barP, barR].forEach((b) => {
        b.addEventListener('mousemove', (e) => tip.show(e, tipHtml));
        b.addEventListener('mouseleave', () => tip.hide());
        if (onSelectTeam) b.addEventListener('click', () => onSelectTeam(d.p.id));
      });

      svg.appendChild(barP);
      svg.appendChild(barR);

      const lp = svgEl('text', { x: xP + bw / 2, y: yAt(pv) - 5, 'text-anchor': 'middle', fill: '#6b7280', 'font-size': 11, 'font-weight': 700 });
      lp.textContent = pv;
      svg.appendChild(lp);

      const lr = svgEl('text', { x: xR + bw / 2, y: yAt(rv) - 5, 'text-anchor': 'middle', fill: hit ? '#065f46' : '#8F1F24', 'font-size': 11.5, 'font-weight': 800 });
      lr.textContent = rv;
      svg.appendChild(lr);

      const nameLbl = svgEl('text', { x: gx + gw / 2, y: H - 20, 'text-anchor': 'middle', fill: '#18181b', 'font-size': 12.5, 'font-weight': 800 });
      nameLbl.textContent = d.p.name;
      svg.appendChild(nameLbl);

      const subLbl = svgEl('text', { x: gx + gw / 2, y: H - 6, 'text-anchor': 'middle', fill: '#6b7280', 'font-size': 10.5 });
      subLbl.textContent = `${d.p.team} prom.`;
      svg.appendChild(subLbl);
    });

    const legG = svgEl('g');
    legG.appendChild(svgEl('rect', { x: W - 210, y: 2, width: 12, height: 12, fill: '#dcd6cf', rx: 3 }));
    const lt1 = svgEl('text', { x: W - 193, y: 12, fill: '#3f3f46', 'font-size': 11, 'font-weight': 700 });
    lt1.textContent = 'Meta (P)';
    legG.appendChild(lt1);
    legG.appendChild(svgEl('rect', { x: W - 125, y: 2, width: 12, height: 12, fill: '#B93136', rx: 3 }));
    const lt2 = svgEl('text', { x: W - 108, y: 12, fill: '#3f3f46', 'font-size': 11, 'font-weight': 700 });
    lt2.textContent = 'Realizado (R)';
    legG.appendChild(lt2);
    svg.appendChild(legG);

    let html = `<thead><tr>
      <th>Equipe</th><th class="num">Promotores</th><th class="num">Montados (R/P)</th>
      <th class="num">Avaliados</th><th class="num">Aprovados (R/P)</th>
      <th class="num">Lotes</th><th class="num">Contratos (R/P)</th>
      <th class="num">Mont./Prom.</th><th class="num">Status</th>
    </tr></thead><tbody>`;

    teamsData.forEach(({ p, pg, ps, pv, pRefPlan }) => {
      let st = '<span class="badge badge-gray">Sem lançamento</span>';
      if (ps.lastDay !== null) {
        if (pRefPlan.montados > 0) {
          const pct = Math.round((pv.montados / pRefPlan.montados) * 100);
          st = pct >= 95 ? `<span class="badge badge-green">${pct}% ritmo</span>`
            : pct >= 70 ? `<span class="badge badge-amber">${pct}% ritmo</span>`
            : `<span class="badge badge-red">${pct}% ritmo</span>`;
        } else {
          st = '<span class="badge badge-green">No ritmo</span>';
        }
      }

      html += `<tr class="clickable" data-open-proj="${p.id}">
        <td><strong>${p.name}</strong></td>
        <td class="num">${p.team}</td>
        <td class="num"><strong>${pv.montados}</strong> / ${pg.montados}</td>
        <td class="num">${pv.avaliados}</td>
        <td class="num"><strong>${pv.aprovados}</strong> / ${pg.aprovados}</td>
        <td class="num">${pv.lotes}</td>
        <td class="num"><strong>${pv.contratados}</strong> / ${pg.contratados}</td>
        <td class="num">${fmtDec(pv.montados / Math.max(1, p.team))}</td>
        <td class="num">${st}</td>
      </tr>`;
    });

    const totProm = state.projects.reduce((a, b) => a + Number(b.team || 0), 0);
    html += `<tr class="total-row">
      <td>CONSOLIDADO ATIVO</td>
      <td class="num">${totProm}</td>
      <td class="num">${geralV.montados} / ${geralGoals.montados}</td>
      <td class="num">${geralV.avaliados}</td>
      <td class="num">${geralV.aprovados} / ${geralGoals.aprovados}</td>
      <td class="num">${geralV.lotes}</td>
      <td class="num">${geralV.contratados} / ${geralGoals.contratados}</td>
      <td class="num">${fmtDec(geralV.montados / Math.max(1, totProm))}</td>
      <td class="num">${geralSnap.origin === 'auto-sum' ? 'Soma Automática' : 'Geral Direto'}</td>
    </tr></tbody>`;

    tableEl.innerHTML = html;
    if (onSelectTeam) {
      tableEl.querySelectorAll('tr[data-open-proj]').forEach((tr) => {
        tr.addEventListener('click', () => onSelectTeam(tr.dataset.openProj));
      });
    }
  }

  function renderEsteiraKpiCard(container, month, lotesRef = 0) {
    if (!container || !month) return;
    const est = month.esteira || {};
    const vals = ESTEIRA_STEPS.map((s) => Math.max(0, Number(est[s.key] || 0)));
    const total = vals.reduce((a, b) => a + b, 0);
    const travados = Math.max(0, Number(est.pendente || 0)) + Math.max(0, Number(est.inconforme || 0));
    const emTransito = Math.max(0, Number(est.paraEnquadrar || 0)) + Math.max(0, Number(est.enquadrado || 0)) + Math.max(0, Number(est.conforme || 0));

    const cardsHtml = ESTEIRA_STEPS.map((s, idx) => {
      const val = vals[idx];
      const pct = total > 0 ? (val / total) * 100 : 0;
      return `
        <div class="esteira-kpi-tile" style="border-top-color:${s.color};">
          <div class="kpi-top">
            <span class="esteira-kpi-title">${s.label}</span>
            <span class="badge ${s.badgeCls}">${s.tag}</span>
          </div>
          <div class="esteira-kpi-val">${fmtNum(val)}</div>
          <div class="esteira-kpi-sub">${total > 0 ? `${fmtDec(pct)}% da esteira` : 'Sem registros ainda'}</div>
        </div>
      `;
    }).join('');

    const barHtml = total > 0
      ? ESTEIRA_STEPS.map((s, idx) => {
          const pct = (vals[idx] / total) * 100;
          return pct > 0 ? `<div class="split-seg" style="width:${pct}%; background:${s.color};" title="${s.label}: ${vals[idx]} (${fmtDec(pct)}%)"></div>` : '';
        }).join('')
      : '<div class="split-seg" style="width:100%; background:#ede9e4;"></div>';

    const diffLotesText = lotesRef > 0
      ? `Lotes escolhidos na visão ativa: <strong>${fmtNum(lotesRef)}</strong> · Em andamento: <strong>${fmtNum(emTransito)}</strong> · Travados (Pendente + Inconforme): <strong>${fmtNum(travados)}</strong>`
      : `Processos em andamento (Para Enquadrar + Enquadrado + Conforme): <strong>${fmtNum(emTransito)}</strong> · Travados: <strong>${fmtNum(travados)}</strong>`;

    container.innerHTML = `
      <div class="card-header" style="margin-bottom:10px;">
        <div>
          <div class="card-title">Esteira de Contratação — ${month.name}</div>
          <div class="card-sub">Status pós-escolha de lote junto à imobiliária e Caixa (prazo médio de conformidade: D+2)</div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <span class="badge badge-gray">Total: ${fmtNum(total)}</span>
          <span class="badge badge-amber">Conforme: ${fmtNum(est.conforme || 0)}</span>
          <span class="badge ${travados > 0 ? 'badge-red' : 'badge-green'}">Travados: ${fmtNum(travados)}</span>
        </div>
      </div>
      <div class="grid-6">${cardsHtml}</div>
      <div class="split-bar-track" style="margin:12px 0 6px;">${barHtml}</div>
      <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; font-size:11.5px; color:var(--ink-500);">
        <span>${diffLotesText}</span>
        <span>${est.updatedAt ? `Atualizado por ${est.updatedBy || 'Sistema'} em ${new Date(est.updatedAt).toLocaleString('pt-BR')}` : 'Preencha na aba Esteira de Contratação'}</span>
      </div>
    `;
  }

  function renderExecutiveDashboard({ state, month, projectId, dailyMetric, teamMetric, el, tip, onSelectTeam }) {
    const planned = getEffectivePlannedCurve(state, month, projectId);
    const goals = getFinalGoalsFromPlanned(state, month, projectId);
    const snap = getLatestSnapshot(state, month, projectId);
    const v = snap.values;

    const totalPromotores = state.projects.reduce((a, b) => a + Number(b.team || 0), 0);
    const curTeamObj = state.projects.find((p) => p.id === projectId);
    const projName = projectId === 'geral'
      ? `Consolidado Geral (${state.projects.length} equipes · ${totalPromotores} promotores)`
      : `Equipe ${curTeamObj ? curTeamObj.name : ''} (${curTeamObj ? curTeamObj.team : 0} promotores)`;

    const totalDays = month.days.length;
    const elapsedDays = snap.lastDayIdx >= 0 ? snap.lastDayIdx + 1 : 0;
    const remainDays = Math.max(0, totalDays - elapsedDays);
    const refDay = snap.lastDay || month.days[0];
    const planToday = planned[refDay] || { cadastros: 0, montados: 0, avaliados: 0, aprovados: 0, lotes: 0, contratados: 0 };

    const montPctToday = planToday.montados > 0 ? (v.montados / planToday.montados) * 100 : 100;
    const aprovPctToday = planToday.aprovados > 0 ? (v.aprovados / planToday.aprovados) * 100 : 100;
    const healthAvg = elapsedDays === 0 ? 100 : (montPctToday + aprovPctToday) / 2;
    const bannerState = elapsedDays === 0
      ? { cls: 'status-amber', txt: 'Aguardando 1º lançamento do mês' }
      : healthAvg >= 95
        ? { cls: 'status-green', txt: 'Operação no Ritmo da Meta' }
        : healthAvg >= 65
          ? { cls: 'status-amber', txt: 'Ritmo em Atenção — Acelerar Esteira' }
          : { cls: 'status-red', txt: 'Alerta de Ritmo — Ação Imediata' };

    const lastDayLabel = month.days[month.days.length - 1];
    el.banner.innerHTML = `
      <div class="banner-left">
        <h1>${month.name} · ${projName}</h1>
        <p>${elapsedDays > 0
          ? `Atualizado até <strong>Dia ${String(snap.lastDay).padStart(2, '0')}</strong> (Dia útil ${elapsedDays} de ${totalDays}) · Faltam <strong>${remainDays} dias úteis</strong> para o fechamento (Dia ${lastDayLabel})`
          : `Mês configurado com <strong>${totalDays} dias úteis</strong> até o fechamento (Dia ${lastDayLabel})`}</p>
      </div>
      <div class="status-pill ${bannerState.cls}"><span class="dot-ind"></span> ${bannerState.txt}</div>
    `;

    const ic = (n) => (typeof window !== 'undefined' && window.iconSvg ? window.iconSvg(n, 'ico-sm') : '');
    const alerts = [];
    const filaAval = Math.max(0, v.montados - v.avaliados);
    if (filaAval >= 3) {
      alerts.push(`<div class="alert-inline alert-red">${ic('alert')}<strong>Fila de Avaliação Parada:</strong> Existem <strong>${filaAval} dossiês montados</strong> aguardando avaliação de crédito (${v.montados} montados vs. ${v.avaliados} avaliados).</div>`);
    }
    const filaLote = Math.max(0, v.aprovados - v.lotes);
    if (filaLote >= 3) {
      alerts.push(`<div class="alert-inline alert-amber">${ic('home')}<strong>Aprovados sem Lote:</strong> Há <strong>${filaLote} clientes aprovados</strong> sem escolha de casa/lote — risco de desistência se demorar.</div>`);
    }
    el.alerts.innerHTML = alerts.join('');

    if (el.originBadge) {
      if (projectId === 'geral') {
        el.originBadge.textContent = snap.origin === 'auto-sum' ? 'Soma automática das equipes' : 'Consolidado direto (editável)';
      } else {
        el.originBadge.textContent = `Visão individual · ${curTeamObj ? curTeamObj.name : ''}`;
      }
    }

    const sMont = elapsedDays > 0 ? semClass(montPctToday) : semClass(100);
    const avalRateOfMont = v.montados > 0 ? (v.avaliados / v.montados) * 100 : (elapsedDays === 0 ? 100 : 0);
    const sAval = semClass(avalRateOfMont);
    const sAprov = elapsedDays > 0 ? semClass(aprovPctToday) : semClass(100);

    const wDays = month.weeklyDays || [month.days[0], month.days[0], month.days[0], lastDayLabel];
    const wCont = goals.weeklyCont;
    let nextWeekIdx = wDays.findIndex((wd) => wd >= refDay);
    if (nextWeekIdx < 0) nextWeekIdx = 3;
    const weekTarget = wCont[nextWeekIdx] || goals.contratados;
    const weekDay = wDays[nextWeekIdx] || lastDayLabel;
    const contPctWeek = weekTarget > 0 ? (v.contratados / weekTarget) * 100 : 100;
    const sCont = elapsedDays === 0 ? semClass(100) : semClass(contPctWeek);
    const aprovRateReal = v.avaliados > 0 ? (v.aprovados / v.avaliados) * 100 : 0;
    const targetAprovRate = (month.rules && month.rules.aprovRate) || 40;

    el.kpis.innerHTML = `
      <div class="kpi-card ${sMont.card}">
        <div class="kpi-top">
          <span class="kpi-name">Montados</span>
          <span class="badge ${sMont.badge}">${elapsedDays ? `${Math.round(montPctToday)}% do dia` : 'Sem dados'}</span>
        </div>
        <div class="kpi-big"><strong>${fmtNum(v.montados)}</strong><span>/ ${fmtNum(goals.montados)} meta</span></div>
        <div class="prog-track"><div class="prog-fill" style="width:${Math.min(100, (v.montados / Math.max(1, goals.montados)) * 100)}%; background:${sMont.color};"></div></div>
        <div class="kpi-foot">Previsto até Dia ${refDay}: <strong>${fmtNum(planToday.montados)}</strong> (${v.montados - planToday.montados >= 0 ? '+' : ''}${v.montados - planToday.montados})</div>
      </div>

      <div class="kpi-card ${sAval.card}">
        <div class="kpi-top">
          <span class="kpi-name">Avaliados</span>
          <span class="badge ${sAval.badge}">${filaAval > 0 ? `${filaAval} na fila` : 'Fila zerada'}</span>
        </div>
        <div class="kpi-big"><strong>${fmtNum(v.avaliados)}</strong><span>/ ${fmtNum(goals.avaliados)} meta</span></div>
        <div class="prog-track"><div class="prog-fill" style="width:${Math.min(100, (v.avaliados / Math.max(1, goals.avaliados)) * 100)}%; background:${sAval.color};"></div></div>
        <div class="kpi-foot">Escoamento da fila: <strong>${v.montados > 0 ? `${Math.round(avalRateOfMont)}%` : '—'}</strong> dos montados</div>
      </div>

      <div class="kpi-card ${sAprov.card}">
        <div class="kpi-top">
          <span class="kpi-name">Aprovados</span>
          <span class="badge ${sAprov.badge}">${elapsedDays ? `${Math.round(aprovPctToday)}% do dia` : 'Sem dados'}</span>
        </div>
        <div class="kpi-big"><strong>${fmtNum(v.aprovados)}</strong><span>/ ${fmtNum(goals.aprovados)} meta</span></div>
        <div class="prog-track"><div class="prog-fill" style="width:${Math.min(100, (v.aprovados / Math.max(1, goals.aprovados)) * 100)}%; background:${sAprov.color};"></div></div>
        <div class="kpi-foot">Previsto Dia ${refDay}: <strong>${fmtNum(planToday.aprovados)}</strong> · Aprov./Aval.: <strong>${v.avaliados > 0 ? `${fmtDec(aprovRateReal)}%` : '—'}</strong> (alvo ${targetAprovRate}%)</div>
      </div>

      <div class="kpi-card ${sCont.card}">
        <div class="kpi-top">
          <span class="kpi-name">Contratados (Caixa)</span>
          <span class="badge ${sCont.badge}">Sem ${nextWeekIdx + 1} (Dia ${weekDay}): ${weekTarget}</span>
        </div>
        <div class="kpi-big"><strong>${fmtNum(v.contratados)}</strong><span>/ ${fmtNum(goals.contratados)} meta</span></div>
        <div class="prog-track"><div class="prog-fill" style="width:${Math.min(100, (v.contratados / Math.max(1, goals.contratados)) * 100)}%; background:${sCont.color};"></div></div>
        <div class="kpi-foot">Faltam <strong>${Math.max(0, weekTarget - v.contratados)}</strong> p/ Sem ${nextWeekIdx + 1} · <strong>${Math.max(0, goals.contratados - v.contratados)}</strong> p/ fechar</div>
      </div>
    `;

    // Viana e Moura Funnel Bar Palette (Deep Crimson -> Crimson -> Gold -> Emerald)
    const funnelSteps = [
      { label: '1. Cadastros', val: v.cadastros, goal: goals.cadastros, color: '#5D1216' },
      { label: '2. Montados', val: v.montados, goal: goals.montados, color: '#8F1F24' },
      { label: '3. Avaliados', val: v.avaliados, goal: goals.avaliados, color: '#B93136' },
      { label: '4. Aprovados', val: v.aprovados, goal: goals.aprovados, color: '#CE6B29' },
      { label: '5. Lotes', val: v.lotes, goal: goals.lotes, color: '#E4A123' },
      { label: '6. Contratados', val: v.contratados, goal: goals.contratados, color: '#059669' }
    ];

    el.funnel.innerHTML = funnelSteps.map((s) => {
      const pct = s.goal > 0 ? Math.min(100, (s.val / s.goal) * 100) : 0;
      return `
        <div class="funnel-item">
          <strong>${s.label}</strong>
          <div class="funnel-bar-bg">
            <div class="funnel-bar-val" style="width:${Math.max(8, pct)}%; background:${s.color};">${fmtNum(s.val)}</div>
          </div>
          <span style="text-align:right; color:var(--ink-700); font-weight:700;">${Math.round(pct)}% <small style="color:var(--ink-400);">/ ${fmtNum(s.goal)}</small></span>
        </div>
      `;
    }).join('');

    const effRemain = Math.max(1, remainDays);
    const needMont = Math.max(0, goals.montados - v.montados) / effRemain;
    const needAprov = Math.max(0, goals.aprovados - v.aprovados) / effRemain;
    const needCont = Math.max(0, goals.contratados - v.contratados) / effRemain;
    const curMontPace = elapsedDays > 0 ? v.montados / elapsedDays : 0;
    const curAprovPace = elapsedDays > 0 ? v.aprovados / elapsedDays : 0;

    el.paceSubtitle.textContent = remainDays > 0
      ? `Baseado nos ${remainDays} dias úteis restantes até o fechamento (Dia ${lastDayLabel})`
      : `Prazo limite atingido (Dia ${lastDayLabel})`;

    el.pace.innerHTML = `
      <div class="pace-item">
        <div class="pace-left">
          <strong>Montados por dia útil</strong>
          <span>Ritmo atual: ${fmtDec(curMontPace)}/dia · Faltam ${Math.max(0, goals.montados - v.montados)}</span>
        </div>
        <div class="pace-right">
          <strong>${fmtDec(needMont)}/dia</strong>
          <span>Alvo inicial: ${fmtDec(goals.montados / Math.max(1, totalDays))}/dia</span>
        </div>
      </div>
      <div class="pace-item">
        <div class="pace-left">
          <strong>Aprovados por dia útil</strong>
          <span>Ritmo atual: ${fmtDec(curAprovPace)}/dia · Faltam ${Math.max(0, goals.aprovados - v.aprovados)}</span>
        </div>
        <div class="pace-right">
          <strong>${fmtDec(needAprov)}/dia</strong>
          <span>Alvo inicial: ${fmtDec(goals.aprovados / Math.max(1, totalDays))}/dia</span>
        </div>
      </div>
      <div class="pace-item">
        <div class="pace-left">
          <strong>Contratos por dia útil</strong>
          <span>Faltam ${Math.max(0, goals.contratados - v.contratados)} assinaturas até o fechamento</span>
        </div>
        <div class="pace-right">
          <strong style="color:var(--emerald);">${fmtDec(needCont)}/dia</strong>
          <span>Marcos: ${wCont.join(' → ')}</span>
        </div>
      </div>
    `;

    renderDailyChartSvg(el.svgDaily, el.dailyTitle, month, planned, snap, dailyMetric, tip);

    if (el.esteiraBox) {
      renderEsteiraKpiCard(el.esteiraBox, month, v.lotes);
    }

    if (projectId === 'geral') {
      el.teamCompCard.style.display = 'block';
      renderTeamComparisonSection({
        state, month, geralGoals: goals, geralV: v, geralSnap: snap,
        teamMetric, svg: el.svgTeam, titleEl: el.teamTitle, tableEl: el.projectsTable,
        tip, onSelectTeam
      });
    } else {
      el.teamCompCard.style.display = 'none';
    }

    // 4 Cards inferiores: Reversão, Condicionado, Reprovado, Desistentes
    const revPct = v.aprovados > 0 ? (v.reversao / v.aprovados) * 100 : 0;
    const condPct = v.avaliados > 0 ? (v.condicionados / v.avaliados) * 100 : 0;
    const reprPct = v.avaliados > 0 ? (v.reprovados / v.avaliados) * 100 : 0;
    const desPct = v.aprovados > 0 ? (v.desistentes / v.aprovados) * 100 : 0;
    const desistCap = (month.rules && month.rules.desistRate) || 25;

    el.quality.innerHTML = `
      <div class="card" style="padding:13px 15px;">
        <div class="kpi-top"><span class="kpi-name">Reversão</span><span class="badge ${revPct >= 20 ? 'badge-green' : 'badge-amber'}">Meta ≥ 20%</span></div>
        <div style="font-size:24px; font-weight:800; margin-top:6px;">${v.reversao} <small style="font-size:13px; color:var(--ink-500);">(${fmtDec(revPct)}%)</small></div>
        <div class="kpi-foot">Aprovados vindos de reversão</div>
      </div>
      <div class="card" style="padding:13px 15px;">
        <div class="kpi-top"><span class="kpi-name">Condicionado</span><span class="badge badge-amber">Crédito</span></div>
        <div style="font-size:24px; font-weight:800; margin-top:6px;">${v.condicionados} <small style="font-size:13px; color:var(--ink-500);">(${fmtDec(condPct)}%)</small></div>
        <div class="kpi-foot">Sobre ${v.avaliados} dossiês avaliados</div>
      </div>
      <div class="card" style="padding:13px 15px;">
        <div class="kpi-top"><span class="kpi-name">Reprovado</span><span class="badge badge-red">Crédito</span></div>
        <div style="font-size:24px; font-weight:800; margin-top:6px;">${v.reprovados} <small style="font-size:13px; color:var(--ink-500);">(${fmtDec(reprPct)}%)</small></div>
        <div class="kpi-foot">Sobre ${v.avaliados} dossiês avaliados</div>
      </div>
      <div class="card" style="padding:13px 15px;">
        <div class="kpi-top"><span class="kpi-name">Desistentes</span><span class="badge ${desPct <= desistCap ? 'badge-green' : 'badge-red'}">Premissa ${desistCap}%</span></div>
        <div style="font-size:24px; font-weight:800; margin-top:6px;">${v.desistentes} <small style="font-size:13px; color:var(--ink-500);">(${fmtDec(desPct)}%)</small></div>
        <div class="kpi-foot">Sobre ${v.aprovados} clientes aprovados</div>
      </div>
    `;

    // Raio-X das Avaliações de Crédito
    const totCredit = v.aprovados + v.condicionados + v.reprovados;
    el.creditSummary.textContent = totCredit > 0 ? `${totCredit} retornos registrados` : 'Sem avaliações lançadas ainda';
    if (totCredit > 0) {
      const pA = (v.aprovados / totCredit) * 100;
      const pC = (v.condicionados / totCredit) * 100;
      const pR = (v.reprovados / totCredit) * 100;
      el.creditTrack.innerHTML = `
        <div class="split-seg" style="width:${pA}%; background:#059669;" title="Aprovados: ${v.aprovados}"></div>
        <div class="split-seg" style="width:${pC}%; background:#E4A123;" title="Condicionados: ${v.condicionados}"></div>
        <div class="split-seg" style="width:${pR}%; background:#B93136;" title="Reprovados: ${v.reprovados}"></div>
      `;
      el.creditLegend.innerHTML = `
        <span><strong style="color:#059669; display:inline-flex; align-items:center; gap:5px;"><span class="dot-ind"></span> Aprovados:</strong> ${v.aprovados} (${fmtDec(pA)}%)</span>
        <span><strong style="color:#B97D10; display:inline-flex; align-items:center; gap:5px;"><span class="dot-ind"></span> Condicionados:</strong> ${v.condicionados} (${fmtDec(pC)}%)</span>
        <span><strong style="color:#B93136; display:inline-flex; align-items:center; gap:5px;"><span class="dot-ind"></span> Reprovados:</strong> ${v.reprovados} (${fmtDec(pR)}%)</span>
      `;
    } else {
      el.creditTrack.innerHTML = `<div class="split-seg" style="width:100%; background:#ede9e4;"></div>`;
      el.creditLegend.innerHTML = `<span style="color:var(--ink-400);">Lance Aprovados, Condicionados e Reprovados na aba de Lançamento Diário para visualizar a divisão de crédito.</span>`;
    }
  }

  global.VMCharts = {
    PLANNED_FIELDS,
    METRIC_FIELDS,
    ESTEIRA_STEPS,
    fmtNum,
    fmtDec,
    svgEl,
    hasAnyRealizedValue,
    getRawPlannedMap,
    getEffectivePlannedCurve,
    getFinalGoalsFromPlanned,
    getRawRealizedMap,
    getLatestSnapshot,
    createTooltipHelper,
    renderEsteiraKpiCard,
    renderExecutiveDashboard
  };
})(window);
