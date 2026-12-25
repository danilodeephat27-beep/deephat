import { randomUUID } from 'node:crypto';
import {
  DEFINICAO_AUTORIZAR_OPERACAO,
  DEFINICOES_FERRAMENTAS,
  FERRAMENTAS_AGENTE,
  FERRAMENTAS_OPERACAO,
  alvoDoPasso,
  avaliarRisco,
  categoriaLiberavelDoPasso,
  categoriaLiberavelDePassoDeEscopo,
  descricaoPassoOperacao,
  rotuloFerramenta,
  validarArgumentos,
} from './tools.js';
import {
  MODOS_TRABALHO,
  montarNotaFalhaAcao,
  montarNotaInternaAcao,
  montarPromptResumo,
  montarPromptSistema,
} from './prompts.js';
import { AgenteOfflineError } from './agent-hub.js';
import { executarAutoMelhoria } from './auto-melhoria.js';
import { buscarMemoriasOpenViking, openVikingConfigurado, sincronizarConversaOpenViking } from './openviking.js';
import { executarBackupCodeberg } from './codeberg.js';
import { pesquisarWeb } from './pesquisa-web.js';
import { pesquisarGithub } from './github-busca.js';
import { compactarMensagens, limitarHistorico, podarResultadosAntigos, truncarEmPalavra } from './contexto.js';
import { blocoParaModeloAnexo } from './anexos.js';
import { montarProgressoProjeto, montarResumoDaTarefa } from './resumoTarefa.js';
import { estimarTokensMensagens } from './consumo.js';
import { LLMError } from './llm.js';
import { PRESET_DEEPHAT_LOCAL } from './config.js';

const PADRAO_OVERFLOW =
  /context[\s_-]?length|maximum context|context window|too long|too large|payload too large|request entity too large|reduce the length|message size|tokens? per minute|por minuto|limite.*minuto/i;

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

const RE_COMANDO_MODO = /^(?:(?:mude|mudar|volte|voltar|troque|trocar|ative|ativar|entrar)\s+(?:para|no|em)?\s*)?modo\s+(projeto|executar|normal)\s*[.!]?$/i;

function comandoDeModo(texto) {
  const m = String(texto || '').trim().match(RE_COMANDO_MODO);
  return m ? m[1].toLowerCase() : '';
}

const ORIENTACAO_MODO = {
  projeto:
    'Agora siga o modo projeto: trabalhe em vários passos, use as ferramentas do PC, confira o resultado real de cada ação e mantenha a lista do que já foi feito e do que falta. Só declare sucesso após conferir (missão 12). Ações destrutivas continuam pedindo confirmação.',
  executar:
    'Agora siga o modo executar: pedido rápido e direto, sem plano longo. Execute a ferramenta necessária e devolva o resultado real. Só declare sucesso após conferir (missão 12). Ações destrutivas continuam pedindo confirmação.',
  normal: 'Agora siga o modo normal: conversa simples, como antes.',
};

function mensagemModoAtivado(modo) {
  if (modo === 'projeto') {
    return 'Modo **projeto** ativado nesta conversa. Pode mandar a tarefa: eu trabalho em vários passos, leio e crio arquivos no PC pelo agente, confiro o resultado real e mostro no fim o que foi feito e confirmado e o que não foi. Para voltar, mande "modo normal" (ou "modo executar").';
  }
  if (modo === 'executar') {
    return 'Modo **executar** ativado nesta conversa. Mande o pedido rápido: eu rodo o comando ou a tarefa curta no PC e devolvo o resultado real, sem plano longo. Ações destrutivas continuam pedindo confirmação. Para voltar, mande "modo normal" (ou "modo projeto").';
  }
  return 'Modo **normal** ativado nesta conversa: conversa simples, como antes.';
}

function ehErroDeContexto(erro) {
  const status = Number(erro?.status || 0);
  const detalhe = `${erro?.detalhe || ''} ${erro?.message || ''}`;
  if (status === 400 || status === 413) return true;
  if (status === 429 && PADRAO_OVERFLOW.test(detalhe)) return true;
  return false;
}

function juntarTextoContinuado(anterior, novo) {
  const a = String(anterior || '');
  let b = String(novo || '');
  if (!b) return a;
  if (!a) return b;
  // Evita repetir o trecho final que o modelo já tinha dito.
  const max = Math.min(200, a.length, b.length);
  for (let n = max; n >= 20; n--) {
    if (a.slice(-n) === b.slice(0, n)) {
      b = b.slice(n);
      break;
    }
  }
  return `${a}${b}`;
}

function pareceSucesso(texto) {
  const t = String(texto || '');
  if (!t.trim()) return false;
  if (/\b(n[aã]o|sem|falh|erro|offline|recus|nada foi|n[aã]o consegui|pendente|aguardando)\b/i.test(t)) return false;
  return /\b(conclu[ií]|feito|feita|executad[oa]|instalad[oa]|rodando|de p[ée]|aberto|criad[oa]|salv[oa]|pronto|apagad[oa]|publicad[oa])\b/i.test(t);
}

function linhaAvisoFallback(f) {
  const base = `> **Aviso:** o modelo escolhido (${f.de}) falhou agora (${f.motivo}). Usei o ${f.para} para continuar sem perder a conversa.`;
  return f.avisoCurto ? `${base} ${f.avisoCurto}` : base;
}

const LIMITE_RESULTADO = 12_000;
const RESUMO_MAX_TOKENS = 600;
const RESUMO_MAX_CHARS = 2500;

// No DeepHat-V1-7B (PC ligado), modo normal: só conversa e pesquisa na web.
const FERRAMENTAS_MODELO_LOCAL = DEFINICOES_FERRAMENTAS.filter((t) => t.function?.name === 'pesquisar_web');
const OFERTA_QWEN =
  'Para continuar agora com o **Qwen4** (que fica sempre ligado na nuvem), clique em **Usar Qwen4 agora** no aviso acima do chat ou escolha o Qwen no seletor de modelos.';
const MENSAGEM_LOCAL_PC_OFFLINE =
  `**O DeepHat-V1-7B precisa do PC ligado com o agente.** O agente do PC está offline agora, então o modelo local não pode responder. Sua mensagem ficou guardada nesta conversa. Ligue o PC, abra o DeepHat e mande a mensagem de novo.\n\n${OFERTA_QWEN}`;
// Cards de autorização por operação (modos projeto e executar).
const CARD_OPERACAO_INICIAL = 'autorizar_operacao';
const CARD_OPERACAO_ESCOPO = 'ampliar_escopo';
// Categorias que, depois do primeiro "sim" na conversa, liberam outros passos
// do mesmo tipo dentro da pasta de trabalho (estilo DF Agent: pede pouco).
const ROTULO_LIBERACAO = { exclusao: 'apagar arquivos', instalacao: 'instalar programas' };

function nomesLiberacoes(lista = []) {
  return [...new Set(lista || [])].map((c) => ROTULO_LIBERACAO[c] || c);
}

async function carregarLiberacoes(store, conversaId) {
  if (typeof store.listarLiberacoes !== 'function') return new Set();
  try {
    return new Set(await store.listarLiberacoes(conversaId));
  } catch {
    return new Set();
  }
}

async function liberarCategoriaSegura(store, conversaId, categoria) {
  if (!categoria || typeof store.liberarCategoria !== 'function') return;
  try {
    await store.liberarCategoria(conversaId, categoria);
  } catch {
    /* liberação é otimização: se falhar, o card volta a aparecer */
  }
}

function parseListaJson(texto) {
  try {
    const valor = JSON.parse(texto || '[]');
    return Array.isArray(valor) ? valor : [];
  } catch {
    return [];
  }
}

function dedupeEscopo(itens) {
  const vistos = new Set();
  const saida = [];
  for (const item of Array.isArray(itens) ? itens : []) {
    if (!item || typeof item !== 'object') continue;
    const chave = `${item.ferramenta}|${item.alvo}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(item);
  }
  return saida;
}

// O agente Go aceita no máximo 200 passos por operação. Se o escopo crescer
// muito (passos seguros liberados automaticamente), mantém os passos do plano
// aprovado e descarta os automáticos mais antigos.
function podarEscopo(escopo, max = 190) {
  const lista = Array.isArray(escopo) ? escopo : [];
  if (lista.length <= max) return lista;
  const fixos = lista.filter((p) => !p.auto);
  const auto = lista.filter((p) => p.auto);
  const espaco = Math.max(0, max - fixos.length);
  return dedupeEscopo([...fixos, ...auto.slice(-espaco)]);
}

// Fora do plano aprovado, só estes casos voltam a pedir card: apagar arquivos,
// instalar programas e mexer no sistema/configurações do Windows.
function passoDePlanoEhSensivel(p) {
  if (!p) return true;
  if (p.ferramenta === 'apagar_arquivo' || p.ferramenta === 'instalar_pacote') return true;
  if (p.ferramenta === 'executar_comando') {
    return avaliarRisco('executar_comando', { comando: String(p.alvo || '') }).exigir;
  }
  return false;
}

function passosParaCard(passos) {
  return (Array.isArray(passos) ? passos : []).map((p) => ({
    ferramenta: p.ferramenta,
    alvo: p.alvo,
    descricao: p.descricao || p.resumo || p.alvo || p.ferramenta,
  }));
}

function montarNotaOperacao({ operacao, tipo, escopo, novos = [], resultados = [], motivo = '', liberacoes = [] }) {
  const liberados = nomesLiberacoes(liberacoes);
  const blocoLiberado = liberados.length
    ? ` Já liberados nesta conversa (depois de um sim): ${liberados.join(' e ')}, dentro da pasta de trabalho. Outros passos iguais executam direto, sem card.`
    : '';
  const linhas = ['[Evento interno do sistema — não é uma mensagem do Danilo]'];
  if (tipo === 'inicial') {
    linhas.push(`O Danilo AUTORIZOU a operação "${operacao.resumo}".`);
    linhas.push('Status: executada');
    linhas.push(`Plano aprovado (${escopo.length} passo${escopo.length === 1 ? '' : 's'}):`);
    for (const p of escopo) linhas.push(`- ${p.ferramenta}: ${p.descricao || p.alvo}`);
    if (resultados.length) {
      linhas.push('Passos já executados agora:');
      for (const r of resultados) {
        if (r.ok) {
          linhas.push(`- ${r.ferramenta}: OK — ${truncar(String(r.resultado || '(ação concluída sem saída)'), 1200)}`);
        } else {
          linhas.push(`- ${r.ferramenta}: falhou — ${truncar(String(r.erro || 'falha desconhecida'), 400)}`);
        }
      }
    }
    linhas.push('');
    linhas.push(
      `Agora execute todos os passos do plano aprovado até o fim, sem pedir autorização de novo a cada passo e sem chamar autorizar_operacao outra vez. A autorização vale nesta conversa até o Danilo voltar ao modo normal: passos novos dentro da pasta de trabalho (ler, escrever, listar, rodar scripts e comandos normais), mesmo outro arquivo, pasta ou comando, podem ser executados direto.${blocoLiberado} Abrir ou só citar o caminho de um programa já instalado (ex.: Chrome em C:\Program Files) é seguro e não precisa de card. Só pare e peça autorização quando for mexer no sistema/configurações do Windows, disco, registro, privilégios ou caminho fora da pasta de trabalho, ou apagar/instalar algo fora do que já foi liberado; nesse caso o sistema cria um card explicando o que mudou. Confira o resultado real de cada passo e, no fim, responda em poucas linhas separando "Feito e confirmado" de "Não confirmado ou falhou".`,
    );
  } else {
    linhas.push(`O Danilo AUTORIZOU a mudança de escopo da operação "${operacao.resumo}".`);
    linhas.push(`Motivo: ${motivo || 'passo fora do plano aprovado'}`);
    linhas.push('Status: executada');
    linhas.push('Passos novos autorizados:');
    for (const p of novos) linhas.push(`- ${p.ferramenta}: ${p.descricao || p.alvo}`);
    linhas.push('');
    linhas.push(
      `Continue a operação: execute o passo novo autorizado e os passos restantes do plano aprovado, sem pedir autorização de novo para o que está no plano. Passos novos dentro da pasta de trabalho (ler, escrever, listar, rodar scripts e comandos normais) também executam direto.${blocoLiberado} Abrir ou só citar o caminho de um programa já instalado (ex.: Chrome em C:\Program Files) não precisa de card. Só mexer no sistema/configurações do Windows, disco, registro, privilégios ou caminho fora da pasta, ou apagar/instalar algo ainda não liberado, faz o sistema pedir autorização de novo. Confira o resultado real e responda ao Danilo em poucas linhas separando "Feito e confirmado" de "Não confirmado ou falhou".`,
    );
  }
  return linhas.join('\n');
}

const MENSAGEM_LOCAL_ERRO =
  `**O DeepHat-V1-7B não conseguiu responder no PC agora.** O modelo local encontrou um problema; nada foi inventado ou respondido por ele. Você pode tentar de novo ou ver o log do agente em %LOCALAPPDATA%\\DeepHatAgent\\agent.log.\n\n${OFERTA_QWEN}`;

function erroModeloLocal(mensagem) {
  const erro = new LLMError(mensagem);
  erro.localIndisponivel = true;
  return erro;
}

export class ErroConflito extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroConflito';
    this.status = 409;
  }
}

export class ErroValidacao extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroValidacao';
    this.status = 400;
  }
}

export class ErroNaoEncontrado extends Error {
  constructor(mensagem = 'Registro não encontrado.') {
    super(mensagem);
    this.name = 'ErroNaoEncontrado';
    this.status = 404;
  }
}

function truncar(texto, max, aviso = true) {
  const t = String(texto ?? '');
  if (t.length <= max) return t;
  return `${t.slice(0, max)}${aviso ? `\n\n[texto cortado em ${max} caracteres]` : ''}`;
}

function extrairArgs(toolCall) {
  const bruto = typeof toolCall.arguments === 'string' ? toolCall.arguments.trim() : '';
  if (!bruto) return {};
  let parsed;
  try {
    parsed = JSON.parse(bruto);
  } catch {
    throw new Error('Os argumentos da ferramenta não são um JSON válido.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Os argumentos da ferramenta precisam ser um objeto JSON.');
  }
  return parsed;
}

// Garante que a resposta final mostre os links das fontes usadas na pesquisa
// na web, mesmo que o modelo esqueça de citar algum.
function blocoFontesConsultadas(passos) {
  const fontes = [];
  for (const p of passos) {
    if (!['pesquisar_web', 'pesquisar_github'].includes(p.ferramenta) || !p.ok) continue;
    for (const f of Array.isArray(p.fontes) ? p.fontes : []) {
      if (!f?.url || fontes.some((x) => x.url === f.url)) continue;
      fontes.push(f);
    }
  }
  if (!fontes.length) return '';
  const linhas = fontes.map((f, i) => {
    const titulo = String(f.titulo || f.url).replace(/[\[\]]/g, '').slice(0, 140);
    const extra = f.licenca ? ` (licença: ${f.licenca})` : f.lida ? '' : ' (página não lida)';
    return `${i + 1}. [${titulo}](${f.url})${extra}`;
  });
  return `\n\n**Fontes consultadas:**\n${linhas.join('\n')}\n\nO que não está ligado a um link acima ou no texto é resposta do modelo sem fonte.`;
}

function gerarTitulo(texto) {
  const limpo = String(texto || '')
    .replace(/[#*`_>\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!limpo) return 'Nova conversa';
  return limpo.length > 48 ? `${limpo.slice(0, 48).trimEnd()}…` : limpo;
}

export function criarMotorChat({ config, store, llm, hub, logger = console }) {
  function historicoParaModelo(mensagens, anexosPorMensagem = new Map(), { ultimaUsuarioId = '', localPc = false } = {}) {
    // Mensagens com anexo podem passar do limite normal de caracteres para o
    // texto extraído (PDF/texto) caber até ATTACH_TEXT_MAX_CHARS; o teto total
    // do contexto continua valendo. O conteúdo extraído é processado e guardado
    // uma vez no envio; nas mensagens antigas o arquivo não é reenviado.
    // No modelo local o contexto é menor para caber no PC sem travar.
    const limitePorMensagem = localPc
      ? Math.min(config.mensagemMaxChars, config.deephatLocal.contextoMaxChars) + 0
      : config.mensagemMaxChars + config.anexoTextoMaxChars;
    const { mensagens: historico, omitidas } = limitarHistorico(
      mensagens.map((m) => {
        const anexos = anexosPorMensagem.get(m.id) || [];
        const blocos = anexos.map((a) => {
          if (m.id === ultimaUsuarioId) {
            return blocoParaModeloAnexo(a, { textoMaxChars: config.anexoTextoMaxChars });
          }
          return `[Anexo "${a.nome}" já processado antes (${a.categoria || 'arquivo'}); conteúdo extraído guardado no histórico, arquivo não reenviado.]`;
        });
        let content = truncar(m.conteudo, config.mensagemMaxChars, false);
        if (blocos.length) content = `${content}${content ? '\n\n' : ''}${blocos.join('\n\n')}`;
        return { papel: m.papel === 'assistant' ? 'assistant' : 'user', content };
      }),
      {
        limiteMensagens: localPc ? config.deephatLocal.historicoLimite : config.historicoLimite,
        maxCharsPorMensagem: limitePorMensagem,
        maxCharsTotal: localPc ? config.deephatLocal.contextoMaxChars : config.contextoMaxChars,
      },
    );
    return {
      historico: historico.map((m) => ({ role: m.papel, content: m.content })),
      omitidas,
    };
  }

  async function montarMensagensBase(conversaId, { modo = 'normal', localPc = false } = {}) {
    let [mensagens, memorias, anexos] = await Promise.all([
      store.listarMensagens(conversaId),
      store.listarMemorias(),
      store.listarAnexosConversa(conversaId),
    ]);
    const anexosPorMensagem = new Map();
    for (const a of anexos) {
      if (!a.mensagem_id) continue;
      if (!anexosPorMensagem.has(a.mensagem_id)) anexosPorMensagem.set(a.mensagem_id, []);
      anexosPorMensagem.get(a.mensagem_id).push(a);
    }
    const ultimaUsuario = [...mensagens].reverse().find((m) => m.papel === 'user');
    const { historico, omitidas } = historicoParaModelo(mensagens, anexosPorMensagem, {
      ultimaUsuarioId: ultimaUsuario?.id || '',
      localPc,
    });

    // Se sobrou histórico antigo fora da janela enviada, garante que ele está
    // coberto pelo resumo da conversa antes de chamar o modelo.
    if (omitidas > 0) {
      try {
        const resumo = await resumirOmitidas(conversaId, omitidas);
        if (resumo) memorias = await store.listarMemorias();
      } catch (erro) {
        logger.warn?.(`[resumo] falhou ao resumir histórico antigo da conversa ${conversaId}: ${erro?.message || erro}`);
      }
    }

    let memoriaOpenViking = '';
    if (openVikingConfigurado(config) && ultimaUsuario?.conteudo) {
      memoriaOpenViking = await buscarMemoriasOpenViking(config, ultimaUsuario.conteudo, { logger });
    }
    const infoAtual = llm.infoAtual ? await llm.infoAtual() : llm.info;
    let sistema = montarPromptSistema({
      memorias,
      modelo: infoAtual.modelo,
      memoriaOpenViking,
      modo,
      modoProjetoMaxPassos: config.modoProjetoMaxPassos,
      modoExecutarMaxPassos: config.modoExecutarMaxPassos,
    });
    if (omitidas > 0) {
      sistema += `\n\n## Histórico longo\nAs ${omitidas} mensagens mais antigas desta conversa não foram enviadas para caber no limite do provedor. O resumo da conversa e a memória persistente estão no bloco acima. Se o Danilo citar algo antigo que não está no contexto, diga em uma frase que não tem esse trecho e peça para ele lembrar.`;
    }
    if (localPc) {
      sistema += `\n\n## Modelo local no PC (DeepHat-V1-7B)\n- Neste turno, ignore a frase geral de que você roda na nuvem: você está rodando no PC do Danilo, pelo agente, e não na nuvem.\n- Você está no modo normal e só tem a ferramenta pesquisar_web. Não execute comandos, não leia nem escreva arquivos e não use outras ferramentas do PC.\n- Para ações no PC ou trabalho em vários passos, o Danilo precisa usar os modos projeto ou executar; nesses modos o DeepHat usa o modelo da nuvem (Qwen4).\n- Se o PC cair ou o modelo local não responder, o sistema avisa o Danilo e oferece o Qwen4. Não invente resultados.`;
    }
    return {
      mensagens: [{ role: 'system', content: sistema }, ...historico],
      historicoQuantidade: historico.length,
      omitidas,
    };
  }

  async function salvarResposta(conversaId, conteudo, resumo = '') {
    const texto = String(conteudo || '').trim() || 'Certo.';
    return store.adicionarMensagem(conversaId, 'assistant', texto, Date.now(), resumo || null);
  }

  // Passo correspondente a uma ação decidida no card (confirmada ou recusada),
  // para o resumo do fim da tarefa continuar a partir dela.
  function passoDaAcaoDecidida(acao, { aprovada, statusFinal = 'executada', resultado = '' }) {
    let args = {};
    try {
      args = JSON.parse(acao.argumentos || '{}');
    } catch {
      args = {};
    }
    const agenteInfo = hub.status().agentes.find((a) => a.online) || null;
    return {
      ferramenta: acao.ferramenta,
      args,
      ok: aprovada && statusFinal === 'executada',
      erro: aprovada && statusFinal !== 'executada' ? resultado : '',
      recusado: !aprovada,
      resumo: args.resumo || '',
      saida: aprovada && statusFinal === 'executada' ? truncar(resultado, 600) : '',
      caminhoAbsoluto: ['escrever_arquivo', 'ler_arquivo', 'apagar_arquivo'].includes(acao.ferramenta)
        ? caminhoAbsolutoNoPc(agenteInfo?.workspace, args.caminho)
        : '',
    };
  }

  function caminhoAbsolutoNoPc(workspace, caminho) {
    const c = String(caminho || '').trim();
    if (!c) return '';
    if (/^[A-Za-z]:/.test(c) || c.startsWith('\\\\') || c.startsWith('//') || c.startsWith('/')) return c;
    const ws = String(workspace || '').trim().replace(/[\\/]+$/, '');
    if (!ws) return '';
    return `${ws}\\${c.replace(/^[\\/]+/, '').replace(/\//g, '\\')}`;
  }

  // Encerra as operações abertas da conversa (volta ao modo normal ou exclui
  // a conversa) e apaga o escopo no agente do PC. Os ids voltam para quem
  // precisa saber o que foi fechado.
  async function encerrarOperacoesDaConversa(conversaId) {
    let ids = [];
    try {
      if (typeof store.encerrarOperacoesConversa === 'function') {
        ids = await store.encerrarOperacoesConversa(conversaId);
      } else if (typeof store.listarOperacoesAtivas === 'function') {
        const abertas = await store.listarOperacoesAtivas(conversaId);
        ids = abertas.map((o) => o.id);
        for (const id of ids) await store.atualizarOperacao(id, { status: 'encerrada' }).catch(() => {});
      }
    } catch (erro) {
      logger.warn?.(`[operacao] falha ao encerrar operações da conversa ${conversaId}: ${erro?.message || erro}`);
    }
    for (const operacaoId of Array.isArray(ids) ? ids : []) {
      if (hub.estaOnline()) {
        hub.enviarComando('encerrar_operacao', { operacaoId }, { timeoutMs: 3000 }).catch(() => {});
      }
    }
    return Array.isArray(ids) ? ids : [];
  }

  async function executarFerramentaSegura(nome, args, { conversaId, operacaoId = '' }) {
    if (nome === 'trocar_modo') {
      await store.definirModoConversa(conversaId, args.modo);
      if (args.modo === 'normal') await encerrarOperacoesDaConversa(conversaId);
      return {
        saida: `Modo de trabalho alterado para "${args.modo}" nesta conversa. ${ORIENTACAO_MODO[args.modo]}`,
        origem: 'modo',
        modo: args.modo,
      };
    }
    if (nome === 'salvar_memoria') {
      const duplicada = await store.buscarMemoriaDuplicada(args.tipo, args.conteudo);
      if (duplicada) {
        await store.tocarMemoria(duplicada.id);
        return { saida: `Memória já existente (${args.tipo}) atualizada: ${args.conteudo}`, origem: 'memoria' };
      }
      await store.adicionarMemoria({ tipo: args.tipo, conteudo: args.conteudo, origemConversaId: conversaId });
      return { saida: `Memória salva como ${args.tipo}: ${args.conteudo}`, origem: 'memoria' };
    }
    if (nome === 'backup_codeberg') {
      const backup = await executarBackupCodeberg({ config, logger });
      if (!backup.ok) throw new Error(backup.mensagem);
      return { saida: backup.mensagem, origem: 'codeberg' };
    }
    if (nome === 'pesquisar_web') {
      const pesquisa = await pesquisarWeb(args.consulta, { config, logger, lerPaginas: args.ler_paginas !== false });
      return { saida: pesquisa.saida, origem: 'web', fontes: pesquisa.fontes };
    }
    if (nome === 'pesquisar_github') {
      const pesquisa = await pesquisarGithub(args, { config, logger });
      return { saida: pesquisa.saida, origem: 'github', fontes: pesquisa.fontes };
    }
    if (FERRAMENTAS_AGENTE.has(nome)) {
      if (!hub.estaOnline()) {
        throw new AgenteOfflineError(
          'O agente do PC está offline. Peça ao Danilo para iniciar o DeepHat no Windows e tente de novo quando aparecer "Agente online" no topo do chat.',
        );
      }
      const agenteInfo = hub.status().agentes.find((a) => a.online) || null;
      const timeoutMs = nome === 'instalar_pacote' ? config.tempoInstalacaoMs : config.tempoAgenteMs;
      const resultado = await hub.enviarComando(nome, args, { timeoutMs, ...(operacaoId ? { operacaoId } : {}) });
      // Só conta como executado quando o agente do PC confirmou (ok === true).
      if (resultado?.ok !== true) {
        throw new Error(resultado?.erro || 'O agente no PC não conseguiu concluir a ação.');
      }
      const saida = String(resultado.saida || '').trim();
      return {
        saida: saida || '(ação concluída sem saída)',
        origem: 'pc',
        saidaBruta: saida,
        confirmado: true,
        workspace: agenteInfo?.workspace || '',
        caminhoAbsoluto:
          nome === 'escrever_arquivo' || nome === 'ler_arquivo' || nome === 'apagar_arquivo'
            ? caminhoAbsolutoNoPc(agenteInfo?.workspace, args.caminho)
            : '',
      };
    }
    throw new Error(`Ferramenta não permitida: ${nome}`);
  }

  // Registra no agente do PC o escopo aprovado de uma operação. O agente
  // confere cada comando contra esse escopo (defesa extra no lado do PC).
  // Agente antigo não conhece o comando e devolve erro; o site segue
  // garantindo o escopo sozinho.
  async function registrarEscopoNoAgente(operacaoId, escopo) {
    if (!hub.estaOnline()) return false;
    try {
      const passosEscopo = (Array.isArray(escopo) ? escopo : []).map((p) => ({ ferramenta: p.ferramenta, alvo: p.alvo }));
      const resultado = await hub.enviarComando(
        'autorizar_operacao',
        { operacaoId, passos: passosEscopo },
        { timeoutMs: 10_000 },
      );
      if (resultado?.ok !== true) {
        logger.warn?.(`[operacao] agente não confirmou o escopo (talvez agente antigo): ${resultado?.erro || 'sem detalhe'}`);
      }
      return resultado?.ok === true;
    } catch (erro) {
      logger.warn?.(`[operacao] falha ao registrar escopo no agente: ${erro?.message || erro}`);
      return false;
    }
  }

  async function criarCardOperacao({ conversaId, operacaoId, tipo, resumo, passos, motivo = '', novosPassos = [] }) {
    const ehInicial = tipo === 'inicial';
    const lista = ehInicial ? passos : novosPassos;
    const liberaveis = nomesLiberacoes(lista.map((p) => categoriaLiberavelDePassoDeEscopo(p)).filter(Boolean));
    const extraLiberacao = liberaveis.length
      ? ` Ao confirmar, outros passos do mesmo tipo nesta conversa (${liberaveis.join(' e ')}) dentro da pasta de trabalho também ficam liberados até o modo normal.`
      : '';
    return store.criarAcao({
      conversaId,
      ferramenta: ehInicial ? CARD_OPERACAO_INICIAL : CARD_OPERACAO_ESCOPO,
      argumentos: {
        operacaoId,
        tipo,
        resumo: resumo || '',
        passos: passosParaCard(lista),
        ...(motivo ? { motivo } : {}),
        ...(!ehInicial && novosPassos.length ? { novosPassos } : {}),
      },
      descricao: ehInicial
        ? `Autorizar a operação: ${resumo} (${lista.length} passo${lista.length === 1 ? '' : 's'}).${extraLiberacao}`
        : `A operação mudou: ${motivo} Autorizar só este passo novo: ${passosParaCard(lista)
            .map((p) => p.descricao)
            .join('; ')}.${extraLiberacao}`,
      risco: 'alto',
      categoria: ehInicial ? 'operacao' : 'escopo',
    });
  }

  // Pede ao agente do PC para chamar o DeepHat-V1-7B local (llama.cpp).
  // O agente devolve o mesmo formato OpenAI (content e tool_calls).
  async function chamarModeloLocal(mensagensParaModelo, ferramentas) {
    let resultado;
    try {
      resultado = await hub.enviarComando(
        'chat_local',
        {
          messages: mensagensParaModelo,
          tools: ferramentas,
          temperature: 0.4,
          max_tokens: config.deephatLocal.maxTokens,
        },
        { timeoutMs: config.deephatLocal.timeoutMs },
      );
    } catch (erro) {
      if (erro?.name === 'AgenteOfflineError') {
        throw erroModeloLocal(`**O PC desligou ou o agente ficou offline.** O DeepHat-V1-7B não pôde responder. Sua mensagem ficou guardada nesta conversa. Ligue o PC, abra o DeepHat e mande de novo.\n\n${OFERTA_QWEN}`);
      }
      if (erro?.name === 'AgenteTimeoutError') {
        throw erroModeloLocal(`**O DeepHat-V1-7B demorou demais para responder no PC.** O agente continua online; tente de novo com uma pergunta mais curta.\n\n${OFERTA_QWEN}`);
      }
      throw erroModeloLocal(`**Não consegui falar com o DeepHat-V1-7B no PC agora.** ${erro?.message || 'falha desconhecida'}\n\n${OFERTA_QWEN}`);
    }
    if (resultado?.ok !== true) {
      const detalhe = String(resultado?.erro || 'o agente não conseguiu concluir o pedido').slice(0, 800);
      throw erroModeloLocal(`**O DeepHat-V1-7B não conseguiu responder no PC agora.** ${detalhe}\n\n${OFERTA_QWEN}`);
    }
    let dados;
    try {
      dados = JSON.parse(String(resultado.saida || ''));
    } catch {
      throw erroModeloLocal(`**O agente devolveu uma resposta inválida do DeepHat-V1-7B.**\n\n${OFERTA_QWEN}`);
    }
    if (!dados || typeof dados !== 'object' || typeof dados.content !== 'string') {
      throw erroModeloLocal(`**O agente devolveu uma resposta vazia do DeepHat-V1-7B.**\n\n${OFERTA_QWEN}`);
    }
    const toolCalls = Array.isArray(dados.toolCalls)
      ? dados.toolCalls
          .filter((tc) => tc && typeof tc.name === 'string' && tc.name.trim())
          .map((tc, i) => {
            let args = tc.arguments;
            if (typeof args !== 'string') args = JSON.stringify(args ?? {});
            return { id: String(tc.id || `local_${Date.now()}_${i}`), name: tc.name.trim(), arguments: args };
          })
      : [];
    return {
      content: dados.content,
      toolCalls,
      modeloUsado: String(dados.modeloUsado || 'DeepHat-V1-7B'),
      finishReason: String(dados.finishReason || ''),
      truncada: dados.finishReason === 'length',
      localPc: true,
    };
  }

  async function turnoComModelo(conversaId, { notaInterna = null, passosIniciais = [], operacaoInicial = null } = {}) {
    const conversa = await store.obterConversa(conversaId);
    let modoAtual = MODOS_TRABALHO.includes(conversa?.modo) ? conversa.modo : 'normal';
    const selecionado = (await llm.lerSelecionado?.()) || '';
    const localInfo = hub.status().local || {};
    const localSelecionado = selecionado === PRESET_DEEPHAT_LOCAL;
    // O DeepHat-V1-7B só atende no modo normal. Nos modos projeto e executar
    // o DeepHat segue com o Qwen4 na nuvem, como sempre.
    const usarLocal = localSelecionado && modoAtual === 'normal';
    const avisoLocalModo =
      localSelecionado && modoAtual !== 'normal'
        ? '> **Aviso:** o DeepHat-V1-7B (PC ligado) só funciona no modo normal. Neste modo, usei o modelo da nuvem (Qwen4).'
        : '';

    if (usarLocal) {
      const estado = String(localInfo.estado || 'offline');
      const emPreparo = ['baixando', 'preparando', 'carregando'].includes(estado);
      if (!localInfo.online) {
        const mensagem = await salvarResposta(conversaId, MENSAGEM_LOCAL_PC_OFFLINE);
        await gerarResumoSeNecessario(conversaId);
        return { mensagem, acaoPendente: null };
      }
      if (estado === 'erro') {
        const detalhe = localInfo.mensagem ? ` Detalhe do agente: ${localInfo.mensagem}` : '';
        const mensagem = await salvarResposta(conversaId, `${MENSAGEM_LOCAL_ERRO}${detalhe}`);
        await gerarResumoSeNecessario(conversaId);
        return { mensagem, acaoPendente: null };
      }
      if (emPreparo) {
        const pct = Number(localInfo.progresso) || 0;
        const texto = `**O DeepHat-V1-7B está sendo preparado no PC${pct ? ` (${pct}%)` : ''}.** ${localInfo.mensagem || 'Aguarde terminar o download e o carregamento do modelo.'}\n\nQuando ficar pronto, mande a mensagem de novo. O download é feito uma vez só (cerca de 4,7 GB).\n\n${OFERTA_QWEN}`;
        const mensagem = await salvarResposta(conversaId, texto);
        await gerarResumoSeNecessario(conversaId);
        return { mensagem, acaoPendente: null };
      }
      if (!localInfo.baixado && !localInfo.pronto) {
        // Primeira ativação com o agente online: começa o download no PC.
        hub
          .enviarComando('preparar_modelo_local', {}, { timeoutMs: config.deephatLocal.prepTimeoutMs })
          .catch((erro) => logger.warn?.(`[local] falha ao pedir preparo: ${erro?.message || erro}`));
        const texto = `**O DeepHat-V1-7B ainda não está baixado no PC.** Iniciei o download do modelo em GGUF de 4 bits (cerca de 4,7 GB) e do servidor llama.cpp. O agente continua online e o download é feito uma vez só.\n\nQuando terminar, mande a mensagem de novo. Se o agente for antigo e não souber preparar o modelo, reinstale o pacote atualizado do agente no PC.\n\n${OFERTA_QWEN}`;
        const mensagem = await salvarResposta(conversaId, texto);
        await gerarResumoSeNecessario(conversaId);
        return { mensagem, acaoPendente: null };
      }
    }

    const base = await montarMensagensBase(conversaId, { modo: modoAtual, localPc: usarLocal });
    const mensagens = base.mensagens;
    const historico = {
      quantidade: base.historicoQuantidade,
      resumidaAte: base.omitidas,
      removidas: 0,
    };
    if (notaInterna) mensagens.push({ role: 'user', content: notaInterna });

    // Operação aprovada que continua neste turno (modos projeto e executar).
    const modoEhOperacao = () => modoAtual === 'projeto' || modoAtual === 'executar';
    let operacao = operacaoInicial?.id
      ? { id: String(operacaoInicial.id), escopo: Array.isArray(operacaoInicial.escopo) ? operacaoInicial.escopo : [] }
      : null;
    // A autorização aprovada vale nesta conversa até o Danilo voltar ao modo
    // normal ou encerrar a conversa. Em cada turno novo, retoma a operação
    // aprovada e reenvia o escopo ao agente do PC (que é volátil).
    if (!operacao && modoEhOperacao() && typeof store.obterOperacaoAtual === 'function') {
      try {
        const ativa = await store.obterOperacaoAtual(conversaId);
        if (ativa && ['aprovada', 'interrompida'].includes(ativa.status)) {
          operacao = { id: ativa.id, escopo: dedupeEscopo(parseListaJson(ativa.escopo)) };
          if (operacao.escopo.length && hub.estaOnline()) {
            await registrarEscopoNoAgente(operacao.id, operacao.escopo);
          }
        }
      } catch (erro) {
        logger.warn?.(`[operacao] falha ao retomar operação aprovada: ${erro?.message || erro}`);
      }
    }
    // Categorias já liberadas pelo Danilo nesta conversa (apagar arquivos e
    // instalar programas dentro da pasta de trabalho). Valem em todos os
    // modos até ele voltar ao modo normal ou encerrar a conversa.
    const liberacoes = await carregarLiberacoes(store, conversaId);
    if (operacao && modoEhOperacao() && mensagens[0]?.role === 'system') {
      const liberados = nomesLiberacoes([...liberacoes]);
      mensagens[0].content += `\n\n## Operação já autorizada nesta conversa\n- Esta conversa já tem uma operação aprovada pelo Danilo. A autorização vale até ele voltar ao modo normal ou encerrar a conversa.\n- Execute direto ler, escrever, listar, rodar scripts e comandos normais dentro da pasta de trabalho, mesmo arquivo, pasta ou comando novo, sem pedir autorização de novo.${liberados.length ? `\n- Já liberados nesta conversa: ${liberados.join(' e ')} dentro da pasta de trabalho. Outros passos iguais executam direto, sem card.` : ''}\n- Só chame autorizar_operacao quando precisar de algo ainda não liberado (apagar arquivos ou instalar programas fora do que já foi autorizado, ou mexer no sistema/configurações do Windows); nesses casos o card volta a aparecer.`;
    } else if (!operacao && liberacoes.size && mensagens[0]?.role === 'system') {
      const liberados = nomesLiberacoes([...liberacoes]);
      mensagens[0].content += `\n\n## Liberações desta conversa\n- O Danilo já autorizou nesta conversa: ${liberados.join(' e ')} dentro da pasta de trabalho. Execute esses passos direto, mesmo arquivo, pasta, comando ou pacote novo, sem pedir autorização de novo.\n- Mexer no sistema/configurações do Windows, disco, registro, privilégios, caminho fora da pasta de trabalho e a auto-melhoria continuam pedindo card. Abrir ou só citar o caminho de um programa já instalado (ex.: Chrome em C:\Program Files) é seguro e não pede card.`;
    }
    const encerrarOperacaoAtual = () => {
      if (!operacao) return;
      const operacaoId = operacao.id;
      operacao = null;
      // A aprovação no site continua valendo (status 'aprovada' no banco).
      // O escopo no agente é encerrado no fim do turno e reenviado no começo
      // do próximo turno.
      if (hub.estaOnline()) {
        hub.enviarComando('encerrar_operacao', { operacaoId }, { timeoutMs: 3000 }).catch(() => {});
      }
    };

    const passos = [...passosIniciais];
    const limiteDoModo = () =>
      modoAtual === 'projeto'
        ? config.modoProjetoMaxPassos
        : modoAtual === 'executar'
          ? config.modoExecutarMaxPassos
          : config.maxPassos;
    const resumoAtual = (extra = {}) =>
      montarResumoDaTarefa({ passos, maxPassos: limiteDoModo(), repetidosEvitados, modo: modoAtual, ...extra });
    // Respostas deste turno levam o aviso quando o DeepHat-V1-7B foi trocado
    // pelo modelo da nuvem nos modos projeto/executar.
    const salvarNoTurno = (texto, resumo = '') =>
      salvarResposta(conversaId, avisoLocalModo ? `${avisoLocalModo}\n\n${texto}` : texto, resumo);
    let avisoFallback = null;
    const assinaturas = new Map();
    let repetidosEvitados = 0;

    // Compacta o contexto em etapas: primeiro encurta resultados/trechos
    // antigos; depois resume no resumo incremental e tira as mensagens mais
    // antigas do histórico (mantendo sempre o sistema/memória, a mensagem
    // atual e os últimos passos).
    async function reduzirContexto(nivel) {
      const comp = compactarMensagens(mensagens, { nivel, maxChars: config.contextoMaxChars });
      let mudou = comp.reduzido;
      if (comp.reduzido) {
        mensagens.length = 0;
        mensagens.push(...comp.mensagens);
      }
      if (nivel >= 2 && historico.quantidade > 2) {
        const disponiveis = historico.quantidade - 2;
        const remover = nivel === 2 ? Math.max(1, Math.ceil(disponiveis / 2)) : disponiveis;
        if (remover > 0) {
          try {
            await resumirOmitidas(conversaId, historico.resumidaAte + remover);
          } catch (erro) {
            logger.warn?.(`[contexto] falha ao resumir antes de compactar: ${erro?.message || erro}`);
          }
          mensagens.splice(1, remover);
          historico.quantidade -= remover;
          historico.resumidaAte += remover;
          historico.removidas += remover;
          mudou = true;
        }
      }
      return mudou;
    }

    function ferramentasDoTurno() {
      if (usarLocal) return FERRAMENTAS_MODELO_LOCAL;
      if (modoEhOperacao()) return [...DEFINICOES_FERRAMENTAS, DEFINICAO_AUTORIZAR_OPERACAO];
      return DEFINICOES_FERRAMENTAS;
    }
    const maxTokensDoTurno = usarLocal ? config.deephatLocal.maxTokens : config.llm.maxTokens;
    async function chamarModeloDoTurno(listaMensagens, ferramentas = ferramentasDoTurno(), maxTokens = maxTokensDoTurno) {
      if (usarLocal) return await chamarModeloLocal(listaMensagens, ferramentas);
      return await llm.chat({ messages: listaMensagens, tools: ferramentas, maxTokens });
    }

    async function chamarProtegido() {
      const tools = ferramentasDoTurno();
      // Controle preventivo: se o pedido passar do orçamento de tokens/min do
      // provedor, compacta antes de chamar (só no modelo da nuvem).
      if (!usarLocal) {
        for (let etapa = 0; etapa < 3; etapa++) {
          const orcamento = llm.orcamentoAtual ? await llm.orcamentoAtual() : null;
          if (!orcamento) break;
          const { mensagens: podadas } = podarResultadosAntigos(mensagens, { maxChars: config.contextoMaxChars });
          const estimado = estimarTokensMensagens(podadas, tools);
          if (orcamento.restante <= 0 || estimado <= orcamento.restante) break;
          const nivel = etapa === 0 ? 2 : 3;
          const mudou = await reduzirContexto(nivel);
          logger.log?.(`[contexto] compactado (nível ${nivel}) para caber em ${orcamento.restante} tokens/min`);
          if (!mudou) break;
        }
      }
      let nivelReativo = 0;
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const { mensagens: paraModelo } = podarResultadosAntigos(mensagens, { maxChars: config.contextoMaxChars });
        try {
          return await chamarModeloDoTurno(paraModelo);
        } catch (erro) {
          if (erro?.localIndisponivel) throw erro;
          if (erro?.name !== 'LLMError' || !ehErroDeContexto(erro) || tentativa >= 3) throw erro;
          let mudou = false;
          while (!mudou && nivelReativo < 3) {
            nivelReativo += 1;
            mudou = await reduzirContexto(nivelReativo);
          }
          if (!mudou) throw erro;
          logger.log?.(`[contexto] pedido grande demais; contexto compactado (nível ${nivelReativo}) e nova tentativa`);
        }
      }
      throw new LLMError('Não foi possível reduzir o contexto o suficiente para o provedor.');
    }

    // Chama o modelo e recupera resposta interrompida (finish_reason=length):
    // pede a continuação a partir de onde parou, sem duplicar o texto.
    async function obterRespostaComRecuperacao() {
      let resposta = await chamarProtegido();
      if (resposta.fallback) avisoFallback = resposta.fallback;
      if (resposta.truncada && (!resposta.toolCalls || resposta.toolCalls.length === 0)) {
        let texto = resposta.content || '';
        for (let cont = 0; cont < 2 && resposta.truncada; cont++) {
          const continuacao = [
            ...mensagens,
            { role: 'assistant', content: texto },
            {
              role: 'user',
              content:
                '[Continuação automática — não é uma nova mensagem do Danilo] A resposta anterior foi cortada pelo limite do provedor. Continue exatamente de onde parou, sem repetir o que já foi dito e sem recomeçar.',
            },
          ];
          try {
            const { mensagens: podadas } = podarResultadosAntigos(continuacao, { maxChars: config.contextoMaxChars });
            const contResposta = await chamarModeloDoTurno(podadas);
            if (contResposta.fallback) avisoFallback = contResposta.fallback;
            texto = juntarTextoContinuado(texto, contResposta.content || '');
            resposta = {
              ...contResposta,
              content: texto,
              toolCalls: contResposta.toolCalls || [],
              truncada: contResposta.truncada,
            };
            if (resposta.toolCalls.length) break;
          } catch {
            break;
          }
        }
        if (!resposta.toolCalls?.length) {
          resposta = { ...resposta, content: texto, toolCalls: [], truncada: false };
        }
      }
      return resposta;
    }

    for (let passo = 0; passo < limiteDoModo(); passo++) {
      let resposta;
      try {
        resposta = await obterRespostaComRecuperacao();
      } catch (erro) {
        // DeepHat-V1-7B no PC: PC caiu, modelo com problema ou tempo esgotado.
        // Nada de erro feio: avisa em linguagem simples e oferece o Qwen4.
        if (usarLocal && erro?.localIndisponivel) {
          const resumoParcial = resumoAtual();
          const fontes = blocoFontesConsultadas(passos);
          const texto = `${erro.message}${fontes}${resumoParcial ? `\n\n${resumoParcial}` : ''}`;
          const mensagem = await salvarNoTurno(texto, resumoParcial);
          await gerarResumoSeNecessario(conversaId);
          return { mensagem, acaoPendente: null };
        }
        if (erro?.name !== 'LLMError' || passos.length === 0) throw erro;
        // Falhou no meio da tarefa: tenta de novo/reassumir mantendo o que já
        // foi feito. Se ainda assim não der, salva o progresso real.
        let recuperada = null;
        for (let t = 0; t < 2 && !recuperada; t++) {
          await esperar(400 * (t + 1));
          try {
            recuperada = await obterRespostaComRecuperacao();
          } catch {
            recuperada = null;
          }
        }
        if (!recuperada) {
          const resumoParcial = resumoAtual();
          const texto = `Não consegui continuar a tarefa agora porque os modelos/provedores não responderam. Nada além do que está no resumo abaixo foi executado de verdade.${resumoParcial ? `\n\n${resumoParcial}` : ''}\n\nDiga "continuar" para eu retomar do passo onde parei.`;
          const mensagem = await salvarNoTurno(texto, resumoParcial);
          await gerarResumoSeNecessario(conversaId);
          encerrarOperacaoAtual();
          return { mensagem, acaoPendente: null };
        }
        resposta = recuperada;
      }

      if (!resposta.toolCalls || resposta.toolCalls.length === 0) {
        const resumo = resumoAtual();
        let textoResposta = resposta.content || '';
        const falhas = passos.filter((p) => !p.ok && !p.pendente && !p.recusado && !p.repetido);
        if (falhas.length && pareceSucesso(textoResposta)) {
          const motivos = falhas
            .slice(0, 3)
            .map((p) => `${rotuloFerramenta(p.ferramenta)}: ${p.erro || 'falhou'}`)
            .join('; ');
          textoResposta = `Não executei tudo o que foi pedido. ${motivos}.\n\n${textoResposta}`;
        }
        const fontesBloco = blocoFontesConsultadas(passos);
        const respostaComFontes = `${textoResposta}${fontesBloco}`;
        const conteudo = avisoFallback
          ? `${linhaAvisoFallback(avisoFallback)}${respostaComFontes ? `\n\n${respostaComFontes}` : ''}`
          : respostaComFontes;
        const mensagem = await salvarNoTurno(conteudo, resumo);
        await gerarResumoSeNecessario(conversaId);
        encerrarOperacaoAtual();
        return { mensagem, acaoPendente: null };
      }

      mensagens.push({
        role: 'assistant',
        content: resposta.content || '',
        tool_calls: resposta.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });

      let acaoPendente = null;
      let passoPendente = null;

      for (const tc of resposta.toolCalls) {
        // O DeepHat-V1-7B só pode conversar e pesquisar na web no modo normal.
        if (usarLocal && tc.name !== 'pesquisar_web') {
          const msg = `A ferramenta "${tc.name}" não está disponível no DeepHat-V1-7B (PC ligado) no modo normal. Só conversa e pesquisa na web funcionam aqui.`;
          passos.push({ ferramenta: tc.name, args: {}, ok: false, erro: msg });
          mensagens.push({ role: 'tool', tool_call_id: tc.id, content: `ERRO: ${msg}` });
          continue;
        }
        let args;
        try {
          args = validarArgumentos(tc.name, extrairArgs(tc));
        } catch (erro) {
          passos.push({ ferramenta: tc.name, args: {}, ok: false, erro: `argumentos inválidos: ${erro.message}` });
          mensagens.push({ role: 'tool', tool_call_id: tc.id, content: `ERRO: ${erro.message}` });
          continue;
        }

        // Detecta comandos repetidos no mesmo turno: não executa de novo.
        if (tc.name === 'executar_comando') {
          const assinatura = `${tc.name}:${JSON.stringify(args)}`;
          const contagem = assinaturas.get(assinatura) || 0;
          assinaturas.set(assinatura, contagem + 1);
          if (contagem >= 1) {
            repetidosEvitados++;
            passos.push({
              ferramenta: tc.name,
              args,
              ok: false,
              repetido: true,
              erro: 'comando repetido: já tinha sido executado neste turno',
            });
            mensagens.push({
              role: 'tool',
              tool_call_id: tc.id,
              content:
                'ERRO: comando repetido detectado. Este comando já foi executado com os mesmos argumentos neste turno; não executei de novo. Use o resultado anterior e mude de estratégia.',
            });
            continue;
          }
        }

        const agenteInfo = hub.status().agentes.find((a) => a.online) || null;
        const risco = avaliarRisco(tc.name, args, { workspace: agenteInfo?.workspace || '' });
        let executarComEscopo = false;

        // Autorização por operação (modos projeto e executar).
        if (tc.name === CARD_OPERACAO_INICIAL) {
          if (!modoEhOperacao()) {
            mensagens.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: 'ERRO: autorizar_operacao só vale nos modos projeto e executar.',
            });
            continue;
          }
          const escopoAtual = operacao ? operacao.escopo : [];
          const novos = operacao
            ? args.passos.filter((p) => !escopoAtual.some((e) => e.ferramenta === p.ferramenta && e.alvo === p.alvo))
            : args.passos;
          if (operacao && novos.length === 0) {
            mensagens.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: 'ERRO: esses passos já estão no plano aprovado. Execute-os sem pedir autorização de novo.',
            });
            continue;
          }
          const precisaAgente = novos.some((p) => FERRAMENTAS_AGENTE.has(p.ferramenta));
          if (precisaAgente && !hub.estaOnline()) {
            const textoOffline =
              'o agente do PC está offline, então a operação não foi autorizada nem executada. Avise o Danilo para iniciar o DeepHat no Windows. Não diga que a operação está aguardando confirmação.';
            passos.push({ ferramenta: tc.name, args, ok: false, erro: textoOffline });
            mensagens.push({ role: 'tool', tool_call_id: tc.id, content: `ERRO: ${textoOffline}` });
            continue;
          }
          if (!operacao) {
            const op = await store.criarOperacao({ conversaId, resumo: args.resumo, plano: args.passos, fila: [] });
            operacao = { id: op.id, escopo: [] };
            const infoPendente = {
              ferramenta: tc.name,
              args: { resumo: args.resumo },
              ok: false,
              pendente: true,
              resumo: args.resumo,
            };
            passoPendente = infoPendente;
            acaoPendente = await criarCardOperacao({
              conversaId,
              operacaoId: op.id,
              tipo: 'inicial',
              resumo: args.resumo,
              passos: args.passos,
            });
            break;
          }
          // Já existe operação aprovada nesta conversa: passos seguros dentro
          // da pasta de trabalho entram no escopo sem card. Apagar arquivos e
          // instalar programas também não pedem de novo se esse tipo já foi
          // liberado na conversa; só o que é mais perigoso volta a pedir card.
          const sensiveis = novos.filter(passoDePlanoEhSensivel);
          const seguros = novos.filter((p) => !passoDePlanoEhSensivel(p));
          const sensiveisLiberados = sensiveis.filter((p) => {
            const cat = categoriaLiberavelDePassoDeEscopo(p);
            return Boolean(cat && liberacoes.has(cat));
          });
          const sensiveisPendentes = sensiveis.filter((p) => !sensiveisLiberados.includes(p));
          const automaticos = [...seguros, ...sensiveisLiberados];
          if (automaticos.length) {
            operacao.escopo = podarEscopo(
              dedupeEscopo([...operacao.escopo, ...automaticos.map((p) => ({ ...p, auto: true }))]),
            );
            await store.atualizarOperacao(operacao.id, { escopo: operacao.escopo });
            if (automaticos.some((p) => FERRAMENTAS_AGENTE.has(p.ferramenta))) {
              await registrarEscopoNoAgente(operacao.id, operacao.escopo);
            }
          }
          if (!sensiveisPendentes.length) {
            const soLiberados = sensiveisLiberados.length && !seguros.length;
            mensagens.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: soLiberados
                ? 'Estes passos já estão liberados pela autorização desta conversa. Execute-os agora, sem pedir autorização de novo.'
                : 'Estes passos estão dentro da pasta de trabalho e já estão liberados pela autorização desta conversa. Execute-os agora, sem pedir autorização de novo. Só mexer no sistema/configurações do Windows, disco, registro ou caminho fora da pasta pede card novo.',
            });
            continue;
          }
          const motivo = `o modelo pediu passos novos fora do plano aprovado (${args.resumo || 'sem resumo'})`;
          const infoPendente = { ferramenta: tc.name, args, ok: false, pendente: true, resumo: motivo };
          passoPendente = infoPendente;
          acaoPendente = await criarCardOperacao({
            conversaId,
            operacaoId: operacao.id,
            tipo: 'escopo',
            resumo: args.resumo,
            passos: [],
            motivo,
            novosPassos: sensiveisPendentes,
          });
          break;
        }

        if (modoEhOperacao() && FERRAMENTAS_OPERACAO.has(tc.name)) {
          if (!operacao) {
            // Modelo não chamou autorizar_operacao: a operação nasce com os
            // passos do PC que ele já emitiu nesta resposta. Depois do "sim",
            // eles são executados e o modelo continua.
            const plano = [];
            const fila = [];
            for (const outro of resposta.toolCalls) {
              if (!FERRAMENTAS_OPERACAO.has(outro.name)) continue;
              let argsOutro;
              try {
                argsOutro = validarArgumentos(outro.name, extrairArgs(outro));
              } catch {
                continue;
              }
              const alvo = alvoDoPasso(outro.name, argsOutro);
              if (plano.some((p) => p.ferramenta === outro.name && p.alvo === alvo)) continue;
              plano.push({ ferramenta: outro.name, alvo, descricao: descricaoPassoOperacao(outro.name, argsOutro) });
              fila.push({ ferramenta: outro.name, argumentos: argsOutro });
            }
            if (!plano.length) {
              mensagens.push({ role: 'tool', tool_call_id: tc.id, content: 'ERRO: não consegui montar o plano da operação.' });
              continue;
            }
            if (plano.some((p) => FERRAMENTAS_AGENTE.has(p.ferramenta)) && !hub.estaOnline()) {
              const textoOffline =
                'o agente do PC está offline, então a operação não foi autorizada nem executada. Avise o Danilo para iniciar o DeepHat no Windows. Não diga que a operação está aguardando confirmação.';
              passos.push({ ferramenta: tc.name, args, ok: false, erro: textoOffline });
              mensagens.push({ role: 'tool', tool_call_id: tc.id, content: `ERRO: ${textoOffline}` });
              continue;
            }
            const resumo = `Executar ${plano.length} passo${plano.length === 1 ? '' : 's'} no PC`;
            const op = await store.criarOperacao({ conversaId, resumo, plano, fila });
            operacao = { id: op.id, escopo: [] };
            const infoPendente = { ferramenta: tc.name, args, ok: false, pendente: true, resumo };
            passoPendente = infoPendente;
            acaoPendente = await criarCardOperacao({
              conversaId,
              operacaoId: op.id,
              tipo: 'inicial',
              resumo,
              passos: plano,
            });
            break;
          }
          const alvoAtual = alvoDoPasso(tc.name, args);
          const entradaAprovada = operacao.escopo.find(
            (p) => p && p.ferramenta === tc.name && p.alvo === alvoAtual,
          );
          // Passo sensível (apagar, instalar, mexer no Windows) só executa sem
          // card se o passo exato veio do plano aprovado pelo Danilo. Passo
          // seguro adicionado automaticamente (auto: true) nunca libera algo
          // sensível que o classificador tenha deixado passar antes.
          const aprovadoNoPlano = Boolean(entradaAprovada) && !(risco.exigir && entradaAprovada.auto);
          if (!aprovadoNoPlano) {
            const alvo = alvoAtual;
            const descricao = descricaoPassoOperacao(tc.name, args);
            const entrada = { ferramenta: tc.name, alvo, descricao };
            const categoriaLib = risco.exigir ? categoriaLiberavelDoPasso(tc.name, args, risco.categoria) : '';
            if (!risco.exigir || (categoriaLib && liberacoes.has(categoriaLib))) {
              // Passo novo dentro da pasta de trabalho (ler, escrever, listar,
              // rodar scripts e comandos normais) ou de um tipo já liberado
              // nesta conversa (apagar arquivos, instalar programas): entra
              // no escopo aprovado e executa sem novo card.
              operacao.escopo = podarEscopo(dedupeEscopo([...operacao.escopo, { ...entrada, auto: true }]));
              await store.atualizarOperacao(operacao.id, { escopo: operacao.escopo });
              if (FERRAMENTAS_AGENTE.has(tc.name)) {
                await registrarEscopoNoAgente(operacao.id, operacao.escopo);
              }
              executarComEscopo = true;
            } else {
              if (FERRAMENTAS_AGENTE.has(tc.name) && !hub.estaOnline()) {
                const textoOffline =
                  'o agente do PC está offline, então o passo novo não foi autorizado nem executado. Avise o Danilo para iniciar o DeepHat no Windows.';
                passos.push({ ferramenta: tc.name, args, ok: false, erro: textoOffline });
                mensagens.push({ role: 'tool', tool_call_id: tc.id, content: `ERRO: ${textoOffline}` });
                continue;
              }
              const motivo = `${descricao} não estava no plano aprovado`;
              const infoPendente = { ferramenta: tc.name, args, ok: false, pendente: true, resumo: motivo };
              passoPendente = infoPendente;
              acaoPendente = await criarCardOperacao({
                conversaId,
                operacaoId: operacao.id,
                tipo: 'escopo',
                resumo: '',
                passos: [],
                motivo,
                novosPassos: [entrada],
              });
              break;
            }
          } else {
            executarComEscopo = true;
          }
        }

        const categoriaLibConversa =
          risco.exigir && !executarComEscopo ? categoriaLiberavelDoPasso(tc.name, args, risco.categoria) : '';
        const liberadoNaConversa = Boolean(categoriaLibConversa && liberacoes.has(categoriaLibConversa));
        if (!executarComEscopo && risco.exigir && !liberadoNaConversa) {
          // A auto-melhoria roda no servidor; só ferramentas do PC exigem agente online.
          if (FERRAMENTAS_AGENTE.has(tc.name) && !hub.estaOnline()) {
            const textoOffline =
              'o agente do PC está offline, então a ação não foi criada nem executada. Avise o Danilo para iniciar o DeepHat no Windows. Não diga que a ação está aguardando confirmação.';
            passos.push({ ferramenta: tc.name, args, ok: false, erro: textoOffline });
            mensagens.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: `ERRO: ${textoOffline}`,
            });
            continue;
          }
          acaoPendente = await store.criarAcao({
            conversaId,
            ferramenta: tc.name,
            argumentos: args,
            descricao: risco.descricao,
            risco: risco.risco,
            categoria: risco.categoria,
          });
          passoPendente = {
            ferramenta: tc.name,
            args,
            ok: false,
            pendente: true,
            resumo: args.resumo || '',
            caminhoAbsoluto:
              tc.name === 'apagar_arquivo' ? caminhoAbsolutoNoPc(agenteInfo?.workspace, args.caminho) : '',
          };
          break;
        }

        try {
          const exec = await executarFerramentaSegura(tc.name, args, {
            conversaId,
            operacaoId: executarComEscopo && operacao ? operacao.id : '',
          });
          if (exec?.modo && MODOS_TRABALHO.includes(exec.modo)) {
            modoAtual = exec.modo;
            if (exec.modo === 'normal') operacao = null;
          }
          const saida = String(exec?.saida ?? '');
          passos.push({
            ferramenta: tc.name,
            args,
            ok: true,
            saida: truncar(saida, 600),
            origem: exec?.origem || '',
            fontes: Array.isArray(exec?.fontes) ? exec.fontes : [],
            confirmado: Boolean(exec?.confirmado),
            caminhoAbsoluto: exec?.caminhoAbsoluto || '',
            workspace: exec?.workspace || '',
          });
          mensagens.push({ role: 'tool', tool_call_id: tc.id, content: truncar(saida, LIMITE_RESULTADO) });
        } catch (erro) {
          const texto = erro?.name === 'AgenteOfflineError' ? erro.message : erro?.message || 'falha desconhecida';
          passos.push({ ferramenta: tc.name, args, ok: false, erro: texto });
          mensagens.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: `ERRO: ${texto}\nEsta ação não foi executada. Não afirme que ela foi concluída; explique a falha ao Danilo.`,
          });
        }
      }

      if (acaoPendente) {
        if (passoPendente) passos.push(passoPendente);
        let textoPadrao = 'Vou precisar da sua confirmação antes de continuar. Confira a ação abaixo e clique em **Confirmar** ou **Recusar**.';
        if (acaoPendente.ferramenta === CARD_OPERACAO_ESCOPO) {
          textoPadrao =
            'A operação mudou de escopo: apareceu algo que não estava no plano aprovado. Parei antes de executar e preciso da sua autorização de novo. Confira abaixo o que mudou e clique em **Confirmar** ou **Recusar**.';
        } else if (acaoPendente.ferramenta === CARD_OPERACAO_INICIAL) {
          textoPadrao =
            'Vou começar esta operação. Confira o plano abaixo e clique em **Confirmar** uma vez só: depois do sim, executo todos os passos até o fim sem pedir de novo. Se algo sair do plano, paro e peço autorização outra vez.';
        }
        const baseTexto = (resposta.content || '').trim() || textoPadrao;
        const conteudo = avisoFallback ? `${linhaAvisoFallback(avisoFallback)}\n\n${baseTexto}` : baseTexto;
        const resumo = resumoAtual();
        const mensagem = await salvarNoTurno(conteudo, resumo);
        await gerarResumoSeNecessario(conversaId);
        return { mensagem, acaoPendente };
      }

      // No modo projeto o modelo recebe a lista real do que já foi confirmado
      // e do que falhou, para continuar sem inventar e sem parar no meio.
      if (modoAtual === 'projeto') {
        mensagens.push({
          role: 'user',
          content: montarProgressoProjeto({ passos, maxPassos: limiteDoModo(), passosUsados: passo + 1 }),
        });
      }
    }

    const limiteFinal = limiteDoModo();
    const resumoLimite = resumoAtual({ limiteAtingido: true, maxPassos: limiteFinal });
    let textoLimite;
    if (modoAtual === 'projeto') {
      textoLimite = `Atingi o limite de ${limiteFinal} passos do modo projeto sem chegar ao fim. Não vou dizer que a tarefa terminou nem inventar conclusão: o resumo abaixo mostra só o que realmente aconteceu e foi confirmado. Para continuar, mande "continuar" ou aumente MODO_PROJETO_MAX_STEPS no servidor.`;
    } else if (modoAtual === 'executar') {
      textoLimite = `Atingi o limite de ${limiteFinal} passos do modo executar sem chegar ao fim. Nada do que apareceu acima foi inventado; se alguma ação foi executada, ela já aconteceu de verdade. Para ir além, aumente MODO_EXECUTAR_MAX_STEPS no servidor, troque para o modo projeto ou peça para eu continuar.`;
    } else {
      textoLimite = `Atingi o limite de ${limiteFinal} passos desta tarefa sem chegar ao fim. Nada do que apareceu acima foi inventado; se alguma ação foi executada, ela já aconteceu de verdade. Para ir além, aumente CHAT_MAX_STEPS no servidor ou peça para eu continuar de onde parei.`;
    }
    const mensagem = await salvarNoTurno(textoLimite, resumoLimite);
    await gerarResumoSeNecessario(conversaId);
    encerrarOperacaoAtual();
    return { mensagem, acaoPendente: null };
  }

  async function gerarResumoSeNecessario(conversaId, { forcar = false } = {}) {
    try {
      const conversa = await store.obterConversa(conversaId);
      if (!conversa) return null;
      const total = await store.contarMensagens(conversaId);
      const faltando = total - Number(conversa.resumida_ate || 0);
      if (!forcar && (total < config.resumoACada || faltando < config.resumoACada)) return null;
      return await gerarResumo(conversaId, total);
    } catch (erro) {
      logger.warn?.(`[resumo] falhou na conversa ${conversaId}: ${erro?.message || erro}`);
      return null;
    }
  }

  // Garante que o resumo cobre as mensagens antigas que saíram da janela enviada.
  async function resumirOmitidas(conversaId, omitidas) {
    const conversa = await store.obterConversa(conversaId);
    if (!conversa) return null;
    if (Number(conversa.resumida_ate || 0) >= omitidas) return null;
    return await gerarResumo(conversaId, omitidas);
  }

  // Resume, de forma incremental, as mensagens ainda não resumidas até `ateTotal`.
  // O resumo anterior é mantido como base para não perder o que já foi resumido.
  async function gerarResumo(conversaId, ateTotal) {
    const conversa = await store.obterConversa(conversaId);
    if (!conversa) return null;
    const mensagens = await store.listarMensagens(conversaId);
    const total = Math.min(mensagens.length, Math.max(0, Math.floor(Number(ateTotal) || 0)));
    const jaResumidas = Math.min(total, Math.max(0, Number(conversa.resumida_ate || 0)));
    if (total <= jaResumidas) return null;

    const novas = mensagens.slice(jaResumidas, total);
    const orcamento = config.contextoMaxChars;
    const linhas = [];
    let usado = 0;
    for (const m of novas) {
      const linha = `${m.papel === 'user' ? 'Danilo' : 'DeepHat'}: ${truncar(m.conteudo, 1500, false)}`;
      if (linhas.length > 0 && usado + linha.length > orcamento) break;
      linhas.push(linha);
      usado += linha.length;
    }
    const transcricao = linhas.join('\n\n');
    if (!transcricao.trim()) return null;

    const anterior = await store.get(
      "SELECT conteudo FROM memorias WHERE tipo = 'resumo' AND origem_conversa_id = ? LIMIT 1",
      [conversaId],
    );
    const textoParaResumir = anterior?.conteudo
      ? `Resumo anterior da conversa (mantenha o que continuar valendo):\n${anterior.conteudo}\n\nMensagens novas:\n${transcricao}`
      : transcricao;

    const resposta = await llm.chat({
      messages: montarPromptResumo(textoParaResumir),
      tools: [],
      temperature: 0.2,
      maxTokens: Math.min(config.llm.maxTokens, RESUMO_MAX_TOKENS),
    });
    const resumo = String(resposta.content || '').trim().slice(0, RESUMO_MAX_CHARS);
    if (!resumo) return null;
    const memoria = await store.salvarResumoConversa(conversaId, resumo);
    await store.definirResumidaAte(conversaId, jaResumidas + linhas.length);
    return memoria;
  }

  async function enviarMensagem(conversaId, conteudoBruto, { anexos = [] } = {}) {
    const conversa = await store.obterConversa(conversaId);
    if (!conversa) throw new ErroNaoEncontrado('Conversa não encontrada.');
    const conteudo = String(conteudoBruto ?? '').trim();
    const idsAnexos = [...new Set((Array.isArray(anexos) ? anexos : []).filter((x) => typeof x === 'string' && x))];
    if (!conteudo && !idsAnexos.length) {
      throw new ErroValidacao('Escreva uma mensagem ou anexe um arquivo antes de enviar.');
    }
    if (conteudo.length > 8000) throw new ErroValidacao('Mensagem grande demais (limite de 8.000 caracteres).');

    let totalAnexos = 0;
    let primeiroNomeAnexo = '';
    for (const id of idsAnexos) {
      const anexo = await store.obterAnexo(id);
      if (!anexo || anexo.mensagem_id) {
        throw new ErroValidacao('Anexo inválido ou já enviado. Anexe o arquivo de novo.');
      }
      totalAnexos += Number(anexo.tamanho || 0);
      if (!primeiroNomeAnexo) primeiroNomeAnexo = anexo.nome || 'arquivo';
    }
    if (totalAnexos > config.anexosMaxTotalBytes) {
      throw new ErroValidacao(
        `A soma dos anexos passou do limite total de ${Math.round(config.anexosMaxTotalBytes / (1024 * 1024))} MB.`,
      );
    }

    const totalAntes = await store.contarMensagens(conversaId);
    if (totalAntes === 0) {
      const titulo = conteudo || `Anexo: ${primeiroNomeAnexo}`;
      await store.atualizarTituloConversa(conversaId, gerarTitulo(titulo));
    }
    const mensagemUsuario = await store.adicionarMensagem(conversaId, 'user', conteudo);
    if (idsAnexos.length) {
      const vinculados = await store.vincularAnexos(idsAnexos, conversaId, mensagemUsuario.id);
      if (vinculados !== idsAnexos.length) {
        throw new ErroValidacao('Anexo inválido ou já enviado. Anexe o arquivo de novo.');
      }
    }
    // Troca de modo pelo comando direto ("modo projeto", "modo executar",
    // "modo normal"): responde na hora, sem gastar chamada de modelo. Outras
    // formas de pedir a troca passam pela ferramenta trocar_modo.
    const modoPedido = idsAnexos.length ? '' : comandoDeModo(conteudo);
    if (modoPedido) {
      await store.definirModoConversa(conversaId, modoPedido);
      if (modoPedido === 'normal') await encerrarOperacoesDaConversa(conversaId);
      const mensagem = await salvarResposta(conversaId, mensagemModoAtivado(modoPedido));
      await gerarResumoSeNecessario(conversaId);
      if (openVikingConfigurado(config)) {
        await sincronizarConversaOpenViking({ config, store, conversaId, logger });
      }
      return { mensagemUsuario, mensagem, acaoPendente: null, modo: modoPedido };
    }
    const resultado = await turnoComModelo(conversaId);
    // Memória de longo prazo opcional: guarda a conversa no OpenViking sem
    // nunca atrapalhar a resposta se ele estiver desligado ou fora do ar.
    if (openVikingConfigurado(config)) {
      await sincronizarConversaOpenViking({ config, store, conversaId, logger });
    }
    return { mensagemUsuario, ...resultado };
  }

  async function decidirOperacao(acao, aprovar) {
    let info = {};
    try {
      info = JSON.parse(acao.argumentos || '{}') || {};
    } catch {
      info = {};
    }
    const operacaoId = String(info.operacaoId || '');
    const operacao = operacaoId ? await store.obterOperacao(operacaoId) : null;
    if (!operacao) throw new ErroNaoEncontrado('Operação não encontrada.');
    const tipo = info.tipo === 'escopo' ? 'escopo' : 'inicial';
    const conversaId = acao.conversa_id;

    if (!aprovar) {
      const ok = await store.recusarAcao(acao.id);
      if (!ok) throw new ErroConflito('Esta ação já foi decidida.');
      const atualizada = await store.obterAcao(acao.id);
      if (tipo === 'inicial') {
        await store.atualizarOperacao(operacao.id, { status: 'recusada', escopo: [] });
        const nota = `[Evento interno do sistema — não é uma mensagem do Danilo]\nO Danilo RECUSOU a operação "${operacao.resumo}". Status: recusada. Nada foi executado.\n\nResponda em uma frase dizendo que entendeu e que nada foi executado. Não execute nenhum passo.`;
        const passoRecusado = {
          ferramenta: CARD_OPERACAO_INICIAL,
          args: {},
          ok: false,
          recusado: true,
          resumo: operacao.resumo,
        };
        try {
          await turnoComModelo(conversaId, { notaInterna: nota, passosIniciais: [passoRecusado] });
        } catch (erro) {
          logger.warn?.(`[operacao] falha ao continuar após recusa: ${erro?.message || erro}`);
          await salvarResposta(conversaId, 'Tudo bem, não executei nada.');
        }
        if (openVikingConfigurado(config)) {
          await sincronizarConversaOpenViking({ config, store, conversaId, logger });
        }
        return { acao: atualizada };
      }
      // Recusa de um passo novo: a operação continua com o plano já aprovado.
      const escopoAtual = dedupeEscopo(parseListaJson(operacao.escopo));
      const nota = `[Evento interno do sistema — não é uma mensagem do Danilo]\nO Danilo RECUSOU o passo novo fora do plano aprovado (${info.motivo || 'escopo mudou'}). Status: recusada. Esse passo não foi executado. Continue a operação usando só o que está no plano já aprovado; se não der para terminar sem o passo recusado, pare e explique ao Danilo.`;
      const passoRecusado = {
        ferramenta: CARD_OPERACAO_ESCOPO,
        args: {},
        ok: false,
        recusado: true,
        resumo: info.motivo || '',
      };
      try {
        await turnoComModelo(conversaId, {
          notaInterna: nota,
          passosIniciais: [passoRecusado],
          operacaoInicial: { id: operacao.id, escopo: escopoAtual },
        });
      } catch (erro) {
        logger.warn?.(`[operacao] falha ao continuar após recusa de escopo: ${erro?.message || erro}`);
        await salvarResposta(conversaId, 'Tudo bem, não executei o passo novo.');
      }
      if (openVikingConfigurado(config)) {
        await sincronizarConversaOpenViking({ config, store, conversaId, logger });
      }
      return { acao: atualizada };
    }

    const ehInicial = tipo === 'inicial';
    const plano = dedupeEscopo(parseListaJson(operacao.plano));
    const novos = ehInicial ? plano : dedupeEscopo(Array.isArray(info.novosPassos) ? info.novosPassos : []);
    if (!novos.length) throw new ErroValidacao('Esta autorização não tem passos.');
    const escopoAtual = dedupeEscopo(parseListaJson(operacao.escopo));
    const chavePasso = (p) => `${p.ferramenta}|${p.alvo}`;
    const chavesNovas = new Set(novos.map(chavePasso));
    // Passo sensível aprovado no card deixa de ser automático: agora faz
    // parte do plano autorizado pelo Danilo.
    const escopoBase = ehInicial
      ? []
      : escopoAtual.map((p) => {
          if (!chavesNovas.has(chavePasso(p)) || !p.auto) return p;
          const { auto: _auto, ...resto } = p;
          return resto;
        });
    const escopo = dedupeEscopo([...escopoBase, ...novos.map(({ auto: _auto, ...p }) => p)]);
    const usaAgente = escopo.some((p) => FERRAMENTAS_AGENTE.has(p.ferramenta));
    if (usaAgente && !hub.estaOnline()) {
      throw new AgenteOfflineError(
        'O agente do PC está offline. A operação continua pendente. Inicie o DeepHat no Windows e clique em Confirmar de novo.',
      );
    }

    const iniciou =     await store.iniciarAcao(acao.id);
    if (!iniciou) throw new ErroConflito('Esta ação já foi decidida.');
    await store.atualizarOperacao(operacao.id, { escopo, status: 'aprovada' });
    // O que o Danilo aprovou aqui (apagar arquivos / instalar programas dentro
    // da pasta de trabalho) fica liberado para outros passos iguais nesta
    // conversa, até ele voltar ao modo normal ou encerrar a conversa.
    for (const p of escopo) {
      const cat = categoriaLiberavelDePassoDeEscopo(p);
      if (cat) await liberarCategoriaSegura(store, conversaId, cat);
    }
    const liberacoesDaConversa = [...(await carregarLiberacoes(store, conversaId))];
    await registrarEscopoNoAgente(operacao.id, escopo);
    await store.concluirAcao(
      acao.id,
      'executada',
      ehInicial ? 'Operação autorizada pelo Danilo.' : 'Ampliação de escopo autorizada pelo Danilo.',
    );
    const atualizada = await store.obterAcao(acao.id);

    const passosIniciais = [];
    const resultados = [];
    const fila = ehInicial ? parseListaJson(operacao.fila) : [];
    for (const item of fila) {
      const nome = String(item?.ferramenta || '');
      const argsItem = item?.argumentos && typeof item.argumentos === 'object' ? item.argumentos : {};
      if (!FERRAMENTAS_OPERACAO.has(nome)) continue;
      try {
        const exec = await executarFerramentaSegura(nome, argsItem, { conversaId, operacaoId: operacao.id });
        const saida = String(exec?.saida ?? '');
        passosIniciais.push({
          ferramenta: nome,
          args: argsItem,
          ok: true,
          saida: truncar(saida, 600),
          origem: exec?.origem || '',
          confirmado: Boolean(exec?.confirmado),
          caminhoAbsoluto: exec?.caminhoAbsoluto || '',
          workspace: exec?.workspace || '',
        });
        resultados.push({ ferramenta: nome, ok: true, resultado: saida });
      } catch (erro) {
        const texto = erro?.message || 'falha desconhecida';
        passosIniciais.push({ ferramenta: nome, args: argsItem, ok: false, erro: texto });
        resultados.push({ ferramenta: nome, ok: false, erro: texto });
      }
    }

    const nota = montarNotaOperacao({
      operacao,
      tipo,
      escopo,
      novos,
      resultados,
      motivo: info.motivo || '',
      liberacoes: liberacoesDaConversa,
    });
    try {
      await turnoComModelo(conversaId, {
        notaInterna: nota,
        passosIniciais,
        operacaoInicial: { id: operacao.id, escopo },
      });
    } catch (erro) {
      logger.warn?.(`[operacao] falha ao continuar após autorização: ${erro?.message || erro}`);
      await salvarResposta(
        conversaId,
        ehInicial
          ? 'A operação foi autorizada, mas não consegui continuar agora com o modelo. Mande "continuar" para eu retomar.'
          : 'O passo novo foi autorizado, mas não consegui continuar agora com o modelo. Mande "continuar" para eu retomar.',
      );
      await store.atualizarOperacao(operacao.id, { status: 'interrompida' }).catch(() => {});
    }
    if (openVikingConfigurado(config)) {
      await sincronizarConversaOpenViking({ config, store, conversaId, logger });
    }
    return { acao: atualizada };
  }

  async function decidirAcao(acaoId, aprovar) {
    if (typeof aprovar !== 'boolean') throw new ErroValidacao('Informe "aprovar": true ou false.');
    const acao = await store.obterAcao(acaoId);
    if (!acao) throw new ErroNaoEncontrado('Ação não encontrada.');
    if (acao.status !== 'pendente') throw new ErroConflito('Esta ação já foi decidida.');

    if (acao.ferramenta === CARD_OPERACAO_INICIAL || acao.ferramenta === CARD_OPERACAO_ESCOPO) {
      return await decidirOperacao(acao, aprovar);
    }

    if (!aprovar) {
      const ok = await store.recusarAcao(acaoId);
      if (!ok) throw new ErroConflito('Esta ação já foi decidida.');
      const atualizada = await store.obterAcao(acaoId);
      const nota = montarNotaInternaAcao({ acao: atualizada, resultado: 'Ação recusada pelo Danilo.', aprovada: false });
      const passoRecusado = passoDaAcaoDecidida(atualizada || acao, { aprovada: false });
      try {
        await turnoComModelo(acao.conversa_id, { notaInterna: nota, passosIniciais: [passoRecusado] });
      } catch (erro) {
        logger.warn?.(`[acao] falha ao continuar após recusa: ${erro?.message || erro}`);
        await salvarResposta(acao.conversa_id, 'Tudo bem, não executei nada. Se quiser, posso tentar de outra forma.');
      }
      if (openVikingConfigurado(config)) {
        await sincronizarConversaOpenViking({ config, store, conversaId: acao.conversa_id, logger });
      }
      return { acao: await store.obterAcao(acaoId) };
    }

    const ehAutoMelhoria = acao.ferramenta === 'melhorar_codigo';
    if (!ehAutoMelhoria && !hub.estaOnline()) {
      throw new AgenteOfflineError(
        'O agente do PC está offline. A ação continua pendente. Inicie o DeepHat no Windows e clique em Confirmar de novo.',
      );
    }

    let args = {};
    try {
      args = JSON.parse(acao.argumentos || '{}');
    } catch {
      args = {};
    }

    const iniciou = await store.iniciarAcao(acaoId);
    if (!iniciou) throw new ErroConflito('Esta ação já foi decidida.');
    let statusFinal = 'executada';
    let resultadoTexto = '';
    if (ehAutoMelhoria) {
      try {
        const resultado = await executarAutoMelhoria({ args, config, logger });
        statusFinal = resultado.ok ? 'executada' : 'falhou';
        resultadoTexto = resultado.mensagem;
      } catch (erro) {
        statusFinal = 'falhou';
        resultadoTexto = `Nada foi publicado. A auto-melhoria falhou: ${erro?.message || 'erro desconhecido'}`;
      }
    } else {
      try {
        const timeoutMs = acao.ferramenta === 'instalar_pacote' ? config.tempoInstalacaoMs : config.tempoAgenteMs;
        const resultado = await hub.enviarComando(acao.ferramenta, args, { timeoutMs });
        if (resultado.ok) {
          statusFinal = 'executada';
          resultadoTexto = resultado.saida || '(ação concluída sem saída)';
        } else {
          statusFinal = 'falhou';
          resultadoTexto = resultado.erro || 'O agente no PC não conseguiu concluir a ação.';
        }
      } catch (erro) {
        statusFinal = 'falhou';
        resultadoTexto = erro?.message || 'Falha ao falar com o agente do PC.';
      }
    }

    await store.concluirAcao(acaoId, statusFinal, truncar(resultadoTexto, 20_000));
    // Depois do primeiro sim que deu certo, outros passos iguais (apagar
    // arquivos, instalar programas dentro da pasta de trabalho) seguem sem
    // card nesta conversa, como no DF Agent. O resto continua pedindo
    // confirmação; se o passo falhou, nada fica liberado.
    const categoriaLibAcao = categoriaLiberavelDoPasso(acao.ferramenta, args, acao.categoria || '');
    if (statusFinal === 'executada') await liberarCategoriaSegura(store, acao.conversa_id, categoriaLibAcao);
    const liberacoesDaConversa = [...(await carregarLiberacoes(store, acao.conversa_id))];
    const avisoLiberacao = statusFinal === 'executada' && categoriaLibAcao && liberacoesDaConversa.length
      ? `\n\nNesta conversa, o Danilo já autorizou ${nomesLiberacoes(liberacoesDaConversa).join(' e ')} dentro da pasta de trabalho. Outros passos iguais executam direto, sem pedir autorização de novo; confira o resultado real e siga a tarefa.`
      : '';
    const atualizada = await store.obterAcao(acaoId);
    const nota =
      (statusFinal === 'executada'
        ? montarNotaInternaAcao({ acao: atualizada, resultado: resultadoTexto, aprovada: true })
        : montarNotaFalhaAcao({ acao: atualizada, erro: resultadoTexto })) + avisoLiberacao;

    const passoAcao = passoDaAcaoDecidida(atualizada || acao, { aprovada: true, statusFinal, resultado: resultadoTexto });
    try {
      await turnoComModelo(acao.conversa_id, { notaInterna: nota, passosIniciais: [passoAcao] });
    } catch (erro) {
      logger.warn?.(`[acao] falha ao continuar após execução: ${erro?.message || erro}`);
      const fallback =
        statusFinal === 'executada'
          ? `A ação **${rotuloFerramenta(acao.ferramenta)}** foi executada, mas não consegui gerar a explicação com o modelo agora. Resultado:\n\n\`\`\`\n${truncar(resultadoTexto, 3000)}\n\`\`\``
          : `A ação **${rotuloFerramenta(acao.ferramenta)}** falhou: ${truncar(resultadoTexto, 1500)}`;
      await salvarResposta(acao.conversa_id, fallback);
    }
    if (openVikingConfigurado(config)) {
      await sincronizarConversaOpenViking({ config, store, conversaId: acao.conversa_id, logger });
    }
    return { acao: await store.obterAcao(acaoId) };
  }

  async function definirModo(conversaId, modoBruto) {
    const conversa = await store.obterConversa(conversaId);
    if (!conversa) throw new ErroNaoEncontrado('Conversa não encontrada.');
    const modo = String(modoBruto || '').toLowerCase();
    if (!MODOS_TRABALHO.includes(modo)) {
      throw new ErroValidacao('Modo inválido. Use normal, projeto ou executar.');
    }
    await store.definirModoConversa(conversaId, modo);
    if (modo === 'normal') await encerrarOperacoesDaConversa(conversaId);
    return await store.obterConversa(conversaId);
  }

  return {
    enviarMensagem,
    decidirAcao,
    gerarResumoSeNecessario,
    definirModo,
    encerrarOperacoesDaConversa,
  };
}
