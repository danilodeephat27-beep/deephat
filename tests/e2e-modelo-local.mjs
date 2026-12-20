// Teste ponta a ponta do DeepHat-V1-7B no PC com o agente real (binário Go)
// e um llama-server falso (OpenAI compatível):
//   servidor DeepHat real + agente/bin/deephat-linux + llama-server falso
// Prova o fluxo chat_local, o status modeloLocal no poll e o descarregamento
// quando ocioso. Não baixa o modelo real (4,7 GB) nem precisa de GPU.
//
// Uso: node tests/e2e-modelo-local.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOTIVO_PC_OFFLINE, PRESET_DEEPHAT_LOCAL, PRESET_QWEN } from '../src/config.js';
import {
  SENHA_TESTE,
  TOKEN_AGENTE_TESTE,
  agenteOnline,
  criarAmbiente,
  criarCliente,
  esperar,
  texto,
} from './helpers.js';

const AQUI = fileURLToPath(import.meta.url);

function rodarLlamaFalso() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--port');
  const porta = i >= 0 ? Number(args[i + 1]) : 0;
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'deephat-v1-7b' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let bruto = '';
      for await (const parte of req) bruto += parte;
      const body = JSON.parse(bruto);
      const ultima = body.messages?.[body.messages.length - 1];
      const conteudo = typeof ultima?.content === 'string' ? ultima.content : JSON.stringify(ultima?.content ?? '');
      const nomes = (body.tools || []).map((t) => t.function?.name).join(',');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'fake-llama',
          model: body.model || 'deephat-v1-7b',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: `Resposta do llama.cpp falso para: ${conteudo} (ferramentas: ${nomes || 'nenhuma'})`,
              },
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'rota não encontrada no llama falso' } }));
  });
  server.listen(porta, '127.0.0.1', () => {
    // O agente controla o processo; fica vivo até ser encerrado.
  });
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}

async function principal() {
  const dir = await mkdtemp(path.join(tmpdir(), 'deephat-e2e-local-'));
  const binarioAgente = path.resolve('agent/bin/deephat-linux');
  const modeloFalso = path.join(dir, 'deephat-v1-7b-Q4_K_M.gguf');
  await writeFile(modeloFalso, 'modelo-falso-para-e2e');
  const scriptLlama = path.join(dir, 'llama-server');
  await writeFile(
    scriptLlama,
    `#!/bin/sh\nFAKE_LLAMA=1 exec ${JSON.stringify(process.execPath)} ${JSON.stringify(AQUI)} "$@"\n`,
  );
  await chmod(scriptLlama, 0o755);
  const workspace = path.join(dir, 'workspace');
  const configPath = path.join(dir, 'config.json');
  await writeFile(
    configPath,
    JSON.stringify({
      servidorUrl: '',
      token: TOKEN_AGENTE_TESTE,
      agentId: 'agente-real-e2e',
      pastaTrabalho: workspace,
      nome: 'PC-E2E',
      arquivoLog: path.join(dir, 'agent.log'),
      tempoLimiteComandoSegundos: 120,
    }),
  );

  let agente = null;
  const amb = await criarAmbiente({
    handler: () => texto('Resposta do Qwen4 na nuvem.'),
    env: {
      SUMMARY_EVERY: '1000',
      LLM_PROVIDER: 'custom',
      LLM_MODEL: 'qwen/qwen4-35b-a3b-uncensored',
      LLM_API_KEY: 'chave-inferway-secreta',
    },
  });
  try {
    const config = JSON.parse(await (await import('node:fs/promises')).readFile(configPath, 'utf8'));
    config.servidorUrl = amb.base;
    await writeFile(configPath, JSON.stringify(config));

    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    if (r.status !== 200) throw new Error(`login falhou: ${r.status} ${JSON.stringify(r.dados)}`);
    if (r.dados.llm.presetAtivo.id !== PRESET_QWEN) throw new Error('o padrão deveria ser o Qwen4');
    let estado = (await cliente.get('/api/estado')).dados;
    const opcaoOffline = estado.llm.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL);
    if (opcaoOffline.disponivel !== false || opcaoOffline.motivo !== MOTIVO_PC_OFFLINE) {
      throw new Error(`opção local deveria estar desativada sem agente: ${JSON.stringify(opcaoOffline)}`);
    }

    agente = spawn(binarioAgente, ['-config', configPath], {
      env: {
        ...process.env,
        DEEPHAT_LOCAL_MODEL_PATH: modeloFalso,
        DEEPHAT_LOCAL_LLAMA_SERVER: scriptLlama,
        DEEPHAT_LOCAL_MODEL_DIR: path.join(dir, 'modelos'),
        DEEPHAT_LOCAL_IDLE_SECONDS: '2',
        DEEPHAT_LOCAL_START_TIMEOUT_SECONDS: '20',
        DEEPHAT_LOCAL_CONTEXT: '4096',
        DEEPHAT_LOG_STDERR: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saidaAgente = '';
    agente.stdout.on('data', (d) => (saidaAgente += d));
    agente.stderr.on('data', (d) => (saidaAgente += d));
    let saiu = false;
    agente.on('exit', () => (saiu = true));

    await esperar(() => agenteOnline(cliente), { tentativas: 200, intervalo: 50, mensagem: 'agente real não ficou online' });
    await esperar(async () => {
      const dados = (await cliente.get('/api/estado')).dados;
      return dados.llm.localPc.online === true && dados.llm.localPc.baixado === true;
    });
    estado = (await cliente.get('/api/estado')).dados;
    console.log('1. Agente real online; status do modelo local:', JSON.stringify(estado.llm.localPc));

    r = await cliente.post('/api/modelo', { id: PRESET_DEEPHAT_LOCAL });
    if (r.status !== 200) throw new Error(`não ativou o modelo local: ${r.status} ${JSON.stringify(r.dados)}`);
    console.log('2. DeepHat-V1-7B ativado:', r.dados.llm.presetAtivo.nome);

    const conv = (await cliente.post('/api/conversas', {})).dados.conversa.id;
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Oi pelo agente real' });
    if (r.status !== 200) throw new Error(`chat local falhou: ${r.status} ${JSON.stringify(r.dados)}`);
    const resposta = r.dados.mensagens.at(-1);
    const esperada = 'Resposta do llama.cpp falso para: Oi pelo agente real (ferramentas: pesquisar_web)';
    if (resposta.conteudo !== esperada) {
      throw new Error(`resposta local inesperada: ${JSON.stringify(resposta.conteudo)}`);
    }
    if (amb.fake.chamadas.length !== 0) throw new Error('a nuvem foi chamada mesmo com o modelo local respondendo');
    estado = (await cliente.get('/api/estado')).dados;
    console.log('3. Resposta pelo PC:', JSON.stringify(resposta.conteudo));
    console.log('   Status durante/depois do pedido:', JSON.stringify(estado.llm.localPc));

    // Sem pedidos, o agente real descarrega o llama-server (idle de 2 s no teste).
    await esperar(
      async () => {
        const dados = (await cliente.get('/api/estado')).dados;
        return dados.llm.localPc.estado === 'ocioso' && dados.llm.localPc.pronto === false;
      },
      { tentativas: 200, intervalo: 100, mensagem: 'o agente real não descarregou o modelo ocioso' },
    );
    console.log('4. Modelo descarregado quando ocioso:', JSON.stringify((await cliente.get('/api/estado')).dados.llm.localPc));

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Voltou do ocioso' });
    if (r.status !== 200) throw new Error(`segundo chat local falhou: ${r.status} ${JSON.stringify(r.dados)}`);
    const resposta2 = r.dados.mensagens.at(-1).conteudo;
    if (resposta2 !== 'Resposta do llama.cpp falso para: Voltou do ocioso (ferramentas: pesquisar_web)') {
      throw new Error(`segunda resposta local inesperada: ${JSON.stringify(resposta2)}`);
    }
    console.log('5. Recarregou e respondeu de novo:', JSON.stringify(resposta2));

    // Encerra o agente com SIGTERM: ele avisa o servidor e o site mostra offline.
    agente.kill('SIGTERM');
    await esperar(() => saiu, { tentativas: 120, intervalo: 50, mensagem: 'o agente real não encerrou com SIGTERM' });
    await esperar(async () => (await cliente.get('/api/estado')).dados.agente.online === false, {
      mensagem: 'o agente real não avisou a desconexão ao encerrar',
    });
    estado = (await cliente.get('/api/estado')).dados;
    if (estado.llm.localPc.online !== false) throw new Error('status local deveria ficar offline');
    if (estado.llm.presets.find((p) => p.id === PRESET_DEEPHAT_LOCAL).motivo !== MOTIVO_PC_OFFLINE) {
      throw new Error('opção local deveria ficar desativada com o aviso do PC ligado');
    }
    console.log('6. Agente encerrado avisou o servidor; opção local voltou a ficar desativada.');
    console.log('E2E_MODELO_LOCAL_OK');
  } catch (erro) {
    if (agente && !agente.killed) agente.kill('SIGKILL');
    console.error('E2E falhou:', erro?.stack || erro);
    process.exitCode = 1;
  } finally {
    if (agente) agente.kill('SIGKILL');
    await amb.fechar();
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.env.FAKE_LLAMA === '1') rodarLlamaFalso();
else await principal();
