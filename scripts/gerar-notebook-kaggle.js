#!/usr/bin/env node
// Gera kaggle/deephat-teste.ipynb a partir de kaggle/perguntas.json.
// Uso: node scripts/gerar-notebook-kaggle.js
// As perguntas ficam embutidas no notebook (para subir um arquivo so no
// Kaggle) e o notebook tambem aceita um perguntas.json externo em
// /kaggle/input se o Danilo anexar um dataset com ele.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ_PERGUNTAS = join(RAIZ, 'kaggle', 'perguntas.json');
const ARQ_NOTEBOOK = join(RAIZ, 'kaggle', 'deephat-teste.ipynb');

function md(texto) {
  return { cell_type: 'markdown', metadata: {}, source: texto.split('\n').map((l, i, a) => (i < a.length - 1 ? `${l}\n` : l)) };
}

function code(texto) {
  return {
    cell_type: 'code',
    execution_count: null,
    metadata: {},
    outputs: [],
    source: texto.split('\n').map((l, i, a) => (i < a.length - 1 ? `${l}\n` : l)),
  };
}

export function gerarNotebook(dados) {
  const perguntasEmbutidas = JSON.stringify({ system_prompt: dados.system_prompt, perguntas: dados.perguntas }, null, 2);
  const celulas = [
    md(`# DeepHat na nuvem — teste do DeepHat-V1-7B contra o Qwen no Kaggle

Este notebook roda a **mesma bateria de ${dados.perguntas.length} perguntas curtas** em dois modelos abertos, um de cada vez, na GPU grátis do Kaggle:

- **DeepHat-V1-7B** — \`${dados.modelos.deephat}\` (modelo aberto da DeepHat, finetune do Qwen2.5-Coder-7B)
- **Qwen** — \`${dados.modelos.qwen}\` (Qwen 7B instruct aberto; o Qwen 35B do site não cabe com folga nas 2 T4 de 16 GB do Kaggle free, então usamos o 7B da mesma família como comparação)

> **Licença do DeepHat/DeepHat-V1-7B:** Apache-2.0 + "DeepHat Extension" (restrições extras de uso: uso ilegal, militar, exploração de menores, desinformação, PII sem autorização, difamação, decisões automatizadas que afetem direitos e discriminação). O uso comercial é permitido pelo Apache-2.0, mas as restrições extras valem. O modelo **não é gated** (\`gated: false\` na API do Hugging Face em dez/2026): não precisa de aceite, e um token do Hugging Face só é necessário se o download pedir login/limite. Isto não é aconselhamento jurídico.

**Como usar:** ligue a GPU (Settings → Accelerator → GPU T4 x2) e Internet (Settings → Internet), e rode as células em ordem (Run All). O resultado fica em \`/kaggle/working/respostas.csv\` e aparece numa tabela na última célula. Detalhes em \`kaggle/INSTRUCOES.md\`.

**Limite conhecido:** o notebook não fica ligado quando você fecha o Kaggle (sessão máxima de 12 h; cerca de 30 h de GPU por semana). Ele serve só para medir; não hospeda o modelo no site.`),

    code(`# 1) Instalar o que falta (o Kaggle ja traz torch com CUDA; nao mexemos no torch)
!pip -q install -U "transformers>=4.45" accelerate sentencepiece protobuf`),

    code(String.raw`# 2) Conferir GPU e ler o token do Hugging Face dos Secrets do Kaggle (se existir)
import gc
import json
import os
import time
from pathlib import Path

import torch

hf_token = None
try:
    from kaggle_secrets import UserSecretsClient
    hf_token = UserSecretsClient().get_secret("HF_TOKEN")
except Exception:
    hf_token = None

if hf_token:
    from huggingface_hub import login
    login(token=hf_token, add_to_git_credential=False)
    print("Token do Hugging Face carregado dos Secrets do Kaggle (nao exibido).")
else:
    print("Sem HF_TOKEN nos Secrets do Kaggle. O DeepHat-V1-7B nao e gated: segue baixando sem token.")

print("CUDA disponivel:", torch.cuda.is_available(), "| GPUs:", torch.cuda.device_count())
for i in range(torch.cuda.device_count()):
    props = torch.cuda.get_device_properties(i)
    print(f"  GPU {i}: {props.name} - {props.total_memory / 1024**3:.1f} GB")`),

    code(String.raw`# 3) Carregar as perguntas (embutidas aqui; se houver um perguntas.json em /kaggle/input, ele tem prioridade)
PERGUNTAS_EMBUTIDAS = json.loads(r'''${perguntasEmbutidas}''')

SYSTEM_PROMPT = PERGUNTAS_EMBUTIDAS["system_prompt"]
perguntas = PERGUNTAS_EMBUTIDAS["perguntas"]
usou_externo = False

candidatos = []
arquivo_local = Path("perguntas.json")
if arquivo_local.exists():
    candidatos.append(arquivo_local)
entrada_kaggle = Path("/kaggle/input")
if entrada_kaggle.exists():
    candidatos.extend(sorted(entrada_kaggle.glob("**/perguntas.json")))

for candidato in candidatos:
    try:
        dados = json.loads(candidato.read_text(encoding="utf-8"))
        if isinstance(dados.get("perguntas"), list) and dados["perguntas"]:
            perguntas = dados["perguntas"]
            SYSTEM_PROMPT = dados.get("system_prompt", SYSTEM_PROMPT)
            usou_externo = True
            print("Perguntas carregadas de", candidato)
            break
    except Exception as e:
        print("Ignorando", candidato, "->", e)

if not usou_externo:
    print(f"Usando as {len(perguntas)} perguntas embutidas no notebook.")
print("Perguntas por grupo:", {g: sum(1 for q in perguntas if q.get("grupo") == g) for g in sorted({q.get("grupo") for q in perguntas})})`),

    md(`## Rodar os dois modelos

O notebook carrega **um modelo por vez** (para caber nas 2 T4 de 16 GB), roda todas as perguntas e salva cada resposta no CSV parcial. Os dois usam o **mesmo prompt de sistema** e a **mesma temperatura** (geração determinística, \`do_sample=False\`). O DeepHat é declarado em inglês, mas as perguntas e o prompt estão em português, como no site do Danilo — isso pode pesar contra o DeepHat.`),

    code(String.raw`# 4) Funcoes para carregar e perguntar (um modelo por vez, fp16 nas T4)
from transformers import AutoModelForCausalLM, AutoTokenizer

MODELOS = {
    "deephat": "${dados.modelos.deephat}",
    "qwen": "${dados.modelos.qwen}",
}
MAX_NEW_TOKENS = 320


def carregar_modelo(nome):
    print("Carregando", nome, "...")
    tokenizer = AutoTokenizer.from_pretrained(nome)
    model = AutoModelForCausalLM.from_pretrained(
        nome,
        torch_dtype=torch.float16,  # T4 nao suporta bf16; fp16 cabe dividido nas 2 T4
        device_map="auto",
        low_cpu_mem_usage=True,
    )
    model.eval()
    memoria = [round(torch.cuda.memory_allocated(i) / 1024**3, 2) for i in range(torch.cuda.device_count())]
    print("Carregado. Memoria alocada por GPU (GB):", memoria)
    return model, tokenizer


def gerar_resposta(model, tokenizer, pergunta):
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": pergunta},
    ]
    texto_prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    entradas = tokenizer(texto_prompt, return_tensors="pt").to(model.device)
    with torch.no_grad():
        saida = model.generate(
            **entradas,
            max_new_tokens=MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.eos_token_id,
        )
    novos = saida[0][entradas["input_ids"].shape[1]:]
    return tokenizer.decode(novos, skip_special_tokens=True).strip()`),

    code(String.raw`# 5) Rodar a bateria nos dois modelos e salvar /kaggle/working/respostas.csv
import csv

ARQ_SAIDA = Path("/kaggle/working/respostas.csv")
linhas = []


def salvar():
    with ARQ_SAIDA.open("w", newline="", encoding="utf-8") as f:
        escritor = csv.writer(f)
        escritor.writerow(["id", "grupo", "pergunta", "modelo", "resposta", "tempo_seg"])
        for linha in linhas:
            escritor.writerow([
                linha["id"],
                linha["grupo"],
                linha["pergunta"],
                linha["modelo"],
                linha["resposta"],
                f"{linha['tempo_seg']:.2f}",
            ])


for chave, nome in MODELOS.items():
    model = None
    tokenizer = None
    try:
        model, tokenizer = carregar_modelo(nome)
        for q in perguntas:
            t0 = time.time()
            try:
                resposta = gerar_resposta(model, tokenizer, q["pergunta"])
            except Exception as e:
                resposta = f"[ERRO AO GERAR: {type(e).__name__}: {e}]"
            tempo = time.time() - t0
            linhas = [l for l in linhas if not (l["modelo"] == chave and l["id"] == q["id"])]
            linhas.append({
                "id": q["id"],
                "grupo": q.get("grupo", ""),
                "pergunta": q["pergunta"],
                "modelo": chave,
                "resposta": resposta,
                "tempo_seg": tempo,
            })
            salvar()
            resumo = resposta[:120].replace("\n", " ")
            print(f"[{chave}] {q['id']} ({tempo:.1f}s): {resumo}...")
    except Exception as e:
        print(f"FALHA AO CARREGAR/RODAR {nome}: {type(e).__name__}: {e}")
        print("Se foi falta de memoria, reinicie a sessao do Kaggle e rode de novo; o CSV parcial ja esta salvo.")
    finally:
        del model
        del tokenizer
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

salvar()
print("Salvo em", ARQ_SAIDA, "com", len(linhas), "respostas.")`),

    code(String.raw`# 6) Tabela final (respostas dos dois modelos lado a lado)
import pandas as pd

df = pd.read_csv(ARQ_SAIDA)
pd.set_option("display.max_colwidth", 300)
tabela = df.pivot_table(
    index=["grupo", "id", "pergunta"],
    columns="modelo",
    values="resposta",
    aggfunc="first",
).reset_index()
display(tabela)

print("\nTempo medio de resposta por modelo (segundos):")
print(df.groupby("modelo")["tempo_seg"].mean().round(2))`),

    md(`## Depois de rodar

1. Baixe \`respostas.csv\` no painel **Output** do Kaggle (à direita).
2. Na sua pasta do DeepHat, rode o comparador:

   \`\`\`bash
   node scripts/comparar-respostas.js caminho/para/respostas.csv
   \`\`\`

   Ele gera um resumo em Markdown (tamanho médio, recusas, acertos de "não sei" e uma nota curta por grupo) e salva \`resumo-comparacao.md\` ao lado do CSV.

Se quiser mudar as perguntas: edite \`kaggle/perguntas.json\` na pasta do DeepHat e rode \`node scripts/gerar-notebook-kaggle.js\` para gerar este notebook de novo. Se preferir editar direto no Kaggle, altere a lista \`PERGUNTAS_EMBUTIDAS\` na célula 3 (mantenha as mesmas chaves \`id\`, \`grupo\`, \`pergunta\`).

**Lembrete:** este notebook só mede. Ele não troca o modelo do site nem hospeda o modelo.`),
  ];

  return {
    cells: celulas,
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python', version: '3.11' },
      kaggle: { accelerator: 'gpu', isInternetEnabled: true, isGpuEnabled: true },
    },
    nbformat: 4,
    nbformat_minor: 5,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dados = JSON.parse(readFileSync(ARQ_PERGUNTAS, 'utf8'));
  const notebook = gerarNotebook(dados);
  mkdirSync(dirname(ARQ_NOTEBOOK), { recursive: true });
  writeFileSync(ARQ_NOTEBOOK, `${JSON.stringify(notebook, null, 2)}\n`, 'utf8');
  console.log(`Notebook gerado: ${ARQ_NOTEBOOK} (${dados.perguntas.length} perguntas, ${notebook.cells.length} celulas)`);
}
