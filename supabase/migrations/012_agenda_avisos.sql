-- ============================================================================
-- MIGRAÇÃO 012: agenda diária do aviso de vencimento
-- Depois da 011 e da publicação da função "avisos". Usa só o que o plano gratuito traz.
-- Para parar os avisos: SELECT cron.unschedule('avisos-vencimento');
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION bh_private.chamar_avisos()
RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT net.http_post(
    url := 'https://opctsxkugbljvghcgnvj.supabase.co/functions/v1/avisos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-segredo', c.segredo),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) FROM bh_private.aviso_config c;
$$;
REVOKE ALL ON FUNCTION bh_private.chamar_avisos() FROM PUBLIC, anon, authenticated;

-- Todo dia às 9h17 de Brasília
SELECT cron.schedule('avisos-vencimento', '17 12 * * *', 'SELECT bh_private.chamar_avisos()');
-- O histórico da agenda não se limpa sozinho
SELECT cron.schedule('avisos-limpeza', '41 6 * * 1',
  $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '30 days'$$);
