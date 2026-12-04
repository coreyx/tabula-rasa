import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import { installChromeFake } from './chrome-fake';

beforeEach(() => {
  installChromeFake();
});

// jsdom has no layout, so scrolling is a no-op; the dashboard calls this when J/K move focus between groups.
// The connector's tests run in Node, which has no DOM at all.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => undefined;
