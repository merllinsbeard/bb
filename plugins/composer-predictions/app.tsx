import { Composer } from "@get-bb/plugin";
import { definePlugin } from "@get-bb/plugin/app";
import { PredictingComposer } from "./src/PredictingComposer";
import { ComposerPredictions } from "./src/contract";
import "./src/composer/composer.css";

export default definePlugin({
  inject: [Composer, ComposerPredictions],
  apply(ctx) {
    ctx.composer.renderer.add({
      id: "composer",
      title: "Composer with predictions",
      description: "bb's composer with your likely next message in grey.",
      component: PredictingComposer,
    });
  },
});
