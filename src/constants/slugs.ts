/**
 * Slugs that can never be used as a merchant or screen URL segment, because they clash
 * with system routes on the screen/dashboard domains.
 */
export const RESERVED_SLUGS: readonly string[] = [
  'admin',
  'api',
  'assets',
  'static',
  'login',
  'logout',
  'register',
  'screen',
  'builder',
  'dashboard',
  'preview',
  'settings',
  'support',
  'help',
  'favicon.ico',
  'robots.txt',
];
