import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const categorySchema = z.enum(["gmail", "planning", "github", "personal"]);
const taskStatusSchema = z.enum(["queued", "running", "done", "failed", "needs_permission"]);

const sourceSchema = z.object({
  title: z.string(),
  url: z.string().nullable(),
  source: z.string().nullable(),
});

const thinkingSchema = z.object({
  summary: z.string(),
  steps: z.array(z.object({ title: z.string(), detail: z.string() })),
  checks: z.array(z.string()),
  seconds: z.number().nullable(),
});

const messageSchema = z.object({
  id: z.number(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  sources: z.array(sourceSchema),
  followups: z.array(z.string()),
  thinking: thinkingSchema.nullable(),
  created_at: z.string(),
});

const taskSchema = z.object({
  id: z.number(),
  title: z.string(),
  detail: z.string(),
  category: categorySchema,
  status: taskStatusSchema,
  result: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

function dbOf(ctx: Ctx) {
  return ctx.db<typeof schema>();
}
type Db = ReturnType<typeof dbOf>;

async function loadSettings(db: Db) {
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  const existing = rows[0];
  if (existing) return existing;
  const [inserted] = await db
    .insert(schema.settings)
    .values({ id: 1, assistantName: "Sage", tone: "Warm and direct", instructions: "" })
    .returning();
  if (!inserted) throw new Error("Could not create assistant settings.");
  return inserted;
}

function parseMeta(raw: string | null): {
  sources: z.infer<typeof sourceSchema>[];
  followups: string[];
  thinking: z.infer<typeof thinkingSchema> | null;
} {
  if (!raw) return { sources: [], followups: [], thinking: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const obj = parsed as { sources?: unknown; followups?: unknown; thinking?: unknown };
      const sources = Array.isArray(obj.sources)
        ? obj.sources.flatMap((s) => {
            const r = sourceSchema.safeParse(s);
            return r.success ? [r.data] : [];
          })
        : [];
      const followups = Array.isArray(obj.followups)
        ? obj.followups.filter((f): f is string => typeof f === "string")
        : [];
      const thinkingParsed = thinkingSchema.safeParse(obj.thinking);
      return { sources, followups, thinking: thinkingParsed.success ? thinkingParsed.data : null };
    }
  } catch {
    // Stored meta is best-effort; a bad row should not break the thread.
  }
  return { sources: [], followups: [], thinking: null };
}

function serializeMessage(row: typeof schema.messages.$inferSelect) {
  const meta = parseMeta(row.sourcesJson);
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    sources: meta.sources,
    followups: meta.followups,
    thinking: meta.thinking,
    created_at: row.createdAt.toISOString(),
  };
}

function serializeTask(row: typeof schema.tasks.$inferSelect) {
  return {
    id: row.id,
    title: row.title,
    detail: row.detail,
    category: row.category,
    status: row.status,
    result: row.result,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

const CATEGORY_BRIEF: Record<z.infer<typeof categorySchema>, string> = {
  gmail:
    "This is a Gmail task. Use the user's connected Gmail. Read, search, summarize, and organize as asked. Never send, reply to, forward, delete, or unsubscribe from anything without the user's approval — if the task needs that, stop and report needs_permission with the exact draft/action awaiting approval.",
  planning:
    "This is a planning/reminders task. Use the user's connected calendar and notes if available. Do not invent events; if no calendar is connected, say so and plan only from what the task itself states.",
  github:
    "This is a GitHub/coding task. The user granted access to all their repositories. Reading repos, issues, and PRs is fine. Do not push code, merge, close issues, or change settings without approval — report needs_permission instead. If a specific repo still is not reachable, report needs_permission naming it.",
  personal:
    "This is a general personal task. Use connected accounts and web research as needed. Do not spend money, send messages, or take irreversible actions without approval — report needs_permission instead.",
};

async function delegateTask(ctx: Ctx, task: typeof schema.tasks.$inferSelect) {
  const db = ctx.db<typeof schema>();
  const message = [
    `You are the user's personal agent, working a background task delegated from their Personal AI Chatbot web app (slug: personal-ai-chatbot). The user may be away — work autonomously and finish the job.`,
    ``,
    `Task #${task.id}: ${task.title}`,
    task.detail ? `Details from the user: ${task.detail}` : ``,
    ``,
    CATEGORY_BRIEF[task.category],
    ``,
    `Ground rules: never invent account data (emails, repos, events) you could not actually read. If a needed connection or permission is missing, that is a needs_permission result, not a failure to hide. Keep the result concise but complete, in plain text with short headings or bullets, and include any source links exactly as you found them.`,
    ``,
    `When you are done, save the outcome by calling the artifact action "saveTaskResult" with taskId=${task.id}, status one of "done", "failed", or "needs_permission", and result set to your full report for the user. That saved result is how the user sees your work in the app, so make it self-contained.`,
  ]
    .filter(Boolean)
    .join("\n");

  const spawned = await ctx.agent.spawnTask(message, { expectsAction: "saveTaskResult" });
  if (!spawned.ok) {
    const [updated] = await db
      .update(schema.tasks)
      .set({
        status: "failed",
        result: `Could not start the background agent: ${spawned.error}. Try delegating again.`,
        updatedAt: new Date(),
      })
      .where(eq(schema.tasks.id, task.id))
      .returning();
    return updated ?? task;
  }
  const [updated] = await db
    .update(schema.tasks)
    .set({ status: "running", agentTaskId: spawned.taskId, result: null, updatedAt: new Date() })
    .where(eq(schema.tasks.id, task.id))
    .returning();
  return updated ?? task;
}

export const Actions = {
  getHome: defineAction({
    description:
      "Loads the assistant home: recent conversations, automation tasks, reminders, memory notes, and persona settings.",
    request: z.object({}),
    response: z.object({
      conversations: z.array(
        z.object({ id: z.number(), title: z.string(), updated_at: z.string() }),
      ),
      tasks: z.array(taskSchema),
      reminders: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          note: z.string(),
          due_at: z.string().nullable(),
          done: z.boolean(),
          created_at: z.string(),
        }),
      ),
      memories: z.array(z.object({ id: z.number(), text: z.string(), created_at: z.string() })),
      settings: z.object({
        assistantName: z.string(),
        tone: z.string(),
        instructions: z.string(),
      }),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [conversations, tasks, reminders, memories, settings] = await Promise.all([
        db.select().from(schema.conversations).orderBy(desc(schema.conversations.updatedAt)).limit(30),
        db.select().from(schema.tasks).orderBy(desc(schema.tasks.updatedAt)).limit(50),
        db.select().from(schema.reminders).orderBy(asc(schema.reminders.done), asc(schema.reminders.id)).limit(100),
        db.select().from(schema.memories).orderBy(desc(schema.memories.id)).limit(50),
        loadSettings(db),
      ]);
      return {
        conversations: conversations.map((c) => ({
          id: c.id,
          title: c.title,
          updated_at: c.updatedAt.toISOString(),
        })),
        tasks: tasks.map(serializeTask),
        reminders: reminders.map((r) => ({
          id: r.id,
          title: r.title,
          note: r.note,
          due_at: r.dueAt ? r.dueAt.toISOString() : null,
          done: r.done === 1,
          created_at: r.createdAt.toISOString(),
        })),
        memories: memories.map((m) => ({
          id: m.id,
          text: m.text,
          created_at: m.createdAt.toISOString(),
        })),
        settings: {
          assistantName: settings.assistantName,
          tone: settings.tone,
          instructions: settings.instructions,
        },
      };
    },
  }),

  getConversation: defineAction({
    description: "Loads one conversation thread with all its messages in order.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      conversation: z.object({ id: z.number(), title: z.string() }).nullable(),
      messages: z.array(messageSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.conversations)
        .where(eq(schema.conversations.id, args.id));
      const conversation = rows[0];
      if (!conversation) return { conversation: null, messages: [] };
      const msgs = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, args.id))
        .orderBy(asc(schema.messages.id))
        .limit(200);
      return {
        conversation: { id: conversation.id, title: conversation.title },
        messages: msgs.map(serializeMessage),
      };
    },
  }),

  deleteConversation: defineAction({
    description: "Deletes a conversation and all of its messages.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.messages).where(eq(schema.messages.conversationId, args.id)),
        db.delete(schema.conversations).where(eq(schema.conversations.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  sendMessage: defineAction({
    description:
      "Sends a chat message to the personal assistant (optionally grounded in a live web search, or with Think mode's deeper reasoning pass before answering) and saves the reply in the conversation.",
    request: z.object({
      conversationId: z.number().int().positive().nullable().default(null),
      text: z.string().trim().min(1, "Write a message first.").max(4000),
      research: z.boolean().default(false),
      think: z.boolean().default(false),
    }),
    response: z.object({
      conversationId: z.number(),
      title: z.string(),
      message: messageSchema,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(db);
      const memoryRows = await db
        .select()
        .from(schema.memories)
        .orderBy(desc(schema.memories.id))
        .limit(30);

      let conversationId = args.conversationId;
      let title = "";
      let history: (typeof schema.messages.$inferSelect)[] = [];
      if (conversationId != null) {
        const rows = await db
          .select()
          .from(schema.conversations)
          .where(eq(schema.conversations.id, conversationId));
        const existing = rows[0];
        if (!existing) conversationId = null;
        else {
          title = existing.title;
          history = await db
            .select()
            .from(schema.messages)
            .where(eq(schema.messages.conversationId, conversationId))
            .orderBy(desc(schema.messages.id))
            .limit(20);
          history.reverse();
        }
      }
      if (conversationId == null) {
        title = args.text.slice(0, 60);
        const [created] = await db
          .insert(schema.conversations)
          .values({ title })
          .returning();
        if (!created) throw new Error("Could not start a conversation.");
        conversationId = created.id;
      }

      await db.insert(schema.messages).values({
        conversationId,
        role: "user",
        content: args.text,
      });

      let sources: z.infer<typeof sourceSchema>[] = [];
      let researchNote = "";
      if (args.research) {
        try {
          const found = await ctx.tool.web_search(args.text);
          const results = found.content.results.slice(0, 5);
          sources = results.map((r) => ({ title: r.title, url: r.url, source: r.source }));
          researchNote =
            results.length > 0
              ? `\n\nLive web search results to ground your answer (cite sources by name, do not invent facts beyond them):\n${results
                  .map(
                    (r, i) =>
                      `${i + 1}. ${r.title} (${r.source ?? "web"})${r.published_at ? `, ${r.published_at}` : ""}\n${r.snippet ?? ""}\n${r.url ?? ""}`,
                  )
                  .join("\n\n")}`
              : "\n\nA live web search returned no results; say so plainly if the question needs current information.";
        } catch {
          researchNote =
            "\n\nA live web search was attempted but failed; if the question needs current information, say you could not check the web right now rather than guessing.";
        }
      }

      const historyText = history
        .map((m) => `${m.role === "user" ? "User" : settings.assistantName}: ${m.content}`)
        .join("\n\n");
      const memoryText =
        memoryRows.length > 0
          ? `\n\nThings the user asked you to remember:\n${memoryRows.map((m) => `- ${m.text}`).join("\n")}`
          : "";

      // Think mode: a dedicated reasoning pass before answering. Sage breaks
      // the problem down, weighs options, and checks its own assumptions;
      // the final reply is then written from that thinking, and the thinking
      // itself is saved on the message so the user can open it.
      let thinking: z.infer<typeof thinkingSchema> | null = null;
      let thinkingNote = "";
      if (args.think) {
        const thinkStarted = Date.now();
        const reasoning = await ctx.inference.complete(
          `${historyText ? `Conversation so far:\n${historyText}\n\n` : ""}User: ${args.text}${researchNote}`,
          {
            schema: z.object({
              summary: z.string().min(1).max(160),
              steps: z
                .array(
                  z.object({
                    title: z.string().min(1).max(80),
                    detail: z.string().min(1).max(600),
                  }),
                )
                .min(2)
                .max(6),
              checks: z.array(z.string().min(1).max(200)).max(4),
            }),
            system: [
              `You are ${settings.assistantName}, the user's personal AI assistant, in Think mode. Before answering, think the problem through properly. This thinking will be shown to the user, so write it plainly and honestly — no filler, no pretending to know things you don't.`,
              settings.instructions ? `User's standing instructions: ${settings.instructions}` : "",
              `Work through it in steps: what the user is really asking and what a good outcome looks like; the key facts, constraints, and unknowns; the realistic options or approaches with their trade-offs; where you might be wrong, what could change the answer, and what to verify; then the approach you recommend and why. Adapt the steps to the question — a maths or logic problem needs working shown, a decision needs criteria and trade-offs, a plan needs sequencing and risks. Skip steps that don't apply rather than padding.`,
              `In "checks", list the assumptions you are making, anything you are unsure about, and anything the user should verify — be specific. If there is nothing material, return an empty list.`,
              `Do not write the final answer yet; this is the thinking that the answer will be built from. Never invent facts about the user's Gmail, GitHub, calendar, or life — flag those as unknowns instead.`,
              memoryText,
            ]
              .filter(Boolean)
              .join("\n"),
            timeout_secs: 120,
          },
        );
        thinking = {
          ...reasoning,
          seconds: Math.max(1, Math.round((Date.now() - thinkStarted) / 1000)),
        };
        thinkingNote = `\n\nYour thinking on this (work from it; don't just repeat it back):\nSummary: ${reasoning.summary}\n${reasoning.steps
          .map((s, i) => `${i + 1}. ${s.title} — ${s.detail}`)
          .join("\n")}${reasoning.checks.length ? `\nAssumptions/uncertainties to be honest about: ${reasoning.checks.join("; ")}` : ""}`;
      }

      const completion = await ctx.inference.complete(
        `${historyText ? `Conversation so far:\n${historyText}\n\n` : ""}User: ${args.text}${researchNote}${thinkingNote}`,
        {
          schema: z.object({
            reply: z.string().min(1),
            title: z.string().max(60),
            followups: z.array(z.string().max(120)).max(3),
          }),
          system: [
            `You are ${settings.assistantName}, the user's personal AI assistant in their own chatbot web app. Tone: ${settings.tone}.`,
            settings.instructions ? `User's standing instructions: ${settings.instructions}` : "",
            `You help with anything personal: planning, writing, coding, research, decisions, learning, and automating tasks. Be genuinely useful and specific, not generic. Use short paragraphs, bullets, or numbered steps when they help; plain text only, no markdown tables.`,
            `You cannot directly read the user's Gmail, GitHub, or calendar inside chat, and you must never invent emails, repos, or events. When a request needs their accounts or long background work, say so and suggest delegating it as a 24/7 task in the Tasks tab, where their agent works with connected accounts.`,
            thinking
              ? `Think mode is on and your thinking is included in the prompt. Write the final answer from it: lead with the conclusion or recommendation, then the reasoning that matters, the trade-offs, and the next step. Be honest about the assumptions and uncertainties you flagged. The user can already open your thought process, so don't narrate it step by step — give them the answer it led to.`
              : "",
            `Also suggest a short conversation title (max 6 words) and up to 3 brief follow-up prompts the user might tap next.`,
            memoryText,
          ]
            .filter(Boolean)
            .join("\n"),
          timeout_secs: 90,
        },
      );

      const [saved] = await db
        .insert(schema.messages)
        .values({
          conversationId,
          role: "assistant",
          content: completion.reply,
          sourcesJson: JSON.stringify({ sources, followups: completion.followups, thinking }),
        })
        .returning();
      if (!saved) throw new Error("Could not save the assistant reply.");

      const isNewTitle = history.length === 0;
      if (isNewTitle && completion.title.trim()) title = completion.title.trim();
      await db
        .update(schema.conversations)
        .set({ title, updatedAt: new Date() })
        .where(eq(schema.conversations.id, conversationId));

      ctx.invalidateQueries();
      return { conversationId, title, message: serializeMessage(saved) };
    },
  }),

  createTask: defineAction({
    description:
      "Creates an automation task (Gmail, planning, GitHub, or personal) and optionally delegates it to the user's background agent right away.",
    request: z.object({
      title: z.string().trim().min(1, "Give the task a title.").max(200),
      detail: z.string().trim().max(2000).default(""),
      category: categorySchema.default("personal"),
      runNow: z.boolean().default(true),
    }),
    response: z.object({ task: taskSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [created] = await db
        .insert(schema.tasks)
        .values({
          title: args.title,
          detail: args.detail,
          category: args.category,
          status: "queued",
        })
        .returning();
      if (!created) throw new Error("Could not create the task.");
      const task = args.runNow ? await delegateTask(ctx, created) : created;
      ctx.invalidateQueries();
      return { task: serializeTask(task) };
    },
  }),

  retryTask: defineAction({
    description: "Delegates an existing automation task to the background agent again.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ task: taskSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.id));
      const existing = rows[0];
      if (!existing) throw new Error("That task no longer exists.");
      const task = await delegateTask(ctx, existing);
      ctx.invalidateQueries();
      return { task: serializeTask(task) };
    },
  }),

  saveTaskResult: defineAction({
    description:
      "Saves the background agent's report for a delegated automation task (called by the agent when it finishes).",
    request: z.object({
      taskId: z.number().int().positive(),
      status: z.enum(["done", "failed", "needs_permission"]),
      result: z.string().trim().min(1).max(20000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.tasks)
        .set({ status: args.status, result: args.result, updatedAt: new Date() })
        .where(eq(schema.tasks.id, args.taskId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  checkTasks: defineAction({
    description:
      "Checks running background tasks and records the agent's final report if one finished without saving.",
    request: z.object({}),
    response: z.object({ updated: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const running = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.status, "running"))
        .limit(20);
      let updated = 0;
      for (const task of running) {
        if (!task.agentTaskId) continue;
        try {
          const status = await ctx.agent.status(task.agentTaskId);
          if (status.status === "completed") {
            await db
              .update(schema.tasks)
              .set({
                status: "done",
                result:
                  status.finalResponse?.trim() ||
                  "The background agent finished this task but left no written report.",
                updatedAt: new Date(),
              })
              .where(eq(schema.tasks.id, task.id));
            updated += 1;
          } else if (status.status === "failed" || status.status === "not_found") {
            await db
              .update(schema.tasks)
              .set({
                status: "failed",
                result:
                  status.failureReason?.trim() ||
                  "The background agent could not finish this task. Delegate it again to retry.",
                updatedAt: new Date(),
              })
              .where(eq(schema.tasks.id, task.id));
            updated += 1;
          }
        } catch {
          // A status check failure leaves the task running; the next poll retries.
        }
      }
      if (updated > 0) ctx.invalidateQueries();
      return { updated };
    },
  }),

  deleteTask: defineAction({
    description: "Deletes an automation task and its saved result.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.tasks).where(eq(schema.tasks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createReminder: defineAction({
    description: "Adds a reminder, optionally with a due date and time, to the user's plan.",
    request: z.object({
      title: z.string().trim().min(1, "Write what to remember.").max(200),
      note: z.string().trim().max(1000).default(""),
      dueAt: z.string().nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let dueAt: Date | null = null;
      if (args.dueAt) {
        const parsed = new Date(args.dueAt);
        if (Number.isNaN(parsed.getTime())) throw new Error("That due date is not valid.");
        dueAt = parsed;
      }
      const [created] = await db
        .insert(schema.reminders)
        .values({ title: args.title, note: args.note, dueAt })
        .returning();
      if (!created) throw new Error("Could not save the reminder.");
      ctx.invalidateQueries();
      return { id: created.id };
    },
  }),

  toggleReminder: defineAction({
    description: "Marks a reminder done or not done.",
    request: z.object({ id: z.number().int().positive(), done: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reminders)
        .set({ done: args.done ? 1 : 0 })
        .where(eq(schema.reminders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteReminder: defineAction({
    description: "Deletes a reminder.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.reminders).where(eq(schema.reminders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  planMyDay: defineAction({
    description:
      "Builds today's plan from the user's open reminders, recent automation tasks, and memory notes, saved as a new conversation.",
    request: z.object({ todayLabel: z.string().trim().max(60).default("") }),
    response: z.object({ conversationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(db);
      const [reminderRows, taskRows, memoryRows] = await Promise.all([
        db.select().from(schema.reminders).where(eq(schema.reminders.done, 0)).limit(50),
        db.select().from(schema.tasks).orderBy(desc(schema.tasks.updatedAt)).limit(15),
        db.select().from(schema.memories).orderBy(desc(schema.memories.id)).limit(20),
      ]);

      const facts = [
        `Today: ${args.todayLabel || new Date().toDateString()}`,
        `Open reminders (${reminderRows.length}):`,
        ...reminderRows.map(
          (r) =>
            `- ${r.title}${r.dueAt ? ` (due ${r.dueAt.toISOString()})` : ""}${r.note ? ` — ${r.note}` : ""}`,
        ),
        `Recent automation tasks (${taskRows.length}):`,
        ...taskRows.map((t) => `- [${t.category}/${t.status}] ${t.title}`),
        memoryRows.length ? `Remembered about the user:` : "",
        ...memoryRows.map((m) => `- ${m.text}`),
      ]
        .filter(Boolean)
        .join("\n");

      const completion = await ctx.inference.complete(
        `Plan my day from these facts only:\n\n${facts}`,
        {
          schema: z.object({ reply: z.string().min(1) }),
          system: `You are ${settings.assistantName}, the user's personal assistant. Tone: ${settings.tone}. Build a realistic plan for today: what to do first, a simple order for the rest, anything overdue or waiting on permission, and one small win to end the day. Plain text with short headings and bullets. Never invent calendar events, emails, or commitments that are not in the facts; if the list is empty, say the day is clear and suggest how to use it. Note that Gmail/calendar checks can be delegated as 24/7 tasks.`,
          timeout_secs: 90,
        },
      );

      const title = `Daily plan${args.todayLabel ? ` — ${args.todayLabel}` : ""}`.slice(0, 60);
      const [conversation] = await db
        .insert(schema.conversations)
        .values({ title })
        .returning();
      if (!conversation) throw new Error("Could not save the daily plan.");
      await db.insert(schema.messages).values({
        conversationId: conversation.id,
        role: "assistant",
        content: completion.reply,
        sourcesJson: JSON.stringify({
          sources: [],
          followups: ["Make this plan lighter", "Add time blocks", "What should I delegate?"],
        }),
      });
      ctx.invalidateQueries();
      return { conversationId: conversation.id };
    },
  }),

  saveSettings: defineAction({
    description: "Saves the assistant's name, tone, and the user's standing instructions.",
    request: z.object({
      assistantName: z.string().trim().min(1, "Give your assistant a name.").max(40),
      tone: z.string().trim().min(1).max(80),
      instructions: z.string().trim().max(2000).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await loadSettings(db);
      await db
        .update(schema.settings)
        .set({
          assistantName: args.assistantName,
          tone: args.tone,
          instructions: args.instructions,
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addMemory: defineAction({
    description: "Saves a note the assistant should remember about the user in future chats.",
    request: z.object({ text: z.string().trim().min(1, "Write what to remember.").max(500) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [created] = await db
        .insert(schema.memories)
        .values({ text: args.text })
        .returning();
      if (!created) throw new Error("Could not save that memory.");
      ctx.invalidateQueries();
      return { id: created.id };
    },
  }),

  deleteMemory: defineAction({
    description: "Forgets one saved memory note.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.memories).where(eq(schema.memories.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
