import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIAS_LIBERAVEIS,
  categoriaLiberavelDoPasso,
  categoriaLiberavelDePassoDeEscopo,
} from '../src/tools.js';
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

test('classificador de liberação: apagar/instalar relativo à pasta é liberável; sistema, disco, registro e caminho absoluto não', () => {
  assert.deepEqual([...CATEGORIAS_LIBERAVEIS].sort(), ['exclusao', 'instalacao']);

  // Liberáveis: apagar arquivo relativo à pasta e instalar pacote.
  assert.equal(categoriaLiberavelDoPasso('apagar_arquivo', { caminho: 'ola.txt' }), 'exclusao');
  assert.equal(categoriaLiberavelDoPasso('apagar_arquivo', { caminho: 'sub/ola.txt' }), 'exclusao');
  assert.equal(categoriaLiberavelDoPasso('instalar_pacote', { gerenciador: 'winget', pacote: 'Git.Git' }), 'instalacao');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'del ola.txt' }), 'exclusao');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'ri ola.txt' }), 'exclusao');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'npm install typescript' }), 'instalacao');

  // Não liberáveis: caminho absoluto/fora da pasta, sistema, disco, registro,
  // desinstalar e comandos normais.
  assert.equal(categoriaLiberavelDoPasso('apagar_arquivo', { caminho: 'C:\\Windows\\System32\\x.dll' }), '');
  assert.equal(categoriaLiberavelDoPasso('apagar_arquivo', { caminho: '..\\fora.txt' }), '');
  assert.equal(categoriaLiberavelDoPasso('apagar_arquivo', { caminho: '/etc/passwd' }), '');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'del C:\\Windows\\x.txt' }), '');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'del C:\\Users\\empre\\fora.txt' }), '');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'reg add HKCU\\Software\\X /v A /d 1 /f' }), '');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'Remove-Item C:\\Windows\\x.txt' }), '');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'npm uninstall typescript' }), '');
  assert.equal(categoriaLiberavelDoPasso('executar_comando', { comando: 'echo ola' }), '');
  assert.equal(categoriaLiberavelDoPasso('melhorar_codigo', { resumo: 'x' }, 'auto_melhoria'), '');

  // Passos guardados no escopo ({ ferramenta, alvo }) usam a mesma regra.
  assert.equal(categoriaLiberavelDePassoDeEscopo({ ferramenta: 'apagar_arquivo', alvo: 'ola.txt' }), 'exclusao');
  assert.equal(categoriaLiberavelDePassoDeEscopo({ ferramenta: 'executar_comando', alvo: 'ri ola.txt' }), 'exclusao');
  assert.equal(categoriaLiberavelDePassoDeEscopo({ ferramenta: 'instalar_pacote', alvo: 'winget:Git.Git' }), 'instalacao');
  assert.equal(
    categoriaLiberavelDePassoDeEscopo({ ferramenta: 'executar_comando', alvo: 'reg add HKCU\\Software\\X /v A /d 1 /f' }),
    '',
  );
});

test('modo normal: depois do primeiro sim, apagar outro arquivo e instalar outro pacote executam sem novo card; mexer no registro continua pedindo', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');
    if (ultima.role === 'user' && !ehEvento(ultima)) {
      if (/^Apague o a\.txt/.test(conteudo)) return ferramenta('apagar_arquivo', { caminho: 'a.txt' }, { id: 'c_a' });
      if (/^Apague o b\.txt/.test(conteudo)) return ferramenta('apagar_arquivo', { caminho: 'b.txt' }, { id: 'c_b' });
      if (/^Instale o pacote X/.test(conteudo)) {
        return ferramenta('instalar_pacote', { gerenciador: 'winget', pacote: 'Pacote.X' }, { id: 'c_ix' });
      }
      if (/^Instale o pacote Y/.test(conteudo)) {
        return ferramenta('instalar_pacote', { gerenciador: 'winget', pacote: 'Pacote.Y' }, { id: 'c_iy' });
      }
      if (/^Rode o registro 1/.test(conteudo)) {
        return ferramenta('executar_comando', { comando: 'reg add HKCU\\Software\\Teste /v A /d 1 /f' }, { id: 'c_r1' });
      }
      if (/^Rode o registro 2/.test(conteudo)) {
        return ferramenta('executar_comando', { comando: 'reg add HKCU\\Software\\Teste /v B /d 2 /f' }, { id: 'c_r2' });
      }
      return texto('ok');
    }
    if (ultima.role === 'tool' || ehEvento(ultima)) return texto('Feito e confirmado: pronto. Não confirmado ou falhou: nada.');
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    const conv = (await cliente.post('/api/conversas', {})).dados.conversa.id;
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-CONVERSA-NORMAL',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    // 1) Primeiro apagar no modo normal: pede card e nada executa antes do sim.
    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague o a.txt' });
    assert.equal(r.status, 200);
    const cardApagar = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardApagar, 'o primeiro apagar no modo normal pede confirmação');
    assert.equal(cardApagar.ferramenta, 'apagar_arquivo');
    assert.equal(agente.comandos.length, 0);
    r = await cliente.post(`/api/acoes/${cardApagar.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 1);
    assert.equal(agente.comandos[0].argumentos.caminho, 'a.txt');
    assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
    assert.match(amb.fake.chamadas.at(-1).body.messages.at(-1).content, /já autorizou apagar arquivos/);

    // 2) Outro apagar na mesma conversa: segue sem card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague o b.txt' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0, 'outro apagar não pede card de novo');
    assert.equal(r.dados.acoes.length, 1, 'nenhum card novo foi criado');
    assert.equal(agente.comandos.length, 2);
    assert.equal(agente.comandos[1].argumentos.caminho, 'b.txt');

    // 3) Primeiro instalar: pede card; o segundo instalar segue sem card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Instale o pacote X' });
    const cardInstalar = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInstalar, 'o primeiro instalar pede confirmação');
    assert.equal(cardInstalar.ferramenta, 'instalar_pacote');
    assert.equal(agente.comandos.length, 2, 'nada instala antes do sim');
    r = await cliente.post(`/api/acoes/${cardInstalar.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 3);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Instale o pacote Y' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0, 'outro instalar não pede card de novo');
    assert.equal(agente.comandos.length, 4);
    assert.equal(agente.comandos[3].argumentos.pacote, 'Pacote.Y');

    // 4) Mexer no registro continua pedindo card em cada passo (não é liberado).
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Rode o registro 1' });
    const cardReg1 = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardReg1, 'comando de registro pede card');
    assert.equal(agente.comandos.length, 4, 'o comando de registro não executa antes do sim');
    r = await cliente.post(`/api/acoes/${cardReg1.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 5);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Rode o registro 2' });
    const cardReg2 = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardReg2, 'outro comando de registro volta a pedir card');
    assert.equal(cardReg2.descricao.startsWith('Alterar configuração do sistema'), true);
    assert.equal(agente.comandos.length, 5, 'o segundo comando de registro também espera o sim');
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo projeto: plano aprovado com apagar libera outro apagar na mesma conversa; registro continua pedindo card e o modo normal encerra a liberação', async () => {
  const contarToolsDepoisDaNota = (msgs, regexNota) => {
    let base = -1;
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === 'user' && regexNota.test(String(m.content || ''))) base = i;
    }
    if (base < 0) return 0;
    return msgs.slice(base + 1).filter((m) => m.role === 'tool').length;
  };
  const ultimoPedido = (msgs) => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === 'user' && !ehEvento(m) && !ehProgresso(m)) return String(m.content || '');
    }
    return '';
  };
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      if (/^Crie o plano/.test(conteudo)) {
        return ferramenta(
          'autorizar_operacao',
          {
            resumo: 'Criar nota.txt e apagar a.txt',
            passos: [
              { ferramenta: 'escrever_arquivo', caminho: 'nota.txt' },
              { ferramenta: 'apagar_arquivo', caminho: 'a.txt' },
            ],
          },
          { id: 'c_plano' },
        );
      }
      if (/^Apague b\.txt/.test(conteudo)) return ferramenta('apagar_arquivo', { caminho: 'b.txt' }, { id: 'c_b' });
      if (/^Rode o registro 2/.test(conteudo)) {
        return ferramenta('executar_comando', { comando: 'reg add HKCU\\Software\\Teste /v B /d 2 /f' }, { id: 'c_r2' });
      }
      if (/^Rode o registro 3/.test(conteudo)) {
        return ferramenta('executar_comando', { comando: 'reg add HKCU\\Software\\Teste /v C /d 3 /f' }, { id: 'c_r3' });
      }
      if (/^Apague c\.txt/.test(conteudo)) return ferramenta('apagar_arquivo', { caminho: 'c.txt' }, { id: 'c_c' });
      return texto('ok');
    }
    if (ehEvento(ultima) && /AUTORIZOU a operação/.test(conteudo)) {
      return ferramenta('escrever_arquivo', { caminho: 'nota.txt', conteudo: 'ok' }, { id: 'c_w' });
    }
    if (ehEvento(ultima) && /AUTORIZOU a mudança de escopo/.test(conteudo)) {
      return ferramenta('executar_comando', { comando: 'reg add HKCU\\Software\\Teste /v B /d 2 /f' }, { id: 'c_r2_ok' });
    }
    if (ultima.role === 'tool' || ehProgresso(ultima) || ehEvento(ultima)) {
      const pedido = ultimoPedido(msgs);
      if (/^Crie o plano/.test(pedido)) {
        if (contarToolsDepoisDaNota(msgs, /AUTORIZOU a operação/) === 1) {
          return ferramenta('apagar_arquivo', { caminho: 'a.txt' }, { id: 'c_a' });
        }
        return texto('Feito e confirmado: criei nota.txt e apaguei a.txt. Não confirmado ou falhou: nada.');
      }
      return texto('Feito e confirmado: pronto. Não confirmado ou falhou: nada.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    const conv = (await cliente.post('/api/conversas', {})).dados.conversa.id;
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-CONVERSA-PROJETO',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    // 1) Um card só no começo cobre escrever + apagar o a.txt.
    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie o plano e execute' });
    assert.equal(r.status, 200);
    const cardInicial = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInicial);
    assert.equal(cardInicial.ferramenta, 'autorizar_operacao');
    assert.match(cardInicial.descricao, /outros passos do mesmo tipo nesta conversa \(apagar arquivos\)/);
    const operacaoId = cardInicial.argumentos.operacaoId;
    assert.equal(agente.comandos.length, 0, 'nada executa antes do sim');
    r = await cliente.post(`/api/acoes/${cardInicial.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.deepEqual(
      agente.comandos.map((c) => `${c.ferramenta}:${c.argumentos.caminho}`),
      ['escrever_arquivo:nota.txt', 'apagar_arquivo:a.txt'],
    );
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0);
    assert.match(amb.fake.chamadas.at(-1).body.messages[0].content, /Já liberados nesta conversa: apagar arquivos/);

    // 2) Apagar outro arquivo (b.txt) na mesma conversa: sem card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague b.txt' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0, 'apagar liberado não pede card de novo');
    assert.equal(r.dados.acoes.length, 1, 'nenhum card novo');
    const bCmd = agente.comandos.find((c) => c.argumentos?.caminho === 'b.txt');
    assert.ok(bCmd, 'b.txt foi apagado');
    assert.equal(bCmd.operacaoId, operacaoId, 'o passo liberado usa a mesma operação aprovada');

    // 3) Comando de registro fora do plano: pede card de escopo.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Rode o registro 2' });
    const cardReg = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardReg, 'mexer no registro continua pedindo card');
    assert.equal(cardReg.ferramenta, 'ampliar_escopo');
    assert.equal(agente.comandos.filter((c) => /reg add/.test(String(c.argumentos?.comando || ''))).length, 0);
    r = await cliente.post(`/api/acoes/${cardReg.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.filter((c) => /reg add/.test(String(c.argumentos?.comando || ''))).length, 1);

    // 4) Outro comando de registro: volta a pedir card (sistema não é liberado por conversa).
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Rode o registro 3' });
    const cardReg3 = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardReg3, 'outro comando de registro pede card de novo');
    assert.equal(cardReg3.ferramenta, 'ampliar_escopo');
    assert.equal(agente.comandos.filter((c) => /\/v C\b/.test(String(c.argumentos?.comando || ''))).length, 0);
    r = await cliente.post(`/api/acoes/${cardReg3.id}/decidir`, { aprovar: false });
    assert.equal(r.status, 200);

    // 5) Voltar ao modo normal encerra a liberação: apagar volta a pedir card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo normal' });
    assert.equal(r.status, 200);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague c.txt' });
    assert.equal(r.status, 200);
    const cardC = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardC, 'depois do modo normal, apagar pede card de novo');
    assert.equal(cardC.ferramenta, 'apagar_arquivo');
    assert.equal(agente.comandos.filter((c) => c.argumentos?.caminho === 'c.txt').length, 0, 'nada apaga antes do sim');
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});

test('modo projeto: apagar fora do plano pede card uma vez; depois do sim, outro apagar na mesma conversa segue sem card', async () => {
  const handler = (body) => {
    const msgs = body.messages;
    const ultima = msgs[msgs.length - 1];
    const conteudo = String(ultima.content || '');
    if (ultima.role === 'user' && !ehEvento(ultima) && !ehProgresso(ultima)) {
      if (/^Crie a pasta base/.test(conteudo)) {
        return ferramenta(
          'autorizar_operacao',
          { resumo: 'Listar a pasta', passos: [{ ferramenta: 'listar_arquivos', caminho: '.' }] },
          { id: 'c_plano' },
        );
      }
      if (/^Apague o primeiro\.txt/.test(conteudo)) {
        return ferramenta('executar_comando', { comando: 'ri primeiro.txt' }, { id: 'c_ap1' });
      }
      if (/^Apague o segundo\.txt/.test(conteudo)) {
        return ferramenta('executar_comando', { comando: 'ri segundo.txt' }, { id: 'c_ap2' });
      }
      return texto('ok');
    }
    if (ehEvento(ultima) && /AUTORIZOU a operação/.test(conteudo)) {
      return ferramenta('listar_arquivos', { caminho: '.' }, { id: 'c_listar' });
    }
    if (ehEvento(ultima) && /AUTORIZOU a mudança de escopo/.test(conteudo)) {
      return ferramenta('executar_comando', { comando: 'ri primeiro.txt' }, { id: 'c_ap1_ok' });
    }
    if (ultima.role === 'tool' || ehProgresso(ultima) || ehEvento(ultima)) {
      return texto('Feito e confirmado: pronto. Não confirmado ou falhou: nada.');
    }
    return texto('ok');
  };
  const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
  let agente = null;
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    const conv = (await cliente.post('/api/conversas', {})).dados.conversa.id;
    await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });
    agente = iniciarAgenteSimulado(amb.base, TOKEN_AGENTE_TESTE, {
      hostname: 'PC-CONVERSA-ESCOPO',
      onCommand: async (cmd) => ({ ok: true, saida: `feito: ${cmd.ferramenta}` }),
    });
    await esperar(() => agenteOnline(cliente));

    let r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie a pasta base' });
    const cardInicial = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardInicial);
    r = await cliente.post(`/api/acoes/${cardInicial.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(agente.comandos.length, 1);

    // Primeiro apagar fora do plano (sem apagar no plano aprovado): pede card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague o primeiro.txt' });
    const cardApagar = r.dados.acoes.find((a) => a.status === 'pendente');
    assert.ok(cardApagar, 'primeiro apagar fora do plano pede card');
    assert.equal(cardApagar.ferramenta, 'ampliar_escopo');
    assert.match(cardApagar.descricao, /outros passos do mesmo tipo nesta conversa \(apagar arquivos\)/);
    assert.equal(agente.comandos.length, 1, 'nada apaga antes do sim');

    // Aprovar o card libera "apagar arquivos" para o resto da conversa.
    r = await cliente.post(`/api/acoes/${cardApagar.id}/decidir`, { aprovar: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0);
    assert.equal(agente.comandos.length, 2);
    assert.equal(agente.comandos[1].argumentos.comando, 'ri primeiro.txt');

    // Segundo apagar na mesma conversa (outro arquivo): sem card.
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Apague o segundo.txt' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.acoes.filter((a) => a.status === 'pendente').length, 0, 'segundo apagar segue sem card');
    assert.equal(r.dados.acoes.length, 2, 'nenhum card novo foi criado');
    assert.equal(agente.comandos.length, 3);
    assert.equal(agente.comandos[2].argumentos.comando, 'ri segundo.txt');
    assert.equal(agente.comandos[2].operacaoId, cardInicial.argumentos.operacaoId);
  } finally {
    if (agente) await agente.parar();
    await amb.fechar();
  }
});
