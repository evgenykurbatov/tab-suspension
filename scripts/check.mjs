// Static checks: JS syntax of every script, and that every file a platform
// manifest or page references exists. Usage: node scripts/check.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'src');
const errors = [];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

const files = [...walk(src), ...walk(join(root, 'scripts'))];

for (const file of files.filter((f) => /\.m?js$/.test(f))) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    errors.push(`${relative(root, file)}: ${error.stderr}`);
  }
}

// Relative imports in JS and src/href in HTML must resolve.
for (const file of files.filter((f) => f.startsWith(src) && /\.(m?js|html)$/.test(f))) {
  const text = readFileSync(file, 'utf8');
  const refs = [
    ...text.matchAll(/\bfrom\s+'(\.[^']+)'/g),
    ...text.matchAll(/\b(?:src|href)="(\.?\.?\/?[\w./-]+\.(?:js|css|html|png))"/g),
  ].map((m) => m[1]);
  for (const ref of refs) {
    if (!existsSync(join(dirname(file), ref))) errors.push(`${relative(root, file)}: missing ${ref}`);
  }
}

for (const platform of readdirSync(join(root, 'platforms'))) {
  const manifestPath = join(root, 'platforms', platform, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    errors.push(`${relative(root, manifestPath)}: ${error.message}`);
    continue;
  }
  const refs = [
    manifest.background?.service_worker,
    ...(manifest.background?.scripts ?? []),
    manifest.action?.default_popup,
    manifest.options_ui?.page,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
  ].filter(Boolean);
  for (const ref of refs) {
    if (!existsSync(join(src, ref))) errors.push(`${relative(root, manifestPath)}: missing ${ref}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`OK (${files.length} files checked)`);
