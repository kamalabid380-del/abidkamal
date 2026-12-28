const express = require('express');
const nunjucks = require('nunjucks');
const path = require('path');
const { query } = require('./db');
const app = express();
nunjucks.configure(path.join(__dirname, 'views'), { express: app, autoescape: true });
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use('/admin', require('./admin'));
async function loadProjects(){ const r=await query('SELECT * FROM portfolio_projects ORDER BY created_at DESC'); return r.rows; }
app.get('/blogs/',async(req,res,next)=>{try{const r=await query('SELECT * FROM portfolio_posts ORDER BY created_at DESC');res.render('blogs.html',{posts:r.rows});}catch(e){next(e);}});
app.get('/',async(req,res,next)=>{try{res.render('home.html',{projects:await loadProjects()});}catch(e){next(e);}});
app.get('/work/',async(req,res,next)=>{try{const skill=req.query.skill;const r=skill?await query('SELECT * FROM portfolio_projects WHERE $1=ANY(skills) ORDER BY created_at DESC',[skill]):await query('SELECT * FROM portfolio_projects ORDER BY created_at DESC');res.render('work.html',{projects:r.rows,skills:['Social Media Marketing','3D Logo Design'],skill});}catch(e){next(e);}});
app.get('/work/:slug/',async(req,res,next)=>{try{const r=await query('SELECT * FROM portfolio_projects WHERE slug=$1',[req.params.slug]);if(!r.rows[0])return next();res.render('project.html',{project:r.rows[0]});}catch(e){next(e);}});
app.get('/contact/',(req,res)=>res.render('contact.html'));
app.use((req,res)=>res.status(404).render('404.html'));
app.use((err,req,res,next)=>{console.error(err);if(res.headersSent)return next(err);res.status(503).send('The portfolio is temporarily unavailable. Please check the database connection.');});
if(require.main===module){const port=process.env.PORT||3000;app.listen(port,()=>console.log(`http://localhost:${port}`));}
module.exports=app;
