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

// Load footer social links from the admin-managed profile settings.
app.use(async (req, res, next) => {
  try {
    await admin.ensureTables();
    const result = await admin.pool.query('SELECT linkedin_url, facebook_url, youtube_url, instagram_url, pinterest_url, x_url FROM site_profile WHERE id=1');
    res.locals.footerProfile = result.rows[0] || {};
  } catch (error) {
    console.error('Footer social links load error:', error.message);
    res.locals.footerProfile = {};
  }
  next();
});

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

app.get('/contact/', (req, res) => res.render('contact.html', { sent: req.query.sent === '1' }));

app.post('/contact/', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim();
  const phone = String(req.body.phone || '').trim();
  const message = String(req.body.message || '').trim();

  if (!name || !email || !message) {
    return res.status(400).send('Name, email, and project details are required.');
  }
  if (name.length > 120 || email.length > 254 || phone.length > 40 || message.length > 10000) {
    return res.status(400).send('One or more fields are too long.');
  }

  try {
    await admin.ensureTables();
    await admin.pool.query(
      'INSERT INTO contact_messages (name, email, phone, message) VALUES ($1, $2, $3, $4)',
      [name, email, phone || null, message]
    );
    res.redirect(303, '/contact/?sent=1');
  } catch (error) {
    console.error('Contact message save error:', error.message);
    res.status(500).send('Your message could not be sent. Please try again later.');
  }
});
app.use((req, res) => res.status(404).render('404.html'));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`http://localhost:${port}`));
}
module.exports = app;
