// Teste ponta a ponta com um servidor OpenViking REAL já rodando.
// Uso:
//   OPENVIKING_URL=http://127.0.0.1:1933 node tests/e2e-openviking-real.mjs
//   OPENVIKING_URL=http://127.0.0.1:1933 OPENVIKING_API_KEY=... node tests/e2e-openviking-real.mjs
//
// Verifica: diagnóstico /api/openviking, conversa guardada na sessão
// deephat-<id> do OpenViking (mensagens de usuário e assistente) e commit.
// A busca por significado depende do modelo de embedding configurado no
// OpenViking; este teste não exige que ela já tenha índice.
import assert from 'node:assert/strict';
import { criarAmbiente, criarCliente, loggerSilencioso, SENHA_TESTE, texto } from './helpers.js';

const url = (process.env.OPENVIKING_URL || 'http://127.0.0.1:1933').replace(/\/+$/, '');
const apiKey = process.env.OPENVIKING_API_KEY || '';
const user = process.env.OPENVIKING_USER || 'danilo';

const cab = { 'Content-Type': 'application/json', 'X-OpenViking-User': user };
if (apiKey) cab.Authorization = `Bearer ${apiKey}`;

const statusResp = await fetch(`${url}/health`);
assert.equal(statusResp.ok, true, 'OpenViking precisa estar no ar em ' + url);

// Grava uma memória de teste direto no OpenViking para provar a busca real
// (embedding) e a injeção no prompt do DeepHat.
const marca = `codigo-teste-${Date.now()}`;
const memoriaResp = await fetch(`${url}/api/v1/content/write`, {
  method: 'POST',
  headers: cab,
  body: JSON.stringify({
    uri: `viking://user/${user}/memories/deephat-e2e-${marca}.md`,
    content: `# Preferência de teste\n\nO Danilo usa a senha de laboratório ${marca} no servidor de testes.`,
    wait: true,
  }),
});
assert.equal(memoriaResp.ok, true, 'não consegui gravar a memória de teste no OpenViking');

const amb = await criarAmbiente({
  handler: () => texto('Resposta do modelo falso para o teste real.'),
  env: {
    OPENVIKING_URL: url,
    ...(apiKey ? { OPENVIKING_API_KEY: apiKey } : {}),
    OPENVIKING_USER: user,
    OPENVIKING_COMMIT_EVERY: '2',
    OPENVIKING_TIMEOUT_MS: '5000',
  },
});

try {
  const cliente = criarCliente(amb.base);
  let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
  assert.equal(r.status, 200);

  r = await cliente.get('/api/openviking');
  assert.equal(r.status, 200);
  assert.equal(r.dados.configurado, true);
  assert.equal(r.dados.disponivel, true, 'diagnóstico deve ver o OpenViking no ar');
  console.log('Diagnóstico /api/openviking:', JSON.stringify(r.dados));

  r = await cliente.post('/api/conversas', {});
  const conv = r.dados.conversa.id;
  const pergunta = 'Qual é a senha de laboratório que eu uso no servidor de testes?';
  r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: pergunta });
  assert.equal(r.status, 200);
  assert.equal(r.dados.mensagens.at(-1).conteudo, 'Resposta do modelo falso para o teste real.');

  // A memória achada pelo embedding real tem que ter entrado no prompt.
  const sistema = amb.fake.chamadas.at(-1).body.messages[0].content;
  assert.match(sistema, /Memória de longo prazo \(OpenViking\)/, 'bloco de memória longa no prompt');
  assert.ok(sistema.includes(marca), 'memória real (busca por embedding) entrou no prompt');

  const sessao = `deephat-${conv}`;
  const sessResp = await fetch(`${url}/api/v1/sessions/${encodeURIComponent(sessao)}`, { headers: cab });
  assert.equal(sessResp.status, 200, 'sessão deve existir no OpenViking');
  const sessJson = await sessResp.json();
  assert.equal(sessJson.status, 'ok');
  assert.ok((sessJson.result.total_message_count ?? sessJson.result.message_count) >= 2, 'duas mensagens guardadas');

  const ctxResp = await fetch(`${url}/api/v1/sessions/${encodeURIComponent(sessao)}/context`, { headers: cab });
  const ctx = await ctxResp.json();
  const textos = JSON.stringify(ctx.result || {});
  assert.ok(textos.includes('senha de laboratório'), 'mensagem do Danilo guardada no OpenViking');
  assert.ok(textos.includes('Resposta do modelo falso'), 'resposta guardada no OpenViking');
  console.log('Sessão no OpenViking:', sessao, '| mensagens:', sessJson.result.total_message_count ?? sessJson.result.message_count);
  console.log('E2E do OpenViking real: OK');
} finally {
  await amb.fechar();
}
