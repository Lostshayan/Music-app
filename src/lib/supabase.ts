import { createClient, SupabaseClient } from "@supabase/supabase-js";

const url =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  "https://kopkyfbhqftinqowiqjw.supabase.co";
const key =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "sb_publishable_27FiXQ_qsmHfK70jMGBfZw_b-g9hMf8";

export const supabase: SupabaseClient | null =
  url && key ? createClient(url, key) : null;
