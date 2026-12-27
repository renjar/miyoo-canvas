# 米由设计官网（`apps/site/`）静态构建与部署说明

本官网对应 `canvas.miyoox.com`，采用纯静态产物托管（零 SSR 常驻进程），独立于画布本地服务与公网评审台。

## 1. 本地开发与静态构建

```sh
cd apps/site
npm install
npm run typecheck
npm run build
```

构建产物位于 `apps/site/dist/`，本地预览可使用非占用端口（避免占用画布预览端口）：

```sh
npm run preview
```

默认监听 `http://127.0.0.1:4176`。

## 2. 品牌真源校验与仓内门禁

```sh
# 品牌真源哈希与旧资产检查
node ~/.orca/shared/scripts/check-design-truth.mjs --project miyoo --target apps/site

# 仓库根目录全量门禁
npm run verify
```

## 3. Caddy 纯静态托管

参考模板：[`templates/Caddyfile.site.example`](templates/Caddyfile.site.example)。

将 `apps/site/dist/` 同步至服务器静态目录（例如 `/srv/miyoo-canvas-site/dist`）后重载 Caddy 即可：

```sh
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
```

模板已启用 `zstd`/`gzip` 压缩、`/assets/*` 不可变长缓存与 `try_files {path} /index.html` SPA 回退，确保直接访问 `/docs` 与 `/changelog` 可正常加载。
