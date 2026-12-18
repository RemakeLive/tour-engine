import type { TourCompletion, TourDemoAction, TourStep, TourTarget } from './types.js';

function composedParent(el: Element): Element | null {
  const root = el.getRootNode();
  return el.assignedSlot ?? el.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
}

export function hasBlockingModal(root: Document | ShadowRoot, invoker: Element): boolean {
  const dialogs = root.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]');
  for (const dialog of Array.from(dialogs)) {
    let containsInvoker = false;
    for (let el: Element | null = invoker; el; el = composedParent(el)) {
      if (el === dialog) {
        containsInvoker = true;
        break;
      }
    }
    if (containsInvoker) continue;
    let hidden = false;
    for (let el: Element | null = dialog; el; el = composedParent(el)) {
      if (el.matches('[hidden], [inert], [aria-hidden="true"], dialog:not([open])')) {
        hidden = true;
        break;
      }
      if (typeof dialog.checkVisibility !== 'function') {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') {
          hidden = true;
          break;
        }
      }
    }
    if (hidden || (typeof dialog.checkVisibility === 'function' && !dialog.checkVisibility({ checkVisibilityCSS: true }))) continue;
    if (dialog.getAttribute('aria-modal') === 'true') return true;
    try {
      if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
        && CSS.supports('selector(:modal)') && dialog.matches(':modal')) return true;
    } catch {
      // Native modal focus restrictions still apply when the selector is unavailable.
    }
  }
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.shadowRoot && hasBlockingModal(el.shadowRoot, invoker)) return true;
  }
  return false;
}

export function isTextControl(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
  return element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement
    && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'hidden'].includes(element.type));
}

export function editableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement || target.isContentEditable;
}

export function focusableControl(element: HTMLElement): boolean {
  if (element.matches(':disabled')
    || element.closest('[hidden], [inert], [aria-hidden="true"]')
    || (element instanceof HTMLInputElement && element.type === 'hidden')) return false;
  for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}
export function setNativeValue(
  control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  const prototype = control instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : control instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  if (descriptor?.set) descriptor.set.call(control, value);
  else control.value = value;
}

export function dispatchInputAndChange(element: Element): void {
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

export function performAction(element: Element, action: TourDemoAction): void {
  if (!(element instanceof HTMLElement)) return;
  if (action.type === 'focus') {
    element.focus({ preventScroll: true });
    return;
  }
  if (action.type === 'click') {
    element.click();
    return;
  }
  if (action.type === 'input' && isTextControl(element) && element.type !== 'file') {
    const value = action.append === true ? `${element.value}${action.value}` : action.value;
    setNativeValue(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (action.type === 'select' && element instanceof HTMLSelectElement) {
    setNativeValue(element, action.value);
    dispatchInputAndChange(element);
    return;
  }
  if (action.type === 'check' && element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)) {
    element.checked = action.checked;
    dispatchInputAndChange(element);
  }
}

export function completionEvents(completion: TourCompletion): string[] {
  if (completion.type === 'click') return ['click'];
  if (completion.type === 'input') return ['input'];
  return ['change'];
}

export function completionMatches(element: Element, completion: TourCompletion): boolean {
  if (completion.type === 'click') return true;
  if (completion.type === 'input' && isTextControl(element)) {
    return completion.value === undefined || element.value === completion.value;
  }
  if (completion.type === 'select' && element instanceof HTMLSelectElement) {
    return completion.value === undefined || element.value === completion.value;
  }
  if (completion.type === 'check' && element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)) {
    return completion.checked === undefined || element.checked === completion.checked;
  }
  return false;
}

export function effectiveCompletion(step: TourStep): TourCompletion | null {
  if (step.completion) return step.completion;
  if (step.interactive === true) return { type: 'click' };
  return null;
}

export function blocksManualAdvance(step: TourStep): boolean {
  return effectiveCompletion(step) !== null || step.advanceWhen !== undefined;
}

export function resolveTarget(target: TourTarget): Element | null {
  if (typeof target === 'string') return document.querySelector(target);
  return target();
}

export function visibleTarget(element: Element): boolean {
  if (element.closest('[hidden]')) return false;
  if (element instanceof HTMLElement && typeof element.checkVisibility === 'function') {
    return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }
  return true;
}
