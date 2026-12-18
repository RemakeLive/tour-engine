import css from './css.generated.js';

export const OVERLAY_CLASSES = 'ui-tour-overlay';
export const HOLE_CLASSES = 'ui-tour-hole';
export const POP_CLASSES = 'ui-tour-popover';
export const ACTIVE_CLASSES = 'ui-tour-active-element';
export const PROGRESS_CLASSES = 'ui-tour-progress';
export const TITLE_CLASSES = 'ui-tour-title';
export const BODY_CLASSES = 'ui-tour-body';
export const ROW_CLASSES = 'ui-tour-row';
export const BUTTON_CLASSES = 'ui-tour-button';
export const PRIMARY_BUTTON_CLASSES = `${BUTTON_CLASSES} ui-tour-button-primary`;

export function ensureTourStyles(nonce?: string): void {
  if (document.getElementById('tour-engine-styles')) return;
  const style = document.createElement('style');
  style.id = 'tour-engine-styles';
  if (nonce !== undefined) style.nonce = nonce;
  style.textContent = css;
  document.head.append(style);
}
