(() => {
  'use strict';
  const app = document.getElementById('adminApp');
  const modalRoot = document.getElementById('adminModal');
  const state = { user: null, accounts: [], pending: [], activeTab: 'accounts' };

  const RATING_LABEL = { x: 'Adultos (x)', r: 'R (r)', pg13: 'PG-13', kids: 'Niños' };
  const METHOD_LABEL = { binance_usdt: 'Binance USDT', pago_movil: 'Pago Móvil', manual: 'Manual', trial: 'Prueba' };

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') el.className = value;
        else if (key === 'text') el.textContent = value;
        else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
        else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (value === true) el.setAttribute(key, '');
        else el.setAttribute(key, String(value));
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      if (child instanceof Node) el.appendChild(child);
      else el.appendChild(document.createTextNode(String(child)));
    }
    return el;
  }

  async function api(path, options = {}) {
    const method = options.method || 'GET';
    const hasBody = options.body !== undefined;
    const response = await fetch(path, {
      method,
      headers: hasBody ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      body: hasBody ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    if (!response.ok) {
      const message = data && data.error && data.error.message ? data.error.message : `Error HTTP ${response.status}`;
      throw new Error(message);
    }
    return data;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleDateString('es-VE', { day: '2-digit', month: 'short', year: 'numeric' }); }
    catch (_) { return iso; }
  }
  function formatDateTime(iso) {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return iso; }
  }
  function daysBadge(account) {
    if (account.unlimited) return h('span', { class: 'badge ok', text: 'Sin vencimiento' });
    if (account.expired || Number(account.daysLeft) <= 0) return h('span', { class: 'badge bad', text: 'Vencida' });
    const cls = Number(account.daysLeft) <= 2 ? 'badge warn' : 'badge ok';
    return h('span', { class: cls, text: `${account.daysLeft} día${Number(account.daysLeft) === 1 ? '' : 's'}` });
  }
  function toastMessage(el, text, kind) {
    if (!el) return;
    el.className = 'inline-msg ' + (kind || '');
    el.textContent = text;
  }

  function showLogin(error) {
    app.textContent = '';
    const user = h('input', { class: 'input', type: 'text', autocomplete: 'username', placeholder: 'admin', 'aria-label': 'Usuario' });
    const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: 'Contraseña', 'aria-label': 'Contraseña' });
    const msg = h('div', { class: 'inline-msg error', text: error || '' });
    const form = h('form', {
      onSubmit: async (ev) => {
        ev.preventDefault();
        msg.textContent = '';
        try {
          const result = await api('/api/auth/login', { method: 'POST', body: { username: user.value.trim(), password: pass.value } });
          state.user = result.user;
          if (!state.user || state.user.role !== 'admin') {
            msg.textContent = 'Se requiere un usuario administrador.';
            return;
          }
          await loadAll();
        } catch (err) { msg.textContent = err.message || 'Error de inicio de sesión'; }
      },
    },
      h('label', { class: 'field' }, 'Usuario', user),
      h('div', { style: 'height:10px' }),
      h('label', { class: 'field' }, 'Contraseña', pass),
      msg,
      h('div', { style: 'height:14px' }),
      h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Entrar al panel' }),
    );
    app.appendChild(h('div', { class: 'login-page' },
      h('div', { class: 'login-card' },
        h('h1', { text: 'DalePlay Admin' }),
        h('p', { text: 'Gestión de cuentas, recargas y créditos.' }),
        form,
      ),
    ));
  }

  function buildShell() {
    app.textContent = '';
    const logout = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Salir', onClick: async () => {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
      state.user = null; showLogin();
    }});
    const toolbar = h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, 'Dale', h('span', { text: 'Play' }), ' Admin'),
      h('div', { class: 'top-actions' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Refrescar', onClick: () => loadAll() }),
        logout,
      ),
    );
    const tabs = h('div', { class: 'row', style: 'margin-bottom:10px' },
      tabButton('Cuentas', 'accounts'),
      tabButton('Recargas pendientes', 'pending'),
      tabButton('WhatsApp', 'whatsapp'),
    );
    const main = h('main', { class: 'main' }, tabs, h('div', { id: 'adminContent' }));
    app.append(toolbar, main);
  }
  function tabButton(label, tab) {
    return h('button', {
      class: 'btn btn-sm ' + (state.activeTab === tab ? 'btn-primary' : 'btn-secondary'),
      type: 'button', text: label,
      onClick: () => { state.activeTab = tab; render(); },
    });
  }

  async function loadAll() {
    try {
      const [accounts, pending] = await Promise.all([
        api('/api/admin/accounts'),
        api('/api/admin/payments?status=pending'),
      ]);
      state.accounts = accounts.accounts || [];
      state.pending = pending.payments || [];
    } catch (err) {
      if (String(err.message).toLowerCase().includes('sesión') || String(err.message).toLowerCase().includes('autentic')) {
        state.user = null; showLogin(err.message); return;
      }
      console.error(err);
    }
    buildShell();
    render();
  }

  function render() {
    buildShell();
    const content = document.getElementById('adminContent');
    if (state.activeTab === 'accounts') renderAccounts(content);
    else if (state.activeTab === 'pending') renderPending(content);
    else renderWhatsapp(content);
  }

  function renderAccounts(root) {
    const name = h('input', { class: 'input', placeholder: 'Ej. Carlos Pérez' });
    const cedula = h('input', { class: 'input', placeholder: 'V12345678' });
    const phone = h('input', { class: 'input', inputmode: 'tel', placeholder: '04121234567' });
    const owner = h('input', { class: 'input', placeholder: 'Principal' });
    const trial = h('input', { class: 'input', type: 'number', min: '0', value: '7' });
    const rating = h('select', { class: 'select' },
      Object.entries(RATING_LABEL).map(([v, l]) => h('option', { value: v, text: l })));
    const msg = h('div', { class: 'inline-msg' });
    const form = h('form', {
      onSubmit: async (ev) => {
        ev.preventDefault(); msg.textContent = '';
        try {
          await api('/api/admin/accounts', { method: 'POST', body: {
            name: name.value.trim(), cedula: cedula.value.trim(), phone: phone.value.trim(),
            ownerProfileName: owner.value.trim() || 'Principal', trialDays: Number(trial.value) || 0, maxRating: rating.value,
          }});
          name.value = ''; cedula.value = ''; phone.value = ''; owner.value = '';
          await loadAll();
        } catch (err) { toastMessage(msg, err.message, 'error'); }
      },
    },
      h('div', { class: 'form-grid two' },
        h('label', { class: 'field' }, 'Nombre de la cuenta', name),
        h('label', { class: 'field' }, 'Cédula del titular', cedula),
        h('label', { class: 'field' }, 'WhatsApp', phone),
        h('label', { class: 'field' }, 'Perfil principal', owner),
      ),
      h('div', { class: 'form-grid two', style: 'margin-top:10px' },
        h('label', { class: 'field' }, 'Días de prueba', trial),
        h('label', { class: 'field' }, 'Clasificación del perfil', rating),
      ),
      msg,
      h('div', { style: 'height:10px' }),
      h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Crear cuenta' }),
    );
    root.appendChild(h('h2', { class: 'section-title', text: 'Crear cuenta' }));
    root.appendChild(h('div', { class: 'card' }, form));

    root.appendChild(h('h2', { class: 'section-title', text: `Cuentas (${state.accounts.length})` }));
    const grid = h('div', { class: 'account-grid' });
    if (state.accounts.length === 0) grid.appendChild(h('div', { class: 'card sub', text: 'Aún no hay cuentas.' }));
    for (const account of state.accounts) {
      const card = h('div', { class: 'account-card' },
        h('div', { class: 'account-head' },
          h('div', {},
            h('div', { class: 'account-name', text: account.name }),
            h('div', { class: 'account-meta', text: `${account.cedula} · ${account.phone}` }),
          ),
          daysBadge(account),
        ),
        h('div', { class: 'sub', text: `Vence: ${account.unlimited ? 'sin vencimiento' : formatDate(account.accessUntil)} · Perfiles: ${account.profilesCount}${account.pendingPayments ? ` · Recargas pendientes: ${account.pendingPayments}` : ''}` }),
        h('div', { class: 'account-actions' },
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Gestionar', onClick: () => openAccount(account.id) }),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: '+30 días', onClick: async () => {
            try { await api(`/api/admin/accounts/${account.id}/credits`, { method: 'POST', body: { days: 30, kind: 'gift', note: 'Recarga rápida +30 días' } }); await loadAll(); } catch (err) { alert(err.message); }
          }}),
        ),
      );
      grid.appendChild(card);
    }
    root.appendChild(grid);
  }

  function renderPending(root) {
    root.appendChild(h('h2', { class: 'section-title', text: `Recargas pendientes (${state.pending.length})` }));
    if (state.pending.length === 0) root.appendChild(h('div', { class: 'card sub', text: 'No hay recargas pendientes.' }));
    const list = h('div', { class: 'payment-list' });
    for (const pay of state.pending) {
      list.appendChild(h('div', { class: 'card' },
        h('div', { class: 'row-between' },
          h('div', {},
            h('strong', { text: pay.accountName || `Cuenta #${pay.accountId}` }),
            h('div', { class: 'meta sub', text: `${METHOD_LABEL[pay.method] || pay.method} · ${pay.days} días · $${pay.amountUsd}${pay.amountVes ? ` / Bs ${pay.amountVes}` : ''}` }),
            h('div', { class: 'meta sub', text: `${pay.reference ? 'Ref: ' + pay.reference + ' · ' : ''}${formatDateTime(pay.createdAt)}` }),
          ),
          h('span', { class: 'badge warn', text: 'Pendiente' }),
        ),
        h('div', { class: 'account-actions', style: 'margin-top:10px' },
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Confirmar', onClick: async () => {
            try { await api(`/api/admin/payments/${pay.id}/confirm`, { method: 'POST' }); await loadAll(); } catch (err) { alert(err.message); }
          }}),
          h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Rechazar', onClick: async () => {
            try { await api(`/api/admin/payments/${pay.id}/reject`, { method: 'POST', body: {} }); await loadAll(); } catch (err) { alert(err.message); }
          }}),
        ),
      ));
    }
    root.appendChild(list);
  }

  async function renderWhatsapp(root) {
    root.appendChild(h('h2', { class: 'section-title', text: 'WhatsApp Bridge' }));
    const card = h('div', { class: 'card' });
    card.appendChild(h('div', { class: 'sub', text: 'Cargando estado…' }));
    root.appendChild(card);
    try {
      const data = await api('/api/admin/whatsapp');
      const health = data.health || {};
      card.textContent = '';
      card.appendChild(h('div', { class: 'row-between' },
        h('div', {},
          h('strong', { text: health.ok ? (health.connected ? 'Conectado' : 'Bridge activo, sin vincular') : 'Bridge no responde' }),
          h('div', { class: 'sub', text: health.me ? `Número: ${health.me}` : (health.lastError || 'Sin conexión a WhatsApp') }),
        ),
        h('span', { class: 'badge ' + (health.connected ? 'ok' : (health.ok ? 'warn' : 'bad')), text: health.connected ? 'Online' : 'Offline' }),
      ));
      if (!health.connected && data.qr && data.qr.image) {
        card.appendChild(h('div', { class: 'qr-box' }, h('img', { src: data.qr.image, alt: 'QR de WhatsApp' })));
        card.appendChild(h('p', { class: 'hint', text: 'Abre WhatsApp en el teléfono del número DalePlay → Dispositivos vinculados → Vincular dispositivo y escanea este QR.' }));
      } else if (!health.connected) {
        card.appendChild(h('p', { class: 'hint', text: 'Esperando que el bridge genere el QR…' }));
      } else {
        card.appendChild(h('p', { class: 'hint', text: 'El bridge está conectado. Los OTP y avisos se enviarán por WhatsApp.' }));
      }
    } catch (err) {
      card.textContent = '';
      card.appendChild(h('p', { class: 'inline-msg error', text: err.message }));
    }
  }

  async function openAccount(accountId) {
    modalRoot.innerHTML = '';
    modalRoot.classList.remove('hidden');
    const close = () => { modalRoot.classList.add('hidden'); modalRoot.innerHTML = ''; };
    let details;
    try { details = await api(`/api/admin/accounts/${accountId}`); } catch (err) { alert(err.message); close(); return; }
    const account = details.account;
    const body = h('div', { class: 'modal-card' });
    body.appendChild(h('div', { class: 'modal-head' },
      h('h2', { text: account.name }),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Cerrar', onClick: close }),
    ));
    body.appendChild(h('div', { class: 'kv' },
      h('span', {}, h('strong', { text: 'Cédula: ' }), account.cedula),
      h('span', {}, h('strong', { text: 'WhatsApp: ' }), account.phone),
      h('span', {}, h('strong', { text: 'Vence: ' }), account.unlimited ? 'Sin vencimiento' : `${formatDateTime(account.accessUntil)} (${account.daysLeft} días)`),
      daysBadge(account),
    ));

    // Perfiles
    body.appendChild(h('h3', { text: 'Perfiles' }));
    const profRow = h('div', { class: 'profile-list' });
    for (const profile of details.profiles || []) {
      profRow.appendChild(h('span', { class: 'badge', text: `${profile.username} · ${RATING_LABEL[profile.maxRating] || profile.maxRating}` }));
    }
    body.appendChild(profRow);
    const profName = h('input', { class: 'input', placeholder: 'Nombre del nuevo perfil (ej. Niños)' });
    const profRating = h('select', { class: 'select' }, Object.entries(RATING_LABEL).map(([v, l]) => h('option', { value: v, text: l })));
    const profMsg = h('div', { class: 'inline-msg' });
    body.appendChild(h('div', { class: 'form-grid two', style: 'margin-bottom:8px' },
      h('label', { class: 'field' }, 'Nuevo perfil', profName),
      h('label', { class: 'field' }, 'Clasificación', profRating),
    ));
    body.appendChild(h('div', { class: 'row' },
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Agregar perfil', onClick: async () => {
        if (!profName.value.trim()) return;
        try { await api(`/api/admin/accounts/${accountId}/profiles`, { method: 'POST', body: { name: profName.value.trim(), maxRating: profRating.value } }); close(); openAccount(accountId); } catch (err) { toastMessage(profMsg, err.message, 'error'); }
      }}),
      profMsg,
    ));

    body.appendChild(h('div', { class: 'divider' }));
    // Dar créditos
    body.appendChild(h('h3', { text: 'Dar / ajustar días' }));
    const creditDays = h('input', { class: 'input', type: 'number', value: '30' });
    const creditNote = h('input', { class: 'input', placeholder: 'Nota (prueba, regalo, ajuste)' });
    const creditMsg = h('div', { class: 'inline-msg' });
    body.appendChild(h('div', { class: 'form-grid two' },
      h('label', { class: 'field' }, 'Días', creditDays),
      h('label', { class: 'field' }, 'Nota', creditNote),
    ));
    body.appendChild(h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Aplicar crédito', onClick: async () => {
        try { await api(`/api/admin/accounts/${accountId}/credits`, { method: 'POST', body: { days: Number(creditDays.value) || 0, kind: 'adjustment', note: creditNote.value.trim() } }); close(); await loadAll(); openAccount(accountId); } catch (err) { toastMessage(creditMsg, err.message, 'error'); }
      }}),
      h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Vencer ahora', onClick: async () => {
        if (!confirm('¿Suspender inmediatamente esta cuenta?')) return;
        try { await api(`/api/admin/accounts/${accountId}/expire`, { method: 'POST' }); close(); await loadAll(); } catch (err) { alert(err.message); }
      }}),
      creditMsg,
    ));

    body.appendChild(h('div', { class: 'divider' }));
    // Registrar pago / recarga
    body.appendChild(h('h3', { text: 'Registrar pago / recarga' }));
    const method = h('select', { class: 'select' }, Object.entries(METHOD_LABEL).filter(([v]) => v !== 'trial').map(([v, l]) => h('option', { value: v, text: l })));
    const payDays = h('input', { class: 'input', type: 'number', min: '1', value: '30' });
    const payUsd = h('input', { class: 'input', type: 'number', min: '0', step: '0.01', value: '6' });
    const payVes = h('input', { class: 'input', type: 'number', min: '0', step: '0.01', placeholder: 'Monto Bs (opcional)' });
    const payRef = h('input', { class: 'input', placeholder: 'Referencia / tx hash' });
    const payNote = h('input', { class: 'input', placeholder: 'Nota' });
    const payMsg = h('div', { class: 'inline-msg' });
    body.appendChild(h('div', { class: 'form-grid two' },
      h('label', { class: 'field' }, 'Método', method),
      h('label', { class: 'field' }, 'Días a acreditar', payDays),
      h('label', { class: 'field' }, 'Monto USD', payUsd),
      h('label', { class: 'field' }, 'Monto Bs', payVes),
      h('label', { class: 'field' }, 'Referencia', payRef),
      h('label', { class: 'field' }, 'Nota', payNote),
    ));
    body.appendChild(h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Registrar pago', onClick: async () => {
        try {
          await api(`/api/admin/accounts/${accountId}/payments`, { method: 'POST', body: {
            method: method.value, days: Number(payDays.value) || 0, amountUsd: Number(payUsd.value) || 0,
            amountVes: Number(payVes.value) || 0, reference: payRef.value.trim(), note: payNote.value.trim(),
          }});
          close(); await loadAll(); openAccount(accountId);
        } catch (err) { toastMessage(payMsg, err.message, 'error'); }
      }}),
      payMsg,
    ));

    body.appendChild(h('div', { class: 'divider' }));
    body.appendChild(h('h3', { text: 'Historial de créditos' }));
    const ledgerList = h('div', { class: 'ledger-list' });
    for (const item of details.ledger || []) {
      ledgerList.appendChild(h('div', { class: 'ledger-item' },
        h('div', {}, h('strong', { text: `${item.deltaDays > 0 ? '+' : ''}${item.deltaDays} días · ${item.kind}` }), h('div', { class: 'meta sub', text: `${item.note || item.reference || ''}` })),
        h('span', { class: 'sub', text: formatDate(item.createdAt) }),
      ));
    }
    body.appendChild(ledgerList);

    body.appendChild(h('div', { class: 'divider' }));
    body.appendChild(h('h3', { text: 'Pagos' }));
    const payList = h('div', { class: 'payment-list' });
    for (const pay of details.payments || []) {
      payList.appendChild(h('div', { class: 'ledger-item' },
        h('div', {}, h('strong', { text: `${METHOD_LABEL[pay.method] || pay.method} · +${pay.days} días · $${pay.amountUsd}` }), h('div', { class: 'meta sub', text: `${pay.reference || ''} ${pay.status}` })),
        h('span', { class: 'sub', text: formatDate(pay.createdAt) }),
      ));
    }
    body.appendChild(payList);

    modalRoot.appendChild(body);
  }

  async function init() {
    try {
      const me = await api('/api/auth/me');
      if (me && me.user && me.user.role === 'admin') {
        state.user = me.user;
        await loadAll();
        return;
      }
    } catch (_) {}
    showLogin();
  }
  init();
})();
