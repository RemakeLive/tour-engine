import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { waitForTourFinished } from './tour-finished.mjs';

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
  assert.equal(await waitForTourFinished(page), expected);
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

  for (const mode of ['dialog', 'alertdialog', 'display-none', 'visibility-hidden', 'nonmodal', 'native-modal']) {
    await reset('<button id="invoker">Start</button><button id="target">Target</button>');
    await page.evaluate(args => {
      document.querySelector('#invoker').focus();
      window.tour = window.startTour([{ selector: '#target', title: 'Focus restoration', body: 'Body' }], args);
    }, labels);
    await waitStep('Focus restoration');
    await page.evaluate(mode => {
      const native = mode === 'nonmodal' || mode === 'native-modal';
      const dialog = document.createElement(native ? 'dialog' : 'div');
      if (!native) {
        dialog.setAttribute('role', mode === 'alertdialog' ? 'alertdialog' : 'dialog');
        dialog.setAttribute('aria-modal', 'true');
      }
      if (mode === 'display-none') dialog.style.display = 'none';
      if (mode === 'visibility-hidden') dialog.style.visibility = 'hidden';
      dialog.innerHTML = '<button id="modal-button">Modal</button>';
      document.body.append(dialog);
      if (mode === 'nonmodal') dialog.show();
      if (mode === 'native-modal') dialog.showModal();
      if (mode === 'dialog' || mode === 'alertdialog') dialog.querySelector('button').focus();
    }, mode);
    await page.evaluate(() => window.tour.stop());
    await finished(false);
    const expected = ['dialog', 'alertdialog', 'native-modal'].includes(mode) ? 'modal-button' : 'invoker';
    assert.equal(await page.evaluate(() => document.activeElement?.id), expected, mode);
  }
  console.log('PASS interrupting ARIA/native modals, CSS-hidden modals and nonmodal dialog focus');

  for (const mode of ['visible', 'visible-no-api', 'display-none', 'visibility-hidden', 'hidden', 'inert', 'aria-hidden', 'closed']) {
    await reset('<button id="invoker">Start</button><button id="target">Target</button>');
    await page.evaluate(args => {
      document.querySelector('#invoker').focus();
      window.tour = window.startTour([{ selector: '#target', title: 'Shadow interruption', body: 'Body' }], args);
    }, labels);
    await waitStep('Shadow interruption');
    await page.evaluate(mode => {
      const host = document.createElement('div');
      document.body.append(host);
      const outer = host.attachShadow({ mode: 'open' });
      outer.innerHTML = mode === 'closed'
        ? '<dialog id="wrapper"><div id="nested"></div></dialog>'
        : '<div id="wrapper"><div id="nested"></div></div>';
      const wrapper = outer.querySelector('#wrapper');
      if (mode === 'display-none') wrapper.style.display = 'none';
      if (mode === 'visibility-hidden') wrapper.style.visibility = 'hidden';
      if (mode === 'hidden' || mode === 'inert') wrapper.setAttribute(mode, '');
      if (mode === 'aria-hidden') wrapper.setAttribute('aria-hidden', 'true');
      window.innerRoot = outer.querySelector('#nested').attachShadow({ mode: 'open' });
      window.innerRoot.innerHTML = '<div role="dialog" aria-modal="true"><button id="modal-button">Modal</button></div>';
      const dialog = window.innerRoot.querySelector('[role="dialog"]');
      if (mode !== 'visible') Object.defineProperty(dialog, 'checkVisibility', { value: undefined });
      if (mode === 'visible' || mode === 'visible-no-api') dialog.querySelector('button').focus();
    }, mode);
    if (mode === 'visible' || mode === 'visible-no-api') {
      assert.equal(await page.evaluate(() => window.innerRoot.activeElement?.id), 'modal-button', mode);
    }
    await page.evaluate(() => window.tour.stop());
    await finished(false);
    if (mode === 'visible' || mode === 'visible-no-api') {
      assert.equal(await page.evaluate(() => window.innerRoot.activeElement?.id), 'modal-button', mode);
    } else {
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'invoker', mode);
    }
  }
  console.log('PASS nested shadow modal interruptions and hidden ancestors without checkVisibility');

  for (const mode of ['nested', 'slotted']) {
    await reset('<div id="host"></div><button id="target">Target</button>');
    await page.evaluate(({ args, mode }) => {
      const host = document.querySelector('#host');
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = mode === 'nested'
        ? '<div role="dialog" aria-modal="true"><div id="nested"></div></div>'
        : '<div role="dialog" aria-modal="true"><slot></slot></div>';
      const invoker = document.createElement('button');
      invoker.id = 'invoker';
      if (mode === 'nested') {
        window.innerRoot = root.querySelector('#nested').attachShadow({ mode: 'open' });
        window.innerRoot.append(invoker);
      } else {
        host.append(invoker);
      }
      invoker.focus();
      window.tour = window.startTour([{ selector: '#target', title: 'Shadow host', body: 'Body' }], args);
    }, { args: labels, mode });
    await waitStep('Shadow host');
    await page.evaluate(() => window.tour.stop());
    await finished(false);
    const active = await page.evaluate(mode => mode === 'nested' ? window.innerRoot.activeElement?.id : document.activeElement?.id, mode);
    assert.equal(active, 'invoker', mode);
  }
  console.log('PASS restoration to invokers in nested and slotted modal hosts');

  await reset('<button tabindex="1">Outside priority</button><button id="target">Target</button>');
  await page.evaluate(args => {
    window.tour = window.startTour([{
      selector: '#target',
      title: 'Tab priority',
      body: 'Body',
      bodyHtml: '<button>Ordinary</button><button tabindex="2">Priority</button><button tabindex="-1">Excluded</button>',
    }], args);
  }, labels);
  await waitStep('Tab priority');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Priority');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Done');
  await page.evaluate(() => window.tour.stop());
  await finished(false);

  await reset('<div id="target"><input id="negative" tabindex="-1"></div>');
  await page.evaluate(args => {
    window.tour = window.startTour([{
      selector: '#target', title: 'Negative tabindex', body: 'Type', completion: { type: 'input' },
    }], args);
  }, labels);
  await waitStep('Negative tabindex');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'negative');
  await page.evaluate(() => window.tour.stop());
  await finished(false);
  console.log('PASS positive tab order and programmatic negative-tabindex focus');

  for (const target of ['direct', 'wrapper']) {
    await reset('<div id="target"><input id="file" type="file"></div><button id="next">Next target</button>');
    await page.evaluate(({ args, target }) => {
      window.tour = window.startTour([
        {
          selector: target === 'direct' ? '#file' : '#target',
          title: 'Choose file',
          body: 'Select a file',
          completion: { type: 'input' },
        },
        { selector: '#next', title: 'File chosen', body: 'Continue' },
      ], args);
    }, { args: labels, target });
    await waitStep('Choose file');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'file');
    await page.locator('#file').setInputFiles({
      name: 'example.txt', mimeType: 'text/plain', buffer: Buffer.from('example'),
    });
    await waitStep('File chosen');
    assert.equal(await page.locator('#file').evaluate(control => control.files.length), 1);
    await page.evaluate(() => window.tour.stop());
    await finished(false);
  }
  await reset('<input id="file" type="file">');
  await page.evaluate(args => {
    window.demoErrors = [];
    window.demoInputs = 0;
    document.querySelector('#file').addEventListener('input', () => { window.demoInputs += 1; });
    window.tour = window.startTour([{
      selector: '#file',
      title: 'File demo',
      body: 'No assignment',
      perform: { type: 'input', value: 'not-a-file' },
      performDelayMs: 0,
    }], args, {
      onError: error => window.demoErrors.push(String(error)),
      onStep: () => setTimeout(() => { window.demoFinished = true; }, 0),
    });
  }, labels);
  await page.waitForFunction(() => window.demoFinished === true);
  assert.equal(await page.locator('#file').inputValue(), '');
  assert.equal(await page.evaluate(() => window.demoInputs), 0);
  assert.deepEqual(await page.evaluate(() => window.demoErrors), []);
  await page.evaluate(() => window.tour.stop());
  await finished(false);
  console.log('PASS direct and wrapped file completion and safe file demonstration');

  await reset('<input id="target"><button id="outside">Outside</button>');
  await page.evaluate(args => {
    window.tour = window.startTour([{
      selector: '#target',
      title: 'Focus demo',
      body: 'Target receives focus',
      perform: { type: 'focus' },
      performDelayMs: 0,
    }], args);
  }, labels);
  await waitStep('Focus demo');
  await page.waitForFunction(() => document.activeElement?.id === 'target');
  assert.equal(await page.locator('.ui-tour-popover').getAttribute('aria-modal'), null);
  assert.equal(await page.locator('.ui-tour-overlay').evaluate(node => node.style.pointerEvents), 'none');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'outside');
  await page.locator('#outside').click();
  await page.evaluate(() => window.tour.stop());
  await finished(false);
  console.log('PASS nonmodal focus demonstration, Tab and pointer access');

  for (const action of ['stop', 'jump']) {
    await reset('<button id="target">Target</button>');
    await page.evaluate(({ args, action }) => {
      const target = document.querySelector('#target');
      const addListener = target.addEventListener.bind(target);
      const scheduleTimeout = window.setTimeout.bind(window);
      const scheduleInterval = window.setInterval.bind(window);
      window.effects = { listeners: 0, timers: 0, intervals: 0, steps: [] };
      target.addEventListener = (type, listener, options) => {
        if (type === 'click') window.effects.listeners += 1;
        return addListener(type, listener, options);
      };
      window.setTimeout = (callback, delay, ...parameters) => {
        if (delay === 137) window.effects.timers += 1;
        return scheduleTimeout(callback, delay, ...parameters);
      };
      window.setInterval = (callback, delay, ...parameters) => {
        if (delay === 100) window.effects.intervals += 1;
        return scheduleInterval(callback, delay, ...parameters);
      };
      customElements.define('x-tour-reentry', class extends HTMLElement {
        connectedCallback() {
          if (action === 'stop') window.tour.stop();
          else window.tour.moveTo(1);
        }
      });
      window.tour = window.startTour([
        {
          selector: '#target',
          title: 'Old step',
          body: 'Trusted content',
          bodyHtml: '<x-tour-reentry></x-tour-reentry>',
          completion: { type: 'click' },
          advanceWhen: () => false,
          perform: { type: 'click' },
          performDelayMs: 137,
        },
        { selector: '#target', title: 'After reentry', body: 'Current step' },
      ], args, { autoStart: false, onStep: index => window.effects.steps.push(index) });
      window.tour.moveTo(0);
    }, { args: labels, action });
    if (action === 'stop') {
      await finished(false);
      assert.deepEqual(await page.evaluate(() => window.effects), {
        listeners: 0, timers: 0, intervals: 0, steps: [],
      });
    } else {
      await waitStep('After reentry');
      assert.equal(await page.locator('.ui-tour-title').count(), 1);
      assert.deepEqual(await page.evaluate(() => window.effects), {
        listeners: 0, timers: 0, intervals: 0, steps: [1],
      });
      await page.evaluate(() => window.tour.stop());
      await finished(false);
    }
  }
  console.log('PASS trusted custom-element stop and jump without stale artifacts');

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
  await reset('<style>html { scroll-behavior: smooth }</style><div style="height:1500px"></div><button id="target" style="width:100px">Below fold</button>');
  await page.evaluate(args => {
    window.scrollOptions = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) { window.scrollOptions.push(options); return original.call(this, options); };
    window.tour = window.startTour([{ selector: '#target', title: 'Scroll', body: 'Body' }], args);
  }, labels);
  await waitStep('Scroll');
  assert.equal(await page.evaluate(() => window.scrollOptions[0].behavior), 'instant');
  assert.ok(await page.evaluate(() => window.scrollY) > 0);
  await page.evaluate(() => { document.querySelector('#target').style.width = '230px'; });
  await page.waitForFunction(() => Number.parseFloat(document.querySelector('.ui-tour-hole').style.width) === 242);
  await page.evaluate(() => window.tour.stop());
  await finished(false);
  console.log('PASS reduced-motion scrolling and ResizeObserver target resize');

  await page.setViewportSize({ width: 320, height: 220 });
  await reset('<button id="target">Target</button>');
  const longTitle = 'Long title '.repeat(15);
  await page.evaluate(({ args, title }) => {
    window.tour = window.startTour([{ selector: '#target', title, body: 'Long text '.repeat(200) }], args);
  }, { args: labels, title: longTitle });
  await waitStep(longTitle);
  const geometry = await page.evaluate(() => {
    const pop = document.querySelector('.ui-tour-popover').getBoundingClientRect();
    const body = document.querySelector('.ui-tour-body');
    return { top: pop.top, bottom: pop.bottom, bodyHeight: body.clientHeight, bodyScroll: body.scrollHeight };
  });
  assert.ok(geometry.top >= 0 && geometry.bottom <= 220 && geometry.bodyHeight > 0
    && geometry.bodyScroll > geometry.bodyHeight, JSON.stringify(geometry));
  const done = page.getByRole('button', { name: 'Done', exact: true });
  await done.scrollIntoViewIfNeeded();
  const doneBox = await done.boundingBox();
  assert.ok(doneBox && doneBox.y >= 0 && doneBox.y + doneBox.height <= 220);
  await done.click();
  await finished(true);
  console.log('PASS 320x220 long title, nonzero body and reachable footer');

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
