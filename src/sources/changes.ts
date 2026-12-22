// A counter that moves when a site's buttons may read differently (kudos left, subscribed), for
// screens whose story isn't in the library and so wouldn't notice.

import { createStore } from '../state/store';

export const siteChanges = createStore(0);
