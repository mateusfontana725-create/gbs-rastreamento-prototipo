/* =====================================================================
 * perfis-acesso.js — tela "Perfis e permissões" (Menu › Usuários › aba Perfis e permissões; só administrador).
 *   Migração 090 (perfis_acesso) + 091 (perfil padrão): o administrador cria, edita, duplica e exclui perfis, marca as
 *   funções de cada um (catálogo em perfil-funcoes.js) e escolhe quem usa cada perfil.
 *     Administrador   fixo: vê tudo, todas as operações e a tela Usuários (P.SO_ADMIN). Escolhido no perfil da pessoa.
 *     Responsável     o perfil PADRÃO (perfis_acesso.padrao): editável como qualquer outro; vale para quem não tem outro
 *                     perfil; não se exclui (dá para tornar outro perfil o padrão). Sem a 091 aparece fixo (tudo).
 *     Busca / Só acompanhar / Personalizado (088) só aparecem para quem ainda os usa.
 *   Partes: cartões dos perfis, "Quem usa cada perfil" (uma linha por usuário) e o "Quadro de permissões"
 *   (funções × perfis, marca e salva vários de uma vez). Grava por admin_gravar_perfil_acesso (com o catálogo da tela;
 *   sem a 091, admin_salvar_perfil_acesso).
 *   É a tela que muda: o servidor continua conferindo cada ação. Administrador sempre vê tudo.
 *   API: window.PerfisAcesso = { montar(corpo) }
 * ===================================================================== */
(function () {
  'use strict';
  var C = window.Comunicacao, UI = window.UI, P = window.PerfilFuncoes;
  if (!C || !UI || !P) return;
  var el = UI.el;

  var est = { corpo: null, perfis: [], pessoas: [], quadro: {}, quadroPerfil: null, filtro: '', semMigracao: false, sem091: false };

  var ADMIN = { nome: 'Administrador', texto: 'Vê tudo: todas as operações de todos os usuários, todas as funções e a tela Usuários (cadastro, perfis e permissões). Não se edita.' };

  function padrao() { return est.perfis.filter(function (p) { return p.padrao; })[0] || null; }
  function vis(p) { return P.visiveisDoPerfil(p); }
  function visPronto(k) {
    if (k === 'admin') return P.CHAVES.slice();
    var esc = P.PERFIS[k].ocultas || [];
    return P.CHAVES.filter(function (c) { return esc.indexOf(c) === -1; });
  }
  // valor do perfil de uma pessoa: 'admin' | 'c:<id>' (criado ou o padrão) | 'completo' (sem a 091) | 'busca' | 'acompanhamento' | 'personalizado'
  function valorDe(r) {
    if (r.admin) return 'admin';
    if (r.perfil_id) return 'c:' + r.perfil_id;
    var f = P.PERFIS[r.perfil_funcoes] ? r.perfil_funcoes : 'completo';
    if (f === 'completo' && padrao()) return 'c:' + padrao().id;
    return f;
  }
  function pessoasDoPerfil(valor) { return est.pessoas.filter(function (r) { return valorDe(r) === valor; }); }
  function contar(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }
  function botao(texto, fn, classe, extra) { return el('button', Object.assign({ classe: 'btn ' + (classe || 'btn-pequeno'), type: 'button', texto: texto, onclick: fn }, extra || {})); }
  function semFuncao(e) { return /admin_gravar_perfil_acesso|admin_perfil_acesso_padrao|schema cache|does not exist|Could not find/i.test(String(e && (e.message || e.codigo))); }
  function nomeComPadrao(p) { return p.nome + (p.padrao ? ' (padrão)' : ''); }

  /* ---------- Dados ----------------------------------------------------- */
  async function carregar() {
    try {
      var r = await Promise.all([C.rpc('admin_listar_perfis_acesso', {}), C.rpc('admin_listar_responsaveis', {})]);
      est.perfis = Array.isArray(r[0]) ? r[0] : [];
      est.pessoas = Array.isArray(r[1]) ? r[1] : [];
      est.semMigracao = false;
      est.sem091 = !padrao();
    } catch (e) {
      if (/admin_listar_perfis_acesso|schema cache|does not exist|Could not find/i.test(String(e && (e.message || e.codigo)))) {
        est.semMigracao = true; est.sem091 = true;
        try { est.pessoas = await C.rpc('admin_listar_responsaveis', {}); } catch (e2) { est.pessoas = []; }
      } else throw e;
    }
  }
  // grava um perfil (com o catálogo da tela, para a função nova aparecer só no padrão); sem a 091, pelo nome antigo
  async function gravar(id, nome, descricao, funcoes) {
    try {
      return await C.rpc('admin_gravar_perfil_acesso', { p_id: id || null, p_nome: nome, p_descricao: descricao || '', p_funcoes: funcoes, p_conhecidas: P.CHAVES });
    } catch (e) {
      if (!semFuncao(e)) throw e;
      return C.rpc('admin_salvar_perfil_acesso', { p_id: id || null, p_nome: nome, p_descricao: descricao || '', p_funcoes: funcoes });
    }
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
  function redesenharNoLugar() {
    var caixa = est.corpo.querySelector('.pa-grade'), rol = caixa ? caixa.parentNode.scrollLeft : 0, y = window.scrollY;
    desenhar();
    var nova = est.corpo.querySelector('.pa-grade');
    if (nova) nova.parentNode.scrollLeft = rol;
    window.scrollTo(0, y);
  }

  function desenhar() {
    var c = est.corpo;
    if (!c) return;
    c.textContent = '';
    c.appendChild(el('div', { classe: 'pa-topo' }, [
      el('div', null, [
        el('h2', { classe: 'titulo-com-dica', texto: 'Perfis e permissões' }, [UI.dica('Cada perfil diz quais funções aparecem no painel para quem o usa. Administrador vê tudo e não se edita. Responsável é o perfil padrão: vale para todo usuário que não tem outro perfil, e você pode editar as funções dele. É a tela que muda: o servidor continua conferindo cada ação de cada pessoa.')]),
        el('p', { classe: 'muted', texto: contar(est.perfis.length + 1, 'perfil', 'perfis') + ' · ' + contar(est.pessoas.length, 'usuário', 'usuários') + ' · ' + P.CHAVES.length + ' funções no catálogo' }),
      ]),
      el('div', { classe: 'pa-topo-acoes' }, [
        botao('Atualizar', function () { montar(); }, 'btn btn-pequeno'),
        botao('+ Novo perfil', function () { editarPerfil(null); }, 'btn btn-primario', { id: 'pa-novo', disabled: est.semMigracao }),
      ]),
    ]));
    if (est.semMigracao) c.appendChild(el('p', { classe: 'nota', texto: 'Para criar e editar perfis, rode as migrações 090 e 091 no Supabase.' }));
    else if (est.sem091) c.appendChild(el('p', { classe: 'nota', id: 'pa-aviso-091', texto: 'Para editar o perfil Responsável, rode a migração 091 no Supabase. Até lá ele mostra todas as funções.' }));
    c.appendChild(secaoPerfis());
    c.appendChild(secaoPessoas());
    c.appendChild(secaoQuadro());
  }

  /* ---------- Cartões dos perfis ----------------------------------------- */
  function cartao(titulo, selo, texto, nVis, nPessoas, acoes, classe) {
    return el('li', { classe: 'pa-cartao' + (classe ? ' ' + classe : '') }, [
      el('div', { classe: 'pa-cartao-topo' }, [el('strong', { texto: titulo }), el('span', { classe: 'selo selo-neutro', texto: selo })]),
      texto ? el('small', { classe: 'muted', texto: texto }) : null,
      el('div', { classe: 'pa-barra', title: nVis + ' de ' + P.CHAVES.length + ' funções' }, [el('i', { style: 'width:' + Math.round(100 * nVis / P.CHAVES.length) + '%' })]),
      el('small', { texto: nVis + ' de ' + P.CHAVES.length + ' funções · ' + contar(nPessoas, 'usuário', 'usuários') }),
      el('div', { classe: 'pa-cartao-acoes' }, acoes),
    ]);
  }
  function secaoPerfis() {
    var lista = el('ul', { classe: 'pa-cartoes', id: 'pa-cartoes' });
    lista.appendChild(cartao(ADMIN.nome, 'Fixo', ADMIN.texto, P.CHAVES.length, pessoasDoPerfil('admin').length,
      [el('small', { classe: 'muted', texto: 'Mais ' + P.SO_ADMIN.length + ' só dele (veja no quadro). Escolha "Administrador" no perfil da pessoa, abaixo.' })], 'pa-pronto'));
    if (est.sem091) {
      lista.appendChild(cartao('Responsável', 'Fixo', P.PERFIS.completo.texto, P.CHAVES.length, pessoasDoPerfil('completo').length, [
        botao('Duplicar e ajustar', function () { editarPerfil({ nome: 'Responsável (ajustado)', descricao: '', funcoes: P.CHAVES.slice() }, true); }, 'btn-pequeno', { disabled: est.semMigracao }),
      ], 'pa-pronto'));
    }
    est.perfis.forEach(function (p) {
      var acoes = [
        botao('Editar', function () { editarPerfil(p); }, 'btn-pequeno', { 'data-perfil': p.nome }),
        botao('Permissões', function () { verPermissoes(p.id); }, 'btn-pequeno'),
        botao('Duplicar', function () { editarPerfil({ nome: p.nome + ' (cópia)', descricao: p.descricao, funcoes: vis(p) }, true); }),
      ];
      if (p.padrao) acoes.push(el('small', { classe: 'muted', texto: 'Padrão: não se exclui.' }));
      else {
        acoes.push(botao('Tornar padrão', function () { tornarPadrao(p); }, 'btn-pequeno', { disabled: est.sem091, title: 'Passa a valer para todo usuário sem outro perfil' }));
        acoes.push(botao('Excluir', function () { excluirPerfil(p); }, 'btn-pequeno btn-perigo'));
      }
      var texto = p.descricao || (p.padrao ? 'Vale para todo usuário que não é administrador e não tem outro perfil. Vê só as operações que criou ou para as quais foi adicionado.' : '');
      lista.appendChild(cartao(p.nome, p.padrao ? 'Padrão' : 'Criado', texto, vis(p).length, pessoasDoPerfil('c:' + p.id).length, acoes, p.padrao ? 'pa-padrao' : ''));
    });
    ['busca', 'acompanhamento', 'personalizado'].forEach(function (k) {
      var n = pessoasDoPerfil(k).length;
      if (!n) return;
      lista.appendChild(cartao(P.PERFIS[k].nome, 'Antigo', P.PERFIS[k].texto + ' Troque o perfil dessas pessoas abaixo.', k === 'personalizado' ? 0 : visPronto(k).length, n,
        k === 'personalizado' ? [] : [botao('Duplicar e ajustar', function () { editarPerfil({ nome: P.PERFIS[k].nome + ' (ajustado)', descricao: '', funcoes: visPronto(k) }, true); }, 'btn-pequeno', { disabled: est.semMigracao })], 'pa-pronto'));
    });
    return UI.secao('Perfis', [lista], { dica: 'Editar muda as funções de todo mundo que usa o perfil (vale na próxima vez que a pessoa abrir o painel). Excluir passa quem usava para outro perfil; nada é apagado.' });
  }

  /* ---------- Quem usa cada perfil --------------------------------------- */
  function opcoesPerfil(r) {
    var atual = valorDe(r), ops = [el('option', { value: 'admin', texto: 'Administrador (vê tudo)' })];
    if (est.sem091) ops.push(el('option', { value: 'completo', texto: 'Responsável (todas as funções)' }));
    est.perfis.forEach(function (p) { ops.push(el('option', { value: 'c:' + p.id, texto: nomeComPadrao(p) })); });
    ['busca', 'acompanhamento'].forEach(function (k) { if (atual === k) ops.push(el('option', { value: k, texto: P.PERFIS[k].nome + ' (antigo)' })); });
    if (atual === 'personalizado') ops.push(el('option', { value: 'personalizado', texto: 'Personalizado (só desta pessoa)' }));
    var s = el('select', { classe: 'campo campo-pequeno', 'aria-label': 'Perfil de ' + r.nome }, ops);
    s.value = atual;
    return s;
  }
  function secaoPessoas() {
    var busca = el('input', { classe: 'campo campo-pequeno', type: 'search', id: 'pa-busca', placeholder: 'Buscar usuário', 'aria-label': 'Buscar usuário' });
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
    return UI.secao('Quem usa cada perfil', [busca, el('div', { classe: 'pa-tabela-caixa' }, [el('table', { classe: 'pa-tabela', id: 'pa-pessoas' }, [
      el('thead', null, [el('tr', null, [el('th', { texto: 'Usuário' }), el('th', { texto: 'Perfil' })])]), corpo])])],
    { dica: 'Muda na hora; vale na próxima vez que a pessoa abrir o painel. Para cadastrar, desativar ou excluir usuários, use a aba Usuários.' });
  }
  async function trocarPerfil(r, valor, sel) {
    var virarAdmin = valor === 'admin' && !r.admin, deixarAdmin = valor !== 'admin' && r.admin;
    if (virarAdmin || deixarAdmin) {
      var ok = await UI.confirmar({ titulo: r.nome, texto: virarAdmin ? r.nome + ' passará a ser administrador: vê todas as operações e a tela Usuários (cadastro, perfis e permissões). Confirma?'
        : r.nome + ' deixará de ser administrador e passará a ver só as operações dele, com o perfil escolhido. Confirma?', ok: 'Confirmar' });
      if (!ok) { sel.value = valorDe(r); return; }
    }
    sel.disabled = true;
    try {
      if (virarAdmin || deixarAdmin) est.pessoas = await C.rpc('admin_alterar_responsavel', { p_user: r.user_id, p_admin: virarAdmin });
      if (virarAdmin) { UI.aviso(r.nome + ' agora é administrador.', 'ok'); redesenharNoLugar(); return; }
      var lista = valor.indexOf('c:') === 0
        ? await C.rpc('admin_definir_perfil_acesso', { p_user: r.user_id, p_perfil: valor.slice(2) })
        : await C.rpc('admin_definir_funcoes', { p_user: r.user_id, p_perfil: valor, p_ocultas: valor === 'personalizado' ? (r.funcoes_ocultas || []) : [] });
      est.pessoas = Array.isArray(lista) ? lista : est.pessoas;
      UI.aviso(r.nome + ' agora usa o perfil "' + sel.options[sel.selectedIndex].textContent.replace(/ \(.*\)$/, '') + '".', 'ok');
      redesenharNoLugar();
    } catch (e) {
      UI.aviso(e.message || 'Não foi possível trocar o perfil.', 'erro');
      montar();
    }
  }

  /* ---------- Grade de permissões (módulo × Visualizar/Criar/Editar/Excluir + outras) ---------- */
  // marcadas: array de chaves (alterado no lugar); aoMudar(): redesenha. opcoes.fixo: só mostra (administrador).
  // Regras: desmarcar Visualizar desmarca o resto do módulo; marcar qualquer ação marca Visualizar (se o módulo tiver).
  function gradePermissoes(marcadas, aoMudar, opcoes) {
    opcoes = opcoes || {};
    var fixo = !!opcoes.fixo;
    var tem = function (c) { return fixo || marcadas.indexOf(c) !== -1; };
    function poe(c, sim) {
      var i = marcadas.indexOf(c);
      if (sim && i === -1) marcadas.push(c);
      if (!sim && i !== -1) marcadas.splice(i, 1);
    }
    function chavesDo(m) { return P.FUNCOES.filter(function (f) { return f.modulo === m.id; }).map(function (f) { return f.chave; }); }
    function mudar(m, chave, sim) {
      poe(chave, sim);
      var ver = m.id + '-ver';
      if (m.acoes.ver) {
        if (chave === ver && !sim) chavesDo(m).forEach(function (c) { poe(c, false); });
        if (chave !== ver && sim) poe(ver, true);
      }
      aoMudar();
    }
    function caixa(m, chave, rotulo) {
      var c = el('input', { type: 'checkbox', 'aria-label': rotulo, 'data-chave': chave, title: rotulo });
      c.checked = tem(chave);
      c.disabled = fixo;
      c.addEventListener('change', function () { mudar(m, chave, c.checked); });
      return c;
    }
    var porGrupo = {}, ordem = [];
    P.MODULOS.forEach(function (m) { if (!porGrupo[m.grupo]) { porGrupo[m.grupo] = []; ordem.push(m.grupo); } porGrupo[m.grupo].push(m); });
    var corpo = el('tbody');
    ordem.forEach(function (g) {
      var mods = porGrupo[g];
      var todas = [].concat.apply([], mods.map(chavesDo));
      var cheio = todas.every(tem);
      corpo.appendChild(el('tr', { classe: 'pa-grupo-linha' }, [el('th', { classe: 'pa-grupo', scope: 'rowgroup', colspan: '6' }, [
        g + ' ', fixo ? null : botao(cheio ? 'nenhuma' : 'todas', function () { todas.forEach(function (c) { poe(c, !cheio); }); aoMudar(); }, 'link-botao pa-todas'),
      ])]));
      mods.forEach(function (m) {
        var tds = [el('td', { classe: 'pa-modulo' }, [el('strong', { texto: m.nome })])];
        P.ACOES.forEach(function (a) {
          var x = m.acoes[a.id], chave = m.id + '-' + a.id;
          if (x) tds.push(el('td', { classe: 'pa-col', title: x.dica || a.nome }, [caixa(m, chave, a.nome + ' · ' + m.nome)]));
          else tds.push(el('td', { classe: 'pa-col pa-na', title: a.id === 'ver' ? 'Aparece para todos (no mapa)' : 'Não se aplica', texto: a.id === 'ver' ? 'sempre' : '—' }));
        });
        tds.push(el('td', null, [el('div', { classe: 'pa-outras' }, (m.outras || []).map(function (o) {
          var chave = m.id + '-' + o.id, id = 'pa-o-' + chave + (opcoes.sufixo || '');
          return el('label', { classe: 'pa-chip', for: id }, [Object.assign(caixa(m, chave, o.nome + ' · ' + m.nome), { id: id }), el('span', { texto: o.nome })]);
        }))]));
        corpo.appendChild(el('tr', { classe: chavesDo(m).some(tem) ? '' : 'pa-desligado' }, tds));
      });
    });
    var cab = el('thead', null, [el('tr', null, [el('th', { texto: 'Módulo' })]
      .concat(P.ACOES.map(function (a) { return el('th', { classe: 'pa-col', texto: a.nome }); }))
      .concat([el('th', { texto: 'Outras ações' })]))]);
    return el('div', { classe: 'pa-tabela-caixa' }, [el('table', { classe: 'pa-tabela pa-grade' }, [cab, corpo])]);
  }
  function blocoSoAdmin() {
    return el('ul', { classe: 'pa-so-admin' }, P.SO_ADMIN.map(function (f) { return el('li', { texto: f.nome }); }));
  }

  /* ---------- Permissões de um perfil (escolhe o perfil e marca) ---------------- */
  function secaoQuadro() {
    if (!est.quadroPerfil || (est.quadroPerfil !== 'admin' && !est.perfis.some(function (p) { return p.id === est.quadroPerfil; }))) {
      est.quadroPerfil = padrao() ? padrao().id : (est.perfis[0] ? est.perfis[0].id : 'admin');
    }
    var sel = el('select', { classe: 'campo campo-pequeno', id: 'pa-quadro-perfil', 'aria-label': 'Perfil' },
      [el('option', { value: 'admin', texto: 'Administrador (vê tudo)' })].concat(est.perfis.map(function (p) { return el('option', { value: p.id, texto: nomeComPadrao(p) }); })));
    sel.value = est.quadroPerfil;
    sel.addEventListener('change', function () { est.quadroPerfil = sel.value; redesenharNoLugar(); });
    var conteudo = [el('div', { classe: 'pa-quadro-topo' }, [UI.campo('Perfil', sel, { para: 'pa-quadro-perfil' })])];
    if (est.quadroPerfil === 'admin') {
      conteudo.push(el('p', { classe: 'muted', texto: 'O administrador vê tudo e não se edita. Só ele tem:' }), blocoSoAdmin());
      conteudo.push(gradePermissoes([], function () {}, { fixo: true, sufixo: '-adm' }));
    } else {
      var p = est.perfis.filter(function (x) { return x.id === est.quadroPerfil; })[0];
      if (!est.quadro[p.id]) est.quadro[p.id] = vis(p);
      var lista = est.quadro[p.id];
      var mudou = !mesmaLista(lista, vis(p));
      conteudo.push(el('p', { classe: 'muted', texto: lista.length + ' de ' + P.CHAVES.length + ' permissões · ' + contar(pessoasDoPerfil('c:' + p.id).length, 'usuário usa', 'usuários usam') + ' este perfil' }));
      conteudo.push(el('div', { classe: 'pa-modelos' }, [el('small', { classe: 'muted', texto: 'Começar de: ' })].concat(Object.keys(P.MODELOS).map(function (k) {
        return botao(P.MODELOS[k].nome, function () { est.quadro[p.id] = P.MODELOS[k].funcoes.slice(); redesenharNoLugar(); }, 'btn btn-pequeno');
      }))));
      conteudo.push(gradePermissoes(lista, redesenharNoLugar, { sufixo: '-q' }));
      conteudo.push(el('div', { classe: 'pa-quadro-acoes' }, [
        botao('Desfazer', function () { est.quadro[p.id] = vis(p); redesenharNoLugar(); }, 'btn btn-pequeno', { disabled: !mudou }),
        botao('Salvar permissões', function () { salvarQuadro(p); }, 'btn btn-escuro btn-pequeno', { id: 'pa-quadro-salvar', disabled: !mudou }),
      ]));
    }
    return UI.secao('Permissões do perfil', conteudo, { dica: 'Escolha o perfil e marque, módulo por módulo, o que ele pode: Visualizar, Criar, Editar, Excluir e as outras ações. "sempre" = aparece no mapa para todos. Desmarcar Visualizar desmarca o resto do módulo.' });
  }
  function verPermissoes(id) {
    est.quadroPerfil = id;
    desenhar();
    var alvo = document.getElementById('pa-quadro-perfil');
    if (alvo) { alvo.scrollIntoView({ behavior: 'smooth', block: 'start' }); alvo.focus({ preventScroll: true }); }
  }
  function mesmaLista(a, b) { return a.length === b.length && a.every(function (c) { return b.indexOf(c) !== -1; }); }
  async function salvarQuadro(p) {
    try {
      est.perfis = await gravar(p.id, p.nome, p.descricao, est.quadro[p.id]);
      delete est.quadro[p.id];
      UI.aviso('Permissões de "' + p.nome + '" salvas. Vale na próxima vez que cada pessoa abrir o painel.', 'ok', 5000);
    } catch (e) { UI.aviso(e.message || 'Não foi possível salvar.', 'erro'); }
    redesenharNoLugar();
  }

  /* ---------- Criar / editar um perfil ------------------------------------ */
  function editarPerfil(p, copia) {
    var novo = !p || copia;
    var ehPadrao = !novo && p.padrao;
    var base = p || { nome: '', descricao: '', funcoes: P.MODELOS.mapa.funcoes.slice() };
    var nome = el('input', { classe: 'campo', id: 'pa-nome', maxlength: '60', autocomplete: 'off', placeholder: 'Ex.: Só ver o mapa' });
    nome.value = base.nome || '';
    var desc = el('textarea', { classe: 'campo', id: 'pa-desc', maxlength: '300', rows: '2', placeholder: 'Para quem é este perfil (opcional)' });
    desc.value = base.descricao || '';
    var marcadas = (novo ? (base.funcoes || []) : vis(base)).filter(function (c) { return P.CHAVES.indexOf(c) !== -1; });
    var contador = el('strong', { classe: 'pa-contador' });
    var caixas = el('div', { classe: 'pa-editor-grade' });
    function redesenharCaixas() {
      var rol = caixas.firstChild ? caixas.firstChild.scrollLeft : 0;
      caixas.textContent = '';
      caixas.appendChild(gradePermissoes(marcadas, redesenharCaixas, { sufixo: '-e' }));
      caixas.firstChild.scrollLeft = rol;
      contador.textContent = marcadas.length + ' de ' + P.CHAVES.length + ' permissões marcadas';
    }
    redesenharCaixas();
    var modelos = el('div', { classe: 'pa-modelos' }, Object.keys(P.MODELOS).map(function (k) {
      return botao(P.MODELOS[k].nome, function () { marcadas.length = 0; Array.prototype.push.apply(marcadas, P.MODELOS[k].funcoes); redesenharCaixas(); }, 'btn btn-pequeno');
    }));
    // quem usa (não administradores). No padrão: quem não tem outro perfil (troca-se na lista "Quem usa cada perfil").
    var quem = est.pessoas.filter(function (r) { return !r.admin; });
    var escolhidos = {};
    var antes = function (r) { return !novo && valorDe(r) === 'c:' + base.id; };
    quem.forEach(function (r) { escolhidos[r.user_id] = antes(r); });
    var listaQuem = ehPadrao
      ? el('p', { classe: 'muted', texto: contar(pessoasDoPerfil('c:' + base.id).length, 'usuário usa', 'usuários usam') + ' este perfil: todo usuário que não é administrador e não tem outro perfil. Para dar outro perfil a alguém, use "Quem usa cada perfil".' })
      : el('div', { classe: 'pa-quem' }, quem.length ? quem.map(function (r) {
        var c = el('input', { type: 'checkbox', id: 'pa-q-' + r.user_id });
        c.checked = escolhidos[r.user_id];
        c.addEventListener('change', function () { escolhidos[r.user_id] = c.checked; });
        var v = valorDe(r), pc = v.indexOf('c:') === 0 ? est.perfis.filter(function (x) { return 'c:' + x.id === v; })[0] : null;
        var atual = pc ? pc.nome : (P.PERFIS[v] ? P.PERFIS[v].nome : v);
        return el('label', { classe: 'pf-funcao', for: 'pa-q-' + r.user_id }, [c, el('span', { texto: r.nome + (r.ativo ? '' : ' (desativado)') }), el('small', { classe: 'muted', texto: ' · hoje: ' + atual })]);
      }) : [el('p', { classe: 'muted', texto: 'Nenhum usuário sem ser administrador.' })]);
    var erro = el('p', { classe: 'erro-form', hidden: true });
    var btnSalvar = el('button', { classe: 'btn btn-escuro', type: 'button', id: 'pa-salvar', texto: novo ? 'Criar perfil' : 'Salvar' });
    var acoesRodape = [el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } })];
    if (!novo && !ehPadrao) acoesRodape.unshift(el('button', { classe: 'btn btn-perigo', type: 'button', id: 'pa-excluir', texto: 'Excluir perfil', onclick: function () { fechar(); excluirPerfil(base); } }));
    acoesRodape.push(btnSalvar);
    var fechar = UI.abrirModal(el('div', { classe: 'pa-editor' }, [
      el('h2', { id: 'modal-titulo', texto: novo ? 'Novo perfil de acesso' : 'Perfil · ' + base.nome + (ehPadrao ? ' (padrão)' : '') }),
      UI.dica(ehPadrao
        ? 'Perfil padrão: vale para todo usuário que não é administrador e não tem outro perfil. Desmarque o que essas pessoas não devem ver. Ver todas as operações e a tela Usuários continuam só do administrador.'
        : 'Marque as funções que aparecem para quem usar este perfil. O mapa da operação sempre aparece; sem nenhuma função marcada a pessoa só vê o mapa e a lista de participantes.'),
      UI.secao('Identificação', [UI.grade([UI.campo('Nome', nome, { para: 'pa-nome' }), UI.campo('Descrição', desc, { para: 'pa-desc', opcional: true })])]),
      UI.secao('Começar de um modelo', [modelos]),
      UI.secao('Permissões', [contador, caixas], { dica: 'Por módulo: Visualizar, Criar, Editar, Excluir e outras ações. "sempre" = aparece no mapa para todos. Desmarcar Visualizar desmarca o resto do módulo.' }),
      UI.secao('Quem usa este perfil', [listaQuem], { dica: ehPadrao ? null : 'Quem você marcar passa a usar este perfil. Quem desmarcar volta ao perfil padrão (Responsável).' }),
      erro,
      UI.rodape(acoesRodape),
    ]), { tamanho: 'largo', fecharNoFundo: false });
    setTimeout(function () { nome.focus(); }, 40);
    btnSalvar.addEventListener('click', async function () {
      var n = nome.value.replace(/\s+/g, ' ').trim();
      erro.hidden = true;
      if (n.length < 2) { erro.textContent = 'Dê um nome ao perfil (pelo menos 2 letras).'; erro.hidden = false; nome.focus(); return; }
      btnSalvar.disabled = true;
      try {
        var lista = await gravar(novo ? null : base.id, n, desc.value.trim(), marcadas);
        est.perfis = Array.isArray(lista) ? lista : est.perfis;
        var salvo = est.perfis.filter(function (x) { return x.nome.toLowerCase() === n.toLowerCase(); })[0];
        var mudouQuem = !ehPadrao && quem.some(function (r) { return escolhidos[r.user_id] !== antes(r); });
        if (salvo && mudouQuem) {
          var usuarios = Object.keys(escolhidos).filter(function (u) { return escolhidos[u]; });
          est.pessoas = await C.rpc('admin_atribuir_perfil_acesso', { p_perfil: salvo.id, p_usuarios: usuarios });
        }
        if (salvo) delete est.quadro[salvo.id];
        fechar();
        UI.aviso('Perfil "' + n + '" ' + (novo ? 'criado' : 'salvo') + '. Vale na próxima vez que cada pessoa abrir o painel.', 'ok', 5000);
        if (mudouQuem || novo) await montar(); else redesenharNoLugar();
      } catch (e) {
        erro.textContent = e.message || 'Não foi possível salvar.';
        erro.hidden = false;
        btnSalvar.disabled = false;
      }
    });
  }

  async function excluirPerfil(p) {
    if (p.padrao) { UI.aviso('O perfil padrão não se exclui. Torne outro perfil o padrão antes.', 'erro'); return; }
    var usam = pessoasDoPerfil('c:' + p.id);
    var pad = padrao();
    var destino = el('select', { classe: 'campo', id: 'pa-destino' }, (pad ? [el('option', { value: pad.id, texto: nomeComPadrao(pad) })] : [el('option', { value: '', texto: 'Voltar ao perfil Responsável' })])
      .concat(est.perfis.filter(function (x) { return x.id !== p.id && !x.padrao; }).map(function (x) { return el('option', { value: x.id, texto: x.nome }); })));
    var ok = await UI.confirmar({
      titulo: 'Excluir o perfil "' + p.nome + '"?',
      texto: usam.length ? contar(usam.length, 'usuário usa', 'usuários usam') + ' este perfil (' + usam.map(function (r) { return r.nome; }).join(', ') + '). Escolha para onde vão.' : 'Ninguém usa este perfil.',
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

  async function tornarPadrao(p) {
    var pad = padrao();
    var ok = await UI.confirmar({
      titulo: 'Tornar "' + p.nome + '" o perfil padrão?',
      texto: 'Usuários novos e quem usar o padrão passam a ver as funções de "' + p.nome + '".' + (pad ? ' Quem hoje usa "' + pad.nome + '" continua com ele (vira um perfil comum).' : ''),
      ok: 'Tornar padrão',
    });
    if (!ok) return;
    try {
      est.perfis = await C.rpc('admin_perfil_acesso_padrao', { p_id: p.id });
      UI.aviso('"' + p.nome + '" agora é o perfil padrão.', 'ok');
      await montar();
    } catch (e) { UI.aviso(semFuncao(e) ? 'Rode a migração 091 no Supabase para trocar o perfil padrão.' : (e.message || 'Não foi possível trocar o padrão.'), 'erro'); }
  }

  window.PerfisAcesso = { montar: montar };
})();
