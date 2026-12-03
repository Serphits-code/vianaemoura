/* ============================================================
   RETRATO EXECUTIVO (APENAS VISUALIZAÇÃO DINÂMICA)
   ============================================================ */
(function () {
  const urlParams = new URLSearchParams(window.location.search);
  const chave = urlParams.get('chave') || '';

  let state = null;
  let activeMonthId = urlParams.get('mes') || '';
  let activeProjectId = urlParams.get('equipe') || 'geral';
  let dailyMetric = 'montados';
  let teamMetric = 'montados';

  const tip = window.VMCharts.createTooltipHelper(document.getElementById('tooltip'));

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function renderSelectors() {
    const sel = document.getElementById('retratoMonthSel');
    sel.innerHTML = state.months.map((m) =>
      `<option value="${m.id}" ${m.id === activeMonthId ? 'selected' : ''}>${m.name} (${m.days.length} dias úteis)</option>`
    ).join('');

    const totalProm = state.projects.reduce((a, b) => a + Number(b.team || 0), 0);
    let pillsHtml = `<button type="button" class="team-pill ${activeProjectId === 'geral' ? 'active' : ''}" data-pid="geral">Consolidado Geral <span class="pill-cnt">${totalProm}</span></button>`;
    state.projects.forEach((p) => {
      pillsHtml += `<button type="button" class="team-pill ${activeProjectId === p.id ? 'active' : ''}" data-pid="${p.id}">${p.name} <span class="pill-cnt">${p.team}</span></button>`;
    });
    const pillsWrap = document.getElementById('retratoTeamPills');
    pillsWrap.innerHTML = pillsHtml;
    pillsWrap.querySelectorAll('.team-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeProjectId = btn.dataset.pid;
        renderAll();
      });
    });
  }

  function renderAll() {
    if (!state || !state.months || state.months.length === 0) return;
    if (!state.months.some((m) => m.id === activeMonthId)) activeMonthId = state.months[0].id;
    if (activeProjectId !== 'geral' && !state.projects.some((p) => p.id === activeProjectId)) activeProjectId = 'geral';

    renderSelectors();
    const month = state.months.find((m) => m.id === activeMonthId) || state.months[0];

    window.VMCharts.renderExecutiveDashboard({
      state,
      month,
      projectId: activeProjectId,
      dailyMetric,
      teamMetric,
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
        activeProjectId = pid;
        renderAll();
      }
    });
  }

  async function fetchRetratoData(showToast) {
    try {
      const apiUrl = chave ? `/api/retrato/data?chave=${encodeURIComponent(chave)}` : '/api/retrato/data';
      const res = await fetch(apiUrl);
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error('Falha ao carregar dados');
      state = await res.json();
      const now = new Date();
      document.getElementById('retratoSyncLabel').textContent = `Atualizado às ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      renderAll();
      if (showToast) toast('Dados atualizados do banco SQLite!');
    } catch {
      toast('Erro ao carregar dados do Retrato.');
    }
  }

  document.getElementById('retratoMonthSel').addEventListener('change', (e) => {
    activeMonthId = e.target.value;
    renderAll();
  });

  document.querySelectorAll('#dailyMetricTabs .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#dailyMetricTabs .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      dailyMetric = btn.dataset.metric;
      renderAll();
    });
  });

  document.querySelectorAll('#teamChartMetricTabs .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#teamChartMetricTabs .seg-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      teamMetric = btn.dataset.metric;
      renderAll();
    });
  });

  document.getElementById('btnRefreshRetrato').addEventListener('click', () => fetchRetratoData(true));
  document.getElementById('btnPrintRetrato').addEventListener('click', () => window.print());

  fetchRetratoData(false);
})();
