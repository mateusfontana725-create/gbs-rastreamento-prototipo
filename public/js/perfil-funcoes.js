/* =====================================================================
 * perfil-funcoes.js — permissões visíveis de cada usuário (migrações 088, 090 e 091; catálogo por módulo na 1.23.0).
 *   O ADMINISTRADOR escolhe o perfil de cada responsável (Responsáveis › pessoa › Funções visíveis):
 *     completo        tudo (padrão, como sempre foi);
 *     busca           tudo menos o modo SCI;
 *     acompanhamento  só acompanhar: mapa, mensagens, pedidos de ajuda, dashboard, briefing, IPO (Diário),
 *                     relatórios, dados da operação e meteorologia;
 *     personalizado   o administrador marca as funções.
 *   Administrador sempre vê tudo. É só para deixar a tela mais simples: as permissões continuam iguais no servidor.
 *   Esconde por uma folha de estilo gerada (também as cópias do Layout, que levam data-acao) e as seções
 *   do menu Ferramentas que ficam vazias.
 *   Perfis criados pelo administrador (migração 090, tela "Perfis e permissões", perfis-acesso.js): resp.perfil_acesso
 *   = { id, nome, funcoes } guarda o que APARECE; vale no lugar do perfil acima. Função nova fica escondida neles até
 *   o administrador marcar.
 *   Perfil padrão (091): perfis_acesso.padrao = o "Responsável" editável; vale para quem não tem perfil próprio
 *   (resp.perfil_padrao). visiveisDoPerfil(p): função fora de p.conhecidas (nova) aparece só no padrão.
 *   API: window.PerfilFuncoes = { FUNCOES, PERFIS, MODELOS, CHAVES, SO_ADMIN, visiveisDoPerfil(p), ocultas(resp), visiveis(resp), aplicar(resp), nomePerfil(resp),
 *        carregarResponsavel(C, userId), abrirEditor(r, salvar, perfisCriados) }.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  // Catálogo por MÓDULO (1.23.0). Cada módulo tem as ações que fazem sentido nele: ver (Visualizar/usar), criar, editar,
  // excluir, e "outras" (ações próprias, ex.: Encerrar). Chave = '<módulo>-<ação>'. ids/sel = o que some da tela.
  // Módulo sem "ver": aparece sempre (ex.: setores ficam no mapa para todos); o perfil decide só criar/editar/excluir.
  var ACOES = [
    { id: 'ver', nome: 'Visualizar' }, { id: 'criar', nome: 'Criar' }, { id: 'editar', nome: 'Editar' }, { id: 'excluir', nome: 'Excluir' },
  ];
  var MODULOS = [
    { id: 'operacao', nome: 'Operação', grupo: 'Operações', acoes: {
      ver: { ids: ['menu-dados-op'], dica: 'Dados da operação' }, criar: { ids: ['btn-nova-op'] },
      editar: { ids: ['dados-editar', 'dados-rastreamento', 'dados-ipo'] }, excluir: { ids: ['btn-excluir-op'] } },
      outras: [
        { id: 'encerrar', nome: 'Encerrar', ids: ['btn-encerrar'] },
        { id: 'retomar', nome: 'Retomar encerrada', ids: ['faixa-retomar'] },
        { id: 'link', nome: 'Link público', ids: ['menu-link-comando', 'dash-op-link-publico'] },
        { id: 'equipe', nome: 'Equipe de responsáveis', ids: ['btn-equipe'] },
        { id: 'militares', nome: 'Funções dos militares', ids: ['menu-perm-militar'] },
      ] },
    { id: 'dashboard-geral', nome: 'Dashboard geral (todas as operações)', grupo: 'Operações', acoes: { ver: { ids: ['vista-btn-dashboard'] } } },
    { id: 'treino-caes', nome: 'Treinamento de cães', grupo: 'Operações', acoes: { ver: { ids: ['btn-treino-caes'] } } },
    { id: 'participante', nome: 'Participantes', grupo: 'Equipe', acoes: {
      criar: { ids: ['btn-convite', 'menu-acesso', 'btn-pedidos'], dica: 'Convidar e liberar acesso' },
      editar: { ids: ['ficha-renomear', 'ficha-gravacao'], dica: 'Renomear, ligar/desligar a gravação' },
      excluir: { ids: ['ficha-remover'], dica: 'Remover da operação' } },
      outras: [
        { id: 'fora-mapa', nome: 'Tirar do mapa', ids: ['ficha-fora-mapa', 'ficha-fora-mapa-menu'] },
        { id: 'rota', nome: 'Rota até a pessoa', ids: ['ficha-ir-ate'] },
        { id: 'borracha', nome: 'Apagar trecho da trilha de GPS', ids: ['menu-borracha-gps', 'balao-apagar-trechos', 'ficha-apagar-trechos', 'ficha-restaurar-trechos'] },
      ] },
    { id: 'grupo', nome: 'Grupos e deslocamentos', grupo: 'Equipe', acoes: {
      ver: { ids: ['menu-grupos', 'menu-missoes'] }, criar: { ids: ['grupo-novo'] },
      editar: { ids: ['ficha-add-grupo'], sel: ['.grupo-editar'] }, excluir: { sel: ['.grupo-excluir'] } },
      outras: [{ id: 'destino', nome: 'Enviar destino', ids: ['menu-destino', 'ficha-enviar-destino', 'ponto-destino'] }] },
    { id: 'vitima', nome: 'Vítimas', grupo: 'Equipe', acoes: { criar: { ids: ['menu-vitima', 'menu-vitima-rapida', 'ficha-vitima'] } } },
    { id: 'binomio', nome: 'Binômio (cão e condutor)', grupo: 'Equipe', acoes: { ver: { ids: ['menu-binomio'] } } },
    { id: 'setor', nome: 'Setores de busca', grupo: 'Mapa', acoes: {
      criar: { ids: ['menu-setor'] }, editar: { ids: ['setor-editar', 'setor-ajustar', 'setor-dividir'] }, excluir: { ids: ['setor-excluir'] } } },
    { id: 'ponto', nome: 'Pontos', grupo: 'Mapa', acoes: {
      criar: { ids: ['menu-ponto'] }, editar: { ids: ['ponto-editar', 'ponto-renomear', 'balao-ponto-editar', 'ponto-concluir'] },
      excluir: { ids: ['ponto-excluir', 'balao-ponto-excluir'] } } },
    { id: 'trilha', nome: 'Trilhas desenhadas', grupo: 'Mapa', acoes: {
      criar: { ids: ['menu-trilha'] }, editar: { ids: ['trilha-editar', 'trilha-editar-tracado', 'trilha-marcar-percorrida', 'trilha-apagar-trechos'] },
      excluir: { ids: ['trilha-excluir'] } },
      outras: [{ id: 'enviar', nome: 'Enviar a participante', ids: ['trilha-enviar'] }] },
    { id: 'foto', nome: 'Fotos', grupo: 'Mapa', acoes: { criar: { ids: ['btn-registrar-foto'] }, excluir: { ids: ['foto-excluir'] } } },
    { id: 'areas', nome: 'Lista de setores, trilhas e pontos', grupo: 'Mapa', acoes: { ver: { ids: ['menu-areas'] } } },
    { id: 'mensagem', nome: 'Mensagens e relatos', grupo: 'Comunicação', acoes: {
      ver: { ids: ['btn-mensagens', 'btn-alerta-pendente'] }, criar: { ids: ['menu-msg-varios'], dica: 'Mensagem para todos ou grupos' },
      excluir: { ids: ['relato-excluir'] } } },
    { id: 'ajuda', nome: 'Pedidos de ajuda', grupo: 'Comunicação', acoes: { ver: { ids: ['menu-ajuda', 'btn-ajuda'] } } },
    { id: 'poa', nome: 'POA/POD (probabilidades)', grupo: 'Busca e registros', acoes: { ver: { ids: ['menu-cenario'] } } },
    { id: 'drone', nome: 'Drone e água', grupo: 'Busca e registros', acoes: { ver: { ids: ['menu-drone-agua'] } } },
    { id: 'dashboard', nome: 'Dashboard da operação', grupo: 'Busca e registros', acoes: { ver: { ids: ['menu-dashboard'] } } },
    { id: 'briefing', nome: 'Briefing e passagem de comando', grupo: 'Busca e registros', acoes: { ver: { ids: ['menu-briefing'] } } },
    { id: 'diario', nome: 'IPO (Diário)', grupo: 'Busca e registros', acoes: { ver: { ids: ['menu-diario'] } } },
    { id: 'relatorio', nome: 'Relatórios', grupo: 'Busca e registros', acoes: { ver: { ids: ['menu-relatorio'] } } },
    { id: 'sci', nome: 'Modo SCI', grupo: 'Busca e registros', acoes: { ver: { ids: ['modo-seletor'] } } },
    { id: 'ferramentas', nome: 'Menu Ferramentas (inteiro)', grupo: 'Ferramentas', acoes: { ver: { ids: ['btn-ferramentas'] } } },
    { id: 'camadas', nome: 'Camadas e tipo de mapa', grupo: 'Ferramentas', acoes: { ver: { ids: ['btn-camadas'] } } },
    { id: 'filtro-mapa', nome: 'Filtrar o mapa por dia ou pessoa', grupo: 'Ferramentas', acoes: { ver: { ids: ['btn-filtro-mapa'] } } },
    { id: 'relevo-3d', nome: 'Relevo 3D', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-3d'] } } },
    { id: 'minha-trilha', nome: 'Gravar minha trilha', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-minha-trilha'] } } },
    { id: 'regua', nome: 'Régua circular', grupo: 'Ferramentas', acoes: { ver: { ids: ['btn-regua', 'menu-regua'] } } },
    { id: 'medir', nome: 'Medir distância e área', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-medir'] } } },
    { id: 'coordenada', nome: 'Ir para coordenada', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-ir-coord'] } } },
    { id: 'importar', nome: 'Importar arquivo', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-importar'] } } },
    { id: 'exportar', nome: 'Exportar', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-exportar'] } } },
    { id: 'meteo', nome: 'Meteorologia', grupo: 'Ferramentas', acoes: { ver: { ids: ['opt-meteo'] } } },
    { id: 'personalizar-tela', nome: 'Personalizar layout', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-aparencia', 'btn-layout'] } } },
    { id: 'diag-gps', nome: 'Diagnóstico do GPS', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-diag-gps'] } } },
    { id: 'tutorial', nome: 'Tutorial do painel', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-tutorial'] } } },
    { id: 'integracoes', nome: 'Integrações em breve (drone)', grupo: 'Ferramentas', acoes: { ver: { ids: ['menu-integ-drone'] } } },
  ];
  // Lista plana (uma por ação): { chave, nome, grupo, ids, sel, modulo, acao }
  var FUNCOES = [];
  MODULOS.forEach(function (m) {
    ACOES.forEach(function (a) {
      var x = m.acoes[a.id];
      if (x) FUNCOES.push({ chave: m.id + '-' + a.id, nome: m.nome + ' · ' + (x.dica || a.nome), grupo: m.grupo, ids: x.ids || [], sel: x.sel || [], modulo: m.id, acao: a.id });
    });
    (m.outras || []).forEach(function (o) {
      FUNCOES.push({ chave: m.id + '-' + o.id, nome: m.nome + ' · ' + o.nome, grupo: m.grupo, ids: o.ids || [], sel: o.sel || [], modulo: m.id, acao: o.id });
    });
  });
  // Só do administrador (não entram em perfil: o servidor só deixa o administrador). Aparecem na tela para comparar.
  var SO_ADMIN = [
    { nome: 'Ver e abrir todas as operações (de qualquer usuário)' },
    { nome: 'Usuários: cadastrar usuários, perfis e permissões' },
  ];
  var CHAVES = FUNCOES.map(function (f) { return f.chave; });

  // Chaves de antes da 1.23.0 (catálogo por função) → as novas. Usado nos perfis da 088 e na migração 091.
  var ANTIGAS = {
    'nova-operacao': ['operacao-criar'], 'dashboard-geral': ['dashboard-geral-ver'], 'treino-caes': ['treino-caes-ver'],
    'camadas': ['camadas-ver'], 'filtro-mapa': ['filtro-mapa-ver'], 'ferramentas': ['ferramentas-ver'],
    'ponto': ['ponto-criar', 'ponto-editar', 'ponto-excluir'], 'foto': ['foto-criar', 'foto-excluir'],
    'setor': ['setor-criar', 'setor-editar', 'setor-excluir'], 'trilha': ['trilha-criar', 'trilha-editar', 'trilha-excluir', 'trilha-enviar'],
    'areas': ['areas-ver'], 'borracha': ['participante-borracha'], 'regua': ['regua-ver'], 'medir': ['medir-ver'],
    'coordenada': ['coordenada-ver'], 'arquivos': ['importar-ver', 'exportar-ver'], 'meteo': ['meteo-ver'], 'poa': ['poa-ver'],
    'grupos': ['grupo-ver', 'grupo-criar', 'grupo-editar', 'grupo-excluir'], 'destino': ['grupo-destino'], 'vitimas': ['vitima-criar'],
    'binomio': ['binomio-ver'], 'drone': ['drone-ver'], 'minha-trilha': ['minha-trilha-ver'],
    'mensagens': ['mensagem-ver', 'mensagem-criar', 'mensagem-excluir'], 'ajuda': ['ajuda-ver'], 'convite': ['participante-criar'],
    'militares': ['operacao-militares'], 'equipe': ['operacao-equipe'], 'link': ['operacao-link'], 'dashboard': ['dashboard-ver'],
    'briefing': ['briefing-ver'], 'diario': ['diario-ver'], 'relatorios': ['relatorio-ver'], 'dados': ['operacao-ver', 'operacao-editar'],
    'encerrar': ['operacao-encerrar', 'operacao-excluir'], 'sci': ['sci-ver'], 'integracoes': ['integracoes-ver'],
  };
  // ações que antes da 1.23.0 apareciam para todos (perfil antigo continua vendo)
  var SEMPRE_ANTES = ['participante-editar', 'participante-excluir', 'participante-fora-mapa', 'participante-rota', 'operacao-retomar',
    'relevo-3d-ver', 'personalizar-tela-ver', 'diag-gps-ver', 'tutorial-ver'];
  // lista com chaves antigas e/ou novas → só novas (sem repetir)
  function traduzir(lista) {
    var out = [];
    (lista || []).forEach(function (c) {
      (ANTIGAS[c] || [c]).forEach(function (n) { if (CHAVES.indexOf(n) !== -1 && out.indexOf(n) === -1) out.push(n); });
    });
    return out;
  }
  function soma(a, b) { return a.concat(b.filter(function (c) { return a.indexOf(c) === -1; })); }
  function menos(lista) { return CHAVES.filter(function (c) { return lista.indexOf(c) === -1; }); }
  var SO_ACOMPANHAR = ['mensagens', 'ajuda', 'dashboard', 'briefing', 'diario', 'relatorios', 'dados', 'meteo',
    'nova-operacao', 'dashboard-geral', 'camadas', 'filtro-mapa', 'ferramentas', 'encerrar'];

  // Perfis da 088 (guardados em responsaveis.perfil_funcoes); ocultas = chaves NOVAS escondidas
  var PERFIS = {
    completo: { nome: 'Responsável', texto: 'Todas as funções, só nas operações que criou ou para as quais foi adicionado (como sempre foi).', ocultas: [] },
    busca: { nome: 'Busca', texto: 'Tudo para conduzir a busca, sem o modo SCI.', ocultas: ['sci-ver'] },
    acompanhamento: { nome: 'Só acompanhar', texto: 'Mapa, mensagens, pedidos de ajuda, dashboard, briefing, IPO (Diário), relatórios, dados da operação e meteorologia.',
      ocultas: menos(soma(traduzir(SO_ACOMPANHAR), SEMPRE_ANTES)) },
    personalizado: { nome: 'Personalizado', texto: 'Você escolhe uma por uma.', ocultas: null },
  };

  // Modelos para começar um perfil (tela Perfis e permissões): chaves que APARECEM
  var MODELOS = {
    tudo: { nome: 'Tudo', funcoes: CHAVES.slice() },
    visualizar: { nome: 'Só visualizar', funcoes: FUNCOES.filter(function (f) { return f.acao === 'ver'; }).map(function (f) { return f.chave; }) },
    mapa: { nome: 'Só ver o mapa', funcoes: ['camadas-ver', 'filtro-mapa-ver'] },
    acompanhamento: { nome: 'Só acompanhar', funcoes: traduzir(SO_ACOMPANHAR.filter(function (c) { return c !== 'nova-operacao' && c !== 'encerrar'; })) },
    busca: { nome: 'Busca (sem SCI)', funcoes: menos(['sci-ver']) },
    nada: { nome: 'Nada', funcoes: [] },
  };

  function perfilDe(resp) { return resp && PERFIS[resp.perfil_funcoes] ? resp.perfil_funcoes : 'completo'; }
  // perfil criado (090): o próprio (resp.perfil_acesso) ou a linha da lista do administrador (perfil_nome/perfil_lista)
  // e o perfil padrão (091: resp.perfil_padrao, para quem não tem perfil próprio e está no "completo")
  function criado(resp) {
    if (!resp) return null;
    if (resp.perfil_acesso && Array.isArray(resp.perfil_acesso.funcoes)) return resp.perfil_acesso;
    if (resp.perfil_id && Array.isArray(resp.perfil_lista)) return { id: resp.perfil_id, nome: resp.perfil_nome || 'Perfil de acesso', funcoes: resp.perfil_lista };
    if (!resp.perfil_id && perfilDe(resp) === 'completo' && resp.perfil_padrao && Array.isArray(resp.perfil_padrao.funcoes)) return resp.perfil_padrao;
    return null;
  }
  // Funções que aparecem num perfil criado. Função nova do painel (fora de "conhecidas", o catálogo de quando foi salvo)
  // aparece no perfil padrão e fica escondida nos outros até o administrador marcar.
  function visiveisDoPerfil(pc) {
    var f = (pc && pc.funcoes) || [], con = (pc && pc.conhecidas) || [];
    // perfil gravado com chaves de antes da 1.23.0 (sem a migração 091): traduz e mantém o que aparecia para todos
    if (f.some(function (c) { return ANTIGAS[c] && CHAVES.indexOf(c) === -1; })) f = soma(traduzir(f), SEMPRE_ANTES);
    return CHAVES.filter(function (c) { return f.indexOf(c) !== -1 || (pc && pc.padrao && con.length > 0 && con.indexOf(c) === -1); });
  }

  // Chaves escondidas para este responsável (administrador: nenhuma)
  function ocultas(resp) {
    if (!resp || resp.admin) return [];
    var pc = criado(resp);
    if (pc) { var vis = visiveisDoPerfil(pc); return CHAVES.filter(function (c) { return vis.indexOf(c) === -1; }); }
    var p = perfilDe(resp);
    return p === 'personalizado' ? traduzir(resp.funcoes_ocultas || []) : PERFIS[p].ocultas.slice();
  }

  function visiveis(resp) { var esc = ocultas(resp); return CHAVES.filter(function (c) { return esc.indexOf(c) === -1; }); }
  // aceita a chave nova ('treino-caes-ver') ou a antiga ('treino-caes')
  function ve(resp, chave) { var esc = ocultas(resp); return traduzir([chave]).every(function (c) { return esc.indexOf(c) === -1; }); }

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
    if (resp && !resp.admin && !resp.perfil_id && perfilDe(resp) === 'completo') {
      // perfil padrão (091); sem a migração ou sem ler, tudo aparece (como sempre foi)
      try {
        var pp = await C.consultar(C.cliente.from('perfis_acesso').select('id,nome,funcoes,conhecidas,padrao').eq('padrao', true).maybeSingle());
        if (pp) resp.perfil_padrao = pp;
      } catch (e4) { if (e4 && e4.rede) throw e4; }
    }
    if (resp && resp.perfil_id && !resp.admin) {
      try {
        var p;
        try {
          p = await C.consultar(C.cliente.from('perfis_acesso').select('id,nome,funcoes,conhecidas,padrao').eq('id', resp.perfil_id).maybeSingle());
        } catch (e5) {
          if (e5 && e5.rede) throw e5;
          p = await C.consultar(C.cliente.from('perfis_acesso').select('id,nome,funcoes').eq('id', resp.perfil_id).maybeSingle());
        }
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
    var regras = [];
    FUNCOES.forEach(function (f) {
      if (esc.indexOf(f.chave) === -1) return;
      ids = ids.concat(f.ids);
      f.sel.forEach(function (x) { regras.push(x); });
    });
    ids.forEach(function (id) { regras.push('#' + id, '[data-acao="' + id + '"]'); });
    // seções do menu Ferramentas que ficam sem nenhum item visível
    Array.prototype.forEach.call(document.querySelectorAll('#menu-ferramentas .menu-secao[data-secao]'), function (s) {
      var itens = Array.prototype.filter.call(s.querySelectorAll('.menu-secao-itens > .menu-item'), function (i) { return !i.classList.contains('atalho-menu'); });
      if (itens.length && itens.every(function (i) { return i.id && ids.indexOf(i.id) !== -1; })) regras.push('#menu-ferramentas .menu-secao[data-secao="' + s.getAttribute('data-secao') + '"]');
    });
    if (ids.indexOf('btn-encerrar') !== -1 && ids.indexOf('btn-excluir-op') !== -1) regras.push('#menu-zona-perigo');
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
    var marcadas = atual === 'personalizado' ? traduzir(r.funcoes_ocultas || []) : [];
    function escondidasDe(valor) {
      if (valor.indexOf('c:') === 0) {
        var pc = criados.filter(function (p) { return 'c:' + p.id === valor; })[0];
        var v = pc ? visiveisDoPerfil(pc) : [];
        return CHAVES.filter(function (c) { return v.indexOf(c) === -1; });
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
    SO_ADMIN: SO_ADMIN, MODULOS: MODULOS, ACOES: ACOES, ANTIGAS: ANTIGAS, SEMPRE_ANTES: SEMPRE_ANTES, traduzir: traduzir, visiveisDoPerfil: visiveisDoPerfil, nomePerfil: nomePerfil, carregarResponsavel: carregarResponsavel, abrirEditor: abrirEditor };
})(typeof window !== 'undefined' ? window : globalThis);
