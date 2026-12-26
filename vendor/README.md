# Bibliotecas externas guardadas no próprio site

Cópia sem alteração dos arquivos publicados no registro npm (pacote conferido pelo `dist.integrity`).
O app não depende de CDN para funcionar.

| Pasta | Pacote npm | Arquivo dentro do pacote |
|---|---|---|
| `lucide/1.81.0` | `lucide@1.81.0` | `dist/umd/lucide.min.js` |
| `supabase-js/2.119.2` | `@supabase/supabase-js@2.119.2` | `dist/umd/supabase.js` |
| `chart.js/4.4.7` | `chart.js@4.4.7` | `dist/chart.umd.js` |
| `jspdf/2.5.1` | `jspdf@2.5.1` | `dist/jspdf.umd.min.js` |
| `jspdf-autotable/3.8.2` | `jspdf-autotable@3.8.2` | `dist/jspdf.plugin.autotable.min.js` |
| `fonts/inter-5.3.2` | `@fontsource-variable/inter@5.3.2` | `files/inter-latin-wght-normal.woff2` e `LICENSE` |
| `fonts/jetbrains-mono-5.3.1` | `@fontsource-variable/jetbrains-mono@5.3.1` | `files/jetbrains-mono-latin-wght-normal.woff2` e `LICENSE` |

`fonts/fonts.css` é nosso: declara as duas fontes (alfabeto latino) com os nomes que o CSS já usa.

Para trocar de versão: baixar com `npm pack`, criar a pasta com a nova versão e atualizar
`js/vendor-loader.js`, `app.html`, `index.html`, `sw.js` e `APP_VERSION`.
`tests/plataforma.test.mjs` confere o hash de cada arquivo.

A pasta só é publicada no GitHub Pages porque existe o arquivo `.nojekyll` na raiz (não apagar).
