# SaldoHoras — Contexto Permanente do Projeto

## Arquitetura & Hospedagem
- **Aplicação:** SaldoHoras — Controle de Banco de Horas, Feriados & Folgas.
- **Hospedagem:** GitHub Pages (`vb2103/MeuBancodeHoras.brunosantos`, branch `main`), 100% estática via ES Modules (`<script type="module">`) sem exigir runtime de servidor.
- **Caminhos:** Sempre usar caminhos relativos (`./`) para assets, `manifest.json`, `sw.js` e imports ES devido ao subpath `/MeuBancodeHoras.brunosantos/` no GitHub Pages.
- **Backend:** Supabase (`https://opctsxkugbljvghcgnvj.supabase.co`), tabelas `public.bh_params` e `public.bh_entries` com RLS (`auth.uid() = user_id`).

## Estrutura de Módulos
- `js/config.js`: Credenciais públicas Supabase, UFs, chaves de storage e utilitários de data local (`America/Sao_Paulo` / fuso do navegador).
- `js/time.js`: Motor puro em minutos inteiros (`HH:MM`), parser flexível (`01:30`, `1.5`, `90m`), cálculos de saldo, multiplicadores e ordenação determinística.
- `js/rules-catalog.js`: Catálogo de Sindicatos e Ramos de Empresa (jornada, multiplicadores, validade, UF).
- `js/holidays.js`: Calendário dinâmico de feriados brasileiros (BrasilAPI + cache `localStorage` + cálculo algorítmico offline de Páscoa/móveis/estaduais).
- `js/db.js`: Camada de acesso ao Supabase (mapeamento completo incluindo `minutes`, `worked_minutes`, `multiplier`, `category`, `daily_minutes`, regras sindicais e upsert em lote).
- `js/auth.js`: Fluxos Supabase Auth com filtro de eventos (`onAuthStateChange`).
- `js/modals.js`: Modais próprios acessíveis (confirmação sem `window.confirm`, lançamento, parâmetros), suporte a `ESC`, backdrop e tema claro/escuro.
- `js/charts.js`: Gráficos Chart.js em `HH:MM` adaptados ao tema.
- `js/links.js` e `js/rule-link.js`: O que chega por link (regra de um colega em `?regra=`, horas da página de prazo em `?dia=`, `?prazo=`, `?h=` e `?m=`) e a janela de passar ou receber uma regra. É dado de fora: só entra o que passa na validação, e nada é aplicado sem a pessoa confirmar.
- `js/export.js` e `js/export-modal.js`: Exportação PDF, CSV, Excel, JSON com validação rigorosa. Só são baixados quando a pessoa exporta ou importa. PDF, Excel e impressão saem do mesmo `buildReport`: mudou uma frase ou conta ali, muda nos três. No Excel, hora vai como hora de verdade; saldo, que pode ser negativo, vai como texto e em decimal. No ciclo encerrado, `closedOn` faz os prazos contarem do dia do encerramento.
- `js/messages.js`: Textos de e-mail e WhatsApp para o RH e cópia para a área de transferência.
- `js/quick-entry.js`: Último ponto usado (guardado só no aparelho, por conta) e "Repetir o último".
- `js/past-planned.js`: Cartão "Você tirou essa folga?", para previstos cuja data já passou. Só a pessoa confirma, muda ou exclui.
- `js/push.js`: Aviso no celular antes de as horas vencerem (liga, desliga e reenvia as datas quando mudam) e cadastro do lembrete. Só vão para a nuvem o endereço do aparelho, as datas e os dias e a hora do lembrete.
- `js/lembrete.js`: Janela do lembrete para anotar as horas (dias da semana e hora cheia).
- `js/lixeira.js`: Lixeira de 90 dias. Recuperar usa a gravação normal do app (`restoreDeletedEntry` e `saveEntry`), nunca grava direto.
- `js/excluir-conta.js`: Janela "Excluir minha conta" (em Perfil e senha) e a conferência de que a conta não existe mais. Quem exclui é o banco (migração 017).
- `js/extras.js` e `js/extras-ui.js`: Conferência do saldo com a empresa e meta de folga (contas num, tela no outro). Ficam em `settings.extras` (coluna `extras`, migração 014); entre aparelhos vale a gravação mais nova de cada uma.
- `js/usage.js`: Registro mínimo de manutenção (dia de uso e erros do app), sem lançamentos, horas nem texto da pessoa.
- `js/two-step.js`: Segundo código (aplicativo autenticador), pedido no painel e ao trocar senha ou e-mail de quem o ativou.
- `painel/painel.js`: Painel de quem administra. Fica fora de `js/` e da lista do `sw.js` de propósito: só é baixado na conta de administrador. O acesso é decidido no banco (migração 008), nunca na tela.
- `js/inicio.js`: Entrada (o `js/app.js` só aponta para ele, por causa de páginas antigas): confere se página e arquivos são da mesma versão e abre o `main.js`.
- `js/main.js`: Orquestração da UI, filtros e estado da aplicação.
- `js/telas.js`: Telas de dentro do app (`.s-tela`): abrir, fechar, Voltar, barra Início/Anotar/Mais e dobras. O Início fica sempre embaixo.
- `js/telas1.js`: Feriados, Simular folga, Horas que vencem e Gráficos. CSS em `assets/simples-telas1.css`.
- `js/telas2.js`: Mensagem para o RH, Regra e saldo inicial, primeira configuração e Ajuda. CSS em `assets/simples-telas2.css`.
- `assets/simples.css`: Estilo comum das telas (classes `s-`).

## Site: inicial (`index.html`), Como usar (`manuais/`) e prazo (`quando-vence/`)
- **Páginas simples:** o texto está todo no HTML e aparece sem JavaScript; dúvidas em `<details>`, vídeo como link para o arquivo. `js/cabecalho.js` cuida de tema e de quem já usa nas três; `js/inicial.js`, do vídeo da inicial; `js/video.js`, do vídeo com legenda; `js/guia.js` e `js/manuais.js`, só de `manuais/`.
- **Estilo:** `assets/landing.css` é escrito à mão, sem Tailwind, e vale para as três. O que é de uma página só fica em `assets/manuais.css` e `quando-vence/pagina.css`.
- **Não gere de novo o `assets/tailwind.css` por causa do site.** Ele é do app, mas o `tailwind.config.js` também lê a inicial: gerado agora, o app pode perder estilos. Se precisar, confira o app inteiro depois.
- **Quem é a pessoa:** o script do alto de cada página põe no `<html>` `sh-has-session` (conta aberta) ou `sh-sem-conta` (usa sem conta) antes de a página aparecer. A mesma regra está também em `js/cabecalho.js`: são quatro cópias, e um teste confere que respondem igual. Os links `novo` são de quem ainda não usa; os `ja` são de quem usa. Todo botão "Experimentar sem criar conta" tem ao lado um "Abrir o app".
- **Alto e rodapé** são iguais nas três páginas, a menos dos caminhos. Mudou numa, mude nas outras (`tests/manuais.test.mjs` confere).
- **Telas da inicial:** `assets/shots/` (anotar, somou e pediu, claro e escuro, 480 e 780). O pedaço à vista é escolhido por `--de` e `--ate` em `landing.css`, em pixels da foto. Trocou uma foto, suba o `?v=` na página e no `sw.js`, confira os dois recortes e refaça `assets/og-cover.jpg`.
- **Endereços antigos que continuam valendo:** `#recursos`, `#simulador`, `#manuais`, `#faq`, `#duvidas`, `#instalar` (abre a dúvida) e `#topo`.
- **Mudou `landing.css`, `manuais.css` ou um arquivo `js/` do site?** Suba o `?v=` nas páginas, no `sw.js` e nos `import` que citam o arquivo. Sem isso, quem tem a cópia antiga no aparelho mistura duas publicações.
- **Versão nova com a inicial aberta:** o `sw.js` avisa e a página decide. Só recarrega se a pessoa ainda não rolou, tocou, digitou nem abriu vídeo.

## Guias (`manuais/index.html`)
- **Um guia por vez:** a caixa "O que você quer fazer?" ou o endereço (`#folga`) escolhe. Sem JavaScript aparecem todos, com uma tela em cada passo.
- **Tela, frase e botões cabem juntos** em 390 × 664 e 360 × 640, também ao abrir a página pelo alto: a tela do app é mais alta que a moldura e desliza até o lugar do toque. Em telas mais baixas (375 × 553, 320 × 568) ou deitadas é preciso rolar. A altura sai de `--fora` em `manuais.css` (tudo o que não é a tela do app); mudou algo acima do guia ou uma frase passou de três linhas em Primeiros passos, meça de novo.
- **Duas versões:** cada guia tem um `.mn-guia` com `data-tela="cel"` e outro com `data-tela="pc"`. A versão vem do endereço (`?tela=pc`), da última escolha (`saldohoras_tela`) ou do tamanho da janela, com o mesmo limite do app (768 px).
- **Grupos:** Começar, Dia a dia e, quando houver guia, Saiba mais. A mesma ordem no índice, na caixa de escolha e na página. Grupo vazio não aparece. Os manuais não explicam regra de sindicato.
- **Telas:** `manuais/img/<guia>-<passo>.webp` (780 × 1688) e `manuais/img/pc/<guia>-<passo>.webp` (1600 × 1000), tema claro, dados de exemplo. Vídeo e capa em `manuais/video/` e `manuais/video/pc/`; a legenda, quando há voz, em `.vtt` ao lado do vídeo (`data-legenda`). Nada fica nessas pastas sem uso.
- **Guia sem vídeo:** é só não ter o bloco `mn-video`. A página não mostra o botão, e o teste cobra que nenhum arquivo do vídeo antigo tenha sobrado. Sem o vídeo de hora extra, a inicial troca a capa por uma lista de guias (`.passo-a-passo`).
- **Alvo:** `--x`, `--y`, `--w` e `--h` são o centro e o tamanho do botão, em porcentagem da tela. A seta escolhe o lado com espaço; `data-seta` (cima, baixo, esquerda, direita) indica o lado que tapa menos texto. Em janela estreita a tela do computador aparece aproximada no alvo; `data-foco="x y"` escolhe outro centro, e um terceiro número (de 600 a 1000) afasta a imagem, quando a frase cita duas partes da tela. **Todo passo sem alvo precisa de `data-foco`**, nas duas versões: o que a frase cita tem de aparecer.
- **Mudou um botão ou uma tela do app?** Refaça a imagem e o texto do passo nas duas versões. `node --test tests/manuais.test.mjs` confere arquivos, alvos, vídeos e links.
- **Trocou um vídeo ou uma tela com o mesmo nome?** Suba o `?v=` do arquivo na página (vídeo, capa e legenda juntos) e, no caso de hora extra, também na inicial. Acerte os segundos no texto do botão e em `data-duracao`.
- **Fora da cópia instalada:** telas e vídeos não entram na lista do `sw.js`; sem conexão, o endereço dos manuais abre a página inicial, que diz "Sem internet, os guias não abrem".

## Página de prazo (`quando-vence/`)
- **Conta:** `pagina.js` usa `addDaysToISO` do app (dias corridos; 4 meses = 120, 6 meses = 180, 12 meses = 365). Mudou a conta do app, confira a página.
- **Botões para o app:** os do resultado e o do rodapé levam o dia, o prazo e o tempo preenchidos. Os nomes são os mesmos do resto do site.
- **Lei:** o texto resume o art. 59 da CLT em uma frase. Só prazos genéricos: a página não cita sindicato nem convenção. Se a lei mudar, mude o texto.
- **Fora da cópia instalada:** como os manuais, a pasta não entra na lista do `sw.js`.

## Aviso de vencimento no celular
- **Onde fica:** `supabase/functions/avisos` (função do Supabase, sem verificação de JWT: ela confere o segredo `x-aviso-segredo`), chamada uma vez por dia pela agenda do banco (migração 012). Tudo no plano gratuito.
- **Ordem para instalar:** migração 011, publicar a função, migração 012 e chamar uma vez `SELECT bh_private.chamar_avisos()` para criar as chaves. Sem as chaves, a opção não aparece no app.
- **Chaves e segredo:** nascem no próprio banco (`bh_private.aviso_config`) e nunca saem dele. Trocar as chaves desliga o aviso de todo mundo até cada um abrir o app.
- **Regra de privacidade:** a notificação leva só a data; horas, títulos e saldo nunca entram.
- **Parar:** `SELECT cron.unschedule('avisos-vencimento')`.
- **Lembrete para anotar (migração 015):** usa o mesmo aparelho e a mesma função, com `{"tipo": "lembrete"}`. A agenda roda de hora em hora e só chama a função se houver alguém para lembrar. Vencimento e lembrete são escolhas separadas no mesmo aparelho: quem desligar um não pode apagar o outro. Parar: `SELECT cron.unschedule('lembretes')`.

## Lixeira (migração 016)
- Um gatilho em `bh_entries` guarda em `bh_lixeira` como o lançamento estava antes de ser excluído ou alterado: 90 dias, no máximo 300 por conta, cada um lê só o seu e ninguém escreve direto.
- **Encerrar ciclo não pode ir para a lixeira**, senão recuperar contaria as horas em dobro. `bh_virar_ciclo` avisa o gatilho com `bh.virando_ciclo`; quem recriar essa função precisa manter a marca. A tela também esconde o que já está num ciclo encerrado.

## Excluir a conta (migração 017)
- `bh_excluir_conta()` exclui só `auth.uid()`, com senha confirmada há no máximo 10 minutos e, se a conta tiver, o segundo código. Quem administra não se exclui por ali. Sem a função no banco, a opção não aparece.
- **Tabela nova com `user_id`?** Use `REFERENCES auth.users(id) ON DELETE CASCADE`, senão a exclusão deixa resto ou falha.
- **Só o serviço de login diz que a conta não existe:** erro 403 `user_not_found`, em `checkAccount`. Rede, 5xx, sessão vencida ou recusa do banco nunca bastam para apagar algo do aparelho.
- **Outros aparelhos:** o banco recusa a gravação (23503, a conta não existe), o app confere com o login, limpa o que era da conta e sai. Com a sessão já vencida não dá para saber o motivo: o que não foi enviado fica guardado, e a tela de entrada oferece descartar.

## Regras de Ouro
1. **Precisão em Minutos (`HH:MM`) & Tudo Vira Banco de Horas:** Realizar todos os cálculos em minutos inteiros (sem valores financeiros/monetários) e enviar `minutes` (`NOT NULL`) e `daily_minutes` (`NOT NULL`) em todos os upserts no Supabase. Para **SINDPD-SP** e perfis vinculados, feriado trabalhado vale **`1.4x` (`+40%` em horas)**: `01:00` = `01:24` e `08:00` = `11:12`.
2. **Datas Locais:** Nunca usar `new Date().toISOString().split('T')[0]` para a data atual; usar `getLocalDateISO()`.
3. **Sem Diálogos Nativos:** Nunca usar `window.alert()` ou `window.confirm()`; usar os modais próprios de `js/modals.js`.
4. **Integridade de Dados:** Nunca apagar ou sobrescrever lançamentos existentes do usuário ao consultar/adicionar feriados; sempre sincronizar com rollback em caso de erro de rede.
5. **Segurança XSS:** Sempre aplicar `escapeHtml()` antes de inserir textos de usuário em HTML dinâmico.
6. **Publicação:** toda publicação muda `APP_VERSION` (em `sw.js` e `js/config.js`) e o `data-version` do `app.html`. O app instalado só busca arquivos novos quando o `sw.js` muda; a versão instalada é servida inteira do cache, sem misturar arquivos. O `main.js` é pedido com a versão no endereço (em `js/inicio.js` e na lista do `sw.js`), e nenhuma página usa `modulepreload` ou `preload` de código: no Safari o arquivo fica preso na memória e a versão seguinte recebe o antigo. Arquivo novo em `js/`, `assets/` ou `vendor/` entra na lista do `sw.js` (`node --test tests/*.test.mjs` confere).

## Configuração de login no Supabase (feita no painel, não pelo código)
- **Site URL:** `https://vb2103.github.io/MeuBancodeHoras.brunosantos/`.
- **Redirect URLs:** a Site URL e `https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html`. O app sempre usa a segunda (`getAppRedirectUrl` em `js/config.js`); mudou o endereço do site, muda aqui e no painel.
- **Provedores:** só e-mail, com confirmação de cadastro ligada. Sem entrada anônima e sem vínculo manual de contas.
- **Senha:** mínimo de 8 caracteres, o mesmo de `evaluatePasswordPolicy` em `js/security.js`.
- **Troca de e-mail e de senha:** *Secure email change* e *Secure password change* ligados. O app confirma a senha atual antes de trocar. *Require current password* fica desligado: o app não envia esse campo, e a troca seria recusada.
- **Duas etapas (TOTP):** ligada. O painel só responde a sessão com segundo código.
