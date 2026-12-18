import {
  ACTIVE_CLASSES, BODY_CLASSES, BUTTON_CLASSES, HOLE_CLASSES, OVERLAY_CLASSES,
  POP_CLASSES, PRIMARY_BUTTON_CLASSES, PROGRESS_CLASSES, ROW_CLASSES, TITLE_CLASSES,
  ensureTourStyles,
} from './styles.js';
import {
  blocksManualAdvance, completionEvents, completionMatches, editableTarget,
  effectiveCompletion, focusableControl, isTextControl, performAction, resolveTarget, visibleTarget,
} from './dom.js';
import type {
  TourAlign, TourDirection, TourHandle, TourLabels,
  TourOptions, TourPlacement, TourStep, TourStepContext,
} from './types.js';

let tourIds = 0;
const activeTours = new WeakMap<Document, { handle: TourHandle; invoker: HTMLElement | null }>();
export function startTour(
  steps: TourStep[],
  labels: TourLabels,
  options: TourOptions = {},
): TourHandle {
  const tourId = ++tourIds;
  let index = 0;
  let phase: 'idle' | 'moving' | 'rendered' | 'recovery' | 'closed' = 'idle';
  const previous = activeTours.get(document);
  const focused = document.activeElement;
  const invoker = previous ? previous.invoker : (focused instanceof HTMLElement && focused.isConnected ? focused : null);
  let interactionAdvanced = false;
  let token = 0;
  let poller: ReturnType<typeof setInterval> | undefined;
  let performTimer: ReturnType<typeof setTimeout> | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let resolveWait: (() => void) | undefined;
  let resizeObserver: ResizeObserver | null = null;
  let currentElement: Element | null = null;
  let currentStep: TourStep | null = null;
  const listeners: Array<{ element: Element; type: string; listener: EventListener }> = [];

  if (options.injectStyles !== false) ensureTourStyles(options.nonce);
  const overlay = document.createElement('div');
  overlay.className = OVERLAY_CLASSES;
  overlay.style.margin = '0';
  overlay.style.padding = '0';
  overlay.style.border = '0';
  overlay.style.background = 'transparent';
  overlay.style.overflow = 'visible';
  overlay.style.maxWidth = 'none';
  overlay.style.maxHeight = 'none';
  overlay.style.width = '100vw';
  overlay.style.visibility = 'hidden';
  overlay.style.height = '100vh';
  const hole = document.createElement('div');
  hole.className = HOLE_CLASSES;
  if (options.animated === false) hole.style.transition = 'none';
  hole.setAttribute('aria-hidden', 'true');
  const pop = document.createElement('div');
  pop.className = `${POP_CLASSES}${options.popoverClass ? ` ${options.popoverClass}` : ''}`;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-live', 'polite');
  overlay.append(hole, pop);
  document.body.append(overlay);

  function syncOverlayHost(element: Element): void {
    // Modal dialogs make every element outside their own DOM subtree inert,
    // even when that element is promoted to the top layer. Hosting the overlay
    // inside the active dialog is therefore required for real pointer events.
    const dialog = element.closest('dialog[open]');
    const host = dialog ?? document.body;
    if (overlay.parentElement !== host) host.append(overlay);
  }

  function removeListenerRegistrations(): void {
    for (const registration of listeners.splice(0)) {
      registration.element.removeEventListener(registration.type, registration.listener, true);
    }
  }

  function clearStepArtifacts(): void {
    if (waitTimer !== undefined) clearTimeout(waitTimer);
    waitTimer = undefined;
    const wake = resolveWait;
    resolveWait = undefined;
    wake?.();
    if (poller !== undefined) clearInterval(poller);
    poller = undefined;
    if (performTimer !== undefined) clearTimeout(performTimer);
    performTimer = undefined;
    resizeObserver?.disconnect();
    resizeObserver = null;
    removeListenerRegistrations();
    currentElement?.classList.remove(ACTIVE_CLASSES);
    currentElement = null;
    currentStep = null;
    overlay.style.visibility = 'hidden';
    overlay.style.pointerEvents = 'none';
    pop.replaceChildren();
    pop.removeAttribute('aria-modal');
    interactionAdvanced = false;
  }

  function live(version: number): boolean { return phase !== 'closed' && token === version; }

  function waitDelay(): Promise<void> {
    return new Promise((resolve) => {
      resolveWait = resolve;
      waitTimer = setTimeout(() => {
        waitTimer = undefined;
        resolveWait = undefined;
        resolve();
      }, 40);
    });
  }

  async function applyNavigate(step: TourStep, context: TourStepContext): Promise<void> {
    if (typeof step.navigate === 'function') {
      await step.navigate(context);
      return;
    }
    if (typeof step.navigate !== 'string') return;
    if (step.navigate.startsWith('#')) {
      if (window.location.hash !== step.navigate) window.location.hash = step.navigate;
      return;
    }
    window.location.assign(step.navigate);
  }

  function additionalWaitReady(step: TourStep): boolean {
    if (step.waitFor === undefined) return true;
    if (typeof step.waitFor === 'string') return document.querySelector(step.waitFor) !== null;
    return step.waitFor();
  }

  async function waitForTarget(step: TourStep, version: number): Promise<Element | null> {
    const timeout = step.timeoutMs ?? options.defaultTimeoutMs ?? 2000;
    const started = Date.now();
    while (live(version)) {
      const element = resolveTarget(step.selector);
      if (!live(version)) return null;
      const ready = element && visibleTarget(element) && additionalWaitReady(step);
      if (!live(version)) return null;
      if (ready) return element;
      if (Date.now() - started >= timeout) return null;
      await waitDelay();
    }
    return null;
  }

  function missingStepDirection(direction: TourDirection): void {
    index += direction === 'backward' ? -1 : 1;
  }

  async function showStep(direction: TourDirection, version: number): Promise<void> {
    try {
      while (live(version)) {
        const step = steps[index];
        if (!step) {
          close(true);
          return;
        }
        const context: TourStepContext = { direction, index, step };
        await applyNavigate(step, context);
        if (!live(version)) return;
        await step.prepare?.(context);
        if (!live(version)) return;
        const element = await waitForTarget(step, version);
        if (!live(version)) return;
        if (element) {
          render(element, step, version);
          return;
        }
        const recovery = options.onTargetMissing?.(step, index);
        if (!live(version)) return;
        if (recovery === false) {
          phase = 'recovery';
          return;
        }
        if (step.onMissing === 'stop') {
          close(false);
          return;
        }
        missingStepDirection(direction);
        if (index < 0) {
          close(false);
          return;
        }
      }
    } catch (error) {
      if (live(version)) fail(error);
    }
  }

  function listen(element: Element, type: string, listener: EventListener): void {
    element.addEventListener(type, listener, true);
    listeners.push({ element, type, listener });
  }

  function forwardFromInteraction(): void {
    if (interactionAdvanced || phase !== 'rendered') return;
    interactionAdvanced = true;
    if (options.controlled) forward();
    else go(1);
  }

  function setupCompletion(element: Element, step: TourStep): void {
    const completion = effectiveCompletion(step);
    if (completion) {
      const listener: EventListener = (event) => {
        const target = event.target instanceof Element ? event.target : element;
        if (!overlay.contains(target) && completionMatches(target, completion)) forwardFromInteraction();
      };
      for (const type of completionEvents(completion)) listen(element, type, listener);
    }
    if (step.advanceWhen !== undefined) {
      poller = setInterval(() => {
        try {
          if (step.advanceWhen?.() === true) {
            if (poller !== undefined) clearInterval(poller);
            poller = undefined;
            forwardFromInteraction();
          }
        } catch (error) {
          if (phase === 'rendered') fail(error);
        }
      }, 100);
    }
  }

  function focusTarget(element: Element, step: TourStep): void {
    const mode = step.focus ?? (effectiveCompletion(step) ? 'target' : 'popover');
    if (mode === 'none') return;
    if (mode === 'target' && element instanceof HTMLElement) {
      const completion = effectiveCompletion(step);
      const selector = 'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]';
      const eligible = (candidate: HTMLElement): boolean => {
        if (overlay.contains(candidate) || !focusableControl(candidate)) return false;
        if (candidate.tabIndex < 0 && !candidate.hasAttribute('tabindex') && !candidate.isContentEditable) return false;
        if (completion?.type === 'input') return isTextControl(candidate);
        if (completion?.type === 'select') return candidate instanceof HTMLSelectElement;
        if (completion?.type === 'check') return candidate instanceof HTMLInputElement && ['checkbox', 'radio'].includes(candidate.type);
        return true;
      };
      const target = [element, ...Array.from(element.querySelectorAll<HTMLElement>(selector))].find(eligible);
      target?.focus({ preventScroll: true });
      return;
    }
    if (mode === 'popover') {
      pop.tabIndex = -1;
      pop.focus({ preventScroll: true });
    }
  }

  function render(element: Element, step: TourStep, version: number): void {
    if (!live(version)) return;
    currentElement?.classList.remove(ACTIVE_CLASSES);
    currentElement = element;
    currentStep = step;
    element.classList.add(ACTIVE_CLASSES);
    syncOverlayHost(element);
    if (!live(version)) return;
    overlay.style.visibility = 'visible';
    const smooth = options.smoothScroll ?? !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'instant' });
    if (!live(version)) return;

    pop.innerHTML = '';
    const titleId = `tiktools-tour-title-${tourId}-${index}`;
    if (options.showClose === true) {
      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.className = 'ui-tour-close';
      closeButton.textContent = '×';
      closeButton.setAttribute('aria-label', options.closeText ?? labels.skip);
      closeButton.title = options.closeText ?? labels.skip;
      closeButton.onclick = () => { if (live(version) && phase === 'rendered') requestClose(); };
      pop.append(closeButton);
    }
    const progressText = step.progressText ?? options.formatProgress?.(index, steps.length) ?? `${index + 1} / ${steps.length}`;
    if (!live(version)) return;
    if (options.progress !== false && progressText) {
      const progress = document.createElement('span');
      progress.className = PROGRESS_CLASSES;
      progress.textContent = progressText;
      pop.append(progress);
    }
    const title = document.createElement('strong');
    title.id = titleId;
    title.className = TITLE_CLASSES;
    if (step.titleHtml !== undefined) title.innerHTML = step.titleHtml;
    else title.textContent = step.title;
    if (!live(version)) return;
    const body = document.createElement('div');
    body.id = `${titleId}-body`;
    body.className = BODY_CLASSES;
    if (step.bodyHtml !== undefined) body.innerHTML = step.bodyHtml;
    else body.textContent = step.body;
    if (!live(version)) return;
    pop.setAttribute('aria-labelledby', titleId);
    pop.setAttribute('aria-describedby', body.id);

    const row = document.createElement('div');
    row.className = ROW_CLASSES;
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = BUTTON_CLASSES;
    skip.textContent = labels.skip;
    skip.onclick = () => { if (live(version) && phase === 'rendered') stop(); };
    const back = document.createElement('button');
    back.type = 'button';
    back.className = `${BUTTON_CLASSES} ui-tour-back`;
    back.textContent = labels.back;
    back.disabled = index === 0;
    back.onclick = () => { if (live(version) && phase === 'rendered') backward(); };
    if (!options.controlled) row.append(skip);
    if (options.showBack !== false) row.append(back);

    const handsOff = blocksManualAdvance(step);
    const focus = step.focus ?? (effectiveCompletion(step) ? 'target' : 'popover');
    const modal = !handsOff && focus === 'popover' && step.perform?.type !== 'focus';
    if (modal) pop.setAttribute('aria-modal', 'true');
    else pop.removeAttribute('aria-modal');
    overlay.style.pointerEvents = modal ? 'auto' : 'none';
    pop.style.pointerEvents = 'auto';
    if (!handsOff && options.showNext !== false) {
      const next = document.createElement('button');
      next.type = 'button';
      next.className = `${PRIMARY_BUTTON_CLASSES} ui-tour-next`;
      next.textContent = index === steps.length - 1 ? labels.done : labels.next;
      next.onclick = () => { if (live(version) && phase === 'rendered') forward(); };
      row.append(next);
    }

    pop.append(title, body, row);
    if (!live(version)) return;
    pop.scrollTop = 0;
    body.scrollTop = 0;
    phase = 'rendered';
    setupCompletion(element, step);
    if (step.perform) {
      performTimer = setTimeout(() => {
        try {
          if (live(version) && phase === 'rendered' && currentElement === element && step.perform) performAction(element, step.perform);
        } catch (error) { if (live(version)) fail(error); }
      }, step.performDelayMs ?? options.performDelayMs ?? 150);
    }
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        try { layout(); } catch (error) { if (live(version)) fail(error); }
      });
      resizeObserver.observe(element);
      resizeObserver.observe(pop);
    }
    layout();
    if (!live(version)) return;
    focusTarget(element, step);
    if (!live(version)) return;
    invoke(() => options.onStep?.(index, step));
  }

  function popoverCoordinates(
    placement: Exclude<TourPlacement, 'auto'>,
    rect: DOMRect,
    width: number,
    height: number,
    align: TourAlign,
  ): { left: number; top: number } {
    const horizontal = align === 'start' ? rect.left : align === 'end' ? rect.right - width : rect.left + rect.width / 2 - width / 2;
    const vertical = align === 'start' ? rect.top : align === 'end' ? rect.bottom - height : rect.top + rect.height / 2 - height / 2;
    if (placement === 'top') return { left: horizontal, top: rect.top - height - 10 };
    if (placement === 'left') return { left: rect.left - width - 10, top: vertical };
    if (placement === 'right') return { left: rect.right + 10, top: vertical };
    return { left: horizontal, top: rect.bottom + 10 };
  }

  function clampPopoverPosition(
    left: number,
    top: number,
    width: number,
    height: number,
  ): { left: number; top: number } {
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    return {
      left: Math.min(Math.max(8, left), maxLeft),
      top: Math.min(Math.max(8, top), maxTop),
    };
  }

  function targetOverlapArea(
    position: { left: number; top: number },
    rect: DOMRect,
    width: number,
    height: number,
  ): number {
    const horizontal = Math.max(
      0,
      Math.min(position.left + width, rect.right) - Math.max(position.left, rect.left),
    );
    const vertical = Math.max(
      0,
      Math.min(position.top + height, rect.bottom) - Math.max(position.top, rect.top),
    );
    return horizontal * vertical;
  }

  function layout(): void {
    if (phase !== 'rendered' || !currentElement || !currentStep) return;
    const rect = currentElement.getBoundingClientRect();
    const pad = 6;
    hole.style.top = `${rect.top - pad}px`;
    hole.style.left = `${rect.left - pad}px`;
    hole.style.width = `${rect.width + pad * 2}px`;
    hole.style.height = `${rect.height + pad * 2}px`;

    const width = Math.min(304, Math.max(120, window.innerWidth - 16));
    pop.style.width = `${width}px`;
    const measured = pop.getBoundingClientRect();
    const height = measured.height || 140;
    const preferred = currentStep.placement ?? 'auto';
    const placements: Array<Exclude<TourPlacement, 'auto'>> = preferred === 'auto'
      ? ['bottom', 'top', 'right', 'left']
      : [preferred];
    let best: { left: number; top: number; overlap: number } | null = null;
    for (const placement of placements) {
      const raw = popoverCoordinates(placement, rect, width, height, currentStep.align ?? 'center');
      const coordinates = clampPopoverPosition(raw.left, raw.top, width, height);
      const overlap = targetOverlapArea(coordinates, rect, width, height);
      if (overlap === 0) {
        best = { ...coordinates, overlap };
        break;
      }
      if (!best || overlap < best.overlap) best = { ...coordinates, overlap };
    }
    const coordinates = best ?? clampPopoverPosition(0, rect.bottom + 10, width, height);
    pop.style.left = `${coordinates.left}px`;
    pop.style.top = `${coordinates.top}px`;
  }

  function forward(): void {
    if (phase !== 'rendered') return;
    if (!options.controlled) {
      go(1);
      return;
    }
    invoke(index === steps.length - 1 ? (options.onDoneClick ?? options.onNextClick) : options.onNextClick);
  }

  function backward(): void {
    if (phase !== 'rendered' || index === 0) return;
    if (!options.controlled) {
      go(-1);
      return;
    }
    invoke(options.onBackClick);
  }

  function requestClose(): void {
    if (phase !== 'rendered') return;
    if (!options.controlled) {
      stop();
      return;
    }
    if (options.onCloseClick) invoke(options.onCloseClick);
    else stop();
  }

  function invoke(callback: (() => void) | undefined): void {
    if (!callback || phase !== 'rendered') return;
    const version = token;
    try {
      Promise.resolve(callback()).catch((error: unknown) => { if (live(version)) fail(error); });
    } catch (error) {
      if (live(version)) fail(error);
    }
  }

  function begin(nextIndex: number, direction: TourDirection): void {
    const version = ++token;
    phase = 'moving';
    clearStepArtifacts();
    if (!live(version)) return;
    index = nextIndex;
    void showStep(direction, version);
  }

  function moveTo(nextIndex: number): void {
    if (phase === 'closed' || !Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= steps.length) return;
    const direction: TourDirection = nextIndex < index ? 'backward' : 'forward';
    begin(nextIndex, direction);
  }

  function go(delta: number): void {
    if (phase !== 'rendered') return;
    if (delta < 0 && index === 0) return;
    begin(index + delta, delta < 0 ? 'backward' : 'forward');
  }

  function trapTab(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || pop.getAttribute('aria-modal') !== 'true') return;
    const focusable = Array.from(pop.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]',
    )).filter((element) => element.tabIndex >= 0 && focusableControl(element))
      .sort((left, right) => (left.tabIndex || Number.MAX_SAFE_INTEGER) - (right.tabIndex || Number.MAX_SAFE_INTEGER));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      pop.focus();
    } else if (event.shiftKey && (document.activeElement === first || !pop.contains(document.activeElement) || document.activeElement === pop)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !pop.contains(document.activeElement) || document.activeElement === pop)) {
      event.preventDefault();
      first.focus();
    }
  }

  function keyboard(event: KeyboardEvent): void {
    if (phase !== 'rendered') return;
    trapTab(event);
    if (options.keyboard === false) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
      return;
    }
    if (editableTarget(event.target)) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      backward();
    }
    if (event.key === 'ArrowRight' && (!currentStep || !blocksManualAdvance(currentStep))) {
      event.preventDefault();
      forward();
    }
  }

  let settleFinished: (completed: boolean) => void = () => {};
  let settled = false;
  const finished = new Promise<boolean>((resolve) => {
    settleFinished = resolve;
  });
  function settle(completed: boolean): void {
    if (settled) return;
    settled = true;
    settleFinished(completed);
    try { void Promise.resolve(options.onFinish?.(completed)).catch(() => {}); } catch { /* Completion must remain settled. */ }
  }

  function cleanup(): void {
    clearStepArtifacts();
    token += 1;
    window.removeEventListener('resize', layout);
    window.removeEventListener('scroll', layout, true);
    window.removeEventListener('keydown', keyboard, true);
    overlay.remove();
  }

  function close(completed: boolean): void {
    if (phase === 'closed') return;
    phase = 'closed';
    cleanup();
    if (activeTours.get(document)?.handle === handle) activeTours.delete(document);
    const blocked = Array.from(document.querySelectorAll(
      'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
    )).some(dialog => {
      if (dialog.contains(invoker) || dialog.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open])')) return false;
      if (typeof dialog.checkVisibility === 'function' && !dialog.checkVisibility({ checkVisibilityCSS: true })) return false;
      if (dialog.getAttribute('aria-modal') === 'true') return true;
      try {
        return typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
          && CSS.supports('selector(:modal)') && dialog.matches(':modal');
      } catch {
        return false;
      }
    });
    if (!blocked && invoker?.isConnected && !invoker.matches(':disabled') && !invoker.closest('[hidden], [inert], dialog:not([open])')) {
      try { invoker.focus({ preventScroll: true }); } catch { /* A host may remove or disable the invoker. */ }
    }
    settle(completed);
  }

  function fail(error: unknown): void {
    if (phase === 'closed') return;
    try {
      if (options.onError) void Promise.resolve(options.onError(error)).catch(() => {});
      else console.error(error);
    } catch {
      // Host error reporting cannot prevent cleanup.
    } finally {
      close(false);
    }
  }

  function stop(): void {
    close(false);
  }

  overlay.addEventListener('click', (event) => {
    if (options.closeOnOverlayClick !== false && event.target === overlay) requestClose();
  });
  window.addEventListener('resize', layout);
  window.addEventListener('scroll', layout, true);
  window.addEventListener('keydown', keyboard, true);

  const handle: TourHandle = {
    stop,
    active: () => phase !== 'closed',
    current: () => index,
    next: forward,
    back: backward,
    finished,
    moveTo,
    refresh: layout,
    element: () => currentElement,
  };
  activeTours.set(document, { handle, invoker });
  previous?.handle.stop();
  if (activeTours.get(document)?.handle === handle) {
    if (steps.length === 0) close(true);
    else if (options.autoStart !== false) begin(0, 'forward');
  }
  return handle;
}
