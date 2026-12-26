/* =====================================================================
 * voz-operacao.js — "Preencher por voz" no formulário de Nova operação.
 *   Web Speech API (SpeechRecognition / webkitSpeechRecognition, lang pt-BR) transcreve a fala; o texto (que dá para
 *   corrigir) vai para /api/parse-operacao, que devolve os campos do formulário em JSON. A tela PREENCHE e marca os
 *   campos para conferir; a operação só é criada quando a pessoa clica em "Criar operação". A IA não cria nada.
 *   "Colar texto do caso" (1.25.0): o mesmo caminho sem microfone, para o relato copiado do WhatsApp ou de outro lugar
 *   (tenta ler a área de transferência; se o navegador não deixar, a pessoa cola no quadro). Aparece em qualquer navegador.
 *   Texto no MODELO ("Campo: valor", botão "Modelo de texto", 1.25.1): lido no próprio aparelho por TextoCaso, SEM IA;
 *   só texto livre vai para a IA. Sem reconhecimento de voz (ex.: Firefox), só o botão do microfone some.
 *   API: window.VozOperacao = { suportado(), montar({ naturezas, aoPreencher(campos) → nº de campos }) → elemento }.
 * ===================================================================== */
(function (raiz) {
  'use strict';
  var Reconhecimento = raiz.SpeechRecognition || raiz.webkitSpeechRecognition || null;
  function suportado() { return Boolean(Reconhecimento); }

  async function tokenAtual() {
    try { var s = (await raiz.Comunicacao.cliente.auth.getSession()).data.session; return s ? s.access_token : null; } catch (e) { return null; }
  }

  // Chama o servidor; enquanto espera, avisa que a IA está tentando de novo (o servidor repete sozinho em 503/429).
  async function extrair(texto, naturezas, aviso) {
    var token = await tokenAtual();
    if (!token) return { ok: false, mensagem: 'Entre de novo na sua conta para usar o preenchimento automático.' };
    var timers = [setTimeout(function () { aviso('A IA está ocupada agora: tentando de novo…'); }, 4000),
      setTimeout(function () { aviso('Ainda tentando de novo (alta demanda na IA)…'); }, 12000),
      setTimeout(function () { aviso('Tentando com um modelo reserva da IA…'); }, 22000)];
    try {
      var r = await fetch('/api/parse-operacao', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ texto: texto, naturezas: naturezas || [] }) });
      var corpo = await r.json().catch(function () { return {}; });
      if (!r.ok) return { ok: false, mensagem: corpo.mensagem || (r.status === 404 ? 'O preenchimento automático não está instalado neste servidor.' : 'A IA não respondeu agora. Preencha à mão.') };
      return { ok: true, dados: corpo };
    } catch (e) {
      return { ok: false, mensagem: 'Sem conexão com a IA agora. O texto continua aqui; preencha à mão ou tente de novo.' };
    } finally { timers.forEach(clearTimeout); }
  }

  var NOMES = { codigo: 'nome/código', endereco: 'endereço', natureza: 'natureza', solicitante_nome: 'solicitante', descricao: 'observação' };

  function montar(opcoes) {
    opcoes = opcoes || {};
    var UI = raiz.UI, el = UI.el;
    var rec = null, ouvindo = false, finalTxt = '', erroVoz = false;
    var btnFalar = suportado() ? el('button', { classe: 'btn btn-pequeno voz-btn', type: 'button', id: 'voz-falar', 'aria-pressed': 'false', texto: '🎤 Preencher por voz' }) : null;
    var btnColar = el('button', { classe: 'btn btn-pequeno voz-btn', type: 'button', id: 'voz-colar', texto: '📋 Colar texto do caso' });
    var btnModelo = el('button', { classe: 'btn btn-pequeno voz-btn', type: 'button', id: 'voz-modelo', texto: '📄 Modelo de texto' });
    var texto = el('textarea', { classe: 'campo voz-texto', id: 'voz-texto', rows: '5', maxlength: '3000', 'aria-label': 'Relato do caso', placeholder: 'Cole o texto no modelo (um campo por linha, ex.: "Vítima: Nome", "Idade: 30") ou escreva o relato. Depois toque em "Preencher o formulário".' });
    var estado = el('p', { classe: 'voz-estado muted', role: 'status', 'aria-live': 'polite' });
    var btnPreencher = el('button', { classe: 'btn btn-pequeno btn-escuro', type: 'button', id: 'voz-preencher', texto: 'Preencher o formulário' });
    var painel = el('div', { classe: 'voz-painel', hidden: true }, [texto, el('div', { classe: 'voz-acoes' }, [btnPreencher]), estado]);
    var caixa = el('div', { classe: 'voz-caixa' }, [
      el('div', { classe: 'voz-topo' }, [btnColar, btnModelo, btnFalar, el('small', { classe: 'muted', texto: 'Só preenche; você confere e cria.' })].filter(Boolean)),
      painel,
    ]);

    function parar() { if (rec && ouvindo) { try { rec.stop(); } catch (e) { /* já parou */ } } }
    function mostrarOuvindo(sim) {
      ouvindo = sim;
      if (!btnFalar) return;
      btnFalar.textContent = sim ? '⏹ Parar de ouvir' : '🎤 Falar de novo';
      btnFalar.setAttribute('aria-pressed', sim ? 'true' : 'false');
      btnFalar.classList.toggle('voz-ouvindo', sim);
    }
    function ouvir() {
      painel.hidden = false;
      finalTxt = texto.value.trim() ? texto.value.trim() + ' ' : '';
      rec = new Reconhecimento();
      rec.lang = 'pt-BR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = function (ev) {
        var parcial = '';
        for (var i = ev.resultIndex; i < ev.results.length; i++) {
          var t = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) finalTxt += t.trim() + ' '; else parcial += t;
        }
        texto.value = (finalTxt + parcial).trim();
      };
      rec.onerror = function (ev) {
        erroVoz = true;
        var m = { 'not-allowed': 'O microfone foi bloqueado. Libere o microfone para este site nas permissões do navegador.', 'service-not-allowed': 'O microfone foi bloqueado. Libere o microfone para este site nas permissões do navegador.',
          'no-speech': 'Não ouvi nada. Toque em "Falar de novo" e fale perto do aparelho.', 'audio-capture': 'Nenhum microfone encontrado neste aparelho.', network: 'O reconhecimento de voz precisa de internet.' };
        estado.textContent = m[ev.error] || 'O reconhecimento de voz parou (' + ev.error + ').';
      };
      rec.onend = function () {
        mostrarOuvindo(false);
        if (texto.value.trim() && !erroVoz) enviar();
        else if (!erroVoz) estado.textContent = 'Não ouvi nada. Toque em "Falar de novo" ou digite o relato.';
      };
      erroVoz = false;
      try {
        estado.textContent = '';
        rec.start();
        mostrarOuvindo(true);
        estado.textContent = 'Ouvindo… fale o que aconteceu. Toque em "Parar de ouvir" quando terminar.';
        setTimeout(function () { if (ouvindo && /^Ouvindo/.test(estado.textContent)) estado.textContent = 'Ouvindo…'; }, 6000);
      } catch (e) { estado.textContent = 'Não foi possível ligar o microfone: ' + (e.message || e); }
    }
    function mostrarResultado(n, faltando, semIa) {
      // conta os campos marcados no formulário (a ficha da vítima tem vários)
      var form = caixa.closest ? caixa.closest('form') : null;
      var marcados = form ? form.querySelectorAll('.campo-preenchido-ia').length : 0;
      if (n && marcados > n) n = marcados;
      var falt = (faltando || []).map(function (k) { return NOMES[k] || k; });
      estado.textContent = n
        ? 'Preenchi ' + n + (n > 1 ? ' campos' : ' campo') + (semIa ? ' pelo modelo' : '') + ' (marcados em amarelo). Confira tudo e toque em "Criar operação".' + (falt.length ? ' Não estavam no texto: ' + falt.join(', ') + '.' : '')
        : 'Não consegui tirar dados do texto. Use o modelo (botão "Modelo de texto") ou preencha à mão.';
    }
    function aplicar(campos) {
      try { return opcoes.aoPreencher ? opcoes.aoPreencher(campos || {}) : 0; } catch (e) { return 0; }
    }
    async function enviar() {
      var t = texto.value.trim();
      if (!t) { estado.textContent = 'Nada para preencher: cole, fale ou digite o relato.'; texto.focus(); return; }
      // 1) texto no modelo ("Campo: valor"): lido aqui mesmo, sem IA e sem internet
      var local = raiz.TextoCaso ? raiz.TextoCaso.interpretar(t, opcoes.naturezas) : null;
      if (local && local.reconhecidos >= 2) { mostrarResultado(aplicar(local.campos), local.faltando, true); return; }
      // 2) texto livre: a IA
      btnPreencher.disabled = btnColar.disabled = btnModelo.disabled = true;
      if (btnFalar) btnFalar.disabled = true;
      estado.textContent = 'A IA está lendo o relato…';
      var r = await extrair(t, opcoes.naturezas, function (m) { estado.textContent = m; });
      btnPreencher.disabled = btnColar.disabled = btnModelo.disabled = false;
      if (btnFalar) btnFalar.disabled = false;
      if (!r.ok) { estado.textContent = r.mensagem + ' Sem a IA, escreva no modelo: toque em "Modelo de texto".'; return; }
      mostrarResultado(aplicar((r.dados && r.dados.campos) || {}), r.dados.faltando, false);
    }
    // Modelo: põe no quadro (para escrever ali) e copia (para preencher no WhatsApp/bloco de notas e colar depois)
    async function modelo() {
      parar();
      painel.hidden = false;
      var m = raiz.TextoCaso ? raiz.TextoCaso.MODELO : '';
      if (!texto.value.trim()) texto.value = m;
      var copiou = false;
      try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(m); copiou = true; } } catch (e) { copiou = false; }
      estado.textContent = (copiou ? 'Modelo copiado. ' : '') + 'Escreva depois dos dois-pontos (um campo por linha; deixe vazio o que não souber). Para mais de uma pessoa, repita a partir de "Vítima:". Depois toque em "Preencher o formulário".';
      texto.focus();
      try { var i = texto.value.indexOf(': '); if (i !== -1) texto.setSelectionRange(i + 2, i + 2); } catch (e) { /* sem cursor */ }
    }
    // Colar: abre o quadro e tenta ler a área de transferência; com texto, já preenche. Sem permissão, a pessoa cola.
    async function colar() {
      parar();
      painel.hidden = false;
      var lido = '';
      try { if (navigator.clipboard && navigator.clipboard.readText) lido = String(await navigator.clipboard.readText() || '').trim(); } catch (e) { lido = ''; }
      if (lido) {
        texto.value = lido.slice(0, 3000);
        enviar();
      } else {
        estado.textContent = 'Cole o relato no quadro (toque e segure › Colar) e toque em "Preencher o formulário".';
        texto.focus();
      }
    }
    btnColar.addEventListener('click', colar);
    btnModelo.addEventListener('click', modelo);
    if (btnFalar) btnFalar.addEventListener('click', function () { if (ouvindo) parar(); else ouvir(); });
    btnPreencher.addEventListener('click', function () { parar(); enviar(); });
    caixa.pararDeOuvir = parar;
    return caixa;
  }

  raiz.VozOperacao = { suportado: suportado, montar: montar };
})(typeof window !== 'undefined' ? window : globalThis);
