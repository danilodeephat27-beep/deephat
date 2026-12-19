import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { criarAmbiente, criarCliente, ferramenta, SENHA_TESTE, texto } from './helpers.js';
import { carregarConfig } from '../src/config.js';
import { montarPromptSistema } from '../src/prompts.js';
import {
  extrairLinksDuckDuckGo,
  extrairLinksBing,
  extrairLinksMojeek,
  extrairTextoPagina,
  formatarResultadoPesquisaWeb,
  pesquisarNaWeb,
} from '../src/pesquisa-web.js';

const baseConfig = {
  APP_PASSWORD: 'senha-boa-123',
  AGENT_TOKEN: 'token-bom-com-20-caracteres',
};

const HTML_DDG = `
<html><body>
<div class="result results_links">
  <div class="result__body">
    <h2 class="result__title">
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexemplo.test%2Fufw&amp;rut=abc">Guia do UFW &amp; firewall</a>
    </h2>
    <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexemplo.test%2Fufw">Como configurar o <b>ufw</b> no Debian.</a>
  </div>
</div>
<div class="result results_links">
  <div class="result__body">
    <h2><a class="result__a" href="https://outro.test/artigo">Outro artigo</a></h2>
    <div class="result__snippet">Resumo do outro artigo.</div>
  </div>
</div>
</body></html>`;

const HTML_BING = `
<html><body><ol id="b_results">
<li class="b_algo"><h2><a href="https://bing1.test/a">Primeiro do Bing</a></h2><p>Trecho do primeiro.</p></li>
<li class="b_algo"><h2><a href="https://bing2.test/b">Segundo do Bing</a></h2><div><p>Trecho do segundo.</p></div></li>
</ol></body></html>`;

const HTML_MOJEEK = `
<html><body><ul class="results-standard">
<li><h2><a class="title" href="https://mojeek1.test/x">Mojeek um</a></h2><p class="s">Resumo Mojeek.</p></li>
<li><h2><a href="https://mojeek2.test/y" class="ob">Mojeek dois</a></h2></li>
</ul></body></html>`;

const PAGINA = `<!doctype html><html><head><title>Guia</title><style>.x{color:red}</style></head>
<body><nav>Menu do site</nav><article><h1>Firewall com UFW</h1>
<p>Use <code>sudo ufw allow 22/tcp</code> para liberar o SSH &amp; proteger o servidor.</p>
<script>alert('nao entra')</script></main></article><footer>Rodapé</footer></body></html>`;

test('parsers dos buscadores extraem título, link e resumo do HTML falso', () => {
  const ddg = extrairLinksDuckDuckGo(HTML_DDG);
  assert.equal(ddg.length, 2);
  assert.equal(ddg[0].titulo, 'Guia do UFW & firewall');
  assert.equal(ddg[0].url, 'https://exemplo.test/ufw');
  assert.match(ddg[0].trecho, /Como configurar o ufw no Debian/);
  assert.equal(ddg[1].url, 'https://outro.test/artigo');

  const bing = extrairLinksBing(HTML_BING);
  assert.equal(bing.length, 2);
  assert.equal(bing[0].titulo, 'Primeiro do Bing');
  assert.equal(bing[0].url, 'https://bing1.test/a');
  assert.equal(bing[0].trecho, 'Trecho do primeiro.');
  assert.equal(bing[1].url, 'https://bing2.test/b');

  const mojeek = extrairLinksMojeek(HTML_MOJEEK);
  assert.equal(mojeek.length, 2);
  assert.equal(mojeek[0].url, 'https://mojeek1.test/x');
  assert.equal(mojeek[0].trecho, 'Resumo Mojeek.');
  assert.equal(mojeek[1].titulo, 'Mojeek dois');
});

test('extração da página tira script, estilo, menu e rodapé e decodifica entidades', () => {
  const txt = extrairTextoPagina(PAGINA);
  assert.match(txt, /Firewall com UFW/);
  assert.match(txt, /sudo ufw allow 22\/tcp/);
  assert.match(txt, /SSH & proteger/);
  assert.ok(!txt.includes('alert'));
  assert.ok(!txt.includes('color:red'));
  assert.ok(!txt.includes('Menu do site'));
  assert.ok(!txt.includes('Rodapé'));
  const curto = extrairTextoPagina(PAGINA, { maxChars: 30 });
  assert.ok(curto.length <= 31, 'texto cortado no limite');
  assert.ok(curto.endsWith('…'));
});

function fakeFetch(mapa, chamadas = []) {
  return async (url) => {
    chamadas.push(String(url));
    const alvo = mapa[String(url)];
    if (!alvo) return { ok: false, status: 404, headers: new Headers(), text: async () => '' };
    if (alvo.erro) throw new Error(alvo.erro);
    const corpo = alvo.corpo ?? '';
    const headers = new Headers({ 'content-type': alvo.tipo || 'text/html; charset=utf-8' });
    return {
      ok: alvo.status ? alvo.status < 400 : true,
      status: alvo.status || 200,
      headers,
      body: null,
      text: async () => corpo,
    };
  };
}

test('se o primeiro buscador falhar, tenta o próximo e devolve as fontes com o texto da página', async () => {
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://html.duckduckgo.com/html/?q=ufw&kl=br-pt': { erro: 'DuckDuckGo fora do ar' },
      'https://www.bing.com/search?q=ufw&setlang=pt-br': { corpo: HTML_BING },
      'https://bing1.test/a': { corpo: PAGINA },
    },
    chamadas,
  );
  // Sem override: DuckDuckGo falha (404), Bing (segundo da lista) responde.
  const avisos = [];
  const r = await pesquisarNaWeb('ufw', {
    config: carregarConfig({ ...baseConfig }),
    fetchImpl,
    logger: { warn: (m) => avisos.push(m) },
    maxPaginas: 1,
  });
  assert.ok(chamadas[0].includes('duckduckgo.com'), 'tentou DuckDuckGo primeiro');
  assert.ok(avisos.some((m) => /DuckDuckGo falhou/.test(m)));
  assert.equal(r.falhas.length, 1);
  assert.match(r.falhas[0], /^DuckDuckGo: DuckDuckGo fora do ar/);
  assert.equal(r.resultados.length, 2);
  assert.equal(r.resultados[0].titulo, 'Primeiro do Bing');
  assert.equal(r.resultados[0].pagina.lida, true);
  assert.match(r.resultados[0].pagina.texto, /sudo ufw allow 22\/tcp/);
  assert.equal(r.resultados[1].pagina.lida, false, 'só a primeira página foi lida');
  const textoFinal = formatarResultadoPesquisaWeb(r);
  assert.match(textoFinal, /Link: https:\/\/bing1\.test\/a/);
  assert.match(textoFinal, /Trecho lido da página/);
  assert.match(textoFinal, /citar o link dela/);
  assert.match(textoFinal, /resposta do modelo sem fonte/);
  assert.match(textoFinal, /Buscadores que falharam ou não tinham resultado: DuckDuckGo: DuckDuckGo fora do ar/);
});

test('quando o primeiro buscador funciona, não chama os outros', async () => {
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://primeiro.test/?q=debian': { corpo: HTML_DDG },
      'https://exemplo.test/ufw': { corpo: PAGINA },
      'https://outro.test/artigo': { corpo: PAGINA },
    },
    chamadas,
  );
  const config = carregarConfig({ ...baseConfig });
  config.pesquisaWeb.mecanismoUrl = 'https://primeiro.test/?q={q}';
  const r = await pesquisarNaWeb('debian', { config, fetchImpl, maxPaginas: 2 });
  assert.equal(r.falhas.length, 0);
  assert.equal(r.resultados.length, 2);
  assert.equal(r.resultados[0].url, 'https://exemplo.test/ufw');
  assert.equal(r.resultados[0].pagina.lida, true);
  assert.ok(chamadas.every((u) => u.startsWith('https://primeiro.test/') || u.includes('.test/')));
  assert.equal(chamadas.filter((u) => u === 'https://primeiro.test/?q=debian').length, 1);
});

test('se todos os buscadores falharem, o erro é claro e não inventa fonte', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('bing.com/search')) return fakeFetch({})(url);
    throw new Error('sem internet');
  };
  await assert.rejects(
    () => pesquisarNaWeb('qualquer coisa', { config: {}, fetchImpl, timeoutMs: 500 }),
    (erro) => {
      assert.match(erro.message, /Não consegui pesquisar na web agora/);
      assert.match(erro.message, /DuckDuckGo: sem internet/);
      assert.match(erro.message, /Bing: o site respondeu erro 404/);
      assert.match(erro.message, /Mojeek: sem internet/);
      assert.match(erro.message, /Nenhuma fonte foi inventada/);
      return true;
    },
  );
});

test('se o buscador responder sem resultados, avisa que nenhum resultado foi achado', async () => {
  const fetchImpl = fakeFetch({ 'https://vazio.test/?q=xyz': { corpo: '<html><body>Nada aqui</body></html>' } });
  await assert.rejects(
    () => pesquisarNaWeb('xyz', { config: { pesquisaWeb: { mecanismoUrl: 'https://vazio.test/?q={q}' } }, fetchImpl }),
    /Nenhum resultado|não consegui pesquisar/i,
  );
});

test('página que não abre não derruba a pesquisa: a fonte fica marcada como não lida', async () => {
  const fetchImpl = fakeFetch({
    'https://busca.test/?q=erro': { corpo: HTML_BING },
    'https://bing1.test/a': { erro: 'ECONNREFUSED' },
    'https://bing2.test/b': { status: 500, corpo: 'erro' },
  });
  const config = carregarConfig({ ...baseConfig });
  config.pesquisaWeb.mecanismoUrl = 'https://busca.test/?q={q}';
  const r = await pesquisarNaWeb('erro', { config, fetchImpl, maxPaginas: 2 });
  assert.equal(r.resultados.length, 2);
  assert.equal(r.resultados[0].pagina.lida, false);
  assert.match(r.resultados[0].pagina.erro, /ECONNREFUSED/);
  assert.equal(r.resultados[1].pagina.lida, false);
  const txt = formatarResultadoPesquisaWeb(r);
  assert.match(txt, /A página não foi lida/);
  assert.match(txt, /Link: https:\/\/bing1\.test\/a/);

  // ler_paginas=false nem tenta abrir as páginas.
  const chamadas = [];
  const ff = fakeFetch({ 'https://busca.test/?q=erro': { corpo: HTML_BING } }, chamadas);
  const r2 = await pesquisarNaWeb('erro', { config, fetchImpl: ff, lerPaginas: false });
  assert.equal(r2.resultados.length, 2);
  assert.ok(chamadas.every((u) => u === 'https://busca.test/?q=erro'));
});

test('config valida WEB_SEARCH_URL e traz os padrões da pesquisa', () => {
  const sem = carregarConfig({ ...baseConfig });
  assert.equal(sem.pesquisaWeb.mecanismoUrl, '');
  assert.equal(sem.pesquisaWeb.timeoutMs, 8000);
  assert.equal(sem.pesquisaWeb.maxResultados, 5);
  assert.equal(sem.pesquisaWeb.maxPaginas, 3);
  assert.throws(
    () => carregarConfig({ ...baseConfig, WEB_SEARCH_URL: 'https://busca.test/?q=fixo' }),
    /WEB_SEARCH_URL inválida/,
  );
  assert.throws(() => carregarConfig({ ...baseConfig, WEB_SEARCH_URL: 'ftp://x/{q}' }), /WEB_SEARCH_URL inválida/);
  const com = carregarConfig({ ...baseConfig, WEB_SEARCH_URL: 'https://busca.test/?q={q}' });
  assert.equal(com.pesquisaWeb.mecanismoUrl, 'https://busca.test/?q={q}');
});

test('prompt de sistema explica a pesquisa na web com fontes e separa fato de resposta do modelo', () => {
  const prompt = montarPromptSistema({ memorias: [] });
  assert.match(prompt, /## Pesquisa na web/);
  assert.match(prompt, /pesquisar_web/);
  assert.match(prompt, /Todo fato tirado de uma página pesquisada deve citar a fonte com link Markdown/);
  assert.match(prompt, /resposta do modelo sem fonte/);
  assert.match(prompt, /Nunca invente links, títulos, trechos ou resultados de pesquisa/);
  assert.match(prompt, /Para repositórios, código e licenças no GitHub, use pesquisar_github/);
  assert.ok(!prompt.includes('você não tem busca na web'));
});

async function iniciarServidorWebFalso({ busca, paginas = {} }) {
  const pedidos = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    pedidos.push(url.pathname + url.search);
    if (url.pathname === '/busca') {
      const r = busca(url.searchParams.get('q') || '');
      res.writeHead(r.status || 200, { 'Content-Type': r.tipo || 'text/html; charset=utf-8' });
      res.end(r.corpo || '');
      return;
    }
    if (paginas[url.pathname]) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(paginas[url.pathname]);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('não achei');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    pedidos,
    fechar: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

test('fluxo completo no chat: modelo pesquisa, recebe fontes e a resposta final mostra os links', async () => {
  const web = await iniciarServidorWebFalso({
    busca: () => ({
      corpo: `<html><body>
        <a class="result__a" href="https://exemplo.test/ufw">Guia do UFW</a>
        <span class="result__snippet">Libere portas com ufw.</span>
        <a class="result__a" href="https://exemplo.test/debian">Debian e firewall</a>
        <span class="result__snippet">Outro guia.</span>
      </body></html>`,
    }),
    paginas: {
      '/ufw': '<html><body><article><h1>UFW no Debian</h1><p>O comando correto é sudo ufw allow 22/tcp.</p></article></body></html>',
      '/debian': '<html><body><main><p>No Debian, instale com apt install ufw.</p></main></body></html>',
    },
  });
  // Os links do HTML falso apontam para exemplo.test; o fetch do teste redireciona
  // esses endereços para o servidor local só para provar a leitura da página.
  const amb = await criarAmbiente({
    env: { WEB_SEARCH_URL: `${web.base}/busca?q={q}`, WEB_READ_MAX_PAGES: '1' },
    handler: (body) => {
      const ultima = body.messages.at(-1);
      if (ultima.role === 'tool') {
        amb.ultimoResultadoTool = ultima.content;
        return texto('Segundo o guia, use sudo ufw allow 22/tcp.');
      }
      if (ultima.role === 'user' && /pesquise/i.test(ultima.content)) {
        return ferramenta('pesquisar_web', { consulta: 'ufw debian' }, { id: 'call_web' });
      }
      return texto('ok');
    },
  });
  // Redireciona exemplo.test para o servidor local (só para o teste).
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (url, opcoes) => {
    const u = String(url);
    if (u.startsWith('https://exemplo.test/')) return fetchOriginal(`${web.base}${new URL(u).pathname}`, opcoes);
    return fetchOriginal(url, opcoes);
  };
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Pesquise na web como liberar SSH com ufw no Debian.' });
    assert.equal(r.status, 200);
    assert.ok(web.pedidos.some((p) => p.startsWith('/busca?q=ufw%20debian')), 'buscou de verdade no buscador configurado');
    assert.ok(web.pedidos.includes('/ufw'), 'leu a primeira página');

    const resultado = amb.ultimoResultadoTool || '';
    assert.match(resultado, /Resultado da pesquisa na web por "ufw debian"/);
    assert.match(resultado, /Link: https:\/\/exemplo\.test\/ufw/);
    assert.match(resultado, /Trecho lido da página/);
    assert.match(resultado, /sudo ufw allow 22\/tcp/);
    assert.match(resultado, /Como usar estas fontes na resposta/);
    assert.ok(resultado.includes('https://exemplo.test/debian'), 'segunda fonte também aparece');
    assert.ok(!JSON.stringify(amb.fake.chamadas).includes('WEB_SEARCH_URL'), 'nada de variável secreta no prompt');

    const final = r.dados.mensagens.at(-1);
    assert.equal(final.conteudo.includes('Segundo o guia, use sudo ufw allow 22/tcp.'), true);
    assert.match(final.conteudo, /\*\*Fontes consultadas:\*\*/);
    assert.match(final.conteudo, /\[Guia do UFW\]\(https:\/\/exemplo\.test\/ufw\)/);
    assert.match(final.conteudo, /Debian e firewall\]\(https:\/\/exemplo\.test\/debian\) \(página não lida\)/);
    assert.match(final.conteudo, /resposta do modelo sem fonte/);
    assert.match(final.resumo, /Pesquisar na web: ufw debian — concluído/);
  } finally {
    globalThis.fetch = fetchOriginal;
    await amb.fechar();
    await web.fechar();
  }
});

test('fluxo no chat quando a busca falha: erro claro, nada inventado e o chat continua', async () => {
  const web = await iniciarServidorWebFalso({
    busca: () => ({ status: 503, corpo: 'indisponível' }),
  });
  const amb = await criarAmbiente({
    env: { WEB_SEARCH_URL: `${web.base}/busca?q={q}`, WEB_SEARCH_TIMEOUT_MS: '1500' },
    handler: (body) => {
      const ultima = body.messages.at(-1);
      if (ultima.role === 'tool') {
        amb.ultimoResultadoTool = ultima.content;
        return texto('Não consegui pesquisar na web agora. Tente de novo mais tarde.');
      }
      if (ultima.role === 'user') return ferramenta('pesquisar_web', { consulta: 'notícia de hoje' }, { id: 'call_falha' });
      return texto('ok');
    },
  });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Qual a notícia de hoje?' });
    assert.equal(r.status, 200);
    assert.match(amb.ultimoResultadoTool, /^ERRO: Não consegui pesquisar na web agora/);
    assert.match(amb.ultimoResultadoTool, /Nenhuma fonte foi inventada/);
    assert.match(amb.ultimoResultadoTool, /não foi executada/i);
    const final = r.dados.mensagens.at(-1);
    assert.ok(!final.conteudo.includes('**Fontes consultadas:**'), 'sem fontes inventadas quando a busca falha');
    assert.match(final.conteudo, /Não consegui pesquisar na web agora/);
    assert.match(final.resumo, /Pesquisar na web: notícia de hoje/);
    assert.match(final.resumo, /falhou|não foi executada/i);
  } finally {
    await amb.fechar();
    await web.fechar();
  }
});
