const express = require('express');
const { Pool } = require('pg');
const router = express.Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const multer = require('multer');
const projectUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 *  1024 * 1024, files: 1 }
}).single('project_image');

function receiveProjectUpload(req, res, next) {
  projectUpload(req, res, error => {
    if (error) {
      console.error('Project image upload error:', error.message, error.code || '');
      if (error.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).send('Image must be 4 MB or smaller.');
      }
      return res.status(400).send('Project image could not be uploaded. Please try JPG, PNG, WEBP or GIF.');
    }
    next();
  });
}

let tablesReadyPromise = null;

async function ensureTables() {
  if (tablesReadyPromise) return tablesReadyPromise;

  tablesReadyPromise = (async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize schema setup across concurrent Vercel serverless instances.
      await client.query('SELECT pg_advisory_xact_lock(741852, 963258)');

      await client.query(`
        CREATE TABLE IF NOT EXISTS site_visits (
          id BIGSERIAL PRIMARY KEY,
          path TEXT NOT NULL,
          visited_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS site_profile (
          id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
          display_name TEXT NOT NULL DEFAULT 'Abid Kamal',
          email TEXT NOT NULL DEFAULT '',
          contact TEXT NOT NULL DEFAULT '',
          bio TEXT NOT NULL DEFAULT '',
          image_url TEXT NOT NULL DEFAULT ''
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS portfolio_projects (
          id BIGSERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT '',
          image_url TEXT NOT NULL DEFAULT '',
          skills TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''");
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT ''");
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS skills TEXT NOT NULL DEFAULT ''");
      // Normalize legacy ARRAY or TEXT skills columns without array-specific functions.
      await client.query(
        'ALTER TABLE portfolio_projects ALTER COLUMN skills TYPE TEXT USING skills::TEXT'
      );
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()");
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS image_data BYTEA");
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS image_mime TEXT NOT NULL DEFAULT ''");
      await client.query("ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS website_url TEXT NOT NULL DEFAULT ''");

      await client.query(`
        CREATE TABLE IF NOT EXISTS portfolio_posts (
          id BIGSERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          content TEXT NOT NULL DEFAULT '',
          project_id BIGINT UNIQUE REFERENCES portfolio_projects(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query('ALTER TABLE portfolio_posts ADD COLUMN IF NOT EXISTS project_id BIGINT');
      await client.query("ALTER TABLE portfolio_posts ADD COLUMN IF NOT EXISTS content TEXT NOT NULL DEFAULT ''");
      await client.query("ALTER TABLE portfolio_posts ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT ''");
      await client.query('ALTER TABLE portfolio_posts ADD COLUMN IF NOT EXISTS image_data BYTEA');
      await client.query("ALTER TABLE portfolio_posts ADD COLUMN IF NOT EXISTS image_mime TEXT NOT NULL DEFAULT ''");
      await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT');
      await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS contact TEXT');
      await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()');

      await client.query(`
        CREATE TABLE IF NOT EXISTS footer_social_links (
          id BIGSERIAL PRIMARY KEY,
          platform TEXT NOT NULL UNIQUE,
          url TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS contact_messages (
          id BIGSERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          phone TEXT,
          message TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query("ALTER TABLE site_profile ADD COLUMN IF NOT EXISTS linkedin_url TEXT NOT NULL DEFAULT 'https://www.linkedin.com/in/abid-kamal-080924447/'");
      await client.query("ALTER TABLE site_profile ADD COLUMN IF NOT EXISTS facebook_url TEXT NOT NULL DEFAULT 'https://www.facebook.com/profile.php?id=61596157397625'");
      await client.query("ALTER TABLE site_profile ADD COLUMN IF NOT EXISTS youtube_url TEXT NOT NULL DEFAULT 'https://www.youtube.com/channel/UCUEzdClmBR6afj2BpVKgv5A'");
      await client.query("ALTER TABLE site_profile ADD COLUMN IF NOT EXISTS instagram_url TEXT NOT NULL DEFAULT 'https://www.instagram.com/abidkamal.socialmediamarketing/'");
      await client.query("ALTER TABLE site_profile ADD COLUMN IF NOT EXISTS pinterest_url TEXT NOT NULL DEFAULT 'https://www.pinterest.com/kamalabid380/'");
      await client.query("ALTER TABLE site_profile ADD COLUMN IF NOT EXISTS x_url TEXT NOT NULL DEFAULT 'https://x.com/AbidKamalKm1'");
      await client.query("INSERT INTO site_profile (id) VALUES (1) ON CONFLICT (id) DO NOTHING");

      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw error;
    } finally {
      client.release();
    }
  })();

  try {
    await tablesReadyPromise;
  } catch (error) {
    tablesReadyPromise = null;
    throw error;
  }
}
function requireAdmin(req, res, next) {
  if (String(res.locals.user || '').toLowerCase() !== 'abid125') {
    return res.status(403).send('Admin access only.');
  }
  next();
}

router.use('/admin', requireAdmin);

router.get('/admin/', async (req, res) => {
  try {
    await ensureTables();
    const [users, projects, posts, visits, messages, projectList, socialLinks, blogList] = await Promise.all([
      pool.query('SELECT id, username, email, contact, created_at FROM users ORDER BY created_at DESC NULLS LAST'),
      pool.query('SELECT COUNT(*)::int AS count FROM portfolio_projects'),
      pool.query('SELECT COUNT(*)::int AS count FROM portfolio_posts'),
      pool.query("SELECT COUNT(*)::int AS count FROM site_visits WHERE visited_at >= NOW() - INTERVAL '30 days'"),
      pool.query('SELECT id, name, email, phone, message, created_at FROM contact_messages ORDER BY created_at DESC'),
      pool.query('SELECT id, title, slug, description, image_url, skills, website_url, created_at FROM portfolio_projects ORDER BY created_at DESC'),
      pool.query('SELECT id, platform, url FROM footer_social_links ORDER BY sort_order, platform'),
      pool.query('SELECT p.id, p.title, p.slug, p.content, p.project_id, p.created_at, p.image_url FROM portfolio_posts p ORDER BY p.created_at DESC')
    ]);
    const daily = await pool.query(`
      SELECT TO_CHAR(day, 'Mon DD') AS day,
             COALESCE(v.count, 0)::int AS visits
      FROM generate_series(CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE, INTERVAL '1 day') AS day
      LEFT JOIN (
        SELECT DATE(visited_at) AS visit_day, COUNT(*) AS count
        FROM site_visits WHERE visited_at >= CURRENT_DATE - INTERVAL '6 days'
        GROUP BY DATE(visited_at)
      ) v ON v.visit_day = DATE(day)
      ORDER BY day
    `);
    const profile = await pool.query('SELECT * FROM site_profile WHERE id = 1');
    res.render('admin.html', {
      user: res.locals.user,
      users: users.rows,
      messages: messages.rows,
      stats: {
        users: users.rowCount,
        projects: projects.rows[0].count,
        posts: posts.rows[0].count,
        visits: visits.rows[0].count,
        messages: messages.rowCount
      },
      daily: daily.rows,
      profile: profile.rows[0] || {},
      projectList: projectList.rows,
      socialLinks: socialLinks.rows,
      blogList: blogList.rows
    });
  } catch (error) {
    console.error('Admin dashboard error:', error.message);
    res.status(500).send('Admin dashboard could not load. Check the database connection.');
  }
});

router.get('/admin/blogs/:id/edit/', async (req, res) => {
  try {
    await ensureTables();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.sendStatus(404);
    const result = await pool.query(
      'SELECT p.id, p.title, p.content, p.project_id, p.image_url FROM portfolio_posts p WHERE p.id=$1',
      [id]
    );
    if (!result.rows[0]) return res.sendStatus(404);
    res.render('blog-edit.html', { post: result.rows[0] });
  } catch (error) {
    console.error('Blog edit page error:', error.message);
    res.status(500).send('Blog edit page could not be loaded.');
  }
});

router.post('/admin/blogs/:id/edit/', receiveProjectUpload, async (req, res) => {
  try {
    await ensureTables();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).send('Invalid blog ID.');
    const title = String(req.body.title || '').trim();
    const content = String(req.body.content || '').trim();
    const removeImage = req.body.remove_image === 'yes';
    const uploadedImage = req.file ? { mime: req.file.mimetype.toLowerCase(), data: req.file.buffer } : null;
    if (!title) return res.status(400).send('Blog title is required.');
    if (uploadedImage && !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(uploadedImage.mime)) return res.status(400).send('Please upload JPG, PNG, WEBP or GIF image.');
    const current = await pool.query('SELECT project_id FROM portfolio_posts WHERE id=$1', [id]);
    if (!current.rows[0]) return res.sendStatus(404);
    if (uploadedImage) {
      await pool.query('UPDATE portfolio_posts SET title=$1, content=$2, image_url=$3, image_data=$4, image_mime=$5 WHERE id=$6', [title, content, '/blog-image/' + id + '?v=' + Date.now(), uploadedImage.data, uploadedImage.mime, id]);
    } else if (removeImage) {
      await pool.query("UPDATE portfolio_posts SET title=$1, content=$2, image_url='', image_data=NULL, image_mime='' WHERE id=$3", [title, content, id]);
    } else {
      await pool.query('UPDATE portfolio_posts SET title=$1, content=$2 WHERE id=$3', [title, content, id]);
    }
    if (current.rows[0].project_id) await pool.query('UPDATE portfolio_projects SET title=$1, description=$2 WHERE id=$3', [title, content, current.rows[0].project_id]);
    res.redirect('/admin/');
  } catch (error) {
    console.error('Blog update error:', error.message, error.code || '');
    res.status(500).send('Blog could not be updated.');
  }
});

router.post('/admin/messages/:id/delete/', async (req, res) => {
  try {
    await ensureTables();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).send('Invalid message ID.');
    }
    await pool.query('DELETE FROM contact_messages WHERE id = $1', [id]);
    res.redirect('/admin/');
  } catch (error) {
    console.error('Contact message delete error:', error.message);
    res.status(500).send('Contact message could not be deleted.');
  }
});

router.get('/blog-image/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.sendStatus(404);
    const result = await pool.query('SELECT image_data, image_mime FROM portfolio_posts WHERE id=$1', [id]);
    const row = result.rows[0];
    if (!row || !row.image_data || !row.image_mime) return res.sendStatus(404);
    res.set('Content-Type', row.image_mime);
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
    res.send(row.image_data);
  } catch (error) {
    console.error('Blog image load error:', error.message);
    res.sendStatus(404);
  }
});

router.get('/project-image/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.sendStatus(404);
    const result = await pool.query(
      'SELECT image_data, image_mime FROM portfolio_projects WHERE id=$1',
      [id]
    );
    const row = result.rows[0];
    if (!row || !row.image_data || !row.image_mime) return res.sendStatus(404);
    res.set('Content-Type', row.image_mime);
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
    res.send(row.image_data);
  } catch (error) {
    console.error('Project image load error:', error.message);
    res.sendStatus(404);
  }
});


router.post('/admin/projects/new/', receiveProjectUpload, async (req, res) => {
  let client;
  try {
    await ensureTables();
    const fields = req.body || {};
    const title = String(fields.title || '').trim();
    const description = String(fields.description || '').trim();
    const imageUrl = String(fields.image_url || '').trim();
    const websiteUrl = String(fields.website_url || '').trim();
    const skills = String(fields.skills || '').trim();
    const uploadedImage = req.file
      ? { filename: req.file.originalname, mime: req.file.mimetype.toLowerCase(), data: req.file.buffer }
      : null;
    if (uploadedImage) {
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      if (!allowedTypes.includes(uploadedImage.mime)) {
        return res.status(400).send('Please upload JPG, PNG, WEBP or GIF image.');
      }
      if (uploadedImage.data.length > 4 * 1024 * 1024) {
        return res.status(400).send('Image must be 4 MB or smaller.');
      }
    }
    if (!title) return res.status(400).send('Project title is required.');
    if (websiteUrl) { try { const parsed = new URL(websiteUrl); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); } catch (_) { return res.status(400).send('Please enter a valid project website URL starting with https:// or http://'); } }

    const baseSlug = title.toLowerCase().normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'project';

    client = await pool.connect();
    await client.query('BEGIN');

    let slug = baseSlug;
    let suffix = 2;
    while ((await client.query('SELECT 1 FROM portfolio_projects WHERE slug=$1', [slug])).rowCount) {
      slug = baseSlug + '-' + suffix++;
    }

    const saved = await client.query(
      'INSERT INTO portfolio_projects (title, slug, description, image_url, skills, image_data, image_mime, website_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [title, slug, description, imageUrl, skills, uploadedImage ? uploadedImage.data : null, uploadedImage ? uploadedImage.mime : '', websiteUrl]
    );

    await client.query(
      'INSERT INTO portfolio_posts (title, slug, content, project_id) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO UPDATE SET title=EXCLUDED.title, content=EXCLUDED.content, project_id=EXCLUDED.project_id',
      [title, slug, description, saved.rows[0].id]
    );

    if (uploadedImage) {
      await client.query(
        'UPDATE portfolio_projects SET image_url=$1 WHERE id=$2',
        ['/project-image/' + saved.rows[0].id + '?v=' + Date.now(), saved.rows[0].id]
      );
    }
    await client.query('COMMIT');
    return res.redirect('/admin/');
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackError) {
        console.error('Project rollback error:', rollbackError.message);
      }
    }
    console.error('Project create error:', error.message, error.code || '');
    return res.status(500).send('Project could not be saved. Please check the Vercel runtime logs.');
  } finally {
    if (client) client.release();
  }
});

router.post('/admin/footer-social/add/', async (req, res) => {
  try {
    await ensureTables();
    const platform = String(req.body.platform || '').trim().toLowerCase();
    const url = String(req.body.url || '').trim();
    const allowed = ['linkedin','facebook','instagram','pinterest','youtube','x','tiktok','github','behance','dribbble'];
    if (!allowed.includes(platform)) return res.status(400).send('Unsupported social platform.');
    let parsed;
    try { parsed = new URL(url); } catch (_) { return res.status(400).send('Please enter a valid URL.'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) return res.status(400).send('Only HTTP and HTTPS links are allowed.');
    await pool.query(
      'INSERT INTO footer_social_links (platform, url, sort_order) VALUES ($1,$2,$3) ON CONFLICT (platform) DO UPDATE SET url=EXCLUDED.url',
      [platform, parsed.toString(), allowed.indexOf(platform)]
    );
    res.redirect('/admin/');
  } catch (error) {
    console.error('Footer social save error:', error.message);
    res.status(500).send('Social link could not be saved.');
  }
});

router.post('/admin/footer-social/:id/delete/', async (req, res) => {
  try {
    await ensureTables();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).send('Invalid social link ID.');
    await pool.query('DELETE FROM footer_social_links WHERE id=$1', [id]);
    res.redirect('/admin/');
  } catch (error) {
    console.error('Footer social delete error:', error.message);
    res.status(500).send('Social link could not be deleted.');
  }
});

router.post('/admin/profile/', async (req, res) => {
  try {
    await ensureTables();
    const { display_name, email, contact, bio, image_url } = req.body;
    await pool.query(`
      UPDATE site_profile
      SET display_name=$1, email=$2, contact=$3, bio=$4, image_url=$5
      WHERE id=1
    `, [display_name || '', email || '', contact || '', bio || '', image_url || '']);
    res.redirect('/admin/');
  } catch (error) {
    console.error('Profile update error:', error.message);
    res.status(500).send('Profile update failed.');
  }
});

router.get('/admin/projects/:id/edit/', async (req, res) => {
  try {
    await ensureTables();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.sendStatus(404);
    const result = await pool.query(
      'SELECT id, title, slug, description, image_url, skills, website_url FROM portfolio_projects WHERE id=$1',
      [id]
    );
    if (!result.rows[0]) return res.sendStatus(404);
    res.render('project-edit.html', { project: result.rows[0] });
  } catch (error) {
    console.error('Project edit page error:', error.message);
    res.status(500).send('Project edit page could not be loaded.');
  }
});

router.post('/admin/projects/:id/edit/', receiveProjectUpload, async (req, res) => {
  let client;
  try {
    await ensureTables();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).send('Invalid project ID.');
    const fields = req.body || {};
    const title = String(fields.title || '').trim();
    const description = String(fields.description || '').trim();
    const imageUrl = String(fields.image_url || '').trim();
    const websiteUrl = String(fields.website_url || '').trim();
    const skills = String(fields.skills || '').trim();
    const uploadedImage = req.file
      ? { filename: req.file.originalname, mime: req.file.mimetype.toLowerCase(), data: req.file.buffer }
      : null;
    if (!title) return res.status(400).send('Project title is required.');
    if (websiteUrl) { try { const parsed = new URL(websiteUrl); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); } catch (_) { return res.status(400).send('Please enter a valid project website URL starting with https:// or http://'); } }
    if (uploadedImage) {
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      if (!allowedTypes.includes(uploadedImage.mime)) return res.status(400).send('Please upload JPG, PNG, WEBP or GIF image.');
      if (uploadedImage.data.length > 4 * 1024 * 1024) return res.status(400).send('Image must be 4 MB or smaller.');
    }

    client = await pool.connect();
    await client.query('BEGIN');
    const current = await client.query('SELECT id, image_url FROM portfolio_projects WHERE id=$1 FOR UPDATE', [id]);
    if (!current.rows[0]) {
      await client.query('ROLLBACK');
      return res.sendStatus(404);
    }

    if (uploadedImage) {
      await client.query(
        'UPDATE portfolio_projects SET title=$1, description=$2, skills=$3, image_url=$4, image_data=$5, image_mime=$6, website_url=$7 WHERE id=$8',
        [title, description, skills, '/project-image/' + id + '?v=' + Date.now(), uploadedImage.data, uploadedImage.mime, websiteUrl, id]
      );
    } else if (imageUrl) {
      await client.query(
        'UPDATE portfolio_projects SET title=$1, description=$2, skills=$3, image_url=$4, image_data=NULL, image_mime=$5, website_url=$6 WHERE id=$7',
        [title, description, skills, imageUrl, '', websiteUrl, id]
      );
    } else {
      await client.query(
        'UPDATE portfolio_projects SET title=$1, description=$2, skills=$3, website_url=$4 WHERE id=$5',
        [title, description, skills, websiteUrl, id]
      );
    }

    await client.query(
      'UPDATE portfolio_posts SET title=$1, content=$2 WHERE project_id=$3',
      [title, description, id]
    );
    await client.query('COMMIT');
    return res.redirect('/admin/');
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) {}
    }
    console.error('Project update error:', error.message, error.code || '');
    return res.status(500).send('Project could not be updated. Please check the Vercel runtime logs.');
  } finally {
    if (client) client.release();
  }
});

module.exports = { router, pool, ensureTables };
