#!/usr/bin/env node
// End-to-end acceptance evidence: builds the image, starts it with different
// runtime settings and records real curl/docker output under docs/checks/.
// All HTTP traffic stays inside a throwaway Docker network so no host address
// or published port is involved.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IMAGE = process.env.IMAGE ?? 'workbench-shell:verify';
const OUT = 'docs/checks';
const NET = 'wb-ac-net';
const C = {
  a: 'wb-ac-api-a',
  b: 'wb-ac-api-b',
  invalid: 'wb-ac-invalid',
  basePath: 'wb-ac-basepath',
  stub: 'wb-ac-stub',
  proxy: 'wb-ac-proxy',
  helper: 'wb-ac-curl',
};
const BUILD_TIME = process.env.BUILD_TIME ?? new Date().toISOString();

const failures = [];
let checks = 0;
const logBuffer = [];

function docker(args, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  const output = { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  if (output.code !== 0 && !options.allowFail) {
    throw new Error(`docker ${args.join(' ')} failed (${output.code}): ${output.stderr || output.stdout}`);
  }
  return output;
}

function record(name, command, output, note = '') {
  const body = [
    `# evidence: ${name}`,
    `# command: ${command}`,
    note ? `# note: ${note}` : null,
    `# capture-time: ${new Date().toISOString()}`,
    '',
    output,
    '',
  ].filter((line) => line !== null).join('\n');
  writeFileSync(join(OUT, `${name}.log`), body);
  logBuffer.push(body);
}

function check(label, condition, detail) {
  checks += 1;
  if (condition) {
    console.log(`  PASS  ${label}`);
  } else {
    console.log(`  FAIL  ${label} -> ${detail}`);
    failures.push(`${label}: ${detail}`);
  }
  logBuffer.push(`# assertion: ${label} -> ${condition ? 'PASS' : 'FAIL'}${!condition && detail ? ` (${detail})` : ''}`);
}

function curl(container, path, extra = []) {
  const args = ['exec', C.helper, 'curl', '-sS', ...extra, `http://${container}:8080${path}`];
  const result = docker(args, { allowFail: true });
  return { ...result, commandLine: ['docker', ...args].join(' ') };
}

function headersOf(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index > 0 && !line.startsWith('HTTP/')) {
      map.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim());
    }
  }
  return map;
}

function parseConfig(text) {
  const start = text.indexOf('({');
  const end = text.lastIndexOf('})');
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(text.slice(start + 1, end + 1));
  } catch {
    return null;
  }
}

function cleanup() {
  for (const name of Object.values(C)) docker(['rm', '-f', name], { allowFail: true });
  docker(['network', 'rm', NET], { allowFail: true });
}

mkdirSync(OUT, { recursive: true });
cleanup();

try {
  console.log('=== build ===');
  const build = docker([
    'build',
    '--progress=plain',
    '--build-arg', 'APP_VERSION=1.0.0',
    '--build-arg', `BUILD_TIME=${BUILD_TIME}`,
    '-t', IMAGE,
    '.',
  ], { allowFail: true });
  const buildOutput = `${build.stdout}\n${build.stderr}`
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .slice(-30)
    .join('\n');
  record('ac1-docker-build', `docker build --progress=plain --build-arg APP_VERSION=1.0.0 --build-arg BUILD_TIME=${BUILD_TIME} -t ${IMAGE} .`,
    buildOutput, `exit=${build.code}`);
  if (build.code !== 0) {
    throw new Error(`docker build failed: ${build.stderr.slice(-2000)}`);
  }

  const images = docker(['images', IMAGE, '--format', '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}']);
  record('ac1-docker-images', `docker images ${IMAGE} --format "{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}"`, images.stdout.trim());
  const sizeMatch = /([0-9.]+)(MB|GB|kB)/.exec(images.stdout);
  const sizeMb = sizeMatch ? Number(sizeMatch[1]) * (sizeMatch[2] === 'GB' ? 1024 : sizeMatch[2] === 'kB' ? 0.001 : 1) : Infinity;
  check('AC1 docker build exits 0', build.code === 0, `exit=${build.code}`);
  check('AC1 image size <= 60 MB', sizeMb <= 60, `size=${sizeMatch?.[0] ?? 'unknown'}`);
  console.log(`  image: ${images.stdout.trim()}`);

  const idRun = docker(['run', '--rm', IMAGE, 'id']);
  record('ac1-nonroot', `docker run --rm ${IMAGE} id`, idRun.stdout.trim());
  check('AC1 container runs as non-root uid 101', /uid=101\(/.test(idRun.stdout), idRun.stdout.trim());

  const labelRun = docker(['inspect', IMAGE, '--format',
    '{{index .Config.Labels "org.opencontainers.image.version"}} {{index .Config.Labels "org.opencontainers.image.created"}}']);
  const versionInBundle = docker(['run', '--rm', IMAGE, 'sh', '-c',
    'grep -ho "1[.]0[.]0" /usr/share/nginx/html/assets/*.js | head -1']);
  record('ac1-build-info', `docker inspect ${IMAGE} --format '<version> <created>' && docker run --rm ${IMAGE} sh -c 'grep -ho "1.0.0" /usr/share/nginx/html/assets/*.js | head -1'`,
    `labels: ${labelRun.stdout.trim()}\nbundle-version: ${versionInBundle.stdout.trim()}`);
  check('AC1 build version injected into bundle and labels', versionInBundle.stdout.includes('1.0.0') && labelRun.stdout.includes('1.0.0'), versionInBundle.stdout.trim());

  docker(['network', 'create', NET]);

  const start = (name, env) => docker([
    'run', '-d', '--name', name, '--network', NET,
    ...env.flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    IMAGE,
  ]);
  start(C.a, [['APP_API_BASE', 'https://api.example.com']]);
  start(C.b, [['APP_API_BASE', 'https://api-beta.example.net']]);
  start(C.invalid, [['APP_API_BASE', 'https://evil.example/";alert(1)//']]);
  start(C.basePath, [['APP_BASE_PATH', '/workbench']]);

  docker(['run', '-d', '--name', C.stub, '--network', NET, 'node:20-alpine', 'node', '-e',
    "require('http').createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,path:req.url}))}).listen(8081)"]);
  start(C.proxy, [['API_UPSTREAM', `http://${C.stub}:8081`]]);

  docker(['run', '-d', '--name', C.helper, '--network', NET, 'node:20-alpine', 'sh', '-c', 'apk add --no-cache curl >/dev/null 2>&1; sleep 600']);
  let helperReady = false;
  for (let attempt = 0; attempt < 30 && !helperReady; attempt += 1) {
    helperReady = docker(['exec', C.helper, 'curl', '--version'], { allowFail: true }).code === 0;
    if (!helperReady) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
  if (!helperReady) throw new Error('curl helper container did not become ready');

  console.log('=== AC2: runtime config follows APP_API_BASE ===');
  const configA = curl(C.a, '/config.js');
  const configB = curl(C.b, '/config.js');
  record('ac2-config-a', configA.commandLine, configA.stdout.trim(), `exit=${configA.code}`);
  record('ac2-config-b', configB.commandLine, configB.stdout.trim(), `exit=${configB.code}`);
  const parsedA = parseConfig(configA.stdout);
  const parsedB = parseConfig(configB.stdout);
  const diff = [
    '--- api-a/config.js',
    ...configA.stdout.trim().split('\n'),
    '+++ api-b/config.js',
    ...configB.stdout.trim().split('\n'),
  ].join('\n');
  record('ac2-config-diff', 'diff <(curl -s http://wb-ac-api-a:8080/config.js) <(curl -s http://wb-ac-api-b:8080/config.js)', diff);
  check('AC2 config.js A carries first API base', parsedA?.apiBase === 'https://api.example.com', `got ${parsedA?.apiBase}`);
  check('AC2 config.js B carries second API base', parsedB?.apiBase === 'https://api-beta.example.net', `got ${parsedB?.apiBase}`);
  check('AC2 same image, different config.js content', configA.stdout.trim() !== configB.stdout.trim(), 'both responses identical');

  console.log('=== AC3: security headers, cache policy, gzip ===');
  const rootA = curl(C.a, '/', ['-H', 'Accept-Encoding: gzip, deflate']);
  const assetMatch = /\/assets\/[A-Za-z0-9._-]+\.js/.exec(rootA.stdout);
  const assetPath = assetMatch ? assetMatch[0] : '/assets/';
  const headerRoot = curl(C.a, '/', ['-I']);
  const headerConfig = curl(C.a, '/config.js', ['-I']);
  const headerAsset = curl(C.a, assetPath, ['-I', '-H', 'Accept-Encoding: gzip, deflate']);
  const headerRootB = curl(C.b, '/', ['-I']);
  record('ac3-headers-index', headerRoot.commandLine, headerRoot.stdout.trim());
  record('ac3-headers-config', headerConfig.commandLine, headerConfig.stdout.trim());
  record('ac3-headers-asset', headerAsset.commandLine, headerAsset.stdout.trim(), assetPath);
  record('ac3-headers-index-b', headerRootB.commandLine, headerRootB.stdout.trim());

  const hRoot = headersOf(headerRoot.stdout);
  const hConfig = headersOf(headerConfig.stdout);
  const hAsset = headersOf(headerAsset.stdout);
  const hRootB = headersOf(headerRootB.stdout);
  const cspA = hRoot.get('content-security-policy') ?? '';
  const cspB = hRootB.get('content-security-policy') ?? '';
  check('AC3 CSP default-src self', cspA.includes("default-src 'self'"), cspA);
  check('AC3 CSP connect-src includes API origin A', cspA.includes("connect-src 'self' https://api.example.com;"), cspA);
  check('AC3 CSP connect-src follows API origin B', cspB.includes('https://api-beta.example.net') && !cspB.includes('api.example.com'), cspB);
  check('AC3 X-Content-Type-Options nosniff', hRoot.get('x-content-type-options') === 'nosniff', String(hRoot.get('x-content-type-options')));
  check('AC3 Referrer-Policy strict-origin-when-cross-origin', hRoot.get('referrer-policy') === 'strict-origin-when-cross-origin', String(hRoot.get('referrer-policy')));
  check('AC3 X-Frame-Options DENY', hRoot.get('x-frame-options') === 'DENY', String(hRoot.get('x-frame-options')));
  check('AC3 index.html no-cache', hRoot.get('cache-control') === 'no-cache', String(hRoot.get('cache-control')));
  check('AC3 config.js no-cache', hConfig.get('cache-control') === 'no-cache', String(hConfig.get('cache-control')));
  check('AC3 hashed asset immutable cache', (hAsset.get('cache-control') ?? '').includes('max-age=31536000') && (hAsset.get('cache-control') ?? '').includes('immutable'), String(hAsset.get('cache-control')));
  check('AC3 gzip enabled for JS', hAsset.get('content-encoding') === 'gzip', String(hAsset.get('content-encoding')));
  check('AC3 SPA fallback serves entry document', rootA.stdout.includes('id="root"'), 'entry document body missing');

  console.log('=== AC4: whitelist only, hostile values rejected and escaped ===');
  const whitelistRun = docker([
    'run', '--rm',
    '-e', 'APP_API_BASE=https://api.example.com/v1?tenant=acme&trace=1',
    '-e', 'APP_BASE_PATH=/workbench',
    '-e', 'APP_IDLE_TIMEOUT_MINUTES=45',
    '-e', 'APP_TELEMETRY_ENABLED=true',
    '-e', 'APP_SECRET=sk_live_should_never_ship',
    '-e', 'AWS_ACCESS_KEY_ID=AKIAEXAMPLEONLY',
    '-e', 'APP_INTERNAL_TOKEN=tok_do_not_leak',
    IMAGE, 'cat', '/usr/share/nginx/html/config.js',
  ]);
  record('ac4-config-whitelist',
    'docker run --rm -e APP_API_BASE="https://api.example.com/v1?tenant=acme&trace=1" -e APP_BASE_PATH=/workbench -e APP_IDLE_TIMEOUT_MINUTES=45 -e APP_TELEMETRY_ENABLED=true -e APP_SECRET=... -e AWS_ACCESS_KEY_ID=... -e APP_INTERNAL_TOKEN=... IMAGE cat /usr/share/nginx/html/config.js',
    whitelistRun.stdout.trim());
  const whitelistConfig = parseConfig(whitelistRun.stdout);
  const whitelistKeys = whitelistConfig ? Object.keys(whitelistConfig).sort() : [];
  const expectedKeys = ['apiBase', 'basePath', 'idleTimeoutMinutes', 'telemetryEnabled'];
  check('AC4 exactly the four whitelisted keys', JSON.stringify(whitelistKeys) === JSON.stringify(expectedKeys), whitelistKeys.join(','));
  check('AC4 config.js keeps the full API base', whitelistConfig?.apiBase === 'https://api.example.com/v1?tenant=acme&trace=1', String(whitelistConfig?.apiBase));
  check('AC4 ampersand is JSON-escaped in the emitted file', whitelistRun.stdout.includes('\\u0026'), 'no \\u0026 escape found');
  check('AC4 APP_SECRET value absent', !whitelistRun.stdout.includes('sk_live_should_never_ship'), 'secret leaked');
  check('AC4 AWS_ACCESS_KEY_ID value absent', !whitelistRun.stdout.includes('AKIAEXAMPLEONLY'), 'aws key leaked');
  check('AC4 APP_INTERNAL_TOKEN value absent', !whitelistRun.stdout.includes('tok_do_not_leak'), 'token leaked');
  check('AC4 APP_SECRET key absent', !whitelistRun.stdout.includes('APP_SECRET'), 'secret key name leaked');

  const invalidConfig = curl(C.invalid, '/config.js');
  const invalidHeaders = curl(C.invalid, '/', ['-I']);
  record('ac4-config-hostile', invalidConfig.commandLine, invalidConfig.stdout.trim());
  record('ac4-headers-hostile', invalidHeaders.commandLine, invalidHeaders.stdout.trim());
  const parsedInvalid = parseConfig(invalidConfig.stdout);
  const cspInvalid = headersOf(invalidHeaders.stdout).get('content-security-policy') ?? '';
  check('AC4 hostile API value rejected from config.js', parsedInvalid?.apiBase === '' && !invalidConfig.stdout.includes('evil.example'), invalidConfig.stdout.trim());
  check('AC4 hostile API value rejected from CSP', !cspInvalid.includes('evil.example') && cspInvalid.includes("connect-src 'self';"), cspInvalid);

  const basePathCurl = curl(C.basePath, '/workbench/config.js');
  const basePathPage = curl(C.basePath, '/workbench/');
  record('ac2-base-path', basePathCurl.commandLine, basePathCurl.stdout.trim(), 'APP_BASE_PATH=/workbench');
  const parsedBasePath = parseConfig(basePathCurl.stdout);
  check('AC2 APP_BASE_PATH exposed in config and served under prefix', parsedBasePath?.basePath === '/workbench' && basePathPage.stdout.includes('id="root"'), String(parsedBasePath?.basePath));

  console.log('=== optional /api reverse proxy ===');
  const proxyBody = curl(C.proxy, '/api/health');
  const proxyDisabled = curl(C.a, '/api/health', ['-o', '/dev/null', '-w', '%{http_code}']);
  record('ac3-api-proxy', proxyBody.commandLine, proxyBody.stdout.trim(), 'API_UPSTREAM set');
  record('ac3-api-proxy-disabled', proxyDisabled.commandLine + ' (status only)', proxyDisabled.stdout.trim(), 'API_UPSTREAM unset');
  check('AC3 API_UPSTREAM proxies /api', proxyBody.stdout.includes('"ok":true') && proxyBody.stdout.includes('/api/health'), proxyBody.stdout.trim());
  check('AC3 /api returns 404 without upstream', proxyDisabled.stdout.trim() === '404', proxyDisabled.stdout.trim());

  console.log('=== AC5: bundle size budget fails hard ===');
  const sizePass = spawnSync(process.execPath, ['scripts/check-bundle-size.mjs', '--limit-kb', '350'], { encoding: 'utf8' });
  record('ac5-size-pass', 'node scripts/check-bundle-size.mjs --limit-kb 350', `${sizePass.stdout}${sizePass.stderr}`, `exit=${sizePass.status}`);
  const fixture = spawnSync(process.execPath, ['scripts/make-big-fixture.mjs', 'tmp/big-fixture'], { encoding: 'utf8' });
  const sizeFail = spawnSync(process.execPath, ['scripts/check-bundle-size.mjs', '--dist', 'tmp/big-fixture', '--limit-kb', '350'], { encoding: 'utf8' });
  record('ac5-size-fail', 'node scripts/make-big-fixture.mjs tmp/big-fixture && node scripts/check-bundle-size.mjs --dist tmp/big-fixture --limit-kb 350', `${fixture.stdout}${sizeFail.stdout}${sizeFail.stderr}`, `exit=${sizeFail.status}`);
  check('AC5 size check passes for the real build', sizePass.status === 0, `exit=${sizePass.status}`);
  check('AC5 size check exits non-zero when over budget', sizeFail.status !== 0, `exit=${sizeFail.status}`);

  const summary = [
    '# runtime verification summary',
    `# image: ${IMAGE}`,
    `# build-time: ${BUILD_TIME}`,
    `# assertions: ${checks}`,
    '',
    ...logBuffer.filter((entry) => entry.includes('assertion:')),
  ].join('\n');
  writeFileSync(join(OUT, 'verify-runtime.log'), summary + '\n');

  console.log(`\n=== result: ${checks - failures.length}/${checks} checks passed ===`);
  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAILED ${failure}`);
    process.exitCode = 1;
  }
} finally {
  cleanup();
}
