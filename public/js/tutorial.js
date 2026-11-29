/* =====================================================================
 * tutorial.js — tutorial guiado do painel (a tela escurece e só a função da vez fica acesa, com a explicação).
 *   Abre sozinho na primeira vez que a pessoa entra numa operação (neste aparelho: gbs-tutorial-painel-visto) e a
 *   qualquer hora por Ferramentas › Ajustes › Tutorial do painel.
 *   Pula as funções que não estão na tela (perfil de funções, celular, modo SCI). Teclas: → próximo, ← voltar, Esc sai.
 *   API: window.Tutorial = { iniciar(), talvezMostrar(), PASSOS }.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  var CHAVE_VISTO = 'gbs-tutorial-painel-visto';

  var PASSOS = [
    { titulo: 'Bem-vindo ao painel do comando', texto: 'Este tutorial mostra as principais funções em menos de um minuto. Use "Próximo" (ou as setas do teclado). Dá para pular quando quiser e rever depois em Ferramentas › Tutorial do painel.' },
    { alvo: '#mapa', titulo: 'Mapa da operação', texto: 'Aqui aparecem, ao vivo, as pessoas em campo, as trilhas de GPS, os setores e os pontos. Toque em alguém para abrir a ficha.' },
    { alvo: '#lateral', titulo: 'Participantes', texto: 'Quem está na operação e há quanto tempo mandou a última posição. O olho (👁) mostra só aquela pessoa no mapa.' },
    { alvo: '#menu-ponto', titulo: 'Marcar ponto', texto: 'Marque no mapa um ponto de interesse: vestígio, área de risco, base, local onde a pessoa foi vista…' },
    { alvo: '#btn-registrar-foto', titulo: 'Foto', texto: 'Registre uma foto com a localização; ela fica no mapa e nos relatórios.' },
    { alvo: '#menu-setor', titulo: 'Setores de busca', texto: 'Desenhe a área de cada equipe tocando nos cantos (ou por raio) e acompanhe a situação: pendente, em andamento, concluído.' },
    { alvo: '#menu-trilha', titulo: 'Trilhas', texto: 'Desenhe uma trilha planejada ou já percorrida, ou envie para alguém percorrer.' },
    { alvo: '#menu-cenario', titulo: 'POA/POD', texto: 'Probabilidade de a pessoa estar em cada setor e o registro das buscas feitas.' },
    { alvo: '#menu-dashboard', titulo: 'Dashboard', texto: 'Resumo da operação: efetivo, quilômetros percorridos, setores, alertas e fadiga das equipes.' },
    { alvo: '#btn-mensagens', titulo: 'Mensagens', texto: 'Conversa com cada participante, relatos e fotos que chegam de campo.' },
    { alvo: '#btn-convite', titulo: 'Convidar', texto: 'Link e QR code para civis e militares entrarem na operação pelo celular.' },
    { alvo: '#modo-seletor', titulo: 'Operação ou SCI', texto: 'Troque para o modo SCI (Sistema de Comando de Incidentes): organograma, recursos, períodos operacionais e formulários.' },
    { alvo: '#btn-filtro-mapa', titulo: 'Ver um dia ou uma pessoa', texto: 'Filtre o mapa para mostrar só um dia da operação ou só uma pessoa.' },
    { alvo: '#btn-camadas', titulo: 'Camadas', texto: 'Tipo de mapa (ruas, relevo, satélite) e camadas extras.' },
    { alvo: '#btn-ferramentas', titulo: 'Ferramentas', texto: 'Todas as outras funções: vítimas, grupos, IPO (Diário), relatórios, importar arquivos, ajustes… Use a busca do menu para achar pelo nome.' },
    { titulo: 'Pronto!', texto: 'Bom trabalho. Para ver de novo: Ferramentas › Ajustes › Tutorial do painel.' },
  ];

  var raizEl = null, foco = null, cartao = null, passos = [], i = 0, ouvintes = [];

  function visivel(sel) {
    var e = document.querySelector(sel);
    if (!e) return null;
    var r = e.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || getComputedStyle(e).visibility === 'hidden') return null;
    if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null;
    return e;
  }

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }

  function posicionar() {
    if (!raizEl) return;
    var p = passos[i];
    var alvo = p.alvo ? visivel(p.alvo) : null;
    var M = 6, W = innerWidth, H = innerHeight;
    if (alvo) {
      var r = alvo.getBoundingClientRect();
      var x = Math.max(4, r.left - M), y = Math.max(4, r.top - M);
      var w = Math.min(W - 4, r.right + M) - x, h = Math.min(H - 4, r.bottom + M) - y;
      foco.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px';
      foco.classList.remove('sem-alvo');
      // cartão abaixo, acima, ao lado ou dentro (alvo grande, como o mapa)
      var cw = Math.min(360, W - 32), ch = cartao.offsetHeight || 180;
      var cx, cy;
      if (y + h + 14 + ch <= H - 8) { cy = y + h + 14; cx = x + w / 2 - cw / 2; }
      else if (y - 14 - ch >= 8) { cy = y - 14 - ch; cx = x + w / 2 - cw / 2; }
      else if (x - 14 - cw >= 8) { cx = x - 14 - cw; cy = y + h / 2 - ch / 2; }
      else if (x + w + 14 + cw <= W - 8) { cx = x + w + 14; cy = y + h / 2 - ch / 2; }
      else { cx = x + w / 2 - cw / 2; cy = y + h / 2 - ch / 2; }
      cartao.style.left = Math.round(Math.max(16, Math.min(W - cw - 16, cx))) + 'px';
      cartao.style.top = Math.round(Math.max(8, Math.min(H - ch - 8, cy))) + 'px';
      cartao.style.width = cw + 'px';
    } else {
      foco.style.cssText = 'left:' + (W / 2) + 'px;top:' + (H / 2) + 'px;width:0;height:0';
      foco.classList.add('sem-alvo');
      var cw2 = Math.min(420, W - 32);
      cartao.style.width = cw2 + 'px';
      cartao.style.left = Math.round((W - cw2) / 2) + 'px';
      cartao.style.top = Math.round(Math.max(8, (H - (cartao.offsetHeight || 200)) / 2)) + 'px';
    }
  }

  function mostrar(n) {
    i = Math.max(0, Math.min(passos.length - 1, n));
    var p = passos[i];
    cartao.innerHTML = '';
    cartao.appendChild(el('div', 'tutorial-contador', (i + 1) + ' de ' + passos.length));
    var h = el('h2', 'tutorial-titulo', p.titulo); h.id = 'tutorial-titulo';
    cartao.appendChild(h);
    cartao.appendChild(el('p', 'tutorial-texto', p.texto));
    var acoes = el('div', 'tutorial-acoes');
    var pular = el('button', 'btn btn-pequeno tutorial-pular', i === passos.length - 1 ? 'Fechar' : 'Pular tutorial'); pular.type = 'button'; pular.id = 'tutorial-pular';
    pular.addEventListener('click', terminar);
    acoes.appendChild(pular);
    var dir = el('div', 'tutorial-nav');
    if (i > 0) { var v = el('button', 'btn btn-pequeno', 'Voltar'); v.type = 'button'; v.id = 'tutorial-voltar'; v.addEventListener('click', function () { mostrar(i - 1); }); dir.appendChild(v); }
    var prox = el('button', 'btn btn-pequeno btn-escuro', i === passos.length - 1 ? 'Concluir' : 'Próximo'); prox.type = 'button'; prox.id = 'tutorial-proximo';
    prox.addEventListener('click', function () { if (i === passos.length - 1) terminar(); else mostrar(i + 1); });
    dir.appendChild(prox);
    acoes.appendChild(dir);
    cartao.appendChild(acoes);
    var pontos = el('div', 'tutorial-pontos');
    passos.forEach(function (_, k) { pontos.appendChild(el('span', k === i ? 'ativo' : '')); });
    cartao.appendChild(pontos);
    posicionar();
    requestAnimationFrame(posicionar);
    setTimeout(function () { prox.focus(); }, 30);
  }

  function teclas(ev) {
    if (!raizEl) return;
    if (ev.key === 'Escape') { ev.preventDefault(); terminar(); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); if (i === passos.length - 1) terminar(); else mostrar(i + 1); }
    else if (ev.key === 'ArrowLeft') { ev.preventDefault(); mostrar(i - 1); }
  }

  function ouvir(alvo, ev, fn, op) { alvo.addEventListener(ev, fn, op); ouvintes.push([alvo, ev, fn, op]); }

  function iniciar() {
    if (raizEl) return;
    try { localStorage.setItem(CHAVE_VISTO, '1'); } catch (e) { /* sem armazenamento */ }
    passos = PASSOS.filter(function (p) { return !p.alvo || visivel(p.alvo); });
    raizEl = el('div', 'tutorial');
    raizEl.setAttribute('role', 'dialog');
    raizEl.setAttribute('aria-modal', 'true');
    raizEl.setAttribute('aria-labelledby', 'tutorial-titulo');
    foco = el('div', 'tutorial-foco');
    cartao = el('div', 'tutorial-cartao');
    raizEl.appendChild(foco);
    raizEl.appendChild(cartao);
    // clique no escuro não faz nada (não aciona o que está por baixo)
    raizEl.addEventListener('click', function (ev) { if (ev.target === raizEl || ev.target === foco) ev.stopPropagation(); });
    document.body.appendChild(raizEl);
    document.body.classList.add('tutorial-ativo');
    ouvir(document, 'keydown', teclas, true);
    ouvir(raiz, 'resize', posicionar);
    mostrar(0);
  }

  function terminar() {
    if (!raizEl) return;
    ouvintes.forEach(function (o) { o[0].removeEventListener(o[1], o[2], o[3]); });
    ouvintes = [];
    raizEl.remove();
    raizEl = foco = cartao = null;
    document.body.classList.remove('tutorial-ativo');
  }

  // Primeira vez neste aparelho: abre sozinho (um pouco depois, com o painel já desenhado)
  var agendado = false;
  function talvezMostrar() {
    if (agendado || raizEl) return;
    var visto = false;
    try { visto = localStorage.getItem(CHAVE_VISTO) === '1'; } catch (e) { visto = true; }
    if (visto) return;
    agendado = true;
    setTimeout(function () {
      if (document.querySelector('.modal') || !visivel('#mapa')) { agendado = false; return; }
      iniciar();
    }, 1500);
  }

  raiz.Tutorial = { iniciar: iniciar, talvezMostrar: talvezMostrar, terminar: terminar, PASSOS: PASSOS };
})(typeof window !== 'undefined' ? window : globalThis);
