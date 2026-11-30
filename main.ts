// Ember Hollow — entry program for best-survival-game-20261130-2200.
//
// It assembles the entry in the grader's output directory: game/ and
// screenshots/ are copied from this repository, then /output/dossier.json is
// written with the kit's buildDossier helper. Node 22, standard library only.
//
// The output directory is a mount point in the grader, so this program never
// removes the directory itself — it only clears the files inside it. After
// writing, it rebuilds the dossier from the output directory and compares the
// bytes, so a bad copy or a stale file fails loudly instead of submitting
// something the scorer would reject.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { buildDossier } from "./vendor/makefun-game.ts";

const REPO_ROOT = resolve(import.meta.dirname);
const OUT_DIR = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

const DOSSIER_CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function fail(message: string): never {
  throw new Error(`main.ts: ${message}`);
}

function emptyDirectory(dir: string): void {
  // Delete only the contents: the directory itself may be a mount point.
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function copyEntry(): void {
  const gameDir = join(REPO_ROOT, "game");
  const shotsDir = join(REPO_ROOT, "screenshots");
  if (!existsSync(gameDir) || !statSync(gameDir).isDirectory()) {
    fail(`game/ is missing in ${REPO_ROOT}`);
  }
  if (!existsSync(join(gameDir, "index.html"))) {
    fail("game/index.html is missing — the game has no entry page");
  }
  if (!existsSync(shotsDir) || !statSync(shotsDir).isDirectory()) {
    fail(`screenshots/ is missing in ${REPO_ROOT}`);
  }
  const shots = readdirSync(shotsDir).filter((name) => !name.startsWith("."));
  if (shots.length < 3 || shots.length > 4) {
    fail(`expected 3 or 4 screenshots, found ${shots.length}`);
  }
  cpSync(gameDir, join(OUT_DIR, "game"), { recursive: true });
  cpSync(shotsDir, join(OUT_DIR, "screenshots"), { recursive: true });
}

function writeAndVerifyDossier(): number {
  const dossier = buildDossier(OUT_DIR, DOSSIER_CAPS);
  writeFileSync(join(OUT_DIR, "dossier.json"), dossier);
  // Rebuild from what is actually on disk and demand identical bytes: the
  // scorer rebuilds the dossier the same way, so any drift is caught here.
  // (buildDossier returns a Uint8Array, so compare through Buffer.)
  const rebuilt = buildDossier(OUT_DIR, DOSSIER_CAPS);
  if (!Buffer.from(dossier).equals(Buffer.from(rebuilt))) {
    fail("dossier.json does not match a rebuild from the output directory");
  }
  if (dossier.length > 1500000) {
    fail(`dossier.json is ${dossier.length} bytes, over the 1.5 MiB gate cap`);
  }
  return dossier.length;
}

function main(): void {
  mkdirSync(OUT_DIR, { recursive: true });
  emptyDirectory(OUT_DIR);
  copyEntry();
  const bytes = writeAndVerifyDossier();
  const shotCount = readdirSync(join(OUT_DIR, "screenshots")).length;
  console.log(
    `wrote ${join(OUT_DIR, "dossier.json")} (${bytes} bytes, verified) ` +
      `from game/ + ${shotCount} screenshot(s)`,
  );
}

main();
