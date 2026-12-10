/* b3pyweb - web admin for b3py (talks only to api.php on this web server) */
'use strict';
(() => {
  const S = { session: null, server: null, meta: {}, timers: [], seq: 0 };
  const app = document.getElementById('app');

  // ================================================================ helpers
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const has = (p) => !!S.session?.user?.perms.includes(p);
  const $ = (sel, root = document) => root.querySelector(sel);

  /** Quake 3 color codes (^1 red ...) -> HTML */
  function qc(text) {
    const parts = String(text ?? '').split(/\^([0-9])/);
    let html = '', color = 7;
    for (let i = 0; i < parts.length; i++) {
      if (i % 2) { color = parts[i]; continue; }
      if (parts[i]) html += `<span class="q${color}">${esc(parts[i])}</span>`;
    }
    return html || '<span class="muted">–</span>';
  }
  const strip = (t) => String(t ?? '').replace(/\^[0-9]/g, '');

  function fmt(ts) {
    if (!ts || ts < 0) return '–';
    return new Date(ts * 1000).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }
  function clock(ts) {
    return new Date(ts * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function ago(ts) {
    if (!ts) return 'never';
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    if (s < 86400 * 60) return `${Math.floor(s / 86400)} days ago`;
    return fmt(ts);
  }
  function mins(m) {
    m = Number(m);
    if (m < 0) return 'permanent';
    if (m < 1) return `${Math.round(m * 60)}s`;
    if (m < 60) return `${+m.toFixed(1)}m`;
    if (m < 1440) return `${+(m / 60).toFixed(1)}h`;
    if (m < 10080) return `${+(m / 1440).toFixed(1)}d`;
    return `${+(m / 10080).toFixed(1)}w`;
  }
  function secs(s) {
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  }
  const teamDot = (t) => t ? `<span class="team ${esc(t)}" title="${esc(t)}"></span>` : '';
  const online = (c) => c.online ? `<span class="badge green">online${c.cid != null ? ' #' + esc(c.cid) : ''}</span>` : '';

  function toast(msg, err = false) {
    let box = $('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.append(box); }
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    box.append(t);
    setTimeout(() => t.remove(), err ? 6000 : 3500);
  }

  function every(ms, fn) {
    const id = setInterval(() => { if (!document.hidden) fn(); }, ms);
    S.timers.push(id);
  }
  function clearTimers() { S.timers.forEach(clearInterval); S.timers = []; }

  // ================================================================ API
  async function api(a, params = {}, body = null) {
    const q = new URLSearchParams({ a, ...params });
    const opt = { method: body ? 'POST' : 'GET', headers: {}, credentials: 'same-origin' };
    if (body) {
      opt.headers['Content-Type'] = 'application/json';
      opt.headers['X-CSRF-Token'] = S.session?.csrf || '';
      opt.body = JSON.stringify(body);
    }
    let r, j;
    try { r = await fetch('api.php?' + q, opt); } catch { throw new Error('Network error'); }
    try { j = await r.json(); } catch { throw new Error(`Invalid answer from the web server (${r.status})`); }
    if (r.status === 401 && !['login', 'session', 'setup'].includes(a)) { boot(); throw new Error('Please log in again'); }
    if (!j.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }
  const bot = (a, params = {}, body = null) => api(a, { server: S.server, ...params }, body);

  // ================================================================ modal
  function modal(title, bodyHtml, { ok = 'Save', okClass = 'primary', onOk, wide = false } = {}) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" style="${wide ? 'max-width:640px' : ''}">
      <div class="mh"><h2 class="grow">${title}</h2><button class="btn ghost sm" data-x>✕</button></div>
      <form class="mb">${bodyHtml}<div class="error"></div><button type="submit" hidden></button></form>
      <div class="mf"><button class="btn" data-x>Cancel</button><button class="btn ${okClass}" data-ok>${esc(ok)}</button></div></div>`;
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    const form = $('form', bg);
    const submit = async (e) => {
      e?.preventDefault();
      const btn = $('[data-ok]', bg);
      btn.disabled = true;
      $('.error', bg).textContent = '';
      try {
        if (await onOk(form) !== false) close();
      } catch (err) {
        $('.error', bg).textContent = err.message;
      } finally { btn.disabled = false; }
    };
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-x]')) close(); });
    $('[data-ok]', bg).addEventListener('click', submit);
    form.addEventListener('submit', submit);
    document.body.append(bg);
    const first = $('input:not([type=checkbox]),select,textarea', form);
    first?.focus();
    return { el: bg, form, close };
  }
  const val = (form, name) => form.elements[name]?.type === 'checkbox' ? form.elements[name].checked : (form.elements[name]?.value ?? '').trim();

  // ================================================================ player actions
  const ACTION_LABEL = { warn: 'Warn', kick: 'Kick', tempban: 'Temp ban', ban: 'Ban', unban: 'Unban', notice: 'Add notice', group: 'Change group' };

  async function getMeta() {
    if (!S.meta[S.server]) S.meta[S.server] = await bot('meta');
    return S.meta[S.server];
  }

  async function action(kind, target, done) {
    const meta = await getMeta().catch(() => ({ groups: [], warn_reasons: [] }));
    const name = esc(strip(target.name));
    const silent = `<div class="field"><label class="check"><input type="checkbox" name="silent"> silent (no message in the game)</label></div>`;
    const reason = (ph = 'reason (optional)') => `<div class="field"><label>Reason</label><input name="reason" maxlength="250" placeholder="${ph}"></div>`;
    let html = '';
    if (kind === 'warn') {
      html = `<div class="field"><label>Warn reason</label><select name="kw">
        ${meta.warn_reasons.map((r) => `<option value="${esc(r.keyword)}">${esc(r.keyword)} – ${esc(r.text)} (${mins(r.duration)})</option>`).join('')}
        <option value="">custom text …</option></select></div>
        <div class="field"><label>Custom text (if "custom" is selected)</label><input name="reason" maxlength="250"></div>
        <div class="field"><label>Duration (optional, overrides the reason: 30m, 2h, 1d)</label><input name="duration" maxlength="10"></div>`;
    } else if (kind === 'kick') {
      html = reason() + silent;
    } else if (kind === 'tempban') {
      const max = S.session.user.max_tempban;
      html = `<div class="field"><label>Duration${max ? ` (your limit: ${esc(max)})` : ''}</label><input name="duration" value="2h" maxlength="10">
        <div class="chips" style="margin-top:8px">${['30m', '1h', '2h', '1d', '3d', '1w', '2w'].map((d) => `<button type="button" class="btn" data-d="${d}">${d}</button>`).join('')}</div></div>`
        + reason() + silent;
    } else if (kind === 'ban') {
      html = `<p class="notice-box">Permanent ban for <b>${name}</b>.</p>` + reason() + silent;
    } else if (kind === 'unban') {
      html = `<p>Lift all active bans of <b>${name}</b>.</p>` + reason();
    } else if (kind === 'notice') {
      html = `<div class="field"><label>Notice (only visible to admins)</label><textarea name="text" maxlength="500"></textarea></div>`;
    } else if (kind === 'group') {
      html = `<div class="field"><label>B3 group</label><select name="level">
        ${meta.groups.map((g) => `<option value="${g.level}" ${g.level === target.level ? 'selected' : ''}>${esc(g.name)} (${g.level})</option>`).join('')}</select></div>`;
    }
    const danger = ['ban', 'tempban', 'kick'].includes(kind);
    const m = modal(`${ACTION_LABEL[kind]}: ${qc(target.name_raw || target.name)}`, html, {
      ok: ACTION_LABEL[kind], okClass: danger ? 'danger' : 'primary',
      onOk: async (f) => {
        const body = { id: target.id, target_name: strip(target.name) };
        if (kind === 'warn') {
          body.reason = val(f, 'kw') || val(f, 'reason');
          if (!body.reason) throw new Error('Enter a reason');
          body.duration = val(f, 'duration');
        } else if (kind === 'notice') {
          body.text = val(f, 'text');
          if (!body.text) throw new Error('Enter a text');
        } else if (kind === 'group') {
          body.level = Number(val(f, 'level'));
        } else {
          body.reason = val(f, 'reason');
          if (f.elements.silent) body.silent = val(f, 'silent');
          if (kind === 'tempban') body.duration = val(f, 'duration');
        }
        const r = await bot(kind, {}, body);
        toast(kind === 'unban' ? `${r.count} ban(s) lifted` : `${ACTION_LABEL[kind]}: ${strip(target.name)} – done`);
        done?.();
      },
    });
    m.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-d]');
      if (b) m.form.elements.duration.value = b.dataset.d;
    });
  }

  function actionButtons(target, kinds) {
    return kinds.filter(has).map((k) => {
      const cls = ['ban', 'tempban'].includes(k) ? 'danger' : k === 'kick' || k === 'warn' ? 'warn' : '';
      return `<button class="btn sm ${cls}" data-act="${k}" data-id="${target.id}">${ACTION_LABEL[k]}</button>`;
    }).join(' ');
  }

  // ================================================================ boot / login
  async function boot() {
    clearTimers();
    try {
      S.session = await api('session');
    } catch (e) {
      app.innerHTML = `<div class="login-wrap"><div class="err-box">${esc(e.message)}</div></div>`;
      return;
    }
    document.title = S.session.title;
    if (!S.session.user) return S.session.setup ? viewSetup() : viewLogin();
    const ids = S.session.servers.map((s) => s.id);
    const saved = localStorage.getItem('b3pyweb.server');
    S.server = ids.includes(saved) ? saved : ids[0] || null;
    layout();
    route();
  }

  function loginShell(inner) {
    app.innerHTML = `<div class="login-wrap"><div class="login">
      <div class="brand"><img src="assets/favicon.svg" alt="">${esc(S.session.title)}</div>
      <div class="panel"><div class="pb">${inner}</div></div>
      <p class="muted small" style="text-align:center;margin-top:14px">b3pyweb ${esc(S.session.version)} · for b3py</p></div></div>`;
  }

  function viewLogin() {
    loginShell(`<form id="lf">
      <div class="field"><label>Username</label><input name="username" autocomplete="username" required></div>
      <div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div>
      <div class="error"></div><button class="btn primary" style="width:100%">Log in</button></form>`);
    const f = $('#lf');
    f.elements.username.focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('login', {}, { username: val(f, 'username'), password: f.elements.password.value });
        boot();
      } catch (err) { $('.error', f).textContent = err.message; f.elements.password.value = ''; }
    });
  }

  function viewSetup() {
    if (!S.session.setup_enabled) {
      loginShell(`<h2 style="margin-bottom:10px">First start</h2><p class="muted">There is no web user yet.
        Set <code>setup_key</code> in <code>config.php</code> to a long random value and reload this page.</p>`);
      return;
    }
    loginShell(`<h2 style="margin-bottom:6px">Create the first user</h2>
      <p class="muted small" style="margin-top:0">This user becomes super admin. Empty <code>setup_key</code> in config.php afterwards.</p>
      <form id="sf">
      <div class="field"><label>Setup key (from config.php)</label><input name="setup_key" type="password" required></div>
      <div class="field"><label>Username</label><input name="username" autocomplete="username" required></div>
      <div class="field"><label>Password (at least 10 characters)</label><input name="password" type="password" autocomplete="new-password" required></div>
      <div class="error"></div><button class="btn primary" style="width:100%">Create and log in</button></form>`);
    const f = $('#sf');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('setup', {}, { setup_key: f.elements.setup_key.value, username: val(f, 'username'), password: f.elements.password.value });
        boot();
      } catch (err) { $('.error', f).textContent = err.message; }
    });
  }

  // ================================================================ layout and routing
  const NAV = [
    ['', 'Dashboard', 'view'], ['clients', 'Players', 'view'], ['penalties', 'Penalties', 'view'],
    ['admins', 'Admins', 'view'], ['chat', 'Chat log', 'view'], ['top', 'Top stats', 'view'],
    ['audit', 'Audit log', 'audit'], ['users', 'Web users', 'users'],
  ];

  function layout() {
    const u = S.session.user;
    const servers = S.session.servers;
    app.innerHTML = `<header class="top">
      <a class="brand" href="#/"><img src="assets/favicon.svg" alt="">${esc(S.session.title)}</a>
      ${servers.length > 1 ? `<select id="srv" title="Server">${servers.map((s) => `<option value="${esc(s.id)}" ${s.id === S.server ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`
        : servers.length ? `<span class="muted">${esc(servers[0].name)}</span>` : ''}
      <nav class="nav grow">${NAV.filter((n) => has(n[2])).map((n) => `<a href="#/${n[0]}" data-nav="${n[0]}">${n[1]}</a>`).join('')}</nav>
      <div class="userbox"><a href="#/account" class="muted" title="Account">${esc(u.username)} · ${esc(u.role_label)}</a>
      <button class="btn sm" id="logout">Log out</button></div></header><main id="main"></main>`;
    $('#srv')?.addEventListener('change', (e) => {
      S.server = e.target.value;
      localStorage.setItem('b3pyweb.server', S.server);
      route();
    });
    $('#logout').addEventListener('click', async () => { await api('logout', {}, {}).catch(() => {}); boot(); });
  }

  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, qs] = h.split('?');
    return { parts: path.split('/').filter(Boolean), q: Object.fromEntries(new URLSearchParams(qs || '')) };
  }
  function go(path, q = {}) {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null)).toString();
    location.hash = `#/${path}${qs ? '?' + qs : ''}`;
  }

  async function route() {
    if (!S.session?.user) return;
    clearTimers();
    const { parts, q } = parseHash();
    const main = $('#main');
    if (!main) return;
    const seq = ++S.seq;
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === (parts[0] || '')));
    if (!S.server && !['account', 'users', 'audit'].includes(parts[0])) {
      main.innerHTML = `<div class="notice-box">No server available for your account. Ask a super admin, or add one to <code>config.php</code>.</div>`;
      return;
    }
    const views = { '': viewDashboard, clients: viewClients, client: viewClient, penalties: viewPenalties, admins: viewAdmins,
      chat: viewChat, top: viewTop, audit: viewAudit, users: viewUsers, account: viewAccount };
    const fn = views[parts[0] || ''] || viewDashboard;
    main.innerHTML = '<div class="muted">Loading …</div>';
    try {
      await fn(main, parts, q, () => seq === S.seq);
    } catch (e) {
      if (seq === S.seq) main.innerHTML = `<div class="err-box">${esc(e.message)}</div>`;
    }
  }
  window.addEventListener('hashchange', route);

  // global click handler for action buttons and links inside tables
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !S.cache) return;
    const t = S.cache[b.dataset.id];
    if (t) action(b.dataset.act, t, S.reload);
  });

  function pager(total, offset, limit, onPage) {
    if (total <= limit) return '';
    const page = Math.floor(offset / limit) + 1, pages = Math.ceil(total / limit);
    setTimeout(() => {
      document.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => onPage(Number(b.dataset.page))));
    });
    return `<div class="pager"><span class="muted small">${total} entries · page ${page} / ${pages}</span>
      <button class="btn sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Prev</button>
      <button class="btn sm" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button></div>`;
  }

  // ================================================================ dashboard
  async function viewDashboard(main, parts, q, alive) {
    main.innerHTML = `<div class="grid g-dash">
      <div class="stack">
        <div class="panel"><div class="ph"><h2 class="grow" id="hn">Server</h2><span id="mapbtn"></span></div><div class="stats" id="st"></div></div>
        <div class="panel"><div class="ph"><h2 class="grow">Players online</h2><span class="muted small" id="pc"></span></div><div class="pb flush scroll" id="pl"></div></div>
      </div>
      <div class="panel"><div class="ph"><h2 class="grow">Live chat</h2><span class="dot on" title="live"></span></div>
        <div class="chat" id="chat"></div>
        ${has('say') ? `<form class="chatform" id="cf"><input name="text" maxlength="300" placeholder="Say something on the server …" autocomplete="off"><button class="btn primary">Send</button></form>` : ''}
      </div></div>`;

    const loadStatus = async () => {
      const s = await bot('status');
      if (!alive()) return;
      $('#hn').innerHTML = qc(s.hostname_raw || s.hostname);
      $('#st').innerHTML = [
        ['Map', esc(s.map || '–')], ['Game type', esc(s.gametype || '–')], ['Players', `${s.players}${s.bots ? ` <span class="muted small">+${s.bots} bots</span>` : ''}`],
        ['Next map', esc(s.nextmap || '–')], ['Map time', secs(s.time - s.map_start)], ['Bot uptime', secs(s.uptime)],
        ['Address', `<span class="mono">${esc(s.address)}</span>`], ['b3py', esc(s.version)],
      ].map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    };
    const meta = await getMeta().catch(() => ({ protect_level: 100 }));
    const loadPlayers = async () => {
      const r = await bot('players');
      if (!alive()) return;
      S.cache = {};
      r.players.forEach((p) => { S.cache[p.id] = p; });
      S.reload = loadPlayers;
      $('#pc').textContent = `${r.players.length} connected`;
      $('#pl').innerHTML = r.players.length ? `<table class="tbl"><thead><tr><th>#</th><th>Name</th><th>Group</th><th class="right">K / D</th><th class="right">Ping</th>
        ${has('view_ip') ? '<th>IP</th>' : ''}<th></th></tr></thead><tbody>${r.players.map((p) => `<tr>
        <td class="muted">${esc(p.cid)}</td>
        <td>${teamDot(p.team)}<a href="#/client/${p.id}">${qc(p.name_raw)}</a> <span class="muted small">@${p.id}</span>${p.is_bot ? ' <span class="badge">bot</span>' : ''}</td>
        <td>${p.level >= 20 ? `<span class="badge blue">${esc(p.group)}</span>` : `<span class="muted">${esc(p.group)}</span>`}</td>
        <td class="right">${p.kills} / ${p.deaths}</td>
        <td class="right ${p.ping > 250 ? 'q1' : ''}">${p.ping >= 0 ? p.ping : '–'}</td>
        ${has('view_ip') ? `<td class="mono muted">${esc(p.ip)}</td>` : ''}
        <td class="actions">${p.is_bot || p.level >= meta.protect_level ? '' : actionButtons(p, ['warn', 'kick', 'tempban', 'ban'])}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">Nobody online</div>';
    };

    let since = 0;
    const box = $('#chat');
    const loadChat = async () => {
      const r = await bot('chat', { since });
      if (!alive()) return;
      if (r.last_id < since) { since = 0; box.innerHTML = ''; return; }   // bot restarted
      if (!r.chat.length) {
        if (!box.children.length) box.innerHTML = '<div class="empty">No chat yet</div>';
        return;
      }
      if (!since) box.innerHTML = '';
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      box.insertAdjacentHTML('beforeend', r.chat.map(chatLine).join(''));
      while (box.children.length > 300) box.firstElementChild.remove();
      since = r.last_id;
      if (atBottom || box.dataset.init !== '1') box.scrollTop = box.scrollHeight;
      box.dataset.init = '1';
    };

    if (has('map')) {
      $('#mapbtn').innerHTML = '<button class="btn sm">Change map</button>';
      $('#mapbtn button').addEventListener('click', mapDialog);
    }
    $('#cf')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = e.target.elements.text;
      if (!inp.value.trim()) return;
      try { await bot('say', {}, { text: inp.value }); inp.value = ''; loadChat(); } catch (err) { toast(err.message, true); }
    });

    await Promise.all([loadStatus(), loadPlayers(), loadChat()]);
    every(10000, () => { loadStatus().catch(() => {}); loadPlayers().catch(() => {}); });
    every(3000, () => loadChat().catch(() => {}));
  }

  function chatLine(c) {
    const cmd = /^[!@&]/.test(c.msg);
    const tag = c.type === 'team' ? '<span class="team-tag">(team)</span>' : c.type === 'tell' ? `<span class="team-tag">→ ${esc(c.target_name)}</span>` : '';
    const name = c.type === 'web' ? `${esc(c.name)} <span class="team-tag">(web)</span>`
      : `${teamDot(c.team)}<a href="#/client/${c.client_id}">${esc(c.name)}</a>`;
    return `<div class="line ${c.type === 'web' ? 'web' : ''} ${cmd ? 'cmd' : ''}"><span class="t">${clock(c.time)}</span><span class="n">${name}${tag}</span><span class="msg">${qc(c.msg)}</span></div>`;
  }

  async function mapDialog() {
    const r = await bot('maps').catch((e) => { toast(e.message, true); return null; });
    if (!r) return;
    modal('Change map', `<div class="field"><label>Map</label><input name="map" list="maplist" placeholder="${esc(r.current)}" autocomplete="off">
      <datalist id="maplist">${r.maps.map((m) => `<option value="${esc(m)}">`).join('')}</datalist></div>
      <div class="field"><label class="check"><input type="checkbox" name="cycle"> go to the next map in the rotation instead</label></div>`, {
      ok: 'Change map', okClass: 'warn',
      onOk: async (f) => {
        const body = val(f, 'cycle') ? { cycle: true } : { map: val(f, 'map') };
        if (!body.cycle && !body.map) throw new Error('Choose a map');
        const res = await bot('map', {}, body);
        toast(res.map ? `Map changed to ${res.map}` : 'Next map started');
      },
    });
  }

  // ================================================================ players (search)
  async function viewClients(main, parts, q, alive) {
    const limit = 25, offset = Math.max(0, (Number(q.page || 1) - 1) * limit);
    const bys = [['auto', 'Auto'], ['name', 'Name'], ...(has('view_ip') ? [['ip', 'IP']] : []), ['guid', 'GUID'], ['id', '@ID']];
    main.innerHTML = `<div class="pagehead"><h1>Players</h1></div>
      <form class="row" id="sf" style="margin-bottom:16px"><div class="grow"><input name="q" value="${esc(q.q || '')}" placeholder="Name, alias, ${has('view_ip') ? 'IP, ' : ''}GUID or @id …" autocomplete="off"></div>
      <select name="by" style="width:auto">${bys.map(([k, l]) => `<option value="${k}" ${q.by === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn primary">Search</button></form><div class="panel" id="res"><div class="empty">Loading …</div></div>`;
    $('#sf').addEventListener('submit', (e) => { e.preventDefault(); go('clients', { q: val(e.target, 'q'), by: val(e.target, 'by') }); });
    $('#sf').elements.q.focus();
    const r = await bot('clients', { q: q.q || '', by: q.by || 'auto', limit, offset });
    if (!alive()) return;
    $('#res').innerHTML = `<div class="ph"><h2 class="grow">${q.q ? `Results for “${esc(q.q)}”` : 'Recently seen'}</h2><span class="muted small">${r.total} found</span></div>`
      + (r.clients.length ? `<div class="scroll">${clientTable(r.clients)}</div>` : '<div class="empty">No player found</div>')
      + pager(r.total, offset, limit, (p) => go('clients', { ...q, page: p }));
  }

  function clientTable(list) {
    return `<table class="tbl"><thead><tr><th>@ID</th><th>Name</th><th>Group</th><th class="right">Connections</th><th>Last seen</th>${has('view_ip') ? '<th>IP</th>' : ''}<th></th></tr></thead>
      <tbody>${list.map((c) => `<tr><td class="muted">@${c.id}</td><td>${teamDot(c.team)}<a href="#/client/${c.id}">${esc(c.name)}</a></td>
      <td>${c.level >= 20 ? `<span class="badge blue">${esc(c.group)}</span>` : `<span class="muted">${esc(c.group)}</span>`}</td>
      <td class="right">${c.connections}</td><td title="${fmt(c.last_seen)}">${ago(c.last_seen)}</td>
      ${has('view_ip') ? `<td class="mono muted">${esc(c.ip)}</td>` : ''}<td class="right">${online(c)}</td></tr>`).join('')}</tbody></table>`;
  }

  // ================================================================ player profile
  async function viewClient(main, parts, q, alive) {
    const id = parts[1];
    const r = await bot('client', { id });
    if (!alive()) return;
    const c = r.client;
    S.cache = { [c.id]: { ...c, name_raw: c.name } };
    S.reload = route;
    const pen = r.penalties;
    const activeBans = pen.filter((p) => p.active && (p.type === 'Ban' || p.type === 'TempBan'));
    const meta = await getMeta().catch(() => ({ protect_level: 100 }));
    const prot = c.level >= meta.protect_level;
    const acts = ['notice', ...(prot ? [] : ['warn', ...(c.online ? ['kick'] : []), 'tempban', 'ban']), ...(activeBans.length ? ['unban'] : []), 'group'];
    main.innerHTML = `<div class="pagehead"><h1>${esc(c.name)}</h1><span class="muted">@${c.id}</span>
      <span class="badge ${c.level >= 20 ? 'blue' : ''}">${esc(c.group)} (${c.level})</span>${online(c)}
      ${activeBans.length ? `<span class="badge red">banned${activeBans[0].time_expire > 0 ? ' until ' + fmt(activeBans[0].time_expire) : ''}</span>` : ''}
      <span class="grow"></span><div class="row">${actionButtons(c, acts)}</div></div>
      <div class="grid g-2" style="margin-bottom:16px">
        <div class="panel"><div class="ph"><h2>Details</h2></div><div class="pb"><div class="kv">
          <div>GUID</div><div class="mono">${esc(c.guid)}</div>
          <div>Auth (FS login)</div><div>${esc(c.auth || '–')}</div>
          ${has('view_ip') ? `<div>Last IP</div><div class="mono"><a href="#/clients?q=${encodeURIComponent(c.ip)}&by=ip">${esc(c.ip || '–')}</a></div>` : ''}
          <div>First seen</div><div>${fmt(c.first_seen)}</div>
          <div>Last seen</div><div>${fmt(c.last_seen)} <span class="muted">(${ago(c.last_seen)})</span></div>
          <div>Connections</div><div>${c.connections}</div>
          ${c.mask_level ? `<div>Masked as</div><div>level ${c.mask_level}</div>` : ''}
          ${c.greeting ? `<div>Greeting</div><div>${qc(c.greeting)}</div>` : ''}
          <div>Penalties given</div><div>${r.penalties_given ? `<a href="#/penalties?admin_id=${c.id}">${r.penalties_given}</a>` : '0'}</div>
        </div></div></div>
        <div class="panel"><div class="ph"><h2>Summary</h2></div><div class="stats">
          ${[['Warnings', pen.filter((p) => p.type === 'Warning').length], ['Kicks', pen.filter((p) => p.type === 'Kick').length],
            ['Bans', pen.filter((p) => p.type === 'Ban' || p.type === 'TempBan').length], ['Notices', pen.filter((p) => p.type === 'Notice').length],
            ['Aliases', r.aliases.length], ...(r.xlrstats ? [['Skill', Math.round(r.xlrstats.skill)], ['Kills', r.xlrstats.kills], ['Ratio', (+r.xlrstats.ratio).toFixed(2)]] : [])]
            .map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}
        </div></div></div>
      <div class="panel"><div class="tabs" id="tabs"></div><div id="tab"></div></div>`;

    const tabs = [
      ['pen', 'Penalties', pen.length, () => penaltyTable(pen, false)],
      ['ali', 'Aliases', r.aliases.length, () => r.aliases.length ? `<table class="tbl"><thead><tr><th>Name</th><th class="right">Used</th><th>First</th><th>Last</th></tr></thead><tbody>
        ${r.aliases.map((a) => `<tr><td>${esc(a.alias)}</td><td class="right">${a.num_used}</td><td>${fmt(a.time_add)}</td><td>${fmt(a.time_edit)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No aliases</div>'],
      ...(has('view_ip') ? [['ips', 'IP addresses', r.ip_aliases.length, () => r.ip_aliases.length ? `<table class="tbl"><thead><tr><th>IP</th><th class="right">Used</th><th>Other players with this IP</th><th>Last</th></tr></thead><tbody>
        ${r.ip_aliases.map((a) => `<tr><td class="mono">${esc(a.ip)}</td><td class="right">${a.num_used}</td>
        <td>${a.others ? `<a href="#/clients?q=${encodeURIComponent(a.ip)}&by=ip">${a.others} other(s)</a>` : '<span class="muted">none</span>'}</td><td>${fmt(a.time_edit)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No IPs</div>']] : []),
      ['chat', 'Chat', '', null],
      ...(r.xlrstats ? [['xlr', 'Stats', '', () => `<div class="pb"><div class="kv">${Object.entries(r.xlrstats).filter(([k]) => !['id', 'client_id', 'hide', 'fixed_name', 'time_edit'].includes(k))
        .map(([k, v]) => `<div>${esc(k)}</div><div>${typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2) : esc(v)}</div>`).join('')}</div></div>`]] : []),
    ];
    const show = async (key) => {
      document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === key));
      const t = tabs.find((x) => x[0] === key);
      if (key === 'chat') {
        $('#tab').innerHTML = '<div class="empty">Loading …</div>';
        const cr = await bot('client_chat', { id, limit: 100 }).catch((e) => ({ chat: [], error: e.message }));
        $('#tab').innerHTML = cr.chat.length ? `<div class="chat" style="height:auto;max-height:520px">${cr.chat.slice().reverse().map((x) => chatLine({ ...x, time: x.time })).join('')}</div>`
          : `<div class="empty">${esc(cr.error || 'No chat lines stored')}</div>`;
        return;
      }
      $('#tab').innerHTML = t[3]();
    };
    $('#tabs').innerHTML = tabs.map(([k, l, n]) => `<button data-tab="${k}">${l}${n !== '' ? `<span class="count">${n}</span>` : ''}</button>`).join('');
    $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
    $('#tab').addEventListener('click', disableHandler);
    show('pen');
  }

  const PTYPE = { Ban: 'red', TempBan: 'red', Kick: 'yellow', Warning: 'yellow', Notice: 'blue' };
  function penaltyTable(list, withClient) {
    if (!list.length) return '<div class="empty">No penalties</div>';
    return `<div class="scroll"><table class="tbl"><thead><tr><th>Type</th>${withClient ? '<th>Player</th>' : ''}<th>Reason</th><th>Duration</th><th>Admin</th><th>Added</th><th>Expires</th><th></th></tr></thead><tbody>
      ${list.map((p) => {
        const web = (p.data || '').startsWith('web:') ? `<span class="muted small"> via web (${esc(p.data.slice(4))})</span>` : '';
        const exp = p.type === 'Kick' || p.type === 'Notice' ? '' : p.time_expire < 0 ? 'never' : fmt(p.time_expire);
        const state = p.type === 'Kick' || p.type === 'Notice' ? '' : p.active ? '<span class="badge green">active</span>' : `<span class="badge">${p.inactive ? 'disabled' : 'expired'}</span>`;
        return `<tr class="${p.active || p.type === 'Kick' || p.type === 'Notice' ? '' : 'inactive'}">
          <td><span class="badge ${PTYPE[p.type] || ''}">${esc(p.type)}</span></td>
          ${withClient ? `<td><a href="#/client/${p.client_id}">${esc(p.client_name || '@' + p.client_id)}</a></td>` : ''}
          <td>${qc(p.reason) }${p.keyword ? ` <span class="muted small">[${esc(p.keyword)}]</span>` : ''}</td>
          <td class="nowrap">${p.type === 'Kick' || p.type === 'Notice' ? '' : mins(p.duration)}</td>
          <td class="nowrap">${p.admin_id ? `<a href="#/client/${p.admin_id}">${esc(p.admin_name || '@' + p.admin_id)}</a>${web}`
            : web ? `${esc(p.data.slice(4))} <span class="muted small">(web)</span>` : '<span class="muted">B3</span>'}</td>
          <td class="nowrap" title="${fmt(p.time_add)}">${ago(p.time_add)}</td><td class="nowrap">${exp}</td>
          <td class="actions">${state} ${p.active && has('disable') ? `<button class="btn sm ghost" data-disable="${p.id}" title="disable this penalty">disable</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function disableHandler(e) {
    const b = e.target.closest('[data-disable]');
    if (!b) return;
    modal('Disable penalty', `<p>Disable penalty #${esc(b.dataset.disable)}? It stays in the history but no longer counts.</p>`, {
      ok: 'Disable', okClass: 'danger',
      onOk: async () => { await bot('disable', {}, { id: Number(b.dataset.disable) }); toast('Penalty disabled'); route(); },
    });
  }

  // ================================================================ penalties
  async function viewPenalties(main, parts, q, alive) {
    const limit = 30, page = Number(q.page || 1), offset = (page - 1) * limit;
    const type = q.type || 'all';
    const types = [['all', 'All'], ['bans', 'Bans'], ['warning', 'Warnings'], ['kick', 'Kicks'], ['notice', 'Notices']];
    main.innerHTML = `<div class="pagehead"><h1>Penalties</h1><span class="grow"></span>
      <div class="seg" id="ty">${types.map(([k, l]) => `<button data-t="${k}" class="${k === type ? 'on' : ''}">${l}</button>`).join('')}</div>
      <label class="check"><input type="checkbox" id="act" ${q.active === '1' ? 'checked' : ''}> active only</label>
      <label class="check"><input type="checkbox" id="web" ${q.web === '1' ? 'checked' : ''}> from the web only</label></div>
      ${q.admin_id ? `<p class="muted">Given by admin @${esc(q.admin_id)} · <a href="#/penalties">show all</a></p>` : ''}
      <div class="panel" id="res"><div class="empty">Loading …</div></div>`;
    const upd = (ch) => go('penalties', { type, active: $('#act').checked ? 1 : '', web: $('#web').checked ? 1 : '', admin_id: q.admin_id, ...ch });
    $('#ty').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) upd({ type: b.dataset.t }); });
    $('#act').addEventListener('change', () => upd({}));
    $('#web').addEventListener('change', () => upd({}));
    const r = await bot('penalties', { type, active: q.active, web: q.web, admin_id: q.admin_id, limit, offset });
    if (!alive()) return;
    $('#res').innerHTML = penaltyTable(r.penalties, true) + pager(r.total, offset, limit, (p) => go('penalties', { ...q, page: p }));
    $('#res').addEventListener('click', disableHandler);
  }

  // ================================================================ admins
  async function viewAdmins(main, parts, q, alive) {
    const r = await bot('admins');
    if (!alive()) return;
    main.innerHTML = `<div class="pagehead"><h1>Admins</h1><span class="muted">${r.admins.length} players with admin rights</span></div>
      <div class="panel">${r.admins.length ? `<div class="scroll">${clientTable(r.admins)}</div>` : '<div class="empty">No admins</div>'}</div>`;
  }

  // ================================================================ chat log
  async function viewChat(main, parts, q, alive) {
    const limit = 50, page = Number(q.page || 1), offset = (page - 1) * limit;
    main.innerHTML = `<div class="pagehead"><h1>Chat log</h1></div>
      <form class="row" id="cf" style="margin-bottom:16px"><div class="grow"><input name="q" value="${esc(q.q || '')}" placeholder="Search text or name …"></div><button class="btn primary">Search</button></form>
      <div class="panel" id="res"><div class="empty">Loading …</div></div>`;
    $('#cf').addEventListener('submit', (e) => { e.preventDefault(); go('chat', { q: val(e.target, 'q') }); });
    const r = await bot('chat_search', { q: q.q || '', limit, offset });
    if (!alive()) return;
    $('#res').innerHTML = (r.chat.length ? `<table class="tbl"><thead><tr><th>Time</th><th>Player</th><th>Type</th><th>Message</th></tr></thead><tbody>
      ${r.chat.map((c) => `<tr><td class="nowrap muted">${fmt(c.time)}</td>
        <td class="nowrap">${c.type === 'web' ? `${esc(c.name)} <span class="muted small">(web)</span>` : `${teamDot(c.team)}<a href="#/client/${c.client_id}">${esc(c.name)}</a>`}</td>
        <td class="muted small">${esc(c.type)}${c.type === 'tell' ? ' → ' + esc(c.target_name) : ''}</td><td>${qc(c.msg)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Nothing found</div>') + pager(r.total, offset, limit, (p) => go('chat', { ...q, page: p }));
  }

  // ================================================================ top stats
  async function viewTop(main, parts, q, alive) {
    const limit = 50, page = Number(q.page || 1), offset = (page - 1) * limit;
    const r = await bot('top', { limit, offset });
    if (!alive()) return;
    main.innerHTML = `<div class="pagehead"><h1>Top stats</h1><span class="muted">XLRstats</span></div>
      <div class="panel">${r.top.length ? `<div class="scroll"><table class="tbl"><thead><tr><th class="right">#</th><th>Name</th><th class="right">Skill</th><th class="right">Kills</th>
      <th class="right">Deaths</th><th class="right">Ratio</th><th class="right">Assists</th><th class="right">Best streak</th><th class="right">Rounds</th></tr></thead><tbody>
      ${r.top.map((s, i) => `<tr><td class="right muted">${offset + i + 1}</td><td><a href="#/client/${s.client_id}">${esc(s.fixed_name || s.name)}</a></td>
      <td class="right"><b>${Math.round(s.skill)}</b></td><td class="right">${s.kills}</td><td class="right">${s.deaths}</td><td class="right">${(+s.ratio).toFixed(2)}</td>
      <td class="right">${s.assists}</td><td class="right">${s.winstreak}</td><td class="right">${s.rounds}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No stats yet</div>'}
      ${r.top.length === limit || page > 1 ? `<div class="pager"><button class="btn sm" ${page <= 1 ? 'disabled' : ''} id="pp">‹ Prev</button><button class="btn sm" ${r.top.length < limit ? 'disabled' : ''} id="np">Next ›</button></div>` : ''}</div>`;
    $('#pp')?.addEventListener('click', () => go('top', { page: page - 1 }));
    $('#np')?.addEventListener('click', () => go('top', { page: page + 1 }));
  }

  // ================================================================ audit log
  async function viewAudit(main, parts, q, alive) {
    const limit = 50, page = Number(q.page || 1), offset = (page - 1) * limit;
    main.innerHTML = `<div class="pagehead"><h1>Audit log</h1><span class="muted">everything done in this web admin</span></div>
      <form class="row" id="af" style="margin-bottom:16px"><div class="grow"><input name="q" value="${esc(q.q || '')}" placeholder="Search user, action, target …"></div><button class="btn primary">Search</button></form>
      <div class="panel" id="res"><div class="empty">Loading …</div></div>`;
    $('#af').addEventListener('submit', (e) => { e.preventDefault(); go('audit', { q: val(e.target, 'q') }); });
    const r = await api('audit', { q: q.q || '', limit, offset });
    if (!alive()) return;
    const sname = Object.fromEntries((S.session.servers || []).map((s) => [s.id, s.name]));
    $('#res').innerHTML = (r.audit.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>Time</th><th>User</th><th>Server</th><th>Action</th><th>Target</th><th>Details</th>${has('view_ip') ? '<th>IP</th>' : ''}</tr></thead><tbody>
      ${r.audit.map((a) => `<tr class="${a.ok ? '' : 'inactive'}"><td class="nowrap muted">${fmt(a.time_add)}</td><td>${esc(a.username)}</td><td class="muted">${esc(sname[a.server] || a.server)}</td>
      <td><span class="badge ${a.ok ? '' : 'red'}">${esc(a.action)}</span></td><td>${esc(a.target)}</td><td class="small">${esc(a.detail)}</td>${has('view_ip') ? `<td class="mono muted">${esc(a.ip)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Empty</div>') + pager(r.total, offset, limit, (p) => go('audit', { ...q, page: p }));
  }

  // ================================================================ web users
  async function viewUsers(main, parts, q, alive) {
    const r = await api('users');
    if (!alive()) return;
    const roles = Object.fromEntries(S.session.roles.map((x) => [x.id, x.label]));
    const sname = Object.fromEntries(S.session.all_servers.map((s) => [s.id, s.name]));
    main.innerHTML = `<div class="pagehead"><h1>Web users</h1><span class="grow"></span><button class="btn primary" id="new">New user</button></div>
      <div class="panel"><div class="scroll"><table class="tbl"><thead><tr><th>User</th><th>Role</th><th>Servers</th><th>Linked B3 player</th><th>Last login</th><th></th></tr></thead><tbody>
      ${r.users.map((u) => `<tr class="${u.disabled ? 'inactive' : ''}"><td><b>${esc(u.username)}</b>${u.disabled ? ' <span class="badge red">disabled</span>' : ''}</td>
        <td>${esc(roles[u.role] || u.role)}</td><td>${u.servers === '*' ? '<span class="muted">all</span>' : u.servers.map((s) => esc(sname[s] || s)).join(', ') || '<span class="muted">none</span>'}</td>
        <td class="small">${Object.entries(u.b3_ids).map(([s, id]) => `${esc(sname[s] || s)}: @${esc(id)}`).join('<br>') || '<span class="muted">–</span>'}</td>
        <td class="small">${u.last_login ? `${fmt(u.last_login)}${has('view_ip') ? `<br><span class="muted mono">${esc(u.last_ip)}</span>` : ''}` : '<span class="muted">never</span>'}</td>
        <td class="actions"><button class="btn sm" data-edit="${u.id}">Edit</button> <button class="btn sm danger" data-del="${u.id}">Delete</button></td></tr>`).join('')}
      </tbody></table></div></div>
      <p class="muted small">Roles and their permissions are defined in <code>config.php</code>. Link a web user to his B3 player id (@id, see the player profile)
      per server so penalties are stored with his name and the bot checks his level.</p>`;
    $('#new').addEventListener('click', () => userDialog(null));
    main.querySelector('tbody').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
      if (ed) userDialog(r.users.find((u) => String(u.id) === ed.dataset.edit));
      if (del) {
        const u = r.users.find((x) => String(x.id) === del.dataset.del);
        modal('Delete user', `<p>Delete the web user <b>${esc(u.username)}</b>?</p>`, {
          ok: 'Delete', okClass: 'danger', onOk: async () => { await api('user_delete', {}, { id: u.id }); toast('User deleted'); route(); },
        });
      }
    });
  }

  function userDialog(u) {
    const all = !u || u.servers === '*';
    const html = `<div class="grid g-2" style="gap:0 14px">
      <div class="field"><label>Username</label><input name="username" value="${esc(u?.username || '')}" maxlength="32" autocomplete="off"></div>
      <div class="field"><label>${u ? 'New password (empty = keep)' : 'Password (min. 10 characters)'}</label><input name="password" type="password" autocomplete="new-password"></div></div>
      <div class="field"><label>Role</label><select name="role">${S.session.roles.map((r) => `<option value="${esc(r.id)}" ${u?.role === r.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>
      <div class="field"><label>Servers</label><label class="check"><input type="checkbox" name="all" ${all ? 'checked' : ''}> all servers (also future ones)</label>
      <div id="srvs" style="margin-top:8px">${S.session.all_servers.map((s) => `<div class="row" style="margin-bottom:6px">
        <label class="check grow"><input type="checkbox" name="srv_${esc(s.id)}" ${all || u.servers.includes(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>
        <input name="b3_${esc(s.id)}" type="number" min="0" placeholder="B3 @id" style="width:110px" value="${esc(u?.b3_ids?.[s.id] || '')}" title="linked B3 player id on this server"></div>`).join('')}</div></div>
      ${u ? `<div class="field"><label class="check"><input type="checkbox" name="disabled" ${u.disabled ? 'checked' : ''}> account disabled</label></div>` : ''}`;
    modal(u ? `Edit ${esc(u.username)}` : 'New web user', html, {
      wide: true,
      onOk: async (f) => {
        const body = { id: u?.id || 0, username: val(f, 'username'), password: f.elements.password.value, role: val(f, 'role'),
          disabled: f.elements.disabled ? val(f, 'disabled') : false, b3_ids: {} };
        const picked = [];
        S.session.all_servers.forEach((s) => {
          if (val(f, 'srv_' + s.id)) picked.push(s.id);
          const id = Number(val(f, 'b3_' + s.id));
          if (id > 0) body.b3_ids[s.id] = id;
        });
        body.servers = val(f, 'all') ? '*' : picked;
        await api('user_save', {}, body);
        toast('User saved');
        if (u && u.username === S.session.user.username) S.session = await api('session');
        route();
      },
    });
  }

  // ================================================================ account
  async function viewAccount(main) {
    const u = S.session.user;
    main.innerHTML = `<div class="pagehead"><h1>Account</h1></div><div class="grid g-2">
      <div class="panel"><div class="ph"><h2>${esc(u.username)}</h2><span class="badge blue">${esc(u.role_label)}</span></div><div class="pb">
        <h3 style="margin-bottom:8px">Permissions</h3><div class="chips">${u.perms.map((p) => `<span class="badge">${esc(p)}</span>`).join('')}</div>
        ${u.max_tempban ? `<p class="muted">Longest tempban: ${esc(u.max_tempban)}</p>` : ''}
        <h3 style="margin:16px 0 8px">Servers</h3>${S.session.servers.map((s) => `<div>${esc(s.name)} ${s.b3_id ? `<span class="muted">· linked to <a href="#/client/${s.b3_id}">@${s.b3_id}</a></span>` : '<span class="muted">· not linked</span>'}</div>`).join('') || '<span class="muted">none</span>'}
      </div></div>
      <div class="panel"><div class="ph"><h2>Change password</h2></div><form class="pb" id="pf">
        <div class="field"><label>Current password</label><input type="password" name="current" autocomplete="current-password"></div>
        <div class="field"><label>New password (min. 10 characters)</label><input type="password" name="password" autocomplete="new-password"></div>
        <div class="field"><label>Repeat</label><input type="password" name="password2" autocomplete="new-password"></div>
        <div class="error"></div><button class="btn primary">Change password</button></form></div></div>`;
    $('#pf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        if (f.elements.password.value !== f.elements.password2.value) throw new Error('The passwords do not match');
        await api('password', {}, { current: f.elements.current.value, password: f.elements.password.value });
        f.reset();
        toast('Password changed');
      } catch (err) { $('.error', f).textContent = err.message; }
    });
  }

  boot();
})();
