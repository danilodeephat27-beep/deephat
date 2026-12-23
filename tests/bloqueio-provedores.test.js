import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { carregarConfig, opcoesRuntimeLLM } from '../src/config.js';
import { criarLLM, proximaMeiaNoiteUtc } from '../src/llm.js';
import {
  SENHA_TESTE,
  TOKEN_AGENTE_TESTE,
  ambientesParaFechar,
  criarAmbiente,
  criarCliente,
  iniciarFakeLLM,
  texto,
} from './helpers.js';

after(async () => {
  for (const amb of [...ambientesParaFechar]) {
    await amb.fechar().catch(() => {});
  }
});

const MODELO_QWEN4 = 'qwen/qwen4-35b-a3b-uncensored';
const MODELO_QWEN38 = 'inferway/qwen3.8-27b-uncensored';
const CHAVE_INFERWAY = 'chave-inferway-bloqueio-xyz';
const CHAVE_GROQ = 'gsk_groq_bloqueio_xyz';
const SEGREDOS = [CHAVE_INFERWAY, CHAVE_GROQ];

function semSegredo(valor) {
  const txt = typeof valor === 'string' ? valor : JSON.stringify(valor);
  for (const segredo of SEGREDOS) assert.ok(!txt.includes(segredo), 'nenhuma chave pode aparecer');
}

function configQwen(extra = {}) {
  return carregarConfig({
    APP_PASSWORD: SENHA_TESTE,
    AGENT_TOKEN: TOKEN_AGENTE_TESTE,
    LLM_PROVIDER: 'custom',
    LLM_BASE_URL: 'http://127.0.0.1:1/v1',
    LLM_MODEL: MODELO_QWEN4,
    LLM_API_KEY: CHAVE_INFERWAY,
    ...extra,
  });
}

function storeFake() {
  const registros = [];
  return {
    registros,
    async registrarConsumo(r) {
      registros.push(r);
    },
    async listarConsumoDia() {
      return [];
    },
    async obterAjuste() {
      return null;
    },
  };
}

test('bloqueio 402: "sem créditos" sai da fila até a meia-noite UTC (21:00 de Brasília) e não é tentado de novo', async () => {
  const fakeQwen = await iniciarFakeLLM(() => ({ __status: 402, __erro: 'insufficient credits' }));
  const fakeGroq = await iniciarFakeLLM(() => texto('Resposta da Groq de reserva.'));
  const config = configQwen({
    LLM_BASE_URL: fakeQwen.url,
    GROQ_API_KEY: CHAVE_GROQ,
    GROQ_BASE_URL: fakeGroq.url,
  });
  const llm = criarLLM(config);
  try {
    const antes = Date.now();
    let r = await llm.chat({ messages: [{ role: 'user', content: 'Oi.' }] });
    assert.equal(r.modelo, 'openai/gpt-oss-120b');
    assert.match(r.fallback.avisoCurto, /Sem créditos na Inferway\. Resposta veio da Groq\./);
    assert.equal(fakeQwen.chamadas.length, 2, 'qwen4 e qwen3.8 tentados uma vez cada');
    assert.equal(fakeGroq.chamadas.length, 1);

    // Segunda mensagem: os dois da Inferway já estão bloqueados e nem são chamados.
    r = await llm.chat({ messages: [{ role: 'user', content: 'Oi de novo.' }] });
    assert.equal(r.modelo, 'openai/gpt-oss-120b');
    assert.equal(fakeQwen.chamadas.length, 2, '402 não é repetido a cada mensagem');
    assert.equal(fakeGroq.chamadas.length, 2);

    const diag = await llm.diagnostico();
    const qwen4 = diag.provedores.find((p) => p.modelo === MODELO_QWEN4);
    const qwen38 = diag.provedores.find((p) => p.modelo === MODELO_QWEN38);
    for (const p of [qwen4, qwen38]) {
      assert.equal(p.estado, 'sem_creditos');
      assert.equal(p.motivoBloqueio, 'sem créditos');
      assert.match(p.motivo, /sem créditos, volta 21:00/);
      assert.ok(p.bloqueadoAte >= proximaMeiaNoiteUtc(antes) - 1000, 'bloqueado até a próxima meia-noite UTC');
      assert.ok(p.bloqueadoAte <= proximaMeiaNoiteUtc(Date.now()) + 1000);
    }
    semSegredo(diag);
  } finally {
    await fakeQwen.fechar();
    await fakeGroq.fechar();
  }
});

test('bloqueio 401/403/404: provedor sai da fila por 6 h e guarda motivo e bloqueadoAte', async () => {
  for (const [status, motivoEsperado] of [
    [401, 'chave recusada'],
    [403, 'chave recusada'],
    [404, 'modelo não encontrado'],
  ]) {
    const fake = await iniciarFakeLLM(() => ({
      __status: status,
      __erro: status === 401 ? 'invalid api key' : status === 403 ? 'forbidden' : 'model not found',
    }));
    const llm = criarLLM(configQwen({ LLM_BASE_URL: fake.url }));
    try {
      const antes = Date.now();
      await assert.rejects(
        () => llm.chat({ messages: [{ role: 'user', content: 'Oi.' }] }),
        (erro) => erro?.name === 'LLMError',
      );
      assert.equal(fake.chamadas.length, 2, 'qwen4 e qwen3.8 tentados uma vez cada');
      await assert.rejects(
        () => llm.chat({ messages: [{ role: 'user', content: 'Oi de novo.' }] }),
        (erro) => erro?.name === 'LLMError',
      );
      assert.equal(fake.chamadas.length, 2, `HTTP ${status} não é repetido enquanto estiver bloqueado`);

      const diag = await llm.diagnostico();
      const qwen4 = diag.provedores.find((p) => p.modelo === MODELO_QWEN4);
      assert.equal(qwen4.estado, 'falhou');
      assert.equal(qwen4.motivo, motivoEsperado);
      assert.equal(qwen4.motivoBloqueio, motivoEsperado);
      const esperado = antes + 6 * 3600_000;
      assert.ok(qwen4.bloqueadoAte >= esperado - 5000 && qwen4.bloqueadoAte <= esperado + 5000, 'bloqueado por 6 h');
      assert.equal(qwen4.semCotaAte, null);
      semSegredo(diag);
    } finally {
      await fake.fechar();
    }
  }
});

test('bloqueio timeout: provedor que demorou demais sai da fila por 10 min e a próxima chamada é rápida', async () => {
  let chamadas = 0;
  const server = http.createServer(() => {
    // Nunca responde: simula o provedor travado.
    chamadas += 1;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const fakeUrl = `http://127.0.0.1:${server.address().port}/v1`;
  const llm = criarLLM(configQwen({ LLM_BASE_URL: fakeUrl }));
  try {
    const antes = Date.now();
    await assert.rejects(
      () => llm.chat({ messages: [{ role: 'user', content: 'Oi.' }], timeoutMs: 60 }),
      /demorou demais/,
    );
    assert.equal(chamadas, 2, 'qwen4 e qwen3.8 demoraram e foram bloqueados');

    const inicio = Date.now();
    await assert.rejects(
      () => llm.chat({ messages: [{ role: 'user', content: 'Oi de novo.' }], timeoutMs: 60 }),
      (erro) => erro?.name === 'LLMError',
    );
    assert.ok(Date.now() - inicio < 1000, 'provedor bloqueado é pulado sem esperar o timeout');
    assert.equal(chamadas, 2, 'timeout não é repetido por 10 min');

    const diag = await llm.diagnostico();
    const qwen4 = diag.provedores.find((p) => p.modelo === MODELO_QWEN4);
    assert.equal(qwen4.estado, 'falhou');
    assert.equal(qwen4.motivo, 'sem resposta a tempo');
    assert.equal(qwen4.motivoBloqueio, 'sem resposta a tempo');
    const esperado = antes + 10 * 60_000;
    assert.ok(qwen4.bloqueadoAte >= esperado - 5000 && qwen4.bloqueadoAte <= esperado + 5000, 'bloqueado por 10 min');
  } finally {
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }
});

test('consumo: chamada que falhou não soma token estimado; chamada que respondeu soma', async () => {
  const fakeErro = await iniciarFakeLLM(() => ({ __status: 401, __erro: 'invalid api key' }));
  const store = storeFake();
  const llmErro = criarLLM(configQwen({ LLM_BASE_URL: fakeErro.url }), { store });
  try {
    await assert.rejects(() => llmErro.chat({ messages: [{ role: 'user', content: 'Oi.' }] }));
    assert.equal(store.registros.length, 0, 'falha não registra consumo');
  } finally {
    await fakeErro.fechar();
  }

  const fakeOk = await iniciarFakeLLM(() => texto('Resposta certa.'));
  const storeOk = storeFake();
  const llmOk = criarLLM(configQwen({ LLM_BASE_URL: fakeOk.url }), { store: storeOk });
  try {
    const r = await llmOk.chat({ messages: [{ role: 'user', content: 'Oi.' }] });
    assert.equal(r.content, 'Resposta certa.');
    assert.equal(storeOk.registros.length, 1);
    assert.ok(storeOk.registros[0].tokensPedido > 0);
  } finally {
    await fakeOk.fechar();
  }
});

test('site: mensagem com 402 cai para a Groq e o /api/diagnostico mostra motivo, bloqueadoAte e estado', async () => {
  const fakeGroq = await iniciarFakeLLM(() => texto('Resposta da Groq pelo site.'));
  const amb = await criarAmbiente({
    handler: () => ({ __status: 402, __erro: 'insufficient credits' }),
    env: {
      SUMMARY_EVERY: '1000',
      LLM_PROVIDER: 'custom',
      LLM_MODEL: MODELO_QWEN4,
      LLM_API_KEY: CHAVE_INFERWAY,
      GROQ_API_KEY: CHAVE_GROQ,
      GROQ_BASE_URL: fakeGroq.url,
    },
  });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    const conv = (await cliente.post('/api/conversas', {})).dados.conversa.id;
    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi.' });
    assert.equal(r.status, 200);
    assert.match(r.dados.mensagens.at(-1).conteudo, /Resposta da Groq pelo site\./);
    assert.match(r.dados.mensagens.at(-1).conteudo, /Sem créditos na Inferway\. Resposta veio da Groq\./);
    assert.equal(amb.fake.chamadas.length, 2);
    assert.equal(fakeGroq.chamadas.length, 1);

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi de novo.' });
    assert.equal(r.status, 200);
    assert.equal(amb.fake.chamadas.length, 2, 'Inferway com 402 não é tentada de novo');
    assert.equal(fakeGroq.chamadas.length, 2);

    r = await cliente.get('/api/diagnostico');
    assert.equal(r.status, 200);
    const qwen4 = r.dados.provedores.find((p) => p.modelo === MODELO_QWEN4);
    assert.equal(qwen4.estado, 'sem_creditos');
    assert.equal(qwen4.motivoBloqueio, 'sem créditos');
    assert.match(qwen4.motivo, /sem créditos, volta 21:00/);
    assert.ok(qwen4.bloqueadoAte > Date.now(), 'bloqueadoAte no futuro');
    assert.ok(qwen4.bloqueadoAte <= Date.now() + 24 * 3600_000, 'bloqueadoAte em até 24 h');
    assert.equal(r.dados.gasto.tetoUsd, 0);
    assert.equal(r.dados.gasto.gastoUsd, 0);
    semSegredo(r.dados);
  } finally {
    await amb.fechar();
    await fakeGroq.fechar();
  }
});

test('Malibu (provedor que costuma travar) fica no fim da fila; todos seguem gratuitos com teto US$ 0,00', () => {
  const cfg = carregarConfig({
    APP_PASSWORD: SENHA_TESTE,
    AGENT_TOKEN: TOKEN_AGENTE_TESTE,
    LLM_PROVIDER: 'custom',
    LLM_BASE_URL: 'https://api.inferway.ai/v1',
    LLM_MODEL: MODELO_QWEN4,
    LLM_API_KEY: CHAVE_INFERWAY,
    GROQ_API_KEY: CHAVE_GROQ,
    OPENROUTER_API_KEY: 'sk-or-outra-chave-teste',
    MALIBU_API_KEY: 'malibu-chave-teste',
    NVIDIA_API_KEY: 'nvidia-chave-teste',
    CLOUDFLARE_API_KEY: 'cloudflare-chave-teste',
    CLOUDFLARE_ACCOUNT_ID: 'conta-teste',
    ORCAROUTER_API_KEY: 'orca-chave-teste',
  });
  assert.equal(cfg.llm.gastoMaxUsd, 0);
  const { opcoes } = opcoesRuntimeLLM(cfg, '');
  assert.equal(opcoes.at(-1).id, 'malibu-glm5');
  assert.equal(opcoes.at(-2).id, 'orcarouter-glm5');
  for (const op of opcoes) {
    assert.equal(op.gratuito, true);
    assert.equal(op.custoUsd, 0);
  }
});
