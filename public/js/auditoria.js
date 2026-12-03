/* Audit Log Frontend — Hidden route /auditoria */
(function () {
  'use strict';

  let currentRows = [];
  let searchTimer = null;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    const box = document.getElementById('toastBox');
    if (!box) return;
    box.textContent = msg;
    box.classList.add('show');
    clearTimeout(box._t);
    box._t = setTimeout(() => box.classList.remove('show'), 2600);
  }

  function actionBadgeClass(action) {
    if (action === 'CRIAR') return 'badge-green';
    if (action === 'EDITAR') return 'badge-amber';
    if (action === 'EXCLUIR') return 'badge-red';
    if (action === 'LOGIN') return 'badge-blue';
    return 'badge-gray';
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return esc(iso);
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function renderDiff(oldValue, newValue) {
    const hasOld = oldValue !== null && oldValue !== undefined && oldValue !== '';
    const hasNew = newValue !== null && newValue !== undefined && newValue !== '';
    if (!hasOld && !hasNew) return '<span style="color:var(--ink-400);">—</span>';
    if (!hasOld && hasNew) {
      return `<div class="audit-diff"><span class="audit-val-new" title="${esc(newValue)}">${esc(newValue)}</span></div>`;
    }
    if (hasOld && !hasNew) {
      return `<div class="audit-diff"><span class="audit-val-old" title="${esc(oldValue)}">${esc(oldValue)}</span><span class="audit-arrow">→</span><span style="color:var(--ink-500); font-size:11.5px;">removido</span></div>`;
    }
    return `
      <div class="audit-diff">
        <span class="audit-val-old" title="${esc(oldValue)}">${esc(oldValue)}</span>
        <span class="audit-arrow">→</span>
        <span class="audit-val-new" title="${esc(newValue)}">${esc(newValue)}</span>
      </div>
    `;
  }

  function syncSelectOptions(selectId, items, defaultLabel) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const prev = sel.value;
    let html = `<option value="">${esc(defaultLabel)}</option>`;
    (items || []).forEach((item) => {
      html += `<option value="${esc(item)}">${esc(item)}</option>`;
    });
    sel.innerHTML = html;
    if (prev && (items || []).includes(prev)) {
      sel.value = prev;
    }
  }

  async function loadAuditLogs() {
    const search = document.getElementById('fSearch').value.trim();
    const actor = document.getElementById('fActor').value;
    const action = document.getElementById('fAction').value;
    const entityType = document.getElementById('fEntity').value;
    const limit = document.getElementById('fLimit').value || '250';

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (actor) params.set('actor', actor);
    if (action) params.set('action', action);
    if (entityType) params.set('entityType', entityType);
    params.set('limit', limit);

    const badge = document.getElementById('auditSyncBadge');
    badge.textContent = 'Consultando...';

    try {
      const res = await fetch(`/api/audit?${params.toString()}`, {
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Erro ao carregar logs de auditoria.');
      }
      const data = await res.json();
      currentRows = data.rows || [];

      syncSelectOptions('fActor', data.distinctActors || [], 'Todos os usuários');
      syncSelectOptions('fEntity', data.distinctEntities || [], 'Todas as áreas');

      document.getElementById('kpiTotal').textContent = String(data.totalCount ?? currentRows.length);
      document.getElementById('kpiToday').textContent = String(data.todayCount ?? 0);
      document.getElementById('kpiShown').textContent = String(currentRows.length);
      document.getElementById('kpiActors').textContent = String((data.distinctActors || []).length);

      const nowStr = new Date().toLocaleTimeString('pt-BR');
      document.getElementById('kpiSyncSub').textContent = `Atualizado às ${nowStr}`;
      badge.textContent = `${currentRows.length} registro(s) carregados às ${nowStr}`;

      const tbody = document.getElementById('auditTableBody');
      if (!currentRows.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:26px; color:var(--ink-500);">Nenhum registro de auditoria encontrado para os filtros atuais.</td></tr>';
        return;
      }

      tbody.innerHTML = currentRows.map((row) => {
        const who = row.actorDisplayName && row.actorDisplayName !== row.actorUsername
          ? `<strong>${esc(row.actorDisplayName)}</strong><span class="audit-meta">@${esc(row.actorUsername)}</span>`
          : `<strong>${esc(row.actorUsername || 'Sistema')}</strong>`;
        const detailsHtml = [
          row.details ? `<span>${esc(row.details)}</span>` : '',
          row.ipAddress ? `<span class="audit-meta">IP: ${esc(row.ipAddress)}</span>` : ''
        ].filter(Boolean).join('') || '<span style="color:var(--ink-400);">—</span>';

        return `
          <tr>
            <td style="white-space:nowrap;" title="${esc(row.createdAt)}">${formatDateTime(row.createdAt)}</td>
            <td>${who}</td>
            <td><span class="badge ${actionBadgeClass(row.action)}">${esc(row.action)}</span></td>
            <td><span class="badge badge-gray">${esc(row.entityType)}</span></td>
            <td><strong>${esc(row.entityLabel)}</strong></td>
            <td>${renderDiff(row.oldValue, row.newValue)}</td>
            <td>${detailsHtml}</td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      badge.textContent = 'Erro ao carregar';
      toast(err.message);
    }
  }

  function exportCsv() {
    if (!currentRows.length) {
      toast('Não há registros para exportar.');
      return;
    }
    const headers = ['ID', 'DataHoraISO', 'DataHoraLocal', 'Login', 'Nome', 'Acao', 'Area', 'Alvo', 'ValorAnterior', 'ValorNovo', 'Detalhes', 'IP'];
    const csvCell = (val) => `"${String(val == null ? '' : val).replace(/"/g, '""')}"`;
    const lines = [headers.map(csvCell).join(';')];
    currentRows.forEach((r) => {
      lines.push([
        r.id,
        r.createdAt,
        formatDateTime(r.createdAt),
        r.actorUsername,
        r.actorDisplayName,
        r.action,
        r.entityType,
        r.entityLabel,
        r.oldValue,
        r.newValue,
        r.details,
        r.ipAddress
      ].map(csvCell).join(';'));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `auditoria_viana_moura_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast('CSV de auditoria baixado.');
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnRefreshAudit').addEventListener('click', loadAuditLogs);
    document.getElementById('btnExportAuditCsv').addEventListener('click', exportCsv);

    document.getElementById('fSearch').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadAuditLogs, 220);
    });

    ['fActor', 'fAction', 'fEntity', 'fLimit'].forEach((id) => {
      document.getElementById(id).addEventListener('change', loadAuditLogs);
    });

    document.getElementById('btnClearFilters').addEventListener('click', () => {
      document.getElementById('fSearch').value = '';
      document.getElementById('fActor').value = '';
      document.getElementById('fAction').value = '';
      document.getElementById('fEntity').value = '';
      document.getElementById('fLimit').value = '250';
      loadAuditLogs();
    });

    loadAuditLogs();
  });
})();
