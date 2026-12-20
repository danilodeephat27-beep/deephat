import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { MOTIVO_PC_OFFLINE, PRESET_DEEPHAT_LOCAL, PRESET_QWEN, ROTULO_DEEPHAT_LOCAL } from '../src/config.js';
import {
  SENHA_TESTE,
  TOKEN_AGENTE_TESTE,
  agenteOnline,
  ambientesParaFechar,
  criarAmbiente,
  criarCliente,
  esperar,
  iniciarAgenteSimulado,
  texto,
} from './helpers.js';

after(async () => {
  for (const amb of [...ambientesParaFechar]) {
    await amb.fechar().catch(() => {});
  }
});

const MODELO_QWEN4 = 'qwen/qwen4-35b-a3b-uncensored';
const CHAVE_INFERWAY = 'chave-inferway-secreta';
const ENV_QWEN = {
  SUMMARY_EVERY: '1000',
  LLM_PROVIDER: 'custom',
  LLM_MODEL: MODELO_QWEN4,
  LLM_API_KEY: CHAVE_INFERWAY,
};

function statusLocal(extra = {}) {
  return {
    estado: 'ocioso',
    pronto: false,
    baixado: true,
    modelo: 'DeepHat-V1-7B',
    mensagem: 'modelo baixado; carrega no primeiro pedido',
    progresso: 100,
    baixadoBytes: 4700000000,
    totalBytes: 4700000000,
    ...extra,
  };
}

test('dois cérebros: DeepHat-V1-7B só com o agente online; ativação baixa uma vez, conversa no PC, modo projeto usa o Qwen4 e PC caindo avisa e oferece o Qwen4', async () => {
  let agente = null;
  const amb = await criarAmbiente({
    handler: (body) => {
      const ultima = body.messages.at(-1);
      if (ultima?.role === 'user' && /projeto/.test(String(ultima.content || ''))) {
        return texto('Resposta do Qwen4 no modo projeto.');
      }
      return texto('Resposta do Qwen4 na nuvem.');
    },
    env: ENV_QWEN,
  });
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    assert.equal(r.dados.llm.presetAtivo.id, PRESET_QWEN, 'o Qwen4 continua sendo o padrão');

    // 1) Sem agente: a opção aparece desativada com o aviso claro.
    let estado = (await cliente.get('/api/estado')).dados;
    let opcaoLocal = estado.llm.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL);
    assert.ok(opcaoLocal, 'o seletor mostra o DeepHat-V1-7B');
    assert.equal(opcaoLocal.nome, 'DeepHat-V1-7B (PC ligado)');
    assert.equal(opcaoLocal.disponivel, false);
    assert.equal(opcaoLocal.motivo, MOTIVO_PC_OFFLINE);
    assert.equal(opcaoLocal.motivo, 'precisa do PC ligado com o agente');
    assert.equal(opcaoLocal.ativo, false);
    assert.equal(estado.llm.localPc.online, false);
    assert.equal(estado.deephatLocal.online, false);
    assert.ok(!JSON.stringify(estado).includes(CHAVE_INFERWAY), 'nenhuma chave aparece na sessão');

    r = await cliente.post('/api/modelo', { id: PRESET_DEEPHAT_LOCAL });
    assert.equal(r.status, 400, 'não dá para escolher o modelo local com o PC desligado');
    assert.match(r.dados.erro, /precisa do PC ligado com o agente/);
    assert.match(r.dados.erro, /DeepHat-V1-7B \(PC ligado\)/);

    // O Qwen4 continua respondendo normalmente.
    r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi, Qwen4.' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Resposta do Qwen4 na nuvem.');
    assert.equal(amb.fake.chamadas.at(-1).body.model, MODELO_QWEN4);

    // 2) Agente online, modelo ainda não baixado: a opção fica disponível.
    let comportamentoLocal = 'texto';
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-DANILO-SIMULADO',
      modeloLocal: statusLocal({ estado: 'nao_baixado', baixado: false, pronto: false, progresso: 0, mensagem: 'modelo ainda não baixado' }),
      onCommand: async (cmd) => {
        if (cmd.ferramenta === 'preparar_modelo_local') {
          agente.definirModeloLocal(
            statusLocal({
              estado: 'baixando',
              baixado: false,
              pronto: false,
              progresso: 10,
              baixadoBytes: 470000000,
              mensagem: 'baixando o DeepHat-V1-7B em GGUF de 4 bits (10% de 4.38 GB)...',
            }),
          );
          return { ok: true, saida: 'preparo iniciado no PC' };
        }
        if (cmd.ferramenta === 'chat_local') {
          if (comportamentoLocal === 'erro') {
            return { ok: false, erro: 'memória insuficiente no PC' };
          }
          if (comportamentoLocal === 'ferramenta-proibida') {
            const ultima = cmd.argumentos.messages.at(-1);
            if (ultima?.role === 'tool') {
              return {
                ok: true,
                saida: JSON.stringify({
                  content: 'Não executei o comando; no modelo local só conversa e pesquisa web.',
                  toolCalls: [],
                  finishReason: 'stop',
                }),
              };
            }
            return {
              ok: true,
              saida: JSON.stringify({
                content: '',
                toolCalls: [{ id: 'local_t1', name: 'executar_comando', arguments: JSON.stringify({ comando: 'whoami' }) }],
                finishReason: 'tool_calls',
              }),
            };
          }
          return {
            ok: true,
            saida: JSON.stringify({
              content: 'Resposta do DeepHat-V1-7B no PC.',
              toolCalls: [],
              finishReason: 'stop',
            }),
          };
        }
        return { ok: true, saida: 'ok simulado' };
      },
    });
    await esperar(() => agenteOnline(cliente), { mensagem: 'o agente simulado não ficou online' });
    await esperar(async () => {
      const dados = (await cliente.get('/api/estado')).dados;
      return dados.llm.localPc.online === true && dados.llm.localPc.estado === 'nao_baixado';
    });
    estado = (await cliente.get('/api/estado')).dados;
    opcaoLocal = estado.llm.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL);
    assert.equal(opcaoLocal.disponivel, true);
    assert.equal(opcaoLocal.motivo, '');
    assert.match(opcaoLocal.aviso, /será baixado no PC/);

    // 3) Ativar a opção com o agente online dispara o download uma vez.
    r = await cliente.post('/api/modelo', { id: PRESET_DEEPHAT_LOCAL });
    assert.equal(r.status, 200);
    assert.equal(r.dados.llm.presetAtivo.id, PRESET_DEEPHAT_LOCAL);
    assert.equal(r.dados.llm.presetAtivo.localPc, true);
    assert.equal(r.dados.llm.presetAtivo.selecionado, true);
    assert.equal(r.dados.llm.provedor, 'deephat-local');
    assert.equal(r.dados.llm.localPc.ativo, true);
    await esperar(() => agente.comandos.some((c) => c.ferramenta === 'preparar_modelo_local'), {
      mensagem: 'o agente não recebeu o pedido de preparo do modelo local',
    });
    await esperar(async () => {
      const dados = (await cliente.get('/api/estado')).dados;
      return dados.llm.localPc.estado === 'baixando' && dados.llm.localPc.progresso === 10;
    });

    // 4) Enquanto baixa, o chat avisa em linguagem simples e oferece o Qwen4.
    let chamadasCloud = amb.fake.chamadas.length;
    let cmdLocal = agente.comandos.filter((c) => c.ferramenta === 'chat_local').length;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Já pode responder pelo modelo local?' });
    assert.equal(r.status, 200);
    let ultima = r.dados.mensagens.at(-1);
    assert.equal(ultima.papel, 'assistant');
    assert.match(ultima.conteudo, /sendo preparado no PC \(10%\)/);
    assert.match(ultima.conteudo, /Qwen4/);
    assert.match(ultima.conteudo, /Usar Qwen4 agora/);
    assert.equal(amb.fake.chamadas.length, chamadasCloud, 'não chama a nuvem enquanto o modelo local prepara');
    assert.equal(agente.comandos.filter((c) => c.ferramenta === 'chat_local').length, cmdLocal);

    // 5) Download terminado (ocioso, baixado): o chat vai para o agente pelo chat_local.
    agente.definirModeloLocal(statusLocal());
    await esperar(async () => {
      const dados = (await cliente.get('/api/estado')).dados;
      return dados.llm.localPc.estado === 'ocioso' && dados.llm.localPc.baixado === true;
    });
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi, DeepHat-V1-7B do PC.' });
    assert.equal(r.status, 200);
    ultima = r.dados.mensagens.at(-1);
    assert.equal(ultima.conteudo, 'Resposta do DeepHat-V1-7B no PC.');
    assert.equal(amb.fake.chamadas.length, chamadasCloud, 'a resposta veio do PC, não da nuvem');
    const enviados = agente.comandos.filter((c) => c.ferramenta === 'chat_local');
    assert.equal(enviados.length, cmdLocal + 1);
    let cmd = enviados.at(-1);
    assert.deepEqual(Object.keys(cmd.argumentos).sort(), ['max_tokens', 'messages', 'temperature', 'tools']);
    assert.deepEqual(
      cmd.argumentos.tools.map((t) => t.function.name),
      ['pesquisar_web'],
      'o DeepHat-V1-7B só recebe a ferramenta de pesquisa web',
    );
    const sistema = cmd.argumentos.messages[0].content;
    assert.match(sistema, /Modelo local no PC \(DeepHat-V1-7B\)/);
    assert.match(sistema, /só tem a ferramenta pesquisar_web/);
    assert.ok(
      cmd.argumentos.messages.some((m) => m.role === 'user' && m.content === 'Oi, DeepHat-V1-7B do PC.'),
      'a mensagem do Danilo chegou ao modelo local',
    );
    assert.equal(cmd.argumentos.max_tokens, 768);
    assert.ok(!JSON.stringify(cmd.argumentos).includes(CHAVE_INFERWAY), 'nenhuma chave vai para o PC');

    // 6) O modelo local não pode chamar ferramenta de PC, mesmo se tentar.
    comportamentoLocal = 'ferramenta-proibida';
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Rode whoami no PC.' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Não executei o comando; no modelo local só conversa e pesquisa web.');
    assert.equal(
      agente.comandos.some((c) => c.ferramenta === 'executar_comando'),
      false,
      'o comando de PC pedido pelo modelo local não chegou ao agente',
    );
    const chamadasLocalDepois = agente.comandos.filter((c) => c.ferramenta === 'chat_local').length;
    const ultimaChamada = agente.comandos.filter((c) => c.ferramenta === 'chat_local').at(-1);
    const respostaFerramenta = ultimaChamada.argumentos.messages.at(-1);
    assert.equal(respostaFerramenta.role, 'tool');
    assert.match(respostaFerramenta.content, /não está disponível no DeepHat-V1-7B/);
    assert.equal(amb.fake.chamadas.length, chamadasCloud);
    comportamentoLocal = 'texto';

    // 7) Modo projeto: usa o normal de sempre (Qwen4 na nuvem) e deixa claro.
    r = await cliente.post(`/api/conversas/${conv}/modo`, { modo: 'projeto' });
    assert.equal(r.status, 200);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Faça uma tarefa no projeto.' });
    assert.equal(r.status, 200);
    ultima = r.dados.mensagens.at(-1);
    assert.match(ultima.conteudo, /^> \*\*Aviso:\*\* o DeepHat-V1-7B \(PC ligado\) só funciona no modo normal\./);
    assert.match(ultima.conteudo, /Resposta do Qwen4 no modo projeto\./);
    assert.equal(amb.fake.chamadas.length, chamadasCloud + 1, 'no modo projeto a resposta veio do Qwen4');
    assert.equal(amb.fake.chamadas.at(-1).body.model, MODELO_QWEN4);
    assert.equal(agente.comandos.filter((c) => c.ferramenta === 'chat_local').length, chamadasLocalDepois);
    r = await cliente.post(`/api/conversas/${conv}/modo`, { modo: 'normal' });
    assert.equal(r.status, 200);

    // 8) PC cai (agente avisa que desconectou): aviso amigável e oferta do Qwen4, sem erro feio.
    await agente.parar({ avisarServidor: true });
    await esperar(async () => {
      const dados = (await cliente.get('/api/estado')).dados;
      return dados.llm.localPc.online === false;
    });
    estado = (await cliente.get('/api/estado')).dados;
    opcaoLocal = estado.llm.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL);
    assert.equal(opcaoLocal.disponivel, false);
    assert.equal(opcaoLocal.motivo, 'precisa do PC ligado com o agente');
    assert.equal(opcaoLocal.ativo, true, 'a escolha continua salva no seletor');
    assert.equal(estado.llm.presetAtivo.localPc, true);
    assert.equal(estado.llm.localPc.online, false);

    chamadasCloud = amb.fake.chamadas.length;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Você está aí, modelo local?' });
    assert.equal(r.status, 200, 'PC caindo não devolve erro feio');
    ultima = r.dados.mensagens.at(-1);
    assert.equal(ultima.papel, 'assistant');
    assert.match(ultima.conteudo, /precisa do PC ligado com o agente/);
    assert.match(ultima.conteudo, /Usar Qwen4 agora/);
    assert.match(ultima.conteudo, /Qwen4/);
    assert.equal(amb.fake.chamadas.length, chamadasCloud, 'não responde pela nuvem sem o Danilo escolher');
    assert.equal(r.dados.mensagens.at(-2).conteudo, 'Você está aí, modelo local?', 'a mensagem do Danilo fica guardada');

    // 9) Oferta do Qwen4: trocar para o cérebro da nuvem volta a funcionar.
    estado = (await cliente.get('/api/estado')).dados;
    assert.equal(estado.llm.padrao, PRESET_QWEN);
    r = await cliente.post('/api/modelo', { id: estado.llm.padrao });
    assert.equal(r.status, 200);
    assert.equal(r.dados.llm.presetAtivo.id, PRESET_QWEN);
    assert.equal(r.dados.llm.localPc.ativo, false);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Agora pelo Qwen4.' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Resposta do Qwen4 na nuvem.');
    assert.equal(amb.fake.chamadas.length, chamadasCloud + 1);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('DeepHat-V1-7B: erro no modelo local vira aviso amigável com oferta do Qwen4 (HTTP 200) e o Qwen4 segue funcionando', async () => {
  let agente = null;
  const amb = await criarAmbiente({
    handler: () => texto('Resposta do Qwen4 na nuvem.'),
    env: ENV_QWEN,
  });
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    const conv = (await cliente.post('/api/conversas', {})).dados.conversa.id;

    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-COM-ERRO',
      modeloLocal: statusLocal(),
      onCommand: async (cmd) => {
        if (cmd.ferramenta === 'chat_local') return { ok: false, erro: 'memória insuficiente no PC' };
        return { ok: true, saida: 'ok simulado' };
      },
    });
    await esperar(() => agenteOnline(cliente));
    await esperar(async () => (await cliente.get('/api/estado')).dados.llm.localPc.online === true);

    r = await cliente.post('/api/modelo', { id: PRESET_DEEPHAT_LOCAL });
    assert.equal(r.status, 200);
    assert.equal(r.dados.llm.presetAtivo.localPc, true);
    assert.equal(
      agente.comandos.some((c) => c.ferramenta === 'preparar_modelo_local'),
      false,
      'modelo já baixado não dispara download de novo',
    );

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Responda pelo modelo local.' });
    assert.equal(r.status, 200, 'falha do modelo local não vira erro 500/502');
    const ultima = r.dados.mensagens.at(-1);
    assert.match(ultima.conteudo, /O DeepHat-V1-7B não conseguiu responder no PC agora/);
    assert.match(ultima.conteudo, /memória insuficiente no PC/);
    assert.match(ultima.conteudo, /Usar Qwen4 agora/);
    assert.equal(amb.fake.chamadas.length, 0, 'não chama a nuvem por trás dos panos');

    // Escolher o Qwen4 pelo seletor (mesmo caminho do botão) volta a responder.
    r = await cliente.post('/api/modelo', { id: PRESET_QWEN });
    assert.equal(r.status, 200);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Voltei para o Qwen4.' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Resposta do Qwen4 na nuvem.');
    assert.equal(amb.fake.chamadas.length, 1);
    assert.equal(amb.fake.chamadas[0].body.model, MODELO_QWEN4);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('seletor (config): DeepHat-V1-7B aparece como opção local e não vira padrão da nuvem', async () => {
  const { carregarConfig, infoPublicaLLM } = await import('../src/config.js');
  const cfg = carregarConfig({
    APP_PASSWORD: 'senha-boa-123',
    AGENT_TOKEN: 'token-bom-com-20-caracteres',
    LLM_PROVIDER: 'custom',
    LLM_BASE_URL: 'https://api.inferway.ai/v1',
    LLM_MODEL: MODELO_QWEN4,
    LLM_API_KEY: CHAVE_INFERWAY,
  });
  const offline = infoPublicaLLM(cfg);
  const local = offline.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL);
  assert.equal(local.nome, ROTULO_DEEPHAT_LOCAL);
  assert.equal(local.localPc, true);
  assert.equal(local.disponivel, false);
  assert.equal(local.motivo, MOTIVO_PC_OFFLINE);
  assert.equal(offline.presetAtivo.id, PRESET_QWEN);
  assert.equal(offline.padrao, PRESET_QWEN);
  assert.equal(offline.localPc.online, false);

  const online = infoPublicaLLM(cfg, PRESET_DEEPHAT_LOCAL, {
    disponivel: true,
    online: true,
    pronto: false,
    baixado: false,
    estado: 'nao_baixado',
    progresso: 0,
  });
  assert.equal(online.presetAtivo.id, PRESET_DEEPHAT_LOCAL);
  assert.equal(online.presetAtivo.localPc, true);
  assert.equal(online.padrao, PRESET_QWEN, 'o padrão da nuvem continua o Qwen4');
  assert.equal(online.localPc.ativo, true);
  assert.equal(online.provedor, 'deephat-local');
  assert.equal(online.modelo, 'DeepHat-V1-7B');
  const localOnline = online.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL);
  assert.equal(localOnline.disponivel, true);
  assert.match(localOnline.aviso, /4,7 GB/);
});
