import { expect, it, vi } from "vitest";
import {
  createFakePluginHost,
  makeThreadResponse,
  startPlugin,
} from "@get-bb/plugin/testing";
import predictionsPlugin from "./server.js";
import { ComposerPredictions } from "./src/contract.js";

const THREAD_ID = "thr_open";
const TURN_STARTED = { type: "turn/started", data: {} };

function stateRow(kind: string, payload: unknown) {
  return { type: "thread/extensionState/updated", data: { kind, payload } };
}

async function start(newestFirst: () => unknown[]) {
  const host = createFakePluginHost({ pluginId: "composer-predictions" });
  host.harness.sdk.stub("threads.events.list", async () => newestFirst());
  const plugin = await startPlugin(predictionsPlugin, { bb: host.bb });
  const watch = (threadId: string) =>
    host.harness.experimental_watchRpc("svc.composer-predictions.prediction", {
      input: threadId,
    });
  return {
    host,
    plugin,
    watch,
    predictions: plugin.service(ComposerPredictions, "codex-predictions"),
  };
}

it.each(["codex-predictions", "claude-predictions"])(
  "shows the prediction %s publishes until the next turn starts",
  async (provider) => {
    const events: unknown[] = [
      stateRow("bb/provider-commands", { commands: [] }),
      stateRow(`${provider}/prediction`, { text: "Run the tests" }),
      TURN_STARTED,
    ];
    const { predictions } = await start(() => events);
    expect(await predictions.prediction(THREAD_ID)).toEqual({
      text: "Run the tests",
    });

    events.unshift(TURN_STARTED);
    expect(await predictions.prediction(THREAD_ID)).toBeNull();
  },
);

it.each([
  ["a state of another plugin", "other-plugin/prediction", { text: "Hi" }],
  ["an unreadable prediction", "codex-predictions/prediction", { text: 1 }],
  ["an empty prediction", "codex-predictions/prediction", null],
])("shows nothing for %s", async (_label, kind, payload) => {
  const { predictions } = await start(() => [stateRow(kind, payload)]);
  expect(await predictions.prediction(THREAD_ID)).toBeNull();
});

it("reports a thread as open from its first viewer to its last", async () => {
  const { plugin, predictions, watch } = await start(() => []);
  const events: string[] = [];
  const on = plugin.listener(ComposerPredictions, "codex-predictions");
  on("composer-predictions/opened", ({ threadId }) => {
    events.push(`opened ${threadId}`);
  });
  on("composer-predictions/closed", ({ threadId }) => {
    events.push(`closed ${threadId}`);
  });

  const closeLaptop = watch(THREAD_ID);
  const closePhone = watch(THREAD_ID);
  await vi.waitFor(() => expect(events).toEqual([`opened ${THREAD_ID}`]));
  expect(await predictions.openThreads()).toEqual([THREAD_ID]);

  closeLaptop();
  expect(await predictions.openThreads()).toEqual([THREAD_ID]);
  closePhone();
  await vi.waitFor(() =>
    expect(events).toEqual([`opened ${THREAD_ID}`, `closed ${THREAD_ID}`]),
  );
  expect(await predictions.openThreads()).toEqual([]);
});

it("refreshes only threads that someone has open", async () => {
  const { host, watch } = await start(() => []);
  const refreshes = () => host.harness.experimental_rpcInvalidations.length;
  const append = (id: string) =>
    host.harness.emitThreadEvent("experimental_thread.events", {
      thread: makeThreadResponse({ id }),
      sequence: 5,
    });
  watch(THREAD_ID);
  await vi.waitFor(() => expect(refreshes()).toBe(1));

  await append("thr_closed");
  expect(refreshes()).toBe(1);
  await append(THREAD_ID);
  await vi.waitFor(() => expect(refreshes()).toBe(2));
});
