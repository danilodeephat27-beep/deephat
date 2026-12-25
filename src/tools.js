// Definições das ferramentas expostas ao modelo, validação de argumentos e
// classificação de risco das ações que precisam de confirmação no chat.

// Caminhos críticos do Windows só são perigosos quando o comando mexe neles
// (apaga, copia, grava, move, altera permissões) ou redireciona saída para lá.
// Só citar o caminho de um programa instalado (ex.: abrir o Chrome em
// "C:\Program Files\Google\Chrome\Application\chrome.exe") é seguro; mudar
// a forma do comando (variável, aspas, outro caminho do mesmo programa) não
// vira uma ação perigosa nova.
const CAMINHO_DO_SISTEMA = String.raw`[a-z]:\\(?:windows|program files|program files \\(x86\\)|programdata)\b`;
const VERBO_QUE_ALTERA_ARQUIVO = String.raw`\b(?:remove-item|del|erase|rd|rmdir|ri|rm|move-item|mv|move|copy-item|cp|copy|xcopy|robocopy|rename-item|ren|set-content|add-content|out-file|new-item|mkdir|md|attrib|icacls|takeown|expand-archive|compress-archive|tar|unzip|reg|regedit|msiexec|sc|set-itemproperty|new-itemproperty|remove-itemproperty|clear-content|unlink|unlinksync|rmsync|rmdirsync|shutil|os\.remove|os\.unlink|fs\.writefile|writefilesync)\b`;
const REGRA_ARQUIVOS_DO_SISTEMA = new RegExp(
  `^(?=[\\s\\S]*${CAMINHO_DO_SISTEMA})(?=[\\s\\S]*(?:${VERBO_QUE_ALTERA_ARQUIVO}|>>?\\s*["']?${CAMINHO_DO_SISTEMA}))`,
  'i',
);

const REGRAS_COMANDO = [
  {
    categoria: 'exclusao',
    motivo: 'Apagar arquivos, pastas ou conteúdo é uma ação destrutiva e não pode ser desfeita.',
    teste: /\b(rm|rmdir|del|erase|rd|ri|remove-item|shred|srm|unlink|clear-content)\b|::\s*delete\s*\(|\.\s*delete\s*\(|\b(?:os\.(?:remove|unlink|rmdir)|shutil\.rmtree|fs\.(?:unlink|rm|rmdir)s?|unlinksync|rmsync|rmdirsync)\b/i,
  },
  {
    categoria: 'disco',
    motivo: 'Comandos de disco e particionamento podem destruir dados ou impedir o Windows de iniciar.',
    teste: /(\bformat-volume\b|\bclear-disk\b|\bdiskpart\b|\binitialize-disk\b|\bremove-partition\b|\bnew-partition\b|\bresize-partition\b|\bformat\s+[a-z]:)/i,
  },
  {
    categoria: 'configuracao_do_sistema',
    motivo: 'Esse comando altera configurações do Windows, registro, serviços, rede ou segurança.',
    teste: /\b(reg|regedit|regedt32|set-itemproperty|new-itemproperty|remove-itemproperty|setx|bcdedit|schtasks|set-executionpolicy|gpupdate|gpresult|wmic|dism|pnputil|msconfig|services\.msc|reg\.msc|set-netfirewallrule|new-netfirewallrule|remove-netfirewallrule|set-netfirewallprofile|set-mppreference|add-mppreference|remove-mppreference|set-netipaddress|set-dnsclientserveraddress|set-service|new-service|remove-service|restart-service|start-service|stop-service|netsh)\b/i,
  },
  {
    categoria: 'configuracao_do_sistema',
    motivo: 'Esse comando mexe no registro ou em chaves do sistema.',
    teste: /(\bhklm\b|\bhkey_local_machine\b|\bsc(\.exe)?\s+(config|delete|stop|start|create|failure|sdset)\b)/i,
  },
  {
    categoria: 'configuracao_do_sistema',
    motivo: 'Esse comando altera o estado de programas, processos ou do sistema.',
    teste: /\b(taskkill|stop-process|shutdown|restart-computer|stop-computer|logoff|reboot|poweroff|halt)\b/i,
  },
  {
    categoria: 'instalacao',
    motivo: 'Instalar, remover ou atualizar programas e pacotes muda o PC e pode exigir permissão de administrador.',
    teste: /\b(winget|choco|chocolatey|scoop|msiexec|install-package|install-module|uninstall-package|uninstall-module|apt|apt-get|dpkg|snap|yum|dnf|brew)\b/i,
  },
  {
    categoria: 'instalacao',
    motivo: 'Instalar, remover ou atualizar pacotes muda o PC.',
    teste: /\b(pip|pip3|npm|pnpm|yarn|bun|python\s+-m\s+pip|py\s+-m\s+pip)\b[^\n]{0,60}\b(install|uninstall|add|remove|upgrade|update)\b/i,
  },
  {
    categoria: 'privilegios',
    motivo: 'Esse comando muda permissões ou tenta executar algo com privilégios de administrador.',
    teste: /\b(runas|sudo|takeown|icacls)\b/i,
  },
  {
    categoria: 'execucao_remota',
    motivo: 'Esse comando baixa conteúdo da internet e executa direto. Isso pode rodar código não confiável.',
    teste: /\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b[^\n]*\|\s*(iex|invoke-expression|sh|bash|zsh|pwsh|powershell|cmd)\b/i,
  },
  {
    categoria: 'execucao_remota',
    motivo: 'Esse comando executa texto ou script recebido dinamicamente.',
    teste: /\b(iex|invoke-expression)\b/i,
  },
  {
    categoria: 'arquivos_do_sistema',
    motivo: 'Esse comando mexe em pastas críticas do Windows ou em arquivos de programas.',
    teste: REGRA_ARQUIVOS_DO_SISTEMA,
  },
];

export const FERRAMENTAS_AGENTE = new Set([
  'executar_comando',
  'ler_arquivo',
  'listar_arquivos',
  'escrever_arquivo',
  'apagar_arquivo',
  'instalar_pacote',
]);

export const GERENCIADORES = ['winget', 'pip', 'npm', 'choco'];

function obj(propriedades, obrigatorios = []) {
  return { type: 'object', properties: propriedades, required: obrigatorios, additionalProperties: false };
}

export const DEFINICOES_FERRAMENTAS = [
  {
    type: 'function',
    function: {
      name: 'salvar_memoria',
      description:
        'Salva um fato duradouro sobre o Danilo, uma preferência ou uma decisão para lembrar em conversas futuras. Não use para mensagens passageiras nem para senhas, tokens ou chaves.',
      parameters: obj(
        {
          tipo: { type: 'string', enum: ['fato', 'preferencia', 'decisao'], description: 'Categoria da memória.' },
          conteudo: { type: 'string', description: 'Texto curto e autossuficiente do que deve ser lembrado.' },
        },
        ['tipo', 'conteudo'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'executar_comando',
      description:
        'Executa um comando no terminal do PC Windows do Danilo (PowerShell), dentro da pasta de trabalho do agente. Ações destrutivas ou de sistema pedem confirmação automaticamente. Prefira comandos PowerShell.',
      parameters: obj(
        {
          comando: { type: 'string', description: 'Comando completo para executar no PC.' },
        },
        ['comando'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_arquivo',
      description: 'Lê um arquivo de texto dentro da pasta de trabalho permitida no PC do Danilo.',
      parameters: obj({ caminho: { type: 'string', description: 'Caminho do arquivo, relativo à pasta de trabalho.' } }, ['caminho']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'listar_arquivos',
      description: 'Lista arquivos e pastas dentro da pasta de trabalho permitida no PC do Danilo.',
      parameters: obj({ caminho: { type: 'string', description: 'Pasta relativa à pasta de trabalho. Use "." para a raiz.' } }),
    },
  },
  {
    type: 'function',
    function: {
      name: 'escrever_arquivo',
      description:
        'Cria ou substitui um arquivo de texto dentro da pasta de trabalho permitida no PC do Danilo. Cria as pastas necessárias. Não apaga arquivos.',
      parameters: obj(
        {
          caminho: { type: 'string', description: 'Caminho do arquivo, relativo à pasta de trabalho.' },
          conteudo: { type: 'string', description: 'Conteúdo completo do arquivo (texto UTF-8).' },
        },
        ['caminho', 'conteudo'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'apagar_arquivo',
      description: 'Apaga um arquivo dentro da pasta de trabalho no PC do Danilo. Esta ação é destrutiva e sempre pede confirmação no chat.',
      parameters: obj({ caminho: { type: 'string', description: 'Caminho do arquivo, relativo à pasta de trabalho.' } }, ['caminho']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'instalar_pacote',
      description:
        'Instala um programa ou pacote no PC do Danilo. winget instala programas do Windows; pip pacotes Python; npm pacotes Node; choco programas via Chocolatey. Sempre pede confirmação no chat.',
      parameters: obj(
        {
          gerenciador: { type: 'string', enum: GERENCIADORES },
          pacote: { type: 'string', description: 'Nome ou ID do pacote (ex.: Git.Git, requests, typescript).' },
        },
        ['gerenciador', 'pacote'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'pesquisar_web',
      description:
        'Pesquisa na internet (buscadores gratuitos, sem chave), lê as páginas encontradas e devolve os trechos com os links das fontes. Use quando precisar de informação atual, documentação, notícia ou algo que você não tem certeza. Sempre cite os links das fontes na resposta e diga o que é resposta do modelo sem fonte. Não precisa de confirmação.',
      parameters: obj(
        {
          consulta: { type: 'string', description: 'O que pesquisar, em poucas palavras (ex.: "CVE-2025-0001 correção", "como usar ufw no Debian").' },
          ler_paginas: { type: 'boolean', description: 'Se deve abrir e ler as páginas dos primeiros resultados. Padrão: true.' },
        },
        ['consulta'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'pesquisar_github',
      description:
        'Pesquisa no GitHub e devolve links com fontes. Modos: "repositorios" busca repositórios por palavras (nome, descrição, estrelas, linguagem, licença, último push e link); "detalhes" mostra README curto, licença, linguagem principal, issues abertas e link de um repositório (dono/nome); "codigo" procura trechos de código e devolve o repositório, o caminho, a linha e o link do arquivo. Sem GITHUB_TOKEN, a busca de código precisa do campo repositorio (procura dentro dos arquivos dele); repositórios e detalhes funcionam sem chave. Sempre destaque a licença do projeto e cite os links. Não precisa de confirmação.',
      parameters: obj(
        {
          modo: { type: 'string', enum: ['repositorios', 'codigo', 'detalhes'], description: 'O que fazer: buscar repositórios, buscar código ou ver detalhes de um repositório.' },
          consulta: { type: 'string', description: 'Palavras para buscar (obrigatório em repositorios e codigo). Ex.: "ufw firewall", "function parse_config".' },
          repositorio: { type: 'string', description: 'Repositório no formato dono/nome (ex.: torvalds/linux). Obrigatório em detalhes; em codigo, use quando não houver GITHUB_TOKEN.' },
          linguagem: { type: 'string', description: 'Opcional: filtrar por linguagem (ex.: python, go, javascript).' },
        },
        ['modo'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'trocar_modo',
      description:
        'Troca o modo de trabalho desta conversa: "normal" (conversa simples, padrão), "projeto" (trabalho em vários passos no PC, com lista do que já foi feito e do que falta) ou "executar" (pedido rápido e direto no PC, sem planejar demais). Use quando o Danilo pedir para mudar de modo (ex.: "modo projeto", "modo executar", "modo normal"). Não precisa de confirmação.',
      parameters: obj(
        {
          modo: {
            type: 'string',
            enum: ['normal', 'projeto', 'executar'],
            description: 'Modo de trabalho: normal, projeto ou executar.',
          },
        },
        ['modo'],
      ),
    },
  },
  {
    type: 'function',
    function: {
      name: 'backup_codeberg',
      description:
        'Faz agora o backup do código atual do DeepHat no Codeberg (cópia extra além do GitHub). Use quando o Danilo pedir "faça backup no Codeberg" ou "fazer backup agora". Não precisa de confirmação; não mexe no GitHub nem no código local.',
      parameters: obj({}, []),
    },
  },
  {
    type: 'function',
    function: {
      name: 'melhorar_codigo',
      description:
        'Propõe uma melhoria no próprio código do DeepHat. Use somente quando o Danilo pedir para melhorar, corrigir ou mudar o próprio DeepHat. Se precisar do conteúdo atual de um arquivo, use o trecho que o Danilo colou na conversa; nunca invente o conteúdo. Cada alteração troca um trecho único (antigo -> novo) ou o arquivo inteiro (conteudo). O servidor faz backup, aplica numa cópia, roda os testes e só publica no GitHub se todos passarem; a publicação sempre pede confirmação no card. Não altere tests/, package.json, package-lock.json nem arquivos de deploy.',
      parameters: obj(
        {
          resumo: { type: 'string', description: 'Frase curta e simples, em português, dizendo o que muda para o Danilo.' },
          mensagemCommit: { type: 'string', description: 'Mensagem curta do commit (opcional).' },
          alteracoes: {
            type: 'array',
            description: 'Lista de arquivos a alterar (1 a 15).',
            items: obj(
              {
                caminho: { type: 'string', description: 'Caminho relativo no repositório, ex.: src/chat.js.' },
                antigo: { type: 'string', description: 'Trecho exato e único que existe hoje no arquivo (para trocar um trecho).' },
                novo: { type: 'string', description: 'Texto novo que substitui o trecho antigo.' },
                conteudo: { type: 'string', description: 'Conteúdo completo do arquivo (para criar ou substituir o arquivo inteiro).' },
              },
              ['caminho'],
            ),
          },
        },
        ['resumo', 'alteracoes'],
      ),
    },
  },
];

// Ferramentas do PC que entram no plano de uma operação (modos projeto e
// executar). A autorização vale para a operação inteira; qualquer passo fora
// do plano aprovado para e pede autorização de novo.
export const FERRAMENTAS_OPERACAO = new Set([
  'executar_comando',
  'ler_arquivo',
  'listar_arquivos',
  'escrever_arquivo',
  'apagar_arquivo',
  'instalar_pacote',
]);

export const DEFINICAO_AUTORIZAR_OPERACAO = {
  type: 'function',
  function: {
    name: 'autorizar_operacao',
    description:
      'Pede ao Danilo UMA autorização para a operação nos modos projeto e executar. Chame no começo da tarefa, antes de qualquer ferramenta do PC, com o plano completo: resumo e todos os passos com ferramenta e alvo (caminho, comando, pacote), inclusive os que apagam arquivos ou instalam programas. Depois que o Danilo confirmar, a autorização vale nesta conversa até ele voltar ao modo normal: ler, escrever, listar, rodar scripts e comandos normais dentro da pasta de trabalho executam sem novo card, mesmo arquivo, pasta ou comando novo. Se o plano (ou um card aprovado) incluiu apagar arquivos ou instalar programas, esses tipos também ficam liberados para outros passos iguais dentro da pasta de trabalho nesta conversa. Só chame autorizar_operacao de novo para algo ainda não liberado: mexer no sistema/configurações do Windows, disco, registro, privilégios, caminho fora da pasta de trabalho, ou apagar/instalar fora do plano antes de liberar; esses casos ainda mostram um card. Abrir ou só citar o caminho de um programa já instalado (ex.: Chrome em C:\Program Files) é seguro e não precisa de card.',
    parameters: obj(
      {
        resumo: { type: 'string', description: 'Frase curta e simples, em português, dizendo o que a operação vai fazer.' },
        passos: {
          type: 'array',
          description: 'Lista completa dos passos que a operação vai executar (1 a 30).',
          items: obj(
            {
              ferramenta: {
                type: 'string',
                enum: ['executar_comando', 'ler_arquivo', 'listar_arquivos', 'escrever_arquivo', 'apagar_arquivo', 'instalar_pacote'],
                description: 'Ferramenta do passo.',
              },
              resumo: { type: 'string', description: 'Opcional: frase curta do que o passo faz.' },
              caminho: {
                type: 'string',
                description: 'Para ler_arquivo, listar_arquivos, escrever_arquivo e apagar_arquivo: caminho relativo à pasta de trabalho.',
              },
              comando: { type: 'string', description: 'Para executar_comando: o comando completo.' },
              gerenciador: { type: 'string', enum: GERENCIADORES, description: 'Para instalar_pacote: winget, pip, npm ou choco.' },
              pacote: { type: 'string', description: 'Para instalar_pacote: nome ou ID do pacote.' },
            },
            ['ferramenta'],
          ),
        },
      },
      ['resumo', 'passos'],
    ),
  },
};

function normalizarCaminhoAlvo(caminho) {
  const p = String(caminho ?? '').trim().replace(/\\/g, '/');
  if (!p) return '.';
  const partes = [];
  for (const parte of p.split('/')) {
    if (!parte || parte === '.') continue;
    if (parte === '..') {
      if (partes.length && partes[partes.length - 1] !== '..') partes.pop();
      else partes.push('..');
    } else {
      partes.push(parte);
    }
  }
  return partes.length ? partes.join('/') : '.';
}

export function normalizarAlvoCaminho(caminho) {
  return normalizarCaminhoAlvo(caminho);
}

// Alvo de um passo: o que a autorização cobre. Mesma regra no site e no agente.
export function alvoDoPasso(ferramenta, args = {}) {
  switch (ferramenta) {
    case 'executar_comando':
      return String(args.comando ?? '').replace(/\s+/g, ' ').trim();
    case 'ler_arquivo':
    case 'escrever_arquivo':
    case 'apagar_arquivo':
    case 'listar_arquivos':
      return normalizarCaminhoAlvo(args.caminho || '.');
    case 'instalar_pacote':
      return `${String(args.gerenciador || '').toLowerCase()}:${String(args.pacote || '').trim()}`;
    default:
      return '';
  }
}

export function descricaoPassoOperacao(ferramenta, args = {}) {
  const caminho = String(args.caminho || '.').trim() || '.';
  switch (ferramenta) {
    case 'executar_comando': {
      const comando = String(args.comando || '');
      return `Executar no PC: ${comando.length > 160 ? `${comando.slice(0, 160)}…` : comando}`;
    }
    case 'ler_arquivo':
      return `Ler o arquivo ${caminho} no PC`;
    case 'listar_arquivos':
      return `Listar os arquivos de ${caminho} no PC`;
    case 'escrever_arquivo':
      return `Criar ou alterar o arquivo ${caminho} no PC`;
    case 'apagar_arquivo':
      return `Apagar o arquivo ${caminho} no PC`;
    case 'instalar_pacote':
      return `Instalar o pacote ${String(args.pacote || '')} no PC (usando ${String(args.gerenciador || '')})`;
    default:
      return rotuloFerramenta(ferramenta);
  }
}

export function passoDentroDoEscopo(ferramenta, args, escopo = []) {
  if (!FERRAMENTAS_OPERACAO.has(ferramenta)) return true;
  const alvo = alvoDoPasso(ferramenta, args);
  return (Array.isArray(escopo) ? escopo : []).some((p) => p && p.ferramenta === ferramenta && p.alvo === alvo);
}

// Categorias que, depois de autorizadas UMA vez pelo Danilo na conversa,
// liberam outros passos do mesmo tipo dentro da pasta de trabalho (apagar
// arquivos e instalar programas). O resto (mexer no sistema/configurações do
// Windows, disco, registro, privilégios, executar código baixado, caminho
// absoluto/fora da pasta) continua pedindo card próprio a cada passo.
export const CATEGORIAS_LIBERAVEIS = new Set(['exclusao', 'instalacao']);

export function categoriaDoPasso(ferramenta, args = {}) {
  if (ferramenta === 'apagar_arquivo') return 'exclusao';
  if (ferramenta === 'instalar_pacote') return 'instalacao';
  if (ferramenta === 'executar_comando') {
    const comando = typeof args === 'string' ? args : String(args?.comando ?? '');
    return classificarComando(comando)?.categoria || '';
  }
  return '';
}

// Devolve a categoria que pode ser liberada para o resto da conversa, ou ''.
// Só libera apagar/instalar relativo à pasta de trabalho e sem nenhuma outra
// regra de risco (sistema, disco, registro, caminho absoluto etc.). O resto
// continua pedindo card a cada passo.
export function categoriaLiberavelDoPasso(ferramenta, args = {}, categoria = '') {
  const a = args && typeof args === 'object' ? args : {};
  const cat = categoria || categoriaDoPasso(ferramenta, a);
  if (!CATEGORIAS_LIBERAVEIS.has(cat)) return '';
  if (ferramenta === 'apagar_arquivo') {
    const caminho = String(a.caminho ?? '').trim();
    if (!caminho) return '';
    const absoluto = /^[a-z]:/i.test(caminho) || /^[\\/]/.test(caminho) || /^\\\\/.test(caminho);
    const sobe = /(^|[\\/])\.\.([\\/]|$)/.test(caminho);
    if (absoluto || sobe) return '';
    return cat;
  }
  if (ferramenta === 'instalar_pacote') return cat;
  if (ferramenta === 'executar_comando') {
    const comando = String(a.comando ?? '');
    if (!comando) return '';
    if (/[a-z]:[\\/]/i.test(comando)) return '';
    if (/(^|\s)(?:\\|\/)[^\s]/.test(comando)) return '';
    for (const regra of REGRAS_COMANDO) {
      if (regra.categoria !== cat && regra.teste.test(comando)) return '';
    }
    if (cat === 'instalacao') {
      if (!/\b(install|add)\b/i.test(comando)) return '';
      if (/\b(uninstall|remove|upgrade|update|purge|delete)\b/i.test(comando)) return '';
    }
    return cat;
  }
  return '';
}

// Mesma regra para os passos guardados no plano/escopo ({ ferramenta, alvo }).
export function categoriaLiberavelDePassoDeEscopo(p) {
  if (!p) return '';
  const ferramenta = String(p.ferramenta || '');
  const alvo = String(p.alvo || '');
  return categoriaLiberavelDoPasso(ferramenta, { comando: alvo, caminho: alvo }, '');
}

// Regras de quais arquivos a auto-melhoria pode alterar. O modelo NÃO pode
// mexer em testes, dependências nem arquivos de deploy, para não conseguir
// "passar" nos testes enfraquecendo-os ou mudando o jeito de rodar.
const ARQUIVOS_DE_CODIGO_PROTEGIDOS = new Set([
  'package.json',
  'package-lock.json',
  'Dockerfile',
  'docker-compose.yml',
  'render.yaml',
  'deploy.sh',
  '.gitignore',
  '.env',
  '.env.local',
]);
const PASTAS_DE_CODIGO_PROTEGIDAS = new Set(['tests', '.github', 'node_modules', 'data', 'dist', 'backups', 'scripts']);

export function validarCaminhoDeCodigo(caminho) {
  const bruto = String(caminho || '').trim().replace(/\\/g, '/');
  if (!bruto) throw new Error('Informe o caminho do arquivo.');
  if (bruto.length > 200) throw new Error('Caminho muito longo.');
  if (bruto.startsWith('/') || /^[A-Za-z]:/.test(bruto)) throw new Error('Use um caminho relativo ao repositório, sem barra no início.');
  const partes = bruto.split('/');
  if (partes.some((p) => p === '' || p === '.' || p === '..')) throw new Error('Caminho inválido. Não use ".." nem barras repetidas.');
  const limpo = partes.join('/');
  if (PASTAS_DE_CODIGO_PROTEGIDAS.has(partes[0])) {
    throw new Error(`A pasta ${partes[0]}/ é protegida e não pode ser alterada pela auto-melhoria. Só o Danilo mexe nela.`);
  }
  if (ARQUIVOS_DE_CODIGO_PROTEGIDOS.has(limpo)) {
    throw new Error(`O arquivo ${limpo} é protegido e não pode ser alterado pela auto-melhoria.`);
  }
  const pastasPermitidas = ['src', 'public', 'docs', 'agent'];
  const arquivosRaizPermitidos = ['README.md', 'RELATORIO.md', '.env.example'];
  const permitido = pastasPermitidas.includes(partes[0]) || arquivosRaizPermitidos.includes(limpo);
  if (!permitido) throw new Error(`A auto-melhoria só pode alterar arquivos em src/, public/, docs/, agent/ ou README.md, RELATORIO.md e .env.example (pedido: ${limpo}).`);
  if (partes[0] === 'agent' && !/^agent\/[A-Za-z0-9_.-]+\.(go|ps1|sh|txt|md)$/i.test(limpo)) {
    throw new Error('Arquivo protegido: em agent/ a auto-melhoria só altera fontes de texto (.go, .ps1, .sh, .txt, .md).');
  }
  if (!/\.(js|mjs|css|html|md|go|txt|ps1|sh|svg)$/i.test(limpo) && limpo !== '.env.example') {
    throw new Error('Tipo de arquivo não permitido na auto-melhoria. Use código ou texto (.js, .mjs, .css, .html, .md, .go, .txt, .ps1, .sh, .svg).');
  }
  return limpo;
}

function textoObrigatorio(valor, nome, max = 2000) {
  if (typeof valor !== 'string' || !valor.trim()) throw new Error(`O campo "${nome}" é obrigatório.`);
  if (valor.length > max) throw new Error(`O campo "${nome}" passou do limite de ${max} caracteres.`);
  return valor.trim();
}

export function validarArgumentos(nome, args) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  switch (nome) {
    case 'salvar_memoria': {
      const tipo = String(a.tipo || '').toLowerCase();
      if (!['fato', 'preferencia', 'decisao'].includes(tipo)) {
        throw new Error('Tipo de memória inválido. Use fato, preferencia ou decisao.');
      }
      return { tipo, conteudo: textoObrigatorio(a.conteudo, 'conteudo', 1500) };
    }
    case 'executar_comando':
      return { comando: textoObrigatorio(a.comando, 'comando', 8000) };
    case 'ler_arquivo':
      return { caminho: textoObrigatorio(a.caminho, 'caminho', 500) };
    case 'listar_arquivos':
      return { caminho: typeof a.caminho === 'string' && a.caminho.trim() ? a.caminho.trim().slice(0, 500) : '.' };
    case 'escrever_arquivo': {
      const caminho = textoObrigatorio(a.caminho, 'caminho', 500);
      if (typeof a.conteudo !== 'string') throw new Error('O campo "conteudo" precisa ser texto.');
      if (a.conteudo.length > 200_000) throw new Error('Conteúdo grande demais (limite de 200.000 caracteres).');
      return { caminho, conteudo: a.conteudo };
    }
    case 'apagar_arquivo':
      return { caminho: textoObrigatorio(a.caminho, 'caminho', 500) };
    case 'instalar_pacote': {
      const gerenciador = String(a.gerenciador || '').toLowerCase();
      if (!GERENCIADORES.includes(gerenciador)) {
        throw new Error('Gerenciador inválido. Use winget, pip, npm ou choco.');
      }
      const pacote = textoObrigatorio(a.pacote, 'pacote', 200);
      if (!/^[A-Za-z0-9._@/+:=\-\[\]]+$/.test(pacote)) {
        throw new Error('Nome de pacote inválido. Use apenas letras, números e . _ @ / + : = - [ ].');
      }
      return { gerenciador, pacote };
    }
    case 'pesquisar_web': {
      const consulta = textoObrigatorio(a.consulta, 'consulta', 400);
      return { consulta, ler_paginas: a.ler_paginas !== false };
    }
    case 'pesquisar_github': {
      const modo = String(a.modo || '').toLowerCase();
      if (!['repositorios', 'codigo', 'detalhes'].includes(modo)) {
        throw new Error('Modo inválido para pesquisar_github. Use repositorios, codigo ou detalhes.');
      }
      const saida = { modo };
      if (modo === 'repositorios' || modo === 'codigo') {
        saida.consulta = textoObrigatorio(a.consulta, 'consulta', 200);
      }
      if (typeof a.repositorio === 'string' && a.repositorio.trim()) {
        const repo = a.repositorio.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
          throw new Error('Repositório inválido. Use o formato dono/nome (ex.: torvalds/linux).');
        }
        saida.repositorio = repo;
      }
      if (modo === 'detalhes' && !saida.repositorio) {
        throw new Error('Informe o repositório (dono/nome) para ver os detalhes.');
      }
      if (typeof a.linguagem === 'string' && a.linguagem.trim()) {
        const linguagem = a.linguagem.trim();
        if (!/^[A-Za-z0-9+#.\- ]{1,30}$/.test(linguagem)) throw new Error('Linguagem inválida. Use só o nome, ex.: python, go, javascript.');
        saida.linguagem = linguagem;
      }
      return saida;
    }
    case 'trocar_modo': {
      const modo = String(a.modo || '').toLowerCase();
      if (!['normal', 'projeto', 'executar'].includes(modo)) {
        throw new Error('Modo inválido. Use normal, projeto ou executar.');
      }
      return { modo };
    }
    case 'autorizar_operacao': {
      const resumo = textoObrigatorio(a.resumo, 'resumo', 300);
      if (!Array.isArray(a.passos) || a.passos.length === 0) {
        throw new Error('Informe pelo menos um passo em "passos" no plano da operação.');
      }
      if (a.passos.length > 30) throw new Error('Plano com passos demais (limite de 30 passos).');
      const vistos = new Set();
      const passos = [];
      a.passos.forEach((item, indice) => {
        const p = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
        const ferramenta = String(p.ferramenta || '').trim();
        if (!FERRAMENTAS_OPERACAO.has(ferramenta)) {
          throw new Error(
            `Passo ${indice + 1}: ferramenta inválida para o plano da operação (${ferramenta || 'vazia'}). Use executar_comando, ler_arquivo, listar_arquivos, escrever_arquivo, apagar_arquivo ou instalar_pacote.`,
          );
        }
        let argsPasso;
        if (ferramenta === 'executar_comando') {
          argsPasso = { comando: textoObrigatorio(p.comando, 'comando', 8000) };
        } else if (ferramenta === 'instalar_pacote') {
          const gerenciador = String(p.gerenciador || '').toLowerCase();
          if (!GERENCIADORES.includes(gerenciador)) {
            throw new Error(`Passo ${indice + 1}: gerenciador inválido. Use winget, pip, npm ou choco.`);
          }
          const pacote = textoObrigatorio(p.pacote, 'pacote', 200);
          if (!/^[A-Za-z0-9._@/+:=\-\[\]]+$/.test(pacote)) {
            throw new Error(`Passo ${indice + 1}: nome de pacote inválido. Use apenas letras, números e . _ @ / + : = - [ ].`);
          }
          argsPasso = { gerenciador, pacote };
        } else if (ferramenta === 'listar_arquivos') {
          argsPasso = { caminho: typeof p.caminho === 'string' && p.caminho.trim() ? p.caminho.trim().slice(0, 500) : '.' };
        } else {
          argsPasso = { caminho: textoObrigatorio(p.caminho, 'caminho', 500) };
        }
        const alvo = alvoDoPasso(ferramenta, argsPasso);
        const chave = `${ferramenta}|${alvo}`;
        if (vistos.has(chave)) return;
        vistos.add(chave);
        passos.push({
          ferramenta,
          alvo,
          descricao: descricaoPassoOperacao(ferramenta, argsPasso),
          ...(typeof p.resumo === 'string' && p.resumo.trim() ? { resumo: p.resumo.trim().slice(0, 200) } : {}),
        });
      });
      if (!passos.length) throw new Error('O plano da operação precisa de pelo menos um passo válido.');
      return { resumo, passos };
    }
    case 'backup_codeberg':
      return {};
    case 'melhorar_codigo': {
      const resumo = textoObrigatorio(a.resumo, 'resumo', 300);
      const mensagemCommit = typeof a.mensagemCommit === 'string' ? a.mensagemCommit.trim().slice(0, 200) : '';
      if (!Array.isArray(a.alteracoes) || a.alteracoes.length === 0) {
        throw new Error('Informe pelo menos uma alteração em "alteracoes".');
      }
      if (a.alteracoes.length > 15) throw new Error('Alterações demais de uma vez (limite de 15 arquivos por melhoria).');
      let total = 0;
      const vistas = new Set();
      const alteracoes = a.alteracoes.map((item, indice) => {
        const alt = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
        const caminho = validarCaminhoDeCodigo(alt.caminho);
        if (vistas.has(caminho)) throw new Error(`O arquivo ${caminho} aparece mais de uma vez nas alterações.`);
        vistas.add(caminho);
        if (typeof alt.conteudo === 'string') {
          if (!alt.conteudo.trim()) throw new Error(`O conteúdo de ${caminho} está vazio.`);
          if (alt.conteudo.includes('\u0000')) throw new Error(`O conteúdo de ${caminho} parece binário.`);
          total += alt.conteudo.length;
          return { caminho, conteudo: alt.conteudo };
        }
        if (typeof alt.antigo === 'string' && alt.antigo && typeof alt.novo === 'string') {
          if (alt.antigo === alt.novo) throw new Error(`A alteração ${indice + 1} em ${caminho} não muda nada.`);
          if (alt.antigo.includes('\u0000') || alt.novo.includes('\u0000')) throw new Error(`A alteração em ${caminho} parece binária.`);
          total += alt.antigo.length + alt.novo.length;
          return { caminho, antigo: alt.antigo, novo: alt.novo };
        }
        throw new Error(`A alteração ${indice + 1} (${caminho}) precisa de "conteudo" ou de "antigo" e "novo".`);
      });
      if (total > 160_000) throw new Error('As alterações são grandes demais de uma vez (limite de 160.000 caracteres).');
      return { resumo, ...(mensagemCommit ? { mensagemCommit } : {}), alteracoes };
    }
    default:
      throw new Error(`Ferramenta desconhecida: ${nome}`);
  }
}

export function classificarComando(comando) {
  const texto = String(comando || '');
  for (const regra of REGRAS_COMANDO) {
    if (regra.teste.test(texto)) {
      return { categoria: regra.categoria, motivo: regra.motivo, risco: 'alto' };
    }
  }
  return null;
}

// Pega só o nome da última pasta da pasta de trabalho (ex.: C:\DeepHatAgentWorkspace
// vira DeepHatAgentWorkspace) para o card dizer em linguagem simples onde a ação cai.
export function nomePastaWorkspace(workspace) {
  const texto = String(workspace || '').trim().replace(/[\\/]+$/, '');
  if (!texto) return '';
  const partes = texto.split(/[\\/]/).filter(Boolean);
  return (partes.at(-1) || '').slice(0, 60);
}

// Traduz o comando perigoso para uma frase simples para o card de confirmação.
function descreverComandoPerigoso(classe, comando) {
  const c = comando.toLowerCase();
  if (/\b(restart-computer|reboot)\b/.test(c) || /\bshutdown\b[^\n]*\/r\b/.test(c)) {
    return `Reiniciar o PC (comando: ${comando}).`;
  }
  if (/\b(shutdown|stop-computer|poweroff|halt)\b/.test(c)) {
    return `Desligar o PC (comando: ${comando}).`;
  }
  if (/\b(logoff)\b/.test(c)) {
    return `Fazer logoff no PC (comando: ${comando}).`;
  }
  switch (classe.categoria) {
    case 'exclusao':
      return `Apagar arquivos ou pastas no PC (comando: ${comando}).`;
    case 'disco':
      return `Alterar discos ou partições no PC (comando: ${comando}).`;
    case 'configuracao_do_sistema':
      return `Alterar configuração do sistema no PC (comando: ${comando}).`;
    case 'instalacao':
      return `Instalar, remover ou atualizar programas no PC (comando: ${comando}).`;
    case 'privilegios':
      return `Mudar permissões de arquivos no PC (comando: ${comando}).`;
    case 'execucao_remota':
      return `Baixar e executar código da internet no PC (comando: ${comando}).`;
    case 'arquivos_do_sistema':
      return `Mexer em arquivos do sistema no PC (comando: ${comando}).`;
    default:
      return `Executar comando no PC (comando: ${comando}).`;
  }
}

/**
 * Diz se a ferramenta exige confirmação e devolve os dados para o card de
 * confirmação. Retorna { exigir: false } para ações seguras.
 * A descrição é a frase simples que aparece no card (sem jargão).
 */
export function avaliarRisco(nome, args, { workspace = '' } = {}) {
  if (nome === 'apagar_arquivo') {
    const pasta = nomePastaWorkspace(workspace);
    const onde = pasta ? `na pasta ${pasta} do PC` : 'na pasta de trabalho do PC';
    return {
      exigir: true,
      categoria: 'exclusao',
      risco: 'alto',
      motivo: 'Apagar um arquivo é uma ação destrutiva e não pode ser desfeita.',
      descricao: `Apagar o arquivo ${args.caminho} ${onde}.`,
    };
  }
  if (nome === 'instalar_pacote') {
    const nomes = { winget: 'winget', pip: 'pip', npm: 'npm', choco: 'Chocolatey' };
    return {
      exigir: true,
      categoria: 'instalacao',
      risco: 'alto',
      motivo: 'Instalar software muda o PC e pode pedir permissão de administrador.',
      descricao: `Instalar o pacote ${args.pacote} no PC (usando ${nomes[args.gerenciador] || args.gerenciador}).`,
    };
  }
  if (nome === 'melhorar_codigo') {
    const n = Array.isArray(args.alteracoes) ? args.alteracoes.length : 0;
    const resumo = String(args.resumo || '').trim() || 'melhoria no código';
    return {
      exigir: true,
      categoria: 'auto_melhoria',
      risco: 'alto',
      motivo: 'Alterar o próprio código muda o DeepHat. O servidor faz backup, roda os testes e só publica se todos passarem.',
      descricao: `Melhorar o próprio DeepHat: ${resumo} (${n} arquivo${n === 1 ? '' : 's'}; faz backup antes e só publica se os testes passarem).`,
    };
  }
  if (nome === 'executar_comando') {
    const classe = classificarComando(args.comando);
    if (!classe) return { exigir: false };
    const comando = args.comando.length > 500 ? `${args.comando.slice(0, 500)}…` : args.comando;
    return {
      exigir: true,
      categoria: classe.categoria,
      risco: classe.risco,
      motivo: classe.motivo,
      descricao: descreverComandoPerigoso(classe, comando),
    };
  }
  return { exigir: false };
}

export function rotuloFerramenta(nome) {
  return (
    {
      executar_comando: 'Executar comando no PC',
      ler_arquivo: 'Ler arquivo no PC',
      listar_arquivos: 'Listar arquivos no PC',
      escrever_arquivo: 'Escrever arquivo no PC',
      apagar_arquivo: 'Apagar arquivo no PC',
      melhorar_codigo: 'Melhorar o próprio código',
      backup_codeberg: 'Backup no Codeberg',
      trocar_modo: 'Trocar modo de trabalho',
      pesquisar_web: 'Pesquisar na web',
      pesquisar_github: 'Pesquisar no GitHub',
      instalar_pacote: 'Instalar pacote no PC',
      autorizar_operacao: 'Autorizar operação',
      ampliar_escopo: 'Autorização: escopo mudou',
      salvar_memoria: 'Salvar memória',
    }[nome] || nome
  );
}
