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

test('operação no modo projeto: pede uma vez no começo, confirma e executa vários passos (inclusive apagar) sem pedir de novo', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Criar, ler e apagar a.txt',
          passos: [
            { ferramenta: 'escrever_arquivo', caminho: 'a.txt' },
            { ferramenta: 'ler_arquivo', caminho: 'a.txt' },
            { ferramenta: 'apagar_arquivo', caminho: 'a.txt' },
          ],
        },
        { id: 'c_plano' },
      );
    }
    const feitos = contarToolsDepoisDaNota(msgs, /AUTORIZOU a operação/);
    if (ultima.role === 'user' || ultima.role === 'tool') {
      if (feitos === 0) return ferramenta('escrever_arquivo', { caminho: 'a.txt', conteudo: 'oi' }, { id: 'c_w' });
      if (feitos === 1) return ferramenta('ler_arquivo', { caminho: 'a.txt' }, { id: 'c_r' });
      if (feitos === 2) return ferramenta('apagar_arquivo', { caminho: 'a.txt' }, { id: 'c_d' });
      return texto('Feito e confirmado: criei, li e apaguei a.txt. Não confirmado ou falhou: nada.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'projeto');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-OPERACAO',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    const chamadasAntes = amb.fake.chamadas.length;
    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie, leia e apague a.txt' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.length, 1, 'um único card de autorização no começo');
    const card = r.dados.acoes[0];
    assert.equal(card.ferramenta, 'autorizar_operacao');
    assert.equal(card.status, 'pendente');
    assert.match(card.descricao, /Autorizar a operação/);
    assert.match(card.descricao, /3 passos/);
    assert.equal(card.argumentos.passos.length, 3);
    const descricoes = card.argumentos.passos.map((p) => p.descricao).join(' | ');
    assert.match(descricoes, /Criar ou alterar o arquivo a\.txt no PC/);
    assert.match(descricoes, /Ler o arquivo a\.txt no PC/);
    assert.match(descricoes, /Apagar o arquivo a\.txt no PC/);
    assert.equal(agente.comandos.length, 0, 'nada executa antes do sim');
    assert.equal(agente.protocolo.length, 0, 'o escopo só vai ao agente depois do sim');
    assert.equal(amb.fake.chamadas.length, chamadasAntes + 1, 'o turno para no pedido de autorização');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Confirme|Confirmar|autorização/i);

    // Um "sim" só: executa os três passos, inclusive o apagar, sem novo card.
    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.length, 1, 'uma autorização só para a operação inteira');
    assert.equal(r.dados.acoes[0].status, 'executada');
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'ler_arquivo', 'apagar_arquivo'],
    );
    for (const cmd of agente.comandos) {
      assert.equal(cmd.operacaoId, card.argumentos.operacaoId, 'cada passo leva o id da operação aprovada');
    }
    assert.ok(
      agente.protocolo.some((p) => p.ferramenta === 'autorizar_operacao' && p.argumentos.passos.length === 3),
      'o escopo aprovado é registrado no agente do PC',
    );
    const ultima = r.dados.mensagens.at(-1);
    assert.match(ultima.conteudo, /Feito e confirmado/);
    assert.match(ultima.resumo, /Apagar o arquivo a\.txt no PC/);
    await esperar(() => agente.protocolo.some((p) => p.ferramenta === 'encerrar_operacao'), {
      mensagem: 'o site deveria encerrar a operação no agente',
    });
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('operação no modo executar: dois passos com uma autorização só', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Apagar segredo.txt e criar nota.txt',
          passos: [
            { ferramenta: 'apagar_arquivo', caminho: 'segredo.txt' },
            { ferramenta: 'escrever_arquivo', caminho: 'nota.txt' },
          ],
        },
        { id: 'c_plano' },
      );
    }
    const feitos = contarToolsDepoisDaNota(msgs, /AUTORIZOU a operação/);
    if (ultima.role === 'user' || ultima.role === 'tool') {
      if (feitos === 0) return ferramenta('apagar_arquivo', { caminho: 'segredo.txt' }, { id: 'c_apagar' });
      if (feitos === 1) return ferramenta('escrever_arquivo', { caminho: 'nota.txt', conteudo: 'ok' }, { id: 'c_nota' });
      return texto('Feito e confirmado: apaguei segredo.txt e criei nota.txt.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'executar');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-EXECUTAR-OP',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague segredo.txt e crie nota.txt' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.length, 1);
    const card = r.dados.acoes[0];
    assert.equal(card.ferramenta, 'autorizar_operacao');
    assert.equal(card.argumentos.passos.length, 2);
    assert.equal(agente.comandos.length, 0);

    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.length, 1, 'não pede de novo a cada passo');
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['apagar_arquivo', 'escrever_arquivo'],
    );
    assert.ok(agente.comandos.every((c) => c.operacaoId === card.argumentos.operacaoId));
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('operação: quando o escopo muda (outro arquivo), para antes de executar e pede autorização de novo explicando o que mudou', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Criar permitido.txt',
          passos: [{ ferramenta: 'escrever_arquivo', caminho: 'permitido.txt' }],
        },
        { id: 'c_plano' },
      );
    }
    if (ultima.role === 'user' && /AUTORIZOU a mudança de escopo/.test(String(ultima.content || ''))) {
      return ferramenta('apagar_arquivo', { caminho: 'fora.txt' }, { id: 'c_fora' });
    }
    if (ultima.role === 'user' && /AUTORIZOU a operação/.test(String(ultima.content || ''))) {
      return ferramenta('escrever_arquivo', { caminho: 'permitido.txt', conteudo: 'ok' }, { id: 'c_w' });
    }
    if (ehProgresso(ultima)) {
      if (/Apagar o arquivo fora\.txt/.test(String(ultima.content || ''))) {
        return texto('Feito e confirmado: criei permitido.txt e só apaguei fora.txt depois da sua autorização.');
      }
      return ferramenta('apagar_arquivo', { caminho: 'fora.txt' }, { id: 'c_fora' });
    }
    if (ultima.role === 'tool') {
      if (/^feito: escrever_arquivo/.test(String(ultima.content || ''))) {
        return ferramenta('apagar_arquivo', { caminho: 'fora.txt' }, { id: 'c_fora' });
      }
      return texto('Feito e confirmado: criei permitido.txt e só apaguei fora.txt depois da sua autorização.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'projeto');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-ESCOPO',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie permitido.txt' });
    assert.equal(r.status, 200);
    const cardInicial = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInicial);
    assert.equal(cardInicial.ferramenta, 'autorizar_operacao');

    // Autoriza a operação: o primeiro passo executa, mas o modelo pede
    // apagar outro arquivo (fora.txt), que não estava no plano.
    r = await cliente.post(`/api/acoes/${cardInicial.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo'],
      'o passo fora do plano não pode chegar ao PC',
    );
    assert.equal(r.dados.acoes.length, 2, 'cria um novo pedido de autorização para a mudança');
    assert.equal(r.dados.acoes.find((a) => a.id === cardInicial.id).status, 'executada');
    const cardEscopo = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardEscopo);
    assert.equal(cardEscopo.ferramenta, 'ampliar_escopo');
    assert.match(cardEscopo.descricao, /mudou/);
    assert.match(cardEscopo.descricao, /fora\.txt/);
    assert.match(cardEscopo.argumentos.motivo, /fora\.txt/);
    assert.match(cardEscopo.argumentos.motivo, /não estava no plano aprovado/);
    assert.equal(cardEscopo.argumentos.passos.length, 1);
    assert.match(cardEscopo.argumentos.passos[0].descricao, /Apagar o arquivo fora\.txt no PC/);
    assert.match(r.dados.mensagens.at(-1).conteudo, /mudou de escopo|não estava no plano aprovado/i);

    // Autoriza o passo novo: aí sim o apagar executa, com o mesmo id de operação.
    r = await cliente.post(`/api/acoes/${cardEscopo.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0);
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'apagar_arquivo'],
    );
    assert.ok(agente.comandos.every((c) => c.operacaoId === cardInicial.argumentos.operacaoId));
    const autorizacoes = agente.protocolo.filter((p) => p.ferramenta === 'autorizar_operacao');
    assert.equal(autorizacoes.length, 2, 'o agente recebe o escopo ampliado');
    assert.equal(autorizacoes.at(-1).argumentos.passos.length, 2);
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('operação: recusar no começo não executa nada no PC', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      return ferramenta(
        'autorizar_operacao',
        { resumo: 'Apagar segredo.txt', passos: [{ ferramenta: 'apagar_arquivo', caminho: 'segredo.txt' }] },
        { id: 'c_plano' },
      );
    }
    return texto('Tudo bem, não executei nada.');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const { cliente, conv } = await prepararConversa(amb, 'projeto');
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-RECUSA',
      onCommand: async () => ({ ok: true, saida: 'não deveria executar' }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague segredo.txt' });
    const card = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(card);
    r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: false });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.find((a) => a.id === card.id).status, 'recusada');
    assert.equal(agente.comandos.length, 0);
    assert.equal(agente.protocolo.length, 0);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Tudo bem, não executei nada.');
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});
