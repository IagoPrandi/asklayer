import { inject } from '@vercel/analytics';

inject({
  mode: 'production',
  beforeSend: event => ({ ...event, url: event.url.split(/[?#]/, 1)[0]! }),
});
