const assert = require("node:assert/strict");
const test = require("node:test");

const { descobrir, prepararOfertas } = require("./download-encartes");

const BEZERRA_M = { eid: "6", nid: "172" };
const URL_CDN = "https://d2q57q7k4hzryv.cloudfront.net/assai";

const payload = {
  lojas: [
    { eid: "6", nid: "172", name: "Assaí Bezerra M" },
    { eid: "6", nid: "173", name: "Assaí Parangaba" },
  ],
  ofertas: [
    {
      id: 701,
      title: "Festival de ofertas",
      start_date: "22/08/2026",
      end_date: "28/08/2026",
      destaque: 10,
      lojas: [{ eid: "6", nid: "172" }],
      images: [{ url: `${URL_CDN}/701-1.jpg` }],
    },
    {
      id: 702,
      title: "Ofertas da semana",
      start_date: "21/08/2026",
      end_date: "27/08/2026",
      destaque: 0,
      lojas: [{ eid: "6", nid: "172" }],
      images: [
        { url: `${URL_CDN}/702-1.jpg` },
        { url: `${URL_CDN}/702-2.jpg` },
        { url: `${URL_CDN}/702-3.jpg` },
        { url: `${URL_CDN}/702-4.jpg` },
      ],
    },
    {
      id: 703,
      title: "Oferta de outra loja",
      start_date: "22/08/2026",
      end_date: "28/08/2026",
      destaque: 99,
      lojas: [{ eid: "6", nid: "173" }],
      images: [{ url: `${URL_CDN}/703-1.jpg` }],
    },
    {
      id: 704,
      title: "Oferta sem páginas",
      start_date: "22/08/2026",
      end_date: "28/08/2026",
      destaque: 5,
      lojas: [{ eid: "6", nid: "172" }],
      images: [],
    },
    {
      id: "../../fora",
      title: "Oferta com ID malicioso",
      start_date: "22/08/2026",
      end_date: "28/08/2026",
      destaque: 20,
      lojas: [{ eid: "6", nid: "172" }],
      images: [{ url: `${URL_CDN}/maliciosa-1.jpg` }],
    },
  ],
};

test("prepararOfertas mantém apenas campanhas válidas do Bezerra M, ordenadas e com todas as páginas", () => {
  const avisos = [];
  const encartes = prepararOfertas(payload, BEZERRA_M, { onlyNewest: false }, (aviso) => avisos.push(aviso));

  assert.deepEqual(encartes.map((encarte) => ({
    slug: encarte.slug,
    paginas: encarte.paginas.map((pagina) => pagina.url),
    vigencia: encarte.meta.vigencia,
  })), [
    {
      slug: "701-22-08-a-28-08",
      paginas: [`${URL_CDN}/701-1.jpg`],
      vigencia: { de: "2026-08-22", ate: "2026-08-28" },
    },
    {
      slug: "702-21-08-a-27-08",
      paginas: [
        `${URL_CDN}/702-1.jpg`,
        `${URL_CDN}/702-2.jpg`,
        `${URL_CDN}/702-3.jpg`,
        `${URL_CDN}/702-4.jpg`,
      ],
      vigencia: { de: "2026-08-21", ate: "2026-08-27" },
    },
  ]);
  assert.equal(avisos.length, 2);
  assert.ok(avisos.some((aviso) => /704.*sem imagens.*ignorado/i.test(aviso)));
  assert.ok(avisos.some((aviso) => /ID inválido.*\.\.\/\.\.\/fora.*ignorada/i.test(aviso)));
});

test("prepararOfertas escolhe a primeira campanha ordenada para --only-newest", () => {
  const encartes = prepararOfertas(payload, BEZERRA_M, { onlyNewest: true }, () => {});

  assert.deepEqual(encartes.map((encarte) => encarte.slug), ["701-22-08-a-28-08"]);
});

test("descobrir abre contexto Chrome comum antes de requisitar ofertas", async () => {
  let opcoesContexto;
  let timeoutResposta;
  let navegadorFechado = false;
  const respostaHtml = {
    url: () => "https://www.assai.com.br/sites/default/files/static/ofertas_assai.json",
    headers: () => ({ "content-type": "text/html; charset=utf-8" }),
  };
  const respostaJsonp = {
    url: () => "https://www.assai.com.br/sites/default/files/static/ofertas_assai.json",
    headers: () => ({ "content-type": "application/jsonp" }),
  };
  const respostaJson = {
    url: () => "https://www.assai.com.br/sites/default/files/static/ofertas_assai.json",
    headers: () => ({ "content-type": "application/json; charset=utf-8" }),
    json: async () => ({ lojas: [
      { eid: "6", nid: "172", name: "Assaí Bezerra M" },
    ], ofertas: [] }),
  };
  const pagina = {
    waitForResponse: async (predicado, opcoes) => {
      timeoutResposta = opcoes.timeout;
      assert.equal(predicado(respostaHtml), false);
      assert.equal(predicado(respostaJsonp), false);
      assert.equal(predicado(respostaJson), true);
      return respostaJson;
    },
    goto: async (url) => { assert.equal(url, "https://www.assai.com.br/ofertas/ceara/assai-bezerra-m-fortaleza"); },
    locator: () => ({ evaluate: async () => BEZERRA_M }),
  };
  const navegador = {
    newContext: async (opcoes) => {
      opcoesContexto = opcoes;
      return { newPage: async () => pagina };
    },
    close: async () => { navegadorFechado = true; },
  };
  assert.deepEqual(await descobrir({}, { chromium: { launch: async () => navegador } }), []);

  assert.deepEqual(opcoesContexto, {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
    locale: "pt-BR",
    timezoneId: "America/Fortaleza",
    viewport: { width: 1440, height: 932 },
  });
  assert.equal(timeoutResposta, 60000);
  assert.equal(navegadorFechado, true);
});

test("Assaí parametriza URL oficial e conserva o par eid/nid na descoberta", async () => {
  const url = "https://www.assai.com.br/ofertas/pernambuco/assai-avenida-recife";
  let visitada;
  const page = {
    goto: async (u) => { visitada = u; },
    waitForResponse: async () => ({ json: async () => ({ lojas: [{ eid: 16, nid: 16266 }], ofertas: [] }) }),
    locator: () => ({ evaluate: async () => ({ eid: "16", nid: "16266" }) }),
  };
  const deps = { chromium: { launch: async () => ({ newContext: async () => ({ newPage: async () => page }), close: async () => {} }) } };
  assert.deepEqual(await descobrir({ url }, deps), []);
  assert.equal(visitada, url);
  await assert.rejects(descobrir({ url: "https://evil.test/ofertas/x" }, deps), /não permitida/);
});

test("Assaí conserva erro de navegação e fecha browser mesmo quando o payload também falha", async () => {
  let fechado = false;
  const deps = { chromium: { launch: async () => ({
    newContext: async () => ({ newPage: async () => ({
      waitForResponse: async () => { throw new Error("payload interrompido"); },
      goto: async () => { throw new Error("navegação falhou"); },
    }) }),
    close: async () => { fechado = true; },
  }) } };
  await assert.rejects(descobrir({}, deps), /navegação falhou/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fechado, true);
});

const PARALELA = { eid: "4", nid: "29381" };
const payloadBahia = (ofertas) => ({
  lojas: [
    { eid: "4", nid: "12390", name: "Assaí Salvador Mussurunga" },
    { eid: "4", nid: "29381", name: "Assaí Salvador Paralela" },
    { eid: "6", nid: "172", name: "Assaí Bezerra M" },
  ],
  ofertas,
});
const ofertaDe = (id, loja, de, ate) => ({
  id, title: `Encarte ${id}`, start_date: de, end_date: ate, destaque: 0,
  lojas: [loja], images: [{ url: `${URL_CDN}/${id}-1.jpg` }],
});

test("evidência: loja presente no payload sem ofertas dela prova ausência (0 flyers)", () => {
  const { prepararComEvidencia } = require("./download-encartes");
  const p = payloadBahia([ofertaDe(1, { eid: "6", nid: "172" }, "28/11/2026", "29/11/2026")]);
  const r = prepararComEvidencia(p, PARALELA, {}, () => {}, "2026-11-28");
  assert.deepEqual(r.encartes, []);
  assert.deepEqual(r.evidenciaFonte, {
    loja: { eid: "4", nid: "29381", nome: "Assaí Salvador Paralela" },
    quantidadeFlyersNaFonte: 0,
  });
});

test("evidência: conta só os encartes da loja em vigor hoje", () => {
  const { prepararComEvidencia } = require("./download-encartes");
  const p = payloadBahia([
    ofertaDe(10, PARALELA, "27/11/2026", "27/11/2026"),
    ofertaDe(11, PARALELA, "28/11/2026", "29/11/2026"),
  ]);
  const r = prepararComEvidencia(p, PARALELA, {}, () => {}, "2026-11-28");
  assert.equal(r.encartes.length, 2);
  assert.equal(r.evidenciaFonte.quantidadeFlyersNaFonte, 1);
  const vencida = prepararComEvidencia(p, PARALELA, {}, () => {}, "2026-11-30");
  assert.equal(vencida.evidenciaFonte.quantidadeFlyersNaFonte, 0);
});

test("evidência: loja ausente do payload ou payload sem ofertas é erro, nunca zero", () => {
  const { prepararComEvidencia } = require("./download-encartes");
  assert.throws(() => prepararComEvidencia(payloadBahia([]), { eid: "4", nid: "999" }, {}, () => {}), /não encontrada/);
  assert.throws(() => prepararComEvidencia({ lojas: payloadBahia([]).lojas }, PARALELA, {}, () => {}), /sem a lista `ofertas`/);
  assert.throws(() => prepararComEvidencia({ ofertas: [] }, PARALELA, {}, () => {}), /não encontrada/);
});

test("descobrirComEvidencia devolve encartes e evidência pela mesma leitura do payload", async () => {
  const { descobrirComEvidencia } = require("./download-encartes");
  const p = payloadBahia([]);
  const page = {
    goto: async () => {},
    waitForResponse: async () => ({ json: async () => p }),
    locator: () => ({ evaluate: async () => PARALELA }),
  };
  const deps = { chromium: { launch: async () => ({ newContext: async () => ({ newPage: async () => page }), close: async () => {} }) } };
  const r = await descobrirComEvidencia({ url: "https://www.assai.com.br/ofertas/bahia/assai-salvador-paralela", hoje: "2026-11-28" }, deps);
  assert.deepEqual(r.encartes, []);
  assert.equal(r.evidenciaFonte.loja.nome, "Assaí Salvador Paralela");
  assert.equal(r.evidenciaFonte.quantidadeFlyersNaFonte, 0);
});
