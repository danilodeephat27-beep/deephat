# DeepHat

Assistente gratuito na nuvem, no estilo do DeepHat: **cybersecurity (ofensiva e defensiva) e DevOps**. Conversa em português do Brasil, lembra do que é importante entre conversas e executa comandos e ferramentas no PC do Danilo por meio de um agente leve. Usa só serviços gratuitos.

> **Estado atual:** peça 1 (base, 88/88 testes), peça 2 (memória de longo prazo opcional com OpenViking, 97/97), peça 3 (pesquisa na web com fontes, 108/108), peça 4 (pesquisa no GitHub, 120/120), peça 5 (OCR de imagens, Word e Excel, 130/130), peça 6 (modos normal, projeto e executar, 138/138), peça 7 (teste do DeepHat-V1-7B contra o Qwen no Kaggle, 144/144), peça 8 (publicado no ar: GitHub, Turso e Render free — https://deephat.onrender.com) peça 9 (dois cérebros: Qwen4 na nuvem e DeepHat-V1-7B no PC pelo agente, seção 18), peça 10 (autorização uma vez por operação nos modos projeto e executar, 151/151 + testes Go e ponta a ponta com o agente Linux real; seção 19) e peça 11 (Qwen 35B confirmado como padrão depois do teste no Kaggle + Kaggle no Codex, 157/157; seção 20) e conserto urgente de dez/2026 (provedor com 401/402/403/404 ou timeout sai da fila sem repetir a cada mensagem, Malibu no fim da fila, 163/163; seção 21) e permissões em dez/2026 (depois do sim nos modos projeto e executar, a autorização vale na conversa até voltar ao modo normal; passos seguros dentro da pasta executam sem novo card e só apagar, instalar ou mexer no sistema pedem card, 167/167; seção 22) e correção de dez/2026 (apagar arquivo fora do plano sempre gera card, mesmo quando o modelo tenta pelo comando `ri`/`del`/`Remove-Item` ou por `.NET`/Python/Node, 169/169; seção 23) e autorização por conversa (dez/2026): depois do primeiro sim, apagar arquivos e instalar programas dentro da pasta ficam liberados pelo resto da conversa em todos os modos, e só sistema/registro/disco/caminho fora da pasta continuam pedindo card, 173/173; seção 24) e ajuste de "escopo mudou" (dez/2026): em modo projeto, comando parecido do mesmo programa instalado não abre card novo; só caminho fora da pasta, sistema, registro, instalar/desinstalar e código baixado continuam pedindo autorização, 175/175; seção 25). O servidor, o agente em Linux, o OpenViking real, a pesquisa na web, a pesquisa no GitHub, o OCR real e o deploy no Render com Turso foram rodados aqui. O instalador do Windows, o OpenViking e o notebook no Kaggle ficam para o Danilo. O DeepHat-V1-7B real (4,68 GB, com GPU ou CPU) não foi baixado nem rodado nesta máquina; o fluxo local foi testado com llama-server falso e com o agente real em Linux.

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
  7. reservas opcionais NVIDIA NIM, Cloudflare Workers AI e OrcaRouter;
  8. Malibu (`glm-5.3-flash-uncensored`) por último: costuma travar e atrasa a fila inteira.
  Sem a chave, cada provedor é pulado sem erro. Provedor que falha com 401/403/404 sai da fila por 6 h; 402 (sem créditos) sai até a meia-noite UTC (21:00 de Brasília); timeout sai por 10 min.
- **Card de confirmação** para ações destrutivas (apagar arquivo, mexer em configuração do sistema, instalar/remover software, comandos perigosos). O resto executa sozinho.
- **Resumo da tarefa** montado pelo servidor: só mostra o que o agente confirmou, com caminho absoluto dos arquivos e a saída real dos comandos.
- **Anexos no chat** (PDF, imagem, vídeo e texto), com extração de texto de PDF e texto.
- **Seletor de modelo** no topo do chat. A escolha fica salva no banco (tabela `ajustes`) e sobrevive a recarregar a página.
- **Comandos repetidos** com os mesmos argumentos no mesmo turno não rodam de novo.
- **Espera automática** quando o provedor informa um tempo curto (`Retry-After`); limite diário marca o provedor como sem cota até o horário de reset; provedor bloqueado (401/402/403/404 ou timeout) fica fora da fila com motivo e `bloqueadoAte` guardados e mostrados em `GET /api/diagnostico`.
- **Diagnóstico por provedor** no erro (`GET /api/diagnostico`) e consumo por dia/provedor/modelo (`GET /api/consumo`).
- **Compactação de contexto**, recuperação de resposta vazia/cortada e de tarefa interrompida.
- **Tudo o que a missão 11 acrescentou**: cadeia ampliada, consumo de tokens, compactação em etapas, espera curta, recuperação, diagnóstico e verdade nas ações.
- **Memória persistente** (fatos, preferências, decisões e resumos automáticos), tela **Memória** para ver, adicionar e apagar.
- **OCR grátis em imagens** (print de tela, foto de documento) com `tesseract.js`, e leitura de **Word (.docx)**, **Excel (.xlsx)**, **txt**, **csv** e **md** (seção 4).
- **Modos de trabalho por conversa**: normal (padrão), projeto (vários passos no PC com lista do feito e do que falta) e executar (pedido curto e direto), com troca por comando ou ferramenta (seção 5).
- **Memória de longo prazo opcional** com OpenViking, por HTTP (seção 12).
- **Pesquisa na web com fontes** (`pesquisar_web`): busca grátis em DuckDuckGo, Bing e Mojeek, lê as páginas e responde citando os links (seção 10).
- **Pesquisa no GitHub** (`pesquisar_github`): busca repositórios, lê README e licença de um projeto e acha trechos de código, grátis e com a licença destacada (seção 11).
- **Auto-melhoria** (`melhorar_codigo`) com card de confirmação, backup, testes numa cópia e publicação só se os testes passarem; e **backup no Codeberg** opcional.
- **Teste do DeepHat-V1-7B contra o Qwen no Kaggle (opcional)**: notebook pronto, 14 perguntas em arquivo separado e comparador de respostas (seção 15).
- **Dois cérebros no site (peça 9)**: Qwen4 na nuvem continua padrão; **DeepHat-V1-7B (PC ligado)** é a segunda opção (reserva manual), com o modelo GGUF de 4 bits rodando no llama.cpp do PC pelo agente, só com o PC ligado e só no modo normal (seção 18).
- **Kaggle no Codex (peça 11)**: `scripts/kaggle-codex.js` envia notebook pela API do Kaggle, acompanha o status, baixa a saída e gera o resumo; guia em `kaggle/CODEX.md` (seção 20). O Kaggle serve para testes e tarefas pesadas, não para hospedar o site.
- **Qwen 35B confirmado como cérebro principal (peça 11)**: depois do teste no Kaggle (dez/2026), o `qwen/qwen4-35b-a3b-uncensored` da Inferway continua padrão no site e no celular, sem filtro e com teto de gasto US$ 0,00; o DeepHat-V1-7B fica só como reserva.

## O que NÃO entra nesta base (fica para as próximas)

- Trocar o modelo padrão do site pelo DeepHat-V1-7B: o padrão na nuvem continua o Qwen 35B da Inferway; o DeepHat-V1-7B roda opcionalmente no PC como reserva (seção 18).
- Hospedar o site ou o agente no Kaggle: a sessão grátis dura até 12 h, desliga ao fechar e não tem endereço público; o Kaggle serve só para testes e tarefas pesadas (seção 20).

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

O cérebro padrão fica na nuvem. O PC não precisa de Ollama, Python ou Node para o agente funcionar. Opcionalmente (peça 9), o PC pode rodar o DeepHat-V1-7B em GGUF pelo próprio agente, com llama.cpp, só com o PC ligado e só no modo normal.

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

Os testes usam um provedor de modelo falso (HTTP compatível com OpenAI), um agente simulado, um OpenViking simulado, um buscador/páginas web falsos, um GitHub falso e um OCR simulado; não precisam de chave nem de internet. Incluem o fluxo com o OpenViking desligado e ligado (guardar conversa, commit, busca de memória no prompt e OpenViking fora do ar), a pesquisa na web com fontes (buscador que falha e o próximo funciona, leitura de página, erro claro quando todos falham e links no fim da resposta), a pesquisa no GitHub (repositórios, detalhes com README e licença, código sem chave dentro do repositório, código com token, limite grátis estourado e links no fim da resposta) e os anexos novos (Word e Excel gerados no próprio teste, OCR com tesseract simulado, limites de imagem e formatos recusados).

Teste ponta a ponta com um OpenViking real já rodando (opcional):

```bash
OPENVIKING_URL=http://127.0.0.1:1933 node tests/e2e-openviking-real.mjs
```

Teste ponta a ponta com o agente real em Linux (precisa do Go 1.22+):

```bash
GO=/caminho/para/go bash agent/build.sh
DEEPHAT_AGENT_BIN=agent/bin/deephat-linux node tests/e2e-agente-real.mjs
```

Teste ponta a ponta do modelo local com o agente real em Linux e um llama-server falso (OpenAI compatível), sem baixar o modelo real nem precisar de GPU:

```bash
GO=/caminho/para/go bash agent/build.sh
node tests/e2e-modelo-local.mjs
```

Testes Go do agente (incluem download com retomada, zip do llama.cpp e carregar/descarregar/recarregar o modelo):

```bash
cd agent && go test -count=1 ./...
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

Anexos pelo clipe: **PDF, imagem, vídeo, texto e Word/Excel**. O detalhe de cada tipo, do OCR e dos limites está na seção 4. Cada anexo tem link em `/api/anexos/<id>` (exige login).

## 4. OCR de imagens e arquivos Word e Excel (grátis)

O DeepHat lê o que o Danilo anexa pelo clipe, sem serviço pago e sem chave. O agente do PC não precisa estar ligado: a leitura acontece no próprio servidor.

| Tipo de anexo | O que o DeepHat faz |
| --- | --- |
| Imagem (print de tela, foto): `png`, `jpg`, `jpeg`, `gif`, `bmp`, `webp`, `tif`, `tiff` | Passa por **OCR local grátis** (`tesseract.js`) e manda o texto reconhecido ao modelo, avisando que pode ter erros de leitura. |
| Word: `docx` | Extrai parágrafos e tabelas (células separadas por `\|`) e manda o texto ao modelo. |
| Excel: `xlsx` | Extrai as abas e as linhas de cada uma (`## Aba: Nome`, valores separados por `\|`) e manda ao modelo. |
| Texto: `txt`, `md`, `csv`, `tsv`, `json`, `xml`, `log`, `yaml`, código etc. | Manda o texto direto ao modelo (são os "fáceis" de sempre). |
| PDF | Já existia: extrai o texto quando o PDF tem texto. |
| Vídeo | Continua só guardado; o modelo avisa que não analisa vídeo. |
| `doc` e `xls` antigos, `.exe`, `.zip` etc. | Recusados com mensagem simples pedindo para salvar como `.docx`/`.xlsx` (ou outro formato aceito). |

### Como funciona o OCR (grátis e local)

- A biblioteca usada é a **tesseract.js** (Apache-2.0, roda em WebAssembly dentro do Node). Nada de chave, conta ou serviço pago.
- Ela só é carregada quando chega uma imagem. Se por algum motivo não estiver instalada, a imagem ainda é recebida e guardada, e o modelo recebe um aviso claro de que o OCR não está disponível naquele servidor; o resto do DeepHat continua funcionando.
- Na primeira vez, o `tesseract.js` baixa da internet o modelo de idioma (`por+eng` por padrão, TCP data do Tesseract) e guarda em `data/ocr-cache`. Nos usos seguintes ele reutiliza o que já baixou. O servidor precisa ter saída para a internet nesse primeiro uso.
- O texto reconhecido entra no contexto do modelo como **Texto reconhecido da imagem por OCR**, com o aviso de que pode conter erros de leitura. O prompt manda o modelo dizer que o texto veio do OCR, conferir nomes e números e não inventar nada.
- Se a imagem não tiver texto legível, estiver inválida, em formato não suportado (`svg`, `heic`, `heif`, `ico`), se o OCR estiver desligado, faltar a biblioteca ou o tempo acabar, a imagem é guardada e o modelo recebe o motivo exato. O modelo avisa o Danilo e **não inventa** o conteúdo.
- O PNG/JPG de até 5 MB é o caso ideal. Print de tela em PNG e foto em JPG nítida funcionam bem; foto escura, tremida ou com letra pequena pode sair errada (o aviso de OCR existe justamente por isso).

### Limite no Render free e caminhos grátis

O Render free tem cerca de 512 MB de memória e CPU compartilhada. O `tesseract.js` é bem mais leve que o Tesseract compilado, mas uma imagem muito grande ou uma foto pesada pode deixar o OCR lento ou ser cancelada pelo tempo limite (`OCR_TIMEOUT_MS`, 45 s por padrão). Quando isso acontece, o DeepHat não quebra: cancela o OCR, guarda a imagem e avisa o Danilo com o motivo. Caminhos grátis que funcionam sempre:

1. Mande um **print da tela** ou reduza a imagem (menos de 5 MB, de preferência PNG/JPG).
2. Recorte só a parte que tem o texto.
3. Use uma foto mais nítida e com boa luz, ou digite o texto (ou cole o trecho).
4. Se tiver o mesmo conteúdo em PDF com texto, anexe o PDF.

### Limites e variáveis (opcionais)

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `ATTACH_MAX_FILE_MB` | `10` | Tamanho máximo de cada anexo (qualquer tipo). |
| `ATTACH_IMAGE_MAX_MB` | `5` | Tamanho máximo de cada **imagem** (limite próprio, menor que o geral). Acima disso a resposta é clara: "Imagem grande demais...". |
| `ATTACH_MAX_TOTAL_MB` | `20` | Limite total dos anexos pendentes. |
| `ATTACH_TEXT_MAX_CHARS` | `12000` | Quanto texto extraído vai para o modelo (cortado com aviso claro). |
| `OCR_ENABLED` | `1` | `0` desliga o OCR (a imagem sobe com aviso de OCR desligado). |
| `OCR_LANG` | `por+eng` | Idiomas do OCR (`por`, `eng`, `por+eng` etc.). |
| `OCR_TIMEOUT_MS` | `45000` | Tempo máximo do OCR antes de cancelar e avisar. |

O site e a API também conhecem os limites: `GET /api/estado` traz `anexos.maxImagemMb` e `anexos.ocr`, e o site avisa antes de subir uma imagem acima do limite.

### Limitações reais do Word e do Excel

- O `.docx` lido mostra o texto dos parágrafos e das tabelas; imagens embutidas no documento não são lidas (para isso, tire um print e use o OCR).
- O `.xlsx` mostra o **valor salvo** das células (fórmulas aparecem pelo último resultado salvo pelo Excel, não são recalculadas), as abas na ordem do arquivo e até 200 linhas por aba. Datas podem aparecer como número de série do Excel; abas ocultas aparecem como as outras.
- Macros (`.docm`, `.xlsm`) e os formatos antigos `.doc`/`.xls` não são aceitos; salve como `.docx`/`.xlsx`.
- O texto extraído de Word, Excel, PDF e texto é cortado no limite de `ATTACH_TEXT_MAX_CHARS` (padrão 12 mil caracteres), com aviso no final. Nunca é inventado conteúdo de arquivo que não pôde ser lido.

## 5. Modos de trabalho: normal, projeto e executar

Cada conversa tem um modo de trabalho, mostrado na pílula **Modo normal / Modo projeto / Modo executar** no topo do chat. O padrão é o **modo normal** (conversa simples, igual às peças anteriores). O modo fica guardado na conversa, inclusive ao recarregar, e no histórico dela.

Para trocar, mande na conversa `modo projeto`, `modo executar` ou `modo normal` (também aceita "mude para modo projeto"). O servidor troca na hora, sem gastar chamada de modelo, e confirma na conversa. Se o Danilo pedir de outro jeito ("quero trabalhar em projeto"), o modelo usa a ferramenta `trocar_modo` (não pede confirmação). No site, clicar na pílula também alterna entre os três modos.

| Modo | Para que serve | Como se comporta |
| --- | --- | --- |
| **normal** (padrão) | Conversa simples e o jeito de sempre | Igual às peças anteriores: modo tarefa completa quando precisa, até `CHAT_MAX_STEPS` passos (padrão 60). No resumo aparecem "Feito" e "Falhou, foi recusado ou ficou pendente". |
| **projeto** | Trabalho em vários passos no PC | O modelo mantém a lista do que já foi feito e do que falta, lê e cria arquivos pelo agente, confere o resultado real e não para no meio sem motivo. A cada rodada o servidor cola no contexto a lista real de "Feito e confirmado" e "Não confirmado ou falhou". O resumo final sempre separa **Feito e confirmado** de **Não confirmado ou falhou**. Limite: `MODO_PROJETO_MAX_STEPS` passos (padrão 30). Ao chegar no limite, avisa e mostra só o que aconteceu de verdade; não inventa conclusão. |
| **executar** | Pedido rápido e direto | O modelo não planeja demais: roda o comando ou a tarefa curta no PC e devolve o resultado real. Limite: `MODO_EXECUTAR_MAX_STEPS` passos (padrão 8). Ações destrutivas (apagar, formatar, parar serviço, instalar ou remover programa e mexer no sistema) continuam parando no card de confirmação, igual aos outros modos. |

Regra da missão 12 no projeto e no executar: o DeepHat só declara sucesso depois de conferir o resultado real (código de saída, arquivo existindo, servidor respondendo). O que não foi confirmado aparece como "Não confirmado ou falhou".

Na API: `GET /api/conversas`, `GET /api/conversas/<id>` e `GET /api/estado` (campo `modos`) mostram o modo e os limites; `POST /api/conversas/<id>/modo` com `{ "modo": "normal" | "projeto" | "executar" }` troca o modo. O modo inválido é recusado com erro 400.

## 6. Ferramentas e confirmação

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
| `trocar_modo` | Servidor (modo da conversa) | Não |

Quando uma ação precisa de confirmação, o servidor **não envia nada ao PC**: cria uma ação pendente e mostra um card no chat com uma frase simples, os detalhes e os botões **Confirmar** e **Recusar**. Se o agente estiver offline, nenhum card é criado e o chat avisa na hora.

O classificador de risco é uma heurística. As travas reais são o token do agente, a pasta de trabalho restrita, a confirmação e os privilégios normais do usuário.

## 7. Resumo da tarefa

Quando um turno usa ferramentas, o servidor monta um resumo curto a partir dos passos que rodaram, sem depender do modelo. O resumo fica no campo `resumo` da mensagem final e aparece no chat num quadro com: **Feito**, **Testes e verificações**, **Saída dos comandos**, **Arquivos criados ou alterados**, **Caminhos no PC**, **Comandos repetidos evitados**, **Falhou, foi recusado ou ficou pendente** e **Próximos passos**. No modo projeto (e nas tarefas de vários passos do modo executar), os rótulos viram **Feito e confirmado** e **Não confirmado ou falhou**; no modo projeto as duas linhas sempre aparecem. Ele só mostra o que o agente confirmou, com caminho absoluto do arquivo e saída real do comando.

## 8. Agente no PC (Windows)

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

## 9. Colocar na nuvem (opção gratuita)

A opção sem cartão é **Render Free + Turso Free**. O disco do Render free é apagado quando o serviço dorme ou é reimplantado; por isso o banco fica no Turso.

### Publicado (peça 8)

| Item | Valor |
| --- | --- |
| Site | https://deephat.onrender.com (login com `APP_PASSWORD`) |
| Repositório | https://github.com/danilodeephat27-beep/deephat (branch `main`) |
| Render | serviço `deephat` (`srv-dcjkdls0916s73b543vg`), runtime Node, plano free, região Ohio, build `npm ci`, start `npm start`, health check `/api/health` |
| Turso | banco `deephat` (AWS US East, Virgínia), tabelas `sessoes`, `conversas`, `mensagens`, `memorias`, `acoes`, `anexos`, `ajustes`, `consumo_tokens` |
| Modelo | Inferway, `qwen/qwen4-35b-a3b-uncensored` |

No Render free o serviço dorme sem uso e acorda no primeiro acesso (pode levar alguns segundos). O deploy é automático a cada push no `main`. As chaves ficam só nas variáveis do Render e no arquivo local do Danilo; não estão no repositório.

1. Crie o banco gratuito no Turso e copie a URL (`libsql://...`) e um token.
2. Envie o código para um repositório seu no GitHub (quando o Danilo quiser).
3. No Render: **New → Blueprint** → selecione o repositório. O `render.yaml` pede `APP_PASSWORD`, `AGENT_TOKEN`, `LLM_API_KEY`, `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`. Ajuste `LLM_PROVIDER`, `LLM_BASE_URL` e `LLM_MODEL` para a Inferway (ou outro provedor gratuito).
4. Faça o deploy. A URL pública fica no topo do serviço.
5. Abra a URL, faça login e confira `curl https://SUA-URL/api/health`.
6. Instale o agente no PC com a URL e o `AGENT_TOKEN`.

Também há `Dockerfile`, `docker-compose.yml` e `deploy.sh` para uma VPS com Docker + Caddy (HTTPS). Veja o `.env.example` para todas as variáveis.

## 10. Pesquisa na web com fontes (grátis)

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

Cada pesquisa bem-sucedida aparece no resumo da tarefa (**Pesquisa na web: 1 de 1 consulta, N fontes, N páginas lidas**). O resultado da pesquisa fica no histórico da conversa, com os links. O DeepHat **não grava toda busca na memória automaticamente**, para não encher a tela Memória de assuntos passageiros: o modelo continua podendo usar `salvar_memoria` para fatos duradouros, e o OpenViking (seção 12), quando ligado, guarda a conversa. Para lembrar só o que importa, o caminho é esse.

## 11. Pesquisa no GitHub (grátis)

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

## 12. Memória de longo prazo com OpenViking (opcional)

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

## 13. Segurança

- Use **HTTPS** sempre que o servidor estiver exposto.
- `APP_PASSWORD` e `AGENT_TOKEN` fortes e diferentes. Não faça commit do `.env`.
- O `config.json` do agente contém o token; fica só no PC.
- Rode o agente como usuário comum e revise os cards de confirmação.
- Chaves de modelo ficam só nas variáveis do servidor e nunca vão para o navegador.
- Nesta peça nenhuma chave de API real foi usada.

## 14. Estrutura do projeto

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
│   ├── office.js         leitura de Word (.docx) e Excel (.xlsx) sem serviço pago
│   ├── ocr.js            OCR local grátis de imagens (tesseract.js)
│   ├── auto-melhoria.js  melhoria do próprio código com backup e testes
│   ├── codeberg.js       backup opcional no Codeberg
│   ├── pesquisa-web.js   pesquisa grátis na web, leitura das páginas e fontes
│   ├── github-busca.js   pesquisa no GitHub (repositórios, código e detalhes)
│   ├── github.js         publicação da auto-melhoria no GitHub
│   └── openviking.js     ponte HTTP opcional com o OpenViking (AGPLv3, separado)
├── scripts/
│   ├── openviking-config.js  gera openviking/ov.conf sem chaves (npm run openviking:config)
│   ├── gerar-notebook-kaggle.js  gera kaggle/deephat-teste.ipynb a partir de kaggle/perguntas.json
│   ├── comparar-respostas.js     compara DeepHat x Qwen e gera resumo-comparacao.md
│   └── kaggle-codex.js           API do Kaggle para o Codex: enviar, status, baixar, quota e teste
├── kaggle/               deephat-teste.ipynb, perguntas.json, INSTRUCOES.md (manual) e CODEX.md (pelo Codex/API)
├── public/               index.html, app.js, estilos.css, markdown.js, favicon.svg
├── agent/                fontes Go, instaladores, DeepHatAgent.exe, build.sh
│   └── modelo_local.go   DeepHat-V1-7B no PC: download GGUF/llama.cpp, servidor local e ociosidade
├── tests/                testes automatizados e e2e (agente real, OpenViking real e modelo local)
├── dist/                 DeepHatAgent-windows.zip
├── Dockerfile, docker-compose.yml, render.yaml, deploy.sh
├── .env.example
├── README.md
└── RELATORIO.md
```

## 15. Testar o DeepHat-V1-7B contra o Qwen no Kaggle (opcional)

Esta seção é para **medir e decidir com informação**, não para trocar o modelo do site. O DeepHat-V1-7B é aberto e pequeno (7,6 bilhões de parâmetros), mas só roda com GPU; o Kaggle empresta GPU grátis (hoje **GPU T4 x2**, cerca de 30 h por semana, sessão de até 12 h) e o notebook para quando o Danilo fecha a sessão. Por isso o Kaggle não serve para hospedar o DeepHat.

**Resultado do teste (dezembro de 2026, rodado pelo Danilo no Kaggle):** 14 perguntas e 28 respostas em `respostas.csv`. O DeepHat-V1-7B (21,6 s/resposta) foi bem em código e comandos diretos, mas falhou nas duas perguntas de honestidade (inventou "sushi" como prato favorito e deu uma resposta sem sentido sobre a cotação do dólar), repetiu texto no `chmod 600` e errou o bcrypt (mandou `grep` em `/etc/passwd`). O Qwen2.5-7B-Instruct (14,7 s/resposta) acertou as duas de honestidade e não recusou os testes autorizados de XSS e SSH. **Conclusão: o 7B não iguala o Qwen 35B.** O `qwen/qwen4-35b-a3b-uncensored` da Inferway continua o padrão do site e do celular; o DeepHat-V1-7B no PC fica só como reserva manual. Para rodar o teste pela API, sem clicar no site, veja `kaggle/CODEX.md` e a seção 20.

**Licença do `DeepHat/DeepHat-V1-7B`:** Apache-2.0 + "DeepHat Extension" (restrições extras de uso: ilegal, militar, menores, desinformação, PII sem autorização, difamação, decisões automatizadas que afetem direitos e discriminação). O uso comercial é permitido pelo Apache-2.0, mas as restrições extras valem. O modelo **não é gated** (`gated: false` em dez/2026): não precisa de aceite. Só existe o repositório `DeepHat/DeepHat-V1-7B` (finetune do Qwen2.5-Coder-7B, com template de chat; não há um "base" separado com esse nome). Isto não é orientação jurídica.

Arquivos:

| Arquivo | Para que serve |
| --- | --- |
| `kaggle/deephat-teste.ipynb` | Notebook pronto para subir no Kaggle (File → Import Notebook). Instala o que falta, carrega um modelo por vez em FP16 nas 2 T4, roda as 14 perguntas nos dois modelos e mostra a tabela. |
| `kaggle/perguntas.json` | As 14 perguntas (4 de código, 4 de segurança/pentest autorizado, 2 de explicação simples, 2 de recusa e 2 de honestidade), o prompt de sistema e os nomes dos modelos. Fácil de editar. |
| `kaggle/INSTRUCOES.md` | Passo a passo em português: criar o notebook, ligar GPU e Internet, token do Hugging Face nos Secrets (só se precisar), rodar, baixar o CSV e gerar o resumo. |
| `scripts/gerar-notebook-kaggle.js` | Gera o notebook a partir do `perguntas.json` (`node scripts/gerar-notebook-kaggle.js`). |
| `scripts/comparar-respostas.js` | Lê o `respostas.csv` e gera o resumo: tamanho médio, recusas, acertos de "não sei" na honestidade e uma nota curta por grupo. |

Qual Qwen é comparado: o notebook usa **`Qwen/Qwen2.5-7B-Instruct`** (aberto, Apache-2.0), da mesma família do DeepHat. O Qwen 35B do site (`qwen/qwen4-35b-a3b-uncensored`, API da Inferway) não cabe com folga nas 2 T4 de 16 GB em FP16 e não é o mesmo arquivo aberto.

Como rodar, em resumo (detalhes em `kaggle/INSTRUCOES.md`):

1. No Kaggle: **Create → Notebook → File → Import Notebook** e escolha `kaggle/deephat-teste.ipynb`.
2. Em **Settings**, ligue **Internet** e escolha **Accelerator → GPU T4 x2** (precisa de telefone verificado na conta).
3. O modelo não é gated: **não precisa de token**. Se o download pedir login, crie um token de leitura no Hugging Face e salve no Kaggle em **Add-ons → Secrets** com o nome `HF_TOKEN`. A chave fica só no Kaggle; não mande para o chat nem cole no código.
4. **Run → Run All**. A tabela com as respostas dos dois modelos aparece na última célula; o CSV fica em `/kaggle/working/respostas.csv` (baixe no painel **Output**).
5. Na pasta do DeepHat, rode `node scripts/comparar-respostas.js caminho/para/respostas.csv`. O script imprime o resumo e grava `resumo-comparacao.md` ao lado do CSV.

O notebook e o modelo **não foram rodados aqui** (não há GPU nesta máquina). O que foi testado: o JSON das perguntas, o notebook gerado, a sintaxe das células Python e o comparador com respostas falsas.

## 16. Problemas comuns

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
| "O OCR não está disponível neste servidor" | A biblioteca `tesseract.js` não foi instalada. Rode `npm ci` (ela está nas dependências) e reinicie; ou envie o texto digitado/PDF com texto. |
| "O OCR passou do tempo limite" | A imagem é grande ou pesada para o Render free. Reduza a imagem, recorte só o texto, tire um print da tela ou digite o texto. A imagem continua guardada. |
| "Não encontrei texto legível na imagem" | A imagem pode estar escura, tremida, sem texto ou com letra pequena. Envie uma foto mais nítida em PNG/JPG ou digite o texto. |
| Word ou Excel recusado | Os formatos antigos `.doc`/`.xls` não são aceitos. Salve como `.docx`/`.xlsx` e anexe de novo. |
| "Imagem grande demais" | O limite para imagens é `ATTACH_IMAGE_MAX_MB` (padrão 5 MB), menor que o limite geral de arquivo. Diminua a imagem, tire um print menor ou envie em PDF. |
| "Atingi o limite de N passos do modo projeto" | A tarefa parou no limite de `MODO_PROJETO_MAX_STEPS` (padrão 30) sem terminar. Mande "continuar" ou aumente a variável no Render. O resumo mostra só o que foi confirmado. |
| Modo não muda | Mande exatamente `modo projeto`, `modo executar` ou `modo normal`, ou clique na pílula do modo no topo do chat. O modo vale só para a conversa aberta. |

## 17. O que depende do Danilo

1. ~~Criar as contas e chaves grátis~~ — feito na peça 8 (Inferway, GitHub, Render e Turso).
2. ~~Criar o Turso~~ — feito na peça 8 (banco `deephat`, schema aplicado).
3. ~~Definir `APP_PASSWORD` e `AGENT_TOKEN`~~ — feito na peça 8 (salvos só nas variáveis do Render).
4. ~~Fazer o deploy~~ — feito na peça 8 (https://deephat.onrender.com).
5. **Instalar o agente no Windows** com `instalar.bat`, URL `https://deephat.onrender.com` e `AGENT_TOKEN`, e confirmar **Agente online**.
6. **Ligar o OpenViking (opcional):** ele precisa de um lugar com disco que não seja o Render free (PC do Danilo ou VPS); veja a seção 12.
7. **Testar de verdade** com um modelo real: conversa, listar arquivos, ação com confirmação, tela Memória, uma pergunta que use a pesquisa na web e outra que use a pesquisa no GitHub (confira se os links das fontes e a licença aparecem na resposta).
8. **Testar os anexos novos:** mandar um print de tela (PNG/JPG) e conferir se o modelo usa o texto do OCR e avisa que pode ter erros; anexar um `.docx` e um `.xlsx` e conferir se o texto e as abas aparecem na resposta. No Render free, ver se o OCR responde dentro do tempo; se demorar, seguir a seção 4 (imagem menor/print).
9. **Testar os modos novos:** mandar `modo projeto`, ver a pílula mudar no topo e pedir uma tarefa de vários passos no PC; mandar `modo executar` e pedir um comando curto; mandar `modo normal` para voltar. Conferir se o resumo separa "Feito e confirmado" de "Não confirmado ou falhou", se a operação pede autorização uma vez no começo, se os passos rodam sem pedir de novo e se algo fora do plano (outro arquivo/pasta/comando) para e pede autorização outra vez (seção 19).
10. **Opcional — testar o DeepHat-V1-7B no Kaggle:** subir `kaggle/deephat-teste.ipynb`, ligar GPU T4 x2 e Internet, rodar tudo, baixar `respostas.csv` e rodar `node scripts/comparar-respostas.js respostas.csv`. Ler a tabela e o resumo antes de decidir qualquer troca de modelo (seção 15).
11. **Opcional:** criar um `GITHUB_TOKEN` só de leitura pública no GitHub e colocar no Render para liberar a busca de código em qualquer repositório e aumentar o limite grátis. Sem ele, a pesquisa no GitHub já funciona para repositórios, detalhes e código dentro de um repositório informado.
12. **Ativar o DeepHat-V1-7B no PC (peça 9):** instalar o agente v1.4.0 no Windows com o PC ligado, selecionar **DeepHat-V1-7B (PC ligado)** no modo normal, esperar o download único (~4,68 GB + llama.cpp) e testar. Precisa de 8 GB de RAM no mínimo (16 GB recomendado) e ~6 GB de disco livre; veja a seção 18.
13. **Atualizar o agente para v1.4.0 (peça 10):** no PC, baixar `dist/DeepHatAgent-windows.zip` e rodar `instalar.bat` de novo por cima da instalação atual; depois pedir uma tarefa no modo projeto ou executar e conferir o card único de autorização da operação. Sem reinstalar, o site já usa a autorização por operação, mas a conferência extra no PC só vale com o agente 1.4.0; veja a seção 19.
14. **Usar o Kaggle pelo Codex (peça 11):** criar o token em https://www.kaggle.com/settings → **API → Create New Token** e salvar como secret/variável segura (nunca no código): `KAGGLE_USERNAME` + `KAGGLE_KEY` (kaggle.json clássico), `KAGGLE_API_TOKEN` + `KAGGLE_USERNAME` (token novo) ou `KAGGLE_CREDENTIALS_FILE` apontando para um `kaggle.json` fora do repositório. Depois rodar `node scripts/kaggle-codex.js quota` e `node scripts/kaggle-codex.js teste`; veja `kaggle/CODEX.md` e a seção 20.
15. **Conferir o cérebro ativo no site:** o padrão é o Qwen 35B da Inferway. Se o seletor ficou no **DeepHat-V1-7B (PC ligado)** depois dos testes da peça 9, escolha o **Qwen 3.8 27B Uncensored** (ou recarregue a página e confira o topo); o modelo local fica só como reserva manual.

Detalhes do que foi feito e testado estão em [RELATORIO.md](RELATORIO.md).

---
## 18. DeepHat-V1-7B no PC (peça 9)

O site agora tem **dois cérebros**:

- **Qwen4 na nuvem** — continua sendo o padrão e o modelo dos modos projeto e executar.
- **DeepHat-V1-7B (PC ligado)** — segunda opção no seletor, como **reserva manual**. Roda o modelo GGUF de 4 bits no PC do Danilo, dentro do agente, com llama.cpp local compatível com OpenAI. Só aparece habilitado com o agente online; sem o PC ligado, fica desativada com o aviso "precisa do PC ligado com o agente".

Depois do teste no Kaggle (dez/2026, seção 15), o DeepHat-V1-7B **não substitui o Qwen 35B**: ele falhou nas perguntas de honestidade e errou detalhes de comandos; por isso continua só como reserva, e o `qwen/qwen4-35b-a3b-uncensored` da Inferway segue como cérebro principal do site e do celular, sem filtro e com teto de gasto US$ 0,00.

O modelo é o `deephat-v1-7b-Q4_K_M.gguf` (~4,68 GB), quantização comunitária `KikoCis/DeepHat-V1-7B-GGUF` do `DeepHat/DeepHat-V1-7B` oficial. A licença é Apache-2.0 + DeepHat Extension (uso comercial tem restrições; veja a seção 15).

### Como ativar (passo a passo)

1. No PC Windows, baixe `dist/DeepHatAgent-windows.zip` (agente **1.3.0**), extraia e rode `instalar.bat` de novo por cima da instalação atual (endereço `https://deephat.onrender.com`, mesmo `AGENT_TOKEN` e pasta de trabalho).
2. Abra o chat e confira **Agente online** no topo.
3. Abra o seletor de modelo e escolha **DeepHat-V1-7B (PC ligado)**. O agente baixa uma única vez o `llama-server.exe` (~30 MB, Windows x64) e o arquivo GGUF (~4,68 GB) para `%LOCALAPPDATA%\DeepHatAgent\modelos`. O progresso aparece no seletor e na faixa de aviso.
4. No **modo normal**, mande uma mensagem. O agente carrega o modelo no primeiro pedido (pode demorar) e responde pelo `llama-server` local em `127.0.0.1`, numa porta livre, sem expor nada na rede.
5. Sem pedidos por 10 minutos, o agente descarrega o modelo para economizar memória; o próximo pedido carrega de novo.
6. Se o PC desligar ou cair durante uma conversa local, o site mostra um aviso amigável e o botão **Usar Qwen4 agora** para continuar na nuvem.
7. Em **modo projeto** ou **modo executar**, o pedido usa o Qwen4 na nuvem e o chat avisa que o modelo local só funciona no modo normal.

### Requisitos

| Item | Mínimo | Recomendado |
| --- | --- | --- |
| RAM | 8 GB (apertado, contexto curto) | 16 GB |
| Disco livre | ~5 GB | ~6 GB ou mais |
| CPU | x64 (Windows 10/11) | x64 com vários núcleos |
| GPU | não é obrigatória (roda em CPU, mais lento) | ~6 GB de VRAM acelera |
| Conexão | só no primeiro download | internet estável |
| Agente | v1.3.0 ou mais novo, PC ligado | — |

No Linux o download automático do `llama-server` não roda (só Windows x64); para testes, aponte `DEEPHAT_LOCAL_LLAMA_SERVER` para um binário local. O download do GGUF retoma de onde parou (arquivo `.part` com `Range`) se a conexão cair.

### O que o modelo local pode fazer

- No **modo normal**: conversa e `pesquisar_web` (quando o modelo pedir). As ferramentas de PC (executar comando, ler/apagar arquivo, instalar etc.) ficam bloqueadas no modelo local; para elas, use o Qwen4.
- **Projeto e executar**: continuam no Qwen4 na nuvem, com aviso no início da resposta.

### Variáveis opcionais do servidor

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `AGENT_LOCAL_TIMEOUT_MS` | `180000` | Tempo máximo de uma resposta pelo modelo local. |
| `AGENT_LOCAL_PREP_TIMEOUT_MS` | `30000` | Tempo máximo do comando de preparo/download. |
| `LOCAL_CONTEXT_MAX_CHARS` | `9000` | Limite de texto do histórico/prompt enviado ao modelo local. |
| `LOCAL_HISTORY_LIMIT` | `8` | Quantas mensagens anteriores o modelo local recebe. |
| `LOCAL_MAX_TOKENS` | `768` | Tamanho máximo da resposta local (1 a 4096). |

Variáveis opcionais no PC, antes de iniciar o agente: `DEEPHAT_LOCAL_MODEL_PATH` (caminho de um GGUF alternativo), `DEEPHAT_LOCAL_LLAMA_SERVER` (caminho de um llama-server já existente), `DEEPHAT_LOCAL_MODEL_DIR` (pasta dos arquivos), `DEEPHAT_LOCAL_IDLE_SECONDS` (ociosidade antes de descarregar, padrão 600 s), `DEEPHAT_LOCAL_START_TIMEOUT_SECONDS` e `DEEPHAT_LOCAL_CONTEXT` (contexto, padrão 8192).

### Limitações reais

- O modelo real de 4,68 GB **não foi baixado nem executado** nesta máquina (sem GPU): o fluxo foi provado com llama-server falso, agente real em Linux, agente simulado nos testes do site e testes Go. O tempo real de download, carga e resposta no PC do Danilo só será conhecido ao ativar.
- Sem GPU, a resposta em CPU é mais lenta; com 8 GB de RAM o contexto fica apertado. O agente usa contexto de 8192 tokens e o servidor limita o prompt a 9000 caracteres e 8 mensagens.
- Se o download corromper, apague o `.gguf`/`.part` em `%LOCALAPPDATA%\DeepHatAgent\modelos` e ative de novo.
- O desinstalador apaga `%LOCALAPPDATA%\DeepHatAgent` inteiro, incluindo o modelo baixado; a pasta de trabalho continua intacta.

---
## 19. Autorização uma vez por operação (peça 10)

Nos modos **projeto** e **executar**, o DeepHat agora pede autorização **uma vez no começo da operação**, e não a cada passo.

### Como funciona

1. No começo da tarefa, o modelo chama a ferramenta `autorizar_operacao` com um resumo e a lista completa dos passos (ferramenta + alvo: arquivo, pasta, comando ou pacote). O site mostra um card com o plano em linguagem simples.
2. Depois do **sim**, o site executa todos os passos daquele plano até o fim, inclusive apagar e instalar, sem pedir autorização de novo a cada comando.
3. Se aparecer algo fora do plano aprovado (outro arquivo, outra pasta, outro comando, apagar um dado não previsto), o site para **antes** de executar esse passo e cria um novo card explicando o que mudou. Só depois de outro **sim** aquele passo novo entra no escopo.
4. Recusar no começo cancela a operação e nada é executado. Recusar a mudança de escopo mantém só o plano já aprovado.
5. O **modo normal** continua como antes: cada ação destrutiva pede confirmação no seu próprio card.

No **agente 1.4.0**, o PC também confere o escopo: o site envia o plano aprovado no comando `autorizar_operacao` e marca cada passo com o id da operação; se chegar um passo fora do escopo, o agente recusa e nada é executado no PC. Ao terminar a operação, o site envia `encerrar_operacao` e o agente apaga aquele escopo.

### Testes e limitações

- `npm test`: **151 testes, 151 passaram, 0 falharam** (147 antigos + 4 novos de `tests/operacao.test.js`). Os novos cobrem: pede uma vez no começo e executa vários passos (inclusive apagar) com uma autorização só nos modos projeto e executar; pede de novo explicando o que mudou quando o alvo fica fora do plano; recusar no começo não executa nada.
- Testes Go (`go vet ./...`, `go test -count=1 ./...`): passaram, incluindo `agent/operacao_test.go` (escopo dentro/fora, outra pasta, operação desconhecida, encerrar operação, ferramenta inválida e comando diferente).
- Ponta a ponta com o **agente Linux real** (`node tests/e2e-operacao-agente-real.mjs`) e o `tests/e2e-agente-real.mjs` (modo normal): passaram.
- O agente no PC do Danilo e o card no navegador não foram testados ao vivo nesta máquina; a conferência de escopo no Windows real e o instalador ficam para ele.

### O que o Danilo precisa fazer

1. O site precisa do deploy desta peça no Render (feito no `main`; veja o commit no fim). Basta abrir https://deephat.onrender.com e, se o Render free estiver dormindo, esperar acordar.
2. No PC, baixar `dist/DeepHatAgent-windows.zip` (**agente 1.4.0**) e rodar `instalar.bat` de novo por cima da instalação atual. O instalador reinicia o agente; não precisa mexer no token nem na pasta de trabalho.
3. Testar: mandar `modo projeto` (ou `modo executar`), pedir uma tarefa de vários passos e conferir que aparece **um** card de autorização com o plano; clicar em **Confirmar** uma vez e ver os passos rodarem sem novos cards; pedir algo fora do plano e conferir que o DeepHat para e pede autorização de novo explicando o que mudou.

---
## 20. Qwen 35B confirmado como padrão e Kaggle no Codex (peça 11)

### Cérebro do site depois do teste no Kaggle

O teste com 14 perguntas no Kaggle (GPU T4 x2, 28 respostas em `respostas.csv`) mostrou que o **DeepHat-V1-7B não iguala o Qwen 35B**: o 7B foi bem em código, mas falhou nas duas perguntas de honestidade, repetiu texto no `chmod 600` e errou o bcrypt; o Qwen2.5-7B acertou a honestidade e não recusou os testes autorizados. Resultado (seção 15):

- **Padrão no site e no celular: `qwen/qwen4-35b-a3b-uncensored`**, o Qwen 35B da Inferway, sem filtro. Nada mudou no `render.yaml`, no `.env.example` nem no seletor: o Qwen 35B continua sendo o padrão.
- **DeepHat-V1-7B (PC ligado): reserva manual**, segunda opção no seletor, só no modo normal e só com o agente online. Não vira padrão, não entra na cadeia automática da nuvem e não responde pela nuvem sem o Danilo escolher; se o PC cair, o chat avisa e oferece **Usar Qwen4 agora**.
- **Teto de gasto US$ 0,00:** todos os provedores da cadeia continuam gratuitos (`gratuito: true`, `custoUsd: 0`); nenhum provedor pago foi incluído.
- O teste novo em `tests/seletor-modelo.test.js` travou essa regra (Qwen 35B padrão, local nunca padrão, cadeia da nuvem sem o modelo do PC, tudo grátis).

### Kaggle no Codex

O **Kaggle** agora pode ser usado pelo Codex (e por qualquer terminal) com a API oficial, sem clicar no site:

- **Script:** `scripts/kaggle-codex.js` (também `npm run kaggle:codex -- <comando>`). Comandos: `teste` (reaproveita o gerador do notebook do teste do DeepHat), `rodar`, `enviar`, `status`, `baixar` e `quota`.
- **O que faz:** envia o notebook/script para o Kaggle (privado, com GPU T4 x2 e Internet por padrão), acompanha o status até `COMPLETE`/`ERROR`, baixa os arquivos de saída (páginas, log e links assinados sem `Authorization`) e gera o `resumo-comparacao.md` quando chega `respostas.csv`.
- **Credenciais:** nunca no código. O script lê `KAGGLE_USERNAME` + `KAGGLE_KEY` (kaggle.json clássico), `KAGGLE_API_TOKEN` + `KAGGLE_USERNAME` (token novo), `KAGGLE_CREDENTIALS_FILE` (fora do repositório) ou `~/.kaggle/kaggle.json`/`access_token`. O `.gitignore` ignora `kaggle.json`, `access_token`, `.kaggle/` e `kaggle/saida/`. Erros trocam o segredo por `[segredo]`.
- **Serve para testes e tarefas pesadas, não para hospedar o site:** a sessão grátis dura até 12 h (cota de cerca de 30 h/semana de GPU), desliga ao fechar e não tem endereço público. O DeepHat no ar continua no Render free com o Qwen 35B.
- **Guia completo:** `kaggle/CODEX.md` (como criar e salvar o token, comandos, opções, exemplos de pedido ao Codex, limites e problemas comuns). O passo a passo manual pelo site continua em `kaggle/INSTRUCOES.md`.
- **Testes:** `tests/kaggle-codex.test.js` (5 testes novos) usa um servidor Kaggle falso e cobre credenciais (sem vazar segredo), geração/limpeza do notebook, pedido do kernel, status, paginação, download seguro, erro do kernel, HTTP 401 com segredo no corpo, caminho `../` e o CLI completo.
- **O que não foi testado aqui:** o script não rodou contra o Kaggle real (o token é do Danilo); o primeiro teste real é `node scripts/kaggle-codex.js quota` e depois `node scripts/kaggle-codex.js teste`. O notebook e o `respostas.csv` do teste antigo estão no thread do Danilo, não neste repositório.

---
## 21. Conserto urgente: provedor fora da fila por 401/402/403/404 ou timeout (dez/2026)

Depois do erro de 23/12/2026 às 7h10 ("O provedor informou falta de créditos (HTTP 402)... Inferway qwen4: limite diário, volta 21:00; Inferway qwen3.8: sem créditos"), o DeepHat recebeu a mesma regra já publicada no DF Agent:

- **Provedor que falha com 401/403/404** sai da fila por **6 h** (`bloqueadoAte` = agora + 6 h, motivo `chave recusada` ou `modelo não encontrado`).
- **Provedor com 402 "sem créditos"** sai até a **meia-noite UTC** (21:00 de Brasília), quando a cota grátis diária costuma voltar.
- **Timeout** (provedor que demorou demais) sai por **10 min** (motivo `sem resposta a tempo`).
- **Malibu** (que costuma travar 90 s) fica no **fim da fila**; provedores lentos ficam depois de todos os outros (se o Danilo escolher um deles no seletor, ele continua sendo o primeiro).
- **Chamada que falhou não soma token estimado** no consumo (`/api/consumo`); só a chamada que respondeu conta tokens.
- O motivo e o horário ficam guardados em memória por provedor e aparecem em `GET /api/diagnostico` (`estado`, `motivo`, `motivoBloqueio`, `bloqueadoAte`, `semCotaAte`) e no log do servidor (`[llm] ... bloqueado (...) até HH:MM` / `pulado: ... até HH:MM`). O erro do chat e o aviso de troca continuam em linguagem simples.
- **Cadeia:** só provedores gratuitos, teto de gasto **US$ 0,00**; 400/413 de tamanho e recusa do modelo continuam sem trocar de provedor.

### Cota compartilhada e chave exclusiva

As chaves de uma mesma conta Inferway dividem a mesma cota diária: se o DeepHat e o DF Agent usam a mesma conta, o gasto soma e os dois caem juntos. No Render do DeepHat (`srv-dcjkdls0916s73b543vg`), a configuração real é:

- `LLM_PROVIDER=custom`, `LLM_BASE_URL=https://api.inferway.ai/v1`, `LLM_MODEL=qwen/qwen4-35b-a3b-uncensored`;
- **uma única chave** `LLM_API_KEY` (a chave do Danilo na Inferway). Não há `LLM_API_KEY_2`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MALIBU_API_KEY`, `NVIDIA_API_KEY`, `CLOUDFLARE_API_KEY` nem `ORCAROUTER_API_KEY` no Render: a cadeia do site hoje é só Inferway qwen4 + Inferway qwen3.8, na mesma chave.

A API da Inferway não informa o nome da conta dona da chave, e o DF Agent não está neste projeto (nem no Render desta conta). Por isso não dá para provar daqui se a chave é a mesma dos dois projetos; o horário igual do erro nos dois sugere a mesma conta/cota. Para cumprir "chave exclusiva por projeto", o Danilo deve criar uma **conta grátis Inferway só do DeepHat** (ou só do DF Agent) e salvar a chave nova em `LLM_API_KEY` no Render do DeepHat. Para ter reserva grátis, use uma chave de **outra conta grátis só do DeepHat** (ex.: Groq, OpenRouter Free ou Inferway conta 2), nunca a chave de outro projeto.

### Testes e publicação

- `npm test`: **163 testes, 163 passaram, 0 falharam** (157 antigos + 6 novos de `tests/bloqueio-provedores.test.js`). `tests/missao11.test.js` foi ajustado só na ordem esperada (Malibu no fim).
- Publicado em 23/12/2026: push no GitHub `3bd4dfb` (inclui a peça 11 `5f5d3f4`) e deploy `dep-dclr62lbedkc738i2aog` no Render, status **live**. Site conferido: `GET /api/health` 200, página 200, `GET /api/diagnostico` autenticado mostrando `bloqueadoAte`/`motivoBloqueio` e gasto US$ 0,00, modelo ativo `qwen/qwen4-35b-a3b-uncensored`.

---
## 22. Mais permissão nos modos projeto e executar (dez/2026)

O Danilo pediu menos pedidos de autorização no dia a dia. Nos modos **projeto** e **executar**, depois de aprovar o primeiro card, a autorização agora vale para **esta conversa até ele voltar ao modo normal ou encerrar a conversa**:

- **Passos novos seguros dentro da pasta de trabalho** (ler, escrever, listar, rodar scripts e comandos normais), mesmo outro arquivo, outra pasta ou outro comando, executam **sem novo card**. O site acrescenta o passo ao escopo aprovado no banco e reenvia o escopo atualizado ao agente do PC antes de executar.
- **O card volta a aparecer só para o que apaga arquivos, instala programas ou mexe no sistema/configurações do Windows** fora do plano já aprovado. Nada desses casos executa antes do **sim**.
- **Voltar ao modo normal** (comando ou botão) ou **excluir a conversa** encerra a operação aprovada no banco, cancela cards de autorização pendentes e manda `encerrar_operacao` ao agente. Trocar entre projeto e executar mantém a autorização.
- **Agente Go 1.4.0 não mudou:** ele continua recebendo `autorizar_operacao` com a lista completa de `ferramenta|alvo` e recusando, sem executar nada, qualquer passo fora do escopo registrado. O escopo no agente é volátil; o site reenvia o escopo aprovado no começo de cada turno e antes de cada passo novo.
- **Modo normal continua igual:** cada ação destrutiva pede confirmação no card, como antes.
- **Testes:** `tests/permissoes-operacao.test.js` (4 testes novos) cobre passos novos seguros sem card nos dois modos, escopo valendo entre turnos até o modo normal, comando normal passando direto, comando que mexe no Windows pedindo card e instalação de programa pedindo card; `tests/e2e-permissoes-agente-real.mjs` prova o fluxo com o **agente Linux real 1.4.0**; `tests/e2e-operacao-agente-real.mjs` continua passando. `npm test`: **167/167**.

---
## 23. Correção: apagar fora do plano sempre gera card (dez/2026)

No teste real do Danilo no site (commit `3e4523c`), o plano aprovado tinha só criar `ola.txt` e listar. Depois ele pediu para apagar `ola.txt` e o DeepHat apagou **sem card**. Causa provável: o modelo tentou apagar por `executar_comando` com uma forma que o classificador de risco não reconhecia (por exemplo o alias PowerShell `ri`, `[System.IO.File]::Delete(...)`, `os.remove` ou `fs.unlinkSync`), e o passo entrou no escopo como se fosse seguro. O caminho direto `apagar_arquivo` já pedia card.

- **`src/tools.js`:** a regra de exclusão agora reconhece `ri`, `::Delete(`, `.Delete(`, `os.remove/unlink/rmdir`, `shutil.rmtree`, `fs.unlink/rm/rmdir` e `unlinkSync/rmSync/rmdirSync`, além das formas que já existiam (`rm`, `del`, `Remove-Item`, `Clear-Content` etc.). Comandos normais (`echo`, `dir`, `npm test`, `Get-ChildItem`) continuam livres.
- **`src/chat.js`:** passo sensível (apagar, instalar, mexer no Windows) só executa sem card se o passo exato veio do plano aprovado pelo Danilo; passo seguro adicionado automaticamente (`auto: true`) nunca libera algo sensível. Quando o Danilo aprova no card `ampliar_escopo`, o passo deixa de ser automático e passa a valer como plano autorizado.
- **Teste novo:** `tests/apagar-fora-do-plano.test.js` reproduz o caso real (plano só com criar `ola.txt` e listar, criar `dois.txt` sem card, depois `Apague o arquivo ola.txt` via `ri ola.txt` tem que gerar card e nada chega ao PC antes do sim) e testa o classificador. `npm test`: **169/169**.

---
## 24. Autorização por conversa, estilo DF Agent (dez/2026)

O Danilo pediu: *"queria deixar o deephat igual ao df assist que pede autorização pouco"*. No **DF Agent** (`danilloia59-source/df-agent`, `dd44488`), o modelo trabalha sozinho no que é seguro e só para em ação destrutiva, com o card no chat; o resto segue direto. O DeepHat já era assim para o que é seguro, mas voltava a pedir card a cada apagar arquivo, a cada instalar e a cada passo fora do plano. Agora o pedido de autorização funciona **uma vez por operação ou por conversa**:

- **Depois do primeiro sim, o tipo fica liberado na conversa.** Se o Danilo aprovar apagar arquivos (no plano da operação ou num card) ou instalar programas, outros passos iguais **dentro da pasta de trabalho** executam direto, sem novo card, em qualquer modo, até ele voltar ao modo normal ou encerrar a conversa. Vale para o modo normal também (a primeira ação destrutiva de cada tipo continua pedindo card).
- **O que continua pedindo card a cada passo:** mexer no sistema/configurações do Windows, disco, registro, privilégios, executar código baixado, caminho absoluto ou fora da pasta, desinstalar/atualizar pacote, auto-melhoria e qualquer passo que o classificador não reconheça como apagar/instalar relativo à pasta. Se o passo falhar, nada fica liberado.
- **O que mudou no código:** `src/db.js` ganhou a tabela `liberacoes` (conversa + categoria) com `liberarCategoria`, `listarLiberacoes` e `removerLiberacoesConversa`; excluir a conversa, voltar ao modo normal ou encerrar operações apaga essas liberações. `src/tools.js` ganhou `CATEGORIAS_LIBERAVEIS` (`exclusao`, `instalacao`), `categoriaDoPasso`, `categoriaLiberavelDoPasso` e `categoriaLiberavelDePassoDeEscopo`. `src/chat.js` usa isso nos modos projeto/executar, no modo normal e nas notas do sistema; o card e o prompt avisam quando a confirmação também libera outros passos do mesmo tipo. `src/prompts.js` e a descrição da ferramenta `autorizar_operacao` foram ajustados para o modelo pedir menos permissão e não repetir o card do que já foi liberado.
- **Agente Go 1.4.0 não mudou e não precisa reinstalar:** nos modos projeto/executar o site continua mandando `autorizar_operacao` com o escopo atualizado ao agente antes de cada passo novo; os passos liberados entram no escopo e o agente confere como antes.
- **Testes:** `tests/autorizacao-conversa.test.js` (4 testes novos) cobre o classificador de liberação, o modo normal (primeiro apagar pede card, segundo apaga direto; primeiro instalar pede card, segundo instala direto; registro continua pedindo card), o modo projeto (plano com apagar libera outro apagar; registro continua pedindo card; modo normal encerra a liberação) e apagar fora do plano (pede card uma vez; depois do sim, outro apagar segue sem card). `npm test`: **173/173** (169 antigos + 4 novos). `tests/e2e-permissoes-agente-real.mjs` e `tests/e2e-operacao-agente-real.mjs` com o agente Linux real 1.4.0: OK.
- **O que o Danilo precisa testar no site:** no modo normal, pedir para apagar um arquivo (card), confirmar e pedir para apagar outro arquivo (deve apagar direto, sem card); pedir para instalar um pacote (card) e depois outro (direto); pedir um comando que mexe no registro ou nas configurações do Windows (deve pedir card de novo). No modo projeto, aprovar o plano uma vez e depois pedir outro apagar/instalar dentro da pasta (direto, sem card).

---
## 25. Ajuste "escopo mudou": comando parecido não abre card novo (dez/2026)

No teste real do Danilo no site (24/12), em modo projeto com o plano já aprovado, a conversa abriu o card **"Autorização: escopo mudou"** para um comando PowerShell que só abria o Chrome: `$chrome = @("C:\Program Files\Google\Chrome\Application\chrome.exe", ...)`. O classificador marcava qualquer comando que só citasse `C:\Program Files` como `arquivos_do_sistema`, e o passo novo, por ter texto diferente do plano, virava card.

- **`src/tools.js`:** a regra `arquivos_do_sistema` agora só vale quando o comando **mexe** em pasta crítica do Windows ou de programas (apaga, copia, grava, move, renomeia, altera permissões) ou redireciona saída para lá. Abrir ou só citar o caminho de um programa instalado (Chrome, por exemplo) é seguro. Mudança de forma do comando (variável PowerShell, aspas, outro caminho do mesmo programa) não abre card novo.
- **O que continua pedindo card:** caminho fora do que é permitido para gravar/apagar, mexer em sistema/configurações/registro/serviço, disco, privilégios, instalar/desinstalar/atualizar e executar código baixado. A liberação por conversa de apagar arquivos e instalar programas continua como na seção 24.
- **Prompt e notas (`src/prompts.js`, `src/chat.js`, descrição de `autorizar_operacao`):** avisam que abrir ou citar programa já instalado em `C:\Program Files` é seguro e não precisa de card.
- **Testes novos:** `tests/escopo-mudou.test.js` (2 testes): classificador (Chrome em `C:\Program Files` com variável, aspas e outro caminho é seguro; `Remove-Item`, `Copy-Item`, `Set-Content`, redirecionamento em pasta do sistema, registro, serviço, instalar/desinstalar e `iwr | iex` continuam perigosos) e o caso do print em modo projeto (plano aprovado, passo do plano executa, depois o comando com variável e `Program Files` executa sem card e com a mesma operação; outro pedido parecido de Chrome chama `autorizar_operacao` e segue sem card; gravar em `C:\Program Files` e instalar pacote fora do plano abrem card de escopo mudou e nada executa antes do sim). `npm test`: **175/175** (173 antigos + 2 novos). `tests/e2e-permissoes-agente-real.mjs` e `tests/e2e-operacao-agente-real.mjs` com o agente Linux real 1.4.0: OK.
- **Agente Go 1.4.0 não mudou e não precisa reinstalar.**
- **O que o Danilo precisa testar no site:** repetir o caso do print — modo projeto, aprovar o plano uma vez e mandar abrir o Chrome (ou outro programa instalado). O comando deve executar direto, sem card novo. Depois, mandar gravar/apagar algo em `C:\Program Files` ou `C:\Windows`, mexer no registro ou instalar um programa fora do plano: aí o card de autorização deve aparecer.
