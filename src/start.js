import { carregarConfig, carregarEnv } from './config.js';
import { criarServidor } from './server.js';

carregarEnv();

let config;
try {
  config = carregarConfig(process.env);
} catch (erro) {
  console.error(`[DeepHat] Configuração inválida: ${erro.message}`);
  process.exit(1);
}

let app;
try {
  app = await criarServidor(config);
} catch (erro) {
  console.error(`[DeepHat] Falha ao iniciar: ${erro?.stack || erro}`);
  process.exit(1);
}

app.server.listen(config.port, config.host, () => {
  console.log(`[DeepHat] v${'1.0.0'} online em http://localhost:${config.port}`);
  console.log(`[DeepHat] Banco: ${app.store.backend}`);
  console.log(`[DeepHat] Modelo: ${config.llm.provedorNome} / ${config.llm.modelo}`);
  if (config.llm.modoSimulado) {
    console.log('[DeepHat] AVISO: LLM_PROVIDER=mock. Modo demonstração, sem modelo de IA real.');
  } else if (!config.llm.configurado) {
    console.log('[DeepHat] AVISO: modelo sem chave configurada. O chat responde com erro até definir LLM_API_KEY.');
  }
  if (process.env.RENDER && !config.dbUrl) {
    console.log('[DeepHat] AVISO: no Render sem TURSO_DATABASE_URL, o banco local é apagado quando o serviço dorme ou é reimplantado. Configure o Turso para memória permanente.');
  }
});

let encerrando = false;
async function encerrar(sinal) {
  if (encerrando) return;
  encerrando = true;
  console.log(`[DeepHat] Recebido ${sinal}. Encerrando...`);
  try {
    await app.fechar();
  } catch (erro) {
    console.error(`[DeepHat] Erro ao encerrar: ${erro?.message || erro}`);
  }
  process.exit(0);
}

process.on('SIGINT', () => encerrar('SIGINT'));
process.on('SIGTERM', () => encerrar('SIGTERM'));
