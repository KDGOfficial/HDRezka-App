'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const REPO = 'KDGOfficial/HDRezka-App';
const OUTPUT_PATH = path.resolve(__dirname, '..', 'docs', 'releases.json');

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'HDRezka-Site-Changelog-Generator',
          Accept: 'application/vnd.github+json',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`GitHub API ${res.statusCode}: ${data.slice(0, 200)}`));
          }
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
  });
}

function cleanLine(raw) {
  return raw
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/^\s*\d+\.\s+/, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isBoilerplateLine(line) {
  if (!line || line.length < 4) return true;
  if (/^sha256/i.test(line)) return true;
  if (/^([0-9a-f]{32,64})\b/i.test(line)) return true;
  if (/^(download|скачать|завантажити|checksum|assets|artifacts|установка|инсталлятор|portable|nosac)/i.test(line)) {
    return true;
  }
  if (/^https?:\/\//i.test(line)) return true;
  if (/HDREZKA-(Setup|Portable|NoSAC|Android)/i.test(line) && !/исправ|добав|обнов|fix|add|improv|улучш/i.test(line)) {
    return true;
  }
  return false;
}

function extractNotes(body, fallbackName) {
  if (!body || typeof body !== 'string') {
    return fallbackName ? [fallbackName] : [];
  }

  const lines = body.split(/\r?\n/);
  const notes = [];
  let inDetails = false;
  let inCodeFence = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (/^<details\b/i.test(trimmed)) {
      inDetails = true;
      continue;
    }
    if (/^<\/details>/i.test(trimmed)) {
      inDetails = false;
      continue;
    }
    if (inDetails) continue;
    if (!trimmed || /^\|/.test(trimmed) || /^---+$/.test(trimmed) || /^#{1,6}\s/.test(trimmed)) {
      continue;
    }

    const isBullet = /^\s*([-*•]|\d+\.)\s+/.test(rawLine);
    const cleaned = cleanLine(trimmed);
    if (isBoilerplateLine(cleaned)) continue;

    if (isBullet || notes.length < 3) {
      if (!notes.includes(cleaned)) {
        notes.push(cleaned);
      }
    }
    if (notes.length >= 8) break;
  }

  if (notes.length === 0 && fallbackName) {
    notes.push(cleanLine(fallbackName));
  }
  return notes;
}

async function fetchAllReleases() {
  const all = [];
  for (let page = 1; page <= 10; page += 1) {
    const url = `https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`;
    const batch = await fetchJson(url);
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

async function main() {
  const rawReleases = await fetchAllReleases();
  const releases = rawReleases
    .filter((r) => !r.draft && r.tag_name)
    .map((r) => {
      const tag = r.tag_name;
      const platform = tag.startsWith('android-') ? 'android' : 'desktop';
      const version = tag.replace(/^(android-)?v/i, '');
      const name = (r.name || tag).trim();
      const date = (r.published_at || r.created_at || '').slice(0, 10);
      return {
        tag,
        version,
        platform,
        name,
        date,
        prerelease: Boolean(r.prerelease),
        url: r.html_url,
        notes: extractNotes(r.body, name),
      };
    });

  const payload = {
    generatedAt: new Date().toISOString(),
    totalCount: releases.length,
    releases,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`Generated ${OUTPUT_PATH} with ${releases.length} releases.`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
