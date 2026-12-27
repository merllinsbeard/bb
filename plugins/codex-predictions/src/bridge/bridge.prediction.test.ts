import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { experimental_createBridgeJsonRpcTestHarness as createBridgeJsonRpcTestHarness } from "@get-bb/plugin-sdk/provider-bridge/testing";
import { z } from "zod";
import { handleLine, handlePredictionRequest } from "./bridge.js";
import { PREDICTION_PROMPT } from "./prediction.js";
import {
  FULL_ACCESS_SESSION_OPTIONS,
  stubFakeCodexAppServer,
} from "./fake-codex-app-server-harness.js";

const THREAD_ID = "thr_prediction";

const recordedRequestSchema = z.object({
  method: z.string(),
  params: z.record(z.string(), z.unknown()),
});

let harness: ReturnType<typeof createBridgeJsonRpcTestHarness>;
let workspaceDir: string;
let requestLogPath: string;

beforeEach(() => {
  workspaceDir = mkdtempSync(join(tmpdir(), "bb-codex-prediction-"));
  requestLogPath = join(workspaceDir, "requests.jsonl");
});

afterEach(async () => {
  harness.sendRequest(991, "thread/stop", {
    threadId: THREAD_ID,
    providerThreadId: "prediction-cleanup",
    intent: "release",
    activeTurnId: null,
  });
  await harness.waitForResponse(991).catch(() => undefined);
  harness.restore();
  vi.unstubAllEnvs();
  rmSync(workspaceDir, { recursive: true, force: true });
});

function recordedRequests(method: string) {
  return readFileSync(requestLogPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => recordedRequestSchema.parse(JSON.parse(line)))
    .filter((request) => request.method === method);
}

function deltasSent() {
  return harness.messages.flatMap((message) =>
    message.method === "thread/delta"
      ? z
          .object({ deltas: z.array(z.record(z.string(), z.unknown())) })
          .parse(message.params).deltas
      : [],
  );
}

function predictionsSent() {
  return deltasSent()
    .filter((delta) => delta.extensionKind === "codex-predictions/prediction")
    .map((delta) => delta.payload);
}

async function startThread(script: Record<string, unknown>): Promise<string> {
  const scriptPath = join(workspaceDir, "script.json");
  writeFileSync(scriptPath, JSON.stringify({ requestLogPath, ...script }));
  stubFakeCodexAppServer(scriptPath);
  harness = createBridgeJsonRpcTestHarness(handleLine);
  harness.sendRequest(1, "thread/start", {
    threadId: THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options: FULL_ACCESS_SESSION_OPTIONS,
  });
  const started = await harness.waitForResponse(1);
  return z.object({ providerThreadId: z.string() }).parse(started.result)
    .providerThreadId;
}

async function sendMessage(
  providerThreadId: string,
  requestId: number,
  text: string,
): Promise<void> {
  harness.sendRequest(requestId, "turn/start", {
    threadId: THREAD_ID,
    providerThreadId,
    clientRequestId: `creq_predct${requestId}zzz`,
    input: [{ type: "text", text, mentions: [] }],
    options: FULL_ACCESS_SESSION_OPTIONS,
  });
  expect((await harness.waitForResponse(requestId)).error).toBeUndefined();
}

async function finishTurn(providerThreadId: string): Promise<void> {
  await sendMessage(providerThreadId, 2, "hello");
  await vi.waitFor(() =>
    expect(deltasSent().some((delta) => delta.kind === "turn.boundary")).toBe(
      true,
    ),
  );
}

it("samples the finished turn once and publishes the predicted message", async () => {
  const providerThreadId = await startThread({ sampleText: " Run the tests " });
  await finishTurn(providerThreadId);
  expect(recordedRequests("thread/sample")).toEqual([]);

  await handlePredictionRequest(THREAD_ID);
  await handlePredictionRequest(THREAD_ID);

  expect(recordedRequests("thread/sample")).toEqual([
    {
      method: "thread/sample",
      params: {
        threadId: providerThreadId,
        expectedTurnId: expect.stringMatching(/^turn-fx-/u),
        prompt: PREDICTION_PROMPT,
        effort: "low",
        threadSource: "composer_predictions",
        turnTrigger: "composer_predictions",
        responsesapiClientMetadata: {
          generation_trigger: "composer_prediction",
        },
      },
    },
  ]);
  expect(predictionsSent()).toEqual([{ text: "Run the tests" }]);
});

it.each([
  ["no text", null],
  ["blank text", "  "],
  ["a declined prediction", "NO_PREDICTION"],
  ["structured output", '{"message":"Run the tests"}'],
  ["a text too long to be a next message", "a".repeat(501)],
])("shows nothing for %s", async (_label, sampleText) => {
  await finishTurn(await startThread({ sampleText }));

  await handlePredictionRequest(THREAD_ID);

  expect(recordedRequests("thread/sample")).toHaveLength(1);
  expect(predictionsSent()).toEqual([null]);
});

it("does not sample while a turn is running or without a finished turn", async () => {
  const providerThreadId = await startThread({ sampleText: "Run the tests" });
  await handlePredictionRequest(THREAD_ID);
  await sendMessage(providerThreadId, 2, "/wait-for-interrupt");
  await vi.waitFor(() =>
    expect(deltasSent().some((delta) => delta.kind === "turn.open")).toBe(true),
  );

  await handlePredictionRequest(THREAD_ID);
  await handlePredictionRequest("thr_unknown");

  expect(recordedRequests("thread/sample")).toEqual([]);
});

it("cancels the sample when the user sends the next message first", async () => {
  const providerThreadId = await startThread({ sampleNeverAnswers: true });
  await finishTurn(providerThreadId);
  const prediction = handlePredictionRequest(THREAD_ID);
  await vi.waitFor(() =>
    expect(recordedRequests("thread/sample")).toHaveLength(1),
  );

  await sendMessage(providerThreadId, 3, "something else");
  await prediction;

  expect(recordedRequests("thread/sample/cancel")).toHaveLength(1);
  expect(predictionsSent()).toEqual([]);
});
