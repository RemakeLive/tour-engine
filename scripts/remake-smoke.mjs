import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForTourFinished } from './tour-finished.mjs';

if (!process.env.REMAKE_UI_TARBALL) throw new Error('Set REMAKE_UI_TARBALL to the Remake UI prerelease tarball');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const archive = await readFile(process.env.REMAKE_UI_TARBALL);
assert.equal(
  createHash('sha256').update(archive).digest('hex'),
  'a8cc13e6f314b97ab0fbc3fa6b59abaea98e9ed54ec6d7da1aa668c3ebdf5da3',
  'Remake UI archive checksum mismatch',
);
const archiveParent = path.dirname(path.resolve(process.env.REMAKE_UI_TARBALL));
const consumer = await mkdtemp(path.join(archiveParent, 'verified-'));
const parent = await realpath(archiveParent);
const modules = await realpath(path.join(parent, 'node_modules'));
if (!modules.startsWith(`${parent}${path.sep}`)) throw new Error('Vue node_modules must be inside the tarball parent');
const vue = await realpath(path.join(modules, 'vue'));
if (!vue.startsWith(`${modules}${path.sep}`)) throw new Error('Vue resolves outside the tarball parent');
const installed = path.join(consumer, 'node_modules', '@remakelive', 'ui');
await mkdir(installed, { recursive: true });
execFileSync('tar', ['-xzf', '-', '-C', installed, '--strip-components=1'], { input: archive });
const ui = await realpath(installed);
if (!ui.startsWith(`${await realpath(consumer)}${path.sep}`)) throw new Error('Remake UI resolves outside the fresh consumer');
assert.ok((await stat(path.join(ui, 'dist/index.js'))).isFile());
const result = await build({
  entryPoints: [path.join(root, 'scripts/remake-fixture.js')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  nodePaths: [modules],
  outdir: path.join(consumer, 'bundle'),
  logLevel: 'silent',
  plugins: [{
    name: 'isolated-consumer',
    setup(builder) {
      builder.onResolve({ filter: /^(vue|@remakelive\/ui)(\/.*)?$/ }, async args => {
        if (args.pluginData?.fromConsumer) return;
        const resolved = await builder.resolve(args.path, {
          resolveDir: consumer, kind: args.kind, pluginData: { fromConsumer: true },
        });
        if (resolved.errors.length) return resolved;
        const file = await realpath(resolved.path);
        const expected = args.path === 'vue' || args.path.startsWith('vue/') ? vue : ui;
        if (!file.startsWith(`${expected}${path.sep}`)) throw new Error(`${args.path} resolved outside its verified package`);
        return resolved;
      });
    },
  }],
});
const js = result.outputFiles.find(file => file.path.endsWith('.js'));
const css = result.outputFiles.find(file => file.path.endsWith('.css'));
if (!js || !css) throw new Error('The Vue fixture and its CSS were not bundled');
const tour = await readFile(path.join(root, 'dist/index.js'), 'utf8');
const browser = await chromium.launch({ headless: true, args: ['--disable-gpu', '--renderer-process-limit=1'] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('pageerror', error => errors.push(error.stack ?? error.message));
page.on('console', message => { if (message.type() === 'error' || message.text().includes('[Vue warn]')) errors.push(message.text()); });
await page.route('http://remake.local/**', route => {
  const name = new URL(route.request().url()).pathname;
  if (name === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(js.contents) });
  if (name === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: Buffer.from(css.contents) });
  if (name === '/tour.js') return route.fulfill({ contentType: 'text/javascript', body: tour });
  return route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><head><link rel="stylesheet" href="/fixture.css"><script type="module">import {startTour} from "/tour.js"; window.startTour=startTour;</script><script defer src="/fixture.js"></script></head><body><div id="app"></div></body></html>',
  });
});
const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
const clean = async () => {
  assert.equal(await page.locator('.ui-tour-overlay, .ui-tour-active-element').count(), 0);
};
try {
  await page.goto('http://remake.local/');
  await page.waitForFunction(() => typeof window.startTour === 'function');
  await page.getByRole('searchbox', { name: 'Search projects' }).waitFor();
  const before = await page.locator('#open-drawer').evaluate(el => {
    const style = getComputedStyle(el);
    return { height: el.getBoundingClientRect().height, background: style.backgroundColor, color: style.color, radius: style.borderRadius };
  });
  assert.equal(before.height, 26);
  await page.evaluate(args => {
    window.tour = window.startTour([
      { selector: '#search-wrapper', title: 'Search', body: 'Type a project', completion: { type: 'input', value: 'Mountain' } },
      { selector: '#open-drawer', title: 'Ready', body: 'Continue' },
    ], args);
  }, labels);
  await page.locator('.ui-tour-title', { hasText: 'Search' }).waitFor();
  assert.equal(await page.locator('.ui-tour-popover').getAttribute('aria-modal'), null);
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Mountain');
  await page.locator('.ui-tour-title', { hasText: 'Ready' }).waitFor();
  assert.equal(await page.locator('#query').innerText(), 'Mountain');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  assert.equal(await waitForTourFinished(page), true);
  await clean();
  console.log('PASS real Vue SearchInput v-model and delegated completion');

  await page.getByRole('button', { name: 'Open drawer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Project details' });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Drawer action' }).focus();
  await page.evaluate(args => {
    window.tour = window.startTour([
      { selector: '#drawer-target', title: 'Drawer step', body: 'Next inside the modal' },
      { selector: '#drawer-target', title: 'Drawer finish', body: 'Done inside the modal' },
    ], args);
  }, labels);
  await page.locator('.ui-tour-title', { hasText: 'Drawer step' }).waitFor();
  assert.equal(await dialog.locator('.ui-tour-overlay').count(), 1);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.locator('.ui-tour-title', { hasText: 'Drawer finish' }).waitFor();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  assert.equal(await waitForTourFinished(page), true);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'drawer-target');
  await clean();
  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  const after = await page.locator('#open-drawer').evaluate(el => {
    const style = getComputedStyle(el);
    return { height: el.getBoundingClientRect().height, background: style.backgroundColor, color: style.color, radius: style.borderRadius };
  });
  assert.deepEqual(after, before);
  assert.deepEqual(errors, []);
  console.log(`PASS real Button and Drawer, Next/Done, focus and unchanged compact/light styles: ${JSON.stringify(after)}`);
  console.log('No page errors, console errors or Vue warnings');
} finally {
  await page.close();
  await browser.close();
}
