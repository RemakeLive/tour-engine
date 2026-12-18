import { afterEach, vi } from 'vitest';
import { stopAllTours } from './tour.js';

afterEach(() => {
  stopAllTours();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  window.location.hash = '';
});
