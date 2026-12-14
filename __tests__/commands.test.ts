import assert from "node:assert/strict";
import test from "node:test";

import {
  PROMPT_HISTORY_RESUME_CHOICES,
  handlePromptHistorySelection,
  openPromptHistory,
  registerPromptHistoryCommands,
} from "../src/commands";
import promptHistoryExtension from "../src/index";
import type { SearchScope } from "../src/search";
import type {
  PromptHistorySelection,
  PromptHistorySelector,
} from "../src/selector-ui";

function createSelection(
  overrides: Partial<PromptHistorySelection> = {},
): PromptHistorySelection {
  return {
    action: "copy",
    query: "fix the",
    scope: "local",
    item: {
      id: "entry-1",
      sessionFile: "/tmp/sessions/session-a.jsonl",
      sessionName: "Alpha Session",
      preview: "fix the prompt",
      text: "fix the prompt",
      cwd: "/tmp/project-a",
      timestampMs: 123,
      score: 99,
      matchPositions: [0, 1, 2],
    },
    ...overrides,
  };
}

function createTheme(): {
  fg: (_name: string, text: string) => string;
  bold: (text: string) => string;
} {
  return {
    fg: (_name: string, text: string) => text,
    bold: (text: string) => text,
  };
}

class NoopPromptHistorySelector {
  render(): string[] {
    return [];
  }

  invalidate(): void {}
}

function decodeResumeCommandPayload(command: string): unknown {
  return JSON.parse(
    Buffer.from(
      command.replace(/^\/prompt-history-resume /, ""),
      "base64url",
    ).toString("utf8"),
  );
}

test("registerPromptHistoryCommands registers commands and ctrl+r shortcut", () => {
  const commands = new Map<string, { description?: string }>();
  const shortcuts = new Map<string, { description?: string }>();

  const pi = {
    registerCommand(name: string, options: { description?: string }) {
      commands.set(name, options);
    },
    registerShortcut(name: string, options: { description?: string }) {
      shortcuts.set(name, options);
    },
  };

  registerPromptHistoryCommands(pi as never);

  assert.deepEqual([...commands.keys()].sort(), [
    "prompt-history",
    "prompt-history-global",
    "prompt-history-reindex",
    "prompt-history-resume",
    "prompt-history-status",
  ]);
  assert.equal(shortcuts.has("ctrl+r"), true);
});

test("promptHistoryExtension wires prompt-history registration through the extension entrypoint", () => {
  const commands = new Map<string, { description?: string }>();
  const shortcuts = new Map<string, { description?: string }>();

  const pi = {
    registerCommand(name: string, options: { description?: string }) {
      commands.set(name, options);
    },
    registerShortcut(name: string, options: { description?: string }) {
      shortcuts.set(name, options);
    },
  };

  promptHistoryExtension(pi as never);

  assert.equal(commands.has("prompt-history"), true);
  assert.equal(commands.has("prompt-history-global"), true);
  assert.equal(commands.has("prompt-history-reindex"), true);
  assert.equal(commands.has("prompt-history-status"), true);
  assert.equal(shortcuts.has("ctrl+r"), true);
});

test("openPromptHistory seeds the initial query from the current editor text", async () => {
  const searchCalls: Array<{
    query: string;
    scope: string;
    cwd: string;
    limit?: number;
  }> = [];
  let selectorOptions:
    | {
        initialQuery?: string;
        primaryAction?: string;
      }
    | undefined;

  class RecordingPromptHistorySelector extends NoopPromptHistorySelector {
    constructor(options: { initialQuery?: string; primaryAction?: string }) {
      super();
      selectorOptions = options;
    }
  }

  const ctx = {
    hasUI: true,
    cwd: "/tmp/project-a",
    sessionManager: {
      getSessionFile: () => undefined,
    },
    ui: {
      getEditorText: () => "fix the",
      custom: async (
        factory: (
          tui: { requestRender: () => void },
          theme: ReturnType<typeof createTheme>,
          keybindings: unknown,
          done: (result: unknown) => void,
        ) => unknown,
      ) => {
        await factory({ requestRender: () => {} }, createTheme(), {}, () => {});
        return null;
      },
      notify: () => {},
      setEditorText: () => {},
    },
  };

  await openPromptHistory(ctx as never, "local", {
    resolveConfig: () => ({
      dbPath: "/tmp/history.db",
      sessionDir: "/tmp/sessions",
      maxResults: 20,
      localMode: "cwd",
      primaryAction: "resume",
    }),
    createDb: () => ({
      close() {},
      listRecentPrompts() {
        return [];
      },
    }),
    refreshIndex: async () => [],
    search: async (_db, options) => {
      searchCalls.push(options);
      return [];
    },
    loadSelector: async () => ({
      PromptHistorySelector: RecordingPromptHistorySelector as never,
    }),
  });

  assert.equal(searchCalls[0]?.query, "fix the");
  assert.equal(selectorOptions?.initialQuery, "fix the");
  assert.equal(selectorOptions?.primaryAction, "resume");
});

test("openPromptHistory strips typed resume intent for initial search", async () => {
  const searchCalls: Array<{ query: string }> = [];
  let selectorOptions: { initialQuery?: string } | undefined;

  class RecordingPromptHistorySelector extends NoopPromptHistorySelector {
    constructor(options: { initialQuery?: string }) {
      super();
      selectorOptions = options;
    }
  }

  const ctx = {
    hasUI: true,
    cwd: "/tmp/project-a",
    sessionManager: {
      getSessionFile: () => undefined,
    },
    ui: {
      getEditorText: () => "resume: super_admin",
      custom: async (
        factory: (
          tui: { requestRender: () => void },
          theme: ReturnType<typeof createTheme>,
          keybindings: unknown,
          done: (result: unknown) => void,
        ) => unknown,
      ) => {
        await factory({ requestRender: () => {} }, createTheme(), {}, () => {});
        return null;
      },
      notify: () => {},
      setEditorText: () => {},
    },
  };

  await openPromptHistory(ctx as never, "local", {
    resolveConfig: () => ({
      dbPath: "/tmp/history.db",
      sessionDir: "/tmp/sessions",
      maxResults: 20,
      localMode: "cwd",
      primaryAction: "copy",
    }),
    createDb: () => ({
      close() {},
      listRecentPrompts() {
        return [];
      },
    }),
    refreshIndex: async () => [],
    search: async (_db, options) => {
      searchCalls.push(options);
      return [];
    },
    loadSelector: async () => ({
      PromptHistorySelector: RecordingPromptHistorySelector as never,
    }),
  });

  assert.equal(searchCalls[0]?.query, "super_admin");
  assert.equal(selectorOptions?.initialQuery, "resume: super_admin");
});

test("openPromptHistory forwards host keybindings into PromptHistorySelector", async () => {
  let selectorOptions:
    | {
        keybindings?: unknown;
      }
    | undefined;
  const hostKeybindings = { name: "host-keybindings" };

  class RecordingPromptHistorySelector extends NoopPromptHistorySelector {
    constructor(options: { keybindings?: unknown }) {
      super();
      selectorOptions = options;
    }
  }

  const ctx = {
    hasUI: true,
    cwd: "/tmp/project-a",
    sessionManager: {
      getSessionFile: () => undefined,
    },
    ui: {
      getEditorText: () => "",
      custom: async (
        factory: (
          tui: { requestRender: () => void },
          theme: ReturnType<typeof createTheme>,
          keybindings: unknown,
          done: (result: unknown) => void,
        ) => unknown,
      ) => {
        await factory(
          { requestRender: () => {} },
          createTheme(),
          hostKeybindings,
          () => {},
        );
        return null;
      },
      notify: () => {},
      setEditorText: () => {},
    },
  };

  await openPromptHistory(ctx as never, "local", {
    resolveConfig: () => ({
      dbPath: "/tmp/history.db",
      sessionDir: "/tmp/sessions",
      maxResults: 20,
      localMode: "cwd",
      primaryAction: "copy",
    }),
    createDb: () => ({
      close() {},
      listRecentPrompts() {
        return [];
      },
    }),
    refreshIndex: async () => [],
    search: async () => [],
    loadSelector: async () => ({
      PromptHistorySelector: RecordingPromptHistorySelector as never,
    }),
  });

  assert.equal(selectorOptions?.keybindings, hostKeybindings);
});

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function flushAsyncWork(): Promise<void> {
  return new Promise((settle) => setTimeout(settle, 0));
}

function createSearchResult(text: string): PromptHistorySelection["item"] {
  return { ...createSelection().item, id: text, preview: text, text };
}

type BackgroundRefreshHarness = {
  indexedPrompts: Record<SearchScope, string[]>;
  refreshes: Map<string, Deferred<[]>>;
  notifications: Array<{ message: string; level: string }>;
  isDbClosed: () => boolean;
  modalSelection: Deferred<null>;
  overlayOpened: Promise<PromptHistorySelector>;
  open: Promise<void>;
};

function openWithBackgroundRefresh(
  options: {
    keepModalOpen?: boolean;
    indexedPrompts?: Partial<Record<SearchScope, string[]>>;
  } = {},
): BackgroundRefreshHarness {
  const indexedPrompts = {
    local: [...(options.indexedPrompts?.local ?? [])],
    global: [...(options.indexedPrompts?.global ?? [])],
  };
  const refreshes = new Map<string, Deferred<[]>>();
  const notifications: Array<{ message: string; level: string }> = [];
  const modalSelection = createDeferred<null>();
  const overlayOpened = createDeferred<PromptHistorySelector>();
  let dbClosed = false;

  const ctx = {
    hasUI: true,
    cwd: "/tmp/project-a",
    sessionManager: {
      getSessionFile: () => undefined,
    },
    ui: {
      getEditorText: () => "",
      custom: async (
        factory: (
          tui: { requestRender: () => void },
          theme: ReturnType<typeof createTheme>,
          keybindings: unknown,
          done: (result: unknown) => void,
        ) => PromptHistorySelector,
      ) => {
        overlayOpened.resolve(
          factory({ requestRender: () => {} }, createTheme(), {}, () => {}),
        );
        return options.keepModalOpen ? modalSelection.promise : null;
      },
      notify: (message: string, level: string) => {
        notifications.push({ message, level });
      },
      setEditorText: () => {},
    },
  };

  const open = openPromptHistory(ctx as never, "local", {
    resolveConfig: () => ({
      dbPath: "/tmp/history.db",
      sessionDir: "/tmp/sessions",
      maxResults: 20,
      localMode: "cwd",
      primaryAction: "copy",
    }),
    createDb: () => ({
      close() {
        dbClosed = true;
      },
      listRecentPrompts() {
        return [];
      },
    }),
    refreshIndex: (_db, _ctx, scope) => {
      const refresh = createDeferred<[]>();
      refreshes.set(scope, refresh);
      return refresh.promise;
    },
    search: async (_db, searchOptions) =>
      indexedPrompts[searchOptions.scope].map(createSearchResult),
    loadSelector: () => import("../src/selector-ui"),
  });

  return {
    indexedPrompts,
    refreshes,
    notifications,
    isDbClosed: () => dbClosed,
    modalSelection,
    overlayOpened: overlayOpened.promise,
    open,
  };
}

async function closeBackgroundRefreshHarness(
  harness: BackgroundRefreshHarness,
): Promise<void> {
  for (const refresh of harness.refreshes.values()) refresh.resolve([]);
  harness.modalSelection.resolve(null);
  await harness.open;
  await flushAsyncWork();
}

test("openPromptHistory opens the selector with already indexed prompts before the index refresh resolves", async () => {
  const harness = openWithBackgroundRefresh({
    keepModalOpen: true,
    indexedPrompts: { local: ["previously indexed prompt"] },
  });

  const selector = await harness.overlayOpened;

  assert.match(selector.render(80).join("\n"), /previously indexed prompt/);

  await closeBackgroundRefreshHarness(harness);
});

test("openPromptHistory shows indexing state, then updates results after the background refresh", async () => {
  const harness = openWithBackgroundRefresh({ keepModalOpen: true });
  const selector = await harness.overlayOpened;

  assert.match(selector.render(80).join("\n"), /Indexing sessions…/);

  harness.indexedPrompts.local.push("freshly indexed prompt");
  harness.refreshes.get("local")?.resolve([]);
  await flushAsyncWork();

  const rendered = selector.render(80).join("\n");
  assert.match(rendered, /freshly indexed prompt/);
  assert.doesNotMatch(rendered, /indexing…/);

  await closeBackgroundRefreshHarness(harness);
});

test("openPromptHistory shows already indexed global prompts with an indexing hint while the toggled scope refreshes", async () => {
  const harness = openWithBackgroundRefresh({
    keepModalOpen: true,
    indexedPrompts: { global: ["global prompt"] },
  });
  const selector = await harness.overlayOpened;

  selector.handleInput("\t");
  await flushAsyncWork();

  const rendered = selector.render(80).join("\n");
  assert.match(rendered, /global prompt/);
  assert.match(rendered, /indexing…/);

  await closeBackgroundRefreshHarness(harness);
});

test("openPromptHistory shows an error notice when the background index refresh fails", async () => {
  const harness = openWithBackgroundRefresh({ keepModalOpen: true });
  await harness.overlayOpened;

  harness.refreshes.get("local")?.reject(new Error("session dir unreadable"));
  await flushAsyncWork();

  assert.deepEqual(harness.notifications, [
    {
      message: "Prompt history refresh failed: session dir unreadable",
      level: "error",
    },
  ]);

  await closeBackgroundRefreshHarness(harness);
});

test("openPromptHistory keeps the DB open until the background refresh settles when the modal closes first", async () => {
  const harness = openWithBackgroundRefresh();
  await harness.open;
  await flushAsyncWork();

  assert.equal(harness.isDbClosed(), false);

  harness.refreshes.get("local")?.resolve([]);
  await flushAsyncWork();

  assert.equal(harness.isDbClosed(), true);
});

test("openPromptHistory keeps the DB open until the modal closes when the background refresh settles first", async () => {
  const harness = openWithBackgroundRefresh({ keepModalOpen: true });
  await harness.overlayOpened;
  harness.refreshes.get("local")?.resolve([]);
  await flushAsyncWork();

  assert.equal(harness.isDbClosed(), false);

  harness.modalSelection.resolve(null);
  await harness.open;
  await flushAsyncWork();

  assert.equal(harness.isDbClosed(), true);
});

test("openPromptHistory prefills an internal resume command when session controls are unavailable", async () => {
  const editorTexts: string[] = [];
  const notifications: string[] = [];

  const ctx = {
    hasUI: true,
    cwd: "/tmp/project-a",
    sessionManager: {
      getSessionFile: () => undefined,
    },
    ui: {
      getEditorText: () => "fix the",
      custom: async (
        factory: (
          tui: { requestRender: () => void },
          theme: ReturnType<typeof createTheme>,
          keybindings: unknown,
          done: (result: unknown) => void,
        ) => unknown,
      ) => {
        await factory({ requestRender: () => {} }, createTheme(), {}, () => {});
        return createSelection({ action: "resume" });
      },
      notify: (message: string) => {
        notifications.push(message);
      },
      setEditorText: (text: string) => {
        editorTexts.push(text);
      },
      select: async () => PROMPT_HISTORY_RESUME_CHOICES.fork,
    },
  };

  await openPromptHistory(ctx as never, "local", {
    resolveConfig: () => ({
      dbPath: "/tmp/history.db",
      sessionDir: "/tmp/sessions",
      maxResults: 20,
      localMode: "cwd",
      primaryAction: "copy",
    }),
    createDb: () => ({
      close() {},
      listRecentPrompts() {
        return [];
      },
    }),
    refreshIndex: async () => [],
    search: async () => [],
    loadSelector: async () => ({
      PromptHistorySelector: NoopPromptHistorySelector as never,
    }),
  });

  assert.match(editorTexts[0] ?? "", /^\/prompt-history-resume /);
  assert.match(notifications[0] ?? "", /Press Enter/i);
  assert.deepEqual(decodeResumeCommandPayload(editorTexts[0] ?? ""), {
    mode: "fork",
    entryId: "entry-1",
    scope: "local",
    fallbackText: "fix the prompt",
    sessionFile: "/tmp/sessions/session-a.jsonl",
  });
});

test("openPromptHistory prefills a restore command for global resume when session controls are unavailable", async () => {
  const editorTexts: string[] = [];
  const notifications: string[] = [];
  let selectCalls = 0;

  const ctx = {
    hasUI: true,
    cwd: "/tmp/project-a",
    sessionManager: {
      getSessionFile: () => undefined,
    },
    ui: {
      getEditorText: () => "fix the",
      custom: async (
        factory: (
          tui: { requestRender: () => void },
          theme: ReturnType<typeof createTheme>,
          keybindings: unknown,
          done: (result: unknown) => void,
        ) => unknown,
      ) => {
        await factory({ requestRender: () => {} }, createTheme(), {}, () => {});
        return createSelection({ action: "resume", scope: "global" });
      },
      notify: (message: string) => {
        notifications.push(message);
      },
      setEditorText: (text: string) => {
        editorTexts.push(text);
      },
      select: async () => {
        selectCalls += 1;
        return PROMPT_HISTORY_RESUME_CHOICES.fork;
      },
    },
  };

  await openPromptHistory(ctx as never, "local", {
    resolveConfig: () => ({
      dbPath: "/tmp/history.db",
      sessionDir: "/tmp/sessions",
      maxResults: 20,
      localMode: "cwd",
      primaryAction: "copy",
    }),
    createDb: () => ({
      close() {},
      listRecentPrompts() {
        return [];
      },
    }),
    refreshIndex: async () => [],
    search: async () => [],
    loadSelector: async () => ({
      PromptHistorySelector: NoopPromptHistorySelector as never,
    }),
  });

  assert.equal(selectCalls, 1);
  assert.match(editorTexts[0] ?? "", /^\/prompt-history-resume /);
  assert.match(notifications[0] ?? "", /Press Enter/i);
  assert.deepEqual(decodeResumeCommandPayload(editorTexts[0] ?? ""), {
    mode: "fork",
    entryId: "entry-1",
    scope: "global",
    fallbackText: "fix the prompt",
    sessionFile: "/tmp/sessions/session-a.jsonl",
  });
});

test("handlePromptHistorySelection copies the selected prompt into the editor and clipboard", async () => {
  const editorTexts: string[] = [];
  const clipboardTexts: string[] = [];
  const notifications: string[] = [];

  const ctx = {
    ui: {
      setEditorText: (text: string) => {
        editorTexts.push(text);
      },
      notify: (message: string) => {
        notifications.push(message);
      },
      select: async () => undefined,
    },
    waitForIdle: async () => {},
    fork: async () => ({ cancelled: false }),
    switchSession: async () => ({ cancelled: false }),
  };

  await handlePromptHistorySelection(ctx as never, createSelection(), {
    copyToClipboard: (text: string) => {
      clipboardTexts.push(text);
    },
  });

  assert.deepEqual(editorTexts, ["fix the prompt"]);
  assert.deepEqual(clipboardTexts, ["fix the prompt"]);
  assert.match(notifications[0] ?? "", /Loaded prompt from local history/);
});

test("handlePromptHistorySelection forks from the selected prompt by default when resuming", async () => {
  const operations: string[] = [];
  const selection = createSelection({ action: "resume" });

  const ctx = {
    sessionManager: {
      getSessionFile: () => "/tmp/sessions/session-a.jsonl",
    },
    ui: {
      setEditorText: (text: string) => {
        operations.push(`set:${text}`);
      },
      notify: (message: string) => {
        operations.push(`notify:${message}`);
      },
      select: async () => PROMPT_HISTORY_RESUME_CHOICES.fork,
    },
    waitForIdle: async () => {
      operations.push("wait");
    },
    fork: async (entryId: string) => {
      operations.push(`fork:${entryId}`);
      return {
        cancelled: false,
        selectedText: "fix the prompt",
      };
    },
    switchSession: async (_sessionFile: string) => {
      operations.push("switch");
      return { cancelled: false };
    },
  };

  await handlePromptHistorySelection(ctx as never, selection);

  assert.deepEqual(operations.slice(0, 3), [
    "wait",
    "fork:entry-1",
    "set:fix the prompt",
  ]);
  assert.equal(operations.includes("switch"), false);
  assert.match(
    operations.find((entry) => entry.startsWith("notify:")) ?? "",
    /Forked from local history/,
  );
});

test("handlePromptHistorySelection resumes even when waitForIdle is unavailable", async () => {
  const operations: string[] = [];
  const selection = createSelection({ action: "resume" });

  const ctx = {
    sessionManager: {
      getSessionFile: () => "/tmp/sessions/session-a.jsonl",
    },
    ui: {
      setEditorText: (text: string) => {
        operations.push(`set:${text}`);
      },
      notify: (message: string) => {
        operations.push(`notify:${message}`);
      },
      select: async () => PROMPT_HISTORY_RESUME_CHOICES.fork,
    },
    fork: async (entryId: string) => {
      operations.push(`fork:${entryId}`);
      return {
        cancelled: false,
        selectedText: "fix the prompt",
      };
    },
    switchSession: async (_sessionFile: string) => {
      operations.push("switch");
      return { cancelled: false };
    },
  };

  await handlePromptHistorySelection(ctx as never, selection);

  assert.deepEqual(operations.slice(0, 2), [
    "fork:entry-1",
    "set:fix the prompt",
  ]);
  assert.equal(operations.includes("switch"), false);
  assert.match(
    operations.find((entry) => entry.startsWith("notify:")) ?? "",
    /Forked from local history/,
  );
});

test("handlePromptHistorySelection can restore the entire session when resuming", async () => {
  const operations: string[] = [];
  const selection = createSelection({ action: "resume" });

  const ctx = {
    ui: {
      setEditorText: (_text: string) => {
        operations.push("set");
      },
      notify: (message: string) => {
        operations.push(`notify:${message}`);
      },
      select: async () => PROMPT_HISTORY_RESUME_CHOICES.restore,
    },
    waitForIdle: async () => {
      operations.push("wait");
    },
    fork: async (_entryId: string) => {
      operations.push("fork");
      return { cancelled: false };
    },
    switchSession: async (sessionFile: string) => {
      operations.push(`switch:${sessionFile}`);
      return { cancelled: false };
    },
  };

  await handlePromptHistorySelection(ctx as never, selection);

  assert.deepEqual(operations.slice(0, 2), [
    "wait",
    "switch:/tmp/sessions/session-a.jsonl",
  ]);
  assert.equal(operations.includes("fork"), false);
  assert.equal(operations.includes("set"), false);
  assert.match(
    operations.find((entry) => entry.startsWith("notify:")) ?? "",
    /Restored session from local history/,
  );
});

test("handlePromptHistorySelection offers fork for global selections and switches sessions before forking", async () => {
  const operations: string[] = [];
  const selection = createSelection({ action: "resume", scope: "global" });

  const ctx = {
    sessionManager: {
      getSessionFile: () => "/tmp/sessions/current-session.jsonl",
    },
    ui: {
      setEditorText: (text: string) => {
        operations.push(`set:${text}`);
      },
      notify: (message: string) => {
        operations.push(`notify:${message}`);
      },
      select: async () => {
        operations.push("select");
        return PROMPT_HISTORY_RESUME_CHOICES.fork;
      },
    },
    waitForIdle: async () => {
      operations.push("wait");
    },
    fork: async (entryId: string) => {
      operations.push(`fork:${entryId}`);
      return { cancelled: false, selectedText: "fix the prompt" };
    },
    switchSession: async (sessionFile: string) => {
      operations.push(`switch:${sessionFile}`);
      return { cancelled: false };
    },
  };

  await handlePromptHistorySelection(ctx as never, selection);

  assert.deepEqual(operations.slice(0, 5), [
    "wait",
    "select",
    "switch:/tmp/sessions/session-a.jsonl",
    "fork:entry-1",
    "set:fix the prompt",
  ]);
  assert.match(
    operations.find((entry) => entry.startsWith("notify:")) ?? "",
    /Forked from global history/,
  );
});

test("handlePromptHistorySelection forks within the active session without switching", async () => {
  const operations: string[] = [];
  const selection = createSelection({ action: "resume", scope: "local" });

  const ctx = {
    sessionManager: {
      getSessionFile: () => "/tmp/sessions/session-a.jsonl",
    },
    ui: {
      setEditorText: (text: string) => {
        operations.push(`set:${text}`);
      },
      notify: (message: string) => {
        operations.push(`notify:${message}`);
      },
      select: async () => PROMPT_HISTORY_RESUME_CHOICES.fork,
    },
    waitForIdle: async () => {
      operations.push("wait");
    },
    fork: async (entryId: string) => {
      operations.push(`fork:${entryId}`);
      return { cancelled: false, selectedText: "fix the prompt" };
    },
    switchSession: async (sessionFile: string) => {
      operations.push(`switch:${sessionFile}`);
      return { cancelled: false };
    },
  };

  await handlePromptHistorySelection(ctx as never, selection);

  assert.deepEqual(operations.slice(0, 3), [
    "wait",
    "fork:entry-1",
    "set:fix the prompt",
  ]);
  assert.equal(
    operations.some((entry) => entry.startsWith("switch:")),
    false,
  );
});
