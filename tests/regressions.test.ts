import { afterEach, expect, test, vi } from 'vitest';
import { startTour } from '../src/index.js';

const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
const step = { selector: '#target', title: 'First', body: 'Body' };

afterEach(() => {
  vi.useRealTimers();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

test('a throwing advance predicate reports once and tears down the tour', async () => {
  document.body.innerHTML = '<button id="target">Target</button>';
  const error = new Error('predicate');
  const onError = vi.fn();
  const predicate = vi.fn(() => { throw error; });
  const tour = startTour([{ ...step, advanceWhen: predicate }], labels, { onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  await expect(tour.finished).resolves.toBe(false);
  expect(onError).toHaveBeenCalledWith(error);
  expect(tour.active()).toBe(false);
  expect(document.querySelector('.ui-tour-overlay')).toBeNull();
  expect(document.querySelector('#target')?.classList.contains('ui-tour-active-element')).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(predicate).toHaveBeenCalledOnce();
});

test('advance predicate moves to the next step after changing from false to true', async () => {
  document.body.innerHTML = '<button id="target">Target</button>';
  vi.useFakeTimers();
  let ready = false;
  const tour = startTour([{ ...step, advanceWhen: () => ready }, { ...step, title: 'Second' }], labels);
  await vi.advanceTimersByTimeAsync(100);
  expect(tour.current()).toBe(0);
  ready = true;
  await vi.advanceTimersByTimeAsync(100);
  expect(tour.current()).toBe(1);
  tour.stop();
});

test('keyboard false leaves Escape and arrows untouched', async () => {
  document.body.innerHTML = '<button id="target">Target</button>';
  const tour = startTour([step, { ...step, title: 'Second' }], labels, { keyboard: false });
  await vi.waitFor(() => expect(tour.element()).not.toBeNull());
  for (const key of ['Escape', 'ArrowLeft', 'ArrowRight']) {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(tour.current()).toBe(0);
  expect(tour.active()).toBe(true);
  tour.stop();
});

test('styles are shared by default and can be disabled for external CSS', () => {
  document.body.innerHTML = '<button id="target">Target</button>';
  const external = startTour([step], labels, { injectStyles: false });
  expect(document.querySelector('#tour-engine-styles')).toBeNull();
  external.stop();
  const first = startTour([step], labels);
  const second = startTour([step], labels);
  expect(document.querySelectorAll('#tour-engine-styles')).toHaveLength(1);
  expect(document.querySelector('#tour-engine-styles')?.textContent).toContain('.ui-tour-popover');
  first.stop();
  second.stop();
});
