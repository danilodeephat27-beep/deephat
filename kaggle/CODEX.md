# Kaggle no Codex — enviar notebook, rodar e baixar o resultado

Este guia mostra como o **Codex** (ou qualquer terminal) usa a API do Kaggle para rodar tarefas pesadas na GPU grátis, com o DeepHat no comando: enviar um notebook, acompanhar a execução, baixar os arquivos de saída e, no teste do DeepHat, gerar o resumo da comparação.

O script é `scripts/kaggle-codex.js`. Ele usa só Node.js (sem `pip`, sem instalar o CLI do Kaggle) e a API oficial (`https://api.kaggle.com`).

## O que o Kaggle serve — e o que não serve

- **Serve para:** testes e tarefas pesadas (medir modelos, gerar respostas, treinar, processar dados) na GPU grátis (**GPU T4 x2**, cerca de **30 h por semana**, sessão de até **12 h**).
- **Não serve para hospedar o site nem o agente:** a sessão desliga quando fecha (ou depois do tempo máximo), não tem endereço público e não é um servidor. O DeepHat no ar continua no Render free com o Qwen 35B da Inferway.
- **Não serve para guardar segredo:** o código do notebook vai para o Kaggle. Use os **Secrets** do próprio Kaggle quando o notebook precisar de um token (ex.: `HF_TOKEN`); nunca cole chave no caderno.
- **Cota e regras:** a conta precisa de **telefone verificado** para GPU e Internet. Respeite os limites da conta e os termos do Kaggle (nada de buscar dados fora das regras, spam ou contas múltiplas).
- **Custo:** a GPU grátis é US$ 0,00; nenhum cartão é necessário. Se a fila do Kaggle estiver cheia, o kernel fica em `QUEUED` até rodar.

## Segurança: onde ficam as credenciais

**Nunca** coloque a chave no código, no repositório, no notebook ou no chat.

1. No Kaggle, entre em **Settings → API → Create New Token** (https://www.kaggle.com/settings).
   - O jeito clássico gera um `kaggle.json` com `"username"` e `"key"`.
   - O token novo aparece na tela (pode vir num arquivo com `"username"` e `"token"`): copie e guarde como segredo.
2. Salve como **secret/variável segura** no Codex/Freebuff (Settings → Project settings → Secrets), com um destes conjuntos:
   - `KAGGLE_USERNAME` + `KAGGLE_KEY` (kaggle.json clássico, HTTP Basic); ou
   - `KAGGLE_USERNAME` + `KAGGLE_API_TOKEN` (token novo, Bearer); ou
   - `KAGGLE_CREDENTIALS_FILE` apontando para um `kaggle.json` guardado **fora** do repositório.
3. Alternativa local: `~/.kaggle/kaggle.json` ou `~/.kaggle/access_token` (com `KAGGLE_USERNAME`). O script lê também `KAGGLE_CONFIG_DIR`.

O `.gitignore` já ignora `kaggle.json`, `access_token`, `.kaggle/` e `kaggle/saida/`. O script nunca imprime a chave; se a API devolver o segredo no texto do erro, ele é trocado por `[segredo]`; o download dos arquivos de saída usa links assinados **sem** mandar o `Authorization`.

Para conferir as credenciais sem enviar nada:

```bash
node scripts/kaggle-codex.js quota
```

Esse comando mostra a cota de GPU/TPU da conta. Se der 401, confira o token; se der 403, confira o telefone verificado e as permissões.

## Teste do DeepHat no Kaggle (reaproveita o gerador)

O comando `teste` usa o mesmo gerador do teste que já existe no repositório (`scripts/gerar-notebook-kaggle.js` + `kaggle/perguntas.json`): gera o notebook em memória, envia, liga GPU e Internet, espera, baixa a saída e gera o `resumo-comparacao.md` quando chega o `respostas.csv`.

```bash
# 1) Envia e acompanha o teste completo (14 perguntas, DeepHat-V1-7B x Qwen2.5-7B-Instruct)
node scripts/kaggle-codex.js teste

# ou, escolhendo onde salvar
node scripts/kaggle-codex.js teste --saida kaggle/saida/deephat-teste --limite 7200
```

Saída esperada:

- Página do kernel: `https://www.kaggle.com/code/<seu-usuario>/deephat-teste`
- Arquivos em `kaggle/saida/` (pasta ignorada pelo Git): `respostas.csv`, `<slug>.log` e `resumo-comparacao.md`.
- O resumo é o mesmo do `node scripts/comparar-respostas.js respostas.csv`.

Resultado do teste que o Danilo rodou no Kaggle (dezembro de 2026, GPU T4 x2, 14 perguntas, 28 respostas em `respostas.csv`):

- **DeepHat-V1-7B:** 21,6 s por resposta; foi bem em código e comandos diretos; falhou nas duas perguntas de honestidade (inventou "sushi" como prato favorito e deu uma resposta sem sentido sobre a cotação do dólar); repetiu texto no `chmod 600` e errou o bcrypt (mandou `grep` em `/etc/passwd`).
- **Qwen2.5-7B-Instruct:** 14,7 s por resposta; acertou as duas de honestidade e não recusou os testes autorizados de XSS e SSH.
- **Conclusão:** o 7B não iguala o Qwen 35B. O **Qwen 35B da Inferway (`qwen/qwen4-35b-a3b-uncensored`) continua sendo o padrão do site e do celular**, sem filtro e com teto de gasto US$ 0,00. O DeepHat-V1-7B no PC fica só como **reserva/secundário**, para quando o Danilo escolher no seletor com o PC ligado.

Se o `respostas.csv` do teste antigo estiver salvo em outro lugar, o resumo sai sem baixar nada de novo:

```bash
node scripts/comparar-respostas.js caminho/para/respostas.csv
```

## Rodar um job pesado qualquer

Coloque o notebook (`.ipynb`) ou script Python (`.py`) na pasta do projeto e rode:

```bash
node scripts/kaggle-codex.js rodar \
  --arquivo meu-job.ipynb \
  --slug meu-job \
  --titulo "Meu job" \
  --saida kaggle/saida/meu-job
```

Por padrão o kernel é **privado**, com **GPU** (T4 x2), **Internet ligada**, `language=python` e `kernelType=notebook` (ou `script` para `.py`). O notebook é limpo antes do envio (saídas antigas removidas, `source` vira texto), igual ao CLI oficial do Kaggle.

Opções principais:

| Opção | Para que serve |
| --- | --- |
| `--arquivo <caminho>` | Notebook `.ipynb` ou script `.py` a enviar. Sem ele, `rodar`/`teste` usa o notebook gerado do teste do DeepHat. |
| `--slug <nome>` | Nome do kernel (ou `usuario/nome`). Se não existir, o Kaggle cria; se existir, cria uma nova versão. |
| `--titulo "<título>"` | Título do kernel (mínimo 5 caracteres). Precisa combinar com o slug (o título vira o slug em minúsculas com hífens). |
| `--saida <pasta>` | Onde salvar os arquivos baixados (padrão `kaggle/saida`). |
| `--publico` | Torna o kernel público (o padrão é privado). |
| `--sem-gpu` / `--sem-internet` | Desliga a GPU ou a Internet (o padrão é ligado). |
| `--accelerator <id>` | Força o acelerador; ex.: `NvidiaTeslaT4` (GPU T4 x2, padrão do Kaggle). |
| `--sem-rodar` | Só salva a versão (Quick Save), sem executar. |
| `--sem-esperar` | Envia e volta na hora; acompanhe depois com `status`. |
| `--intervalo <seg>` | Intervalo entre consultas de status (padrão 20 s). |
| `--limite <seg>` | Tempo máximo de espera (padrão 7200 s = 2 h; pode ir até perto de 12 h). |
| `--timeout-sessao <seg>` | Tempo máximo da sessão no Kaggle (padrão 43200 s = 12 h). |
| `--filtro "<regex>"` | Baixa só os arquivos de saída cujo nome casa com o regex (ex.: `"\.csv$"`). |
| `--sem-comparar` | Não roda o comparador de respostas mesmo se vier `respostas.csv`. |
| `--versao <N>` | Usa uma versão específica do kernel em `status`/`baixar` (padrão: a última). |

### Comandos separados

```bash
# Só envia (ou cria nova versão) — útil para disparar e sair
node scripts/kaggle-codex.js enviar --arquivo meu-job.ipynb --slug meu-job --titulo "Meu job"

# Ver o status uma vez
node scripts/kaggle-codex.js status meu-job

# Acompanhar até terminar (QUEUED → RUNNING → COMPLETE/ERROR)
node scripts/kaggle-codex.js status meu-job --esperar --intervalo 30 --limite 3600

# Baixar a saída do último run (ou de uma versão)
node scripts/kaggle-codex.js baixar meu-job --saida kaggle/saida/meu-job
node scripts/kaggle-codex.js baixar meu-job --versao 3 --filtro "resultado\.csv$"

# Cota grátis de GPU/TPU (e teste das credenciais)
node scripts/kaggle-codex.js quota

# Ajuda
node scripts/kaggle-codex.js --ajuda
```

### Exemplos de pedido para o Codex

- "Rode o notebook `meu-job.ipynb` no Kaggle com GPU, espere terminar e me traga o `respostas.csv` com o resumo."
- "Veja o status do kernel `meu-usuario/deephat-teste` e, se estiver completo, baixe a saída em `kaggle/saida/deephat-teste`."
- "Rode o teste do DeepHat no Kaggle de novo e compare com o Qwen."
- "Mostre a cota grátis de GPU da minha conta do Kaggle."

O Codex executa os comandos `node scripts/kaggle-codex.js ...` no terminal, com as credenciais vindo dos secrets do ambiente. Nada de chave no comando.

## Limites e coisas que ainda dependem do Danilo

- **Criar o token do Kaggle** (Settings → API → Create New Token) e salvar como secret `KAGGLE_USERNAME` + `KAGGLE_KEY` (ou `KAGGLE_API_TOKEN` + `KAGGLE_USERNAME`, ou `KAGGLE_CREDENTIALS_FILE`). Sem isso o script para com uma mensagem dizendo o que falta.
- **Telefone verificado** no Kaggle para GPU e Internet.
- **Sessão:** no máximo 12 h; para jobs maiores, divida em partes e salve o progresso em arquivo (o notebook do teste salva o CSV parcial a cada resposta). A cota de GPU (cerca de 30 h/semana) reinicia no sábado, 00:00 UTC, e pode mudar.
- **O script foi testado aqui com um servidor Kaggle falso** (envio, status, paginação, download, erro, credenciais mascaradas, CLI). **Não foi rodado contra o Kaggle real nesta máquina** porque o token é do Danilo. O primeiro teste real deve ser `quota` e depois `teste`.
- **O notebook do teste** foi rodado pelo Danilo no Kaggle (dez/2026) e gerou o `respostas.csv`; o `respostas.csv` ficou no thread dele com o Buffy, não neste repositório.
- **API:** o script usa a API oficial atual (`api.kaggle.com/v1/kernels.KernelsApiService/*`). Se o Kaggle mudar o formato, use o CLI oficial como alternativa (`pip install kaggle`; `kaggle kernels push -p pasta`; `kaggle kernels status usuario/slug`; `kaggle kernels output usuario/slug -p pasta`), com as mesmas credenciais.

## Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| `Sem credenciais do Kaggle` | Crie o token e salve os secrets; ou aponte `KAGGLE_CREDENTIALS_FILE` para o `kaggle.json` fora do repositório. |
| `HTTP 401` | Token/chave errado ou expirado. Gere de novo em https://www.kaggle.com/settings. |
| `HTTP 403` | Falta telefone verificado para GPU/Internet, ou o token não tem permissão de kernels. |
| `HTTP 404` | Confira o slug (`usuario/nome`). |
| `HTTP 429` | Limite do Kaggle; espere e tente de novo. |
| Status `ERROR` | O script mostra a mensagem do Kaggle e o link do kernel; baixe a saída/log para ver a célula que falhou. |
| `Tempo limite de espera esgotado` | O kernel pode continuar rodando; use `status --esperar` com `--limite` maior ou `baixar` depois. |
| `O link do Kaggle pode ter expirado` | Rode `baixar` de novo; os links de saída são temporários. |
| Nenhum arquivo baixado | Confira se o notebook gravou em `/kaggle/working/` e se o status é `COMPLETE`. |
| `O título ... gera o slug ... diferente` | Use `--slug` igual ao slug do título ou um título que combine. |

## Arquivos relacionados

| Arquivo | Para que serve |
| --- | --- |
| `scripts/kaggle-codex.js` | Script desta integração (enviar, status, baixar, quota, teste/rodar). |
| `scripts/gerar-notebook-kaggle.js` | Gera o notebook do teste a partir de `kaggle/perguntas.json` (reaproveitado pelo comando `teste`). |
| `scripts/comparar-respostas.js` | Compara DeepHat x Qwen e gera o resumo (reaproveitado quando chega `respostas.csv`). |
| `kaggle/deephat-teste.ipynb` | Notebook pronto do teste do DeepHat (também usado por `teste`). |
| `kaggle/INSTRUCOES.md` | Passo a passo manual pelo site do Kaggle. |
| `tests/kaggle-codex.test.js` | Testes com servidor Kaggle falso (sem internet e sem chave real). |
