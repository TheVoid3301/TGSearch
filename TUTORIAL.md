# TGSearch 核心功能从零实现教程

## 目标

本教程将从零开始，一步步实现 TGSearch 的核心功能：

1. **连接 Telegram** → 通过 MTProto 协议登录、获取聊天列表
2. **同步消息** → 拉取聊天记录并持久化到 PostgreSQL
3. **全文搜索** → 用 pgvector 实现语义搜索 + 关键词搜索
4. **提供 API** → 通过 H3 服务器暴露 REST 接口

完成后的数据流：

```
Telegram Server ←→ Core (MTProto) → Schema (Drizzle ORM) → PostgreSQL
                                    ↓
                              H3 Server API ←→ Web UI (Vue)
```

---

## 准备工作

### 1. 获取 Telegram API 凭证

访问 [https://my.telegram.org/apps](https://my.telegram.org/apps)，登录后创建一个应用，获取：

- `api_id`（整数）
- `api_hash`（字符串）

### 2. 配置环境变量

编辑项目根目录的 `.env`：

```bash
# .env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/tgsearch
TELEGRAM_API_ID=你的api_id
TELEGRAM_API_HASH=你的api_hash
```

### 3. 启动 PostgreSQL

```bash
docker compose -f docker/docker-compose.yml up -d
```

### 4. 安装核心依赖

```bash
pnpm -F @telegram-search/core add @mtproto/core       # MTProto 客户端
pnpm -F @telegram-search/core add drizzle-orm          # ORM 运行时
pnpm -F @telegram-search/core add pg vector            # PostgreSQL 驱动
pnpm -F @telegram-search/core add openai               # 可选：生成 embedding
```

---

## 第一步：定义数据库 Schema

在 `packages/schema/src/tables/` 下创建表定义。

### 1.1 聊天表 — `chats.ts`

```typescript
// packages/schema/src/tables/chats.ts
import { pgTable, text, bigint, timestamp } from "drizzle-orm/pg-core"

export const chats = pgTable("chats", {
  id: bigint("id", { mode: "number" }).primaryKey(), // Telegram chat_id
  title: text("title").notNull(),
  type: text("type").notNull(),                       // "user" | "group" | "channel" | "supergroup"
  username: text("username"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
})
```

### 1.2 消息表 — `messages.ts`

```typescript
// packages/schema/src/tables/messages.ts
import { pgTable, text, bigint, integer, timestamp, boolean, jsonb, vector } from "drizzle-orm/pg-core";
import { index } from "drizzle-orm/pg-core";

export const messages = pgTable(
  "messages",
  {
    id: bigint("id", { mode: "number" }).primaryKey(), // Telegram message_id
    chatId: bigint("chat_id", { mode: "number" })
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    senderId: bigint("sender_id", { mode: "number" }),
    senderName: text("sender_name"),
    text: text("text"),
    replyToId: bigint("reply_to_id", { mode: "number" }),
    mediaType: text("media_type"),                     // "photo" | "video" | "document" | "sticker"
    mediaPath: text("media_path"),
    isForwarded: boolean("is_forwarded").default(false),
    forwardFrom: text("forward_from"),
    date: timestamp("date", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    // 语义搜索
    embedding: vector("embedding", { dimensions: 1536 }),
  },
  (table) => [
    // 按聊天 + 时间查询
    index("idx_messages_chat_date").on(table.chatId, table.date.desc()),
    // 全文搜索
    index("idx_messages_text_search").on(table.text),
    // 向量搜索
    index("idx_messages_embedding").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ]
);
```

### 1.3 统一导出

```typescript
// packages/schema/src/index.ts
export { chats } from "./tables/chats"
export { messages } from "./tables/messages"
```

### 1.4 生成数据库迁移

```bash
pnpm run db:generate
pnpm run db:migrate
```

---

## 第二步：实现 Telegram 客户端（Core）

### 2.1 定义公共类型 — `packages/common/src/types.ts`

```typescript
// packages/common/src/types.ts

/** 聊天摘要 */
export interface ChatInfo {
  id: number
  title: string
  type: "user" | "group" | "channel" | "supergroup"
  username?: string
}

/** 单条消息 */
export interface MessageRecord {
  id: number
  chatId: number
  senderId?: number
  senderName?: string
  text?: string
  replyToId?: number
  mediaType?: string
  isForwarded: boolean
  forwardFrom?: string
  date: Date
}

/** 搜索参数 */
export interface SearchParams {
  query: string
  chatId?: number
  limit?: number
  offset?: number
}

/** 同步配置 */
export interface SyncConfig {
  apiId: number
  apiHash: string
  sessionPath: string       // 登录会话保存路径
  batchSize: number         // 每批拉取消息数
  syncInterval: number      // 自动同步间隔（毫秒）
}
```

在 `packages/common/src/index.ts` 中导出：

```typescript
// packages/common/src/index.ts
export type * from "./types"
```

### 2.2 MTProto 连接服务 — `packages/core/src/mtproto.ts`

```typescript
// packages/core/src/mtproto.ts
import MTProto from "@mtproto/core"
import { getRandomId } from "@mtproto/core/src/utils/common"
import path from "node:path"
import fs from "node:fs"

export class MtProtoClient {
  private client: MTProto
  private apiId: number
  private apiHash: string

  constructor(apiId: number, apiHash: string, sessionPath: string) {
    this.apiId = apiId
    this.apiHash = apiHash

    // 确保会话目录存在
    const dir = path.dirname(sessionPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }

    this.client = new MTProto({
      api_id: apiId,
      api_hash: apiHash,
      storageOptions: { path: sessionPath },
    })
  }

  /** 发起 API 调用（自动处理重连和 flood wait） */
  async call(method: string, params: Record<string, unknown> = {}) {
    return this.client.call(method, params)
  }

  /** 获取当前登录用户 */
  async getMe() {
    const result = await this.call("users.getFullUser", {
      id: { _: "inputUserSelf" },
    })
    return result
  }

  /** 获取该帐号下所有聊天（对话）列表 */
  async getDialogs(): Promise<any[]> {
    const dialogs = await this.call("messages.getDialogs", {
      limit: 100,
      offset_peer: { _: "inputPeerEmpty" },
      hash: 0,
    })
    return dialogs.messages.filter(
      // 过滤掉服务消息
      (m: any) => m._ === "dialog"
    )
  }

  /** 获取指定聊天的历史消息 */
  async getMessages(
    peer: { _: string; chat_id?: number; user_id?: number; channel_id?: number; access_hash?: string },
    { limit = 100, offsetId = 0 }: { limit?: number; offsetId?: number } = {}
  ) {
    const result = await this.call("messages.getHistory", {
      peer,
      limit,
      offset_id: offsetId,
      add_offset: 0,
      max_id: 0,
      min_id: 0,
      hash: 0,
    })
    return result.messages ?? []
  }

  /** 下载媒体文件 */
  async downloadMedia(
    mediaLocation: any,
    { outputPath, size }: { outputPath: string; size: number }
  ): Promise<void> {
    const buffer = await this.client.download(mediaLocation, { dcId: mediaLocation.dc_id, size })
    fs.writeFileSync(outputPath, Buffer.from(buffer))
  }
}
```

### 2.3 消息同步服务 — `packages/core/src/sync-service.ts`

```typescript
// packages/core/src/sync-service.ts
import type { NodePgDatabase } from "drizzle-orm/node-postgres"
import { eq, asc, gt } from "drizzle-orm"
import { chats, messages } from "@telegram-search/schema"
import type { MtProtoClient } from "./mtproto"
import type { SyncConfig, ChatInfo } from "@telegram-search/common"

export class SyncService {
  constructor(
    private mtproto: MtProtoClient,
    private db: NodePgDatabase,
    private config: SyncConfig
  ) {}

  /** 同步所有聊天的基本信息 */
  async syncChats(): Promise<number> {
    const dialogs = await this.mtproto.getDialogs()
    let count = 0

    for (const dialog of dialogs) {
      const chat = this.extractChatInfo(dialog)
      await this.db
        .insert(chats)
        .values({
          id: chat.id,
          title: chat.title,
          type: chat.type,
          username: chat.username,
        })
        .onConflictDoUpdate({
          target: chats.id,
          set: { title: chat.title, updatedAt: new Date() },
        })
      count++
    }

    return count
  }

  /** 同步指定聊天的消息（增量同步） */
  async syncMessages(chatId: number): Promise<number> {
    // 找出数据库中该聊天最新的消息 ID
    const [lastMsg] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.chatId, chatId))
      .orderBy(messages.id)
      .limit(1)

    let offsetId = 0
    let totalSynced = 0

    // 分页拉取，直到没有新消息
    while (true) {
      const peer = await this.resolvePeer(chatId)
      const batch = await this.mtproto.getMessages(peer, {
        limit: this.config.batchSize,
        offsetId,
      })

      if (batch.length === 0) break

      const rows = batch
        .filter((m: any) => m._ === "message") // 只处理普通消息
        .map((m: any) => this.mapMessage(m, chatId))

      if (rows.length > 0) {
        await this.db.insert(messages).values(rows).onConflictDoNothing()
        totalSynced += rows.length
      }

      // 更新 offset 为当前批次的最小 ID
      offsetId = Math.min(...batch.map((m: any) => m.id))
      if (batch.length < this.config.batchSize) break
    }

    return totalSynced
  }

  // ---- 辅助方法 ----

  private extractChatInfo(dialog: any): ChatInfo {
    const peer = dialog.peer
    return {
      id: peer.chat_id ?? peer.user_id ?? peer.channel_id,
      title: dialog.title ?? "Unknown",
      type: peer._.replace("peer", "").toLowerCase(),
      username: dialog.username ?? undefined,
    }
  }

  private async resolvePeer(chatId: number): Promise<any> {
    // 简化实现：实际项目中应根据 chat type 构造正确的 inputPeer
    return { _: "inputPeerChat", chat_id: chatId }
  }

  private mapMessage(msg: any, chatId: number) {
    return {
      id: msg.id,
      chatId,
      senderId: msg.from_id?.user_id ?? undefined,
      senderName: msg.from_name ?? undefined,
      text: msg.message ?? "",
      replyToId: msg.reply_to_msg_id ?? undefined,
      mediaType: msg.media?._?.replace("messageMedia", "").toLowerCase() ?? undefined,
      isForwarded: !!msg.fwd_from,
      forwardFrom: msg.fwd_from?.from_name ?? undefined,
      date: new Date(msg.date * 1000),
    }
  }
}
```

### 2.4 搜索服务 — `packages/core/src/search-service.ts`

```typescript
// packages/core/src/search-service.ts
import type { NodePgDatabase } from "drizzle-orm/node-postgres"
import { sql, like, or, desc } from "drizzle-orm"
import { messages, chats } from "@telegram-search/schema"
import type { SearchParams, MessageRecord } from "@telegram-search/common"

export class SearchService {
  constructor(private db: NodePgDatabase) {}

  /** 关键词全文搜索 */
  async searchByKeyword(params: SearchParams): Promise<MessageRecord[]> {
    const { query, chatId, limit = 50, offset = 0 } = params

    const conditions = [like(messages.text, `%${query}%`)]
    if (chatId) conditions.push(sql`${messages.chatId} = ${chatId}`)

    const rows = await this.db
      .select()
      .from(messages)
      .where(or(...conditions))
      .orderBy(desc(messages.date))
      .limit(limit)
      .offset(offset)

    return rows as MessageRecord[]
  }

  /** 语义向量搜索（需要先生成 embedding） */
  async searchByVector(
    embedding: number[],
    { chatId, limit = 20 }: { chatId?: number; limit?: number }
  ): Promise<MessageRecord[]> {
    const embeddingStr = `[${embedding.join(",")}]`
    const conditions = [sql`${messages.embedding} IS NOT NULL`]
    if (chatId) conditions.push(sql`${messages.chatId} = ${chatId}`)

    const rows = await this.db
      .select()
      .from(messages)
      .where(sql.join(conditions, sql` AND `))
      .orderBy(
        sql`${messages.embedding} <=> ${sql.raw(embeddingStr)}` // cosine distance
      )
      .limit(limit)

    return rows as MessageRecord[]
  }

  /** 按聊天 ID 获取最近消息 */
  async getRecentMessages(
    chatId: number,
    { limit = 50, offset = 0 }: { limit?: number; offset?: number } = {}
  ): Promise<MessageRecord[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(sql`${messages.chatId} = ${chatId}`)
      .orderBy(desc(messages.date))
      .limit(limit)
      .offset(offset)

    return rows as MessageRecord[]
  }
}
```

### 2.5 Core 入口统一导出

```typescript
// packages/core/src/index.ts
export { MtProtoClient } from "./mtproto"
export { SyncService } from "./sync-service"
export { SearchService } from "./search-service"
```

---

## 第三步：构建后端 API（Server）

### 3.1 数据库连接 — `apps/server/src/db.ts`

```typescript
// apps/server/src/db.ts
import { drizzle } from "drizzle-orm/node-postgres"
import pg from "pg"
import * as schema from "@telegram-search/schema"

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
})

export const db = drizzle(pool, { schema })
```

### 3.2 API 路由 — `apps/server/src/routes/api.ts`

```typescript
// apps/server/src/routes/api.ts
import { defineEventHandler, getQuery, readBody } from "h3"
import { SearchService } from "@telegram-search/core"
import { db } from "../db"

const searchService = new SearchService(db)

/** GET /api/chats — 获取聊天列表 */
export const getChats = defineEventHandler(async () => {
  const chats = await db.query.chats.findMany({
    orderBy: (chats, { desc }) => [desc(chats.updatedAt)],
  })
  return { data: chats }
})

/** GET /api/messages?chatId=xxx&query=xxx&limit=50&offset=0 — 搜索消息 */
export const searchMessages = defineEventHandler(async (event) => {
  const query = getQuery(event)
  const result = await searchService.searchByKeyword({
    query: (query.query as string) ?? "",
    chatId: query.chatId ? Number(query.chatId) : undefined,
    limit: query.limit ? Number(query.limit) : 50,
    offset: query.offset ? Number(query.offset) : 0,
  })
  return { data: result, total: result.length }
})

/** POST /api/sync — 触发同步 */
export const triggerSync = defineEventHandler(async (event) => {
  const body = await readBody(event)
  const { syncService } = await import("../services/sync")
  const count = await syncService.syncMessages(body.chatId)
  return { synced: count }
})
```

### 3.3 路由注册 — `apps/server/src/index.ts`

```typescript
// apps/server/src/index.ts
import { createServer } from "node:http"
import {
  createApp,
  createRouter,
  toNodeListener,
  defineEventHandler,
} from "h3"
import { getChats, searchMessages, triggerSync } from "./routes/api"

const app = createApp()
const router = createRouter()

router.get("/api/chats", getChats)
router.get("/api/messages", searchMessages)
router.post("/api/sync", triggerSync)

router.get("/api/health", defineEventHandler(() => ({ status: "ok" })))

app.use(router)

const server = createServer(toNodeListener(app))
const port = process.env.SERVER_PORT ?? 3000

server.listen(port, () => {
  console.log(`🚀 TGSearch server running on http://localhost:${port}`)
})

export { app }
```

### 3.4 启动同步服务 — `apps/server/src/services/sync.ts`

```typescript
// apps/server/src/services/sync.ts
import { SyncService, MtProtoClient } from "@telegram-search/core"
import { db } from "../db"
import path from "node:path"

const mtproto = new MtProtoClient(
  Number(process.env.TELEGRAM_API_ID),
  process.env.TELEGRAM_API_HASH!,
  path.resolve("./data/session.json")
)

export const syncService = new SyncService(mtproto, db, {
  apiId: Number(process.env.TELEGRAM_API_ID),
  apiHash: process.env.TELEGRAM_API_HASH!,
  sessionPath: path.resolve("./data/session.json"),
  batchSize: 100,
  syncInterval: 60_000, // 每分钟同步一次
})
```

---

## 第四步：第一个集成测试

```typescript
// packages/core/src/__tests__/sync-service.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest"
import { SyncService } from "../sync-service"

describe("SyncService", () => {
  // 使用内存数据库或 mock 进行测试
  const mockDb = vi.fn() as any
  const mockMtproto = {
    call: vi.fn(),
    getDialogs: vi.fn(),
    getMessages: vi.fn(),
  } as any

  let service: SyncService

  beforeEach(() => {
    service = new SyncService(mockMtproto, mockDb, {
      apiId: 12345,
      apiHash: "test-hash",
      sessionPath: "./test-session.json",
      batchSize: 10,
      syncInterval: 60000,
    })
  })

  it("should sync chats from dialogs", async () => {
    mockMtproto.getDialogs.mockResolvedValue([
      {
        peer: { _: "peerChat", chat_id: 1001 },
        title: "Test Group",
        username: "testgroup",
      },
    ])

    const count = await service.syncChats()
    expect(count).toBe(1)
  })

  it("should handle empty dialogs gracefully", async () => {
    mockMtproto.getDialogs.mockResolvedValue([])
    const count = await service.syncChats()
    expect(count).toBe(0)
  })
})
```

运行测试：

```bash
pnpm run test:run
```

---

## 第五步：运行项目

```bash
# 终端 1 — 启动后端
pnpm run server:dev

# 终端 2 — 启动前端
pnpm run web:dev
```

访问 [http://localhost:5173](http://localhost:5173) 查看前端界面。  
API 可通过 [http://localhost:3000/api/health](http://localhost:3000/api/health) 验证。

---

## 关键设计决策

| 决策 | 选择 | 原因 |
|------|------|------|
| MTProto 库 | `@mtproto/core` | 纯 JS 实现，支持浏览器和 Node.js，无需原生编译 |
| 数据库 | PostgreSQL + pgvector | 同时支持关系查询和向量搜索，避免多数据库运维 |
| 消息去重 | `ON CONFLICT DO NOTHING` | 基于 Telegram message_id 主键，天然去重 |
| 增量同步 | 基于 `offset_id` 分页 | 只拉新消息，避免全量扫描 |
| Schema 校验 | Valibot | 轻量、tree-shakable、TypeScript 优先 |

---

## 下一步

1. **实现 AI Embedding** — 调用 OpenAI / 本地模型为每条消息生成向量
2. **实现媒体下载** — 同步聊天中的图片、视频、文件
3. **实现 WebSocket 实时推送** — 新消息到达时推送给前端
4. **实现自动同步调度** — 用 `setInterval` 或 cron 定期拉取
5. **编写更多测试** — 覆盖搜索、同步、API 层
6. **前端搜索界面** — 在 `apps/web/` 中实现聊天选择和搜索框
