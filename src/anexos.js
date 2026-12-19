import path from 'node:path';

// Anexos aceitos pelo chat: PDF, imagem, vídeo, texto, Word (.docx) e Excel (.xlsx).
// PDF, texto, Word e Excel têm o conteúdo extraído e enviado ao modelo; imagem
// passa por OCR local e o texto reconhecido vai junto; vídeo é guardado e
// avisado no contexto (o modelo não analisa o conteúdo).

const EXTENSOES_TEXTO = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'log', 'yaml', 'yml',
  'ini', 'toml', 'cfg', 'conf', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py',
  'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'html', 'htm',
  'css', 'scss', 'sql', 'sh', 'bash', 'bat', 'cmd', 'ps1', 'srt', 'vtt',
]);
const EXT_IMAGEM = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'tif', 'tiff', 'ico']);
const EXT_VIDEO = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'mpeg', 'mpg', '3gp', 'wmv']);
const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const DESCRICAO_TIPOS_ACEITOS =
  'PDF, imagem (png, jpg, gif, webp, bmp), vídeo (mp4, webm, mov, mkv, avi), texto (txt, md, csv, json, xml, log, código etc.), Word (.docx) ou Excel (.xlsx)';

export function classificarAnexo(nome = '', tipo = '') {
  const ext = path.extname(String(nome || '')).slice(1).toLowerCase();
  const mime = String(tipo || '').toLowerCase().split(';')[0].trim();
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'docx' || mime === MIME_DOCX) return 'word';
  if (ext === 'xlsx' || mime === MIME_XLSX) return 'excel';
  if (mime.startsWith('image/') || EXT_IMAGEM.has(ext)) return 'imagem';
  if (mime.startsWith('video/') || EXT_VIDEO.has(ext)) return 'video';
  if (mime.startsWith('text/') || EXTENSOES_TEXTO.has(ext)) return 'texto';
  return null;
}

export function nomeOriginalLimpo(nome) {
  const base = path.basename(String(nome || 'arquivo')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (base || 'arquivo').slice(0, 180);
}

// Nome seguro para gravar no PC dentro da pasta de trabalho (sem acentos,
// sem barras e sem caracteres especiais) com um prefixo curto do id para não
// sobrescrever outro anexo com o mesmo nome.
export function nomeParaPc(id, nome) {
  const semAcento = nomeOriginalLimpo(nome)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  const limpo =
    semAcento
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._]+/, '')
      .replace(/_+(\.[A-Za-z0-9]+)?$/, '$1')
      .slice(0, 100) || 'arquivo';
  return `${String(id || '').slice(0, 8)}-${limpo}`;
}

export function extensaoSegura(nome, tipo = '') {
  const ext = path.extname(String(nome || '')).slice(1).toLowerCase();
  if (/^[a-z0-9]{1,10}$/.test(ext)) return `.${ext}`;
  const mapa = { pdf: '.pdf', imagem: '.img', video: '.mp4', texto: '.txt', word: '.docx', excel: '.xlsx' };
  return mapa[classificarAnexo(nome, tipo)] || '.bin';
}

export function formatarTamanho(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function normalizarTexto(texto) {
  return String(texto || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extrairTextoPdf(buffer, { maxChars = 12000 } = {}) {
  let doc = null;
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    doc = await getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0,
    }).promise;
    const partes = [];
    let acumulado = 0;
    for (let p = 1; p <= doc.numPages; p++) {
      const pagina = await doc.getPage(p);
      const conteudo = await pagina.getTextContent();
      const texto = (conteudo.items || [])
        .map((item) => (typeof item?.str === 'string' ? item.str : ''))
        .join(' ');
      const limpo = normalizarTexto(texto);
      if (!limpo) continue;
      partes.push(limpo);
      acumulado += limpo.length;
      if (acumulado > maxChars * 2) break;
    }
    const completo = partes.join('\n\n').trim();
    if (!completo) return { texto: '', paginas: doc.numPages };
    const cortado = completo.length > maxChars;
    const texto = cortado
      ? `${completo.slice(0, maxChars)}\n\n[texto do PDF cortado no limite de ${maxChars} caracteres]`
      : completo;
    return { texto, paginas: doc.numPages };
  } catch (erro) {
    return { texto: '', paginas: 0, erro: erro?.message || 'falha ao ler o PDF' };
  } finally {
    try {
      await doc?.destroy();
    } catch {
      /* já fechado */
    }
  }
}

export function extrairTextoSimples(buffer, { maxChars = 12000 } = {}) {
  const bruto = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (bruto.includes(0)) {
    return { texto: '', erro: 'o arquivo parece ser binário, não texto' };
  }
  const texto = normalizarTexto(bruto.toString('utf8').replace(/^\uFEFF/, ''));
  if (texto.length <= maxChars) return { texto };
  return { texto: `${texto.slice(0, maxChars)}\n\n[texto do anexo cortado no limite de ${maxChars} caracteres]` };
}

// Monta o bloco que vai no contexto do modelo junto com a mensagem do Danilo.
export function blocoParaModeloAnexo(anexo, { textoMaxChars = 12000 } = {}) {
  const categoria = anexo.categoria;
  const rotulo = { pdf: 'PDF', imagem: 'imagem', video: 'vídeo', texto: 'texto', word: 'Word (.docx)', excel: 'Excel (.xlsx)' }[categoria] || 'arquivo';
  const partes = [`[Anexo "${anexo.nome}" (${rotulo}, ${formatarTamanho(anexo.tamanho)})]`];
  if (anexo.pc_caminho) partes.push(`Salvo no PC em: ${anexo.pc_caminho}.`);
  else if (anexo.pc_erro) partes.push(`Não foi possível salvar no PC: ${anexo.pc_erro}.`);
  if (categoria === 'imagem') {
    if (anexo.texto) {
      partes.push(
        `Texto reconhecido da imagem por OCR (pode ter erros de leitura; confira nomes, números e palavras estranhas):\n"""\n${String(anexo.texto).slice(0, textoMaxChars)}\n"""`,
      );
      partes.push(
        'Use esse texto para responder ao que o Danilo pediu. Diga que o texto veio do OCR da imagem e que pode conter erros; não invente nada que não esteja no texto reconhecido.',
      );
    } else {
      const motivo = anexo.aviso ? ` Motivo: ${anexo.aviso}` : '';
      partes.push(
        `É uma imagem, mas o texto não pôde ser lido.${motivo} A imagem foi recebida e salva. Avise o Danilo em uma frase que não conseguiu ler o texto da imagem, repita o motivo se houver e não invente o que aparece nela.`,
      );
    }
  } else if (categoria === 'video') {
    partes.push(
      'É um vídeo. Vídeos não são analisados: avise o Danilo em uma frase que o vídeo foi recebido e salvo, mas que você não consegue analisar o conteúdo. Não invente o que acontece no vídeo.',
    );
  } else if (anexo.texto) {
    const origem = categoria === 'word' ? 'Texto extraído do arquivo Word' : categoria === 'excel' ? 'Conteúdo extraído da planilha Excel (abas e linhas)' : 'Texto extraído do anexo';
    partes.push(`${origem}:\n"""\n${String(anexo.texto).slice(0, textoMaxChars)}\n"""`);
  } else if (anexo.aviso) {
    partes.push(
      `${anexo.aviso} Avise o Danilo sobre isso e peça o texto ou outra versão do arquivo se precisar do conteúdo; não invente o conteúdo do arquivo.`,
    );
  } else {
    partes.push('Não há texto disponível deste anexo. Não invente o conteúdo.');
  }
  return partes.join(' ');
}
