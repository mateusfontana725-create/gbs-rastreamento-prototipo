/* =====================================================================
 * perfis-acesso.js — tela "Perfis e permissões" (Menu › Configurações › aba Perfis e permissões; só administrador).
 *   Migração 090 (perfis_acesso): o administrador cria perfis (ex.: "Só ver o mapa"), marca as funções de cada um
 *   (catálogo em perfil-funcoes.js) e escolhe quem usa cada perfil. Também mostra os perfis prontos (Administrador e Responsável; Busca e Só acompanhar da 088 só se alguém usa)
 *   (Completo, Busca, Só acompanhar), que não se editam mas podem ser duplicados.
 *   Partes: cartões dos perfis, "Quem usa cada perfil" (uma linha por responsável) e o "Quadro de permissões"
 *   (funções × perfis, marca e salva vários de uma vez).
 *   É a tela que muda: o servidor continua conferindo cada ação. Administrador sempre vê tudo.
 *   API: window.PerfisAcesso = { montar(corpo) }
 * ===================================================================== */
(function () {
  'use strict';
  var C = window.Comunicacao, UI = window.UI, P = window.PerfilFuncoes;
  if (!C || !UI || !P) return;
  var el = UI.el;

  var est = { corpo: null, perfis: [], pessoas: [], quadro: {}, filtro: '', semMigracao: false, carregando: false };

  function grupos() {
    var g = {}, ordem = [];
    P.FUNCOES.forEach(function (f) { if (!g[f.grupo]) { g[f.grupo] = []; ordem.push(f.grupo); } g[f.grupo].push(f); });
    return ordem.map(function (nome) { return { nome: nome, funcoes: g[nome] }; });
  }
  // Perfis prontos mostrados na tela: Administrador (vê tudo: todas as operações e as Configurações) e Responsável
  // (todas as funções, só nas operações dele). Busca/Só acompanhar/Personalizado (088) só aparecem para quem já os usa.
  var PRONTOS = {
    admin: { nome: 'Administrador', texto: 'Vê tudo: todas as operações, todas as funções e as Configurações (usuários, perfis e permissões).' },
  };
  function prontoNome(k) { return PRONTOS[k] ? PRONTOS[k].nome : P.PERFIS[k].nome; }
  function prontoTexto(k) { return PRONTOS[k] ? PRONTOS[k].texto : P.PERFIS[k].texto; }
  function visiveisPronto(chave) {
    if (chave === 'admin') return P.CHAVES.slice();
    var esc = P.PERFIS[chave].ocultas || [];
    return P.CHAVES.filter(function (c) { return esc.indexOf(c) === -1; });
  }
  function pessoasDoPerfil(valor) {
    if (valor === 'admin') return est.pessoas.filter(function (r) { return r.admin; });
    return est.pessoas.filter(function (r) { return !r.admin && valorDe(r) === valor; });
  }
  // valor do perfil de uma pessoa: 'c:<id>' (criado), 'completo' | 'busca' | 'acompanhamento' | 'personalizado'
  function valorDe(r) { return r.perfil_id ? 'c:' + r.perfil_id : (P.PERFIS[r.perfil_funcoes] ? r.perfil_funcoes : 'completo'); }
  function contar(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }
  function botao(texto, fn, classe, extra) { return el('button', Object.assign({ classe: 'btn ' + (classe || 'btn-pequeno'), type: 'button', texto: texto, onclick: fn }, extra || {})); }

  /* ---------- Dados ----------------------------------------------------- */
  async function carregar() {
    est.carregando = true;
    try {
      var r = await Promise.all([C.rpc('admin_listar_perfis_acesso', {}), C.rpc('admin_listar_responsaveis', {})]);
      est.perfis = Array.isArray(r[0]) ? r[0] : [];
      est.pessoas = Array.isArray(r[1]) ? r[1] : [];
      est.semMigracao = false;
    } catch (e) {
      if (/admin_listar_perfis_acesso|schema cache|does not exist|Could not find/i.test(String(e && (e.message || e.codigo)))) est.semMigracao = true;
      else throw e;
    } finally { est.carregando = false; }
  }

  async function montar(corpo) {
    est.corpo = corpo || est.corpo;
    if (!est.corpo) return;
    est.corpo.textContent = '';
    est.corpo.appendChild(el('p', { classe: 'muted', texto: 'Carregando perfis…' }));
    try { await carregar(); } catch (e) {
      est.corpo.textContent = '';
      est.corpo.appendChild(el('p', { classe: 'erro-form', texto: e.message || 'Não foi possível carregar os perfis.' }));
      est.corpo.appendChild(botao('Tentar de novo', function () { montar(); }, 'btn'));
      return;
    }
    est.quadro = {};
    desenhar();
  }

  function desenhar() {
    var c = est.corpo;
    if (!c) return;
    c.textContent = '';
    c.appendChild(el('div', { classe: 'pa-topo' }, [
      el('div', null, [
        el('h2', { classe: 'titulo-com-dica', texto: 'Perfis e permissões' }, [UI.dica('Crie perfis com as funções que cada pessoa vê no painel (ex.: só ver o mapa) e escolha quem usa cada um. Administrador sempre vê tudo. É a tela que muda: o servidor continua conferindo cada ação de cada pessoa.')]),
        el('p', { classe: 'muted', texto: contar(est.perfis.length, 'perfil criado', 'perfis criados') + ' · ' + contar(est.pessoas.filter(function (r) { return !r.admin; }).length, 'usuário', 'usuários') + ' sem ser administrador' }),
      ]),
      el('div', { classe: 'pa-topo-acoes' }, [
        botao('Atualizar', function () { montar(); }, 'btn btn-pequeno'),
        botao('+ Novo perfil', function () { editarPerfil(null); }, 'btn btn-primario', { id: 'pa-novo', disabled: est.semMigracao }),
      ]),
    ]));
    if (est.semMigracao) {
      c.appendChild(el('p', { classe: 'nota', texto: 'Para criar perfis, rode a migração 090 no Supabase. Enquanto isso, use Usuários › pessoa › Funções visíveis (perfis prontos).' }));
    }
    c.appendChild(secaoPerfis());
    c.appendChild(secaoPessoas());
    c.appendChild(secaoQuadro());
  }

  /* ---------- Cartões dos perfis ----------------------------------------- */
  function secaoPerfis() {
    var lista = el('ul', { classe: 'pa-cartoes' });
    est.perfis.forEach(function (p) {
      var n = pessoasDoPerfil('c:' + p.id).length;
      lista.appendChild(el('li', { classe: 'pa-cartao' }, [
        el('div', { classe: 'pa-cartao-topo' }, [el('strong', { texto: p.nome }), el('span', { classe: 'selo selo-neutro', texto: 'Criado' })]),
        p.descricao ? el('small', { classe: 'muted', texto: p.descricao }) : null,
        el('div', { classe: 'pa-barra', title: p.funcoes.length + ' de ' + P.CHAVES.length + ' funções' }, [el('i', { style: 'width:' + Math.round(100 * contarValidas(p.funcoes) / P.CHAVES.length) + '%' })]),
        el('small', { texto: contarValidas(p.funcoes) + ' de ' + P.CHAVES.length + ' funções · ' + contar(n, 'pessoa', 'pessoas') }),
        el('div', { classe: 'pa-cartao-acoes' }, [
          botao('Editar', function () { editarPerfil(p); }),
          botao('Duplicar', function () { editarPerfil({ nome: p.nome + ' (cópia)', descricao: p.descricao, funcoes: p.funcoes.slice() }, true); }),
          botao('Excluir', function () { excluirPerfil(p); }, 'btn-pequeno btn-perigo'),
        ]),
      ]));
    });
    // prontos: Administrador e Responsável sempre; Busca e Só acompanhar (088) só se alguém ainda usa
    ['admin', 'completo', 'busca', 'acompanhamento'].filter(function (k) { return k === 'admin' || k === 'completo' || pessoasDoPerfil(k).length; }).forEach(function (k) {
      var vis = visiveisPronto(k), n = pessoasDoPerfil(k).length;
      lista.appendChild(el('li', { classe: 'pa-cartao pa-pronto' }, [
        el('div', { classe: 'pa-cartao-topo' }, [el('strong', { texto: prontoNome(k) }), el('span', { classe: 'selo selo-neutro', texto: 'Pronto' })]),
        el('small', { classe: 'muted', texto: prontoTexto(k) }),
        el('div', { classe: 'pa-barra' }, [el('i', { style: 'width:' + Math.round(100 * vis.length / P.CHAVES.length) + '%' })]),
        el('small', { texto: vis.length + ' de ' + P.CHAVES.length + ' funções · ' + contar(n, 'pessoa', 'pessoas') }),
        el('div', { classe: 'pa-cartao-acoes' }, [
          k === 'admin' ? el('small', { classe: 'muted', texto: 'Escolha "Administrador" no perfil da pessoa, abaixo.' })
            : botao('Duplicar e ajustar', function () { editarPerfil({ nome: prontoNome(k) + ' (ajustado)', descricao: prontoTexto(k).slice(0, 300), funcoes: vis }, true); }, 'btn-pequeno', { disabled: est.semMigracao }),
        ]),
      ]));
    });
    return UI.secao('Perfis', [lista], { dica: 'Administrador vê tudo; Responsável tem todas as funções, mas só nas operações dele. Perfis prontos não se editam; duplique o Responsável para criar um perfil com menos funções. Uma função nova do painel aparece escondida nos perfis criados até você marcá-la.' });
  }
  function contarValidas(lista) { return (lista || []).filter(function (c) { return P.CHAVES.indexOf(c) !== -1; }).length; }

  /* ---------- Quem usa cada perfil --------------------------------------- */
  function opcoesPerfil(r) {
    var atual = r.admin ? 'admin' : valorDe(r), ops = [];
    ops.push(el('option', { value: 'admin', texto: 'Administrador (vê tudo)' }));
    ops.push(el('option', { value: 'completo', texto: 'Responsável (só as operações dele)' }));
    est.perfis.forEach(function (p) { ops.push(el('option', { value: 'c:' + p.id, texto: p.nome })); });
    if (atual === 'busca' || atual === 'acompanhamento') ops.push(el('option', { value: atual, texto: P.PERFIS[atual].nome + ' (antigo)' }));
    if (atual === 'personalizado') ops.push(el('option', { value: 'personalizado', texto: 'Personalizado (só desta pessoa)' }));
    var s = el('select', { classe: 'campo campo-pequeno', 'aria-label': 'Perfil de ' + r.nome }, ops);
    s.value = atual;
    return s;
  }
  function secaoPessoas() {
    var busca = el('input', { classe: 'campo campo-pequeno', type: 'search', id: 'pa-busca', placeholder: 'Buscar pessoa', 'aria-label': 'Buscar pessoa' });
    busca.value = est.filtro;
    var corpo = el('tbody');
    function linhas() {
      corpo.textContent = '';
      var f = est.filtro.toLowerCase();
      est.pessoas.filter(function (r) { return !f || ((r.nome || '') + ' ' + (r.email || '')).toLowerCase().indexOf(f) !== -1; }).forEach(function (r) {
        var cel;
        if (r.eu) cel = el('span', { classe: 'selo selo-responsavel', texto: 'Administrador · você' });
        else {
          cel = opcoesPerfil(r);
          cel.addEventListener('change', function () { trocarPerfil(r, cel.value, cel); });
        }
        corpo.appendChild(el('tr', { classe: r.ativo ? '' : 'inativo' }, [
          el('td', null, [el('strong', { texto: r.nome }), el('br'), el('small', { classe: 'muted', texto: (r.email || '') + (r.ativo ? '' : ' · desativado') })]),
          el('td', null, [cel]),
        ]));
      });
      if (!corpo.children.length) corpo.appendChild(el('tr', null, [el('td', { colspan: '2', classe: 'muted', texto: 'Ninguém com essa busca.' })]));
    }
    busca.addEventListener('input', function () { est.filtro = busca.value; linhas(); });
    linhas();
    return UI.secao('Quem usa cada perfil', [busca, el('div', { classe: 'pa-tabela-caixa' }, [el('table', { classe: 'pa-tabela' }, [
      el('thead', null, [el('tr', null, [el('th', { texto: 'Usuário' }), el('th', { texto: 'Perfil' })])]), corpo])])],
    { dica: 'Muda na hora; vale na próxima vez que a pessoa abrir o painel. "Personalizado (só desta pessoa)" é ajustado em Usuários › pessoa › Funções visíveis.' });
  }
  async function trocarPerfil(r, valor, sel) {
    var virarAdmin = valor === 'admin' && !r.admin, deixarAdmin = valor !== 'admin' && r.admin;
    if (virarAdmin || deixarAdmin) {
      var ok = await UI.confirmar({ titulo: r.nome, texto: virarAdmin ? r.nome + ' passará a ser administrador: vê todas as operações e as Configurações (usuários, perfis e permissões). Confirma?'
        : r.nome + ' deixará de ser administrador e passará a ver só as operações dele, com o perfil escolhido. Confirma?', ok: 'Confirmar' });
      if (!ok) { sel.value = r.admin ? 'admin' : valorDe(r); return; }
    }
    sel.disabled = true;
    try {
      if (virarAdmin || deixarAdmin) est.pessoas = await C.rpc('admin_alterar_responsavel', { p_user: r.user_id, p_admin: virarAdmin });
      if (virarAdmin) { UI.aviso(r.nome + ' agora é administrador.', 'ok'); desenhar(); return; }
      var lista = valor.indexOf('c:') === 0
        ? await C.rpc('admin_definir_perfil_acesso', { p_user: r.user_id, p_perfil: valor.slice(2) })
        : await C.rpc('admin_definir_funcoes', { p_user: r.user_id, p_perfil: valor, p_ocultas: valor === 'personalizado' ? (r.funcoes_ocultas || []) : [] });
      est.pessoas = Array.isArray(lista) ? lista : est.pessoas;
      UI.aviso(r.nome + ' agora usa o perfil "' + sel.options[sel.selectedIndex].textContent.replace(/ \(.*\)$/, '') + '".', 'ok');
      var rolagem = window.scrollY;
      desenhar();
      window.scrollTo(0, rolagem);
    } catch (e) {
      UI.aviso(e.message || 'Não foi possível trocar o perfil.', 'erro');
      montar();
    }
  }

  /* ---------- Quadro de permissões (funções × perfis) --------------------- */
  function marcadoNoQuadro(p, chave) {
    var q = est.quadro[p.id];
    return (q || p.funcoes).indexOf(chave) !== -1;
  }
  function secaoQuadro() {
    var prontos = ['admin', 'completo'];
    var mudados = Object.keys(est.quadro);
    var salvar = botao(mudados.length ? 'Salvar alterações (' + mudados.length + ')' : 'Salvar alterações', salvarQuadro, 'btn btn-escuro btn-pequeno', { id: 'pa-quadro-salvar', disabled: !mudados.length });
    var desfazer = botao('Desfazer', function () { est.quadro = {}; desenhar(); }, 'btn btn-pequeno', { disabled: !mudados.length });
    var cab = [el('th', { texto: 'Função' })]
      .concat(est.perfis.map(function (p) { return el('th', { classe: 'pa-col', title: p.descricao || p.nome, texto: p.nome }); }))
      .concat(prontos.map(function (k) { return el('th', { classe: 'pa-col pa-col-pronto', title: prontoTexto(k), texto: prontoNome(k) }); }));
    var corpo = el('tbody');
    grupos().forEach(function (g) {
      var linhaGrupo = [el('th', { classe: 'pa-grupo', scope: 'rowgroup', texto: g.nome })];
      est.perfis.forEach(function (p) {
        var todas = g.funcoes.every(function (f) { return marcadoNoQuadro(p, f.chave); });
        linhaGrupo.push(el('td', { classe: 'pa-grupo pa-col' }, [botao(todas ? 'nenhuma' : 'todas', function () {
          var atual = (est.quadro[p.id] || p.funcoes).slice();
          g.funcoes.forEach(function (f) {
            var i = atual.indexOf(f.chave);
            if (todas && i !== -1) atual.splice(i, 1);
            if (!todas && i === -1) atual.push(f.chave);
          });
          marcarQuadro(p, atual);
        }, 'link-botao pa-todas', { title: (todas ? 'Desmarcar' : 'Marcar') + ' todas de "' + g.nome + '" em ' + p.nome })]));
      });
      prontos.forEach(function () { linhaGrupo.push(el('td', { classe: 'pa-grupo pa-col' })); });
      corpo.appendChild(el('tr', null, linhaGrupo));
      g.funcoes.forEach(function (f) {
        var tds = [el('td', { texto: f.nome })];
        est.perfis.forEach(function (p) {
          var cx = el('input', { type: 'checkbox', 'aria-label': f.nome + ' em ' + p.nome });
          cx.checked = marcadoNoQuadro(p, f.chave);
          cx.addEventListener('change', function () {
            var atual = (est.quadro[p.id] || p.funcoes).filter(function (c) { return c !== f.chave; });
            if (cx.checked) atual.push(f.chave);
            marcarQuadro(p, atual);
          });
          tds.push(el('td', { classe: 'pa-col' + (est.quadro[p.id] && (est.quadro[p.id].indexOf(f.chave) !== -1) !== (p.funcoes.indexOf(f.chave) !== -1) ? ' pa-mudou' : '') }, [cx]));
        });
        prontos.forEach(function (k) {
          var ve = visiveisPronto(k).indexOf(f.chave) !== -1;
          tds.push(el('td', { classe: 'pa-col pa-col-pronto', title: ve ? 'aparece' : 'escondida', texto: ve ? '✓' : '—' }));
        });
        corpo.appendChild(el('tr', null, tds));
      });
    });
    return UI.secao('Quadro de permissões', [
      est.perfis.length ? null : el('p', { classe: 'muted', texto: 'Crie um perfil para marcar as funções aqui. As colunas dos perfis prontos são só para consulta.' }),
      el('div', { classe: 'pa-quadro-acoes' }, [desfazer, salvar]),
      el('div', { classe: 'pa-tabela-caixa' }, [el('table', { classe: 'pa-tabela pa-quadro' }, [el('thead', null, [el('tr', null, cab)]), corpo])]),
    ], { dica: 'Cada coluna é um perfil; marcado = a função aparece para quem usa o perfil. Marque à vontade e salve de uma vez.' });
  }
  function marcarQuadro(p, lista) {
    var igual = lista.length === p.funcoes.length && lista.every(function (c) { return p.funcoes.indexOf(c) !== -1; });
    if (igual) delete est.quadro[p.id]; else est.quadro[p.id] = lista;
    var caixa = est.corpo.querySelector('.pa-quadro'), rol = caixa ? caixa.parentNode.scrollLeft : 0, y = window.scrollY;
    desenhar();
    var nova = est.corpo.querySelector('.pa-quadro');
    if (nova) nova.parentNode.scrollLeft = rol;
    window.scrollTo(0, y);
  }
  async function salvarQuadro() {
    var ids = Object.keys(est.quadro);
    var erros = [];
    for (var i = 0; i < ids.length; i++) {
      var p = est.perfis.filter(function (x) { return x.id === ids[i]; })[0];
      if (!p) continue;
      try {
        est.perfis = await C.rpc('admin_salvar_perfil_acesso', { p_id: p.id, p_nome: p.nome, p_descricao: p.descricao || '', p_funcoes: est.quadro[p.id] });
        delete est.quadro[p.id];
      } catch (e) { erros.push(p.nome + ': ' + e.message); }
    }
    if (erros.length) UI.aviso('Alguns perfis não foram salvos. ' + erros.join(' · '), 'erro');
    else UI.aviso(contar(ids.length, 'perfil salvo', 'perfis salvos') + '. Vale na próxima vez que cada pessoa abrir o painel.', 'ok');
    desenhar();
  }

  /* ---------- Criar / editar um perfil ------------------------------------ */
  function editarPerfil(p, copia) {
    var novo = !p || copia;
    var base = p || { nome: '', descricao: '', funcoes: P.MODELOS.mapa.funcoes.slice() };
    var nome = el('input', { classe: 'campo', id: 'pa-nome', maxlength: '60', autocomplete: 'off', placeholder: 'Ex.: Só ver o mapa' });
    nome.value = base.nome || '';
    var desc = el('textarea', { classe: 'campo', id: 'pa-desc', maxlength: '300', rows: '2', placeholder: 'Para quem é este perfil (opcional)' });
    desc.value = base.descricao || '';
    var marcadas = (base.funcoes || []).filter(function (c) { return P.CHAVES.indexOf(c) !== -1; });
    var contador = el('strong', { classe: 'pa-contador' });
    var caixas = el('div', { classe: 'pf-funcoes' });
    function redesenharCaixas() {
      caixas.textContent = '';
      grupos().forEach(function (g) {
        var todas = g.funcoes.every(function (f) { return marcadas.indexOf(f.chave) !== -1; });
        caixas.appendChild(el('fieldset', { classe: 'pf-grupo' }, [
          el('legend', null, [g.nome + ' ', botao(todas ? 'nenhuma' : 'todas', function () {
            g.funcoes.forEach(function (f) {
              var i = marcadas.indexOf(f.chave);
              if (todas && i !== -1) marcadas.splice(i, 1);
              if (!todas && i === -1) marcadas.push(f.chave);
            });
            redesenharCaixas();
          }, 'link-botao pa-todas')]),
        ].concat(g.funcoes.map(function (f) {
          var c = el('input', { type: 'checkbox', value: f.chave, id: 'pa-f-' + f.chave });
          c.checked = marcadas.indexOf(f.chave) !== -1;
          c.addEventListener('change', function () {
            var i = marcadas.indexOf(f.chave);
            if (c.checked && i === -1) marcadas.push(f.chave);
            if (!c.checked && i !== -1) marcadas.splice(i, 1);
            redesenharCaixas();
          });
          return el('label', { classe: 'pf-funcao', for: 'pa-f-' + f.chave }, [c, el('span', { texto: f.nome })]);
        }))));
      });
      contador.textContent = marcadas.length + ' de ' + P.CHAVES.length + ' funções aparecem';
    }
    redesenharCaixas();
    var modelos = el('div', { classe: 'pa-modelos' }, Object.keys(P.MODELOS).map(function (k) {
      return botao(P.MODELOS[k].nome, function () { marcadas = P.MODELOS[k].funcoes.slice(); redesenharCaixas(); }, 'btn btn-pequeno');
    }));
    // quem usa (não administradores)
    var quem = est.pessoas.filter(function (r) { return !r.admin; });
    var escolhidos = {};
    quem.forEach(function (r) { escolhidos[r.user_id] = !novo && r.perfil_id === base.id; });
    var listaQuem = el('div', { classe: 'pa-quem' }, quem.length ? quem.map(function (r) {
      var c = el('input', { type: 'checkbox', id: 'pa-q-' + r.user_id });
      c.checked = escolhidos[r.user_id];
      c.addEventListener('change', function () { escolhidos[r.user_id] = c.checked; });
      var atual = r.perfil_id ? (r.perfil_nome || 'perfil criado') : P.nomePerfil(r);
      return el('label', { classe: 'pf-funcao', for: 'pa-q-' + r.user_id }, [c, el('span', { texto: r.nome + (r.ativo ? '' : ' (desativado)') }), el('small', { classe: 'muted', texto: ' · hoje: ' + atual })]);
    }) : [el('p', { classe: 'muted', texto: 'Nenhum usuário sem ser administrador.' })]);
    var erro = el('p', { classe: 'erro-form', hidden: true });
    var btnSalvar = el('button', { classe: 'btn btn-escuro', type: 'button', id: 'pa-salvar', texto: novo ? 'Criar perfil' : 'Salvar' });
    var fechar = UI.abrirModal(el('div', { classe: 'pa-editor' }, [
      el('h2', { id: 'modal-titulo', texto: novo ? 'Novo perfil de acesso' : 'Perfil · ' + base.nome }),
      UI.dica('Marque as funções que aparecem para quem usar este perfil. O mapa da operação sempre aparece; sem nenhuma função marcada a pessoa só vê o mapa e a lista de participantes.'),
      UI.secao('Identificação', [UI.grade([UI.campo('Nome', nome, { para: 'pa-nome' }), UI.campo('Descrição', desc, { para: 'pa-desc', opcional: true })])]),
      UI.secao('Começar de um modelo', [modelos]),
      UI.secao('Funções', [contador, caixas], { dica: 'Marcadas = aparecem. "todas"/"nenhuma" marca o grupo inteiro.' }),
      UI.secao('Quem usa este perfil', [listaQuem], { dica: 'Quem você marcar passa a usar este perfil. Quem desmarcar volta ao perfil pronto que tinha (Completo, se nunca teve outro).' }),
      erro,
      UI.rodape([el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btnSalvar]),
    ]), { tamanho: 'largo', fecharNoFundo: false });
    setTimeout(function () { nome.focus(); }, 40);
    btnSalvar.addEventListener('click', async function () {
      var n = nome.value.replace(/\s+/g, ' ').trim();
      erro.hidden = true;
      if (n.length < 2) { erro.textContent = 'Dê um nome ao perfil (pelo menos 2 letras).'; erro.hidden = false; nome.focus(); return; }
      btnSalvar.disabled = true;
      try {
        var lista = await C.rpc('admin_salvar_perfil_acesso', { p_id: novo ? null : base.id, p_nome: n, p_descricao: desc.value.trim(), p_funcoes: marcadas });
        est.perfis = Array.isArray(lista) ? lista : est.perfis;
        var salvo = est.perfis.filter(function (x) { return x.nome.toLowerCase() === n.toLowerCase(); })[0];
        var usuarios = Object.keys(escolhidos).filter(function (u) { return escolhidos[u]; });
        var mudouQuem = quem.some(function (r) { return escolhidos[r.user_id] !== (!novo && r.perfil_id === base.id); });
        if (salvo && mudouQuem) est.pessoas = await C.rpc('admin_atribuir_perfil_acesso', { p_perfil: salvo.id, p_usuarios: usuarios });
        if (salvo) delete est.quadro[salvo.id];
        fechar();
        UI.aviso('Perfil "' + n + '" ' + (novo ? 'criado' : 'salvo') + '. Vale na próxima vez que cada pessoa abrir o painel.', 'ok', 5000);
        if (mudouQuem || novo) await montar(); else desenhar();
      } catch (e) {
        erro.textContent = e.message || 'Não foi possível salvar.';
        erro.hidden = false;
        btnSalvar.disabled = false;
      }
    });
  }

  async function excluirPerfil(p) {
    var usam = pessoasDoPerfil('c:' + p.id);
    var destino = el('select', { classe: 'campo', id: 'pa-destino' }, [el('option', { value: '', texto: 'Voltar ao perfil pronto de cada pessoa' })]
      .concat(est.perfis.filter(function (x) { return x.id !== p.id; }).map(function (x) { return el('option', { value: x.id, texto: x.nome }); })));
    var ok = await UI.confirmar({
      titulo: 'Excluir o perfil "' + p.nome + '"?',
      texto: usam.length ? contar(usam.length, 'pessoa usa', 'pessoas usam') + ' este perfil (' + usam.map(function (r) { return r.nome; }).join(', ') + '). Escolha para onde vão.' : 'Ninguém usa este perfil.',
      detalhe: usam.length ? UI.campo('Quem usa passa para', destino, { para: 'pa-destino' }) : null,
      ok: 'Excluir', perigo: true,
    });
    if (!ok) return;
    try {
      est.perfis = await C.rpc('admin_excluir_perfil_acesso', { p_id: p.id, p_mover_para: destino.value || null });
      delete est.quadro[p.id];
      UI.aviso('Perfil "' + p.nome + '" excluído.', 'ok');
      await montar();
    } catch (e) { UI.aviso(e.message || 'Não foi possível excluir.', 'erro'); }
  }

  window.PerfisAcesso = { montar: montar };
})();
