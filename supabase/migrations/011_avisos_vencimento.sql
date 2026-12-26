-- ============================================================================
-- MIGRAÇÃO 011: aviso no celular antes de as horas vencerem
-- Idempotente, depois da 008. Só acrescenta: não lê nem altera lançamentos.
--
-- O que fica guardado: o endereço de envio de cada aparelho que ligou o aviso e as
-- datas em que há horas para vencer. Nunca quantidade de horas, título ou saldo.
-- Tudo fica em bh_private, que a API não expõe; o app só passa pelas funções abaixo.
-- O envio é feito pela função "avisos" (supabase/functions/avisos), chamada pela 012.
-- ============================================================================

-- Uma linha só: chaves de envio (criadas pela própria função no primeiro uso) e a
-- senha que a agenda diária usa para chamar a função
CREATE TABLE IF NOT EXISTS bh_private.aviso_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  segredo text NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  chave_publica text,
  chave_privada jsonb
);
INSERT INTO bh_private.aviso_config DEFAULT VALUES ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS bh_private.aviso_aparelhos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Só os serviços de aviso dos navegadores: a função nunca chama outro endereço
  endpoint text NOT NULL UNIQUE CHECK (
    length(endpoint) <= 1000
    AND endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^\s@\\]*$'
  ),
  p256dh text NOT NULL CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text NOT NULL CHECK (auth ~ '^[A-Za-z0-9_-]{22}$'),
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_aviso_aparelhos_user ON bh_private.aviso_aparelhos (user_id);

CREATE TABLE IF NOT EXISTS bh_private.aviso_datas (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  datas date[] NOT NULL DEFAULT '{}'
);

-- O que já foi avisado, para não repetir
CREATE TABLE IF NOT EXISTS bh_private.aviso_enviados (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  data date NOT NULL,
  etapa smallint NOT NULL CHECK (etapa IN (15, 3)),
  enviado_em date NOT NULL,
  PRIMARY KEY (user_id, data, etapa)
);

ALTER TABLE bh_private.aviso_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE bh_private.aviso_aparelhos ENABLE ROW LEVEL SECURITY;
ALTER TABLE bh_private.aviso_datas ENABLE ROW LEVEL SECURITY;
ALTER TABLE bh_private.aviso_enviados ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA bh_private FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- uso pelo app

-- Chave pública de envio; NULL enquanto a função não tiver rodado pela primeira vez
CREATE OR REPLACE FUNCTION public.bh_aviso_chave()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT c.chave_publica FROM bh_private.aviso_config c WHERE auth.uid() IS NOT NULL $$;

-- Liga o aviso neste aparelho e guarda as datas da conta. O app chama de novo quando elas mudam.
-- Se o aparelho era de outra conta, passa a ser só desta.
CREATE OR REPLACE FUNCTION public.bh_aviso_ligar(p_endpoint text, p_p256dh text, p_auth text, p_datas date[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  INSERT INTO bh_private.aviso_aparelhos AS a (user_id, endpoint, p256dh, auth)
  VALUES (quem, p_endpoint, p_p256dh, p_auth)
  ON CONFLICT (endpoint) DO UPDATE
    SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, criado_em = now();
  -- No máximo 10 aparelhos por conta: sai o que não abre o app há mais tempo
  DELETE FROM bh_private.aviso_aparelhos a
   WHERE a.user_id = quem AND a.endpoint <> p_endpoint AND a.id NOT IN (
     SELECT b.id FROM bh_private.aviso_aparelhos b
      WHERE b.user_id = quem AND b.endpoint <> p_endpoint ORDER BY b.criado_em DESC LIMIT 9);
  INSERT INTO bh_private.aviso_datas AS d (user_id, datas)
  VALUES (quem, (SELECT coalesce(array_agg(x.dia), '{}') FROM (
    SELECT DISTINCT dia FROM unnest(p_datas) AS dia
     WHERE dia >= current_date - 1 ORDER BY dia LIMIT 60) AS x))
  ON CONFLICT (user_id) DO UPDATE SET datas = excluded.datas;
END;
$$;

-- Desliga neste aparelho; no último, as datas da conta também são apagadas
CREATE OR REPLACE FUNCTION public.bh_aviso_desligar(p_endpoint text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  DELETE FROM bh_private.aviso_aparelhos a WHERE a.user_id = quem AND a.endpoint = p_endpoint;
  IF NOT EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos a WHERE a.user_id = quem) THEN
    DELETE FROM bh_private.aviso_datas d WHERE d.user_id = quem;
    DELETE FROM bh_private.aviso_enviados e WHERE e.user_id = quem;
  END IF;
END;
$$;

-- ------------------------------------------------- uso só pela função de envio

CREATE OR REPLACE FUNCTION bh_private.exigir_segredo(p_segredo text)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bh_private.aviso_config c WHERE c.segredo = p_segredo) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Devolve as chaves. Com p_publica e p_privada, grava antes, só se ainda não houver
CREATE OR REPLACE FUNCTION public.bh_aviso_chaves(p_segredo text, p_publica text DEFAULT NULL, p_privada jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_segredo(p_segredo);
  IF p_publica IS NOT NULL AND p_privada IS NOT NULL THEN
    UPDATE bh_private.aviso_config SET chave_publica = p_publica, chave_privada = p_privada
     WHERE chave_publica IS NULL;
  END IF;
  RETURN (SELECT jsonb_build_object('publica', c.chave_publica, 'privada', c.chave_privada) FROM bh_private.aviso_config c);
END;
$$;

-- Quem avisar hoje. Marca como avisado antes de enviar: na dúvida, não avisa duas vezes.
-- Etapa 15: de 4 a 15 dias antes, no máximo um aviso por semana.
-- Etapa 3: até 3 dias antes, no máximo um a cada 3 dias.
CREATE OR REPLACE FUNCTION public.bh_aviso_lote(p_segredo text, p_limite integer DEFAULT 200)
RETURNS TABLE (user_id uuid, aparelho uuid, endpoint text, p256dh text, auth text, vence date)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  PERFORM bh_private.exigir_segredo(p_segredo);
  DELETE FROM bh_private.aviso_enviados e WHERE e.data < hoje - 30;

  RETURN QUERY
  WITH prazos AS (
    SELECT d.user_id AS conta, dia, (CASE WHEN dia - hoje <= 3 THEN 3 ELSE 15 END)::smallint AS etapa
      FROM bh_private.aviso_datas d, unnest(d.datas) AS dia
     WHERE dia BETWEEN hoje AND hoje + 15
  ), pendentes AS (
    SELECT p.* FROM prazos p
     WHERE NOT EXISTS (SELECT 1 FROM bh_private.aviso_enviados e
                        WHERE e.user_id = p.conta AND e.data = p.dia AND e.etapa = p.etapa)
  ), escolhidos AS (
    SELECT p.conta, min(p.dia) AS vence
      FROM pendentes p
     WHERE NOT EXISTS (SELECT 1 FROM bh_private.aviso_enviados e
                        WHERE e.user_id = p.conta
                          AND e.enviado_em > hoje - (CASE WHEN p.etapa = 3 THEN 3 ELSE 7 END)
                          AND (p.etapa = 15 OR e.etapa = 3))
       AND EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos a WHERE a.user_id = p.conta)
     GROUP BY p.conta
     ORDER BY min(p.dia)
     LIMIT greatest(1, least(p_limite, 500))
  ), marcados AS (
    INSERT INTO bh_private.aviso_enviados (user_id, data, etapa, enviado_em)
    SELECT p.conta, p.dia, p.etapa, hoje FROM pendentes p JOIN escolhidos s ON s.conta = p.conta
    ON CONFLICT DO NOTHING
    RETURNING 1
  )
  SELECT s.conta, a.id, a.endpoint, a.p256dh, a.auth, s.vence
    FROM escolhidos s JOIN bh_private.aviso_aparelhos a ON a.user_id = s.conta;
END;
$$;

-- Depois do envio: tira aparelhos que não existem mais e devolve à fila quem não recebeu
CREATE OR REPLACE FUNCTION public.bh_aviso_resultado(p_segredo text, p_mortos uuid[], p_repetir uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_segredo(p_segredo);
  DELETE FROM bh_private.aviso_aparelhos a WHERE a.id = ANY (p_mortos);
  DELETE FROM bh_private.aviso_datas d
   WHERE NOT EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos a WHERE a.user_id = d.user_id);
  DELETE FROM bh_private.aviso_enviados e
   WHERE e.user_id = ANY (p_repetir) AND e.enviado_em = (now() AT TIME ZONE 'America/Sao_Paulo')::date;
END;
$$;

-- ---------------------------------------------------------------- permissões
REVOKE ALL ON FUNCTION bh_private.exigir_segredo(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bh_aviso_chave() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_aviso_ligar(text, text, text, date[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_aviso_desligar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_aviso_chave() TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_aviso_ligar(text, text, text, date[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_aviso_desligar(text) TO authenticated;

REVOKE ALL ON FUNCTION public.bh_aviso_chaves(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bh_aviso_lote(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bh_aviso_resultado(text, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_aviso_chaves(text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.bh_aviso_lote(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.bh_aviso_resultado(text, uuid[], uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
