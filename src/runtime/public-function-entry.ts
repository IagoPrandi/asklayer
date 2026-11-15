import { createPublicFunction } from './public-function.js';

// Neon Fetch module for the explicit free connection policy; no migration, seed, worker or model.
const service = createPublicFunction();
export default { fetch: service.fetch };
