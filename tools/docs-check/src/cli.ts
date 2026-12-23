import { resolve } from "node:path";
import { checkDocs } from "./check.ts";

const root = resolve(process.argv[2] ?? resolve(import.meta.dirname, "../../.."));
const result = checkDocs(root);

for (const problem of result.problems) {
  console.error(`${problem.file}:${String(problem.line)}: ${problem.message}`);
}

const summary = `${String(result.files)} Markdown files, ${String(result.links)} relative links, ${String(result.fences)} fenced blocks`;
if (result.problems.length > 0) {
  console.error(`docs check failed: ${String(result.problems.length)} problem(s) in ${summary}`);
  process.exitCode = 1;
} else {
  console.log(`docs check passed: ${summary}`);
}
