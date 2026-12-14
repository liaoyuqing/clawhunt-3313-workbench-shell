#!/usr/bin/env node
// Sums the gzip size of every JavaScript file the entry document loads on the
// first screen (module scripts plus modulepreload links). Exits 1 when the
// budget is exceeded so CI fails instead of printing a warning nobody reads.
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';

const DEFAULT_LIMIT_KB = 350;

function readArg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value) {
    throw new Error(`missing value for ${name}`);
  }
  return value;
}

const distDir = resolve(readArg('--dist', 'dist'));
const limitKb = Number(readArg('--limit-kb', String(DEFAULT_LIMIT_KB)));
const indexPath = join(distDir, 'index.html');

if (!Number.isFinite(limitKb) || limitKb <= 0) {
  throw new Error('--limit-kb must be a positive number');
}
if (!existsSync(indexPath)) {
  console.error(`[size] entry document not found: ${indexPath}`);
  process.exit(1);
}

const html = readFileSync(indexPath, 'utf8');
const references = new Set();

for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
  const tag = match[0];
  const src = /\bsrc="([^"]+)"/i.exec(tag)?.[1];
  if (src && src.split('?')[0].endsWith('.js')) references.add(src);
}
for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
  const tag = match[0];
  if (!/rel="modulepreload"/i.test(tag)) continue;
  const href = /\bhref="([^"]+)"/i.exec(tag)?.[1];
  if (href && href.split('?')[0].endsWith('.js')) references.add(href);
}

if (references.size === 0) {
  console.error('[size] no first-screen JavaScript found in index.html');
  process.exit(1);
}

const rows = [];
let total = 0;
for (const reference of references) {
  if (/^https?:\/\//i.test(reference)) {
    console.error(`[size] refusing to measure remote script: ${reference}`);
    process.exit(1);
  }
  const relativePath = reference.replace(/^\.\//, '').replace(/^\//, '');
  const filePath = join(distDir, relativePath);
  if (!existsSync(filePath)) {
    console.error(`[size] referenced file is missing: ${filePath}`);
    process.exit(1);
  }
  const raw = readFileSync(filePath);
  const gzipped = gzipSync(raw, { level: 9 });
  total += gzipped.length;
  rows.push({
    file: relativePath,
    rawKb: raw.length / 1024,
    gzipKb: gzipped.length / 1024,
  });
}

rows.sort((a, b) => b.gzipKb - a.gzipKb);
const limitBytes = limitKb * 1024;
const pass = total <= limitBytes;

console.log('[size] first-screen JavaScript (gzip, level 9)');
for (const row of rows) {
  console.log(`  ${row.file.padEnd(44)} ${row.rawKb.toFixed(1).padStart(8)} KB raw ${row.gzipKb.toFixed(1).padStart(8)} KB gzip`);
}
console.log(`[size] total ${(total / 1024).toFixed(1)} KB / limit ${limitKb} KB -> ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
