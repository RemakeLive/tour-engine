# Tour Engine

A framework-independent, dependency-free DOM engine for interactive guided tours. It runs in a browser or embedded webview and supports asynchronous targets, modal dialogs, interactive steps, keyboard navigation and scripted demonstrations.

## Install

Build the package tarball from this checkout:

```sh
npm ci
npm pack
```

Install the tarball from your consumer project:

```sh
npm install /path/to/remakelive-tour-engine-0.1.0.tgz
```

The package contains an ESM bundle, TypeScript declarations and standalone CSS. It has no runtime dependencies. Its intended future registry name is `@remakelive/tour-engine`.

## Quick start

```js
import { startTour } from '@remakelive/tour-engine';

const tour = startTour([
  { selector: '#profile', title: 'Profile', body: 'Open your profile.' },
  {
    selector: '#name', title: 'Your name', body: 'Enter your name.',
    completion: { type: 'input' },
  },
], { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' });

const completed = await tour.finished;
```

`selector` may also be a function returning an element. For SPA transitions, use `navigate` and `prepare` before the target is resolved; `waitFor`, `timeoutMs` and `onMissing` control readiness. Interactive `completion` accepts click, input, select or check; `advanceWhen` polls a predicate every 100 ms. `perform` can demonstrate focus, click or form input. `placement`, `align`, `focus`, and `progressText` customize each step. The exported TypeScript types document every option.

The handle exposes `stop()`, `active()`, `current()`, `next()`, `back()`, `moveTo(index)`, `refresh()`, `element()` and `finished`. `finished` resolves to `true` on completion and `false` on stop or error. `onError` reports errors in navigation, preparation, target resolution or the advance predicate. `keyboard: false` disables Escape and arrow handling. For externally controlled flows use `controlled: true` and the navigation callbacks; `autoStart: false` allows the host to start with `moveTo`.

## Styles and webviews

The engine injects its own tour-only stylesheet once per document by default. To manage CSS yourself, set `injectStyles: false` and load `@remakelive/tour-engine/tour.css` using your bundler, or copy `dist/tour.css` to the host's assets and add a stylesheet link. This also works with a Content Security Policy that forbids injected inline styles. Tour positioning uses inline style attributes.

The packaged `dist/index.js` is a self-contained browser ESM file with no bare imports: copy it directly into a webview's local assets and import it from a module script without a build step:

```html
<script type="module">
  import { startTour } from './assets/tour-engine.js';
  // Start a tour once its target document is ready.
</script>
```

Copy `dist/index.js` to `assets/tour-engine.js`; if using external CSS, copy `dist/tour.css` too. The engine operates on the document in which it is imported; a host cannot reach across an iframe's sandbox boundary. `title` and `body` are rendered as text. `titleHtml` and `bodyHtml` are inserted as HTML and must contain trusted, sanitized content.

## Development

```sh
npm install
npm test
npm run build
npm pack
```

`npm pack` builds the distributable automatically. The CSS source is `src/tour/tour.css`; the checked-in `css.generated.ts` allows tests to run before a build. Build regenerates that file, and CI checks that it is up to date.

## Origin and license

Extracted from [TikTools](https://github.com/RemakeLive/TikTools-app) `packages/plugin-ui/src/tour` and its tour tests, with standalone styling. The extraction addresses [#172](https://github.com/RemakeLive/TikTools-app/issues/172), including the predicate error handling in [#177](https://github.com/RemakeLive/TikTools-app/issues/177) and keyboard option correction in [#178](https://github.com/RemakeLive/TikTools-app/issues/178). Licensed under the original [MIT license](LICENSE), copyright 2026 nglmercer.
