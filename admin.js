(() => {
  'use strict';
  const app = document.getElementById('adminApp');
  const modalRoot = document.getElementById('adminModal');
  const toastHost = document.getElementById('toastHost');
  const state = {
    user: null,
    accounts: [],
    payments: [],
    pending: [],
    activeTab: 'overview',
    accountFilter: 'all',
    search: '',
    loading: true,
    detail: null,
    detailTab: 'pago',
    selectedPlan: 30,
  };
  const RATING_LABEL = { x: 'Adultos', r: 'R', pg13: 'PG-13', kids: 'Niños' };
  const METHOD_LABEL = { binance_usdt: 'Binance USDT', pago_movil: 'Pago Móvil', manual: 'Manual', trial: 'Prueba' };
  const PLANS = [
    { days: 1, usd: 0.5, label: '1 día' },
    { days: 7, usd: 1.5, label: '7 días' },
    { days: 15, usd: 3, label: '15 días' },
    { days: 30, usd: 6, label: '30 días' },
    { days: 60, usd: 11, label: '60 días' },
    { days: 90, usd: 16, label: '90 días' },
  ];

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

  function toast(text, kind) {
    const el = h('div', { class: 'toast' + (kind ? ' ' + kind : ''), text });
    toastHost.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; }, 2600);
    setTimeout(() => el.remove(), 3000);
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
  function money(v) {
    const n = Number(v) || 0;
    return '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
  }
  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    return (parts[0]?.charAt(0) || '?').toUpperCase() + (parts[1]?.charAt(0) || '').toUpperCase();
  }
  function accountExpired(a) { return !a.unlimited && (!!a.expired || Number(a.daysLeft) <= 0); }
  function accountExpiring(a) { return !a.unlimited && !accountExpired(a) && Number(a.daysLeft) <= 3; }
  function statusBadge(a) {
    if (a.unlimited) return h('span', { class: 'badge ok', text: 'Sin vencimiento' });
    if (accountExpired(a)) return h('span', { class: 'badge bad', text: 'Vencida' });
    if (accountExpiring(a)) return h('span', { class: 'badge warn', text: `${a.daysLeft} día${Number(a.daysLeft) === 1 ? '' : 's'}` });
    return h('span', { class: 'badge ok', text: `${a.daysLeft} días` });
  }
  function paymentBadge(status) {
    if (status === 'confirmed') return h('span', { class: 'badge ok', text: 'Confirmado' });
    if (status === 'rejected') return h('span', { class: 'badge bad', text: 'Rechazado' });
    return h('span', { class: 'badge warn', text: 'Pendiente' });
  }

  function showLogin(error) {
    app.textContent = '';
    const user = h('input', { class: 'input', type: 'text', autocomplete: 'username', placeholder: 'admin', 'aria-label': 'Usuario' });
    const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: 'Contraseña', 'aria-label': 'Contraseña' });
    const msg = h('div', { class: 'inline-msg error', text: error || '' });
    const form = h('form', {
      class: 'stack',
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
      h('label', { class: 'field' }, 'Contraseña', pass),
      msg,
      h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Entrar al panel' }),
    );
    app.appendChild(h('div', { class: 'login-screen' },
      h('div', { class: 'login-card' },
        h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, '▶'), h('span', {}, 'Dale', h('strong', { text: 'Play' }), ' Admin')),
        h('h1', { text: 'Panel de administración' }),
        h('p', { text: 'Gestiona cuentas, créditos, pagos y WhatsApp.' }),
        form,
      ),
    ));
    setTimeout(() => user.focus(), 40);
  }

  async function loadAll() {
    state.loading = true;
    try {
      const [accountsRes, paymentsRes] = await Promise.all([
        api('/api/admin/accounts'),
        api('/api/admin/payments'),
      ]);
      state.accounts = accountsRes.accounts || [];
      state.payments = paymentsRes.payments || [];
      state.pending = state.payments.filter((p) => p.status === 'pending');
    } catch (err) {
      const message = String(err.message || '');
      if (message.toLowerCase().includes('sesión') || message.toLowerCase().includes('autentic')) {
        state.user = null;
        showLogin(message);
        return;
      }
      toast(message || 'No se pudo cargar el panel', 'error');
    } finally {
      state.loading = false;
    }
    render();
  }

  function topbar() {
    const email = state.user && state.user.username ? state.user.username : 'admin';
    return h('header', { class: 'topbar' },
      h('div', { class: 'topbar-inner' },
        h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, '▶'), h('span', {}, 'Dale', h('strong', { text: 'Play' }), ' Admin')),
        h('div', { class: 'top-actions' },
          h('span', { class: 'user-pill' }, h('span', { class: 'user-avatar', text: initials(email) }), email),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Actualizar', onClick: () => loadAll() }),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Salir', onClick: async () => {
            try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
            state.user = null; showLogin();
          }}),
        ),
      ),
    );
  }

  function tabs() {
    const pendingCount = state.pending.length;
    const items = [
      ['overview', 'Resumen', null],
      ['accounts', 'Cuentas', state.accounts.length || null],
      ['payments', 'Recargas', pendingCount || null],
      ['whatsapp', 'WhatsApp', null],
    ];
    const row = h('div', { class: 'tabs', role: 'tablist' });
    for (const [key, label, count] of items) {
      const alert = key === 'payments' && pendingCount > 0;
      row.appendChild(h('button', {
        class: 'tab' + (state.activeTab === key ? ' active' : ''),
        type: 'button', role: 'tab', 'aria-selected': state.activeTab === key ? 'true' : 'false',
        onClick: () => { state.activeTab = key; render(); if (key === 'whatsapp') renderWhatsapp(); },
      },
        label,
        count !== null ? h('span', { class: 'tab-count' + (alert ? ' alert' : ''), text: String(count) }) : null,
      ));
    }
    return row;
  }

  function render() {
    if (!state.user) return;
    app.textContent = '';
    const content = h('div', { id: 'adminContent' });
    app.append(
      topbar(),
      h('main', { class: 'main' }, tabs(), content),
    );
    if (state.activeTab === 'overview') renderOverview(content);
    else if (state.activeTab === 'accounts') renderAccounts(content);
    else if (state.activeTab === 'payments') renderPayments(content);
    else if (state.activeTab === 'whatsapp') renderWhatsapp(content);
  }

  function renderOverview(root) {
    const accounts = state.accounts;
    const active = accounts.filter((a) => !accountExpired(a)).length;
    const expiring = accounts.filter(accountExpiring).length;
    const expired = accounts.filter(accountExpired).length;
    const pendingUsd = state.pending.reduce((sum, p) => sum + (Number(p.amountUsd) || 0), 0);
    const confirmed = state.payments.filter((p) => p.status === 'confirmed');
    const revenue = confirmed.reduce((sum, p) => sum + (Number(p.amountUsd) || 0), 0);
    const kpis = [
      ['Cuentas activas', active, 'good', `${accounts.length} en total`],
      ['Por vencer (≤3 días)', expiring, expiring ? 'warn' : '', 'Requieren recarga pronto'],
      ['Cuentas vencidas', expired, expired ? 'bad' : '', 'Suspendidas hasta recargar'],
      ['Recargas pendientes', state.pending.length, state.pending.length ? 'warn' : '', pendingUsd ? money(pendingUsd) + ' por confirmar' : 'Sin pagos pendientes'],
    ];
    root.appendChild(h('div', { class: 'hero-row' },
      h('div', {},
        h('h1', { text: 'Resumen' }),
        h('p', { text: `Ingresos confirmados: ${money(revenue)} · ${confirmed.length} pago${confirmed.length === 1 ? '' : 's'}` }),
      ),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: '+ Nueva cuenta', onClick: () => openCreateAccount() }),
    ));
    const grid = h('div', { class: 'kpi-grid' });
    for (const [label, value, cls, sub] of kpis) {
      grid.appendChild(h('div', { class: 'kpi ' + (cls || '') },
        h('div', { class: 'kpi-label', text: label }),
        h('div', { class: 'kpi-value', text: String(value) }),
        h('div', { class: 'kpi-sub', text: sub }),
      ));
    }
    root.appendChild(grid);

    if (state.pending.length > 0) {
      root.appendChild(h('div', { class: 'section-label', text: 'Recargas pendientes' }));
      const list = h('div', { class: 'payment-list' });
      for (const p of state.pending.slice(0, 5)) list.appendChild(paymentCard(p));
      root.appendChild(list);
      if (state.pending.length > 5) {
        root.appendChild(h('div', { style: { marginTop: '8px' } },
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Ver todas las recargas', onClick: () => { state.activeTab = 'payments'; render(); } }),
        ));
      }
    }

    const soon = accounts.filter((a) => accountExpiring(a) || accountExpired(a)).slice(0, 6);
    root.appendChild(h('div', { class: 'section-label', text: 'Cuentas que requieren atención' }));
    if (soon.length === 0) {
      root.appendChild(h('div', { class: 'empty', text: 'Todas las cuentas están al día.' }));
    } else {
      const list = h('div', { class: 'account-list' });
      for (const a of soon) list.appendChild(accountRow(a));
      root.appendChild(list);
    }
  }

  function filteredAccounts() {
    const q = state.search.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return state.accounts.filter((a) => {
      if (state.accountFilter === 'active' && accountExpired(a)) return false;
      if (state.accountFilter === 'expiring' && !accountExpiring(a)) return false;
      if (state.accountFilter === 'expired' && !accountExpired(a)) return false;
      if (!q) return true;
      const text = `${a.name} ${a.cedula} ${a.phone}`.toLowerCase();
      const phoneDigits = String(a.phone || '').replace(/\D/g, '');
      return text.includes(q) || (digits.length >= 2 && phoneDigits.includes(digits));
    });
  }

  function renderAccounts(root) {
    const search = h('input', {
      class: 'input', type: 'search', placeholder: 'Buscar por nombre, cédula o WhatsApp', value: state.search,
      'aria-label': 'Buscar cuentas',
      onInput: (e) => { state.search = e.target.value; renderAccountsBody(); },
    });
    const filters = [
      ['all', 'Todas'], ['active', 'Activas'], ['expiring', 'Por vencer'], ['expired', 'Vencidas'],
    ];
    const filterRow = h('div', { class: 'filter-chips' });
    for (const [key, label] of filters) {
      filterRow.appendChild(h('button', {
        class: 'chip' + (state.accountFilter === key ? ' active' : ''), type: 'button', text: label,
        onClick: () => { state.accountFilter = key; render(); },
      }));
    }
    root.appendChild(h('div', { class: 'hero-row' },
      h('div', {}, h('h1', { text: 'Cuentas' }), h('p', { text: `${state.accounts.length} cuentas registradas` })),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: '+ Nueva cuenta', onClick: () => openCreateAccount() }),
    ));
    root.appendChild(h('div', { class: 'toolbar' },
      h('div', { class: 'search-wrap' }, h('span', { class: 'search-icon', text: '⌕' }), search),
      filterRow,
    ));
    root.appendChild(h('div', { id: 'accountsBody' }));
    renderAccountsBody();
  }

  function renderAccountsBody() {
    const host = document.getElementById('accountsBody');
    if (!host) return;
    host.textContent = '';
    const list = filteredAccounts();
    if (list.length === 0) {
      host.appendChild(h('div', { class: 'empty', text: state.search ? 'No hay cuentas que coincidan con la búsqueda.' : 'Aún no hay cuentas. Crea la primera.' }));
      return;
    }
    const wrap = h('div', { class: 'account-list' });
    for (const a of list) wrap.appendChild(accountRow(a));
    host.appendChild(wrap);
  }

  function accountRow(a) {
    const pending = Number(a.pendingPayments) || 0;
    return h('div', { class: 'account-row' },
      h('div', { class: 'avatar', text: initials(a.name) }),
      h('div', { class: 'account-main' },
        h('div', { class: 'account-name' }, a.name, statusBadge(a), pending ? h('span', { class: 'badge warn', text: `${pending} pago pendiente` }) : null),
        h('div', { class: 'account-meta' },
          h('span', { text: a.cedula }),
          h('span', { text: a.phone }),
          h('span', { text: `${a.profilesCount || 0} perfil${Number(a.profilesCount) === 1 ? '' : 'es'}` }),
          h('span', { text: a.unlimited ? 'Sin vencimiento' : `Vence ${formatDate(a.accessUntil)}` }),
        ),
        h('div', { class: 'account-actions' },
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Gestionar', onClick: () => openAccount(a.id) }),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: '+30 días', onClick: async () => {
            try {
              await api(`/api/admin/accounts/${a.id}/credits`, { method: 'POST', body: { days: 30, kind: 'gift', note: 'Recarga rápida +30 días' } });
              toast(`${a.name}: +30 días agregados`, 'ok');
              await loadAll();
            } catch (err) { toast(err.message, 'error'); }
          }}),
        ),
      ),
      h('div', { class: 'account-side' },
        h('span', { class: 'muted', text: a.unlimited ? '' : `${a.daysLeft} días` }),
      ),
    );
  }

  function paymentCard(p) {
    return h('div', { class: 'payment-card' },
      h('div', { class: 'payment-head' },
        h('div', {},
          h('div', { class: 'payment-title', text: p.accountName || `Cuenta #${p.accountId}` }),
          h('div', { class: 'payment-meta', text: `${METHOD_LABEL[p.method] || p.method} · +${p.days} días · ${money(p.amountUsd)}${p.amountVes ? ` / Bs ${p.amountVes}` : ''}` }),
          h('div', { class: 'payment-meta', text: `${p.reference ? 'Ref: ' + p.reference + ' · ' : ''}${formatDateTime(p.createdAt)}` }),
        ),
        paymentBadge(p.status),
      ),
      h('div', { class: 'payment-actions' },
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Confirmar pago', onClick: async () => {
          try {
            await api(`/api/admin/payments/${p.id}/confirm`, { method: 'POST' });
            toast(`Pago confirmado: +${p.days} días para ${p.accountName || 'la cuenta'}`, 'ok');
            await loadAll();
          } catch (err) { toast(err.message, 'error'); }
        }}),
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Rechazar', onClick: async () => {
          try {
            await api(`/api/admin/payments/${p.id}/reject`, { method: 'POST', body: {} });
            toast('Pago rechazado', 'ok');
            await loadAll();
          } catch (err) { toast(err.message, 'error'); }
        }}),
        p.accountId ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Ver cuenta', onClick: () => openAccount(p.accountId) }) : null,
      ),
    );
  }

  function renderPayments(root) {
    root.appendChild(h('div', { class: 'hero-row' },
      h('div', {}, h('h1', { text: 'Recargas pendientes' }), h('p', { text: `${state.pending.length} pago${state.pending.length === 1 ? '' : 's'} por confirmar` })),
    ));
    if (state.pending.length === 0) {
      root.appendChild(h('div', { class: 'empty', text: 'No hay recargas pendientes. Todo al día.' }));
      return;
    }
    const list = h('div', { class: 'payment-list' });
    for (const p of state.pending) list.appendChild(paymentCard(p));
    root.appendChild(list);

    const recent = state.payments.filter((p) => p.status !== 'pending').slice(0, 8);
    if (recent.length > 0) {
      root.appendChild(h('div', { class: 'section-label', text: 'Últimos pagos procesados' }));
      const tl = h('div', { class: 'timeline' });
      for (const p of recent) {
        tl.appendChild(h('div', { class: 'timeline-item' },
          h('div', {},
            h('strong', { text: `${p.accountName || 'Cuenta'} · ${METHOD_LABEL[p.method] || p.method} · +${p.days} días` }),
            h('div', { class: 'sub', text: `${money(p.amountUsd)}${p.reference ? ' · ' + p.reference : ''} · ${formatDateTime(p.confirmedAt || p.createdAt)}` }),
          ),
          paymentBadge(p.status),
        ));
      }
      root.appendChild(tl);
    }
  }

  async function renderWhatsapp(root) {
    root.appendChild(h('div', { class: 'hero-row' }, h('div', {}, h('h1', { text: 'WhatsApp' }), h('p', { text: 'Conexión del bridge para OTP, recibos y avisos' }))));
    const card = h('div', { class: 'card whatsapp-card' }, h('div', { class: 'muted', text: 'Cargando estado…' }));
    root.appendChild(card);
    try {
      const data = await api('/api/admin/whatsapp');
      const health = data.health || {};
      card.textContent = '';
      card.appendChild(h('div', { class: 'status-row' },
        h('div', { class: 'row', style: { alignItems: 'center', gap: '9px' } },
          h('span', { class: 'status-dot' + (health.connected ? ' on' : '') }),
          h('div', {},
            h('strong', { text: health.ok ? (health.connected ? 'Conectado' : 'Bridge activo, sin vincular') : 'Bridge no responde' }),
            h('div', { class: 'muted', text: health.me ? `Número: ${health.me}` : (health.lastError || 'Sin conexión a WhatsApp') }),
          ),
        ),
        h('span', { class: 'badge ' + (health.connected ? 'ok' : (health.ok ? 'warn' : 'bad')), text: health.connected ? 'Online' : 'Offline' }),
      ));
      if (!health.connected && data.qr && data.qr.image) {
        card.appendChild(h('div', { class: 'qr-box' }, h('img', { src: data.qr.image, alt: 'QR de WhatsApp' })));
        card.appendChild(h('p', { class: 'hint', text: 'WhatsApp → Dispositivos vinculados → Vincular dispositivo. Escanea este QR.' }));
      } else if (!health.connected) {
        card.appendChild(h('p', { class: 'hint', text: 'El bridge está generando el QR. Pulsa Actualizar en unos segundos.' }));
      } else {
        card.appendChild(h('p', { class: 'hint', text: 'Los códigos de acceso, recibos y avisos de vencimiento se envían por este número.' }));
      }
      if (!health.connected) {
        card.appendChild(h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Actualizar estado', onClick: () => renderWhatsapp(root) }));
      }
    } catch (err) {
      card.textContent = '';
      card.appendChild(h('p', { class: 'inline-msg error', text: err.message }));
    }
  }

  function openCreateAccount() {
    const name = h('input', { class: 'input', placeholder: 'Ej. Carlos Pérez' });
    const cedula = h('input', { class: 'input', placeholder: 'V12345678' });
    const phone = h('input', { class: 'input', type: 'tel', inputmode: 'tel', placeholder: '04121234567' });
    const owner = h('input', { class: 'input', placeholder: 'Principal' });
    const trial = h('select', { class: 'select' }, [
      ['0', 'Sin prueba (0 días)'], ['1', '1 día'], ['7', '7 días'], ['14', '14 días'], ['30', '30 días'],
    ].map(([v, l]) => h('option', { value: v, text: l })));
    trial.value = '7';
    const rating = h('select', { class: 'select' }, Object.entries(RATING_LABEL).map(([v, l]) => h('option', { value: v, text: l })));
    const msg = h('div', { class: 'inline-msg' });
    const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Crear cuenta' });
    const form = h('form', {
      onSubmit: async (ev) => {
        ev.preventDefault();
        msg.textContent = '';
        submit.disabled = true; submit.textContent = 'Creando…';
        try {
          const details = await api('/api/admin/accounts', { method: 'POST', body: {
            name: name.value.trim(), cedula: cedula.value.trim(), phone: phone.value.trim(),
            ownerProfileName: owner.value.trim() || 'Principal', trialDays: Number(trial.value) || 0, maxRating: rating.value,
          }});
          closeModal();
          toast(`Cuenta creada: ${details.account?.name || name.value.trim()}`, 'ok');
          await loadAll();
        } catch (err) {
          msg.textContent = err.message || 'No se pudo crear la cuenta';
          msg.className = 'inline-msg error';
          submit.disabled = false; submit.textContent = 'Crear cuenta';
        }
      },
    },
      h('div', { class: 'form-grid two' },
        h('label', { class: 'field' }, 'Nombre de la cuenta', name),
        h('label', { class: 'field' }, 'Cédula del titular', cedula),
        h('label', { class: 'field' }, 'WhatsApp', phone),
        h('label', { class: 'field' }, 'Perfil principal', owner),
        h('label', { class: 'field' }, 'Días de prueba', trial),
        h('label', { class: 'field' }, 'Clasificación', rating),
      ),
      msg,
      h('div', { style: { height: '12px' } }),
      submit,
    );
    openModal(h('div', {},
      h('div', { class: 'modal-head' },
        h('div', { class: 'modal-title' },
          h('div', { class: 'avatar', text: '+' }),
          h('div', {}, h('h2', { text: 'Nueva cuenta' }), h('div', { class: 'sub', text: 'Crea una cuenta prepago con su perfil principal' })),
        ),
        h('button', { class: 'btn btn-secondary close-btn', type: 'button', text: '✕', 'aria-label': 'Cerrar', onClick: closeModal }),
      ),
      form,
    ));
  }

  function openModal(node) {
    modalRoot.innerHTML = '';
    modalRoot.appendChild(h('div', { class: 'modal-card' }, node));
    modalRoot.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    modalRoot.onclick = (e) => { if (e.target === modalRoot) closeModal(); };
  }
  function closeModal() {
    modalRoot.classList.add('hidden');
    modalRoot.innerHTML = '';
    modalRoot.onclick = null;
    document.body.style.overflow = '';
  }

  async function openAccount(accountId, tab) {
    let details;
    try { details = await api(`/api/admin/accounts/${accountId}`); }
    catch (err) { toast(err.message, 'error'); return; }
    state.detail = details;
    if (tab) state.detailTab = tab;
    renderAccountModal();
  }

  function renderAccountModal() {
    const details = state.detail;
    if (!details) return;
    const a = details.account;
    const tab = state.detailTab || 'pago';
    const modal = h('div', {});

    modal.appendChild(h('div', { class: 'modal-head' },
      h('div', { class: 'modal-title' },
        h('div', { class: 'avatar', text: initials(a.name) }),
        h('div', {},
          h('h2', { text: a.name }),
          h('div', { class: 'sub', text: `${a.cedula} · ${a.phone}` }),
        ),
      ),
      h('button', { class: 'btn btn-secondary close-btn', type: 'button', text: '✕', 'aria-label': 'Cerrar', onClick: closeModal }),
    ));

    modal.appendChild(h('div', { class: 'kv-grid' },
      h('div', { class: 'kv' }, 'Estado', h('strong', {}, statusBadge(a))),
      h('div', { class: 'kv' }, 'Días restantes', h('strong', { text: a.unlimited ? '∞' : `${a.daysLeft} días` })),
      h('div', { class: 'kv' }, 'Vence', h('strong', { text: a.unlimited ? 'Sin vencimiento' : formatDateTime(a.accessUntil) })),
      h('div', { class: 'kv' }, 'Perfiles', h('strong', { text: String((details.profiles || []).length) })),
    ));

    const subtabs = h('div', { class: 'subtabs' });
    for (const [key, label] of [['pago', 'Recargar'], ['perfiles', 'Perfiles'], ['dispositivos', 'Dispositivos'], ['movimientos', 'Movimientos']]) {
      subtabs.appendChild(h('button', {
        class: 'subtab' + (tab === key ? ' active' : ''), type: 'button', text: label,
        onClick: () => { state.detailTab = key; renderAccountModal(); },
      }));
    }
    modal.appendChild(subtabs);

    if (tab === 'pago') modal.appendChild(renderAccountPayTab(a));
    else if (tab === 'perfiles') modal.appendChild(renderProfilesTab(a, details));
    else if (tab === 'dispositivos') modal.appendChild(renderDevicesTab(a, details));
    else modal.appendChild(renderMovementsTab(details));

    modal.appendChild(h('div', { class: 'danger-zone' },
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Recordar por WhatsApp', onClick: async () => {
          try {
            await api(`/api/admin/accounts/${a.id}/remind`, { method: 'POST' });
            toast('Recordatorio enviado por WhatsApp', 'ok');
          } catch (err) { toast(err.message, 'error'); }
        }}),
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Vencer ahora', onClick: async () => {
          if (!confirm('¿Suspender inmediatamente esta cuenta?')) return;
          try {
            await api(`/api/admin/accounts/${a.id}/expire`, { method: 'POST' });
            toast('Cuenta vencida', 'ok');
            await loadAll();
            await openAccount(a.id, state.detailTab);
          } catch (err) { toast(err.message, 'error'); }
        }}),
      ),
    ));
    openModal(modal);
  }

  function renderAccountPayTab(a) {
    const wrap = h('div', {});
    const planGrid = h('div', { class: 'plan-grid' });
    const planValue = { days: 30, usd: 6 };
    const method = h('select', { class: 'select' }, Object.entries(METHOD_LABEL).filter(([k]) => k !== 'trial').map(([v, l]) => h('option', { value: v, text: l })));
    const daysInput = h('input', { class: 'input', type: 'number', min: '1', value: '30' });
    const usdInput = h('input', { class: 'input', type: 'number', min: '0', step: '0.01', value: '6' });
    const vesInput = h('input', { class: 'input', type: 'number', min: '0', step: '0.01', placeholder: 'Solo Pago Móvil' });
    const refInput = h('input', { class: 'input', placeholder: 'Referencia / tx hash' });
    const noteInput = h('input', { class: 'input', placeholder: 'Nota (opcional)' });
    const msg = h('div', { class: 'inline-msg' });
    const renderPlans = () => {
      planGrid.textContent = '';
      for (const p of PLANS) {
        planGrid.appendChild(h('button', {
          class: 'plan-chip' + (planValue.days === p.days ? ' active' : ''), type: 'button',
          onClick: () => {
            planValue.days = p.days; planValue.usd = p.usd;
            daysInput.value = String(p.days);
            usdInput.value = String(p.usd);
            renderPlans();
          },
        }, p.label, h('small', { text: money(p.usd) })));
      }
    };
    renderPlans();
    const submit = h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Registrar pago y sumar días', onClick: async () => {
      const days = Number(daysInput.value) || 0;
      if (days <= 0) { msg.textContent = 'Indica los días a acreditar.'; msg.className = 'inline-msg error'; return; }
      submit.disabled = true; submit.textContent = 'Registrando…';
      try {
        await api(`/api/admin/accounts/${a.id}/payments`, { method: 'POST', body: {
          method: method.value, days, amountUsd: Number(usdInput.value) || 0,
          amountVes: Number(vesInput.value) || 0, reference: refInput.value.trim(), note: noteInput.value.trim(),
        }});
        toast('Pago registrado y días acreditados', 'ok');
        await loadAll();
        await openAccount(a.id, 'movimientos');
      } catch (err) {
        msg.textContent = err.message; msg.className = 'inline-msg error';
        submit.disabled = false; submit.textContent = 'Registrar pago y sumar días';
      }
    }});

    wrap.appendChild(h('div', { class: 'section-label', text: 'Registrar pago' }));
    wrap.appendChild(planGrid);
    wrap.appendChild(h('div', { class: 'form-grid two' },
      h('label', { class: 'field' }, 'Método', method),
      h('label', { class: 'field' }, 'Días', daysInput),
      h('label', { class: 'field' }, 'Monto USD', usdInput),
      h('label', { class: 'field' }, 'Monto Bs (opcional)', vesInput),
    ));
    wrap.appendChild(h('div', { class: 'form-grid two', style: { marginTop: '10px' } },
      h('label', { class: 'field' }, 'Referencia / tx hash', refInput),
      h('label', { class: 'field' }, 'Nota', noteInput),
    ));
    wrap.appendChild(msg);
    wrap.appendChild(h('div', { style: { height: '10px' } }));
    wrap.appendChild(submit);

    wrap.appendChild(h('div', { class: 'divider' }));
    wrap.appendChild(h('div', { class: 'section-label', text: 'Ajuste rápido de créditos' }));
    const quick = h('div', { class: 'quick-credits' });
    for (const [label, days, kind, note] of [
      ['Probar +1 día', 1, 'trial', 'Prueba manual'],
      ['Regalar +7 días', 7, 'gift', 'Cortesía'],
      ['Regalar +30 días', 30, 'gift', 'Cortesía mensual'],
      ['Ajustar -1 día', -1, 'adjustment', 'Ajuste manual'],
    ]) {
      quick.appendChild(h('button', { class: 'chip', type: 'button', text: label, onClick: async () => {
        try {
          await api(`/api/admin/accounts/${a.id}/credits`, { method: 'POST', body: { days, kind, note } });
          toast(`${label}: aplicado`, 'ok');
          await loadAll();
          await openAccount(a.id, 'pago');
        } catch (err) { toast(err.message, 'error'); }
      }}));
    }
    wrap.appendChild(quick);
    return wrap;
  }

  function renderProfilesTab(a, details) {
    const wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'section-label', text: 'Perfiles de la cuenta' }));
    const list = h('div', { class: 'profile-edit-list' });
    for (const p of details.profiles || []) {
      const nameInput = h('input', { class: 'input', value: p.username, 'aria-label': 'Nombre del perfil' });
      const ratingSelect = h('select', { class: 'select', 'aria-label': 'Clasificación' }, Object.entries(RATING_LABEL).map(([v, l]) => h('option', { value: v, text: l })));
      ratingSelect.value = p.maxRating || 'x';
      const pinInput = h('input', { class: 'input', type: 'password', inputmode: 'numeric', maxlength: '6', placeholder: p.hasPin ? 'PIN actual (dejar vacío)' : 'PIN opcional', 'aria-label': 'PIN del perfil' });
      const rowMsg = h('div', { class: 'inline-msg' });
      const saveBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Guardar', onClick: async () => {
        rowMsg.textContent = '';
        const name = nameInput.value.trim();
        if (!name) { rowMsg.textContent = 'El nombre no puede estar vacío.'; rowMsg.className = 'inline-msg error'; return; }
        saveBtn.disabled = true;
        try {
          const body = { name, maxRating: ratingSelect.value };
          if (pinInput.value.trim() !== '') body.pin = pinInput.value.trim();
          await api(`/api/admin/accounts/${a.id}/profiles/${encodeURIComponent(p.username)}`, { method: 'PUT', body });
          toast('Perfil actualizado', 'ok');
          await loadAll();
          const refreshed = await api(`/api/admin/accounts/${a.id}`);
          state.detail = refreshed;
          renderAccountModal();
        } catch (err) {
          rowMsg.textContent = err.message; rowMsg.className = 'inline-msg error';
          saveBtn.disabled = false;
        }
      }});
      const deleteBtn = h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Eliminar', onClick: async () => {
        if (!confirm(`¿Eliminar el perfil «${p.username}»?`)) return;
        deleteBtn.disabled = true;
        try {
          await api(`/api/admin/accounts/${a.id}/profiles/${encodeURIComponent(p.username)}`, { method: 'DELETE' });
          toast('Perfil eliminado', 'ok');
          await loadAll();
          const refreshed = await api(`/api/admin/accounts/${a.id}`);
          state.detail = refreshed;
          renderAccountModal();
        } catch (err) {
          rowMsg.textContent = err.message; rowMsg.className = 'inline-msg error';
          deleteBtn.disabled = false;
        }
      }});
      list.appendChild(h('div', { class: 'profile-edit-row' },
        h('div', { class: 'profile-edit-avatar', text: initials(p.username) }),
        h('div', { class: 'profile-edit-fields' },
          h('div', { class: 'form-grid two' },
            h('label', { class: 'field' }, 'Nombre', nameInput),
            h('label', { class: 'field' }, 'Clasificación', ratingSelect),
            h('label', { class: 'field' }, 'PIN', pinInput),
          ),
          h('div', { class: 'row', style: { marginTop: '8px' } }, saveBtn, deleteBtn),
          rowMsg,
        ),
      ));
    }
    if (!details.profiles || details.profiles.length === 0) list.appendChild(h('div', { class: 'empty', text: 'Sin perfiles' }));
    wrap.appendChild(list);

    wrap.appendChild(h('div', { class: 'divider' }));
    wrap.appendChild(h('div', { class: 'section-label', text: 'Agregar perfil' }));
    const name = h('input', { class: 'input', placeholder: 'Nombre del nuevo perfil (ej. Niños)' });
    const rating = h('select', { class: 'select' }, Object.entries(RATING_LABEL).map(([v, l]) => h('option', { value: v, text: l })));
    const msg = h('div', { class: 'inline-msg' });
    wrap.appendChild(h('div', { class: 'form-grid two' },
      h('label', { class: 'field' }, 'Nuevo perfil', name),
      h('label', { class: 'field' }, 'Clasificación', rating),
    ));
    wrap.appendChild(h('div', { style: { height: '10px' } }));
    wrap.appendChild(h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Agregar perfil', onClick: async () => {
      if (!name.value.trim()) { msg.textContent = 'Escribe un nombre.'; msg.className = 'inline-msg error'; return; }
      try {
        await api(`/api/admin/accounts/${a.id}/profiles`, { method: 'POST', body: { name: name.value.trim(), maxRating: rating.value } });
        toast('Perfil agregado', 'ok');
        await loadAll();
        const refreshed = await api(`/api/admin/accounts/${a.id}`);
        state.detail = refreshed;
        renderAccountModal();
      } catch (err) { msg.textContent = err.message; msg.className = 'inline-msg error'; }
    }}));
    wrap.appendChild(msg);
    return wrap;
  }

  function renderDevicesTab(a, details) {
    const wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'section-label', text: 'Dispositivos vinculados' }));
    const list = h('div', { class: 'timeline' });
    const devices = Array.isArray(details.devices) ? details.devices : [];
    for (const d of devices) {
      const revoked = !!d.revokedAt;
      const btn = h('button', {
        class: 'btn btn-danger btn-sm', type: 'button', text: revoked ? 'Revocado' : 'Revocar',
        disabled: revoked,
        onClick: async () => {
          if (!confirm(`¿Revocar el acceso de «${d.name || d.platform || 'dispositivo'}»?`)) return;
          try {
            await api(`/api/admin/accounts/${a.id}/devices/${d.id}`, { method: 'DELETE' });
            toast('Dispositivo revocado', 'ok');
            const refreshed = await api(`/api/admin/accounts/${a.id}`);
            state.detail = refreshed;
            renderAccountModal();
          } catch (err) { toast(err.message, 'error'); }
        },
      });
      list.appendChild(h('div', { class: 'timeline-item' },
        h('div', {},
          h('strong', { text: d.name || 'Dispositivo' }),
          h('div', { class: 'sub', text: `${d.platform || 'tv'} · vinculado ${formatDateTime(d.createdAt)}${revoked ? ' · revocado ' + formatDateTime(d.revokedAt) : ''}` }),
        ),
        btn,
      ));
    }
    if (devices.length === 0) list.appendChild(h('div', { class: 'empty', text: 'No hay dispositivos vinculados.' }));
    wrap.appendChild(list);
    return wrap;
  }

  function renderMovementsTab(details) {
    const wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'section-label', text: 'Historial de créditos' }));
    const ledger = h('div', { class: 'timeline' });
    for (const item of details.ledger || []) {
      ledger.appendChild(h('div', { class: 'timeline-item' },
        h('div', {},
          h('strong', { text: `${item.deltaDays > 0 ? '+' : ''}${item.deltaDays} días · ${item.kind}` }),
          h('div', { class: 'sub', text: `${item.note || item.reference || ''}` }),
        ),
        h('span', { class: 'muted', text: formatDate(item.createdAt) }),
      ));
    }
    if (!details.ledger || details.ledger.length === 0) ledger.appendChild(h('div', { class: 'empty', text: 'Sin movimientos de crédito.' }));
    wrap.appendChild(ledger);
    wrap.appendChild(h('div', { class: 'section-label', text: 'Pagos' }));
    const payments = h('div', { class: 'timeline' });
    for (const p of details.payments || []) {
      payments.appendChild(h('div', { class: 'timeline-item' },
        h('div', {},
          h('strong', { text: `${METHOD_LABEL[p.method] || p.method} · +${p.days} días · ${money(p.amountUsd)}` }),
          h('div', { class: 'sub', text: `${p.reference || ''}${p.note ? ' · ' + p.note : ''}` }),
        ),
        paymentBadge(p.status),
      ));
    }
    if (!details.payments || details.payments.length === 0) payments.appendChild(h('div', { class: 'empty', text: 'Sin pagos registrados.' }));
    wrap.appendChild(payments);
    return wrap;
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
