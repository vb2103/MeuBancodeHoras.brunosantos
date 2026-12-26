-- ============================================================================
-- MIGRAÇÃO 009: versão de cada lançamento, para um aparelho não apagar o que outro fez
-- Idempotente, depois da 007. Só acrescenta: não altera o conteúdo dos lançamentos.
-- O app funciona com ou sem esta migração; sem ela, uma alteração feita sem
-- internet continua podendo substituir outra mais nova.
-- ============================================================================

-- 1. Data da última alteração, sempre a do servidor. As linhas que já existem
--    recebem o momento em que a migração foi aplicada.
ALTER TABLE public.bh_entries
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.bh_touch_entry_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.updated_at := clock_timestamp();
  ELSIF (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN
    -- Regravar o mesmo conteúdo não é uma versão nova
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.bh_touch_entry_updated_at() FROM PUBLIC, anon, authenticated;

-- O nome vem depois de trg_bh_entries_sync_minutes: compara o que será gravado de fato
DROP TRIGGER IF EXISTS trg_bh_entries_touch_updated_at ON public.bh_entries;
CREATE TRIGGER trg_bh_entries_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.bh_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.bh_touch_entry_updated_at();

-- 2. Encerramento de ciclo em um passo só: ou arquiva o ciclo, grava o novo e
--    retira os lançamentos antigos, ou não faz nada (quando algum deles mudou ou
--    sumiu). Roda com as permissões de quem chama: o RLS continua valendo.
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
