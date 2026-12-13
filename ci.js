/* CrewV Office · Corporate Intelligence V1.0
   Compliance Center, Document Vault, Governance, Opportunity Center, Guardian & Radar.
   All rules (dates, eligibility, scores, health) run in the database; this file shows them and sends edits. */
(function () {
  'use strict';
  const C = window.CREWV, LIB = window.CILIB;
  if (!C || !LIB) return;
  const { A, esc, fmt, toast } = C;
  const $ = s => document.querySelector(s);

  /* ------------------------------------------------------------------ state */
  const TABLES = {
    obl: ['compliance_obligations', 'id'], docs: ['corporate_documents', 'id'], vers: ['document_versions', 'uploaded_at'],
    links: ['document_links', 'created_at'], occ: ['compliance_occurrences', 'due_date'], pay: ['compliance_payments', 'created_at'],
    ver: ['compliance_verifications', 'verified_at'], prof: ['corporate_profiles', 'id'], res: ['corporate_resolutions', 'id'],
    src: ['opportunity_sources', 'id'], opp: ['opportunities', 'id'], req: ['opportunity_requirements', 'sort'],
    apps: ['opportunity_applications', 'created_at'], ben: ['opportunity_benefits', 'created_at'], cfg: ['agent_configs', 'id'],
    runs: ['agent_runs', 'started_at'], finds: ['agent_findings', 'created_at'], rq: ['review_queue', 'created_at'],
    ntf: ['notifications', 'created_at'], rules: ['compliance_rules', 'id'], ents: ['government_entities', 'id'],
    hist: ['corporate_profile_history', 'changed_at'], snaps: ['source_snapshots', 'requested_at']
  };
  const DESC = new Set(['runs', 'finds', 'rq', 'ntf', 'hist', 'snaps', 'vers', 'ver', 'pay', 'ben', 'apps']);
  const LIMIT = { runs: 200, finds: 500, hist: 300, snaps: 300, ntf: 500, rq: 500 };
  const T = Object.fromEntries(Object.keys(TABLES).map(k => [k, []]));
  const CI = window.CI = { level: null, T, dash: null, loaded: false, missing: false };
  let chan = null, reloadT = null;
  const can = need => !!CI.level && ['read', 'edit', 'manage'].indexOf(CI.level) >= ['read', 'edit', 'manage'].indexOf(need);
  const byId = (k, id) => T[k].find(x => x.id === id);

  async function load(keys) {
    const sb = C.sb;
    const ks = keys || Object.keys(TABLES);
    const res = await Promise.all(ks.map(k => {
      const [t, o] = TABLES[k];
      let q = sb.from(t).select('*').order(o, { ascending: !DESC.has(k) });
      return q.limit(LIMIT[k] || 2000);
    }));
    res.forEach((r, i) => { if (r.error) throw r.error; T[ks[i]] = r.data || []; });
    const d = await sb.rpc('ci_dashboard'); if (!d.error) CI.dash = d.data;
  }
  CI.boot = async function () {
    const sb = C.sb; if (!sb) return;
    const r = await sb.rpc('ci_level');
    if (r.error) { CI.level = null; CI.missing = /ci_level|PGRST202|function/i.test((r.error.message || '') + (r.error.code || '')); return; }
    CI.level = r.data || null; CI.missing = false;
    if (!CI.level) return;
    await load(); CI.loaded = true; listen();
  };
  CI.reset = function () { CI.level = null; CI.loaded = false; for (const k in T) T[k] = []; CI.dash = null; if (chan && C.sb) { C.sb.removeChannel(chan); chan = null; } };
  function listen() {
    if (chan) C.sb.removeChannel(chan);
    chan = C.sb.channel('crewv-ci');
    for (const t of ['compliance_obligations', 'opportunities', 'notifications', 'review_queue', 'corporate_documents', 'agent_runs', 'corporate_resolutions'])
      chan.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => { clearTimeout(reloadT); reloadT = setTimeout(() => load().then(C.soft).catch(() => {}), 700); });
    chan.subscribe();
  }
  async function refresh(keys) { try { await load(keys); } catch (e) { toast(A('تعذّر التحديث: ', 'Could not refresh: ') + e.message); } C.render(); }
  async function run(p, okMsg, keys) {
    C.toast(A('يحفظ…', 'Saving…'));
    let r; try { r = await p; } catch (e) { r = { error: e }; }
    if (r && r.error) { toast(A('تعذّر الحفظ: ', 'Could not save: ') + errText(r.error)); await refresh(keys); return null; }
    if (okMsg) toast(okMsg);
    await refresh(keys);
    return r ? (r.data == null ? true : r.data) : true;
  }
  const errText = e => { const m = String(e && (e.message || e) || ''); return /42501|permission|Not allowed|row-level/i.test(m + (e && e.code)) ? A('ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.') + ' (' + m + ')' : m; };

  /* --------------------------------------------------------------- labels */
  const E = {
    applicability: { applicable: ['منطبق', 'Applicable', 'b'], conditional: ['مشروط', 'Conditional', 'o'], not_applicable: ['غير منطبق', 'Not applicable', 'g'], unknown: ['غير معروف', 'Unknown', 'g'] },
    execution_status: { done: ['منفّذ', 'Done', 'ok'], current: ['ساري', 'Current', 'ok'], in_progress: ['قيد التنفيذ', 'In progress', 'b'], not_started: ['لم يبدأ', 'Not started', 'o'], unknown: ['غير معروف', 'Unknown', 'g'] },
    document_status: { valid: ['ساري', 'Valid', 'ok'], expired: ['منتهٍ', 'Expired', 'r'], missing: ['ناقص', 'Missing', 'o'], not_required: ['غير مطلوب', 'Not required', 'g'], unknown: ['غير معروف', 'Unknown', 'g'] },
    verification_status: { verified: ['موثّق', 'Verified', 'ok'], pending_verification: ['بانتظار التحقق', 'Pending verification', 'o'], unverified: ['غير متحقق', 'Unverified', 'o'], disputed: ['محل خلاف', 'Disputed', 'r'] },
    payment_status: { paid: ['مدفوع', 'Paid', 'ok'], unpaid: ['غير مدفوع', 'Unpaid', 'o'], exempt: ['معفى', 'Exempt', 'ok'], not_required: ['لا رسوم', 'No fee', 'g'], unknown: ['غير معروف', 'Unknown', 'g'] },
    obligation_type: { license: ['رخصة', 'License'], subscription: ['اشتراك', 'Subscription'], certificate: ['شهادة', 'Certificate'], annual_confirmation: ['تأكيد سنوي', 'Annual confirmation'], periodic_filing: ['إقرار دوري', 'Periodic filing'], fee_payment: ['سداد رسوم', 'Fee payment'], document_filing: ['إيداع مستند', 'Document filing'], legal_procedure: ['إجراء قانوني', 'Legal procedure'], ongoing: ['التزام مستمر', 'Ongoing'], event_driven: ['مرتبط بحدث', 'Event driven'], conditional: ['مشروط بانطباق متطلبات', 'Conditional'] },
    frequency: { once: ['مرة واحدة', 'Once'], monthly: ['شهري', 'Monthly'], quarterly: ['ربع سنوي', 'Quarterly'], annual: ['سنوي', 'Annual'], fiscal_year_end: ['نهاية السنة المالية', 'Fiscal year end'], event: ['عند حدث', 'On event'], continuous: ['مستمر', 'Continuous'] },
    calendar: { gregorian: ['ميلادي', 'Gregorian'], hijri: ['هجري (أم القرى)', 'Hijri (Umm al-Qura)'] },
    severity: { critical: ['حرج', 'Critical', 'r'], high: ['مرتفع', 'High', 'o'], medium: ['متوسط', 'Medium', 'b'], low: ['منخفض', 'Low', 'g'], info: ['معلومة', 'Info', 'g'] },
    doc_status: { record_only: ['سجل فقط، لم يُرفع', 'Record only, not uploaded', 'g'], uploaded: ['مرفوع، بانتظار التحقق', 'Uploaded, not verified', 'b'], verified: ['موثّق', 'Verified', 'ok'], archived: ['مؤرشف', 'Archived', 'g'] },
    category: { commercial_registration: ['سجل تجاري', 'Commercial registration'], articles_of_association: ['نظام أساس', 'Articles of association'], gosi_certificate: ['شهادة تأمينات', 'GOSI certificate'], zatca_certificate: ['شهادة زاتكا', 'ZATCA certificate'], vat_certificate: ['شهادة ضريبة القيمة المضافة', 'VAT certificate'], zakat_certificate: ['شهادة زكاة', 'Zakat certificate'], national_address: ['عنوان وطني', 'National address'], chamber: ['غرفة تجارية', 'Chamber'], bank: ['بنكي', 'Bank'], license: ['رخصة', 'License'], resolution: ['قرار', 'Resolution'], contract: ['عقد', 'Contract'], financial: ['مالي', 'Financial'], trademark: ['علامة تجارية', 'Trademark'], other: ['أخرى', 'Other'] },
    res_kind: { owner: ['قرارات مالك رأس المال', 'Capital owner resolutions'], executive: ['قرارات الإدارة التنفيذية', 'Executive decisions'], founders_minutes: ['محاضر اجتماعات المؤسسين', 'Founders meeting minutes'], operational: ['قرارات تشغيلية', 'Operational decisions'] },
    approval_status: { draft: ['مسودة', 'Draft', 'g'], pending_signature: ['بانتظار التوقيع', 'Awaiting signature', 'o'], approved: ['معتمد', 'Approved', 'ok'], revoked: ['ملغى', 'Revoked', 'r'], superseded: ['مستبدل', 'Superseded', 'g'] },
    category_opp: { grant: ['منحة مالية', 'Grant'], hiring_support: ['دعم توظيف', 'Hiring support'], fee_refund: ['استرداد رسوم', 'Fee refund'], gov_exemption: ['إعفاء حكومي', 'Government exemption'], accelerator: ['مسرعة / حاضنة', 'Accelerator / incubator'], rnd: ['بحث وتطوير', 'R&D'], repayable_finance: ['تمويل مسترد', 'Repayable finance'], equity: ['استثمار مقابل ملكية', 'Equity investment'], guarantee: ['ضمان تمويلي', 'Finance guarantee'], cloud_credits: ['أرصدة سحابية', 'Cloud credits'], tech_discount: ['خصومات تقنية', 'Tech discounts'], gov_procurement: ['تأهيل للمشتريات الحكومية', 'Government procurement'], partnership: ['فرصة تجارية / شراكة', 'Business / partnership'] },
    benefit_type: { cash: ['نقدي', 'Cash'], loan: ['قرض', 'Loan'], equity: ['ملكية', 'Equity'], guarantee: ['ضمان', 'Guarantee'], credits: ['أرصدة', 'Credits'], discount: ['خصم', 'Discount'], exemption: ['إعفاء', 'Exemption'], refund: ['استرداد', 'Refund'], non_financial: ['غير مالي', 'Non-financial'] },
    stage: { discovered: ['مرصودة', 'Discovered', 'g'], under_review: ['قيد المراجعة', 'Under review', 'b'], eligibility_assessment: ['تقييم الأهلية', 'Eligibility assessment', 'b'], eligible: ['مؤهلة', 'Eligible', 'ok'], preparing_application: ['تجهيز الطلب', 'Preparing application', 'b'], submitted: ['مقدَّم', 'Submitted', 'b'], under_evaluation: ['قيد التقييم', 'Under evaluation', 'b'], approved: ['معتمد', 'Approved', 'ok'], benefit_received: ['استُلمت الفائدة', 'Benefit received', 'ok'], closed: ['مغلقة', 'Closed', 'g'], not_eligible: ['غير مؤهلة', 'Not eligible', 'r'], missing_requirements: ['متطلبات ناقصة', 'Missing requirements', 'o'], upcoming: ['قادمة', 'Upcoming', 'g'], expired: ['منتهية', 'Expired', 'g'], rejected: ['مرفوضة', 'Rejected', 'r'], withdrawn: ['مسحوبة', 'Withdrawn', 'g'] },
    eligibility_status: { eligible: ['مؤهلة', 'Eligible', 'ok'], missing_requirements: ['متطلبات ناقصة', 'Missing requirements', 'o'], needs_verification: ['تحتاج تحققًا', 'Needs verification', 'o'], not_eligible: ['غير مؤهلة', 'Not eligible', 'r'], unknown: ['غير معروفة', 'Unknown', 'g'] },
    result: { met: ['مستوفى', 'Met', 'ok'], not_met: ['غير مستوفى', 'Not met', 'r'], unknown: ['غير معروف', 'Unknown', 'g'], needs_verification: ['يحتاج تحققًا', 'Needs verification', 'o'] },
    effort: { low: ['منخفض', 'Low'], medium: ['متوسط', 'Medium'], high: ['مرتفع', 'High'] },
    run_status: { running: ['يعمل', 'Running', 'b'], success: ['مكتمل', 'Complete', 'ok'], partial: ['جزئي', 'Partial', 'o'], failed: ['فشل', 'Failed', 'r'] },
    src_status: { active: ['يعمل', 'Healthy', 'ok'], degraded: ['متعثر', 'Degraded', 'o'], failing: ['فاشل', 'Failing', 'r'], not_configured: ['غير مفعّل', 'Not connected', 'g'], paused: ['موقوف', 'Paused', 'g'] },
    access_method: { manual: ['يدوي', 'Manual'], http_monitor: ['مراقبة الصفحة', 'Page monitor'], rss: ['RSS', 'RSS'], api: ['API', 'API'], agent_import: ['استيراد تقارير الوكيل', 'Agent report import'] },
    watch_for: { opportunities: ['الفرص', 'Opportunities'], compliance: ['الالتزام', 'Compliance'], both: ['الاثنان', 'Both'] },
    benefit_kind: { approved_support: ['دعم معتمد (لم يُستلم)', 'Approved support (not received)'], received_support: ['دعم مستلم', 'Support received'], fee_refund: ['رسوم مستردة', 'Fees refunded'], realized_saving: ['توفير محقق', 'Realized saving'], credits_granted: ['أرصدة تقنية ممنوحة', 'Tech credits granted'], credits_used: ['أرصدة تقنية مستخدمة', 'Tech credits used'], loan: ['قرض', 'Loan'], equity_investment: ['استثمار مقابل ملكية', 'Equity investment'], exemption: ['إعفاء', 'Exemption'] },
    pay_kind: { budgeted: ['مخصص تخطيطي', 'Budgeted'], actual: ['مدفوع فعليًا', 'Actual expense'], exemption: ['إعفاء', 'Exemption'] },
    level: { plan: ['تخطيط التكلفة (90 يومًا)', 'Plan cost (90 days)', 'g'], review: ['مراجعة المتطلبات (60 يومًا)', 'Review requirements (60 days)', 'b'], task: ['مهمة تنفيذ (30 يومًا)', 'Execution task (30 days)', 'b'], owner: ['تنبيه المسؤول (14 يومًا)', 'Owner alert (14 days)', 'o'], ceo: ['تصعيد للرئيس التنفيذي (7 أيام)', 'CEO escalation (7 days)', 'o'], critical: ['حرج (يوم واحد)', 'Critical (1 day)', 'r'], overdue: ['متأخر', 'Overdue', 'r'], closing: ['قرب الإغلاق', 'Closing soon', 'o'], info: ['معلومة', 'Info', 'g'] },
    rq_kind: { finding: ['ملاحظة وكيل', 'Agent finding'], overdue_assessment: ['تقييم تأخير', 'Overdue assessment'], reassess_applicability: ['إعادة تقييم الانطباق', 'Re-assess applicability'], status_change: ['تغيير حالة', 'Status change'], rule_change: ['تغيير قاعدة', 'Rule change'], extraction: ['بيانات مستخرجة', 'Extracted data'], opportunity: ['فرصة', 'Opportunity'], eligibility_change: ['تغير أهلية', 'Eligibility change'] },
    legal_form_code: { llc_single: ['ذات مسؤولية محدودة من شخص واحد', 'Single-person LLC'], llc: ['ذات مسؤولية محدودة', 'LLC'], jsc: ['مساهمة', 'Joint stock'], simplified_jsc: ['مساهمة مبسطة', 'Simplified JSC'], sole_proprietorship: ['مؤسسة فردية', 'Sole proprietorship'], branch: ['فرع', 'Branch'], other: ['أخرى', 'Other'] },
    cr_status: { active: ['نشط', 'Active', 'ok'], suspended: ['موقوف', 'Suspended', 'r'], expired: ['منتهٍ', 'Expired', 'r'], cancelled: ['مشطوب', 'Cancelled', 'r'] },
    bank_account_status: { not_opened: ['لم يُفتح', 'Not opened', 'o'], in_progress: ['قيد الفتح', 'In progress', 'b'], open: ['مفتوح', 'Open', 'ok'] },
    establishment_size: { micro: ['متناهية الصغر', 'Micro'], small: ['صغيرة', 'Small'], medium: ['متوسطة', 'Medium'], large: ['كبيرة', 'Large'] },
    product_stage: { idea: ['فكرة', 'Idea'], prototype: ['نموذج أولي', 'Prototype'], mvp: ['منتج أولي MVP', 'MVP'], beta: ['تجريبي', 'Beta'], launched: ['مطلق', 'Launched'], growth: ['نمو', 'Growth'] },
    op: { eq: ['يساوي', 'equals'], neq: ['لا يساوي', 'not equal'], in: ['ضمن', 'one of'], gte: ['≥', '≥'], lte: ['≤', '≤'], gt: ['>', '>'], lt: ['<', '<'], is_true: ['نعم', 'is yes'], is_false: ['لا', 'is no'], has_document: ['مستند متوفر', 'has document'] }
  };
  const lab = (g, v) => { const x = E[g] && E[g][v]; return x ? A(x[0], x[1]) : (v == null || v === '' ? '—' : String(v)); };
  const COLOR = { ok: 'var(--ok)', o: 'var(--muzna)', r: 'var(--bad)', g: '#9aa0a8', b: 'var(--suhail)' };
  const ICON = { ok: '✓', o: '!', r: '✕', g: '–', b: '•' };
  const chip = (g, v, extra) => { const x = E[g] && E[g][v]; const c = x && x[2] || 'g'; return `<span class="st st-${c}"><i aria-hidden="true">${ICON[c]}</i>${esc(lab(g, v))}${extra ? ' ' + extra : ''}</span>`; };
  const opts = g => Object.keys(E[g]).map(k => [k, lab(g, k)]);
  const money = n => n == null ? '—' : `<span class="num">${fmt(n)}</span>`;
  const sar = n => n == null ? A('غير محدد', 'Not set') : `${fmt(n)} ${A('ر.س', 'SAR')}`;
  const today = () => C.TODAY;
  const dl = s => s ? `<bdi dir="ltr" class="num">${esc(s)}</bdi>` : '—';
  const PN = id => id ? C.PN(id) : A('غير معين', 'Unassigned');
  const when = iso => iso ? new Date(iso).toLocaleString(C.locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const linkify = u => u && /^https?:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" dir="ltr">${esc(u.replace(/^https?:\/\//, '').slice(0, 48))}</a>` : '—';
  const nm = o => o ? (C.LANG === 'en' && o.name_en ? o.name_en : o.name_ar) : '';
  const nextDate = o => [o.statutory_due_date, o.doc_expiry_date].filter(Boolean).sort()[0] || null;
  const daysTo = d => LIB.days(today(), d);
  const dueTxt = d => { if (!d) return '—'; const n = daysTo(d); return `${dl(d)} <span class="sm ${n < 0 ? 'late' : n <= 30 ? 'soon' : 'mute'}">${n < 0 ? A(`متأخر ${-n} يوم`, `${-n}d late`) : n === 0 ? A('اليوم', 'today') : A(`بعد ${n} يوم`, `in ${n}d`)}</span>`; };
  const docExpiring = o => o.doc_expiry_date && o.document_status === 'valid' && daysTo(o.doc_expiry_date) <= 30;
  const tasksFor = ref => C.L('tasks').filter(t => t.ci_ref === ref);
  const docsFor = (type, id) => T.links.filter(l => l.target_type === type && l.target_id === id).map(l => byId('docs', l.document_id)).filter(Boolean);
  const pendingBadge = o => !o.dates_verified && (o.statutory_due_date || o.doc_expiry_date) ? `<span class="pv" title="${A('التاريخ غير مؤكد من المصدر الرسمي', 'Date not confirmed from the official source')}">${A('بانتظار التحقق', 'Pending verification')}</span>` : '';

  /* -------------------------------------------------------------- dialog form */
  let FORM = null;
  function form(title, fields, values, onSave, note) {
    const v = values || {};
    const f = fields.map(([k, l, t, o, extra]) => {
      const val = v[k]; const req = extra && extra.req ? ' required' : ''; const full = t === 'ta' || (extra && extra.full) ? ' style="grid-column:1/-1"' : '';
      let inp;
      if (t === 's' || t === 'b' || t === 'person' || t === 'sx') {
        let op = t === 'b' ? [['', A('غير معروف', 'Unknown')], ['true', A('نعم', 'Yes')], ['false', A('لا', 'No')]]
          : t === 'person' ? [['', A('غير معين', 'Unassigned')], ...C.people().map(p => [p.id, p.name])]
          : t === 'sx' ? o : [...(extra && extra.blank ? [['', '—']] : []), ...opts(o)];
        const cur = val === true ? 'true' : val === false ? 'false' : String(val ?? '');
        inp = `<select name="${k}" data-ft="${t}"${req}>${op.map(([x, l2]) => `<option value="${esc(x)}"${cur === x ? ' selected' : ''}>${esc(l2)}</option>`).join('')}</select>`;
      } else if (t === 'ta') inp = `<textarea name="${k}" rows="3" data-ft="ta"${req}>${esc(val ?? '')}</textarea>`;
      else if (t === 'h') inp = `<input name="${k}" data-ft="h" dir="ltr" placeholder="1448/09/01" value="${esc(val ?? '')}" data-hijri="${esc(extra && extra.to || '')}"><span class="sm mute" data-hout="${k}"></span>`;
      else inp = `<input name="${k}" data-ft="${t}" type="${t === 'd' ? 'date' : t === 'n' ? 'number' : t === 'url' ? 'url' : 'text'}"${t === 'n' ? ' step="any"' : ''}${t === 'url' || t === 'id' ? ' dir="ltr"' : ''}${t === 'id' ? ' pattern="[A-Z]{2,5}-[0-9A-Z\\-]{2,20}"' : ''} value="${esc(Array.isArray(val) ? val.join(', ') : (val ?? ''))}"${req}${extra && extra.ro ? ' readonly' : ''}>`;
      return `<label${full}>${l}${inp}</label>`;
    }).join('');
    $('#dform').innerHTML = `<h2>${title}</h2>${note ? `<p class="sm mute" style="margin:0">${note}</p>` : ''}<div class="f2">${f}</div><div class="bar" style="justify-content:flex-end;margin:0"><button value="cancel" formnovalidate>${A('إلغاء', 'Cancel')}</button><button class="pri" value="ok">${A('حفظ', 'Save')}</button></div>`;
    $('#dform').dataset.c = 'ci-form'; $('#dform').dataset.id = '';
    FORM = { fields, onSave };
    C.showDlg();
    $('#dform').querySelectorAll('[data-ft=h]').forEach(hijriHint);
  }
  function hijriHint(el) { const out = $(`[data-hout="${el.name}"]`); if (!out) return; const g = el.value.trim() ? LIB.fromHijri(el.value) : null; out.textContent = el.value.trim() ? (g ? A('يوافق ', '= ') + g + A(' (أم القرى)', ' (Umm al-Qura)') : A('تاريخ هجري غير صحيح', 'Invalid Hijri date')) : ''; }
  document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.ft === 'h') hijriHint(e.target); });
  $('#dform').addEventListener('submit', e => {
    const fm = e.target; if (fm.dataset.c !== 'ci-form' || e.submitter?.value !== 'ok' || !FORM) return;
    const out = {}; let bad = null;
    for (const [k, , t] of FORM.fields) {
      const el = fm.elements[k]; if (!el) continue; const raw = el.value.trim();
      out[k] = t === 'n' ? (raw === '' ? null : Number(raw)) : t === 'b' ? (raw === '' ? null : raw === 'true') : t === 'arr' ? (raw ? raw.split(/[,،]\s*/).map(x => x.trim()).filter(Boolean) : []) : raw === '' ? null : raw;
      if (t === 'url' && out[k] && !/^https:\/\//.test(out[k])) bad = A('الروابط يجب أن تبدأ بـ https://', 'Links must start with https://');
      if (t === 'h' && out[k] && !LIB.fromHijri(out[k])) bad = A('تاريخ هجري غير صحيح', 'Invalid Hijri date');
    }
    if (bad) { e.preventDefault(); toast(bad); return; }
    const f = FORM.onSave; FORM = null; fm.dataset.done = '1'; f(out);
  });

  /* -------------------------------------------------------------- layout bits */
  const sub = (base, tabs, cur) => (setTimeout(() => { const o = document.querySelector('.subnav .on'); if (o) o.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }), '') + `<div class="subnav" role="tablist">${tabs.map(([k, l, n]) => `<a role="tab" href="#${base}${k ? '/' + k : ''}" class="${cur === k ? 'on' : ''}" aria-selected="${cur === k}">${l}${n ? ` <span class="n num">${n}</span>` : ''}</a>`).join('')}</div>`;
  const route = () => { const p = location.hash.slice(1).split('/'); return { base: p[0], tab: p[1] || '', id: p[2] ? decodeURIComponent(p[2]) : null }; };
  const kpi = (v, l, cls, href) => `<${href ? `a href="${href}"` : 'div'} class="kv ${cls || ''}"><b>${v}</b><span>${l}</span></${href ? 'a' : 'div'}>`;
  const drawer = (title, body, closeHref, actions) => `<div class="dr-back" data-drclose="${esc(closeHref)}"></div><aside class="drawer" role="dialog" aria-modal="false" aria-label="${esc(title)}"><div class="dr-h"><h2>${esc(title)}</h2><span class="dr-a">${actions || ''}<a class="dr-x" href="${esc(closeHref)}" aria-label="${A('إغلاق', 'Close')}">✕</a></span></div><div class="dr-b">${body}</div></aside>`;
  const sect = (title, body, right) => `<section class="dsec"><div class="dsh"><h3>${title}</h3>${right || ''}</div>${body}</section>`;
  const kvs = rows => `<dl class="kvl">${rows.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v == null || v === '' ? '—' : v}</dd>`).join('')}</dl>`;
  const btn = (attrs, label, pri) => `<button type="button" ${attrs}${pri ? ' class="pri"' : ''}>${label}</button>`;
  const notReady = () => `<div class="band"><div class="wrap"><div class="card empty"><h1>${CI.missing ? A('البيانات المؤسسية غير مفعّلة بعد', 'Corporate data is not set up yet') : A('لا تملك صلاحية الوصول لهذا القسم', 'You do not have access to this section')}</h1><p class="mute">${CI.missing ? A('شغّل ملف الترقية ci-001 في Supabase ثم أعد تحميل الصفحة.', 'Run the ci-001 upgrade in Supabase, then reload.') : A('ليست لديك صلاحية الوصول للبيانات المؤسسية. اطلب من مدير النظام منحك الوصول.', 'You do not have access to corporate data. Ask an admin to grant it.')}</p></div></div></div>`;
  function viewToggle(key, modes) { const cur = UIv(key, modes[0][0]); return modes.map(([k, l]) => `<button type="button" class="chip ${cur === k ? 'on' : ''}" data-civ="${key}:${k}" aria-pressed="${cur === k}">${l}</button>`).join(''); }
  const VS = (() => { try { return JSON.parse(localStorage.getItem('crewv-ci-ui') || '{}'); } catch (e) { return {}; } })();
  const UIv = (k, d) => VS[k] ?? d;
  const setUIv = (k, v) => { VS[k] = v; try { localStorage.setItem('crewv-ci-ui', JSON.stringify(VS)); } catch (e) {} };

  /* =================================================================== COMPLIANCE */
  C.V.compliance = function () {
    if (!CI.level || !CI.loaded) return notReady();
    const r = route(); const tab = r.tab || 'overview';
    const pend = T.rq.filter(x => x.status === 'pending').length;
    const tabs = [['', A('نظرة عامة', 'Overview')], ['profile', A('الملف المؤسسي', 'Company profile')], ['obligations', A('سجل الالتزامات', 'Obligations'), T.obl.length],
      ['documents', A('المستندات الرسمية', 'Documents'), T.docs.length], ['calendar', A('تقويم الاستحقاقات', 'Calendar')], ['governance', A('الحوكمة والقرارات', 'Governance'), T.res.length],
      ['guardian', A('تقارير Guardian', 'Guardian'), pend || '']];
    const body = { overview: cOverview, profile: cProfile, obligations: cObligations, documents: cDocuments, calendar: cCalendar, governance: cGovernance, guardian: () => agentPage('guardian') }[tab] || cOverview;
    let dr = '';
    if (r.id && tab === 'obligations') dr = oblDrawer(r.id);
    if (r.id && tab === 'documents') dr = docDrawer(r.id);
    if (r.id && tab === 'governance') dr = resDrawer(r.id);
    return `<div class="band"><div class="wrap ci">${C.head(A('الرخص والالتزام', 'Compliance'), A('الالتزامات النظامية والمستندات والقرارات في مكان واحد. القواعد تحسب التواريخ والحالات، ولا يُعتمد شيء دون دليل.', 'Statutory obligations, documents and resolutions in one place. Rules compute dates and states; nothing counts without evidence.'),
      can('edit') ? btn('data-ci="run:guardian"', A('تشغيل Guardian الآن', 'Run Guardian now')) : '')}${sub('compliance', tabs, r.tab)}${body()}</div></div>${dr}`;
  };

  function cOverview() {
    const d = CI.dash && CI.dash.obligations || {}; const f = CI.dash && CI.dash.finance || {}; const g = CI.dash && CI.dash.agents && CI.dash.agents.guardian;
    const health = d.health == null ? '—' : d.health + '%';
    const actions = nextActions();
    return `<div class="health card"><div><span class="sm mute">${A('مؤشر الالتزام Compliance Health', 'Compliance Health')}</span><b class="num">${health}</b><div class="meter"><i style="width:${d.health || 0}%;--c:${(d.health || 0) >= 80 ? 'var(--ok)' : (d.health || 0) >= 50 ? 'var(--muzna)' : 'var(--bad)'}"></i></div>
      <p class="sm mute" style="margin:6px 0 0">${A(`${d.compliant_verified || 0} موثّق ومكتمل من ${(d.applicable || 0) + (d.unknown_applicability || 0)} منطبق أو مجهول الانطباق. المجهول لا يُحتسب ممتثلًا.`, `${d.compliant_verified || 0} verified and complete out of ${(d.applicable || 0) + (d.unknown_applicability || 0)} applicable or unknown. Unknown never counts as compliant.`)}</p></div>
      <div><span class="sm mute">${A('اكتمال البيانات', 'Data completeness')}</span><b class="num">${d.data_completeness == null ? '—' : d.data_completeness + '%'}</b><div class="meter"><i style="width:${d.data_completeness || 0}%;--c:var(--suhail)"></i></div><p class="sm mute" style="margin:6px 0 0">${A('مستقل عن نسبة الالتزام: يقيس هل حالات كل التزام معروفة ولها مسؤول.', 'Separate from compliance: whether each obligation\'s states are known and owned.')}</p></div></div>
     <div class="ns ci-ns">${kpi(d.total ?? '—', A('التزامات مسجلة', 'Obligations registered'), '', '#compliance/obligations')}${kpi(d.compliant_verified ?? '—', A('مكتملة وموثّقة', 'Complete and verified'), '', '#compliance/obligations')}${kpi(d.needs_review ?? '—', A('تحتاج مراجعة', 'Need review'), d.needs_review ? 'warn' : '', '#compliance/obligations')}
      ${kpi(d.documents_expired ?? '—', A('مستندات منتهية', 'Expired documents'), d.documents_expired ? 'bad' : '', '#compliance/obligations')}${kpi(d.overdue ?? '—', A('متأخرة', 'Overdue'), d.overdue ? 'bad' : '', '#compliance/calendar')}${kpi(d.critical_risks ?? '—', A('مخاطر حرجة', 'Critical risks'), d.critical_risks ? 'bad' : '', '#compliance/obligations')}
      ${kpi(`${d.due_7 ?? 0} · ${d.due_30 ?? 0} · ${d.due_90 ?? 0}`, A('تستحق خلال 7 · 30 · 90 يومًا', 'Due in 7 · 30 · 90 days'), '', '#compliance/calendar')}${kpi(f.expected_fees == null ? '—' : fmt(f.expected_fees), A('الرسوم المتوقعة (مخصصات) ر.س', 'Expected fees (budgeted) SAR'))}${kpi(f.paid_fees == null ? '—' : fmt(f.paid_fees), A('الرسوم المدفوعة فعليًا ر.س', 'Fees actually paid SAR'))}
      ${kpi(g ? esc(when(g.started_at)) : A('لم يعمل بعد', 'Never run'), A('آخر مراجعة Guardian', 'Last Guardian review'), '', '#compliance/guardian')}</div>
     ${d.pending_dates ? `<div class="note" style="margin-top:12px">${A(`${d.pending_dates} تواريخ نظامية مستنتجة ما زالت <b>بانتظار التحقق</b> من القواعد الرسمية. تظهر بعلامة «بانتظار التحقق».`, `${d.pending_dates} inferred statutory dates are still <b>pending verification</b> against official rules. They are marked “Pending verification”.`)}</div>` : ''}
     <section class="card"><div class="head" style="margin-bottom:4px"><h2>${A('الإجراءات التالية المطلوبة', 'Next actions')}</h2><span class="sm mute">${A('من التنبيهات والمراجعات والمهام المرتبطة', 'From alerts, reviews and linked tasks')}</span></div>
      <ul class="list">${actions.slice(0, 12).map(x => `<li><span class="when num ${x.late ? 'late' : ''}">${C.dshort(x.date)}</span><span class="grow"><a class="tl" href="${x.href}">${esc(x.title)}</a><br><span class="idc">${x.meta}</span></span>${x.chip || ''}</li>`).join('') || `<li class="mute">${A('لا إجراءات مستحقة الآن.', 'Nothing due right now.')}</li>`}</ul></section>`;
  }
  function nextActions() {
    const out = [];
    for (const n of T.ntf.filter(n => !n.resolved_at && n.obligation_id)) { const o = byId('obl', n.obligation_id); out.push({ date: n.due_date, late: n.level === 'overdue', title: C.LANG === 'en' ? n.title_en || n.title_ar : n.title_ar, href: `#compliance/obligations/${encodeURIComponent(n.obligation_id)}`, meta: `${esc(n.obligation_id)} · ${esc(PN(n.person_id || (o && o.owner_person)))}`, chip: chip('level', n.level) }); }
    for (const t of C.L('tasks').filter(t => t.ci_src === 'compliance' && t.status !== 'مكتملة')) out.push({ date: t.due, late: t.due && t.due < today(), title: t.title, href: `#task-${encodeURIComponent(t.id)}`, meta: `${esc(t.ci_ref)} · ${esc(PN(t.assignee))} · ${A('مهمة', 'Task')}` });
    if (can('manage')) for (const q of T.rq.filter(q => q.status === 'pending' && q.obligation_id)) out.push({ date: q.created_at.slice(0, 10), title: q.title, href: '#compliance/guardian', meta: esc(lab('rq_kind', q.kind)), chip: `<span class="st st-o"><i>!</i>${A('مراجعة', 'Review')}</span>` });
    return out.sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')));
  }

  /* ---- company profile */
  const ownerTxt = () => { const p = T.prof[0]; return p && p.owner_legal ? ` (${esc(p.owner_legal)})` : ''; };
  const PF = () => [
    ['brand_ar', A('العلامة التجارية (عربي)', 'Brand (Arabic)'), 't'], ['brand_en', A('العلامة التجارية (إنجليزي)', 'Brand (English)'), 't'], ['tagline', A('الشعار', 'Tagline'), 't'],
    ['legal_name_ar', A('الاسم القانوني العربي', 'Legal name (Arabic)'), 't', null, { full: 1 }], ['legal_name_en', A('الاسم القانوني الإنجليزي', 'Legal name (English)'), 't', null, { full: 1 }],
    ['unified_number', A('الرقم الوطني الموحد', 'Unified national number'), 't'], ['cr_issue_date', A('تاريخ إصدار السجل', 'CR issue date'), 'd'], ['cr_status', A('حالة السجل', 'CR status'), 's', 'cr_status', { blank: 1 }],
    ['legal_form', A('الشكل القانوني (كما في الوثيقة)', 'Legal form (as in the document)'), 't'], ['legal_form_code', A('الشكل القانوني (تصنيف)', 'Legal form (class)'), 's', 'legal_form_code', { blank: 1 }],
    ['owner_legal', A('المالك القانوني', 'Legal owner'), 't'], ['owner_legal_share', A('نسبة الملكية %', 'Ownership %'), 'n'], ['owner_is_saudi', A('الملكية سعودية؟', 'Saudi-owned?'), 'b'], ['ultimate_owners', A('الملكية النهائية (المستفيدون)', 'Ultimate owners'), 't'],
    ['hq_city', A('المركز الرئيسي', 'Head office'), 't'], ['national_address', A('العنوان الوطني التفصيلي', 'National address'), 't'], ['sector', A('القطاع', 'Sector'), 't'], ['activity_class', A('فئة النشاط', 'Activity class'), 't'],
    ['activity_codes', A('رموز النشاط التفصيلية (مفصولة بفواصل)', 'Detailed activity codes (comma separated)'), 'arr'],
    ['capital_sar', A('رأس المال ر.س', 'Capital SAR'), 'n'], ['shares_count', A('عدد الحصص', 'Shares'), 'n'], ['share_value_sar', A('قيمة الحصة', 'Share value'), 'n'],
    ['manager_name', A('المدير النظامي', 'Statutory manager'), 't'], ['ceo_person', A('الرئيس التنفيذي في النظام (يستلم التصعيد)', 'CEO in the system (gets escalations)'), 'person'], ['first_fy_end', A('نهاية السنة المالية الأولى', 'First fiscal year end'), 'd'],
    ['employees_saudi', A('موظفون سعوديون نشطون', 'Active Saudi employees'), 'n'], ['employees_non_saudi', A('موظفون غير سعوديين نشطون', 'Active non-Saudi employees'), 'n'], ['revenue_annual_sar', A('الإيرادات السنوية ر.س', 'Annual revenue SAR'), 'n'],
    ['establishment_size', A('حجم المنشأة', 'Establishment size'), 's', 'establishment_size', { blank: 1 }], ['size_certificate', A('شهادة حجم المنشأة متوفرة؟', 'Size certificate held?'), 'b'],
    ['bank_account_status', A('الحساب البنكي التجاري', 'Commercial bank account'), 's', 'bank_account_status', { blank: 1 }], ['gosi_registered', A('مسجلة في التأمينات؟', 'GOSI registered?'), 'b'], ['qiwa_subscription', A('اشتراك قوى مفعّل؟', 'Qiwa active?'), 'b'], ['vat_registered', A('مسجلة في ضريبة القيمة المضافة؟', 'VAT registered?'), 'b'],
    ['product_stage', A('مرحلة المنتج', 'Product stage'), 's', 'product_stage', { blank: 1 }]];
  const fval = (p, [k, , t, o]) => { const v = p[k]; if (v == null || (Array.isArray(v) && !v.length)) return `<span class="unk">${A('غير مؤكد', 'Not confirmed')}</span>`; if (t === 'b') return v ? A('نعم', 'Yes') : A('لا', 'No'); if (t === 's') return chip(o, v); if (t === 'person') return esc(PN(v)); if (t === 'n') return money(v); if (t === 'd') return dl(v); return esc(Array.isArray(v) ? v.join('، ') : v); };
  function cProfile() {
    const p = T.prof[0];
    if (!p) return `<div class="card empty"><p class="mute">${A('لم يُنشأ الملف المؤسسي بعد. شغّل ملف بيانات الشركة (ci-002) أو أنشئه هنا.', 'No company profile yet. Run the company data file (ci-002) or create it here.')}</p>${can('manage') ? btn('data-ci="prof:new"', A('إنشاء الملف المؤسسي', 'Create profile'), 1) : ''}</div>`;
    const unv = new Set(p.unverified_fields || []);
    const hist = T.hist.slice(0, 40);
    return `<div class="grid2 prof"><section class="card"><div class="head" style="margin-bottom:6px"><h2>${esc(p.legal_name_ar || p.brand_ar || '')}</h2>${can('manage') ? btn('data-ci="prof:edit"', A('تحديث البيانات', 'Update data')) : ''}</div>
      <p class="sm mute" style="margin:0 0 10px">${A('التغيير في عدد الموظفين أو الملكية أو النشاط أو الإيرادات أو المقر يعيد تقييم الفرص فورًا، ويضع الالتزامات المرتبطة في قائمة المراجعة.', 'Changing employees, ownership, activity, revenue or location re-evaluates opportunities at once and queues the related obligations for review.')}</p>
      ${kvs(PF().map(f => [esc(f[1]), fval(p, f) + (unv.has(f[0]) ? ` <span class="pv">${A('يحتاج تحققًا', 'Needs verification')}</span>` : '')]))}
      <p class="sm mute">${A('الفريق التنفيذي (أدوار تنفيذية، وليست ملكية قانونية):', 'Executive team (executive roles, not legal ownership):')} ${C.people().map(p => esc(p.name) + (p.role ? ' — ' + esc(p.role) : '')).join(' · ')}</p>
      ${docsFor('profile', p.id).length ? `<p class="sm">${A('المستندات الداعمة: ', 'Supporting documents: ')}${docsFor('profile', p.id).map(d => `<a href="#compliance/documents/${d.id}">${esc(d.id)}</a>`).join('، ')}</p>` : ''}</section>
      <section class="card"><h2 style="margin-bottom:8px">${A('سجل التعديلات', 'Change history')}</h2>
      ${hist.length ? `<div class="scroll"><table class="mini"><thead><tr><th>${A('الحقل', 'Field')}</th><th>${A('السابقة', 'Before')}</th><th>${A('الجديدة', 'After')}</th><th>${A('بواسطة', 'By')}</th><th>${A('التاريخ', 'Date')}</th><th>${A('المستند', 'Document')}</th></tr></thead><tbody>${hist.map(h => `<tr><td>${esc((PF().find(f => f[0] === h.field) || [0, h.field])[1])}</td><td>${esc(fmtJ(h.old_value))}</td><td>${esc(fmtJ(h.new_value))}</td><td class="sm">${esc(h.changed_by)}${h.note ? `<div class="t-out">${esc(h.note)}</div>` : ''}</td><td class="sm">${esc(when(h.changed_at))}</td><td>${h.document_id ? `<a href="#compliance/documents/${esc(h.document_id)}">${esc(h.document_id)}</a>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : `<p class="empty-s">${A('أي تعديل يُسجَّل هنا بالقيمة السابقة والجديدة ومن عدّل ومتى والمستند الداعم.', 'Every change is recorded with the old and new value, who, when and the supporting document.')}</p>`}</section></div>`;
  }
  const fmtJ = v => v == null ? '—' : Array.isArray(v) ? v.join('، ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  function editProfile(isNew) {
    const p = T.prof[0] || { id: 'crewv' };
    const fields = [...PF(), ['change_note', A('سبب التعديل', 'Reason for the change'), 't', null, { full: 1, req: !isNew }], ['change_document_id', A('المستند الداعم', 'Supporting document'), 'sx', [['', '—'], ...T.docs.map(d => [d.id, d.id + ' · ' + d.title_ar])]]];
    form(A('تحديث الملف المؤسسي', 'Update company profile'), fields, { ...p, change_note: '', change_document_id: '' }, async v => {
      const patch = { ...v }; for (const k of ['shares_count', 'employees_saudi', 'employees_non_saudi']) if (patch[k] != null) patch[k] = Math.round(patch[k]);
      await run(isNew ? C.sb.from('corporate_profiles').insert({ id: 'crewv', ...patch }) : C.sb.from('corporate_profiles').update(patch).eq('id', p.id), A('تم التحديث، وأُعيد تقييم الفرص', 'Updated; opportunities re-evaluated'));
    }, A('كل حقل غير مؤكد اتركه فارغًا: الفارغ يعني «غير معروف» وليس صفرًا.', 'Leave anything unconfirmed empty: empty means “unknown”, not zero.'));
  }

  /* ---- obligations register */
  function oblFilter() {
    const q = (UIv('oq', '') || '').trim().toLowerCase(); const fa = UIv('oa', ''); const fq = UIv('oquick', '');
    return T.obl.filter(o => (!q || [o.id, o.name_ar, o.name_en, o.reference_no, o.status_note].join(' ').toLowerCase().includes(q))
      && (!fa || o.applicability === fa)
      && (!fq || (fq === 'review' ? o.verification_status !== 'verified' || o.applicability === 'unknown' : fq === 'due90' ? nextDate(o) && daysTo(nextDate(o)) <= 90 : fq === 'expired' ? o.document_status === 'expired' || docExpiring(o) : fq === 'critical' ? ['critical', 'high'].includes(o.severity) : fq === 'mine' ? o.owner_person === C.UI.me : true)));
  }
  function cObligations() {
    const list = oblFilter().sort((a, b) => String(nextDate(a) || '9').localeCompare(String(nextDate(b) || '9')) || a.id.localeCompare(b.id));
    const qk = [['', A('الكل', 'All')], ['review', A('تحتاج مراجعة', 'Need review')], ['due90', A('خلال 90 يومًا', 'Within 90 days')], ['expired', A('منتهية أو تنتهي قريبًا', 'Expired or expiring')], ['critical', A('خطورة عالية', 'High risk')], ...(C.UI.me ? [['mine', A('مسؤوليتي', 'Mine')]] : [])];
    const mode = UIv('ov', 'table');
    const body = mode === 'cards' ? `<div class="grid3">${list.map(o => `<a class="card ocard" href="#compliance/obligations/${encodeURIComponent(o.id)}"><div class="idc">${esc(o.id)} · ${esc(lab('obligation_type', o.obligation_type))}</div><h3>${esc(nm(o))}</h3><p class="sm mute" style="margin:2px 0 8px">${esc(o.status_note || '')}</p><div class="chips">${chip('applicability', o.applicability)}${chip('execution_status', o.execution_status)}${chip('document_status', o.document_status)}${chip('verification_status', o.verification_status)}</div><p class="sm" style="margin:8px 0 0">${nextDate(o) ? dueTxt(nextDate(o)) + pendingBadge(o) : `<span class="mute">${A('لا تاريخ استحقاق', 'No due date')}</span>`}</p></a>`).join('')}</div>`
      : `<div class="tbl scroll" tabindex="0"><table class="stack otbl"><thead><tr><th>ID</th><th>${A('الالتزام', 'Obligation')}</th><th>${A('المسؤول', 'Owner')}</th><th>${A('التاريخ القادم', 'Next date')}</th><th>${A('الانطباق', 'Applies')}</th><th>${A('التنفيذ', 'Execution')}</th><th>${A('المستند', 'Document')}</th><th>${A('التحقق', 'Verification')}</th><th>${A('السداد', 'Payment')}</th></tr></thead><tbody>
      ${list.map(o => `<tr><td data-l="ID" class="idc">${esc(o.id)}</td><td data-l="${A('الالتزام', 'Obligation')}"><a class="tl t-title" href="#compliance/obligations/${encodeURIComponent(o.id)}">${esc(nm(o))}</a><div class="t-out">${esc(o.status_note || lab('obligation_type', o.obligation_type))}</div></td><td data-l="${A('المسؤول', 'Owner')}" class="sm">${esc(PN(o.owner_person))}</td><td data-l="${A('التاريخ القادم', 'Next date')}">${nextDate(o) ? dueTxt(nextDate(o)) + pendingBadge(o) : '—'}</td><td data-l="${A('الانطباق', 'Applies')}">${chip('applicability', o.applicability)}</td><td data-l="${A('التنفيذ', 'Execution')}">${chip('execution_status', o.execution_status)}</td><td data-l="${A('المستند', 'Document')}">${docExpiring(o) ? `<span class="st st-o"><i>!</i>${A('ينتهي قريبًا', 'Expiring')}</span>` : chip('document_status', o.document_status)}</td><td data-l="${A('التحقق', 'Verification')}">${chip('verification_status', o.verification_status)}</td><td data-l="${A('السداد', 'Payment')}">${chip('payment_status', o.payment_status)}</td></tr>`).join('') || `<tr><td colspan="9" class="mute">${A('لا التزامات بهذه الفلاتر.', 'No obligations match.')}</td></tr>`}</tbody></table></div>`;
    return `<div class="bar"><input type="search" data-cif="oq" value="${esc(UIv('oq', ''))}" placeholder="${A('ابحث بالاسم أو الرقم…', 'Search by name or ID…')}" aria-label="${A('بحث', 'Search')}"><select data-cif="oa" aria-label="${A('الانطباق', 'Applicability')}"><option value="">${A('الانطباق: الكل', 'Applicability: all')}</option>${opts('applicability').map(([k, l]) => `<option value="${k}"${UIv('oa', '') === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>${can('edit') ? btn('data-ci="obl:new"', '+ ' + A('التزام', 'Obligation'), 1) : ''}</div>
      <div class="bar">${qk.map(([k, l]) => `<button type="button" class="chip ${UIv('oquick', '') === k ? 'on' : ''}" data-civ="oquick:${k}" aria-pressed="${UIv('oquick', '') === k}">${l}</button>`).join('')}<span style="margin-inline-start:auto" class="sm mute num">${list.length} / ${T.obl.length}</span>${viewToggle('ov', [['table', A('جدول', 'Table')], ['cards', A('بطاقات', 'Cards')]])}</div>${body}
      <p class="sm mute" style="margin-top:10px">${A('كل التزام له خمس حالات مستقلة: الانطباق، والتنفيذ، وصلاحية المستند، والتحقق، والسداد. انتهاء شهادة لا يعني انتهاء الاشتراك أو وجود مخالفة.', 'Each obligation has five independent states: applicability, execution, document validity, verification and payment. An expired certificate does not mean the subscription ended or a violation.')}</p>`;
  }
  const OF = () => [
    ['id', 'ID', 'id', null, { req: 1 }], ['name_ar', A('الاسم بالعربية', 'Name (Arabic)'), 't', null, { req: 1 }], ['name_en', A('الاسم بالإنجليزية', 'Name (English)'), 't'],
    ['entity_id', A('الجهة', 'Authority'), 'sx', [['', '—'], ...T.ents.map(e => [e.id, C.LANG === 'en' && e.name_en ? e.name_en : e.name_ar])]], ['obligation_type', A('نوع الالتزام', 'Type'), 's', 'obligation_type'],
    ['owner_person', A('المسؤول', 'Owner'), 'person'], ['description', A('الوصف', 'Description'), 'ta'], ['reference_no', A('رقم الرخصة أو الشهادة', 'License / certificate no.'), 't'], ['platform_url', A('رابط المنصة الرسمية', 'Official platform link'), 'url'], ['scope', A('نطاق الانطباق', 'Scope'), 't'],
    ['issue_date', A('تاريخ الإصدار', 'Issue date'), 'd'], ['issue_date_hijri', A('تاريخ الإصدار الهجري (الأصل)', 'Issue date, Hijri (original)'), 'h'],
    ['doc_expiry_date', A('تاريخ انتهاء المستند', 'Document expiry'), 'd'], ['doc_expiry_hijri', A('انتهاء المستند الهجري (الأصل)', 'Document expiry, Hijri (original)'), 'h'],
    ['statutory_due_date', A('تاريخ الاستحقاق النظامي', 'Statutory due date'), 'd'], ['internal_target_date', A('التاريخ الداخلي المستهدف', 'Internal target date'), 'd'], ['grace_end_date', A('نهاية المهلة النظامية', 'End of grace period'), 'd'],
    ['last_done_date', A('تاريخ آخر تنفيذ', 'Last done'), 'd'], ['frequency', A('الدورية', 'Frequency'), 's', 'frequency'], ['calendar', A('نوع التقويم', 'Calendar'), 's', 'calendar'],
    ['dates_verified', A('التواريخ مؤكدة من المصدر الرسمي؟', 'Dates confirmed from the official source?'), 'b'], ['rule_id', A('قاعدة التنبيه', 'Alert rule'), 'sx', [['', A('تلقائي حسب الدورية', 'Automatic by frequency')], ...T.rules.map(r => [r.id, C.LANG === 'en' ? r.name_en || r.name_ar : r.name_ar])]],
    ['trigger_events', A('أحداث تعيد التقييم (hiring, revenue, activity, ownership, address, paid_operations)', 'Re-assessment events (hiring, revenue, activity, ownership, address, paid_operations)'), 'arr', null, { full: 1 }],
    ['fee_expected', A('الرسوم المتوقعة', 'Expected fee'), 'n'], ['fee_actual', A('الرسوم الفعلية', 'Actual fee'), 'n'], ['fee_vat', A('ضريبة الرسوم', 'VAT on fee'), 'n'], ['exemption', A('الإعفاءات', 'Exemptions'), 't'], ['invoice_no', A('رقم الفاتورة', 'Invoice no.'), 't'], ['budget_ref', A('بند الميزانية', 'Budget line'), 't'], ['refundable', A('قابلة للاسترداد؟', 'Refundable?'), 'b'],
    ['severity', A('مستوى الخطورة', 'Severity'), 's', 'severity', { blank: 1 }], ['impact', A('أثر عدم الالتزام', 'Impact of non-compliance'), 'ta'], ['penalty_documented', A('الغرامة (إن كانت موثقة رسميًا فقط)', 'Penalty (only if officially documented)'), 't'], ['legal_source', A('المصدر النظامي', 'Legal source'), 't'], ['source_url', A('رابط المصدر', 'Source link'), 'url'],
    ['applicability', A('حالة الانطباق', 'Applicability'), 's', 'applicability'], ['execution_status', A('حالة التنفيذ', 'Execution'), 's', 'execution_status'], ['document_status', A('حالة المستند', 'Document'), 's', 'document_status'],
    ['verification_status', A('حالة التحقق', 'Verification'), 'sx', opts('verification_status').filter(([k]) => can('manage') || k !== 'verified')], ['payment_status', A('حالة السداد', 'Payment'), 's', 'payment_status'],
    ['status_note', A('ملاحظة الحالة', 'Status note'), 't', null, { full: 1 }], ['next_action', A('الإجراء التالي', 'Next action'), 't', null, { full: 1 }]];
  function editObligation(id) {
    const o = id ? byId('obl', id) : { applicability: 'unknown', execution_status: 'unknown', document_status: 'unknown', verification_status: 'pending_verification', payment_status: 'unknown', frequency: 'once', calendar: 'gregorian', obligation_type: 'ongoing', dates_verified: false, owner_person: C.UI.me, id: nextId('CMP', T.obl) };
    const fields = OF().map(f => f[0] === 'id' && id ? [f[0], f[1], f[2], f[3], { ro: 1 }] : f);
    form(id ? A('تعديل الالتزام ', 'Edit obligation ') + id : A('التزام جديد', 'New obligation'), fields, o, async v => {
      for (const k of ['issue', 'doc_expiry']) { const h = v[k === 'issue' ? 'issue_date_hijri' : 'doc_expiry_hijri']; const g = k === 'issue' ? 'issue_date' : 'doc_expiry_date'; if (h && !v[g]) v[g] = LIB.fromHijri(h); }
      if (v.verification_status === 'verified' && o.verification_status !== 'verified' && !can('manage')) delete v.verification_status;
      const ok = await run(id ? C.sb.from('compliance_obligations').update(v).eq('id', id) : C.sb.from('compliance_obligations').insert(v), A('تم الحفظ', 'Saved'));
      if (ok && !id) location.hash = 'compliance/obligations/' + encodeURIComponent(v.id);
    }, A('التاريخ الهجري يُحفظ كما هو في الوثيقة، ويُحسب الميلادي المقابل بتقويم أم القرى إن تُرك فارغًا.', 'Hijri dates are kept exactly as in the document; the Gregorian date is computed with Umm al-Qura when left empty.'));
  }
  const nextId = (p, list) => { let n = 1; const re = new RegExp('^' + p + '-(\\d+)$'); for (const x of list) { const m = String(x.id).match(re); if (m) n = Math.max(n, +m[1] + 1); } return `${p}-${String(n).padStart(3, '0')}`; };

  const histCache = {};
  function loadHist(table, id) {
    const k = table + ':' + id; if (histCache[k]) return histCache[k].data;
    histCache[k] = { data: null }; C.sb.rpc('ci_row_history', { p_table: table, p_id: id }).then(r => { histCache[k].data = r.data || []; C.soft(); setTimeout(() => delete histCache[k], 30000); });
    return null;
  }
  const histHtml = (table, id) => { const h = loadHist(table, id); if (!h) return `<p class="empty-s">${A('جارٍ التحميل…', 'Loading…')}</p>`; return h.length ? `<ul class="act">${h.slice(0, 30).map(x => `<li><span><b>${esc(x.actor)}</b> ${x.action === 'insert' ? A('أنشأ السجل', 'created it') : x.action === 'delete' ? A('حذف', 'deleted') : Object.entries(x.changes || {}).map(([k, [a, b]]) => `${esc(k)}: «${esc(fmtJ(a))}» ← «${esc(fmtJ(b))}»`).join('، ') || A('تحديث', 'update')}</span><time>${esc(when(x.at))}</time></li>`).join('')}</ul>` : `<p class="empty-s">—</p>`; };

  function oblDrawer(id) {
    const o = byId('obl', id); const close = '#compliance/obligations';
    if (!o) return drawer(id, `<p class="mute">${A('الالتزام غير موجود.', 'Obligation not found.')}</p>`, close);
    const ent = byId('ents', o.entity_id); const occ = T.occ.filter(x => x.obligation_id === id).sort((a, b) => a.due_date.localeCompare(b.due_date));
    const pays = T.pay.filter(x => x.obligation_id === id); const vers = T.ver.filter(x => x.obligation_id === id); const tasks = tasksFor(id); const docs = docsFor('obligation', id);
    const ntf = T.ntf.filter(n => n.obligation_id === id && !n.resolved_at);
    const ed = can('edit');
    const b = `<div class="chips" style="margin-bottom:10px">${chip('applicability', o.applicability)}${chip('execution_status', o.execution_status)}${docExpiring(o) ? `<span class="st st-o"><i>!</i>${A('المستند ينتهي قريبًا', 'Document expiring')}</span>` : chip('document_status', o.document_status)}${chip('verification_status', o.verification_status)}${chip('payment_status', o.payment_status)}${o.severity ? chip('severity', o.severity) : ''}</div>
      ${o.status_note ? `<p class="note" style="margin:0 0 10px">${esc(o.status_note)}${o.next_action ? `<br><b>${A('الإجراء: ', 'Action: ')}</b>${esc(o.next_action)}` : ''}</p>` : ''}
      ${ntf.length ? `<ul class="list">${ntf.map(n => `<li>${chip('level', n.level)}<span class="grow sm">${dueTxt(n.due_date)}</span></li>`).join('')}</ul>` : ''}
      ${sect(A('البيانات الأساسية', 'Basics'), kvs([[A('الاسم', 'Name'), esc(o.name_ar) + (o.name_en ? `<div class="t-out"><bdi>${esc(o.name_en)}</bdi></div>` : '')], [A('الجهة', 'Authority'), ent ? (ent.website ? `<a href="${esc(ent.website)}" target="_blank" rel="noopener noreferrer">${esc(ent.name_ar)}</a>` : esc(ent.name_ar)) : '—'], [A('النوع', 'Type'), esc(lab('obligation_type', o.obligation_type))], [A('الوصف', 'Description'), esc(o.description || '')], [A('رقم الرخصة / الشهادة', 'License / certificate no.'), o.reference_no ? dl(o.reference_no) : ''], [A('المسؤول', 'Owner'), esc(PN(o.owner_person))], [A('المنصة الرسمية', 'Official platform'), linkify(o.platform_url)], [A('نطاق الانطباق', 'Scope'), esc(o.scope || '')], [A('أحداث إعادة التقييم', 'Re-assessment events'), esc((o.trigger_events || []).join('، '))]]))}
      ${sect(A('التواريخ', 'Dates') + ' ' + pendingBadge(o), kvs([[A('الإصدار', 'Issued'), dl(o.issue_date) + (o.issue_date_hijri ? ` · <bdi dir="ltr">${esc(o.issue_date_hijri)} ${A('هـ', 'AH')}</bdi>` : '')], [A('انتهاء المستند', 'Document expiry'), o.doc_expiry_date ? dueTxt(o.doc_expiry_date) + (o.doc_expiry_hijri ? ` · <bdi dir="ltr">${esc(o.doc_expiry_hijri)} ${A('هـ', 'AH')}</bdi>` : '') : '—'], [A('الاستحقاق النظامي', 'Statutory due'), o.statutory_due_date ? dueTxt(o.statutory_due_date) : '—'], [A('المستهدف الداخلي', 'Internal target'), dl(o.internal_target_date)], [A('نهاية المهلة', 'Grace ends'), dl(o.grace_end_date)], [A('آخر تنفيذ', 'Last done'), dl(o.last_done_date)], [A('آخر تحقق', 'Last verified'), dl(o.last_verified_date)], [A('الدورية', 'Frequency'), esc(lab('frequency', o.frequency))], [A('التقويم', 'Calendar'), esc(lab('calendar', o.calendar))]]))}
      ${sect(A('الدورات والاستحقاقات', 'Cycles'), occ.length ? `<ul class="list">${occ.map(c => `<li><span class="grow"><b>${c.stream === 'expiry' ? A('انتهاء', 'Expiry') : A('استحقاق', 'Due')}</b> ${dueTxt(c.due_date)}${c.status !== 'open' ? `<div class="t-out">${esc(c.completed_by || '')} · ${esc(when(c.completed_at))}${c.proof_document_id ? ' · ' + esc(c.proof_document_id) : ''} ${esc(c.completion_note || '')}</div>` : ''}</span>${c.status === 'open' ? (ed ? btn(`data-ci="occ:done:${c.id}"`, A('تسجيل التنفيذ', 'Record completion')) : chip('execution_status', 'not_started')) : `<span class="st st-ok"><i>✓</i>${A('منفّذ', 'Done')}</span>`}</li>`).join('')}</ul>` : `<p class="empty-s">${o.applicability === 'applicable' ? A('لا دورات بعد. تُنشأ تلقائيًا عند تشغيل المحرك إذا وُجد تاريخ استحقاق أو انتهاء.', 'No cycles yet. The engine creates them when there is a due or expiry date.') : A('الدورات تُنشأ للالتزامات المنطبقة فقط.', 'Cycles are created for applicable obligations only.')}</p>`)}
      ${sect(A('المهام المرتبطة', 'Linked tasks'), (tasks.length ? `<ul class="list">${tasks.map(t => `<li><span class="grow">${C.tlink(t)}<br><span class="idc">${esc(PN(t.assignee))} · ${C.dshort(t.due)}</span></span>${C.pill(t.status)}</li>`).join('')}</ul>` : `<p class="empty-s">${A('لا مهام مرتبطة.', 'No linked tasks.')}</p>`), ed && C.canEdit('tasks') ? btn(`data-ci="task:obl:${esc(id)}"`, '+ ' + A('مهمة', 'Task')) : '')}
      ${sect(A('المستندات', 'Documents'), docList(docs, 'obligation', id), ed ? linkPicker('obligation', id) : '')}
      ${sect(A('المالية', 'Money'), kvs([[A('الرسوم المتوقعة', 'Expected fee'), money(o.fee_expected)], [A('الرسوم الفعلية', 'Actual fee'), money(o.fee_actual)], [A('ضريبة الرسوم', 'VAT'), money(o.fee_vat)], [A('الإعفاءات', 'Exemptions'), esc(o.exemption || '')], [A('رقم الفاتورة', 'Invoice'), esc(o.invoice_no || '')], [A('بند الميزانية', 'Budget line'), esc(o.budget_ref || '')], [A('قابلة للاسترداد', 'Refundable'), o.refundable == null ? '—' : o.refundable ? A('نعم', 'Yes') : A('لا', 'No')]])
        + (pays.length ? `<table class="mini"><thead><tr><th>${A('النوع', 'Kind')}</th><th>${A('المبلغ', 'Amount')}</th><th>${A('التاريخ', 'Date')}</th><th>${A('قيد المالية', 'Ledger')}</th><th>${A('ملاحظة', 'Note')}</th></tr></thead><tbody>${pays.map(p => `<tr><td>${esc(lab('pay_kind', p.kind))}${p.kind === 'budgeted' && !p.verified ? ` <span class="pv">${A('يحتاج تحققًا', 'Unverified')}</span>` : ''}</td><td>${money(p.amount)}</td><td>${dl(p.pay_date)}</td><td>${p.txn_id ? esc(p.txn_id) : '—'}</td><td class="sm">${esc(p.note || '')}</td></tr>`).join('')}</tbody></table>` : ''), ed ? btn(`data-ci="pay:new:${esc(id)}"`, '+ ' + A('رسوم', 'Fee')) : '')}
      ${sect(A('المخاطر والأدلة', 'Risk and evidence'), kvs([[A('الخطورة', 'Severity'), o.severity ? chip('severity', o.severity) : '—'], [A('أثر عدم الالتزام', 'Impact'), esc(o.impact || '')], [A('الغرامة الموثقة', 'Documented penalty'), esc(o.penalty_documented || A('غير موثقة', 'Not documented'))], [A('المصدر النظامي', 'Legal source'), esc(o.legal_source || '')], [A('رابط المصدر', 'Source link'), linkify(o.source_url)]])
        + (vers.length ? `<ul class="act">${vers.map(v => `<li><span>${esc(v.method)} · <b>${esc(v.result)}</b>${v.note ? ' · ' + esc(v.note) : ''}</span><time>${esc(v.verified_by)} · ${esc(when(v.verified_at))}</time></li>`).join('')}</ul>` : ''), ed ? btn(`data-ci="verif:new:${esc(id)}"`, '+ ' + A('تحقق', 'Verification')) : '')}
      ${sect(A('سجل التحديثات', 'Change history'), histHtml('compliance_obligations', id))}`;
    return drawer(`${id} · ${nm(o)}`, b, close, (ed ? btn(`data-ci="obl:edit:${esc(id)}"`, A('تعديل', 'Edit')) : '') + (can('manage') ? btn(`data-ci="obl:del:${esc(id)}"`, A('حذف', 'Delete')) : ''));
  }
  function docList(docs, type, id) {
    return docs.length ? `<ul class="list">${docs.map(d => `<li><span class="grow"><a class="tl" href="#compliance/documents/${encodeURIComponent(d.id)}">${esc(d.id)} · ${esc(d.title_ar)}</a></span>${chip('doc_status', d.status)}${can('edit') ? `<button type="button" class="ic" data-ci="unlink:${esc(d.id)}:${type}:${esc(id)}" aria-label="${A('فك الربط', 'Unlink')}">×</button>` : ''}</li>`).join('')}</ul>` : `<p class="empty-s">${A('لا مستندات مرتبطة.', 'No linked documents.')}</p>`;
  }
  function linkPicker(type, id) {
    const have = new Set(T.links.filter(l => l.target_type === type && l.target_id === id).map(l => l.document_id));
    const cand = T.docs.filter(d => !have.has(d.id));
    return cand.length ? `<select class="lnk" data-cilink="${type}:${esc(id)}" aria-label="${A('ربط مستند', 'Link a document')}"><option value="">+ ${A('ربط مستند…', 'Link document…')}</option>${cand.map(d => `<option value="${esc(d.id)}">${esc(d.id)} · ${esc(d.title_ar)}</option>`).join('')}</select>` : '';
  }

  /* ---- documents vault */
  function cDocuments() {
    const q = (UIv('dq', '') || '').trim().toLowerCase();
    const list = T.docs.filter(d => !q || [d.id, d.title_ar, d.title_en, d.reference_no, d.notes, (d.tags || []).join(' '), lab('category', d.category)].join(' ').toLowerCase().includes(q));
    return `<div class="bar"><input type="search" data-cif="dq" value="${esc(UIv('dq', ''))}" placeholder="${A('ابحث في البيانات الوصفية…', 'Search metadata…')}" aria-label="${A('بحث', 'Search')}">${can('edit') ? btn('data-ci="doc:new"', '+ ' + A('مستند', 'Document'), 1) : ''}</div>
      <div class="tbl scroll" tabindex="0"><table class="stack"><thead><tr><th>ID</th><th>${A('المستند', 'Document')}</th><th>${A('التصنيف', 'Category')}</th><th>${A('الإصدار', 'Issued')}</th><th>${A('الانتهاء', 'Expires')}</th><th>${A('الحالة', 'Status')}</th><th>${A('النسخة', 'Version')}</th></tr></thead><tbody>
      ${list.map(d => `<tr><td data-l="ID" class="idc">${esc(d.id)}</td><td data-l="${A('المستند', 'Document')}"><a class="tl t-title" href="#compliance/documents/${encodeURIComponent(d.id)}">${esc(C.LANG === 'en' && d.title_en ? d.title_en : d.title_ar)}</a></td><td data-l="${A('التصنيف', 'Category')}" class="sm">${esc(lab('category', d.category))}</td><td data-l="${A('الإصدار', 'Issued')}">${dl(d.issue_date)}</td><td data-l="${A('الانتهاء', 'Expires')}">${d.expiry_date ? dueTxt(d.expiry_date) : '—'}</td><td data-l="${A('الحالة', 'Status')}">${chip('doc_status', d.status)}</td><td data-l="${A('النسخة', 'Version')}" class="num">${d.current_version || '—'}</td></tr>`).join('') || `<tr><td colspan="7" class="mute">${A('لا مستندات.', 'No documents.')}</td></tr>`}</tbody></table></div>
      <p class="sm mute" style="margin-top:10px">${A('المستندات تُحفظ في تخزين خاص، وتُفتح بروابط مؤقتة لدقيقة واحدة، ويُسجَّل من رفع أو عاين أو نزّل. إنشاء سجل لمستند لا يعني أنه مرفوع أو موثّق. الاستخراج الآلي للبيانات غير مفعّل بعد، وأي قيم مستخرجة مستقبلًا تمر بالمراجعة البشرية.', 'Files live in private storage, open through one-minute links, and every upload, view and download is recorded. A record alone is not an upload or verification. Automatic data extraction is not enabled yet; any future extracted values go through human review.')}</p>`;
  }
  const docAct = {};
  function docDrawer(id) {
    const d = byId('docs', id); const close = '#compliance/documents';
    if (!d) return drawer(id, `<p class="mute">${A('المستند غير موجود.', 'Document not found.')}</p>`, close);
    const vs = T.vers.filter(v => v.document_id === id).sort((a, b) => b.version - a.version);
    const links = T.links.filter(l => l.document_id === id);
    if (!docAct[id]) { docAct[id] = { data: null }; C.sb.rpc('ci_document_activity', { p_document: id }).then(r => { docAct[id].data = r.data || []; C.soft(); setTimeout(() => delete docAct[id], 20000); }); }
    const acts = docAct[id].data;
    const b = `<div class="chips" style="margin-bottom:10px">${chip('doc_status', d.status)}${d.expiry_date ? `<span class="st st-${daysTo(d.expiry_date) < 0 ? 'r' : daysTo(d.expiry_date) <= 30 ? 'o' : 'g'}"><i>•</i>${A('ينتهي ', 'Expires ')}${esc(d.expiry_date)}</span>` : ''}</div>
      ${can('edit') ? `<div class="upl"><label class="btn-up">${A('رفع ملف (PDF أو صورة، حتى 25 م.ب)', 'Upload a file (PDF or image, up to 25 MB)')}<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" data-ciup="${esc(id)}"></label><span class="sm mute">${d.current_version ? A('يُحفظ كنسخة جديدة، وتُؤرشف السابقة.', 'Saved as a new version; the previous one is archived.') : ''}</span></div>` : ''}
      ${sect(A('النسخ', 'Versions'), vs.length ? `<ul class="list">${vs.map(v => `<li><span class="grow"><b>v${v.version}</b> ${esc(v.file_name)} <span class="idc">${fmt(v.size_bytes / 1024)} KB · ${esc(v.uploaded_by || '')} · ${esc(when(v.uploaded_at))}${v.archived ? ' · ' + A('مؤرشفة', 'archived') : ''}</span></span>${btn(`data-ci="doc:view:${esc(id)}:${v.version}"`, A('معاينة', 'Preview'))}${btn(`data-ci="doc:dl:${esc(id)}:${v.version}"`, A('تنزيل', 'Download'))}</li>`).join('')}</ul>` : `<p class="empty-s">${A('لم يُرفع أي ملف بعد.', 'No file uploaded yet.')}</p>`)}
      ${sect(A('البيانات', 'Details'), kvs([[A('العنوان', 'Title'), esc(d.title_ar) + (d.title_en ? `<div class="t-out" dir="ltr">${esc(d.title_en)}</div>` : '')], [A('التصنيف', 'Category'), esc(lab('category', d.category))], [A('الجهة', 'Issuer'), esc((byId('ents', d.entity_id) || {}).name_ar || '')], [A('الرقم المرجعي', 'Reference'), d.reference_no ? dl(d.reference_no) : ''], [A('الإصدار', 'Issued'), dl(d.issue_date) + (d.issue_date_hijri ? ` · <bdi dir="ltr">${esc(d.issue_date_hijri)} ${A('هـ', 'AH')}</bdi>` : '')], [A('الانتهاء', 'Expires'), dl(d.expiry_date) + (d.expiry_date_hijri ? ` · <bdi dir="ltr">${esc(d.expiry_date_hijri)} ${A('هـ', 'AH')}</bdi>` : '')], [A('الصفحات', 'Pages'), d.pages ? fmt(d.pages) : ''], [A('الوسوم', 'Tags'), esc((d.tags || []).join('، '))], [A('ملاحظات', 'Notes'), esc(d.notes || '')]]))}
      ${sect(A('مرتبط بـ', 'Linked to'), links.length ? `<ul class="list">${links.map(l => `<li><span class="grow">${linkTarget(l)}</span>${can('edit') ? `<button type="button" class="ic" data-ci="unlink:${esc(id)}:${l.target_type}:${esc(l.target_id)}" aria-label="${A('فك الربط', 'Unlink')}">×</button>` : ''}</li>`).join('')}</ul>` : `<p class="empty-s">${A('غير مرتبط.', 'Not linked.')}</p>`, can('edit') ? `<select class="lnk" data-cidoclink="${esc(id)}" aria-label="${A('ربط', 'Link')}"><option value="">+ ${A('ربط بـ…', 'Link to…')}</option>${T.obl.map(o => `<option value="obligation:${esc(o.id)}">${esc(o.id)} · ${esc(o.name_ar)}</option>`).join('')}${T.opp.map(o => `<option value="opportunity:${esc(o.id)}">${esc(o.id)} · ${esc(o.program)}</option>`).join('')}${T.res.map(o => `<option value="resolution:${esc(o.id)}">${esc(o.id)} · ${esc(o.subject)}</option>`).join('')}${C.L('tasks').filter(t => t.status !== 'مكتملة').slice(0, 300).map(t => `<option value="task:${esc(t.id)}">${A('مهمة', 'Task')} · ${esc(t.title)}</option>`).join('')}</select>` : '')}
      ${sect(A('سجل الوصول', 'Access log'), acts == null ? `<p class="empty-s">${A('جارٍ التحميل…', 'Loading…')}</p>` : acts.length ? `<ul class="act">${acts.slice(0, 30).map(a => `<li><span><b>${esc(a.actor)}</b> · ${esc({ upload: A('رفع', 'uploaded'), view: A('عاين', 'viewed'), download: A('نزّل', 'downloaded'), insert: A('أنشأ', 'created'), update: A('عدّل', 'edited'), delete: A('حذف', 'deleted') }[a.action] || a.action)}${a.version ? ' v' + a.version : ''}</span><time>${esc(when(a.at))}</time></li>`).join('')}</ul>` : `<p class="empty-s">—</p>`)}`;
    const acts2 = (can('edit') ? btn(`data-ci="doc:edit:${esc(id)}"`, A('تعديل', 'Edit')) : '') + (can('manage') && d.status === 'uploaded' ? btn(`data-ci="doc:verify:${esc(id)}"`, A('اعتماد كموثّق', 'Mark verified')) : '') + (can('manage') && d.status !== 'archived' && d.current_version ? btn(`data-ci="doc:archive:${esc(id)}"`, A('أرشفة', 'Archive')) : '');
    return drawer(`${id} · ${d.title_ar}`, b, close, acts2);
  }
  const linkTarget = l => l.target_type === 'obligation' ? `<a href="#compliance/obligations/${encodeURIComponent(l.target_id)}">${esc(l.target_id)} · ${esc((byId('obl', l.target_id) || {}).name_ar || '')}</a>`
    : l.target_type === 'opportunity' ? `<a href="#opps/all/${encodeURIComponent(l.target_id)}">${esc(l.target_id)} · ${esc((byId('opp', l.target_id) || {}).program || '')}</a>`
    : l.target_type === 'resolution' ? `<a href="#compliance/governance/${encodeURIComponent(l.target_id)}">${esc(l.target_id)}</a>`
    : l.target_type === 'task' ? (C.D.tasks[l.target_id] ? C.tlink({ ...C.D.tasks[l.target_id], id: l.target_id }) : esc(l.target_id)) : `<a href="#compliance/profile">${A('الملف المؤسسي', 'Company profile')}</a>`;
  function editDoc(id) {
    const d = id ? byId('docs', id) : { id: nextId('DOC', T.docs), category: 'other' };
    const fields = [['id', 'ID', 'id', null, { req: 1, ro: !!id }], ['title_ar', A('العنوان بالعربية', 'Title (Arabic)'), 't', null, { req: 1 }], ['title_en', A('العنوان بالإنجليزية', 'Title (English)'), 't'], ['category', A('التصنيف', 'Category'), 's', 'category'],
      ['entity_id', A('الجهة المصدرة', 'Issuer'), 'sx', [['', '—'], ...T.ents.map(e => [e.id, e.name_ar])]], ['reference_no', A('الرقم المرجعي', 'Reference no.'), 't'], ['issue_date', A('تاريخ الإصدار', 'Issue date'), 'd'], ['issue_date_hijri', A('الإصدار هجري (الأصل)', 'Issue date, Hijri'), 'h'],
      ['expiry_date', A('تاريخ الانتهاء', 'Expiry date'), 'd'], ['expiry_date_hijri', A('الانتهاء هجري (الأصل)', 'Expiry, Hijri'), 'h'], ['pages', A('عدد الصفحات', 'Pages'), 'n'], ['tags', A('وسوم (مفصولة بفواصل)', 'Tags (comma separated)'), 'arr'], ['notes', A('ملاحظات', 'Notes'), 'ta']];
    form(id ? A('تعديل المستند', 'Edit document') : A('مستند جديد', 'New document'), fields, d, async v => {
      if (v.issue_date_hijri && !v.issue_date) v.issue_date = LIB.fromHijri(v.issue_date_hijri);
      if (v.expiry_date_hijri && !v.expiry_date) v.expiry_date = LIB.fromHijri(v.expiry_date_hijri);
      if (v.pages != null) v.pages = Math.round(v.pages);
      const ok = await run(id ? C.sb.from('corporate_documents').update(v).eq('id', id) : C.sb.from('corporate_documents').insert(v), A('تم الحفظ', 'Saved'), ['docs', 'links']);
      if (ok && !id) location.hash = 'compliance/documents/' + encodeURIComponent(v.id);
    });
  }
  async function upload(docId, file) {
    if (!file) return;
    if (file.size > LIB.MAX_FILE) return toast(A('الملف أكبر من 25 م.ب', 'File is larger than 25 MB'));
    const buf = await file.arrayBuffer(); const kind = LIB.sniff(buf.slice(0, 16));
    if (!kind) return toast(A('نوع الملف غير مدعوم. المسموح: PDF وPNG وJPEG وWebP.', 'Unsupported file. Allowed: PDF, PNG, JPEG, WebP.'));
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map(b => b.toString(16).padStart(2, '0')).join('');
    const d = byId('docs', docId); const v = (d.current_version || 0) + 1; const uuid = crypto.randomUUID();
    const path = `${docId}/v${v}-${uuid}.${kind.ext}`;
    toast(A('يرفع الملف…', 'Uploading…'));
    const up = await C.sb.storage.from('corporate-docs').upload(path, new Blob([buf], { type: kind.mime }), { contentType: kind.mime, upsert: false });
    if (up.error) return toast(A('تعذّر الرفع: ', 'Upload failed: ') + errText(up.error));
    await run(C.sb.rpc('ci_add_document_version', { p_document: docId, p_path: path, p_file_name: file.name.slice(0, 200), p_mime: kind.mime, p_size: file.size, p_sha256: sha }), A('تم رفع النسخة ', 'Uploaded version ') + v, ['docs', 'vers']);
    delete docAct[docId];
  }
  async function openDoc(docId, ver, download) {
    const v = T.vers.find(x => x.document_id === docId && x.version === +ver); if (!v) return;
    const lg = await C.sb.rpc('ci_log_document_access', { p_document: docId, p_action: download ? 'download' : 'view', p_version: v.version });
    if (lg.error) return toast(errText(lg.error));
    delete docAct[docId];
    const s = await C.sb.storage.from('corporate-docs').createSignedUrl(v.storage_path, 60, download ? { download: v.file_name } : undefined);
    if (s.error) return toast(errText(s.error));
    if (download) { location.assign(s.data.signedUrl); return; }
    $('#dform').innerHTML = `<h2>${esc(docId)} · v${v.version}</h2><div class="pv-box">${v.mime_type === 'application/pdf' ? `<iframe src="${esc(s.data.signedUrl)}" title="${esc(v.file_name)}"></iframe>` : `<img src="${esc(s.data.signedUrl)}" alt="${esc(v.file_name)}">`}</div><p class="sm mute" style="margin:0">${A('الرابط صالح لدقيقة واحدة.', 'This link is valid for one minute.')}</p><div class="bar" style="justify-content:flex-end;margin:0"><button value="cancel">${A('إغلاق', 'Close')}</button></div>`;
    $('#dform').dataset.c = 'ci-view'; $('#dlg').classList.add('wide'); C.showDlg();
  }
  $('#dlg').addEventListener('close', () => $('#dlg').classList.remove('wide'));

  /* ---- calendar */
  function calItems() {
    const out = [];
    for (const o of T.obl) {
      if (o.statutory_due_date) out.push({ d: o.statutory_due_date, t: nm(o), k: 'due', href: `#compliance/obligations/${encodeURIComponent(o.id)}`, pv: !o.dates_verified, ap: o.applicability });
      if (o.doc_expiry_date) out.push({ d: o.doc_expiry_date, t: A('انتهاء: ', 'Expiry: ') + nm(o), k: 'exp', href: `#compliance/obligations/${encodeURIComponent(o.id)}`, ap: o.applicability });
      if (o.internal_target_date) out.push({ d: o.internal_target_date, t: A('مستهدف داخلي: ', 'Internal target: ') + nm(o), k: 'tgt', href: `#compliance/obligations/${encodeURIComponent(o.id)}`, ap: o.applicability });
    }
    for (const p of T.opp) if (p.close_date && !['closed', 'expired', 'withdrawn', 'rejected'].includes(p.stage)) out.push({ d: p.close_date, t: A('إغلاق فرصة: ', 'Closes: ') + p.program, k: 'opp', href: `#opps/all/${encodeURIComponent(p.id)}`, pv: !p.close_date_verified });
    return out;
  }
  function cCalendar() {
    const cur = UIv('cm', today().slice(0, 7)); const [y, m] = cur.split('-').map(Number);
    const items = calItems(); const by = {}; items.forEach(x => (by[x.d] = by[x.d] || []).push(x));
    const cells = LIB.monthGrid(y, m, 0);
    const mname = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(C.locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const shift = k => { const d = new Date(Date.UTC(y, m - 1 + k, 15)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
    const wd = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(Date.UTC(2023, 0, 1 + i)).toLocaleDateString(C.locale(), { weekday: 'short', timeZone: 'UTC' }));
    const upcoming = items.filter(x => x.d >= today()).sort((a, b) => a.d.localeCompare(b.d)).slice(0, 25);
    return `<div class="bar"><button type="button" class="chip" data-civ="cm:${shift(-1)}" aria-label="${A('الشهر السابق', 'Previous month')}">${C.LANG === 'en' ? '‹' : '›'}</button><h2 style="min-width:10em;text-align:center">${esc(mname)}</h2><button type="button" class="chip" data-civ="cm:${shift(1)}" aria-label="${A('الشهر التالي', 'Next month')}">${C.LANG === 'en' ? '›' : '‹'}</button><button type="button" class="chip" data-civ="cm:${today().slice(0, 7)}">${A('اليوم', 'Today')}</button>
      <span class="legend" style="margin-inline-start:auto"><span><span class="dot" style="background:var(--suhail)"></span>${A('استحقاق نظامي', 'Statutory due')}</span><span><span class="dot" style="background:var(--muzna)"></span>${A('انتهاء مستند', 'Expiry')}</span><span><span class="dot" style="background:#9aa0a8"></span>${A('مستهدف داخلي', 'Internal target')}</span><span><span class="dot" style="background:var(--rakan)"></span>${A('إغلاق فرصة', 'Opportunity closes')}</span></span></div>
      <div class="cal" role="grid">${wd.map(w => `<div class="cal-h" role="columnheader">${esc(w)}</div>`).join('')}${cells.map(c => `<div class="cal-c${c.inMonth ? '' : ' out'}${c.ymd === today() ? ' now' : ''}" role="gridcell"><span class="cal-d num">${c.day}</span>${(by[c.ymd] || []).map(x => `<a class="cal-i k-${x.k}" href="${x.href}" title="${esc(x.t)}">${esc(x.t)}${x.pv ? ' *' : ''}</a>`).join('')}</div>`).join('')}</div>
      <p class="sm mute">${A('* تاريخ بانتظار التحقق من المصدر الرسمي. المستهدف الداخلي ليس موعدًا نظاميًا.', '* Date pending verification from the official source. Internal targets are not statutory deadlines.')}</p>
      <section class="card cal-list"><h2 style="margin-bottom:6px">${A('القادم', 'Upcoming')}</h2><ul class="list">${upcoming.map(x => `<li><span class="when num">${C.dshort(x.d)}</span><span class="grow"><a class="tl" href="${x.href}">${esc(x.t)}</a>${x.pv ? ` <span class="pv">${A('بانتظار التحقق', 'Pending verification')}</span>` : ''}</span></li>`).join('') || `<li class="mute">—</li>`}</ul></section>`;
  }

  /* ---- governance */
  function cGovernance() {
    const k = UIv('rk', 'owner');
    const list = T.res.filter(r => r.kind === k).sort((a, b) => String(b.issued_date || '').localeCompare(String(a.issued_date || '')));
    return `<div class="bar">${Object.keys(E.res_kind).map(x => `<button type="button" class="chip ${k === x ? 'on' : ''}" data-civ="rk:${x}" aria-pressed="${k === x}">${esc(lab('res_kind', x))} <span class="num">${T.res.filter(r => r.kind === x).length}</span></button>`).join('')}<span style="margin-inline-start:auto"></span>${btn('data-ci="res:csv"', A('تصدير السجل (CSV)', 'Export register (CSV)'))}${can('edit') ? btn('data-ci="res:new"', '+ ' + A('قرار', 'Resolution'), 1) : ''}</div>
      ${k === 'owner' ? `<div class="note" style="margin-bottom:12px">${A(`قرارات مالك رأس المال${ownerTxt()} سجل نظامي مستقل وفق نظام الأساس. لا يُعتبر القرار معتمدًا إلا بإرفاق المستند الموقّع، ولا يمنح الدور الإداري في النظام أي صلاحية قانونية.`, `Capital owner resolutions${ownerTxt()} are a separate statutory register under the articles. A resolution counts as approved only with its signed document attached; an admin role in this system grants no legal authority.`)}</div>` : ''}
      <div class="tbl scroll" tabindex="0"><table class="stack"><thead><tr><th>${A('المرجع', 'Ref')}</th><th>${A('الموضوع', 'Subject')}</th><th>${A('الإصدار', 'Issued')}</th><th>${A('صاحب الصلاحية', 'Authority')}</th><th>${A('الاعتماد', 'Approval')}</th><th>${A('السريان', 'Effective')}</th><th>${A('المستند الموقّع', 'Signed document')}</th><th>${A('الأثر المالي', 'Financial impact')}</th></tr></thead><tbody>
      ${list.map(r => `<tr><td data-l="${A('المرجع', 'Ref')}" class="idc">${esc(r.id)}</td><td data-l="${A('الموضوع', 'Subject')}"><a class="tl t-title" href="#compliance/governance/${encodeURIComponent(r.id)}">${esc(r.subject)}</a></td><td data-l="${A('الإصدار', 'Issued')}">${dl(r.issued_date)}</td><td data-l="${A('صاحب الصلاحية', 'Authority')}" class="sm">${esc(r.authority || '')}</td><td data-l="${A('الاعتماد', 'Approval')}">${chip('approval_status', r.approval_status)}</td><td data-l="${A('السريان', 'Effective')}">${dl(r.effective_date)}</td><td data-l="${A('المستند الموقّع', 'Signed document')}">${r.signed_document_id ? `<a href="#compliance/documents/${esc(r.signed_document_id)}">${esc(r.signed_document_id)}</a>` : '—'}</td><td data-l="${A('الأثر المالي', 'Financial impact')}">${money(r.financial_impact)}</td></tr>`).join('') || `<tr><td colspan="8" class="mute">${A('لا قرارات في هذا السجل بعد.', 'No resolutions in this register yet.')}</td></tr>`}</tbody></table></div>`;
  }
  function resDrawer(id) {
    const r = byId('res', id); const close = '#compliance/governance'; if (!r) return drawer(id, '—', close);
    const rel = (r.related_ids || []).map(x => byId('res', x) ? `<a href="#compliance/governance/${encodeURIComponent(x)}">${esc(x)}</a>` : esc(x)).join('، ');
    const tasks = (r.task_ids || []).map(t => C.D.tasks[t] ? C.tlink({ ...C.D.tasks[t], id: t }) : esc(t)).join('<br>');
    const b = `<div class="chips" style="margin-bottom:10px">${chip('approval_status', r.approval_status)}<span class="st st-g"><i>•</i>${esc(lab('res_kind', r.kind))}</span></div>
      ${kvs([[A('الموضوع', 'Subject'), esc(r.subject)], [A('نص القرار', 'Text'), `<div class="pre">${esc(r.body || '')}</div>`], [A('تاريخ الإصدار', 'Issued'), dl(r.issued_date)], [A('صاحب الصلاحية', 'Authority'), esc(r.authority || '')], [A('تاريخ السريان', 'Effective'), dl(r.effective_date)], [A('المستند الموقّع', 'Signed document'), r.signed_document_id ? `<a href="#compliance/documents/${esc(r.signed_document_id)}">${esc(r.signed_document_id)}</a>` : `<span class="unk">${A('لم يُرفق، لذلك القرار غير معتمد', 'Not attached, so not approved')}</span>`], [A('الأثر المالي', 'Financial impact'), money(r.financial_impact)], [A('المهام الناتجة', 'Resulting tasks'), tasks], [A('قرارات سابقة مرتبطة', 'Related resolutions'), rel], [A('ملاحظات', 'Notes'), esc(r.notes || '')]])}
      ${sect(A('سجل التحديثات', 'Change history'), histHtml('corporate_resolutions', id))}`;
    return drawer(`${id} · ${r.subject}`, b, close, (can('edit') ? btn(`data-ci="res:edit:${esc(id)}"`, A('تعديل', 'Edit')) : '') + (can('edit') && C.canEdit('tasks') ? btn(`data-ci="task:res:${esc(id)}"`, '+ ' + A('مهمة', 'Task')) : ''));
  }
  function editRes(id) {
    const r = id ? byId('res', id) : { id: nextId('RES', T.res), kind: UIv('rk', 'owner'), approval_status: 'draft', authority: UIv('rk', 'owner') === 'owner' ? (T.prof[0] && T.prof[0].owner_legal) || '' : '' };
    const st = opts('approval_status').filter(([k]) => can('manage') || !['approved', 'revoked', 'superseded'].includes(k) || k === r.approval_status);
    const fields = [['id', A('الرقم المرجعي', 'Reference'), 'id', null, { req: 1, ro: !!id }], ['kind', A('نوع القرار', 'Kind'), 's', 'res_kind'], ['subject', A('الموضوع', 'Subject'), 't', null, { req: 1, full: 1 }], ['body', A('نص القرار', 'Text'), 'ta'],
      ['issued_date', A('تاريخ الإصدار', 'Issued'), 'd'], ['authority', A('صاحب الصلاحية', 'Authority'), 't'], ['approval_status', A('حالة الاعتماد', 'Approval status'), 'sx', st], ['effective_date', A('تاريخ السريان', 'Effective date'), 'd'],
      ['signed_document_id', A('المستند الموقّع', 'Signed document'), 'sx', [['', '—'], ...T.docs.filter(d => d.current_version > 0).map(d => [d.id, d.id + ' · ' + d.title_ar])]], ['financial_impact', A('الأثر المالي ر.س', 'Financial impact SAR'), 'n'],
      ['related_ids', A('قرارات سابقة مرتبطة (أرقام)', 'Related resolutions (refs)'), 'arr'], ['task_ids', A('المهام الناتجة (أرقام المهام)', 'Resulting tasks (task IDs)'), 'arr'], ['notes', A('ملاحظات', 'Notes'), 'ta']];
    form(id ? A('تعديل قرار', 'Edit resolution') : A('قرار جديد', 'New resolution'), fields, r, async v => {
      if (v.approval_status === 'approved' && !v.signed_document_id) return toast(A('لا يُعتمد القرار دون المستند الموقّع المرفوع.', 'A resolution cannot be approved without its uploaded signed document.'));
      const ok = await run(id ? C.sb.from('corporate_resolutions').update(v).eq('id', id) : C.sb.from('corporate_resolutions').insert(v), A('تم الحفظ', 'Saved'), ['res']);
      if (ok && !id) { setUIv('rk', v.kind); location.hash = 'compliance/governance/' + encodeURIComponent(v.id); }
    }, A('المسودة ليست قرارًا معتمدًا. الاعتماد لمن يملك صلاحية الإدارة وبعد إرفاق المستند الموقّع.', 'A draft is not an approved resolution. Only managers approve, and only with the signed document attached.'));
  }
  function exportRes() {
    const rows = [[A('المرجع', 'Ref'), A('النوع', 'Kind'), A('الموضوع', 'Subject'), A('نص القرار', 'Text'), A('الإصدار', 'Issued'), A('صاحب الصلاحية', 'Authority'), A('الاعتماد', 'Approval'), A('السريان', 'Effective'), A('المستند الموقّع', 'Signed document'), A('الأثر المالي', 'Financial impact'), A('المهام', 'Tasks'), A('قرارات مرتبطة', 'Related')],
      ...T.res.slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)).map(r => [r.id, lab('res_kind', r.kind), r.subject, r.body, r.issued_date, r.authority, lab('approval_status', r.approval_status), r.effective_date, r.signed_document_id, r.financial_impact, (r.task_ids || []).join(' '), (r.related_ids || []).join(' ')])];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([LIB.csv(rows)], { type: 'text/csv;charset=utf-8' })); a.download = `crewv-resolutions-${today()}.csv`; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* =================================================================== AGENTS */
  function agentPage(agent) {
    const cfg = byId('cfg', agent) || { name: agent }; const runs = T.runs.filter(r => r.agent_id === agent); const last = runs[0];
    const finds = T.finds.filter(f => f.agent_id === agent).slice(0, 60);
    const rq = T.rq.filter(q => q.status === 'pending' && (agent === 'guardian' ? (q.obligation_id || (!q.opportunity_id && (!q.finding_id || (T.finds.find(f => f.id === q.finding_id) || {}).agent_id !== 'radar'))) : (q.opportunity_id || (q.finding_id && (T.finds.find(f => f.id === q.finding_id) || {}).agent_id === 'radar'))));
    const srcs = T.src.filter(s => agent === 'guardian' ? s.watch_for !== 'opportunities' : s.watch_for !== 'compliance');
    const conn = srcs.filter(s => s.access_method === 'http_monitor').length;
    return `<div class="grid2"><section class="card"><div class="head" style="margin-bottom:4px"><h2>${esc(cfg.name)}</h2>${can('edit') ? btn(`data-ci="run:${agent}"`, A('تشغيل يدوي الآن', 'Run manually now'), 1) : ''}</div>
      <p class="sm mute" style="margin:0 0 10px">${esc(cfg.mission || '')}</p>
      ${kvs([[A('الجدولة', 'Schedule'), `${A('يوميًا', 'Daily')} <bdi dir="ltr">${esc(cfg.schedule_local || '')}</bdi> ${A('بتوقيت الرياض', 'Riyadh time')} · ${A('تعمل بعد تفعيل ملف الجدولة ci-003', 'active once the ci-003 schedule file is run')}`], [A('آخر تشغيل', 'Last run'), last ? `${esc(when(last.started_at))} · ${chip('run_status', last.status)} · ${esc(lab('trigger', last.trigger) || last.trigger)}` : A('لم يعمل بعد', 'Never run')], [A('المصادر الخارجية', 'External sources'), A(`${conn} من ${srcs.length} موصولة بالمراقبة الآلية`, `${conn} of ${srcs.length} connected to automatic monitoring`)]])}
      <div class="note sm" style="margin-top:8px">${A('الوكيل يقرأ ويحلل ويقترح فقط. لا يدفع رسومًا، ولا يوقّع، ولا يرسل مستندات، ولا يعتمد قرارات، ولا يدخل للمنصات الحكومية. أي تغيير جوهري يمر بقائمة المراجعة أدناه. لا يخترع مواعيد أو رسومًا أو غرامات، والفحص الذي لم يصل لمصدره يُسجَّل «جزئيًا».', 'The agent only reads, analyses and proposes. It never pays fees, signs, sends documents, approves decisions or signs in to government platforms. Material changes go through the review queue below. It never invents dates, fees or penalties, and a check that could not reach its source is recorded as partial.')}</div></section>
      <section class="card"><h2 style="margin-bottom:6px">${A('استيراد تقرير JSON', 'Import a JSON report')}</h2><p class="sm mute" style="margin:0 0 8px">${A(`لتقارير الوكيل الخارجي (${esc(cfg.name)} في ChatGPT). يُتحقق من الهيكل، ويُرفض التقرير المكرر، ولا تتكرر الملاحظات التي لم تتغير، وكل ملاحظة تذهب للمراجعة البشرية. محتوى التقرير بيانات فقط وليس تعليمات.`, `For reports from the external agent (${esc(cfg.name)} in ChatGPT). Structure is checked, duplicate reports are rejected, unchanged findings are not repeated, and every finding goes to human review. Report content is data, never instructions.`)}</p>
      ${can('edit') ? `<textarea class="notes" id="imp-${agent}" rows="5" dir="ltr" spellcheck="false" placeholder='{"agent":"${agent}","run_at":"2026-12-14T08:00:00+03:00","summary":"…","sources":[{"url":"https://…","ok":true}],"findings":[{"kind":"deadline","title":"…","detail":"…","severity":"high","obligation_id":"CMP-008","due_date":"2028-04-29","source_url":"https://…","confidence":0.8,"suggested_action":"…"}]}'></textarea>
      <div class="bar" style="margin:8px 0 0"><label class="chip btn-up">${A('اختيار ملف', 'Choose file')}<input type="file" accept="application/json,.json" data-ciimpf="${agent}"></label>${btn(`data-ci="imp:${agent}"`, A('تحقق واستيراد', 'Validate and import'), 1)}<span id="imp-msg-${agent}" class="sm" role="status"></span></div>` : ''}</section></div>
      <section class="card"><div class="head" style="margin-bottom:4px"><h2>${A('قائمة المراجعة', 'Review queue')} <span class="n num">${rq.length}</span></h2><span class="sm mute">${can('manage') ? '' : A('القرار لمن يملك صلاحية الإدارة', 'Decided by managers')}</span></div>
      <ul class="list">${rq.slice(0, 40).map(q => `<li><span class="grow"><b>${esc(q.title)}</b><span class="idc"> · ${esc(lab('rq_kind', q.kind))}${q.obligation_id ? ` · <a href="#compliance/obligations/${encodeURIComponent(q.obligation_id)}">${esc(q.obligation_id)}</a>` : ''}${q.opportunity_id ? ` · <a href="#opps/all/${encodeURIComponent(q.opportunity_id)}">${esc(q.opportunity_id)}</a>` : ''}</span>${q.detail ? `<div class="t-out">${esc(q.detail)}</div>` : ''}${q.proposed && q.proposed.suggested_action ? `<div class="t-out">${A('المقترح: ', 'Proposed: ')}${esc(q.proposed.suggested_action)}${q.proposed.source_url ? ' · ' + linkify(q.proposed.source_url) : ''}${q.proposed.confidence != null ? ' · ' + A('الثقة ', 'confidence ') + Math.round(q.proposed.confidence * 100) + '%' : ''}</div>` : ''}</span>${can('manage') ? `<span class="acts">${btn(`data-ci="rq:approved:${q.id}"`, A('اعتماد', 'Approve'))}${btn(`data-ci="rq:rejected:${q.id}"`, A('رفض', 'Reject'))}</span>` : ''}</li>`).join('') || `<li class="mute">${A('لا شيء بانتظار المراجعة.', 'Nothing waiting for review.')}</li>`}</ul></section>
      <section><h2 style="margin-bottom:10px">${A('سجل التشغيل', 'Run history')}</h2><div class="tbl scroll" tabindex="0"><table class="stack"><thead><tr><th>${A('البدء', 'Started')}</th><th>${A('النوع', 'Trigger')}</th><th>${A('الحالة', 'Status')}</th><th>${A('المصادر', 'Sources')}</th><th>${A('الجديد', 'New')}</th><th>${A('الملخص', 'Summary')}</th><th>${A('النموذج والتكلفة', 'Model & cost')}</th></tr></thead><tbody>
      ${runs.slice(0, 30).map(r => `<tr><td data-l="${A('البدء', 'Started')}" class="sm">${esc(when(r.started_at))}</td><td data-l="${A('النوع', 'Trigger')}" class="sm">${esc(lab('trigger', r.trigger))}</td><td data-l="${A('الحالة', 'Status')}">${chip('run_status', r.status)}</td><td data-l="${A('المصادر', 'Sources')}" class="num sm">${r.sources_checked} / ${r.sources_failed ? `<span class="late">${r.sources_failed} ${A('فشل', 'failed')}</span>` : 0}</td><td data-l="${A('الجديد', 'New')}" class="num">${r.findings_new}</td><td data-l="${A('الملخص', 'Summary')}" class="sm">${esc(r.summary || r.error || '')}</td><td data-l="${A('النموذج والتكلفة', 'Model & cost')}" class="sm">${r.model ? esc(r.model) : A('قواعد ثابتة، بلا نموذج', 'Deterministic, no model')}${r.cost_usd != null ? ` · $${fmt(r.cost_usd, 4)}` : ''}${r.tokens_in != null ? ` · ${fmt(r.tokens_in)}/${fmt(r.tokens_out)} tok` : ''}</td></tr>`).join('') || `<tr><td colspan="7" class="mute">${A('لم يعمل بعد.', 'No runs yet.')}</td></tr>`}</tbody></table></div></section>
      <section class="grid2"><div class="card"><h2 style="margin-bottom:6px">${A('الملاحظات المكتشفة', 'Findings')}</h2><ul class="list">${finds.slice(0, 20).map(f => `<li><span class="grow"><b>${esc(f.title)}</b>${f.detail ? `<div class="t-out">${esc(f.detail)}</div>` : ''}<span class="idc">${esc(when(f.created_at))}${f.source_url ? ' · ' + linkify(f.source_url) : ''}</span></span>${f.severity ? chip('severity', f.severity) : ''}</li>`).join('') || `<li class="mute">—</li>`}</ul></div>
      <div class="card"><h2 style="margin-bottom:6px">${A('صحة المصادر', 'Source health')}</h2><ul class="list">${srcs.map(s => `<li><span class="grow">${esc(C.LANG === 'en' && s.name_en ? s.name_en : s.name_ar)} <span class="idc">${esc(lab('access_method', s.access_method))}${s.last_success_at ? ' · ✓ ' + esc(when(s.last_success_at)) : ''}${s.last_error ? ' · ' + esc(s.last_error) : ''}</span></span>${chip('src_status', s.status)}</li>`).join('')}</ul>
      ${agent === 'guardian' ? `<h3 style="margin:12px 0 4px">${A('قواعد التنبيه', 'Alert rules')}</h3><ul class="list">${T.rules.map(r => `<li><span class="grow"><b>${esc(C.LANG === 'en' ? r.name_en || r.name_ar : r.name_ar)}</b><div class="t-out">${(r.offsets || []).slice().sort((a, b) => b.days - a.days).map(x => `${x.days}${A('ي', 'd')}: ${esc(lab('level', x.level).replace(/ \(.*\)$/, ''))}`).join(' · ')} · ${A('مهمة عند ', 'task at ')}${r.task_at_days}${A(' يومًا', 'd')}</div></span>${can('manage') ? btn(`data-ci="rule:edit:${esc(r.id)}"`, A('تعديل', 'Edit')) : ''}</li>`).join('')}</ul>` : weightsHtml()}</div></section>`;
  }
  E.trigger = { scheduled: ['مجدول', 'Scheduled'], manual: ['يدوي', 'Manual'], import: ['استيراد', 'Import'], profile_change: ['تغير الملف', 'Profile change'] };
  function weightsHtml() {
    const w = (byId('cfg', 'radar') || {}).weights || {};
    return `<h3 style="margin:12px 0 4px">${A('أوزان التقييم (من 100)', 'Scoring weights (of 100)')}</h3>${kvs([[A('الأهلية والملاءمة', 'Eligibility & fit'), w.fit], [A('القيمة الاقتصادية', 'Economic value'), w.value], [A('الأهمية الاستراتيجية', 'Strategic importance'), w.strategic], [A('عامل الوقت', 'Timing'), w.time], [A('سهولة التقديم', 'Ease of applying'), w.ease]].map(([a, b]) => [a, `<span class="num">${b ?? '—'}</span>`]))}${can('manage') ? btn('data-ci="weights"', A('تعديل الأوزان', 'Edit weights')) : ''}`;
  }

  /* =================================================================== OPPORTUNITIES */
  C.V.opps = function () {
    if (!CI.level || !CI.loaded) return notReady();
    const r = route(); const tab = r.tab || 'overview';
    const pend = T.rq.filter(q => q.status === 'pending' && q.opportunity_id).length;
    const tabs = [['', A('نظرة عامة', 'Overview')], ['all', A('جميع الفرص', 'All'), T.opp.length], ['sources', A('الجهات والبرامج', 'Sources'), T.src.length], ['eligible', A('مؤهلة أو قريبة', 'Eligible or close'), T.opp.filter(o => ['eligible', 'missing_requirements'].includes(o.eligibility_status)).length],
      ['applications', A('طلبات التقديم', 'Applications')], ['returns', A('العائد المالي', 'Financial return')], ['radar', A('تقارير Radar', 'Radar'), pend || '']];
    const body = { overview: oOverview, all: () => oList(T.opp), sources: oSources, eligible: () => oList(T.opp.filter(o => ['eligible', 'missing_requirements'].includes(o.eligibility_status)), true), applications: oKanban, returns: oReturns, radar: () => agentPage('radar') }[tab] || oOverview;
    let dr = ''; if (r.id && ['all', 'eligible', 'applications'].includes(tab)) dr = oppDrawer(r.id, tab); if (r.id && tab === 'sources') dr = srcDrawer(r.id);
    return `<div class="band"><div class="wrap ci">${C.head(A('الفرص والمزايا', 'Opportunities & benefits'), A('رصد فرص الدعم والتمويل والمزايا وتقييم أهلية كروڤ لها. الرصد ليس أهلية، والموافقة ليست استلامًا.', 'Track support, funding and benefits and Crewv\'s eligibility. Discovery is not eligibility; approval is not receipt.'),
      (can('edit') ? btn('data-ci="run:radar"', A('تشغيل Radar الآن', 'Run Radar now')) : '') + (can('edit') ? btn('data-ci="opp:new"', '+ ' + A('فرصة', 'Opportunity'), 1) : ''))}${sub('opps', tabs, r.tab)}${body()}</div></div>${dr}`;
  };
  function oOverview() {
    const d = CI.dash && CI.dash.opportunities || {}; const f = CI.dash && CI.dash.finance || {};
    const top = T.opp.filter(o => !['closed', 'expired', 'withdrawn', 'rejected', 'not_eligible', 'benefit_received'].includes(o.stage)).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 8);
    const closing = T.opp.filter(o => o.close_date && o.close_date >= today() && !['closed', 'expired', 'withdrawn', 'rejected'].includes(o.stage)).sort((a, b) => a.close_date.localeCompare(b.close_date)).slice(0, 6);
    return `<div class="ns ci-ns">${kpi(d.total ?? '—', A('فرص مرصودة', 'Tracked'), '', '#opps/all')}${kpi(d.open ?? '—', A('مفتوحة للتقديم (حسب البيانات)', 'Open to apply (per data)'), '', '#opps/all')}${kpi(d.eligible ?? '—', A('مؤهلة', 'Eligible'), '', '#opps/eligible')}${kpi(d.missing_requirements ?? '—', A('تحتاج استكمال متطلبات', 'Missing requirements'), d.missing_requirements ? 'warn' : '', '#opps/eligible')}${kpi(d.closing_30 ?? '—', A('تغلق خلال 30 يومًا', 'Closing in 30 days'), d.closing_30 ? 'warn' : '', '#opps/all')}${kpi(d.submitted ?? '—', A('طلبات مقدمة', 'Applications submitted'), '', '#opps/applications')}${kpi(d.approved ?? '—', A('طلبات مقبولة', 'Applications approved'), '', '#opps/applications')}</div>
      <div class="ns ci-ns money">${kpi(f.received_support == null ? '—' : fmt(f.received_support), A('دعم نقدي مستلم ر.س', 'Cash support received SAR'), '', '#opps/returns')}${kpi(f.refunds_received == null ? '—' : fmt(f.refunds_received), A('رسوم مستردة ر.س', 'Fees refunded SAR'), '', '#opps/returns')}${kpi(f.realized_savings == null ? '—' : fmt(f.realized_savings), A('توفير محقق ر.س', 'Realized savings SAR'), '', '#opps/returns')}${kpi(f.credits_granted == null ? '—' : `${fmt(f.credits_granted)} / ${fmt(f.credits_used || 0)}`, A('أرصدة تقنية: متاحة / مستخدمة', 'Tech credits: granted / used'), '', '#opps/returns')}${kpi(f.approved_support == null ? '—' : fmt(f.approved_support), A('دعم معتمد لم يُستلم ر.س', 'Approved, not received SAR'), '', '#opps/returns')}</div>
      <p class="sm mute">${A('القروض والاستثمارات والمنح والخصومات والأرصدة تُعرض منفصلة، ولا تُجمع في رقم واحد.', 'Loans, investments, grants, discounts and credits are shown separately and never summed together.')}</p>
      <section class="grid2"><div class="card"><div class="head" style="margin-bottom:4px"><h2>${A('الأعلى تقييمًا', 'Top scored')}</h2><a class="sm" href="#opps/all">${A('كل الفرص', 'All')}</a></div><ul class="list">${top.map(o => `<li><span class="score num" title="${A('التقييم من 100', 'Score of 100')}">${o.score ?? '—'}</span><span class="grow"><a class="tl t-title" href="#opps/all/${encodeURIComponent(o.id)}">${esc(o.program)}</a><br><span class="idc">${esc(o.entity || '')} · ${esc(lab('category_opp', o.category))}</span></span>${chip('eligibility_status', o.eligibility_status)}</li>`).join('') || `<li class="mute">—</li>`}</ul></div>
      <div class="card"><h2 style="margin-bottom:4px">${A('تغلق قريبًا', 'Closing soon')}</h2><ul class="list">${closing.map(o => `<li><span class="when num">${C.dshort(o.close_date)}</span><span class="grow"><a class="tl t-title" href="#opps/all/${encodeURIComponent(o.id)}">${esc(o.program)}</a>${!o.close_date_verified ? ` <span class="pv">${A('الموعد غير مؤكد', 'Date unverified')}</span>` : ''}</span>${chip('stage', o.stage)}</li>`).join('') || `<li class="mute">${A('لا مواعيد إغلاق مسجلة.', 'No closing dates recorded.')}</li>`}</ul></div></section>`;
  }
  function oList(list, eligibleView) {
    const q = (UIv('pq', '') || '').trim().toLowerCase(); const cat = UIv('pc', '');
    const l = list.filter(o => (!q || [o.id, o.program, o.entity, o.description, o.notes].join(' ').toLowerCase().includes(q)) && (!cat || o.category === cat)).sort((a, b) => (b.score || 0) - (a.score || 0));
    const mode = UIv('pv', 'table'); const base = eligibleView ? 'opps/eligible' : 'opps/all';
    const body = mode === 'cards' ? `<div class="grid3">${l.map(o => `<a class="card ocard" href="#${base}/${encodeURIComponent(o.id)}"><div class="idc">${esc(o.id)} · ${esc(lab('category_opp', o.category))}</div><h3>${esc(o.program)}</h3><p class="sm mute" style="margin:2px 0 8px">${esc(o.entity || '')}</p><div class="chips">${chip('eligibility_status', o.eligibility_status)}${chip('stage', o.stage)}</div><p class="sm" style="margin:8px 0 0">${A('التقييم', 'Score')} <b class="num">${o.score ?? '—'}</b>${o.close_date ? ' · ' + A('يغلق ', 'closes ') + dl(o.close_date) : ''}</p></a>`).join('')}</div>`
      : `<div class="tbl scroll" tabindex="0"><table class="stack"><thead><tr><th>ID</th><th>${A('البرنامج', 'Program')}</th><th>${A('التصنيف', 'Category')}</th><th>${A('التقييم', 'Score')}</th><th>${A('الأهلية', 'Eligibility')}</th><th>${A('المرحلة', 'Stage')}</th><th>${A('الحد الأعلى', 'Max support')}</th><th>${A('الإغلاق', 'Closes')}</th><th>${A('المسؤول', 'Owner')}</th></tr></thead><tbody>
      ${l.map(o => `<tr><td data-l="ID" class="idc">${esc(o.id)}</td><td data-l="${A('البرنامج', 'Program')}"><a class="tl t-title" href="#${base}/${encodeURIComponent(o.id)}">${esc(o.program)}</a><div class="t-out">${esc(o.entity || '')}</div></td><td data-l="${A('التصنيف', 'Category')}" class="sm">${esc(lab('category_opp', o.category))}</td><td data-l="${A('التقييم', 'Score')}"><span class="score num">${o.score ?? '—'}</span></td><td data-l="${A('الأهلية', 'Eligibility')}">${chip('eligibility_status', o.eligibility_status)}</td><td data-l="${A('المرحلة', 'Stage')}">${chip('stage', o.stage)}</td><td data-l="${A('الحد الأعلى', 'Max support')}">${money(o.max_support)}</td><td data-l="${A('الإغلاق', 'Closes')}">${o.close_date ? dueTxt(o.close_date) + (!o.close_date_verified ? ' <span class="pv">*</span>' : '') : '—'}</td><td data-l="${A('المسؤول', 'Owner')}" class="sm">${esc(PN(o.owner_person))}</td></tr>`).join('') || `<tr><td colspan="9" class="mute">${eligibleView ? A('لا فرص مؤهلة أو قريبة من الأهلية بعد. الفرص غير المؤهلة تبقى في «جميع الفرص» مع أسبابها.', 'No eligible or nearly eligible opportunities yet. Not-eligible ones stay under “All” with their reasons.') : A('لا فرص.', 'No opportunities.')}</td></tr>`}</tbody></table></div>`;
    return `<div class="bar"><input type="search" data-cif="pq" value="${esc(UIv('pq', ''))}" placeholder="${A('ابحث…', 'Search…')}" aria-label="${A('بحث', 'Search')}"><select data-cif="pc" aria-label="${A('التصنيف', 'Category')}"><option value="">${A('التصنيف: الكل', 'Category: all')}</option>${opts('category_opp').map(([k, v]) => `<option value="${k}"${cat === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select><span style="margin-inline-start:auto" class="sm mute num">${l.length}</span>${viewToggle('pv', [['table', A('جدول', 'Table')], ['cards', A('بطاقات', 'Cards')]])}</div>${body}`;
  }
  const KSTAGES = ['discovered', 'under_review', 'eligibility_assessment', 'eligible', 'preparing_application', 'submitted', 'under_evaluation', 'approved', 'benefit_received', 'closed'];
  function oKanban() {
    const side = ['missing_requirements', 'not_eligible', 'upcoming', 'expired', 'rejected', 'withdrawn'];
    return `<div class="kan" style="--n:${KSTAGES.length}">${KSTAGES.map(s => { const l = T.opp.filter(o => o.stage === s); return `<div class="col" data-ciddrop="${s}"><h2 class="h3"><span>${esc(lab('stage', s))}</span><span class="mute num">${l.length}</span></h2>${l.map(o => `<div class="tc" draggable="${can('edit')}" data-cidrag="${esc(o.id)}"><a class="t-title tl" href="#opps/applications/${encodeURIComponent(o.id)}">${esc(o.program)}</a><div class="m"><span>${esc(PN(o.owner_person))}</span>${o.close_date ? `<span>${C.dshort(o.close_date)}</span>` : ''}<span class="num">${o.score ?? ''}</span></div><div style="margin-top:4px">${chip('eligibility_status', o.eligibility_status)}</div>${can('edit') ? `<select class="cell" data-cistage="${esc(o.id)}" aria-label="${A('نقل إلى', 'Move to')}">${opts('stage').map(([k, v]) => `<option value="${k}"${o.stage === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''}</div>`).join('')}</div>`; }).join('')}</div>
      <section class="card"><h2 style="margin-bottom:6px">${A('حالات خارج المسار', 'Off-path states')}</h2><ul class="list">${T.opp.filter(o => side.includes(o.stage)).map(o => `<li><span class="grow"><a class="tl" href="#opps/applications/${encodeURIComponent(o.id)}">${esc(o.program)}</a></span>${chip('stage', o.stage)}</li>`).join('') || `<li class="mute">—</li>`}</ul></section>`;
  }
  function oppDrawer(id, tab) {
    const o = byId('opp', id); const close = '#opps/' + tab; if (!o) return drawer(id, '—', close);
    const reqs = T.req.filter(r => r.opportunity_id === id).sort((a, b) => a.sort - b.sort);
    const reasons = new Map((o.eligibility_reasons || []).map(x => [x.ar, x.result]));
    const ed = can('edit'); const apps = T.apps.filter(a => a.opportunity_id === id); const bens = T.ben.filter(b => b.opportunity_id === id); const tasks = tasksFor(id);
    const facts = factsLocal();
    const reqRes = r => reasons.has(r.label_ar) ? reasons.get(r.label_ar) : (o.eligibility_status === 'unknown' ? 'unknown' : 'met');
    const sp = o.score_parts || {};
    const b = `<div class="chips" style="margin-bottom:10px">${chip('eligibility_status', o.eligibility_status)}${chip('stage', o.stage)}${o.priority ? `<span class="st st-${o.priority === 'P0' ? 'r' : 'g'}"><i>•</i>${esc(o.priority)}</span>` : ''}<span class="score num" title="${A('التقييم من 100', 'Score of 100')}">${o.score ?? '—'}</span></div>
      ${o.notes ? `<p class="note" style="margin:0 0 10px">${esc(o.notes)}</p>` : ''}
      ${ed ? `<label class="sm mute">${A('المرحلة', 'Stage')} <select class="cell" data-cistage="${esc(id)}">${opts('stage').map(([k, v]) => `<option value="${k}"${o.stage === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>` : ''}
      ${sect(A('تقييم الأهلية', 'Eligibility'), (reqs.length ? `<ul class="list">${reqs.map(r => { const res = reqRes(r); return `<li><span class="grow">${esc(C.LANG === 'en' && r.label_en ? r.label_en : r.label_ar)}${r.mandatory ? '' : ` <span class="idc">(${A('اختياري', 'optional')})</span>`}<div class="t-out">${A('بيانات الشركة: ', 'Company data: ')}${esc(factTxt(facts[r.fact]))}${!r.verified ? ` · <span class="pv">${A('الشرط غير مؤكد من المصدر الرسمي', 'Condition not confirmed from the official source')}</span>` : ''}</div></span>${chip('result', res)}${can('manage') ? btn(`data-ci="req:edit:${r.id}"`, A('تعديل', 'Edit')) : ''}</li>`; }).join('')}</ul>` : `<p class="empty-s">${A('لا شروط مسجلة، لذلك الأهلية «غير معروفة». أضف الشروط من المصدر الرسمي.', 'No conditions recorded, so eligibility is “unknown”. Add them from the official source.')}</p>`)
        + `<p class="sm mute">${A('لا تُصنَّف الشركة مؤهلة ما دام أي شرط إلزامي غير معروف أو غير مستوفى أو غير مؤكد.', 'Never eligible while any mandatory condition is unknown, unmet or unconfirmed.')}</p>`, ed ? btn(`data-ci="req:new:${esc(id)}"`, '+ ' + A('شرط', 'Condition')) : '')}
      ${sect(A('البيانات', 'Details'), kvs([[A('البرنامج', 'Program'), esc(o.program)], [A('الجهة', 'Entity'), esc(o.entity || '')], [A('المصدر', 'Source'), o.source_id ? `<a href="#opps/sources/${encodeURIComponent(o.source_id)}">${esc((byId('src', o.source_id) || {}).name_ar || o.source_id)}</a>` : '—'], [A('التصنيف', 'Category'), esc(lab('category_opp', o.category))], [A('نوع الدعم', 'Benefit type'), esc(lab('benefit_type', o.benefit_type))], [A('الوصف', 'Description'), esc(o.description || '')], [A('القيمة المحتملة', 'Potential value'), money(o.potential_value)], [A('الحد الأعلى للدعم', 'Max support'), money(o.max_support)], [A('الإعلان', 'Announced'), dl(o.announce_date)], [A('فتح التسجيل', 'Opens'), dl(o.open_date)], [A('الإغلاق', 'Closes'), o.close_date ? dueTxt(o.close_date) + (!o.close_date_verified ? ` <span class="pv">${A('غير مؤكد', 'Unverified')}</span>` : '') : '—'], [A('رابط التقديم', 'Apply link'), linkify(o.apply_url)], [A('المصدر الرسمي', 'Official source'), linkify(o.official_source)], [A('المستندات المطلوبة', 'Required documents'), esc((o.required_docs || []).join('، '))], [A('المسؤول', 'Owner'), esc(PN(o.owner_person))], [A('الإجراءات المطلوبة', 'Required actions'), esc(o.required_actions || '')], [A('الجهد التقديري', 'Effort'), esc(lab('effort', o.effort))], [A('الأهمية الاستراتيجية', 'Strategic (1-5)'), o.strategic ?? '—'], [A('القيمة المعتمدة', 'Approved value'), money(o.approved_value)], [A('القيمة المستلمة / المستفاد منها', 'Received / realized'), money(o.received_value)], [A('آخر تحقق', 'Last verified'), o.last_verified_at ? esc(when(o.last_verified_at)) : '—']]))}
      ${sect(A('مكونات التقييم', 'Score breakdown'), kvs([[A('الأهلية والملاءمة', 'Fit'), sp.fit], [A('القيمة', 'Value'), sp.value], [A('الاستراتيجية', 'Strategic'), sp.strategic], [A('الوقت', 'Timing'), sp.time], [A('السهولة', 'Ease'), sp.ease]].map(([a, v]) => [a, `<span class="num">${v ?? '—'}</span>`])))}
      ${sect(A('المهام', 'Tasks'), tasks.length ? `<ul class="list">${tasks.map(t => `<li><span class="grow">${C.tlink(t)}<br><span class="idc">${esc(PN(t.assignee))} · ${C.dshort(t.due)}</span></span>${C.pill(t.status)}</li>`).join('')}</ul>` : `<p class="empty-s">—</p>`, ed && C.canEdit('tasks') ? btn(`data-ci="task:opp:${esc(id)}"`, '+ ' + A('مهمة تقديم', 'Application task')) : '')}
      ${sect(A('طلبات التقديم', 'Applications'), apps.length ? `<ul class="list">${apps.map(a => `<li><span class="grow">${esc(lab('app_status', a.status))} ${a.reference_no ? '· ' + dl(a.reference_no) : ''}<div class="t-out">${A('قُدّم ', 'Submitted ')}${dl(a.submitted_at)}${a.decided_at ? ' · ' + A('القرار ', 'decided ') + dl(a.decided_at) : ''}${a.requested_value != null ? ' · ' + money(a.requested_value) : ''} ${esc(a.notes || '')}</div></span>${ed ? btn(`data-ci="app:edit:${a.id}"`, A('تعديل', 'Edit')) : ''}</li>`).join('')}</ul>` : `<p class="empty-s">—</p>`, ed ? btn(`data-ci="app:new:${esc(id)}"`, '+ ' + A('طلب', 'Application')) : '')}
      ${sect(A('العائد', 'Benefits'), bens.length ? `<ul class="list">${bens.map(b => `<li><span class="grow">${esc(lab('benefit_kind', b.kind))} · ${money(b.amount)}<div class="t-out">${dl(b.benefit_date)}${b.txn_id ? ' · ' + A('قيد المالية ', 'ledger ') + esc(b.txn_id) : ''}${b.original_txn_id ? ' · ' + A('يسترد ', 'refunds ') + esc(b.original_txn_id) : ''} ${esc(b.note || '')}</div></span></li>`).join('')}</ul>` : `<p class="empty-s">${A('لا عائد مسجل. الموافقة وحدها لا تُحتسب استلامًا.', 'Nothing recorded. Approval alone is not receipt.')}</p>`, ed ? btn(`data-ci="ben:new:${esc(id)}"`, '+ ' + A('عائد', 'Benefit')) : '')}
      ${sect(A('المستندات', 'Documents'), docList(docsFor('opportunity', id), 'opportunity', id), ed ? linkPicker('opportunity', id) : '')}
      ${sect(A('سجل التحديثات', 'Change history'), histHtml('opportunities', id))}`;
    return drawer(`${id} · ${o.program}`, b, close, (ed ? btn(`data-ci="opp:edit:${esc(id)}"`, A('تعديل', 'Edit')) : '') + (can('manage') ? btn(`data-ci="opp:del:${esc(id)}"`, A('حذف', 'Delete')) : ''));
  }
  E.app_status = { preparing: ['قيد التجهيز', 'Preparing'], submitted: ['مقدَّم', 'Submitted'], under_evaluation: ['قيد التقييم', 'Under evaluation'], approved: ['مقبول', 'Approved'], rejected: ['مرفوض', 'Rejected'], withdrawn: ['مسحوب', 'Withdrawn'] };
  const factTxt = v => v == null ? A('غير معروف', 'unknown') : v === true ? A('نعم', 'yes') : v === false ? A('لا', 'no') : Array.isArray(v) ? (v.length ? v.join('، ') : A('لا شيء', 'none')) : String(v);
  function factsLocal() {
    const p = T.prof[0] || {}; const tot = p.employees_saudi == null || p.employees_non_saudi == null ? null : p.employees_saudi + p.employees_non_saudi;
    return { company_age_days: p.cr_issue_date ? LIB.days(p.cr_issue_date, today()) : null, cr_status: p.cr_status, legal_form: p.legal_form_code, owner_is_saudi: p.owner_is_saudi, owner_legal_share: p.owner_legal_share, activity_class: p.activity_class, activity_codes: p.activity_codes, activity_codes_known: p.activity_codes == null ? null : p.activity_codes.length > 0, employees_total: tot, employees_saudi: p.employees_saudi, revenue_annual: p.revenue_annual_sar, establishment_size: p.establishment_size, size_certificate: p.size_certificate, bank_account_open: p.bank_account_status == null ? null : p.bank_account_status === 'open', gosi_registered: p.gosi_registered, qiwa_subscription: p.qiwa_subscription, vat_registered: p.vat_registered, hq_city: p.hq_city, hq_country: p.hq_country, national_address_known: p.national_address == null ? null : true, product_stage: p.product_stage, documents: [...new Set(T.docs.filter(d => ['uploaded', 'verified'].includes(d.status)).map(d => d.category))] };
  }
  const FACTS = () => [['company_age_days', A('عمر الشركة بالأيام', 'Company age (days)')], ['cr_status', A('حالة السجل', 'CR status')], ['legal_form', A('الشكل القانوني', 'Legal form')], ['owner_is_saudi', A('ملكية سعودية', 'Saudi-owned')], ['owner_legal_share', A('نسبة المالك', 'Owner share')], ['activity_class', A('فئة النشاط', 'Activity class')], ['activity_codes_known', A('رموز النشاط معروفة', 'Activity codes known')], ['employees_total', A('عدد الموظفين', 'Employees')], ['employees_saudi', A('الموظفون السعوديون', 'Saudi employees')], ['revenue_annual', A('الإيرادات', 'Revenue')], ['establishment_size', A('حجم المنشأة', 'Size')], ['size_certificate', A('شهادة حجم المنشأة', 'Size certificate')], ['bank_account_open', A('حساب بنكي مفتوح', 'Bank account open')], ['gosi_registered', A('مسجلة بالتأمينات', 'GOSI registered')], ['qiwa_subscription', A('اشتراك قوى', 'Qiwa subscription')], ['vat_registered', A('مسجلة بالضريبة', 'VAT registered')], ['hq_city', A('مدينة المقر', 'HQ city')], ['product_stage', A('مرحلة المنتج', 'Product stage')], ['documents', A('المستندات المتوفرة (تصنيف)', 'Documents held (category)')]];
  function editReq(oppId, rid) {
    const r = rid ? T.req.find(x => x.id === rid) : { opportunity_id: oppId, op: 'is_true', mandatory: true, achievable: true, verified: false, sort: T.req.filter(x => x.opportunity_id === oppId).length + 1 };
    const fields = [['label_ar', A('الشرط بالعربية', 'Condition (Arabic)'), 't', null, { req: 1, full: 1 }], ['label_en', A('الشرط بالإنجليزية', 'Condition (English)'), 't', null, { full: 1 }], ['fact', A('يُقارن مع', 'Compared with'), 'sx', FACTS()], ['op', A('الشرط', 'Rule'), 's', 'op'],
      ['value', A('القيمة (رقم أو نص أو قائمة JSON)', 'Value (number, text or JSON list)'), 't'], ['mandatory', A('إلزامي؟', 'Mandatory?'), 'b'], ['achievable', A('يمكن للشركة استيفاؤه؟', 'Can the company meet it?'), 'b'],
      ...(can('manage') ? [['verified', A('الشرط مؤكد من المصدر الرسمي؟', 'Confirmed from the official source?'), 'b']] : []), ['source_url', A('رابط المصدر', 'Source link'), 'url'], ['sort', A('الترتيب', 'Order'), 'n']];
    form(rid ? A('تعديل شرط', 'Edit condition') : A('شرط أهلية جديد', 'New eligibility condition'), fields, { ...r, value: r.value == null ? '' : typeof r.value === 'string' ? r.value : JSON.stringify(r.value) }, async v => {
      let val = v.value; if (val != null) { try { val = JSON.parse(val); } catch (e) { /* plain text */ } }
      const row = { ...v, value: val, opportunity_id: oppId, mandatory: v.mandatory !== false, achievable: v.achievable !== false, sort: Math.round(v.sort || 0) };
      if (!can('manage')) delete row.verified; else row.verified = v.verified === true;
      await run(rid ? C.sb.from('opportunity_requirements').update(row).eq('id', rid) : C.sb.from('opportunity_requirements').insert(row), A('تم الحفظ، وأُعيد تقييم الأهلية', 'Saved; eligibility re-evaluated'), ['req', 'opp']);
    });
  }
  function editOpp(id) {
    const o = id ? byId('opp', id) : { id: nextId('OPP', T.opp), stage: 'discovered', category: 'grant', owner_person: C.UI.me, close_date_verified: false };
    const fields = [['id', 'ID', 'id', null, { req: 1, ro: !!id }], ['program', A('اسم البرنامج', 'Program'), 't', null, { req: 1 }], ['entity', A('الجهة', 'Entity'), 't'], ['source_id', A('المصدر', 'Source'), 'sx', [['', '—'], ...T.src.map(s => [s.id, s.name_ar])]],
      ['category', A('التصنيف', 'Category'), 's', 'category_opp'], ['benefit_type', A('نوع الدعم', 'Benefit type'), 's', 'benefit_type', { blank: 1 }], ['description', A('الوصف', 'Description'), 'ta'], ['potential_value', A('القيمة المحتملة ر.س', 'Potential value SAR'), 'n'], ['max_support', A('الحد الأعلى للدعم ر.س', 'Max support SAR'), 'n'],
      ['announce_date', A('تاريخ الإعلان', 'Announced'), 'd'], ['open_date', A('فتح التسجيل', 'Opens'), 'd'], ['close_date', A('الإغلاق', 'Closes'), 'd'], ['close_date_verified', A('موعد الإغلاق مؤكد من المصدر الرسمي؟', 'Closing date confirmed officially?'), 'b'],
      ['apply_url', A('رابط التقديم الرسمي', 'Official apply link'), 'url'], ['official_source', A('المصدر الرسمي', 'Official source'), 'url'], ['required_docs', A('المستندات المطلوبة (مفصولة بفواصل)', 'Required documents (comma separated)'), 'arr'], ['owner_person', A('المسؤول عن التقديم', 'Owner'), 'person'],
      ['required_actions', A('الإجراءات المطلوبة', 'Required actions'), 'ta'], ['effort', A('الجهد التقديري', 'Effort'), 's', 'effort', { blank: 1 }], ['strategic', A('الأهمية الاستراتيجية 1-5', 'Strategic 1-5'), 'n'], ['priority', A('الأولوية', 'Priority'), 'sx', [['', '—'], ['P0', 'P0'], ['P1', 'P1'], ['P2', 'P2']]], ['stage', A('المرحلة', 'Stage'), 's', 'stage'], ['notes', A('ملاحظات', 'Notes'), 'ta']];
    form(id ? A('تعديل الفرصة', 'Edit opportunity') : A('فرصة جديدة', 'New opportunity'), fields, o, async v => {
      if (v.strategic != null) v.strategic = Math.max(1, Math.min(5, Math.round(v.strategic)));
      v.close_date_verified = v.close_date_verified === true;
      const ok = await run(id ? C.sb.from('opportunities').update(v).eq('id', id) : C.sb.from('opportunities').insert(v), A('تم الحفظ، وقُيّمت الفرصة', 'Saved and evaluated'), ['opp', 'req']);
      if (ok && !id) location.hash = 'opps/all/' + encodeURIComponent(v.id);
    }, A('الرصد ليس أهلية: الأهلية تُحسب من شروط الفرصة وبيانات الملف المؤسسي.', 'Discovery is not eligibility: eligibility is computed from the conditions and the company profile.'));
  }
  function oSources() {
    return `<div class="tbl scroll" tabindex="0"><table class="stack"><thead><tr><th>${A('الجهة', 'Source')}</th><th>${A('الموقع الرسمي', 'Website')}</th><th>${A('المراقبة', 'Watches')}</th><th>${A('آلية الوصول', 'Access')}</th><th>${A('الدورية', 'Every')}</th><th>${A('آخر نجاح', 'Last success')}</th><th>${A('آخر فشل', 'Last failure')}</th><th>${A('الحالة', 'Status')}</th></tr></thead><tbody>
      ${T.src.map(s => `<tr><td data-l="${A('الجهة', 'Source')}"><a class="tl t-title" href="#opps/sources/${encodeURIComponent(s.id)}">${esc(C.LANG === 'en' && s.name_en ? s.name_en : s.name_ar)}</a></td><td data-l="${A('الموقع الرسمي', 'Website')}">${linkify(s.website)}${s.website && !s.url_verified ? ` <span class="pv">${A('غير مؤكد', 'Unverified')}</span>` : ''}</td><td data-l="${A('المراقبة', 'Watches')}" class="sm">${esc(lab('watch_for', s.watch_for))}</td><td data-l="${A('آلية الوصول', 'Access')}" class="sm">${esc(lab('access_method', s.access_method))}</td><td data-l="${A('الدورية', 'Every')}" class="sm num">${s.check_every_hours}${A(' س', 'h')}</td><td data-l="${A('آخر نجاح', 'Last success')}" class="sm">${s.last_success_at ? esc(when(s.last_success_at)) : '—'}</td><td data-l="${A('آخر فشل', 'Last failure')}" class="sm">${s.last_failure_at ? esc(when(s.last_failure_at)) + `<div class="t-out late">${esc(s.last_error || '')}</div>` : '—'}</td><td data-l="${A('الحالة', 'Status')}">${chip('src_status', s.status)}</td></tr>`).join('')}</tbody></table></div>
      <p class="sm mute" style="margin-top:10px">${A('«مراقبة الصفحة» تفحص صفحة البرامج أو الأخبار دوريًا وتكتشف التغيير، وتحتاج تفعيل pg_net في Supabase. لا يُستخرج أي شرط أو موعد آليًا: التغيير يُعرض للمراجعة. الحسابات الرسمية على منصات التواصل تُتابع عبر تقارير الوكيل الخارجي فقط.', '“Page monitor” checks the programs or news page and detects changes; it needs pg_net enabled in Supabase. No condition or date is extracted automatically: changes go to review. Official social accounts are followed through the external agent reports only.')}</p>`;
  }
  function srcDrawer(id) {
    const s = byId('src', id); const close = '#opps/sources'; if (!s) return drawer(id, '—', close);
    const snaps = T.snaps.filter(x => x.source_id === id).slice(0, 15);
    const b = `${chip('src_status', s.status)}${kvs([[A('الموقع الرسمي', 'Website'), linkify(s.website)], [A('صفحة البرامج', 'Programs page'), linkify(s.programs_url)], [A('صفحة الأخبار', 'News page'), linkify(s.news_url)], [A('الحسابات الرسمية', 'Official accounts'), Object.entries(s.social || {}).map(([k, v]) => esc(k) + ': ' + linkify(v)).join('<br>') || '—'], [A('آلية الوصول', 'Access'), esc(lab('access_method', s.access_method))], [A('دورية الفحص', 'Check every'), s.check_every_hours + A(' ساعة', ' hours')], [A('آخر فحص ناجح', 'Last success'), s.last_success_at ? esc(when(s.last_success_at)) : '—'], [A('آخر فحص فاشل', 'Last failure'), s.last_failure_at ? esc(when(s.last_failure_at)) + ' · ' + esc(s.last_error || '') : '—'], [A('فرص من هذا المصدر', 'Opportunities from it'), T.opp.filter(o => o.source_id === id).map(o => `<a href="#opps/all/${encodeURIComponent(o.id)}">${esc(o.program)}</a>`).join('، ') || '—']])}
      ${sect(A('سجل الفحص والتغييرات', 'Checks and changes'), snaps.length ? `<ul class="act">${snaps.map(x => `<li><span>${x.ok == null ? A('بانتظار الاستجابة', 'Waiting for response') : x.ok ? `✓ HTTP ${x.status_code}${x.changed ? ' · <b>' + A('تغيّر المحتوى', 'content changed') + '</b>' : ''}${x.page_title ? ' · ' + esc(x.page_title) : ''}` : `<span class="late">✕ ${esc(x.error || '')}</span>`}</span><time>${esc(when(x.fetched_at || x.requested_at))}</time></li>`).join('')}</ul>` : `<p class="empty-s">${A('لم يُفحص بعد.', 'Not checked yet.')}</p>`)}
      ${sect(A('سجل التحديثات', 'Change history'), histHtml('opportunity_sources', id))}`;
    return drawer(s.name_ar, b, close, can('edit') ? btn(`data-ci="src:edit:${esc(id)}"`, A('تعديل', 'Edit')) : '');
  }
  function editSrc(id) {
    const s = byId('src', id);
    const fields = [['name_ar', A('الاسم', 'Name'), 't', null, { req: 1 }], ['name_en', A('الاسم بالإنجليزية', 'English name'), 't'], ['website', A('الموقع الرسمي', 'Website'), 'url'], ['programs_url', A('صفحة البرامج', 'Programs page'), 'url'], ['news_url', A('صفحة الأخبار', 'News page'), 'url'],
      ['social_txt', A('الحسابات الرسمية (منصة=رابط، سطر لكل حساب)', 'Official accounts (platform=link, one per line)'), 'ta'], ['url_verified', A('الروابط مؤكدة؟', 'Links verified?'), 'b'], ['access_method', A('آلية الوصول', 'Access method'), 's', 'access_method'], ['watch_for', A('يراقب', 'Watches'), 's', 'watch_for'], ['check_every_hours', A('دورية الفحص بالساعات', 'Check every (hours)'), 'n'], ['status', A('الحالة', 'Status'), 'sx', [['active', lab('src_status', 'active')], ['paused', lab('src_status', 'paused')], ['not_configured', lab('src_status', 'not_configured')]]]];
    form(A('تعديل المصدر', 'Edit source'), fields, { ...s, social_txt: Object.entries(s.social || {}).map(([k, v]) => `${k}=${v}`).join('\n') }, async v => {
      const social = {}; for (const line of String(v.social_txt || '').split('\n')) { const [k, ...rest] = line.split('='); const u = rest.join('=').trim(); if (k && k.trim() && /^https:\/\//.test(u)) social[k.trim().slice(0, 30)] = u; }
      delete v.social_txt; v.social = social; v.url_verified = v.url_verified === true; v.check_every_hours = Math.max(1, Math.round(v.check_every_hours || 24));
      if (v.access_method === 'http_monitor' && !(v.programs_url || v.news_url || v.website)) return toast(A('المراقبة تحتاج رابطًا', 'Monitoring needs a link'));
      await run(C.sb.from('opportunity_sources').update(v).eq('id', id), A('تم الحفظ', 'Saved'), ['src']);
    });
  }
  function oReturns() {
    const f = CI.dash && CI.dash.finance || {};
    const rows = [['budgeted', A('الرسوم الحكومية المتوقعة (مخصصات)', 'Expected government fees (budgeted)'), f.expected_fees], ['actual', A('الرسوم المدفوعة فعليًا', 'Fees actually paid'), f.paid_fees], ['approved', A('دعم معتمد (لم يُستلم)', 'Approved support (not received)'), f.approved_support], ['received', A('دعم مستلم', 'Support received'), f.received_support], ['refund', A('رسوم مستردة فعليًا', 'Fees actually refunded'), f.refunds_received], ['saving', A('توفير محقق', 'Realized savings'), f.realized_savings], ['potential', A('فائدة محتملة (فرص غير منتهية)', 'Potential benefit (open opportunities)'), f.potential_benefit], ['credits', A('أرصدة تقنية ممنوحة / مستخدمة', 'Tech credits granted / used'), f.credits_granted == null ? null : `${fmt(f.credits_granted)} / ${fmt(f.credits_used || 0)}`], ['loan', A('قروض (تمويل مسترد، ليس دعمًا)', 'Loans (repayable, not support)'), f.loans], ['equity', A('استثمار مقابل ملكية', 'Equity investment'), f.equity]];
    return `<section class="card"><h2 style="margin-bottom:6px">${A('الأثر المالي، كل بند منفصل', 'Financial impact, each line separate')}</h2><table class="mini fin">${rows.map(([k, l, v]) => `<tr><th scope="row">${l}</th><td class="num">${v == null ? '—' : typeof v === 'string' ? v : fmt(v)}</td></tr>`).join('')}</table>
      <p class="sm mute">${A('قيمة الفرصة غير المعتمدة لا تُحتسب إيرادًا. الدعم والاسترداد المستلم نقدًا يُقيَّد في دفتر المالية كإيراد مرة واحدة، والمسترد يُربط بالمصروف الأصلي.', 'An unapproved opportunity is never income. Cash support and refunds received are booked once in the finance ledger, and a refund is linked to its original expense.')}</p></section>
      <section><div class="head" style="margin-bottom:10px"><h2>${A('سجل العائد', 'Benefits register')}</h2>${can('edit') ? btn('data-ci="ben:new:"', '+ ' + A('عائد', 'Benefit'), 1) : ''}</div><div class="tbl scroll" tabindex="0"><table class="stack"><thead><tr><th>${A('النوع', 'Kind')}</th><th>${A('المبلغ', 'Amount')}</th><th>${A('التاريخ', 'Date')}</th><th>${A('الفرصة', 'Opportunity')}</th><th>${A('الالتزام', 'Obligation')}</th><th>${A('قيد المالية', 'Ledger')}</th><th>${A('ملاحظة', 'Note')}</th></tr></thead><tbody>
      ${T.ben.map(b => `<tr><td data-l="${A('النوع', 'Kind')}">${esc(lab('benefit_kind', b.kind))}</td><td data-l="${A('المبلغ', 'Amount')}">${money(b.amount)}</td><td data-l="${A('التاريخ', 'Date')}">${dl(b.benefit_date)}</td><td data-l="${A('الفرصة', 'Opportunity')}">${b.opportunity_id ? `<a href="#opps/all/${encodeURIComponent(b.opportunity_id)}">${esc((byId('opp', b.opportunity_id) || {}).program || b.opportunity_id)}</a>` : '—'}</td><td data-l="${A('الالتزام', 'Obligation')}">${b.obligation_id ? `<a href="#compliance/obligations/${encodeURIComponent(b.obligation_id)}">${esc(b.obligation_id)}</a>` : '—'}</td><td data-l="${A('قيد المالية', 'Ledger')}" class="sm">${esc(b.txn_id || '')}${b.original_txn_id ? ` ← ${esc(b.original_txn_id)}` : ''}</td><td data-l="${A('ملاحظة', 'Note')}" class="sm">${esc(b.note || '')}</td></tr>`).join('') || `<tr><td colspan="7" class="mute">${A('لا عائد مسجل بعد.', 'Nothing recorded yet.')}</td></tr>`}</tbody></table></div></section>`;
  }
  const CASH = new Set(['received_support', 'fee_refund']);
  function newBenefit(oppId) {
    const expenses = C.L('txns').filter(t => t.kind !== 'in').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const fields = [['kind', A('النوع', 'Kind'), 's', 'benefit_kind'], ['amount', A('المبلغ ر.س', 'Amount SAR'), 'n', null, { req: 1 }], ['benefit_date', A('التاريخ', 'Date'), 'd'],
      ['opportunity_id', A('الفرصة', 'Opportunity'), 'sx', [['', '—'], ...T.opp.map(o => [o.id, o.id + ' · ' + o.program])]], ['obligation_id', A('الالتزام (للرسوم المستردة)', 'Obligation (for refunds)'), 'sx', [['', '—'], ...T.obl.map(o => [o.id, o.id + ' · ' + o.name_ar])]],
      ['original_txn_id', A('المصروف الأصلي المسترد', 'Original expense refunded'), 'sx', [['', '—'], ...expenses.map(t => [t.id, `${t.id} · ${t.date || ''} · ${fmt(t.amount)} · ${t.party || t.category || ''}`])]],
      ['book', A('قيّد المبلغ المستلم نقدًا في دفتر المالية كإيراد؟', 'Book cash received in the finance ledger as income?'), 'b'], ['note', A('ملاحظة', 'Note'), 'ta']];
    form(A('تسجيل عائد', 'Record a benefit'), fields, { kind: 'approved_support', opportunity_id: oppId || '', benefit_date: today(), book: true }, async v => {
      if (v.amount == null || v.amount < 0) return toast(A('أدخل مبلغًا صحيحًا', 'Enter a valid amount'));
      if (v.kind === 'fee_refund' && !v.original_txn_id && !v.obligation_id) return toast(A('اربط الاسترداد بالمصروف الأصلي أو بالالتزام', 'Link the refund to its original expense or obligation'));
      const book = v.book === true && CASH.has(v.kind) && C.canEdit('txns'); delete v.book;
      let txn = null;
      if (book) {
        txn = C.newId('TX');
        const ok = await C.put('txns', txn, { date: v.benefit_date || today(), kind: 'in', amount: v.amount, status: 'مدفوع', category: v.kind === 'fee_refund' ? A('استرداد رسوم', 'Fee refund') : A('دعم حكومي', 'Government support'), party: (byId('opp', v.opportunity_id) || {}).entity || null, note: `${lab('benefit_kind', v.kind)}${v.original_txn_id ? ' ← ' + v.original_txn_id : ''}`, ci_ref: v.opportunity_id || v.obligation_id || null });
        if (!ok) return;
      }
      await run(C.sb.from('opportunity_benefits').insert({ ...v, txn_id: txn }), v.kind === 'approved_support' ? A('سُجّل الدعم المعتمد، ولا يُحتسب مستلمًا', 'Approved support recorded; not counted as received') : A('تم التسجيل', 'Recorded'), ['ben', 'opp']);
    }, A('«دعم معتمد» لا يدخل الرصيد. القروض والاستثمار لا تُقيَّد كإيراد.', '“Approved support” never enters the balance. Loans and equity are not booked as income.'));
  }
  function newPayment(oblId) {
    const txs = C.L('txns').filter(t => t.kind !== 'in' && !T.pay.some(p => p.txn_id === t.id)).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const fields = [['kind', A('النوع', 'Kind'), 's', 'pay_kind'], ['amount', A('المبلغ ر.س', 'Amount SAR'), 'n'], ['vat', A('الضريبة', 'VAT'), 'n'], ['pay_date', A('التاريخ', 'Date'), 'd'], ['invoice_no', A('رقم الفاتورة', 'Invoice no.'), 't'],
      ['txn_id', A('حركة موجودة في دفتر المالية (تمنع التكرار)', 'Existing ledger transaction (prevents duplicates)'), 'sx', [['', A('— لا يوجد', '— none')], ['__new', A('إنشاء حركة مصروف جديدة', 'Create a new expense')], ...txs.map(t => [t.id, `${t.id} · ${t.date || ''} · ${fmt(t.amount)} · ${t.party || t.category || ''}`])]],
      ['refundable', A('قابلة للاسترداد؟', 'Refundable?'), 'b'], ['note', A('ملاحظة', 'Note'), 'ta']];
    form(A('رسوم الالتزام ', 'Obligation fee ') + oblId, fields, { kind: 'actual', pay_date: today() }, async v => {
      if (v.kind === 'budgeted' && v.txn_id) v.txn_id = null;
      if (v.txn_id === '__new') {
        if (!C.canEdit('txns') || v.amount == null) return toast(A('أدخل المبلغ', 'Enter the amount'));
        const id = C.newId('TX'); const o = byId('obl', oblId);
        const ok = await C.put('txns', id, { date: v.pay_date || today(), kind: 'out', amount: v.amount + (v.vat || 0), status: 'مدفوع', category: A('رسوم حكومية', 'Government fees'), party: (byId('ents', o && o.entity_id) || {}).name_ar || null, note: `${oblId} · ${o ? o.name_ar : ''}${v.invoice_no ? ' · ' + v.invoice_no : ''}`, ci_ref: oblId });
        if (!ok) return; v.txn_id = id;
      }
      const ok = await run(C.sb.from('compliance_payments').insert({ ...v, obligation_id: oblId }), A('تم التسجيل', 'Recorded'), ['pay']);
      if (ok && v.kind === 'actual') await run(C.sb.from('compliance_obligations').update({ payment_status: 'paid', fee_actual: v.amount, invoice_no: v.invoice_no || undefined }).eq('id', oblId), null, ['obl']);
    }, A('المخصص التخطيطي لا يُسجَّل في الدفتر. المدفوع فعليًا يُربط بحركة موجودة أو تُنشأ له حركة واحدة.', 'Budgeted amounts never go to the ledger. Actual payments link to one existing transaction or create one.'));
  }

  /* =================================================================== actions */
  async function act(a, el) {
    const [k, x, y, z] = a.split(':');
    if (k === 'run') { el.disabled = true; const r = await run(C.sb.rpc('ci_run_agent', { p_agent: x }), null); el.disabled = false; if (r && r.status) toast(`${x === 'guardian' ? 'Guardian' : 'Radar'}: ${lab('run_status', r.status)}. ${r.summary || r.error || ''}`); return; }
    if (k === 'obl') { if (x === 'new') return editObligation(); if (x === 'edit') return editObligation(y); if (x === 'del') return confirmDel(el, () => run(C.sb.from('compliance_obligations').delete().eq('id', y), A('تم الحذف', 'Deleted')).then(() => { location.hash = 'compliance/obligations'; })); }
    if (k === 'prof') return editProfile(x === 'new');
    if (k === 'doc') {
      if (x === 'new') return editDoc(); if (x === 'edit') return editDoc(y);
      if (x === 'view' || x === 'dl') return openDoc(y, z, x === 'dl');
      if (x === 'verify') return run(C.sb.from('corporate_documents').update({ status: 'verified' }).eq('id', y), A('اعتُمد المستند كموثّق', 'Document verified'), ['docs']);
      if (x === 'archive') return confirmDel(el, () => run(C.sb.from('corporate_documents').update({ status: 'archived' }).eq('id', y), A('أُرشف المستند', 'Archived'), ['docs']), A('اضغط مرة أخرى للأرشفة', 'Press again to archive'));
    }
    if (k === 'unlink') return run(C.sb.from('document_links').delete().match({ document_id: x, target_type: y, target_id: z }), null, ['links']);
    if (k === 'occ') return completeOcc(y);
    if (k === 'pay') return newPayment(y);
    if (k === 'verif') return newVerification(y);
    if (k === 'task') return newTask(x, y);
    if (k === 'res') { if (x === 'new') return editRes(); if (x === 'edit') return editRes(y); if (x === 'csv') return exportRes(); }
    if (k === 'rq') return run(C.sb.rpc('ci_decide_review', { p_id: y, p_decision: x, p_note: null }), x === 'approved' ? A('اعتُمد. نفّذ التغيير من شاشة السجل المعني.', 'Approved. Apply the change in the related record.') : A('رُفض', 'Rejected'), ['rq', 'finds']);
    if (k === 'imp') return importReport(x);
    if (k === 'rule') return editRule(y);
    if (k === 'weights') return editWeights();
    if (k === 'opp') { if (x === 'new') return editOpp(); if (x === 'edit') return editOpp(y); if (x === 'del') return confirmDel(el, () => run(C.sb.from('opportunities').delete().eq('id', y), A('تم الحذف', 'Deleted')).then(() => { location.hash = 'opps/all'; })); }
    if (k === 'req') return x === 'new' ? editReq(y) : editReq(T.req.find(r => r.id === y).opportunity_id, y);
    if (k === 'app') return x === 'new' ? editApp(y) : editApp(T.apps.find(r => r.id === y).opportunity_id, y);
    if (k === 'ben') return newBenefit(y || '');
    if (k === 'src') return editSrc(y);
    if (k === 'ntf') return run(C.sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', x), null, ['ntf']);
  }
  let pend = null;
  function confirmDel(el, fn, msg) { const k = el.dataset.ci; if (pend !== k) { pend = k; toast(msg || A('اضغط مرة أخرى للتأكيد', 'Press again to confirm')); setTimeout(() => { if (pend === k) pend = null; }, 4000); return; } pend = null; fn(); }
  function completeOcc(occId) {
    const occ = T.occ.find(o => o.id === occId); const o = byId('obl', occ.obligation_id);
    const docs = T.docs.filter(d => d.current_version > 0);
    const fields = [['doc', A('مستند الإثبات (مرفوع)', 'Proof document (uploaded)'), 'sx', [['', can('manage') ? A('— بدون مستند: اعتماد يدوي موثّق', '— none: documented manual approval') : A('— اختر', '— choose')], ...docs.map(d => [d.id, d.id + ' · ' + d.title_ar])]], ['note', A('ملاحظة التنفيذ (إلزامية للاعتماد اليدوي)', 'Completion note (required for manual approval)'), 'ta'], ...(occ.stream === 'expiry' ? [['new_expiry', A('تاريخ الانتهاء الجديد', 'New expiry date'), 'd']] : [])];
    form(A('تسجيل تنفيذ: ', 'Record completion: ') + o.name_ar, fields, {}, async v => {
      if (!v.doc && !can('manage')) return toast(A('أرفق مستند الإثبات، أو اطلب الاعتماد من صاحب صلاحية الإدارة.', 'Attach proof, or ask a manager to approve.'));
      if (!v.doc && !v.note) return toast(A('اكتب ملاحظة الاعتماد اليدوي.', 'Write the manual approval note.'));
      await run(C.sb.rpc('ci_complete_occurrence', { p_occurrence: occId, p_document: v.doc, p_note: v.note, p_new_expiry: v.new_expiry || null }), A('سُجّل التنفيذ', 'Completion recorded'));
    }, A('لا تُغلق الدورة بمرور تاريخها ولا بإنجاز المهمة: تحتاج إثباتًا أو اعتمادًا يدويًا موثقًا. الالتزامات الدورية تنتقل لدورتها التالية تلقائيًا.', 'A cycle never closes because its date passed or its task was done: it needs proof or a documented manual approval. Recurring obligations roll to their next cycle.'));
  }
  function newVerification(oblId) {
    const fields = [['method', A('طريقة التحقق', 'Method'), 'sx', [['official_platform', A('المنصة الرسمية', 'Official platform')], ['document', A('مستند', 'Document')], ['official_source', A('مصدر نظامي رسمي', 'Official legal source')], ['advisor', A('مستشار', 'Advisor')], ['management_statement', A('إفادة الإدارة', 'Management statement')]]], ['result', A('النتيجة', 'Result'), 'sx', [['confirmed', A('مؤكد', 'Confirmed')], ['changed', A('تغيّر', 'Changed')], ['not_confirmed', A('غير مؤكد', 'Not confirmed')]]], ['document_id', A('المستند', 'Document'), 'sx', [['', '—'], ...T.docs.map(d => [d.id, d.id + ' · ' + d.title_ar])]], ['note', A('ملاحظة', 'Note'), 'ta']];
    form(A('تسجيل تحقق', 'Record a verification'), fields, { method: 'official_platform', result: 'confirmed' }, v => run(C.sb.from('compliance_verifications').insert({ ...v, obligation_id: oblId }), A('سُجّل. اعتماد «موثّق» يتم من تعديل الالتزام بصلاحية الإدارة.', 'Recorded. Marking “verified” is done by a manager in the obligation.'), ['ver']));
  }
  function newTask(kind, ref) {
    const o = kind === 'obl' ? byId('obl', ref) : kind === 'opp' ? byId('opp', ref) : byId('res', ref);
    const title = kind === 'obl' ? A('تنفيذ: ', 'Do: ') + o.name_ar : kind === 'opp' ? A('التقديم: ', 'Apply: ') + o.program : A('تنفيذ القرار: ', 'Carry out: ') + o.subject;
    const fields = [['title', A('المهمة', 'Task'), 't', null, { req: 1, full: 1 }], ['assignee', A('المسؤول', 'Owner'), 'person'], ['priority', A('الأولوية', 'Priority'), 'sx', [['P0', 'P0'], ['P1', 'P1'], ['P2', 'P2']]], ['due', A('الموعد', 'Due'), 'd'], ['out', A('معيار الإنجاز', 'Definition of done'), 't', null, { full: 1 }]];
    const proj = C.projects().find(p => p.id === 'COR' || p.code === 'COR');
    form(A('مهمة جديدة مرتبطة', 'New linked task'), fields, { title, assignee: (o.owner_person || C.UI.me), priority: o.priority || (o.severity === 'critical' ? 'P0' : 'P1'), due: kind === 'obl' ? o.internal_target_date || nextDate(o) : o.close_date, out: kind === 'obl' ? A('رفع إثبات التنفيذ في مركز الالتزام', 'Upload proof in the Compliance center') : '' }, async v => {
      const id = C.newId('T'); const src = kind === 'obl' ? 'compliance' : kind === 'opp' ? 'opportunity' : 'governance';
      const ok = await C.put('tasks', id, { ...v, status: 'مفتوحة', created: today(), project: kind === 'opp' ? null : proj ? proj.id : null, ci_src: src, ci_ref: ref });
      if (ok && kind === 'res') await run(C.sb.from('corporate_resolutions').update({ task_ids: [...(o.task_ids || []), id] }).eq('id', ref), null, ['res']);
      if (ok) toast(A('أُنشئت المهمة', 'Task created'), { label: A('فتح', 'Open'), fn: () => { location.hash = 'task-' + encodeURIComponent(id); } });
    });
  }
  function editApp(oppId, id) {
    const a = id ? T.apps.find(x => x.id === id) : { status: 'preparing' };
    const fields = [['status', A('الحالة', 'Status'), 's', 'app_status'], ['reference_no', A('رقم الطلب', 'Application no.'), 't'], ['submitted_at', A('تاريخ التقديم', 'Submitted'), 'd'], ['decided_at', A('تاريخ القرار', 'Decided'), 'd'], ['requested_value', A('المبلغ المطلوب', 'Requested amount'), 'n'], ['notes', A('ملاحظات', 'Notes'), 'ta']];
    form(A('طلب تقديم', 'Application'), fields, a, async v => {
      const ok = await run(id ? C.sb.from('opportunity_applications').update(v).eq('id', id) : C.sb.from('opportunity_applications').insert({ ...v, opportunity_id: oppId }), A('تم الحفظ', 'Saved'), ['apps']);
      const map = { submitted: 'submitted', under_evaluation: 'under_evaluation', approved: 'approved', rejected: 'rejected', withdrawn: 'withdrawn', preparing: 'preparing_application' };
      const o = byId('opp', oppId); if (ok && o && o.stage !== map[v.status] && o.stage !== 'benefit_received') await run(C.sb.from('opportunities').update({ stage: map[v.status] }).eq('id', oppId), null, ['opp']);
    }, A('التقديم نفسه يتم يدويًا على منصة الجهة. النظام لا يقدّم طلبات ولا يرفع مستندات لجهات خارجية.', 'Applying happens by hand on the entity\'s platform. The system never submits applications or uploads documents externally.'));
  }
  function editRule(id) {
    const r = byId('rules', id);
    form(A('قاعدة التنبيه: ', 'Alert rule: ') + r.name_ar, [['offsets', A('المدد (أيام:مستوى) مفصولة بفواصل، المستويات: plan, review, task, owner, ceo, critical', 'Windows (days:level), comma separated; levels: plan, review, task, owner, ceo, critical'), 't', null, { full: 1, req: 1 }], ['task_at_days', A('إنشاء المهمة قبل (أيام)', 'Create the task (days before)'), 'n'], ['escalate_overdue', A('تصعيد التأخير للمراجعة؟', 'Escalate overdue to review?'), 'b']],
      { offsets: (r.offsets || []).map(x => `${x.days}:${x.level}`).join(', '), task_at_days: r.task_at_days, escalate_overdue: r.escalate_overdue }, v => {
        const off = String(v.offsets).split(/[,،]\s*/).map(s => s.split(':')).filter(p => p.length === 2 && /^\d+$/.test(p[0].trim()) && E.level[p[1].trim()]).map(([d, l]) => ({ days: +d, level: l.trim() }));
        if (!off.length) return toast(A('صيغة غير صحيحة', 'Invalid format'));
        return run(C.sb.from('compliance_rules').update({ offsets: off, task_at_days: Math.max(0, Math.round(v.task_at_days ?? 30)), escalate_overdue: v.escalate_overdue !== false }).eq('id', id), A('تم الحفظ', 'Saved'), ['rules']);
      });
  }
  function editWeights() {
    const w = (byId('cfg', 'radar') || {}).weights || {};
    form(A('أوزان تقييم الفرص', 'Opportunity scoring weights'), [['fit', A('الأهلية والملاءمة', 'Eligibility & fit'), 'n'], ['value', A('القيمة الاقتصادية', 'Economic value'), 'n'], ['strategic', A('الأهمية الاستراتيجية', 'Strategic'), 'n'], ['time', A('عامل الوقت', 'Timing'), 'n'], ['ease', A('سهولة التقديم', 'Ease'), 'n']], w, async v => {
      const sum = Object.values(v).reduce((a, b) => a + (b || 0), 0); if (Math.round(sum) !== 100) return toast(A(`المجموع ${sum}، يجب أن يكون 100`, `Total is ${sum}; it must be 100`));
      const ok = await run(C.sb.from('agent_configs').update({ weights: v }).eq('id', 'radar'), null, ['cfg']);
      if (ok) await run(C.sb.rpc('ci_reevaluate'), A('حُفظت الأوزان وأُعيد التقييم', 'Weights saved; re-scored'), ['opp']);
    });
  }
  async function importReport(agent) {
    const ta = $('#imp-' + agent); const msg = $('#imp-msg-' + agent); if (!ta) return;
    const chk = LIB.checkReport(ta.value);
    const MSG = { invalid_json: A('ليس JSON صحيحًا', 'Not valid JSON'), not_object: A('يجب أن يكون كائن JSON', 'Must be a JSON object'), agent: A('حقل agent يجب أن يكون guardian أو radar', 'agent must be guardian or radar'), run_at: A('run_at مطلوب بصيغة تاريخ ووقت', 'run_at date-time is required'), findings: A('findings يجب أن تكون قائمة', 'findings must be an array'), sources: A('sources يجب أن تكون قائمة', 'sources must be an array'), too_large: A('التقرير أكبر من 500 ك.ب', 'Report over 500 KB'), too_many_findings: A('أكثر من 200 ملاحظة', 'More than 200 findings') };
    if (!chk.ok) { msg.className = 'sm late'; msg.textContent = chk.errors.map(e => MSG[e] || (e.startsWith('finding_title') ? A('ملاحظة بلا عنوان رقم ', 'Finding without title #') + e.split(':')[1] : e)).join(' · '); return; }
    if (chk.agent !== agent) { msg.className = 'sm late'; msg.textContent = A('هذا تقرير ', 'This is a report for ') + chk.agent; return; }
    const r = await C.sb.rpc('ci_import_report', { p_report: chk.report });
    if (r.error) { msg.className = 'sm late'; msg.textContent = errText(r.error); return; }
    msg.className = 'sm'; msg.textContent = r.data.status === 'duplicate' ? A('هذا التقرير مستورد سابقًا، لم يُضف شيء.', 'Already imported; nothing added.') : A(`استُورد: ${r.data.findings_new} ملاحظة جديدة، ${r.data.findings_duplicate} مكررة لم تتغير${chk.failedSources ? `، و${chk.failedSources} مصادر فشل فحصها (التشغيل جزئي)` : ''}.`, `Imported: ${r.data.findings_new} new, ${r.data.findings_duplicate} unchanged duplicates${chk.failedSources ? `, ${chk.failedSources} sources failed (partial run)` : ''}.`);
    if (r.data.status !== 'duplicate') ta.value = '';
    const keep = msg.textContent; await refresh(['runs', 'finds', 'rq']); const m2 = $('#imp-msg-' + agent); if (m2) m2.textContent = keep;
  }

  /* ------------------------------------------------------------------ events */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ci],[data-civ],[data-drclose]'); if (!b) return;
    if (b.dataset.drclose != null) { location.hash = b.dataset.drclose.slice(1); return; }
    if (b.dataset.civ) { const [k, ...v] = b.dataset.civ.split(':'); setUIv(k, v.join(':')); C.render(); return; }
    e.preventDefault(); act(b.dataset.ci, b);
  });
  document.addEventListener('input', e => { const el = e.target; if (el.dataset && el.dataset.cif && el.type === 'search') { setUIv(el.dataset.cif, el.value); clearTimeout(el._t); el._t = setTimeout(() => { C.render(); const n = document.querySelector(`[data-cif="${el.dataset.cif}"]`); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 120); } });
  document.addEventListener('change', e => {
    const el = e.target; const d = el.dataset || {};
    if (d.cif && el.tagName === 'SELECT') { setUIv(d.cif, el.value); C.render(); return; }
    if (d.cilink && el.value) { const [type, ...id] = d.cilink.split(':'); run(C.sb.from('document_links').insert({ document_id: el.value, target_type: type, target_id: id.join(':') }), A('رُبط المستند', 'Document linked'), ['links']); return; }
    if (d.cidoclink && el.value) { const [type, ...id] = el.value.split(':'); run(C.sb.from('document_links').insert({ document_id: d.cidoclink, target_type: type, target_id: id.join(':') }), A('تم الربط', 'Linked'), ['links']); return; }
    if (d.cistage) { run(C.sb.from('opportunities').update({ stage: el.value }).eq('id', d.cistage), A('نُقلت الفرصة', 'Moved'), ['opp']); return; }
    if (d.ciup) { upload(d.ciup, el.files[0]); el.value = ''; return; }
    if (d.ciimpf && el.files[0]) { const f = el.files[0]; if (f.size > 500000) { toast(A('الملف أكبر من 500 ك.ب', 'File over 500 KB')); return; } f.text().then(t => { const ta = $('#imp-' + d.ciimpf); if (ta) ta.value = t; }); el.value = ''; }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.querySelector('.drawer') && !$('#dlg').open) { const c = document.querySelector('.dr-x'); if (c) location.hash = c.getAttribute('href').slice(1); } });
  document.addEventListener('dragstart', e => { const c = e.target.closest && e.target.closest('[data-cidrag]'); if (!c) return; if (!can('edit')) { e.preventDefault(); return; } e.dataTransfer.setData('text/plain', 'o:' + c.dataset.cidrag); });
  document.addEventListener('dragover', e => { const c = e.target.closest && e.target.closest('[data-ciddrop]'); if (c) { e.preventDefault(); c.classList.add('drop'); } });
  document.addEventListener('dragleave', e => { const c = e.target.closest && e.target.closest('[data-ciddrop]'); if (c && !c.contains(e.relatedTarget)) c.classList.remove('drop'); });
  document.addEventListener('drop', e => { const c = e.target.closest && e.target.closest('[data-ciddrop]'); if (!c) return; e.preventDefault(); c.classList.remove('drop'); const v = e.dataTransfer.getData('text/plain'); if (!v.startsWith('o:')) return; const id = v.slice(2); const o = byId('opp', id); if (o && o.stage !== c.dataset.ciddrop) run(C.sb.from('opportunities').update({ stage: c.dataset.ciddrop }).eq('id', id), A('نُقلت الفرصة', 'Moved'), ['opp']); });

  /* =================================================================== home / my day / task / finance */
  CI.homeHtml = function () {
    if (!CI.level || !CI.loaded) return '';
    const t = today(); const d = CI.dash || {}; const f = d.finance || {}; const ag = d.agents || {};
    const sevRank = { critical: 0, high: 1, medium: 2, low: 3 };
    const open = T.obl.filter(o => ['applicable', 'unknown'].includes(o.applicability) && !(o.verification_status === 'verified' && ['done', 'current'].includes(o.execution_status) && !['expired', 'missing'].includes(o.document_status)));
    const overdue = T.occ.filter(c => c.status === 'open' && c.due_date < t).map(c => byId('obl', c.obligation_id)).filter(Boolean);
    const risk = overdue[0] || open.slice().sort((a, b) => (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9) || String(nextDate(a) || a.internal_target_date || '9').localeCompare(String(nextDate(b) || b.internal_target_date || '9')))[0];
    const next = T.obl.filter(o => o.applicability === 'applicable' && nextDate(o) && nextDate(o) >= t).sort((a, b) => nextDate(a).localeCompare(nextDate(b)))[0];
    const topOpp = T.opp.filter(o => !['closed', 'expired', 'withdrawn', 'rejected', 'not_eligible', 'benefit_received'].includes(o.stage)).sort((a, b) => (b.score || 0) - (a.score || 0))[0];
    const closing = T.opp.filter(o => o.close_date && o.close_date >= t && !['closed', 'expired', 'withdrawn', 'rejected'].includes(o.stage)).sort((a, b) => a.close_date.localeCompare(b.close_date))[0];
    const realized = (f.received_support || 0) + (f.refunds_received || 0);
    const run1 = r => r ? `${esc(when(r.started_at))} · ${esc(lab('run_status', r.status))}` : A('لم يعمل بعد', 'Never run');
    const tile = (label, val, href, cls) => `<a class="kv ci-t ${cls || ''}" href="${href}"><span>${label}</span><b class="ci-v">${val}</b></a>`;
    return `<section class="card ci-home"><div class="head" style="margin-bottom:8px"><h2>Corporate Intelligence</h2><span class="sm"><a href="#compliance">${A('الالتزام', 'Compliance')}</a> · <a href="#opps">${A('الفرص', 'Opportunities')}</a></span></div><div class="ci-grid">
      ${tile(A('أهم خطر نظامي', 'Top compliance risk'), risk ? esc(nm(risk)) + `<small>${risk.severity ? esc(lab('severity', risk.severity)) + ' · ' : ''}${esc(risk.status_note || lab('applicability', risk.applicability))}</small>` : A('لا شيء مفتوح', 'Nothing open'), risk ? `#compliance/obligations/${encodeURIComponent(risk.id)}` : '#compliance', risk && (overdue.length || risk.severity === 'critical') ? 'bad' : '')}
      ${tile(A('أقرب استحقاق', 'Next due'), next ? esc(nm(next)) + `<small>${dueTxt(nextDate(next))}${!next.dates_verified ? ' · ' + A('بانتظار التحقق', 'pending verification') : ''}</small>` : '—', next ? `#compliance/obligations/${encodeURIComponent(next.id)}` : '#compliance/calendar')}
      ${tile(A('أهم فرصة متاحة', 'Top opportunity'), topOpp ? esc(topOpp.program) + `<small>${A('التقييم ', 'Score ')}${topOpp.score ?? '—'} · ${esc(lab('eligibility_status', topOpp.eligibility_status))}</small>` : '—', topOpp ? `#opps/all/${encodeURIComponent(topOpp.id)}` : '#opps')}
      ${tile(A('أقرب إغلاق لفرصة', 'Next opportunity close'), closing ? esc(closing.program) + `<small>${dueTxt(closing.close_date)}${!closing.close_date_verified ? ' · ' + A('غير مؤكد', 'unverified') : ''}</small>` : '—', closing ? `#opps/all/${encodeURIComponent(closing.id)}` : '#opps', closing && daysTo(closing.close_date) <= 14 ? 'warn' : '')}
      ${tile(A('رسوم خلال 30 يومًا', 'Fees in 30 days'), f.expected_fees_30 == null ? '—' : `<span class="num">${fmt(f.expected_fees_30)}</span> <small>${A('ر.س، مخصص تخطيطي', 'SAR budgeted')}</small>`, '#compliance')}
      ${tile(A('الدعم المحقق', 'Support realized'), `<span class="num">${fmt(realized)}</span> <small>${A('ر.س مستلم ومسترد فعليًا', 'SAR received and refunded')}</small>`, '#opps/returns')}
      ${tile(A('آخر تشغيل Guardian', 'Last Guardian run'), run1(ag.guardian), '#compliance/guardian', ag.guardian && ag.guardian.status === 'failed' ? 'bad' : '')}
      ${tile(A('آخر تشغيل Radar', 'Last Radar run'), run1(ag.radar), '#opps/radar', ag.radar && ag.radar.status === 'failed' ? 'bad' : '')}</div></section>`;
  };
  CI.todayHtml = function (me) {
    if (!CI.level || !CI.loaded || !me) return '';
    const t = today(); const items = [];
    for (const n of T.ntf) if (!n.resolved_at && !n.read_at && n.person_id === me) items.push({ d: n.due_date, h: n.obligation_id ? `#compliance/obligations/${encodeURIComponent(n.obligation_id)}` : `#opps/all/${encodeURIComponent(n.opportunity_id)}`, t: C.LANG === 'en' ? n.title_en || n.title_ar : n.title_ar, c: chip('level', n.level), x: n.id });
    for (const o of T.opp) if ((o.owner_person === me || (!o.owner_person && can('manage'))) && o.close_date && o.close_date >= t && daysTo(o.close_date) <= 14 && ['discovered', 'under_review', 'eligibility_assessment', 'eligible', 'preparing_application', 'missing_requirements'].includes(o.stage))
      items.push({ d: o.close_date, h: `#opps/all/${encodeURIComponent(o.id)}`, t: A('فرصة تغلق قريبًا: ', 'Closing soon: ') + o.program + (!o.close_date_verified ? A(' (الموعد غير مؤكد)', ' (date unverified)') : ''), c: chip('eligibility_status', o.eligibility_status) });
    for (const o of T.opp) if (o.owner_person === me && o.priority === 'P0' && ['discovered', 'under_review', 'eligibility_assessment'].includes(o.stage) && !items.some(i => i.h.endsWith(encodeURIComponent(o.id))))
      items.push({ d: o.close_date, h: `#opps/all/${encodeURIComponent(o.id)}`, t: A('تحقق عاجل: ', 'Urgent check: ') + o.program, c: chip('eligibility_status', o.eligibility_status) });
    const rq = can('manage') ? T.rq.filter(q => q.status === 'pending') : [];
    const ctasks = C.L('tasks').filter(x => x.assignee === me && x.ci_src && x.status !== 'مكتملة' && x.due && x.due <= t);
    if (!items.length && !rq.length && !ctasks.length) return '';
    items.sort((a, b) => String(a.d || '9').localeCompare(String(b.d || '9')));
    return `<section class="sec ci-today"><h2>${A('إجراءات مؤسسية اليوم', 'Corporate actions today')} <span class="n">${items.length + ctasks.length + (rq.length ? 1 : 0)}</span></h2><ul class="dl">
      ${ctasks.map(x => `<li><div class="grow">${C.tlink(x)}<span class="tmeta"><span class="${x.due < t ? 'late' : ''}">${C.dshort(x.due)}</span><span>${x.ci_src === 'compliance' ? A('التزام ', 'Compliance ') : A('فرصة ', 'Opportunity ')}${esc(x.ci_ref || '')}</span></span></div></li>`).join('')}
      ${items.slice(0, 8).map(i => `<li><div class="grow"><a class="t-title tl" href="${i.h}">${esc(i.t)}</a><span class="tmeta">${i.d ? `<span>${C.dshort(i.d)}</span>` : ''}${i.c || ''}</span></div>${i.x ? `<button type="button" class="ic" data-ci="ntf:${i.x}" aria-label="${A('تم الاطلاع', 'Mark seen')}" title="${A('تم الاطلاع', 'Mark seen')}">✓</button>` : ''}</li>`).join('')}
      ${rq.length ? `<li><div class="grow"><a class="t-title tl" href="#compliance/guardian">${A(`${rq.length} عناصر بانتظار مراجعتك`, `${rq.length} items waiting for your review`)}</a><span class="tmeta"><span>${esc(rq.slice(0, 2).map(q => q.title).join(' · '))}</span></span></div></li>` : ''}</ul></section>`;
  };
  CI.taskLinkHtml = function (t) {
    if (!t.ci_ref) return '';
    const o = byId('obl', t.ci_ref), p = byId('opp', t.ci_ref), r = byId('res', t.ci_ref);
    const href = o ? `#compliance/obligations/${encodeURIComponent(t.ci_ref)}` : p ? `#opps/all/${encodeURIComponent(t.ci_ref)}` : r ? `#compliance/governance/${encodeURIComponent(t.ci_ref)}` : t.ci_src === 'opportunity' ? `#opps/all/${encodeURIComponent(t.ci_ref)}` : `#compliance/obligations/${encodeURIComponent(t.ci_ref)}`;
    const name = o ? nm(o) : p ? p.program : r ? r.subject : t.ci_ref;
    return `<section class="card blk"><h2>${t.ci_src === 'opportunity' ? A('مهمة من الفرص', 'Opportunity task') : t.ci_src === 'governance' ? A('مهمة من قرار', 'Resolution task') : A('مهمة من الالتزام', 'Compliance task')}</h2><p style="margin:0"><a class="tl t-title" href="${href}">${esc(t.ci_ref)} · ${esc(name)}</a></p>${o ? `<div class="chips" style="margin-top:6px">${chip('execution_status', o.execution_status)}${chip('verification_status', o.verification_status)}</div>` : ''}${p ? `<div class="chips" style="margin-top:6px">${chip('eligibility_status', p.eligibility_status)}${chip('stage', p.stage)}</div>` : ''}<p class="sm mute" style="margin:6px 0 0">${t.ci_src === 'compliance' ? A('إنجاز المهمة لا يغلق الالتزام: يُسجَّل التنفيذ بإثبات في مركز الالتزام.', 'Completing the task does not close the obligation: record completion with proof in the Compliance center.') : ''}</p>${CI.level ? '' : `<p class="sm mute">${A('ليس لديك وصول للبيانات المؤسسية.', 'You have no access to corporate data.')}</p>`}</section>`;
  };
  CI.financeHtml = function () {
    if (!CI.level || !CI.loaded) return '';
    const f = CI.dash && CI.dash.finance || {};
    const row = (l, v, h) => `<div class="fr"><span>${l}</span><b class="num">${v == null ? '—' : fmt(v)}</b>${h ? `<small class="mute">${h}</small>` : ''}</div>`;
    return `<section class="card ci-fin"><div class="head" style="margin-bottom:6px"><h2>${A('الالتزامات الحكومية والدعم', 'Government fees and support')}</h2><a class="sm" href="#opps/returns">${A('التفاصيل', 'Details')}</a></div><div class="fgrid">
      ${row(A('مخصص الرسوم الحكومية (Budgeted)', 'Government fees budgeted'), f.expected_fees, A('تخطيط، لا يدخل الرصيد', 'planning, not in balance'))}${row(A('رسوم مدفوعة فعليًا (Actual)', 'Fees actually paid'), f.paid_fees, A('مقيدة في الدفتر مرة واحدة', 'booked once in the ledger'))}
      ${row(A('دعم معتمد (Approved)', 'Approved support'), f.approved_support, A('لم يُستلم، لا يدخل الرصيد', 'not received, not in balance'))}${row(A('دعم مستلم (Received)', 'Support received'), f.received_support)}
      ${row(A('رسوم مستردة', 'Fees refunded'), f.refunds_received)}${row(A('توفير محقق (Realized)', 'Realized savings'), f.realized_savings)}${row(A('فائدة محتملة (Potential)', 'Potential benefit'), f.potential_benefit, A('ليست إيرادًا', 'not income'))}
      ${row(A('قروض وتمويل مسترد', 'Loans'), f.loans)}${row(A('استثمار مقابل ملكية', 'Equity'), f.equity)}${row(A('أرصدة تقنية ممنوحة', 'Tech credits granted'), f.credits_granted, f.credits_used != null ? A('المستخدم ', 'used ') + fmt(f.credits_used) : '')}</div></section>`;
  };
})();
