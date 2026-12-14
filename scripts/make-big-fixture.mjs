#!/usr/bin/env node
// Builds a throwaway dist directory whose entry chunk is far above the budget.
// Used only to prove that check-bundle-size.mjs fails hard; never shipped.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, relative, resolve } from 'node:path';

const target = resolve(process.argv[2] ?? 'tmp/big-fixture');
rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, 'assets'), { recursive: true });

// Incompressible payload: 512 KiB of random bytes, base64 encoded.
const payload = randomBytes(512 * 1024).toString('base64');
const chunk = `/* synthetic oversize chunk */\nconst payload = "${payload}";\nwindow.__BIG_FIXTURE__ = payload.length;\n`;
writeFileSync(join(target, 'assets', 'big-entry.js'), chunk);

writeFileSync(
  join(target, 'index.html'),
  [
    '<!doctype html>',
    '<html lang="zh-CN"><head>',
    '<script src="./config.js"></script>',
    '<link rel="modulepreload" href="./assets/big-entry.js">',
    '<script type="module" src="./assets/big-entry.js"></script>',
    '</head><body><div id="root"></div></body></html>',
  ].join('\n'),
);
writeFileSync(join(target, 'config.js'), 'window.__APP_CONFIG__ = {};\n');

console.log(`[fixture] synthetic oversize dist written to ${relative(process.cwd(), target)}`);
