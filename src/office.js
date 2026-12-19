// Leitura de arquivos do Office sem serviço pago: .docx (Word) e .xlsx (Excel).
// Os dois formatos são ZIP com XML dentro. Usa só o fflate para abrir o ZIP
// (MIT) e lê o XML com expressões regulares simples, sem executar macros.

import { unzipSync, strFromU8 } from 'fflate';

const ENTIDADES_XML = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodificarXml(texto) {
  return String(texto ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (todo, nome) => {
    const n = String(nome).toLowerCase();
    if (n.startsWith('#x')) {
      const cp = Number.parseInt(n.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : todo;
    }
    if (n.startsWith('#')) {
      const cp = Number.parseInt(n.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : todo;
    }
    return Object.prototype.hasOwnProperty.call(ENTIDADES_XML, n) ? ENTIDADES_XML[n] : todo;
  });
}

function normalizar(texto) {
  return String(texto || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cortar(texto, maxChars, rotulo) {
  const t = String(texto || '');
  if (!maxChars || t.length <= maxChars) return { texto: t, cortado: false };
  return {
    texto: `${t.slice(0, maxChars).trimEnd()}\n\n[${rotulo} cortado no limite de ${maxChars} caracteres]`,
    cortado: true,
  };
}

function abrirZip(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('o arquivo não parece um ZIP do Office (pode estar corrompido)');
  }
  return unzipSync(new Uint8Array(bytes));
}

function lerXml(arquivos, caminho) {
  const dados = arquivos[caminho];
  if (!dados) return null;
  return strFromU8(dados);
}

/**
 * Extrai o texto de um .docx (parágrafos, tabelas, quebras e tabs).
 * Devolve { texto, cortado } ou { texto: '', erro }.
 */
export function extrairTextoDocx(buffer, { maxChars = 12000 } = {}) {
  let arquivos;
  try {
    arquivos = abrirZip(buffer);
  } catch (erro) {
    return { texto: '', erro: String(erro?.message || erro) };
  }
  const xml = lerXml(arquivos, 'word/document.xml');
  if (!xml) return { texto: '', erro: 'o arquivo não tem o conteúdo do Word (word/document.xml)' };
  let texto = xml
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/gi, '')
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/gi, '')
    .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi, (_, t) => decodificarXml(t))
    .replace(/<w:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<w:br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/w:p>\s*(?=<\/w:tc>)/gi, ' ')
    .replace(/<\/w:tc>/gi, ' | ')
    .replace(/<\/w:tr>|<\/w:p>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  texto = decodificarXml(texto);
  texto = normalizar(
    texto
      .split('\n')
      .map((linha) =>
        linha
          .replace(/[ \t]+/g, ' ')
          .replace(/ *\t */g, '\t')
          .replace(/(\s*\|\s*)+$/g, '')
          .trimEnd(),
      )
      .join('\n'),
  );
  if (!texto) return { texto: '', erro: 'o documento Word está vazio ou só tem imagens' };
  const { texto: final, cortado } = cortar(texto, maxChars, 'texto do Word');
  return { texto: final, cortado };
}

function textoDosNos(xml, tag = 't') {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  let saida = '';
  let m;
  while ((m = re.exec(String(xml || '')))) saida += decodificarXml(m[1]);
  return saida;
}

function lerSharedStrings(xml) {
  const lista = [];
  if (!xml) return lista;
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m;
  while ((m = re.exec(xml))) lista.push(textoDosNos(m[1], 't'));
  return lista;
}

function lerRels(xml) {
  const mapa = new Map();
  if (!xml) return mapa;
  const re = /<Relationship\b([^>]*)\/?>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    const id = String(attrs.match(/\bId="([^"]+)"/i)?.[1] || '');
    const alvo = String(attrs.match(/\bTarget="([^"]+)"/i)?.[1] || '');
    if (id && alvo) mapa.set(id, alvo);
  }
  return mapa;
}

function normalizarCaminhoAba(alvo) {
  const t = String(alvo || '').replace(/\\/g, '/').replace(/^\.\.\//, '').replace(/^\/+/, '');
  if (!t) return '';
  return t.startsWith('xl/') ? t : `xl/${t}`;
}

function lerAbas(arquivos) {
  const workbook = lerXml(arquivos, 'xl/workbook.xml') || '';
  const rels = lerRels(lerXml(arquivos, 'xl/_rels/workbook.xml.rels'));
  const abas = [];
  const re = /<sheet\b([^>]*)\/?>/gi;
  let m;
  while ((m = re.exec(workbook))) {
    const attrs = m[1];
    const nome = decodificarXml(String(attrs.match(/\bname="([^"]*)"/i)?.[1] || `Aba ${abas.length + 1}`));
    const rid = String(attrs.match(/\br:id="([^"]+)"/i)?.[1] || '');
    let caminho = rid && rels.has(rid) ? normalizarCaminhoAba(rels.get(rid)) : '';
    if (!caminho || !arquivos[caminho]) caminho = `xl/worksheets/sheet${abas.length + 1}.xml`;
    if (arquivos[caminho]) abas.push({ nome, caminho });
  }
  if (abas.length) return abas;
  return Object.keys(arquivos)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((caminho, i) => ({ nome: `Aba ${i + 1}`, caminho }));
}

function valorDaCelula(attrs, interno, shared) {
  const tipo = String(attrs.match(/\bt="([^"]+)"/i)?.[1] || '').toLowerCase();
  if (tipo === 'inlinestr') return textoDosNos(interno, 't');
  if (tipo === 's') {
    const v = String(interno.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i)?.[1] || '').trim();
    const idx = Number.parseInt(v, 10);
    return Number.isFinite(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
  }
  const v = interno.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i)?.[1];
  if (v === undefined) return '';
  const bruto = decodificarXml(String(v).trim());
  if (tipo === 'b') return bruto === '1' ? 'VERDADEIRO' : 'FALSO';
  if (tipo === 'str' || tipo === 'e') return bruto;
  return bruto;
}

function linhasDaAba(xml, shared) {
  const linhas = [];
  const reLinha = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let mr;
  while ((mr = reLinha.exec(xml))) {
    const celulas = [];
    const reCel = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let mc;
    while ((mc = reCel.exec(mr[1]))) {
      const attrs = mc[1] || '';
      const interno = mc[2] || '';
      const valor = valorDaCelula(attrs, interno, shared).replace(/\s*\n\s*/g, ' ').trim();
      celulas.push(valor);
    }
    while (celulas.length && celulas[celulas.length - 1] === '') celulas.pop();
    if (celulas.some((c) => c !== '')) linhas.push(celulas.join(' | '));
  }
  return linhas;
}

/**
 * Extrai as abas e linhas de um .xlsx, em texto legível.
 * Devolve { texto, abas, linhas, cortado } ou { texto: '', erro }.
 */
export function extrairTextoXlsx(buffer, { maxChars = 12000, maxLinhasPorAba = 200 } = {}) {
  let arquivos;
  try {
    arquivos = abrirZip(buffer);
  } catch (erro) {
    return { texto: '', erro: String(erro?.message || erro) };
  }
  if (!arquivos['xl/workbook.xml'] && !Object.keys(arquivos).some((k) => /^xl\/worksheets\//i.test(k))) {
    return { texto: '', erro: 'o arquivo não tem planilhas do Excel (xl/workbook.xml)' };
  }
  const shared = lerSharedStrings(lerXml(arquivos, 'xl/sharedStrings.xml'));
  const abas = lerAbas(arquivos);
  if (!abas.length) return { texto: '', erro: 'não encontrei abas na planilha' };

  const partes = [];
  let totalLinhas = 0;
  let cortado = false;
  let acumulado = 0;
  const limiteChars = maxChars > 0 ? maxChars * 2 : 0;
  let omitiuLinhas = false;
  for (const aba of abas) {
    const xml = lerXml(arquivos, aba.caminho);
    if (!xml) continue;
    let linhas = linhasDaAba(xml, shared);
    if (linhas.length > maxLinhasPorAba) {
      omitiuLinhas = true;
      linhas = linhas.slice(0, maxLinhasPorAba);
    }
    const bloco = [`## Aba: ${aba.nome}`, ...(linhas.length ? linhas : ['(aba vazia)'])].join('\n');
    partes.push(bloco);
    totalLinhas += linhas.length;
    acumulado += bloco.length;
    if (limiteChars && acumulado > limiteChars) {
      cortado = true;
      break;
    }
  }
  let texto = normalizar(partes.join('\n\n'));
  if (!texto) return { texto: '', erro: 'as abas do Excel estão vazias' };
  if (omitiuLinhas) texto += '\n\n[mais linhas foram omitidas para caber no limite]';
  const { texto: final, cortado: cortou } = cortar(texto, maxChars, 'texto da planilha');
  return { texto: final, abas: abas.length, linhas: totalLinhas, cortado: cortado || cortou };
}
