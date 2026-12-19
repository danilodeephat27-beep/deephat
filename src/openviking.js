// Ponte opcional com o OpenViking (https://github.com/volcengine/OpenViking).
//
// IMPORTANTE: o OpenViking é um projeto separado, licenciado em AGPLv3, e roda
// como servidor próprio (Python, porta 1933). Nada do código dele é copiado
// para dentro do DeepHat: aqui só existem chamadas HTTP à API pública dele.
// Sem OPENVIKING_URL, nada deste arquivo é usado e o DeepHat funciona igual.

const ROTULO = 'OpenViking';

function normalizarUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function truncar(texto, max) {
  const t = String(texto ?? '');
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1))}…`;
}

function cabecalhos(ov) {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (ov.apiKey) h.Authorization = `Bearer ${ov.apiKey}`;
  if (ov.account) h['X-OpenViking-Account'] = ov.account;
  if (ov.user) h['X-OpenViking-User'] = ov.user;
  return h;
}

async function pedir(ov, caminho, { metodo = 'GET', corpo, timeoutMs, fetchImpl = fetch } = {}) {
  const url = `${ov.url}${caminho}`;
  let resp;
  try {
    resp = await fetchImpl(url, {
      method: metodo,
      headers: cabecalhos(ov),
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(timeoutMs || ov.timeoutMs),
    });
  } catch (erro) {
    const motivo = erro?.name === 'TimeoutError' ? 'tempo esgotado' : 'sem conexão';
    throw new Error(`Não consegui falar com o ${ROTULO} em ${ov.url} (${motivo}).`);
  }
  let dados = null;
  const txt = await resp.text();
  try {
    dados = txt ? JSON.parse(txt) : null;
  } catch {
    dados = null;
  }
  if (!resp.ok || (dados && dados.status === 'error')) {
    const mensagem = dados?.error?.message || dados?.detail || `HTTP ${resp.status}`;
    const err = new Error(`${ROTULO} respondeu erro: ${String(mensagem).slice(0, 200)}`);
    err.status = resp.status;
    err.codigo = dados?.error?.code || '';
    throw err;
  }
  if (dados && typeof dados === 'object' && 'result' in dados) return dados.result;
  return dados;
}

export function openVikingConfigurado(config) {
  return Boolean(config?.openViking?.url);
}

/**
 * Estado do OpenViking para diagnóstico (sem expor chaves).
 */
export async function statusOpenViking(config, { fetchImpl = fetch } = {}) {
  const ov = config?.openViking;
  const base = {
    configurado: Boolean(ov?.url),
    disponivel: false,
    url: ov?.url || '',
    memoriaLonga: Boolean(ov?.url),
    busca: Boolean(ov?.url),
    salvar: Boolean(ov?.url && ov.salvar),
    erro: '',
  };
  if (!ov?.url) return base;
  try {
    const cab = {};
    if (ov.apiKey) cab.Authorization = `Bearer ${ov.apiKey}`;
    const resp = await fetchImpl(`${ov.url}/health`, {
      headers: cab,
      signal: AbortSignal.timeout(Math.min(ov.timeoutMs, 4000)),
    });
    base.disponivel = Boolean(resp.ok);
    if (!resp.ok) base.erro = `HTTP ${resp.status}`;
  } catch (erro) {
    base.erro = erro?.name === 'TimeoutError' ? 'tempo esgotado' : 'sem conexão';
  }
  return base;
}

/**
 * Busca memórias de longo prazo no OpenViking por significado (busca vetorial).
 * Devolve um texto curto para entrar no prompt de sistema; '' se não houver
 * nada, se o OpenViking estiver desligado ou se a busca falhar.
 */
export async function buscarMemoriasOpenViking(config, consulta, { fetchImpl = fetch, logger = null } = {}) {
  const ov = config?.openViking;
  const texto = String(consulta || '').trim();
  if (!ov?.url || !texto) return '';
  try {
    const resultado = await pedir(ov, '/api/v1/search/find', {
      metodo: 'POST',
      corpo: {
        query: truncar(texto, 2000),
        limit: ov.buscaLimite,
        context_type: ['memory'],
        read_content: true,
      },
      fetchImpl,
    });
    const itens = Array.isArray(resultado?.memories) ? resultado.memories : [];
    const linhas = [];
    const vistos = new Set();
    let usado = 0;
    for (const item of itens) {
      const uri = String(item?.uri || '');
      // Resumos de pasta (.overview.md / .abstract.md) não são memórias.
      if (/\/\.(overview|abstract)\.md$/i.test(uri)) continue;
      const conteudo = String(item?.content || item?.abstract || item?.overview || '').replace(/\s+/g, ' ').trim();
      if (!conteudo) continue;
      const chave = uri || conteudo;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      const linha = `- ${truncar(conteudo, 600)}`;
      if (usado + linha.length > ov.buscaMaxChars) break;
      linhas.push(linha);
      usado += linha.length;
    }
    return linhas.join('\n');
  } catch (erro) {
    logger?.warn?.(`[openviking] busca falhou: ${erro?.message || erro}`);
    return '';
  }
}

async function garantirSessao(ov, sessao, { fetchImpl }) {
  try {
    await pedir(ov, '/api/v1/sessions', {
      metodo: 'POST',
      corpo: { session_id: sessao },
      fetchImpl,
    });
  } catch (erro) {
    // Sessão já criada em um turno anterior: segue em frente.
    if (erro?.status === 409 || erro?.codigo === 'ALREADY_EXISTS') return;
    throw erro;
  }
}

/**
 * Envia ao OpenViking as mensagens novas de uma conversa (role user/assistant)
 * e faz commit de tempos em tempos para ele extrair memórias de longo prazo.
 * Nunca lança erro: se o OpenViking estiver fora, a conversa continua normal.
 */
export async function sincronizarConversaOpenViking({
  config,
  store,
  conversaId,
  logger = null,
  fetchImpl = fetch,
} = {}) {
  const ov = config?.openViking;
  if (!ov?.url || !ov.salvar) return { ok: true, pulado: true };
  const chaveAjuste = `openviking_sync_${conversaId}`;
  try {
    const mensagens = await store.listarMensagens(conversaId);
    let estado = { enviadas: 0, desdeCommit: 0 };
    const salvo = await store.obterAjuste(chaveAjuste);
    if (salvo?.valor) {
      try {
        const lido = JSON.parse(salvo.valor);
        estado = {
          enviadas: Number(lido.enviadas) || 0,
          desdeCommit: Number(lido.desdeCommit) || 0,
        };
      } catch {
        estado = { enviadas: 0, desdeCommit: 0 };
      }
    }
    const novas = mensagens
      .slice(estado.enviadas)
      .filter((m) => (m.papel === 'user' || m.papel === 'assistant') && String(m.conteudo || '').trim())
      .slice(0, 100);
    if (!novas.length) return { ok: true, enviadas: 0 };

    const sessao = `deephat-${conversaId}`;
    await garantirSessao(ov, sessao, { fetchImpl });
    const lote = novas.map((m) => ({
      role: m.papel,
      content: truncar(m.conteudo, 4000),
    }));
    await pedir(ov, `/api/v1/sessions/${encodeURIComponent(sessao)}/messages/batch`, {
      metodo: 'POST',
      corpo: { messages: lote },
      fetchImpl,
    });

    // Conta só mensagens que existiam até o corte (se a conversa passou de 100
    // mensagens novas, o resto entra na próxima sincronização).
    const indiceCorte = mensagens.findIndex((m) => m.id === novas.at(-1).id);
    const enviadasAgora = indiceCorte >= 0 ? indiceCorte + 1 : estado.enviadas + lote.length;
    estado.enviadas = enviadasAgora;
    estado.desdeCommit += lote.length;

    let commitFeito = false;
    if (estado.desdeCommit >= ov.commitCada) {
      await pedir(ov, `/api/v1/sessions/${encodeURIComponent(sessao)}/commit`, {
        metodo: 'POST',
        corpo: { keep_recent_count: 0 },
        fetchImpl,
      });
      estado.desdeCommit = 0;
      commitFeito = true;
    }
    await store.definirAjuste(chaveAjuste, JSON.stringify(estado));
    return { ok: true, enviadas: lote.length, commit: commitFeito };
  } catch (erro) {
    logger?.warn?.(`[openviking] não consegui salvar a conversa ${conversaId}: ${erro?.message || erro}`);
    return { ok: false, erro: erro?.message || 'falha ao falar com o OpenViking' };
  }
}
