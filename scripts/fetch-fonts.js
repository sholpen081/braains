const https = require('https');
const fs = require('fs');
const path = require('path');

const dest = path.join(__dirname, '..', 'legacy', 'assets', 'fonts');
const files = [
  'Verdana.xml', 'VerdanaBold.xml', 'ArialBold.xml',
  'Verdana.png', 'VerdanaBold.png', 'VerdanaStroke.png', 'VerdanaBoldStroke.png', 'ArialBold.png',
  'verdana.ttf', 'verdana-bold.ttf', 'arcade.ttf',
];

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`${url} -> ${res.statusCode}`));
        res.resume();
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error(`${url} -> timeout`)));
  });
}

(async () => {
  fs.mkdirSync(dest, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    let failed = 0;
    for (const file of files) {
      const out = path.join(dest, file);
      const existing = fs.existsSync(out) ? fs.statSync(out).size : 0;
      if (existing > 100) continue;
      try {
        const buf = await get(`https://braains.io/assets/fonts/${file}`);
        fs.writeFileSync(out, buf);
        console.log(`OK ${file} (${buf.length}b)`);
      } catch (err) {
        failed++;
        console.log(`FAIL ${file}: ${err.message}`);
      }
    }
    if (!failed) break;
  }
})();
