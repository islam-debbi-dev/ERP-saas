// SVP seed only (local, or a private process on staging): a request with the header x-seed-now sees `new Date()` at that
// instant, so the October 2019 rows are dated in 2019. Date.now() stays real (JWT expiry
// and throttling use it). Loaded with `node -r` by api-local.sh, never imported by the app,
// and does nothing without SVP_FAKE_CLOCK=1. The folder is not in the Docker image.
/* eslint-disable no-undef, @typescript-eslint/no-require-imports */
'use strict';

if (process.env.SVP_FAKE_CLOCK === '1') {
  // Staging runs the production image (NODE_ENV=production) with APP_ENV=staging.
  const { APP_ENV, NODE_ENV } = process.env;
  if (APP_ENV === 'production' || (NODE_ENV === 'production' && APP_ENV !== 'staging')) {
    throw new Error('SVP fake clock: refused in production');
  }
  const { AsyncLocalStorage } = require('node:async_hooks');
  const http = require('node:http');

  const store = new AsyncLocalStorage();
  const RealDate = Date;
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      const at = store.getStore();
      return Reflect.construct(
        target,
        args.length === 0 && at !== undefined ? [at] : args,
        newTarget,
      );
    },
  });

  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, ...args) {
    const header = event === 'request' ? args[0].headers['x-seed-now'] : undefined;
    const at = header ? RealDate.parse(header) : NaN;
    if (Number.isNaN(at)) return emit.call(this, event, ...args);
    return store.run(at, () => emit.call(this, event, ...args));
  };
  console.warn('SVP fake clock active: x-seed-now sets the date of a request. SVP seed only.');
}
