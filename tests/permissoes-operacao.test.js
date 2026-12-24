import test, { after } from 'node:test';
import assert from 'node:assert/strict';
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

const ehEvento = (m) => m?.role === 'user' && /^\[Evento interno/.test(String(m.content || ''));
const ehProgresso = (m) => m?.role === 'user' && /Progresso do modo projeto/.test(String(m.content || ''));

async function prepararConversa(amb, modo) {
  const cliente = criarCliente(amb.base);
  await cliente.post('/api/login', { senha: SENHA_TESTE });
  let r = await cliente.post('/api/conversas', {});
  const conv = r.dados.conversa.id;
  await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: `modo ${modo}` });
  return { cliente, conv };
}

function contarToolsDepoisDaNota(msgs, regexNota) {
  let base = -1;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'user' && regexNota.test(String(m.content || ''))) base = i;
  }
  if (base < 0) return 0;
  return msgs.slice(base + 1).filter((m) => m.role === 'tool').length;
}

test('modo projeto: depois do sim, passos novos seguros dentro da pasta executam sem novo card e o agente recebe o escopo ampliado', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Criar plano.txt',
          passos: [{ ferramenta: 'escrever_arquivo', caminho: 'plano.txt' }],
        },
        { id: 'c_plano' },
      );
    }
    if (ultima.role === 'tool' || ehEvento(ultima) || ehProgresso(ultima)) {
      const feitos = contarToolsDepoisDaNota(msgs, /AUTORIZOU a operação/);
      if (feitos === 0) return ferramenta('escrever_arquivo', { caminho: 'plano.txt', conteudo: '1' }, { id: 'c_0' });
      if (feitos === 1) return ferramenta('ler_arquivo', { caminho: 'outro.txt' }, { id: 'c_1' });
      if (feitos === 2) return ferramenta('listar_arquivos', { caminho: 'sub' }, { id: 'c_2' });
      if (feitos === 3) return ferramenta('executar_comando', { comando: 'dir' }, { id: 'c_3' });
      if (feitos === 4) return ferramenta('escrever_arquivo', { caminho: 'novo/arquivo.txt', conteudo: '2' }, { id: 'c_4' });
      return texto('Feito e confirmado: executei todos os passos. Não confirmado ou falhou: nada.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'projeto');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-PERMISSOES',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie plano.txt e confira a pasta' });
    assert.equal(r.status, 200);
    const card = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(card, 'primeiro pedido mostra o card de autorização');
    assert.equal(card.ferramenta, 'autorizar_operacao');
    assert.equal(agente.comandos.length, 0, 'nada executa antes do sim');

    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.length, 1, 'nenhum card novo para passos seguros dentro da pasta');
    assert.equal(r.dados.acoes[0].status, 'executada');
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'ler_arquivo', 'listar_arquivos', 'executar_comando', 'escrever_arquivo'],
      'os passos novos seguros executaram no PC',
    );
    const operacaoId = card.argumentos.operacaoId;
    assert.ok(agente.comandos.every((c) => c.operacaoId === operacaoId), 'todos usam a mesma operação aprovada');
    const autorizacoes = agente.protocolo.filter((p) => p.ferramenta === 'autorizar_operacao');
    assert.ok(autorizacoes.length >= 5, 'o agente recebeu o escopo ampliado antes de cada passo novo');
    const ultimoEscopo = autorizacoes.at(-1).argumentos.passos.map((p) => `${p.ferramenta}|${p.alvo}`);
    assert.ok(ultimoEscopo.includes('ler_arquivo|outro.txt'));
    assert.ok(ultimoEscopo.includes('listar_arquivos|sub'));
    assert.ok(ultimoEscopo.includes('executar_comando|dir'));
    assert.ok(ultimoEscopo.includes('escrever_arquivo|novo/arquivo.txt'));
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('escopo aprovado vale nos próximos turnos até voltar ao modo normal', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');
    const temPedidoB = msgs.some((m) => m.role === 'user' && /^Agora crie b\.txt/.test(String(m.content || '')));
    if (ultima.role === 'user' && /^Agora crie b\.txt/.test(conteudo)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Criar b.txt', passos: [{ ferramenta: 'escrever_arquivo', caminho: 'b.txt' }] },
        { id: 'c_b_plano' },
      );
    }
    if (ultima.role === 'user' && /^Liste depois do modo normal/.test(conteudo)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Listar tudo', passos: [{ ferramenta: 'listar_arquivos', caminho: '.' }] },
        { id: 'c_novo_plano' },
      );
    }
    if (ultima.role === 'user' && /AUTORIZOU a operação/.test(conteudo)) {
      return ferramenta('escrever_arquivo', { caminho: 'a.txt', conteudo: 'oi' }, { id: 'c_escrever_a' });
    }
    if (ehProgresso(ultima)) {
      if (temPedidoB) {
        if (/Feito e confirmado: nada ainda/.test(conteudo)) {
          return ferramenta('escrever_arquivo', { caminho: 'b.txt', conteudo: 'oi' }, { id: 'c_escrever_b' });
        }
        if (!/Listar os arquivos de \. no PC/.test(conteudo)) {
          return ferramenta('listar_arquivos', { caminho: '.' }, { id: 'c_listar_b' });
        }
      }
      return texto('Feito e confirmado: pronto. Não confirmado ou falhou: nada.');
    }
    if (ultima.role === 'user' && !ehEvento(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Criar a.txt', passos: [{ ferramenta: 'escrever_arquivo', caminho: 'a.txt' }] },
        { id: 'c_a_plano' },
      );
    }
    if (ultima.role === 'tool') {
      if (/Estes passos estão dentro da pasta de trabalho/.test(conteudo)) {
        return ferramenta('escrever_arquivo', { caminho: 'b.txt', conteudo: 'oi' }, { id: 'c_escrever_b' });
      }
      if (/^feito: escrever_arquivo/.test(conteudo) && temPedidoB) {
        return ferramenta('listar_arquivos', { caminho: '.' }, { id: 'c_listar_b' });
      }
      return texto('Feito e confirmado: pronto. Não confirmado ou falhou: nada.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'projeto');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-ESCOPO-TURNOS',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    // Turno 1: um card, depois executa.
    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie a.txt' });
    let card = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.equal(card.ferramenta, 'autorizar_operacao');
    const operacaoId = card.argumentos.operacaoId;
    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 1);

    // Turno 2, na mesma conversa e no mesmo modo: sem card novo, mesmo com
    // passo novo (b.txt) fora do plano inicial. O agente recebe o escopo de novo.
    const protocoloAntes = agente.protocolo.length;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Agora crie b.txt e liste a pasta' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0, 'não pede card de novo no turno seguinte');
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'escrever_arquivo', 'listar_arquivos'],
      'escreveu a.txt antes e agora escreveu b.txt e listou',
    );
    assert.ok(agente.comandos.every((c) => c.operacaoId === operacaoId));
    assert.ok(
      agente.protocolo.slice(protocoloAntes).some((p) => p.ferramenta === 'autorizar_operacao'),
      'o site reenviou o escopo aprovado ao agente no começo do turno novo',
    );
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);

    // Voltar ao modo normal encerra a operação aprovada também no agente.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo normal' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conversa.modo, 'normal');
    await esperar(
      () =>
        agente.protocolo.some(
          (p) => p.ferramenta === 'encerrar_operacao' && p.argumentos?.operacaoId === operacaoId,
        ),
      { mensagem: 'o modo normal deveria encerrar a operação no agente' },
    );

    // De volta ao modo projeto: a autorização antiga não vale mais, pede card.
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Liste depois do modo normal' });
    const cardNovo = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardNovo, 'depois de voltar ao normal, precisa de nova autorização');
    assert.equal(cardNovo.ferramenta, 'autorizar_operacao');
    assert.notEqual(cardNovo.argumentos.operacaoId, operacaoId);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo executar: comando normal fora do plano passa direto; comando que mexe no Windows pede card e nada executa antes do sim', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');
    if (ultima.role === 'user' && /^Rode um comando normal/.test(conteudo)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Conferir a pasta', passos: [{ ferramenta: 'listar_arquivos', caminho: '.' }] },
        { id: 'c_plano' },
      );
    }
    if (ultima.role === 'user' && /AUTORIZOU a mudança de escopo/.test(conteudo)) {
      return ferramenta(
        'executar_comando',
        { comando: 'reg add HKCU\\Software\\DeepHatTeste /v X /t REG_SZ /d 1 /f' },
        { id: 'c_sistema_2' },
      );
    }
    if (ultima.role === 'user' && /AUTORIZOU a operação/.test(conteudo)) {
      return ferramenta('executar_comando', { comando: 'echo ola' }, { id: 'c_normal' });
    }
    if (ultima.role === 'tool') {
      const temMudanca = msgs.some((m) => m.role === 'user' && /AUTORIZOU a mudança de escopo/.test(String(m.content || '')));
      if (temMudanca) return texto('Feito e confirmado: a configuração foi alterada com autorização.');
      return ferramenta(
        'executar_comando',
        { comando: 'reg add HKCU\\Software\\DeepHatTeste /v X /t REG_SZ /d 1 /f' },
        { id: 'c_sistema' },
      );
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'executar');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-SISTEMA',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Rode um comando normal' });
    const cardInicial = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInicial);
    r = await cliente.post(`/api/acoes/${cardInicial.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);

    // O comando normal (echo ola) executou; o comando de sistema parou no card.
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['executar_comando'],
      'só o comando normal chegou ao PC',
    );
    assert.equal(agente.comandos[0].argumentos.comando, 'echo ola');
    const cardSistema = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardSistema, 'comando que mexe no Windows pede autorização de novo');
    assert.equal(cardSistema.ferramenta, 'ampliar_escopo');
    assert.match(cardSistema.descricao, /reg add/i);
    assert.match(cardSistema.argumentos.motivo, /não estava no plano aprovado/);
    assert.equal(agente.comandos.length, 1, 'o comando de sistema não executou antes do sim');

    r = await cliente.post(`/api/acoes/${cardSistema.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 2);
    assert.match(agente.comandos[1].argumentos.comando, /^reg add /);
    assert.equal(agente.comandos[1].operacaoId, cardInicial.argumentos.operacaoId);
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo executar: instalar programa fora do plano continua pedindo card', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');
    if (ultima.role === 'user' && /^Instale um programa/.test(conteudo)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Listar a pasta', passos: [{ ferramenta: 'listar_arquivos', caminho: '.' }] },
        { id: 'c_plano' },
      );
    }
    if (ultima.role === 'user' && /AUTORIZOU a mudança de escopo/.test(conteudo)) {
      return ferramenta('instalar_pacote', { gerenciador: 'winget', pacote: 'Git.Git' }, { id: 'c_instalar_2' });
    }
    if (ultima.role === 'user' && /AUTORIZOU a operação/.test(conteudo)) {
      return ferramenta('instalar_pacote', { gerenciador: 'winget', pacote: 'Git.Git' }, { id: 'c_instalar' });
    }
    if (ultima.role === 'tool') {
      return texto('Feito e confirmado: o programa foi instalado com autorização.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'executar');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-INSTALAR',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Instale um programa' });
    const cardInicial = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInicial);
    r = await cliente.post(`/api/acoes/${cardInicial.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 0, 'instalar fora do plano não executa antes do sim');
    const cardInstalar = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInstalar, 'instalar programa continua pedindo card');
    assert.equal(cardInstalar.ferramenta, 'ampliar_escopo');
    assert.match(cardInstalar.descricao, /Instalar o pacote Git\.Git/);

    r = await cliente.post(`/api/acoes/${cardInstalar.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 1);
    assert.equal(agente.comandos[0].ferramenta, 'instalar_pacote');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});
