-- ============================================================================
-- MIGRAÇÃO 015: lembrete para anotar as horas
-- Idempotente, depois da 012 e da publicação da função "avisos" que conhece o lembrete.
-- Não altera lançamentos: só confere se já existe algum no dia, para não avisar à toa.
--
-- O lembrete e o aviso de vencimento usam o mesmo aparelho, mas são escolhas separadas:
-- ligar um não liga o outro, e desligar um só apaga o aparelho se o outro não estiver ligado.
-- Quem usa a versão anterior do app continua com o aviso de vencimento como estava.
--
-- Para parar os lembretes: SELECT cron.unschedule('lembretes');
-- Para voltar atrás: pare os lembretes, rode
--   DELETE FROM bh_private.aviso_aparelhos WHERE NOT vencimento;
-- e depois rode de novo a 011.
-- ============================================================================

-- Os aparelhos que já existem ligaram o aviso de vencimento
ALTER TABLE bh_private.aviso_aparelhos
  ADD COLUMN IF NOT EXISTS vencimento boolean NOT NULL DEFAULT true,
  -- Dias da semana (0 = domingo) e hora cheia de Brasília; sem hora, o lembrete está desligado
  ADD COLUMN IF NOT EXISTS lembrete_dias smallint[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS lembrete_hora smallint,
  ADD COLUMN IF NOT EXISTS lembrete_em date;

ALTER TABLE bh_private.aviso_aparelhos DROP CONSTRAINT IF EXISTS aviso_aparelhos_lembrete_check;
ALTER TABLE bh_private.aviso_aparelhos
  ADD CONSTRAINT aviso_aparelhos_lembrete_check CHECK (
    lembrete_dias <@ '{0,1,2,3,4,5,6}'::smallint[]
    AND coalesce(lembrete_hora, 0) BETWEEN 0 AND 23
    AND (lembrete_hora IS NULL) = (lembrete_dias = '{}'));

-- ---------------------------------------------------------------- uso pelo app

-- Cadastra o aparelho sem ligar nada. Se era de outra conta, passa a ser só desta.
CREATE OR REPLACE FUNCTION bh_private.guardar_aparelho(p_quem uuid, p_endpoint text, p_p256dh text, p_auth text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM bh_private.aviso_aparelhos a WHERE a.endpoint = p_endpoint AND a.user_id <> p_quem;
  INSERT INTO bh_private.aviso_aparelhos AS a (user_id, endpoint, p256dh, auth, vencimento)
  VALUES (p_quem, p_endpoint, p_p256dh, p_auth, false)
  ON CONFLICT (endpoint) DO UPDATE
    SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, criado_em = now();
  -- No máximo 10 aparelhos por conta: sai o que não abre o app há mais tempo
  DELETE FROM bh_private.aviso_aparelhos a
   WHERE a.user_id = p_quem AND a.endpoint <> p_endpoint AND a.id NOT IN (
     SELECT b.id FROM bh_private.aviso_aparelhos b
      WHERE b.user_id = p_quem AND b.endpoint <> p_endpoint ORDER BY b.criado_em DESC LIMIT 9);
END;
$$;

-- Aviso de vencimento: mesma chamada de antes, sem mexer no lembrete
CREATE OR REPLACE FUNCTION public.bh_aviso_ligar(p_endpoint text, p_p256dh text, p_auth text, p_datas date[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  PERFORM bh_private.guardar_aparelho(quem, p_endpoint, p_p256dh, p_auth);
  UPDATE bh_private.aviso_aparelhos a SET vencimento = true WHERE a.user_id = quem AND a.endpoint = p_endpoint;
  INSERT INTO bh_private.aviso_datas AS d (user_id, datas)
  VALUES (quem, (SELECT coalesce(array_agg(x.dia), '{}') FROM (
    SELECT DISTINCT dia FROM unnest(p_datas) AS dia
     WHERE dia >= current_date - 1 ORDER BY dia LIMIT 60) AS x))
  ON CONFLICT (user_id) DO UPDATE SET datas = excluded.datas;
END;
$$;

-- Desliga o vencimento neste aparelho; no último, as datas da conta também são apagadas
CREATE OR REPLACE FUNCTION public.bh_aviso_desligar(p_endpoint text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  DELETE FROM bh_private.aviso_aparelhos a
   WHERE a.user_id = quem AND a.endpoint = p_endpoint AND a.lembrete_hora IS NULL;
  UPDATE bh_private.aviso_aparelhos a SET vencimento = false WHERE a.user_id = quem AND a.endpoint = p_endpoint;
  IF NOT EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos a WHERE a.user_id = quem AND a.vencimento) THEN
    DELETE FROM bh_private.aviso_datas d WHERE d.user_id = quem;
    DELETE FROM bh_private.aviso_enviados e WHERE e.user_id = quem;
  END IF;
END;
$$;

-- O app só mostra a opção quando esta função responde
CREATE OR REPLACE FUNCTION public.bh_lembrete_pronto()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT auth.uid() IS NOT NULL $$;

CREATE OR REPLACE FUNCTION public.bh_lembrete_ligar(p_endpoint text, p_p256dh text, p_auth text, p_dias smallint[], p_hora smallint)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  IF p_hora IS NULL OR coalesce(cardinality(p_dias), 0) = 0 THEN
    RAISE EXCEPTION 'Escolha os dias e a hora.' USING ERRCODE = '22023';
  END IF;
  PERFORM bh_private.guardar_aparelho(quem, p_endpoint, p_p256dh, p_auth);
  UPDATE bh_private.aviso_aparelhos a
     SET lembrete_dias = (SELECT array_agg(DISTINCT dia ORDER BY dia) FROM unnest(p_dias) AS dia), lembrete_hora = p_hora
   WHERE a.user_id = quem AND a.endpoint = p_endpoint;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_lembrete_desligar(p_endpoint text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  DELETE FROM bh_private.aviso_aparelhos a
   WHERE a.user_id = quem AND a.endpoint = p_endpoint AND NOT a.vencimento;
  UPDATE bh_private.aviso_aparelhos a SET lembrete_dias = '{}', lembrete_hora = NULL
   WHERE a.user_id = quem AND a.endpoint = p_endpoint;
END;
$$;

-- ------------------------------------------------- uso só pela função de envio

-- Igual à 011, olhando só os aparelhos com o aviso de vencimento ligado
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
       AND EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos a WHERE a.user_id = p.conta AND a.vencimento)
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
    FROM escolhidos s JOIN bh_private.aviso_aparelhos a ON a.user_id = s.conta AND a.vencimento;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_aviso_resultado(p_segredo text, p_mortos uuid[], p_repetir uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_segredo(p_segredo);
  DELETE FROM bh_private.aviso_aparelhos a WHERE a.id = ANY (p_mortos);
  DELETE FROM bh_private.aviso_datas d
   WHERE NOT EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos a WHERE a.user_id = d.user_id AND a.vencimento);
  DELETE FROM bh_private.aviso_enviados e
   WHERE e.user_id = ANY (p_repetir) AND e.enviado_em = (now() AT TIME ZONE 'America/Sao_Paulo')::date;
END;
$$;

-- Aparelhos que pediram lembrete para agora: no máximo um por conta e por dia, e nenhum
-- para quem já lançou algo hoje ou já tem lançamento com a data de hoje
CREATE OR REPLACE FUNCTION bh_private.lembretes_de_agora()
RETURNS TABLE (aparelho uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.id
    FROM bh_private.aviso_aparelhos a, (SELECT now() AT TIME ZONE 'America/Sao_Paulo' AS hora) AS agora
   WHERE a.lembrete_hora = extract(hour FROM agora.hora)
     AND extract(dow FROM agora.hora)::smallint = ANY (a.lembrete_dias)
     AND NOT EXISTS (SELECT 1 FROM bh_private.aviso_aparelhos b
                      WHERE b.user_id = a.user_id AND b.lembrete_em = agora.hora::date)
     AND NOT EXISTS (SELECT 1 FROM public.bh_entries e
                      WHERE e.user_id = a.user_id
                        AND (e.date = agora.hora::date
                             OR (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = agora.hora::date));
$$;

-- Marca como avisado antes de enviar: na dúvida, não avisa duas vezes
CREATE OR REPLACE FUNCTION public.bh_lembrete_lote(p_segredo text)
RETURNS TABLE (user_id uuid, aparelho uuid, endpoint text, p256dh text, auth text, periodo text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  PERFORM bh_private.exigir_segredo(p_segredo);
  RETURN QUERY
  UPDATE bh_private.aviso_aparelhos a SET lembrete_em = hoje
   WHERE a.id IN (SELECT l.aparelho FROM bh_private.lembretes_de_agora() l)
     AND a.lembrete_em IS DISTINCT FROM hoje
  RETURNING a.user_id, a.id, a.endpoint, a.p256dh, a.auth,
            CASE WHEN cardinality(a.lembrete_dias) = 1 THEN 'semana' ELSE 'dia' END;
END;
$$;

-- ---------------------------------------------------------------- permissões
REVOKE ALL ON FUNCTION bh_private.guardar_aparelho(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION bh_private.lembretes_de_agora() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bh_lembrete_pronto() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_lembrete_ligar(text, text, text, smallint[], smallint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_lembrete_desligar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_lembrete_pronto() TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_lembrete_ligar(text, text, text, smallint[], smallint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_lembrete_desligar(text) TO authenticated;

REVOKE ALL ON FUNCTION public.bh_lembrete_lote(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_lembrete_lote(text) TO service_role;

-- -------------------------------------------------------------------- agenda

-- Só chama a função de envio quando há alguém para lembrar nesta hora
CREATE OR REPLACE FUNCTION bh_private.chamar_lembretes()
RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT net.http_post(
    url := 'https://opctsxkugbljvghcgnvj.supabase.co/functions/v1/avisos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-segredo', c.segredo),
    body := '{"tipo": "lembrete"}'::jsonb,
    timeout_milliseconds := 60000
  ) FROM bh_private.aviso_config c
   WHERE EXISTS (SELECT 1 FROM bh_private.lembretes_de_agora());
$$;
REVOKE ALL ON FUNCTION bh_private.chamar_lembretes() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('lembretes', '0 * * * *', 'SELECT bh_private.chamar_lembretes()');

NOTIFY pgrst, 'reload schema';
