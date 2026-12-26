-- ============================================================================
-- MIGRAÇÃO 007: retira a permissão de esvaziar as tabelas (TRUNCATE ignora o RLS)
-- O app não usa. Idempotente.
-- ============================================================================
REVOKE TRUNCATE ON public.bh_entries, public.bh_params FROM anon, authenticated;
