// Vercel build: copies the site into public/ and writes config.js from environment variables.
// Works with the names set by the Supabase integration on Vercel, or by hand.
const fs = require('fs');
const path = require('path');
const env = process.env;
const pick = (...names) => names.map(n => env[n]).find(v => v && v.trim()) || '';
const url = pick('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
const key = pick('SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY');
const out = path.join(__dirname, 'public');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
for (const f of ['index.html', 'ci.js', 'ci-lib.js', 'ci.css', 'team.js', 'logo.png', 'sym.png', 'vendor/supabase-2.120.0.js']) fs.copyFileSync(path.join(__dirname, f), path.join(out, f));
fs.writeFileSync(path.join(out, 'config.js'), `window.CREWV_CONFIG=${JSON.stringify({ url: url.trim(), key: key.trim() })};\n`);
console.log(url && key ? 'config.js written for ' + url : 'WARNING: Supabase URL/key env vars are missing; the site will show a setup message.');
