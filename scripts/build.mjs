// Assembles a loadable extension for one browser into dist/<platform>/:
// the shared sources from src/ plus the platform's manifest.
// Usage: node scripts/build.mjs <platform> [--zip]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const platform = process.argv[2];
const zip = process.argv.includes('--zip');

const manifestPath = join(root, 'platforms', platform ?? '', 'manifest.json');
if (!platform || !existsSync(manifestPath)) {
  console.error('Usage: node scripts/build.mjs <chromium|firefox> [--zip]');
  process.exit(1);
}

const outDir = join(root, 'dist', platform);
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
