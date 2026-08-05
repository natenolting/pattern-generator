#!/usr/bin/env node
// The CLI source is TypeScript (shared with the web app's core); tsx runs it
// without a build step.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const { register } = await import("tsx/esm/api");
register();
await import(join(here, "../src/main.ts"));
