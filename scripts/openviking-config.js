#!/usr/bin/env node
// Gera o arquivo ov.conf do OpenViking usando os MESMOS provedores grátis do
// DeepHat (Inferway, Groq, OpenRouter, Malibu) ou um modelo local (Ollama).
//
// Segurança: nenhuma chave vai para o arquivo. O ov.conf guarda só o NOME da
// variável de ambiente (ex.: "${LLM_API_KEY}") e o OpenViking lê o valor do
// ambiente quando sobe. O OpenViking é ferramenta separada (AGPLv3): nada do
// código dele é copiado aqui.
//
// Uso:
//   npm run openviking:config
//   npm run openviking:config -- --out openviking/ov.conf
//
// Variáveis principais (todas opcionais):
//   OPENVIKING_VLM_PROVIDER = inferway | groq | openrouter | malibu | gemini | ollama | custom
//   OPENVIKING_VLM_MODEL    = sobrescreve o modelo do VLM
//   OPENVIKING_VLM_BASE_URL = sobrescreve o endereço do VLM (ou do Ollama)
//   OPENVIKING_VLM_KEY_ENV  = nome da variável de ambiente com a chave
//                             (padrão do provedor; ex.: LLM_API_KEY, GROQ_API_KEY)
//   OPENVIKING_EMBEDDING    = local (padrão, grátis, sem chave) | ollama | openai
//   OPENVIKING_HOST, OPENVIKING_PORT, OPENVIKING_WORKSPACE
//   OPENVIKING_ROOT_API_KEY = se definida, gera server.root_api_key="${OPENVIKING_ROOT_API_KEY}"

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROVEDORES_VLM = {
  inferway: {
    provider: 'openai',
    baseUrl: 'https://api.inferway.ai/v1',
    modelo: 'qwen/qwen4-35b-a3b-uncensored',
    chaveEnv: 'LLM_API_KEY',
    baseEnv: 'LLM_BASE_URL',
    modeloEnv: 'LLM_MODEL',
  },
  groq: {
    provider: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelo: 'openai/gpt-oss-120b',
    chaveEnv: 'GROQ_API_KEY',
    baseEnv: 'GROQ_BASE_URL',
    modeloEnv: 'GROQ_MODEL',
  },
  openrouter: {
    provider: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelo: 'openrouter/free',
    chaveEnv: 'OPENROUTER_API_KEY',
    baseEnv: 'OPENROUTER_BASE_URL',
    modeloEnv: 'OPENROUTER_MODEL',
  },
  malibu: {
    provider: 'openai',
    baseUrl: 'https://api.malibu.tech/v1',
    modelo: 'glm-5.3-flash-uncensored',
    chaveEnv: 'MALIBU_API_KEY',
    baseEnv: 'MALIBU_BASE_URL',
    modeloEnv: 'MALIBU_MODEL',
  },
  gemini: {
    provider: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelo: 'gemini-3.8-flash',
    chaveEnv: 'LLM_API_KEY',
    baseEnv: '',
    modeloEnv: 'LLM_MODEL',
  },
  ollama: {
    provider: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelo: 'qwen2.5:7b',
    chaveEnv: '',
    baseEnv: 'OPENVIKING_VLM_BASE_URL',
    modeloEnv: 'OPENVIKING_VLM_MODEL',
  },
  custom: {
    provider: 'openai',
    baseUrl: '',
    modelo: '',
    chaveEnv: 'OPENVIKING_VLM_API_KEY',
    baseEnv: 'OPENVIKING_VLM_BASE_URL',
    modeloEnv: 'OPENVIKING_VLM_MODEL',
  },
};

function provedorPadrao(env) {
  const escolhido = String(env.OPENVIKING_VLM_PROVIDER || '').trim().toLowerCase();
  if (escolhido) {
    if (!PROVEDORES_VLM[escolhido]) {
      throw new Error(
        `OPENVIKING_VLM_PROVIDER inválido: "${escolhido}". Use ${Object.keys(PROVEDORES_VLM).join(', ')}.`,
      );
    }
    return escolhido;
  }
  const llm = String(env.LLM_PROVIDER || '').trim().toLowerCase();
  if (llm === 'groq') return 'groq';
  if (llm === 'openrouter') return 'openrouter';
  if (llm === 'gemini') return 'gemini';
  if (llm === 'custom') {
    const base = String(env.LLM_BASE_URL || '').toLowerCase();
    if (/malibu/i.test(base)) return 'malibu';
    if (/inferway/i.test(base)) return 'inferway';
    return 'custom';
  }
  return 'inferway';
}

function segredoSemprePorReferencia(valor) {
  // Garante que um valor de chave nunca é escrito no arquivo.
  const texto = String(valor ?? '');
  if (!/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(texto)) {
    throw new Error('A chave da API precisa ser uma referência de ambiente, no formato ${NOME_DA_VARIAVEL}.');
  }
  return texto;
}

export function gerarConfigOpenViking(env = process.env) {
  const nomeProvedor = provedorPadrao(env);
  const def = PROVEDORES_VLM[nomeProvedor];
  const baseUrl = String(env.OPENVIKING_VLM_BASE_URL || env[def.baseEnv] || def.baseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  const modelo = String(env.OPENVIKING_VLM_MODEL || env[def.modeloEnv] || def.modelo || '').trim();
  if (!modelo) throw new Error('Informe OPENVIKING_VLM_MODEL para o provedor de VLM escolhido.');
  if (!baseUrl) throw new Error('Informe OPENVIKING_VLM_BASE_URL para o provedor de VLM escolhido.');

  const vlm = { provider: def.provider, model: modelo, api_base: baseUrl };
  const nomeVarChave = String(env.OPENVIKING_VLM_KEY_ENV || '').trim() || def.chaveEnv;
  if (nomeVarChave) {
    vlm.api_key = segredoSemprePorReferencia(`\${${nomeVarChave}}`);
  } else {
    // Ollama local não pede chave de verdade; o OpenViking exige um texto.
    vlm.api_key = 'ollama';
  }

  const host = String(env.OPENVIKING_HOST || '127.0.0.1').trim() || '127.0.0.1';
  const porta = Number(env.OPENVIKING_PORT || 1933);
  const workspace = path.resolve(String(env.OPENVIKING_WORKSPACE || './openviking/data'));

  const config = {
    service_name: 'openviking-server',
    storage: {
      workspace,
      agfs: { backend: 'local' },
      vectordb: { name: 'context', backend: 'local' },
    },
    server: { host, port: Number.isFinite(porta) && porta > 0 ? porta : 1933 },
    vlm,
  };

  if (env.OPENVIKING_ROOT_API_KEY) {
    config.server.root_api_key = '${OPENVIKING_ROOT_API_KEY}';
  }

  // Embedding: por padrão o OpenViking usa o modelo local embutido
  // (bge-small-zh-v1.5-f16), que não precisa de chave nem de serviço pago.
  const embedding = String(env.OPENVIKING_EMBEDDING || 'local').trim().toLowerCase();
  if (embedding === 'ollama') {
    config.embedding = {
      dense: {
        provider: 'ollama',
        model: String(env.OPENVIKING_EMBEDDING_MODEL || 'nomic-embed-text').trim(),
        api_base: String(env.OPENVIKING_EMBEDDING_BASE_URL || 'http://127.0.0.1:11434/v1').trim().replace(/\/+$/, ''),
      },
    };
  } else if (embedding === 'openai' || embedding === 'api') {
    const dim = Number(env.OPENVIKING_EMBEDDING_DIMENSION || 1536);
    config.embedding = {
      dense: {
        provider: 'openai',
        model: String(env.OPENVIKING_EMBEDDING_MODEL || 'text-embedding-3-small').trim(),
        api_base: String(env.OPENVIKING_EMBEDDING_BASE_URL || '').trim().replace(/\/+$/, ''),
        api_key: segredoSemprePorReferencia('${OPENVIKING_EMBEDDING_API_KEY}'),
        dimension: Number.isFinite(dim) && dim > 0 ? Math.floor(dim) : 1536,
      },
    };
    if (!config.embedding.dense.api_base) {
      throw new Error('Com OPENVIKING_EMBEDDING=openai, defina OPENVIKING_EMBEDDING_BASE_URL.');
    }
  } else if (embedding !== 'local') {
    throw new Error(`OPENVIKING_EMBEDDING inválido: "${embedding}". Use local, ollama ou openai.`);
  }

  return config;
}

export function serializarConfigOpenViking(env = process.env) {
  return `${JSON.stringify(gerarConfigOpenViking(env), null, 2)}\n`;
}

async function principal() {
  const args = process.argv.slice(2);
  let saida = 'openviking/ov.conf';
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--out' || args[i] === '-o') && args[i + 1]) {
      saida = args[i + 1];
      i++;
    }
  }
  const texto = serializarConfigOpenViking(process.env);
  const destino = path.resolve(saida);
  await mkdir(path.dirname(destino), { recursive: true });
  await writeFile(destino, texto, 'utf8');
  console.log(`Configuração do OpenViking gravada em: ${destino}`);
  console.log('O arquivo NÃO contém chaves: ele só aponta para variáveis de ambiente (${NOME}).');
  console.log('Para subir o OpenViking: OPENVIKING_CONFIG_FILE=' + destino + ' openviking-server');
}

const executadoDireto =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (executadoDireto) {
  principal().catch((erro) => {
    console.error(`Erro ao gerar configuração do OpenViking: ${erro.message}`);
    process.exit(1);
  });
}
