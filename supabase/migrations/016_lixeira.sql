-- ============================================================================
-- MIGRAÇÃO 016: lixeira dos lançamentos (90 dias)
-- Idempotente, depois da 012. Só acrescenta: não altera nenhum lançamento.
--
-- Um gatilho guarda como o lançamento estava antes de ser excluído ou alterado. Cada
-- pessoa lê só o que é seu e ninguém escreve direto. Excluir a conta apaga tudo.
-- Encerrar um ciclo tira lançamentos da lista de propósito (as horas seguem no ciclo
-- novo): isso não vai para a lixeira, senão recuperar contaria as horas em dobro.
--
-- Para voltar atrás:
--   SELECT cron.unschedule('lixeira-limpeza');
--   DROP TRIGGER trg_bh_entries_lixeira ON public.bh_entries;
--   DROP TABLE public.bh_lixeira;
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.bh_lixeira (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lancamento uuid NOT NULL,
  acao text NOT NULL CHECK (acao IN ('excluido', 'alterado')),
  antes jsonb NOT NULL,
  guardado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bh_lixeira_user ON public.bh_lixeira (user_id, id DESC);

ALTER TABLE public.bh_lixeira ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bh_lixeira FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bh_lixeira TO authenticated;

DROP POLICY IF EXISTS bh_lixeira_owner_select ON public.bh_lixeira;
CREATE POLICY bh_lixeira_owner_select
  ON public.bh_lixeira
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id AND guardado_em > now() - interval '90 days');

CREATE OR REPLACE FUNCTION public.bh_guardar_na_lixeira()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Regravar o mesmo conteúdo não é uma alteração
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN RETURN NULL; END IF;
  IF current_setting('bh.virando_ciclo', true) = 'sim' THEN RETURN NULL; END IF;
  -- Encerramento em etapas (sem a função da 009): o ciclo já está no histórico quando os antigos saem
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1 FROM public.bh_params p
     WHERE p.user_id = OLD.user_id
       AND p.archived_cycles @> jsonb_build_array(jsonb_build_object('entries', jsonb_build_array(jsonb_build_object('id', OLD.id))))
  ) THEN RETURN NULL; END IF;
  -- A conta está sendo excluída: não guarda nada
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.user_id) THEN RETURN NULL; END IF;

  INSERT INTO public.bh_lixeira (user_id, lancamento, acao, antes)
  VALUES (OLD.user_id, OLD.id, CASE TG_OP WHEN 'DELETE' THEN 'excluido' ELSE 'alterado' END,
          to_jsonb(OLD) - 'user_id' - 'updated_at');

  -- No máximo 300 por conta: sai o mais antigo
  DELETE FROM public.bh_lixeira l
   WHERE l.user_id = OLD.user_id
     AND l.id <= (SELECT x.id FROM public.bh_lixeira x WHERE x.user_id = OLD.user_id ORDER BY x.id DESC OFFSET 300 LIMIT 1);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- A lixeira nunca impede a pessoa de salvar ou excluir
  RAISE WARNING 'bh_guardar_na_lixeira: %', SQLSTATE;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.bh_guardar_na_lixeira() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bh_entries_lixeira ON public.bh_entries;
CREATE TRIGGER trg_bh_entries_lixeira
  AFTER UPDATE OR DELETE ON public.bh_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.bh_guardar_na_lixeira();

-- Encerramento de ciclo: igual à 009, só avisa o gatilho acima
CREATE OR REPLACE FUNCTION public.bh_virar_ciclo(p_novos jsonb, p_remover jsonb, p_ciclo jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
  mudaram uuid[];
BEGIN
  IF quem IS NULL THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  -- Um encerramento por vez por conta, e ninguém altera as linhas enquanto confere
  PERFORM pg_advisory_xact_lock(hashtext('public.bh_virar_ciclo'), hashtext(quem::text));
  PERFORM 1 FROM public.bh_entries e
    WHERE e.user_id = quem
      AND e.id IN (SELECT r.id FROM jsonb_to_recordset(p_remover) AS r(id uuid))
    FOR UPDATE;

  -- Pedido repetido (a resposta se perdeu): o ciclo já está no histórico e os antigos já saíram.
  -- Não olha os novos: outro aparelho pode tê-los alterado ou excluído nesse meio-tempo.
  IF EXISTS (
       SELECT 1 FROM public.bh_params p, jsonb_array_elements(p.archived_cycles) AS c(item)
        WHERE p.user_id = quem AND c.item ->> 'id' = p_ciclo ->> 'id')
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_to_recordset(p_remover) AS r(id uuid)
         JOIN public.bh_entries e ON e.id = r.id AND e.user_id = quem)
  THEN
    RETURN jsonb_build_object('ok', true, 'repetido', true);
  END IF;

  SELECT array_agg(r.id) INTO mudaram
    FROM jsonb_to_recordset(p_remover) AS r(id uuid, versao timestamptz)
    LEFT JOIN public.bh_entries e ON e.id = r.id AND e.user_id = quem
   WHERE e.id IS NULL
      OR (r.versao IS NOT NULL AND e.updated_at IS DISTINCT FROM r.versao);
  IF mudaram IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'mudaram', to_jsonb(mudaram));
  END IF;

  -- Daqui em diante, o que sai ou muda é do encerramento e não vai para a lixeira
  PERFORM set_config('bh.virando_ciclo', 'sim', true);

  INSERT INTO public.bh_entries AS atual
    (id, user_id, date, title, type, hours, minutes, worked_minutes, multiplier, category, status, expiry, notes)
  SELECT n.id, quem, n.date, n.title, n.type, n.hours, n.minutes, n.worked_minutes, n.multiplier,
         n.category, n.status, n.expiry, n.notes
    FROM jsonb_to_recordset(p_novos) AS n(
      id uuid, date date, title text, type text, hours numeric, minutes integer, worked_minutes integer,
      multiplier numeric, category text, status text, expiry date, notes text)
  ON CONFLICT (id) DO UPDATE SET
    date = excluded.date, title = excluded.title, type = excluded.type, hours = excluded.hours,
    minutes = excluded.minutes, worked_minutes = excluded.worked_minutes, multiplier = excluded.multiplier,
    category = excluded.category, status = excluded.status, expiry = excluded.expiry, notes = excluded.notes;

  DELETE FROM public.bh_entries e
   WHERE e.user_id = quem
     AND e.id IN (SELECT r.id FROM jsonb_to_recordset(p_remover) AS r(id uuid));
  PERFORM set_config('bh.virando_ciclo', '', true);

  -- Histórico: o ciclo encerrado entra na lista (uma vez só)
  UPDATE public.bh_params p
     SET archived_cycles = jsonb_build_array(p_ciclo) || (
           SELECT coalesce(jsonb_agg(c.item ORDER BY c.ordem), '[]'::jsonb)
             FROM jsonb_array_elements(p.archived_cycles) WITH ORDINALITY AS c(item, ordem)
            WHERE c.item ->> 'id' IS DISTINCT FROM p_ciclo ->> 'id')
   WHERE p.user_id = quem AND p_ciclo IS NOT NULL;

  RETURN jsonb_build_object('ok', true, 'versoes', (
    SELECT coalesce(jsonb_object_agg(e.id, e.updated_at), '{}'::jsonb)
      FROM public.bh_entries e
     WHERE e.user_id = quem
       AND e.id IN (SELECT n.id FROM jsonb_to_recordset(p_novos) AS n(id uuid))));
END;
$$;

REVOKE ALL ON FUNCTION public.bh_virar_ciclo(jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_virar_ciclo(jsonb, jsonb, jsonb) TO authenticated;

-- Todo dia de madrugada, apaga o que passou de 90 dias
SELECT cron.schedule('lixeira-limpeza', '23 6 * * *',
  $$DELETE FROM public.bh_lixeira WHERE guardado_em < now() - interval '90 days'$$);

NOTIFY pgrst, 'reload schema';
