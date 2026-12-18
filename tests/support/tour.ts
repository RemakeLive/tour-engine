import { startTour as start, type TourHandle, type TourLabels, type TourOptions, type TourStep } from '../../src/index.js';

const handles = new Set<TourHandle>();

export function startTour(steps: TourStep[], labels: TourLabels, options?: TourOptions): TourHandle {
  const handle = start(steps, labels, options);
  handles.add(handle);
  return handle;
}

export function stopAllTours(): void {
  for (const handle of handles) handle.stop();
  handles.clear();
}
