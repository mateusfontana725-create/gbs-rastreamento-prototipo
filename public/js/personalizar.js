/* =====================================================================
 * personalizar.js — o painel como uma área de trabalho montada por quem usa (layout, 1.24.0).
 *
 * Áreas (zonas) onde cada botão pode ficar, em qualquer ordem:
 *   - "topo"          cabeçalho (#acoes-topo);
 *   - "participantes" barra da coluna de participantes (#acoes-participantes);
 *   - "mapa"          barra do mapa (#acoes-mapa, dentro de #barra-mapa, encostada num dos lados do mapa);
 *   - fora de todas = só em Ferramentas.
 * Painéis: a lista de participantes muda de lado (esquerda/direita) e de largura (#lateral-redim); a barra do mapa
 * muda de lado e de altura; o painel de grupos vai para qualquer canto do mapa.
 *
 * O botão ORIGINAL de cada função nunca muda de comportamento: numa área que não é a "casa" dele aparece uma CÓPIA
 * (data-acao = id do original) que segue o estado do original (escondido, desabilitado, ligado, contador) e o dispara
 * ao ser tocada. Assim os atalhos, as permissões (js/perfil-funcoes.js esconde [data-acao]) e as regras da página
 * continuam valendo sem mudar nada no comando.js.
 *
 * Modo "Layout" (cadeado #btn-layout ou Ferramentas › Personalizar layout): alças, áreas de encaixe e o quadro com as
 * áreas e as opções; arrastar com mouse ou dedo (pointer events), teclado (setas e Delete) e toque (escolher a área).
 * Tudo fica em UI.aparencia (localStorage, só neste aparelho). "Restaurar layout padrão" volta à organização original.
 * ===================================================================== */
(function () {
  'use strict';

  var el = UI.el;
  var ap = UI.aparencia;
  function $(id) { return document.getElementById(id); }
  function cada(lista, fn) { Array.prototype.forEach.call(lista, fn); }

  /* ------------------------------------------------------------------ */
  /* Catálogo                                                             */
  /* ------------------------------------------------------------------ */
  // Originais que moram no cabeçalho (#acoes-topo)
  var NO_TOPO = ['menu-ponto', 'btn-registrar-foto', 'menu-setor', 'menu-trilha', 'btn-regua', 'menu-cenario', 'menu-dashboard', 'btn-mensagens', 'btn-convite'];
  // Controles que moravam soltos sobre o mapa: o original fica escondido e a área mostra a cópia
  var NO_MAPA = ['btn-camadas', 'btn-filtro-mapa', 'opt-meteo'];
  // Funções do menu Ferramentas que podem virar botão em qualquer área
  var DO_MENU = ['menu-minha-trilha', 'menu-vitima', 'menu-vitima-rapida', 'menu-destino', 'menu-msg-varios', 'menu-ajuda', 'menu-areas', 'menu-grupos',
    'menu-missoes', 'menu-binomio', 'menu-drone-agua', 'menu-acesso', 'menu-perm-militar', 'btn-equipe', 'menu-borracha-gps', 'menu-ir-coord', 'menu-medir',
    'menu-importar', 'menu-exportar', 'menu-link-comando', 'menu-briefing', 'menu-dados-op', 'menu-diario', 'menu-relatorio', 'menu-diag-gps'];
  var TODOS = NO_TOPO.concat(NO_MAPA, DO_MENU);
  var ZONAS = ['topo', 'participantes', 'mapa'];
  var NOME_ZONA = { topo: 'Cabeçalho', participantes: 'Participantes', mapa: 'Barra do mapa', ferramentas: 'Só em Ferramentas' };
  var ID_ZONA = { topo: 'acoes-topo', participantes: 'acoes-participantes', mapa: 'acoes-mapa' };

  // Layout padrão: cada coisa perto de onde é usada.
  //   cabeçalho = planejar e registrar a busca; participantes = falar com as pessoas e chamar mais gente;
  //   barra do mapa = ver e medir o mapa.
  var PADRAO = {
    topo: ['menu-ponto', 'menu-setor', 'menu-trilha', 'btn-registrar-foto', 'menu-cenario', 'menu-dashboard'],
    participantes: ['btn-convite', 'btn-mensagens', 'menu-msg-varios', 'menu-grupos'],
    mapa: ['btn-camadas', 'btn-filtro-mapa', 'opt-meteo', 'btn-regua', 'menu-medir', 'menu-ir-coord'],
  };
  var LARG = { min: 240, max: 640, padrao: null };

  function ehTopo(id) { return NO_TOPO.indexOf(id) !== -1; }
  function ehMenu(id) { return DO_MENU.indexOf(id) !== -1; }
  function copiarZonas(z) { var r = {}; ZONAS.forEach(function (k) { r[k] = (z && z[k] || []).slice(); }); return r; }

  function zonasAtuais() {
    var l = ap.layout();
    var z = copiarZonas(l.zonas || PADRAO);
    ZONAS.forEach(function (k) { z[k] = z[k].filter(function (id) { return TODOS.indexOf(id) !== -1; }); });
    return z;
  }
  function zonaDe(id, z) {
    z = z || zonasAtuais();
    for (var i = 0; i < ZONAS.length; i++) if (z[ZONAS[i]].indexOf(id) !== -1) return ZONAS[i];
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Nome, ícone e estado de cada função (lidos do próprio original)      */
  /* ------------------------------------------------------------------ */
  function texto(e) { return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }
  function info(id) {
    var o = $(id);
    if (!o) return null;
    var ico = null, rotulo = '', extra = '', contador = null;
    if (ehTopo(id)) {
      var i = o.querySelector('.ico-acao, .ico-camera, .ico-msg');
      ico = i ? i.cloneNode(true) : null;
      rotulo = texto(o.querySelector('.rotulo-acao')) || texto(o);
      contador = o.querySelector('.contador');
    } else if (id === 'btn-camadas' || id === 'btn-filtro-mapa') {
      var ic = o.querySelector('.ico-camadas, .ico-filtro');
      ico = ic ? ic.cloneNode(true) : null;
      if (ico && ico.classList.contains('ico-filtro')) { ico = el('span', { classe: 'ico-acao ico-dia', 'aria-hidden': 'true' }); }
      rotulo = texto(o.querySelector('.camadas-rotulo'));
      extra = texto(o.querySelector('.camadas-resumo'));
    } else if (id === 'opt-meteo') {
      ico = el('span', { classe: 'ico-acao', 'aria-hidden': 'true', texto: '☂' });
      rotulo = texto(o.querySelector('.rotulo-ctl')) || 'Meteorologia';
      extra = o.getAttribute('aria-pressed') === 'true' ? 'ligada' : '';
    } else {
      var spans = o.querySelectorAll(':scope > span');
      var rot = Array.prototype.filter.call(spans, function (s) { return !s.classList.contains('ico-item'); })[0];
      var ii = o.querySelector('.ico-item');
      rotulo = rot ? texto(rot) : id;
      ico = el('span', { classe: 'ico-acao', 'aria-hidden': 'true', texto: ii ? ii.textContent : '•' });
      extra = texto(o.querySelector('.menu-estado'));
    }
    if (!ico) ico = el('span', { classe: 'ico-acao', 'aria-hidden': 'true', texto: '•' });
    cada(ico.querySelectorAll ? ico.querySelectorAll('[id]') : [], function (x) { x.removeAttribute('id'); });
    if (ico.removeAttribute) ico.removeAttribute('id');
    return { rotulo: rotulo || id, icone: ico, extra: extra, contador: contador };
  }
  // Nome curto para a barra (o menu tem nomes longos: "Mensagem para todos ou grupos")
  var CURTO = { 'menu-msg-varios': 'Msg. a todos', 'menu-ir-coord': 'Coordenada', 'menu-medir': 'Medir', 'menu-grupos': 'Grupos',
    'menu-areas': 'Áreas', 'menu-minha-trilha': 'Minha trilha', 'menu-vitima': 'Vítima', 'menu-vitima-rapida': 'Vítima rápida', 'menu-destino': 'Destino',
    'menu-ajuda': 'Ajuda', 'menu-missoes': 'Deslocamentos', 'menu-binomio': 'Binômio', 'menu-drone-agua': 'Drone', 'menu-acesso': 'Acesso',
    'menu-perm-militar': 'Militares', 'btn-equipe': 'Responsáveis', 'menu-borracha-gps': 'Borracha', 'menu-importar': 'Importar', 'menu-exportar': 'Exportar',
    'menu-link-comando': 'Link público', 'menu-briefing': 'Briefing', 'menu-dados-op': 'Dados', 'menu-diario': 'IPO (Diário)', 'menu-relatorio': 'Relatórios',
    'menu-diag-gps': 'GPS', 'opt-meteo': 'Tempo', 'btn-filtro-mapa': 'Dia', 'btn-camadas': 'Camadas' };

  /* ------------------------------------------------------------------ */
  /* Cópias que seguem o original                                         */
  /* ------------------------------------------------------------------ */
  var CLASSES_SEGUIDAS = ['btn-ativo', 'camadas-filtrado', 'ligado'];
  var copias = {};    // cópia numa área (cabeçalho, participantes, mapa)
  var atalhos = {};   // atalho no menu Ferramentas (para quem não mora no menu)

  function atualizarCopia(c, id) {
    var o = $(id);
    if (!o) { c.hidden = true; return; }
    var i = info(id);
    c.hidden = o.hidden;
    c.disabled = o.disabled;
    ['aria-pressed', 'aria-expanded'].forEach(function (a) { if (o.hasAttribute(a)) c.setAttribute(a, o.getAttribute(a)); else c.removeAttribute(a); });
    CLASSES_SEGUIDAS.forEach(function (k) { c.classList.toggle(k, o.classList.contains(k)); });
    if (c.classList.contains('menu-item')) return;
    var rot = (CURTO[id] && !ehTopo(id)) ? CURTO[id] : i.rotulo;
    var ext = c.querySelector('.zona-extra'), cont = c.querySelector('.contador');
    c.querySelector('.rotulo-acao').textContent = rot;
    ext.textContent = i.extra || '';
    ext.hidden = !i.extra;
    if (i.contador) { cont.textContent = i.contador.textContent; cont.hidden = i.contador.hidden; } else cont.hidden = true;
    c.title = i.rotulo + (i.extra ? ' — ' + i.extra : '');
    c.setAttribute('aria-label', o.getAttribute('aria-label') || c.title);
  }
  // Liga (ou religa, quando a página recria o original — ex.: botão do tempo ao abrir outra operação) o observador
  function seguir(c, id) {
    var o = $(id);
    if (c._orig === o) return;
    if (c._obs) c._obs.disconnect();
    c._orig = o;
    if (!o) return;
    var vez = 0;
    c._obs = new MutationObserver(function () { if (!vez) vez = requestAnimationFrame(function () { vez = 0; atualizarCopia(c, id); }); });
    c._obs.observe(o, { attributes: true, attributeFilter: ['hidden', 'disabled', 'aria-pressed', 'aria-expanded', 'class', 'aria-label'], subtree: true, childList: true, characterData: true });
    atualizarCopia(c, id);
  }
  function disparar(id) {
    if (ativo) return;
    var o = $(id);
    if (o && !o.disabled) o.click();
  }
  function copiaDe(id) {
    var c = copias[id];
    if (!c) {
      var i = info(id);
      if (!i) return null;
      c = el('button', { classe: 'btn btn-barra btn-pequeno btn-acao-topo btn-zona', type: 'button', id: 'zona-' + id, 'data-acao': id }, [
        i.icone, el('span', { classe: 'rotulo-acao' }), el('small', { classe: 'zona-extra', hidden: true }), el('span', { classe: 'contador', hidden: true }),
      ]);
      c.addEventListener('click', function () { disparar(id); });
      copias[id] = c;
    }
    seguir(c, id);
    return c;
  }
  function atalhoDe(id) {
    var c = atalhos[id];
    if (!c) {
      var i = info(id);
      var lista = document.querySelector('#menu-ferramentas .menu-lista');
      if (!i || !lista) return null;
      c = el('button', { classe: 'menu-item atalho-menu', type: 'button', id: 'menu-atalho-' + id, 'data-acao': id }, [
        el('span', { classe: 'ico-item', 'aria-hidden': 'true', texto: (i.icone.textContent || '').trim() || '•' }), el('span', { texto: i.rotulo }),
      ]);
      c.addEventListener('click', function () { var o = $(id); if (o && !ativo) o.click(); });
      lista.insertBefore(c, Array.prototype.filter.call(lista.children, function (x) { return !x.classList.contains('atalho-menu'); })[0] || null);
      atalhos[id] = c;
    }
    seguir(c, id);
    return c;
  }
  // O que representa a função no menu Ferramentas (o próprio item, ou o atalho)
  // A régua já tem item próprio no menu: ele representa o botão (sem atalho repetido)
  var NO_MENU_EQUIV = { 'btn-regua': 'menu-regua' };
  function noMenu(id) { return ehMenu(id) ? $(id) : NO_MENU_EQUIV[id] ? $(NO_MENU_EQUIV[id]) : atalhoDe(id); }
  // O que representa a função numa área
  function naZona(id, z) { return z === 'topo' && ehTopo(id) ? $(id) : copiaDe(id); }

  /* ------------------------------------------------------------------ */
  /* Aplicar o layout                                                     */
  /* ------------------------------------------------------------------ */
  function aplicar() {
    if (!$('acoes-topo')) return;
    var z = zonasAtuais();
    // 1) cada função na sua área, na ordem
    ZONAS.forEach(function (k) {
      var cont = $(ID_ZONA[k]);
      if (!cont) return;
      z[k].forEach(function (id) {
        var e = naZona(id, k);
        if (!e) return;
        if (e === $(id)) e.classList.remove('fora-do-topo');
        cont.appendChild(e);
      });
    });
    // 2) o que não está numa área: original fora do topo, cópia fora da tela, representante no menu marcado
    TODOS.forEach(function (id) {
      var o = $(id);
      var k = zonaDe(id, z);
      if (ehTopo(id) && o && k !== 'topo') o.classList.add('fora-do-topo');
      var c = copias[id];
      if (c && (!k || (k === 'topo' && ehTopo(id)))) { if (c.parentNode) c.remove(); }
      if (NO_MAPA.indexOf(id) !== -1 && o) {
        var casa = id === 'opt-meteo' ? o.closest('.controle-meteo') || o : o;
        casa.classList.add('ws-fora');
      }
      var m = o ? noMenu(id) : null;
      if (m) m.setAttribute('data-ws-zona', k || '');
    });
    // escondidos do topo vão para o fim (não atrapalham a ordem)
    cada($('acoes-topo').querySelectorAll('.fora-do-topo'), function (e) { $('acoes-topo').appendChild(e); });
    ZONAS.forEach(function (k) {
      var cont = $(ID_ZONA[k]);
      if (cont) cont.classList.toggle('zona-vazia', !cont.querySelector('.btn-acao-topo:not(.fora-do-topo)'));
    });
    aplicarLateral();
    aplicarBarra();
    var ctl = window.Painel && window.Painel.controleGrupos && window.Painel.controleGrupos();
    if (ctl && ctl.getPosition() !== ap.posicaoGrupos()) ctl.setPosition(ap.posicaoGrupos());
    if (ativo) { marcarZonas(true); desenharQuadro(); }
  }

  /* ---------- Lista de participantes: lado e largura ------------------- */
  function telaLarga() { return window.matchMedia('(min-width: 861px)').matches && !document.body.classList.contains('gaveta'); }
  function limitesLargura() {
    var corpo = $('painel-corpo');
    var w = corpo && corpo.clientWidth ? corpo.clientWidth : innerWidth;
    return { min: LARG.min, max: Math.max(LARG.min, Math.min(LARG.max, Math.round(w * 0.5))) };
  }
  function aplicarLateral() {
    var l = ap.layout(), corpo = $('painel-corpo');
    if (!corpo) return;
    document.body.classList.toggle('lateral-esquerda', l.lateralLado === 'esquerda');
    if (l.lateralLarg && telaLarga()) {
      var lim = limitesLargura();
      corpo.style.setProperty('--larg-lateral', Math.max(lim.min, Math.min(lim.max, l.lateralLarg)) + 'px');
    } else corpo.style.removeProperty('--larg-lateral');
    var r = $('lateral-redim');
    if (r) {
      var larg = Math.round(($('lateral') || {}).offsetWidth || 0);
      r.setAttribute('aria-valuenow', String(larg));
      r.setAttribute('aria-valuemin', String(LARG.min));
      r.setAttribute('aria-valuemax', String(limitesLargura().max));
    }
    redesenharMapa();
  }
  var tMapa = 0;
  function redesenharMapa() {
    clearTimeout(tMapa);
    tMapa = setTimeout(function () { var m = window.Painel && window.Painel.mapa && window.Painel.mapa(); if (m) m.invalidateSize(); posicionarBarra(); }, 60);
  }

  /* ---------- Barra do mapa: lado e altura ----------------------------- */
  function aplicarBarra() {
    var b = $('barra-mapa'), corpo = $('painel-corpo');
    if (!b || !corpo) return;
    var l = ap.layout();
    b.setAttribute('data-lado', l.barraMapa.lado);
    var vazia = $('acoes-mapa').classList.contains('zona-vazia') && !ativo;
    b.classList.toggle('barra-vazia', vazia);
    corpo.classList.toggle('barra-mapa-esq', !vazia && l.barraMapa.lado === 'esquerda');
    corpo.classList.toggle('barra-mapa-dir', !vazia && l.barraMapa.lado !== 'esquerda');
    posicionarBarra();
  }
  // Altura da barra: fração do espaço livre do mapa (assim cabe em qualquer tamanho de tela, sem sair dela)
  function posicionarBarra() {
    var b = $('barra-mapa'), mapa = $('mapa'), corpo = $('painel-corpo');
    if (!b || !mapa || !corpo || b.classList.contains('arrastando')) return;
    var l = ap.layout();
    var alto = mapa.clientHeight || corpo.clientHeight;
    var topoMin = 10;
    // botão "Participantes" (lista escondida) no mesmo lado: a barra começa abaixo dele
    var reabrir = $('btn-mostrar-lateral');
    if (reabrir && !reabrir.hidden && reabrir.offsetParent && (l.barraMapa.lado === 'direita') === !document.body.classList.contains('lateral-esquerda')) topoMin = reabrir.offsetTop + reabrir.offsetHeight + 8;
    // no modo Layout, o quadro cobre a parte de baixo: a barra fica acima dele
    if (ativo && quadro) alto = Math.max(topoMin + 90, Math.min(alto, quadro.getBoundingClientRect().top - mapa.getBoundingClientRect().top - 6));
    var livre = Math.max(0, alto - b.offsetHeight - topoMin - 10);
    b.style.top = Math.round(topoMin + livre * l.barraMapa.y) + 'px';
    b.style.maxHeight = Math.max(80, alto - topoMin - 10) + 'px';
    corpo.style.setProperty('--barra-mapa-larg', (b.classList.contains('barra-vazia') ? 0 : b.offsetWidth) + 'px');
  }

  /* ---------- Painéis que abrem a partir de um botão (Camadas, Tempo) --- */
  // Quando o botão mudou de lugar, o painel abre ao lado de onde ele está agora (sem sair do mapa).
  function ancora(id) {
    var cands = [$(id)].concat(Array.prototype.slice.call(document.querySelectorAll('[data-acao="' + id + '"]')));
    for (var i = 0; i < cands.length; i++) {
      var e = cands[i];
      if (!e || e.closest('#menu-ferramentas')) continue;
      var r = e.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) return e;
    }
    return null;
  }
  function ancorar(caixa, id, painel) {
    if (!caixa || (painel || caixa).hidden) return;
    var a = ancora(id), corpo = $('painel-corpo');
    caixa.style.top = caixa.style.bottom = caixa.style.left = caixa.style.right = caixa.style.maxHeight = '';
    if (!a || !corpo || document.body.classList.contains('gaveta')) return;
    var rc = corpo.getBoundingClientRect(), ra = a.getBoundingClientRect();
    var topo = Math.max(10, Math.min(ra.top - rc.top, rc.height - 160));
    caixa.style.top = Math.round(topo) + 'px';
    caixa.style.bottom = 'auto';
    caixa.style.maxHeight = Math.max(160, Math.round(rc.height - topo - 10)) + 'px';
    var meio = rc.left + rc.width / 2;
    if (ra.left + ra.width / 2 < meio) { caixa.style.left = Math.round(Math.max(10, ra.right - rc.left + 8)) + 'px'; caixa.style.right = 'auto'; }
    else { caixa.style.right = Math.round(Math.max(10, rc.right - ra.left + 8)) + 'px'; caixa.style.left = 'auto'; }
    caixa.classList.toggle('ancorado-esq', ra.left + ra.width / 2 < meio);
  }
  function vigiarPaineis() {
    [['camadas-painel', 'camadas-mapa', 'btn-camadas'], ['meteo-painel', 'meteo-painel', 'opt-meteo']].forEach(function (x) {
      var p = $(x[0]);
      if (!p || p._vigiado) return;
      p._vigiado = true;
      new MutationObserver(function () { if (!p.hidden) ancorar($(x[1]), x[2], p); else if (x[0] === 'camadas-painel') ancorar($(x[1]), x[2], p); })
        .observe(p, { attributes: true, attributeFilter: ['hidden'] });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Mudanças no layout                                                   */
  /* ------------------------------------------------------------------ */
  function mover(id, zona, indice) {
    ap.definirLayout(function (l) {
      var z = copiarZonas(l.zonas || PADRAO);
      ZONAS.forEach(function (k) { z[k] = z[k].filter(function (x) { return x !== id; }); });
      if (zona && z[zona]) {
        var n = indice == null ? z[zona].length : Math.max(0, Math.min(indice, z[zona].length));
        z[zona].splice(n, 0, id);
      }
      l.zonas = z;
    });
  }
  function restaurarPadrao() {
    ap.restaurarLayout();
    UI.aviso('Layout padrão restaurado.', 'ok', 2500);
  }

  /* ------------------------------------------------------------------ */
  /* Modo Layout (edição)                                                 */
  /* ------------------------------------------------------------------ */
  var ativo = false, quadro = null;

  function iniciar() {
    if (ativo) return;
    if (window.Painel && window.Painel.fecharMenu) window.Painel.fecharMenu();
    UI.fecharTodos();
    ativo = true;
    document.body.classList.add('personalizando');
    var b = $('btn-layout');
    if (b) { b.setAttribute('aria-pressed', 'true'); b.classList.add('btn-ativo'); }
    quadro = el('section', { classe: 'pers-painel', id: 'personalizar', role: 'region', 'aria-label': 'Layout da tela' });
    document.body.appendChild(quadro);
    document.addEventListener('click', bloquearCliques, true);
    document.addEventListener('keydown', teclas, true);
    document.addEventListener('pointerdown', aoApertar, true);
    aplicar();
    setTimeout(function () { posicionarBarra(); var x = $('pers-concluir'); if (x) x.focus(); }, 30);
  }

  function concluir() {
    if (!ativo) return;
    ativo = false;
    document.body.classList.remove('personalizando');
    document.removeEventListener('click', bloquearCliques, true);
    document.removeEventListener('keydown', teclas, true);
    document.removeEventListener('pointerdown', aoApertar, true);
    marcarZonas(false);
    if (quadro) quadro.remove();
    quadro = null;
    var b = $('btn-layout');
    if (b) { b.setAttribute('aria-pressed', 'false'); b.classList.remove('btn-ativo'); }
    aplicar();
    UI.aviso('Layout salvo neste aparelho.', 'ok', 2500);
  }
  function alternar() { if (ativo) concluir(); else iniciar(); }

  // Alças (×) nos botões das áreas
  function marcarZonas(ligar) {
    ZONAS.forEach(function (k) {
      var cont = $(ID_ZONA[k]);
      if (!cont) return;
      cada(cont.querySelectorAll('.btn-acao-topo'), function (b) {
        var x = b.querySelector('.pers-tirar');
        if (ligar && !x) b.appendChild(el('span', { classe: 'pers-tirar', 'aria-hidden': 'true', title: 'Mandar para Ferramentas', texto: '×' }));
        if (!ligar && x) x.remove();
      });
    });
  }
  function idDoBotao(b) { return b.getAttribute('data-acao') || b.id; }
  function itemDeZona(alvo) { return alvo && alvo.closest ? alvo.closest('.acoes-zona .btn-acao-topo') : null; }

  // No modo Layout, os botões das áreas não executam a ação: só se movem
  function bloquearCliques(ev) {
    var b = itemDeZona(ev.target);
    if (!b) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.target.closest('.pers-tirar')) mover(idDoBotao(b), null);
  }

  // Teclado: ← → (↑ ↓ na barra do mapa) mudam a ordem; Delete manda para Ferramentas; Esc conclui
  function teclas(ev) {
    if (ev.key === 'Escape' && !document.querySelector('.modal-fundo') && !document.querySelector('.pers-escolha')) { ev.preventDefault(); concluir(); return; }
    var foco = document.activeElement;
    var b = itemDeZona(foco), chip = foco && foco.closest ? foco.closest('.pers-chip') : null;
    if (!b && !chip) return;
    var id = b ? idDoBotao(b) : chip.getAttribute('data-acao');
    var z = zonasAtuais(), k = zonaDe(id, z);
    var antes = ev.key === 'ArrowLeft' || ev.key === 'ArrowUp', depois = ev.key === 'ArrowRight' || ev.key === 'ArrowDown';
    if ((antes || depois) && k) {
      ev.preventDefault();
      var i = z[k].indexOf(id), j = i + (antes ? -1 : 1);
      if (j < 0 || j >= z[k].length) return;
      mover(id, k, j);
      focarDepois(id, Boolean(chip));
    } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && k) {
      ev.preventDefault();
      mover(id, null);
      focarDepois(id, true);
    }
  }
  function focarDepois(id, noQuadro) {
    setTimeout(function () {
      var e = noQuadro ? document.querySelector('#personalizar .pers-chip[data-acao="' + id + '"]') : (ehTopo(id) && zonaDe(id) === 'topo' ? $(id) : copias[id]);
      if (e) e.focus();
    }, 0);
  }

  /* ---------- Quadro: as áreas em listas e as opções -------------------- */
  function chip(id) {
    var i = info(id);
    if (!i) return null;
    var c = el('button', { classe: 'pers-chip', type: 'button', role: 'listitem', 'data-acao': id, title: 'Arraste para outra área ou toque para escolher onde fica',
      'aria-label': i.rotulo + ': mudar de área' }, [i.icone, el('span', { texto: (!ehTopo(id) && CURTO[id]) || i.rotulo })]);
    if ($(id) && $(id).hidden) c.classList.add('pers-chip-oculto');
    c.addEventListener('click', function (ev) { if (c._arrastou) { c._arrastou = false; return; } ev.stopPropagation(); escolherArea(id, c); });
    return c;
  }
  function lista(k, ids) {
    var l = el('div', { classe: 'pers-lista', role: 'list', 'data-zona': k, 'aria-label': NOME_ZONA[k] });
    ids.forEach(function (id) { var c = chip(id); if (c) l.appendChild(c); });
    if (!l.children.length) l.appendChild(el('span', { classe: 'pers-vazio', texto: k === 'ferramentas' ? 'Tudo está nas áreas.' : 'Vazia: arraste algo para cá.' }));
    return l;
  }
  function seg(rotulo, opcoes, atual, aoEscolher) {
    return el('div', { classe: 'pers-opcao' }, [
      el('span', { classe: 'pers-rotulo', texto: rotulo }),
      el('div', { classe: 'seg', role: 'radiogroup', 'aria-label': rotulo }, Object.keys(opcoes).map(function (k) {
        return el('button', { classe: 'seg-opcao', type: 'button', role: 'radio', 'aria-checked': String(atual === k), texto: opcoes[k], onclick: function () { aoEscolher(k); } });
      })),
    ]);
  }
  function desenharQuadro() {
    if (!quadro) return;
    var z = zonasAtuais(), l = ap.layout(), a = ap.ler();
    var fora = TODOS.filter(function (id) { return !zonaDe(id, z) && $(id); });
    var lim = limitesLargura(), largAtual = Math.round(($('lateral') || {}).offsetWidth || 0);
    var faixa = el('input', { type: 'range', id: 'pers-largura', min: String(lim.min), max: String(lim.max), step: '10', value: String(largAtual || 320),
      'aria-label': 'Largura da lista de participantes', disabled: !telaLarga() });
    faixa.addEventListener('input', function () { $('painel-corpo').style.setProperty('--larg-lateral', faixa.value + 'px'); redesenharMapa(); });
    faixa.addEventListener('change', function () { var v = Number(faixa.value); ap.definirLayout(function (x) { x.lateralLarg = v; }); });
    var cantos = el('div', { classe: 'pers-cantos', role: 'radiogroup', 'aria-label': 'Canto do painel de grupos' }, ['topleft', 'topright', 'bottomleft', 'bottomright'].map(function (k) {
      return el('button', { classe: 'pers-canto pers-canto-' + k, type: 'button', role: 'radio', 'aria-checked': String(ap.posicaoGrupos() === k), 'data-canto': k,
        'aria-label': ap.posicoesGrupos[k], title: ap.posicoesGrupos[k], onclick: function () { ap.definirPosicaoGrupos(k); } });
    }));
    quadro.innerHTML = '';
    quadro.appendChild(el('div', { classe: 'pers-cabeca' }, [
      el('div', { classe: 'pers-titulo' }, [
        el('strong', { texto: 'Layout da tela' }),
        el('span', { classe: 'pers-sub', texto: 'Arraste os botões entre as áreas (na tela ou aqui), a barra do mapa pela alça e a borda da lista. Fica salvo neste aparelho.' }),
      ]),
      el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'pers-padrao', texto: 'Restaurar layout padrão', onclick: restaurarPadrao }),
      el('button', { classe: 'btn btn-pequeno btn-primario', type: 'button', id: 'pers-concluir', texto: 'Concluir', onclick: concluir }),
    ]));
    quadro.appendChild(el('div', { classe: 'pers-areas' }, ZONAS.map(function (k) {
      return el('div', { classe: 'pers-area' }, [el('span', { classe: 'pers-rotulo', texto: NOME_ZONA[k] }), lista(k, z[k])]);
    }).concat([el('div', { classe: 'pers-area pers-area-menu' }, [el('span', { classe: 'pers-rotulo', texto: NOME_ZONA.ferramentas }), lista('ferramentas', fora)])])));
    quadro.appendChild(el('div', { classe: 'pers-opcoes' }, [
      seg('Lista de participantes', { esquerda: 'À esquerda', direita: 'À direita' }, l.lateralLado, function (k) { ap.definirLayout(function (x) { x.lateralLado = k; }); }),
      el('label', { classe: 'pers-opcao' }, [el('span', { classe: 'pers-rotulo', texto: 'Largura da lista' + (telaLarga() ? '' : ' (tela larga)') }), faixa]),
      seg('Barra do mapa', { esquerda: 'Esquerda', direita: 'Direita' }, l.barraMapa.lado, function (k) { ap.definirLayout(function (x) { x.barraMapa.lado = k; }); }),
      el('div', { classe: 'pers-opcao' }, [el('span', { classe: 'pers-rotulo', texto: 'Painel de grupos' }), cantos]),
      seg('Tamanho do texto', ap.fontes, a.fonte, function (k) { ap.definirFonte(k); }),
      seg('Letra', ap.letras, a.letra, function (k) { ap.definirLetra(k); }),
    ]));
  }

  // Toque num item: escolher a área (alternativa ao arrastar, boa no celular e para quem usa teclado ou leitor de tela)
  function escolherArea(id, origem) {
    var velho = document.querySelector('.pers-escolha');
    if (velho) velho.remove();
    var k = zonaDe(id);
    var caixa = el('div', { classe: 'pers-escolha', role: 'menu', 'aria-label': 'Mover para' }, ZONAS.concat(['ferramentas']).map(function (z) {
      var atual = (k || 'ferramentas') === z;
      return el('button', { classe: 'pers-escolha-item' + (atual ? ' atual' : ''), type: 'button', role: 'menuitemradio', 'aria-checked': String(atual), texto: NOME_ZONA[z],
        onclick: function () { caixa.remove(); if (!atual) mover(id, z === 'ferramentas' ? null : z); focarDepois(id, true); } });
    }));
    document.body.appendChild(caixa);
    var r = origem.getBoundingClientRect();
    var x = Math.min(innerWidth - caixa.offsetWidth - 8, Math.max(8, r.left));
    var y = r.bottom + 4 + caixa.offsetHeight > innerHeight ? r.top - caixa.offsetHeight - 4 : r.bottom + 4;
    caixa.style.left = Math.round(x) + 'px';
    caixa.style.top = Math.round(Math.max(8, y)) + 'px';
    caixa.firstChild.focus();
    function fechar(ev) {
      if (ev.type === 'keydown' && ev.key !== 'Escape') return;
      if (ev.type === 'pointerdown' && caixa.contains(ev.target)) return;
      caixa.remove();
      document.removeEventListener('pointerdown', fechar, true);
      document.removeEventListener('keydown', fechar, true);
      if (ev.type === 'keydown') { ev.stopPropagation(); origem.focus(); }
    }
    setTimeout(function () { document.addEventListener('pointerdown', fechar, true); document.addEventListener('keydown', fechar, true); }, 0);
  }

  /* ------------------------------------------------------------------ */
  /* Arrastar (mouse e dedo: pointer events)                              */
  /* ------------------------------------------------------------------ */
  function aoApertar(ev) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    var t = ev.target;
    if (t.closest('.pers-tirar') || t.closest('.pers-escolha')) return;
    if (t.closest('#barra-mapa-alca')) { arrastarBarra(ev); return; }
    if (t.closest('#lateral-alca-lado')) { arrastarLista(ev); return; }
    var b = itemDeZona(t);
    if (b) { arrastar(ev, idDoBotao(b), b); return; }
    var c = t.closest('#personalizar .pers-chip');
    if (c) { arrastar(ev, c.getAttribute('data-acao'), c); return; }
    var g = t.closest('.controle-grupos');
    if (g) arrastarGrupos(ev, g);
  }

  // Alvos: as áreas na tela (quando visíveis) e as listas do quadro
  function alvos() {
    var r = [];
    ZONAS.forEach(function (k) {
      var cont = $(ID_ZONA[k]);
      if (!cont) return;
      var rc = (k === 'mapa' ? $('barra-mapa') : cont).getBoundingClientRect();
      if (rc.width > 2 && rc.height > 2) r.push({ zona: k, el: cont, rect: rc, vertical: k === 'mapa' });
    });
    if (quadro) {
      // o quadro rola: uma lista que saiu de vista não recebe nada (o retângulo dela fica fora do quadro, por cima da tela)
      var rq = quadro.getBoundingClientRect();
      cada(quadro.querySelectorAll('.pers-lista'), function (l) {
        var rl = l.getBoundingClientRect();
        var top = Math.max(rl.top, rq.top), bottom = Math.min(rl.bottom, rq.bottom);
        if (bottom - top < 8) return;
        r.push({ zona: l.getAttribute('data-zona'), el: l, rect: { left: rl.left, right: rl.right, top: top, bottom: bottom, width: rl.width, height: bottom - top }, vertical: false, quadro: true });
      });
    }
    return r;
  }
  function alvoEm(x, y) {
    var lista = alvos(), achado = null;
    lista.forEach(function (a) {
      var m = a.quadro ? 4 : 14, r = a.rect;
      if (x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m) achado = achado && achado.quadro && !a.quadro ? achado : a;
    });
    if (!achado) return null;
    var itens = Array.prototype.filter.call(achado.el.querySelectorAll(achado.quadro ? '.pers-chip' : '.btn-acao-topo'), function (b) {
      return !b.classList.contains('pers-origem') && !b.classList.contains('fora-do-topo') && b.getClientRects().length;
    });
    var indice = itens.length, menor = Infinity;
    itens.forEach(function (it, i) {
      var r = it.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      var d = achado.vertical ? Math.pow(y - cy, 2) + Math.pow((x - cx) * 0.2, 2) : Math.pow(x - cx, 2) + Math.pow((y - cy) * 3, 2);
      if (d < menor) { menor = d; indice = achado.vertical ? (y < cy ? i : i + 1) : (x < cx ? i : i + 1); }
    });
    return { zona: achado.zona === 'ferramentas' ? null : achado.zona, quadroMenu: achado.zona === 'ferramentas', el: achado.el, itens: itens, indice: indice, vertical: achado.vertical };
  }

  var marcador = null;
  function mostrarMarcador(a) {
    if (!marcador) marcador = el('span', { classe: 'pers-marcador', 'aria-hidden': 'true' });
    if (!a || a.quadroMenu) { if (marcador.parentNode) marcador.remove(); return; }
    marcador.classList.toggle('pers-marcador-h', Boolean(a.vertical));
    var ref = a.itens[a.indice] || null;
    if (ref) a.el.insertBefore(marcador, ref); else a.el.appendChild(marcador);
  }
  // Índice na lista guardada (o índice da tela não conta os escondidos)
  function indiceGuardado(a, id) {
    if (a.zona == null) return null;
    var ids = zonasAtuais()[a.zona].filter(function (x) { return x !== id; });
    var ref = a.itens[a.indice];
    if (!ref) return ids.length;
    var j = ids.indexOf(idDoBotao(ref));
    return j === -1 ? ids.length : j;
  }

  function arrastar(ev, id, elOrigem) {
    var x0 = ev.clientX, y0 = ev.clientY, iniciou = false, fantasma = null, ultimo = null, ptr = ev.pointerId;
    var limiar = ev.pointerType === 'touch' ? 10 : 6;
    function mov(e) {
      if (e.pointerId !== ptr) return;
      if (!iniciou) {
        if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < limiar) return;
        iniciou = true;
        var i = info(id);
        fantasma = el('div', { classe: 'pers-fantasma', 'aria-hidden': 'true' }, [i.icone, el('span', { texto: i.rotulo }), el('small', { classe: 'pers-destino' })]);
        document.body.appendChild(fantasma);
        elOrigem.classList.add('pers-origem');
        document.body.classList.add('pers-arrastando');
      }
      e.preventDefault();
      fantasma.style.transform = 'translate(' + Math.round(Math.min(innerWidth - 40, e.clientX + 12)) + 'px,' + Math.round(Math.min(innerHeight - 30, e.clientY + 12)) + 'px)';
      ultimo = alvoEm(e.clientX, e.clientY);
      mostrarMarcador(ultimo);
      cada(document.querySelectorAll('.pers-alvo'), function (x) { x.classList.remove('pers-alvo'); });
      if (ultimo) ultimo.el.classList.add('pers-alvo');
      fantasma.querySelector('.pers-destino').textContent = ultimo ? '→ ' + NOME_ZONA[ultimo.zona || 'ferramentas'] : '';
    }
    function sol(e) {
      if (e.pointerId !== ptr) return;
      document.removeEventListener('pointermove', mov);
      document.removeEventListener('pointerup', sol);
      document.removeEventListener('pointercancel', sol);
      mostrarMarcador(null);
      if (fantasma) fantasma.remove();
      elOrigem.classList.remove('pers-origem');
      document.body.classList.remove('pers-arrastando');
      cada(document.querySelectorAll('.pers-alvo'), function (x) { x.classList.remove('pers-alvo'); });
      if (e.type === 'pointercancel' || !iniciou) return;
      elOrigem._arrastou = true;
      setTimeout(function () { elOrigem._arrastou = false; }, 0);
      if (ultimo) mover(id, ultimo.zona, indiceGuardado(ultimo, id));   // soltar fora de uma área: nada muda
    }
    document.addEventListener('pointermove', mov, { passive: false });
    document.addEventListener('pointerup', sol);
    document.addEventListener('pointercancel', sol);
  }

  /* ---------- Barra do mapa: arrastar e encaixar num lado --------------- */
  function arrastarBarra(ev) {
    var b = $('barra-mapa'), mapa = $('mapa'), corpo = $('painel-corpo');
    if (!b || !mapa) return;
    ev.preventDefault();
    var rm = mapa.getBoundingClientRect(), rc = corpo.getBoundingClientRect(), rb = b.getBoundingClientRect();
    var dx = ev.clientX - rb.left, dy = ev.clientY - rb.top, ptr = ev.pointerId, lado = ap.layout().barraMapa.lado, y = 0;
    var guias = el('div', { classe: 'pers-guias', 'aria-hidden': 'true' }, [el('div', { classe: 'pers-guia pers-guia-esq' }), el('div', { classe: 'pers-guia pers-guia-dir' })]);
    guias.style.left = (rm.left - rc.left) + 'px'; guias.style.width = rm.width + 'px';
    corpo.appendChild(guias);
    b.classList.add('arrastando');
    function mov(e) {
      if (e.pointerId !== ptr) return;
      e.preventDefault();
      var x = Math.max(rm.left, Math.min(rm.right - rb.width, e.clientX - dx));
      var t = Math.max(rm.top + 10, Math.min(rm.bottom - rb.height - 10, e.clientY - dy));
      b.style.left = (x - rc.left) + 'px'; b.style.right = 'auto'; b.style.top = (t - rc.top) + 'px';
      lado = x + rb.width / 2 < rm.left + rm.width / 2 ? 'esquerda' : 'direita';
      y = (rm.height - rb.height - 20) > 0 ? (t - rm.top - 10) / (rm.height - rb.height - 20) : 0;
      guias.setAttribute('data-lado', lado);
    }
    function sol(e) {
      if (e.pointerId !== ptr) return;
      document.removeEventListener('pointermove', mov);
      document.removeEventListener('pointerup', sol);
      document.removeEventListener('pointercancel', sol);
      guias.remove();
      b.classList.remove('arrastando');
      b.style.left = b.style.right = '';
      if (e.type === 'pointercancel' || !guias.getAttribute('data-lado')) { posicionarBarra(); return; }
      // encaixe: no lado mais perto; a altura em degraus de 2% (fica alinhada e nunca sai do mapa)
      var yy = Math.round(Math.max(0, Math.min(1, y)) * 50) / 50;
      ap.definirLayout(function (l) { l.barraMapa = { lado: lado, y: yy }; });
    }
    document.addEventListener('pointermove', mov, { passive: false });
    document.addEventListener('pointerup', sol);
    document.addEventListener('pointercancel', sol);
  }

  /* ---------- Lista: arrastar para o outro lado ------------------------ */
  function arrastarLista(ev) {
    var corpo = $('painel-corpo');
    if (!corpo || !telaLarga()) return;
    ev.preventDefault();
    var ptr = ev.pointerId, rc = corpo.getBoundingClientRect(), lado = ap.layout().lateralLado;
    var alvosLado = el('div', { classe: 'pers-lados', 'aria-hidden': 'true' }, [
      el('div', { classe: 'pers-lado', 'data-lado': 'esquerda', texto: 'Lista à esquerda' }), el('div', { classe: 'pers-lado', 'data-lado': 'direita', texto: 'Lista à direita' }),
    ]);
    corpo.appendChild(alvosLado);
    function marcar() { cada(alvosLado.children, function (a) { a.classList.toggle('ativo', a.getAttribute('data-lado') === lado); }); }
    marcar();
    function mov(e) { if (e.pointerId !== ptr) return; e.preventDefault(); lado = e.clientX < rc.left + rc.width / 2 ? 'esquerda' : 'direita'; marcar(); }
    function sol(e) {
      if (e.pointerId !== ptr) return;
      document.removeEventListener('pointermove', mov);
      document.removeEventListener('pointerup', sol);
      document.removeEventListener('pointercancel', sol);
      alvosLado.remove();
      if (e.type !== 'pointercancel') ap.definirLayout(function (l) { l.lateralLado = lado; });
    }
    document.addEventListener('pointermove', mov, { passive: false });
    document.addEventListener('pointerup', sol);
    document.addEventListener('pointercancel', sol);
  }

  /* ---------- Largura da lista: arrastar a borda (sempre disponível) ---- */
  function ligarRedimensionar() {
    var r = $('lateral-redim');
    if (!r || r._ligado) return;
    r._ligado = true;
    function definir(px, gravar) {
      var lim = limitesLargura();
      px = Math.max(lim.min, Math.min(lim.max, Math.round(px)));
      $('painel-corpo').style.setProperty('--larg-lateral', px + 'px');
      r.setAttribute('aria-valuenow', String(px));
      if (gravar) ap.definirLayout(function (l) { l.lateralLarg = px; }); else redesenharMapa();
    }
    r.addEventListener('pointerdown', function (ev) {
      if (!telaLarga() || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      ev.preventDefault();
      var ptr = ev.pointerId, rc = $('painel-corpo').getBoundingClientRect(), px = 0, esq = document.body.classList.contains('lateral-esquerda');
      r.classList.add('ativo');
      document.body.classList.add('redimensionando');
      function mov(e) { if (e.pointerId !== ptr) return; e.preventDefault(); px = esq ? e.clientX - rc.left : rc.right - e.clientX; definir(px, false); }
      function sol(e) {
        if (e.pointerId !== ptr) return;
        document.removeEventListener('pointermove', mov);
        document.removeEventListener('pointerup', sol);
        document.removeEventListener('pointercancel', sol);
        r.classList.remove('ativo');
        document.body.classList.remove('redimensionando');
        if (px) definir(px, true);
      }
      document.addEventListener('pointermove', mov, { passive: false });
      document.addEventListener('pointerup', sol);
      document.addEventListener('pointercancel', sol);
    });
    r.addEventListener('keydown', function (ev) {
      if (!telaLarga()) return;
      var esq = document.body.classList.contains('lateral-esquerda'), atual = ($('lateral') || {}).offsetWidth || 320;
      var passo = ev.shiftKey ? 48 : 16, d = 0;
      if (ev.key === 'ArrowLeft') d = esq ? -passo : passo;
      else if (ev.key === 'ArrowRight') d = esq ? passo : -passo;
      else if (ev.key === 'Home') { ev.preventDefault(); definir(LARG.min, true); return; }
      else if (ev.key === 'End') { ev.preventDefault(); definir(limitesLargura().max, true); return; }
      if (!d) return;
      ev.preventDefault();
      definir(atual + d, true);
    });
    // duplo clique: volta à largura padrão
    r.addEventListener('dblclick', function () { ap.definirLayout(function (l) { l.lateralLarg = null; }); });
  }

  /* ---------- Painel de grupos: arrastar para um canto do mapa --------- */
  function arrastarGrupos(ev, cont) {
    var ctl = window.Painel && window.Painel.controleGrupos && window.Painel.controleGrupos();
    if (!ctl) return;
    ev.preventDefault();
    ev.stopPropagation();
    var mapa = window.Painel.mapa().getContainer();
    var marcas = el('div', { classe: 'pers-alvos-cantos', 'aria-hidden': 'true' }, ['topleft', 'topright', 'bottomleft', 'bottomright'].map(function (k) {
      return el('div', { classe: 'pers-alvo-canto pers-canto-' + k, 'data-canto': k });
    }));
    mapa.appendChild(marcas);
    cont.classList.add('pers-origem');
    var ptr = ev.pointerId, escolhido = ctl.getPosition();
    function canto(x, y) {
      var r = mapa.getBoundingClientRect();
      return (y < r.top + r.height / 2 ? 'top' : 'bottom') + (x < r.left + r.width / 2 ? 'left' : 'right');
    }
    function marcar() { cada(marcas.children, function (a) { a.classList.toggle('ativo', a.getAttribute('data-canto') === escolhido); }); }
    marcar();
    function mov(e) { if (e.pointerId !== ptr) return; e.preventDefault(); escolhido = canto(e.clientX, e.clientY); marcar(); }
    function sol(e) {
      if (e.pointerId !== ptr) return;
      document.removeEventListener('pointermove', mov);
      document.removeEventListener('pointerup', sol);
      document.removeEventListener('pointercancel', sol);
      marcas.remove();
      cont.classList.remove('pers-origem');
      if (e.type !== 'pointercancel') ap.definirPosicaoGrupos(escolhido);
    }
    document.addEventListener('pointermove', mov, { passive: false });
    document.addEventListener('pointerup', sol);
    document.addEventListener('pointercancel', sol);
  }

  /* ------------------------------------------------------------------ */
  /* Início                                                               */
  /* ------------------------------------------------------------------ */
  function montarAlcaLista() {
    var linha = document.querySelector('.lateral-cabeca .linha');
    if (!linha || $('lateral-alca-lado')) return;
    linha.insertBefore(el('button', { classe: 'lateral-alca-lado', type: 'button', id: 'lateral-alca-lado', title: 'Arraste para levar a lista para o outro lado',
      'aria-label': 'Levar a lista para o outro lado', onclick: function () { if (ativo) ap.definirLayout(function (l) { l.lateralLado = l.lateralLado === 'esquerda' ? 'direita' : 'esquerda'; }); } },
    [el('span', { 'aria-hidden': 'true', texto: '⇆' })]), linha.firstChild);
  }
  function iniciarModulo() {
    var b = $('btn-layout');
    if (b && !b._ligado) { b._ligado = true; b.addEventListener('click', alternar); }
    montarAlcaLista();
    ligarRedimensionar();
    vigiarPaineis();
    aplicar();
  }
  var tTela = 0;
  window.addEventListener('resize', function () { clearTimeout(tTela); tTela = setTimeout(function () { aplicarLateral(); aplicarBarra(); }, 120); });
  // A lista some/volta (lateral-oculta), a gaveta liga/desliga: a barra e a largura se ajustam
  var assinatura = '';
  new MutationObserver(function () {
    var b = document.body.classList, a = ['gaveta', 'lateral-oculta', 'lateral-esquerda', 'modo-publico'].map(function (k) { return b.contains(k) ? 1 : 0; }).join('');
    if (a === assinatura) return;
    assinatura = a;
    clearTimeout(tTela); tTela = setTimeout(function () { aplicarLateral(); aplicarBarra(); }, 80);
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  ap.aoMudar(aplicar);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciarModulo); else iniciarModulo();

  window.Personalizar = {
    iniciar: iniciar, concluir: concluir, alternar: alternar, aplicar: aplicar, ativo: function () { return ativo; },
    restaurarPadrao: restaurarPadrao, zonas: zonasAtuais, mover: mover,
    TODOS: TODOS, PADRAO: PADRAO, ZONAS: ZONAS, NO_TOPO: NO_TOPO, NO_MAPA: NO_MAPA, DO_MENU: DO_MENU,
  };
})();
