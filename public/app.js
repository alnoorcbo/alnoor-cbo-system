(function () {
  'use strict';
  const app = document.getElementById('app');
  const who = document.getElementById('who');
  const logoutBtn = document.getElementById('logout');
  const OFFICE_ROLES = ['Chairperson', 'Assistant Chairperson', 'Secretary', 'Treasurer', 'Organizing Secretary'];
  const STATUSES = ['pending', 'active', 'inactive', 'suspended', 'exited'];
  let user = null;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  }
  const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };
  const kes = cents => 'KSh ' + (Number(cents) / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fdate = d => String(d).slice(0, 10);

  async function api(method, path, body) {
    const token = store.get('alnoor_token');
    const res = await fetch('/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && token) { logout(); throw new Error('Session expired. Please log in again.'); }
    if (!res.ok) {
      const d = data && data.details ? ' ' + data.details.join('; ') : '';
      throw new Error(((data && data.error) || 'Request failed (' + res.status + ').') + d);
    }
    return data;
  }

  function msg(text, err) { return el('div', { class: 'msg' + (err ? ' err' : ''), role: err ? 'alert' : 'status' }, text); }
  function field(label, name, type, extra) {
    const id = 'f_' + name;
    return [el('label', { for: id }, label), el('input', { id, name, type: type || 'text', ...(extra || {}) })];
  }
  const val = (form, name) => form.elements[name].value.trim();

  function logout() {
    store.del('alnoor_token'); store.del('alnoor_user_name'); user = null; showAuth();
  }
  logoutBtn.addEventListener('click', logout);

  function setSession(data) {
    store.set('alnoor_token', data.token);
    store.set('alnoor_user_name', data.user.username);
    user = data.user;
  }

  function showAuth(mode) {
    who.textContent = ''; logoutBtn.hidden = true; clear(app);
    mode = mode || 'login';
    const out = el('div');
    const big = el('img', { src: 'logo.jpg', alt: 'Al-Noor CBO logo', class: 'biglogo' });
    big.addEventListener('error', () => big.remove());
    app.append(el('div', { class: 'brand' }, big,
      el('div', { class: 'bismillah', lang: 'ar', dir: 'rtl' }, '\u0628\u0633\u0645 \u0627\u0644\u0644\u0647 \u0627\u0644\u0631\u062d\u0645\u0646 \u0627\u0644\u0631\u062d\u064a\u0645'),
      el('h2', {}, 'Al-Noor CBO'),
      el('p', { class: 'slogan' }, 'Together for a Productive and Prosperous Community')));
    const form = el('form', { class: 'card', autocomplete: 'on' });
    if (mode === 'login') {
      form.append(el('h2', {}, 'Log in'),
        ...field('Username', 'username', 'text', { autocomplete: 'username', required: 'required' }),
        ...field('Password', 'password', 'password', { autocomplete: 'current-password', required: 'required' }),
        el('button', { class: 'primary', type: 'submit' }, 'Log in'),
        el('p', {}, 'New member? ', el('button', { type: 'button', class: 'link', onclick: () => showAuth('register') }, 'Register here')),
        el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => showAuth('reset') }, 'Forgot your password?')));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        try { setSession(await api('POST', '/auth/login', { username: val(form, 'username'), password: form.elements.password.value })); showHome(); }
        catch (err) { out.append(msg(err.message, true)); }
      });
    } else if (mode === 'reset') {
      form.append(el('h2', {}, 'Reset your password'),
        el('p', {}, 'Ask the Chairperson, Assistant Chairperson or Secretary for a one-time reset code. It is valid for 24 hours and works once.'),
        ...field('Username or email', 'username', 'text', { required: 'required', autocomplete: 'username' }),
        ...field('Reset code', 'code', 'text', { required: 'required', autocomplete: 'off', autocapitalize: 'characters' }),
        ...field('New password (at least 12 characters)', 'newPassword', 'password', { required: 'required', minlength: '12', autocomplete: 'new-password' }),
        el('button', { class: 'primary', type: 'submit' }, 'Set new password'),
        el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => showAuth('login') }, 'Back to log in')));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        try {
          await api('POST', '/auth/reset-password', { username: val(form, 'username'), code: val(form, 'code'), newPassword: form.elements.newPassword.value });
          showAuth('login'); app.append(msg('Password changed. You can now log in with the new password.'));
        } catch (err) { out.append(msg(err.message, true)); }
      });
    } else {
      form.append(el('h2', {}, 'Register as a member'),
        el('p', {}, 'Your application will be reviewed by the officers. You can log in straight away, but contributions are recorded once you are approved.'),
        ...field('First name', 'firstName', 'text', { required: 'required' }),
        ...field('Last name', 'lastName', 'text', { required: 'required' }),
        ...field('Phone number', 'phoneNumber', 'tel', { required: 'required' }),
        ...field('Email', 'email', 'email', { required: 'required', autocomplete: 'email' }),
        ...field('Username', 'username', 'text', { required: 'required', autocomplete: 'username' }),
        ...field('Password (at least 12 characters)', 'password', 'password', { required: 'required', minlength: '12', autocomplete: 'new-password' }),
        el('button', { class: 'primary', type: 'submit' }, 'Register'),
        el('p', {}, 'Already registered? ', el('button', { type: 'button', class: 'link', onclick: () => showAuth('login') }, 'Log in')));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        try {
          setSession(await api('POST', '/auth/register', {
            firstName: val(form, 'firstName'), lastName: val(form, 'lastName'), phoneNumber: val(form, 'phoneNumber'),
            email: val(form, 'email'), username: val(form, 'username'), password: form.elements.password.value }));
          showHome();
        } catch (err) { out.append(msg(err.message, true)); }
      });
    }
    app.append(form, out);
  }

  async function showHome() {
    clear(app);
    who.textContent = user.username + ' · ' + user.role;
    logoutBtn.hidden = false;
    try { const me = await api('GET', '/members/me'); user.permissions = me.permissions || []; } catch { user.permissions = []; }
    const has = p => user.permissions.includes(p);
    const tabs = [['me', 'My membership'], ['account', 'Account']];
    if (has('members.view_all')) tabs.push(['members', 'Members']);
    if (has('contributions.record') || has('contributions.view_ledger')) tabs.push(['finance', 'Contributions']);
    if (has('offices.view')) tabs.push(['offices', 'Offices']);
    if (has('permissions.manage')) tabs.push(['permissions', 'Permissions']);
    if (has('audit.view')) tabs.push(['audit', 'Audit log']);
    const nav = el('div', { class: 'tabs' });
    const body = el('div');
    const views = { me: viewMe, account: viewAccount, members: viewMembers, finance: viewFinance, offices: viewOffices, permissions: viewPermissions, audit: viewAudit };
    function open(key) {
      [...nav.children].forEach(b => b.classList.toggle('on', b.dataset.key === key));
      clear(body); views[key](body);
    }
    tabs.forEach(([k, label]) => nav.append(el('button', { 'data-key': k, onclick: () => open(k) }, label)));
    app.append(nav, body);
    open('me');
  }

  async function viewMe(root) {
    try {
      const m = await api('GET', '/members/me');
      const c = await api('GET', '/contributions/me');
      root.append(el('div', { class: 'card' }, el('h2', {}, m.firstName + ' ' + m.lastName),
        el('p', {}, 'Member number: ', el('strong', {}, m.anNumber), ' · Status: ', el('span', { class: 'pill' }, m.status)),
        m.status === 'pending' ? msg('Your application is awaiting approval by the officers.') : null));
      const rows = c.entries.map(x => el('tr', {},
        el('td', {}, fdate(x.contributionDate)), el('td', {}, x.entryType),
        el('td', { class: Number(x.amountCents) < 0 ? 'neg' : '' }, kes(x.amountCents)), el('td', {}, x.paymentReference || '')));
      if (m.status === 'active') {
        try {
          const g = await api('GET', '/contributions/group-total');
          root.append(el('div', { class: 'card' }, el('h2', {}, 'Group total'), el('p', {}, kes(g.totalCents) + ' contributed by all members together. Individual members\' contributions are private.')));
        } catch { /* optional card */ }
      }
      root.append(el('div', { class: 'card' }, el('h2', {}, 'My contributions — total ' + kes(c.totalCents)),
        rows.length ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Date', 'Type', 'Amount', 'Reference'].map(h => el('th', {}, h)))), el('tbody', {}, rows)))
          : el('p', {}, 'No contributions recorded yet.')));
    } catch (err) { root.append(msg(err.message, true)); }
  }

  async function viewMembers(root) {
    const out = el('div'); const holder = el('div');
    root.append(out, holder);
    async function load() {
      clear(holder);
      try {
        const list = await api('GET', '/members');
        const canAdmin = user.permissions.includes('members.change_status');
        const rows = list.map(m => {
          const sel = el('select', { 'aria-label': 'New status for ' + m.firstName }, STATUSES.map(s => el('option', { value: s, selected: s === m.status ? 'selected' : false }, s)));
          const btn = el('button', { class: 'small', onclick: async () => {
            clear(out);
            if (sel.value === m.status) return;
            const reason = prompt('Reason for changing ' + m.firstName + ' to ' + sel.value + ' (optional):') || '';
            try { await api('PATCH', '/members/' + m.id + '/status', { status: sel.value, reason }); out.append(msg('Status updated.')); load(); }
            catch (err) { out.append(msg(err.message, true)); }
          } }, 'Update');
          const codeBtn = user.permissions.includes('users.issue_reset') ? el('button', { class: 'small', onclick: async () => {
            clear(out);
            try { const r = await api('POST', '/account/reset-code', { memberId: m.id });
              out.append(msg('Reset code for ' + r.username + ': ' + r.code + ' — give it to them privately. It is valid for ' + r.expiresInHours + ' hours and works once.')); }
            catch (err) { out.append(msg(err.message, true)); }
          } }, 'Reset code') : null;
          return el('div', { class: 'member' },
            el('div', { class: 'info' }, el('strong', {}, m.firstName + ' ' + m.lastName), el('div', { class: 'sub' }, 'ID ' + m.id + ' · ' + m.anNumber + ' · ' + m.phoneNumber)),
            el('div', { class: 'actions' }, canAdmin ? [sel, btn] : el('span', { class: 'pill' }, m.status), codeBtn));
        });
        holder.append(el('div', { class: 'card' }, el('h2', {}, 'Members (' + list.length + ')'), rows));
      } catch (err) { holder.append(msg(err.message, true)); }
    }
    load();
  }

  async function viewFinance(root) {
    const out = el('div'); const holder = el('div');
    const form = el('form', { class: 'card' }, el('h2', {}, 'Record a contribution'),
      ...field('Member ID (the ID column on the Members tab)', 'memberId', 'number', { required: 'required', min: '1' }),
      ...field('Amount (KSh)', 'amount', 'number', { required: 'required', step: '0.01', min: '0.01' }),
      ...field('Date', 'contributionDate', 'date', { required: 'required' }),
      ...field('Payment reference (e.g. M-Pesa code)', 'paymentReference', 'text'),
      el('button', { class: 'primary', type: 'submit' }, 'Record'));
    form.elements.contributionDate.value = new Date().toISOString().slice(0, 10);
    form.addEventListener('submit', async e => {
      e.preventDefault(); clear(out);
      try {
        await api('POST', '/contributions', { memberId: Number(val(form, 'memberId')), amount: val(form, 'amount'),
          contributionDate: val(form, 'contributionDate'), paymentReference: val(form, 'paymentReference') || undefined });
        out.append(msg('Contribution recorded.')); form.elements.amount.value = ''; form.elements.paymentReference.value = ''; loadSummary();
      } catch (err) { out.append(msg(err.message, true)); }
    });
    const lookup = el('form', { class: 'card' }, el('h2', {}, 'Member ledger'),
      ...field('Member ID', 'lid', 'number', { required: 'required', min: '1' }), el('button', { class: 'primary', type: 'submit' }, 'Show ledger'));
    const ledger = el('div');
    lookup.addEventListener('submit', async e => {
      e.preventDefault(); clear(ledger);
      try {
        const rows = await api('GET', '/contributions/member/' + val(lookup, 'lid'));
        const reversed = new Set(rows.filter(r => r.reversesId).map(r => r.reversesId));
        ledger.append(el('div', { class: 'card scroll' }, rows.length ? el('table', {}, el('thead', {}, el('tr', {}, ...['ID', 'Date', 'Type', 'Amount', 'Reference', ''].map(h => el('th', {}, h)))),
          el('tbody', {}, rows.map(r => el('tr', {}, el('td', {}, r.id), el('td', {}, fdate(r.contributionDate)), el('td', {}, r.entryType),
            el('td', { class: Number(r.amountCents) < 0 ? 'neg' : '' }, kes(r.amountCents)), el('td', {}, r.paymentReference || ''),
            el('td', {}, r.entryType === 'payment' && !reversed.has(r.id) ? el('button', { class: 'small', onclick: async () => {
              const reason = prompt('Reason for reversing this entry (required):');
              if (!reason) return; clear(out);
              try { await api('POST', '/contributions/' + r.id + '/reverse', { reason }); out.append(msg('Reversal recorded.')); lookup.requestSubmit(); loadSummary(); }
              catch (err) { out.append(msg(err.message, true)); }
            } }, 'Reverse') : '')))))
          : el('p', {}, 'No entries for this member.')));
      } catch (err) { ledger.append(msg(err.message, true)); }
    });
    async function loadSummary() {
      clear(holder);
      try { const s = await api('GET', '/contributions/summary'); holder.append(el('div', { class: 'card' }, el('h2', {}, 'Group total'), el('p', {}, kes(s.totalCents) + ' across ' + s.entries + ' entries'))); }
      catch (err) { holder.append(msg(err.message, true)); }
    }
    root.append(out, holder, form, lookup, ledger);
    loadSummary();
  }


  async function viewOffices(root) {
    const out = el('div'); const holder = el('div');
    root.append(out, holder);
    const can = p => user.permissions.includes(p);
    async function load() {
      clear(holder);
      try {
        const o = await api('GET', '/offices');
        holder.append(el('div', { class: 'card' }, el('h2', {}, 'Current office holders'),
          el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Office', 'Holder', 'Username'].map(h => el('th', {}, h)))),
            el('tbody', {}, o.holders.map(h => el('tr', {}, el('td', {}, h.office), el('td', {}, h.name || ''), el('td', {}, h.username))))))));
        if (o.pending.length) {
          holder.append(el('div', { class: 'card' }, el('h2', {}, 'Pending transfers'), o.pending.map(t => {
            const decide = d => async () => {
              clear(out);
              try { const r = await api('POST', '/offices/transfers/' + t.id + '/decision', { decision: d }); out.append(msg('Recorded. Transfer is now ' + r.status + ' (' + r.approvals + ' of ' + r.requiredApprovals + ' approvals).')); load(); }
              catch (err) { out.append(msg(err.message, true)); }
            };
            const cancel = async () => {
              clear(out);
              try { await api('POST', '/offices/transfers/' + t.id + '/cancel'); out.append(msg('Transfer cancelled.')); load(); }
              catch (err) { out.append(msg(err.message, true)); }
            };
            return el('p', {}, el('strong', {}, t.office), ' — user #' + t.targetUserId + ' nominated. ' + t.reason + ' (needs ' + t.requiredApprovals + ' approvals, has ' + t.decisions.filter(x => x.decision === 'approve').length + ') ',
              can('offices.approve') ? [el('button', { class: 'small', onclick: decide('approve') }, 'Approve'), ' ', el('button', { class: 'small', onclick: decide('reject') }, 'Reject'), ' '] : null,
              can('offices.propose') ? el('button', { class: 'small', onclick: cancel }, 'Cancel (proposer only)') : null);
          })));
        }
      } catch (err) { holder.append(msg(err.message, true)); }
    }
    if (can('offices.propose')) {
      const form = el('form', { class: 'card' }, el('h2', {}, 'Propose an office transfer'),
        el('label', { for: 'f_office' }, 'Office'), el('select', { id: 'f_office', name: 'office' }, OFFICE_ROLES.map(r => el('option', { value: r }, r))),
        ...field('Nominee member ID (the ID column on the Members tab)', 'targetMemberId', 'number', { required: 'required', min: '1' }),
        ...field('Reason / authority (e.g. elected at AGM on ...)', 'reason', 'text', { required: 'required', minlength: '3' }),
        el('button', { class: 'primary', type: 'submit' }, 'Propose'));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        try {
          const r = await api('POST', '/offices/transfers', { office: form.elements.office.value, targetMemberId: Number(val(form, 'targetMemberId')), reason: val(form, 'reason') });
          out.append(msg(r.status === 'executed' ? 'Appointed.' : 'Proposed. Waiting for ' + r.requiredApprovals + ' approval(s) from other officers.')); load();
        } catch (err) { out.append(msg(err.message, true)); }
      });
      root.append(form);
    }
    load();
  }

  async function viewPermissions(root) {
    const out = el('div'); root.append(out);
    try {
      const data = await api('GET', '/permissions');
      root.append(el('p', {}, 'Tick what each office may do. Changes apply immediately and are recorded in the audit log.'));
      for (const role of OFFICE_ROLES) {
        const boxes = data.permissions.map(p => {
          const cb = el('input', { type: 'checkbox', id: 'p_' + role + '_' + p.key, value: p.key, checked: data.roles[role].includes(p.key) ? 'checked' : false, style: 'width:auto' });
          return el('div', {}, cb, ' ', el('label', { for: cb.id, style: 'display:inline' }, p.description));
        });
        const save = el('button', { class: 'primary', onclick: async () => {
          clear(out);
          const chosen = [...card.querySelectorAll('input[type=checkbox]')].filter(c => c.checked).map(c => c.value);
          try { await api('PUT', '/permissions/' + encodeURIComponent(role), { permissions: chosen }); out.append(msg(role + ' updated.')); }
          catch (err) { out.append(msg(err.message, true)); }
        } }, 'Save ' + role);
        const card = el('div', { class: 'card' }, el('h2', {}, role), boxes, save);
        root.append(card);
      }
    } catch (err) { root.append(msg(err.message, true)); }
  }

  async function viewAudit(root) {
    try {
      const rows = await api('GET', '/audit?limit=100');
      root.append(el('div', { class: 'card scroll' }, el('h2', {}, 'Recent activity'),
        el('table', {}, el('thead', {}, el('tr', {}, ...['When', 'Who', 'Action', 'Target'].map(h => el('th', {}, h)))),
          el('tbody', {}, rows.map(r => el('tr', {}, el('td', {}, String(r.createdAt).replace('T', ' ').slice(0, 19)), el('td', {}, r.actor || ''), el('td', {}, r.action), el('td', {}, (r.targetType || '') + (r.targetId ? ' #' + r.targetId : ''))))))));
    } catch (err) { root.append(msg(err.message, true)); }
  }

  function viewAccount(root) {
    const out = el('div');
    const form = el('form', { class: 'card' }, el('h2', {}, 'Change my password'),
      ...field('Current password', 'currentPassword', 'password', { required: 'required', autocomplete: 'current-password' }),
      ...field('New password (at least 12 characters; a long phrase is fine)', 'newPassword', 'password', { required: 'required', minlength: '12', autocomplete: 'new-password' }),
      el('button', { class: 'primary', type: 'submit' }, 'Change password'));
    form.addEventListener('submit', async e => {
      e.preventDefault(); clear(out);
      try {
        const r = await api('POST', '/account/change-password', { currentPassword: form.elements.currentPassword.value, newPassword: form.elements.newPassword.value });
        store.set('alnoor_token', r.token); form.reset(); out.append(msg('Password changed. Other devices have been signed out.'));
      } catch (err) { out.append(msg(err.message, true)); }
    });
    root.append(out, form);
  }

  // Organisation logo: shown if public/logo.jpg exists, otherwise the header is text only.
  (function addLogo() {
    const img = el('img', { src: 'logo.jpg', alt: 'Al-Noor CBO logo', class: 'logo' });
    img.addEventListener('error', () => img.remove());
    document.querySelector('.bar').prepend(img);
  })();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});

  (async function start() {
    if (!store.get('alnoor_token')) return showAuth();
    try { const m = await api('GET', '/members/me'); user = { username: store.get('alnoor_user_name') || '', role: m.role, permissions: m.permissions || [] }; showHome(); }
    catch { showAuth(); }
  })();
})();
