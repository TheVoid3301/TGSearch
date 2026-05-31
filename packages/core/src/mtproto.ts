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