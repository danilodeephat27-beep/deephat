// OCR grátis e local para imagens: usa tesseract.js (WebAssembly, licença
// Apache-2.0), sem chave e sem serviço pago. A biblioteca é carregada só
// quando chega uma imagem; se não estiver instalada, devolve um aviso claro
// em vez de quebrar o resto do DeepHat.

const MAGICOS = [
  { ext: ['png'], teste: (b) => b.length >= 64 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b.includes(Buffer.from('IHDR')) },
  { ext: ['jpg', 'jpeg'], teste: (b) => b.length >= 64 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: ['gif'], teste: (b) => b.length >= 30 && b.subarray(0, 3).toString('latin1') === 'GIF' },
  { ext: ['bmp'], teste: (b) => b.length >= 30 && b[0] === 0x42 && b[1] === 0x4d },
  { ext: ['webp'], teste: (b) => b.length >= 30 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { ext: ['tif', 'tiff'], teste: (b) => b.length >= 30 && ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d)) },
];

export const EXTENSOES_OCR = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tif', 'tiff']);
export const EXTENSOES_IMAGEM_SEM_OCR = new Set(['svg', 'heic', 'heif', 'ico']);

function extensao(nome) {
  const m = String(nome || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

export function imagemCompativelComOcr(nome, buffer) {
  const ext = extensao(nome);
  if (EXTENSOES_IMAGEM_SEM_OCR.has(ext)) return { ok: false, motivo: 'formato' };
  if (ext && !EXTENSOES_OCR.has(ext)) return { ok: false, motivo: 'formato' };
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  const candidatos = ext ? MAGICOS.filter((m) => m.ext.includes(ext)) : MAGICOS;
  if (candidatos.some((m) => m.teste(bytes))) return { ok: true };
  return { ok: false, motivo: 'invalida' };
}

export function normalizarTextoOcr(texto) {
  return String(texto || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((linha) => linha.replace(/\s+/g, ' ').trim())
    .filter((linha) => linha && /[A-Za-zÀ-ÿ0-9]/.test(linha))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function mensagemFalha(erro) {
  const msg = String(erro?.message || erro || '').slice(0, 160);
  return `Não consegui ler o texto da imagem agora (${msg}). Envie uma imagem mais nítida, em PNG ou JPG, ou digite o texto.`;
}

/**
 * Reconhece o texto de uma imagem (Buffer). Nunca lança erro: devolve
 * { texto } quando dá certo ou { texto: '', mensagem, indisponivel? }.
 * Opções: { config, logger, carregarTesseract } (carregarTesseract é usado nos testes).
 */
export async function reconhecerTextoImagem(buffer, { config = {}, logger = console, carregarTesseract, nome = '' } = {}) {
  const cfg = config.ocr || {};
  const limiteChars = Math.max(200, Number(config.anexoTextoMaxChars) || 12000);
  if (cfg.habilitado === false) {
    return {
      texto: '',
      indisponivel: true,
      mensagem: 'O OCR está desligado neste servidor (OCR_ENABLED=0). Envie uma imagem em PDF com texto ou digite o texto.',
    };
  }
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!bytes.length) return { texto: '', mensagem: 'A imagem está vazia e não tem texto para ler.' };
  const compat = imagemCompativelComOcr(nome, bytes);
  if (!compat.ok) {
    return {
      texto: '',
      mensagem:
        compat.motivo === 'formato'
          ? 'Este formato de imagem não é suportado pelo OCR. Envie PNG ou JPG, ou digite o texto.'
          : 'Não consegui ler a imagem: o arquivo parece inválido ou corrompido. Envie uma imagem em PNG ou JPG.',
    };
  }

  let Tesseract;
  try {
    Tesseract = carregarTesseract ? await carregarTesseract() : await import('tesseract.js');
  } catch (erro) {
    logger?.warn?.(`[ocr] tesseract.js indisponível: ${erro?.message || erro}`);
    return {
      texto: '',
      indisponivel: true,
      mensagem:
        'O OCR não está disponível neste servidor (a biblioteca tesseract.js não está instalada). Envie o texto digitado ou um PDF com texto; o resto do DeepHat continua funcionando.',
    };
  }
  const criarWorker = Tesseract?.createWorker || Tesseract?.default?.createWorker;
  if (typeof criarWorker !== 'function') {
    return { texto: '', indisponivel: true, mensagem: 'O OCR não está disponível neste servidor (tesseract.js sem createWorker).' };
  }

  const linguagens = String(cfg.linguagens || 'por+eng');
  const timeoutMs = Math.max(2000, Number(cfg.timeoutMs) || 45000);
  let worker = null;
  let temporizador = null;
  const trabalho = (async () => {
    worker = await criarWorker(linguagens, 1, {
      ...(cfg.cachePath ? { cachePath: cfg.cachePath } : {}),
      logger: () => {},
    });
    const resultado = await worker.recognize(bytes);
    return String(resultado?.data?.text || '');
  })();

  try {
    const tempoEsgotado = new Promise((_, rejeitar) => {
      temporizador = setTimeout(() => {
        const e = new Error(`tempo esgotado (${Math.round(timeoutMs / 1000)} s)`);
        e.name = 'OcrTimeout';
        rejeitar(e);
      }, timeoutMs);
    });
    const bruto = await Promise.race([trabalho, tempoEsgotado]);
    const texto = normalizarTextoOcr(bruto);
    if (!texto) {
      return {
        texto: '',
        mensagem:
          'Não encontrei texto legível na imagem (pode estar sem texto, escura, tremida ou com letra pequena). Envie uma imagem mais nítida ou digite o texto; não vou inventar o conteúdo.',
      };
    }
    if (texto.length > limiteChars) {
      return { texto: `${texto.slice(0, limiteChars).trimEnd()}\n\n[texto do OCR cortado no limite de ${limiteChars} caracteres]` };
    }
    return { texto };
  } catch (erro) {
    if (erro?.name === 'OcrTimeout') {
      logger?.warn?.(`[ocr] tempo esgotado (${timeoutMs} ms)`);
      return {
        texto: '',
        mensagem: `O OCR passou do tempo limite de ${Math.round(timeoutMs / 1000)} s e foi cancelado. Em imagem muito grande ou no servidor pequeno isso pode acontecer; reduza a imagem, envie em PNG/JPG menor ou digite o texto.`,
      };
    }
    logger?.warn?.(`[ocr] falhou: ${erro?.message || erro}`);
    return { texto: '', mensagem: mensagemFalha(erro) };
  } finally {
    clearTimeout(temporizador);
    try {
      if (worker?.terminate) await worker.terminate();
    } catch {
      /* worker já terminou */
    }
  }
}
