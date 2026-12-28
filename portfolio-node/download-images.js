// Run once, while your old site is still online: npm run images
const fs = require('fs');
const base = 'https://portfolios-tan-beta.vercel.app';
const files = [["/static/img/abid-kamal-logo.png", "logo.png"]];
(async () => {
  for (const [url, name] of files) {
    const res = await fetch(base + url);
    if (!res.ok) { console.log('Failed:', url, res.status); continue; }
    fs.writeFileSync(`public/static/img/${name}`, Buffer.from(await res.arrayBuffer()));
    console.log('Saved', name);
  }
})();
