import { pgTable, text, bigint, integer, timestamp, boolean, jsonb, vector } from "drizzle-orm/pg-core";
import { index } from "drizzle-orm/pg-core";
import { chats } from "./chats"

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