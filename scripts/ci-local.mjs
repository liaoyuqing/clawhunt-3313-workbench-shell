#!/usr/bin/env node
// Runs the same eight stages as the CI pipeline, in order, and stops on the
// first failure. Docker is optional: pass --skip-docker on machines without it.
import { spawnSync } from 'node:child_process';

const skipDocker = process.argv.includes('--skip-docker');
const image = process.env.IMAGE ?? 'workbench-shell:ci';

const stages = [
  ['install', 'npm', ['ci', '--no-audit', '--no-fund']],
  ['lint', 'npm', ['run', 'lint']],
  ['typecheck', 'npm', ['run', 'typecheck']],
  ['unit', 'npm', ['run', 'test']],
  ['build', 'npm', ['run', 'build']],
  ['size', 'npm', ['run', 'size']],
  ['e2e', 'npm', ['run', 'test:e2e']],
];
if (!skipDocker) {
  stages.push([
    'docker',
    'docker',
    ['build', '--build-arg', 'BUILD_TIME=' + new Date().toISOString(), '-t', image, '.'],
  ]);
}

let failed = false;
const results = [];
for (const [name, command, args] of stages) {
  const startedAt = Date.now();
  console.log(`\n=== stage: ${name} ===`);
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const exitCode = result.status ?? 1;
  results.push({ name, exitCode, seconds: ((Date.now() - startedAt) / 1000).toFixed(1) });
  if (exitCode !== 0) {
    failed = true;
    break;
  }
}

console.log('\n=== pipeline summary ===');
for (const row of results) {
  console.log(`${row.name.padEnd(10)} exit=${row.exitCode} ${row.seconds}s`);
}
if (failed) {
  console.error('[ci-local] FAILED');
  process.exit(1);
}
console.log('[ci-local] PASS');
