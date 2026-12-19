const API = 'https://api.github.com';

function validarRepo(repo) {
  const r = String(repo || '').trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r)) {
    throw new Error('Repositório inválido. Use o formato "dono/repositorio", por exemplo "nodejs/node".');
  }
  return r;
}

function normalizarCaminho(caminho) {
  const c = String(caminho || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!c) return '';
  const partes = c.split('/');
  if (partes.some((p) => p === '..' || p === '.' || p === '')) {
    throw new Error('Caminho inválido dentro do repositório.');
  }
  if (c.length > 300) throw new Error('Caminho muito longo.');
  return c;
}

async function chamarGitHub(caminhoApi, { token, raw = false, apiBase = API, metodo = 'GET', corpo } = {}) {
  const headers = {
    'User-Agent': 'DeepHat',
    Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (corpo !== undefined) headers['Content-Type'] = 'application/json';
  let resp;
  try {
    resp = await fetch(`${apiBase}${caminhoApi}`, {
      method: metodo,
      headers,
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error('Não consegui falar com a API do GitHub agora. Verifique a internet do servidor.');
  }
  if (resp.status === 404) {
    throw new Error('Repositório, arquivo ou recurso não encontrado no GitHub (ou é privado e o GITHUB_TOKEN não tem acesso).');
  }
  if (resp.status === 401) throw new Error('GITHUB_TOKEN inválido ou expirado.');
  if (resp.status === 403) {
    const restante = resp.headers.get('x-ratelimit-remaining');
    if (restante === '0') {
      throw new Error('Limite de requisições do GitHub atingido. Tente em alguns minutos ou configure GITHUB_TOKEN.');
    }
    throw new Error('O GitHub recusou o acesso (HTTP 403). Talvez o GITHUB_TOKEN não tenha permissão para este recurso.');
  }
  if (!resp.ok) {
    let detalhe = '';
    try {
      const erro = await resp.json();
      detalhe = erro?.message ? ` (${String(erro.message).slice(0, 200)})` : '';
    } catch {
      /* sem detalhe */
    }
    throw new Error(`O GitHub respondeu HTTP ${resp.status}${detalhe}.`);
  }
  return raw ? resp : resp.json();
}

function refDaBranch(branch) {
  return String(branch || 'main')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

/**
 * Publica arquivos (texto) no GitHub como um commit novo na branch, sem usar
 * git local: cria blobs, árvore, commit e atualiza a referência via API.
 * Usado pela auto-melhoria, somente depois de a confirmação e os testes passarem.
 */
export async function publicarNoGitHub({ repo, branch = 'main', mensagem, arquivos, token, apiBase = API }) {
  const repoValido = validarRepo(repo);
  if (!token) throw new Error('GITHUB_TOKEN não está configurado no servidor.');
  if (!Array.isArray(arquivos) || arquivos.length === 0) throw new Error('Nenhum arquivo para publicar.');
  const branchLimpa = String(branch || 'main').trim() || 'main';
  const opcoes = { token, apiBase };

  const ref = await chamarGitHub(`/repos/${repoValido}/git/ref/heads/${refDaBranch(branchLimpa)}`, opcoes);
  const commitBase = ref?.object?.sha;
  if (!commitBase) throw new Error(`Não consegui ler a branch ${branchLimpa} do repositório ${repoValido}.`);
  const commitPai = await chamarGitHub(`/repos/${repoValido}/git/commits/${commitBase}`, opcoes);
  const treeBase = commitPai?.tree?.sha;
  if (!treeBase) throw new Error('Não consegui ler a árvore do commit atual do GitHub.');

  const tree = [];
  for (const arquivo of arquivos) {
    const caminho = normalizarCaminho(arquivo.caminho);
    if (!caminho) throw new Error('Caminho de arquivo vazio.');
    const blob = await chamarGitHub(`/repos/${repoValido}/git/blobs`, {
      ...opcoes,
      metodo: 'POST',
      corpo: { content: String(arquivo.conteudo ?? ''), encoding: 'utf-8' },
    });
    tree.push({ path: caminho, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const novaTree = await chamarGitHub(`/repos/${repoValido}/git/trees`, {
    ...opcoes,
    metodo: 'POST',
    corpo: { base_tree: treeBase, tree },
  });
  const novoCommit = await chamarGitHub(`/repos/${repoValido}/git/commits`, {
    ...opcoes,
    metodo: 'POST',
    corpo: { message: String(mensagem || 'Auto-melhoria do DeepHat'), tree: novaTree.sha, parents: [commitBase] },
  });
  try {
    await chamarGitHub(`/repos/${repoValido}/git/refs/heads/${refDaBranch(branchLimpa)}`, {
      ...opcoes,
      metodo: 'PATCH',
      corpo: { sha: novoCommit.sha, force: false },
    });
  } catch (erro) {
    const msg = String(erro?.message || '');
    if (/HTTP 422|HTTP 409/.test(msg)) {
      throw new Error(`A branch ${branchLimpa} mudou no GitHub enquanto a melhoria rodava. Nada foi publicado; tente de novo.`);
    }
    throw erro;
  }
  return {
    repo: repoValido,
    branch: branchLimpa,
    sha: novoCommit.sha,
    url: `https://github.com/${repoValido}/commit/${novoCommit.sha}`,
    arquivos: tree.map((t) => t.path),
  };
}

