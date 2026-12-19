/* =====================================================================
 * k9-treino-tela.js — tela do Treinamento de cães (binômios): Ferramentas › Integrações › Treinamento de cães.
 *   Abas: Início, Cães, Condutores, Binômios, Treino (diário com checklist e cronômetro), Fases (protocolos de 20 fases),
 *   Locais, Agenda (calendário e meta semanal), Exames (simulados básico e avançado) e Formação (cursos e competências).
 *   Os registros são do próprio responsável (k9_registros, migração 089) e não dependem de uma operação aberta.
 *   Regras e cálculos: public/js/k9-treino.js. É material de apoio ao treino: não é avaliação nem certificação oficial.
 *   Também abre fora do painel: página treino-caes.html (aplicativo Android do treino, android/treino), com
 *   abrir({ dentro: elemento, sair: fn }). No painel, o botão "Aplicativo (APK)" baixa o aplicativo (/api/app?app=treino).
 *   API: window.K9Tela = { abrir(opcoes), naApp(), janelaApk() }
 * ===================================================================== */
(function () {
  'use strict';
  var C = window.Comunicacao, UI = window.UI, K = window.K9Treino;
  if (!C || !UI || !K) return;
  var el = UI.el;

  var ABAS = [['inicio', 'Início'], ['caes', 'Cães'], ['condutores', 'Condutores'], ['binomios', 'Binômios'], ['treino', 'Treino'], ['fases', 'Fases'],
    ['locais', 'Locais'], ['agenda', 'Agenda'], ['exames', 'Exames'], ['formacao', 'Formação']];
  var est = { regs: [], aba: 'inicio', carregado: false, fechar: null, raiz: null, opcoes: {}, mes: null, diaSel: '', busca: '', filtroAmb: '', filtroDif: '', trilha: 'hrd', exameVer: null };

  /* ---------- Dados ----------------------------------------------------- */
  var NORMAL = { cao: K.normalizarCao, condutor: K.normalizarCondutor, binomio: K.normalizarBinomio, sessao: K.normalizarSessao, local: K.normalizarLocal,
    agenda: K.normalizarAgenda, curso: K.normalizarCurso, competencia: K.normalizarCompetencia, config: K.normalizarConfig };
  function por(tipo) {
    return est.regs.filter(function (r) { return r.tipo === tipo; }).map(function (r) {
      var d = NORMAL[tipo] ? NORMAL[tipo](r.dados) : r.dados;
      return { id: r.id, tipo: r.tipo, criado_em: r.criado_em, d: d, dados: d };   // "dados" é o nome que as funções de k9-treino.js leem
    });
  }
  function config() { var c = por('config')[0]; return c ? c.d : K.normalizarConfig({}); }
  function achar(tipo, id) { return por(tipo).filter(function (x) { return x.id === id; })[0] || null; }
  function aplicar(reg) {
    var i = -1;
    est.regs.forEach(function (r, n) { if (r.id === reg.id) i = n; });
    if (i >= 0) est.regs[i] = reg; else est.regs.unshift(reg);
  }
  async function carregar() {
    var lista = await C.rpc('k9_listar', {});
    est.regs = Array.isArray(lista) ? lista : [];
    est.carregado = true;
  }
  async function guardar(tipo, id, dados) {
    var limpo = NORMAL[tipo] ? NORMAL[tipo](dados) : dados;
    var reg = await C.rpc('k9_salvar', { p_tipo: tipo, p_id: id || null, p_dados: limpo });
    aplicar(reg);
    return reg;
  }
  async function tirar(id) {
    await C.rpc('k9_excluir', { p_id: id });
    est.regs = est.regs.filter(function (r) { return r.id !== id; });
  }
  function erroTexto(e) {
    var m = String((e && (e.message || e.codigo)) || e || '');
    if (/k9_limite/.test(m)) return 'Limite de registros atingido (3000).';
    if (/k9_registro_invalido/.test(m)) return 'Algum campo está inválido (confira o nome e os campos obrigatórios).';
    if (/k9_listar|k9_salvar|k9_excluir|schema cache|does not exist/.test(m)) return 'O banco ainda não tem o Treinamento de cães (falta a migração 089 no Supabase).';
    return m || 'Erro desconhecido.';
  }
  async function tentar(fn, ok) {
    try { var r = await fn(); if (ok) UI.aviso(ok, 'ok'); return r; } catch (e) { UI.aviso(erroTexto(e), 'erro'); return null; }
  }
  function desenhar() { if (est.raiz) montar(); }

  /* ---------- Peças de tela -------------------------------------------- */
  function texto(t, classe) { return el('p', { classe: classe || '', texto: t }); }
  function selo(t, classe) { return el('span', { classe: 'selo ' + (classe || 'selo-neutro'), texto: t }); }
  function btn(rotulo, fn, classe) { return el('button', { classe: 'btn ' + (classe || 'btn-pequeno'), type: 'button', texto: rotulo, onclick: fn }); }
  function vazio(t, rotulo, fn) { return el('div', { classe: 'k9-vazio' }, [texto(t, 'muted'), rotulo ? btn(rotulo, fn, 'btn btn-escuro') : null]); }
  function cabecalho(titulo, acoes) { return el('div', { classe: 'k9-cabeca' }, [el('h3', { texto: titulo })].concat(acoes || [])); }
  function cartao(titulo, sub, extras, aoToque) {
    var c = el('li', { classe: 'k9-cartao' + (aoToque ? ' k9-clicavel' : ''), tabindex: aoToque ? '0' : null }, [
      el('div', { classe: 'k9-cartao-topo' }, [el('strong', { texto: titulo })].concat(extras || [])),
      sub ? el('small', { classe: 'muted', texto: sub }) : null,
    ]);
    if (aoToque) {
      c.addEventListener('click', function (ev) { if (!ev.target.closest('button')) aoToque(); });
      c.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target === c) aoToque(); });
    }
    return c;
  }
  function barra(pc) { return el('div', { classe: 'k9-barra', role: 'progressbar', 'aria-valuenow': String(pc), 'aria-valuemin': '0', 'aria-valuemax': '100' }, [el('i', { style: 'width:' + pc + '%' })]); }
  function numero(n, rotulo) { return el('div', { classe: 'k9-numero' }, [el('strong', { texto: String(n) }), el('small', { texto: rotulo })]); }
  function sel(opcoes, valor, branco) {
    var s = el('select', { classe: 'campo' });
    if (branco != null) s.appendChild(el('option', { value: '', texto: branco }));
    opcoes.forEach(function (o) {
      var v = Array.isArray(o) ? o[0] : o, r = Array.isArray(o) ? o[1] : o;
      s.appendChild(el('option', { value: String(v), texto: r, selected: String(v) === String(valor == null ? '' : valor) ? true : null }));
    });
    return s;
  }

  /* ---------- Formulário genérico --------------------------------------
   * campos: [{ k, rotulo, tipo: texto|area|num|data|hora|sel|sim|multi|certs, opcoes, branco, ajuda, max, largo, opcional, passo }]
   * aoSalvar(valores) devolve uma Promise; true fecha a janela. */
  function formulario(titulo, campos, valores, aoSalvar, extra) {
    extra = extra || {};
    var leitores = {};
    var erro = el('p', { classe: 'erro-form', hidden: true });
    var blocos = campos.map(function (c) {
      var v = valores[c.k], ctl;
      if (c.tipo === 'area') { ctl = el('textarea', { classe: 'campo', rows: '3', maxlength: String(c.max || 600) }); ctl.value = v == null ? '' : v; leitores[c.k] = function () { return ctl.value; }; }
      else if (c.tipo === 'sel') { ctl = sel(c.opcoes, v, c.branco); leitores[c.k] = function () { return ctl.value; }; }
      else if (c.tipo === 'sim') {
        ctl = el('input', { type: 'checkbox', checked: v ? true : null });
        leitores[c.k] = function () { return ctl.checked; };
        return el('label', { classe: 'k9-sim campo-bloco' + (c.largo ? ' campo-largo' : '') }, [ctl, el('span', { texto: c.rotulo })]);
      } else if (c.tipo === 'multi') {
        var marcados = Array.isArray(v) ? v.slice() : [];
        ctl = el('div', { classe: 'k9-multi' }, c.opcoes.map(function (o) {
          var cx = el('input', { type: 'checkbox', value: o, checked: marcados.indexOf(o) !== -1 ? true : null });
          cx.addEventListener('change', function () { var i = marcados.indexOf(o); if (cx.checked && i === -1) marcados.push(o); if (!cx.checked && i !== -1) marcados.splice(i, 1); });
          return el('label', { classe: 'k9-chip' }, [cx, el('span', { texto: o })]);
        }));
        leitores[c.k] = function () { return marcados.slice(); };
      } else if (c.tipo === 'certs') {
        var lista = Array.isArray(v) ? v.map(function (x) { return Object.assign({}, x); }) : [];
        var area = el('div', { classe: 'k9-certs' });
        var novo = { tipo: el('input', { classe: 'campo', placeholder: 'Certificação (ex.: HRD nível I)', maxlength: '80' }), orgao: el('input', { classe: 'campo', placeholder: 'Órgão', maxlength: '80' }),
          data: el('input', { classe: 'campo', type: 'date', title: 'Data' }), validade: el('input', { classe: 'campo', type: 'date', title: 'Validade' }) };
        var redesenhar = function () {
          area.textContent = '';
          lista.forEach(function (x, i) {
            area.appendChild(el('div', { classe: 'k9-cert' }, [
              el('span', { texto: x.tipo + (x.orgao ? ' · ' + x.orgao : '') + (x.data ? ' · ' + K.dataBR(x.data) : '') + (x.validade ? ' · válida até ' + K.dataBR(x.validade) : '') }),
              btn('Tirar', function () { lista.splice(i, 1); redesenhar(); }, 'btn btn-pequeno btn-perigo'),
            ]));
          });
          area.appendChild(el('div', { classe: 'k9-cert-novo' }, [novo.tipo, novo.orgao, novo.data, novo.validade, btn('Adicionar', function () {
            if (!novo.tipo.value.trim()) { novo.tipo.focus(); return; }
            lista.push({ tipo: novo.tipo.value, orgao: novo.orgao.value, data: novo.data.value, validade: novo.validade.value, nivel: '' });
            novo.tipo.value = novo.orgao.value = novo.data.value = novo.validade.value = '';
            redesenhar();
          })]));
        };
        redesenhar();
        ctl = area;
        leitores[c.k] = function () { return lista; };
      } else {
        var tipoIn = { num: 'text', data: 'date', hora: 'time', texto: 'text' }[c.tipo || 'texto'];
        ctl = el('input', { classe: 'campo', type: tipoIn, inputmode: c.tipo === 'num' ? 'decimal' : null, maxlength: String(c.max || 120), placeholder: c.dica || null });
        ctl.value = v == null ? '' : v;
        leitores[c.k] = function () { return ctl.value; };
      }
      return UI.campo(c.rotulo, ctl, { opcional: c.opcional, largo: c.largo || c.tipo === 'area' || c.tipo === 'multi' || c.tipo === 'certs', dica: c.ajuda });
    });
    var form = el('form', { classe: 'form-padrao', novalidate: true }, [
      el('h2', { id: 'modal-titulo', texto: titulo }),
      extra.intro ? texto(extra.intro, 'muted') : null,
      UI.grade(blocos),
      erro,
      UI.rodape([
        el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }),
        el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'k9-salvar', texto: extra.ok || 'Salvar' }),
      ]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var vals = {};
      Object.keys(leitores).forEach(function (k) { vals[k] = leitores[k](); });
      var b = form.querySelector('#k9-salvar');
      b.disabled = true;
      try {
        var ok = await aoSalvar(vals);
        if (ok !== false) fechar();
        else b.disabled = false;
      } catch (e) { erro.textContent = erroTexto(e); erro.hidden = false; b.disabled = false; }
    });
    var fechar = UI.abrirModal(form, { fecharNoFundo: false, empilhar: true, tamanho: extra.tamanho || 'estreito' });
    fechar.form = form;
    return fechar;
  }
  function paraSalvar(tipo, id, extraDados, depois) {
    return async function (vals) {
      var dados = Object.assign({}, extraDados || {}, vals);
      var reg = await guardar(tipo, id, dados);
      UI.aviso('Salvo.', 'ok');
      if (depois) depois(reg);
      desenhar();
      return true;
    };
  }
  async function excluirComConfirmacao(id, titulo, aviso) {
    var ok = await UI.confirmar({ titulo: titulo, texto: aviso || 'Só este registro sai da lista. Não dá para desfazer.', ok: 'Excluir', perigo: true, empilhar: true });
    if (!ok) return false;
    var r = await tentar(function () { return tirar(id); }, 'Excluído.');
    if (r !== null) desenhar();
    return r !== null;
  }
  function opcoesCaes() { return por('cao').map(function (c) { return [c.id, c.d.nome]; }); }
  function opcoesCondutores() { return por('condutor').map(function (c) { return [c.id, (c.d.patente ? c.d.patente + ' ' : '') + c.d.nome]; }); }

  /* ---------- Início ---------------------------------------------------- */
  function abaInicio() {
    var caes = por('cao'), sess = por('sessao').map(function (s) { return s.d; }), e = K.estatisticas(sess), cfg = config();
    var semana = K.resumoSemana(sess, cfg.meta_semanal), prox = K.agendaProxima(por('agenda')).slice(0, 3);
    var no = el('div', { classe: 'k9-inicio' });
    no.appendChild(el('div', { classe: 'nota' }, [el('strong', { texto: 'Material de apoio ao treino. ' }),
      'As fases, os critérios e os prazos daqui servem para organizar o treino; não substituem avaliação, certificação nem norma oficial.']));
    no.appendChild(el('div', { classe: 'k9-numeros' }, [numero(caes.length, 'cães'), numero(por('condutor').length, 'condutores'), numero(por('binomio').filter(function (b) { return b.d.ativo; }).length, 'binômios ativos'),
      numero(e.total, 'sessões'), numero(K.duracaoTexto(e.minutos), 'de treino'), numero(e.taxa + '%', 'de acertos')]));
    no.appendChild(UI.secao('Meta da semana', [
      barra(semana.percentual),
      texto(semana.dias_com_treino + ' de ' + semana.meta + ' dias de treino (' + K.dataBR(semana.inicio) + ' a ' + K.dataBR(semana.fim) + ')' + (semana.atingida ? ' — meta atingida.' : ' — faltam ' + semana.faltam + '.'), 'muted'),
    ]));
    no.appendChild(UI.secao('Próximos compromissos', prox.length ? [el('ul', { classe: 'k9-lista' }, prox.map(function (x) {
      return cartao(K.dataBR(x.d.data) + ' ' + x.d.hora + ' · ' + x.d.tipo, [x.d.fase ? 'Fase ' + x.d.fase : '', x.d.local].filter(Boolean).join(' · '), null, function () { est.aba = 'agenda'; desenhar(); });
    }))] : [texto('Nada marcado. Use a aba Agenda.', 'muted')]));
    var ult = por('sessao').slice().sort(function (a, b) { return (b.d.data + b.d.hora) < (a.d.data + a.d.hora) ? -1 : 1; }).slice(0, 4);
    no.appendChild(UI.secao('Últimas sessões', ult.length ? [el('ul', { classe: 'k9-lista' }, ult.map(function (s) {
      return cartao(s.d.cao + ' · fase ' + s.d.fase, K.dataBR(s.d.data) + ' · ' + s.d.resultado, [selo(K.ehPositivo(s.d.resultado) ? 'acerto' : K.ehNegativo(s.d.resultado) ? 'erro' : 'outro', K.ehPositivo(s.d.resultado) ? 'selo-ok' : 'selo-neutro')]);
    }))] : [texto('Nenhuma sessão ainda. Comece cadastrando um cão e depois use a aba Treino.', 'muted')]));
    if (!caes.length) no.appendChild(vazio('Para começar, cadastre o primeiro cão.', 'Cadastrar cão', function () { est.aba = 'caes'; desenhar(); formCao(); }));
    return no;
  }

  /* ---------- Cães ------------------------------------------------------ */
  var CAMPOS_CAO = function () {
    return [
      { k: 'nome', rotulo: 'Nome do cão', max: 80 }, { k: 'raca', rotulo: 'Raça', tipo: 'sel', opcoes: K.RACAS }, { k: 'sexo', rotulo: 'Sexo', tipo: 'sel', opcoes: ['Macho', 'Fêmea'] },
      { k: 'nascimento', rotulo: 'Nascimento', tipo: 'data', opcional: true }, { k: 'peso_kg', rotulo: 'Peso (kg)', tipo: 'num', opcional: true, max: 6 },
      { k: 'fase_fisiologica', rotulo: 'Fase da vida', tipo: 'sel', opcoes: K.FASES_FISIOLOGICAS }, { k: 'prontidao', rotulo: 'Situação', tipo: 'sel', opcoes: K.PRONTIDOES },
      { k: 'motivacao', rotulo: 'Motivação principal', tipo: 'sel', opcoes: K.MOTIVACOES },
      { k: 'drive_alimento', rotulo: 'Desejo por alimento (0–10)', tipo: 'num', max: 2 }, { k: 'drive_brinquedo', rotulo: 'Desejo por brinquedo (0–10)', tipo: 'num', max: 2 },
      { k: 'drive_aprovacao', rotulo: 'Busca de aprovação (0–10)', tipo: 'num', max: 2 }, { k: 'microchip', rotulo: 'Microchip', opcional: true, max: 15 },
      { k: 'tatuagem', rotulo: 'Tatuagem', opcional: true, max: 30 }, { k: 'registro', rotulo: 'Registro (canil)', opcional: true, max: 40 }, { k: 'pelagem', rotulo: 'Cor da pelagem', opcional: true, max: 40 },
      { k: 'motivo_falecimento', rotulo: 'Motivo do falecimento', tipo: 'area', opcional: true, ajuda: 'Só vale se a situação for "Falecido".' },
      { k: 'certificacoes', rotulo: 'Certificações do cão', tipo: 'certs' }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true, max: 1000 },
    ];
  };
  function formCao(reg) {
    var d = reg ? reg.d : K.normalizarCao({ nome: '' });
    formulario(reg ? 'Editar cão' : 'Novo cão', CAMPOS_CAO(), d, function (vals) {
      if (!vals.nome.trim()) { throw new Error('Informe o nome do cão.'); }
      return paraSalvar('cao', reg && reg.id, { fase_hrd: d.fase_hrd, fase_rastreamento: d.fase_rastreamento }, function (r) {
        if (!config().cao_ativo) guardar('config', null, { cao_ativo: r.id, meta_semanal: config().meta_semanal }).then(desenhar).catch(function () {});
      })(vals);
    }, { tamanho: 'largo' });
  }
  function abaCaes() {
    var caes = por('cao'), ativo = config().cao_ativo, no = el('div');
    no.appendChild(cabecalho('Cães (' + caes.length + ')', [btn('+ Novo cão', function () { formCao(); }, 'btn btn-escuro')]));
    if (!caes.length) { no.appendChild(vazio('Nenhum cão cadastrado.', 'Cadastrar cão', function () { formCao(); })); return no; }
    no.appendChild(el('ul', { classe: 'k9-lista' }, caes.map(function (c) {
      var sub = [c.d.raca, c.d.sexo, K.idadeTexto(c.d.nascimento), c.d.peso_kg ? c.d.peso_kg + ' kg' : ''].filter(Boolean).join(' · ');
      return cartao(c.d.nome, sub + ' · HRD fase ' + Math.min(20, c.d.fase_hrd) + '/20', [selo(c.d.prontidao, c.d.prontidao === 'Apto' || c.d.prontidao === 'Certificado' ? 'selo-ok' : 'selo-neutro'), c.id === ativo ? selo('cão ativo', 'selo-ok') : null,
        c.id !== ativo ? btn('Tornar ativo', function () { tentar(function () { return guardar('config', null, { cao_ativo: c.id, meta_semanal: config().meta_semanal }); }).then(desenhar); }) : null,
        btn('Relatório', function () { relatorioCao(c); }), btn('Editar', function () { formCao(c); }),
        btn('Excluir', function () { excluirComConfirmacao(c.id, 'Excluir o cão "' + c.d.nome + '"?', 'As sessões e os binômios dele não são apagados. Não dá para desfazer.'); }, 'btn btn-pequeno btn-perigo'),
      ], function () { relatorioCao(c); });
    })));
    return no;
  }
  function relatorioCao(c) {
    var sess = K.sessoesDoCao(por('sessao'), c);
    var bin = por('binomio').filter(function (b) { return b.d.cao_id === c.id && b.d.ativo; })[0];
    var cond = bin ? achar('condutor', bin.d.condutor_id) : null;
    var t = K.textoRelatorioBinomio(c.d, cond && cond.d, sess);
    var area = el('textarea', { classe: 'campo mono k9-texto', rows: '16', readonly: true, 'aria-label': 'Relatório do binômio' });
    area.value = t;
    var fechar = UI.abrirModal(el('div', { classe: 'form-padrao' }, [
      el('h2', { id: 'modal-titulo', texto: 'Relatório — ' + c.d.nome }), area,
      UI.rodape([btn('Copiar', async function () {
        try { await navigator.clipboard.writeText(t); UI.aviso('Texto copiado.', 'ok'); } catch (e) { area.select(); UI.aviso('Selecione e copie o texto.', 'aviso'); }
      }, 'btn'), btn('Fechar', function () { fechar(); }, 'btn btn-escuro')]),
    ]), { empilhar: true, tamanho: 'largo' });
  }

  /* ---------- Condutores ------------------------------------------------ */
  function formCondutor(reg) {
    var d = reg ? reg.d : K.normalizarCondutor({});
    formulario(reg ? 'Editar condutor' : 'Novo condutor', [
      { k: 'nome', rotulo: 'Nome', max: 80 }, { k: 'patente', rotulo: 'Posto / graduação', tipo: 'sel', opcoes: K.PATENTES, branco: '—', opcional: true },
      { k: 'corporacao', rotulo: 'Corporação', tipo: 'sel', opcoes: K.CORPORACOES, branco: '—', opcional: true }, { k: 'unidade', rotulo: 'Unidade', opcional: true, max: 80 },
      { k: 'matricula', rotulo: 'Matrícula', opcional: true, max: 30 }, { k: 'cidade', rotulo: 'Cidade', opcional: true, max: 60 }, { k: 'estado', rotulo: 'UF', tipo: 'sel', opcoes: K.ESTADOS, branco: '—', opcional: true },
      { k: 'especialidade', rotulo: 'Especialidade', tipo: 'sel', opcoes: K.ESPECIALIDADES_CONDUTOR, branco: '—', opcional: true }, { k: 'anos_experiencia', rotulo: 'Anos de experiência', tipo: 'num', opcional: true, max: 3 },
      { k: 'certificacoes_txt', rotulo: 'Certificações (separe por vírgula)', tipo: 'area', opcional: true, max: 400 }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true, max: 1000 },
    ], Object.assign({}, d, { certificacoes_txt: (d.certificacoes || []).join(', ') }), function (vals) {
      if (!vals.nome.trim()) throw new Error('Informe o nome.');
      var dados = Object.assign({}, vals, { certificacoes: String(vals.certificacoes_txt || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean), ativo: d.ativo });
      delete dados.certificacoes_txt;
      return paraSalvar('condutor', reg && reg.id)(dados);
    }, { tamanho: 'largo' });
  }
  function abaCondutores() {
    var lista = por('condutor'), no = el('div');
    no.appendChild(cabecalho('Condutores (' + lista.length + ')', [btn('+ Novo condutor', function () { formCondutor(); }, 'btn btn-escuro')]));
    if (!lista.length) { no.appendChild(vazio('Nenhum condutor cadastrado.', 'Cadastrar condutor', function () { formCondutor(); })); return no; }
    no.appendChild(el('ul', { classe: 'k9-lista' }, lista.map(function (c) {
      return cartao((c.d.patente ? c.d.patente + ' ' : '') + c.d.nome, [c.d.corporacao, c.d.unidade, c.d.cidade && c.d.estado ? c.d.cidade + '/' + c.d.estado : c.d.cidade || c.d.estado, c.d.especialidade,
        c.d.anos_experiencia != null ? c.d.anos_experiencia + ' anos de experiência' : ''].filter(Boolean).join(' · '),
      [c.d.ativo ? null : selo('inativo'), btn('Editar', function () { formCondutor(c); }),
        btn('Excluir', function () { excluirComConfirmacao(c.id, 'Excluir o condutor "' + c.d.nome + '"?', 'Os binômios e cursos dele não são apagados. Não dá para desfazer.'); }, 'btn btn-pequeno btn-perigo')], function () { formCondutor(c); });
    })));
    return no;
  }

  /* ---------- Binômios -------------------------------------------------- */
  function formBinomio() {
    var caes = por('cao'), cond = por('condutor');
    if (!caes.length || !cond.length) { UI.aviso('Cadastre antes ao menos um cão e um condutor.', 'aviso'); return; }
    formulario('Novo binômio', [
      { k: 'cao_id', rotulo: 'Cão', tipo: 'sel', opcoes: opcoesCaes() }, { k: 'condutor_id', rotulo: 'Condutor', tipo: 'sel', opcoes: opcoesCondutores() },
      { k: 'especialidade', rotulo: 'Especialidade', tipo: 'sel', opcoes: K.ESPECIALIDADES_BINOMIO }, { k: 'inicio', rotulo: 'Início', tipo: 'data' }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true },
    ], { especialidade: K.ESPECIALIDADES_BINOMIO[0], inicio: K.hojeIso(), cao_id: caes[0].id, condutor_id: cond[0].id }, function (vals) {
      var c = achar('cao', vals.cao_id), p = achar('condutor', vals.condutor_id);
      if (por('binomio').some(function (b) { return b.d.ativo && b.d.cao_id === vals.cao_id && b.d.condutor_id === vals.condutor_id; })) throw new Error('Este binômio já existe e está ativo.');
      return paraSalvar('binomio', null, { cao_nome: c.d.nome, condutor_nome: p.d.nome })(vals);
    });
  }
  function abaBinomios() {
    var lista = por('binomio'), sess = por('sessao'), no = el('div');
    no.appendChild(cabecalho('Binômios', [btn('+ Novo binômio', formBinomio, 'btn btn-escuro')]));
    var rank = K.rankingBinomios(lista, sess);
    no.appendChild(UI.secao('Ativos', rank.length ? [el('ol', { classe: 'k9-lista k9-ranking' }, rank.map(function (r, i) {
      var b = achar('binomio', r.id);
      return cartao((i + 1) + 'º · ' + r.cao + ' + ' + r.condutor, r.pontos + ' pontos · acerto ' + r.taxa + '% · fase mais alta ' + r.fase + ' · ' + r.total + ' sessões (' + r.recentes + ' nos últimos 30 dias)',
        [btn('Encerrar', async function () {
          var ok = await UI.confirmar({ titulo: 'Encerrar o binômio?', texto: 'Ele vai para o histórico. Os treinos continuam guardados.', ok: 'Encerrar', empilhar: true });
          if (ok) { await tentar(function () { return guardar('binomio', b.id, Object.assign({}, b.d, { fim: K.hojeIso(), ativo: false })); }, 'Binômio encerrado.'); desenhar(); }
        })]);
    }))] : [texto('Nenhum binômio ativo.', 'muted')]));
    var hist = lista.filter(function (b) { return !b.d.ativo; });
    if (hist.length) no.appendChild(UI.secao('Histórico', [el('ul', { classe: 'k9-lista' }, hist.map(function (b) {
      return cartao(b.d.cao_nome + ' + ' + b.d.condutor_nome, K.dataBR(b.d.inicio) + ' a ' + K.dataBR(b.d.fim));
    }))]));
    no.appendChild(texto('A pontuação é 40% da taxa de acerto + 3 pontos por fase mais alta + 2 pontos por sessão nos últimos 30 dias. É uma referência de acompanhamento.', 'muted'));
    return no;
  }

  /* ---------- Treino: checklist, sessão, cronômetro --------------------- */
  function cronometro(aoMudar) {
    var seg = 0, ini = 0, rodando = false, avisados = {}, timer = null;
    var mostrador = el('strong', { classe: 'k9-tempo', texto: '00:00' });
    var info = el('small', { classe: 'muted' });
    function total() { return seg + (rodando ? Math.round((Date.now() - ini) / 1000) : 0); }
    function atualizar() {
      var t = total(), m = Math.floor(t / 60);
      mostrador.textContent = K.tempoMinSeg(t);
      mostrador.className = 'k9-tempo' + (m >= 30 ? ' k9-tempo-vermelho' : m >= 20 ? ' k9-tempo-ambar' : m >= 15 ? ' k9-tempo-atencao' : '');
      [[15, 'Passaram 15 minutos: observe sinais de fadiga do cão.'], [20, 'Passaram 20 minutos: considere encerrar a sessão.'], [30, 'Passaram 30 minutos: encerre por risco de fadiga.']].forEach(function (x) {
        if (m >= x[0] && !avisados[x[0]]) { avisados[x[0]] = true; UI.aviso(x[1], 'aviso'); }
      });
      info.textContent = rodando ? 'Correndo' : (t ? 'Pausado' : '');
    }
    var bIni = btn('Iniciar', function () {
      if (rodando) { seg = total(); rodando = false; clearInterval(timer); bIni.textContent = 'Retomar'; }
      else { ini = Date.now(); rodando = true; timer = setInterval(atualizar, 1000); bIni.textContent = 'Pausar'; }
      atualizar();
    });
    var bFim = btn('Finalizar', function () {
      var t = total(); rodando = false; clearInterval(timer); seg = 0; avisados = {}; bIni.textContent = 'Iniciar'; atualizar();
      if (t > 0 && aoMudar) aoMudar(Math.max(1, Math.ceil(t / 60)), t);
    });
    var no = el('div', { classe: 'k9-cronometro' }, [mostrador, bIni, bFim, info]);
    no.parar = function () { clearInterval(timer); };
    return no;
  }

  async function checklistEntao(aoContinuar) {
    var marcados = {};
    var progresso = el('strong', { texto: '0%' }), caixa = el('div', { classe: 'k9-checklist' });
    function atualizar() { progresso.textContent = K.checklistPercentual(marcados) + '% verificado'; }
    var grupos = {};
    K.CHECKLIST.forEach(function (c) { (grupos[c.grupo] = grupos[c.grupo] || []).push(c); });
    Object.keys(grupos).forEach(function (g) {
      caixa.appendChild(el('div', { classe: 'k9-grupo' }, [el('h4', { texto: g })].concat(grupos[g].map(function (c) {
        var cx = el('input', { type: 'checkbox' });
        cx.addEventListener('change', function () { marcados[c.id] = cx.checked; atualizar(); });
        return el('label', { classe: 'k9-sim' }, [cx, el('span', { texto: c.texto + (c.obrigatorio ? '' : ' (opcional)') })]);
      }))));
    });
    var fechar = UI.abrirModal(el('div', { classe: 'form-padrao' }, [
      el('h2', { id: 'modal-titulo', texto: 'Antes de começar a sessão' }),
      texto('Confira os itens. Os que não estão marcados como opcionais precisam estar OK para registrar a sessão.', 'muted'), progresso, caixa,
      UI.rodape([btn('Cancelar', function () { fechar(); }, 'btn'), btn('Continuar', function () {
        var falta = K.checklistPendentes(marcados);
        if (falta.length) { UI.aviso('Falta conferir: ' + falta.slice(0, 3).map(function (c) { return c.texto; }).join('; ') + (falta.length > 3 ? ' e mais ' + (falta.length - 3) : '') + '.', 'aviso', 5000); return; }
        fechar(); aoContinuar(marcados);
      }, 'btn btn-escuro')]),
    ]), { empilhar: true, fecharNoFundo: false, tamanho: 'largo' });
    atualizar();
  }

  function formSessao(checklist, padrao) {
    padrao = padrao || {};
    var caes = por('cao'), ativo = config().cao_ativo, locais = por('local'), conds = por('condutor');
    var caoPadrao = achar('cao', padrao.cao_id || ativo) || caes[0];
    var bin = caoPadrao && por('binomio').filter(function (b) { return b.d.ativo && b.d.cao_id === caoPadrao.id; })[0];
    var trilha = padrao.trilha || 'hrd';
    var valores = Object.assign(K.normalizarSessao({ cao: caoPadrao ? caoPadrao.d.nome : '', cao_id: caoPadrao ? caoPadrao.id : '', condutor: bin ? bin.d.condutor_nome : '', trilha: trilha, fase: padrao.fase || (caoPadrao ? (trilha === 'hrd' ? caoPadrao.d.fase_hrd : caoPadrao.d.fase_rastreamento) : 1), data: K.hojeIso(),
      hora: new Date().toTimeString().slice(0, 5) }), padrao);
    var tempoCampo = null;
    var cron = cronometro(function (min) { if (tempoCampo) { tempoCampo.value = String(min); } });
    var resultados = trilha === 'hrd' ? K.RESULTADOS_HRD : K.RESULTADOS_RASTREAMENTO;
    var f = formulario('Registrar sessão de treino', [
      { k: 'data', rotulo: 'Data', tipo: 'data' }, { k: 'hora', rotulo: 'Hora', tipo: 'hora', opcional: true },
      { k: 'cao_id', rotulo: 'Cão', tipo: 'sel', opcoes: opcoesCaes(), branco: caes.length ? null : 'Cadastre um cão primeiro' },
      { k: 'condutor', rotulo: 'Condutor', opcional: true, max: 80 },
      { k: 'trilha', rotulo: 'Modalidade', tipo: 'sel', opcoes: K.TRILHAS }, { k: 'fase', rotulo: 'Fase (1–20)', tipo: 'num', max: 2 },
      { k: 'amostra', rotulo: 'Amostra', tipo: 'sel', opcoes: K.TIPOS_AMOSTRA }, { k: 'ambiente', rotulo: 'Ambiente', tipo: 'sel', opcoes: K.AMBIENTES },
      { k: 'resultado', rotulo: 'Resultado', tipo: 'sel', opcoes: resultados, ajuda: 'Na modalidade de rastreamento, os resultados são Aprovado, Parcial e Reprovado (a lista muda ao salvar).' },
      { k: 'duracao_min', rotulo: 'Duração (min)', tipo: 'num', opcional: true, max: 4 },
      { k: 'local_id', rotulo: 'Local de treino', tipo: 'sel', opcoes: locais.map(function (l) { return [l.id, l.d.nome]; }), branco: '—', opcional: true },
      { k: 'temperatura', rotulo: 'Temperatura (°C)', tipo: 'num', opcional: true, max: 5 }, { k: 'umidade', rotulo: 'Umidade (%)', tipo: 'num', opcional: true, max: 3 }, { k: 'vento', rotulo: 'Vento (km/h)', tipo: 'num', opcional: true, max: 4 },
      { k: 'direcao_vento', rotulo: 'Direção do vento', tipo: 'sel', opcoes: K.DIRECOES_VENTO, branco: '—', opcional: true }, { k: 'terreno', rotulo: 'Terreno', tipo: 'sel', opcoes: K.TERRENOS, branco: '—', opcional: true },
      { k: 'relevo', rotulo: 'Relevo', tipo: 'sel', opcoes: K.RELEVOS, branco: '—', opcional: true }, { k: 'envelhecimento_min', rotulo: 'Envelhecimento da amostra (min)', tipo: 'num', opcional: true, max: 7 },
      { k: 'distancia_m', rotulo: 'Distância (m)', tipo: 'num', opcional: true, max: 6 },
      { k: 'comportamentos', rotulo: 'Comportamentos observados', tipo: 'multi', opcoes: K.COMPORTAMENTOS, opcional: true }, { k: 'indicacoes', rotulo: 'Tipos de indicação', tipo: 'multi', opcoes: K.INDICACOES, opcional: true },
      { k: 'notas', rotulo: 'Notas', tipo: 'area', opcional: true, max: 1000 },
    ], valores, async function (vals) {
      var cao = achar('cao', vals.cao_id);
      if (!cao) throw new Error('Escolha o cão da sessão.');
      var loc = achar('local', vals.local_id);
      var dados = Object.assign({}, vals, { cao: cao.d.nome, local_nome: loc ? loc.d.nome : '', checklist: checklist || {} });
      var reg = await guardar('sessao', null, dados);
      if (loc) await guardar('local', loc.id, Object.assign({}, loc.d, { visitas: (loc.d.visitas || 0) + 1, ultima_visita: dados.data })).catch(function () {});
      cron.parar();
      UI.aviso('Sessão registrada.', 'ok');
      desenhar();
      verificarAvanco(cao, reg);
      return true;
    }, { tamanho: 'largo', ok: 'Salvar sessão' });
    // cronômetro junto do campo de duração
    var corpo = f.form;
    if (corpo) {
      tempoCampo = Array.prototype.filter.call(corpo.querySelectorAll('input'), function (i) { var l = i.closest('.campo-bloco'); return l && /Duração/.test(l.textContent); })[0] || null;
      var grade = corpo.querySelector('.form-grade');
      if (grade) grade.parentNode.insertBefore(el('div', { classe: 'k9-sessao-cron' }, [el('strong', { texto: 'Cronômetro da sessão' }), cron, texto('Ao finalizar, a duração é preenchida sozinha (em minutos).', 'muted')]), grade);
      var sTrilha = Array.prototype.filter.call(corpo.querySelectorAll('select'), function (s) { return Array.prototype.some.call(s.options, function (o) { return o.value === 'rastreamento'; }); })[0];
      var sRes = Array.prototype.filter.call(corpo.querySelectorAll('select'), function (s) { return Array.prototype.some.call(s.options, function (o) { return o.value === 'Alerta correto (V+)' || o.value === 'Aprovado'; }); })[0];
      if (sTrilha && sRes) sTrilha.addEventListener('change', function () {
        var lista = sTrilha.value === 'hrd' ? K.RESULTADOS_HRD : K.RESULTADOS_RASTREAMENTO;
        sRes.textContent = '';
        lista.forEach(function (r) { sRes.appendChild(el('option', { value: r, texto: r })); });
      });
    }
    return f;
  }
  async function verificarAvanco(cao, reg) {
    var d = reg.dados, campo = d.trilha === 'rastreamento' ? 'fase_rastreamento' : 'fase_hrd';
    var faseCao = cao.d[campo];
    if (Number(d.fase) !== faseCao || faseCao > 20) return;
    var p = K.progressoFase(por('sessao'), d.trilha || 'hrd', faseCao);
    if (!p.pronto) return;
    var ok = await UI.confirmar({ titulo: 'Avançar para a fase ' + (faseCao + 1) + '?', texto: cao.d.nome + ' atingiu o critério sugerido da fase ' + faseCao + ' (' + p.regra + '). Quem decide é você: avançar muda só a fase registrada do cão.', ok: 'Avançar', cancelar: 'Agora não', empilhar: true });
    if (ok) { var dd = Object.assign({}, cao.d); dd[campo] = Math.min(21, faseCao + 1); await tentar(function () { return guardar('cao', cao.id, dd); }, 'Fase atualizada.'); desenhar(); }
  }
  function iniciarSessao(padrao) {
    if (!por('cao').length) { UI.aviso('Cadastre um cão antes de registrar sessões.', 'aviso'); est.aba = 'caes'; desenhar(); return; }
    checklistEntao(function (marcados) { formSessao(marcados, padrao); });
  }
  async function baixarCsv() {
    var sess = por('sessao');
    if (!sess.length) { UI.aviso('Nenhuma sessão para exportar.', 'aviso'); return; }
    var blob = new Blob([K.csvSessoes(sess)], { type: 'text/csv;charset=utf-8' });
    var nome = 'treino-caes-' + K.hojeIso() + '.csv';
    if (window.GBSTreinoNativo && window.GBSTreinoNativo.salvarArquivo) {   // aplicativo do treino: salva em Downloads
      try {
        var b64 = btoa(unescape(encodeURIComponent(K.csvSessoes(sess))));
        var res = String(window.GBSTreinoNativo.salvarArquivo(nome, b64, 'text/csv;charset=utf-8'));
        UI.aviso(/^ok:/.test(res) ? 'Planilha salva em Downloads/GBS Treino: ' + res.slice(3) + '.' : 'Não foi possível salvar a planilha.', /^ok:/.test(res) ? 'ok' : 'erro');
      } catch (e) { UI.aviso('Não foi possível salvar a planilha.', 'erro'); }
      return;
    }
    try { var r = window.Arquivos ? await window.Arquivos.salvar(nome, blob) : null; UI.aviso(r && window.Arquivos.textoSalvo ? window.Arquivos.textoSalvo(r) : 'Planilha gerada.', 'ok'); } catch (e) { UI.aviso('Não foi possível salvar a planilha.', 'erro'); }
  }
  function abaTreino() {
    var sess = por('sessao').slice().sort(function (a, b) { return (b.d.data + b.d.hora) < (a.d.data + a.d.hora) ? -1 : 1; }), no = el('div');
    no.appendChild(cabecalho('Diário de treino (' + sess.length + ')', [btn('Planilha (CSV)', baixarCsv), btn('+ Nova sessão', function () { iniciarSessao(); }, 'btn btn-escuro')]));
    if (!sess.length) { no.appendChild(vazio('Nenhuma sessão registrada.', 'Registrar sessão', function () { iniciarSessao(); })); return no; }
    no.appendChild(el('ul', { classe: 'k9-lista' }, sess.map(function (s) {
      var d = s.d, etiquetas = [d.amostra, d.ambiente, d.duracao_min ? d.duracao_min + ' min' : '', d.temperatura != null ? d.temperatura + ' °C' : '', d.terreno, d.local_nome, d.checklist ? Object.keys(d.checklist).length + '/20 itens conferidos' : ''].filter(Boolean);
      return cartao(d.cao + ' · ' + (d.trilha === 'rastreamento' ? 'rastreamento' : 'HRD') + ' fase ' + d.fase, K.dataBR(d.data) + (d.hora ? ' ' + d.hora : '') + ' · ' + etiquetas.join(' · ') + (d.notas ? ' — ' + d.notas : ''),
        [selo(d.resultado, K.ehPositivo(d.resultado) ? 'selo-ok' : K.ehNegativo(d.resultado) ? 'selo-alerta' : 'selo-neutro'),
          btn('Excluir', function () { excluirComConfirmacao(s.id, 'Excluir esta sessão?'); }, 'btn btn-pequeno btn-perigo')]);
    })));
    return no;
  }

  /* ---------- Fases ------------------------------------------------------ */
  function abaFases() {
    var caes = por('cao'), no = el('div');
    var ativo = achar('cao', config().cao_ativo) || caes[0];
    var cabecaSel = sel(caes.map(function (c) { return [c.id, c.d.nome]; }), ativo ? ativo.id : '', caes.length ? null : 'Sem cães');
    cabecaSel.addEventListener('change', function () { tentar(function () { return guardar('config', null, { cao_ativo: cabecaSel.value, meta_semanal: config().meta_semanal }); }).then(desenhar); });
    var trilhaSel = sel(K.TRILHAS, est.trilha);
    trilhaSel.addEventListener('change', function () { est.trilha = trilhaSel.value; desenhar(); });
    no.appendChild(cabecalho('Protocolos de 20 fases', []));
    no.appendChild(UI.grade([UI.campo('Cão', cabecaSel), UI.campo('Modalidade', trilhaSel)]));
    var fases = est.trilha === 'hrd' ? K.FASES_HRD : K.FASES_RASTREAMENTO;
    var atual = ativo ? (est.trilha === 'hrd' ? ativo.d.fase_hrd : ativo.d.fase_rastreamento) : 1;
    no.appendChild(barra(Math.min(100, Math.round((atual - 1) / 20 * 100))));
    no.appendChild(texto(ativo ? ativo.d.nome + ' está na fase ' + Math.min(20, atual) + ' de 20' + (atual > 20 ? ' (protocolo concluído).' : '.') : 'Cadastre um cão para acompanhar as fases.', 'muted'));
    if (est.trilha === 'rastreamento') no.appendChild(texto('Rastreamento de figurante: o envelhecimento da trilha vai de 0 a 72 horas.', 'muted'));
    var grupo = null, ul = null;
    fases.forEach(function (f) {
      var etapa = f.etapa || '';
      if (etapa !== grupo || !ul) { grupo = etapa; if (etapa) no.appendChild(el('h4', { classe: 'k9-etapa', texto: etapa })); ul = el('ul', { classe: 'k9-lista' }); no.appendChild(ul); }
      var estado = f.numero < atual ? 'concluída' : f.numero === atual ? 'atual' : 'a fazer';
      ul.appendChild(cartao(f.numero + '. ' + f.nome, est.trilha === 'hrd' ? f.descricao : [f.tipo, f.envelhecimento, f.distancia, f.curvas + ' curva(s)'].join(' · '),
        [selo(estado, estado === 'concluída' ? 'selo-ok' : estado === 'atual' ? 'selo-alerta' : 'selo-neutro')], function () { detalheFase(f, ativo); }));
    });
    return no;
  }
  function detalheFase(f, cao) {
    var linhas = est.trilha === 'hrd' ? [['O que treinar', f.descricao]] : [['Etapa', f.etapa], ['Tipo de treino', f.tipo], ['Envelhecimento', f.envelhecimento], ['Distância', f.distancia], ['Curvas', f.curvas],
      ['Repetições', f.repeticoes], ['Tempo da sessão', f.tempo], ['Ambiente', f.ambiente], ['Critério de aprovação', f.criterio], ['Observações', f.obs], ['Dica', f.dica]];
    var campo = est.trilha === 'hrd' ? 'fase_hrd' : 'fase_rastreamento';
    var corpo = el('div', { classe: 'form-padrao' }, [el('h2', { id: 'modal-titulo', texto: 'Fase ' + f.numero + ' — ' + f.nome }),
      el('dl', { classe: 'k9-dl' }, linhas.reduce(function (a, l) { return a.concat([el('dt', { texto: l[0] }), el('dd', { texto: String(l[1]) })]); }, []))]);
    var botoes = [btn('Fechar', function () { fechar(); }, 'btn')];
    if (cao) {
      var atual = cao.d[campo], p = K.progressoFase(por('sessao').filter(function (s) { return s.d.cao_id === cao.id; }), est.trilha, f.numero);
      if (f.numero === atual) corpo.appendChild(el('div', { classe: 'nota' }, [el('strong', { texto: p.pronto ? 'Critério sugerido atingido. ' : 'Critério ainda não atingido. ' }), p.sessoes + ' sessão(ões) nesta fase, ' + p.acertos + ' acerto(s) nas últimas ' + p.consideradas + ' (' + p.taxa + '%). Regra: ' + p.regra + '.']));
      botoes.push(btn('Registrar sessão desta fase', function () { fechar(); iniciarSessao({ cao_id: cao.id, trilha: est.trilha, fase: f.numero }); }, 'btn'));
      if (f.numero === atual) botoes.push(btn(p.pronto ? 'Avançar de fase' : 'Marcar como concluída', async function () {
        if (!p.pronto) {
          var ok = await UI.confirmar({ titulo: 'Concluir a fase mesmo sem o critério?', texto: 'O critério sugerido ainda não foi atingido. Você decide se o cão está pronto.', ok: 'Concluir mesmo assim', empilhar: true });
          if (!ok) return;
        }
        var dd = Object.assign({}, cao.d); dd[campo] = Math.min(21, Math.max(atual, f.numero + 1));
        var r = await tentar(function () { return guardar('cao', cao.id, dd); }, 'Fase atualizada.');
        if (r) { fechar(); desenhar(); }
      }, 'btn btn-escuro'));
    }
    corpo.appendChild(UI.rodape(botoes));
    var fechar = UI.abrirModal(corpo, { empilhar: true, tamanho: 'largo' });
  }

  /* ---------- Locais ----------------------------------------------------- */
  function formLocal(reg) {
    var d = reg ? reg.d : K.normalizarLocal({});
    formulario(reg ? 'Editar local' : 'Novo local de treino', [
      { k: 'nome', rotulo: 'Nome do local', max: 80 }, { k: 'ambiente', rotulo: 'Ambiente', tipo: 'sel', opcoes: K.AMBIENTES_LOCAL }, { k: 'dificuldade', rotulo: 'Dificuldade', tipo: 'sel', opcoes: K.DIFICULDADES },
      { k: 'avaliacao', rotulo: 'Avaliação (1–5)', tipo: 'num', max: 1 }, { k: 'endereco', rotulo: 'Endereço', opcional: true }, { k: 'cidade', rotulo: 'Cidade', opcional: true, max: 60 },
      { k: 'estado', rotulo: 'UF', tipo: 'sel', opcoes: K.ESTADOS }, { k: 'area_m2', rotulo: 'Área (m²)', tipo: 'num', opcional: true, max: 10 },
      { k: 'latitude', rotulo: 'Latitude', tipo: 'num', opcional: true, max: 12 }, { k: 'longitude', rotulo: 'Longitude', tipo: 'num', opcional: true, max: 12 },
      { k: 'acesso_veicular', rotulo: 'Acesso de veículo', tipo: 'sim' }, { k: 'agua', rotulo: 'Água disponível', tipo: 'sim' }, { k: 'sombra', rotulo: 'Sombra disponível', tipo: 'sim' }, { k: 'autorizacao', rotulo: 'Precisa de autorização', tipo: 'sim' },
      { k: 'contato', rotulo: 'Contato (responsável, telefone)', opcional: true }, { k: 'descricao', rotulo: 'Descrição', tipo: 'area', opcional: true }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true },
    ], d, function (vals) {
      if (!vals.nome.trim()) throw new Error('Informe o nome do local.');
      return paraSalvar('local', reg && reg.id, { visitas: d.visitas, ultima_visita: d.ultima_visita })(vals);
    }, { tamanho: 'largo' });
  }
  function abaLocais() {
    var todos = por('local'), no = el('div');
    var busca = el('input', { classe: 'campo', type: 'search', placeholder: 'Buscar por nome ou cidade', value: est.busca });
    busca.addEventListener('input', function () { est.busca = busca.value; clearTimeout(busca._t); busca._t = setTimeout(function () { desenhar(); var n = est.raiz.querySelector('input[type=search]'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); });
    var fa = sel(K.AMBIENTES_LOCAL, est.filtroAmb, 'Todos os ambientes'), fd = sel(K.DIFICULDADES, est.filtroDif, 'Todas as dificuldades');
    fa.addEventListener('change', function () { est.filtroAmb = fa.value; desenhar(); }); fd.addEventListener('change', function () { est.filtroDif = fd.value; desenhar(); });
    no.appendChild(cabecalho('Locais de treino (' + todos.length + ')', [btn('+ Novo local', function () { formLocal(); }, 'btn btn-escuro')]));
    if (!todos.length) { no.appendChild(vazio('Nenhum local cadastrado.', 'Cadastrar local', function () { formLocal(); })); return no; }
    no.appendChild(UI.grade([busca, fa, fd], { tres: true }));
    var q = est.busca.trim().toLowerCase();
    var lista = todos.filter(function (l) {
      return (!q || l.d.nome.toLowerCase().indexOf(q) !== -1 || l.d.cidade.toLowerCase().indexOf(q) !== -1) && (!est.filtroAmb || l.d.ambiente === est.filtroAmb) && (!est.filtroDif || l.d.dificuldade === est.filtroDif);
    });
    if (!lista.length) no.appendChild(texto('Nenhum local com esses filtros.', 'muted'));
    no.appendChild(el('ul', { classe: 'k9-lista' }, lista.map(function (l) {
      var rec = [l.d.acesso_veicular ? 'acesso de veículo' : '', l.d.agua ? 'água' : '', l.d.sombra ? 'sombra' : '', l.d.autorizacao ? 'precisa de autorização' : ''].filter(Boolean).join(', ');
      return cartao(l.d.nome, [l.d.ambiente, l.d.dificuldade, l.d.cidade ? l.d.cidade + '/' + l.d.estado : '', '★'.repeat(l.d.avaliacao), l.d.visitas + ' visita(s)', l.d.ultima_visita ? 'última: ' + K.dataBR(l.d.ultima_visita) : 'nunca visitado', rec].filter(Boolean).join(' · '),
        [btn('Registrar visita', async function () { await tentar(function () { return guardar('local', l.id, Object.assign({}, l.d, { visitas: l.d.visitas + 1, ultima_visita: K.hojeIso() })); }, 'Visita registrada.'); desenhar(); }),
          btn('Editar', function () { formLocal(l); }), btn('Excluir', function () { excluirComConfirmacao(l.id, 'Excluir o local "' + l.d.nome + '"?'); }, 'btn btn-pequeno btn-perigo')], function () { formLocal(l); });
    })));
    return no;
  }

  /* ---------- Agenda ------------------------------------------------------ */
  function formAgenda(dia) {
    var d = K.normalizarAgenda({ data: dia || K.hojeIso() });
    formulario('Agendar sessão', [
      { k: 'data', rotulo: 'Data', tipo: 'data' }, { k: 'hora', rotulo: 'Hora', tipo: 'hora' }, { k: 'tipo', rotulo: 'Tipo', tipo: 'sel', opcoes: K.TIPOS_AGENDA }, { k: 'fase', rotulo: 'Fase', tipo: 'num', opcional: true, max: 2 },
      { k: 'cao_nome', rotulo: 'Cão', tipo: 'sel', opcoes: por('cao').map(function (c) { return c.d.nome; }), branco: '—', opcional: true }, { k: 'local', rotulo: 'Local', opcional: true, max: 100 },
      { k: 'lembrete_min', rotulo: 'Lembrete (aviso guardado com o compromisso)', tipo: 'sel', opcoes: K.LEMBRETES }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true },
    ], d, function (vals) {
      if (!K.dataValida(vals.data)) throw new Error('Informe uma data válida.');
      return paraSalvar('agenda', null)(vals);
    });
  }
  function abaAgenda() {
    var no = el('div'), hoje = K.hojeIso(), agora = new Date();
    if (!est.mes) est.mes = { a: agora.getFullYear(), m: agora.getMonth() };
    var ag = por('agenda'), sess = por('sessao');
    var cfg = config(), semana = K.resumoSemana(sess.map(function (s) { return s.d; }), cfg.meta_semanal);
    no.appendChild(cabecalho('Agenda', [btn('+ Agendar', function () { formAgenda(est.diaSel || hoje); }, 'btn btn-escuro')]));
    var nomeMes = new Date(est.mes.a, est.mes.m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    no.appendChild(el('div', { classe: 'k9-mes-topo' }, [btn('‹', function () { est.mes = est.mes.m === 0 ? { a: est.mes.a - 1, m: 11 } : { a: est.mes.a, m: est.mes.m - 1 }; est.diaSel = ''; desenhar(); }),
      el('strong', { texto: nomeMes }), btn('›', function () { est.mes = est.mes.m === 11 ? { a: est.mes.a + 1, m: 0 } : { a: est.mes.a, m: est.mes.m + 1 }; est.diaSel = ''; desenhar(); })]));
    var grade = el('div', { classe: 'k9-mes' }, ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(function (x) { return el('span', { classe: 'k9-mes-cab', texto: x }); }));
    var primeiro = new Date(est.mes.a, est.mes.m, 1).getDay(), dias = new Date(est.mes.a, est.mes.m + 1, 0).getDate();
    for (var i = 0; i < primeiro; i++) grade.appendChild(el('span'));
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var _loop = function (n) {
      var iso = est.mes.a + '-' + pad(est.mes.m + 1) + '-' + pad(n);
      var temS = sess.some(function (s) { return s.d.data === iso; }), temA = ag.some(function (x) { return x.d.data === iso; });
      grade.appendChild(el('button', { type: 'button', classe: 'k9-dia' + (iso === hoje ? ' k9-hoje' : '') + (iso === est.diaSel ? ' k9-sel' : ''), 'aria-label': K.dataBR(iso), onclick: function () { est.diaSel = iso; desenhar(); } },
        [String(n), el('i', { classe: (temS ? 'k9-ponto-s ' : '') + (temA ? 'k9-ponto-a' : '') })]));
    };
    for (var n = 1; n <= dias; n++) _loop(n);
    no.appendChild(grade);
    no.appendChild(texto('Ponto verde: treino registrado. Ponto azul: compromisso agendado.', 'muted'));
    if (est.diaSel) {
      var doDia = ag.filter(function (x) { return x.d.data === est.diaSel; }), sDia = sess.filter(function (s) { return s.d.data === est.diaSel; });
      no.appendChild(UI.secao(K.dataBR(est.diaSel), [].concat(sDia.map(function (s) { return texto('✔ ' + s.d.cao + ' — fase ' + s.d.fase + ' — ' + s.d.resultado); }),
        doDia.length ? [el('ul', { classe: 'k9-lista' }, doDia.map(linhaAgenda))] : [], !doDia.length && !sDia.length ? [texto('Nada neste dia.', 'muted')] : [], [btn('Agendar neste dia', function () { formAgenda(est.diaSel); })])));
    }
    var prox = K.agendaProxima(ag);
    no.appendChild(UI.secao('Próximos compromissos', prox.length ? [el('ul', { classe: 'k9-lista' }, prox.slice(0, 10).map(function (x) { return linhaAgenda(achar('agenda', x.id)); }))] : [texto('Nada marcado.', 'muted')]));
    var chips = el('div', { classe: 'k9-chips' }, [1, 2, 3, 4, 5, 6, 7].map(function (n) {
      return el('button', { type: 'button', classe: 'btn btn-pequeno' + (cfg.meta_semanal === n ? ' btn-ativo' : ''), 'aria-pressed': String(cfg.meta_semanal === n), texto: String(n), onclick: async function () { await tentar(function () { return guardar('config', null, { cao_ativo: cfg.cao_ativo, meta_semanal: n }); }); desenhar(); } });
    }));
    no.appendChild(UI.secao('Meta semanal (dias de treino por semana)', [chips, barra(semana.percentual),
      texto(semana.dias_com_treino + ' de ' + semana.meta + ' dias nesta semana (segunda a domingo)' + (semana.atingida ? ' — meta atingida.' : '.'), 'muted')]));
    return no;
  }
  function linhaAgenda(x) {
    return cartao(K.dataBR(x.d.data) + ' ' + x.d.hora + ' · ' + x.d.tipo, [x.d.fase ? 'fase ' + x.d.fase : '', x.d.cao_nome, x.d.local, x.d.observacoes].filter(Boolean).join(' · '), [
      x.d.concluida ? selo('concluída', 'selo-ok') : btn('Concluir', async function () { await tentar(function () { return guardar('agenda', x.id, Object.assign({}, x.d, { concluida: true })); }, 'Concluída.'); desenhar(); }),
      btn('Excluir', function () { excluirComConfirmacao(x.id, 'Excluir este compromisso?'); }, 'btn btn-pequeno btn-perigo')]);
  }

  /* ---------- Exames ------------------------------------------------------ */
  function abaExames() {
    var exames = est.regs.filter(function (r) { return r.tipo === 'exame'; }), no = el('div');
    no.appendChild(cabecalho('Exames simulados', [btn('Exame básico', function () { novoExame('basico'); }, 'btn btn-escuro'), btn('Exame avançado (4 fases)', function () { novoExame('avancado'); }, 'btn btn-escuro')]));
    no.appendChild(el('div', { classe: 'nota', texto: 'Simulação para treino: a nota é calculada pelos pesos dos critérios e o item obrigatório não aprovado reprova. Não vale como avaliação oficial nem gera certificado.' }));
    if (!exames.length) { no.appendChild(texto('Nenhum exame feito ainda.', 'muted')); return no; }
    no.appendChild(UI.secao('Histórico', [el('ul', { classe: 'k9-lista' }, exames.map(function (r) {
      var d = r.dados;
      return cartao((d.modo === 'avancado' ? 'Avançado' : 'Básico nível ' + d.nivel) + ' · ' + (d.cao || 'cão não informado'), K.dataBR(d.data) + ' · condutor: ' + (d.condutor || 'não informado') + ' · nota ' + d.nota + (d.tempo_s ? ' · ' + K.tempoMinSeg(d.tempo_s) : ''),
        [selo(d.aprovado ? 'aprovado' : 'não aprovado', d.aprovado ? 'selo-ok' : 'selo-alerta'), btn('Laudo', function () { laudoExame(d); }), btn('Excluir', function () { excluirComConfirmacao(r.id, 'Excluir este exame do histórico?'); }, 'btn btn-pequeno btn-perigo')], function () { laudoExame(d); });
    }))]));
    return no;
  }
  function textoLaudo(d) {
    var L = ['*LAUDO DE EXAME SIMULADO — ' + (d.modo === 'avancado' ? 'AVANÇADO' : 'BÁSICO NÍVEL ' + d.nivel) + '*', 'Data: ' + K.dataBR(d.data), 'Cão: ' + (d.cao || 'não informado') + ' · Condutor: ' + (d.condutor || 'não informado'),
      'Nota: ' + d.nota + ' · Resultado: ' + (d.aprovado ? 'APROVADO' : 'NÃO APROVADO') + (d.tempo_s ? ' · Tempo: ' + K.tempoMinSeg(d.tempo_s) : ''), ''];
    var etapas = d.modo === 'avancado' ? K.FASES_EXAME_AVANCADO : [K.NIVEIS_EXAME.filter(function (n) { return n.id === d.nivel; })[0] || K.NIVEIS_EXAME[0]];
    etapas.forEach(function (e) {
      var r = d.modo === 'avancado' ? (d.resultados || {})[e.id] : d.resultados;
      if (d.modo === 'avancado') L.push('*' + e.nome + '*');
      e.criterios.forEach(function (c) { var v = r ? r[c.id] : undefined; L.push((v === true ? '✔ ' : v === false ? '✘ ' : '– ') + c.texto + (c.obrigatorio ? ' (obrigatório)' : '')); });
      L.push('');
    });
    L.push('Simulação para treino. Não substitui avaliação oficial.');
    return L.join('\n');
  }
  function laudoExame(d) {
    var t = textoLaudo(d), area = el('textarea', { classe: 'campo mono k9-texto', rows: '18', readonly: true });
    area.value = t;
    var fechar = UI.abrirModal(el('div', { classe: 'form-padrao' }, [el('h2', { id: 'modal-titulo', texto: 'Laudo do exame simulado' }), area,
      UI.rodape([btn('Copiar', async function () { try { await navigator.clipboard.writeText(t); UI.aviso('Texto copiado.', 'ok'); } catch (e) { area.select(); } }, 'btn'), btn('Fechar', function () { fechar(); }, 'btn btn-escuro')])]), { empilhar: true, tamanho: 'largo' });
  }
  function novoExame(modo) {
    var caes = por('cao'), conds = por('condutor');
    formulario(modo === 'avancado' ? 'Exame avançado' : 'Exame básico', [
      modo === 'basico' ? { k: 'nivel', rotulo: 'Nível', tipo: 'sel', opcoes: K.NIVEIS_EXAME.map(function (n) { return [n.id, n.nome + ' — ' + Math.round(n.limite_s / 60) + ' min']; }) } : null,
      { k: 'cao', rotulo: 'Cão', tipo: 'sel', opcoes: caes.map(function (c) { return c.d.nome; }), branco: 'Não informado', opcional: true }, { k: 'condutor', rotulo: 'Condutor', tipo: 'sel', opcoes: conds.map(function (c) { return c.d.nome; }), branco: 'Não informado', opcional: true },
      { k: 'avaliador', rotulo: 'Avaliador', opcional: true, max: 80 }, modo === 'avancado' ? { k: 'entidade', rotulo: 'Entidade de referência', tipo: 'sel', opcoes: K.ENTIDADES } : null,
    ].filter(Boolean), { nivel: 'I', entidade: 'LIGABOM' }, function (vals) { setTimeout(function () { rodarExame(modo, vals); }, 0); return true; }, { ok: 'Iniciar exame' });
  }
  function rodarExame(modo, cfg) {
    var etapas = modo === 'avancado' ? K.FASES_EXAME_AVANCADO : [(function () { var n = K.NIVEIS_EXAME.filter(function (x) { return x.id === cfg.nivel; })[0] || K.NIVEIS_EXAME[0]; return { id: 'unico', nome: n.nome, duracao_s: n.limite_s, criterios: n.criterios }; })()];
    var resultados = {}, i = 0, tempoTotal = 0, ini = 0, corre = false, tempoEtapa = 0, timer = null;
    etapas.forEach(function (e) { resultados[e.id] = {}; });
    var raiz = el('div', { classe: 'form-padrao' }), fechar;
    function agora() { return tempoEtapa + (corre ? Math.round((Date.now() - ini) / 1000) : 0); }
    function parar() { if (corre) { tempoEtapa = agora(); corre = false; clearInterval(timer); } }
    function resultadoAtual() { return modo === 'avancado' ? K.resultadoExameAvancado(resultados) : K.resultadoExameBasico(etapas[0].id === 'unico' ? cfg.nivel : 'I', resultados.unico); }
    function desenharEx() {
      raiz.textContent = '';
      var e = etapas[i], parcial = K.notaCriterios(e.criterios, resultados[e.id]);
      var tempo = el('strong', { classe: 'k9-tempo', texto: K.tempoMinSeg(Math.max(0, e.duracao_s - agora())) });
      function tique() { var rest = e.duracao_s - agora(); tempo.textContent = (rest < 0 ? '+' : '') + K.tempoMinSeg(Math.abs(rest)); tempo.className = 'k9-tempo' + (rest < 0 ? ' k9-tempo-vermelho' : rest < e.duracao_s * 0.25 ? ' k9-tempo-ambar' : ''); }
      raiz.appendChild(el('h2', { id: 'modal-titulo', texto: (modo === 'avancado' ? 'Fase ' + (i + 1) + ' de 4 — ' : '') + e.nome }));
      raiz.appendChild(el('div', { classe: 'k9-cronometro' }, [tempo, btn(corre ? 'Pausar' : (tempoEtapa ? 'Retomar' : 'Iniciar'), function () {
        if (corre) parar(); else { ini = Date.now(); corre = true; timer = setInterval(tique, 1000); }
        desenharEx();
      }), el('small', { classe: 'muted', texto: 'Nota parcial: ' + parcial.nota + ' · ' + parcial.avaliados + '/' + parcial.total + ' avaliados' })]));
      var ul = el('ul', { classe: 'k9-criterios' });
      e.criterios.forEach(function (c) {
        var v = resultados[e.id][c.id];
        ul.appendChild(el('li', { classe: 'k9-criterio' }, [el('span', { texto: c.texto }), c.obrigatorio ? selo('obrigatório', 'selo-alerta') : selo('peso ' + c.peso),
          el('span', { classe: 'k9-par' }, [
            el('button', { type: 'button', classe: 'btn btn-pequeno' + (v === true ? ' btn-ativo' : ''), 'aria-pressed': String(v === true), texto: 'Aprovado', onclick: function () { resultados[e.id][c.id] = true; desenharEx(); } }),
            el('button', { type: 'button', classe: 'btn btn-pequeno' + (v === false ? ' btn-ativo btn-perigo' : ''), 'aria-pressed': String(v === false), texto: 'Reprovado', onclick: function () { resultados[e.id][c.id] = false; desenharEx(); } })])]));
      });
      raiz.appendChild(ul);
      var ultima = i === etapas.length - 1;
      raiz.appendChild(UI.rodape([btn('Cancelar exame', async function () { var ok = await UI.confirmar({ titulo: 'Cancelar o exame?', texto: 'O que foi marcado não será guardado.', ok: 'Cancelar exame', cancelar: 'Voltar', empilhar: true }); if (ok) { parar(); fechar(); } }, 'btn'),
        btn(ultima ? 'Encerrar e ver o resultado' : 'Próxima fase', function () { parar(); tempoTotal += tempoEtapa; tempoEtapa = 0; if (ultima) concluir(); else { i++; desenharEx(); } }, 'btn btn-escuro')]));
    }
    async function concluir() {
      var r = resultadoAtual(), dados = { modo: modo, nivel: cfg.nivel || '', cao: cfg.cao || '', condutor: cfg.condutor || '', avaliador: cfg.avaliador || '', entidade: cfg.entidade || '', data: K.hojeIso(), tempo_s: tempoTotal,
        nota: r.nota, aprovado: r.aprovado, resultados: modo === 'avancado' ? resultados : resultados.unico };
      raiz.textContent = '';
      raiz.appendChild(el('h2', { id: 'modal-titulo', texto: r.aprovado ? 'Aprovado na simulação' : 'Não aprovado na simulação' }));
      raiz.appendChild(el('div', { classe: 'k9-numeros' }, [numero(r.nota, 'nota'), numero(K.tempoMinSeg(tempoTotal), 'tempo'), numero(r.obrigatorios_ok ? 'sim' : 'não', 'obrigatórios ok')]));
      if (r.pendentes && r.pendentes.length) raiz.appendChild(texto('Obrigatórios sem avaliação: ' + r.pendentes.length + '.', 'muted'));
      if (modo === 'avancado' && !r.completo) raiz.appendChild(texto('Alguma fase ficou sem nenhum critério avaliado.', 'muted'));
      raiz.appendChild(texto('Salvar guarda este resultado no histórico de exames.', 'muted'));
      raiz.appendChild(UI.rodape([btn('Descartar', function () { fechar(); }, 'btn'), btn('Salvar no histórico', async function () {
        var reg = await tentar(function () { return guardar('exame', null, dados); }, 'Exame salvo.');
        if (reg) { fechar(); est.aba = 'exames'; desenhar(); laudoExame(dados); }
      }, 'btn btn-escuro')]));
    }
    fechar = UI.abrirModal(raiz, { empilhar: true, fecharNoFundo: false, tamanho: 'largo', aoFechar: function () { clearInterval(timer); } });
    desenharEx();
  }

  /* ---------- Formação --------------------------------------------------- */
  function abaFormacao() {
    var cursos = por('curso').slice().sort(function (a, b) { return (b.d.conclusao || '') < (a.d.conclusao || '') ? -1 : 1; }), comp = por('competencia'), no = el('div');
    var r = K.resumoCursos(cursos, comp);
    no.appendChild(cabecalho('Formação do condutor', [btn('+ Curso', function () { formCurso(); }, 'btn btn-escuro'), btn('+ Avaliar competência', function () { formCompetencia(); }, 'btn btn-escuro')]));
    no.appendChild(el('div', { classe: 'k9-numeros' }, [numero(r.cursos, 'cursos'), numero(r.horas + ' h', 'de formação'), numero(r.certificados, 'com certificado'), numero(r.avaliadas, 'competências avaliadas'), numero(r.avancadas, 'avançadas ou especialista')]));
    no.appendChild(UI.secao('Cursos', cursos.length ? [el('ul', { classe: 'k9-lista' }, cursos.map(function (c) {
      return cartao(c.d.nome, [c.d.instituicao, c.d.nivel, c.d.carga_horas ? c.d.carga_horas + ' h' : '', c.d.conclusao ? 'concluído em ' + K.dataBR(c.d.conclusao) : ''].filter(Boolean).join(' · '),
        [c.d.certificado ? selo('certificado', 'selo-ok') : null, btn('Editar', function () { formCurso(c); }), btn('Excluir', function () { excluirComConfirmacao(c.id, 'Excluir o curso "' + c.d.nome + '"?'); }, 'btn btn-pequeno btn-perigo')], function () { formCurso(c); });
    }))] : [texto('Nenhum curso registrado.', 'muted')]));
    no.appendChild(UI.secao('Competências avaliadas', comp.length ? [el('ul', { classe: 'k9-lista' }, comp.map(function (c) {
      return cartao(c.d.competencia, [c.d.data ? K.dataBR(c.d.data) : '', c.d.avaliador].filter(Boolean).join(' · '), [selo(c.d.nivel, /Avançado|Especialista/.test(c.d.nivel) ? 'selo-ok' : 'selo-neutro'),
        btn('Editar', function () { formCompetencia(c); }), btn('Excluir', function () { excluirComConfirmacao(c.id, 'Excluir esta avaliação?'); }, 'btn btn-pequeno btn-perigo')], function () { formCompetencia(c); });
    }))] : [texto('Nenhuma competência avaliada.', 'muted')]));
    if (r.pendentes.length) no.appendChild(UI.secao('Ainda não avaliadas', [el('div', { classe: 'k9-chips' }, r.pendentes.map(function (p) { return btn(p, function () { formCompetencia(null, p); }); }))]));
    return no;
  }
  function formCurso(reg) {
    var d = reg ? reg.d : K.normalizarCurso({});
    formulario(reg ? 'Editar curso' : 'Novo curso', [
      { k: 'nome', rotulo: 'Nome do curso', max: 120 }, { k: 'instituicao', rotulo: 'Instituição', opcional: true, max: 100 }, { k: 'nivel', rotulo: 'Nível', tipo: 'sel', opcoes: K.NIVEIS_CURSO },
      { k: 'carga_horas', rotulo: 'Carga horária (h)', tipo: 'num', opcional: true, max: 5 }, { k: 'inicio', rotulo: 'Início', tipo: 'data', opcional: true }, { k: 'conclusao', rotulo: 'Conclusão', tipo: 'data', opcional: true },
      { k: 'condutor_id', rotulo: 'Condutor', tipo: 'sel', opcoes: opcoesCondutores(), branco: '—', opcional: true }, { k: 'certificado', rotulo: 'Certificado emitido', tipo: 'sim' }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true },
    ], d, function (vals) { if (!vals.nome.trim()) throw new Error('Informe o nome do curso.'); return paraSalvar('curso', reg && reg.id)(vals); }, { tamanho: 'largo' });
  }
  function formCompetencia(reg, padrao) {
    var d = reg ? reg.d : K.normalizarCompetencia({ competencia: padrao || '' });
    formulario(reg ? 'Editar competência' : 'Avaliar competência', [
      { k: 'competencia', rotulo: 'Competência', max: 120 }, { k: 'nivel', rotulo: 'Nível', tipo: 'sel', opcoes: K.NIVEIS_COMPETENCIA }, { k: 'data', rotulo: 'Data da avaliação', tipo: 'data', opcional: true },
      { k: 'avaliador', rotulo: 'Avaliador', opcional: true, max: 80 }, { k: 'condutor_id', rotulo: 'Condutor', tipo: 'sel', opcoes: opcoesCondutores(), branco: '—', opcional: true }, { k: 'observacoes', rotulo: 'Observações', tipo: 'area', opcional: true },
    ], d, function (vals) { if (!vals.competencia.trim()) throw new Error('Informe a competência.'); return paraSalvar('competencia', reg && reg.id)(vals); });
  }

  /* ---------- Janela principal ------------------------------------------ */
  var CORPO = { inicio: abaInicio, caes: abaCaes, condutores: abaCondutores, binomios: abaBinomios, treino: abaTreino, fases: abaFases, locais: abaLocais, agenda: abaAgenda, exames: abaExames, formacao: abaFormacao };
  function montar() {
    var raiz = est.raiz;
    var rolagem = raiz.querySelector('.k9-conteudo') ? raiz.querySelector('.k9-conteudo').scrollTop : 0;
    raiz.textContent = '';
    raiz.appendChild(el('div', { classe: 'k9-topo' }, [
      el('h2', { id: est.opcoes.dentro ? 'k9-titulo' : 'modal-titulo', classe: 'titulo-com-dica', texto: 'Treinamento de cães (binômios)' }, [UI.dica('Cadastro de cães e condutores, diário de treino com checklist, protocolos de 20 fases, locais, agenda, exames simulados e formação. Os registros são seus e não dependem de uma operação aberta.')]),
      naApp() ? null : el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'k9-baixar-apk', texto: '📱 Aplicativo (APK)', title: 'Baixar o aplicativo Android do Treinamento de cães', onclick: janelaApk }),
    ]));
    raiz.appendChild(el('div', { classe: 'k9-abas', role: 'tablist' }, ABAS.map(function (a) {
      return el('button', { type: 'button', role: 'tab', classe: 'btn btn-pequeno' + (est.aba === a[0] ? ' btn-ativo' : ''), 'aria-selected': String(est.aba === a[0]), texto: a[1], onclick: function () { est.aba = a[0]; desenhar(); } });
    })));
    var c = el('div', { classe: 'k9-conteudo' }, [CORPO[est.aba]()]);
    raiz.appendChild(c);
    c.scrollTop = rolagem;
    raiz.appendChild(rodapeTela());
  }
  // Rodapé: no painel, "Fechar" (janela); na página própria/aplicativo, "Sair" da conta (quando a página dá).
  function rodapeTela() {
    if (est.opcoes.dentro) return est.opcoes.sair ? UI.rodape([btn('Sair da conta', est.opcoes.sair, 'btn')]) : el('div');
    return UI.rodape([btn('Fechar', function () { if (est.fechar) est.fechar(); }, 'btn btn-escuro')]);
  }

  /* ---------- Aplicativo Android (APK) ----------------------------------- */
  // Dentro do aplicativo do treino (android/treino) não aparece o botão de baixar.
  function naApp() { return /GBSTreino\//.test(navigator.userAgent || '') || !!window.GBSTreinoNativo; }
  async function janelaApk() {
    var origem = location.origin;
    var linkApk = origem + '/api/app?app=treino&baixar=1', linkPagina = origem + '/treino-caes.html';
    var estado = el('p', { classe: 'muted', texto: 'Conferindo se o aplicativo está publicado…' });
    var baixar = el('a', { classe: 'btn btn-primario', id: 'k9-apk-baixar', href: linkApk, rel: 'noopener', texto: '⬇ Baixar o APK', hidden: true });
    var qr = el('div', { classe: 'k9-apk-qr', 'aria-label': 'QR Code para baixar no celular' });
    var fechar = UI.abrirModal(el('div', { classe: 'k9-apk' }, [
      el('h2', { id: 'modal-titulo', texto: 'Aplicativo do Treinamento de cães' }),
      texto('Aplicativo Android só do treino de cães: mesma conta e os mesmos registros daqui (cães, condutores, binômios, sessões, fases, agenda, exames e formação).'),
      estado,
      el('div', { classe: 'k9-apk-acoes' }, [baixar]),
      qr,
      el('ol', { classe: 'k9-apk-passos' }, [
        el('li', { texto: 'No celular Android, toque em "Baixar o APK" (ou leia o QR Code com a câmera).' }),
        el('li', { texto: 'Abra o arquivo baixado (gbs-treino-caes.apk). Se o Android pedir, permita instalar aplicativos desta origem.' }),
        el('li', { texto: 'Abra o "GBS Treino de Cães" e entre com o mesmo e-mail e senha do painel.' }),
      ]),
      texto('Sem Android (iPhone, computador)? Use pelo navegador: ' + linkPagina, 'muted'),
      UI.rodape([btn('Fechar', function () { fechar(); }, 'btn btn-escuro so-x')]),
    ]), { empilhar: true });
    var info = null;
    try { var r = await fetch('/api/app?app=treino', { cache: 'no-store' }); info = r.ok ? await r.json() : null; } catch (e) { info = null; }
    if (!info || !info.disponivel) {
      estado.textContent = info ? 'O aplicativo do treino ainda não está disponível para download neste servidor.' : 'Não foi possível conferir agora (sem internet?). Tente de novo em instantes.';
      return;
    }
    estado.textContent = 'Toque para baixar e instalar no celular.';
    baixar.href = origem + (info.baixar || '/api/app?app=treino&baixar=1');
    baixar.hidden = false;
    if (window.qrcode) {
      try { var q = window.qrcode(0, 'M'); q.addData(baixar.href); q.make(); qr.innerHTML = q.createSvgTag({ cellSize: 5, margin: 4, scalable: true, title: 'QR Code para baixar o aplicativo' }); } catch (e) { qr.textContent = ''; }
    }
  }

  // opcoes.dentro: elemento da página onde a tela fica (sem janela); opcoes.sair: botão "Sair da conta".
  async function abrir(opcoes) {
    est.opcoes = opcoes || {};
    est.raiz = el('div', { classe: 'k9-tela' + (est.opcoes.dentro ? ' k9-pagina' : '') });
    if (est.opcoes.dentro) { est.opcoes.dentro.textContent = ''; est.opcoes.dentro.appendChild(est.raiz); est.fechar = null; }
    else est.fechar = UI.abrirModal(est.raiz, { tamanho: 'largo', aoFechar: function () { est.raiz = null; est.fechar = null; } });
    est.raiz.appendChild(el('h2', { id: est.opcoes.dentro ? 'k9-titulo' : 'modal-titulo', texto: 'Treinamento de cães (binômios)' }));
    est.raiz.appendChild(texto('Carregando…', 'muted'));
    try { await carregar(); } catch (e) {
      if (est.raiz) { est.raiz.textContent = ''; est.raiz.appendChild(el('h2', { id: est.opcoes.dentro ? 'k9-titulo' : 'modal-titulo', texto: 'Treinamento de cães (binômios)' })); est.raiz.appendChild(el('p', { classe: 'erro-form', texto: erroTexto(e) })); est.raiz.appendChild(rodapeTela()); }
      return;
    }
    if (est.raiz) montar();
  }

  window.K9Tela = { abrir: abrir, naApp: naApp, janelaApk: janelaApk };
})();
