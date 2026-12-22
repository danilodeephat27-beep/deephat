// Teste ponta a ponta da autorização por operação com o agente real (Go).
// Uso: DEEPHAT_AGENT_BIN=agent/bin/deephat-linux node tests/e2e-operacao-agente-real.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  SENHA_TESTE,
  TOKEN_AGENTE_TESTE,
  agenteOnline,
  criarAmbiente,
  criarCliente,
  esperar,
  ferramenta,
  texto,
} from './helpers.js';

const binario = process.env.DEEPHAT_AGENT_BIN || 'agent/bin/deephat-linux';

const handler = (body) => {
  const msgs = body.messages;
  const ultima = msgs[msgs.length - 1];
  const conteudo = String(ultima.content || '');
  const ehEvento = ultima.role === 'user' && /^\[Evento interno/.test(conteudo);
  const ehProgresso = ultima.role === 'user' && /Progresso do modo projeto/.test(conteudo);
  if (ultima.role === 'user' && !ehEvento && !ehProgresso) {
    return ferramenta(
      'autorizar_operacao',
      {
        resumo: 'Criar, ler e apagar op.txt',
        passos: [
          { ferramenta: 'escrever_arquivo', caminho: 'op.txt' },
          { ferramenta: 'ler_arquivo', caminho: 'op.txt' },
          { ferramenta: 'apagar_arquivo', caminho: 'op.txt' },
        ],
      },
      { id: 'c_plano' },
    );
  }
  let base = -1;
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role === 'user' && /AUTORIZOU a operação/.test(String(msgs[i].content || ''))) base = i;
  }
  const feitos = base >= 0 ? msgs.slice(base + 1).filter((m) => m.role === 'tool').length : 0;
  if (feitos === 0) return ferramenta('escrever_arquivo', { caminho: 'op.txt', conteudo: 'oi\n' }, { id: 'c_w' });
  if (feitos === 1) return ferramenta('ler_arquivo', { caminho: 'op.txt' }, { id: 'c_r' });
  if (feitos === 2) return ferramenta('apagar_arquivo', { caminho: 'op.txt' }, { id: 'c_d' });
  return texto('Feito e confirmado: criei, li e apaguei op.txt. Não confirmado ou falhou: nada.');
};

const amb = await criarAmbiente({ handler, env: { SUMMARY_EVERY: '1000' } });
let processo = null;
try {
  const cliente = criarCliente(amb.base);
  let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
  assert.equal(r.status, 200);

  const workspace = join(amb.dir, 'workspace');
  await mkdir(workspace, { recursive: true });
  const configPath = join(amb.dir, 'config.json');
  await writeFile(
    configPath,
    JSON.stringify({
      servidorUrl: amb.base,
      token: TOKEN_AGENTE_TESTE,
      agentId: 'agente-operacao-linux',
      pastaTrabalho: workspace,
      nome: 'PC-OPERACAO-REAL',
      arquivoLog: join(amb.dir, 'agent.log'),
      tempoLimiteComandoSegundos: 20,
    }),
  );
  processo = spawn(binario, ['-config', configPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let logProcesso = '';
  processo.stdout.on('data', (d) => (logProcesso += d));
  processo.stderr.on('data', (d) => (logProcesso += d));

  await esperar(() => agenteOnline(cliente), { tentativas: 200, intervalo: 50, mensagem: 'agente real não conectou' });
  r = await cliente.post('/api/conversas', {});
  const conv = r.dados.conversa.id;
  await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'modo projeto' });

  r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie, leia e apague op.txt' });
  assert.equal(r.status, 200);
  assert.equal(r.dados.acoes.length, 1, 'um único card de operação');
  const card = r.dados.acoes[0];
  assert.equal(card.ferramenta, 'autorizar_operacao');
  assert.equal(card.status, 'pendente');
  await assert.rejects(access(join(workspace, 'op.txt')), 'nada foi executado antes do sim');

  r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
  assert.equal(r.status, 200);
  assert.equal(r.dados.acoes.length, 1, 'uma autorização executou os três passos');
  assert.equal(r.dados.acoes[0].status, 'executada');
  const ultima = r.dados.mensagens.at(-1);
  assert.match(ultima.conteudo, /Feito e confirmado/);
  assert.match(ultima.resumo, /Apagar o arquivo op\.txt no PC/);
  await assert.rejects(access(join(workspace, 'op.txt')), 'o apagar dentro do escopo executou de verdade');

  const log = await readFile(join(amb.dir, 'agent.log'), 'utf8');
  assert.match(log, /ferramenta=autorizar_operacao/);
  assert.match(log, /ferramenta=escrever_arquivo/);
  assert.match(log, /ferramenta=ler_arquivo/);
  assert.match(log, /ferramenta=apagar_arquivo/);

  console.log('E2E da operação com agente real: OK');
} catch (erro) {
  console.error('E2E da operação FALHOU:', erro);
  if (processo) console.error('exitCode=', processo.exitCode);
  process.exitCode = 1;
} finally {
  if (processo && processo.exitCode === null) {
    processo.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try {
          processo.kill('SIGKILL');
        } catch {}
        resolve();
      }, 3000);
      processo.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
  await amb.fechar();
  await rm(amb.dir, { recursive: true, force: true });
}
