const express = require('express');
const nunjucks = require('nunjucks');
const path = require('path');
const projects = require('./data/projects.json');
const auth = require('./auth');
const admin = require('./admin');

const app = express();
nunjucks.configure(path.join(__dirname, 'views'), { express: app, autoescape: true });
app.use(express.static(path.join(__dirname, 'public')));
app.use(auth);
app.use(admin.router);

// Count public page visits for the analytics dashboard.
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/admin') &&
      !req.path.startsWith('/static') && !req.path.startsWith('/favicon')) {
    admin.pool.query('INSERT INTO site_visits (path) VALUES ($1)', [req.path])
      .catch(error => console.error('Visit tracking error:', error.message));
  }
  next();
});

app.get('/blogs/', (req, res) => res.render('blogs.html', { posts: require('./data/posts.json') }));

app.get('/', async (req, res) => {
  let profile = {
    display_name: 'Abid Kamal',
    image_url: '/static/img/profile.jpg'
  };
  try {
    await admin.ensureTables();
    const result = await admin.pool.query('SELECT * FROM site_profile WHERE id=1');
    if (result.rows[0]) profile = result.rows[0];
  } catch (error) {
    console.error('Profile load error:', error.message);
  }
  res.render('home.html', { projects, profile });
});

app.get('/work/', (req, res) => {
  const skill = req.query.skill;
  const list = skill ? projects.filter(p => p.skills.includes(skill)) : projects;
  const skills = ["Social Media Marketing", "3D Logo Design"];
  res.render('work.html', { projects: list, skills, skill });
});

app.get('/work/:slug/', (req, res, next) => {
  const project = projects.find(p => p.slug === req.params.slug);
  if (!project) return next();
  res.render('project.html', { project });
});

app.get('/contact/', (req, res) => res.render('contact.html'));
app.use((req, res) => res.status(404).render('404.html'));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`http://localhost:${port}`));
}
module.exports = app;
