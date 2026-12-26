-- ============================================================================
-- MIGRAÇÃO 008: Painel do administrador (uso, usuários, sugestões e erros)
-- Idempotente, depois da 007. Só acrescenta: não altera dados existentes.
--
-- Quem é administrador fica em bh_private.admins, que a API não expõe.
-- O cadastro é feito à parte, pelo painel do Supabase, e não entra no repositório:
--   INSERT INTO bh_private.admins (user_id) SELECT id FROM auth.users WHERE email = '...';
-- Os dados do painel exigem sessão com verificação em duas etapas (aal2).
-- Nenhuma função devolve conteúdo de lançamentos, observações ou saldo.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS bh_private;
REVOKE ALL ON SCHEMA bh_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS bh_private.admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Um registro por conta por dia de uso, guardado por 400 dias
CREATE TABLE IF NOT EXISTS bh_private.uso (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dia date NOT NULL,
  visto_em timestamptz NOT NULL DEFAULT now(),
  plataforma text NOT NULL CHECK (plataforma IN ('mobile', 'desktop')),
  versao_app text NOT NULL,
  PRIMARY KEY (user_id, dia)
);

-- Falhas do app no aparelho, guardadas por 90 dias
CREATE TABLE IF NOT EXISTS bh_private.erros (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  criado_em timestamptz NOT NULL DEFAULT now(),
  mensagem text NOT NULL,
  onde text NOT NULL,
  plataforma text NOT NULL CHECK (plataforma IN ('mobile', 'desktop')),
  versao_app text NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_erros_user_dia ON bh_private.erros (user_id, criado_em);
CREATE INDEX IF NOT EXISTS idx_erros_criado ON bh_private.erros (criado_em);

ALTER TABLE bh_private.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE bh_private.uso ENABLE ROW LEVEL SECURITY;
ALTER TABLE bh_private.erros ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA bh_private FROM PUBLIC, anon, authenticated;

-- Sugestões: marcar como resolvida (só o painel altera)
ALTER TABLE public.bh_feedback ADD COLUMN IF NOT EXISTS resolvido boolean NOT NULL DEFAULT false;

DROP POLICY IF EXISTS bh_feedback_insert_authenticated ON public.bh_feedback;
CREATE POLICY bh_feedback_insert_authenticated
  ON public.bh_feedback FOR INSERT TO authenticated
  WITH CHECK ((user_id IS NULL OR user_id = (select auth.uid())) AND resolvido = false);

DROP POLICY IF EXISTS bh_feedback_insert_anon ON public.bh_feedback;
CREATE POLICY bh_feedback_insert_anon
  ON public.bh_feedback FOR INSERT TO anon
  WITH CHECK (user_id IS NULL AND resolvido = false);

-- A tabela força RLS também para o dono (ver 006)
DROP POLICY IF EXISTS bh_feedback_update_dono ON public.bh_feedback;
CREATE POLICY bh_feedback_update_dono
  ON public.bh_feedback FOR UPDATE TO CURRENT_USER
  USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------- Permissão ---

-- Só responde sobre a própria conta: serve para o app mostrar o item "Painel"
CREATE OR REPLACE FUNCTION public.bh_sou_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM bh_private.admins a WHERE a.user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION bh_private.exigir_admin()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bh_private.admins a WHERE a.user_id = auth.uid())
     OR coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- ----------------------------------------------- Registro de uso e de erros ---

CREATE OR REPLACE FUNCTION public.bh_registrar_uso(p_plataforma text, p_versao text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL OR p_plataforma IS NULL OR p_plataforma NOT IN ('mobile', 'desktop') THEN
    RETURN;
  END IF;
  INSERT INTO bh_private.uso AS u (user_id, dia, plataforma, versao_app)
  VALUES (quem, (now() AT TIME ZONE 'America/Sao_Paulo')::date, p_plataforma,
          left(coalesce(p_versao, ''), 24))
  ON CONFLICT (user_id, dia) DO UPDATE
    SET visto_em = now(), plataforma = excluded.plataforma, versao_app = excluded.versao_app;
  DELETE FROM bh_private.uso WHERE user_id = quem AND dia < current_date - 400;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_registrar_erro(
  p_mensagem text, p_onde text, p_plataforma text, p_versao text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quem uuid := auth.uid();
BEGIN
  IF quem IS NULL OR p_plataforma IS NULL OR p_plataforma NOT IN ('mobile', 'desktop')
     OR btrim(coalesce(p_mensagem, '')) = '' THEN
    RETURN;
  END IF;
  -- Até 20 por conta em 24 horas, para um erro em repetição não encher o banco
  IF (SELECT count(*) FROM bh_private.erros e
       WHERE e.user_id = quem AND e.criado_em > now() - interval '1 day') >= 20 THEN
    RETURN;
  END IF;
  INSERT INTO bh_private.erros (user_id, mensagem, onde, plataforma, versao_app)
  VALUES (quem,
          -- e-mails que apareçam no texto do erro não são guardados
          regexp_replace(left(p_mensagem, 300), '[^[:space:]@]+@[^[:space:]@]+', '[e-mail]', 'g'),
          left(coalesce(p_onde, ''), 120), p_plataforma, left(coalesce(p_versao, ''), 24));
  DELETE FROM bh_private.erros WHERE criado_em < now() - interval '90 days';
END;
$$;

-- ------------------------------------------------------------------- Painel ---

CREATE OR REPLACE FUNCTION public.bh_painel_usuarios()
RETURNS TABLE (
  email text, cadastrado_em timestamptz, confirmado boolean, ultimo_login timestamptz,
  ultimo_uso timestamptz, lancamentos bigint, dias_de_uso bigint,
  plataforma text, versao_app text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_admin();
  RETURN QUERY
  SELECT u.email::text, u.created_at, u.email_confirmed_at IS NOT NULL, u.last_sign_in_at,
         greatest(u.last_sign_in_at, us.visto_em, en.ultimo),
         coalesce(en.total, 0), coalesce(us.dias, 0), us.plataforma, us.versao_app
    FROM auth.users u
    LEFT JOIN LATERAL (
      SELECT count(*) AS total, max(e.created_at) AS ultimo
        FROM public.bh_entries e WHERE e.user_id = u.id) en ON true
    LEFT JOIN LATERAL (
      SELECT x.visto_em, x.plataforma, x.versao_app,
             count(*) OVER () AS dias
        FROM bh_private.uso x WHERE x.user_id = u.id
       ORDER BY x.visto_em DESC LIMIT 1) us ON true
   ORDER BY 5 DESC NULLS LAST, u.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_painel_resumo()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  resultado jsonb;
BEGIN
  PERFORM bh_private.exigir_admin();

  WITH contas AS (
    SELECT u.id, u.created_at, u.email_confirmed_at,
           greatest(u.last_sign_in_at,
                    (SELECT max(x.visto_em) FROM bh_private.uso x WHERE x.user_id = u.id),
                    (SELECT max(e.created_at) FROM public.bh_entries e WHERE e.user_id = u.id)
           ) AS ultimo_uso,
           (SELECT count(*) FROM public.bh_entries e WHERE e.user_id = u.id) AS lancamentos,
           (SELECT count(DISTINCT (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date)
              FROM public.bh_entries e WHERE e.user_id = u.id) AS dias_lancando
      FROM auth.users u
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
      FROM bh_private.uso x
     WHERE x.dia > current_date - 30
     ORDER BY x.user_id, x.visto_em DESC
  )
  SELECT jsonb_build_object(
    'gerado_em', now(),
    'registro_de_uso_desde', (SELECT min(dia) FROM bh_private.uso),
    'totais', (SELECT jsonb_build_object(
        'contas', count(*),
        'confirmadas', count(*) FILTER (WHERE email_confirmed_at IS NOT NULL),
        'novas_30_dias', count(*) FILTER (WHERE created_at > now() - interval '30 days'),
        'ativas_7_dias', count(*) FILTER (WHERE ultimo_uso > now() - interval '7 days'),
        'ativas_30_dias', count(*) FILTER (WHERE ultimo_uso > now() - interval '30 days'),
        'com_lancamento', count(*) FILTER (WHERE lancamentos > 0),
        'lancamentos', coalesce(sum(lancamentos), 0))
      FROM contas),
    'paradas', (SELECT jsonb_build_object(
        'sem_confirmar_email', count(*) FILTER (WHERE email_confirmed_at IS NULL),
        'confirmou_e_nunca_lancou',
          count(*) FILTER (WHERE email_confirmed_at IS NOT NULL AND lancamentos = 0),
        'lancou_em_um_dia_so', count(*) FILTER (WHERE dias_lancando = 1),
        'sem_usar_ha_30_dias', count(*) FILTER (
          WHERE lancamentos > 0 AND ultimo_uso <= now() - interval '30 days'))
      FROM contas),
    'semanas', (SELECT jsonb_agg(jsonb_build_object(
        'semana', s.semana,
        'cadastros', (SELECT count(*) FROM auth.users u WHERE
            date_trunc('week', u.created_at AT TIME ZONE 'America/Sao_Paulo')::date = s.semana),
        'ativas', (SELECT count(DISTINCT x.user_id) FROM bh_private.uso x WHERE
            date_trunc('week', x.dia::timestamp)::date = s.semana),
        'lancamentos', (SELECT count(*) FROM public.bh_entries e WHERE
            date_trunc('week', e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = s.semana)
      ) ORDER BY s.semana) FROM semanas s),
    'aparelhos', (SELECT coalesce(jsonb_object_agg(plataforma, n), '{}'::jsonb) FROM
        (SELECT plataforma, count(*) AS n FROM ultimo_aparelho GROUP BY plataforma) a),
    'versoes', (SELECT coalesce(jsonb_object_agg(versao_app, n), '{}'::jsonb) FROM
        (SELECT versao_app, count(*) AS n FROM ultimo_aparelho GROUP BY versao_app) v),
    'erros', (SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.ultimo DESC), '[]'::jsonb) FROM
        (SELECT mensagem, onde, versao_app, count(*) AS vezes,
                count(DISTINCT user_id) AS contas, max(criado_em) AS ultimo
           FROM bh_private.erros
          WHERE criado_em > now() - interval '30 days'
          GROUP BY mensagem, onde, versao_app
          ORDER BY max(criado_em) DESC LIMIT 50) g)
  ) INTO resultado;

  RETURN resultado;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_painel_sugestoes()
RETURNS TABLE (
  id uuid, tipo text, mensagem text, plataforma text, versao_app text,
  enviado_em timestamptz, email text, resolvido boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_admin();
  RETURN QUERY
  SELECT f.id, f.tipo, f.mensagem, f.plataforma, f.versao_app, f.created_at,
         u.email::text, f.resolvido
    FROM public.bh_feedback f
    LEFT JOIN auth.users u ON u.id = f.user_id
   ORDER BY f.resolvido, f.created_at DESC
   LIMIT 200;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_painel_resolver(p_id uuid, p_resolvido boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM bh_private.exigir_admin();
  UPDATE public.bh_feedback f SET resolvido = coalesce(p_resolvido, false) WHERE f.id = p_id;
END;
$$;

-- --------------------------------------------------------- Quem pode chamar ---

REVOKE ALL ON FUNCTION bh_private.exigir_admin() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
  public.bh_sou_admin(),
  public.bh_registrar_uso(text, text),
  public.bh_registrar_erro(text, text, text, text),
  public.bh_painel_usuarios(),
  public.bh_painel_resumo(),
  public.bh_painel_sugestoes(),
  public.bh_painel_resolver(uuid, boolean)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.bh_sou_admin(),
  public.bh_registrar_uso(text, text),
  public.bh_registrar_erro(text, text, text, text),
  public.bh_painel_usuarios(),
  public.bh_painel_resumo(),
  public.bh_painel_sugestoes(),
  public.bh_painel_resolver(uuid, boolean)
TO authenticated;
