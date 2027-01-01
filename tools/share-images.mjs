#!/usr/bin/env node
// One copy in the site of an image two pages list: a GitHub Pages site holds 1 GB,
// and every page lists every fpvOS release.
//   node tools/share-images.mjs SITE PAGE...
// An image of SITE/PAGE/firmware that the live page has too, at the same place and
// with the same bytes, is removed from PAGE's folder, and PAGE's catalog lists the live
// page's (../../firmware/..., which the page resolves against its catalog's address).
// Every deploy builds all the pages together, so neither is ever without the other.
import fs from 'node:fs';
import path from 'node:path';

const [site, ...pages] = process.argv.slice(2);
if (!site || !pages.length) { console.error('usage: share-images.mjs SITE PAGE...'); process.exit(2); }

for (const page of pages) {
  const folder = path.join(site, page, 'firmware'), list = path.join(folder, 'catalog.json');
  if (!fs.existsSync(list)) continue;
  const catalog = JSON.parse(fs.readFileSync(list, 'utf8'));
  let saved = 0;
  for (const entry of (catalog.releases ?? []).flatMap((r) => [...r.images, ...(r.cards ?? [])])) {
    if (/^https?:/.test(entry.file)) continue;
    const own = path.join(folder, entry.file), live = path.join(site, 'firmware', entry.file);
    if (!fs.existsSync(live) || !fs.readFileSync(own).equals(fs.readFileSync(live))) continue;
    fs.rmSync(own);
    entry.file = `../../firmware/${entry.file}`;
    saved += entry.size;
  }
  fs.writeFileSync(list, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(`${page}: ${Math.round(saved / 1e6)} MB shared with the live page`);
}
