"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  FONTE,
  descobrir,
  descobrirComEvidencia,
  vigenciaDoTitulo,
  postsDaListagem,
  urlOficial,
} = require("./hirota");

function fetchFalso(respostas) {
  return async (url) => {
    const resposta = respostas[url];
    if (!resposta) throw new Error(`URL inesperada: ${url}`);
    return {
      ok: true,
      headers: { get: (nome) => (nome.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
      text: async () => resposta,
    };
  };
}

const POST = (slug) => `https://hirotafood.com.br/${slug}/`;

const LISTA = `<title>Ofertas da Semana | Hirota Food</title>
<a href="${POST("tabloide-ate-30-11-2026")}" title="Quinzena de Ofertas Hirota Food | Válidas de 18 a 30/11/2026" class="vc_gitem-link vc-zone-link"></a>
<a href="${POST("valido-ate-01-12-2026")}" title="Dia da Limpeza | Válido nos dias 30/11 e 01/12/2026" class="vc_gitem-link vc-zone-link"></a>
<a href="https://hirotafood.com.br/lojas/" title="Lojas" class="menu-link"></a>`;

test("Hirota lê a vigência nos dois formatos do título", () => {
  assert.deepEqual(vigenciaDoTitulo("Quinzena | Válidas de 18 a 30/11/2026"), {
    de: "2026-11-18",
    ate: "2026-11-30",
  });
  assert.deepEqual(vigenciaDoTitulo("Dia da Limpeza | Válido nos dias 30/11 e 01/12/2026"), {
    de: "2026-11-30",
    ate: "2026-12-01",
  });
});

test("Hirota cruza mês e ano quando a faixa inverte", () => {
  assert.deepEqual(vigenciaDoTitulo("Válidas de 28 a 03/12/2026"), {
    de: "2026-11-28",
    ate: "2026-12-03",
  });
  assert.deepEqual(vigenciaDoTitulo("Válidas de 28 a 03/01/2027"), {
    de: "2026-12-28",
    ate: "2027-01-03",
  });
});

test("Hirota não inventa data: título fora dos dois formatos vira null", () => {
  assert.equal(vigenciaDoTitulo("Ofertas especiais de Natal"), null);
  assert.equal(vigenciaDoTitulo(""), null);
});

test("Hirota prefere o PDF e ignora o JPEG do post", async () => {
  const post = POST("tabloide-ate-30-11-2026");
  const conteudo = `<h1 class="page-title">Quinzena de Ofertas Hirota Food | Válidas de 18 a 30/11/2026</h1>
<article class="post-full"><div class="entry-content"><p>
<a href="https://hirotafood.com.br/wp-content/uploads/2026/11/ofertas-quinzenais.pdf">
<img src="https://hirotafood.com.br/wp-content/uploads/2026/11/ofertas-quinzenais-841x1024.jpg" srcset="https://hirotafood.com.br/wp-content/uploads/2026/11/ofertas-quinzenais-1683x2048.jpg 1683w"></a>
</p></div></article>
<footer><img src="https://hirotafood.com.br/wp-content/uploads/2019/02/logo-rodape.png"></footer>`;
  const buscar = fetchFalso({ [FONTE]: LISTA, [post]: conteudo });

  const { encartes, evidenciaFonte } = await descobrirComEvidencia({ url: FONTE }, { fetch: buscar });
  const encarte = encartes.find((e) => e.slug === "hirota-tabloide-ate-30-11-2026");

  assert.deepEqual(encarte.pdf, {
    url: "https://hirotafood.com.br/wp-content/uploads/2026/11/ofertas-quinzenais.pdf",
    manter: true,
  });
  assert.equal(encarte.paginas, undefined, "com PDF não há lista de páginas");
  assert.deepEqual(encarte.meta.vigencia, { de: "2026-11-18", ate: "2026-11-30" });
  assert.equal(encarte.meta.revisao_loja_obrigatoria, true);
  assert.equal(evidenciaFonte.posts_lidos, 2, "o link de navegação não vira campanha");
});

test("Hirota usa as imagens quando não há PDF, sem o sufixo de tamanho", async () => {
  const post = POST("valido-ate-01-12-2026");
  const conteudo = `<h1 class="page-title">Dia da Limpeza | Válido nos dias 30/11 e 01/12/2026</h1>
<article><div class="entry-content">
<img src="https://hirotafood.com.br/wp-content/uploads/2026/11/limpeza-1107x1536.jpg">
<img src="https://hirotafood.com.br/wp-content/uploads/2026/11/limpeza-final-367x509.jpg">
</div></article>`;
  const buscar = fetchFalso({ [FONTE]: LISTA, [post]: conteudo, [POST("tabloide-ate-30-11-2026")]: `<h1 class="page-title">Quinzena</h1><article><div class="entry-content"><img src="https://hirotafood.com.br/wp-content/uploads/2026/11/q-800x600.jpg"></div></article>` });

  const encartes = await descobrir({ url: FONTE }, { fetch: buscar });
  const encarte = encartes.find((e) => e.slug === "hirota-valido-ate-01-12-2026");

  assert.deepEqual(encarte.paginas.map((p) => p.url), [
    "https://hirotafood.com.br/wp-content/uploads/2026/11/limpeza.jpg",
    "https://hirotafood.com.br/wp-content/uploads/2026/11/limpeza-final.jpg",
  ]);
});

test("Hirota não aceita imagem de outro host como página", async () => {
  const post = POST("valido-ate-01-12-2026");
  const outra = POST("tabloide-ate-30-11-2026");
  const conteudo = `<h1 class="page-title">Dia da Limpeza | Válido nos dias 30/11 e 01/12/2026</h1>
<article><div class="entry-content"><img src="https://cdn.outro.site/wp-content/uploads/limpeza.jpg"></div></article>`;
  const buscar = fetchFalso({
    [FONTE]: LISTA,
    [post]: conteudo,
    [outra]: `<h1 class="page-title">Quinzena | Válidas de 18 a 30/11/2026</h1><article><div class="entry-content"><img src="https://hirotafood.com.br/wp-content/uploads/2026/11/q-800x600.jpg"></div></article>`,
  });

  const { encartes, evidenciaFonte } = await descobrirComEvidencia({ url: FONTE }, { fetch: buscar });
  assert.equal(encartes.some((e) => e.slug === "hirota-valido-ate-01-12-2026"), false);
  assert.match(evidenciaFonte.falhas.join(" "), /sem PDF e sem imagem de página/);
});

test("Hirota só aceita URL https do host oficial", () => {
  const bom = "https://hirotafood.com.br/wp-content/uploads/a.pdf";
  assert.equal(urlOficial(bom, "/wp-content/uploads/"), bom);
  assert.throws(() => urlOficial("http://hirotafood.com.br/wp-content/uploads/a.pdf"), /origem oficial/);
  assert.throws(() => urlOficial("https://cdn.outro.site/wp-content/uploads/a.pdf"), /origem oficial/);
  assert.throws(() => urlOficial("https://hirotafood.com.br/outro/a.pdf", "/wp-content/uploads/"), /origem oficial/);
});

test("Hirota falha quando a listagem não tem card de campanha", () => {
  assert.deepEqual(postsDaListagem(`<a href="https://hirotafood.com.br/lojas/" title="Lojas"></a>`), []);
});
