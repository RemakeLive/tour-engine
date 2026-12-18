import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const css = await readFile('src/tour/tour.css', 'utf8');
await writeFile('src/tour/css.generated.ts', `// Generated from tour.css by scripts/build.mjs.\nexport default ${JSON.stringify(css)};\n`);
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await build({ entryPoints: ['src/index.ts'], outfile: 'dist/index.js', bundle: true, format: 'esm', target: ['es2020'] });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
await cp('src/tour/tour.css', 'dist/tour.css');
await writeFile('dist/tour.css.d.ts', 'export {};\n');
