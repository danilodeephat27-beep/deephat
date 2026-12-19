// Pesquisa na web gratuita e sem chave: busca em buscadores HTML públicos
// (DuckDuckGo, Bing e Mojeek, nessa ordem), lê as páginas encontradas e
// devolve trechos com os links das fontes para o modelo citar na resposta.
// Sem dependências novas: usa o fetch nativo do Node.

const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const LIMITE_BUSCA_BYTES = 600_000;
const LIMITE_PAGINA_BYTES = 800_000;

const ENTIDADES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ordm: 'º',
  ordf: 'ª',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  deg: '°',
  middot: '·',
  bull: '•',
};

export function decodificarHtml(texto) {
  return String(texto ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (todo, nome) => {
    const n = String(nome).toLowerCase();
    if (n.startsWith('#x')) {
      const cp = Number.parseInt(n.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : todo;
    }
    if (n.startsWith('#')) {
      const cp = Number.parseInt(n.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : todo;
    }
    return Object.prototype.hasOwnProperty.call(ENTIDADES, n) ? ENTIDADES[n] : todo;
  });
}

// Junta espaços e tira as tags de um trecho pequeno de HTML (título, resumo).
export function limparTextoHtml(html) {
  const texto = decodificarHtml(String(html ?? '').replace(/<[^>]*>/g, ' '));
  return texto.replace(/\s+/g, ' ').trim();
}

function atributo(tag, nome) {
  const m = String(tag).match(new RegExp(`\\b${nome}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  if (!m) return '';
  return decodificarHtml(m[1] ?? m[2] ?? m[3] ?? '');
}

function normalizarUrl(bruta, base = '') {
  let texto = String(bruta || '').trim();
  if (!texto) return '';
  if (texto.startsWith('//')) texto = `https:${texto}`;
  let url;
  try {
    url = new URL(texto, base || undefined);
  } catch {
    return '';
  }
  if (!/^https?:$/i.test(url.protocol)) return '';
  // Links do DuckDuckGo passam por /l/?uddg=<endereço real>.
  if (/(^|\.)duckduckgo\.com$/i.test(url.hostname) && url.pathname.startsWith('/l/')) {
    const alvo = url.searchParams.get('uddg');
    if (alvo) {
      try {
        const real = new URL(alvo);
        return /^https?:$/i.test(real.protocol) ? real.href : '';
      } catch {
        return '';
      }
    }
  }
  return url.href;
}

function limparResultados(itens) {
  const vistos = new Set();
  const saida = [];
  for (const item of itens) {
    const url = normalizarUrl(item?.url);
    if (!url) continue;
    const chave = url.replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push({
      titulo: limparTextoHtml(item.titulo).slice(0, 200) || url,
      url,
      trecho: limparTextoHtml(item.trecho).slice(0, 400),
    });
  }
  return saida;
}

export function extrairLinksDuckDuckGo(html) {
  const texto = String(html || '');
  const itens = [];
  const re = /<a\b([^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(texto))) {
    const url = normalizarUrl(atributo(m[1], 'href'));
    const resto = texto.slice(re.lastIndex, re.lastIndex + 3000);
    const sm = resto.match(/class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span|p)>/i);
    itens.push({ titulo: limparTextoHtml(m[2]), url, trecho: sm ? limparTextoHtml(sm[1]) : '' });
  }
  return limparResultados(itens);
}

export function extrairLinksBing(html) {
  const texto = String(html || '');
  const blocos = texto.split(/<li\b[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1);
  const itens = [];
  for (const bloco of blocos) {
    const m = bloco.match(/<h2[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!m) continue;
    const resto = bloco.slice((m.index || 0) + m[0].length);
    const sm = resto.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    itens.push({ titulo: limparTextoHtml(m[2]), url: atributo(m[1], 'href'), trecho: sm ? limparTextoHtml(sm[1]) : '' });
  }
  return limparResultados(itens);
}

export function extrairLinksMojeek(html) {
  const texto = String(html || '');
  const itens = [];
  const re = /<a\b([^>]*\bhref="([^"]+)"[^>]*\bclass="[^"]*\b(?:title|ob)\b[^"]*"[^>]*|[^>]*\bclass="[^"]*\b(?:title|ob)\b[^"]*"[^>]*\bhref="([^"]+)"[^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(texto))) {
    const href = m[2] || m[3] || '';
    const url = normalizarUrl(href);
    if (!url) continue;
    const resto = texto.slice(re.lastIndex, re.lastIndex + 2500);
    const sm = resto.match(/<p\b[^>]*class="[^"]*\bs\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    itens.push({ titulo: limparTextoHtml(m[4]), url, trecho: sm ? limparTextoHtml(sm[1]) : '' });
  }
  return limparResultados(itens);
}

// Tenta cada formato conhecido; se o site mudar o HTML, o link ainda pode
// ser achado por um formato parecido.
export function extrairLinksPesquisa(html) {
  for (const extrair of [extrairLinksDuckDuckGo, extrairLinksBing, extrairLinksMojeek]) {
    const itens = extrair(html);
    if (itens.length) return itens;
  }
  return [];
}

function cortarEmPalavra(texto, maxChars) {
  const t = String(texto || '');
  if (maxChars <= 0 || t.length <= maxChars) return t;
  const corte = t.slice(0, maxChars);
  const espaco = corte.lastIndexOf(' ');
  return `${(espaco > maxChars * 0.6 ? corte.slice(0, espaco) : corte).trimEnd()}…`;
}

// Extrai o texto legível de uma página HTML: prefere <article>/<main>, tira
// scripts, estilos, menus e rodapés, e decodifica entidades.
export function extrairTextoPagina(html, { maxChars = 0 } = {}) {
  let texto = String(html || '');
  texto = texto.replace(/<!--[\s\S]*?-->/g, ' ');
  const principal = texto.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i);
  if (principal) {
    const doPrincipal = principal[2];
    const limpo = doPrincipal
      .replace(/<(script|style|noscript|svg|template|iframe|canvas|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    if (limparTextoHtml(limpo).length >= 200) texto = doPrincipal;
  }
  texto = texto.replace(
    /<(script|style|noscript|svg|template|iframe|canvas|head|nav|header|footer|aside|form|select|button)\b[^>]*>[\s\S]*?<\/\1>/gi,
    ' ',
  );
  texto = texto.replace(/<br\s*\/?>/gi, '\n');
  texto = texto.replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre|td|th|dd|dt|title)>/gi, '\n');
  texto = texto.replace(/<[^>]+>/g, ' ');
  texto = decodificarHtml(texto);
  texto = texto
    .replace(/\r/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return cortarEmPalavra(texto, maxChars);
}

async function baixarTexto(url, { fetchImpl = fetch, timeoutMs = 8000, maxBytes = LIMITE_BUSCA_BYTES, aceitar = '' } = {}) {
  const controle = new AbortController();
  const temporizador = setTimeout(() => controle.abort(), Math.max(200, timeoutMs));
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controle.signal,
      headers: {
        'User-Agent': AGENTE,
        Accept: aceitar || 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7',
      },
    });
    if (!resp.ok) throw new Error(`o site respondeu erro ${resp.status}`);
    const tipo = String(resp.headers.get('content-type') || '').toLowerCase();
    if (tipo && !/text\/|application\/xhtml\+xml|application\/xml|application\/json/.test(tipo)) {
      throw new Error(`tipo de conteúdo não é texto (${tipo.split(';')[0]})`);
    }
    if (!resp.body || typeof resp.body.getReader !== 'function') {
      return (await resp.text()).slice(0, maxBytes);
    }
    const leitor = resp.body.getReader();
    const partes = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await leitor.read();
        if (done) break;
        const pedaco = value.subarray(0, maxBytes - total);
        partes.push(pedaco);
        total += pedaco.length;
      }
    } finally {
      try {
        await leitor.cancel();
      } catch {
        // stream já fechado
      }
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(partes));
  } catch (erro) {
    if (erro?.name === 'AbortError' || /aborted|abort/i.test(String(erro?.message || ''))) {
      throw new Error(`tempo esgotado (${timeoutMs} ms)`);
    }
    throw erro;
  } finally {
    clearTimeout(temporizador);
  }
}

export function mecanismosDeBusca(urlPersonalizada = '') {
  const override = String(urlPersonalizada || '').trim();
  if (override) {
    return [
      {
        nome: 'Buscador configurado',
        url: (q) => override.replaceAll('{q}', encodeURIComponent(q)),
      },
    ];
  }
  return [
    { nome: 'DuckDuckGo', url: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=br-pt` },
    { nome: 'Bing', url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=pt-br` },
    { nome: 'Mojeek', url: (q) => `https://www.mojeek.com/search?q=${encodeURIComponent(q)}` },
  ];
}

/**
 * Pesquisa na web e lê as primeiras páginas. Devolve
 * { consulta, resultados: [{ titulo, url, trecho, pagina: { lida, texto, erro } }], falhas }.
 * Lança erro com mensagem clara se nenhum buscador der resultado.
 */
export async function pesquisarNaWeb(
  consultaBruta,
  {
    config = {},
    fetchImpl = fetch,
    logger = console,
    timeoutMs = config?.pesquisaWeb?.timeoutMs,
    maxResultados = config?.pesquisaWeb?.maxResultados,
    maxPaginas = config?.pesquisaWeb?.maxPaginas,
    maxCharsPagina = config?.pesquisaWeb?.maxCharsPagina,
    lerPaginas = true,
  } = {},
) {
  const consulta = String(consultaBruta || '').trim();
  if (!consulta) throw new Error('Informe o que você quer pesquisar.');
  const tempo = Math.max(500, Number(timeoutMs) || 8000);
  const limite = Math.max(1, Math.min(10, Number(maxResultados) || 5));
  const paginas = lerPaginas ? Math.max(0, Math.min(10, Number(maxPaginas ?? 3))) : 0;
  const charsPagina = Math.max(200, Number(maxCharsPagina) || 1800);

  const mecanismos = mecanismosDeBusca(config?.pesquisaWeb?.mecanismoUrl);
  const falhas = [];
  let achados = [];
  for (const mecanismo of mecanismos) {
    try {
      const html = await baixarTexto(mecanismo.url(consulta), { fetchImpl, timeoutMs: tempo, maxBytes: LIMITE_BUSCA_BYTES });
      const itens = extrairLinksPesquisa(html).slice(0, limite);
      if (itens.length) {
        achados = itens;
        break;
      }
      falhas.push(`${mecanismo.nome}: nenhum resultado`);
    } catch (erro) {
      const motivo = String(erro?.message || erro).slice(0, 200);
      falhas.push(`${mecanismo.nome}: ${motivo}`);
      logger?.warn?.(`[pesquisa-web] ${mecanismo.nome} falhou: ${motivo}`);
    }
  }

  if (!achados.length) {
    const detalhe = falhas.length ? ` Tentei: ${falhas.join('; ')}.` : '';
    throw new Error(
      `Não consegui pesquisar na web agora.${detalhe} Nenhuma fonte foi inventada. Diga ao Danilo que a busca falhou e tente de novo mais tarde.`,
    );
  }

  const resultados = [];
  for (const item of achados) {
    const resultado = { ...item, pagina: { lida: false, texto: '', erro: '' } };
    if (resultados.length < paginas) {
      if (/\.(pdf|zip|rar|7z|gz|exe|msi|docx?|xlsx?|pptx?|mp3|mp4|avi|png|jpe?g|gif|webp)(\?|#|$)/i.test(item.url)) {
        resultado.pagina.erro = 'arquivo que não é página de texto';
      } else {
        try {
          const html = await baixarTexto(item.url, { fetchImpl, timeoutMs: tempo, maxBytes: LIMITE_PAGINA_BYTES });
          const texto = extrairTextoPagina(html, { maxChars: charsPagina });
          if (texto) {
            resultado.pagina = { lida: true, texto, erro: '' };
          } else {
            resultado.pagina.erro = 'página sem texto legível';
          }
        } catch (erro) {
          resultado.pagina.erro = String(erro?.message || erro).slice(0, 160);
        }
      }
    }
    resultados.push(resultado);
  }

  return { consulta, resultados, falhas };
}

export function formatarResultadoPesquisaWeb(resultado) {
  const { consulta, resultados = [], falhas = [] } = resultado || {};
  const linhas = [`Resultado da pesquisa na web por "${consulta}" — ${resultados.length} fonte(s) encontrada(s).`, ''];
  resultados.forEach((item, indice) => {
    linhas.push(`[${indice + 1}] ${item.titulo || item.url}`);
    linhas.push(`Link: ${item.url}`);
    if (item.trecho) linhas.push(`Resumo do buscador: ${item.trecho}`);
    if (item.pagina?.lida && item.pagina.texto) {
      linhas.push('Trecho lido da página:');
      linhas.push(item.pagina.texto);
    } else {
      const motivo = item.pagina?.erro ? ` (${item.pagina.erro})` : '';
      linhas.push(
        `(A página não foi lida${motivo}. Use só o título e o resumo do buscador e diga que não leu a página.)`,
      );
    }
    linhas.push('');
  });
  if (falhas.length) linhas.push(`Buscadores que falharam ou não tinham resultado: ${falhas.join('; ')}.`, '');
  linhas.push('## Como usar estas fontes na resposta');
  linhas.push('- Todo fato tirado de uma das páginas acima deve citar o link dela, por exemplo: "Segundo a fonte [1](https://...), ...".');
  linhas.push('- O que você completar com conhecimento próprio, sem estar nas páginas, deve ser marcado como resposta do modelo sem fonte.');
  linhas.push('- Nunca invente links, títulos ou trechos, e nunca diga que leu uma página que não foi lida.');
  return linhas.join('\n');
}

export async function pesquisarWeb(consulta, opcoes = {}) {
  const resultado = await pesquisarNaWeb(consulta, opcoes);
  return {
    ...resultado,
    saida: formatarResultadoPesquisaWeb(resultado),
    fontes: resultado.resultados.map((item) => ({
      titulo: item.titulo,
      url: item.url,
      lida: Boolean(item.pagina?.lida),
    })),
  };
}
