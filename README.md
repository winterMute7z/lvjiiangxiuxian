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
- 时间在数据库中使用标准时间保存，界面按 `Asia/Shanghai` 展示。

`data/`、`uploads/`、`.env` 和日志文件已排除在版本控制之外。正式部署需要为数据库和头像目录配置持久化存储。

## 生产建议

当前 SQLite 方案适合纪念网站的第一阶段部署。访问量明显增长或需要多实例运行时，应迁移至 PostgreSQL，并使用共享限流服务替换进程内限流；静态资源和头像应接入对象存储及 CDN。
