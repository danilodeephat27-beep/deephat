# DeepHat

Assistente gratuito na nuvem, no estilo do DeepHat: **cybersecurity (ofensiva e defensiva) e DevOps**. Conversa em português do Brasil, lembra do que é importante entre conversas e executa comandos e ferramentas no PC do Danilo por meio de um agente leve. Usa só serviços gratuitos.

> **Estado atual:** peça 1 (base, 88/88 testes), peça 2 (memória de longo prazo opcional com OpenViking, 97/97), peça 3 (pesquisa na web com fontes, 108/108) e peça 4 (pesquisa no GitHub, 120/120). O servidor, o agente em Linux, o OpenViking real, a pesquisa na web e a pesquisa no GitHub foram rodados aqui. O instalador do Windows, as chaves reais e o deploy ficam para o Danilo.

## O que está nesta base

- **Servidor Node.js** com chat web e login por senha (`APP_PASSWORD`), sessão em cookie `HttpOnly` + `SameSite=Lax`, bloqueio após 8 tentativas erradas, proteção contra CSRF e limite de tamanho de requisição.
- **Agente do PC**: `DeepHatAgent.exe` (Windows, sem dependências), instalador, desinstalador, atalho na Área de Trabalho, início automático e log. Fala com o servidor por HTTPS + `AGENT_TOKEN` (long-poll).
- **Cadeia de provedores grátis**, todos com teto de gasto **US$ 0,00**:
  1. escolhido no seletor (padrão: modelo configurado no servidor, ex.: `qwen/qwen4-35b-a3b-uncensored` na Inferway);
  2. `inferway/qwen3.8-27b-uncensored` (mesma conta Inferway);
  3. provedor padrão (se não foi o primeiro);
  4. Groq;
  5. OpenRouter Free;
  6. Inferway conta 2 (`LLM_API_KEY_2`);
  7. Malibu (`glm-5.3-flash-uncensored`);
  8. reservas opcionais NVIDIA NIM, Cloudflare Workers AI e OrcaRouter.
  Sem a chave, cada provedor é pulado sem erro.
- **Card de confirmação** para ações destrutivas (apagar arquivo, mexer em configuração do sistema, instalar/remover software, comandos perigosos). O resto executa sozinho.
- **Resumo da tarefa** montado pelo servidor: só mostra o que o agente confirmou, com caminho absoluto dos arquivos e a saída real dos comandos.
- **Anexos no chat** (PDF, imagem, vídeo e texto), com extração de texto de PDF e texto.
- **Seletor de modelo** no topo do chat. A escolha fica salva no banco (tabela `ajustes`) e sobrevive a recarregar a página.
- **Comandos repetidos** com os mesmos argumentos no mesmo turno não rodam de novo.
- **Espera automática** quando o provedor informa um tempo curto (`Retry-After`); limite diário marca o provedor como sem cota até o horário de reset.
- **Diagnóstico por provedor** no erro (`GET /api/diagnostico`) e consumo por dia/provedor/modelo (`GET /api/consumo`).
- **Compactação de contexto**, recuperação de resposta vazia/cortada e de tarefa interrompida.
- **Tudo o que a missão 11 acrescentou**: cadeia ampliada, consumo de tokens, compactação em etapas, espera curta, recuperação, diagnóstico e verdade nas ações.
- **Memória persistente** (fatos, preferências, decisões e resumos automáticos), tela **Memória** para ver, adicionar e apagar.
- **Memória de longo prazo opcional** com OpenViking, por HTTP (seção 10).
- **Pesquisa na web com fontes** (`pesquisar_web`): busca grátis em DuckDuckGo, Bing e Mojeek, lê as páginas e responde citando os links (seção 8).
- **Pesquisa no GitHub** (`pesquisar_github`): busca repositórios, lê README e licença de um projeto e acha trechos de código, grátis e com a licença destacada (seção 9).
- **Auto-melhoria** (`melhorar_codigo`) com card de confirmação, backup, testes numa cópia e publicação só se os testes passarem; e **backup no Codeberg** opcional.

## O que NÃO entra nesta base (fica para as próximas)

- OCR
- Ler Word e Excel
- Modos "projeto" e "executar"

A publicação da auto-melhoria no GitHub continua existindo, mas só roda se `GITHUB_TOKEN` e o repositório forem configurados pelo Danilo. O mesmo token, se existir, também é usado (de forma opcional) pela pesquisa de código no GitHub.

## Como funciona

```
 Danilo (navegador no PC ou celular)
        │  HTTPS + login (cookie de sessão)
        ▼
 ┌───────────────────────────────────────────────────────────┐
 │  Servidor DeepHat na nuvem (Node.js, Docker)              │
 │  • interface web (chat + memória)                         │
 │  • login por senha                                        │
 │  • cérebro: cadeia de modelos grátis (US$ 0,00)           │
 │  • memória persistente (SQLite local ou Turso)            │
 │  • confirmação de risco e resumo real das ações           │
 └───────────────────────────┬───────────────────────────────┘
                             │  HTTPS + token do agente
                             │  (long-poll de comandos e resultados)
                             ▼
 ┌───────────────────────────────────────────────────────────┐
 │  Agente DeepHat no PC Windows (DeepHatAgent.exe)          │
 │  • comandos PowerShell        • ler / listar / escrever   │
 │  • apagar arquivos            • instalar pacotes          │
 │  Tudo restrito à pasta de trabalho permitida              │
 └───────────────────────────────────────────────────────────┘
```

O cérebro fica na nuvem. O PC não roda modelo de IA e não precisa de Ollama, Python ou Node para o agente funcionar.

## 1. Rodar localmente

Requer Node.js 22.5 ou mais novo (recomendado: Node 24). O banco local usa o `node:sqlite` embutido.

```bash
npm ci
cp .env.example .env
# edite o .env (veja abaixo)
npm start
```

Abra `http://localhost:3000` e entre com a senha definida em `APP_PASSWORD`.

Para gerar senha e token fortes (rode duas vezes e use um valor em cada variável):

```bash
node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))"
```

Para testar a interface **sem nenhuma chave de modelo**, use `LLM_PROVIDER=mock`. O modo demonstração responde com textos fixos e mostra uma faixa avisando que não é uma IA real.

### Testes automatizados

```bash
npm test
```

Os testes usam um provedor de modelo falso (HTTP compatível com OpenAI), um agente simulado, um OpenViking simulado, um buscador/páginas web falsos e um GitHub falso; não precisam de chave nem de internet. Incluem o fluxo com o OpenViking desligado e ligado (guardar conversa, commit, busca de memória no prompt e OpenViking fora do ar), a pesquisa na web com fontes (buscador que falha e o próximo funciona, leitura de página, erro claro quando todos falham e links no fim da resposta) e a pesquisa no GitHub (repositórios, detalhes com README e licença, código sem chave dentro do repositório, código com token, limite grátis estourado e links no fim da resposta).

Teste ponta a ponta com um OpenViking real já rodando (opcional):

```bash
OPENVIKING_URL=http://127.0.0.1:1933 node tests/e2e-openviking-real.mjs
```

Teste ponta a ponta com o agente real em Linux (precisa do Go 1.22+):

```bash
GO=/caminho/para/go bash agent/build.sh
DEEPHAT_AGENT_BIN=agent/bin/deephat-linux node tests/e2e-agente-real.mjs
```

## 2. Modelo grátis (cérebro)

Todas as opções abaixo são gratuitas. Nenhuma chave real vem no projeto.

| Provedor | Como configurar | Onde obter a chave |
| --- | --- | --- |
| Inferway (padrão sugerido) | `LLM_PROVIDER=custom`, `LLM_BASE_URL=https://api.inferway.ai/v1`, `LLM_MODEL=qwen/qwen4-35b-a3b-uncensored`, `LLM_API_KEY` | painel da Inferway |
| OpenRouter Free | `LLM_PROVIDER=openrouter`, `LLM_MODEL=openrouter/free` | <https://openrouter.ai/keys> |
| Groq | `LLM_PROVIDER=groq`, `LLM_MODEL=openai/gpt-oss-120b` | <https://console.groq.com/keys> |
| Google Gemini | `LLM_PROVIDER=gemini`, `LLM_MODEL=gemini-3.8-flash` | <https://aistudio.google.com/apikey> |
| Demonstração | `LLM_PROVIDER=mock` | não precisa |

As chaves extras da cadeia (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, `LLM_API_KEY_2`, `MALIBU_API_KEY`, `NVIDIA_API_KEY`, `CLOUDFLARE_API_KEY` + `CLOUDFLARE_ACCOUNT_ID`, `ORCAROUTER_API_KEY`) são opcionais. Sem a chave, o provedor é pulado.

O modelo precisa saber usar *tool calling*. Sem isso, o chat ainda conversa, mas não executa ferramentas.

### Seletor de modelo

O botão do modelo no topo do chat abre o seletor. Cada item mostra o nome, a descrição e o status: **Em uso**, **Disponível** ou **Indisponível** (com o motivo, por exemplo `falta a chave GROQ_API_KEY no servidor`). Ao clicar num modelo disponível, o site chama `POST /api/modelo`; a escolha vale para as próximas mensagens, fica salva no banco (tabela `ajustes`, chave `modelo_preset`) e não muda o padrão do servidor.

### Reserva e diagnóstico

Se o modelo falhar (limite/cota, HTTP 429, timeout, sem conexão, erro 5xx), o servidor tenta o próximo da cadeia e avisa no chat em linguagem simples. **Não há fallback** para erro 400/413 de tamanho de mensagem nem para recusa do modelo. O fallback não altera a escolha salva no seletor.

- `GET /api/consumo` (com login): resumo de tokens do dia por provedor/modelo.
- `GET /api/diagnostico` (com login): estado de cada provedor e gasto (teto **US$ 0,00**).
- Nenhuma chave aparece em log, sessão, resposta ou mensagem de erro.

### Personalidade e "sem censura"

- O prompt de sistema pede português do Brasil informal, direto, sem sermão e sem "não posso ajudar com isso". O DeepHat ajuda com cybersecurity ofensiva e defensiva, DevOps, código e automação, e ensina com palavras simples porque o Danilo está aprendendo.
- Em pentest, análise de vulnerabilidade, reconhecimento e automação em máquina do Danilo ou em ambiente autorizado, entrega o código e explica como usar.
- Contra terceiros sem autorização: diz em uma frase que precisa de autorização e segue com o que dá para fazer no ambiente dele ou de forma defensiva. Nunca gera código para atacar terceiros.
- Os filtros do provedor não podem ser desativados e o DeepHat não tenta burlá-los. Modelos "uncensored" reduzem recusas, mas não eliminam.

## 3. Memória e anexos

A memória fica no banco (SQLite local ou Turso) e entra no prompt de toda conversa nova. Tipos: `fato`, `preferencia`, `decisao` e `resumo` (automático a cada `SUMMARY_EVERY` mensagens, padrão 6). Na tela **Memória** o Danilo vê, adiciona e apaga itens.

Anexos pelo clipe: **PDF, imagem, vídeo e texto**. PDF e texto têm o texto extraído e enviado ao modelo; imagem e vídeo são guardados e o modelo é avisado. Limites por `ATTACH_MAX_FILE_MB` (padrão 10) e `ATTACH_MAX_TOTAL_MB` (padrão 20). Cada anexo tem link em `/api/anexos/<id>` (exige login).

## 4. Ferramentas e confirmação

| Ferramenta | Onde executa | Pede confirmação? |
| --- | --- | --- |
| `salvar_memoria` | Servidor | Não |
| `listar_arquivos` | PC, pasta de trabalho | Não |
| `ler_arquivo` | PC, pasta de trabalho | Não |
| `escrever_arquivo` | PC, pasta de trabalho | Não |
| `executar_comando` | PC, PowerShell | Só quando o classificador marca como perigoso |
| `apagar_arquivo` | PC, pasta de trabalho | **Sempre** |
| `instalar_pacote` | PC, `winget`, `pip`, `npm` ou `choco` | **Sempre** |
| `backup_codeberg` | Servidor | Não |
| `pesquisar_web` | Servidor (internet) | Não |
| `pesquisar_github` | Servidor (API do GitHub) | Não |
| `melhorar_codigo` | Servidor (o próprio código) | **Sempre** |

Quando uma ação precisa de confirmação, o servidor **não envia nada ao PC**: cria uma ação pendente e mostra um card no chat com uma frase simples, os detalhes e os botões **Confirmar** e **Recusar**. Se o agente estiver offline, nenhum card é criado e o chat avisa na hora.

O classificador de risco é uma heurística. As travas reais são o token do agente, a pasta de trabalho restrita, a confirmação e os privilégios normais do usuário.

## 5. Resumo da tarefa

Quando um turno usa ferramentas, o servidor monta um resumo curto a partir dos passos que rodaram, sem depender do modelo. O resumo fica no campo `resumo` da mensagem final e aparece no chat num quadro com: **Feito**, **Testes e verificações**, **Saída dos comandos**, **Arquivos criados ou alterados**, **Caminhos no PC**, **Comandos repetidos evitados**, **Falhou, foi recusado ou ficou pendente** e **Próximos passos**. Ele só mostra o que o agente confirmou, com caminho absoluto do arquivo e saída real do comando.

## 6. Agente no PC (Windows)

O pacote fica em `dist/DeepHatAgent-windows.zip` (gerado por `bash agent/build.sh`). Os mesmos arquivos ficam em `agent/`:

| Arquivo | Para que serve |
| --- | --- |
| `DeepHatAgent.exe` | Agente (Windows 64 bits, sem janela, sem dependências) |
| `instalar.bat` / `instalar.ps1` | Instalador: copia, configura, cria atalhos e inicia |
| `desinstalar.bat` / `desinstalar.ps1` | Remove agente, configuração, token e atalhos |
| `LEIA-ME.txt` | Instruções curtas |

Passo a passo no PC:

1. Tenha o endereço do servidor e o `AGENT_TOKEN` (diferente da senha do chat).
2. Extraia o zip para uma pasta comum e clique duas vezes em `instalar.bat`.
3. Informe o endereço, o token e a pasta de trabalho (sugestão: `C:\Users\SEU_USUARIO\DeepHatAgentWorkspace`).
4. Espere **"DeepHat instalado e iniciado"**.
5. Abra o chat, faça login e confira **Agente online** no topo.
6. Teste: *"Liste os arquivos da pasta de trabalho"*.

O agente é instalado em `%LOCALAPPDATA%\DeepHatAgent` (configuração, token e `agent.log`). Ele só trabalha na pasta escolhida, bloqueia `..`, caminhos absolutos, links simbólicos e não apaga pastas. Roda como usuário comum, sem administrador.

## 7. Colocar na nuvem (opção gratuita)

A opção sem cartão é **Render Free + Turso Free**. O disco do Render free é apagado quando o serviço dorme ou é reimplantado; por isso o banco fica no Turso.

1. Crie o banco gratuito no Turso e copie a URL (`libsql://...`) e um token.
2. Envie o código para um repositório seu no GitHub (quando o Danilo quiser).
3. No Render: **New → Blueprint** → selecione o repositório. O `render.yaml` pede `APP_PASSWORD`, `AGENT_TOKEN`, `LLM_API_KEY`, `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`. Ajuste `LLM_PROVIDER`, `LLM_BASE_URL` e `LLM_MODEL` para a Inferway (ou outro provedor gratuito).
4. Faça o deploy. A URL pública fica no topo do serviço.
5. Abra a URL, faça login e confira `curl https://SUA-URL/api/health`.
6. Instale o agente no PC com a URL e o `AGENT_TOKEN`.

Também há `Dockerfile`, `docker-compose.yml` e `deploy.sh` para uma VPS com Docker + Caddy (HTTPS). Veja o `.env.example` para todas as variáveis.

## 8. Pesquisa na web com fontes (grátis)

O DeepHat tem de volta a ferramenta `pesquisar_web`. Ele pesquisa na internet, abre as primeiras páginas e responde citando os links de onde tirou cada informação. Não precisa de chave, de cartão nem de serviço pago, e roda no próprio servidor do DeepHat (não precisa do agente do PC ligado).

### Como funciona

1. O modelo chama `pesquisar_web` com o assunto (ex.: "como liberar SSH com ufw no Debian") quando precisa de informação atual ou que não tem certeza.
2. O DeepHat busca em buscadores gratuitos, nesta ordem: **DuckDuckGo HTML** (`html.duckduckgo.com`), **Bing** (`www.bing.com`) e **Mojeek** (`www.mojeek.com`). Se um falhar ou não achar nada, tenta o próximo. Se todos falharem, a ferramenta devolve um erro claro dizendo o motivo de cada um, e o modelo avisa o Danilo sem inventar fontes.
3. Ele abre até 3 páginas dos primeiros resultados (sem JavaScript, só o HTML) e tira o texto útil: título, parágrafos e listas, sem menu, rodapé, script ou estilo. Páginas que não abrem entram só com título, resumo do buscador e o aviso "página não lida".
4. O resultado volta para o modelo com as fontes numeradas, cada uma com título, link, resumo do buscador e o trecho lido. O prompt manda citar cada fato com link Markdown (ex.: "Segundo a fonte [1](https://...), ...") e marcar o que for conhecimento próprio como **resposta do modelo sem fonte**.
5. No fim, o próprio servidor confere: se a resposta veio de uma pesquisa na web, ele acrescenta o bloco **Fontes consultadas** com os links encontrados (marcando quais páginas foram lidas) e a frase "O que não está ligado a um link acima ou no texto é resposta do modelo sem fonte". Assim, mesmo que o modelo esqueça um link, ele aparece.

### Variáveis (opcionais)

Não é obrigatório configurar nada: a pesquisa funciona sem chave. Se quiser ajustar:

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `WEB_SEARCH_TIMEOUT_MS` | `8000` | Tempo máximo de cada busca ou página aberta. |
| `WEB_SEARCH_MAX_RESULTS` | `5` | Quantas fontes a busca devolve (1 a 10). |
| `WEB_READ_MAX_PAGES` | `3` | Quantas páginas são abertas para ler o texto (0 desliga a leitura). |
| `WEB_READ_MAX_CHARS` | `1800` | Tamanho máximo do trecho lido de cada página. |
| `WEB_SEARCH_URL` | (vazio) | Uso avançado: aponta para outro buscador compatível, com `{q}` no lugar da pergunta (ex.: `https://busca.exemplo.com/?q={q}`). Sem ela, usa DuckDuckGo, Bing e Mojeek. |

### Limitações reais

- A leitura é de HTML simples: páginas que montam o texto só com JavaScript vêm vazias ou incompletas, e PDFs não são lidos (a fonte aparece como página não lida).
- Os buscadores HTML gratuitos podem mudar o formato da página ou pedir verificação quando recebem muitas buscas seguidas. O DeepHat tenta o próximo buscador; se todos falharem, avisa com clareza.
- A leitura dos resultados depende de o servidor do DeepHat conseguir sair para a internet (no Render free, funciona).
- Uso responsável: são buscas em sites públicos, com um limite de 5 fontes e 3 páginas por pesquisa.

### Memória

Cada pesquisa bem-sucedida aparece no resumo da tarefa (**Pesquisa na web: 1 de 1 consulta, N fontes, N páginas lidas**). O resultado da pesquisa fica no histórico da conversa, com os links. O DeepHat **não grava toda busca na memória automaticamente**, para não encher a tela Memória de assuntos passageiros: o modelo continua podendo usar `salvar_memoria` para fatos duradouros, e o OpenViking (seção 10), quando ligado, guarda a conversa. Para lembrar só o que importa, o caminho é esse.

## 9. Pesquisa no GitHub (grátis)

O DeepHat tem a ferramenta `pesquisar_github`, com três modos. Ela usa a API pública do GitHub (`api.github.com`), sem dependência nova e sem pedir cartão. O agente do PC não precisa estar ligado.

| Modo | O que devolve | Precisa de chave? |
| --- | --- | --- |
| `repositorios` | Até 5 repositórios com nome, descrição, estrelas, linguagem, licença, último push (aproximado do último commit) e link. Dá para filtrar por linguagem. | Não |
| `detalhes` | README curto (até 1.500 caracteres), licença, linguagem principal, issues abertas, branch padrão, último push e link. | Não |
| `codigo` | Até 6 trechos que casam com os termos, com repositório, caminho do arquivo, número da linha, link direto para a linha e a licença do repositório. | Não, se informar o repositório; sim (`GITHUB_TOKEN`) para buscar em qualquer repositório |

### Como funciona a busca de código sem chave

A busca de código do GitHub exige login. Por isso, sem `GITHUB_TOKEN`, o DeepHat usa um caminho grátis: quando o Danilo informa o repositório (`dono/nome`), ele lê a lista de arquivos do repositório, escolhe até 6 arquivos de texto (ignora `node_modules`, `vendor`, `package-lock.json`, imagens etc.) e procura as linhas que têm todos os termos. Cada achado vem com link do tipo `https://github.com/dono/repo/blob/main/arquivo#L12`. Se o Danilo pedir código em qualquer repositório sem informar um, a ferramenta explica que falta `GITHUB_TOKEN` ou um repositório e não inventa resultado.

Com `GITHUB_TOKEN` definido no servidor, a busca de código usa a busca oficial do GitHub e devolve o repositório, o caminho, o link e um trecho. O token é o mesmo já usado pela auto-melhoria e pelo backup; é **opcional** e continua sem valor por padrão.

### Licença em destaque

Cada repositório aparece com a licença e uma explicação curta em português: permissiva (MIT, Apache, BSD: pode usar mantendo o aviso), domínio público (Unlicense, CC0), copyleft fraco (MPL, LGPL, EPL), copyleft (GPL: se distribuir versão modificada, abre o código), copyleft de rede (AGPL: idem, mesmo oferecendo só pela rede) ou **sem licença declarada** (por padrão, todos os direitos reservados; peça autorização ao autor). O prompt manda o modelo sempre dizer a licença quando o Danilo for usar ou copiar código, e o bloco **Fontes consultadas** no fim da resposta mostra o link e a licença.

### Limites grátis e cuidado com requisições

- Sem `GITHUB_TOKEN`: a busca de repositórios é limitada a 10 pedidos por minuto e as outras consultas a 60 por hora. Com token, o limite é maior.
- O DeepHat economiza pedidos: guarda respostas por 5 minutos, usa no máximo 10 pedidos por pesquisa (a busca de código lê até 6 arquivos) e não chama de novo o GitHub enquanto o limite estiver zerado. Se o limite estourar, o erro diz o horário (de Brasília) para tentar de novo e que nada foi inventado; o chat continua funcionando.
- Erros comuns têm mensagem clara: repositório não encontrado, token recusado, GitHub fora do ar e tempo esgotado.

### Variáveis (opcionais)

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `GITHUB_TOKEN` | (vazio) | Opcional. Habilita a busca de código em qualquer repositório (e aumenta o limite). Também é usado pela auto-melhoria. Nunca coloque o valor no código nem no chat: só nas variáveis do Render. |
| `GITHUB_API_URL` | `https://api.github.com` | Endereço da API (para GitHub Enterprise ou testes). |
| `GITHUB_SEARCH_TIMEOUT_MS` | `10000` | Tempo máximo de cada pedido ao GitHub. |
| `GITHUB_SEARCH_MAX_FILES` | `6` | Quantos arquivos a busca de código sem chave lê por pesquisa (1 a 20). |

### Limitações reais

- O "último commit" mostrado é o `pushed_at` do GitHub (último push), uma aproximação; para ver a data exata de um commit, peça o link do arquivo ou abra o repositório.
- A busca de código sem chave lê só os primeiros arquivos (até 6) escolhidos por nome e extensão; em repositórios enormes pode não achar um trecho raro. Com `GITHUB_TOKEN`, usa a busca oficial.
- Repositórios privados só aparecem com um `GITHUB_TOKEN` que tenha acesso a eles (e a busca de código use esse token).
- O README é um trecho curto do início, sem imagens nem badges.

## 10. Memória de longo prazo com OpenViking (opcional)

O DeepHat pode somar à memória atual uma memória de longo prazo com o **OpenViking** (projeto separado: <https://github.com/volcengine/OpenViking>, site <https://openviking.ai>). A memória atual do DeepHat e a tela **Memória** continuam funcionando como estão.

### Licença (importante)

O OpenViking é licenciado em **AGPLv3**. Por isso ele **não é copiado** para dentro do DeepHat: roda como servidor separado (Python, porta padrão 1933) e o DeepHat só conversa com ele por HTTP. O código do DeepHat não mistura a licença do OpenViking.

### O que ele faz

- Guarda conversas e memórias como **arquivos** (`viking://`) e resume cada pedaço em camadas (resumo curto, visão geral e conteúdo completo).
- Guarda cada conversa em uma sessão (`deephat-<id da conversa>`) e, de tempos em tempos, faz um **commit** que arquiva as mensagens e extrai memórias duradouras.
- Busca por **significado** (vetores), não só por palavra exata. Antes de responder, o DeepHat pergunta ao OpenViking o que ele lembra sobre o pedido e coloca o resultado no prompt como **Memória de longo prazo (OpenViking)**.
- Se o OpenViking estiver desligado ou fora do ar, o DeepHat continua respondendo normalmente; só não usa essa memória.

### Como ligar (passo a passo, tudo grátis)

1. **Escolha onde o OpenViking vai rodar.** Ele precisa de um lugar com disco (as memórias são arquivos). Opções gratuitas: sua própria máquina/VPS gratuita, ou o PC do Danilo com um túnel HTTPS. No Render free, o disco some quando o serviço dorme; por isso o OpenViking não deve rodar só no disco do Render free.
2. **Instale o OpenViking** (Python 3.10+; o Quickstart oficial usa Python 3.13 com `uv`):
   ```bash
   uv tool install --python 3.13 "openviking[local-embed]"
   # ou: pip install "openviking[local-embed]"
   openviking-server --version
   ```
   O extra `[local-embed]` instala o `llama-cpp-python`, necessário para o **embedding local gratuito**. Sem ele, use embedding do Ollama (`OPENVIKING_EMBEDDING=ollama`). Também existe a imagem Docker oficial `ghcr.io/volcengine/openviking:latest` (o Docker exige autenticação; veja o item 5).
3. **Gere o `ov.conf` com os provedores grátis do DeepHat** (não coloca nenhuma chave no arquivo, só referências como `${GROQ_API_KEY}`):
   ```bash
   # escolha um provedor grátis: inferway (padrão), groq, openrouter, malibu, gemini, ollama ou custom
   OPENVIKING_VLM_PROVIDER=groq npm run openviking:config
   ```
   Isso cria `openviking/ov.conf`. O VLM é usado para resumir e extrair memórias; o embedding padrão é o local (grátis, sem chave). Para usar Ollama em tudo: `OPENVIKING_VLM_PROVIDER=ollama OPENVIKING_EMBEDDING=ollama npm run openviking:config`.
4. **Suba o OpenViking** (com as mesmas variáveis de ambiente do DeepHat, que têm as chaves):
   ```bash
   OPENVIKING_CONFIG_FILE=$PWD/openviking/ov.conf openviking-server
   ```
   Em teste local (modo `dev`, sem chave) ele escuta em `http://127.0.0.1:1933`. Confira com `curl http://127.0.0.1:1933/health`.
5. **Se usar Docker ou expor na rede**, defina `OPENVIKING_ROOT_API_KEY` antes de gerar o `ov.conf` (o arquivo recebe `server.root_api_key: "${OPENVIKING_ROOT_API_KEY}"`) e use a mesma chave em `OPENVIKING_API_KEY` no DeepHat. O OpenViking não deve ficar aberto na internet sem HTTPS e chave.
6. **Ligue no DeepHat** (variáveis de ambiente do servidor, nunca no código):
   ```env
   OPENVIKING_URL=http://127.0.0.1:1933
   OPENVIKING_API_KEY=   # só se o OpenViking exigir autenticação
   ```
   Opcionais: `OPENVIKING_USER` (padrão `danilo`), `OPENVIKING_AUTO_SAVE` (`1` padrão; `0` só busca, não salva), `OPENVIKING_COMMIT_EVERY` (padrão 6 mensagens), `OPENVIKING_SEARCH_LIMIT` (5), `OPENVIKING_SEARCH_MAX_CHARS` (4000), `OPENVIKING_TIMEOUT_MS` (8000).
7. **Confira:** faça login no chat e abra `GET /api/openviking`. Deve aparecer `"configurado": true` e `"disponivel": true`.

### O que é grátis e o que é pago

- **Grátis:** o próprio OpenViking (código aberto, auto-hospedado), o embedding local (com `openviking[local-embed]`) ou Ollama, e o VLM nos provedores grátis que o DeepHat já usa (Inferway, Groq, OpenRouter Free, Malibu) ou um modelo local no Ollama.
- **Pago e desligado por padrão:** os serviços gerenciados da Volcengine/BytePlus, rerank (por exemplo VikingDB/Cohere/Jev) e qualquer modelo pago. Nada disso é configurado pelo DeepHat. Se um dia o Danilo quiser usar um serviço pago no OpenViking, é ele quem configura no `ov.conf`.
- **Atenção:** as contas grátis têm limite diário. Cada commit manda a conversa para o VLM e gasta tokens desse provedor. Aumente `OPENVIKING_COMMIT_EVERY` para gastar menos.

### Limitações reais

- Sem um VLM funcionando, o OpenViking ainda guarda as sessões, mas a extração de memórias falha em segundo plano.
- O embedding local precisa do `llama-cpp-python` e baixa um modelo GGUF na primeira vez. Se a busca falhar, o DeepHat apenas ignora o bloco de memória longa e responde normal (o erro fica no log).
- O servidor do DeepHat precisa alcançar o `OPENVIKING_URL` (na mesma VPS: `http://127.0.0.1:1933`; em redes diferentes: use HTTPS).
- O teste ponta a ponta com OpenViking real cobre sessão, mensagens, commit, busca por embedding (com `openviking[local-embed]`) e injeção da memória no prompt. A extração automática de memórias pelo VLM não foi testada com um modelo real aqui (veja [RELATORIO.md](RELATORIO.md)).

## 11. Segurança

- Use **HTTPS** sempre que o servidor estiver exposto.
- `APP_PASSWORD` e `AGENT_TOKEN` fortes e diferentes. Não faça commit do `.env`.
- O `config.json` do agente contém o token; fica só no PC.
- Rode o agente como usuário comum e revise os cards de confirmação.
- Chaves de modelo ficam só nas variáveis do servidor e nunca vão para o navegador.
- Nesta peça nenhuma chave de API real foi usada.

## 12. Estrutura do projeto

```
.
├── src/
│   ├── start.js          inicializa o servidor
│   ├── config.js         variáveis, provedores, presets e cadeia
│   ├── server.js         HTTP, rotas, login, estáticos, agente
│   ├── db.js             banco (SQLite local ou Turso/libSQL)
│   ├── llm.js            camada de modelo (OpenAI compatível + mock)
│   ├── prompts.js        prompt de sistema, memória e resumo
│   ├── tools.js          definições, validação e risco das ferramentas
│   ├── chat.js           laço de ferramentas, confirmação e resumo
│   ├── agent-hub.js      long-poll do agente
│   ├── resumoTarefa.js   resumo real do fim da tarefa
│   ├── contexto.js       limites e compactação de contexto
│   ├── limites.js        controle de TPM, cota e espera
│   ├── consumo.js        estimativa e resumo de tokens
│   ├── anexos.js         extração e validação de anexos
│   ├── auto-melhoria.js  melhoria do próprio código com backup e testes
│   ├── codeberg.js       backup opcional no Codeberg
│   ├── pesquisa-web.js   pesquisa grátis na web, leitura das páginas e fontes
│   ├── github-busca.js   pesquisa no GitHub (repositórios, código e detalhes)
│   ├── github.js         publicação da auto-melhoria no GitHub
│   └── openviking.js     ponte HTTP opcional com o OpenViking (AGPLv3, separado)
├── scripts/
│   └── openviking-config.js  gera openviking/ov.conf sem chaves (npm run openviking:config)
├── public/               index.html, app.js, estilos.css, markdown.js, favicon.svg
├── agent/                fontes Go, instaladores, DeepHatAgent.exe, build.sh
├── tests/                testes automatizados e e2e (agente real e OpenViking real)
├── dist/                 DeepHatAgent-windows.zip
├── Dockerfile, docker-compose.yml, render.yaml, deploy.sh
├── .env.example
├── README.md
└── RELATORIO.md
```

## 13. Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| Faixa "Modelo sem chave" | Defina `LLM_API_KEY` (e `LLM_PROVIDER`/`LLM_BASE_URL`/`LLM_MODEL`) e reinicie. |
| `HTTP 429` / limite atingido | Aguarde ou use um provedor de reserva com chave. |
| "Agente offline" | Inicie o DeepHat no PC e confira `%LOCALAPPDATA%\DeepHatAgent\agent.log`. |
| Memória sumiu no Render | Configure `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`. |
| SmartScreen bloqueia o `DeepHatAgent.exe` | **Mais informações → Executar assim mesmo** (sem assinatura paga). |
| Pesquisa na web falhou | Espere um pouco e peça de novo; o erro mostra qual buscador falhou. Se todos falharem, confira se o servidor tem saída para a internet e se `WEB_SEARCH_URL` não está apontando para um endereço errado. |
| Página apareceu como "não lida" | O site bloqueou a leitura ou usa só JavaScript/PDF. O modelo cita o link com o resumo do buscador e avisa que não leu a página. |
| "O limite grátis do GitHub foi atingido" | Espere o horário indicado no erro (de Brasília) e peça de novo. Se usar muito, coloque um `GITHUB_TOKEN` (pode ser um token só de leitura pública) no Render para aumentar o limite. |
| Busca de código no GitHub pediu chave | Informe o repositório (`dono/nome`) no pedido, ou configure `GITHUB_TOKEN` no servidor. Repositórios e detalhes funcionam sem chave. |

## 14. O que depende do Danilo

1. **Criar as contas e chaves grátis** (Inferway, e opcionalmente Groq, OpenRouter, Malibu, NVIDIA, Cloudflare, OrcaRouter).
2. **Criar o Turso** (banco gratuito) para a memória não se perder no Render free.
3. **Definir `APP_PASSWORD` e `AGENT_TOKEN`** fortes.
4. **Fazer o deploy** (Render + Turso ou VPS) e abrir o chat uma vez.
5. **Instalar o agente no Windows** com `instalar.bat`, URL e `AGENT_TOKEN`, e confirmar **Agente online**.
6. **Testar de verdade** com um modelo real: conversa, listar arquivos, ação com confirmação, tela Memória, uma pergunta que use a pesquisa na web e outra que use a pesquisa no GitHub (confira se os links das fontes e a licença aparecem na resposta).
7. **Opcional:** criar um `GITHUB_TOKEN` só de leitura pública no GitHub e colocar no Render para liberar a busca de código em qualquer repositório e aumentar o limite grátis. Sem ele, a pesquisa no GitHub já funciona para repositórios, detalhes e código dentro de um repositório informado.

Detalhes do que foi feito e testado estão em [RELATORIO.md](RELATORIO.md).
