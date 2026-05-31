// @telegram-search/server — H3 backend server
// WebSocket + REST API for Telegram chat search and backup

import { createServer } from "node:http"
import { createApp, toNodeListener } from "h3"

const app = createApp()

const server = createServer(toNodeListener(app))

const port = process.env.SERVER_PORT ?? 3000
const host = process.env.SERVER_HOST ?? "0.0.0.0"

server.listen(port, host, () => {
  console.log(`Server running at http://${host}:${port}`)
})

export { app }
