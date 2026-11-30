// Loads KEY=VALUE pairs from the gitignored .env.local into process.env (existing env vars win), so local/dev builds embed the Google OAuth client like CI does.
const fs = require('fs');
const path = require('path');

const file = path.resolve(__dirname, '../.env.local');
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}
