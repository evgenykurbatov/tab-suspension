// Assembles a loadable extension for one browser: the shared sources from
// src/ plus the platform's manifest. Output goes to dist/<platform>/, or to
// --out <dir> (e.g. a stable install location outside the repo).
// Usage: node scripts/build.mjs <platform> [--zip] [--out <dir>]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const platform = args[0];
const zip = args.includes('--zip');
const outIndex = args.indexOf('--out');
const customOut = outIndex !== -1 ? args[outIndex + 1] : null;

const manifestPath = join(root, 'platforms', platform ?? '', 'manifest.json');
if (!platform || !existsSync(manifestPath) || (outIndex !== -1 && !customOut)) {
  console.error('Usage: node scripts/build.mjs <chromium|firefox> [--zip] [--out <dir>]');
  process.exit(1);
}

const outDir = customOut ? resolve(customOut) : join(root, 'dist', platform);

// The output folder is wiped first; refuse to wipe a folder that holds
// something other than a previous build.
if (customOut && existsSync(outDir)) {
  const entries = readdirSync(outDir);
  if (entries.length && !entries.includes('manifest.json')) {
    console.error(`Refusing to overwrite ${outDir}: it is not empty and is not an extension build.`);
    process.exit(1);
  }
}
if (outDir === root || root.startsWith(outDir + '/')) {
  console.error(`Refusing to build into ${outDir}: it contains the project.`);
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
cpSync(join(root, 'src'), outDir, { recursive: true });
cpSync(manifestPath, join(outDir, 'manifest.json'));
console.log(`Built ${outDir}`);

if (zip) {
  const { version } = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const archive = join(root, 'dist', `tab-suspension-${platform}-${version}.zip`);
  rmSync(archive, { force: true });
  execFileSync('zip', ['-qr', archive, '.'], { cwd: outDir, stdio: 'inherit' });
  console.log(`Packed ${archive}`);
}
