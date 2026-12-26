/* =====================================================================
 * comando.js — painel do bombeiro responsável
 *   - login (e-mail/senha) + verificação na lista de responsáveis
 *   - criação, listagem, encerramento e limpeza de operações
 *   - mapa em tempo real (Leaflet), lista de participantes, trilhas
 *   - ficha individual, envio de orientações e estado das mensagens
 *   - equipe de responsáveis: posição do próprio responsável no mapa,
 *     outros responsáveis da operação e mensagens entre eles
 * ===================================================================== */
(function () {
  'use strict';

  var C = window.Comunicacao;
  var UI = window.UI;
  function $(id) { return document.getElementById(id); }

  // Botões de ação: no topo (padrão) ou numa coluna à direita do mapa, só com tela de tablet ou maior.
  function aplicarLadoAcoes() {
    var acoes = $('acoes-topo'), cabeca = document.querySelector('.painel-topo'), corpo = $('painel-corpo');
    if (!acoes || !cabeca || !corpo) return;
    var lateral = UI.aparencia.acoesLado() === 'direita' && window.matchMedia('(min-width: 861px)').matches;
    if (lateral) {
      if (acoes.parentNode !== corpo) corpo.appendChild(acoes);
    } else if (acoes.parentNode !== cabeca) {
      cabeca.insertBefore(acoes, cabeca.querySelector('.painel-acoes'));
    }
    acoes.classList.toggle('acoes-lateral-col', lateral);
  }

  var LIM = {
    // O sinal de vida chega a cada 10 s (página) ou 15 s (aplicativo, mesmo com a tela apagada):
    // dois sinais perdidos já mostram "instável"; pouco mais de um minuto sem nada = "sem atualização".
    conectadoMs: 35000,          // contato nos últimos 35 s = conectado
    instavelMs: 75000,           // 35 s a 75 s = sinal instável; acima = sem atualização
    posicaoAntigaMs: 120000,     // posição com mais de 2 min = "antiga"
    precisaoTrilhaM: 150,        // pontos com precisão pior são só "posição aproximada" (fora da linha da trilha)
    pollingOkMs: 20000,          // conferência periódica com tempo real funcionando
    pollingFalhaMs: 8000,        // conferência periódica quando o tempo real cai
  };

  var PALETA = {
    militar: ['#1d4ed8', '#0e7490', '#4338ca', '#0369a1', '#1e40af', '#155e75', '#3730a3', '#2563eb'],
    // Trilhas civis em ROXO (não se confundem com a vegetação); um tom diferente para cada civil.
    civil: ['#A020F0', '#D946EF', '#7C3AED', '#C026D3', '#9D4EDD', '#E040FB', '#6D28D9', '#F0ABFC'],
    // responsável da operação: vermelho (como o militar), diferenciado pelo losango e pela letra R
    responsavel: ['#dc2626', '#ef4444', '#b91c1c', '#f87171'],
  };

  // Cores dos GRUPOS: escolhidas para não se confundir com as cores reservadas
  // (militar, civil, responsável, ajuda, seleção, trilhas), com o fundo do mapa
  // (vegetação e água) nem entre si. Com mais grupos do que cores, a cor se repete
  // e o nome do grupo aparece na legenda e no marcador.
  var GRUPO_CORES = window.Cores.PALETA_GRUPO;   // cores fortes (js/cores.js)

  // Tipos exibidos no painel. "responsavel" = militar responsável com o painel aberto
  // (só os responsáveis da operação veem esses marcadores).
  var TIPOS = {
    militar: { letra: 'M', rotulo: 'Militar', selo: 'selo-militar', trilha: null },
    civil: { letra: 'C', rotulo: 'Civil', selo: 'selo-civil', trilha: '10 7' },
    responsavel: { letra: 'R', rotulo: 'Responsável', selo: 'selo-responsavel', trilha: '2 7' },
  };
  // Comandos que fazem sentido entre responsáveis.
  var COMANDOS_RESPONSAVEL = ['ATENCAO', 'CONFIRME', 'PERSONALIZADA'];

  // "Minha posição": o filtro das leituras está em gps.js (o mesmo da página do participante).
  var CFG_GPS = { sinalVidaMs: 10000, envioRapidoMs: 1000, envioPeMs: 1500, reiniciarMs: 90000 };

  var CHAVE_AJUDA_VISTA = 'sar-militar-ajuda-vista';
  var CHAVE_LATERAL = 'gbs-painel-lateral-oculta';
  var CHAVE_PREFS_MAPA = 'gbs-painel-mapa';
  var CHAVE_GRUPOS_MENU = 'gbs-painel-menu-grupos';
  var CHAVE_GAVETA = 'gbs-painel-gaveta';

  // Relatos de campo enviados pelos participantes (mensagens com categoria).
  var CATEGORIAS = {
    MENSAGEM: { rotulo: 'Mensagem', letra: '✉' },
    PISTA: { rotulo: 'Possível pista', letra: 'P' },
    VESTIGIO: { rotulo: 'Vestígio', letra: 'V' },
    OBJETO: { rotulo: 'Objeto encontrado', letra: 'O' },
    OBSTACULO: { rotulo: 'Obstáculo', letra: '!' },
    OUTRO: { rotulo: 'Outro', letra: '?' },
    AJUDA: { rotulo: 'PEDIDO DE AJUDA', letra: 'SOS' },
    VITIMA: { rotulo: 'Vítima localizada', letra: '✚' },
  };
  // Condição da vítima localizada. Vem só da tabela vitima_localizacoes, que o
  // servidor (RLS) entrega apenas aos responsáveis da operação.
  var CONDICAO_VITIMA = { viva: 'VIVA', obito: 'MORTA' };
  var ORIGEM_FOTO = {
    gps: 'GPS do aparelho', exif: 'gravada na própria foto (EXIF)', nenhuma: 'sem localização',
    pendente: 'pendente (aguardando o GPS do aparelho)', trilha: 'trilha GPS da pessoa (ponto mais próximo do momento da foto)',
  };

  var est = {
    usuario: null,
    responsavel: null,
    publico: null,           // link público do painel (migração 069): { token, op, posicoesAte, timer, falhas }
    op: null,
    encerrarAoAbrir: null,   // id de operação que deve ser encerrada logo ao abrir o painel (menu da lista)
    mapa: null,
    participantes: new Map(),   // id → P
    pontosOrfaos: [],
    posIds: new Set(),
    maxPosId: 0,
    mensagens: new Map(),       // id → mensagem
    canal: null,
    geracaoCanal: 0,
    tempoReal: 'conectando',    // conectando | ok | falha
    precisaRecarregar: false,
    ultimoSyncOk: 0,
    ultimaTentativaSync: 0,
    syncFalhou: false,
    sincronizando: false,
    timerStatus: null,
    timerPoll: null,
    timerReassinar: null,
    selecionado: null,
    circuloPrecisao: null,
    jaEnquadrou: false,
    trilhasSujas: new Set(),
    trechosApagados: new Map(),   // p.id → [{ de, ate }] em ms: trechos apagados da trilha de GPS (migração 071)
    semTrechosApagados: false,
    rafTrilhas: null,
    listaSuja: false,
    abrirConvite: false,
    rotulosVisiveis: true,
    ajudaVista: new Set(C.local.ler(CHAVE_AJUDA_VISTA, [])),
    audio: null,
    // presença e posição do próprio responsável
    meuPart: null,
    compartilhando: false,   // localização ligada: o responsável aparece no mapa (sempre que a operação está ativa)
    gravandoTrilha: false,   // gravação da trilha: manual, pelo botão "Gravar minha trilha" (só grava pontos quando ligada)
    watchId: null,
    gpsMeu: 'aguardando',
    ultimoAceitoMeu: null,      // última leitura válida do meu GPS { lat, lng, prec, t }
    filtroMeu: new window.GPS.Filtro(),
    minhaPosEstado: 'desligada', // desligada | iniciando | ativa | sem_sinal | bloqueada | indisponivel | outro_aparelho | longe
    iniciandoMinhaPos: false,
    meuWatchEm: 0,
    permissaoMinha: 'desconhecido',
    filaMinha: null,            // fila offline da "Minha posição" (trilha-local.js: IndexedDB)
    bufferMinha: [],            // pontos capturados enquanto a fila abre
    enviandoMinha: false,
    timerMinhaFila: null,
    timerMeuSinal: null,
    wakeLock: null,
    // mensagens recebidas por este responsável
    entregando: new Set(),
    confirmadasLocal: new Set(),
    alertasTocados: new Set(),
    alertaAtual: null,
    cpfVisivel: new Set(),
    // mensagens e relatos recebidos dos participantes
    lidasLocal: new Set(),
    marcandoLidas: new Set(),
    destaqueNovas: new Set(),
    filaNotif: [],
    timerNotif: null,
    relatosMarc: new Map(),     // id da mensagem → marcador
    // fotos
    fotos: new Map(),           // id → foto
    fotosMarc: new Map(),       // id → marcador
    fotosFila: [],              // fotos tiradas por este responsável aguardando envio
    enviandoFotos: false,
    // mapa e interface
    camadasBase: null,
    camadaAtual: 'osm',
    camadaPontos: null,         // fotos e relatos (agrupados quando próximos)
    legenda: null,
    rotulos: { agendar: function () {} },   // mapa-rotulos.js, ligado ao criar o mapa
    filtroEstado: null,
    alertaAdiadas: new Set(),   // mensagens de outro responsável deixadas para responder depois (×)         // lista: só conectados / instáveis / sem atualização (tocar no resumo)
    prefsMapa: Object.assign({ camada: 'osm', fotos: true, relatos: true, nomesMapa: false, agrupar: true, pessoas: true, legenda: true, setores: true, pontos: true, local: true, tmPlanejadas: true, tmPercorridas: true }, C.local.ler(CHAVE_PREFS_MAPA, {}) || {}),
    lateralOculta: Boolean(C.local.ler(CHAVE_LATERAL, false)),
    centralAba: 'msgs',
    // setores, pontos de interesse e destinos
    setores: new Map(),         // id → { d: dados, camada }
    pontosInt: new Map(),       // id → { d: dados, marcador }
    tiposPonto: new Map(),      // id → tipo de ponto criado pelos responsáveis (nome, ícone, cor)
    estilosCategoria: new Map(),  // categoria fixa → { icone, cor } escolhidos (migração 050)
    destinos: new Map(),        // participante_id → destino ativo
    rotasFicha: new Map(),      // destino:modo → { rota, origem, em, calculando, erro }
    camadaRotaFicha: null,
    camadaRotaApoio: null,      // rota até um participante (ir até a pessoa / mandar apoio)
    rotaApoio: null,
    timerRotaApoio: null,
    rotaFichaChave: null,
    camadaSetores: null,
    camadaPontosInt: null,
    linhaDestino: null,
    marcaDestino: null,
    desenho: null,              // modo de desenho em andamento
    timerAreas: null,
    visao3d: null,
    centralFiltro: 'todas',
    centralVoltar: false,
    assinaturaConversa: '',
    // cadastro da operação
    marcaLocal: null,           // marcador do local da operação no mapa
    // trilhas desenhadas à mão (migração 028)
    trilhasManuais: new Map(),  // id → { d: dados, camada }
    areasProibidas: new Map(),  // id → { d: dados, camada } (migração 061)
    areasSemTrilha: new Map(),  // id → { d: dados, camada } (migração 066)
    descansos: new Map(),       // participante → [{ inicio, fim|null }] em ms (migração 068)
    camadaTrilhasManuais: null,
    canalTrilhas: null,
    timerTrilhas: null,
    timerCanalTrilhas: null,
    semTrilhasManuais: false,
    erroTrilhasManuais: null,
    trilhasOcultas: null,
    trilhasOcultasOp: null,
    // grupos
    grupos: new Map(),          // id → grupo
    membros: new Map(),         // grupo_id → Map(participante_id → vínculo {papel, origem…})
    semGrupos: false,           // banco sem a migração 008
    filtroDia: null,            // { dia, de, ate, modos: { pessoas, fotos, relatos, setores, pontos, trilhasManuais, proibidas } (dia | todos | oculto) }: o mapa mostra só o que aconteceu nesse dia. Não fica lembrado
    focoPessoa: null,           // id da pessoa em foco (olho da lista): o mapa mostra só ela e o que é dela. Não fica lembrado
    filtroGrupos: new Set(),    // grupos ligados no mapa (ícone de olho; vários ao mesmo tempo). Vazio = todos. Não fica lembrado
    controleGrupos: null,
    camadaDestinosGrupo: null,
    timerGrupos: null,
    canalExtras: null,          // tempo real das tabelas novas (separado: um erro nelas não derruba o canal principal)
    // deslocamentos de grupos (missões) e alertas
    missoes: new Map(),         // id → missão
    missaoMembros: new Map(),   // missao_id → [membros]
    semMissoes: false,          // banco sem a migração 010
    alertas: new Map(),         // id → alerta
    alertasCarregados: false,
    timerMissoes: null,
    timerRetornos: null,
    timerAlarmeCritico: null,
    alertaFaixa: null,
    // "Encontrei a vítima": registros com a condição (só responsáveis leem)
    vitimasLoc: new Map(),      // mensagem_id → registro
    fichas: new Map(),          // id da ficha → {nome, idade, cadastro_rapido…} (para o nome no marcador da vítima localizada)
    semVitimaLoc: false,        // banco sem a migração 011
    // tempo de permanência em setor (calculado no servidor pela trilha GPS)
    permanencias: new Map(),    // id → permanência aberta (pessoa ainda no setor)
    semPermanencia: false,      // banco sem a migração 013
  };

  /* ------------------------------------------------------------------ */
  /* Telas e navegação                                                    */
  /* ------------------------------------------------------------------ */
  var TELAS = ['carregando', 'login', 'sem-permissao', 'operacoes', 'responsaveis', 'painel', 'publico-erro'];
  function mostrarTela(nome) {
    TELAS.forEach(function (t) { $('tela-' + t).hidden = t !== nome; });
    document.body.classList.toggle('no-painel', nome === 'painel');
  }

  function opDoHash() {
    var m = /(?:^#|&)op=([0-9a-f-]{36})/i.exec(location.hash);
    return m ? m[1] : null;
  }


  function rotear() {
    if (!est.responsavel || est.publico) return;
    if (location.hash === '#responsaveis') {
      fecharPainel();
      if (est.responsavel.admin) mostrarResponsaveis();
      else location.hash = '';
      return;
    }
    var id = opDoHash();
    if (id) {
      if (!est.op || est.op.id !== id) abrirPainel(id);
    } else {
      fecharPainel();
      mostrarOperacoes();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Autenticação                                                         */
  /* ------------------------------------------------------------------ */
  async function iniciar() {
    document.querySelectorAll('[data-acao="sair"]').forEach(function (b) { b.addEventListener('click', sair); });
    $('form-login').addEventListener('submit', entrar);
    $('btn-solicitar-acesso').addEventListener('click', abrirSolicitacaoAcesso);
    $('btn-nova-op').addEventListener('click', abrirNovaOperacao);
    $('btn-treino-caes').addEventListener('click', function () { if (window.K9Tela) window.K9Tela.abrir(); else UI.aviso('Não foi possível abrir agora. Recarregue a página e tente de novo.', 'erro'); });
    // Cadastro completo da operação nova: tipo, acionamento, local e descrição
    $('menu-dados-op').addEventListener('click', abrirDadosOperacao);
    $('menu-dashboard').addEventListener('click', abrirDashboardOperacao);
    // menu do cabeçalho: um botão abre a lista de ações
    $('btn-menu-topo').addEventListener('click', function (ev) {
      ev.stopPropagation();
      abrirMenuTopo($('menu-topo-lista').hidden);
    });
    document.addEventListener('click', function (ev) {
      if (!$('menu-topo').contains(ev.target)) abrirMenuTopo(false);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') abrirMenuTopo(false);
    });
    $('menu-topo-lista').addEventListener('click', function () { abrirMenuTopo(false); });
    // alternador: painel de estatísticas ou lista de operações
    document.querySelectorAll('[data-cfg]').forEach(function (b) {
      b.addEventListener('click', function () { abaConfig(b.getAttribute('data-cfg')); });
    });
    document.querySelectorAll('.vista-botao[data-vista]').forEach(function (b) {
      b.addEventListener('click', function () { setVista(b.getAttribute('data-vista')); });
    });
    $('menu-diario').addEventListener('click', function () { fecharMenu(false); if (window.Relatorio && est.op) window.Relatorio.abrirDiario(est.op); });
    $('menu-relatorio').addEventListener('click', function () { fecharMenu(false); if (window.Relatorio && est.op) window.Relatorio.abrirRelatoriosOperacao(est.op); });
    $('menu-grupos').addEventListener('click', abrirGrupos);
    $('menu-missoes').addEventListener('click', abrirMissoes);
    $('opt-local').addEventListener('click', function () { definirPrefMapa('local', !est.prefsMapa.local); });
    $('faixa-alerta-ciente').addEventListener('click', function () { if (est.alertaFaixa) reconhecerAlerta(est.alertaFaixa.id); });
    $('faixa-alerta-mapa').addEventListener('click', function () { if (est.alertaFaixa) verAlertaNoMapa(est.alertaFaixa); });
    $('aba-alertas').addEventListener('click', function () { mostrarAbaCentral('alertas'); });
    $('btn-voltar').addEventListener('click', function () { location.hash = ''; });
    $('btn-convite').addEventListener('click', abrirConvite);
    $('btn-encerrar').addEventListener('click', encerrarOperacao);
    $('faixa-retomar').addEventListener('click', function () { if (est.op) retomarOperacao(est.op); });
    // um botão só: o texto diz o que o toque vai fazer
    $('busca').addEventListener('input', function () { est.listaSuja = true; renderizarLista(); });
    $('btn-recolher').addEventListener('click', alternarLateral);
    iniciarGaveta();
    $('ficha-fechar').addEventListener('click', fecharFicha);
    document.querySelectorAll('#ficha .ficha-aba').forEach(function (b) {
      b.addEventListener('click', function () { mostrarAbaFicha(b.getAttribute('data-aba')); });
    });
    $('ficha-centralizar').addEventListener('click', function () { centralizar(est.selecionado); });
    $('ficha-trilha').addEventListener('click', function () { alternarTrilha(est.selecionado); });
    $('ficha-gravacao').addEventListener('click', function () { var p = est.participantes.get(est.selecionado); if (p) alternarGravacaoTrilha(p); });
    $('ficha-apagar-trechos').addEventListener('click', function () { if (est.selecionado) iniciarBorrachaGps(est.selecionado); });
    $('ficha-restaurar-trechos').addEventListener('click', function () { if (est.selecionado) restaurarTrechosGps(est.selecionado); });
    $('menu-borracha-gps').addEventListener('click', function () { fecharMenu(false); escolherTrilhaGpsParaApagar(); });
    $('areas-apagar-trechos').addEventListener('click', function () { escolherTrilhaGpsParaApagar(); });
    ligarMenuAcoes($('ficha-menu'));
    $('ficha-remover').addEventListener('click', removerParticipante);
    $('ficha-fora-mapa').addEventListener('click', alternarForaDoMapa);
    $('ficha-fora-mapa-menu').addEventListener('click', function () { var m = $('ficha-menu'); if (m && m.querySelector('.menu-linha')) m.querySelector('.menu-linha').hidden = true; alternarForaDoMapa(); });
    $('gps-alerta-tentar').addEventListener('click', garantirMinhaPosicao);
    $('gps-alerta-como').addEventListener('click', mostrarComoLiberarMinha);
    $('btn-minha-conta').addEventListener('click', abrirMinhaConta);
    $('btn-novo-resp').addEventListener('click', abrirCadastroResponsavel);
    // filtros das listas (cada mudança reaplica sobre o que já está carregado)
    ['ops-busca', 'ops-situacao', 'ops-criador', 'ops-periodo'].forEach(function (id) {
      $(id).addEventListener(id === 'ops-busca' ? 'input' : 'change', renderizarOperacoes);
    });
    $('ops-limpar').addEventListener('click', function () {
      $('ops-busca').value = ''; $('ops-situacao').value = ''; $('ops-criador').value = ''; $('ops-periodo').value = '';
      renderizarOperacoes();
    });
    ['resp-busca', 'resp-situacao', 'resp-papel'].forEach(function (id) {
      $(id).addEventListener(id === 'resp-busca' ? 'input' : 'change', desenharResponsaveis);
    });
    $('resp-limpar').addEventListener('click', function () {
      $('resp-busca').value = ''; $('resp-situacao').value = ''; $('resp-papel').value = '';
      desenharResponsaveis();
    });
    $('resp-cred-fechar').addEventListener('click', function () { $('resp-credenciais').hidden = true; $('resp-cred-texto').textContent = ''; });
    $('resp-cred-copiar').addEventListener('click', function () { copiarTexto($('resp-cred-texto').textContent); });
    $('btn-equipe').addEventListener('click', abrirEquipe);
    // Menu de ferramentas
    $('btn-ferramentas').addEventListener('click', function () { alternarMenu(); });
    $('menu-fechar').addEventListener('click', function () { fecharMenu(true); });
    $('menu-ferramentas').addEventListener('click', function (ev) {
      // Fecha só ao escolher uma AÇÃO (na captura: antes de a ação desabilitar o botão).
      // Chaves liga/desliga, escolhas, seletores e os títulos dos grupos mudam algo
      // no próprio menu: ele continua aberto até o usuário fechar (Fechar, Esc ou tocar fora).
      var item = ev.target.closest('.menu-item');
      if (item && !item.disabled && ehAcaoDoMenu(item)) fecharMenu(false);
    }, true);
    document.addEventListener('pointerdown', function (ev) {
      if (!$('menu-ferramentas').hidden && !$('ferramentas').contains(ev.target)) fecharMenu(false);
    });
    iniciarGruposMenu();
    // Painel "Camadas" sobre o mapa: tipo de mapa, 2D/3D e camadas operacionais
    $('btn-camadas').addEventListener('click', function () { if ($('camadas-painel').hidden) abrirCamadas(); else fecharCamadas(true); });
    $('camadas-fechar').addEventListener('click', function () { fecharCamadas(true); });
    document.addEventListener('pointerdown', function (ev) {
      // no celular/tablet o painel é uma folha temporária: tocar no mapa fecha; no computador fica aberto
      if ($('camadas-painel').hidden || $('camadas-mapa').contains(ev.target) || (ev.target.closest && ev.target.closest('[data-acao="btn-camadas"]')) || !camadasCompacto()) return;
      fecharCamadas(false);
    });
    $('modo-2d').addEventListener('click', fecharRelevo3D);
    iniciarModo3D();
    $('btn-registrar-foto').addEventListener('click', function () { abrirRegistrarFoto(); });
    // Áreas e pontos
    $('menu-setor').addEventListener('click', escolherTipoSetor);
    $('menu-trilha').addEventListener('click', function () { iniciarDesenhoTrilha(); });
    $('menu-ponto').addEventListener('click', function () { iniciarDesenho('ponto'); });
    $('menu-destino').addEventListener('click', function () { escolherDestino([]); });
    $('menu-msg-varios').addEventListener('click', function () { fecharMenu(); abrirMensagemVarios(null); });
    $('central-msg-varios').addEventListener('click', function () { abrirMensagemVarios(null); });
    $('menu-areas').addEventListener('click', abrirAreas);
    $('btn-filtro-mapa').addEventListener('click', function () { abrirFiltroMapa(); });
    $('menu-perm-militar').addEventListener('click', function () { fecharMenu(false); abrirPermissoesMilitar(); });
    $('areas-selecionar-pontos').addEventListener('click', function () {
      est.selPontos = est.selPontos ? null : new Set();
      renderizarAreas();
    });
    $('pontos-sel-todos').addEventListener('change', function () {
      if (!est.selPontos) return;
      var marcar = $('pontos-sel-todos').checked;
      est.pontosInt.forEach(function (p, id) { if (id.indexOf('ulv:') !== 0) { if (marcar) est.selPontos.add(id); else est.selPontos.delete(id); } });
      renderizarAreas();
    });
    $('pontos-excluir-sel').addEventListener('click', function () { excluirPontosSelecionados(); });
    $('areas-fechar').addEventListener('click', fecharAreas);
    $('areas-novo-setor').addEventListener('click', escolherTipoSetor);
    $('areas-novo-ponto').addEventListener('click', function () { iniciarDesenho('ponto'); });
    $('areas-nova-trilha').addEventListener('click', function () { iniciarDesenhoTrilha(); });
    $('opt-desenhadas-planejadas').addEventListener('click', function () { definirPrefMapa('tmPlanejadas', est.prefsMapa.tmPlanejadas === false); });
    $('opt-desenhadas-percorridas').addEventListener('click', function () { definirPrefMapa('tmPercorridas', est.prefsMapa.tmPercorridas === false); });
    $('opt-setores').addEventListener('click', function () { definirPrefMapa('setores', !est.prefsMapa.setores); });
    $('opt-pontos').addEventListener('click', function () { definirPrefMapa('pontos', !est.prefsMapa.pontos); });
    $('menu-3d').addEventListener('click', abrirRelevo3D);
    $('menu-regua').addEventListener('click', function () { fecharMenu(false); alternarRegua(); });
    $('menu-aparencia').addEventListener('click', function () { fecharMenu(false); if (window.Personalizar) window.Personalizar.iniciar(); });
    $('menu-tutorial').addEventListener('click', function () { fecharMenu(false); if (window.Tutorial) window.Tutorial.iniciar(); });
    $('menu-integ-drone').addEventListener('click', function () { fecharMenu(false); avisoEmBreve('Trilhas do drone', 'Em breve: a trilha que o drone registrou, trazida direto do site do fabricante, vai aparecer no mapa da operação e entrar nos relatórios, junto com as trilhas das equipes.'); });
    $('menu-cenario').addEventListener('click', function () { fecharMenu(false); if (window.BuscaCenario) window.BuscaCenario.abrir(); });
    $('btn-regua').addEventListener('click', alternarRegua);
    $('btn-recolher-topo').addEventListener('click', function () { UI.aparencia.definirTopoOculto(true); });
    $('btn-mostrar-topo').addEventListener('click', function () { UI.aparencia.definirTopoOculto(false); });
    UI.aparencia.aoMudar(aplicarLadoAcoes);
    window.matchMedia('(min-width: 861px)').addEventListener('change', aplicarLadoAcoes);
    aplicarLadoAcoes();
    $('menu-ajuda').addEventListener('click', function () { fecharMenu(false); if (window.AjudaPedidos) window.AjudaPedidos.abrir(); });
    $('btn-ajuda').addEventListener('click', function () { if (window.AjudaPedidos) window.AjudaPedidos.abrir(); });
    $('menu-binomio').addEventListener('click', function () { fecharMenu(false); if (window.Binomio) window.Binomio.abrir(); });
    $('menu-drone-agua').addEventListener('click', function () { fecharMenu(false); if (window.ObservacoesCampo) window.ObservacoesCampo.abrir(); });
    $('menu-briefing').addEventListener('click', function () { fecharMenu(false); if (window.Briefing) window.Briefing.abrir(); });
    $('menu-acesso').addEventListener('click', function () { fecharMenu(false); if (window.Acesso) window.Acesso.abrir(); });
    $('publico-erro-tentar').addEventListener('click', function () { location.reload(); });
    $('menu-link-comando').addEventListener('click', function () { fecharMenu(false); abrirLinkPublicoComando(); });
    $('btn-pedidos').addEventListener('click', function () { if (window.Acesso) window.Acesso.abrir(); });
    $('comando-chip').addEventListener('click', function () { if (window.Briefing) window.Briefing.abrir(); });
    if (window.AjudaPedidos) window.AjudaPedidos.aoMudar(function () { if (est.op) { atualizarEstados(); if (est.selecionado) atualizarFicha(); } });
    $('visao-3d-fechar').addEventListener('click', fecharRelevo3D);
    $('visao-3d-atualizar').addEventListener('click', function () { adicionarDados3D(); UI.aviso('Posições atualizadas no 3D.', 'ok'); });
    $('ficha-enviar-destino').addEventListener('click', function () { if (est.selecionado) escolherDestino([est.selecionado]); });
    $('ficha-ir-ate').addEventListener('click', function () { if (est.selecionado) abrirRotaAte(est.selecionado); });
    $('barra-apoio-parar').addEventListener('click', pararRotaApoio);
    $('barra-apoio-fechar').addEventListener('click', function () { est.rotaApoioFechada = est.rotaApoio; renderizarBarraApoio(); });
    $('barra-apoio-ver').addEventListener('click', verRotaApoio);
    $('ficha-renomear').addEventListener('click', function () { var p = est.participantes.get(est.selecionado); if (p) renomearParticipante(p); });
    $('ficha-vitima').addEventListener('click', function () { if (est.selecionado) abrirRegistroVitima({ encontrou: est.selecionado, onde: 'quem' }); });
    $('menu-vitima').addEventListener('click', function () { fecharMenu(false); abrirRegistroVitima({}); });
    $('menu-vitima-rapida').addEventListener('click', function () { fecharMenu(false); abrirCadastroRapido(); });
    $('btn-excluir-op').addEventListener('click', function () { excluirOperacao(est.op); });
    document.querySelectorAll('[data-camada]').forEach(function (b) {
      b.addEventListener('click', function () { trocarCamada(b.getAttribute('data-camada')); });
    });
    $('opt-fotos').addEventListener('click', function () { definirPrefMapa('fotos', !est.prefsMapa.fotos); });
    $('opt-relatos').addEventListener('click', function () { definirPrefMapa('relatos', !est.prefsMapa.relatos); });
    $('opt-nomes').addEventListener('click', function () { definirPrefMapa('nomesMapa', !est.prefsMapa.nomesMapa); });
    $('opt-pessoas').addEventListener('click', function () { definirPrefMapa('pessoas', !est.prefsMapa.pessoas); });
    document.querySelectorAll('[data-modo-mapa]').forEach(function (b) {
      b.addEventListener('click', function () { aplicarModoMapa(b.getAttribute('data-modo-mapa')); });
    });
    document.querySelector('#faixa-alerta .faixa-alerta-textos').addEventListener('click', function () {
      var f = $('faixa-alerta');
      f.classList.toggle('aberta');
      this.setAttribute('aria-expanded', String(f.classList.contains('aberta')));
    });
    document.querySelector('#faixa-alerta .faixa-alerta-textos').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.click(); }
    });
    $('alerta-cmd-fechar').addEventListener('click', adiarAlertaParaMim);
    $('alerta-cmd').addEventListener('keydown', function (ev) { if (ev.key === 'Escape') adiarAlertaParaMim(); });
    $('btn-alerta-pendente').addEventListener('click', function () {
      est.alertaAdiadas.clear();
      est.alertaAtual = null;
      mostrarAlertaParaMim();
    });
    $('resumo').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-estado]');
      if (!b) return;
      est.filtroEstado = est.filtroEstado === b.getAttribute('data-estado') ? null : b.getAttribute('data-estado');
      renderizarLista();
    });
    $('opt-coord').addEventListener('change', function () { definirPrefMapa('coord', this.value); if (est.selecionado) atualizarFicha(); });
    $('ficha-estatisticas').addEventListener('click', function () { if (window.Ferramentas && est.selecionado) window.Ferramentas.abrirEstatisticas(est.selecionado); });
    $('ficha-exportar').addEventListener('click', function () { if (window.Ferramentas && est.selecionado) window.Ferramentas.abrirExportar(est.selecionado); });
    $('opt-trilhas').addEventListener('click', function () { definirTodasTrilhas(!todasTrilhasVisiveis()); });
    $('opt-trilhas-discretas').addEventListener('click', function () {
      est.prefsMapa.trilhasDiscretas = !trilhasDiscretas();
      C.local.gravar(CHAVE_PREFS_MAPA, est.prefsMapa);
      estilizarTrilhas();
      atualizarMenu();
    });
    $('menu-diag-gps').addEventListener('click', function () { fecharMenu(false); abrirDiagnosticoGps(); });
    $('menu-minha-trilha').addEventListener('click', function () { fecharMenu(false); alternarMinhaTrilha(); });
    iniciarSecoesMenu();
    // Tema escuro ou claro (Ferramentas → Configurações). Os botões marcam o tema atual e o menu continua aberto.
    document.querySelectorAll('.menu-tema [data-tema]').forEach(function (b) {
      b.addEventListener('click', function () { definirTema(b.getAttribute('data-tema')); });
    });
    atualizarBotoesTema();
    // Lista lateral: ocultar / reabrir
    $('btn-ocultar-lateral').addEventListener('click', function () { definirLateral(false); });
    $('btn-mostrar-lateral').addEventListener('click', function () { definirLateral(true); });
    $('painel-corpo').addEventListener('transitionend', function (ev) {
      if (ev.target === $('painel-corpo') && est.mapa) est.mapa.invalidateSize({ pan: false });
    });
    // Central de comunicação
    $('btn-mensagens').addEventListener('click', function () { if ($('central').hidden) abrirCentral(); else fecharCentral(); });
    $('central-fechar').addEventListener('click', fecharCentral);
    $('aba-msgs').addEventListener('click', function () { mostrarAbaCentral('msgs'); });
    $('aba-fotos').addEventListener('click', function () { mostrarAbaCentral('fotos'); });
    document.querySelectorAll('[data-filtro]').forEach(function (b) {
      b.addEventListener('click', function () { est.centralFiltro = b.getAttribute('data-filtro'); renderizarCentral(); });
    });
    $('form-resposta').addEventListener('submit', enviarResposta);
    $('resposta-texto').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); enviarResposta(ev); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && est.compartilhando) {
        pedirTelaLigada();
        enviarMeuSinal();
        enviarMinhaFila();
      }
      if (document.visibilityState === 'visible' && est.op && est.op.status === 'ativa') verificarPermissaoMinha();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || document.querySelector('.modal-fundo') || document.querySelector('.lightbox')) return;
      if (est.desenho) cancelarDesenho();
      else if (!$('visao-3d').hidden) fecharRelevo3D();
      else if (!$('menu-ferramentas').hidden) fecharMenu(true);
      else if (!$('camadas-painel').hidden) fecharCamadas(true);
      else if (!$('painel-areas').hidden) fecharAreas();
      else if (!$('ficha').hidden) fecharFicha();
      else if (!$('central').hidden) fecharCentral();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') marcarLidasVisiveis();
    });
    document.addEventListener('pointerdown', prepararAudio, { once: true });
    window.addEventListener('hashchange', rotear);
    window.addEventListener('online', function () { if (est.op) { sincronizar(); enviarFilaFotos(); } });
    window.addEventListener('pagehide', function () { if (est.filaMinha) est.filaMinha.persistirPendentes(); });
    window.addEventListener('beforeunload', function (ev) {
      // fotos não enviadas ou pontos de GPS que ainda não estão gravados no aparelho (só na memória)
      if (est.fotosFila.length || (est.filaMinha && est.filaMinha.qtdNaoDuraveis()) || est.bufferMinha.length) { ev.preventDefault(); ev.returnValue = ''; }
    });

    if (!C.configurado) {
      mostrarTela('login');
      erroLogin('O aplicativo não está configurado no servidor (variáveis SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY).');
      $('btn-entrar').disabled = true;
      return;
    }

    // Link público do painel (?p=...): abre sem login, só para visualizar
    var tokenPublico = lerTokenPublico();
    if (tokenPublico) return iniciarPublico(tokenPublico);

    C.cliente.auth.onAuthStateChange(function (evento) {
      if (evento === 'SIGNED_OUT') {
        est.responsavel = null;
        fecharPainel();
        mostrarTela('login');
      }
    });

    // espera os outros scripts da página (perfil-funcoes.js, perfis-acesso.js…): o perfil de funções tem de ser
    // aplicado já no primeiro desenho, mesmo quando a sessão guardada responde antes de a página terminar de carregar
    if (document.readyState === 'loading') await new Promise(function (ok) { document.addEventListener('DOMContentLoaded', ok, { once: true }); });
    try {
      var r = await C.cliente.auth.getSession();
      var sessao = r.data && r.data.session;
      if (sessao && sessao.user && !sessao.user.is_anonymous) await aposLogin(sessao.user);
      else mostrarTela('login');
    } catch (e) {
      mostrarTela('login');
      erroLogin(C.traduzirErro(e));
    }
  }

  function erroLogin(t) {
    $('login-erro').textContent = t || '';
    $('login-erro').hidden = !t;
  }

  async function entrar(ev) {
    ev.preventDefault();
    erroLogin('');
    var email = $('login-email').value.trim();
    var senha = $('login-senha').value;
    if (!email || !senha) return erroLogin('Informe e-mail e senha.');
    var btn = $('btn-entrar');
    btn.disabled = true;
    btn.textContent = 'ENTRANDO…';
    try {
      var r = await C.cliente.auth.signInWithPassword({ email: email, password: senha });
      if (r.error) throw C.criarErro(r.error);
      $('login-senha').value = '';
      await aposLogin(r.data.user);
    } catch (e) {
      erroLogin(e.message || C.traduzirErro(e));
    } finally {
      btn.disabled = false;
      btn.textContent = 'ENTRAR';
    }
  }

  async function aposLogin(usuario) {
    est.usuario = usuario;
    if (window.Tutorial) window.Tutorial.definirUsuario(usuario);
    var resp;
    try {
      // perfil de funções (088) e perfil criado pelo administrador (090); sem as migrações, lê como antes (completo)
      resp = window.PerfilFuncoes ? await window.PerfilFuncoes.carregarResponsavel(C, usuario.id)
        : await C.consultar(C.cliente.from('responsaveis').select('nome,admin,ativo').eq('user_id', usuario.id).maybeSingle());
    } catch (e) {
      mostrarTela('login');
      erroLogin(e.message);
      return;
    }
    if (!resp || resp.ativo === false) {
      $('sem-permissao-texto').textContent = await textoSemAcesso();
      mostrarTela('sem-permissao');
      return;
    }
    est.responsavel = resp;
    if (window.PerfilFuncoes) window.PerfilFuncoes.aplicar(resp);
    $('usuario-nome').textContent = resp.nome + ' · ' + (usuario.email || '') + (resp.admin ? ' · administrador' : '');
    $('btn-responsaveis').hidden = !resp.admin;
    C.sincronizarRelogio();
    rotear();
    // Senha provisória (convite de responsável): o painel só segue depois que a pessoa cria a própria senha
    if (usuario.user_metadata && usuario.user_metadata.senha_provisoria === true) trocarSenhaProvisoria();
  }

  // Primeiro acesso com senha provisória: pede uma senha nova. A janela não fecha sem ela (sem ×, sem Esc).
  function trocarSenhaProvisoria() {
    var s1 = UI.el('input', { classe: 'campo', type: 'password', id: 'prov-senha1', autocomplete: 'new-password', minlength: '8', maxlength: '72', autofocus: true });
    var s2 = UI.el('input', { classe: 'campo', type: 'password', id: 'prov-senha2', autocomplete: 'new-password', minlength: '8', maxlength: '72' });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-primario', type: 'submit', id: 'prov-salvar', texto: 'Salvar nova senha' });
    var form = UI.el('form', { classe: 'form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Crie a sua senha' }, [UI.dica('Você entrou com uma senha provisória, enviada por e-mail. Crie agora uma senha só sua para continuar.')]),
      UI.secao('Nova senha', [
        UI.campo('Nova senha', s1, { para: 'prov-senha1', ajuda: 'Pelo menos 8 caracteres, misturando letras e números.' }),
        UI.campo('Repita a senha', s2, { para: 'prov-senha2' }),
        erro,
      ]),
      UI.rodape([btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      if (s1.value.length < 8) { erro.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; erro.hidden = false; return; }
      if (s1.value !== s2.value) { erro.textContent = 'As duas senhas não são iguais.'; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        var r = await C.cliente.auth.updateUser({ password: s1.value, data: { senha_provisoria: false } });
        if (r.error) throw C.criarErro(r.error);
        fechar();
        UI.aviso('Senha criada. Bem-vindo ao painel.', 'ok');
      } catch (e) {
        erro.textContent = /weak|password/i.test(String(e.original && e.original.message)) ? 'Senha fraca. Use pelo menos 8 caracteres, misturando letras e números.' : e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { travado: true, fecharNoFundo: false });
  }

  // Mensagem de quem entrou mas ainda não tem acesso: pedido pendente, recusado ou desativado.
  var MENSAGEM_SEM_ACESSO = {
    pendente: 'Seu pedido de acesso está aguardando a aprovação de um administrador. Você poderá entrar assim que ele aprovar.',
    recusada: 'Seu pedido de acesso não foi aprovado. Fale com um administrador se acha que é engano.',
    desativado: 'Seu acesso ao painel está desativado. Fale com um administrador.',
  };
  async function textoSemAcesso() {
    var padrao = 'Este usuário não está cadastrado como responsável. Peça ao administrador do sistema para autorizar o seu acesso.';
    try {
      var st = await C.rpc('meu_status_acesso');
      return MENSAGEM_SEM_ACESSO[st && st.status] || padrao;
    } catch (e) {
      return padrao;
    }
  }

  async function sair() {
    fecharPainel();
    try { await C.cliente.auth.signOut(); } catch (e) { /* ignora */ }
    est.responsavel = null;
    location.hash = '';
    mostrarTela('login');
  }

  /* ------------------------------------------------------------------ */
  /* Operações                                                            */
  /* ------------------------------------------------------------------ */
  // Operação encerrada: o painel abre só para visualização (o servidor também recusa alterações, migração 026).
  function podeAlterar() {
    return Boolean(est.op && est.op.status === 'ativa' && !est.op.dados_apagados_em && !est.publico);
  }

  // Link público: a operação chega ao painel com status "encerrada" (assim TODA a edição fica fechada, como numa operação
  // encerrada); o status verdadeiro fica em _statusReal. Esta função diz se a operação está de fato em andamento.
  function operacaoViva() {
    return Boolean(est.op && (est.op.status === 'ativa' || (est.publico && est.op._statusReal === 'ativa')));
  }

  // Os dados ficam guardados depois de encerrar; só saem se a operação for excluída (migração 027).
  // O valor gravado em retencao_horas ficou só para o servidor antigo, antes da migração.
  var RETENCAO_SEGURA_H = 2160;

  function descricaoOp(op) {
    var cad = [window.Cadastro.textoTipo(op), op.acionado_em ? 'acionada ' + window.Cadastro.dataHora(op.acionado_em) : '', op.local_endereco || '']
      .filter(Boolean).join(' · ');
    var t;
    if (op.status === 'ativa') t = 'Ativa desde ' + C.hora(op.criada_em, false);
    else t = 'Encerrada em ' + C.hora(op.encerrada_em, false) + (op.dados_apagados_em ? ' · dados apagados (regra antiga)' : '');
    return (cad ? cad + ' — ' : '') + t;
  }

  // Menu "⋮" da linha: abre as funções disponíveis para aquela linha. Um menu aberto por vez;
  // fecha ao escolher uma função, ao clicar fora ou com Esc.
  var menuLinhaAberto = null;
  function menuLinha(itens) {
    var gatilho = UI.el('button', { classe: 'btn btn-icone', type: 'button', texto: '⋮', title: 'Mais opções', 'aria-label': 'Mais opções', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
    var lista = UI.el('div', { classe: 'menu-linha', role: 'menu', hidden: true }, itens.map(function (it) {
      return UI.el('button', { classe: 'menu-linha-item' + (it.perigo ? ' perigo' : ''), type: 'button', role: 'menuitem', texto: it.texto,
        onclick: function () { fechar(); it.acao(); } });
    }));
    function fechar() {
      lista.hidden = true;
      gatilho.setAttribute('aria-expanded', 'false');
      if (menuLinhaAberto === fechar) menuLinhaAberto = null;
    }
    gatilho.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var abrir = lista.hidden;
      if (menuLinhaAberto) menuLinhaAberto();
      lista.hidden = !abrir;
      gatilho.setAttribute('aria-expanded', String(abrir));
      if (abrir) menuLinhaAberto = fechar;
    });
    return UI.el('div', { classe: 'menu-linha-wrap' }, [gatilho, lista]);
  }

  // Fileira de botões → só os principais ficam à vista; o resto vai para o menu "⋮".
  // Ficam: os `manter` primeiros e Fechar/Cancelar. Os botões só mudam de lugar
  // (mesmos ids e ações); com 1 só sobrando, nada muda.
  function compactarAcoes(caixa, manter) {
    if (!caixa) return caixa;
    manter = manter == null ? 1 : manter;
    var botoes = Array.prototype.filter.call(caixa.children, function (b) { return b.tagName === 'BUTTON' || b.tagName === 'A'; });
    var finais = botoes.filter(function (b) { return /^(Fechar|Cancelar)$/.test(b.textContent.trim()); });
    var mover = botoes.filter(function (b, i) { return i >= manter && finais.indexOf(b) < 0; });
    if (mover.length < 2) return caixa;
    var gatilho = UI.el('button', { classe: 'btn btn-mais-acoes', type: 'button', texto: '⋮ Mais', title: 'Mais ações', 'aria-label': 'Mais ações', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
    var lista = UI.el('div', { classe: 'menu-linha', role: 'menu', hidden: true });
    var wrap = UI.el('div', { classe: 'menu-linha-wrap menu-acoes' }, [gatilho, lista]);
    caixa.insertBefore(wrap, finais[0] || null);
    mover.forEach(function (b) {
      b.classList.add('menu-linha-item');
      if (b.classList.contains('btn-perigo')) b.classList.add('perigo');
      ['btn', 'btn-pequeno', 'btn-escuro', 'btn-ok', 'btn-perigo', 'btn-link'].forEach(function (c) { b.classList.remove(c); });
      b.setAttribute('role', 'menuitem');
      lista.appendChild(b);
    });
    ligarMenuAcoes(wrap);
    return caixa;
  }

  // A lista do menu "⋮" fica presa ao botão, mas sempre dentro da tela: alinha pela borda do
  // botão, encosta na borda da tela se faltar espaço e abre para cima se faltar espaço embaixo.
  function posicionarMenuLinha(lista) {
    var g = lista.parentNode.querySelector('button').getBoundingClientRect();
    var vw = document.documentElement.clientWidth, vh = window.innerHeight, folga = 8;
    var w = lista.offsetWidth, h = lista.offsetHeight;
    var esq = Math.max(folga, Math.min(g.right - w, vw - w - folga));
    var topo = g.bottom + 6;
    if (topo + h > vh - folga) topo = g.top - h - 6;
    lista.style.position = 'fixed';
    lista.style.left = Math.round(esq) + 'px';
    lista.style.top = Math.round(Math.max(folga, topo)) + 'px';
    lista.style.right = lista.style.bottom = 'auto';
  }

  // Liga um menu "⋮" já montado (gatilho + .menu-linha): abre/fecha, um por vez, fecha ao escolher.
  // O gatilho some quando todos os itens estão ocultos.
  function ligarMenuAcoes(wrap) {
    var gatilho = wrap.querySelector('button'), lista = wrap.querySelector('.menu-linha');
    function fechar() {
      lista.hidden = true;
      gatilho.setAttribute('aria-expanded', 'false');
      if (menuLinhaAberto === fechar) menuLinhaAberto = null;
    }
    gatilho.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var abrir = lista.hidden;
      if (menuLinhaAberto) menuLinhaAberto();
      lista.hidden = !abrir;
      gatilho.setAttribute('aria-expanded', String(abrir));
      if (abrir) { menuLinhaAberto = fechar; posicionarMenuLinha(lista); }
    });
    lista.addEventListener('click', function (ev) { if (ev.target.closest('.menu-linha-item')) fechar(); });
    wrap.atualizarGatilho = function () {
      gatilho.hidden = !Array.prototype.some.call(lista.children, function (b) { return !b.hidden; });
    };
    wrap.atualizarGatilho();
    return wrap;
  }

  /* ---------- Itens do mapa: balão no clique, painel no duplo clique / segurar ---------- */
  // Um clique num item do mapa abre um balão pequeno preso a ele (nome e o essencial).
  // O painel lateral (ficha, detalhes) abre com dois cliques, clicar e segurar, ou pelo
  // botão do balão. Na lista lateral um clique continua abrindo direto.
  // Data e hora completas de criação (dia/mês/ano hora:minuto), para os balões e as janelas de detalhe de tudo o que
  // está no mapa (setor, ponto, trilha, foto, relato, áreas). C.hora omite a data quando é de hoje.
  function dataHoraCriacao(v) {
    var ms = C.paraMs(v);
    if (ms == null) return null;
    var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function criadoEm(d, verbo) {
    var t = d && dataHoraCriacao(d.criado_em || d.criada_em || d.registrada_em);
    return t ? (verbo || 'Criado') + ' em ' + t + (d.criado_por_nome ? ' por ' + d.criado_por_nome : '') : null;
  }

  function abrirBalao(latlng, info, detalhes) {
    if (!est.mapa) return;
    var corpo = UI.el('div', { classe: 'balao-corpo' }, [
      UI.el('strong', { classe: 'balao-titulo', texto: info.titulo }),
      info.sub ? UI.el('small', { classe: 'balao-sub', texto: info.sub }) : null,
      info.texto ? UI.el('p', { classe: 'balao-texto', texto: info.texto }) : null,
      info.criado ? UI.el('small', { classe: 'balao-sub balao-criado', texto: info.criado }) : null,
      detalhes ? UI.el('button', { classe: 'balao-detalhes', type: 'button', id: 'balao-detalhes', texto: info.botao || 'Detalhes ›',
        title: 'Dica: dois cliques ou clicar e segurar no mapa abrem direto',
        onclick: function () { est.balaoManterRealce = true; fecharBalao(); detalhes(); } }) : null,
    ].concat((info.extras || []).map(function (x) {
      return UI.el('button', { classe: 'balao-detalhes balao-secundario', type: 'button', id: x.id || null, texto: x.texto,
        onclick: function () { est.balaoManterRealce = true; fecharBalao(); x.acao(); } });
    })));
    if (!est.balao) {
      est.balao = L.popup({ className: 'balao-mapa', closeButton: true, autoPan: true, autoPanPadding: [30, 30], maxWidth: 240, minWidth: 120, offset: [0, -8] });
      // Fechar o balão (no × ou tocando fora) tira o destaque da trilha que ele mostrava. Antes a trilha continuava
      // em destaque depois do ×. Os botões do balão (Detalhes, Ficha…) mantêm o destaque para a janela que abrem.
      est.balao.on('remove', function () {
        var realce = est.balaoRealce, manter = est.balaoManterRealce;
        est.balaoManterRealce = false;
        setTimeout(function () {
          if (manter || !realce || !est.mapa || est.mapa.hasLayer(est.balao)) return;
          if (est.trilhaRealce === realce) realcarTrilha(null);
        }, 0);
      });
    }
    est.balao.setLatLng(latlng).setContent(corpo);
    est.balao.options.offset = L.point(0, info.deslocY || -8);
    est.balao.openOn(est.mapa);
    est.balaoRealce = est.trilhaRealce || null;   // a trilha que este balão destacou (se for de trilha)
  }

  function fecharBalao() {
    if (est.balao && est.mapa && est.mapa.hasLayer(est.balao)) est.mapa.closePopup(est.balao);
  }

  // o: { info: fn(ev) → {titulo, sub, texto, deslocY}, detalhes: fn(ev), noDesenho: fn(ev) (durante um desenho) }
  var TEMPO_SEGURAR_MS = 550;
  var segurar = { timer: null, inicio: null };
  function cancelarSegurar() { clearTimeout(segurar.timer); segurar.timer = null; }
  // ligado uma vez no mapa: arrastar ou dar zoom cancela o "segurar"
  function ligarSegurarNoMapa(mapa) {
    mapa.on('mousemove', function (ev) { if (segurar.timer && segurar.inicio && ev.containerPoint.distanceTo(segurar.inicio) > 8) cancelarSegurar(); });
    mapa.on('movestart zoomstart mouseup', cancelarSegurar);
  }

  function ligarCliquesMapa(camada, o) {
    var segurou = false;
    function abrirDetalhes(ev) {
      cancelarSegurar(); fecharBalao();
      var itens = o.sobrepostos ? o.sobrepostos(ev.latlng) : null;
      // vários no mesmo ponto: abre o que o toque escolheu (o menor, ou o de baixo depois de tocar de novo)
      if (itens && itens.length > 1) { itens[sobrepostoAtual(ev, itens)].abrir(); return; }
      o.detalhes(ev);
    }
    function marcarSegurou() { segurou = true; setTimeout(function () { segurou = false; }, 1200); }
    camada.on('click', function (ev) {
      L.DomEvent.stopPropagation(ev);
      if (est.desenho) { if (o.noDesenho) o.noDesenho(ev); return; }
      if (segurou) { segurou = false; return; }   // o clique que termina o "segurar"
      var itens = o.sobrepostos ? o.sobrepostos(ev.latlng) : null;
      if (itens && itens.length > 1) { abrirSobreposto(ev, itens); return; }   // vários no mesmo ponto: o menor (tocar de novo: o de baixo)
      var info = o.info(ev);
      abrirBalao(info.latlng || ev.latlng, info, function () { o.detalhes(ev); });
    });
    camada.on('dblclick', function (ev) {
      L.DomEvent.stopPropagation(ev);   // não dá zoom no mapa
      if (ev.originalEvent) L.DomEvent.preventDefault(ev.originalEvent);
      if (est.desenho) return;
      abrirDetalhes(ev);
    });
    camada.on('contextmenu', function (ev) {   // toque longo (celular) ou botão direito
      L.DomEvent.stopPropagation(ev);
      if (ev.originalEvent) L.DomEvent.preventDefault(ev.originalEvent);
      if (est.desenho) return;
      marcarSegurou();
      abrirDetalhes(ev);
    });
    camada.on('mousedown', function (ev) {   // clicar e segurar com o mouse
      if (est.desenho || (ev.originalEvent && ev.originalEvent.button !== 0)) return;
      cancelarSegurar();
      segurar.inicio = ev.containerPoint;
      segurar.timer = setTimeout(function () { segurar.timer = null; marcarSegurou(); abrirDetalhes(ev); }, TEMPO_SEGURAR_MS);
    });
    camada.on('mouseup mouseout', cancelarSegurar);
    return camada;
  }

  document.addEventListener('click', function (ev) {
    if (menuLinhaAberto && !ev.target.closest('.menu-linha-wrap')) menuLinhaAberto();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && menuLinhaAberto) menuLinhaAberto();
    if (ev.key === 'Escape' && est.trilhaRealce && !document.querySelector('.modal-fundo')) realcarTrilha(null);
  });

  function abrirOperacao(op) {
    location.hash = '#op=' + op.id;
  }

  function mostrarOperacoes() {
    mostrarTela('operacoes');
    aplicarVista();
  }

  // Vista da tela inicial: "dashboard" (painel de estatísticas) ou "lista" (operações). Fica salva neste navegador.
  // Dashboard geral escondido pelo perfil de funções: abre a lista.
  function vistaAtual() {
    var v;
    try { v = localStorage.getItem('gbs.vista'); } catch (e) { v = null; }
    var semDash = window.PerfilFuncoes && !window.PerfilFuncoes.ve(est.responsavel, 'dashboard-geral-ver');
    return v === 'lista' || semDash ? 'lista' : 'dashboard';
  }

  function setVista(nome) {
    try { localStorage.setItem('gbs.vista', nome); } catch (e) { /* sem armazenamento: vale só nesta tela */ }
    aplicarVista();
  }

  function aplicarVista() {
    var dash = vistaAtual() === 'dashboard';
    $('vista-dashboard').hidden = !dash;
    $('vista-lista').hidden = dash;
    $('vista-btn-dashboard').setAttribute('aria-selected', String(dash));
    $('vista-btn-lista').setAttribute('aria-selected', String(!dash));
    if (dash) {
      if (window.Dashboard) window.Dashboard.geral($('estudos-geral-corpo'));
    } else {
      carregarListaOperacoes();
    }
  }

  // Usuários (Menu › Usuários, só administrador): abas Responsáveis e Perfis e permissões (perfis-acesso.js)
  function abaConfig(nome) {
    var perfis = nome === 'perfis';
    $('cfg-responsaveis').hidden = perfis;
    $('cfg-perfis').hidden = !perfis;
    $('cfg-btn-responsaveis').setAttribute('aria-selected', String(!perfis));
    $('cfg-btn-perfis').setAttribute('aria-selected', String(perfis));
    if (perfis) {
      if (window.PerfisAcesso) window.PerfisAcesso.montar($('perfis-corpo'));
      else $('perfis-corpo').textContent = 'Não foi possível abrir agora. Recarregue a página.';
    }
  }

  function abrirMenuTopo(aberto) {
    $('menu-topo-lista').hidden = !aberto;
    $('btn-menu-topo').setAttribute('aria-expanded', String(aberto));
  }

  async function carregarListaOperacoes() {
    var ul = $('lista-ops');
    ul.innerHTML = '<li class="muted">Carregando…</li>';
    var ops;
    try {
      // select('*'): funciona com ou sem as colunas do cadastro (migração 007)
      ops = await C.consultar(
        C.cliente.from('operacoes')
          .select('*')
          .order('criada_em', { ascending: false })
          .limit(100)
      );
    } catch (e) {
      ul.innerHTML = '';
      ul.appendChild(UI.el('li', { classe: 'erro-form', texto: e.message }));
      return;
    }
    // Administrador vê todas as operações: mostra quem criou cada uma (nomes só para o admin).
    var admin = Boolean(est.responsavel && est.responsavel.admin);
    $('ops-titulo').textContent = admin ? 'Operações (todas)' : 'Minhas operações';
    $('ops-criador').hidden = !admin;
    var nomes = {};
    if (admin) {
      try {
        ((await C.rpc('admin_listar_responsaveis', {})) || []).forEach(function (r) { nomes[r.user_id] = r.nome; });
      } catch (e) { /* sem os nomes, a lista segue sem o "criada por" */ }
    }
    est.listaOps = ops;
    est.nomesCriadores = nomes;
    renderizarOperacoes();
  }

  // Sem acento e sem maiúsculas: "petropolis" encontra "Petrópolis".
  function semAcento(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  // Filtros da lista de operações (sobre o que já foi carregado, sem nova consulta).
  function filtrarOperacoes(ops) {
    var busca = semAcento($('ops-busca').value.trim());
    var situacao = $('ops-situacao').value;
    var criador = $('ops-criador').hidden ? '' : $('ops-criador').value;
    var dias = Number($('ops-periodo').value) || 0;
    var agora = Date.now();
    return ops.filter(function (op) {
      if (busca && semAcento([op.codigo, op.local_endereco, op.descricao].join(' ')).indexOf(busca) === -1) return false;
      if (situacao && op.status !== situacao) return false;
      if (criador === 'eu' && op.responsavel_id !== est.usuario.id) return false;
      if (criador === 'outros' && op.responsavel_id === est.usuario.id) return false;
      if (dias) {
        var ref = C.paraMs(op.acionado_em || op.criada_em);
        if (!ref || agora - ref > dias * 86400000) return false;
      }
      return true;
    });
  }

  function renderizarOperacoes() {
    var ul = $('lista-ops');
    var todas = est.listaOps || [];
    var ops = filtrarOperacoes(todas);
    var admin = Boolean(est.responsavel && est.responsavel.admin);
    var nomes = est.nomesCriadores || {};
    ul.innerHTML = '';
    var vazio = !todas.length ? 'Nenhuma operação criada ainda.' : !ops.length ? 'Nenhuma operação com esses filtros.' : '';
    $('ops-vazio').textContent = vazio;
    $('ops-vazio').hidden = !vazio;
    $('ops-contagem').textContent = !todas.length ? '' : ops.length === todas.length
      ? todas.length + (todas.length === 1 ? ' operação' : ' operações')
      : ops.length + ' de ' + todas.length + ' operações';
    ops.forEach(function (op) {
      var selo = op.status === 'ativa'
        ? UI.el('span', { classe: 'selo selo-ok', texto: 'Ativa' })
        : op.arquivada_em
          ? UI.el('span', { classe: 'selo selo-neutro', title: 'Encerrada e arquivada em ' + C.hora(op.arquivada_em) + ': consulta pelo arquivo da operação', texto: 'Arquivada' })
          : UI.el('span', { classe: 'selo selo-neutro', texto: 'Encerrada' });
      // Encerrada também abre (só visualização), inclusive depois da retenção (cadastro, diário e relatórios)
      var semPainel = false;
      var funcoes = [];
      funcoes.push({ texto: op.status === 'ativa' ? 'Abrir painel' : 'Ver painel (só leitura)', acao: function () { abrirOperacao(op); } });
      if (window.Relatorio) {
        funcoes.push({ texto: 'IPO (Diário)', acao: function () { window.Relatorio.abrirDiario(op); } });
        funcoes.push({ texto: 'Relatórios (diário, comando e final)', acao: function () { window.Relatorio.abrirRelatoriosOperacao(op); } });
      }
      // Operação antiga (só com o nome): continua válida; o painel sugere completar.
      var incompleta = 'tipo' in op && window.Cadastro.incompleto(op);
      if (incompleta) funcoes.push({ texto: 'Completar cadastro', acao: function () { window.Cadastro.abrirDados(op, { aoSalvar: function () { mostrarOperacoes(); } }); } });
      if (op.status === 'ativa') funcoes.push({ texto: 'Encerrar operação', perigo: true, acao: function () { encerrarPelaLista(op); } });
      if (podeRetomar(op)) funcoes.push({ texto: '↺ Retomar operação', acao: function () { retomarOperacao(op); } });
      if (podeArquivar(op)) funcoes.push({ texto: 'Arquivar agora (liberar espaço)', acao: function () { arquivarOperacao(op); } });
      if (podeExcluir(op)) funcoes.push({ texto: 'Excluir operação', perigo: true, acao: function () { excluirOperacao(op); } });
      var acoes = UI.el('div', { classe: 'op-acoes' }, funcoes.length ? [menuLinha(funcoes)] : []);
      var deEquipe = est.usuario && op.responsavel_id !== est.usuario.id
        ? UI.el('span', { classe: 'selo selo-responsavel', title: 'Você foi adicionado como responsável', texto: 'Equipe' }) : null;
      var seloIncompleto = incompleta ? UI.el('span', { classe: 'selo selo-alerta', title: 'Falta tipo e/ou data e hora do acionamento', texto: 'Cadastro incompleto' }) : null;
      var li = UI.el('li', { classe: semPainel ? '' : 'clicavel', tabindex: semPainel ? null : '0' }, [
        UI.el('div', { classe: 'op-info' }, [
          UI.el('strong', null, [op.codigo + ' ', selo, deEquipe ? ' ' : null, deEquipe, seloIncompleto ? ' ' : null, seloIncompleto]),
          UI.el('span', { texto: descricaoOp(op) }),
          admin && op.responsavel_id !== est.usuario.id ? UI.el('span', { classe: 'muted', texto: 'Criada por ' + (nomes[op.responsavel_id] || 'outro responsável') }) : null,
        ]),
        acoes,
      ]);
      // clicar na linha abre o painel (os ícones têm a própria ação)
      if (!semPainel) {
        li.addEventListener('click', function (ev) { if (!ev.target.closest('button')) abrirOperacao(op); });
        li.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target === li) abrirOperacao(op); });
      }
      ul.appendChild(li);
    });
  }

  // "+ Nova operação": o cadastro abre num modal (a lista de operações fica limpa).
  function abrirNovaOperacao() {
    var codigo = UI.el('input', { classe: 'campo', id: 'nova-codigo', maxlength: '80', required: true, autocomplete: 'off', placeholder: 'Ex.: BUSCA SERRA AZUL 09/10' });
    var campos = window.Cadastro.camposOperacao(null, { inicial: true, prefixo: 'nova' });
    var vitimas = secaoVitimasNovaOp();
    var erro = UI.el('p', { classe: 'erro-form', id: 'nova-erro', role: 'alert', hidden: true });
    var status = UI.el('div', { classe: 'nova-op-status', id: 'nova-status', role: 'status', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-primario', type: 'submit', id: 'btn-criar', texto: 'Criar operação' });
    var cancelar = UI.el('button', { classe: 'btn', type: 'button', id: 'nova-cancelar', texto: 'Cancelar', onclick: function () { fechar(); } });
    var dadosOp = UI.el('fieldset', { classe: 'nova-op-dados', id: 'nova-op-dados' }, [
      UI.el('div', { classe: 'nova-op-linha' }, [
        UI.campo('Nome ou código *', codigo, { para: 'nova-codigo', largo: true, dica: 'Só o nome é obrigatório. O resto do cadastro vai depois, em Dados da operação. Os dados ficam guardados até a exclusão da operação.' }),
      ]),
      campos.elemento,
    ]);
    // Colar texto do caso / Preencher por voz (o microfone só aparece se o navegador tem reconhecimento de voz):
    // a IA preenche, a pessoa confere e cria.
    var voz = window.VozOperacao ? window.VozOperacao.montar({
      naturezas: window.Ipo ? window.Ipo.NATUREZAS : [],
      aoPreencher: function (cp) {
        var n = 0;
        if (cp.codigo) { codigo.value = String(cp.codigo).slice(0, 80); codigo.classList.add('campo-preenchido-ia'); n++; }
        n += campos.preencher ? campos.preencher(cp) : 0;
        (cp.vitimas || []).forEach(function (v) { vitimas.adicionarCom(v); n++; });
        return n;
      },
    }) : null;
    var form = UI.el('form', { classe: 'form-nova-op form-padrao', id: 'form-nova', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Nova operação' }),
      voz,
      vitimas.elemento,
      dadosOp,
      status,
      erro,
      UI.rodape([cancelar, btn]),
    ]);
    // mexeu no campo preenchido pela voz: tira a marca amarela
    form.addEventListener('input', function (ev) { if (ev.target && ev.target.classList) ev.target.classList.remove('campo-preenchido-ia'); });
    form.addEventListener('change', function (ev) { if (ev.target && ev.target.classList && ev.isTrusted) ev.target.classList.remove('campo-preenchido-ia'); });
    // ctx.op: a operação já criada (a partir daí o formulário só tenta salvar as vítimas que faltam)
    var ctx = { op: null, foi: false };
    function irParaOperacao() {
      if (ctx.foi || !ctx.op) return;
      ctx.foi = true;
      est.abrirConvite = true;
      location.hash = '#op=' + ctx.op.id;
    }
    form.addEventListener('submit', function (ev) {
      criarOperacao(ev, { codigo: codigo, campos: campos, vitimas: vitimas, dadosOp: dadosOp, erro: erro, status: status, btn: btn, cancelar: cancelar, ctx: ctx,
        fechar: function () { fechar(true); }, irParaOperacao: irParaOperacao });
    });
    // Fechar depois de criada (Esc, "Seguir sem elas"…) sempre leva à operação: nada se perde.
    var fechar = UI.abrirModal(form, { fecharNoFundo: false, aoFechar: function () { if (voz && voz.pararDeOuvir) voz.pararDeOuvir(); irParaOperacao(); } });
    setTimeout(function () { codigo.focus(); }, 40);
  }

  // Vítimas cadastradas junto com a operação: os mesmos campos e a mesma validação da
  // ficha (Cadastro.camposVitima). Nada é salvo antes de a operação existir.
  function secaoVitimasNovaOp() {
    var itens = [];
    var seq = 0;
    var lista = UI.el('div', { classe: 'nova-vitimas-lista', id: 'nova-vitimas-lista' });
    var qtd = UI.el('span', { classe: 'nova-vitimas-qtd', id: 'nova-vitimas-qtd' });
    var add = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'nova-add-vitima', texto: '+ Adicionar vítima' });
    var caixa = UI.el('details', { classe: 'nova-vitimas', id: 'nova-vitimas' }, [
      UI.el('summary', null, [UI.el('span', { texto: 'Vítimas' }), qtd]),
      UI.el('div', { classe: 'nova-vitimas-corpo' }, [
        lista,
        UI.el('div', { classe: 'nova-vitimas-acoes' }, [add]),
      ]),
    ]);
    function renumerar() {
      itens.forEach(function (it, i) { it.titulo.textContent = 'Vítima ' + (i + 1); });
      qtd.textContent = itens.length ? String(itens.length) : '';
    }
    function adicionar() {
      seq += 1;
      var campos = window.Cadastro.camposVitima(null, 'nova-vitima-' + seq);
      var it = { campos: campos, salva: false };
      it.titulo = UI.el('strong');
      it.estado = UI.el('small', { classe: 'nova-vitima-estado muted' });
      it.remover = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Remover', onclick: async function () {
        if (it.salva) return;
        var nomeDigitado = it.campos.nome.value.trim();
        if (nomeDigitado) {
          var ok = await UI.confirmar({ titulo: 'Descartar a vítima "' + nomeDigitado + '"?', texto: 'A ficha ainda não foi salva: o que foi digitado nela se perde.', ok: 'Descartar', perigo: true });
          if (!ok) return;
        }
        itens = itens.filter(function (x) { return x !== it; });
        it.bloco.remove();
        renumerar();
        add.focus();
      } });
      it.bloco = UI.el('div', { classe: 'nova-vitima' }, [
        UI.el('div', { classe: 'nova-vitima-topo' }, [UI.el('div', null, [it.titulo, ' ', it.estado]), it.remover]),
      ].concat(campos.elementos));
      itens.push(it);
      lista.appendChild(it.bloco);
      renumerar();
      caixa.open = true;
      campos.nome.focus();
    }
    add.addEventListener('click', adicionar);
    return {
      elemento: caixa,
      // "Preencher por voz": uma ficha nova já preenchida com o que foi dito (para conferir)
      adicionarCom: function (d) { adicionar(); var it = itens[itens.length - 1]; if (it && it.campos.preencher) it.campos.preencher(d); },
      itens: function () { return itens.slice(); },
      pendentes: function () { return itens.filter(function (it) { return !it.salva; }); },
      // null = todas certas; senão o texto do erro (o foco vai para o campo)
      validar: function () {
        for (var i = 0; i < itens.length; i++) {
          var it = itens[i];
          if (it.salva) continue;
          var inv = it.campos.validar(it.campos.ler());
          if (inv) { caixa.open = true; inv.campo.focus(); return 'Vítima ' + (i + 1) + ': ' + inv.texto; }
        }
        return null;
      },
      marcar: function (it, situacao, texto) {
        it.bloco.classList.toggle('salva', situacao === 'salva');
        it.bloco.classList.toggle('falhou', situacao === 'falhou');
        it.estado.textContent = texto || '';
        if (situacao === 'salva') { it.salva = true; it.campos.bloquear(true); it.remover.hidden = true; }
      },
    };
  }

  async function criarOperacao(ev, f) {
    ev.preventDefault();
    var erro = f.erro;
    erro.hidden = true;
    var btn = f.btn;
    if (!f.ctx.op) {
      var codigo = f.codigo.value.trim();
      if (codigo.length < 2) {
        erro.textContent = 'Informe o nome ou código da operação.';
        erro.hidden = false;
        f.codigo.focus();
        return;
      }
      var dados;
      try {
        dados = f.campos.ler();
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
        return;
      }
      // as vítimas são conferidas ANTES de criar: um erro de digitação não deixa operação pela metade
      var invalida = f.vitimas.validar();
      if (invalida) { erro.textContent = invalida; erro.hidden = false; return; }
      btn.disabled = true;
      var args = { p_codigo: codigo, p_retencao_horas: RETENCAO_SEGURA_H, p_dados: dados };
      try {
        var op;
        try {
          op = await C.rpc('criar_operacao', args);
        } catch (e1) {
          if (e1.codigo !== 'funcao_ausente') throw e1;
          // banco sem a migração 007: cria só com o nome (o cadastro fica para depois)
          delete args.p_dados;
          op = await C.rpc('criar_operacao', args);
          UI.aviso('Operação criada só com o nome: o servidor ainda não tem o cadastro completo (migração 007).', 'erro', 9000);
        }
        f.ctx.op = op;
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
        btn.disabled = false;
        return;
      }
      // a partir daqui a operação existe: os dados dela não são mais editáveis neste modal
      f.dadosOp.disabled = true;
    } else {
      var invalida2 = f.vitimas.validar();
      if (invalida2) { erro.textContent = invalida2; erro.hidden = false; return; }
      btn.disabled = true;
    }
    var falhas = await salvarVitimasNovaOp(f.ctx.op, f.vitimas);
    var salvas = f.vitimas.itens().filter(function (it) { return it.salva; }).length;
    if (!falhas.length) {
      f.fechar();
      if (salvas) UI.aviso('Operação criada com ' + salvas + (salvas > 1 ? ' fichas de vítima.' : ' ficha de vítima.'), 'ok');
      f.irParaOperacao();
      return;
    }
    // Operação criada, mas alguma ficha falhou: o modal fica aberto só para as vítimas.
    f.status.hidden = false;
    f.status.innerHTML = '';
    f.status.appendChild(UI.el('p', { classe: 'nota', texto: 'A operação "' + f.ctx.op.codigo + '" foi criada' + (salvas ? ' e ' + salvas + (salvas > 1 ? ' fichas foram salvas' : ' ficha foi salva') : '') +
      '. ' + (falhas.length > 1 ? falhas.length + ' fichas não foram salvas' : '1 ficha não foi salva') + ': ' + falhas[0] +
      '. Tente de novo ou siga sem elas (dá para cadastrar depois em Ferramentas → Vítimas).' }));
    btn.textContent = 'Tentar salvar de novo';
    btn.disabled = false;
    f.cancelar.textContent = 'Seguir sem elas';
  }

  // Salva, uma por vez, as fichas que ainda não foram salvas. Uma ficha salva nunca é
  // reenviada; antes de repetir, confere no servidor se a tentativa anterior já gravou
  // (resposta perdida por falta de sinal) para não duplicar.
  async function salvarVitimasNovaOp(op, vitimas) {
    var pend = vitimas.pendentes();
    var falhas = [];
    if (!pend.length) return falhas;
    var existentes = [];
    if (pend.some(function (it) { return it.tentou; })) {
      try {
        existentes = (await C.consultar(C.cliente.from('vitimas').select('id,nome,idade,caracteristicas,roupas,observacoes,nascimento,sexo,origem,perfil').eq('operacao_id', op.id))) || [];
      } catch (e) { existentes = []; }
    }
    function igual(a, b) {
      return a.nome === b.nome && (a.idade == null ? null : Number(a.idade)) === b.idade && (a.caracteristicas || '') === b.caracteristicas &&
        (a.roupas || '') === b.roupas && (a.observacoes || '') === b.observacoes && (a.nascimento || null) === (b.nascimento || null) &&
        (a.sexo || null) === (b.sexo || null) && (a.origem || '') === (b.origem || '') && JSON.stringify(a.perfil || []) === JSON.stringify(b.perfil || []);
    }
    for (var i = 0; i < pend.length; i++) {
      var it = pend[i];
      var dados = it.campos.ler();
      var ja = it.tentou ? existentes.findIndex(function (x) { return igual(x, dados); }) : -1;
      if (ja >= 0) {
        existentes.splice(ja, 1);
        vitimas.marcar(it, 'salva', '✓ salva');
        continue;
      }
      vitimas.marcar(it, null, 'salvando…');
      it.tentou = true;
      try {
        var salva = await C.rpc('salvar_vitima', { p_operacao: op.id, p_id: null, p_dados: dados });
        if (dados.ulv_lat != null) { try { await window.Cadastro.gravarUlvDaFicha(salva, dados, {}); } catch (e) { /* a ficha vale; o local se completa na ficha */ } }
        if (dados.documento) { try { await window.Cadastro.gravarDocumentoVitima(op, salva.id, dados.documento); } catch (e) { /* a ficha vale; o documento se completa na ficha */ } }
        var arq = it.campos.arquivo();
        if (arq) {
          try {
            await window.Cadastro.subirFoto(op, salva, arq);
          } catch (e) {
            vitimas.marcar(it, 'salva', '✓ salva · foto não enviada: ' + e.message);
            continue;
          }
        }
        vitimas.marcar(it, 'salva', '✓ salva');
      } catch (e) {
        vitimas.marcar(it, 'falhou', '✕ não salva');
        falhas.push(e.message);
      }
    }
    return falhas;
  }

  // Ferramentas → Dados da operação (ver e editar o cadastro e o GPS).
  // Dashboard da operação (menu Operação): números desta operação, sem dados pessoais.
  function abrirDashboardOperacao() {
    if (!est.op || !window.Dashboard) return;
    var corpo = UI.el('div', { classe: 'estudo-operacao', id: 'estudo-operacao' });
    // Como no Dashboard geral: numa janela própria (ou outro monitor), com as operações noutra janela.
    var novaJanela = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'dash-op-nova-janela', texto: '↗ Abrir em outra janela',
      title: 'Abre só o dashboard desta operação numa janela própria, para deixar o mapa em outra',
      onclick: function () { window.Dashboard.abrirJanela(est.op.id); } });
    var linkPublico = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'dash-op-link-publico', texto: '🔗 Link público',
      title: 'Link para acompanhar a operação sem login, só visualização (sem nomes)', onclick: abrirLinkPublicoDashboard });
    var fechar = UI.abrirModal(UI.el('div', { classe: 'detalhe-operacao modal-dashboard' }, [
      UI.el('div', { classe: 'modal-dashboard-topo' }, [
        UI.el('h2', { id: 'modal-titulo', texto: 'Dashboard da operação · ' + est.op.codigo }),
        UI.el('div', { classe: 'dash-acoes' }, [
          podeAlterar() ? linkPublico : null,
          novaJanela,
          UI.el('button', { classe: 'btn btn-pequeno', type: 'button', 'aria-label': 'Fechar', texto: 'Fechar', onclick: function () { fechar(); } }),
        ]),
      ]),
      corpo,
    ]));
    // ações dos detalhes do dashboard: fecham as janelas e levam ao lugar certo do painel
    window.Dashboard.operacao(est.op, corpo, { resumo: resumoOperacao, acoes: {
      verPessoa: function (id) { UI.fecharTodos(); selecionar(id); },
      verSetor: function (id) { var s = est.setores.get(id); UI.fecharTodos(); if (s) verSetorNoMapa(s.d); },
      abrirCentral: function (aba) { UI.fecharTodos(); abrirCentral(aba); },
      abrirRelato: function (id) { UI.fecharTodos(); abrirRelato(id); },
      abrirDiario: function () { UI.fecharTodos(); if (window.Relatorio && est.op) window.Relatorio.abrirDiario(est.op); },
    } });
  }


  /* ------------------------------------------------------------------ */
  /* Link público do painel do comando (migração 069)                     */
  /* ------------------------------------------------------------------ */
  // Quem abre o link não faz login e só visualiza. O servidor entrega um documento com o que o mapa precisa (sem CPF,
  // celular, mensagens, fotos, diário nem vítimas; nomes só se o responsável deixou). Ele é registrado em
  // js/arquivo-local.js e o painel lê tudo dali, como numa operação arquivada. A cada LIM_PUBLICO_MS o documento é
  // atualizado (posições novas e demais tabelas) e a conferência de sempre (sincronizar) refaz o mapa.
  var LIM_PUBLICO_MS = 10000;

  function lerTokenPublico() {
    var v = new URLSearchParams(location.search).get('p') || new URLSearchParams(location.hash.replace(/^#/, '')).get('p') || '';
    v = v.trim().toLowerCase();
    return /^[0-9a-f]{48}$/.test(v) ? v : null;
  }

  function urlComandoPublico(token) { return location.origin + '/comando.html?p=' + token; }

  async function iniciarPublico(token) {
    document.body.classList.add('modo-publico');
    C.definirSomenteLeitura(true);
    est.publico = { token: token, op: null, posicoesAte: 0, timer: null, falhas: 0, nomes: false, atualizando: false };
    est.responsavel = { nome: 'Visitante', admin: false, ativo: true };
    mostrarTela('painel');
    carregandoPainel(true);
    try {
      await carregarDocPublico(true);
    } catch (e) {
      carregandoPainel(false);
      mostrarErroPublico(e);
      return;
    }
    await abrirPainelPublico();
  }

  // Chamada ao servidor com novas tentativas quando ele demora ou a conexão oscila (o link público é aberto por
  // visitantes, com tempo-limite curto no servidor).
  async function rpcPublico(nome, args) {
    var ultimo;
    for (var i = 0; i < 4; i++) {
      try { return await C.rpc(nome, args, 60000); }
      catch (e) {
        ultimo = e;
        if (!e || !e.rede) throw e;
        await new Promise(function (ok) { setTimeout(ok, 1500 * (i + 1)); });
      }
    }
    throw ultimo;
  }

  var SEM_POSICOES = 9007199254740991;   // "depois do maior id possível": o documento vem sem posições
  async function carregarDocPublico(primeira) {
    var pub = est.publico;
    var doc;
    if (primeira && !pub.semPartes) {
      // Migração 072: o documento vem sem posições e elas chegam em partes (operações grandes passavam do
      // tempo-limite do servidor numa carga só e o link aparecia como "sem conexão").
      doc = await rpcPublico('comando_publico', { p_token: pub.token, p_desde: SEM_POSICOES });
      if (!doc || !doc.tabelas || !doc.operacao) throw C.criarErro({ message: 'link_publico_comando_invalido' });
      var lista = [], depois = 0, ate = Number(doc.posicoes_ate) || 0;
      try {
        while (depois < ate) {
          var parte = await rpcPublico('comando_publico_posicoes', { p_token: pub.token, p_depois_de: depois, p_limite: 5000 });
          if (!parte || !Array.isArray(parte.posicoes)) throw C.criarErro({ message: 'funcao_ausente' });
          parte.posicoes.forEach(function (x) { lista.push(x); });
          depois = Number(parte.ultimo) || ate;
          textoCarregandoPublico(lista.length, ate);
          if (parte.fim) break;
        }
        doc.tabelas.posicoes = lista;
        doc.incremental = false;
      } catch (e) {
        if (e.codigo !== 'funcao_ausente') throw e;
        pub.semPartes = true;   // banco sem a 072: carga de uma vez, como antes
        doc = null;
      }
    }
    if (!doc) doc = await rpcPublico('comando_publico', { p_token: pub.token, p_desde: primeira ? null : pub.posicoesAte });
    if (!doc || !doc.tabelas || !doc.operacao) throw C.criarErro({ message: 'link_publico_comando_invalido' });
    if (doc.agora) C.definirRelogioServidor(C.paraMs(doc.agora));
    pub.nomes = Boolean(doc.nomes);
    if (primeira) {
      var op = Object.assign({}, doc.operacao, { _statusReal: doc.operacao.status, status: 'encerrada' });
      doc.tabelas.operacoes = [op];
      window.ArquivoLocal.registrar(op.id, doc, { operacao: op });
      pub.op = op;
    } else {
      window.ArquivoLocal.mesclarPublico(pub.op.id, doc);
    }
    pub.posicoesAte = Math.max(pub.posicoesAte, Number(doc.posicoes_ate) || 0);
    return doc;
  }

  function textoCarregandoPublico(n, total) {
    var c = $('painel-carregando');
    var t = c && c.querySelector('.painel-carregando-txt');
    if (t) t.textContent = 'Carregando as trilhas… ' + n.toLocaleString('pt-BR') + ' posições';
  }

  function mostrarErroPublico(e) {
    var pub = est.publico;
    if (pub && pub.timer) clearInterval(pub.timer);
    var invalido = e && (e.codigo === 'link_publico_comando_invalido' || /link_publico_comando_invalido/.test(String(e.message)));
    $('publico-erro-texto').textContent = invalido ? C.traduzirErro({ message: 'link_publico_comando_invalido' })
      : e && e.codigo === 'servidor_demorou' ? 'O servidor demorou demais para montar o painel (a internet está funcionando). Recarregue a página em instantes.'
      : (e && e.rede ? 'Sem conexão com a internet. Conecte-se e recarregue a página.' : 'Não foi possível abrir este link agora: ' + ((e && e.message) || 'erro desconhecido') + '.');
    mostrarTela('publico-erro');
  }

  async function abrirPainelPublico() {
    var pub = est.publico;
    fecharPainel();
    mostrarTela('painel');
    carregandoPainel(true);
    est.op = pub.op;
    avaliarGaveta();
    aplicarLateral(false);
    renderizarCabecalho();
    criarMapa();
    desenharLocalOp();
    enquadrarAoAbrir(false);
    atualizarChipDeslocamento();
    await carregarTudo();
    est.tempoReal = 'ok';
    est.timerStatus = setInterval(vigiarEstados, 2000);
    clearInterval(est.timerFadiga);
    est.timerFadiga = setInterval(function () { if (operacaoViva()) { renderizarLista(); if (est.selecionado) atualizarFicha(); } }, 60000);
    pub.timer = setInterval(atualizarPublico, LIM_PUBLICO_MS);
    atualizarPilula();
    carregandoPainel(false);
  }

  async function atualizarPublico() {
    var pub = est.publico;
    if (!pub || pub.atualizando || document.hidden || !est.op) return;
    pub.atualizando = true;
    var vivaAntes = operacaoViva();
    try {
      await carregarDocPublico(false);
      pub.falhas = 0;
      est.tempoReal = 'ok';
      await sincronizar();
      if (operacaoViva() !== vivaAntes) { renderizarCabecalho(); est.listaSuja = true; renderizarLista(); }
    } catch (e) {
      if (e && (e.codigo === 'link_publico_comando_invalido' || /link_publico_comando_invalido/.test(String(e.message)))) {
        fecharPainel();
        mostrarErroPublico(e);
        return;
      }
      pub.falhas++;
      est.tempoReal = pub.falhas >= 2 ? 'falha' : 'ok';
    } finally {
      pub.atualizando = false;
      atualizarPilula();
    }
  }

  // Ferramentas → Link público do painel (só quem pode alterar a operação): liga, troca, desliga e escolhe mostrar os nomes.
  function abrirLinkPublicoComando() {
    var op = est.op;
    if (!op || !podeAlterar()) return;
    var corpo = UI.el('div');
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Link público do painel' }),
      UI.dica('Quem abre o link vê o mapa desta operação ao vivo, sem entrar no sistema e sem poder alterar nada: pessoas, trilhas, setores, pontos, grupos e áreas. Não aparecem CPF, celular, mensagens, fotos, diário, vítimas, descrição nem o endereço. Trocar o link faz o anterior parar de funcionar.'),
      corpo,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]), { empilhar: true });
    async function executar(fn, args, aviso) {
      try {
        var r = await C.rpc(fn, Object.assign({ p_operacao: op.id }, args || {}));
        op.comando_token = r.token || null;
        if (r.nomes !== undefined) op.comando_publico_nomes = Boolean(r.nomes);
        desenhar();
        if (aviso) UI.aviso(aviso, 'ok');
      } catch (e) { UI.aviso('Não foi possível: ' + e.message, 'erro', 7000); desenhar(); }
    }
    function desenhar() {
      corpo.innerHTML = '';
      if (!('comando_token' in op)) {
        corpo.appendChild(UI.el('p', { classe: 'muted', texto: 'O servidor ainda não tem o link público do painel (migração 069).' }));
        return;
      }
      var nomes = UI.el('input', { type: 'checkbox', id: 'cmd-pub-nomes', checked: Boolean(op.comando_publico_nomes) });
      var rotNomes = UI.el('label', { classe: 'linha-opcao', for: 'cmd-pub-nomes' }, [nomes, ' Mostrar os nomes das pessoas (senão aparece "Participante 1", "Participante 2"…)']);
      if (!op.comando_token) {
        corpo.appendChild(UI.el('p', { classe: 'muted', texto: 'Esta operação ainda não tem link público do painel.' }));
        corpo.appendChild(rotNomes);
        corpo.appendChild(UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'cmd-pub-criar', texto: 'Criar link público', onclick: async function () {
          if (!(await UI.confirmar({ titulo: 'Criar o link público do painel?', texto: 'Qualquer pessoa com o link verá o mapa da operação ao vivo, sem login e sem poder alterar nada' + (nomes.checked ? ', COM os nomes das pessoas.' : ', sem os nomes das pessoas.'), ok: 'Criar link', empilhar: true }))) return;
          executar('comando_publico_gerar', { p_nomes: nomes.checked, p_trocar: true }, 'Link público criado.');
        } }));
        return;
      }
      var url = urlComandoPublico(op.comando_token);
      var campo = UI.el('input', { classe: 'campo mono', id: 'cmd-pub-url', readonly: true, value: url });
      corpo.appendChild(UI.campo('Endereço', campo, { para: 'cmd-pub-url' }));
      nomes.addEventListener('change', async function () {
        if (nomes.checked && !(await UI.confirmar({ titulo: 'Mostrar os nomes das pessoas?', texto: 'Quem tiver o link passa a ver o nome de cada participante e responsável no mapa.', ok: 'Mostrar nomes', empilhar: true }))) { nomes.checked = false; return; }
        executar('comando_publico_gerar', { p_nomes: nomes.checked, p_trocar: false }, nomes.checked ? 'Nomes ligados no link público.' : 'Nomes escondidos no link público.');
      });
      corpo.appendChild(rotNomes);
      corpo.appendChild(UI.el('div', { classe: 'linha-botoes' }, [
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'cmd-pub-copiar', texto: 'Copiar link', onclick: function () {
          (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { UI.aviso('Link copiado.', 'ok'); }, function () { campo.select(); UI.aviso('Selecione e copie o endereço.', 'erro'); });
        } }),
        UI.el('a', { classe: 'btn', id: 'cmd-pub-whatsapp', target: '_blank', rel: 'noopener', href: 'https://wa.me/?text=' + encodeURIComponent('Acompanhe a operação ' + op.codigo + ' no mapa (somente visualização): ' + url), texto: 'Enviar pelo WhatsApp' }),
        UI.el('a', { classe: 'btn', target: '_blank', rel: 'noopener', href: url, texto: 'Abrir' }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'cmd-pub-trocar', texto: 'Trocar link', onclick: async function () {
          if (!(await UI.confirmar({ titulo: 'Trocar o link público?', texto: 'O link atual para de funcionar na hora. Quem estiver acompanhando precisará do novo.', ok: 'Trocar', empilhar: true }))) return;
          executar('comando_publico_gerar', { p_trocar: true }, 'Link trocado. O anterior não funciona mais.');
        } }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'cmd-pub-desligar', texto: 'Desligar', onclick: async function () {
          if (!(await UI.confirmar({ titulo: 'Desligar o link público?', texto: 'Quem tiver o link deixa de ver o painel.', ok: 'Desligar', perigo: true, empilhar: true }))) return;
          executar('comando_publico_desligar', {}, 'Link público desligado.');
        } }),
      ]));
    }
    desenhar();
  }

  // Link público do dashboard (migração 048): quem abre não precisa de login e só vê os números (sem nomes,
  // sem textos de mensagens, sem fotos). Pode ser trocado (o anterior para de funcionar) ou desligado.
  function urlDashboardPublico(token) { return location.origin + '/dashboard.html?p=' + token; }
  function abrirLinkPublicoDashboard() {
    var op = est.op;
    if (!op) return;
    var corpo = UI.el('div');
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Link público do dashboard' }),
      UI.dica('Quem abre o link vê o dashboard desta operação sem entrar no sistema, só para acompanhar: números, gráficos, setores e vítimas (sem nomes). Não dá para alterar nada. Trocar o link faz o anterior parar de funcionar.'),
      corpo,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]), { empilhar: true });
    async function executar(fn, aviso) {
      try {
        var r = await C.rpc(fn, { p_operacao: op.id });
        op.dashboard_token = r.token || null;
        desenhar();
        if (aviso) UI.aviso(aviso, 'ok');
      } catch (e) { UI.aviso('Não foi possível: ' + e.message, 'erro', 7000); }
    }
    function desenhar() {
      corpo.innerHTML = '';
      if (!op.dashboard_token) {
        corpo.appendChild(UI.el('p', { classe: 'muted', texto: 'Esta operação ainda não tem link público.' }));
        corpo.appendChild(UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'dash-pub-criar', texto: 'Criar link público', onclick: async function () {
          if (!(await UI.confirmar({ titulo: 'Criar o link público?', texto: 'Qualquer pessoa com o link poderá acompanhar o dashboard desta operação, sem login e sem poder alterar nada. Os nomes das pessoas não aparecem.', ok: 'Criar link', empilhar: true }))) return;
          executar('dashboard_publico_gerar', 'Link público criado.');
        } }));
        return;
      }
      var url = urlDashboardPublico(op.dashboard_token);
      var campo = UI.el('input', { classe: 'campo mono', id: 'dash-pub-url', readonly: true, value: url });
      corpo.appendChild(UI.campo('Endereço', campo, { para: 'dash-pub-url' }));
      corpo.appendChild(UI.el('div', { classe: 'linha-botoes' }, [
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'dash-pub-copiar', texto: 'Copiar link', onclick: function () {
          (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { UI.aviso('Link copiado.', 'ok'); }, function () { campo.select(); UI.aviso('Selecione e copie o endereço.', 'erro'); });
        } }),
        UI.el('a', { classe: 'btn', id: 'dash-pub-whatsapp', target: '_blank', rel: 'noopener', href: 'https://wa.me/?text=' + encodeURIComponent('Acompanhe a operação ' + op.codigo + ' (somente visualização): ' + url), texto: 'Enviar pelo WhatsApp' }),
        UI.el('a', { classe: 'btn', target: '_blank', rel: 'noopener', href: url, texto: 'Abrir' }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'dash-pub-trocar', texto: 'Trocar link', onclick: async function () {
          if (!(await UI.confirmar({ titulo: 'Trocar o link público?', texto: 'O link atual para de funcionar na hora. Quem estiver acompanhando precisará do novo.', ok: 'Trocar', empilhar: true }))) return;
          executar('dashboard_publico_gerar', 'Link trocado. O anterior não funciona mais.');
        } }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'dash-pub-desligar', texto: 'Desligar', onclick: async function () {
          if (!(await UI.confirmar({ titulo: 'Desligar o link público?', texto: 'Quem tiver o link deixa de ver o dashboard.', ok: 'Desligar', perigo: true, empilhar: true }))) return;
          executar('dashboard_publico_desligar', 'Link público desligado.');
        } }),
      ]));
    }
    desenhar();
  }

  // Retrato do que o painel já tem carregado, para o dashboard da operação (sem nova consulta ao banco):
  // trilhas filtradas (GPS.trilha), grupo de cada pessoa, setores com vértices e área, e ocorrências.
  function resumoOperacao() {
    var participantes = Array.from(est.participantes.values()).map(function (p) {
      var tr = trilhaDePontos(p.pontos, true, intervalosDe(p));
      var g = grupoDoParticipante(p);
      return {
        id: p.id, nome: nomeExibido(p), tipo: tipoDe(p.dados), grupo: g ? { id: g.id, nome: g.nome, cor: g.cor } : null,
        segmentos: tr.segmentos.map(function (seg) { return seg.map(function (pt) { return { lat: pt.lat, lng: pt.lng, t: pt.t }; }); }),
      };
    });
    var setores = Array.from(est.setores.values()).map(function (x) {
      return { id: x.d.id, nome: x.d.nome, areaM2: areaSetorM2(x.d), vertices: verticesSetor(x.d), status: x.d.status, cor: x.d.cor };
    });
    var o = { ajuda: 0, PISTA: 0, VESTIGIO: 0, OBJETO: 0, OBSTACULO: 0, ordens: 0, fotos: est.fotos.size, pontos: est.pontosInt.size, retornosAtrasados: 0 };
    est.mensagens.forEach(function (m) {
      if (m.categoria === 'AJUDA' || m.resposta === 'PRECISO_AJUDA') o.ajuda++;
      if (m.direcao === 'entrada' && m.categoria && o[m.categoria] != null && m.categoria !== 'AJUDA') o[m.categoria]++;
      if (m.direcao !== 'entrada') o.ordens++;
    });
    est.alertas.forEach(function (a) { if (a.tipo === 'retorno_atrasado') o.retornosAtrasados++; });
    // relatos e ordens, para a lista ao tocar numa ocorrência do dashboard
    var relatos = [];
    est.mensagens.forEach(function (m) {
      var ajuda = m.categoria === 'AJUDA' || m.resposta === 'PRECISO_AJUDA';
      if (m.direcao === 'entrada' && !ajuda && !(m.categoria && o[m.categoria] != null)) return;
      relatos.push({ id: m.id, categoria: ajuda ? 'AJUDA' : m.categoria, direcao: m.direcao, criada_em: m.criada_em, texto: m.texto, autor: m.remetente_nome });
    });
    relatos.sort(function (a, b) { return String(b.criada_em).localeCompare(String(a.criada_em)); });
    return { agora: Date.now(), participantes: participantes, setores: setores, ocorrencias: o, relatos: relatos };
  }

  function abrirDadosOperacao() {
    if (!est.op) return;
    window.Cadastro.abrirDados(est.op, {
      editavel: podeAlterar(),
      limparArquivos: limparArquivosPendentes,
      verNoMapa: function (op) { verLocalNoMapa(op); },
      aoSalvar: function (atual) {
        if (!est.op || !atual || atual.id !== est.op.id) return;
        est.op = Object.assign(est.op, atual);
        renderizarCabecalho();
        desenharLocalOp();
        aplicarIntervaloGpsMeu();
        est.participantes.forEach(function (p) { sujarTrilha(p); });   // limite de falha pode ter mudado
      },
    });
  }

  /* ------------------------------------------------------------------ */
  /* Exclusão definitiva de uma operação                                  */
  /* ------------------------------------------------------------------ */
  // Mostrado só a quem pode excluir: quem criou a operação ou um administrador.
  // A regra que vale é a do banco (função excluir_operacao); isto só esconde o botão.
  // Arquivar (migração 055): operação encerrada, ainda não arquivada; quem criou ou administrador (o servidor confere)
  function podeArquivar(op) {
    if (!op || op.status === 'ativa' || op.arquivada_em || !('arquivada_em' in op)) return false;
    return Boolean(est.usuario && (op.responsavel_id === est.usuario.id || (est.responsavel && est.responsavel.admin)));
  }

  async function arquivarOperacao(op) {
    var ok = await UI.confirmar({
      titulo: 'Arquivar a operação ' + op.codigo + '?',
      texto: 'Os dados da operação (participantes, posições, trilhas, mensagens, setores, pontos, diário e registros) saem do banco '
        + 'para um arquivo compactado no Storage, para liberar espaço. A operação continua na lista e abre só para consulta, '
        + 'com mapa, relatórios e dashboard. Fotos e relatórios continuam onde estão. O arquivo é conferido antes de apagar '
        + 'qualquer coisa; se algo não bater, nada é apagado. Não dá para desfazer pelo app.',
      ok: 'Arquivar agora',
    });
    if (!ok) return;
    UI.aviso('Arquivando ' + op.codigo + '… pode levar até um minuto.', 'ok', 5000);
    try {
      var s = await C.cliente.auth.getSession();
      var token = s && s.data && s.data.session ? s.data.session.access_token : null;
      if (!token) throw C.criarErro({ message: 'nao_autenticado' });
      var r = await fetch('/api/arquivar', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ operacao_id: op.id }) });
      var j = await r.json().catch(function () { return {}; });
      if (!r.ok || !j.ok) throw C.criarErro({ message: (j.erro || 'falha') + (j.detalhe ? ' (' + j.detalhe + ')' : '') });
      UI.aviso('Operação ' + op.codigo + ' arquivada: ' + (j.linhas || 0) + ' registro(s) num arquivo de ' + Math.max(1, Math.round((j.bytes || 0) / 1024)) + ' KB.', 'ok', 8000);
    } catch (e) {
      UI.aviso('Não foi possível arquivar: ' + (e.message || e), 'erro', 10000);
    }
    mostrarOperacoes();
  }

  function podeExcluir(op) {
    return Boolean(op && est.usuario && est.responsavel && (op.responsavel_id === est.usuario.id || est.responsavel.admin));
  }

  function textoFalhaArquivos(n) {
    return n + ' arquivo(s) de foto não puderam ser apagados agora. Eles ficaram registrados e serão apagados automaticamente pela limpeza diária.';
  }

  // Apaga do Storage os arquivos de fotos cujos registros este responsável acabou
  // de excluir. O que falhar continua na fila (arquivos_pendentes) e é apagado
  // depois pela limpeza diária (/api/limpeza), sem ficar esquecido.
  async function limparArquivosPendentes() {
    var itens;
    try {
      // com o bucket de cada arquivo (fotos de campo ou fotos de vítimas — migração 007)
      itens = await C.rpc('meus_arquivos_pendentes_v2');
    } catch (e) {
      if (e.codigo !== 'funcao_ausente') return { apagados: 0, falhas: 0, erro: e.message };
      try {
        itens = ((await C.rpc('meus_arquivos_pendentes')) || []).map(function (c) { return { caminho: c, bucket: 'fotos' }; });
      } catch (e2) {
        return { apagados: 0, falhas: 0, erro: e2.message };
      }
    }
    itens = itens || [];
    var porBucket = {};
    itens.forEach(function (it) { (porBucket[it.bucket || 'fotos'] = porBucket[it.bucket || 'fotos'] || []).push(it.caminho); });
    var apagados = 0;
    var buckets = Object.keys(porBucket);
    for (var b = 0; b < buckets.length; b++) {
      var caminhos = porBucket[buckets[b]];
      for (var i = 0; i < caminhos.length; i += 100) {
        var lote = caminhos.slice(i, i + 100);
        try {
          var r = await C.cliente.storage.from(buckets[b]).remove(lote);
          if (r.error) continue;
          var conf = await C.rpc('confirmar_arquivos_removidos', { p_caminhos: lote });
          apagados += Number(conf) || 0;
        } catch (e) { /* fica na fila para a limpeza diária */ }
      }
    }
    return { apagados: apagados, falhas: itens.length - apagados };
  }

  // Excluir: uma confirmação simples. Apaga a operação e tudo o que é dela (migração 041).
  async function excluirOperacao(op) {
    if (!op || !podeExcluir(op)) return;
    var r = await UI.confirmar({
      titulo: 'Excluir "' + op.codigo + '"?',
      texto: 'Apaga a operação e todos os dados dela: participantes, trilhas, mensagens, fotos, fichas, grupos, diário e relatórios. Os links deixam de funcionar. Não dá para desfazer.',
      ok: 'Excluir',
      perigo: true,
    });
    if (!r) return;
    var aviso = UI.aviso('Excluindo a operação…', null, 'fixo');
    var res;
    try {
      res = await C.rpc('excluir_operacao', { p_operacao: op.id }, 30000);
    } catch (e) {
      if (aviso && aviso.parentNode) aviso.remove();
      UI.aviso('Não foi possível excluir: ' + e.message + (e.rede ? ' Nada foi apagado; tente de novo quando a conexão voltar.' : ''), 'erro', 8000);
      return;
    }
    var arq = await limparArquivosPendentes();
    if (aviso && aviso.parentNode) aviso.remove();
    var resumo = 'Operação "' + (res && res.operacao || op.codigo) + '" excluída' +
      (res ? ' (' + res.participantes + ' participante(s), ' + res.fotos + ' foto(s)' + (res.vitimas != null ? ', ' + res.vitimas + ' ficha(s) de vítima' : '') + ')' : '') + '.';
    if (arq.falhas) UI.aviso(resumo + ' ' + textoFalhaArquivos(arq.falhas), 'erro', 'fixo');
    else UI.aviso(resumo, 'ok', 5000);
    if (est.op && est.op.id === op.id) {
      fecharPainel();
      if (location.hash) location.hash = '';
      else mostrarOperacoes();
    } else {
      mostrarOperacoes();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Painel: abertura e fechamento                                        */
  /* ------------------------------------------------------------------ */
  // Spinner sobre o painel até a operação carregar (participantes, posições, mensagens, setores, grupos, POA, pedidos de ajuda, briefing…).
  // Trava de segurança: some sozinho depois de 45 s, para nunca prender a tela.
  // discreto: o essencial já está na tela (pessoas, setores, pontos); o aviso vira uma etiqueta pequena, que não cobre
  // nem bloqueia o painel, enquanto as trilhas e as mensagens terminam de chegar.
  var TEXTO_CARREGANDO = 'Carregando a operação…';
  function carregandoPainel(ligado, discreto) {
    var c = $('painel-carregando');
    if (!c) return;
    // tutorial na primeira vez (neste aparelho), com o painel já carregado
    if (!ligado && !est.publico && est.op && window.Tutorial) window.Tutorial.talvezMostrar();
    clearTimeout(est.timerCarregando);
    c.hidden = !ligado;
    c.classList.toggle('discreto', Boolean(ligado && discreto));
    // a etiqueta fica no pé do mapa (centro), longe do título, dos botões e da lista
    c.style.top = c.style.left = '';
    if (ligado && discreto && $('mapa') && c.offsetParent) {
      var rm = $('mapa').getBoundingClientRect(), rb = c.offsetParent.getBoundingClientRect();
      if (rm.width && rm.height) {
        // no celular a lista sobe por cima do mapa: o pé visível do mapa é onde a gaveta começa
        var alca = $('lateral'), ra = alca && gaveta.ativa && gaveta.estado !== 'fechada' ? alca.getBoundingClientRect() : null;
        var pe = ra && ra.top > rm.top + 80 && ra.top < rm.bottom ? ra.top : rm.bottom;
        c.style.top = Math.round(pe - rb.top - 46) + 'px';
        c.style.left = Math.round(rm.left - rb.left + rm.width / 2) + 'px';
      }
    }
    var txt = c.querySelector('.painel-carregando-txt');
    if (txt && !est.publico) txt.textContent = ligado && discreto ? 'Carregando trilhas e mensagens…' : TEXTO_CARREGANDO;
    $('tela-painel').setAttribute('aria-busy', String(Boolean(ligado)));
    if (ligado) est.timerCarregando = setTimeout(function () { c.hidden = true; $('tela-painel').setAttribute('aria-busy', 'false'); }, 45000);
  }

  async function abrirPainel(id) {
    var pedidoEncerrar = est.encerrarAoAbrir;
    est.encerrarAoAbrir = null;
    fecharPainel();
    mostrarTela('painel');
    carregandoPainel(true);
    var op;
    // Enquanto a operação é consultada, as pessoas e os limites das posições já são pedidos (antes era um pedido
    // depois do outro). Se a operação estiver arquivada ou o pedido adiantado falhar, carregarTudo consulta de novo.
    var adiantado = { opId: id,
      participantes: C.consultarTudo(function () {
        return C.cliente.from('participantes').select('*').eq('operacao_id', id).order('criado_em', { ascending: true });
      }).catch(function () { return null; }),
      limitesPosicoes: limitesDasPosicoes(id).catch(function () { return undefined; }) };
    try {
      op = await C.consultar(C.cliente.from('operacoes').select('*').eq('id', id).maybeSingle());
    } catch (e) {
      carregandoPainel(false);
      UI.aviso(e.message, 'erro');
      location.hash = '';
      return;
    }
    if (!op) {
      carregandoPainel(false);
      UI.aviso('Operação não encontrada ou sem permissão de acesso.', 'erro');
      location.hash = '';
      return;
    }
    // Operação arquivada (migração 055): os dados estão no arquivo do Storage; baixa e confere antes de montar o painel
    if (op.arquivada_em && window.ArquivoLocal) {
      try {
        await window.ArquivoLocal.carregar(op, { usuarioNome: est.responsavel && est.responsavel.nome });
      } catch (e) {
        carregandoPainel(false);
        UI.aviso('Não foi possível abrir o arquivo desta operação: ' + (e.message || e), 'erro', 10000);
        location.hash = '';
        return;
      }
    }
    est.op = op;
    avaliarGaveta();
    aplicarLateral(false);
    renderizarCabecalho();
    criarMapa();
    desenharLocalOp();
    enquadrarAoAbrir(true);
    atualizarChipDeslocamento();
    aplicarIntervaloGpsMeu();
    await carregarTudo(op.arquivada_em ? null : adiantado);
    if (pedidoEncerrar === op.id && est.op && est.op.id === op.id && op.status === 'ativa') {
      setTimeout(function () { encerrarOperacao(); }, 0);   // pedido do menu da lista: mesmo fluxo do botão Encerrar
    }
    assinarTempoReal();
    assinarTempoRealExtras();
    assinarTrilhasManuais();
    assinarAreasProibidas();
    assinarAreasSemTrilha();
    assinarDescansos();
    assinarTrechosApagados();
    var cargasModulos = [];
    ['BuscaCenario', 'AjudaPedidos', 'RecursosEquipe', 'Briefing', 'RelatosRevisao', 'Binomio', 'ObservacoesCampo', 'Acesso'].forEach(function (nome) {
      if (window[nome]) cargasModulos.push(Promise.resolve(window[nome].iniciar()).catch(function () { /* o módulo mostra o próprio aviso */ }));
    });
    // o spinner sai quando tudo da operação chegou (e só se ainda é a mesma operação)
    Promise.all(cargasModulos).then(function () { if (est.op && est.op.id === op.id) carregandoPainel(false); });
    est.timerStatus = setInterval(vigiarEstados, 2000);
    // a fadiga e o descanso andam com o relógio: refaz a lista a cada minuto
    clearInterval(est.timerFadiga);
    est.timerFadiga = setInterval(function () { if (est.op && est.op.status === 'ativa') { renderizarLista(); if (est.selecionado) atualizarFicha(); } }, 60000);
    // Reserva do alerta de retorno atrasado (o servidor verifica por pg_cron; sem ele, o painel aberto verifica).
    est.timerRetornos = setInterval(verificarRetornosPainel, 30000);
    iniciarPolling();
    if (op.status === 'ativa') {
      // A localização do responsável fica ligada desde a abertura (aparece no mapa para a equipe).
      // A gravação da trilha é à parte e manual ("Gravar minha trilha"). Se já tem registro nesta operação, ele é reaproveitado.
      acharMeuRegistro();
      if (!est.compartilhando && !est.iniciandoMinhaPos) ligarMinhaPosicao(true);
      est.timerMeuSinal = setInterval(function () {
        if (!est.op || est.op.status !== 'ativa') return;
        if (est.compartilhando && !est.meuPart) entrarComoResponsavel();
        else if (est.meuPart) enviarMeuSinal();
        lerPosicaoSeParado();
        vigiarMeuGps();
        enviarMinhaFila();
        enviarFilaFotos();
      }, CFG_GPS.sinalVidaMs);
      // Estava registrando neste aparelho (a página recarregou)? Pergunta antes de retomar.
      oferecerRetomarMinhaTrilha();
    }
    atualizarEstadoGps();
    if (est.abrirConvite) {
      est.abrirConvite = false;
      abrirConvite();
    }
  }

  function fecharPainel() {
    if (window.SciModo) window.SciModo.sair();   // trocar de operação ou voltar à lista sai do Modo SCI
    carregandoPainel(false);
    pararMinhaPosicao(true);
    clearInterval(est.timerMeuSinal);
    est.timerMeuSinal = null;
    est.meuPart = null;
    est.filaMinha = null;
    est.abrindoMinha = null;
    est.bufferMinha = [];
    est.ultimoAceitoMeu = null;
    est.filtroMeu.reiniciar();
    est.minhaPosEstado = 'desligada';
    est.enviouMinhaAlguma = false;
    est.entregando = new Set();
    est.alertaAtual = null;
    if ($('alerta-cmd')) $('alerta-cmd').hidden = true;
    fecharMenu(false);
    fecharCamadas(false);
    fecharCentral();
    fecharLightbox();
    cancelarDesenho();
    fecharAreas();
    fecharRelevo3D();
    clearTimeout(est.timerAreas);
    est.setores = new Map();
    est.pontosInt = new Map();
    est.assinaturaBases = null;
    est.destinos = new Map();
    est.camadaSetores = est.camadaPontosInt = est.linhaDestino = est.marcaDestino = null;
    est.rotasFicha = new Map();
    pararRotaApoio();
    est.camadaRotaApoio = null;
    est.camadaRotaFicha = null;
    est.rotaFichaChave = null;
    est.centralVoltar = false;
    clearTimeout(est.timerNotif);
    est.filaNotif = [];
    est.lidasLocal = new Set();
    est.marcandoLidas = new Set();
    est.destaqueNovas = new Set();
    est.relatosMarc = new Map();
    est.fotos = new Map();
    est.fotosMarc = new Map();
    est.camadaPontos = est.legenda = est.camadasBase = null;
    est.assinaturaConversa = '';
    est.marcaLocal = null;
    est.grupos = new Map();
    est.membros = new Map();
    est.semGrupos = false;
    est.filtroGrupos = new Set();
    est.controleGrupos = est.camadaDestinosGrupo = null;
    est.missoes = new Map();
    est.missaoMembros = new Map();
    est.semMissoes = false;
    est.alertas = new Map();
    est.alertasCarregados = false;
    est.alertaFaixa = null;
    est.vitimasLoc = new Map();
    est.fichas = new Map();
    est.semVitimaLoc = false;
    est.permanencias = new Map();
    est.semPermanencia = false;
    $('faixa-alerta').hidden = true;
    clearInterval(est.timerRetornos);
    clearInterval(est.timerAlarmeCritico);
    clearTimeout(est.timerGrupos);
    clearTimeout(est.timerMissoes);
    clearTimeout(est.timerExtras);
    est.timerRetornos = est.timerAlarmeCritico = est.timerGrupos = est.timerMissoes = null;
    if (est.canalExtras) {
      try { C.cliente.removeChannel(est.canalExtras); } catch (e) { /* ignora */ }
      est.canalExtras = null;
    }
    encerrarTrilhasManuais();
    if (window.BuscaCenario) window.BuscaCenario.parar();
    if (window.AjudaPedidos) window.AjudaPedidos.parar();
    if (window.RecursosEquipe) window.RecursosEquipe.parar();
    if (window.Briefing) window.Briefing.parar();
    ['RelatosRevisao', 'Binomio', 'ObservacoesCampo', 'Acesso'].forEach(function (nome) { if (window[nome]) window[nome].parar(); });
    if (est.fotosFila.length) UI.aviso(est.fotosFila.length + ' foto(s) sua(s) não chegaram a ser enviadas e foram descartadas ao sair do painel.', 'erro', 10000);
    est.fotosFila = [];
    clearInterval(est.timerStatus);
    clearInterval(est.timerPoll);
    clearTimeout(est.timerReassinar);
    est.timerStatus = est.timerPoll = est.timerReassinar = null;
    if (est.canal) {
      try { C.cliente.removeChannel(est.canal); } catch (e) { /* ignora */ }
      est.canal = null;
    }
    est.geracaoCanal++;
    fecharFicha();
    UI.fecharModal();
    if (est.mapa) {
      est.mapa.remove();
      est.mapa = null;
    }
    est.resumo = null;
    est.op = null;
    atualizarChipDeslocamento();
    est.participantes = new Map();
    est.pontosOrfaos = [];
    est.posIds = new Set();
    est.maxPosId = 0;
    est.mensagens = new Map();
    est.selecionado = null;
    est.circuloPrecisao = null;
    est.jaEnquadrou = false;
    est.tempoReal = 'conectando';
    est.precisaRecarregar = false;
    est.ultimoSyncOk = 0;
    est.syncFalhou = false;
    $('lista-part').innerHTML = '';
    $('lista-removidos').innerHTML = '';
    $('feed-msgs').innerHTML = '';
    $('galeria').innerHTML = '';
    atualizarContadorMsgs();
  }

  function limparDadosDoMapa() {
    est.participantes.forEach(function (p) {
      tirarPessoaDoMapa(p);
      if (p.trilha) p.trilha.remove();
      if (p.halo) p.halo.remove();
      if (p.toque) p.toque.remove();
      if (p.lacunas) p.lacunas.remove();
      if (p.setas) p.setas.remove();
    });
    limparAreasDoMapa();
    // grupos, deslocamentos e alertas também são apagados com os dados (retenção)
    est.grupos = new Map();
    est.membros = new Map();
    est.missoes = new Map();
    est.missaoMembros = new Map();
    est.alertas = new Map();
    est.vitimasLoc = new Map();
    est.fichas = new Map();
    est.permanencias = new Map();
    est.focoPessoa = null;
    est.filtroDia = null;
    est.selPontos = null;
    est.filtroGrupos = new Set();   // sem redesenhar: as trilhas e marcadores acabaram de ser removidos
    est.errosTrilha = new Set();
    if (est.camadaDestinosGrupo) est.camadaDestinosGrupo.clearLayers();
    renderizarControleGrupos();
    mostrarFaixaAlerta();
    if (est.circuloPrecisao) { est.circuloPrecisao.remove(); est.circuloPrecisao = null; }
    if (est.camadaPontos) est.camadaPontos.clearLayers();
    if (est.camadaPontosFixos) est.camadaPontosFixos.clearLayers();
    est.participantes = new Map();
    est.posIds = new Set();
    est.mensagens = new Map();
    est.fotos = new Map();
    est.fotosMarc = new Map();
    est.relatosMarc = new Map();
    fecharFicha();
    $('lista-part').innerHTML = '';
    $('lista-removidos').innerHTML = '';
    renderizarLista();
    renderizarCentral();
    atualizarContadorMsgs();
  }

  function renderizarCabecalho() {
    var op = est.op;
    $('op-codigo').textContent = op.codigo;
    var tipoOp = window.Cadastro.textoTipo(op);
    $('op-sub').textContent = (tipoOp ? tipoOp + ' · ' : '') + (est.publico ? (operacaoViva() ? 'Operação ativa · visualização pública' : 'Operação encerrada · visualização pública')
      : op.status === 'ativa' ? 'Operação ativa' : op.arquivada_em ? 'Operação arquivada · só leitura' : 'Operação encerrada · só leitura');
    $('menu-dados-estado').textContent = 'tipo' in op && window.Cadastro.incompleto(op) ? 'cadastro incompleto' : '';
    $('menu-grupos').hidden = Boolean(op.dados_apagados_em);
    $('menu-missoes').hidden = Boolean(op.dados_apagados_em);
    $('menu-destino').hidden = op.status !== 'ativa';
    $('menu-msg-varios').hidden = $('central-msg-varios').hidden = op.status !== 'ativa' || Boolean(est.publico);
    $('menu-perm-militar').hidden = op.status !== 'ativa' || Boolean(est.publico);
    $('btn-encerrar').hidden = op.status !== 'ativa';
    $('btn-convite').hidden = op.status !== 'ativa';
    $('btn-registrar-foto').hidden = op.status !== 'ativa';
    $('menu-vitima').hidden = op.status !== 'ativa';
    $('menu-vitima-rapida').hidden = op.status !== 'ativa';
    $('menu-minha-trilha').hidden = op.status !== 'ativa';
    $('menu-borracha-gps').hidden = !podeBorrachaGps();
    $('menu-diag-gps').hidden = op.status !== 'ativa';   // diagnóstico do GPS deste aparelho: só serve com a operação em andamento
    $('btn-excluir-op').hidden = !podeExcluir(op);
    $('menu-zona-perigo').hidden = $('btn-encerrar').hidden && $('btn-excluir-op').hidden;
    ['menu-setor', 'menu-trilha', 'menu-ponto'].forEach(function (id) { $(id).hidden = op.status !== 'ativa' || Boolean(op.dados_apagados_em); });
    // encerrada: painel só para consulta (botões de alteração somem; o servidor também recusa)
    $('tela-painel').classList.toggle('op-somente-leitura', op.status !== 'ativa');
    if (op.status !== 'ativa' && est.compartilhando) pararMinhaPosicao(true);
    var faixa = $('faixa-encerrada');
    faixa.hidden = op.status === 'ativa' && !est.publico;
    $('faixa-retomar').hidden = !podeRetomar(op);
    if (est.publico) {
      faixa.hidden = false;
      $('faixa-encerrada-texto').innerHTML = '<span class="selo selo-neutro">Somente visualização</span> Link público do painel' +
        (est.publico.nomes ? '' : ' · nomes das pessoas escondidos') + '. <span class="faixa-detalhe">Atualiza sozinho a cada ' + Math.round(LIM_PUBLICO_MS / 1000) + ' segundos. Não é possível alterar nada.</span>';
    } else if (op.status !== 'ativa') {
      // no celular só a primeira frase aparece (.faixa-detalhe some): a faixa fica com uma linha
      $('faixa-encerrada-texto').innerHTML = '<span class="selo selo-neutro">Somente visualização</span> ' + C.esc((op.arquivada_em ? 'Arquivada' : 'Encerrada') + ' em ' + C.hora(op.encerrada_em) + '.') +
        ' <span class="faixa-detalhe">' + C.esc(op.dados_apagados_em ? 'Os dados pessoais foram apagados (regra antiga de retenção); o cadastro, o diário e os relatórios continuam.'
          : op.encerrada_auto_em && !op.arquivada_em ? 'Encerrada automaticamente em ' + C.hora(op.encerrada_auto_em) + ' por 7 dias sem movimentação; vale a data da última movimentação. Se ainda está em andamento, toque em Retomar.'
          : 'Nada pode ser alterado. Os dados continuam guardados para consulta e análise.') + '</span>';
    }
    atualizarTitulo();
  }

  function atualizarTitulo() {
    if (!est.op) return;
    var n = naoLidas().length;
    document.title = (n ? '(' + n + ') ' : '') + est.op.codigo + ' — Painel GBS';
  }

  /* ------------------------------------------------------------------ */
  /* Mapa                                                                 */
  /* ------------------------------------------------------------------ */
  function criarMapa() {
    // rotate: o mapa gira (dois dedos no celular; Ctrl + arrastar ou Shift + roda do mouse no computador; botões e bússola). Plugin leaflet-rotate.
    var mapa = L.map('mapa', { zoomControl: true, preferCanvas: false, worldCopyJump: true, rotate: Boolean(L.Map.prototype.setBearing), bearing: 0, touchRotate: true, shiftKeyRotate: true, rotateControl: false, compassBearing: false }).setView([-15.79, -47.88], 4);
    // Com o leaflet-rotate há dois grupos de camadas: o que GIRA com o mapa (desenhos: setores, trilhas) e o que fica EM PÉ
    // (marcadores e rótulos). Camada nova criada fora dos dois ficava deslocada e sumia (os setores sumiram na 1.5.0).
    if (typeof mapa.setBearing === 'function' && mapa._rotatePane && mapa._norotatePane) {
      var criarPaneBase = L.Map.prototype.createPane;
      var PANES_EM_PE = { pontos: true, rotulosSetor: true, resumo: true };
      mapa.createPane = function (nome, container) {
        return criarPaneBase.call(this, nome, container || (PANES_EM_PE[nome] ? this._norotatePane : this._rotatePane));
      };
    }
    // Acima do zoom que o servidor tem (maxNativeZoom) os ladrilhos são ampliados, em vez de sumirem.
    var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxNativeZoom: 19,
      maxZoom: 22,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    });
    var topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxNativeZoom: 17,   // o servidor vai até 17; acima disso os ladrilhos são ampliados (zoom continua funcionando)
      maxZoom: 19,
      subdomains: 'abc',
      attribution: '&copy; OpenStreetMap, SRTM | Estilo: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
    });
    var satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 18,   // bug: sem isto o mapa sumia perto de 20 m de escala; agora o ladrilho do zoom 18 é ampliado
      maxZoom: 22,
      attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics',
    });
    // As camadas de fundo são escolhidas no painel "Camadas", sobre o mapa.
    est.camadasBase = { osm: osm, topo: topo, satelite: satelite };
    est.camadaAtual = est.camadasBase[est.prefsMapa.camada] ? est.prefsMapa.camada : 'osm';
    est.camadasBase[est.camadaAtual].addTo(mapa);
    setTimeout(atualizarMisturaSetores, 0);
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(mapa);

    // Controle essencial de orientação que fica sempre no mapa: enquadrar o local da operação.
    var Botoes = L.Control.extend({
      options: { position: 'topleft' },
      onAdd: function () {
        var div = L.DomUtil.create('div', 'leaflet-bar');
        var b1 = L.DomUtil.create('a', 'btn-mapa', div);
        b1.href = '#';
        b1.title = 'Enquadrar o local da operação';
        b1.setAttribute('role', 'button');
        b1.setAttribute('aria-label', b1.title);
        b1.textContent = '⤢';
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.on(b1, 'click', function (e) { L.DomEvent.preventDefault(e); enquadrarOperacao(true); });
        return div;
      },
    });
    new Botoes().addTo(mapa);
    // nível de zoom no próprio mapa (data-zoom), para o CSS ajustar enfeites que só servem de perto (ex.: o selo ✎ das trilhas desenhadas)
    var marcarZoom = function () { mapa.getContainer().setAttribute('data-zoom', String(Math.round(mapa.getZoom()))); };
    mapa.on('zoomend', marcarZoom);
    marcarZoom();

    // Girar o mapa (leaflet-rotate): ↺ ↻ de 15 em 15 graus. Também gira com dois dedos (celular) ou Shift + roda do mouse (computador);
    // a bússola do canto mostra o norte e, tocada, volta o mapa para o norte para cima.
    if (typeof mapa.setBearing === 'function') {
      var Girar = L.Control.extend({
        options: { position: 'topleft' },
        onAdd: function () {
          var div = L.DomUtil.create('div', 'leaflet-bar controle-girar');
          [['↺', 'Girar o mapa para a esquerda (15°). Também: Ctrl + arrastar o mapa, ou dois dedos na tela', -15], ['↻', 'Girar o mapa para a direita (15°). Também: Ctrl + arrastar o mapa, ou dois dedos na tela', 15]].forEach(function (d) {
            var b = L.DomUtil.create('a', 'btn-mapa', div);
            b.href = '#'; b.title = d[1]; b.textContent = d[0];
            b.setAttribute('role', 'button'); b.setAttribute('aria-label', d[1]);
            L.DomEvent.on(b, 'click', function (e) { L.DomEvent.preventDefault(e); girarMapa(d[2]); });
          });
          L.DomEvent.disableClickPropagation(div);
          return div;
        },
      });
      new Girar().addTo(mapa);
      ligarGestosDeGiro(mapa);
      // o plugin desliga o zoom da roda enquanto o Shift está apertado e só religa na roda seguinte: religa ao soltar o Shift
      var religarRoda = function () { if (mapa.scrollWheelZoom && !mapa.scrollWheelZoom.enabled()) mapa.scrollWheelZoom.enable(); };
      document.addEventListener('keyup', function (e) { if (e.key === 'Shift') religarRoda(); });
      window.addEventListener('blur', religarRoda);
    }

    // Legenda compacta: começa SEMPRE recolhida (um toque em "Legenda" abre e fecha).
    // A identificação mostra só os tipos que estão na operação; a lista de grupos é
    // gerada dos grupos cadastrados (sem grupos fantasmas nem cores sem grupo).
    var Legenda = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd: function () {
        var div = L.DomUtil.create('div', 'legenda');
        div.innerHTML = '<details class="legenda-det"><summary aria-label="Legenda">▤ <span class="rotulo-ctl">Legenda</span></summary><div class="legenda-corpo"></div></details>';
        est.legendaCorpo = div.querySelector('.legenda-corpo');
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        return div;
      },
    });
    est.legenda = new Legenda();
    est.legenda.addTo(mapa);   // sempre no mapa; abre e fecha tocando em "Legenda"
    // Meteorologia: botão próprio logo acima da legenda (liga/desliga o painel de tempo; js/meteo.js)
    var BotaoMeteo = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd: function () {
        var div = L.DomUtil.create('div', 'controle-meteo');
        var ligada = window.MeteoPainel && window.MeteoPainel.estado ? Boolean(window.MeteoPainel.estado().ligada) : false;
        div.innerHTML = '<button class="btn-meteo-mapa" type="button" id="opt-meteo" aria-pressed="' + ligada + '" title="Radar, previsão e alertas do tempo na área" aria-label="Meteorologia">☂ <span class="rotulo-ctl">Meteorologia</span></button>';
        L.DomEvent.disableClickPropagation(div);
        div.firstChild.addEventListener('click', function () { if (window.MeteoPainel && window.MeteoPainel.alternar) window.MeteoPainel.alternar(); });
        return div;
      },
    });
    new BotaoMeteo().addTo(mapa);   // adicionado depois: fica acima da legenda
    if (window.Personalizar) window.Personalizar.aplicar();   // o botão do tempo é recriado com o mapa: a cópia na barra volta a segui-lo

    // Bússola pequena no canto: a rosa mostra onde fica o norte e gira junto com o mapa; tocada, volta o norte para cima.
    var Bussola = L.Control.extend({
      options: { position: 'bottomright' },
      onAdd: function () {
        var div = L.DomUtil.create('div', 'bussola-mapa');
        var gira = typeof mapa.setBearing === 'function';
        div.title = gira ? 'Bússola: toque para voltar o norte para cima. Para girar o mapa: dois dedos, Shift + roda do mouse ou os botões ↺ ↻' : 'Norte: o mapa sempre fica com o norte para cima';
        div.setAttribute('role', gira ? 'button' : 'img');
        div.setAttribute('aria-label', gira ? 'Bússola: voltar o norte para cima' : 'Bússola: norte para cima');
        if (gira) { div.tabIndex = 0; div.classList.add('bussola-clicavel'); }
        div.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true">' +
          '<circle cx="24" cy="24" r="22.5" fill="none" stroke="currentColor" stroke-opacity=".3"/>' +
          '<path d="M24 13 L28.5 25 L24 23 L19.5 25 Z" fill="#ef4444"/>' +
          '<path d="M24 35 L28.5 23 L24 25 L19.5 23 Z" fill="currentColor" fill-opacity=".45"/>' +
          '<text x="24" y="10.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="#ef4444">N</text>' +
          '<text x="24" y="46" text-anchor="middle" font-size="6.5" font-weight="600" fill="currentColor" fill-opacity=".7">S</text>' +
          '<text x="42.5" y="26.5" text-anchor="middle" font-size="6.5" font-weight="600" fill="currentColor" fill-opacity=".7">L</text>' +
          '<text x="5.5" y="26.5" text-anchor="middle" font-size="6.5" font-weight="600" fill="currentColor" fill-opacity=".7">O</text>' +
          '</svg>';
        L.DomEvent.disableClickPropagation(div);
        if (gira) {
          L.DomEvent.on(div, 'click', function () { norteParaCima(); });
          L.DomEvent.on(div, 'keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { L.DomEvent.preventDefault(e); norteParaCima(); } });
          mapa.on('rotate', function () { atualizarBussola(div); });
        }
        return div;
      },
    });
    new Bussola().addTo(mapa);

    // Grupos: cada grupo com o ícone de olho (mostrar só o grupo / restaurar tudo).
    var Grupos = L.Control.extend({
      options: { position: UI.aparencia.posicaoGrupos() },
      onAdd: function () {
        var div = L.DomUtil.create('div', 'controle-grupos');
        div.hidden = true;
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        return div;
      },
    });
    est.controleGrupos = new Grupos();
    est.controleGrupos.addTo(mapa);
    // Destinos dos membros do grupo filtrado (só aparecem com o filtro ligado).
    est.camadaDestinosGrupo = L.layerGroup().addTo(mapa);

    // Fotos e relatos: agrupados quando estão próximos (o número indica quantos),
    // para não poluir o mapa. Ao aproximar, cada um aparece no seu local; vários
    // no mesmo ponto se abrem em leque ao tocar no grupo.
    // Camada própria, abaixo dos participantes: quem está em campo fica sempre visível por cima.
    var painelPontos = mapa.createPane('pontos');
    painelPontos.style.zIndex = 550;
    est.camadaPontos = criarGrupo().addTo(mapa);
    est.camadaPontosFixos = L.layerGroup().addTo(mapa);
    // Grupo aberto em leque: as fotos e relatos sobem para ficar fáceis de tocar.
    est.camadaPontos.on('spiderfied', function () { painelPontos.style.zIndex = 650; });
    est.camadaPontos.on('unspiderfied', function () { painelPontos.style.zIndex = 550; });

    // Setores ficam ABAIXO das trilhas e dos marcadores (não escondem nada).
    mapa.createPane('setores').style.zIndex = 350;
    // Nome do setor: acima das áreas e trilhas, mas abaixo das pessoas e pontos (não as cobre).
    var painelRotSetor = mapa.createPane('rotulosSetor');
    painelRotSetor.style.zIndex = 450;
    painelRotSetor.style.pointerEvents = 'none';
    est.camadaSetores = L.layerGroup();
    est.camadaPontosInt = L.layerGroup();
    // Trilhas desenhadas à mão: acima dos setores e abaixo dos rastros de GPS e dos marcadores.
    mapa.createPane('trilhasDesenhadas').style.zIndex = 390;
    est.camadaTrilhasManuais = L.layerGroup().addTo(mapa);
    est.camadaAreasProibidas = L.layerGroup().addTo(mapa);
    est.camadaAreasSemTrilha = L.layerGroup().addTo(mapa);
    if (est.prefsMapa.setores) est.camadaSetores.addTo(mapa);
    if (est.prefsMapa.pontos) est.camadaPontosInt.addTo(mapa);
    mapa.on('click', aoClicarNoMapa);
    mapa.on('click', function () { if (est.trilhaRealce && !est.desenho) realcarTrilha(null); });   // mapa vazio: tira o realce da trilha
    ligarSegurarNoMapa(mapa);
    // toque longo / botão direito: coordenadas e altitude do ponto (como no AlpineQuest)
    mapa.on('contextmenu', function (e) { if (!est.desenho && window.Ferramentas) window.Ferramentas.infoPonto(e.latlng); });

    est.mapa = mapa;
    // Pessoas: agrupadas de longe quando estão perto umas das outras; quem pede atenção fica à parte.
    est.camadaPessoasFixas = L.featureGroup().addTo(mapa);
    // "Pessoas" desligado só esconde (CSS): tirar o agrupamento do mapa com gente se movendo quebra a biblioteca
    $('mapa').classList.toggle('ocultar-pessoas', !est.prefsMapa.pessoas);
    montarCamadaPessoas();
    // Nomes pelo zoom e sem sobreposição (mapa-rotulos.js)
    est.rotulos = window.MapaRotulos ? window.MapaRotulos.instalar(mapa) : { agendar: function () {} };
    // De longe, um selo só por região no lugar dos agrupamentos separados (js/mapa-resumo.js)
    est.resumo = window.MapaResumo ? window.MapaResumo.instalar(mapa, { coletar: coletarParaResumo }) : null;
    mapa.on('zoomend', estilizarTrilhas);
    mapa.on('moveend', agendarDecoracoesTrilhas);
    $('mapa').classList.toggle('esconder-rotulos', !est.prefsMapa.nomesMapa);
    atualizarMenu();
    setTimeout(function () { if (est.mapa === mapa) mapa.invalidateSize(); }, 50);   // o painel pode ter fechado nesse meio-tempo
  }

  // Agrupamento único de tudo que é ponto no mapa: pontos de interesse, relatos e fotos.
  // O círculo mostra quantos são e um anel com a proporção de cada tipo; "!" vermelho quando
  // há área de risco ou pedido de ajuda dentro. De perto o raio diminui; vários no mesmo
  // lugar se abrem em leque ao tocar.
  var COR_TIPO_PONTO = { poi: '#38bdf8', relato: '#f97316', foto: '#a855f7', verif: '#fbbf24', import: '#84cc16' };
  var ROTULO_TIPO_PONTO = { poi: ['ponto de interesse', 'pontos de interesse'], relato: ['relato', 'relatos'], foto: ['foto', 'fotos'],
    verif: ['indicação a verificar', 'indicações a verificar'], import: ['ponto importado', 'pontos importados'] };
  var TIPOS_PONTO_ORDEM = ['poi', 'relato', 'foto', 'verif', 'import'];
  function criarGrupo() {
    if (!L.markerClusterGroup) return L.featureGroup();   // biblioteca indisponível: sem agrupamento
    return L.markerClusterGroup({
      clusterPane: 'pontos',
      showCoverageOnHover: false,
      // agrupa na escala de 200 m e de 100 m (zoom 16 e 17); a partir da escala de 50 m (zoom 18) não agrupa mais
      maxClusterRadius: function (z) { return z >= 17 ? 40 : 50; },
      disableClusteringAtZoom: window.MapaRotulos ? window.MapaRotulos.ZOOM_SEM_AGRUPAR : 18,
      spiderfyOnMaxZoom: true,
      zoomToBoundsOnClick: true,
      iconCreateFunction: function (grupo) {
        var filhos = grupo.getAllChildMarkers();
        var cont = { poi: 0, relato: 0, foto: 0, verif: 0, import: 0 }, critico = false, vitimas = [];
        filhos.forEach(function (m) {
          var t = cont[m.options.tipoPonto] != null ? m.options.tipoPonto : 'poi';
          cont[t]++;
          if (m.options.critico) critico = true;
          if (m.options.vitima) vitimas.push(m.getLatLng());
        });
        // relato e ponto da mesma vítima (a menos de 30 m) contam como uma só
        var vitima = vitimas.filter(function (ll, i) { return !vitimas.slice(0, i).some(function (o) { return o.distanceTo(ll) < 30; }); }).length;
        var cores = [];
        TIPOS_PONTO_ORDEM.forEach(function (t) { for (var i = 0; i < cont[t]; i++) cores.push(COR_TIPO_PONTO[t]); });
        var anel = window.MapaRotulos ? window.MapaRotulos.fatiasDeCor(cores) : cores[0] + ' 0deg 360deg';
        var dica = TIPOS_PONTO_ORDEM.filter(function (t) { return cont[t]; })
          .map(function (t) { return cont[t] + ' ' + ROTULO_TIPO_PONTO[t][cont[t] === 1 ? 0 : 1]; }).join(', ') +
          (vitima ? ' · inclui vítima localizada' : '') + (critico ? ' · inclui área de risco ou pedido de ajuda' : '') + '. Toque para aproximar.';
        return L.divIcon({
          className: 'cluster-wrap',
          html: '<div class="cluster cluster-pontos' + (critico ? ' cluster-critico' : '') + (vitima ? ' cluster-vitima' : '') + '" style="background:conic-gradient(' + anel + ')" title="' + C.esc(dica) + '">' +
            '<b>' + filhos.length + '</b>' + (critico ? '<i class="cl-alerta" aria-hidden="true">!</i>' : '') +
            // vítima dentro do grupo: marca "+" verde (com a quantidade) e etiqueta fixa ao lado, em qualquer zoom
            (vitima ? '<i class="cl-vitima" aria-hidden="true">+' + (vitima > 1 ? vitima : '') + '</i><span class="cl-vitima-rotulo">' + (vitima > 1 ? vitima + ' VÍTIMAS' : 'VÍTIMA') + '</span>' : '') + '</div>',
          iconSize: [38, 38],
          iconAnchor: [19, 19],
        });
      },
    });
  }

  // O que o resumo de longe (js/mapa-resumo.js) agrupa junto: as pessoas no mapa e tudo que está nos grupos de pontos
  // (relatos, fotos, pontos de interesse, indicações, importados e a vítima encontrada). Lê o estado de agora.
  function coletarParaResumo() {
    var itens = [];
    if (est.prefsMapa.pessoas) {
      est.participantes.forEach(function (p) {
        var mk = p.marcador;
        if (!mk) return;
        var ll = mk.getLatLng();
        var cls = classesMarcador(p);
        itens.push({
          id: 'p' + p.id, familia: 'pessoa', lat: ll.lat, lng: ll.lng,
          cor: mk.options.corAgrupado, nome: p.dados.nome,
          ajuda: /(^| )ajuda( |$)/.test(cls), saida: /(^| )saida( |$)/.test(cls),
          chave: cls + '|' + p.dados.nome + '|' + textoRotulo(p),
          icon: function () { return criarIcone(p); },   // só monta o ícone de quem for desenhado isolado
          marcador: mk, titulo: mk.options.title, alt: mk.options.alt, zIndexOffset: mk.options.zIndexOffset,
        });
      });
    }
    [est.camadaPontos, est.camadaPontosFixos].forEach(function (g) {
      if (!g || !g.getLayers) return;
      g.getLayers().forEach(function (mk) {
        if (!mk.getLatLng) return;
        var ll = mk.getLatLng();
        itens.push({
          id: 'k' + L.stamp(mk), familia: 'ponto', lat: ll.lat, lng: ll.lng,
          tipo: mk.options.tipoPonto || 'poi', critico: Boolean(mk.options.critico), vitima: Boolean(mk.options.vitima),
          chave: String(L.stamp(mk.options.icon)),
          icon: mk.options.icon, marcador: mk, titulo: mk.options.title, alt: mk.options.alt, zIndexOffset: mk.options.zIndexOffset,
        });
      });
    });
    return itens;
  }

  // Cada marcador de ponto vai para o agrupamento, exceto os "fixos" (vítima encontrada),
  // que ficam sempre soltos e por cima.
  function camadaDoPonto(mk) { return mk.options.fixo ? est.camadaPontosFixos : est.camadaPontos; }

  // Marcadores de outros módulos (binômio, drone e água, camadas importadas) entram no mesmo agrupamento e
  // diminuem com o zoom como os demais. Cada módulo guarda a própria lista e a tira antes de redesenhar.
  // tipo: 'verif' (indicações a verificar) ou 'import' (pontos importados).
  function agruparMarcadores(lista, tipo) {
    if (!est.camadaPontos || !lista || !lista.length) return;
    lista.forEach(function (mk) { mk.options.tipoPonto = tipo; mk.options.pane = 'pontos'; });
    if (est.camadaPontos.addLayers) est.camadaPontos.addLayers(lista); else lista.forEach(function (mk) { est.camadaPontos.addLayer(mk); });
  }
  function desagruparMarcadores(lista) {
    if (!est.camadaPontos || !lista || !lista.length) return;
    if (est.camadaPontos.removeLayers) est.camadaPontos.removeLayers(lista); else lista.forEach(function (mk) { est.camadaPontos.removeLayer(mk); });
  }
  function mostrarPonto(mk, visivel) {
    var c = mk && camadaDoPonto(mk);
    if (!c) return;
    if (visivel) { if (!c.hasLayer(mk)) c.addLayer(mk); }
    else if (c.hasLayer(mk)) c.removeLayer(mk);
  }

  // Legenda editável: cada linha tem uma chave; o usuário pode trocar o texto ou ocultar a linha.
  // Fica guardado neste aparelho (vale para todas as operações). Os nomes dos grupos vêm do cadastro.
  var CHAVE_LEGENDA = 'gbs-legenda';
  var ITENS_LEGENDA = [
    { chave: 'militar', secao: 'part', icone: '<span class="simbolo simbolo-militar"><span>M</span></span>', padrao: 'Militar' },
    { chave: 'civil', secao: 'part', icone: '<span class="simbolo simbolo-civil"><span>C</span></span>', padrao: 'Civil' },
    { chave: 'responsavel', secao: 'part', icone: '<span class="simbolo simbolo-responsavel"><span>R</span></span>', padrao: 'Responsável da operação' },
    { chave: 'resp_grupo', secao: 'part', icone: '<span class="lg-resp-grupo"><span class="simbolo simbolo-militar em-grupo" style="--cor-grupo:' + GRUPO_CORES[0] + ';background:' + GRUPO_CORES[0] + '"><span>M</span></span></span>', padrao: 'Responsável do grupo' },
    { chave: 'antigo', secao: 'part', icone: '<span class="antigo"><span class="simbolo simbolo-civil" style="background:#6b7280"><span>·</span></span></span>', padrao: 'Última posição antiga' },
    { chave: 'foto', secao: 'mapa', icone: '<span class="mk-foto mk-foto-legenda"><span class="ico-camera"></span></span>', padrao: 'Foto' },
    { chave: 'relato', secao: 'mapa', icone: '<span class="mk-relato mk-relato-legenda"><span>P</span></span>', padrao: 'Relato' },
    { chave: 'poi', secao: 'mapa', icone: '<span class="mk-poi mk-poi-legenda poi-ENCONTRO"><span>E</span></span>', padrao: 'Ponto de interesse' },
    { chave: 'base', secao: 'mapa', icone: '<span class="mk-poi mk-poi-legenda poi-BASE"><span>B</span></span>', padrao: 'Base' },
    { chave: 'cluster_pontos', secao: 'mapa', icone: '<span class="cluster cluster-pontos cluster-legenda" style="background:conic-gradient(#38bdf8 0 120deg, #f97316 0 240deg, #a855f7 0)"><b>3</b></span>', padrao: 'Pontos, relatos e fotos agrupados' },
    { chave: 'cluster_pessoas', secao: 'mapa', icone: '<span class="cluster-pessoas cluster-legenda" style="background:conic-gradient(#ef4444 0 180deg, #3b82f6 0)"><b>2</b></span>', padrao: 'Pessoas agrupadas' },
    { chave: 'local', secao: 'mapa', icone: '<span class="mk-local mk-local-legenda" aria-hidden="true">◎</span>', padrao: 'Local da operação' },
    { chave: 'setor', secao: 'mapa', icone: '<span class="setor-legenda"></span>', padrao: 'Setor de busca' },
    { chave: 'trilha_gps', secao: 'mapa', icone: '<span class="lg-trilha-gps"></span>', padrao: 'Trilha de GPS (registrada pelo aparelho)' },
    { chave: 'trilha_planejada', secao: 'mapa', icone: '<span class="lg-trilha-desenhada lg-planejada"></span>', padrao: 'Trilha desenhada · planejada' },
    { chave: 'trilha_percorrida', secao: 'mapa', icone: '<span class="lg-trilha-desenhada lg-percorrida"></span>', padrao: 'Trilha desenhada · percorrida' },
    { chave: 'rota', secao: 'mapa', icone: '<span class="lg-linha-rota"></span>', padrao: 'Rota até o destino' },
    { chave: 'falha', secao: 'mapa', icone: '<span class="lg-lacuna"></span>', padrao: 'Falha' },
  ];
  function prefsLegenda() {
    var v = C.local.ler(CHAVE_LEGENDA, null) || {};
    return { rotulos: v.rotulos || {}, ocultos: v.ocultos || {} };
  }

  function linhaLegenda(item, pref) {
    var texto = pref.rotulos[item.chave] || item.padrao;
    return '<div class="legenda-linha" data-legenda="' + item.chave + '">' + item.icone + '<span><b>' + C.esc(texto) + '</b></span></div>';
  }

  function renderizarLegenda() {
    var corpo = est.legendaCorpo;
    if (!corpo || !est.participantes || !est.membros) return;
    var pref = prefsLegenda();
    var presentes = { militar: false, civil: false, responsavel: false, resp_grupo: false, antigo: false };
    est.participantes.forEach(function (p) { if (!p.dados.removido) presentes[tipoDe(p.dados)] = true; });
    est.membros.forEach(function (mapa) { mapa.forEach(function (m) { if (m.papel === 'responsavel') presentes.resp_grupo = true; }); });
    presentes.antigo = Array.from(est.participantes.values()).some(function (p) { return !p.dados.removido && posicaoAntiga(p); });
    function linhas(secao) {
      return ITENS_LEGENDA.filter(function (it) {
        return it.secao === secao && !pref.ocultos[it.chave] && (secao !== 'part' || presentes[it.chave]);
      }).map(function (it) { return linhaLegenda(it, pref); }).join('');
    }
    var grupos = Array.from(est.grupos.values()).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
    var listaGrupos = grupos.length
      ? '<ul class="legenda-grupos">' + grupos.map(function (g) {
        var n = est.membros.has(g.id) ? est.membros.get(g.id).size : 0;
        return '<li>' + htmlChipGrupo(g, 'legenda-cor') + '<span class="legenda-grupo-nome">' + C.esc(g.nome) + '</span><small class="muted">' + n + ' integrante' + (n === 1 ? '' : 's') + '</small></li>';
      }).join('') + '</ul>'
      : '<p class="muted legenda-vazio">Nenhum grupo cadastrado nesta operação.</p>';
    var noMapa = linhas('mapa');
    corpo.innerHTML =
      '<h4 class="legenda-titulo">Participantes</h4>' +
      (linhas('part') || '<p class="muted legenda-vazio">Nenhum participante ainda.</p>') +
      '<h4 class="legenda-titulo">Grupos ativos</h4>' + listaGrupos +
      (noMapa ? '<h4 class="legenda-titulo">No mapa</h4>' + noMapa : '') +
      '<button type="button" class="btn btn-pequeno legenda-editar" id="legenda-editar">✎ Editar legenda</button>';
    corpo.querySelector('#legenda-editar').addEventListener('click', abrirEditarLegenda);
  }

  function abrirEditarLegenda() {
    var pref = prefsLegenda();
    var campos = {};
    var secoes = [['part', 'Participantes (só aparecem os tipos que estão na operação)'], ['mapa', 'No mapa']];
    var corpo = secoes.map(function (sec) {
      return UI.el('fieldset', { classe: 'legenda-edicao' }, [UI.el('legend', { texto: sec[1] })].concat(ITENS_LEGENDA.filter(function (it) { return it.secao === sec[0]; }).map(function (it) {
        var txt = UI.el('input', { classe: 'campo campo-pequeno', maxlength: '60', value: pref.rotulos[it.chave] || '', placeholder: it.padrao, 'aria-label': 'Texto para "' + it.padrao + '"' });
        var ver = UI.el('input', { type: 'checkbox', checked: pref.ocultos[it.chave] ? null : true, 'aria-label': 'Mostrar "' + it.padrao + '" na legenda' });
        campos[it.chave] = { txt: txt, ver: ver };
        var ico = UI.el('span', { classe: 'legenda-edicao-ico', 'aria-hidden': 'true' });
        ico.innerHTML = it.icone;
        return UI.el('div', { classe: 'legenda-edicao-linha', 'data-legenda': it.chave }, [ver, ico, txt]);
      })));
    });
    var fechar = UI.abrirModal(UI.el('form', { classe: 'form-legenda', novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      var novo = { rotulos: {}, ocultos: {} };
      Object.keys(campos).forEach(function (k) {
        var t = campos[k].txt.value.replace(/\s+/g, ' ').trim();
        if (t) novo.rotulos[k] = t;
        if (!campos[k].ver.checked) novo.ocultos[k] = true;
      });
      C.local.gravar(CHAVE_LEGENDA, novo);
      fechar();
      renderizarLegenda();
      UI.aviso('Legenda atualizada (neste aparelho).', 'ok');
    } }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Legenda do mapa' }, [UI.dica('Muda só o texto da legenda, não o mapa. Fica neste aparelho. Os nomes dos grupos mudam em Ferramentas → Grupos.')]),
    ].concat(corpo).concat([
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', id: 'legenda-padrao', texto: 'Padrão', onclick: function () {
          Object.keys(campos).forEach(function (k) { campos[k].txt.value = ''; campos[k].ver.checked = true; });
        } }),
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }),
        UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'legenda-salvar', texto: 'Salvar' }),
      ]),
    ])));
  }

  function marcadoresDe(tipo) {
    if (tipo === 'pontos') return Array.from(est.pontosInt.values()).map(function (p) { return p.marcador; }).filter(Boolean);
    return Array.from((tipo === 'fotos' ? est.fotosMarc : est.relatosMarc).values());
  }

  function trocarCamada(nome) {
    if (!est.mapa || !est.camadasBase || !est.camadasBase[nome]) return;
    if (nome !== est.camadaAtual) {
      est.mapa.removeLayer(est.camadasBase[est.camadaAtual]);
      est.camadasBase[nome].addTo(est.mapa);
      est.camadaAtual = nome;
    }
    atualizarMisturaSetores();
    definirPrefMapa('camada', nome);
    aplicarBase3D(nome);   // se o 3D estiver aberto, troca o fundo dele também
  }

  // Troca o fundo do relevo 3D sem fechar a visão 3D (câmera e marcadores continuam).
  function aplicarBase3D(nome) {
    var v = est.visao3d;
    if (!v || !v.mapa || !BASES_3D[nome]) return;
    var base = BASES_3D[nome];
    try {
      if (v.mapa.getLayer('base')) v.mapa.removeLayer('base');
      if (v.mapa.getSource('base')) v.mapa.removeSource('base');
      v.mapa.addSource('base', { type: 'raster', tiles: base.tiles, tileSize: 256, maxzoom: base.maxzoom, attribution: base.attribution });
      v.mapa.addLayer({ id: 'base', type: 'raster', source: 'base' }, 'sombreamento');
    } catch (e) {
      UI.aviso('Não foi possível trocar o fundo do 3D: ' + e.message, 'erro', 6000);
    }
    atualizarMenu();
  }

  function definirPrefMapa(chave, valor) {
    est.prefsMapa[chave] = valor;
    C.local.gravar(CHAVE_PREFS_MAPA, est.prefsMapa);
    if (est.mapa) {
      if ((chave === 'fotos' || chave === 'relatos' || chave === 'pontos') && est.camadaPontos) {
        var lista = marcadoresDe(chave);
        var agrupados = lista.filter(function (mk) { return !mk.options.fixo; });
        if (est.camadaPontos.addLayers) {
          if (valor) est.camadaPontos.addLayers(agrupados); else est.camadaPontos.removeLayers(agrupados);
        } else {
          agrupados.forEach(function (mk) { mostrarPonto(mk, valor); });
        }
        lista.forEach(function (mk) { if (mk.options.fixo) mostrarPonto(mk, valor); });
        if ((est.focoPessoa || est.filtroDia) && chave !== 'pontos') aplicarFocoPontos();
      }
      if (chave === 'legenda' && est.legenda) { if (valor) est.legenda.addTo(est.mapa); else est.legenda.remove(); }
      if (chave === 'setores' && est.camadaSetores) { if (valor) est.camadaSetores.addTo(est.mapa); else est.camadaSetores.remove(); }
      if (chave === 'pontos' && est.camadaPontosInt) { if (valor) est.camadaPontosInt.addTo(est.mapa); else est.camadaPontosInt.remove(); }
      if (chave === 'local') desenharLocalOp();
      if (chave === 'tmPlanejadas' || chave === 'tmPercorridas') redesenharTrilhasManuais();
      if (chave === 'nomesMapa') $('mapa').classList.toggle('esconder-rotulos', !valor);
      if (chave === 'agrupar') montarCamadaPessoas();
      if (chave === 'pessoas' && est.camadaPessoas) {
        $('mapa').classList.toggle('ocultar-pessoas', !valor);
        est.rotulos.agendar();
        if (est.circuloPrecisao) { if (valor) est.circuloPrecisao.addTo(est.mapa); else est.circuloPrecisao.remove(); }
      }
    }
    atualizarMenu();
  }

  /* ---------- Menu de ferramentas ---------------------------------- */
  // Funções anunciadas que ainda não existem (Integrações)
  function avisoEmBreve(titulo, texto) {
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', texto: titulo }),
      UI.el('p', null, [UI.el('span', { classe: 'selo selo-neutro', texto: 'Em breve' })]),
      UI.el('p', { texto: texto }),
      UI.rodape([UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Entendi', onclick: function () { fechar(); } })]),
    ]));
  }

  function alternarMenu() {
    if ($('menu-ferramentas').hidden) abrirMenu(); else fecharMenu(true);
  }

  function abrirMenu() {
    atualizarMenu();
    $('menu-ferramentas').hidden = false;
    $('btn-ferramentas').setAttribute('aria-expanded', 'true');
    document.body.classList.add('menu-aberto');
    var primeiro = $('menu-ferramentas').querySelector('.menu-item:not([hidden]):not([disabled])');
    if (primeiro) setTimeout(function () { primeiro.focus(); }, 20);
  }

  function fecharMenu(devolverFoco) {
    var menu = $('menu-ferramentas');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    $('btn-ferramentas').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('menu-aberto');
    var filtro = $('menu-filtro');
    if (filtro && filtro.value) { filtro.value = ''; filtro.dispatchEvent(new Event('input')); }
    if (devolverFoco) $('btn-ferramentas').focus();
  }

  // Ação = item que faz algo fora do menu (abre janela, inicia desenho…). Chaves
  // (aria-pressed), escolhas (role="radio") e o seletor de coordenadas não são ações.
  function ehAcaoDoMenu(item) {
    return !item.classList.contains('menu-select') && !item.hasAttribute('aria-pressed') && item.getAttribute('role') !== 'radio';
  }

  // Grupos do menu: abertos/fechados como o usuário deixou (neste aparelho).
  function iniciarGruposMenu() {
    var salvos = C.local.ler(CHAVE_GRUPOS_MENU) || {};
    document.querySelectorAll('#menu-ferramentas details.menu-grupo[data-grupo]').forEach(function (d) {
      var nome = d.getAttribute('data-grupo');
      if (typeof salvos[nome] === 'boolean') d.open = salvos[nome];
      d.addEventListener('toggle', function () {
        var atual = C.local.ler(CHAVE_GRUPOS_MENU) || {};
        atual[nome] = d.open;
        C.local.gravar(CHAVE_GRUPOS_MENU, atual);
      });
    });
  }

  // Um botão "Setor": ao tocar, escolhe como criar — desenhando a área ou por raio.
  function escolherTipoSetor() {
    if (!podeAlterar()) return;
    fecharMenu(false);
    var fechar = UI.abrirModal(UI.el('div', { classe: 'escolha-setor' }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Novo desenho no mapa' }),
      UI.el('div', { classe: 'opcoes-setor' }, [
        UI.el('button', { classe: 'opcao-setor', type: 'button', id: 'setor-tipo-poligono', onclick: function () { fechar(true); iniciarDesenho('poligono'); } }, [
          UI.el('span', { classe: 'opcao-setor-ico', 'aria-hidden': 'true', texto: '⬠' }),
          UI.el('strong', { texto: 'Desenhar a área' }), UI.el('small', { texto: 'toque nos cantos do setor no mapa' })]),
        UI.el('button', { classe: 'opcao-setor', type: 'button', id: 'setor-tipo-raio', onclick: function () { fechar(true); iniciarDesenho('raio'); } }, [
          UI.el('span', { classe: 'opcao-setor-ico', 'aria-hidden': 'true', texto: '◯' }),
          UI.el('strong', { texto: 'Por raio' }), UI.el('small', { texto: 'toque no centro e informe o raio em metros' })]),
        UI.el('button', { classe: 'opcao-setor', type: 'button', id: 'area-tipo-proibida', onclick: function () { fechar(true); iniciarDesenho('poligono', { proibida: true }); } }, [
          UI.el('span', { classe: 'opcao-setor-ico', 'aria-hidden': 'true', texto: '⛔' }),
          UI.el('strong', { texto: 'Área proibida' }), UI.el('small', { texto: 'marca um lugar que a equipe não pode entrar' })]),
        UI.el('button', { classe: 'opcao-setor', type: 'button', id: 'area-tipo-sem-trilha', onclick: function () { fechar(true); iniciarAreaSemTrilha(); } }, [
          UI.el('span', { classe: 'opcao-setor-ico', 'aria-hidden': 'true', texto: '◌' }),
          UI.el('strong', { texto: 'Ocultar trilhas numa área' }), UI.el('small', { texto: 'círculo sem trilhas no mapa (ex.: em volta da base); raio de ' + RAIO_AREA_SEM_TRILHA + ' m' })]),
      ]),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } })]),
    ]));
  }

  /* ---------- Painel "Camadas" sobre o mapa -------------------------- */
  function camadasCompacto() {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 860px), (pointer: coarse)').matches);
  }

  function abrirCamadas() {
    atualizarMenu();
    if (camadasCompacto()) fecharMenu(false);
    $('camadas-painel').hidden = false;
    $('btn-camadas').setAttribute('aria-expanded', 'true');
    var marcado = $('camadas-painel').querySelector('[data-camada][aria-checked="true"]');
    if (marcado) setTimeout(function () { marcado.focus(); }, 20);
  }

  function fecharCamadas(devolverFoco) {
    var p = $('camadas-painel');
    if (!p || p.hidden) return;
    p.hidden = true;
    $('btn-camadas').setAttribute('aria-expanded', 'false');
    if (devolverFoco) { var bc = $('btn-camadas'); (bc.offsetParent ? bc : document.querySelector('.acoes-zona [data-acao="btn-camadas"]') || bc).focus(); }
  }

  // 2D/3D: o botão do 3D só fica ativo se o aparelho tem gráficos 3D (WebGL).
  function iniciarModo3D() {
    var nota = $('nota-3d');
    if (suportaWebGL()) {
      nota.className = 'camadas-nota';
      nota.textContent = 'O relevo 3D abre em tela cheia e precisa de internet.';
    } else {
      $('menu-3d').disabled = true;
      $('menu-3d').title = 'Indisponível neste aparelho (sem WebGL)';
      nota.className = 'camadas-nota aviso-3d';
      nota.textContent = 'Relevo 3D indisponível: este aparelho ou navegador não tem gráficos 3D (WebGL). Para ver o relevo, use o tipo de mapa Topográfico.';
    }
    nota.hidden = false;
    atualizarModoVisao();
  }

  function atualizarModoVisao() {
    var em3d = !$('visao-3d').hidden;
    $('modo-2d').setAttribute('aria-pressed', String(!em3d));
    $('menu-3d').setAttribute('aria-pressed', String(em3d));
  }

  // Tema do painel: "escuro" (padrão) ou "claro". Fica salvo neste aparelho.
  var CHAVE_TEMA = 'gbs-painel-tema';
  function definirTema(tema) {
    var valor = tema === 'claro' ? 'claro' : 'escuro';
    document.documentElement.setAttribute('data-tema', valor);
    atualizarMisturaSetores();
    try { localStorage.setItem(CHAVE_TEMA, valor); } catch (e) { /* sem armazenamento: vale só nesta página */ }
    atualizarBotoesTema();
    if (est.mapa) setTimeout(function () { if (est.mapa) est.mapa.invalidateSize({ pan: false }); }, 60);
  }

  function atualizarBotoesTema() {
    var atual = document.documentElement.getAttribute('data-tema') || 'escuro';
    document.querySelectorAll('.menu-tema [data-tema]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-tema') === atual));
    });
  }

  /* ---------- Modos rápidos do mapa ("mostrar só …") ----------------- */
  // Cada modo liga exatamente estas camadas e desliga as outras; mexer numa camada
  // depois vira "personalizado". O rastreamento e os dados não mudam, só o que aparece.
  var CAMADAS_MODO = ['pessoas', 'trilhas', 'desenhadas', 'setores', 'pontos', 'relatos', 'fotos', 'local'];
  var MODOS_MAPA = {
    tudo: { rotulo: 'Tudo', liga: CAMADAS_MODO },
    equipes: { rotulo: 'Equipes', liga: ['pessoas', 'trilhas'] },
    cobertura: { rotulo: 'Cobertura', liga: ['trilhas', 'desenhadas', 'setores'] },
    setores: { rotulo: 'Setores', liga: ['setores'] },
    pontos: { rotulo: 'Pontos', liga: ['pontos', 'local'] },
    fotos: { rotulo: 'Fotos', liga: ['fotos'] },
    relatos: { rotulo: 'Relatos', liga: ['relatos'] },
  };
  function camadaLigada(k) {
    if (k === 'trilhas') return todasTrilhasVisiveis();
    if (k === 'desenhadas') return est.prefsMapa.tmPlanejadas !== false && est.prefsMapa.tmPercorridas !== false;
    return Boolean(est.prefsMapa[k]);
  }
  function modoMapaAtual() {
    var achado = null;
    Object.keys(MODOS_MAPA).some(function (m) {
      var liga = MODOS_MAPA[m].liga;
      var igual = CAMADAS_MODO.every(function (k) { return camadaLigada(k) === (liga.indexOf(k) >= 0); });
      if (igual) achado = m;
      return igual;
    });
    return achado;
  }
  function aplicarModoMapa(m) {
    var modo = MODOS_MAPA[m];
    if (!modo) return;
    CAMADAS_MODO.forEach(function (k) {
      var quer = modo.liga.indexOf(k) >= 0;
      if (camadaLigada(k) === quer) return;
      if (k === 'trilhas') definirTodasTrilhas(quer, true);
      else if (k === 'desenhadas') { definirPrefMapa('tmPlanejadas', quer); definirPrefMapa('tmPercorridas', quer); }
      else definirPrefMapa(k, quer);
    });
    atualizarMenu();
  }

  function todasTrilhasVisiveis() {
    var todas = true;
    est.participantes.forEach(function (p) { if (!p.trilhaVisivel) todas = false; });
    return todas;
  }

  // Mantém os estados (marcado/desmarcado) dos itens do menu iguais ao que está no mapa.
  function atualizarMenu() {
    document.querySelectorAll('[data-camada]').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-camada') === est.camadaAtual));
    });
    $('opt-fotos').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.fotos)));
    $('opt-relatos').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.relatos)));
    $('opt-setores').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.setores)));
    $('opt-pontos').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.pontos)));
    $('opt-desenhadas-planejadas').setAttribute('aria-pressed', String(est.prefsMapa.tmPlanejadas !== false));
    $('opt-desenhadas-percorridas').setAttribute('aria-pressed', String(est.prefsMapa.tmPercorridas !== false));
    $('opt-nomes').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.nomesMapa)));
    $('opt-pessoas').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.pessoas)));
    $('opt-coord').value = est.prefsMapa.coord || 'dec';
    var trilhasVisiveis = todasTrilhasVisiveis();
    $('opt-trilhas').setAttribute('aria-pressed', String(trilhasVisiveis));
    $('opt-trilhas-discretas').setAttribute('aria-pressed', String(trilhasDiscretas()));
    $('opt-local').setAttribute('aria-pressed', String(Boolean(est.prefsMapa.local)));
    $('menu-grupos-qtd').textContent = est.grupos.size ? String(est.grupos.size) : '';
    var ativas = missoesAtivas().length;
    $('menu-missoes-qtd').textContent = ativas ? ativas + ' ativo(s)' : '';
    // resumo no botão "Camadas": mapa de fundo e quantas camadas estão ocultas
    var nomesBase = { osm: 'Mapa', topo: 'Topográfico', satelite: 'Satélite' };
    var modo = modoMapaAtual();
    document.querySelectorAll('[data-modo-mapa]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-modo-mapa') === modo));
    });
    var filtrado = modo !== 'tudo';
    $('btn-camadas').classList.toggle('camadas-filtrado', filtrado);
    $('camadas-resumo').textContent = (nomesBase[est.camadaAtual] || '') +
      (!filtrado ? '' : modo ? ' · só ' + MODOS_MAPA[modo].rotulo.toLowerCase() : ' · personalizado');
    $('btn-camadas').setAttribute('aria-label', 'Camadas do mapa: ' + $('camadas-resumo').textContent);
    atualizarBotaoFiltro();
  }

  // Botão "Dia" no mapa (como Camadas): mostra o dia e a pessoa filtrados; aceso enquanto há filtro.
  function atualizarBotaoFiltro() {
    var b = $('btn-filtro-mapa');
    if (!b) return;
    var f = est.filtroDia;
    var p = est.focoPessoa && est.participantes.get(est.focoPessoa);
    var partes = [];
    if (f) { var x = f.dia.split('-'); partes.push(x[2] + '/' + x[1]); }
    if (p) partes.push(nomeExibido(p));
    var ativo = Boolean(f || p);
    b.classList.toggle('camadas-filtrado', ativo);
    $('filtro-resumo').textContent = partes.join(' · ');
    b.setAttribute('aria-label', 'Filtrar o mapa' + (ativo ? ': ' + partes.join(', ') : ''));
  }

  /* ---------- Lista lateral: ocultar e reabrir ----------------------- */
  function definirLateral(visivel) {
    est.lateralOculta = !visivel;
    C.local.gravar(CHAVE_LATERAL, est.lateralOculta);
    aplicarLateral(true);
    if (visivel) {
      var b = $('btn-ocultar-lateral');
      if (b) setTimeout(function () { b.focus(); }, 30);
    } else {
      setTimeout(function () { $('btn-mostrar-lateral').focus(); }, 30);
    }
  }

  // Ocultar a lista muda só a interface: dados, rastreamento e tempo real seguem iguais.
  function aplicarLateral(animar) {
    var oculta = est.lateralOculta && !gaveta.ativa;
    var semLista = oculta || (gaveta.ativa && gaveta.estado === 'fechada');   // celular com a lista fechada: também fora do foco
    document.body.classList.toggle('lateral-oculta', oculta);
    $('lateral').setAttribute('aria-hidden', String(semLista));
    if (semLista) $('lateral').setAttribute('inert', ''); else $('lateral').removeAttribute('inert');
    $('btn-mostrar-lateral').hidden = !oculta;
    atualizarBotaoReabrir();
    atualizarMenu();
    if (!est.mapa) return;
    // Acompanha a transição para o mapa ocupar o espaço sem "pular".
    var mapa = est.mapa;
    var fim = Date.now() + (animar ? 400 : 0);
    (function passo() {
      if (est.mapa !== mapa) return;
      mapa.invalidateSize({ pan: false });
      if (Date.now() < fim) requestAnimationFrame(passo);
    })();
  }

  function atualizarBotaoReabrir() {
    atualizarMenuMapa();
    var b = $('btn-mostrar-lateral');
    if (!b || b.hidden) return;
    var n = 0, alerta = false;
    est.participantes.forEach(function (p) {
      if (!p.dados.removido) n++;
      if (temAjuda(p) || saidaPendente(p) || naoLidasDe(p.id).length) alerta = true;
    });
    $('reabrir-qtd').textContent = String(n);
    $('reabrir-alerta').hidden = !alerta;
    b.title = 'Mostrar a lista de participantes' + (alerta ? ' (há alertas)' : '');
  }

  /* ---------- Área da operação: o enquadramento e o aviso de "você está longe" ---------- */
  // Quem está a mais do que isto do local da operação (ou da base) está "longe": não entra no enquadramento
  // (alguém acompanhando de casa fazia o mapa abrir até caber as duas cidades) e, se for este aparelho, o painel
  // pergunta antes de pôr a localização no mapa da equipe.
  var LONGE_DA_OPERACAO_M = 15000;
  var RAIO_MINIMO_ENQUADRE_M = 1000;
  // Centro da operação: o local do cadastro; sem ele, a base (ponto BASE); sem os dois, null.
  function centroDaOperacao() {
    var op = est.op;
    if (op && op.local_lat != null && op.local_lng != null) return { lat: op.local_lat, lng: op.local_lng, tipo: 'local' };
    var bases = basesDaTrilha();
    return bases.length ? { lat: bases[0].lat, lng: bases[0].lng, tipo: 'base' } : null;
  }
  // Enquadra um raio em volta do centro: 1 km no mínimo, crescendo até caber quem e o que está na área da operação
  // (pessoas, setores e pontos a até 15 km). O que está mais longe fica de fora.
  function enquadrarCentro(c) {
    var raio = RAIO_MINIMO_ENQUADRE_M;
    function conta(lat, lng) {
      if (lat == null || lng == null) return;
      var d = C.distancia(c.lat, c.lng, lat, lng);
      if (d <= LONGE_DA_OPERACAO_M && d > raio) raio = d;
    }
    est.participantes.forEach(function (p) {
      var pos = posicaoAtual(p);
      if (pos && visivelNoMapa(p) && !p.dados.removido) conta(pos.lat, pos.lng);
    });
    est.setores.forEach(function (x) {
      var d = x && x.d;
      if (!d) return;
      if (d.forma === 'circulo') conta(d.centro_lat, d.centro_lng);
      else (d.pontos || []).forEach(function (q) { conta(q[0], q[1]); });
    });
    est.pontosInt.forEach(function (x) { if (x && x.d) conta(x.d.lat, x.d.lng); });
    est.mapa.fitBounds(L.latLng(c.lat, c.lng).toBounds(raio * 2.15), { padding: [20, 20], maxZoom: 17 });
  }
  // Botão ⤢ do mapa e enquadramentos automáticos: o local da operação; sem local cadastrado, a base; sem base, a
  // posição de quem está no painel (só no toque do botão); sem nada disso, os participantes, como era antes.
  function enquadrarOperacao(pedirMinhaPosicao) {
    if (!est.mapa) return;
    var c = centroDaOperacao();
    if (c) { enquadrarCentro(c); return; }
    if (!pedirMinhaPosicao || est.publico) { enquadrarTodos(); return; }
    var opId = est.op && est.op.id;
    obterMinhaPosicao().then(function (r) {
      if (!est.mapa || !est.op || est.op.id !== opId) return;
      if (r && r.ok) est.mapa.setView([r.lat, r.lng], Math.max(est.mapa.getZoom(), 15));
      else enquadrarTodos();
    });
  }

  function enquadrarTodos() {
    var pts = [];
    est.participantes.forEach(function (p) {
      var pos = posicaoAtual(p);
      if (pos && visivelNoMapa(p)) pts.push([pos.lat, pos.lng]);
    });
    if (!pts.length && est.op && est.op.local_lat != null) pts.push([est.op.local_lat, est.op.local_lng]);
    if (!pts.length) {
      UI.aviso(filtroAtivo() ? 'Nenhum membro dos grupos mostrados tem posição ainda.' : 'Nenhum participante com posição ainda.');
      return;
    }
    if (pts.length === 1) est.mapa.setView(pts[0], Math.max(est.mapa.getZoom(), 16));
    else est.mapa.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 17 });
  }

  function centralizar(id) {
    var p = est.participantes.get(id);
    var pos = p && posicaoAtual(p);
    if (!pos) {
      UI.aviso('Este participante ainda não enviou posição.');
      return;
    }
    est.mapa.setView([pos.lat, pos.lng], Math.max(est.mapa.getZoom(), 17));
  }

  /* ------------------------------------------------------------------ */
  /* Carga de dados e sincronização                                       */
  /* ------------------------------------------------------------------ */
  // Posições com na_base (migração 066: ponto de entrada na base, que não entra na linha da trilha); banco antigo: sem a coluna.
  // Posições em páginas pela chave (id), na ordem: cada página custa o mesmo para o banco, e quem passa aoPagina
  // recebe as posições assim que chegam (as trilhas vão aparecendo durante a carga).
  // limites (opcional): função que devolve { min, max } do id; com ela a carga vai em 4 faixas ao mesmo tempo.
  async function consultarPosicoes(montar, aoPagina, limites) {
    var cols = 'id,participante_id,lat,lng,precisao,registrado_em,recebido_em' + (est.semNaBase ? '' : ',na_base');
    try {
      if (limites) return await C.consultarPorChaveEmFaixas(function () { return montar(cols); }, 'id', 1000, aoPagina, limites, 6);
      return await C.consultarPorChave(function () { return montar(cols); }, 'id', 1000, aoPagina);
    } catch (e) {
      if (!est.semNaBase && /na_base/.test(String(e.original && (e.original.message || e.original.details) || e.message))) {
        est.semNaBase = true;
        return consultarPosicoes(montar, aoPagina, limites);
      }
      throw e;
    }
  }

  // Carga inicial. Primeiro os participantes (uma consulta pequena): a lista aparece logo. Depois, em paralelo,
  // posições (várias páginas ao mesmo tempo), mensagens, fotos, áreas, grupos, vítimas, permanências e missões.
  // Antes era tudo em fila: a lista e os setores só apareciam depois que todas as posições tinham chegado.
  // menor e maior id das posições da operação (duas consultas pequenas, pelo índice) para dividir a carga em faixas
  function limitesDasPosicoes(opId) {
    var base = function (asc) { return C.consultar(C.cliente.from('posicoes').select('id').eq('operacao_id', opId).order('id', { ascending: asc }).limit(1)); };
    return Promise.all([base(true), base(false)]).then(function (r) {
      return r[0] && r[0].length ? { min: r[0][0].id, max: r[1][0].id } : null;
    });
  }

  async function carregarTudo(adiantado) {
    var opId = est.op.id;
    if (adiantado && adiantado.opId !== opId) adiantado = null;
    function ainda() { return Boolean(est.op && est.op.id === opId); }
    var falhas = [];
    function falhou(e) { falhas.push(e); }
    try {
      var parts = adiantado ? await adiantado.participantes : null;
      if (!parts) {
        parts = await C.consultarTudo(function () {
          return C.cliente.from('participantes').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true });
        });
      }
      if (!ainda()) return;
      parts.forEach(upsertParticipante);
      renderizarLista();
    } catch (e) { falhou(e); }
    if (!ainda()) return;

    // O essencial para trabalhar (setores, pontos, grupos, fotos, vítimas, missões): quando chega, o painel é liberado.
    // As trilhas e as mensagens, que são o grosso de uma operação longa, continuam chegando com o aviso discreto.
    var essencial = Promise.all([
      carregarFotos(true).catch(falhou),
      carregarAreas().catch(falhou),
      carregarGrupos().catch(falhou),
      carregarVitimasLoc().catch(falhou),
      carregarPermanencias().catch(falhou),
      carregarMissoes(true).catch(falhou),
      carregarDescansos().catch(falhou),
      carregarTrechosApagados().catch(falhou),
    ]).then(function () {
      if (ainda() && !$('painel-carregando').hidden) carregandoPainel(true, true);
    });

    await emLoteLista(Promise.all([
      consultarPosicoes(function (cols) {
        return C.cliente.from('posicoes').select(cols).eq('operacao_id', opId).order('id', { ascending: true });
      }, function (pagina) {
        if (ainda()) adicionarPontosLote(pagina);   // cada página entra na hora: as trilhas vão aparecendo
      }, function () {
        // os limites pedidos junto com a operação servem se chegaram; senão consulta agora (posições novas depois deles
        // entram pelo tempo real e pela conferência periódica, que busca id > último)
        if (!adiantado) return limitesDasPosicoes(opId);
        return adiantado.limitesPosicoes.then(function (lim) { return lim === undefined ? limitesDasPosicoes(opId) : lim; });
      }).catch(falhou),
      C.consultarTudoParalelo(function () {
        return C.cliente.from('mensagens').select('*').eq('operacao_id', opId).order('criada_em', { ascending: true });
      }, 1000, 2).then(function (msgs) {
        if (ainda()) msgs.forEach(function (m) { receberMensagem(m, true); });
      }).catch(falhou),
      essencial,
    ]));
    if (!ainda()) return;
    if (falhas.length) {
      est.syncFalhou = true;
      UI.aviso('Falha ao carregar dados: ' + (falhas[0].message || falhas[0]), 'erro');
    } else {
      est.ultimoSyncOk = Date.now();
      est.syncFalhou = false;
    }
    renderizarLista();
    renderizarCentral();
    atualizarContadorMsgs();
    atualizarPilula();
    if (!est.jaEnquadrou && temAlgumaPosicao()) {
      est.jaEnquadrou = true;
      enquadrarAutomatico();
    }
    avisarTrilhasOcultas();
  }

  // As trilhas de GPS podem ter sido ocultadas (Camadas → Trilhas de GPS). A escolha fica lembrada neste aparelho e
  // vale para todas as operações: sem este aviso, parecia que a trilha não tinha sido gravada.
  function avisarTrilhasOcultas() {
    if (est.prefsMapa.trilhas !== false) return;
    var comPontos = 0;
    est.participantes.forEach(function (p) { if (p.pontos.length > 1) comPontos++; });
    if (!comPontos) return;
    UI.aviso('As trilhas de GPS estão ocultas neste aparelho (' + comPontos + (comPontos > 1 ? ' pessoas têm' : ' pessoa tem') +
      ' trilha gravada). Para mostrar: Camadas → Trilhas de GPS.', 'erro', 'fixo');
  }

  // Conferência periódica: recupera eventos perdidos (queda do tempo real,
  // celular do responsável sem internet etc.). Busca só posições novas (id > último).
  async function sincronizar() {
    if (!est.op || est.sincronizando) return;
    est.sincronizando = true;
    var opId = est.op.id;
    try {
      var op = await C.consultar(C.cliente.from('operacoes').select('*').eq('id', opId).maybeSingle());
      if (!est.op || est.op.id !== opId) return;
      if (!op) {
        UI.aviso('Esta operação foi excluída ou você não tem mais acesso a ela.', 'erro', 8000);
        location.hash = '';
        return;
      }
      if (op) {
        var mudou = op.status !== est.op.status || op.dados_apagados_em !== est.op.dados_apagados_em;
        var mudouCadastro = op.atualizado_em !== est.op.atualizado_em;
        var mudouLacuna = op.gps_lacuna_s !== est.op.gps_lacuna_s;
        est.op = op;
        if (mudou || mudouCadastro) renderizarCabecalho();
        if (mudou && op.dados_apagados_em) limparDadosDoMapa();
        if (mudouCadastro) { desenharLocalOp(); aplicarIntervaloGpsMeu(); }
        if (mudouLacuna) est.participantes.forEach(function (p) { sujarTrilha(p); });
      }
      var parts = await C.consultarTudo(function () {
        return C.cliente.from('participantes').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true });
      });
      if (!est.op || est.op.id !== opId) return;
      parts.forEach(upsertParticipante);

      // Em paralelo (cada um trata a própria falha e confere se ainda é a mesma operação)
      var mesmaOp = function () { return Boolean(est.op && est.op.id === opId); };
      await emLoteLista(Promise.all([
        consultarPosicoes(function (cols) {
          return C.cliente.from('posicoes').select(cols).eq('operacao_id', opId).gt('id', est.maxPosId).order('id', { ascending: true });
        }, function (novos) { if (mesmaOp()) adicionarPontosLote(novos); }),
        C.consultar(C.cliente.from('mensagens').select('*').eq('operacao_id', opId).order('criada_em', { ascending: false }).limit(500))
          .then(function (msgs) { if (mesmaOp()) msgs.forEach(function (m) { receberMensagem(m, false); }); }),
        carregarFotos(false),
        carregarAreas(),
        carregarGrupos(),
        carregarVitimasLoc(),
        carregarPermanencias(),
        carregarMissoes(false),
        carregarDescansos(),
        carregarTrechosApagados(),
      ]));
      if (!mesmaOp()) return;

      est.ultimoSyncOk = Date.now();
      est.syncFalhou = false;
    } catch (e) {
      est.syncFalhou = true;
    } finally {
      est.sincronizando = false;
      atualizarPilula();
    }
  }

  // Ciclo independente do tempo real: verifica a cada 2 s se já passou o
  // intervalo (20 s com tempo real ativo, 8 s sem ele) e então sincroniza.
  function iniciarPolling() {
    clearInterval(est.timerPoll);
    est.ultimaTentativaSync = Date.now();
    est.timerPoll = setInterval(function () {
      if (!est.op || est.sincronizando) return;
      var ms = est.tempoReal === 'ok' && !est.syncFalhou ? LIM.pollingOkMs : LIM.pollingFalhaMs;
      if (Date.now() - est.ultimaTentativaSync >= ms) {
        est.ultimaTentativaSync = Date.now();
        sincronizar();
      }
    }, 2000);
  }

  function assinarTempoReal() {
    if (!est.op) return;
    var opId = est.op.id;
    var geracao = ++est.geracaoCanal;
    if (est.canal) {
      try { C.cliente.removeChannel(est.canal); } catch (e) { /* ignora */ }
    }
    est.tempoReal = 'conectando';
    var filtro = 'operacao_id=eq.' + opId;
    est.canal = C.cliente.channel('op-' + opId + '-' + geracao)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'participantes', filter: filtro }, function (ev) {
        if (ev.eventType === 'DELETE') return;
        if (ev.new && ev.new.id) { upsertParticipante(ev.new); renderizarLista(); }
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'posicoes', filter: filtro }, function (ev) {
        if (ev.new && ev.new.id) adicionarPonto(ev.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mensagens', filter: filtro }, function (ev) {
        if (ev.eventType === 'DELETE') { if (ev.old && ev.old.id) removerMensagem(ev.old.id); return; }
        if (ev.new && ev.new.id) receberMensagem(ev.new, false);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fotos', filter: filtro }, function (ev) {
        if (ev.eventType === 'DELETE') { if (ev.old && ev.old.id) removerFoto(ev.old.id); return; }
        if (ev.new && ev.new.id) adicionarFoto(ev.new, false);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'setores', filter: filtro }, agendarAreas)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pontos_interesse', filter: filtro }, agendarAreas)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tipos_ponto' }, agendarAreas)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categorias_ponto_estilo' }, agendarAreas)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'destinos', filter: filtro }, agendarAreas)
      .subscribe(function (status) {
        if (geracao !== est.geracaoCanal) return;
        if (status === 'SUBSCRIBED') {
          est.tempoReal = 'ok';
          clearTimeout(est.timerReassinar);
          if (est.precisaRecarregar) {
            est.precisaRecarregar = false;
            sincronizar();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          est.tempoReal = 'falha';
          est.precisaRecarregar = true;
          clearTimeout(est.timerReassinar);
          est.timerReassinar = setTimeout(function () {
            if (geracao === est.geracaoCanal && est.tempoReal !== 'ok') assinarTempoReal();
          }, 15000);
        }
        atualizarPilula();
      });
  }

  // Tabelas novas (fichas de vítimas, grupos, deslocamentos, alertas) num canal
  // próprio: se o banco ainda não tiver as migrações 007–010, o canal principal
  // (participantes, posições, mensagens…) continua funcionando. A conferência
  // periódica (sincronizar) também busca esses dados, então nada se perde.
  function assinarTempoRealExtras() {
    if (!est.op) return;
    var opId = est.op.id;
    if (est.canalExtras) {
      try { C.cliente.removeChannel(est.canalExtras); } catch (e) { /* ignora */ }
    }
    var filtro = 'operacao_id=eq.' + opId;
    try {
      est.canalExtras = C.cliente.channel('op-extras-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'vitimas', filter: filtro }, function () {
          if (window.Cadastro) window.Cadastro.aoMudarVitimas(opId);
          carregarFichas();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'grupos', filter: filtro }, agendarGrupos)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'grupo_membros', filter: filtro }, agendarGrupos)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'missoes', filter: filtro }, agendarMissoes)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'missao_membros', filter: filtro }, agendarMissoes)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'setor_permanencias', filter: filtro }, function (ev) {
          if (ev.new && ev.new.id) receberPermanencias([ev.new]);
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'vitima_localizacoes', filter: filtro }, function (ev) {
          if (ev.new && ev.new.id) receberVitimasLoc([ev.new]);
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alertas', filter: filtro }, function (ev) {
          if (ev.new && ev.new.id) receberAlerta(ev.new, false);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'alertas', filter: filtro }, function (ev) {
          if (ev.new && ev.new.id) receberAlerta(ev.new, true);
        })
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            // Sem as tabelas novas ou sem conexão: a conferência periódica cobre.
            clearTimeout(est.timerExtras);
            est.timerExtras = setTimeout(function () { if (est.op && est.op.id === opId && !est.semGrupos && !est.semMissoes) assinarTempoRealExtras(); }, 60000);
          }
        });
    } catch (e) { /* conferência periódica cobre */ }
  }

  function atualizarPilula() {
    var pil = $('pilula');
    if (!pil) return;
    var cls, txt;
    if (est.op && !operacaoViva()) {
      cls = 'parado'; txt = est.op.arquivada_em ? 'Arquivada · só leitura' : 'Encerrada · só leitura';
    } else if (est.publico && est.publico.falhas >= 2) {
      cls = 'sem_atualizacao'; txt = 'Sem conexão — reconectando';
    } else if (navigator.onLine === false || (est.syncFalhou && est.tempoReal !== 'ok')) {
      cls = 'sem_atualizacao'; txt = 'Sem conexão — reconectando';
    } else if (est.tempoReal === 'ok') {
      cls = 'conectado'; txt = 'Ao vivo';
    } else if (est.tempoReal === 'falha') {
      cls = 'instavel'; txt = 'Atualizando a cada ' + Math.round(LIM.pollingFalhaMs / 1000) + ' s';
    } else {
      cls = 'aguardando'; txt = 'Conectando…';
    }
    var html = '<span class="ponto ponto-' + cls + '"></span><span>' + C.esc(txt) + '</span>';
    if (pil.innerHTML !== html) pil.innerHTML = html;
    pil.title = cls === 'conectado' ? 'Tempo real ativo: as posições chegam na hora' : txt;
  }

  /* ------------------------------------------------------------------ */
  /* Participantes                                                        */
  /* ------------------------------------------------------------------ */
  // Nome de exibição dado pelo responsável (migração 029): vale no painel inteiro;
  // o nome que a pessoa digitou fica em nome_original (mostrado na ficha).
  function normalizarNomeParticipante(row) {
    if (!row || !('nome' in row)) return row;
    var r = Object.assign({}, row);
    r.nome_original = row.nome;
    if (row.nome_painel) r.nome = row.nome_painel;
    return r;
  }

  function upsertParticipante(row) {
    row = normalizarNomeParticipante(row);
    var p = est.participantes.get(row.id);
    if (!p) {
      p = { id: row.id, dados: row, pontos: [], trilhaVisivel: est.prefsMapa.trilhas !== false, marcador: null, trilha: null, li: null, cor: null };
      est.participantes.set(row.id, p);
      est.nomesCurtos = null;
      atribuirCores();
      // pontos que chegaram antes do cadastro do participante
      var orfaos = est.pontosOrfaos.filter(function (o) { return o.participante_id === row.id; });
      if (orfaos.length) {
        est.pontosOrfaos = est.pontosOrfaos.filter(function (o) { return o.participante_id !== row.id; });
        orfaos.forEach(function (o) { est.posIds.delete(o.id); adicionarPonto(o); });
      }
    } else {
      var antigo = p.dados;
      if (row.saida_solicitada_em && !antigo.saida_solicitada_em && !row.liberado_em) {
        UI.aviso((row.nome || 'Participante') + ' PEDIU PARA ENCERRAR o rastreamento. Abra a ficha para liberar.' + sufixoFiltro(row.id), 'erro', 15000);
        alarme();
      }
      p.dados = Object.assign({}, antigo, row);
      if (antigo.nome !== p.dados.nome || Boolean(antigo.removido) !== Boolean(p.dados.removido)) {
        if (p.li) { p.li.remove(); p.li = null; }
        renovarNomesCurtos();
      }
      // não regride a última posição se um ponto mais novo já chegou pelo fluxo de posições
      if (antigo.ultima_posicao_em && row.ultima_posicao_em &&
          C.paraMs(row.ultima_posicao_em) < C.paraMs(antigo.ultima_posicao_em)) {
        p.dados.ultima_lat = antigo.ultima_lat;
        p.dados.ultima_lng = antigo.ultima_lng;
        p.dados.ultima_precisao = antigo.ultima_precisao;
        p.dados.ultima_posicao_em = antigo.ultima_posicao_em;
      }
      if (antigo.tipo !== row.tipo) atribuirCores();
      // outro responsável tirou a pessoa do mapa (ou a devolveu): a trilha acompanha
      if (Boolean(antigo.fora_do_mapa_em) !== Boolean(p.dados.fora_do_mapa_em)) { atualizarMarcador(p); desenharTrilha(p); est.rotulos.agendar(); }
    }
    atualizarMarcador(p);
    est.listaSuja = true;
    if (est.selecionado === p.id) atualizarFicha();
    if (!est.jaEnquadrou && posicaoAtual(p)) {
      est.jaEnquadrou = true;
      setTimeout(enquadrarAutomatico, 100);
    }
  }

  function atribuirCores() {
    var cont = { militar: 0, civil: 0, responsavel: 0 };
    Array.from(est.participantes.values())
      .sort(function (a, b) { return C.paraMs(a.dados.criado_em) - C.paraMs(b.dados.criado_em); })
      .forEach(function (p) {
        var tipo = tipoDe(p.dados);
        var cor = PALETA[tipo][cont[tipo]++ % PALETA[tipo].length];
        if (p.cor !== cor) {
          p.cor = cor;
          if (p.trilha) p.trilha.setStyle({ color: corTrilha(p), dashArray: tracoTrilha(tipo) });
          if (p.marcador) { p.marcador.setIcon(criarIcone(p)); }
          if (p.li) p.li = null; // força recriar o item da lista
        }
      });
    $('lista-part').innerHTML = '';
    $('lista-removidos').innerHTML = '';
    est.listaSuja = true;
    renderizarLegenda();
  }

  function tipoDe(d) {
    return d.tipo === 'militar' ? 'militar' : d.tipo === 'responsavel' ? 'responsavel' : 'civil';
  }

  function ehEu(p) {
    return Boolean(est.usuario && p.dados.user_id === est.usuario.id);
  }

  // Grupo que define a cor do participante no mapa. Responsáveis da operação
  // mantêm a identificação própria (vermelho, com R) e nunca recebem a cor de um grupo.
  function grupoDoParticipante(p) {
    if (!p || tipoDe(p.dados) === 'responsavel') return null;
    return gruposDe(p.id)[0] || null;
  }

  function corDoParticipante(p) {
    var g = grupoDoParticipante(p);
    return g ? g.cor : p.cor;
  }

  /* ---------- Nomes curtos no mapa ---------------------------------- */
  // No mapa o nome aparece abreviado ("João S.", "Sgt. Oliveira"); o completo aparece ao passar
  // o cursor (ou tocar) no marcador e na ficha. Dois nomes que ficariam iguais ganham o sobrenome.
  var PARTICULAS_NOME = { da: 1, de: 1, di: 1, do: 1, du: 1, das: 1, dos: 1, e: 1 };
  var POSTO_GRAD = /^(sd|cb|sgt|subten|st|asp|ten|tc|cap|maj|cel|gen|cmt|[1-3][º°o])\.?$/i;
  function abreviarNome(nome) {
    var n = String(nome || '').replace(/\s+/g, ' ').trim();
    if (n.length <= 12) return n;
    var w = n.split(' ');
    var i = 0, posto = [];
    while (i < w.length - 1 && POSTO_GRAD.test(w[i])) { posto.push(w[i]); i++; }
    var resto = w.slice(i).filter(function (x) { return !PARTICULAS_NOME[x.toLowerCase()] && /[0-9A-Za-zÀ-ÿ]/.test(x); });
    if (!resto.length) return n.slice(0, 11) + '…';
    if (posto.length) return posto.join(' ') + ' ' + resto[resto.length - 1];   // posto + nome de guerra
    if (resto.length === 1) return resto[0].length > 14 ? resto[0].slice(0, 13) + '…' : resto[0];
    return resto[0] + ' ' + resto[resto.length - 1].charAt(0).toUpperCase() + '.';
  }
  function primeiroEUltimo(nome) {
    var w = String(nome || '').trim().split(/\s+/).filter(function (x) { return !PARTICULAS_NOME[x.toLowerCase()]; });
    return w.length > 1 ? w[0] + ' ' + w[w.length - 1] : String(nome || '');
  }
  function calcularNomesCurtos() {
    var mapa = new Map(), etapas = [abreviarNome, primeiroEUltimo, function (n) { return n; }];
    var lista = Array.from(est.participantes.values()).filter(function (p) { return !p.dados.removido; });
    var pendentes = lista;
    etapas.forEach(function (f) {
      if (!pendentes.length) return;
      var cont = {};
      pendentes.forEach(function (p) { var k = f(p.dados.nome).toLowerCase(); cont[k] = (cont[k] || 0) + 1; });
      // também conta quem já foi resolvido (não repetir um nome curto já usado)
      mapa.forEach(function (v) { var k = v.toLowerCase(); cont[k] = (cont[k] || 0) + 1; });
      var prox = [];
      pendentes.forEach(function (p) {
        var c = f(p.dados.nome);
        if (cont[c.toLowerCase()] === 1 || f === etapas[2]) mapa.set(p.id, c); else prox.push(p);
      });
      pendentes = prox;
    });
    return mapa;
  }
  function nomeCurto(p) {
    if (!est.nomesCurtos) est.nomesCurtos = calcularNomesCurtos();
    var c = est.nomesCurtos.get(p.id) || abreviarNome(p.dados.nome);
    return ehEu(p) ? c + ' (você)' : c;
  }
  function htmlNomeMapa(p) {
    var curto = nomeCurto(p), todo = nomeExibido(p);
    return curto === todo ? '<span class="mk-nc">' + C.esc(todo) + '</span>'
      : '<span class="mk-nc">' + C.esc(curto) + '</span><span class="mk-nl">' + C.esc(todo) + '</span>';
  }
  // Algum nome mudou ou alguém entrou/saiu: refaz os nomes curtos de todos (um pode ter ganho sobrenome).
  function renovarNomesCurtos() {
    est.nomesCurtos = null;
    est.participantes.forEach(function (p) {
      var el = p.marcador && p.marcador.getElement();
      var n = el && el.querySelector('.mk-nome');
      if (n) n.innerHTML = htmlNomeMapa(p);
      if (p.marcador && p.marcador.getElement()) p.marcador.getElement().title = nomeExibido(p) + ' (' + TIPOS[tipoDe(p.dados)].rotulo + ')';
    });
    est.rotulos.agendar();
  }

  // O responsável muda o nome mostrado no painel (o nome que a pessoa digitou fica guardado).
  function renomearParticipante(p) {
    var d = p.dados;
    var original = d.nome_original || d.nome;
    var campo = UI.el('input', { classe: 'campo', id: 'renomear-nome', maxlength: '40', value: d.nome, autofocus: true });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', texto: 'Salvar nome' });
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Renomear participante' }),
      UI.campo('Nome no painel', campo, { para: 'renomear-nome', dica: 'O novo nome aparece para os responsáveis, no mapa e nas listas. A pessoa continua vendo o nome que digitou: ' + original + '.' }),
      erro,
      UI.rodape([
        d.nome_painel ? UI.el('button', { classe: 'btn', type: 'button', texto: 'Nome original', onclick: function () { salvar(''); } }) : null,
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }),
        btn,
      ]),
    ]);
    async function salvar(nome) {
      erro.hidden = true;
      if (nome && (nome.length < 2 || nome.length > 40)) { erro.textContent = 'Use de 2 a 40 caracteres.'; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        var r = await C.rpc('renomear_participante', { p_participante: p.id, p_nome: nome });
        fechar();
        upsertParticipante(Object.assign({}, p.dados, { nome: r.nome, nome_painel: r.nome_painel }));
        renderizarLista();
        UI.aviso(r.nome_painel ? 'Nome alterado para "' + r.nome_painel + '".' : 'Voltou ao nome original.', 'ok');
      } catch (e) {
        btn.disabled = false;
        erro.textContent = e.codigo === 'funcao_ausente' ? 'O banco ainda não tem a migração 029 (renomear participantes).' : e.message;
        erro.hidden = false;
      }
    }
    form.addEventListener('submit', function (ev) { ev.preventDefault(); salvar(campo.value.replace(/\s+/g, ' ').trim()); });
    var fechar = UI.abrirModal(form);
  }

  function nomeExibido(p) {
    return ehEu(p) ? p.dados.nome + ' (você)' : p.dados.nome;
  }

  function htmlSimbolo(p) {
    var t = tipoDe(p.dados);
    var g = grupoDoParticipante(p);
    var cor = g ? g.cor : p.cor;
    return '<div class="simbolo simbolo-' + t + (ehEu(p) ? ' simbolo-eu' : '') + (g ? ' em-grupo' : '') +
      '" style="--cor-grupo:' + cor + ';background:' + cor + '"><span>' + TIPOS[t].letra + '</span></div>';
  }

  function htmlSeloTipo(d) {
    var t = TIPOS[tipoDe(d)];
    return '<span class="selo ' + t.selo + '">' + t.rotulo + '</span>';
  }

  function saidaPendente(p) {
    var d = p.dados;
    return Boolean(d.saida_solicitada_em && !d.liberado_em && !d.removido);
  }

  function formatarCpf(d, visivel) {
    if (!d) return '—';
    d = String(d);
    if (!visivel) return '***.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-**';
    return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-' + d.slice(9);
  }

  function formatarTelefone(d) {
    if (!d) return '—';
    d = String(d);
    return '(' + d.slice(0, 2) + ') ' + (d.length === 11 ? d.slice(2, 7) + '-' + d.slice(7) : d.slice(2, 6) + '-' + d.slice(6));
  }

  function posicaoAtual(p) {
    var d = p.dados;
    if (d.ultima_lat == null || d.ultima_lng == null) return null;
    return { lat: d.ultima_lat, lng: d.ultima_lng, prec: d.ultima_precisao, t: C.paraMs(d.ultima_posicao_em) };
  }

  function temAlgumaPosicao() {
    var tem = false;
    est.participantes.forEach(function (p) { if (posicaoAtual(p)) tem = true; });
    return tem;
  }

  // Pedido de ajuda ainda não atendido: resposta "PRECISO DE AJUDA" a um CONFIRME
  // ou o botão "Preciso de ajuda" da página do participante.
  function temAjuda(p) {
    // Com o fluxo de pedidos (migração 035) só o estado "resolvido" tira o aviso: ler ou dar ciente não resolve.
    if (window.AjudaPedidos && window.AjudaPedidos.disponivel()) {
      var ped = window.AjudaPedidos.abertoDoParticipante(p.id);
      return ped ? { id: ped.id, pedido: ped, direcao: 'pedido', criada_em: ped.recebido_em, lat: ped.lat, lng: ped.lng } : null;
    }
    var ultima = null, sos = null;
    est.mensagens.forEach(function (m) {
      if (m.participante_id !== p.id) return;
      if (m.direcao === 'entrada') {
        if (m.categoria === 'AJUDA' && (!sos || C.paraMs(m.criada_em) > C.paraMs(sos.criada_em))) sos = m;
      } else if (m.resposta && m.confirmada_em) {
        if (!ultima || C.paraMs(m.confirmada_em) > C.paraMs(ultima.confirmada_em)) ultima = m;
      }
    });
    var resp = ultima && ultima.resposta === 'PRECISO_AJUDA' && !est.ajudaVista.has(ultima.id) ? ultima : null;
    if (sos && est.ajudaVista.has(sos.id)) sos = null;
    if (resp && sos) return C.paraMs(sos.criada_em) > C.paraMs(resp.confirmada_em) ? sos : resp;
    return resp || sos;
  }

  function mensagensPendentes(p) {
    var n = 0;
    est.mensagens.forEach(function (m) { if (m.participante_id === p.id && m.direcao !== 'entrada' && !m.confirmada_em) n++; });
    return n;
  }

  // Reincluído e o celular ainda não voltou a enviar a localização.
  function aguardandoRetorno(p) {
    var d = p.dados;
    if (!d.reincluido_em || d.removido || d.rastreando) return false;
    var r = C.paraMs(d.reincluido_em);
    return !d.ultima_posicao_em || C.paraMs(d.ultima_posicao_em) < r;
  }

  // Estado de conexão do participante (nunca trata posição antiga como atual).
  function estadoDe(p) {
    var d = p.dados;
    var agora = C.agora();
    var por = d.removido_por_nome ? ' por ' + d.removido_por_nome : '';
    if (d.liberado_em) return { cod: 'removido', rot: 'Saída liberada às ' + C.hora(d.liberado_em, false) + por };
    if (d.removido) return { cod: 'removido', rot: 'Removido' + (d.removido_em ? ' às ' + C.hora(d.removido_em, false) : '') + por };
    if (est.op && !operacaoViva()) return { cod: 'encerrado', rot: 'Operação encerrada' };
    if (aguardandoRetorno(p)) return { cod: 'aguardando', rot: 'Reincluído às ' + C.hora(d.reincluido_em, false) + ' · aguardando o celular voltar' };
    var contato = C.paraMs(d.ultimo_contato_em);
    if (!contato) return { cod: 'aguardando', rot: 'Aguardando primeiro contato' };
    var dt = agora - contato;
    if (tipoDe(d) === 'responsavel') {
      if (dt > LIM.instavelMs) return { cod: 'sem_atualizacao', rot: 'Painel fechado ou sem conexão · último contato ' + C.idade(contato) };
      if (dt > LIM.conectadoMs) return { cod: 'instavel', rot: 'Sinal instável · último contato ' + C.idade(contato) };
      return { cod: 'conectado', rot: d.rastreando ? 'No painel · compartilhando posição' : 'No painel · sem posição' };
    }
    if (!d.rastreando) {
      return { cod: 'parado', rot: 'Interrompeu o compartilhamento' + (dt > LIM.instavelMs ? ' · sem contato ' + C.idade(contato) : '') };
    }
    if (dt > LIM.instavelMs) return { cod: 'sem_atualizacao', rot: 'Sem atualização ' + C.idade(contato) };
    if (dt > LIM.conectadoMs) return { cod: 'instavel', rot: 'Sinal instável · último contato ' + C.idade(contato) };
    return { cod: 'conectado', rot: 'Conectado' };
  }

  function textoGps(g) {
    return {
      aguardando: 'Aguardando GPS', ok: 'GPS ativo', fraco: 'GPS com sinal fraco', sem_sinal: 'GPS sem sinal',
      negado: 'Localização negada no aparelho', indisponivel: 'GPS desligado/indisponível',
    }[g] || g;
  }

  function posicaoAntiga(p) {
    var pos = posicaoAtual(p);
    return !pos || !pos.t || C.agora() - pos.t > LIM.posicaoAntigaMs;
  }

  /* ---------- Marcadores ------------------------------------------- */
  function classesMarcador(p) {
    var c = ['mk'];
    if (posicaoAntiga(p) || estadoDe(p).cod !== 'conectado') c.push('antigo');
    if (temAjuda(p)) c.push('ajuda');
    if (saidaPendente(p)) c.push('saida');
    if (naoLidasDe(p.id).length) c.push('msg-nova');
    if (est.selecionado === p.id) c.push('selecionado');
    if (ehEu(p)) c.push('eu');
    var principal = gruposDe(p.id)[0];
    if (principal && principal.papel === 'responsavel') c.push('resp-grupo');
    return c.join(' ');
  }

  function textoRotulo(p) {
    var pos = posicaoAtual(p);
    return pos ? C.idade(pos.t) : '';
  }

  function resumoTexto(t, n) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  // Balão da pessoa: nome, tipo/grupo, idade da posição e o que pede atenção
  function infoBalaoPessoa(p) {
    var d = p.dados, pos = posicaoAtual(p), g = gruposDe(p.id)[0];
    var sub = [TIPOS[tipoDe(d)].rotulo + (g ? ' · ' + (g.papel === 'responsavel' ? '★ ' : '') + g.nome : '')];
    if (pos) sub.push('posição ' + C.idade(pos.t));
    var alertas = [];
    if (temAjuda(p)) alertas.push('PEDIU AJUDA');
    if (saidaPendente(p)) alertas.push('pediu para encerrar');
    if (naoLidasDe(p.id).length) alertas.push(naoLidasDe(p.id).length + ' mensagem(ns) nova(s)');
    var dest = est.destinos.get(p.id);
    if (dest) alertas.push('indo para: ' + dest.nome);
    return { latlng: p.marcador ? p.marcador.getLatLng() : null, titulo: nomeExibido(p), sub: sub.join(' · '), texto: alertas.join(' · ') || null, botao: 'Abrir ficha ›', deslocY: -12 };
  }

  function criarIcone(p) {
    var html = '<div class="' + classesMarcador(p) + '">' + htmlSimbolo(p) +
      '<div class="mk-rotulo"><span class="mk-nome">' + htmlNomeMapa(p) + '</span><small class="mk-idade">' + C.esc(textoRotulo(p)) + '</small></div>' +
      '</div>';
    return L.divIcon({ className: 'mk-wrap', html: html, iconSize: [0, 0] });
  }

  function atualizarMarcador(p) {
    if (!est.mapa) return;
    var pos = posicaoNoMapa(p);
    if (!pos || p.dados.removido || !visivelNoMapa(p)) {
      tirarPessoaDoMapa(p);
      return;
    }
    if (!p.marcador) {
      p.marcador = L.marker([pos.lat, pos.lng], {
        icon: criarIcone(p),
        keyboard: true,
        riseOnHover: true,   // o nome escondido por falta de espaço aparece por cima ao passar o mouse
        title: nomeExibido(p) + ' (' + TIPOS[tipoDe(p.dados)].rotulo + ')',
        alt: p.dados.nome,
        corAgrupado: corDoParticipante(p),
        zIndexOffset: tipoDe(p.dados) === 'responsavel' ? 200 : tipoDe(p.dados) === 'militar' ? 100 : 0,
      });
      ligarCliquesMapa(p.marcador, {
        noDesenho: function () { aoClicarNoMapa({ latlng: p.marcador.getLatLng() }); },
        info: function () { return infoBalaoPessoa(p); },
        detalhes: function () { selecionar(p.id); },
      });
      // Ao sair de um agrupamento o ícone é recriado: reaplica a situação atual
      p.marcador.on('add', function () { atualizarAparenciaMarcador(p); });
      colocarPessoaNoMapa(p);
      return;
    }
    var atual = p.marcador.getLatLng();
    if (atual.lat !== pos.lat || atual.lng !== pos.lng) { p.marcador.setLatLng([pos.lat, pos.lng]); est.rotulos.agendar(); }
    atualizarAparenciaMarcador(p);
  }

  /* ---------- Camada das pessoas (agrupamento de longe) -------------- */
  function criarCamadaPessoas() {
    // agrupar pessoas próximas de longe fica sempre ligado (não há mais opção para desligar)
    return window.MapaRotulos ? window.MapaRotulos.criarGrupoPessoas(L) : L.featureGroup();
  }

  // (Re)cria a camada conforme a preferência "Agrupar pessoas próximas" e devolve as pessoas a ela.
  function montarCamadaPessoas() {
    if (!est.mapa) return;
    if (est.camadaPessoas) { est.camadaPessoas.clearLayers(); est.camadaPessoas.remove(); }
    est.camadaPessoas = criarCamadaPessoas().addTo(est.mapa);
    est.participantes.forEach(function (p) {
      if (p.marcador) { est.camadaPessoasFixas.removeLayer(p.marcador); p._fixo = null; colocarPessoaNoMapa(p); }
    });
  }

  // Pede atenção (ajuda, saída, selecionado, você): sempre visível, fora do agrupamento.
  function colocarPessoaNoMapa(p) {
    if (!p.marcador || !est.camadaPessoas) return;
    // o próprio responsável (classe "eu") também agrupa com os demais: o destaque de "eu" é para militares e civis
    var cls = classesMarcador(p);
    if (tipoDe(p.dados) === 'responsavel') cls = cls.replace(/(^| )eu( |$)/, ' ');
    var fixo = !window.MapaRotulos || window.MapaRotulos.ehDestaque(cls);
    if (p._fixo === fixo) return;
    var sai = fixo ? est.camadaPessoas : est.camadaPessoasFixas, entra = fixo ? est.camadaPessoasFixas : est.camadaPessoas;
    if (sai.hasLayer(p.marcador)) sai.removeLayer(p.marcador);
    p._fixo = fixo;
    entra.addLayer(p.marcador);
  }

  function tirarPessoaDoMapa(p) {
    if (!p.marcador) return;
    if (est.camadaPessoas && est.camadaPessoas.hasLayer(p.marcador)) est.camadaPessoas.removeLayer(p.marcador);
    if (est.camadaPessoasFixas && est.camadaPessoasFixas.hasLayer(p.marcador)) est.camadaPessoasFixas.removeLayer(p.marcador);
    p.marcador.remove();
    p.marcador = null;
    p._fixo = null;
  }

  // Cor do grupo no agrupamento: refaz os círculos uma vez só, depois de várias mudanças.
  function atualizarAgrupamentos() {
    if (est._refazGrupos || !est.camadaPessoas || !est.camadaPessoas.refreshClusters) return;
    est._refazGrupos = setTimeout(function () {
      est._refazGrupos = null;
      if (est.camadaPessoas.refreshClusters) est.camadaPessoas.refreshClusters();
    }, 300);
  }

  // Cor do grupo no símbolo e na trilha. Só refaz o símbolo quando o HTML muda (sem piscar).
  function atualizarIdentidade(p) {
    if (p.marcador) {
      var html = criarIcone(p).options.html;
      if (p._iconeHtml !== html) { p.marcador.setIcon(criarIcone(p)); p._iconeHtml = html; }
      var cor = corDoParticipante(p);
      if (p.marcador.options.corAgrupado !== cor) { p.marcador.options.corAgrupado = cor; atualizarAgrupamentos(); }
    }
    if (p.trilha) p.trilha.setStyle({ color: corTrilha(p) });
  }

  function atualizarAparenciaMarcador(p) {
    if (!p.marcador) return;
    colocarPessoaNoMapa(p);   // entra ou sai do agrupamento conforme a situação
    var el = p.marcador.getElement();
    if (!el) return;
    var mk = el.querySelector('.mk');
    if (!mk) return;
    var cls = classesMarcador(p);
    if (mk.className !== cls) { mk.className = cls; est.rotulos.agendar(); }
    var nome = el.querySelector('.mk-nome');
    var htmlNome = htmlNomeMapa(p);
    if (nome && nome.getAttribute('data-h') !== htmlNome) { nome.innerHTML = htmlNome; nome.setAttribute('data-h', htmlNome); }
    var idade = el.querySelector('.mk-idade');
    var txt = textoRotulo(p);
    if (idade && idade.textContent !== txt) idade.textContent = txt;
    if (est.selecionado === p.id && est.circuloPrecisao) {
      var pos = posicaoAtual(p);
      if (pos) {
        est.circuloPrecisao.setLatLng([pos.lat, pos.lng]);
        est.circuloPrecisao.setRadius(pos.prec || 0);
      }
    }
  }

  /* ---------- Trilhas ---------------------------------------------- */
  function adicionarPonto(row) {
    if (est.posIds.has(row.id)) return;
    est.posIds.add(row.id);
    if (row.id > est.maxPosId) est.maxPosId = row.id;
    var p = est.participantes.get(row.participante_id);
    if (!p) {
      est.pontosOrfaos.push(row);
      return;
    }
    // t = capturado pelo GPS; rec = chegou ao servidor; exib = mostrado neste painel
    var pt = { id: row.id, t: C.paraMs(row.registrado_em), lat: row.lat, lng: row.lng, prec: row.precisao,
      rec: C.paraMs(row.recebido_em), exib: C.agora(), na_base: Boolean(row.na_base) };
    // insere na ordem temporal correta (pontos enviados depois de uma queda chegam fora de ordem)
    // (mesmo horário: desempata pelo id, para o desenho ser sempre o mesmo)
    var arr = p.pontos;
    var i = arr.length;
    while (i > 0 && (arr[i - 1].t > pt.t || (arr[i - 1].t === pt.t && arr[i - 1].id > pt.id))) i--;
    arr.splice(i, 0, pt);

    var d = p.dados;
    if (!d.ultima_posicao_em || pt.t > C.paraMs(d.ultima_posicao_em)) {
      d.ultima_lat = pt.lat;
      d.ultima_lng = pt.lng;
      d.ultima_precisao = pt.prec;
      d.ultima_posicao_em = new Date(pt.t).toISOString();
      atualizarMarcador(p);
      est.listaSuja = true;
      if (!est.jaEnquadrou) {
        est.jaEnquadrou = true;
        setTimeout(enquadrarAutomatico, 100);
      }
    }
    sujarTrilha(p);
    if (est.selecionado === p.id) atualizarFicha();
    // alarmes de proximidade (saiu do setor / entrou em área de risco)
    if (window.Ferramentas && pt.t > C.agora() - 180000 && (pt.prec == null || pt.prec <= LIM.precisaoTrilhaM)) window.Ferramentas.aoNovoPonto(p, pt);
  }

  // Várias posições de uma vez (carga inicial e conferência): o mesmo resultado que adicionarPonto para cada uma,
  // mas o marcador, a trilha e a ficha são atualizados UMA vez por participante. Por ponto, a carga de uma operação
  // grande travava o navegador por vários segundos.
  function adicionarPontosLote(rows) {
    var tocados = new Map();
    var recentes = [];
    var agora = C.agora();
    rows.forEach(function (row) {
      if (est.posIds.has(row.id)) return;
      est.posIds.add(row.id);
      if (row.id > est.maxPosId) est.maxPosId = row.id;
      var p = est.participantes.get(row.participante_id);
      if (!p) { est.pontosOrfaos.push(row); return; }
      var pt = { id: row.id, t: C.paraMs(row.registrado_em), lat: row.lat, lng: row.lng, prec: row.precisao,
        rec: C.paraMs(row.recebido_em), exib: agora, na_base: Boolean(row.na_base) };
      p.pontos.push(pt);
      tocados.set(p.id, p);
      if (window.Ferramentas && pt.t > agora - 180000 && (pt.prec == null || pt.prec <= LIM.precisaoTrilhaM)) recentes.push([p, pt]);
    });
    tocados.forEach(function (p) {
      p.pontos.sort(function (a, b) { return (a.t - b.t) || (a.id - b.id); });
      var d = p.dados;
      var ult = p.pontos[p.pontos.length - 1];
      if (ult && (!d.ultima_posicao_em || ult.t > C.paraMs(d.ultima_posicao_em))) {
        d.ultima_lat = ult.lat;
        d.ultima_lng = ult.lng;
        d.ultima_precisao = ult.prec;
        d.ultima_posicao_em = new Date(ult.t).toISOString();
        atualizarMarcador(p);
        est.listaSuja = true;
      }
      sujarTrilha(p);
      if (est.selecionado === p.id) atualizarFicha();
    });
    recentes.forEach(function (x) { window.Ferramentas.aoNovoPonto(x[0], x[1]); });
  }

  function sujarTrilha(p) {
    est.trilhasSujas.add(p.id);
    if (est.rafTrilhas) return;
    est.rafTrilhas = requestAnimationFrame(function () {
      est.rafTrilhas = null;
      var ids = Array.from(est.trilhasSujas);
      est.trilhasSujas.clear();
      // Cada trilha à parte: um erro no desenho de uma pessoa não pode impedir as dos outros (antes, a fila parava nela
      // e as trilhas seguintes nunca apareciam). O erro aparece na tela, com o nome, para ser investigado.
      ids.forEach(function (id) {
        var x = est.participantes.get(id);
        if (!x) return;
        try { desenharTrilha(x); }
        catch (e) { avisarErroTrilha(x, e); }
      });
      if (est.listaSuja) renderizarLista();
    });
  }

  function avisarErroTrilha(p, e) {
    try { console.error('Erro ao desenhar a trilha de ' + nomeExibido(p) + ' (' + p.id + '):', e); } catch (x) { /* sem console */ }
    est.errosTrilha = est.errosTrilha || new Set();
    if (est.errosTrilha.has(p.id)) return;   // um aviso por pessoa
    est.errosTrilha.add(p.id);
    UI.aviso('Não foi possível desenhar a trilha de ' + nomeExibido(p) + ' (' + p.pontos.length + ' pontos guardados): ' + ((e && e.message) || e) +
      '. As outras trilhas continuam. Envie este aviso a quem cuida do sistema.', 'erro', 'fixo');
  }

  // Trechos apagados da trilha de GPS (migração 071): p.id → [{ de, ate }] em ms. Os pontos ficam no banco e em p.pontos;
  // só deixam de entrar na linha, na distância e na fadiga.
  function intervalosDe(p) { return (p && est.trechosApagados && est.trechosApagados.get(p.id)) || null; }
  function pontosVisiveisDe(p) {
    var iv = intervalosDe(p);
    if (!iv || !iv.length) return p.pontos;
    var r = [];
    window.TrilhaGeo.dividirPorIntervalos(p.pontos, iv).forEach(function (g) { r = r.concat(g); });
    return r;
  }

  // Trilha em ordem cronológica (p.pontos já é mantido ordenado por horário).
  // Não liga pontos imprecisos, separados por longa pausa ou por salto
  // impossível, nem desenha o vaivém de quem está parado (gps.js). Os pontos
  // guardados não mudam: o histórico completo continua na ficha.
  // Distância percorrida pelo participante (rastros GPS válidos; as falhas sem registro não contam)
  function distanciaPercorridaM(p) {
    var segs = trilhaDe(p).segmentos;
    if (window.TrilhaGeo.terrenoPercorridoM) return window.TrilhaGeo.terrenoPercorridoM(segs);   // voltas no mesmo lugar não somam de novo
    var m = 0;
    segs.forEach(function (seg) { m += comprimentoLinhaM(seg); });
    return m;
  }
  function formatarKm(m) {
    return (m / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' km';
  }

  function trilhaDe(p) { return trilhaDePontos(pontosDoDia(p), false, intervalosDe(p)); }
  // Pontos na_base (entrada na base, migração 066) não entram na linha: ela se divide neles, sem "falha" nem reta atravessando a base.
  // intervalos: trechos apagados com a borracha (trilhas_ocultas, migração 071): os pontos deles não entram e a linha se divide ali.
  function trilhaDePontos(pontos, objetos, intervalos) {
    var op = { precisaoTrilhaM: LIM.precisaoTrilhaM, lacunaMs: lacunaMsOp() };
    pontos = window.TrilhaGeo.semPontosSoltos(pontos);   // ponto que vai longe e volta (salto do GPS) não entra no desenho
    if (objetos) op.objetos = true;
    var partes = [];
    var bases = basesDaTrilha();
    window.TrilhaGeo.dividirPorIntervalos(pontos, intervalos).forEach(function (g) {
      window.TrilhaGeo.dividirNaBase(g, bases).forEach(function (x) { partes.push(x); });
    });
    if (!partes.length) return { segmentos: [], lacunas: [] };
    if (partes.length === 1 && partes[0].length === pontos.length) return window.GPS.trilha(pontos, op);
    var r = { segmentos: [], lacunas: [] };
    partes.forEach(function (ps) { var t = window.GPS.trilha(ps, op); r.segmentos = r.segmentos.concat(t.segmentos); r.lacunas = r.lacunas.concat(t.lacunas || []); });
    return r;
  }

  // Bases da operação (raio padrão 50 m): a trilha não é desenhada dentro delas (as posições continuam guardadas).
  function basesDaTrilha() {
    var r = [];
    est.pontosInt.forEach(function (x) { if (x.d && x.d.categoria === 'BASE' && x.d.lat != null) r.push({ lat: x.d.lat, lng: x.d.lng, raio_m: x.d.raio_m || RAIO_BASE_PADRAO }); });
    return r;
  }
  function assinaturaBases() {
    return basesDaTrilha().map(function (b) { return b.lat.toFixed(6) + ',' + b.lng.toFixed(6) + ',' + b.raio_m; }).sort().join(';');
  }
  // Base criada, movida, com raio novo ou excluída: redesenha as trilhas.
  function conferirBasesTrilha() {
    var a = assinaturaBases();
    if (a === est.assinaturaBases) return;
    var primeira = est.assinaturaBases == null;
    est.assinaturaBases = a;
    if (!primeira || a) est.participantes.forEach(function (p) { desenharTrilha(p); });
  }

  // Limite de falha da operação (s sem ponto entre dois pontos seguidos); padrão do gps.js sem a migração 009.
  function lacunaMsOp() {
    return est.op && est.op.gps_lacuna_s ? est.op.gps_lacuna_s * 1000 : undefined;
  }

  // Espessura pelo zoom: em pixels a linha não muda com o zoom, então de longe ela "engorda"
  // em relação ao mapa e cobre tudo. De perto fica como antes; afastando, afina.
  function fatorZoomTrilha() {
    var z = est.mapa ? est.mapa.getZoom() : 17;
    return (z >= 18 ? 1 : z >= 17 ? 0.85 : z >= 16 ? 0.7 : z >= 15 ? 0.55 : z >= 14 ? 0.45 : 0.38) * fatorTelaTrilha();
  }
  // Espessura pela largura da tela: em telas grandes (≥ 1280 px) fica como sempre foi; em telas menores
  // afina na proporção (até 60% num celular de 360 px), para não cobrir o mapa. Nunca passa do tamanho atual.
  function fatorTelaTrilha() {
    var w = window.innerWidth || 1280;
    return Math.max(0.6, Math.min(1, 0.6 + 0.4 * (w - 360) / (1280 - 360)));
  }
  // Estilo AlpineQuest: linha cheia e contínua (6 px de perto, mais fina de longe) com contorno escuro por baixo,
  // e setas brancas no sentido do deslocamento. Datas, horários, distância e relevo ficam nos DETALHES da trilha (tocar nela). A selecionada fica mais grossa.
  // Trilhas discretas (padrão, "Camadas" → "Trilhas discretas"): numa operação de vários dias as trilhas se cruzam e
  // cobrem os pontos e as fotos. Ficam mais finas, escuras e transparentes e sem setas; a trilha tocada (est.trilhaRealce),
  // a da pessoa com a ficha aberta e a da pessoa em foco voltam à cor forte, com setas, por cima das outras.
  // As mesmas regras valem para a trilha de GPS (chave = id da pessoa) e para a trilha importada, que é desenhada igual
  // (chave = 'tm:' + id da trilha; dono = pessoa vinculada). "q" é a pessoa (p) ou { chave, dono }.
  function trilhasDiscretas() { return est.prefsMapa.trilhasDiscretas !== false; }
  function chaveTrilha(q) { return q.chave || q.id; }
  function donoTrilha(q) { return q.chave ? q.dono : q.id; }
  function trilhaDestacada(q) {
    var dono = donoTrilha(q);
    return est.trilhaRealce === chaveTrilha(q) || Boolean(dono && (est.selecionado === dono || est.focoPessoa === dono));
  }
  function algumaDestacada() { return Boolean(est.trilhaRealce || est.selecionado || est.focoPessoa); }
  function trilhaApagada(q) { return !trilhaDestacada(q) && (trilhasDiscretas() || algumaDestacada()); }
  function pesoTrilha(q) {
    var f = fatorZoomTrilha();
    var base = trilhaDestacada(q) && (est.trilhaRealce || est.selecionado) ? 7.5 : trilhaApagada(q) && trilhasDiscretas() ? 5 : 6;
    return Math.max(1.5, Math.round(base * f * 10) / 10);
  }
  function pesoHalo(q) { return pesoTrilha(q) + (fatorZoomTrilha() >= 0.55 ? 3 : 2); }
  function opacidadeTrilha(q) {
    if (!trilhaApagada(q)) return 1;
    return trilhasDiscretas() ? 0.5 : 0.35;
  }
  function opacidadeHalo(q) { return trilhaApagada(q) ? (trilhasDiscretas() ? 0.12 : 0.2) : 0.8; }
  // apagada: a cor puxada para o escuro (some menos no satélite e não briga com os pontos)
  function corApagada(c, q) {
    if (!trilhaApagada(q) || !trilhasDiscretas()) return c;
    return misturarCor(c, '#111827', 0.35);
  }
  function corTrilha(p) { return corApagada(corDoParticipante(p), p); }
  function misturarCor(a, b, t) {
    var ca = hexParaRgb(a), cb = hexParaRgb(b);
    if (!ca || !cb) return a;
    return '#' + [0, 1, 2].map(function (i) { return ('0' + Math.round(ca[i] + (cb[i] - ca[i]) * t).toString(16)).slice(-2); }).join('');
  }
  function hexParaRgb(h) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(h || '').trim());
    if (!m) return null;
    var x = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
  }
  // Tocar numa trilha realça só ela; tocar no mapa vazio (ou Esc) volta ao normal.
  function realcarTrilha(id) {
    if (est.trilhaRealce === id) return;
    est.trilhaRealce = id;
    estilizarTrilhas();
  }
  // linha contínua para todos (o tipo da pessoa aparece no símbolo e no toque na trilha)
  function tracoTrilha() { return null; }

  /* ---------- Setas de sentido e horário nas pontas (estilo AlpineQuest) ---------- */
  var ESPACO_SETAS_PX = 70, MAX_SETAS = 800, ZOOM_SETAS = 15;
  // p: a pessoa (trilha de GPS) ou a trilha importada desenhada igual (t com segsDesenhados, trilha, setas, chave e dono).
  function desenharSetas(p) {
    var mapa = est.mapa, G = window.TrilhaGeo, segs = p.segsDesenhados;
    var tam = G ? G.tamanhoSeta(pesoTrilha(p)) : 0;   // a seta cabe inteira dentro da linha
    if (!mapa || !G || !tam || !segs || !segs.length || mapa.getZoom() < ZOOM_SETAS || !p.trilha || !mapa.hasLayer(p.trilha)) {
      if (p.setas) p.setas.remove();
      return;
    }
    var vista = mapa.getBounds().pad(0.25);
    var poligonos = [], total = 0;
    segs.forEach(function (seg) {
      if (total >= MAX_SETAS || seg.length < 2) return;
      var px = seg.map(function (ll) { return mapa.latLngToLayerPoint(ll); });
      G.setasAoLongo(px, ESPACO_SETAS_PX, 20000).forEach(function (st) {
        if (total >= MAX_SETAS || !vista.contains(mapa.layerPointToLatLng([st.x, st.y]))) return;
        poligonos.push([G.verticesSeta(st, tam).map(function (q) { return mapa.layerPointToLatLng([q.x, q.y]); })]);
        total++;
      });
    });
    if (!poligonos.length) { if (p.setas) p.setas.remove(); return; }
    // apagada: setas presentes (mostram que é trilha e o sentido), mas em tom suave
    var apagada = trilhaApagada(p) && trilhasDiscretas();
    var estilo = { stroke: false, fill: true, fillColor: p.corSeta ? p.corSeta : apagada ? '#e5e7eb' : '#ffffff', fillOpacity: apagada ? 0.9 : opacidadeTrilha(p), interactive: false, smoothFactor: 0, className: 'trilha-setas' };
    if (!p.setas) p.setas = L.polygon(poligonos, estilo);
    else { p.setas.setLatLngs(poligonos); p.setas.setStyle(estilo); }
    if (!mapa.hasLayer(p.setas)) p.setas.addTo(mapa);
    p.setas.bringToFront();
  }
  // Refeitas ao mover ou aproximar o mapa (as setas têm tamanho e espaçamento em pixels) e ao selecionar alguém.
  function agendarDecoracoesTrilhas() {
    clearTimeout(est.timerDecoracoes);
    est.timerDecoracoes = setTimeout(function () {
      est.participantes.forEach(function (p) {
        try { desenharSetas(p); } catch (e) { /* enfeite: nunca impede a trilha */ }
      });
      est.trilhasManuais.forEach(function (t) {
        if (!t.trilha) return;
        try { desenharSetas(t); } catch (e) { /* enfeite */ }
      });
      // as setas das apagadas não podem ficar por cima da trilha em destaque
      est.participantes.forEach(function (p) {
        if (!trilhaDestacada(p)) return;
        [p.halo, p.trilha, p.setas, p.toque].forEach(function (c) { if (c && est.mapa.hasLayer(c)) c.bringToFront(); });
      });
      est.trilhasManuais.forEach(function (t) {
        if (t.trilha && trilhaDestacada(t)) { if (t.camada) t.camada.bringToFront(); if (t.setas) t.setas.bringToFront(); }
      });
    }, 120);
  }

  function desenharTrilha(p) {
    if (!est.mapa) return;
    var tr = (p.trilhaVisivel || est.focoPessoa === p.id) && visivelNoMapa(p) && !emBorrachaGps(p) ? trilhaDe(p) : { segmentos: [], lacunas: [] };
    var segs = recortarSegmentos(tr.segmentos);   // fora das áreas sem trilha (migração 066)
    desenharLacunas(p, tr.lacunas.filter(function (l) { return !(ponteiroDentroSemTrilha(l.de) && ponteiroDentroSemTrilha(l.ate)); }));
    p.segsDesenhados = segs;
    if (!segs.length) {   // oculta ou sem pontos: nada a desenhar
      if (p.trilha) p.trilha.remove();
      if (p.halo) p.halo.remove();
      if (p.toque) p.toque.remove();
      if (p.setas) p.setas.remove();
      return;
    }
    var tipo = tipoDe(p.dados);
    // Contorno escuro por baixo (todas as pessoas): a linha aparece sobre mata, satélite, topográfico e mapa claro.
    if (!p.halo) {
      p.halo = L.polyline(segs, { color: '#0b1220', weight: pesoHalo(p), opacity: opacidadeHalo(p), interactive: false, lineJoin: 'round', lineCap: 'round', className: 'trilha-halo' });
    } else {
      p.halo.setLatLngs(segs);
      p.halo.setStyle({ weight: pesoHalo(p), opacity: opacidadeHalo(p) });
    }
    if (!est.mapa.hasLayer(p.halo)) p.halo.addTo(est.mapa);
    if (!p.trilha) {
      p.trilha = L.polyline(segs, {
        color: corTrilha(p),
        weight: pesoTrilha(p),
        opacity: opacidadeTrilha(p),
        dashArray: tracoTrilha(tipo),
        interactive: false,
        lineJoin: 'round',
        lineCap: 'round',
        className: 'trilha trilha-' + tipo,
      });
    } else {
      p.trilha.setLatLngs(segs);
      p.trilha.setStyle({ color: corTrilha(p), weight: pesoTrilha(p), opacity: opacidadeTrilha(p) });   // realce/discreta podem ter mudado
    }
    if (!est.mapa.hasLayer(p.trilha)) p.trilha.addTo(est.mapa);
    // Faixa larga e invisível sobre a linha: tocar nela mostra de quem é a trilha.
    if (!p.toque) {
      p.toque = L.polyline(segs, { color: '#000', weight: 16, opacity: 0, lineCap: 'round', lineJoin: 'round', smoothFactor: 3, className: 'trilha-toque' });
      ligarCliquesMapa(p.toque, {
        noDesenho: function (ev) { aoClicarNoMapa(ev); },
        info: function (ev) { realcarTrilha(p.id); return Object.assign({ latlng: ev.latlng }, infoTrilhaGps(p)); },
        detalhes: function () { realcarTrilha(p.id); abrirDetalhesTrilha(p); },
      });
    } else {
      p.toque.setLatLngs(segs);
    }
    if (!est.mapa.hasLayer(p.toque)) p.toque.addTo(est.mapa);
    desenharSetas(p);
  }

  // Falha: intervalo maior que o limite da operação entre dois pontos seguidos
  // (ou salto incoerente). É desenhada TRACEJADA em cinza (não é percurso
  // registrado), com o início (○) e o fim (●) da falha marcados.
  // Falhas de GPS (intervalos sem posição) NÃO são desenhadas no mapa: só atrapalhavam (marcas e tracejados riscando o mapa).
  // Ficam guardadas na pessoa (p.falhasGps) e aparecem como aviso na lista e na ficha.
  function desenharLacunas(p, lacunas) {
    var antes = (p.falhasGps || []).length;
    p.falhasGps = lacunas;
    if (p.lacunas) { p.lacunas.remove(); p.lacunas = null; }
    if (antes !== lacunas.length) est.listaSuja = true;
  }

  function pesoLacuna() { return Math.max(1.5, Math.round(2.5 * Math.max(0.6, fatorZoomTrilha()) * 10) / 10); }
  function raioFalha() { return fatorZoomTrilha() >= 0.8 ? 5 : 3.5; }

  // A trilha de quem está com a ficha aberta fica mais grossa (fácil de seguir entre várias).
  // Também refeita a cada zoom (espessura e tracejado acompanham o zoom).
  function estilizarTrilhas() {
    est.participantes.forEach(function (p) {
      if (p.trilha) p.trilha.setStyle({ color: corTrilha(p), weight: pesoTrilha(p), dashArray: tracoTrilha(tipoDe(p.dados)), opacity: opacidadeTrilha(p) });
      if (p.halo) p.halo.setStyle({ weight: pesoHalo(p), opacity: opacidadeHalo(p) });
      if (p.lacunas) p.lacunas.eachLayer(function (l) {
        if (l instanceof L.CircleMarker) l.setRadius(raioFalha());
        else l.setStyle({ weight: pesoLacuna() });
      });
      if (trilhaDestacada(p)) {   // a destacada por cima das apagadas (contorno, linha e setas)
        if (p.halo) p.halo.bringToFront();
        if (p.trilha) p.trilha.bringToFront();
        if (p.setas) p.setas.bringToFront();
        if (p.toque) p.toque.bringToFront();
      }
    });
    // trilhas desenhadas e importadas (desenhadas como as de GPS): espessura, realce e cor acompanham
    est.trilhasManuais.forEach(function (t) { if (t.camada) desenharTrilhaManual(t); });
    agendarDecoracoesTrilhas();
  }

  // A tela mudou de tamanho (girou o celular, redimensionou a janela): espessuras acompanham.
  var ultimoFatorTela = null;
  function ajustarTrilhasATela() {
    var f = fatorTelaTrilha();
    if (f === ultimoFatorTela) return;
    ultimoFatorTela = f;
    estilizarTrilhas();
    est.trilhasManuais.forEach(function (t) { if (t.camada && t.fatorTela !== f) desenharTrilhaManual(t); });
  }

  // Ocultar a trilha afeta só o mapa: os pontos continuam chegando e sendo guardados.
  function alternarTrilha(id, valor) {
    var p = est.participantes.get(id);
    if (!p) return;
    p.trilhaVisivel = typeof valor === 'boolean' ? valor : !p.trilhaVisivel;
    desenharTrilha(p);
    est.listaSuja = true;
    renderizarLista();
    if (est.selecionado === id) atualizarFicha();
    atualizarMenu();
  }

  function definirTodasTrilhas(visivel, silencioso) {
    // lembrado no aparelho: quem entrar depois já aparece com ou sem trilha
    est.prefsMapa.trilhas = visivel;
    C.local.gravar(CHAVE_PREFS_MAPA, est.prefsMapa);
    est.participantes.forEach(function (p) {
      p.trilhaVisivel = visivel;
      desenharTrilha(p);
    });
    est.listaSuja = true;
    renderizarLista();
    if (est.selecionado) atualizarFicha();
    atualizarMenu();
    if (!silencioso) UI.aviso(visivel ? 'Todas as trilhas visíveis.' : 'Trilhas ocultas (o rastreamento continua).');
  }

  /* ---------- Gaveta da lista (celular e tablet em pé) ---------------- */
  // O mapa ocupa a tela toda e a lista sobe por cima em três alturas:
  // mini (só o cabeçalho), meia e cheia. Tocar na alça alterna; arrastar ajusta.
  var gaveta = {
    ativa: false,
    // fechada (padrão: o mapa inteiro) | meia | cheia. A posição antiga "mini" (recolhida) vale como fechada.
    estado: (function () { var v = C.local.ler(CHAVE_GAVETA, 'fechada'); return v === 'meia' || v === 'cheia' ? v : 'fechada'; })(),
    mq: window.matchMedia ? window.matchMedia('(max-width: 860px) and (orientation: portrait)') : null,
    arrastou: false,
  };

  function alturasGaveta() {
    var corpo = $('painel-corpo'), lat = $('lateral');
    var H = corpo.clientHeight || window.innerHeight;
    var topo = lat.getBoundingClientRect().top;
    var resumo = lat.querySelector('.resumo');
    var mini = resumo ? Math.round(resumo.getBoundingClientRect().bottom - topo + 10) : 92;
    mini = Math.max(64, Math.min(mini, 140));
    var cheia = Math.max(mini + 120, H - 52);
    var meia = Math.max(mini + 80, Math.min(Math.round(H * 0.5), cheia - 60));
    return { mini: mini, meia: meia, cheia: cheia, fechada: 0 };
  }

  function alturaGaveta(h) {
    $('lateral').style.height = h + 'px';
    $('painel-corpo').style.setProperty('--gaveta-h', h + 'px');
  }

  function aplicarGaveta() {
    var lat = $('lateral');
    if (!gaveta.ativa) {
      lat.style.height = '';
      $('painel-corpo').style.removeProperty('--gaveta-h');
      delete lat.dataset.gaveta;
      delete $('painel-corpo').dataset.gaveta;
      if (!est.lateralOculta) { lat.setAttribute('aria-hidden', 'false'); lat.removeAttribute('inert'); }
      document.body.classList.remove('ver-grupos-mapa', 'ver-legenda-mapa');
      return;
    }
    lat.dataset.gaveta = gaveta.estado;
    $('painel-corpo').dataset.gaveta = gaveta.estado;
    // primeiro o estado (mostra/esconde partes), depois a medida da altura
    alturaGaveta(gaveta.estado === 'fechada' ? 0 : alturasGaveta()[gaveta.estado]);
    var fechada = gaveta.estado === 'fechada';
    lat.setAttribute('aria-hidden', String(fechada));
    if (fechada) lat.setAttribute('inert', ''); else lat.removeAttribute('inert');
    var bt = $('gaveta-tamanho');
    if (bt) {
      var cheia = gaveta.estado === 'cheia';
      bt.textContent = cheia ? '▾ Reduzir' : '▴ Ampliar';
      bt.setAttribute('aria-label', cheia ? 'Reduzir a lista para metade da tela' : 'Ampliar a lista para a tela inteira');
    }
    atualizarMenuMapa();
  }

  function definirGaveta(estado, lembrar) {
    gaveta.estado = estado;
    if (lembrar !== false) C.local.gravar(CHAVE_GAVETA, estado);
    aplicarGaveta();
  }

  function avaliarGaveta() {
    var ativa = Boolean(gaveta.mq && gaveta.mq.matches);
    if (ativa !== gaveta.ativa) {
      gaveta.ativa = ativa;
      document.body.classList.toggle('gaveta', ativa);
      if (est.op) aplicarLateral(false);
    }
    aplicarGaveta();
  }

  function iniciarGaveta() {
    var lat = $('lateral'), alca = $('gaveta-alca');
    if (gaveta.mq) {
      if (gaveta.mq.addEventListener) gaveta.mq.addEventListener('change', avaliarGaveta);
      else if (gaveta.mq.addListener) gaveta.mq.addListener(avaliarGaveta);
    }
    var tAjuste = null;
    window.addEventListener('resize', function () { clearTimeout(tAjuste); tAjuste = setTimeout(function () { if (gaveta.ativa) aplicarGaveta(); ajustarTrilhasATela(); }, 120); });
    // Sem arrastar: a lista abre pelo menu do mapa e tem dois botões no título, Ampliar/Reduzir e Fechar.
    var linha = lat.querySelector('.lateral-cabeca .linha');
    linha.appendChild(UI.el('button', { classe: 'btn btn-pequeno gaveta-btn', type: 'button', id: 'gaveta-tamanho', texto: '▴ Ampliar',
      onclick: function () { definirGaveta(gaveta.estado === 'cheia' ? 'meia' : 'cheia'); } }));
    linha.appendChild(UI.el('button', { classe: 'btn btn-pequeno gaveta-btn', type: 'button', id: 'gaveta-fechar', texto: '✕ Fechar', 'aria-label': 'Fechar a lista de participantes',
      onclick: function () { definirGaveta('fechada'); } }));
    criarMenuMapa();
    avaliarGaveta();
  }

  /* ---------- Lista lateral ---------------------------------------- */
  /* ---------- Menu do mapa (celular e tablet em pé) ----------
   * Um botão só no canto do mapa abre a lista do que antes ficava espalhado pela tela: Participantes, Camadas,
   * Dia/pessoa, Grupos, Legenda e Meteorologia. Os controles de sempre continuam existindo (o menu só os aciona);
   * em tela larga nada muda. */
  /* ---------- Girar o mapa (plugin leaflet-rotate) ---------- */
  // Gestos de giro (além dos botões ↺ ↻ e do Shift + roda do plugin):
  //  - computador/tablet com mouse: Ctrl (ou ⌘) + arrastar gira o mapa em volta do centro;
  //  - toque: dois dedos giram, mas só depois de uma torção de 12° (um zoom de pinça não gira o mapa sem querer).
  //  Ao soltar perto do norte (até 6°), volta exatamente para o norte para cima.
  var GIRO_LIMIAR_DEDOS = 12, GIRO_IMA_NORTE = 6;
  function normalizarAngulo(g) { g = ((g % 360) + 360) % 360; return g > 180 ? g - 360 : g; }
  function imaNoNorte(mapa) { if (Math.abs(normalizarAngulo(mapa.getBearing())) <= GIRO_IMA_NORTE) mapa.setBearing(0); }
  function ligarGestosDeGiro(mapa) {
    var cont = mapa.getContainer();
    var giro = null;
    function anguloDoPonteiro(ev) {
      var r = cont.getBoundingClientRect();
      return Math.atan2(ev.clientY - (r.top + r.height / 2), ev.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
    }
    cont.addEventListener('pointerdown', function (ev) {
      if (!(ev.ctrlKey || ev.metaKey) || ev.button !== 0 || ev.pointerType === 'touch') return;
      if (ev.target.closest && ev.target.closest('.leaflet-control, .leaflet-popup, .controles-topo')) return;
      ev.preventDefault();
      ev.stopPropagation();
      giro = { id: ev.pointerId, a0: anguloDoPonteiro(ev), b0: mapa.getBearing(), arrastava: mapa.dragging && mapa.dragging.enabled() };
      if (giro.arrastava) mapa.dragging.disable();
      cont.classList.add('mapa-girando');
      try { cont.setPointerCapture(ev.pointerId); } catch (e) { /* sem captura: segue pelos eventos do mapa */ }
    }, true);
    cont.addEventListener('pointermove', function (ev) {
      if (!giro || ev.pointerId !== giro.id) return;
      ev.preventDefault();
      mapa.setBearing(((giro.b0 + anguloDoPonteiro(ev) - giro.a0) % 360 + 360) % 360);
    }, true);
    function fim(ev) {
      if (!giro || (ev && ev.pointerId !== giro.id)) return;
      if (giro.arrastava) mapa.dragging.enable();
      giro = null;
      cont.classList.remove('mapa-girando');
      imaNoNorte(mapa);
    }
    cont.addEventListener('pointerup', fim, true);
    cont.addEventListener('pointercancel', fim, true);
    cont.addEventListener('lostpointercapture', fim, true);
    // Ctrl + clique no Mac abre o menu de contexto: dentro do mapa, enquanto gira, não
    cont.addEventListener('contextmenu', function (ev) { if (giro || ev.ctrlKey) ev.preventDefault(); }, true);

    // dois dedos: limiar antes de começar a girar (o plugin gira com qualquer torção, até no zoom de pinça)
    var tg = mapa.touchGestures;
    if (!tg || typeof tg._onTouchMove !== 'function') return;
    var moverOriginal = tg._onTouchMove, fimOriginal = tg._onTouchEnd;
    tg._onTouchMove = function (e) {
      if (this._rotating && e.touches && e.touches.length === 2) {
        var p1 = this._map.mouseEventToContainerPoint(e.touches[0]), p2 = this._map.mouseEventToContainerPoint(e.touches[1]);
        var ang = Math.atan2(p1.y - p2.y, p1.x - p2.x) * 180 / Math.PI;
        if (this._giroAng0 == null) this._giroAng0 = ang;
        if (!this._giroLiberado) {
          if (Math.abs(normalizarAngulo(ang - this._giroAng0)) < GIRO_LIMIAR_DEDOS) {
            this._rotating = false;   // por enquanto só zoom (e o mapa não gira)
            try { return moverOriginal.call(this, e); } finally { this._rotating = true; }
          }
          // passou do limiar: começa a girar a partir de agora, sem pulo
          this._giroLiberado = true;
          var v = p1.subtract(p2);
          this._startTheta = Math.atan(v.x / v.y);
          this._startBearing = this._map.getBearing() + (v.y < 0 ? 180 : 0);
        }
      }
      return moverOriginal.call(this, e);
    };
    tg._onTouchEnd = function (e) {
      var girou = this._giroLiberado;
      this._giroLiberado = false;
      this._giroAng0 = null;
      var r = fimOriginal.call(this, e);
      if (girou) imaNoNorte(this._map);
      return r;
    };
  }

  function mapaGira() { return Boolean(est.mapa && typeof est.mapa.setBearing === 'function'); }
  function anguloMapa() { return mapaGira() ? Math.round(est.mapa.getBearing()) % 360 : 0; }
  function girarMapa(graus) {
    if (!mapaGira()) return;
    est.mapa.setBearing(((est.mapa.getBearing() + graus) % 360 + 360) % 360);
  }
  function norteParaCima() {
    if (!mapaGira() || !anguloMapa()) return;
    est.mapa.setBearing(0);
  }
  // a rosa gira junto com o mapa (sentido horário): o N aponta sempre para o norte de verdade
  function atualizarBussola(div) {
    var svg = div && div.querySelector('svg');
    if (!svg) return;
    var ang = anguloMapa();
    svg.style.transform = 'rotate(' + est.mapa.getBearing() + 'deg)';   // o mapa gira no sentido horário: o N da rosa acompanha o norte de verdade
    div.classList.toggle('bussola-girada', ang !== 0);
    div.title = ang ? 'Mapa girado ' + ang + '°. Toque para voltar o norte para cima.' : 'Bússola: toque para voltar o norte para cima. Para girar o mapa: dois dedos, Shift + roda do mouse ou os botões ↺ ↻';
  }

  function criarMenuMapa() {
    if ($('menu-mapa') || !$('painel-corpo')) return;
    var lista = UI.el('div', { classe: 'menu-mapa-lista', id: 'menu-mapa-lista', role: 'menu', hidden: true });
    var botao = UI.el('button', { classe: 'menu-mapa-botao', type: 'button', id: 'btn-menu-mapa', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'menu-mapa-lista' }, [
      UI.el('span', { 'aria-hidden': 'true', texto: '☰' }), UI.el('span', { texto: ' Mapa' }), UI.el('span', { classe: 'ponto-alerta', id: 'menu-mapa-alerta', hidden: true }),
    ]);
    function fechar() { lista.hidden = true; botao.setAttribute('aria-expanded', 'false'); }
    function item(icone, texto, extra, acao, ligado) {
      return UI.el('button', { classe: 'menu-mapa-item' + (ligado ? ' ligado' : ''), type: 'button', role: 'menuitem', onclick: function () { fechar(); acao(); } }, [
        UI.el('span', { classe: 'menu-mapa-ico', 'aria-hidden': 'true', texto: icone }), UI.el('span', { classe: 'menu-mapa-txt', texto: texto }),
        extra ? UI.el('small', { classe: 'menu-mapa-extra', texto: extra }) : null,
      ]);
    }
    function mostrarControle(classe, seletor) {
      var liga = !document.body.classList.contains(classe);
      document.body.classList.toggle(classe, liga);
      var det = document.querySelector(seletor + ' details');
      if (det) det.open = liga;
    }
    function montar() {
      var r = resumoParaMenuMapa();
      var aberta = gaveta.estado !== 'fechada';
      var filtro = est.filtroDia || est.focoPessoa;
      var meteo = window.MeteoPainel && window.MeteoPainel.estado ? Boolean(window.MeteoPainel.estado().ligada) : false;
      lista.innerHTML = '';
      [
        item('👥', aberta ? 'Fechar participantes' : 'Participantes', r.n + (r.alerta ? ' · há alertas' : ''), function () { definirGaveta(aberta ? 'fechada' : 'meia'); }, aberta),
        item('◫', 'Camadas', ($('camadas-resumo') || {}).textContent || '', function () { if (gaveta.estado === 'cheia') definirGaveta('meia'); abrirCamadas(); }),
        item('📅', 'Dia ou pessoa', filtro ? 'filtro ligado' : 'todos', function () { $('btn-filtro-mapa').click(); }, Boolean(filtro)),
        est.grupos && est.grupos.size ? item('⚑', 'Grupos', est.grupos.size + (est.filtroGrupos && est.filtroGrupos.size ? ' · filtrado' : ''), function () { mostrarControle('ver-grupos-mapa', '.controle-grupos'); }, document.body.classList.contains('ver-grupos-mapa')) : null,
        item('▤', 'Legenda', '', function () { mostrarControle('ver-legenda-mapa', '.legenda'); }, document.body.classList.contains('ver-legenda-mapa')),
        mapaGira() ? item('↻', 'Girar o mapa (+45°)', anguloMapa() ? anguloMapa() + '°' : 'norte em cima', function () { girarMapa(45); }, Boolean(anguloMapa())) : null,
        mapaGira() && anguloMapa() ? item('⬆', 'Norte para cima', '', norteParaCima) : null,
        $('opt-meteo') ? item('☂', 'Meteorologia', meteo ? 'ligada' : '', function () { $('opt-meteo').click(); }, meteo) : null,
      ].forEach(function (x) { if (x) lista.appendChild(x); });
    }
    botao.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (!lista.hidden) { fechar(); return; }
      montar();
      lista.hidden = false;
      botao.setAttribute('aria-expanded', 'true');
    });
    document.addEventListener('click', function (ev) { if (!lista.hidden && !ev.target.closest('#menu-mapa')) fechar(); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !lista.hidden) { fechar(); botao.focus(); } });
    // Recolher o controle pelo próprio título (Grupos / Legenda) tira-o da tela de novo
    document.addEventListener('toggle', function (ev) {
      var d = ev.target;
      if (!d || d.open || !d.closest) return;
      if (d.closest('.controle-grupos')) document.body.classList.remove('ver-grupos-mapa');
      if (d.closest('.legenda')) document.body.classList.remove('ver-legenda-mapa');
    }, true);
    $('painel-corpo').appendChild(UI.el('div', { classe: 'menu-mapa', id: 'menu-mapa' }, [botao, lista]));
  }
  function resumoParaMenuMapa() {
    var n = 0, alerta = false;
    est.participantes.forEach(function (p) {
      if (!p.dados.removido) n++;
      if (temAjuda(p) || saidaPendente(p) || naoLidasDe(p.id).length) alerta = true;
    });
    return { n: n, alerta: alerta };
  }
  // O ponto de alerta no botão: há pedido de ajuda, saída pendente ou mensagem não lida e a lista está fechada.
  function atualizarMenuMapa() {
    var ponto = $('menu-mapa-alerta');
    if (!ponto) return;
    ponto.hidden = !(gaveta.ativa && gaveta.estado === 'fechada' && resumoParaMenuMapa().alerta);
  }

  function alternarLateral() {
    var lat = $('lateral');
    var recolhida = lat.classList.toggle('recolhida');
    $('btn-recolher').textContent = recolhida ? 'Expandir' : 'Recolher';
    $('btn-recolher').setAttribute('aria-expanded', String(!recolhida));
    setTimeout(function () { if (est.mapa) est.mapa.invalidateSize(); }, 50);
  }

  // Lista compacta: uma linha por pessoa (símbolo, nome, avisos e a idade da posição).
  // Tipo e grupo já estão no símbolo (forma, letra e cor); o resto fica na ficha (tocar na linha).
  function criarItemLista(p) {
    var li = UI.el('li', { classe: 'lista-item', tabindex: '0', 'data-id': p.id });
    var simbolo = UI.el('div', { classe: 'li-simbolo' });
    var nome = UI.el('div', { classe: 'li-nome' });
    var estado = UI.el('div', { classe: 'li-estado' });
    var acoes = UI.el('div', { classe: 'li-acoes' });
    var bRei = UI.el('button', { classe: 'btn btn-pequeno btn-ok btn-reincluir', type: 'button', hidden: true, 'aria-label': 'Reincluir ' + p.dados.nome + ' na operação', texto: 'Reincluir' });
    bRei.addEventListener('click', function (ev) { ev.stopPropagation(); reincluirParticipante(p.id); });
    acoes.appendChild(bRei);
    var bOlho = UI.el('button', { classe: 'btn-olho-pessoa', type: 'button', 'aria-pressed': 'false', texto: '👁' });
    bOlho.addEventListener('click', function (ev) { ev.stopPropagation(); focarPessoa(p.id); });
    bOlho.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    li.appendChild(simbolo);
    li.appendChild(nome);
    li.appendChild(estado);
    li.appendChild(acoes);
    li.appendChild(bOlho);
    li.addEventListener('click', function () { abrirDaLista(p.id); });
    li.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrirDaLista(p.id); }
    });
    p.li = li;
    p.liPartes = { simbolo: simbolo, nome: nome, estado: estado, bRei: bRei, bOlho: bOlho };
    return li;
  }

  // Tocar na linha: abre a ficha e leva o mapa até a pessoa (sem mudar o zoom).
  function abrirDaLista(id) {
    selecionar(id);
    var p = est.participantes.get(id);
    var pos = p && posicaoAtual(p);
    if (pos && est.mapa) est.mapa.panTo([pos.lat, pos.lng]);
  }

  // "há 26 min" → "26 min" (coluna estreita da lista)
  function idadeCurta(t) {
    return String(C.idade(t) || '').replace(/^há\s+/, '');
  }

  function atualizarItemLista(p) {
    if (!p.li) criarItemLista(p);
    var d = p.dados;
    var e = estadoDe(p);
    var ajuda = temAjuda(p);
    var saida = saidaPendente(p);
    var pend = mensagensPendentes(p);
    var novas = naoLidasDe(p.id).length;
    var fad = fadigaDe(p);
    var pos = posicaoAtual(p);
    var partes = p.liPartes;
    var grupos = gruposDe(p.id);
    var gpsRuim = d.rastreando && ['sem_sinal', 'negado', 'indisponivel'].indexOf(d.gps_estado) !== -1;

    var htmlSimb = '<div class="' + (posicaoAntiga(p) ? 'antigo' : '') + '">' + htmlSimbolo(p) + '</div>';
    if (partes.simbolo.innerHTML !== htmlSimb) partes.simbolo.innerHTML = htmlSimb;

    // Avisos só quando existem (ícone curto; a descrição completa vai no title e na ficha)
    var resp = grupos.some(function (g) { return g.papel === 'responsavel'; });
    // Linha de cima: só o nome (nada disputa o espaço dele). Linha de baixo (li-estado): bolinha de conexão, idade,
    // barra de cansaço, descanso e avisos.
    var htmlNome = (resp ? '<span class="li-estrela" title="Responsável do grupo">★</span>' : '') +
      '<span class="nome-txt">' + C.esc(nomeExibido(p)) + '</span>';
    if (partes.nome.innerHTML !== htmlNome) partes.nome.innerHTML = htmlNome;
    var htmlAvisos =
      (fad ? barraCansaco(fad) : '') +
      (fad && fad.descansando ? '<span class="li-descanso" title="Descansando na base há ' + window.Fadiga.textoMinutos(fad.descansando.min) + (fad.descansando.longo ? ' (descanso longo: a contagem de fadiga foi zerada)' : '') + '">☕ ' + window.Fadiga.textoMinutos(fad.descansando.min) + '</span>' : '') +
      (ajuda ? '<span class="li-aviso li-aviso-ajuda" title="Pediu ajuda">SOS</span>' : '') +
      (saida ? '<span class="li-aviso li-aviso-saida" title="Pediu para sair">Saída</span>' : '') +
      (resumoFalhasGps(p) ? '<span class="li-aviso li-aviso-gps" title="' + C.esc(resumoFalhasGps(p)) + '">⚠ GPS</span>' : '') +
      (foraDoMapa(p) ? '<span class="li-aviso li-aviso-fora" title="Fora do mapa: a localização foi escondida pelo responsável (abra a ficha para mostrar de novo)">⊘ mapa</span>' : '') +
      (novas ? '<span class="li-aviso li-aviso-msg" title="' + (novas === 1 ? 'Mensagem nova' : novas + ' mensagens novas') + '">✉' + (novas > 1 ? novas : '') + '</span>' : '');

    var dica = e.rot + (gpsRuim ? ' · ' + textoGps(d.gps_estado) : '') +
      (pend ? ' · ' + pend + ' mensagem(ns) aguardando confirmação' : '') + (aguardandoRetorno(p) ? ' · reincluído' : '') +
      (pos ? ' · posição ' + C.hora(pos.t) + ' (' + C.idade(pos.t) + ')' : ' · sem posição ainda') +
      (grupos.length ? ' · ' + grupos.map(function (g) { return (g.papel === 'responsavel' ? 'resp. ' : '') + g.nome; }).join(', ') : '');
    var htmlEstado = '<span class="ponto ponto-' + e.cod + '"></span>' +
      (gpsRuim ? '<span class="li-gps" aria-hidden="true">GPS</span>' : '') +
      '<span class="li-idade">' + (pos ? C.esc(idadeCurta(pos.t)) : '—') + '</span>' + htmlAvisos;
    if (partes.estado.innerHTML !== htmlEstado) partes.estado.innerHTML = htmlEstado;
    if (p.li.title !== dica) { p.li.title = dica; p.li.setAttribute('aria-label', nomeExibido(p) + ': ' + dica); }

    var podeReincluir = podeReincluirP(p);
    if (partes.bRei.hidden === podeReincluir) partes.bRei.hidden = !podeReincluir;
    var emFoco = est.focoPessoa === p.id;
    partes.bOlho.setAttribute('aria-pressed', String(emFoco));
    partes.bOlho.title = emFoco ? 'Mostrar todos de novo' : 'Mostrar só ' + nomeExibido(p) + ' no mapa (posição, trilha, fotos, pontos e setor)';
    partes.bOlho.setAttribute('aria-label', partes.bOlho.title);
    p.li.classList.toggle('em-foco', emFoco);
    p.li.classList.toggle('selecionado', est.selecionado === p.id);
    p.li.classList.toggle('alerta-ajuda', Boolean(ajuda));
    p.li.classList.toggle('alerta-saida', saida && !ajuda);
    p.li.classList.toggle('li-antigo', e.cod !== 'conectado' && tipoDe(d) !== 'responsavel');
    var busca = $('busca').value.trim().toLowerCase();
    p.li.hidden = (Boolean(busca) && (d.nome + ' ' + (d.nome_original || '')).toLowerCase().indexOf(busca) === -1) || !visivelNoFiltro(p) ||
      (est.filtroEstado && !d.removido && (tipoDe(d) === 'responsavel' || estadoDe(p).cod !== est.filtroEstado));
  }

  function ordemLista(a, b) {
    var aa = temAjuda(a) ? 0 : saidaPendente(a) ? 1 : naoLidasDe(a.id).length ? 2 : 3;
    var bb = temAjuda(b) ? 0 : saidaPendente(b) ? 1 : naoLidasDe(b.id).length ? 2 : 3;
    if (aa !== bb) return aa - bb;
    var ra = tipoDe(a.dados) === 'responsavel' ? 0 : 1, rb = tipoDe(b.dados) === 'responsavel' ? 0 : 1;
    if (ra !== rb) return ra - rb;
    var ar = a.dados.removido ? 1 : 0, br = b.dados.removido ? 1 : 0;
    if (ar !== br) return ar - br;
    return a.dados.nome.localeCompare(b.dados.nome, 'pt-BR', { sensitivity: 'base' });
  }

  // Duas listas: quem está na operação e quem está fora (removido ou com saída
  // liberada), que pode ser reincluído. O cadastro e a trilha dos dois continuam.
  // Durante uma carga em lote (mensagens, fotos, posições), a lista de participantes não é redesenhada a cada item:
  // acumula e desenha uma vez no fim (antes, cada mensagem reordenava e recalculava a lista inteira).
  async function emLoteLista(promessa) {
    est.listaAdiada = (est.listaAdiada || 0) + 1;
    try { return await promessa; }
    finally {
      est.listaAdiada--;
      if (!est.listaAdiada && est.listaPendente) { est.listaPendente = false; renderizarLista(); }
    }
  }

  function renderizarLista() {
    if (est.listaAdiada) { est.listaPendente = true; return; }
    est.listaSuja = false;
    var lista = Array.from(est.participantes.values()).sort(ordemLista);
    var ativos = lista.filter(function (p) { return !p.dados.removido; });
    var fora = lista.filter(function (p) { return p.dados.removido; });
    [[$('lista-part'), ativos], [$('lista-removidos'), fora]].forEach(function (par) {
      var ul = par[0];
      par[1].forEach(function (p, i) {
        atualizarItemLista(p);
        if (ul.children[i] !== p.li) ul.insertBefore(p.li, ul.children[i] || null);
      });
      while (ul.children.length > par[1].length) ul.removeChild(ul.lastChild);
    });
    $('lista-vazia').hidden = lista.length > 0;
    var noFiltro = filtroAtivo() ? ativos.filter(visivelNoFiltro).length : null;
    $('qtd-part').textContent = noFiltro == null ? String(ativos.length) : noFiltro + ' de ' + ativos.length;
    $('qtd-removidos').textContent = String(fora.length);
    $('grupo-removidos').hidden = fora.length === 0;

    var cont = { conectado: 0, instavel: 0, sem_atualizacao: 0, parado: 0, militar: 0, civil: 0, responsavel: 0 };
    lista.forEach(function (p) {
      if (p.dados.removido) return;
      var t = tipoDe(p.dados);
      cont[t]++;
      if (t === 'responsavel') return;   // os contadores de estado são das equipes de campo
      var c = estadoDe(p).cod;
      if (cont[c] != null) cont[c]++;
    });
    // Resumo numa linha: cada contador filtra a lista (tocar de novo mostra todos)
    var chips = [['conectado', 'conectados'], ['instavel', 'instáveis'], ['sem_atualizacao', 'sem atualização'], ['parado', 'interromperam']]
      .filter(function (c) { return c[0] !== 'parado' || cont.parado; })
      .map(function (c) {
        var ativo = est.filtroEstado === c[0];
        return '<button type="button" class="resumo-chip' + (ativo ? ' ativo' : '') + '" data-estado="' + c[0] + '" aria-pressed="' + ativo + '" title="' +
          cont[c[0]] + ' ' + c[1] + (ativo ? ' · tocar para mostrar todos' : ' · tocar para listar só estes') + '"><span class="ponto ponto-' + c[0] + '"></span><b>' + cont[c[0]] + '</b></button>';
      }).join('');
    var htmlResumo = chips + '<span class="resumo-tipos" title="' + cont.militar + ' militar(es) · ' + cont.civil + ' civil(is) · ' + cont.responsavel + ' responsável(is)">' +
      cont.militar + ' M · ' + cont.civil + ' C' + (cont.responsavel ? ' · ' + cont.responsavel + ' R' : '') + '</span>';
    if ($('resumo').innerHTML !== htmlResumo) $('resumo').innerHTML = htmlResumo;
    // a altura da gaveta recolhida depende do resumo (que muda de tamanho)
        atualizarBotaoReabrir();
  }

  // Executado a cada 5 s: atualiza "há X s", estados e cores de conexão.
  // A cada 2 s confere se alguém mudou de estado (conectado / instável / sem atualização): se mudou, o painel
  // atualiza na hora; senão só a cada 6 s (os "há X s" da lista), como antes.
  function vigiarEstados() {
    est.tickEstados = (est.tickEstados || 0) + 1;
    var mudou = false;
    est.participantes.forEach(function (p) {
      var cod = estadoDe(p).cod;
      if (p.codEstadoVisto !== cod) { p.codEstadoVisto = cod; mudou = true; }
    });
    if (mudou || est.tickEstados % 3 === 0) atualizarEstados();
  }

  function atualizarEstados() {
    est.participantes.forEach(atualizarAparenciaMarcador);
    renderizarLista();
    if (est.selecionado) atualizarFicha();
    atualizarPilula();
    if (filtroAtivo()) desenharDestinosGrupo();
    if (est.permanencias.size && !$('painel-areas').hidden) renderizarAreas();   // "há X min" anda sozinho
  }

  /* ------------------------------------------------------------------ */
  /* Ficha do participante                                                */
  /* ------------------------------------------------------------------ */
  function selecionar(id) {
    var anterior = est.participantes.get(est.selecionado);
    est.selecionado = id;
    if (anterior) atualizarAparenciaMarcador(anterior);
    var p = est.participantes.get(id);
    if (!p) return;
    atualizarAparenciaMarcador(p);
    if (est.circuloPrecisao) { est.circuloPrecisao.remove(); est.circuloPrecisao = null; }
    var pos = posicaoAtual(p);
    if (pos && pos.prec) {
      est.circuloPrecisao = L.circle([pos.lat, pos.lng], {
        radius: pos.prec, color: p.cor, weight: 1, fillOpacity: 0.08, interactive: false, className: 'circulo-precisao',
      }).addTo(est.mapa);
    }
    montarComandos(p);
    // Em telas pequenas a ficha e a central ocupam o mesmo espaço: guarda a central para voltar depois.
    if (!$('central').hidden && telaPequena()) {
      est.centralVoltar = true;
      $('central').hidden = true;
    }
    if ($('ficha').hidden || anterior !== p) $('resposta-texto').value = '';
    est.assinaturaConversa = '';
    $('ficha').hidden = false;
    $('ficha').querySelector('.ficha-corpo').scrollTop = 0;
    atualizarFicha();
    renderizarLista();
    marcarLidasVisiveis();
    estilizarTrilhas();
    desenharLinhaDestino();
  }

  function telaPequena() {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
  }

  function fecharFicha() {
    mostrarAbaFicha('conversa');
    $('ficha').hidden = true;
    var p = est.participantes.get(est.selecionado);
    est.selecionado = null;
    if (p) atualizarAparenciaMarcador(p);
    if (est.circuloPrecisao) { est.circuloPrecisao.remove(); est.circuloPrecisao = null; }
    if (est.participantes.size) renderizarLista();
    estilizarTrilhas();
    desenharLinhaDestino();
    if (est.centralVoltar) {
      est.centralVoltar = false;
      if (est.op) abrirCentral();
    }
  }

  // Abas da ficha: "Conversa" (padrão) e "Dados". A escolhida fica até fechar a ficha.
  function mostrarAbaFicha(nome) {
    est.abaFicha = nome === 'dados' || est.publico ? 'dados' : 'conversa';   // link público: não há conversa
    document.querySelectorAll('#ficha .ficha-aba').forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-aba') === est.abaFicha)); });
    document.querySelectorAll('#ficha [data-aba-painel]').forEach(function (sec) { sec.hidden = sec.getAttribute('data-aba-painel') !== est.abaFicha; });
  }

  function montarComandos(p) {
    var cont = $('ficha-comandos');
    cont.innerHTML = '';
    if (ehEu(p)) return;   // ninguém envia orientação para si mesmo
    // A mensagem livre é escrita no campo logo abaixo; aqui ficam só as orientações prontas.
    var tipos = (tipoDe(p.dados) === 'responsavel' ? COMANDOS_RESPONSAVEL : Object.keys(C.TIPOS_MENSAGEM))
      .filter(function (t) { return t !== 'PERSONALIZADA'; });
    tipos.forEach(function (tipo) {
      var t = C.TIPOS_MENSAGEM[tipo];
      cont.appendChild(UI.el('button', {
        classe: 'btn ' + t.classe, type: 'button', texto: t.rotulo,
        onclick: function () { enviarComando(p.id, tipo); },
      }));
    });
  }

  function estadoMensagem(m, p) {
    if (m.confirmada_em) {
      var resp = m.resposta ? ' · ' + (C.RESPOSTAS[m.resposta] || m.resposta) : '';
      return { cls: m.resposta === 'PRECISO_AJUDA' ? 'selo-perigo' : 'selo-ok', txt: 'Confirmada às ' + C.hora(m.confirmada_em) + resp };
    }
    if (m.entregue_em) return { cls: 'selo-alerta', txt: 'Recebida pelo aparelho às ' + C.hora(m.entregue_em) + ' · aguardando confirmação' };
    var e = estadoDe(p).cod;
    if (e === 'conectado' || e === 'instavel' || e === 'parado') {
      return { cls: 'selo-neutro', txt: 'Enviada às ' + C.hora(m.criada_em) + ' · aguardando entrega no aparelho' };
    }
    return { cls: 'selo-perigo', txt: 'Enviada às ' + C.hora(m.criada_em) + ' · participante sem conexão: será entregue quando ele reconectar' };
  }

  function atualizarFicha() {
    var p = est.participantes.get(est.selecionado);
    if (!p || $('ficha').hidden) return;
    var d = p.dados;
    var e = estadoDe(p);
    var pos = posicaoAtual(p);

    var eu = ehEu(p);
    var ehResp = tipoDe(d) === 'responsavel';
    $('ficha-nome').textContent = nomeExibido(p);
    $('ficha-renomear').hidden = !podeAlterar() || eu;
    var orig = d.nome_original && d.nome_original !== d.nome ? d.nome_original : '';
    $('ficha-nome-original').hidden = !orig;
    $('ficha-nome-original').textContent = orig ? 'Nome informado pela pessoa: ' + orig : '';
    $('ficha-simbolo').innerHTML = htmlSimbolo(p);

    // Topo da ficha, em texto simples: tipo · grupo(s) · situação. CPF, coordenadas e
    // histórico ficam na aba "Dados".
    $('ficha-resumo').innerHTML = '<span>' + C.esc(TIPOS[tipoDe(d)].rotulo) + '</span>' + (d.gravar_trilha === false ? '<span class="ficha-grupo gravacao-desligada" title="A trilha desta pessoa não está sendo gravada">⏹ gravação desligada</span>' : '') + gruposDe(p.id).map(function (g) {
      return '<span class="ficha-grupo">' + htmlChipGrupo(est.grupos.get(g.id) || g, 'ficha-grupo-cor', 'i') + (g.papel === 'responsavel' ? '★ ' : '') + C.esc(g.nome) + '</span>';
    }).join('') + '<span class="ficha-estado"><span class="ponto ponto-' + e.cod + '"></span>' + C.esc(e.rot) + '</span>';
    var posTxt;
    if (!pos) posTxt = 'Ainda sem posição';
    else posTxt = 'Posição ' + C.idade(pos.t) + ' · ' + C.precisao(pos.prec) + (posicaoAntiga(p) ? ' · antiga' : '');
    var gpsRuim = d.rastreando && ['sem_sinal', 'negado', 'indisponivel'].indexOf(d.gps_estado) !== -1;
    $('ficha-pos').textContent = posTxt + (gpsRuim ? ' · ' + textoGps(d.gps_estado) : '');
    $('ficha-pos').classList.toggle('antiga', !pos || posicaoAntiga(p) || gpsRuim);
    var perm = textoPermanenciaParticipante(p.id);
    $('ficha-permanencia').hidden = !perm;
    var fadF = fadigaDe(p), caixaFad = $('ficha-fadiga');
    caixaFad.hidden = !fadF;
    if (fadF) {
      caixaFad.className = 'ficha-fadiga ficha-fadiga-' + fadF.nivel;
      caixaFad.textContent = 'Fadiga ' + window.Fadiga.ROTULOS[fadF.nivel].toLowerCase() + ' — ' + fadF.texto +
        (fadF.descansando ? ' · descansando na base há ' + window.Fadiga.textoMinutos(fadF.descansando.min) : '') +
        (fadF.descansoTotalMin >= 1 ? ' · descanso na base no total: ' + window.Fadiga.textoMinutos(fadF.descansoTotalMin) : '');
    }
    if (perm) {
      $('ficha-permanencia').textContent = '⏱ ' + perm.texto;
      $('ficha-permanencia').classList.toggle('acima', perm.acima);
    }
    var destino = est.destinos.get(p.id);
    var caixaDest = $('ficha-destino');
    caixaDest.hidden = !destino;
    if (destino) {
      caixaDest.innerHTML = '';
      caixaDest.appendChild(document.createTextNode('🧭 Navegando até: '));
      caixaDest.appendChild(UI.el('strong', { texto: destino.nome }));
      caixaDest.appendChild(document.createTextNode(' · enviado às ' + C.hora(destino.criado_em, false) + ' por ' + destino.enviado_por_nome + ' · '));
      caixaDest.appendChild(destino.recebido_em
        ? UI.el('span', { classe: 'destino-recebido', texto: '✓ recebido no celular às ' + C.hora(destino.recebido_em, false) + ' ' })
        : UI.el('span', { classe: 'destino-aguardando', texto: 'aguardando o celular receber ' }));
      if (podeAlterar()) {
        caixaDest.appendChild(UI.el('button', { classe: 'btn btn-pequeno btn-perigo ficha-destino-cancelar', type: 'button',
          texto: destino.missao_id ? 'Cancelar deslocamento do grupo' : 'Cancelar destino', onclick: function () { cancelarDestinoFicha(destino); } }));
      }
      caixaDest.appendChild(UI.el('span', { classe: 'ficha-rota', id: 'ficha-rota', hidden: true }));
    }
    $('ficha-enviar-destino').hidden = tipoDe(d) === 'responsavel' || d.removido || est.op.status !== 'ativa';
    $('ficha-ir-ate').hidden = ehEu(p) || d.removido || est.op.status !== 'ativa';
    $('ficha-vitima').hidden = tipoDe(d) === 'responsavel' || est.op.status !== 'ativa';
    desenharLinhaDestino();
    var ligar = $('ficha-ligar');
    ligar.hidden = !d.telefone;
    if (d.telefone) {
      ligar.href = 'tel:+55' + d.telefone;
      ligar.textContent = '📞 Ligar';
      ligar.title = 'Ligar para ' + formatarTelefone(d.telefone);
      ligar.setAttribute('aria-label', ligar.title);
    }

    // Aba "Dados": só o que serve para agir (sem repetir latitude/longitude e precisão soltas)
    var linhas = [
      ['Celular', d.telefone ? '<a class="tel" href="tel:+55' + C.esc(d.telefone) + '">' + formatarTelefone(d.telefone) + '</a>' : '—'],
      ['CPF', d.cpf ? '<span class="mono">' + formatarCpf(d.cpf, est.cpfVisivel.has(p.id)) + '</span> ' +
        '<button type="button" class="btn btn-pequeno btn-link" data-cpf="' + p.id + '">' + (est.cpfVisivel.has(p.id) ? 'ocultar' : 'mostrar') + '</button>' : '—'],
      ['Coordenadas', pos ? '<span class="mono">' + C.esc(window.Coords.formatar(pos.lat, pos.lng, est.prefsMapa.coord || 'dec')) + '</span> <span class="muted">' + C.esc(C.precisao(pos.prec)) + '</span>' : '—'],
      ['Última posição', pos ? C.hora(pos.t) + ' <span class="muted">(' + C.idade(pos.t) + ')</span>' : '—'],
      ['Distância percorrida', (p.pontos && p.pontos.length) ? formatarKm(distanciaPercorridaM(p)) + ' <span class="muted">(rastros GPS, sem as falhas; o mesmo chão conta uma vez)</span>' : '—'],
      ['Último contato', d.ultimo_contato_em ? C.hora(d.ultimo_contato_em) + ' <span class="muted">(' + C.idade(d.ultimo_contato_em) + ')</span>' : '—'],
      ['Rastreamento', (ehResp ? (d.rastreando ? 'Compartilhando posição' : 'Posição não compartilhada') : (d.rastreando ? 'Ativo' : 'Interrompido')) + ' · ' + C.esc(textoGps(d.gps_estado))],
      [ehResp ? 'Entrou no painel' : 'Ingressou', C.hora(d.criado_em)],
    ];
    if (ehResp || est.publico) linhas = linhas.filter(function (l) { return l[0] !== 'CPF' && l[0] !== 'Celular'; });
    $('ficha-dados').innerHTML = linhas.map(function (l) { return '<dt>' + l[0] + '</dt><dd>' + l[1] + '</dd>'; }).join('');
    var bCpf = $('ficha-dados').querySelector('[data-cpf]');
    if (bCpf) bCpf.addEventListener('click', function () {
      if (est.cpfVisivel.has(p.id)) est.cpfVisivel.delete(p.id); else est.cpfVisivel.add(p.id);
      atualizarFicha();
    });

    // Pedido de encerramento
    var caixaSaida = $('ficha-saida');
    var pendente = saidaPendente(p) && est.op.status === 'ativa';
    caixaSaida.hidden = !pendente;
    if (pendente) {
      caixaSaida.innerHTML = '';
      caixaSaida.appendChild(UI.el('div', { classe: 'nota nota-saida' }, [
        UI.el('strong', { texto: 'PEDIU PARA ENCERRAR às ' + C.hora(d.saida_solicitada_em, false) + '.' }, [UI.dica('O rastreamento continua até você decidir.')]),
        d.saida_motivo ? UI.el('div', { texto: 'Motivo: ' + d.saida_motivo }) : null,
        podeAlterar() ? UI.el('div', { classe: 'acoes-linha' }, [
          UI.el('button', { classe: 'btn btn-ok btn-pequeno', type: 'button', texto: 'Liberar saída', onclick: function () { liberarSaida(p.id); } }),
          UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Pedir para continuar', onclick: function () { recusarSaida(p.id); } }),
        ]) : null,
      ]));
    }

    var bTri = $('ficha-trilha');
    bTri.setAttribute('aria-pressed', String(p.trilhaVisivel));
    bTri.textContent = p.trilhaVisivel ? 'Ocultar trilha' : 'Mostrar trilha';
    var bGrav = $('ficha-gravacao');
    bGrav.hidden = !podeAlterar() || d.removido;
    bGrav.textContent = d.gravar_trilha === false ? '⏺ Ligar a gravação da trilha' : '⏹ Desativar a gravação da trilha';
    var temTrilha = pontosDesenhaveisDe(p).length >= 2;
    var iv = intervalosDe(p);
    $('ficha-apagar-trechos').hidden = !podeBorrachaGps() || !temTrilha;
    $('ficha-restaurar-trechos').hidden = !podeBorrachaGps() || !(iv && iv.length);
    $('ficha-restaurar-trechos').textContent = '↺ Restaurar trechos apagados (' + (iv ? iv.length : 0) + ')';
    $('ficha-centralizar').disabled = !pos;
    $('ficha-ir-ate').disabled = !pos;
    if ($('ficha-menu').atualizarGatilho) $('ficha-menu').atualizarGatilho();

    // Pedido de ajuda
    var ajuda = temAjuda(p);
    var caixaAjuda = $('ficha-alerta');
    caixaAjuda.hidden = !ajuda;
    if (ajuda && ajuda.pedido) {
      caixaAjuda.innerHTML = '';
      var AP = window.AjudaPedidos, pd = ajuda.pedido;
      caixaAjuda.appendChild(UI.el('div', { classe: 'nota nota-ajuda' }, [
        UI.el('strong', { texto: 'PEDIU AJUDA às ' + C.hora(pd.recebido_em) + ' · ' + ((AP.ESTADOS[pd.estado] || {}).rotulo || pd.estado) + '. ' }),
        pd.estado === 'recebido' ? 'Ninguém assumiu há ' + AP.duracao(C.agora() - C.paraMs(pd.recebido_em)) + '. ' : (pd.assumido_por_nome ? 'Responsável: ' + pd.assumido_por_nome + '. ' : ''),
        pd.lat != null ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver no mapa', onclick: function () { est.mapa.setView([pd.lat, pd.lng], Math.max(est.mapa.getZoom(), 17)); } }) : null,
        ' ',
        UI.el('button', { classe: 'btn btn-pequeno' + (podeAlterar() ? ' btn-escuro' : ''), type: 'button',
          texto: !podeAlterar() ? 'Ver atendimento' : pd.estado === 'recebido' ? 'Assumir / tratar' : 'Abrir atendimento', onclick: function () { AP.abrir(pd.id); } }),
      ]));
    } else if (ajuda) {
      caixaAjuda.innerHTML = '';
      caixaAjuda.appendChild(UI.el('div', { classe: 'nota nota-ajuda' }, [
        UI.el('strong', { texto: 'PEDIU AJUDA às ' + C.hora(ajuda.direcao === 'entrada' ? ajuda.criada_em : ajuda.confirmada_em) + '. ' }),
        ajuda.direcao === 'entrada'
          ? 'Pelo botão "Preciso de ajuda"' + (ajuda.lat != null ? ', com a localização. ' : ' (sem localização). ')
          : 'Em resposta a: ' + (C.TIPOS_MENSAGEM[ajuda.tipo] || {}).rotulo + '. ',
        ajuda.direcao === 'entrada' && ajuda.lat != null
          ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver no mapa', onclick: function () { verRelatoNoMapa(ajuda); } }) : null,
        ' ',
        !podeAlterar() ? null : UI.el('button', {
          classe: 'btn btn-pequeno', type: 'button', texto: 'Marcar como atendido',
          onclick: function () {
            est.ajudaVista.add(ajuda.id);
            C.local.gravar(CHAVE_AJUDA_VISTA, Array.from(est.ajudaVista).slice(-500));
            atualizarEstados();
          },
        }),
      ]));
    }

    // Comandos
    var podeEnviar = est.op.status === 'ativa' && !d.removido && !eu;
    $('ficha-comandos').querySelectorAll('button').forEach(function (b) { b.disabled = !podeEnviar; });
    $('ficha-cmd-rapidos').hidden = eu || !podeEnviar;
    var aviso = $('ficha-cmd-aviso');
    aviso.hidden = !eu && podeEnviar && (e.cod === 'conectado' || e.cod === 'instavel' || e.cod === 'parado');
    aviso.textContent = eu
      ? 'Esta é a sua ficha: sua localização vai automaticamente para os outros responsáveis.'
      : !podeEnviar ? 'Envio indisponível: ' + (d.removido ? 'participante removido.' : 'operação encerrada.')
      : ehResp ? 'Painel dele fechado: a mensagem chega quando ele abrir a operação.'
      : 'Sem conexão: a mensagem chega quando o celular reconectar.';
    $('ficha-msgs-titulo').textContent = eu ? 'Mensagens recebidas' : 'Mensagens';
    renderizarConversa(p);
    var formResp = $('form-resposta');
    formResp.hidden = eu || !podeEnviar;
    $('resposta-texto').placeholder = 'Mensagem para ' + d.nome + '…';

    // Fotos registradas por este participante
    renderizarFotosFicha(p);
    // Grupos deste participante (papel, adicionar, remover)
    renderizarGruposFicha(p);

    // Histórico de posições (últimos 50)
    $('ficha-qtd-pontos').textContent = String(p.pontos.length);
    var linhasHist = p.pontos.slice(-50).reverse().map(function (pt) {
      return '<tr><td class="num">' + C.hora(pt.t) + '</td><td class="mono">' + C.coord(pt.lat) + '</td><td class="mono">' +
        C.coord(pt.lng) + '</td><td class="num">' + C.esc(C.precisao(pt.prec)) + '</td><td class="num">' + textoAtraso(pt) + '</td></tr>';
    }).join('');
    $('ficha-hist').innerHTML = linhasHist || '<tr><td colspan="5" class="muted">Sem posições registradas.</td></tr>';

    $('ficha-remover').hidden = d.removido || est.op.status !== 'ativa' || ehResp;
    var infoGps = $('ficha-falhas-gps');
    if (infoGps) { var rg = resumoFalhasGps(p); infoGps.hidden = !rg; infoGps.textContent = rg ? '⚠ ' + rg + ' O mapa não mostra essas falhas.' : ''; }
    var botFora = $('ficha-fora-mapa'), infoFora = $('ficha-fora-mapa-info');
    $('ficha-fora-mapa-caixa').hidden = !podeAlterar() || (!foraDoMapa(p) && !posicaoAtual(p));
    botFora.textContent = foraDoMapa(p) ? '◉ Mostrar no mapa' : '⊘ Tirar do mapa';
    var botForaMenu = $('ficha-fora-mapa-menu');
    botForaMenu.hidden = $('ficha-fora-mapa-caixa').hidden;
    botForaMenu.textContent = botFora.textContent;
    infoFora.hidden = !foraDoMapa(p);
    infoFora.textContent = foraDoMapa(p) ? 'Fora do mapa' + (d.fora_do_mapa_em ? ' desde ' + C.hora(d.fora_do_mapa_em, false) : '') + (d.fora_do_mapa_por_nome ? ' por ' + d.fora_do_mapa_por_nome : '') +
      '. A localização e a trilha não aparecem no mapa nem no link público; nada foi apagado. Se a pessoa entrar de novo na operação, volta ao mapa.' : '';
    atualizarSituacaoFicha(p);
  }

  function podeReincluirP(p) {
    return Boolean(p.dados.removido && est.op && est.op.status === 'ativa' && tipoDe(p.dados) !== 'responsavel');
  }

  // Bloco no topo da ficha: fora da operação (com o botão Reincluir) ou reincluído aguardando o celular.
  function atualizarSituacaoFicha(p) {
    var d = p.dados;
    var caixa = $('ficha-situacao');
    var assinatura = [d.removido, d.liberado_em, d.removido_em, d.reincluido_em, d.rastreando, aguardandoRetorno(p), est.op.status].join('|');
    if (caixa._assinatura === assinatura) return;
    caixa._assinatura = assinatura;
    caixa.innerHTML = '';
    caixa.className = 'ficha-bloco ficha-situacao';
    if (d.removido) {
      caixa.classList.add('fora');
      caixa.appendChild(UI.el('p', null, [UI.el('strong', { texto: estadoDe(p).rot + '.' }),
        ' O cadastro, a trilha e as mensagens continuam guardados.']));
      if (podeReincluirP(p)) {
        caixa.appendChild(UI.el('button', { classe: 'btn btn-ok', type: 'button', id: 'ficha-reincluir', texto: 'Reincluir na operação',
          onclick: function () { reincluirParticipante(p.id); } }));
      }
      caixa.hidden = false;
    } else if (aguardandoRetorno(p)) {
      caixa.classList.add('aguardando');
      caixa.appendChild(UI.el('p', null, [UI.el('strong', { texto: 'Reincluído às ' + C.hora(d.reincluido_em, false) + (d.reincluido_por_nome ? ' por ' + d.reincluido_por_nome : '') + '.' }),
        ' Aguardando o celular voltar: a página dele mostra "Os bombeiros chamaram você de volta". Se ele fechou a página, deve abrir o mesmo link no mesmo celular.']));
      caixa.hidden = false;
    } else {
      caixa.hidden = true;
    }
  }

  async function reincluirParticipante(id) {
    var p = est.participantes.get(id);
    if (!p || !podeReincluirP(p)) return;
    var r = await UI.confirmar({
      titulo: 'Reincluir ' + p.dados.nome + ' na operação?',
      texto: 'Ele volta para a lista de participantes com o mesmo cadastro e a mesma trilha (nada é duplicado). ' +
        'O celular dele mostra o aviso para voltar à busca e, com um toque, volta a enviar a localização e a receber mensagens.',
      ok: 'Reincluir',
    });
    if (!r) return;
    try {
      var row = await C.rpc('reincluir_participante', { p_participante: id });
      if (row) upsertParticipante(row);
      renderizarLista();
      atualizarMarcador(p);
      if (est.selecionado === id) atualizarFicha();
      UI.aviso(p.dados.nome + ' foi reincluído. Aguardando o celular dele voltar.', 'ok', 7000);
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  // Atraso entre a captura pelo GPS e a chegada ao servidor (diagnóstico de campo).
  function textoAtraso(pt) {
    if (!pt.rec || !pt.t) return '—';
    var s = Math.max(0, Math.round((pt.rec - pt.t) / 1000));
    return s < 60 ? s + ' s' : Math.round(s / 60) + ' min';
  }

  /* ------------------------------------------------------------------ */
  /* Mensagens                                                            */
  /* ------------------------------------------------------------------ */
  async function enviarComando(participanteId, tipo) {
    var p = est.participantes.get(participanteId);
    if (!p) return;
    var t = C.TIPOS_MENSAGEM[tipo];
    var e = estadoDe(p);
    var semConexao = !(e.cod === 'conectado' || e.cod === 'instavel' || e.cod === 'parado');
    var detalhe = UI.el('div', null, [
      UI.el('p', null, ['Destinatário: ', UI.el('strong', { texto: p.dados.nome }), ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')']),
      semConexao ? UI.el('p', { classe: 'nota', texto: 'O participante está sem conexão (' + e.rot + '). A mensagem ficará aguardando e só será entregue quando o celular dele reconectar.' }) : null,
    ]);
    var r = await UI.confirmar({
      titulo: (t.critico ? 'Confirmar envio: ' : 'Enviar: ') + t.rotulo,
      detalhe: detalhe,
      campo: {
        rotulo: tipo === 'PERSONALIZADA' ? 'Mensagem' : 'Texto da orientação (pode complementar)',
        valor: t.padrao,
        max: 500,
        obrigatorio: tipo === 'PERSONALIZADA',
      },
      ok: 'ENVIAR PARA ' + p.dados.nome.toUpperCase(),
      perigo: t.critico,
    });
    if (!r) return;
    try {
      var m = await C.rpc('enviar_mensagem', { p_participante: p.id, p_tipo: tipo, p_texto: r.texto });
      receberMensagem(m, true);
      UI.aviso('Mensagem enviada. Acompanhe a entrega na ficha.', 'ok');
    } catch (err) {
      UI.aviso(err.message, 'erro');
    }
  }

  function receberMensagem(m, silencioso) {
    var antiga = est.mensagens.get(m.id);
    est.mensagens.set(m.id, m);
    var p = est.participantes.get(m.participante_id);
    if (!silencioso && m.resposta === 'PRECISO_AJUDA' && (!antiga || antiga.resposta !== 'PRECISO_AJUDA') && !est.ajudaVista.has(m.id)) {
      UI.aviso('PEDIDO DE AJUDA: ' + (p ? p.dados.nome : 'participante') + sufixoFiltro(m.participante_id), 'erro', 15000);
      alarme();
    }
    if (!silencioso && est.meuPart && m.participante_id === est.meuPart && m.direcao !== 'entrada' && !antiga && !m.confirmada_em) {
      alarme();
      try { if (navigator.vibrate) navigator.vibrate([400, 150, 400]); } catch (e) { /* ignora */ }
    }
    if (m.direcao === 'entrada') {
      // Mensagem ou relato do participante para os responsáveis.
      if (antiga && antiga.lida_em == null && m.lida_em != null) est.lidasLocal.delete(m.id);
      if (!antiga && !silencioso && m.categoria === 'AJUDA' && !est.ajudaVista.has(m.id)) {
        UI.aviso('PEDIDO DE AJUDA: ' + nomeDoParticipante(m.participante_id, m.remetente_nome) + (m.lat != null ? ' (com localização)' : '') + sufixoFiltro(m.participante_id), 'erro', 15000);
        alarme();
      } else if (!antiga && !silencioso && !m.lida_em) {
        notificarEntrada(m);
      }
      atualizarRelato(m);
      agendarCentral();
      atualizarContadorMsgs();
      if (!antiga && est.selecionado === m.participante_id && !$('ficha').hidden) marcarLidasVisiveis();
    }
    if (p) {
      atualizarAparenciaMarcador(p);
      est.listaSuja = true;
      if (est.selecionado === p.id) atualizarFicha();
    }
    verificarMensagensParaMim();
    renderizarLista();
  }

  function prepararAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC && !est.audio) est.audio = new AC();
    } catch (e) { /* sem áudio */ }
  }

  function alarme() {
    var ac = est.audio;
    if (!ac) return;
    try {
      if (ac.state === 'suspended') ac.resume();
      var t = ac.currentTime;
      [0, 0.3, 0.6, 0.9].forEach(function (d, i) {
        var o = ac.createOscillator(), g = ac.createGain();
        o.type = 'square';
        o.frequency.value = i % 2 ? 660 : 990;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.3, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.25);
        o.connect(g); g.connect(ac.destination);
        o.start(t + d); o.stop(t + d + 0.28);
      });
    } catch (e) { /* ignora */ }
  }

  async function liberarSaida(id) {
    var p = est.participantes.get(id);
    if (!p) return;
    var r = await UI.confirmar({
      titulo: 'Liberar a saída de ' + p.dados.nome + '?',
      texto: 'O celular dele para de enviar a localização e mostra "Saída liberada". A trilha já registrada continua guardada.',
      ok: 'Liberar saída',
    });
    if (!r) return;
    try {
      await C.rpc('liberar_participante', { p_participante: id });
      p.dados.liberado_em = new Date().toISOString();
      p.dados.removido = true;
      p.dados.rastreando = false;
      atualizarMarcador(p);
      atualizarFicha();
      renderizarLista();
      UI.aviso('Saída de ' + p.dados.nome + ' liberada.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  async function recusarSaida(id) {
    var p = est.participantes.get(id);
    if (!p) return;
    var r = await UI.confirmar({
      titulo: 'Pedir para ' + p.dados.nome + ' continuar?',
      texto: 'O pedido de encerramento é cancelado e ele recebe a mensagem abaixo no celular.',
      campo: { rotulo: 'Mensagem', valor: 'Permaneça na operação até nova orientação. Seu rastreamento continua ativo.', max: 500, obrigatorio: true },
      ok: 'Enviar e manter rastreamento',
    });
    if (!r) return;
    try {
      await C.rpc('recusar_saida', { p_participante: id });
      var m = await C.rpc('enviar_mensagem', { p_participante: id, p_tipo: 'PERSONALIZADA', p_texto: r.texto });
      p.dados.saida_solicitada_em = null;
      p.dados.saida_motivo = null;
      receberMensagem(m, true);
      atualizarAparenciaMarcador(p);
      atualizarFicha();
      renderizarLista();
      UI.aviso('Pedido recusado e mensagem enviada.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  // Tirar a localização de uma pessoa do mapa (ou mostrar de novo): quem entrou de longe só para acompanhar ou testar.
  async function alternarForaDoMapa() {
    var p = est.participantes.get(est.selecionado);
    if (!p || !podeAlterar()) return;
    var tirar = !foraDoMapa(p);
    if (tirar) {
      var r = await UI.confirmar({
        titulo: 'Tirar ' + nomeExibido(p) + ' do mapa?',
        texto: 'A localização e a trilha dela somem do mapa, do link público e do mapa dos colegas. Nada é apagado: as posições continuam guardadas e você pode mostrar de novo pela ficha. Se a pessoa entrar de novo na operação, volta ao mapa.',
        ok: 'Tirar do mapa',
      });
      if (!r) return;
    }
    try {
      var row = await C.rpc('tirar_do_mapa', { p_participante: p.id, p_fora: tirar });
      p.dados.fora_do_mapa_em = (row && row.fora_do_mapa_em) || null;
      p.dados.fora_do_mapa_por_nome = (row && row.fora_do_mapa_por_nome) || null;
      atualizarMarcador(p);
      desenharTrilha(p);
      est.rotulos.agendar();
      atualizarFicha();
      renderizarLista();
      UI.aviso(tirar ? 'Localização de ' + nomeExibido(p) + ' tirada do mapa.' : nomeExibido(p) + ' de volta ao mapa.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'funcao_ausente' ? 'Para tirar pessoas do mapa, o banco precisa da migração 084_tirar_do_mapa.sql.' : e.message, 'erro', 8000);
    }
  }

  async function removerParticipante() {
    var p = est.participantes.get(est.selecionado);
    if (!p) return;
    var r = await UI.confirmar({
      titulo: 'Remover ' + p.dados.nome + '?',
      texto: 'O participante deixa de enviar a localização e de receber mensagens. O cadastro e a trilha já registrada continuam guardados, e você pode reincluí-lo depois pela lista "Fora da operação".',
      ok: 'Remover',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('remover_participante', { p_participante: p.id });
      p.dados.removido = true;
      p.dados.rastreando = false;
      p.dados.removido_em = p.dados.removido_em || new Date().toISOString();
      est.destinos.delete(p.id);
      atualizarMarcador(p);
      atualizarFicha();
      renderizarLista();
      UI.aviso('Participante removido.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Encerramento                                                         */
  /* ------------------------------------------------------------------ */
  // Antes de encerrar ou apagar: se ainda não há relatório, oferece gerar agora
  // (depois da retenção ele sai sem pessoas, trilhas e fotos).
  // Devolve true para seguir com a ação, false se o responsável foi gerar o relatório.
  async function oferecerRelatorio(op, acao, aposRelatorio) {
    if (!window.Relatorio) return true;
    var n = await window.Relatorio.quantosRelatorios(op.id);
    if (n !== 0) return true;
    var r = await UI.confirmar({
      titulo: 'Gerar o relatório final antes?',
      texto: 'Esta operação ainda não tem relatório final. ' + acao +
        ' Depois disso o relatório sai só com o cadastro, o diário e o resultado (sem pessoas, trilhas e fotos).',
      ok: 'Gerar relatório agora',
      cancelar: 'Continuar sem relatório',
    });
    if (!r) return true;
    window.Relatorio.abrirRelatorio(op, {
      aviso: 'Gere o relatório e depois feche esta janela para continuar.',
      textoFechar: 'Fechar e continuar',
      aoFechar: function () { setTimeout(aposRelatorio, 50); },
    });
    return false;
  }

  async function encerrarOperacao(jaOfereceu) {
    var op = est.op;
    if (!op || op.status !== 'ativa') return;
    if (jaOfereceu !== true && !(await oferecerRelatorio(op, 'Depois de encerrar o painel fica só para consulta.', function () { encerrarOperacao(true); }))) return;
    abrirEncerramento();
  }

  /* ---------- Retomar uma operação encerrada (migração 082) ---------- */
  // Volta a operação para "ativa": painel, participantes, setores e registros voltam a aceitar alterações. O motivo fica
  // no diário. Arquivada ou com os dados apagados pela regra antiga não volta (o servidor recusa; aqui o botão nem aparece).
  function podeRetomar(op) {
    return Boolean(op && op.status === 'encerrada' && !op.arquivada_em && !op.dados_apagados_em && !est.publico && est.responsavel);
  }
  async function retomarOperacao(op) {
    if (!podeRetomar(op)) return;
    var r = await UI.confirmar({
      titulo: 'Retomar a operação ' + op.codigo + '?',
      texto: 'A operação volta a ficar ativa: o painel, os setores e os registros voltam a aceitar alterações e os participantes podem voltar pelo mesmo link ou pelo código. O desfecho registrado continua (dá para trocar ao encerrar de novo). O motivo fica no diário.',
      campo: { rotulo: 'Motivo da retomada', valor: '', max: 500, obrigatorio: true },
      ok: 'Retomar operação',
    });
    if (!r) return;
    if (r.texto.replace(/\s+/g, ' ').trim().length < 3) { UI.aviso('Escreva o motivo da retomada (pelo menos 3 letras).', 'erro', 6000); return; }
    try {
      var atual = await C.rpc('reabrir_operacao', { p_operacao: op.id, p_motivo: r.texto });
      UI.aviso('Operação ' + op.codigo + ' retomada. Avise os participantes para voltarem pelo link ou pelo código.', 'ok', 9000);
      if (est.op && est.op.id === op.id) { abrirPainel(op.id); return; }   // painel aberto nela: recarrega já ativa
      Object.assign(op, atual || { status: 'ativa' });
      if (location.hash === '#op=' + op.id) abrirPainel(op.id); else abrirOperacao(op);
    } catch (e) {
      UI.aviso(e.codigo === 'funcao_ausente' ? 'Para retomar operações, o banco precisa da migração 082_reabrir_operacao.sql.' : e.message, 'erro', 9000);
    }
  }

  // "Encerrar operação" no menu da lista: abre o painel e segue o mesmo fluxo do botão Encerrar
  // (relatório, resultado da busca e confirmação). O servidor confere se quem pede pode encerrar.
  function encerrarPelaLista(op) {
    if (location.hash === '#op=' + op.id && est.op && est.op.id === op.id) { encerrarOperacao(); return; }
    est.encerrarAoAbrir = op.id;
    abrirOperacao(op);
  }

  // Encerrar com o resultado da busca. "Vítima localizada" abre o mesmo formulário do botão
  // "Vítima encontrada" (ficha, condição, estado, quem encontrou e local); o resultado vai para a
  // operação (o mesmo do relatório final) e só então a operação é encerrada.
  function abrirEncerramento(pre) {
    var op = est.op;
    if (!op || op.status !== 'ativa') return;
    pre = pre || {};
    var regs = Array.from(est.vitimasLoc.values()).sort(function (a, b) { return String(a.registrado_em).localeCompare(String(b.registrado_em)); });
    var ultimo = regs[regs.length - 1] || null;
    var OPCOES = [
      ['localizada', 'Vítima localizada', ultimo
        ? 'já registrada' + (regs.length > 1 ? ' (' + regs.length + ' registros)' : '') + ': ' + CONDICAO_VITIMA[ultimo.condicao].toLowerCase() + (ultimo.local_descricao ? ' · ' + ultimo.local_descricao : '')
        : 'em seguida: ficha, condição e local'],
      ['nao_localizada', 'Vítima não localizada', ''],
      ['outro', 'Outro desfecho', 'descreva abaixo'],
      ['sem', 'Sem informar agora', 'dá para informar no relatório'],
    ];
    var inicial = pre.escolha || (op.resultado === 'nao_localizada' ? 'nao_localizada' : op.resultado === 'outro' ? 'outro' : ultimo || /^localizada/.test(op.resultado || '') ? 'localizada' : null);
    var opcoes = UI.el('div', { classe: 'opcoes-resultado', role: 'radiogroup', 'aria-label': 'Resultado da busca' }, OPCOES.map(function (o) {
      return UI.el('label', { classe: 'opcao-resultado', 'data-resultado': o[0] }, [
        UI.el('input', { type: 'radio', name: 'enc-resultado', value: o[0], checked: inicial === o[0] ? true : null }),
        UI.el('span', null, [UI.el('strong', { texto: o[1] }), o[2] ? UI.el('small', { classe: 'muted', texto: o[2] }) : null]),
      ]);
    }));
    var outraVitima = UI.el('input', { type: 'checkbox', id: 'enc-outra-vitima' });
    var blocoOutra = ultimo ? UI.el('label', { classe: 'linha-opcao enc-outra' }, [outraVitima, ' Registrar outra vítima encontrada agora']) : null;
    var texto = UI.el('textarea', { classe: 'campo', id: 'enc-texto', rows: '3', maxlength: '4000', placeholder: 'Resumo do desfecho: onde, quando e em que condições; encaminhamentos.' });
    texto.value = pre.texto != null ? pre.texto : op.resultado_texto || '';
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-primario', type: 'submit', id: 'enc-confirmar', texto: 'Encerrar operação' });
    function escolha() { return (form.querySelector('input[name="enc-resultado"]:checked') || {}).value || null; }
    function atualizar() {
      var e = escolha();
      if (blocoOutra) blocoOutra.hidden = e !== 'localizada';
      var registrar = e === 'localizada' && (!ultimo || outraVitima.checked);
      btn.textContent = registrar ? 'Registrar a vítima…' : 'Encerrar operação';
      texto.parentNode.hidden = e === 'sem';
    }
    var form = UI.el('form', { classe: 'form-encerrar form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Encerrar operação' },
        [UI.dica('Os celulares param de enviar localização e os links deixam de funcionar. Nada é apagado: o painel fica só para consulta. O desfecho aparece no relatório.')]),
      UI.secao('Resultado da busca', [opcoes, blocoOutra]),
      UI.campo('Desfecho', texto, { para: 'enc-texto', largo: true }),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    opcoes.addEventListener('change', atualizar);
    outraVitima.addEventListener('change', atualizar);
    atualizar();
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var e = escolha(), t = texto.value.trim();
      if (!e) { erro.textContent = 'Escolha o resultado da busca (ou "Encerrar sem informar o resultado").'; erro.hidden = false; return; }
      if (e === 'outro' && !t) { erro.textContent = 'Descreva o desfecho.'; erro.hidden = false; texto.focus(); return; }
      if (e === 'localizada' && (!ultimo || outraVitima.checked)) {
        // o mesmo formulário do botão "Vítima encontrada"; ao registrar, segue o encerramento
        fechar();
        abrirRegistroVitima({
          aoRegistrar: function (r, condicao) { concluirEncerramento(condicao === 'obito' ? 'localizada_obito' : 'localizada_viva', t); },
          aoVoltar: function () { abrirEncerramento({ escolha: e, texto: texto.value }); },
        });
        return;
      }
      fechar();
      var res = e === 'localizada' ? (ultimo.condicao === 'obito' ? 'localizada_obito' : 'localizada_viva') : e === 'sem' ? null : e;
      concluirEncerramento(res, t);
    });
  }

  async function concluirEncerramento(resultado, texto) {
    var op = est.op;
    if (!op || op.status !== 'ativa') return;
    try {
      if (resultado) Object.assign(est.op, await C.rpc('definir_resultado', { p_operacao: op.id, p_resultado: resultado, p_texto: texto || '' }));
    } catch (e) {
      UI.aviso('Resultado não registrado (' + e.message + '). A operação NÃO foi encerrada: tente de novo.', 'erro', 10000);
      return;
    }
    try {
      var atual = await C.rpc('encerrar_operacao', { p_operacao: op.id });
      est.op = Object.assign(est.op, atual);
      renderizarCabecalho();
      if (est.op.dados_apagados_em) {
        limparDadosDoMapa();
        var arq = await limparArquivosPendentes();
        if (arq.falhas) UI.aviso(textoFalhaArquivos(arq.falhas), 'erro', 12000);
      } else {
        atualizarEstados();
      }
      UI.aviso('Operação encerrada' + (resultado ? ' com o resultado registrado.' : '.'), 'ok', 7000);
    } catch (e) {
      UI.aviso((resultado ? 'O resultado foi registrado, mas a operação não foi encerrada: ' : '') + e.message, 'erro', 10000);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Convite: links e QR Code                                             */
  /* ------------------------------------------------------------------ */
  function linkPara(token) {
    var u = new URL('participante.html', location.href);
    u.search = '';
    u.hash = 't=' + token;
    return u.href;
  }

  function abrirConvite(abaInicial) {
    var op = est.op;
    if (!op || op.status !== 'ativa') return;
    var links = { civil: linkPara(op.token_civil), militar: linkPara(op.token_militar) };
    var atual = 'civil';

    var entrada = UI.el('input', { classe: 'campo', readonly: true, 'aria-label': 'Link de convite' });
    var qr = UI.el('div', { classe: 'qr', 'aria-label': 'QR Code do link' });
    var nota = UI.el('p', { classe: 'nota' });
    var abaCivil = UI.el('button', { classe: 'btn btn-ativo', type: 'button', texto: '● Link para CIVIS' });
    var abaMil = UI.el('button', { classe: 'btn', type: 'button', id: 'aba-convite-bombeiros', texto: '■ Link para BOMBEIROS' });
    var abaWhats = window.Convites ? UI.el('button', { classe: 'btn', type: 'button', id: 'aba-convite-whatsapp', texto: '☎ WhatsApp' }) : null;
    var abaEmail = window.Convites ? UI.el('button', { classe: 'btn', type: 'button', id: 'aba-convite-email', texto: '✉ E-mail' }) : null;
    var abaCodigo = window.Acesso && 'codigo_acesso' in op ? UI.el('button', { classe: 'btn', type: 'button', id: 'aba-convite-codigo', texto: '🔑 Código' }) : null;
    var caixaLink = UI.el('div', { classe: 'link-caixa' });
    var paineis = { whatsapp: abaWhats ? window.Convites.painel('whatsapp') : null, email: abaEmail ? window.Convites.painel('email') : null, codigo: abaCodigo ? window.Acesso.painelCodigo() : null };
    Object.keys(paineis).forEach(function (k) { if (paineis[k]) paineis[k].hidden = true; });

    function mostrar(tipo) {
      var convite = tipo === 'email' || tipo === 'whatsapp' || tipo === 'codigo';
      if (!convite) atual = tipo;
      if (!convite) entrada.value = links[tipo];
      abaCivil.className = 'btn' + (tipo === 'civil' ? ' btn-ativo' : '');
      abaMil.className = 'btn' + (tipo === 'militar' ? ' btn-ativo' : '');
      if (abaWhats) abaWhats.className = 'btn' + (tipo === 'whatsapp' ? ' btn-ativo' : '');
      if (abaEmail) abaEmail.className = 'btn' + (tipo === 'email' ? ' btn-ativo' : '');
      if (abaCodigo) abaCodigo.className = 'btn' + (tipo === 'codigo' ? ' btn-ativo' : '');
      caixaLink.hidden = qr.hidden = nota.hidden = convite;
      Object.keys(paineis).forEach(function (k) { if (paineis[k]) paineis[k].hidden = k !== tipo; });
      if (convite) return;
      nota.textContent = tipo === 'civil'
        ? 'Quem entrar por este link aparece como civil.'
        : 'Só para bombeiros: quem entrar por este link se identifica como militar.';
      if (window.qrcode) {
        try {
          var q = window.qrcode(0, 'M');
          q.addData(links[tipo]);
          q.make();
          qr.innerHTML = q.createSvgTag({ cellSize: 6, margin: 4, scalable: true, title: 'QR Code — link para ' + (tipo === 'civil' ? 'civis' : 'bombeiros') });
        } catch (e) { qr.textContent = 'Não foi possível gerar o QR Code.'; }
      } else {
        qr.textContent = 'QR Code indisponível (biblioteca não carregada).';
      }
    }

    async function copiar() {
      try {
        await navigator.clipboard.writeText(entrada.value);
        UI.aviso('Link copiado.', 'ok');
      } catch (e) {
        entrada.select();
        try { document.execCommand('copy'); UI.aviso('Link copiado.', 'ok'); } catch (e2) { UI.aviso('Copie o link manualmente.', 'erro'); }
      }
    }

    async function compartilhar() {
      try {
        await navigator.share({
          title: 'Operação ' + op.codigo,
          text: 'Operação de busca "' + op.codigo + '" — abra o link para compartilhar sua localização com a equipe:',
          url: entrada.value,
        });
      } catch (e) { /* cancelado */ }
    }

    abaCivil.addEventListener('click', function () { mostrar('civil'); });
    abaMil.addEventListener('click', function () { mostrar('militar'); });
    if (abaEmail) abaEmail.addEventListener('click', function () { mostrar('email'); });
    if (abaWhats) abaWhats.addEventListener('click', function () { mostrar('whatsapp'); });
    if (abaCodigo) abaCodigo.addEventListener('click', function () { mostrar('codigo'); });

    var botoes = [UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Copiar', onclick: copiar })];
    if (navigator.share) botoes.push(UI.el('button', { classe: 'btn', type: 'button', texto: 'Compartilhar', onclick: compartilhar }));
    [entrada].concat(botoes).forEach(function (n) { caixaLink.appendChild(n); });

    var fechar = UI.abrirModal(UI.el('div', { classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Convidar' }, [UI.dica('Os links de civis e de bombeiros não dão acesso ao painel: só servem para entrar na operação como participante. Responsável convidado entra pelo painel, com a própria conta.')]),
      UI.el('div', { classe: 'abas' }, [abaCivil, abaMil, abaWhats, abaEmail, abaCodigo]),
      caixaLink,
      qr,
      nota,
      paineis.whatsapp,
      paineis.email,
      paineis.codigo,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]));
    mostrar(abaInicial === 'codigo' && abaCodigo ? 'codigo' : atual);
  }

  /* ------------------------------------------------------------------ */
  /* Mensagens e relatos recebidos dos participantes                      */
  /* ------------------------------------------------------------------ */
  function jaLida(m) {
    return Boolean(m.lida_em) || est.lidasLocal.has(m.id);
  }

  function naoLidas() {
    var lista = [];
    est.mensagens.forEach(function (m) { if (m.direcao === 'entrada' && !jaLida(m)) lista.push(m); });
    return lista;
  }

  function naoLidasDe(pid) {
    return naoLidas().filter(function (m) { return m.participante_id === pid; });
  }

  function nomeDoParticipante(pid, reserva) {
    var p = est.participantes.get(pid);
    return p ? nomeExibido(p) : (reserva || 'Participante');
  }

  function resumir(t, n) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  function atualizarContadorMsgs() {
    var n = est.op ? naoLidas().length : 0;
    var c = $('contador-msgs');
    if (c) {
      c.textContent = n > 99 ? '99+' : String(n);
      c.hidden = !n;
    }
    var b = $('btn-mensagens');
    if (b) {
      b.classList.toggle('tem-novas', n > 0);
      b.title = n ? n + ' mensagem(ns) ou relato(s) não lido(s)' : 'Mensagens, relatos e fotos dos participantes';
    }
    atualizarTitulo();
    atualizarBotaoReabrir();
  }

  // Aviso visual + sonoro de mensagem nova. Várias de uma vez (ex.: reconexão) viram um aviso só.
  function notificarEntrada(m) {
    est.filaNotif.push(m);
    clearTimeout(est.timerNotif);
    est.timerNotif = setTimeout(descarregarNotificacoes, 400);
  }

  function descarregarNotificacoes() {
    var fila = est.filaNotif.filter(function (m) { return !jaLida(m); });
    est.filaNotif = [];
    if (!fila.length || !est.op) return;
    var texto;
    if (fila.length === 1) {
      var m = fila[0];
      var cat = CATEGORIAS[m.categoria] || CATEGORIAS.MENSAGEM;
      var relato = m.categoria && m.categoria !== 'MENSAGEM';
      texto = (relato ? 'RELATO (' + cat.rotulo + ') de ' : 'Mensagem de ') + nomeDoParticipante(m.participante_id, m.remetente_nome) +
        ': ' + resumir(m.texto, 140);
    } else {
      texto = fila.length + ' novas mensagens/relatos dos participantes.';
    }
    avisoClicavel(texto + ' Toque para abrir.', function () {
      if (fila.length === 1) abrirConversa(fila[0].participante_id);
      else abrirCentral('msgs');
    });
    bipeMensagem();
    var b = $('btn-mensagens');
    b.classList.remove('pulsar');
    void b.offsetWidth;
    b.classList.add('pulsar');
  }

  function avisoClicavel(texto, acao) {
    var a = UI.aviso(texto, 'msg');
    if (!a) return;
    a.classList.add('clicavel');
    a.setAttribute('tabindex', '0');
    a.addEventListener('click', function () { if (a.parentNode) a.parentNode.removeChild(a); acao(); });
    // Enter no botão de fechar só fecha: não abre a conversa
    a.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target === a) { ev.preventDefault(); a.click(); } });
  }

  function bipeMensagem() {
    var ac = est.audio;
    if (!ac) return;
    try {
      if (ac.state === 'suspended') ac.resume();
      var t = ac.currentTime;
      [0, 0.18].forEach(function (d, i) {
        var o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine';
        o.frequency.value = i ? 1175 : 880;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16);
        o.connect(g); g.connect(ac.destination);
        o.start(t + d); o.stop(t + d + 0.18);
      });
    } catch (e) { /* ignora */ }
  }

  // Marca como lidas as mensagens que estão sendo vistas (central aberta ou
  // conversa do participante aberta na ficha). O participante vê "Lida por …".
  function marcarLidasVisiveis() {
    if (!est.op || document.visibilityState === 'hidden') return;
    var centralAberta = !$('central').hidden && est.centralAba === 'msgs';
    var fichaDe = !$('ficha').hidden ? est.selecionado : null;
    if (!centralAberta && !fichaDe) return;
    var ids = [];
    naoLidas().forEach(function (m) {
      if ((centralAberta || m.participante_id === fichaDe) && !est.marcandoLidas.has(m.id)) ids.push(m.id);
    });
    if (centralAberta) ids.forEach(function (id) { est.destaqueNovas.add(id); });
    marcarLidas(ids);
  }

  function marcarLidas(ids) {
    ids = ids.filter(function (id) { return !est.marcandoLidas.has(id); });
    if (!ids.length) return;
    ids.forEach(function (id) { est.lidasLocal.add(id); est.marcandoLidas.add(id); });
    atualizarContadorMsgs();
    est.listaSuja = true;
    renderizarLista();
    est.participantes.forEach(atualizarAparenciaMarcador);
    C.rpc('marcar_lidas', { p_ids: ids }).then(function () {
      var agora = new Date().toISOString();
      ids.forEach(function (id) {
        var m = est.mensagens.get(id);
        if (m && !m.lida_em) { m.lida_em = agora; m.lida_por_nome = est.responsavel ? est.responsavel.nome : null; }
      });
      agendarCentral();
      if (est.selecionado) atualizarFicha();
    }).catch(function () {
      // sem conexão: volta a contar como não lida e tenta de novo depois
      ids.forEach(function (id) { est.lidasLocal.delete(id); });
      atualizarContadorMsgs();
    }).then(function () {
      ids.forEach(function (id) { est.marcandoLidas.delete(id); });
    });
  }

  /* ---------- Relatos com localização no mapa ------------------------ */
  function iconeRelato(m) {
    var cat = CATEGORIAS[m.categoria] || CATEGORIAS.MENSAGEM;
    return L.divIcon({
      className: 'mk-relato-wrap',
      html: '<div class="mk-relato cat-' + C.esc(m.categoria || 'MENSAGEM') + '"><span>' + C.esc(cat.letra) + '</span></div>',
      iconSize: [30, 30],
      iconAnchor: [15, 30],
    });
  }

  function atualizarRelato(m) {
    if (!est.camadaPontos) return;
    // No mapa só os relatos e pedidos de ajuda; mensagens comuns ficam na conversa
    // (com "Ver no mapa" quando têm localização), para não poluir o mapa.
    var tem = m.direcao === 'entrada' && m.lat != null && m.lng != null && m.categoria && m.categoria !== 'MENSAGEM';
    var mk = est.relatosMarc.get(m.id);
    if (!tem) {
      if (mk) { mostrarPonto(mk, false); est.relatosMarc.delete(m.id); }
      return;
    }
    if (mk) return;
    var cat = CATEGORIAS[m.categoria] || CATEGORIAS.MENSAGEM;
    mk = L.marker([m.lat, m.lng], {
      icon: iconeRelato(m),
      keyboard: true,
      title: cat.rotulo + ' — ' + nomeDoParticipante(m.participante_id, m.remetente_nome) + ' às ' + C.hora(m.criada_em, false),
      alt: cat.rotulo,
      pane: 'pontos',        // participantes ficam por cima
      tipoPonto: 'relato',
      donoId: m.participante_id || null,
      quando: C.paraMs(m.criada_em),
      critico: m.categoria === 'AJUDA',
      vitima: m.categoria === 'VITIMA',   // vítima localizada: agrupa como os demais, mas o grupo mostra a marca de vítima
    });
    ligarCliquesMapa(mk, {
      info: function () {
        if (m.categoria === 'VITIMA') return infoVitimaLocalizada(m, mk);
        return { latlng: mk.getLatLng(), titulo: cat.rotulo, sub: nomeDoParticipante(m.participante_id, m.remetente_nome) + ' · ' + C.hora(m.criada_em, false),
          texto: resumoTexto(m.texto, 90), criado: criadoEm({ criado_em: m.criada_em }, 'Enviado'), deslocY: -10 };
      },
      detalhes: function () { abrirRelato(m.id); },
    });
    est.relatosMarc.set(m.id, mk);
    mostrarPonto(mk, pontoVisivelPorPref(mk, 'relatos'));
  }

  function destacarNoMapa(grupo, mk, lat, lng) {
    if (!est.mapa) return;
    if (telaPequena()) { fecharCentral(); if (!$('ficha').hidden) fecharFicha(); }
    UI.fecharModal();
    function piscar() {
      var el = mk && mk.getElement && mk.getElement();
      if (!el) return;
      el.classList.add('destaque');
      setTimeout(function () { el.classList.remove('destaque'); }, 3500);
    }
    if (mk && grupo && grupo.zoomToShowLayer && est.mapa.hasLayer(grupo)) {
      grupo.zoomToShowLayer(mk, function () { est.mapa.panTo([lat, lng]); setTimeout(piscar, 300); });
    } else {
      est.mapa.setView([lat, lng], Math.max(est.mapa.getZoom(), 17));
      setTimeout(piscar, 300);
    }
  }

  function verRelatoNoMapa(m) {
    if (m.lat == null) return;
    if (!est.prefsMapa.relatos) definirPrefMapa('relatos', true);
    var mkR = est.relatosMarc.get(m.id);
    destacarNoMapa(mkR && camadaDoPonto(mkR), mkR, m.lat, m.lng);
  }

  // Balão do marcador da vítima localizada: o nome da vítima, a condição e o que se sabe do achado
  function infoVitimaLocalizada(m, mk) {
    var reg = registroDaMensagem(m);
    if (!reg) return { latlng: mk.getLatLng(), titulo: 'Vítima localizada', sub: C.hora(m.criada_em, false), texto: 'Carregando os detalhes…', deslocY: -10 };
    var f = reg.vitima_id ? est.fichas.get(reg.vitima_id) : null;
    var enc = quemEncontrou(reg);
    var linhas = [
      'Condição: ' + CONDICAO_VITIMA[reg.condicao],
      enc ? 'Encontrada por ' + nomeExibido(enc) : reg.encontrada_por_texto ? 'Encontrada por ' + reg.encontrada_por_texto : 'Registrada por ' + reg.registrado_por_nome,
      reg.local_descricao ? 'Local: ' + resumoTexto(reg.local_descricao, 70) : null,
      f && f.cadastro_rapido ? 'Cadastro rápido: falta completar a ficha' : null,
    ].filter(Boolean);
    return { latlng: mk.getLatLng(), titulo: f ? textoFicha(f) : 'Vítima localizada', sub: 'Localizada às ' + C.hora(reg.posicao_em || reg.registrado_em, false), texto: linhas.join('\n'), deslocY: -10, botao: 'O que aconteceu ›' };
  }

  // Tudo sobre a vítima localizada: quem é, a condição, quem encontrou, onde, e quem estava perto
  function abrirVitimaLocalizada(m) {
    var reg = registroDaMensagem(m);
    var f = reg && reg.vitima_id ? est.fichas.get(reg.vitima_id) : null;
    var enc = reg ? quemEncontrou(reg) : null;
    var op = est.op;
    var dl = UI.el('dl', { classe: 'kv-grade vit-loc-dados' });
    function kv(rot, valor, largo) {
      dl.appendChild(UI.el('div', { classe: 'kv' + (largo ? ' kv-largo' : '') }, [UI.el('dt', { texto: rot }), UI.el('dd', { classe: valor ? null : 'kv-vazio' }, [valor || 'não informado'])]));
    }
    var corpo = [UI.el('h2', { id: 'modal-titulo', texto: f ? f.nome : 'Vítima localizada' })];
    if (!reg) {
      corpo.push(UI.el('p', { classe: 'muted', texto: est.semVitimaLoc ? 'Detalhes indisponíveis: falta a migração 011 no Supabase.' : 'Carregando os detalhes…' }));
    } else {
      corpo.push(UI.el('div', { classe: 'acoes-linha vit-loc-selos' }, [
        seloCondicaoReg(reg),
        f && f.cadastro_rapido ? UI.el('span', { classe: 'selo selo-alerta', texto: 'Cadastro rápido: completar' }) : null,
        !f ? UI.el('span', { classe: 'selo selo-neutro', texto: 'Sem ficha' }) : null,
      ]));
      var pos = reg.lat != null ? { lat: reg.lat, lng: reg.lng } : null;
      var quando = reg.posicao_em || reg.registrado_em;
      var setor = pos ? setorDoPonto(pos.lat, pos.lng) : null;
      var ulv = pos && op.local_lat != null ? C.distancia(op.local_lat, op.local_lng, pos.lat, pos.lng) : null;
      var inicio = op.acionado_em ? C.paraMs(op.acionado_em) : null;
      kv('Vítima', f ? textoFicha(f) : '');
      kv('Localizada', C.hora(quando) + ' (' + C.idade(quando) + ')');
      kv('Encontrada por', enc ? nomeExibido(enc) + ' (' + TIPOS[tipoDe(enc.dados)].rotulo.toLowerCase() + ')' : reg.encontrada_por_texto || '');
      kv('Registrada por', reg.registrado_por_nome.replace(/\s*\(encontrada por [^)]*\)\s*$/, '') + ' às ' + C.hora(reg.registrado_em, false));
      kv('Local', reg.local_descricao || '', true);
      kv('Coordenadas', pos ? C.coord(pos.lat) + ', ' + C.coord(pos.lng) + ' (' + C.precisao(reg.precisao) + ')' : '', true);
      kv('Setor', pos ? (setor ? setor.nome : 'fora dos setores desenhados') : '');
      kv('Do último local visto', ulv != null ? formatarComprimento(ulv) : '');
      kv('Depois do início', inicio && C.paraMs(quando) >= inicio ? textoMin(Math.round((C.paraMs(quando) - inicio) / 60000)) : '');
      kv('Estado e encaminhamento', reg.observacoes || '', true);
      // Participantes: quem estava perto na última posição conhecida
      if (pos) {
        var perto = [];
        est.participantes.forEach(function (p) {
          if (p.dados.removido || (enc && p.id === enc.id) || tipoDe(p.dados) === 'responsavel') return;
          var pp = posicaoAtual(p);
          if (!pp) return;
          var d = C.distancia(pos.lat, pos.lng, pp.lat, pp.lng);
          if (d <= 300) perto.push({ p: p, d: d, pp: pp });
        });
        perto.sort(function (a, b) { return a.d - b.d; });
        var lista = perto.length ? UI.el('ul', { classe: 'lista-perto' }, perto.map(function (x) {
          var gr = gruposDe(x.p.id).map(function (g) { return g.nome; }).join(', ');
          return UI.el('li', null, [
            UI.el('strong', { texto: nomeExibido(x.p) }),
            UI.el('small', { classe: 'muted', texto: TIPOS[tipoDe(x.p.dados)].rotulo + (gr ? ' · ' + gr : '') + ' · a ' + formatarComprimento(x.d) + ' · posição ' + C.idade(x.pp.t) }),
            UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ficha', onclick: function () { fechar(); selecionar(x.p.id); } }),
          ]);
        })) : UI.el('p', { classe: 'muted', texto: 'Ninguém com posição conhecida a menos de 300 m.' });
        corpo.push(dl, UI.secao('Participantes', [
          enc ? UI.el('p', null, [UI.el('strong', { texto: nomeExibido(enc) }), ' encontrou a vítima ', UI.el('button', { classe: 'btn btn-pequeno btn-link', type: 'button', texto: 'ver ficha', onclick: function () { fechar(); selecionar(enc.id); } })]) : null,
          UI.el('p', { classe: 'muted', texto: 'Perto do local (até 300 m, pela última posição):' }),
          lista,
        ]));
      } else {
        corpo.push(dl);
      }
    }
    var fechar = UI.abrirModal(UI.el('div', { classe: 'visor-vitima-loc' }, corpo.concat([
      compactarAcoes(UI.rodape([
        f && window.Cadastro ? UI.el('button', { classe: 'btn' + (f.cadastro_rapido ? ' btn-primario' : ''), type: 'button', id: 'vitloc-ficha', texto: f.cadastro_rapido ? 'Completar a ficha' : 'Abrir a ficha', onclick: function () {
          fechar();
          window.Cadastro.abrirFichaPorId(op, f.id, { editavel: podeAlterar(), limparArquivos: limparArquivosPendentes, aoMudar: carregarFichas });
        } }) : null,
        m.lat != null ? UI.el('button', { classe: 'btn', type: 'button', texto: 'Ver no mapa', onclick: function () { fechar(); verRelatoNoMapa(m); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ])),
    ])));
  }

  function abrirRelato(id) {
    var m = est.mensagens.get(id);
    if (!m) return;
    if (m.categoria === 'VITIMA') { marcarLidas([m.id]); abrirVitimaLocalizada(m); return; }
    var p = est.participantes.get(m.participante_id);
    var cat = CATEGORIAS[m.categoria] || CATEGORIAS.MENSAGEM;
    marcarLidas([m.id]);
    var RR = window.RelatosRevisao;
    var revisavel = Boolean(RR && RR.disponivel() && RR.ehRelato(m));
    var dl = UI.el('dl', { classe: 'dados' });
    function linha(rot, valor) { dl.appendChild(UI.el('dt', { texto: rot })); dl.appendChild(UI.el('dd', null, [valor])); }
    linha('Enviado por', nomeDoParticipante(m.participante_id, m.remetente_nome) + (p ? ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')' : ''));
    if (!revisavel) linha('Horário', C.hora(m.criada_em) + ' (' + C.idade(m.criada_em) + ')');
    linha('Latitude', C.coord(m.lat));
    linha('Longitude', C.coord(m.lng));
    linha('Precisão', C.precisao(m.precisao));
    if (m.posicao_em) linha('Posição GPS obtida às', C.hora(m.posicao_em));
    linha('Leitura', m.lida_em ? 'Lida por ' + (m.lida_por_nome || 'responsável') + ' às ' + C.hora(m.lida_em, false) : 'Lida agora por você');
    var ultRev = revisavel ? RR.ultima(m.id) : null;
    var fechar = UI.abrirModal(UI.el('div', { classe: 'visor-relato' }, [
      UI.el('h2', { id: 'modal-titulo', texto: m.categoria && m.categoria !== 'MENSAGEM' ? 'Relato: ' + cat.rotulo : 'Mensagem com localização' }),
      m.categoria === 'VITIMA' ? seloCondicao(m) : null,
      revisavel ? UI.el('div', { classe: 'acoes-linha' }, [RR.selo(m)]) : null,
      UI.el('p', { classe: 'relato-texto', texto: m.texto }),
      ultRev && ultRev.nota ? UI.el('p', { classe: 'revisao-nota', texto: ultRev.revisado_por_nome + ': ' + ultRev.nota }) : null,
      revisavel ? RR.horarios(m) : null,
      dl,
      revisavel ? RR.historico(m) : null,
      compactarAcoes(UI.rodape([
        revisavel && podeAlterar() ? UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'relato-revisar', texto: 'Revisar', onclick: function () { fechar(); RR.abrir(m, { aoSalvar: function () { abrirRelato(m.id); } }); } }) : null,
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Ver no mapa', onclick: function () { fechar(); verRelatoNoMapa(m); } }),
        p ? UI.el('button', { classe: 'btn' + (revisavel && podeAlterar() ? '' : ' btn-escuro'), type: 'button', texto: 'Abrir conversa', onclick: function () { abrirConversa(m.participante_id); } }) : null,
        podeAlterar() ? UI.el('button', { classe: 'btn', type: 'button', id: 'relato-ponto', texto: 'Registrar como ponto de interesse', onclick: function () { fechar(); pontoDoRelato(m); } }) : null,
        podeAlterar() ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'relato-excluir', texto: 'Excluir', onclick: function () { fechar(); excluirRelato(m); } }) : null,
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ])),
    ]));
  }

  // O responsável apaga o relato de um participante (e o ponto de interesse criado a partir dele, se houver).
  async function excluirRelato(m) {
    var comPonto = Array.from(est.pontosInt.values()).some(function (x) { return x.d.mensagem_id === m.id; });
    var r = await UI.confirmar({
      titulo: 'Excluir este relato?',
      texto: 'O relato some do painel de todos os responsáveis' + (comPonto ? ', junto com o ponto de interesse criado a partir dele' : '') + '. Não dá para desfazer.',
      ok: 'Excluir relato',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('excluir_relato', { p_id: m.id, p_com_ponto: true });
      removerMensagem(m.id);
      agendarAreas();
      UI.aviso('Relato excluído.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  // Tira a mensagem/relato da tela (apagado por mim ou por outro responsável).
  function removerMensagem(id) {
    var mk = est.relatosMarc.get(id);
    if (mk) { mostrarPonto(mk, false); est.relatosMarc.delete(id); }
    est.mensagens.delete(id);
    if (est.vitimasLoc && est.vitimasLoc.delete) est.vitimasLoc.delete(id);
    est.assinaturaConversa = '';
    est.listaSuja = true;
    agendarCentral();
    if (est.selecionado) atualizarFicha();
  }

  /* ---------- Conversa na ficha ------------------------------------ */
  function renderizarConversa(p) {
    var msgs = [];
    est.mensagens.forEach(function (m) { if (m.participante_id === p.id) msgs.push(m); });
    msgs.sort(function (a, b) { return C.paraMs(a.criada_em) - C.paraMs(b.criada_em); });
    var cod = estadoDe(p).cod;
    var assinatura = p.id + '|' + cod + '|' + msgs.map(function (m) {
      return m.id + ':' + (m.entregue_em || '') + (m.confirmada_em || '') + (m.resposta || '') + (jaLida(m) ? 'L' : '') + (m.lida_por_nome || '') +
        (est.vitimasLoc.has(m.id) ? 'V' : '');
    }).join(',');
    if (assinatura === est.assinaturaConversa) return;
    var primeira = est.assinaturaConversa.split('|')[0] !== p.id;
    est.assinaturaConversa = assinatura;
    var ul = $('ficha-msgs');
    var noFim = ul.scrollHeight - ul.scrollTop - ul.clientHeight < 40;
    ul.innerHTML = '';
    if (!msgs.length) ul.appendChild(UI.el('li', { classe: 'muted vazio', texto: 'Nenhuma mensagem.' }));
    msgs.forEach(function (m) {
      if (m.direcao === 'entrada') {
        var cat = CATEGORIAS[m.categoria] || CATEGORIAS.MENSAGEM;
        var relato = m.categoria && m.categoria !== 'MENSAGEM';
        ul.appendChild(UI.el('li', { classe: 'entrada' + (relato ? ' relato' : '') + (jaLida(m) ? '' : ' nao-lida') }, [
          UI.el('div', { classe: 'msg-topo' }, [
            UI.el('span', { texto: relato ? 'RELATO · ' + cat.rotulo : nomeDoParticipante(m.participante_id, m.remetente_nome) }),
            UI.el('span', { classe: 'muted num', texto: C.hora(m.criada_em) }),
          ]),
          m.categoria === 'VITIMA' ? seloCondicao(m) : null,
          UI.el('div', { classe: 'msg-texto', texto: m.texto }),
          UI.el('div', { classe: 'msg-estado' }, [
            m.lat != null
              ? UI.el('button', { classe: 'btn btn-pequeno btn-link', type: 'button', texto: 'Ver no mapa (' + C.precisao(m.precisao) + ')', onclick: function () { verRelatoNoMapa(m); } })
              : UI.el('span', { classe: 'muted', texto: 'Sem localização' }),
            UI.el('span', { classe: 'muted', texto: m.lida_em ? '· Lida por ' + (m.lida_por_nome || 'responsável') + ' às ' + C.hora(m.lida_em, false) : '· Nova' }),
          ]),
        ]));
        return;
      }
      var t = C.TIPOS_MENSAGEM[m.tipo] || C.TIPOS_MENSAGEM.PERSONALIZADA;
      var st = estadoMensagem(m, p);
      ul.appendChild(UI.el('li', { classe: 'saida' }, [
        UI.el('div', { classe: 'msg-topo' }, [UI.el('span', { texto: t.rotulo }), UI.el('span', { classe: 'muted num', texto: C.hora(m.criada_em) })]),
        UI.el('div', { classe: 'msg-texto', texto: m.texto || t.padrao }),
        UI.el('div', { classe: 'msg-estado' }, [UI.el('span', { classe: 'selo ' + st.cls, texto: st.txt })]),
        UI.el('div', { classe: 'muted msg-autor', texto: 'Por ' + (m.remetente_nome || '—') }),
      ]));
    });
    if (primeira || noFim) ul.scrollTop = ul.scrollHeight;
  }

  function abrirConversa(pid) {
    if (!est.participantes.has(pid)) return;
    if (telaPequena()) { est.centralVoltar = !$('central').hidden; }
    selecionar(pid);
    setTimeout(function () {
      var bloco = $('ficha-conversa');
      if (bloco) bloco.scrollIntoView({ block: 'start', behavior: 'smooth' });
      var ta = $('resposta-texto');
      if (ta && !$('form-resposta').hidden) ta.focus({ preventScroll: true });
    }, 60);
  }

  // Resposta rápida (mensagem livre) sem sair da ficha.
  async function enviarResposta(ev) {
    if (ev) ev.preventDefault();
    var p = est.participantes.get(est.selecionado);
    if (!p) return;
    var ta = $('resposta-texto');
    var texto = ta.value.trim();
    if (!texto) {
      UI.aviso('Escreva a mensagem antes de enviar.', 'erro');
      ta.focus();
      return;
    }
    var btn = $('btn-responder');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    try {
      var m = await C.rpc('enviar_mensagem', { p_participante: p.id, p_tipo: 'PERSONALIZADA', p_texto: texto.slice(0, 500) });
      ta.value = '';
      receberMensagem(m, true);
      marcarLidas(naoLidasDe(p.id).map(function (x) { return x.id; }));
      UI.aviso('Mensagem enviada a ' + p.dados.nome + '.', 'ok');
    } catch (e) {
      UI.aviso('Mensagem não enviada: ' + e.message, 'erro', 8000);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Enviar';
    }
  }

  /* ---------- Central de comunicação (mensagens, relatos e fotos) ----- */
  function abrirCentral(aba) {
    if (!est.op) return;
    if (aba) est.centralAba = aba;
    if (telaPequena() && !$('ficha').hidden) {
      est.centralVoltar = false;
      fecharFicha();
    }
    fecharMenu(false);
    fecharAreas();
    $('central').hidden = false;
    $('btn-mensagens').setAttribute('aria-expanded', 'true');
    document.body.classList.add('central-aberta');
    mostrarAbaCentral(est.centralAba);
  }

  function fecharCentral() {
    var c = $('central');
    if (!c || c.hidden) return;
    c.hidden = true;
    $('btn-mensagens').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('central-aberta');
    est.destaqueNovas = new Set();
  }

  function mostrarAbaCentral(aba) {
    est.centralAba = aba === 'fotos' || aba === 'alertas' ? aba : 'msgs';
    ['msgs', 'fotos', 'alertas'].forEach(function (a) {
      var ativa = est.centralAba === a;
      $('aba-' + a).classList.toggle('btn-ativo', ativa);
      $('aba-' + a).setAttribute('aria-selected', String(ativa));
      $('painel-' + a).hidden = !ativa;
    });
    renderizarCentral();
  }

  function agendarCentral() {
    if (est.rafCentral) return;
    est.rafCentral = requestAnimationFrame(function () {
      est.rafCentral = null;
      renderizarCentral();
    });
  }

  function renderizarCentral() {
    $('qtd-fotos').textContent = String(est.fotos.size);
    renderizarFilaFotos();
    atualizarContadorAlertas();
    if ($('central').hidden || !est.op) return;
    if (est.centralAba === 'msgs') renderizarFeed();
    else if (est.centralAba === 'alertas') renderizarAlertas();
    else renderizarGaleria();
    marcarLidasVisiveis();
  }

  function renderizarFeed() {
    document.querySelectorAll('[data-filtro]').forEach(function (b) {
      b.classList.toggle('btn-ativo', b.getAttribute('data-filtro') === est.centralFiltro);
      b.setAttribute('aria-pressed', String(b.getAttribute('data-filtro') === est.centralFiltro));
    });
    var lista = [];
    est.mensagens.forEach(function (m) {
      if (m.direcao !== 'entrada') return;
      var relato = m.categoria && m.categoria !== 'MENSAGEM';
      if (est.centralFiltro === 'relatos' && !relato) return;
      if (est.centralFiltro === 'mensagens' && relato) return;
      lista.push(m);
    });
    lista.sort(function (a, b) { return C.paraMs(b.criada_em) - C.paraMs(a.criada_em); });
    var ul = $('feed-msgs');
    ul.innerHTML = '';
    $('feed-vazio').hidden = lista.length > 0;
    $('feed-vazio').textContent = est.centralFiltro === 'todas'
      ? 'Nenhuma mensagem dos participantes ainda. Quando alguém escrever ou relatar algo pelo link, aparece aqui.'
      : 'Nada neste filtro.';
    lista.slice(0, 300).forEach(function (m) {
      var p = est.participantes.get(m.participante_id);
      var cat = CATEGORIAS[m.categoria] || CATEGORIAS.MENSAGEM;
      var relato = m.categoria && m.categoria !== 'MENSAGEM';
      var simb = UI.el('span', { classe: 'feed-simbolo' });
      if (p) simb.innerHTML = htmlSimbolo(p);
      var topo = UI.el('div', { classe: 'feed-topo' }, [
        simb,
        UI.el('strong', { texto: nomeDoParticipante(m.participante_id, m.remetente_nome) }),
        relato ? UI.el('span', { classe: 'selo selo-relato', texto: cat.rotulo }) : null,
        relato && window.RelatosRevisao ? window.RelatosRevisao.selo(m) : null,
        UI.el('span', { classe: 'muted num feed-hora', texto: C.hora(m.criada_em, false) }),
      ]);
      var acoes = UI.el('div', { classe: 'feed-acoes' }, [
        m.lat != null ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver no mapa', onclick: function () { verRelatoNoMapa(m); } }) : null,
        // só leitura (encerrada/arquivada) ou participante fora da operação: a conversa abre só para consulta
        p ? (podeAlterar() && !p.dados.removido
          ? UI.el('button', { classe: 'btn btn-pequeno btn-escuro', type: 'button', texto: 'Responder', onclick: function () { abrirConversa(m.participante_id); } })
          : UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver conversa', onclick: function () { abrirConversa(m.participante_id); } })) : null,
        m.categoria === 'VITIMA' || (relato && window.RelatosRevisao && window.RelatosRevisao.ehRelato(m) && window.RelatosRevisao.disponivel())
          ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: m.categoria === 'VITIMA' || !podeAlterar() ? 'Detalhes' : 'Detalhes e revisão', onclick: function () { abrirRelato(m.id); } }) : null,
      ]);
      ul.appendChild(UI.el('li', { classe: 'feed-item' + (relato ? ' relato' : '') + (est.destaqueNovas.has(m.id) || !jaLida(m) ? ' nova' : ''), 'data-id': m.id }, [
        topo,
        m.categoria === 'VITIMA' ? seloCondicao(m) : null,
        UI.el('div', { classe: 'feed-texto', texto: m.texto }),
        UI.el('div', { classe: 'feed-meta', texto:
          (m.lat != null ? 'Com localização (' + C.precisao(m.precisao) + ')' : 'Sem localização') + ' · ' + C.idade(m.criada_em) +
          (m.lida_em ? ' · lida por ' + (m.lida_por_nome || 'responsável') : '') }),
        acoes,
      ]));
    });
  }

  /* ------------------------------------------------------------------ */
  /* Fotografias georreferenciadas                                        */
  /* ------------------------------------------------------------------ */
  async function carregarFotos(silencioso) {
    var opId = est.op.id;
    var lista;
    try {
      lista = await C.consultarTudo(function () {
        return C.cliente.from('fotos').select('*').eq('operacao_id', opId).order('registrada_em', { ascending: true });
      });
    } catch (e) {
      return;   // tenta de novo na próxima conferência (não derruba o restante)
    }
    if (!est.op || est.op.id !== opId) return;
    var ids = new Set();
    lista.forEach(function (f) { ids.add(f.id); adicionarFoto(f, silencioso); });
    Array.from(est.fotos.keys()).forEach(function (id) { if (!ids.has(id)) removerFoto(id); });
  }

  function iconeFoto() {
    return L.divIcon({ className: 'mk-foto-wrap', html: '<div class="mk-foto"><span class="ico-camera"></span></div>', iconSize: [32, 32], iconAnchor: [16, 16] });
  }

  // "14/10/2026 13:56" no fuso do aparelho
  function dataHoraCurta(v) { return window.Cadastro ? window.Cadastro.dataHora(v) : C.hora(v); }

  function adicionarFoto(f, silencioso) {
    if (!est.op || f.operacao_id !== est.op.id) return;
    var antiga = est.fotos.get(f.id);
    est.fotos.set(f.id, f);
    var mk = est.fotosMarc.get(f.id);
    if (f.lat != null && f.lng != null && est.camadaPontos) {
      if (!mk) {
        mk = L.marker([f.lat, f.lng], {
          icon: iconeFoto(),
          keyboard: true,
          title: 'Foto de ' + nomeDoParticipante(f.participante_id, f.autor_nome) + ' · ' + dataHoraCurta(f.capturada_em || f.registrada_em) +
            (f.setor_nome ? ' · setor ' + f.setor_nome : ''),
          alt: 'Foto',
          pane: 'pontos',    // participantes ficam por cima
          tipoPonto: 'foto',
          donoId: f.participante_id || null,
          quando: C.paraMs(f.capturada_em || f.registrada_em),
        });
        ligarCliquesMapa(mk, {
          info: function () {
            return { latlng: mk.getLatLng(), titulo: 'Foto', sub: nomeDoParticipante(f.participante_id, f.autor_nome) + ' · ' + dataHoraCurta(f.capturada_em || f.registrada_em),
              texto: f.setor_nome ? 'Setor ' + f.setor_nome : null, criado: criadoEm({ criado_em: f.capturada_em || f.registrada_em }, 'Tirada'), botao: 'Ver a foto ›', deslocY: -10 };
          },
          detalhes: function () { abrirFoto(f.id); },
        });
        est.fotosMarc.set(f.id, mk);
        mostrarPonto(mk, pontoVisivelPorPref(mk, 'fotos'));
      } else if (antiga && (antiga.lat !== f.lat || antiga.lng !== f.lng)) {
        mk.setLatLng([f.lat, f.lng]);
      }
    }
    if (!antiga) {
      if (!silencioso && f.participante_id !== est.meuPart) {
        avisoClicavel('Nova foto de ' + nomeDoParticipante(f.participante_id, f.autor_nome) +
          (f.lat != null ? '' : f.origem_posicao === 'pendente' ? ' (local pendente: aparece no mapa quando o GPS responder)' : ' (sem localização)') +
          (f.legenda ? ': ' + resumir(f.legenda, 80) : '') + '. Toque para ver.', function () { abrirFoto(f.id); });
        bipeMensagem();
      }
    }
    agendarCentral();
    if (est.selecionado === f.participante_id) atualizarFicha();
  }

  function removerFoto(id) {
    var mk = est.fotosMarc.get(id);
    mostrarPonto(mk, false);
    est.fotosMarc.delete(id);
    est.fotos.delete(id);
    agendarCentral();
  }

  function fotosOrdenadas(pid) {
    return Array.from(est.fotos.values())
      .filter(function (f) { return !pid || f.participante_id === pid; })
      .sort(function (a, b) { return C.paraMs(b.registrada_em) - C.paraMs(a.registrada_em); });
  }

  function miniatura(f, lista) {
    var img = UI.el('img', { alt: f.legenda || 'Foto de ' + (f.autor_nome || ''), loading: 'lazy', 'data-caminho': f.caminho, decoding: 'async' });
    var u = window.Fotos.urlEmCache(f.caminho);
    if (u) img.src = u;
    img.addEventListener('error', function () { img.parentNode && img.parentNode.classList.add('falhou'); });
    return UI.el('button', {
      classe: 'miniatura' + (f.lat == null ? ' sem-local' : ''), type: 'button',
      title: 'Foto de ' + (f.autor_nome || '') + ' — ' + C.hora(f.capturada_em || f.registrada_em),
      onclick: function () { abrirFoto(f.id, lista); },
    }, [img, f.lat == null ? UI.el('span', { classe: 'tag-sem-local', texto: 'sem local' }) : null]);
  }

  async function carregarMiniaturas(raiz) {
    var imgs = Array.from(raiz.querySelectorAll('img[data-caminho]:not([src])'));
    if (!imgs.length) return;
    var caminhos = Array.from(new Set(imgs.map(function (i) { return i.getAttribute('data-caminho'); })));
    try {
      var urls = await window.Fotos.urlsAssinadas(caminhos);
      imgs.forEach(function (i) { var u = urls[i.getAttribute('data-caminho')]; if (u) i.src = u; });
    } catch (e) {
      imgs.forEach(function (i) { if (i.parentNode) i.parentNode.classList.add('falhou'); });
    }
  }

  function renderizarGaleria() {
    var fotos = fotosOrdenadas();
    var ids = fotos.map(function (f) { return f.id; });
    var ul = $('galeria');
    var assinatura = ids.join(',');
    $('galeria-vazia').hidden = fotos.length > 0;
    if (ul.getAttribute('data-assinatura') === assinatura) { carregarMiniaturas(ul); return; }
    ul.setAttribute('data-assinatura', assinatura);
    ul.innerHTML = '';
    fotos.forEach(function (f) {
      ul.appendChild(UI.el('li', { classe: 'galeria-item' }, [
        miniatura(f, ids),
        UI.el('div', { classe: 'galeria-info' }, [
          UI.el('strong', { texto: nomeDoParticipante(f.participante_id, f.autor_nome) }),
          UI.el('span', { classe: 'muted', texto: C.hora(f.capturada_em || f.registrada_em, false) + (f.lat == null ? ' · sem localização' : '') }),
          f.legenda ? UI.el('span', { classe: 'galeria-legenda', texto: f.legenda }) : null,
        ]),
      ]));
    });
    carregarMiniaturas(ul);
  }

  function renderizarFotosFicha(p) {
    var fotos = fotosOrdenadas(p.id);
    var bloco = $('ficha-fotos-bloco');
    bloco.hidden = !fotos.length;
    $('ficha-qtd-fotos').textContent = String(fotos.length);
    var ul = $('ficha-fotos');
    var ids = fotos.map(function (f) { return f.id; });
    var assinatura = p.id + ':' + ids.join(',');
    if (ul.getAttribute('data-assinatura') !== assinatura) {
      ul.setAttribute('data-assinatura', assinatura);
      ul.innerHTML = '';
      fotos.forEach(function (f) { ul.appendChild(UI.el('li', null, [miniatura(f, ids)])); });
    }
    if (fotos.length) carregarMiniaturas(ul);
  }

  // Janela da foto: imagem, autor, horários (captura × registro) e coordenadas.
  function abrirFoto(id, lista) {
    var f = est.fotos.get(id);
    if (!f) { UI.aviso('Esta foto não está mais disponível.', 'erro'); return; }
    lista = (lista && lista.length ? lista : fotosOrdenadas().map(function (x) { return x.id; }))
      .filter(function (x) { return est.fotos.has(x); });
    var pos = lista.indexOf(id);
    var p = est.participantes.get(f.participante_id);
    var autor = nomeDoParticipante(f.participante_id, f.autor_nome);
    var tipoAutor = TIPOS[f.autor_tipo === 'militar' ? 'militar' : f.autor_tipo === 'responsavel' ? 'responsavel' : 'civil'];

    var caixa = UI.el('div', { classe: 'visor-img carregando' }, [UI.el('span', { classe: 'visor-status', texto: 'Carregando a foto…' })]);
    var urlAtual = null;
    async function carregar() {
      caixa.className = 'visor-img carregando';
      caixa.innerHTML = '';
      caixa.appendChild(UI.el('span', { classe: 'visor-status', texto: 'Carregando a foto…' }));
      try {
        urlAtual = window.Fotos.urlEmCache(f.caminho) || (await window.Fotos.urlsAssinadas([f.caminho]))[f.caminho];
        if (!urlAtual) throw new Error('arquivo não encontrado');
      } catch (e) {
        mostrarFalha(e.rede ? 'sem conexão' : (e.message || 'erro'));
        return;
      }
      var img = UI.el('img', { alt: f.legenda || 'Foto registrada por ' + autor, id: 'visor-imagem' });
      img.addEventListener('load', function () { caixa.className = 'visor-img'; var st = caixa.querySelector('.visor-status'); if (st) st.remove(); });
      img.addEventListener('error', function () { mostrarFalha('conexão lenta ou link expirado'); });
      img.addEventListener('click', function () { abrirLightbox(urlAtual, img.alt); });
      img.src = urlAtual;
      caixa.appendChild(img);
    }
    function mostrarFalha(motivo) {
      caixa.className = 'visor-img falhou';
      caixa.innerHTML = '';
      caixa.appendChild(UI.el('span', { classe: 'visor-status', texto: 'Não foi possível carregar a imagem (' + motivo + ').' }));
      caixa.appendChild(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Tentar de novo', onclick: carregar }));
    }

    var dl = UI.el('dl', { classe: 'dados' });
    function linha(rot, valor) { dl.appendChild(UI.el('dt', { texto: rot })); dl.appendChild(UI.el('dd', null, [valor])); }
    var selo = UI.el('span', { classe: 'selo ' + tipoAutor.selo, texto: tipoAutor.rotulo });
    linha('Registrada por', UI.el('span', null, [autor + ' ', selo]));
    linha('Capturada em', f.capturada_em ? dataHoraCurta(f.capturada_em) + ' (relógio do aparelho)' : 'desconhecido');
    var atraso = f.capturada_em ? C.paraMs(f.registrada_em) - C.paraMs(f.capturada_em) : 0;
    linha('Recebida às', C.hora(f.registrada_em) + (atraso > 120000 ? ' (enviada ' + C.idade(f.capturada_em, C.paraMs(f.registrada_em)).replace('há ', '') + ' depois da captura)' : ''));
    if (f.lat != null) {
      linha('Latitude', UI.el('span', { classe: 'mono', texto: C.coord(f.lat) }));
      linha('Longitude', UI.el('span', { classe: 'mono', texto: C.coord(f.lng) }));
      linha('Precisão', C.precisao(f.precisao));
      linha('Origem do local', ORIGEM_FOTO[f.origem_posicao] || f.origem_posicao);
      if (f.local_atualizado_em) linha('Local completado', dataHoraCurta(f.local_atualizado_em) + ' (a foto foi tirada sem GPS)');
    } else if (f.origem_posicao === 'pendente') {
      var vencido = f.capturada_em && C.agora() - C.paraMs(f.capturada_em) > 11 * 60000;
      linha('Localização', vencido ? 'Não obtida: o GPS do aparelho não respondeu a tempo.'
        : 'Pendente — será completada quando o GPS do aparelho responder (até 10 min após a captura).');
    } else {
      linha('Localização', 'Sem localização (o aparelho não informou) — a foto não aparece no mapa.');
    }
    if ('setor_nome' in f) linha('Setor', f.setor_nome || (f.lat != null ? 'fora dos setores' : '—'));
    if (f.legenda) linha('Descrição', f.legenda);
    if (f.largura) linha('Imagem', f.largura + ' × ' + f.altura + ' px' + (f.bytes ? ' · ' + Math.round(f.bytes / 1024) + ' KB' : ''));

    var nav = lista.length > 1 ? UI.el('div', { classe: 'visor-nav' }, [
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: '‹ Anterior', disabled: pos <= 0 ? true : null, onclick: function () { abrirFoto(lista[pos - 1], lista); } }),
      UI.el('span', { classe: 'muted num', texto: (pos + 1) + ' de ' + lista.length }),
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Próxima ›', disabled: pos >= lista.length - 1 ? true : null, onclick: function () { abrirFoto(lista[pos + 1], lista); } }),
    ]) : null;

    var fechar = UI.abrirModal(UI.el('div', { classe: 'visor-foto' }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Foto de ' + autor }),
      UI.el('p', { classe: 'visor-quando', texto: (f.capturada_em ? dataHoraCurta(f.capturada_em) : 'Data desconhecida') + (f.setor_nome ? ' · setor ' + f.setor_nome : '') }),
      caixa,
      nav,
      dl,
      compactarAcoes(UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', id: 'visor-ampliar', texto: 'Ampliar', onclick: function () { if (urlAtual) abrirLightbox(urlAtual, 'Foto de ' + autor); } }),
        f.lat != null ? UI.el('button', { classe: 'btn', type: 'button', texto: 'Ver no mapa', onclick: function () {
          fechar();
          if (!est.prefsMapa.fotos) definirPrefMapa('fotos', true);
          destacarNoMapa(est.camadaPontos, est.fotosMarc.get(f.id), f.lat, f.lng);   // fotos sempre no agrupamento
        } }) : null,
        p ? UI.el('button', { classe: 'btn', type: 'button', texto: 'Ficha de ' + p.dados.nome, onclick: function () { fechar(); selecionar(p.id); } }) : null,
        podeAlterar() ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'foto-excluir', texto: 'Excluir', onclick: function () { fechar(); excluirFotoPainel(f); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ])),
    ]), { aoFechar: fecharLightbox });
    carregar();
  }

  // O responsável apaga a foto de um participante (o arquivo sai do armazenamento em seguida).
  async function excluirFotoPainel(f) {
    var r = await UI.confirmar({
      titulo: 'Excluir esta foto?',
      texto: 'A foto some do painel de todos os responsáveis e o arquivo é apagado. Não dá para desfazer.',
      ok: 'Excluir foto',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('excluir_foto', { p_id: f.id });
      removerFoto(f.id);
      limparArquivosPendentes();   // apaga o arquivo do Storage (sem esperar)
      UI.aviso('Foto excluída.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  // Imagem em tela cheia. Toque na imagem: tamanho real (com rolagem); fora dela: fecha.
  function abrirLightbox(url, alt) {
    fecharLightbox();
    var img = UI.el('img', { src: url, alt: alt || 'Foto' });
    var btn = UI.el('button', { classe: 'btn lightbox-fechar', type: 'button', texto: 'Fechar', 'aria-label': 'Fechar a imagem ampliada' });
    var caixa = UI.el('div', { classe: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': alt || 'Foto ampliada' }, [img, btn]);
    img.addEventListener('click', function (ev) { ev.stopPropagation(); caixa.classList.toggle('tamanho-real'); });
    caixa.addEventListener('click', fecharLightbox);
    document.addEventListener('keydown', teclaLightbox, true);
    document.body.appendChild(caixa);
    btn.focus();
  }

  function teclaLightbox(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      fecharLightbox();
    }
  }

  function fecharLightbox() {
    var c = document.querySelector('.lightbox');
    document.removeEventListener('keydown', teclaLightbox, true);
    if (c && c.parentNode) {
      c.parentNode.removeChild(c);
      var b = $('visor-ampliar');
      if (b) b.focus();
    }
  }

  /* ---------- Fotos tiradas pelo próprio responsável ----------------- */
  function obterMinhaPosicao() {
    var u = est.compartilhando && est.ultimoAceitoMeu && est.ultimoAceitoMeu.prec != null && est.ultimoAceitoMeu.prec <= 100 ? est.ultimoAceitoMeu : null;
    if (u) u = { lat: u.lat, lng: u.lng, prec: u.prec, t: u.recebidaEm || u.t };
    if (u && Date.now() - u.t < 15000) {
      return Promise.resolve({ ok: true, lat: u.lat, lng: u.lng, prec: u.prec, t: u.t });
    }
    if (!('geolocation' in navigator) || !window.isSecureContext) return Promise.resolve({ ok: false, motivo: 'navegador sem acesso à localização' });
    return new Promise(function (resolve) {
      navigator.geolocation.getCurrentPosition(function (p) {
        var agora = Date.now();
        resolve({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude, prec: p.coords.accuracy,
          t: p.timestamp && Math.abs(p.timestamp - agora) < 864e5 ? p.timestamp : agora });
      }, function (e) {
        // parado, o GPS pode não entregar leitura nova: usa a última de até 2 min (com o horário real dela)
        if (e.code !== 1 && u && Date.now() - u.t < 120000) {
          resolve({ ok: true, lat: u.lat, lng: u.lng, prec: u.prec, t: u.t });
          return;
        }
        resolve({ ok: false, motivo: e.code === 1 ? 'permissão de localização negada' : e.code === 2 ? 'GPS desligado ou indisponível' : 'sem sinal de GPS' });
      }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 });
    });
  }

  function abrirRegistrarFoto(aoEnviar) {
    if (!est.op || est.op.status !== 'ativa') return;
    if (typeof aoEnviar !== 'function') aoEnviar = null;
    prepararAudio();
    var inCam = UI.el('input', { classe: 'sr-only', type: 'file', accept: 'image/*', capture: 'environment', id: 'painel-foto-camera' });
    var inArq = UI.el('input', { classe: 'sr-only', type: 'file', accept: 'image/*', id: 'painel-foto-arquivo' });
    inCam.addEventListener('change', function (ev) { aoEscolherFotoPainel(ev, true, aoEnviar); });
    inArq.addEventListener('change', function (ev) { aoEscolherFotoPainel(ev, false, aoEnviar); });
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica' }, ['Registrar foto', UI.dica('A foto fica vinculada a você e a esta operação. O local é o do GPS no momento ou o gravado na foto. Sem local, ela é salva mas não aparece no mapa.')]),
      UI.el('div', { classe: 'fotos-botoes' }, [
        UI.el('label', { classe: 'btn btn-escuro btn-foto' }, [UI.el('span', { classe: 'ico-camera', 'aria-hidden': 'true' }), ' TIRAR FOTO', inCam]),
        UI.el('label', { classe: 'btn btn-foto' }, ['Escolher arquivo', inArq]),
      ]),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } })]),
    ]));
  }

  async function aoEscolherFotoPainel(ev, daCamera, aoEnviar) {
    var arquivo = ev.target.files && ev.target.files[0];
    UI.fecharModal();
    if (!arquivo || !est.op) return;
    var opId = est.op.id;
    var f = await window.Fotos.lerArquivo(arquivo, daCamera, obterMinhaPosicao);
    if (!f || !est.op || est.op.id !== opId) return;
    window.Fotos.abrirPrevia(f, {
      obterPosicao: obterMinhaPosicao,
      aoSalvar: async function (d) {
        if (!est.op || est.op.id !== opId) throw new Error('A operação foi fechada antes de salvar a foto.');
        var item = Object.assign(d, { id: C.uuid(), operacao_id: opId, participante_id: null, estado: 'fila', aoEnviar: aoEnviar || null });
        est.fotosFila.push(item);
        if (item.origem === 'pendente') {
          window.Fotos.aguardarLocal(item.capturada, function (pos) {
            if (est.fotosFila.indexOf(item) !== -1 && item.estado !== 'enviando') {
              // ainda na fila: a foto já sai com o local
              if (pos) Object.assign(item, { origem: 'gps', lat: pos.lat, lng: pos.lng, prec: pos.prec, posicao_em: pos.t });
              else item.origem = 'nenhuma';
              return;
            }
            item.localDepois = pos || 'nenhuma';
            enviarLocalDepois(item);
          });
        }
        renderizarFilaFotos();
        enviarFilaFotos();
      },
    });
  }

  // Foto do responsável já registrada: manda o local que o GPS deu depois
  function enviarLocalDepois(item) {
    if (!item.registrada || !item.localDepois || !est.meuPart) return;
    var pos = item.localDepois === 'nenhuma' ? null : item.localDepois;
    item.localDepois = null;
    window.Fotos.atualizarLocal(item.participante_id || est.meuPart, item.id, pos)
      .then(function (f) { if (f && f.id) adicionarFoto(f, true); })
      .catch(function (e) { if (e.rede) { item.localDepois = pos || 'nenhuma'; setTimeout(function () { enviarLocalDepois(item); }, 15000); } });
  }

  async function enviarFilaFotos() {
    if (est.enviandoFotos || !est.fotosFila.length || !est.op) return;
    est.enviandoFotos = true;
    try {
      while (est.fotosFila.length && est.op) {
        var it = est.fotosFila[0];
        if (it.operacao_id !== est.op.id) { est.fotosFila.shift(); continue; }
        if (!est.meuPart) await entrarComoResponsavel();
        if (!est.meuPart) break;   // sem conexão: tenta no próximo ciclo
        it.participante_id = est.meuPart;
        it.estado = 'enviando';
        renderizarFilaFotos();
        try {
          var foto = await window.Fotos.enviar(it);
          est.fotosFila.shift();
          it.registrada = true;
          if (it.localDepois) enviarLocalDepois(it);
          window.Fotos.guardarUrlLocal(foto.caminho, URL.createObjectURL(it.blob));
          adicionarFoto(foto, true);
          UI.aviso(foto.lat != null ? 'Foto registrada no mapa.' : foto.origem_posicao === 'pendente'
            ? 'Foto registrada. O local é completado quando o GPS responder.' : 'Foto registrada sem localização (não aparece no mapa).', 'ok');
          if (it.aoEnviar) { try { it.aoEnviar(foto); } catch (e2) { /* ignora */ } }
        } catch (e) {
          if (e.rede) {
            it.estado = 'fila';
            UI.aviso('Sem conexão: a foto ficou na fila e será enviada automaticamente. Não feche o painel.', 'erro', 8000);
            break;
          }
          if (e.codigo === 'participante_invalido') est.meuPart = null;
          est.fotosFila.shift();
          UI.aviso('A foto não foi salva: ' + e.message, 'erro', 9000);
        }
      }
    } finally {
      est.enviandoFotos = false;
      renderizarFilaFotos();
    }
  }

  function renderizarFilaFotos() {
    var caixa = $('minhas-fotos-fila');
    if (!caixa) return;
    var n = est.fotosFila.length;
    caixa.hidden = !n;
    if (!n) return;
    caixa.innerHTML = '';
    caixa.appendChild(UI.el('span', { texto: n + ' foto(s) sua(s) ' + (est.enviandoFotos ? 'sendo enviada(s)…' : 'aguardando conexão para envio.') + ' ' }));
    if (!est.enviandoFotos) caixa.appendChild(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Tentar agora', onclick: enviarFilaFotos }));
  }

  /* ------------------------------------------------------------------ */
  /* Setores de busca, pontos de interesse e destinos                     */
  /* ------------------------------------------------------------------ */
  var CORES_SETOR = window.Cores.PALETA_SETOR;   // cores fortes (js/cores.js)
  var STATUS_SETOR = {
    pendente: { rotulo: 'Pendente', selo: 'selo-neutro' },
    andamento: { rotulo: 'Em andamento', selo: 'selo-alerta' },
    concluido: { rotulo: 'Concluído', selo: 'selo-ok' },
  };
  // Situação que este painel não conhece (versão mais nova gravou outra): mostra como "Pendente" em vez de derrubar a tela.
  function situacaoSetor(status) { return STATUS_SETOR[status] || STATUS_SETOR.pendente; }
  var RAIO_ALERTA_PADRAO = 100;   // m — área de risco sem raio definido
  var CAT_PONTO = {
    ULTIMA_LOCALIZACAO: { rotulo: 'Última localização conhecida', letra: 'U' },
    POSSIVEL_LOCALIZACAO: { rotulo: 'Possível localização da vítima', letra: '?' },
    VESTIGIO: { rotulo: 'Vestígio ou objeto encontrado', letra: 'V' },
    RISCO: { rotulo: 'Área de risco / perigo', letra: '!' },
    ENCONTRO: { rotulo: 'Ponto de encontro', letra: 'E' },
    VITIMA_ENCONTRADA: { rotulo: 'Vítima encontrada', letra: '+' },
    BASE: { rotulo: 'Base da operação', letra: 'B' },
    OUTRO: { rotulo: 'Outro ponto', letra: '•' },
  };
  var RAIO_BASE_PADRAO = 50;   // m — raio da base sem valor definido (chegada do grupo; trilha gravada mas não desenhada dentro dele, migrações 066 e 072)
  var FAIXA_COBERTURA_M = 25;   // meia-largura de varredura considerada em volta de cada rastro
  var URL_DEM = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';

  /* ---------- Carga e tempo real ------------------------------------ */
  async function carregarAreas() {
    if (!est.op) return;
    var opId = est.op.id;
    try {
      var r = await Promise.all([
        C.consultar(C.cliente.from('setores').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true })),
        C.consultar(C.cliente.from('pontos_interesse').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true })),
        C.consultar(C.cliente.from('destinos').select('*').eq('operacao_id', opId).is('encerrado_em', null)),
        carregarTiposPonto(),
      ]);
      if (!est.op || est.op.id !== opId) return;
      aplicarSetores(r[0] || [], true);
      aplicarPontos(r[1] || [], true);
      aplicarDestinos(r[2] || []);
      est.erroAreas = false;
    } catch (e) {
      // banco sem a migração 003 ou sem conexão: o resto do painel segue funcionando
      if (!est.erroAreas) console.warn('Setores/pontos indisponíveis:', e.message);
      est.erroAreas = true;
    }
    // trilhas (028), áreas proibidas (061) e áreas sem trilha (066): tratam os próprios erros e não dependem umas das outras
    await Promise.all([carregarTrilhasManuais(), carregarAreasProibidas(), carregarAreasSemTrilha()]);
  }

  // Tipos de ponto criados pelos responsáveis (valem para todas as operações). Banco sem a migração 047: só as categorias fixas.
  async function carregarTiposPonto() {
    try {
      var lista = await C.consultar(C.cliente.from('tipos_ponto').select('*').order('nome', { ascending: true }));
      est.tiposPonto = new Map((lista || []).map(function (t) { return [t.id, t]; }));
    } catch (e) {
      est.tiposPonto = new Map();
    }
    // ícone e cor escolhidos para as categorias fixas (sem a migração 050: as de sempre)
    try {
      var estilos = await C.consultar(C.cliente.from('categorias_ponto_estilo').select('*'));
      est.estilosCategoria = new Map((estilos || []).map(function (x) { return [x.categoria, x]; }));
    } catch (e) {
      est.estilosCategoria = new Map();
    }
  }

  function agendarAreas() {
    clearTimeout(est.timerAreas);
    est.timerAreas = setTimeout(carregarAreas, 400);
  }

  function aplicarSetores(lista, completa) {
    var vistos = new Set();
    lista.forEach(function (d) {
      vistos.add(d.id);
      var s = est.setores.get(d.id);
      if (!s) { s = { d: d, camada: null }; est.setores.set(d.id, s); }
      else s.d = d;
      desenharSetor(s);
    });
    if (completa) {
      est.setores.forEach(function (s, id) {
        if (!vistos.has(id)) { tirarSetorDoMapa(s); est.setores.delete(id); }
      });
    }
    renderizarAreas();
  }

  function aplicarPontos(lista, completa) {
    var vistos = new Set();
    lista.forEach(function (d) {
      vistos.add(d.id);
      var p = est.pontosInt.get(d.id);
      if (!p) { p = { d: d, marcador: null }; est.pontosInt.set(d.id, p); }
      else p.d = d;
      desenharPontoInt(p);
    });
    if (completa) {
      est.pontosInt.forEach(function (p, id) {
        if (!vistos.has(id) && id.indexOf('ulv:') !== 0) { tirarPontoInt(p); est.pontosInt.delete(id); }   // ULV das vítimas: outra fonte
      });
    }
    renderizarAreas();
    conferirBasesTrilha();
  }

  // Último local visto de cada vítima (migração 062): aparece no mapa como "Última localização", com o mesmo
  // ícone e resumo dos pontos. Vem da ficha (tabela vitimas), não da lista de pontos: id "ulv:<vítima>".
  function ulvDaVitima(v) {
    return { id: 'ulv:' + v.id, ulv: true, vitima_id: v.id, categoria: 'ULTIMA_LOCALIZACAO',
      titulo: 'ULV · ' + (v.nome || 'vítima'),
      descricao: [v.ulv_descricao, v.ulv_em ? 'em ' + C.hora(v.ulv_em) : '', v.ulv_por_nome ? 'por ' + v.ulv_por_nome : ''].filter(Boolean).join(' · '),
      lat: v.ulv_lat, lng: v.ulv_lng, criado_em: v.ulv_em || null, criado_por_nome: v.ulv_por_nome || '' };
  }

  function aplicarUlvVitimas(lista) {
    var vistos = new Set();
    lista.forEach(function (v) {
      if (v.ulv_lat == null || v.ulv_lng == null) return;
      var d = ulvDaVitima(v);
      vistos.add(d.id);
      var p = est.pontosInt.get(d.id);
      if (!p) { p = { d: d, marcador: null }; est.pontosInt.set(d.id, p); }
      else p.d = d;
      desenharPontoInt(p);
    });
    est.pontosInt.forEach(function (p, id) {
      if (id.indexOf('ulv:') === 0 && !vistos.has(id)) { tirarPontoInt(p); est.pontosInt.delete(id); }
    });
    renderizarAreas();
  }

  async function carregarUlvVitimas() {
    if (!est.op) return;
    var opId = est.op.id;
    try {
      var r = await C.consultar(C.cliente.from('vitimas').select('id,nome,ulv_lat,ulv_lng,ulv_descricao,ulv_em,ulv_por_nome').eq('operacao_id', opId));
      if (!est.op || est.op.id !== opId) return;
      aplicarUlvVitimas(r || []);
    } catch (e) { /* banco sem a migração 062: o painel segue sem o ULV no mapa */ }
  }

  function abrirFichaDoUlv(vitimaId) {
    if (window.Cadastro && est.op) window.Cadastro.abrirFichaPorId(est.op, vitimaId, { editavel: podeAlterar(), limparArquivos: limparArquivosPendentes, aoMudar: carregarFichas });
  }

  function aplicarDestinos(lista) {
    est.destinos = new Map();
    lista.forEach(function (d) { if (!d.encerrado_em) est.destinos.set(d.participante_id, d); });
    if (est.selecionado) atualizarFicha();
    if (filtroAtivo()) desenharDestinosGrupo();
  }

  function limparAreasDoMapa() {
    est.setores.forEach(tirarSetorDoMapa);
    est.pontosInt.forEach(tirarPontoInt);
    if (est.linhaDestino) { est.linhaDestino.remove(); est.linhaDestino = null; }
    if (est.marcaDestino) { est.marcaDestino.remove(); est.marcaDestino = null; }
    est.trilhasManuais.forEach(function (t) { if (t.camada) t.camada.remove(); });
    est.setores = new Map();
    est.pontosInt = new Map();
    est.assinaturaBases = null;
    est.destinos = new Map();
    est.trilhasManuais = new Map();
    est.areasProibidas.forEach(function (a) { if (a.camada) a.camada.remove(); });
    est.areasProibidas = new Map();
    est.areasSemTrilha.forEach(function (a) { if (a.camada) a.camada.remove(); });
    est.areasSemTrilha = new Map();
    est.descansos = new Map();
    renderizarAreas();
  }

  /* ---------- Geometria --------------------------------------------- */
  // Projeção local em metros (equiretangular), boa para áreas de busca (até dezenas de km).
  function projetor(lat0, lng0) {
    var R = 6371008.8, k = Math.PI / 180, cos0 = Math.cos(lat0 * k);
    return {
      xy: function (lat, lng) { return [(lng - lng0) * k * R * cos0, (lat - lat0) * k * R]; },
      ll: function (x, y) { return [lat0 + y / (k * R), lng0 + x / (k * R * cos0)]; },
    };
  }

  function verticesSetor(d) {
    if (d.forma === 'poligono') return d.pontos || [];
    var pr = projetor(d.centro_lat, d.centro_lng), v = [];
    for (var i = 0; i < 64; i++) {
      var a = (i / 64) * 2 * Math.PI;
      v.push(pr.ll(Math.cos(a) * d.raio_m, Math.sin(a) * d.raio_m));
    }
    return v;
  }

  function centroSetor(d) {
    if (d.forma === 'circulo') return [d.centro_lat, d.centro_lng];
    var la = 0, ln = 0;
    d.pontos.forEach(function (p) { la += p[0]; ln += p[1]; });
    return [la / d.pontos.length, ln / d.pontos.length];
  }

  function areaSetorM2(d) {
    if (d.forma === 'circulo') return Math.PI * d.raio_m * d.raio_m;
    var c = centroSetor(d), pr = projetor(c[0], c[1]);
    var pts = d.pontos.map(function (p) { return pr.xy(p[0], p[1]); }), a = 0;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
    return Math.abs(a / 2);
  }

  function formatarArea(m2) {
    if (m2 < 10000) return Math.round(m2).toLocaleString('pt-BR') + ' m²';
    if (m2 < 1e6) return Math.round(m2).toLocaleString('pt-BR') + ' m² (' + (m2 / 10000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' ha)';
    return (m2 / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' km² (' + Math.round(m2 / 10000).toLocaleString('pt-BR') + ' ha)';
  }

  function dentroDoPoligono(x, y, pts) {
    var dentro = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if (((pts[i][1] > y) !== (pts[j][1] > y)) && (x < (pts[j][0] - pts[i][0]) * (y - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0])) dentro = !dentro;
    }
    return dentro;
  }

  function distSegmento(px, py, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0;
    var qx = a[0] + t * dx - px, qy = a[1] + t * dy - py;
    return Math.sqrt(qx * qx + qy * qy);
  }

  // Estimativa de quanto do setor ficou perto de algum rastro GPS (faixa de ±25 m).
  // É uma estimativa: não prova que a área foi vasculhada.
  function coberturaSetor(d) {
    var c = centroSetor(d), pr = projetor(c[0], c[1]);
    var poli = verticesSetor(d).map(function (p) { return pr.xy(p[0], p[1]); });
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    poli.forEach(function (p) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); });
    var area = areaSetorM2(d);
    var passo = Math.max(4, Math.sqrt(area / 4000));
    var f = FAIXA_COBERTURA_M;
    var segs = [];
    est.participantes.forEach(function (p) {
      trilhaDe(p).segmentos.forEach(function (seg) {
        var ant = null;
        seg.forEach(function (ll) {
          var q = pr.xy(ll[0], ll[1]);
          var a = ant || q;
          if (Math.max(a[0], q[0]) >= minX - f && Math.min(a[0], q[0]) <= maxX + f &&
              Math.max(a[1], q[1]) >= minY - f && Math.min(a[1], q[1]) <= maxY + f) segs.push([a, q]);
          ant = q;
        });
      });
    });
    var total = 0, cobertos = 0;
    for (var x = minX + passo / 2; x < maxX; x += passo) {
      for (var y = minY + passo / 2; y < maxY; y += passo) {
        if (!dentroDoPoligono(x, y, poli)) continue;
        total++;
        for (var i = 0; i < segs.length; i++) {
          if (distSegmento(x, y, segs[i][0], segs[i][1]) <= f) { cobertos++; break; }
        }
      }
    }
    return { pct: total ? Math.round((cobertos / total) * 100) : 0, comRastros: segs.length > 0 };
  }

  /* ---------- Desenho dos setores ----------------------------------- */
  // Opacidade padrão do preenchimento, para o setor que não tem opacidade própria. Ela se muda só no formulário
  // do setor (Editar setor → Opacidade do preenchimento), setor a setor; não há mais controle geral no mapa.
  function opacidadePadraoSetor(status) {
    return status === 'andamento' ? 0.18 : 0.10;
  }

  function estiloSetor(d) {
    // Contorno contínuo e forte (com um filete escuro por baixo, em desenharSetor) e preenchimento bem visível:
    // a situação aparece no preenchimento e no rótulo, não mais num tracejado (que parecia uma trilha).
    var estilo = {
      pane: 'setores',
      color: d.cor,
      weight: 3,
      opacity: 1,
      lineJoin: 'round',
      fillColor: d.cor,
      fillOpacity: 0,      // o fundo colorido fica numa camada própria (fundoSetor), sem somar com os vizinhos
      className: 'setor setor-' + d.status,
    };
    return estilo;
  }

  // Intensidade do fundo do setor (0 a 1). Foco numa pessoa: os setores dos outros ficam quase sem fundo.
  function opacidadeFundoSetor(d, previa) {
    if (previa != null) return previa;
    return d.opacidade != null ? d.opacidade : opacidadePadraoSetor(d.status);
  }

  // Fundo dos setores: cada intensidade tem a sua camada (pane) e a transparência é aplicada na camada inteira,
  // com os preenchimentos opacos dentro dela. Assim setores sobrepostos NÃO somam a cor (a região não escurece)
  // e o de cima (o menor) mostra a sua cor. O modo de mistura (fundoSetores) deixa o mapa visível por baixo.
  function paneFundoSetor(v) {
    var n = Math.max(1, Math.min(90, Math.round(v * 100)));
    var nome = 'fundoSetor' + n;
    if (!est.mapa.getPane(nome)) {
      var el = est.mapa.createPane(nome);
      el.style.zIndex = 340;
      el.style.opacity = String(n / 100);
      el.style.pointerEvents = 'none';
      el.classList.add('pane-fundo-setor');
    }
    return nome;
  }

  function desenharFundoSetor(s, previa) {
    if (s.fundo) { s.fundo.remove(); s.fundo = null; }
    if (!s.camada || !est.camadaSetores) return;
    var d = s.d;
    var estilo = { pane: paneFundoSetor(opacidadeFundoSetor(d, previa)), stroke: false, fill: true, fillColor: d.cor, fillOpacity: 1, interactive: false, className: 'setor-fundo' };
    s.fundo = (d.forma === 'circulo' ? L.circle([d.centro_lat, d.centro_lng], Object.assign({ radius: d.raio_m }, estilo)) : L.polygon(d.pontos, estilo)).addTo(est.camadaSetores);
    agendarOrdemSetores();
  }

  // Mistura do fundo com o mapa: mapa claro → multiplica (a cor tinge sem esconder ruas e relevo);
  // mapa escuro → clareia com a cor (sem virar cinza); satélite → transparência comum.
  function atualizarMisturaSetores() {
    var m = $('mapa');
    if (!m) return;
    var claro = document.documentElement.getAttribute('data-tema') === 'claro';
    var base = est.camadaAtual || 'osm';
    var modo = base === 'satelite' ? 'normal' : base === 'osm' && !claro ? 'clarear' : 'multiplicar';
    m.setAttribute('data-fundo-setores', modo);
  }

  // A situação some de longe (o traço e o preenchimento da área já a indicam)
  function htmlRotuloSetor(d) {
    return '<span class="rs-nome">' + C.esc(d.nome) + '</span><span class="rs-status"> · ' + C.esc(situacaoSetor(d.status).rotulo) + '</span>';
  }

  function tirarSetorDoMapa(s) {
    if (s.fundo) { s.fundo.remove(); s.fundo = null; }
    if (s.camada) { s.camada.remove(); s.camada = null; }
    if (s.filete) { s.filete.remove(); s.filete = null; }
  }

  function desenharSetor(s) {
    if (!est.mapa || !est.camadaSetores) return;
    var d = s.d;
    if (s.fundo) { s.fundo.remove(); s.fundo = null; }
    if (s.camada) { s.camada.remove(); s.camada = null; }
    if (s.filete) { s.filete.remove(); s.filete = null; }
    if (est.desenho && est.desenho.tipo === 'ajuste' && est.desenho.id === d.id) return;   // sendo ajustado
    if (!setorNoFiltro(d) || !setorDoFoco(d)) return;   // filtro por dia: setor de outro dia; olho numa pessoa: só os dela
    // filete escuro por baixo do contorno colorido: separa a área do fundo do mapa e de outras áreas
    var forma = { pane: 'setores', color: '#0b1220', weight: 6, opacity: 0.45, fill: false, interactive: false, lineJoin: 'round', className: 'setor-filete' };
    s.filete = (d.forma === 'circulo' ? L.circle([d.centro_lat, d.centro_lng], Object.assign({ radius: d.raio_m }, forma)) : L.polygon(d.pontos, forma)).addTo(est.camadaSetores);
    var camada = d.forma === 'circulo'
      ? L.circle([d.centro_lat, d.centro_lng], Object.assign({ radius: d.raio_m }, estiloSetor(d)))
      : L.polygon(d.pontos, estiloSetor(d));
    camada.bindTooltip(htmlRotuloSetor(d), { permanent: true, direction: 'center', className: 'rotulo-setor', opacity: 1, pane: 'rotulosSetor' });
    ligarCliquesMapa(camada, {
      noDesenho: function (ev) { aoClicarNoMapa(ev); },   // durante o desenho o clique é do mapa
      info: function () { return { titulo: 'Setor ' + d.nome, sub: situacaoSetor(d.status).rotulo, criado: criadoEm(d) }; },
      detalhes: function () { abrirSetor(d.id); },
      sobrepostos: itensSobrepostosEm,
    });
    camada.addTo(est.camadaSetores);
    s.camada = camada;
    desenharFundoSetor(s);
  }

  // Setores menores por cima dos maiores: o contorno de quem está dentro de outro continua inteiro à vista e o toque cai nele.
  function agendarOrdemSetores() {
    if (est.timerOrdemSetores) return;
    est.timerOrdemSetores = setTimeout(function () {
      est.timerOrdemSetores = null;
      Array.from(est.setores.values()).filter(function (x) { return x.camada; })
        .sort(function (a, b) { return areaSetorM2(b.d) - areaSetorM2(a.d); })
        .forEach(function (x) {
          if (x.fundo && x.fundo.bringToFront) x.fundo.bringToFront();
          if (x.filete && x.filete.bringToFront) x.filete.bringToFront();
          if (x.camada.bringToFront) x.camada.bringToFront();
        });
    }, 0);
  }

  /* ---------- Pontos de interesse ----------------------------------- */
  // Categoria para mostrar: uma das fixas (com regras próprias: risco, base, vítima…) ou um tipo criado
  // pelos responsáveis, com ícone e cor próprios (o ponto guarda uma cópia, para aparecer mesmo sem o tipo).
  function catDoPonto(d) {
    var t = d && d.tipo_id ? est.tiposPonto.get(d.tipo_id) : null;
    if (d && (d.tipo_id || d.icone)) {
      return { rotulo: t ? t.nome : 'Outro ponto', letra: (t && t.icone) || d.icone || '•', cor: (t && t.cor) || d.cor || null, tipo: true };
    }
    var k = CAT_PONTO[d && d.categoria] ? d.categoria : 'OUTRO';
    var e = est.estilosCategoria.get(k);
    if (e && (e.icone || e.cor)) return { rotulo: CAT_PONTO[k].rotulo, letra: e.icone || CAT_PONTO[k].letra, cor: e.cor || COR_CATEGORIA[k], tipo: true };
    return CAT_PONTO[k];
  }
  // Cores de sempre das categorias fixas (as mesmas do CSS .poi-*): ponto de partida ao escolher outra
  var COR_CATEGORIA = { ULTIMA_LOCALIZACAO: '#f8fafc', POSSIVEL_LOCALIZACAO: '#fbbf24', VESTIGIO: '#ec4899', RISCO: '#dc2626',
    ENCONTRO: '#2563eb', VITIMA_ENCONTRADA: '#10b981', BASE: '#0ea5e9', OUTRO: '#64748b' };
  function estiloCorPonto(cor) {
    return cor ? 'background:' + cor + ';color:' + window.Cores.textoSobre(cor) : '';
  }
  function htmlMarcaPonto(d) {
    var cat = catDoPonto(d);
    var estilo = estiloCorPonto(cat.cor);
    return '<div class="mk-poi poi-' + C.esc(d.categoria) + (cat.tipo ? ' poi-tipo' : '') + '"' + (estilo ? ' style="' + estilo + '"' : '') +
      '><span>' + C.esc(cat.letra) + '</span></div>';
  }
  // Marca do ponto como elemento (listas, detalhes, formulário)
  function elMarcaPonto(d, extra) {
    var cat = catDoPonto(d);
    return UI.el('span', Object.assign({ classe: 'mk-poi poi-' + d.categoria + (cat.tipo ? ' poi-tipo' : ''), style: estiloCorPonto(cat.cor) || null }, extra || {}),
      [UI.el('span', { texto: cat.letra })]);
  }

  function iconePontoInt(d) {
    return L.divIcon({
      className: 'mk-poi-wrap',
      html: htmlMarcaPonto(d) +
        '<div class="mk-poi-rotulo">' + C.esc(d.titulo) + '</div>',
      iconSize: [0, 0],
    });
  }

  function tirarPontoInt(p) {
    if (p.marcador) { mostrarPonto(p.marcador, false); p.marcador = null; }
    if (p.circulo) { p.circulo.remove(); p.circulo = null; }
    p._assinatura = null;
  }

  function desenharPontoInt(p) {
    if (!est.mapa || !est.camadaPontosInt) return;
    var d = p.d;
    // A sincronização redesenha a lista inteira: só refaz quando o ponto mudou (evita refazer o agrupamento)
    var cat = catDoPonto(d);
    var assinatura = [d.lat, d.lng, d.categoria, d.titulo, d.raio_m, d.tipo_id, cat.letra, cat.cor, cat.rotulo, d.concluido_em ? 'ok' : ''].join('|');
    if (p.marcador && p._assinatura === assinatura) return;
    tirarPontoInt(p);
    p._assinatura = assinatura;
    if (!poiNoFiltro(d) || !poiDoFoco(d)) return;   // filtro por dia: ponto de outro dia; olho numa pessoa: só os dela
    // Área de risco: círculo do alarme de proximidade (quem entra é avisado).
    if (d.categoria === 'RISCO') {
      p.circulo = L.circle([d.lat, d.lng], { radius: d.raio_m || RAIO_ALERTA_PADRAO, color: '#ef4444', weight: 1.5, opacity: 0.7, dashArray: '6 6',
        fillColor: '#ef4444', fillOpacity: 0.05, interactive: false, className: 'circulo-risco' }).addTo(est.camadaPontosInt);
    } else if (d.categoria === 'BASE') {
      // Base: círculo do raio (chegada do controle de retorno; a trilha dentro dele não é desenhada). Bem discreto.
      p.circulo = L.circle([d.lat, d.lng], { radius: d.raio_m || RAIO_BASE_PADRAO, color: '#0ea5e9', weight: 1, opacity: 0.35, dashArray: '2 6',
        fillColor: '#0ea5e9', fillOpacity: 0.02, interactive: false, className: 'circulo-base' }).addTo(est.camadaPontosInt);
    }
    // O marcador entra no agrupamento junto com relatos e fotos (o círculo de risco/base continua sempre à vista).
    var mk = L.marker([d.lat, d.lng], {
      icon: iconePontoInt(d), keyboard: true, riseOnHover: true, title: cat.rotulo + ': ' + d.titulo, alt: d.titulo,
      pane: 'pontos', tipoPonto: 'poi', critico: d.categoria === 'RISCO', vitima: d.categoria === 'VITIMA_ENCONTRADA',
    });
    ligarCliquesMapa(mk, {
      noDesenho: function () { aoClicarNoMapa({ latlng: mk.getLatLng() }); },
      info: function () {
        var extras = [];
        if (podeAlterar() && !d.ulv) {
          extras.push({ id: 'balao-ponto-editar', texto: '✎ Editar', acao: function () { abrirFormPontoInt(p.d); } });
          extras.push({ id: 'balao-ponto-excluir', texto: '🗑 Excluir', acao: function () { excluirPontoInt(p.d); } });
        }
        return { latlng: mk.getLatLng(), titulo: d.titulo, sub: cat.rotulo, texto: resumoTexto(d.descricao, 90), criado: criadoEm(d), deslocY: -30, extras: extras };
      },
      detalhes: function () { abrirPontoInt(d.id); },
    });
    p.marcador = mk;
    mostrarPonto(mk, Boolean(est.prefsMapa.pontos));
  }


  /* ---------- Modo de desenho (tocar no mapa) ------------------------ */
  // Barra do desenho, sempre no mesmo formato (enxuta): instrução · [extra] · ↶ desfazer · ⋯ outras ações ·
  // ação principal · ×. Quem chama só passa os botões; o papel de cada um sai da classe/texto:
  //   btn-ok (ou Concluir/Salvar/Enviar) = principal; "Desfazer…" = ↶; "Cancelar"/"Sair" = ×;
  //   data-fixo = fica à vista; o resto vai para o menu ⋯ (com uma só ação extra, ela fica à vista).
  function papelBotao(b) {
    var t = (b.textContent || '').trim(), id = b.id || '';
    if (/^(cancelar|sair)$/i.test(t) || /-(cancelar|sair)$/.test(id)) return 'cancelar';
    if (/^desfazer/i.test(t)) return 'desfazer';
    if (b.classList.contains('btn-ok') || /^(✔ )?(concluir|salvar|enviar)/i.test(t)) return 'principal';
    if (b.hasAttribute('data-fixo')) return 'fixo';
    return 'outro';
  }
  function mostrarBarraDesenho(texto, extra, botoes) {
    $('barra-desenho-texto').textContent = texto;
    $('barra-desenho-texto').title = texto;
    var ex = $('barra-desenho-extra');
    ex.innerHTML = '';
    if (extra) ex.appendChild(extra);
    var bt = $('barra-desenho-botoes');
    bt.innerHTML = '';
    var grupos = { cancelar: [], desfazer: [], principal: [], fixo: [], outro: [] };
    (botoes || []).forEach(function (b) { if (b) grupos[papelBotao(b)].push(b); });
    grupos.desfazer.forEach(function (b) {
      var rot = b.textContent.trim();
      b.textContent = '↶';
      b.setAttribute('aria-label', rot); b.title = rot;
      b.classList.add('barra-ico');
      bt.appendChild(b);
    });
    grupos.fixo.forEach(function (b) { bt.appendChild(b); });
    if (grupos.outro.length === 1) bt.appendChild(grupos.outro[0]);
    else if (grupos.outro.length > 1) {
      var menu = UI.el('div', { classe: 'barra-mais-menu', id: 'barra-mais-menu', role: 'menu', hidden: true });
      grupos.outro.forEach(function (b) {
        b.classList.add('barra-mais-item');
        b.setAttribute('role', 'menuitem');
        b.addEventListener('click', function () { menu.hidden = true; mais.setAttribute('aria-expanded', 'false'); });
        menu.appendChild(b);
      });
      var mais = UI.el('button', { classe: 'btn btn-pequeno barra-ico', type: 'button', id: 'barra-mais', texto: '⋯', title: 'Mais ações', 'aria-label': 'Mais ações',
        'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: function () {
          menu.hidden = !menu.hidden;
          mais.setAttribute('aria-expanded', String(!menu.hidden));
        } });
      bt.appendChild(UI.el('span', { classe: 'barra-mais' }, [mais, menu]));
    }
    grupos.principal.forEach(function (b) { b.classList.add('btn-ok'); bt.appendChild(b); });
    grupos.cancelar.forEach(function (b) {
      var rot = b.textContent.trim();
      b.textContent = '×';
      b.setAttribute('aria-label', rot); b.title = rot;
      b.classList.add('barra-ico', 'barra-x');
      bt.appendChild(b);
    });
    $('barra-desenho').hidden = false;
  }

  function iniciarDesenho(tipo, opcoes) {
    if (!est.mapa || !est.op) return;
    cancelarDesenho();
    fecharMenu(false);
    if (telaPequena()) { fecharAreas(); fecharCentral(); if (!$('ficha').hidden) fecharFicha(); }
    if (gaveta.ativa) definirGaveta('fechada', false);   // o mapa inteiro livre para desenhar
    est.desenho = Object.assign({ tipo: tipo, camadaTemp: L.layerGroup().addTo(est.mapa), pontos: [] }, opcoes || {});
    $('mapa').classList.add('modo-desenho');
    var cancelar = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'desenho-cancelar', texto: 'Cancelar', onclick: cancelarDesenho });
    if (tipo === 'raio') {
      mostrarBarraDesenho('Toque no mapa no CENTRO do setor.', null, [cancelar]);
    } else if (tipo === 'poligono') {
      atualizarBarraPoligono();
    } else if (tipo === 'ponto') {
      mostrarBarraDesenho('Toque no mapa onde fica o ponto.', null, [
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Usar minha posição', onclick: usarMinhaPosicaoNoDesenho }), cancelar]);
    } else if (tipo === 'destino') {
      mostrarBarraDesenho('Toque no mapa no DESTINO.', null, [cancelar]);
    } else if (tipo === 'trilha' || tipo === 'trajeto') {
      // barra própria (atualizarBarraTrilha), montada por iniciarDesenhoTrilha / iniciarDesenhoTrajeto
    } else if (tipo === 'vitima') {
      mostrarBarraDesenho('Toque no mapa onde a VÍTIMA foi encontrada.', null, [
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Usar minha posição', onclick: usarMinhaPosicaoNoDesenho }), cancelar]);
    }
  }

  function atualizarBarraPoligono() {
    var n = est.desenho.pontos.length;
    var quem = est.desenho.proibida ? 'da área proibida' : 'da área';
    mostrarBarraDesenho(n < 3 ? 'Toque nos cantos ' + quem + ' (' + n + ' de no mínimo 3).' : n + ' cantos. Toque em mais pontos ou em Concluir.', null, [
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Desfazer', disabled: n ? null : true, onclick: function () { est.desenho.pontos.pop(); redesenharTemp(); atualizarBarraPoligono(); } }),
      UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', id: 'desenho-concluir', texto: 'Concluir', disabled: n >= 3 ? null : true, onclick: concluirPoligono }),
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'desenho-cancelar', texto: 'Cancelar', onclick: cancelarDesenho }),
    ]);
  }

  function redesenharTemp() {
    var dz = est.desenho;
    dz.camadaTemp.clearLayers();
    if (dz.tipo === 'poligono') {
      var cor = '#facc15';
      if (dz.pontos.length >= 3) L.polygon(dz.pontos, { color: cor, weight: 2, fillOpacity: 0.12, dashArray: '6 4', interactive: false }).addTo(dz.camadaTemp);
      else if (dz.pontos.length === 2) L.polyline(dz.pontos, { color: cor, weight: 2, dashArray: '6 4', interactive: false }).addTo(dz.camadaTemp);
      dz.pontos.forEach(function (p) { L.circleMarker(p, { radius: 5, color: '#000', weight: 1.5, fillColor: cor, fillOpacity: 1, interactive: false }).addTo(dz.camadaTemp); });
    } else if (dz.tipo === 'trilha' || dz.tipo === 'trajeto') {
      // traço à mão livre: linha contínua; início verde e fim branco (o próximo traço continua dali).
      // Trilha em amarelo; trajeto a enviar em azul (a cor da rota no celular).
      if (dz.pontos.length >= 2) {
        L.polyline(dz.pontos, { color: '#0b1220', weight: 7, opacity: 0.6, interactive: false, className: 'trilha-rascunho-contorno' }).addTo(dz.camadaTemp);
        L.polyline(dz.pontos, { color: dz.tipo === 'trajeto' ? '#3b82f6' : '#facc15', weight: 3, interactive: false, className: 'trilha-rascunho' + (dz.tipo === 'trajeto' ? ' trajeto-rascunho' : '') }).addTo(dz.camadaTemp);
      }
      // ponto a ponto: cada ponto marcado aparece (até 400, para não pesar)
      if (dz.modo === 'pontos' && dz.pontos.length > 2 && dz.pontos.length <= 400) {
        dz.pontos.slice(1, -1).forEach(function (p) { L.circleMarker(p, { radius: 3.5, color: '#0b1220', weight: 1, fillColor: dz.tipo === 'trajeto' ? '#93c5fd' : '#fde68a', fillOpacity: 1, interactive: false, className: 'trilha-rascunho-vertice' }).addTo(dz.camadaTemp); });
      }
      if (dz.pontos.length) {
        L.circleMarker(dz.pontos[0], { radius: 5, color: '#0b1220', weight: 1.5, fillColor: '#22c55e', fillOpacity: 1, interactive: false, className: 'trilha-rascunho-inicio' }).addTo(dz.camadaTemp);
        L.circleMarker(dz.pontos[dz.pontos.length - 1], { radius: 8, color: '#0b1220', weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false, className: 'trilha-rascunho-fim' }).addTo(dz.camadaTemp);
      }
    }
  }

  function aoClicarNoMapa(e) {
    var dz = est.desenho;
    if (!dz || !e || !e.latlng) return;
    var ll = [Math.round(e.latlng.lat * 1e7) / 1e7, Math.round(e.latlng.lng * 1e7) / 1e7];
    if (dz.tipo === 'raio') {
      dz.centro = ll;
      $('barra-desenho').hidden = true;
      abrirFormSetor({ forma: 'circulo', centro_lat: ll[0], centro_lng: ll[1], raio_m: 200 });
    } else if (dz.tipo === 'poligono') {
      dz.pontos.push(ll);
      redesenharTemp();
      atualizarBarraPoligono();
    } else if (dz.tipo === 'trilha' || dz.tipo === 'trajeto') {
      return;   // trilha e trajeto se desenham arrastando (ligarDesenhoLivre), não tocando ponto a ponto
    } else if (dz.tipo === 'ponto') {
      $('barra-desenho').hidden = true;
      abrirFormPontoInt({ lat: ll[0], lng: ll[1] });
    } else if (dz.tipo === 'destino') {
      var pre = dz.participantes;
      var grupoPre = dz.grupo_id;
      cancelarDesenho();
      abrirEnviarDestino({ nome: 'Ponto marcado no mapa', lat: ll[0], lng: ll[1], participantes: pre, grupo_id: grupoPre });
    } else if (dz.tipo === 'vitima') {
      var estado = dz.estado || {};
      cancelarDesenho();
      abrirRegistroVitima(Object.assign({}, estado, { lat: ll[0], lng: ll[1], onde: 'mapa' }));
    } else if (dz.tipo === 'externo' && dz.aoClicar) {
      dz.aoClicar(ll);
    }
  }

  // Modo de desenho usado pelas ferramentas (medir etc.): mesma barra e mesma
  // regra de toques no mapa (inclusive sobre marcadores).
  function iniciarDesenhoExterno(o) {
    if (!est.mapa) return null;
    cancelarDesenho();
    fecharMenu(false);
    if (telaPequena()) { fecharAreas(); fecharCentral(); if (!$('ficha').hidden) fecharFicha(); }
    if (gaveta.ativa) definirGaveta('fechada', false);   // o mapa livre para tocar
    est.desenho = { tipo: 'externo', camadaTemp: L.layerGroup().addTo(est.mapa), aoClicar: o.aoClicar, aoCancelar: o.aoCancelar };
    $('mapa').classList.add('modo-desenho');
    var dz = est.desenho;
    return {
      camada: dz.camadaTemp,
      barra: function (texto, extra, botoes) { if (est.desenho === dz) mostrarBarraDesenho(texto, extra, botoes); },
      encerrar: function () { if (est.desenho === dz) cancelarDesenho(); },
      ativo: function () { return est.desenho === dz; },
    };
  }

  async function usarMinhaPosicaoNoDesenho() {
    var p = await obterMinhaPosicao();
    if (!p.ok) { UI.aviso('Sem a sua localização agora (' + p.motivo + '). Toque no mapa.', 'erro', 7000); return; }
    aoClicarNoMapa({ latlng: { lat: p.lat, lng: p.lng } });
  }

  function concluirPoligono() {
    var dz = est.desenho;
    if (!dz || dz.pontos.length < 3) return;
    $('barra-desenho').hidden = true;
    if (dz.proibida) { var pts = dz.pontos.slice(); cancelarDesenho(); abrirFormAreaProibida(pts); return; }
    abrirFormSetor({ forma: 'poligono', pontos: dz.pontos.slice() });
  }

  function cancelarDesenho() {
    var dz = est.desenho;
    if (!dz) return;
    est.desenho = null;
    if (dz.desligar) dz.desligar();
    if (dz.camadaTemp) dz.camadaTemp.remove();
    if (dz.aoCancelar) dz.aoCancelar();
    $('barra-desenho').hidden = true;
    $('mapa').classList.remove('modo-desenho');
  }

  /* ---------- Setores: formulário, detalhes, limites, exclusão ------- */
  function opcoesParticipantes(selecionado, incluirVazio) {
    var sel = UI.el('select', { classe: 'campo', id: 'setor-participante' });
    if (incluirVazio) sel.appendChild(UI.el('option', { value: '', texto: '— ninguém (só a equipe abaixo) —' }));
    Array.from(est.participantes.values())
      .filter(function (p) { return !p.dados.removido || p.id === selecionado; })
      .sort(function (a, b) { return a.dados.nome.localeCompare(b.dados.nome, 'pt-BR'); })
      .forEach(function (p) {
        sel.appendChild(UI.el('option', { value: p.id, selected: p.id === selecionado ? true : null, texto: nomeExibido(p) + ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')' }));
      });
    return sel;
  }

  function corLivre() {
    var usadas = new Set(Array.from(est.setores.values()).map(function (s) { return s.d.cor.toLowerCase(); }));
    for (var i = 0; i < CORES_SETOR.length; i++) if (!usadas.has(CORES_SETOR[i].toLowerCase())) return CORES_SETOR[i];
    return CORES_SETOR[est.setores.size % CORES_SETOR.length];
  }

  // s: setor existente (edição) ou base de um novo (forma + geometria)
  // Áreas de um arquivo importado viram setores da operação: vão para o servidor e aparecem em todos os aparelhos.
  // Sem formulário e sem pergunta; um setor com o mesmo nome já existente não é duplicado. Devolve { ok, pulados, falhas }.
  async function enviarAreasComoSetores(areas, opcoes) {
    opcoes = opcoes || {};
    // enviados: índices das áreas que já estão na operação (criadas agora ou já existentes iguais); ids: setores criados agora
    var r = { ok: 0, pulados: 0, falhas: 0, enviados: [], ids: [], erro: null };
    if (!est.op || !podeAlterar() || !areas || !areas.length) return r;
    var nomes = new Set(Array.from(est.setores.values()).map(function (x) { return String(x.d.nome || '').trim().toLowerCase(); }));
    for (var i = 0; i < areas.length; i++) {
      var a = areas[i];
      var nome = String(a.nome || 'Área importada ' + (i + 1)).trim().slice(0, 60);
      var pts = a.pontos || [];
      if (pts.length > 300) pts = window.Rotas.simplificar(pts, 1, 300);   // o banco aceita até 300 vértices: simplifica, em vez de cortar a forma
      // mesmo nome e mesmo desenho: já está na operação (não duplica); mesmo nome com outro desenho: entra com nome novo
      var igual = Array.from(est.setores.values()).find(function (x) {
        return String(x.d.nome || '').trim().toLowerCase() === nome.toLowerCase() && x.d.forma === 'poligono' && Array.isArray(x.d.pontos) &&
          x.d.pontos.length && C.distancia(x.d.pontos[0][0], x.d.pontos[0][1], pts[0][0], pts[0][1]) < 3 && Math.abs(x.d.pontos.length - pts.length) <= 1;
      });
      if (igual) {
        r.pulados++; r.enviados.push(i);
        if (opcoes.concluido && igual.d.status !== 'concluido') {
          try { aplicarSetores([await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: igual.d.id, p_dados: { status: 'concluido' } })]); } catch (e0) { /* segue */ }
        }
        continue;
      }
      if (nomes.has(nome.toLowerCase())) {
        var n = 2, base = nome.slice(0, 54);
        while (nomes.has((base + ' (' + n + ')').toLowerCase())) n++;
        nome = base + ' (' + n + ')';
      }
      try {
        // a cor vem do arquivo (a mesma em todos os aparelhos); sem cor no arquivo, uma cor forte ainda livre
        var cor = window.Cores.normalizar(a.cor) || corLivre();
        var res = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: null, p_dados: { nome: nome, forma: 'poligono', pontos: pts, cor: cor,
          status: opcoes.concluido ? 'concluido' : 'pendente' } });
        aplicarSetores([res]);
        nomes.add(nome.toLowerCase());
        r.ok++; r.enviados.push(i); r.ids.push(res.id);
      } catch (e) { r.falhas++; r.erro = e.message || String(e); }
    }
    return r;
  }

  // Marca como concluídos o que veio de uma importação: setores (situação Concluído), pontos (baixa) e trilhas (percorridas).
  async function marcarImportadosConcluidos(ids) {
    var r = { setores: 0, pontos: 0, trilhas: 0, falhas: 0 };
    if (!est.op || !podeAlterar() || !ids) return r;
    for (var i = 0; i < (ids.setores || []).length; i++) {
      var s = est.setores.get(ids.setores[i]);
      if (!s) continue;
      if (s.d.status === 'concluido') { r.setores++; continue; }
      try { aplicarSetores([await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: s.d.id, p_dados: { status: 'concluido' } })]); r.setores++; } catch (e) { r.falhas++; }
    }
    for (var j = 0; j < (ids.pontos || []).length; j++) {
      var p = est.pontosInt.get(ids.pontos[j]);
      if (!p) continue;
      if (p.d.concluido_em) { r.pontos++; continue; }
      try { aplicarPontos([await C.rpc('marcar_ponto_concluido', { p_operacao: est.op.id, p_id: p.d.id, p_concluido: true })]); r.pontos++; } catch (e) { r.falhas++; }
    }
    for (var k = 0; k < (ids.trilhas || []).length; k++) {
      var t = est.trilhasManuais.get(ids.trilhas[k]);
      if (!t) continue;
      if (t.d.estado === 'percorrida') { r.trilhas++; continue; }
      try {
        aplicarTrilhasManuais([await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: t.d.id, p_dados: { estado: 'percorrida', percorrida_em: new Date().toISOString() } })], false);
        r.trilhas++;
      } catch (e) { r.falhas++; }
    }
    return r;
  }

  // Linha importada vira trilha da operação (planejada, ou percorrida se o arquivo traz horário final).
  // Como nos setores: mesmo nome e mesmo desenho = já está na operação (devolve a existente com jaExistia, sem duplicar);
  // mesmo nome com outro desenho (ex.: as partes de uma MultiGeometry do KML, ou outro arquivo) = entra como "Nome (2)".
  // Antes a segunda era recusada pelo banco (nome_repetido) e ficava só como desenho local, sem as funções de trilha.
  async function enviarTrilhaImportada(dados) {
    if (!est.op || !podeAlterar() || est.semTrilhasManuais) throw new Error('Trilhas indisponíveis nesta operação.');
    var pts = dados.pontos || [];
    var nome = String(dados.nome || 'Trilha importada').trim().slice(0, 80);
    var mesmas = Array.from(est.trilhasManuais.values()).filter(function (x) { return String(x.d.nome || '').trim().toLowerCase() === nome.toLowerCase(); });
    // Mesmo desenho (começo, fim, meio e comprimento iguais), com QUALQUER nome: não entra de novo. Antes só o mesmo nome
    // contava, e um arquivo com a rota e a trilha do mesmo caminho ("Item 1" e "Item 2") deixava uma linha em cima da outra.
    var comp = comprimentoLinhaM(pts);
    var perto = function (a, b) { return C.distancia(a[0], a[1], b[0], b[1]) < 5; };
    var igual = pts.length < 2 ? null : Array.from(est.trilhasManuais.values()).find(function (x) {
      var q = x.d.pontos || [];
      if (q.length < 2 || !trilhaComoGps(x.d)) return false;
      var cq = comprimentoLinhaM(q);
      return perto(q[0], pts[0]) && perto(q[q.length - 1], pts[pts.length - 1]) && Math.abs(cq - comp) <= Math.max(10, comp * 0.02) &&
        perto(q[Math.floor(q.length / 2)], pts[Math.floor(pts.length / 2)]);
    });
    if (igual) {
      // a que já está lá era só planejada e esta foi percorrida (ou veio com vínculo): fica uma só, atualizada
      var melhora = (dados.estado === 'percorrida' && igual.d.estado !== 'percorrida') || (dados.participante_id && !igual.d.participante_id) || (dados.grupo_id && !igual.d.grupo_id && !igual.d.participante_id);
      if (melhora) {
        try {
          var at = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: igual.d.id, p_dados: Object.assign({}, dados, { nome: igual.d.nome,
            estado: dados.estado === 'percorrida' ? 'percorrida' : igual.d.estado, percorrida_em: dados.percorrida_em || igual.d.percorrida_em || null,
            participante_id: dados.participante_id || igual.d.participante_id || null, grupo_id: dados.grupo_id || igual.d.grupo_id || null, pontos: igual.d.pontos }) });
          aplicarTrilhasManuais([at], false);
          return Object.assign({}, at, { jaExistia: true });
        } catch (eAt) { /* não deu para atualizar: fica a que já existe */ }
      }
      return Object.assign({}, igual.d, { jaExistia: true });
    }
    if (mesmas.length) {
      var nomes = new Set(Array.from(est.trilhasManuais.values()).map(function (x) { return String(x.d.nome || '').trim().toLowerCase(); }));
      var n = 2, base = nome.slice(0, 74);
      while (nomes.has((base + ' (' + n + ')').toLowerCase())) n++;
      nome = base + ' (' + n + ')';
    }
    var r = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: null, p_dados: Object.assign({ client_id: C.uuid() }, dados, { nome: nome }) });
    aplicarTrilhasManuais([r], false);
    return r;
  }

  // Quem vê (migração 065): público = todos os participantes da operação; privado = responsáveis e quem receber
  // (setor atribuído ao participante ou à missão dele; ponto enviado como destino).
  function campoVisibilidade(id, valor) {
    return UI.el('select', { classe: 'campo', id: id }, [
      UI.el('option', { value: 'privado', selected: valor !== 'publico' ? true : null, texto: 'Privado: responsáveis e quem receber' }),
      UI.el('option', { value: 'publico', selected: valor === 'publico' ? true : null, texto: 'Público: todos os participantes' }),
    ]);
  }
  function visibilidadePadraoPonto(cat) { return cat === 'ENCONTRO' || cat === 'RISCO' || cat === 'BASE' ? 'publico' : 'privado'; }

  function abrirFormSetor(s) {
    var novo = !s.id;
    var d = Object.assign({ nome: 'Setor ' + (est.setores.size + 1), cor: corLivre(), status: 'pendente', equipe: '', observacoes: '', participante_id: null }, s);
    var dz = est.desenho;
    var previa = null;
    function desenharPrevia(raio) {
      if (!dz || d.forma !== 'circulo') return;
      if (previa) previa.remove();
      previa = L.circle([d.centro_lat, d.centro_lng], { radius: raio, color: '#facc15', weight: 2, dashArray: '6 4', fillOpacity: 0.12, interactive: false }).addTo(dz.camadaTemp);
    }
    var nome = UI.el('input', { classe: 'campo', id: 'setor-nome', maxlength: '60', value: d.nome });
    var raio = d.forma === 'circulo' ? UI.el('input', { classe: 'campo', id: 'setor-raio', type: 'number', min: '5', max: '50000', step: '10', inputmode: 'numeric', value: String(Math.round(d.raio_m)) }) : null;
    var area = UI.el('p', { classe: 'meta-area', id: 'setor-area' });
    function atualizarArea() {
      var r = raio ? Number(raio.value) : null;
      var dd = Object.assign({}, d, raio ? { raio_m: r } : {});
      area.textContent = 'Área ≈ ' + (raio && !(r >= 5 && r <= 50000) ? '—' : formatarArea(areaSetorM2(dd)));
      if (raio && r >= 5 && r <= 50000) desenharPrevia(r);
    }
    if (raio) raio.addEventListener('input', atualizarArea);
    var cores = UI.seletorCor({ rotulo: 'Cor do setor', valor: d.cor, padroes: window.Cores.PALETA });
    // Opacidade do preenchimento: um controle só, em porcentagem. Começa no valor em uso (o do setor, ou a padrão
    // da situação). Ao salvar, o valor igual à padrão da situação fica como "padrão" (o setor segue a situação).
    var opValor = Math.round((d.opacidade == null ? opacidadePadraoSetor(d.status) : d.opacidade) * 100);
    var opFaixa = UI.el('input', { type: 'range', id: 'setor-opacidade', min: '10', max: '90', step: '1', value: String(opValor), 'aria-label': 'Opacidade do preenchimento' });
    var opTexto = UI.el('output', { id: 'setor-opacidade-valor', classe: 'mono', texto: opValor + '%' });
    opFaixa.addEventListener('input', function () {
      opTexto.textContent = opFaixa.value + '%';
      var s0 = d.id && est.setores.get(d.id);
      if (s0 && s0.camada) desenharFundoSetor(s0, Number(opFaixa.value) / 100);
    });
    var opcaoOpacidade = UI.el('div', { classe: 'opacidade-setor' }, [
      UI.el('div', { classe: 'opacidade-setor-faixa' }, [opFaixa, opTexto]),
    ]);
    var part = opcoesParticipantes(d.participante_id, true);
    var equipe = UI.el('input', { classe: 'campo', id: 'setor-equipe', maxlength: '60', value: d.equipe || '', placeholder: 'Ex.: Equipe Alfa' });
    var status = UI.el('select', { classe: 'campo', id: 'setor-status' }, Object.keys(STATUS_SETOR).map(function (k) {
      return UI.el('option', { value: k, selected: k === d.status ? true : null, texto: STATUS_SETOR[k].rotulo });
    }));
    var visSetor = campoVisibilidade('setor-visibilidade', d.visibilidade);
    var obs = UI.el('textarea', { classe: 'campo', id: 'setor-obs', maxlength: '500', rows: '2' });
    obs.value = d.observacoes || '';
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btnSalvar = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'setor-salvar', texto: novo ? 'Criar setor' : 'Salvar' });
    var salvo = false;
    // Na criação: a área desenhada pode ser um setor de busca (padrão), uma área PROIBIDA (ninguém entra; quem entrar gera
    // alerta) ou uma área de PERIGO (quem entrar é avisado). As duas últimas usam o que o app já tem para isso: a área
    // proibida (mesmo desenho) e o ponto de risco com raio (o círculo que cobre o desenho).
    var tipoArea = novo ? UI.el('select', { classe: 'campo', id: 'setor-tipo-area' }, [
      UI.el('option', { value: 'busca', texto: 'Setor de busca (normal)' }),
      UI.el('option', { value: 'proibida', texto: '⛔ Área proibida (ninguém entra)' }),
      UI.el('option', { value: 'perigo', texto: '⚠ Área de perigo (avisa quem entrar)' }),
    ]) : null;
    if (tipoArea) tipoArea.addEventListener('change', function () {
      var especial = tipoArea.value !== 'busca';
      [status, part, equipe, visSetor].forEach(function (c) { c.disabled = especial; });
      btnSalvar.textContent = tipoArea.value === 'proibida' ? 'Marcar área proibida' : tipoArea.value === 'perigo' ? 'Marcar área de perigo' : 'Criar setor';
    });
    var form = UI.el('form', { classe: 'form-setor form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: novo ? 'Novo setor' : 'Editar setor' }),
      UI.secao(null, [
        UI.grade([
          UI.campo('Nome', nome, { para: 'setor-nome', dica: 'Nome, número ou código que a equipe reconhece no rádio.' }),
          tipoArea ? UI.campo('Tipo de área', tipoArea, { para: 'setor-tipo-area', dica: 'Proibida: ninguém deve entrar; o painel alerta se alguém entrar. Perigo: quem entrar recebe o aviso de risco no celular e o painel é alertado. As duas aparecem para todos.' }) : null,
          raio ? UI.campo('Raio (m)', raio, { para: 'setor-raio' }) : null,
          UI.campo('Situação', status, { para: 'setor-status' }),
          UI.campo('Responsável', part, { para: 'setor-participante' }),
          UI.campo('Equipe', equipe, { para: 'setor-equipe', opcional: true }),
          UI.campo('Quem vê', visSetor, { para: 'setor-visibilidade', dica: 'Público: todos os participantes veem o setor no mapa do celular. Privado: só os responsáveis e quem recebeu o setor (atribuído ao participante ou à missão dele).' }),
          raio ? null : area,
        ], { tres: true }),
        raio ? area : null,
      ]),
      UI.campo('Cor', cores, { largo: true }),
      UI.campo('Opacidade do preenchimento', opcaoOpacidade, { largo: true, dica: 'Quanto a área aparece colorida no mapa. Não muda o contorno nem a legibilidade do nome.' }),
      UI.campo('Observações', obs, { para: 'setor-obs', largo: true, opcional: true }),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btnSalvar]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var dados = {
        nome: nome.value.replace(/\s+/g, ' ').trim(),
        cor: cores.valor() || d.cor,
        participante_id: part.value || null,
        equipe: equipe.value.trim(),
        status: status.value,
        observacoes: obs.value.trim(),
        visibilidade: visSetor.value,
        // igual à padrão da situação escolhida: grava "padrão" (vazio), e o setor continua seguindo a situação
        opacidade: Math.abs(Number(opFaixa.value) / 100 - opacidadePadraoSetor(status.value)) < 0.0001 ? null : Number(opFaixa.value) / 100,
      };
      if (!dados.nome) { erro.textContent = 'Informe o nome do setor.'; erro.hidden = false; return; }
      if (novo || raio) {
        dados.forma = d.forma;
        if (d.forma === 'circulo') {
          var r = Number(raio.value);
          if (!(r >= 5 && r <= 50000)) { erro.textContent = 'O raio deve ficar entre 5 m e 50 km.'; erro.hidden = false; return; }
          Object.assign(dados, { centro_lat: d.centro_lat, centro_lng: d.centro_lng, raio_m: r });
        } else {
          dados.pontos = d.pontos;
        }
      }
      btnSalvar.disabled = true;
      if (tipoArea && tipoArea.value !== 'busca') {
        try {
          var raioM = d.forma === 'circulo' ? dados.raio_m : null;
          if (tipoArea.value === 'proibida') {
            var anel = d.forma === 'circulo' ? window.Arquivos.circulo(d.centro_lat, d.centro_lng, raioM, 48).map(function (q) { return [Math.round(q[0] * 1e7) / 1e7, Math.round(q[1] * 1e7) / 1e7]; }) : d.pontos;
            var criada = await C.rpc('salvar_area_proibida', { p_operacao: est.op.id, p_id: null, p_dados: { nome: dados.nome, pontos: anel, motivo: dados.observacoes } });
            var ap = { d: criada, camada: null };
            est.areasProibidas.set(criada.id, ap);
            desenharAreaProibida(ap);
            UI.aviso('Área proibida "' + criada.nome + '" marcada.', 'ok');
          } else {
            var cLat = d.centro_lat, cLng = d.centro_lng;
            if (d.forma !== 'circulo') {   // polígono: o círculo que cobre todos os cantos
              cLat = d.pontos.reduce(function (t, q) { return t + q[0]; }, 0) / d.pontos.length;
              cLng = d.pontos.reduce(function (t, q) { return t + q[1]; }, 0) / d.pontos.length;
              raioM = d.pontos.reduce(function (m, q) { return Math.max(m, C.distancia(cLat, cLng, q[0], q[1])); }, 0);
            }
            if (raioM > 5000) throw new Error('a área de perigo pode ter no máximo 5 km de raio (esta tem ' + Math.round(raioM) + ' m). Desenhe uma área menor ou marque como proibida.');
            var pr = await C.rpc('salvar_ponto', { p_operacao: est.op.id, p_id: null, p_dados: { categoria: 'RISCO', titulo: dados.nome, descricao: dados.observacoes, lat: cLat, lng: cLng, raio_m: Math.max(10, Math.round(raioM)) } });
            aplicarPontos([pr]);
            UI.aviso('Área de perigo "' + dados.nome + '" marcada (raio de ' + Math.max(10, Math.round(raioM)) + ' m).', 'ok');
          }
          salvo = true;
          fechar(true);
          cancelarDesenho();
        } catch (e) {
          erro.textContent = 'Não foi possível salvar: ' + e.message;
          erro.hidden = false;
          btnSalvar.disabled = false;
        }
        return;
      }
      try {
        var res = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: d.id || null, p_dados: dados });
        salvo = true;
        fechar(true);
        cancelarDesenho();
        aplicarSetores([res]);
        UI.aviso(novo ? 'Setor "' + res.nome + '" criado.' : 'Setor salvo.', 'ok');
      } catch (e) {
        erro.textContent = 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btnSalvar.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { fecharNoFundo: false, aoFechar: function () {
      if (!salvo && novo) cancelarDesenho();
      var s1 = !salvo && !novo && d.id && est.setores.get(d.id);
      if (s1) desenharSetor(s1);   // desfaz a prévia da opacidade
    } });
    atualizarArea();
  }

  function nomeResponsavelSetor(d) {
    var p = d.participante_id && est.participantes.get(d.participante_id);
    var partes = [];
    if (p) partes.push(nomeExibido(p));
    if (d.equipe) partes.push(d.equipe);
    return partes.join(' · ') || 'Ninguém atribuído';
  }

  function verSetorNoMapa(d) {
    if (!est.mapa) return;
    if (!est.prefsMapa.setores) definirPrefMapa('setores', true);
    if (telaPequena()) { fecharAreas(); }
    UI.fecharModal();
    est.mapa.fitBounds(L.latLngBounds(verticesSetor(d)), { padding: [40, 40], maxZoom: 17 });
  }

  /* ---------- Elementos sobrepostos: escolher qual abrir ---------- */
  // Setores e áreas proibidas que cobrem o ponto tocado, do menor para o maior.
  function itensSobrepostosEm(ll) {
    var G = window.TrilhaGeo, itens = [];
    if (!G) return itens;
    est.setores.forEach(function (s) {
      var d = s.d;
      var dentro = d.forma === 'circulo' ? G.pontoNoCirculo(ll.lat, ll.lng, d.centro_lat, d.centro_lng, d.raio_m)
        : Array.isArray(d.pontos) && d.pontos.length >= 3 && G.pontoNoPoligono(ll.lat, ll.lng, d.pontos);
      if (!dentro) return;
      var a = areaSetorM2(d);
      itens.push({ chave: 's:' + d.id, cor: d.cor, area: a, titulo: 'Setor ' + d.nome, sub: situacaoSetor(d.status).rotulo + ' · ' + formatarArea(a),
        camada: s.camada, estilo: function () { return estiloSetor(d); }, abrir: function () { abrirSetor(d.id); } });
    });
    est.areasProibidas.forEach(function (x) {
      var d = x.d;
      if (!Array.isArray(d.pontos) || d.pontos.length < 3 || !G.pontoNoPoligono(ll.lat, ll.lng, d.pontos)) return;
      itens.push({ chave: 'p:' + d.id, cor: '#dc2626', area: G.areaPoligonoM2(d.pontos), titulo: '⛔ ' + d.nome, sub: 'Área proibida', camada: x.camada,
        estilo: function () { return ESTILO_PROIBIDA; }, abrir: function () { abrirAreaProibida(d.id); } });
    });
    return itens.sort(function (a, b) { return a.area - b.area; });   // o menor (mais específico) primeiro
  }

  // Vários elementos no ponto tocado: abre direto o MENOR que contém o ponto (o mais específico: num círculo dentro de
  // outro, tocar no miolo abre o de dentro e tocar no anel abre o de fora). Tocar de novo no mesmo lugar passa para o de
  // baixo (o próximo maior) e assim por diante; o escolhido fica com o contorno destacado por alguns segundos.
  var cicloSobreposto = { chave: '', i: 0, t: 0, ponto: null };
  function sobrepostoAtual(ev, itens) {
    var c = cicloSobreposto;
    var chave = itens.map(function (x) { return x.chave; }).join('|');
    var pt = ev.containerPoint || null;
    var dt = Date.now() - c.t;
    var mesmoLugar = c.ponto && pt && c.ponto.distanceTo(pt) <= 14 && c.chave === chave;
    return mesmoLugar && dt < 8000 ? Math.min(c.i, itens.length - 1) : 0;
  }
  function avancarSobreposto(ev, itens) {
    var c = cicloSobreposto;
    var chave = itens.map(function (x) { return x.chave; }).join('|');
    var pt = ev.containerPoint || null;
    var dt = Date.now() - c.t;
    var mesmoLugar = c.ponto && pt && c.ponto.distanceTo(pt) <= 14 && c.chave === chave && dt < 8000;
    // o 2º clique de um clique duplo não troca (o duplo abre o que já está escolhido)
    c.i = mesmoLugar ? (dt < 350 ? c.i : (c.i + 1) % itens.length) : 0;
    c.chave = chave; c.t = Date.now(); c.ponto = pt;
    return c.i;
  }
  function abrirSobreposto(ev, itens) {
    var i = avancarSobreposto(ev, itens);
    var it = itens[i];
    var prox = itens[(i + 1) % itens.length];
    destacarSobreposto(it);
    abrirBalao(ev.latlng, {
      titulo: it.titulo,
      sub: it.sub,
      texto: (itens.length - 1) + (itens.length > 2 ? ' outros elementos' : ' outro elemento') + ' neste ponto. Toque de novo aqui para ' +
        (i + 1 < itens.length ? 'o de baixo: ' : 'voltar ao primeiro: ') + prox.titulo + '.',
    }, function () { it.abrir(); });
  }
  function destacarSobreposto(it) {
    var d = est.destaqueSobreposto;
    if (d) { clearTimeout(d.timer); try { d.restaurar(); } catch (e) { /* camada já saiu do mapa */ } }
    est.destaqueSobreposto = null;
    if (!it.camada || !it.camada.setStyle) return;
    var camada = it.camada;
    camada.setStyle({ weight: 7, opacity: 1 });
    if (camada.bringToFront) camada.bringToFront();
    est.destaqueSobreposto = {
      restaurar: function () { camada.setStyle(it.estilo()); agendarOrdemSetores(); },
      timer: setTimeout(function () { if (est.destaqueSobreposto) { est.destaqueSobreposto.restaurar(); est.destaqueSobreposto = null; } }, 3500),
    };
  }

  /* ---------- Primeira área de busca: setor de 200 m em volta do ULV ---------- */
  var RAIO_ULV_M = 200;
  async function criarSetorUlv(v, local) {
    if (!est.op || !podeAlterar() || !local || !v) return null;
    var nome = ('ULV · ' + (v.nome || 'vítima')).slice(0, 60);
    var jaTem = Array.from(est.setores.values()).some(function (s) { return String(s.d.nome).trim().toLowerCase() === nome.toLowerCase(); });
    if (jaTem) return null;   // já criado (o setor não acompanha mudanças do ULV: pode ter sido dividido)
    try {
      var res = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: null, p_dados: {
        nome: nome, forma: 'circulo', centro_lat: local.lat, centro_lng: local.lng, raio_m: RAIO_ULV_M, cor: corLivre(), status: 'pendente',
        observacoes: 'Primeira área de busca: ' + RAIO_ULV_M + ' m em volta do último local visto. Use "Dividir" para repartir entre as equipes.',
      } });
      aplicarSetores([res]);
      UI.aviso('Setor "' + res.nome + '" criado com raio de ' + RAIO_ULV_M + ' m. Abra-o e use "Dividir" para repartir a área entre as equipes.', 'ok', 9000);
      return res;
    } catch (e) {
      UI.aviso('O último local visto foi salvo, mas o setor de ' + RAIO_ULV_M + ' m não pôde ser criado: ' + e.message, 'erro', 9000);
      return null;
    }
  }

  /* ---------- Dividir um setor (faixas, fatias ou uma linha de corte) ---------- */
  var LETRAS_DIVISAO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function iniciarDivisao(id) {
    var s = est.setores.get(id);
    var G = window.TrilhaGeo;
    if (!s || !est.mapa || !podeAlterar() || !G) return;
    var d = s.d;
    var base = d.forma === 'circulo' ? G.circuloParaPoligono(d.centro_lat, d.centro_lng, d.raio_m, 48) : d.pontos.map(function (p) { return [p[0], p[1]]; });
    var modo = null, n = 2, ang = 0, linha = [], partes = [], ocupado = false;
    var h = iniciarDesenhoExterno({
      aoClicar: function (ll) {
        if (modo !== 'linha' || ocupado) return;
        if (linha.length >= 2) linha = [];
        linha.push(ll);
        calcular(); desenhar(); barra();
      },
    });
    if (!h) return;
    var dz = est.desenho;
    function calcular() {
      if (modo === 'faixas') partes = G.dividirEmFaixas(base, n, ang);
      else if (modo === 'fatias') partes = G.dividirEmFatias(base, n, ang);
      else if (modo === 'linha' && linha.length === 2) partes = G.dividirPorLinha(base, linha[0], linha[1]);
      else partes = [];
    }
    function desenhar() {
      h.camada.clearLayers();
      L.polygon(base, { color: '#ffffff', weight: 2, fill: false, interactive: false, dashArray: '2 5' }).addTo(h.camada);
      partes.forEach(function (p, i) {
        var cor = i === 0 ? d.cor : window.Cores.PALETA_SETOR[(i + 1) % window.Cores.PALETA_SETOR.length];
        L.polygon(p, { color: cor, weight: 3, opacity: 1, fillColor: cor, fillOpacity: 0.3, interactive: false })
          .bindTooltip(LETRAS_DIVISAO[i] || String(i + 1), { permanent: true, direction: 'center', className: 'rotulo-setor' }).addTo(h.camada);
      });
      if (modo === 'linha') {
        linha.forEach(function (p) { L.circleMarker(p, { radius: 5, color: '#0b1220', weight: 1.5, fillColor: '#facc15', fillOpacity: 1, interactive: false }).addTo(h.camada); });
        if (linha.length === 2) L.polyline(linha, { color: '#facc15', weight: 3, interactive: false }).addTo(h.camada);
      }
    }
    function botao(texto, idb, onclick, extra) {
      // data-fixo: os botões da divisão ficam todos à vista na barra (não vão para o menu ⋯)
      return UI.el('button', { classe: 'btn btn-pequeno' + (extra ? ' ' + extra : ''), type: 'button', id: idb, texto: texto, 'data-fixo': true, onclick: onclick });
    }
    function escolher(m) { modo = m; if (m !== 'linha') { n = Math.max(2, n); calcular(); } desenhar(); barra(); }
    function voltar() { modo = null; partes = []; linha = []; desenhar(); barra(); }
    function barra() {
      var cancelar = botao('Cancelar', 'divisao-cancelar', function () { h.encerrar(); });
      if (!modo) {
        h.barra('Dividir "' + d.nome + '": como?', null, [
          botao('▥ Faixas', 'divisao-faixas', function () { escolher('faixas'); }),
          botao('◔ Fatias', 'divisao-fatias', function () { escolher('fatias'); }),
          botao('╱ Linha de corte', 'divisao-linha', function () { escolher('linha'); }),
          cancelar]);
        return;
      }
      var confirmar = botao('✔ Dividir', 'divisao-confirmar', confirmarDivisao, 'btn-ok');
      confirmar.disabled = partes.length < 2;
      if (modo === 'linha') {
        h.barra(linha.length < 2 ? 'Toque em 2 pontos para traçar a linha de corte (' + linha.length + ' de 2).' : 'Linha traçada: ' + partes.length + ' partes. Toque de novo para refazer.', null,
          [botao('Voltar', 'divisao-voltar', voltar), confirmar, cancelar]);
        return;
      }
      h.barra((modo === 'faixas' ? 'Faixas' : 'Fatias') + ': ' + partes.length + ' partes · ' + (modo === 'faixas' ? 'rumo ' : 'início ') + ang + '°', null, [
        botao('−', 'divisao-menos', function () { if (n > 2) { n--; calcular(); desenhar(); barra(); } }),
        botao('+', 'divisao-mais', function () { if (n < 12) { n++; calcular(); desenhar(); barra(); } }),
        botao('↻ 15°', 'divisao-girar', function () { ang = (ang + 15) % (modo === 'faixas' ? 180 : 360); calcular(); desenhar(); barra(); }),
        botao('Voltar', 'divisao-voltar', voltar), confirmar, cancelar]);
    }
    async function confirmarDivisao() {
      if (partes.length < 2 || ocupado) return;
      var ok = await UI.confirmar({
        titulo: 'Dividir o setor "' + d.nome + '" em ' + partes.length + ' partes?',
        texto: 'A parte A continua sendo este setor (com o responsável, as missões e o histórico); as outras viram setores novos, com a mesma situação. As trilhas GPS não são afetadas.',
        ok: 'Dividir setor',
      });
      if (!ok || est.desenho !== dz) return;
      ocupado = true;
      var feitos = 0, falhas = 0;
      var nomeBase = String(d.nome).slice(0, 56);
      try {
        var r0 = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: d.id, p_dados: { nome: nomeBase + ' ' + LETRAS_DIVISAO[0], forma: 'poligono', pontos: partes[0] } });
        aplicarSetores([r0]);
        feitos++;
      } catch (e) {
        ocupado = false;
        UI.aviso('Não foi possível dividir: ' + (e.codigo === 'area_invalida' ? 'a área ficou com vértices demais (máximo 300).' : e.message), 'erro', 9000);
        return;
      }
      for (var i = 1; i < partes.length; i++) {
        try {
          var r = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: null, p_dados: { nome: nomeBase + ' ' + (LETRAS_DIVISAO[i] || i + 1), forma: 'poligono', pontos: partes[i],
            cor: corLivre(), status: d.status, visibilidade: d.visibilidade || undefined } });
          aplicarSetores([r]);
          feitos++;
        } catch (e2) { falhas++; }
      }
      h.encerrar();
      UI.aviso('Setor "' + d.nome + '" dividido em ' + feitos + ' partes (' + nomeBase + ' ' + LETRAS_DIVISAO[0] + '…).' + (falhas ? ' ' + falhas + ' parte(s) não puderam ser criadas.' : ''), falhas ? 'erro' : 'ok', 9000);
    }
    barra();
  }

  /* ---------- Deslocamento até o local da ocorrência: o mapa não segue a viatura ---------- */
  // Enquanto este aparelho compartilha a posição (tablet na viatura) e ainda não chegou ao endereço da operação,
  // o mapa NÃO é levado para a posição dele: o foco fica no endereço, para planejar a busca. Chegou a menos de
  // RAIO_CHEGADA_LOCAL_M do local (ou tocou "Cheguei ao local"): volta ao normal e enquadra todos uma vez.
  var RAIO_CHEGADA_LOCAL_M = 300;
  function chaveChegouLocal() { return 'gbs-chegou-local-' + (est.op ? est.op.id : ''); }
  function emDeslocamento() {
    var op = est.op;
    if (!op || op.status !== 'ativa' || op.dados_apagados_em || op.local_lat == null || op.local_lng == null) return false;
    if (!est.compartilhando) return false;
    if (est.chegouLocal === op.id || C.local.ler(chaveChegouLocal(), 0)) return false;
    return true;
  }
  function focarNoLocalDaOperacao() {
    var op = est.op;
    if (est.mapa && op && op.local_lat != null) est.mapa.setView([op.local_lat, op.local_lng], Math.max(est.mapa.getZoom(), 15));
  }
  // Enquadramento automático (primeira posição recebida): no deslocamento, fica no endereço da operação.
  function enquadrarAutomatico() {
    if (emDeslocamento()) { focarNoLocalDaOperacao(); return; }
    enquadrarOperacao(false);
  }
  function marcarChegadaAoLocal(motivo) {
    if (!est.op) return;
    est.chegouLocal = est.op.id;
    C.local.gravar(chaveChegouLocal(), 1);
    atualizarChipDeslocamento();
    est.jaEnquadrou = false;   // o próximo ponto recebido enquadra a área da operação (já no local)
    if (temAlgumaPosicao()) { est.jaEnquadrou = true; enquadrarOperacao(false); }
    UI.aviso(motivo === 'auto' ? 'Você chegou ao local da operação: o mapa volta a acompanhar normalmente.' : 'Chegada ao local registrada neste aparelho: o mapa volta ao normal.', 'ok', 7000);
  }
  function verificarChegadaAoLocal(lat, lng) {
    if (!emDeslocamento()) return;
    if (C.distancia(lat, lng, est.op.local_lat, est.op.local_lng) <= RAIO_CHEGADA_LOCAL_M) marcarChegadaAoLocal('auto');
  }
  function atualizarChipDeslocamento() {
    var mapaEl = $('mapa');
    var chip = $('chip-deslocamento');
    var emDesl = Boolean(est.mapa && mapaEl && emDeslocamento());
    // fechado no × vale até sair do deslocamento (aí o aviso volta na próxima vez)
    if (!emDesl) est.deslocamentoFechado = false;
    var mostrar = emDesl && !est.deslocamentoFechado;
    if (!mostrar) { if (chip) chip.hidden = true; return; }
    if (!chip) {
      chip = UI.el('div', { id: 'chip-deslocamento', classe: 'chip-deslocamento', role: 'status' }, [
        UI.el('span', { classe: 'chip-deslocamento-txt', texto: '🚗 Em deslocamento: o mapa fica no endereço da operação' }),
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'deslocamento-onde', texto: 'Ver minha posição', onclick: function () {
          var a = est.ultimoAceitoMeu;
          if (a && est.mapa) est.mapa.setView([a.lat, a.lng], Math.max(est.mapa.getZoom(), 16));
          else UI.aviso('Sem a sua posição ainda.', 'erro');
        } }),
        UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', id: 'deslocamento-cheguei', texto: 'Cheguei ao local', onclick: function () { marcarChegadaAoLocal('manual'); } }),
        UI.el('button', { classe: 'pilha-x', type: 'button', id: 'deslocamento-fechar', 'aria-label': 'Fechar o aviso de deslocamento', title: 'Fechar', texto: '×',
          onclick: function () { est.deslocamentoFechado = true; chip.hidden = true; } }),
      ]);
      ($('pilha-topo') || mapaEl).appendChild(chip);
      if (window.L && L.DomEvent) { L.DomEvent.disableClickPropagation(chip); L.DomEvent.disableScrollPropagation(chip); }
    }
    chip.hidden = false;
  }

  /* ---------- Camada de POA no mapa (js/busca-cenario.js) ---------- */
  // Setores pintados pela probabilidade atual. Escala própria (violeta), que não se confunde com as cores de
  // emergência nem de risco, e camada separada da passagem GPS e das missões. valores: { setorId: fração } ou nulo (remove).
  function escalaProb(t) {
    var a = [237, 233, 254], b = [91, 33, 182];
    return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(a[i] + (b[i] - a[i]) * t); }).join(',') + ')';
  }
  function camadaProbabilidade(valores, titulo) {
    if (est.camadaProb) { est.camadaProb.remove(); est.camadaProb = null; }
    if (est.legendaProb) { est.legendaProb.remove(); est.legendaProb = null; }
    if (!valores || !est.mapa) return;
    var max = 0;
    Object.keys(valores).forEach(function (k) { max = Math.max(max, valores[k]); });
    if (!(max > 0)) return;
    var grupo = L.layerGroup();
    est.setores.forEach(function (s, id) {
      if (valores[id] == null) return;
      L.polygon(verticesSetor(s.d), { color: '#4c1d95', weight: 1, fillColor: escalaProb(valores[id] / max), fillOpacity: 0.55, interactive: false }).addTo(grupo);
    });
    grupo.addTo(est.mapa);
    est.camadaProb = grupo;
    var Legenda = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd: function () {
        var div = L.DomUtil.create('div', 'legenda-prob');
        div.innerHTML = '<strong></strong><span class="legenda-prob-barra"></span><span class="legenda-prob-eixo"><small>0%</small><small></small></span>';
        div.querySelector('strong').textContent = titulo || 'POA atual (prévia)';
        div.querySelectorAll('small')[1].textContent = (max * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '% (maior setor)';
        return div;
      },
    });
    est.legendaProb = new Legenda();
    est.legendaProb.addTo(est.mapa);
  }

  /* ---------- Detalhes de setor, ponto de interesse e trilha (mesmo padrão visual) ---------- */
  // Cabeçalho com a cor do item, o tipo, o nome e uma etiqueta de situação
  function cabecaDetalhe(o) {
    return UI.el('header', { classe: 'detalhe-cabeca', style: '--cor:' + (o.cor || '#64748b') }, [
      o.marca || null,
      UI.el('div', { classe: 'detalhe-cabeca-texto' }, [
        UI.el('small', { classe: 'detalhe-tipo', texto: o.tipo }),
        UI.el('h2', { id: 'modal-titulo', classe: 'detalhe-titulo' }, [o.titulo].concat(o.extra || [])),
      ]),
      o.etiqueta ? UI.el('span', { classe: 'selo ' + o.etiqueta.classe, texto: o.etiqueta.texto }) : null,
    ]);
  }

  // Fatos em caixinhas: [rotulo, valor, ocupa a largura toda?]. Entradas nulas são ignoradas.
  function fatosDetalhe(lista) {
    return UI.el('dl', { classe: 'detalhe-fatos' }, lista.filter(Boolean).map(function (f) {
      return UI.el('div', { classe: 'detalhe-fato' + (f[2] ? ' largo' : '') }, [UI.el('dt', { texto: f[0] }), UI.el('dd', null, [f[1]])]);
    }));
  }

  function secaoDetalhe(titulo, conteudo) {
    return UI.el('section', { classe: 'detalhe-secao' }, [UI.el('h3', { texto: titulo }), conteudo]);
  }

  // Ações no rodapé do detalhe (em telas estreitas, as menos usadas vão para "Mais")
  function rodapeDetalhe(botoes) {
    return compactarAcoes(UI.el('div', { classe: 'detalhe-rodape modal-acoes acoes-detalhe' }, botoes));
  }

  function abrirSetor(id) {
    var s = est.setores.get(id);
    if (!s) return;
    var d = s.d;
    var cob = coberturaSetor(d);
    var caixaCob = UI.el('div', { classe: 'nota nota-cobertura' }, [
      UI.el('strong', { texto: 'Percorrido (estimativa pelos rastros GPS): ' + cob.pct + '%' }),
      UI.el('div', { texto: cob.comRastros
        ? 'Parte da área que ficou a até ' + FAIXA_COBERTURA_M + ' m de algum rastro. Não prova que o setor foi vasculhado: só a equipe confirma, marcando "Concluído".'
        : 'Nenhum rastro GPS passou por este setor ainda.' }),
    ]);
    var podeEditar = podeAlterar();
    var botoesStatus = UI.el('div', { classe: 'status-setor', role: 'group', 'aria-label': 'Situação do setor' }, Object.keys(STATUS_SETOR).map(function (k) {
      return UI.el('button', {
        classe: 'btn btn-pequeno status-' + k + (d.status === k ? ' btn-ativo' : ''), type: 'button', 'data-status': k,
        'aria-pressed': String(d.status === k), disabled: podeEditar ? null : true, texto: STATUS_SETOR[k].rotulo,
        onclick: async function () {
          if (k === d.status) return;
          try {
            var res = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: d.id, p_dados: { status: k } });
            aplicarSetores([res]);
            UI.aviso('Setor "' + res.nome + '": ' + STATUS_SETOR[k].rotulo + '.', 'ok');
            fechar();   // fecha este detalhe antes de abrir o atualizado (senão o antigo, ainda "Pendente", fica por baixo e volta ao tocar no X)
            abrirSetor(id);
          } catch (e) { UI.aviso(e.message, 'erro'); }
        },
      });
    }));
    var classeSituacao = { pendente: 'selo-neutro', andamento: 'selo-alerta', concluido: 'selo-ok' }[d.status] || 'selo-neutro';
    var fechar = UI.abrirModal(UI.el('div', { classe: 'detalhe-setor' }, [
      cabecaDetalhe({
        cor: d.cor, tipo: 'Setor de busca · ' + (d.forma === 'circulo' ? 'círculo' : 'área desenhada'), titulo: d.nome,
        etiqueta: { texto: situacaoSetor(d.status).rotulo, classe: classeSituacao },
      }),
      secaoDetalhe('Situação', botoesStatus),
      fatosDetalhe([
        ['Área aproximada', formatarArea(areaSetorM2(d))],
        d.forma === 'circulo' ? ['Raio', Math.round(d.raio_m).toLocaleString('pt-BR') + ' m'] : ['Cantos', String(d.pontos.length)],
        ['Responsável', nomeResponsavelSetor(d)],
        ['Equipe', d.equipe || 'não informada'],
        ['Criado', dataHoraCriacao(d.criado_em) + ' por ' + d.criado_por_nome, true],
        d.atualizado_por_nome && d.atualizado_em !== d.criado_em ? ['Alterado', C.hora(d.atualizado_em) + ' por ' + d.atualizado_por_nome, true] : null,
      ]),
      d.observacoes ? secaoDetalhe('Observações', UI.el('p', { classe: 'detalhe-texto', texto: d.observacoes })) : null,
      secaoDetalhe('Busca', UI.el('div', { classe: 'detalhe-busca' }, [caixaCob, window.BuscaCenario ? window.BuscaCenario.blocoSetor(d) : null])),
      rodapeDetalhe([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Ver no mapa', onclick: function () { fechar(); verSetorNoMapa(d); } }),
        podeEditar ? UI.el('button', { classe: 'btn', type: 'button', id: 'setor-editar', texto: 'Editar', onclick: function () { abrirFormSetor(d); } }) : null,
        podeEditar ? UI.el('button', { classe: 'btn', type: 'button', id: 'setor-ajustar', texto: 'Ajustar limites', onclick: function () { fechar(); ajustarLimites(d.id); } }) : null,
        podeEditar && est.op.status === 'ativa' ? UI.el('button', { classe: 'btn btn-ok', type: 'button', id: 'setor-dividir', texto: '✂ Dividir', title: 'Divide o setor em partes (faixas, fatias ou uma linha de corte)', onclick: function () { fechar(); iniciarDivisao(d.id); } }) : null,
        podeEditar && est.op.status === 'ativa' ? UI.el('button', { classe: 'btn', type: 'button', texto: '🧭 Enviar o centro como destino', onclick: function () {
          var c = centroSetor(d);
          fechar();
          abrirEnviarDestino({ nome: 'Setor ' + d.nome, lat: c[0], lng: c[1], setor_id: d.id, participantes: d.participante_id ? [d.participante_id] : [] });
        } }) : null,
        podeEditar ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'setor-excluir', texto: 'Excluir', onclick: function () { fechar(); excluirSetor(d); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]));
  }

 async function excluirSetor(d) {
    var r = await UI.confirmar({
      titulo: 'Excluir o setor "' + d.nome + '"?',
      texto: 'O setor some do mapa de todos os responsáveis (e do celular de quem estava atribuído). As trilhas GPS não são afetadas.',
      ok: 'Excluir setor',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('excluir_setor', { p_id: d.id });
      var s = est.setores.get(d.id);
      if (s) tirarSetorDoMapa(s);
      est.setores.delete(d.id);
      renderizarAreas();
      UI.aviso('Setor excluído.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem criou o setor, quem criou a operação ou um administrador pode excluí-lo.' : e.message, 'erro', 7000);
    }
  }

  // Ajuste dos limites direto no mapa: arrastar cantos (polígono) ou centro/raio (círculo).
  function ajustarLimites(id) {
    var s = est.setores.get(id);
    if (!s || !est.mapa) return;
    cancelarDesenho();
    var d = s.d;
    if (telaPequena()) { fecharAreas(); }
    est.desenho = { tipo: 'ajuste', id: id, camadaTemp: L.layerGroup().addTo(est.mapa), aoCancelar: function () { desenharSetor(s); } };
    var dz = est.desenho;
    tirarSetorDoMapa(s);
    var cor = d.cor;
    var botoes = [
      UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', id: 'ajuste-salvar', texto: 'Salvar limites', onclick: salvarAjuste }),
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Cancelar', onclick: cancelarDesenho }),
    ];
    function iconeVertice(classe) { return L.divIcon({ className: 'vertice-wrap', html: '<div class="' + classe + '"></div>', iconSize: [0, 0] }); }
    if (d.forma === 'poligono') {
      var pts = d.pontos.map(function (p) { return p.slice(); });
      var redesenhar = function () {
        dz.camadaTemp.clearLayers();
        L.polygon(pts, { color: cor, weight: 2.5, fillColor: cor, fillOpacity: 0.12, dashArray: '6 4', interactive: false }).addTo(dz.camadaTemp);
        pts.forEach(function (p, i) {
          var v = L.marker(p, { icon: iconeVertice('vertice'), draggable: true, zIndexOffset: 3000, title: 'Arraste para mover; toque para remover' }).addTo(dz.camadaTemp);
          v.on('drag', function (e) { pts[i] = [e.latlng.lat, e.latlng.lng]; poli.setLatLngs(pts); });
          v.on('dragend', redesenhar);
          v.on('click', function () {
            if (pts.length <= 3) { UI.aviso('A área precisa de pelo menos 3 cantos.', 'erro'); return; }
            pts.splice(i, 1);
            redesenhar();
          });
          var j = (i + 1) % pts.length;
          var meio = [(p[0] + pts[j][0]) / 2, (p[1] + pts[j][1]) / 2];
          L.marker(meio, { icon: iconeVertice('vertice-meio'), zIndexOffset: 2900, title: 'Toque para criar um canto aqui' })
            .on('click', function () { pts.splice(j === 0 ? pts.length : j, 0, meio); redesenhar(); })
            .addTo(dz.camadaTemp);
        });
        var poli = dz.camadaTemp.getLayers()[0];
      };
      redesenhar();
      dz.obter = function () { return { forma: 'poligono', pontos: pts.map(function (p) { return [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7]; }) }; };
      mostrarBarraDesenho('Arraste os cantos · toque em ◇ para criar um canto · toque num canto para removê-lo.', null, botoes);
    } else {
      var centro = [d.centro_lat, d.centro_lng];
      var raioIn = UI.el('input', { classe: 'campo campo-raio', type: 'number', min: '5', max: '50000', step: '10', id: 'ajuste-raio', 'aria-label': 'Raio em metros', value: String(Math.round(d.raio_m)) });
      var circ = L.circle(centro, { radius: d.raio_m, color: cor, weight: 2.5, fillColor: cor, fillOpacity: 0.12, dashArray: '6 4', interactive: false }).addTo(dz.camadaTemp);
      var vc = L.marker(centro, { icon: iconeVertice('vertice'), draggable: true, zIndexOffset: 3000, title: 'Arraste para mover o centro' }).addTo(dz.camadaTemp);
      vc.on('drag', function (e) { centro = [e.latlng.lat, e.latlng.lng]; circ.setLatLng(centro); });
      raioIn.addEventListener('input', function () { var r = Number(raioIn.value); if (r >= 5 && r <= 50000) circ.setRadius(r); });
      dz.obter = function () {
        var r = Number(raioIn.value);
        if (!(r >= 5 && r <= 50000)) return null;
        return { forma: 'circulo', centro_lat: Math.round(centro[0] * 1e7) / 1e7, centro_lng: Math.round(centro[1] * 1e7) / 1e7, raio_m: r };
      };
      mostrarBarraDesenho('Arraste o centro e ajuste o raio (m):', raioIn, botoes);
    }
    est.mapa.fitBounds(L.latLngBounds(verticesSetor(d)), { padding: [60, 60], maxZoom: 17 });
    $('mapa').classList.add('modo-desenho');

    async function salvarAjuste() {
      var dados = dz.obter();
      if (!dados) { UI.aviso('O raio deve ficar entre 5 m e 50 km.', 'erro'); return; }
      try {
        var res = await C.rpc('salvar_setor', { p_operacao: est.op.id, p_id: id, p_dados: dados });
        dz.aoCancelar = null;
        cancelarDesenho();
        aplicarSetores([res]);
        UI.aviso('Limites do setor "' + res.nome + '" salvos.', 'ok');
      } catch (e) {
        UI.aviso('Não foi possível salvar: ' + e.message, 'erro', 7000);
      }
    }
  }

  /* ---------- Pontos de interesse: formulário e detalhes ------------- */
  function abrirFormPontoInt(base) {
    var novo = !base.id;
    var d = Object.assign({ categoria: 'OUTRO', titulo: '', descricao: '' }, base);
    // Categorias fixas (com regras: risco, base, vítima…) e, depois, os tipos criados pelos responsáveis.
    // Valor do rádio: a categoria ('RISCO'…) ou 'tipo:<id>'.
    var marcadoInicial = d.tipo_id ? 'tipo:' + d.tipo_id : d.categoria;
    var grade = UI.el('div', { classe: 'cat-pontos', role: 'radiogroup', 'aria-label': 'Categoria' });
    function rotuloDaOpcao(v) {
      if (!v) return '';
      if (v.indexOf('tipo:') === 0) { var t = est.tiposPonto.get(v.slice(5)); return t ? t.nome : ''; }
      return CAT_PONTO[v] ? CAT_PONTO[v].rotulo : '';
    }
    function rotulosConhecidos() {
      var r = Object.keys(CAT_PONTO).map(function (c) { return CAT_PONTO[c].rotulo; });
      est.tiposPonto.forEach(function (t) { r.push(t.nome); });
      return r;
    }
    function opcaoCat(valor, marca, rotulo, extra) {
      return UI.el('label', { classe: 'cat-ponto' + (extra ? ' ' + extra : '') }, [
        UI.el('input', { type: 'radio', name: 'ponto-cat', value: valor, checked: valor === marcadoInicial ? true : null }),
        marca,
        UI.el('span', { classe: 'cat-ponto-txt', texto: rotulo }),
      ]);
    }
    function desenharGrade(marcar) {
      var atual = marcar || (grade.querySelector('input:checked') || {}).value || marcadoInicial;
      marcadoInicial = atual;
      grade.innerHTML = '';
      Object.keys(CAT_PONTO).forEach(function (k) {
        grade.appendChild(opcaoCat(k, elMarcaPonto({ categoria: k }), CAT_PONTO[k].rotulo));
      });
      var tipos = Array.from(est.tiposPonto.values()).filter(function (t) { return t.ativo || 'tipo:' + t.id === atual; })
        .sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
      tipos.forEach(function (t) {
        grade.appendChild(opcaoCat('tipo:' + t.id, elMarcaPonto({ categoria: 'OUTRO', tipo_id: t.id, icone: t.icone, cor: t.cor }), t.nome, 'cat-ponto-tipo'));
      });
      // tipo que o ponto usa mas não está carregado (ex.: banco sem permissão de leitura): mantém a escolha
      if (atual.indexOf('tipo:') === 0 && !est.tiposPonto.has(atual.slice(5))) {
        grade.appendChild(opcaoCat(atual, elMarcaPonto(d), d.titulo || 'Tipo do ponto', 'cat-ponto-tipo'));
      }
      grade.appendChild(UI.el('button', { classe: 'cat-ponto cat-ponto-novo', type: 'button', id: 'ponto-novo-tipo',
        title: 'Criar um tipo de ponto com nome, ícone e cor próprios (fica disponível para todos os responsáveis)', onclick: function () {
          abrirTipoPonto(null, function (t) { desenharGrade('tipo:' + t.id); aoMudarCat(); });
        } }, [UI.el('span', { classe: 'mk-poi', 'aria-hidden': 'true' }, [UI.el('span', { texto: '＋' })]), UI.el('span', { classe: 'cat-ponto-txt', texto: 'Novo tipo' })]));
      grade.appendChild(UI.el('button', { classe: 'cat-ponto cat-ponto-novo', type: 'button', id: 'ponto-gerir-tipos', title: 'Trocar o ícone e a cor de qualquer categoria, editar ou deixar de usar tipos', onclick: function () {
        abrirGerirTiposPonto(function () { desenharGrade(); aoMudarCat(); });
      } }, [UI.el('span', { classe: 'mk-poi', 'aria-hidden': 'true' }, [UI.el('span', { texto: '✎' })]), UI.el('span', { classe: 'cat-ponto-txt', texto: 'Ícones e tipos' })]));
    }
    desenharGrade();
    var titulo = UI.el('input', { classe: 'campo', id: 'ponto-titulo', maxlength: '80', value: d.titulo, placeholder: 'Ex.: Última vez vista na trilha da cachoeira' });
    var desc = UI.el('textarea', { classe: 'campo', id: 'ponto-desc', maxlength: '1000', rows: '3', placeholder: 'Opcional' });
    var visPonto = campoVisibilidade('ponto-visibilidade', d.visibilidade || visibilidadePadraoPonto(d.categoria));
    var visTocada = Boolean(d.visibilidade) || !novo;   // enquanto não mexer, acompanha a categoria
    visPonto.addEventListener('change', function () { visTocada = true; });
    desc.value = d.descricao || '';
    var lat = UI.el('input', { classe: 'campo mono', id: 'ponto-lat', type: 'number', step: 'any', inputmode: 'decimal', value: String(d.lat) });
    var lng = UI.el('input', { classe: 'campo mono', id: 'ponto-lng', type: 'number', step: 'any', inputmode: 'decimal', value: String(d.lng) });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'ponto-salvar', texto: novo ? 'Marcar ponto' : 'Salvar' });
    // coordenada digitada em qualquer formato (UTM, MGRS, GMS, decimal) preenche latitude/longitude
    var coordTxt = UI.el('input', { classe: 'campo mono', id: 'ponto-coord', placeholder: 'Colar coordenada (UTM, MGRS, graus…)' });
    var coordInfo = UI.el('small', { classe: 'muted', id: 'ponto-coord-info' });
    coordTxt.addEventListener('input', function () {
      var c = window.Coords.interpretar(coordTxt.value);
      if (c) { lat.value = String(Math.round(c.lat * 1e7) / 1e7); lng.value = String(Math.round(c.lng * 1e7) / 1e7); coordInfo.textContent = '✓ ' + window.Coords.formatar(c.lat, c.lng, 'dec'); }
      else coordInfo.textContent = coordTxt.value.trim() ? 'Formato não reconhecido' : '';
    });
    var raio = UI.el('input', { classe: 'campo', id: 'ponto-raio', type: 'number', min: '10', max: '5000', step: '10', inputmode: 'numeric',
      value: d.raio_m ? String(Math.round(d.raio_m)) : String(d.categoria === 'BASE' ? RAIO_BASE_PADRAO : RAIO_ALERTA_PADRAO) });
    var rotRaio = UI.el('label', { classe: 'rotulo', for: 'ponto-raio' });
    var grupoRaio = UI.el('div', { classe: 'campo-bloco' }, [rotRaio, raio]);
    // Raio: alarme de proximidade (área de risco) ou chegada (base).
    function ajustarRaio(k) {
      grupoRaio.hidden = k !== 'RISCO' && k !== 'BASE';
      rotRaio.innerHTML = '';
      rotRaio.appendChild(document.createTextNode(k === 'BASE' ? 'Raio da base (m)' : 'Raio de alerta (m)'));
      rotRaio.appendChild(UI.dica(k === 'BASE'
        ? 'Dentro deste círculo a trilha continua gravada, mas não aparece no mapa (a permanência na base não vira rabisco) e quem chega com GPS preciso conta como "chegou à base" no controle de retorno. Padrão: 50 m.'
        : 'Quem entrar neste círculo recebe um alerta no celular e o painel é avisado.'));
    }
    ajustarRaio(d.categoria);
    var rotuloAnterior = '';
    function aoMudarCat() {
      var k = (grade.querySelector('input:checked') || {}).value;
      if (k === 'BASE' && !d.raio_m && Number(raio.value) === RAIO_ALERTA_PADRAO) raio.value = String(RAIO_BASE_PADRAO);
      ajustarRaio(k);
      if (!visTocada) visPonto.value = visibilidadePadraoPonto(k && k.indexOf('tipo:') === 0 ? 'OUTRO' : k);
      // nome ainda é o rótulo de uma categoria (ou vazio): acompanha a escolha
      var atual = titulo.value.trim();
      if (k && (!atual || atual === rotuloAnterior || rotulosConhecidos().indexOf(atual) !== -1)) titulo.value = rotuloDaOpcao(k);
      rotuloAnterior = rotuloDaOpcao(k);
    }
    grade.addEventListener('change', aoMudarCat);
    if (!d.titulo) titulo.value = rotuloDaOpcao(marcadoInicial) || CAT_PONTO.OUTRO.rotulo;
    rotuloAnterior = rotuloDaOpcao(marcadoInicial);
    var salvo = false;
    var form = UI.el('form', { classe: 'form-ponto form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: novo ? 'Marcar ponto' : 'Editar ponto' }),
      d.relatado_por_nome ? UI.el('p', { classe: 'ajuda', texto: 'Relato de ' + d.relatado_por_nome }) : null,
      UI.secao('Categoria', [grade]),
      UI.el('div', { classe: 'form-colunas' }, [
        UI.secao('Identificação', [
          UI.campo('Nome', titulo, { para: 'ponto-titulo' }),
          grupoRaio,
          UI.campo('Quem vê', visPonto, { para: 'ponto-visibilidade', dica: 'Público: todos os participantes veem o ponto no mapa e podem pedir a rota até ele. Privado: só os responsáveis e quem receber o ponto (como destino).' }),
          UI.campo('Observações', desc, { para: 'ponto-desc' }),
        ]),
        UI.secao('Local', [
          UI.campo('Coordenada', coordTxt, { para: 'ponto-coord', dica: 'Pode colar em qualquer formato: decimal, UTM, MGRS ou graus. A latitude e a longitude são preenchidas sozinhas.' }),
          coordInfo,
          UI.grade([
            UI.campo('Latitude', lat, { para: 'ponto-lat' }),
            UI.campo('Longitude', lng, { para: 'ponto-lng' }),
          ]),
        ]),
      ]),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var escolha = (grade.querySelector('input:checked') || {}).value;
      var dados = {
        categoria: escolha && escolha.indexOf('tipo:') === 0 ? 'OUTRO' : escolha,
        titulo: titulo.value.replace(/\s+/g, ' ').trim(),
        descricao: desc.value.trim(),
        lat: Number(lat.value),
        lng: Number(lng.value),
        visibilidade: visPonto.value,
      };
      if (!dados.categoria) { erro.textContent = 'Escolha a categoria.'; erro.hidden = false; return; }
      if (!dados.titulo) { erro.textContent = 'Informe o nome do ponto.'; erro.hidden = false; return; }
      if (!isFinite(dados.lat) || !isFinite(dados.lng) || Math.abs(dados.lat) > 90 || Math.abs(dados.lng) > 180 || (dados.lat === 0 && dados.lng === 0)) {
        erro.textContent = 'Coordenadas inválidas.'; erro.hidden = false; return;
      }
      if (novo && d.mensagem_id) dados.mensagem_id = d.mensagem_id;
      if (escolha.indexOf('tipo:') === 0) dados.tipo_id = escolha.slice(5);
      else if (d.tipo_id) dados.tipo_id = null;   // voltou para uma categoria fixa
      if (dados.categoria === 'RISCO' || dados.categoria === 'BASE') {
        var r = Number(raio.value);
        if (!isFinite(r) || r < 10 || r > 5000) { erro.textContent = 'Raio: de 10 m a 5.000 m.'; erro.hidden = false; return; }
        dados.raio_m = Math.round(r);
      }
      btn.disabled = true;
      try {
        var res = await C.rpc('salvar_ponto', { p_operacao: est.op.id, p_id: d.id || null, p_dados: dados });
        salvo = true;
        fechar(true);
        cancelarDesenho();
        aplicarPontos([res]);
        if (!est.prefsMapa.pontos) definirPrefMapa('pontos', true);
        UI.aviso(novo ? 'Ponto "' + res.titulo + '" marcado.' : 'Ponto salvo.', 'ok');
      } catch (e) {
        erro.textContent = 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { fecharNoFundo: false, tamanho: 'largo', aoFechar: function () { if (!salvo) cancelarDesenho(); } });
  }

  // Coordenadas no formato escolhido (Ferramentas › Formato das coordenadas), com os
  // outros formatos logo abaixo e botão de copiar — para passar por rádio ou telefone.
  function blocoCoordenadas(lat, lng) {
    var fmt = est.prefsMapa.coord || 'dec';
    var principal = window.Coords.formatar(lat, lng, fmt);
    var outros = Object.keys(window.Coords.FORMATOS).filter(function (f) { return f !== fmt; })
      .map(function (f) { return UI.el('div', { classe: 'mono muted coord-outro', texto: window.Coords.formatar(lat, lng, f) }); });
    return UI.el('div', { classe: 'bloco-coord' }, [
      UI.el('span', { classe: 'mono coord-principal', texto: principal }), ' ',
      UI.el('button', { classe: 'btn btn-pequeno btn-link', type: 'button', texto: 'Copiar', onclick: function () { copiarTexto(principal); } }),
    ].concat(outros));
  }

  function copiarTexto(t) {
    var ok = function () { UI.aviso('Copiado: ' + t, 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, function () { UI.aviso(t, 'ok', 9000); });
    else UI.aviso(t, 'ok', 9000);
  }

  function verPontoNoMapa(d) {
    if (!est.mapa) return;
    if (!est.prefsMapa.pontos) definirPrefMapa('pontos', true);
    if (telaPequena()) fecharAreas();
    var p = est.pontosInt.get(d.id);
    var mk = p && p.marcador;
    // dentro de um grupo: aproxima até o ponto aparecer sozinho e pisca
    destacarNoMapa(mk && camadaDoPonto(mk), mk, d.lat, d.lng);
  }

  /* ---------- Tipos de ponto criados pelos responsáveis ------------- */
  var CORES_TIPO = window.Cores.PALETA;   // cores fortes (js/cores.js)

  // Criar ou editar um tipo (nome, ícone, cor). Abre por cima do formulário do ponto. aoSalvar(tipo)
  function abrirTipoPonto(t, aoSalvar) {
    var nome = UI.el('input', { classe: 'campo', id: 'tipo-ponto-nome', maxlength: '40', value: t ? t.nome : '', placeholder: 'Ex.: Pouso de helicóptero' });
    var cor = t ? t.cor : CORES_TIPO[est.tiposPonto.size % CORES_TIPO.length];
    // ícone: o catálogo inteiro (Escolher ícone), ou qualquer letra/sigla/emoji digitado lá
    var icone = UI.seletorIcone({ id: 'tipo-ponto-icone', rotulo: 'Ícone do tipo', valor: t ? t.icone : null, cor: cor });
    var cores = UI.seletorCor({ rotulo: 'Cor do tipo', valor: cor, padroes: CORES_TIPO, aoMudar: function (c) { cor = c; icone.definirCor(c); } });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'tipo-ponto-salvar', texto: t ? 'Salvar tipo' : 'Criar tipo' });
    var form = UI.el('form', { classe: 'form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: t ? 'Editar tipo de ponto' : 'Novo tipo de ponto' }),
      UI.dica('O tipo fica disponível para todos os responsáveis, em qualquer operação. Pontos já marcados com ele acompanham as mudanças de ícone e cor.'),
      UI.secao('Tipo', [
        UI.campo('Nome', nome, { para: 'tipo-ponto-nome' }),
        UI.campo('Ícone', icone, { dica: '"Escolher ícone" abre todos os ícones, com busca. Também vale letra, sigla ou emoji digitado.' }),
        cores,
      ]),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var dados = { nome: nome.value.replace(/\s+/g, ' ').trim(), icone: icone.valor(), cor: cores.valor() || cor };
      if (dados.nome.length < 2) { erro.textContent = 'Informe o nome do tipo (2 a 40 letras).'; erro.hidden = false; return; }
      if (!dados.icone) { erro.textContent = 'Escolha um ícone.'; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        var res = await C.rpc('salvar_tipo_ponto', { p_id: t ? t.id : null, p_dados: dados });
        est.tiposPonto.set(res.id, res);
        fechar();
        UI.aviso(t ? 'Tipo "' + res.nome + '" salvo.' : 'Tipo "' + res.nome + '" criado.', 'ok');
        est.pontosInt.forEach(function (p) { if (p.d.tipo_id === res.id) { p.d.icone = res.icone; p.d.cor = res.cor; desenharPontoInt(p); } });
        renderizarAreas();
        if (aoSalvar) aoSalvar(res);
      } catch (e) {
        erro.textContent = 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { empilhar: true, fecharNoFundo: false });
    setTimeout(function () { nome.focus(); }, 30);
  }

  // Ícone e cor de uma categoria fixa (para todos os responsáveis; as regras da categoria não mudam). aoSalvar()
  function abrirEstiloCategoria(k, aoSalvar) {
    var e = est.estilosCategoria.get(k) || {};
    var cor = e.cor || COR_CATEGORIA[k];
    var icone = UI.seletorIcone({ id: 'estilo-cat-icone', rotulo: 'Ícone', valor: e.icone || CAT_PONTO[k].letra, cor: cor });
    var cores = UI.seletorCor({ rotulo: 'Cor', valor: cor, padroes: [COR_CATEGORIA[k]].concat(CORES_TIPO), aoMudar: function (c) { cor = c; icone.definirCor(c); } });
    async function salvar(ic, c) {
      try {
        var res = await C.rpc('salvar_estilo_categoria', { p_categoria: k, p_icone: ic, p_cor: c });
        if (res && (res.icone || res.cor)) est.estilosCategoria.set(k, res); else est.estilosCategoria.delete(k);
        fechar();
        est.pontosInt.forEach(function (p) { if (p.d.categoria === k && !p.d.tipo_id) desenharPontoInt(p); });
        renderizarAreas();
        UI.aviso('Aparência de "' + CAT_PONTO[k].rotulo + '" salva.', 'ok');
        if (aoSalvar) aoSalvar();
      } catch (er) { UI.aviso('Não foi possível salvar: ' + er.message, 'erro', 7000); }
    }
    var fechar = UI.abrirModal(UI.el('div', { classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', texto: CAT_PONTO[k].rotulo }),
      UI.dica('Muda só a aparência desta categoria, em todas as operações. As regras dela (alarme de risco, raio da base, vítima) continuam.'),
      UI.secao('Aparência', [UI.campo('Ícone', icone), cores]),
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'estilo-cat-padrao', texto: 'Voltar ao padrão', onclick: function () { salvar(null, null); } }),
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'estilo-cat-salvar', texto: 'Salvar', onclick: function () { salvar(icone.valor(), cores.valor() || cor); } }),
      ]),
    ]), { empilhar: true });
  }

  // Ícones das categorias fixas e tipos criados: trocar ícone/cor; editar ou deixar de usar tipos (quem criou ou administrador). aoMudar()
  function abrirGerirTiposPonto(aoMudar) {
    var fixas = UI.el('ul', { classe: 'lista-areas' });
    var lista = UI.el('ul', { classe: 'lista-areas' });
    function desenhar() {
      fixas.innerHTML = '';
      Object.keys(CAT_PONTO).forEach(function (k) {
        var e = est.estilosCategoria.get(k);
        fixas.appendChild(UI.el('li', { classe: 'item-area tipo-ponto-item' }, [
          elMarcaPonto({ categoria: k }),
          UI.el('span', { classe: 'item-area-txt' }, [UI.el('strong', { texto: CAT_PONTO[k].rotulo }),
            UI.el('small', { classe: 'muted', texto: e ? 'Escolhido por ' + e.atualizado_por_nome : 'Padrão' })]),
          UI.el('button', { classe: 'btn btn-pequeno', type: 'button', 'data-categoria': k, texto: 'Trocar ícone', onclick: function () {
            abrirEstiloCategoria(k, function () { desenhar(); if (aoMudar) aoMudar(); });
          } }),
        ]));
      });
      lista.innerHTML = '';
      var tipos = Array.from(est.tiposPonto.values()).filter(function (t) { return t.ativo; }).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
      if (!tipos.length) lista.appendChild(UI.el('li', { classe: 'muted', texto: 'Nenhum tipo criado.' }));
      tipos.forEach(function (t) {
        var meu = (est.usuario && t.criado_por === est.usuario.id) || (est.responsavel && est.responsavel.admin);
        lista.appendChild(UI.el('li', { classe: 'item-area tipo-ponto-item' }, [
          elMarcaPonto({ categoria: 'OUTRO', tipo_id: t.id, icone: t.icone, cor: t.cor }),
          UI.el('span', { classe: 'item-area-txt' }, [UI.el('strong', { texto: t.nome }), UI.el('small', { classe: 'muted', texto: 'Criado por ' + t.criado_por_nome })]),
          meu ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Editar', onclick: function () {
            abrirTipoPonto(t, function () { desenhar(); if (aoMudar) aoMudar(); });
          } }) : null,
          meu ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Deixar de usar', title: 'Some da lista de categorias; pontos já marcados continuam no mapa', onclick: async function () {
            if (!(await UI.confirmar({ titulo: 'Deixar de usar "' + t.nome + '"?', texto: 'O tipo some da lista de categorias. Os pontos já marcados com ele continuam no mapa, com o mesmo ícone.', ok: 'Deixar de usar', empilhar: true }))) return;
            try {
              var res = await C.rpc('salvar_tipo_ponto', { p_id: t.id, p_dados: { ativo: false } });
              est.tiposPonto.set(res.id, res);
              desenhar();
              if (aoMudar) aoMudar();
            } catch (e) { UI.aviso('Não foi possível alterar: ' + e.message, 'erro', 7000); }
          } }) : null,
        ]));
      });
    }
    desenhar();
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Ícones e tipos de ponto' }),
      UI.dica('Qualquer categoria pode ter o ícone e a cor trocados (vale para todas as operações). Os tipos criados só são alterados por quem criou ou por um administrador.'),
      UI.secao('Categorias', [fixas]),
      UI.secao('Tipos criados', [lista, UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: '＋ Novo tipo', onclick: function () {
        abrirTipoPonto(null, function () { desenhar(); if (aoMudar) aoMudar(); });
      } })]),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]), { empilhar: true, tamanho: 'largo' });
  }

  // Baixa do ponto (migração 064): concluído ou reaberto. Quem administra a operação; operação ativa.
  async function marcarPontoConcluido(d, concluido) {
    if (!est.op) return;
    try {
      var r = await C.rpc('marcar_ponto_concluido', { p_operacao: est.op.id, p_id: d.id, p_concluido: concluido });
      aplicarPontos([r]);
      UI.aviso(concluido ? 'Ponto marcado como concluído.' : 'Ponto reaberto.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem administra a operação pode mudar isto.' : (e.message || e), 'erro', 7000);
    }
  }

  function abrirPontoInt(id) {
    var p = est.pontosInt.get(id);
    if (!p) return;
    if (p.d.ulv) { abrirFichaDoUlv(p.d.vitima_id); return; }   // ULV de vítima: abre a ficha
    var d = p.d;
    var cat = catDoPonto(d);
    var alt = UI.el('span', { classe: 'muted', texto: 'consultando o modelo de terreno…' });
    var foto = d.foto_id && est.fotos.get(d.foto_id);
    var ativa = est.op.status === 'ativa';
    var editavel = podeAlterar();
    var fechar = UI.abrirModal(UI.el('div', { classe: 'detalhe-ponto' }, [
      cabecaDetalhe({
        marca: elMarcaPonto(d, { 'aria-hidden': 'true' }),
        tipo: 'Ponto de interesse · ' + cat.rotulo, titulo: d.titulo,
        extra: [editavel ? UI.el('button', { classe: 'btn btn-pequeno btn-renomear', type: 'button', id: 'ponto-renomear', title: 'Renomear o ponto', 'aria-label': 'Renomear o ponto', texto: '✎',
          onclick: function () { fechar(); renomearPonto(d); } }) : null],
      }),
      fatosDetalhe([
        ['Coordenadas', blocoCoordenadas(d.lat, d.lng), true],
        ['Altitude', alt],
        d.categoria === 'RISCO' ? ['Alarme de proximidade', 'raio de ' + Math.round(d.raio_m || RAIO_ALERTA_PADRAO) + ' m'] : null,
        d.categoria === 'BASE' ? ['Raio da base', Math.round(d.raio_m || RAIO_BASE_PADRAO) + ' m · chegada do grupo; dentro dele a trilha continua gravada, mas não aparece no mapa'] : null,
        ['Visível para', (d.visibilidade || visibilidadePadraoPonto(d.categoria)) === 'publico' ? 'Todos os participantes' : 'Responsáveis e quem receber'],
        ['Registrado', dataHoraCriacao(d.criado_em) + ' por ' + d.criado_por_nome],
        d.concluido_em ? ['Concluído', C.hora(d.concluido_em) + ' por ' + (d.concluido_por_nome || '—')] : null,
        d.relatado_por_nome ? ['Relatado por', d.relatado_por_nome + ' (participante)'] : null,
        d.atualizado_por_nome && d.atualizado_em !== d.criado_em ? ['Alterado', C.hora(d.atualizado_em) + ' por ' + d.atualizado_por_nome] : null,
      ]),
      d.descricao ? secaoDetalhe('Descrição', UI.el('p', { classe: 'detalhe-texto', texto: d.descricao })) : null,
      foto ? secaoDetalhe('Foto', UI.el('div', { classe: 'ponto-foto' }, [miniatura(foto, [foto.id])])) : null,
      rodapeDetalhe([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Ver no mapa', onclick: function () { fechar(); verPontoNoMapa(d); } }),
        ativa ? UI.el('button', { classe: 'btn', type: 'button', id: 'ponto-destino', texto: '🧭 Enviar como destino', onclick: function () { abrirEnviarDestino({ nome: d.titulo, lat: d.lat, lng: d.lng, ponto_id: d.id }); } }) : null,
        editavel ? UI.el('button', { classe: 'btn', type: 'button', id: 'ponto-editar', texto: 'Editar', onclick: function () { abrirFormPontoInt(d); } }) : null,
        ativa ? UI.el('button', { classe: 'btn', type: 'button', texto: foto ? 'Trocar foto' : 'Anexar foto', onclick: function () { fechar(); anexarFotoPonto(d); } }) : null,
        editavel && ativa ? UI.el('button', { classe: 'btn ' + (d.concluido_em ? '' : 'btn-ok'), type: 'button', id: 'ponto-concluir', texto: d.concluido_em ? 'Reabrir' : '✔ Marcar como concluído',
          onclick: function () { fechar(); marcarPontoConcluido(d, !d.concluido_em); } }) : null,
        window.Ferramentas ? UI.el('button', { classe: 'btn', type: 'button', id: 'ponto-aneis', texto: window.Ferramentas.temAneis(d.id) ? '◎ Tirar anéis de distância' : '◎ Anéis de distância',
          onclick: function () { fechar(); window.Ferramentas.alternarAneis({ id: d.id, lat: d.lat, lng: d.lng, nome: d.titulo }); } }) : null,
        editavel ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'ponto-excluir', texto: 'Excluir', onclick: function () { fechar(); excluirPontoInt(d); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]));
    altitudeEm(d.lat, d.lng).then(function (m) {
      alt.textContent = m == null ? 'indisponível (sem conexão com o modelo de terreno)' : '≈ ' + Math.round(m).toLocaleString('pt-BR') + ' m (modelo de terreno, aproximado)';
    });
  }

 function renomearPonto(d) {
    var campo = UI.el('input', { classe: 'campo', id: 'ponto-novo-nome', maxlength: '80', value: d.titulo, autofocus: true });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', texto: 'Salvar nome' });
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Renomear ponto' }),
      UI.campo('Nome do ponto', campo, { para: 'ponto-novo-nome' }),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var titulo = campo.value.replace(/\s+/g, ' ').trim();
      if (!titulo) { erro.textContent = 'Informe o nome do ponto.'; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        var res = await C.rpc('salvar_ponto', { p_operacao: est.op.id, p_id: d.id, p_dados: { titulo: titulo } });
        fechar();
        aplicarPontos([res]);
        UI.aviso('Ponto renomeado para "' + res.titulo + '".', 'ok');
      } catch (e) {
        btn.disabled = false;
        erro.textContent = e.message; erro.hidden = false;
      }
    });
    var fechar = UI.abrirModal(form);
  }

  function anexarFotoPonto(d) {
    abrirRegistrarFoto(async function (foto) {
      try {
        var res = await C.rpc('salvar_ponto', { p_operacao: est.op.id, p_id: d.id, p_dados: { foto_id: foto.id } });
        aplicarPontos([res]);
        UI.aviso('Foto anexada ao ponto "' + res.titulo + '".', 'ok');
      } catch (e) {
        UI.aviso('A foto foi salva, mas não foi anexada ao ponto: ' + e.message, 'erro', 8000);
      }
    });
  }

  async function excluirPontoInt(d) {
    var r = await UI.confirmar({
      titulo: 'Excluir o ponto "' + d.titulo + '"?',
      texto: 'O ponto some do mapa de todos os responsáveis. Uma foto anexada continua na galeria.',
      ok: 'Excluir ponto',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('excluir_ponto', { p_id: d.id });
      var p = est.pontosInt.get(d.id);
      if (p) tirarPontoInt(p);
      est.pontosInt.delete(d.id);
      renderizarAreas();
      conferirBasesTrilha();
      UI.aviso('Ponto excluído.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem marcou o ponto, quem criou a operação ou um administrador pode excluí-lo.' : e.message, 'erro', 7000);
    }
  }

  // Relato de um participante vira ponto de interesse (fica registrado quem relatou).
  function pontoDoRelato(m) {
    var mapa = { PISTA: 'VESTIGIO', VESTIGIO: 'VESTIGIO', OBJETO: 'VESTIGIO', OBSTACULO: 'RISCO', AJUDA: 'POSSIVEL_LOCALIZACAO', VITIMA: 'VITIMA_ENCONTRADA' };
    // Vítima: título e descrição neutros (pontos de interesse podem aparecer no mapa dos participantes).
    var vitima = m.categoria === 'VITIMA';
    abrirFormPontoInt({
      categoria: mapa[m.categoria] || 'OUTRO',
      titulo: vitima ? 'Vítima localizada' : resumir(m.texto, 80),
      descricao: vitima ? '' : m.texto,
      lat: m.lat, lng: m.lng,
      mensagem_id: m.id,
      relatado_por_nome: nomeDoParticipante(m.participante_id, m.remetente_nome),
    });
  }

  /* ---------- Destino (navegação do participante) -------------------- */
  function participantesNavegaveis() {
    return Array.from(est.participantes.values())
      .filter(function (p) { return !p.dados.removido && tipoDe(p.dados) !== 'responsavel'; })
      .sort(function (a, b) { return a.dados.nome.localeCompare(b.dados.nome, 'pt-BR'); });
  }

  // alvo: { nome, lat, lng, ponto_id?, setor_id?, participantes?: [ids pré-marcados], grupo_id?: grupo pré-escolhido }
  // "Pessoas": um destino para cada participante marcado (como antes).
  // "Grupo": um deslocamento do grupo inteiro (só o responsável do grupo ou todos
  // os membros), com base e prazo de retorno — gera os alertas automáticos.
  function abrirEnviarDestino(alvo) {
    if (!est.op || est.op.status !== 'ativa') return;
    var lista = participantesNavegaveis();
    var pre = new Set(alvo.participantes || []);
    var nome = UI.el('input', { classe: 'campo', id: 'destino-nome', maxlength: '80', value: alvo.nome || 'Destino' });
    var caixas = UI.el('div', { classe: 'lista-destino' }, lista.length ? lista.map(function (p) {
      var atual = est.destinos.get(p.id);
      return UI.el('label', { classe: 'linha-opcao' }, [
        UI.el('input', { type: 'checkbox', value: p.id, checked: pre.has(p.id) ? true : null }),
        ' ' + p.dados.nome + ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')',
        atual ? UI.el('small', { classe: 'muted', texto: ' — hoje indo para: ' + atual.nome }) : null,
      ]);
    }) : [UI.el('p', { classe: 'muted', texto: 'Nenhum participante ativo nesta operação.' })]);
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'destino-enviar', texto: 'Enviar destino' });
    var modos = UI.el('div', { classe: 'opcoes-modo', role: 'radiogroup', 'aria-label': 'Como o participante vai até lá' },
      Object.keys(window.Rotas.MODOS).map(function (k, i) {
        var m = window.Rotas.MODOS[k];
        return UI.el('label', { classe: 'opcao-modo' }, [
          UI.el('input', { type: 'radio', name: 'destino-modo', value: k, checked: i === 0 ? true : null }),
          UI.el('span', null, [UI.el('strong', { texto: m.icone + ' ' + m.rotulo }), UI.el('small', { texto: m.descricao })]),
        ]);
      }));

    // --- Para quem: pessoas ou um grupo ---
    var grupos = Array.from(est.grupos.values()).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
    var modoGrupo = Boolean(alvo.grupo_id && est.grupos.has(alvo.grupo_id));
    var abaPessoas = UI.el('button', { classe: 'btn', type: 'button', id: 'destino-aba-pessoas', texto: 'Pessoas' });
    var abaGrupo = UI.el('button', { classe: 'btn', type: 'button', id: 'destino-aba-grupo', texto: 'Grupo', disabled: est.semGrupos ? true : null });
    var blocoPessoas = UI.el('div', { classe: 'grupo' }, [
      UI.el('div', { classe: 'linha-rotulo' }, [UI.el('span', { classe: 'rotulo', texto: 'Pessoas' }),
        lista.length ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Marcar todos', onclick: function () { caixas.querySelectorAll('input').forEach(function (c) { c.checked = true; }); } }) : null]),
      caixas,
    ]);
    var selGrupo = UI.el('select', { classe: 'campo', id: 'destino-grupo' }, grupos.map(function (g) {
      var n = membrosAtivosCampo(g.id).length;
      return UI.el('option', { value: g.id, selected: g.id === alvo.grupo_id ? true : null, texto: g.nome + ' (' + n + ' membro' + (n === 1 ? '' : 's') + ' de campo)' });
    }));
    var publico = UI.el('div', { classe: 'opcoes-modo', role: 'radiogroup', 'aria-label': 'Quem do grupo recebe o destino' }, [
      UI.el('label', { classe: 'opcao-modo' }, [UI.el('input', { type: 'radio', name: 'destino-publico', value: 'todos', checked: true }),
        UI.el('span', null, [UI.el('strong', { texto: 'Todos os membros' }), UI.el('small', { texto: 'cada membro de campo vê o destino no celular' })])]),
      UI.el('label', { classe: 'opcao-modo' }, [UI.el('input', { type: 'radio', name: 'destino-publico', value: 'responsavel' }),
        UI.el('span', null, [UI.el('strong', { texto: 'Só o responsável do grupo' }), UI.el('small', { texto: 'quem tem o papel ★ no grupo leva a equipe' })])]),
    ]);
    var bases = Array.from(est.pontosInt.values()).map(function (x) { return x.d; }).filter(function (d) { return d.categoria === 'BASE'; });
    var selBase = UI.el('select', { classe: 'campo', id: 'destino-base' }, [UI.el('option', { value: '', texto: '— sem base (sem controle de retorno) —' })].concat(
      bases.map(function (b, i) { return UI.el('option', { value: b.id, selected: i === 0 ? true : null, texto: b.titulo + ' (raio ' + Math.round(b.raio_m || RAIO_BASE_PADRAO) + ' m)' }); })));
    var raioBase = UI.el('input', { classe: 'campo', id: 'destino-raio-base', type: 'number', min: '10', max: '5000', step: '10', inputmode: 'numeric' });
    var prazo = UI.el('input', { classe: 'campo', id: 'destino-prazo', type: 'number', min: '5', max: '720', step: '5', inputmode: 'numeric', value: '30' });
    function ajustarRaioBase() {
      var b = est.pontosInt.get(selBase.value);
      raioBase.value = String(Math.round((b && b.d.raio_m) || RAIO_BASE_PADRAO));
      raioBase.disabled = prazo.disabled = !selBase.value;
    }
    selBase.addEventListener('change', ajustarRaioBase);
    ajustarRaioBase();
    var prazosGrupo = camposPrazos(null);
    var blocoGrupo = UI.el('div', { classe: 'bloco-destino-grupo' }, grupos.length ? [
      UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'destino-grupo', texto: 'Grupo' }), selGrupo]),
      UI.el('div', { classe: 'grupo' }, [UI.el('span', { classe: 'rotulo', texto: 'Quem recebe o destino' }), publico]),
      UI.el('fieldset', { classe: 'bloco-form' }, [
        UI.el('legend', { texto: 'Retorno à base' }),
        UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'destino-base', texto: 'Base' }), selBase,
          bases.length ? null : UI.el('small', { classe: 'muted', texto: 'Nenhuma base marcada: use Ferramentas → Marcar ponto de interesse → "Base da operação".' })]),
        UI.el('div', { classe: 'grupo-duplo' }, [
          UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'destino-raio-base', texto: 'Na base quando estiver a até (m)' }), raioBase]),
          UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'destino-prazo', texto: 'Voltar em até (min) depois da busca' }), prazo]),
        ]),
      ]),
      UI.el('fieldset', { classe: 'bloco-form' }, [
        UI.el('legend', { texto: 'Horários combinados (opcional)' }),
        prazosGrupo.el,
      ]),
    ] : [UI.el('p', { classe: 'muted', texto: 'Nenhum grupo nesta operação. Crie em Ferramentas → Grupos.' })]);
    function mostrarModo() {
      abaPessoas.className = 'btn' + (!modoGrupo ? ' btn-ativo' : '');
      abaGrupo.className = 'btn' + (modoGrupo ? ' btn-ativo' : '');
      abaPessoas.setAttribute('aria-pressed', String(!modoGrupo));
      abaGrupo.setAttribute('aria-pressed', String(modoGrupo));
      blocoPessoas.hidden = modoGrupo;
      blocoGrupo.hidden = !modoGrupo;
      btn.textContent = modoGrupo ? 'Enviar ao grupo' : 'Enviar destino';
      erro.hidden = true;
    }
    abaPessoas.addEventListener('click', function () { modoGrupo = false; mostrarModo(); });
    abaGrupo.addEventListener('click', function () { modoGrupo = true; mostrarModo(); });

    var traj = window.Rotas.temTrajeto(alvo);
    var rotaTraj = traj ? window.Rotas.deTracado(alvo.trajeto, { modo: 'a_pe' }) : null;
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: traj ? 'Enviar trajeto' : 'Enviar destino' },
        [UI.dica(traj
          ? 'O celular mostra a linha desenhada (' + window.Rotas.formatarDistancia(rotaTraj.distancia_m) + ', ' + rotaTraj.passos.filter(function (x) { return x.tipo === 'curva'; }).length + ' curva(s)) e guia a pessoa do início ao fim.'
          : 'O celular mostra o destino no mapa, a distância em linha reta e a direção. ' + C.coord(alvo.lat) + ', ' + C.coord(alvo.lng) + '.')]),
      UI.secao(null, [
        UI.campo(traj ? 'Nome do trajeto' : 'Nome do destino', nome, { para: 'destino-nome', dica: 'É o nome que aparece no celular de quem recebe.' }),
        UI.campo(traj ? 'Como vão percorrer' : 'Rota até lá', modos, { dica: traj ? 'Serve para estimar o tempo.' : 'O celular calcula a rota por ruas, caminhos e trilhas.' }),
      ]),
      UI.secao('Para quem', [
        UI.el('div', { classe: 'abas', role: 'group', 'aria-label': 'Enviar para' }, [abaPessoas, abaGrupo]),
        blocoPessoas,
        blocoGrupo,
      ]),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    mostrarModo();
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var ids = Array.from(caixas.querySelectorAll('input:checked')).map(function (c) { return c.value; });
      var modoSel = (form.querySelector('input[name="destino-modo"]:checked') || {}).value || 'a_pe';
      var n = nome.value.replace(/\s+/g, ' ').trim();
      if (!n) { erro.textContent = 'Informe o nome do destino.'; erro.hidden = false; return; }
      if (modoGrupo) {
        enviarDestinoAoGrupo({ form: form, btn: btn, erro: erro, fechar: function () { fechar(true); if (alvo.aoEnviar) alvo.aoEnviar({ nome: n, grupo_id: selGrupo.value || null, participantes: [] }); }, alvo: alvo, nome: n, modo: modoSel,
          grupo: selGrupo.value, publico: (form.querySelector('input[name="destino-publico"]:checked') || {}).value || 'todos',
          base: selBase.value || null, raio: Number(raioBase.value), prazo: Number(prazo.value), prazos: prazosGrupo });
        return;
      }
      if (!ids.length) { erro.textContent = 'Escolha pelo menos um participante.'; erro.hidden = false; return; }
      btn.disabled = true;
      var ok = 0, falhas = [];
      for (var i = 0; i < ids.length; i++) {
        try {
          var args = { p_participante: ids[i], p_nome: n, p_lat: alvo.lat, p_lng: alvo.lng, p_ponto: alvo.ponto_id || null, p_modo: modoSel };
          var d;
          try {
            d = traj ? await C.rpc('definir_destino_trajeto', { p_participante: ids[i], p_nome: n, p_trajeto: alvo.trajeto, p_modo: modoSel })
              : await C.rpc('definir_destino', args);
          } catch (e1) {
            if (e1.codigo !== 'funcao_ausente') throw e1;
            if (traj) { var e2 = new Error('O banco ainda não tem a migração 030 (trajeto desenhado como destino).'); e2.parar = true; throw e2; }
            delete args.p_modo;   // banco sem a migração 005: envia sem o modo
            d = await C.rpc('definir_destino', args);
          }
          est.destinos.set(d.participante_id, d);
          ok++;
        } catch (e) {
          if (e.parar) { erro.textContent = e.message; erro.hidden = false; btn.disabled = false; return; }
          var p = est.participantes.get(ids[i]);
          falhas.push((p ? p.dados.nome : '?') + ': ' + e.message);
        }
      }
      fechar(true);
      if (ok && alvo.aoEnviar) alvo.aoEnviar({ nome: n, grupo_id: null, participantes: ids });
      else if (!ok && alvo.aoCancelar) alvo.aoCancelar();   // nada enviado: o desenho continua
      if (ok) UI.aviso((traj ? 'Trajeto "' : 'Destino "') + n + '" enviado a ' + ok + ' participante(s). ' + (traj ? 'Eles seguem a linha desenhada no celular.' : 'Eles veem a distância e a direção no celular.'), 'ok', 7000);
      if (falhas.length) UI.aviso('Não enviado para ' + falhas.join('; '), 'erro', 10000);
      if (est.selecionado) atualizarFicha();
    });
    var fechar = UI.abrirModal(form, { aoFechar: function (v) { if (!v && alvo.aoCancelar) alvo.aoCancelar(); } });
  }

  // Deslocamento de um grupo inteiro (migração 010): numa transação só, o servidor
  // cria a missão, envia o destino a quem deve receber e passa a acompanhar todos.
  async function enviarDestinoAoGrupo(o) {
    o.erro.hidden = true;
    if (!o.grupo) { o.erro.textContent = 'Escolha o grupo.'; o.erro.hidden = false; return; }
    if (o.base && !(o.raio >= 10 && o.raio <= 5000)) { o.erro.textContent = 'Raio de chegada à base: de 10 m a 5.000 m.'; o.erro.hidden = false; return; }
    if (o.base && !(o.prazo >= 5 && o.prazo <= 720)) { o.erro.textContent = 'Tempo para voltar: de 5 a 720 minutos.'; o.erro.hidden = false; return; }
    var dadosPrazos = null;
    if (o.prazos) {
      try { dadosPrazos = o.prazos.ler(); } catch (e0) { o.erro.textContent = e0.message; o.erro.hidden = false; return; }
      if (o.prazos.vazio(dadosPrazos)) dadosPrazos = null;
    }
    o.btn.disabled = true;
    try {
      var traj = window.Rotas.temTrajeto(o.alvo);
      var r = traj
        ? await C.rpc('enviar_trajeto_grupo', {
          p_grupo: o.grupo, p_nome: o.nome, p_trajeto: o.alvo.trajeto, p_publico: o.publico, p_modo: o.modo,
          p_setor: o.alvo.setor_id || null, p_base: o.base, p_raio_base_m: o.base ? o.raio : null, p_prazo_min: o.base ? o.prazo : 30,
        }, 20000)
        : await C.rpc('enviar_destino_grupo', {
          p_grupo: o.grupo, p_nome: o.nome, p_lat: o.alvo.lat, p_lng: o.alvo.lng, p_publico: o.publico, p_modo: o.modo,
          p_setor: o.alvo.setor_id || null, p_ponto: o.alvo.ponto_id || null,
          p_base: o.base, p_raio_base_m: o.base ? o.raio : null, p_prazo_min: o.base ? o.prazo : 30,
        }, 20000);
      o.fechar();
      var g = est.grupos.get(o.grupo);
      UI.aviso('Destino "' + o.nome + '" enviado ao grupo ' + (g ? g.nome : '') + ': ' + r.destinatarios + ' recebe(m) no celular, ' +
        r.acompanhados + ' acompanhado(s).' + (o.base ? ' Voltar em até ' + o.prazo + ' min depois de finalizar a busca.' : ' Sem base: não há controle de retorno.'), 'ok', 10000);
      // Prazos combinados: a missão já existe; uma falha aqui não desfaz o envio (nem o repete)
      if (dadosPrazos && r.missao && r.missao.id) {
        try {
          var mp = await C.rpc('definir_prazos_missao', { p_missao: r.missao.id, p_dados: dadosPrazos });
          if (mp && mp.id) est.missoes.set(mp.id, mp);
          UI.aviso('Horários combinados registrados' + (dadosPrazos.inicio_combinado_em ? ': iniciar até ' + C.hora(dadosPrazos.inicio_combinado_em, false) : '') +
            (dadosPrazos.retorno_combinado_em ? (dadosPrazos.inicio_combinado_em ? ', ' : ': ') + 'retornar até ' + C.hora(dadosPrazos.retorno_combinado_em, false) : '') + '.', 'ok', 8000);
        } catch (e3) {
          UI.aviso('O destino foi enviado, mas os horários combinados NÃO foram gravados: ' + erroPrazos(e3) +
            ' Abra Deslocamentos de grupos → ⏱ Prazos para tentar de novo.', 'erro', 15000);
        }
      }
      agendarAreas();
      agendarMissoes();
    } catch (e) {
      o.erro.textContent = e.codigo === 'funcao_ausente'
        ? (window.Rotas.temTrajeto(o.alvo) ? 'O banco ainda não tem a migração 030 (trajeto desenhado como destino).' : 'O servidor ainda não tem os deslocamentos de grupos (execute a migração 010 no Supabase).')
        : 'Não foi possível enviar: ' + e.message;
      o.erro.hidden = false;
      o.btn.disabled = false;
    }
  }

  // Escolher o destino: um ponto de interesse ou um local tocado no mapa.
  function escolherDestino(participantes, grupoId) {
    var pontos = Array.from(est.pontosInt.values()).map(function (p) { return p.d; });
    var setores = Array.from(est.setores.values()).map(function (s) { return s.d; });
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Enviar destino' }, [UI.dica('Escolha um setor, um ponto de interesse ou toque no mapa.')]),
      UI.el('div', { classe: 'acoes-linha acoes-iguais' }, [
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'destino-no-mapa', texto: 'Escolher no mapa', onclick: function () {
          fechar(); iniciarDesenho('destino', { participantes: participantes || [], grupo_id: grupoId || null });
        } }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'destino-desenhar-trajeto', texto: '✎ Desenhar o trajeto', title: 'A equipe segue a linha que você desenhar',
          onclick: function () { fechar(); iniciarDesenhoTrajeto(participantes, grupoId); } }),
      ]),
      UI.el('div', { classe: 'form-colunas' }, [
        UI.secao('Setores', [setores.length ? UI.el('ul', { classe: 'lista-areas lista-escolha' }, setores.map(function (d) {
          return UI.el('li', null, [UI.el('button', { classe: 'item-area', type: 'button', onclick: function () {
            var c = centroSetor(d);
            fechar(); abrirEnviarDestino({ nome: 'Setor ' + d.nome, lat: c[0], lng: c[1], setor_id: d.id, participantes: participantes, grupo_id: grupoId });
          } }, [UI.el('span', { classe: 'chip-cor', style: 'background:' + d.cor }),
            UI.el('span', { classe: 'item-area-txt' }, [UI.el('strong', { texto: 'Setor ' + d.nome }), UI.el('small', { classe: 'muted', texto: (situacaoSetor(d.status) || STATUS_SETOR.pendente).rotulo })])])]);
        })) : UI.el('p', { classe: 'muted', texto: 'Nenhum setor.' })], { dica: 'O centro do setor é o destino.' }),
        UI.secao('Pontos de interesse', [pontos.length ? UI.el('ul', { classe: 'lista-areas lista-escolha' }, pontos.map(function (d) {
          var cat = catDoPonto(d);
          return UI.el('li', null, [UI.el('button', { classe: 'item-area', type: 'button', onclick: function () {
            fechar(); abrirEnviarDestino({ nome: d.titulo, lat: d.lat, lng: d.lng, ponto_id: d.id, participantes: participantes, grupo_id: grupoId });
          } }, [elMarcaPonto(d),
            UI.el('span', { classe: 'item-area-txt' }, [UI.el('strong', { texto: d.titulo }), UI.el('small', { classe: 'muted', texto: cat.rotulo })])])]);
        })) : UI.el('p', { classe: 'muted', texto: 'Nenhum ponto marcado.' })]),
      ]),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } })]),
    ]));
  }

  async function encerrarDestinoPainel(d) {
    var r = await UI.confirmar({ titulo: 'Cancelar o destino?', texto: 'O participante deixa de ver o destino "' + d.nome + '".', ok: 'Cancelar destino', perigo: true });
    if (!r) return;
    try {
      await C.rpc('encerrar_destino', { p_destino: d.id });
      est.destinos.delete(d.participante_id);
      if (est.selecionado) atualizarFicha();
      UI.aviso('Destino cancelado.', 'ok');
    } catch (e) { UI.aviso(e.message, 'erro'); }
  }

  // Destino de grupo (deslocamento): cancela o deslocamento para TODOS os membros (é o que foi enviado).
  // Destino de um participante: cancela só para ele.
  async function cancelarDestinoFicha(d) {
    var m = d.missao_id ? est.missoes.get(d.missao_id) : null;
    if (!m) return encerrarDestinoPainel(d);
    var r = await UI.confirmar({
      titulo: 'Cancelar o deslocamento de ' + m.grupo_nome + '?',
      texto: 'O destino "' + d.nome + '" é do grupo inteiro: some do celular de todos os membros e não há mais alertas de retorno deste deslocamento.',
      ok: 'Cancelar para o grupo', perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('encerrar_missao', { p_missao: m.id });
      UI.aviso('Destino cancelado para o grupo ' + m.grupo_nome + '.', 'ok');
      agendarMissoes();
      agendarAreas();
      if (est.selecionado) atualizarFicha();
    } catch (e) { UI.aviso(e.message, 'erro'); }
  }

  // Na ficha aberta: linha tracejada do participante até o destino dele.
  function desenharLinhaDestino() {
    if (est.linhaDestino) { est.linhaDestino.remove(); est.linhaDestino = null; }
    if (est.marcaDestino) { est.marcaDestino.remove(); est.marcaDestino = null; }
    var d0 = est.mapa && est.selecionado && !$('ficha').hidden ? est.destinos.get(est.selecionado) : null;
    if (!d0) limparRotaFicha();
    if (!est.mapa || !est.selecionado || $('ficha').hidden) return;
    var d = est.destinos.get(est.selecionado);
    if (!d) return;
    est.marcaDestino = L.marker([d.lat, d.lng], {
      icon: L.divIcon({ className: 'mk-destino-wrap', html: '<div class="mk-destino">🧭</div>', iconSize: [0, 0] }),
      interactive: false, keyboard: false, zIndexOffset: 400,
    }).addTo(est.mapa);
    var p = est.participantes.get(est.selecionado);
    var pos = p && posicaoAtual(p);
    if (pos) est.linhaDestino = L.polyline([[pos.lat, pos.lng], [d.lat, d.lng]], { color: '#facc15', weight: 2, dashArray: '4 8', opacity: 0.6, interactive: false }).addTo(est.mapa);
    if (pos) rotaDaFicha(est.selecionado, d, pos);
  }

  /* ---------- Rota por caminhos reais (ficha) ------------------------- */
  // A ficha mostra a rota calculada da posição do participante até o destino dele
  // (mesmo serviço e mesmo modo que o celular dele usa). Recalcula se ele andar
  // mais de 100 m ou a cada 5 min.
  function rotaDaFicha(pid, d, pos) {
    var modo = d.modo || 'a_pe';
    var chave = d.id + ':' + modo;
    var c = est.rotasFicha.get(chave);
    var longe = c && c.origem && window.GPS.distancia(c.origem[0], c.origem[1], pos.lat, pos.lng) > 100;
    var velha = c && Date.now() - c.em > 5 * 60000;
    if (!c || ((longe || velha) && !c.calculando && Date.now() - c.em > 30000)) {
      c = { calculando: true, em: Date.now(), origem: [pos.lat, pos.lng], rota: c ? c.rota : null, erro: null };
      est.rotasFicha.set(chave, c);
      window.Rotas.paraDestino(d, { origem: [pos.lat, pos.lng], modo: modo }).then(function (r) {
        c.calculando = false;
        c.em = Date.now();
        if (r.ok) { c.rota = r.rota; c.erro = null; } else { c.erro = r.mensagem; }
        if (est.selecionado === pid && !$('ficha').hidden) { est.rotaFichaChave = null; desenharRotaFicha(chave, c); atualizarResumoRotaFicha(c); }
      });
    }
    desenharRotaFicha(chave, c);
    atualizarResumoRotaFicha(c);
  }

  function desenharRotaFicha(chave, c) {
    if (!est.mapa) return;
    if (!est.camadaRotaFicha) est.camadaRotaFicha = L.layerGroup().addTo(est.mapa);
    var marca = chave + ':' + (c.rota ? c.rota.calculada_em : '');
    if (est.rotaFichaChave === marca) return;
    est.rotaFichaChave = marca;
    est.camadaRotaFicha.clearLayers();
    if (c.rota) window.Rotas.desenhar(est.camadaRotaFicha, c.rota, { peso: 4 });
  }

  function atualizarResumoRotaFicha(c) {
    var el = $('ficha-rota');
    if (!el) return;
    var txt = c.rota ? window.Rotas.resumo(c.rota) + (c.calculando ? ' (atualizando…)' : '') +
      (c.rota.avisos && c.rota.avisos.length ? ' · ' + c.rota.avisos.join(' ') : '')
      : c.calculando ? 'Calculando a rota por caminhos…' : 'Rota por caminhos indisponível: ' + (c.erro || '') ;
    if (el.textContent !== txt) el.textContent = txt;
    el.hidden = false;
  }

  function limparRotaFicha() {
    if (est.camadaRotaFicha) est.camadaRotaFicha.clearLayers();
    est.rotaFichaChave = null;
    var el = $('ficha-rota');
    if (el) el.hidden = true;
  }

  /* ---------- Rota até um participante (ir até a pessoa ou mandar apoio) ---------- */
  // Parte da minha localização (GPS deste aparelho), de uma base ou da posição de outro
  // participante e vai até a última posição da pessoa. Enquanto estiver ligada, recalcula
  // quando um dos dois anda mais de 60 m (no máximo a cada 30 s). Sem internet para a rota
  // por caminhos, mostra a linha reta com a distância.
  function abrirRotaAte(pid) {
    var p = est.participantes.get(pid);
    if (!p || !est.op) return;
    var pos = posicaoAtual(p);
    if (!pos) { UI.aviso('Ainda não há posição de ' + nomeExibido(p) + ' para traçar a rota.', 'erro'); return; }
    var bases = Array.from(est.pontosInt.values()).map(function (x) { return x.d; }).filter(function (d) { return d.categoria === 'BASE'; });
    var outros = Array.from(est.participantes.values()).filter(function (q) {
      return q.id !== pid && !q.dados.removido && !ehEu(q) && posicaoAtual(q);
    }).sort(function (a, b) { return nomeExibido(a).localeCompare(nomeExibido(b), 'pt-BR'); });
    var anterior = est.rotaApoio && est.rotaApoio.alvo === pid ? est.rotaApoio : null;
    var sel = UI.el('select', { classe: 'campo', id: 'rota-ate-origem' }, [UI.el('option', { value: 'gps', texto: 'Minha localização (GPS deste aparelho)' })]
      .concat(bases.map(function (b) { return UI.el('option', { value: 'base:' + b.id, texto: 'Base: ' + b.titulo }); }))
      .concat(outros.map(function (q) { return UI.el('option', { value: 'p:' + q.id, texto: nomeExibido(q) + ' (posição atual)' }); })));
    if (anterior) sel.value = anterior.origem;
    var modos = UI.el('div', { classe: 'opcoes-modo', role: 'radiogroup', 'aria-label': 'Como vai até lá' },
      Object.keys(window.Rotas.MODOS).map(function (k, i) {
        var m = window.Rotas.MODOS[k];
        return UI.el('label', { classe: 'opcao-modo' }, [
          UI.el('input', { type: 'radio', name: 'rota-ate-modo', value: k, checked: (anterior ? anterior.modo === k : i === 0) ? true : null }),
          UI.el('span', null, [UI.el('strong', { texto: m.icone + ' ' + m.rotulo }), UI.el('small', { texto: m.descricao })]),
        ]);
      }));
    var idade = Date.now() - pos.t;
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Rota até ' + nomeExibido(p) },
        [UI.dica('Última posição às ' + C.hora(p.dados.ultima_posicao_em, false) + ' (' + C.idade(p.dados.ultima_posicao_em) + ').' +
          (idade > 5 * 60000 ? ' Posição antiga: a pessoa pode estar sem sinal; a rota vai até onde foi vista por último.' : ' A rota acompanha a pessoa enquanto ela anda.'))]),
      UI.campo('Saindo de', sel, { para: 'rota-ate-origem', largo: true }),
      UI.campo('Como vai', modos, { largo: true }),
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }),
        est.op.status === 'ativa' ? UI.el('button', { classe: 'btn', type: 'button', id: 'rota-ate-enviar', texto: 'Mandar alguém até ela',
          title: 'Envia a posição atual da pessoa como destino para outra pessoa ou grupo',
          onclick: function () { abrirEnviarDestino({ nome: 'Apoio a ' + nomeCurto(p), lat: pos.lat, lng: pos.lng }); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'rota-ate-tracar', texto: 'Traçar rota' }),
      ]),
    ]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var modo = (form.querySelector('input[name="rota-ate-modo"]:checked') || {}).value || 'a_pe';
      fechar();
      iniciarRotaApoio(pid, sel.value, modo);
    });
    var fechar = UI.abrirModal(form);
  }

  function iniciarRotaApoio(pid, origem, modo) {
    pararRotaApoio();
    if (!$('ficha').hidden) fecharFicha();   // o mapa fica livre para a rota (a barra embaixo mostra o resumo)
    est.rotaApoio = { alvo: pid, origem: origem, modo: modo, rota: null, erro: null, calculando: false, em: 0, ultO: null, ultA: null, primeira: true };
    if (est.mapa && !est.camadaRotaApoio) est.camadaRotaApoio = L.layerGroup().addTo(est.mapa);
    est.timerRotaApoio = setInterval(function () { atualizarRotaApoio(false); }, 15000);
    atualizarRotaApoio(true);
  }

  function pararRotaApoio() {
    clearInterval(est.timerRotaApoio);
    est.timerRotaApoio = null;
    est.rotaApoio = null;
    if (est.camadaRotaApoio) est.camadaRotaApoio.clearLayers();
    var b = $('barra-apoio');
    if (b) b.hidden = true;
  }

  function origemRotaApoio(r) {
    if (r.origem === 'gps') {
      return obterMinhaPosicao().then(function (o) {
        return o.ok ? { ok: true, lat: o.lat, lng: o.lng, rotulo: 'sua localização' } : { ok: false, motivo: 'sua localização: ' + o.motivo };
      });
    }
    if (r.origem.indexOf('base:') === 0) {
      var b = est.pontosInt.get(r.origem.slice(5));
      return Promise.resolve(b ? { ok: true, lat: b.d.lat, lng: b.d.lng, rotulo: 'base ' + b.d.titulo } : { ok: false, motivo: 'a base foi removida' });
    }
    var q = est.participantes.get(r.origem.slice(2));
    var qp = q && posicaoAtual(q);
    return Promise.resolve(qp ? { ok: true, lat: qp.lat, lng: qp.lng, rotulo: nomeExibido(q) } : { ok: false, motivo: 'sem posição de quem sai' });
  }

  async function atualizarRotaApoio(forcar) {
    var r = est.rotaApoio;
    if (!r || r.calculando) return;
    var p = est.participantes.get(r.alvo);
    var a = p && !p.dados.removido ? posicaoAtual(p) : null;
    if (!a) { pararRotaApoio(); UI.aviso('Rota encerrada: a pessoa saiu da operação ou está sem posição.', 'erro'); return; }
    r.calculando = true;
    var o = await origemRotaApoio(r);
    if (est.rotaApoio !== r) return;
    r.calculando = false;
    if (!o.ok) { r.erro = 'Não foi possível obter a origem (' + o.motivo + ').'; renderizarBarraApoio(); return; }
    r.origemRotulo = o.rotulo;
    var dist = function (x, y) { return window.GPS.distancia(x[0], x[1], y[0], y[1]); };
    var andou = !r.ultO || dist(r.ultO, [o.lat, o.lng]) > 60 || dist(r.ultA, [a.lat, a.lng]) > 60;
    if (!forcar && (!andou || Date.now() - r.em < 30000)) { renderizarBarraApoio(); return; }
    r.calculando = true;
    renderizarBarraApoio();
    var res = await window.Rotas.calcular({ origem: [o.lat, o.lng], destino: [a.lat, a.lng], modo: r.modo });
    if (est.rotaApoio !== r) return;   // parada enquanto calculava
    r.calculando = false;
    r.em = Date.now();
    r.ultO = [o.lat, o.lng];
    r.ultA = [a.lat, a.lng];
    r.reta = Math.round(dist(r.ultO, r.ultA));
    if (res.ok) { r.rota = res.rota; r.erro = null; } else { r.rota = null; r.erro = res.mensagem; }
    desenharRotaApoio(r);
    if (r.primeira) { r.primeira = false; verRotaApoio(); }
    renderizarBarraApoio();
  }

  function desenharRotaApoio(r) {
    if (!est.mapa) return;
    if (!est.camadaRotaApoio) est.camadaRotaApoio = L.layerGroup().addTo(est.mapa);
    var g = est.camadaRotaApoio;
    if (r.rota) window.Rotas.desenhar(g, r.rota, { peso: 5 });
    else {
      g.clearLayers();   // sem rota por caminhos: linha reta tracejada
      L.polyline([r.ultO, r.ultA], { color: '#2563eb', weight: 3, dashArray: '6 8', opacity: 0.9, interactive: false, className: 'rota-apoio-reta' }).addTo(g);
    }
    L.circleMarker(r.ultO, { radius: 6, color: '#0b1220', weight: 2, fillColor: '#93c5fd', fillOpacity: 1, interactive: false, className: 'rota-apoio-origem' }).addTo(g);
  }

  function verRotaApoio() {
    var r = est.rotaApoio;
    if (!r || !est.mapa || !r.ultO) return;
    var pts = r.rota ? r.rota.geometria.slice() : [];
    pts.push(r.ultO, r.ultA);
    est.mapa.fitBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 17 });
    if (!$('ficha').hidden) fecharFicha();
    if (telaPequena()) fecharCentral();
  }

  function renderizarBarraApoio() {
    var r = est.rotaApoio, barra = $('barra-apoio');
    if (!barra) return;
    // × fecha só a barra desta rota; uma rota nova (outro objeto) mostra a barra de novo
    if (!r || r === est.rotaApoioFechada) { barra.hidden = true; return; }
    var p = est.participantes.get(r.alvo);
    var vista = p ? C.paraMs(p.dados.ultima_posicao_em) : 0;
    var velha = vista && Date.now() - vista > 5 * 60000;
    var partes = [];
    if (r.rota) partes.push(window.Rotas.resumo(r.rota));
    else if (r.ultO) partes.push('Linha reta: ' + window.Rotas.formatarDistancia(r.reta) + (r.erro ? ' (rota por caminhos indisponível: ' + r.erro + ')' : ''));
    else if (r.erro) partes.push(r.erro);
    if (r.calculando) partes.push(r.ultO ? 'atualizando…' : 'calculando…');
    if (p) partes.push((velha ? '⚠ posição dela de ' : 'posição dela às ') + C.hora(p.dados.ultima_posicao_em, false) + (velha ? ' (' + C.idade(p.dados.ultima_posicao_em) + ', pode estar sem sinal)' : ''));
    var txt = $('barra-apoio-texto');
    txt.innerHTML = '';
    txt.appendChild(UI.el('strong', { texto: 'Rota até ' + (p ? nomeExibido(p) : '?') + (r.origemRotulo ? ' (de ' + r.origemRotulo + ')' : '') + ': ' }));
    txt.appendChild(document.createTextNode(partes.join(' · ')));
    barra.classList.toggle('desatualizada', Boolean(velha || r.erro));
    var g = $('barra-apoio-google');
    if (r.ultA) { g.href = window.Rotas.linkGoogle(r.ultA, r.modo); g.hidden = false; } else g.hidden = true;
    barra.hidden = false;
  }

  /* ---------- Lista de setores e pontos ------------------------------ */
  function abrirAreas() {
    if (!est.op) return;
    fecharCentral();
    if (telaPequena() && !$('ficha').hidden) fecharFicha();
    fecharMenu(false);
    $('painel-areas').hidden = false;
    document.body.classList.add('areas-aberta');
    renderizarAreas();
  }

  function fecharAreas() {
    var c = $('painel-areas');
    if (!c || c.hidden) return;
    c.hidden = true;
    document.body.classList.remove('areas-aberta');
  }

  function renderizarAreas() {
    var ulS = $('lista-setores'), ulP = $('lista-pontos-int');
    if (!ulS) return;
    $('qtd-setores').textContent = String(est.setores.size);
    $('qtd-pontos-int').textContent = String(est.pontosInt.size);
    $('qtd-trilhas').textContent = String(est.trilhasManuais.size);
    $('qtd-trilhas-gps').textContent = String(participantesComTrilha().length);
    if ($('painel-areas').hidden) return;
    var editavel = podeAlterar();
    ['areas-novo-setor', 'areas-novo-ponto'].forEach(function (i) { $(i).hidden = !editavel; });
    $('areas-nova-trilha').hidden = !editavel || est.semTrilhasManuais;
    renderizarListaTrilhas();
    renderizarListaTrilhasGps();
    ulS.innerHTML = '';
    $('setores-vazio').hidden = est.setores.size > 0;
    est.setores.forEach(function (s) {
      var d = s.d;
      ulS.appendChild(UI.el('li', null, [UI.el('button', { classe: 'item-area', type: 'button', 'data-setor': d.id, onclick: function () { abrirSetor(d.id); } }, [
        UI.el('span', { classe: 'chip-cor', style: 'background:' + d.cor }),
        UI.el('span', { classe: 'item-area-txt' }, [
          UI.el('strong', { texto: d.nome }),
          UI.el('small', { classe: 'muted', texto: nomeResponsavelSetor(d) + ' · ' + formatarArea(areaSetorM2(d)) }),
          (function () {
            var r = resumoPermanenciaSetor(d.id);
            return r ? UI.el('small', { classe: 'permanencia-setor' + (r.acima ? ' acima' : ''), texto: '⏱ ' + r.texto }) : null;
          })(),
        ]),
        UI.el('span', { classe: 'selo ' + situacaoSetor(d.status).selo, texto: situacaoSetor(d.status).rotulo }),
      ])]));
    });
    ulP.innerHTML = '';
    $('pontos-int-vazio').hidden = est.pontosInt.size > 0;
    // Seleção para excluir vários de uma vez (ULV das vítimas fica de fora: é da ficha da vítima)
    var sel = editavel ? est.selPontos : null;
    if (!editavel) est.selPontos = null;
    $('areas-selecionar-pontos').hidden = !editavel || !est.pontosInt.size;
    $('areas-selecionar-pontos').setAttribute('aria-pressed', String(Boolean(sel)));
    $('areas-selecionar-pontos').textContent = sel ? '✕ Cancelar seleção' : '☑ Selecionar para excluir';
    $('barra-selecao-pontos').hidden = !sel;
    if (sel) {
      sel.forEach(function (id) { if (!est.pontosInt.has(id)) sel.delete(id); });
      var total = 0; est.pontosInt.forEach(function (p, id) { if (id.indexOf('ulv:') !== 0) total++; });
      $('pontos-sel-qtd').textContent = sel.size + (sel.size === 1 ? ' marcado' : ' marcados');
      $('pontos-sel-todos').checked = total > 0 && sel.size === total;
      $('pontos-excluir-sel').disabled = !sel.size;
    }
    est.pontosInt.forEach(function (p) {
      var d = p.d;
      var cat = catDoPonto(d);
      var marcavel = sel && !d.ulv;
      var cb = marcavel ? UI.el('input', { type: 'checkbox', classe: 'sel-ponto', 'aria-label': 'Marcar ' + d.titulo, checked: sel.has(d.id) ? true : null }) : null;
      if (cb) cb.addEventListener('change', function () { if (cb.checked) sel.add(d.id); else sel.delete(d.id); renderizarAreas(); });
      ulP.appendChild(UI.el('li', { classe: marcavel ? 'item-com-selecao' : null }, [cb, UI.el('button', { classe: 'item-area', type: 'button', 'data-ponto': d.id, onclick: function () {
        if (marcavel) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); return; }
        abrirPontoInt(d.id);
      } }, [
        elMarcaPonto(d),
        UI.el('span', { classe: 'item-area-txt' }, [
          UI.el('strong', { texto: d.titulo }),
          UI.el('small', { classe: 'muted', texto: cat.rotulo + ' · ' + C.hora(d.criado_em, false) + ' · ' + d.criado_por_nome }),
        ]),
      ])]));
    });
  }

  async function excluirPontosSelecionados() {
    var sel = est.selPontos;
    if (!sel || !sel.size || !podeAlterar()) return;
    var ids = Array.from(sel);
    var nomes = ids.map(function (id) { var p = est.pontosInt.get(id); return p ? p.d.titulo : ''; }).filter(Boolean);
    var r = await UI.confirmar({
      titulo: 'Excluir ' + ids.length + (ids.length === 1 ? ' ponto' : ' pontos') + ' de interesse?',
      texto: nomes.slice(0, 8).join(', ') + (nomes.length > 8 ? '…' : '') + '. Eles somem do mapa de todos os responsáveis. Fotos anexadas continuam na galeria.',
      ok: 'Excluir ' + ids.length, perigo: true,
    });
    if (!r) return;
    try {
      var res;
      try { res = await C.rpc('excluir_pontos', { p_ids: ids }, 60000); }
      catch (e1) {
        if (e1.codigo !== 'funcao_ausente') throw e1;
        // banco sem a 072: um por vez
        res = { excluidos: 0, sem_permissao: 0 };
        for (var i = 0; i < ids.length; i++) {
          try { await C.rpc('excluir_ponto', { p_id: ids[i] }); res.excluidos++; } catch (e2) { res.sem_permissao++; }
        }
      }
      est.selPontos = null;
      await carregarAreas();
      conferirBasesTrilha();
      UI.aviso(res.excluidos + (res.excluidos === 1 ? ' ponto excluído.' : ' pontos excluídos.') +
        (res.sem_permissao ? ' ' + res.sem_permissao + ' não puderam ser excluídos: só quem marcou o ponto, quem criou a operação ou um administrador pode excluí-los.' : ''),
        res.sem_permissao ? 'erro' : 'ok', 9000);
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem marcou os pontos, quem criou a operação ou um administrador pode excluí-los.' : 'Não foi possível excluir: ' + e.message, 'erro', 8000);
    }
  }

  /* ---------- Trilhas desenhadas à mão (migração 028) --------------- */
  // Linha marcada ponto a ponto pelo responsável: PLANEJADA (caminho previsto) ou PERCORRIDA
  // (informada pelo usuário como já feita). Não é rastro de GPS e não muda a situação dos setores.
  // Visual próprio, que nenhum rastro GPS usa: linha com contorno escuro e marcas de início e fim.
  var ESTADO_TRILHA = {
    planejada: { rotulo: 'Planejada', dica: 'caminho previsto, ainda não percorrido', cor: '#facc15', traco: '10 8', selo: 'selo-trilha-planejada' },
    percorrida: { rotulo: 'Percorrida', dica: 'informada como já percorrida pela equipe', cor: '#ffffff', traco: null, selo: 'selo-trilha-percorrida' },
  };
  // Meio do percurso (migração 030): quem fez ou vai fazer o trajeto.
  var MEIO_TRILHA = {
    equipe: { rotulo: 'Equipe a pé', ico: '🚶' },
    drone: { rotulo: 'Drone', ico: '🛸' },
    viatura: { rotulo: 'Viatura', ico: '🚒' },
    embarcacao: { rotulo: 'Embarcação', ico: '🚤' },
    aeronave: { rotulo: 'Aeronave', ico: '🚁' },
    cao: { rotulo: 'Cão de busca', ico: '🐕' },
    outro: { rotulo: 'Outro', ico: '•' },
  };
  function meioDe(d) { return MEIO_TRILHA[d.meio] || MEIO_TRILHA.equipe; }
  var CHAVE_RASCUNHO_TRILHA = 'gbs-rascunho-trilha-';   // + id da operação: desenho em andamento guardado no aparelho
  var CHAVE_TRILHAS_OCULTAS = 'gbs-trilhas-ocultas-';   // + id da operação: trilhas escondidas uma a uma

  function comprimentoLinhaM(pts) {
    var m = 0;
    for (var i = 1; i < pts.length; i++) m += C.distancia(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    return m;
  }
  function formatarComprimento(m) {
    return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' km';
  }
  function trilhasOcultas() {
    if (!est.op) return new Set();
    if (!est.trilhasOcultas || est.trilhasOcultasOp !== est.op.id) {
      est.trilhasOcultas = new Set(C.local.ler(CHAVE_TRILHAS_OCULTAS + est.op.id, []) || []);
      est.trilhasOcultasOp = est.op.id;
    }
    return est.trilhasOcultas;
  }
  function gravarTrilhasOcultas() {
    if (est.op) C.local.gravar(CHAVE_TRILHAS_OCULTAS + est.op.id, Array.from(trilhasOcultas()));
  }
  function prefEstadoTrilha(estado) { return estado === 'percorrida' ? 'tmPercorridas' : 'tmPlanejadas'; }
  function trilhaManualVisivel(d) {
    return est.prefsMapa[prefEstadoTrilha(d.estado)] !== false && !trilhasOcultas().has(d.id);
  }

  function desenharTrilhaManual(t) {
    if (t.camada) { t.camada.remove(); t.camada = null; }
    if (t.setas) { t.setas.remove(); t.setas = null; }
    t.trilha = null;
    if (!est.mapa || !est.camadaTrilhasManuais) return;
    var d = t.d;
    if (est.desenho && est.desenho.tipo === 'trilha' && est.desenho.trilhaId === d.id) return;   // traçado sendo editado
    if (est.desenho && est.desenho.borrachaDe === d.id) return;   // sendo apagada com a borracha
    if (!trilhaManualVisivel(d) || !trilhaManualNoFiltro(d) || !trilhaManualDoFoco(d) || !Array.isArray(d.pontos) || d.pontos.length < 2) return;
    var partes = recortarSegmentos([d.pontos]);   // fora das áreas sem trilha (migração 066)
    if (!partes.length) return;
    var e = ESTADO_TRILHA[d.estado] || ESTADO_TRILHA.planejada;
    // desenhada à mão (planejada ou percorrida) ou importada: o mesmo jeito da trilha de GPS (linha cheia, setas);
    // a desenhada leva o selo ✎ no começo, para se ver que foi traçada no mapa
    desenharTrilhaImportadaComoGps(t, partes, e, !trilhaComoGps(d));
    return;
    var g = L.featureGroup();
    var opc = { pane: 'trilhasDesenhadas', lineJoin: 'round', lineCap: 'round' };
    var ft = fatorTelaTrilha();   // mais discreta em telas pequenas
    t.fatorTela = ft;
    L.polyline(partes, Object.assign({ color: '#0b1220', weight: 5 * ft, opacity: 0.4, className: 'trilha-desenhada-contorno' }, opc)).addTo(g);
    var cor = d.cor || e.cor;   // cor própria da trilha (ex.: a do arquivo importado) ou a da situação
    L.polyline(partes, Object.assign({ color: cor, weight: Math.max(1.5, 2.5 * ft), opacity: 0.85, dashArray: e.traco, className: 'trilha-desenhada trilha-desenhada-' + d.estado }, opc)).addTo(g);
    var ini = d.pontos[0], fim = d.pontos[d.pontos.length - 1];
    if (!ponteiroDentroSemTrilha(ini)) L.circleMarker(ini, Object.assign({ radius: Math.max(2.5, 3.5 * ft), color: '#0b1220', weight: 1.5, fillColor: cor, fillOpacity: 0.9 }, opc)).addTo(g);
    if (!ponteiroDentroSemTrilha(fim)) L.circleMarker(fim, Object.assign({ radius: Math.max(3, 4 * ft), color: cor, weight: 2, fillColor: '#0b1220', fillOpacity: 0.9 }, opc)).addTo(g);
    ligarCliquesMapa(g, {
      noDesenho: function (ev) { aoClicarNoMapa(ev); },   // durante um desenho o toque é do mapa
      info: function () { var quem = equipeDaTrilha(d); return { titulo: meioDe(d).ico + ' ' + d.nome, sub: e.rotulo + (d.comprimento_m ? ' · ' + window.Rotas.formatarDistancia(d.comprimento_m) : '') + (quem ? ' · ' + quem : ''), criado: criadoEm(d, 'Criada') }; },
      detalhes: function () { abrirTrilhaManual(d.id); },
    });
    g.addTo(est.camadaTrilhasManuais);
    t.camada = g;
  }

  // Trilha importada de arquivo (GPX, KML, AlpineQuest…): é o caminho de alguém, então aparece IGUAL à trilha de GPS
  // feita pelo app — linha cheia com contorno escuro, setas de sentido, espessura pelo zoom, discreta por padrão e em
  // destaque ao tocar (ou com a ficha/foco da pessoa vinculada). As desenhadas à mão no mapa seguem como estavam.
  function trilhaComoGps(d) { return Boolean(d) && /^Importada de /.test(String(d.observacoes || '')); }
  function desenharTrilhaImportadaComoGps(t, partes, e, desenhada) {
    var d = t.d;
    t.chave = 'tm:' + d.id;
    t.dono = d.participante_id || null;
    t.segsDesenhados = partes;
    // Vinculada a uma pessoa: é a trilha DELA, então usa a cor dela (a do grupo ou do tipo), como a gravada pelo app.
    // Sem vínculo: a cor do arquivo ou, na falta, a da situação.
    var donoP = d.participante_id ? est.participantes.get(d.participante_id) : null;
    var cor = corApagada(desenhada ? (d.cor || e.cor) : donoP ? corDoParticipante(donoP) : (d.cor || e.cor), t);
    t.corSeta = desenhada && !d.cor && d.estado === 'percorrida' ? '#0b1220' : null;   // linha branca: seta escura
    var g = L.featureGroup();
    var opc = { lineJoin: 'round', lineCap: 'round' };
    L.polyline(partes, Object.assign({ color: '#0b1220', weight: pesoHalo(t), opacity: opacidadeHalo(t), interactive: false, className: 'trilha-halo' }, opc)).addTo(g);
    t.trilha = L.polyline(partes, Object.assign({ color: cor, weight: pesoTrilha(t), opacity: opacidadeTrilha(t), interactive: false, className: 'trilha ' + (desenhada ? 'trilha-desenhada-gps trilha-desenhada-' + d.estado : 'trilha-importada') }, opc)).addTo(g);
    if (desenhada && !ponteiroDentroSemTrilha(partes[0][0])) {
      // o selo diminui ao afastar e some de longe (CSS por [data-zoom] no mapa): só faz sentido de perto
      L.marker(partes[0][0], { icon: L.divIcon({ className: 'marca-trilha-desenhada-pino', html: '<span class="marca-trilha-desenhada marca-' + (d.estado || 'planejada') + '">✎</span>', iconSize: [20, 20], iconAnchor: [10, 10] }),
        interactive: false, keyboard: false, zIndexOffset: -50 }).addTo(g);
    }
    var toque = L.polyline(partes, Object.assign({ color: '#000', weight: 16, opacity: 0, smoothFactor: 3, className: 'trilha-toque' }, opc)).addTo(g);
    ligarCliquesMapa(toque, {
      noDesenho: function (ev) { aoClicarNoMapa(ev); },
      info: function () {
        realcarTrilha(t.chave);
        var pessoa = d.participante_id ? est.participantes.get(d.participante_id) : null;
        if (pessoa) {   // igual ao balão da trilha gravada: "Trilha de Fulano", tipo, grupo e distância
          var gp = grupoDoParticipante(pessoa);
          return { titulo: 'Trilha de ' + nomeExibido(pessoa), deslocY: -2, botao: 'Detalhes da trilha ›',
            sub: [TIPOS[tipoDe(pessoa.dados)].rotulo, gp ? gp.nome : null, d.comprimento_m ? window.Rotas.formatarDistancia(d.comprimento_m) : null,
              d.percorrida_em ? C.hora(d.percorrida_em, false) : null, desenhada ? 'desenhada no mapa (' + d.nome + ')' : 'importada (' + d.nome + ')'].filter(Boolean).join(' · '),
            criado: criadoEm(d, desenhada ? 'Desenhada' : 'Importada'),
            extras: [{ id: 'balao-ficha', texto: 'Ficha de ' + nomeExibido(pessoa), acao: function () { selecionar(pessoa.id); } }] };
        }
        var quem = equipeDaTrilha(d);
        return { titulo: meioDe(d).ico + ' ' + d.nome, sub: e.rotulo + (desenhada ? ' · ✎ desenhada no mapa' : '') + (d.comprimento_m ? ' · ' + window.Rotas.formatarDistancia(d.comprimento_m) : '') + (quem ? ' · ' + quem : ''), criado: criadoEm(d, desenhada ? 'Desenhada' : 'Importada') };
      },
      detalhes: function () { realcarTrilha(t.chave); abrirTrilhaManual(d.id); },
    });
    g.addTo(est.mapa);
    t.camada = g;
    if (trilhaDestacada(t)) g.bringToFront();
    if (t.setas) { t.setas.remove(); t.setas = null; }
    desenharSetas(t);
  }

  // Tira do mapa tudo o que é da trilha: a linha E as setas de sentido (que são uma camada à parte). Excluir só a
  // linha deixava as setas soltas no mapa.
  function tirarTrilhaManualDoMapa(t) {
    if (!t) return;
    if (t.camada) { t.camada.remove(); t.camada = null; }
    if (t.setas) { t.setas.remove(); t.setas = null; }
    t.trilha = null; t.segsDesenhados = null;
  }

  function redesenharTrilhasManuais() {
    est.trilhasManuais.forEach(desenharTrilhaManual);
  }

  function aplicarTrilhasManuais(lista, completa) {
    var vistos = new Set();
    lista.forEach(function (d) {
      vistos.add(d.id);
      var t = est.trilhasManuais.get(d.id);
      if (!t) { t = { d: d, camada: null }; est.trilhasManuais.set(d.id, t); }
      else t.d = d;
      desenharTrilhaManual(t);
    });
    if (completa) {
      est.trilhasManuais.forEach(function (t, id) {
        if (!vistos.has(id)) { tirarTrilhaManualDoMapa(t); est.trilhasManuais.delete(id); }
      });
    }
    renderizarAreas();
  }

  async function carregarTrilhasManuais() {
    if (!est.op || est.semTrilhasManuais) return;
    var opId = est.op.id;
    try {
      var lista = await C.consultar(C.cliente.from('trilhas_manuais').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true }));
      if (!est.op || est.op.id !== opId) return;
      aplicarTrilhasManuais(lista || [], true);
      est.erroTrilhasManuais = null;
    } catch (e) {
      // banco sem a migração 028: o resto do painel segue; a lista avisa
      if (/trilhas_manuais/.test(String(e.original && (e.original.message || e.original.details) || e.message)) || e.codigo === 'funcao_ausente') est.semTrilhasManuais = true;
      est.erroTrilhasManuais = e.message;
      renderizarAreas();
    }
  }

  // Tempo real em canal próprio: se a tabela ainda não existir no banco, o canal principal não cai.
  function assinarTrilhasManuais() {
    if (!est.op || est.semTrilhasManuais) return;
    var opId = est.op.id;
    if (est.canalTrilhas) { try { C.cliente.removeChannel(est.canalTrilhas); } catch (e) { /* ignora */ } }
    try {
      est.canalTrilhas = C.cliente.channel('op-trilhas-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trilhas_manuais', filter: 'operacao_id=eq.' + opId }, agendarTrilhasManuais)
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            clearTimeout(est.timerCanalTrilhas);
            est.timerCanalTrilhas = setTimeout(function () { if (est.op && est.op.id === opId) { carregarTrilhasManuais(); assinarTrilhasManuais(); } }, 60000);
          }
        });
    } catch (e) { /* sem tempo real: recarrega ao abrir a operação e ao salvar */ }
  }
  function agendarTrilhasManuais() {
    clearTimeout(est.timerTrilhas);
    est.timerTrilhas = setTimeout(carregarTrilhasManuais, 400);
  }
  function encerrarTrilhasManuais() {
    clearTimeout(est.timerTrilhas);
    clearTimeout(est.timerCanalTrilhas);
    if (est.canalTrilhas) { try { C.cliente.removeChannel(est.canalTrilhas); } catch (e) { /* ignora */ } }
    est.canalTrilhas = null;
    est.trilhasManuais.forEach(function (t) { if (t.camada) t.camada.remove(); });
    est.trilhasManuais = new Map();
    if (est.canalAreasProibidas) { try { C.cliente.removeChannel(est.canalAreasProibidas); } catch (e) { /* ignora */ } }
    est.canalAreasProibidas = null;
    est.areasProibidas.forEach(function (a) { if (a.camada) a.camada.remove(); });
    est.areasProibidas = new Map();
    encerrarAreasSemTrilha();
    encerrarDescansos();
    encerrarTrechosApagados();
    est.semTrilhasManuais = false;
    est.erroTrilhasManuais = null;
  }

  /* --- desenho à mão livre: arrastar o dedo ou o mouse sobre o mapa desenha o caminho --- */
  function rascunhoTrilha() { return est.op ? C.local.ler(CHAVE_RASCUNHO_TRILHA + est.op.id, null) : null; }
  function gravarRascunhoTrilha() {
    var dz = est.desenho;
    if (!est.op || !dz || dz.tipo !== 'trilha' || dz.trilhaId) return;
    if (dz.pontos.length) C.local.gravar(CHAVE_RASCUNHO_TRILHA + est.op.id, { client_id: dz.client_id, pontos: dz.pontos, tracos: dz.tracos, em: Date.now() });
    else apagarRascunhoTrilha();
  }
  function apagarRascunhoTrilha() {
    if (est.op) { try { localStorage.removeItem(CHAVE_RASCUNHO_TRILHA + est.op.id); } catch (e) { /* ignora */ } }
  }

  // Nova trilha (retoma o desenho não salvo deste aparelho, se houver) ou edição do traçado (trilhaId).
  async function iniciarDesenhoTrilha(trilhaId) {
    if (!est.mapa || !est.op || !podeAlterar()) return;
    if (est.semTrilhasManuais) { UI.aviso(C.traduzirErro({ message: 'funcao_ausente' }), 'erro', 9000); return; }
    var opc = { client_id: C.uuid(), pontos: [], tracos: [] };
    if (trilhaId) {
      var t = est.trilhasManuais.get(trilhaId);
      if (!t) return;
      opc = { trilhaId: trilhaId, pontos: t.d.pontos.map(function (p) { return [p[0], p[1]]; }), tracos: [],
        // cancelar a edição devolve o traçado salvo ao mapa
        aoCancelar: function () { var t2 = est.trilhasManuais.get(trilhaId); if (t2) desenharTrilhaManual(t2); } };
    } else {
      var r = rascunhoTrilha();
      if (r && Array.isArray(r.pontos) && r.pontos.length) {
        var retomar = await UI.confirmar({
          titulo: 'Retomar a trilha não salva?',
          texto: 'Há um desenho (' + formatarComprimento(comprimentoLinhaM(r.pontos)) + ') que não foi salvo neste aparelho' + (r.em ? ' (' + C.hora(new Date(r.em).toISOString()) + ')' : '') + '.',
          ok: 'Retomar desenho', cancelar: 'Começar do zero',
        });
        if (retomar) opc = { client_id: r.client_id || C.uuid(), pontos: r.pontos, tracos: Array.isArray(r.tracos) ? r.tracos : [] };
        else apagarRascunhoTrilha();
      }
    }
    opc.modo = modoDesenhoTrilha();
    iniciarDesenho('trilha', opc);
    if (!est.desenho || est.desenho.tipo !== 'trilha') return;
    if (trilhaId) desenharTrilhaManual(est.trilhasManuais.get(trilhaId));   // esconde o traçado antigo enquanto edita
    ligarDesenhoLivre(est.desenho);
    redesenharTemp();
    atualizarBarraTrilha();
    if (opc.pontos.length) est.mapa.fitBounds(L.latLngBounds(opc.pontos), { padding: [60, 60], maxZoom: 17 });
  }

  var MAX_PONTOS_TRILHA = 2000;
  var TOL_TRACO_PX = 1.5;      // simplificação do traço (pixels na tela no momento do desenho)
  var EMENDA_PX = 44;          // um novo traço que começa perto do fim (ou do início) continua a mesma linha

  // simplificação do traço: a mesma do gerador de rotas (rotas.js)
  function simplificarIdx(pts, tol) { return window.Rotas.simplificarIndices(pts, tol); }
  function arredLL(ll) { return [Math.round(ll.lat * 1e7) / 1e7, Math.round(ll.lng * 1e7) / 1e7]; }

  // Modo do desenho de trilha/trajeto: 'livre' (segurar e arrastar, como caneta) ou 'pontos' (cada toque
  // no mapa marca um ponto, ligado ao anterior por uma reta; o mapa continua arrastável). Lembrado no aparelho.
  var CHAVE_MODO_DESENHO = 'gbs-desenho-modo';
  function modoDesenhoTrilha() { return C.local.ler(CHAVE_MODO_DESENHO, 'livre') === 'pontos' ? 'pontos' : 'livre'; }

  // Liga o desenho por arrasto no mapa. "Mover mapa" (dz.mover) devolve o arrasto ao mapa sem sair do desenho.
  // Dois dedos: o traço em andamento é descartado e o gesto fica para o zoom do mapa.
  // No modo ponto a ponto o arrasto é sempre do mapa e o toque (sem arrastar) acrescenta um ponto.
  function ligarDesenhoLivre(dz) {
    var mapa = est.mapa, cont = mapa.getContainer();
    var ativos = new Set(), traco = null, toque = null;
    function ehControle(t) { return t && t.closest && t.closest('.leaflet-control-container, .leaflet-control, .leaflet-popup'); }
    function porPontos() { return dz.modo === 'pontos'; }
    function desenhando() { return est.desenho === dz && !dz.mover && !dz.pausado && !porPontos(); }
    function aplicarModo() {
      var livre = est.desenho === dz && !dz.mover && !porPontos();
      cont.classList.toggle('desenho-pontos', est.desenho === dz && porPontos() && !dz.mover);
      cont.classList.toggle('desenho-livre', livre);
      cont.classList.toggle('desenho-mover', est.desenho === dz && Boolean(dz.mover));
      if (livre) { mapa.dragging.disable(); mapa.doubleClickZoom.disable(); mapa.boxZoom.disable(); }
      else { mapa.dragging.enable(); mapa.doubleClickZoom.enable(); mapa.boxZoom.enable(); }
    }
    function largar() {
      if (traco && traco.linha) traco.linha.remove();
      traco = null;
    }
    function aoDescer(ev) {
      if (est.desenho === dz && porPontos() && !dz.mover && !ehControle(ev.target)) toque = { x: ev.clientX, y: ev.clientY, n: (toque && toque.ativo ? 2 : 1), ativo: true, id: ev.pointerId };
      if (!desenhando() || ehControle(ev.target) || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      ativos.add(ev.pointerId);
      if (ativos.size > 1) { largar(); return; }   // pinça: zoom do mapa
      ev.preventDefault();
      ev.stopPropagation();
      try { cont.setPointerCapture(ev.pointerId); } catch (e) { /* ignora */ }
      var p0 = mapa.mouseEventToContainerPoint(ev);
      traco = { id: ev.pointerId, px: [p0], linha: L.polyline([mapa.containerPointToLatLng(p0)], { color: '#facc15', weight: 3, interactive: false, className: 'trilha-traco-vivo' }).addTo(dz.camadaTemp) };
    }
    function aoMover(ev) {
      if (!traco || ev.pointerId !== traco.id) return;
      ev.preventDefault();
      var lista = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      if (!lista.length) lista = [ev];
      lista.forEach(function (e2) {
        var p = mapa.mouseEventToContainerPoint(e2), u = traco.px[traco.px.length - 1];
        if (Math.abs(p.x - u.x) + Math.abs(p.y - u.y) < 2) return;
        traco.px.push(p);
        traco.linha.addLatLng(mapa.containerPointToLatLng(p));
      });
    }
    function aoSubir(ev) {
      if (toque && toque.id === ev.pointerId) toque.ativo = false;
      ativos.delete(ev.pointerId);
      if (!traco || ev.pointerId !== traco.id) return;
      var t = traco;
      largar();
      if (ev.type === 'pointercancel') return;
      concluirTraco(dz, t.px);
    }
    // em modo desenho, toques e cliques no mapa não abrem nada (só os controles do mapa respondem)
    function aoClicar(ev) {
      if (est.desenho !== dz || dz.mover || ehControle(ev.target)) return;
      ev.stopPropagation(); ev.preventDefault();
      if (!porPontos()) return;
      // ponto a ponto: só um toque parado vale (arrastar ou pinçar move o mapa)
      var t = toque; toque = null;
      if (!t || t.n > 1 || Math.abs(ev.clientX - t.x) + Math.abs(ev.clientY - t.y) > 8) return;
      acrescentarPonto(dz, arredLL(mapa.mouseEventToLatLng(ev)));
    }
    cont.addEventListener('pointerdown', aoDescer, true);
    cont.addEventListener('pointermove', aoMover, true);
    cont.addEventListener('pointerup', aoSubir, true);
    cont.addEventListener('pointercancel', aoSubir, true);
    cont.addEventListener('click', aoClicar, true);
    dz.aplicarModo = aplicarModo;
    dz.desligar = function () {
      largar();
      cont.removeEventListener('pointerdown', aoDescer, true);
      cont.removeEventListener('pointermove', aoMover, true);
      cont.removeEventListener('pointerup', aoSubir, true);
      cont.removeEventListener('pointercancel', aoSubir, true);
      cont.removeEventListener('click', aoClicar, true);
      cont.classList.remove('desenho-livre', 'desenho-mover', 'desenho-pontos');
      mapa.dragging.enable(); mapa.doubleClickZoom.enable(); mapa.boxZoom.enable();
    };
    aplicarModo();
  }

  // Um traço terminou: simplifica e junta à linha (no fim, ou no início se começou perto dele).
  function concluirTraco(dz, px) {
    if (est.desenho !== dz || px.length < 2) return;
    var mapa = est.mapa;
    var idx = simplificarIdx(px, TOL_TRACO_PX);
    var novos = idx.map(function (i) { return arredLL(mapa.containerPointToLatLng(px[i])); });
    if (novos.length < 2) return;
    var noInicio = false;
    if (dz.pontos.length) {
      var ini = px[0];
      var fim = mapa.latLngToContainerPoint(dz.pontos[dz.pontos.length - 1]);
      var comeco = mapa.latLngToContainerPoint(dz.pontos[0]);
      var dFim = ini.distanceTo(fim), dComeco = ini.distanceTo(comeco);
      if (dFim > EMENDA_PX && dComeco > EMENDA_PX) {
        UI.aviso('Para continuar, comece o novo traço no fim da linha (círculo branco) ou no início (verde). O desenho é uma linha só.', 'erro', 7000);
        return;
      }
      noInicio = dComeco < dFim && dComeco <= EMENDA_PX;
    }
    if (dz.pontos.length + novos.length > MAX_PONTOS_TRILHA) {
      UI.aviso('A linha chegou ao limite de detalhe (' + MAX_PONTOS_TRILHA + ' pontos). Conclua esta e desenhe a continuação separada.', 'erro', 8000);
      return;
    }
    if (noInicio) dz.pontos = novos.slice().reverse().concat(dz.pontos);
    else dz.pontos = dz.pontos.concat(novos);
    dz.tracos.push({ n: novos.length, inicio: noInicio });
    redesenharTemp();
    gravarRascunhoTrilha();
    atualizarBarraTrilha();
  }

  // Ponto a ponto: o ponto entra no fim da linha (cada ponto é um "traço" de 1, para o Desfazer).
  function acrescentarPonto(dz, ll) {
    if (est.desenho !== dz) return;
    if (dz.pontos.length + 1 > MAX_PONTOS_TRILHA) {
      UI.aviso('A linha chegou ao limite de detalhe (' + MAX_PONTOS_TRILHA + ' pontos). Conclua esta e desenhe a continuação separada.', 'erro', 8000);
      return;
    }
    var u = dz.pontos[dz.pontos.length - 1];
    if (u && u[0] === ll[0] && u[1] === ll[1]) return;
    dz.pontos = dz.pontos.concat([ll]);
    dz.tracos.push({ n: 1, inicio: false });
    redesenharTemp();
    if (dz.tipo === 'trilha') gravarRascunhoTrilha();
    atualizarBarraTrilha();
  }

  function desfazerTraco(dz) {
    var t = dz.tracos.pop();
    if (!t) return;
    if (t.inicio) dz.pontos = dz.pontos.slice(t.n);
    else dz.pontos = dz.pontos.slice(0, dz.pontos.length - t.n);
    if (dz.pontos.length < 2 && !dz.tracos.length && !dz.trilhaId) dz.pontos = [];
    redesenharTemp(); gravarRascunhoTrilha(); atualizarBarraTrilha();
  }

  function desenhoLivre(dz) { return Boolean(dz && (dz.tipo === 'trilha' || dz.tipo === 'trajeto')); }

  function atualizarBarraTrilha() {
    var dz = est.desenho;
    if (!desenhoLivre(dz)) return;
    var traj = dz.tipo === 'trajeto';
    var n = dz.pontos.length;
    var compr = n > 1 ? formatarComprimento(comprimentoLinhaM(dz.pontos)) : '';
    var pontos = dz.modo === 'pontos';
    var texto = dz.mover
      ? 'Mover mapa: arraste e dê zoom. Toque em "Desenhar" para continuar.'
      : pontos ? (n < 2 ? (traj ? 'Trajeto ponto a ponto: ' : dz.trilhaId ? 'Editando o traçado ponto a ponto: ' : 'Trilha ponto a ponto: ') +
          'toque no mapa em cada ponto do caminho, na ordem; eles são ligados por retas. Arraste para mover o mapa.' + (n === 1 ? ' (1 ponto)' : '')
        : (traj ? 'Trajeto · ' : dz.trilhaId ? 'Editando o traçado · ' : 'Trilha · ') + n + ' pontos · ' + compr + ' · toque para o próximo ponto.')
      : n < 2 ? (traj ? 'Trajeto para enviar: desenhe, na ordem, o caminho que a equipe deve fazer (segure e arraste).'
        : (dz.trilhaId ? 'Editando o traçado: ' : 'Desenhar trilha ou trajeto: ') + 'segure e arraste sobre o mapa, como uma caneta. "✔ Concluir" salva como trilha planejada; "Mais opções…" escolhe trilha feita ou enviar para alguém.')
        : (traj ? 'Trajeto · ' : dz.trilhaId ? 'Editando o traçado · ' : 'Trilha · ') + compr + ' · continue arrastando a partir do círculo branco. Dois dedos: zoom.';
    var rapido = !traj && !dz.trilhaId;
    mostrarBarraDesenho(texto, null, [
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'trilha-modo', 'aria-pressed': String(pontos), 'data-fixo': true,
        title: pontos ? 'Voltar a desenhar à mão livre (segurar e arrastar)' : 'Marcar o caminho tocando ponto a ponto no mapa',
        texto: pontos ? '✎ Mão livre' : '• Ponto a ponto', onclick: function () {
          dz.modo = pontos ? 'livre' : 'pontos';
          C.local.gravar(CHAVE_MODO_DESENHO, dz.modo);
          dz.mover = false;
          if (dz.aplicarModo) dz.aplicarModo();
          atualizarBarraTrilha();
        } }),
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'trilha-desfazer', texto: pontos ? 'Desfazer ponto' : 'Desfazer traço', disabled: dz.tracos.length ? null : true, onclick: function () { desfazerTraco(dz); } }),
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'trilha-limpar', texto: 'Limpar', disabled: n ? null : true, onclick: async function () {
        if (n >= 2 && !(await UI.confirmar({ titulo: 'Apagar o desenho?', texto: 'O traçado em andamento recomeça do zero (a trilha salva não muda).', ok: 'Limpar', perigo: true }))) return;
        if (est.desenho !== dz) return;
        dz.pontos = []; dz.tracos = []; redesenharTemp(); gravarRascunhoTrilha(); atualizarBarraTrilha();
      } }),
      pontos ? null : UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'trilha-mover', 'aria-pressed': String(Boolean(dz.mover)),
        texto: dz.mover ? '✎ Desenhar' : '✋ Mover mapa', onclick: function () { dz.mover = !dz.mover; if (dz.aplicarModo) dz.aplicarModo(); atualizarBarraTrilha(); } }),
      rapido ? UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', id: 'trilha-concluir-rapido', texto: '✔ Concluir',
        title: 'Salvar já como trilha planejada, com nome automático (dá para editar depois)', disabled: n >= 2 ? null : true, onclick: concluirTrilhaRapido }) : null,
      UI.el('button', { classe: 'btn btn-pequeno' + (rapido ? '' : ' btn-ok'), type: 'button', id: 'trilha-concluir', texto: traj ? 'Enviar trajeto…' : dz.trilhaId ? 'Salvar traçado' : 'Mais opções…',
        disabled: n >= 2 ? null : true, onclick: traj ? concluirTrajeto : concluirTrilha }),
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'trilha-cancelar', texto: 'Cancelar', onclick: cancelarDesenhoTrilha }),
    ]);
  }

  async function cancelarDesenhoTrilha() {
    var dz = est.desenho;
    if (!desenhoLivre(dz)) return;
    if (dz.pontos.length >= 2 && !dz.trilhaId) {
      var ok = await UI.confirmar({ titulo: 'Descartar este desenho?', texto: 'O traçado desenhado (' + formatarComprimento(comprimentoLinhaM(dz.pontos)) + ') não será salvo.', ok: 'Descartar', cancelar: 'Continuar desenhando', perigo: true });
      if (!ok || est.desenho !== dz) return;
    }
    if (!dz.trilhaId && dz.tipo === 'trilha') apagarRascunhoTrilha();
    cancelarDesenho();
  }

  /* ---------- Trajeto desenhado e enviado como destino ---------------- */
  // O responsável desenha o caminho à mão (mesma ferramenta das trilhas) e envia a uma pessoa ou
  // a um grupo; o celular segue a linha como foi desenhada (rotas.js → Rotas.deTracado).
  function iniciarDesenhoTrajeto(participantes, grupoId) {
    if (!est.mapa || !podeAlterar()) return;
    iniciarDesenho('trajeto', { pontos: [], tracos: [], participantes: participantes || [], grupo_id: grupoId || null, modo: modoDesenhoTrilha() });
    if (!est.desenho || est.desenho.tipo !== 'trajeto') return;
    ligarDesenhoLivre(est.desenho);
    redesenharTemp();
    atualizarBarraTrilha();
  }

  function concluirTrajeto() {
    var dz = est.desenho;
    if (!dz || dz.tipo !== 'trajeto' || dz.pontos.length < 2) return;
    $('barra-desenho').hidden = true;
    var fim = dz.pontos[dz.pontos.length - 1];
    abrirEnviarDestino({
      nome: 'Trajeto', lat: fim[0], lng: fim[1], trajeto: dz.pontos.slice(), participantes: dz.participantes, grupo_id: dz.grupo_id,
      aoCancelar: function () { if (est.desenho === dz) atualizarBarraTrilha(); },   // fechou sem enviar: volta ao desenho
      aoEnviar: function () { if (est.desenho === dz) cancelarDesenho(); },
    });
  }

  // Concluir sem formulário: salva como trilha planejada, com nome automático ("Trilha 3 · 14:05").
  // Nome, situação, grupo e cor podem ser ajustados depois em Setores, trilhas e pontos.
  async function concluirTrilhaRapido() {
    var dz = est.desenho;
    if (!dz || dz.tipo !== 'trilha' || dz.trilhaId || dz.pontos.length < 2) return;
    var usados = new Set(Array.from(est.trilhasManuais.values()).map(function (t) { return t.d.nome.trim().toLowerCase(); }));
    var n = est.trilhasManuais.size + 1, nome;
    do { nome = 'Trilha ' + n + ' · ' + C.hora(new Date().toISOString(), false); n++; } while (usados.has(nome.toLowerCase()));
    var btn = $('trilha-concluir-rapido');
    if (btn) btn.disabled = true;
    try {
      var res = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: null,
        p_dados: { client_id: dz.client_id, nome: nome, estado: 'planejada', meio: 'equipe', pontos: dz.pontos.slice() } });
      apagarRascunhoTrilha();
      cancelarDesenho();
      aplicarTrilhasManuais([res]);
      UI.aviso('Trilha "' + res.nome + '" salva como planejada. Para mudar nome ou situação, abra-a em Setores, trilhas e pontos.', 'ok');
    } catch (e) {
      if (btn) btn.disabled = false;
      UI.aviso('Trilha não salva: ' + e.message + ' O desenho continua na tela: tente de novo.', 'erro', 9000);
    }
  }

  async function concluirTrilha() {
    var dz = est.desenho;
    if (!dz || dz.tipo !== 'trilha' || dz.pontos.length < 2) return;
    if (!dz.trilhaId) { $('barra-desenho').hidden = true; escolherDestinoDoDesenho(dz); return; }
    // edição do traçado: salva só a geometria
    var btn = $('trilha-concluir');
    if (btn) btn.disabled = true;
    try {
      var res = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: dz.trilhaId, p_dados: { pontos: dz.pontos } });
      cancelarDesenho();
      aplicarTrilhasManuais([res]);
      UI.aviso('Traçado da trilha "' + res.nome + '" salvo.', 'ok');
    } catch (e) {
      if (btn) btn.disabled = false;
      UI.aviso('Traçado não salvo: ' + e.message + (e.rede ? ' O desenho continua na tela: tente de novo.' : ''), 'erro', 9000);
    }
  }

  // Uma ferramenta só para desenhar: ao concluir, a pessoa escolhe se o desenho é uma trilha já
  // feita, uma trilha planejada (só registrar) ou um trajeto para alguém percorrer (enviar como
  // destino; pode ficar também registrado como trilha planejada). Fechar volta ao desenho.
  function escolherDestinoDoDesenho(dz) {
    var compr = formatarComprimento(comprimentoLinhaM(dz.pontos));
    var guardar = UI.el('input', { type: 'checkbox', id: 'desenho-guardar-planejada', checked: true });
    var escolhido = false;
    function opcao(id, titulo, texto, acao, extra) {
      return UI.el('div', { classe: 'opcao-desenho' }, [
        UI.el('button', { classe: 'item-area opcao-desenho-btn', type: 'button', id: id, onclick: function () { escolhido = true; fechar(true); acao(); } }, [
          UI.el('span', { classe: 'item-area-txt' }, [UI.el('strong', { texto: titulo }), UI.el('small', { classe: 'muted', texto: texto })]),
        ]),
        extra || null,
      ]);
    }
    var fechar = UI.abrirModal(UI.el('div', { classe: 'escolha-desenho' }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'O que é este desenho? (' + compr + ')' }),
      UI.el('div', { classe: 'lista-escolha-desenho' }, [
        opcao('desenho-feita', '✔ Trilha já percorrida', 'Registrar o caminho que uma equipe ou drone já fez (com quando).', function () { abrirFormTrilha(null, 'percorrida'); }),
        opcao('desenho-planejada', '📋 Trilha planejada', 'Registrar no mapa um caminho a fazer, sem enviar a ninguém agora.', function () { abrirFormTrilha(null, 'planejada'); }),
        opcao('desenho-enviar', '➝ Enviar para alguém percorrer', 'A pessoa ou o grupo segue a linha no celular, do início (verde) ao fim.', function () { enviarDesenhoComoTrajeto(dz, guardar.checked); },
          UI.el('label', { classe: 'linha-opcao opcao-desenho-extra' }, [guardar, ' Guardar também no mapa como trilha planejada'])),
      ]),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Voltar ao desenho', onclick: function () { fechar(); } })]),
    ]), { aoFechar: function () { if (!escolhido && est.desenho === dz) atualizarBarraTrilha(); } });
  }

  function enviarDesenhoComoTrajeto(dz, guardar) {
    var fim = dz.pontos[dz.pontos.length - 1];
    abrirEnviarDestino({
      nome: 'Trajeto', lat: fim[0], lng: fim[1], trajeto: dz.pontos.slice(),
      aoCancelar: function () { if (est.desenho === dz) atualizarBarraTrilha(); },   // fechou sem enviar: volta ao desenho
      aoEnviar: function (env) {
        var pontos = dz.pontos.slice(), clientId = dz.client_id;
        if (est.desenho === dz) { apagarRascunhoTrilha(); cancelarDesenho(); }
        if (guardar) registrarTrajetoComoTrilha(pontos, clientId, env || {});
      },
    });
  }

  // O trajeto enviado fica no mapa como trilha planejada (com quem recebeu). O envio já foi feito:
  // uma falha aqui só avisa (o client_id evita duplicar se repetir).
  async function registrarTrajetoComoTrilha(pontos, clientId, env) {
    var nome = String(env.nome || 'Trajeto').slice(0, 70);
    var usados = new Set(Array.from(est.trilhasManuais.values()).map(function (t) { return t.d.nome.trim().toLowerCase(); }));
    if (usados.has(nome.toLowerCase())) nome = nome + ' (' + C.hora(new Date().toISOString(), false) + ')';
    var dados = { client_id: clientId || C.uuid(), nome: nome, estado: 'planejada', pontos: pontos, meio: 'equipe',
      grupo_id: env.grupo_id || null, participante_id: env.participantes && env.participantes.length === 1 ? env.participantes[0] : null,
      observacoes: 'Trajeto enviado como destino.' };
    try {
      var res = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: null, p_dados: dados });
      aplicarTrilhasManuais([res]);
    } catch (e) {
      UI.aviso('O trajeto foi enviado, mas não ficou registrado como trilha planejada: ' + e.message, 'erro', 10000);
    }
  }

  // Formulário da trilha. d = trilha existente (editar dados) ou null (nova, com os pontos do desenho).
  // extra (nova trilha vinda de arquivo importado): { pontos, nome, cor, meio, estado, percorrida_em, arquivo }
  function abrirFormTrilha(d, estadoInicial, extra) {
    var dz = extra ? null : est.desenho;
    var novo = !d;
    if (novo && !extra && (!dz || dz.tipo !== 'trilha')) return;
    if (novo && extra && !extra.client_id) extra.client_id = C.uuid();
    var pontos = novo ? (extra ? extra.pontos : dz.pontos.slice()) : d.pontos;
    var base = novo ? extra || {} : d;
    var nome = UI.el('input', { classe: 'campo', id: 'trilha-nome', maxlength: '80', required: true, value: novo ? (extra && extra.nome) || '' : d.nome,
      placeholder: 'Ex.: Margem esquerda do córrego – Equipe Alfa', autofocus: true });
    var estadoAtual = novo ? estadoInicial || (extra && extra.estado) || null : estadoInicial || d.estado;
    var meio = UI.el('select', { classe: 'campo', id: 'trilha-meio' }, Object.keys(MEIO_TRILHA).map(function (k) {
      return UI.el('option', { value: k, selected: (base.meio || 'equipe') === k ? true : null, texto: MEIO_TRILHA[k].ico + ' ' + MEIO_TRILHA[k].rotulo });
    }));
    var corPropria = UI.el('input', { type: 'checkbox', id: 'trilha-cor-propria', checked: base.cor ? true : null });
    // cores fortes prontas + cor personalizada (js/cores.js)
    var cor = UI.seletorCor({ rotulo: 'Cor da trilha', valor: base.cor || '#00bcd4', padroes: window.Cores.PALETA });
    cor.hidden = !base.cor;
    corPropria.addEventListener('change', function () { cor.hidden = !corPropria.checked; });
    var estados = UI.el('div', { classe: 'opcoes-estado-trilha', role: 'radiogroup', 'aria-label': 'Situação da trilha' }, Object.keys(ESTADO_TRILHA).map(function (k) {
      var e = ESTADO_TRILHA[k];
      return UI.el('label', { classe: 'opcao-estado-trilha' }, [
        UI.el('input', { type: 'radio', name: 'trilha-estado', value: k, checked: k === estadoAtual ? true : null }),
        UI.el('span', { classe: 'lg-trilha-desenhada lg-' + k, 'aria-hidden': 'true' }),
        UI.el('span', null, [UI.el('strong', { texto: e.rotulo })]),
      ]);
    }));
    var quando = UI.el('input', { classe: 'campo', id: 'trilha-percorrida-em', type: 'datetime-local', max: paraCampoDataHora(C.agora()),
      value: paraCampoDataHora(!novo && d.percorrida_em ? d.percorrida_em : (extra && extra.percorrida_em) || C.agora()) });
    var grupoQuando = UI.campo('Quando foi percorrida', quando, { para: 'trilha-percorrida-em', oculto: estadoAtual !== 'percorrida' });
    estados.addEventListener('change', function () {
      grupoQuando.hidden = ((form.querySelector('input[name="trilha-estado"]:checked') || {}).value) !== 'percorrida';
    });
    var grupoSel = UI.el('select', { classe: 'campo', id: 'trilha-grupo' }, [UI.el('option', { value: '', texto: '— nenhum grupo —' })].concat(
      Array.from(est.grupos.values()).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); }).map(function (g) {
        return UI.el('option', { value: g.id, selected: !novo && d.grupo_id === g.id ? true : null, texto: g.nome });
      })));
    var part = opcoesParticipantes(novo ? null : d.participante_id, true);
    part.id = 'trilha-participante';
    var equipe = UI.el('input', { classe: 'campo', id: 'trilha-equipe', maxlength: '60', value: novo ? '' : d.equipe || '', placeholder: 'Se não for um grupo cadastrado' });
    var obs = UI.el('textarea', { classe: 'campo', id: 'trilha-obs', maxlength: '1000', rows: '2' });
    obs.value = novo ? '' : d.observacoes || '';
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btnSalvar = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'trilha-salvar', texto: novo ? 'Salvar trilha' : 'Salvar' });
    var salvo = false;
    var form = UI.el('form', { classe: 'form-trilha form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: novo ? 'Nova trilha' : 'Editar trilha' }),
      UI.el('p', { classe: 'meta-area', texto: pontos.length + ' pontos · ' + formatarComprimento(comprimentoLinhaM(pontos)) }),
      UI.el('div', { classe: 'form-colunas' }, [
        UI.secao('Trilha', [
          UI.campo('Nome', nome, { para: 'trilha-nome' }),
          UI.campo('Situação', estados, { dica: 'Trilha desenhada à mão: não é rastro de GPS e não conclui setores.' }),
          grupoQuando,
          UI.grade([
            UI.campo('Feito por', meio, { para: 'trilha-meio' }),
            UI.campo('Cor no mapa', UI.el('div', { classe: 'linha-cor' }, [UI.el('label', { classe: 'linha-opcao' }, [corPropria, ' própria']), cor]), { dica: 'Sem cor própria: amarelo (planejada) ou branco (percorrida).' }),
          ]),
        ]),
        UI.secao('Quem', [
          UI.campo('Grupo', grupoSel, { para: 'trilha-grupo', opcional: true }),
          UI.campo('Responsável', part, { para: 'trilha-participante', opcional: true }),
          UI.campo('Equipe', equipe, { para: 'trilha-equipe', opcional: true }),
        ]),
      ]),
      UI.campo('Observações', obs, { para: 'trilha-obs', largo: true, opcional: true }),
      erro,
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', id: 'trilha-voltar', texto: novo ? 'Voltar' : 'Cancelar', onclick: function () { fechar(); } }),
        btnSalvar,
      ]),
    ]);
    function mostrarErro(t) { erro.textContent = t; erro.hidden = false; }
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var estado = (form.querySelector('input[name="trilha-estado"]:checked') || {}).value;
      var dados = {
        nome: nome.value.replace(/\s+/g, ' ').trim(),
        grupo_id: grupoSel.value || null,
        participante_id: part.value || null,
        equipe: equipe.value.trim(),
        observacoes: obs.value.trim(),
        meio: meio.value,
        cor: corPropria.checked ? cor.valor() : '',
      };
      if (!dados.nome) { mostrarErro('Informe o nome da trilha.'); nome.focus(); return; }
      var repetido = Array.from(est.trilhasManuais.values()).some(function (t) {
        return t.d.id !== (d && d.id) && t.d.nome.trim().toLowerCase() === dados.nome.toLowerCase();
      });
      if (repetido) { mostrarErro('Já existe uma trilha com esse nome nesta operação. Use um nome que identifique o trajeto.'); nome.focus(); return; }
      if (!estado) { mostrarErro('Escolha se a trilha é planejada ou já foi percorrida.'); return; }
      dados.estado = estado;
      if (estado === 'percorrida') {
        var iso = quando.value ? new Date(quando.value) : null;
        if (!iso || isNaN(iso) || iso.getTime() > Date.now() + 120000) { mostrarErro('Informe quando a trilha foi percorrida (não pode estar no futuro).'); return; }
        dados.percorrida_em = iso.toISOString();
      }
      if (novo) {
        dados.pontos = pontos;
        dados.client_id = extra ? extra.client_id : dz.client_id;
        if (extra) { dados.origem = 'importada'; if (extra.arquivo) dados.arquivo = extra.arquivo; }
      }
      btnSalvar.disabled = true;
      btnSalvar.textContent = 'Salvando…';
      try {
        var res = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: novo ? null : d.id, p_dados: dados });
        salvo = true;
        if (novo && !extra) { apagarRascunhoTrilha(); cancelarDesenho(); }
        fechar(true);
        aplicarTrilhasManuais([res]);
        UI.aviso(novo ? 'Trilha "' + res.nome + '" salva (' + ESTADO_TRILHA[res.estado].rotulo.toLowerCase() + ').' : 'Trilha salva.', 'ok');
      } catch (e) {
        // o desenho continua na tela e guardado no aparelho: dá para tentar de novo sem redesenhar
        mostrarErro('Não foi possível salvar: ' + e.message + (novo ? ' O desenho não foi perdido: tente de novo.' : ''));
        btnSalvar.disabled = false;
        btnSalvar.textContent = novo ? 'Tentar de novo' : 'Salvar';
      }
    });
    var fechar = UI.abrirModal(form, { fecharNoFundo: false, tamanho: 'largo', aoFechar: function () {
      // fechar sem salvar volta ao desenho (nada se perde)
      if (!salvo && novo && dz && est.desenho === dz) { atualizarBarraTrilha(); }
    } });
  }

  function paraCampoDataHora(v) {
    var ms = C.paraMs(v);
    if (ms == null) return '';
    var x = new Date(ms);
    function d2(n) { return (n < 10 ? '0' : '') + n; }
    return x.getFullYear() + '-' + d2(x.getMonth() + 1) + '-' + d2(x.getDate()) + 'T' + d2(x.getHours()) + ':' + d2(x.getMinutes());
  }

  function equipeDaTrilha(d) {
    var partes = [];
    var g = d.grupo_id && est.grupos.get(d.grupo_id);
    if (g) partes.push('Grupo ' + g.nome);
    var p = d.participante_id && est.participantes.get(d.participante_id);
    if (p) partes.push(nomeExibido(p));
    if (d.equipe) partes.push(d.equipe);
    return partes.join(' · ');
  }

  function verTrilhaNoMapa(d) {
    if (!est.mapa) return;
    if (est.prefsMapa[prefEstadoTrilha(d.estado)] === false) definirPrefMapa(prefEstadoTrilha(d.estado), true);
    if (trilhasOcultas().has(d.id)) alternarTrilhaOculta(d.id);
    if (telaPequena()) fecharAreas();
    UI.fecharModal();
    est.mapa.fitBounds(L.latLngBounds(d.pontos), { padding: [50, 50], maxZoom: 17 });
  }

  function alternarTrilhaOculta(id) {
    var s = trilhasOcultas();
    if (s.has(id)) s.delete(id); else s.add(id);
    gravarTrilhasOcultas();
    var t = est.trilhasManuais.get(id);
    if (t) desenharTrilhaManual(t);
    renderizarAreas();
  }

  // Trilha já salva (desenhada, importada ou planejada) enviada como trajeto a pessoas ou a um grupo: o celular segue a linha.
  function enviarTrilhaSalva(d) {
    if (!podeAlterar()) { UI.aviso('Operação encerrada: só leitura.', 'erro'); return; }
    var pts = (d.pontos || []).map(function (p) { return [p[0], p[1]]; });
    if (pts.length < 2) { UI.aviso('A trilha não tem pontos suficientes para enviar.', 'erro'); return; }
    if (pts.length > MAX_PONTOS_TRILHA) pts = window.Rotas.simplificar(pts, 1, MAX_PONTOS_TRILHA);
    var fim = pts[pts.length - 1];
    abrirEnviarDestino({ nome: String(d.nome || 'Trajeto').slice(0, 80), lat: fim[0], lng: fim[1], trajeto: pts,
      participantes: d.participante_id ? [d.participante_id] : [], grupo_id: d.grupo_id || null });
  }

  function abrirTrilhaManual(id) {
    var t = est.trilhasManuais.get(id);
    if (!t) return;
    var d = t.d;
    var e = ESTADO_TRILHA[d.estado] || ESTADO_TRILHA.planejada;
    var editavel = podeAlterar();
    var oculta = trilhasOcultas().has(d.id);
    var fechar = UI.abrirModal(UI.el('div', { classe: 'detalhe-trilha' }, [
      cabecaDetalhe({ cor: e.cor, tipo: 'Trilha · ' + e.rotulo, titulo: d.nome, etiqueta: { texto: e.rotulo, classe: e.selo } }),
      fatosDetalhe([
        ['Situação', e.dica, true],
        d.estado === 'percorrida' && d.percorrida_em ? ['Percorrida em', C.hora(d.percorrida_em) + (d.percorrida_por_nome ? ' (informado por ' + d.percorrida_por_nome + ')' : '')] : null,
        ['Comprimento', formatarComprimento(d.comprimento_m != null ? d.comprimento_m : comprimentoLinhaM(d.pontos)) + ' · ' + d.pontos.length + ' pontos'],
        ['Equipe', equipeDaTrilha(d) || 'não informada'],
        ['Percurso feito por', meioDe(d).ico + ' ' + meioDe(d).rotulo],
        ['Origem', d.origem === 'importada' ? 'Importada de arquivo' + (d.arquivo ? ' (' + d.arquivo + ')' : '') + ' · não é rastro de GPS do app' : 'Desenhada à mão no mapa · não é rastro de GPS', true],
        ['Criada', dataHoraCriacao(d.criado_em) + ' por ' + d.criado_por_nome],
        d.atualizado_por_nome && d.atualizado_em !== d.criado_em ? ['Alterada', C.hora(d.atualizado_em) + ' por ' + d.atualizado_por_nome] : null,
      ]),
      d.observacoes ? secaoDetalhe('Observações', UI.el('p', { classe: 'detalhe-texto', texto: d.observacoes })) : null,
      rodapeDetalhe([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Ver no mapa', onclick: function () { fechar(); verTrilhaNoMapa(d); } }),
        UI.el('button', { classe: 'btn', type: 'button', id: 'trilha-ocultar', texto: oculta ? 'Mostrar no mapa' : 'Ocultar no mapa', onclick: function () { fechar(); alternarTrilhaOculta(d.id); } }),
        editavel && d.estado === 'planejada' ? UI.el('button', { classe: 'btn btn-ok', type: 'button', id: 'trilha-marcar-percorrida', texto: 'Informar como percorrida', onclick: function () { abrirFormTrilha(d, 'percorrida'); } }) : null,
        editavel ? UI.el('button', { classe: 'btn', type: 'button', id: 'trilha-editar', texto: 'Editar dados', onclick: function () { abrirFormTrilha(d); } }) : null,
        editavel ? UI.el('button', { classe: 'btn', type: 'button', id: 'trilha-editar-tracado', texto: 'Editar traçado', onclick: function () { fechar(); iniciarDesenhoTrilha(d.id); } }) : null,
        editavel ? UI.el('button', { classe: 'btn', type: 'button', id: 'trilha-apagar-trechos', texto: '✂ Apagar trechos', title: 'Modo borracha: passe o dedo ou o mouse sobre o trecho a apagar',
          onclick: function () { fechar(); iniciarBorracha(d.id); } }) : null,
        editavel ? UI.el('button', { classe: 'btn', type: 'button', id: 'trilha-enviar', texto: '➝ Enviar a participante', title: 'A pessoa ou o grupo segue esta linha no celular',
          onclick: function () { fechar(); enviarTrilhaSalva(d); } }) : null,
        editavel ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'trilha-excluir', texto: 'Excluir', onclick: function () { fechar(); excluirTrilhaManual(d); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]));
  }

  /* ---------- Descanso na base e fadiga (migração 068, js/fadiga.js) ---------- */
  // O servidor abre o descanso quando a pessoa entra no raio de uma base e fecha quando ela sai. Aqui: carga,
  // tempo real e o cálculo da fadiga (tempo de busca, km individual e km do grupo desde o último descanso longo).
  async function carregarDescansos() {
    if (!est.op || est.semDescansos) return;
    var opId = est.op.id;
    try {
      var lista = await C.consultarTudo(function () {
        return C.cliente.from('descansos').select('id,participante_id,base_id,inicio,fim').eq('operacao_id', opId).order('id', { ascending: true });
      });
      if (!est.op || est.op.id !== opId) return;
      var mapa = new Map();
      lista.forEach(function (d) {
        if (!mapa.has(d.participante_id)) mapa.set(d.participante_id, []);
        mapa.get(d.participante_id).push({ inicio: C.paraMs(d.inicio), fim: d.fim ? C.paraMs(d.fim) : null, base_id: d.base_id });
      });
      est.descansos = mapa;
      est.zonasNoServidor = true;   // banco com a migração 068: os alertas de zona vêm do servidor
      est.listaSuja = true;
      est.participantes.forEach(function (p) { p._ciclo = null; });
    } catch (e) {
      if (ehTabelaAusente(e)) est.semDescansos = true;
    }
  }

  function assinarDescansos() {
    if (!est.op || est.semDescansos) return;
    var opId = est.op.id;
    if (est.canalDescansos) { try { C.cliente.removeChannel(est.canalDescansos); } catch (e) { /* ignora */ } }
    try {
      est.canalDescansos = C.cliente.channel('op-descansos-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'descansos', filter: 'operacao_id=eq.' + opId }, function () {
          clearTimeout(est.timerDescansos);
          est.timerDescansos = setTimeout(function () { carregarDescansos().then(function () { renderizarLista(); if (est.selecionado) atualizarFicha(); }); }, 500);
        })
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setTimeout(function () { if (est.op && est.op.id === opId) { carregarDescansos(); assinarDescansos(); } }, 60000);
          }
        });
    } catch (e) { /* sem tempo real: a conferência periódica atualiza */ }
  }

  function encerrarDescansos() {
    clearTimeout(est.timerDescansos);
    if (est.canalDescansos) { try { C.cliente.removeChannel(est.canalDescansos); } catch (e) { /* ignora */ } }
    est.canalDescansos = null;
    est.descansos = new Map();
    est.semDescansos = false;
    est.zonasNoServidor = false;
  }

  // Dia de referência da fadiga: o dia escolhido no filtro do mapa, ou hoje. A contagem é por dia: quem descansou
  // de um dia para o outro chega zerado. Dentro do dia, o descanso longo na base ainda zera a contagem.
  function diaDaFadiga(agora) {
    var f = est.filtroDia;
    var l = limitesDoDia(f && f.dia ? f.dia : chaveDia(agora));
    return { de: l.de, ate: l.ate, passado: l.ate <= agora };
  }

  // Ciclo de esforço do participante no dia de referência (com cache de 1 minuto: refazer a trilha de todos a cada
  // redesenho da lista seria caro).
  function cicloDoParticipante(p) {
    var F = window.Fadiga;
    var agora = C.agora();
    var dia = diaDaFadiga(agora);
    var ultimo = p.pontos.length ? p.pontos[p.pontos.length - 1] : null;
    var rows = est.descansos.get(p.id) || [];
    var chave = [Math.floor(agora / 60000), dia.de, p.pontos.length, ultimo ? ultimo.id : 0, rows.length, rows.length ? rows[rows.length - 1].fim : 0].join('|');
    if (p._ciclo && p._ciclo.chave === chave) return p._ciclo;
    var d = p.dados;
    var contato = d.ultimo_contato_em ? C.paraMs(d.ultimo_contato_em) : (ultimo ? ultimo.t : null);
    // sem contato há mais de 15 min o tempo para de contar na última notícia (não se sabe o que a pessoa está fazendo)
    var ate = d.rastreando && contato && agora - contato < 15 * 60000 ? agora : (contato || agora);
    var fim = dia.passado ? dia.ate : ate;   // dia já passado: a conta vai até o fim dele
    // o tempo de busca começa no primeiro ponto DO DIA (sem pontos no dia: zero)
    var inicioDia = null;
    p.pontos.forEach(function (x) { if (x.t >= dia.de && x.t < dia.ate && (inicioDia == null || x.t < inicioDia)) inicioDia = x.t; });
    // descansos que tocam o dia (os de outros dias não entram no tempo nem no total do dia)
    var doDia = rows.filter(function (r) { return r.inicio < dia.ate && (r.fim == null || r.fim > dia.de); });
    var cic = F.ciclo(doDia, fim, inicioDia != null ? inicioDia : fim);
    var tr = trilhaDePontos(p.pontos, true, intervalosDe(p));
    p._ciclo = { chave: chave, ciclo: cic, km: F.kmDesde(tr.segmentos, cic.inicioMs, fim) };
    return p._ciclo;
  }

  // Fadiga da pessoa: { nivel: 'verde'|'amarelo'|'vermelho', itens, texto, buscaMin, km, kmGrupo, descansando, descansoTotalMin } ou null
  // (responsáveis do painel, quem saiu da operação e quem ainda não tem trilha não têm indicador).
  // Barra vertical tipo bateria (só a apresentação): cheia e verde = pouco cansaço; média e amarela; baixa e vermelha = muito.
  // O nível vem de avaliar(); o preenchimento acompanha as estatísticas (tempo, km próprio, média do grupo).
  var TEXTO_CANSACO = ['baixo', 'moderado', 'elevado'];
  function barraCansaco(fad) {
    var resta = Math.max(0.08, window.Fadiga.restante(fad.itens));   // um fio colorido mesmo no limite
    var pct = Math.round(resta * 100);
    var rotulo = 'Cansaço ' + TEXTO_CANSACO[fad.indice] + ' (' + pct + '% de folga)';
    return '<span class="barra-cansaco barra-cansaco-' + fad.nivel + '" role="img" aria-label="' + rotulo + '" title="' + rotulo + ': ' + C.esc(fad.texto) + '">' +
      '<i style="height:' + pct + '%"></i></span>';
  }
  function fadigaDe(p) {
    var F = window.Fadiga, d = p.dados;
    if (!F || tipoDe(d) === 'responsavel' || d.removido || d.liberado_em || !p.pontos.length) return null;
    var c = cicloDoParticipante(p);
    var g = grupoDoParticipante(p), kmGrupo = null;
    if (g) {
      var ms = membrosAtivosCampo(g.id).filter(function (x) { return x.p.pontos.length && !x.p.dados.liberado_em; });
      if (ms.length) kmGrupo = F.mediaKm(ms.map(function (x) { return cicloDoParticipante(x.p).km; }));
    }
    var longo = Boolean(c.ciclo.descansando && c.ciclo.descansando.longo);
    var av = F.avaliar({ buscaMin: c.ciclo.buscaMin, km: c.km, kmGrupo: kmGrupo, emDescansoLongo: longo });
    return Object.assign(av, { buscaMin: c.ciclo.buscaMin, km: c.km, kmGrupo: kmGrupo, descansando: c.ciclo.descansando, descansoTotalMin: c.ciclo.descansoTotalMin });
  }

  // Resumo para o dashboard: pessoas e grupos (do pior para o melhor).
  function resumoFadiga() {
    var F = window.Fadiga;
    var pessoas = [], porGrupo = new Map(), cont = { verde: 0, amarelo: 0, vermelho: 0 };
    est.participantes.forEach(function (p) {
      var f = fadigaDe(p);
      if (!f) return;
      var g = grupoDoParticipante(p);
      cont[f.nivel]++;
      pessoas.push({ id: p.id, nome: nomeExibido(p), tipo: tipoDe(p.dados), grupo: g ? g.nome : null, grupoCor: g ? g.cor : null, nivel: f.nivel, indice: f.indice,
        buscaMin: f.buscaMin, km: f.km, kmGrupo: f.kmGrupo, descansando: f.descansando ? Math.round(f.descansando.min) : null,
        descansoTotalMin: Math.round(f.descansoTotalMin), texto: f.texto });
      if (g) {
        var x = porGrupo.get(g.id) || { id: g.id, nome: g.nome, cor: g.cor, pessoas: 0, indice: 0, km: 0, buscaMin: 0, vermelhos: 0, amarelos: 0 };
        x.pessoas++; x.km += f.km; x.buscaMin += f.buscaMin; x.indice = Math.max(x.indice, f.indice);
        if (f.nivel === 'vermelho') x.vermelhos++; else if (f.nivel === 'amarelo') x.amarelos++;
        porGrupo.set(g.id, x);
      }
    });
    pessoas.sort(function (a, b) { return b.indice - a.indice || b.buscaMin - a.buscaMin; });
    var grupos = Array.from(porGrupo.values()).map(function (x) {
      return Object.assign(x, { nivel: F.NOMES[x.indice], kmMedio: x.km / x.pessoas, buscaMedia: x.buscaMin / x.pessoas });
    }).sort(function (a, b) { return b.indice - a.indice || b.kmMedio - a.kmMedio; });
    return { pessoas: pessoas, grupos: grupos, contagem: cont, limites: F.LIMITES, descansoDisponivel: !est.semDescansos };
  }

  /* ---------- Áreas sem trilha (migração 066) ---------- */
  // Círculo em que o painel NÃO desenha as trilhas (por exemplo, em volta da base). Só afeta o desenho: nada é apagado.
  var RAIO_AREA_SEM_TRILHA = 50;   // m — raio inicial

  function circulosSemTrilha() {
    var r = [];
    est.areasSemTrilha.forEach(function (a) { if (a.d.ativa) r.push({ lat: a.d.lat, lng: a.d.lng, raio_m: a.d.raio_m }); });
    return r;
  }
  // Partes das linhas que ficam fora das áreas sem trilha.
  function recortarSegmentos(segs) {
    var cs = circulosSemTrilha();
    if (!cs.length || !window.TrilhaGeo) return segs;
    var saida = [];
    segs.forEach(function (s) { saida = saida.concat(window.TrilhaGeo.recortarForaDosCirculos(s, cs)); });
    return saida;
  }
  function ponteiroDentroSemTrilha(ll) {
    var cs = circulosSemTrilha();
    return Boolean(cs.length && window.TrilhaGeo && window.TrilhaGeo.dentroDeAlgum(ll[0], ll[1], cs));
  }

  function desenharAreaSemTrilha(a) {
    if (a.camada) { a.camada.remove(); a.camada = null; }
    if (!est.mapa || !est.camadaAreasSemTrilha) return;
    var d = a.d;
    // só o contorno, bem discreto (sem preenchimento: não atrapalha os toques no mapa)
    var c = L.circle([d.lat, d.lng], { radius: d.raio_m, color: '#94a3b8', weight: 1, opacity: d.ativa ? 0.5 : 0.22, dashArray: '2 5',
      fill: false, className: 'area-sem-trilha' });
    ligarCliquesMapa(c, {
      noDesenho: function (ev) { aoClicarNoMapa(ev); },
      info: function () { return { titulo: '◌ ' + (d.nome || 'Área sem trilha'), sub: (d.ativa ? 'Trilhas ocultas aqui' : 'Desativada') + ' · raio de ' + Math.round(d.raio_m) + ' m', criado: criadoEm(d, 'Criada') }; },
      detalhes: function () { abrirAreaSemTrilha(d.id); },
    });
    c.addTo(est.camadaAreasSemTrilha);
    a.camada = c;
  }

  function redesenharTrilhasDoMapa() {
    est.participantes.forEach(sujarTrilha);
    redesenharTrilhasManuais();
  }

  function aplicarAreasSemTrilha(lista, completa) {
    var vistos = new Set();
    lista.forEach(function (d) {
      vistos.add(d.id);
      var a = est.areasSemTrilha.get(d.id);
      if (!a) { a = { d: d, camada: null }; est.areasSemTrilha.set(d.id, a); }
      else a.d = d;
      desenharAreaSemTrilha(a);
    });
    if (completa) {
      est.areasSemTrilha.forEach(function (a, id) {
        if (!vistos.has(id)) { if (a.camada) a.camada.remove(); est.areasSemTrilha.delete(id); }
      });
    }
    redesenharTrilhasDoMapa();
  }

  async function carregarAreasSemTrilha() {
    if (!est.op || est.semAreasSemTrilha) return;
    var opId = est.op.id;
    try {
      var lista = await C.consultar(C.cliente.from('areas_sem_trilha').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true }));
      if (!est.op || est.op.id !== opId) return;
      aplicarAreasSemTrilha(lista || [], true);
    } catch (e) {
      // banco sem a migração 066: o resto do painel segue
      if (/areas_sem_trilha/.test(String(e.original && (e.original.message || e.original.details) || e.message))) est.semAreasSemTrilha = true;
      console.warn('Áreas sem trilha indisponíveis:', e.message);
    }
  }

  function assinarAreasSemTrilha() {
    if (!est.op || est.semAreasSemTrilha) return;
    var opId = est.op.id;
    if (est.canalAreasSemTrilha) { try { C.cliente.removeChannel(est.canalAreasSemTrilha); } catch (e) { /* ignora */ } }
    try {
      est.canalAreasSemTrilha = C.cliente.channel('op-areas-sem-trilha-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'areas_sem_trilha', filter: 'operacao_id=eq.' + opId }, function () { carregarAreasSemTrilha(); })
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setTimeout(function () { if (est.op && est.op.id === opId) { carregarAreasSemTrilha(); assinarAreasSemTrilha(); } }, 60000);
          }
        });
    } catch (e) { /* sem tempo real: recarrega ao abrir a operação e ao salvar */ }
  }

  function encerrarAreasSemTrilha() {
    if (est.canalAreasSemTrilha) { try { C.cliente.removeChannel(est.canalAreasSemTrilha); } catch (e) { /* ignora */ } }
    est.canalAreasSemTrilha = null;
    est.areasSemTrilha.forEach(function (a) { if (a.camada) a.camada.remove(); });
    est.areasSemTrilha = new Map();
    est.semAreasSemTrilha = false;
  }

  // Toque no mapa → cria a área com o raio inicial e já abre o editor (nome, raio, ligar/desligar).
  function iniciarAreaSemTrilha() {
    if (!podeAlterar() || !est.mapa) return;
    if (est.semAreasSemTrilha) { UI.aviso('O banco ainda não tem a migração 066 (áreas sem trilha).', 'erro', 9000); return; }
    var h = iniciarDesenhoExterno({
      aoClicar: function (ll) { h.encerrar(); criarAreaSemTrilha(ll); },
    });
    if (!h) return;
    h.barra('Toque no mapa no CENTRO da área em que as trilhas ficam ocultas (raio inicial de ' + RAIO_AREA_SEM_TRILHA + ' m, ajustável depois).', null, [
      UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'desenho-cancelar', texto: 'Cancelar', onclick: function () { h.encerrar(); } }),
    ]);
  }

  async function criarAreaSemTrilha(ll) {
    try {
      var d = await C.rpc('salvar_area_sem_trilha', { p_operacao: est.op.id, p_id: null, p_dados: { nome: '', lat: ll[0], lng: ll[1], raio_m: RAIO_AREA_SEM_TRILHA } });
      var a = { d: d, camada: null };
      est.areasSemTrilha.set(d.id, a);
      desenharAreaSemTrilha(a);
      redesenharTrilhasDoMapa();
      abrirAreaSemTrilha(d.id);
    } catch (e) {
      UI.aviso(e.codigo === 'funcao_ausente' ? 'O banco ainda não tem a migração 066 (áreas sem trilha).' : 'Não foi possível criar a área: ' + e.message, 'erro', 9000);
    }
  }

  function abrirAreaSemTrilha(id) {
    var a = est.areasSemTrilha.get(id);
    if (!a) return;
    var d = a.d;
    var editavel = podeAlterar();
    var nome = UI.el('input', { classe: 'campo', id: 'sem-trilha-nome', maxlength: '80', value: d.nome || '', placeholder: 'Ex.: Base, estacionamento' });
    var raio = UI.el('input', { classe: 'campo', id: 'sem-trilha-raio', type: 'number', min: '5', max: '5000', step: '5', inputmode: 'numeric', value: String(Math.round(d.raio_m)) });
    var ativa = UI.el('input', { type: 'checkbox', id: 'sem-trilha-ativa', checked: d.ativa ? true : null });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var salvo = false;
    // o círculo acompanha o raio digitado (só depois de salvar vale para as trilhas)
    raio.addEventListener('input', function () {
      var r = Number(raio.value);
      if (a.camada && r >= 5 && r <= 5000) a.camada.setRadius(r);
    });
    var btn = UI.el('button', { classe: 'btn btn-primario', type: 'submit', id: 'sem-trilha-salvar', texto: 'Salvar', disabled: editavel ? null : true });
    var form = UI.el('form', { classe: 'form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: '◌ Área sem trilha' }),
      UI.el('p', { classe: 'ajuda', texto: 'Dentro deste círculo as trilhas não são desenhadas no mapa (para não poluir, por exemplo, em volta da base). Os pontos continuam gravados: nada é apagado.' }),
      UI.campo('Nome (opcional)', nome, { para: 'sem-trilha-nome' }),
      UI.campo('Raio (m)', raio, { para: 'sem-trilha-raio', dica: 'De 5 m a 5.000 m. O padrão é ' + RAIO_AREA_SEM_TRILHA + ' m.' }),
      UI.el('label', { classe: 'linha-opcao' }, [ativa, ' Ocultar as trilhas nesta área']),
      erro,
      UI.rodape([
        editavel ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'sem-trilha-excluir', texto: 'Excluir', onclick: function () { fechar(true); excluirAreaSemTrilha(d); } }) : null,
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
        btn,
      ].filter(Boolean)),
    ]);
    var fechar = UI.abrirModal(form, { aoFechar: function () { if (!salvo) desenharAreaSemTrilha(a); } });
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var r = Number(raio.value);
      if (!(r >= 5 && r <= 5000)) { erro.textContent = 'O raio deve ficar entre 5 m e 5.000 m.'; erro.hidden = false; raio.focus(); return; }
      btn.disabled = true;
      try {
        var novo = await C.rpc('salvar_area_sem_trilha', { p_operacao: est.op.id, p_id: d.id, p_dados: { nome: nome.value.trim(), raio_m: r, ativa: ativa.checked } });
        salvo = true;
        a.d = novo;
        fechar(true);
        desenharAreaSemTrilha(a);
        redesenharTrilhasDoMapa();
        UI.aviso('Área sem trilha salva.', 'ok');
      } catch (e) {
        erro.textContent = 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
  }

  async function excluirAreaSemTrilha(d) {
    var r = await UI.confirmar({
      titulo: 'Excluir a área sem trilha' + (d.nome ? ' "' + d.nome + '"' : '') + '?',
      texto: 'As trilhas voltam a aparecer dentro dela. Nenhum ponto é apagado.',
      ok: 'Excluir área', perigo: true,
    });
    if (!r) { var a0 = est.areasSemTrilha.get(d.id); if (a0) desenharAreaSemTrilha(a0); return; }
    try {
      await C.rpc('excluir_area_sem_trilha', { p_id: d.id });
      var a = est.areasSemTrilha.get(d.id);
      if (a && a.camada) a.camada.remove();
      est.areasSemTrilha.delete(d.id);
      redesenharTrilhasDoMapa();
      UI.aviso('Área excluída.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem criou a área, quem criou a operação ou um administrador pode excluí-la.' : e.message, 'erro', 7000);
    }
  }

  /* ---------- Gravação da trilha por participante (migração 066) ---------- */
  async function alternarGravacaoTrilha(p) {
    if (!p || !podeAlterar()) return;
    var ligada = p.dados.gravar_trilha !== false;
    if (ligada) {
      var ok = await UI.confirmar({
        titulo: 'Desativar a gravação da trilha de ' + nomeExibido(p) + '?',
        texto: 'A posição atual continua aparecendo no mapa, mas o caminho deixa de ser gravado até você ligar de novo. O que já foi gravado é mantido. ' +
          'Sem trilha, os alertas de deslocamento e retorno à base dessa pessoa também deixam de funcionar.',
        ok: 'Desativar gravação', perigo: true,
      });
      if (!ok) return;
    }
    try {
      var r = await C.rpc('definir_gravacao_trilha', { p_participante: p.id, p_gravar: !ligada });
      p.dados = Object.assign({}, p.dados, { gravar_trilha: r.gravar_trilha });
      if (est.selecionado === p.id) atualizarFicha();
      est.listaSuja = true;
      UI.aviso(r.gravar_trilha ? 'Gravação da trilha de ' + nomeExibido(p) + ' ligada.' : 'Gravação da trilha de ' + nomeExibido(p) + ' desativada. Só a posição atual é mostrada.', 'ok', 7000);
    } catch (e) {
      UI.aviso(e.codigo === 'funcao_ausente' ? 'O banco ainda não tem a migração 066 (gravação por participante).' : 'Não foi possível mudar a gravação: ' + e.message, 'erro', 9000);
    }
  }

  // Balão ao tocar no rastro de GPS: de quem é a trilha e um resumo; "Detalhes da trilha" abre distância,
  // tempo, datas e relevo (estatísticas completas).
  function infoTrilhaGps(p) {
    var g = grupoDoParticipante(p);
    var pts = pontosVisiveisDe(p).filter(function (x) { return !x.na_base && (!est.filtroDia || noDia(x.t)); });
    var m = distanciaPercorridaM(p);
    var sub = [TIPOS[tipoDe(p.dados)].rotulo, g ? g.nome : null, formatarComprimento(m),
      pts.length ? C.hora(new Date(pts[0].t).toISOString(), false) + ' – ' + C.hora(new Date(pts[pts.length - 1].t).toISOString(), false) : null,
      p.dados.gravar_trilha === false ? 'gravação desligada' : null].filter(Boolean).join(' · ');
    var extras = [{ id: 'balao-ficha', texto: 'Ficha de ' + nomeExibido(p), acao: function () { selecionar(p.id); } }];
    if (podeBorrachaGps()) extras.push({ id: 'balao-apagar-trechos', texto: '✂ Apagar trechos', acao: function () { iniciarBorrachaGps(p.id); } });
    return { titulo: 'Trilha de ' + nomeExibido(p), sub: sub, botao: 'Detalhes da trilha ›', deslocY: -2, extras: extras };
  }

  function abrirDetalhesTrilha(p) {
    if (window.Ferramentas && window.Ferramentas.abrirEstatisticas) window.Ferramentas.abrirEstatisticas(p.id);
    else selecionar(p.id);
  }

  /* ---------- Borracha: apagar trechos de uma trilha desenhada ou importada ---------- */
  var RAIO_BORRACHA_PX = 16;
  function metrosPorPixel(lat) { return 40075016.686 * Math.cos(lat * Math.PI / 180) / (256 * Math.pow(2, est.mapa.getZoom())); }

  function iniciarBorracha(id) {
    var t = est.trilhasManuais.get(id);
    if (!t || !est.mapa || !podeAlterar() || !window.TrilhaGeo) return;
    var d = t.d;
    var mapa = est.mapa, cont = mapa.getContainer();
    var h = iniciarDesenhoExterno({
      aoClicar: function () { /* o toque é da borracha */ },
      aoCancelar: function () { sair(); },
    });
    if (!h) return;
    var dz = est.desenho;
    dz.borrachaDe = id;
    var pecas = [d.pontos.map(function (p) { return [p[0], p[1]]; })];
    var historico = [], ativos = new Set(), gesto = null, pincel = null, mover = false, saiu = false;
    if (t.camada) { t.camada.remove(); t.camada = null; }

    function total() { var m = 0; pecas.forEach(function (p) { m += comprimentoLinhaM(p); }); return m; }
    function desenhar() {
      h.camada.clearLayers();
      pecas.forEach(function (p, i) {
        L.polyline(p, { color: '#0b1220', weight: 7, opacity: 0.55, interactive: false }).addTo(h.camada);
        L.polyline(p, { color: '#facc15', weight: 3, interactive: false }).addTo(h.camada);
        L.circleMarker(p[0], { radius: 4, color: '#0b1220', weight: 1.5, fillColor: '#22c55e', fillOpacity: 1, interactive: false }).addTo(h.camada);
        L.circleMarker(p[p.length - 1], { radius: 4, color: '#0b1220', weight: 1.5, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(h.camada);
      });
      if (pincel) pincel.addTo(h.camada);
    }
    function barra() {
      var mudou = historico.length > 0;
      h.barra('Borracha: arraste sobre o trecho a apagar. Restam ' + formatarComprimento(total()) + ' em ' + pecas.length + ' parte(s).', null, [
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'borracha-desfazer', texto: 'Desfazer', disabled: mudou ? null : true, onclick: function () { if (historico.length) { pecas = historico.pop(); desenhar(); barra(); } } }),
        UI.el('button', { classe: 'btn btn-pequeno' + (mover ? ' btn-ativo' : ''), type: 'button', id: 'borracha-mover', texto: mover ? '✂ Voltar à borracha' : '✋ Mover mapa',
          onclick: function () { mover = !mover; aplicarModo(); barra(); } }),
        UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', id: 'borracha-concluir', texto: '✔ Concluir', disabled: mudou ? null : true, onclick: concluir }),
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'borracha-cancelar', texto: 'Cancelar', onclick: cancelar }),
      ]);
    }
    function aplicarModo() {
      cont.classList.toggle('desenho-livre', !mover);
      if (mover) { mapa.dragging.enable(); mapa.doubleClickZoom.enable(); mapa.boxZoom.enable(); }
      else { mapa.dragging.disable(); mapa.doubleClickZoom.disable(); mapa.boxZoom.disable(); }
    }
    function ehControle(el) { return el && el.closest && el.closest('.leaflet-control-container, .leaflet-control, .leaflet-popup, #barra-desenho'); }
    function apagarEm(ll) {
      var raioM = RAIO_BORRACHA_PX * metrosPorPixel(ll.lat);
      var saida = [], mexeu = false;
      pecas.forEach(function (p) {
        var r = window.TrilhaGeo.apagarComPincel(p, [[ll.lat, ll.lng]], raioM);
        if (r.length !== 1 || r[0].length !== p.length) mexeu = true;
        saida = saida.concat(r);
      });
      if (mexeu) pecas = saida;
      return mexeu;
    }
    function apagarAte(ll) {
      // pontos intermediários: um arrasto rápido não pode deixar "buracos" sem apagar
      var raioM = RAIO_BORRACHA_PX * metrosPorPixel(ll.lat);
      var u = gesto.ultimo, passos = Math.max(1, Math.ceil(u.distanceTo(ll) / (raioM / 2)));
      var mexeu = false;
      for (var i = 1; i <= passos; i++) {
        var q = L.latLng(u.lat + (ll.lat - u.lat) * i / passos, u.lng + (ll.lng - u.lng) * i / passos);
        if (apagarEm(q)) mexeu = true;
      }
      gesto.ultimo = ll;
      return mexeu;
    }
    function aoDescer(ev) {
      if (mover || saiu || ehControle(ev.target) || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      ativos.add(ev.pointerId);
      if (ativos.size > 1) { gesto = null; return; }   // pinça: zoom do mapa
      ev.preventDefault(); ev.stopPropagation();
      try { cont.setPointerCapture(ev.pointerId); } catch (e) { /* ignora */ }
      var ll = mapa.mouseEventToLatLng(ev);
      gesto = { id: ev.pointerId, ultimo: ll, snapshot: pecas.map(function (p) { return p.slice(); }), mexeu: false };
      if (apagarEm(ll)) gesto.mexeu = true;
      mostrarPincel(ll);
      if (gesto.mexeu) { historico.push(gesto.snapshot); gesto.registrado = true; desenhar(); barra(); }
    }
    function aoMover(ev) {
      if (saiu) return;
      if (!mover && !ehControle(ev.target)) mostrarPincel(mapa.mouseEventToLatLng(ev));
      if (!gesto || ev.pointerId !== gesto.id) return;
      ev.preventDefault();
      var lista = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      if (!lista.length) lista = [ev];
      var mexeu = false;
      lista.forEach(function (e2) { if (apagarAte(mapa.mouseEventToLatLng(e2))) mexeu = true; });
      if (mexeu) {
        if (!gesto.registrado) { historico.push(gesto.snapshot); gesto.registrado = true; }
        desenhar(); barra();
      }
    }
    function aoSubir(ev) {
      ativos.delete(ev.pointerId);
      if (gesto && ev.pointerId === gesto.id) gesto = null;
    }
    function mostrarPincel(ll) {
      var px = RAIO_BORRACHA_PX;
      if (!pincel) pincel = L.circleMarker(ll, { radius: px, color: '#f97316', weight: 1.5, fillColor: '#f97316', fillOpacity: 0.12, interactive: false });
      pincel.setLatLng(ll);
      if (!h.camada.hasLayer(pincel)) pincel.addTo(h.camada);
    }
    function sair() {
      if (saiu) return;
      saiu = true;
      cont.removeEventListener('pointerdown', aoDescer, true);
      cont.removeEventListener('pointermove', aoMover, true);
      cont.removeEventListener('pointerup', aoSubir, true);
      cont.removeEventListener('pointercancel', aoSubir, true);
      cont.classList.remove('desenho-livre');
      mapa.dragging.enable(); mapa.doubleClickZoom.enable(); mapa.boxZoom.enable();
      var t2 = est.trilhasManuais.get(id);
      if (t2) desenharTrilhaManual(t2);
    }
    async function cancelar() {
      if (historico.length) {
        var ok = await UI.confirmar({ titulo: 'Descartar o que foi apagado?', texto: 'A trilha continua como estava.', ok: 'Descartar', cancelar: 'Continuar apagando' });
        if (!ok || est.desenho !== dz) return;
      }
      h.encerrar();
    }
    async function concluir() {
      if (!historico.length) return;
      if (!pecas.length) {
        var excl = await UI.confirmar({ titulo: 'Você apagou a trilha inteira', texto: 'Quer excluir a trilha "' + d.nome + '"?', ok: 'Excluir trilha', cancelar: 'Voltar à borracha', perigo: true });
        if (!excl || est.desenho !== dz) return;
        h.encerrar();
        excluirTrilhaManual(d);
        return;
      }
      var btnC = $('borracha-concluir'); if (btnC) btnC.disabled = true;
      try {
        var res = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: d.id, p_dados: { pontos: pecas[0] } });
        aplicarTrilhasManuais([res]);
        var extras = 0, falhas = 0;
        for (var i = 1; i < pecas.length; i++) {
          try {
            var novo = await C.rpc('salvar_trilha_manual', { p_operacao: est.op.id, p_id: null, p_dados: dadosParteDaTrilha(d, pecas[i], i + 1) });
            aplicarTrilhasManuais([novo]);
            extras++;
          } catch (e2) { falhas++; }
        }
        h.encerrar();
        UI.aviso('Trilha "' + d.nome + '" atualizada' + (extras ? ' e dividida em ' + (extras + 1) + ' partes' : '') + '.' +
          (falhas ? ' ' + falhas + ' parte(s) não puderam ser salvas (nome repetido ou falha de rede): o trecho foi perdido.' : ''), falhas ? 'erro' : 'ok', falhas ? 12000 : 7000);
      } catch (e) {
        if (btnC) btnC.disabled = false;
        UI.aviso('Não foi possível salvar: ' + e.message + ' O desenho continua na tela: tente de novo.', 'erro', 9000);
      }
    }
    cont.addEventListener('pointerdown', aoDescer, true);
    cont.addEventListener('pointermove', aoMover, true);
    cont.addEventListener('pointerup', aoSubir, true);
    cont.addEventListener('pointercancel', aoSubir, true);
    dz.desligar = sair;
    aplicarModo();
    mapa.fitBounds(L.latLngBounds(pecas[0]), { padding: [60, 60], maxZoom: 18 });
    desenhar();
    barra();
  }


  /* ---------- Borracha na trilha de GPS dos participantes (migração 071) ---------- */
  // Apaga trechos da trilha de quem está na busca (mesmo ainda ativo) SEM apagar posições: o trecho é escondido (trilhas_ocultas),
  // para todos os responsáveis, no mapa dos participantes e no link público. Os pontos novos, fora do trecho, continuam aparecendo.
  function podeBorrachaGps() { return Boolean(podeAlterar() && !est.semTrechosApagados && window.TrilhaGeo); }
  function emBorrachaGps(p) { return Boolean(est.desenho && est.desenho.borrachaGpsDe === p.id); }
  function pontosDesenhaveisDe(p) {
    return pontosVisiveisDe(p).filter(function (pt) { return !pt.na_base && (pt.prec == null || pt.prec <= LIM.precisaoTrilhaM); });
  }
  function participantesComTrilha() {
    return Array.from(est.participantes.values()).filter(function (p) { return tipoDe(p.dados) !== 'responsavel' && pontosDesenhaveisDe(p).length >= 2; })
      .sort(function (a, b) { return nomeExibido(a).localeCompare(nomeExibido(b), 'pt-BR'); });
  }

  async function carregarTrechosApagados() {
    if (!est.op || est.semTrechosApagados) return;
    var opId = est.op.id;
    try {
      var lista = await C.consultarTudo(function () {
        return C.cliente.from('trilhas_ocultas').select('participante_id,intervalos').eq('operacao_id', opId).order('participante_id', { ascending: true });
      });
      if (!est.op || est.op.id !== opId) return;
      var mapa = new Map();
      lista.forEach(function (r) {
        var iv = (r.intervalos || []).map(function (i) { return { de: C.paraMs(i.de), ate: C.paraMs(i.ate) }; })
          .filter(function (i) { return i.de != null && i.ate != null; });
        if (iv.length) mapa.set(r.participante_id, window.TrilhaGeo.unirIntervalos(iv));
      });
      aplicarTrechosApagados(mapa);
    } catch (e) {
      if (ehTabelaAusente(e)) est.semTrechosApagados = true;
    }
  }

  function aplicarTrechosApagados(mapa) {
    var antes = est.trechosApagados || new Map();
    var assin = function (iv) { return (iv || []).map(function (i) { return i.de + '-' + i.ate; }).join('|'); };
    est.trechosApagados = mapa;
    est.participantes.forEach(function (p) {
      if (assin(antes.get(p.id)) === assin(mapa.get(p.id))) return;
      p._ciclo = null;   // fadiga e distância refeitas sem o que foi apagado
      sujarTrilha(p);
      if (est.selecionado === p.id) atualizarFicha();
    });
    est.listaSuja = true;
    renderizarAreas();
  }

  function assinarTrechosApagados() {
    if (!est.op || est.semTrechosApagados) return;
    var opId = est.op.id;
    if (est.canalTrechosApagados) { try { C.cliente.removeChannel(est.canalTrechosApagados); } catch (e) { /* ignora */ } }
    try {
      est.canalTrechosApagados = C.cliente.channel('op-trilhas-ocultas-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trilhas_ocultas', filter: 'operacao_id=eq.' + opId }, function () {
          clearTimeout(est.timerTrechosApagados);
          est.timerTrechosApagados = setTimeout(carregarTrechosApagados, 400);
        })
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setTimeout(function () { if (est.op && est.op.id === opId) { carregarTrechosApagados(); assinarTrechosApagados(); } }, 60000);
          }
        });
    } catch (e) { /* sem tempo real: a conferência periódica atualiza */ }
  }

  function encerrarTrechosApagados() {
    clearTimeout(est.timerTrechosApagados);
    if (est.canalTrechosApagados) { try { C.cliente.removeChannel(est.canalTrechosApagados); } catch (e) { /* ignora */ } }
    est.canalTrechosApagados = null;
    est.trechosApagados = new Map();
    est.semTrechosApagados = false;
  }

  async function salvarTrechosOcultos(p, intervalos) {
    var r = await C.rpc('salvar_trilha_oculta', { p_participante: p.id, p_intervalos: intervalos.map(function (i) {
      return { de: new Date(i.de).toISOString(), ate: new Date(i.ate).toISOString() };
    }) });
    var mapa = new Map(est.trechosApagados);
    if (intervalos.length) mapa.set(p.id, intervalos); else mapa.delete(p.id);
    aplicarTrechosApagados(mapa);
    return r;
  }

  async function restaurarTrechosGps(pid) {
    var p = est.participantes.get(pid);
    var iv = intervalosDe(p);
    if (!p || !podeBorrachaGps() || !iv || !iv.length) return;
    var ok = await UI.confirmar({ titulo: 'Restaurar os trechos apagados?', texto: 'A trilha de ' + nomeExibido(p) + ' volta a aparecer inteira (' + iv.length + ' trecho' + (iv.length > 1 ? 's' : '') + ' apagado' + (iv.length > 1 ? 's' : '') + ').', ok: 'Restaurar' });
    if (!ok) return;
    try {
      await salvarTrechosOcultos(p, []);
      UI.aviso('Trilha de ' + nomeExibido(p) + ' restaurada.', 'ok');
    } catch (e) { UI.aviso('Não foi possível restaurar: ' + e.message, 'erro', 8000); }
  }

  // Escolher de quem é a trilha (Ferramentas e lista de trilhas)
  function escolherTrilhaGpsParaApagar() {
    if (!est.op || !podeBorrachaGps()) {
      if (est.semTrechosApagados) UI.aviso('O servidor ainda não tem a borracha da trilha de GPS (migração 071).', 'erro', 8000);
      return;
    }
    var lista = participantesComTrilha();
    var corpo = UI.el('div', { classe: 'escolha-trilha-gps' });
    var fechar = UI.abrirModal(UI.el('div', { classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Apagar trechos da trilha de GPS' }, [UI.dica(
        'Escolha de quem é a trilha e passe a borracha sobre o trecho no mapa, como num app de desenho. O trecho só some do mapa: as posições continuam guardadas e dá para restaurar. Vale para todos os responsáveis, para o mapa dos participantes e para o link público.')]),
      corpo,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]));
    if (!lista.length) { corpo.appendChild(UI.el('p', { classe: 'muted', id: 'escolha-trilha-vazio', texto: 'Ninguém tem trilha de GPS gravada ainda.' })); return; }
    // quem está com a ficha aberta vem primeiro
    lista.sort(function (a, b) { return (b.id === est.selecionado) - (a.id === est.selecionado); });
    lista.forEach(function (p) {
      var iv = intervalosDe(p);
      var km = distanciaPercorridaM(p);
      corpo.appendChild(UI.el('button', { classe: 'item-area', type: 'button', 'data-participante': p.id, onclick: function () { fechar(); iniciarBorrachaGps(p.id); } }, [
        UI.el('span', { classe: 'chip-cor', style: 'background:' + corDoParticipante(p) }),
        UI.el('span', { classe: 'item-area-txt' }, [
          UI.el('strong', { texto: nomeExibido(p) + (p.id === est.selecionado ? ' (ficha aberta)' : '') }),
          UI.el('small', { classe: 'muted', texto: [TIPOS[tipoDe(p.dados)].rotulo, formatarComprimento(km), p.pontos.length + ' pontos', iv && iv.length ? iv.length + ' trecho(s) apagado(s)' : null].filter(Boolean).join(' · ') }),
        ]),
      ]));
    });
  }

  // Seção "Trilhas de GPS" do painel Setores, trilhas e pontos
  function renderizarListaTrilhasGps() {
    var ul = $('lista-trilhas-gps');
    if (!ul) return;
    var lista = participantesComTrilha();
    var editavel = podeBorrachaGps();
    $('areas-apagar-trechos').hidden = !editavel || !lista.length;
    $('trilhas-gps-vazio').hidden = lista.length > 0;
    ul.innerHTML = '';
    lista.forEach(function (p) {
      var iv = intervalosDe(p);
      var km = distanciaPercorridaM(p);
      ul.appendChild(UI.el('li', { classe: 'item-trilha' }, [
        UI.el('button', { classe: 'item-area', type: 'button', 'data-trilha-gps': p.id, onclick: function () { selecionar(p.id); } }, [
          UI.el('span', { classe: 'chip-cor', style: 'background:' + corDoParticipante(p) }),
          UI.el('span', { classe: 'item-area-txt' }, [
            UI.el('strong', { texto: nomeExibido(p) }),
            UI.el('small', { classe: 'muted', texto: [TIPOS[tipoDe(p.dados)].rotulo, formatarComprimento(km), p.pontos.length + ' pontos', iv && iv.length ? iv.length + ' trecho(s) apagado(s)' : null].filter(Boolean).join(' · ') }),
          ]),
        ]),
        editavel ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', 'data-apagar-trechos': p.id, texto: '✂ Apagar', title: 'Borracha na trilha desta pessoa', onclick: function () { iniciarBorrachaGps(p.id); } }) : null,
      ]));
    });
  }

  function iniciarBorrachaGps(pid) {
    var p = est.participantes.get(pid);
    if (!p || !est.mapa || !podeBorrachaGps()) return;
    var pts = pontosDesenhaveisDe(p);
    if (pts.length < 2) { UI.aviso(nomeExibido(p) + ' ainda não tem trilha para apagar.', 'erro'); return; }
    var G = window.TrilhaGeo, mapa = est.mapa, cont = mapa.getContainer();
    var h = iniciarDesenhoExterno({ aoClicar: function () { /* o toque é da borracha */ }, aoCancelar: function () { sair(); } });
    if (!h) return;
    var dz = est.desenho;
    dz.borrachaGpsDe = pid;
    var apagados = new Set(), historico = [], ativos = new Set(), gesto = null, pincel = null, mover = false, saiu = false, quadro = null;
    desenharTrilha(p);   // a trilha normal sai do mapa enquanto a borracha trabalha nela

    function pecas() {
      var r = [], atual = [];
      pts.forEach(function (pt) {
        if (apagados.has(pt.id)) { if (atual.length) r.push(atual); atual = []; }
        else atual.push([pt.lat, pt.lng]);
      });
      if (atual.length) r.push(atual);
      return r;
    }
    function desenhar() {
      quadro = null;
      h.camada.clearLayers();
      pecas().forEach(function (seg) {
        L.polyline(seg, { color: '#0b1220', weight: 8, opacity: 0.6, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(h.camada);
        L.polyline(seg, { color: '#facc15', weight: 4, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(h.camada);
        L.circleMarker(seg[0], { radius: 4, color: '#0b1220', weight: 1.5, fillColor: '#22c55e', fillOpacity: 1, interactive: false }).addTo(h.camada);
        L.circleMarker(seg[seg.length - 1], { radius: 4, color: '#0b1220', weight: 1.5, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(h.camada);
      });
      if (pincel) pincel.addTo(h.camada);
    }
    function agendarDesenho() { if (!quadro) quadro = requestAnimationFrame(desenhar); }
    function barra() {
      var mudou = historico.length > 0;
      var iv = intervalosDe(p);
      h.barra('Borracha na trilha de ' + nomeExibido(p) + ': arraste sobre o trecho a apagar. Apagado agora: ' + apagados.size + ' ponto(s). Os pontos continuam guardados.', null, [
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'borracha-desfazer', texto: 'Desfazer', disabled: mudou ? null : true, onclick: function () { if (historico.length) { apagados = historico.pop(); desenhar(); barra(); } } }),
        UI.el('button', { classe: 'btn btn-pequeno' + (mover ? ' btn-ativo' : ''), type: 'button', id: 'borracha-mover', texto: mover ? '✂ Voltar à borracha' : '✋ Mover mapa', onclick: function () { mover = !mover; aplicarModo(); barra(); } }),
        iv && iv.length ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'borracha-restaurar', texto: '↺ Restaurar apagados (' + iv.length + ')', onclick: async function () { await restaurarTrechosGps(pid); if (!(intervalosDe(p) || []).length && est.desenho === dz) h.encerrar(); } }) : null,
        UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', id: 'borracha-concluir', texto: '✔ Concluir', disabled: mudou ? null : true, onclick: concluir }),
        UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'borracha-cancelar', texto: 'Cancelar', onclick: cancelar }),
      ]);
    }
    function aplicarModo() {
      cont.classList.toggle('desenho-livre', !mover);
      if (mover) { mapa.dragging.enable(); mapa.doubleClickZoom.enable(); mapa.boxZoom.enable(); }
      else { mapa.dragging.disable(); mapa.doubleClickZoom.disable(); mapa.boxZoom.disable(); }
    }
    function ehControle(el) { return el && el.closest && el.closest('.leaflet-control-container, .leaflet-control, .leaflet-popup, #barra-desenho'); }
    function apagarEm(ll) {
      var raioM = RAIO_BORRACHA_PX * metrosPorPixel(ll.lat), mexeu = false;
      for (var i = 0; i < pts.length; i++) {
        var pt = pts[i];
        if (!apagados.has(pt.id) && C.distancia(ll.lat, ll.lng, pt.lat, pt.lng) <= raioM) { apagados.add(pt.id); mexeu = true; }
      }
      return mexeu;
    }
    function apagarAte(ll) {
      // pontos intermediários: um arrasto rápido não pode deixar "buracos" sem apagar
      var raioM = RAIO_BORRACHA_PX * metrosPorPixel(ll.lat);
      var u = gesto.ultimo, passos = Math.max(1, Math.ceil(u.distanceTo(ll) / (raioM / 2))), mexeu = false;
      for (var i = 1; i <= passos; i++) {
        if (apagarEm(L.latLng(u.lat + (ll.lat - u.lat) * i / passos, u.lng + (ll.lng - u.lng) * i / passos))) mexeu = true;
      }
      gesto.ultimo = ll;
      return mexeu;
    }
    function aoDescer(ev) {
      if (mover || saiu || ehControle(ev.target) || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      ativos.add(ev.pointerId);
      if (ativos.size > 1) { gesto = null; return; }   // pinça: zoom do mapa
      ev.preventDefault(); ev.stopPropagation();
      try { cont.setPointerCapture(ev.pointerId); } catch (e) { /* ignora */ }
      var ll = mapa.mouseEventToLatLng(ev);
      gesto = { id: ev.pointerId, ultimo: ll, snapshot: new Set(apagados), registrado: false };
      var mexeu = apagarEm(ll);
      mostrarPincel(ll);
      if (mexeu) { historico.push(gesto.snapshot); gesto.registrado = true; agendarDesenho(); barra(); }
    }
    function aoMover(ev) {
      if (saiu) return;
      if (!mover && !ehControle(ev.target)) mostrarPincel(mapa.mouseEventToLatLng(ev));
      if (!gesto || ev.pointerId !== gesto.id) return;
      ev.preventDefault();
      var lista = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      if (!lista.length) lista = [ev];
      var mexeu = false;
      lista.forEach(function (e2) { if (apagarAte(mapa.mouseEventToLatLng(e2))) mexeu = true; });
      if (mexeu) {
        if (!gesto.registrado) { historico.push(gesto.snapshot); gesto.registrado = true; }
        agendarDesenho(); barra();
      }
    }
    function aoSubir(ev) { ativos.delete(ev.pointerId); if (gesto && ev.pointerId === gesto.id) gesto = null; }
    function mostrarPincel(ll) {
      if (!pincel) pincel = L.circleMarker(ll, { radius: RAIO_BORRACHA_PX, color: '#f97316', weight: 1.5, fillColor: '#f97316', fillOpacity: 0.12, interactive: false });
      pincel.setLatLng(ll);
      if (!h.camada.hasLayer(pincel)) pincel.addTo(h.camada);
    }
    function sair() {
      if (saiu) return;
      saiu = true;
      cancelAnimationFrame(quadro);
      cont.removeEventListener('pointerdown', aoDescer, true);
      cont.removeEventListener('pointermove', aoMover, true);
      cont.removeEventListener('pointerup', aoSubir, true);
      cont.removeEventListener('pointercancel', aoSubir, true);
      cont.classList.remove('desenho-livre');
      mapa.dragging.enable(); mapa.doubleClickZoom.enable(); mapa.boxZoom.enable();
      dz.borrachaGpsDe = null;
      sujarTrilha(p);   // a trilha volta ao mapa (já sem os trechos apagados, se foi salvo)
    }
    async function cancelar() {
      if (historico.length) {
        var ok = await UI.confirmar({ titulo: 'Descartar o que foi apagado?', texto: 'A trilha continua como estava.', ok: 'Descartar', cancelar: 'Continuar apagando' });
        if (!ok || est.desenho !== dz) return;
      }
      h.encerrar();
    }
    async function concluir() {
      if (!historico.length) return;
      var btnC = $('borracha-concluir'); if (btnC) btnC.disabled = true;
      var novos = G.intervalosApagados(pts, apagados);
      var todos = G.unirIntervalos((intervalosDe(p) || []).concat(novos));
      if (todos.length > 300) {
        UI.aviso('São trechos demais (' + todos.length + '). Restaure alguns ou apague trechos maiores de uma vez.', 'erro', 9000);
        if (btnC) btnC.disabled = false;
        return;
      }
      try {
        await salvarTrechosOcultos(p, todos);
        var tudo = pecas().length === 0;
        h.encerrar();
        UI.aviso('Trechos da trilha de ' + nomeExibido(p) + ' apagados do mapa' + (tudo ? ' (a trilha inteira)' : '') + '. Os pontos continuam guardados: dá para restaurar.', 'ok', 8000);
      } catch (e) {
        if (btnC) btnC.disabled = false;
        UI.aviso('Não foi possível salvar: ' + e.message + ' O que você apagou continua na tela: tente de novo.', 'erro', 9000);
      }
    }
    cont.addEventListener('pointerdown', aoDescer, true);
    cont.addEventListener('pointermove', aoMover, true);
    cont.addEventListener('pointerup', aoSubir, true);
    cont.addEventListener('pointercancel', aoSubir, true);
    dz.desligar = sair;
    aplicarModo();
    mapa.fitBounds(L.latLngBounds(pts.map(function (pt) { return [pt.lat, pt.lng]; })), { padding: [60, 60], maxZoom: 18 });
    desenhar();
    barra();
  }

  // Uma parte separada pela borracha vira uma trilha nova, com os mesmos dados da original e um nome único.
  function dadosParteDaTrilha(d, pontos, n) {
    var usados = new Set(Array.from(est.trilhasManuais.values()).map(function (x) { return x.d.nome.trim().toLowerCase(); }));
    var base = String(d.nome).slice(0, 66), nome, k = n;
    do { nome = base + ' (parte ' + k + ')'; k++; } while (usados.has(nome.toLowerCase()));
    var dados = { client_id: C.uuid(), nome: nome, estado: d.estado, pontos: pontos, meio: d.meio || 'equipe', cor: d.cor || null,
      equipe: d.equipe || '', observacoes: d.observacoes || '', grupo_id: d.grupo_id || null, participante_id: d.participante_id || null,
      origem: d.origem === 'importada' ? 'importada' : 'desenho', arquivo: d.arquivo || null };
    if (d.estado === 'percorrida') dados.percorrida_em = d.percorrida_em;
    return dados;
  }

  /* ---------- Áreas proibidas (migração 061) ---------- */
  // Polígono que a equipe NÃO deve entrar. Não é setor de busca: não entra em POA, POD nem missões.
  var ESTILO_PROIBIDA = { color: '#dc2626', weight: 2, opacity: 0.9, fillColor: '#dc2626', fillOpacity: 0.18, dashArray: '6 4' };
  function desenharAreaProibida(a) {
    if (a.camada) { a.camada.remove(); a.camada = null; }
    if (!est.mapa || !est.camadaAreasProibidas || !Array.isArray(a.d.pontos) || a.d.pontos.length < 3 || !areaProibidaNoFiltro(a.d)) return;
    var pol = L.polygon(a.d.pontos, Object.assign({ pane: 'trilhasDesenhadas', className: 'area-proibida' }, ESTILO_PROIBIDA));
    ligarCliquesMapa(pol, {
      noDesenho: function (ev) { aoClicarNoMapa(ev); },
      info: function () { return { titulo: (a.d.tipo === 'perigo' ? '⚠ ' : '⛔ ') + a.d.nome, sub: (a.d.tipo === 'perigo' ? 'Área de perigo' : 'Área proibida') + (a.d.motivo ? ' · ' + a.d.motivo : ''), criado: criadoEm(a.d, 'Criada') }; },
      detalhes: function () { abrirAreaProibida(a.d.id); },
      sobrepostos: itensSobrepostosEm,
    });
    pol.addTo(est.camadaAreasProibidas);
    a.camada = pol;
  }

  function aplicarAreasProibidas(lista, completa) {
    var vistos = new Set();
    lista.forEach(function (d) {
      vistos.add(d.id);
      var a = est.areasProibidas.get(d.id);
      if (!a) { a = { d: d, camada: null }; est.areasProibidas.set(d.id, a); }
      else a.d = d;
      desenharAreaProibida(a);
    });
    if (completa) {
      est.areasProibidas.forEach(function (a, id) {
        if (!vistos.has(id)) { if (a.camada) a.camada.remove(); est.areasProibidas.delete(id); }
      });
    }
  }

  async function carregarAreasProibidas() {
    if (!est.op) return;
    var opId = est.op.id;
    try {
      var lista = await C.consultar(C.cliente.from('areas_proibidas').select('*').eq('operacao_id', opId).order('criado_em', { ascending: true }));
      if (!est.op || est.op.id !== opId) return;
      aplicarAreasProibidas(lista || [], true);
    } catch (e) {
      // banco sem a migração 061: o resto do painel segue
      console.warn('Áreas proibidas indisponíveis:', e.message);
    }
  }

  function assinarAreasProibidas() {
    if (!est.op) return;
    var opId = est.op.id;
    if (est.canalAreasProibidas) { try { C.cliente.removeChannel(est.canalAreasProibidas); } catch (e) { /* ignora */ } }
    try {
      est.canalAreasProibidas = C.cliente.channel('op-areas-proibidas-' + opId + '-' + Date.now())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'areas_proibidas', filter: 'operacao_id=eq.' + opId }, function () { carregarAreasProibidas(); })
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setTimeout(function () { if (est.op && est.op.id === opId) { carregarAreasProibidas(); assinarAreasProibidas(); } }, 60000);
          }
        });
    } catch (e) { /* sem tempo real: recarrega ao abrir a operação e ao salvar */ }
  }

  function abrirFormAreaProibida(pontos) {
    if (!podeAlterar()) return;
    var nome = UI.el('input', { classe: 'campo', id: 'area-proibida-nome', maxlength: '80', autocomplete: 'off', placeholder: 'Ex.: Mina desativada' });
    var motivo = UI.el('textarea', { classe: 'campo', id: 'area-proibida-motivo', rows: '3', maxlength: '500', placeholder: 'Por que a equipe não pode entrar aqui' });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-primario', type: 'submit', id: 'area-proibida-salvar', texto: 'Marcar área proibida' });
    var form = UI.el('form', { classe: 'form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Área proibida' }),
      UI.el('p', { classe: 'ajuda', texto: 'Marca no mapa um lugar que a equipe não deve entrar. Aparece para todos os responsáveis desta operação.' }),
      UI.campo('Nome', nome, { para: 'area-proibida-nome' }),
      UI.campo('Motivo', motivo, { para: 'area-proibida-motivo', largo: true }),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var n = nome.value.replace(/\s+/g, ' ').trim();
      if (!n) { erro.textContent = 'Dê um nome para a área.'; erro.hidden = false; nome.focus(); return; }
      btn.disabled = true;
      try {
        var criada = await C.rpc('salvar_area_proibida', { p_operacao: est.op.id, p_id: null, p_dados: { nome: n, pontos: pontos, motivo: motivo.value.trim() } });
        fechar(true);
        var a = { d: criada, camada: null };
        est.areasProibidas.set(criada.id, a);
        desenharAreaProibida(a);
        UI.aviso('Área proibida marcada.', 'ok');
      } catch (e) {
        erro.textContent = 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
  }

  function abrirAreaProibida(id) {
    var a = est.areasProibidas.get(id);
    if (!a) return;
    var d = a.d;
    var editavel = podeAlterar();
    var fechar = UI.abrirModal(UI.el('div', { classe: 'detalhe-trilha' }, [
      UI.el('h2', { id: 'modal-titulo', texto: '⛔ ' + d.nome }),
      UI.el('p', { classe: 'detalhe-texto', texto: d.motivo || 'Sem motivo informado.' }),
      UI.el('p', { classe: 'muted', texto: d.pontos.length + ' cantos · criada por ' + d.criado_por_nome + ' em ' + dataHoraCriacao(d.criado_em) }),
      rodapeDetalhe([
        editavel ? UI.el('button', { classe: 'btn btn-perigo', type: 'button', id: 'area-proibida-excluir', texto: 'Excluir', onclick: function () { fechar(); excluirAreaProibida(d); } }) : null,
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ].filter(Boolean)),
    ]));
  }

  async function excluirAreaProibida(d) {
    var r = await UI.confirmar({
      titulo: 'Excluir a área proibida "' + d.nome + '"?',
      texto: 'A área some do mapa de todos os responsáveis. Setores, participantes e trilhas não são afetados.',
      ok: 'Excluir área',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('excluir_area_proibida', { p_id: d.id });
      var a = est.areasProibidas.get(d.id);
      if (a && a.camada) a.camada.remove();
      est.areasProibidas.delete(d.id);
      UI.aviso('Área excluída.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem desenhou a área, quem criou a operação ou um administrador pode excluí-la.' : e.message, 'erro', 7000);
    }
  }

 async function excluirTrilhaManual(d) {
    var r = await UI.confirmar({
      titulo: 'Excluir a trilha "' + d.nome + '"?',
      texto: 'A linha desenhada some do mapa de todos os responsáveis. Setores, participantes e rastros de GPS não são afetados.',
      ok: 'Excluir trilha',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('excluir_trilha_manual', { p_id: d.id });
      tirarTrilhaManualDoMapa(est.trilhasManuais.get(d.id));
      est.trilhasManuais.delete(d.id);
      if (est.trilhaRealce === 'tm:' + d.id) est.trilhaRealce = null;
      renderizarAreas();
      UI.aviso('Trilha excluída.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem desenhou a trilha, quem criou a operação ou um administrador pode excluí-la.' : e.message, 'erro', 7000);
    }
  }

  function renderizarListaTrilhas() {
    var ul = $('lista-trilhas');
    ul.innerHTML = '';
    var vazio = $('trilhas-vazio');
    vazio.hidden = est.trilhasManuais.size > 0;
    vazio.textContent = est.semTrilhasManuais ? 'Trilhas desenhadas indisponíveis: o banco ainda não tem a migração 028.'
      : est.erroTrilhasManuais ? 'Não foi possível carregar as trilhas: ' + est.erroTrilhasManuais
      : 'Nenhuma trilha desenhada.';
    var ocultas = trilhasOcultas();
    Array.from(est.trilhasManuais.values()).sort(function (a, b) { return a.d.nome.localeCompare(b.d.nome, 'pt-BR'); }).forEach(function (t) {
      var d = t.d;
      var e = ESTADO_TRILHA[d.estado] || ESTADO_TRILHA.planejada;
      var oculta = ocultas.has(d.id);
      var catOff = est.prefsMapa[prefEstadoTrilha(d.estado)] === false;
      var sub = meioDe(d).ico + ' ' + [formatarComprimento(d.comprimento_m != null ? d.comprimento_m : comprimentoLinhaM(d.pontos)), equipeDaTrilha(d) || d.criado_por_nome].join(' · ');
      ul.appendChild(UI.el('li', { classe: 'item-trilha' + (oculta || catOff ? ' trilha-oculta' : '') }, [
        UI.el('button', { classe: 'item-area', type: 'button', 'data-trilha': d.id, onclick: function () { abrirTrilhaManual(d.id); } }, [
          UI.el('span', { classe: 'lg-trilha-desenhada lg-' + d.estado, 'aria-hidden': 'true' }),
          UI.el('span', { classe: 'item-area-txt' }, [UI.el('strong', { texto: d.nome }), UI.el('small', { classe: 'muted', texto: sub })]),
          UI.el('span', { classe: 'selo ' + e.selo, texto: e.rotulo }),
        ]),
        UI.el('button', { classe: 'btn-olho', type: 'button', 'data-olho-trilha': d.id, 'aria-pressed': String(!oculta),
          title: catOff ? 'Categoria "' + e.rotulo.toLowerCase() + '" desligada nas camadas' : oculta ? 'Mostrar no mapa' : 'Ocultar no mapa',
          'aria-label': (oculta ? 'Mostrar ' : 'Ocultar ') + d.nome + ' no mapa', texto: oculta ? '◌' : '◉',
          onclick: function () { alternarTrilhaOculta(d.id); } }),
        // Excluir direto da lista (a linha some do mapa de todos). Só para quem pode alterar a operação;
        // o servidor confere quem desenhou, quem criou a operação ou o administrador.
        podeAlterar() ? UI.el('button', { classe: 'btn btn-pequeno btn-perigo btn-excluir-trilha', type: 'button', 'data-excluir-trilha': d.id,
          title: 'Excluir esta trilha desenhada', 'aria-label': 'Excluir a trilha ' + d.nome, texto: '🗑',
          onclick: function () { excluirTrilhaManual(d); } }) : null,
      ]));
    });
  }

  /* ---------- Altitude pelo modelo digital de terreno ---------------- */
  // Ladrilhos "Terrarium" (Terrain Tiles / AWS Open Data): altura = R*256 + G + B/256 − 32768.
  var cacheDem = new Map();
  function ladrilhoDem(z, x, y) {
    var chave = z + '/' + x + '/' + y;
    if (cacheDem.has(chave)) return cacheDem.get(chave);
    var p = new Promise(function (resolve) {
      var img = new Image();
      var t = setTimeout(function () { resolve(null); }, 10000);
      img.crossOrigin = 'anonymous';
      img.onload = function () {
        clearTimeout(t);
        try {
          var cv = document.createElement('canvas');
          cv.width = cv.height = 256;
          var cx = cv.getContext('2d');
          cx.drawImage(img, 0, 0);
          resolve(cx.getImageData(0, 0, 256, 256).data);
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { clearTimeout(t); resolve(null); };
      img.src = URL_DEM.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    });
    p.then(function (v) { if (!v) cacheDem.delete(chave); });
    cacheDem.set(chave, p);
    return p;
  }

  async function altitudeEm(lat, lng) {
    var z = 13, n = Math.pow(2, z);
    var x = (lng + 180) / 360 * n;
    var r = lat * Math.PI / 180;
    var y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
    var tx = Math.floor(x), ty = Math.floor(y);
    var px = Math.min(255, Math.floor((x - tx) * 256)), py = Math.min(255, Math.floor((y - ty) * 256));
    var dados = await ladrilhoDem(z, tx, ty);
    if (!dados) return null;
    var i = (py * 256 + px) * 4;
    return dados[i] * 256 + dados[i + 1] + dados[i + 2] / 256 - 32768;
  }

  /* ---------- Relevo em 3D (MapLibre GL, carregado só quando aberto) -- */
  var MAPLIBRE = {
    js: 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js',
    jsSri: 'sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj',
    css: 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css',
    cssSri: 'sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V',
  };
  var carregandoMapLibre = null;
  function carregarMapLibre() {
    if (window.maplibregl) return Promise.resolve();
    if (carregandoMapLibre) return carregandoMapLibre;
    carregandoMapLibre = new Promise(function (resolve, reject) {
      var css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = MAPLIBRE.css; css.integrity = MAPLIBRE.cssSri; css.crossOrigin = 'anonymous';
      document.head.appendChild(css);
      var sc = document.createElement('script');
      sc.src = MAPLIBRE.js; sc.integrity = MAPLIBRE.jsSri; sc.crossOrigin = 'anonymous';
      sc.onload = function () {
        if (window.maplibregl) resolve();
        else { carregandoMapLibre = null; reject(new Error('a biblioteca 3D não respondeu')); }
      };
      sc.onerror = function () { carregandoMapLibre = null; reject(new Error('não foi possível carregar a biblioteca 3D')); };
      document.head.appendChild(sc);
    });
    return carregandoMapLibre;
  }

  function suportaWebGL() {
    try {
      var c = document.createElement('canvas');
      return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
    } catch (e) { return false; }
  }

  var BASES_3D = {
    osm: { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19, attribution: '© OpenStreetMap' },
    topo: { tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'], maxzoom: 17, attribution: '© OpenStreetMap, SRTM | © OpenTopoMap (CC-BY-SA)' },
    satelite: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], maxzoom: 19, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' },
  };

  // Régua circular (js/regua.js): o botão do topo e o item de Ferramentas fazem a mesma coisa.
  function alternarRegua() {
    if (!est.mapa || !window.Regua) return;
    var ligada = window.Regua.alternar(est.mapa);
    $('btn-regua').setAttribute('aria-pressed', String(ligada));
    $('btn-regua').classList.toggle('btn-ativo', ligada);
    $('menu-regua').setAttribute('aria-pressed', String(ligada));
    UI.aviso(ligada ? 'Régua circular ligada: os números são o raio, medido a partir do centro da tela.' : 'Régua circular desligada.', 'ok', 4000);
  }

  async function abrirRelevo3D() {
    if (!est.mapa) return;
    fecharMenu(false);
    fecharCamadas(false);
    cancelarDesenho();
    var caixa = $('visao-3d');
    caixa.hidden = false;
    document.body.classList.add('visao-3d-aberta');
    atualizarModoVisao();
    var nota = $('visao-3d-nota');
    nota.textContent = 'Carregando o relevo em 3D…';
    if (!suportaWebGL()) {
      nota.textContent = 'Este aparelho ou navegador não tem suporte a gráficos 3D (WebGL). Use o tipo de mapa "Topográfico" no painel Camadas, sobre o mapa.';
      return;
    }
    try {
      await carregarMapLibre();
    } catch (e) {
      nota.textContent = 'Não foi possível abrir o 3D: ' + e.message + '. Verifique a internet. O mapa normal continua funcionando.';
      return;
    }
    if (caixa.hidden) return;
    var base = BASES_3D[est.camadaAtual] || BASES_3D.osm;
    var c = est.mapa.getCenter();
    var mapa3d = new window.maplibregl.Map({
      container: 'visao-3d-mapa',
      style: {
        version: 8,
        sources: {
          base: { type: 'raster', tiles: base.tiles, tileSize: 256, maxzoom: base.maxzoom, attribution: base.attribution },
          dem: { type: 'raster-dem', tiles: [URL_DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'Elevação: Terrain Tiles (Mapzen/AWS) — SRTM e outras fontes' },
        },
        layers: [
          { id: 'base', type: 'raster', source: 'base' },
          { id: 'sombreamento', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.45 } },
        ],
        terrain: { source: 'dem', exaggeration: 1.5 },
      },
      center: [c.lng, c.lat],
      zoom: Math.max(2, est.mapa.getZoom() - 1),
      pitch: 60,
      maxPitch: 80,
      attributionControl: { compact: true },
    });
    mapa3d.addControl(new window.maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    est.visao3d = { mapa: mapa3d, marcadores: [], itens: [], assinatura: null, popup: null, agendado: false };
    var v3d = est.visao3d;
    // a câmera muda de altura ao girar, inclinar ou dar zoom: os itens se agrupam (ou se separam) na hora
    mapa3d.on('move', function () {
      if (v3d.agendado) return;
      v3d.agendado = true;
      requestAnimationFrame(function () { v3d.agendado = false; desenharVisao3D(false); });
    });
    mapa3d.on('load', function () {
      if (!est.visao3d || est.visao3d.mapa !== mapa3d) return;
      adicionarDados3D();
      nota.textContent = 'Relevo 3D real a partir do modelo digital de terreno (Terrain Tiles/AWS — SRTM e outras fontes, resolução de cerca de 30 m), com exagero vertical de 1,5×. ' +
        'Arraste com dois dedos (ou com o botão direito) para girar e inclinar; toque no terreno para ver a altitude. Mostra as posições do momento em que foi aberto: toque em "Atualizar posições".';
    });
    mapa3d.on('error', function (ev) {
      if (ev && ev.sourceId === 'dem' && !est.visao3d.avisouDem) {
        est.visao3d.avisouDem = true;
        UI.aviso('Parte do relevo não carregou (sem conexão com o modelo de terreno).', 'erro', 7000);
      }
    });
    mapa3d.on('click', async function (e) {
      var m = await altitudeEm(e.lngLat.lat, e.lngLat.lng);
      if (!est.visao3d || est.visao3d.mapa !== mapa3d) return;
      if (est.visao3d.popup) est.visao3d.popup.remove();
      est.visao3d.popup = new window.maplibregl.Popup({ closeButton: true, className: 'popup-3d' })
        .setLngLat(e.lngLat)
        .setText((m == null ? 'Altitude indisponível' : 'Altitude ≈ ' + Math.round(m).toLocaleString('pt-BR') + ' m') + ' · ' + C.coord(e.lngLat.lat) + ', ' + C.coord(e.lngLat.lng))
        .addTo(mapa3d);
    });
  }

  // Setores, trilhas, participantes e pontos sobre o relevo (retrato do momento).
  function adicionarDados3D() {
    var v = est.visao3d;
    if (!v) return;
    var m = v.mapa;
    var setores = { type: 'FeatureCollection', features: [] };
    est.setores.forEach(function (s) {
      var anel = verticesSetor(s.d).map(function (p) { return [p[1], p[0]]; });
      anel.push(anel[0]);
      setores.features.push({ type: 'Feature', properties: { cor: s.d.cor }, geometry: { type: 'Polygon', coordinates: [anel] } });
    });
    var trilhas = { type: 'FeatureCollection', features: [] };
    est.participantes.forEach(function (p) {
      if (!p.trilhaVisivel) return;
      trilhaDe(p).segmentos.forEach(function (seg) {
        if (seg.length < 2) return;
        trilhas.features.push({ type: 'Feature', properties: { cor: corDoParticipante(p) }, geometry: { type: 'LineString', coordinates: seg.map(function (q) { return [q[1], q[0]]; }) } });
      });
    });
    if (m.getSource('setores')) {
      m.getSource('setores').setData(setores);
      m.getSource('trilhas').setData(trilhas);
    } else {
      m.addSource('setores', { type: 'geojson', data: setores });
      m.addLayer({ id: 'setores-fundo', type: 'fill', source: 'setores', paint: { 'fill-color': ['get', 'cor'], 'fill-opacity': 0.18 } });
      m.addLayer({ id: 'setores-borda', type: 'line', source: 'setores', paint: { 'line-color': ['get', 'cor'], 'line-width': 2.5 } });
      m.addSource('trilhas', { type: 'geojson', data: trilhas });
      m.addLayer({ id: 'trilhas-halo', type: 'line', source: 'trilhas', paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.5 } });
      m.addLayer({ id: 'trilhas', type: 'line', source: 'trilhas', paint: { 'line-color': ['get', 'cor'], 'line-width': 3.5 } });
    }
    v.itens = [];
    est.participantes.forEach(function (p) {
      var pos = posicaoAtual(p);
      if (!pos || p.dados.removido || foraDoMapa(p)) return;
      v.itens.push({ lng: pos.lng, lat: pos.lat, tipo: 'pessoa', nome: nomeExibido(p),
        titulo: nomeExibido(p) + ' — posição ' + C.idade(pos.t), html: htmlSimbolo(p), antigo: posicaoAntiga(p) });
    });
    est.pontosInt.forEach(function (pi) {
      var d = pi.d, cat = catDoPonto(d);
      v.itens.push({ lng: d.lng, lat: d.lat, tipo: 'ponto', nome: d.titulo, titulo: cat.rotulo + ': ' + d.titulo, html: htmlMarcaPonto(d) });
    });
    desenharVisao3D(true);
  }

  // Visão 3D: a partir de 50 m de altura da câmera, os itens que ficam juntos na tela viram um selo com a contagem
  // (tocar aproxima e ele se abre). Abaixo disso, cada pessoa e cada ponto aparece sozinho, como antes.
  function desenharVisao3D(forcar) {
    var v = est.visao3d;
    if (!v || !v.mapa || !window.Agrupar3D) return;
    var m = v.mapa;
    var c = m.getCenter();
    var altura = window.Agrupar3D.alturaCameraM({ lat: c.lat, zoom: m.getZoom(), pitchGraus: m.getPitch(), alturaTelaPx: m.getContainer().clientHeight });
    var agrupar = altura >= window.Agrupar3D.ALTURA_AGRUPAR_M;
    var grupos;
    if (agrupar) {
      var projetados = v.itens.map(function (it, i) { var q = m.project([it.lng, it.lat]); return { x: q.x, y: q.y, i: i }; });
      grupos = window.Agrupar3D.agruparPorTela(projetados, 36);
    } else {
      grupos = v.itens.map(function (it, i) { return { membros: [i] }; });
    }
    var assinatura = grupos.map(function (g) { return g.membros.join('.'); }).join('|');
    if (!forcar && assinatura === v.assinatura) return;   // mesma composição: não recria os marcadores
    v.assinatura = assinatura;
    v.marcadores.forEach(function (mk) { mk.remove(); });
    v.marcadores = [];
    grupos.forEach(function (g) {
      var itens = g.membros.map(function (i) { return v.itens[i]; });
      if (itens.length === 1) {
        var it = itens[0];
        var el = document.createElement('div');
        el.className = it.tipo === 'pessoa' ? 'mk3d' + (it.antigo ? ' antigo' : '') : 'mk3d mk3d-poi';
        el.innerHTML = it.html;
        el.title = it.titulo;
        v.marcadores.push(new window.maplibregl.Marker({ element: el, anchor: it.tipo === 'ponto' ? 'bottom' : 'center' }).setLngLat([it.lng, it.lat]).addTo(m));
        return;
      }
      var lng = 0, lat = 0;
      itens.forEach(function (it) { lng += it.lng; lat += it.lat; });
      lng /= itens.length; lat /= itens.length;
      var nomes = itens.map(function (it) { return it.nome; });
      var selo = document.createElement('button');
      selo.type = 'button';
      selo.className = 'mk3d-grupo';
      selo.textContent = String(itens.length);
      selo.title = itens.length + ' itens aqui: ' + nomes.slice(0, 8).join(', ') + (nomes.length > 8 ? '…' : '') + ' · toque para aproximar';
      selo.setAttribute('aria-label', selo.title);
      selo.addEventListener('click', function (ev) {
        ev.stopPropagation();
        // aproxima o suficiente para os itens voltarem a aparecer sozinhos
        var dz = Math.max(1, Math.ceil(Math.log2(altura / (window.Agrupar3D.ALTURA_AGRUPAR_M * 0.9))));
        m.easeTo({ center: [lng, lat], zoom: m.getZoom() + dz, duration: 600 });
      });
      v.marcadores.push(new window.maplibregl.Marker({ element: selo }).setLngLat([lng, lat]).addTo(m));
    });
  }

  function fecharRelevo3D() {
    var caixa = $('visao-3d');
    if (!caixa || caixa.hidden) return;
    caixa.hidden = true;
    document.body.classList.remove('visao-3d-aberta');
    atualizarModoVisao();
    if (est.visao3d) {
      try { est.visao3d.mapa.remove(); } catch (e) { /* ignora */ }
      est.visao3d = null;
    }
    $('visao-3d-mapa').innerHTML = '';
  }

  /* ------------------------------------------------------------------ */
  /* Presença e posição do próprio responsável                            */
  /* ------------------------------------------------------------------ */
  // Registra este responsável no mapa da operação (sem posição até o aparelho enviar a primeira localização).
  async function entrarComoResponsavel() {
    if (!est.op || est.op.status !== 'ativa') return;
    var opId = est.op.id;
    try {
      var row = await C.rpc('entrar_como_responsavel', { p_operacao: opId });
      if (!est.op || est.op.id !== opId || !row) return;
      est.meuPart = row.id;
      upsertParticipante(row);
      renderizarLista();
      verificarMensagensParaMim();
      if (est.compartilhando) enviarMeuSinal();
    } catch (e) { /* tenta de novo no próximo ciclo */ }
  }

  var TEXTO_MINHA_POS = {
    desligada: 'sem envio · toque para tentar',
    iniciando: 'ligando…',
    ativa: 'ligada',
    sem_sinal: 'ligada · procurando sinal',
    bloqueada: 'bloqueada no navegador',
    indisponivel: 'indisponível',
    outro_aparelho: 'enviada por outro aparelho seu',
    longe: 'desligada · você está longe da operação',
  };

  // O botão só aparece como "ligado" com a permissão concedida E coordenadas chegando.
  // Sem chave nem texto permanente no menu: só avisa quando a localização deste aparelho
  // tem um problema que exige ação (bloqueada no navegador ou sem GPS). Some sozinho ao resolver.
  var AVISO_GPS = {
    bloqueada: 'A localização está bloqueada neste navegador. Sem ela, sua posição não chega à equipe.',
    indisponivel: 'Este aparelho não oferece localização. Sem ela, sua posição não chega à equipe.',
    outro_aparelho: 'Sua posição já é enviada por outro aparelho seu. Para enviar por este, use o botão abaixo.',
    longe: 'Você está longe da operação e escolheu não compartilhar a sua localização. Para compartilhar, use o botão abaixo.',
  };
  function atualizarEstadoGps() {
    var e = est.minhaPosEstado;
    var texto = AVISO_GPS[e] || '';
    var caixa = $('gps-alerta');
    if (caixa) {
      caixa.hidden = !texto;
      $('gps-alerta-texto').textContent = texto;
      $('gps-alerta-como').hidden = e !== 'bloqueada';
      $('gps-alerta-tentar').textContent = e === 'outro_aparelho' ? 'Usar este aparelho' : e === 'longe' ? 'Compartilhar mesmo assim' : 'Tentar de novo';
    }
    // "longe" é uma escolha da pessoa, não um problema: fica só a linha no menu, sem destaque nem aviso de erro
    $('ferramentas').classList.toggle('alerta-gps', Boolean(texto) && e !== 'longe');
    if (texto && e !== 'longe' && est.avisoGpsFeito !== e) UI.aviso(texto, 'erro', 8000);
    est.avisoGpsFeito = texto ? e : null;
    atualizarFilaMinha();
    atualizarBotaoMinhaTrilha();
  }

  function chaveMinhaPosAqui() { return 'gbs-minha-pos-aqui:' + (est.op ? est.op.id : ''); }

  // O mesmo responsável com o painel aberto em dois aparelhos (ex.: computador do
  // posto de comando e celular): só um compartilha, para a trilha não "pular"
  // entre os dois. Se outro aparelho dele já está enviando, este não liga sozinho.
  function outroAparelhoCompartilhando() {
    var p = est.meuPart && est.participantes.get(est.meuPart);
    if (!p) return false;
    var d = p.dados;
    var recente = d.ultima_posicao_em && C.agora() - C.paraMs(d.ultima_posicao_em) < 120000;
    var aqui = Date.now() - Number(C.local.ler(chaveMinhaPosAqui(), 0) || 0) < 180000;
    return Boolean(d.rastreando && recente && !aqui);
  }

  // Registro da trilha do responsável: opcional, liga e desliga só pelo botão, sempre com confirmação.
  // Menu Ferramentas em seções recolhíveis (o estado fica neste aparelho) e busca pelo nome da função.
  var CHAVE_SECOES_MENU = 'gbs-menu-secoes-fechadas';
  function iniciarSecoesMenu() {
    var menu = $('menu-ferramentas'), filtro = $('menu-filtro');
    if (!menu || !filtro) return;
    var fechadas = new Set(C.local.ler(CHAVE_SECOES_MENU, []) || []);
    var secoes = Array.prototype.slice.call(menu.querySelectorAll('.menu-secao'));
    function aplicarSecao(sec) {
      var aberta = !fechadas.has(sec.getAttribute('data-secao')) || Boolean(filtro.value.trim());
      sec.classList.toggle('fechada', !aberta);
      sec.querySelector('.menu-secao-titulo').setAttribute('aria-expanded', String(aberta));
    }
    secoes.forEach(function (sec) {
      sec.querySelector('.menu-secao-titulo').addEventListener('click', function () {
        if (filtro.value.trim()) return;
        var id = sec.getAttribute('data-secao');
        if (fechadas.has(id)) fechadas.delete(id); else fechadas.add(id);
        C.local.gravar(CHAVE_SECOES_MENU, Array.from(fechadas));
        aplicarSecao(sec);
      });
      aplicarSecao(sec);
    });
    function semAcento(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
    filtro.addEventListener('input', function () {
      var q = semAcento(filtro.value.trim());
      Array.prototype.forEach.call(menu.querySelectorAll('.menu-lista .menu-item, .menu-lista .menu-tema'), function (it) {
        it.classList.toggle('filtrado', Boolean(q) && semAcento(it.textContent + ' ' + (it.title || '')).indexOf(q) === -1);
      });
      secoes.forEach(function (sec) {
        aplicarSecao(sec);
        sec.hidden = Boolean(q) && !sec.querySelector('.menu-secao-itens > :not(.filtrado):not([hidden]):not(.menu-sol)');
      });
    });
    // Enter: abre a primeira função encontrada
    filtro.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      var it = menu.querySelector('.menu-lista .menu-item:not(.filtrado):not([hidden]):not(.fora-do-menu)');
      if (it && it.tagName === 'BUTTON') { ev.preventDefault(); it.click(); }
    });
  }

  function chaveMinhaTrilha() { return 'gbs-minha-trilha:' + (est.op ? est.op.id : ''); }
  function acharMeuRegistro() {
    if (est.meuPart || !est.usuario) return;
    est.participantes.forEach(function (p) {
      if (!est.meuPart && p.dados.user_id === est.usuario.id && p.dados.tipo === 'responsavel' && !p.dados.removido) est.meuPart = p.dados.id;
    });
    if (est.meuPart) verificarMensagensParaMim();
  }
  function atualizarBotaoMinhaTrilha() {
    var b = $('menu-minha-trilha');
    if (!b) return;
    var ligado = est.gravandoTrilha || est.iniciandoMinhaPos;
    b.setAttribute('aria-pressed', String(Boolean(ligado)));
    b.classList.toggle('btn-ativo', Boolean(ligado));
    $('menu-minha-trilha-estado').textContent = est.iniciandoMinhaPos ? 'ligando…'
      : est.gravandoTrilha ? (est.minhaPosEstado === 'ativa' ? 'gravando' : 'gravando · sem sinal')
      : est.compartilhando ? 'só localização' : 'desligado';
  }
  // Grava a trilha (pontos enviados à trilha) ou para de gravar. A localização continua ligada nos dois casos.
  async function alternarMinhaTrilha() {
    if (!est.op || est.op.status !== 'ativa' || est.iniciandoMinhaPos) return;
    if (est.gravandoTrilha) {
      var parar = await UI.confirmar({ titulo: 'Parar a gravação da sua trilha?', ok: 'Parar gravação',
        texto: 'Sua localização continua no mapa para a equipe. O que já foi gravado continua na trilha. Para voltar a gravar, toque de novo em "Gravar minha trilha".' });
      if (!parar) return;
      pararGravacaoTrilha();
      UI.aviso('Gravação da trilha parada. Sua localização continua no mapa.', 'ok');
      return;
    }
    var gravar = await UI.confirmar({ titulo: 'Gravar a sua trilha?', ok: 'Gravar trilha',
      texto: 'Os seus passos passam a ser gravados como trilha no mapa até você parar. Mantenha o painel aberto e a tela ligada.' });
    if (!gravar) return;
    if (!est.compartilhando) {
      if (!('geolocation' in navigator) || !window.isSecureContext) {
        est.minhaPosEstado = 'indisponivel';
        atualizarEstadoGps();
        return;
      }
      await verificarPermissaoMinha();
      if (est.permissaoMinha === 'denied') { est.minhaPosEstado = 'bloqueada'; atualizarEstadoGps(); mostrarComoLiberarMinha(); return; }
      await ligarMinhaPosicao(false);
      if (!est.compartilhando) return;
    }
    est.gravandoTrilha = true;
    C.local.gravar(chaveMinhaTrilha(), 1);
    atualizarBotaoMinhaTrilha();
    atualizarEstadoGps();
  }
  function pararGravacaoTrilha() {
    est.gravandoTrilha = false;
    C.local.apagar(chaveMinhaTrilha());
    clearTimeout(est.timerMinhaFila);
    est.timerMinhaFila = null;
    enviarMinhaFila();   // o que já foi gravado vai para a trilha
    atualizarBotaoMinhaTrilha();
    atualizarEstadoGps();
  }
  async function oferecerRetomarMinhaTrilha() {
    if (!Number(C.local.ler(chaveMinhaTrilha(), 0))) return;
    var opId = est.op.id;
    var sim = await UI.confirmar({ titulo: 'Retomar o registro da sua trilha?', ok: 'Retomar', cancelar: 'Não registrar',
      texto: 'Você estava registrando a sua trilha neste aparelho quando o painel foi fechado. Quer continuar?' });
    if (!est.op || est.op.id !== opId) return;
    if (!sim) { C.local.apagar(chaveMinhaTrilha()); return; }
    est.gravandoTrilha = true;
    if (!est.compartilhando) ligarMinhaPosicao(false);
    atualizarBotaoMinhaTrilha();
  }

  // Permissions API: acompanha mudanças (ex.: o responsável liberou nas configurações).
  async function verificarPermissaoMinha() {
    var r = await window.GPS.consultarPermissao();
    est.permissaoMinha = r.estado;
    if (r.status && !est.statusPermissaoMinha) {
      est.statusPermissaoMinha = r.status;
      r.status.onchange = function () {
        est.permissaoMinha = r.status.state;
        if (!est.op || est.op.status !== 'ativa') return;
        // liberou depois de tentar ligar: segue o pedido já confirmado
        if (est.permissaoMinha === 'granted' && est.minhaPosEstado === 'bloqueada' && Number(C.local.ler(chaveMinhaTrilha(), 0))) {
          ligarMinhaPosicao(true);
        } else if (est.permissaoMinha === 'denied' && est.compartilhando) {
          pararMinhaPosicao(true);
          est.minhaPosEstado = 'bloqueada';
          atualizarEstadoGps();
        }
      };
    }
    if (est.permissaoMinha === 'granted' && est.minhaPosEstado === 'bloqueada' && est.op && est.op.status === 'ativa' && Number(C.local.ler(chaveMinhaTrilha(), 0))) {
      ligarMinhaPosicao(true);
    }
  }

  // A localização do responsável não tem liga/desliga: se o envio parou
  // (bloqueio, falha, outro aparelho), tenta de novo neste aparelho.
  async function garantirMinhaPosicao() {
    if (est.iniciandoMinhaPos) return;
    if (est.compartilhando) {
      UI.aviso('Sua localização está no mapa para a equipe. Para gravar a sua trilha, use "Gravar minha trilha" em Ferramentas.', 'ok');
      return;
    }
    if (!est.op || est.op.status !== 'ativa') return;
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      UI.aviso('Este navegador não oferece localização (é preciso abrir o painel por https://).', 'erro', 7000);
      return;
    }
    await verificarPermissaoMinha();
    if (est.permissaoMinha === 'denied') { mostrarComoLiberarMinha(); return; }
    // "Compartilhar mesmo assim" (estava longe e tinha escolhido não compartilhar): o toque já é a resposta
    if (est.minhaPosEstado === 'longe') { C.local.gravar(chaveLonge(), 'sim'); ligarMinhaPosicao(true); return; }
    ligarMinhaPosicao(false);
  }

  function mostrarComoLiberarMinha() {
    var inst = window.GPS.instrucoesLocalizacao('navegador');
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', texto: inst.titulo }),
      UI.el('ol', { classe: 'perm-passos' }, inst.passos.map(function (t) { return UI.el('li', { texto: t }); })),
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Verificar de novo', onclick: function () { fechar(); ligarMinhaPosicao(false); } }),
      ]),
    ]));
  }

  // Liga a coleta: um único observador do GPS, nunca duplicado.
  async function ligarMinhaPosicao(automatico) {
    if (est.compartilhando || est.iniciandoMinhaPos || !est.op || est.op.status !== 'ativa') return;
    var opId = est.op.id;
    est.iniciandoMinhaPos = true;
    est.minhaPosEstado = 'iniciando';
    atualizarEstadoGps();
    prepararAudio();
    try {
      if (!est.meuPart) await entrarComoResponsavel();
      if (!est.meuPart) throw new Error('Não foi possível registrar você no mapa. Verifique a conexão.');
      abrirMinhaTrilha();
      var teste = await new Promise(function (resolve) {
        navigator.geolocation.getCurrentPosition(
          function (pos) { resolve({ ok: true, pos: pos }); },
          function (err) { resolve({ ok: false, codigo: err.code }); },
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
        );
      });
      if (!est.op || est.op.id !== opId || est.op.status !== 'ativa') return;   // trocou de operação nesse meio-tempo
      if (!teste.ok && teste.codigo === 1) {
        est.minhaPosEstado = 'bloqueada';
        est.permissaoMinha = 'denied';
        if (!automatico) mostrarComoLiberarMinha();   // no automático, o aviso do menu Ferramentas basta
        return;
      }
      // Longe do local da operação (ou da base): pergunta antes de pôr a localização no mapa da equipe.
      if (teste.ok && !(await confirmarCompartilharDeLonge(teste.pos, automatico))) {
        est.minhaPosEstado = 'longe';
        return;
      }
      if (!est.op || est.op.id !== opId || est.op.status !== 'ativa') return;
      est.compartilhando = true;
      atualizarChipDeslocamento();
      est.filtroMeu.reiniciar();
      est.ultimoAceitoMeu = null;
      if (teste.ok) {
        processarMinhaPosicao(teste.pos);
        if (est.minhaPosEstado === 'iniciando') est.minhaPosEstado = 'sem_sinal';   // leitura descartada (antiga/inválida)
      } else {
        est.gpsMeu = teste.codigo === 2 ? 'indisponivel' : 'sem_sinal';
        est.minhaPosEstado = 'sem_sinal';
      }
      iniciarMeuWatch();
      pedirTelaLigada();
      enviarMeuSinal();
      if (!automatico || est.minhaPosEstado !== 'ativa') UI.aviso(est.minhaPosEstado === 'ativa'
        ? 'Sua localização está no mapa para a equipe. Mantenha o painel aberto.'
        : 'Localização ligada, mas ainda sem sinal de GPS.', est.minhaPosEstado === 'ativa' ? 'ok' : 'erro', 7000);
    } catch (e) {
      est.minhaPosEstado = 'desligada';
      UI.aviso(e.message, 'erro');
    } finally {
      est.iniciandoMinhaPos = false;
      atualizarEstadoGps();
    }
  }

  // Quem abre o painel longe do local da operação (em casa, no quartel) normalmente NÃO quer aparecer no mapa: o
  // marcador distante confunde a equipe, estica o enquadramento e entra no relatório. Devolve true para compartilhar.
  // A resposta fica guardada neste aparelho, por operação: ao abrir de novo (automático) não pergunta outra vez;
  // no toque em "Minha posição" pergunta sempre. Perto do local nada muda (compartilha direto, como antes).
  function chaveLonge() { return 'gbs-longe-' + (est.op ? est.op.id : ''); }
  async function confirmarCompartilharDeLonge(pos, automatico) {
    var c = centroDaOperacao();
    if (!c || !pos || !pos.coords) return true;
    var d = C.distancia(c.lat, c.lng, pos.coords.latitude, pos.coords.longitude);
    if (!(d > LONGE_DA_OPERACAO_M + (pos.coords.accuracy || 0))) return true;
    var guardada = C.local.ler(chaveLonge(), null);
    if (automatico && guardada === 'sim') return true;
    if (automatico && guardada === 'nao') return false;
    var opId = est.op.id, chave = chaveLonge();
    var km = Math.round(d / 1000).toLocaleString('pt-BR');
    var sim = await UI.confirmar({
      titulo: 'Você está longe da operação',
      texto: 'Este aparelho está a cerca de ' + km + ' km ' + (c.tipo === 'base' ? 'da base' : 'do local da operação') +
        '. Deseja compartilhar a sua localização mesmo assim? Ela aparece no mapa da equipe e no relatório.',
      ok: 'Compartilhar mesmo assim', cancelar: 'Não compartilhar',
    });
    C.local.gravar(chave, sim ? 'sim' : 'nao');
    if (!est.op || est.op.id !== opId) return false;
    if (!sim) UI.aviso('Sua localização não está sendo compartilhada. Para ligar depois: Ferramentas → "Compartilhar mesmo assim".', 'ok', 8000);
    return Boolean(sim);
  }

  function iniciarMeuWatch() {
    if (est.watchId != null) return;
    est.meuWatchEm = Date.now();
    est.watchId = navigator.geolocation.watchPosition(processarMinhaPosicao, erroMeuGps, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 30000,
    });
  }

  // Sem leituras por 90 s com o painel visível: reinicia o observador (sempre um só).
  function vigiarMeuGps() {
    if (!est.compartilhando || document.visibilityState !== 'visible' || est.gpsMeu === 'negado') return;
    var ultima = est.ultimoAceitoMeu ? est.ultimoAceitoMeu.recebidaEm || 0 : 0;
    if (Date.now() - Math.max(ultima, est.meuWatchEm) < CFG_GPS.reiniciarMs) return;
    if (est.watchId != null) { navigator.geolocation.clearWatch(est.watchId); est.watchId = null; }
    iniciarMeuWatch();
  }

  function processarMinhaPosicao(pos) {
    if (!est.compartilhando) return;
    var r = est.filtroMeu.processar(pos);
    if (r.atual) {
      var a = r.atual;
      est.ultimoAceitoMeu = { lat: a.lat, lng: a.lng, prec: a.prec, t: a.t, recebidaEm: a.recebidaEm };
      est.gpsMeu = a.prec != null && a.prec > 50 ? 'fraco' : 'ok';
      est.minhaPosEstado = 'ativa';
      verificarChegadaAoLocal(a.lat, a.lng);
      // ao iniciar a operação, o mapa vai para a sua localização (uma vez por operação) — menos no deslocamento até o local
      if (est.mapa && est.op && est.centradoNoInicio !== est.op.id) {
        est.centradoNoInicio = est.op.id;
        if (emDeslocamento()) focarNoLocalDaOperacao();
        else est.mapa.setView([a.lat, a.lng], Math.max(est.mapa.getZoom(), 16));
      }
      atualizarChipDeslocamento();
    }
    if (r.atual && !est.gravandoTrilha) enviarPosicaoAtual();
    if (r.pontos.length && est.gravandoTrilha) {
      var rapido = r.rapido;
      // gravado primeiro no aparelho (IndexedDB), com id único; depois enviado
      guardarMinhaPosicao(r.pontos.map(function (p) { return { id: C.uuid(), lat: p.lat, lng: p.lng, prec: p.prec, t: p.t }; })).then(function () {
        // envio logo em seguida (o primeiro na hora; ~1 s em veículo; ~1,5 s a pé), sem adiar o que já está marcado
        if (!est.timerMinhaFila) {
          est.timerMinhaFila = setTimeout(function () { est.timerMinhaFila = null; enviarMinhaFila(); },
            !est.enviouMinhaAlguma ? 300 : rapido ? CFG_GPS.envioRapidoMs : CFG_GPS.envioPeMs);
        }
      });
    }
    atualizarEstadoGps();
  }

  // Fila offline da "Minha posição" (a mesma da página do participante).
  function abrirMinhaTrilha() {
    if (!est.meuPart || !est.op) return Promise.resolve(null);
    var pid = est.meuPart;
    if (est.filaMinha && est.filaMinha.ids.participanteId === pid) return Promise.resolve(est.filaMinha);
    if (est.abrindoMinha && est.abrindoMinha.pid === pid) return est.abrindoMinha.promessa;
    var promessa = window.TrilhaLocal.abrir({ participanteId: pid, userId: est.usuario && est.usuario.id, operacaoId: est.op.id })
      .then(function (f) {
        est.abrindoMinha = null;
        if (est.meuPart !== pid) return null;
        est.filaMinha = f;
        var buf = est.bufferMinha;
        est.bufferMinha = [];
        return (buf.length ? f.adicionar(buf).then(avaliarGravacaoMinha) : Promise.resolve()).then(function () { enviarMinhaFila(); return f; });
      })
      .catch(function () { est.abrindoMinha = null; return null; });
    est.abrindoMinha = { pid: pid, promessa: promessa };
    return promessa;
  }

  // Ponto só é "salvo" quando o aparelho confirma a gravação; senão o usuário é avisado (no máximo 1 vez por minuto).
  function avaliarGravacaoMinha(res) {
    if (res && res.duraveis === false && Date.now() - (est.ultimoAvisoGravacaoMinha || 0) > 60000) {
      est.ultimoAvisoGravacaoMinha = Date.now();
      UI.aviso('Atenção: não foi possível gravar a sua posição neste aparelho (pode estar sem espaço). Os pontos estão só na memória: não feche esta página.', 'erro', 12000);
    }
    return res;
  }

  function guardarMinhaPosicao(pontos) {
    if (est.filaMinha && est.filaMinha.ids.participanteId === est.meuPart) return est.filaMinha.adicionar(pontos).then(avaliarGravacaoMinha);
    // a fila ainda está abrindo: os pontos esperam aqui, sem limite (nenhum é descartado)
    Array.prototype.push.apply(est.bufferMinha, pontos);
    return abrirMinhaTrilha();
  }

  function qtdParaEnviarMinha() {
    return (est.filaMinha ? est.filaMinha.qtdParaEnviar() : 0) + est.bufferMinha.length;
  }

  // Detalhes da fila (pendentes, gravação no aparelho, última sincronização confirmada, falhas) no menu Ferramentas
  function atualizarFilaMinha() {
    if (est.filaMinha && est.gpsMeu) {
      var ruim = est.gpsMeu === 'negado' || est.gpsMeu === 'indisponivel' || est.gpsMeu === 'sem_sinal';
      if (est.compartilhando) est.filaMinha.transicao('gps', ruim, { motivo: est.gpsMeu });
    }
    if (!est.filaMinhaUI && $('fila-estado-meu') && window.FilaEstado) {
      est.filaMinhaUI = window.FilaEstado.montar($('fila-estado-meu'), {
        fila: function () { return est.filaMinha; },
        extra: function () { return { pendentes: est.bufferMinha.length, naoDuraveis: est.bufferMinha.length }; },
        ativo: function () { return Boolean(est.compartilhando); },
      });
    }
    if (est.filaMinhaUI) est.filaMinhaUI.atualizar();
  }

  // Localização ligada sem gravar a trilha: manda só a última posição (no máximo a cada 15 s). Não grava pontos.
  async function enviarPosicaoAtual() {
    var u = est.ultimoAceitoMeu;
    if (!u || !est.meuPart || Date.now() - (est.posAtualEnviadaEm || 0) < 15000) return;
    est.posAtualEnviadaEm = Date.now();
    try {
      var r = await C.rpc('responsavel_posicao_atual', { p_participante: est.meuPart, p_lat: u.lat, p_lng: u.lng,
        p_precisao: u.prec == null ? null : u.prec, p_registrado_em: new Date(u.t).toISOString() }, 12000);
      if (r && r.status === 'inexistente') est.meuPart = null;   // registro apagado: será recriado
    } catch (e) { est.posAtualEnviadaEm = 0; }   // sem internet: tenta de novo na próxima leitura
  }

  function pendentesMinha() {
    return (est.filaMinha ? est.filaMinha.qtdPendentes() : 0) + est.bufferMinha.length;
  }

  // Intervalo máximo sem ponto definido na operação (padrão 15 s).
  function aplicarIntervaloGpsMeu() {
    var s = est.op && est.op.gps_intervalo_s;
    if (s) est.filtroMeu.configurar({ intervaloParadoMs: s * 1000 });
  }

  // Parado no mesmo lugar, o navegador pode não avisar novas leituras; então
  // pedimos uma leitura nova (no ritmo do intervalo de GPS da operação).
  function lerPosicaoSeParado() {
    if (!est.compartilhando || !est.ultimoAceitoMeu) return;
    if (Date.now() - est.ultimoAceitoMeu.recebidaEm < Math.max(5000, est.filtroMeu.cfg.intervaloParadoMs - 2000)) return;
    navigator.geolocation.getCurrentPosition(processarMinhaPosicao, function () {}, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 20000,
    });
  }

  function erroMeuGps(err) {
    if (err.code === 1) {
      est.gpsMeu = 'negado';
      est.minhaPosEstado = 'bloqueada';
    } else if (err.code === 2) {
      est.gpsMeu = 'indisponivel';
      est.minhaPosEstado = 'sem_sinal';
    } else if (!est.ultimoAceitoMeu || Date.now() - est.ultimoAceitoMeu.recebidaEm > 60000) {
      est.gpsMeu = 'sem_sinal';
      est.minhaPosEstado = 'sem_sinal';
    }
    est.filtroMeu.registrar(null, false, err.code === 1 ? 'negado' : err.code === 2 ? 'indisponivel' : 'sem_sinal');
    atualizarEstadoGps();
  }

  // Envio em lote: o ponto só é marcado como enviado quando o servidor confirma.
  async function enviarMinhaFila() {
    var fila = est.filaMinha;
    if (est.enviandoMinha || !est.meuPart || !fila || fila.ids.participanteId !== est.meuPart || !fila.qtdParaEnviar()) return;
    est.enviandoMinha = true;
    try {
      var r = await window.TrilhaLocal.enviarLote(fila, C.rpc, {
        lote: 200,
        gps: est.compartilhando ? est.gpsMeu : null,
        ajustarHora: function (pts) {
          var desvio = C.agora() - Date.now();   // relógio do aparelho errado: converte para a hora do servidor
          return Math.abs(desvio) < 30000 ? pts : pts.map(function (x) { return Object.assign({}, x, { t: Math.round(x.t + desvio) }); });
        },
      });
      if (r.recusados) est.filtroMeu.registrar(null, false, 'servidor_recusou');
      if (r.confirmados) {
        est.enviouMinhaAlguma = true;
        C.local.gravar(chaveMinhaPosAqui(), Date.now());   // este aparelho é o que compartilha
      }
      if (r.resp && r.resp.gps_lacuna_s > 0) fila.lacunaMs = r.resp.gps_lacuna_s * 1000;
      fila.persistirPendentes();   // o que não conseguiu ser gravado no aparelho é tentado de novo
      if (fila.qtdParaEnviar()) setTimeout(enviarMinhaFila, 300);
    } catch (e) {
      if (e.codigo === 'operacao_encerrada' || e.codigo === 'participante_invalido') {
        fila.limpar();
        est.filaMinha = null;
        if (e.codigo === 'participante_invalido') est.meuPart = null;
      } else if (e.codigo === 'lote_invalido') {
        await fila.marcarRecusados(fila.pendentes(200).map(function (p) { return { id: p.id, motivo: 'lote_invalido' }; }));
      } else if (!est.timerMinhaFila) {
        est.timerMinhaFila = setTimeout(function () { est.timerMinhaFila = null; enviarMinhaFila(); }, 5000);
      }
    } finally {
      est.enviandoMinha = false;
      atualizarFilaMinha();
    }
  }

  async function enviarMeuSinal() {
    if (!est.meuPart) return;
    try {
      // Só o aparelho que está compartilhando diz "rastreando". Um segundo aparelho
      // do mesmo responsável (ex.: computador + celular) manda null e não apaga o estado.
      // O aviso de que parou é enviado uma única vez, em pararMinhaPosicao().
      var r = await C.rpc('sinal_vida', {
        p_participante: est.meuPart,
        p_rastreando: est.compartilhando ? true : null,
        p_gps: est.compartilhando ? est.gpsMeu : null,
      }, 12000);
      if (r && r.status === 'inexistente') est.meuPart = null;   // registro apagado: será recriado
    } catch (e) { /* tenta de novo no próximo ciclo */ }
  }

  function pararMinhaPosicao(silencioso) {
    var estava = est.compartilhando;
    est.compartilhando = false;
    atualizarChipDeslocamento();
    est.gravandoTrilha = false;
    if (est.watchId != null) {
      navigator.geolocation.clearWatch(est.watchId);
      est.watchId = null;
    }
    clearTimeout(est.timerMinhaFila);
    est.timerMinhaFila = null;
    est.minhaPosEstado = 'desligada';
    liberarTelaLigada();
    if (estava) {
      // envia o que ficou na fila e depois avisa que parou (guarda o registro
      // agora, porque ao sair do painel ele é limpo logo em seguida)
      var part = est.meuPart;
      enviarMinhaFila().then(function () {
        if (part) C.rpc('sinal_vida', { p_participante: part, p_rastreando: false, p_gps: null }).catch(function () {});
      });
    }
    if (!silencioso) atualizarEstadoGps();
  }

  // Diagnóstico das leituras do GPS deste aparelho (não é enviado a ninguém).
  function abrirDiagnosticoGps() {
    var f = est.filtroMeu;
    var caixa = UI.el('div', { classe: 'diag-tabela' });
    var info = UI.el('p', { classe: 'ajuda' });
    function render() {
      caixa.innerHTML = window.GPS.tabelaDiagnostico(f, 80);
      info.textContent = 'Minha posição: ' + (TEXTO_MINHA_POS[est.minhaPosEstado] || est.minhaPosEstado) + ' · permissão do navegador: ' +
        est.permissaoMinha + ' · na fila: ' + pendentesMinha() +
        (est.filaMinha ? ' (' + est.filaMinha.tipo + ', enviados ' + est.filaMinha.qtdEnviados() + ', recusados ' + est.filaMinha.recusados().length + ')' : '') +
        ' · intervalo máximo: ' + Math.round(f.cfg.intervaloParadoMs / 1000) + ' s · ' +
        (f.resumo().map(function (x) { return x.texto + ': ' + x.qtd; }).join(' · ') || 'sem leituras ainda');
    }
    render();
    var timer = setInterval(render, 2000);
    var fechar = UI.abrirModal(UI.el('div', { classe: 'modal-diag form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Diagnóstico do GPS' },
        [UI.dica('Cada leitura do GPS: entrou na trilha ou foi descartada, com o motivo. Fica neste aparelho. Para o de um participante, ele abre o link com "&diag=1".')]),
      info,
      caixa,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]), { aoFechar: function () { clearInterval(timer); } });
  }

  async function pedirTelaLigada() {
    if (!est.compartilhando || est.wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      est.wakeLock = await navigator.wakeLock.request('screen');
      est.wakeLock.addEventListener('release', function () { est.wakeLock = null; });
    } catch (e) { est.wakeLock = null; }
  }

  function liberarTelaLigada() {
    if (est.wakeLock) {
      try { est.wakeLock.release(); } catch (e) { /* ignora */ }
      est.wakeLock = null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Mensagens recebidas por este responsável (de outros responsáveis)    */
  /* ------------------------------------------------------------------ */
  function verificarMensagensParaMim() {
    if (!est.meuPart) return;
    var paraEntregar = [];
    est.mensagens.forEach(function (m) {
      if (m.participante_id === est.meuPart && m.direcao !== 'entrada' && !m.entregue_em && !est.entregando.has(m.id)) {
        est.entregando.add(m.id);
        paraEntregar.push(m.id);
      }
    });
    if (paraEntregar.length) {
      C.rpc('marcar_entregues', { p_ids: paraEntregar }).catch(function () {
        paraEntregar.forEach(function (id) { est.entregando.delete(id); });
      });
    }
    mostrarAlertaParaMim();
  }

  // "×" no cartão: deixa a resposta para depois. A mensagem continua pendente e um botão
  // no topo ("✉ N para você") reabre o cartão; mensagem nova também reabre.
  function adiarAlertaParaMim() {
    pendentesParaMim().forEach(function (m) { est.alertaAdiadas.add(m.id); });
    est.alertaAtual = null;
    mostrarAlertaParaMim();
  }

  function pendentesParaMim() {
    var lista = [];
    est.mensagens.forEach(function (m) {
      if (est.meuPart && m.participante_id === est.meuPart && m.direcao !== 'entrada' && !m.confirmada_em && !est.confirmadasLocal.has(m.id)) lista.push(m);
    });
    return lista.sort(function (a, b) { return C.paraMs(b.criada_em) - C.paraMs(a.criada_em); });
  }

  function mostrarAlertaParaMim() {
    var caixa = $('alerta-cmd');
    if (!caixa) return;
    var todas = pendentesParaMim();
    var pend = todas.filter(function (m) { return !est.alertaAdiadas.has(m.id); });
    var bReabrir = $('btn-alerta-pendente');
    bReabrir.hidden = !todas.length || Boolean(pend.length);
    $('alerta-pendente-qtd').textContent = String(todas.length);
    if (!pend.length) {
      caixa.hidden = true;
      est.alertaAtual = null;
      return;
    }
    var m = pend[0];
    var fila = pend.length > 1 ? 'Mais ' + (pend.length - 1) + ' mensagem(ns) aguardando confirmação' : '';
    if (est.alertaAtual === m.id && !caixa.hidden) {
      $('alerta-cmd-fila').textContent = fila;
      return;
    }
    est.alertaAtual = m.id;
    var tipo = C.TIPOS_MENSAGEM[m.tipo] || C.TIPOS_MENSAGEM.PERSONALIZADA;
    caixa.className = 'alerta-msg alerta-painel alerta-' + tipo.classe;
    $('alerta-cmd-tit').textContent = tipo.titulo;
    $('alerta-cmd-texto').textContent = m.texto || tipo.padrao;
    $('alerta-cmd-meta').textContent = 'De ' + (m.remetente_nome || 'outro responsável') + ' · ' + (est.op ? est.op.codigo : '') + ' · às ' + C.hora(m.criada_em);
    $('alerta-cmd-fila').textContent = fila;
    var botoes = $('alerta-cmd-botoes');
    botoes.innerHTML = '';
    if (m.tipo === 'CONFIRME') {
      botoes.appendChild(UI.el('button', { classe: 'btn btn-ok', type: 'button', texto: 'Estou bem', onclick: function () { confirmarParaMim(m.id, 'ESTOU_BEM'); } }));
      botoes.appendChild(UI.el('button', { classe: 'btn btn-primario', type: 'button', texto: 'Preciso de ajuda', onclick: function () { confirmarParaMim(m.id, 'PRECISO_AJUDA'); } }));
    } else {
      botoes.appendChild(UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Confirmar leitura', onclick: function () { confirmarParaMim(m.id, 'CIENTE'); } }));
    }
    caixa.hidden = false;
    posicionarAlerta(caixa);
    var b = botoes.querySelector('button');
    if (b) b.focus({ preventScroll: true });
  }

  // Cartão de mensagem: começa logo abaixo da etiqueta "Esconder cabeçalho" (não cobre a etiqueta nem a barra de ações).
  function posicionarAlerta(caixa) {
    var etiqueta = document.querySelector('.painel-topo .etiqueta-topo');
    var visivel = etiqueta && etiqueta.getClientRects().length > 0;
    caixa.style.top = (visivel ? Math.round(etiqueta.getBoundingClientRect().bottom + 6) : 40) + 'px';
  }
  window.addEventListener('resize', function () { var c = $('alerta-cmd'); if (c && !c.hidden) posicionarAlerta(c); });

  async function confirmarParaMim(id, resposta) {
    est.confirmadasLocal.add(id);
    est.alertaAtual = null;
    mostrarAlertaParaMim();
    try {
      var m = await C.rpc('confirmar_mensagem', { p_mensagem: id, p_resposta: resposta });
      if (m && m.id) receberMensagem(m, true);
      UI.aviso('Confirmação enviada.', 'ok');
    } catch (e) {
      est.confirmadasLocal.delete(id);
      mostrarAlertaParaMim();
      UI.aviso(e.message, 'erro');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Equipe: responsáveis da operação                                     */
  /* ------------------------------------------------------------------ */
  function abrirEquipe() {
    var op = est.op;
    if (!op) return;
    var souCriador = est.usuario && op.responsavel_id === est.usuario.id;
    var lista = UI.el('ul', { classe: 'lista-equipe' }, [UI.el('li', { classe: 'muted', texto: 'Carregando…' })]);
    var entrada = UI.el('input', { classe: 'campo', type: 'email', id: 'equipe-email', autocomplete: 'off', placeholder: 'email@cbm…', 'aria-describedby': 'equipe-ajuda' });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btnAdd = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', texto: 'Adicionar' });
    var form = UI.el('form', { classe: 'equipe-form', novalidate: true }, [
      UI.campo('Adicionar responsável (e-mail)', UI.el('div', { classe: 'link-caixa' }, [entrada, btnAdd]), { para: 'equipe-email', dica: 'Só é possível adicionar quem já tem acesso ao painel (cadastrado pelo administrador).' }),
      erro,
    ]);

    function render(itens) {
      lista.innerHTML = '';
      (itens || []).forEach(function (r) {
        var eu = est.usuario && r.user_id === est.usuario.id;
        var li = UI.el('li', null, [
          UI.el('div', { classe: 'equipe-info' }, [
            UI.el('strong', { texto: r.nome }),
            r.criador ? UI.el('span', { classe: 'selo selo-responsavel', texto: 'Criador' }) : null,
            eu ? UI.el('span', { classe: 'selo selo-neutro', texto: 'Você' }) : null,
            UI.el('div', { classe: 'muted', texto: r.email || '' }),
          ]),
        ]);
        if (souCriador && !r.criador && !eu && podeAlterar()) {
          var bRem = UI.el('button', { classe: 'btn btn-perigo btn-pequeno', type: 'button', texto: 'Remover' });
          bRem.addEventListener('click', async function () {
            var ok = await UI.confirmar({ titulo: 'Remover ' + r.nome + ' da operação?', texto: r.nome + ' deixa de ter acesso a esta operação. O que a pessoa já registrou continua no histórico.', ok: 'Remover', perigo: true });
            if (!ok) return;
            bRem.disabled = true;
            try {
              render(await C.rpc('remover_responsavel', { p_operacao: op.id, p_user: r.user_id }));
              UI.aviso(r.nome + ' foi removido da operação.', 'ok');
              sincronizar();
            } catch (e) {
              bRem.disabled = false;
              UI.aviso(e.message, 'erro');
            }
          });
          li.appendChild(bRem);
        }
        lista.appendChild(li);
      });
    }

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var email = entrada.value.trim();
      if (!email || email.indexOf('@') === -1) {
        erro.textContent = 'Informe o e-mail do responsável.';
        erro.hidden = false;
        return;
      }
      btnAdd.disabled = true;
      try {
        render(await C.rpc('adicionar_responsavel', { p_operacao: op.id, p_email: email }));
        entrada.value = '';
        UI.aviso('Responsável adicionado. Ele já vê esta operação na lista dele.', 'ok');
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
      } finally {
        btnAdd.disabled = false;
      }
    });

    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Responsáveis da operação' }, [UI.dica('Todos os responsáveis abaixo veem o mapa, os participantes, as posições uns dos outros e as mensagens desta operação, e podem enviar orientações.' + (souCriador ? '' : ' Só quem criou a operação pode remover responsáveis.'))]),
      lista,
      podeAlterar() ? form : UI.el('p', { classe: 'muted', texto: 'Operação encerrada: a equipe não pode ser alterada.' }),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]));

    C.rpc('listar_responsaveis', { p_operacao: op.id }).then(render).catch(function (e) {
      lista.innerHTML = '';
      lista.appendChild(UI.el('li', { classe: 'erro-form', texto: e.message }));
    });
  }

  /* ------------------------------------------------------------------ */
  /* Minha conta: troca da própria senha                                  */
  /* ------------------------------------------------------------------ */
  function abrirMinhaConta() {
    var s1 = UI.el('input', { classe: 'campo', type: 'password', id: 'conta-senha1', autocomplete: 'new-password', maxlength: '72' });
    var s2 = UI.el('input', { classe: 'campo', type: 'password', id: 'conta-senha2', autocomplete: 'new-password', maxlength: '72' });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', texto: 'Salvar nova senha' });
    var form = UI.el('form', { classe: 'form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Minha senha' }),
      UI.el('p', { classe: 'ajuda', texto: (est.responsavel ? est.responsavel.nome + ' · ' : '') + (est.usuario && est.usuario.email || '') }),
      UI.grade([
        UI.campo('Nova senha', s1, { para: 'conta-senha1', dica: 'Mínimo de 8 caracteres, com letras e números.' }),
        UI.campo('Repita', s2, { para: 'conta-senha2' }),
      ]),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      if (s1.value.length < 8) { erro.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; erro.hidden = false; return; }
      if (s1.value !== s2.value) { erro.textContent = 'As duas senhas não são iguais.'; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        // trocar a senha tira o aviso de senha provisória (se houver)
        var r = await C.cliente.auth.updateUser({ password: s1.value, data: { senha_provisoria: false } });
        if (r.error) throw C.criarErro(r.error);
        fechar();
        UI.aviso('Senha alterada.', 'ok');
      } catch (e) {
        erro.textContent = /weak|password/i.test(String(e.original && e.original.message)) ? 'Senha fraca. Use pelo menos 8 caracteres, misturando letras e números.' : e.message;
        erro.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form);
  }

  /* ------------------------------------------------------------------ */
  /* Responsáveis (somente administradores)                               */
  /* ------------------------------------------------------------------ */
  var ERROS_API = {
    nome_invalido: 'Informe o nome (2 a 60 caracteres).',
    email_invalido: 'E-mail inválido.',
    senha_fraca: 'Senha fraca: use pelo menos 8 caracteres.',
    ja_cadastrado: 'Este e-mail já está cadastrado como usuário.',
    sem_permissao: 'Somente administradores podem fazer isso.',
    nao_autenticado: 'Sessão expirada. Entre novamente.',
    responsavel_nao_encontrado: 'Usuário não encontrado.',
    variaveis_de_ambiente_ausentes: 'Servidor sem a chave secreta do Supabase (variável SUPABASE_SECRET_KEY no Vercel).',
    falha_supabase: 'O Supabase recusou a operação. Tente de novo em instantes.',
    responsavel_com_registros: 'Esta pessoa tem operações, mensagens ou localizações de vítimas registradas, que não podem ser apagadas. Desative o acesso em vez de excluir.',
    nao_pode_alterar_a_si: 'Você não pode alterar ou excluir o seu próprio acesso.',
    login_nao_apagado: 'O acesso ao painel foi removido, mas o login não pôde ser apagado. Apague-o em Authentication → Users no Supabase.',
    falha_rede: 'Falha de comunicação com o Supabase.',
    email_em_uso: 'Este e-mail já tem cadastro. Se já pediu acesso, aguarde a aprovação; se foi recusado, fale com um administrador.',
  };

  function gerarSenha() {
    var alfabeto = 'abcdefghjkmnpqrstuvwxyz23456789';
    var b = new Uint8Array(12);
    crypto.getRandomValues(b);
    var s = '';
    for (var i = 0; i < 12; i++) {
      s += alfabeto[b[i] % alfabeto.length];
      if (i === 3 || i === 7) s += '-';
    }
    return s;
  }

  async function copiarTexto(t) {
    try { await navigator.clipboard.writeText(t); UI.aviso('Copiado.', 'ok'); }
    catch (e) { UI.aviso('Selecione e copie manualmente.', 'erro'); }
  }

  async function chamarApiResponsaveis(corpo) {
    var sessao = (await C.cliente.auth.getSession()).data.session;
    if (!sessao) throw new Error(ERROS_API.nao_autenticado);
    return enviarApi(corpo, 'Bearer ' + sessao.access_token);
  }

  // Sem autorização = pedido de acesso (a conta ainda não existe para o painel).
  async function enviarApi(corpo, autorizacao) {
    var cabecalhos = { 'Content-Type': 'application/json' };
    if (autorizacao) cabecalhos.Authorization = autorizacao;
    var r;
    try {
      r = await fetch('/api/responsaveis', { method: 'POST', headers: cabecalhos, body: JSON.stringify(corpo) });
    } catch (e) {
      throw new Error('Sem conexão com o servidor.');
    }
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(ERROS_API[j.erro] || ('Erro ' + r.status + (j.erro ? ': ' + j.erro : '')));
    return j;
  }

  // Pedido de acesso (modal na tela de login). Não cria acesso: o administrador aprova depois.
  function abrirSolicitacaoAcesso() {
    var form = document.importNode($('tpl-form-solicitacao').content, true).querySelector('form');
    form.addEventListener('submit', enviarSolicitacao);
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
    est.fecharSolicitacao = fechar;
    form.querySelector('#sol-cancelar').addEventListener('click', function () { fechar(); });
    setTimeout(function () { form.querySelector('#sol-nome').focus(); }, 40);
  }

  async function enviarSolicitacao(ev) {
    ev.preventDefault();
    var form = ev.currentTarget;
    var erro = form.querySelector('#sol-erro');
    erro.hidden = true;
    var nome = form.querySelector('#sol-nome').value.replace(/\s+/g, ' ').trim();
    var email = form.querySelector('#sol-email').value.trim().toLowerCase();
    var senha = form.querySelector('#sol-senha').value;
    var confirma = form.querySelector('#sol-senha2').value;
    var msg = nome.length < 2 ? ERROS_API.nome_invalido
      : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? ERROS_API.email_invalido
      : senha.length < 8 ? ERROS_API.senha_fraca
      : senha !== confirma ? 'As senhas não conferem.' : '';
    if (msg) { erro.textContent = msg; erro.hidden = false; return; }
    var btn = form.querySelector('#sol-enviar');
    btn.disabled = true;
    try {
      await enviarApi({ acao: 'solicitar', nome: nome, email: email, senha: senha }, null);
      if (est.fecharSolicitacao) { est.fecharSolicitacao(); est.fecharSolicitacao = null; }
      $('login-email').value = email;
      UI.aviso('Pedido enviado. Um administrador vai analisar; você poderá entrar depois da aprovação.', 'ok', 9000);
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    } finally {
      btn.disabled = false;
    }
  }

  // Pedidos pendentes (só o administrador vê). A seção some quando não há nenhum.
  async function carregarSolicitacoes() {
    try {
      desenharSolicitacoes(await C.rpc('admin_listar_solicitacoes'));
    } catch (e) {
      desenharSolicitacoes([]);
      UI.aviso('Não foi possível carregar os pedidos de acesso: ' + e.message, 'erro', 7000);
    }
  }

  function desenharSolicitacoes(lista) {
    var ul = $('lista-solicitacoes');
    lista = lista || [];
    ul.innerHTML = '';
    $('sec-solicitacoes').hidden = !lista.length;
    $('sol-contagem').textContent = lista.length ? lista.length + (lista.length === 1 ? ' pendente' : ' pendentes') : '';
    lista.forEach(function (s) {
      ul.appendChild(UI.el('li', null, [
        UI.el('div', { classe: 'op-info' }, [
          UI.el('strong', { texto: s.nome }),
          UI.el('span', { texto: (s.email || '') + ' · pediu em ' + C.hora(s.criado_em, false) }),
        ]),
        UI.el('div', { classe: 'op-acoes' }, [
          UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', texto: 'Aprovar', onclick: function () { decidirSolicitacao(s, true); } }),
          UI.el('button', { classe: 'btn btn-pequeno btn-perigo', type: 'button', texto: 'Recusar', onclick: function () { decidirSolicitacao(s, false); } }),
        ]),
      ]));
    });
  }

  async function decidirSolicitacao(s, aprovar) {
    var ok = await UI.confirmar({
      titulo: (aprovar ? 'Aprovar ' : 'Recusar ') + s.nome,
      texto: aprovar ? s.nome + ' passará a acessar o painel como usuário comum (não administrador).'
        : s.nome + ' não terá acesso ao painel. O pedido fica registrado como recusado.',
      ok: aprovar ? 'Aprovar' : 'Recusar',
      perigo: !aprovar,
    });
    if (!ok) return;
    try {
      await C.rpc('admin_decidir_solicitacao', { p_id: s.id, p_aprovar: aprovar });
      UI.aviso(aprovar ? s.nome + ' aprovado.' : 'Pedido recusado.', 'ok');
      carregarResponsaveis();
    } catch (e) {
      UI.aviso(e.message, 'erro', 7000);
    }
  }

  async function mostrarResponsaveis() {
    mostrarTela('responsaveis');
    document.title = 'Usuários — Painel GBS';
    abaConfig('responsaveis');
    await carregarResponsaveis();
  }

  async function carregarResponsaveis() {
    var ul = $('lista-resp');
    ul.innerHTML = '<li class="muted">Carregando…</li>';
    carregarSolicitacoes();
    try {
      renderizarResponsaveis(await C.rpc('admin_listar_responsaveis'));
    } catch (e) {
      ul.innerHTML = '';
      ul.appendChild(UI.el('li', { classe: 'erro-form', texto: e.message }));
    }
  }

  function renderizarResponsaveis(lista) {
    est.listaResp = lista || [];
    desenharResponsaveis();
  }

  // Filtros da lista de responsáveis (sobre a lista carregada).
  function filtrarResponsaveis(lista) {
    var busca = semAcento($('resp-busca').value.trim());
    var situacao = $('resp-situacao').value;
    var papel = $('resp-papel').value;
    return lista.filter(function (r) {
      if (busca && semAcento((r.nome || '') + ' ' + (r.email || '')).indexOf(busca) === -1) return false;
      if (situacao === 'ativos' && !r.ativo) return false;
      if (situacao === 'desativados' && r.ativo) return false;
      if (papel === 'admin' && !r.admin) return false;
      if (papel === 'comuns' && r.admin) return false;
      return true;
    });
  }

  function desenharResponsaveis() {
    var ul = $('lista-resp');
    var todos = est.listaResp || [];
    var lista = filtrarResponsaveis(todos);
    ul.innerHTML = '';
    var vazio = !todos.length ? 'Nenhum usuário cadastrado.' : !lista.length ? 'Nenhum usuário com esses filtros.' : '';
    $('resp-vazio').textContent = vazio;
    $('resp-vazio').hidden = !vazio;
    $('resp-contagem').textContent = !todos.length ? '' : lista.length === todos.length
      ? todos.length + (todos.length === 1 ? ' usuário' : ' usuários')
      : lista.length + ' de ' + todos.length + ' usuários';
    lista.forEach(function (r) {
      var funcoes = [];
      if (!r.eu) {
        funcoes.push({ texto: 'Redefinir senha', acao: function () { redefinirSenha(r); } });
        funcoes.push({ texto: r.admin ? 'Tirar administrador' : 'Tornar administrador', acao: function () { alterarAdmin(r); } });
      }
      if (!r.admin) funcoes.push({ texto: 'Funções visíveis', acao: function () { editarFuncoesVisiveis(r); } });
      funcoes.push({ texto: 'Renomear', acao: function () { renomearResponsavel(r); } });
      // Desativar e excluir ficam juntos, no fim do menu
      if (!r.eu) {
        funcoes.push({ texto: r.ativo ? 'Desativar acesso' : 'Reativar acesso', perigo: r.ativo, acao: function () { alterarAtivo(r); } });
        funcoes.push({ texto: 'Excluir usuário', perigo: true, acao: function () { excluirResponsavel(r); } });
      }
      var acoes = UI.el('div', { classe: 'op-acoes' }, [menuLinha(funcoes)]);
      var li = UI.el('li', { classe: (r.ativo ? '' : 'inativo ') + 'clicavel', tabindex: '0' }, [
        UI.el('div', { classe: 'op-info' }, [
          UI.el('strong', null, [
            r.nome + ' ',
            r.admin ? UI.el('span', { classe: 'selo selo-responsavel', texto: 'Administrador' }) : null,
            r.ativo ? null : UI.el('span', { classe: 'selo selo-perigo', texto: 'Desativado' }),
            r.eu ? UI.el('span', { classe: 'selo selo-neutro', texto: 'Você' }) : null,
            !r.admin && (r.perfil_id || (r.perfil_funcoes && r.perfil_funcoes !== 'completo')) && window.PerfilFuncoes
              ? UI.el('span', { classe: 'selo selo-neutro', title: 'Funções visíveis no painel', texto: 'Vê: ' + window.PerfilFuncoes.nomePerfil(r) }) : null,
          ]),
          UI.el('span', { texto: (r.email || '') + ' · último acesso: ' + (r.ultimo_acesso ? C.hora(r.ultimo_acesso, false) : 'nunca entrou') }),
        ]),
        acoes,
      ]);
      li.addEventListener('click', function (ev) { if (!ev.target.closest('button')) abrirDetalheResponsavel(r); });
      li.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target === li) abrirDetalheResponsavel(r); });
      ul.appendChild(li);
    });
  }

  // Perfil de funções (migração 088): o administrador escolhe o que a pessoa vê no painel
  function editarFuncoesVisiveis(r) {
    if (!window.PerfilFuncoes) return;
    if (r.perfil_funcoes === undefined) { UI.aviso('Para escolher as funções visíveis, rode a migração 088 no Supabase.', 'erro', 8000); return; }
    var abrir = function (criados) {
      window.PerfilFuncoes.abrirEditor(r, async function (perfil, ocultas, perfilId) {
        renderizarResponsaveis(perfilId
          ? await C.rpc('admin_definir_perfil_acesso', { p_user: r.user_id, p_perfil: perfilId })
          : await C.rpc('admin_definir_funcoes', { p_user: r.user_id, p_perfil: perfil, p_ocultas: ocultas }));
        UI.aviso('Funções visíveis de ' + r.nome + ' salvas. Valem na próxima vez que a pessoa abrir o painel.', 'ok', 6000);
      }, criados);
    };
    // perfis criados na tela Perfis e permissões (migração 090); sem ela, só os perfis prontos
    C.rpc('admin_listar_perfis_acesso', {}).then(abrir, function () { abrir([]); });
  }

  function alterarAdmin(r) {
    alterarResponsavel(r, { p_admin: !r.admin }, r.admin ? 'deixará de ser administrador' : 'passará a ser administrador');
  }

  function alterarAtivo(r) {
    alterarResponsavel(r, { p_ativo: !r.ativo }, r.ativo ? 'perderá o acesso ao painel na hora' : 'voltará a acessar o painel');
  }

  // Detalhes de um responsável (clicar na linha): dados e as mesmas ações, em texto.
  function abrirDetalheResponsavel(r) {
    var fechar = null;
    var acoes = [];
    function acao(texto, fn, classe) {
      return UI.el('button', { classe: 'btn ' + (classe || ''), type: 'button', texto: texto, onclick: function () { fechar(); fn(); } });
    }
    if (!r.eu) {
      acoes.push(acao('Redefinir senha', function () { redefinirSenha(r); }));
      acoes.push(acao(r.admin ? 'Tirar administrador' : 'Tornar administrador', function () { alterarAdmin(r); }));
      acoes.push(acao(r.ativo ? 'Desativar acesso' : 'Reativar acesso', function () { alterarAtivo(r); }, r.ativo ? 'btn-perigo' : 'btn-ok'));
    }
    if (!r.admin) acoes.push(acao('Funções visíveis', function () { editarFuncoesVisiveis(r); }));
    acoes.push(acao('Renomear', function () { renomearResponsavel(r); }));
    if (!r.eu) acoes.push(acao('Excluir usuário', function () { excluirResponsavel(r); }, 'btn-perigo'));
    fechar = UI.abrirModal(UI.el('div', { classe: 'detalhe-resp' }, [
      UI.el('h2', { id: 'modal-titulo', texto: r.nome }),
      UI.el('p', { classe: 'muted', texto: r.email || '' }),
      UI.el('p', { classe: 'ajuda', texto: (r.admin ? 'Administrador' : 'Usuário') + (r.ativo ? '' : ' · acesso desativado') +
        (window.PerfilFuncoes ? ' · funções: ' + window.PerfilFuncoes.nomePerfil(r) : '') +
        ' · último acesso: ' + (r.ultimo_acesso ? C.hora(r.ultimo_acesso, false) : 'nunca entrou') }),
      UI.el('div', { classe: 'modal-acoes' }, acoes.concat([UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })])),
    ]));
  }

  // Cadastro de responsável num modal (igual ao de nova operação). O modelo está no HTML (<template>).
  function abrirCadastroResponsavel() {
    var form = document.importNode($('tpl-form-resp').content, true).querySelector('form');
    form.querySelector('#resp-senha').value = gerarSenha();
    form.querySelector('#resp-gerar').addEventListener('click', function () { form.querySelector('#resp-senha').value = gerarSenha(); });
    form.addEventListener('submit', cadastrarResponsavel);
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
    est.fecharCadastroResp = fechar;
    form.querySelector('#resp-cancelar').addEventListener('click', function () { fechar(); });
    setTimeout(function () { form.querySelector('#resp-nome').focus(); }, 40);
  }

  async function cadastrarResponsavel(ev) {
    ev.preventDefault();
    var erro = $('resp-erro');
    erro.hidden = true;
    var nome = $('resp-nome').value.replace(/\s+/g, ' ').trim();
    var email = $('resp-email').value.trim().toLowerCase();
    var senha = $('resp-senha').value;
    var admin = $('resp-admin').checked;
    var msg = nome.length < 2 ? ERROS_API.nome_invalido
      : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? ERROS_API.email_invalido
      : senha.length < 8 ? ERROS_API.senha_fraca : '';
    if (msg) { erro.textContent = msg; erro.hidden = false; return; }
    var btn = $('resp-cadastrar');
    btn.disabled = true;
    try {
      var r = await chamarApiResponsaveis({ acao: 'criar', nome: nome, email: email, senha: senha, admin: admin });
      var painel = new URL('comando.html', location.href);
      painel.hash = '';
      $('resp-cred-texto').textContent = r.ja_existia
        ? 'Painel: ' + painel.href + '\nE-mail: ' + email + '\nSenha: a mesma que essa pessoa já usava (o login já existia).'
        : 'Painel: ' + painel.href + '\nE-mail: ' + email + '\nSenha provisória: ' + senha + '\n\nTroque a senha em "Minha conta" no primeiro acesso.';
      $('resp-credenciais').hidden = false;
      if (est.fecharCadastroResp) { est.fecharCadastroResp(); est.fecharCadastroResp = null; }
      UI.aviso(nome + ' cadastrado.', 'ok');
      carregarResponsaveis();
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    } finally {
      btn.disabled = false;
    }
  }

  async function alterarResponsavel(r, campos, efeito) {
    var ok = await UI.confirmar({ titulo: r.nome, texto: r.nome + ' ' + efeito + '. Confirma?', ok: 'Confirmar', perigo: campos.p_ativo === false });
    if (!ok) return;
    try {
      renderizarResponsaveis(await C.rpc('admin_alterar_responsavel', Object.assign({ p_user: r.user_id }, campos)));
      UI.aviso('Alteração salva.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro', 7000);
    }
  }

  // Exclusão definitiva: o banco recusa quem é você ou tem histórico (operações, mensagens, localizações).
  async function excluirResponsavel(r) {
    var ok = await UI.confirmar({
      titulo: 'Excluir ' + r.nome,
      texto: 'O login e o acesso ao painel de ' + r.nome + ' serão apagados e não podem ser recuperados. '
        + 'Se a pessoa já criou operações, enviou mensagens ou registrou localizações de vítimas, a exclusão é recusada: nesse caso, desative o acesso.',
      ok: 'Excluir definitivamente',
      perigo: true,
    });
    if (!ok) return;
    try {
      await chamarApiResponsaveis({ acao: 'excluir', user_id: r.user_id });
      renderizarResponsaveis(await C.rpc('admin_listar_responsaveis'));
      UI.aviso('Usuário excluído.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro', 8000);
    }
  }

  async function renomearResponsavel(r) {
    var res = await UI.confirmar({ titulo: 'Renomear', campo: { rotulo: 'Nome / posto e graduação', valor: r.nome, max: 60, obrigatorio: true }, ok: 'Salvar' });
    if (!res) return;
    try {
      renderizarResponsaveis(await C.rpc('admin_alterar_responsavel', { p_user: r.user_id, p_nome: res.texto }));
      UI.aviso('Nome atualizado.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  async function redefinirSenha(r) {
    var res = await UI.confirmar({
      titulo: 'Redefinir senha de ' + r.nome,
      texto: 'A senha atual deixa de funcionar. Passe a nova senha para ' + r.nome + ' por um canal seguro.',
      campo: { rotulo: 'Nova senha provisória', valor: gerarSenha(), max: 72, obrigatorio: true },
      ok: 'Redefinir senha',
    });
    if (!res) return;
    if (res.texto.length < 8) { UI.aviso(ERROS_API.senha_fraca, 'erro'); return; }
    try {
      await chamarApiResponsaveis({ acao: 'senha', user_id: r.user_id, senha: res.texto });
      $('resp-cred-texto').textContent = 'E-mail: ' + (r.email || '') + '\nNova senha provisória: ' + res.texto;
      $('resp-credenciais').hidden = false;
      window.scrollTo(0, 0);
      UI.aviso('Senha redefinida.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro', 7000);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Local da operação (cadastro)                                         */
  /* ------------------------------------------------------------------ */
  function desenharLocalOp() {
    if (est.marcaLocal) { est.marcaLocal.remove(); est.marcaLocal = null; }
    var op = est.op;
    if (!est.mapa || !op || op.local_lat == null || op.local_lng == null || !est.prefsMapa.local) return;
    var mk = L.marker([op.local_lat, op.local_lng], {
      icon: L.divIcon({ className: 'mk-local-wrap', html: '<div class="mk-local">◎</div><div class="mk-local-rotulo">Local da operação</div>', iconSize: [0, 0] }),
      keyboard: true, title: 'Local da operação' + (op.local_endereco ? ': ' + op.local_endereco : ''), alt: 'Local da operação', zIndexOffset: -100,
    });
    ligarCliquesMapa(mk, {
      noDesenho: function () { aoClicarNoMapa({ latlng: mk.getLatLng() }); },
      info: function () { return { latlng: mk.getLatLng(), titulo: 'Local da operação', texto: op.local_endereco || null, botao: 'Dados da operação ›', deslocY: -12 }; },
      detalhes: function () { abrirDadosOperacao(); },
    });
    mk.addTo(est.mapa);
    est.marcaLocal = mk;
  }

  // Ao abrir a operação o mapa vai para o LOCAL dela (o ponto do cadastro). Sem ponto cadastrado, vai para a
  // posição de quem abriu (o responsável). Sem nenhum dos dois, enquadra os participantes quando chegarem.
  // usarMinhaPosicao = false no link público (o visitante não está na operação).
  function enquadrarAoAbrir(usarMinhaPosicao) {
    var op = est.op;
    if (!est.mapa || !op) return;
    if (op.local_lat != null && op.local_lng != null) {
      est.jaEnquadrou = true;   // os participantes que chegarem depois não tiram o mapa do local
      est.mapa.setView([op.local_lat, op.local_lng], 16);
      return;
    }
    if (!usarMinhaPosicao) return;
    var opId = op.id;
    est.jaEnquadrou = true;
    obterMinhaPosicao().then(function (r) {
      if (!est.op || est.op.id !== opId || !est.mapa) return;
      if (r && r.ok) { est.mapa.setView([r.lat, r.lng], 15); return; }
      est.jaEnquadrou = false;   // sem a posição: enquadra os participantes, como antes
      if (temAlgumaPosicao()) { est.jaEnquadrou = true; enquadrarTodos(); }
    });
  }

  function verLocalNoMapa(op) {
    if (!est.mapa || !op || op.local_lat == null) return;
    if (!est.prefsMapa.local) definirPrefMapa('local', true);
    est.mapa.setView([op.local_lat, op.local_lng], Math.max(est.mapa.getZoom(), 16));
  }

  // Tabela ainda inexistente no banco (migração não aplicada): a função fica desligada.
  function ehTabelaAusente(e) {
    var o = (e && e.original) || e || {};
    return o.code === '42P01' || o.code === 'PGRST205' || /does not exist|Could not find the table|schema cache/i.test(String(o.message || ''));
  }

  function bipeCurto() {
    var ac = est.audio;
    if (!ac) return;
    try {
      if (ac.state === 'suspended') ac.resume();
      var t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g); g.connect(ac.destination);
      o.start(t); o.stop(t + 0.32);
    } catch (e) { /* ignora */ }
  }

  /* ------------------------------------------------------------------ */
  /* Grupos                                                               */
  /* ------------------------------------------------------------------ */
  async function carregarGrupos() {
    if (!est.op || est.semGrupos) return;
    var opId = est.op.id;
    try {
      var r = await Promise.all([
        C.consultar(C.cliente.from('grupos').select('*').eq('operacao_id', opId).order('nome', { ascending: true })),
        C.consultar(C.cliente.from('grupo_membros').select('*').eq('operacao_id', opId)),
      ]);
      if (!est.op || est.op.id !== opId) return;
      est.grupos = new Map((r[0] || []).map(function (g) { return [g.id, g]; }));
      var mem = new Map();
      (r[1] || []).forEach(function (m) {
        if (!mem.has(m.grupo_id)) mem.set(m.grupo_id, new Map());
        mem.get(m.grupo_id).set(m.participante_id, m);
      });
      est.membros = mem;
      est.filtroGrupos.forEach(function (gid) { if (!est.grupos.has(gid)) est.filtroGrupos.delete(gid); });
      aplicarMudancaGrupos();
    } catch (e) {
      if (ehTabelaAusente(e)) { est.semGrupos = true; renderizarControleGrupos(); }
    }
  }

  function agendarGrupos() {
    clearTimeout(est.timerGrupos);
    est.timerGrupos = setTimeout(carregarGrupos, 400);
  }

  // Depois de mudar grupos ou vínculos: marcadores (★), lista, ficha, filtro e controle.
  function aplicarMudancaGrupos() {
    est.participantes.forEach(function (p) {
      atualizarAparenciaMarcador(p);
      atualizarIdentidade(p);
      if (filtroAtivo()) { atualizarMarcador(p); desenharTrilha(p); }
    });
    est.listaSuja = true;
    renderizarLista();
    if (est.selecionado) atualizarFicha();
    if (filtroAtivo()) desenharDestinosGrupo();
    renderizarControleGrupos();
    renderizarLegenda();
    atualizarMenu();
    if (est.renderGruposAberto) est.renderGruposAberto();
  }

  // Grupos de um participante: [{ id, nome, cor, papel }]
  // Quadradinho da cor do grupo, com o ícone dele dentro (quando tem)
  function chipGrupo(g) {
    var ic = g && g.icone;
    if (!ic && g && g.id && est.grupos.get(g.id)) ic = est.grupos.get(g.id).icone;
    var c = UI.el('span', { classe: 'chip-cor' + (ic ? ' chip-icone' : ''), style: 'background:' + g.cor + (ic ? ';color:' + window.Cores.textoSobre(g.cor) : '') }, ic ? [ic] : null);
    return c;
  }
  function htmlChipGrupo(g, classe, tag) {
    tag = tag || 'span';
    var ic = g.icone;
    return '<' + tag + ' class="' + classe + (ic ? ' chip-cor chip-icone' : '') + '" style="background:' + C.esc(g.cor) + (ic ? ';color:' + window.Cores.textoSobre(g.cor) : '') + '">' + (ic ? C.esc(ic) : '') + '</' + tag + '>';
  }

  function gruposDe(pid) {
    var lista = [];
    est.membros.forEach(function (mapa, gid) {
      var m = mapa.get(pid);
      var g = est.grupos.get(gid);
      if (m && g) lista.push({ id: g.id, nome: g.nome, cor: g.cor, papel: m.papel, origem: m.origem });
    });
    return lista.sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
  }

  function membrosDe(gid) {
    var mapa = est.membros.get(gid);
    var lista = [];
    if (mapa) mapa.forEach(function (m, pid) { var p = est.participantes.get(pid); if (p) lista.push({ p: p, m: m }); });
    return lista.sort(function (a, b) { return a.p.dados.nome.localeCompare(b.p.dados.nome, 'pt-BR'); });
  }

  // Membros que podem receber destino (de campo, ativos).
  function membrosAtivosCampo(gid) {
    return membrosDe(gid).filter(function (x) { return !x.p.dados.removido && tipoDe(x.p.dados) !== 'responsavel'; });
  }

  // Filtro do ícone de olho: os membros dos grupos LIGADOS ficam no mapa e na lista
  // (vários grupos ao mesmo tempo). Nenhum grupo ligado = todos.
  function filtroAtivo() { return est.filtroGrupos.size > 0; }

  // Foco de uma pessoa (botão de olho da lista): no mapa só ela e o que é dela.
  // Falhas de GPS da pessoa no que está desenhado (intervalos sem posição): texto curto para o aviso da lista e da ficha.
  function resumoFalhasGps(p) {
    var f = (p.falhasGps || []).filter(function (l) { return l.t1 - l.t0 >= 5 * 60000; });   // só as de 5 min ou mais
    if (!f.length) return '';
    var maior = f.reduce(function (a, l) { return l.t1 - l.t0 > a.t1 - a.t0 ? l : a; });
    var min = Math.round((maior.t1 - maior.t0) / 60000);
    return f.length + (f.length === 1 ? ' falha' : ' falhas') + ' de GPS (sem posição por 5 min ou mais); a maior: ' + C.hora(maior.t0, false) + ' a ' + C.hora(maior.t1, false) + ' (' + (min >= 60 ? Math.floor(min / 60) + ' h ' + (min % 60) + ' min' : min + ' min') + ').';
  }

  // Localização tirada do mapa pelo responsável (migração 084): some o marcador, a trilha e a contagem; nada é apagado.
  function foraDoMapa(p) { return Boolean(p && p.dados && p.dados.fora_do_mapa_em); }

  function visivelNoMapa(p) {
    if (foraDoMapa(p)) return false;
    if (est.focoPessoa && p.id !== est.focoPessoa) return false;
    if (est.filtroDia && !temAtividadeNoDia(p)) return false;   // inclui "Ocultar" e "Todos os dias"
    return visivelNoFiltro(p);
  }

  function visivelNoFiltro(p) {
    if (!filtroAtivo()) return true;
    var visivel = false;
    est.filtroGrupos.forEach(function (gid) {
      var m = est.membros.get(gid);
      if (m && m.has(p.id)) visivel = true;
    });
    return visivel;
  }

  // Aviso sobre alguém escondido pelo filtro (os alertas continuam sempre).
  function sufixoFiltro(pid) {
    if (!filtroAtivo()) return '';
    var p = est.participantes.get(pid);
    return p && !visivelNoFiltro(p) ? ' — fora dos grupos mostrados no mapa' : '';
  }

  // Liga ou desliga um grupo no mapa (o olho). Ao ligar, o mapa se ajusta aos grupos mostrados.
  function alternarGrupoFiltro(gid) {
    if (est.filtroGrupos.has(gid)) est.filtroGrupos.delete(gid);
    else est.filtroGrupos.add(gid);
    aplicarFiltroGrupos(est.filtroGrupos.has(gid));
  }

  // Alertas e mensagens de um grupo: liga esse grupo junto com os que já estão ligados.
  function ligarGrupoFiltro(gid, silencioso) {
    if (!est.grupos.has(gid)) return;
    est.filtroGrupos.add(gid);
    aplicarFiltroGrupos(!silencioso);
  }

  function mostrarTodosGrupos() {
    est.filtroGrupos.clear();
    aplicarFiltroGrupos(false);
  }




  /* ---------- Funções dos participantes militares (migração 072) ---------- */
  var FUNCOES_MILITAR = [
    { chave: 'setores', rotulo: 'Criar setores', dica: 'Desenhar setores no mapa (tocando os cantos ou em círculo). Ele pode ajustar e excluir só os que ele mesmo criou.' },
    { chave: 'situacao_setor', rotulo: 'Mudar a situação dos setores', dica: 'Marcar setores como pendentes, em andamento ou concluídos.' },
    { chave: 'pontos', rotulo: 'Marcar pontos de interesse', dica: 'Vestígio, possível localização, risco, encontro, base ou outro. Aparecem para a equipe e no painel.' },
    { chave: 'ver_setores', rotulo: 'Ver todos os setores', dica: 'Sem esta opção, ele vê só os setores atribuídos a ele, os da missão dele e os públicos.' },
  ];
  function abrirPermissoesMilitar() {
    if (!est.op || !podeAlterar()) return;
    var atual = est.op.permissoes_militar || { setores: true, situacao_setor: true, pontos: true, ver_setores: true };
    var caixas = {};
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var lista = UI.el('div', { classe: 'lista-funcoes-militar' }, FUNCOES_MILITAR.map(function (f) {
      var cb = UI.el('input', { type: 'checkbox', id: 'perm-' + f.chave, checked: atual[f.chave] ? true : null });
      caixas[f.chave] = cb;
      return UI.el('label', { classe: 'funcao-militar', for: 'perm-' + f.chave }, [cb, UI.el('span', null, [UI.el('strong', { texto: f.rotulo }), UI.el('small', { classe: 'muted', texto: f.dica })])]);
    }));
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'perm-salvar', texto: 'Salvar' });
    var fechar = UI.abrirModal(UI.el('form', { classe: 'form-padrao', novalidate: true, onsubmit: async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      btn.disabled = true;
      var dados = {};
      FUNCOES_MILITAR.forEach(function (f) { dados[f.chave] = caixas[f.chave].checked; });
      try {
        var r = await C.rpc('definir_permissoes_militar', { p_operacao: est.op.id, p_permissoes: dados });
        est.op.permissoes_militar = r;
        fechar();
        UI.aviso('Funções dos militares salvas. Os aparelhos atualizam em até 15 segundos.', 'ok', 7000);
      } catch (e) {
        erro.textContent = e.codigo === 'funcao_ausente' ? 'O banco ainda não tem a migração 072 (funções dos militares).' : 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    } }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Funções dos militares' }, [UI.dica('O que os participantes MILITARES desta operação podem fazer pela página (ou aplicativo) deles. O link de civil continua simples: nada disto aparece para civis. Tudo o que eles criam fica registrado com o nome de quem fez e entra no diário.')]),
      lista,
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]));
  }

  /* ---------- Filtro por dia (e pessoa) no mapa ---------- */
  // Mostra no mapa o que aconteceu (ou foi criado) num dia. Para cada tipo de item a pessoa escolhe: "Do dia",
  // "Todos os dias" ou "Ocultar". Tipos: pessoas e trilhas de GPS (trechos do dia; num dia passado, cada pessoa
  // aparece onde estava no fim daquele dia), fotos, relatos, setores, pontos de interesse, trilhas desenhadas e áreas
  // proibidas (os criados no dia). A pessoa (opcional) usa o mesmo foco do olho da lista.
  var CATEGORIAS_FILTRO = [
    { chave: 'pessoas', rotulo: 'Pessoas e trilhas de GPS' },
    { chave: 'fotos', rotulo: 'Fotos' },
    { chave: 'relatos', rotulo: 'Relatos' },
    { chave: 'setores', rotulo: 'Setores' },
    { chave: 'pontos', rotulo: 'Pontos de interesse' },
    { chave: 'trilhasManuais', rotulo: 'Trilhas desenhadas ou importadas' },
    { chave: 'proibidas', rotulo: 'Áreas proibidas' },
  ];
  var MODOS_FILTRO = { dia: 'Do dia', todos: 'Todos os dias', oculto: 'Ocultar' };
  function modosPadraoFiltro() { var m = {}; CATEGORIAS_FILTRO.forEach(function (c) { m[c.chave] = 'dia'; }); return m; }
  function modoFiltro(cat) { var f = est.filtroDia; return f ? (f.modos[cat] || 'dia') : 'todos'; }

  function noDia(ms) { var f = est.filtroDia; return !f || (ms != null && ms >= f.de && ms < f.ate); }
  // Cria/feito no dia, para o tipo de item (respeita "Todos os dias" e "Ocultar").
  function itemNoFiltro(cat, ms) {
    var m = modoFiltro(cat);
    return m === 'todos' || (m === 'dia' && noDia(ms));
  }
  function pontosDoDia(p) {
    var f = est.filtroDia;
    if (!f || modoFiltro('pessoas') !== 'dia') return p.pontos;
    if (p._dia && p._dia.chave === f.dia && p._dia.n === p.pontos.length) return p._dia.pts;
    var r = p.pontos.filter(function (x) { return x.t >= f.de && x.t < f.ate; });
    p._dia = { chave: f.dia, n: p.pontos.length, pts: r };
    return r;
  }
  function temAtividadeNoDia(p) {
    var m = modoFiltro('pessoas');
    if (m === 'todos') return true;
    if (m === 'oculto') return false;
    if (pontosDoDia(p).length) return true;
    var pos = posicaoAtual(p);
    return Boolean(pos && noDia(pos.t));
  }
  function posicaoNoMapa(p) {
    var pos = posicaoAtual(p);
    if (!est.filtroDia || modoFiltro('pessoas') !== 'dia' || !pos || noDia(pos.t)) return pos;
    var pts = pontosDoDia(p).filter(function (x) { return !x.na_base; });
    var u = pts[pts.length - 1];
    return u ? { lat: u.lat, lng: u.lng, prec: u.prec, t: u.t } : pos;
  }
  function setorNoFiltro(d) { return itemNoFiltro('setores', C.paraMs(d.criado_em)); }
  function poiNoFiltro(d) { return d.ulv ? modoFiltro('pontos') !== 'oculto' : itemNoFiltro('pontos', C.paraMs(d.criado_em)); }
  function trilhaManualNoFiltro(d) { return itemNoFiltro('trilhasManuais', C.paraMs(d.criado_em)); }
  function areaProibidaNoFiltro(d) { return itemNoFiltro('proibidas', C.paraMs(d.criado_em)); }

  function chaveDia(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function rotuloDia(chave) {
    var p = chave.split('-');
    var hoje = chaveDia(Date.now()), ontem = chaveDia(Date.now() - 864e5);
    var dia = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    var semana = dia.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
    return p[2] + '/' + p[1] + '/' + p[0] + ' (' + (chave === hoje ? 'hoje' : chave === ontem ? 'ontem' : semana) + ')';
  }
  function limitesDoDia(chave) {
    var p = chave.split('-').map(Number);
    return { de: new Date(p[0], p[1] - 1, p[2]).getTime(), ate: new Date(p[0], p[1] - 1, p[2] + 1).getTime() };
  }
  // Quantos itens de cada tipo existem num dia (para mostrar ao lado de cada opção).
  function contagensDoDia(chave) {
    var l = limitesDoDia(chave), n = {};
    function dentro(ms) { return ms != null && !isNaN(ms) && ms >= l.de && ms < l.ate; }
    n.pessoas = 0;
    est.participantes.forEach(function (p) {
      if (p.pontos.some(function (x) { return dentro(x.t); })) n.pessoas++;
    });
    n.fotos = marcadoresDe('fotos').filter(function (mk) { return dentro(mk.options.quando); }).length;
    n.relatos = marcadoresDe('relatos').filter(function (mk) { return dentro(mk.options.quando); }).length;
    n.setores = Array.from(est.setores.values()).filter(function (x) { return dentro(C.paraMs(x.d.criado_em)); }).length;
    n.pontos = Array.from(est.pontosInt.values()).filter(function (x) { return !x.d.ulv && dentro(C.paraMs(x.d.criado_em)); }).length;
    n.trilhasManuais = Array.from(est.trilhasManuais.values()).filter(function (x) { return dentro(C.paraMs(x.d.criado_em)); }).length;
    n.proibidas = Array.from(est.areasProibidas.values()).filter(function (x) { return dentro(C.paraMs(x.d.criado_em)); }).length;
    return n;
  }
  // Dias com algo registrado, do mais recente para o mais antigo.
  function diasComAtividade() {
    var dias = {};
    function marca(ms) { if (ms == null || isNaN(ms)) return; dias[chaveDia(ms)] = true; }
    est.participantes.forEach(function (p) {
      var ult = null;
      p.pontos.forEach(function (x) { var c = chaveDia(x.t); if (c !== ult) { dias[c] = true; ult = c; } });
    });
    marcadoresDe('fotos').concat(marcadoresDe('relatos')).forEach(function (mk) { marca(mk.options.quando); });
    est.pontosInt.forEach(function (x) { if (!x.d.ulv) marca(C.paraMs(x.d.criado_em)); });
    est.setores.forEach(function (x) { marca(C.paraMs(x.d.criado_em)); });
    est.trilhasManuais.forEach(function (x) { marca(C.paraMs(x.d.criado_em)); });
    est.areasProibidas.forEach(function (x) { marca(C.paraMs(x.d.criado_em)); });
    return Object.keys(dias).sort().reverse();
  }

  function definirFiltroDia(f) {
    if (f && f.dia) {
      var l = limitesDoDia(f.dia);
      est.filtroDia = { dia: f.dia, de: l.de, ate: l.ate, modos: Object.assign(modosPadraoFiltro(), f.modos || {}) };
    } else {
      est.filtroDia = null;
    }
    est.participantes.forEach(function (q) { q._dia = null; atualizarMarcador(q); desenharTrilha(q); });
    atualizarBotaoFiltro();
    aplicarFocoPontos();
    est.setores.forEach(function (x) { desenharSetor(x); });
    est.pontosInt.forEach(function (x) { x._assinatura = null; desenharPontoInt(x); });
    est.trilhasManuais.forEach(function (x) { desenharTrilhaManual(x); });
    est.areasProibidas.forEach(function (x) { desenharAreaProibida(x); });
    est.listaSuja = true;
    renderizarLista();
    atualizarBarraFoco();
    if (est.mapa) est.mapa.invalidateSize();
  }

  // Enquadra o que ficou à vista com o filtro (pessoas, trilhas, fotos, relatos, setores, pontos e trilhas desenhadas).
  function enquadrarFiltro() {
    if (!est.mapa) return;
    var pts = [];
    est.participantes.forEach(function (q) {
      if (!visivelNoMapa(q)) return;
      var pos = posicaoNoMapa(q);
      if (pos) pts.push([pos.lat, pos.lng]);
      trilhaDe(q).segmentos.forEach(function (seg) { seg.forEach(function (x) { pts.push(Array.isArray(x) ? [x[0], x[1]] : [x.lat, x.lng]); }); });
    });
    ['fotos', 'relatos'].forEach(function (k) { marcadoresDe(k).forEach(function (mk) { if (pontoVisivelPorPref(mk, k)) { var ll = mk.getLatLng(); pts.push([ll.lat, ll.lng]); } }); });
    if (est.filtroDia) {
      est.setores.forEach(function (x) { if (setorNoFiltro(x.d) && modoFiltro('setores') === 'dia') verticesSetor(x.d).forEach(function (q) { pts.push([q[0], q[1]]); }); });
      est.pontosInt.forEach(function (x) { if (!x.d.ulv && poiNoFiltro(x.d) && modoFiltro('pontos') === 'dia') pts.push([x.d.lat, x.d.lng]); });
      est.trilhasManuais.forEach(function (x) { if (trilhaManualNoFiltro(x.d) && modoFiltro('trilhasManuais') === 'dia') (x.d.pontos || []).forEach(function (q) { pts.push([q[0], q[1]]); }); });
    }
    if (!pts.length) { UI.aviso('Nada registrado no mapa com este filtro.'); return; }
    if (pts.length === 1) est.mapa.setView(pts[0], Math.max(est.mapa.getZoom(), 16));
    else est.mapa.fitBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 17 });
  }

  function abrirFiltroMapa() {
    if (!est.op) return;
    fecharMenu(false);
    var ativo = est.filtroDia;
    var hoje = chaveDia(Date.now());
    // Abre sempre no dia de hoje (ou no dia que já está filtrado)
    var data = UI.el('input', { type: 'date', classe: 'campo', id: 'filtro-data', 'aria-label': 'Dia mostrado no mapa', value: ativo ? ativo.dia : hoje, max: hoje });
    var modos = Object.assign(modosPadraoFiltro(), ativo ? ativo.modos : {});
    var selects = {}, rotulos = {};
    var linhas = CATEGORIAS_FILTRO.map(function (c) {
      var sel = UI.el('select', { classe: 'campo', id: 'filtro-cat-' + c.chave, 'aria-label': c.rotulo }, Object.keys(MODOS_FILTRO).map(function (k) {
        return UI.el('option', { value: k, texto: MODOS_FILTRO[k], selected: modos[c.chave] === k ? true : null });
      }));
      selects[c.chave] = sel;
      rotulos[c.chave] = UI.el('span', { classe: 'filtro-cat-nome', texto: c.rotulo });
      return UI.el('div', { classe: 'filtro-cat' }, [UI.el('label', { classe: 'filtro-cat-rotulo', for: 'filtro-cat-' + c.chave }, [rotulos[c.chave]]), sel]);
    });
    var resumo = UI.el('p', { classe: 'muted filtro-dia-resumo', id: 'filtro-dia-resumo' });
    function atualizarContagens() {
      var dia = data.value;
      var n = dia ? contagensDoDia(dia) : null;
      CATEGORIAS_FILTRO.forEach(function (c) {
        rotulos[c.chave].textContent = c.rotulo + (n ? ' · ' + n[c.chave] + ' neste dia' : '');
        selects[c.chave].disabled = !dia;
      });
      resumo.textContent = dia ? rotuloDia(dia) : 'Sem data: o mapa mostra todos os dias (o filtro de pessoa continua valendo).';
    }
    data.addEventListener('input', atualizarContagens);
    data.addEventListener('change', atualizarContagens);
    function atalho(rotulo, valor, id) {
      return UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: id, texto: rotulo, onclick: function () { data.value = valor; atualizarContagens(); } });
    }
    var recentes = diasComAtividade().filter(function (d) { return d !== hoje; }).slice(0, 5);
    var atalhos = UI.el('div', { classe: 'filtro-atalhos' }, [atalho('Hoje', hoje, 'filtro-hoje'), atalho('Ontem', chaveDia(Date.now() - 864e5), 'filtro-ontem')]
      .concat(recentes.filter(function (d) { return d !== chaveDia(Date.now() - 864e5); }).map(function (d) { return atalho(d.slice(8) + '/' + d.slice(5, 7), d); }))
      .concat([atalho('Todos os dias', '', 'filtro-todos-dias')]));
    var pessoas = Array.from(est.participantes.values()).sort(ordemLista);
    var selPessoa = UI.el('select', { classe: 'campo', id: 'filtro-pessoa' }, [UI.el('option', { value: '', texto: 'Todas as pessoas' })].concat(pessoas.map(function (q) {
      return UI.el('option', { value: q.id, texto: nomeExibido(q) + (q.dados.removido ? ' (fora da operação)' : '') });
    })));
    selPessoa.value = est.focoPessoa || '';
    var fechar = UI.abrirModal(UI.el('form', { classe: 'form-padrao form-filtro-mapa', novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      fechar();
      var pid = selPessoa.value || null;
      if ((est.focoPessoa || null) !== pid) { if (pid) focarPessoa(pid); else if (est.focoPessoa) focarPessoa(null); }
      var escolhidos = {};
      CATEGORIAS_FILTRO.forEach(function (c) { escolhidos[c.chave] = selects[c.chave].value; });
      definirFiltroDia(data.value ? { dia: data.value, modos: escolhidos } : null);
      if (data.value || pid) enquadrarFiltro();
    } }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Filtrar o mapa' }, [UI.dica('Escolha o dia e, para cada tipo de item, se o mapa mostra só o que foi feito ou criado nesse dia, todos os dias, ou nada. Num dia passado, cada pessoa aparece onde estava no fim daquele dia. Os alertas continuam chegando normalmente. O filtro não fica lembrado ao recarregar.')]),
      UI.secao('Dia', [data, atalhos, resumo]),
      UI.secao('O que mostrar', linhas),
      UI.campo('Pessoa', selPessoa, { para: 'filtro-pessoa' }),
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', id: 'filtro-limpar', texto: 'Limpar filtros', onclick: function () {
          fechar();
          if (est.focoPessoa) focarPessoa(null);
          definirFiltroDia(null);
        } }),
        UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'filtro-aplicar', texto: 'Aplicar' }),
      ]),
    ]));
    atualizarContagens();
  }

  /* ---------- Foco numa pessoa (olho da lista) ---------- */
  // A pessoa, a trilha, as fotos, os relatos, os setores e o destino dela aparecem; o resto some do mapa
  // (setores de outros ficam bem fracos). Não fica lembrado ao recarregar.
  function pontoVisivelPorPref(mk, chave) {
    if (est.filtroDia && (chave === 'fotos' || chave === 'relatos') && !itemNoFiltro(chave, mk.options.quando)) return false;
    if (est.focoPessoa) return mk.options.donoId === est.focoPessoa;
    return Boolean(est.prefsMapa[chave]);
  }

  // O que é de cada pessoa (olho da lista). Setor: destino dela, criado por ela ou concluído por ela (o militar
  // grava os próprios registros como "Nome (militar)"). Pontos: criados por ela ou relatados por ela.
  // Áreas de risco e proibidas continuam sempre (segurança). A última posição do desaparecido (ULV) não é da equipe: some.
  function rotuloMilitarDe(p) { return p && p.dados ? p.dados.nome + ' (militar)' : ''; }
  function setorDeP(p, d) {
    var rot = rotuloMilitarDe(p);
    return d.participante_id === p.id || d.criado_por_nome === rot || (d.status === 'concluido' && d.atualizado_por_nome === rot);
  }
  function trilhaManualDeP(p, d) {
    var rot = rotuloMilitarDe(p);
    return d.participante_id === p.id || d.criado_por_nome === rot || (d.estado === 'percorrida' && d.percorrida_por_nome === rot);
  }
  function poiDeP(p, d) {
    if (d.ulv) return false;
    return d.criado_por_nome === rotuloMilitarDe(p) || (Boolean(d.relatado_por_nome) && d.relatado_por_nome === p.dados.nome);
  }
  function pessoaDoFoco() { return est.focoPessoa ? est.participantes.get(est.focoPessoa) || null : null; }
  function setorDoFoco(d) { var p = pessoaDoFoco(); return !p || setorDeP(p, d); }
  function trilhaManualDoFoco(d) { var p = pessoaDoFoco(); return !p || trilhaManualDeP(p, d); }
  function poiDoFoco(d) { var p = pessoaDoFoco(); return !p || d.categoria === 'RISCO' || poiDeP(p, d); }

  function aplicarFocoPontos() {
    ['fotos', 'relatos'].forEach(function (chave) {
      marcadoresDe(chave).forEach(function (mk) { mostrarPonto(mk, pontoVisivelPorPref(mk, chave)); });
    });
    est.setores.forEach(function (s) { desenharSetor(s); });
    est.pontosInt.forEach(function (x) { x._assinatura = null; desenharPontoInt(x); });
    est.trilhasManuais.forEach(function (t) { desenharTrilhaManual(t); });
    desenharDestinosGrupo();
  }

  // Tudo que é da pessoa com posição: ela, a trilha, fotos, relatos, setores e destino.
  function pontosDaPessoa(p) {
    var pts = [];
    var pos = posicaoAtual(p);
    if (pos) pts.push([pos.lat, pos.lng]);
    pontosDesenhaveisDe(p).forEach(function (x) { if (x.lat != null) pts.push([x.lat, x.lng]); });
    est.fotosMarc.forEach(function (mk) { if (mk.options.donoId === p.id) { var ll = mk.getLatLng(); pts.push([ll.lat, ll.lng]); } });
    est.relatosMarc.forEach(function (mk) { if (mk.options.donoId === p.id) { var ll = mk.getLatLng(); pts.push([ll.lat, ll.lng]); } });
    est.setores.forEach(function (s) {
      if (!setorDeP(p, s.d)) return;
      if (s.d.forma === 'circulo') {
        var dLat = s.d.raio_m / 111320, dLng = dLat / Math.max(0.01, Math.cos(s.d.centro_lat * Math.PI / 180));
        pts.push([s.d.centro_lat - dLat, s.d.centro_lng - dLng], [s.d.centro_lat + dLat, s.d.centro_lng + dLng]);
      } else (s.d.pontos || []).forEach(function (q) { pts.push([q[0], q[1]]); });
    });
    est.pontosInt.forEach(function (x) { if (x.d.lat != null && poiDeP(p, x.d)) pts.push([x.d.lat, x.d.lng]); });
    var dest = est.destinos.get(p.id);
    if (dest) pts.push([dest.lat, dest.lng]);
    return pts;
  }

  function enquadrarPessoa(p) {
    if (!est.mapa) return;
    var pts = pontosDaPessoa(p);
    if (!pts.length) { UI.aviso(nomeExibido(p) + ' ainda não tem posição nem trilha no mapa.'); return; }
    var caixa = L.latLngBounds(pts);
    // zoom só se necessário: se tudo já cabe na tela, o mapa só se desloca
    if (est.mapa.getBounds().pad(-0.05).contains(caixa) && est.mapa.getZoom() >= 13) {
      est.mapa.panTo(caixa.getCenter());
    } else if (pts.length === 1) {
      est.mapa.setView(pts[0], Math.max(est.mapa.getZoom(), 16));
    } else {
      est.mapa.fitBounds(caixa, { padding: [60, 60], maxZoom: 17 });
    }
  }

  // Filtro ou foco ligado: só um "✕" pequeno colado no botão do filtro (que já mostra o dia e a pessoa).
  // Antes era uma faixa larga no topo do mapa, que cobria o mapa e, no celular, os botões.
  function atualizarBarraFoco() {
    var antiga = $('barra-foco');
    if (antiga) antiga.remove();
    var caixa = $('filtro-mapa');
    var x = $('foco-sair');
    var p = est.focoPessoa && est.participantes.get(est.focoPessoa);
    var f = est.filtroDia;
    if (!caixa || (!p && !f)) { if (x) x.remove(); return; }
    if (!x) {
      x = UI.el('button', { classe: 'filtro-limpar-x', type: 'button', id: 'foco-sair', texto: '✕', onclick: function () {
        if (est.filtroDia) definirFiltroDia(null);
        if (est.focoPessoa) focarPessoa(null);
      } });
      caixa.appendChild(x);
    }
    var desc = (f ? rotuloDia(f.dia) : '') + (f && p ? ' · ' : '') + (p ? 'só ' + nomeExibido(p) : '');
    x.title = 'Mostrar todos (tirar o filtro: ' + desc + ')';
    x.setAttribute('aria-label', 'Mostrar todos: tirar o filtro ' + desc);
  }

  function focarPessoa(id) {
    var alvo = id && est.participantes.get(id) ? id : null;
    if (alvo && est.focoPessoa === alvo) alvo = null;   // clicar de novo no olho desliga
    est.focoPessoa = alvo;
    est.participantes.forEach(function (q) { atualizarMarcador(q); desenharTrilha(q); });
    aplicarFocoPontos();
    est.listaSuja = true;
    renderizarLista();
    atualizarBarraFoco();
    atualizarBotaoFiltro();
    if (est.mapa) est.mapa.invalidateSize();
    if (alvo) enquadrarPessoa(est.participantes.get(alvo));
  }

  // Não fica lembrado ao recarregar (para ninguém esquecer pessoas escondidas).
  function aplicarFiltroGrupos(enquadrar) {
    est.participantes.forEach(function (p) { atualizarMarcador(p); desenharTrilha(p); });
    if (est.selecionado) {
      var sel = est.participantes.get(est.selecionado);
      if (sel && !visivelNoFiltro(sel)) fecharFicha();
    }
    est.listaSuja = true;
    renderizarLista();
    desenharDestinosGrupo();
    renderizarControleGrupos();
    if (enquadrar && filtroAtivo()) enquadrarGrupos(Array.from(est.filtroGrupos));
  }

  // Enquadra os membros (com posição e destino) dos grupos indicados.
  function enquadrarGrupos(gids) {
    if (!est.mapa) return;
    var pts = [];
    gids.forEach(function (gid) {
      membrosDe(gid).forEach(function (x) {
        var pos = posicaoAtual(x.p);
        if (pos && !x.p.dados.removido) pts.push([pos.lat, pos.lng]);
        var d = est.destinos.get(x.p.id);
        if (d) pts.push([d.lat, d.lng]);
      });
    });
    if (!pts.length) { UI.aviso('Nenhum membro desses grupos com posição ainda.'); return; }
    if (pts.length === 1) est.mapa.setView(pts[0], Math.max(est.mapa.getZoom(), 16));
    else est.mapa.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 17 });
  }

  // Com o filtro ligado: o destino de cada membro dos grupos mostrados (🧭) e a linha até ele, na cor do grupo.
  function desenharDestinosGrupo() {
    var camada = est.camadaDestinosGrupo;
    if (!camada) return;
    camada.clearLayers();
    var vistos = {};
    est.filtroGrupos.forEach(function (gid) {
      var g = est.grupos.get(gid);
      if (!g) return;
      membrosDe(g.id).forEach(function (x) {
        var d = est.destinos.get(x.p.id);
        if (!d || x.p.dados.removido || !visivelNoMapa(x.p)) return;
        var nome = nomeExibido(x.p);
        L.marker([d.lat, d.lng], {
          icon: L.divIcon({ className: 'mk-destino-wrap', html: '<div class="mk-destino">🧭</div>', iconSize: [0, 0] }),
          keyboard: false, zIndexOffset: 400, title: 'Destino de ' + nome + ': ' + d.nome,
        }).bindTooltip('Destino de ' + C.esc(nome) + ': ' + C.esc(d.nome)).addTo(camada);
        var pos = posicaoAtual(x.p);
        // trajeto desenhado: a linha a seguir (uma vez por trajeto); senão, a direção em linha reta
        if (window.Rotas.temTrajeto(d)) {
          var chave = JSON.stringify(d.trajeto[0]) + d.trajeto.length;
          if (!vistos[chave]) { vistos[chave] = 1; L.polyline(d.trajeto, { color: g.cor, weight: Math.max(1.5, 3 * fatorTelaTrilha()), opacity: 0.85, interactive: false, className: 'trajeto-grupo' }).addTo(camada); }
        } else if (pos) L.polyline([[pos.lat, pos.lng], [d.lat, d.lng]], { color: g.cor, weight: 2, dashArray: '4 8', opacity: 0.75, interactive: false }).addTo(camada);
      });
    });
  }

  // Controle "Grupos" no mapa: um ícone de olho por grupo.
  function renderizarControleGrupos() {
    var ctl = est.controleGrupos;
    var div = ctl && ctl.getContainer && ctl.getContainer();
    if (!div) return;
    var grupos = Array.from(est.grupos.values()).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
    div.hidden = !grupos.length;
    var det = div.querySelector('details');
    var aberto = det ? det.open : Boolean(document.body.classList.contains('ver-grupos-mapa'));   // começa recolhido (antes abria sozinho em tela grande)
    var focoGrupo = document.activeElement && div.contains(document.activeElement) ? document.activeElement.getAttribute('data-grupo') : null;
    div.innerHTML = '';
    if (!grupos.length) return;
    var ul = UI.el('ul', { classe: 'lista-grupos-mapa' }, grupos.map(function (g) {
      var ativo = est.filtroGrupos.has(g.id);
      var n = membrosDe(g.id).filter(function (x) { return !x.p.dados.removido; }).length;
      var rot = ativo ? 'Mostrar todos de novo' : 'Mostrar só o grupo ' + g.nome + ' no mapa';
      return UI.el('li', { classe: ativo ? 'ativo' : '' }, [
        chipGrupo(g),
        UI.el('span', { classe: 'grupo-mapa-nome', texto: g.nome }),
        UI.el('small', { classe: 'muted', title: n + ' pessoa(s) ativa(s)', texto: String(n) }),
        UI.el('button', { classe: 'btn btn-pequeno btn-olho' + (ativo ? ' btn-ativo' : ''), type: 'button', 'data-grupo': g.id,
          'aria-pressed': String(ativo), 'aria-label': rot, title: rot, texto: ativo ? '👁 ✓' : '👁',
          onclick: function () { alternarGrupoFiltro(g.id); } }),
      ]);
    }));
    // Com grupos ligados, o título avisa mesmo com o controle recolhido (sem faixa flutuante no mapa).
    var ligados = est.filtroGrupos.size;
    var titulo = 'Grupos (' + grupos.length + ')' + (ligados === 1 ? ' · filtrado' : ligados > 1 ? ' · ' + ligados + ' filtrados' : '');
    var conteudo = [UI.el('summary', { texto: titulo }), ul];
    if (ligados) conteudo.push(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Mostrar todos', onclick: mostrarTodosGrupos }));
    div.appendChild(UI.el('details', { open: aberto ? true : null }, conteudo));
    if (focoGrupo) { var b = div.querySelector('[data-grupo="' + focoGrupo + '"]'); if (b) b.focus(); }
  }

  // Ficha do participante: grupos dele, papel e inclusão em outro grupo.
  // Grupos na ficha: só a lista (nome e papel) e um botão "Adicionar a um grupo", que abre a
  // janela de escolha. Trocar o papel ou tirar do grupo fica em Ferramentas → Grupos → Membros.
  function renderizarGruposFicha(p) {
    var bloco = $('ficha-grupos-bloco'), caixa = $('ficha-grupos');
    if (est.semGrupos || !est.grupos.size) { bloco.hidden = true; caixa._assinatura = ''; return; }
    var meus = gruposDe(p.id);
    var editavel = podeAlterar();
    var outros = Array.from(est.grupos.values()).filter(function (g) { return !meus.some(function (x) { return x.id === g.id; }); });
    var assinatura = p.id + '|' + JSON.stringify(meus) + '|' + outros.length + '|' + editavel + '|' + Boolean(p.dados.removido);
    bloco.hidden = false;
    if (caixa._assinatura === assinatura) return;
    caixa._assinatura = assinatura;
    caixa.innerHTML = '';
    if (!meus.length) caixa.appendChild(UI.el('p', { classe: 'muted ficha-sem-grupo', texto: 'Não está em nenhum grupo.' }));
    else caixa.appendChild(UI.el('ul', { classe: 'ficha-lista-grupos' }, meus.map(function (g) {
      return UI.el('li', null, [chipGrupo(g), UI.el('strong', { texto: g.nome }),
        UI.el('small', { classe: 'muted', texto: (g.papel === 'responsavel' ? '★ responsável' : 'membro') + (g.origem === 'link' ? ' · entrou pelo link' : '') })]);
    })));
    if (editavel && meus.length && !p.dados.removido) {
      // uma pessoa fica em um grupo só: para trocar, tira-se do atual (Ferramentas → Grupos → Membros)
      caixa.appendChild(UI.el('small', { classe: 'muted ficha-um-grupo', texto: 'Cada pessoa fica em um grupo só. Para mudar, tire-a deste grupo em Ferramentas → Grupos → Membros.' }));
    }
    if (editavel && !meus.length && outros.length && !p.dados.removido) {
      caixa.appendChild(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'ficha-add-grupo', texto: '＋ Adicionar a um grupo', onclick: function () { abrirAdicionarAoGrupo(p); } }));
    }
  }

  function abrirAdicionarAoGrupo(p) {
    var meus = gruposDe(p.id);
    var outros = Array.from(est.grupos.values()).filter(function (g) { return !meus.some(function (x) { return x.id === g.id; }); })
      .sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
    if (!outros.length) return;
    var lista = UI.el('div', { classe: 'opcoes-modo', role: 'radiogroup', 'aria-label': 'Grupo' }, outros.map(function (g, i) {
      var n = (est.membros.get(g.id) || new Map()).size;
      return UI.el('label', { classe: 'opcao-modo' }, [
        UI.el('input', { type: 'radio', name: 'add-grupo', value: g.id, checked: i === 0 ? true : null }),
        UI.el('span', null, [UI.el('strong', null, [chipGrupo(g), ' ' + g.nome]),
          UI.el('small', { texto: n + ' pessoa(s)' })]),
      ]);
    }));
    var papel = UI.el('div', { classe: 'opcoes-modo', role: 'radiogroup', 'aria-label': 'Papel no grupo' }, [
      UI.el('label', { classe: 'opcao-modo' }, [UI.el('input', { type: 'radio', name: 'add-papel', value: 'membro', checked: true }),
        UI.el('span', null, [UI.el('strong', { texto: 'Membro' }), UI.el('small', { texto: 'faz parte da equipe' })])]),
      UI.el('label', { classe: 'opcao-modo' }, [UI.el('input', { type: 'radio', name: 'add-papel', value: 'responsavel' }),
        UI.el('span', null, [UI.el('strong', { texto: '★ Responsável' }), UI.el('small', { texto: 'leva a equipe e finaliza a busca no celular' })])]),
    ]);
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'add-grupo-salvar', texto: 'Adicionar' });
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Adicionar a grupo' }, [UI.dica('Responsável leva a equipe e finaliza a busca no celular.')]),
      UI.el('p', { classe: 'ajuda', texto: nomeExibido(p) }),
      UI.campo('Grupo', lista, { largo: true }),
      UI.campo('Papel', papel, { largo: true }),
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var gid = (form.querySelector('input[name="add-grupo"]:checked') || {}).value;
      var pap = (form.querySelector('input[name="add-papel"]:checked') || {}).value || 'membro';
      if (!gid) return;
      btn.disabled = true;
      if (await definirMembro(gid, p.id, pap)) fechar(true);
      else btn.disabled = false;
    });
    var fechar = UI.abrirModal(form);
  }

  async function definirMembro(gid, pid, papel) {
    try {
      var m = await C.rpc('definir_membro', { p_grupo: gid, p_participante: pid, p_papel: papel });
      if (!est.membros.has(gid)) est.membros.set(gid, new Map());
      est.membros.get(gid).set(pid, m);
      aplicarMudancaGrupos();
      var g = est.grupos.get(gid), p = est.participantes.get(pid);
      UI.aviso((p ? p.dados.nome : 'Participante') + ' no grupo ' + (g ? g.nome : '') + (papel === 'responsavel' ? ' como responsável.' : ' como membro.'), 'ok');
      return true;
    } catch (e) {
      UI.aviso(e.message, 'erro');
      return false;
    }
  }

  async function removerMembro(gid, pid) {
    var p = est.participantes.get(pid);
    var ok = await UI.confirmar({ titulo: 'Tirar do grupo?', texto: (p ? p.dados.nome : 'Este participante') + ' sai deste grupo. Ele continua na operação e o histórico dele fica como está.', ok: 'Tirar do grupo', perigo: true });
    if (!ok) return;
    try {
      await C.rpc('remover_membro', { p_grupo: gid, p_participante: pid });
      var mapa = est.membros.get(gid);
      if (mapa) mapa.delete(pid);
      aplicarMudancaGrupos();
      UI.aviso('Retirado do grupo.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  // Ferramentas → Grupos
  function abrirGrupos() {
    if (!est.op) return;
    var corpo = UI.el('div', { classe: 'corpo-grupos' });
    var editavel = podeAlterar();
    function render() {
      corpo.innerHTML = '';
      if (est.semGrupos) {
        corpo.appendChild(UI.el('p', { classe: 'nota', texto: 'Os grupos ainda não estão disponíveis no servidor: execute a migração 008 no Supabase.' }));
        return;
      }
      var grupos = Array.from(est.grupos.values()).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
      if (!grupos.length) corpo.appendChild(UI.el('p', { classe: 'muted', texto: 'Nenhum grupo ainda.' }));
      corpo.appendChild(UI.el('ul', { classe: 'lista-grupos' }, grupos.map(function (g) {
        var mem = membrosDe(g.id).filter(function (x) { return !x.p.dados.removido; });
        var resp = mem.filter(function (x) { return x.m.papel === 'responsavel'; }).map(function (x) { return x.p.dados.nome; });
        var ativo = est.filtroGrupos.has(g.id);
        return UI.el('li', { classe: 'item-grupo', 'data-grupo': g.id }, [
          UI.el('div', { classe: 'item-grupo-topo' }, [
            chipGrupo(g),
            UI.el('strong', { texto: g.nome }),
            UI.el('small', { classe: 'muted', texto: mem.length + ' pessoa(s)' + (resp.length ? ' · ★ ' + resp.join(', ') : ' · sem responsável') +
              ' · link: ' + (g.permite_militar ? 'militares ou civis' : 'civis') }),
          ]),
          window.RecursosEquipe ? window.RecursosEquipe.resumo(g) : null,
          compactarAcoes(UI.el('div', { classe: 'acoes-linha' }, [
            UI.el('button', { classe: 'btn btn-pequeno' + (ativo ? ' btn-ativo' : ''), type: 'button', 'aria-pressed': String(ativo), texto: ativo ? '👁 Mostrando no mapa' : '👁 Mostrar no mapa',
              onclick: function () { alternarGrupoFiltro(g.id); render(); } }),
            UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Membros', onclick: function () { abrirMembrosGrupo(g.id); } }),
            est.op.status === 'ativa' && editavel ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'grupo-mensagem-' + g.id, texto: '✉ Mensagem ao grupo', title: 'Envia a mesma mensagem ou orientação, de uma vez, a todos os integrantes de campo',
              onclick: function () { abrirMensagemVarios([g.id]); } }) : null,
            est.op.status === 'ativa' ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Link do grupo', onclick: function () { abrirLinkGrupo(g.id); } }) : null,
            est.op.status === 'ativa' ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: '🧭 Enviar destino', onclick: async function () {
              if (window.RecursosEquipe && !(await window.RecursosEquipe.confirmarEnvio(g))) return;
              fechar(); escolherDestino([], g.id);
            } }) : null,
            window.RecursosEquipe ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Recursos', onclick: function () { window.RecursosEquipe.abrir(g.id); } }) : null,
            editavel ? UI.el('button', { classe: 'btn btn-pequeno grupo-editar', type: 'button', texto: 'Editar', onclick: function () { abrirFormGrupo(g); } }) : null,
            editavel ? UI.el('button', { classe: 'btn btn-pequeno btn-perigo grupo-excluir', type: 'button', texto: 'Excluir', onclick: function () { fechar(); excluirGrupo(g); } }) : null,
          ])),
        ]);
      })));
    }
    render();
    est.renderGruposAberto = render;
    var fechar = UI.abrirModal(UI.el('div', { classe: 'modal-grupos' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Grupos' }, [UI.dica('Cada pessoa vê no celular só os grupos de que faz parte. Os links de grupo ficam só com os responsáveis da operação.')]),
      corpo,
      UI.rodape([
        editavel && !est.semGrupos ? UI.el('button', { classe: 'btn btn-escuro', type: 'button', id: 'grupo-novo', texto: '＋ Novo grupo', onclick: function () { abrirFormGrupo(null); } }) : null,
        UI.el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]), { aoFechar: function () { if (est.renderGruposAberto === render) est.renderGruposAberto = null; } });
  }

  function abrirFormGrupo(g) {
    var novo = !g;
    var corPadrao = g ? g.cor : window.Cores.livre(GRUPO_CORES, Array.from(est.grupos.values()).map(function (x) { return x.cor; }));
    var nome = UI.el('input', { classe: 'campo', id: 'grupo-nome', maxlength: '60', value: g ? g.nome : '', placeholder: 'Ex.: Polícia Civil' });
    var icone = UI.seletorIcone({ id: 'grupo-icone', rotulo: 'Ícone do grupo', valor: g ? g.icone : null, cor: corPadrao, vazio: true });
    var cores = UI.seletorCor({ rotulo: 'Cor do grupo', valor: corPadrao, padroes: window.Cores.PALETA, aoMudar: function (c) { icone.definirCor(c); } });
    var mil = UI.el('input', { type: 'checkbox', id: 'grupo-militar', checked: g && g.permite_militar ? true : null });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'grupo-salvar', texto: novo ? 'Criar grupo' : 'Salvar' });
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', texto: novo ? 'Novo grupo' : 'Editar grupo' }),
      UI.grade([
        UI.campo('Nome do grupo', nome, { para: 'grupo-nome', largo: true }),
      ]),
      UI.campo('Cor', cores, { largo: true }),
      UI.campo('Ícone', icone, { largo: true, opcional: true, dica: 'Aparece junto da cor do grupo nas listas e no mapa (ex.: 🐕 canil, 🚤 embarcação, 🚁 aéreo).' }),
      UI.el('label', { classe: 'linha-opcao' }, [mil, ' Militar pelo link do grupo', UI.dica('Sem esta opção, quem entra pelo link do grupo aparece como civil (celular obrigatório; CPF opcional). O papel de responsável do grupo só é dado aqui no painel.')]),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var dados = {
        nome: nome.value.replace(/\s+/g, ' ').trim(),
        cor: cores.valor() || corPadrao,
        permite_militar: Boolean(mil.checked),
      };
      if (icone.valor() || (g && g.icone)) dados.icone = icone.valor() || '';   // sem a migração 050 o campo não vai
      if (!dados.nome) { erro.textContent = 'Informe o nome do grupo.'; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        var res = await C.rpc('salvar_grupo', { p_operacao: est.op.id, p_id: g ? g.id : null, p_dados: dados });
        est.grupos.set(res.id, res);
        aplicarMudancaGrupos();
        fechar(true);
        UI.aviso(novo ? 'Grupo "' + res.nome + '" criado. Agora adicione as pessoas.' : 'Grupo salvo.', 'ok');
        if (novo) abrirMembrosGrupo(res.id); else abrirGrupos();
      } catch (e) {
        erro.textContent = e.codigo === 'funcao_ausente' ? 'Execute a migração 008 no Supabase para usar grupos.' : 'Não foi possível salvar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
  }

  function abrirMembrosGrupo(gid) {
    var g = est.grupos.get(gid);
    if (!g) return;
    var editavel = podeAlterar();
    var corpo = UI.el('div');
    function render() {
      corpo.innerHTML = '';
      var mem = membrosDe(gid);
      var noGrupo = UI.secao('No grupo (' + mem.length + ')', []);
      var adicionar = UI.secao('Adicionar pessoas', []);
      corpo.appendChild(UI.el('div', { classe: 'form-colunas' }, editavel ? [noGrupo, adicionar] : [noGrupo]));
      if (!mem.length) noGrupo.appendChild(UI.el('p', { classe: 'muted', texto: 'Ninguém ainda. Marque ao lado ou envie o link do grupo.' }));
      noGrupo.appendChild(UI.el('ul', { classe: 'lista-membros' }, mem.map(function (x) {
        var papel = UI.el('select', { classe: 'campo campo-pequeno', 'aria-label': 'Papel de ' + x.p.dados.nome, disabled: editavel ? null : true }, [
          UI.el('option', { value: 'membro', selected: x.m.papel === 'membro' ? true : null, texto: 'Membro' }),
          UI.el('option', { value: 'responsavel', selected: x.m.papel === 'responsavel' ? true : null, texto: '★ Responsável' }),
        ]);
        papel.addEventListener('change', async function () { if (await definirMembro(gid, x.p.id, papel.value)) render(); });
        return UI.el('li', { classe: 'linha-grupo' }, [
          UI.el('strong', { texto: nomeExibido(x.p) }),
          UI.el('small', { classe: 'muted', texto: TIPOS[tipoDe(x.p.dados)].rotulo + (x.p.dados.removido ? ' · fora da operação' : '') + (x.m.origem === 'link' ? ' · entrou pelo link' : '') }),
          papel,
          editavel ? UI.el('button', { classe: 'btn btn-pequeno btn-link', type: 'button', texto: 'Tirar', onclick: async function () { await removerMembro(gid, x.p.id); render(); } }) : null,
        ]);
      })));
      if (!editavel) return;
      var naoMembros = Array.from(est.participantes.values())
        .filter(function (p) { return !p.dados.removido && !(est.membros.get(gid) && est.membros.get(gid).has(p.id)); })
        .sort(function (a, b) { return a.dados.nome.localeCompare(b.dados.nome, 'pt-BR'); });
      if (!naoMembros.length) { adicionar.appendChild(UI.el('p', { classe: 'muted', texto: 'Todos os participantes ativos já estão no grupo.' })); return; }
      var caixas = UI.el('div', { classe: 'lista-destino' }, naoMembros.map(function (p) {
        var outros = gruposDe(p.id).map(function (x) { return x.nome; });
        // uma pessoa fica em um grupo só: quem já está em outro não pode ser marcado (o servidor também recusa)
        return UI.el('label', { classe: 'linha-opcao' + (outros.length ? ' linha-desativada' : '') }, [
          UI.el('input', { type: 'checkbox', value: p.id, disabled: outros.length ? true : null }),
          ' ' + nomeExibido(p) + ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')',
          outros.length ? UI.el('small', { classe: 'muted', texto: ' — já em: ' + outros.join(', ') + ' (tire de lá antes)' }) : null,
        ]);
      }));
      var pap = UI.el('select', { classe: 'campo campo-pequeno', 'aria-label': 'Papel de quem será adicionado' }, [
        UI.el('option', { value: 'membro', texto: 'como Membro' }), UI.el('option', { value: 'responsavel', texto: 'como ★ Responsável' })]);
      var btnAdd = UI.el('button', { classe: 'btn btn-escuro btn-pequeno', type: 'button', id: 'membros-adicionar', texto: 'Adicionar marcados', onclick: async function () {
        var ids = Array.from(caixas.querySelectorAll('input:checked')).map(function (c) { return c.value; });
        if (!ids.length) { UI.aviso('Marque pelo menos uma pessoa.', 'erro'); return; }
        btnAdd.disabled = true;
        for (var i = 0; i < ids.length; i++) await definirMembro(gid, ids[i], pap.value);
        render();
      } });
      adicionar.appendChild(caixas);
      adicionar.appendChild(UI.el('div', { classe: 'acoes-linha' }, [pap, btnAdd]));
    }
    render();
    est.renderGruposAberto = render;
    var fechar = UI.abrirModal(UI.el('div', { classe: 'modal-membros' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica' }, [chipGrupo(g), ' ' + g.nome,
        UI.dica('O responsável (★) pode receber o destino pelo grupo e avisar que a busca no setor terminou.')]),
      corpo,
      UI.rodape([
        UI.el('button', { classe: 'btn', type: 'button', texto: '◀ Grupos', onclick: function () { fechar(); } }),
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]), { tamanho: 'largo', aoFechar: function () { if (est.renderGruposAberto === render) est.renderGruposAberto = null; } });
  }


  // Mesma mensagem ou orientação, de uma vez, para TODOS os participantes de campo da operação ou para os
  // integrantes dos grupos escolhidos (migração 072; com a 067, só um grupo por vez). gids = null → todos.
  function abrirMensagemVarios(gids) {
    if (!est.op || !podeAlterar()) return;
    var escolha = { todos: !gids || !gids.length, grupos: new Set(gids || []) };
    function deCampo(p) { return !p.dados.removido && !p.dados.liberado_em && tipoDe(p.dados) !== 'responsavel' && !ehEu(p); }
    function alvos() {
      if (escolha.todos) return Array.from(est.participantes.values()).filter(deCampo);
      var vistos = new Set(), r = [];
      escolha.grupos.forEach(function (gid) {
        membrosDe(gid).forEach(function (x) { if (deCampo(x.p) && !vistos.has(x.p.id)) { vistos.add(x.p.id); r.push(x.p); } });
      });
      return r;
    }
    var tipo = UI.el('select', { classe: 'campo', id: 'msg-grupo-tipo' }, ['PERSONALIZADA', 'ATENCAO', 'RETORNE', 'MUDE_ROTA', 'PARE', 'CONFIRME'].map(function (k) {
      return UI.el('option', { value: k, texto: k === 'PERSONALIZADA' ? 'Mensagem livre' : 'Orientação: ' + C.TIPOS_MENSAGEM[k].rotulo });
    }));
    var texto = UI.el('textarea', { classe: 'campo', id: 'msg-grupo-texto', rows: '4', maxlength: '500', placeholder: 'Escreva a mensagem' });
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'msg-grupo-enviar' });
    var resumo = UI.el('p', { classe: 'msg-varios-resumo', id: 'msg-varios-resumo' });
    var nota = UI.el('p', { classe: 'nota', hidden: true });

    var opTodos = UI.el('input', { type: 'radio', name: 'msg-dest', id: 'msg-dest-todos', value: 'todos', checked: escolha.todos ? true : null });
    var opGrupos = UI.el('input', { type: 'radio', name: 'msg-dest', id: 'msg-dest-grupos', value: 'grupos', checked: escolha.todos ? null : true });
    var listaGrupos = UI.el('div', { classe: 'msg-varios-grupos', role: 'group', 'aria-label': 'Grupos que recebem' });
    var grupos = Array.from(est.grupos.values()).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); });
    grupos.forEach(function (g) {
      var n = membrosDe(g.id).filter(function (x) { return deCampo(x.p); }).length;
      var cb = UI.el('input', { type: 'checkbox', value: g.id, 'data-grupo': g.id, checked: escolha.grupos.has(g.id) ? true : null });
      cb.addEventListener('change', function () {
        if (cb.checked) escolha.grupos.add(g.id); else escolha.grupos.delete(g.id);
        if (cb.checked) { escolha.todos = false; opGrupos.checked = true; }
        atualizar();
      });
      listaGrupos.appendChild(UI.el('label', { classe: 'msg-varios-grupo' }, [cb, ' ', chipGrupo(g), ' ', UI.el('span', { texto: g.nome }), UI.el('small', { classe: 'muted', texto: ' · ' + n + ' de campo' })]));
    });
    if (!grupos.length) listaGrupos.appendChild(UI.el('p', { classe: 'muted', texto: 'Nenhum grupo nesta operação (crie em Ferramentas → Grupos).' }));
    opTodos.addEventListener('change', function () { if (opTodos.checked) { escolha.todos = true; atualizar(); } });
    opGrupos.addEventListener('change', function () { if (opGrupos.checked) { escolha.todos = false; atualizar(); } });

    function ehPadrao(v) { return Object.keys(C.TIPOS_MENSAGEM).some(function (j) { return C.TIPOS_MENSAGEM[j].padrao && C.TIPOS_MENSAGEM[j].padrao === v; }); }
    function atualizar() {
      var k = tipo.value, atual = texto.value;
      if (k === 'PERSONALIZADA') { if (ehPadrao(atual)) texto.value = ''; }
      else if (!atual.trim() || ehPadrao(atual)) texto.value = C.TIPOS_MENSAGEM[k].padrao;   // o texto padrão da orientação (dá para complementar)
      listaGrupos.classList.toggle('desligado', escolha.todos);
      var a = alvos();
      resumo.textContent = a.length ? (a.length + ' pessoa(s): ' + a.map(nomeExibido).slice(0, 8).join(', ') + (a.length > 8 ? '…' : '')) : (escolha.todos ? 'Nenhum participante de campo ativo.' : 'Escolha ao menos um grupo.');
      var semCon = a.filter(function (p) { var e = estadoDe(p); return !(e.cod === 'conectado' || e.cod === 'instavel' || e.cod === 'parado'); });
      nota.hidden = !semCon.length;
      nota.textContent = semCon.length + ' pessoa(s) estão sem conexão agora (' + semCon.map(nomeExibido).slice(0, 4).join(', ') + (semCon.length > 4 ? '…' : '') + '): a mensagem fica aguardando e só chega quando o celular reconectar.';
      btn.textContent = 'ENVIAR A ' + a.length + ' PESSOA' + (a.length === 1 ? '' : 'S');
      btn.disabled = !a.length;
      btn.className = 'btn ' + (C.TIPOS_MENSAGEM[k].critico ? 'btn-perigo' : 'btn-escuro');
    }
    tipo.addEventListener('change', atualizar);
    var form = UI.el('form', { classe: 'form-padrao form-msg-varios', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Mensagem para vários' }, [UI.dica('A mesma mensagem vai de uma vez para cada pessoa escolhida (todos os participantes de campo ou os integrantes dos grupos marcados). Cada um recebe a sua, com a própria confirmação de entrega. Quem está em mais de um grupo recebe uma vez só.')]),
      UI.secao('Para quem', [
        UI.el('label', { classe: 'msg-varios-opcao' }, [opTodos, ' ', UI.el('strong', { texto: 'Todos os participantes da operação' })]),
        UI.el('label', { classe: 'msg-varios-opcao' }, [opGrupos, ' ', UI.el('strong', { texto: 'Só os grupos marcados' })]),
        listaGrupos,
        resumo,
        nota,
      ]),
      UI.campo('Tipo', tipo, { para: 'msg-grupo-tipo' }),
      UI.campo('Texto', texto, { para: 'msg-grupo-texto', largo: true }),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    atualizar();
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var k = tipo.value, t = texto.value.trim(), a = alvos();
      if (!a.length) { erro.textContent = escolha.todos ? 'Ninguém para receber.' : 'Escolha ao menos um grupo com gente de campo.'; erro.hidden = false; return; }
      if (k === 'PERSONALIZADA' && !t) { erro.textContent = 'Escreva a mensagem.'; erro.hidden = false; texto.focus(); return; }
      var para = escolha.todos ? 'todos os ' + a.length + ' participantes' : a.length + ' integrante(s) de ' + Array.from(escolha.grupos).map(function (g) { var x = est.grupos.get(g); return x ? x.nome : '?'; }).join(', ');
      if (C.TIPOS_MENSAGEM[k].critico || escolha.todos) {
        var sim = await UI.confirmar({ titulo: 'Confirmar envio: ' + C.TIPOS_MENSAGEM[k].rotulo, texto: 'A mensagem vai agora para ' + para + '.', ok: 'ENVIAR', perigo: Boolean(C.TIPOS_MENSAGEM[k].critico) });
        if (!sim) return;
      }
      btn.disabled = true;
      var gidsEnvio = escolha.todos ? null : Array.from(escolha.grupos);
      try {
        var r;
        try {
          r = await C.rpc('enviar_mensagem_varios', { p_operacao: est.op.id, p_tipo: k, p_texto: t, p_grupos: gidsEnvio }, 60000);
        } catch (e1) {
          // banco sem a 072: um grupo só ainda vai pela função da 067
          if (e1.codigo !== 'funcao_ausente' || !gidsEnvio || gidsEnvio.length !== 1) throw e1;
          r = await C.rpc('enviar_mensagem_grupo', { p_grupo: gidsEnvio[0], p_tipo: k, p_texto: t }, 30000);
        }
        (r.mensagens || []).forEach(function (m) { receberMensagem(m, true); });
        fechar(true);
        UI.aviso('Mensagem enviada a ' + r.enviadas + ' pessoa(s).' + (r.falhas ? ' ' + r.falhas + ' não receberam: envie de novo em instantes.' : ''), r.falhas ? 'erro' : 'ok', 8000);
      } catch (e) {
        erro.textContent = e.codigo === 'funcao_ausente' ? 'O banco ainda não tem a migração 072 (mensagem para todos ou vários grupos).' : 'Não foi possível enviar: ' + e.message;
        erro.hidden = false;
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { fecharNoFundo: false });
  }

  // QR Code de um link (mesma biblioteca do convite da operação).
  function qrDoLink(caixa, texto, titulo) {
    if (!window.qrcode) { caixa.textContent = 'QR Code indisponível (biblioteca não carregada).'; return; }
    try {
      var q = window.qrcode(0, 'M');
      q.addData(texto);
      q.make();
      caixa.innerHTML = q.createSvgTag({ cellSize: 6, margin: 4, scalable: true, title: titulo });
    } catch (e) { caixa.textContent = 'Não foi possível gerar o QR Code.'; }
  }

  async function abrirLinkGrupo(gid) {
    var g = est.grupos.get(gid);
    if (!g || !est.op || est.op.status !== 'ativa') return;
    var info;
    try {
      info = await C.rpc('link_do_grupo', { p_grupo: gid });
    } catch (e) {
      UI.aviso(e.message, 'erro');
      return;
    }
    var entrada = UI.el('input', { classe: 'campo', readonly: true, 'aria-label': 'Link do grupo', value: linkPara(info.token) });
    var qr = UI.el('div', { classe: 'qr', 'aria-label': 'QR Code do link do grupo' });
    qrDoLink(qr, entrada.value, 'QR Code — link do grupo ' + g.nome);
    var botoes = [UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Copiar', onclick: function () { copiarTexto(entrada.value); } })];
    if (navigator.share) botoes.push(UI.el('button', { classe: 'btn', type: 'button', texto: 'Compartilhar', onclick: function () {
      navigator.share({ title: 'Grupo ' + g.nome + ' — operação ' + est.op.codigo,
        text: 'Grupo ' + g.nome + ' da operação "' + est.op.codigo + '" — abra o link para entrar no grupo e compartilhar sua localização com a equipe:', url: entrada.value })
        .catch(function () { /* cancelado */ });
    } }));
    var fechar = UI.abrirModal(UI.el('div', null, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica' }, [chipGrupo(g), ' ' + g.nome,
        UI.dica('Quem abrir este link entra na operação e no grupo, como membro' + (info.permite_militar ? ' (pode se identificar como militar).' : ', sempre como civil.') + ' O link não dá acesso ao painel.')]),
      UI.el('div', { classe: 'link-caixa' }, [entrada].concat(botoes)),
      qr,
      UI.rodape([
        UI.el('button', { classe: 'btn btn-perigo', type: 'button', texto: 'Gerar novo link', onclick: async function () {
          fechar();
          var r = await UI.confirmar({ titulo: 'Gerar um novo link para o grupo ' + g.nome + '?', texto: 'O link atual (e o QR Code) deixa de funcionar na hora. Quem já entrou continua no grupo.', ok: 'Gerar novo link', perigo: true });
          if (!r) { abrirLinkGrupo(gid); return; }
          try {
            await C.rpc('gerar_novo_link_grupo', { p_grupo: gid });
            UI.aviso('Novo link gerado. O anterior não funciona mais.', 'ok');
          } catch (e) { UI.aviso(e.message, 'erro'); }
          abrirLinkGrupo(gid);
        } }),
        UI.el('button', { classe: 'btn', type: 'button', texto: '◀ Grupos', onclick: function () { fechar(); } }),
        UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } }),
      ]),
    ]));
  }

  async function excluirGrupo(g) {
    var r = await UI.confirmar({
      titulo: 'Excluir o grupo "' + g.nome + '"?',
      texto: 'As pessoas continuam na operação; só deixam de estar no grupo. O link do grupo deixa de funcionar. Deslocamentos já feitos continuam no histórico.',
      ok: 'Excluir grupo',
      perigo: true,
    });
    if (!r) { abrirGrupos(); return; }
    try {
      await C.rpc('excluir_grupo', { p_id: g.id });
      est.grupos.delete(g.id);
      est.membros.delete(g.id);
      est.filtroGrupos.delete(g.id);
      aplicarMudancaGrupos();
      UI.aviso('Grupo excluído.', 'ok');
    } catch (e) {
      UI.aviso(e.codigo === 'sem_permissao' ? 'Só quem criou o grupo, quem criou a operação ou um administrador pode excluí-lo.' : e.message, 'erro', 7000);
    }
    abrirGrupos();
  }

  /* ------------------------------------------------------------------ */
  /* Deslocamentos de grupos (missões) e alertas                          */
  /* ------------------------------------------------------------------ */
  var STATUS_MISSAO = {
    enviada: { rotulo: 'Enviada', selo: 'selo-neutro' },
    em_deslocamento: { rotulo: 'Em deslocamento', selo: 'selo-alerta' },
    no_setor: { rotulo: 'No setor', selo: 'selo-responsavel' },
    busca_finalizada: { rotulo: 'Busca finalizada · voltando à base', selo: 'selo-alerta' },
    retorno_atrasado: { rotulo: 'RETORNO ATRASADO', selo: 'selo-perigo' },
    na_base: { rotulo: 'Na base', selo: 'selo-ok' },
    encerrada: { rotulo: 'Encerrada', selo: 'selo-neutro' },
  };

  function missoesAtivas() {
    return Array.from(est.missoes.values()).filter(function (m) { return m.status !== 'encerrada' && m.status !== 'na_base'; });
  }

  async function carregarMissoes(silencioso) {
    if (!est.op || est.semMissoes) return;
    var opId = est.op.id;
    try {
      var r = await Promise.all([
        C.consultar(C.cliente.from('missoes').select('*').eq('operacao_id', opId).order('enviada_em', { ascending: false }).limit(100)),
        C.consultar(C.cliente.from('missao_membros').select('*').eq('operacao_id', opId)),
        C.consultar(C.cliente.from('alertas').select('*').eq('operacao_id', opId).order('id', { ascending: false }).limit(500)),
      ]);
      if (!est.op || est.op.id !== opId) return;
      est.missoes = new Map((r[0] || []).map(function (m) { return [m.id, m]; }));
      var mm = new Map();
      (r[1] || []).forEach(function (x) {
        if (!mm.has(x.missao_id)) mm.set(x.missao_id, []);
        mm.get(x.missao_id).push(x);
      });
      est.missaoMembros = mm;
      var primeira = !est.alertasCarregados;
      (r[2] || []).forEach(function (a) { receberAlerta(a, silencioso || primeira, true); });
      est.alertasCarregados = true;
      atualizarMenu();
      if (est.renderMissoesAberto) est.renderMissoesAberto();
    } catch (e) {
      if (ehTabelaAusente(e)) est.semMissoes = true;
    }
  }

  function agendarMissoes() {
    clearTimeout(est.timerMissoes);
    est.timerMissoes = setTimeout(function () { carregarMissoes(false); }, 500);
  }

  // Reserva para o alerta de retorno atrasado: sem pg_cron no Supabase, o painel
  // aberto pede ao servidor que verifique os prazos (a regra e o anti-duplicação são do banco).
  function verificarRetornosPainel() {
    if (!est.op || est.op.status !== 'ativa' || est.semMissoes) return;
    // retorno após a busca, horários combinados e falta de comunicação (migração 032): só com deslocamento ativo
    if (!missoesAtivas().length) return;
    // com pg_cron o servidor já verifica a cada minuto: o painel ajuda a cada 60 s (30 s no retorno)
    var retorno = missoesAtivas().some(function (m) { return m.status === 'busca_finalizada' || m.status === 'retorno_atrasado'; });
    est.cicloRetornos = (est.cicloRetornos || 0) + 1;
    if (!retorno && est.cicloRetornos % 2) return;
    C.rpc('verificar_retornos', { p_operacao: est.op.id }, 15000).then(function (n) { if (n) agendarMissoes(); }).catch(function () { /* tenta no próximo ciclo */ });
  }

  /* ---------- Responsável registra "vítima encontrada" (migração 025) ---------- */
  // Para quando a notícia chega por rádio, telefone ou pessoalmente. Mesmo registro do campo:
  // alerta crítico aos responsáveis, diário, dashboard e relatório. A condição só os responsáveis veem.
  // pre: { condicao, encontrou (id do participante), onde: 'mapa'|'gps'|'quem'|'nenhum', lat, lng }
  function abrirRegistroVitima(pre) {
    if (!est.op || est.op.status !== 'ativa') { UI.aviso('A operação não está ativa.', 'erro'); return; }
    pre = pre || {};
    var temPonto = pre.lat != null && pre.lng != null;
    var pessoas = Array.from(est.participantes.values())
      .filter(function (p) { return !p.dados.removido && tipoDe(p.dados) !== 'responsavel'; })
      .sort(function (a, b) { return nomeExibido(a).localeCompare(nomeExibido(b), 'pt-BR'); });

    var cond = UI.el('div', { classe: 'vit-condicoes', role: 'radiogroup', 'aria-label': 'Condição da vítima' }, [['viva', 'Com vida'], ['obito', 'Óbito']].map(function (c) {
      return UI.el('label', { classe: 'vit-condicao vit-' + c[0] }, [
        UI.el('input', { type: 'radio', name: 'vit-condicao', value: c[0], checked: pre.condicao === c[0] ? true : null }),
        UI.el('span', { texto: c[1] }),
      ]);
    }));
    var quem = UI.el('select', { classe: 'campo', id: 'vit-quem', 'aria-label': 'Quem encontrou a vítima' }, [UI.el('option', { value: '', texto: '— não informar —' })].concat(pessoas.map(function (p) {
      return UI.el('option', { value: p.id, selected: pre.encontrou === p.id ? true : null, texto: nomeExibido(p) + ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')' });
    })).concat([UI.el('option', { value: '__outra', selected: pre.encontrou === '__outra' ? true : null, texto: 'Outra pessoa (fora do sistema)…' })]));
    var quemTexto = UI.el('input', { classe: 'campo', id: 'vit-quem-texto', 'aria-label': 'Quem encontrou (outra pessoa)', maxlength: '120', value: pre.encontradaPor || '', placeholder: 'Ex.: morador da chácara, PM, SAMU', hidden: pre.encontrou !== '__outra' });
    quem.addEventListener('change', function () { quemTexto.hidden = quem.value !== '__outra'; if (!quemTexto.hidden) quemTexto.focus(); });
    // Ficha da vítima: escolher uma já cadastrada ou criar agora só com o nome
    var ficha = UI.el('select', { classe: 'campo', id: 'vit-ficha', 'aria-label': 'Ficha da vítima' }, [UI.el('option', { value: '', texto: '— não informar —' }),
      UI.el('option', { value: '__nova', selected: pre.vitimaId === '__nova' ? true : null, texto: '＋ Nova vítima (informar o nome)' })]);
    var fichaNome = UI.el('input', { classe: 'campo', id: 'vit-nome', 'aria-label': 'Nome da vítima', maxlength: '80', value: pre.vitimaNome || '', placeholder: 'Nome ou "Não identificada"', hidden: pre.vitimaId !== '__nova' });
    ficha.addEventListener('change', function () { fichaNome.hidden = ficha.value !== '__nova'; if (!fichaNome.hidden) fichaNome.focus(); });
    C.consultar(C.cliente.from('vitimas').select('id,nome,idade').eq('operacao_id', est.op.id).order('criado_em', { ascending: true })).then(function (lista) {
      (lista || []).forEach(function (v, i) {
        ficha.insertBefore(UI.el('option', { value: v.id, texto: v.nome + (v.idade != null ? ' (' + v.idade + ' anos)' : '') }), ficha.lastChild);
        if (pre.vitimaId === v.id || (!pre.vitimaId && lista.length === 1 && i === 0)) ficha.value = v.id;   // uma só vítima: já vem escolhida
      });
    }).catch(function () { /* sem fichas: segue com nome ou sem informar */ });
    var localDesc = UI.el('input', { classe: 'campo', id: 'vit-local', 'aria-label': 'Descrição do local', maxlength: '500', value: pre.localDescricao || '', placeholder: 'Ex.: margem esquerda do córrego, sob a ponte' });
    var obs = UI.el('textarea', { classe: 'campo', id: 'vit-obs', 'aria-label': 'Observações sobre a vítima', maxlength: '1000', rows: '2', placeholder: 'Ex.: consciente, hipotermia leve; levada pelo SAMU ao HU' });
    obs.value = pre.observacoes || '';

    function opcaoOnde(valor, texto, extra) {
      return UI.el('label', { classe: 'vit-onde', 'data-onde': valor }, [
        UI.el('input', { type: 'radio', name: 'vit-onde', value: valor }),
        UI.el('span', null, [UI.el('span', { texto: texto }), UI.el('small', { classe: 'muted', texto: extra || '' })]),
      ]);
    }
    var btnMapa = UI.el('button', { classe: 'btn btn-pequeno', type: 'button', id: 'vit-escolher-mapa', texto: temPonto ? 'Trocar' : 'Escolher' });
    var optMapa = opcaoOnde('mapa', 'Ponto no mapa', temPonto ? window.Coords.formatar(pre.lat, pre.lng, est.prefsMapa.coord || 'dec') : 'ainda não escolhido');
    optMapa.appendChild(btnMapa);
    var optQuem = opcaoOnde('quem', 'Posição de quem encontrou', '');
    var onde = UI.el('div', { classe: 'vit-ondes', role: 'radiogroup', 'aria-label': 'Local' }, [
      optMapa,
      opcaoOnde('gps', 'Minha localização', 'GPS deste aparelho'),
      optQuem,
      opcaoOnde('nenhum', 'Sem localização', 'marcar depois'),
    ]);
    function marcarOnde(v) { var r = onde.querySelector('input[value="' + v + '"]'); if (r && !r.disabled) r.checked = true; }
    function posDeQuem() {
      var p = est.participantes.get(participanteQuem());
      return p ? posicaoAtual(p) : null;
    }
    function atualizarQuem() {
      var pos = posDeQuem();
      var r = optQuem.querySelector('input');
      r.disabled = !pos;
      optQuem.classList.toggle('desativada', !pos);
      optQuem.querySelector('small').textContent = !participanteQuem() ? 'escolha quem encontrou' : pos ? 'última posição ' + C.idade(pos.t) + ' · ± ' + Math.round(pos.prec || 0) + ' m' : 'essa pessoa ainda não tem posição';
      if (r.disabled && r.checked) marcarOnde(temPonto ? 'mapa' : 'gps');
    }
    function participanteQuem() { return quem.value && quem.value !== '__outra' ? quem.value : null; }
    quem.addEventListener('change', function () { atualizarQuem(); if (posDeQuem() && !temPonto) marcarOnde('quem'); });
    atualizarQuem();
    if (!temPonto) optMapa.querySelector('input').disabled = true;
    marcarOnde(pre.onde && (pre.onde !== 'mapa' || temPonto) ? pre.onde : temPonto ? 'mapa' : posDeQuem() ? 'quem' : 'gps');

    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var noEncerramento = typeof pre.aoRegistrar === 'function';
    var btn = UI.el('button', { classe: 'btn btn-primario', type: 'submit', id: 'vit-registrar', texto: noEncerramento ? 'Registrar e continuar' : 'Registrar' });
    quemTexto.placeholder = 'Quem? Ex.: morador, PM, SAMU';
    localDesc.placeholder = 'Descrição do local (opcional)';
    obs.placeholder = 'Ex.: consciente, hipotermia leve; levada pelo SAMU ao HU';
    var form = UI.el('form', { classe: 'form-vitima form-padrao', novalidate: true }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: noEncerramento ? 'Vítima encontrada (antes de encerrar)' : 'Vítima encontrada' },
        [UI.dica(noEncerramento
          ? 'Entra no diário, no relatório e no resultado da operação. A condição só os responsáveis veem.'
          : 'Dispara o alerta de vítima localizada para os responsáveis e entra no diário. A condição só os responsáveis veem.')]),
      UI.el('div', { classe: 'form-colunas' }, [
        UI.el('div', null, [
          UI.secao('Vítima', [ficha, fichaNome, cond]),
          UI.secao('Quem encontrou', [quem, quemTexto], { dica: 'Opcional. Escolhendo um participante, dá para usar a posição dele como local.' }),
        ]),
        UI.secao('Onde', [onde, localDesc]),
      ]),
      UI.secao('Estado e encaminhamento', [obs]),
      erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: noEncerramento ? 'Voltar' : 'Cancelar', onclick: function () { fechar(); if (pre.aoVoltar) pre.aoVoltar(); if (pre.depois) pre.depois(); } }), btn]),
    ]);
    var fechar = UI.abrirModal(form, { fecharNoFundo: false, tamanho: 'largo' });

    // Tudo o que foi preenchido (para voltar ao formulário depois de escolher o ponto no mapa).
    function estadoAtual() {
      var c = form.querySelector('input[name="vit-condicao"]:checked');
      return { condicao: c ? c.value : null, encontrou: quem.value || null, encontradaPor: quemTexto.value, vitimaId: ficha.value || null,
        vitimaNome: fichaNome.value, localDescricao: localDesc.value, observacoes: obs.value, aoRegistrar: pre.aoRegistrar, aoVoltar: pre.aoVoltar, depois: pre.depois };
    }
    btnMapa.addEventListener('click', function () {
      var e = estadoAtual();
      fechar();
      iniciarDesenho('vitima', { estado: e });
    });

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var e = estadoAtual();
      var modo = (form.querySelector('input[name="vit-onde"]:checked') || {}).value;
      if (!e.condicao) { erro.textContent = 'Escolha a condição: com vida ou óbito.'; erro.hidden = false; return; }
      if (e.vitimaId === '__nova' && !e.vitimaNome.trim()) { erro.textContent = 'Informe o nome da nova vítima (ou "Não identificada").'; erro.hidden = false; fichaNome.focus(); return; }
      var args = { p_operacao: est.op.id, p_condicao: e.condicao, p_encontrou: participanteQuem() };
      btn.disabled = true;
      try {
        if (modo === 'mapa' && temPonto) {
          args.p_lat = pre.lat; args.p_lng = pre.lng;
        } else if (modo === 'gps') {
          var g = await obterMinhaPosicao();
          if (!g.ok) throw new Error('Sem a sua localização agora (' + g.motivo + '). Escolha no mapa ou a posição de quem encontrou.');
          args.p_lat = g.lat; args.p_lng = g.lng; args.p_precisao = g.prec; args.p_posicao_em = new Date(g.t || Date.now()).toISOString();
        } else if (modo === 'quem') {
          var pq = posDeQuem();
          if (!pq) throw new Error('Quem encontrou ainda não tem posição. Escolha outra opção.');
          args.p_lat = pq.lat; args.p_lng = pq.lng; args.p_precisao = pq.prec; args.p_posicao_em = new Date(pq.t).toISOString();
        }
        var dados = { condicao: e.condicao, encontrou: participanteQuem(), encontrada_por: quem.value === '__outra' ? e.encontradaPor.trim() : '',
          vitima_id: e.vitimaId && e.vitimaId !== '__nova' ? e.vitimaId : null, vitima_nome: e.vitimaId === '__nova' ? e.vitimaNome.trim() : '',
          local_descricao: e.localDescricao.trim(), observacoes: e.observacoes.trim(),
          lat: args.p_lat, lng: args.p_lng, precisao: args.p_precisao, posicao_em: args.p_posicao_em };
        var r, semDetalhes = false;
        try {
          r = await C.rpc('registrar_vitima_encontrada', { p_operacao: est.op.id, p_dados: dados });
        } catch (e3) {
          if (e3.codigo !== 'funcao_ausente') throw e3;
          // banco sem a migração 031: registra o essencial (condição, local, quem encontrou)
          r = await C.rpc('responsavel_registrar_vitima', args);
          semDetalhes = Boolean(dados.vitima_id || dados.vitima_nome || dados.encontrada_por || dados.local_descricao || dados.observacoes);
        }
        if (r && r.mensagem) receberMensagem(r.mensagem, true);
        if (r && r.registro) receberVitimasLoc([r.registro]);
        fechar();
        if (semDetalhes) UI.aviso('Registrado sem a ficha, o local descrito, quem encontrou (fora do sistema) e o estado: o banco ainda não tem a migração 031.', 'erro', 10000);
        if (noEncerramento) { pre.aoRegistrar(r, e.condicao, dados); return; }
        UI.aviso('Vítima encontrada registrada. Os responsáveis receberam o alerta.', 'ok', 7000);
        sincronizar();
        if (pre.depois) { pre.depois(); return; }   // aberto de outra tela (ex.: Modo SCI): volta para ela
        if (args.p_lat != null && est.mapa) est.mapa.setView([args.p_lat, args.p_lng], Math.max(est.mapa.getZoom(), 16));
      } catch (e2) {
        btn.disabled = false;
        erro.textContent = e2.codigo === 'funcao_ausente' || /responsavel_registrar_vitima/.test(e2.message || '')
          ? 'O servidor ainda não foi atualizado (falta a migração 025 no Supabase). Avise o responsável técnico.' : (e2.message || 'Não foi possível registrar.');
        erro.hidden = false;
      }
    });
  }

  /* ---------- "Encontrei a vítima" (condição só para os responsáveis) ---------- */
  async function carregarVitimasLoc() {
    if (!est.op || est.semVitimaLoc) return;
    var opId = est.op.id;
    try {
      var r = await C.consultar(C.cliente.from('vitima_localizacoes').select('*').eq('operacao_id', opId).order('registrado_em').limit(500));
      if (!est.op || est.op.id !== opId) return;
      receberVitimasLoc(r || []);
      carregarFichas();
    } catch (e) {
      if (ehTabelaAusente(e)) est.semVitimaLoc = true;
    }
  }

  // Fichas das vítimas (só os responsáveis leem): dão o nome ao marcador da vítima localizada.
  async function carregarFichas() {
    if (!est.op) return;
    var opId = est.op.id;
    try {
      var r = await C.consultar(C.cliente.from('vitimas').select('id,nome,idade,idade_qualidade,sexo,cadastro_rapido').eq('operacao_id', opId).limit(200));
      if (!est.op || est.op.id !== opId) return;
      est.fichas = new Map((r || []).map(function (v) { return [v.id, v]; }));
      carregarUlvVitimas();   // o ULV de cada vítima aparece no mapa (muda junto com a ficha)
    } catch (e) { /* sem fichas (migração antiga): o marcador mostra "Vítima localizada" */ }
  }

  function textoFicha(f) {
    if (!f) return '';
    var idade = f.idade != null ? (f.idade_qualidade === 'estimada' ? '~' : '') + f.idade + ' anos' : '';
    return f.nome + (idade ? ' · ' + idade : '');
  }
  // Registro da vítima localizada de uma mensagem VITIMA (ou null)
  function registroDaMensagem(m) { return m ? est.vitimasLoc.get(m.id) || null : null; }
  function nomeDaVitima(reg) {
    var f = reg && reg.vitima_id ? est.fichas.get(reg.vitima_id) : null;
    return f ? f.nome : 'Vítima localizada';
  }
  function setorDoPonto(lat, lng) {
    var achado = null;
    est.setores.forEach(function (x) {
      var d = x.d;
      if (achado) return;
      if (d.forma === 'circulo') { if (C.distancia(d.centro_lat, d.centro_lng, lat, lng) <= d.raio_m) achado = d; return; }
      var pts = d.pontos || [], dentro = false;
      for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        if (((pts[i][0] > lat) !== (pts[j][0] > lat)) && (lng < (pts[j][1] - pts[i][1]) * (lat - pts[i][0]) / (pts[j][0] - pts[i][0]) + pts[i][1])) dentro = !dentro;
      }
      if (dentro) achado = d;
    });
    return achado;
  }
  // Participante que encontrou: o do alerta "vitima:<id>" (quando o registro tem um participante de campo)
  function quemEncontrou(reg) {
    var achado = null;
    est.alertas.forEach(function (a) { if (a.tipo === 'vitima_localizada' && a.chave === 'vitima:' + reg.id) achado = a; });
    var p = achado && achado.participante_id ? est.participantes.get(achado.participante_id) : null;
    return p && p.id !== reg.participante_id ? p : null;
  }

  function abrirCadastroRapido() {
    if (!est.op || est.op.status !== 'ativa' || !window.Cadastro) return;
    window.Cadastro.abrirRapido(est.op, { aoSalvar: function () { carregarFichas(); } });
  }

  function receberVitimasLoc(lista) {
    var mudou = false;
    lista.forEach(function (r) {
      if (!est.op || r.operacao_id !== est.op.id) return;
      if (!est.vitimasLoc.has(r.mensagem_id)) mudou = true;
      est.vitimasLoc.set(r.mensagem_id, r);
    });
    if (!mudou) return;
    mostrarFaixaAlerta();
    if (!$('central').hidden) {
      if (est.centralAba === 'alertas') renderizarAlertas();
      else if (est.centralAba === 'msgs') renderizarFeed();
    }
    if (est.selecionado && !$('ficha').hidden) atualizarFicha();
  }

  // O alerta guarda só o texto neutro; a chave "vitima:<id>" liga ao registro com a condição.
  function registroDoAlerta(a) {
    if (!a || a.tipo !== 'vitima_localizada' || !a.chave) return null;
    var id = a.chave.slice('vitima:'.length);
    var achado = null;
    est.vitimasLoc.forEach(function (r) { if (r.id === id) achado = r; });
    return achado;
  }

  function textoRegistroVitima(r) {
    return 'Condição: ' + CONDICAO_VITIMA[r.condicao] + (r.local_descricao ? ' · local: ' + r.local_descricao : '') +
      (r.observacoes ? ' · ' + r.observacoes : '') + ' · registrado por ' + r.registrado_por_nome +
      ' (' + r.registrado_por_tipo + ') em ' + C.hora(r.registrado_em) +
      (r.lat != null ? ' · ' + C.coord(r.lat) + ', ' + C.coord(r.lng) + ' (' + C.precisao(r.precisao) + ')' : ' · sem localização do GPS');
  }

  function seloCondicaoReg(r) {
    return UI.el('span', { classe: 'selo selo-condicao condicao-' + r.condicao, texto: 'Condição: ' + CONDICAO_VITIMA[r.condicao] });
  }

  function seloCondicao(m) {
    var r = est.vitimasLoc.get(m.id);
    if (r) return seloCondicaoReg(r);
    return UI.el('span', { classe: 'selo selo-condicao', texto: est.semVitimaLoc ? 'Condição indisponível (migração 011)' : 'Carregando condição…' });
  }

  /* ---------- Tempo de permanência em setor -------------------------- */
  async function carregarPermanencias() {
    if (!est.op || est.semPermanencia) return;
    var opId = est.op.id;
    try {
      var r = await C.consultar(C.cliente.from('setor_permanencias').select('*').eq('operacao_id', opId).is('saiu_em', null).limit(1000));
      if (!est.op || est.op.id !== opId) return;
      est.permanencias = new Map();
      receberPermanencias(r || []);
    } catch (e) {
      if (ehTabelaAusente(e)) est.semPermanencia = true;
    }
  }

  function receberPermanencias(lista) {
    lista.forEach(function (r) {
      if (!est.op || r.operacao_id !== est.op.id) return;
      if (r.saiu_em) est.permanencias.delete(r.id);
      else est.permanencias.set(r.id, r);
    });
    if (est.selecionado && !$('ficha').hidden) atualizarFicha();
    if (!$('painel-areas').hidden) renderizarAreas();
  }

  function limitePermanencia() { return est.op && est.op.permanencia_limite_min ? est.op.permanencia_limite_min : 0; }
  function minutosNoSetor(r) { return Math.max(0, Math.floor((C.agora() - C.paraMs(r.entrou_em)) / 60000)); }
  function textoMin(m) { return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60 < 10 ? '0' : '') + (m % 60) + ' min' : ''); }

  // "No setor A1 há 47 min" (pela trilha GPS)
  function textoPermanenciaParticipante(pid) {
    var lim = limitePermanencia(), partes = [], acima = false;
    est.permanencias.forEach(function (r) {
      if (r.participante_id !== pid) return;
      var s = est.setores.get(r.setor_id);
      var m = minutosNoSetor(r);
      if (lim && m >= lim) acima = true;
      partes.push((s ? s.d.nome : 'setor') + ' há ' + textoMin(m));
    });
    if (!partes.length) return null;
    return { texto: 'No setor ' + partes.join(' · ') + (acima ? ' — acima do limite de ' + textoMin(lim) : ''), acima: acima };
  }

  function resumoPermanenciaSetor(setorId) {
    var lim = limitePermanencia(), n = 0, maior = 0;
    est.permanencias.forEach(function (r) {
      if (r.setor_id !== setorId) return;
      var p = est.participantes.get(r.participante_id);
      if (p && (p.dados.removido || p.dados.liberado_em)) return;
      n++;
      maior = Math.max(maior, minutosNoSetor(r));
    });
    if (!n) return null;
    return { texto: n + ' pessoa(s) no setor agora · há até ' + textoMin(maior), acima: Boolean(lim && maior >= lim) };
  }

  // a: linha de "alertas". silencioso: sem som (carga inicial / atualização). deCarga: veio da consulta periódica.
  function receberAlerta(a, silencioso, deCarga) {
    var antigo = est.alertas.get(a.id);
    est.alertas.set(a.id, a);
    if (!antigo && !silencioso && !a.reconhecido_em) {
      if (a.nivel === 'critico') {
        alarme();
        try { if (navigator.vibrate) navigator.vibrate([500, 200, 500, 200, 800]); } catch (e) { /* ignora */ }
      } else if (a.tipo === 'comunicacao_restabelecida') {
        bipeCurto();
        avisoClicavel('📶 ' + a.titulo + '. ' + a.texto, function () { verAlertaNoMapa(a); });
      } else if (a.tipo === 'permanencia_setor') {
        bipeCurto();
        avisoClicavel('⏱ ' + a.titulo + '. Avalie a troca da equipe. Toque para ver no mapa.', function () { verAlertaNoMapa(a); });
      } else {
        bipeCurto();
        UI.aviso('🔔 ' + a.titulo + ': ' + a.texto, 'ok', 10000);
      }
    }
    mostrarFaixaAlerta();
    atualizarContadorAlertas();
    if (!$('central').hidden && est.centralAba === 'alertas') renderizarAlertas();
    if (!deCarga && !antigo && a.missao_id) agendarMissoes();
  }

  // Faixa vermelha fixa: o alerta crítico mais antigo ainda sem "Ciente", com alarme repetido.
  function mostrarFaixaAlerta() {
    var criticos = Array.from(est.alertas.values()).filter(function (a) { return a.nivel === 'critico' && !a.reconhecido_em; })
      .sort(function (a, b) { return a.id - b.id; });
    var a = est.op && est.op.status === 'ativa' ? criticos[0] || null : null;   // encerrada: sem faixa nem alarme
    est.alertaFaixa = a;
    var faixa = $('faixa-alerta');
    if (!a) {
      faixa.hidden = true;
      clearInterval(est.timerAlarmeCritico);
      est.timerAlarmeCritico = null;
      return;
    }
    var reg = registroDoAlerta(a);
    faixa.classList.toggle('faixa-vitima', a.tipo === 'vitima_localizada');
    faixa.classList.toggle('faixa-vitima-obito', Boolean(reg && reg.condicao === 'obito'));
    $('faixa-alerta-titulo').textContent = '⚠ ' + a.titulo + (reg ? ' — ' + CONDICAO_VITIMA[reg.condicao] : '');
    $('faixa-alerta-texto').textContent = reg ? textoRegistroVitima(reg) : a.texto;
    $('faixa-alerta-meta').textContent = 'Alerta às ' + C.hora(a.criado_em, false) + (a.posicao_em ? ' · última posição às ' + C.hora(a.posicao_em, false) : '') +
      (criticos.length > 1 ? ' · mais ' + (criticos.length - 1) + ' alerta(s) crítico(s)' : '');
    $('faixa-alerta-mapa').hidden = a.lat == null && !a.grupo_id;
    // Faixa numa linha; tocar no texto mostra tudo (outro alerta volta a ficar compacto)
    if (est.faixaAlertaId !== a.id) { faixa.classList.remove('aberta'); est.faixaAlertaId = a.id; }
    faixa.hidden = false;
    if (!est.timerAlarmeCritico) est.timerAlarmeCritico = setInterval(function () { if (est.alertaFaixa) alarme(); }, 20000);
  }

  async function reconhecerAlerta(id) {
    try {
      var a = await C.rpc('reconhecer_alerta', { p_alerta: id });
      receberAlerta(a, true, true);
      UI.aviso('Alerta marcado como ciente.', 'ok');
    } catch (e) {
      UI.aviso(e.message, 'erro');
    }
  }

  function verAlertaNoMapa(a) {
    if (!est.mapa) return;
    if (a.grupo_id && est.grupos.has(a.grupo_id)) ligarGrupoFiltro(a.grupo_id, true);
    if (a.lat != null) {
      est.mapa.setView([a.lat, a.lng], Math.max(est.mapa.getZoom(), 16));
      var marca = L.circleMarker([a.lat, a.lng], { radius: 18, color: a.nivel === 'critico' ? '#ef4444' : '#facc15', weight: 3, fill: false, className: 'pulso-alerta', interactive: false }).addTo(est.mapa);
      setTimeout(function () { marca.remove(); }, 8000);
    } else if (a.grupo_id) {
      enquadrarGrupos([a.grupo_id]);
    }
    if (telaPequena()) fecharCentral();
  }

  function atualizarContadorAlertas() {
    var n = 0;
    est.alertas.forEach(function (a) { if (!a.reconhecido_em) n++; });
    var c = $('qtd-alertas');
    if (!c) return;
    c.textContent = String(n);
    c.hidden = !n;
  }

  function renderizarAlertas() {
    var ul = $('lista-alertas');
    var lista = Array.from(est.alertas.values()).sort(function (a, b) { return b.id - a.id; });
    $('alertas-vazio').hidden = lista.length > 0;
    ul.innerHTML = '';
    lista.forEach(function (a) {
      var reg = registroDoAlerta(a);
      ul.appendChild(UI.el('li', { classe: 'item-alerta alerta-' + a.nivel + (a.tipo === 'vitima_localizada' ? ' alerta-vitima' : '') + (a.reconhecido_em ? ' reconhecido' : '') }, [
        UI.el('div', { classe: 'item-alerta-cabeca' }, [
          UI.el('strong', { texto: a.titulo }),
          UI.el('small', { classe: 'muted', texto: C.hora(a.criado_em) }),
        ]),
        reg ? seloCondicaoReg(reg) : null,
        UI.el('p', { texto: reg ? textoRegistroVitima(reg) : a.texto }),
        UI.el('small', { classe: 'muted', texto: (a.posicao_em ? 'Pela trilha GPS: ' + C.hora(a.posicao_em) + '. ' : '') +
          (a.reconhecido_em ? 'Ciente: ' + (a.reconhecido_por_nome || '') + ' às ' + C.hora(a.reconhecido_em, false) + '.' : '') }),
        UI.el('div', { classe: 'acoes-linha' }, [
          a.lat != null || a.grupo_id ? UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver no mapa', onclick: function () { verAlertaNoMapa(a); } }) : null,
          !a.reconhecido_em && est.op.status === 'ativa' ? UI.el('button', { classe: 'btn btn-pequeno btn-escuro', type: 'button', texto: 'Ciente', onclick: function () { reconhecerAlerta(a.id); } }) : null,
        ]),
      ]));
    });
  }

  /* ---------- Controle de tempo dos deslocamentos (migração 032) ---------- */
  // Horário combinado para o grupo iniciar e para voltar, com tolerância, e o tempo sem
  // contato que conta como falha de comunicação. Os alertas são gerados pelo servidor.
  var PRAZOS_PADRAO = { tolerancia_min: 10, sem_sinal_min: 10 };

  function doisDigitos(n) { return (n < 10 ? '0' : '') + n; }
  function isoParaHora(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return doisDigitos(d.getHours()) + ':' + doisDigitos(d.getMinutes());
  }
  // "HH:MM" digitado → data. Uma hora que já passou há mais de 6 h é de amanhã;
  // depoisDe (ms): o retorno fica sempre depois do início.
  function horaParaData(hhmm, depoisDe) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
    var d = new Date();
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() < Date.now() - 6 * 3600e3) d.setDate(d.getDate() + 1);
    if (depoisDe != null && d.getTime() <= depoisDe) d.setDate(d.getDate() + 1);
    return d;
  }

  // Horários combinados de um deslocamento: sair até, estar de volta até, e os alertas.
  // m: a missão (para editar) ou nada (novo deslocamento). Usado no envio ao grupo e em ⏱ Horários.
  function camposPrazos(m) {
    m = m || {};
    var ini = UI.el('input', { classe: 'campo', id: 'prazo-inicio', type: 'time', value: isoParaHora(m.inicio_combinado_em) });
    var ret = UI.el('input', { classe: 'campo', id: 'prazo-retorno', type: 'time', value: isoParaHora(m.retorno_combinado_em) });
    var tol = UI.el('input', { classe: 'campo', id: 'prazo-tolerancia', type: 'number', min: '0', max: '240', step: '1', inputmode: 'numeric',
      value: String(m.tolerancia_min != null ? m.tolerancia_min : PRAZOS_PADRAO.tolerancia_min) });
    var sem = UI.el('input', { classe: 'campo', id: 'prazo-sem-sinal', type: 'number', min: '3', max: '240', step: '1', inputmode: 'numeric',
      value: String(m.sem_sinal_min != null ? m.sem_sinal_min : PRAZOS_PADRAO.sem_sinal_min) });
    var comb = UI.el('textarea', { classe: 'campo', id: 'prazo-combinado', maxlength: '500', rows: '2',
      placeholder: 'Ex.: rádio a cada 30 min no canal 3; voltar pela estrada principal' });
    comb.value = m.combinado_texto || '';
    function atalho(campo, rotulo, min) {
      return UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: rotulo, onclick: function () { campo.value = isoParaHora(new Date(Date.now() + min * 60000).toISOString()); } });
    }
    var personalizado = (m.tolerancia_min != null && m.tolerancia_min !== PRAZOS_PADRAO.tolerancia_min) ||
      (m.sem_sinal_min != null && m.sem_sinal_min !== PRAZOS_PADRAO.sem_sinal_min) || Boolean(m.combinado_texto);
    var el = UI.el('div', { classe: 'prazos-form' }, [
      UI.el('div', { classe: 'grupo-duplo' }, [
        UI.el('div', { classe: 'grupo' }, [
          UI.el('label', { classe: 'rotulo', for: 'prazo-inicio', texto: 'Sair até' }), ini,
          UI.el('span', { classe: 'atalhos-prazo' }, [atalho(ini, 'agora', 0), atalho(ini, '+15 min', 15), atalho(ini, '+30 min', 30)]),
        ]),
        UI.el('div', { classe: 'grupo' }, [
          UI.el('label', { classe: 'rotulo', for: 'prazo-retorno', texto: 'Estar de volta até' }), ret,
          UI.el('span', { classe: 'atalhos-prazo' }, [atalho(ret, '+1 h', 60), atalho(ret, '+2 h', 120), atalho(ret, '+4 h', 240)]),
        ]),
      ]),
      UI.el('details', { classe: 'grupo detalhes-prazos', open: personalizado ? true : null }, [
        UI.el('summary', null, ['Alertas e combinados (padrão: 10 min)', UI.dica('Atraso: o horário passou e a condição não foi cumprida, além da tolerância. Falta de contato: alguém ficou sem notícia por esse tempo. Sem internet, o celular guarda as posições e envia depois.')]),
        UI.el('div', { classe: 'grupo-duplo' }, [
          UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'prazo-tolerancia', texto: 'Avisar atraso depois de (min)' }), tol]),
          UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'prazo-sem-sinal', texto: 'Avisar falta de contato depois de (min sem sinal)' }), sem]),
        ]),
        UI.el('div', { classe: 'grupo' }, [UI.el('label', { classe: 'rotulo', for: 'prazo-combinado', texto: 'O que foi combinado com o grupo (opcional)' }), comb]),
      ]),
    ]);
    // Lê e confere. Devolve os dados para definir_prazos_missao ou lança Error com a mensagem.
    function ler() {
      var dIni = null, dRet = null;
      if (ini.value) {
        dIni = m.inicio_combinado_em && ini.value === isoParaHora(m.inicio_combinado_em) ? new Date(m.inicio_combinado_em) : horaParaData(ini.value);
        if (!dIni) throw new Error('Horário de saída inválido.');
      }
      if (ret.value) {
        var manteve = m.retorno_combinado_em && ret.value === isoParaHora(m.retorno_combinado_em);
        dRet = manteve ? new Date(m.retorno_combinado_em) : horaParaData(ret.value, dIni ? dIni.getTime() : null);
        if (!dRet) throw new Error('Horário de volta inválido.');
        if (!manteve && dRet.getTime() < Date.now()) throw new Error('O horário de volta já passou. Informe um horário futuro.');
      }
      if (dIni && dRet && dRet.getTime() <= dIni.getTime()) throw new Error('A volta precisa ser depois da saída.');
      var t = Number(tol.value), ss = Number(sem.value);
      if (!(tol.value !== '' && Number.isInteger(t) && t >= 0 && t <= 240)) throw new Error('Atraso: informe de 0 a 240 minutos.');
      if (!(sem.value !== '' && Number.isInteger(ss) && ss >= 3 && ss <= 240)) throw new Error('Falta de contato: informe de 3 a 240 minutos.');
      return {
        inicio_combinado_em: dIni ? dIni.toISOString() : '', retorno_combinado_em: dRet ? dRet.toISOString() : '',
        tolerancia_min: t, sem_sinal_min: ss, combinado_texto: comb.value.replace(/\s+/g, ' ').trim(),
      };
    }
    function vazio(x) {
      return !x.inicio_combinado_em && !x.retorno_combinado_em && !x.combinado_texto &&
        x.tolerancia_min === PRAZOS_PADRAO.tolerancia_min && x.sem_sinal_min === PRAZOS_PADRAO.sem_sinal_min;
    }
    return { el: el, ler: ler, vazio: vazio };
  }

  function erroPrazos(e) {
    return e.codigo === 'funcao_ausente' ? 'O banco ainda não tem o controle de tempo (execute a migração 032 no Supabase).' : e.message;
  }

  // Situação de um horário combinado: { texto, classe } (classe: ok | alerta | atrasado)
  function situacaoPrazo(alvoIso, tolMin, cumpridoIso) {
    var alvo = C.paraMs(alvoIso), agora = Date.now();
    if (cumpridoIso) {
      var atraso = Math.round((C.paraMs(cumpridoIso) - alvo) / 60000);
      return { texto: '✔ às ' + C.hora(cumpridoIso, false) + (atraso > tolMin ? ' (' + textoMin(atraso) + ' depois do combinado)' : ''), classe: atraso > tolMin ? 'alerta' : 'ok' };
    }
    var falta = Math.round((alvo - agora) / 60000);
    if (falta >= 0) return { texto: 'faltam ' + textoMin(falta), classe: falta <= 10 ? 'alerta' : 'ok' };
    if (-falta <= tolMin) return { texto: 'na tolerância (' + textoMin(-falta) + ' após o horário)', classe: 'alerta' };
    return { texto: '⚠ ATRASADO há ' + textoMin(-falta - tolMin) + ' (além da tolerância)', classe: 'atrasado' };
  }

  // Quadro dos horários combinados do deslocamento: sair até, voltar até e o que já aconteceu
  function blocoTempoMissao(m, membros) {
    if (m.inicio_combinado_em === undefined) return null;   // banco sem a migração 032
    var tol = m.tolerancia_min != null ? m.tolerancia_min : PRAZOS_PADRAO.tolerancia_min;
    var sem = m.sem_sinal_min != null ? m.sem_sinal_min : PRAZOS_PADRAO.sem_sinal_min;
    var linhas = [];
    if (m.inicio_combinado_em) {
      var inicios = membros.map(function (y) { return C.paraMs(y.x.iniciou_em); }).filter(Boolean);
      var primeiro = inicios.length ? new Date(Math.min.apply(null, inicios)).toISOString() : (m.iniciada_em || null);
      var si = situacaoPrazo(m.inicio_combinado_em, tol, primeiro);
      linhas.push(UI.el('li', { classe: 'prazo-' + si.classe }, [UI.el('span', { texto: 'Sair até ' + C.hora(m.inicio_combinado_em, false) }), UI.el('small', { texto: si.texto })]));
    }
    if (m.retorno_combinado_em) {
      var concluido = m.status === 'na_base' || m.status === 'encerrada' ? (m.chegou_base_em || m.encerrada_em) : null;
      var sr = situacaoPrazo(m.retorno_combinado_em, tol, concluido);
      linhas.push(UI.el('li', { classe: 'prazo-' + sr.classe }, [UI.el('span', { texto: 'Estar de volta até ' + C.hora(m.retorno_combinado_em, false) }), UI.el('small', { texto: sr.texto })]));
    }
    return UI.el('div', { classe: 'painel-prazos' }, [
      UI.el('div', { classe: 'painel-prazos-titulo', texto: 'Horários combinados' }),
      linhas.length ? UI.el('ul', { classe: 'prazos-missao' }, linhas)
        : UI.el('p', { classe: 'muted', texto: 'Nenhum horário combinado (sem aviso de atraso).' }),
      UI.el('p', { classe: 'muted regra-prazos', texto: 'Avisa atraso depois de ' + tol + ' min do horário · falta de contato depois de ' + sem + ' min sem sinal' +
        (m.prazos_definidos_por_nome ? ' · definido por ' + m.prazos_definidos_por_nome + ' às ' + C.hora(m.prazos_definidos_em, false) : '') }),
      m.combinado_texto ? UI.el('p', { classe: 'combinado-missao', texto: 'Combinado: ' + m.combinado_texto }) : null,
    ]);
  }

  // Último contato de um membro com o servidor (GPS ou sinal de vida), para a tabela do deslocamento
  function contatoMembro(m, y) {
    var d = y.p && y.p.dados;
    if (!d || !d.ultimo_contato_em) return { texto: '—', classe: '' };
    var min = Math.floor((Date.now() - C.paraMs(d.ultimo_contato_em)) / 60000);
    var lim = m.sem_sinal_min != null ? m.sem_sinal_min : PRAZOS_PADRAO.sem_sinal_min;
    var ativa = m.status !== 'encerrada' && m.status !== 'na_base' && !y.x.chegou_base_em;
    if (ativa && min >= lim) return { texto: '📵 há ' + textoMin(min), classe: 'atrasado', titulo: 'Sem contato desde ' + C.hora(d.ultimo_contato_em) + ': pode estar sem internet. O celular guarda as posições e envia quando o sinal voltar.' };
    return { texto: min < 1 ? 'agora' : 'há ' + textoMin(min), classe: '', titulo: 'Último contato: ' + C.hora(d.ultimo_contato_em) };
  }

  function abrirPrazosMissao(m) {
    var campos = camposPrazos(m);
    var erro = UI.el('p', { classe: 'erro-form', role: 'alert', hidden: true });
    var btn = UI.el('button', { classe: 'btn btn-escuro', type: 'submit', id: 'prazos-salvar', texto: 'Salvar horários' });
    var form = UI.el('form', { novalidate: true, classe: 'form-padrao' }, [
      UI.el('h2', { id: 'modal-titulo', texto: 'Horários' }),
      UI.el('p', { classe: 'meta-area', texto: m.grupo_nome + ' → ' + m.nome + (m.base_nome ? ' · base: ' + m.base_nome : ' · sem base') }),
      campos.el, erro,
      UI.rodape([UI.el('button', { classe: 'btn', type: 'button', texto: 'Cancelar', onclick: function () { fechar(); } }), btn]),
    ]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      erro.hidden = true;
      var dados;
      try { dados = campos.ler(); } catch (e) { erro.textContent = e.message; erro.hidden = false; return; }
      btn.disabled = true;
      try {
        var r = await C.rpc('definir_prazos_missao', { p_missao: m.id, p_dados: dados });
        if (r && r.id) est.missoes.set(r.id, r);
        fechar(true);
        UI.aviso('Horários de ' + m.grupo_nome + ' salvos e registrados no diário.', 'ok');
        if (est.renderMissoesAberto) est.renderMissoesAberto();
        agendarMissoes();
      } catch (e) {
        erro.textContent = 'Não foi possível salvar: ' + erroPrazos(e);
        erro.hidden = false;
        btn.disabled = false;
      }
    });
    var fechar = UI.abrirModal(form, { empilhar: true });
  }

  // Quem envia e como foi: uma linha abaixo do título do deslocamento
  function resumoEnvio(m) {
    var quem = m.publico === 'responsavel' ? 'só o responsável recebeu' : 'todos receberam';
    var base = m.base_nome ? 'base ' + m.base_nome + ' (chegada a até ' + Math.round(m.raio_base_m) + ' m)' : 'sem base (sem controle de retorno)';
    return 'Enviado por ' + m.enviado_por_nome + ' às ' + C.hora(m.enviada_em, false) + ' · ' + quem + ' · ' + base;
  }

  // Etapas do deslocamento, em ordem. A primeira sem horário é a que está acontecendo agora.
  function linhaTempoMissao(m) {
    var etapas = [
      ['Enviado', m.enviada_em],
      ['Saiu', m.iniciada_em],
      [m.setor_nome ? 'No setor' : 'No destino', m.chegou_setor_em],
      ['Busca encerrada', m.busca_finalizada_em],
    ];
    if (m.base_lat != null) etapas.push(['Todos na base', m.chegou_base_em]);
    if (m.encerrada_em) etapas.push(['Encerrado', m.encerrada_em]);
    var atual = etapas.findIndex(function (e) { return !e[1]; });
    return UI.el('ol', { classe: 'etapas-missao', 'aria-label': 'Etapas do deslocamento' }, etapas.map(function (e, i) {
      var classe = e[1] ? 'feita' : (i === atual ? 'atual' : 'pendente');
      return UI.el('li', { classe: classe }, [UI.el('span', { texto: e[0] }), UI.el('small', { texto: e[1] ? C.hora(e[1], false) : (i === atual ? 'agora' : '—') })]);
    }));
  }

  // Situação de um membro no deslocamento (uma pílula na lista)
  function situacaoMembro(m, y) {
    if (y.p && y.p.dados.removido) return { texto: 'fora da operação', classe: '' };
    if (y.x.chegou_base_em) return { texto: '✔ na base às ' + C.hora(y.x.chegou_base_em, false), classe: 'ok' };
    if (m.status === 'retorno_atrasado') return { texto: 'ainda não chegou à base', classe: 'atrasado' };
    if (y.x.chegou_setor_em) return { texto: (m.setor_nome ? 'no setor' : 'no destino') + ' às ' + C.hora(y.x.chegou_setor_em, false), classe: 'ok' };
    if (y.x.iniciou_em) return { texto: 'em deslocamento desde ' + C.hora(y.x.iniciou_em, false), classe: '' };
    return { texto: 'ainda não saiu', classe: m.status === 'enviada' ? '' : 'alerta' };
  }

  // Lista de membros: quem está onde e a última notícia de cada um
  function listaMembrosMissao(m, membros) {
    if (!membros.length) return UI.el('p', { classe: 'muted', texto: 'Nenhum membro neste deslocamento.' });
    return UI.el('ul', { classe: 'membros-lista', 'aria-label': 'Membros do deslocamento' }, membros.map(function (y) {
      var st = situacaoMembro(m, y);
      var c = contatoMembro(m, y);
      return UI.el('li', null, [
        UI.el('span', { classe: 'membro-nome', texto: y.p ? nomeExibido(y.p) : 'participante' }),
        UI.el('small', { classe: 'muted', texto: y.x.recebe_destino ? 'recebe o destino' : 'só acompanhado' }),
        UI.el('span', { classe: 'pilula-estado ' + st.classe, texto: st.texto }),
        c.texto === '—' ? null : UI.el('span', { classe: 'pilula-estado ' + c.classe, title: c.titulo || null, texto: 'contato: ' + c.texto }),
      ]);
    }));
  }

  // Ações do cartão: a principal primeiro; encerrar fica separado, à direita
  function acoesMissao(m, ativa, fecharModal) {
    var botoes = [];
    if (ativa && !m.busca_finalizada_em) botoes.push(UI.el('button', { classe: 'btn btn-pequeno btn-ok', type: 'button', texto: 'Finalizar busca',
      title: 'O grupo terminou a busca no setor: começa a contar o tempo para voltar à base', onclick: function () { finalizarBuscaPainel(m); } }));
    if (ativa && m.busca_finalizada_em && m.base_lat != null) botoes.push(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Mais 15 min para voltar', onclick: function () { prorrogarRetorno(m); } }));
    if (ativa && m.inicio_combinado_em !== undefined) botoes.push(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: '⏱ Horários', title: 'Hora de sair, hora de voltar e alertas', onclick: function () { abrirPrazosMissao(m); } }));
    botoes.push(UI.el('button', { classe: 'btn btn-pequeno', type: 'button', texto: 'Ver no mapa', onclick: function () { fecharModal(); verMissaoNoMapa(m); } }));
    if (ativa) botoes.push(UI.el('button', { classe: 'btn btn-pequeno btn-perigo empurrar', type: 'button', texto: 'Encerrar', onclick: function () { encerrarMissaoPainel(m); } }));
    return UI.el('div', { classe: 'acoes-missao' }, botoes);
  }

  // Ferramentas → Deslocamentos de grupos: um cartão por deslocamento
  function abrirMissoes() {
    if (!est.op) return;
    var corpo = UI.el('div', { classe: 'corpo-missoes' });
    function render() {
      corpo.innerHTML = '';
      if (est.semMissoes) {
        corpo.appendChild(UI.el('p', { classe: 'nota', texto: 'Os deslocamentos de grupos ainda não estão disponíveis no servidor: execute a migração 010 no Supabase.' }));
        return;
      }
      var lista = Array.from(est.missoes.values()).sort(function (a, b) {
        var aa = a.status === 'encerrada' || a.status === 'na_base' ? 1 : 0, bb = b.status === 'encerrada' || b.status === 'na_base' ? 1 : 0;
        return aa - bb || C.paraMs(b.enviada_em) - C.paraMs(a.enviada_em);
      });
      if (!lista.length) {
        corpo.appendChild(UI.el('p', { classe: 'muted', texto: 'Nenhum deslocamento ainda. Para criar: Enviar destino → Grupo.' }));
        return;
      }
      lista.forEach(function (m) {
        var st = STATUS_MISSAO[m.status] || STATUS_MISSAO.encerrada;
        var ativa = m.status !== 'encerrada' && m.status !== 'na_base' && est.op.status === 'ativa';
        var membros = (est.missaoMembros.get(m.id) || []).map(function (x) { return { x: x, p: est.participantes.get(x.participante_id) }; })
          .sort(function (a, b) { return (a.p ? a.p.dados.nome : '').localeCompare(b.p ? b.p.dados.nome : '', 'pt-BR'); });
        corpo.appendChild(UI.el('article', { classe: 'cartao-missao status-' + m.status }, [
          UI.el('header', { classe: 'cartao-missao-topo' }, [
            UI.el('div', { classe: 'cartao-missao-titulo' }, [
              UI.el('strong', { texto: m.grupo_nome + ' → ' + m.nome }),
              UI.el('small', { classe: 'muted', texto: resumoEnvio(m) }),
            ]),
            UI.el('span', { classe: 'selo ' + st.selo, texto: st.rotulo }),
          ]),
          linhaTempoMissao(m),
          blocoTempoMissao(m, membros),
          listaMembrosMissao(m, membros),
          acoesMissao(m, ativa, function () { fechar(); }),
        ]));
      });
    }
    render();
    est.renderMissoesAberto = render;
    var fechar = UI.abrirModal(UI.el('div', { classe: 'modal-missoes' }, [
      UI.el('h2', { id: 'modal-titulo', classe: 'titulo-com-dica', texto: 'Deslocamentos de grupos' }, [UI.dica('Cada cartão é um deslocamento: horários combinados, onde está cada pessoa e o que falta. ' +
        'Os alertas de atraso e de falta de contato são verificados pelo servidor, mesmo sem internet.')]),
      corpo,
      UI.rodape([UI.el('button', { classe: 'btn btn-escuro', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })]),
    ]), { aoFechar: function () { if (est.renderMissoesAberto === render) est.renderMissoesAberto = null; } });
  }

  function verMissaoNoMapa(m) {
    if (!est.mapa) return;
    if (m.grupo_id && est.grupos.has(m.grupo_id)) ligarGrupoFiltro(m.grupo_id, true);
    var pts = [[m.lat, m.lng]];
    if (m.base_lat != null) pts.push([m.base_lat, m.base_lng]);
    (est.missaoMembros.get(m.id) || []).forEach(function (x) {
      var p = est.participantes.get(x.participante_id);
      var pos = p && posicaoAtual(p);
      if (pos) pts.push([pos.lat, pos.lng]);
    });
    if (m.setor_id && est.setores.has(m.setor_id)) verticesSetor(est.setores.get(m.setor_id).d).forEach(function (v) { pts.push(v); });
    est.mapa.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 17 });
  }

  async function finalizarBuscaPainel(m) {
    var r = await UI.confirmar({
      titulo: 'Finalizar a busca de ' + m.grupo_nome + ' em ' + m.nome + '?',
      texto: m.base_lat != null
        ? 'Todos os acompanhados recebem o destino "Volte para a base" e começa a contar o prazo de retorno (' + m.prazo_retorno_min + ' min). O setor NÃO é marcado como concluído automaticamente.'
        : 'Sem base definida: a navegação do grupo é encerrada e não há controle de retorno.',
      ok: 'Finalizar busca',
    });
    if (!r) return;
    try {
      await C.rpc('finalizar_busca', { p_missao: m.id });
      UI.aviso('Busca finalizada. ' + (m.base_lat != null ? 'O grupo está voltando à base.' : ''), 'ok');
      agendarMissoes();
      agendarAreas();
    } catch (e) { UI.aviso(e.message, 'erro'); }
  }

  async function prorrogarRetorno(m) {
    try {
      await C.rpc('prorrogar_retorno', { p_missao: m.id, p_min: 15 });
      UI.aviso('Prazo de retorno prorrogado em 15 min.', 'ok');
      agendarMissoes();
    } catch (e) { UI.aviso(e.message, 'erro'); }
  }

  async function encerrarMissaoPainel(m) {
    var r = await UI.confirmar({
      titulo: 'Encerrar o deslocamento de ' + m.grupo_nome + '?',
      texto: 'A navegação do grupo é encerrada e não há mais alertas automáticos deste deslocamento (inclusive de retorno).',
      ok: 'Encerrar deslocamento',
      perigo: true,
    });
    if (!r) return;
    try {
      await C.rpc('encerrar_missao', { p_missao: m.id });
      UI.aviso('Deslocamento encerrado.', 'ok');
      agendarMissoes();
      agendarAreas();
    } catch (e) { UI.aviso(e.message, 'erro'); }
  }

  /* ------------------------------------------------------------------ */
  /* Interface para as ferramentas de mapa (ferramentas.js)               */
  /* ------------------------------------------------------------------ */
  window.Painel = {
    mapa: function () { return est.mapa; },
    mapa3d: function () { return est.visao3d ? est.visao3d.mapa : null; },
    controleGrupos: function () { return est.controleGrupos; },
    fecharMenu: function () { fecharMenu(false); },
    compactarAcoes: compactarAcoes,
    op: function () { return est.op; },
    usuario: function () { return est.usuario; },
    trilhasManuais: function () { return Array.from(est.trilhasManuais.values()).map(function (t) { return t.d; }); },
    emDesenho: function () { return Boolean(est.desenho); },
    // Linha pronta (ex.: de arquivo importado) enviada como trajeto a pessoas ou a um grupo
    enviarTrajeto: function (pts, nome) {
      if (!podeAlterar()) { UI.aviso('Operação encerrada: só leitura.', 'erro'); return; }
      var fim = pts[pts.length - 1];
      abrirEnviarDestino({ nome: String(nome || 'Trajeto').slice(0, 80), lat: fim[0], lng: fim[1], trajeto: pts });
    },
    // Linha de arquivo importado → trilha da operação (formulário com nome, cor, meio e situação já preenchidos)
    registrarTrilha: function (extra) {
      if (!podeAlterar()) { UI.aviso('Operação encerrada: só leitura.', 'erro'); return; }
      if (est.semTrilhasManuais) { UI.aviso(C.traduzirErro({ message: 'funcao_ausente' }), 'erro', 9000); return; }
      abrirFormTrilha(null, null, extra);
    },
    admin: function () { return Boolean(est.responsavel && est.responsavel.admin); },
    meuNome: function () { return (est.responsavel && est.responsavel.nome) || ''; },
    selecionado: function () { return est.selecionado; },
    participantes: function () { return Array.from(est.participantes.values()); },
    participante: function (id) { return est.participantes.get(id) || null; },
    nome: function (p) { return nomeExibido(p); },
    grupoNome: function (p) { var g = grupoDoParticipante(p); return g ? g.nome : null; },
    trechosApagados: function (p) { var iv = intervalosDe(p); return iv ? iv.length : 0; },
    focar: focarPessoa,
    mensagemVarios: abrirMensagemVarios,
    filtrarMapa: abrirFiltroMapa,
    recarregarAreas: function () { return carregarAreas(); },
    abrirPessoa: function (id) { selecionar(id); },
    tipo: function (p) { return tipoDe(p.dados); },
    trilha: function (p) { return trilhaDePontos(pontosDoDia(p), true, intervalosDe(p)); },
    filtroDia: function () { return est.filtroDia ? Object.assign({}, est.filtroDia) : null; },
    posicao: function (p) { return posicaoAtual(p); },
    pontosInteresse: function () { return Array.from(est.pontosInt.values()).map(function (x) { return x.d; }); },
    setores: function () { return Array.from(est.setores.values()).map(function (x) { return x.d; }); },
    areaSetorM2: areaSetorM2,
    grupos: function () { return Array.from(est.grupos.values()); },
    podeAlterar: podeAlterar,
    missoes: function () { return Array.from(est.missoes.values()); },
    camadaProbabilidade: camadaProbabilidade,
    agruparMarcadores: agruparMarcadores,
    desagruparMarcadores: desagruparMarcadores,
    categorias: CAT_PONTO,
    categoriaDoPonto: catDoPonto,   // { rotulo, letra, cor? } — fixa ou tipo criado pelos usuários
    raioAlertaPadrao: RAIO_ALERTA_PADRAO,
    formatoCoord: function () { return est.prefsMapa.coord || 'dec'; },
    minhaPosicao: function () { return obterMinhaPosicao(); },
    altitudeEm: altitudeEm,
    alarme: function () { alarme(); },
    iniciarDesenho: iniciarDesenhoExterno,
    marcarPonto: function (lat, lng, extra) { abrirFormPontoInt(Object.assign({ lat: lat, lng: lng }, extra || {})); },
    registrarVitima: function (lat, lng) { abrirRegistroVitima({ lat: lat, lng: lng, onde: 'mapa' }); },
    // Celular: fecha a lista (gaveta) para a janela do ponto caber; devolve a altura que ainda cobre o mapa (0).
    liberarMapa: function () {
      if (!gaveta.ativa) return 0;
      if (gaveta.estado !== 'fechada') definirGaveta('fechada', false);
      return 0;
    },
    // menu do toque longo / botão direito: setor com centro no ponto, ou área começando nele
    setorRaioEm: function (lat, lng) { iniciarDesenho('raio'); if (est.desenho) aoClicarNoMapa({ latlng: { lat: lat, lng: lng } }); },
    setorDesenhoDesde: function (lat, lng) { iniciarDesenho('poligono'); if (est.desenho) aoClicarNoMapa({ latlng: { lat: lat, lng: lng } }); },
    enviarDestino: function (lat, lng, nome) { abrirEnviarDestino({ nome: nome || 'Ponto marcado no mapa', lat: lat, lng: lng }); },
    criarSetor: function (pontos, nome) { abrirFormSetor(Object.assign({ forma: 'poligono', pontos: pontos }, nome ? { nome: nome.slice(0, 60) } : {})); },
    enviarAreasComoSetores: function (areas, opcoes) { return enviarAreasComoSetores(areas, opcoes); },
    marcarImportadosConcluidos: function (ids) { return marcarImportadosConcluidos(ids); },
    resumoOperacao: function () { return resumoOperacao(); },
    fadiga: function () { return resumoFadiga(); },
    zonasNoServidor: function () { return Boolean(est.zonasNoServidor); },
    marcarPontoConcluidoId: function (id) { return C.rpc('marcar_ponto_concluido', { p_operacao: est.op.id, p_id: id, p_concluido: true }).then(function (r) { aplicarPontos([r]); return r; }); },
    enviarTrilhaImportada: function (dados) { return enviarTrilhaImportada(dados); },
    criarSetorUlv: function (v, local) { return criarSetorUlv(v, local); },
    // Quem pode receber o vínculo de uma trilha importada: [{ grupo, itens: [{ valor: 'p:<id>' | 'g:<id>', texto }] }]
    opcoesVinculoTrilha: function () {
      var vivos = Array.from(est.participantes.values()).filter(function (p) { return !p.dados.removido && !p.dados.liberado_em; })
        .sort(function (x, y) { return x.dados.nome.localeCompare(y.dados.nome, 'pt-BR'); });
      var rot = function (p) { return nomeExibido(p) + ' (' + TIPOS[tipoDe(p.dados)].rotulo.toLowerCase() + ')'; };
      var usados = new Set(), saida = [];
      Array.from(est.grupos.values()).sort(function (x, y) { return x.nome.localeCompare(y.nome, 'pt-BR'); }).forEach(function (g) {
        var membros = est.membros.get(g.id) || new Map();
        var itens = [{ valor: 'g:' + g.id, texto: 'Grupo inteiro (sem pessoa específica)' }];
        vivos.forEach(function (p) { if (membros.has(p.id)) { itens.push({ valor: 'p:' + p.id, texto: rot(p) }); usados.add(p.id); } });
        saida.push({ grupo: g.nome, itens: itens });
      });
      var soltos = vivos.filter(function (p) { return !usados.has(p.id); });
      if (soltos.length) saida.push({ grupo: 'Sem grupo', itens: soltos.map(function (p) { return { valor: 'p:' + p.id, texto: rot(p) }; }) });
      return saida;
    },
    salvarPonto: function (dados) { return C.rpc('salvar_ponto', { p_operacao: est.op.id, p_id: null, p_dados: dados }).then(function (r) { aplicarPontos([r]); return r; }); },
    blocoCoordenadas: blocoCoordenadas,
    copiar: copiarTexto,
    fecharMenu: function () { fecharMenu(false); },
    // Relatos de campo recentes (pistas, vestígios, objetos, obstáculos), sem o nome de quem enviou: contexto da sugestão de POA por IA
    relatos: function () {
      return Array.from(est.mensagens.values()).filter(function (m) { return m.direcao === 'entrada' && m.categoria && m.categoria !== 'MENSAGEM' && m.categoria !== 'AJUDA' && m.categoria !== 'VITIMA' && m.texto; })
        .sort(function (a, b) { return C.paraMs(b.criada_em) - C.paraMs(a.criada_em); }).slice(0, 15)
        .map(function (m) { return { texto: m.texto, quando: new Date(C.paraMs(m.criada_em)).toISOString(), categoria: (CATEGORIAS[m.categoria] || CATEGORIAS.OUTRO).rotulo, lat: m.lat, lng: m.lng }; });
    },
    irPara: function (lat, lng) { if (est.mapa && lat != null && lng != null) est.mapa.setView([lat, lng], Math.max(est.mapa.getZoom(), 17)); },
    recarregarGrupos: function () { return carregarGrupos().then(function () { if (est.renderGruposAberto) est.renderGruposAberto(); }); },
    abrirCentral: function (aba) { abrirCentral(aba); },
    // link do participante.html da operação (com o código de um convite por e-mail, quando houver)
    linkCivil: function (codigo) { return est.op ? linkPara(est.op.token_civil) + (codigo ? '&c=' + codigo : '') : ''; },
    // link de cada categoria de convite: civil e bombeiro (com o código do convite) ou o painel da operação (responsável)
    linkConvite: function (tipo, codigo) {
      if (!est.op) return '';
      if (tipo === 'responsavel') { var u = new URL('comando.html', location.href); u.search = ''; u.hash = 'op=' + est.op.id; return u.href; }
      return linkPara(tipo === 'militar' ? est.op.token_militar : est.op.token_civil) + (codigo ? '&c=' + codigo : '');
    },
    atualizarCentral: function () { if (est.op) agendarCentral(); },
    abrirRelato: function (id) { abrirRelato(id); },
    mensagens: function () { return Array.from(est.mensagens.values()); },
    // Modo SCI (js/sci-modo.js): lê o que o painel já tem carregado e abre as telas do app pelo mesmo caminho
    vitimasLocalizadas: function () { return Array.from(est.vitimasLoc.values()); },
    fichas: function () { return Array.from(est.fichas.values()); },
    alertasAtivos: function () { return Array.from(est.alertas.values()).filter(function (a) { return !a.reconhecido_em; }); },
    estadoParticipante: function (p) { return estadoDe(p); },
    membros: function (gid) { var m = est.membros.get(gid); return m ? Array.from(m.values()) : []; },
    abrirRegistroVitima: function (pre) { abrirRegistroVitima(pre || {}); },
    abrirFicha: function (id) { if (window.Cadastro && est.op) window.Cadastro.abrirFichaPorId(est.op, id, { editavel: podeAlterar(), limparArquivos: limparArquivosPendentes, aoMudar: carregarFichas }); },
    cadastroRapido: function () { if (window.Cadastro && est.op) window.Cadastro.abrirRapido(est.op, { aoSalvar: function () { carregarFichas(); } }); },
    abrirGrupos: function (gid) { if (gid) abrirMembrosGrupo(gid); else abrirGrupos(); },
    abrirMissoes: function () { abrirMissoes(); },
    // Designar parte de uma equipe (SCI › Recursos): os escolhidos saem do grupo e formam uma subequipe (novo grupo, mesma cor),
    // que recebe o destino; a de origem fica com o resto. Nada é apagado; "juntar" devolve as pessoas ao grupo de origem.
    escolherDestino: function (participantes, grupoId) { escolherDestino(participantes || [], grupoId || null); },
    dividirEquipe: async function (gid, pids, nome) {
      var g = est.grupos.get(gid);
      if (!g || !pids || !pids.length) throw new Error('Escolha quem vai.');
      var dados = { nome: String(nome || '').replace(/\s+/g, ' ').trim().slice(0, 60) || (g.nome + ' 2'), cor: g.cor || '#2563eb', permite_militar: Boolean(g.permite_militar) };
      if (g.icone) dados.icone = g.icone;
      var novo = await C.rpc('salvar_grupo', { p_operacao: est.op.id, p_id: null, p_dados: dados });
      est.grupos.set(novo.id, novo);
      var origem = est.membros.get(gid) || new Map();
      for (var i = 0; i < pids.length; i++) {
        var antes = origem.get(pids[i]);
        var m = await C.rpc('definir_membro', { p_grupo: novo.id, p_participante: pids[i], p_papel: antes && antes.papel === 'responsavel' ? 'responsavel' : 'membro' });
        if (!est.membros.has(novo.id)) est.membros.set(novo.id, new Map());
        est.membros.get(novo.id).set(pids[i], m);
        await C.rpc('remover_membro', { p_grupo: gid, p_participante: pids[i] });
        origem.delete(pids[i]);
      }
      var subs = C.local.ler('gbs-subequipes-' + est.op.id, {}) || {};
      subs[novo.id] = gid;
      C.local.gravar('gbs-subequipes-' + est.op.id, subs);
      aplicarMudancaGrupos();
      return novo;
    },
    origemDaSubequipe: function (gid) { var subs = est.op ? (C.local.ler('gbs-subequipes-' + est.op.id, {}) || {}) : {}; return subs[gid] && est.grupos.has(subs[gid]) ? subs[gid] : null; },
    juntarEquipe: async function (subId) {
      var subs = C.local.ler('gbs-subequipes-' + est.op.id, {}) || {};
      var destino = subs[subId];
      if (!destino || !est.grupos.has(destino)) throw new Error('Não sei de qual equipe esta saiu.');
      var mapa = est.membros.get(subId) || new Map();
      var pids = Array.from(mapa.keys());
      for (var i = 0; i < pids.length; i++) {
        var m = await C.rpc('definir_membro', { p_grupo: destino, p_participante: pids[i], p_papel: 'membro' });
        if (!est.membros.has(destino)) est.membros.set(destino, new Map());
        est.membros.get(destino).set(pids[i], m);
        await C.rpc('remover_membro', { p_grupo: subId, p_participante: pids[i] });
        mapa.delete(pids[i]);
      }
      aplicarMudancaGrupos();
      return pids.length;
    },
    abrirEquipe: function () { abrirEquipe(); },
    abrirConvite: function (aba) { abrirConvite(aba); },
    abrirDadosOperacao: function () { abrirDadosOperacao(); },
  };

  iniciar();
})();
