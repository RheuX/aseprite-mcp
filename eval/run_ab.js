// A/B evaluation of the sprite review loop.
//
// For each prompt, condition and repeat, runs a headless Claude Code agent
// that has only this repo's Aseprite tools, then scores the sprite it saved.
//   review: AGENTS.md is appended to the system prompt; composite_warnings on.
//   none:   no review policy; composite_warnings off.
// Results go to eval/results/<timestamp>.jsonl, one line per run.
// Summarize with: node eval/summarize.js eval/results/<file>.jsonl
//
// Usage:
//   node --env-file-if-exists=.env eval/run_ab.js [--repeats 3] [--limit N]
//     [--only apple,sword] [--conditions review,none] [--model sonnet]
//     [--budget 2] [--timeout-min 15] [--dry-run]

import { spawn } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { scoreSprite } from "./score_sprite.js";

const evalDirectory = dirname(fileURLToPath(import.meta.url));
const projectDirectory = resolve(evalDirectory, "..");

const { values: options } = parseArgs({
  options: {
    repeats: { type: "string", default: "3" },
    limit: { type: "string" },
    only: { type: "string" },
    conditions: { type: "string", default: "review,none" },
    model: { type: "string" },
    budget: { type: "string", default: "2" },
    "timeout-min": { type: "string", default: "15" },
    "dry-run": { type: "boolean", default: false },
  },
});

function buildPrompt(description, outputPath) {
  return `Using the Aseprite tools, create a pixel-art sprite: ${description}. `
    + "Draw it as one connected silhouette with a dark outline, on a transparent background. "
    + `Save it as ${outputPath}. When you are done, reply with one sentence.`;
}

function claudeArgs({ prompt, mcpConfigPath, condition, policy }) {
  const args = [
    "-p", prompt,
    "--output-format", "stream-json",
    "--verbose",
    "--strict-mcp-config",
    "--mcp-config", mcpConfigPath,
    // No user or project settings: keeps personal CLAUDE.md, hooks and plugins
    // out of both conditions.
    "--setting-sources", "project",
    "--tools", "",
    "--allowedTools", "mcp__aseprite",
    "--no-session-persistence",
    "--max-budget-usd", options.budget,
  ];
  if (options.model) args.push("--model", options.model);
  if (condition === "review") args.push("--append-system-prompt", policy);
  return args;
}

function runClaude(args, cwd) {
  return new Promise((resolveRun) => {
    const started = Date.now();
    const child = spawn("claude", args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill("SIGTERM"), Number(options["timeout-min"]) * 60_000);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolveRun({ code, signal, stdout, stderr, wallMs: Date.now() - started });
    });
  });
}

// Reads the stream-json transcript: tool calls by name and the final result.
function parseStream(stdout) {
  const toolCalls = {};
  let result = null;
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "assistant") {
      for (const block of event.message?.content ?? []) {
        if (block.type === "tool_use") {
          const name = block.name.replace(/^mcp__aseprite__/, "");
          toolCalls[name] = (toolCalls[name] ?? 0) + 1;
        }
      }
    }
    if (event.type === "result") result = event;
  }
  return { toolCalls, result };
}

async function runOne({ item, condition, repeat, policy, resultsPath }) {
  const workDirectory = await mkdtemp(join(tmpdir(), "aseprite-ab-"));
  const outputPath = join(workDirectory, `${item.id}.aseprite`);
  const mcpConfigPath = join(workDirectory, "mcp.json");
  await writeFile(mcpConfigPath, JSON.stringify({
    mcpServers: {
      aseprite: {
        command: process.execPath,
        args: [join(projectDirectory, "server.js")],
        env: {
          ...(process.env.ASEPRITE_PATH ? { ASEPRITE_PATH: process.env.ASEPRITE_PATH } : {}),
          ASEPRITE_MCP_DISABLE_WARNINGS: condition === "none" ? "1" : "0",
        },
      },
    },
  }));
  const args = claudeArgs({ prompt: buildPrompt(item.prompt, outputPath), mcpConfigPath, condition, policy });
  if (options["dry-run"]) {
    console.log(`[dry-run] ${item.id} ${condition} #${repeat}: claude ${args.map((arg) => JSON.stringify(arg)).join(" ").slice(0, 400)}…`);
    return;
  }

  console.error(`running ${item.id} / ${condition} / #${repeat} …`);
  const run = await runClaude(args, workDirectory);
  const { toolCalls, result } = parseStream(run.stdout);
  let score = null;
  let scoreError = null;
  try {
    score = await scoreSprite(outputPath);
  } catch (error) {
    scoreError = error.message;
  }
  const record = {
    prompt_id: item.id,
    condition,
    repeat,
    work_directory: workDirectory,
    exit_code: run.code,
    signal: run.signal,
    agent_error: result ? (result.is_error ? result.subtype ?? "error" : null) : "no result event",
    tool_calls_total: Object.values(toolCalls).reduce((sum, count) => sum + count, 0),
    tool_calls: toolCalls,
    num_turns: result?.num_turns ?? null,
    cost_usd: result?.total_cost_usd ?? null,
    usage: result?.usage ?? null,
    duration_ms: result?.duration_ms ?? run.wallMs,
    score,
    score_error: scoreError,
    stderr_tail: run.stderr ? run.stderr.slice(-500) : undefined,
  };
  await appendFile(resultsPath, `${JSON.stringify(record)}\n`);
  const summary = score
    ? `components ${score.components}, holes ${score.holes}, stray ${score.stray_pixels}, outline_gaps ${score.outline_gaps}`
    : `no score (${scoreError})`;
  console.error(`  ${summary}; ${record.tool_calls_total} tool calls; $${record.cost_usd ?? "?"}`);
}

async function main() {
  let prompts = JSON.parse(await readFile(join(evalDirectory, "prompts.json"), "utf8"));
  if (options.only) {
    const wanted = new Set(options.only.split(","));
    prompts = prompts.filter(({ id }) => wanted.has(id));
  }
  if (options.limit) prompts = prompts.slice(0, Number(options.limit));
  const conditions = options.conditions.split(",");
  for (const condition of conditions) {
    if (!["review", "none"].includes(condition)) throw new Error(`unknown condition: ${condition}`);
  }
  const repeats = Number(options.repeats);
  const policy = await readFile(join(projectDirectory, "AGENTS.md"), "utf8");

  const resultsDirectory = join(evalDirectory, "results");
  await mkdir(resultsDirectory, { recursive: true });
  const resultsPath = join(resultsDirectory, `${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
  console.error(`${prompts.length} prompts × ${conditions.length} conditions × ${repeats} repeats = ${prompts.length * conditions.length * repeats} runs`);

  // Interleave conditions so drift over time (rate limits, model changes)
  // affects both equally.
  for (let repeat = 1; repeat <= repeats; repeat += 1) {
    for (const item of prompts) {
      for (const condition of conditions) {
        await runOne({ item, condition, repeat, policy, resultsPath });
      }
    }
  }
  if (!options["dry-run"]) console.error(`results: ${resultsPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
