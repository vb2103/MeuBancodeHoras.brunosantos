-- ============================================================================
-- MIGRAÇÃO 017: a pessoa exclui a própria conta pelo app
-- Idempotente, depois da 016. Ao ser aplicada só cria duas funções: nenhum dado muda.
--
-- bh_excluir_conta() exclui sempre e só a conta de quem chama (auth.uid()). Saem juntos o
-- cadastro e tudo o que aponta para ele (lançamentos, regra, ciclos, lixeira, avisos e uso),
-- mais as sugestões enviadas com a conta. É uma transação: ou sai tudo, ou nada.
-- O banco confere, sem depender da tela:
--   BH001  a senha não foi confirmada nos últimos 10 minutos;
--   BH002  a conta tem verificação em duas etapas e a sessão não passou pelo código;
--   BH003  a conta administra o app (sairia junto o acesso ao painel).
-- Devolve true quando excluiu e false quando a conta já não existia (pedido repetido).
--
-- Para voltar atrás (a opção some do app; contas já excluídas não voltam):
--   DROP FUNCTION public.bh_excluir_conta();
--   DROP FUNCTION public.bh_excluir_conta_pronto();
--   NOTIFY pgrst, 'reload schema';
-- ============================================================================

-- Sem estes acessos a função falharia na hora de excluir: melhor saber agora
DO $$
BEGIN
  IF NOT has_table_privilege('auth.users', 'SELECT') OR NOT has_table_privilege('auth.users', 'DELETE')
     OR NOT has_table_privilege('auth.mfa_factors', 'SELECT') THEN
    RAISE EXCEPTION 'Este usuário do banco não pode ler auth.mfa_factors ou excluir em auth.users.';
  END IF;
  IF NOT (SELECT r.rolbypassrls OR r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user) THEN
    RAISE EXCEPTION 'Aplique com o usuário postgres do Supabase (precisa ignorar o RLS).';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.bh_excluir_conta()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
-- Se um dia o RLS passar a esconder linhas desta função, ela falha em vez de excluir pela metade
SET row_security = off
AS $$
DECLARE
  quem uuid := auth.uid();
  dados jsonb := auth.jwt();
  senha_em numeric;
BEGIN
  IF quem IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = quem) THEN RETURN false; END IF;

  IF EXISTS (SELECT 1 FROM bh_private.admins a WHERE a.user_id = quem) THEN
    RAISE EXCEPTION 'Esta conta administra o app e não pode ser excluída por aqui.' USING ERRCODE = 'BH003';
  END IF;

  -- Quando a senha foi digitada, segundo o próprio serviço de login
  SELECT max(CASE WHEN jsonb_typeof(m.item -> 'timestamp') = 'number' THEN (m.item ->> 'timestamp')::numeric END)
    INTO senha_em
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(dados -> 'amr') = 'array' THEN dados -> 'amr' ELSE '[]'::jsonb END) AS m(item)
   WHERE m.item ->> 'method' = 'password';
  IF senha_em IS NULL OR senha_em < extract(epoch FROM now()) - 600 THEN
    RAISE EXCEPTION 'Confirme a senha de novo para excluir a conta.' USING ERRCODE = 'BH001';
  END IF;

  IF coalesce(dados ->> 'aal', '') <> 'aal2'
     AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = quem AND f.status::text = 'verified') THEN
    RAISE EXCEPTION 'Falta o código da verificação em duas etapas.' USING ERRCODE = 'BH002';
  END IF;

  -- As sugestões não saem sozinhas: ficariam sem dono
  DELETE FROM public.bh_feedback f WHERE f.user_id = quem;
  DELETE FROM auth.users u WHERE u.id = quem;
  RETURN FOUND;
END;
$$;

-- O app só mostra a opção quando esta função responde
CREATE OR REPLACE FUNCTION public.bh_excluir_conta_pronto()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT auth.uid() IS NOT NULL $$;

REVOKE ALL ON FUNCTION public.bh_excluir_conta(), public.bh_excluir_conta_pronto() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_excluir_conta(), public.bh_excluir_conta_pronto() TO authenticated;

NOTIFY pgrst, 'reload schema';
