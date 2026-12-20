import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Home = ApiResponse<typeof api, "getHome">;
type Task = Home["tasks"][number];
type Reminder = Home["reminders"][number];
type Message = ApiResponse<typeof api, "getConversation">["messages"][number];
type Category = Task["category"];
type View = "chat" | "tasks" | "plan" | "you";
type Mode = "chat" | "think" | "research" | "delegate";

const CATEGORY_LABEL: Record<Category, string> = {
  gmail: "Gmail",
  planning: "Planning",
  github: "GitHub & code",
  personal: "Personal",
};

const STATUS_LABEL: Record<Task["status"], string> = {
  queued: "Queued",
  running: "Working now",
  done: "Done",
  failed: "Needs a retry",
  needs_permission: "Waiting on you",
};

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  mail: "M4 6h16v12H4z M4 7l8 6 8-6",
  calendar: "M5 5h14v15H5z M5 10h14 M8 3v4 M16 3v4",
  code: "M8 6l-5 6 5 6 M16 6l5 6-5 6",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
  send: "M22 2L11 13 M22 2l-7 20-4-9-9-4z",
  plus: "M12 5v14 M5 12h14",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13",
  check: "M4 12.5l5 5L20 6.5",
  refresh: "M20 12a8 8 0 1 1-2.3-5.6 M20 3v5h-5",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2",
  chat: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z",
  list: "M8 6h13 M8 12h13 M8 18h13 M3.5 6h.01 M3.5 12h.01 M3.5 18h.01",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c1.5-4 5-6 8-6s6.5 2 8 6",
  moon: "M20 14A8.5 8.5 0 1 1 10 4a7 7 0 0 0 10 10z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z",
  bolt: "M13 2L4 14h6l-1 8 9-12h-6z",
  bulb: "M9 18h6 M10 21h4 M12 3a6 6 0 0 1 3.6 10.8c-.7.5-1.1 1.1-1.1 2.2h-5c0-1.1-.4-1.7-1.1-2.2A6 6 0 0 1 12 3z",
  chevron: "M6 9l6 6 6-6",
};

function formatWhen(iso: string | null): string {
  if (!iso) return "No date";
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `Today, ${time}`;
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

type AssistantState = "idle" | "thinking" | "working" | "responding";

const STATE_LABEL: Record<AssistantState, string> = {
  idle: "Available",
  thinking: "Thinking",
  working: "Working in the background",
  responding: "Responding",
};

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Still up?";
  if (h < 12) return "Good morning.";
  if (h < 17) return "Good afternoon.";
  if (h < 22) return "Good evening.";
  return "Working late?";
}

export function App() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>("chat");
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("chat");
  const [category, setCategory] = useState<Category>("personal");
  const [draft, setDraft] = useState("");
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [pendingThink, setPendingThink] = useState(false);
  const [notice, setNotice] = useState("");
  const [responding, setResponding] = useState(false);

  const home = useQuery({
    queryKey: ["home"],
    queryFn: () => api.getHome({}),
    refetchInterval: (query) =>
      query.state.data?.tasks.some((t) => t.status === "running") ? 15000 : false,
  });
  const thread = useQuery({
    queryKey: ["conversation", conversationId],
    queryFn: () => api.getConversation({ id: conversationId ?? 0 }),
    enabled: conversationId != null,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["home"] });
    void queryClient.invalidateQueries({ queryKey: ["conversation"] });
  };

  const data = home.data;
  const assistantName = data?.settings.assistantName || "Sage";
  const runningCount = data?.tasks.filter((t) => t.status === "running").length ?? 0;
  const waitingCount = data?.tasks.filter((t) => t.status === "needs_permission").length ?? 0;
  const openReminders = data?.reminders.filter((r) => !r.done).length ?? 0;

  const checkTasks = useMutation({
    mutationFn: () => api.checkTasks({}),
    onSuccess: ({ updated }) => {
      if (updated > 0) invalidate();
    },
    onError: () => {},
  });
  const checkRef = useRef(checkTasks.mutate);
  checkRef.current = checkTasks.mutate;
  useEffect(() => {
    if (runningCount === 0) return;
    const timer = setInterval(() => checkRef.current(), 25000);
    return () => clearInterval(timer);
  }, [runningCount]);

  const send = useMutation({
    mutationFn: (text: string) =>
      api.sendMessage({
        conversationId,
        text,
        research: mode === "research",
        think: mode === "think",
      }),
    onSuccess: (result) => {
      setResponding(true);
      setTimeout(() => setResponding(false), 2800);
      setConversationId(result.conversationId);
      setPendingText(null);
      setPendingThink(false);
      setDraft("");
      invalidate();
    },
    onError: (error) => {
      setPendingText(null);
      setPendingThink(false);
      setNotice(error instanceof Error ? error.message : "Sage could not reply. Try again.");
    },
  });

  const delegate = useMutation({
    mutationFn: (input: { title: string; detail: string; category: Category }) =>
      api.createTask({ ...input, runNow: true }),
    onSuccess: ({ task }) => {
      setDraft("");
      setPendingText(null);
      setView("tasks");
      setNotice(
        task.status === "running"
          ? `Delegated. Sage is working on “${task.title}” in the background — you can close the app.`
          : `Saved “${task.title}”. Status: ${STATUS_LABEL[task.status]}.`,
      );
      invalidate();
    },
    onError: (error) => {
      setPendingText(null);
      setNotice(error instanceof Error ? error.message : "Could not delegate that task.");
    },
  });

  const planDay = useMutation({
    mutationFn: () =>
      api.planMyDay({
        todayLabel: new Date().toLocaleDateString([], {
          weekday: "long",
          month: "long",
          day: "numeric",
        }),
      }),
    onSuccess: ({ conversationId: id }) => {
      setConversationId(id);
      setView("chat");
      setNotice("");
      invalidate();
    },
    onError: (error) =>
      setNotice(error instanceof Error ? error.message : "Could not build today's plan."),
  });

  function submitComposer(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) {
      setNotice(
        mode === "delegate"
          ? "Describe the task first — what should Sage handle?"
          : "Write a message first.",
      );
      return;
    }
    setNotice("");
    if (mode === "delegate") {
      const [firstLine = text] = text.split("\n");
      delegate.mutate({
        title: firstLine.slice(0, 200),
        detail: text.length > firstLine.length ? text : "",
        category,
      });
    } else {
      setPendingText(text);
      setPendingThink(mode === "think");
      send.mutate(text);
    }
  }

  function quickDelegate(cat: Category, text: string) {
    setCategory(cat);
    setMode("delegate");
    setDraft(text);
    setView("chat");
    setConversationId(null);
    setNotice("Edit it if you like, then tap Delegate — Sage works on it in the background.");
  }

  const busy = send.isPending || delegate.isPending;
  const assistantState: AssistantState = busy
    ? "thinking"
    : responding
      ? "responding"
      : runningCount > 0
        ? "working"
        : "idle";

  return (
    <div className="min-h-screen text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      <header className="header-bar sticky top-0 z-20 pt-safe">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-3 py-2.5 sm:px-4">
          <span className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
            <span className="avatar-mark h-8 w-8 shrink-0 text-sm" aria-hidden="true">
              {assistantName.charAt(0).toUpperCase()}
            </span>
            <span>{assistantName}</span>
          </span>
          <span className="ml-1 hidden items-center gap-1.5 text-xs text-[var(--dim)] md:flex">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--success)]" />
            Available 24/7
          </span>
          <nav aria-label="Main" className="ml-auto flex gap-0.5 sm:gap-1">
            {(
              [
                ["chat", "Chat", ICONS.chat],
                ["tasks", "Tasks", ICONS.bolt],
                ["plan", "Plan", ICONS.calendar],
                ["you", "You", ICONS.user],
              ] as [View, string, string][]
            ).map(([v, label, icon]) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`flex items-center gap-1.5 rounded-full px-2 py-1.5 text-sm font-medium sm:px-3 ${
                  view === v
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                }`}
              >
                <span className="hidden min-[480px]:inline-flex">
                  <Icon d={icon} size={15} />
                </span>
                <span>{label}</span>
                {v === "tasks" && runningCount + waitingCount > 0 && (
                  <span className="rounded-full bg-[var(--danger)] px-1.5 text-[11px] font-semibold text-white">
                    {runningCount + waitingCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-10">
        {notice && (
          <p
            role="status"
            className="panel mt-4 rounded-[var(--radius)] px-4 py-3 text-sm"
          >
            {notice}
          </p>
        )}

        {home.isPending && (
          <div className="flex flex-col items-center gap-3 py-20" role="status">
            <span className="avatar-mark h-11 w-11 text-base" aria-hidden="true">
              {assistantName.charAt(0).toUpperCase()}
            </span>
            <p className="text-sm text-[var(--dim)]">Loading {assistantName}…</p>
          </div>
        )}
        {home.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--dim)]">Could not load your assistant.</p>
            <button
              type="button"
              onClick={() => void home.refetch()}
              className="btn-primary mt-3 rounded-full px-4 py-2 font-semibold"
            >
              Try again
            </button>
          </div>
        )}

        {data && view === "chat" && (
          <ChatView
            data={data}
            assistantName={assistantName}
            conversationId={conversationId}
            messages={thread.data?.messages ?? []}
            threadLoading={thread.isPending && conversationId != null}
            pendingText={pendingText}
            pendingThink={pendingThink}
            busy={busy}
            mode={mode}
            setMode={setMode}
            category={category}
            setCategory={setCategory}
            draft={draft}
            setDraft={setDraft}
            onSubmit={submitComposer}
            onNewChat={() => {
              setConversationId(null);
              setDraft("");
              setNotice("");
            }}
            onOpenConversation={(id) => {
              setConversationId(id);
              setNotice("");
            }}
            onDeleteConversation={(id) => {
              if (id === conversationId) setConversationId(null);
              void api.deleteConversation({ id }).then(invalidate);
            }}
            onFollowup={(text) => {
              // Keep Think/Research on for the follow-up; only Delegate
              // needs switching back to a reply mode.
              if (mode === "delegate") setMode("chat");
              setPendingText(text);
              setPendingThink(mode === "think");
              send.mutate(text);
            }}
            onQuickDelegate={quickDelegate}
            onPlanDay={() => planDay.mutate()}
            planBusy={planDay.isPending}
            onGoTasks={() => setView("tasks")}
            onGoPlan={() => setView("plan")}
            assistantState={assistantState}
            runningCount={runningCount}
            waitingCount={waitingCount}
            openReminders={openReminders}
          />
        )}

        {data && view === "tasks" && (
          <TasksView data={data} assistantName={assistantName} invalidate={invalidate} setNotice={setNotice} />
        )}
        {data && view === "plan" && (
          <PlanView
            data={data}
            invalidate={invalidate}
            setNotice={setNotice}
            onPlanDay={() => planDay.mutate()}
            planBusy={planDay.isPending}
          />
        )}
        {data && view === "you" && (
          <YouView data={data} invalidate={invalidate} setNotice={setNotice} />
        )}
      </main>
    </div>
  );
}

function Composer(props: {
  mode: Mode;
  setMode: (m: Mode) => void;
  category: Category;
  setCategory: (c: Category) => void;
  draft: string;
  setDraft: (s: string) => void;
  onSubmit: (e: FormEvent) => void;
  busy: boolean;
  assistantName: string;
  large?: boolean;
}) {
  const { mode, setMode } = props;
  return (
    <form
      onSubmit={props.onSubmit}
      className="panel rounded-2xl p-3 focus-within:border-[var(--accent)]"
    >
      <label htmlFor={props.large ? "composer-large" : "composer"} className="sr-only">
        Message {props.assistantName}
      </label>
      <textarea
        id={props.large ? "composer-large" : "composer"}
        {...FIELDS.sendMessage.text}
        value={props.draft}
        onChange={(e) => props.setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            props.onSubmit(e);
          }
        }}
        rows={props.large ? 3 : 2}
        placeholder={
          mode === "delegate"
            ? "Hand it over — e.g. “Check my Gmail for anything urgent and summarize it”"
            : mode === "think"
              ? "Ask something hard — a decision, a plan, a problem to work through"
              : mode === "research"
                ? "Ask anything current — Sage checks the web first"
                : `Ask ${props.assistantName} anything…`
        }
        className="w-full resize-none bg-transparent px-2 py-1 text-base outline-none placeholder:text-[var(--dim)]"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {(
          [
            ["chat", "Chat", ICONS.chat],
            ["think", "Think", ICONS.bulb],
            ["research", "Research", ICONS.globe],
            ["delegate", "Delegate 24/7", ICONS.bolt],
          ] as [Mode, string, string][]
        ).map(([m, label, icon]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
              mode === m
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            }`}
          >
            <Icon d={icon} size={15} />
            {label}
          </button>
        ))}
        {mode === "delegate" && (
          <select
            aria-label="Task area"
            value={props.category}
            onChange={(e) => props.setCategory(e.target.value as Category)}
            className="chip rounded-full px-3 py-1.5 text-sm"
          >
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        )}
        <button
          type="submit"
          disabled={props.busy}
          className="ml-auto flex items-center gap-2 btn-primary rounded-full px-5 py-2.5 font-semibold disabled:opacity-50"
        >
          <Icon d={mode === "delegate" ? ICONS.bolt : mode === "think" ? ICONS.bulb : ICONS.send} size={16} />
          {props.busy
            ? mode === "think"
              ? "Thinking…"
              : "Working…"
            : mode === "delegate"
              ? "Delegate"
              : mode === "think"
                ? "Think"
                : "Send"}
        </button>
      </div>
      {mode === "think" && (
        <p className="px-2 pt-2 text-xs text-[var(--dim)]">
          Think mode: {props.assistantName} breaks the problem down, weighs the options, and
          checks its own assumptions before answering. It takes a little longer — and you can
          open the thought process on the reply.
        </p>
      )}
      {mode === "delegate" && (
        <p className="px-2 pt-2 text-xs text-[var(--dim)]">
          Delegated tasks run in the background with your connected accounts, even if you close
          this app. Sage pauses for your approval before sending, spending, deleting, or pushing
          code.
        </p>
      )}
    </form>
  );
}

function ChatView(props: {
  data: Home;
  assistantName: string;
  conversationId: number | null;
  messages: Message[];
  threadLoading: boolean;
  pendingText: string | null;
  pendingThink: boolean;
  busy: boolean;
  mode: Mode;
  setMode: (m: Mode) => void;
  category: Category;
  setCategory: (c: Category) => void;
  draft: string;
  setDraft: (s: string) => void;
  onSubmit: (e: FormEvent) => void;
  onNewChat: () => void;
  onOpenConversation: (id: number) => void;
  onDeleteConversation: (id: number) => void;
  onFollowup: (text: string) => void;
  onQuickDelegate: (cat: Category, text: string) => void;
  onPlanDay: () => void;
  planBusy: boolean;
  onGoTasks: () => void;
  onGoPlan: () => void;
  assistantState: AssistantState;
  runningCount: number;
  waitingCount: number;
  openReminders: number;
}) {
  const inThread = props.conversationId != null || props.pendingText != null;
  const bottomRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [props.messages.length, props.pendingText, props.busy]);

  const lastAssistant = [...props.messages].reverse().find((m) => m.role === "assistant");

  if (!inThread) {
    return (
      <div className="mx-auto max-w-3xl pt-10 sm:pt-16">
        <p className="text-sm text-[var(--dim)]">
          {new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
        </p>
        <h1 className="mt-2 text-[32px] font-semibold leading-tight tracking-tight sm:text-4xl">
          {greeting()} What should {props.assistantName} handle?
        </h1>
        <p className="mt-3 max-w-xl leading-relaxed text-[var(--dim)]">
          Ask a question, let {props.assistantName} think a hard one through, research
          something current, or delegate work to run in the background with your connected
          accounts.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px] text-[var(--dim)]" role="status">
          <span className="chip flex items-center gap-1.5 rounded-full px-3 py-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${props.runningCount ? "pulse-dot bg-[var(--accent)]" : "bg-[var(--success)]"}`} />
            {props.runningCount ? `${props.runningCount} task${props.runningCount > 1 ? "s" : ""} running` : "No tasks running"}
          </span>
          {props.waitingCount > 0 && (
            <button type="button" onClick={props.onGoTasks} className="chip rounded-full px-3 py-1.5 font-medium text-[var(--danger)]">
              {props.waitingCount} waiting on your approval
            </button>
          )}
          <button type="button" onClick={props.onGoPlan} className="chip rounded-full px-3 py-1.5 hover:text-[var(--text)]">
            {props.openReminders} open reminder{props.openReminders === 1 ? "" : "s"}
          </button>
        </div>

        <div className="mt-6">
          <Composer {...props} large />
        </div>

        <h2 className="mt-12 text-lg font-semibold tracking-tight">Hand something over</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <QuickAction
            icon={ICONS.mail}
            title="Gmail"
            status="Connected"
            statusOk
            body="Check, summarize, and organize your inbox. Sending always waits for your approval."
            actionLabel="Check my inbox"
            onClick={() =>
              props.onQuickDelegate(
                "gmail",
                "Check my Gmail inbox: summarize anything urgent or important, group the rest by sender or topic, and suggest what to archive. Don't send or delete anything without my approval.",
              )
            }
          />
          <QuickAction
            icon={ICONS.calendar}
            title="Reminders & daily plan"
            status="Built in"
            statusOk
            body="Today's plan from your reminders and tasks — no invented calendar events."
            actionLabel={props.planBusy ? "Planning…" : "Plan my day"}
            onClick={props.onPlanDay}
          />
          <QuickAction
            icon={ICONS.code}
            title="GitHub & coding"
            status="Connected"
            statusOk
            body="Review your repos, issues, and PRs, or get coding help. Pushing code waits for approval."
            actionLabel="Review a repo"
            onClick={() =>
              props.onQuickDelegate(
                "github",
                "Look at my GitHub repositories: summarize recent activity, open issues and PRs that need attention, and suggest the most useful next coding task.",
              )
            }
          />
          <QuickAction
            icon={ICONS.spark}
            title="Anything personal"
            status="24/7"
            statusOk
            body="Research, writing, planning, comparisons — delegate it and check back later."
            actionLabel="Delegate a task"
            onClick={() => props.onQuickDelegate("personal", "")}
          />
        </div>

        <div className="mt-8 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              props.setMode("think");
              props.setDraft(
                "Think through a decision I'm weighing: what are my options, the trade-offs, and what would you recommend?",
              );
            }}
            className="chip flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium text-[var(--accent)] hover:border-[var(--accent)]"
          >
            <Icon d={ICONS.bulb} size={15} />
            Think through a decision
          </button>
          {[
            "Help me plan a productive week",
            "Explain something I'm curious about",
            "Draft a message for me",
            "Give me ideas to automate my routine",
          ].map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => {
                props.setMode("chat");
                props.setDraft(prompt);
              }}
              className="chip rounded-full px-3.5 py-2 text-sm text-[var(--dim)] hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              {prompt}
            </button>
          ))}
        </div>

        {props.data.conversations.length > 0 && (
          <>
            <h2 className="mt-12 text-lg font-semibold tracking-tight">Recent conversations</h2>
            <ul className="panel mt-4 divide-y divide-[var(--border)] rounded-[var(--radius)] px-4">
              {props.data.conversations.slice(0, 8).map((c) => (
                <li key={c.id} className="flex items-center gap-2 py-1">
                  <button
                    type="button"
                    onClick={() => props.onOpenConversation(c.id)}
                    className="min-w-0 flex-1 truncate py-2 text-left font-medium hover:text-[var(--accent)]"
                  >
                    {c.title}
                  </button>
                  <span className="shrink-0 text-xs text-[var(--dim)]">
                    {formatWhen(c.updated_at)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete conversation ${c.title}`}
                    onClick={() => props.onDeleteConversation(c.id)}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
                  >
                    <Icon d={ICONS.trash} size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-140px)] flex-col pt-4">
      <div className="flex items-center gap-3">
        <span className="avatar-mark h-9 w-9 shrink-0 text-sm" aria-hidden="true">
          {props.assistantName.charAt(0).toUpperCase()}
        </span>
        <div className="hidden shrink-0 min-[480px]:block">
          <p className="text-sm font-semibold leading-tight">{props.assistantName}</p>
          <p className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
            <span className={`inline-block h-1.5 w-1.5 rounded-full bg-[var(--success)] ${props.assistantState !== "idle" ? "pulse-dot" : ""}`} />
            {STATE_LABEL[props.assistantState]}
          </p>
        </div>
        <button
          type="button"
          onClick={props.onNewChat}
          className="chip flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium hover:border-[var(--accent)]"
        >
          <Icon d={ICONS.plus} size={15} /> New chat
        </button>
        {props.data.conversations.length > 0 && (
          <select
            aria-label="Open a conversation"
            value={props.conversationId ?? ""}
            onChange={(e) => props.onOpenConversation(Number(e.target.value))}
            className="chip min-w-0 flex-1 rounded-full px-3 py-2 text-sm sm:max-w-xs"
          >
            <option value="" disabled>
              Recent conversations
            </option>
            {props.data.conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex-1 space-y-5 py-6">
        {props.threadLoading && <p className="text-[var(--dim)]">Loading conversation…</p>}
        {props.messages.map((m) => (
          <MessageBubble key={m.id} message={m} assistantName={props.assistantName} />
        ))}
        {props.pendingText && (
          <>
            <MessageBubble
              message={{
                id: -1,
                role: "user",
                content: props.pendingText,
                sources: [],
                followups: [],
                thinking: null,
                created_at: new Date().toISOString(),
              }}
              assistantName={props.assistantName}
            />
            <PendingIndicator assistantName={props.assistantName} deep={props.pendingThink} />
          </>
        )}
        {!props.pendingText && lastAssistant && lastAssistant.followups.length > 0 && (
          <div className="flex flex-wrap gap-2 pl-1">
            {lastAssistant.followups.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => props.onFollowup(f)}
                className="chip rounded-full px-3.5 py-2 text-sm text-[var(--dim)] hover:border-[var(--accent)] hover:text-[var(--text)]"
              >
                {f}
              </button>
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="composer-fade sticky bottom-0 pb-safe pt-5">
        <Composer {...props} />
      </div>
    </div>
  );
}

function QuickAction(props: {
  icon: string;
  title: string;
  status: string;
  statusOk?: boolean;
  body: string;
  actionLabel: string;
  onClick: () => void;
}) {
  return (
    <section className="panel rounded-[var(--radius)] p-5">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Icon d={props.icon} size={19} />
        </span>
        <h3 className="text-[15px] font-semibold">{props.title}</h3>
        <span
          className={`ml-auto rounded-full px-2.5 py-1 text-xs font-medium ${
            props.statusOk
              ? "bg-[var(--accent-soft)] text-[var(--success)]"
              : "bg-[var(--surface-2)] text-[var(--danger)]"
          }`}
        >
          {props.status}
        </span>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{props.body}</p>
      <button
        type="button"
        onClick={props.onClick}
        className="mt-4 btn-primary rounded-full px-4 py-2 text-sm font-semibold"
      >
        {props.actionLabel}
      </button>
    </section>
  );
}

function PendingIndicator({ assistantName, deep }: { assistantName: string; deep: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!deep) return;
    const started = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [deep]);
  return (
    <div
      className="flex items-center gap-2.5 text-[var(--dim)]"
      role="status"
      aria-label={`${assistantName} is ${deep ? "thinking deeply" : "thinking"}`}
    >
      <span className="avatar-mark h-7 w-7 shrink-0 text-xs" aria-hidden="true">
        {assistantName.charAt(0).toUpperCase()}
      </span>
      <span className="text-sm">
        {deep
          ? `${assistantName} is thinking it through${elapsed >= 3 ? ` · ${elapsed}s` : ""}`
          : `${assistantName} is thinking`}
      </span>
      <span className="flex gap-1" aria-hidden="true">
        <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
        <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
        <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
      </span>
    </div>
  );
}

function MessageBubble({ message, assistantName }: { message: Message; assistantName: string }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="btn-primary max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md px-4 py-3 leading-relaxed sm:max-w-[70%]">
          {message.content}
        </div>
      </div>
    );
  }
  return (
    <div className="max-w-[92%] sm:max-w-[80%]">
      <p className="mb-1.5 flex items-center gap-2 text-xs text-[var(--dim)]">
        <span className="avatar-mark h-5 w-5 text-[10px]" aria-hidden="true">
          {assistantName.charAt(0).toUpperCase()}
        </span>
        <span className="font-medium text-[var(--text)]">{assistantName}</span> · {formatWhen(message.created_at)}
      </p>
      {message.thinking && (
        <details className="group mb-2 rounded-2xl rounded-bl-md border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5">
          <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-sm font-medium text-[var(--accent)] [&::-webkit-details-marker]:hidden">
            <Icon d={ICONS.bulb} size={15} />
            <span className="min-w-0">
              Thought{message.thinking.seconds ? ` for ${message.thinking.seconds}s` : ""} —{" "}
              {message.thinking.summary}
            </span>
            <span className="ml-auto shrink-0 transition-transform group-open:rotate-180">
              <Icon d={ICONS.chevron} size={15} />
            </span>
          </summary>
          <ol className="mt-2 space-y-3 border-t border-[var(--border)] pt-3">
            {message.thinking.steps.map((step, i) => (
              <li key={`${step.title}-${i}`} className="flex gap-3">
                <span
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]"
                  aria-hidden="true"
                >
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{step.title}</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--dim)]">
                    {step.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          {message.thinking.checks.length > 0 && (
            <div className="mt-3 border-t border-[var(--border)] pt-3">
              <p className="text-sm font-semibold">Assumptions &amp; things to verify</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--dim)]">
                {message.thinking.checks.map((check, i) => (
                  <li key={`${check}-${i}`}>{check}</li>
                ))}
              </ul>
            </div>
          )}
        </details>
      )}
      <div className="panel whitespace-pre-wrap rounded-2xl rounded-bl-md px-4 py-3 leading-relaxed">
        {message.content}
      </div>
      {message.sources.length > 0 && (
        <ul className="mt-3 space-y-1 px-1 pt-1 text-sm">
          {message.sources.map((s, i) =>
            s.url ? (
              <li key={`${s.url}-${i}`}>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--accent)] underline underline-offset-2"
                >
                  {s.title}
                </a>
                {s.source && <span className="text-[var(--dim)]"> · {s.source}</span>}
              </li>
            ) : (
              <li key={`${s.title}-${i}`} className="text-[var(--dim)]">
                {s.title}
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function SectionTitle({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <div className="pt-8">
      <h1 className="text-[28px] font-semibold leading-tight tracking-tight">{children}</h1>
      {sub && <p className="mt-2 max-w-2xl leading-relaxed text-[var(--dim)]">{sub}</p>}
    </div>
  );
}

function TasksView(props: {
  data: Home;
  assistantName: string;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [category, setCategory] = useState<Category>("personal");
  const [runNow, setRunNow] = useState(true);
  const [filter, setFilter] = useState<Category | "all">("all");
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: () => api.createTask({ title: title.trim(), detail: detail.trim(), category, runNow }),
    onSuccess: ({ task }) => {
      setTitle("");
      setDetail("");
      setError("");
      props.setNotice(
        task.status === "running"
          ? `Delegated — ${props.assistantName} is on it in the background.`
          : `Saved as ${STATUS_LABEL[task.status].toLowerCase()}.`,
      );
      props.invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not create the task."),
  });

  const retry = useMutation({
    mutationFn: (id: number) => api.retryTask({ id }),
    onSuccess: () => {
      props.setNotice(`Delegated again — ${props.assistantName} is working on it.`);
      props.invalidate();
    },
    onError: (e) => props.setNotice(e instanceof Error ? e.message : "Could not delegate."),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteTask({ id }),
    onSuccess: props.invalidate,
    onError: (e) => props.setNotice(e instanceof Error ? e.message : "Could not delete."),
  });

  const check = useMutation({
    mutationFn: () => api.checkTasks({}),
    onSuccess: ({ updated }) => {
      props.setNotice(updated ? "A finished task report was saved." : "Checked — nothing new yet.");
      props.invalidate();
    },
    onError: () => props.setNotice("Could not check task status right now."),
  });

  const tasks = props.data.tasks.filter((t) => filter === "all" || t.category === filter);

  return (
    <div>
      <SectionTitle sub={`Delegate work and walk away. ${props.assistantName} runs it in the background with your connected accounts and saves the report here — sending, spending, deleting, or pushing code always pauses for your approval first.`}>
        Delegated tasks
      </SectionTitle>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <ConnectionNote
          icon={ICONS.mail}
          title="Gmail"
          body="Connected. Inbox checks and organizing run when you delegate; nothing is sent or deleted without approval."
        />
        <ConnectionNote
          icon={ICONS.code}
          title="GitHub"
          body="Connected with access to your repositories. Reading and reviewing run on delegation; pushes and merges wait for approval."
        />
        <ConnectionNote
          icon={ICONS.calendar}
          title="Calendar"
          body="No calendar data is shown here. Planning uses your reminders below; delegate a planning task to check connected accounts."
        />
      </div>

      <form
        className="mt-6 panel rounded-[var(--radius)] p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("Give the task a title — what should Sage handle?");
            return;
          }
          create.mutate();
        }}
      >
        <h2 className="text-[15px] font-semibold">Delegate something new</h2>
        <label htmlFor="task-title" className="mt-4 block text-sm font-medium">
          What should Sage handle?
        </label>
        <input
          id="task-title"
          {...FIELDS.createTask.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Summarize this week's important emails"
          className="input-field mt-1"
        />
        <label htmlFor="task-detail" className="mt-4 block text-sm font-medium">
          Details <span className="font-normal text-[var(--dim)]">(optional)</span>
        </label>
        <textarea
          id="task-detail"
          {...FIELDS.createTask.detail}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          rows={3}
          placeholder="Anything Sage should know — links, names, deadlines, how you want the result."
          className="input-field mt-1 resize-none"
        />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            Area
            <select
              aria-label="Task area"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
              className="chip rounded-full px-3 py-1.5"
            >
              {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={runNow}
              onChange={(e) => setRunNow(e.target.checked)}
              className="h-5 w-5 accent-[var(--accent)]"
            />
            Start now, in the background
          </label>
          <button
            type="submit"
            disabled={create.isPending}
            className="ml-auto flex items-center gap-2 btn-primary rounded-full px-5 py-2.5 font-semibold disabled:opacity-50"
          >
            <Icon d={ICONS.bolt} size={16} />
            {create.isPending ? "Delegating…" : runNow ? "Delegate" : "Save task"}
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
      </form>

      <div className="mt-8 flex flex-wrap items-center gap-2">
        {(["all", "gmail", "planning", "github", "personal"] as (Category | "all")[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
              filter === f
                ? "btn-primary"
                : "chip text-[var(--dim)] hover:text-[var(--text)]"
            }`}
          >
            {f === "all" ? "All areas" : CATEGORY_LABEL[f]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => check.mutate()}
          disabled={check.isPending}
          className="chip ml-auto flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium disabled:opacity-50"
        >
          <Icon d={ICONS.refresh} size={15} />
          {check.isPending ? "Checking…" : "Check status"}
        </button>
      </div>

      {tasks.length === 0 ? (
        <p className="mt-8 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center text-[var(--dim)]">
          Nothing here yet. Delegate your first task above — an inbox check, a repo review, or
          anything you'd rather not do yourself.
        </p>
      ) : (
        <ul className="mt-5 space-y-3">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="panel rounded-[var(--radius)] p-5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip rounded-full px-2.5 py-1 text-xs text-[var(--dim)]">
                  {CATEGORY_LABEL[task.category]}
                </span>
                <StatusPill status={task.status} />
                <span className="ml-auto text-xs text-[var(--dim)]">
                  {formatWhen(task.updated_at)}
                </span>
              </div>
              <h3 className="mt-2.5 text-[17px] font-semibold leading-snug">{task.title}</h3>
              {task.detail && <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--dim)]">{task.detail}</p>}
              {task.status === "running" && (
                <p className="mt-3 flex items-center gap-2 text-sm text-[var(--dim)]">
                  <span className="pulse-dot inline-block h-2 w-2 btn-primary rounded-full" />
                  Working in the background — the report lands here when it's done.
                </p>
              )}
              {task.result && (
                <details className="mt-3" open={task.status === "needs_permission"}>
                  <summary className="cursor-pointer py-1 text-sm font-semibold text-[var(--accent)]">
                    {task.status === "needs_permission" ? "What Sage needs from you" : "Sage's report"}
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap rounded-xl bg-[var(--surface-2)] px-4 py-3 text-[15px] leading-relaxed">
                    {task.result}
                  </p>
                </details>
              )}
              <div className="mt-4 flex gap-2">
                {task.status !== "running" && (
                  <button
                    type="button"
                    onClick={() => retry.mutate(task.id)}
                    disabled={retry.isPending}
                    className="chip flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium disabled:opacity-50"
                  >
                    <Icon d={ICONS.bolt} size={14} />
                    {task.status === "queued" ? "Delegate now" : "Run again"}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Delete task ${task.title}`}
                  onClick={() => remove.mutate(task.id)}
                  className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm text-[var(--dim)] hover:text-[var(--danger)]"
                >
                  <Icon d={ICONS.trash} size={14} /> Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ConnectionNote({ icon, title, body }: { icon: string; title: string; body: string }) {
  return (
    <section className="panel rounded-[var(--radius)] p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="text-[var(--accent)]">
          <Icon d={icon} size={17} />
        </span>
        {title}
      </h3>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{body}</p>
    </section>
  );
}

function StatusPill({ status }: { status: Task["status"] }) {
  const color =
    status === "done"
      ? "text-[var(--success)]"
      : status === "running"
        ? "text-[var(--accent)]"
        : status === "queued"
          ? "text-[var(--dim)]"
          : "text-[var(--danger)]";
  return (
    <span className={`flex items-center gap-1.5 text-xs font-medium ${color}`}>
      <span
        className={`inline-block h-2 w-2 rounded-full bg-current ${status === "running" ? "pulse-dot" : ""}`}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

function PlanView(props: {
  data: Home;
  invalidate: () => void;
  setNotice: (s: string) => void;
  onPlanDay: () => void;
  planBusy: boolean;
}) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: () =>
      api.createReminder({
        title: title.trim(),
        note: note.trim(),
        dueAt: due ? new Date(due).toISOString() : null,
      }),
    onSuccess: () => {
      setTitle("");
      setNote("");
      setDue("");
      setError("");
      props.setNotice("Reminder saved.");
      props.invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save the reminder."),
  });
  const toggle = useMutation({
    mutationFn: (r: Reminder) => api.toggleReminder({ id: r.id, done: !r.done }),
    onSuccess: props.invalidate,
    onError: () => props.setNotice("Could not update that reminder."),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteReminder({ id }),
    onSuccess: props.invalidate,
    onError: () => props.setNotice("Could not delete that reminder."),
  });

  const groups = useMemo(() => {
    const now = new Date();
    const endToday = new Date(now);
    endToday.setHours(23, 59, 59, 999);
    const open = props.data.reminders.filter((r) => !r.done);
    const byDue = (a: Reminder, b: Reminder) =>
      (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity);
    return [
      ["Overdue", open.filter((r) => r.due_at && Date.parse(r.due_at) < now.getTime()).sort(byDue)],
      [
        "Today",
        open
          .filter(
            (r) =>
              r.due_at &&
              Date.parse(r.due_at) >= now.getTime() &&
              Date.parse(r.due_at) <= endToday.getTime(),
          )
          .sort(byDue),
      ],
      ["Coming up", open.filter((r) => r.due_at && Date.parse(r.due_at) > endToday.getTime()).sort(byDue)],
      ["Anytime", open.filter((r) => !r.due_at)],
      ["Done", props.data.reminders.filter((r) => r.done)],
    ] as [string, Reminder[]][];
  }, [props.data.reminders]);

  return (
    <div>
      <SectionTitle sub="Your reminders, in one place. Sage builds today's plan from these and your tasks — nothing invented, and Gmail or calendar checks can be delegated from Tasks.">
        Plan the day
      </SectionTitle>

      <button
        type="button"
        onClick={props.onPlanDay}
        disabled={props.planBusy}
        className="mt-6 flex items-center gap-2 btn-primary rounded-full px-5 py-3 font-semibold disabled:opacity-50"
      >
        <Icon d={ICONS.spark} size={17} />
        {props.planBusy ? "Sage is planning…" : "Plan my day with Sage"}
      </button>

      <form
        className="mt-6 panel rounded-[var(--radius)] p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("Write what to remember first.");
            return;
          }
          create.mutate();
        }}
      >
        <h2 className="text-[15px] font-semibold">Add a reminder</h2>
        <label htmlFor="reminder-title" className="mt-4 block text-sm font-medium">
          Remember to…
        </label>
        <input
          id="reminder-title"
          {...FIELDS.createReminder.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Reply to the landlord"
          className="input-field mt-1"
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="reminder-due" className="block text-sm font-medium">
              Due <span className="font-normal text-[var(--dim)]">(optional)</span>
            </label>
            <input
              id="reminder-due"
              aria-label="Due date and time"
              type="datetime-local"
              value={due}
              onChange={(e) => setDue(e.target.value)}
              className="input-field mt-1"
            />
          </div>
          <div>
            <label htmlFor="reminder-note" className="block text-sm font-medium">
              Note <span className="font-normal text-[var(--dim)]">(optional)</span>
            </label>
            <input
              id="reminder-note"
              {...FIELDS.createReminder.note}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Any detail worth keeping"
              className="input-field mt-1"
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={create.isPending}
          className="mt-5 flex items-center gap-2 btn-primary rounded-full px-5 py-2.5 font-semibold disabled:opacity-50"
        >
          <Icon d={ICONS.plus} size={16} />
          {create.isPending ? "Saving…" : "Add reminder"}
        </button>
      </form>

      {props.data.reminders.length === 0 ? (
        <p className="mt-8 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center text-[var(--dim)]">
          No reminders yet. Add the first thing on your mind above, then ask Sage to plan the day
          around it.
        </p>
      ) : (
        groups
          .filter(([, items]) => items.length > 0)
          .map(([label, items]) => (
            <section key={label} className="mt-8">
              <h2
                className={`text-[13px] font-semibold ${
                  label === "Overdue" ? "text-[var(--danger)]" : "text-[var(--dim)]"
                }`}
              >
                {label}
              </h2>
              <ul className="panel mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] px-4">
                {items.map((r) => (
                  <li key={r.id} className="flex items-start gap-3 py-3">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={r.done}
                      aria-label={`Mark “${r.title}” ${r.done ? "not done" : "done"}`}
                      onClick={() => toggle.mutate(r)}
                      className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 ${
                        r.done
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                          : "border-[var(--border)] text-transparent hover:border-[var(--accent)]"
                      }`}
                    >
                      <Icon d={ICONS.check} size={14} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className={`font-medium ${r.done ? "text-[var(--dim)] line-through" : ""}`}>
                        {r.title}
                      </p>
                      {r.note && <p className="text-sm text-[var(--dim)]">{r.note}</p>}
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-[var(--dim)]">
                        <Icon d={ICONS.clock} size={12} /> {formatWhen(r.due_at)}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete reminder ${r.title}`}
                      onClick={() => remove.mutate(r.id)}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
                    >
                      <Icon d={ICONS.trash} size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
      )}
    </div>
  );
}

function YouView(props: { data: Home; invalidate: () => void; setNotice: (s: string) => void }) {
  const settings = props.data.settings;
  const [name, setName] = useState(settings.assistantName);
  const [tone, setTone] = useState(settings.tone);
  const [instructions, setInstructions] = useState(settings.instructions);
  const [memory, setMemory] = useState("");
  const [error, setError] = useState("");
  const [memoryError, setMemoryError] = useState("");

  useEffect(() => {
    setName(settings.assistantName);
    setTone(settings.tone);
    setInstructions(settings.instructions);
  }, [settings.assistantName, settings.tone, settings.instructions]);

  const save = useMutation({
    mutationFn: () =>
      api.saveSettings({ assistantName: name.trim(), tone, instructions: instructions.trim() }),
    onSuccess: () => {
      setError("");
      props.setNotice("Saved. Sage will use this from your next message.");
      props.invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save settings."),
  });
  const addMemory = useMutation({
    mutationFn: () => api.addMemory({ text: memory.trim() }),
    onSuccess: () => {
      setMemory("");
      setMemoryError("");
      props.setNotice("Remembered.");
      props.invalidate();
    },
    onError: (e) => setMemoryError(e instanceof Error ? e.message : "Could not save that."),
  });
  const deleteMemory = useMutation({
    mutationFn: (id: number) => api.deleteMemory({ id }),
    onSuccess: props.invalidate,
    onError: () => props.setNotice("Could not forget that note."),
  });

  return (
    <div>
      <SectionTitle sub="Make Sage yours — its name, its voice, your standing instructions, and what it should remember about you.">
        You &amp; Sage
      </SectionTitle>

      <form
        className="mt-6 panel rounded-[var(--radius)] p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError("Give your assistant a name.");
            return;
          }
          save.mutate();
        }}
      >
        <h2 className="text-[15px] font-semibold">Personality</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="assistant-name" className="block text-sm font-medium">
              Assistant's name
            </label>
            <input
              id="assistant-name"
              {...FIELDS.saveSettings.assistantName}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="input-field mt-1"
            />
          </div>
          <div>
            <label htmlFor="assistant-tone" className="block text-sm font-medium">
              Tone
            </label>
            <select
              id="assistant-tone"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              className="input-field mt-1"
            >
              {[
                "Warm and direct",
                "Calm and thoughtful",
                "Playful and witty",
                "Brief and to the point",
                "Coach-like and motivating",
                "Formal and precise",
              ].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
              {![
                "Warm and direct",
                "Calm and thoughtful",
                "Playful and witty",
                "Brief and to the point",
                "Coach-like and motivating",
                "Formal and precise",
              ].includes(tone) && <option value={tone}>{tone}</option>}
            </select>
          </div>
        </div>
        <label htmlFor="assistant-instructions" className="mt-4 block text-sm font-medium">
          Standing instructions <span className="font-normal text-[var(--dim)]">(optional)</span>
        </label>
        <textarea
          id="assistant-instructions"
          {...FIELDS.saveSettings.instructions}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={4}
          placeholder="e.g. Keep answers short. I'm a full-stack developer — skip the basics. Always end with the next step."
          className="input-field mt-1 resize-none"
        />
        {error && (
          <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={save.isPending}
          className="mt-5 btn-primary rounded-full px-5 py-2.5 font-semibold disabled:opacity-50"
        >
          {save.isPending ? "Saving…" : "Save personality"}
        </button>
      </form>

      <section className="mt-6 panel rounded-[var(--radius)] p-5">
        <h2 className="text-[15px] font-semibold">What Sage remembers</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Notes you save here shape every chat. Only what you write — nothing is guessed about you.
        </p>
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!memory.trim()) {
              setMemoryError("Write what Sage should remember.");
              return;
            }
            addMemory.mutate();
          }}
        >
          <label htmlFor="memory-text" className="sr-only">
            Something Sage should remember
          </label>
          <input
            id="memory-text"
            {...FIELDS.addMemory.text}
            value={memory}
            onChange={(e) => setMemory(e.target.value)}
            placeholder="e.g. I prefer morning meetings"
            className="input-field min-w-0 flex-1"
          />
          <button
            type="submit"
            disabled={addMemory.isPending}
            className="shrink-0 btn-primary rounded-full px-4 py-2.5 font-semibold disabled:opacity-50"
          >
            Remember
          </button>
        </form>
        {memoryError && (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
            {memoryError}
          </p>
        )}
        {props.data.memories.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--dim)]">Nothing saved yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border)]">
            {props.data.memories.map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-2">
                <p className="min-w-0 flex-1">{m.text}</p>
                <button
                  type="button"
                  aria-label={`Forget: ${m.text}`}
                  onClick={() => deleteMemory.mutate(m.id)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
                >
                  <Icon d={ICONS.trash} size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6 panel rounded-[var(--radius)] p-5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <span className="text-[var(--accent)]">
            <Icon d={ICONS.moon} size={19} />
          </span>
          How the 24/7 part works
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-[var(--dim)]">
          <li>
            <strong className="text-[var(--text)]">Chat</strong> answers right here, with optional
            live web research.
          </li>
          <li>
            <strong className="text-[var(--text)]">Think</strong> slows Sage down on purpose: it
            breaks the problem into steps, weighs the options, and checks its own assumptions
            before answering. The thought process is saved on the reply — tap it to see how Sage
            got there.
          </li>
          <li>
            <strong className="text-[var(--text)]">Delegate</strong> hands work to your background
            agent, which uses your connected Gmail and GitHub and keeps going after
            you close the app. Reports land in Tasks.
          </li>
          <li>
            Anything irreversible — sending email, spending, deleting, pushing code — pauses as{" "}
            <em>Waiting on you</em> until you approve.
          </li>
          <li>
            Sage never invents inbox, repo, or calendar data. If a connection or permission is
            missing, the task says exactly what's needed.
          </li>
        </ul>
      </section>
    </div>
  );
}
