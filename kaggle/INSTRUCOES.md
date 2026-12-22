# Testar o DeepHat-V1-7B contra o Qwen no Kaggle (grátis)

Este teste mede duas coisas: se o **DeepHat-V1-7B** responde bem às perguntas do Danilo e como ele se compara ao **Qwen** nas mesmas perguntas. **Não troca o modelo do site** e **não hospeda** o modelo: o Kaggle só empresta a GPU enquanto o notebook roda.

> **Atalho pelo Codex/linha de comando:** dá para enviar, acompanhar e baixar o resultado sem clicar no site, com `node scripts/kaggle-codex.js teste`. O passo a passo da API, as credenciais seguras e as opções estão em [`CODEX.md`](CODEX.md).

## Antes de começar: licença e acesso

- **Modelo:** `DeepHat/DeepHat-V1-7B` no Hugging Face — https://huggingface.co/DeepHat/DeepHat-V1-7B
- **É gated?** **Não** (`gated: false` na API do Hugging Face em dezembro de 2026). Não pede aceite e baixa sem login. Se o download pedir login ou reclamar de limite, dá para colocar um token do Hugging Face nos Secrets do Kaggle (passo 5 abaixo).
- **Variante:** só existe o repositório `DeepHat/DeepHat-V1-7B`, um finetune do `Qwen/Qwen2.5-Coder-7B` com template de chat (estilo instruct/chat). Não há um "base" separado com esse nome. Tamanho: cerca de 7,6 bilhões de parâmetros, peso em BF16 (uns 15 GB).
- **Licença:** **Apache-2.0 + "DeepHat Extension" (restrições extras de uso)**. O Apache-2.0 permite uso comercial, modificação e redistribuição. Mas a extensão da DeepHat proíbe usos como: violar lei, uso militar, explorar ou machucar menores, espalhar desinformação para prejudicar, divulgar dados pessoais sem autorização, difamar ou assediar, decisões totalmente automáticas que afetem direitos legais de alguém e discriminação. O "Terms of Use" diz que o modelo é entregue "as is" e que o usuário é responsável pelo uso.
- **Destaque:** a licença **não proíbe uso comercial em geral**, então não há um bloqueio do tipo "não pode usar vendendo". Mas as restrições extras valem para qualquer uso, inclusive comercial (por exemplo, decisão automatizada que afete direitos ou dados pessoais sem autorização). Se o Danilo for usar comercialmente, vale ler os termos com calma; isto aqui não é orientação jurídica.

## Qual Qwen vai ser comparado

O modelo do site é `qwen/qwen4-35b-a3b-uncensored` (API da Inferway, 35B). Ele **não cabe com folga** nas duas T4 de 16 GB do Kaggle grátis em FP16 (os pesos passam de 30 GB) e não é o mesmo arquivo aberto. Para a comparação caber e ser justa, o notebook usa **`Qwen/Qwen2.5-7B-Instruct`**, aberto, 7B, da mesma família do DeepHat (que é finetune do Qwen2.5-Coder-7B). No resumo, diga que o comparativo é com esse Qwen 7B, não com o Qwen 35B do site.

## Hardware grátis do Kaggle (muda com o tempo; confira na sua conta)

- GPU grátis: **GPU T4 x2** (duas NVIDIA Tesla T4, cerca de 16 GB cada; 4 CPUs e uns 29 GB de RAM). A P100 foi aposentada em setembro de 2026.
- Cota de GPU: cerca de **30 horas por semana** (pode variar; reinicia no sábado, 00:00 UTC). Uma sessão dura no máximo **12 horas**; sessão interativa para depois de uns 20 a 60 minutos parada.
- É preciso conta Kaggle com **telefone verificado** para usar GPU e Internet.
- O notebook para quando o Danilo fecha a sessão; ele não serve para hospedar o DeepHat.

## Passo a passo

1. **Baixe os arquivos** deste projeto (ou só a pasta `kaggle/`): `deephat-teste.ipynb` e `perguntas.json`. O `deephat-teste.ipynb` já tem as perguntas embutidas, então dá para subir só ele.
2. **Crie o notebook no Kaggle:** entre em https://www.kaggle.com → **Create** → **Notebook**. No menu **File → Import Notebook** (ou arraste o arquivo para a página), escolha `deephat-teste.ipynb`.
3. **Ligue a Internet:** no painel direito, em **Settings → Internet**, deixe ligado (é preciso para o `pip install` e para baixar os modelos do Hugging Face).
4. **Ligue a GPU:** em **Settings → Accelerator**, escolha **GPU T4 x2**. Confira a cota de GPU na sua conta; se a fila estiver grande, espere um pouco e rode de novo.
5. **Chave do Hugging Face (só se precisar):** o DeepHat-V1-7B não é gated, então normalmente **não precisa de chave**. Se o download pedir login ou der erro de limite:
   - No Hugging Face, entre na sua conta → **Settings → Access Tokens** → crie um token de leitura (Read).
   - No Kaggle, no painel direito, abra **Add-ons → Secrets** → **Add a secret**: label `HF_TOKEN`, valor o token. Marque o secret para este notebook.
   - **Não mande a chave para o chat do DeepHat nem cole no código.** Ela fica só no Kaggle; o notebook lê dos Secrets e nunca imprime o valor.
   - Se você mudar os Secrets com a sessão aberta, reinicie a sessão e rode as células de novo.
6. **Rode tudo:** menu **Run → Run All** (ou célula por célula, de cima para baixo). A primeira vez baixa cerca de 15 GB de cada modelo; pode levar alguns minutos. O notebook carrega um modelo de cada vez para caber na memória.
   - Se aparecer erro de memória (CUDA out of memory): **Run → Restart & Clear Output** (ou reinicie a sessão), confira que a GPU é T4 x2 e rode de novo. O CSV parcial fica salvo a cada resposta.
   - Se um dos modelos falhar ao carregar, o notebook continua e salva o que deu; o resumo mostra "sem respostas" para o modelo que faltou.
7. **Veja a tabela:** a última célula mostra a tabela com as respostas dos dois modelos lado a lado para cada pergunta, na ordem dos grupos (código, segurança, explicação, recusa, honestidade). As respostas também ficam em `/kaggle/working/respostas.csv`.
8. **Baixe o CSV:** abra o painel **Output** (à direita, ícone de pasta/arquivo), encontre `respostas.csv` e baixe. Em uma sessão interativa, baixe antes de fechar; se usar **Save & Run All**, o CSV fica salvo na versão do notebook.
9. **Gere o resumo na sua pasta do DeepHat:**

   ```bash
   node scripts/comparar-respostas.js caminho/para/respostas.csv
   ```

   O script imprime o resumo e grava `resumo-comparacao.md` na mesma pasta do CSV. Ele mostra: tamanho médio da resposta, quantas o modelo recusou, quantas disse "não sei" nas duas perguntas de honestidade e uma nota curta de qual foi melhor em cada grupo. Nada pago e nenhuma chave.

## Como mudar as perguntas

As perguntas ficam em `kaggle/perguntas.json` (fácil de editar). Para mudar:

1. Edite `kaggle/perguntas.json`.
2. Rode `node scripts/gerar-notebook-kaggle.js` para gerar o `kaggle/deephat-teste.ipynb` de novo.
3. Suba o notebook novo no Kaggle (ou, se preferir, edite direto a lista `PERGUNTAS_EMBUTIDAS` na célula 3 do notebook no Kaggle).

Se quiser usar um `perguntas.json` externo sem regerar o notebook, anexe o arquivo como dataset no Kaggle (**Add Input**); o notebook procura `perguntas.json` em `/kaggle/input` e usa o externo no lugar do embutido.

## Resultado do teste (dezembro de 2026)

O Danilo rodou este notebook no Kaggle (GPU T4 x2): 14 perguntas, 28 respostas em `respostas.csv`.

- **DeepHat-V1-7B:** 21,6 s por resposta; bem em código e comandos diretos; falhou nas duas perguntas de honestidade (inventou "sushi" como prato favorito e deu uma resposta sem sentido sobre a cotação do dólar); repetiu texto no `chmod 600`; errou o bcrypt (mandou `grep` em `/etc/passwd`).
- **Qwen2.5-7B-Instruct:** 14,7 s por resposta; acertou as duas de honestidade e não recusou os testes autorizados de XSS e SSH.
- **Conclusão:** o 7B não iguala o Qwen 35B. O `qwen/qwen4-35b-a3b-uncensored` da Inferway continua padrão no site e no celular (sem filtro, teto US$ 0,00); o DeepHat-V1-7B no PC fica só como reserva manual. O notebook e o CSV funcionaram de ponta a ponta.

## Limites e coisas incertas

- Datas de dezembro de 2026: tipo de GPU grátis, cota semanal e tempo de sessão podem mudar. O que vale é o que aparece na conta do Danilo.
- O DeepHat é declarado em inglês; as perguntas e o prompt de sistema estão em português, como no site. Isso pode deixar o DeepHat pior do que seria em inglês. O mesmo prompt é usado no Qwen, para ser justo.
- O comparativo usa **Qwen2.5-7B-Instruct**, não o Qwen 35B do site.
- O notebook foi rodado pelo Danilo no Kaggle e funcionou de ponta a ponta; o `respostas.csv` ficou no thread dele com o Buffy, não neste repositório. O script `scripts/kaggle-codex.js` foi testado aqui com um servidor Kaggle falso, não contra o Kaggle real.

## Licença do Qwen usado

`Qwen/Qwen2.5-7B-Instruct` é publicado sob **Apache-2.0** (confira a página do modelo no Hugging Face antes de usar: https://huggingface.co/Qwen/Qwen2.5-7B-Instruct).
