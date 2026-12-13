/* CrewV Office · Corporate Intelligence — pure helpers (browser + Node for tests) */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const ymdUTC = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

  /* ---- Hijri (Umm al-Qura, via the ICU calendar built into the browser) ---- */
  let HF = null;
  function hijriParts(date) {
    HF = HF || new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
    const p = {}; for (const x of HF.formatToParts(date)) if (x.type !== 'literal') p[x.type] = parseInt(x.value, 10);
    return { y: p.year, m: p.month, d: p.day };
  }
  /** '2026-12-13' -> '1448/07/04' */
  function toHijri(ymd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd || '')) return null;
    const h = hijriParts(new Date(ymd + 'T12:00:00Z'));
    return `${h.y}/${pad(h.m)}/${pad(h.d)}`;
  }
  /** '1448/08/04' (or 1448-8-4) -> '2027-01-12'; null when the date does not exist in Umm al-Qura */
  function fromHijri(str) {
    const m = String(str || '').trim().match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
    if (!m) return null;
    const hy = +m[1], hm = +m[2], hd = +m[3];
    if (hm < 1 || hm > 12 || hd < 1 || hd > 30 || hy < 1300 || hy > 1600) return null;
    // estimate, then walk to the exact day
    const est = Date.UTC(622, 6, 19) + ((hy - 1) * 354.36707 + (hm - 1) * 29.530589 + (hd - 1)) * 864e5;
    for (let off = -40; off <= 40; off++) {
      const d = new Date(est + off * 864e5); d.setUTCHours(12, 0, 0, 0);
      const h = hijriParts(d);
      if (h.y === hy && h.m === hm && h.d === hd) return ymdUTC(d);
    }
    return null;
  }

  /* ---- dates ---- */
  const days = (from, to) => (from && to) ? Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 864e5) : null;
  function monthGrid(year, month /* 1-12 */, weekStart /* 0=Sun, 6=Sat */) {
    const first = new Date(Date.UTC(year, month - 1, 1, 12));
    const lead = (first.getUTCDay() - weekStart + 7) % 7;
    const start = new Date(first.getTime() - lead * 864e5);
    const cells = [];
    for (let i = 0; i < 42; i++) { const d = new Date(start.getTime() + i * 864e5); cells.push({ ymd: ymdUTC(d), inMonth: d.getUTCMonth() === month - 1, day: d.getUTCDate() }); }
    while (cells.length > 35 && cells.slice(-7).every(c => !c.inMonth)) cells.splice(-7);
    return cells;
  }

  /* ---- CSV export (Excel friendly, safe against formula injection) ---- */
  function csv(rows) {
    const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  }

  /* ---- uploaded file check by content, not by name ---- */
  function sniff(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const at = (i, arr) => arr.every((x, k) => b[i + k] === x);
    if (at(0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { mime: 'application/pdf', ext: 'pdf' };
    if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', ext: 'png' };
    if (at(0, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: 'jpg' };
    if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return { mime: 'image/webp', ext: 'webp' };
    return null;
  }
  const MAX_FILE = 25 * 1024 * 1024;

  /* ---- agent report (JSON) structure check before sending to the server ---- */
  const KINDS = ['deadline', 'missing_document', 'status_change', 'regulation_change', 'source_change', 'source_failure', 'new_opportunity', 'opportunity_change', 'closing_soon', 'eligibility_change', 'other'];
  function checkReport(text) {
    const errors = [], warnings = [];
    let r;
    if (String(text || '').length > 500000) return { ok: false, errors: ['too_large'], warnings };
    try { r = JSON.parse(text); } catch (e) { return { ok: false, errors: ['invalid_json'], warnings }; }
    if (!r || typeof r !== 'object' || Array.isArray(r)) return { ok: false, errors: ['not_object'], warnings };
    const agent = String(r.agent || '').toLowerCase();
    if (agent !== 'guardian' && agent !== 'radar') errors.push('agent');
    if (!/^\d{4}-\d{2}-\d{2}/.test(r.run_at || '')) errors.push('run_at');
    if (!Array.isArray(r.findings)) errors.push('findings');
    else if (r.findings.length > 200) errors.push('too_many_findings');
    if (r.sources != null && !Array.isArray(r.sources)) errors.push('sources');
    const findings = Array.isArray(r.findings) ? r.findings : [];
    findings.forEach((f, i) => {
      if (!f || typeof f !== 'object' || !String(f.title || '').trim()) errors.push('finding_title:' + (i + 1));
      else {
        if (f.kind && !KINDS.includes(f.kind)) warnings.push('kind:' + (i + 1));
        if (f.source_url && !/^https?:\/\/[^\s<>"]+$/.test(f.source_url)) warnings.push('url:' + (i + 1));
      }
    });
    const sources = Array.isArray(r.sources) ? r.sources : [];
    return { ok: !errors.length, errors, warnings, report: errors.length ? null : r, agent, findings: findings.length, sources: sources.length,
      failedSources: sources.filter(s => !s || s.ok !== true).length };
  }

  const api = { toHijri, fromHijri, days, monthGrid, csv, sniff, MAX_FILE, checkReport, KINDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CILIB = api;
})(typeof self !== 'undefined' ? self : this);
