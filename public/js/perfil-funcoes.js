/* =====================================================================
 * perfil-funcoes.js — funções visíveis de cada responsável (migração 088).
 *   O ADMINISTRADOR escolhe o perfil de cada responsável (Responsáveis › pessoa › Funções visíveis):
 *     completo        tudo (padrão, como sempre foi);
 *     busca           tudo menos o modo SCI;
 *     acompanhamento  só acompanhar: mapa, mensagens, pedidos de ajuda, dashboard, briefing, IPO (Diário),
 *                     relatórios, dados da operação e meteorologia;
 *     personalizado   o administrador marca as funções.
 *   Administrador sempre vê tudo. É só para deixar a tela mais simples: as permissões continuam iguais no servidor.
 *   Esconde por uma folha de estilo gerada (também as cópias da "Personalizar tela", que levam data-acao) e as seções
 *   do menu Ferramentas que ficam vazias.
 *   Perfis criados pelo administrador (migração 090, tela "Perfis e permissões", perfis-acesso.js): resp.perfil_acesso
 *   = { id, nome, funcoes } guarda o que APARECE; vale no lugar do perfil acima. Função nova fica escondida neles até
 *   o administrador marcar.
 *   API: window.PerfilFuncoes = { FUNCOES, PERFIS, MODELOS, CHAVES, ocultas(resp), visiveis(resp), aplicar(resp), nomePerfil(resp),
 *        carregarResponsavel(C, userId), abrirEditor(r, salvar, perfisCriados) }.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  // chave → nome, grupo e os elementos da tela (ids) que ela esconde
  var FUNCOES = [
    { chave: 'nova-operacao', nome: 'Criar operação', grupo: 'Tela de operações', ids: ['btn-nova-op'] },
    { chave: 'dashboard-geral', nome: 'Dashboard geral (todas as operações)', grupo: 'Tela de operações', ids: ['vista-btn-dashboard'] },
    { chave: 'treino-caes', nome: 'Treinamento de cães (fora da operação)', grupo: 'Tela de operações', ids: ['btn-treino-caes'] },
    { chave: 'camadas', nome: 'Camadas e tipo de mapa', grupo: 'Visualizar o mapa', ids: ['btn-camadas'] },
    { chave: 'filtro-mapa', nome: 'Filtrar o mapa por dia ou pessoa', grupo: 'Visualizar o mapa', ids: ['btn-filtro-mapa'] },
    { chave: 'ferramentas', nome: 'Menu Ferramentas (inteiro)', grupo: 'Visualizar o mapa', ids: ['btn-ferramentas'] },
    { chave: 'ponto', nome: 'Marcar ponto', grupo: 'Mapa e desenho', ids: ['menu-ponto'] },
    { chave: 'foto', nome: 'Foto com localização', grupo: 'Mapa e desenho', ids: ['btn-registrar-foto'] },
    { chave: 'setor', nome: 'Setores de busca', grupo: 'Mapa e desenho', ids: ['menu-setor'] },
    { chave: 'trilha', nome: 'Trilhas desenhadas', grupo: 'Mapa e desenho', ids: ['menu-trilha'] },
    { chave: 'areas', nome: 'Lista de setores, trilhas e pontos', grupo: 'Mapa e desenho', ids: ['menu-areas'] },
    { chave: 'borracha', nome: 'Apagar trecho de trilha de GPS', grupo: 'Mapa e desenho', ids: ['menu-borracha-gps'] },
    { chave: 'regua', nome: 'Régua circular', grupo: 'Mapa e desenho', ids: ['btn-regua', 'menu-regua'] },
    { chave: 'medir', nome: 'Medir distância e área', grupo: 'Mapa e desenho', ids: ['menu-medir'] },
    { chave: 'coordenada', nome: 'Ir para coordenada', grupo: 'Mapa e desenho', ids: ['menu-ir-coord'] },
    { chave: 'arquivos', nome: 'Importar e exportar arquivos', grupo: 'Mapa e desenho', ids: ['menu-importar', 'menu-exportar'] },
    { chave: 'meteo', nome: 'Meteorologia', grupo: 'Mapa e desenho', ids: ['opt-meteo'] },
    { chave: 'poa', nome: 'POA/POD (probabilidades)', grupo: 'Busca', ids: ['menu-cenario'] },
    { chave: 'grupos', nome: 'Grupos e deslocamentos', grupo: 'Busca', ids: ['menu-grupos', 'menu-missoes'] },
    { chave: 'destino', nome: 'Enviar destino', grupo: 'Busca', ids: ['menu-destino'] },
    { chave: 'vitimas', nome: 'Vítimas', grupo: 'Busca', ids: ['menu-vitima', 'menu-vitima-rapida'] },
    { chave: 'binomio', nome: 'Binômio (cão e condutor)', grupo: 'Busca', ids: ['menu-binomio'] },
    { chave: 'drone', nome: 'Drone e água', grupo: 'Busca', ids: ['menu-drone-agua'] },
    { chave: 'minha-trilha', nome: 'Gravar minha trilha', grupo: 'Busca', ids: ['menu-minha-trilha'] },
    { chave: 'mensagens', nome: 'Mensagens', grupo: 'Comunicação e equipe', ids: ['btn-mensagens', 'menu-msg-varios', 'btn-alerta-pendente'] },
    { chave: 'ajuda', nome: 'Pedidos de ajuda', grupo: 'Comunicação e equipe', ids: ['menu-ajuda', 'btn-ajuda'] },
    { chave: 'convite', nome: 'Convidar e código de acesso', grupo: 'Comunicação e equipe', ids: ['btn-convite', 'menu-acesso', 'btn-pedidos'] },
    { chave: 'militares', nome: 'Funções dos militares', grupo: 'Comunicação e equipe', ids: ['menu-perm-militar'] },
    { chave: 'equipe', nome: 'Equipe de responsáveis', grupo: 'Comunicação e equipe', ids: ['btn-equipe'] },
    { chave: 'link', nome: 'Link público do painel', grupo: 'Comunicação e equipe', ids: ['menu-link-comando'] },
    { chave: 'dashboard', nome: 'Dashboard', grupo: 'Registros', ids: ['menu-dashboard'] },
    { chave: 'briefing', nome: 'Briefing e passagem de comando', grupo: 'Registros', ids: ['menu-briefing'] },
    { chave: 'diario', nome: 'IPO (Diário)', grupo: 'Registros', ids: ['menu-diario'] },
    { chave: 'relatorios', nome: 'Relatórios', grupo: 'Registros', ids: ['menu-relatorio'] },
    { chave: 'dados', nome: 'Dados da operação', grupo: 'Registros', ids: ['menu-dados-op'] },
    { chave: 'encerrar', nome: 'Encerrar e excluir operação', grupo: 'Registros', ids: ['menu-zona-perigo'] },
    { chave: 'sci', nome: 'Modo SCI', grupo: 'SCI', ids: ['modo-seletor'] },
    { chave: 'integracoes', nome: 'Integrações em breve (drone)', grupo: 'Integrações', ids: ['menu-integ-drone'] },
  ];
  var CHAVES = FUNCOES.map(function (f) { return f.chave; });
  var SO_ACOMPANHAR = ['mensagens', 'ajuda', 'dashboard', 'briefing', 'diario', 'relatorios', 'dados', 'meteo',
    // funções que entraram no catálogo na 1.22.0 e já apareciam para quem só acompanha (nada some para quem já usava)
    'nova-operacao', 'dashboard-geral', 'camadas', 'filtro-mapa', 'ferramentas', 'encerrar'];

  var PERFIS = {
    completo: { nome: 'Responsável', texto: 'Todas as funções, só nas operações que criou ou para as quais foi adicionado (como sempre foi).', ocultas: [] },
    busca: { nome: 'Busca', texto: 'Tudo para conduzir a busca, sem o modo SCI.', ocultas: ['sci'] },
    acompanhamento: { nome: 'Só acompanhar', texto: 'Mapa, mensagens, pedidos de ajuda, dashboard, briefing, IPO (Diário), relatórios, dados da operação e meteorologia.',
      ocultas: CHAVES.filter(function (c) { return SO_ACOMPANHAR.indexOf(c) === -1; }) },
    personalizado: { nome: 'Personalizado', texto: 'Você escolhe uma por uma.', ocultas: null },
  };

  // Modelos para começar um perfil criado (tela Perfis e permissões): chaves que APARECEM
  var MODELOS = {
    tudo: { nome: 'Tudo', funcoes: CHAVES.slice() },
    nada: { nome: 'Nada (só o mapa, sem ferramentas)', funcoes: [] },
    mapa: { nome: 'Só ver o mapa', funcoes: ['camadas', 'filtro-mapa'] },
    acompanhamento: { nome: 'Só acompanhar', funcoes: SO_ACOMPANHAR.filter(function (c) { return c !== 'nova-operacao' && c !== 'encerrar'; }) },
    busca: { nome: 'Busca (sem SCI)', funcoes: CHAVES.filter(function (c) { return c !== 'sci'; }) },
  };

  function perfilDe(resp) { return resp && PERFIS[resp.perfil_funcoes] ? resp.perfil_funcoes : 'completo'; }
  // perfil criado (090): o próprio (resp.perfil_acesso) ou a linha da lista do administrador (perfil_nome/perfil_lista)
  function criado(resp) {
    if (!resp) return null;
    if (resp.perfil_acesso && Array.isArray(resp.perfil_acesso.funcoes)) return resp.perfil_acesso;
    if (resp.perfil_id && Array.isArray(resp.perfil_lista)) return { id: resp.perfil_id, nome: resp.perfil_nome || 'Perfil de acesso', funcoes: resp.perfil_lista };
    return null;
  }

  // Chaves escondidas para este responsável (administrador: nenhuma)
  function ocultas(resp) {
    if (!resp || resp.admin) return [];
    var pc = criado(resp);
    if (pc) return CHAVES.filter(function (c) { return pc.funcoes.indexOf(c) === -1; });
    var p = perfilDe(resp);
    var lista = p === 'personalizado' ? (resp.funcoes_ocultas || []) : PERFIS[p].ocultas;
    return lista.filter(function (c) { return CHAVES.indexOf(c) !== -1; });
  }

  function visiveis(resp) { var esc = ocultas(resp); return CHAVES.filter(function (c) { return esc.indexOf(c) === -1; }); }
  function ve(resp, chave) { return ocultas(resp).indexOf(chave) === -1; }

  function nomePerfil(resp) {
    if (resp && resp.admin) return 'Tudo (administrador)';
    var pc = criado(resp);
    return pc ? pc.nome : PERFIS[perfilDe(resp)].nome;
  }

  // Lê o próprio responsável com o perfil (088 e 090). Sem as migrações, lê o que existir. Devolve null se não é responsável.
  async function carregarResponsavel(C, userId) {
    var tab = function () { return C.cliente.from('responsaveis'); };
    var resp;
    try {
      resp = await C.consultar(tab().select('nome,admin,ativo,perfil_funcoes,funcoes_ocultas,perfil_id').eq('user_id', userId).maybeSingle());
    } catch (e1) {
      if (e1 && e1.rede) throw e1;
      try {
        resp = await C.consultar(tab().select('nome,admin,ativo,perfil_funcoes,funcoes_ocultas').eq('user_id', userId).maybeSingle());
      } catch (e2) {
        if (e2 && e2.rede) throw e2;
        resp = await C.consultar(tab().select('nome,admin,ativo').eq('user_id', userId).maybeSingle());
      }
    }
    if (resp && resp.perfil_id && !resp.admin) {
      try {
        var p = await C.consultar(C.cliente.from('perfis_acesso').select('id,nome,funcoes').eq('id', resp.perfil_id).maybeSingle());
        // perfil criado que não dá para ler: tela mínima (só o mapa), nunca tudo
        resp.perfil_acesso = p || { id: resp.perfil_id, nome: 'Perfil de acesso', funcoes: [] };
      } catch (e3) {
        if (e3 && e3.rede) throw e3;
        resp.perfil_acesso = { id: resp.perfil_id, nome: 'Perfil de acesso', funcoes: [] };
      }
    }
    return resp;
  }

  function aplicar(resp) {
    var esc = ocultas(resp);
    var ids = [];
    FUNCOES.forEach(function (f) { if (esc.indexOf(f.chave) !== -1) ids = ids.concat(f.ids); });
    var regras = [];
    ids.forEach(function (id) { regras.push('#' + id, '[data-acao="' + id + '"]'); });
    // seções do menu Ferramentas que ficam sem nenhum item visível
    Array.prototype.forEach.call(document.querySelectorAll('#menu-ferramentas .menu-secao[data-secao]'), function (s) {
      var itens = Array.prototype.filter.call(s.querySelectorAll('.menu-secao-itens > .menu-item'), function (i) { return !i.classList.contains('atalho-menu'); });
      if (itens.length && itens.every(function (i) { return i.id && ids.indexOf(i.id) !== -1; })) regras.push('#menu-ferramentas .menu-secao[data-secao="' + s.getAttribute('data-secao') + '"]');
    });
    var st = document.getElementById('estilo-perfil-funcoes');
    if (!st) { st = document.createElement('style'); st.id = 'estilo-perfil-funcoes'; document.head.appendChild(st); }
    st.textContent = regras.length ? regras.join(',\n') + ' { display: none !important; }' : '';
    document.body.classList.toggle('perfil-funcoes-reduzido', esc.length > 0);
  }

  // Editor do administrador: escolhe o perfil (e, no personalizado, as funções). salvar(perfil, ocultas, perfilId) → Promise.
  // perfisCriados (090): [{ id, nome, descricao, funcoes }] entram como opções; escolher um grava perfilId.
  function abrirEditor(r, salvar, perfisCriados) {
    var UI = raiz.UI, el = UI.el;
    var criados = Array.isArray(perfisCriados) ? perfisCriados : [];
    var atual = r.perfil_id && criados.some(function (p) { return p.id === r.perfil_id; }) ? 'c:' + r.perfil_id : perfilDe(r);
    var marcadas = atual === 'personalizado' ? (r.funcoes_ocultas || []).slice() : [];
    function escondidasDe(valor) {
      if (valor.indexOf('c:') === 0) {
        var pc = criados.filter(function (p) { return 'c:' + p.id === valor; })[0];
        return CHAVES.filter(function (c) { return !pc || pc.funcoes.indexOf(c) === -1; });
      }
      return valor === 'personalizado' ? marcadas : PERFIS[valor].ocultas;
    }
    function opcao(valor, nome, texto) {
      var inp = el('input', { type: 'radio', name: 'pf-perfil', value: valor, id: 'pf-perfil-' + valor.replace(/[^a-z0-9-]/gi, '') });
      inp.checked = valor === atual;
      return el('label', { classe: 'pf-opcao', for: inp.id }, [inp, el('span', null, [el('strong', { texto: nome }), el('small', { texto: texto })])]);
    }
    // prontos: Responsável e Personalizado; Busca e Só acompanhar (088) só para quem já usa
    var radios = Object.keys(PERFIS).filter(function (k) { return k === 'completo' || k === 'personalizado' || k === atual; })
      .map(function (k) { return opcao(k, PERFIS[k].nome, PERFIS[k].texto); })
      .concat(criados.map(function (p) { return opcao('c:' + p.id, p.nome, (p.descricao ? p.descricao + ' · ' : '') + 'Perfil criado na tela Perfis e permissões.'); }));
    var grupos = {};
    FUNCOES.forEach(function (f) { (grupos[f.grupo] = grupos[f.grupo] || []).push(f); });
    var caixas = el('div', { classe: 'pf-funcoes', id: 'pf-funcoes' }, Object.keys(grupos).map(function (g) {
      return el('fieldset', { classe: 'pf-grupo' }, [el('legend', { texto: g })].concat(grupos[g].map(function (f) {
        var c = el('input', { type: 'checkbox', value: f.chave, id: 'pf-f-' + f.chave });
        c.checked = escondidasDe(atual).indexOf(f.chave) === -1;
        return el('label', { classe: 'pf-funcao', for: 'pf-f-' + f.chave }, [c, el('span', { texto: f.nome })]);
      })));
    }));
    function escolhido() { var x = document.querySelector('input[name="pf-perfil"]:checked'); return x ? x.value : 'completo'; }
    function atualizar() {
      var p = escolhido();
      if (p !== 'personalizado') {
        var esc = escondidasDe(p);
        Array.prototype.forEach.call(caixas.querySelectorAll('input'), function (c) { c.checked = esc.indexOf(c.value) === -1; });
      }
      Array.prototype.forEach.call(caixas.querySelectorAll('input'), function (c) { c.disabled = p !== 'personalizado'; });
      caixas.classList.toggle('pf-bloqueado', p !== 'personalizado');
    }
    var erro = el('p', { classe: 'erro-form', hidden: true });
    var btnSalvar = el('button', { classe: 'btn btn-escuro', type: 'button', id: 'pf-salvar', texto: 'Salvar' });
    var fechar = UI.abrirModal(el('div', { classe: 'pf-editor' }, [
      el('h2', { id: 'modal-titulo', texto: 'Funções visíveis · ' + r.nome }),
      UI.dica(r.admin ? 'Administrador sempre vê todas as funções; o perfil só vale se a pessoa deixar de ser administradora.'
        : 'Escolha o que ' + r.nome + ' vê no painel. Serve para deixar a tela mais simples: quem pode fazer o quê continua igual. Muda na próxima vez que a pessoa abrir o painel. Perfis novos se criam na tela Perfis e permissões.'),
      el('div', { classe: 'pf-perfis', role: 'radiogroup', 'aria-label': 'Perfil' }, radios),
      el('p', { classe: 'pf-subtitulo', texto: 'Funções (marcadas = aparecem)' }),
      caixas,
      erro,
      UI.rodape([el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btnSalvar]),
    ]));
    radios.forEach(function (l) { l.querySelector('input').addEventListener('change', atualizar); });
    atualizar();
    btnSalvar.addEventListener('click', async function () {
      var p = escolhido();
      var esc = p === 'personalizado' ? Array.prototype.filter.call(caixas.querySelectorAll('input'), function (c) { return !c.checked; }).map(function (c) { return c.value; }) : [];
      btnSalvar.disabled = true; erro.hidden = true;
      try {
        if (p.indexOf('c:') === 0) await salvar(null, [], p.slice(2));
        else await salvar(p, esc, null);
        fechar();
      } catch (e) { erro.textContent = e.message; erro.hidden = false; } finally { btnSalvar.disabled = false; }
    });
  }

  raiz.PerfilFuncoes = { FUNCOES: FUNCOES, PERFIS: PERFIS, MODELOS: MODELOS, CHAVES: CHAVES, ocultas: ocultas, visiveis: visiveis, ve: ve, aplicar: aplicar,
    nomePerfil: nomePerfil, carregarResponsavel: carregarResponsavel, abrirEditor: abrirEditor };
})(typeof window !== 'undefined' ? window : globalThis);
