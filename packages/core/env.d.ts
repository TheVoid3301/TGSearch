declare module "@mtproto/core" {
  interface MTProtoOptions {
    api_id: number
    api_hash: string
    storageOptions?: {
      path?: string
      instance?: any
    }
    test?: boolean
    customLocalStorage?: boolean
    dcList?: any
    ssl?: any
    userAgent?: string
    transport?: string
  }

  interface CallOptions {
    dcId?: number
    syncAuth?: boolean
    noResponse?: boolean
    maxRetries?: number
  }

  class MTProto {
    constructor(options: MTProtoOptions)
    call(method: string, params?: Record<string, unknown>, options?: CallOptions): Promise<any>
    download(mediaLocation: any, options?: { dcId?: number; size?: number }): Promise<Uint8Array>
    updateInitConnectionParams(params: Record<string, unknown>): void
  }

  export default MTProto
}

declare module "@mtproto/core/src/utils/common" {
  export function getRandomId(): number
}
