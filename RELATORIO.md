# Relatório — DeepHat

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
