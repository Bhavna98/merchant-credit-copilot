// Settings for the website. Safe to publish: no secrets belong here.
//
// Shared database (milestone 5): paste your Supabase project's values below, from
// Supabase Dashboard -> Project Settings -> API (or "Connect"):
//   supabaseUrl     = "Project URL", e.g. https://abcdefghijkl.supabase.co
//   supabaseAnonKey = the "anon" / "public" key (a long text starting with eyJ..., or sb_publishable_...)
// The anon key is designed to be public; Row Level Security in supabase/schema.sql protects the data.
// NEVER put the "service_role" / secret key here or anywhere in the website.
//
// Leave both empty to run the offline demo (data stays in this browser).
window.MCC_CONFIG = {
  supabaseUrl: 'https://jrdhtmqrvnrlgbwkjzpe.supabase.co',
  supabaseAnonKey: 'sb_publishable_RnEhfdrCdBS8f-VUqRSPrw_aRUSQK1m'
};
