import { defineConfig } from "drizzle-kit"

export default defineConfig({
  schema: "./packages/schema/src/tables/*.ts",
  out: "./drizzle/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
})
