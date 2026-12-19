// Pesquisa no GitHub: repositórios, trechos de código e detalhes de um
// repositório. Usa a API pública do GitHub (api.github.com) sem chave para
// repositórios e detalhes. A busca de código usa o GITHUB_TOKEN (opcional)
// quando existe; sem chave, procura os termos dentro dos arquivos do
// repositório informado, sem gastar a busca de código do GitHub.
// Sem dependências novas: usa o fetch nativo do Node.

const AGENTE = 'DeepHat';
const TEMPO_PADRAO_MS = 10_000;
const CACHE_MS = 5 * 60_000;
const MAX_PEDIDOS_POR_PESQUISA = 10;
const MAX_RESULTADOS = 5;
const MAX_TRECHOS_CODIGO = 6;
const EXTENSOES_TEXTO =
  /\.(md|markdown|txt|rst|js|mjs|cjs|jsx|ts|tsx|py|go|rb|php|java|kt|kts|c|h|cc|cpp|hpp|cs|rs|swift|sh|bash|zsh|ps1|bat|cmd|yml|yaml|toml|ini|conf|cfg|env|json|xml|html|htm|css|scss|sql|vue|svelte|dart|lua|pl|r|tex|gradle|dockerfile|makefile)$/i;
const CAMINHOS_IGNORADOS =
  /(^|\/)(node_modules|vendor|dist|build|out|target|\.git|\.github\/workflows|coverage|__pycache__|\.venv|venv)\//i;
const ARQUIVOS_IGNORADOS = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|cargo\.lock|poetry\.lock|go\.sum)$/i;

const cache = new Map();
const limites = new Map();

/** Limpa o cache e o estado de limite em memória (usado nos testes). */
export function limparCacheGithub() {
  cache.clear();
  limites.clear();
}

function chaveLimite(config) {
  const base = String(config?.autoMelhoria?.githubApiUrl || 'https://api.github.com').replace(/\/+$/, '');
  return `${base}|${config?.githubToken ? 'auth' : 'anon'}`;
}

function dataHoraBrasilia(ms) {
  try {
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

function dataCurta(iso) {
  if (!iso) return 'data desconhecida';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  } catch {
    return iso;
  }
}

function mensagemLimite(ateMs, temToken) {
  const quando = dataHoraBrasilia(ateMs);
  const extra = temToken
    ? ' O GITHUB_TOKEN tem um limite maior, mas também tem teto; espere o horário indicado.'
    : ' Sem GITHUB_TOKEN, a busca de repositórios é limitada a 10 pedidos por minuto e as outras consultas a 60 por hora. Configure GITHUB_TOKEN no servidor (Environment) para um limite maior.';
  return `O limite grátis do GitHub foi atingido. Tente de novo depois de ${quando} (horário de Brasília).${extra} Nada foi inventado e nenhuma pesquisa foi feita agora.`;
}

function normalizarRepositorio(valor) {
  let texto = String(valor || '').trim();
  if (!texto) return '';
  texto = texto
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const partes = texto.split('/').filter(Boolean);
  if (partes.length !== 2) return '';
  const [dono, repo] = partes;
  if (!/^[A-Za-z0-9_.-]+$/.test(dono) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return '';
  if (dono === '.' || dono === '..' || repo === '.' || repo === '..') return '';
  return `${dono}/${repo}`;
}

export function resumirLicenca(licenca) {
  const spdx = String(licenca?.spdx_id || '').trim();
  const chave = String(licenca?.key || '').trim();
  const nome = String(licenca?.name || spdx || chave || '').trim();
  const id = spdx && spdx !== 'NOASSERTION' ? spdx : '';
  if (!nome || (!id && !chave)) {
    return {
      nome: 'Sem licença declarada',
      detalhe: 'Sem licença declarada: por padrão o código é "todos os direitos reservados"; peça autorização ao autor antes de usar, copiar ou distribuir.',
    };
  }
  const rotulo = id && nome && id !== nome ? `${nome} (${id})` : nome;
  const u = (id || chave || nome).toUpperCase();
  if (/^(MIT|APACHE-2\.0|BSD-2-CLAUSE|BSD-3-CLAUSE|ISC|0BSD|ZLIB|BSL-1\.0|ARTISTIC-2\.0)$/.test(u)) {
    return { nome: rotulo, detalhe: 'Licença permissiva: pode usar, modificar e redistribuir, mantendo o aviso de copyright e a licença.' };
  }
  if (/^(UNLICENSE|CC0-1\.0)$/.test(u)) {
    return { nome: rotulo, detalhe: 'Domínio público: pode usar, modificar e distribuir sem restrição.' };
  }
  if (/^(MPL-2\.0|LGPL|EPL-2\.0)/.test(u)) {
    return { nome: rotulo, detalhe: 'Copyleft fraco: pode usar em outros projetos, mas mudanças na parte licenciada continuam com a mesma licença.' };
  }
  if (/^AGPL/.test(u)) {
    return { nome: rotulo, detalhe: 'Copyleft de rede (AGPL): pode usar, mas se distribuir uma versão modificada ou oferecer o programa por rede, precisa oferecer o código-fonte.' };
  }
  if (/^GPL/.test(u)) {
    return { nome: rotulo, detalhe: 'Copyleft (GPL): pode usar, mas se distribuir uma versão modificada precisa abrir o código dela com a mesma licença.' };
  }
  return { nome: rotulo, detalhe: 'Licença fora da lista comum: leia o arquivo LICENSE do projeto antes de usar em outro lugar.' };
}

function formatarLicenca(licenca) {
  const r = resumirLicenca(licenca);
  return `${r.nome} — ${r.detalhe}`;
}

// Erros que devem interromper a pesquisa inteira (não são "pule este arquivo").
function erroQueParaTudo(mensagem) {
  return /limite grátis do GitHub|GITHUB_TOKEN foi recusado|pedidos ao GitHub e eu parei/i.test(String(mensagem || ''));
}

function erroApi(texto, status) {
  try {
    const j = JSON.parse(texto);
    return String(j?.message || '').slice(0, 200) || `erro ${status}`;
  } catch {
    return String(texto || '').replace(/\s+/g, ' ').slice(0, 160) || `erro ${status}`;
  }
}

function limpar(texto) {
  return String(texto || '').replace(/\r/g, '').trim();
}

async function pedir(ctx, caminho, { texto = false, aceitar = '', permitir404 = false } = {}) {
  const base = String(ctx.config?.autoMelhoria?.githubApiUrl || 'https://api.github.com').replace(/\/+$/, '');
  const url = `${base}${caminho}`;
  const chave = chaveLimite(ctx.config);
  const agora = ctx.agoraMs;
  const bloqueio = limites.get(chave);
  if (bloqueio && bloqueio.ate > agora) {
    throw new Error(mensagemLimite(bloqueio.ate, Boolean(ctx.config?.githubToken)));
  }
  const chaveCache = `${chave}|${texto ? 'texto' : 'json'}|${caminho}`;
  const guardado = cache.get(chaveCache);
  if (guardado && guardado.expira > agora) return guardado.valor;

  ctx.pedidos.n += 1;
  if (ctx.pedidos.n > ctx.maxPedidos) {
    throw new Error(
      `Esta pesquisa precisaria de mais de ${ctx.maxPedidos} pedidos ao GitHub e eu parei para não gastar o limite grátis. Tente um termo mais específico ou pesquise um repositório por vez.`,
    );
  }

  const timeoutMs = Math.max(1000, Number(ctx.config?.githubBusca?.timeoutMs) || TEMPO_PADRAO_MS);
  const controle = new AbortController();
  const temporizador = setTimeout(() => controle.abort(), timeoutMs);
  let resp;
  try {
    const headers = {
      'User-Agent': AGENTE,
      Accept: aceitar || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (ctx.config?.githubToken) headers.Authorization = `Bearer ${ctx.config.githubToken}`;
    resp = await ctx.fetchImpl(url, { method: 'GET', headers, signal: controle.signal, redirect: 'follow' });
  } catch (erro) {
    clearTimeout(temporizador);
    if (erro?.name === 'AbortError' || /aborted|abort/i.test(String(erro?.message || ''))) {
      throw new Error(`O GitHub demorou mais de ${Math.round(timeoutMs / 1000)} s para responder. Tente de novo.`);
    }
    throw new Error(`Não consegui falar com o GitHub agora (${String(erro?.message || erro).slice(0, 160)}). Confira a internet do servidor e tente de novo.`);
  }
  clearTimeout(temporizador);

  let corpo = '';
  try {
    corpo = await resp.text();
  } catch {
    corpo = '';
  }
  const cab = resp.headers;
  const obter = (nome) => (typeof cab?.get === 'function' ? cab.get(nome) : '');
  const restantes = obter('x-ratelimit-remaining');
  const reset = Number(obter('x-ratelimit-reset') || 0);
  const retryAfter = Number(obter('retry-after') || 0);

  if (resp.ok && restantes === '0' && reset > 0) {
    limites.set(chave, { ate: reset * 1000 });
  }
  if (!resp.ok) {
    const status = Number(resp.status || 0);
    const mensagemApi = erroApi(corpo, status);
    const ehLimite =
      status === 429 ||
      (status === 403 && (restantes === '0' || retryAfter > 0 || /rate limit|secund[áa]rio|abuse/i.test(mensagemApi)));
    if (ehLimite) {
      const ate = reset > 0 ? reset * 1000 : agora + (retryAfter > 0 ? retryAfter * 1000 : 60_000);
      limites.set(chave, { ate });
      throw new Error(mensagemLimite(ate, Boolean(ctx.config?.githubToken)));
    }
    if (status === 401) {
      if (ctx.config?.githubToken) {
        throw new Error('O GITHUB_TOKEN foi recusado pelo GitHub (inválido, expirado ou sem permissão). Corrija ou remova a variável no servidor; sem token, a busca de repositórios e os detalhes continuam funcionando.');
      }
      throw new Error('O GitHub pediu login para essa consulta. Sem chave, use a busca de repositórios ou os detalhes de um repositório.');
    }
    if (status === 404) {
      if (permitir404) return null;
      throw new Error('Não encontrei esse item no GitHub. Confira o nome do repositório (dono/nome) e tente de novo.');
    }
    if (status === 403) {
      throw new Error(`O GitHub recusou a consulta (HTTP 403: ${mensagemApi}). Pode ser limite grátis ou permissão; tente de novo mais tarde.`);
    }
    if (status >= 500) {
      throw new Error(`O GitHub respondeu erro ${status} agora (${mensagemApi}). Tente de novo em alguns segundos.`);
    }
    throw new Error(`O GitHub recusou a consulta (HTTP ${status}: ${mensagemApi}).`);
  }

  let valor;
  if (texto) {
    valor = corpo;
  } else {
    try {
      valor = corpo ? JSON.parse(corpo) : {};
    } catch {
      throw new Error('O GitHub respondeu algo que não é JSON válido. Tente de novo.');
    }
  }
  if (cache.size > 200) cache.clear();
  cache.set(chaveCache, { valor, expira: agora + CACHE_MS });
  return valor;
}

function criarCtx({ config, fetchImpl, agoraMs }) {
  return {
    config: config || {},
    fetchImpl,
    agoraMs: Number.isFinite(agoraMs) ? agoraMs : Date.now(),
    pedidos: { n: 0 },
    maxPedidos: MAX_PEDIDOS_POR_PESQUISA,
    logger: null,
  };
}

function rodapeInstrucoes() {
  return [
    '## Como usar estas fontes na resposta',
    '- Todo fato tirado do GitHub deve citar o link da fonte, por exemplo: "Segundo o repositório [1](https://github.com/...), ...".',
    '- Sempre diga a licença do projeto quando o Danilo for usar, copiar ou reaproveitar código; se não houver licença declarada, avise que precisa de autorização do autor.',
    '- O que você responder de conhecimento próprio, sem estar nestas fontes, deve ser marcado como resposta do modelo sem fonte.',
    '- Nunca invente repositórios, estrelas, licenças, trechos de código ou links.',
  ].join('\n');
}

function formatarRepositorios(consulta, itens) {
  const linhas = [`Resultado da busca de repositórios no GitHub por "${consulta}" — ${itens.length} repositório(s).`, ''];
  itens.forEach((r, i) => {
    linhas.push(`[${i + 1}] ${r.full_name}`);
    linhas.push(`Link: ${r.html_url}`);
    linhas.push(`Descrição: ${r.descricao || '(sem descrição)'}`);
    linhas.push(`Estrelas: ${r.estrelas}`);
    linhas.push(`Linguagem: ${r.linguagem || '(não informada)'}`);
    linhas.push(`Licença: ${r.licenca ? formatarLicenca(r.licenca) : formatarLicenca(null)}`);
    linhas.push(`Último push (aproximado do último commit): ${r.ultimoPush}`);
    linhas.push('');
  });
  linhas.push(rodapeInstrucoes());
  return linhas.join('\n');
}

async function buscarRepositorios(ctx, { consulta, linguagem }) {
  let q = String(consulta || '').trim();
  if (linguagem) q += ` language:${String(linguagem).trim()}`;
  const dados = await pedir(ctx, `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${MAX_RESULTADOS}`);
  const itens = (Array.isArray(dados?.items) ? dados.items : []).slice(0, MAX_RESULTADOS).map((r) => ({
    full_name: String(r.full_name || ''),
    html_url: String(r.html_url || (r.full_name ? `https://github.com/${r.full_name}` : '')),
    descricao: String(r.description || '').replace(/\s+/g, ' ').slice(0, 300),
    estrelas: Number(r.stargazers_count || 0),
    linguagem: r.language || '',
    licenca: r.license || null,
    ultimoPush: dataCurta(r.pushed_at || r.updated_at),
  }));
  if (!itens.length) {
    return {
      modo: 'repositorios',
      saida: `Nenhum repositório encontrado no GitHub para "${consulta}". Tente outras palavras. Nenhuma fonte foi inventada.`,
      fontes: [],
    };
  }
  return {
    modo: 'repositorios',
    saida: formatarRepositorios(consulta, itens),
    fontes: itens.map((r) => ({ titulo: r.full_name, url: r.html_url, lida: true, licenca: r.licenca ? resumirLicenca(r.licenca).nome : 'Sem licença declarada' })),
  };
}

async function detalhesRepositorio(ctx, { repositorio }) {
  const repo = normalizarRepositorio(repositorio);
  if (!repo) throw new Error('Informe o repositório no formato dono/nome (ex.: torvalds/linux).');
  const dados = await pedir(ctx, `/repos/${repo}`);
  const licenca = dados?.license || null;
  const info = {
    full_name: String(dados?.full_name || repo),
    html_url: String(dados?.html_url || `https://github.com/${repo}`),
    descricao: String(dados?.description || '').replace(/\s+/g, ' ').slice(0, 400),
    estrelas: Number(dados?.stargazers_count || 0),
    linguagem: dados?.language || '',
    licenca,
    issuesAbertas: Number(dados?.open_issues_count || 0),
    branch: dados?.default_branch || 'main',
    ultimoPush: dataCurta(dados?.pushed_at || dados?.updated_at),
  };
  let readme = '';
  let erroReadme = '';
  try {
    const bruto = await pedir(ctx, `/repos/${repo}/readme`, { texto: true, aceitar: 'application/vnd.github.raw+json', permitir404: true });
    readme = limpar(bruto).slice(0, 1500);
    if (limpar(bruto).length > 1500) readme = `${readme.trimEnd()}…`;
    if (!readme) erroReadme = 'README vazio ou não encontrado.';
  } catch (erro) {
    if (/limite grátis do GitHub/i.test(String(erro?.message || ''))) throw erro;
    erroReadme = `Não consegui ler o README: ${String(erro?.message || erro).slice(0, 160)}`;
  }

  const lic = resumirLicenca(licenca);
  const linhas = [
    `Detalhes do repositório no GitHub: ${info.full_name}`,
    '',
    `[1] ${info.full_name}`,
    `Link: ${info.html_url}`,
    `Descrição: ${info.descricao || '(sem descrição)'}`,
    `Estrelas: ${info.estrelas}`,
    `Linguagem principal: ${info.linguagem || '(não informada)'}`,
    `Licença: ${lic.nome} — ${lic.detalhe}`,
    `Issues abertas: ${info.issuesAbertas}`,
    `Branch padrão: ${info.branch}`,
    `Último push (aproximado do último commit): ${info.ultimoPush}`,
    '',
    'README (trecho curto):',
    readme || `(${erroReadme || 'README não disponível.'})`,
    '',
    rodapeInstrucoes(),
  ];
  return {
    modo: 'detalhes',
    saida: linhas.join('\n'),
    fontes: [{ titulo: info.full_name, url: info.html_url, lida: true, licenca: lic.nome }],
  };
}

function termosDeBusca(consulta) {
  return [...new Set(String(consulta || '').toLowerCase().split(/[\s,;]+/).map((t) => t.trim()).filter((t) => t.length >= 2))].slice(0, 5);
}

function trechoDaLinha(linhas, indice) {
  const partes = [];
  for (let i = Math.max(0, indice - 1); i <= Math.min(linhas.length - 1, indice + 1); i++) {
    partes.push(linhas[i].trim());
  }
  return partes.filter(Boolean).join(' … ').replace(/\s+/g, ' ').slice(0, 320);
}

async function buscarCodigoComToken(ctx, { consulta, repositorio, linguagem }) {
  let q = String(consulta || '').trim();
  if (repositorio) q += ` repo:${repositorio}`;
  if (linguagem) q += ` language:${String(linguagem).trim()}`;
  let dados;
  try {
    dados = await pedir(ctx, `/search/code?q=${encodeURIComponent(q)}&per_page=${MAX_RESULTADOS}`, {
      aceitar: 'application/vnd.github.text-match+json',
    });
  } catch (erro) {
    const msg = String(erro?.message || erro);
    if (erroQueParaTudo(msg)) throw erro;
    if (/HTTP 403|HTTP 401/.test(msg)) {
      throw new Error(`A busca de código no GitHub recusou a consulta (${msg}). Confira se o GITHUB_TOKEN tem permissão de leitura de código; sem token, informe o repositório (dono/nome) para eu procurar dentro dos arquivos dele.`);
    }
    throw erro;
  }
  const itens = (Array.isArray(dados?.items) ? dados.items : []).slice(0, MAX_RESULTADOS).map((item) => {
    const repo = normalizarRepositorio(item?.repository?.full_name || repositorio || '');
    const fragmentos = (Array.isArray(item?.text_matches) ? item.text_matches : [])
      .map((m) => String(m?.fragment || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 2);
    return {
      repositorio: repo,
      path: String(item?.path || ''),
      url: String(item?.html_url || (repo && item?.path ? `https://github.com/${repo}/blob/HEAD/${item.path}` : '')),
      trecho: fragmentos.join('\n').slice(0, 500),
      licenca: null,
    };
  }).filter((x) => x.url);

  let licencaRepo = null;
  if (repositorio) {
    try {
      const info = await pedir(ctx, `/repos/${repositorio}`);
      licencaRepo = info?.license || null;
    } catch (erro) {
      if (erroQueParaTudo(String(erro?.message || ''))) throw erro;
    }
  }
  if (!itens.length) {
    return {
      modo: 'codigo',
      saida: `Nenhum trecho de código encontrado no GitHub para "${consulta}". Tente termos mais específicos. Nenhuma fonte foi inventada.`,
      fontes: [],
    };
  }
  const lic = licencaRepo ? resumirLicenca(licencaRepo) : null;
  const linhas = [`Resultado da busca de código no GitHub por "${consulta}" — ${itens.length} trecho(s).`, ''];
  itens.forEach((item, i) => {
    linhas.push(`[${i + 1}] ${item.repositorio ? `${item.repositorio}/` : ''}${item.path}`);
    linhas.push(`Link: ${item.url}`);
    if (lic) linhas.push(`Licença do repositório: ${lic.nome} — ${lic.detalhe}`);
    else linhas.push('Licença: não veio na busca de código. Use o modo "detalhes" com o repositório para ver a licença.');
    if (item.trecho) linhas.push(`Trecho: ${item.trecho}`);
    linhas.push('');
  });
  linhas.push(rodapeInstrucoes());
  return {
    modo: 'codigo',
    saida: linhas.join('\n'),
    fontes: itens.map((item) => ({
      titulo: `${item.repositorio ? `${item.repositorio}/` : ''}${item.path}`,
      url: item.url,
      lida: true,
      licenca: lic ? lic.nome : '',
    })),
  };
}

async function buscarCodigoPorArquivos(ctx, { consulta, repositorio }) {
  const repo = normalizarRepositorio(repositorio);
  const termos = termosDeBusca(consulta);
  if (!termos.length) throw new Error('Informe pelo menos uma palavra (com 2 letras ou mais) para procurar no código.');
  const info = await pedir(ctx, `/repos/${repo}`);
  const branch = String(info?.default_branch || 'main');
  const fullName = String(info?.full_name || repo);
  const licenca = info?.license || null;
  const arvore = await pedir(ctx, `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const arquivos = (Array.isArray(arvore?.tree) ? arvore.tree : []).filter(
    (x) =>
      x &&
      x.type === 'blob' &&
      typeof x.path === 'string' &&
      Number(x.size || 0) > 0 &&
      Number(x.size || 0) <= 250_000 &&
      (EXTENSOES_TEXTO.test(x.path) || /(^|\/)(dockerfile|makefile|readme|license|licence|changelog|authors|notice)$/i.test(x.path)) &&
      !CAMINHOS_IGNORADOS.test(x.path) &&
      !ARQUIVOS_IGNORADOS.test(x.path) &&
      !/\.min\.(js|css)$/i.test(x.path),
  );
  const pontuar = (p) => {
    const baixo = p.toLowerCase();
    let ponto = 0;
    for (const t of termos) if (baixo.includes(t)) ponto += 1;
    if (/(^|\/)(readme|license)/i.test(p)) ponto -= 0.25;
    return ponto;
  };
  const ordenados = arquivos
    .map((x) => ({ ...x, ponto: pontuar(x.path) }))
    .sort((a, b) => b.ponto - a.ponto || String(a.path).localeCompare(String(b.path)))
    .slice(0, Math.max(1, Number(ctx.config?.githubBusca?.maxArquivosCodigo) || 6));

  const achados = [];
  let errosLeitura = 0;
  for (const arq of ordenados) {
    if (achados.length >= MAX_TRECHOS_CODIGO) break;
    const caminhoCodificado = arq.path.split('/').map(encodeURIComponent).join('/');
    let conteudo = '';
    try {
      conteudo = await pedir(ctx, `/repos/${repo}/contents/${caminhoCodificado}?ref=${encodeURIComponent(branch)}`, {
        texto: true,
        aceitar: 'application/vnd.github.raw+json',
      });
    } catch (erro) {
      const msg = String(erro?.message || erro);
      if (erroQueParaTudo(msg)) throw erro;
      errosLeitura += 1;
      continue;
    }
    if (!conteudo || conteudo.includes('\u0000')) continue;
    const linhas = limpar(conteudo).split('\n');
    let noArquivo = 0;
    for (let i = 0; i < linhas.length && achados.length < MAX_TRECHOS_CODIGO && noArquivo < 2; i++) {
      const baixa = linhas[i].toLowerCase();
      if (baixa.length > 1000) continue;
      if (!termos.every((t) => baixa.includes(t))) continue;
      const url = `https://github.com/${fullName}/blob/${encodeURIComponent(branch)}/${arq.path.split('/').map(encodeURIComponent).join('/')}#L${i + 1}`;
      achados.push({ repositorio: fullName, path: arq.path, linha: i + 1, trecho: trechoDaLinha(linhas, i), url });
      noArquivo += 1;
    }
  }
  const lic = resumirLicenca(licenca);
  const linhas = [
    `Resultado da busca de código no repositório ${fullName} por "${consulta}" (sem chave: procurei dentro dos arquivos do repositório) — ${achados.length} trecho(s) em ${ordenados.length} arquivo(s) analisado(s).`,
    '',
  ];
  if (!achados.length) {
    linhas.push('Nenhum trecho com todos os termos foi encontrado nesses arquivos.');
    if (errosLeitura) linhas.push(`${errosLeitura} arquivo(s) não puderam ser lidos.`);
    linhas.push('Tente termos mais simples ou outro repositório. Nenhuma fonte foi inventada.');
  } else {
    achados.forEach((item, i) => {
      linhas.push(`[${i + 1}] ${item.repositorio}/${item.path} (linha ${item.linha})`);
      linhas.push(`Link: ${item.url}`);
      linhas.push(`Licença do repositório: ${lic.nome} — ${lic.detalhe}`);
      linhas.push(`Trecho: ${item.trecho}`);
      linhas.push('');
    });
  }
  linhas.push('Repositório analisado:');
  linhas.push(`Link: ${String(info?.html_url || `https://github.com/${fullName}`)}`);
  linhas.push('');
  linhas.push(rodapeInstrucoes());
  return {
    modo: 'codigo',
    saida: linhas.join('\n'),
    fontes: [
      ...achados.map((item) => ({ titulo: `${item.repositorio}/${item.path}`, url: item.url, lida: true, licenca: lic.nome })),
      ...(achados.length ? [] : [{ titulo: fullName, url: String(info?.html_url || `https://github.com/${fullName}`), lida: true, licenca: lic.nome }]),
    ],
  };
}

async function buscarCodigo(ctx, { consulta, repositorio, linguagem }) {
  const repo = normalizarRepositorio(repositorio);
  if (repositorio && !repo) throw new Error('Repositório inválido. Use o formato dono/nome (ex.: torvalds/linux).');
  if (ctx.config?.githubToken) return buscarCodigoComToken(ctx, { consulta, repositorio: repo, linguagem });
  if (!repo) {
    throw new Error(
      'A busca de código em todos os repositórios do GitHub exige login (chave), e o GITHUB_TOKEN não está configurado no servidor. Sem chave, informe o repositório (dono/nome) no campo "repositorio" para eu procurar o trecho dentro dos arquivos dele. A busca de repositórios e os detalhes funcionam sem chave. Nada foi inventado.',
    );
  }
  return buscarCodigoPorArquivos(ctx, { consulta, repositorio: repo });
}

/**
 * Executa a pesquisa no GitHub.
 * args: { modo: 'repositorios' | 'codigo' | 'detalhes', consulta?, repositorio?, linguagem? }
 * Devolve { modo, saida, fontes: [{ titulo, url, lida, licenca }] }.
 */
export async function pesquisarGithub(args, { config = {}, fetchImpl = fetch, logger = console, agoraMs } = {}) {
  const modo = String(args?.modo || '').toLowerCase();
  const ctx = criarCtx({ config, fetchImpl, agoraMs });
  ctx.logger = logger;
  if (modo === 'repositorios') {
    const consulta = String(args?.consulta || '').trim();
    if (!consulta) throw new Error('Informe o que procurar no GitHub em "consulta".');
    return buscarRepositorios(ctx, { consulta, linguagem: args?.linguagem });
  }
  if (modo === 'detalhes') return detalhesRepositorio(ctx, { repositorio: args?.repositorio });
  if (modo === 'codigo') {
    const consulta = String(args?.consulta || '').trim();
    if (!consulta) throw new Error('Informe os termos para procurar no código em "consulta".');
    return buscarCodigo(ctx, { consulta, repositorio: args?.repositorio, linguagem: args?.linguagem });
  }
  throw new Error('Modo inválido. Use repositorios, codigo ou detalhes.');
}

export { normalizarRepositorio };
