const express = require('express');
const crypto = require('crypto');
const { query, hashPassword } = require('./db');
const router = express.Router();
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(process.env.DATABASE_URL || 'missing-db').digest('hex');
const sign = value => crypto.createHmac('sha256', SECRET).update(value).digest('hex');
function currentAdmin(req) {
  const token = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('ak_admin='));
  if (!token) return null;
  const value = token.slice('ak_admin='.length);
  const dot = value.lastIndexOf('.');
  if (dot < 1) return null;
  const encoded = value.slice(0, dot), signature = value.slice(dot + 1);
  const expected = sign(encoded);
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return Buffer.from(encoded, 'base64url').toString('utf8'); } catch { return null; }
}
function setSession(res, username) {
  const encoded = Buffer.from(username).toString('base64url');
  res.setHeader('Set-Cookie', `ak_admin=${encoded}.${sign(encoded)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`);
}
const page = (res, mode, data={}) => res.render('admin.html', { mode, ...data });
const slugify = value => String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,80);
router.use(async (req,res,next) => {
  try {
    await query('SELECT 1');
    res.locals.admin = currentAdmin(req);
    next();
  } catch (e) {
    console.error('Database connection error:', e.message);
    res.status(503).send('The portfolio database is not connected. Please check DATABASE_URL in Vercel.');
  }
});
router.get('/', async (req,res) => {
  const count = await query('SELECT COUNT(*)::int AS count FROM portfolio_admins');
  if (!count.rows[0].count) return res.redirect('/admin/setup/');
  if (!res.locals.admin) return res.redirect('/admin/login/');
  const [projects,posts] = await Promise.all([
    query('SELECT * FROM portfolio_projects ORDER BY created_at DESC'),
    query('SELECT * FROM portfolio_posts ORDER BY created_at DESC')
  ]);
  page(res,'dashboard',{projects:projects.rows,posts:posts.rows,username:res.locals.admin});
});
router.get('/setup/', async (req,res) => {
  const r = await query('SELECT COUNT(*)::int AS count FROM portfolio_admins');
  if (r.rows[0].count) return res.redirect('/admin/login/');
  page(res,'setup');
});
router.post('/setup/', async (req,res) => {
  const count = await query('SELECT COUNT(*)::int AS count FROM portfolio_admins');
  if (count.rows[0].count) return res.redirect('/admin/login/');
  const username=String(req.body.username||'').trim(), password=String(req.body.password||'');
  if (username.length<3 || username.length>30 || password.length<12) return page(res,'setup',{error:'Username must be 3–30 characters and password must be at least 12 characters.'});
  const salt=crypto.randomBytes(16).toString('hex');
  try {
    const r=await query('INSERT INTO portfolio_admins(username,password_hash,password_salt) VALUES($1,$2,$3) RETURNING username',[username,hashPassword(password,salt),salt]);
    setSession(res,r.rows[0].username); return res.redirect('/admin/');
  } catch(e) {
    console.error(e); return page(res,'setup',{error:'Could not create the admin account. Please try again.'});
  }
});
router.get('/login/', (req,res) => page(res,'login'));
router.post('/login/', async (req,res) => {
  const username=String(req.body.username||'').trim(), password=String(req.body.password||'');
  const r=await query('SELECT * FROM portfolio_admins WHERE username=$1',[username]);
  const u=r.rows[0];
  if (!u || hashPassword(password,u.password_salt)!==u.password_hash) return res.status(401).render('admin.html',{mode:'login',error:'Username or password is incorrect.'});
  setSession(res,u.username); res.redirect('/admin/');
});
router.post('/logout/', (req,res) => { res.setHeader('Set-Cookie','ak_admin=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'); res.redirect('/admin/login/'); });
router.use((req,res,next) => { if (!res.locals.admin) return res.redirect('/admin/login/'); next(); });
router.get('/projects/new/', (req,res) => page(res,'project-form'));
router.post('/projects/', async (req,res) => {
  const title=String(req.body.title||'').trim(), summary=String(req.body.summary||'').trim(), body=String(req.body.body||'').trim(), image=String(req.body.image||'').trim();
  const slug=slugify(req.body.slug||title);
  if (!title || !slug) return page(res,'project-form',{error:'Please enter a project title.'});
  const skills=[String(req.body.skill||'Social Media Marketing')].filter(x=>['Social Media Marketing','3D Logo Design'].includes(x));
  try {
    const p=await query('INSERT INTO portfolio_projects(title,slug,summary,body,image,skills) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[title,slug,summary,body,image,skills]);
    const blogSlug='project-'+slug;
    await query('INSERT INTO portfolio_posts(title,slug,body,linked_project_id) VALUES($1,$2,$3,$4) ON CONFLICT(linked_project_id) DO UPDATE SET title=EXCLUDED.title,body=EXCLUDED.body,updated_at=NOW()',[title,blogSlug,[summary,body].filter(Boolean).join('\n\n'),p.rows[0].id]);
    res.redirect('/admin/');
  } catch(e) { console.error(e); page(res,'project-form',{error:'Could not save project. Check that its URL slug is unique.'}); }
});
router.get('/projects/:id/edit/', async (req,res) => {
  const r=await query('SELECT * FROM portfolio_projects WHERE id=$1',[req.params.id]);
  if(!r.rows[0]) return res.status(404).send('Project not found');
  page(res,'project-form',{project:r.rows[0]});
});
router.post('/projects/:id/', async (req,res) => {
  const title=String(req.body.title||'').trim(), summary=String(req.body.summary||'').trim(), body=String(req.body.body||'').trim(), image=String(req.body.image||'').trim(), slug=slugify(req.body.slug||title);
  const skills=[String(req.body.skill||'Social Media Marketing')].filter(x=>['Social Media Marketing','3D Logo Design'].includes(x));
  try {
    const p=await query('UPDATE portfolio_projects SET title=$1,slug=$2,summary=$3,body=$4,image=$5,skills=$6,updated_at=NOW() WHERE id=$7 RETURNING *',[title,slug,summary,body,image,skills,req.params.id]);
    if(!p.rows[0]) return res.status(404).send('Project not found');
    await query('INSERT INTO portfolio_posts(title,slug,body,linked_project_id) VALUES($1,$2,$3,$4) ON CONFLICT(linked_project_id) DO UPDATE SET title=EXCLUDED.title,body=EXCLUDED.body,updated_at=NOW()',[title,'project-'+slug,[summary,body].filter(Boolean).join('\n\n'),p.rows[0].id]);
    res.redirect('/admin/');
  } catch(e) { console.error(e); res.status(400).send('Could not update project. The slug may already be in use.'); }
});
router.post('/projects/:id/delete/', async (req,res) => { await query('DELETE FROM portfolio_projects WHERE id=$1',[req.params.id]); res.redirect('/admin/'); });
router.get('/posts/new/', (req,res) => page(res,'post-form'));
router.post('/posts/', async (req,res) => {
  const title=String(req.body.title||'').trim(), body=String(req.body.body||'').trim(), slug=slugify(req.body.slug||title);
  try { await query('INSERT INTO portfolio_posts(title,slug,body) VALUES($1,$2,$3)',[title,slug,body]); res.redirect('/admin/'); }
  catch(e) { console.error(e); page(res,'post-form',{error:'Could not save post. Check the title and unique URL slug.'}); }
});
module.exports=router;
