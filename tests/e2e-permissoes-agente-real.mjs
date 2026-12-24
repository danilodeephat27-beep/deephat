// Teste ponta a ponta do escopo ampliado com o agente real (Go 1.4.0):
// depois de um único "sim", passos novos e seguros dentro da pasta de trabalho
// executam sem novo card e o agente real recebe o escopo ampliado.
// Uso: DEEPHAT_AGENT_BIN=agent/bin/deephat-linux node tests/e2e-permissoes-agente-real.mjs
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

function contarToolsDepoisDaNota(msgs, regexNota) {
  let base = -1;
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role === 'user' && regexNota.test(String(msgs[i].content || ''))) base = i;
  }
  return base >= 0 ? msgs.slice(base + 1).filter((m) => m.role === 'tool').length : 0;
}

const handler = (body) => {
  const msgs = body.messages;
  const ultima = msgs[msgs.length - 1];
  const conteudo = String(ultima.content || '');
  const ehEvento = ultima.role === 'user' && /^\[Evento interno/.test(conteudo);
  const ehProgresso = ultima.role === 'user' && /Progresso do modo projeto/.test(conteudo);
  if (ultima.role === 'user' && !ehEvento && !ehProgresso) {
    return ferramenta(
      'autorizar_operacao',
      { resumo: 'Criar plano.txt', passos: [{ ferramenta: 'escrever_arquivo', caminho: 'plano.txt' }] },
      { id: 'c_plano' },
    );
  }
  const feitos = contarToolsDepoisDaNota(msgs, /AUTORIZOU a operação/);
  if (ultima.role === 'tool' || ehEvento || ehProgresso) {
    if (feitos === 0) return ferramenta('escrever_arquivo', { caminho: 'plano.txt', conteudo: 'plano\n' }, { id: 'c_0' });
    if (feitos === 1) return ferramenta('escrever_arquivo', { caminho: 'novo.txt', conteudo: 'novo\n' }, { id: 'c_1' });
    if (feitos === 2) return ferramenta('executar_comando', { comando: 'echo ola' }, { id: 'c_2' });
    if (feitos === 3) return ferramenta('ler_arquivo', { caminho: 'novo.txt' }, { id: 'c_3' });
    return texto('Feito e confirmado: criei plano.txt, criei novo.txt, rodei echo ola e li novo.txt. Não confirmado ou falhou: nada.');
  }
  return texto('ok');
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
      agentId: 'agente-permissoes-linux',
      pastaTrabalho: workspace,
      nome: 'PC-PERMISSOES-REAL',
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

  r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Crie plano.txt e depois continue a tarefa na pasta' });
  assert.equal(r.status, 200);
  assert.equal(r.dados.acoes.length, 1, 'um único card de operação no começo');
  const card = r.dados.acoes[0];
  assert.equal(card.ferramenta, 'autorizar_operacao');
  await assert.rejects(access(join(workspace, 'plano.txt')), 'nada foi executado antes do sim');

  r = await cliente.post(`/api/acoes/${card.id}/decidir`, { aprovar: true });
  assert.equal(r.status, 200);
  assert.equal(r.dados.acoes.length, 1, 'nenhum card novo para passos seguros dentro da pasta');
  assert.equal(r.dados.acoes[0].status, 'executada');
  assert.match(r.dados.mensagens.at(-1).conteudo, /Feito e confirmado/);
  assert.equal(await readFile(join(workspace, 'plano.txt'), 'utf8'), 'plano\n');
  assert.equal(await readFile(join(workspace, 'novo.txt'), 'utf8'), 'novo\n');

  const log = await readFile(join(amb.dir, 'agent.log'), 'utf8');
  assert.match(log, /ferramenta=autorizar_operacao/);
  assert.match(log, /ferramenta=escrever_arquivo/);
  assert.match(log, /ferramenta=executar_comando/);
  assert.match(log, /ferramenta=ler_arquivo/);

  console.log('E2E de permissões com agente real: OK');
  void logProcesso;
} catch (erro) {
  console.error('E2E de permissões FALHOU:', erro);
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
