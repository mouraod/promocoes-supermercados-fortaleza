"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { descobrirComEvidencia } = require("./roldao");

function fonte({ mudar = () => {}, total = 101 } = {}) {
  const posts = Array.from({ length: total }, (_, i) => ({
    id: i + 1,
    link: `https://roldao.com.br/ofertas-da-semana/post-${i + 1}/`,
    title: { rendered: `Campanha ${i + 1}` },
  }));
  return async (url) => {
    const u = new URL(url),
      page = Number(u.searchParams.get("page"));
    const parent = Number(u.searchParams.get("parent"));
    let dados = parent
      ? [
          {
            id: 1000 + parent,
            post: parent,
            mime_type: "application/pdf",
            source_url: `https://roldao.com.br/wp-content/uploads/2026/11/${parent}.pdf`,
          },
        ]
      : posts.slice((page - 1) * 100, page * 100);
    let n = parent ? 1 : total,
      p = Math.ceil(n / 100),
      status = 200;
    const estado = { dados, n, p, status, url, parent, page };
    mudar(estado);
    return {
      ok: estado.status === 200,
      status: estado.status,
      headers: new Headers({
        "x-wp-total": String(estado.n),
        "x-wp-totalpages": String(estado.p),
      }),
      json: async () => estado.dados,
    };
  };
}

test("descobre duas páginas e vincula PDF do post selecionado, sem inferir loja ou data", async () => {
  const r = await descobrirComEvidencia(
    { ids_posts: [101] },
    { fetch: fonte() },
  );
  assert.equal(r.evidenciaFonte.posts, 101);
  assert.equal(r.evidenciaFonte.anexos, 101);
  assert.equal(r.evidenciaFonte.selecao_completa, false);
  assert.equal(r.encartes.length, 1);
  assert.equal(r.encartes[0].meta.post_id, 101);
  assert.equal(r.encartes[0].meta.vigencia, null);
  assert.equal(r.encartes[0].meta.revisao_loja_obrigatoria, true);
  assert.match(r.encartes[0].pdf.url, /101\.pdf$/);
  assert.equal(r.encartes[0].pdf.manter, true);
});

test("percorre todas as páginas de anexos antes de selecionar o PDF", async () => {
  const buscar = async (url) => {
    const u = new URL(url),
      midia = u.pathname.endsWith("/media"),
      page = Number(u.searchParams.get("page"));
    const anexos = Array.from({ length: 101 }, (_, i) => ({
      id: i + 100,
      post: 1,
      mime_type: i === 100 ? "application/pdf" : "image/jpeg",
      source_url: `https://roldao.com.br/wp-content/uploads/${i}.${i === 100 ? "pdf" : "jpg"}`,
    }));
    const dados = midia
      ? anexos.slice((page - 1) * 100, page * 100)
      : [{ id: 1, link: "https://roldao.com.br/ofertas-da-semana/um/" }];
    return {
      ok: true,
      headers: new Headers({
        "x-wp-total": midia ? "101" : "1",
        "x-wp-totalpages": midia ? "2" : "1",
      }),
      json: async () => dados,
    };
  };
  const r = await descobrirComEvidencia({ ids_posts: [1] }, { fetch: buscar });
  assert.equal(r.evidenciaFonte.anexos, 101);
  assert.equal(r.encartes[0].meta.anexo_id, 200);
});

test("padrão oficial do post 5046 escolhe o PDF integral, não a imagem de capa", async () => {
  const post = {
    id: 5046,
    link: "https://roldao.com.br/ofertas-da-semana/fim-de-semana-arrasador-dia-r-rede/",
    title: { rendered: "Fim de Semana Arrasador + Dia R (REDE)" },
  };
  const base = "https://roldao.com.br/wp-content/uploads/2026/11/";
  const anexos = [
    {
      id: 5047,
      post: 5046,
      mime_type: "application/pdf",
      source_url: `${base}ROLDAO-DIA-R-REDE-05-A-08-11-2026-1.pdf`,
    },
    {
      id: 5048,
      post: 5046,
      mime_type: "image/jpeg",
      source_url: `${base}ROLDAO-DIA-R-REDE-05-A-08-11-2026-01-scaled.jpg`,
    },
  ];
  const buscar = async (url) => {
    const dados = url.includes("media?") ? anexos : [post];
    return {
      ok: true,
      headers: new Headers({
        "x-wp-total": String(dados.length),
        "x-wp-totalpages": "1",
      }),
      json: async () => dados,
    };
  };
  const { encartes } = await descobrirComEvidencia(
    { ids_posts: [5046] },
    { fetch: buscar },
  );
  assert.equal(encartes.length, 1);
  assert.equal(encartes[0].meta.anexo_id, 5047);
  assert.equal(encartes[0].pdf.url, anexos[0].source_url);
  assert.equal(encartes[0].pdf.redirect, "error");
  assert.equal(encartes[0].meta.vigencia, null);
});

test("nome de outra loja e data no arquivo não aprovam a abrangência ou vigência", async () => {
  const buscar = fonte({
    total: 1,
    mudar: (s) => {
      if (!s.parent) s.dados[0].title.rendered = "Campanha exclusiva Mooca";
      else s.dados[0].source_url = "https://roldao.com.br/wp-content/uploads/2026/11/MOOCA-05-A-08-11-2026.pdf";
    },
  });
  const { encartes } = await descobrirComEvidencia({ ids_posts: [1] }, { fetch: buscar });
  assert.equal(encartes[0].meta.vigencia, null);
  assert.equal(encartes[0].meta.revisao_loja_obrigatoria, true);
  assert.equal(encartes[0].meta.revisao_vigencia_obrigatoria, true);
  assert.equal(encartes[0].meta.revisao_visual_obrigatoria, true);
});

test("não adquire automaticamente posts históricos ou desconhecidos", async () => {
  const r = await descobrirComEvidencia({}, { fetch: fonte({ total: 1 }) });
  assert.equal(r.encartes.length, 0);
  assert.equal(r.evidenciaFonte.catalogo.length, 1);
});

test("falha fechada em página truncada, duplicada, HTTP, anexo divergente ou origem externa", async () => {
  for (const mudar of [
    (s) => {
      if (!s.parent && s.page === 2) s.dados = [];
    },
    (s) => {
      if (!s.parent && s.page === 2) s.dados[0].id = 1;
    },
    (s) => {
      if (!s.parent && s.page === 2) s.status = 500;
    },
    (s) => {
      if (s.parent === 1) s.dados[0].post = 2;
    },
    (s) => {
      if (s.parent === 1) s.dados[0].source_url = "https://evil.example/a.pdf";
    },
  ])
    await assert.rejects(
      descobrirComEvidencia({ ids_posts: [1] }, { fetch: fonte({ mudar }) }),
    );
});

test("candidato PDF com MIME incompatível permanece no catálogo e impede completude", async () => {
  const buscar = fonte({
    total: 1,
    mudar: (s) => {
      if (s.parent) {
        s.dados.push({
          id: 9000,
          post: 1,
          mime_type: "application/octet-stream",
          source_url: "https://roldao.com.br/wp-content/uploads/outro.pdf",
        });
        s.n = 2;
      }
    },
  });
  const r = await descobrirComEvidencia({ ids_posts: [1] }, { fetch: buscar });
  assert.equal(r.encartes.length, 1);
  assert.equal(r.evidenciaFonte.descoberta_completa, false);
  assert.equal(r.evidenciaFonte.catalogo[0].pdfs[1].id, 9000);
  assert.match(r.evidenciaFonte.lacunas[0], /MIME incompatível/);
});

test("falha de rede conserva descoberta parcial e endereço que falhou", async () => {
  const base = fonte({ total: 2 });
  const buscar = async (url, opts) => {
    if (url.includes("parent=2")) throw new TypeError("fetch failed");
    return base(url, opts);
  };
  await assert.rejects(
    descobrirComEvidencia({ ids_posts: [1] }, { fetch: buscar }),
    (erro) => {
      assert.match(erro.message, /media\?parent=2.*fetch failed/);
      assert.equal(erro.evidenciaFonte.descoberta_completa, false);
      assert.deepEqual(erro.evidenciaFonte.posts_selecionados, [1]);
      assert.equal(erro.evidenciaFonte.catalogo[0].id, 1);
      return true;
    },
  );
});

test("sem PDF ou com vários PDFs, mantém lacuna explícita", async () => {
  const buscar = fonte({
    total: 2,
    mudar: (s) => {
      if (s.parent === 1) {
        s.dados = [];
        s.n = 0;
        s.p = 0;
      }
      if (s.parent === 2) {
        s.dados.push({
          ...s.dados[0],
          id: 9999,
          source_url: "https://roldao.com.br/wp-content/uploads/outro.pdf",
        });
        s.n = 2;
      }
    },
  });
  const r = await descobrirComEvidencia(
    { ids_posts: [1, 2] },
    { fetch: buscar },
  );
  assert.equal(r.evidenciaFonte.descoberta_completa, false);
  assert.equal(r.encartes.length, 2);
  assert.equal(r.evidenciaFonte.lacunas.length, 3);
});

// Estrutura dos cards de https://roldao.com.br/ofertas/ em 23/12/2026.
const card = (id, periodo, lojas = "") => `<div class="jet-listing-grid__item jet-listing-dynamic-post-${id}" data-post-id="${id}"  >
  ${lojas ? `<p class="elementor-heading-title elementor-size-default"> ${lojas} </p>` : ""}
  <span class="periodo-oferta">${periodo}</span><div class="jet-listing-dynamic-field__content">Hortifruti</div></div>`;
const NACOES = "Exclusivamente nas lojas: Nações Unidas, Cupecê, Santo André II e Guarujá.";
const OSASCO = "Exclusivamente nas lojas: Osasco I e II, Santana e Indaiatuba.";

function comPagina(cards, opcoes = {}) {
  const api = fonte({ total: 9, ...opcoes });
  return async (url) => String(url) === "https://roldao.com.br/ofertas/"
    ? { ok: true, status: 200, headers: new Headers({ "content-type": "text/html" }),
        text: async () => `<h2>Ofertas exclusivas</h2>${cards.join("")}<p class="elementor-heading-title">WHATSAPP</p>` }
    : api(url);
}
const automatico = (cards, hoje = "2026-12-23", opcoes) =>
  descobrirComEvidencia({ ids_posts: [], loja: "nacoes-unidas", hoje }, { fetch: comPagina(cards, opcoes) });

test("sem posts informados, escolhe os cards vigentes da loja e os da rede inteira", async () => {
  const { encartes, evidenciaFonte } = await automatico([
    card(1, "21.12 a 24.12", OSASCO), card(2, "21.12 a 24.12", NACOES), card(3, "22.12 a 28.12"),
    card(4, "17.12 a 20.12", NACOES), card(5, "28.12 a 03.01", NACOES),
  ]);
  assert.deepEqual(encartes.map((e) => e.meta.post_id), [2, 3]);
  assert.equal(encartes[0].meta.selecao_fonte.lojas, NACOES);
  assert.equal(encartes[1].meta.selecao_fonte.lojas, null);
  // A seleção não aprova: validade e loja continuam na revisão visual.
  assert.equal(encartes[0].meta.vigencia, null);
  assert.equal(encartes[0].meta.revisao_loja_obrigatoria, true);
  assert.equal(encartes[0].meta.revisao_visual_obrigatoria, true);
  assert.deepEqual(evidenciaFonte.posts_selecionados, [2, 3]);
  assert.equal(evidenciaFonte.origem_selecao, "pagina_ofertas");
  assert.equal(evidenciaFonte.cards.length, 5);
});

test("período do card atravessa a virada do ano", async () => {
  for (const hoje of ["2026-12-28", "2027-01-03"])
    assert.equal((await automatico([card(1, "28.12 a 03.01", NACOES)], hoje)).encartes.length, 1);
  assert.equal((await automatico([card(1, "28.12 a 03.01", NACOES)], "2027-01-04")).encartes.length, 0);
});

test("loja vizinha de nome parecido, texto de abrangência desconhecido e período ilegível ficam de fora", async () => {
  const { encartes, evidenciaFonte } = await automatico([
    card(1, "21.12 a 24.12", "Exclusivamente nas lojas: Nações Unidas II e Mooca."),
    card(2, "21.12 a 24.12", "Exceto Nações Unidas"),
    card(3, "nesta semana", NACOES),
  ]);
  assert.equal(encartes.length, 0);
  assert.ok(evidenciaFonte.lacunas.some((l) => /post 2: abrangência/.test(l)));
  assert.ok(evidenciaFonte.lacunas.some((l) => /post 3: período/.test(l)));
});

test("na escolha automática, post com mais de um PDF não é adquirido", async () => {
  const mudar = (s) => {
    if (s.parent !== 1) return;
    s.dados.push({ ...s.dados[0], id: 5000, source_url: "https://roldao.com.br/wp-content/uploads/2026/12/COMBATE.pdf" });
    s.n = 2;
  };
  const r = await automatico([card(1, "21.12 a 24.12"), card(2, "21.12 a 24.12")], "2026-12-23", { mudar });
  assert.deepEqual(r.encartes.map((e) => e.meta.post_id), [2]);
  assert.ok(r.evidenciaFonte.lacunas.some((l) => /post 1: 2 PDFs/.test(l)));
});

test("página de ofertas sem cards reconhecíveis falha, e posts informados dispensam a página", async () => {
  await assert.rejects(automatico([]), /sem cards/);
  const r = await descobrirComEvidencia({ ids_posts: [1], loja: "nacoes-unidas" }, { fetch: fonte({ total: 1 }) });
  assert.equal(r.encartes.length, 1);
  assert.equal(r.evidenciaFonte.origem_selecao, "operador");
});
