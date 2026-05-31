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