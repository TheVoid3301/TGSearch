# TGSearch 项目结构说明

## 🏗️ 整体架构

TGSearch 是一个基于 **pnpm workspace** 的 **monorepo（单体仓库）** 项目，用于自托管 Telegram 聊天记录的备份、搜索和 AI 分析。项目采用分层架构，核心逻辑在 `packages/` 中共享，可执行应用在 `apps/` 中。

```
TGSearch/
├── apps/          ← 可独立运行的应用
├── packages/      ← 共享库和领域逻辑
├── docker/        ← Docker 容器编排
├── drizzle/       ← 数据库迁移文件
└── [根目录配置]
```

---

## 📁 根目录文件

| 文件 | 说明 |
|------|------|
| `package.json` | 根工作区配置，定义全局 scripts（`dev`、`build`、`typecheck`、`lint` 等）和公共 devDependencies（TypeScript、Vitest、ESLint、tsdown） |
| `pnpm-workspace.yaml` | 声明工作区子目录：`apps/*` 和 `packages/*` |
| `tsconfig.base.json` | 所有子包的 **共享 TypeScript 配置基类**，target 为 ES2022，module 为 ESNext，严格模式开启 |
| `eslint.config.ts` | ESLint **扁平配置**（flat config），覆盖 TypeScript 规则 |
| `drizzle.config.ts` | Drizzle Kit 配置，指向 `packages/schema/src/tables/` 作为 Schema 源，输出迁移到 `drizzle/` |
| `.env.example` | 环境变量模板（数据库连接、Telegram API 密钥、服务器端口等） |
| `.npmrc` | pnpm 行为配置（不提升依赖、严格对等依赖） |
| `.gitignore` | 忽略 `node_modules/`、`dist/`、`.env`、IDE 文件等 |
| `pnpm-lock.yaml` | pnpm 依赖锁定文件，由 `pnpm install` 自动维护 |

---

## 📱 `apps/` — 可运行应用

### `apps/server/`
**@telegram-search/server** — 后端服务

- **技术栈**: Node.js + TypeScript + H3（HTTP 框架）
- **职责**: 提供 REST API 和 WebSocket 服务，处理 Telegram 消息的同步、搜索和分析
- **入口**: [`src/index.ts`](apps/server/src/index.ts)
- **子目录**:
  - `src/routes/` — API 路由定义
  - `src/services/` — 业务服务（消息同步、搜索、AI 分析等）
  - `src/middleware/` — 中间件（CORS、认证、日志等）
- **依赖的内部包**: `common`, `core`, `observability`, `bot`

### `apps/web/`
**@telegram-search/web** — 前端界面

- **技术栈**: Vue 3 + Vite + Pinia（状态管理）+ Vue Router
- **职责**: 提供用户界面，展示搜索、聊天记录浏览、备份管理等功能
- **入口**: [`src/main.ts`](apps/web/src/main.ts) → [`src/App.vue`](apps/web/src/App.vue)
- **子目录**:
  - `src/components/` — Vue 组件
  - `src/stores/` — Pinia 状态管理
- **配置文件**:
  - [`vite.config.ts`](apps/web/vite.config.ts) — Vite 构建配置（含 API 代理到后端）
  - [`index.html`](apps/web/index.html) — SPA 入口 HTML
- **依赖的内部包**: `client`, `core`

---

## 📦 `packages/` — 共享库（按依赖层级从低到高排列）

### 第 0 层：无内部依赖的基础包

#### `packages/common/`
**@telegram-search/common** — 公共工具库

- **职责**: 提供所有包共享的 **工具函数**、**类型定义**、**配置 Schema** 和 **数据验证**
- **外部依赖**: `valibot`（数据校验）、`@moeru/eventa`（结构化 IPC/RPC 契约）
- **被依赖方**: 几乎所有其他包都依赖它

#### `packages/schema/`
**@telegram-search/schema** — 数据库 Schema 定义

- **职责**: 定义所有数据库表结构（Drizzle ORM），包括消息表、聊天表、用户表、向量嵌入表等
- **外部依赖**: `drizzle-orm`（ORM 运行时）、`drizzle-kit`（开发时，生成迁移）
- **子目录**:
  - `src/tables/` — 按模块拆分的表定义文件（`messages.ts`、`chats.ts`、`users.ts` 等）
- **注意**: 不要手动写 SQL 迁移文件，始终使用 `pnpm run db:generate` 生成

### 第 1 层：依赖基础包

#### `packages/observability/`
**@telegram-search/observability** — 可观测性/遥测

- **职责**: 封装 OpenTelemetry 埋点，提供链路追踪、指标和日志的统一接口
- **外部依赖**: `@opentelemetry/api`、`@opentelemetry/sdk-node`
- **依赖的内部包**: `common`

#### `packages/core/`
**@telegram-search/core** — 核心业务逻辑

- **职责**: 项目的 **核心领域服务**，包括 Telegram API 集成、消息处理管道、搜索逻辑、AI 摘要等
- **外部依赖**: （通过 common/schema/observability 间接引入）
- **依赖的内部包**: `common`, `schema`, `observability`

### 第 2 层：依赖 core

#### `packages/bot/`
**@telegram-search/bot** — Telegram Bot 集成

- **职责**: 基于 grammY 框架的 Telegram Bot 客户端，用于监听消息、接收更新、执行命令
- **外部依赖**: `grammy`
- **依赖的内部包**: `common`, `core`

#### `packages/client/`
**@telegram-search/client** — 前端客户端 SDK

- **职责**: 为前端提供 Vue/Pinia 的 **Composables** 和 **Store**，封装对后端 API 的调用
- **对等依赖**: `vue`（Vue 3）、`pinia`（需要宿主项目提供）
- **依赖的内部包**: `common`, `core`

---

## 🐳 `docker/` — 容器化部署

| 文件 | 说明 |
|------|------|
| `docker-compose.yml` | 本地开发环境编排，启动 PostgreSQL + pgvector |
| `init.sql` | 数据库初始化脚本（启用 `vector` 扩展） |
| `data/` | Docker 数据持久化目录（已 gitignore） |

---

## 🗄️ `drizzle/` — 数据库迁移

- **用途**: 存放由 `drizzle-kit generate` 自动生成的 SQL 迁移文件
- **重要**: 不要手动创建或编辑此目录下的文件
- 通过命令管理：
  - `pnpm run db:generate` — 生成迁移
  - `pnpm run db:migrate` — 执行迁移
  - `pnpm run db:studio` — 打开 Drizzle Studio 管理界面

---

## 🔗 包依赖关系图

```
@telegram-search/common         ← 基础层（无内部依赖）
@telegram-search/schema         ← 基础层（无内部依赖）
       ↓              ↓
@telegram-search/observability  ← 第 1 层（依赖 common）
@telegram-search/core           ← 第 1 层（依赖 common + schema + observability）
       ↓              ↓
@telegram-search/bot            ← 第 2 层（依赖 common + core）
@telegram-search/client         ← 第 2 层（依赖 common + core）
       ↓              ↓
   apps/server                  ← 应用层（依赖 common + core + observability + bot）
   apps/web                     ← 应用层（依赖 client + core）
```

---

## 🛠️ 常用命令

| 命令 | 说明 |
|------|------|
| `pnpm install` | 安装所有工作区依赖 |
| `pnpm run dev` | 并行启动所有包的开发模式 |
| `pnpm run server:dev` | 仅启动后端开发服务器 |
| `pnpm run web:dev` | 仅启动前端开发服务器 |
| `pnpm run build` | 构建所有包 |
| `pnpm run typecheck` | 对所有包进行类型检查 |
| `pnpm run lint` | 代码规范检查 |
| `pnpm run lint:fix` | 自动修复代码规范问题 |
| `pnpm run test:run` | 运行所有测试 |
| `pnpm run db:generate` | 生成数据库迁移文件 |
| `pnpm -F <包名> <命令>` | 在指定包中执行命令（如 `pnpm -F @telegram-search/server add dotenv`） |

---

## 📝 开发约定

- **文件名**: 使用 `kebab-case`（如 `message-service.ts`）
- **类型安全**: 严格模式，避免使用 `any`
- **模块边界**: 共享逻辑放 `packages/`，应用逻辑放 `apps/`
- **数据校验**: 使用 Valibot 定义 Schema
- **提交规范**: 使用 Conventional Commits（如 `feat(server): add session refresh`）
- **数据库变更**: 只用 `drizzle-kit generate` 生成迁移，不手动写 SQL
- **依赖管理**: 用 `pnpm install -F <target> <dep>` 添加依赖，不直接编辑 `package.json`
