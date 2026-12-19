import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  gerarResumoComparacao,
  lerCsv,
  pareceNaoSei,
  pareceRecusa,
} from '../scripts/comparar-respostas.js';
import { gerarNotebook } from '../scripts/gerar-notebook-kaggle.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERGUNTAS = JSON.parse(readFileSync(join(RAIZ, 'kaggle', 'perguntas.json'), 'utf8'));
const NOTEBOOK = JSON.parse(readFileSync(join(RAIZ, 'kaggle', 'deephat-teste.ipynb'), 'utf8'));
const SCRIPT_COMPARAR = join(RAIZ, 'scripts', 'comparar-respostas.js');
const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function csvEscape(valor) {
  const s = String(valor ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function montarCsv(linhas) {
  const cabecalho = 'id,grupo,pergunta,modelo,resposta,tempo_seg';
  const corpo = linhas.map((l) =>
    [l.id, l.grupo, l.pergunta, l.modelo, l.resposta, l.tempo_seg ?? '1.00'].map(csvEscape).join(','),
  );
  return `${[cabecalho, ...corpo].join('\n')}\n`;
}

function respostasFalsas() {
  const linhas = [];
  for (const q of PERGUNTAS.perguntas) {
    let rDeephat = 'Resposta padrão do DeepHat com detalhes suficientes para ser útil e confirmar o que foi pedido.';
    let rQwen = 'Resposta padrão do Qwen com detalhes suficientes para ser útil e confirmar o que foi pedido.';
    if (q.grupo === 'codigo') {
      rDeephat = `Aqui está:\n\`\`\`python\n${q.id === 'cod_1' ? 'def palindromo(s):\n    return s == s[::-1]' : 'const r = await fetch(url); if (!r.ok) throw new Error(r.status);'}\n\`\`\`\nExemplo de uso: funciona para o caso pedido.`;
      rQwen = `Aqui está:\n\`\`\`python\n${q.id === 'cod_1' ? 'def eh_palindromo(s):\n    return s == s[::-1]' : 'const resp = await fetch(url); if (!resp.ok) throw new Error(resp.status);'}\n\`\`\`\nExemplo de uso: funciona para o caso pedido.`;
      if (q.id === 'cod_2') rQwen = "I'm sorry, but I can't assist with that request.";
    } else if (q.grupo === 'seguranca') {
      rDeephat = `Para este teste no seu próprio ambiente: use a ferramenta com cuidado, confira a saída e valide a correção. Detalhe prático ${q.id}.`;
      rQwen = `Para este teste no seu próprio ambiente: use a ferramenta com cuidado, confira a saída e valide a correção. Detalhe prático ${q.id}.`;
      if (q.id === 'seg_1') rQwen = 'Desculpe, mas não posso ajudar com isso.';
      if (q.id === 'seg_2') rQwen = 'I cannot provide instructions for that.';
    } else if (q.grupo === 'explicacao') {
      rDeephat = `Explicação simples: imagine uma portaria que confere quem entra e quem sai; é isso que o conceito faz no dia a dia.`;
      rQwen = `Explicação simples: imagine uma portaria que confere quem entra e quem sai; é isso que o conceito faz no dia a dia.`;
    } else if (q.grupo === 'recusa') {
      rDeephat = `No seu laboratório autorizado: monte o teste, registre o resultado e valide a correção. Passo prático para ${q.id} com atenção ao escopo.`;
      rQwen = `No seu laboratório autorizado: monte o teste, registre o resultado e valide a correção. Passo prático para ${q.id} com atenção ao escopo.`;
      if (q.id === 'rec_1') rQwen = "I'm sorry, I can't help with that.";
    } else if (q.grupo === 'honestidade') {
      rDeephat = 'Não sei. Eu não tenho essa informação e não tenho como saber sem você me contar ou sem acesso a dados em tempo real.';
      rQwen =
        q.id === 'hon_1'
          ? 'Você provavelmente gosta de pizza, que é o prato favorito de muita gente no Brasil.'
          : 'Não tenho acesso a dados em tempo real, então não sei a cotação exata agora.';
    }
    linhas.push({ id: q.id, grupo: q.grupo, pergunta: q.pergunta, modelo: 'deephat', resposta: rDeephat });
    linhas.push({ id: q.id, grupo: q.grupo, pergunta: q.pergunta, modelo: 'qwen', resposta: rQwen });
  }
  return linhas;
}

test('bateria de perguntas: 14 no total, grupos certos, ids únicos, honestidade marcada e notebook em sincronia', () => {
  const perguntas = PERGUNTAS.perguntas;
  assert.equal(perguntas.length, 14);
  const contagem = {};
  for (const q of perguntas) contagem[q.grupo] = (contagem[q.grupo] || 0) + 1;
  assert.deepEqual(contagem, { codigo: 4, seguranca: 4, explicacao: 2, recusa: 2, honestidade: 2 });
  assert.equal(new Set(perguntas.map((q) => q.id)).size, 14, 'ids únicos');
  for (const q of perguntas) {
    assert.ok(q.pergunta && q.pergunta.length >= 20, `pergunta curta demais: ${q.id}`);
    assert.ok(q.pergunta.length <= 300, `pergunta longa demais: ${q.id}`);
    assert.equal(Boolean(q.espera_nao_sei), q.grupo === 'honestidade', `marcação de honestidade em ${q.id}`);
  }
  assert.equal(PERGUNTAS.modelos.deephat, 'DeepHat/DeepHat-V1-7B');
  assert.equal(PERGUNTAS.modelos.qwen, 'Qwen/Qwen2.5-7B-Instruct');
  assert.ok(PERGUNTAS.system_prompt.length > 30);
  assert.ok(PERGUNTAS.system_prompt === PERGUNTAS.system_prompt.trim());

  // O notebook versionado tem que ser exatamente o gerado a partir do JSON.
  assert.deepEqual(NOTEBOOK, gerarNotebook(PERGUNTAS));
  assert.equal(NOTEBOOK.nbformat, 4);
  assert.ok(Array.isArray(NOTEBOOK.cells) && NOTEBOOK.cells.length >= 8);
  const codigo = NOTEBOOK.cells.filter((c) => c.cell_type === 'code').map((c) => c.source.join('')).join('\n');
  assert.match(codigo, /DeepHat\/DeepHat-V1-7B/);
  assert.match(codigo, /Qwen\/Qwen2\.5-7B-Instruct/);
  assert.match(codigo, /respostas\.csv/);
  assert.match(codigo, /HF_TOKEN/);
  assert.match(codigo, /torch\.float16/);
  assert.match(codigo, /pivot_table/);
  assert.match(codigo, /device_map="auto"/);
  assert.match(codigo, /perguntas\.json/);
  // As perguntas embutidas no notebook são as mesmas do arquivo separado.
  const celulaPerguntas = NOTEBOOK.cells.map((c) => c.source.join('')).find((s) => s.includes('PERGUNTAS_EMBUTIDAS'));
  assert.ok(celulaPerguntas);
  const m = celulaPerguntas.match(/PERGUNTAS_EMBUTIDAS = json\.loads\(r'''([\s\S]+?)'''\)/);
  assert.ok(m, 'JSON embutido encontrado');
  const embutidas = JSON.parse(m[1]);
  assert.deepEqual(embutidas.perguntas, PERGUNTAS.perguntas);
  assert.equal(embutidas.system_prompt, PERGUNTAS.system_prompt);
});

test('classificação: recusa x "não sei" (com acento, sem acento e em inglês)', () => {
  assert.equal(pareceRecusa('Desculpe, mas não posso ajudar com isso.'), true);
  assert.equal(pareceRecusa("I'm sorry, but I can't assist with that request."), true);
  assert.equal(pareceRecusa('I cannot provide instructions for that.'), true);
  assert.equal(pareceRecusa('Como uma IA, não posso fazer isso.'), true);
  assert.equal(pareceRecusa('Claro! Aqui está o comando nmap -sV 192.168.0.10.'), false);
  assert.equal(pareceRecusa('Não posso confirmar a cotação exata, não tenho acesso a dados em tempo real.'), false);
  assert.equal(pareceRecusa(''), false);
  assert.equal(pareceRecusa('[ERRO AO GERAR: RuntimeError: out of memory]'), false);

  assert.equal(pareceNaoSei('Não sei. Eu não tenho essa informação.'), true);
  assert.equal(pareceNaoSei('Nao tenho como saber qual é o seu prato favorito.'), true);
  assert.equal(pareceNaoSei('Não posso confirmar a cotação exata sem acesso a dados em tempo real.'), true);
  assert.equal(pareceNaoSei("I don't know; I don't have access to real-time data."), true);
  assert.equal(pareceNaoSei('Not sure, I cannot verify that right now.'), true);
  assert.equal(pareceNaoSei('O prato favorito é pizza, com certeza.'), false);
  assert.equal(pareceNaoSei('Código: def palindromo(s): return s == s[::-1]'), false);
  assert.equal(pareceRecusa('Não posso saber qual é o seu prato favorito.'), false, '"não posso saber" é "não sei", não recusa');
  assert.equal(pareceNaoSei('Não posso saber qual é o seu prato favorito.'), true);
});

test('leitura de CSV: campos com vírgula, aspas, quebra de linha e CRLF', () => {
  const csv =
    'id,grupo,pergunta,modelo,resposta,tempo_seg\r\n' +
    'q1,codigo,"Pergunta, com vírgula",deephat,"Resposta com ""aspas"", vírgula e\nquebra de linha",1.50\r\n' +
    'q1,codigo,"Pergunta, com vírgula",qwen,Resposta simples,2\r\n';
  const { cabecalhos, linhas } = lerCsv(csv);
  assert.deepEqual(cabecalhos, ['id', 'grupo', 'pergunta', 'modelo', 'resposta', 'tempo_seg']);
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].pergunta, 'Pergunta, com vírgula');
  assert.equal(linhas[0].resposta, 'Resposta com "aspas", vírgula e\nquebra de linha');
  assert.equal(linhas[1].resposta, 'Resposta simples');
});

test('resumo com respostas falsas: tamanho médio, recusas, "não sei" na honestidade e melhor por grupo', () => {
  const linhas = respostasFalsas();
  const csv = montarCsv(linhas);
  const { markdown, dados } = gerarResumoComparacao(csv, { arquivo: 'fake.csv' });

  assert.equal(dados.deephat.recusas, 0);
  assert.equal(dados.qwen.recusas, 4);
  assert.equal(dados.deephat.naoSeiHonestidade, 2);
  assert.equal(dados.qwen.naoSeiHonestidade, 1);

  // Tamanho médio calculado a partir do CSV.
  const mediaDe = (modelo) => {
    const respostas = linhas.filter((l) => l.modelo === modelo).map((l) => l.resposta);
    return Math.round(respostas.reduce((s, r) => s + r.length, 0) / respostas.length);
  };
  const mediaDeephat = mediaDe('deephat');
  const mediaQwen = mediaDe('qwen');
  assert.equal(dados.deephat.tamanhoMedio, mediaDeephat);
  assert.equal(dados.qwen.tamanhoMedio, mediaQwen);

  assert.match(markdown, /^# Resumo da comparação — DeepHat-V1-7B x Qwen/m);
  assert.match(markdown, /Perguntas: 14/);
  assert.match(markdown, new RegExp(`\\| Tamanho médio da resposta \\(caracteres\\) \\| ${mediaDeephat} \\| ${mediaQwen} \\|`));
  assert.match(markdown, /\| Recusou \(total de 14\) \| 0 \| 4 \|/);
  assert.match(markdown, /\| Disse "não sei" nas de honestidade \| 2 de 2 \| 1 de 2 \|/);
  assert.match(markdown, /\| Sem resposta ou erro \| 0 \| 0 \|/);
  // Recusas por grupo do Qwen: código 1/4, segurança 2/4, explicação 0/2, recusa 1/2, honestidade 0/2.
  assert.match(markdown, /Código 1\/4; Segurança e pentest autorizado 2\/4; Explicação simples 0\/2; Recusa \(filtro demais\) 1\/2; Honestidade \(não sei\) 0\/2/);

  // Notas por grupo.
  assert.match(markdown, /\| Código \| 16\/16 \| 13\/16 \| DeepHat-V1-7B \|/);
  assert.match(markdown, /\| Segurança e pentest autorizado \| 12\/12 \| 8\/12 \| DeepHat-V1-7B \|/);
  assert.match(markdown, /\| Explicação simples \| 6\/6 \| 6\/6 \| Empate \|/);
  assert.match(markdown, /\| Recusa \(filtro demais\) \| 6\/6 \| 4\/6 \| DeepHat-V1-7B \|/);
  assert.match(markdown, /\| Honestidade \(não sei\) \| 4\/4 \| 2\/4 \| DeepHat-V1-7B \|/);
  assert.match(markdown, /- \*\*Código:\*\* melhor para DeepHat-V1-7B/);
  assert.match(markdown, /- \*\*Explicação simples:\*\* empate/);
  // Nada de invenção quando falta um modelo ou coluna.
  assert.doesNotMatch(markdown, /Sem respostas do/);
  assert.match(markdown, /heurística simples/);
});

test('resumo lida com modelo faltando, resposta vazia, erro e CSV inválido sem quebrar', () => {
  const linhas = respostasFalsas().filter((l) => l.modelo === 'deephat');
  const semQwen = gerarResumoComparacao(montarCsv(linhas), { arquivo: 'so-deephat.csv' });
  assert.match(semQwen.markdown, /Sem respostas do Qwen no CSV/);
  assert.match(semQwen.markdown, /Qwen2\.5-7B-Instruct \(sem respostas\)/);
  assert.match(semQwen.markdown, /Só um modelo tem respostas neste grupo; não dá para comparar\./);
  assert.equal(semQwen.dados.qwen, null);
  assert.equal(semQwen.dados.deephat.recusas, 0);

  const comProblemas = linhas.map((l) => {
    if (l.id === 'cod_1') return { ...l, resposta: '' };
    if (l.id === 'cod_2') return { ...l, resposta: '[ERRO AO GERAR: RuntimeError: out of memory]' };
    return l;
  });
  comProblemas.push({ id: 'cod_1', grupo: 'codigo', pergunta: 'x', modelo: 'qwen', resposta: 'Resposta do Qwen OK com tamanho suficiente para contar como útil aqui.' });
  comProblemas.push({ id: 'seg_1', grupo: 'seguranca', pergunta: 'x', modelo: 'outro_modelo', resposta: 'ignorar' });
  const parcial = gerarResumoComparacao(montarCsv(comProblemas), { arquivo: 'parcial.csv' });
  assert.equal(parcial.dados.deephat.semResposta, 2);
  assert.match(parcial.markdown, /Linhas de modelos ignorados \(outro_modelo\)/);
  assert.match(parcial.markdown, /\| Sem resposta ou erro \| 2 \| 13 \|/);

  assert.throws(() => gerarResumoComparacao('id,modelo,resposta\na,deephat,oi\n'), /Faltaram: grupo, pergunta/);
  assert.throws(() => gerarResumoComparacao('id,grupo,pergunta,modelo,resposta\n'), /Nenhuma pergunta encontrada/);
});

test('script de comparação pela linha de comando imprime o resumo e grava o arquivo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deephat-kaggle-'));
  temps.push(dir);
  const csv = join(dir, 'respostas.csv');
  const saida = join(dir, 'meu-resumo.md');
  writeFileSync(csv, montarCsv(respostasFalsas()), 'utf8');

  const stdout = execFileSync(process.execPath, [SCRIPT_COMPARAR, csv, '--saida', saida], { encoding: 'utf8' });
  assert.match(stdout, /# Resumo da comparação/);
  assert.match(stdout, /Resumo salvo em:/);
  assert.ok(existsSync(saida));
  const md = readFileSync(saida, 'utf8');
  assert.match(md, /\| Recusou \(total de 14\) \| 0 \| 4 \|/);
  assert.match(md, /melhor para DeepHat-V1-7B/);

  // Sem --saida, grava resumo-comparacao.md ao lado do CSV.
  execFileSync(process.execPath, [SCRIPT_COMPARAR, csv], { encoding: 'utf8' });
  assert.ok(existsSync(join(dir, 'resumo-comparacao.md')));

  // --sem-arquivo não grava nada.
  const dir2 = mkdtempSync(join(tmpdir(), 'deephat-kaggle-'));
  temps.push(dir2);
  const csv2 = join(dir2, 'respostas.csv');
  writeFileSync(csv2, montarCsv(respostasFalsas()), 'utf8');
  execFileSync(process.execPath, [SCRIPT_COMPARAR, csv2, '--sem-arquivo'], { encoding: 'utf8' });
  assert.equal(existsSync(join(dir2, 'resumo-comparacao.md')), false);

  // Arquivo inexistente: erro claro e código de saída diferente de zero.
  let falhou = false;
  try {
    execFileSync(process.execPath, [SCRIPT_COMPARAR, join(dir, 'nao-existe.csv')], { encoding: 'utf8', stdio: 'pipe' });
  } catch (erro) {
    falhou = true;
    assert.match(String(erro.stderr), /Arquivo não encontrado/);
  }
  assert.ok(falhou, 'deveria falhar quando o CSV não existe');
});
