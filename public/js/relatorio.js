/* =====================================================================
 * relatorio.js — DIÁRIO DA OPERAÇÃO e RELATÓRIO FINAL (painel).
 *   Diário: lista cronológica por dia (eventos automáticos gravados pelo
 *   banco + observações dos responsáveis), filtros, observação nova,
 *   edição com histórico. Tudo passa pelas funções do banco (RLS).
 *   Relatório: resultado da operação, PDF (pdfmake, carregado só quando
 *   usado), mapas desenhados em canvas e fotos reduzidas. Cada PDF gerado
 *   é guardado no bucket privado "relatorios" (sem exclusão pelo app).
 * ===================================================================== */
(function () {
  'use strict';
  var C = window.Comunicacao, UI = window.UI;
  if (!C || !UI) return;
  function $(id) { return document.getElementById(id); }
  function P() { return window.Painel || null; }

  var CATEGORIAS = [
    ['todas', 'Tudo'],
    ['setor', 'Setores'],
    ['deslocamento,chegada', 'Deslocamentos e chegadas'],
    ['encontro', 'Encontros'],
    ['alerta', 'Alertas'],
    ['pessoa', 'Pessoas'],
    ['observacao', 'Observações'],
    ['operacao,documento', 'Operação'],
  ];
  var ROTULO_CAT = {
    operacao: 'Operação', setor: 'Setor', deslocamento: 'Deslocamento', chegada: 'Chegada', encontro: 'Encontro',
    alerta: 'Alerta', pessoa: 'Pessoas', observacao: 'Observação', documento: 'Documento',
  };
  // Registros do IPO no diário (categoria operação): procedimento, recurso e desdobramento.
  var TIPOS_IPO = { procedimento: 'Procedimento de busca', recurso: 'Recurso empregado', desdobramento: 'Desdobramento' };
  var TIPOS_NOVOS = [
    ['observacao', 'Observação'],
    ['procedimento', 'Procedimento de busca sendo realizado'],
    ['recurso', 'Recurso empregado (CB deslocado)'],
    ['desdobramento', 'Desdobramento do dia'],
  ];
  var RESULTADOS = [
    ['localizada_viva', 'Vítima localizada com vida'],
    ['localizada_obito', 'Vítima localizada em óbito'],
    ['nao_localizada', 'Vítima não localizada (busca suspensa ou encerrada)'],
    ['outro', 'Outro desfecho (descreva)'],
  ];
  var DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

  function dd(n) { return (n < 10 ? '0' : '') + n; }
  function dataHora(v) {
    var ms = C.paraMs(v);
    if (ms == null) return '—';
    var d = new Date(ms);
    return dd(d.getDate()) + '/' + dd(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + dd(d.getHours()) + ':' + dd(d.getMinutes());
  }
  function horaMin(v) { var d = new Date(C.paraMs(v)); return dd(d.getHours()) + ':' + dd(d.getMinutes()); }
  function chaveDia(v) { var d = new Date(C.paraMs(v)); return d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate()); }
  function rotuloDia(v) {
    var d = new Date(C.paraMs(v));
    var hoje = new Date(C.agora());
    var ontem = new Date(hoje.getTime() - 864e5);
    var base = dd(d.getDate()) + '/' + dd(d.getMonth() + 1) + '/' + d.getFullYear();
    if (chaveDia(d) === chaveDia(hoje)) return 'Hoje · ' + base;
    if (chaveDia(d) === chaveDia(ontem)) return 'Ontem · ' + base;
    var dia = DIAS[d.getDay()];
    return dia.charAt(0).toUpperCase() + dia.slice(1) + ' · ' + base;
  }
  // ISO ↔ <input type="datetime-local"> no fuso do aparelho
  function paraCampo(v) {
    var d = new Date(C.paraMs(v));
    return d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate()) + 'T' + dd(d.getHours()) + ':' + dd(d.getMinutes());
  }
  function deCampo(s) {
    if (!s) return null;
    var d = new Date(s);
    return isNaN(d) ? null : d.toISOString();
  }

  /* ================================================================== */
  /* DIÁRIO                                                               */
  /* ================================================================== */
  var diario = { op: null, itens: new Map(), filtro: 'todas', canal: null, render: null, fechar: null, erro: null };

  async function carregarDiario(opId) {
    var linhas = await C.consultarTudo(function () {
      return C.cliente.from('diario').select('*').eq('operacao_id', opId).order('ocorrido_em', { ascending: true }).order('id', { ascending: true });
    });
    diario.itens = new Map(linhas.map(function (l) { return [l.id, l]; }));
  }

  function assinarDiario(opId) {
    pararDiario();
    try {
      diario.canal = C.cliente.channel('diario-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'diario', filter: 'operacao_id=eq.' + opId }, function (ev) {
          if (ev.new && ev.new.id) {
            diario.itens.set(ev.new.id, ev.new);
            if (diario.render) diario.render();
          }
        })
        .subscribe();
    } catch (e) { /* o botão "Atualizar" cobre */ }
  }
  function pararDiario() {
    if (diario.canal) { try { C.cliente.removeChannel(diario.canal); } catch (e) { /* ignora */ } }
    diario.canal = null;
  }

  async function abrirDiario(op) {
    if (!op) return;
    diario.op = op;
    diario.filtro = 'todas';
    var lista = UI.el('div', { classe: 'diario-lista', id: 'diario-lista', 'aria-live': 'polite' });
    var resumo = UI.el('p', { classe: 'muted diario-resumo', id: 'diario-resumo', texto: 'Carregando…' });
    var filtros = UI.el('div', { classe: 'diario-filtros', role: 'toolbar', 'aria-label': 'Filtrar o diário' });
    CATEGORIAS.forEach(function (c) {
      filtros.appendChild(UI.el('button', { classe: 'btn btn-pequeno' + (c[0] === 'todas' ? ' btn-ativo' : ''), type: 'button', 'data-cat': c[0],
        'aria-pressed': String(c[0] === 'todas'), texto: c[1], onclick: function () { diario.filtro = c[0]; render(); } }));
    });
    // operação encerrada: diário só para leitura (o servidor também recusa, migração 026)
    var btnNova = op.status === 'ativa' ? UI.el('button', { classe: 'btn', type: 'button', id: 'diario-nova', texto: '+ Novo registro', onclick: function () { formObservacao(null); } }) : null;
    var IF = window.IpoForm;
    function depoisIpo() { render(); }
    var btnIpoDia = op.status === 'ativa' && IF ? UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'diario-ipo-dia', texto: '+ IPO do dia', onclick: function () { IF.abrirDia(op, chaveDia(C.agora()), { aoSalvar: depoisIpo }); } }) : null;
    // O IPO é um só: os dados da ocorrência (o que vale para a operação inteira) ficam no cartão do topo; o de cada dia, no
    // topo de cada dia.
    var cartaoOcorrencia = UI.el('div', { classe: 'ipo-ocorrencia', id: 'diario-ipo-ocorrencia' });
    function desenharOcorrencia() {
      var I = window.Ipo;
      cartaoOcorrencia.innerHTML = '';
      if (!I || !IF) { cartaoOcorrencia.hidden = true; return; }
      var i = I.normalizarIpo(op.ipo || {});
      var partes = [i.natureza, i.unidade, i.rgo ? 'RGO ' + i.rgo : '', i.localidade || op.local_endereco].filter(Boolean);
      cartaoOcorrencia.appendChild(UI.el('div', { classe: 'ipo-dia-topo' }, [
        UI.el('span', { classe: 'selo ipo-dia-selo', texto: 'Dados da ocorrência' }),
        UI.el('span', { classe: 'ipo-dia-acoes' }, [
          UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'diario-ipo-copiar', texto: '📋 Copiar IPO', title: 'O IPO completo (todos os dias) para o WhatsApp', onclick: function () { IF.copiar(op); } }),
          UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'diario-ipo-geral', texto: op.status === 'ativa' ? 'Editar' : 'Ver',
            onclick: function () { IF.abrir(op, { editavel: op.status === 'ativa', aoSalvar: function () { desenharOcorrencia(); render(); } }); } }),
        ]),
      ]));
      cartaoOcorrencia.appendChild(UI.el('p', { classe: 'ipo-dia-linha' + (partes.length ? '' : ' muted'),
        texto: partes.length ? partes.join(' · ') : 'Natureza, vítima, local, buscas preliminares e recursos fixos ainda não preenchidos.' }));
    }
    desenharOcorrencia();
    var btnAtualizar = UI.el('button', { classe: 'btn', type: 'button', texto: 'Atualizar', onclick: function () { recarregar(); } });
    var btnRelatorio = UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Relatórios (PDF)', onclick: function () { abrirRelatoriosOperacao(op); } });

    var fechar = UI.abrirModal(UI.el('div', { classe: 'modal-diario' }, [
      UI.el('div', { classe: 'diario-topo' }, [
        UI.el('div', null, [
          UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'IPO (Diário)' }, [UI.dica('O diário da operação, dia a dia, com o IPO de cada dia no topo: o que foi feito, o efetivo, os procedimentos, os recursos e como a busca ficou para o dia seguinte. Os eventos automáticos vêm dos setores, deslocamentos, alertas, relatos e pessoas e não podem ser alterados. As observações podem ser editadas por qualquer responsável da operação; cada edição fica registrada.')]),
          resumo,
        ]),
        UI.el('div', { classe: 'diario-acoes' }, [btnIpoDia, btnNova, btnRelatorio]),
      ]),
      cartaoOcorrencia,
      filtros,
      lista,
      UI.rodape([btnAtualizar, UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]), { aoFechar: function () { pararDiario(); diario.render = null; diario.fechar = null; } });
    diario.fechar = fechar;

    function render() {
      filtros.querySelectorAll('button').forEach(function (b) {
        var ativo = b.getAttribute('data-cat') === diario.filtro;
        b.classList.toggle('btn-ativo', ativo);
        b.setAttribute('aria-pressed', String(ativo));
      });
      var cats = diario.filtro === 'todas' ? null : diario.filtro.split(',');
      var todos = Array.from(diario.itens.values()).sort(function (a, b) { return C.paraMs(a.ocorrido_em) - C.paraMs(b.ocorrido_em) || a.id - b.id; });
      var itens = todos.filter(function (e) { return !cats || cats.indexOf(e.categoria) !== -1; });
      var obs = todos.filter(function (e) { return e.origem === 'manual'; }).length;
      resumo.textContent = todos.length + ' registro(s) · ' + obs + ' observação(ões) · ' + op.codigo;
      lista.innerHTML = '';
      // dias: os que têm registros (no filtro) e, sem filtro, também os que têm IPO e o de hoje (para preencher)
      var porDia = {};
      itens.forEach(function (e) { var k = chaveDia(e.ocorrido_em); (porDia[k] = porDia[k] || []).push(e); });
      if (!cats && window.Ipo) {
        window.Ipo.diasComIpo(op.ipo).forEach(function (k) { porDia[k] = porDia[k] || []; });
        if (op.status === 'ativa') porDia[chaveDia(C.agora())] = porDia[chaveDia(C.agora())] || [];
      }
      var dias = Object.keys(porDia).sort().reverse();   // mais recente em cima
      if (!dias.length) {
        lista.appendChild(UI.el('p', { classe: 'muted vazio', texto: cats ? 'Nada neste filtro.' : 'Nenhum registro ainda.' }));
        return;
      }
      var registrosIpo = todos.filter(function (e) { return TIPOS_IPO[e.tipo]; });
      dias.forEach(function (k) {
        lista.appendChild(UI.el('h3', { classe: 'diario-dia', texto: rotuloDia(k + 'T12:00:00') }));
        if (!cats) { var c = cartaoIpoDia(op, k, registrosIpo, depoisIpo); if (c) lista.appendChild(c); }
        if (porDia[k].length) lista.appendChild(UI.el('ol', { classe: 'diario-itens' }, porDia[k].slice().reverse().map(itemDiario)));
      });
    }
    diario.render = render;

    async function recarregar() {
      try {
        await carregarDiario(op.id);
        render();
      } catch (e) {
        resumo.textContent = e.codigo === 'desconhecido' && /diario/.test(e.message) ? 'O diário ainda não está disponível no servidor: execute a migração 012 no Supabase.' : e.message;
      }
    }
    assinarDiario(op.id);
    await recarregar();
  }

  // Cartão do IPO de um dia, no topo do dia no IPO (Diário): resumo e Editar/Preencher e Copiar
  function cartaoIpoDia(op, k, registrosIpo, depois) {
    var I = window.Ipo, IF = window.IpoForm;
    if (!I || !IF) return null;
    var d = I.ipoDoDia(op.ipo, k, registrosIpo);
    var ativa = op.status === 'ativa';
    if (d.vazio && !ativa) return null;
    var linhas = [];
    function linha(rotulo, texto) { if (texto) linhas.push(UI.el('p', { classe: 'ipo-dia-linha' }, [UI.el('strong', { texto: rotulo + ': ' }), String(texto)])); }
    linha('Feito', [d.texto, d.textoDiario].filter(Boolean).join(' · '));
    linha('Efetivo', (d.qtd != null ? d.qtd + ' BM' + (d.qtd === 1 ? '' : 's') : '') + (d.nomes ? (d.qtd != null ? ' — ' : '') + d.nomes : ''));
    linha('Procedimentos', d.procedimentos.map(rotuloProcedimento).concat(d.procedimentos_outros ? [d.procedimentos_outros] : []).join(', '));
    linha('Recursos', [d.recursos, d.recursosDiario].filter(Boolean).join('; ').replace(/\n+/g, '; '));
    linha('Apoio', d.orgaos.replace(/\n+/g, '; '));
    linha('Situação / próximos passos', d.situacao);
    return UI.el('div', { classe: 'ipo-dia-cartao' + (d.vazio ? ' vazio' : ''), 'data-dia': k }, [
      UI.el('div', { classe: 'ipo-dia-topo' }, [
        UI.el('span', { classe: 'selo ipo-dia-selo', texto: 'IPO do dia' }),
        d.vazio ? UI.el('span', { classe: 'muted', texto: 'Ainda não preenchido.' }) : d.por ? UI.el('small', { classe: 'muted', texto: 'por ' + d.por }) : null,
        UI.el('span', { classe: 'ipo-dia-acoes' }, [
          d.vazio ? null : UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: '📋 Copiar', title: 'O IPO acumulado até este dia, para o WhatsApp', onclick: function () { IF.copiarDia(op, k); } }),
          ativa ? UI.el('button', { classe: 'btn btn-pequeno' + (d.vazio ? ' btn-primario' : ''), type: 'button', texto: d.vazio ? 'Preencher' : 'Editar', onclick: function () { IF.abrirDia(op, k, { aoSalvar: depois }); } })
            : UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver', onclick: function () { IF.abrirDia(op, k, { editavel: false }); } }),
        ]),
      ]),
    ].concat(linhas));
  }

  function rotuloProcedimento(chave) {
    var p = (window.Ipo && window.Ipo.PROCEDIMENTOS || []).filter(function (x) { return x[0] === chave; })[0];
    return p ? p[1] : chave;
  }

  function tituloDoRegistro(e) {
    if (e.tipo === 'procedimento') return 'Procedimento de busca: ' + rotuloProcedimento(e.ref_id);
    if (TIPOS_IPO[e.tipo]) return TIPOS_IPO[e.tipo];
    return e.origem === 'manual' ? 'Observação' : e.titulo;
  }

  function itemDiario(e) {
    var manual = e.origem === 'manual';
    var acoes = UI.el('div', { classe: 'diario-item-acoes' }, [
      e.lat != null && P() && P().mapa() ? UI.el('button', { classe: 'btn btn-pequeno btn-link', type: 'button', texto: 'Ver no mapa', onclick: function () { verNoMapa(e); } }) : null,
      manual && diario.op && diario.op.status === 'ativa' ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Editar', onclick: function () { formObservacao(e); } }) : null,
      manual && e.versao > 1 ? UI.el('button', { classe: 'btn btn-pequeno btn-link', type: 'button', texto: 'Histórico (' + (e.versao - 1) + ')', onclick: function () { abrirHistorico(e); } }) : null,
    ]);
    return UI.el('li', { classe: 'diario-item cat-' + e.categoria + (e.nivel === 'critico' ? ' critico' : '') + (manual ? ' manual' : '') }, [
      UI.el('span', { classe: 'diario-hora num', texto: horaMin(e.ocorrido_em) }),
      UI.el('div', { classe: 'diario-corpo' }, [
        UI.el('div', { classe: 'diario-cabeca' }, [
          UI.el('span', { classe: 'selo diario-cat', texto: ROTULO_CAT[e.categoria] || e.categoria }),
          UI.el('strong', { texto: tituloDoRegistro(e) }),
        ]),
        e.detalhe ? UI.el('p', { classe: 'diario-detalhe', texto: e.detalhe }) : null,
        UI.el('small', { classe: 'muted', texto: (manual ? 'Escrita por ' : 'Registrado: ') + e.autor_nome +
          (manual && e.editado_em ? ' · editada por ' + e.editado_por_nome + ' em ' + dataHora(e.editado_em) : '') +
          (Math.abs(C.paraMs(e.registrado_em) - C.paraMs(e.ocorrido_em)) > 120000 ? ' · lançada em ' + dataHora(e.registrado_em) : '') }),
        acoes.childNodes.length ? acoes : null,
      ]),
    ]);
  }

  function verNoMapa(e) {
    var p = P();
    if (!p || !p.mapa()) return;
    if (diario.fechar) diario.fechar();
    var mapa = p.mapa();
    mapa.setView([e.lat, e.lng], Math.max(mapa.getZoom(), 16));
    var marca = L.circleMarker([e.lat, e.lng], { radius: 18, color: e.nivel === 'critico' ? '#ef4444' : '#f59e0b', weight: 3, fill: false, className: 'pulso-alerta', interactive: false }).addTo(mapa);
    setTimeout(function () { marca.remove(); }, 8000);
  }

  function formObservacao(e) {
    var op = diario.op;
    var tipo = e && TIPOS_IPO[e.tipo] ? e.tipo : 'observacao';
    var quando = UI.el('input', { classe: 'campo', id: 'obs-quando', type: 'datetime-local', required: true, max: paraCampo(C.agora()), value: paraCampo(e ? e.ocorrido_em : C.agora()) });
    var escolha = UI.el('select', { classe: 'campo', id: 'obs-tipo', disabled: e ? true : null }, TIPOS_NOVOS.map(function (t) {
      return UI.el('option', { value: t[0], selected: t[0] === tipo ? true : null, texto: t[1] });
    }));
    var procedimento = UI.el('select', { classe: 'campo', id: 'obs-procedimento', disabled: e ? true : null },
      [UI.el('option', { value: '', texto: '— escolha —' })].concat(window.Ipo.PROCEDIMENTOS.map(function (p) {
        return UI.el('option', { value: p[0], selected: e && e.ref_id === p[0] ? true : null, texto: p[1] });
      })));
    var grupoProc = UI.el('div', { classe: 'grupo', hidden: tipo !== 'procedimento' }, [
      UI.el('label', { classe: 'rotulo', for: 'obs-procedimento', texto: 'Procedimento' }), procedimento]);
    escolha.addEventListener('change', function () { grupoProc.hidden = escolha.value !== 'procedimento'; });
    var dicas = { observacao: 'O que aconteceu, quem estava envolvido, decisões tomadas…', procedimento: 'Onde e como foi feito, equipe, ponto de início…',
      recurso: 'Ex.: viatura de resgate — 2 militares em solo', desdobramento: 'O que foi feito e o que se apurou neste dia da operação' };
    var texto = UI.el('textarea', { classe: 'campo', id: 'obs-texto', rows: '5', maxlength: '4000', placeholder: dicas[tipo] });
    texto.value = e ? e.detalhe : '';
    escolha.addEventListener('change', function () { texto.placeholder = dicas[escolha.value] || dicas.observacao; });
    var erro = UI.el('p', { classe: 'erro-form', hidden: true });
    var salvar = UI.el('button', { classe: 'btn btn-primario', type: 'submit', texto: e ? 'Salvar edição' : 'Adicionar ao diário' });
    var form = UI.el('form', { classe: 'form-observacao form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: e ? (TIPOS_IPO[e.tipo] ? 'Editar registro' : 'Editar observação') : 'Novo registro' },
        e ? [UI.dica('Escrito por ' + e.autor_nome + '. A versão anterior fica no histórico.')] : []),
      UI.grade([
        UI.campo('Tipo', escolha, { para: 'obs-tipo', largo: !grupoProc }),
        grupoProc,
        UI.campo('Data e hora', quando, { para: 'obs-quando' }),
      ]),
      UI.campo('Texto', texto, { para: 'obs-texto', largo: true }),
      erro,
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }),
        salvar,
      ]),
    ]);
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
    setTimeout(function () { texto.focus(); }, 40);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var iso = deCampo(quando.value);
      var novoTipo = escolha.value;
      if (!iso) { erro.textContent = 'Informe a data e a hora.'; erro.hidden = false; quando.focus(); return; }
      if (C.paraMs(iso) > C.agora() + 60000) { erro.textContent = 'A data e a hora não podem estar no futuro.'; erro.hidden = false; quando.focus(); return; }
      if (!e && novoTipo === 'procedimento' && !procedimento.value) { erro.textContent = 'Escolha o procedimento de busca.'; erro.hidden = false; procedimento.focus(); return; }
      if (!texto.value.trim()) { erro.textContent = novoTipo === 'observacao' || e ? 'Escreva a observação.' : 'Escreva o texto do registro.'; erro.hidden = false; texto.focus(); return; }
      salvar.disabled = true;
      try {
        var r;
        if (e) r = await C.rpc('diario_editar', { p_id: e.id, p_ocorrido_em: iso, p_texto: texto.value });
        else if (novoTipo === 'observacao') r = await C.rpc('diario_adicionar', { p_operacao: op.id, p_ocorrido_em: iso, p_texto: texto.value });
        else r = await C.rpc('diario_registrar_ipo', { p_operacao: op.id, p_ocorrido_em: iso, p_tipo: novoTipo,
          p_chave: novoTipo === 'procedimento' ? procedimento.value : null, p_texto: texto.value });
        diario.itens.set(r.id, r);
        UI.aviso(e ? 'Registro editado.' : novoTipo === 'observacao' ? 'Observação adicionada ao diário.' : 'Registro adicionado ao diário.', 'ok');
        fechar();
        abrirDiario(op);
      } catch (x) {
        erro.textContent = x.message;
        erro.hidden = false;
        salvar.disabled = false;
      }
    });
  }

  async function abrirHistorico(e) {
    var op = diario.op;
    var ul = UI.el('ol', { classe: 'diario-versoes' }, [UI.el('li', { classe: 'muted', texto: 'Carregando…' })]);
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Histórico da observação' }),
      UI.el('div', { classe: 'diario-versao atual' }, [
        UI.el('strong', { texto: 'Versão atual (' + e.versao + ')' }),
        UI.el('small', { classe: 'muted', texto: ' · fato em ' + dataHora(e.ocorrido_em) + ' · por ' + (e.editado_por_nome || e.autor_nome) }),
        UI.el('p', { texto: e.detalhe }),
      ]),
      ul,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Voltar', onclick: function () { fechar(); } })]),
    ]));
    try {
      var v = await C.consultar(C.cliente.from('diario_versoes').select('*').eq('diario_id', e.id).order('versao', { ascending: false }));
      ul.innerHTML = '';
      (v || []).forEach(function (x) {
        ul.appendChild(UI.el('li', { classe: 'diario-versao' }, [
          UI.el('strong', { texto: 'Versão ' + x.versao }),
          UI.el('small', { classe: 'muted', texto: ' · fato em ' + dataHora(x.ocorrido_em) + ' · escrita por ' + x.autor_nome + ' · substituída por ' + x.substituida_por_nome + ' em ' + dataHora(x.substituida_em) }),
          UI.el('p', { texto: x.detalhe }),
        ]));
      });
    } catch (x) {
      ul.innerHTML = '';
      ul.appendChild(UI.el('li', { classe: 'erro-form', texto: x.message }));
    }
  }

  /* ================================================================== */
  /* MAPA EM CANVAS (para o PDF)                                          */
  /* ================================================================== */
  var cacheTiles = new Map();
  // Fundo dos mapas dos relatórios: imagem de SATÉLITE (a mesma do painel). Atenção: a ordem no endereço é z/y/x.
  function tileUrl(z, x, y) { return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x; }
  function carregarTile(url) {
    if (cacheTiles.has(url)) return cacheTiles.get(url);
    var p = new Promise(function (resolve) {
      var img = new Image();
      var t = setTimeout(function () { resolve(null); }, 10000);
      img.crossOrigin = 'anonymous';
      img.onload = function () { clearTimeout(t); resolve(img); };
      img.onerror = function () { clearTimeout(t); resolve(null); };
      img.src = url;
    });
    cacheTiles.set(url, p);
    return p;
  }
  function mundoX(lng, z) { return (lng + 180) / 360 * 256 * Math.pow(2, z); }
  function mundoY(lat, z) {
    var s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * Math.pow(2, z);
  }
  function metrosPorPixel(lat, z) { return 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z); }

  function pontosSetor(s) {
    if (s.forma === 'poligono') return s.pontos || [];
    var pts = [], R = 6371000;
    for (var i = 0; i < 48; i++) {
      var a = i / 48 * 2 * Math.PI;
      pts.push([s.centro_lat + (s.raio_m * Math.cos(a)) / R * 180 / Math.PI,
        s.centro_lng + (s.raio_m * Math.sin(a)) / (R * Math.cos(s.centro_lat * Math.PI / 180)) * 180 / Math.PI]);
    }
    return pts;
  }

  // o: { largura, altura, enquadrar: [[lat,lng]…], setores, destaque, trilhas, pontos, achados, local, fundo }
  // Prévia do "Personalizar" (IPO): no lugar de desenhar cada mapa e baixar cada foto, devolve só um rótulo
  // ('PREVIA:…'), que a prévia mostra como uma caixa. PREVIA.ultimo = o último passo ("Desenhando o mapa do dia…").
  var PREVIA = null;
  function rotuloPrevia() {
    var t = String((PREVIA && PREVIA.ultimo) || 'mapa').replace(/^Desenhando (o |a |os )?/, '').replace(/\s*\(\d+\/\d+\)/, '').replace(/…$/, '').trim();
    return 'PREVIA:' + (/^mapa/i.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : 'Mapa: ' + t);
  }
  async function desenharMapa(o) {
    var W = o.largura || 1100, H = o.altura || 680;
    var enq = (o.enquadrar || []).filter(function (p) { return p && isFinite(p[0]) && isFinite(p[1]); });
    if (!enq.length) return null;
    if (PREVIA) return rotuloPrevia();
    var minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    enq.forEach(function (p) { minLat = Math.min(minLat, p[0]); maxLat = Math.max(maxLat, p[0]); minLng = Math.min(minLng, p[1]); maxLng = Math.max(maxLng, p[1]); });
    var z = 18;
    for (; z > 3; z--) {
      var w = mundoX(maxLng, z) - mundoX(minLng, z), h = mundoY(minLat, z) - mundoY(maxLat, z);
      if (w <= W * (o.ajuste || 0.82) && h <= H * (o.ajuste || 0.82)) break;
    }
    if (enq.length === 1 || (maxLat - minLat < 1e-6 && maxLng - minLng < 1e-6)) z = Math.min(z, 16);
    var cx = (mundoX(minLng, z) + mundoX(maxLng, z)) / 2, cy = (mundoY(minLat, z) + mundoY(maxLat, z)) / 2;
    var x0 = cx - W / 2, y0 = cy - H / 2;
    function px(lat, lng) { return [mundoX(lng, z) - x0, mundoY(lat, z) - y0]; }

    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.fillStyle = '#e8ecef';
    g.fillRect(0, 0, W, H);

    // fundo (satélite)
    var falhas = 0, total = 0;
    if (o.fundo !== false) {
      var tx0 = Math.floor(x0 / 256), ty0 = Math.floor(y0 / 256), tx1 = Math.floor((x0 + W) / 256), ty1 = Math.floor((y0 + H) / 256);
      var n = Math.pow(2, z), tarefas = [];
      for (var tx = tx0; tx <= tx1; tx++) {
        for (var ty = ty0; ty <= ty1; ty++) {
          if (ty < 0 || ty >= n) continue;
          (function (tx, ty) {
            total++;
            tarefas.push(carregarTile(tileUrl(z, ((tx % n) + n) % n, ty)).then(function (img) {
              if (img) g.drawImage(img, tx * 256 - x0, ty * 256 - y0, 256, 256);
              else falhas++;
            }));
          })(tx, ty);
        }
      }
      await Promise.all(tarefas);
      g.fillStyle = 'rgba(0,0,0,0.12)';   // escurece um pouco o satélite: os contornos brancos e coloridos se destacam
      g.fillRect(0, 0, W, H);
    }
    var semFundo = o.fundo === false || (total && falhas / total > 0.5);
    if (semFundo) {
      g.fillStyle = '#eef1f4';
      g.fillRect(0, 0, W, H);
      g.strokeStyle = '#d7dde3';
      g.lineWidth = 1;
      for (var gx = 0; gx < W; gx += 80) { g.beginPath(); g.moveTo(gx, 0); g.lineTo(gx, H); g.stroke(); }
      for (var gy = 0; gy < H; gy += 80) { g.beginPath(); g.moveTo(0, gy); g.lineTo(W, gy); g.stroke(); }
    }

    function caminho(pts, fechar) {
      g.beginPath();
      pts.forEach(function (p, i) { var q = px(p[0], p[1]); if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); });
      if (fechar) g.closePath();
    }
    function rotulo(t, x, y, cor) {
      g.font = '600 17px Roboto, Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(255,255,255,0.92)';
      g.strokeText(t, x, y);
      g.fillStyle = cor || '#1f2933';
      g.fillText(t, x, y);
    }

    // setores (destaque: um setor; destaques: vários, ex. os trabalhados no dia)
    var temDestaque = Boolean(o.destaque || (o.destaques && o.destaques.length));
    function ehDestaque(s) { return o.destaques ? o.destaques.indexOf(s.id) !== -1 : o.destaque === s.id; }
    (o.setores || []).forEach(function (s) {
      var dest = ehDestaque(s);
      var apagado = temDestaque && !dest;
      caminho(pontosSetor(s), true);
      g.globalAlpha = apagado ? 0.08 : dest ? 0.24 : 0.18;
      g.fillStyle = s.cor || '#3b82f6';
      g.fill();
      g.globalAlpha = apagado ? 0.45 : 1;
      g.lineWidth = dest ? 4 : 2.5;
      g.setLineDash(s.status === 'concluido' ? [] : [10, 6]);
      g.strokeStyle = s.cor || '#3b82f6';
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    });
    // trilhas
    var ESTILO = { militar: ['#dc2626', []], civil: ['#16a34a', [9, 6]], responsavel: ['#0891b2', [2, 5]] };
    (o.trilhas || []).forEach(function (t) {
      if (!t.pontos || t.pontos.length < 2) return;
      var e = ESTILO[t.tipo] || ESTILO.civil;
      caminho(t.pontos, false);
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.setLineDash([]); g.stroke();
      g.lineWidth = 2.6; g.strokeStyle = e[0]; g.setLineDash(e[1]); g.stroke();
      g.setLineDash([]);
    });
    // trilhas desenhadas no mapa (planejadas tracejadas, percorridas contínuas)
    (o.manuais || []).forEach(function (t) {
      if (!t.pontos || t.pontos.length < 2) return;
      caminho(t.pontos, false);
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.setLineDash([]); g.stroke();
      g.lineWidth = 2.6; g.strokeStyle = '#7c3aed'; g.setLineDash(t.estado === 'percorrida' ? [] : [6, 6]); g.stroke();
      g.setLineDash([]);
    });
    // nomes dos setores: logo abaixo da borda de cima (o centro costuma ter marcadores)
    var nomes = [];
    (o.setores || []).forEach(function (s) {
      if (temDestaque && !ehDestaque(s)) return;
      var pts = pontosSetor(s).map(function (p) { return px(p[0], p[1]); });
      var xs = pts.map(function (q) { return q[0]; }), ys = pts.map(function (q) { return q[1]; });
      var topo = Math.min.apply(null, ys), base = Math.max.apply(null, ys);
      nomes.push([s.nome, (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2, Math.min(topo + 24, (topo + base) / 2)]);
    });
    // pontos de interesse
    var LETRA = { ULTIMA_LOCALIZACAO: 'U', POSSIVEL_LOCALIZACAO: 'P', VESTIGIO: 'V', RISCO: '!', ENCONTRO: 'E', VITIMA_ENCONTRADA: '+', BASE: 'B', OUTRO: '•' };
    function marcador(lat, lng, letra, cor, raio) {
      var q = px(lat, lng);
      if (q[0] < -20 || q[1] < -20 || q[0] > W + 20 || q[1] > H + 20) return;
      g.beginPath(); g.arc(q[0], q[1], raio || 12, 0, 2 * Math.PI);
      g.fillStyle = cor; g.fill();
      g.lineWidth = 2.5; g.strokeStyle = '#ffffff'; g.stroke();
      g.font = '700 ' + Math.round((raio || 12) * 1.15) + 'px Roboto, Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
      g.fillText(letra, q[0], q[1] + 1);
    }
    (o.pontos || []).forEach(function (p) {
      // tipo criado pelos usuários: o ícone e a cor dele
      // ícone e cor escolhidos para a categoria (migração 050), quando o painel está aberto
      var c = !p.icone && P() && P().categoriaDoPonto ? P().categoriaDoPonto(p) : null;
      marcador(p.lat, p.lng, p.icone || (c && c.cor ? c.letra : null) || LETRA[p.categoria] || '•',
        p.cor || (c && c.cor) || (p.categoria === 'RISCO' ? '#d97706' : p.categoria === 'VITIMA_ENCONTRADA' ? '#a21caf' : '#334155'));
    });
    (o.fotos || []).forEach(function (f) { if (f.lat != null) marcador(f.lat, f.lng, 'F', '#475569', 8); });
    (o.achados || []).forEach(function (a) { marcador(a.lat, a.lng, a.letra || '!', a.cor || '#ea580c', a.raio || 11); });
    if (o.local) marcador(o.local[0], o.local[1], '★', '#b91c1c', 14);
    nomes.forEach(function (n) { rotulo(n[0], n[1], n[2], '#111827'); });

    // escala
    var mpp = metrosPorPixel((minLat + maxLat) / 2, z);
    var opcoes = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
    var metros = opcoes.filter(function (m) { return m / mpp <= W * 0.22; }).pop() || opcoes[0];
    var largura = metros / mpp;
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillRect(14, H - 46, largura + 22, 34);
    g.fillStyle = '#1f2933';
    g.fillRect(25, H - 22, largura, 4);
    g.fillRect(25, H - 28, 2, 10); g.fillRect(25 + largura - 2, H - 28, 2, 10);
    g.font = '600 14px Roboto, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillText(metros >= 1000 ? (metros / 1000) + ' km' : metros + ' m', 25, H - 30);
    // norte
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath(); g.arc(W - 34, 36, 20, 0, 2 * Math.PI); g.fill();
    g.fillStyle = '#1f2933';
    g.beginPath(); g.moveTo(W - 34, 20); g.lineTo(W - 42, 44); g.lineTo(W - 34, 38); g.lineTo(W - 26, 44); g.closePath(); g.fill();
    g.font = '700 11px Roboto, Arial, sans-serif'; g.textAlign = 'center'; g.fillText('N', W - 34, 54);
    // créditos
    var cred = semFundo ? 'Mapa de fundo indisponível no momento da geração' : 'Imagens © Esri, Maxar, Earthstar Geographics';
    g.font = '12px Roboto, Arial, sans-serif'; g.textAlign = 'right';
    var tw = g.measureText(cred).width;
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(W - tw - 14, H - 22, tw + 14, 22);
    g.fillStyle = '#374151'; g.fillText(cred, W - 7, H - 7);
    // moldura
    g.strokeStyle = '#9aa4af'; g.lineWidth = 2; g.strokeRect(1, 1, W - 2, H - 2);
    return cv.toDataURL('image/jpeg', 0.86);
  }

  /* ================================================================== */
  /* FOTOS (Storage privado → JPEG reduzido)                              */
  /* ================================================================== */
  async function fotoReduzida(bucket, caminho, maximo) {
    if (PREVIA) return 'PREVIA:Foto';
    try {
      var s = await C.cliente.storage.from(bucket).createSignedUrl(caminho, 600);
      if (s.error || !s.data) return null;
      var r = await fetch(s.data.signedUrl);
      if (!r.ok) return null;
      var blob = await r.blob();
      var bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      var k = Math.min(1, (maximo || 1100) / Math.max(bmp.width, bmp.height));
      var cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      if (bmp.close) bmp.close();
      return cv.toDataURL('image/jpeg', 0.78);
    } catch (e) {
      return null;
    }
  }

  /* ================================================================== */
  /* PDF                                                                  */
  /* ================================================================== */
  var carregandoPdf = null;
  // vendor/ fica ao lado de js/: o endereço vem deste próprio arquivo
  var BASE_VENDOR = (function () {
    try { return new URL('../vendor/pdfmake/', document.currentScript.src).href; } catch (e) { return 'vendor/pdfmake/'; }
  })();
  var BASE_IMG = (function () {
    try { return new URL('../img/', document.currentScript.src).href; } catch (e) { return 'img/'; }
  })();
  // Logo para o cabeçalho do relatório (data URL). Sem logo por enquanto (LOGO_RELATORIO vazio): o PDF sai com o texto.
  var LOGO_RELATORIO = '';
  async function carregarLogo() {
    if (!LOGO_RELATORIO) return null;
    try {
      var r = await fetch(BASE_IMG + LOGO_RELATORIO);
      if (!r.ok) return null;
      var blob = await r.blob();
      return await new Promise(function (resolve) {
        var leitor = new FileReader();
        leitor.onload = function () { resolve(leitor.result); };
        leitor.onerror = function () { resolve(null); };
        leitor.readAsDataURL(blob);
      });
    } catch (e) { return null; }
  }
  function carregarScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Não foi possível carregar o gerador de PDF. Verifique a internet e tente de novo.')); };
      document.head.appendChild(s);
    });
  }
  function carregarPdfMake() {
    if (window.pdfMake && window.pdfMake.vfs) return Promise.resolve(window.pdfMake);
    if (!carregandoPdf) {
      carregandoPdf = carregarScript(BASE_VENDOR + 'pdfmake.min.js')
        .then(function () { return carregarScript(BASE_VENDOR + 'vfs_fonts.js'); })
        .then(function () { return window.pdfMake; })
        .catch(function (e) { carregandoPdf = null; throw e; });
    }
    return carregandoPdf;
  }

  // Trilhas desenhadas no mapa (para o mapa geral). Banco sem a tabela: sem elas.
  async function trilhasDesenhadas(opId) {
    try {
      return (await C.consultar(C.cliente.from('trilhas_manuais').select('nome,estado,pontos').eq('operacao_id', opId))) || [];
    } catch (e) { return []; }
  }

  // Elementos do mapa geral (todos os registrados, também as fotos) e a base dos mapas de setor.
  /* ---------- Área do mapa geral: um raio em volta do local da operação ----------
   * Antes o mapa geral enquadrava TUDO o que estava registrado; quem entrou na operação de outra cidade (ou abriu o
   * app em casa) puxava o mapa para longe e os setores ficavam minúsculos. Agora o centro é o local da operação (sem
   * ele, a base; sem base, o meio dos setores) e o raio cobre todos os setores, com 1 km no mínimo. Sem setores, entra
   * o que estiver a até 15 km do centro. O que fica fora do raio continua no relatório, só não estica o mapa. */
  var RAIO_MINIMO_MAPA_M = 1000, LONGE_MAPA_M = 15000;
  function distanciaM(a, b) {
    var dLat = (b[0] - a[0]) * Math.PI / 180, dLng = (b[1] - a[1]) * Math.PI / 180;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * Math.PI / 180) * Math.cos(b[0] * Math.PI / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 12742000 * Math.asin(Math.sqrt(h));
  }
  function areaDoMapa(dados, outros, longeM) {
    var op = dados.operacao;
    var LONGE = longeM || LONGE_MAPA_M;
    var ptsSetores = [];
    dados.setores.forEach(function (s) { pontosSetor(s).forEach(function (p) { ptsSetores.push(p); }); });
    var centro = null, origem = '';
    if (op.local_lat != null && op.local_lng != null) { centro = [op.local_lat, op.local_lng]; origem = 'do local da operação'; }
    else {
      var base = (dados.pontos || []).filter(function (p) { return p.categoria === 'BASE' && p.lat != null; })[0];
      if (base) { centro = [base.lat, base.lng]; origem = 'da base'; }
      else if (ptsSetores.length) {
        centro = [ptsSetores.reduce(function (a, p) { return a + p[0]; }, 0) / ptsSetores.length, ptsSetores.reduce(function (a, p) { return a + p[1]; }, 0) / ptsSetores.length];
        origem = 'do centro dos setores';
      }
    }
    if (!centro) return null;
    var raio = RAIO_MINIMO_MAPA_M;
    ptsSetores.forEach(function (p) { raio = Math.max(raio, distanciaM(centro, p)); });
    if (!ptsSetores.length) (outros || []).forEach(function (p) { var dm = distanciaM(centro, p); if (dm <= LONGE) raio = Math.max(raio, dm); });
    // enquadra o que está dentro do raio (setores, o centro e o que foi registrado ali): o mapa fica justo na área da busca
    var dentro = [centro].concat(ptsSetores).concat((outros || []).filter(function (p) { return distanciaM(centro, p) <= raio * 1.05; }));
    var fora = (outros || []).length - (dentro.length - 1 - ptsSetores.length);
    if (dentro.length < 3) {   // só o centro: um quadrado do raio mínimo em volta dele
      var dLat = raio / 111320, dLng = raio / (111320 * Math.cos(centro[0] * Math.PI / 180));
      dentro = [[centro[0] + dLat, centro[1] + dLng], [centro[0] - dLat, centro[1] - dLng]];
    }
    return {
      enquadrar: dentro,
      nota: 'Mapa enquadrado num raio de ' + (raio >= 1000 ? (Math.round(raio / 100) / 10).toLocaleString('pt-BR') + ' km' : Math.round(raio) + ' m') + ' em volta ' + origem +
        (ptsSetores.length ? ', cobrindo todos os setores.' : '.') + (fora > 0 ? ' Posições registradas fora dessa área (por exemplo, de quem estava longe da busca) não aparecem.' : ''),
    };
  }

  function elementosMapa(dados, opcoes) {
    var op = dados.operacao;
    // ponto solto (vai longe e volta: salto do GPS) não entra no desenho nem no enquadramento
    var trilhas = (dados.trilhas || []).map(function (t) { return Object.assign({}, t, { pontos: window.TrilhaGeo ? window.TrilhaGeo.semPontosSoltos(t.pontos || []) : t.pontos }); });
    var achados = dados.diario.filter(function (e) { return e.categoria === 'encontro' && e.lat != null && /^relato_|^vitima_localizada$/.test(e.tipo); })
      .map(function (e) { return e.tipo === 'vitima_localizada' ? { lat: e.lat, lng: e.lng, letra: '+', cor: '#a21caf', raio: 13 } : { lat: e.lat, lng: e.lng, letra: '!', cor: '#ea580c' }; });
    var enquadrarTudo = [];
    dados.setores.forEach(function (s) { pontosSetor(s).forEach(function (p) { enquadrarTudo.push(p); }); });
    trilhas.forEach(function (t) { (t.pontos || []).forEach(function (p) { enquadrarTudo.push(p); }); });
    dados.pontos.forEach(function (p) { enquadrarTudo.push([p.lat, p.lng]); });
    achados.forEach(function (a) { enquadrarTudo.push([a.lat, a.lng]); });
    var manuais = dados.trilhasManuais || [];
    manuais.forEach(function (t) { (t.pontos || []).forEach(function (p) { enquadrarTudo.push(p); }); });
    var fotosMapa = (dados.fotos || []).filter(function (f) { return f.lat != null && f.lng != null; });
    fotosMapa.forEach(function (f) { enquadrarTudo.push([f.lat, f.lng]); });
    if (op.local_lat != null) enquadrarTudo.push([op.local_lat, op.local_lng]);
    var base = { setores: dados.setores, trilhas: trilhas, manuais: manuais, pontos: dados.pontos, achados: achados, local: op.local_lat != null ? [op.local_lat, op.local_lng] : null, fundo: opcoes.fundo !== false };
    var area = areaDoMapa(dados, enquadrarTudo, opcoes.longeM);

    return { base: base, nota: area ? area.nota : null, geral: Object.assign({ largura: 1200, altura: 760, enquadrar: area ? area.enquadrar : enquadrarTudo, fotos: fotosMapa }, base) };
  }

  // Monta todos os recursos (mapas e fotos) e o documento. progresso(texto)
  async function prepararDocumento(dados, opcoes, progresso) {
    var RP = window.RelatorioPDF;
    var limite = opcoes.fotos === 'todas' ? null : opcoes.fotos === 'nenhuma' ? 0 : 6;
    var distrib = RP.distribuirFotos(dados.setores, dados.fotos, limite);
    var recursos = { fotos: {}, fotosVitimas: {}, mapasSetor: {}, fotosPorSetor: distrib.porSetor, fotosOmitidas: distrib.omitidas, fotosForaSetor: distrib.fora };
    if (limite === 0) { recursos.fotosPorSetor = {}; recursos.fotosForaSetor = []; recursos.fotosOmitidas = {}; }

    var g = elementosMapa(dados, opcoes);
    var base = g.base;
    progresso('Desenhando o mapa geral…');
    // mapa geral: todos os elementos registrados (também as fotos), haja ou não setores
    recursos.mapaGeral = await desenharMapa(g.geral);
    recursos.mapaNota = g.nota;
    for (var i = 0; i < dados.setores.length; i++) {
      var s = dados.setores[i];
      progresso('Desenhando o mapa do setor ' + s.nome + ' (' + (i + 1) + '/' + dados.setores.length + ')…');
      recursos.mapasSetor[s.id] = await desenharMapa(Object.assign({ largura: 1200, altura: 700, enquadrar: pontosSetor(s), destaque: s.id }, base));
    }
    var fotos = [];
    Object.keys(recursos.fotosPorSetor).forEach(function (k) { fotos = fotos.concat(recursos.fotosPorSetor[k]); });
    fotos = fotos.concat(recursos.fotosForaSetor);
    for (var j = 0; j < fotos.length; j++) {
      progresso('Baixando fotos (' + (j + 1) + '/' + fotos.length + ')…');
      var url = await fotoReduzida('fotos', fotos[j].caminho, 1100);
      if (url) recursos.fotos[fotos[j].id] = url;
    }
    for (var v = 0; v < dados.vitimas.length; v++) {
      if (dados.vitimas[v].foto_caminho) {
        var fv = await fotoReduzida('vitimas', dados.vitimas[v].foto_caminho, 700);
        if (fv) recursos.fotosVitimas[dados.vitimas[v].id] = fv;
      }
    }
    recursos.logo = await carregarLogo();
    progresso('Montando o documento…');
    return RP.montarDocumento(dados, recursos);
  }

  function gerarBlob(pdfMake, doc) {
    return new Promise(function (resolve, reject) {
      var paginas = 0;
      var rodape = doc.footer;
      doc.footer = function (pagina, total) { paginas = total; return rodape(pagina, total); };
      try {
        pdfMake.createPdf(doc).getBlob(function (blob) { resolve({ blob: blob, paginas: paginas }); });
      } catch (e) { reject(e); }
    });
  }

  async function sha256(blob) {
    try {
      var buf = await blob.arrayBuffer();
      var h = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(h)).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
    } catch (e) { return null; }
  }

  // Salva na pasta "app busca gbs" (ou em Downloads, só com o nome do arquivo) e avisa onde ficou.
  function baixarBlob(blob, nome) {
    var A = window.Arquivos;
    if (A && A.salvar) {
      return A.salvar(nome, blob).then(function (r) { UI.aviso(A.textoSalvo(r), 'ok', 9000); return r; });
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = nome; a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
    return Promise.resolve({ onde: 'downloads', nome: nome });
  }

  function nomeArquivo(op, quando) {
    var d = new Date(C.paraMs(quando) || Date.now());
    var cod = String(op.codigo || 'operacao').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    return 'Relatorio-final-' + cod + '-' + d.getFullYear() + dd(d.getMonth() + 1) + dd(d.getDate()) + '-' + dd(d.getHours()) + dd(d.getMinutes()) + '.pdf';
  }

  // Só o administrador exclui um relatório (o PDF sai do Storage pela limpeza diária; fica registrado no diário).
  async function excluirRelatorio(r, op, depois) {
    var ok = await UI.confirmar({
      titulo: 'Excluir este relatório?',
      texto: 'O PDF de ' + dataHora(r.gerado_em) + ' (gerado por ' + r.gerado_por_nome + ') deixa de estar disponível. A exclusão fica registrada no diário.',
      ok: 'Excluir relatório',
      perigo: true,
    });
    if (!ok) return;
    try {
      await C.rpc('excluir_relatorio', { p_relatorio: r.id });
      UI.aviso('Relatório excluído.', 'ok');
      if (depois) depois();
    } catch (e) {
      UI.aviso('Não foi possível excluir: ' + (e.message || e), 'erro', 8000);
    }
  }

  async function baixarSalvo(r, op) {
    try {
      var s = await C.cliente.storage.from('relatorios').createSignedUrl(r.caminho, 300);
      if (s.error) throw s.error;
      var resp = await fetch(s.data.signedUrl);
      if (!resp.ok) throw new Error('Arquivo indisponível.');
      baixarBlob(await resp.blob(), nomeSalvo(op, r));
    } catch (e) {
      UI.aviso('Não foi possível baixar o relatório: ' + (e.message || e), 'erro', 8000);
    }
  }

  /* ---------- tela do relatório --------------------------------------- */
  async function abrirRelatorio(op, opcoes) {
    if (!op) return;
    opcoes = opcoes || {};
    var selRes = UI.el('select', { classe: 'campo', id: 'rel-resultado' }, [UI.el('option', { value: '', texto: 'Ainda não definido' })].concat(RESULTADOS.map(function (r) {
      return UI.el('option', { value: r[0], texto: r[1] });
    })));
    var txtRes = UI.el('textarea', { classe: 'campo', id: 'rel-resultado-texto', rows: '3', maxlength: '4000', placeholder: 'Resumo do desfecho: onde, quando e em que condições; encaminhamentos.' });
    var infoRes = UI.el('p', { classe: 'muted', id: 'rel-resultado-info' });
    var btnRes = UI.el('button', { classe: 'btn', type: 'button', id: 'rel-resultado-salvar', texto: 'Salvar resultado' });
    var selFotos = UI.el('select', { classe: 'campo', id: 'rel-fotos' }, [
      UI.el('option', { value: 'todas', texto: 'Todas as fotos (padrão)' }),
      UI.el('option', { value: 'nenhuma', texto: 'Sem fotos' }),
    ]);
    var chkFundo = UI.el('input', { type: 'checkbox', id: 'rel-fundo', checked: true });
    var progresso = UI.el('p', { classe: 'rel-progresso', id: 'rel-progresso', role: 'status', hidden: true });
    var btnGerar = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-gerar', texto: 'Gerar PDF' });
    var listaSalvos = UI.el('ul', { classe: 'rel-salvos', id: 'rel-salvos' });
    var btnDiaHoje = UI.el('button', { classe: 'btn', type: 'button', id: 'rel-diario-hoje', texto: 'Relatório de hoje (PDF)', onclick: async function () {
      btnDiaHoje.disabled = true;
      try {
        var r = await gerarDiario(op, diaLocal(Date.now()), { reservar: false, salvar: false, baixar: true });
        if (r && r.blob) UI.aviso('Relatório de hoje (até agora) baixado. O do dia completo é guardado sozinho.', 'ok');
      } catch (e) { UI.aviso('Não foi possível gerar: ' + (e.message || e), 'erro', 8000); }
      btnDiaHoje.disabled = false;
    } });
    var erro = UI.el('p', { classe: 'erro-form', hidden: true });

    var fechar = UI.abrirModal(UI.el('div', { classe: 'modal-relatorio form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Relatório final' },
        [UI.dica('PDF com cadastro, pessoas e grupos, setores varridos, diário e resultado. Cada relatório gerado fica guardado; só o administrador pode excluir.')]),
      opcoes.aviso ? UI.el('p', { classe: 'rel-aviso', texto: opcoes.aviso }) : null,
      UI.el('div', { classe: 'form-colunas' }, [
        UI.secao('Resultado da operação', [
          UI.campo('Desfecho', selRes, { para: 'rel-resultado' }),
          UI.campo('Descrição', txtRes, { para: 'rel-resultado-texto' }),
          infoRes,
          UI.el('div', { classe: 'acoes-linha' }, [btnRes]),
        ], { dica: 'O resultado aparece na capa e no fim do relatório.' }),
        UI.secao('Gerar o PDF', [
          UI.campo('Fotos dos setores', selFotos, { para: 'rel-fotos' }),
          UI.el('label', { classe: 'linha-opcao rel-check', for: 'rel-fundo' }, [chkFundo, ' Mapa de fundo nos mapas']),
          progresso,
          erro,
          UI.el('div', { classe: 'acoes-linha' }, [btnGerar]),
        ]),
      ]),
      UI.secao('Relatórios já gerados', [listaSalvos, UI.el('div', { classe: 'acoes-linha' }, [btnDiaHoje])],
        { dica: 'O relatório diário de cada dia da operação é gerado e guardado sozinho pelo painel aberto (dias já terminados; o de hoje a partir das 23h50). "Relatório de hoje" baixa agora o do dia, com o que houve até este momento.' }),
      UI.rodape([
        opcoes.aoFechar ? null : UI.el('button', { classe: 'btn', type: 'button', texto: 'IPO (Diário)', title: 'Abrir o IPO (Diário): o IPO e o diário de cada dia', onclick: function () { abrirDiario(op); } }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'rel-fechar', texto: opcoes.textoFechar || 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]), { fecharNoFundo: false, tamanho: 'largo', aoFechar: function () { if (opcoes.aoFechar) opcoes.aoFechar(gerou); } });

    var gerou = false;
    selRes.value = op.resultado || '';
    txtRes.value = op.resultado_texto || '';
    function mostrarInfoRes() {
      infoRes.textContent = op.resultado_em ? 'Registrado por ' + (op.resultado_por_nome || '') + ' em ' + dataHora(op.resultado_em) + '.' : '';
      infoRes.hidden = !op.resultado_em;
    }
    mostrarInfoRes();

    async function carregarSalvos() {
      try {
        var r = await C.consultar(C.cliente.from('relatorios').select('*').eq('operacao_id', op.id).order('gerado_em', { ascending: false }));
        listaSalvos.innerHTML = '';
        if (!r || !r.length) { listaSalvos.appendChild(UI.el('li', { classe: 'muted', texto: 'Nenhum relatório gerado ainda.' })); return; }
        var ehAdmin = Boolean(P() && P().admin && P().admin());
        r.forEach(function (x) {
          var rot = x.tipo === 'diario' ? 'Diário de ' + String(x.referencia || '').split('-').reverse().join('/') : x.tipo === 'passagem' ? 'Passagem de comando' : 'Final';
          listaSalvos.appendChild(UI.el('li', null, [
            UI.el('span', { classe: 'selo selo-neutro rel-tipo', texto: rot }),
            UI.el('span', { texto: dataHora(x.gerado_em) + ' · ' + x.gerado_por_nome + (x.paginas ? ' · ' + x.paginas + ' pág.' : '') }),
            UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Baixar', onclick: function () { baixarSalvo(x, op); } }),
            ehAdmin ? UI.el('button', { classe: 'btn btn-pequeno btn-perigo', type: 'button', texto: 'Excluir', onclick: function () { excluirRelatorio(x, op, carregarSalvos); } }) : null,
          ]));
        });
      } catch (e) {
        listaSalvos.innerHTML = '';
        listaSalvos.appendChild(UI.el('li', { classe: 'muted', texto: 'Lista indisponível: ' + e.message }));
      }
    }
    carregarSalvos();

    btnRes.addEventListener('click', async function () {
      if (!selRes.value) { UI.aviso('Escolha o desfecho.', 'erro'); selRes.focus(); return; }
      btnRes.disabled = true;
      try {
        var r = await C.rpc('definir_resultado', { p_operacao: op.id, p_resultado: selRes.value, p_texto: txtRes.value });
        Object.assign(op, r);
        mostrarInfoRes();
        UI.aviso('Resultado registrado no diário.', 'ok');
      } catch (e) {
        UI.aviso(e.message, 'erro');
      } finally {
        btnRes.disabled = false;
      }
    });

    btnGerar.addEventListener('click', async function () {
      erro.hidden = true;
      // resultado preenchido e ainda não salvo: salva antes de gerar
      if (selRes.value && (selRes.value !== (op.resultado || '') || txtRes.value.trim() !== (op.resultado_texto || ''))) {
        try {
          Object.assign(op, await C.rpc('definir_resultado', { p_operacao: op.id, p_resultado: selRes.value, p_texto: txtRes.value }));
          mostrarInfoRes();
        } catch (e) { erro.textContent = e.message; erro.hidden = false; return; }
      }
      btnGerar.disabled = true;
      progresso.hidden = false;
      try {
        var r = await gerarFinal(op, { fotos: selFotos.value, fundo: chkFundo.checked }, function (t) { progresso.textContent = t; });
        gerou = true;
        progresso.textContent = 'Pronto: ' + (r.paginas ? r.paginas + ' página(s), ' : '') + Math.round(r.blob.size / 1024) + ' KB. O arquivo foi baixado e uma cópia foi guardada.';
        UI.aviso('Relatório final gerado.', 'ok');
        carregarSalvos();
      } catch (e) {
        progresso.hidden = true;
        erro.textContent = e.message || String(e);
        erro.hidden = false;
      } finally {
        btnGerar.disabled = false;
      }
    });
  }

  // Quantos relatórios FINAIS a operação já tem (para os avisos antes de encerrar/apagar).
  // Banco sem a migração 049 (sem a coluna tipo): conta todos, como antes.
  async function quantosRelatorios(opId) {
    try {
      var r = await C.cliente.from('relatorios').select('id', { count: 'exact', head: true }).eq('operacao_id', opId).eq('tipo', 'final');
      if (r.error) r = await C.cliente.from('relatorios').select('id', { count: 'exact', head: true }).eq('operacao_id', opId);
      return r.error ? null : r.count;
    } catch (e) { return null; }
  }

  /* ---------- relatório diário e da passagem de comando (migração 049) ---------- */
  function diaLocal(ms) { var d = new Date(ms); return d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate()); }
  function nomeArquivoTipo(op, prefixo, sufixo) {
    var cod = String(op.codigo || 'operacao').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    return prefixo + '-' + cod + '-' + sufixo + '.pdf';
  }
  // Gera o PDF, envia ao bucket e registra (tipo 'diario' ou 'passagem'). Devolve { blob, paginas, registro }.
  async function salvarDocumento(op, doc, tipo, referencia) {
    var pdfMake = await carregarPdfMake();
    var r = await gerarBlob(pdfMake, doc);
    var caminho = op.id + '/' + C.uuid() + '.pdf';
    var up = await C.cliente.storage.from('relatorios').upload(caminho, r.blob, { contentType: 'application/pdf', upsert: false });
    if (up.error) throw new Error('A cópia não foi guardada no servidor: ' + (up.error.message || up.error));
    r.registro = await C.rpc('registrar_documento', { p_operacao: op.id, p_caminho: caminho, p_paginas: r.paginas || null, p_bytes: r.blob.size,
      p_sha256: await sha256(r.blob), p_tipo: tipo, p_referencia: referencia });
    return r;
  }

  // Trilhas de cada dia (migração 083). Sem a função no banco: sem trilhas (o relatório avisa).
  function fusoDoAparelho() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { return null; } }
  async function trilhasDosDias(op, ini, fim) {
    try {
      return { lista: (await C.rpc('relatorio_trilhas_dias', { p_operacao: op.id, p_ini: ini, p_fim: fim, p_fuso: fusoDoAparelho() }, 60000)) || [] };
    } catch (e) {
      if (e.codigo === 'funcao_ausente') return { lista: [], aviso: 'As trilhas de cada dia precisam da migração 083_ipo_diario.sql no banco.' };
      throw e;
    }
  }
  // Dados de cada dia de um período ('AAAA-MM-DD' a 'AAAA-MM-DD'), separados dia a dia, e o mapa de cada dia
  // (satélite; os setores, as trilhas e os pontos do dia; até 31 dias).
  // opcoes.mapaAltura: altura do mapa (o IPO usa um mapa mais baixo).
  async function carregarDiasDoPeriodo(op, ini, fim, passo, opcoes) {
    opcoes = opcoes || {};
    var RP = window.RelatorioPDF;
    // opcoes.base: dados já buscados (o "Personalizar" busca uma vez e refaz a prévia a cada mudança sem ir ao servidor)
    var base = opcoes.base;
    if (!base) {
      passo('Buscando os dados da operação…');
      var dados0 = await C.rpc('relatorio_operacao', { p_operacao: op.id }, 60000);
      dados0.trilhasManuais = await trilhasDesenhadas(op.id);
      passo('Buscando as trilhas de cada dia…');
      base = { dados: dados0, tr: await trilhasDosDias(op, ini, fim), logo: await carregarLogo() };
    }
    if (opcoes.busca && !Object.prototype.hasOwnProperty.call(base.dados, 'busca')) {
      try { base.dados.busca = window.BuscaCenario ? await window.BuscaCenario.dadosRelatorio() : null; } catch (e) { base.dados.busca = null; }
    }
    var dados = JSON.parse(JSON.stringify(base.dados));
    var tr = { lista: JSON.parse(JSON.stringify(base.tr.lista || [])), aviso: base.tr.aviso };
    var dias = RP.separarDias(dados, tr.lista, RP.diasEntre(ini, fim));
    var recursos = { logo: base.logo, mapasDia: {} };
    // Mapas (satélite). O MAPA DO DIA é padrão em todo relatório: o que foi FEITO naquele dia — as trilhas (em trechos: a
    // linha não liga os lados de uma falha de GPS) e os pontos do dia —, com o zoom nelas, como o filtro do dia no painel.
    // Setores não entram (podem ter sido criados em outro dia; o que foi feito está nas trilhas). Só o que está a até 5 km do
    // local da operação entra no desenho e no zoom (quem estava longe da busca não estica o mapa nem risca até lá).
    // Um mapa para cada trilha do dia (uma por pessoa): sempre, salvo opcoes.mapas.trilhas === false (IPO de período sem a caixa)
    var querTrilhas = !(opcoes.mapas && opcoes.mapas.trilhas === false);
    recursos.mapasTrilhaDia = {};
    var RAIO_DIA_M = 5000;
    var op0 = dados.operacao || {};
    var baseOp = (dados.pontos || []).filter(function (p) { return p.categoria === 'BASE' && p.lat != null; })[0];
    var referencia = op0.local_lat != null ? [op0.local_lat, op0.local_lng] : baseOp ? [baseOp.lat, baseOp.lng] : null;
    // trechos só com o que está perto da referência (cortando onde sai do raio)
    function trechosPerto(segs, ref) {
      if (!ref) return segs;
      var out = [];
      segs.forEach(function (sg) {
        var atual = [];
        sg.forEach(function (pt) {
          if (distanciaM(ref, pt) <= RAIO_DIA_M) atual.push(pt);
          else { if (atual.length > 1) out.push(atual); atual = []; }
        });
        if (atual.length > 1) out.push(atual);
      });
      return out;
    }
    function referenciaDoDia(x) {
      if (referencia) return referencia;
      var todos = [].concat.apply([], x.trilhas.map(function (q) { return q.pontos; }));
      if (!todos.length) return null;
      var lat = todos.map(function (p) { return p[0]; }).sort(function (a, b) { return a - b; })[Math.floor(todos.length / 2)];
      var lng = todos.map(function (p) { return p[1]; }).sort(function (a, b) { return a - b; })[Math.floor(todos.length / 2)];
      return [lat, lng];   // sem local da operação nem base: a mediana das trilhas do dia
    }
    var totalMapas = dias.reduce(function (a, x) { return a + 1 + (querTrilhas ? x.trilhas.length : 0); }, 0);
    var tam = totalMapas > 60 ? [600, 340] : totalMapas > 25 ? [760, 430] : [900, 520];   // muitos mapas: cada um sai menor, o PDF não fica gigante
    var feitos = 0;
    if (!opcoes.semMapas && dias.length <= (opcoes.maxMapas || 31)) {
      for (var k = 0; k < dias.length; k++) {
        var x = dias[k];
        var rotuloDia = x.dia.split('-').reverse().slice(0, 2).join('/');
        var ref = referenciaDoDia(x);
        var trilhasDia = [];
        x.trilhas.forEach(function (q) { trechosPerto(q.segmentos || [q.pontos], ref).forEach(function (sg) { trilhasDia.push({ participante_id: q.id, tipo: q.tipo, pontos: sg }); }); });
        var pontosDia = x.pontos.filter(function (p) { return !ref || distanciaM(ref, [p.lat, p.lng]) <= RAIO_DIA_M; });
        var copia = Object.assign({}, dados, { setores: [], trilhas: trilhasDia, pontos: pontosDia, fotos: [], diario: x.diario, trilhasManuais: [] });
        if (!opcoes.semMapaDia && (trilhasDia.length || pontosDia.length)) {
          passo('Desenhando o mapa do dia ' + rotuloDia + ' (' + (++feitos) + '/' + totalMapas + ')…');
          var g = elementosMapa(copia, { fundo: true, longeM: RAIO_DIA_M });
          var enq = [];
          trilhasDia.forEach(function (t) { t.pontos.forEach(function (pt) { enq.push(pt); }); });
          pontosDia.forEach(function (p) { enq.push([p.lat, p.lng]); });
          if (enq.length) g.geral.enquadrar = enq;   // zoom no que foi feito no dia (já sem o que está longe)
          recursos.mapasDia[x.dia] = await desenharMapa(Object.assign({}, g.geral, { ajuste: 0.85 }, opcoes.mapaAltura ? { altura: opcoes.mapaAltura } : {}));
        }
        if (querTrilhas) {
          for (var n = 0; n < x.trilhas.length; n++) {
            var q = x.trilhas[n];
            var segsQ = trechosPerto(q.segmentos || [q.pontos], ref);
            if (!segsQ.length) continue;
            passo('Desenhando a trilha de ' + q.nome + ' em ' + rotuloDia + ' (' + (++feitos) + '/' + totalMapas + ')…');
            var gt = elementosMapa(Object.assign({}, copia, { trilhas: segsQ.map(function (sg) { return { participante_id: q.id, tipo: q.tipo, pontos: sg }; }), pontos: [], setores: [] }), { fundo: true });
            recursos.mapasTrilhaDia[x.dia + '|' + q.id] = await desenharMapa(Object.assign({}, gt.base, { largura: tam[0], altura: tam[1], enquadrar: [].concat.apply([], segsQ), ajuste: 0.85 }));
          }
        }
      }
    }
    // Sempre (IPO e Diário): mapa SÓ dos pontos de interesse do dia, com os
    // mesmos números da tabela, para saber onde está cada um (até 30 pontos por dia)
    recursos.mapasPontosDia = {};
    if (!opcoes.semMapas && !(opcoes.mapas && opcoes.mapas.pontos === false)) {
      for (var mp = 0; mp < dias.length; mp++) {
        var pts = dias[mp].pontos.slice(0, 30).filter(function (p) { return p.lat != null && p.lng != null; });
        if (!pts.length) continue;
        passo('Desenhando os pontos do dia ' + dias[mp].dia.split('-').reverse().slice(0, 2).join('/') + '…');
        var marc = dias[mp].pontos.slice(0, 30).map(function (p, i) { return p.lat != null && p.lng != null ? Object.assign({}, p, { icone: String(i + 1) }) : null; }).filter(Boolean);
        var enqP = pts.map(function (p) { return [p.lat, p.lng]; });
        // um ponto só (ou todos juntos): uma margem de ~250 m em volta, para o zoom não ir ao máximo
        var la = enqP.map(function (q) { return q[0]; }), ln = enqP.map(function (q) { return q[1]; });
        if (Math.max.apply(null, la) - Math.min.apply(null, la) < 0.004 && Math.max.apply(null, ln) - Math.min.apply(null, ln) < 0.004) {
          enqP.push([la[0] + 0.00225, ln[0] + 0.00225], [la[0] - 0.00225, ln[0] - 0.00225]);
        }
        recursos.mapasPontosDia[dias[mp].dia] = await desenharMapa({ largura: 900, altura: 460, enquadrar: enqP, ajuste: 0.75, pontos: marc, setores: [], trilhas: [], manuais: [], fundo: true });
      }
    }
    // opcional (IPO diário): um mapa de cada setor trabalhado no dia (até 30 por dia), com o setor em destaque e as trilhas do dia
    recursos.mapasSetorDia = {};
    if (!opcoes.semMapas && opcoes.mapas && opcoes.mapas.setores) {
      for (var sd = 0; sd < dias.length; sd++) {
        var xd = dias[sd], refS = referenciaDoDia(xd);
        if (!xd.setores.length) continue;
        var trS = [];
        xd.trilhas.forEach(function (q) { trechosPerto(q.segmentos || [q.pontos], refS).forEach(function (sg) { trS.push({ participante_id: q.id, tipo: q.tipo, pontos: sg }); }); });
        var baseS = elementosMapa(Object.assign({}, dados, { trilhas: trS, pontos: [], fotos: [], trilhasManuais: [] }), { fundo: true }).base;
        var lisS = xd.setores.slice(0, 30);
        for (var ss = 0; ss < lisS.length; ss++) {
          var st = lisS[ss].setor;
          passo('Desenhando o setor ' + st.nome + ' em ' + xd.dia.split('-').reverse().slice(0, 2).join('/') + ' (' + (ss + 1) + '/' + lisS.length + ')…');
          recursos.mapasSetorDia[xd.dia + '|' + st.id] = await desenharMapa(Object.assign({ largura: 900, altura: 520, enquadrar: pontosSetor(st), destaque: st.id }, baseS));
        }
      }
    }
    // fotos do dia (só o IPO pede): todas as do dia, pequenas
    if (opcoes.fotos) {
      recursos.fotosDia = {};
      for (var f = 0; f < dias.length; f++) {
        var lista = dias[f].fotos.filter(function (ft) { return ft.caminho; });
        var imgs = [];
        for (var h = 0; h < lista.length; h++) {
          passo('Baixando as fotos do dia ' + dias[f].dia.split('-').reverse().slice(0, 2).join('/') + ' (' + (h + 1) + '/' + lista.length + ')…');
          var url = await fotoReduzida('fotos', lista[h].caminho, 500);
          if (url) imgs.push({ imagem: url, legenda: lista[h].legenda || '', autor: lista[h].autor_nome || '', em: lista[h].capturada_em, lat: lista[h].lat, lng: lista[h].lng });
        }
        if (imgs.length) recursos.fotosDia[dias[f].dia] = { imagens: imgs, total: dias[f].fotos.length };
      }
    }
    return { dados: dados, dias: dias, recursos: recursos, aviso: tr.aviso, base: base };
  }
  function brDia(k) { return k.split('-').reverse().join('/'); }
  function textoPeriodo(ini, fim, modo, dias) {
    return modo === 'dia' ? (dias[0] && dias[0].numero ? dias[0].numero + 'º dia · ' : '') + brDia(ini)
      : modo === 'tudo' ? 'Do acionamento (' + brDia(ini) + ') até ' + brDia(fim) : 'De ' + brDia(ini) + ' a ' + brDia(fim);
  }
  // Relatório DIÁRIO (detalhado) de um dia, de um período ou de tudo até o momento, separado dia a dia. Devolve o documento.
  async function documentoDiario(op, ini, fim, modo, passo, mapas) {
    passo = passo || function () {};
    var c = await carregarDiasDoPeriodo(op, ini, fim, passo, { mapas: mapas });
    passo('Montando o documento…');
    var doc = window.RelatorioPDF.montarDiarioDias(c.dados, c.recursos, {
      dias: c.dias, subtitulo: textoPeriodo(ini, fim, modo, c.dias) + (c.aviso ? ' — ' + c.aviso : ''),
      titulo: 'Relatório diário ' + (ini === fim ? brDia(ini) : brDia(ini) + ' a ' + brDia(fim)) + ' — ' + op.codigo,
      marca: 'RELATÓRIO DIÁRIO ' + (ini === fim ? brDia(ini).slice(0, 5) : brDia(ini).slice(0, 5) + ' A ' + brDia(fim).slice(0, 5)),
    });
    return { doc: doc, aviso: c.aviso };
  }
  // Período escolhido: só baixa. Um dia já terminado e ainda não guardado: guarda também.
  async function gerarDiarioPeriodo(op, ini, fim, modo, opcoes, passo) {
    opcoes = opcoes || {};
    var r0 = await documentoDiario(op, ini, fim, modo, passo, opcoes.mapas);
    if (passo) passo('Gerando o PDF…');
    var r = ini === fim && opcoes.guardar ? await salvarDocumento(op, r0.doc, 'diario', ini) : await gerarBlob(await carregarPdfMake(), r0.doc);
    baixarBlob(r.blob, ini === fim ? nomeArquivoTipo(op, 'Relatorio-diario', ini.replace(/-/g, '')) : nomeArquivoTipo(op, 'Relatorio-diario', ini.replace(/-/g, '') + '-a-' + fim.replace(/-/g, '')));
    if (r0.aviso) UI.aviso(r0.aviso, 'erro', 9000);
    return r;
  }
  // IPO GERAL da operação (curto): o IPO inteiro, sem separar por dia (cabeçalho, local, vítima, procedimentos, recursos, efetivo,
  // desdobramentos, órgãos), o mapa da operação, militares, trilhas e pontos de interesse. Do acionamento até agora (ou o encerramento).
  // mapas.trilhas: um mapa de cada trilha (a operação toda); mapas.pontos: o mapa dos pontos de interesse. Só baixa.
  // Partes do Final detalhado no IPO (Personalizar): fotos das fichas das vítimas e, para "Setores um a um", o mapa de cada setor
  async function recursosDetalhados(c, S, passo) {
    if (!S) return;
    if (S.fichasVitimas) {
      c.recursos.fotosVitimas = c.recursos.fotosVitimas || {};
      var vs = c.dados.vitimas || [];
      for (var v = 0; v < vs.length; v++) {
        if (!vs[v].foto_caminho || c.recursos.fotosVitimas[vs[v].id]) continue;
        passo('Baixando a foto de ' + vs[v].nome + '…');
        var fv = await fotoReduzida('vitimas', vs[v].foto_caminho, 700);
        if (fv) c.recursos.fotosVitimas[vs[v].id] = fv;
      }
    }
    if (S.setoresDetalhe && !c.recursos.mapasSetorGeral && (c.dados.setores || []).length) {
      c.recursos.mapasSetorGeral = {};
      var baseS = elementosMapa(c.dados, { fundo: true }).base;
      var lisS = c.dados.setores.slice(0, 30);
      for (var m = 0; m < lisS.length; m++) {
        passo('Desenhando o mapa do setor ' + lisS[m].nome + ' (' + (m + 1) + '/' + lisS.length + ')…');
        c.recursos.mapasSetorGeral[lisS[m].id] = await desenharMapa(Object.assign({ largura: 900, altura: 520, enquadrar: pontosSetor(lisS[m]), destaque: lisS[m].id }, baseS));
      }
    }
  }
  // extra (Personalizar): { secoes, edicoes, observacoes, base, previa } — com secoes, os mapas e as fotos seguem as seções;
  // previa = só monta o documento (mapas e fotos como caixas) e devolve { doc, base }, sem PDF.
  async function gerarIpoGeral(op, ini, fim, passo, mapas, extra) {
    passo = passo || function () {};
    extra = extra || {};
    mapas = mapas || {};
    var S = extra.secoes || null;
    if (S) mapas = { trilhas: S.mapasTrilha, pontos: S.mapaPontos, setores: S.mapasSetor };
    var c = await carregarDiasDoPeriodo(op, ini, fim, passo, { semMapas: true, base: extra.base, busca: Boolean(S && S.probabilidades) });
    var RP = window.RelatorioPDF;
    var recursos = c.recursos;
    var RAIO_M = 5000;
    var op0 = c.dados.operacao || {};
    var baseOp = (c.dados.pontos || []).filter(function (p) { return p.categoria === 'BASE' && p.lat != null; })[0];
    var ref = op0.local_lat != null ? [op0.local_lat, op0.local_lng] : baseOp ? [baseOp.lat, baseOp.lng] : null;
    function perto(segs) {
      if (!ref) return segs;
      var out = [];
      segs.forEach(function (sg) {
        var atual = [];
        sg.forEach(function (pt) {
          if (distanciaM(ref, pt) <= RAIO_M) atual.push(pt);
          else { if (atual.length > 1) out.push(atual); atual = []; }
        });
        if (atual.length > 1) out.push(atual);
      });
      return out;
    }
    // trechos de cada pessoa e pontos da operação toda
    var pessoas = {}, ordem = [], pontos = [], vistos = {};
    c.dias.forEach(function (x) {
      x.pessoas.forEach(function (q) {
        var a = pessoas[q.id] || (pessoas[q.id] = { id: q.id, nome: q.nome, tipo: q.tipo, segs: [] });
        if (ordem.indexOf(a) === -1) ordem.push(a);
        (q.segmentos || []).forEach(function (sg) { a.segs.push(sg); });
      });
      x.pontos.forEach(function (q) { var k = q.id != null ? q.id : q.criado_em + q.titulo; if (!vistos[k]) { vistos[k] = true; pontos.push(q); } });
    });
    pontos.sort(function (a, b) { return String(a.criado_em).localeCompare(String(b.criado_em)); });
    var pontosPerto = pontos.filter(function (p) { return p.lat != null && p.lng != null && (!ref || distanciaM(ref, [p.lat, p.lng]) <= RAIO_M); });
    var trilhasTodas = [];
    ordem.forEach(function (q) { perto(q.segs).forEach(function (sg) { trilhasTodas.push({ participante_id: q.id, tipo: q.tipo, pontos: sg }); }); });
    // mapa da operação (sempre, salvo se desligado no Personalizar): as trilhas e os pontos, com o zoom no que foi feito
    if ((!S || S.mapaGeral !== false) && (trilhasTodas.length || pontosPerto.length)) {
      passo('Desenhando o mapa da operação…');
      var copia = Object.assign({}, c.dados, { setores: [], trilhas: trilhasTodas, pontos: pontosPerto, fotos: [], trilhasManuais: [] });
      var g = elementosMapa(copia, { fundo: true, longeM: RAIO_M });
      var enq = [];
      trilhasTodas.forEach(function (t) { t.pontos.forEach(function (pt) { enq.push(pt); }); });
      pontosPerto.forEach(function (p) { enq.push([p.lat, p.lng]); });
      if (enq.length) g.geral.enquadrar = enq;
      recursos.mapaGeral = await desenharMapa(Object.assign({}, g.geral, { ajuste: 0.85, altura: 620 }));
    }
    // opcional: um mapa de cada trilha (a operação toda)
    if (mapas.trilhas) {
      recursos.mapasTrilhaGeral = {};
      var comTrilha = ordem.filter(function (q) { return perto(q.segs).length; });
      var tam = comTrilha.length > 25 ? [600, 340] : [900, 520];
      for (var n = 0; n < comTrilha.length; n++) {
        var q = comTrilha[n], segsQ = perto(q.segs);
        passo('Desenhando a trilha de ' + q.nome + ' (' + (n + 1) + '/' + comTrilha.length + ')…');
        var gt = elementosMapa(Object.assign({}, copia0(), { trilhas: segsQ.map(function (sg) { return { participante_id: q.id, tipo: q.tipo, pontos: sg }; }), pontos: [], setores: [] }), { fundo: true });
        recursos.mapasTrilhaGeral[q.id] = await desenharMapa(Object.assign({}, gt.base, { largura: tam[0], altura: tam[1], enquadrar: [].concat.apply([], segsQ), ajuste: 0.85 }));
      }
    }
    function copia0() { return Object.assign({}, c.dados, { fotos: [], trilhasManuais: [] }); }
    // opcional: mapa dos pontos de interesse, numerados como na tabela (até 30)
    if (mapas.pontos) {
      var pts = pontos.slice(0, 30).filter(function (p) { return p.lat != null && p.lng != null; });
      if (pts.length) {
        passo('Desenhando os pontos de interesse…');
        var marc = pontos.slice(0, 30).map(function (p, i) { return p.lat != null && p.lng != null ? Object.assign({}, p, { icone: String(i + 1) }) : null; }).filter(Boolean);
        var enqP = pts.map(function (p) { return [p.lat, p.lng]; });
        var la = enqP.map(function (q) { return q[0]; }), ln = enqP.map(function (q) { return q[1]; });
        if (Math.max.apply(null, la) - Math.min.apply(null, la) < 0.004 && Math.max.apply(null, ln) - Math.min.apply(null, ln) < 0.004) {
          enqP.push([la[0] + 0.00225, ln[0] + 0.00225], [la[0] - 0.00225, ln[0] - 0.00225]);
        }
        recursos.mapaPontosGeral = await desenharMapa({ largura: 900, altura: 460, enquadrar: enqP, ajuste: 0.75, pontos: marc, setores: [], trilhas: [], manuais: [], fundo: true });
      }
    }
    // opcional: um mapa de cada setor (até 30), com o setor em destaque
    if (mapas.setores && c.dados.setores && c.dados.setores.length) {
      recursos.mapasSetorGeral = {};
      var baseS = elementosMapa(c.dados, { fundo: true }).base;
      var lisS = c.dados.setores.slice(0, 30);
      for (var m = 0; m < lisS.length; m++) {
        passo('Desenhando o mapa do setor ' + lisS[m].nome + ' (' + (m + 1) + '/' + lisS.length + ')…');
        recursos.mapasSetorGeral[lisS[m].id] = await desenharMapa(Object.assign({ largura: 900, altura: 520, enquadrar: pontosSetor(lisS[m]), destaque: lisS[m].id }, baseS));
      }
    }
    // todas as fotos da operação (pequenas: saem 3 por linha), em ordem de quando foram tiradas
    recursos.fotos = {};
    var listaFotos = (c.dados.fotos || []).filter(function (f) { return f.caminho; })
      .sort(function (a, b) { return String(a.capturada_em || '').localeCompare(String(b.capturada_em || '')); });
    c.dados.fotos = listaFotos;
    for (var fi = 0; fi < (S && S.fotos === false ? 0 : listaFotos.length); fi++) {
      passo('Baixando as fotos (' + (fi + 1) + '/' + listaFotos.length + ')…');
      var urlF = await fotoReduzida('fotos', listaFotos[fi].caminho, 600);
      if (urlF) recursos.fotos[listaFotos[fi].id] = urlF;
    }
    await recursosDetalhados(c, S, passo);
    passo('Montando o documento…');
    var doc = RP.montarIpoGeral(c.dados, recursos, {
      dias: c.dias, subtitulo: 'Do acionamento (' + brDia(ini) + ') até ' + brDia(fim),
      titulo: 'IPO geral — ' + op.codigo, marca: 'IPO GERAL', secoes: S, observacoes: extra.observacoes,
    });
    if (window.RelatorioPrevia) window.RelatorioPrevia.aplicarEdicoes(doc.content, extra.edicoes || {});
    if (extra.previa) return { doc: doc, base: c.base };
    passo('Gerando o PDF…');
    var r = await gerarBlob(await carregarPdfMake(), doc);
    baixarBlob(r.blob, nomeArquivoTipo(op, 'IPO-geral', fim.replace(/-/g, '')));
    if (c.aviso) UI.aviso(c.aviso, 'erro', 9000);
    return r;
  }

  // Relatório IPO (curto): o IPO de cada dia no modelo do informe + militares (graduação e QRA), setores varridos, trilhas e
  // pontos do dia. Só baixa (o IPO se preenche e se corrige ao longo do dia; o texto do WhatsApp sai do IPO (Diário)).
  // extra: como no IPO geral ({ secoes, edicoes, observacoes, base, previa })
  async function gerarIpoRelatorio(op, ini, fim, modo, passo, mapas, extra) {
    passo = passo || function () {};
    extra = extra || {};
    var S = extra.secoes || null;
    if (S) mapas = { trilhas: Boolean(S.mapasTrilha), pontos: Boolean(S.mapaPontos), setores: Boolean(S.mapasSetor) };
    var c = await carregarDiasDoPeriodo(op, ini, fim, passo, { mapaAltura: 620, maxMapas: 10, mapas: mapas, fotos: !S || S.fotos !== false, semMapaDia: Boolean(S && S.mapaGeral === false), base: extra.base, busca: Boolean(S && S.probabilidades) });
    await recursosDetalhados(c, S, passo);
    passo('Montando o documento…');
    var doc = window.RelatorioPDF.montarIpo(c.dados, c.recursos, {
      dias: c.dias, subtitulo: textoPeriodo(ini, fim, modo, c.dias) + (modo === 'dia' ? ' · acumulado até o dia' : ''), acumulado: modo === 'dia',
      titulo: 'IPO diário ' + (ini === fim ? brDia(ini) : brDia(ini) + ' a ' + brDia(fim)) + ' — ' + op.codigo,
      marca: 'IPO DIÁRIO ' + (ini === fim ? brDia(ini).slice(0, 5) : brDia(ini).slice(0, 5) + ' A ' + brDia(fim).slice(0, 5)),
      secoes: S, observacoes: extra.observacoes,
    });
    if (window.RelatorioPrevia) window.RelatorioPrevia.aplicarEdicoes(doc.content, extra.edicoes || {});
    if (extra.previa) return { doc: doc, base: c.base };
    passo('Gerando o PDF…');
    var r = await gerarBlob(await carregarPdfMake(), doc);
    baixarBlob(r.blob, nomeArquivoTipo(op, 'IPO-diario', ini === fim ? ini.replace(/-/g, '') : ini.replace(/-/g, '') + '-a-' + fim.replace(/-/g, '')));
    if (c.aviso) UI.aviso(c.aviso, 'erro', 9000);
    return r;
  }

  // ---------- Personalizar o IPO (diário ou geral): escolher o que entra e ver a prévia ao lado ----------
  // conf: { ini, fim, modo, mapas } (o que está escolhido no cartão). A escolha fica guardada no aparelho por operação:
  // seções e observações por tipo; as edições do texto, por tipo e período (o texto muda de um período para outro).
  function abrirPersonalizarIpo(op, tipo, conf) {
    var RP = window.RelatorioPDF, PV = window.RelatorioPrevia;
    if (!RP || !RP.SECOES_IPO || !PV) { UI.aviso('A prévia não está disponível nesta versão.', 'erro'); return; }
    var geral = tipo === 'ipogeral';
    var chaveConf = 'gbs-rel-perso-' + op.id + '-' + tipo;
    var chaveEd = chaveConf + '-' + conf.ini + '-' + conf.fim;
    function padrao() {
      var s = {};
      RP.SECOES_IPO.forEach(function (x) { s[x.id] = x.padrao; });
      var m = conf.mapas || {};
      s.mapasTrilha = Boolean(m.trilhas); s.mapaPontos = Boolean(m.pontos); s.mapasSetor = Boolean(m.setores);
      return s;
    }
    var guardado = C.local.ler(chaveConf, null) || {};
    var secoes = Object.assign(padrao(), guardado.secoes || {});
    var observacoes = guardado.observacoes || '';
    var edicoes = C.local.ler(chaveEd, null) || {};
    function guardar() {
      C.local.gravar(chaveConf, { secoes: secoes, observacoes: observacoes });
      C.local.gravar(chaveEd, edicoes);
    }
    var base = null, ocupado = false, deNovo = false;

    var caixas = {};
    function caixaSecao(x) {
      var cb = UI.el('input', { type: 'checkbox', id: 'pz-' + x.id, checked: secoes[x.id] ? true : null });
      caixas[x.id] = cb;
      cb.addEventListener('change', function () { secoes[x.id] = cb.checked; caixaObs.hidden = !secoes.observacoes; guardar(); agendar(); });
      return UI.el('label', { classe: 'pz-secao' + (x.mapa ? ' pz-secao-mapa' : ''), for: 'pz-' + x.id }, [cb, UI.el('span', { texto: x.rotulo })]);
    }
    var listaSec = UI.el('div', { classe: 'pz-secoes' }, RP.SECOES_IPO.filter(function (x) { return !x.grupo; }).map(caixaSecao));
    var listaDet = UI.el('div', { classe: 'pz-secoes' }, RP.SECOES_IPO.filter(function (x) { return x.grupo === 'detalhado'; }).map(caixaSecao));
    var obs = UI.el('textarea', { classe: 'campo', id: 'pz-observacoes-texto', rows: '4', maxlength: '4000', placeholder: 'Escreva aqui o que deve sair no fim do relatório…' });
    obs.value = observacoes;
    var timerObs = null;
    obs.addEventListener('input', function () { observacoes = obs.value; guardar(); clearTimeout(timerObs); timerObs = setTimeout(agendar, 500); });
    var caixaObs = UI.el('div', { classe: 'pz-obs', hidden: !secoes.observacoes }, [UI.el('label', { classe: 'rotulo', for: 'pz-observacoes-texto', texto: 'Texto das observações' }), obs]);
    var infoEd = UI.el('p', { classe: 'pz-info-ed muted' });
    var btnDesfazer = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Desfazer as edições do texto', onclick: function () { edicoes = {}; guardar(); agendar(); } });
    function atualizarInfoEd() {
      var n = Object.keys(edicoes).length;
      infoEd.textContent = n ? n + (n > 1 ? ' textos editados na prévia.' : ' texto editado na prévia.') : 'Toque num texto da prévia para mudar o que está escrito.';
      btnDesfazer.hidden = !n;
    }
    var btnPadrao = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Voltar ao padrão', onclick: function () {
      secoes = padrao();
      Object.keys(caixas).forEach(function (k) { caixas[k].checked = Boolean(secoes[k]); });
      caixaObs.hidden = !secoes.observacoes;
      guardar(); agendar();
    } });

    var estado = UI.el('p', { classe: 'pz-estado', role: 'status', texto: 'Carregando os dados da operação…' });
    var previa = UI.el('div', { classe: 'pz-previa-folhas' });
    var areaPrevia = UI.el('div', { classe: 'pz-previa' }, [estado, previa]);
    var btnGerar = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'pz-gerar', texto: 'Gerar PDF' });
    var periodo = geral ? 'Do acionamento (' + brDia(conf.ini) + ') até ' + brDia(conf.fim) : textoPeriodo(conf.ini, conf.fim, conf.modo, [{}]).replace(/^\s*·\s*/, '');

    function gerador(extra, passo) {
      return geral ? gerarIpoGeral(op, conf.ini, conf.fim, passo, null, extra) : gerarIpoRelatorio(op, conf.ini, conf.fim, conf.modo, passo, null, extra);
    }
    async function montar() {
      if (ocupado) { deNovo = true; return; }
      ocupado = true;
      var rolagem = areaPrevia.scrollTop;
      PREVIA = { ultimo: '' };
      try {
        var r = await gerador({ secoes: secoes, edicoes: edicoes, observacoes: observacoes, base: base, previa: true }, function (t) { if (PREVIA) PREVIA.ultimo = t; if (!base) estado.textContent = t; });
        base = r.base;
        PREVIA = null;
        var info = PV.renderizar(previa, r.doc, { aoEditar: function (chave, texto) { edicoes[chave] = texto; guardar(); agendar(); } });
        estado.textContent = 'Prévia · ' + info.paginas + (info.paginas > 1 ? ' páginas' : ' página') + ' (aproximado) · mapas e fotos aparecem como caixas e são desenhados ao gerar.';
        areaPrevia.scrollTop = rolagem;
        atualizarInfoEd();
      } catch (e) {
        estado.textContent = 'Não foi possível montar a prévia: ' + (e.message || e);
      } finally {
        PREVIA = null;
        ocupado = false;
        if (deNovo) { deNovo = false; montar(); }
      }
    }
    var timer = null;
    function agendar() { clearTimeout(timer); timer = setTimeout(montar, 150); }
    btnGerar.addEventListener('click', async function () {
      if (ocupado) { UI.aviso('Espere a prévia terminar.', 'erro', 4000); return; }
      btnGerar.disabled = true;
      btnGerar.textContent = 'Gerando…';
      try {
        await gerador({ secoes: secoes, edicoes: edicoes, observacoes: observacoes, base: base }, function (t) { estado.textContent = t; });
        estado.textContent = 'PDF gerado.';
        UI.aviso((geral ? 'IPO geral' : 'IPO diário') + ' personalizado gerado.', 'ok');
      } catch (e) {
        estado.textContent = 'Não foi possível gerar: ' + (e.message || e);
        UI.aviso('Não foi possível gerar: ' + (e.message || e), 'erro', 8000);
      } finally {
        btnGerar.disabled = false;
        btnGerar.textContent = 'Gerar PDF';
      }
    });

    UI.abrirModal(UI.el('div', { classe: 'pz' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Personalizar · ' + (geral ? 'IPO geral' : 'IPO diário') },
        [UI.dica('Marque o que entra no relatório e acompanhe na prévia ao lado. Toque num texto da prévia para escrever outra coisa. A escolha fica guardada neste aparelho para esta operação.')]),
      UI.el('div', { classe: 'pz-corpo' }, [
        UI.el('aside', { classe: 'pz-lado' }, [
          UI.el('p', { classe: 'pz-periodo muted', texto: periodo }),
          UI.el('h3', { classe: 'pz-titulo', texto: 'O que entra no relatório' }),
          listaSec, caixaObs,
          UI.el('h3', { classe: 'pz-titulo', texto: 'Do relatório Final detalhado' }),
          UI.el('p', { classe: 'muted pz-nota-det', texto: geral ? 'Partes da operação inteira, em página própria.' : 'Partes da operação inteira; saem depois dos dias.' }),
          listaDet,
          UI.el('div', { classe: 'pz-acoes-lado' }, [btnPadrao, btnDesfazer]),
          infoEd,
        ]),
        areaPrevia,
      ]),
      UI.rodape([btnGerar]),
    ]), { tamanho: 'largo', empilhar: true });
    atualizarInfoEd();
    montar();
  }

  // Relatório diário de um dia ('AAAA-MM-DD'): o diário detalhado daquele dia (o mesmo formato do relatório por período).
  // reservar: pede a vez ao banco (dois painéis abertos não geram o mesmo dia). baixar: também baixa o PDF.
  async function gerarDiario(op, dia, opcoes) {
    opcoes = opcoes || {};
    if (opcoes.reservar !== false) {
      var vez = await C.rpc('relatorio_diario_reservar', { p_operacao: op.id, p_dia: dia });
      if (!vez || !vez.ok) return { pulado: vez ? vez.motivo : 'sem_resposta' };
    }
    var doc = (await documentoDiario(op, dia, dia, 'dia')).doc;
    // salvar = false: só baixa (ex.: o de hoje antes de o dia terminar; o do dia completo é guardado sozinho)
    var r = opcoes.salvar === false ? await gerarBlob(await carregarPdfMake(), doc) : await salvarDocumento(op, doc, 'diario', dia);
    if (opcoes.baixar) baixarBlob(r.blob, nomeArquivoTipo(op, 'Relatorio-diario', dia.replace(/-/g, '')));
    return r;
  }



  /* ---------- relatórios feitos à mão: diário, comando e final ---------------- */
  // Comandos: cada passagem aceita encerra um comando e começa o seguinte. O 1º começa no acionamento e o último
  // segue em andamento (fim = null). O relatório de um comando guarda a situação do fim dele (briefing passado).
  function linhasBriefing(pas) {
    if (!pas || !pas.resumo || !window.Briefing) return null;
    return window.Briefing.textoPuro(pas.resumo).split('\n').slice(1).map(function (l) {
      var i = l.indexOf(': ');
      return i > 0 ? [l.slice(0, i).charAt(0) + l.slice(1, i).toLowerCase(), l.slice(i + 2)] : ['', l];
    });
  }
  // Passagens que de fato passaram o comando (aceitas ou assumidas), na ordem em que aconteceram.
  async function listarPassagensAceitas(op) {
    return (await C.consultar(C.cliente.from('passagens_comando')
      .select('id,tipo,de_nome,para_nome,estado,criada_em,respondida_em,nota,motivo,resposta_nota,resumo')
      .eq('operacao_id', op.id).in('estado', ['aceita', 'assumida']).order('respondida_em', { ascending: true }))) || [];
  }
  async function listarComandos(op) {
    var pas = await listarPassagensAceitas(op);
    var inicio = C.paraMs(op.acionado_em || op.criada_em) || Date.now();
    var cmds = [];
    for (var k = 0; k <= pas.length; k++) {
      cmds.push({
        rotulo: 'Comando ' + (k + 1),
        ini: k === 0 ? inicio : C.paraMs(pas[k - 1].respondida_em),
        fim: k < pas.length ? C.paraMs(pas[k].respondida_em) : null,
        ref: k === 0 ? 'inicio' : pas[k - 1].id,
        comandante: k === 0 ? (pas[0] ? pas[0].de_nome : op.comando_nome) : pas[k - 1].para_nome,
        passadoA: k < pas.length ? pas[k].para_nome : null,
        passagem: k < pas.length ? pas[k] : null,   // a passagem que encerrou este comando (o briefing entregue)
        fechamento: k < pas.length ? linhasBriefing(pas[k]) : null,
      });
    }
    return cmds;
  }
  async function listarSalvos(op, tipo) {
    return (await C.consultar(C.cliente.from('relatorios').select('id,tipo,caminho,gerado_em,gerado_por_nome,referencia,paginas')
      .eq('operacao_id', op.id).eq('tipo', tipo).order('gerado_em', { ascending: false }))) || [];
  }
  // Nome do PDF guardado, com o tipo no nome (Relatorio-diario-…, -passagem-, -comando-, -final-)
  function quandoArquivo(ms) {
    var d = new Date(C.paraMs(ms) || ms || Date.now());
    return d.getFullYear() + dd(d.getMonth() + 1) + dd(d.getDate()) + '-' + dd(d.getHours()) + dd(d.getMinutes());
  }
  function nomeSalvo(op, r) {
    if (r.tipo === 'diario') return nomeArquivoTipo(op, 'Relatorio-diario', String(r.referencia || '').replace(/-/g, ''));
    if (r.tipo === 'passagem') return nomeArquivoTipo(op, 'Relatorio-passagem', quandoArquivo(r.gerado_em));
    if (r.tipo === 'comando') return nomeArquivoTipo(op, 'Relatorio-comando', quandoArquivo(r.gerado_em));
    if (r.tipo === 'imprensa') return nomeArquivoTipo(op, 'Relatorio-imprensa', quandoArquivo(r.gerado_em));
    if (r.tipo === 'resumido') return nomeArquivoTipo(op, 'Relatorio-final', quandoArquivo(r.gerado_em));
    return nomeArquivo(op, r.gerado_em);
  }
  async function dadosDoPeriodo(op) {
    var dados = await C.rpc('relatorio_operacao', { p_operacao: op.id }, 60000);
    dados.trilhasManuais = await trilhasDesenhadas(op.id);
    var g = elementosMapa(dados, { fundo: true });
    return { dados: dados, recursos: { mapaGeral: await desenharMapa(g.geral), mapaNota: g.nota, logo: await carregarLogo() } };
  }
  // Todos os comandos: a operação inteira, com cada comandante e o período dele. Só baixa (muda até o fim).
  async function gerarComandoGeral(op, comandos) {
    var p = await dadosDoPeriodo(op);
    var doc = window.RelatorioPDF.montarComandoGeral(p.dados, p.recursos, comandos);
    var r = await gerarBlob(await carregarPdfMake(), doc);
    baixarBlob(r.blob, nomeArquivoTipo(op, 'Relatorio-comandos', quandoArquivo(Date.now())));
    return r;
  }
  // Comando já encerrado: guarda e baixa. Em andamento: só baixa (o guardado ficaria desatualizado).
  async function gerarComando(op, cmd) {
    var p = await dadosDoPeriodo(op);
    var doc = window.RelatorioPDF.montarComando(p.dados, p.recursos, cmd);
    var r = cmd.fim ? await salvarDocumento(op, doc, 'comando', cmd.ref) : await gerarBlob(await carregarPdfMake(), doc);
    baixarBlob(r.blob, nomeArquivoTipo(op, 'Relatorio-comando', cmd.rotulo.replace(/\s+/g, '-')));
    return r;
  }

  // Rótulos e selos dos tipos de relatório (cada item mostra o tipo, para identificar de relance)
  var ICONE_TIPO = { ipogeral: '📋', ipo: '🗓️', diario: '📓', comando: '🎖️', resumido: '🏁', final: '📚', imprensa: '📰', passagem: '🤝' };
  var FRASE_TIPO = { ipogeral: 'A operação inteira, sem separar por dia', ipo: 'Um dia, um período ou tudo, dia a dia', diario: 'Detalhado, dia a dia', comando: 'O que aconteceu sob cada comandante',
    resumido: 'Fechamento direto ao ponto', final: 'Tudo da operação em detalhe', imprensa: 'Sem nomes, para divulgar' };
  var TIPO_ROTULO = { ipogeral: 'IPO geral', ipo: 'IPO diário', diario: 'Diário', passagem: 'Passagem', comando: 'Comando', resumido: 'Final', final: 'Final detalhado', imprensa: 'Imprensa' };
  var TITULO_TIPO = { ipogeral: 'IPO geral', ipo: 'IPO diário', diario: 'Relatórios diários guardados', passagem: 'Relatórios de passagem de comando', comando: 'Relatórios de comando', resumido: 'Relatórios finais', final: 'Relatórios finais detalhados', imprensa: 'Relatórios para imprensa' };
  var DICA_TIPO = {
    ipogeral: 'O IPO da operação inteira, curto, sem separar por dia: o informe completo (local, vítima, procedimentos, recursos empregados, efetivo, desdobramentos, órgãos), o mapa da operação, os participantes (todos, com a hora em que entraram), as trilhas, os pontos de interesse e as fotos. Opcional: um mapa de cada trilha e o mapa dos pontos. Só baixa.',
    ipo: 'O IPO curto: o informe do dia (local, vítima, procedimentos, recursos, efetivo, desdobramentos, órgãos de apoio e situação) e, embaixo, os militares (só graduação e QRA), os setores varridos, as trilhas feitas (com o mapa) e os pontos de interesse do dia. De um dia, de um período ou de tudo até o momento.',
    diario: 'O relatório diário, detalhado: de um dia, de um período (de… até…) ou de tudo até o momento, separado dia a dia. Cada dia traz o IPO do dia, as pessoas em campo com horários e quilômetros, o mapa com as trilhas do dia, os setores trabalhados, os encontros, o diário completo e os pontos daquele dia. O de um dia já terminado fica guardado.',
    passagem: 'O documento do briefing entregue em cada passagem: quem passou, quem recebeu e a situação naquele momento.',
    comando: 'Escolha o comando (o que aconteceu sob um comandante, do início dele até a passagem, com o briefing entregue) ou "Todos os comandos" (a operação inteira, com cada comandante e período). O de um comando encerrado fica guardado. Todos trazem o IPO.',
    resumido: 'O relatório final da operação, direto ao ponto: situação e desfecho, números, mapa geral (setores, trilhas das pessoas e fotos, na área da operação), setores, pessoas, algumas fotos e o IPO completo.',
    final: 'Tudo da operação em detalhe: IPO, pessoas, setores um a um (com mapa), pontos, diário completo, desfecho e todas as fotos. Só o administrador pode excluir.',
    imprensa: 'Versão para divulgação: resumo, como aconteceu, buscas realizadas e meios, estratégia e próximos passos, forças envolvidas (equipe, voluntários e órgãos de apoio) e recursos empregados, com os números do esforço. O texto de "como aconteceu" e de "estratégia" você escreve no IPO (Dados da ocorrência › Para a imprensa); em branco, sai um texto padrão. Sem nomes, documentos, fotos, trilhas ou posições.',
  };
  function rotuloDesfecho(chave) {
    var r = RESULTADOS.filter(function (x) { return x[0] === chave; })[0];
    return r ? r[1] : chave;
  }
  // Uma linha da lista: selo do tipo e título em cima, data embaixo, ações à direita
  function itemRelatorio(tipo, titulo, meta, acoes, extra) {
    return UI.el('li', { classe: 'rel-item' }, [
      UI.el('div', { classe: 'rel-item-texto' }, [
        UI.el('div', { classe: 'rel-linha-titulo' }, [
          UI.el('span', { classe: 'selo selo-neutro rel-tipo', texto: TIPO_ROTULO[tipo] }),
          UI.el('strong', { texto: titulo }),
          extra || null,
        ]),
        meta ? UI.el('small', { classe: 'muted', texto: meta }) : null,
      ]),
      UI.el('div', { classe: 'rel-item-acoes' }, acoes),
    ]);
  }
  function listaRelatorios(itens) { return UI.el('ul', { classe: 'rel-itens' }, itens); }
  function semRelatorios(texto) { return UI.el('p', { classe: 'muted rel-vazio', texto: texto }); }
  function quemQuando(x) {
    return 'Guardado em ' + dataHora(x.gerado_em) + (x.gerado_por_nome ? ' por ' + x.gerado_por_nome : '') + (x.paginas ? ' · ' + x.paginas + ' pág.' : '');
  }

  // Relatório final: tudo da operação (cadastro, pessoas, setores, diário, desfecho e fotos).
  // Baixa o PDF e guarda uma cópia no servidor. passo(texto) mostra o andamento. Devolve o resultado.
  async function gerarFinal(op, opcoes, passo) {
    passo('Carregando o gerador de PDF…');
    var pdfMake = await carregarPdfMake();
    passo('Buscando os dados da operação…');
    var dados = await C.rpc('relatorio_operacao', { p_operacao: op.id }, 60000);
    // probabilidades de busca (cenários aprovados, buscas registradas): se falhar, o relatório sai sem a seção
    try { dados.busca = window.BuscaCenario ? await window.BuscaCenario.dadosRelatorio() : null; } catch (e) { dados.busca = null; }
    dados.trilhasManuais = await trilhasDesenhadas(op.id);
    var doc = await prepararDocumento(dados, { fotos: opcoes.fotos, fundo: opcoes.fundo }, passo);
    passo('Gerando o PDF…');
    var r = await gerarBlob(pdfMake, doc);
    baixarBlob(r.blob, nomeArquivo(op, dados.gerado_em));
    passo('Guardando uma cópia no servidor…');
    var caminho = op.id + '/' + C.uuid() + '.pdf';
    var up = await C.cliente.storage.from('relatorios').upload(caminho, r.blob, { contentType: 'application/pdf', upsert: false });
    if (up.error) throw new Error('O PDF foi baixado, mas a cópia não foi guardada no servidor: ' + (up.error.message || up.error));
    await C.rpc('registrar_relatorio', { p_operacao: op.id, p_caminho: caminho, p_paginas: r.paginas || null, p_bytes: r.blob.size, p_sha256: await sha256(r.blob) });
    return r;
  }

  // Relatório resumido: o mapa geral (setores, pessoas e fotos, na área da operação), os números, setores, pessoas,
  // até 9 fotos e o IPO. Baixa e guarda uma cópia, como os outros.
  async function gerarResumido(op, passo) {
    passo = passo || function () {};
    passo('Buscando os dados da operação…');
    var dados = await C.rpc('relatorio_operacao', { p_operacao: op.id }, 60000);
    dados.trilhasManuais = await trilhasDesenhadas(op.id);
    var g = elementosMapa(dados, { fundo: true });
    passo('Desenhando o mapa…');
    var recursos = { mapaGeral: await desenharMapa(g.geral), mapaNota: g.nota, logo: await carregarLogo(), fotos: {}, fotosVitimas: {} };
    // fotos: até 9, espalhadas pelo tempo da operação (primeira, última e as do meio)
    var todas = (dados.fotos || []).filter(function (f) { return f.caminho; });
    var escolhidas = todas.length <= 9 ? todas : Array.from({ length: 9 }, function (_, k) { return todas[Math.round(k * (todas.length - 1) / 8)]; });
    for (var j = 0; j < escolhidas.length; j++) {
      passo('Baixando fotos (' + (j + 1) + '/' + escolhidas.length + ')…');
      var url = await fotoReduzida('fotos', escolhidas[j].caminho, 900);
      if (url) recursos.fotos[escolhidas[j].id] = url;
    }
    recursos.fotosResumo = escolhidas;
    for (var v = 0; v < (dados.vitimas || []).length; v++) {
      if (dados.vitimas[v].foto_caminho) {
        var fv = await fotoReduzida('vitimas', dados.vitimas[v].foto_caminho, 600);
        if (fv) recursos.fotosVitimas[dados.vitimas[v].id] = fv;
      }
    }
    passo('Gerando o PDF…');
    var doc = window.RelatorioPDF.montarResumido(dados, recursos);
    var r = await salvarDocumento(op, doc, 'resumido', null);
    baixarBlob(r.blob, nomeArquivoTipo(op, 'Relatorio-final', quandoArquivo(Date.now())));
    return r;
  }

  // Relatório para imprensa: dados reduzidos (montarImprensa) e guardado como os demais.
  async function gerarImprensa(op) {
    var dadosOp = await C.rpc('relatorio_operacao', { p_operacao: op.id }, 60000);
    var doc = window.RelatorioPDF.montarImprensa(dadosOp, { logo: await carregarLogo() });
    var r = await salvarDocumento(op, doc, 'imprensa', null);
    baixarBlob(r.blob, nomeArquivoTipo(op, 'Relatorio-imprensa', quandoArquivo(Date.now())));
    return r;
  }

  function abrirRelatoriosOperacao(op) {
    var hoje = diaLocal(Date.now());
    var primeiroDia = diaLocal(C.paraMs(op.acionado_em || op.criada_em) || Date.now());
    var corpo = UI.el('div', { classe: 'relatorios-operacao' });
    var dados = null;        // o que está guardado e o que a operação tem (carregado do servidor)
    var listaAberta = null;  // { tipo, box, fechar }: a lista de um tipo, aberta por cima desta tela

    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Relatórios' }, [UI.dica(
        'Escolha o tipo e toque em Gerar. Em Ver lista estão os relatórios já gerados daquele tipo.')]),
      corpo,
    ]), {
      fecharNoFundo: false,
      tamanho: 'largo',
      // Fora da área que rola: o botão Fechar fica sempre à vista
      rodape: UI.el('div', { classe: 'modal-rodape' }, [
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    });

    function ocupar(botao, rotulo, fn) {
      botao.disabled = true;
      var antes = botao.textContent;
      botao.textContent = rotulo;
      return Promise.resolve().then(fn).catch(function (e) {
        UI.aviso('Não foi possível gerar: ' + (e.message || e), 'erro', 8000);
      }).then(function () { botao.disabled = false; botao.textContent = antes; });
    }
    // Excluir: só o administrador (a função no banco confere de novo)
    var ehAdmin = Boolean(P() && P().admin && P().admin());
    function botaoBaixar(x) {
      return UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Baixar', onclick: function () { baixarSalvo(x, op); } });
    }
    function botaoExcluir(x) {
      return ehAdmin ? UI.el('button', { classe: 'btn btn-pequeno btn-perigo', type: 'button', texto: 'Excluir', onclick: function () { excluirRelatorio(x, op, atualizar); } }) : null;
    }

    async function carregar() {
      var [diarios, comandos, salvosComando, passagens, salvosPassagem, finais, imprensa, resumidos] = await Promise.all([listarSalvos(op, 'diario'), listarComandos(op),
        listarSalvos(op, 'comando'), listarPassagensAceitas(op), listarSalvos(op, 'passagem'), listarSalvos(op, 'final'), listarSalvos(op, 'imprensa'),
        listarSalvos(op, 'resumido').catch(function () { return []; })]);
      var porDia = {}; diarios.forEach(function (x) { porDia[x.referencia] = x; });
      var porRef = {}; salvosComando.forEach(function (x) { porRef[x.referencia] = x; });
      var porPas = {}; salvosPassagem.forEach(function (x) { porPas[x.referencia] = x; });
      dados = { diarios: diarios, comandos: comandos, passagens: passagens, finais: finais, imprensa: imprensa, resumidos: resumidos, porDia: porDia, porRef: porRef, porPas: porPas };
    }

    // Quantos itens a lista do tipo tem (Ver lista só fica habilitado com pelo menos um)
    function totalDoTipo(tipo) {
      if (tipo === 'ipo' || tipo === 'ipogeral') return 0;
      if (tipo === 'diario') return dados.diarios.length;
      if (tipo === 'passagem') return dados.passagens.length;
      if (tipo === 'comando') return dados.comandos.length;
      if (tipo === 'final') return dados.finais.length;
      if (tipo === 'resumido') return dados.resumidos.length;
      return dados.imprensa.length;
    }
    // "1 diário guardado", "2 passagens guardadas" (concordância com o nome)
    function contar(n, singular, plural, feminino) {
      return n + ' ' + (n === 1 ? singular : plural) + ' ' + (feminino ? 'guardada' : 'guardado') + (n === 1 ? '' : 's');
    }

    // ----- cartão de cada tipo: Gerar e Ver lista -----
    // ----- cada tipo é uma linha da lista: ícone, nome, frase curta e as ações à direita (Gerar já usa o padrão);
    // "Opções" abre, logo abaixo, o que dá para escolher (dia, período, mapas, comando). O andamento aparece mesmo fechada.
    function cartao(tipo, contagem, extra, acoes) {
      var n = totalDoTipo(tipo);
      var ver = tipo === 'ipo' || tipo === 'ipogeral' ? null : UI.el('button', { classe: 'btn btn-pequeno rel-ver', type: 'button', texto: 'Guardados (' + n + ')', disabled: n ? null : true,
        title: n ? 'Ver os relatórios guardados' : 'Ainda não há relatórios deste tipo', onclick: function () { abrirLista(tipo); } });
      var temOpcoes = Boolean(extra && extra.querySelector && extra.querySelector('select, input'));
      var linha = UI.el('section', { classe: 'rel-linha', 'data-tipo': tipo });
      var btnOpcoes = temOpcoes ? UI.el('button', { classe: 'btn btn-pequeno rel-opcoes-btn', type: 'button', 'aria-expanded': 'false', texto: 'Opções ▾',
        onclick: function () {
          var abrir = !linha.classList.contains('aberta');
          linha.classList.toggle('aberta', abrir);
          btnOpcoes.setAttribute('aria-expanded', abrir ? 'true' : 'false');
          btnOpcoes.textContent = abrir ? 'Opções ▴' : 'Opções ▾';
        } }) : null;
      acoes.forEach(function (b) { b.classList.add('rel-gerar'); });
      linha.appendChild(UI.el('div', { classe: 'rel-linha-topo' }, [
        UI.el('span', { classe: 'rel-icone', 'aria-hidden': 'true', texto: ICONE_TIPO[tipo] || '📄' }),
        UI.el('div', { classe: 'rel-linha-txt' }, [
          UI.el('div', { classe: 'rel-linha-nome' }, [UI.el('h3', { texto: TIPO_ROTULO[tipo] }), UI.dica(DICA_TIPO[tipo])]),
          UI.el('small', { classe: 'muted', texto: (FRASE_TIPO[tipo] || '') + (contagem ? ' · ' + contagem : '') }),
        ]),
        UI.el('div', { classe: 'rel-linha-acoes' }, [btnOpcoes, ver].concat(acoes)),
      ]));
      if (extra) linha.appendChild(UI.el('div', { classe: 'rel-linha-extra' }, [extra]));
      return linha;
    }
    // grupos da lista, nesta ordem
    var GRUPOS_REL = [['IPO', ['ipogeral', 'ipo']], ['Acompanhamento', ['diario', 'comando']], ['Fechamento da operação', ['resumido', 'final', 'imprensa']]];
    function listaAgrupada(linhas) {
      var porTipo = {};
      linhas.forEach(function (l) { porTipo[l.getAttribute('data-tipo')] = l; });
      var usados = {};
      var blocos = GRUPOS_REL.map(function (g) {
        var itens = g[1].map(function (t) { usados[t] = true; return porTipo[t]; }).filter(Boolean);
        return itens.length ? UI.el('div', { classe: 'rel-grupo' }, [UI.el('h4', { classe: 'rel-grupo-titulo', texto: g[0] }), UI.el('div', { classe: 'rel-grupo-lista' }, itens)]) : null;
      }).filter(Boolean);
      var resto = linhas.filter(function (l) { return !usados[l.getAttribute('data-tipo')]; });
      if (resto.length) blocos.push(UI.el('div', { classe: 'rel-grupo' }, [UI.el('div', { classe: 'rel-grupo-lista' }, resto)]));
      return UI.el('div', { classe: 'rel-tipos rel-lista' }, blocos);
    }

    function cartoes() {
      var out = [];
      // IPO (curto) e Diário (detalhado): cada um de um dia, de um período ou de tudo até o momento, separado dia a dia
      var fimOp = op.status === 'encerrada' && op.encerrada_em ? diaLocal(C.paraMs(op.encerrada_em)) : hoje;
      if (fimOp > hoje) fimOp = hoje;
      var minDia = primeiroDia < fimOp ? primeiroDia : fimOp;
      function cartaoPorDia(tipo, contagem, gerar) {
        var modo = UI.el('select', { classe: 'campo', id: 'rel-' + tipo + '-modo' }, [
          UI.el('option', { value: 'dia', texto: 'Um dia' }), UI.el('option', { value: 'periodo', texto: 'Período (de… até…)' }),
          UI.el('option', { value: 'tudo', texto: 'Tudo, do acionamento até ' + (fimOp === hoje ? 'o momento' : diaBr(fimOp)) }),
        ]);
        var dataCampo = UI.el('input', { classe: 'campo', type: 'date', id: 'rel-' + tipo + '-data', value: fimOp, min: minDia, max: fimOp });
        var dataAte = UI.el('input', { classe: 'campo', type: 'date', id: 'rel-' + tipo + '-ate', value: fimOp, min: minDia, max: fimOp });
        var campoDe = UI.campo('Dia', dataCampo, { para: 'rel-' + tipo + '-data' });
        var campoAte = UI.campo('Até', dataAte, { para: 'rel-' + tipo + '-ate' });
        // Mapa do dia, um mapa de cada trilha e o mapa dos pontos de interesse entram sempre (sem caixas para escolher).
        // IPO diário de um período ou de tudo: os mapas extras (um por trilha, o dos pontos) viram opção, como no IPO geral,
        // para o PDF não ficar enorme; de um dia só, saem sempre.
        var cxTrilhas = tipo === 'ipo' ? UI.el('input', { type: 'checkbox', id: 'rel-ipo-mapa-trilhas' }) : null;
        var cxPontos = tipo === 'ipo' ? UI.el('input', { type: 'checkbox', id: 'rel-ipo-mapa-pontos' }) : null;
        var caixasMapas = tipo === 'ipo' ? UI.el('div', { classe: 'rel-mapas-caixas', hidden: true }, [
          UI.el('label', { classe: 'linha-opcao rel-check', for: 'rel-ipo-mapa-trilhas' }, [cxTrilhas, ' Também um mapa de cada trilha (em cada dia)']),
          UI.el('label', { classe: 'linha-opcao rel-check', for: 'rel-ipo-mapa-pontos' }, [cxPontos, ' Também um mapa dos pontos de interesse (em cada dia)']),
        ]) : null;
        // mapa de cada setor trabalhado no dia: opção em qualquer modo (um dia, período ou tudo)
        var cxSetores = tipo === 'ipo' ? UI.el('input', { type: 'checkbox', id: 'rel-ipo-mapa-setores' }) : null;
        var caixaSetores = cxSetores ? UI.el('label', { classe: 'linha-opcao rel-check', for: 'rel-ipo-mapa-setores' }, [cxSetores, ' Também um mapa de cada setor trabalhado (em cada dia)']) : null;
        function mapasEscolhidos() {
          var setores = Boolean(cxSetores && cxSetores.checked);
          if (!cxTrilhas || modo.value === 'dia') return { trilhas: true, pontos: true, setores: setores };
          return { trilhas: cxTrilhas.checked, pontos: cxPontos.checked, setores: setores };
        }
        var progresso = UI.el('p', { classe: 'rel-progresso', role: 'status', hidden: true });
        function ajustarModo() {
          if (caixasMapas) caixasMapas.hidden = modo.value === 'dia';
          campoDe.hidden = modo.value === 'tudo';
          campoAte.hidden = modo.value !== 'periodo';
          var r = campoDe.querySelector('.rotulo, label'); if (r) r.textContent = modo.value === 'periodo' ? 'De' : 'Dia';
        }
        modo.addEventListener('change', ajustarModo);
        var botao = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-' + tipo + '-gerar', texto: 'Gerar' });
        botao.addEventListener('click', function () {
          var ini = modo.value === 'tudo' ? minDia : dataCampo.value;
          var fim = modo.value === 'tudo' ? fimOp : modo.value === 'periodo' ? dataAte.value : dataCampo.value;
          if (!ini || !fim || ini < minDia || fim > fimOp || ini > fim) { UI.aviso('Escolha dias entre o acionamento e ' + (fimOp === hoje ? 'hoje' : diaBr(fimOp)) + ' (o início antes do fim).', 'erro', 6000); return; }
          progresso.hidden = false;
          ocupar(botao, 'Gerando…', async function () {
            await gerar(ini, fim, modo.value, function (t) { progresso.textContent = t; }, mapasEscolhidos());
          }).then(function () { progresso.hidden = true; });
        });
        ajustarModo();
        // IPO diário: "Personalizar" escolhe item a item o que entra, com a prévia ao lado
        var btnPerso = tipo === 'ipo' ? UI.el('button', { classe: 'btn btn-pequeno rel-perso', type: 'button', id: 'rel-ipo-personalizar', texto: '✎ Personalizar…', onclick: function () {
          var ini = modo.value === 'tudo' ? minDia : dataCampo.value;
          var fim = modo.value === 'tudo' ? fimOp : modo.value === 'periodo' ? dataAte.value : dataCampo.value;
          if (!ini || !fim || ini < minDia || fim > fimOp || ini > fim) { UI.aviso('Escolha dias entre o acionamento e ' + (fimOp === hoje ? 'hoje' : diaBr(fimOp)) + ' (o início antes do fim).', 'erro', 6000); return; }
          abrirPersonalizarIpo(op, 'ipo', { ini: ini, fim: fim, modo: modo.value, mapas: mapasEscolhidos() });
        } }) : null;
        return cartao(tipo, contagem, UI.el('div', { classe: 'rel-card-extra' }, [UI.el('div', { classe: 'rel-opcoes' }, [UI.campo('Gerar', modo, { para: 'rel-' + tipo + '-modo' }), campoDe, campoAte]), caixasMapas, caixaSetores, btnPerso, progresso]), [botao]);
      }
      // IPO geral: a operação inteira (do acionamento até agora ou o encerramento), sem separar por dia. Mapas opcionais.
      var caixaGT = UI.el('input', { type: 'checkbox', id: 'rel-ipogeral-mapa-trilhas' });
      var caixaGP = UI.el('input', { type: 'checkbox', id: 'rel-ipogeral-mapa-pontos' });
      var caixaGS = UI.el('input', { type: 'checkbox', id: 'rel-ipogeral-mapa-setores' });
      var progressoGeral = UI.el('p', { classe: 'rel-progresso', role: 'status', hidden: true });
      var botaoGeral = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-ipogeral-gerar', texto: 'Gerar', onclick: function () {
        progressoGeral.hidden = false;
        ocupar(botaoGeral, 'Gerando…', async function () {
          await gerarIpoGeral(op, minDia, fimOp, function (t) { progressoGeral.textContent = t; }, { trilhas: caixaGT.checked, pontos: caixaGP.checked, setores: caixaGS.checked });
        }).then(function () { progressoGeral.hidden = true; });
      } });
      function opcaoGeral(caixa, texto, dicaTxt) { return UI.el('label', { classe: 'linha-opcao rel-check', for: caixa.id, title: dicaTxt }, [caixa, ' ' + texto]); }
      out.push(cartao('ipogeral', 'só baixa', UI.el('div', { classe: 'rel-card-extra' }, [
        opcaoGeral(caixaGT, 'Também um mapa de cada trilha', 'Um mapa para cada pessoa, com a trilha da operação toda'),
        opcaoGeral(caixaGP, 'Também um mapa dos pontos de interesse', 'Um mapa só com os pontos de interesse, numerados como na tabela'),
        opcaoGeral(caixaGS, 'Também um mapa de cada setor', 'Um mapa para cada setor, com ele em destaque'),
        UI.el('button', { classe: 'btn btn-pequeno rel-perso', type: 'button', id: 'rel-ipogeral-personalizar', texto: '✎ Personalizar…', onclick: function () {
          abrirPersonalizarIpo(op, 'ipogeral', { ini: minDia, fim: fimOp, modo: 'tudo', mapas: { trilhas: caixaGT.checked, pontos: caixaGP.checked, setores: caixaGS.checked } });
        } }),
        progressoGeral]), [botaoGeral]));
      out.push(cartaoPorDia('ipo', 'só baixa', function (ini, fim, modo, passo, mapas) { return gerarIpoRelatorio(op, ini, fim, modo, passo, mapas); }));
      out.push(cartaoPorDia('diario', contar(dados.diarios.length, 'dia', 'dias'), async function (ini, fim, modo, passo, mapas) {
        // um dia já terminado e ainda não guardado fica guardado com os relatórios
        var guardar = ini === fim && fim < hoje && !dados.porDia[ini];
        await gerarDiarioPeriodo(op, ini, fim, modo, { guardar: guardar, mapas: mapas }, passo);
        if (guardar) await atualizar();
      }));

      // Comando: escolher um comando (comandante) ou todos. O de um comando encerrado fica guardado; o em andamento e o
      // geral só são baixados (mudam até o fim da operação).
      var selCmd = UI.el('select', { classe: 'campo', id: 'rel-cmd-escolha' }, [UI.el('option', { value: 'todos', texto: 'Todos os comandos (geral)' })].concat(
        dados.comandos.map(function (c, k) {
          return UI.el('option', { value: String(k),
            texto: c.rotulo + ' · ' + (c.comandante || '—') + ' · ' + dataHora(c.ini).slice(0, 5) + (c.fim ? ' a ' + dataHora(c.fim).slice(0, 5) : ' (em andamento)') });
        })));
      var botaoCmd = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-cmd-gerar', texto: 'Gerar', onclick: function (ev) {
        var v = selCmd.value;
        ocupar(ev.currentTarget, 'Gerando…', async function () {
          if (v === 'todos') { await gerarComandoGeral(op, dados.comandos); return; }
          var c = dados.comandos[Number(v)];
          var guardado = c && c.fim && dados.porRef[c.ref];
          if (guardado) { await baixarSalvo(guardado, op); return; }
          await gerarComando(op, c);
          await atualizar();
        });
      } });
      out.push(cartao('comando', contar(dados.comandos.filter(function (c) { return dados.porRef[c.ref]; }).length, 'comando', 'comandos') + ' · ' + dados.comandos.length + ' no total',
        UI.el('div', { classe: 'rel-card-extra' }, [UI.campo('Comando', selCmd, { para: 'rel-cmd-escolha' })]), [botaoCmd]));

      // Resumido: mapa, números, setores, pessoas, algumas fotos e o IPO
      var progressoRes = UI.el('p', { classe: 'rel-progresso', role: 'status', hidden: true });
      var btnRes = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-resumido-gerar', texto: 'Gerar', onclick: function (ev) {
        progressoRes.hidden = false;
        ocupar(ev.currentTarget, 'Gerando…', async function () {
          await gerarResumido(op, function (t) { progressoRes.textContent = t; });
          UI.aviso('Relatório final gerado.', 'ok');
          await atualizar();
        }).then(function () { progressoRes.hidden = true; });
      } });
      out.push(cartao('resumido', contar(dados.resumidos.length, 'relatório', 'relatórios'), UI.el('div', { classe: 'rel-card-extra' }, [progressoRes]), [btnRes]));

      // Final: tudo da operação. Não pede desfecho: sai o que estiver registrado (ou "Não apurado").
      var progressoFinal = UI.el('p', { classe: 'rel-progresso', role: 'status', hidden: true });
      var erroFinal = UI.el('p', { classe: 'erro-form', hidden: true });
      var btnFinal = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-final-gerar', texto: 'Gerar', onclick: async function () {
        btnFinal.disabled = true;
        erroFinal.hidden = true;
        progressoFinal.hidden = false;
        try {
          await gerarFinal(op, { fotos: 'todas', fundo: true }, function (t) { progressoFinal.textContent = t; });
          UI.aviso('Relatório final detalhado gerado.', 'ok');
          await atualizar();
        } catch (e) {
          progressoFinal.hidden = true;
          erroFinal.textContent = e.message || String(e);
          erroFinal.hidden = false;
          btnFinal.disabled = false;
        }
      } });
      out.push(cartao('final', contar(dados.finais.length, 'relatório', 'relatórios'),
        UI.el('div', { classe: 'rel-card-extra' }, [progressoFinal, erroFinal]), [btnFinal]));

      // Imprensa: versão reduzida, para divulgação
      var btnImp = UI.el('button', { classe: 'btn btn-primario', type: 'button', id: 'rel-imprensa-gerar', texto: 'Gerar', onclick: function (ev) {
        ocupar(ev.currentTarget, 'Gerando…', async function () { await gerarImprensa(op); await atualizar(); });
      } });
      out.push(cartao('imprensa', contar(dados.imprensa.length, 'relatório', 'relatórios'), null, [btnImp]));
      return out;
    }

    // ----- lista de um tipo: modal por cima desta tela (Fechar volta para cá, como estava) -----
    function listaDoTipo(tipo) {
      var itens = [];
      if (tipo === 'diario') {
        itens = dados.diarios.map(function (x) {
          return itemRelatorio('diario', diaBr(x.referencia) + (x.referencia === hoje ? ' · hoje' : ''), quemQuando(x), [botaoBaixar(x), botaoExcluir(x)]);
        });
      } else if (tipo === 'passagem') {
        itens = dados.passagens.map(function (p) {
          var x = dados.porPas[p.id];
          var acoes = x ? [botaoBaixar(x), botaoExcluir(x)] : [UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Gerar', onclick: function (ev) {
            ocupar(ev.currentTarget, 'Gerando…', async function () { await gerarPassagem(op, p); await atualizar(); });
          } })];
          return itemRelatorio('passagem', (p.de_nome || '—') + ' → ' + p.para_nome, x ? quemQuando(x) : dataHora(p.respondida_em), acoes);
        });
      } else if (tipo === 'comando') {
        itens = dados.comandos.map(function (c) {
          var quando = dataHora(c.ini) + ' até ' + (c.fim ? dataHora(c.fim) : 'agora') + (c.passadoA ? ' · passado a ' + c.passadoA : '');
          var x = dados.porRef[c.ref];
          var acoes = x && c.fim ? [botaoBaixar(x), botaoExcluir(x)] : [UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: c.fim ? 'Gerar' : 'Baixar agora', onclick: function (ev) {
            ocupar(ev.currentTarget, 'Gerando…', async function () { await gerarComando(op, c); await atualizar(); });
          } })];
          var andamento = c.fim ? null : UI.el('span', { classe: 'selo selo-alerta', texto: 'em andamento' });
          // o documento da passagem que encerrou este comando (o briefing entregue) fica junto, no mesmo item
          if (c.passagem) {
            var xp = dados.porPas[c.passagem.id];
            acoes.push(xp ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Passagem', title: 'Documento da passagem de comando (briefing entregue)', onclick: function () { baixarSalvo(xp, op); } })
              : UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Gerar passagem', onclick: function (ev) {
                ocupar(ev.currentTarget, 'Gerando…', async function () { await gerarPassagem(op, c.passagem); await atualizar(); });
              } }));
          }
          return itemRelatorio('comando', c.rotulo + ' · ' + (c.comandante || '—'), quando, acoes, andamento);
        });
      } else if (tipo === 'resumido') {
        itens = dados.resumidos.map(function (x) {
          return itemRelatorio('resumido', dataHora(x.gerado_em), quemQuando(x), [botaoBaixar(x), botaoExcluir(x)]);
        });
      } else if (tipo === 'final') {
        itens = dados.finais.map(function (x) {
          return itemRelatorio('final', dataHora(x.gerado_em), quemQuando(x), [botaoBaixar(x), botaoExcluir(x)]);
        });
      } else if (tipo === 'imprensa') {
        itens = dados.imprensa.map(function (x) {
          return itemRelatorio('imprensa', dataHora(x.gerado_em), quemQuando(x), [botaoBaixar(x), botaoExcluir(x)]);
        });
      }
      return { n: itens.length, itens: itens };
    }

    function preencherLista() {
      if (!listaAberta) return;
      var l = listaDoTipo(listaAberta.tipo);
      listaAberta.box.innerHTML = '';
      listaAberta.box.appendChild(UI.secao(null, [
        l.n ? listaRelatorios(l.itens) : semRelatorios(listaAberta.tipo === 'diario' ? 'Nenhum dia guardado ainda. Gere pelo cartão Diário.'
          : listaAberta.tipo === 'imprensa' ? 'Nenhum relatório para imprensa guardado ainda.'
          : listaAberta.tipo === 'final' ? 'Nenhum relatório final detalhado guardado ainda.'
          : listaAberta.tipo === 'resumido' ? 'Nenhum relatório final guardado ainda.' : 'Nada para listar ainda.'),
      ], { classe: 'rel-lista-cartao' }));
    }

    function abrirLista(tipo) {
      if (listaAberta) listaAberta.fechar();   // uma lista por vez
      var box = UI.el('div', null);
      var fecharLista = UI.abrirModal(UI.el('div', null, [
        UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: TITULO_TIPO[tipo] }, [UI.dica(DICA_TIPO[tipo])]),
        box,
      ]), {
        fecharNoFundo: false,
        tamanho: 'largo',
        aoFechar: function () { listaAberta = null; },
        rodape: UI.el('div', { classe: 'modal-rodape' }, [
          UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fecharLista(); } }),
        ]),
      });
      listaAberta = { tipo: tipo, box: box, fechar: fecharLista };
      preencherLista();
    }

    // Recarrega o que está guardado e redesenha os cartões e a lista aberta (se houver)
    async function atualizar() {
      try {
        await carregar();
        corpo.innerHTML = '';
        corpo.appendChild(listaAgrupada(cartoes()));
        preencherLista();
      } catch (e) {
        corpo.innerHTML = '';
        corpo.appendChild(UI.el('p', { classe: 'erro-form', texto: 'Não foi possível carregar: ' + (e.message || e) }));
      }
    }
    atualizar();
  }

  function diaBr(chave) { var p = chave.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }

  // Relatório da passagem de comando: dados da passagem e o briefing entregue (a "foto" guardada na passagem).
  // opcoes.baixar = false: só guarda (feito sozinho quando a passagem é aceita).
  async function gerarPassagem(op, pas, opcoes) {
    var baixar = !opcoes || opcoes.baixar !== false;
    try {
      if (baixar) UI.aviso('Gerando o relatório da passagem…', 'ok', 3000);
      var linhas = pas.resumo && pas.resumo.operacao && window.Briefing ? window.Briefing.textoPuro(pas.resumo).split('\n') : [];
      var PN = P();
      var doc = window.RelatorioPDF.montarPassagem(op, pas, linhas, { logo: await carregarLogo() },
        { gerado_por_nome: PN && PN.meuNome ? PN.meuNome() : '', observacoes: pas.resumo && pas.resumo.observacoes ? pas.resumo.observacoes : '' });
      var r = await salvarDocumento(op, doc, 'passagem', pas.id);
      if (baixar) {
        baixarBlob(r.blob, nomeArquivoTipo(op, 'Passagem-de-comando', diaLocal(C.paraMs(pas.criada_em) || Date.now()).replace(/-/g, '')));
        UI.aviso('Relatório da passagem baixado e guardado.', 'ok');
      } else UI.aviso('Relatório da passagem de comando guardado com os relatórios da operação.', 'ok');
    } catch (e) {
      UI.aviso('Não foi possível gerar o relatório da passagem: ' + (e.message || e), 'erro', 8000);
    }
  }

  window.Relatorio = {
    abrirDiario: abrirDiario,
    abrirRelatorio: abrirRelatorio,
    quantosRelatorios: quantosRelatorios,
    gerarDiario: gerarDiario,
    gerarPassagem: gerarPassagem,
    gerarResumido: gerarResumido,
    abrirRelatoriosOperacao: abrirRelatoriosOperacao,
    desenharMapa: desenharMapa,
    prepararDocumento: prepararDocumento,
    carregarPdfMake: carregarPdfMake,
    gerarBlob: gerarBlob,
  };
})();
