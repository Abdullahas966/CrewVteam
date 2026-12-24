// Section access + email, through the real UI. Same setup as flow.js, on a fresh database.
const {chromium}=require('playwright');const {execFileSync}=require('child_process');
const q=s=>execFileSync('sudo',['-u','postgres','psql','-d','crewv_e2e','-Atc',s]).toString().trim();
const SH=process.env.SHOTS||'/tmp';let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
async function login(b,email,o={}){const ctx=await b.newContext(o.m?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}:{viewport:{width:1360,height:900}});const pg=await ctx.newPage();pg.errs=[];
 pg.on('pageerror',e=>pg.errs.push(e.message));pg.on('console',m=>{if(m.type()==='error'&&!/realtime|websocket|40\d|fonts\./i.test(m.text()))pg.errs.push(m.text())});
 if(o.lang)await pg.addInitScript(l=>localStorage.setItem('crewv-lang',l),o.lang);
 await pg.goto('http://localhost:8080/'+(o.hash||''));await pg.fill('#gform input[name=email]',email);await pg.fill('#gform input[name=password]','pass1234');await pg.press('#gform input[name=password]','Enter');await pg.waitForSelector('#nav a',{state:'attached'});await pg.waitForTimeout(500);return pg}
const go=async(pg,h)=>{await pg.evaluate(h=>location.hash=h,h);await pg.waitForTimeout(500)};
const nav=pg=>pg.$$eval('#nav a',a=>a.map(x=>x.getAttribute('href').slice(1)).join(','));
const toast=pg=>pg.locator('#toast').textContent();
(async()=>{const b=await chromium.launch();
 let ceo=await login(b,'ceo@test.local');await go(ceo,'users');await ceo.waitForTimeout(600);
 ok(await ceo.locator('[data-team=setup]').count()===1,'email card on users page');
 await ceo.screenshot({path:SH+'/users-1.png',fullPage:true});
 // set Fawz: own tasks, no money
 await ceo.click('[data-edit=people][data-i=fawz]');await ceo.waitForSelector('#pm');
 ok(await ceo.locator('#pm input:checked').count()===7,'current access shown for all sections');
 await ceo.click('[data-pre=own]');await ceo.locator('#pm').scrollIntoViewIfNeeded();await ceo.screenshot({path:SH+'/access.png'});await ceo.click('#dform button[value=ok]');await ceo.waitForTimeout(700);
 ok(q("select data->'perms'->>'tasks'||'/'||(data->'perms'->>'finance')||'/'||(data->>'ci') from records where id='fawz' and collection='people'")==='own/none/none','section access saved');
 await ceo.waitForTimeout(400);
 // viewer: only see tasks+projects
 await ceo.click('[data-edit=people][data-i=hussam]');ok(await ceo.locator('#pm input[value=edit]:not([disabled])').count()===0,'viewer cannot be given edit');
 await ceo.click('#pm label:has([name="perm:finance"][value=none])');await ceo.click('#dform button[value=ok]');await ceo.waitForTimeout(600);
 // email setup
 await ceo.click('[data-team=setup]');await ceo.fill('#dform [name=from_email]','team@crewv.ai');await ceo.fill('#dform [name=key]','wrong');await ceo.click('#dform button[value=ok]');await ceo.waitForTimeout(400);
 ok(/re_/.test(await ceo.locator('#tErr').textContent())&&await ceo.locator('#dlg[open]').count()===1,'bad key explained, form stays open');
 await ceo.fill('#dform [name=key]','re_localtest12345');await ceo.check('#dform [name=enabled]');await ceo.screenshot({path:SH+'/mail-setup.png'});await ceo.click('#dform button[value=ok]');await ceo.waitForTimeout(700);
 ok(q('select enabled from mail_settings')==='t'&&q("select count(*) from vault.secrets")==='1','email switched on, key in vault');
 await ceo.click('[data-team=test]');await ceo.waitForTimeout(700);ok(q("select count(*) from mail_messages where kind='test'")==='1','test email queued');
 // new user -> invite
 await ceo.click('[data-new=people]');await ceo.fill('#dform [name=name]','سارة علي');await ceo.fill('#dform [name=email]','Sara@test.local');
 ok(await ceo.locator('[name="perm:finance"][value=none]').isChecked(),'new user starts without finance');
 await ceo.click('#dform button[value=ok]');await ceo.waitForTimeout(800);await ceo.locator('#toast button').click();await ceo.waitForTimeout(700);
 ok(q("select count(*) from mail_messages where kind='invite' and to_email='sara@test.local'")==='1','invite sent from the toast');
 await ceo.waitForTimeout(1500);await ceo.screenshot({path:SH+'/users-2.png',fullPage:true});
 // assign + comment from the UI
 const other=q("select id from records where collection='tasks' and data->>'assignee'='hussam' and data->>'status'<>'مكتملة' limit 1"),mine=q("select id from records where collection='tasks' and data->>'assignee'='fawz' and data->>'status'<>'مكتملة' limit 1");
 await go(ceo,'task-'+mine);await ceo.fill('#cmt','@'+q("select data->>'name' from records where collection='people' and id='fawz'")+' راجع العقد');await ceo.click('#cform .pri');await ceo.waitForTimeout(600);
 ok(q("select string_agg(kind,',') from mail_events where to_email='fawz@test.local'")==='mention','comment mention queued for email');
 ok(ceo.errs.length===0,'admin: no page errors '+ceo.errs);
 // Fawz
 const f=await login(b,'fawz@test.local');console.log('  nav:',await nav(f));
 ok(await nav(f)==='today,home,projects,tasks,team','own-tasks member: only allowed sections in the menu');
 await go(f,'home');await f.screenshot({path:SH+'/fawz-home.png',fullPage:true});ok(!/Runway/.test(await f.locator('#app').innerText()),'home hides finance figures');
 await go(f,'finance');ok(/غير متاح/.test(await f.locator('#app h1').textContent()),'direct link to finance is refused');
 await go(f,'task-'+other);ok(await f.locator('.ttl').evaluate(e=>e.readOnly)&&await f.locator('[data-del]').count()===0&&await f.locator('dl select:not([disabled])').count()===0,'teammate task is read only');await f.screenshot({path:SH+'/fawz-other.png',fullPage:true});
 ok(await f.locator('#cform').count()===1,'but can comment on it');
 await go(f,'task-'+mine);await f.selectOption('dl select[data-k=status]','قيد التنفيذ');await f.waitForTimeout(600);
 ok(q(`select data->>'status' from records where id='${mine}' and collection='tasks'`)==='قيد التنفيذ','edits own task');ok(await f.locator('dl select[data-k=assignee]').isDisabled(),'cannot reassign own task');
 await go(f,'tasks');await f.click('.head [data-new=tasks]');await f.fill('#dform [name=title]','مهمة جديدة من الاختبار');await f.click('#dform button[value=ok]');await f.waitForTimeout(700);
 ok(q("select data->>'assignee' from records where data->>'title'='مهمة جديدة من الاختبار'")==='fawz','new task goes to self');
 await f.screenshot({path:SH+'/fawz-tasks.png'});const proj=q("select id from records where collection='projects' limit 1");await go(f,'project-'+proj);ok(await f.locator('[data-edit=projects]').count()===0&&!/المصروف/.test(await f.locator('#app').innerText()),'project: no edit, no spend');
 ok(await f.evaluate(async()=>(await CREWV.sb.from('records').select('id').in('collection',['txns','deals','goals','log','settings'])).data.length)===0,'API returns nothing from hidden sections');
 await go(f,'mail');await f.waitForSelector('#dlg[open]');await f.uncheck('#dform [name=digest]');await f.screenshot({path:SH+'/prefs.png'});await f.click('#dform button[value=ok]');await f.waitForTimeout(500);ok(q("select prefs->>'digest' from mail_prefs where email='fawz@test.local'")==='false','own email choices saved');
 ok(f.errs.length===0,'member: no page errors '+f.errs);
 // both edit the same task from stale pages
 await go(ceo,'task-'+mine);await ceo.selectOption('dl select[data-k=priority]','P2');await ceo.waitForTimeout(500);
 ok(q(`select (data->>'status')||(data->>'priority') from records where id='${mine}' and collection='tasks'`)==='قيد التنفيذP2','stale page does not undo a teammate edit');
 // delete refused silently before: now reported
 await ceo.evaluate(()=>0);
 // viewer, English, phone
 const h=await login(b,'hussam@test.local',{m:1,lang:'en'});console.log('  viewer nav:',await nav(h));ok(!/finance/.test(await nav(h)),'viewer: finance hidden');
 await go(h,'tasks');ok(await h.locator('[data-new],[data-edit],[data-star]').count()===0,'viewer: no edit controls');await h.screenshot({path:SH+'/viewer-m.png'});
 for(const s of ['home','projects','team','log','goals','sales'])await go(h,s);ok(h.errs.length===0,'viewer: no page errors '+h.errs);
 const cm=await login(b,'ceo@test.local',{m:1});await go(cm,'users');await cm.waitForTimeout(700);await cm.screenshot({path:SH+'/users-m.png',fullPage:true});await cm.click('[data-edit=people][data-i=fawz]');await cm.waitForTimeout(400);await cm.locator('#pm').scrollIntoViewIfNeeded();await cm.screenshot({path:SH+'/access-m.png'});
 ok(await cm.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#dform').scrollWidth<=document.querySelector('#dform').clientWidth),'phone: nothing overflows');
 console.log('FAILS',fails);await b.close();process.exit(fails?1:0)})().catch(e=>{console.error(e);process.exit(1)});
