-- ============================================================================
-- MIGRAÇÃO 014: última conferência com a empresa e meta de folga
-- Idempotente. Só acrescenta uma coluna em bh_params, com as regras de acesso de sempre
-- (cada conta lê e grava só a própria linha). Nenhum lançamento muda.
-- O app funciona sem esta migração: a conferência e a meta ficam só no aparelho.
-- ============================================================================

ALTER TABLE public.bh_params
  ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.bh_params DROP CONSTRAINT IF EXISTS bh_params_extras_check;
ALTER TABLE public.bh_params
  ADD CONSTRAINT bh_params_extras_check
  CHECK (jsonb_typeof(extras) = 'object' AND octet_length(extras::text) <= 4000);

NOTIFY pgrst, 'reload schema';
