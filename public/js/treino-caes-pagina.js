/* =====================================================================
 * treino-caes-pagina.js — página própria do Treinamento de cães (treino-caes.html).
 *   Abre no navegador ou dentro do aplicativo Android do treino (android/treino, "GBS Treino de Cães").
 *   Entra com a conta do painel; só responsável ativo cujo perfil mostra a função "treino-caes" (perfil-funcoes.js;
 *   administrador sempre). Os registros são os mesmos do painel (k9_registros, migração 089) e a tela é a do K9Tela.
 * ===================================================================== */
(function () {
  'use strict';
  var C = window.Comunicacao, UI = window.UI, P = window.PerfilFuncoes;
  function $(id) { return document.getElementById(id); }

  function mostrar(qual) {
    ['treino-login', 'treino-aviso', 'treino-app'].forEach(function (id) { $(id).hidden = id !== qual; });
  }
  function erroLogin(t) { $('treino-erro').textContent = t || ''; $('treino-erro').hidden = !t; }
  function aviso(titulo, texto) {
    $('treino-aviso-titulo').textContent = titulo;
    $('treino-aviso-texto').textContent = texto;
    mostrar('treino-aviso');
  }

  async function sair() {
    try { await C.cliente.auth.signOut(); } catch (e) { /* sem rede: a sessão local some mesmo assim */ }
    $('treino-app').textContent = '';
    mostrar('treino-login');
  }

  async function aposLogin(usuario) {
    var resp;
    try { resp = P ? await P.carregarResponsavel(C, usuario.id) : null; } catch (e) {
      mostrar('treino-login');
      erroLogin(e.message || 'Não foi possível conferir o seu acesso. Verifique a internet.');
      return;
    }
    if (!resp || resp.ativo === false) {
      aviso('Acesso não autorizado', 'Esta conta não está autorizada como responsável. Peça ao administrador do sistema para liberar o seu acesso.');
      return;
    }
    if (P && !P.ve(resp, 'treino-caes-ver')) {
      aviso('Função não liberada', 'O seu perfil de acesso não inclui o Treinamento de cães. Peça ao administrador para liberar essa função (tela Perfis e permissões).');
      return;
    }
    mostrar('treino-app');
    window.K9Tela.abrir({ dentro: $('treino-app'), sair: sair });
  }

  async function entrar(ev) {
    ev.preventDefault();
    erroLogin('');
    var email = $('treino-email').value.trim(), senha = $('treino-senha').value;
    if (!email || !senha) { erroLogin('Informe e-mail e senha.'); return; }
    var btn = $('treino-entrar');
    btn.disabled = true; btn.textContent = 'ENTRANDO…';
    try {
      var r = await C.cliente.auth.signInWithPassword({ email: email, password: senha });
      if (r.error) throw C.criarErro(r.error);
      $('treino-senha').value = '';
      await aposLogin(r.data.user);
    } catch (e) {
      erroLogin(e.message || C.traduzirErro(e));
    } finally {
      btn.disabled = false; btn.textContent = 'ENTRAR';
    }
  }

  async function iniciar() {
    $('treino-form-login').addEventListener('submit', entrar);
    $('treino-aviso-sair').addEventListener('click', sair);
    if (!C || !C.configurado || !window.K9Tela) {
      aviso('Não foi possível abrir', 'O sistema não está configurado ou não carregou. Verifique a internet e abra de novo.');
      $('treino-aviso-sair').hidden = true;
      return;
    }
    try {
      var r = await C.cliente.auth.getSession();
      var s = r.data && r.data.session;
      if (s && s.user && !s.user.is_anonymous) await aposLogin(s.user);
      else mostrar('treino-login');
    } catch (e) {
      mostrar('treino-login');
      erroLogin(C.traduzirErro ? C.traduzirErro(e) : String(e));
    }
  }

  iniciar();
})();
