// Local stand-in for Supabase (auth + storage) in front of PostgREST, for end-to-end UI tests only.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');const {Pool}=require('pg');
const SECRET='e2e-secret-e2e-secret-e2e-secret-0123456789';const ROOT=process.argv[2];const DB=process.argv[3]||'crewv_e2e';
// the production policy, with this local server in place of Supabase
const CSP=JSON.parse(fs.readFileSync(path.join(ROOT,'../vercel.json'))).headers.flatMap(h=>h.headers).find(h=>h.key==='Content-Security-Policy').value.replace(/https:\/\/\*\.supabase\.co/g,'http://localhost:8080').replace(/wss:\/\/\*\.supabase\.co/g,'ws://localhost:8080');
const pool=new Pool({connectionString:`postgres://postgres:pg@127.0.0.1:5432/${DB}`});
const b64=o=>Buffer.from(typeof o==='string'?o:JSON.stringify(o)).toString('base64url');
const jwt=c=>{const h=b64({alg:'HS256',typ:'JWT'}),p=b64(c);return h+'.'+p+'.'+crypto.createHmac('sha256',SECRET).update(h+'.'+p).digest('base64url')};
const claims=req=>{const a=(req.headers.authorization||'').replace(/^Bearer /,'');try{const c=JSON.parse(Buffer.from(a.split('.')[1],'base64url'));return c.role==='authenticated'?c:null}catch(e){return null}};
const files=new Map();const body=req=>new Promise(r=>{const b=[];req.on('data',d=>b.push(d));req.on('end',()=>r(Buffer.concat(b)))});
const J=(res,code,o)=>{res.writeHead(code,{'content-type':'application/json','access-control-allow-origin':'*'});res.end(JSON.stringify(o))};
async function asUser(c,sql,args){const cl=await pool.connect();try{await cl.query('begin');await cl.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify(c)]);await cl.query('set local role authenticated');const r=await cl.query(sql,args);await cl.query('commit');return r}catch(e){await cl.query('rollback');throw e}finally{cl.release()}}
const user=u=>({id:u.id,aud:'authenticated',role:'authenticated',email:u.email,email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email'},user_metadata:{},created_at:new Date().toISOString()});
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png'};
http.createServer(async(req,res)=>{try{
  const u=new URL(req.url,'http://x');const p=u.pathname;
  if(req.method==='OPTIONS'){res.writeHead(204,{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'});return res.end()}
  if(p.startsWith('/rest/v1/')){const b=await body(req);const h={...req.headers};delete h.host;const pr=http.request({host:'127.0.0.1',port:3001,path:req.url.slice(8),method:req.method,headers:h},r=>{res.writeHead(r.statusCode,{...r.headers,'access-control-allow-origin':'*'});r.pipe(res)});pr.end(b);return}
  if(p==='/auth/v1/token'){const b=JSON.parse(await body(req));const r=await pool.query('select id,email from auth.users where lower(email)=lower($1)',[b.email]);if(!r.rows[0]||b.password!=='pass1234')return J(res,400,{error:'invalid_grant',error_description:'Invalid login credentials',msg:'Invalid login credentials'});const x=r.rows[0];const exp=Math.floor(Date.now()/1000)+3600;return J(res,200,{access_token:jwt({sub:x.id,email:x.email,role:'authenticated',aud:'authenticated',exp}),token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'r-'+x.id,user:user(x)})}
  if(p==='/auth/v1/user'){const c=claims(req);if(!c)return J(res,401,{msg:'no'});return J(res,200,user({id:c.sub,email:c.email}))}
  if(p==='/auth/v1/logout')return J(res,204,{});
  if(p.startsWith('/auth/v1/'))return J(res,200,{});
  let m;
  if((m=p.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/))){const bucket=m[1],name=decodeURIComponent(m[2]);
    if(req.method==='GET'){const f=files.get(bucket+'/'+name);if(!f||u.searchParams.get('token')!==f.tok)return J(res,400,{error:'invalid'});res.writeHead(200,{'content-type':f.type,...(u.searchParams.has('download')?{'content-disposition':'attachment'}:{})});return res.end(f.buf)}
    const c=claims(req);if(!c)return J(res,400,{error:'Unauthorized'});const r=await asUser(c,'select 1 from storage.objects where bucket_id=$1 and name=$2',[bucket,name]);if(!r.rowCount)return J(res,400,{statusCode:'404',error:'not_found',message:'Object not found'});
    const f=files.get(bucket+'/'+name);f.tok=crypto.randomBytes(8).toString('hex');return J(res,200,{signedURL:`/object/sign/${bucket}/${encodeURIComponent(name).replace(/%2F/g,'/')}?token=${f.tok}`})}
  if((m=p.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/))&&req.method==='POST'){const bucket=m[1],name=decodeURIComponent(m[2]);const c=claims(req);if(!c)return J(res,400,{error:'Unauthorized'});const b=await body(req);
    try{await asUser(c,'insert into storage.objects(bucket_id,name,owner,metadata) values($1,$2,$3,$4)',[bucket,name,c.sub,{size:b.length,mimetype:req.headers['content-type']}])}catch(e){return J(res,400,{statusCode:'403',error:'Unauthorized',message:e.message})}
    files.set(bucket+'/'+name,{buf:b,type:req.headers['content-type']});return J(res,200,{Key:bucket+'/'+name,Id:crypto.randomUUID()})}
  if(p.startsWith('/realtime/')){res.writeHead(404);return res.end()}
  let f=path.join(ROOT,p==='/'?'index.html':p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){res.writeHead(404);return res.end()}
  res.writeHead(200,{'content-type':MIME[path.extname(f)]||'application/octet-stream','content-security-policy':CSP});fs.createReadStream(f).pipe(res)
}catch(e){console.error(e);J(res,500,{message:String(e.message)})}}).listen(8080,()=>console.log('gw on 8080'));
