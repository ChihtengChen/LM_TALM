// Supabase 客戶端（僅 public 模式使用；local 模式回傳 null）
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const APP_MODE = (import.meta.env.PUBLIC_APP_MODE as string) || 'local';

const url = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  APP_MODE === 'public' && url && key ? createClient(url, key) : null;

export const authEnabled = supabase !== null;
