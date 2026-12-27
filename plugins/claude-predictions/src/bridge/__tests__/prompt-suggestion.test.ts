import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { experimental_createBridgeJsonRpcTestHarness as createBridgeJsonRpcTestHarness } from "@get-bb/plugin-sdk/provider-bridge/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { queryMock, contextQueryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  contextQueryMock: vi.fn(),
}));

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (args: {
    options?: { persistSession?: boolean; forkSession?: boolean };
  }) =>
    args.options?.persistSession === false && args.options.forkSession === true
      ? contextQueryMock(args)
      : queryMock(args),
  createSdkMcpServer: vi.fn(() => ({})),
  tool: vi.fn((_name, _desc, _schema, handler) => handler),
}));

import { handleLine } from "../bridge.js";

const deltaSchema = z.record(z.string(), z.unknown());

interface ControlledQuery {
  applyFlagSettings: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  emit: (message: SDKMessage) => void;
  getContextUsage: ReturnType<typeof vi.fn>;
  initializationResult: ReturnType<typeof vi.fn>;
  interrupt: ReturnType<typeof vi.fn>;
  mcpServerStatus: ReturnType<typeof vi.fn>;
  setModel: ReturnType<typeof vi.fn>;
  setPermissionMode: ReturnType<typeof vi.fn>;
  stopTask: ReturnType<typeof vi.fn>;
  supportedCommands: ReturnType<typeof vi.fn>;
  [Symbol.asyncIterator]: () => AsyncIterator<SDKMessage>;
}

function createControlledQuery(): ControlledQuery {
  let finishNext: ((result: IteratorResult<SDKMessage>) => void) | undefined;
  const pending: IteratorResult<SDKMessage>[] = [];
  function push(result: IteratorResult<SDKMessage>): void {
    if (finishNext) {
      const resolve = finishNext;
      finishNext = undefined;
      resolve(result);
      return;
    }
    pending.push(result);
  }
  const iterator: AsyncIterator<SDKMessage> = {
    next: () => {
      const next = pending.shift();
      if (next !== undefined) {
        return Promise.resolve(next);
      }
      return new Promise((resolve) => {
        finishNext = resolve;
      });
    },
    return: async () => {
      finishNext = undefined;
      return { value: undefined, done: true };
    },
  };
  return {
    applyFlagSettings: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(() => push({ value: undefined, done: true })),
    emit: (message) => push({ value: message, done: false }),
    getContextUsage: vi.fn().mockResolvedValue(null),
    initializationResult: vi.fn(),
    interrupt: vi.fn().mockResolvedValue(undefined),
    mcpServerStatus: vi.fn().mockResolvedValue([]),
    setModel: vi.fn().mockResolvedValue(undefined),
    setPermissionMode: vi.fn().mockResolvedValue(undefined),
    stopTask: vi.fn().mockResolvedValue(undefined),
    supportedCommands: vi.fn().mockResolvedValue([]),
    [Symbol.asyncIterator]: () => iterator,
  };
}

let workspaceDir: string;
let harness: ReturnType<typeof createBridgeJsonRpcTestHarness>;
let activeQuery: ControlledQuery;
const THREAD_ID = "thr_claude_prediction";

beforeEach(() => {
  workspaceDir = mkdtempSync(join(tmpdir(), "bb-claude-prediction-"));
  queryMock.mockReset();
  contextQueryMock.mockReset();
  contextQueryMock.mockImplementation(() => createControlledQuery());
  activeQuery = createControlledQuery();
  queryMock.mockImplementation((args: { prompt?: AsyncIterable<unknown> }) => {
    const prompt = args.prompt;
    if (prompt !== undefined) {
      void (async () => {
        for await (const _item of prompt) {
          // oxlint-disable-next-line typescript/no-meaningless-void-operator -- marks an intentionally unused binding
          void _item;
        }
      })();
    }
    return activeQuery;
  });
  harness = createBridgeJsonRpcTestHarness(handleLine);
});

afterEach(async () => {
  harness.sendRequest(999, "thread/stop", {
    threadId: THREAD_ID,
    providerThreadId: "claude-session-1",
    intent: "release",
    activeTurnId: null,
  });
  await harness.waitForResponse(999).catch(() => undefined);
  harness.restore();
  rmSync(workspaceDir, { recursive: true, force: true });
});

function deltasSent() {
  return harness.messages.flatMap((message) =>
    message.method === "thread/delta"
      ? z.object({ deltas: z.array(deltaSchema) }).parse(message.params).deltas
      : [],
  );
}

async function startSession(
  providerOptions: { predictionsEnabled: boolean } | Record<string, never>,
): Promise<string> {
  const options = {
    permissionMode: "full",
    permissionScope: "full",
    approvalReviewer: null,
    permissionEscalation: null,
    providerOptions,
  };
  harness.sendRequest(1, "thread/start", {
    threadId: THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options,
  });
  const { providerThreadId } = z
    .object({ providerThreadId: z.string() })
    .parse((await harness.waitForResponse(1)).result);
  harness.sendRequest(2, "turn/start", {
    threadId: THREAD_ID,
    providerThreadId,
    clientRequestId: "creq_23456789ab",
    input: [{ type: "text", text: "hi" }],
    options,
  });
  expect((await harness.waitForResponse(2)).error).toBeUndefined();
  return providerThreadId;
}

describe("Claude Code prompt suggestions", () => {
  it.each([
    [
      "asks for them when predictions are on",
      { predictionsEnabled: true },
      true,
    ],
    [
      "leaves them off when predictions are off",
      { predictionsEnabled: false },
      false,
    ],
    ["leaves them off by default", {}, false],
  ])("%s", async (_label, providerOptions, promptSuggestions) => {
    await startSession(providerOptions);
    expect(queryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ promptSuggestions }),
      }),
    );
  });

  it("publishes a suggestion as the thread's prediction and skips a blank one", async () => {
    const sessionId = await startSession({ predictionsEnabled: true });
    for (const suggestion of ["  ", " run the tests "]) {
      activeQuery.emit({
        type: "prompt_suggestion",
        suggestion,
        session_id: sessionId,
        uuid: "00000000-0000-4000-8000-000000000001",
      });
    }
    await vi.waitFor(() =>
      expect(
        deltasSent().filter((delta) => delta.kind === "extension.state"),
      ).toEqual([
        expect.objectContaining({
          extensionKind: "claude-predictions/prediction",
          payload: { text: "run the tests" },
        }),
      ]),
    );
  });
});
