import { mkdirSync, rmSync, watch, type FSWatcher } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defineService, method } from "@get-bb/plugin";
import { z } from "zod";

const DIRECTORY = "prediction-requests";
const threadIdSchema = z.string().regex(/^[\w-]+$/u);

export const PredictionRequests = defineService(
  "codex-predictions/prediction-requests",
  {
    request: method({
      input: z.object({ threadId: threadIdSchema }),
      output: z.null(),
    }),
  },
  { on: "host" },
);

export async function writePredictionRequest(
  dataDir: string,
  threadId: string,
): Promise<void> {
  const directory = join(dirname(dataDir), DIRECTORY);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, threadId), "");
}

export function watchPredictionRequests(
  dataDir: string,
  onRequest: (threadId: string) => void,
): FSWatcher {
  const directory = join(dirname(dataDir), DIRECTORY);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  return watch(directory, (_event, threadId) => {
    if (threadId === null) return;
    try {
      rmSync(join(directory, threadId));
    } catch {
      return;
    }
    onRequest(threadId);
  });
}
