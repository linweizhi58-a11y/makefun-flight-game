// Cloudridge Run — make.fun entry packaging entrypoint (Node 22, standard library only).
// Copies game/ and screenshots/ into the target output directory and emits a canonical dossier.json
// using the official vendored makefun-game library.

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const OUTPUT_DIR = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const GATE_CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function syncDirectory(src: string, dest: string): void {
  if (existsSync(dest)) {
    rmSync(dest, { recursive: true, force: true });
  }
  mkdirSync(dest, { recursive: true });
  if (existsSync(src)) {
    cpSync(src, dest, { recursive: true });
  }
}

function packageEntry(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  syncDirectory(join(REPO_ROOT, 'game'), join(OUTPUT_DIR, 'game'));
  syncDirectory(join(REPO_ROOT, 'screenshots'), join(OUTPUT_DIR, 'screenshots'));

  const dossierBytes = buildDossier(OUTPUT_DIR, GATE_CAPS);
  writeFileSync(join(OUTPUT_DIR, 'dossier.json'), dossierBytes);
}

try {
  packageEntry();
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`[Cloudridge Run] dossier rejected (${err.limit ?? 'rule'}): ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
