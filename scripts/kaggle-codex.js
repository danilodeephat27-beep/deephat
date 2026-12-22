#!/usr/bin/env node
// Integração do Kaggle com o Codex (e com qualquer terminal):
// envia um notebook pela API do Kaggle, acompanha a execução e baixa a saída.
//
// O Kaggle serve para TESTES e TAREFAS PESADAS (GPU grátis por sessão), não
// para hospedar o site: a sessão dura no máximo 12 h, para quando fecha e não
// tem endereço público.
//
// Credenciais (nunca no código, nunca no repositório):
//   - KAGGLE_USERNAME + KAGGLE_KEY (modo clássico, HTTP Basic); ou
//   - KAGGLE_API_TOKEN + KAGGLE_USERNAME (token novo, Bearer); ou
//   - kaggle.json em KAGGLE_CREDENTIALS_FILE, KAGGLE_CONFIG_DIR ou
//     ~/.kaggle/kaggle.json; ou token em ~/.kaggle/access_token.
//
// Uso: node scripts/kaggle-codex.js --ajuda
//      KAGGLE_API_BASE=http://127.0.0.1:1234 (opcional; só para testes)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gerarNotebook } from './gerar-notebook-kaggle.js';
import { gerarResumoComparacao } from './comparar-respostas.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ_PERGUNTAS = join(RAIZ, 'kaggle', 'perguntas.json');
const ARQ_NOTEBOOK = join(RAIZ, 'kaggle', 'deephat-teste.ipynb');
const API_PADRAO = 'https://api.kaggle.com';
const SERVICO = '/v1/kernels.KernelsApiService';
const STATUS_NOMES = ['QUEUED', 'RUNNING', 'COMPLETE', 'ERROR', 'CANCEL_REQUESTED', 'CANCEL_ACKNOWLEDGED', 'NEW_SCRIPT'];
const USER_AGENT = 'DeepHat-Kaggle-Codex/1.0';
const INTERVALO_PADRAO_MS = 20_000;
const LIMITE_PADRAO_MS = 7_200_000;
const SESSION_TIMEOUT_PADRAO_S = 43_200;

const FLAGS_COM_VALOR = new Set(['slug', 'titulo', 'arquivo', 'saida', 'intervalo', 'limite', 'filtro', 'versao', 'accelerator', 'base', 'timeout-sessao']);
const FLAGS_BOOLEANAS = new Set(['publico', 'sem-gpu', 'sem-internet', 'sem-rodar', 'esperar', 'sem-esperar', 'sem-comparar', 'ajuda', 'json']);

// ------------------------------------------------------------------ utilidades

export function slugificar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function normalizarStatus(valor) {
  if (typeof valor === 'number' && Number.isInteger(valor)) return STATUS_NOMES[valor] || String(valor);
  return String(valor ?? '').trim().toUpperCase().replace(/\s+/g, '_');
}

export function rotuloVersao(versao) {
  const v = String(versao ?? '').trim();
  if (!v) return '';
  return /^\d+$/.test(v) ? `v${v}` : v;
}

function sanitizar(texto, credenciais) {
  let t = String(texto ?? '');
  if (!credenciais) return t;
  const segredos = [];
  if (credenciais.chave) segredos.push(credenciais.chave);
  if (credenciais.token) segredos.push(credenciais.token);
  if (credenciais.usuario && credenciais.chave) {
    segredos.push(Buffer.from(`${credenciais.usuario}:${credenciais.chave}`).toString('base64'));
  }
  for (const s of segredos) {
    if (s && s.length >= 4) t = t.split(s).join('[segredo]');
  }
  return t;
}

function mensagemErroApi(dados, textoPuro) {
  const bruto = dados?.error?.message ?? dados?.message ?? (typeof dados?.error === 'string' ? dados.error : '') ?? '';
  const msg = String(bruto || textoPuro || '').replace(/\s+/g, ' ').trim();
  return msg.slice(0, 400);
}

// ---------------------------------------------------------------- credenciais

export function carregarCredenciais(env = process.env, { home = homedir(), existe = existsSync, ler = readFileSync } = {}) {
  const usuarioEnv = String(env.KAGGLE_USERNAME || '').trim();
  const chaveEnv = String(env.KAGGLE_KEY || '').trim();
  const tokenEnv = String(env.KAGGLE_API_TOKEN || '').trim();

  function conferirUsuario(credenciais) {
    if (!credenciais.usuario) {
      throw new Error(
        `Encontrei o token do Kaggle (${credenciais.origem}), mas falta o nome de usuário. Defina KAGGLE_USERNAME (ou use um kaggle.json com "username" e "key").`,
      );
    }
    return credenciais;
  }

  if (usuarioEnv && chaveEnv) {
    return { tipo: 'basic', usuario: usuarioEnv, chave: chaveEnv, origem: 'variáveis KAGGLE_USERNAME e KAGGLE_KEY' };
  }
  if (tokenEnv) {
    return conferirUsuario({ tipo: 'token', usuario: usuarioEnv, token: tokenEnv, origem: 'variável KAGGLE_API_TOKEN' });
  }

  function lerArquivo(caminho, obrigatorio = false) {
    if (!existe(caminho)) {
      if (obrigatorio) throw new Error(`Arquivo de credenciais do Kaggle não encontrado: ${caminho}`);
      return null;
    }
    let conteudo;
    try {
      conteudo = String(ler(caminho, 'utf8')).trim();
    } catch {
      throw new Error(`Não consegui ler o arquivo de credenciais do Kaggle: ${caminho}`);
    }
    if (!conteudo) return null;
    if (conteudo.startsWith('{')) {
      let dados;
      try {
        dados = JSON.parse(conteudo);
      } catch {
        throw new Error(`O arquivo ${caminho} não é um JSON válido de credenciais do Kaggle.`);
      }
      const usuario = String(dados.username || dados.userName || '').trim() || usuarioEnv;
      const chave = String(dados.key || dados.api_key || dados.apiKey || '').trim();
      const token = String(dados.token || dados.api_token || dados.access_token || '').trim();
      if (usuario && chave) return { tipo: 'basic', usuario, chave, origem: caminho };
      if (usuario && token) return { tipo: 'token', usuario, token, origem: caminho };
      if (token) return { tipo: 'token', usuario, token, origem: caminho };
      throw new Error(`O arquivo ${caminho} não tem "username" e "key" (nem um token) do Kaggle.`);
    }
    // Arquivo de texto puro com o token (ex.: ~/.kaggle/access_token).
    return { tipo: 'token', usuario: usuarioEnv, token: conteudo, origem: caminho };
  }

  const arquivoExplicitado = String(env.KAGGLE_CREDENTIALS_FILE || '').trim();
  if (arquivoExplicitado) {
    const c = lerArquivo(resolve(arquivoExplicitado), true);
    if (!c) throw new Error(`O arquivo de credenciais do Kaggle está vazio: ${arquivoExplicitado}`);
    return conferirUsuario(c);
  }

  const candidatos = [];
  const configDir = String(env.KAGGLE_CONFIG_DIR || '').trim();
  if (configDir) candidatos.push(join(resolve(configDir), 'kaggle.json'));
  candidatos.push(join(home, '.kaggle', 'kaggle.json'));
  candidatos.push(join(home, '.kaggle', 'access_token'));
  candidatos.push(join(home, '.kaggle', 'access_token.txt'));

  const vistos = new Set();
  for (const caminho of candidatos) {
    if (vistos.has(caminho)) continue;
    vistos.add(caminho);
    const c = lerArquivo(caminho);
    if (c) return conferirUsuario(c);
  }

  throw new Error(
    'Sem credenciais do Kaggle. Crie o token em https://www.kaggle.com/settings (API → Create New Token) e salve como secret/variável segura: KAGGLE_USERNAME + KAGGLE_KEY (kaggle.json clássico), KAGGLE_API_TOKEN + KAGGLE_USERNAME (token novo), ou aponte KAGGLE_CREDENTIALS_FILE para o kaggle.json fora do repositório. Nunca coloque a chave no código nem no Git.',
  );
}

// -------------------------------------------------------------------- cliente

async function fetchComTimeout(url, opcoes, fetchImpl, timeoutMs) {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...opcoes, signal: controle.signal });
  } catch (erro) {
    if (erro?.name === 'AbortError') throw new Error(`A API do Kaggle demorou demais para responder (${Math.round(timeoutMs / 1000)} s). Tente de novo.`);
    throw new Error('Não consegui falar com a API do Kaggle. Verifique a conexão com a internet.');
  } finally {
    clearTimeout(timer);
  }
}

export function criarClienteKaggle({ credenciais, baseUrl = process.env.KAGGLE_API_BASE || API_PADRAO, fetchImpl = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  if (!credenciais) throw new Error('Credenciais do Kaggle ausentes.');
  const base = String(baseUrl || API_PADRAO).replace(/\/+$/, '');

  function cabecalhoAutorizacao() {
    if (credenciais.tipo === 'basic') {
      const par = Buffer.from(`${credenciais.usuario}:${credenciais.chave}`).toString('base64');
      return `Basic ${par}`;
    }
    return `Bearer ${credenciais.token}`;
  }

  async function chamar(metodo, corpo) {
    const url = `${base}${SERVICO}/${metodo}`;
    let resposta;
    try {
      resposta = await fetchComTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: cabecalhoAutorizacao(),
            'User-Agent': USER_AGENT,
          },
          body: JSON.stringify(corpo ?? {}),
        },
        fetchImpl,
        timeoutMs,
      );
    } catch (erro) {
      throw new Error(sanitizar(erro.message, credenciais));
    }
    let texto = '';
    try {
      texto = await resposta.text();
    } catch {
      texto = '';
    }
    let dados = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = null;
      }
    }
    if (!resposta.ok) {
      const detalhe = sanitizar(mensagemErroApi(dados, texto), credenciais);
      let dica = '';
      if (resposta.status === 401) {
        dica = ' Confira as credenciais do Kaggle (token expirado ou errado?). Gere de novo em https://www.kaggle.com/settings.';
      } else if (resposta.status === 403) {
        dica = ' A conta precisa de telefone verificado para GPU/Internet, ou o token não tem permissão de kernels.';
      } else if (resposta.status === 404) {
        dica = ' Confira o slug do kernel (usuario/nome).';
      } else if (resposta.status === 429) {
        dica = ' Limite do Kaggle atingido; espere um pouco e tente de novo.';
      }
      throw new Error(`API do Kaggle respondeu HTTP ${resposta.status}: ${detalhe || 'sem detalhe'}.${dica}`);
    }
    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
      throw new Error('A API do Kaggle devolveu uma resposta que não é JSON.');
    }
    return dados;
  }

  return {
    credenciais,
    baseUrl: base,
    salvarKernel: (pedido) => chamar('SaveKernel', pedido),
    status: ({ usuario, slug, versao }) => {
      const corpo = { userName: usuario, kernelSlug: slug };
      if (versao) corpo.versionLabel = rotuloVersao(versao);
      return chamar('GetKernelSessionStatus', corpo);
    },
    listarSaida: ({ usuario, slug, versao, pageToken = '', pageSize = 100 }) => {
      const corpo = { userName: usuario, kernelSlug: slug, pageSize };
      if (versao) corpo.versionLabel = rotuloVersao(versao);
      if (pageToken) corpo.pageToken = pageToken;
      return chamar('ListKernelSessionOutput', corpo);
    },
    quota: () => chamar('GetAcceleratorQuotaStatistics', {}),
  };
}

// -------------------------------------------------------------------- notebook

export function prepararNotebook({ arquivo = null, texto = null, cwd = process.cwd() } = {}) {
  let nomeArquivo = arquivo ? String(arquivo) : '';
  let bruto;
  if (texto != null) {
    bruto = String(texto);
  } else if (arquivo) {
    const caminho = resolve(cwd, arquivo);
    if (!existsSync(caminho)) throw new Error(`Arquivo do notebook não encontrado: ${caminho}`);
    nomeArquivo = caminho;
    bruto = readFileSync(caminho, 'utf8');
  } else {
    // Reaproveita o gerador do teste do DeepHat (kaggle/perguntas.json).
    const dados = JSON.parse(readFileSync(ARQ_PERGUNTAS, 'utf8'));
    bruto = JSON.stringify(gerarNotebook(dados));
    nomeArquivo = ARQ_NOTEBOOK;
  }

  if (extname(nomeArquivo).toLowerCase() === '.py') {
    if (!bruto.trim()) throw new Error('O script Python está vazio.');
    return { texto: bruto, language: 'python', kernelType: 'script', arquivo: nomeArquivo };
  }

  let notebook;
  try {
    notebook = JSON.parse(bruto);
  } catch {
    throw new Error('O arquivo enviado não é um notebook .ipynb válido (JSON inválido).');
  }
  if (!notebook || !Array.isArray(notebook.cells)) {
    throw new Error('O arquivo enviado não parece um notebook .ipynb (falta a lista "cells").');
  }
  // O servidor do Kaggle espera source como texto e sem saídas antigas.
  for (const celula of notebook.cells) {
    if (!celula || typeof celula !== 'object') continue;
    if (celula.cell_type === 'code') celula.outputs = [];
    if (Array.isArray(celula.source)) celula.source = celula.source.join('');
  }
  return { texto: JSON.stringify(notebook), language: 'python', kernelType: 'notebook', arquivo: nomeArquivo };
}

function separarSlug(slug, usuarioPadrao) {
  const s = String(slug || '').trim();
  if (!s) throw new Error('Informe o slug do kernel (--slug), por exemplo usuario/deephat-teste.');
  const partes = s.split('/');
  if (partes.length === 2 && partes[0] && partes[1]) {
    const usuario = slugificar(partes[0]);
    const nome = slugificar(partes[1]);
    if (!usuario || !nome) throw new Error(`Slug inválido: ${s}. Use usuario/nome.`);
    return { usuario, slug: nome, slugCompleto: `${usuario}/${nome}` };
  }
  if (partes.length === 1) {
    const nome = slugificar(partes[0]);
    if (!nome) throw new Error(`Slug inválido: ${s}. Use letras, números e hífens.`);
    if (!usuarioPadrao) throw new Error('Falta o usuário do Kaggle para montar o slug (defina KAGGLE_USERNAME).');
    return { usuario: usuarioPadrao, slug: nome, slugCompleto: `${usuarioPadrao}/${nome}` };
  }
  throw new Error(`Slug inválido: ${s}. Use nome ou usuario/nome.`);
}

export function montarPedidoKernel({
  usuario,
  slug,
  titulo = '',
  notebook,
  publico = false,
  gpu = true,
  internet = true,
  accelerator = '',
  semRodar = false,
  timeoutSegundos = SESSION_TIMEOUT_PADRAO_S,
} = {}) {
  if (!notebook || typeof notebook.texto !== 'string' || !notebook.texto) {
    throw new Error('Notebook vazio: nada para enviar ao Kaggle.');
  }
  const partes = separarSlug(slug || 'deephat-teste', usuario);
  const dono = partes.usuario;
  const tituloDerivado = partes.slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const tituloFinal = String(titulo || (tituloDerivado.length >= 5 ? tituloDerivado : `${tituloDerivado} job`)).trim();
  if (tituloFinal.length < 5) throw new Error('O título do kernel precisa ter pelo menos 5 caracteres.');
  if (titulo && slugificar(tituloFinal) !== partes.slug) {
    throw new Error(
      `O título "${tituloFinal}" gera o slug "${slugificar(tituloFinal)}", diferente de "${partes.slug}". Use --slug ${slugificar(tituloFinal)} ou um título que combine com o slug.`,
    );
  }

  const pedido = {
    slug: `${dono}/${partes.slug}`,
    newTitle: tituloFinal,
    text: notebook.texto,
    language: notebook.language || 'python',
    kernelType: notebook.kernelType || 'notebook',
    isPrivate: !publico,
    enableGpu: Boolean(gpu),
    enableTpu: false,
    enableInternet: Boolean(internet),
    datasetDataSources: [],
    competitionDataSources: [],
    kernelDataSources: [],
    modelDataSources: [],
    categoryIds: [],
  };
  if (accelerator) pedido.machineShape = String(accelerator).trim();
  if (semRodar) pedido.kernelExecutionType = 'QUICK_SAVE';
  const limite = Number(timeoutSegundos);
  if (Number.isFinite(limite) && limite > 0) pedido.sessionTimeoutSeconds = Math.min(43_200, Math.max(60, Math.round(limite)));

  return { pedido, usuario: dono, slug: partes.slug, slugCompleto: `${dono}/${partes.slug}`, titulo: tituloFinal };
}

// ------------------------------------------------------------------ operações

export async function enviarKernel(cliente, opcoes) {
  const montado = montarPedidoKernel(opcoes);
  const resposta = await cliente.salvarKernel(montado.pedido);
  const erro = resposta?.error;
  if (erro && String(erro).trim()) {
    throw new Error(`O Kaggle recusou o envio: ${sanitizar(String(erro), cliente.credenciais)}`);
  }
  const url = String(resposta?.url || `https://www.kaggle.com/code/${montado.slugCompleto}`);
  const versaoBruta = resposta?.versionNumber ?? resposta?.version_number ?? null;
  return {
    usuario: montado.usuario,
    slug: montado.slug,
    slugCompleto: montado.slugCompleto,
    titulo: montado.titulo,
    url,
    versao: versaoBruta === null ? null : Number(versaoBruta),
  };
}

export async function esperarKernel(
  cliente,
  {
    usuario,
    slug,
    versao = '',
    intervaloMs = INTERVALO_PADRAO_MS,
    limiteMs = LIMITE_PADRAO_MS,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    agora = Date.now,
    aoMudar = () => {},
  } = {},
) {
  const inicio = agora();
  let anterior = '';
  const passo = Math.max(0, Number(intervaloMs) || 0);
  const limite = Math.max(0, Number(limiteMs) || 0);
  for (;;) {
    const resposta = await cliente.status({ usuario, slug, versao });
    const status = normalizarStatus(resposta?.status);
    if (status !== anterior) {
      aoMudar(status, String(resposta?.failureMessage || resposta?.failure_message || ''));
      anterior = status;
    }
    if (status === 'COMPLETE') return { status, failureMessage: '' };
    if (status === 'ERROR') {
      const msg = String(resposta?.failureMessage || resposta?.failure_message || '').trim();
      throw new Error(
        `O kernel terminou com erro no Kaggle${msg ? `: ${sanitizar(msg, cliente.credenciais)}` : '.'} Veja o log em https://www.kaggle.com/code/${usuario}/${slug} e baixe a saída com "baixar".`,
      );
    }
    if (status === 'CANCEL_ACKNOWLEDGED') {
      throw new Error('O kernel foi cancelado no Kaggle.');
    }
    if (agora() - inicio >= limite) {
      throw new Error(
        `Tempo limite de espera esgotado (${Math.round(limite / 1000)} s). Último status: ${status || 'desconhecido'}. O kernel pode continuar rodando no Kaggle; use "status --slug ${usuario}/${slug} --esperar" para acompanhar ou aumente --limite.`,
      );
    }
    await sleep(passo);
  }
}

export function nomeArquivoSeguro(nome) {
  const bruto = String(nome ?? '').trim();
  if (!bruto) throw new Error('O Kaggle devolveu um arquivo de saída sem nome.');
  const normal = bruto.replace(/\\/g, '/');
  if (normal.startsWith('/') || /^[a-zA-Z]:/.test(normal) || normal.includes('\0')) {
    throw new Error(`Nome de arquivo inválido vindo do Kaggle: ${bruto}`);
  }
  const partes = normal.split('/').filter((p) => p !== '');
  if (!partes.length || partes.some((p) => p === '.' || p === '..')) {
    throw new Error(`Nome de arquivo inválido vindo do Kaggle: ${bruto}`);
  }
  return partes.join('/');
}

export async function baixarSaida(
  cliente,
  {
    usuario,
    slug,
    versao = '',
    destino = join('kaggle', 'saida'),
    filtro = '',
    fetchImpl = globalThis.fetch,
    timeoutMs = 120_000,
    log = () => {},
  } = {},
) {
  if (!destino) throw new Error('Informe a pasta de saída (--saida).');
  const destinoAbs = resolve(destino);
  mkdirSync(destinoAbs, { recursive: true });

  let regex = null;
  if (filtro) {
    try {
      regex = new RegExp(filtro);
    } catch {
      throw new Error(`Filtro inválido em --filtro (precisa ser uma expressão regular): ${filtro}`);
    }
  }

  const arquivos = [];
  let textoLog = '';
  let pageToken = '';
  let paginas = 0;
  const tokensVistos = new Set();

  for (;;) {
    const resposta = await cliente.listarSaida({ usuario, slug, versao, pageToken, pageSize: 100 });
    if (resposta?.log) textoLog += String(resposta.log);
    const lista = Array.isArray(resposta?.files) ? resposta.files : [];
    for (const item of lista) {
      const nomeOriginal = item?.fileName ?? item?.name ?? '';
      if (regex && !regex.test(String(nomeOriginal))) continue;
      const nomeRel = nomeArquivoSeguro(nomeOriginal);
      const alvo = resolve(destinoAbs, nomeRel);
      if (alvo === destinoAbs || !alvo.startsWith(destinoAbs + sep)) {
        throw new Error(`Nome de arquivo inválido vindo do Kaggle: ${nomeOriginal}`);
      }
      if (!item?.url) {
        log(`Aviso: o Kaggle não deu link para ${nomeRel}.`);
        continue;
      }
      // Link assinado do Kaggle: baixa sem mandar o cabeçalho Authorization.
      const arqResp = await fetchComTimeout(item.url, { method: 'GET' }, fetchImpl, timeoutMs);
      if (!arqResp.ok) {
        throw new Error(`Não consegui baixar ${nomeRel} (HTTP ${arqResp.status}). O link do Kaggle pode ter expirado; rode "baixar" de novo.`);
      }
      const bytes = Buffer.from(await arqResp.arrayBuffer());
      mkdirSync(dirname(alvo), { recursive: true });
      writeFileSync(alvo, bytes);
      arquivos.push({ nome: nomeRel, caminho: alvo, bytes: bytes.length });
      log(`Baixado: ${alvo} (${bytes.length} bytes)`);
    }
    paginas += 1;
    const proximo = String(resposta?.nextPageToken || resposta?.next_page_token || '');
    if (!proximo || paginas >= 50 || tokensVistos.has(proximo)) break;
    tokensVistos.add(proximo);
    pageToken = proximo;
  }

  let caminhoLog = null;
  if (textoLog.trim()) {
    caminhoLog = join(destinoAbs, `${slug}.log`);
    writeFileSync(caminhoLog, textoLog, 'utf8');
  }
  return { arquivos, log: caminhoLog, logTexto: textoLog, pasta: destinoAbs };
}

export function compararRespostas(csvPath, { saida = join(dirname(csvPath), 'resumo-comparacao.md') } = {}) {
  const entrada = readFileSync(csvPath, 'utf8');
  const { markdown } = gerarResumoComparacao(entrada, { arquivo: csvPath });
  mkdirSync(dirname(saida), { recursive: true });
  writeFileSync(saida, `${markdown}\n`, 'utf8');
  return { markdown, arquivo: saida };
}

export async function rodarJob({
  arquivo = null,
  slug = '',
  titulo = '',
  saida = join('kaggle', 'saida'),
  publico = false,
  semGpu = false,
  semInternet = false,
  accelerator = '',
  semRodar = false,
  semEsperar = false,
  semComparar = false,
  intervaloMs = INTERVALO_PADRAO_MS,
  limiteMs = LIMITE_PADRAO_MS,
  filtro = '',
  versao = '',
  timeoutSegundos = SESSION_TIMEOUT_PADRAO_S,
  credenciais = null,
  baseUrl = process.env.KAGGLE_API_BASE || API_PADRAO,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
  cwd = process.cwd(),
} = {}) {
  const creds = credenciais || carregarCredenciais();
  const cliente = criarClienteKaggle({ credenciais: creds, baseUrl, fetchImpl });
  const notebook = prepararNotebook({ arquivo, cwd });
  const slugBase = slug || (arquivo ? basename(arquivo, extname(arquivo)) : 'deephat-teste');
  const envio = await enviarKernel(cliente, {
    usuario: creds.usuario,
    slug: slugBase,
    titulo,
    notebook,
    publico,
    gpu: !semGpu,
    internet: !semInternet,
    accelerator,
    semRodar,
    timeoutSegundos,
  });
  log(`Kernel enviado: ${envio.slugCompleto}${envio.versao ? ` (versão ${envio.versao})` : ''}`);
  log(`Página no Kaggle: ${envio.url}`);
  if (semRodar) {
    log('Modo --sem-rodar: o notebook foi salvo, mas não foi executado.');
    return { envio, executou: false, arquivos: [], comparacao: null };
  }
  if (semEsperar) {
    log(`Use "status ${envio.slugCompleto} --esperar" para acompanhar e "baixar ${envio.slugCompleto}" para pegar a saída.`);
    return { envio, executou: false, arquivos: [], comparacao: null };
  }

  log(`Aguardando o Kaggle rodar (o intervalo é ${Math.round(intervaloMs / 1000)} s; limite de espera ${Math.round(limiteMs / 1000)} s)...`);
  const fim = await esperarKernel(cliente, {
    usuario: envio.usuario,
    slug: envio.slug,
    versao,
    intervaloMs,
    limiteMs,
    sleep,
    aoMudar: (status) => log(`Status do kernel: ${status}`),
  });
  log(`Kernel concluído (${fim.status}).`);

  const saidaFinal = await baixarSaida(cliente, {
    usuario: envio.usuario,
    slug: envio.slug,
    versao,
    destino: resolve(cwd, saida),
    filtro,
    fetchImpl,
    log,
  });

  let comparacao = null;
  const csv = saidaFinal.arquivos.find((a) => basename(a.nome) === 'respostas.csv');
  if (csv && !semComparar) {
    comparacao = compararRespostas(csv.caminho);
    log(`Resumo da comparação: ${comparacao.arquivo}`);
  } else if (!saidaFinal.arquivos.length) {
    log('O kernel terminou sem arquivos de saída.');
  }
  return { envio, executou: true, status: fim.status, arquivos: saidaFinal.arquivos, pasta: saidaFinal.pasta, log: saidaFinal.log, comparacao };
}

// ------------------------------------------------------------------------ CLI

function lerOpcoes(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      pos.push(a);
      continue;
    }
    let chave = a.slice(2);
    let valor = true;
    const igual = chave.indexOf('=');
    if (igual >= 0) {
      valor = chave.slice(igual + 1);
      chave = chave.slice(0, igual);
    } else if (FLAGS_COM_VALOR.has(chave)) {
      valor = argv[i + 1];
      if (valor === undefined || String(valor).startsWith('--')) throw new Error(`Falta o valor de --${chave}.`);
      i += 1;
    } else if (!FLAGS_BOOLEANAS.has(chave)) {
      throw new Error(`Opção desconhecida: --${chave}. Use --ajuda.`);
    }
    opts[chave] = valor;
  }
  return { pos, opts };
}

function numeroOpcao(opts, nome, padrao) {
  const bruto = opts[nome];
  if (bruto === undefined || bruto === true || bruto === '') return padrao;
  const n = Number(bruto);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Valor inválido para --${nome}: ${bruto}`);
  return n;
}

const AJUDA = `Integração Kaggle + Codex — envie notebook, rode com GPU grátis e baixe a saída.

Uso:
  node scripts/kaggle-codex.js teste [--slug deephat-teste] [--saida kaggle/saida] [--intervalo 20] [--limite 7200]
      Gera o notebook do teste do DeepHat (kaggle/perguntas.json), envia, espera, baixa e gera o resumo.
  node scripts/kaggle-codex.js rodar [--arquivo job.ipynb|job.py] [--slug nome] [--titulo "Título"] [--saida kaggle/saida]
      Envia um notebook/script, espera, baixa a saída e gera o resumo se vier respostas.csv.
      --publico | --sem-gpu | --sem-internet | --accelerator NvidiaTeslaT4 | --sem-rodar | --sem-esperar
      --sem-comparar | --filtro "regex" | --timeout-sessao 43200
  node scripts/kaggle-codex.js enviar [--arquivo job.ipynb] [--slug nome] [--titulo "Título"] [--publico]
      Só envia (cria/nova versão do kernel no Kaggle); não espera nem baixa.
  node scripts/kaggle-codex.js status [usuario/slug] [--esperar] [--intervalo 20] [--limite 7200] [--versao N]
      Mostra o status do kernel; com --esperar, acompanha até terminar.
  node scripts/kaggle-codex.js baixar [usuario/slug] [--saida kaggle/saida] [--filtro "regex"] [--versao N]
      Baixa os arquivos de saída (e o log) do último run.
  node scripts/kaggle-codex.js quota
      Mostra a cota grátis de GPU/TPU da conta (também serve para testar as credenciais).

Credenciais (nunca no código nem no Git; salve como secret/variável segura no Codex):
  - KAGGLE_USERNAME + KAGGLE_KEY          (kaggle.json clássico, HTTP Basic)
  - KAGGLE_API_TOKEN + KAGGLE_USERNAME    (token novo, Bearer)
  - KAGGLE_CREDENTIALS_FILE=/caminho/kaggle.json   (fora do repositório)
  - ou ~/.kaggle/kaggle.json / ~/.kaggle/access_token

O Kaggle serve para TESTES e TAREFAS PESADAS (GPU grátis, sessão de até 12 h), NÃO para hospedar o site.
Guia completo: kaggle/CODEX.md`;

export async function main(argv = process.argv.slice(2)) {
  const { pos, opts } = lerOpcoes(argv);
  const comando = pos[0] && !pos[0].startsWith('-') ? pos[0] : 'ajuda';
  const resto = pos.slice(1);

  if (opts.ajuda || comando === 'ajuda' || comando === 'help' || comando === '-h') {
    console.log(AJUDA);
    return 0;
  }

  const baseUrl = opts.base || process.env.KAGGLE_API_BASE || API_PADRAO;
  const comuns = {
    intervaloMs: numeroOpcao(opts, 'intervalo', 20) * 1000,
    limiteMs: numeroOpcao(opts, 'limite', 7200) * 1000,
    baseUrl,
  };

  if (comando === 'teste' || comando === 'rodar') {
    const resultado = await rodarJob({
      arquivo: comando === 'teste' ? null : opts.arquivo || null,
      slug: opts.slug || (comando === 'teste' ? 'deephat-teste' : ''),
      titulo: opts.titulo || (comando === 'teste' ? '' : ''),
      saida: opts.saida || join('kaggle', 'saida'),
      publico: Boolean(opts.publico),
      semGpu: Boolean(opts['sem-gpu']),
      semInternet: Boolean(opts['sem-internet']),
      accelerator: opts.accelerator || '',
      semRodar: Boolean(opts['sem-rodar']),
      semEsperar: Boolean(opts['sem-esperar']),
      semComparar: Boolean(opts['sem-comparar']),
      filtro: opts.filtro || '',
      versao: opts.versao || '',
      timeoutSegundos: numeroOpcao(opts, 'timeout-sessao', SESSION_TIMEOUT_PADRAO_S),
      intervaloMs: comuns.intervaloMs,
      limiteMs: comuns.limiteMs,
      baseUrl,
    });
    void resultado;
    return 0;
  }

  if (comando === 'enviar') {
    const credenciais = carregarCredenciais();
    const cliente = criarClienteKaggle({ credenciais, baseUrl });
    const notebook = prepararNotebook({ arquivo: opts.arquivo || null });
    const envio = await enviarKernel(cliente, {
      usuario: credenciais.usuario,
      slug: opts.slug || (opts.arquivo ? basename(opts.arquivo, extname(opts.arquivo)) : 'deephat-teste'),
      titulo: opts.titulo || '',
      notebook,
      publico: Boolean(opts.publico),
      gpu: !opts['sem-gpu'],
      internet: !opts['sem-internet'],
      accelerator: opts.accelerator || '',
      semRodar: Boolean(opts['sem-rodar']),
      timeoutSegundos: numeroOpcao(opts, 'timeout-sessao', SESSION_TIMEOUT_PADRAO_S),
    });
    console.log(`Kernel enviado: ${envio.slugCompleto}${envio.versao ? ` (versão ${envio.versao})` : ''}`);
    console.log(`Página no Kaggle: ${envio.url}`);
    return 0;
  }

  if (comando === 'status') {
    const credenciais = carregarCredenciais();
    const cliente = criarClienteKaggle({ credenciais, baseUrl });
    const alvo = separarSlug(opts.slug || resto[0] || '', credenciais.usuario);
    if (opts.esperar) {
      const fim = await esperarKernel(cliente, {
        usuario: alvo.usuario,
        slug: alvo.slug,
        versao: opts.versao || '',
        intervaloMs: comuns.intervaloMs,
        limiteMs: comuns.limiteMs,
        aoMudar: (status) => console.log(`Status do kernel: ${status}`),
      });
      console.log(`Kernel ${alvo.slugCompleto} concluído (${fim.status}).`);
    } else {
      const r = await cliente.status({ usuario: alvo.usuario, slug: alvo.slug, versao: opts.versao || '' });
      const status = normalizarStatus(r.status);
      console.log(`Kernel: ${alvo.slugCompleto}`);
      console.log(`Status: ${status || 'desconhecido'}`);
      const msg = r.failureMessage || r.failure_message;
      if (msg) console.log(`Mensagem: ${sanitizar(msg, credenciais)}`);
    }
    return 0;
  }

  if (comando === 'baixar') {
    const credenciais = carregarCredenciais();
    const cliente = criarClienteKaggle({ credenciais, baseUrl });
    const alvo = separarSlug(opts.slug || resto[0] || '', credenciais.usuario);
    const saida = await baixarSaida(cliente, {
      usuario: alvo.usuario,
      slug: alvo.slug,
      versao: opts.versao || '',
      destino: opts.saida || join('kaggle', 'saida'),
      filtro: opts.filtro || '',
      log: console.log,
    });
    console.log(`Arquivos baixados: ${saida.arquivos.length} em ${saida.pasta}`);
    if (saida.log) console.log(`Log do kernel: ${saida.log}`);
    return 0;
  }

  if (comando === 'quota') {
    const credenciais = carregarCredenciais();
    const cliente = criarClienteKaggle({ credenciais, baseUrl });
    const r = await cliente.quota();
    console.log('Cota grátis do Kaggle (GPU/TPU):');
    console.log(JSON.stringify(r, null, 2));
    return 0;
  }

  throw new Error(`Comando desconhecido: ${comando}. Use --ajuda.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2))
    .then((codigo) => {
      if (codigo) process.exitCode = codigo;
    })
    .catch((erro) => {
      console.error(`Erro: ${erro?.message || erro}`);
      process.exitCode = 1;
    });
}
