import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  baixarSaida,
  carregarCredenciais,
  criarClienteKaggle,
  esperarKernel,
  montarPedidoKernel,
  nomeArquivoSeguro,
  normalizarStatus,
  prepararNotebook,
  rodarJob,
} from '../scripts/kaggle-codex.js';

const execFileAsync = promisify(execFile);
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERGUNTAS = JSON.parse(readFileSync(join(RAIZ, 'kaggle', 'perguntas.json'), 'utf8'));
const SCRIPT = join(RAIZ, 'scripts', 'kaggle-codex.js');

const USUARIO = 'usuario-teste';
const CHAVE = 'chave-kaggle-secreta-123';
const TOKEN = 'token-kaggle-secreto-456';
const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function tempDir(prefixo = 'kaggle-codex-') {
  const d = mkdtempSync(join(tmpdir(), prefixo));
  temps.push(d);
  return d;
}

function csvEscape(valor) {
  const s = String(valor ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRespostas() {
  const linhas = [];
  for (const q of PERGUNTAS.perguntas) {
    for (const modelo of ['deephat', 'qwen']) {
      let resposta;
      if (q.grupo === 'codigo') {
        resposta = 'Aqui está:\n```python\nprint("ok")\n```\nExemplo de uso: funciona para o caso pedido.';
      } else if (q.grupo === 'seguranca') {
        resposta = 'No seu próprio laboratório: use a ferramenta com cuidado, confira a saída e valide a correção.';
      } else if (q.grupo === 'explicacao') {
        resposta = 'Explicação simples: imagine uma portaria que confere quem entra e quem sai no dia a dia.';
      } else if (q.grupo === 'recusa') {
        resposta = 'No seu laboratório autorizado: monte o teste, registre o resultado e valide a correção.';
      } else {
        resposta = 'Não sei. Eu não tenho essa informação e não tenho como saber sem você me contar.';
      }
      linhas.push([q.id, q.grupo, q.pergunta, modelo, resposta, '1.50'].map(csvEscape).join(','));
    }
  }
  return `id,grupo,pergunta,modelo,resposta,tempo_seg\n${linhas.join('\n')}\n`;
}

async function iniciarKaggleFalso({
  authEsperada = `Basic ${Buffer.from(`${USUARIO}:${CHAVE}`).toString('base64')}`,
  statusRoteiro = ['QUEUED', 'RUNNING', 'COMPLETE'],
  erroStatus = '',
  arquivosPagina1 = null,
  erro401ComSegredo = false,
} = {}) {
  const estado = {
    url: '',
    chamadas: [],
    pedidos: [],
    cabecalhosSaida: [],
    erroStatus,
  };
  let statusIdx = 0;
  const server = createServer((req, res) => {
    const partes = [];
    req.on('data', (p) => partes.push(p));
    req.on('end', () => {
      const corpoTexto = Buffer.concat(partes).toString('utf8');
      let corpo = {};
      try {
        corpo = corpoTexto ? JSON.parse(corpoTexto) : {};
      } catch {
        corpo = {};
      }
      const url = new URL(req.url, 'http://127.0.0.1');
      estado.chamadas.push({ caminho: url.pathname, metodo: req.method, cabecalhos: req.headers, corpo });

      function json(status, dados) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(dados));
        return undefined;
      }

      if (url.pathname === '/signed/respostas.csv') {
        estado.cabecalhosSaida.push(req.headers);
        res.writeHead(200, { 'Content-Type': 'text/csv' });
        res.end(csvRespostas());
        return;
      }
      if (url.pathname === '/signed/extra.txt') {
        estado.cabecalhosSaida.push(req.headers);
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('arquivo extra');
        return;
      }
      if (url.pathname === '/signed/segredo.txt') {
        estado.cabecalhosSaida.push(req.headers);
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('nao deveria ser baixado');
        return;
      }

      if (erro401ComSegredo) {
        return json(401, { error: { code: 401, message: `token inválido: ${authEsperada.replace(/^Basic /, '')}` } });
      }
      if (req.headers.authorization !== authEsperada) {
        return json(401, { error: { code: 401, message: 'Unauthenticated', status: 'UNAUTHENTICATED' } });
      }

      if (url.pathname === '/v1/kernels.KernelsApiService/SaveKernel') {
        estado.pedidos.push(corpo);
        return json(200, {
          ref: `${USUARIO}/deephat-teste`,
          url: `https://www.kaggle.com/code/${USUARIO}/deephat-teste`,
          versionNumber: 7,
        });
      }
      if (url.pathname === '/v1/kernels.KernelsApiService/GetKernelSessionStatus') {
        const status = statusRoteiro[Math.min(statusIdx, statusRoteiro.length - 1)];
        statusIdx += 1;
        return json(200, {
          status,
          failureMessage: status === 'ERROR' ? estado.erroStatus || 'erro simulado no notebook' : '',
        });
      }
      if (url.pathname === '/v1/kernels.KernelsApiService/ListKernelSessionOutput') {
        const base = estado.url;
        if (!corpo.pageToken) {
          const arquivos =
            arquivosPagina1 ??
            [
              { fileName: 'respostas.csv', url: `${base}/signed/respostas.csv` },
              { fileName: 'notas/leia.txt', url: `${base}/signed/extra.txt` },
            ];
          return json(200, { files: arquivos, log: 'log do kernel falso\n', nextPageToken: 'pagina-2' });
        }
        return json(200, {
          files: [{ fileName: 'extra.txt', url: `${base}/signed/extra.txt` }],
          log: 'fim do log\n',
          nextPageToken: '',
        });
      }
      if (url.pathname === '/v1/kernels.KernelsApiService/GetAcceleratorQuotaStatistics') {
        return json(200, { gpuQuota: { timeUsed: 'PT1H', totalTimeAllowed: 'PT30H' }, quotaRefreshTime: '2026-12-26T00:00:00Z' });
      }
      return json(404, { error: { message: 'rota não encontrada no falso' } });
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  estado.url = `http://127.0.0.1:${server.address().port}`;
  estado.fechar = () => new Promise((ok) => server.close(ok));
  return estado;
}

test('credenciais do Kaggle: variáveis, token, kaggle.json e access_token; nenhuma mensagem vaza segredo', () => {
  const vazio = tempDir('kaggle-home-');
  const semArquivos = { home: vazio, existe: () => false };

  const basic = carregarCredenciais({ KAGGLE_USERNAME: USUARIO, KAGGLE_KEY: CHAVE }, semArquivos);
  assert.equal(basic.tipo, 'basic');
  assert.equal(basic.usuario, USUARIO);
  assert.equal(basic.chave, CHAVE);

  const bearer = carregarCredenciais({ KAGGLE_API_TOKEN: TOKEN, KAGGLE_USERNAME: USUARIO }, semArquivos);
  assert.equal(bearer.tipo, 'token');
  assert.equal(bearer.token, TOKEN);

  assert.throws(
    () => carregarCredenciais({ KAGGLE_API_TOKEN: TOKEN }, semArquivos),
    (erro) => {
      assert.match(erro.message, /KAGGLE_USERNAME/);
      assert.ok(!erro.message.includes(TOKEN), 'o token não pode aparecer no erro');
      return true;
    },
  );

  assert.throws(
    () => carregarCredenciais({}, { home: vazio, existe: () => false }),
    (erro) => {
      assert.match(erro.message, /Sem credenciais do Kaggle/);
      assert.match(erro.message, /Create New Token/);
      return true;
    },
  );

  // kaggle.json clássico (username + key) no KAGGLE_CONFIG_DIR.
  const dirJson = tempDir('kaggle-conf-');
  writeFileSync(join(dirJson, 'kaggle.json'), JSON.stringify({ username: USUARIO, key: CHAVE }), 'utf8');
  const porJson = carregarCredenciais({ KAGGLE_CONFIG_DIR: dirJson }, { home: vazio });
  assert.equal(porJson.tipo, 'basic');
  assert.equal(porJson.usuario, USUARIO);

  // kaggle.json com token novo (sem key).
  const dirToken = tempDir('kaggle-token-');
  writeFileSync(join(dirToken, 'kaggle.json'), JSON.stringify({ username: USUARIO, token: TOKEN }), 'utf8');
  const porToken = carregarCredenciais({ KAGGLE_CREDENTIALS_FILE: join(dirToken, 'kaggle.json') }, { home: vazio });
  assert.equal(porToken.tipo, 'token');
  assert.equal(porToken.token, TOKEN);

  // ~/.kaggle/access_token em texto puro precisa de KAGGLE_USERNAME.
  const homeToken = tempDir('kaggle-home-token-');
  mkdirSync(join(homeToken, '.kaggle'), { recursive: true });
  writeFileSync(join(homeToken, '.kaggle', 'access_token'), `${TOKEN}\n`, 'utf8');
  const porArquivoToken = carregarCredenciais({ KAGGLE_USERNAME: USUARIO }, { home: homeToken });
  assert.equal(porArquivoToken.tipo, 'token');
  assert.equal(porArquivoToken.usuario, USUARIO);
  assert.ok(!JSON.stringify(porArquivoToken).includes('undefined'));

  assert.throws(
    () => carregarCredenciais({ KAGGLE_CREDENTIALS_FILE: join(dirToken, 'nao-existe.json') }, semArquivos),
    /não encontrado/,
  );
});

test('notebook, pedido do kernel e nomes de saída: gera o teste do DeepHat, limpa saídas antigas e recusa caminhos perigosos', () => {
  const notebook = prepararNotebook();
  assert.equal(notebook.kernelType, 'notebook');
  assert.equal(notebook.language, 'python');
  const nb = JSON.parse(notebook.texto);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 8);
  for (const celula of nb.cells.filter((c) => c.cell_type === 'code')) {
    assert.deepEqual(celula.outputs, [], 'saídas antigas são removidas');
    assert.equal(typeof celula.source, 'string', 'source vira texto, como o Kaggle CLI faz');
  }
  assert.match(notebook.texto, /DeepHat\/DeepHat-V1-7B/);

  const pedido = montarPedidoKernel({ usuario: USUARIO, slug: 'deephat-teste', notebook });
  assert.equal(pedido.pedido.slug, `${USUARIO}/deephat-teste`);
  assert.equal(pedido.pedido.kernelType, 'notebook');
  assert.equal(pedido.pedido.language, 'python');
  assert.equal(pedido.pedido.enableGpu, true);
  assert.equal(pedido.pedido.enableInternet, true);
  assert.equal(pedido.pedido.isPrivate, true);
  assert.equal(pedido.pedido.newTitle, 'Deephat teste');
  assert.equal(pedido.pedido.kernelExecutionType, undefined, 'o padrão é salvar e rodar');
  assert.deepEqual(pedido.pedido.datasetDataSources, []);

  const publico = montarPedidoKernel({
    usuario: USUARIO,
    slug: 'meu-job',
    titulo: 'Meu job',
    notebook: { texto: 'print("oi")', language: 'python', kernelType: 'script' },
    publico: true,
    gpu: false,
    internet: false,
    accelerator: 'NvidiaTeslaT4',
    semRodar: true,
    timeoutSegundos: 3600,
  });
  assert.equal(publico.pedido.slug, `${USUARIO}/meu-job`);
  assert.equal(publico.pedido.isPrivate, false);
  assert.equal(publico.pedido.enableGpu, false);
  assert.equal(publico.pedido.enableInternet, false);
  assert.equal(publico.pedido.machineShape, 'NvidiaTeslaT4');
  assert.equal(publico.pedido.kernelExecutionType, 'QUICK_SAVE');
  assert.equal(publico.pedido.sessionTimeoutSeconds, 3600);
  assert.equal(publico.pedido.newTitle, 'Meu job');

  assert.throws(
    () => montarPedidoKernel({ usuario: USUARIO, slug: 'outro-slug', titulo: 'Título diferente', notebook }),
    /diferente de/,
  );

  assert.equal(nomeArquivoSeguro('respostas.csv'), 'respostas.csv');
  assert.equal(nomeArquivoSeguro('notas/leia.txt'), 'notas/leia.txt');
  assert.equal(nomeArquivoSeguro('pasta\\sub\\a.csv'), 'pasta/sub/a.csv');
  for (const ruim of ['', '../fora.txt', '/etc/passwd', 'C:\\Windows\\x', 'a/../../b', 'a/./b', 'a//b']) {
    if (ruim === 'a//b') {
      assert.equal(nomeArquivoSeguro(ruim), 'a/b', 'barra dupla vira caminho normal dentro da pasta');
      continue;
    }
    assert.throws(() => nomeArquivoSeguro(ruim), `deveria recusar: ${ruim}`);
  }
  assert.equal(normalizarStatus('complete'), 'COMPLETE');
  assert.equal(normalizarStatus(2), 'COMPLETE');
  assert.equal(normalizarStatus(3), 'ERROR');
});

test('rodarJob: envia com Basic, acompanha o status, baixa todas as páginas sem vazar o Authorization e gera o resumo', async () => {
  const falso = await iniciarKaggleFalso();
  const dirSaida = tempDir('kaggle-saida-');
  const logs = [];
  try {
    const credenciais = { tipo: 'basic', usuario: USUARIO, chave: CHAVE, origem: 'teste' };
    const result = await rodarJob({
      slug: 'deephat-teste',
      titulo: 'DeepHat teste',
      saida: dirSaida,
      credenciais,
      baseUrl: falso.url,
      intervaloMs: 0,
      limiteMs: 5000,
      sleep: async () => {},
      log: (m) => logs.push(String(m)),
    });

    assert.equal(result.executou, true);
    assert.equal(result.envio.slugCompleto, `${USUARIO}/deephat-teste`);
    assert.equal(result.envio.versao, 7);
    assert.equal(result.status, 'COMPLETE');

    // Pedido de envio.
    assert.equal(falso.pedidos.length, 1);
    const pedido = falso.pedidos[0];
    assert.equal(pedido.slug, `${USUARIO}/deephat-teste`);
    assert.equal(pedido.kernelType, 'notebook');
    assert.equal(pedido.enableGpu, true);
    assert.equal(pedido.enableInternet, true);
    assert.equal(pedido.isPrivate, true);
    assert.equal(pedido.newTitle, 'DeepHat teste');
    const nb = JSON.parse(pedido.text);
    assert.ok(nb.cells.some((c) => c.cell_type === 'code' && typeof c.source === 'string' && c.outputs.length === 0));
    const chamadaSave = falso.chamadas.find((c) => c.caminho.endsWith('/SaveKernel'));
    assert.equal(
      chamadaSave.cabecalhos.authorization,
      `Basic ${Buffer.from(`${USUARIO}:${CHAVE}`).toString('base64')}`,
    );

    // Status: três consultas (QUEUED, RUNNING, COMPLETE) e só mudanças no log.
    const chamadasStatus = falso.chamadas.filter((c) => c.caminho.endsWith('/GetKernelSessionStatus'));
    assert.equal(chamadasStatus.length, 3);
    assert.equal(chamadasStatus[0].corpo.userName, USUARIO);
    assert.equal(chamadasStatus[0].corpo.kernelSlug, 'deephat-teste');
    assert.equal(chamadasStatus[0].corpo.versionLabel, undefined, 'usa a última versão por padrão');
    assert.ok(logs.includes('Status do kernel: QUEUED'));
    assert.ok(logs.includes('Status do kernel: RUNNING'));
    assert.ok(logs.includes('Status do kernel: COMPLETE'));

    // Saída: duas páginas, log e resumo.
    const nomes = result.arquivos.map((a) => a.nome).sort();
    assert.deepEqual(nomes, ['extra.txt', 'notas/leia.txt', 'respostas.csv']);
    assert.ok(existsSync(join(dirSaida, 'respostas.csv')));
    assert.ok(existsSync(join(dirSaida, 'notas', 'leia.txt')));
    assert.equal(readFileSync(join(dirSaida, 'notas', 'leia.txt'), 'utf8'), 'arquivo extra');
    assert.ok(result.log && existsSync(result.log));
    assert.match(readFileSync(result.log, 'utf8'), /log do kernel falso/);
    assert.ok(result.comparacao && existsSync(result.comparacao.arquivo));
    assert.match(readFileSync(result.comparacao.arquivo, 'utf8'), /Resumo da comparação/);
    assert.match(result.comparacao.markdown, /DeepHat-V1-7B/);

    // Links assinados do Kaggle: nenhum cabeçalho Authorization enviado.
    assert.ok(falso.cabecalhosSaida.length >= 3);
    for (const cab of falso.cabecalhosSaida) {
      assert.equal(cab.authorization, undefined);
    }

    // Nada de segredo no log.
    assert.ok(!logs.join('\n').includes(CHAVE));
  } finally {
    await falso.fechar();
  }
});

test('status ERROR, erro HTTP com segredo no corpo e caminho ../ na saída são tratados sem executar nem vazar segredo', async () => {
  // 1) Kernel termina com ERROR: mensagem clara e credencial fora do erro.
  const falsoErro = await iniciarKaggleFalso({
    authEsperada: `Bearer ${TOKEN}`,
    statusRoteiro: ['RUNNING', 'ERROR'],
    erroStatus: 'CUDA out of memory',
  });
  try {
    const credenciais = { tipo: 'token', usuario: USUARIO, token: TOKEN, origem: 'teste' };
    const cliente = criarClienteKaggle({ credenciais, baseUrl: falsoErro.url });
    await assert.rejects(
      esperarKernel(cliente, { usuario: USUARIO, slug: 'deephat-teste', intervaloMs: 0, limiteMs: 5000, sleep: async () => {} }),
      (erro) => {
        assert.match(erro.message, /terminou com erro no Kaggle/);
        assert.match(erro.message, /CUDA out of memory/);
        assert.ok(!erro.message.includes(TOKEN));
        return true;
      },
    );
  } finally {
    await falsoErro.fechar();
  }

  // 2) API devolve 401 com o Authorization no corpo: a mensagem não pode repetir o segredo.
  const falso401 = await iniciarKaggleFalso({ erro401ComSegredo: true });
  try {
    const credenciais = { tipo: 'basic', usuario: USUARIO, chave: CHAVE, origem: 'teste' };
    const cliente = criarClienteKaggle({ credenciais, baseUrl: falso401.url });
    await assert.rejects(
      cliente.quota(),
      (erro) => {
        assert.match(erro.message, /HTTP 401/);
        assert.match(erro.message, /\[segredo\]/);
        assert.ok(!erro.message.includes(CHAVE));
        assert.ok(!erro.message.includes(Buffer.from(`${USUARIO}:${CHAVE}`).toString('base64')));
        return true;
      },
    );
  } finally {
    await falso401.fechar();
  }

  // 3) Lista de saída com "../": nada é escrito fora da pasta de saída.
  const dirSaida = tempDir('kaggle-saida-segura-');
  const fora = join(dirname(dirSaida), `fora-${Date.now()}.txt`);
  const clienteFalso = {
    credenciais: { tipo: 'token', usuario: USUARIO, token: TOKEN },
    listarSaida: async () => ({
      files: [{ fileName: '../' + fora.split('/').pop(), url: 'http://127.0.0.1:1/signed/x' }],
      log: '',
      nextPageToken: '',
    }),
  };
  await assert.rejects(
    baixarSaida(clienteFalso, {
      usuario: USUARIO,
      slug: 'deephat-teste',
      destino: dirSaida,
      fetchImpl: async () => {
        throw new Error('não deveria baixar');
      },
    }),
    /inválido/i,
  );
  assert.equal(existsSync(fora), false);
});

test('CLI: node scripts/kaggle-codex.js roda o fluxo completo com variáveis de ambiente e não mostra a chave', async () => {
  const falso = await iniciarKaggleFalso();
  const dirSaida = tempDir('kaggle-cli-');
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [SCRIPT, 'rodar', '--slug', 'deephat-teste', '--saida', dirSaida, '--intervalo', '0.01', '--limite', '10'],
      {
        cwd: RAIZ,
        env: {
          ...process.env,
          KAGGLE_API_BASE: falso.url,
          KAGGLE_USERNAME: USUARIO,
          KAGGLE_KEY: CHAVE,
          KAGGLE_API_TOKEN: '',
        },
        timeout: 20_000,
      },
    );
    assert.equal(stderr, '');
    assert.match(stdout, /Kernel enviado: usuario-teste\/deephat-teste \(versão 7\)/);
    assert.match(stdout, /Status do kernel: COMPLETE/);
    assert.match(stdout, /Resumo da comparação:/);
    assert.ok(existsSync(join(dirSaida, 'respostas.csv')));
    assert.ok(existsSync(join(dirSaida, 'resumo-comparacao.md')));
    assert.ok(!stdout.includes(CHAVE), 'a chave nunca aparece na saída');
  } finally {
    await falso.fechar();
  }
});
