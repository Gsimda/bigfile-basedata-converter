# bigfile-sql-converter

大文件分片上传 + SQL dump 转 JSON + 数据可视化视图（Vue3）。
全程本地运行，一分钟跑起来。

## 这是什么

- **后端**（`DataConversionServer/`，Node.js + Express）：大文件分片上传 → 合并校验 → SQL dump 解析 → 按表拆成 JSON → 分片下载。
  - 秒传去重（全文件 MD5 命中就不再传）
  - 断点续传（传一半断了，接着传）
  - 失败重试 + 断网恢复（传坏了自动补，补不动会明确告诉你网络不佳）
  - 多人同时要同一个文件，只转换一次，大家共享结果
- **前端**（`my-vue-app/`，Vue3 + Pinia）：表格 + 可折叠树展示数据，新建视图、编辑键值对、上传/下载页面。

## 你需要先装好

- [Node.js](https://nodejs.org/) 18 或以上（`node -v` 能输出版本号即可）
- 一份 MySQL 导出的 `.sql` 文件（Navicat 导出格式，用来试）

## 跑起来（共 4 步）

**第 1 步：装后端依赖**

```bash
cd DataConversionServer
npm install
```

**第 2 步：启动后端**

```bash
node start.js
```

看到 `服务已启动 http://0.0.0.0:3000` 就是好了。浏览器访问 http://127.0.0.1:3000/health 应返回 `{"ok":true,...}`。

**第 3 步：装前端依赖并启动**（新开一个终端）

```bash
cd my-vue-app
npm install
npx vue-cli-service serve
```

**第 4 步：打开用**

浏览器访问 http://127.0.0.1:8080 ，登录账号密码都是 `admin` / `admin123`。

## 怎么用

1. **上传**：进「分片上传」→ 选你的 `.sql` 文件 → 开始上传。页面会显示指纹计算、网络探测、分片进度。再传一次同样的文件，会**秒传**（直接命中已有结果）。
2. **下载**：上传完成后点「领取密钥并下载转换结果」。
3. **看数据**：进「旧视图 · 数据窗口」，输入框里就是文件的 MD5（iid），点「加载」，上面一排是表名，点了切换。表格里对象类型的字段是**可以折叠展开的树**；右上角可以切「纯树（MongoDB 直出模式）」。
4. **新视图**：进「视图管理 · 新视图」→ 新建视图 → 添加键/编辑键值对/两级全选反选；也可以从旧视图导入一份数据来改。

## 常见问题

- **端口被占用**：后端默认 3000、前端默认 8080。后端改端口：在 `DataConversionServer` 下建 `.env`（参考 `.env.example`）写 `PORT=3001`；前端改 `vue.config.js` 里的 `port` 和代理目标。
- **登录态过期**：刷新页面重新登录即可（演示账号写在后端 `.env.example`）。
- **想换自己的 SQL 文件**：页面上直接选文件上传即可。测试脚本里的文件路径是写死的常量（各 `test-*.mjs` 顶部 `SQL = ...`），跑测试前改成你的路径。
- **转换结果文件在哪**：`DataConversionServer/storage/result/<iid>/`，第一版不做下载鉴权，可直接访问 `/results/<iid>/manifest.json`。

## 跑测试（可选）

后端：

```bash
cd DataConversionServer
node start.js            # 先启动
node src/smoke-test.js   # 端到端：上传→转换→下载
node src/test-wiring.js  # 接口接线核验（12 项断言）
```

前端（`my-vue-app/` 下，后端保持运行）：

```bash
node test-uploader.mjs     # 上传安全阀（8 项故障注入）
node test-flatmap.mjs      # Pinia 扁平化引擎单测
node test-upload-e2e.mjs   # 真实后端上传链路
node test-share-e2e.mjs    # 3 并发共享 + 密钥下载
```

## 目录结构

```
DataConversionServer/     # 后端
  start.js                # 唯一启动入口
  src/                    # config / services / routes / middleware / utils
  storage/                # 运行时分片与结果（勿提交）
my-vue-app/               # 前端
  src/api/                # http 客户端（双 token）与接口封装
  src/store/              # Pinia：auth / data / flat / views / upload / download
  src/components/         # DataTable / ObjectTree（递归树）
  src/views/              # 登录 / 工作台 / 旧视图 / 新视图 / 上传
  src/utils/              # uploader / downloader / filehash / flatmap（纯 JS 可单测）
```

> 本仓库为演示版，MongoDB 解析为接口预留（返回 501）。
