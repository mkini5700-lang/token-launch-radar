// A token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores
// every rankable pre-token protocol with the radar-2 model in lib/model.ts, writes the ranked board
// to /output/board.json, and copies this repository's dashboard/ and screenshots/ to /output. Last,
// it writes /output/dossier.json, the summary the judge reads, with the vendored make.fun library.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html,
// dashboard/app.css and dashboard/app.js read /output/data.js, which this program writes from the
// same board. The board covers every rankable protocol in the snapshot, states the model, and gives
// every protocol a seven-step farm plan.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The run is deliberately split into small steps — read the snapshot, score it, refuse a board the
// gate will not take, write the board and the dashboard data, copy the dashboard and the
// screenshots, write the dossier last — so a failure names the step that failed instead of leaving
// a half-written /output behind. The dossier is written last because the scorer rebuilds it from
// this /output and compares bytes: nothing may change under it after it is written.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

/** A screenshot's name: letters, digits and . _ -, 1 to 128 characters, never starting with a dot. */
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The three screenshots the gate requires: the board, a detail view and a filtered view. */
const REQUIRED_SCREENSHOTS = 3;

/** Stop the run with a message on stderr and a non-zero exit. */
function fail(message: string, code: number): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** The snapshot file: --input <snapshot.json|directory>, defaulting to /input/snapshot.json. */
function inputFile(): string {
  const inputArg = arg('input', '/input');
  const file = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(file)) {
    fail(`no snapshot at ${file}: pass --input <snapshot.json|directory> or mount the sealed /input`, 2);
  }
  return file;
}

/** The output directory: --output, else MAKEFUN_OUTPUT_DIR, else /output. */
function outputDir(): string {
  return arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** The copied screenshots, refused unless every name is one the dossier takes. */
function checkScreenshotNames(shots: string[]): void {
  for (const name of shots) {
    if (!IMAGE_NAME.test(name)) {
      fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
    }
  }
}

/** The copied screenshots, refused unless the gate's three views are all there. */
function checkScreenshotCount(shots: string[]): void {
  if (shots.length < REQUIRED_SCREENSHOTS) {
    const s = shots.length === 1 ? '' : 's';
    fail(`screenshots/ holds ${shots.length} image${s}: hand in 3, the board, a detail view and a filtered view`, 1);
  }
}

/** Write a file's bytes into the output directory, creating it first. */
function writeOutput(out: string, name: string, contents: string | Uint8Array): void {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, name), contents);
}

/** The run's one-line summary for the console: what was scored and what was written. */
function report(snapshot: { protocols: unknown[]; watchlist: unknown[] }, board: unknown[], radar: { early_size: number; live_size: number }, out: string, dashFiles: string[], shots: string[]): void {
  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} beyond the watchlist, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
  );
}

function main(): void {
  // Step 1: read and score the snapshot.
  const snapshot = parseSnapshot(readFileSync(inputFile(), 'utf8'));
  const { board, radar } = buildRadar(snapshot);

  // Step 2: refuse a board the gate will not take, before anything is written.
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    fail(`the model wrote a board the gate refuses: ${issue}`, 1);
  }

  // Step 3: write the board and the dashboard's data from the same scored board.
  const out = outputDir();
  writeOutput(out, 'board.json', `${JSON.stringify({ rows: board })}\n`);
  writeOutput(out, 'data.js', dataScript(radar));

  // Step 4: copy the dashboard and the screenshots beside them.
  const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
  const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
  checkScreenshotCount(shots);
  checkScreenshotNames(shots);

  // Step 5: the dossier, written last, from the finished /output.
  writeOutput(out, 'dossier.json', buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }));

  report(snapshot, board, radar, out, dashFiles, shots);
}

main();
