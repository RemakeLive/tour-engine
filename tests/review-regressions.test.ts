import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { TourHandle, TourStep } from '../src/index.js';
import { expectElement } from './support/dom.js';
import { startTour } from './support/tour.js';

const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
const step: TourStep = { selector: '#target', title: 'First', body: 'Body' };
const flush = () => vi.advanceTimersByTimeAsync(0);

function input(selector: string): HTMLInputElement {
  return expectElement(document, selector, HTMLInputElement);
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
  document.body.innerHTML = '<div id="target"></div>';
});

describe('editable and interactive controls', () => {
  test.each(['radio', 'range', 'checkbox'])('arrow keys remain editable on %s inputs', async type => {
    document.body.innerHTML = `<input id="target" type="${type}">`;
    const tour = startTour([step, { ...step, title: 'Second' }], labels);
    await flush();
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    input('#target').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(tour.current()).toBe(0);
  });

  test.each(['range', 'color'])('wrapped %s input can receive focus and complete', async type => {
    const host = expectElement(document, '#target', HTMLElement);
    host.innerHTML = `<input type="hidden"><input type="${type}" disabled>
      <span hidden><input type="${type}"></span><input id="control" type="${type}">`;
    const expected = type === 'color' ? '#123456' : '75';
    const tour = startTour([
      { ...step, completion: { type: 'input', value: expected } },
      { ...step, title: 'Second' },
    ], labels);
    await flush();
    const control = input('#control');
    expect(document.activeElement).toBe(control);
    control.value = expected;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(tour.current()).toBe(1);
  });

  test.each(['range', 'color'])('perform input accepts %s controls', async type => {
    document.body.innerHTML = `<input id="target" type="${type}">`;
    const value = type === 'color' ? '#123456' : '75';
    const seen = vi.fn();
    input('#target').addEventListener('input', seen);
    startTour([{ ...step, perform: { type: 'input', value }, performDelayMs: 0 }], labels);
    await flush();
    expect(input('#target').value).toBe(value);
    expect(seen).toHaveBeenCalledOnce();
  });

  test.each(['direct', 'wrapper'])('file input completion works on a %s target', async target => {
    const host = expectElement(document, '#target', HTMLElement);
    host.innerHTML = '<input id="control" type="file">';
    const selector = target === 'direct' ? '#control' : '#target';
    const tour = startTour([
      { ...step, selector, completion: { type: 'input' } },
      { ...step, title: 'Second' },
    ], labels);
    await flush();
    const control = input('#control');
    expect(document.activeElement).toBe(control);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(tour.current()).toBe(1);
  });

  test('perform input leaves file inputs unchanged without dispatching input', async () => {
    document.body.innerHTML = '<input id="target" type="file">';
    const control = input('#target');
    const onInput = vi.fn();
    const onError = vi.fn();
    control.addEventListener('input', onInput);
    const tour = startTour([{
      ...step,
      perform: { type: 'input', value: 'not-a-file' },
      performDelayMs: 0,
    }], labels, { onError });
    await flush();
    expect(control.value).toBe('');
    expect(onInput).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(tour.active()).toBe(true);
  });
});

describe('reentrant hooks and cancellation', () => {
  test.each(['selector', 'waitFor'])('stop during %s does not leave a polling timer', async source => {
    let tour: TourHandle;
    tour = startTour([{
      ...step,
      selector: source === 'selector' ? () => { tour.stop(); return null; } : '#target',
      waitFor: source === 'waitFor' ? () => { tour.stop(); return false; } : undefined,
    }], labels);
    await flush();
    await expect(tour.finished).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  test.each(['navigate', 'prepare'])('stop during pending %s ignores late rejection', async source => {
    const pending = deferred();
    const onError = vi.fn();
    const tour = startTour([{
      ...step,
      navigate: source === 'navigate' ? () => pending.promise : undefined,
      prepare: source === 'prepare' ? () => pending.promise : undefined,
    }], labels, { onError });
    await flush();
    tour.stop();
    pending.reject(new Error('late'));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    await expect(tour.finished).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('formatProgress can jump without rendering stale content', async () => {
    let tour: TourHandle;
    const onStep = vi.fn();
    tour = startTour([step, { ...step, title: 'Second' }], labels, {
      autoStart: false,
      formatProgress: index => {
        if (index === 0) tour.moveTo(1);
        return 'Progress';
      },
      onStep,
    });
    tour.moveTo(0);
    await flush();
    expect(tour.current()).toBe(1);
    expect(document.querySelectorAll('.ui-tour-title')).toHaveLength(1);
    expect(document.querySelector('.ui-tour-title')?.textContent).toBe('Second');
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  test('a jump reentered while clearing a step does not overwrite the later index', async () => {
    const tour = startTour([step, { ...step, title: 'Second' }, { ...step, title: 'Third' }], labels);
    await flush();
    const pop = expectElement(document, '.ui-tour-popover', HTMLElement);
    const replace = pop.replaceChildren.bind(pop);
    let reentered = false;
    vi.spyOn(pop, 'replaceChildren').mockImplementation((...children) => {
      replace(...children);
      if (!reentered) {
        reentered = true;
        tour.moveTo(2);
      }
    });
    tour.moveTo(1);
    await flush();
    expect(tour.current()).toBe(2);
    expect(document.querySelector('.ui-tour-title')?.textContent).toBe('Third');
  });

  test('focus can stop the tour without invoking stale onStep', async () => {
    document.body.innerHTML = '<button id="target">Target</button>';
    const onStep = vi.fn();
    let tour: TourHandle;
    const target = expectElement(document, '#target', HTMLButtonElement);
    target.addEventListener('focus', () => tour.stop());
    tour = startTour([{ ...step, focus: 'target' }], labels, { autoStart: false, onStep });
    tour.moveTo(0);
    await flush();
    expect(tour.active()).toBe(false);
    expect(onStep).not.toHaveBeenCalled();
    expect(document.querySelector('.ui-tour-overlay')).toBeNull();
  });

  test('rejected async onStep reports and finishes false', async () => {
    const error = new Error('onStep');
    const onError = vi.fn();
    const tour = startTour([step], labels, { onError, onStep: async () => { throw error; } });
    await flush();
    await expect(tour.finished).resolves.toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });

  test('a late rejected onStep cannot close a later step', async () => {
    const pending = deferred();
    const onError = vi.fn();
    const tour = startTour([step, { ...step, title: 'Second' }], labels, {
      onError,
      onStep: index => index === 0 ? pending.promise : undefined,
    });
    await flush();
    tour.moveTo(1);
    await flush();
    pending.reject(new Error('stale onStep'));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(tour.current()).toBe(1);
    expect(tour.active()).toBe(true);
  });
});

test('initial Tab enters modal trusted content and ignores hidden controls', async () => {
  startTour([{
    ...step,
    bodyHtml: '<input type="hidden"><a href="#help">Help</a>',
  }], labels);
  await flush();
  expect(document.activeElement?.classList.contains('ui-tour-popover')).toBe(true);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(document.activeElement?.textContent).toBe('Help');
});

test('negative tabindex can be targeted but is excluded from modal tab order', async () => {
  const host = expectElement(document, '#target', HTMLElement);
  host.innerHTML = '<input id="control" tabindex="-1">';
  const interactive = startTour([{ ...step, completion: { type: 'input' } }], labels);
  await flush();
  expect(document.activeElement).toBe(input('#control'));
  interactive.stop();

  startTour([{ ...step, bodyHtml: '<button tabindex="-1">Excluded</button>' }], labels);
  await flush();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(document.activeElement?.textContent).toBe('Skip');
});

test('modal Tab order puts positive tabindex before ordinary controls', async () => {
  document.body.insertAdjacentHTML('afterbegin', '<button tabindex="1">Outside</button>');
  startTour([{
    ...step,
    bodyHtml: '<button>Ordinary</button><button tabindex="2">Priority</button>',
  }], labels);
  await flush();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(document.activeElement?.textContent).toBe('Priority');
  window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Tab', shiftKey: true, bubbles: true, cancelable: true,
  }));
  expect(document.activeElement?.textContent).toBe('Done');
});

test('focus demonstrations remain nonmodal and focus the target', async () => {
  document.body.innerHTML = '<input id="target">';
  const tour = startTour([{ ...step, perform: { type: 'focus' }, performDelayMs: 0 }], labels);
  await flush();
  const popover = expectElement(document, '.ui-tour-popover', HTMLElement);
  const overlay = expectElement(document, '.ui-tour-overlay', HTMLElement);
  expect(popover.hasAttribute('aria-modal')).toBe(false);
  expect(overlay.style.pointerEvents).toBe('none');
  expect(document.activeElement).toBe(input('#target'));
  expect(tour.active()).toBe(true);
});

test('trusted HTML and literal title and body remain distinct', async () => {
  const literal = startTour([{ ...step, title: '<b>Title</b>', body: '<em>Body</em>' }], labels);
  await flush();
  expect(document.querySelector('.ui-tour-title')?.textContent).toBe('<b>Title</b>');
  expect(document.querySelector('.ui-tour-body')?.textContent).toBe('<em>Body</em>');
  expect(document.querySelector('.ui-tour-title b, .ui-tour-body em')).toBeNull();
  literal.stop();
  startTour([{ ...step, titleHtml: '<b>Title</b>', bodyHtml: '<em>Body</em>' }], labels);
  await flush();
  expect(document.querySelector('.ui-tour-title b')?.textContent).toBe('Title');
  expect(document.querySelector('.ui-tour-body em')?.textContent).toBe('Body');
});
