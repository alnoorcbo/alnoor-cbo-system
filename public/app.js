(function () {
  'use strict';
  const app = document.getElementById('app');
  const who = document.getElementById('who');
  const logoutBtn = document.getElementById('logout');
  const OFFICE_ROLES = ['Chairperson', 'Assistant Chairperson', 'Secretary', 'Treasurer', 'Organizing Secretary'];
  const GENERAL_STATUSES = ['active', 'inactive', 'suspended', 'exited'];
  const REJECT_REASONS = [['fee_not_paid', 'Registration fee not paid'], ['not_a_member', 'Not recognised as one of our members'], ['other', 'Other reason (write it below)']];
  const STATUS_TEXT = {
    pending: 'Your application is waiting for the officers. They approve it once your registration fee has been confirmed. Until then you can only see this page.',
    inactive: 'Your membership is inactive. Please contact the officers.',
    suspended: 'Your membership is suspended. Please contact the officers.',
    exited: 'Your membership has ended. Please contact the officers if this is a mistake.',
  };
  const REJECT_TEXT = {
    fee_not_paid: 'Your application was not approved because the registration fee has not been paid. Pay the fee, then ask an officer to reconsider your application.',
    not_a_member: 'Your application was not approved because the officers could not recognise you as one of our members.',
    other: 'Your application was not approved.',
  };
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
    const WAKING = 'The server is not answering yet. If nobody has used the site for a while it is waking up. Wait one minute, then try again.';
    let res;
    try {
      res = await fetch('/api' + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error(WAKING); }
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!data && [502, 503, 504].includes(res.status)) throw new Error(WAKING);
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
      const conBox = el('div', { class: 'msg' }, 'Checking the constitution...');
      const agree = el('input', { type: 'checkbox', id: 'f_agree', name: 'agree', style: 'width:auto' });
      const submit = el('button', { class: 'primary', type: 'submit', disabled: 'disabled' }, 'Register');
      let versionId = null;
      form.append(el('h2', {}, 'Register as a member'),
        el('p', {}, 'The officers review every application. You will be approved once your registration fee has been confirmed. Until then you can log in only to see the state of your application.'),
        ...field('First name', 'firstName', 'text', { required: 'required' }),
        ...field('Last name', 'lastName', 'text', { required: 'required' }),
        ...field('Phone number', 'phoneNumber', 'tel', { required: 'required' }),
        ...field('Email', 'email', 'email', { required: 'required', autocomplete: 'email' }),
        ...field('Choose a login name (letters and numbers, no spaces, no @). You can also log in with your email.', 'loginName', 'text', { required: 'required', pattern: '[A-Za-z0-9_.]{3,30}', title: 'Use 3 to 30 letters or numbers, for example william.mugo. Do not use your email address.', placeholder: 'for example william.mugo', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' }),
        ...field('Password (at least 12 characters)', 'password', 'password', { required: 'required', minlength: '12', autocomplete: 'new-password' }),
        el('h2', {}, 'Our constitution'), conBox,
        el('p', {}, agree, ' ', el('label', { for: 'f_agree', style: 'display:inline' }, 'I have read the constitution and I agree to follow it.')),
        submit,
        el('p', {}, 'Already registered? ', el('button', { type: 'button', class: 'link', onclick: () => showAuth('login') }, 'Log in')));
      function loadConstitution(attempt) {
        clear(conBox); conBox.className = 'msg';
        conBox.append(attempt === 1 ? 'Checking the constitution...' : 'The server is waking up. Please wait, trying again (' + attempt + ' of 8)...');
        api('GET', '/constitution/current').then(d => {
        clear(conBox);
        if (!d.current) { conBox.className = 'msg err'; conBox.append('Registration is not open yet. The officers have not published the constitution.'); return; }
        versionId = d.current.id;
        conBox.append(el('strong', {}, d.current.title), ' (' + d.current.versionLabel + ') ',
          el('a', { href: '/api/constitution/current/file', target: '_blank', rel: 'noopener' }, 'Open and read it'),
          el('div', { class: 'sub' }, 'It opens in a new tab. Please read it before you agree.'));
        submit.removeAttribute('disabled');
        }).catch(() => {
          if (attempt < 8) { setTimeout(() => loadConstitution(attempt + 1), 8000); return; }
          clear(conBox); conBox.className = 'msg err';
          conBox.append('Could not reach the server. Check your connection, then ', el('button', { type: 'button', class: 'link', onclick: () => loadConstitution(1) }, 'try again'), '.');
        });
      }
      loadConstitution(1);
      // Some phones fill this box with the saved email. Clear it so the person chooses a name.
      for (const ms of [300, 1200, 3000]) setTimeout(() => { const f = form.elements.loginName; if (f && f.value.includes('@') && document.activeElement !== f) f.value = ''; }, ms);
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        if (!agree.checked) { out.append(msg('You must tick the box to agree to the constitution.', true)); return; }
        try {
          setSession(await api('POST', '/auth/register', {
            firstName: val(form, 'firstName'), lastName: val(form, 'lastName'), phoneNumber: val(form, 'phoneNumber'),
            email: val(form, 'email'), username: val(form, 'loginName'), password: form.elements.password.value,
            acceptConstitution: true, constitutionVersionId: versionId }));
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
    let me = null;
    try { me = await api('GET', '/members/me'); user.permissions = me.permissions || []; } catch { user.permissions = []; }
    user.status = me ? me.status : null;
    if (me && me.status === 'active' && me.constitution && !me.constitution.accepted) return showConstitutionGate(me.constitution);
    const has = p => user.status === 'active' && user.permissions.includes(p);
    const tabs = [['me', 'My membership'], ['account', 'Account']];
    if (user.status === 'active') tabs.push(['projects', 'Projects'], ['constitution', 'Constitution']);
    if (has('members.view_all')) tabs.push(['members', 'Members']);
    if (has('contributions.record') || has('contributions.view_ledger')) tabs.push(['finance', 'Contributions']);
    if (has('income.view') || has('income.record')) tabs.push(['income', 'Other income']);
    if (has('offices.view')) tabs.push(['offices', 'Offices']);
    if (has('permissions.manage')) tabs.push(['permissions', 'Permissions']);
    if (has('audit.view')) tabs.push(['audit', 'Audit log']);
    const nav = el('div', { class: 'tabs' });
    const body = el('div');
    const views = { me: viewMe, income: viewIncome, projects: viewProjects, account: viewAccount, constitution: viewConstitution, members: viewMembers, finance: viewFinance, offices: viewOffices, permissions: viewPermissions, audit: viewAudit };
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
        m.status === 'rejected' ? msg((REJECT_TEXT[m.decisionCode] || REJECT_TEXT.other) + (m.decisionNote ? ' Note from the officers: ' + m.decisionNote : '')) : null,
        STATUS_TEXT[m.status] ? msg(STATUS_TEXT[m.status]) : null));
      const rows = c.entries.map(x => el('tr', {},
        el('td', {}, fdate(x.contributionDate)), el('td', {}, (KIND_LABEL[x.category] || x.category) + (x.entryType === 'reversal' ? ' (reversal)' : '')),
        el('td', { class: Number(x.amountCents) < 0 ? 'neg' : '' }, kes(x.amountCents)), el('td', {}, x.paymentReference || '')));
      if (m.status === 'active') {
        try {
          const g = await api('GET', '/contributions/group-total');
          root.append(el('div', { class: 'card' }, el('h2', {}, 'Group total'), el('p', {}, kes(g.totalCents) + ' contributed by all members together. Individual members\' contributions are private.')));
        } catch { /* optional card */ }
      }
      root.append(el('div', { class: 'card' }, el('h2', {}, 'My contributions — total ' + kes(c.totalCents)),
        rows.length ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Date', 'Kind', 'Amount', 'Reference'].map(h => el('th', {}, h)))), el('tbody', {}, rows)))
          : el('p', {}, 'No contributions recorded yet.')));
      if (m.status === 'active') {
        try {
          const inc = await api('GET', '/income/me');
          if (inc.length) {
            root.append(el('div', { class: 'card' }, el('h2', {}, 'My fines and donations'),
              el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Date', 'Kind', 'Amount', 'Note'].map(h => el('th', {}, h)))),
                el('tbody', {}, inc.map(x => el('tr', {}, el('td', {}, fdate(x.incomeDate)), el('td', {}, (INCOME_LABEL[x.sourceType] || x.sourceType) + (x.purpose ? ' for ' + PURPOSE_LABEL[x.purpose].toLowerCase() : '') + (x.entryType === 'reversal' ? ' (reversal)' : '')),
                  el('td', { class: Number(x.amountCents) < 0 ? 'neg' : '' }, kes(x.amountCents)), el('td', {}, x.notes || ''))))))));
          }
        } catch { /* optional card */ }
      }
    } catch (err) { root.append(msg(err.message, true)); }
  }

  // A small form that opens under a member's row for approve / reject / ban / unban.
  function decisionPanel(m, kind, out, reload) {
    const note = el('input', { type: 'text', 'aria-label': 'Note', maxlength: '255', placeholder: kind === 'approve' ? 'Note (required only if you waive the fee)' : 'Write the reason' });
    const f = el('form', { class: 'panel' });
    let paid, waive, code;
    if (kind === 'approve') {
      paid = el('input', { type: 'checkbox', id: 'paid_' + m.id, style: 'width:auto' });
      waive = el('input', { type: 'checkbox', id: 'waive_' + m.id, style: 'width:auto' });
      f.append(el('p', {}, paid, ' ', el('label', { for: paid.id, style: 'display:inline' }, 'The registration fee has been received.')),
        el('p', {}, waive, ' ', el('label', { for: waive.id, style: 'display:inline' }, 'Approve without the fee (the reason is kept on record).')), note);
    } else if (kind === 'reject') {
      code = el('select', { 'aria-label': 'Reason for rejection' }, REJECT_REASONS.map(([v, t]) => el('option', { value: v }, t)));
      f.append(code, note);
    } else f.append(note);
    const label = { approve: 'Approve member', reject: 'Reject application', ban: 'Ban this person', unban: 'Lift the ban' }[kind];
    f.append(el('button', { class: 'primary', type: 'submit' }, label));
    f.addEventListener('submit', async e => {
      e.preventDefault(); clear(out);
      try {
        const n = note.value.trim();
        if (kind === 'approve') await api('POST', '/members/' + m.id + '/approve', paid.checked ? { feeReceived: true, note: n || undefined } : { waiveFee: waive.checked, note: n });
        else if (kind === 'reject') await api('POST', '/members/' + m.id + '/reject', { code: code.value, note: n || undefined });
        else {
          if (kind === 'ban' && !confirm('Ban ' + m.firstName + ' ' + m.lastName + '? They will be signed out and cannot register again.')) return;
          await api('POST', '/members/' + m.id + '/' + kind, { reason: n });
        }
        out.append(msg('Done.')); reload();
      } catch (err) { out.append(msg(err.message, true)); }
    });
    return f;
  }

  async function viewMembers(root) {
    const out = el('div'); const holder = el('div');
    root.append(out, holder);
    async function load() {
      clear(holder);
      try {
        const list = await api('GET', '/members');
        const canAdmin = user.permissions.includes('members.change_status');
        const canReset = user.permissions.includes('users.issue_reset');
        const sub = m => 'ID ' + m.id + ' · ' + m.anNumber + ' · ' + m.phoneNumber;

        function row(m, buttons) {
          const wrap = el('div', { class: 'member' },
            el('div', { class: 'info' }, el('strong', {}, m.firstName + ' ' + m.lastName), el('div', { class: 'sub' }, sub(m))),
            el('div', { class: 'actions' }, buttons));
          return wrap;
        }
        function toggler(m, kind, text) {
          let open = null;
          const b = el('button', { class: 'small', type: 'button' }, text);
          b.addEventListener('click', () => {
            if (open) { open.remove(); open = null; return; }
            open = decisionPanel(m, kind, out, load); b.closest('.member').append(open);
          });
          return b;
        }

        const waiting = list.filter(m => m.status === 'pending');
        if (canAdmin && waiting.length) {
          holder.append(el('div', { class: 'card' }, el('h2', {}, 'Applications waiting (' + waiting.length + ')'),
            el('p', {}, 'Approve only after the registration fee has been received. Anyone who has not paid, or who is not one of us, should be rejected with the reason.'),
            waiting.map(m => row(m, [toggler(m, 'approve', 'Approve'), toggler(m, 'reject', 'Reject'), toggler(m, 'ban', 'Ban')]))));
        }

        const rows = list.filter(m => !(canAdmin && m.status === 'pending')).map(m => {
          let controls;
          if (!canAdmin) controls = [el('span', { class: 'pill' }, m.status)];
          else if (m.status === 'rejected') controls = [el('span', { class: 'pill' }, 'rejected'), el('button', { class: 'small', type: 'button', onclick: async () => {
            clear(out);
            const reason = prompt('Why is this application being reconsidered?') || '';
            if (!reason) return;
            try { await api('PATCH', '/members/' + m.id + '/status', { status: 'pending', reason }); out.append(msg('Moved back to waiting applications.')); load(); }
            catch (err) { out.append(msg(err.message, true)); }
          } }, 'Reconsider'), toggler(m, 'ban', 'Ban')];
          else if (m.status === 'banned') controls = [el('span', { class: 'pill' }, 'banned'), toggler(m, 'unban', 'Lift ban')];
          else {
            const sel = el('select', { 'aria-label': 'New status for ' + m.firstName }, GENERAL_STATUSES.map(st => el('option', { value: st, selected: st === m.status ? 'selected' : false }, st)));
            const btn = el('button', { class: 'small', onclick: async () => {
              clear(out);
              if (sel.value === m.status) return;
              const reason = prompt('Reason for changing ' + m.firstName + ' to ' + sel.value + ' (optional):') || '';
              try { await api('PATCH', '/members/' + m.id + '/status', { status: sel.value, reason }); out.append(msg('Status updated.')); load(); }
              catch (err) { out.append(msg(err.message, true)); }
            } }, 'Update');
            controls = [sel, btn, toggler(m, 'ban', 'Ban')];
          }
          if (canReset) controls.push(el('button', { class: 'small', onclick: async () => {
            clear(out);
            try { const r = await api('POST', '/account/reset-code', { memberId: m.id });
              out.append(msg('Reset code for ' + r.username + ': ' + r.code + ' — give it to them privately. It is valid for ' + r.expiresInHours + ' hours and works once.')); }
            catch (err) { out.append(msg(err.message, true)); }
          } }, 'Reset code'));
          return row(m, controls);
        });
        holder.append(el('div', { class: 'card' }, el('h2', {}, 'Members (' + rows.length + ')'), rows));
      } catch (err) { holder.append(msg(err.message, true)); }
    }
    load();
  }

  // Every member must agree to the current constitution before using the system.
  function showConstitutionGate(c) {
    clear(app);
    who.textContent = user.username + ' · ' + user.role; logoutBtn.hidden = false;
    const out = el('div');
    const agree = el('input', { type: 'checkbox', id: 'f_gate', style: 'width:auto' });
    const form = el('form', { class: 'card' }, el('h2', {}, 'Please read and agree'),
      el('p', {}, 'The constitution has been published or updated. Everyone must read it and agree before continuing.'),
      el('p', {}, el('strong', {}, c.title), ' (' + c.versionLabel + ') ', el('a', { href: '/api/constitution/current/file', target: '_blank', rel: 'noopener' }, 'Open and read it')),
      el('p', {}, agree, ' ', el('label', { for: 'f_gate', style: 'display:inline' }, 'I have read the constitution and I agree to follow it.')),
      el('button', { class: 'primary', type: 'submit' }, 'I agree and continue'));
    form.addEventListener('submit', async e => {
      e.preventDefault(); clear(out);
      if (!agree.checked) { out.append(msg('Tick the box to agree.', true)); return; }
      try { await api('POST', '/constitution/accept', { versionId: c.id }); showHome(); }
      catch (err) { out.append(msg(err.message, true)); }
    });
    app.append(form, out);
  }

  async function viewConstitution(root) {
    const out = el('div'); root.append(out);
    try {
      const d = await api('GET', '/constitution/current');
      root.append(el('div', { class: 'card' }, el('h2', {}, 'Our constitution'),
        d.current ? el('p', {}, el('strong', {}, d.current.title), ' (' + d.current.versionLabel + ') ', el('a', { href: '/api/constitution/current/file', target: '_blank', rel: 'noopener' }, 'Open and read it'))
          : el('p', {}, 'No constitution has been published yet.')));
      if (!user.permissions.includes('constitution.manage')) return;
      const form = el('form', { class: 'card' }, el('h2', {}, 'Publish the constitution'),
        el('p', {}, 'Upload the official, signed constitution as a PDF (best) or Word file (.docx or .doc), up to 10 MB. Members open a Word file by downloading it. Publishing a new version asks every member to read and agree again. Older versions are kept.'),
        ...field('Title', 'title', 'text', { required: 'required', value: 'Constitution of Al-Noor CBO' }),
        ...field('Version (for example "2026 edition")', 'label', 'text', { required: 'required' }),
        ...field('File', 'file', 'file', { required: 'required', accept: '*/*' }),
        el('button', { class: 'primary', type: 'submit' }, 'Publish'));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        const file = form.elements.file.files[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) { out.append(msg('That file is larger than 10 MB.', true)); return; }
        if (!confirm('Publish this as the current constitution? Every member will be asked to agree to it.')) return;
        try {
          const res = await fetch('/api/constitution', { method: 'POST', body: file, headers: {
            'Content-Type': 'application/octet-stream', Authorization: 'Bearer ' + store.get('alnoor_token'),
            'X-Title': encodeURIComponent(val(form, 'title')), 'X-Version-Label': encodeURIComponent(val(form, 'label')), 'X-File-Name': encodeURIComponent(file.name) } });
          let data = null; try { data = await res.json(); } catch { /* empty */ }
          if (!res.ok) throw new Error(((data && data.error) || 'Upload failed.') + (data && data.details ? ' ' + data.details.join('; ') : ''));
          clear(root); await viewConstitution(root);
          root.prepend(msg('Published. Members will be asked to agree when they next open the app.'));
        } catch (err) { out.append(msg(err.message, true)); }
      });
      root.append(form);
      const list = await api('GET', '/constitution');
      root.append(el('div', { class: 'card scroll' }, el('h2', {}, 'All versions'),
        list.length ? el('table', {}, el('thead', {}, el('tr', {}, ...['Version', 'Title', 'Agreed by', 'Published', ''].map(h => el('th', {}, h)))),
          el('tbody', {}, list.map(v => el('tr', {}, el('td', {}, v.versionLabel + (v.isCurrent ? ' (current)' : '')), el('td', {}, v.title), el('td', {}, v.accepted + ' member(s)'),
            el('td', {}, String(v.createdAt).slice(0, 10)),
            el('td', {}, el('button', { class: 'small', type: 'button', onclick: async () => {
              try {
                const r = await fetch('/api/constitution/' + v.id + '/file', { headers: { Authorization: 'Bearer ' + store.get('alnoor_token') } });
                if (!r.ok) throw new Error('Could not open that file.');
                const blob = await r.blob(); const url = URL.createObjectURL(blob);
                window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000);
              } catch (err) { out.append(msg(err.message, true)); }
            } }, 'Open'))))))
          : el('p', {}, 'Nothing published yet.')));
    } catch (err) { root.append(msg(err.message, true)); }
  }

  const CONTRIBUTION_KINDS = [['daily', 'Daily contribution'], ['weekly', 'Weekly contribution'], ['monthly', 'Monthly contribution'], ['registration_fee', 'Registration fee'], ['special', 'Special contribution']];
  const KIND_LABEL = Object.fromEntries(CONTRIBUTION_KINDS);
  async function viewFinance(root) {
    const out = el('div'); const holder = el('div');
    const form = el('form', { class: 'card' }, el('h2', {}, 'Record a contribution'),
      ...field('Member ID (the ID column on the Members tab)', 'memberId', 'number', { required: 'required', min: '1' }),
      el('label', { for: 'f_category' }, 'What kind of contribution is this?'),
      el('select', { id: 'f_category', name: 'category', required: 'required' }, el('option', { value: '' }, 'Choose...'), CONTRIBUTION_KINDS.map(([v, t]) => el('option', { value: v }, t))),
      ...field('Amount (KSh)', 'amount', 'number', { required: 'required', step: '0.01', min: '0.01' }),
      ...field('Date', 'contributionDate', 'date', { required: 'required' }),
      ...field('Payment reference (e.g. M-Pesa code)', 'paymentReference', 'text'),
      el('button', { class: 'primary', type: 'submit' }, 'Record'));
    form.elements.contributionDate.value = new Date().toISOString().slice(0, 10);
    form.addEventListener('submit', async e => {
      e.preventDefault(); clear(out);
      try {
        await api('POST', '/contributions', { memberId: Number(val(form, 'memberId')), amount: val(form, 'amount'), category: form.elements.category.value,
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
        ledger.append(el('div', { class: 'card scroll' }, rows.length ? el('table', {}, el('thead', {}, el('tr', {}, ...['ID', 'Date', 'Kind', 'Amount', 'Reference', ''].map(h => el('th', {}, h)))),
          el('tbody', {}, rows.map(r => el('tr', {}, el('td', {}, r.id), el('td', {}, fdate(r.contributionDate)), el('td', {}, (KIND_LABEL[r.category] || r.category) + (r.entryType === 'reversal' ? ' (reversal)' : '')),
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


  // Projects: everyone active can read; officers with projects.manage publish and update.
  const PROJECT_GROUPS = [['current', 'Current projects'], ['upcoming', 'Upcoming projects'], ['proposed', 'Proposed projects'], ['completed', 'Completed projects'], ['cancelled', 'Cancelled projects']];
  const PROJECT_STATUS_LABEL = { proposed: 'Proposed', upcoming: 'Upcoming', current: 'Current', completed: 'Completed', cancelled: 'Cancelled' };

  async function viewProjects(root) {
    const out = el('div'); const holder = el('div');
    root.append(out, holder);
    const canManage = user.permissions.includes('projects.manage');

    function projectForm(p, done) {
      const form = el('form', { class: 'card' }, el('h2', {}, p ? 'Edit project' : 'Publish a new project'),
        ...field('Title', 'title', 'text', { required: 'required', maxlength: 160, value: p ? p.title : '' }),
        el('label', { for: 'f_description' }, 'What is it about?'),
        el('textarea', { id: 'f_description', name: 'description', rows: 4, maxlength: 4000 }, p && p.description ? p.description : ''),
        el('label', { for: 'f_status' }, 'Stage'),
        el('select', { id: 'f_status', name: 'status' }, PROJECT_GROUPS.map(([v]) => el('option', Object.assign({ value: v }, (p ? p.status : 'proposed') === v ? { selected: 'selected' } : {}), PROJECT_STATUS_LABEL[v]))),
        ...field('Location', 'location', 'text', { maxlength: 160, value: p && p.location ? p.location : '' }),
        ...field('Start date', 'startDate', 'date', { value: p && p.startDate ? fdate(p.startDate) : '' }),
        ...field('End date', 'endDate', 'date', { value: p && p.endDate ? fdate(p.endDate) : '' }),
        ...field('Budget (KSh, optional)', 'budget', 'text', { inputmode: 'decimal', value: p && p.budgetCents ? String(Number(p.budgetCents) / 100) : '' }),
        el('button', { class: 'primary', type: 'submit' }, p ? 'Save changes' : 'Publish'),
        ' ', el('button', { type: 'button', class: 'small', onclick: () => done(false) }, 'Cancel'));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        const body = { title: val(form, 'title'), description: form.elements.description.value.trim(), status: form.elements.status.value,
          location: val(form, 'location'), startDate: val(form, 'startDate'), endDate: val(form, 'endDate'), budget: val(form, 'budget') };
        try {
          if (p) await api('PATCH', '/projects/' + p.id, body); else await api('POST', '/projects', body);
          done(true);
        } catch (err) { out.append(msg(err.message, true)); }
      });
      return form;
    }

    function projectCard(p) {
      const facts = [];
      if (p.location) facts.push('Where: ' + p.location);
      if (p.startDate || p.endDate) facts.push('When: ' + (p.startDate ? fdate(p.startDate) : '?') + (p.endDate ? ' to ' + fdate(p.endDate) : ''));
      if (p.budgetCents) facts.push('Budget: ' + kes(p.budgetCents));
      const updates = el('div');
      const card = el('div', { class: 'card' },
        el('h3', {}, p.title, ' ', el('span', { class: 'pill' }, PROJECT_STATUS_LABEL[p.status])),
        facts.length ? el('p', { class: 'sub' }, facts.join('  ·  ')) : null,
        p.description ? el('p', {}, p.description) : null,
        updates);
      async function loadUpdates() {
        clear(updates);
        try {
          const d = await api('GET', '/projects/' + p.id);
          updates.append(el('div', {}, el('h4', {}, 'Progress updates'),
            d.updates.length ? d.updates.map(u => el('p', {}, el('strong', {}, fdate(u.createdAt) + ': '), u.note)) : el('p', { class: 'sub' }, 'No updates yet.')));
          if (canManage) {
            const f = el('form', {}, el('label', { for: 'u_' + p.id }, 'Post an update'),
              el('textarea', { id: 'u_' + p.id, name: 'note', rows: 2, maxlength: 2000, required: 'required' }),
              el('button', { class: 'small', type: 'submit' }, 'Post update'));
            f.addEventListener('submit', async e => {
              e.preventDefault(); clear(out);
              try { await api('POST', '/projects/' + p.id + '/updates', { note: f.elements.note.value.trim() }); loadUpdates(); }
              catch (err) { out.append(msg(err.message, true)); }
            });
            updates.append(f);
          }
        } catch (err) { updates.append(msg(err.message, true)); }
      }
      card.append(el('button', { class: 'small', type: 'button', onclick: ev => { ev.target.remove(); loadUpdates(); } }, 'Show progress updates'));
      if (canManage) card.append(' ', el('button', { class: 'small', type: 'button', onclick: () => { clear(holder); holder.append(projectForm(p, ok => { clear(out); if (ok) out.append(msg('Saved.')); load(); })); } }, 'Edit'));
      return card;
    }

    async function load() {
      clear(holder);
      try {
        const list = await api('GET', '/projects');
        if (canManage) holder.append(el('p', {}, el('button', { class: 'primary', type: 'button', onclick: () => { clear(holder); holder.append(projectForm(null, ok => { clear(out); if (ok) out.append(msg('Published. Members can now see it.')); load(); })); } }, 'Publish a new project')));
        if (!list.length) holder.append(el('div', { class: 'card' }, el('p', {}, 'No projects have been published yet.')));
        for (const [status, heading] of PROJECT_GROUPS) {
          const items = list.filter(p => p.status === status);
          if (items.length) holder.append(el('div', {}, el('h2', {}, heading), items.map(projectCard)));
        }
      } catch (err) { holder.append(msg(err.message, true)); }
    }
    load();
  }

  // Income other than regular contributions: donations, grants, fines, and income from projects and group assets.
  const INCOME_LABEL = { donation: 'Donation', grant: 'Grant', fine: 'Fine or penalty', project_income: 'Income from a project', asset_income: 'Income from a group asset', other: 'Other income' };
  const PURPOSE_LABEL = { education: 'Education', community_uplift: 'Community uplift', charity: 'Charity', health: 'Health', emergency_relief: 'Emergency relief', general: 'General use (no restriction)', other: 'Other (explain in the note)' };
  const INCOME_HINT = {
    donation: 'Give the donor\'s name, or the Member ID if a member donated.',
    grant: 'Give the name of the grantor (who gave the grant).',
    fine: 'Give the Member ID of the member who was fined.',
    project_income: 'Choose the project the money came from.',
    asset_income: 'Give the name of the asset, for example "Rental plot".',
    other: 'Write a note saying what this income is.',
  };

  async function viewIncome(root) {
    const out = el('div'); const holder = el('div'); const listBox = el('div');
    const can = p => user.permissions.includes(p);
    let projects = [];
    try { projects = await api('GET', '/projects'); } catch { /* optional */ }
    root.append(out, holder);

    if (can('income.record')) {
      const hint = el('p', { class: 'sub' }, INCOME_HINT.donation);
      const typeSel = el('select', { id: 'f_sourceType', name: 'sourceType' }, Object.entries(INCOME_LABEL).map(([v, t]) => el('option', { value: v }, t)));
      const purposeSel = el('select', { id: 'f_purpose', name: 'purpose' }, el('option', { value: '' }, 'Choose...'), Object.entries(PURPOSE_LABEL).map(([v, t]) => el('option', { value: v }, t)));
      const purposeBox = el('div', {}, el('label', { for: 'f_purpose' }, 'What is it for? (required for donations and grants)'), purposeSel);
      typeSel.addEventListener('change', () => { hint.textContent = INCOME_HINT[typeSel.value]; purposeBox.hidden = !['donation', 'grant'].includes(typeSel.value); if (purposeBox.hidden) purposeSel.value = ''; });
      const form = el('form', { class: 'card' }, el('h2', {}, 'Record income'),
        el('label', { for: 'f_sourceType' }, 'What kind of income'), typeSel, hint,
        purposeBox,
        ...field('Amount (KSh)', 'amount', 'number', { required: 'required', step: '0.01', min: '0.01' }),
        ...field('Date received', 'incomeDate', 'date', { required: 'required' }),
        ...field('Name (donor, grantor or asset)', 'sourceName', 'text', { maxlength: 160 }),
        ...field('Member ID (for a fine, or a member\'s donation)', 'memberId', 'number', { min: '1' }),
        el('label', { for: 'f_projectId' }, 'Project (for project income)'),
        el('select', { id: 'f_projectId', name: 'projectId' }, el('option', { value: '' }, 'None'), projects.map(p => el('option', { value: p.id }, p.title))),
        ...field('Reference (e.g. M-Pesa or receipt number)', 'reference', 'text', { maxlength: 60 }),
        ...field('Note', 'notes', 'text', { maxlength: 255 }),
        el('button', { class: 'primary', type: 'submit' }, 'Record'));
      form.elements.incomeDate.value = new Date().toISOString().slice(0, 10);
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        const body = { sourceType: form.elements.sourceType.value, purpose: form.elements.purpose.value || undefined, amount: val(form, 'amount'), incomeDate: val(form, 'incomeDate'),
          sourceName: val(form, 'sourceName') || undefined, memberId: val(form, 'memberId') || undefined,
          projectId: form.elements.projectId.value || undefined, reference: val(form, 'reference') || undefined, notes: val(form, 'notes') || undefined };
        try {
          await api('POST', '/income', body);
          out.append(msg('Recorded.'));
          ['amount', 'sourceName', 'memberId', 'reference', 'notes'].forEach(n => { form.elements[n].value = ''; });
          load();
        } catch (err) { out.append(msg(err.message, true)); }
      });
      root.append(form);
    }
    root.append(listBox);

    async function load() {
      clear(holder); clear(listBox);
      try {
        const s = await api('GET', '/income/summary');
        holder.append(el('div', { class: 'card' }, el('h2', {}, 'Income at a glance'),
          el('p', {}, 'Regular contributions: ', el('strong', {}, kes(s.contributionsCents))),
          Object.entries(INCOME_LABEL).map(([k, t]) => el('p', {}, t + ': ', el('strong', {}, kes(s.byType[k].totalCents)), ' (' + s.byType[k].entries + ' entries)')),
          el('h3', {}, 'Donations and grants by purpose'),
          Object.entries(PURPOSE_LABEL).map(([k, t]) => s.byPurpose[k] ? el('p', {}, t + ': ', el('strong', {}, kes(s.byPurpose[k]))) : null),
          el('p', {}, 'All income together: ', el('strong', {}, kes(s.allIncomeCents)))));
        const rows = await api('GET', '/income');
        const reversed = new Set(rows.filter(r => r.reversesId).map(r => r.reversesId));
        listBox.append(el('div', { class: 'card scroll' }, el('h2', {}, 'Recent entries'), rows.length ? el('table', {}, el('thead', {}, el('tr', {}, ...['ID', 'Date', 'Kind', 'Purpose', 'Amount', 'From', 'Reference', ''].map(h => el('th', {}, h)))),
          el('tbody', {}, rows.map(r => el('tr', {}, el('td', {}, r.id), el('td', {}, fdate(r.incomeDate)), el('td', {}, INCOME_LABEL[r.sourceType] + (r.entryType === 'reversal' ? ' (reversal)' : '')),
            el('td', {}, r.purpose ? PURPOSE_LABEL[r.purpose] : ''),
            el('td', { class: Number(r.amountCents) < 0 ? 'neg' : '' }, kes(r.amountCents)),
            el('td', {}, r.sourceName || (r.memberId ? 'Member ' + r.memberId : '')), el('td', {}, r.reference || ''),
            el('td', {}, can('income.reverse') && r.entryType === 'receipt' && !reversed.has(r.id) ? el('button', { class: 'small', onclick: async () => {
              const reason = prompt('Reason for reversing this entry (required):');
              if (!reason) return; clear(out);
              try { await api('POST', '/income/' + r.id + '/reverse', { reason }); out.append(msg('Reversal recorded.')); load(); }
              catch (err) { out.append(msg(err.message, true)); }
            } }, 'Reverse') : '')))))
          : el('p', {}, 'Nothing recorded yet.')));
      } catch (err) { holder.append(msg(err.message, true)); }
    }
    load();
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
      let candidates = [];
      try { candidates = (await api('GET', '/members?status=active')).filter(m => m.role === 'Ordinary Member'); } catch { /* shown below */ }
      const form = el('form', { class: 'card' }, el('h2', {}, 'Appoint an officer'),
        el('p', { class: 'sub' }, 'Choose the office and the member. Only active ordinary members can be appointed. A member must first register, agree to the constitution and be approved on the Members tab. While you are the only officer, your appointment takes effect immediately. After that, other officers must approve it.'),
        el('label', { for: 'f_office' }, 'Office'), el('select', { id: 'f_office', name: 'office' }, OFFICE_ROLES.map(r => el('option', { value: r }, r))),
        el('label', { for: 'f_targetMemberId' }, 'Member to appoint'),
        candidates.length
          ? el('select', { id: 'f_targetMemberId', name: 'targetMemberId', required: 'required' }, el('option', { value: '' }, 'Choose...'), candidates.map(m => el('option', { value: m.id }, m.firstName + ' ' + m.lastName + ' (ID ' + m.id + ')')))
          : el('p', { class: 'msg err' }, 'No member can be appointed yet. Ask them to register, then approve them on the Members tab.'),
        ...field('Reason / authority (e.g. elected at AGM on ...)', 'reason', 'text', { required: 'required', minlength: '3' }),
        el('button', { class: 'primary', type: 'submit' }, 'Appoint'));
      form.addEventListener('submit', async e => {
        e.preventDefault(); clear(out);
        try {
          const r = await api('POST', '/offices/transfers', { office: form.elements.office.value, targetMemberId: Number(form.elements.targetMemberId.value), reason: val(form, 'reason') });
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
