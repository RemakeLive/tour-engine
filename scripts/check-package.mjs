import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tempRoot = path.join(root, '.tmp');
await mkdir(tempRoot, { recursive: true });
const scratch = await mkdtemp(path.join(tempRoot, 'package-'));
const consumer = path.join(scratch, 'consumer');
const installed = path.join(consumer, 'node_modules', '@remakelive', 'tour-engine');
await mkdir(installed, { recursive: true });
execFileSync('npm', ['pack', ...(process.argv.includes('--built') ? ['--ignore-scripts'] : []), '--pack-destination', scratch], { cwd: root, stdio: 'pipe' });
const archives = (await readdir(scratch)).filter(name => name.endsWith('.tgz'));
assert.equal(archives.length, 1, 'expected exactly one package tarball');
execFileSync('tar', ['-xzf', path.join(scratch, archives[0]), '-C', installed, '--strip-components=1']);
for (const name of ['index.js', 'index.d.ts', 'tour.css', 'tour.css.d.ts']) {
  await access(path.join(installed, 'dist', name));
}
assert.equal(await readFile(path.join(installed, 'dist', 'tour.css.d.ts'), 'utf8'), 'export {};\n');
await writeFile(path.join(consumer, 'package.json'), '{"type":"module"}\n');
await writeFile(path.join(consumer, 'index.mts'), `
import '@remakelive/tour-engine/tour.css';
import { startTour, type TourLabels } from '@remakelive/tour-engine';
const labels: TourLabels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
const results: number[] = [];
startTour([], labels, {
  onNextClick: () => results.push(1),
  onBackClick: () => results.push(2),
  onDoneClick: () => results.push(3),
  onCloseClick: () => results.push(4),
});
`);
await writeFile(path.join(consumer, 'runtime.mjs'), `
import { startTour } from '@remakelive/tour-engine';
if (typeof startTour !== 'function') throw new Error('startTour is missing');
console.log('Public ESM import passed');
`);
execFileSync(process.execPath, [path.join(consumer, 'runtime.mjs')], { cwd: consumer, stdio: 'inherit' });
execFileSync(process.execPath, [
  path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
  '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022',
  '--module', 'NodeNext', '--moduleResolution', 'NodeNext',
  '--noUncheckedSideEffectImports', path.join(consumer, 'index.mts'),
], { cwd: consumer, stdio: 'inherit' });
console.log(`Package CSS, declarations, callback types and consumer imports passed: ${scratch}`);
