# 会员空间工作台外壳

会员空间平台工作台的私有化部署外壳：一个 React + TypeScript 前端镜像，运行期从环境变量注入
API 地址、部署子路径、空闲超时与遥测开关，Nginx 负责 SPA 回退、缓存分层、gzip、安全响应头与
可选的 `/api` 反向代理。同一镜像可部署到任意环境，构建物不与环境耦合。

本仓库只包含外壳与部署配置，业务页面为演示用虚构数据，不依赖任何外部 CDN、字体服务或第三方 SDK。

## 交付物

| 路径 | 作用 |
| --- | --- |
| `Dockerfile` | 多阶段构建：node:20-alpine 编译，nginx 1.27 alpine 运行，非 root |
| `deploy/nginx.conf` | SPA 回退、缓存策略、gzip、安全头、`/api` 挂载点 |
| `deploy/docker-entrypoint.sh` | 按白名单读取环境变量，校验、转义后生成 `config.js` 与运行时 Nginx 片段 |
| `scripts/check-bundle-size.mjs` | 首屏 JS gzip 体积门禁，超预算以非零状态退出 |
| `scripts/ac-evidence.mjs` | 在临时 Docker 网络中重跑全部验收断言并写入 `docs/checks/` |
| `scripts/ci-local.mjs` | 在本机按 CI 顺序执行八个阶段 |
| `ci/pipeline.yml` | 与 CI 平台无关的八阶段流水线契约 |
| `.github/workflows/ci.yml` | GitHub Actions 实现，阶段顺序与契约一致 |

## 环境变量

运行期只读取下列白名单变量。白名单以外的变量不会写入任何浏览器可读文件。

| 变量 | 默认值 | 校验与效果 |
| --- | --- | --- |
| `APP_API_BASE` | 空（同源） | 只接受 `http(s)://主机[:端口][/路径]`，字符集受限；值写入 `config.js` 的 `apiBase`，其源（scheme + host + port）写入 CSP 的 `connect-src`；非法值整体丢弃并回退为同源 |
| `APP_BASE_PATH` | `/` | 只接受 `/` 或 `/单段名称`；写入 `basePath`，并把同一份静态目录挂到该前缀下（符号链接） |
| `APP_IDLE_TIMEOUT_MINUTES` | `30` | 整数 0–1440，非法或越界回退默认值；写入 `idleTimeoutMinutes`（数字类型） |
| `APP_TELEMETRY_ENABLED` | `false` | 仅 `true`/`TRUE`/`True`/`1` 视为开启；写入 `telemetryEnabled`（布尔类型） |
| `API_UPSTREAM` | 空 | 只用于 Nginx：形如 `http://upstream:8081` 时把 `/api/` 反代到该地址；未设置时 `/api/` 返回 404，不会落到 SPA 回退 |

构建期变量（不进入运行期配置）：`APP_VERSION`、`BUILD_TIME`，写入页脚与镜像标签。

## 本地开发与测试

```bash
npm ci
npm run dev        # 开发服务器，终端会打印实际端口
npm run lint
npm run typecheck
npm run test       # 单元测试（Vitest，4 个用例）
npm run build
npm run size       # 首屏 JS gzip 体积门禁
npm run test:e2e   # Playwright，3 个用例；首次需 npx playwright install chromium
```

`public/config.js` 是开发期默认配置；容器启动时会覆盖它。前端读取失败时回退到
`apiBase = ""`、`basePath = "/"`、`idleTimeoutMinutes = 30`、`telemetryEnabled = false`。

## 构建与运行镜像

```bash
docker build \
  --build-arg APP_VERSION=1.0.0 \
  --build-arg BUILD_TIME=2026-12-14T00:00:00Z \
  -t workbench-shell:v1 .

docker images workbench-shell:v1

docker run --rm -p 8080:8080 \
  -e APP_API_BASE=https://api.example.com \
  -e APP_BASE_PATH=/ \
  -e APP_IDLE_TIMEOUT_MINUTES=30 \
  -e APP_TELEMETRY_ENABLED=false \
  workbench-shell:v1
```

容器内 Nginx 监听 8080，进程以 uid 101（nginx 用户）运行，根文件系统不需要写权限之外的任何特权。
访问宿主机映射出的 8080 端口即可。

### 为什么运行阶段用 `nginx:1.27-alpine-slim`

`nginx:1.27-alpine` 完整版自带 image-filter、xslt、geoip 等动态模块，解包后实测 73.5 MB，
仅基础镜像就超过 60 MB 预算。`nginx:1.27-alpine-slim` 是同一 1.27/alpine 发布线的官方精简
标签，保留本外壳需要的全部核心模块（http、gzip、headers、rewrite、proxy），镜像实测 20.4 MB。
如确需完整模块，可 `--build-arg NGINX_IMAGE=nginx:1.27-alpine` 覆盖，但会超出体积预算。

## 运行时配置注入

容器启动时，entrypoint 依次完成：

1. 读取并校验四个白名单变量；非法值记录日志后回退，不会中断启动。
2. 用逐字符 JSON 转义函数生成 `/usr/share/nginx/html/config.js`：
   `\`、`"`、换行、制表符以及 `<`、`>`、`&` 都转成转义序列（如 `\u003C`），
   再以 `Object.freeze` 暴露为 `window.__APP_CONFIG__`。
3. 生成 `runtime-headers.conf`，CSP 的 `connect-src` 等于 `'self'` 加上
   `APP_API_BASE` 的源；值非法时只有 `'self'`。
4. 生成 `runtime-api.conf`：有 `API_UPSTREAM` 时反代 `/api/`，否则返回 404。
5. 当 `APP_BASE_PATH` 不是 `/` 时，为静态目录创建同名前缀的符号链接。
6. `exec` 容器命令（默认 `nginx -g 'daemon off;'`）。

生成的配置形如：

```js
window.__APP_CONFIG__ = Object.freeze({
  "apiBase": "https://api.example.com/v1?tenant=acme\u0026trace=1",
  "basePath": "/workbench",
  "idleTimeoutMinutes": 45,
  "telemetryEnabled": true
});
```

`index.html` 在应用模块脚本之前以普通 `<script src="./config.js">` 加载该文件。

## Nginx 行为

| 路径 | 缓存 | 说明 |
| --- | --- | --- |
| `/index.html` 与 `/` 及未知路径 | `Cache-Control: no-cache` | SPA 回退到入口文档 |
| `/config.js` | `Cache-Control: no-cache` | 每次启动重新生成 |
| `/assets/*`（Vite 文件名带内容哈希） | `Cache-Control: public, max-age=31536000, immutable` | 可长期缓存 |
| `/api/*` | 不缓存 | 设置了 `API_UPSTREAM` 时反代，否则 404 |

其余行为：`gzip on`（JS、CSS、JSON、XML、SVG，最小 1024 字节，`Vary: Accept-Encoding`）；
`server_tokens off`；四个安全响应头在 server 与每个 location 内重复声明，避免 Nginx 的
`add_header` 继承规则导致缓存 location 丢失安全头：

- `Content-Security-Policy`：`default-src 'self'`，`connect-src` 随 `APP_API_BASE` 变化；
- `X-Content-Type-Options: nosniff`；
- `Referrer-Policy: strict-origin-when-cross-origin`；
- `X-Frame-Options: DENY`。

所有字体使用系统字体栈本地渲染，静态资源全部由 Vite 打包进镜像，不产生外部请求。

## 体积预算

`scripts/check-bundle-size.mjs` 解析 `dist/index.html` 中首屏加载的脚本与 `modulepreload`
引用，对每个 JS 文件做 gzip（level 9）后求和，超过 `--limit-kb`（默认 350）时退出码为 1。
构建阶段与 CI 的 size 阶段都会执行它。当前首屏 gzip 实测 74.3 KB。

超预算演示：

```bash
node scripts/make-big-fixture.mjs tmp/big-fixture
node scripts/check-bundle-size.mjs --dist tmp/big-fixture --limit-kb 350
# [size] total 514.3 KB / limit 350 KB -> FAIL，退出码 1
```

## CI

`.github/workflows/ci.yml` 与 `ci/pipeline.yml` 保持同一阶段顺序：

install → lint → typecheck → unit → build → size → e2e → docker

docker 阶段构建镜像、打印 `docker images` 体积并以 `docker run --rm ... id` 断言非 root。
`scripts/ci-local.mjs` 可在本机复跑（加 `--skip-docker` 跳过镜像阶段）。

## 验收证据

`scripts/ac-evidence.mjs` 会重建镜像，在一次性 Docker 网络内用官方 curl 容器发起真实请求，
把命令与原始输出写入 `docs/checks/`：

| 证据文件 | 内容 |
| --- | --- |
| `ac1-docker-build.log`、`ac1-docker-images.log` | 构建日志尾部、镜像 ID 与体积（20.4 MB） |
| `ac1-nonroot.log` | 容器内 `id` 输出，uid=101 |
| `ac1-build-info.log` | 镜像标签与包内版本号 |
| `ac2-config-a.log`、`ac2-config-b.log`、`ac2-config-diff.log` | 两次启动的 `config.js` 与差异 |
| `ac2-base-path.log` | `APP_BASE_PATH=/workbench` 下的配置与入口文档 |
| `ac3-headers-index.log` 等 | 入口、`config.js`、哈希资源的完整响应头 |
| `ac3-api-proxy.log`、`ac3-api-proxy-disabled.log` | `/api` 反代与未配置时的 404 |
| `ac4-config-whitelist.log` | 白名单变量注入、`&` 转义、额外变量不出现 |
| `ac4-config-hostile.log`、`ac4-headers-hostile.log` | 非法 `APP_API_BASE` 被丢弃且不进入 CSP |
| `ac5-size-pass.log`、`ac5-size-fail.log` | 正常通过（退出码 0）与超预算（退出码 1） |
| `verify-runtime.log` | 32 条断言汇总 |

重跑：`npm run verify:docker`（需要 Docker）。

## 目录结构

```text
.
├── Dockerfile
├── deploy/
│   ├── docker-entrypoint.sh
│   └── nginx.conf
├── src/                  # 工作台外壳页面、运行时配置解析与单元测试
├── e2e/                  # Playwright 用例
├── scripts/              # 体积门禁、证据采集、本地 CI
├── ci/pipeline.yml
├── .github/workflows/ci.yml
├── public/config.js      # 开发期默认配置
└── docs/checks/          # 实测证据
```

## 已知边界

- `APP_BASE_PATH` 通过指向静态目录的符号链接实现，只支持单段前缀（如 `/workbench`），
  不支持多级前缀或每个环境不同的重写规则。
- 镜像只终止 HTTP；TLS、证书与外部负载均衡由部署环境负责。
- 演示数据全部为虚构内容，`/api` 的对接点见 `src/config.ts` 的 `apiUrl()`。
- 遥测开关只把布尔值交给前端，具体的上报端点在后续工单中接入。
