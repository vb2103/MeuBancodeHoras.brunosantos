-- ============================================================================
-- MIGRAÇÃO 010: andamento da folga prevista (já pedi / aprovada)
-- Idempotente, depois da 009. Só acrescenta uma coluna vazia: nenhum lançamento muda.
-- É anotação de quem usa o app: ninguém é avisado e ninguém mais enxerga (RLS de sempre).
-- O app funciona sem esta migração enquanto ninguém marcar uma folga como pedida.
-- ============================================================================

ALTER TABLE public.bh_entries
  ADD COLUMN IF NOT EXISTS leave_stage text;

ALTER TABLE public.bh_entries DROP CONSTRAINT IF EXISTS bh_entries_leave_stage_check;
ALTER TABLE public.bh_entries
  ADD CONSTRAINT bh_entries_leave_stage_check CHECK (leave_stage IN ('requested', 'approved'));

NOTIFY pgrst, 'reload schema';
