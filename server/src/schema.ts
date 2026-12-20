import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = () => new Date();

export const conversations = sqliteTable("conversations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  conversationId: integer("conversation_id").notNull(),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  content: text("content").notNull(),
  sourcesJson: text("sources_json"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  category: text("category", { enum: ["gmail", "planning", "github", "personal"] })
    .notNull()
    .default("personal"),
  status: text("status", {
    enum: ["queued", "running", "done", "failed", "needs_permission"],
  })
    .notNull()
    .default("queued"),
  result: text("result"),
  agentTaskId: text("agent_task_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const reminders = sqliteTable("reminders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  note: text("note").notNull().default(""),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  done: integer("done").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const memories = sqliteTable("memories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  assistantName: text("assistant_name").notNull().default("Sage"),
  tone: text("tone").notNull().default("Warm and direct"),
  instructions: text("instructions").notNull().default(""),
});
