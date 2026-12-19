import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  criarAmbiente,
  criarCliente,
  ferramenta,
  loggerSilencioso,
  SENHA_TESTE,
  texto,
} from './helpers.js';
import { carregarConfig } from '../src/config.js';
import { montarPromptSistema } from '../src/prompts.js';
import {
  buscarMemoriasOpenViking,
  openVikingConfigurado,
  statusOpenViking,
  sincronizarConversaOpenViking,
} from '../src/openviking.js';
import { gerarConfigOpenViking, serializarConfigOpenViking } from '../scripts/openviking-config.js';
import { abrirBanco } from '../src/db.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseConfig = {
  APP_PASSWORD: 'senha-boa-123',
  AGENT_TOKEN: 'token-bom-com-20-caracteres',
};

async function iniciarOpenVikingFalso({ exigirChave = '' } = {}) {
  const chamadas = [];
  const sessoes = new Map();
  let memorias = [];
  const server = http.createServer(async (req, res) => {
    if (exigirChave && req.headers.authorization !== `Bearer ${exigirChave}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', error: { code: 'UNAUTHENTICATED', message: 'chave inválida' } }));
      return;
    }
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', healthy: true }));
      return;
    }
    let bruto = '';
    for await (const parte of req) bruto += parte;
    let body = {};
    try {
      body = bruto ? JSON.parse(bruto) : {};
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', error: { code: 'INVALID_ARGUMENT', message: 'json inválido' } }));
      return;
    }
    chamadas.push({ metodo: req.method, url: req.url, body, headers: req.headers });

    const responder = (result) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', result }));
    };

    if (req.method === 'POST' && req.url === '/api/v1/sessions') {
      if (sessoes.has(body.session_id)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'error', error: { code: 'ALREADY_EXISTS', message: 'sessão já existe' } }));
        return;
      }
      sessoes.set(body.session_id, []);
      return responder({ session_id: body.session_id, uri: `viking://user/danilo/sessions/${body.session_id}` });
    }
    let m = req.url.match(/^\/api\/v1\/sessions\/([^/]+)\/messages\/batch$/);
    if (req.method === 'POST' && m) {
      const id = decodeURIComponent(m[1]);
      if (!sessoes.has(id)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'error', error: { code: 'NOT_FOUND', message: 'sessão não encontrada' } }));
        return;
      }
      const lista = sessoes.get(id);
      lista.push(...(body.messages || []));
      return responder({ session_id: id, message_count: lista.length, added: (body.messages || []).length });
    }
    m = req.url.match(/^\/api\/v1\/sessions\/([^/]+)\/commit$/);
    if (req.method === 'POST' && m) {
      const id = decodeURIComponent(m[1]);
      if (!sessoes.has(id)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'error', error: { code: 'NOT_FOUND', message: 'sessão não encontrada' } }));
        return;
      }
      return responder({
        session_id: id,
        status: 'accepted',
        task_id: 'tarefa-teste',
        archived: true,
      });
    }
    if (req.method === 'POST' && req.url === '/api/v1/search/find') {
      return responder({
        memories: memorias.map((x) => ({ context_type: 'memory', uri: x.uri, level: 2, score: 0.9, abstract: x.abstract, content: x.content })),
        resources: [],
        skills: [],
        total: memorias.length,
      });
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', error: { code: 'NOT_FOUND', message: 'rota não encontrada' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    chamadas,
    sessoes,
    definirMemorias(lista) {
      memorias = lista;
    },
    fechar: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

test('OpenViking desligado: DeepHat sobe, conversa e responde igual a antes', async () => {
  const amb = await criarAmbiente({
    handler: () => texto('Resposta normal sem OpenViking.'),
  });
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    r = await cliente.get('/api/openviking');
    assert.equal(r.status, 200);
    assert.equal(r.dados.configurado, false);
    assert.equal(r.dados.disponivel, false);

    r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi, tudo bem?' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Resposta normal sem OpenViking.');
    const sistema = amb.fake.chamadas[0].body.messages[0].content;
    assert.ok(!sistema.includes('OpenViking'), 'prompt não deve citar OpenViking quando está desligado');
    assert.equal(openVikingConfigurado(amb.config), false);
  } finally {
    await amb.fechar();
  }
});

test('OpenViking ligado: guarda a conversa, faz commit e usa a memória nas próximas conversas', async () => {
  const ov = await iniciarOpenVikingFalso({ exigirChave: 'chave-ov-secreta' });
  const amb = await criarAmbiente({
    handler: () => texto('Anotado, Danilo.'),
    env: {
      OPENVIKING_URL: ov.url,
      OPENVIKING_API_KEY: 'chave-ov-secreta',
      OPENVIKING_COMMIT_EVERY: '2',
      OPENVIKING_TIMEOUT_MS: '2000',
    },
  });
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    r = await cliente.get('/api/openviking');
    assert.equal(r.status, 200);
    assert.equal(r.dados.configurado, true);
    assert.equal(r.dados.disponivel, true);
    assert.ok(!JSON.stringify(r.dados).includes('chave-ov-secreta'), 'a chave nunca aparece no diagnóstico');

    // Conversa 1: pergunta sobre o firewall.
    r = await cliente.post('/api/conversas', {});
    const conv1 = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv1}/mensagens`, {
      conteudo: 'Meu firewall usa a porta 8443 e eu prefiro ufw.',
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Anotado, Danilo.');

    // O OpenViking recebeu a sessão e as duas mensagens (usuário + assistente).
    const sessao = ov.sessoes.get(`deephat-${conv1}`);
    assert.ok(sessao, 'sessão criada no OpenViking');
    assert.equal(sessao.length, 2);
    assert.equal(sessao[0].role, 'user');
    assert.match(sessao[0].content, /porta 8443/);
    assert.equal(sessao[1].role, 'assistant');
    assert.equal(sessao[1].content, 'Anotado, Danilo.');
    const batch = ov.chamadas.find((c) => c.url.includes('/messages/batch'));
    assert.equal(batch.headers.authorization, 'Bearer chave-ov-secreta');
    assert.equal(batch.headers['x-openviking-user'], 'danilo');
    assert.ok(ov.chamadas.some((c) => c.url === `/api/v1/sessions/deephat-${conv1}/commit`), 'commit feito com 2 mensagens');
    assert.ok(!JSON.stringify(amb.fake.chamadas).includes('chave-ov-secreta'), 'a chave do OpenViking nunca vai para o modelo');

    // O OpenViking "aprende" uma memória e a próxima conversa recebe isso no prompt.
    ov.definirMemorias([
      { uri: 'viking://user/danilo/memories/firewall.md', abstract: 'Firewall na porta 8443', content: 'Danilo usa firewall na porta 8443 e prefere ufw.' },
    ]);
    r = await cliente.post('/api/conversas', {});
    const conv2 = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv2}/mensagens`, { conteudo: 'Qual porta do meu firewall eu uso?' });
    assert.equal(r.status, 200);
    const busca = ov.chamadas.filter((c) => c.url === '/api/v1/search/find').at(-1);
    assert.ok(busca, 'busca feita no OpenViking');
    assert.deepEqual(busca.body.context_type, ['memory']);
    assert.equal(busca.body.limit, 5);
    const sistema2 = amb.fake.chamadas.at(-1).body.messages[0].content;
    assert.match(sistema2, /Memória de longo prazo \(OpenViking\)/);
    assert.match(sistema2, /Danilo usa firewall na porta 8443 e prefere ufw\./);
    assert.ok(ov.sessoes.get(`deephat-${conv2}`), 'conversa nova também foi guardada no OpenViking');
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Anotado, Danilo.');
  } finally {
    await amb.fechar();
    await ov.fechar();
  }
});

test('OpenViking ligado e fora do ar: o chat continua funcionando e nada quebra', async () => {
  // Porta fechada de propósito.
  const amb = await criarAmbiente({
    handler: () => texto('Resposta mesmo com OpenViking fora do ar.'),
    env: { OPENVIKING_URL: 'http://127.0.0.1:9', OPENVIKING_TIMEOUT_MS: '500' },
  });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.get('/api/openviking');
    assert.equal(r.status, 200);
    assert.equal(r.dados.configurado, true);
    assert.equal(r.dados.disponivel, false);
    assert.ok(r.dados.erro);

    r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Resposta mesmo com OpenViking fora do ar.');
    // O contador de sincronização não avançou, então tenta de novo depois.
    const ajuste = await amb.app.store.obterAjuste(`openviking_sync_${conv}`);
    assert.equal(ajuste, null);
  } finally {
    await amb.fechar();
  }
});

test('OpenViking: só sincroniza mensagens novas e respeita o commit a cada N mensagens', async () => {
  const ov = await iniciarOpenVikingFalso();
  const dir = await mkdtemp(join(tmpdir(), 'deephat-ov-unit-'));
  const store = await abrirBanco({ dataDir: dir, dbUrl: '', dbAuthToken: '' });
  try {
    const config = carregarConfig({
      ...baseConfig,
      OPENVIKING_URL: ov.url,
      OPENVIKING_COMMIT_EVERY: '3',
      OPENVIKING_AUTO_SAVE: '1',
    });
    assert.equal(openVikingConfigurado(config), true);
    const conver = await store.criarConversa('Teste');
    await store.adicionarMensagem(conver.id, 'user', 'Mensagem 1');
    await store.adicionarMensagem(conver.id, 'assistant', 'Resposta 1');
    let r = await sincronizarConversaOpenViking({ config, store, conversaId: conver.id, logger: loggerSilencioso });
    assert.equal(r.ok, true);
    assert.equal(r.enviadas, 2);
    assert.equal(r.commit, false);
    assert.equal(ov.sessoes.get(`deephat-${conver.id}`).length, 2);

    // Segunda chamada sem mensagens novas não reenvia nada.
    r = await sincronizarConversaOpenViking({ config, store, conversaId: conver.id, logger: loggerSilencioso });
    assert.equal(r.enviadas, 0);
    assert.equal(ov.sessoes.get(`deephat-${conver.id}`).length, 2);

    // Mais duas mensagens: total 4 já passou de 3 desde o último commit -> commit.
    await store.adicionarMensagem(conver.id, 'user', 'Mensagem 3');
    await store.adicionarMensagem(conver.id, 'assistant', 'Resposta 3');
    r = await sincronizarConversaOpenViking({ config, store, conversaId: conver.id, logger: loggerSilencioso });
    assert.equal(r.enviadas, 2);
    assert.equal(r.commit, true);
    assert.ok(ov.chamadas.some((c) => c.url === `/api/v1/sessions/deephat-${conver.id}/commit`));

    // OPENVIKING_AUTO_SAVE=0 desliga só o salvamento (busca continua).
    const semSalvar = carregarConfig({ ...baseConfig, OPENVIKING_URL: ov.url, OPENVIKING_AUTO_SAVE: '0' });
    r = await sincronizarConversaOpenViking({ config: semSalvar, store, conversaId: conver.id });
    assert.equal(r.pulado, true);
    const busca = await buscarMemoriasOpenViking(semSalvar, 'firewall');
    assert.equal(busca, '');
  } finally {
    await store.fechar?.();
    await rm(dir, { recursive: true, force: true });
    await ov.fechar();
  }
});

test('OpenViking: busca devolve texto curto, lida com 401 e com resposta vazia', async () => {
  const ov = await iniciarOpenVikingFalso({ exigirChave: 'chave-certa' });
  try {
    const bom = carregarConfig({ ...baseConfig, OPENVIKING_URL: ov.url, OPENVIKING_API_KEY: 'chave-certa' });
    ov.definirMemorias([{ uri: 'viking://m/1', content: 'Prefere respostas curtas.' }]);
    assert.equal(await buscarMemoriasOpenViking(bom, 'preferências'), '- Prefere respostas curtas.');

    const semChave = carregarConfig({ ...baseConfig, OPENVIKING_URL: ov.url, OPENVIKING_API_KEY: 'errada' });
    const avisos = [];
    const log = { ...loggerSilencioso, warn: (m) => avisos.push(m) };
    assert.equal(await buscarMemoriasOpenViking(semChave, 'preferências', { logger: log }), '');
    assert.ok(avisos.some((m) => m.includes('OpenViking respondeu erro')));
    assert.ok(!avisos.join(' ').includes('errada'), 'a chave errada não aparece no log');
  } finally {
    await ov.fechar();
  }
});

test('prompt de sistema inclui o bloco do OpenViking só quando há memória de longo prazo', () => {
  const sem = montarPromptSistema({ memorias: [] });
  assert.ok(!sem.includes('Memória de longo prazo (OpenViking)'));
  const com = montarPromptSistema({ memorias: [], memoriaOpenViking: '- Danilo prefere ufw.' });
  assert.match(com, /## Memória de longo prazo \(OpenViking\)/);
  assert.match(com, /- Danilo prefere ufw\./);
});

test('config do OpenViking usa provedores grátis do DeepHat e nunca escreve a chave da API no arquivo', () => {
  const segredo = 'sk-segredo-que-nao-pode-vazar-123';
  const inferway = gerarConfigOpenViking({
    LLM_PROVIDER: 'custom',
    LLM_BASE_URL: 'https://api.inferway.ai/v1',
    LLM_MODEL: 'qwen/qwen4-35b-a3b-uncensored',
    LLM_API_KEY: segredo,
  });
  assert.equal(inferway.vlm.api_key, '${LLM_API_KEY}');
  assert.equal(inferway.vlm.api_base, 'https://api.inferway.ai/v1');
  assert.equal(inferway.vlm.model, 'qwen/qwen4-35b-a3b-uncensored');
  assert.equal(inferway.embedding, undefined, 'embedding local é o padrão (sem chave)');
  assert.ok(!serializarConfigOpenViking({ LLM_API_KEY: segredo }).includes(segredo));

  const groq = gerarConfigOpenViking({ LLM_PROVIDER: 'groq', GROQ_API_KEY: segredo });
  assert.equal(groq.vlm.provider, 'openai');
  assert.equal(groq.vlm.api_base, 'https://api.groq.com/openai/v1');
  assert.equal(groq.vlm.model, 'openai/gpt-oss-120b');
  assert.equal(groq.vlm.api_key, '${GROQ_API_KEY}');

  const openrouter = gerarConfigOpenViking({ LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: segredo });
  assert.equal(openrouter.vlm.api_base, 'https://openrouter.ai/api/v1');
  assert.equal(openrouter.vlm.model, 'openrouter/free');
  assert.equal(openrouter.vlm.api_key, '${OPENROUTER_API_KEY}');

  const malibu = gerarConfigOpenViking({ OPENVIKING_VLM_PROVIDER: 'malibu', MALIBU_API_KEY: segredo });
  assert.equal(malibu.vlm.api_base, 'https://api.malibu.tech/v1');
  assert.equal(malibu.vlm.model, 'glm-5.3-flash-uncensored');
  assert.equal(malibu.vlm.api_key, '${MALIBU_API_KEY}');

  const ollama = gerarConfigOpenViking({ OPENVIKING_VLM_PROVIDER: 'ollama' });
  assert.equal(ollama.vlm.api_base, 'http://127.0.0.1:11434/v1');
  assert.equal(ollama.vlm.model, 'qwen2.5:7b');
  assert.equal(ollama.vlm.api_key, 'ollama');

  const comOllamaEmbed = gerarConfigOpenViking({ OPENVIKING_VLM_PROVIDER: 'ollama', OPENVIKING_EMBEDDING: 'ollama' });
  assert.equal(comOllamaEmbed.embedding.dense.provider, 'ollama');
  assert.equal(comOllamaEmbed.embedding.dense.api_base, 'http://127.0.0.1:11434/v1');

  const comRoot = gerarConfigOpenViking({ LLM_API_KEY: segredo, OPENVIKING_ROOT_API_KEY: 'valor-root' });
  assert.equal(comRoot.server.root_api_key, '${OPENVIKING_ROOT_API_KEY}');
  assert.ok(!JSON.stringify(comRoot).includes('valor-root'));
  assert.throws(() => gerarConfigOpenViking({ OPENVIKING_VLM_PROVIDER: 'pago' }), /OPENVIKING_VLM_PROVIDER inválido/);
  assert.throws(
    () => gerarConfigOpenViking({ OPENVIKING_VLM_PROVIDER: 'custom', OPENVIKING_VLM_MODEL: 'm', OPENVIKING_VLM_BASE_URL: '' }),
    /OPENVIKING_VLM_BASE_URL/,
  );
});

test('config valida OPENVIKING_URL e mantém o resto igual quando ela não existe', () => {
  const sem = carregarConfig({ ...baseConfig });
  assert.equal(sem.openViking.url, '');
  assert.equal(sem.openViking.salvar, true);
  assert.equal(sem.openViking.commitCada, 6);
  assert.throws(() => carregarConfig({ ...baseConfig, OPENVIKING_URL: 'ftp://x' }), /OPENVIKING_URL inválida/);
  const com = carregarConfig({ ...baseConfig, OPENVIKING_URL: 'http://127.0.0.1:1933/' });
  assert.equal(com.openViking.url, 'http://127.0.0.1:1933');
  assert.equal(com.openViking.user, 'danilo');
});

test('statusOpenViking informa disponível sem expor chave', async () => {
  const ov = await iniciarOpenVikingFalso({ exigirChave: 'segredo-xyz' });
  try {
    const config = carregarConfig({ ...baseConfig, OPENVIKING_URL: ov.url, OPENVIKING_API_KEY: 'segredo-xyz' });
    const status = await statusOpenViking(config);
    assert.equal(status.configurado, true);
    assert.equal(status.disponivel, true);
    assert.ok(!JSON.stringify(status).includes('segredo-xyz'));
  } finally {
    await ov.fechar();
  }
});
