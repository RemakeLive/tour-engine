import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { TourCompletion, TourStep } from '../src/index.js';
import { startTour } from './support/tour.js';
import { expectElement } from './support/dom.js';

const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
const step: TourStep = { selector: '#target', title: 'First', body: 'Body' };
const second: TourStep = { ...step, title: 'Second' };
const flush = () => vi.advanceTimersByTimeAsync(0);
function element(selector: string): HTMLElement {
  return expectElement(document, selector, HTMLElement);
}
function button(label: string): HTMLButtonElement {
  const result = [...document.querySelectorAll<HTMLButtonElement>('.ui-tour-popover button')].find(item => item.textContent === label);
  if (!result) throw new Error(`Missing button: ${label}`);
  return result;
}
function key(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  window.dispatchEvent(event);
  return event;
}
function deferred() {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<button id="invoker">Start</button><div id="target"><input id="field" /></div>';
});

describe('delegated completion', () => {
  test.each([
    { type: 'input', markup: '<input id="control">', wrong: 'no', right: 'yes', event: 'input', completion: { type: 'input', value: 'yes' } },
    { type: 'select', markup: '<select id="control"><option value="no">No</option><option value="yes">Yes</option></select>', wrong: 'no', right: 'yes', event: 'change', completion: { type: 'select', value: 'yes' } },
  ] as const)('$type on a wrapper matches the event control, not its parent', async ({ markup, wrong, right, event, completion }) => {
    element('#target').innerHTML = markup;
    const control = element('#control');
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) throw new Error('Expected a form control');
    const tour = startTour([{ ...step, completion }, second], labels);
    await flush();
    expect(document.activeElement).toBe(control);
    control.value = wrong;
    control.dispatchEvent(new Event(event, { bubbles: true }));
    expect(tour.current()).toBe(0);
    control.value = right;
    control.dispatchEvent(new Event(event, { bubbles: true }));
    await flush();
    expect(tour.current()).toBe(1);
  });

  test.each(['checkbox', 'radio'])('check accepts only a matching %s and rejects text controls', async type => {
    element('#target').innerHTML = `<input id="text"><input id="check" type="${type}">`;
    const text = expectElement(document, '#text', HTMLInputElement);
    const check = expectElement(document, '#check', HTMLInputElement);
    const tour = startTour([{ ...step, completion: { type: 'check', checked: true } }, second], labels);
    await flush();
    expect(document.activeElement).toBe(check);
    text.dispatchEvent(new Event('change', { bubbles: true }));
    check.dispatchEvent(new Event('change', { bubbles: true }));
    expect(tour.current()).toBe(0);
    check.checked = true;
    check.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(tour.current()).toBe(1);
  });

  test.each([
    { markup: '<input id="control">', completion: { type: 'input' }, event: 'input' },
    { markup: '<select id="control"><option>One</option></select>', completion: { type: 'select' }, event: 'change' },
    { markup: '<input id="control" type="checkbox">', completion: { type: 'check' }, event: 'change' },
    { markup: '<button id="control"><span id="inner">Child</span></button>', completion: { type: 'click' }, event: 'click' },
  ] satisfies { markup: string; completion: TourCompletion; event: string }[])('omitted values advance on the matching event: $completion.type', async ({ markup, completion, event }) => {
    element('#target').innerHTML = markup;
    const tour = startTour([{ ...step, completion }, second], labels);
    await flush();
    element('#inner, #control').dispatchEvent(new Event(event, { bubbles: true }));
    await flush();
    expect(tour.current()).toBe(1);
  });

  test('the overlay is not a completion target even when the body is highlighted', async () => {
    const tour = startTour([{ ...step, selector: 'body', completion: { type: 'click' } }, second], labels, { closeOnOverlayClick: false });
    await flush();
    element('.ui-tour-overlay').click();
    expect(tour.current()).toBe(0);
    element('#target').click();
    await flush();
    expect(tour.current()).toBe(1);
  });
  test('the public next method can advance a rendered interactive step', async () => {
    const tour = startTour([{ ...step, completion: { type: 'input' } }, second], labels);
    await flush();
    tour.next();
    await flush();
    expect(tour.current()).toBe(1);
    expect(element('.ui-tour-title').textContent).toBe('Second');
  });
});

describe('lifecycle and cancellation', () => {
  test.each(['stop', 'skip', 'escape'] as const)('%s settles false once and invalidates all handle methods', async action => {
    const finish = vi.fn();
    const tour = startTour([step, second], labels, { onFinish: finish });
    await flush();
    const stale = button('Next');
    if (action === 'stop') tour.stop();
    if (action === 'skip') button('Skip').click();
    if (action === 'escape') key('Escape');
    const current = tour.current();
    tour.stop();
    tour.next();
    tour.back();
    tour.moveTo(1);
    tour.refresh();
    stale.click();
    await flush();
    expect(tour.current()).toBe(current);
    expect(tour.element()).toBeNull();
    expect(tour.active()).toBe(false);
    await expect(tour.finished).resolves.toBe(false);
    expect(finish).toHaveBeenCalledExactlyOnceWith(false);
  });

  test('empty tours complete even with autoStart false', async () => {
    const finish = vi.fn();
    const tour = startTour([], labels, { autoStart: false, onFinish: finish });
    await expect(tour.finished).resolves.toBe(true);
    expect(tour.element()).toBeNull();
    expect(finish).toHaveBeenCalledExactlyOnceWith(true);
  });

  test('idle and recovery ignore keys, stale buttons and next/back until a valid jump', async () => {
    const missing = vi.fn(() => false);
    const tour = startTour([step, { ...second, selector: '#missing', timeoutMs: 0 }, step], labels, { autoStart: false, onTargetMissing: missing });
    tour.next();
    tour.back();
    key('Escape');
    expect(tour.active()).toBe(true);
    tour.moveTo(0);
    await flush();
    const oldNext = button('Next');
    tour.moveTo(1);
    expect(tour.element()).toBeNull();
    await flush();
    oldNext.click();
    key('Escape');
    key('ArrowRight');
    tour.next();
    tour.back();
    expect(tour.active()).toBe(true);
    expect(tour.current()).toBe(1);
    expect(tour.element()).toBeNull();
    expect(document.querySelector('.ui-tour-overlay')?.getAttribute('style')).toContain('visibility: hidden');
    tour.moveTo(2);
    await flush();
    expect(tour.element()).toBe(element('#target'));
    oldNext.click();
    expect(tour.current()).toBe(2);
    expect(missing).toHaveBeenCalledOnce();
  });

  test('latest valid jump wins during navigation, preparation and polling; late rejections are ignored', async () => {
    const wait = deferred();
    const onError = vi.fn();
    const tour = startTour([
      { ...step, navigate: () => wait.promise },
      { ...step, selector: '#missing' },
      { ...step, title: 'Last' },
    ], labels, { onError });
    tour.moveTo(Number.NaN);
    tour.moveTo(1.5);
    tour.moveTo(99);
    expect(tour.current()).toBe(0);
    tour.moveTo(1);
    await flush();
    expect(tour.current()).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    tour.moveTo(2);
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(element('.ui-tour-title').textContent).toBe('Last');
    wait.reject(new Error('stale'));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(tour.active()).toBe(true);
  });

  test('stop cancels polling timer and stale prepare rejections without leaving timers', async () => {
    const prepare = deferred();
    const onError = vi.fn();
    const tour = startTour([{ ...step, prepare: () => prepare.promise }, { ...step, selector: '#missing' }], labels, { onError });
    await flush();
    tour.moveTo(1);
    await flush();
    expect(vi.getTimerCount()).toBe(1);
    tour.stop();
    expect(vi.getTimerCount()).toBe(0);
    prepare.reject(new Error('late'));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    await expect(tour.finished).resolves.toBe(false);
  });

  test('reentrant onStep and missing callbacks may move without stale effects', async () => {
    const tour = startTour([{ ...step, selector: '#missing', timeoutMs: 0 }, second, { ...step, title: 'Third' }], labels, {
      autoStart: false,
      onTargetMissing: () => {
        tour.moveTo(1);
        return false;
      },
      onStep: index => { if (index === 1) tour.moveTo(2); },
    });
    tour.moveTo(0);
    await flush();
    expect(tour.current()).toBe(2);
    expect(element('.ui-tour-title').textContent).toBe('Third');
  });

  test('new starts stop the previous one without clobbering a reentrant start', async () => {
    let third: ReturnType<typeof startTour> | undefined;
    const first = startTour([step], labels, { onFinish: () => { third = startTour([second], labels); } });
    await flush();
    const interrupted = startTour([step], labels);
    await flush();
    await expect(first.finished).resolves.toBe(false);
    await expect(interrupted.finished).resolves.toBe(false);
    expect(third?.active()).toBe(true);
    expect(document.querySelectorAll('.ui-tour-overlay')).toHaveLength(1);
    expect(element('.ui-tour-title').textContent).toBe('Second');
  });

  test.each([undefined, true] as const)('missing callback %s skips through the final missing step', async result => {
    const tour = startTour([{ ...step, selector: '#missing', timeoutMs: 0 }], labels, { onTargetMissing: () => result });
    await flush();
    await expect(tour.finished).resolves.toBe(true);
  });
  test('missing stop and backward skip before first step settle false', async () => {
    const missing = startTour([{ ...step, selector: '#missing', onMissing: 'stop', timeoutMs: 0 }], labels);
    await flush();
    await expect(missing.finished).resolves.toBe(false);
    const backward = startTour([{ ...step, selector: '#missing', timeoutMs: 0 }, second], labels, { autoStart: false });
    backward.moveTo(1);
    await flush();
    backward.back();
    await flush();
    await expect(backward.finished).resolves.toBe(false);
  });
  test.each(['missing', 'progress', 'navigate', 'prepare', 'step'] as const)('%s error reports and cleans up even when host callbacks throw', async source => {
    const error = new Error(source);
    const onError = vi.fn(() => { throw new Error('report'); });
    const onFinish = vi.fn(() => { throw new Error('finish'); });
    const failing: TourStep = {
      ...step, selector: source === 'missing' ? '#missing' : '#target', timeoutMs: 0,
      navigate: source === 'navigate' ? () => { throw error; } : undefined,
      prepare: source === 'prepare' ? () => Promise.reject(error) : undefined,
    };
    const tour = startTour([failing], labels, {
      onError, onFinish,
      onTargetMissing: source === 'missing' ? () => { throw error; } : undefined,
      formatProgress: source === 'progress' ? () => { throw error; } : undefined,
      onStep: source === 'step' ? () => { throw error; } : undefined,
    });
    await flush();
    await expect(tour.finished).resolves.toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(false);
    expect(tour.element()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('controlled navigation', () => {
  test('buttons, interaction, overlay and Escape delegate without moving', async () => {
    const next = vi.fn();
    const back = vi.fn();
    const done = vi.fn();
    const close = vi.fn();
    const tour = startTour([step, second], labels, { controlled: true, onNextClick: next, onBackClick: back, onDoneClick: done, onCloseClick: close });
    await flush();
    expect(document.querySelectorAll('.ui-tour-row button')).toHaveLength(2);
    button('Next').click();
    expect(next).toHaveBeenCalledOnce();
    expect(tour.current()).toBe(0);
    tour.moveTo(1);
    await flush();
    button('Back').click();
    button('Done').click();
    expect(back).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
    expect(tour.current()).toBe(1);
    element('.ui-tour-overlay').click();
    key('Escape');
    expect(close).toHaveBeenCalledTimes(2);
    const interactive = startTour([{ ...step, completion: { type: 'input' } }, second], labels, { controlled: true, onNextClick: next });
    await flush();
    element('#field').dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(next).toHaveBeenCalledTimes(2);
    expect(interactive.current()).toBe(0);
  });

  test('done falls back to next and close falls back to stop', async () => {
    const next = vi.fn();
    const tour = startTour([step], labels, { controlled: true, onNextClick: next });
    await flush();
    button('Done').click();
    expect(next).toHaveBeenCalledOnce();
    key('Escape');
    await expect(tour.finished).resolves.toBe(false);
  });
  test.each(['throw', 'reject'] as const)('callback %s reports once and stops', async mode => {
    const error = new Error(mode);
    const onError = vi.fn();
    const tour = startTour([step], labels, { controlled: true, onError, onDoneClick: () => {
      if (mode === 'throw') throw error;
      return Promise.reject(error);
    } });
    await flush();
    button('Done').click();
    await flush();
    await expect(tour.finished).resolves.toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });
  test('late callback rejection does not affect the new step', async () => {
    const pending = deferred();
    const onError = vi.fn();
    const tour = startTour([step, second], labels, { controlled: true, onError, onNextClick: () => pending.promise });
    await flush();
    button('Next').click();
    tour.moveTo(1);
    await flush();
    pending.reject(new Error('late'));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(tour.active()).toBe(true);
  });
  test.each(['next', 'back', 'close'] as const)('rejected %s callback ends the active tour', async kind => {
    const error = new Error(kind);
    const onError = vi.fn();
    const reject = () => Promise.reject(error);
    const tour = startTour([step, second], labels, {
      controlled: true, onError,
      onNextClick: kind === 'next' ? reject : undefined,
      onBackClick: kind === 'back' ? reject : undefined,
      onCloseClick: kind === 'close' ? reject : undefined,
    });
    await flush();
    if (kind === 'back') {
      tour.moveTo(1);
      await flush();
      button('Back').click();
    }
    else if (kind === 'next') button('Next').click();
    else key('Escape');
    await flush();
    await expect(tour.finished).resolves.toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });
});

describe('focus, content and styles', () => {
  test.each(['done', 'stop', 'skip', 'escape', 'error'] as const)('restores the real invoker on %s but not between steps', async exit => {
    const invoker = element('#invoker');
    invoker.focus();
    const tour = startTour([step, second], labels, { onError: () => {} });
    await flush();
    expect(document.activeElement).not.toBe(invoker);
    tour.moveTo(1);
    await flush();
    expect(document.activeElement).not.toBe(invoker);
    if (exit === 'done') button('Done').click();
    if (exit === 'stop') tour.stop();
    if (exit === 'skip') button('Skip').click();
    if (exit === 'escape') key('Escape');
    if (exit === 'error') {
      const broken = startTour([{ ...step, prepare: () => { throw new Error('broken'); } }], labels, { onError: () => {} });
      await flush();
      await broken.finished;
    }
    expect(document.activeElement).toBe(invoker);
  });

  test.each(['dialog', 'alertdialog'])('preserves focus in an interrupting %s modal', async role => {
    const invoker = element('#invoker');
    invoker.focus();
    const tour = startTour([step], labels);
    await flush();
    document.body.insertAdjacentHTML('beforeend', `<div role="${role}" aria-modal="true"><button id="modal-button">Modal</button></div>`);
    const modalButton = element('#modal-button');
    modalButton.focus();
    tour.stop();
    expect(document.activeElement).toBe(modalButton);
    await expect(tour.finished).resolves.toBe(false);
  });

  test('restores the invoker inside the same modal host', async () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="host" role="dialog" aria-modal="true"></div>');
    const invoker = element('#invoker');
    element('#host').append(invoker, element('#target'));
    invoker.focus();
    const tour = startTour([step], labels);
    await flush();
    tour.stop();
    expect(document.activeElement).toBe(invoker);
    await expect(tour.finished).resolves.toBe(false);
  });

  test.each([
    '<div hidden><div role="dialog" aria-modal="true"></div></div>',
    '<div inert><div role="dialog" aria-modal="true"></div></div>',
    '<div aria-hidden="true"><div role="dialog" aria-modal="true"></div></div>',
    '<dialog><div role="dialog" aria-modal="true"></div></dialog>',
    '<div style="display:none"><div role="dialog" aria-modal="true"></div></div>',
    '<div style="visibility:hidden"><div role="dialog" aria-modal="true"></div></div>',
  ])('restores the invoker when the modal is hidden: %s', async markup => {
    const invoker = element('#invoker');
    invoker.focus();
    const tour = startTour([step], labels);
    await flush();
    document.body.insertAdjacentHTML('beforeend', markup);
    tour.stop();
    expect(document.activeElement).toBe(invoker);
    await expect(tour.finished).resolves.toBe(false);
  });

  test('restores focus and settles when the modal selector is unsupported', async () => {
    const invoker = element('#invoker');
    invoker.focus();
    const tour = startTour([step], labels);
    await flush();
    document.body.insertAdjacentHTML('beforeend', '<dialog id="other-dialog" open></dialog>');
    const dialog = element('#other-dialog');
    const css = CSS;
    vi.spyOn(css, 'supports').mockReturnValue(true);
    vi.stubGlobal('CSS', css);
    const matches = vi.spyOn(dialog, 'matches').mockImplementation(selector => {
      if (selector === ':modal') throw new DOMException('Unsupported selector', 'SyntaxError');
      return Element.prototype.matches.call(dialog, selector);
    });
    tour.stop();
    expect(matches).toHaveBeenCalledWith(':modal');
    expect(document.activeElement).toBe(invoker);
    await expect(tour.finished).resolves.toBe(false);
  });

  test('does not query the modal selector when CSS reports it unsupported', async () => {
    const invoker = element('#invoker');
    invoker.focus();
    const tour = startTour([step], labels);
    await flush();
    document.body.insertAdjacentHTML('beforeend', '<dialog id="other-dialog" open></dialog>');
    const matches = vi.spyOn(element('#other-dialog'), 'matches');
    const css = CSS;
    vi.spyOn(css, 'supports').mockReturnValue(false);
    vi.stubGlobal('CSS', css);
    tour.stop();
    expect(matches).not.toHaveBeenCalledWith(':modal');
    expect(document.activeElement).toBe(invoker);
    await expect(tour.finished).resolves.toBe(false);
  });

  test('missing targets restore the invoker, but a disconnected invoker is not focused', async () => {
    const invoker = element('#invoker');
    invoker.focus();
    const missing = startTour([{ ...step, selector: '#missing', timeoutMs: 0 }], labels);
    await flush();
    await missing.finished;
    expect(document.activeElement).toBe(invoker);
    const tour = startTour([step], labels);
    await flush();
    const focus = vi.spyOn(invoker, 'focus');
    invoker.remove();
    tour.stop();
    expect(focus).not.toHaveBeenCalled();
  });
  test('does not restore focus to an invoker that becomes disabled', async () => {
    const invoker = expectElement(document, '#invoker', HTMLButtonElement);
    invoker.focus();
    const tour = startTour([step], labels);
    await flush();
    const focus = vi.spyOn(invoker, 'focus');
    invoker.disabled = true;
    tour.stop();
    expect(focus).not.toHaveBeenCalled();
  });

  test('blocking popovers label and describe modal dialogs and trap Tab even with keyboard disabled', async () => {
    const tour = startTour([{ ...step, bodyHtml: '<a href="#inside">Inside</a>' }], labels, { keyboard: false, showClose: true });
    await flush();
    const pop = element('.ui-tour-popover');
    expect(pop.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(pop.getAttribute('aria-labelledby')!)?.textContent).toBe('First');
    expect(document.getElementById(pop.getAttribute('aria-describedby')!)?.textContent).toBe('Inside');
    const controls = [...pop.querySelectorAll<HTMLElement>('button:not(:disabled), a')];
    controls[0].focus();
    expect(key('Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(controls.at(-1));
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(controls[0]);
    expect(key('Escape').defaultPrevented).toBe(false);
    expect(tour.active()).toBe(true);
  });

  test('modal with no focusables holds focus while interactive and focus none/target never trap', async () => {
    const modal = startTour([step], labels, { controlled: true, showBack: false, showNext: false });
    await flush();
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(element('.ui-tour-popover'));
    modal.stop();
    const cases: Partial<TourStep>[] = [{ completion: { type: 'input' } }, { focus: 'none' }, { focus: 'target' }];
    for (const extra of cases) {
      const tour = startTour([{ ...step, ...extra }], labels);
      await flush();
      expect(element('.ui-tour-popover').hasAttribute('aria-modal')).toBe(false);
      expect(element('.ui-tour-overlay').style.pointerEvents).toBe('none');
      expect(element('.ui-tour-popover').style.pointerEvents).toBe('auto');
      if (extra.focus) expect(button('Done').disabled).toBe(false);
      expect(key('Tab').defaultPrevented).toBe(false);
      tour.stop();
    }
  });
  test('text remains literal while explicitly trusted HTML is rendered', async () => {
    const tour = startTour([{ ...step, title: '<b>Title</b>', body: '<img src=x>', bodyHtml: '<em>Trusted</em>' }], labels);
    await flush();
    expect(element('.ui-tour-title').textContent).toBe('<b>Title</b>');
    expect(document.querySelector('.ui-tour-title b')).toBeNull();
    expect(element('.ui-tour-body em').textContent).toBe('Trusted');
    tour.stop();
    startTour([{ ...step, body: '<img src=x>' }], labels);
    await flush();
    expect(element('.ui-tour-body').textContent).toBe('<img src=x>');
    expect(document.querySelector('.ui-tour-body img')).toBeNull();
  });
  test('nonce belongs to the first injected stylesheet and external CSS injects none', async () => {
    const external = startTour([step], labels, { injectStyles: false, nonce: 'ignored' });
    expect(document.querySelector('#tour-engine-styles')).toBeNull();
    external.stop();
    const first = startTour([step], labels, { nonce: 'first' });
    const style = expectElement(document, '#tour-engine-styles', HTMLStyleElement);
    expect(style.nonce).toBe('first');
    const secondTour = startTour([step], labels, { nonce: 'second' });
    expect(document.querySelectorAll('#tour-engine-styles')).toHaveLength(1);
    expect(style.nonce).toBe('first');
    first.stop();
    secondTour.stop();
  });
  test('reduced-motion preference controls scrolling and explicit options override it', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const a = startTour([step], labels);
    await flush();
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'instant' });
    a.stop();
    const b = startTour([step], labels, { smoothScroll: true });
    await flush();
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'smooth' });
    b.stop();
    const c = startTour([step], labels, { smoothScroll: false });
    await flush();
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'instant' });
    c.stop();
    vi.unstubAllGlobals();
  });
});

describe('readiness and demonstrations', () => {
  test.each(['selector', 'predicate'] as const)('waitFor %s waits without rerunning preparation', async kind => {
    let ready = false;
    const prepare = vi.fn();
    const tour = startTour([{ ...step, prepare, waitFor: kind === 'selector' ? '#ready' : () => ready }], labels);
    await flush();
    expect(tour.element()).toBeNull();
    ready = true;
    document.body.insertAdjacentHTML('beforeend', '<div id="ready"></div>');
    await vi.advanceTimersByTimeAsync(40);
    expect(tour.element()).toBe(element('#target'));
    expect(prepare).toHaveBeenCalledOnce();
  });
  test.each([
    { action: { type: 'input', value: 'B', append: true }, markup: '<input id="control" value="A">', expected: 'AB', events: ['input'] },
    { action: { type: 'select', value: 'b' }, markup: '<select id="control"><option value="a">A</option><option value="b">B</option></select>', expected: 'b', events: ['input', 'change'] },
    { action: { type: 'check', checked: true }, markup: '<input id="control" type="checkbox">', expected: 'on', events: ['input', 'change'] },
  ] as const)('perform $action.type dispatches the expected events', async ({ action, markup, expected, events }) => {
    element('#target').innerHTML = markup;
    const control = element('#control');
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) throw new Error('Expected a form control');
    const seen: string[] = [];
    for (const event of ['input', 'change']) control.addEventListener(event, () => seen.push(event));
    startTour([{ ...step, selector: '#control', perform: action, performDelayMs: 0 }], labels);
    await flush();
    expect(control.value).toBe(expected);
    expect(seen).toEqual(events);
    if (control instanceof HTMLInputElement && action.type === 'check') expect(control.checked).toBe(true);
  });
  test.each(['focus', 'click'] as const)('perform %s invokes the target', async type => {
    const target = element('#invoker');
    const click = vi.fn();
    target.addEventListener('click', click);
    startTour([{ ...step, selector: '#invoker', perform: { type }, performDelayMs: 0 }], labels);
    await flush();
    if (type === 'focus') expect(document.activeElement).toBe(target);
    else expect(click).toHaveBeenCalledOnce();
  });
  test('throwing readiness and perform callbacks report errors and settle', async () => {
    const error = new Error('readiness');
    const onError = vi.fn();
    const first = startTour([{ ...step, waitFor: () => { throw error; } }], labels, { onError });
    await flush();
    await expect(first.finished).resolves.toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    const actionError = new Error('perform');
    const target = element('#invoker');
    vi.spyOn(target, 'click').mockImplementation(() => { throw actionError; });
    const second = startTour([{ ...step, selector: '#invoker', perform: { type: 'click' }, performDelayMs: 0 }], labels, { onError });
    await flush();
    await expect(second.finished).resolves.toBe(false);
    expect(onError).toHaveBeenLastCalledWith(actionError);
  });
});
