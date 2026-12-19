import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { criarAmbiente, criarCliente, ferramenta, SENHA_TESTE, texto } from './helpers.js';
import { carregarConfig } from '../src/config.js';
import { montarPromptSistema } from '../src/prompts.js';
import {
  limparCacheGithub,
  normalizarRepositorio,
  pesquisarGithub,
  resumirLicenca,
} from '../src/github-busca.js';

const baseConfig = {
  APP_PASSWORD: 'senha-boa-123',
  AGENT_TOKEN: 'token-bom-com-20-caracteres',
  GITHUB_API_URL: 'https://api.github.test',
};

function fakeResp({ status = 200, body = {}, headers = {} } = {}) {
  const texto = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => texto,
  };
}

function fakeFetch(mapa, chamadas = []) {
  return async (url, opcoes = {}) => {
    chamadas.push({ url: String(url), headers: opcoes.headers || {} });
    const chave = String(url);
    const valor = typeof mapa[chave] === 'function' ? await mapa[chave](opcoes) : mapa[chave];
    if (!valor) return fakeResp({ status: 404, body: { message: 'Not Found' } });
    if (valor.erro) throw new Error(valor.erro);
    return fakeResp(valor);
  };
}

const REPO_UFW = {
  full_name: 'ufw/guia',
  html_url: 'https://github.com/ufw/guia',
  description: 'Guia de firewall com ufw para Debian.',
  stargazers_count: 420,
  language: 'Shell',
  license: { spdx_id: 'MIT', name: 'MIT License', key: 'mit' },
  open_issues_count: 7,
  default_branch: 'main',
  pushed_at: '2026-11-20T12:00:00Z',
};

test('licenças: resume o que pode e o que não pode e trata projeto sem licença', () => {
  assert.equal(resumirLicenca({ spdx_id: 'MIT', name: 'MIT License' }).nome, 'MIT License (MIT)');
  assert.match(resumirLicenca({ spdx_id: 'MIT', name: 'MIT License' }).detalhe, /permissiva: pode usar, modificar e redistribuir/);
  assert.match(resumirLicenca({ spdx_id: 'Apache-2.0', name: 'Apache License 2.0' }).detalhe, /permissiva/);
  assert.match(resumirLicenca({ spdx_id: 'GPL-3.0', name: 'GNU GPL v3' }).detalhe, /Copyleft \(GPL\)/);
  assert.match(resumirLicenca({ spdx_id: 'AGPL-3.0', name: 'GNU AGPL v3' }).detalhe, /Copyleft de rede/);
  assert.match(resumirLicenca({ spdx_id: 'MPL-2.0', name: 'Mozilla Public License 2.0' }).detalhe, /Copyleft fraco/);
  assert.match(resumirLicenca({ spdx_id: 'CC0-1.0', name: 'CC0' }).detalhe, /Domínio público/);
  const sem = resumirLicenca(null);
  assert.equal(sem.nome, 'Sem licença declarada');
  assert.match(sem.detalhe, /todos os direitos reservados/);
  assert.match(resumirLicenca({ spdx_id: 'NOASSERTION', name: 'Other' }).detalhe, /sem licença|direitos reservados/i);

  assert.equal(normalizarRepositorio('torvalds/linux'), 'torvalds/linux');
  assert.equal(normalizarRepositorio('https://github.com/torvalds/linux.git'), 'torvalds/linux');
  assert.equal(normalizarRepositorio('https://github.com/torvalds/linux/'), 'torvalds/linux');
  assert.equal(normalizarRepositorio('a/b/c'), '');
  assert.equal(normalizarRepositorio('sem-barra'), '');
});

test('busca de repositórios: devolve nome, descrição, estrelas, linguagem, licença, último push e link sem chave', async () => {
  limparCacheGithub();
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://api.github.test/search/repositories?q=ufw%20language%3Ashell&sort=stars&order=desc&per_page=5': {
        body: {
          items: [
            REPO_UFW,
            {
              full_name: 'alguem/sem-licenca',
              html_url: 'https://github.com/alguem/sem-licenca',
              description: '',
              stargazers_count: 3,
              language: null,
              license: null,
              pushed_at: '2025-01-02T00:00:00Z',
            },
          ],
        },
      },
    },
    chamadas,
  );
  const config = carregarConfig({ ...baseConfig, GITHUB_SEARCH_MAX_FILES: '2' });
  const r = await pesquisarGithub({ modo: 'repositorios', consulta: 'ufw', linguagem: 'shell' }, { config, fetchImpl });
  assert.equal(r.modo, 'repositorios');
  assert.equal(r.fontes.length, 2);
  assert.equal(r.fontes[0].url, 'https://github.com/ufw/guia');
  assert.equal(r.fontes[0].licenca, 'MIT License (MIT)');
  assert.equal(r.fontes[1].licenca, 'Sem licença declarada');
  const s = r.saida;
  assert.match(s, /\[1\] ufw\/guia/);
  assert.match(s, /Link: https:\/\/github\.com\/ufw\/guia/);
  assert.match(s, /Descrição: Guia de firewall com ufw para Debian\./);
  assert.match(s, /Estrelas: 420/);
  assert.match(s, /Linguagem: Shell/);
  assert.match(s, /Licença: MIT License \(MIT\) — Licença permissiva/);
  assert.match(s, /Último push \(aproximado do último commit\): 20\/11\/2026/);
  assert.match(s, /Licença: Sem licença declarada — Sem licença declarada: por padrão o código é "todos os direitos reservados"/);
  assert.match(s, /Como usar estas fontes na resposta/);
  assert.match(s, /Sempre diga a licença do projeto/);
  assert.equal(chamadas.length, 1, 'uma única requisição ao GitHub');
  assert.equal(chamadas[0].headers.Authorization, undefined, 'sem chave não manda Authorization');
  assert.equal(chamadas[0].headers['User-Agent'], 'DeepHat');
  assert.equal(config.githubBusca.maxArquivosCodigo, 2);
});

test('detalhes do repositório: README curto, licença, linguagem, issues e link; usa GITHUB_TOKEN se existir', async () => {
  limparCacheGithub();
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://api.github.test/repos/ufw/guia': { body: REPO_UFW },
      'https://api.github.test/repos/ufw/guia/readme': {
        body: '# Guia do UFW\n\nUse `sudo ufw allow 22/tcp` para liberar o SSH.\n'.repeat(2),
      },
    },
    chamadas,
  );
  const config = carregarConfig({ ...baseConfig, GITHUB_TOKEN: 'token-gh-falso-123' });
  const r = await pesquisarGithub({ modo: 'detalhes', repositorio: 'https://github.com/ufw/guia' }, { config, fetchImpl });
  const s = r.saida;
  assert.match(s, /Detalhes do repositório no GitHub: ufw\/guia/);
  assert.match(s, /Licença: MIT License \(MIT\) — Licença permissiva/);
  assert.match(s, /Linguagem principal: Shell/);
  assert.match(s, /Issues abertas: 7/);
  assert.match(s, /Branch padrão: main/);
  assert.match(s, /README \(trecho curto\):\n# Guia do UFW/);
  assert.match(s, /README \(trecho curto\):[\s\S]*sudo ufw allow 22\/tcp/);
  assert.ok(!s.includes('token-gh-falso-123'), 'o token nunca aparece na saída');
  assert.equal(r.fontes[0].url, 'https://github.com/ufw/guia');
  assert.equal(r.fontes[0].licenca, 'MIT License (MIT)');
  assert.equal(chamadas[0].headers.Authorization, 'Bearer token-gh-falso-123');
  assert.equal(chamadas[1].headers.Accept, 'application/vnd.github.raw+json');

  // README ausente não derruba os detalhes.
  limparCacheGithub();
  const semReadme = fakeFetch({
    'https://api.github.test/repos/ufw/guia': { body: REPO_UFW },
    'https://api.github.test/repos/ufw/guia/readme': { status: 404, body: { message: 'Not Found' } },
  });
  const r2 = await pesquisarGithub({ modo: 'detalhes', repositorio: 'ufw/guia' }, { config, fetchImpl: semReadme });
  assert.match(r2.saida, /README não disponível|README vazio/);
  assert.match(r2.saida, /Licença: MIT License \(MIT\)/);
});

test('limite grátis do GitHub: erro claro com horário e sem repetir pedidos enquanto bloqueado', async () => {
  limparCacheGithub();
  const reset = Math.floor((Date.now() + 10 * 60_000) / 1000);
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://api.github.test/search/repositories?q=ufw&sort=stars&order=desc&per_page=5': {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
        body: { message: 'API rate limit exceeded for 1.2.3.4' },
      },
    },
    chamadas,
  );
  const config = carregarConfig({ ...baseConfig });
  await assert.rejects(
    () => pesquisarGithub({ modo: 'repositorios', consulta: 'ufw' }, { config, fetchImpl }),
    (erro) => {
      assert.match(erro.message, /O limite grátis do GitHub foi atingido\. Tente de novo depois de /);
      assert.match(erro.message, /Configure GITHUB_TOKEN no servidor/);
      assert.match(erro.message, /Nada foi inventado/);
      return true;
    },
  );
  assert.equal(chamadas.length, 1);
  // Segunda tentativa enquanto bloqueado nem chama o GitHub.
  await assert.rejects(
    () => pesquisarGithub({ modo: 'repositorios', consulta: 'debian' }, { config, fetchImpl }),
    /O limite grátis do GitHub foi atingido/,
  );
  assert.equal(chamadas.length, 1, 'não gastou outro pedido com o limite estourado');
});

test('erros do GitHub: 404, token recusado, 403 comum, 5xx e falha de rede têm mensagens claras e sem vazar token', async () => {
  limparCacheGithub();
  const config = carregarConfig({ ...baseConfig, GITHUB_TOKEN: 'segredo-nao-pode-vazar' });
  await assert.rejects(
    () => pesquisarGithub({ modo: 'detalhes', repositorio: 'nao/existe' }, { config, fetchImpl: fakeFetch({}) }),
    /Não encontrei esse item no GitHub\. Confira o nome do repositório/,
  );
  await assert.rejects(
    () =>
      pesquisarGithub(
        { modo: 'detalhes', repositorio: 'ufw/guia' },
        { config, fetchImpl: fakeFetch({ 'https://api.github.test/repos/ufw/guia': { status: 401, body: { message: 'Bad credentials' } } }) },
      ),
    (erro) => {
      assert.match(erro.message, /GITHUB_TOKEN foi recusado pelo GitHub/);
      assert.ok(!erro.message.includes('segredo-nao-pode-vazar'));
      return true;
    },
  );
  await assert.rejects(
    () =>
      pesquisarGithub(
        { modo: 'detalhes', repositorio: 'ufw/guia' },
        { config, fetchImpl: fakeFetch({ 'https://api.github.test/repos/ufw/guia': { status: 403, body: { message: 'Forbidden' } } }) },
      ),
    /O GitHub recusou a consulta \(HTTP 403: Forbidden\)/,
  );
  await assert.rejects(
    () =>
      pesquisarGithub(
        { modo: 'detalhes', repositorio: 'ufw/guia' },
        { config, fetchImpl: fakeFetch({ 'https://api.github.test/repos/ufw/guia': { status: 503, body: { message: 'unavailable' } } }) },
      ),
    /O GitHub respondeu erro 503 agora/,
  );
  await assert.rejects(
    () =>
      pesquisarGithub(
        { modo: 'detalhes', repositorio: 'ufw/guia' },
        { config, fetchImpl: fakeFetch({ 'https://api.github.test/repos/ufw/guia': { erro: 'getaddrinfo ENOTFOUND api.github.com' } }) },
      ),
    /Não consegui falar com o GitHub agora \(getaddrinfo ENOTFOUND/,
  );
});

test('busca de código sem chave: sem repositório explica que precisa de GITHUB_TOKEN ou de um repositório', async () => {
  limparCacheGithub();
  const chamadas = [];
  const config = carregarConfig({ ...baseConfig });
  await assert.rejects(
    () => pesquisarGithub({ modo: 'codigo', consulta: 'ufw allow' }, { config, fetchImpl: fakeFetch({}, chamadas) }),
    (erro) => {
      assert.match(erro.message, /busca de código em todos os repositórios do GitHub exige login/);
      assert.match(erro.message, /GITHUB_TOKEN não está configurado/);
      assert.match(erro.message, /informe o repositório \(dono\/nome\)/);
      assert.match(erro.message, /repositórios e os detalhes funcionam sem chave/);
      return true;
    },
  );
  assert.equal(chamadas.length, 0, 'nem tenta chamar o GitHub sem chave nesse caso');
});

test('busca de código sem chave dentro de um repositório: acha a linha, devolve link e licença sem usar a busca de código', async () => {
  limparCacheGithub();
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://api.github.test/repos/ufw/guia': { body: REPO_UFW },
      'https://api.github.test/repos/ufw/guia/git/trees/main?recursive=1': {
        body: {
          tree: [
            { path: 'README.md', type: 'blob', size: 120 },
            { path: 'src/firewall.sh', type: 'blob', size: 80 },
            { path: 'node_modules/lib/x.js', type: 'blob', size: 50 },
            { path: 'package-lock.json', type: 'blob', size: 50 },
            { path: 'assets/logo.png', type: 'blob', size: 5000 },
          ],
        },
      },
      'https://api.github.test/repos/ufw/guia/contents/README.md?ref=main': {
        body: '# Guia\n\nUse sudo ufw allow 22/tcp para liberar o SSH.\nOutra linha qualquer.\n',
      },
      'https://api.github.test/repos/ufw/guia/contents/src/firewall.sh?ref=main': {
        body: '#!/bin/sh\nufw default deny\n',
      },
    },
    chamadas,
  );
  const config = carregarConfig({ ...baseConfig });
  const r = await pesquisarGithub({ modo: 'codigo', consulta: 'ufw allow', repositorio: 'ufw/guia' }, { config, fetchImpl });
  const s = r.saida;
  assert.match(s, /Resultado da busca de código no repositório ufw\/guia por "ufw allow"/);
  assert.match(s, /\[1\] ufw\/guia\/README\.md \(linha 3\)/);
  assert.match(s, /Link: https:\/\/github\.com\/ufw\/guia\/blob\/main\/README\.md#L3/);
  assert.match(s, /Trecho: .*sudo ufw allow 22\/tcp/);
  assert.match(s, /Licença do repositório: MIT License \(MIT\) — Licença permissiva/);
  assert.match(s, /Repositório analisado:\nLink: https:\/\/github\.com\/ufw\/guia/);
  assert.equal(r.fontes[0].licenca, 'MIT License (MIT)');
  assert.ok(chamadas.every((c) => !c.url.includes('/search/code')), 'não usou a busca de código do GitHub');
  assert.ok(chamadas.every((c) => c.headers.Authorization === undefined));
  assert.ok(!chamadas.some((c) => c.url.includes('node_modules') || c.url.includes('package-lock') || c.url.includes('logo.png')));
});

test('busca de código dentro do repositório sem achar nada avisa sem inventar e respeita o teto de arquivos', async () => {
  limparCacheGithub();
  const mapa = {
    'https://api.github.test/repos/ufw/guia': { body: REPO_UFW },
    'https://api.github.test/repos/ufw/guia/git/trees/main?recursive=1': {
      body: { tree: [{ path: 'a.js', type: 'blob', size: 10 }, { path: 'b.js', type: 'blob', size: 10 }] },
    },
    'https://api.github.test/repos/ufw/guia/contents/a.js?ref=main': { body: 'const x = 1;\n' },
    'https://api.github.test/repos/ufw/guia/contents/b.js?ref=main': { body: 'const y = 2;\n' },
  };
  const config = carregarConfig({ ...baseConfig });
  const r = await pesquisarGithub({ modo: 'codigo', consulta: 'inexistente', repositorio: 'ufw/guia' }, { config, fetchImpl: fakeFetch(mapa) });
  assert.match(r.saida, /Nenhum trecho com todos os termos foi encontrado/);
  assert.match(r.saida, /Nenhuma fonte foi inventada/);
  assert.equal(r.fontes.length, 1, 'aponta o repositório analisado');

  // Com muitos arquivos e teto de pedidos, para antes de estourar o limite grátis.
  limparCacheGithub();
  const arvore = Array.from({ length: 20 }, (_, i) => ({ path: `f${i}.js`, type: 'blob', size: 10 }));
  const grande = {
    'https://api.github.test/repos/ufw/guia': { body: REPO_UFW },
    'https://api.github.test/repos/ufw/guia/git/trees/main?recursive=1': { body: { tree: arvore } },
  };
  for (let i = 0; i < 20; i++) grande[`https://api.github.test/repos/ufw/guia/contents/f${i}.js?ref=main`] = { body: 'nada aqui\n' };
  const configMuitos = carregarConfig({ ...baseConfig, GITHUB_SEARCH_MAX_FILES: '20' });
  await assert.rejects(
    () => pesquisarGithub({ modo: 'codigo', consulta: 'zzz', repositorio: 'ufw/guia' }, { config: configMuitos, fetchImpl: fakeFetch(grande) }),
    /mais de 10 pedidos ao GitHub e eu parei para não gastar o limite grátis/,
  );
});

test('busca de código com GITHUB_TOKEN usa a busca de código do GitHub e manda o token', async () => {
  limparCacheGithub();
  const chamadas = [];
  const fetchImpl = fakeFetch(
    {
      'https://api.github.test/search/code?q=ufw%20allow%20repo%3Aufw%2Fguia&per_page=5': {
        body: {
          items: [
            {
              repository: { full_name: 'ufw/guia' },
              path: 'src/firewall.sh',
              html_url: 'https://github.com/ufw/guia/blob/main/src/firewall.sh',
              text_matches: [{ fragment: 'ufw allow 22/tcp\nufw enable' }],
            },
          ],
        },
      },
      'https://api.github.test/repos/ufw/guia': { body: REPO_UFW },
    },
    chamadas,
  );
  const config = carregarConfig({ ...baseConfig, GITHUB_TOKEN: 'token-busca-codigo' });
  const r = await pesquisarGithub({ modo: 'codigo', consulta: 'ufw allow', repositorio: 'ufw/guia' }, { config, fetchImpl });
  assert.match(r.saida, /\[1\] ufw\/guia\/src\/firewall\.sh/);
  assert.match(r.saida, /Link: https:\/\/github\.com\/ufw\/guia\/blob\/main\/src\/firewall\.sh/);
  assert.match(r.saida, /Trecho: ufw allow 22\/tcp/);
  assert.match(r.saida, /Licença do repositório: MIT License \(MIT\)/);
  assert.equal(chamadas[0].headers.Authorization, 'Bearer token-busca-codigo');
  assert.equal(chamadas[0].headers.Accept, 'application/vnd.github.text-match+json');

  // Sem repositório informado, a licença não vem na busca de código e o texto avisa.
  limparCacheGithub();
  const semRepo = fakeFetch({
    'https://api.github.test/search/code?q=parse_config&per_page=5': {
      body: {
        items: [
          {
            repository: { full_name: 'alguem/proj' },
            path: 'lib/config.js',
            html_url: 'https://github.com/alguem/proj/blob/main/lib/config.js',
            text_matches: [{ fragment: 'function parse_config(x) {}' }],
          },
        ],
      },
    },
  });
  const r2 = await pesquisarGithub({ modo: 'codigo', consulta: 'parse_config' }, { config, fetchImpl: semRepo });
  assert.match(r2.saida, /Licença: não veio na busca de código\. Use o modo "detalhes"/);
  assert.match(r2.fontes[0].url, /alguem\/proj\/blob\/main\/lib\/config\.js/);
});

test('prompt de sistema explica a pesquisa no GitHub, licenças e o limite grátis', () => {
  const prompt = montarPromptSistema({ memorias: [] });
  assert.match(prompt, /## Pesquisa no GitHub/);
  assert.match(prompt, /pesquisar_github com três modos/);
  assert.match(prompt, /Sempre destaque a licença do projeto/);
  assert.match(prompt, /todos os direitos reservados/);
  assert.match(prompt, /Se o limite grátis do GitHub for atingido/);
  assert.match(prompt, /Nunca invente repositórios, estrelas, licenças, trechos de código ou links/);
  assert.ok(!prompt.includes('ainda não tem consulta ao GitHub'));
});

async function iniciarGithubFalso() {
  const pedidos = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    pedidos.push({ caminho: url.pathname + url.search, auth: req.headers.authorization || '' });
    const json = (corpo) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(corpo));
    };
    if (url.pathname === '/repos/ufw/guia') return json(REPO_UFW);
    if (url.pathname === '/repos/ufw/guia/readme') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('# Guia do UFW\n\nInstale com `sudo apt install ufw` e libere o SSH com `sudo ufw allow 22/tcp`.\n');
      return;
    }
    if (url.pathname === '/search/repositories') {
      return json({ items: [REPO_UFW] });
    }
    if (url.pathname === '/repos/ufw/guia/git/trees/main') {
      return json({ tree: [{ path: 'README.md', type: 'blob', size: 120 }] });
    }
    if (url.pathname === '/repos/ufw/guia/contents/README.md') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('# Guia\n\nsudo ufw allow 22/tcp\n');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not Found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    pedidos,
    fechar: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

test('fluxo completo no chat: modelo usa pesquisar_github, recebe licença/README e a resposta final mostra os links', async () => {
  limparCacheGithub();
  const gh = await iniciarGithubFalso();
  const amb = await criarAmbiente({
    env: { GITHUB_API_URL: gh.base, SUMMARY_EVERY: '1000' },
    handler: (body) => {
      const ultima = body.messages.at(-1);
      if (ultima.role === 'tool') {
        amb.ultimoResultadoTool = ultima.content;
        return texto('O repositório [1](https://github.com/ufw/guia) usa a licença MIT e ensina a liberar o SSH com ufw.');
      }
      if (ultima.role === 'user' && /detalhes/i.test(ultima.content)) {
        return ferramenta('pesquisar_github', { modo: 'detalhes', repositorio: 'ufw/guia' }, { id: 'call_gh' });
      }
      return texto('ok');
    },
  });
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, {
      conteudo: 'Veja os detalhes do repositório ufw/guia no GitHub e me diga a licença.',
    });
    assert.equal(r.status, 200);
    assert.ok(gh.pedidos.some((p) => p.caminho === '/repos/ufw/guia'));
    assert.ok(gh.pedidos.some((p) => p.caminho === '/repos/ufw/guia/readme'));
    assert.ok(gh.pedidos.every((p) => p.auth === ''), 'sem GITHUB_TOKEN, nenhuma chave é enviada');

    const res = amb.ultimoResultadoTool || '';
    assert.match(res, /Licença: MIT License \(MIT\) — Licença permissiva/);
    assert.match(res, /Issues abertas: 7/);
    assert.match(res, /README \(trecho curto\):\n# Guia do UFW/);
    assert.match(res, /sudo ufw allow 22\/tcp/);

    const final = r.dados.mensagens.at(-1);
    assert.match(final.conteudo, /usa a licença MIT/);
    assert.match(final.conteudo, /\*\*Fontes consultadas:\*\*/);
    assert.match(final.conteudo, /\[ufw\/guia\]\(https:\/\/github\.com\/ufw\/guia\) \(licença: MIT License \(MIT\)\)/);
    assert.match(final.conteudo, /resposta do modelo sem fonte/);
    assert.match(final.resumo, /Ver detalhes no GitHub: ufw\/guia/);
  } finally {
    await amb.fechar();
    await gh.fechar();
  }
});

test('fluxo no chat quando o limite do GitHub estoura: erro claro, sem fonte inventada e o chat continua', async () => {
  limparCacheGithub();
  const reset = Math.floor((Date.now() + 10 * 60_000) / 1000);
  const server = http.createServer((req, res) => {
    res.writeHead(403, {
      'Content-Type': 'application/json',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(reset),
    });
    res.end(JSON.stringify({ message: 'API rate limit exceeded' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const amb = await criarAmbiente({
    env: { GITHUB_API_URL: base, SUMMARY_EVERY: '1000' },
    handler: (body) => {
      const ultima = body.messages.at(-1);
      if (ultima.role === 'tool') {
        amb.ultimoResultadoTool = ultima.content;
        return texto('O limite grátis do GitHub acabou de ser atingido; tente de novo mais tarde.');
      }
      if (ultima.role === 'user') return ferramenta('pesquisar_github', { modo: 'repositorios', consulta: 'ufw' }, { id: 'call_limite' });
      return texto('ok');
    },
  });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Busque o ufw no GitHub.' });
    assert.equal(r.status, 200);
    assert.match(amb.ultimoResultadoTool, /^ERRO: O limite grátis do GitHub foi atingido\. Tente de novo depois de /);
    assert.match(amb.ultimoResultadoTool, /não foi executada/i);
    const final = r.dados.mensagens.at(-1);
    assert.ok(!final.conteudo.includes('**Fontes consultadas:**'), 'sem fontes inventadas');
    assert.match(final.conteudo, /limite grátis do GitHub/);
    assert.match(final.resumo, /Buscar repositórios no GitHub: ufw/);
  } finally {
    await amb.fechar();
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }
});
