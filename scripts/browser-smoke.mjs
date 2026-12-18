import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const bundle = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ headless: true, args: ['--disable-gpu', '--renderer-process-limit=1'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const errors = [];
page.on('pageerror', error => errors.push(error.stack ?? error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
await page.route('http://tour.local/**', route => {
  if (route.request().url().endsWith('/tour.js')) {
    return route.fulfill({ contentType: 'text/javascript', body: bundle });
  }
  return route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><head><script type="module">import { startTour } from "/tour.js"; window.startTour = startTour;</script></head><body></body></html>',
  });
});
const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
async function reset(markup) {
  await page.goto('http://tour.local/');
  await page.waitForFunction(() => typeof window.startTour === 'function');
  await page.evaluate(html => { document.body.innerHTML = html; }, markup);
}
async function waitStep(title) {
  await page.waitForFunction(text => document.querySelector('.ui-tour-title')?.textContent === text, title);
}
async function finished(expected) {
  assert.equal(await page.evaluate(() => window.tour.finished), expected);
  assert.equal(await page.locator('.ui-tour-overlay, .ui-tour-active-element').count(), 0);
}
try {
  await reset('<dialog id="modal"><button id="invoker">Start</button><button id="target">Target</button></dialog>');
  await page.evaluate(() => {
    document.querySelector('#modal').showModal();
    document.querySelector('#invoker').focus();
    window.tour = window.startTour([
      { selector: '#target', title: 'First', body: 'Modal step' },
      { selector: '#target', title: 'Second', body: 'Final step' },
    ], { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' });
  });
  await waitStep('First');
  assert.equal(await page.locator('#modal > .ui-tour-overlay').count(), 1);
  assert.equal(await page.locator('.ui-tour-popover').getAttribute('aria-modal'), 'true');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Skip');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Next');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await waitStep('Second');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await finished(true);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'invoker');
  console.log('PASS modal pointer, Tab wrapping and invoker restoration');

  await reset('<button id="open"><span>Open</span></button><button id="second">Next target</button>');
  await page.evaluate(args => {
    window.order = [];
    document.querySelector('#open').addEventListener('click', () => {
      window.order.push({ phase: 'bubble', index: window.tour.current(), element: window.tour.element()?.id ?? null });
    });
    window.tour = window.startTour([
      { selector: '#open', title: 'Open', body: 'Click', completion: { type: 'click' } },
      { selector: '#second', title: 'Second', body: 'Next' },
    ], args);
  }, labels);
  await waitStep('Open');
  await page.locator('#open span').click();
  await waitStep('Second');
  const order = await page.evaluate(() => window.order);
  assert.equal(order.length, 1);
  assert.equal(order[0].phase, 'bubble');
  assert.equal(order[0].index, 1);
  assert.ok(order[0].element === null || order[0].element === 'second');
  await page.evaluate(() => window.tour.stop());
  await finished(false);
  console.log('PASS delegated capture transition before application bubble handler');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await reset('<div style="height:1500px"></div><button id="target" style="width:100px">Below fold</button>');
  await page.evaluate(args => {
    window.scrollOptions = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) { window.scrollOptions.push(options); return original.call(this, options); };
    window.tour = window.startTour([{ selector: '#target', title: 'Scroll', body: 'Body' }], args);
  }, labels);
  await waitStep('Scroll');
  assert.equal(await page.evaluate(() => window.scrollOptions[0].behavior), 'auto');
  assert.ok(await page.evaluate(() => window.scrollY) > 0);
  await page.evaluate(() => { document.querySelector('#target').style.width = '230px'; });
  await page.waitForFunction(() => Number.parseFloat(document.querySelector('.ui-tour-hole').style.width) === 242);
  await page.evaluate(() => window.tour.stop());
  await finished(false);
  console.log('PASS reduced-motion scrolling and ResizeObserver target resize');

  await page.setViewportSize({ width: 320, height: 220 });
  await reset('<button id="target">Target</button>');
  await page.evaluate(args => {
    window.tour = window.startTour([{ selector: '#target', title: 'Long content', body: 'Long text '.repeat(200) }], args);
  }, labels);
  await waitStep('Long content');
  const geometry = await page.evaluate(() => {
    const pop = document.querySelector('.ui-tour-popover').getBoundingClientRect();
    const body = document.querySelector('.ui-tour-body');
    const footer = document.querySelector('.ui-tour-row').getBoundingClientRect();
    return { top: pop.top, bottom: pop.bottom, bodyHeight: body.clientHeight, bodyScroll: body.scrollHeight, footerBottom: footer.bottom };
  });
  assert.ok(geometry.top >= 0 && geometry.bottom <= 220 && geometry.bodyScroll > geometry.bodyHeight && geometry.footerBottom <= 220, JSON.stringify(geometry));
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await finished(true);
  console.log('PASS 320x220 long-body scrolling and reachable footer');

  await reset('<div id="target"><input id="control"></div><button id="after">After</button>');
  await page.evaluate(args => {
    window.tour = window.startTour([
      { selector: '#target', title: 'Type', body: 'Enter Ada', completion: { type: 'input', value: 'Ada' } },
      { selector: '#after', title: 'Completed', body: 'Done' },
    ], args);
  }, labels);
  await waitStep('Type');
  assert.equal(await page.locator('.ui-tour-popover').getAttribute('aria-modal'), null);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'control');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'after');
  await page.locator('#control').fill('Ada');
  await waitStep('Completed');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await finished(true);
  console.log('PASS non-trapping interactive input and cleanup');
  assert.deepEqual(errors, []);
  console.log('No page errors or console errors');
} finally {
  await page.close();
  await browser.close();
}
