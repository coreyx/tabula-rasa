/** Service worker entry (bundled to background.js). Listeners must be registered synchronously at top level. */
import { registerAll } from './main';

registerAll();
