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
 *   API: window.PerfilFuncoes = { FUNCOES, PERFIS, ocultas(resp), aplicar(resp), nomePerfil(resp), abrirEditor(r, salvar) }.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  // chave → nome, grupo e os elementos da tela (ids) que ela esconde
  var FUNCOES = [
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
    { chave: 'mensagens', nome: 'Mensagens', grupo: 'Comunicação e equipe', ids: ['btn-mensagens', 'menu-msg-varios'] },
    { chave: 'ajuda', nome: 'Pedidos de ajuda', grupo: 'Comunicação e equipe', ids: ['menu-ajuda'] },
    { chave: 'convite', nome: 'Convidar e código de acesso', grupo: 'Comunicação e equipe', ids: ['btn-convite', 'menu-acesso'] },
    { chave: 'militares', nome: 'Funções dos militares', grupo: 'Comunicação e equipe', ids: ['menu-perm-militar'] },
    { chave: 'equipe', nome: 'Equipe de responsáveis', grupo: 'Comunicação e equipe', ids: ['btn-equipe'] },
    { chave: 'link', nome: 'Link público do painel', grupo: 'Comunicação e equipe', ids: ['menu-link-comando'] },
    { chave: 'dashboard', nome: 'Dashboard', grupo: 'Registros', ids: ['menu-dashboard'] },
    { chave: 'briefing', nome: 'Briefing e passagem de comando', grupo: 'Registros', ids: ['menu-briefing'] },
    { chave: 'diario', nome: 'IPO (Diário)', grupo: 'Registros', ids: ['menu-diario'] },
    { chave: 'relatorios', nome: 'Relatórios', grupo: 'Registros', ids: ['menu-relatorio'] },
    { chave: 'dados', nome: 'Dados da operação', grupo: 'Registros', ids: ['menu-dados-op'] },
    { chave: 'sci', nome: 'Modo SCI', grupo: 'SCI', ids: ['modo-seletor'] },
    { chave: 'treino-caes', nome: 'Treinamento de cães (fora da operação)', grupo: 'Integrações', ids: ['btn-treino-caes'] },
    { chave: 'integracoes', nome: 'Integrações em breve (drone)', grupo: 'Integrações', ids: ['menu-integ-drone'] },
  ];
  var CHAVES = FUNCOES.map(function (f) { return f.chave; });
  var SO_ACOMPANHAR = ['mensagens', 'ajuda', 'dashboard', 'briefing', 'diario', 'relatorios', 'dados', 'meteo'];

  var PERFIS = {
    completo: { nome: 'Completo', texto: 'Todas as funções (como sempre foi).', ocultas: [] },
    busca: { nome: 'Busca', texto: 'Tudo para conduzir a busca, sem o modo SCI.', ocultas: ['sci'] },
    acompanhamento: { nome: 'Só acompanhar', texto: 'Mapa, mensagens, pedidos de ajuda, dashboard, briefing, IPO (Diário), relatórios, dados da operação e meteorologia.',
      ocultas: CHAVES.filter(function (c) { return SO_ACOMPANHAR.indexOf(c) === -1; }) },
    personalizado: { nome: 'Personalizado', texto: 'Você escolhe uma por uma.', ocultas: null },
  };

  function perfilDe(resp) { return resp && PERFIS[resp.perfil_funcoes] ? resp.perfil_funcoes : 'completo'; }

  // Chaves escondidas para este responsável (administrador: nenhuma)
  function ocultas(resp) {
    if (!resp || resp.admin) return [];
    var p = perfilDe(resp);
    var lista = p === 'personalizado' ? (resp.funcoes_ocultas || []) : PERFIS[p].ocultas;
    return lista.filter(function (c) { return CHAVES.indexOf(c) !== -1; });
  }

  function nomePerfil(resp) { return resp && resp.admin ? 'Tudo (administrador)' : PERFIS[perfilDe(resp)].nome; }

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

  // Editor do administrador: escolhe o perfil (e, no personalizado, as funções). salvar(perfil, ocultas) → Promise
  function abrirEditor(r, salvar) {
    var UI = raiz.UI, el = UI.el;
    var atual = perfilDe(r);
    var marcadas = atual === 'personalizado' ? (r.funcoes_ocultas || []).slice() : PERFIS[atual].ocultas.slice();
    var radios = Object.keys(PERFIS).map(function (k) {
      var inp = el('input', { type: 'radio', name: 'pf-perfil', value: k, id: 'pf-perfil-' + k });
      inp.checked = k === atual;
      return el('label', { classe: 'pf-opcao', for: 'pf-perfil-' + k }, [inp, el('span', null, [el('strong', { texto: PERFIS[k].nome }), el('small', { texto: PERFIS[k].texto })])]);
    });
    var grupos = {};
    FUNCOES.forEach(function (f) { (grupos[f.grupo] = grupos[f.grupo] || []).push(f); });
    var caixas = el('div', { classe: 'pf-funcoes', id: 'pf-funcoes' }, Object.keys(grupos).map(function (g) {
      return el('fieldset', { classe: 'pf-grupo' }, [el('legend', { texto: g })].concat(grupos[g].map(function (f) {
        var c = el('input', { type: 'checkbox', value: f.chave, id: 'pf-f-' + f.chave });
        c.checked = marcadas.indexOf(f.chave) === -1;
        return el('label', { classe: 'pf-funcao', for: 'pf-f-' + f.chave }, [c, el('span', { texto: f.nome })]);
      })));
    }));
    function escolhido() { var x = document.querySelector('input[name="pf-perfil"]:checked'); return x ? x.value : 'completo'; }
    function atualizar() {
      var p = escolhido();
      if (p !== 'personalizado') {
        Array.prototype.forEach.call(caixas.querySelectorAll('input'), function (c) { c.checked = PERFIS[p].ocultas.indexOf(c.value) === -1; });
      }
      Array.prototype.forEach.call(caixas.querySelectorAll('input'), function (c) { c.disabled = p !== 'personalizado'; });
      caixas.classList.toggle('pf-bloqueado', p !== 'personalizado');
    }
    var erro = el('p', { classe: 'erro-form', hidden: true });
    var btnSalvar = el('button', { classe: 'btn btn-escuro', type: 'button', id: 'pf-salvar', texto: 'Salvar' });
    var fechar = UI.abrirModal(el('div', { classe: 'pf-editor' }, [
      el('h2', { id: 'modal-titulo', texto: 'Funções visíveis · ' + r.nome }),
      UI.dica(r.admin ? 'Administrador sempre vê todas as funções; o perfil só vale se a pessoa deixar de ser administradora.'
        : 'Escolha o que ' + r.nome + ' vê no painel. Serve para deixar a tela mais simples: quem pode fazer o quê continua igual. Muda na próxima vez que a pessoa abrir o painel.'),
      el('div', { classe: 'pf-perfis', role: 'radiogroup', 'aria-label': 'Perfil' }, radios),
      el('p', { classe: 'pf-subtitulo', texto: 'Funções (marcadas = aparecem)' }),
      caixas,
      erro,
      UI.rodape ? UI.rodape([el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btnSalvar])
        : el('div', { classe: 'modal-acoes' }, [el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btnSalvar]),
    ]));
    radios.forEach(function (l) { l.querySelector('input').addEventListener('change', atualizar); });
    atualizar();
    btnSalvar.addEventListener('click', async function () {
      var p = escolhido();
      var esc = p === 'personalizado' ? Array.prototype.filter.call(caixas.querySelectorAll('input'), function (c) { return !c.checked; }).map(function (c) { return c.value; }) : [];
      btnSalvar.disabled = true; erro.hidden = true;
      try { await salvar(p, esc); fechar(); } catch (e) { erro.textContent = e.message; erro.hidden = false; } finally { btnSalvar.disabled = false; }
    });
  }

  raiz.PerfilFuncoes = { FUNCOES: FUNCOES, PERFIS: PERFIS, ocultas: ocultas, aplicar: aplicar, nomePerfil: nomePerfil, abrirEditor: abrirEditor };
})(typeof window !== 'undefined' ? window : globalThis);
