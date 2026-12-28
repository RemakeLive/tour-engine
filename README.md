# Tour Engine

A framework-independent, dependency-free DOM engine for guided tours in browsers and embedded webviews. It supports asynchronous targets, interactive steps, modal dialogs and scripted demonstrations.

## Build and use

Build a local package from a checkout:

```sh
npm ci
npm test
npm run build
npm pack
```

Install the GitHub release in a separate consumer project:

```sh
npm install https://github.com/RemakeLive/tour-engine/releases/download/v0.2.0/remakelive-tour-engine-0.2.0.tgz
```

Alternatively, install a locally built tarball with `npm install /path/to/remakelive-tour-engine-0.2.1.tgz`.

The package includes an ESM bundle, TypeScript declarations and CSS; it has no runtime dependencies.

```ts
import { startTour, type TourLabels, type TourStep } from '@remakelive/tour-engine';

const labels: TourLabels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };
const steps: TourStep[] = [
  { selector: '#profile', title: 'Profile', body: 'Open your profile.' },
  {
    selector: '#name', title: 'Name', body: 'Enter your name.',
    completion: { type: 'input' },
  },
];
const tour = startTour(steps, labels, {
  keyboard: true,
  onFinish: completed => console.log('Completed:', completed),
  onError: error => console.error(error),
});
await tour.finished;
```

The three arguments are the mutable step array, mutable labels object and optional mutable options object. Changes made by a controlled host are read as the tour proceeds. A selector can be a CSS selector or a function returning an element. `navigate` and `prepare` run in order before target lookup; `waitFor` accepts a selector or predicate, and `timeoutMs` and `onMissing` govern missing targets. `completion` accepts `click`, `input`, `select` or `check`, including optional matching values; `interactive` is a click shorthand. `advanceWhen` polls a predicate. `perform` can demonstrate focus, click, input, select or check. Placement, alignment, focus, progress and delay options are documented in the exported types.

## Lifecycle and controlled hosts

Only one tour per document and module instance is active. Starting another stops the previous tour with `finished: false`. The handle provides `stop`, `active`, `current`, `element`, `next`, `back`, `moveTo`, `refresh` and the `finished` promise.

| State or event | Result |
| --- | --- |
| Empty steps, reaching the end, or skipping the final missing target | `finished` resolves `true` |
| Stop, Skip, Escape or overlay dismissal when they stop the tour, `onMissing: 'stop'`, backward skip before the first step, or an error | `finished` resolves `false` |
| `autoStart: false` | Waits for a valid `moveTo`; empty tours still complete |
| `onTargetMissing` returns `false` | Pauses invisibly; only `moveTo` and `stop` can resume or end it |
| Valid `moveTo` during a pending step | Latest jump wins; old timers, listeners, callbacks and delayed results cannot change it |
| Closed | `active()` is false, `element()` is null, `current()` is frozen, and handle methods are safe no-ops |

`onFinish` runs once. Active navigation, preparation, readiness, rendering and callback errors go to `onError` and end the tour with `false`. A host callback should handle its own side effects if cancellation occurs: the engine cannot cancel arbitrary host promises.

Use `controlled: true` when the host owns the index. Next, Back, Done and Close invoke their corresponding callbacks without moving; Done falls back to Next, and Close falls back to stopping. A controlled `onCloseClick` must call `stop()` to end the tour. Controlled popovers omit Skip. An interactive completion invokes the controlled Next or Done callback. Use `moveTo` in the host to select the next step. Buttons and `next`/`back` are ignored until a step has rendered.

Blocking popovers focused by the tour expose a labelled modal dialog and cycle Tab within it; interactive steps, focus demonstrations and `focus: 'none'` or `focus: 'target'` do not trap focus or block pointer access outside the popover. Manual steps retain their navigation controls. The original connected, enabled and non-inert invoker is restored on exit, not between steps, unless a visible modal outside the invoker's host has opened. `keyboard: false` leaves Escape and arrow keys to the host; modal Tab cycling remains active.

## Styles, CSP and trusted HTML

The engine injects one shared stylesheet per document by default. Supply `nonce` to set the injected `<style>` nonce before insertion; the first injection owns it. Alternatively load `@remakelive/tour-engine/tour.css` yourself and set `injectStyles: false`. Configure `style-src-elem` for the injected or external stylesheet as appropriate. Positioning uses CSSOM `element.style` assignments, not generated `style` attribute text; evaluate the host's `style-src-attr` policy and actual browser behavior independently. Neither a nonce nor external CSS is a blanket strict-CSP guarantee.

`title` and `body` are rendered as literal text. `titleHtml` and `bodyHtml` insert HTML and must only contain trusted, sanitized content. The engine cannot cross an iframe's sandbox boundary. For a webview without a bundler, copy `dist/index.js` and optionally `dist/tour.css` into its local assets and import the ESM file there.

## Verification and development

```sh
npm test -- --maxWorkers=1 --no-file-parallelism
npm run typecheck
npm run build
npm run test:package -- --built
npm run test:browser
```

The unit suite uses happy-dom, which does not reproduce real layout, scrolling, `ResizeObserver`, focus, native-dialog inertness, CSP or pointer hit testing. Browser smoke tests use Playwright's Chromium headless shell; install it with `npx playwright install --only-shell chromium`. The build regenerates `src/tour/css.generated.ts` from `src/tour/tour.css` and produces `dist`. Run `npm run test:package` on its own to build via `prepack` before checking the package; pass `-- --built` only after building.

### Optional Remake UI integration

This separate check uses the published Remake UI prerelease, not a registry release or a local RemakeLive Studio checkout. It requires network access during setup and is not part of base CI. The script checks the tarball's SHA-256 before extracting the verified bytes into a fresh consumer, using Vue installed alongside the tarball. From this repository:

```sh
(
  set -e
  mkdir -p .tmp
  consumer=$(mktemp -d "$PWD/.tmp/remake-XXXXXX")
  npm install --prefix "$consumer" --no-audit --no-fund --ignore-scripts vue@3.5.47
  curl -fsSL -o "$consumer/remake-ui.tgz" \
    https://github.com/RemakeLive/remake-ui/releases/download/v0.1.0-dev.0/remakelive-ui-0.1.0-dev.0.tgz
  REMAKE_UI_TARBALL="$consumer/remake-ui.tgz" npm run test:remake
)
```

## Origin and license

Extracted from [RemakeLive Studio](https://github.com/RemakeLive/remakelive-studio) `packages/plugin-ui/src/tour` and its tour tests, with standalone styling. The extraction addresses [#172](https://github.com/RemakeLive/remakelive-studio/issues/172), including the predicate error handling in [#177](https://github.com/RemakeLive/remakelive-studio/issues/177) and keyboard option correction in [#178](https://github.com/RemakeLive/remakelive-studio/issues/178). Licensed under the original [MIT license](LICENSE), copyright 2026 nglmercer.
