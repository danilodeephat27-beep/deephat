import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { carregarConfig } from '../src/config.js';
import { montarPromptSistema } from '../src/prompts.js';
import { montarProgressoProjeto, montarResumoDaTarefa } from '../src/resumoTarefa.js';
import { DEFINICOES_FERRAMENTAS, avaliarRisco, validarArgumentos } from '../src/tools.js';
import {
  SENHA_TESTE,
  TOKEN_AGENTE_TESTE,
  agenteOnline,
  ambientesParaFechar,
  criarAmbiente,
  criarCliente,
  esperar,
  ferramenta,
  iniciarAgenteSimulado,
  texto,
} from './helpers.js';

after(async () => {
  for (const amb of [...ambientesParaFechar]) {
    await amb.fechar().catch(() => {});
  }
});

const ehProgresso = (m) => m?.role === 'user' && /Progresso do modo projeto/.test(m.content || '');

test('config e ferramentas dos modos: limites padrão seguros, ajustáveis e ferramenta trocar_modo', () => {
  const base = { APP_PASSWORD: 'senha-boa-123', AGENT_TOKEN: 'token-bom-com-20-caracteres', LLM_API_KEY: 'x' };
  const padrao = carregarConfig(base);
  assert.equal(padrao.modoProjetoMaxPassos, 30);
  assert.equal(padrao.modoExecutarMaxPassos, 8);
  assert.equal(carregarConfig({ ...base, MODO_PROJETO_MAX_STEPS: '12' }).modoProjetoMaxPassos, 12);
  assert.equal(carregarConfig({ ...base, MODO_EXECUTAR_MAX_STEPS: '3' }).modoExecutarMaxPassos, 3);
  assert.equal(carregarConfig({ ...base, MODO_PROJETO_MAX_STEPS: '0' }).modoProjetoMaxPassos, 1);
  assert.equal(carregarConfig({ ...base, MODO_PROJETO_MAX_STEPS: '9999' }).modoProjetoMaxPassos, 200);
  assert.equal(carregarConfig({ ...base, MODO_EXECUTAR_MAX_STEPS: 'abc' }).modoExecutarMaxPassos, 8);

  const nomes = DEFINICOES_FERRAMENTAS.map((t) => t.function.name);
  assert.equal(nomes.length, 12);
  assert.ok(nomes.includes('trocar_modo'));
  const def = DEFINICOES_FERRAMENTAS.find((t) => t.function.name === 'trocar_modo').function;
  assert.deepEqual(def.parameters.properties.modo.enum, ['normal', 'projeto', 'executar']);
  assert.deepEqual(validarArgumentos('trocar_modo', { modo: 'PROJETO' }), { modo: 'projeto' });
  assert.throws(() => validarArgumentos('trocar_modo', { modo: 'turbo' }), /Modo inválido/);
  assert.throws(() => validarArgumentos('trocar_modo', {}), /Modo inválido/);
  assert.equal(avaliarRisco('trocar_modo', { modo: 'projeto' }).exigir, false, 'trocar modo não pede confirmação');
});

test('prompt e resumo por modo: normal fica igual, projeto e executar seguem a missão 12 e separam o resultado', () => {
  const normal = montarPromptSistema({});
  assert.ok(!normal.includes('Modo projeto (ativo'), 'modo normal não injeta bloco de projeto');
  assert.ok(!normal.includes('Modo executar (ativo'), 'modo normal não injeta bloco de executar');
  assert.match(normal, /## Modo tarefa completa/);

  const projeto = montarPromptSistema({ modo: 'projeto', modoProjetoMaxPassos: 17 });
  assert.match(projeto, /## Modo projeto \(ativo nesta conversa\)/);
  assert.match(projeto, /3 a 6 passos/);
  assert.match(projeto, /Regra da missão 12/);
  assert.match(projeto, /Feito e confirmado/);
  assert.match(projeto, /Não confirmado ou falhou/);
  assert.match(projeto, /17 passos de ferramenta/);
  assert.match(projeto, /trocar_modo/);

  const executar = montarPromptSistema({ modo: 'executar', modoExecutarMaxPassos: 5 });
  assert.match(executar, /## Modo executar \(ativo nesta conversa\)/);
  assert.match(executar, /sem plano longo|Não monte plano longo/);
  assert.match(executar, /Regra da missão 12/);
  assert.match(executar, /confirmação no card/);
  assert.match(executar, /5 passos de ferramenta/);

  const passos = [
    { ferramenta: 'escrever_arquivo', args: { caminho: 'nota.txt' }, ok: true },
    { ferramenta: 'ler_arquivo', args: { caminho: 'sumiu.txt' }, ok: false, erro: 'não encontrado' },
  ];
  const resumoProjeto = montarResumoDaTarefa({ passos, maxPassos: 30, modo: 'projeto' });
  assert.match(resumoProjeto, /- \*\*Feito e confirmado:\*\* Criar ou alterar o arquivo nota\.txt no PC/);
  assert.match(resumoProjeto, /- \*\*Não confirmado ou falhou:\*\* Ler o arquivo sumiu\.txt no PC — não encontrado/);
  assert.doesNotMatch(resumoProjeto, /\*\*Feito:\*\*/);
  assert.doesNotMatch(resumoProjeto, /Falhou, foi recusado/);

  const resumoProjetoSoOk = montarResumoDaTarefa({
    passos: [{ ferramenta: 'listar_arquivos', args: { caminho: '.' }, ok: true }],
    modo: 'projeto',
  });
  assert.match(resumoProjetoSoOk, /^\*\*Resumo da tarefa\*\*/);
  assert.match(resumoProjetoSoOk, /- \*\*Feito e confirmado:\*\* Listar os arquivos de \. no PC/);
  assert.match(resumoProjetoSoOk, /- \*\*Não confirmado ou falhou:\*\* nada; tudo o que foi executado foi confirmado pelo agente/);

  const resumoExecutar = montarResumoDaTarefa({
    passos: [{ ferramenta: 'executar_comando', args: { comando: 'dir' }, ok: true }],
    modo: 'executar',
  });
  assert.equal(resumoExecutar, '**Resumo:** Executar no PC: dir — feito e confirmado.');
  const resumoExecutarFalha = montarResumoDaTarefa({
    passos: [{ ferramenta: 'executar_comando', args: { comando: 'dir' }, ok: false, erro: 'sem permissão' }],
    modo: 'executar',
  });
  assert.equal(resumoExecutarFalha, '**Resumo:** Executar no PC: dir — não confirmado ou falhou: sem permissão.');

  const progresso = montarProgressoProjeto({ passos, maxPassos: 30, passosUsados: 2 });
  assert.match(progresso, /Passos usados: 2 de 30/);
  assert.match(progresso, /Feito e confirmado: Criar ou alterar o arquivo nota\.txt no PC/);
  assert.match(progresso, /Não confirmado ou falhou: Ler o arquivo sumiu\.txt no PC — não confirmado: não encontrado/);
});

test('comando direto "modo projeto", "modo executar" e "modo normal": troca sem chamar o modelo e fica guardado na conversa', async () => {
  const amb = await criarAmbiente({ handler: () => texto('ok'), env: { SUMMARY_EVERY: '1000' } });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    assert.equal(r.status, 201);
    const conv = r.dados.conversa.id;
    assert.equal(r.dados.conversa.modo, 'normal', 'conversa nova nasce no modo normal');

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'projeto');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Modo \*\*projeto\*\* ativado nesta conversa/);
    assert.equal(amb.fake.chamadas.length, 0, 'comando direto de modo não gasta chamada de modelo');

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Mude para modo executar.' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'executar');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Modo \*\*executar\*\* ativado/);
    assert.equal(amb.fake.chamadas.length, 0);

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo normal' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'normal');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Modo \*\*normal\*\* ativado/);
    assert.equal(amb.fake.chamadas.length, 0);

    // Fica guardado no histórico: GET da conversa e lista de conversas.
    r = await cliente.get(`/api/conversas/${conv}`);
    assert.equal(r.dados.conversa.modo, 'normal');
    r = await cliente.post(`/api/conversas/${conv}/modo`, { modo: 'projeto' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'projeto');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Modo \*\*normal\*\* ativado/);
    r = await cliente.get('/api/conversas');
    assert.equal(r.dados.conversas.find((c) => c.id === conv).modo, 'projeto');

    // Modo inválido é recusado e não muda a conversa.
    r = await cliente.post(`/api/conversas/${conv}/modo`, { modo: 'turbo' });
    assert.equal(r.status, 400);
    r = await cliente.get(`/api/conversas/${conv}`);
    assert.equal(r.dados.conversa.modo, 'projeto');

    r = await cliente.get('/api/estado');
    assert.equal(r.status, 200);
    assert.equal(r.dados.modos.projetoMaxPassos, 30);
    assert.equal(r.dados.modos.executarMaxPassos, 8);
  } finally {
    await amb.fechar();
  }
});

test('modo projeto: vários passos no PC, progresso real no contexto e resumo separando "Feito e confirmado" de "Não confirmado ou falhou"', async () => {
  const handler = (body) => {
    const ultima = body.messages[body.messages.length - 1];
    const tools = body.messages.filter((m) => m.role === 'tool').length;
    if (ultima.role === 'user' && /^\[Evento interno/.test(ultima.content || '')) {
      return ferramenta('escrever_arquivo', { caminho: 'nota.txt', conteudo: 'oi' }, { id: 'c_escrever' });
    }
    if (ultima.role === 'user' && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Criar e conferir nota.txt',
          passos: [
            { ferramenta: 'escrever_arquivo', caminho: 'nota.txt' },
            { ferramenta: 'ler_arquivo', caminho: 'nota.txt' },
            { ferramenta: 'executar_comando', comando: 'echo ok' },
          ],
        },
        { id: 'c_autorizar' },
      );
    }
    if (ultima.role === 'tool' || ehProgresso(ultima)) {
      if (tools === 1) return ferramenta('ler_arquivo', { caminho: 'nota.txt' }, { id: 'c_ler' });
      if (tools === 2) return ferramenta('executar_comando', { comando: 'echo ok' }, { id: 'c_cmd' });
      return texto('Feito e confirmado: criei e li nota.txt e rodei echo ok. Não confirmado ou falhou: nada.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-PROJETO',
      onCommand: async (cmd) => {
        if (cmd.ferramenta === 'escrever_arquivo') return { ok: true, saida: 'Arquivo salvo: nota.txt' };
        if (cmd.ferramenta === 'ler_arquivo') return { ok: true, saida: 'oi' };
        return { ok: true, saida: 'ok' };
      },
    });
    await esperar(() => agenteOnline(cliente));
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    assert.equal(r.dados.conversa.modo, 'projeto');

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie nota.txt e confira' });
    assert.equal(r.status, 200);
    let card = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(card, 'a operação pede autorização uma vez no começo');
    assert.equal(card.ferramenta, 'autorizar_operacao');
    assert.equal(card.argumentos.passos.length, 3);
    assert.equal(agente.comandos.length, 0, 'nada executa antes do sim');
    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    const ultima = r.dados.mensagens.at(-1);
    assert.match(ultima.conteudo, /Feito e confirmado/);
    assert.match(ultima.resumo, /^\*\*Resumo da tarefa\*\*/);
    assert.match(ultima.resumo, /- \*\*Feito e confirmado:\*\* Criar ou alterar o arquivo nota\.txt no PC/);
    assert.match(ultima.resumo, /- \*\*Não confirmado ou falhou:\*\* nada; tudo o que foi executado foi confirmado pelo agente/);
    assert.doesNotMatch(ultima.resumo, /Falhou, foi recusado/);
    assert.equal(agente.comandos.length, 3, 'escreveu, leu de volta e rodou o comando no PC');
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'ler_arquivo', 'executar_comando'],
    );
    const primeira = amb.fake.chamadas[0].body.messages[0].content;
    assert.match(primeira, /## Modo projeto \(ativo nesta conversa\)/);
    const progresso = amb.fake.chamadas.map((c) => c.body.messages.at(-1)).find(ehProgresso);
    assert.ok(progresso, 'o modelo recebe a lista de progresso do modo projeto');
    assert.match(progresso.content, /Passos usados: 1 de 30/);
    assert.match(progresso.content, /Feito e confirmado: Criar ou alterar o arquivo nota\.txt no PC/);
    assert.match(progresso.content, /Não confirmado ou falhou: nada até agora/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo projeto: passo que falha aparece em "Não confirmado ou falhou" e não vira sucesso', async () => {
  const handler = (body) => {
    const ultima = body.messages[body.messages.length - 1];
    const tools = body.messages.filter((m) => m.role === 'tool').length;
    if (ultima.role === 'user' && /^\[Evento interno/.test(ultima.content || '')) {
      return ferramenta('listar_arquivos', { caminho: '.' }, { id: 'c_listar' });
    }
    if (ultima.role === 'user' && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Listar e ler sumiu.txt',
          passos: [
            { ferramenta: 'listar_arquivos', caminho: '.' },
            { ferramenta: 'ler_arquivo', caminho: 'sumiu.txt' },
          ],
        },
        { id: 'c_autorizar' },
      );
    }
    if (ultima.role === 'tool' || ehProgresso(ultima)) {
      if (tools === 1) return ferramenta('ler_arquivo', { caminho: 'sumiu.txt' }, { id: 'c_falha' });
      return texto('Não confirmado ou falhou: não consegui ler sumiu.txt.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-PROJETO-FALHA',
      onCommand: async (cmd) => {
        if (cmd.ferramenta === 'ler_arquivo') return { ok: false, erro: 'arquivo não existe' };
        return { ok: true, saida: 'nota.txt' };
      },
    });
    await esperar(() => agenteOnline(cliente));
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Leia sumiu.txt' });
    assert.equal(r.status, 200);
    const card = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(card, 'a operação pede autorização uma vez no começo');
    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    const ultima = r.dados.mensagens.at(-1);
    assert.match(ultima.resumo, /- \*\*Feito e confirmado:\*\* Listar os arquivos de \. no PC/);
    assert.match(ultima.resumo, /- \*\*Não confirmado ou falhou:\*\* Ler o arquivo sumiu\.txt no PC — arquivo não existe/);
    const progressos = amb.fake.chamadas
      .map((c) => c.body.messages.at(-1))
      .filter((m) => ehProgresso(m))
      .map((m) => m.content);
    assert.ok(
      progressos.some((p) => /Não confirmado ou falhou: Ler o arquivo sumiu\.txt no PC — não confirmado: arquivo não existe/.test(p)),
      'o progresso após o passo que falhou mostra a falha real',
    );
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo projeto: ao chegar no limite configurável avisa e não inventa conclusão', async () => {
  const handler = (body) => {
    const ultima = body.messages[body.messages.length - 1];
    if (ultima.role === 'user' && !/^\[Evento interno/.test(ultima.content || '') && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Listar arquivos', passos: [{ ferramenta: 'listar_arquivos', caminho: '.' }] },
        { id: 'c_autorizar' },
      );
    }
    if (ultima.role === 'tool' || ehProgresso(ultima) || /^\[Evento interno/.test(ultima.content || '')) {
      const n = body.messages.filter((m) => m.role === 'tool').length;
      return ferramenta('listar_arquivos', { caminho: '.' }, { id: `c_${n}` });
    }
    return ferramenta('listar_arquivos', { caminho: '.' }, { id: 'c_0' });
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000', MODO_PROJETO_MAX_STEPS: '3' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-LIMITE',
      onCommand: async () => ({ ok: true, saida: 'a.txt' }),
    });
    await esperar(() => agenteOnline(cliente));
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Tarefa sem fim' });
    assert.equal(r.status, 200);
    const card = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(card, 'a operação pede autorização uma vez no começo');
    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    const ultima = r.dados.mensagens.at(-1);
    assert.match(ultima.conteudo, /limite de 3 passos do modo projeto sem chegar ao fim/);
    assert.match(ultima.conteudo, /não vou dizer que a tarefa terminou nem inventar conclusão/i);
    assert.match(ultima.conteudo, /MODO_PROJETO_MAX_STEPS/);
    assert.match(ultima.resumo, /- \*\*Feito e confirmado:\*\* Listar os arquivos de \. no PC/);
    assert.match(ultima.resumo, /- \*\*Não confirmado ou falhou:\*\* A tarefa parou no limite de 3 passos sem terminar/);
    assert.equal(agente.comandos.length, 3, 'respeita o limite configurado do modo projeto');
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo executar: roda a tarefa curta direto no PC, devolve o resultado real e mantém a confirmação de ação destrutiva', async () => {
  const handler = (body) => {
    const ultima = body.messages[body.messages.length - 1];
    if (/Evento interno do sistema/.test(ultima.content || '')) return texto('Ação confirmada e concluída.');
    return ferramenta('apagar_arquivo', { caminho: 'segredo.txt' }, { id: 'c_apagar' });
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-EXECUTAR',
      onCommand: async (cmd) => ({ ok: true, saida: `apagado: ${cmd.argumentos?.caminho || ''}` }),
    });
    await esperar(() => agenteOnline(cliente));
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo executar' });
    amb.fake.chamadas.length = 0;

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague segredo.txt' });
    assert.equal(r.status, 200);
    const acao = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(acao, 'ação destrutiva no modo executar espera confirmação no card');
    assert.equal(agente.comandos.length, 0, 'nada destrutivo executa sem confirmar');
    assert.match(r.dados.mensagens.at(-1).resumo, /aguardando sua confirmação/);
    assert.match(amb.fake.chamadas[0].body.messages[0].content, /## Modo executar \(ativo nesta conversa\)/);

    r = await cliente.post(`/api/acoes/${acao.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'executar', 'continua no modo executar depois de confirmar');
    assert.equal(agente.comandos.length, 1);
    assert.equal(agente.comandos[0].ferramenta, 'apagar_arquivo');
    assert.equal(r.dados.acoes.find((a) => a.id === acao.id).status, 'executada');
    const ultima = r.dados.mensagens.at(-1);
    assert.equal(ultima.conteudo, 'Ação confirmada e concluída.');
    assert.match(ultima.resumo, /Apagar o arquivo segredo\.txt no PC — feito e confirmado\./);
    const chamadaPos = amb.fake.chamadas.at(-1).body.messages[0].content;
    assert.match(chamadaPos, /## Modo executar \(ativo nesta conversa\)/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('ferramenta trocar_modo: o modelo troca o modo no meio da conversa e a próxima mensagem já usa o novo modo', async () => {
  const handler = (body) => {
    const ultima = body.messages[body.messages.length - 1];
    const sistema = body.messages[0].content;
    if (ultima.role === 'tool' || ehProgresso(ultima)) return texto('Agora estamos no modo projeto. Pode mandar a tarefa.');
    if (/## Modo projeto \(ativo nesta conversa\)/.test(sistema)) return texto('Recebido no modo projeto.');
    return ferramenta('trocar_modo', { modo: 'projeto' }, { id: 'c_modo' });
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Quero trabalhar em projeto' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'projeto', 'a ferramenta trocar_modo guarda o modo na conversa');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Agora estamos no modo projeto/);
    assert.match(r.dados.mensagens.at(-1).resumo, /- \*\*Feito e confirmado:\*\* Trocar o modo de trabalho para projeto/);
    assert.match(r.dados.mensagens.at(-1).resumo, /- \*\*Não confirmado ou falhou:\*\* nada; tudo o que foi executado foi confirmado pelo agente/);
    const chamadaFerramenta = amb.fake.chamadas[0].body.messages[0].content;
    assert.doesNotMatch(chamadaFerramenta, /## Modo projeto \(ativo/, 'o turno começou no modo normal');
    const resultadoTool = amb.fake.chamadas[1].body.messages.find((m) => m.role === 'tool').content;
    assert.match(resultadoTool, /Modo de trabalho alterado para "projeto"/);
    assert.match(resultadoTool, /modo projeto/);
    assert.ok(ehProgresso(amb.fake.chamadas[1].body.messages.at(-1)), 'no modo projeto o progresso entra depois das ferramentas');

    r = await cliente.get(`/api/conversas/${conv}`);
    assert.equal(r.dados.conversa.modo, 'projeto');
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Faça a tarefa' });
    assert.equal(r.status, 200);
    assert.match(r.dados.mensagens.at(-1).conteudo, /Recebido no modo projeto/);
    assert.match(amb.fake.chamadas.at(-1).body.messages[0].content, /## Modo projeto \(ativo nesta conversa\)/);
  } finally {
    await amb.fechar();
  }
});
