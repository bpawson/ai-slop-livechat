// @ts-check
// The in-browser demo backend (?demo=1): every route the real client has, answered from fixtures and
// localStorage, so the whole tool can be tried with no server and no sign-in.

import { createContext } from './context.js';
import { demoAccountRoutes } from './account.js';
import { demoJobRoutes } from './jobs.js';
import { demoCommunityRoutes } from './community.js';
import { demoIntegrationRoutes } from './integrations.js';
import { demoEditRoutes } from './edits.js';
import { demoOwnerRoutes } from './owner.js';
import { demoLookRoutes } from './looks.js';

/** @param {import('./context.js').DemoOptions} [options] */
export function createDemoApi(options = {}) {
  const ctx = createContext(options);
  const jobs = demoJobRoutes(ctx);
  return {
    ...demoAccountRoutes(ctx),
    ...jobs,
    ...demoCommunityRoutes(ctx),
    ...demoIntegrationRoutes(ctx),
    ...demoEditRoutes(ctx, jobs), // after the job routes: an edited version answers chatJson
    ...demoOwnerRoutes(ctx),
    ...demoLookRoutes(ctx),
    /** Back to the starting demo state. */
    resetDemo() { ctx.store.reset(); ctx.store.save(); },
  };
}
