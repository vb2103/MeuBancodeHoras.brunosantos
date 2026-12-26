-- ============================================================================
-- MIGRAÇÃO 013: painel do administrador mais completo
-- Idempotente, depois da 012. Não altera lançamentos nem dados de usuários.
--
-- 1. A conta de quem administra e as contas de teste saem dos números.
--    Contas de teste são cadastradas à parte, pelo painel do Supabase:
--      INSERT INTO bh_private.contas_teste (user_id) SELECT id FROM auth.users WHERE email = '...';
-- 2. A lista de contas diz onde cada uma parou e se ligou o aviso no celular.
-- Continua sem devolver conteúdo de lançamentos, observações ou saldo.
-- ============================================================================

CREATE TABLE IF NOT EXISTS bh_private.contas_teste (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE bh_private.contas_teste ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bh_private.contas_teste FROM PUBLIC, anon, authenticated;

-- Uma linha por conta: é daqui que saem a lista e os totais, para os dois sempre baterem
CREATE OR REPLACE FUNCTION bh_private.painel_contas()
RETURNS TABLE (
  id uuid, email text, cadastrado_em timestamptz, confirmado boolean, ultimo_login timestamptz,
  ultimo_uso timestamptz, lancamentos bigint, dias_de_uso bigint,
  plataforma text, versao_app text, fora text, avisos bigint, paradas text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT b.id, b.email, b.criada, b.confirmado, b.login, b.uso, b.total, b.dias,
         b.plataforma, b.versao_app, b.fora, b.avisos,
         array_remove(ARRAY[
           CASE WHEN NOT b.confirmado THEN 'sem_confirmar_email' END,
           CASE WHEN b.confirmado AND b.total = 0 THEN 'confirmou_e_nunca_lancou' END,
           CASE WHEN b.dias_lancando = 1 THEN 'lancou_em_um_dia_so' END,
           CASE WHEN b.total > 0 AND b.uso <= now() - interval '30 days' THEN 'sem_usar_ha_30_dias' END
         ], NULL)
    FROM (
      SELECT u.id, u.email::text AS email, u.created_at AS criada,
             u.email_confirmed_at IS NOT NULL AS confirmado, u.last_sign_in_at AS login,
             greatest(u.last_sign_in_at, us.visto_em, en.ultimo) AS uso,
             coalesce(en.total, 0) AS total, coalesce(en.dias, 0) AS dias_lancando,
             coalesce(us.dias, 0) AS dias, us.plataforma, us.versao_app,
             CASE WHEN EXISTS (SELECT 1 FROM bh_private.admins a WHERE a.user_id = u.id) THEN 'admin'
                  WHEN EXISTS (SELECT 1 FROM bh_private.contas_teste t WHERE t.user_id = u.id) THEN 'teste'
             END AS fora,
             (SELECT count(*) FROM bh_private.aviso_aparelhos v WHERE v.user_id = u.id) AS avisos
        FROM auth.users u
        LEFT JOIN LATERAL (
          SELECT count(*) AS total, max(e.created_at) AS ultimo,
                 count(DISTINCT (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date) AS dias
            FROM public.bh_entries e WHERE e.user_id = u.id) en ON true
        LEFT JOIN LATERAL (
          SELECT x.visto_em, x.plataforma, x.versao_app, count(*) OVER () AS dias
            FROM bh_private.uso x WHERE x.user_id = u.id
           ORDER BY x.visto_em DESC LIMIT 1) us ON true
    ) b;
$$;

-- Mudou o que a função devolve: precisa ser recriada
DROP FUNCTION IF EXISTS public.bh_painel_usuarios();
CREATE FUNCTION public.bh_painel_usuarios()
RETURNS TABLE (
  email text, cadastrado_em timestamptz, confirmado boolean, ultimo_login timestamptz,
  ultimo_uso timestamptz, lancamentos bigint, dias_de_uso bigint,
  plataforma text, versao_app text, fora text, avisos bigint, paradas text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_admin();
  RETURN QUERY
  SELECT c.email, c.cadastrado_em, c.confirmado, c.ultimo_login, c.ultimo_uso, c.lancamentos,
         c.dias_de_uso, c.plataforma, c.versao_app, c.fora, c.avisos, c.paradas
    FROM bh_private.painel_contas() c
   ORDER BY c.ultimo_uso DESC NULLS LAST, c.cadastrado_em DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_painel_resumo()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  resultado jsonb;
BEGIN
  PERFORM bh_private.exigir_admin();

  WITH contas AS MATERIALIZED (
    SELECT * FROM bh_private.painel_contas() c WHERE c.fora IS NULL
  ),
  semanas AS (
    SELECT s::date AS semana
      FROM generate_series(
             date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') - interval '11 weeks',
             date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo'),
             interval '1 week') AS s
  ),
  ultimo_aparelho AS (
    SELECT DISTINCT ON (x.user_id) x.user_id, x.plataforma, x.versao_app
      FROM bh_private.uso x JOIN contas c ON c.id = x.user_id
     WHERE x.dia > current_date - 30
     ORDER BY x.user_id, x.visto_em DESC
  )
  SELECT jsonb_build_object(
    'gerado_em', now(),
    'registro_de_uso_desde', (SELECT min(x.dia) FROM bh_private.uso x JOIN contas c ON c.id = x.user_id),
    'totais', (SELECT jsonb_build_object(
        'contas', count(*),
        'confirmadas', count(*) FILTER (WHERE confirmado),
        'novas_30_dias', count(*) FILTER (WHERE cadastrado_em > now() - interval '30 days'),
        'ativas_7_dias', count(*) FILTER (WHERE ultimo_uso > now() - interval '7 days'),
        'ativas_30_dias', count(*) FILTER (WHERE ultimo_uso > now() - interval '30 days'),
        'com_lancamento', count(*) FILTER (WHERE lancamentos > 0),
        'com_aviso', count(*) FILTER (WHERE avisos > 0),
        'lancamentos', coalesce(sum(lancamentos), 0))
      FROM contas),
    'paradas', (SELECT jsonb_build_object(
        'sem_confirmar_email', count(*) FILTER (WHERE 'sem_confirmar_email' = ANY (paradas)),
        'confirmou_e_nunca_lancou', count(*) FILTER (WHERE 'confirmou_e_nunca_lancou' = ANY (paradas)),
        'lancou_em_um_dia_so', count(*) FILTER (WHERE 'lancou_em_um_dia_so' = ANY (paradas)),
        'sem_usar_ha_30_dias', count(*) FILTER (WHERE 'sem_usar_ha_30_dias' = ANY (paradas)))
      FROM contas),
    'semanas', (SELECT jsonb_agg(jsonb_build_object(
        'semana', s.semana,
        'cadastros', (SELECT count(*) FROM contas c WHERE
            date_trunc('week', c.cadastrado_em AT TIME ZONE 'America/Sao_Paulo')::date = s.semana),
        'ativas', (SELECT count(DISTINCT x.user_id) FROM bh_private.uso x JOIN contas c ON c.id = x.user_id WHERE
            date_trunc('week', x.dia::timestamp)::date = s.semana),
        'lancamentos', (SELECT count(*) FROM public.bh_entries e JOIN contas c ON c.id = e.user_id WHERE
            date_trunc('week', e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = s.semana)
      ) ORDER BY s.semana) FROM semanas s),
    'aparelhos', (SELECT coalesce(jsonb_object_agg(plataforma, n), '{}'::jsonb) FROM
        (SELECT plataforma, count(*) AS n FROM ultimo_aparelho GROUP BY plataforma) a),
    'versoes', (SELECT coalesce(jsonb_object_agg(versao_app, n), '{}'::jsonb) FROM
        (SELECT versao_app, count(*) AS n FROM ultimo_aparelho GROUP BY versao_app) v),
    -- Erro vale em qualquer conta, menos nas de teste
    'erros', (SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.ultimo DESC), '[]'::jsonb) FROM
        (SELECT mensagem, onde, versao_app, count(*) AS vezes,
                count(DISTINCT user_id) AS contas, max(criado_em) AS ultimo
           FROM bh_private.erros r
          WHERE criado_em > now() - interval '30 days'
            AND NOT EXISTS (SELECT 1 FROM bh_private.contas_teste t WHERE t.user_id = r.user_id)
          GROUP BY mensagem, onde, versao_app
          ORDER BY max(criado_em) DESC LIMIT 50) g)
  ) INTO resultado;

  RETURN resultado;
END;
$$;

REVOKE ALL ON FUNCTION bh_private.painel_contas() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bh_painel_usuarios(), public.bh_painel_resumo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_painel_usuarios(), public.bh_painel_resumo() TO authenticated;
