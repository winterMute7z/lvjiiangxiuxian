# 凡驴修仙传

一个公开访问的水墨修仙境界排行榜，包含三人排行、境界时间线、合欢补阳丹投喂、延迟补看动画和单管理员后台。

## 本地运行

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

- 前台开发地址：`http://localhost:5173`
- 后台开发地址：`http://localhost:5173/admin`
- 生产构建：`npm run build`
- 生产运行：`npm start`
- 业务烟雾测试：`npm run test:smoke`
- 1000 连接负载测试：`npm run test:load`

生产服务默认使用 `http://localhost:3001`。

## 初始数据

- 人物：洞主、凯哥、杨哥。
- 初始境界：炼气期一层。
- 初始丹药：0。
- 本地默认管理员：`admin` / `fanlv123`。

正式部署前必须在 `.env` 中替换管理员密码和 `VISITOR_HASH_SALT`。首次启动时系统创建管理员账号；之后修改环境变量不会自动覆盖数据库中已经存在的密码。

登录后台后，可通过顶部钥匙按钮修改现有管理员密码。

## 数据与上传

- 默认数据库：`data/fanlv.db`
- 上传头像目录：`uploads/`
- 可通过 `DATABASE_PATH` 指定其他 SQLite 数据库位置。
- 可通过 `UPLOADS_PATH` 指定头像存储目录。
- 时间在数据库中使用标准时间保存，界面按 `Asia/Shanghai` 展示。

`data/`、`uploads/`、`.env` 和日志文件已排除在版本控制之外。正式部署需要为数据库和头像目录配置持久化存储。

## 生产建议

当前 SQLite 方案适合纪念网站的第一阶段部署。访问量明显增长或需要多实例运行时，应迁移至 PostgreSQL，并使用共享限流服务替换进程内限流；静态资源和头像应接入对象存储及 CDN。

## Railway 部署

1. 在 Railway 中从 GitHub 仓库创建服务。
2. Build Command 设置为 `npm ci && npm run build`。
3. Start Command 设置为 `npm start`。
4. Healthcheck Path 设置为 `/api/health`。
5. 创建持久卷并挂载到 `/data`，数据库和头像共同放入该卷。
6. 保持单实例运行。SQLite 持久卷不适合多个应用实例同时写入。

生产环境变量：

```ini
NODE_ENV=production
ADMIN_USERNAME=admin
ADMIN_PASSWORD=替换为至少16位的随机密码
VISITOR_HASH_SALT=替换为至少32位的随机字符串
DATABASE_PATH=/data/fanlv.db
UPLOADS_PATH=/data/uploads
TRUST_PROXY=1
PUBLIC_CACHE_TTL_MS=1000
```

`PORT` 由 Railway 自动注入，不需要手动设置。建议为服务配置至少 2 vCPU 和 2 GB 内存，并为持久卷开启备份。自定义域名可接入 Cloudflare，进一步承担静态资源流量。

## 并发基准

`npm run test:load` 会启动独立服务和临时数据库，默认以 1000 个连接持续请求公开榜单 10 秒，不会修改正式数据。连接数、持续时间和 P99 阈值可通过以下环境变量调整：

```ini
LOAD_CONNECTIONS=1000
LOAD_DURATION_SECONDS=10
LOAD_MAX_P99_MS=2500
```

2026-08-05 本地基准结果：1000 条连接分别使用不同访客标识，约 2485 请求/秒，平均延迟 394ms，P99 910ms，零错误、零超时。该结果用于验证应用自身的并发能力，不等同于 Railway 公网性能保证；上线后仍应针对实际域名再进行一次分阶段压测。
