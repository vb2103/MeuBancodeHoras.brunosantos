# SaldoHoras — Documento de Produto (`PRODUCT.md`)

## Visão Geral
**SaldoHoras** é um aplicativo web estático (PWA) mobile-first projetado para trabalhadores brasileiros acompanharem seu **banco de horas em tempo real (`HH:MM`)** — sem valores monetários e sem jargões contábeis complexos.

## Enquadramento de Experiência (`Operate` Mode)
O produto opera como uma ferramenta utilitária diária:
- **Clareza e previsibilidade acima de ornamento:** números tabulares (`JetBrains Mono`), alto contraste entre ganhos (esmeralda), folgas/saídas (rosa) e prazos vencendo (âmbar).
- **Zero fricção em movimento:** registro pelo ponto (`Entrada`, `Saída`, turno noturno cruzando meia-noite e desconto de intervalo), atalhos rápidos (`30m`, `1h`, `2h`, `Meio dia`, `1 dia`) e consulta por card no celular.
- **Uso leigo seguro:** onboarding de 2 passos, saldo inicial ajustável, baixa limpa de horas vencidas mantendo trilha de auditoria e toast com botão `Desfazer` após exclusões.

## Regras de Negócio Imutáveis
1. **Precisão em minutos inteiros (`HH:MM`):** toda conversão usa aritmética inteira de minutos.
2. **Multiplicadores sindicais (SINDPD-SP e catálogo):** feriado trabalhado no perfil SINDPD-SP aplica fator `1.4x` (`+40%`), ex.: `08:00` trabalhadas = `+11:12` no banco.
3. **Ordem FIFO de vencimento:** débitos/folgas consomem sempre os créditos abertos que vencem mais cedo, começando pelos já vencidos. Horas vencidas continuam no saldo até a folga ser realizada (ou até baixa manual); folga apenas prevista para depois do prazo não encerra o crédito nem esconde o alerta.
4. **Integridade no Supabase:** `minutes` (`NOT NULL`) e `daily_minutes` (`NOT NULL`) devem estar sempre presentes; RLS garante isolamento por `auth.uid() = user_id`.
5. **Resiliência offline e subpath:** fila local sincronizada automaticamente quando a rede retorna; caminhos relativos (`./`) obrigatórios para GitHub Pages.

## Fluxos Principais
1. **Extrato Cronológico:** Hero Card mobile / 4 KPIs desktop, barra de vencimento FIFO, busca com filtro rápido e detalhe em bottom sheet.
2. **Gráficos & Simulador:** Simulador de dias de folga + meta de folga (quanto falta, sem incentivar hora extra) + alerta de saldo negativo + linha do tempo de vencimentos + gráficos analíticos (`Chart.js`).
3. **Comunicação RH & Exportação:** Comparação com o saldo que a empresa mostrou, com possíveis motivos da diferença (nunca aponta culpado nem lança nada sozinho). Modelos prontos para WhatsApp/E-mail, impressão nativa offline, PDF oficial, Excel `.xlsx`, CSV, XML estruturado (SHA-256) e Agenda `.ics`.
4. **Conta & Parâmetros:** Perfil, senha forte, regras por sindicato/área/UF, calendário nacional/estadual de feriados e backup JSON. A pessoa pode excluir a própria conta: apaga tudo, em todos os aparelhos, sem volta.

## Página inicial
- **Para quem é:** quem faz hora extra e nunca ouviu falar em sistema de ponto. Em uma tela a pessoa entende o que o app faz e começa sem conta.
- **Ordem:** a frase, os três passos (anotou, somou, pediu a folga), o vídeo, no que mais ajuda e as dúvidas.
- **Fica de fora:** regra de sindicato, porcentagem, simulador e lista de recursos. Isso está no app, para quem procurar.
- **Sem conta, com franqueza:** ao lado do botão, a página diz que as horas ficam só no aparelho e podem se perder.
