#!/usr/bin/env node
// Render the Tank2Tank music options to WAV + mp3 for listening.
// Usage: node scripts/music/render.mjs [slug ...]
//   e.g. node scripts/music/render.mjs                 # all tracks
//        node scripts/music/render.mjs turbo-arcade    # one track
// Output: public/music-preview/<slug>.mp3 (+ docs/music/<slug>.wav if --wav)

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveWav } from './lib.mjs';
import { tracks } from './tracks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const outDir = path.join(repoRoot, 'public/music-preview');
const wavDir = path.join(repoRoot, 'docs/music');
mkdirSync(outDir, { recursive: true });
if (process.argv.includes('--wav')) mkdirSync(wavDir, { recursive: true });

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const selected = wanted.length ? tracks.filter((t) => wanted.includes(t.meta.slug)) : tracks;
if (!selected.length) {
  console.error('No matching track. Available:', tracks.map((t) => t.meta.slug).join(', '));
  process.exit(1);
}

const manifest = [];
for (const track of selected) {
  const t0 = Date.now();
  const { L, R, meta, stats } = track.render();
  const wavPath = path.join(wavDir, `${meta.slug}.wav`);
  const mp3Path = path.join(outDir, `${meta.slug}.mp3`);
  if (process.argv.includes('--wav')) {
    saveWav(wavPath, L, R);
    console.log(`wav -> ${path.relative(repoRoot, wavPath)}`);
  }
  // Save a temp wav in the preview folder? Use docs/music temp to feed ffmpeg.
  const tmpWav = path.join(repoRoot, 'docs/music', `${meta.slug}.wav`);
  if (!existsSync(path.join(repoRoot, 'docs/music'))) mkdirSync(path.join(repoRoot, 'docs/music'), { recursive: true });
  saveWav(tmpWav, L, R);
  // The user-profile ffmpeg wrapper conflicts with nix develop's LD_LIBRARY_PATH;
  // clearing it lets the wrapper's patchelf RPATH resolve its own libs.
  const ffEnv = { ...process.env };
  delete ffEnv.LD_LIBRARY_PATH;
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', tmpWav,
    '-codec:a', 'libmp3lame', '-q:a', '2',
    '-metadata', `title=${meta.title} — Tank2Tank music option`,
    '-metadata', `artist=Tank2Tank`,
    '-metadata', `album=Tank2Tank Music Options`,
    '-metadata', `comment=${meta.tagline}`,
    mp3Path,
  ], { stdio: 'inherit', env: ffEnv });
  // Remove temp wav unless --wav requested (keep docs/music out of the bundle).
  if (!process.argv.includes('--wav')) {
    rmSync(tmpWav, { force: true });
  }
  const entry = {
    slug: meta.slug,
    title: meta.title,
    tagline: meta.tagline,
    bpm: meta.bpm,
    key: meta.key,
    vibe: meta.vibe,
    loopSec: meta.loopSec,
    rmsDb: Number(stats.rmsDb.toFixed(2)),
    peakDb: Number(stats.peakDb.toFixed(2)),
    file: `${meta.slug}.mp3`,
    duration: `${Math.floor(meta.loopSec / 60)}:${String(Math.round(meta.loopSec % 60)).padStart(2, '0')}`,
  };
  manifest.push(entry);
  console.log(`rendered ${meta.slug} in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${mp3Path}`);
}

// Merge with existing manifest entries for tracks not rendered this run.
const manifestPath = path.join(outDir, 'tracks.json');
let existing = [];
try { existing = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { existing = []; }
const bySlug = new Map(existing.map((e) => [e.slug, e]));
for (const e of manifest) bySlug.set(e.slug, e);
const order = tracks.map((t) => t.meta.slug);
const merged = order.map((s) => bySlug.get(s)).filter(Boolean);
writeFileSync(manifestPath, JSON.stringify(merged, null, 2) + '\n');
console.log(`manifest -> ${path.relative(repoRoot, manifestPath)} (${merged.length} tracks)`);
