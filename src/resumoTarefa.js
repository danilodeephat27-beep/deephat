// Resumo no fim de cada tarefa: gerado pelo próprio código a partir dos passos
// que o servidor executou no turno (não depende do modelo lembrar). Fica
// guardado no campo "resumo" da mensagem final e aparece no chat como um
// quadro curto em linguagem simples.

import { rotuloFerramenta } from './tools.js';

const CMD_TESTE =
  /\b(npm\s+(run\s+)?tests?|node\s+--test|pytest|py\.test|go\s+test|cargo\s+test|dotnet\s+test|mvn\s+test|gradle\w*\s+test|jest|vitest|phpunit|rspec|bats)\b/i;

function curto(texto, max = 80) {
  const limpo = String(texto ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (limpo.length <= max) return limpo;
  return `${limpo.slice(0, max - 1)}…`;
}

function alvoPasso(passo) {
  const a = passo.args && typeof passo.args === 'object' ? passo.args : {};
  switch (passo.ferramenta) {
    case 'ler_arquivo':
      return `Ler o arquivo ${curto(a.caminho, 120)} no PC`;
    case 'listar_arquivos':
      return `Listar os arquivos de ${curto(a.caminho || '.', 80)} no PC`;
    case 'escrever_arquivo':
      return `Criar ou alterar o arquivo ${curto(a.caminho, 120)} no PC`;
    case 'apagar_arquivo':
      return `Apagar o arquivo ${curto(a.caminho, 120)} no PC`;
    case 'executar_comando':
      return `Executar no PC: ${curto(a.comando, 80)}`;
    case 'instalar_pacote':
      return `Instalar o pacote ${curto(a.pacote, 80)} no PC`;
    case 'salvar_memoria':
      return `Salvar uma memória (${curto(a.tipo || 'fato', 20)})`;
    case 'melhorar_codigo':
      return `Melhorar o próprio DeepHat: ${curto(passo.resumo || a.resumo, 100)}`;
    case 'trocar_modo':
      return `Trocar o modo de trabalho para ${curto(a.modo, 20)}`;
    case 'pesquisar_web':
      return `Pesquisar na web: ${curto(a.consulta, 100)}`;
    case 'pesquisar_github':
      if (a.modo === 'detalhes') return `Ver detalhes no GitHub: ${curto(a.repositorio, 80)}`;
      if (a.modo === 'codigo') return `Buscar código no GitHub: ${curto(a.consulta, 80)}${a.repositorio ? ` (em ${curto(a.repositorio, 60)})` : ''}`;
      return `Buscar repositórios no GitHub: ${curto(a.consulta, 80)}`;
    default:
      return rotuloFerramenta(passo.ferramenta) || curto(passo.ferramenta, 60);
  }
}

function ehTeste(passo) {
  return passo.ferramenta === 'executar_comando' && CMD_TESTE.test(String(passo.args?.comando || ''));
}

function listar(itens, { max = 6, separador = '; ' } = {}) {
  const unicos = [...new Set(itens.filter(Boolean))];
  if (!unicos.length) return '';
  if (unicos.length <= max) return unicos.join(separador);
  return `${unicos.slice(0, max).join(separador)}${separador}e mais ${unicos.length - max}`;
}

function resumoCompleto(itens) {
  const todos = itens.passos;
  const limiteAtingido = Boolean(itens.limiteAtingido);
  const maxPassos = itens.maxPassos || 0;
  const modo = ['projeto', 'executar'].includes(itens.modo) ? itens.modo : 'normal';
  const ehModoAcao = modo === 'projeto' || modo === 'executar';

  const feitos = todos.filter((p) => p.ok && !p.pendente && !p.recusado && !p.repetido);
  const falhas = todos.filter((p) => !p.ok && !p.pendente && !p.recusado && !p.repetido);
  const recusados = todos.filter((p) => p.recusado);
  const pendentes = todos.filter((p) => p.pendente);
  const repetidos = todos.filter((p) => p.repetido);
  const testes = todos.filter(ehTeste);
  const comandos = todos.filter((p) => p.ferramenta === 'executar_comando' && !ehTeste(p));
  const leituras = todos.filter((p) => p.ferramenta === 'ler_arquivo' || p.ferramenta === 'listar_arquivos');

  // O que foi feito: só passos concluídos que não são testes (testes vão na linha própria).
  const feitosTexto = listar(feitos.filter((p) => !ehTeste(p)).map(alvoPasso));

  // Arquivos criados, alterados, apagados ou publicados.
  const arquivos = [];
  for (const p of todos) {
    const a = p.args || {};
    if (p.ferramenta === 'escrever_arquivo' && p.ok) {
      arquivos.push(`${curto(a.caminho, 120)} (criado ou alterado)${p.caminhoAbsoluto ? ` — ${curto(p.caminhoAbsoluto, 180)}` : ''}`);
    } else if (p.ferramenta === 'apagar_arquivo' && p.ok) {
      arquivos.push(`${curto(a.caminho, 120)} (apagado)${p.caminhoAbsoluto ? ` — ${curto(p.caminhoAbsoluto, 180)}` : ''}`);
    }
    else if (p.ferramenta === 'melhorar_codigo') {
      const lista = Array.isArray(a.alteracoes) ? a.alteracoes.map((x) => curto(x?.caminho, 120)) : [];
      for (const caminho of lista) {
        arquivos.push(`${caminho} (código do DeepHat, ${p.ok ? 'publicado no GitHub' : 'não publicado'})`);
      }
    }
  }
  const arquivosTexto = listar(arquivos);

  // Testes e verificações que rodaram.
  const verificacoes = [];
  if (testes.length) {
    const partes = testes.map((p) => {
      const cmd = curto(p.args?.comando, 60);
      return `\`${cmd}\` ${p.ok ? 'concluiu sem erro' : 'falhou'}`;
    });
    verificacoes.push(`Testes: ${partes.join('; ')}.`);
  }
  if (comandos.length) {
    const ok = comandos.filter((p) => p.ok).length;
    const ruins = comandos.length - ok;
    verificacoes.push(`Comandos no PC: ${ok} concluído${ok === 1 ? '' : 's'}${ruins ? `, ${ruins} com falha` : ''}.`);
  }
  if (leituras.length) verificacoes.push(`Leituras e listagens no PC: ${leituras.length}.`);
  const pesquisas = todos.filter((p) => p.ferramenta === 'pesquisar_web');
  if (pesquisas.length) {
    const fontes = new Set();
    let lidas = 0;
    for (const p of pesquisas) {
      for (const f of Array.isArray(p.fontes) ? p.fontes : []) {
        if (!f?.url) continue;
        fontes.add(f.url);
        if (f.lida) lidas += 1;
      }
    }
    verificacoes.push(
      `Pesquisa na web: ${pesquisas.filter((p) => p.ok).length} de ${pesquisas.length} consulta(s) deram certo, ${fontes.size} fonte(s) encontrada(s), ${lidas} página(s) lida(s).`,
    );
  }
  const pesquisasGithub = todos.filter((p) => p.ferramenta === 'pesquisar_github');
  if (pesquisasGithub.length) {
    const fontesGh = new Set();
    for (const p of pesquisasGithub) for (const f of Array.isArray(p.fontes) ? p.fontes : []) if (f?.url) fontesGh.add(f.url);
    verificacoes.push(
      `Pesquisa no GitHub: ${pesquisasGithub.filter((p) => p.ok).length} de ${pesquisasGithub.length} consulta(s) deram certo, ${fontesGh.size} fonte(s) encontrada(s).`,
    );
  }
  const verificacoesTexto = verificacoes.join(' ');

  // Saída real dos comandos executados no PC (só quando o agente confirmou).
  const saidas = todos
    .filter((p) => p.ferramenta === 'executar_comando' && p.ok && !ehTeste(p) && p.saida)
    .map((p) => `\`${curto(p.args?.comando, 60)}\` → ${curto(String(p.saida).replace(/\s+/g, ' '), 160)}`);
  const saidasTexto = listar(saidas, { max: 4 });

  // Falhas, recusas e pendências.
  const problemas = [];
  for (const p of falhas) {
    const erro = p.erro ? ` — ${curto(p.erro, 150)}` : '';
    problemas.push(`${alvoPasso(p)}${erro}`);
  }
  for (const p of recusados) problemas.push(`${alvoPasso(p)} — recusado pelo Danilo; nada foi executado`);
  for (const p of pendentes) problemas.push(`${alvoPasso(p)} — aguardando sua confirmação no card`);
  if (limiteAtingido) problemas.push(`A tarefa parou no limite de ${maxPassos} passos sem terminar`);
  const problemasTexto = listar(problemas, { max: 4 });

  // Próximos passos, só quando faz sentido.
  const proximos = [];
  if (pendentes.length) proximos.push('Clique em Confirmar ou Recusar no card para continuar.');
  if (falhas.some((p) => /offline/i.test(String(p.erro || '')))) {
    proximos.push('Inicie o DeepHat no Windows e peça para tentar de novo.');
  }
  if (falhas.some((p) => p.ferramenta === 'melhorar_codigo' && /GITHUB_TOKEN/i.test(String(p.erro || '')))) {
    proximos.push('Coloque a variável GITHUB_TOKEN no Render (Environment) com permissão de escrita e peça de novo.');
  }
  if (falhas.some((p) => !/offline/i.test(String(p.erro || '')) && p.ferramenta !== 'melhorar_codigo')) {
    proximos.push('Veja o erro acima e peça para tentar de novo.');
  }
  if (recusados.length) proximos.push('Se quiser, peça outra forma de fazer.');
  if (limiteAtingido) proximos.push('Peça para continuar de onde parou.');
  const proximosTexto = listar(proximos, { max: 3, separador: ' ' });

  const caminhos = listar(
    todos
      .filter((p) => p.caminhoAbsoluto)
      .map((p) => `${curto(p.args?.caminho || p.ferramenta, 60)} → ${curto(p.caminhoAbsoluto, 180)} (${p.ok && !p.pendente && !p.recusado ? 'executado' : p.pendente ? 'pendente' : p.recusado ? 'recusado' : 'não executado'})`),
    { max: 4 },
  );

  const rotuloFeito = ehModoAcao ? 'Feito e confirmado' : 'Feito';
  const rotuloProblemas = ehModoAcao ? 'Não confirmado ou falhou' : 'Falhou, foi recusado ou ficou pendente';
  const linhas = ['**Resumo da tarefa**'];
  if (modo === 'projeto') {
    linhas.push(`- **Feito e confirmado:** ${feitosTexto || 'nada foi confirmado ainda'}`);
  } else if (feitosTexto) {
    linhas.push(`- **${rotuloFeito}:** ${feitosTexto}`);
  }
  if (verificacoesTexto) linhas.push(`- **Testes e verificações:** ${verificacoesTexto}`);
  if (saidasTexto) linhas.push(`- **Saída dos comandos:** ${saidasTexto}`);
  if (arquivosTexto) linhas.push(`- **Arquivos criados ou alterados:** ${arquivosTexto}`);
  if (caminhos) linhas.push(`- **Caminhos no PC:** ${caminhos}`);
  if (repetidos.length) linhas.push(`- **Comandos repetidos evitados:** ${repetidos.length} (não executei o mesmo comando de novo)`);
  if (modo === 'projeto') {
    linhas.push(`- **Não confirmado ou falhou:** ${problemasTexto || 'nada; tudo o que foi executado foi confirmado pelo agente'}`);
  } else if (problemasTexto) {
    linhas.push(`- **${rotuloProblemas}:** ${problemasTexto}`);
  }
  if (proximosTexto) linhas.push(`- **Próximos passos:** ${proximosTexto}`);
  if (linhas.length === 1) return '';
  return linhas.join('\n');
}

/**
 * Monta o resumo curto do fim da tarefa a partir dos passos do turno.
 * Cada passo: { ferramenta, args, ok, erro?, pendente?, recusado?, resumo? }.
 * Devolve '' para turnos sem passos (pergunta simples, sem ferramenta).
 */
export function montarResumoDaTarefa({ passos = [], limiteAtingido = false, maxPassos = 0, repetidosEvitados = 0, modo = 'normal' } = {}) {
  const todos = (Array.isArray(passos) ? passos : []).filter(Boolean);
  if (!todos.length && !limiteAtingido && !repetidosEvitados) return '';
  const modoLimpo = ['projeto', 'executar'].includes(modo) ? modo : 'normal';

  // Turno simples (um passo só): resumo bem curto, sem quadro. No modo
  // projeto o quadro sempre aparece para separar "Feito e confirmado" de
  // "Não confirmado ou falhou".
  if (todos.length === 1 && !limiteAtingido && modoLimpo !== 'projeto') {
    const p = todos[0];
    if (p.pendente) return `**Resumo:** ${alvoPasso(p)} — aguardando sua confirmação no card.`;
    if (p.recusado) return `**Resumo:** ${alvoPasso(p)} — recusado pelo Danilo; nada foi executado.`;
    if (p.ok && p.ferramenta !== 'melhorar_codigo') {
      if (ehTeste(p)) {
        if (modoLimpo !== 'normal') {
          return `**Resumo:** Teste \`${curto(p.args?.comando, 60)}\`: feito e confirmado, concluiu sem erro.`;
        }
        return `**Resumo:** Teste \`${curto(p.args?.comando, 60)}\`: concluiu sem erro.`;
      }
      if (modoLimpo !== 'normal') return `**Resumo:** ${alvoPasso(p)} — feito e confirmado.`;
      return `**Resumo:** ${alvoPasso(p)} — concluído.`;
    }
    if (modoLimpo !== 'normal' && !p.ok && !p.repetido) {
      return `**Resumo:** ${alvoPasso(p)} — não confirmado ou falhou${p.erro ? `: ${curto(p.erro, 150)}` : ''}.`;
    }
  }

  return resumoCompleto({ passos: todos, limiteAtingido, maxPassos, modo: modoLimpo });
}

/**
 * Lista curta de progresso para colar no contexto durante o modo projeto:
 * o que já foi feito e confirmado e o que falhou ou falta. Sai dos passos
 * reais executados pelo servidor, não do texto do modelo.
 */
export function montarProgressoProjeto({ passos = [], maxPassos = 0, passosUsados = 0 } = {}) {
  const todos = (Array.isArray(passos) ? passos : []).filter(Boolean);
  const feitos = [];
  const problemas = [];
  for (const p of todos) {
    if (p.pendente) problemas.push(`${alvoPasso(p)} — aguardando confirmação no card`);
    else if (p.recusado) problemas.push(`${alvoPasso(p)} — recusado pelo Danilo; nada foi executado`);
    else if (p.repetido) problemas.push(`${alvoPasso(p)} — comando repetido; não executei de novo`);
    else if (p.ok) {
      if (ehTeste(p)) feitos.push(`Teste \`${curto(p.args?.comando, 60)}\`: feito e confirmado`);
      else feitos.push(alvoPasso(p));
    } else problemas.push(`${alvoPasso(p)} — não confirmado${p.erro ? `: ${curto(p.erro, 120)}` : ''}`);
  }
  const feitosTexto = listar(feitos, { max: 8 }) || 'nada ainda';
  const problemasTexto = listar(problemas, { max: 8 }) || 'nada até agora';
  return `[Progresso do modo projeto — evento interno do sistema; não é mensagem do Danilo]\nPassos usados: ${passosUsados} de ${maxPassos}.\nFeito e confirmado: ${feitosTexto}.\nNão confirmado ou falhou: ${problemasTexto}.\nContinue a tarefa sozinho: se ainda falta algo, execute o próximo passo seguro e confira o resultado real; se terminou, responda ao Danilo separando "Feito e confirmado" de "Não confirmado ou falhou". Nunca declare sucesso sem conferir.`;
}
