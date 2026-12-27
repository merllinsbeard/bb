import { Threads } from "@get-bb/plugin";
import { definePlugin } from "@get-bb/plugin/server";
import {
  ComposerPredictions,
  isPredictionKind,
  predictionSchema,
  type Prediction,
} from "./src/contract.js";

const RECENT_EVENTS = "20";

export default definePlugin({
  inject: [Threads],
  provides: [ComposerPredictions],
  apply(ctx) {
    const viewers = new Map<string, number>();

    async function read(threadId: string): Promise<Prediction> {
      const rows = await ctx.threads.events.list(threadId, {
        order: "desc",
        limit: RECENT_EVENTS,
        types: ["thread/extensionState/updated", "turn/started"],
      });
      for (const row of rows) {
        if (row.type === "turn/started") return null;
        if (
          row.type !== "thread/extensionState/updated" ||
          !isPredictionKind(row.data.kind)
        )
          continue;
        const prediction = predictionSchema.safeParse(row.data.payload);
        return prediction.success ? prediction.data : null;
      }
      return null;
    }

    const service = ctx.provide(ComposerPredictions, {
      prediction: {
        read,
        watch(threadId) {
          const count = viewers.get(threadId) ?? 0;
          viewers.set(threadId, count + 1);
          if (count === 0) void service.emit("opened", { threadId });
          return () => {
            const left = (viewers.get(threadId) ?? 1) - 1;
            if (left > 0) {
              viewers.set(threadId, left);
              return;
            }
            viewers.delete(threadId);
            void service.emit("closed", { threadId });
          };
        },
      },
      openThreads: () => [...viewers.keys()],
    });

    ctx.on("threads/appended", ({ thread }) => {
      if (viewers.has(thread.id)) service.refresh("prediction", thread.id);
    });
  },
});
