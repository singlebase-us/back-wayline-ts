import { startNodeServer } from "@wayline/node-runtime";
import { createAiApp } from "./platform/bootstrap/app";

const app = createAiApp();

startNodeServer({
  service: "back-wayline-ai",
  fetch: (request) => app.fetch(request),
});
