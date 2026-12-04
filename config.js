// Supabase configuration. The anon/public key is safe to expose in a static
// site. NEVER put a service_role key in this file.
// Leave the placeholders to run in same-browser local demo mode.
export const SUPABASE_URL = 'https://YOUR_PROJECT.supabase.co';
export const SUPABASE_ANON_KEY = 'YOUR_ANON_PUBLIC_KEY';

export const supabaseConfigured = () =>
  /^https:\/\/.+\.supabase\.co/.test(SUPABASE_URL) &&
  !SUPABASE_URL.includes('YOUR_PROJECT') &&
  SUPABASE_ANON_KEY.length > 30 &&
  !SUPABASE_ANON_KEY.includes('YOUR_ANON');
