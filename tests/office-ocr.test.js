import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import {
  ambientesParaFechar,
  criarAmbiente,
  criarCliente,
  SENHA_TESTE,
  texto,
} from './helpers.js';
import { after } from 'node:test';
import { carregarConfig } from '../src/config.js';
import { classificarAnexo, DESCRICAO_TIPOS_ACEITOS, blocoParaModeloAnexo, extrairTextoSimples } from '../src/anexos.js';
import { decodificarXml, extrairTextoDocx, extrairTextoXlsx } from '../src/office.js';
import {
  imagemCompativelComOcr,
  normalizarTextoOcr,
  reconhecerTextoImagem,
} from '../src/ocr.js';

after(async () => {
  for (const amb of [...ambientesParaFechar]) {
    await amb.fechar().catch(() => {});
  }
});

const baseConfig = {
  APP_PASSWORD: 'senha-boa-123',
  AGENT_TOKEN: 'token-bom-com-20-caracteres',
};

function zipar(arquivos) {
  const mapa = {};
  for (const [nome, conteudo] of Object.entries(arquivos)) mapa[nome] = strToU8(conteudo);
  return Buffer.from(zipSync(mapa));
}

function criarDocx({ paragrafos = ['Relatorio &amp; metas', 'Linha com acao: café'], tabela = true } = {}) {
  const corpo = paragrafos.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('');
  const tbl = tabela
    ? '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Coluna A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Coluna B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    : '';
  return zipar({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${corpo}${tbl}</w:body></w:document>`,
  });
}

function criarXlsx() {
  return zipar({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'xl/workbook.xml':
      '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Vendas" sheetId="1" r:id="rId1"/><sheet name="Notas" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml':
      '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3"><si><t>Produto</t></si><si><t>Café &amp; Leite</t></si><si><t>Valor</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>12.5</v></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml':
      '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Notas</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>',
  });
}

const PNG_VALIDO_FALSO = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('IHDR'),
  Buffer.alloc(80),
]);

test('classificação: aceita .docx e .xlsx e mantém o resto; .doc/.xls antigos são recusados com clareza', () => {
  assert.equal(classificarAnexo('relatorio.docx', 'application/octet-stream'), 'word');
  assert.equal(classificarAnexo('planilha.xlsx', ''), 'excel');
  assert.equal(
    classificarAnexo('x.bin', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    'word',
  );
  assert.equal(
    classificarAnexo('y.bin', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    'excel',
  );
  assert.equal(classificarAnexo('antigo.doc', 'application/msword'), null);
  assert.equal(classificarAnexo('antigo.xls', 'application/vnd.ms-excel'), null);
  assert.match(DESCRICAO_TIPOS_ACEITOS, /Word \(\.docx\)/);
  assert.match(DESCRICAO_TIPOS_ACEITOS, /Excel \(\.xlsx\)/);
  assert.match(DESCRICAO_TIPOS_ACEITOS, /imagem \(png, jpg, gif, webp, bmp\)/);
});

test('decodificarXml e texto simples: entidades e csv/md/txt', () => {
  assert.equal(decodificarXml('Café &amp; Leite &#233; &lt;bom&gt;'), 'Café & Leite é <bom>');
  const csv = extrairTextoSimples(Buffer.from('nome,valor\ncafe,10\nleite,12\n'));
  assert.match(csv.texto, /nome,valor\ncafe,10\nleite,12/);
  const md = extrairTextoSimples(Buffer.from('# Título\n\n- item 1\n- item 2'));
  assert.match(md.texto, /# Título/);
  const txt = extrairTextoSimples(Buffer.from(Buffer.from([0x41, 0x00, 0x42])), {});
  assert.match(txt.erro, /binário/);
  assert.ok(txt.erro, 'buffer com zero é tratado como binário');
});

test('Word (.docx): extrai parágrafos, tabela, acentos e entidades; corta no limite e avisa arquivo inválido', () => {
  const docx = criarDocx();
  const r = extrairTextoDocx(docx);
  assert.match(r.texto, /Relatorio & metas/);
  assert.match(r.texto, /Linha com acao: café/);
  assert.match(r.texto, /Coluna A \| Coluna B/);
  assert.equal(r.cortado, false);

  const curto = extrairTextoDocx(docx, { maxChars: 20 });
  assert.equal(curto.cortado, true);
  assert.match(curto.texto, /cortado no limite de 20 caracteres/);

  const invalido = extrairTextoDocx(Buffer.from('isto nao e um zip'));
  assert.equal(invalido.texto, '');
  assert.match(invalido.erro, /ZIP do Office/);

  const semDocumento = extrairTextoDocx(zipar({ 'outra.xml': '<a/>' }));
  assert.equal(semDocumento.texto, '');
  assert.match(semDocumento.erro, /word\/document\.xml/);

  const vazio = extrairTextoDocx(criarDocx({ paragrafos: [], tabela: false }));
  assert.equal(vazio.texto, '');
  assert.match(vazio.erro, /vazio|só tem imagens/);
});

test('Excel (.xlsx): extrai abas, cabeçalhos e linhas em texto legível; corta e avisa arquivo inválido', () => {
  const r = extrairTextoXlsx(criarXlsx());
  assert.match(r.texto, /^## Aba: Vendas/);
  assert.match(r.texto, /Produto \| Valor/);
  assert.match(r.texto, /Café & Leite \| 12\.5/);
  assert.match(r.texto, /## Aba: Notas/);
  assert.match(r.texto, /Notas \| VERDADEIRO/);
  assert.equal(r.abas, 2);
  assert.equal(r.linhas, 3);

  const curto = extrairTextoXlsx(criarXlsx(), { maxChars: 30 });
  assert.equal(curto.cortado, true);
  assert.match(curto.texto, /cortado no limite de 30 caracteres/);

  const poucasLinhas = extrairTextoXlsx(criarXlsx(), { maxLinhasPorAba: 1 });
  assert.match(poucasLinhas.texto, /mais linhas foram omitidas/);

  const invalido = extrairTextoXlsx(Buffer.from('nao e planilha'));
  assert.equal(invalido.texto, '');
  assert.match(invalido.erro, /ZIP do Office/);

  const semAbas = extrairTextoXlsx(zipar({ 'outra.xml': '<a/>' }));
  assert.equal(semAbas.texto, '');
  assert.match(semAbas.erro, /não tem planilhas do Excel/);
});

test('OCR: normaliza texto e reconhece com tesseract falso; nunca lança erro e encerra o worker', async () => {
  assert.equal(normalizarTextoOcr('  Ola   mundo  \n\n---\n Linha\t2  \n'), 'Ola mundo\nLinha 2');
  assert.equal(normalizarTextoOcr('  \n---\n'), '');

  let terminou = false;
  const fakeTesseract = {
    createWorker: async (langs, oem) => {
      assert.equal(langs, 'por+eng');
      assert.equal(oem, 1);
      return {
        recognize: async () => ({ data: { text: '  Ola   mundo\n\n---\nLinha 2 ' } }),
        terminate: async () => {
          terminou = true;
        },
      };
    },
  };
  const config = carregarConfig({ ...baseConfig });
  const r = await reconhecerTextoImagem(PNG_VALIDO_FALSO, {
    config,
    nome: 'print.png',
    carregarTesseract: async () => fakeTesseract,
  });
  assert.equal(r.texto, 'Ola mundo\nLinha 2');
  assert.equal(terminou, true, 'worker do OCR foi encerrado');

  // Texto reconhecido entra no bloco do modelo com o aviso de erros do OCR.
  const bloco = blocoParaModeloAnexo(
    { nome: 'print.png', categoria: 'imagem', tamanho: 1200, texto: r.texto },
    { textoMaxChars: 4000 },
  );
  assert.match(bloco, /Texto reconhecido da imagem por OCR/);
  assert.match(bloco, /pode ter erros de leitura/);
  assert.match(bloco, /Ola mundo/);
  assert.match(bloco, /não invente nada que não esteja no texto reconhecido/);
});

test('OCR: biblioteca ausente, desligado, formato não suportado, imagem inválida, sem texto, erro e tempo esgotado', async () => {
  const config = carregarConfig({ ...baseConfig });
  const semLib = await reconhecerTextoImagem(PNG_VALIDO_FALSO, {
    config,
    nome: 'print.png',
    carregarTesseract: async () => {
      throw new Error("Cannot find package 'tesseract.js'");
    },
    logger: { warn() {} },
  });
  assert.equal(semLib.texto, '');
  assert.equal(semLib.indisponivel, true);
  assert.match(semLib.mensagem, /OCR não está disponível neste servidor/);
  assert.match(semLib.mensagem, /tesseract\.js/);

  const desligado = await reconhecerTextoImagem(PNG_VALIDO_FALSO, {
    config: carregarConfig({ ...baseConfig, OCR_ENABLED: '0' }),
    nome: 'print.png',
    carregarTesseract: async () => fakeTesseractVazio(),
  });
  assert.equal(desligado.indisponivel, true);
  assert.match(desligado.mensagem, /OCR está desligado neste servidor/);

  const svg = await reconhecerTextoImagem(Buffer.from('<svg></svg>'), { config, nome: 'icone.svg' });
  assert.equal(svg.texto, '');
  assert.match(svg.mensagem, /formato de imagem não é suportado pelo OCR/);

  let chamouTesseract = false;
  const invalida = await reconhecerTextoImagem(Buffer.from('nao e imagem'), {
    config,
    nome: 'falsa.png',
    carregarTesseract: async () => {
      chamouTesseract = true;
      return fakeTesseractVazio();
    },
  });
  assert.equal(invalida.texto, '');
  assert.equal(chamouTesseract, false, 'imagem inválida nem carrega o OCR');
  assert.match(invalida.mensagem, /arquivo parece inválido ou corrompido/);

  const vazia = await reconhecerTextoImagem(PNG_VALIDO_FALSO, {
    config,
    nome: 'print.png',
    carregarTesseract: async () => fakeTesseractVazio(),
  });
  assert.equal(vazia.texto, '');
  assert.match(vazia.mensagem, /Não encontrei texto legível na imagem/);
  assert.match(vazia.mensagem, /não vou inventar o conteúdo/);

  const comErro = await reconhecerTextoImagem(PNG_VALIDO_FALSO, {
    config,
    nome: 'print.png',
    carregarTesseract: async () => ({
      createWorker: async () => ({
        recognize: async () => {
          throw new Error('memória insuficiente');
        },
        terminate: async () => {},
      }),
    }),
    logger: { warn() {} },
  });
  assert.equal(comErro.texto, '');
  assert.match(comErro.mensagem, /Não consegui ler o texto da imagem agora \(memória insuficiente\)/);

  // Tempo esgotado (usa timeout mínimo de 2 s).
  let terminou = false;
  const inicio = Date.now();
  const lento = await reconhecerTextoImagem(PNG_VALIDO_FALSO, {
    config: { ...config, ocr: { ...config.ocr, timeoutMs: 2000 } },
    nome: 'print.png',
    carregarTesseract: async () => ({
      createWorker: async () => ({
        recognize: () => new Promise(() => {}),
        terminate: async () => {
          terminou = true;
        },
      }),
    }),
    logger: { warn() {} },
  });
  assert.equal(lento.texto, '');
  assert.match(lento.mensagem, /OCR passou do tempo limite de 2 s/);
  assert.match(lento.mensagem, /reduza a imagem/);
  assert.ok(Date.now() - inicio >= 1900);
  assert.equal(terminou, true);

  assert.equal(imagemCompativelComOcr('foto.jpg', PNG_VALIDO_FALSO).ok, false);
  assert.equal(imagemCompativelComOcr('foto.heic', PNG_VALIDO_FALSO).motivo, 'formato');
});

function fakeTesseractVazio() {
  return {
    createWorker: async () => ({
      recognize: async () => ({ data: { text: '  \n---\n ' } }),
      terminate: async () => {},
    }),
  };
}

test('config: limites de imagem e OCR com padrões seguros e OCR_LANG validada', () => {
  const cfg = carregarConfig({ ...baseConfig });
  assert.equal(cfg.anexosImagemMaxBytes, 5 * 1024 * 1024);
  assert.equal(cfg.ocr.habilitado, true);
  assert.equal(cfg.ocr.linguagens, 'por+eng');
  assert.equal(cfg.ocr.timeoutMs, 45_000);
  assert.throws(() => carregarConfig({ ...baseConfig, OCR_LANG: 'pt-br!' }), /OCR_LANG inválida/);
  const custom = carregarConfig({ ...baseConfig, OCR_ENABLED: '0', OCR_LANG: 'eng', OCR_TIMEOUT_MS: '9000', ATTACH_IMAGE_MAX_MB: '2' });
  assert.equal(custom.ocr.habilitado, false);
  assert.equal(custom.ocr.linguagens, 'eng');
  assert.equal(custom.ocr.timeoutMs, 9000);
  assert.equal(custom.anexosImagemMaxBytes, 2 * 1024 * 1024);
});

async function upload(base, cliente, nome, bytes, tipo = 'application/octet-stream') {
  const resp = await fetch(`${base}/api/anexos?nome=${encodeURIComponent(nome)}`, {
    method: 'POST',
    headers: { 'Content-Type': tipo, ...(cliente.cookie ? { Cookie: cliente.cookie } : {}) },
    body: bytes,
  });
  const dados = await resp.json().catch(() => null);
  return { status: resp.status, dados };
}

test('fluxo no chat: Word, Excel, csv e md sobem, entram no contexto do modelo e podem ser baixados', async () => {
  const amb = await criarAmbiente({ handler: () => texto('Li os anexos.'), env: { SUMMARY_EVERY: '1000' } });
  try {
    const cliente = criarCliente(amb.base);
    let r = await cliente.post('/api/login', { senha: SENHA_TESTE });
    assert.equal(r.status, 200);
    assert.equal(r.dados.anexos.maxImagemMb, 5);
    r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;

    const docx = criarDocx();
    const xlsx = criarXlsx();
    const upW = await upload(amb.base, cliente, 'relatorio.docx', docx, 'application/octet-stream');
    assert.equal(upW.status, 201);
    assert.equal(upW.dados.anexo.categoria, 'word');
    assert.equal(upW.dados.anexo.temTexto, true);
    assert.equal(upW.dados.anexo.aviso, '');

    const upX = await upload(amb.base, cliente, 'vendas.xlsx', xlsx, 'application/octet-stream');
    assert.equal(upX.status, 201);
    assert.equal(upX.dados.anexo.categoria, 'excel');
    assert.equal(upX.dados.anexo.temTexto, true);

    const upCsv = await upload(amb.base, cliente, 'dados.csv', Buffer.from('nome,valor\ncafe,10\n'), 'text/csv');
    assert.equal(upCsv.status, 201);
    const upMd = await upload(amb.base, cliente, 'notas.md', Buffer.from('# Notas\n\nRevisar backup.'), 'text/markdown');
    assert.equal(upMd.status, 201);

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, {
      conteudo: 'Leia os quatro anexos e resuma.',
      anexos: [upW.dados.anexo.id, upX.dados.anexo.id, upCsv.dados.anexo.id, upMd.dados.anexo.id],
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.mensagens.at(-1).conteudo, 'Li os anexos.');
    const msg = amb.fake.chamadas[0].body.messages.at(-1).content;
    assert.match(msg, /Anexo "relatorio\.docx" \(Word \(\.docx\)/);
    assert.match(msg, /Texto extraído do arquivo Word/);
    assert.match(msg, /Relatorio & metas/);
    assert.match(msg, /Coluna A \| Coluna B/);
    assert.match(msg, /Anexo "vendas\.xlsx" \(Excel \(\.xlsx\)/);
    assert.match(msg, /Conteúdo extraído da planilha Excel \(abas e linhas\)/);
    assert.match(msg, /## Aba: Vendas/);
    assert.match(msg, /Café & Leite \| 12\.5/);
    assert.match(msg, /## Aba: Notas/);
    assert.match(msg, /nome,valor\ncafe,10/);
    assert.match(msg, /# Notas\n\nRevisar backup\./);

    const baixado = await fetch(`${amb.base}/api/anexos/${upW.dados.anexo.id}`, {
      headers: { Cookie: cliente.cookie },
    });
    assert.equal(baixado.status, 200);
    assert.match(baixado.headers.get('content-type'), /wordprocessingml\.document/);
    assert.deepEqual(Buffer.from(await baixado.arrayBuffer()), docx);
    const baixadoX = await fetch(`${amb.base}/api/anexos/${upX.dados.anexo.id}`, {
      headers: { Cookie: cliente.cookie },
    });
    assert.match(baixadoX.headers.get('content-type'), /spreadsheetml\.sheet/);
  } finally {
    await amb.fechar();
  }
});

test('fluxo no chat: OCR em imagem entrega o texto reconhecido ao modelo e avisa para não inventar', async () => {
  const amb = await criarAmbiente({ handler: () => texto('O print diz "Senha: 4321".'), env: { SUMMARY_EVERY: '1000' } });
  amb.config.ocr.carregarTesseract = async () => ({
    createWorker: async () => ({
      recognize: async () => ({ data: { text: 'Senha: 4321\nServidor: teste' } }),
      terminate: async () => {},
    }),
  });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;

    const up = await upload(amb.base, cliente, 'print.png', PNG_VALIDO_FALSO, 'image/png');
    assert.equal(up.status, 201);
    assert.equal(up.dados.anexo.categoria, 'imagem');
    assert.equal(up.dados.anexo.temTexto, true);
    assert.equal(up.dados.anexo.aviso, '');
    assert.ok(!JSON.stringify(up.dados).includes('4321'), 'o texto do OCR não vaza na resposta da API');

    r = await cliente.post(`/api/conversas/${conv}/mensagens`, {
      conteudo: 'O que está escrito no print?',
      anexos: [up.dados.anexo.id],
    });
    assert.equal(r.status, 200);
    const msg = amb.fake.chamadas[0].body.messages.at(-1).content;
    assert.match(msg, /Texto reconhecido da imagem por OCR/);
    assert.match(msg, /Senha: 4321/);
    assert.match(msg, /Servidor: teste/);
    assert.match(msg, /pode ter erros de leitura/);
    assert.match(msg, /não invente nada que não esteja no texto reconhecido/);
  } finally {
    await amb.fechar();
  }
});

test('fluxo no chat: Word corrompido e .doc antigo dão aviso claro; imagem grande demais tem limite próprio', async () => {
  const amb = await criarAmbiente({
    handler: () => texto('Ok.'),
    env: {
      SUMMARY_EVERY: '1000',
      ATTACH_IMAGE_MAX_MB: '1',
      ATTACH_MAX_FILE_MB: '5',
      ATTACH_MAX_TOTAL_MB: '10',
      OCR_ENABLED: '0',
    },
  });
  try {
    const cliente = criarCliente(amb.base);
    await cliente.post('/api/login', { senha: SENHA_TESTE });
    let r = await cliente.post('/api/conversas', {});
    const conv = r.dados.conversa.id;

    // .doc e .xls antigos não são aceitos e a mensagem explica o formato certo.
    let up = await upload(amb.base, cliente, 'antigo.doc', Buffer.from('lixo'), 'application/msword');
    assert.equal(up.status, 400);
    assert.match(up.dados.erro, /Tipo de arquivo não aceito/);
    assert.match(up.dados.erro, /Word \(\.docx\)/);
    up = await upload(amb.base, cliente, 'antigo.xls', Buffer.from('lixo'), 'application/vnd.ms-excel');
    assert.equal(up.status, 400);

    // .docx corrompido sobe com aviso e o modelo é instruído a não inventar.
    up = await upload(amb.base, cliente, 'quebrado.docx', Buffer.from('isto nao e um zip'), 'application/octet-stream');
    assert.equal(up.status, 201);
    assert.equal(up.dados.anexo.temTexto, false);
    assert.match(up.dados.anexo.aviso, /Não consegui ler o texto deste arquivo Word/);
    r = await cliente.post(`/api/conversas/${conv}/mensagens`, { conteudo: 'Leia o Word', anexos: [up.dados.anexo.id] });
    assert.equal(r.status, 200);
    let msg = amb.fake.chamadas[0].body.messages.at(-1).content;
    assert.match(msg, /quebrado\.docx/);
    assert.match(msg, /Não consegui ler o texto deste arquivo Word/);
    assert.match(msg, /não invente o conteúdo do arquivo/);

    // Planilha corrompida também avisa sem derrubar o chat.
    amb.fake.limpar();
    up = await upload(amb.base, cliente, 'ruim.xlsx', Buffer.from('nao e xlsx'), 'application/octet-stream');
    assert.equal(up.status, 201);
    assert.match(up.dados.anexo.aviso, /Não consegui ler esta planilha Excel/);

    // Imagem acima do limite próprio (1 MB) é recusada com mensagem simples.
    const imagemGrande = Buffer.concat([PNG_VALIDO_FALSO, Buffer.alloc(1024 * 1024 + 100, 1)]);
    up = await upload(amb.base, cliente, 'print-grande.png', imagemGrande, 'image/png');
    assert.equal(up.status, 413);
    assert.match(up.dados.erro, /Imagem grande demais: o limite para imagens é 1 MB/);
    assert.match(up.dados.erro, /envie em PDF/);

    // Um texto do mesmo tamanho ainda é aceito (o limite de imagem é separado).
    up = await upload(amb.base, cliente, 'texto-grande.txt', Buffer.alloc(1024 * 1024 + 100, 65), 'text/plain');
    assert.equal(up.status, 201);

    // Imagem dentro do limite com OCR desligado sobe com aviso claro.
    up = await upload(amb.base, cliente, 'print.png', PNG_VALIDO_FALSO, 'image/png');
    assert.equal(up.status, 201);
    assert.equal(up.dados.anexo.temTexto, false);
    assert.match(up.dados.anexo.aviso, /OCR está desligado neste servidor/);
  } finally {
    await amb.fechar();
  }
});
