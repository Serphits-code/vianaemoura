/* ============================================================
   PAINEL VIANA E MOURA — APLICAÇÃO PRINCIPAL (API + SQLITE)
   ============================================================ */
(function () {
  const {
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
    renderExecutiveDashboard
  } = window.VMCharts;

  let currentUser = null;
  let appState = null;
  let usersList = [];

  let currentView = 'dashboard';
  let activeMonthId = '';
  let dashProjectId = 'geral';
  let entryProjectId = 'geral';
  let entryLayout = 'grid'; // 'grid' | 'single'
  let singleDay = 1;
  let singleInputMode = 'cumulative'; // 'cumulative' | 'daily'
  let dailyChartMetric = 'montados';
  let teamChartMetric = 'montados';
  let histChartMetric = 'cont';
  let monthCreateMode = 'calendar';
  let editDaysMonthId = '';
  let ruleMonthId = '';

  const tip = createTooltipHelper(document.getElementById('tooltip'));

  // ============================================================
  // HTTP & HELPERS
  // ============================================================
  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    if (res.status === 401) {
      window.location.href = '/login';
      throw new Error('Sessão expirada');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Erro ao comunicar com o servidor.');
    }
    return data;
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function markSavedBadge(saving = false) {
    const el = document.getElementById('entrySaveStatus');
    if (!el) return;
    if (saving) {
      el.innerHTML = `${window.iconSvg('loader', 'ico-sm ico-spin')} Salvando no SQLite...`;
      return;
    }
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    el.innerHTML = `${window.iconSvg('check', 'ico-sm')} Salvo no banco às ${hh}:${mm}:${ss}`;
  }

  function getMonthById(id) {
    return appState.months.find((m) => m.id === id) || appState.months[0];
  }
  function getMonth() { return getMonthById(activeMonthId); }

  function renderMonthSelect(selectElId, selectedId) {
    const el = document.getElementById(selectElId);
    if (!el) return;
    el.innerHTML = appState.months.map((m) =>
      `<option value="${m.id}" ${m.id === selectedId ? 'selected' : ''}>${m.name} (${m.days.length} dias úteis)</option>`
    ).join('');
  }

  function renderTeamPills(containerId, activeProjId, onPick) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const totalP = appState.projects.reduce((a, b) => a + Number(b.team || 0), 0);
    let html = `<button type="button" class="team-pill ${activeProjId === 'geral' ? 'active' : ''}" data-pid="geral">Consolidado Geral <span class="pill-cnt">${totalP}</span></button>`;
    appState.projects.forEach((p) => {
      html += `<button type="button" class="team-pill ${activeProjId === p.id ? 'active' : ''}" data-pid="${p.id}">${p.name} <span class="pill-cnt">${p.team}</span></button>`;
    });
    el.innerHTML = html;
    el.querySelectorAll('.team-pill').forEach((btn) => {
      btn.addEventListener('click', () => onPick(btn.dataset.pid));
    });
  }

  function updateHeaderMeta(view) {
    const titles = {
      dashboard: ['chart', 'Gráficos & Painel Gerencial', 'Leitura executiva automática: funil, curva diária P×R, comparativo de equipes e diagnóstico de crédito'],
      entry: ['edit', 'Lançamento Diário (Grade Excel)', 'Preencha Previstos (P) e Realizados (R) por equipe e por dia útil diretamente no banco SQLite'],
      esteira: ['layers', 'Esteira de Contratação', 'Controle mensal pós-escolha de lote junto à imobiliária e Caixa (conformidade D+2)'],
      setup: ['users', 'Equipes, Meses & Regra do Funil', 'Cadastre equipes e promotores, crie meses com dias úteis e gere os Previstos (P)'],
      history: ['trending', 'Histórico Mensal (Referência Caruá)', '17 meses fechados de histórico real para calibrar metas e expectativas'],
      users: ['user', 'Usuários & Link do Retrato', 'Crie, edite logins/senhas ou remova usuários com acesso ao sistema']
    };
    const [ic, t, s] = titles[view] || titles.dashboard;
    document.getElementById('headerPageTitle').innerHTML = `${window.iconSvg(ic, 'ico-lg')} ${t}`;
    document.getElementById('headerPageSub').textContent = s;
  }

  function updateRetratoLinks() {
    const key = appState.retratoKey || '';
    const base = `${window.location.origin}/retrato${key ? `?chave=${encodeURIComponent(key)}` : ''}`;
    const withCtx = `${window.location.origin}/retrato?chave=${encodeURIComponent(key)}&mes=${encodeURIComponent(activeMonthId)}&equipe=${encodeURIComponent(dashProjectId)}`;
    const btnOpen = document.getElementById('btnOpenRetrato');
    if (btnOpen) btnOpen.href = withCtx;
    const shareInp = document.getElementById('retratoShareUrlInput');
    if (shareInp) shareInp.value = base;
  }

  function copyRetratoUrl() {
    const key = appState.retratoKey || '';
    const url = `${window.location.origin}/retrato${key ? `?chave=${encodeURIComponent(key)}` : ''}`;
    navigator.clipboard.writeText(url).then(() => {
      toast('Link do Retrato copiado!');
    }).catch(() => {
      const inp = document.getElementById('retratoShareUrlInput');
      if (inp) { inp.value = url; inp.select(); document.execCommand('copy'); }
      toast('Link do Retrato copiado!');
    });
  }

  // ============================================================
  // VIEW 1: GRÁFICOS & PAINEL
  // ============================================================
  function renderDashboard() {
    if (!appState || !appState.months.length) return;
    if (!appState.months.some((m) => m.id === activeMonthId)) activeMonthId = appState.months[0].id;
    if (dashProjectId !== 'geral' && !appState.projects.some((p) => p.id === dashProjectId)) dashProjectId = 'geral';

    const month = getMonth();
    renderMonthSelect('dashMonthSel', activeMonthId);
    renderTeamPills('dashTeamPills', dashProjectId, (pid) => {
      dashProjectId = pid;
      renderDashboard();
    });
    updateRetratoLinks();

    renderExecutiveDashboard({
      state: appState,
      month,
      projectId: dashProjectId,
      dailyMetric: dailyChartMetric,
      teamMetric: teamChartMetric,
      tip,
      el: {
        banner: document.getElementById('dashBanner'),
        alerts: document.getElementById('dashAlerts'),
        kpis: document.getElementById('dashKpis'),
        originBadge: document.getElementById('dashOriginBadge'),
        funnel: document.getElementById('dashFunnel'),
        paceSubtitle: document.getElementById('paceSubtitle'),
        pace: document.getElementById('dashPace'),
        esteiraBox: document.getElementById('dashEsteiraCard'),
        svgDaily: document.getElementById('svgDailyChart'),
        dailyTitle: document.getElementById('dailyChartTitle'),
        teamCompCard: document.getElementById('teamComparisonCard'),
        svgTeam: document.getElementById('svgTeamChart'),
        teamTitle: document.getElementById('teamChartTitle'),
        projectsTable: document.getElementById('projectsTable'),
        quality: document.getElementById('dashQuality'),
        creditSummary: document.getElementById('creditSplitSummary'),
        creditTrack: document.getElementById('creditSplitTrack'),
        creditLegend: document.getElementById('creditSplitLegend')
      },
      onSelectTeam: (pid) => {
        dashProjectId = pid;
        renderDashboard();
      }
    });
  }

  // ============================================================
  // VIEW 2: LANÇAMENTO DIÁRIO (EXCEL GRID + SQLITE PERSISTENCE)
  // ============================================================
  function getExcelRowSpecs(projId) {
    const teamName = projId === 'geral' ? '' : (appState.projects.find((p) => p.id === projId)?.name || '').toUpperCase();
    return [
      { key: 'cadastros', label: 'CADASTROS', hasP: true, cls: '' },
      { key: 'montados', label: teamName ? `MONTADOS ${teamName}` : 'MONTADOS (GERAL)', hasP: true, cls: '' },
      { key: 'avaliados', label: 'AVALIADOS', hasP: true, cls: '' },
      { key: 'aprovados', label: 'APROVADOS', hasP: true, cls: '' },
      { key: 'reversao', label: '↳ TER 20% DE APROVADOS DE REVERSÃO', hasP: false, cls: 'ind-sub', pctBase: 'aprovados', targetPct: 20, dir: 'min' },
      { key: 'lotes', label: 'LOTE ESCOLHIDO', hasP: true, cls: '' },
      { key: 'nato', label: '↳ NATO DIGITAL (Ter 60% das escolhas)', hasP: false, cls: 'ind-sub', pctBase: 'lotes', targetPct: 60, dir: 'min' },
      { key: 'contratados', label: 'CONTRATADOS', hasP: true, cls: 'ind-highlight', isCont: true },
      { divider: 'Linhas Inferiores · Crédito & Perdas' },
      { key: 'condicionados', label: 'Condicionado', hasP: false, cls: 'ind-loss', pctBase: 'avaliados' },
      { key: 'reprovados', label: 'Reprovado', hasP: false, cls: 'ind-loss', pctBase: 'avaliados' },
      { key: 'desistentes', label: 'Desistentes', hasP: false, cls: 'ind-loss', pctBase: 'aprovados', targetPct: 25, dir: 'max' }
    ];
  }

  function ensurePlannedSlot(month, projId, day) {
    if (!month.planned) month.planned = {};
    if (!month.planned[projId]) month.planned[projId] = {};
    const dk = String(day);
    if (!month.planned[projId][dk]) {
      month.planned[projId][dk] = { cadastros: null, montados: null, avaliados: null, aprovados: null, lotes: null, contratados: null };
    }
    return month.planned[projId][dk];
  }

  function ensureEntrySlot(month, projId, day) {
    if (!month.entries) month.entries = {};
    if (!month.entries[projId]) month.entries[projId] = {};
    const dk = String(day);
    if (!month.entries[projId][dk]) {
      const obj = { obs: '' };
      METRIC_FIELDS.forEach((f) => { obj[f] = null; });
      month.entries[projId][dk] = obj;
    }
    return month.entries[projId][dk];
  }

  function computeGridRowSummaryHtml(month, projId, spec) {
    const snap = getLatestSnapshot(appState, month, projId);
    const goals = getFinalGoalsFromPlanned(appState, month, projId);
    const v = snap.values;

    if (spec.hasP) {
      const rVal = v[spec.key] || 0;
      const pVal = goals[spec.key] || 0;
      const pct = pVal > 0 ? Math.round((rVal / pVal) * 100) : 0;
      const cls = pVal === 0 ? 'neutral' : (pct >= 95 ? 'ok' : pct >= 70 ? 'warn' : (rVal > 0 ? 'bad' : 'neutral'));
      return `<span class="sum-pct ${cls}">${pVal > 0 ? `${pct}%` : '—'}</span><span class="sum-nums">${fmtNum(rVal)} / ${fmtNum(pVal)}</span>`;
    }
    const rVal = v[spec.key] || 0;
    const baseVal = spec.pctBase ? (v[spec.pctBase] || 0) : 0;
    if (baseVal === 0) return `<span class="sum-pct neutral">—</span><span class="sum-nums">${fmtNum(rVal)}</span>`;
    const pct = Math.round((rVal / baseVal) * 100);
    let cls = 'neutral';
    if (spec.dir === 'min') cls = pct >= spec.targetPct ? 'ok' : 'warn';
    else if (spec.dir === 'max') cls = pct <= spec.targetPct ? 'ok' : 'bad';
    else cls = spec.key === 'reprovados' ? 'bad' : 'warn';
    return `<span class="sum-pct ${cls}">${pct}%</span><span class="sum-nums">${fmtNum(rVal)} / ${fmtNum(baseVal)}</span>`;
  }

  function updateAllGridSummaries(month, projId) {
    getExcelRowSpecs(projId).forEach((s) => {
      if (s.divider) return;
      const cell = document.getElementById(`grid_sum_${s.key}`);
      if (cell) cell.innerHTML = computeGridRowSummaryHtml(month, projId, s);
    });
    const snap = getLatestSnapshot(appState, month, projId);
    const v = snap.values;
    const warns = [];
    if (v.montados > v.avaliados) warns.push(`Existem <strong>${v.montados - v.avaliados} dossiês montados</strong> aguardando avaliação no último dia lançado.`);
    if (v.nato > v.lotes) warns.push(`Atenção: <strong>Nato Digital (${v.nato})</strong> está maior que <strong>Lote Escolhido (${v.lotes})</strong>.`);
    document.getElementById('entryValidation').innerHTML = warns.length
      ? `<div class="alert-inline alert-amber" style="margin-bottom:10px;">${window.iconSvg('alert', 'ico-sm')} ${warns.join(' · ')}</div>`
      : '';
  }

  // Per-cell instant save queue (60ms debounce + flush on blur / page leave / tab switch)
  const pendingCellSaves = new Map();
  const pendingActionSaves = new Map();

  function formatTimeNow() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  }

  function setStatusPill(id, text, busy = false) {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = busy
      ? `${window.iconSvg('loader', 'ico-sm ico-spin')} ${text}`
      : `${window.iconSvg('check', 'ico-sm')} ${text}`;
  }

  async function sendCellPayload(payload, keepalive = false) {
    await api('/api/entry/cell', {
      method: 'POST',
      keepalive,
      body: JSON.stringify(payload)
    });
  }

  function persistCellChange(monthId, projectId, day, pr, field, value, immediate = false) {
    const k = `${monthId}|${projectId}|${day}|${pr}|${field}`;
    const existing = pendingCellSaves.get(k);
    if (existing) clearTimeout(existing.timer);
    markSavedBadge(true);
    const payload = { monthId, projectId, day, pr, field, value };

    const exec = async () => {
      pendingCellSaves.delete(k);
      try {
        await sendCellPayload(payload, false);
        if (pendingCellSaves.size === 0) markSavedBadge(false);
      } catch (err) {
        toast(err.message);
      }
    };

    if (immediate) {
      return exec();
    }
    const timer = setTimeout(exec, 75);
    pendingCellSaves.set(k, { timer, payload, exec });
  }

  function flushCellKey(monthId, projectId, day, pr, field) {
    const k = `${monthId}|${projectId}|${day}|${pr}|${field}`;
    const entry = pendingCellSaves.get(k);
    if (entry) {
      clearTimeout(entry.timer);
      return entry.exec();
    }
  }

  async function flushAllPendingSaves(useKeepalive = false) {
    const cellPromises = [];
    pendingCellSaves.forEach((entry, k) => {
      clearTimeout(entry.timer);
      pendingCellSaves.delete(k);
      if (useKeepalive) {
        fetch('/api/entry/cell', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry.payload)
        }).catch(() => {});
      } else {
        cellPromises.push(entry.exec());
      }
    });

    const actPromises = [];
    pendingActionSaves.forEach((entry, k) => {
      clearTimeout(entry.timer);
      pendingActionSaves.delete(k);
      actPromises.push(entry.exec(useKeepalive));
    });

    if (!useKeepalive) {
      const inFlightEst = Array.from(esteiraSaveState.values()).map((s) => s.inFlight).filter(Boolean);
      await Promise.all([...cellPromises, ...actPromises, ...inFlightEst]);
    }
  }

  window.addEventListener('pagehide', () => flushAllPendingSaves(true));

  function renderEntryView() {
    const month = getMonth();
    if (entryProjectId !== 'geral' && !appState.projects.some((p) => p.id === entryProjectId)) entryProjectId = 'geral';
    if (!month.days.includes(singleDay)) singleDay = month.days[0];

    renderMonthSelect('entryMonthSel', activeMonthId);
    renderTeamPills('entryTeamPills', entryProjectId, (pid) => {
      entryProjectId = pid;
      renderEntryView();
    });

    const teamObj = appState.projects.find((p) => p.id === entryProjectId);
    const isGeral = entryProjectId === 'geral';
    const isReadOnlyAuto = isGeral && month.geralMode === 'auto';

    document.getElementById('entryCardTitle').textContent = isGeral
      ? `${month.name} — Consolidado Geral (${appState.projects.length} equipes)`
      : `${month.name} — Equipe ${teamObj.name} (${teamObj.team} promotores)`;
    document.getElementById('entryCardSub').textContent = isReadOnlyAuto
      ? 'Modo Soma Automática ativo: somando os Previstos (P) e Realizados (R) das equipes cadastradas'
      : 'Edite diretamente os Previstos (P) e Realizados (R) — salvo automaticamente no banco SQLite';

    const gmBox = document.getElementById('geralModeBox');
    gmBox.style.display = isGeral ? 'block' : 'none';
    if (isGeral) {
      document.querySelectorAll('#geralModeSwitch .seg-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.gmode === month.geralMode);
      });
    }

    const autoBanner = document.getElementById('entryAutoBanner');
    if (isReadOnlyAuto) {
      autoBanner.style.display = 'block';
      autoBanner.innerHTML = `<div class="alert-inline alert-blue"><strong>Σ Soma Automática das Equipes:</strong> os valores abaixo somam automaticamente as ${appState.projects.length} equipes. Clique em uma equipe acima para preencher ou altere para <strong>Edição Direta no Geral</strong>.</div>`;
    } else {
      autoBanner.style.display = 'none';
    }

    document.getElementById('btnRecalcTeamP').style.display = isReadOnlyAuto ? 'none' : 'inline-flex';
    document.getElementById('entryGridContainer').style.display = entryLayout === 'grid' ? 'block' : 'none';
    document.getElementById('entrySingleContainer').style.display = entryLayout === 'single' ? 'block' : 'none';
    document.querySelectorAll('#entryLayoutSwitch .seg-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.layout === entryLayout);
    });

    if (entryLayout === 'grid') {
      renderExcelGrid(month, entryProjectId, isReadOnlyAuto);
    } else {
      renderSingleDayForm(month, entryProjectId, isReadOnlyAuto);
    }
  }

  function renderExcelGrid(month, projId, isReadOnlyAuto) {
    const rawP = getRawPlannedMap(appState, month, projId);
    const rawR = getRawRealizedMap(appState, month, projId);
    const specs = getExcelRowSpecs(projId);
    const days = month.days;
    const wDays = month.weeklyDays || [];
    const lastDay = days[days.length - 1];

    let html = `<thead><tr>
      <th class="col-sticky-1">Indicador (Ordem do Excel)</th>
      <th class="col-sticky-2" style="text-align:center;">Atual / Meta</th>
      <th class="col-sticky-3" style="text-align:center;">P/R</th>`;

    days.forEach((d, idx) => {
      const wIdx = wDays.indexOf(d);
      const wkBucket = Math.floor(idx / 4) % 2;
      let cls = 'day-head';
      if (d === lastDay) cls += ' wk-final';
      else if (wIdx >= 0) cls += ' wk-mark';
      else if (wkBucket === 1) cls += ' wk-alt';

      const wdLetter = (month.dayWeekdays && month.dayWeekdays[idx]) || '';
      const tag = d === lastDay ? '<span class="wk-tag">FIM</span>' : (wIdx >= 0 ? `<span class="wk-tag">S${wIdx + 1}</span>` : '');
      html += `<th class="${cls}">${String(d).padStart(2, '0')}${wdLetter ? `<span class="day-sub">${wdLetter}</span>` : ''}${tag}</th>`;
    });
    html += '</tr></thead><tbody>';

    specs.forEach((spec) => {
      if (spec.divider) {
        html += `<tr class="divider-bar"><td class="col-sticky-1" colspan="3">${spec.divider}</td><td colspan="${days.length}"></td></tr>`;
        return;
      }

      const sumHtml = computeGridRowSummaryHtml(month, projId, spec);

      if (spec.hasP) {
        html += `<tr>
          <td class="col-sticky-1 ind-cell ${spec.cls}" rowspan="2">${spec.label}</td>
          <td class="col-sticky-2 sum-cell" rowspan="2" id="grid_sum_${spec.key}">${sumHtml}</td>
          <td class="col-sticky-3 pr-tag is-p">P</td>`;

        days.forEach((d) => {
          const dk = String(d);
          const val = rawP[dk] && rawP[dk][spec.key] !== null && rawP[dk][spec.key] !== undefined ? rawP[dk][spec.key] : '';
          const isFinal = d === lastDay;
          const isWk = wDays.includes(d) && !isFinal;
          const cellCls = `grid-cell row-p${isFinal ? ' col-final' : ''}${isWk ? ' col-wk' : ''}`;
          html += `<td class="${cellCls}">
            <input type="number" min="0" class="grid-inp is-p${isFinal ? ' is-final' : ''}"
              data-key="${spec.key}" data-pr="P" data-day="${d}" value="${val}"
              ${isReadOnlyAuto ? 'readonly' : ''} />
          </td>`;
        });
        html += '</tr>';

        html += `<tr class="group-sep">
          <td class="col-sticky-3 pr-tag is-r">R</td>`;

        days.forEach((d) => {
          const dk = String(d);
          const val = rawR[dk] && rawR[dk][spec.key] !== null && rawR[dk][spec.key] !== undefined ? rawR[dk][spec.key] : '';
          html += `<td class="grid-cell row-r">
            <input type="number" min="0" class="grid-inp is-r${spec.isCont ? ' is-cont' : ''}"
              data-key="${spec.key}" data-pr="R" data-day="${d}" value="${val}"
              ${isReadOnlyAuto ? 'readonly' : ''} />
          </td>`;
        });
        html += '</tr>';
      } else {
        html += `<tr class="group-sep">
          <td class="col-sticky-1 ind-cell ${spec.cls}">${spec.label}</td>
          <td class="col-sticky-2 sum-cell" id="grid_sum_${spec.key}">${sumHtml}</td>
          <td class="col-sticky-3 pr-tag is-r">R</td>`;

        days.forEach((d) => {
          const dk = String(d);
          const val = rawR[dk] && rawR[dk][spec.key] !== null && rawR[dk][spec.key] !== undefined ? rawR[dk][spec.key] : '';
          html += `<td class="grid-cell row-r-sub">
            <input type="number" min="0" class="grid-inp is-r"
              data-key="${spec.key}" data-pr="R" data-day="${d}" value="${val}"
              ${isReadOnlyAuto ? 'readonly' : ''} />
          </td>`;
        });
        html += '</tr>';
      }
    });

    html += '</tbody>';
    const tbl = document.getElementById('excelGridTable');
    tbl.innerHTML = html;

    if (!isReadOnlyAuto) {
      tbl.querySelectorAll('.grid-inp').forEach((inp) => {
        inp.addEventListener('input', () => {
          const key = inp.dataset.key;
          const pr = inp.dataset.pr;
          const d = Number(inp.dataset.day);
          const rawStr = inp.value.trim();
          const numVal = rawStr === '' ? null : Math.max(0, Number(rawStr));

          if (pr === 'P') {
            ensurePlannedSlot(month, projId, d)[key] = numVal;
          } else {
            ensureEntrySlot(month, projId, d)[key] = numVal;
          }
          updateAllGridSummaries(month, projId);
          persistCellChange(month.id, projId, d, pr, key, numVal, false);
        });

        inp.addEventListener('blur', () => {
          flushCellKey(month.id, projId, Number(inp.dataset.day), inp.dataset.pr, inp.dataset.key);
        });

        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const dayIdx = days.indexOf(Number(inp.dataset.day));
            const nextDay = days[dayIdx + 1];
            if (nextDay !== undefined) {
              const target = tbl.querySelector(`.grid-inp[data-key="${inp.dataset.key}"][data-pr="${inp.dataset.pr}"][data-day="${nextDay}"]`);
              if (target) { target.focus(); target.select(); }
            }
          }
        });
      });
    }
    updateAllGridSummaries(month, projId);
  }

  function getPreviousDayValues(month, projId, targetDay) {
    const rawMap = getRawRealizedMap(appState, month, projId);
    const prevDays = Object.keys(rawMap)
      .map(Number)
      .filter((d) => d < targetDay && hasAnyRealizedValue(rawMap[String(d)]))
      .sort((a, b) => a - b);
    const base = {};
    METRIC_FIELDS.forEach((f) => { base[f] = 0; });
    prevDays.forEach((d) => {
      const row = rawMap[String(d)];
      METRIC_FIELDS.forEach((f) => {
        if (row[f] !== null && row[f] !== undefined && row[f] !== '') base[f] = Number(row[f]);
      });
    });
    return { values: base, prevDay: prevDays.length ? prevDays[prevDays.length - 1] : null };
  }

  function renderSingleDayForm(month, projId, isReadOnlyAuto) {
    const rawR = getRawRealizedMap(appState, month, projId);
    const rawP = getRawPlannedMap(appState, month, projId);

    document.getElementById('entryDayChips').innerHTML = month.days.map((d) => {
      const filled = hasAnyRealizedValue(rawR[String(d)]);
      const sel = d === singleDay;
      return `<button type="button" class="day-chip ${filled ? 'filled' : ''} ${sel ? 'selected' : ''}" data-day="${d}"><span class="dot"></span>Dia ${String(d).padStart(2, '0')}</button>`;
    }).join('');

    document.querySelectorAll('#entryDayChips .day-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        singleDay = Number(btn.dataset.day);
        renderSingleDayForm(month, projId, isReadOnlyAuto);
      });
    });

    const prevInfo = getPreviousDayValues(month, projId, singleDay);
    document.getElementById('thSinglePrev').textContent = prevInfo.prevDay
      ? `Dia Anterior (Dia ${String(prevInfo.prevDay).padStart(2, '0')})`
      : 'Dia Anterior';
    document.getElementById('thSingleInput').textContent = singleInputMode === 'cumulative'
      ? 'Realizado (R)'
      : 'Movimento do Dia (+)';

    const existingR = rawR[String(singleDay)];
    const existingP = rawP[String(singleDay)] || {};
    const specs = getExcelRowSpecs(projId);

    let bodyHtml = '';
    specs.forEach((spec) => {
      if (spec.divider) {
        bodyHtml += `<tr class="row-divider"><td colspan="5">${spec.divider}</td></tr>`;
        return;
      }
      const trCls = spec.cls === 'ind-sub' ? 'row-sub' : (spec.isCont ? 'row-highlight' : '');
      const prevVal = prevInfo.values[spec.key];
      const pCell = spec.hasP
        ? `<input type="number" min="0" class="single-inp is-p" id="sp_${spec.key}" value="${existingP[spec.key] ?? ''}" ${isReadOnlyAuto ? 'readonly' : ''} placeholder="—" />`
        : `<span class="badge badge-gray">${spec.key === 'reversao' ? '≥ 20%' : spec.key === 'nato' ? '≥ 60%' : spec.key === 'desistentes' ? '≤ 25%' : '—'}</span>`;

      let rValStr = '';
      if (singleInputMode === 'cumulative') {
        if (existingR && existingR[spec.key] !== null && existingR[spec.key] !== undefined) rValStr = existingR[spec.key];
        else if (prevInfo.prevDay) rValStr = prevVal;
      } else if (existingR && existingR[spec.key] !== null && existingR[spec.key] !== undefined) {
        rValStr = Math.max(0, Number(existingR[spec.key]) - prevVal);
      }

      bodyHtml += `<tr class="${trCls}">
        <td><label for="sr_${spec.key}"><strong>${spec.label}</strong></label></td>
        <td class="num">${prevInfo.prevDay ? fmtNum(prevVal) : '—'}</td>
        <td class="num">${pCell}</td>
        <td class="num"><input type="number" min="0" class="single-inp is-r" id="sr_${spec.key}" value="${rValStr}" ${isReadOnlyAuto ? 'readonly' : ''} placeholder="0" /></td>
        <td id="sst_${spec.key}"></td>
      </tr>`;
    });

    document.getElementById('singleEntryBody').innerHTML = bodyHtml;
    document.getElementById('f_obs').value = existingR ? (existingR.obs || '') : '';
    document.getElementById('f_obs').readOnly = isReadOnlyAuto;

    if (!isReadOnlyAuto) {
      const prevMap = prevInfo.values;
      METRIC_FIELDS.forEach((f) => {
        const rEl = document.getElementById(`sr_${f}`);
        if (!rEl) return;
        const syncMetricR = (immediate) => {
          const rawStr = rEl.value.trim();
          let valToSave = null;
          if (rawStr !== '') {
            const rawNum = Math.max(0, Number(rawStr));
            valToSave = singleInputMode === 'cumulative' ? rawNum : Math.max(0, prevMap[f] + rawNum);
          } else if (singleInputMode === 'daily') {
            valToSave = null;
          }
          ensureEntrySlot(month, projId, singleDay)[f] = valToSave;
          updateSingleLiveStatus(month, projId);
          const chip = document.querySelector(`#entryDayChips .day-chip[data-day="${singleDay}"]`);
          if (chip) chip.classList.toggle('filled', hasAnyRealizedValue(month.entries[projId][String(singleDay)]));
          persistCellChange(month.id, projId, singleDay, 'R', f, valToSave, immediate);
        };
        rEl.addEventListener('input', () => syncMetricR(false));
        rEl.addEventListener('blur', () => flushCellKey(month.id, projId, singleDay, 'R', f));
      });

      PLANNED_FIELDS.forEach((f) => {
        const pEl = document.getElementById(`sp_${f}`);
        if (!pEl) return;
        const syncMetricP = () => {
          const s = pEl.value.trim();
          const numVal = s === '' ? null : Math.max(0, Number(s));
          ensurePlannedSlot(month, projId, singleDay)[f] = numVal;
          updateSingleLiveStatus(month, projId);
          persistCellChange(month.id, projId, singleDay, 'P', f, numVal, false);
        };
        pEl.addEventListener('input', syncMetricP);
        pEl.addEventListener('blur', () => flushCellKey(month.id, projId, singleDay, 'P', f));
      });

      const obsEl = document.getElementById('f_obs');
      obsEl.oninput = () => {
        const val = obsEl.value.trim();
        ensureEntrySlot(month, projId, singleDay).obs = val;
        persistCellChange(month.id, projId, singleDay, 'R', 'obs', val, false);
      };
      obsEl.onblur = () => flushCellKey(month.id, projId, singleDay, 'R', 'obs');
    }
    updateSingleLiveStatus(month, projId);
  }

  function computeSingleValuesFromForm(month, projId) {
    const prev = getPreviousDayValues(month, projId, singleDay).values;
    const rVals = {};
    const pVals = {};
    METRIC_FIELDS.forEach((f) => {
      const inp = document.getElementById(`sr_${f}`);
      const rawStr = inp ? inp.value.trim() : '';
      const rawNum = rawStr === '' ? 0 : Math.max(0, Number(rawStr));
      rVals[f] = singleInputMode === 'cumulative' ? rawNum : Math.max(0, prev[f] + rawNum);
    });
    PLANNED_FIELDS.forEach((f) => {
      const pInp = document.getElementById(`sp_${f}`);
      if (pInp) {
        const s = pInp.value.trim();
        pVals[f] = s === '' ? null : Math.max(0, Number(s));
      }
    });
    rVals.obs = (document.getElementById('f_obs').value || '').trim();
    return { rVals, pVals };
  }

  function updateSingleLiveStatus(month, projId) {
    const prevInfo = getPreviousDayValues(month, projId, singleDay);
    const { rVals, pVals } = computeSingleValuesFromForm(month, projId);
    const curve = getEffectivePlannedCurve(appState, month, projId)[singleDay] || {};

    const warns = [];
    if (rVals.montados > rVals.avaliados) warns.push(`Ficarão <strong>${rVals.montados - rVals.avaliados} dossiês montados</strong> aguardando avaliação.`);
    if (rVals.nato > rVals.lotes) warns.push(`<strong>Nato Digital (${rVals.nato})</strong> está maior que <strong>Lote Escolhido (${rVals.lotes})</strong>.`);
    document.getElementById('entryValidation').innerHTML = warns.length
      ? `<div class="alert-inline alert-amber" style="margin-bottom:10px;">${window.iconSvg('alert', 'ico-sm')} ${warns.join(' · ')}</div>`
      : '';

    const setSt = (k, html) => { const el = document.getElementById(`sst_${k}`); if (el) el.innerHTML = html; };

    PLANNED_FIELDS.forEach((f) => {
      const pRef = pVals[f] !== null && pVals[f] !== undefined ? pVals[f] : (curve[f] || 0);
      const rVal = rVals[f] || 0;
      const delta = rVal - prevInfo.values[f];
      if (pRef > 0) {
        const pct = Math.round((rVal / pRef) * 100);
        const cls = pct >= 95 ? 'badge-green' : pct >= 70 ? 'badge-amber' : (rVal > 0 ? 'badge-red' : 'badge-gray');
        let html = singleInputMode === 'daily'
          ? `<span class="badge ${cls}">Acum: ${fmtNum(rVal)} (${pct}%)</span>`
          : `<span class="badge ${cls}">${pct}% do P</span>${prevInfo.prevDay && delta !== 0 ? ` <small style="color:var(--ink-500); font-weight:600;">${delta > 0 ? '+' : ''}${delta} hoje</small>` : ''}`;
        if (f === 'avaliados' && rVals.montados > rVals.avaliados) {
          html += ` <small style="color:var(--red); font-weight:700;">(${rVals.montados - rVals.avaliados} na fila)</small>`;
        }
        setSt(f, html);
      } else {
        setSt(f, `<span class="badge badge-gray">Acum: ${fmtNum(rVal)}</span>`);
      }
    });

    setSt('reversao', rVals.aprovados > 0
      ? `<span class="badge ${(rVals.reversao / rVals.aprovados) * 100 >= 20 ? 'badge-green' : 'badge-amber'}">${fmtDec((rVals.reversao / rVals.aprovados) * 100)}% dos aprov.</span>`
      : '<span class="badge badge-gray">Sem aprovados</span>');
    setSt('nato', rVals.lotes > 0
      ? (rVals.nato > rVals.lotes ? '<span class="badge badge-red">Maior que lotes!</span>' : `<span class="badge ${(rVals.nato / rVals.lotes) * 100 >= 60 ? 'badge-green' : 'badge-blue'}">${fmtDec((rVals.nato / rVals.lotes) * 100)}% das escolhas</span>`)
      : '<span class="badge badge-gray">Sem lotes</span>');
    setSt('condicionados', rVals.avaliados > 0 ? `<span class="badge badge-amber">${fmtDec((rVals.condicionados / rVals.avaliados) * 100)}% dos aval.</span>` : '<span class="badge badge-gray">—</span>');
    setSt('reprovados', rVals.avaliados > 0 ? `<span class="badge badge-red">${fmtDec((rVals.reprovados / rVals.avaliados) * 100)}% dos aval.</span>` : '<span class="badge badge-gray">—</span>');
    setSt('desistentes', rVals.aprovados > 0
      ? `<span class="badge ${(rVals.desistentes / rVals.aprovados) * 100 <= 25 ? 'badge-green' : 'badge-red'}">${fmtDec((rVals.desistentes / rVals.aprovados) * 100)}% dos aprov.</span>`
      : '<span class="badge badge-gray">—</span>');
  }

  function goToNextSingleDay() {
    const month = getMonth();
    const idx = month.days.indexOf(singleDay);
    if (idx >= 0 && idx + 1 < month.days.length) {
      singleDay = month.days[idx + 1];
      renderEntryView();
    } else {
      toast('Este já é o último dia útil cadastrado no mês.');
    }
  }

  function exportCsvExcel() {
    const month = getMonth();
    const projId = currentView === 'entry' ? entryProjectId : dashProjectId;
    const rawP = getRawPlannedMap(appState, month, projId);
    const rawR = getRawRealizedMap(appState, month, projId);
    const specs = getExcelRowSpecs(projId);
    const lines = [];
    lines.push(['INDICADOR', 'P/R', ...month.days.map((d) => `Dia ${d}`)].join(';'));

    specs.forEach((s) => {
      if (s.divider) return;
      if (s.hasP) {
        lines.push([s.label, 'P', ...month.days.map((d) => (rawP[String(d)] && rawP[String(d)][s.key] !== null && rawP[String(d)][s.key] !== undefined) ? rawP[String(d)][s.key] : '')].join(';'));
      }
      lines.push([s.hasP ? '' : s.label, 'R', ...month.days.map((d) => (rawR[String(d)] && rawR[String(d)][s.key] !== null && rawR[String(d)][s.key] !== undefined) ? rawR[String(d)][s.key] : '')].join(';'));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `planilha-${month.id}-${projId}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('Planilha .csv exportada para Excel!');
  }

  // ============================================================
  // VIEW 3: EQUIPES, MESES & REGRA DO FUNIL
  // ============================================================
  function distributeProportionallyClient(total, teams) {
    const totalP = teams.reduce((a, b) => a + Math.max(1, Number(b.team || 1)), 0);
    if (totalP === 0 || teams.length === 0) return {};
    const raw = teams.map((t) => {
      const exact = (total * Math.max(1, Number(t.team || 1))) / totalP;
      return { id: t.id, floor: Math.floor(exact), frac: exact - Math.floor(exact), team: t.team };
    });
    let rem = total - raw.reduce((a, b) => a + b.floor, 0);
    const sorted = [...raw].sort((a, b) => (b.frac - a.frac) || (b.team - a.team));
    const res = {};
    raw.forEach((r) => { res[r.id] = r.floor; });
    for (let i = 0; i < sorted.length && rem > 0; i++) {
      res[sorted[i].id] += 1;
      rem -= 1;
    }
    return res;
  }

  function computeTeamGoalsClient(rules, teams) {
    const aprovTotal = Math.round(rules.montadosTotal * (rules.aprovRate / 100));
    const cadDist = distributeProportionallyClient(rules.cadastrosTotal, teams);
    const montDist = distributeProportionallyClient(rules.montadosTotal, teams);
    const aprovDist = distributeProportionallyClient(aprovTotal, teams);
    const w1Dist = distributeProportionallyClient(rules.weeklyCont[0], teams);
    const w2Dist = distributeProportionallyClient(rules.weeklyCont[1], teams);
    const w3Dist = distributeProportionallyClient(rules.weeklyCont[2], teams);
    const w4Dist = distributeProportionallyClient(rules.weeklyCont[3], teams);
    const goals = {};
    teams.forEach((t) => {
      goals[t.id] = {
        cadastros: cadDist[t.id] || 0,
        montados: montDist[t.id] || 0,
        avaliados: montDist[t.id] || 0,
        aprovados: aprovDist[t.id] || 0,
        lotes: aprovDist[t.id] || 0,
        contratados: w4Dist[t.id] || 0,
        weeklyCont: [w1Dist[t.id] || 0, w2Dist[t.id] || 0, w3Dist[t.id] || 0, w4Dist[t.id] || 0]
      };
    });
    return { goals, aprovTotal };
  }

  // ============================================================
  // VIEW 2B: ESTEIRA DE CONTRATAÇÃO (STATUS POR MÊS COM AUTO-SAVE)
  // ============================================================
  function ensureEsteiraSlot(month) {
    if (!month.esteira) {
      month.esteira = {
        paraEnquadrar: 0,
        enquadrado: 0,
        conforme: 0,
        pendente: 0,
        inconforme: 0,
        contratado: 0,
        updatedBy: null,
        updatedAt: null
      };
    }
    return month.esteira;
  }

  function updateEsteiraLiveUI(month) {
    const est = ensureEsteiraSlot(month);
    const vals = ESTEIRA_STEPS.map((s) => Math.max(0, Number(est[s.key] || 0)));
    const total = vals.reduce((a, b) => a + b, 0);
    const emTransito = Math.max(0, Number(est.paraEnquadrar || 0)) + Math.max(0, Number(est.enquadrado || 0));
    const prontoAssinar = Math.max(0, Number(est.conforme || 0));
    const travados = Math.max(0, Number(est.pendente || 0)) + Math.max(0, Number(est.inconforme || 0));
    const geralSnap = getLatestSnapshot(appState, month, 'geral');
    const lotesMes = geralSnap.values.lotes || 0;

    ESTEIRA_STEPS.forEach((s, idx) => {
      const pctEl = document.getElementById(`est_pct_${s.key}`);
      if (pctEl) pctEl.textContent = total > 0 ? `${fmtDec((vals[idx] / total) * 100)}% do total` : '0,0% do total';
    });

    const summaryEl = document.getElementById('esteiraSummaryKpis');
    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-name">Total na Esteira</span><span class="badge badge-gray">${month.name}</span></div>
          <div class="kpi-big"><strong class="kpi-num">${fmtNum(total)}</strong><span class="kpi-meta">processos</span></div>
          <div class="kpi-foot">Referência Lote Escolhido (Geral R): <strong>${fmtNum(lotesMes)}</strong></div>
        </div>
        <div class="kpi-card" style="border-top-color:#0284c7;">
          <div class="kpi-top"><span class="kpi-name">Em Enquadramento</span><span class="badge badge-info">Imob. + D+2</span></div>
          <div class="kpi-big"><strong class="kpi-num">${fmtNum(emTransito)}</strong><span class="kpi-meta">${fmtNum(est.paraEnquadrar || 0)} para enq. + ${fmtNum(est.enquadrado || 0)} enq.</span></div>
          <div class="kpi-foot">Previsão de retorno em até D+2 após envio à Caixa</div>
        </div>
        <div class="kpi-card sem-amber">
          <div class="kpi-top"><span class="kpi-name">Conforme + Contratado</span><span class="badge badge-green">Avanço</span></div>
          <div class="kpi-big"><strong class="kpi-num">${fmtNum(prontoAssinar + (est.contratado || 0))}</strong><span class="kpi-meta">${fmtNum(prontoAssinar)} conf. + ${fmtNum(est.contratado || 0)} contr.</span></div>
          <div class="kpi-foot">Processos liberados ou já assinados na Caixa</div>
        </div>
        <div class="kpi-card sem-red">
          <div class="kpi-top"><span class="kpi-name">Travados / Devolvidos</span><span class="badge ${travados > 0 ? 'badge-red' : 'badge-green'}">Atenção</span></div>
          <div class="kpi-big"><strong class="kpi-num">${fmtNum(travados)}</strong><span class="kpi-meta">${fmtNum(est.pendente || 0)} pend. + ${fmtNum(est.inconforme || 0)} inconf.</span></div>
          <div class="kpi-foot">Requer ajuste documental ou reenvio ao sistema</div>
        </div>
      `;
    }

    const trackEl = document.getElementById('esteiraLiveTrack');
    if (trackEl) {
      trackEl.innerHTML = total > 0
        ? ESTEIRA_STEPS.map((s, idx) => {
            const pct = (vals[idx] / total) * 100;
            return pct > 0 ? `<div class="split-seg" style="width:${pct}%; background:${s.color};" title="${s.label}: ${vals[idx]} (${fmtDec(pct)}%)"></div>` : '';
          }).join('')
        : '<div class="split-seg" style="width:100%; background:#ede9e4;"></div>';
    }

    const legEl = document.getElementById('esteiraLiveLegend');
    if (legEl) {
      legEl.innerHTML = ESTEIRA_STEPS.map((s, idx) =>
        `<span style="display:inline-flex; align-items:center; gap:5px;"><span class="dot-ind" style="background:${s.color};"></span><strong>${s.label}:</strong> ${fmtNum(vals[idx])}</span>`
      ).join('');
    }
  }

  const esteiraSaveState = new Map();

  function buildEsteiraPayload(month) {
    const est = ensureEsteiraSlot(month);
    const payload = {};
    ESTEIRA_STEPS.forEach((s) => {
      payload[s.key] = Math.max(0, Math.round(Number(est[s.key] || 0)));
    });
    return payload;
  }

  function scheduleEsteiraAutoSave(month, immediate = false) {
    const monthId = month.id;
    let st = esteiraSaveState.get(monthId);
    if (!st) {
      st = { inFlight: null, dirty: false, lastSavedJson: '' };
      esteiraSaveState.set(monthId, st);
    }

    const saveKey = `esteira_${monthId}`;
    const prev = pendingActionSaves.get(saveKey);
    if (prev) clearTimeout(prev.timer);
    setStatusPill('esteiraAutoStatus', 'Salvando esteira no SQLite...', true);

    const exec = async (keepalive = false) => {
      pendingActionSaves.delete(saveKey);
      if (keepalive) {
        const bodyJson = JSON.stringify(buildEsteiraPayload(month));
        fetch(`/api/esteira/${encodeURIComponent(monthId)}`, {
          method: 'PUT',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: bodyJson
        }).catch(() => {});
        return;
      }

      if (st.inFlight) {
        st.dirty = true;
        return st.inFlight;
      }

      st.inFlight = (async () => {
        try {
          do {
            st.dirty = false;
            const bodyJson = JSON.stringify(buildEsteiraPayload(month));
            if (bodyJson === st.lastSavedJson) {
              setStatusPill('esteiraAutoStatus', `Salvo automaticamente às ${formatTimeNow()}`, false);
              continue;
            }
            const res = await api(`/api/esteira/${encodeURIComponent(monthId)}`, {
              method: 'PUT',
              body: bodyJson
            });
            st.lastSavedJson = bodyJson;
            if (res && res.esteira) {
              month.esteira.updatedBy = res.esteira.updatedBy;
              month.esteira.updatedAt = res.esteira.updatedAt;
            }
          } while (st.dirty);
          setStatusPill('esteiraAutoStatus', `Salvo automaticamente às ${formatTimeNow()}`, false);
        } catch (err) {
          toast(err.message);
        } finally {
          st.inFlight = null;
        }
      })();
      return st.inFlight;
    };

    if (immediate) return exec(false);
    const timer = setTimeout(() => exec(false), 120);
    pendingActionSaves.set(saveKey, { timer, exec });
  }

  function renderEsteiraView() {
    if (!appState || !appState.months.length) return;
    if (!appState.months.some((m) => m.id === activeMonthId)) activeMonthId = appState.months[0].id;
    const month = getMonth();
    const est = ensureEsteiraSlot(month);

    renderMonthSelect('esteiraMonthSel', activeMonthId);
    const titleEl = document.getElementById('esteiraMonthTitle');
    if (titleEl) titleEl.textContent = month.name;

    const grid = document.getElementById('esteiraInputsGrid');
    grid.innerHTML = ESTEIRA_STEPS.map((s) => `
      <div class="esteira-input-card" style="border-top-color:${s.color};">
        <div class="kpi-top">
          <strong style="font-size:14px; color:var(--ink-900);">${s.label}</strong>
          <span class="badge ${s.badgeCls}">${s.tag}</span>
        </div>
        <input
          type="number"
          min="0"
          step="1"
          class="esteira-num-input"
          id="est_inp_${s.key}"
          data-esteira-key="${s.key}"
          value="${Math.max(0, Number(est[s.key] || 0))}"
        />
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <small id="est_pct_${s.key}" style="font-weight:700; color:var(--ink-700);">0,0% do total</small>
        </div>
        <div style="font-size:11.5px; color:var(--ink-500); line-height:1.35;">${s.desc}</div>
      </div>
    `).join('');

    grid.querySelectorAll('[data-esteira-key]').forEach((inp) => {
      const key = inp.dataset.esteiraKey;
      const sync = (immediate) => {
        const raw = inp.value.trim();
        const num = raw === '' ? 0 : Math.max(0, Math.round(Number(raw) || 0));
        est[key] = num;
        updateEsteiraLiveUI(month);
        scheduleEsteiraAutoSave(month, immediate);
      };
      inp.addEventListener('input', () => sync(false));
      inp.addEventListener('change', () => sync(true));
      inp.addEventListener('blur', () => {
        if (inp.value.trim() === '') inp.value = '0';
        sync(true);
      });
    });

    if (est.updatedAt) {
      const dt = new Date(est.updatedAt).toLocaleString('pt-BR');
      setStatusPill('esteiraAutoStatus', `Última atualização: ${est.updatedBy || 'Sistema'} (${dt})`, false);
    } else {
      setStatusPill('esteiraAutoStatus', 'Salvamento automático ativo', false);
    }

    updateEsteiraLiveUI(month);
  }

  function renderSetupView() {
    const totalP = appState.projects.reduce((a, b) => a + Number(b.team || 0), 0);
    const curM = getMonth();
    const curRules = curM.rules || { cadastrosTotal: 2500, montadosTotal: 388, aprovRate: 40, desistRate: 25, restrRate: 11, contratadosTotal: 136, weeklyCont: [22, 52, 90, 136] };
    const split = computeTeamGoalsClient(curRules, appState.projects);

    let tHtml = `<thead><tr>
      <th>Nome da Equipe</th><th class="num">Promotores</th><th class="num">Participação</th>
      <th class="num">Montados (estim.)</th><th class="num">Contratos (estim.)</th><th class="num">Ação</th>
    </tr></thead><tbody>`;

    appState.projects.forEach((p) => {
      const share = totalP > 0 ? (p.team / totalP) * 100 : 0;
      const sg = split.goals[p.id] || { montados: 0, contratados: 0 };
      tHtml += `<tr>
        <td><input type="text" data-team-name="${p.id}" value="${p.name}" style="width:190px; font-weight:700;" /></td>
        <td class="num"><input type="number" min="1" max="100" data-team-cnt="${p.id}" value="${p.team}" style="width:74px; text-align:right; font-weight:700;" /></td>
        <td class="num"><span class="badge badge-blue" data-team-share="${p.id}">${fmtDec(share)}%</span></td>
        <td class="num" data-team-mont="${p.id}">${sg.montados}</td>
        <td class="num"><strong data-team-cont="${p.id}">${sg.contratados}</strong></td>
        <td class="num"><button type="button" class="btn btn-sm btn-danger" data-del-team="${p.id}" ${appState.projects.length <= 1 ? 'disabled' : ''}>Remover</button></td>
      </tr>`;
    });
    tHtml += `<tr class="total-row">
      <td>TOTAL (<span id="teamsTotalCount">${appState.projects.length}</span> equipes)</td>
      <td class="num"><span id="teamsTotalProm">${totalP}</span> promotores</td>
      <td class="num">100,0%</td>
      <td class="num">${curRules.montadosTotal}</td>
      <td class="num">${curRules.contratadosTotal}</td>
      <td></td>
    </tr></tbody>`;

    const teamTbl = document.getElementById('teamsSetupTable');
    teamTbl.innerHTML = tHtml;

    const scheduleTeamsAutoSave = (immediate = false) => {
      // Update in-memory state + live shares WITHOUT destroying focused inputs
      const updates = [];
      appState.projects.forEach((p) => {
        const nInp = teamTbl.querySelector(`[data-team-name="${p.id}"]`);
        const cInp = teamTbl.querySelector(`[data-team-cnt="${p.id}"]`);
        const nm = nInp ? nInp.value.trim() : p.name;
        const cnt = cInp ? Math.max(1, Math.round(Number(cInp.value || 1))) : p.team;
        if (nm) p.name = nm;
        p.team = cnt;
        updates.push({ id: p.id, name: p.name, team: p.team });
      });

      const newTotalP = appState.projects.reduce((a, b) => a + Number(b.team || 0), 0);
      const newSplit = computeTeamGoalsClient(curRules, appState.projects);
      appState.projects.forEach((p) => {
        const sEl = teamTbl.querySelector(`[data-team-share="${p.id}"]`);
        const mEl = teamTbl.querySelector(`[data-team-mont="${p.id}"]`);
        const kEl = teamTbl.querySelector(`[data-team-cont="${p.id}"]`);
        const sg = newSplit.goals[p.id] || { montados: 0, contratados: 0 };
        if (sEl) sEl.textContent = `${fmtDec(newTotalP > 0 ? (p.team / newTotalP) * 100 : 0)}%`;
        if (mEl) mEl.textContent = sg.montados;
        if (kEl) kEl.textContent = sg.contratados;
      });
      const totPromEl = document.getElementById('teamsTotalProm');
      if (totPromEl) totPromEl.textContent = newTotalP;

      const prevAction = pendingActionSaves.get('teams');
      if (prevAction) clearTimeout(prevAction.timer);
      setStatusPill('teamsAutoStatus', 'Salvando equipes...', true);
      const exec = async (keepalive = false) => {
        pendingActionSaves.delete('teams');
        try {
          await api('/api/teams', { method: 'PUT', keepalive: Boolean(keepalive), body: JSON.stringify({ teams: updates }) });
          setStatusPill('teamsAutoStatus', `Equipes salvas às ${formatTimeNow()}`, false);
        } catch (err) {
          toast(err.message);
        }
      };
      if (immediate) return exec(false);
      const timer = setTimeout(() => exec(false), 180);
      pendingActionSaves.set('teams', { timer, exec });
    };

    teamTbl.querySelectorAll('[data-team-name], [data-team-cnt]').forEach((inp) => {
      inp.addEventListener('input', () => scheduleTeamsAutoSave(false));
      inp.addEventListener('change', () => scheduleTeamsAutoSave(true));
      inp.addEventListener('blur', () => {
        const pending = pendingActionSaves.get('teams');
        if (pending) { clearTimeout(pending.timer); pending.exec(false); }
      });
    });
    teamTbl.querySelectorAll('[data-del-team]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (appState.projects.length <= 1) return;
        const pid = btn.dataset.delTeam;
        const pObj = appState.projects.find((x) => x.id === pid);
        if (!confirm(`Remover a equipe "${pObj ? pObj.name : pid}" do banco de dados?`)) return;
        try {
          await api(`/api/teams/${encodeURIComponent(pid)}`, { method: 'DELETE' });
          if (dashProjectId === pid) dashProjectId = 'geral';
          if (entryProjectId === pid) entryProjectId = 'geral';
          await reloadStateFromServer();
          renderSetupView();
          toast('Equipe removida!');
        } catch (err) {
          toast(err.message);
        }
      });
    });

    if (!appState.months.some((m) => m.id === editDaysMonthId)) editDaysMonthId = appState.months[0].id;
    renderMonthsListTable();

    const em = getMonthById(editDaysMonthId);
    document.getElementById('editMonthDaysTitle').textContent = `Editar Dias Úteis — ${em.name}`;
    document.getElementById('em_days_csv').value = em.days.join(', ');
    document.getElementById('em_weekly_csv').value = (em.weeklyDays || []).join(', ');
    updateNewMonthPreview();

    if (!appState.months.some((m) => m.id === ruleMonthId)) ruleMonthId = activeMonthId;
    renderMonthSelect('ruleMonthSel', ruleMonthId);
    const rm = getMonthById(ruleMonthId);
    const rr = rm.rules || curRules;
    document.getElementById('r_cad').value = rr.cadastrosTotal;
    document.getElementById('r_mont').value = rr.montadosTotal;
    document.getElementById('r_aprov_rate').value = rr.aprovRate;
    document.getElementById('r_desist').value = rr.desistRate;
    document.getElementById('r_restr').value = rr.restrRate;
    document.getElementById('r_cont').value = rr.contratadosTotal;
    document.getElementById('r_w1').value = rr.weeklyCont[0];
    document.getElementById('r_w2').value = rr.weeklyCont[1];
    document.getElementById('r_w3').value = rr.weeklyCont[2];
    document.getElementById('r_w4').value = rr.weeklyCont[3];
    updateRulePreview();
  }

  function computeDaysFromCreateForm() {
    if (monthCreateMode === 'count') {
      const cnt = Math.min(31, Math.max(4, Number(document.getElementById('nm_count').value || 17)));
      const days = Array.from({ length: cnt }, (_, i) => i + 1);
      const wDays = [
        days[Math.max(0, Math.round(cnt * 0.23) - 1)],
        days[Math.max(1, Math.round(cnt * 0.52) - 1)],
        days[Math.max(2, Math.round(cnt * 0.80) - 1)],
        days[cnt - 1]
      ];
      return { days, dayWeekdays: days.map(() => ''), weeklyDays: wDays };
    }
    const ym = (document.getElementById('nm_ym').value || '').trim();
    const [yr, mo] = ym.split('-').map(Number);
    const startDay = Math.max(1, Number(document.getElementById('nm_start').value || 1));
    const limitDay = Math.min(31, Math.max(startDay, Number(document.getElementById('nm_limit').value || 23)));
    const hols = (document.getElementById('nm_holidays').value || '').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
    const wdLetters = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
    const days = [];
    const dayWeekdays = [];
    if (yr && mo >= 1 && mo <= 12) {
      for (let d = startDay; d <= limitDay; d++) {
        const dt = new Date(yr, mo - 1, d);
        if (dt.getMonth() !== mo - 1) break;
        const wd = dt.getDay();
        if (wd !== 0 && wd !== 6 && !hols.includes(d)) {
          days.push(d);
          dayWeekdays.push(wdLetters[wd]);
        }
      }
    }
    const n = days.length;
    const wDays = n >= 4
      ? [days[Math.floor((n - 1) * 0.22)], days[Math.floor((n - 1) * 0.52)], days[Math.floor((n - 1) * 0.8)], days[n - 1]]
      : [];
    return { days, dayWeekdays, weeklyDays: wDays };
  }

  function updateNewMonthPreview() {
    const res = computeDaysFromCreateForm();
    const box = document.getElementById('nmPreviewBox');
    if (res.days.length < 4) {
      box.innerHTML = `${window.iconSvg('alert', 'ico-sm')} Informe datas válidas para gerar pelo menos 4 dias úteis.`;
      return;
    }
    box.innerHTML = `Serão criados <strong>${res.days.length} dias úteis</strong> (${res.days[0]} até ${res.days[res.days.length - 1]}) · Marcos semanais nos dias: <strong>${res.weeklyDays.join(', ')}</strong>.`;
  }

  function readRulesFromForm() {
    const cont = Math.max(1, Number(document.getElementById('r_cont').value || 136));
    return {
      cadastrosTotal: Math.max(0, Number(document.getElementById('r_cad').value || 0)),
      montadosTotal: Math.max(1, Number(document.getElementById('r_mont').value || 1)),
      aprovRate: Math.min(100, Math.max(1, Number(document.getElementById('r_aprov_rate').value || 40))),
      desistRate: Math.min(100, Math.max(0, Number(document.getElementById('r_desist').value || 25))),
      restrRate: Math.min(100, Math.max(0, Number(document.getElementById('r_restr').value || 11))),
      contratadosTotal: cont,
      weeklyCont: [
        Math.max(0, Number(document.getElementById('r_w1').value || 0)),
        Math.max(0, Number(document.getElementById('r_w2').value || 0)),
        Math.max(0, Number(document.getElementById('r_w3').value || 0)),
        Math.max(0, Number(document.getElementById('r_w4').value || cont))
      ]
    };
  }

  function updateRulePreview() {
    const r = readRulesFromForm();
    const rm = getMonthById(ruleMonthId);
    const nDays = Math.max(1, rm.days.length);
    const { goals, aprovTotal } = computeTeamGoalsClient(r, appState.projects);

    document.getElementById('r_aprov_calc').textContent = `Resulta em ${aprovTotal} Aprovados / Lotes`;
    document.getElementById('ruleFormulaPreview').innerHTML = `
      <strong>Lógica aplicada em ${rm.name} (${nDays} dias úteis):</strong><br/>
      <strong>${fmtNum(r.cadastrosTotal)}</strong> Cadastros → <strong>${fmtNum(r.montadosTotal)}</strong> Montados/Avaliados (${fmtDec(r.montadosTotal / nDays)}/dia)
      × <strong>${r.aprovRate}%</strong> = <strong>${fmtNum(aprovTotal)}</strong> Aprovados/Lotes (${fmtDec(aprovTotal / nDays)}/dia)
      → com margem de <strong>${r.desistRate}% desistência + ${r.restrRate}% restrição</strong> = <strong>${fmtNum(r.contratadosTotal)}</strong> Contratados
      (Marcos: <strong>${r.weeklyCont.join(' → ')}</strong>).
    `;

    let html = `<thead><tr>
      <th>Equipe</th><th class="num">Promotores</th><th class="num">Cadastros (P)</th>
      <th class="num">Mont./Aval. (P)</th><th class="num">Aprov./Lotes (P)</th>
      <th class="num">Marcos Contratos (S1 → S2 → S3 → Fim)</th>
    </tr></thead><tbody>`;
    appState.projects.forEach((p) => {
      const g = goals[p.id];
      html += `<tr>
        <td><strong>${p.name}</strong></td>
        <td class="num">${p.team}</td>
        <td class="num">${fmtNum(g.cadastros)}</td>
        <td class="num">${g.montados}</td>
        <td class="num">${g.aprovados}</td>
        <td class="num"><strong>${g.weeklyCont.join(' → ')}</strong></td>
      </tr>`;
    });
    html += `<tr class="total-row">
      <td>CONSOLIDADO GERAL</td>
      <td class="num">${appState.projects.reduce((a, b) => a + Number(b.team || 0), 0)}</td>
      <td class="num">${fmtNum(r.cadastrosTotal)}</td>
      <td class="num">${r.montadosTotal}</td>
      <td class="num">${aprovTotal}</td>
      <td class="num">${r.weeklyCont.join(' → ')}</td>
    </tr></tbody>`;
    document.getElementById('ruleSplitPreviewTable').innerHTML = html;
  }

  // ============================================================
  // VIEW 4: HISTÓRICO MENSAL
  // ============================================================
  function renderHistoryView() {
    const hist = appState.history;
    const totAval = hist.reduce((a, b) => a + b.avalR, 0);
    const totAprov = hist.reduce((a, b) => a + b.aprovR, 0);
    const totCont = hist.reduce((a, b) => a + b.contR, 0);
    const totContP = hist.reduce((a, b) => a + b.contP, 0);
    const totDes = hist.reduce((a, b) => a + b.des, 0);
    const hits = hist.filter((x) => x.contR >= x.contP).length;

    document.getElementById('histSummaryKpis').innerHTML = `
      <div class="kpi-card sem-green"><span class="kpi-name">Total Contratos (17m)</span><div class="kpi-big"><strong>${totCont}</strong><span>/ ${totContP}</span></div><div class="kpi-foot">${fmtDec((totCont / totContP) * 100)}% das metas · Bateu ${hits}/17 meses</div></div>
      <div class="kpi-card"><span class="kpi-name">Aproveitamento Real</span><div class="kpi-big"><strong>${fmtDec((totAprov / totAval) * 100)}%</strong></div><div class="kpi-foot">${totAprov} aprovados em ${totAval} avaliados (alvo 40%)</div></div>
      <div class="kpi-card sem-amber"><span class="kpi-name">Conversão Pós-Aprov.</span><div class="kpi-big"><strong>${fmtDec((totCont / totAprov) * 100)}%</strong></div><div class="kpi-foot">${totCont} contratos / ${totAprov} aprovados</div></div>
      <div class="kpi-card sem-red"><span class="kpi-name">Desistência Média</span><div class="kpi-big"><strong>${fmtDec((totDes / totAprov) * 100)}%</strong></div><div class="kpi-foot">${totDes} desistentes (premissa: 25%)</div></div>
    `;

    const svg = document.getElementById('svgHistChart');
    svg.innerHTML = '';
    const cfgMap = {
      cont: { pKey: 'contP', rKey: 'contR', max: 45, title: 'Histórico Caruá — Contratos Mensais (Meta vs. Realizado)' },
      mont: { pKey: 'montP', rKey: 'montR', max: 130, title: 'Histórico Caruá — Dossiês Montados (Previsto vs. Realizado)' },
      aprov: { pKey: 'aprovP', rKey: 'aprovR', max: 60, title: 'Histórico Caruá — Aprovados (Previsto vs. Realizado)' }
    };
    const cfg = cfgMap[histChartMetric];
    document.getElementById('histChartTitle').textContent = cfg.title;

    const W = 1000, H = 260, padL = 44, padR = 16, padT = 22, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const gw = plotW / hist.length;
    const yAt = (val) => padT + plotH - (val / cfg.max) * plotH;

    for (let k = 0; k <= 4; k++) {
      const val = Math.round((cfg.max / 4) * k);
      const y = yAt(val);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#e7e2dd' }));
      const t = svgEl('text', { x: padL - 7, y: y + 4, 'text-anchor': 'end', fill: '#6b7280', 'font-size': 11 });
      t.textContent = val;
      svg.appendChild(t);
    }

    hist.forEach((d, i) => {
      const pv = d[cfg.pKey], rv = d[cfg.rKey];
      const gx = padL + i * gw;
      const bw = Math.min(18, gw * 0.34);
      const xP = gx + gw * 0.5 - bw - 1;
      const xR = gx + gw * 0.5 + 1;
      const hit = rv >= pv;

      svg.appendChild(svgEl('rect', { x: xP, y: yAt(pv), width: bw, height: (pv / cfg.max) * plotH, fill: '#dcd6cf', rx: 3 }));
      const barR = svgEl('rect', { x: xR, y: yAt(rv), width: bw, height: (rv / cfg.max) * plotH, fill: hit ? '#059669' : '#B93136', rx: 3, style: 'cursor:pointer' });
      barR.addEventListener('mousemove', (e) => tip.show(e, `<strong>${d.m}</strong><br/>Meta: <b>${pv}</b> · Realizado: <b>${rv}</b> (${Math.round((rv / pv) * 100)}%)<br/>Aprov./Aval.: <b>${fmtDec((d.aprovR / d.avalR) * 100)}%</b>`));
      barR.addEventListener('mouseleave', () => tip.hide());
      svg.appendChild(barR);

      const vl = svgEl('text', { x: xR + bw / 2, y: yAt(rv) - 5, 'text-anchor': 'middle', fill: hit ? '#065f46' : '#8F1F24', 'font-size': 10.5, 'font-weight': 800 });
      vl.textContent = rv;
      svg.appendChild(vl);

      const ml = svgEl('text', { x: gx + gw / 2, y: H - 10, 'text-anchor': 'middle', fill: '#3f3f46', 'font-size': 10.5, 'font-weight': 600 });
      ml.textContent = d.m;
      svg.appendChild(ml);
    });

    let tHtml = `<thead><tr>
      <th>Mês</th><th class="num">Montados</th><th class="num">Avaliados</th><th class="num">Aprovados</th>
      <th class="num">Aprov./Aval.</th><th class="num">Reversão</th><th class="num">Lotes</th>
      <th class="num">Contratos (R/P)</th><th class="num">Ating.</th><th class="num">Cond.</th><th class="num">Desist.</th>
    </tr></thead><tbody>`;
    hist.forEach((d) => {
      const at = Math.round((d.contR / d.contP) * 100);
      tHtml += `<tr>
        <td><strong>${d.m}</strong></td>
        <td class="num">${d.montR}</td>
        <td class="num">${d.avalR}</td>
        <td class="num">${d.aprovR}</td>
        <td class="num">${fmtDec((d.aprovR / d.avalR) * 100)}%</td>
        <td class="num">${d.revR}</td>
        <td class="num">${d.loteR}</td>
        <td class="num"><strong>${d.contR}</strong> / ${d.contP}</td>
        <td class="num"><span class="badge ${at >= 100 ? 'badge-green' : at >= 75 ? 'badge-amber' : 'badge-red'}">${at}%</span></td>
        <td class="num">${d.cond}</td>
        <td class="num">${d.des}</td>
      </tr>`;
    });
    tHtml += '</tbody>';
    document.getElementById('histTable').innerHTML = tHtml;
  }

  // ============================================================
  // VIEW 5: USUÁRIOS (CRIAR, EDITAR E REMOVER)
  // ============================================================
  async function loadUsersView() {
    updateRetratoLinks();
    try {
      const data = await api('/api/users');
      usersList = data.users || [];
      renderUsersTable();
    } catch (err) {
      toast(err.message);
    }
  }

  function renderUsersTable() {
    const tbl = document.getElementById('usersTable');
    let html = `<thead><tr>
      <th>Login</th><th>Nome de Exibição</th><th>Função / Equipe</th>
      <th>Última Atualização</th><th class="num">Ações</th>
    </tr></thead><tbody>`;

    usersList.forEach((u) => {
      const isMe = currentUser && u.id === currentUser.id;
      const dtStr = u.updatedAt ? new Date(u.updatedAt).toLocaleDateString('pt-BR') : '—';
      html += `<tr>
        <td><strong>${u.username}</strong> ${isMe ? '<span class="badge badge-blue">Você</span>' : ''}</td>
        <td>${u.displayName}</td>
        <td><span class="badge badge-gray">${u.role}</span></td>
        <td>${dtStr}</td>
        <td class="num">
          <button type="button" class="btn btn-sm" data-edit-user="${u.id}">${window.iconSvg('edit', 'ico-sm')} Editar</button>
          <button type="button" class="btn btn-sm btn-danger" data-del-user="${u.id}" ${isMe || usersList.length <= 1 ? 'disabled' : ''}>Remover</button>
        </td>
      </tr>`;
    });
    html += '</tbody>';
    tbl.innerHTML = html;

    tbl.querySelectorAll('[data-edit-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const u = usersList.find((x) => x.id === Number(btn.dataset.editUser));
        if (u) openUserModal(u);
      });
    });

    tbl.querySelectorAll('[data-del-user]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = Number(btn.dataset.delUser);
        const u = usersList.find((x) => x.id === uid);
        if (!u || !confirm(`Remover o usuário "${u.username}"? Ele perderá imediatamente o acesso ao painel.`)) return;
        try {
          await api(`/api/users/${uid}`, { method: 'DELETE' });
          toast(`Usuário "${u.username}" removido.`);
          await loadUsersView();
        } catch (err) {
          toast(err.message);
        }
      });
    });
  }

  function openUserModal(userObj = null) {
    const isEdit = Boolean(userObj);
    document.getElementById('userFormErr').classList.remove('show');
    document.getElementById('userModalTitle').textContent = isEdit ? `Editar Usuário — ${userObj.username}` : 'Cadastrar Novo Usuário';
    document.getElementById('u_id').value = isEdit ? String(userObj.id) : '';
    document.getElementById('u_username').value = isEdit ? userObj.username : '';
    document.getElementById('u_displayName').value = isEdit ? userObj.displayName : '';
    document.getElementById('u_role').value = isEdit ? userObj.role : 'Central de Vendas';
    document.getElementById('u_password').value = '';
    document.getElementById('u_password_label').textContent = isEdit ? 'Nova Senha (opcional)' : 'Senha *';
    document.getElementById('u_password').required = !isEdit;
    document.getElementById('u_password_hint').style.display = isEdit ? 'block' : 'none';
    document.getElementById('userModal').classList.add('open');
  }

  function closeUserModal() {
    document.getElementById('userModal').classList.remove('open');
  }

  // ============================================================
  // NAVIGATION & SYNC
  // ============================================================
  async function reloadStateFromServer() {
    const res = await api('/api/state');
    currentUser = res.user;
    appState = res.state;
    if (!activeMonthId && appState.months.length) activeMonthId = appState.months[0].id;
    if (!editDaysMonthId && appState.months.length) editDaysMonthId = appState.months[0].id;
    if (!ruleMonthId && appState.months.length) ruleMonthId = appState.months[0].id;

    document.getElementById('sidebarUserName').textContent = currentUser.displayName || currentUser.username;
    document.getElementById('sidebarUserRole').textContent = currentUser.role || 'Central de Vendas';
    updateRetratoLinks();
  }

  async function switchView(view) {
    await flushAllPendingSaves(false);
    currentView = view;
    document.querySelectorAll('.view-panel').forEach((p) => p.classList.remove('active'));
    document.getElementById(`view-${view}`).classList.add('active');
    document.querySelectorAll('#mainNav .nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    updateHeaderMeta(view);
    window.scrollTo(0, 0);

    try {
      await reloadStateFromServer();
    } catch {
      return;
    }

    if (view === 'dashboard') renderDashboard();
    if (view === 'entry') renderEntryView();
    if (view === 'esteira') renderEsteiraView();
    if (view === 'setup') renderSetupView();
    if (view === 'history') renderHistoryView();
    if (view === 'users') await loadUsersView();
  }

  document.querySelectorAll('#mainNav .nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Logout
  document.getElementById('btnLogout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  });

  // Export PDF
  document.getElementById('btnPrintPdf').addEventListener('click', () => {
    if (currentView !== 'dashboard') {
      switchView('dashboard').then(() => setTimeout(() => window.print(), 150));
    } else {
      window.print();
    }
  });

  // Dashboard Events
  document.getElementById('dashMonthSel').addEventListener('change', (e) => {
    activeMonthId = e.target.value;
    renderDashboard();
  });
  document.getElementById('btnCopyRetratoLink').addEventListener('click', copyRetratoUrl);

  document.querySelectorAll('#dailyMetricTabs .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#dailyMetricTabs .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      dailyChartMetric = btn.dataset.metric;
      renderDashboard();
    });
  });

  document.querySelectorAll('#teamChartMetricTabs .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#teamChartMetricTabs .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      teamChartMetric = btn.dataset.metric;
      renderDashboard();
    });
  });

  // Entry Events
  document.getElementById('entryMonthSel').addEventListener('change', (e) => {
    activeMonthId = e.target.value;
    const m = getMonth();
    singleDay = m.days[0];
    renderEntryView();
  });

  // Esteira Month Selector
  document.getElementById('esteiraMonthSel').addEventListener('change', async (e) => {
    await flushAllPendingSaves(false);
    activeMonthId = e.target.value;
    renderEsteiraView();
  });

  document.querySelectorAll('#entryLayoutSwitch .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      entryLayout = btn.dataset.layout;
      renderEntryView();
    });
  });

  document.querySelectorAll('#geralModeSwitch .seg-tab').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const month = getMonth();
      const nextMode = btn.dataset.gmode;
      try {
        await api(`/api/months/${encodeURIComponent(month.id)}/mode`, {
          method: 'POST',
          body: JSON.stringify({ geralMode: nextMode })
        });
        await reloadStateFromServer();
        renderEntryView();
        toast(nextMode === 'auto' ? 'Consolidado somando equipes automaticamente!' : 'Edição direta no Consolidado liberada.');
      } catch (err) {
        toast(err.message);
      }
    });
  });

  document.getElementById('btnRecalcTeamP').addEventListener('click', async () => {
    const month = getMonth();
    if (!confirm(`Recalcular os Previstos (P) de ${month.name} usando a Regra do Funil? (Os Realizados R não serão alterados)`)) return;
    try {
      await api(`/api/months/${encodeURIComponent(month.id)}/apply-rule`, {
        method: 'POST',
        body: JSON.stringify({ rules: month.rules })
      });
      await reloadStateFromServer();
      markSavedBadge(false);
      renderEntryView();
      toast('Previstos (P) recalculados no banco SQLite!');
    } catch (err) {
      toast(err.message);
    }
  });

  document.getElementById('btnQuickAddDay').addEventListener('click', async () => {
    const month = getMonth();
    try {
      const res = await api(`/api/months/${encodeURIComponent(month.id)}/add-day`, { method: 'POST' });
      await reloadStateFromServer();
      renderEntryView();
      toast(`Dia ${res.addedDay} adicionado ao mês!`);
    } catch (err) {
      toast(err.message);
    }
  });

  document.getElementById('btnEntryExportCsv').addEventListener('click', exportCsvExcel);

  document.querySelectorAll('#singleInputModeSwitch .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#singleInputModeSwitch .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      singleInputMode = btn.dataset.mode;
      renderEntryView();
    });
  });

  document.getElementById('singleEntryForm').addEventListener('submit', (e) => {
    e.preventDefault();
    flushAllPendingSaves(false);
  });
  document.getElementById('btnNextDay').addEventListener('click', () => {
    flushAllPendingSaves(false);
    goToNextSingleDay();
  });

  document.getElementById('btnClearDay').addEventListener('click', async () => {
    const month = getMonth();
    try {
      await api('/api/entry/day', {
        method: 'DELETE',
        body: JSON.stringify({ monthId: month.id, projectId: entryProjectId, day: singleDay })
      });
      await reloadStateFromServer();
      renderEntryView();
      toast(`Realizado (R) do Dia ${singleDay} limpo no banco.`);
    } catch (err) {
      toast(err.message);
    }
  });

  // Setup Events (100% Auto-Save on Teams, Month Days & Funnel Rules)
  document.getElementById('addTeamForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('nt_name').value.trim();
    const team = Math.max(1, Number(document.getElementById('nt_team').value || 4));
    if (!name) return;
    try {
      await api('/api/teams', { method: 'POST', body: JSON.stringify({ name, team }) });
      document.getElementById('nt_name').value = '';
      await reloadStateFromServer();
      renderSetupView();
      toast(`Equipe "${name}" (${team} promotores) cadastrada no banco!`);
    } catch (err) {
      toast(err.message);
    }
  });

  document.querySelectorAll('#monthCreateModeSwitch .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#monthCreateModeSwitch .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      monthCreateMode = btn.dataset.cmode;
      document.getElementById('nmCalendarFields').style.display = monthCreateMode === 'calendar' ? 'flex' : 'none';
      document.getElementById('nmCountFields').style.display = monthCreateMode === 'count' ? 'flex' : 'none';
      updateNewMonthPreview();
    });
  });

  ['nm_ym', 'nm_start', 'nm_limit', 'nm_holidays', 'nm_count'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateNewMonthPreview);
  });

  document.getElementById('newMonthForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('nm_name').value.trim();
    const ym = document.getElementById('nm_ym').value.trim();
    const gen = computeDaysFromCreateForm();
    if (!name || !ym || gen.days.length < 4) { toast('Preencha nome, código e pelo menos 4 dias úteis.'); return; }
    try {
      await api('/api/months', {
        method: 'POST',
        body: JSON.stringify({
          id: ym,
          name,
          mode: monthCreateMode,
          days: gen.days,
          dayWeekdays: gen.dayWeekdays,
          weeklyDays: gen.weeklyDays,
          rules: getMonth().rules
        })
      });
      await reloadStateFromServer();
      activeMonthId = ym;
      editDaysMonthId = ym;
      ruleMonthId = ym;
      singleDay = gen.days[0];
      document.getElementById('nm_name').value = '';
      renderSetupView();
      toast(`Mês "${name}" criado com ${gen.days.length} dias úteis no SQLite!`);
    } catch (err) {
      toast(err.message);
    }
  });

  function renderMonthsListTable() {
    const tbl = document.getElementById('monthsListTable');
    if (!tbl || !appState || !appState.months.length) return;
    if (!appState.months.some((m) => m.id === editDaysMonthId)) editDaysMonthId = appState.months[0].id;
    let mHtml = `<thead><tr><th>Mês</th><th class="num">Dias Úteis</th><th class="num">Fechamento</th><th class="num">Ações</th></tr></thead><tbody>`;
    appState.months.forEach((m) => {
      const sel = m.id === editDaysMonthId;
      mHtml += `<tr style="${sel ? 'background:var(--vm-red-soft);' : ''}">
        <td><strong>${m.name}</strong></td>
        <td class="num"><span class="badge badge-blue">${m.days.length} dias</span></td>
        <td class="num">Dia ${m.days[m.days.length - 1]}</td>
        <td class="num">
          <button type="button" class="btn btn-sm" data-edit-m="${m.id}">Editar Dias</button>
          <button type="button" class="btn btn-sm btn-danger" data-del-m="${m.id}" ${appState.months.length <= 1 ? 'disabled' : ''}>Excluir</button>
        </td>
      </tr>`;
    });
    mHtml += '</tbody>';
    tbl.innerHTML = mHtml;
    tbl.querySelectorAll('[data-edit-m]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editDaysMonthId = btn.dataset.editM;
        renderSetupView();
      });
    });
    tbl.querySelectorAll('[data-del-m]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (appState.months.length <= 1) return;
        const mid = btn.dataset.delM;
        const mObj = getMonthById(mid);
        if (!confirm(`Excluir o mês "${mObj.name}" e todos os lançamentos dele do banco?`)) return;
        try {
          await api(`/api/months/${encodeURIComponent(mid)}`, { method: 'DELETE' });
          await reloadStateFromServer();
          if (activeMonthId === mid) activeMonthId = appState.months[0].id;
          if (editDaysMonthId === mid) editDaysMonthId = appState.months[0].id;
          if (ruleMonthId === mid) ruleMonthId = appState.months[0].id;
          renderSetupView();
          toast('Mês excluído.');
        } catch (err) {
          toast(err.message);
        }
      });
    });
  }

  async function autoSaveMonthDays(immediate = false) {
    const em = getMonthById(editDaysMonthId);
    const days = document.getElementById('em_days_csv').value.split(',').map((s) => Number(s.trim())).filter((n) => n >= 1 && n <= 31);
    const uniqueDays = Array.from(new Set(days)).sort((a, b) => a - b);
    if (uniqueDays.length < 4) return;
    const wRaw = document.getElementById('em_weekly_csv').value.split(',').map((s) => Number(s.trim())).filter((n) => uniqueDays.includes(n));
    const n = uniqueDays.length;
    const wDays = wRaw.length === 4 ? wRaw : [uniqueDays[Math.floor((n - 1) * 0.22)], uniqueDays[Math.floor((n - 1) * 0.52)], uniqueDays[Math.floor((n - 1) * 0.8)], uniqueDays[n - 1]];

    const prev = pendingActionSaves.get('monthDays');
    if (prev) clearTimeout(prev.timer);
    setStatusPill('monthDaysAutoStatus', 'Salvando dias...', true);
    const exec = async (keepalive = false) => {
      pendingActionSaves.delete('monthDays');
      try {
        await api(`/api/months/${encodeURIComponent(em.id)}/days`, {
          method: 'POST',
          keepalive: Boolean(keepalive),
          body: JSON.stringify({ days: uniqueDays, dayWeekdays: uniqueDays.map(() => ''), weeklyDays: wDays })
        });
        await reloadStateFromServer();
        renderMonthsListTable();
        setStatusPill('monthDaysAutoStatus', `Dias salvos (${n}d) às ${formatTimeNow()}`, false);
      } catch (err) {
        toast(err.message);
      }
    };
    if (immediate) return exec(false);
    const timer = setTimeout(() => exec(false), 380);
    pendingActionSaves.set('monthDays', { timer, exec });
  }

  document.getElementById('em_days_csv').addEventListener('input', () => autoSaveMonthDays(false));
  document.getElementById('em_weekly_csv').addEventListener('input', () => autoSaveMonthDays(false));
  document.getElementById('em_days_csv').addEventListener('change', () => autoSaveMonthDays(true));
  document.getElementById('em_weekly_csv').addEventListener('change', () => autoSaveMonthDays(true));

  document.getElementById('btnQuickSet17').addEventListener('click', () => {
    document.getElementById('em_days_csv').value = Array.from({ length: 17 }, (_, i) => i + 1).join(', ');
    document.getElementById('em_weekly_csv').value = '4, 9, 13, 17';
    autoSaveMonthDays(true);
  });
  document.getElementById('btnQuickSet20').addEventListener('click', () => {
    document.getElementById('em_days_csv').value = Array.from({ length: 20 }, (_, i) => i + 1).join(', ');
    document.getElementById('em_weekly_csv').value = '5, 10, 15, 20';
    autoSaveMonthDays(true);
  });

  document.getElementById('ruleMonthSel').addEventListener('change', (e) => {
    ruleMonthId = e.target.value;
    renderSetupView();
  });

  function scheduleRulesAutoSave(immediate = false) {
    const rm = getMonthById(ruleMonthId);
    const rules = readRulesFromForm();
    const prev = pendingActionSaves.get('rules');
    if (prev) clearTimeout(prev.timer);
    setStatusPill('rulesAutoStatus', 'Salvando regra e Previstos (P)...', true);
    const exec = async (keepalive = false) => {
      pendingActionSaves.delete('rules');
      try {
        await api(`/api/months/${encodeURIComponent(rm.id)}/apply-rule`, {
          method: 'POST',
          keepalive: Boolean(keepalive),
          body: JSON.stringify({ rules })
        });
        await reloadStateFromServer();
        setStatusPill('rulesAutoStatus', `Salvo automaticamente às ${formatTimeNow()}`, false);
      } catch (err) {
        toast(err.message);
      }
    };
    if (immediate) return exec(false);
    const timer = setTimeout(() => exec(false), 380);
    pendingActionSaves.set('rules', { timer, exec });
  }

  ['r_cad', 'r_mont', 'r_aprov_rate', 'r_desist', 'r_restr', 'r_cont', 'r_w1', 'r_w2', 'r_w3', 'r_w4'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => {
      if (id === 'r_cont') document.getElementById('r_w4').value = document.getElementById('r_cont').value;
      if (id === 'r_w4') document.getElementById('r_cont').value = document.getElementById('r_w4').value;
      updateRulePreview();
      scheduleRulesAutoSave(false);
    });
    el.addEventListener('change', () => scheduleRulesAutoSave(true));
  });

  document.getElementById('btnApplyFunnelRule').addEventListener('click', () => {
    scheduleRulesAutoSave(true);
    toast('Previstos (P) recalculados no SQLite!');
  });

  // History Tabs
  document.querySelectorAll('#histMetricTabs .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#histMetricTabs .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      histChartMetric = btn.dataset.metric;
      renderHistoryView();
    });
  });

  // Users CRUD Modal Events
  document.getElementById('btnNewUserModal').addEventListener('click', () => openUserModal(null));
  document.getElementById('btnCloseUserModal').addEventListener('click', closeUserModal);
  document.getElementById('btnCancelUserModal').addEventListener('click', closeUserModal);
  document.getElementById('userModal').addEventListener('click', (e) => {
    if (e.target.id === 'userModal') closeUserModal();
  });

  document.getElementById('userForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('userFormErr');
    errEl.classList.remove('show');
    const uid = document.getElementById('u_id').value;
    const payload = {
      username: document.getElementById('u_username').value.trim(),
      displayName: document.getElementById('u_displayName').value.trim(),
      role: document.getElementById('u_role').value.trim(),
      password: document.getElementById('u_password').value
    };

    try {
      if (uid) {
        await api(`/api/users/${uid}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast(`Usuário "${payload.username}" atualizado!`);
      } else {
        await api('/api/users', { method: 'POST', body: JSON.stringify(payload) });
        toast(`Usuário "${payload.username}" criado!`);
      }
      closeUserModal();
      await loadUsersView();
      await reloadStateFromServer();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.add('show');
    }
  });

  document.getElementById('btnCopyRetratoUrl2').addEventListener('click', copyRetratoUrl);
  document.getElementById('btnRegenRetratoKey').addEventListener('click', async () => {
    if (!confirm('Gerar uma nova chave para o Retrato? O link anterior deixará de funcionar.')) return;
    try {
      const res = await api('/api/retrato/regenerate-key', { method: 'POST' });
      appState.retratoKey = res.retratoKey;
      updateRetratoLinks();
      toast('Novo link de apresentação gerado!');
    } catch (err) {
      toast(err.message);
    }
  });

  // ============================================================
  // LOGIN SPLASH & RAPID STAGGERED DASHBOARD ENTRANCE
  // ============================================================
  function prepareDashboardStaggerTargets() {
    document.querySelectorAll('#mainNav .nav-btn').forEach((btn, idx) => {
      btn.style.setProperty('--nav-i', String(idx));
    });

    const dash = document.getElementById('view-dashboard');
    if (!dash) return [];
    const targets = [];
    const pushIf = (node) => {
      if (node && node.style.display !== 'none') targets.push(node);
    };

    pushIf(dash.querySelector('.context-bar'));
    pushIf(document.getElementById('dashBanner'));
    const alertsEl = document.getElementById('dashAlerts');
    if (alertsEl && alertsEl.children.length > 0) pushIf(alertsEl);
    dash.querySelectorAll('#dashKpis > .kpi-card').forEach(pushIf);
    dash.querySelectorAll('.grid-main > .card').forEach(pushIf);
    pushIf(document.getElementById('dashEsteiraCard'));
    const dailySvg = document.getElementById('svgDailyChart');
    if (dailySvg) pushIf(dailySvg.closest('.card'));
    pushIf(document.getElementById('teamComparisonCard'));
    dash.querySelectorAll('#dashQuality > .card').forEach(pushIf);
    pushIf(document.getElementById('creditSplitCard'));

    targets.forEach((node, idx) => {
      node.classList.add('anim-build-item');
      node.style.setProperty('--stagger-i', String(idx));
    });
    return targets;
  }

  async function bootApp() {
    const rootEl = document.documentElement;
    const isLoginIntro = rootEl.classList.contains('vm-login-intro');
    let cachedName = '';
    try {
      cachedName = sessionStorage.getItem('vm_login_user_name') || '';
      sessionStorage.removeItem('vm_just_logged_in');
      sessionStorage.removeItem('vm_login_user_name');
    } catch {}

    if (!isLoginIntro) {
      await switchView('dashboard');
      return;
    }

    const overlay = document.getElementById('loginSplashOverlay');
    const welcomeNameEl = document.getElementById('splashWelcomeName');
    if (welcomeNameEl && cachedName) welcomeNameEl.textContent = cachedName;

    const startedAt = performance.now();
    let introFinished = false;
    let dataReady = false;
    let staggeredTargets = [];

    const finishIntro = () => {
      if (introFinished) return;
      introFinished = true;
      if (overlay) overlay.classList.add('is-fading');
      void rootEl.offsetWidth;
      rootEl.classList.remove('vm-intro-lock');
      rootEl.classList.add('vm-reveal-active');

      setTimeout(() => {
        rootEl.classList.remove('vm-login-intro');
      }, 380);

      setTimeout(() => {
        rootEl.classList.remove('vm-reveal-active');
        staggeredTargets.forEach((node) => {
          node.classList.remove('anim-build-item');
          node.style.removeProperty('--stagger-i');
        });
        document.querySelectorAll('#mainNav .nav-btn').forEach((btn) => btn.style.removeProperty('--nav-i'));
      }, 1350);
    };

    if (overlay) {
      overlay.addEventListener('click', () => {
        if (dataReady) finishIntro();
      });
    }

    await switchView('dashboard');
    dataReady = true;
    if (welcomeNameEl && !welcomeNameEl.textContent && currentUser) {
      welcomeNameEl.textContent = currentUser.displayName || currentUser.username || '';
    }
    staggeredTargets = prepareDashboardStaggerTargets();

    const elapsed = performance.now() - startedAt;
    const holdRemaining = Math.max(0, 1620 - elapsed);
    setTimeout(finishIntro, holdRemaining);
  }

  // Boot
  bootApp();
})();
