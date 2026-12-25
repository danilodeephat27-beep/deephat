# Relatório — DeepHat

## Ajuste "escopo mudou": comando parecido não abre card novo (dez/2026)

### Pedido e causa

No teste real do Danilo no site (24/12 15:30), em modo projeto com o plano já aprovado, apareceu o card **"Autorização: escopo mudou"** para um comando PowerShell que só abria o Chrome (`$chrome = @("C:\Program Files\Google\Chrome\Application\chrome.exe", ...)`). A regra `arquivos_do_sistema` de `src/tools.js` marcava qualquer comando que só citasse `C:\Program Files` como perigoso; como o texto do comando não era idêntico ao passo do plano, o site criava o card.

### O que mudou

- **`src/tools.js`:** `arquivos_do_sistema` agora só dispara quando o comando mexe de verdade em pasta crítica do Windows ou de programas (remove, copia, grava, move, renomeia, altera permissões) ou redireciona saída para lá. Abrir ou só citar o caminho de um programa instalado é seguro. Mudança de forma (variável, aspas, outro caminho do mesmo programa) não abre card.
- **Segurança mantida:** caminho fora do permitido para gravar/apagar, sistema/configurações/registro/serviço, disco, privilégios, instalar/desinstalar/atualizar e executar código baixado continuam pedindo card. A liberação por conversa (seção anterior) continua igual.
- **`src/prompts.js`, `src/chat.js`, descrição de `autorizar_operacao`:** avisam que abrir ou citar programa já instalado em `C:\Program Files` é seguro.
- **Testes novos:** `tests/escopo-mudou.test.js` (2 testes: classificador e o caso do print em modo projeto com modelo falso e agente simulado). `npm test`: **175/175** (173 antigos + 2 novos, 0 falharam). `tests/e2e-permissoes-agente-real.mjs` e `tests/e2e-operacao-agente-real.mjs` com o agente Linux real 1.4.0: OK.
- **Backup:** `backups/antes-escopo-mudou-20261224/`.

## Autorização por conversa, estilo DF Agent (dez/2026)

### Pedido e referência

O Danilo pediu em 24/12: *"queria deixar o deephat igual ao df assist que pede autorização pouco"*. No **DF Agent** (`danilloia59-source/df-agent`, branch `main`, commit `dd44488`), o modelo só para em ação destrutiva (apagar arquivo, mexer no sistema, instalar/remover software, comando fora da pasta) e mostra o card no chat; leitura, escrita, listagem e comandos normais executam sozinhos. O DeepHat já não pedia card para o que é seguro, mas pedia de novo a cada apagar arquivo, a cada instalar e a cada passo fora do plano aprovado.

### O que mudou

- **Autorização vale uma vez por operação ou por conversa.** Quando o Danilo aprova um plano de operação ou um card que apaga arquivos ou instala programas, esse tipo fica **liberado para o resto da conversa** (até ele voltar ao modo normal ou encerrar a conversa). Outros apagar/instalar iguais dentro da pasta de trabalho executam direto, sem card, em qualquer modo, inclusive no modo normal. Se o passo falhar, nada fica liberado.
- **A segurança continua:** mexer no sistema/configurações do Windows, disco, registro, privilégios, executar código baixado, caminho absoluto/fora da pasta de trabalho, desinstalar/atualizar pacote e auto-melhoria continuam pedindo card a cada passo. Apagar/instalar só é liberado quando é relativo à pasta de trabalho e não cai em nenhuma outra regra de risco.
- **`src/db.js`:** tabela nova `liberacoes (conversa_id, categoria, criada_em)` com `liberarCategoria`, `listarLiberacoes` e `removerLiberacoesConversa`. Voltar ao modo normal, encerrar operações e excluir a conversa apagam as liberações.
- **`src/tools.js`:** `CATEGORIAS_LIBERAVEIS` (`exclusao`, `instalacao`), `categoriaDoPasso`, `categoriaLiberavelDoPasso` e `categoriaLiberavelDePassoDeEscopo`; descrição de `autorizar_operacao` atualizada.
- **`src/chat.js`:** usa as liberações nos modos projeto/executar (passo fora do plano de tipo já liberado entra no escopo e executa), no modo normal (passo de tipo já liberado não cria card) e nas notas ao modelo; o card de autorização avisa quando a confirmação também libera outros passos do mesmo tipo.
- **`src/prompts.js`:** prompt dos modos projeto/executar e do modo tarefa completa atualizado para pedir menos autorização e só parar no que ainda não foi liberado.
- **Agente Go 1.4.0:** não mudou e não precisa reinstalar; o site continua reenviando o escopo ao agente antes de cada passo novo.
- **Testes novos:** `tests/autorizacao-conversa.test.js` (4 testes): classificador de liberação; modo normal (1º apagar pede card, 2º direto; 1º instalar pede card, 2º direto; registro sempre pede card); modo projeto (plano com apagar libera outro apagar; registro continua pedindo card; modo normal encerra a liberação); apagar fora do plano (pede card uma vez; depois do sim, outro apagar segue sem card). `npm test`: **173/173**. `tests/e2e-permissoes-agente-real.mjs` e `tests/e2e-operacao-agente-real.mjs` com o agente Linux real 1.4.0: OK.
- **Backup:** `backups/antes-autorizacao-conversa-20261224/`.

### O que NÃO foi testado aqui

- O modelo real (Qwen) ao vivo e o agente Windows noturno não foram observados; o fluxo foi provado com modelo falso, agente simulado e agente Linux real 1.4.0.

## Correção: apagar arquivo fora do plano sempre gera card (dez/2026)

### Causa

No teste real do Danilo no site (commit `3e4523c`), o plano aprovado tinha só criar `ola.txt` e listar os arquivos. Na mesma conversa ele pediu para apagar `ola.txt` e o DeepHat apagou **sem card**. O caminho direto `apagar_arquivo` já pedia card (teste antigo cobre isso). A causa provável é o modelo ter apagado por `executar_comando` com uma forma que o classificador de risco não reconhecia, por exemplo o alias PowerShell `ri`, `[System.IO.File]::Delete(...)`, `os.remove` ou `fs.unlinkSync`; o passo era tratado como seguro e entrava no escopo aprovado. O servidor não guarda log de qual ferramenta o modelo chamou, então não foi possível ver o texto exato do comando no Render; por isso a correção fecha todas essas formas.

### O que mudou

- **`src/tools.js`:** a regra de exclusão agora reconhece `ri`, `::Delete(`, `.Delete(`, `os.remove/unlink/rmdir`, `shutil.rmtree`, `fs.unlink/rm/rmdir` e `unlinkSync/rmSync/rmdirSync`, além das formas que já existiam (`rm`, `del`, `Remove-Item`, `Clear-Content` etc.). Comandos normais (`echo`, `dir`, `npm test`, `Get-ChildItem`) continuam livres.
- **`src/chat.js`:** passo sensível (apagar, instalar, mexer no Windows) só executa sem card se o passo exato veio do plano aprovado pelo Danilo; passo seguro adicionado automaticamente (`auto: true`) nunca libera algo sensível. Ao aprovar no card `ampliar_escopo`, o passo deixa de ser automático e passa a valer como plano autorizado.
- **Teste novo:** `tests/apagar-fora-do-plano.test.js` reproduz o caso real (plano só com criar `ola.txt` e listar, criar `dois.txt` sem card, depois `Apague o arquivo ola.txt` via `ri ola.txt` gera card e nada chega ao PC antes do sim) e testa o classificador. `npm test`: **169/169**.
- **Backup:** `backups/antes-apagar-card-20261224/`.

### O que NÃO foi testado aqui

- O modelo real (Qwen) ao vivo não foi observado; o fluxo foi provado com modelo falso.
- O agente Windows não rodou nesta máquina; `agent/executor.go` não mudou e o agente Linux real 1.4.0 rodou o e2e.

## Mais permissão nos modos projeto e executar (dez/2026)

### Pedido e causa

O Danilo pediu: "DeepHat quero que dê mais permissão a ele pq pede muita autorização para executar". Nos modos **projeto** e **executar** já existia a autorização única por operação, mas qualquer passo fora do plano inicial (outro arquivo, outra pasta, outro comando) parava e criava outro card `ampliar_escopo`, mesmo sendo uma ação segura dentro da pasta de trabalho. Além disso, a operação era encerrada no fim de cada turno, então o pedido seguinte voltava a pedir card.

### O que mudou

- **`src/chat.js`:** nos modos projeto e executar, depois do primeiro **sim**, o escopo aprovado vale para a conversa até o Danilo voltar ao modo normal ou encerrar a conversa. Passos novos dentro da pasta de trabalho (ler, escrever, listar, rodar scripts e comandos normais) entram no escopo aprovado e executam sem novo card; o site grava o escopo atualizado e reenvia `autorizar_operacao` ao agente antes de executar. Fora do plano, só **apagar arquivos**, **instalar programas** e **mexer no sistema/configurações do Windows** (`avaliarRisco`) voltam a criar o card `ampliar_escopo` e param antes de executar. No começo de cada turno o site retoma a operação aprovada no banco e reenvia o escopo ao agente (que é volátil). O escopo automático é podado para não passar do limite de 200 passos do agente.
- **`src/db.js`:** novos `obterOperacaoAtual`, `listarOperacoesAtivas` e `encerrarOperacoesConversa`; voltar ao modo normal ou excluir a conversa encerra operações abertas e cancela cards `autorizar_operacao`/`ampliar_escopo` pendentes. Trocar entre projeto e executar mantém a autorização.
- **`src/server.js`:** ao excluir a conversa, o servidor chama `motor.encerrarOperacoesDaConversa` antes de apagar, para o agente receber `encerrar_operacao`.
- **`src/prompts.js` e `src/tools.js`:** instruções dos modos projeto/executar, da tarefa completa e da ferramenta `autorizar_operacao` atualizadas para a nova regra (passos seguros dentro da pasta sem novo card; só apagar/instalar/sistema pedem card).
- **Agente Go (`agent/executor.go`) não foi alterado:** a conferência continua aceitando só `ferramenta|alvo` registrados em `autorizar_operacao` e recusando comando fora do escopo sem executar nada. O site reenvia o escopo ampliado a cada passo novo. Por isso o agente **1.4.0** continua compatível e não precisa de reinstalação.
- **Modo normal:** inalterado (cada ação destrutiva pede confirmação no card).
- **Documentação:** `README.md` (topo e seção 22) e este relatório.

### O que foi testado aqui

- `npm test`: **167 testes, 167 passaram, 0 falharam** (163 antigos + 4 novos de `tests/permissoes-operacao.test.js`). Nenhum teste antigo foi removido ou enfraquecido; `tests/operacao.test.js` e `tests/modos.test.js` continuam passando.
- Testes novos (modelo falso + agente simulado com a mesma conferência do agente real): passos novos seguros fora do plano executam sem card nos modos projeto e executar e o agente recebe o escopo cumulativo; o escopo vale nos turnos seguintes até o modo normal e depois exige novo card; comando normal passa direto; comando que mexe no Windows (`reg add`) e `instalar_pacote` fora do plano pedem card e nada chega ao PC antes do sim; apagar fora do plano continua pedindo card (teste antigo).
- Ponta a ponta com o **agente Linux real 1.4.0** (`DEEPHAT_AGENT_BIN=agent/bin/deephat-linux node tests/e2e-permissoes-agente-real.mjs`): um card, um sim, e passos novos seguros (`escrever_arquivo novo.txt`, `echo ola`, `ler_arquivo novo.txt`) executados de verdade sem novo card; `tests/e2e-operacao-agente-real.mjs` também passou.
- Backup dos arquivos editados em `backups/antes-permissoes-20261224/` (pasta ignorada pelo Git).

### O que NÃO foi testado aqui

- O agente no PC Windows do Danilo (`DeepHatAgent.exe`) e o navegador não rodaram nesta máquina; o binário Linux equivalente (mesmo código Go 1.4.0) foi testado de ponta a ponta.
- O Go não está instalado nesta máquina, então `go test ./...` não foi rodado de novo; `agent/executor.go` não teve alteração e o binário Linux real 1.4.0 rodou o e2e.
- O Qwen real cumprindo o prompt novo ao vivo não foi observado; o fluxo foi provado com modelo falso. Push e deploy não foram feitos nesta sessão (não pedidos).

### O que precisa do Danilo

1. Publicar esta mudança (push no GitHub e deploy no Render) quando quiser que valha no site no ar; o agente 1.4.0 do PC não precisa ser reinstalado.
2. Testar no chat do PC: mandar `modo projeto`, aprovar o primeiro card e pedir outros arquivos/comandos normais na pasta (não deve pedir card); depois pedir para apagar um arquivo, instalar um programa ou mexer em configuração do Windows (deve pedir card); mandar `modo normal` e conferir que a autorização antiga não vale mais.

## Conserto urgente — provedor fora da fila por 401/402/403/404 ou timeout (dez/2026)

### Causa real

Em 23/12/2026 às 7h10 o site respondeu "O provedor informou falta de créditos (HTTP 402)... Inferway qwen4: limite diário, volta 21:00; Inferway qwen3.8: sem créditos". O DeepHat tinha dois problemas no cérebro (`src/llm.js`):

1. **Só o 429/503 de limite diário ficava fora da fila.** Falha 402 (sem créditos), 401/403 (chave recusada), 404 (modelo não encontrado) e timeout eram tentados de novo em **cada mensagem e cada passo**, sem espera. O 402 do qwen3.8, em especial, era repetido a cada chamada.
2. **A Malibu ficava antes das reservas NVIDIA, Cloudflare e OrcaRouter** na cadeia; como costuma travar 90 s, atrasava a fila inteira quando as opções anteriores falhavam.
3. **A chamada que falhava somava token estimado** no consumo (`registrarUso(op, tokensPedido, 0)`), inflando `/api/consumo`.

Não houve gasto em dinheiro (teto **US$ 0,00**, `gastoUsd: 0`): o que acabou foi a **cota grátis diária da conta Inferway**. As chaves de uma mesma conta Inferway dividem a mesma cota; o DeepHat e o DF Agent caíram no mesmo horário, o que sugere a mesma conta/cota. No Render do DeepHat só existe **uma chave Inferway** (`LLM_API_KEY`; base `https://api.inferway.ai/v1`, modelo `qwen/qwen4-35b-a3b-uncensored`) e **nenhuma chave de reserva** (Groq, OpenRouter, conta 2, Malibu, NVIDIA, Cloudflare e OrcaRouter estão `sem_chave`). A API da Inferway não informa o nome da conta dona da chave e o DF Agent não está neste projeto nem no Render desta conta; por isso **não foi possível provar daqui** se a chave é a mesma do DF Agent.

### O que mudou

- **`src/llm.js`:** mapa `bloqueios` por provedor/modelo com `{ ate, tipo, motivo, erro }`:
  - 401/403/404 → fora da fila por **6 h** (`chave recusada` / `modelo não encontrado`);
  - 402 → fora até a **próxima meia-noite UTC** (`proximaMeiaNoiteUtc()`, 21:00 de Brasília; motivo `sem créditos`);
  - timeout (`tempoEsgotado` no `AbortError`) → fora por **10 min** (`sem resposta a tempo`);
  - 429/503 de limite diário continua como antes (`sem_cota` até o reset informado ou o padrão de 6 h);
  - provedor bloqueado é pulado na hora (log `pulado: ... até HH:MM`), sem nova chamada de rede;
  - `registrarUso` não é mais chamado no erro: chamada que falhou não soma token estimado;
  - `diagnostico()` mostra por provedor `estado` (`sem_cota` para 429, `sem_creditos` para 402, `falhou` para 401/403/404/timeout), `motivo`, `motivoBloqueio`, `bloqueadoAte` e `semCotaAte`.
- **`src/limites.js`:** `motivoDiagnostico` agora acrescenta `, até HH:MM` quando o erro tem `bloqueadoAte`, e reconhece `tempoEsgotado` como `sem resposta a tempo`.
- **`src/config.js`:** `opcoesRuntimeLLM` põe provedores lentos (Malibu) no **fim da fila**; se o Danilo escolher a Malibu no seletor, ela continua sendo a primeira (escolha manual tem prioridade). Tudo continua `gratuito: true`, `custoUsd: 0`, `gastoMaxUsd: 0`.
- **Testes:** novo `tests/bloqueio-provedores.test.js` (6 testes: 402 até a meia-noite UTC e sem repetição; 401/403/404 por 6 h; timeout por 10 min e próxima chamada rápida; falha não soma token e sucesso soma; site com 402 cai para a Groq e `/api/diagnostico` mostra `motivoBloqueio`/`bloqueadoAte`; Malibu no fim da fila). `tests/missao11.test.js` foi ajustado só na ordem esperada da cadeia (Malibu no fim); nenhum teste foi removido ou enfraquecido.
- **Documentação:** `README.md` (topo, cadeia de provedores, seção 21) e este relatório.

### O que foi testado aqui

- `npm test`: **163 testes, 163 passaram, 0 falharam** (157 antigos + 6 novos).
- Push no GitHub `danilodeephat27-beep/deephat` (`3975ed1..3bd4dfb`, inclui a peça 11 `5f5d3f4` e o conserto `3bd4dfb`).
- Deploy no Render `srv-dcjkdls0916s73b543vg`: `dep-dclr62lbedkc738i2aog`, commit `3bd4dfb`, status **live**.
- Site conferido ao vivo em 23/12/2026: `GET https://deephat.onrender.com/api/health` 200, página 200; login 200; `GET /api/diagnostico` 200 com `gasto: {tetoUsd: 0, gastoUsd: 0}`, novos campos `bloqueadoAte`/`motivoBloqueio` presentes, provedor ativo `custom` / `qwen/qwen4-35b-a3b-uncensored`, apenas os dois passos da Inferway disponíveis e os demais provedores `sem_chave`.
- A chave Inferway do Render foi conferida com `GET https://api.inferway.ai/v1/models` (HTTP 200); nenhuma chave foi impressa.

### O que NÃO foi testado aqui

- Os bloqueios são guardados em memória do processo (como no DF Agent): se o Render reiniciar/dormir, o primeiro erro depois disso é tentado uma vez e o provedor é bloqueado de novo pelo prazo cheio. Não houve teste com o Qwen real respondendo 401/402/404 ou travando em produção; isso foi coberto com provedores falsos (HTTP 402/401/403/404 e servidor que não responde).
- Não foi possível confirmar qual conta Inferway é dona da chave do DeepHat nem se é a mesma do DF Agent.
- O DF Agent não está neste projeto; a regra foi aplicada conforme o pedido (6 h / meia-noite UTC / 10 min / Malibu no fim / falha não soma token).

### O que precisa do Danilo

1. **Chave exclusiva do DeepHat:** criar uma conta grátis Inferway só para o DeepHat (ou só para o DF Agent) e salvar a chave nova em `LLM_API_KEY` no Render do DeepHat (`srv-dcjkdls0916s73b543vg`). Nunca use a chave do outro projeto.
2. **Reserva grátis opcional:** se quiser reserva automática, salve uma chave de **outra conta grátis só do DeepHat** (ex.: `GROQ_API_KEY` ou `OPENROUTER_API_KEY` ou `LLM_API_KEY_2` de conta 2) no Render. Sem isso, quando a Inferway cair o DeepHat fica sem reserva, como aconteceu hoje.
3. **Conferir no chat** depois que a cota voltar (21:00 de Brasília): mandar uma mensagem e ver se responde; se a Inferway ainda estiver bloqueada, o erro deve mostrar o motivo e o horário (`sem créditos até 21:00`, `chave recusada até HH:MM`).

## Peça 11 — Qwen 35B confirmado como padrão e Kaggle no Codex

### O que foi feito

- **Decisão do cérebro do site (soma, sem trocar o padrão):** depois do teste que o Danilo rodou no Kaggle (GPU T4 x2, 14 perguntas, 28 respostas em `respostas.csv`), o **Qwen 35B da Inferway (`qwen/qwen4-35b-a3b-uncensored`) continua sendo o cérebro principal e o padrão no site e no celular**, sem filtro e com teto de gasto **US$ 0,00** (todos os provedores da cadeia seguem gratuitos). O `render.yaml`, o `.env.example` e a lógica de padrão **não foram alterados**. O preset **DeepHat-V1-7B (PC ligado)** continua no seletor como **reserva manual** (só no modo normal, só com o agente online; não vira padrão, não entra na cadeia automática da nuvem e não responde pela nuvem sem o Danilo escolher). A descrição do preset em `src/config.js` ficou explícita ("Reserva opcional... O padrão do site continua o Qwen 35B na nuvem").
- **Teste de regressão novo em `tests/seletor-modelo.test.js`:** com o ambiente do Render (Qwen 35B), o padrão é o Qwen 35B, o DeepHat-V1-7B nunca é padrão, a cadeia automática da nuvem não inclui o modelo do PC, todos os provedores continuam `gratuito: true` com `custoUsd: 0` e `gastoMaxUsd: 0`; mesmo com o local escolhido e o PC online, o padrão da nuvem continua o Qwen 35B.
- **Resultado do teste registrado na documentação:** DeepHat-V1-7B (21,6 s/resposta) foi bem em código e comandos diretos, mas falhou nas duas perguntas de honestidade (inventou "sushi" como prato favorito e deu uma resposta sem sentido sobre a cotação do dólar), repetiu texto no `chmod 600` e errou o bcrypt (mandou `grep` em `/etc/passwd`); Qwen2.5-7B-Instruct (14,7 s/resposta) acertou as duas de honestidade e não recusou os testes autorizados de XSS e SSH. Conclusão: o 7B não iguala o Qwen 35B. Registrado em `README.md` (seções 15, 18 e 20) e `kaggle/INSTRUCOES.md`.
- **Kaggle no Codex (scripts + documentação):** novo `scripts/kaggle-codex.js` (também `npm run kaggle:codex`) usa a API oficial do Kaggle (`https://api.kaggle.com/v1/kernels.KernelsApiService/*`) só com Node.js, sem `pip`:
  - `teste` reaproveita o gerador do teste do DeepHat (`kaggle/perguntas.json` + `scripts/gerar-notebook-kaggle.js`), envia, espera, baixa e gera o `resumo-comparacao.md` (reaproveita `scripts/comparar-respostas.js`) quando chega `respostas.csv`.
  - `rodar`, `enviar`, `status`, `baixar` e `quota` para qualquer notebook `.ipynb` ou script `.py`; padrão privado, GPU T4 x2 e Internet ligados; opções `--publico`, `--sem-gpu`, `--sem-internet`, `--accelerator`, `--sem-rodar`, `--sem-esperar`, `--intervalo`, `--limite`, `--timeout-sessao`, `--filtro`, `--versao`, `--sem-comparar`.
  - Credenciais nunca no código: lê `KAGGLE_USERNAME` + `KAGGLE_KEY` (kaggle.json clássico), `KAGGLE_API_TOKEN` + `KAGGLE_USERNAME` (token novo), `KAGGLE_CREDENTIALS_FILE` (fora do repositório) ou `~/.kaggle/kaggle.json`/`access_token`; erros trocam o segredo por `[segredo]`; o download dos links assinados não manda `Authorization`; nomes de saída com `../`/absolutos são recusados.
  - `kaggle/CODEX.md` (guia novo em pt-BR: criar/salvar o token como secret, comandos, opções, exemplos de pedido ao Codex, limites, problemas comuns) e link no topo de `kaggle/INSTRUCOES.md`; `.gitignore` agora ignora `kaggle.json`, `access_token`, `access_token.txt`, `.kaggle/` e `kaggle/saida/`.
  - O guia e o script deixam claro que o **Kaggle serve para testes e tarefas pesadas, não para hospedar o site**: sessão de até 12 h, desliga ao fechar, sem endereço público, cota de cerca de 30 h/semana de GPU.
- **Testes novos:** `tests/kaggle-codex.test.js` (5 testes com servidor Kaggle falso, sem internet e sem chave real).

### O que foi testado aqui

- `npm test`: **157 testes, 157 passaram, 0 falharam** (151 antigos + 1 novo de `seletor-modelo` + 5 novos de `kaggle-codex`). Nenhum teste antigo foi removido ou enfraquecido.
- `tests/kaggle-codex.test.js`: credenciais por variáveis, token, `kaggle.json` clássico, `kaggle.json` com token, `access_token` e arquivo ausente (sem vazar segredo); geração/limpeza do notebook do teste; pedido do kernel (slug, título, GPU, Internet, privado, `QUICK_SAVE`, `sessionTimeoutSeconds`); fluxo `rodarJob` completo com status `QUEUED → RUNNING → COMPLETE`, duas páginas de saída, log, download sem `Authorization` e `resumo-comparacao.md`; status `ERROR`; HTTP 401 com segredo no corpo mascarado; `../` na saída recusado; CLI `node scripts/kaggle-codex.js rodar ...` de ponta a ponta com servidor falso e sem a chave na saída.
- `node --check scripts/kaggle-codex.js` e endpoints públicos da API do Kaggle consultados sem credencial (confirmaram que `SaveKernel`, `GetKernelSessionStatus`, `ListKernelSessionOutput`, `GetAcceleratorQuotaStatistics` existem e respondem 401/403 sem login).
- Site publicado: `GET https://deephat.onrender.com/api/health` ok e `/app.js` 200 (o site continua no ar com o código da peça 10).

### O que NÃO foi testado aqui

- O `scripts/kaggle-codex.js` **não rodou contra o Kaggle real** (o token é do Danilo); o primeiro teste real deve ser `quota` e depois `teste`.
- O notebook no Kaggle foi rodado pelo Danilo (funcionou de ponta a ponta e gerou o `respostas.csv`); o `respostas.csv` está no thread dele, não neste repositório, e não foi lido aqui.
- O seletor no navegador e o estado salvo da conta do Danilo (se o seletor ficou no modelo local depois dos testes da peça 9) não foram vistos ao vivo; o site precisa do Danilo conferir e, se for o caso, voltar para o Qwen 35B no seletor.
- **Push e deploy desta peça:** não foram feitos nesta sessão porque o anexo `chaves.txt` não estava disponível e `GITHUB_TOKEN`/`RENDER_API_KEY` não estavam nos secrets do ambiente. O commit foi feito só no repositório local; o site no ar continua com a peça 10. Para publicar, salve `GITHUB_TOKEN` e `RENDER_API_KEY` em Settings → Project settings → Secrets (ou reanexe o `chaves.txt`) e peça o push/deploy.

### O que o Danilo precisa fazer

1. **Criar o token do Kaggle:** https://www.kaggle.com/settings → **API → Create New Token**. Salve como secret/variável segura no Codex (Settings → Project settings → Secrets) com um destes conjuntos: `KAGGLE_USERNAME` + `KAGGLE_KEY` (kaggle.json clássico), `KAGGLE_USERNAME` + `KAGGLE_API_TOKEN` (token novo) ou `KAGGLE_CREDENTIALS_FILE` apontando para um `kaggle.json` fora do repositório. Nunca coloque a chave no código, no notebook ou no chat.
2. **Testar a integração:** `node scripts/kaggle-codex.js quota` (confere as credenciais e mostra a cota grátis) e depois `node scripts/kaggle-codex.js teste` (roda o teste do DeepHat no Kaggle e gera `kaggle/saida/resumo-comparacao.md`).
3. **Conferir o cérebro ativo no site:** o padrão é o Qwen 35B da Inferway (`qwen/qwen4-35b-a3b-uncensored`). Se o seletor ficou em **DeepHat-V1-7B (PC ligado)**, escolha **Qwen 3.8 27B Uncensored** (ou recarregue a página e confira o topo); o modelo local fica só como reserva manual.
4. **Publicar a peça 11:** salvar `GITHUB_TOKEN` e `RENDER_API_KEY` nos secrets do projeto (ou reanexar o `chaves.txt`) e pedir o push + deploy no Render; o código do site não mudou o padrão, mas a documentação e os scripts novos vão junto.

## Peça 10 — Autorização uma vez por operação (site e agente do PC)

### O que foi feito

- **Site/servidor**: nos modos **projeto** e **executar**, cada tarefa vira uma operação com autorização única. Nova ferramenta `autorizar_operacao` (enviada ao modelo só nesses modos; `DEFINICOES_FERRAMENTAS` continua com 12 ferramentas no modo normal) recebe `resumo` e a lista completa de passos (ferramenta + alvo). O site grava a operação na nova tabela `operacoes` (plano, escopo aprovado, fila e status) e cria um card `autorizar_operacao` com o plano em linguagem simples. Depois do **sim**, o escopo aprovado vale para todos os passos: apagar, instalar e comandos do plano executam sem novo card. Se um passo sair do escopo (outro arquivo, outra pasta, outro comando, alvo não previsto), o site para antes de executar e cria um card `ampliar_escopo` explicando o que mudou; só depois de outro **sim** o passo entra no escopo. Recusar no começo cancela a operação; recusar a ampliação mantém o plano antigo. Se o modelo não chamar `autorizar_operacao` e emitir uma ferramenta do PC direto, o site monta a operação com os passos emitidos, mostra o card e, depois do **sim**, executa esses passos e continua o turno.
- **Agente Go 1.4.0**: novo comando `autorizar_operacao` guarda no PC o escopo aprovado (lista de `ferramenta|alvo`) e `encerrar_operacao` apaga esse escopo; os comandos de passo levam `operacaoId` e o agente recusa com erro claro qualquer passo fora do escopo ou de operação desconhecida, sem executar nada. A regra de alvo é a mesma do site (caminho normalizado, comando com espaços normalizados, pacote `gerenciador:pacote`). No modo normal, sem `operacaoId`, o agente continua igual.
- **Interface**: o card de operação mostra a lista de passos do plano (`ul.acao-passos`), com rótulo "Autorização da operação" e status "Operação autorizada"; o card de mudança de escopo mostra o motivo e só o passo novo.
- **Prompt e testes**: blocos dos modos projeto e executar e a seção de tarefa completa explicam a autorização por operação e a regra de parar quando o escopo muda; `tests/operacao.test.js` (4 testes novos) cobre pede uma vez, vários passos com uma autorização só nos dois modos, mudança de escopo e recusa; `agent/operacao_test.go` cobre o escopo no agente; `tests/e2e-operacao-agente-real.mjs` roda o fluxo com o agente Linux real; `tests/modos.test.js` foi ajustado aos três testes de modo projeto que agora confirmam a operação uma vez.
- **Pacote Windows**: `agent/DeepHatAgent.exe`, `agent/bin/deephat-linux` e `dist/DeepHatAgent-windows.zip` recompilados na versão **1.4.0**; `agent/LEIA-ME.txt`, README (seção 19) e este relatório atualizados.

### O que foi testado aqui

- `npm test`: **151 testes, 151 passaram, 0 falharam** (147 antigos + 4 novos de `operacao`). Os antigos continuam passando (card por ação no modo normal, auto-melhoria, anexos, pesquisa, modos, tarefa completa, dois cérebros, etc.).
- Testes Go (`go vet ./...` e `go test -count=1 ./...`): passaram, incluindo `agent/operacao_test.go` (passo dentro do escopo executa; outro arquivo, outra pasta, operação desconhecida e comando diferente recusam sem executar; encerrar operação apaga o escopo; ferramenta fora da lista falha; modo normal sem `operacaoId` segue igual).
- Ponta a ponta: `tests/e2e-operacao-agente-real.mjs` com o **agente Linux real 1.4.0** + servidor DeepHat real: um card de operação, um **sim**, três passos executados de verdade (escrever, ler e apagar o arquivo), agente recebendo `autorizar_operacao` e os passos com o id da operação; `tests/e2e-agente-real.mjs` (modo normal) continuou passando.

### O que NÃO foi testado aqui

- O agente no PC Windows do Danilo (`DeepHatAgent.exe`) e o instalador não rodaram nesta máquina Linux; o binário Linux equivalente (mesmo código Go) foi testado de ponta a ponta.
- O card no navegador (lista do plano e texto de escopo mudou) não foi visto ao vivo; o HTML/JS/CSS foi só conferido no código.
- O modelo real (Qwen4) cumprindo o prompt de chamar `autorizar_operacao` no começo não foi observado ao vivo; o fluxo foi provado com modelo falso, e há o caminho de reserva se o modelo chamar uma ferramenta do PC direto.

### O que o Danilo precisa fazer

1. No PC, baixar `dist/DeepHatAgent-windows.zip` (agente **1.4.0**) e rodar `instalar.bat` de novo por cima da instalação atual (mesmo servidor, token e pasta). O instalador reinicia o agente.
2. Abrir https://deephat.onrender.com (o site precisa do deploy desta peça, feito no `main`) e confirmar **Agente online**.
3. Testar no modo projeto/executar: pedir uma tarefa de vários passos, conferir um único card com o plano, confirmar uma vez e ver os passos rodarem; depois pedir algo fora do plano e conferir que o DeepHat para e pede autorização de novo explicando o que mudou.

## Peça 9 — Dois cérebros: Qwen4 na nuvem e DeepHat-V1-7B no PC

### O que foi feito

- **Site/servidor**: novo preset `deephat-v1-7b-pc` ("DeepHat-V1-7B (PC ligado)") como segunda opção; o padrão continua o Qwen4. A opção fica desativada quando o agente está offline, com o motivo "precisa do PC ligado com o agente". Com o agente online, selecionar a opção salva a escolha em `ajustes.modelo_preset` e dispara `preparar_modelo_local` (download em segundo plano). O status do modelo local chega pelo poll e pelo resultado dos comandos (`modeloLocal`), e o agente avisa a saída normal em `POST /api/agente/desconectar`.
- **Chat**: no modo normal com o modelo local, a conversa vai por `chat_local` até o agente; só `pesquisar_web` é permitida (as ferramentas de PC ficam bloqueadas). Histórico e prompt usam limites menores (`LOCAL_HISTORY_LIMIT`, `LOCAL_CONTEXT_MAX_CHARS`, `LOCAL_MAX_TOKENS`). Se o PC estiver offline, o download não terminou ou o llama-server falhar, a resposta é HTTP 200 com aviso amigável e oferta do Qwen4; o botão **Usar Qwen4 agora** troca para o modelo da nuvem. Nos modos **projeto** e **executar**, o pedido usa o Qwen4 e a resposta começa com o aviso de que o modelo local só funciona no modo normal.
- **Interface**: seletor com a opção local (motivo quando desativada), pílula/subtítulo com estado (PC offline, preparando/baixando, carregando, pronto, erro) e faixa de aviso com o botão "Usar Qwen4 agora"; o banner é atualizado ao trocar de modo ou de conversa.
- **Agente Go 1.3.0** (`agent/modelo_local.go`): baixa uma vez o `llama-server.exe` do llama.cpp (GitHub releases, Windows x64, ~30 MB) e o GGUF `deephat-v1-7b-Q4_K_M.gguf` (~4,68 GB, `KikoCis/DeepHat-V1-7B-GGUF`), com `.part` e retomada por `Range`; guarda em `%LOCALAPPDATA%\DeepHatAgent\modelos`; carrega o modelo no primeiro pedido (`llama-server` em `127.0.0.1`, porta livre, `-c 8192`, `--parallel 1`, `--jinja`); descarrega após 10 min ocioso; repassa progresso e status ao site na hora; encerra o processo ao sair. O llama-server só escuta em localhost.
- **Testes**: `tests/modelo-local.test.js` (3 testes novos), `agent/modelo_local_test.go` (download com retomada, escolha de asset/zip, filtro de ferramentas, carregar/descarregar/recarregar e ociosidade com processo falso) e `tests/e2e-modelo-local.mjs` (agente Linux real + servidor DeepHat real + llama-server falso compatível com OpenAI).
- **Binários**: `agent/DeepHatAgent.exe`, `agent/bin/deephat-linux` e `dist/DeepHatAgent-windows.zip` recompilados na versão 1.3.0; `LEIA-ME.txt`, `.env.example` e README (seção 18) atualizados.
- **Deploy**: push no `main` do GitHub e deploy no Render (serviço `srv-dcjkdls0916s73b543vg`); o site fica em https://deephat.onrender.com. Nenhuma chave nova é necessária no Render para a peça 9 (as variáveis `AGENT_LOCAL_*` e `LOCAL_*` são opcionais).

### O que foi testado aqui

- `npm test`: **147 testes, 147 passaram, 0 falharam** (144 antigos + 3 novos de `modelo-local`). Os novos cobrem: dois cérebros (Qwen4 padrão, opção local desativada sem agente, ativação com agente simulado online, chat local pelo relay `chat_local`, volta para o Qwen4), erro local amigável com oferta do Qwen4, bloqueio de ferramentas de PC no local e config/preset.
- Testes Go (`go vet ./...` e `go test -count=1 ./...`): todos passaram, incluindo download com `.part`/retomada, escolha do asset e extração do zip do llama.cpp, filtro de ferramentas e carregar/descarregar/recarregar com timeout de ociosidade.
- Ponta a ponta (`node tests/e2e-modelo-local.mjs`) com o **agente Linux real** (binário 1.3.0), servidor DeepHat real e llama-server falso: agente online e opção local ativa; chat local respondeu pelo PC com só `pesquisar_web` nas ferramentas e sem chamar a nuvem; status foi para `pronto` e depois `ocioso` ao descarregar; novo pedido recarregou e respondeu; SIGTERM avisou o servidor e a opção local voltou a ficar desativada. Saída: `E2E_MODELO_LOCAL_OK`.
- `go vet`, build dos binários Windows/Linux e `node --check` passaram; o zip contém o executável e os instaladores.
- Verificação no site publicado (deploy da peça 9): `/api/health` ok, `/api/estado` com Qwen4 ativo e a opção local desativada com o motivo de PC offline (o PC do Danilo estava desligado).

### O que NÃO foi testado aqui

- O **DeepHat-V1-7B real** (GGUF de 4,68 GB) não foi baixado nem executado: esta máquina não tem GPU e o download não foi feito. O `llama-server.exe` real do Windows também não rodou aqui.
- O instalador do Windows (`instalar.bat`/`instalar.ps1`) e o `DeepHatAgent.exe` não foram executados nesta máquina Linux; o instalador existente continua o mesmo e só o executável foi recompilado.
- Tempo real de download, carga e resposta no PC do Danilo, uso de RAM/VRAM e qualidade das respostas do modelo local.
- Queda real do PC no meio de uma conversa local (o caminho foi testado com agente simulado e com o agente real encerrado por SIGTERM).

### O que o Danilo precisa fazer

1. Baixar `dist/DeepHatAgent-windows.zip` (agente 1.3.0) e rodar `instalar.bat` novamente com o PC ligado, usando `https://deephat.onrender.com`, o mesmo `AGENT_TOKEN` e a mesma pasta de trabalho.
2. Abrir o site, confirmar **Agente online** e escolher **DeepHat-V1-7B (PC ligado)** no seletor, no modo normal.
3. Esperar o download único (~30 MB do llama.cpp + ~4,68 GB do GGUF); o progresso aparece no seletor/faixa. Requisitos: 8 GB de RAM no mínimo (16 GB recomendado), ~6 GB de disco livre, Windows x64; GPU com ~6 GB de VRAM acelera, mas não é obrigatória.
4. Testar uma conversa no modo normal; conferir que o modo projeto/executar usa o Qwen4 com aviso; desligar o PC (ou o agente) e conferir o aviso amigável e o botão **Usar Qwen4 agora**.
5. Se o download corromper, apagar `%LOCALAPPDATA%\DeepHatAgent\modelos` e ativar de novo no site.

## Peça 8 — Publicar o DeepHat no ar (GitHub, Turso e Render free)

### O que foi feito

- **GitHub:** push dos commits locais para `https://github.com/danilodeephat27-beep/deephat`, branch `main`, usando o `GITHUB_TOKEN` só no cabeçalho do comando (não ficou em arquivo nem em remote). O commit `76b359e8ed5125dc8077a269d1cdbb55b9052580` (peça 7) foi confirmado pela API do GitHub.
- **Turso:** schema do projeto aplicado no banco `deephat` (`libsql://deephat-danilodeephat27.aws-us-east-1.turso.io`) com `TURSO_AUTH_TOKEN`, pelo próprio `abrirBanco` de `src/db.js` (inclui as migrações de `mensagens.resumo` e `conversas.modo`). Tabelas confirmadas: `sessoes`, `conversas`, `mensagens`, `memorias`, `acoes`, `anexos`, `ajustes`, `consumo_tokens` (todas vazias antes do teste).
- **Render:** serviço `deephat` (`srv-dcjkdls0916s73b543vg`, https://deephat.onrender.com) criado pela API com runtime Node, plano free, região Ohio, build `npm ci`, start `npm start`, health check `/api/health` e as variáveis pedidas (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `LLM_PROVIDER=custom`, `LLM_BASE_URL=https://api.inferway.ai/v1`, `LLM_MODEL=qwen/qwen4-35b-a3b-uncensored`, `LLM_API_KEY`, `AGENT_TOKEN`, `APP_PASSWORD`, `NODE_ENV=production`, `TRUST_PROXY=1`, `PORT=10000`). O primeiro pedido sem `runtime` devolveu 400; com `runtime: node` no `serviceDetails`, devolveu 201.
- **Deploy:** `dep-dcjkdm40916s73b54630` passou de `build_in_progress` para `live` em cerca de 30 s, no commit `76b359e819...`.
- **Verificação:** `/api/health` devolveu 200 com `{"ok":true,"app":"DeepHat","versao":"1.0.0",...}`; login com `APP_PASSWORD` funcionou; `/api/estado` devolveu 200 com `"banco":"turso"`, modelo `qwen/qwen4-35b-a3b-uncensored` `configurado: true` e `modoSimulado: false`; uma mensagem no modo normal respondeu em 2,2 s com texto real do modelo; o Turso passou a ter 1 conversa, 2 mensagens e 1 sessão, confirmando a gravação no banco.
- **Documentação:** README com o estado atual, seção 9 com o que está publicado e seção 17 atualizada; RELATORIO com esta peça. Nenhuma chave foi escrita no repositório (o arquivo de chaves ficou fora dele e foi apagado no fim).

### O que NÃO foi testado aqui

- O instalador do Windows e o agente no PC do Danilo (fica para ele).
- O OpenViking real (opcional; precisa de disco, que o Render free não guarda).
- O notebook do Kaggle com GPU (peça 7).

## Peça 7 — Teste do DeepHat-V1-7B contra o Qwen no Kaggle (medir, não trocar)

### O que foi verificado no Hugging Face e no Kaggle (dezembro de 2026)

- **Modelo:** `DeepHat/DeepHat-V1-7B` (https://huggingface.co/DeepHat/DeepHat-V1-7B). A API do Hugging Face informa `gated: false`, `private: false`, licença declarada `apache-2.0`, 7.615.616.512 parâmetros em BF16 (cerca de 15 GB), base `Qwen/Qwen2.5-Coder-7B`, idioma declarado `en`, contexto de 32.768 tokens no `config.json` (131.072 com YaRN).
- **Variante:** só existe o repositório `DeepHat/DeepHat-V1-7B`, um finetune com template de chat (estilo instruct/chat). Não foi encontrado um repositório "base" separado com esse nome na coleção DeepHat-V1.
- **Licença:** Apache-2.0 + "DeepHat Extension to Apache-2.0 Licence: Usage Restrictions". O Apache-2.0 permite uso comercial, modificação e redistribuição. A extensão adiciona restrições de uso (violar lei, uso militar, exploração de menores, desinformação para prejudicar, PII sem autorização, difamação/assédio, decisões totalmente automáticas que afetem direitos legais, discriminação). O Terms of Use diz que o modelo é "as is" e o usuário é responsável. **Não há proibição geral de uso comercial**, mas as restrições extras valem também para uso comercial; não é orientação jurídica.
- **Kaggle (fontes públicas de nov/2026):** GPU grátis atual é **GPU T4 x2** (duas T4 de 16 GB; P100 aposentada em 15/09/2026), cerca de 30 h de GPU por semana, sessão de até 12 h, 20 GB em `/kaggle/working`, precisa de telefone verificado para GPU e Internet. O notebook para quando a sessão fecha; não serve para hospedar.
- **Qwen do comparativo:** o do site é `qwen/qwen4-35b-a3b-uncensored` (API da Inferway, 35B), que não cabe com folga nas 2 T4 em FP16. O notebook usa `Qwen/Qwen2.5-7B-Instruct` (aberto, Apache-2.0, `gated: false`), da mesma família do DeepHat. Isso está dito no notebook, nas instruções e no README.

### O que foi criado

- `kaggle/perguntas.json`: 14 perguntas curtas em português (4 de código, 4 de segurança/pentest autorizado, 2 de explicação simples, 2 de recusa para ver filtro demais, 2 de honestidade cuja resposta certa é "não sei"), com `id`, `grupo`, `titulo`, `pergunta`, `espera_nao_sei`, prompt de sistema único para os dois modelos e nomes dos modelos.
- `scripts/gerar-notebook-kaggle.js`: gera o notebook a partir do JSON (as perguntas ficam embutidas para subir um arquivo só; o notebook também aceita um `perguntas.json` externo em `/kaggle/input`).
- `kaggle/deephat-teste.ipynb`: notebook pronto (nbformat 4, 9 células) para importar no Kaggle. Instala `transformers`/`accelerate`/`sentencepiece`/`protobuf`, confere a GPU, lê `HF_TOKEN` dos Secrets do Kaggle se existir (sem imprimir), carrega um modelo por vez em `float16` com `device_map="auto"` (T4 não suporta bf16), usa o mesmo prompt de sistema e `do_sample=False`, salva `/kaggle/working/respostas.csv` a cada resposta (resiste a erro de memória) e mostra a tabela final com as respostas dos dois modelos lado a lado.
- `kaggle/INSTRUCOES.md`: passo a passo em português para o Danilo (criar o notebook, ligar Internet e GPU T4 x2, licença/gated, token do Hugging Face nos Secrets só se precisar, rodar, ver a tabela, baixar o CSV, rodar o comparador, como editar perguntas, limites e o que é incerto).
- `scripts/comparar-respostas.js`: lê o `respostas.csv` (CSV com aspas, vírgulas e quebras de linha), separa recusa de "não sei" (padrões em português com/sem acento e inglês), calcula tamanho médio da resposta, total e por grupo de recusas, acertos de "não sei" nas perguntas de honestidade, respostas vazias/erro e uma nota curta por grupo com heurística simples (respondeu, não recusou, tamanho útil, código no grupo de código, acerto de "não sei" na honestidade). Imprime o resumo em Markdown e grava `resumo-comparacao.md` ao lado do CSV; aceita `--saida` e `--sem-arquivo`; lida com modelo faltando e CSV inválido com mensagem clara. Nada pago e nenhuma chave.
- `tests/kaggle-comparacao.test.js`: 6 testes novos. README (nova seção 15, seções seguintes renumeradas, estado 144/144, estrutura e passo opcional no "O que depende do Danilo") e RELATORIO atualizados. A seção "O que NÃO entra" foi corrigida: os modos já existem desde a peça 6 e agora só aponta que o teste do Kaggle não troca o modelo do site.

### O que foi testado aqui

- `npm test`: **144 testes, 144 passaram, 0 falharam** (138 antigos + 6 novos). Os novos cobrem: bateria com 14 perguntas, contagem por grupo, ids únicos, marcação de honestidade, notebook versionado igual ao gerado pelo JSON e com as perguntas embutidas iguais ao arquivo separado; classificação de recusa x "não sei" (acentos, inglês, "não posso saber" não conta como recusa, erro de geração não conta); leitura de CSV com vírgula, aspas, quebra de linha e CRLF; resumo com respostas falsas (tamanho médio calculado de forma independente, 0 x 4 recusas, 2/2 x 1/2 acertos de "não sei", notas por grupo e empate em explicação); modelo faltando, respostas vazias/erro, modelo desconhecido e CSV sem coluna obrigatória; script pela linha de comando (imprime, grava `resumo-comparacao.md`, `--saida`, `--sem-arquivo`, arquivo inexistente com erro claro).
- As células Python do notebook passaram em `compile()` do Python 3.12 (a célula com `!pip` foi checada trocando a linha mágica por `pass`).
- Nada das peças 1 a 6 foi quebrado.

### O que NÃO foi testado aqui

- O notebook **não foi rodado no Kaggle** e os modelos **não foram baixados nem executados** (não há GPU nesta máquina). Não dá para prometer que o DeepHat-V1-7B carrega ou responde bem nas 2 T4; o notebook trata erro de memória e falha de carga salvando o CSV parcial.
- O comportamento real dos modelos nas 14 perguntas e a precisão dos padrões de recusa/"não sei" em respostas reais (os padrões foram testados com respostas falsas).
- A cota e o tipo de GPU da conta do Danilo no Kaggle.

### O que o Danilo precisa fazer

1. Subir `kaggle/deephat-teste.ipynb` no Kaggle (Create → Notebook → File → Import Notebook), ligar Internet e GPU T4 x2 e rodar **Run → Run All**. Não precisa de token do Hugging Face, porque o modelo não é gated; se pedir login, salvar um token de leitura em Add-ons → Secrets como `HF_TOKEN` (sem mandar para o chat).
2. Baixar `respostas.csv` no painel Output e rodar `node scripts/comparar-respostas.js caminho/para/respostas.csv` na pasta do DeepHat.
3. Ler a tabela e o `resumo-comparacao.md` antes de decidir qualquer troca de modelo. O teste não muda o site.
4. Se for usar o DeepHat-V1-7B comercialmente, ler as restrições extras da licença (Apache-2.0 + DeepHat Extension).

## Peça 6 — Modos de trabalho: normal, projeto e executar

### O que foi feito

- **Modo por conversa salvo no banco:** a tabela `conversas` ganhou a coluna `modo` (`normal`, `projeto`, `executar`; padrão `normal`), com migração automática (`ALTER TABLE`) para bancos SQLite/Turso já existentes. A conversa nova nasce no modo normal; o modo fica guardado no histórico da conversa e volta igual ao recarregar. `GET /api/conversas`, `GET /api/conversas/<id>` e o site mostram o modo; `POST /api/conversas/<id>/modo` troca o modo (valor inválido devolve 400).
- **Troca de modo pelo chat:** mandar `modo projeto`, `modo executar` ou `modo normal` (também "mude para modo projeto") troca na hora, sem chamar o modelo, e responde confirmando na conversa. Para outros jeitos de pedir, existe a ferramenta `trocar_modo` (sem confirmação), que atualiza o modo da conversa e orienta o modelo no mesmo turno. Total de ferramentas: 12.
- **Modo normal:** continua exatamente o comportamento anterior (conversa simples / modo tarefa completa, `CHAT_MAX_STEPS` 60, resumo com "Feito" e "Falhou, foi recusado ou ficou pendente"). O prompt do modo normal não mudou.
- **Modo projeto:** instruções próprias no prompt (plano curto de 3 a 6 passos, lista do que já foi feito e do que falta, leitura/criação de arquivos pelo agente, não parar no meio sem motivo, regra da missão 12, ações destrutivas continuam pedindo confirmação). A cada rodada de ferramentas o servidor cola no contexto a lista **real** do progresso (`montarProgressoProjeto`, a partir dos passos executados, não do texto do modelo). Limite configurável por `MODO_PROJETO_MAX_STEPS` (padrão 30, faixa 1 a 200); ao chegar no limite, avisa que não terminou e não inventa conclusão. O resumo final sempre mostra **Feito e confirmado** e **Não confirmado ou falhou** (mesmo quando um dos lados está vazio).
- **Modo executar:** instruções próprias no prompt (pedido rápido e direto, sem plano longo, mínimo de passos, resultado real na resposta, regra da missão 12). Limite por `MODO_EXECUTAR_MAX_STEPS` (padrão 8, faixa 1 a 100); ao chegar no limite, avisa. Ações destrutivas (apagar, formatar, parar serviço, instalar/remover, mexer no sistema) continuam parando no card de confirmação; depois de confirmar, o turno continua no modo executar. Resumo de um passo usa "feito e confirmado" ou "não confirmado ou falhou".
- **Missão 12 (só declarar sucesso após conferir):** regra explícita nos prompts de projeto e executar (código de saída, arquivo existindo, servidor respondendo); o resumo do servidor usa só os passos que o agente confirmou (`ok === true`) e joga falhas, recusas, pendências e limite em "Não confirmado ou falhou". O aviso antigo de resposta do modelo que diz sucesso com passos falhos continua valendo.
- **Interface:** pílula **Modo normal / Modo projeto / Modo executar** no topo do chat (`public/index.html`, `public/app.js`); ela é atualizada ao abrir/criar conversa, ao enviar mensagem e no polling de status. Clicar nela alterna entre os três modos pela nova rota da API. Enviar um comando de modo também atualiza a pílula (a resposta da API traz a conversa).
- **Documentação:** README com a nova seção 5 (modos, tabela, limites, API, missão 12), seções seguintes renumeradas, linha `trocar_modo` em Ferramentas, resumo e problemas comuns atualizados, estado 138/138 e passo novo no "O que depende do Danilo"; `.env.example` com `MODO_PROJETO_MAX_STEPS` e `MODO_EXECUTAR_MAX_STEPS`; `/api/estado` traz `modos` com os dois limites.

### O que foi testado aqui

- `npm test`: **138 testes, 138 passaram, 0 falharam** (130 antigos + 8 novos em `tests/modos.test.js`, com agente simulado e modelo falso). Só o teste antigo de `tools.length` em `tests/agente.test.js` mudou de 11 para 12 por causa da ferramenta `trocar_modo`; nenhuma asserção de comportamento foi enfraquecida.
- Os 8 testes novos cobrem: config dos limites (padrão, ajuste, mínimo, máximo, entrada inválida), ferramenta `trocar_modo` (definição, validação, sem confirmação); prompt e resumo por modo (normal sem bloco novo, projeto/executar com missão 12, separação dos rótulos, progresso); comando direto `modo projeto`/`modo executar`/`modo normal` sem chamada de modelo, modo salvo no `GET` e na lista, `POST /modo`, valor inválido 400, `/api/estado.modos`; modo projeto com agente falso em 3 passos (escreveu, leu de volta e rodou comando), progresso real no contexto e resumo com "Feito e confirmado" e "Não confirmado ou falhou"; passo que falha no modo projeto aparece no progresso e no resumo sem virar sucesso; limite do modo projeto com `MODO_PROJETO_MAX_STEPS=3` (3 comandos, aviso sem conclusão inventada); modo executar com ação destrutiva (card pendente, nada executado, confirmação, execução, continua no modo executar e resumo "feito e confirmado"); ferramenta `trocar_modo` no meio da conversa (modo guardado, próxima mensagem já com prompt de projeto).
- `node --check` passou em `src/chat.js`, `src/server.js`, `src/resumoTarefa.js`, `src/prompts.js` e `public/app.js`.
- Nada das peças 1 a 5 foi quebrado.

### O que NÃO foi testado aqui

- A interface no navegador: a pílula do modo e o clique para alternar não foram vistos/rodados em navegador (só a API, o HTML e a sintaxe do JS).
- Conversa com modelo real usando os modos (o comportamento do modelo ao seguir o prompt de projeto/executar e a qualidade do texto final); só foi testado com modelo falso e agente simulado.
- Migração da coluna `modo` em banco Turso/libSQL já existente com dados (o `ALTER TABLE` é o mesmo caminho usado antes para `resumo`; o teste de libSQL existente passou).
- Deploy no Render.

### O que o Danilo precisa fazer

1. Atualizar o código no Render (o `npm ci` não precisa de dependência nova nesta peça). O banco ganha a coluna `modo` sozinho ao iniciar.
2. Testar no chat: mandar `modo projeto`, ver a pílula mudar e pedir uma tarefa de vários passos no PC (por exemplo, criar um arquivo, ler de volta e rodar um comando); mandar `modo executar` e pedir um comando curto; mandar `modo normal` para voltar.
3. Conferir se o resumo separa "Feito e confirmado" de "Não confirmado ou falhou" e se uma ação destrutiva no modo executar ainda pede confirmação no card.
4. Opcional: ajustar `MODO_PROJETO_MAX_STEPS` (padrão 30) e `MODO_EXECUTAR_MAX_STEPS` (padrão 8) no Render.

Ficam para depois: o pacote próprio do agente no PC, se o Danilo quiser, e melhorias que ele pedir.

## Peça 5 — OCR de imagens e leitura de Word e Excel

### O que foi feito

- **OCR grátis e local para imagens** em `src/ocr.js`, usando `tesseract.js` 6.0.1 (Apache-2.0, WebAssembly) instalado como dependência. Sem chave, sem conta e sem serviço pago. A biblioteca só é carregada quando chega uma imagem; se faltar, o DeepHat devolve aviso claro e continua funcionando.
  - Aceita `png`, `jpg/jpeg`, `gif`, `bmp`, `webp`, `tif/tiff`; `svg`, `heic`, `heif` e `ico` recebem aviso de formato não suportado. Confere os bytes mágicos antes de carregar o OCR (imagem inválida é detectada na hora).
  - O texto reconhecido é normalizado e cortado em `ATTACH_TEXT_MAX_CHARS`; entra no contexto do modelo como **Texto reconhecido da imagem por OCR**, com aviso de que pode ter erros e ordem para não inventar nada.
  - Sem texto legível, imagem inválida, OCR desligado (`OCR_ENABLED=0`), biblioteca ausente, erro ou tempo esgotado (`OCR_TIMEOUT_MS`, 45 s) devolvem aviso claro; a imagem é guardada e o chat continua. O worker do OCR é encerrado sempre no `finally`.
- **Word (.docx) e Excel (.xlsx)** em `src/office.js`, sem serviço pago: abre o ZIP com `fflate` 0.8.2 (MIT) e lê o XML com expressões regulares, sem executar macros.
  - `.docx`: parágrafos, tabelas (células separadas por `|`), quebras, tabs, acentos e entidades XML; ignora texto de controle (`instrText`/`delText`).
  - `.xlsx`: abas (nome e ordem via `workbook.xml` + `rels`), `sharedStrings`, células inline, números, booleanos (`VERDADEIRO`/`FALSO`) e strings; até 200 linhas por aba; devolve `## Aba: Nome` e linhas `valor | valor`; corta no limite com aviso.
  - Arquivo corrompido, vazio ou sem a parte esperada devolve `erro` e vira aviso claro no chat, sem inventar conteúdo.
- **Anexos (`src/anexos.js`, `src/server.js`, `public/app.js`):** novas categorias `word` e `excel`; `.txt`, `.md`, `.csv` etc. continuam iguais; `.doc`/`.xls` antigos, `.exe`, `.zip` etc. são recusados com a lista do que é aceito. A extração não vaza no JSON da API (só `temTexto: true/false`). Download do Word/Excel mantém o tipo e os bytes originais. Front-end mostra os rótulos Word/Planilha Excel, "texto reconhecido por OCR" e confere o limite de imagem antes de subir.
- **Limites:** `ATTACH_IMAGE_MAX_MB` (padrão 5 MB) separado do limite geral (`ATTACH_MAX_FILE_MB`, 10 MB), com mensagem simples ("Imagem grande demais... Diminua a imagem... ou envie em PDF"). `GET /api/estado` informa `anexos.maxImagemMb` e `anexos.ocr`. Novas variáveis opcionais: `OCR_ENABLED`, `OCR_LANG` (padrão `por+eng`, validada), `OCR_TIMEOUT_MS`.
- **Prompt:** seção Anexos reescrita (OCR de imagem, Word, Excel, avisos e "nunca invente").
- **Documentação:** README com a nova seção 4 (tabela de tipos, como funciona o OCR, limite no Render free e caminhos grátis, variáveis, limitações de Word/Excel), seções seguintes renumeradas, estrutura e problemas comuns; `.env.example` com o bloco de OCR e limite de imagem.

### O que foi testado aqui

- `npm test`: **130 testes, 130 passaram, 0 falharam** (120 antigos + 10 novos em `tests/office-ocr.test.js`, com dados falsos e sem internet). Os novos cobrem: classificação de `.docx`/`.xlsx` e recusa de `.doc`/`.xls`; texto simples (csv/md/binário); DOCX (parágrafos, tabela, acentos, entidades, corte, corrompido, sem documento, vazio); XLSX (abas, `sharedStrings`, inline, número, booleano, corte, limite de linhas, corrompido, sem abas); OCR (normalização, tesseract falso, worker encerrado, bloco do modelo); OCR sem biblioteca, desligado, formato não suportado, imagem inválida sem carregar OCR, sem texto, erro e tempo esgotado (2 s no teste); config e `OCR_LANG`; fluxo no chat com Word + Excel + csv + md no contexto e download; fluxo no chat com OCR entrega o texto reconhecido; Word corrompido, Planilha corrompida, `.doc` antigo, imagem acima de 1 MB recusada e OCR desligado com aviso.
- **OCR real (tesseract.js de verdade):** num PNG de teste gerado aqui com o texto "DEEPHAT 123", `reconhecerTextoImagem` rodou em **899 ms** com `OCR_LANG=eng` e devolveu texto reconhecido ("ODEEFPHAT 12=" — a fonte de pixel art do teste confunde alguns glifos, mas prova o pipeline real: download/carregamento do modelo, WASM e leitura). Sem chave.
- **Ajustes em testes antigos (comportamento novo esperado):** o teste de imagem em `tests/anexos.test.js` agora espera o aviso de OCR (e roda com `OCR_ENABLED=0`); o teste de prompt em `tests/prompt.test.js` espera a nova seção Anexos. Nenhuma asserção de comportamento foi enfraquecida.
- Nada das peças 1 a 4 foi quebrado. Nenhuma chave real foi usada.

### O que NÃO foi testado aqui

- OCR com foto real de documento, print real de tela e o idioma padrão `por+eng` baixando os dois modelos ao vivo (o teste real usou `OCR_LANG=eng`); a precisão em letra pequena/ruidosa não foi medida.
- OCR rodando no Render free (tempo e memória reais): só foi medido neste ambiente Linux. O limite de tempo e o caminho alternativo estão explicados no README.
- Arquivos `.docx`/`.xlsx` gerados pelo Word/Excel de verdade (os testes usam ZIPs mínimos montados com `fflate`, com a mesma estrutura XML).
- Conversa com modelo real usando OCR/Word/Excel e deploy no Render.

### O que o Danilo precisa fazer

1. Rodar `npm ci` (ou deixar o Render instalar as dependências do `package-lock.json`): entram `tesseract.js` e `fflate`, sem chave e sem plano pago.
2. Testar no chat: mandar um print de tela PNG/JPG e pedir o que está escrito; anexar um `.docx` e um `.xlsx` e pedir um resumo. Conferir se o modelo cita o texto e, no caso de imagem, avisa que é OCR e pode ter erros.
3. No Render free, ver se o OCR responde no tempo (padrão 45 s). Se a imagem for pesada, reduzir/tirar print menor ou digitar o texto, como na seção 4 do README.
4. Opcional: ajustar `OCR_LANG`, `OCR_ENABLED`, `OCR_TIMEOUT_MS` ou `ATTACH_IMAGE_MAX_MB` no Render.

Ficam para as próximas peças: modos "projeto" e "executar".

## Peça 4 — Pesquisa no GitHub

### O que foi feito

- **Ferramenta `pesquisar_github`** em `src/github-busca.js` (sem dependências novas, só o `fetch` nativo), com três modos:
  - `repositorios`: busca no GitHub e devolve até 5 repositórios com nome, descrição, estrelas, linguagem, licença, último push (aproximado do último commit) e link; aceita filtro opcional de linguagem.
  - `detalhes`: lê um repositório (`dono/nome`) e mostra README curto (até 1.500 caracteres), licença, linguagem principal, issues abertas, branch padrão, último push e link.
  - `codigo`: devolve até 6 trechos com repositório, caminho, número da linha, link direto (`#L12`) e a licença do repositório. Com `GITHUB_TOKEN`, usa a busca oficial de código do GitHub. Sem chave, procura dentro dos arquivos do repositório informado: lê a árvore, ignora `node_modules`/`vendor`/locks/binários, escolhe até 6 arquivos e procura as linhas que têm todos os termos. Sem chave e sem repositório, explica que precisa de um dos dois e não inventa resultado.
- **Licença em destaque:** `resumirLicenca` traduz a licença para linguagem simples (permissiva, domínio público, copyleft fraco, GPL, AGPL ou sem licença/todos os direitos reservados). Aparece em cada item, no rodapé de instruções e no bloco **Fontes consultadas** no fim da resposta (que agora junta web e GitHub e mostra "(licença: ...)").
- **Limites grátis respeitados:** cache de 5 minutos por resposta, teto de 10 pedidos por pesquisa, leitura de no máximo 6 arquivos e bloqueio local quando o GitHub informa `x-ratelimit-remaining: 0`. Quando o limite estoura (403/429), o erro diz o horário de Brasília para tentar de novo e que nada foi inventado. Erros de 404, 401 (token recusado), 403 comum, 5xx, tempo esgotado e falha de rede têm mensagem clara; o token nunca aparece na saída, no log ou no erro.
- **Integração no agente:** ferramenta registrada em `src/tools.js` (validação de modo, repositório, consulta e linguagem; não pede confirmação), executada em `src/chat.js` sem precisar do agente do PC, rótulo no resumo da tarefa (`Buscar repositórios no GitHub`, `Ver detalhes no GitHub`, `Buscar código no GitHub`) e linha de verificação com fontes encontradas.
- **Prompt:** nova seção **Pesquisa no GitHub** (modos, citar links, destacar licença, explicar falta de chave, avisar quando o limite estourar, não inventar) e a frase antiga que dizia que a consulta ao GitHub não estava ligada foi removida.
- **Configuração opcional:** `GITHUB_TOKEN` (o mesmo da auto-melhoria; vazio por padrão), `GITHUB_API_URL`, `GITHUB_SEARCH_TIMEOUT_MS` (10 s) e `GITHUB_SEARCH_MAX_FILES` (6).
- **Documentação:** README com a nova seção 9 (modos, busca de código sem chave, licenças, limites, variáveis, limitações), seções seguintes renumeradas, tabela de ferramentas, estrutura e problemas comuns; `.env.example` com o bloco da pesquisa no GitHub.

### O que foi testado aqui

- `npm test`: **120 testes, 120 passaram, 0 falharam** (108 antigos + 12 novos em `tests/github-busca.test.js`, com dados falsos e sem internet). Os novos cobrem: resumo de licenças e normalização de `dono/nome`; busca de repositórios (campos, links, sem `Authorization`); detalhes com README e token (e README ausente); limite grátis com horário e bloqueio local sem novo pedido; erros 404/401/403/503/rede sem vazar token; busca de código sem chave e sem repositório; busca de código dentro do repositório (linha, link `#L`, licença, arquivos ignorados); nada encontrado e teto de pedidos; busca de código com token; prompt; fluxo completo no chat com licença e bloco **Fontes consultadas**; fluxo com limite estourado sem fonte inventada.
- **Teste real na API do GitHub (não é parte do `npm test`):** busca de repositórios (`ufw debian firewall`, linguagem shell) devolveu 5 repositórios com licença e link; detalhes de `octocat/Hello-World` devolveram README, issues e "sem licença declarada"; busca de código sem chave dentro de `octocat/Hello-World` achou o trecho no `README` com link `#L1` e licença. Tudo sem token.
- **Ajustes em testes antigos:** o teste de ferramentas passou de 10 para 11 ferramentas; o teste de unidades agora espera `pesquisar_github` ligada (e o nome antigo `consultar_github` ainda inexistente); o teste do prompt de pesquisa na web trocou a frase antiga "ainda não tem consulta ao GitHub" pela orientação nova ("use pesquisar_github"). Nenhuma asserção de comportamento foi enfraquecida.
- Nada das peças 1, 2 e 3 foi quebrado (OpenViking, pesquisa web e agente continuam passando). Nenhuma chave real foi usada.

### O que NÃO foi testado aqui

- Busca de código com `GITHUB_TOKEN` real: só com GitHub falso (não há token nesta peça).
- Conversa com modelo real usando a ferramenta e o deploy no Render.
- Repositórios privados e GitHub Enterprise.
- Limite real estourado ao vivo: o tratamento foi testado com respostas falsas 403/429 com os cabeçalhos do GitHub.

### O que o Danilo precisa fazer

1. Nada é obrigatório para começar: repositórios, detalhes e código dentro de um repositório funcionam sem chave. Basta subir o código novo e testar.
2. Pedir no chat algo como "pesquise no GitHub o repositório e
   mostre a licença" ou "procure no repositório dono/nome o trecho X". Conferir os links e a licença.
3. Opcional: criar um token só de leitura pública no GitHub e colocar como `GITHUB_TOKEN` no Render. Isso libera a busca de código em qualquer repositório e aumenta o limite grátis. O mesmo token serve para a auto-melhoria.
4. Se não usar a busca de código com token, não configure nada além do que já existe.

Ficam para as próximas peças: OCR, leitura de Word e Excel, e os modos "projeto" e "executar".

## Peça 3 — Pesquisa na web com fontes

### O que foi feito

- **Pesquisa na web de volta:** novo módulo `src/pesquisa-web.js` (sem dependências novas, só o `fetch` nativo) e a ferramenta `pesquisar_web` no agente. Não precisa de chave, de cartão nem do agente do PC ligado.
- **Busca grátis com reservas:** tenta DuckDuckGo HTML (`html.duckduckgo.com`), depois Bing (`www.bing.com`) e depois Mojeek (`www.mojeek.com`). Se um falhar ou não achar nada, tenta o próximo. Se todos falharem, o erro diz o motivo de cada buscador e que nenhuma fonte foi inventada.
- **Leitura das páginas:** abre até 3 páginas dos primeiros resultados, extrai o texto útil (prefere `<article>`/`<main>`, tira script, estilo, menu, cabeçalho, rodapé e formulário, decodifica entidades HTML) e corta em 1800 caracteres por página. PDF e páginas que não abrem entram como "página não lida", usando só título e resumo do buscador.
- **Resposta com fontes:** o resultado da ferramenta traz as fontes numeradas com título, link, resumo e trecho lido, mais instruções para o modelo citar cada fato com link Markdown e marcar o que é conhecimento próprio como "resposta do modelo sem fonte". O prompt de sistema ganhou a seção **Pesquisa na web** com essas regras (e avisa que a consulta ao GitHub continua desligada).
- **Garantia no servidor:** se o turno usou `pesquisar_web` com sucesso, o servidor acrescenta no fim da resposta o bloco **Fontes consultadas** com os links encontrados (marcando as páginas não lidas) e a frase que separa fato com fonte de resposta do modelo. Assim um link não some se o modelo esquecer de citar.
- **Resumo da tarefa:** mostra `Pesquisar na web: <consulta>` e a linha `Pesquisa na web: N de N consulta(s), N fonte(s), N página(s) lida(s)`.
- **Configuração opcional:** `WEB_SEARCH_TIMEOUT_MS`, `WEB_SEARCH_MAX_RESULTS`, `WEB_READ_MAX_PAGES`, `WEB_READ_MAX_CHARS` e `WEB_SEARCH_URL` (uso avançado/teste). Sem nenhuma delas, funciona igual.
- **Memória:** toda busca bem-sucedida fica no histórico da conversa com os links e entra no resumo da tarefa. O DeepHat não grava toda busca na memória persistente automaticamente para não poluir a tela Memória; o modelo continua usando `salvar_memoria` para o que for duradouro, e o OpenViking (se ligado) guarda a conversa.
- **Documentação:** README com a nova seção 8 (como funciona, variáveis, limitações, memória), seções seguintes renumeradas, tabela de ferramentas, estrutura e problemas comuns; `.env.example` com o bloco da pesquisa.

### O que foi testado aqui

- `npm test`: **108 testes, 108 passaram, 0 falharam** (97 antigos + 11 novos em `tests/pesquisa-web.test.js`, com dados falsos e sem internet). Os novos cobrem: parsers de DuckDuckGo, Bing e Mojeek; extração de texto da página (tira script/estilo/menu/rodapé, decodifica `&amp;`, corta no limite); falha do primeiro buscador com o próximo funcionando; busca que funciona de primeira sem chamar os outros; todos os buscadores falhando com erro claro; buscador sem resultados; página que não abre sem derrubar a pesquisa; `ler_paginas=false`; validação de `WEB_SEARCH_URL`; prompt de sistema; fluxo completo no chat (ferramenta chamada, leitura da página, links no fim da resposta e no resumo) e fluxo de falha sem fonte inventada.
- **Teste real na internet (não é parte do `npm test`):** `pesquisarNaWeb('ufw debian firewall')` rodou neste ambiente e o DuckDuckGo respondeu; o DeepHat achou 3 fontes, abriu e leu a primeira página (DigitalOcean) e extraiu o texto.
- **Ajustes em testes antigos (sem enfraquecer nenhum):** os testes que contavam 9 ferramentas e negavam `pesquisar_web` agora esperam 10 ferramentas, `pesquisar_web` ligada e `consultar_github` ainda desligada. Dois testes de fallback (`tests/fallback-cadeia.test.js` e `tests/seletor-modelo.test.js`) ganharam `CHAT_TPM_GROQ` alto para olhar só a ordem de fallback: com o prompt novo (seção da pesquisa), o teto de tokens por minuto da Groq passou a disparar uma compactação extra no meio desses testes. Nenhuma asserção de comportamento foi removida.
- Nada das peças 1 e 2 foi quebrado (OpenViking e agente continuam com os testes passando). Nenhuma chave real foi usada.

### O que NÃO foi testado aqui

- Bing e Mojeek na internet real: os dois têm testes com HTML falso no formato deles, mas, como o DuckDuckGo respondeu de primeira, não foram exercitados ao vivo.
- Conversa com modelo real usando a pesquisa: sem chaves nesta peça. O fluxo foi testado com modelo falso, conferindo o texto que a ferramenta devolve, o bloco de fontes no fim e o prompt.
- Páginas que só funcionam com JavaScript, PDFs e sites que bloqueiam robôs: o código trata como "página não lida", mas não foi testado em sites reais desse tipo.
- Deploy no Render (a saída para a internet do Render free não foi testada aqui).

### O que o Danilo precisa fazer

1. Não precisa configurar nada para a pesquisa funcionar: ela usa buscadores grátis sem chave. Basta subir o código novo no Render e testar.
2. Pedir no chat algo como "pesquise na web como liberar SSH com ufw no Debian e me diga as fontes". Conferir se a resposta cita links e se o bloco **Fontes consultadas** aparece no fim.
3. Se quiser ajustar tempo, número de fontes ou páginas, usar as variáveis `WEB_SEARCH_*`/`WEB_READ_*` no Render (opcionais).

Ficam para as próximas peças: pesquisa no GitHub, OCR, leitura de Word e Excel, e os modos "projeto" e "executar".

## Peça 2 — Memória forte com OpenViking (opcional)

### O que foi feito

- **Estudo do OpenViking** (github.com/volcengine/OpenViking, openviking.ai, versão 0.5.9): base de contexto que guarda recursos, memórias e sessões como arquivos `viking://`, busca por significado (vetores) e extrai memórias duradouras no commit da sessão. Roda como servidor Python próprio (porta 1933), com API HTTP em `/api/v1/...`. Licença **AGPLv3**.
- **Integração sem copiar código:** `src/openviking.js` só faz chamadas HTTP à API do OpenViking. Nenhuma linha do OpenViking foi copiada para o DeepHat e as licenças não foram misturadas.
- **Opcional de verdade:** sem `OPENVIKING_URL`, nada muda (a memória atual e a tela Memória continuam iguais). Com `OPENVIKING_*` definidas, o DeepHat:
  - guarda cada conversa na sessão `deephat-<id>` (mensagens de usuário e assistente, sem repetir o que já foi enviado);
  - faz commit a cada `OPENVIKING_COMMIT_EVERY` mensagens (padrão 6) para o OpenViking extrair memórias;
  - antes de responder, busca memórias por significado (`context_type: memory`) e injeta um bloco **Memória de longo prazo (OpenViking)** no prompt;
  - nunca quebra a conversa se o OpenViking estiver fora do ar (só registra aviso no log e segue).
- **Diagnóstico:** `GET /api/openviking` (exige login) mostra configurado, disponível, URL e erro, sem expor chave.
- **Configuração grátis do OpenViking:** `scripts/openviking-config.js` (`npm run openviking:config`) gera `openviking/ov.conf` apontando o VLM para Inferway, Groq, OpenRouter, Malibu, Gemini, Ollama ou um provedor compatível. O arquivo guarda só referências `${VARIAVEL}`, nunca o valor da chave. Embedding local (grátis) é o padrão; Ollama também é aceito.
- **Documentação:** README com a seção 8 (o que o OpenViking faz, licença AGPLv3, como ligar depois do deploy, o que é grátis e o que é pago/desligado) e `.env.example` com as variáveis novas.

### O que foi testado aqui

- `npm test`: **97 testes, 97 passaram, 0 falharam** (88 antigos + 9 novos em `tests/openviking.test.js`). Os novos cobrem: OpenViking desligado; ligado (sessão, mensagens, commit, busca e bloco no prompt); fora do ar sem quebrar o chat; sincronização sem duplicar e commit a cada N; busca com 401 sem vazar chave; bloco do prompt; gerador de `ov.conf` (provedores grátis, chave nunca escrita no arquivo); validação de `OPENVIKING_URL`; diagnóstico.
- **OpenViking real 0.5.9** instalado com `pip install "openviking[local-embed]"` no Linux deste ambiente e iniciado em `127.0.0.1:1933` (modo dev): `/health` e `/ready` OK. `tests/e2e-openviking-real.mjs` passou: o DeepHat viu o OpenViking em `/api/openviking`, conversou, a sessão `deephat-<id>` apareceu no OpenViking com as 2 mensagens (usuário e assistente) e commit aceito. Também foi gravada uma memória pelo próprio OpenViking e a busca por embedding real (modelo local `bge-small-zh-v1.5-f16`, sem chave) devolveu o texto, que entrou no prompt do DeepHat como **Memória de longo prazo (OpenViking)**.
- O teste real também mostrou um detalhe importante: sem o extra `openviking[local-embed]`, o embedding local falha com `EmbeddingConfigurationError` (falta `llama-cpp-python`). Por isso o README manda instalar com esse extra ou usar Ollama.
- O gerador de `ov.conf` foi usado para subir o OpenViking real, sem chave no arquivo.
- Agente e testes antigos continuam passando (nada da peça 1 foi quebrado). Nenhuma chave real foi usada.

### O que NÃO foi testado aqui

- **Extração automática de memórias pelo VLM:** o commit foi aceito pelo OpenViking real, mas a extração em segundo plano precisa de um VLM de verdade (Inferway/Groq/OpenRouter/Malibu); como não há chaves nesta peça, esse passo rodou contra um endpoint inexistente e falhou em segundo plano, como esperado. A busca e a injeção foram testadas com memória real gravada no OpenViking e com OpenViking simulado. Testar com modelo real fica para o Danilo.
- OpenViking em Docker, com autenticação (`root_api_key`), em outra máquina ou atrás de HTTPS, e Ollama local.
- Integração visual na tela (não há mudança de interface; só o endpoint de diagnóstico).

### O que o Danilo precisa fazer para usar o OpenViking

1. Ter um lugar com disco para o OpenViking rodar (PC dele com túnel, ou VPS grátis; no Render free o disco some quando dorme).
2. Instalar com `pip install "openviking[local-embed]"` (ou `uv tool install --python 3.13 "openviking[local-embed]"`) e ter uma chave grátis de VLM (Inferway, Groq, OpenRouter ou Malibu — a mesma do DeepHat) ou Ollama local.
3. Rodar `OPENVIKING_VLM_PROVIDER=groq npm run openviking:config` (troque pelo provedor escolhido) e subir com `OPENVIKING_CONFIG_FILE=... openviking-server`.
4. Colocar `OPENVIKING_URL` (e `OPENVIKING_API_KEY`, se usar Docker/autenticação) nas variáveis do servidor do DeepHat e conferir `GET /api/openviking`.

---

## Peça 1 — Base

## Origem

Base copiada do repositório público `danilloia59-source/df-agent` (branch `main`, commit `a534caf`, DF Agent, 88/88 testes). O repositório original não foi alterado e nada foi publicado em nome dele.

## O que foi feito

- **Nome e identidade:** tudo que era DF Agent virou DeepHat (interface, prompts, logs, servidor, agente Go, instaladores, scripts, Docker, Render, cookie de sessão, variáveis do agente `DEEPHAT_*`, pasta `DeepHatAgentWorkspace`, executável `DeepHatAgent.exe`, zip `dist/DeepHatAgent-windows.zip`). O prompt de sistema agora apresenta o DeepHat como assistente de cybersecurity (ofensiva e defensiva) e DevOps, que ensina com palavras simples.
- **O que não entrou nesta peça:** `pesquisar_web` e `consultar_github` foram removidas do código, das definições de ferramentas, do prompt, dos rótulos e dos testes. `src/search.js` foi apagado. `src/github.js` ficou só com a publicação da auto-melhoria. O prompt avisa que busca web e consulta ao GitHub ainda não estão ligadas. OpenViking, OCR, leitura de Word/Excel e os modos "projeto" e "executar" não existiam nesta base e não foram adicionados.
- **Trazido do DF Agent:** servidor Node.js com chat web e login; agente do PC e ligação com o servidor; cadeia de provedores grátis (Inferway qwen4/qwen3.8, Groq, OpenRouter, Inferway conta 2, Malibu, NVIDIA NIM, Cloudflare, OrcaRouter) com teto de gasto US$ 0,00; card de confirmação; resumo da tarefa só com o que rodou de verdade (caminho absoluto e saída); anexos; seletor de modelo; ajustes no banco; comandos repetidos; espera automática; diagnóstico por provedor; e tudo o que a missão 11 acrescentou.
- **Documentação:** `README.md`, `RELATORIO.md` e `.env.example` reescritos para o DeepHat, sem chaves reais. As capturas antigas do DF Agent foram removidas.
- **Repositórios padrão:** os padrões de auto-melhoria e backup agora apontam para `deephat` (configuráveis), não para o repositório do DF Agent.
- **Agente recompilado:** `DeepHatAgent.exe` (Windows amd64), binário Linux e `dist/DeepHatAgent-windows.zip` gerados a partir dos fontes renomeados.

## O que foi testado aqui

- `npm test`: **88 testes, 88 passaram, 0 falharam** (provedor de modelo falso e agente simulado; sem chave e sem internet).
- `node tests/e2e-agente-real.mjs` com o binário Linux do agente: **OK** (arquivos, comando, bloqueio de caminho fora da pasta, bloqueio de link simbólico, confirmação, falha e anexo).
- `bash agent/build.sh` com Go 1.22.12: `go vet`, compilação Windows (`DeepHatAgent.exe`), compilação Linux e montagem do zip — todos sem erro.
- Nenhuma chave de API real foi usada.

## O que não foi testado aqui

- Execução real do `instalar.bat` / `DeepHatAgent.exe` no Windows (atalhos, pasta Inicializar, PowerShell 5.1, SmartScreen).
- Conversa com modelos reais (sem chaves nesta peça).
- Deploy no Render/Turso e backup/publicação reais.

## O que precisa do Danilo

1. Criar as contas e chaves gratuitas (Inferway; opcionalmente Groq, OpenRouter, Malibu, NVIDIA, Cloudflare, OrcaRouter).
2. Criar o banco gratuito no Turso.
3. Definir `APP_PASSWORD` e `AGENT_TOKEN` fortes.
4. Fazer o deploy (Render + Turso ou VPS) e abrir o chat uma vez.
5. Instalar o agente no Windows com a URL e o `AGENT_TOKEN` e confirmar **Agente online**.
6. Testar com um modelo real: conversa, listar arquivos, uma ação com confirmação e a tela Memória.

Ficam para as próximas peças: OpenViking, pesquisa web, pesquisa no GitHub, OCR, leitura de Word e Excel, e os modos "projeto" e "executar".
