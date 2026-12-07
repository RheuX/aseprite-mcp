// Summarizes an eval/run_ab.js results file as paired, per-prompt differences.
//
// Usage: node eval/summarize.js eval/results/<file>.jsonl
//
// Absolute defect counts include intended details (smoke, handles), so the
// numbers that matter are the review-minus-none differences on the same prompt.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const METRICS = {
  detached: (score) => score.components - 1,
  holes: (score) => score.holes,
  stray_px: (score) => score.stray_pixels,
  outline_gaps: (score) => score.outline_gaps,
};
const COSTS = {
  tool_calls: (run) => run.tool_calls_total,
  cost_usd: (run) => run.cost_usd,
  minutes: (run) => run.duration_ms / 60_000,
};

const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const format = (value, digits = 2) => (value === null || Number.isNaN(value) ? "-" : value.toFixed(digits));

export function summarize(runs) {
  const byPrompt = new Map();
  for (const run of runs) {
    const entry = byPrompt.get(run.prompt_id) ?? { review: [], none: [] };
    entry[run.condition].push(run);
    byPrompt.set(run.prompt_id, entry);
  }

  const average = (group, read) => mean(group.map(read).filter((value) => value !== null && value !== undefined));
  const perPrompt = [];
  for (const [promptId, { review, none }] of byPrompt) {
    const scoredReview = review.filter((run) => run.score);
    const scoredNone = none.filter((run) => run.score);
    const row = { prompt_id: promptId, runs: { review: review.length, none: none.length }, failed: { review: review.length - scoredReview.length, none: none.length - scoredNone.length } };
    for (const [name, read] of Object.entries(METRICS)) {
      row[name] = { review: average(scoredReview, (run) => read(run.score)), none: average(scoredNone, (run) => read(run.score)) };
    }
    for (const [name, read] of Object.entries(COSTS)) {
      row[name] = { review: average(review, read), none: average(none, read) };
    }
    perPrompt.push(row);
  }

  const paired = perPrompt.filter((row) => row.detached.review !== null && row.detached.none !== null);
  const overall = {};
  for (const name of [...Object.keys(METRICS), ...Object.keys(COSTS)]) {
    const diffs = paired
      .map((row) => (row[name].review === null || row[name].none === null ? null : row[name].review - row[name].none))
      .filter((value) => value !== null);
    overall[name] = { mean_difference: mean(diffs), prompts: diffs.length };
  }
  const defects = (row, condition) => row.detached[condition] + row.holes[condition];
  overall.prompts_review_fewer_defects = paired.filter((row) => defects(row, "review") < defects(row, "none")).length;
  overall.prompts_review_more_defects = paired.filter((row) => defects(row, "review") > defects(row, "none")).length;
  overall.prompts_tied = paired.length - overall.prompts_review_fewer_defects - overall.prompts_review_more_defects;
  return { perPrompt, overall };
}

async function main() {
  const path = process.argv[2];
  if (!path) {
    console.error("usage: node eval/summarize.js eval/results/<file>.jsonl");
    process.exitCode = 1;
    return;
  }
  const runs = (await readFile(path, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const { perPrompt, overall } = summarize(runs);

  const columns = [...Object.keys(METRICS), ...Object.keys(COSTS)];
  console.log(["prompt".padEnd(10), "runs r/n", "fail r/n", ...columns.map((name) => name.padStart(14))].join(" "));
  for (const row of perPrompt) {
    console.log([
      row.prompt_id.padEnd(10),
      `${row.runs.review}/${row.runs.none}`.padEnd(8),
      `${row.failed.review}/${row.failed.none}`.padEnd(8),
      ...columns.map((name) => `${format(row[name].review)}/${format(row[name].none)}`.padStart(14)),
    ].join(" "));
  }
  console.log("\nEach cell is review/none, averaged over repeats.");
  console.log("\nMean difference, review minus none (negative = review lower):");
  for (const name of columns) {
    console.log(`  ${name.padEnd(13)} ${format(overall[name].mean_difference, 3).padStart(8)}   (${overall[name].prompts} prompts)`);
  }
  console.log(`\nDetached + holes: review fewer on ${overall.prompts_review_fewer_defects} prompts, more on ${overall.prompts_review_more_defects}, tied on ${overall.prompts_tied}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
