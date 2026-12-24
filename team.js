/* CrewV Office: users page, access per section, and email notifications.
   Access rules shown here are enforced by the database (supabase/team-001-access-and-email.sql). */
(function () {
  'use strict';
  const C = window.CREWV; if (!C) return;
  const { A, esc, $ = s => document.querySelector(s) } = C;
  const SEC = () => ({ projects: A('المشاريع', 'Projects'), tasks: A('المهام', 'Tasks'), goals: A('الأهداف', 'Goals'), log: A('السجل', 'Log'), sales: A('المبيعات', 'Sales'), finance: A('المالية', 'Finance'), ci: A('الالتزام والفرص', 'Compliance') });
  const LV = () => ({ none: A('مخفي', 'Hidden'), view: A('يشاهد', 'View'), own: A('مهامه', 'Own'), edit: A('يعدّل', 'Edit'), manage: A('كامل', 'Full') });
  const PRE = {
    ops:     [() => A('تنفيذ', 'Operations'), { projects: 'edit', tasks: 'edit', goals: 'view', log: 'edit', sales: 'view', finance: 'none', ci: 'none' }],
    sales:   [() => A('مبيعات', 'Sales'), { projects: 'view', tasks: 'edit', goals: 'view', log: 'view', sales: 'edit', finance: 'none', ci: 'none' }],
    finance: [() => A('مالية', 'Finance'), { projects: 'view', tasks: 'edit', goals: 'view', log: 'view', sales: 'view', finance: 'edit', ci: 'read' }],
    own:     [() => A('مهامه فقط', 'Own tasks only'), { projects: 'view', tasks: 'own', goals: 'none', log: 'none', sales: 'none', finance: 'none', ci: 'none' }],
    full:    [() => A('كل الأقسام', 'Everything'), { projects: 'manage', tasks: 'manage', goals: 'manage', log: 'manage', sales: 'manage', finance: 'manage', ci: 'edit' }]
  };
  const KEYS = [...C.SECS, 'ci'];
  const CI2 = { read: 'view', edit: 'edit', manage: 'manage', none: 'none' }, CI3 = { view: 'read', edit: 'edit', manage: 'manage', none: 'none' };
  /* what a person holds now, section by section: same defaults as perms_of() and ci_level() in the database */
  function levels(p, acc) {
    const st = p.perms && typeof p.perms === 'object' ? p.perms : {}, o = {};
    for (const k of C.SECS) {
      let v = acc === 'admin' ? 'manage' : acc === 'none' ? 'none' : k in st ? (LV()[st[k]] ? st[k] : 'none') : acc === 'viewer' ? 'view' : 'manage';
      if (acc === 'viewer' && v !== 'none' || v === 'own' && k !== 'tasks') v = 'view';
      o[k] = v;
    }
    o.ci = acc === 'admin' ? 'manage' : acc === 'none' ? 'none' : acc === 'viewer' ? (['read', 'edit', 'manage'].includes(p.ci) ? 'view' : 'none') : p.ci ? CI2[p.ci] || 'none' : 'edit';
    return o;
  }
  const optsFor = k => k === 'tasks' ? ['none', 'view', 'own', 'edit', 'manage'] : ['none', 'view', 'edit', 'manage'];

  /* ---- section picker inside the person dialog ---- */
  function matrix(r, isNew) {
    const acc = r.access || 'none', now = isNew ? PRE.ops[1] : levels(r, acc === 'none' ? 'member' : acc), L = LV(), S = SEC();
    return `<fieldset class="pm" id="pm"${acc === 'admin' || acc === 'none' ? ' hidden' : ''}><legend>${A('ماذا يرى ويعدّل؟', 'What can they see and edit?')}</legend>
     <div class="pre" id="pmPre"><span class="sm mute">${A('قالب جاهز:', 'Start from:')}</span>${Object.entries(PRE).map(([k, [n]]) => `<button type="button" class="chip" data-pre="${k}">${n()}</button>`).join('')}</div>
     ${KEYS.map(k => `<div class="pmr" role="radiogroup" aria-label="${S[k]}"><b>${S[k]}</b><div class="seg">${optsFor(k).map(v => `<label><input type="radio" name="perm:${k}" value="${v}"${now[k] === v ? ' checked' : ''}><span>${L[v]}</span></label>`).join('')}</div></div>`).join('')}
     <p class="sm mute" style="margin:0">${A('«كامل» يعني تعديل وحذف. «مهامه» يعني يشاهد كل المهام ويعدّل المسندة له فقط. ميزانية المشروع جزء من بيانات المشروع نفسه. أسماء الفريق وبريدهم تظهر لكل من يدخل النظام.', '“Full” is edit and delete. “Own” sees all tasks and edits only those assigned to them. A project\'s budget is part of the project record. Team names and emails are visible to everyone who signs in.')}</p></fieldset>`;
  }
  function wire() {
    const fm = $('#dform'), sel = fm.querySelector('[name=access]'), pm = $('#pm'); if (!sel || !pm) return;
    const sync = () => {
      const v = sel.value; pm.hidden = v === 'admin' || v === 'none' || !v; $('#pmPre').hidden = v === 'viewer';
      pm.querySelectorAll('input').forEach(i => { i.disabled = v === 'viewer' && !['none', 'view'].includes(i.value); });
      if (v === 'viewer') KEYS.forEach(k => { const c = pm.querySelector(`[name="perm:${k}"]:checked`); if (c && c.disabled) pm.querySelector(`[name="perm:${k}"][value=view]`).checked = true; });
    };
    sel.addEventListener('change', sync); sync();
    pm.addEventListener('click', e => { const b = e.target.closest('[data-pre]'); if (!b) return; const p = PRE[b.dataset.pre][1]; KEYS.forEach(k => { pm.querySelector(`[name="perm:${k}"][value=${p[k]}]`).checked = true; }); });
  }
  function read(fm, out) {
    const pm = fm.querySelector('#pm'); if (!pm || !['member', 'viewer'].includes(out.access)) return {};
    const g = k => pm.querySelector(`[name="perm:${k}"]:checked`)?.value || 'none', perms = {};
    C.SECS.forEach(k => { perms[k] = g(k); });
    return { perms, ci: CI3[g('ci')] || 'none' };
  }
  function summary(p) {
    const acc = p.access; if (acc === 'none') return '<span class="mute sm">—</span>'; if (acc === 'admin') return `<span class="sm">${A('كل شيء', 'Everything')}</span>`;
    const l = levels(p, acc), S = SEC(), L = LV(), by = {}; KEYS.forEach(k => (by[l[k]] = by[l[k]] || []).push(S[k]));
    return `<span class="ps">${['manage', 'edit', 'own', 'view', 'none'].filter(v => by[v]).map(v => `<span><i>${L[v]}:</i> ${v !== 'none' && by[v].length === KEYS.length ? A('كل الأقسام', 'all sections') : by[v].join(A('، ', ', '))}</span>`).join('')}</span>`;
  }

  /* ---- email settings (admins) ---- */
  let MAIL = null, LOG = null, at = 0, loading = false;
  async function load(force) {
    if (!C.TEAMDB || !C.isAdmin() || loading || (!force && Date.now() - at < 30000)) return;
    loading = true;
    try {
      const [m, l] = await Promise.all([C.sb.rpc('mail_status'), C.sb.from('access_log').select('at,actor,person_name,before,after').order('id', { ascending: false }).limit(8)]);
      at = Date.now(); if (!m.error) MAIL = m.data; if (!l.error) LOG = l.data; if (location.hash === '#users') C.soft();
    } catch (e) { at = Date.now(); } finally { loading = false; }
  }
  const ready = () => !!(MAIL && MAIL.has_key && MAIL.from_email && MAIL.net && MAIL.cron);
  const ERR = e => { const m = e.message || ''; return /bad key/.test(m) ? A('مفتاح Resend يبدأ بـ re_', 'A Resend key starts with re_') : /bad from/.test(m) ? A('بريد المرسل غير صحيح', 'The sender address is not valid') : /bad app/.test(m) ? A('رابط النظام غير صحيح', 'The app link is not valid') : /not ready/.test(m) ? A('أكمل المفتاح وبريد المرسل أولًا', 'Add the key and sender address first') : /already sent/.test(m) ? A('أُرسلت له دعوة قبل دقائق', 'An invite was sent a few minutes ago') : /no access/.test(m) ? A('أضف بريده وصلاحيته أولًا', 'Add their email and role first') : /too many/.test(m) ? A('تجارب كثيرة، انتظر قليلًا', 'Too many tests, wait a little') : C.saveErr(e); };
  const KIND = () => ({ updates: A('إشعار', 'Update'), digest: A('ملخص الصباح', 'Morning summary'), invite: A('دعوة', 'Invite'), test: A('تجربة', 'Test') });
  const MST = () => ({ queued: A('بانتظار الإرسال', 'Waiting'), sending: A('جارٍ الإرسال', 'Sending'), sent: A('أُرسل', 'Sent'), failed: A('فشل', 'Failed') });
  function mailCard() {
    if (!MAIL) return `<section class="card" aria-busy="true"><h2>${A('إشعارات الإيميل', 'Email notifications')}</h2><div class="skel" style="height:18px;margin-top:12px;width:60%"></div></section>`;
    const miss = [!MAIL.net && A('فعّل إضافة pg_net من Supabase ← Database ← Extensions', 'Enable pg_net in Supabase → Database → Extensions'), !MAIL.cron && A('فعّل إضافة pg_cron من نفس الصفحة، ثم اضغط «إعداد الإيميل» واحفظ', 'Enable pg_cron on the same page, then open Email setup and save'), !MAIL.has_key && A('أضف مفتاح Resend', 'Add the Resend key'), !MAIL.from_email && A('أضف بريد المرسل', 'Add the sender address')].filter(Boolean);
    const on = MAIL.enabled && !miss.length, K = KIND(), M = MST();
    return `<section class="card"><div class="head" style="margin-bottom:8px"><div><h2>${A('إشعارات الإيميل', 'Email notifications')}</h2><p class="sm mute" style="margin:4px 0 0">${on ? A('تعمل. توصل للفريق من ', 'On. Sent to the team from ') + `<bdi dir="ltr">${esc(MAIL.from_email)}</bdi>` : miss.length ? A('غير مكتملة', 'Setup not finished') : A('متوقفة. فعّلها من «إعداد الإيميل».', 'Off. Turn them on in Email setup.')}</p></div>
     <span style="display:flex;gap:8px;flex-wrap:wrap">${ready() ? `<button type="button" data-team="test">${A('إرسال تجربة لي', 'Send me a test')}</button>` : ''}<button type="button" class="${on ? '' : 'pri'}" data-team="setup">${A('إعداد الإيميل', 'Email setup')}</button></span></div>
     ${miss.length ? `<ol class="sm" style="margin:8px 0 0;padding-inline-start:1.4em">${miss.map(x => `<li>${x}</li>`).join('')}</ol>` : ''}
     ${MAIL.recent.length ? `<h3 style="margin:14px 0 4px">${A('آخر الرسائل', 'Recent emails')}</h3><ul class="list">${MAIL.recent.slice(0, 8).map(x => `<li><span class="grow sm"><b>${esc(x.subject)}</b><br><span class="mute">${K[x.kind] || esc(x.kind)} · <bdi dir="ltr">${esc(x.to)}</bdi> · ${esc(C.ago(x.at))}</span>${x.error && x.status !== 'sent' ? `<br><bdi dir="ltr" class="late">${esc(x.error)}</bdi>` : ''}</span><span class="sm ${x.status === 'failed' ? 'late' : 'mute'}">${M[x.status]}</span></li>`).join('')}</ul>` : ''}</section>`;
  }
  function setup() {
    if (!MAIL) return; const m = MAIL;
    $('#dform').innerHTML = `<h2>${A('إعداد الإيميل', 'Email setup')}</h2>
     <label>${A('اسم المرسل', 'Sender name')}<input name="from_name" value="${esc(m.from_name)}" autocomplete="off"></label>
     <label>${A('بريد المرسل (من نطاق موثّق في Resend)', 'Sender address (on a domain verified in Resend)')}<input name="from_email" type="email" dir="ltr" value="${esc(m.from_email || '')}" placeholder="team@example.com" autocomplete="off"></label>
     <label>${A('مفتاح Resend', 'Resend key')}<input name="key" type="password" dir="ltr" autocomplete="off" placeholder="${m.has_key ? A('محفوظ. اكتب مفتاحًا جديدًا لاستبداله', 'Saved. Enter a new one to replace it') : 're_…'}"></label>
     <label>${A('رابط النظام في الرسائل', 'App link used in emails')}<input name="app_url" type="url" dir="ltr" value="${esc(m.app_url)}" required></label>
     <label class="tgl"><input type="checkbox" name="enabled"${m.enabled ? ' checked' : ''}><span>${A('إرسال الإشعارات للفريق', 'Send notifications to the team')}<small>${A('عند الإيقاف لا يُرسل إلا الدعوات والتجربة.', 'When off, only invites and tests are sent.')}</small></span></label>
     <p class="sm mute" style="margin:0">${A('المفتاح يُحفظ مشفّرًا في Supabase Vault ولا يظهر مرة ثانية هنا. استخدم مفتاح «Sending access» فقط.', 'The key is stored encrypted in Supabase Vault and is never shown here again. Use a “Sending access” key only.')}</p><p class="err" id="tErr" role="alert" hidden></p>
     <div class="bar" style="justify-content:flex-end;margin:0"><button value="cancel" formnovalidate>${A('إلغاء', 'Cancel')}</button><button class="pri" value="ok">${A('حفظ', 'Save')}</button></div>`;
    $('#dform').dataset.c = 'team:setup'; C.showDlg();
  }

  /* ---- each person's own email choices ---- */
  const PREFS = () => [['assigned', A('مهمة أُسندت لي أو تغيّر موعدها', 'A task is assigned to me or its date changes')], ['mention', A('أحد أشار إليّ في تعليق', 'Someone mentions me in a comment')], ['comment', A('تعليق جديد على مهمتي أو نقاش شاركت فيه', 'A new comment on my task or a discussion I joined')], ['unblocked', A('مهمة كنت أنتظرها اكتملت', 'A task I was waiting on is done')], ['compliance', A('تنبيهات الالتزام والفرص المسندة لي', 'Compliance and opportunity alerts assigned to me')], ['digest', A('ملخص الصباح', 'Morning summary'), A('الأحد إلى الخميس 8 صباحًا بتوقيت الرياض، إذا عندك مهام مستحقة.', 'Sunday to Thursday at 8 AM Riyadh time, when you have tasks due.')]];
  async function prefs() {
    if (!C.TEAMDB) return; const { data, error } = await C.sb.rpc('my_mail_prefs'); if (error) return C.toast(ERR(error)); if ($('#dlg').open) return;
    $('#dform').innerHTML = `<h2>${A('إشعارات الإيميل', 'Email notifications')}</h2><p class="sm mute" style="margin:0">${A('توصلك على ', 'Sent to ')}<bdi dir="ltr">${esc(data.email)}</bdi>${data.active ? '' : A('. الإرسال متوقف الآن من مدير النظام، واختياراتك تُحفظ.', '. An admin has email turned off for now; your choices are kept.')}</p>
     <div>${PREFS().map(([k, l, h]) => `<label class="tgl"><input type="checkbox" name="${k}"${data.prefs[k] ? ' checked' : ''}><span>${l}${h ? `<small>${h}</small>` : ''}</span></label>`).join('')}</div><p class="err" id="tErr" role="alert" hidden></p>
     <div class="bar" style="justify-content:flex-end;margin:0"><button value="cancel" formnovalidate>${A('إلغاء', 'Cancel')}</button><button class="pri" value="ok">${A('حفظ', 'Save')}</button></div>`;
    $('#dform').dataset.c = 'team:prefs'; C.showDlg();
  }
  $('#dform').addEventListener('submit', async e => {
    const fm = e.target, c = fm.dataset.c; if (e.submitter?.value !== 'ok' || !String(c).startsWith('team:')) return; e.preventDefault(); if (fm.dataset.busy) return;
    fm.dataset.busy = '1'; const btn = e.submitter; btn.disabled = true; let r;
    try {
      if (c === 'team:setup') { r = await C.sb.rpc('mail_save', { p_enabled: fm.enabled.checked, p_from_name: fm.from_name.value, p_from_email: fm.from_email.value, p_app_url: fm.app_url.value, p_key: fm.key.value.trim() || null }); if (!r.error) { MAIL = r.data; at = Date.now(); } }
      else r = await C.sb.rpc('my_mail_prefs', { p_set: Object.fromEntries(PREFS().map(([k]) => [k, fm[k].checked])) });
    } catch (x) { r = { error: x }; }
    delete fm.dataset.busy; btn.disabled = false;
    if (r.error) { const p = $('#tErr'); if (p) { p.textContent = ERR(r.error); p.hidden = false; } return; }
    $('#dlg').close(); C.toast(A('تم الحفظ', 'Saved')); C.render();
  });
  async function invite(id) { const { error } = await C.sb.rpc('mail_invite', { p_person: id, p_lang: C.LANG }); C.toast(error ? ERR(error) : A('الدعوة في الطريق، توصل خلال دقيقتين', 'Invite on its way, it arrives within two minutes')); if (!error) setTimeout(() => load(true), 1500); }
  function added(id) { if (ready() && C.accessOf(C.D.people[id]) !== 'none') C.toast(A('تمت الإضافة', 'Added'), { label: A('إرسال الدعوة', 'Send invite'), fn: () => invite(id) }); }

  /* ---- users page ---- */
  function logLine(x) {
    const b = x.before || {}, a = x.after || {}, S = SEC(), L = LV(), out = [];
    const role = v => C.lblOf('access', v.email ? v.access || 'member' : 'none');
    if (!x.before) out.push(A('أُضيف', 'added') + ` (${role(a)})`); else if (!x.after) out.push(A('حُذف', 'removed'));
    else {
      if ((b.email || '') !== (a.email || '')) out.push(A('تغيّر البريد', 'email changed'));
      if (role(a) !== role(b)) out.push(`${role(b)} ${A('←', '→')} ${role(a)}`);
      if (a.access !== 'admin' && role(a) === role(b)) { const acc = a.access || 'member', lb = levels(b, acc), la = levels(a, acc); KEYS.filter(k => la[k] !== lb[k]).forEach(k => out.push(`${S[k]}: ${L[lb[k]]} ${A('←', '→')} ${L[la[k]]}`)); }
    }
    return out.length ? `<li><span class="grow sm"><b>${esc(x.person_name || '?')}</b> · ${esc(out.join(A('، ', ', ')))}<br><span class="mute">${A('بواسطة', 'by')} <bdi dir="ltr">${esc(x.actor || '')}</bdi> · ${esc(C.ago(x.at))}</span></span></li>` : '';
  }
  C.V.users = () => {
    if (!C.isAdmin()) return C.V.home(); load();
    const ACC = C.ACCTS, ps = C.people().map(p => ({ ...p, access: C.accessOf(p) })), acc = e => ACC && e ? ACC.find(a => a.email === String(e).toLowerCase()) : null, db = C.TEAMDB;
    const st = p => {
      if (!p.email || p.access === 'none') return `<span class="mute sm">${A('بدون دخول', 'No access')}</span>`; if (!ACC) return '<span class="mute sm">—</span>'; const a = acc(p.email);
      return a ? (a.confirmed ? `<span class="sm" style="color:var(--ok)">✓ ${A('مفعّل', 'Active')}</span>${a.last_sign_in ? `<div class="t-out">${A('آخر دخول', 'Last sign-in')} <bdi dir="ltr">${esc(a.last_sign_in.slice(0, 10))}</bdi></div>` : ''}` : `<span class="sm" style="color:#9a4b0b">${A('بانتظار تأكيد البريد', 'Waiting for email confirmation')}</span>`) : `<span class="sm mute">${A('لم يسجّل بعد', 'Not signed up yet')}</span>`;
    };
    const cols = [['name', A('الاسم', 'Name'), 'r', p => `<b>${esc(p.name)}</b>${p.role ? `<div class="t-out">${esc(p.role)}</div>` : ''}`], ['email', A('البريد الإلكتروني', 'Email'), 'e'],
      ['access', A('الصلاحية', 'Role'), 'r', p => C.isOwner(p) ? `${C.roleTag('admin')} <span class="sm mute">${A('مالك النظام', 'Owner')}</span>` : C.cellH('people', p, ['access', A('الصلاحية', 'Role'), 's', 'access'])],
      ...(db ? [['perms', A('الأقسام', 'Sections'), 'r', summary]] : []), ['st', A('حالة الحساب', 'Account status'), 'r', st]];
    const act = p => `<span style="display:flex;gap:6px;flex-wrap:wrap">${ready() && !C.isOwner(p) && p.email && p.access !== 'none' && ACC && !acc(p.email)?.confirmed ? `<button type="button" data-team="invite" data-i="${esc(p.id)}">${A('إرسال دعوة', 'Send invite')}</button>` : ''}<button type="button" data-edit="people" data-i="${esc(p.id)}">${db && !C.isOwner(p) ? A('الصلاحيات', 'Access') : A('تعديل', 'Edit')}</button></span>`;
    const H = { admin: A('كل الأقسام، ويضيف المستخدمين ويحدد صلاحياتهم.', 'Every section, and manages users and their access.'), member: db ? A('يرى ويعدّل الأقسام التي تحددها له من زر «الصلاحيات».', 'Sees and edits the sections you choose with the Access button.') : A('يضيف ويعدّل كل الأقسام.', 'Adds and edits in every section.'), viewer: db ? A('يقرأ فقط، في الأقسام التي تحددها له.', 'Reads only, in the sections you choose.') : A('يشاهد فقط بدون أي تعديل.', 'Can view only, no edits.'), none: A('لا يستطيع الدخول للنظام.', 'Cannot sign in.') };
    const hist = (LOG || []).map(logLine).join('');
    return `<div class="band"><div class="wrap">${C.head(A('المستخدمون والصلاحيات', 'Users & access'), A('أضف أعضاء الفريق وحدد ما يراه ويعدّله كل واحد.', 'Add team members and choose what each one sees and edits.'), `<button type="button" class="pri" data-new="people">+ ${A('مستخدم جديد', 'New user')}</button><button type="button" data-invite>${A('نسخ رسالة الدعوة', 'Copy invite message')}</button>`)}
     ${db ? '' : `<div class="note" style="margin-bottom:14px">${A('<b>خطوة باقية:</b> شغّل ملف <bdi dir="ltr">team-001-access-and-email.sql</bdi> في Supabase ثم حدّث الصفحة، لتظهر صلاحيات الأقسام وإشعارات الإيميل.', '<b>One step left:</b> run <bdi dir="ltr">team-001-access-and-email.sql</bdi> in Supabase and reload to get section access and email notifications.')}</div>`}
     <section style="margin-top:0">${C.T('people', cols, ps, act, A('لا مستخدمين بعد.', 'No users yet.'))}</section>
     ${db ? mailCard() : ''}
     <section class="grid2 fit"><div class="card"><h2 style="margin-bottom:8px">${A('الأدوار', 'Roles')}</h2><ul class="list">${C.OPT.access.map(a => `<li><span style="width:7em">${C.roleTag(a)}</span><span class="grow sm">${H[a]}</span></li>`).join('')}</ul></div>
     ${hist ? `<div class="card"><h2 style="margin-bottom:8px">${A('آخر تغييرات الصلاحيات', 'Recent access changes')}</h2><ul class="list">${hist}</ul></div>` : ''}</section></div></div>`;
  };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-team]'); if (!b) return; const k = b.dataset.team;
    if (k === 'setup') return setup();
    b.disabled = true;
    if (k === 'invite') await invite(b.dataset.i);
    if (k === 'test') { const { error } = await C.sb.rpc('mail_test'); C.toast(error ? ERR(error) : A('التجربة في الطريق لبريدك', 'Test on its way to your inbox')); await load(true); }
    b.disabled = false;
  });
  window.TEAM = { matrix, wire, read, added, prefs, reset() { MAIL = LOG = null; at = 0; }, hash() { if (location.hash !== '#mail' || C.mode !== 'cloud') return; history.replaceState(null, '', '#' + (C.UI.me ? 'today' : 'home')); C.render(); prefs(); } };
})();
