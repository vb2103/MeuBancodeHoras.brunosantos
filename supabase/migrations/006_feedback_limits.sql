-- ============================================================================
-- MIGRAÇÃO 006: Limites do formulário de feedback (tamanho e envios por hora)
-- Execute no SQL Editor do Supabase (idempotente), depois da 005.
-- O app funciona com ou sem esta migração: acima do limite, ele oferece
-- copiar a mensagem ou enviar por e-mail, como já faz quando o envio falha.
-- Limites: 5 envios por hora por conta; 20 por hora somando todos os sem conta.
-- ============================================================================

-- 1. Tamanho. NOT VALID: não examina as linhas antigas, vale para as novas.
ALTER TABLE public.bh_feedback DROP CONSTRAINT IF EXISTS bh_feedback_tamanho;
ALTER TABLE public.bh_feedback
  ADD CONSTRAINT bh_feedback_tamanho
  CHECK (char_length(mensagem) <= 2000 AND char_length(versao_app) <= 24) NOT VALID;

-- 2. Quantidade por hora
CREATE INDEX IF NOT EXISTS idx_bh_feedback_created_at
  ON public.bh_feedback (created_at);

CREATE OR REPLACE FUNCTION public.bh_feedback_limite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
  recentes integer;
BEGIN
  -- Um envio por vez, para dois pedidos simultâneos não passarem juntos do limite
  PERFORM pg_advisory_xact_lock(hashtext('public.bh_feedback_limite'));

  -- A data é sempre a do servidor, e quem tem sessão não envia como anônimo
  NEW.created_at := now();
  IF quem IS NOT NULL AND NEW.user_id IS NULL THEN
    NEW.user_id := quem;
  END IF;

  SELECT count(*) INTO recentes
    FROM public.bh_feedback f
   WHERE f.created_at > now() - interval '1 hour'
     AND f.user_id IS NOT DISTINCT FROM quem;

  IF recentes >= (CASE WHEN quem IS NULL THEN 20 ELSE 5 END) THEN
    -- PT429: a API do Supabase responde HTTP 429
    RAISE EXCEPTION 'Limite de envios de feedback atingido. Tente mais tarde.'
      USING ERRCODE = 'PT429';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.bh_feedback_limite() FROM PUBLIC, anon, authenticated;

-- A tabela força RLS também para o dono: sem esta política a contagem daria zero.
-- anon e authenticated continuam sem permissão de leitura.
DROP POLICY IF EXISTS bh_feedback_select_dono ON public.bh_feedback;
CREATE POLICY bh_feedback_select_dono
  ON public.bh_feedback
  FOR SELECT
  TO CURRENT_USER
  USING (true);

DROP TRIGGER IF EXISTS bh_feedback_limite ON public.bh_feedback;
CREATE TRIGGER bh_feedback_limite
  BEFORE INSERT ON public.bh_feedback
  FOR EACH ROW EXECUTE FUNCTION public.bh_feedback_limite();
