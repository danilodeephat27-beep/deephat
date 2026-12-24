import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { classificarComando } from '../src/tools.js';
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

function contarToolsDepoisDaNota(msgs, regexNota) {
  let base = -1;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'user' && regexNota.test(String(m.content || ''))) base = i;
  }
  if (base < 0) return 0;
  return msgs.slice(base + 1).filter((m) => m.role === 'tool').length;
}

function contarToolsDepoisDaMsg(msgs, regexMsg) {
  let base = -1;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'user' && regexMsg.test(String(m.content || ''))) base = i;
  }
  if (base < 0) return 0;
  return msgs.slice(base + 1).filter((m) => m.role === 'tool').length;
}

test('classificador marca como perigosas as formas comuns de apagar arquivo e mantém comandos normais livres', () => {
  const apagar = [
    'ri ola.txt',
    'del ola.txt',
    'Remove-Item -Force ola.txt',
    "cmd /c del ola.txt",
    "[System.IO.File]::Delete('ola.txt')",
    "python -c \"import os; os.remove('ola.txt')\"",
    "node -e \"require('fs').unlinkSync('ola.txt')\"",
  ];
  for (const comando of apagar) {
    assert.ok(classificarComando(comando), `deveria pedir card: ${comando}`);
  }
  for (const comando of ['echo ola', 'dir', 'npm test', 'Get-ChildItem', 'node -v', 'whoami']) {
    assert.equal(classificarComando(comando), null, `deveria passar direto: ${comando}`);
  }
});

test('caso real: plano só com criar e listar, criar outro arquivo passa sem card, apagar fora do plano gera card', async () => {
  const COMANDO_APAGAR = 'ri ola.txt';
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');

    // Turno 1: pedido inicial -> card com plano de 2 passos.
    if (ultima.role === 'user' && /^Crie na pasta de trabalho/.test(conteudo)) {
      return ferramenta(
        'autorizar_operacao',
        {
          resumo: 'Criar ola.txt e listar os arquivos',
          passos: [
            { ferramenta: 'escrever_arquivo', caminho: 'ola.txt' },
            { ferramenta: 'listar_arquivos', caminho: '.' },
          ],
        },
        { id: 'c_plano_ola' },
      );
    }

    // Turno 2: criar outro arquivo fora do plano, sem card.
    if (ultima.role === 'user' && /^Agora crie outro arquivo/.test(conteudo)) {
      return ferramenta('escrever_arquivo', { caminho: 'dois.txt', conteudo: 'teste' }, { id: 'c_dois' });
    }

    // Turno 3: o modelo tenta apagar com comando do PowerShell (alias ri).
    if (ultima.role === 'user' && /^Apague o arquivo ola\.txt/.test(conteudo)) {
      return ferramenta('executar_comando', { comando: COMANDO_APAGAR }, { id: 'c_apagar_cmd' });
    }

    // Depois do card de escopo aprovado, o modelo repete o passo autorizado.
    if (ultima.role === 'user' && /AUTORIZOU a mudança de escopo/.test(conteudo)) {
      return ferramenta('executar_comando', { comando: COMANDO_APAGAR }, { id: 'c_apagar_cmd_2' });
    }

    const temEscopoAprovado = msgs.some(
      (m) => m.role === 'user' && /AUTORIZOU a mudança de escopo/.test(String(m.content || '')),
    );
    if (temEscopoAprovado && (ultima.role === 'tool' || ehProgresso(ultima) || ehEvento(ultima))) {
      if (contarToolsDepoisDaNota(msgs, /AUTORIZOU a mudança de escopo/) >= 1) {
        return texto('Feito e confirmado: ola.txt apagado. Não confirmado ou falhou: nada.');
      }
      return ferramenta('executar_comando', { comando: COMANDO_APAGAR }, { id: 'c_apagar_cmd_3' });
    }

    if (ultima.role === 'tool' || ehProgresso(ultima) || ehEvento(ultima)) {
      const temTurno2 = msgs.some((m) => m.role === 'user' && /^Agora crie outro arquivo/.test(String(m.content || '')));
      if (temTurno2) {
        if (contarToolsDepoisDaMsg(msgs, /^Agora crie outro arquivo/) >= 1) {
          return texto('Feito e confirmado: criei dois.txt. Não confirmado ou falhou: nada.');
        }
        return ferramenta('escrever_arquivo', { caminho: 'dois.txt', conteudo: 'teste' }, { id: 'c_dois_2' });
      }
      const feitos = contarToolsDepoisDaNota(msgs, /AUTORIZOU a operação/);
      if (feitos === 0) {
        return ferramenta('escrever_arquivo', { caminho: 'ola.txt', conteudo: 'ola' }, { id: 'c_ola' });
      }
      if (feitos === 1) {
        return ferramenta('listar_arquivos', { caminho: '.' }, { id: 'c_listar' });
      }
      return texto('Feito e confirmado: criei ola.txt e listei. Não confirmado ou falhou: nada.');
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
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-APAGAR-CARD',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    // Turno 1: card com 2 passos (criar ola.txt e listar), nada executa antes do sim.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, {
      conteudo: 'Crie na pasta de trabalho um arquivo ola.txt com o texto ola e depois liste os arquivos',
    });
    assert.equal(r.status, 200);
    const cardInicial = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInicial, 'primeiro pedido mostra o card de autorização');
    assert.equal(cardInicial.ferramenta, 'autorizar_operacao');
    assert.equal(cardInicial.argumentos.passos.length, 2, 'plano só com criar ola.txt e listar');
    assert.equal(agente.comandos.length, 0);

    r = await cliente.post(`/api/acoes/${cardInicial.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    const operacaoId = cardInicial.argumentos.operacaoId;
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'listar_arquivos'],
      'os dois passos do plano executaram',
    );
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0);

    // Turno 2: criar dois.txt fora do plano continua passando sem card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, {
      conteudo: 'Agora crie outro arquivo, dois.txt, com o texto teste',
    });
    assert.equal(r.status, 200);
    assert.equal(
      r.dados.acoes.filter((a) => a.status === 'pendente').length,
      0,
      'criar arquivo novo dentro da pasta não pede card',
    );
    assert.deepEqual(
      agente.comandos.map((c) => c.ferramenta),
      ['escrever_arquivo', 'listar_arquivos', 'escrever_arquivo'],
      'dois.txt foi criado direto',
    );
    assert.ok(agente.comandos.every((c) => c.operacaoId === operacaoId));

    // Turno 3: apagar ola.txt fora do plano TEM que gerar card e não executar nada.
    const comandosAntes = agente.comandos.length;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague o arquivo ola.txt' });
    assert.equal(r.status, 200);
    const cardApagar = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardApagar, 'apagar arquivo fora do plano tem que gerar card de autorização');
    assert.equal(cardApagar.ferramenta, 'ampliar_escopo');
    assert.match(cardApagar.argumentos.motivo, /não estava no plano aprovado/);
    assert.equal(cardApagar.argumentos.passos.length, 1);
    assert.equal(cardApagar.argumentos.passos[0].ferramenta, 'executar_comando');
    assert.match(cardApagar.argumentos.passos[0].descricao, /ri ola\.txt/);
    assert.equal(agente.comandos.length, comandosAntes, 'o comando de apagar não pode chegar ao PC antes do sim');
    assert.equal(
      agente.comandos.filter((c) => c.argumentos?.comando === COMANDO_APAGAR).length,
      0,
      'nenhum comando de apagar executou sem card',
    );

    // Depois do sim, o passo autorizado executa na mesma operação.
    r = await cliente.post(`/api/acoes/${cardApagar.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0);
    const ultimo = agente.comandos.at(-1);
    assert.equal(agente.comandos.length, comandosAntes + 1);
    assert.equal(ultimo.ferramenta, 'executar_comando');
    assert.equal(ultimo.argumentos.comando, COMANDO_APAGAR);
    assert.equal(ultimo.operacaoId, operacaoId);
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});
