import { pgTable, text, bigint, timestamp } from "drizzle-orm/pg-core"

export const chats = pgTable("chats", {
  id: bigint("id", { mode: "number" }).primaryKey(), // Telegram chat_id
  title: text("title").notNull(),
  type: text("type").notNull(),                       // "user" | "group" | "channel" | "supergroup"
  username: text("username"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
})