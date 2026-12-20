/* =====================================================================
 * comunicacao.js — camada compartilhada entre o painel militar e a
 * página do participante: cliente Supabase, chamadas ao servidor,
 * tradução de erros, relógio do servidor e utilidades de formatação.
 * ===================================================================== */
(function () {
  'use strict';

  var cfg = window.APP_CONFIG || {};
  var pagina = document.documentElement.getAttribute('data-pagina') || 'app';
  var configurado = Boolean(cfg.supabaseUrl && cfg.supabaseKey && window.supabase && window.supabase.createClient);

  var cliente = null;
  if (configurado) {
    cliente = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        // Sessões separadas: abrir o painel e a página do participante no
        // mesmo navegador não mistura as identidades.
        storageKey: 'sar-sessao-' + pagina,
      },
      realtime: { params: { eventsPerSecond: 30 } },
    });
    if (window.Proxy) cliente.from = consultaComArquivo(cliente.from.bind(cliente));
  }

  /* ---------- Operação arquivada (migração 055, js/arquivo-local.js) -----
   * cliente.from() devolve um "gravador" da cadeia de chamadas. Ao executar (then), se a consulta é de uma
   * operação arquivada já carregada, a resposta vem do arquivo; senão a MESMA cadeia é repetida no supabase-js,
   * exatamente como antes (operações ativas não mudam em nada). */
  function consultaComArquivo(fromOriginal) {
    return function (tabela) {
      var passos = [];
      var gravador = new Proxy({}, {
        get: function (alvo, nome) {
          if (nome === 'then' || nome === 'catch' || nome === 'finally') {
            return function () { var p = executar(); return p[nome].apply(p, arguments); };
          }
          if (typeof nome !== 'string') return undefined;
          return function () { passos.push([nome, Array.prototype.slice.call(arguments)]); return gravador; };
        },
      });
      function executar() {
        var arq = window.ArquivoLocal;
        var local = arq ? arq.consulta(tabela, passos) : null;
        if (local) return Promise.resolve(local);
        var q = fromOriginal(tabela);
        for (var i = 0; i < passos.length; i++) q = q[passos[i][0]].apply(q, passos[i][1]);
        return Promise.resolve(q);
      }
      return gravador;
    };
  }

  /* ---------- Erros ---------------------------------------------------- */
  var ERROS = {
    nao_autenticado: 'Sessão expirada. Recarregue a página.',
    link_invalido: 'Link de operação inválido ou incompleto. Peça um novo link ao responsável.',
    operacao_encerrada: 'Esta operação foi encerrada pelo responsável.',
    nome_invalido: 'Informe um nome ou indicativo com 2 a 40 caracteres.',
    participante_removido: 'Você foi removido desta operação pelo responsável.',
    somente_leitura: 'Este é o link público do painel: só dá para visualizar, não para alterar.',
    servidor_demorou: 'O servidor demorou demais para responder (a internet está funcionando). Tentando de novo em instantes.',
    link_publico_comando_invalido: 'Este link do painel não funciona mais: foi trocado ou desligado. Peça o link novo a quem enviou.',
    codigo_acesso_invalido: 'Este código não existe ou está desligado. Confira com os bombeiros.',
    codigo_muitas_tentativas: 'Muitos códigos errados seguidos. Espere 10 minutos e tente de novo.',
    acesso_recusado: 'Os bombeiros não aceitaram o seu pedido de acesso. Fale com o responsável da operação.',
    limite_pedidos: 'Há muitos pedidos esperando nesta operação. Fale com o responsável.',
    pedido_ja_aceito: 'Este pedido de acesso já foi aceito.',
    pedido_cancelado: 'A pessoa desistiu deste pedido de acesso.',
    participante_invalido: 'Sua participação não foi encontrada. Entre novamente pelo link.',
    limite_participantes: 'A operação atingiu o limite de participantes.',
    sem_permissao: 'Você não tem permissão para esta ação.',
    tipo_invalido: 'Tipo de mensagem inválido.',
    texto_obrigatorio: 'Escreva o texto da mensagem.',
    recurso_sem_nome: 'Informe o nome do recurso (até 80 letras).',
    recurso_sem_destino: 'Informe para onde o recurso vai: um setor, uma equipe ou um local.',
    texto_longo: 'Texto muito longo. Encurte e tente de novo.',
    codigo_invalido: 'Informe um nome ou código da operação com 2 a 80 caracteres.',
    retencao_invalida: 'Política de retenção inválida.',
    apagar_dados_desativado: 'Os dados da operação ficam guardados. Para apagar, exclua a operação.',
    lote_invalido: 'Dados inválidos enviados ao servidor.',
    operacao_ativa: 'Encerre a operação antes de apagar os dados.',
    funcao_sci_invalida: 'Função do SCI desconhecida ou ainda não ativada no organograma.',
    funcao_sci_sem_pai: 'Ative antes a seção (ou o setor) desta unidade no organograma do SCI.',
    responsavel_fora_da_operacao: 'Só dá para ligar a função a um responsável desta operação (Equipe de responsáveis).',
    ponto_invalido: 'O ponto escolhido não é desta operação.',
    motivo_obrigatorio: 'Escreva o motivo (pelo menos 3 letras).',
    reabrir_arquivada: 'Esta operação já foi arquivada (os dados estão no arquivo da operação) e não pode ser retomada. Crie uma operação nova.',
    reabrir_dados_apagados: 'Os dados pessoais desta operação foram apagados pela regra antiga de retenção: ela não pode ser retomada. Crie uma operação nova.',
    periodo_invalido: 'Período operacional inválido: o fim precisa ser depois do início (até 72 h).',
    localizacao_ja_no_quadro: 'Esta vítima encontrada já está no quadro de vítimas.',
    vitima_sci_sem_equipe: 'Escolha a equipe que vai fazer a remoção.',
    vitima_sci_bloqueada: 'A vítima está em remoção por outra equipe. Libere o bloqueio antes de trocar a equipe.',
    vitima_sci_fase_invalida: 'Esse passo não vale para a situação atual da vítima.',
    vitima_sci_sem_destino: 'Informe o destino (SAMU, hospital, IML…) antes de registrar a entrega.',
    operacao_arquivada: 'Esta operação está arquivada: os dados vêm do arquivo da operação, só para consulta.',
    operacao_ja_arquivada: 'Esta operação já foi arquivada.',
    arquivo_divergente: 'O arquivo da operação não conferiu com o banco. Nada foi apagado; tente arquivar de novo.',
    arquivamento_sem_arquivo: 'O arquivo da operação não chegou ao Storage. Nada foi apagado.',
    arquivo_incompleto: 'O arquivamento não terminou. Nada foi apagado.',
    arquivo_apagaria_arquivos: 'O arquivamento foi interrompido para não apagar fotos ou relatórios. Nada foi apagado.',
    sem_responsavel_ativo: 'A operação não tem responsável ativo para ler os dados do arquivamento.',
    muitas_mensagens: 'Muitas mensagens enviadas no último minuto. Aguarde um pouco.',
    cpf_invalido: 'CPF inválido. Confira os 11 números.',
    telefone_invalido: 'Celular inválido. Informe o DDD e o número.',
    participante_liberado: 'Sua saída desta operação já foi liberada pelo responsável.',
    nao_pode_alterar_a_si: 'Você não pode desativar nem tirar o próprio acesso de administrador. Peça a outro administrador.',
    ultimo_admin: 'É preciso manter pelo menos um administrador ativo.',
    perfil_funcoes_invalido: 'Perfil de funções inválido. Escolha um dos perfis da lista ou marque as funções de novo.',
    perfil_acesso_invalido: 'Perfil de acesso inválido: o nome precisa ter de 2 a 60 letras e a descrição até 300.',
    perfil_acesso_nome_repetido: 'Já existe um perfil de acesso com esse nome. Escolha outro nome.',
    perfil_acesso_nao_encontrado: 'Esse perfil de acesso não existe mais. Atualize a tela.',
    perfil_acesso_limite: 'Limite de 100 perfis de acesso atingido. Exclua um perfil que não é mais usado.',
    perfil_acesso_padrao: 'O perfil padrão não pode ser excluído. Torne outro perfil o padrão antes.',
    area_invalida: 'Área inválida: confira o raio (5 m a 50 km) ou desenhe pelo menos 3 pontos.',
    dados_invalidos: 'Dados inválidos. Confira os campos e tente de novo.',
    posicao_invalida: 'Coordenadas inválidas.',
    setor_nao_encontrado: 'Este setor não existe mais (pode ter sido excluído por outro responsável).',
    ponto_nao_encontrado: 'Este ponto não existe mais (pode ter sido excluído por outro responsável).',
    participante_ativo: 'Este participante já está ativo na operação.',
    funcao_ausente: 'O servidor ainda não foi atualizado (falta executar a migração mais recente do banco no Supabase). Avise o responsável técnico.',
    responsavel_nao_encontrado: 'Nenhum responsável cadastrado com esse e-mail. Peça ao administrador para autorizá-lo primeiro.',
    tipo_operacao_invalido: 'Escolha o tipo da operação (em "Outras", descreva qual em até 60 caracteres).',
    acionamento_invalido: 'Informe a data e a hora do acionamento (não pode estar no futuro).',
    nome_vitima_invalido: 'Informe o nome da vítima (ou "Não identificada").',
    vitima_nao_encontrada: 'Esta ficha não existe mais (pode ter sido excluída por outro responsável).',
    foto_nao_enviada: 'A foto não chegou ao servidor. Tente de novo.',
    nome_grupo_invalido: 'Informe o nome do grupo (até 60 caracteres).',
    grupo_existente: 'Já existe um grupo com esse nome nesta operação.',
    grupo_nao_encontrado: 'Este grupo não existe mais (pode ter sido excluído por outro responsável).',
    grupo_vazio: 'O grupo não tem nenhum membro de campo ativo para receber o destino.',
    grupo_sem_responsavel: 'O grupo não tem responsável de campo ativo. Defina um responsável do grupo ou envie para todos os membros.',
    base_invalida: 'A base escolhida não existe mais. Marque um ponto de interesse do tipo "Base".',
    missao_encerrada: 'Este deslocamento já foi encerrado.',
    horario_combinado_invalido: 'Horário combinado inválido: o retorno deve ser depois do início e os horários no máximo 2 dias à frente.',
    data_invalida: 'Data e hora inválidas: não podem estar no futuro nem muito antes do início da operação.',
    procedimento_invalido: 'Escolha um dos procedimentos de busca da lista.',
    tipo_invalido: 'Tipo de registro desconhecido. Atualize a página e tente de novo.',
    diario_evento_automatico: 'Eventos automáticos do diário não podem ser alterados. Só as observações são editáveis.',
    diario_nao_apaga: 'O diário da operação não pode ser apagado.',
    diario_somente_funcao: 'O diário só pode ser alterado pelo próprio painel.',
    relatorio_nao_apaga: 'Relatórios gerados não podem ser apagados.',
    arquivo_nao_enviado: 'O PDF não chegou ao servidor. Tente gerar de novo.',
    relato_nao_encontrado: 'Este relato não existe mais ou não é um relato do campo.',
    justificativa_obrigatoria: 'Escreva a justificativa: como foi verificado, ou por que não vale.',
    sessao_nao_encontrada: 'Esta sessão do binômio não existe mais.',
    transicao_invalida: 'Esta ação não vale para a situação atual da sessão (ex.: pausar o que não começou).',
    sessao_nao_iniciada: 'Inicie a sessão antes de registrar uma indicação do cão.',
    indicacao_obrigatoria: 'Escolha a indicação que está sendo verificada.',
    metodo_obrigatorio: 'Informe o método independente da confirmação (equipe, busca visual, drone…).',
    evento_nao_encontrado: 'Este evento do binômio não existe mais.',
    observacao_nao_encontrada: 'Esta observação não existe mais.',
    nome_convite_invalido: 'Informe o nome do convidado (2 a 40 caracteres).',
    email_convite_invalido: 'Confira o e-mail do convidado.',
    convites_limite: 'Esta operação já tem 200 convites. Use o link ou o QR Code para os demais.',
    convite_envios_limite: 'Este convite já foi enviado 5 vezes. Copie o link e envie por outro meio.',
    sci_marco_invalido: 'Marco da linha do tempo desconhecido.',
    numero_em_uso: 'Já existe uma vítima com este número no quadro.',
    sci_vitima_inexistente: 'Esta vítima não está mais no quadro do SCI.',
    sci_registro_inexistente: 'Este registro da linha do tempo não existe mais.',
    sci_item_inexistente: 'Este item do SCI não existe mais.',
    sci_ja_iniciado: 'O modo teste só pode ser ligado com o quadro vazio (sem vítimas nem registros).',
    imagem_nao_enviada: 'A imagem ainda não chegou ao servidor. Tente de novo.',
    telefone_convite_invalido: 'Confira o celular do convidado (DDD e número).',
    icone_invalido: 'Ícone inválido: use de 1 a 8 caracteres (emoji, letra ou sigla).',
    link_publico_invalido: 'Este link do dashboard não funciona mais: foi trocado ou desligado. Peça o link novo a quem enviou.',
    tipo_ponto_inexistente: 'Este tipo de ponto não existe mais ou foi desativado.',
    tipo_ponto_existente: 'Já existe um tipo de ponto com este nome.',
    vinculo_app_recusado: 'O código para abrir no aplicativo venceu ou já foi usado. Volte à página da busca no navegador e toque em "Abrir no aplicativo" de novo.',
    sessao_app_ocupada: 'Este aplicativo já está registrado em outra participação desta operação. Apague os dados do aplicativo nas configurações do Android e tente de novo.',
    vinculos_app_limite: 'Muitos códigos pedidos para o aplicativo. Espere alguns minutos e tente de novo.',
    aparelho_app_invalido: 'O aplicativo deste celular foi desconectado da busca (a participação passou para outro aparelho).',
    operacao_com_registros: 'O servidor ainda recusa excluir operação com atividade: falta executar a migração 041 no Supabase.',
    foto_invalida: 'Dados da foto inválidos. Tire a foto de novo.',
    foto_nao_encontrada: 'A foto ainda não chegou ao servidor.',
    local_fora_do_prazo: 'A localização chegou tarde demais para esta foto (mais de 10 min depois da captura).',
    permanencia_invalida: 'Limite de permanência inválido: de 10 min a 12 h, ou desligado.',
    gps_config_invalida: 'Intervalo do GPS de 5 a 300 s e limite de falha de 30 a 3600 s (maior que o intervalo).',
    'Invalid login credentials': 'E-mail ou senha incorretos.',
    'Email not confirmed': 'E-mail ainda não confirmado no Supabase.',
    'Anonymous sign-ins are disabled': 'O ingresso de participantes está desativado no servidor (login anônimo). Avise o responsável.',
    // trilhas desenhadas à mão (migração 028)
    trilha_invalida: 'Traçado inválido: a trilha precisa de 2 a 2000 pontos com coordenadas válidas.',
    trilha_nao_encontrada: 'Esta trilha não existe mais (pode ter sido excluída por outro responsável).',
    nome_trilha_invalido: 'Informe o nome da trilha (até 80 caracteres).',
    nome_repetido: 'Já existe uma trilha com esse nome nesta operação.',
    responsavel_trajeto_invalido: 'O responsável escolhido não participa desta operação.',
    grupo_invalido: 'O grupo escolhido não pertence a esta operação (pode ter sido excluído).',
    participante_em_outro_grupo: 'Esta pessoa já está em outro grupo. Tire-a do grupo atual (Ferramentas → Grupos → Membros) antes de colocá-la neste.',
    grupo_sem_integrantes: 'Este grupo não tem integrantes de campo ativos para receber a mensagem.',
    sem_destinatarios: 'Ninguém para receber: não há participantes de campo ativos entre os escolhidos.',
    so_militar: 'Esta função é só para participantes militares.',
    funcao_nao_liberada: 'Esta função não está liberada para você nesta operação (o responsável controla no painel).',
    // depois de responsavel_trajeto_invalido (a busca pelo código é por trecho do texto)
    trajeto_invalido: 'Trajeto inválido: desenhe uma linha com pelo menos 2 pontos.',
    cenario_imutavel_aprovado: 'Esta versão do cenário já foi aprovada e não pode mais ser alterada. Crie uma nova versão.',
    cenario_versao_inexistente: 'Esta versão do cenário não existe mais (pode ter sido descartada por outro responsável).',
    cenario_versao_desatualizada: 'O rascunho foi alterado por outro responsável depois que você abriu.',
    cenario_poa_acima_de_100: 'A soma dos POA dos setores passou de 100%. Reduza algum setor.',
    cenario_sem_justificativa: 'Escreva a justificativa da versão (pelo menos 10 caracteres) para aprovar.',
    cenario_sem_setores: 'Para aprovar, ao menos um setor precisa ter POA maior que zero.',
    busca_pod_invalido: 'O POD deve ficar entre 0 e 100%.',
    busca_sem_base_estimativa: 'Diga em que o POD se baseia (pelo menos 5 caracteres).',
    busca_registro_inexistente: 'Este registro de busca não existe mais.',
    busca_registro_ja_anulado: 'Este registro de busca já foi anulado.',
    busca_anulacao_sem_motivo: 'Escreva o motivo da anulação.',
    cenario_setores_sobrepostos: 'Há setores com POA que se sobrepõem: a mesma área seria contada duas vezes. Ajuste os setores ou deixe o POA de um deles em zero.',
    cenario_vitima_localizada: 'Esta vítima já foi localizada: o cenário dela está encerrado.',
    busca_planejada_sem_pod: 'Busca planejada precisa do POD previsto.',
    busca_cobertura_invalida: 'Informe quanto do setor foi coberto (entre 1% e 99%) só quando a busca foi em parte do setor.',
    busca_chave_reutilizada: 'Este envio já foi feito com outro conteúdo. Feche o formulário e preencha de novo.',
    busca_registro_imutavel: 'Registro de busca não pode ser editado nem apagado; anule e lance outro.',
    busca_missao_inexistente: 'Missão de busca não encontrada.',
    busca_missao_nao_planejada: 'Esta missão já recebeu o resultado ou foi cancelada: não se altera.',
    busca_missao_resultado_invalido: 'Escolha o resultado da missão: localizado, não localizado ou não concluído.',
    busca_missao_pod_nao_pendente: 'Esta missão não está com o POD pendente.',
    busca_missao_cancelamento_sem_motivo: 'Escreva o motivo do cancelamento da missão.',
    busca_missao_equipe_obrigatoria: 'Informe a equipe da missão.',
    busca_missao_metodo_obrigatorio: 'Escolha o método da missão.',
    busca_missao_imutavel: 'A missão de busca não pode ser editada nem apagada depois do resultado.',
    busca_pod_sem_base: 'Diga em que o POD se baseia (pelo menos 5 caracteres).',
    busca_calculo_inconsistente: 'O cálculo do POA ficou inconsistente (Z = 0 ou valores inválidos): nada foi alterado.',
    cenario_fora_obrigatorio: 'Informe "Fora da área" e salve o rascunho de novo antes de publicar.',
    cenario_soma_diferente_de_100: 'A soma dos setores com "Fora da área" precisa dar exatamente 100%.',
    cenario_base_desatualizada: 'A versão vigente mudou depois deste rascunho. Revise os valores e salve o rascunho de novo antes de publicar.',
    pedido_inexistente: 'Pedido de ajuda não encontrado.',
    pedido_ja_resolvido: 'Este pedido de ajuda já foi resolvido. Reabra-o se ainda precisar de atendimento.',
    pedido_nao_resolvido: 'Este pedido de ajuda não está resolvido.',
    pedido_resolucao_sem_texto: 'Explique em poucas palavras como o pedido foi resolvido (mín. 5 caracteres).',
    pedido_justificativa_obrigatoria: 'Para reduzir a prioridade ou reabrir, escreva a justificativa (mín. 5 caracteres).',
    pedido_prioridade_invalida: 'Prioridade inválida para o pedido de ajuda.',
    pedido_equipe_invalida: 'Escolha uma equipe desta operação para atender o pedido.',
    pedido_resolucao_invalida: 'Escolha como o pedido foi resolvido.',
    pedido_historico_imutavel: 'O histórico do pedido de ajuda não pode ser alterado nem apagado.',
    grupo_inexistente: 'Equipe não encontrada nesta operação.',
    decisao_texto_invalido: 'Descreva a decisão a tomar (3 a 300 caracteres).',
    decisao_inexistente: 'Decisão não encontrada.',
    decisao_ja_resolvida: 'Esta decisão já foi registrada como decidida ou cancelada.',
    decisao_sem_texto: 'Registre o que foi decidido (ou por que foi cancelada).',
    passagem_so_do_comandante: 'Só quem está no comando (ou o administrador) pode passar o comando.',
    passagem_destino_invalido: 'Escolha outro responsável ativo desta operação para receber o comando.',
    passagem_pendente_existente: 'Já existe uma passagem de comando aguardando aceite. Cancele-a antes de iniciar outra.',
    passagem_inexistente: 'Passagem de comando não encontrada.',
    passagem_nao_pendente: 'Esta passagem de comando já foi respondida ou cancelada.',
    passagem_recusa_sem_motivo: 'Escreva o motivo da recusa para quem está passando o comando.',
    passagem_imutavel: 'O registro de uma passagem de comando não pode ser alterado nem apagado.',
    comando_ja_seu: 'Você já está no comando desta operação.',
    comando_motivo_obrigatorio: 'Para assumir o comando sem aceite, escreva o motivo (mín. 10 caracteres).',
  };

  function textoDoErro(err) {
    if (!err) return '';
    return String(err.message || err.error_description || err.msg || err.details || err);
  }

  function ehErroDeRede(err) {
    var t = textoDoErro(err);
    return /Failed to fetch|NetworkError|Network request failed|Load failed|fetch failed|ERR_INTERNET|timeout|AbortError/i.test(t) ||
      (err && (err.status === 0 || err.code === 'rede'));
  }

  function codigoDoErro(err) {
    var t = textoDoErro(err);
    // PostgREST: função inexistente no banco (migração não aplicada ou cache de esquema desatualizado)
    if (err && (err.code === 'PGRST202' || /Could not find the function/i.test(t))) return 'funcao_ausente';
    // O banco cancelou a consulta por demora (statement timeout): a internet está boa, o servidor é que demorou
    if (err && (err.code === '57014' || /statement timeout|canceling statement/i.test(t))) return 'servidor_demorou';
    for (var k in ERROS) {
      if (t.indexOf(k) !== -1) return k;
    }
    if (ehErroDeRede(err)) return 'rede';
    return 'desconhecido';
  }

  function traduzirErro(err) {
    var cod = codigoDoErro(err);
    if (ERROS[cod]) return ERROS[cod];
    if (cod === 'rede') return 'Sem conexão com o servidor. Verifique a internet.';
    return 'Erro inesperado: ' + textoDoErro(err);
  }

  function criarErro(err) {
    var e = new Error(traduzirErro(err));
    e.codigo = codigoDoErro(err);
    e.rede = e.codigo === 'rede' || e.codigo === 'servidor_demorou';   // as duas se resolvem tentando de novo
    e.original = err;
    return e;
  }

  /* ---------- Chamadas ao servidor -------------------------------------- */
  function comTempoLimite(promessa, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () {
        var e = new Error('timeout');
        e.code = 'rede';
        reject(e);
      }, ms || 15000);
      promessa.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }

  // Link público do painel do comando: só leitura. Qualquer chamada ao servidor que não seja a leitura do próprio link
  // é recusada aqui (o servidor também recusa: quem abre o link não tem permissão de escrita).
  var somenteLeitura = false;
  var LEITURAS_PUBLICAS = ['comando_publico', 'comando_publico_posicoes'];
  async function rpc(nome, args, ms) {
    if (!cliente) throw criarErro({ message: 'Aplicativo não configurado.' });
    if (somenteLeitura && LEITURAS_PUBLICAS.indexOf(nome) === -1) throw criarErro({ message: 'somente_leitura' });
    // operação arquivada: relatório, SCI e briefing completos vêm do arquivo (o servidor recusa)
    if (window.ArquivoLocal) {
      var guardado;
      try { guardado = window.ArquivoLocal.rpc(nome, args); } catch (e) { throw criarErro({ message: e.codigo || e.message }); }
      if (guardado !== undefined) return guardado;
    }
    var r;
    try {
      r = await comTempoLimite(cliente.rpc(nome, args || {}), ms || 15000);
    } catch (e) {
      throw criarErro(e);
    }
    if (r.error) throw criarErro(r.error);
    return r.data;
  }

  // Executa uma consulta do supabase-js e devolve os dados (ou lança erro traduzido).
  async function consultar(construtor, ms) {
    var r;
    try {
      r = await comTempoLimite(Promise.resolve(construtor), ms || 20000);
    } catch (e) {
      throw criarErro(e);
    }
    if (r.error) throw criarErro(r.error);
    return r.data;
  }

  // Busca todas as linhas, em páginas de 1000 (limite padrão do Supabase).
  async function consultarTudo(fabrica, tamanho) {
    tamanho = tamanho || 1000;
    var todas = [];
    for (var inicio = 0; ; inicio += tamanho) {
      var pagina = await consultar(fabrica().range(inicio, inicio + tamanho - 1));
      todas = todas.concat(pagina || []);
      if (!pagina || pagina.length < tamanho) break;
      if (inicio > 500000) break; // salvaguarda
    }
    return todas;
  }

  // Busca todas as linhas em páginas pela chave (id > último recebido), não por posição (offset). Com offset, cada
  // página mais funda obriga o banco a percorrer e conferir (RLS) todas as linhas anteriores: numa operação com
  // 40 mil posições a carga passava de um minuto e estourava o tempo limite ("Sem conexão" com a internet boa).
  // Pela chave, cada página custa o mesmo. A fabrica deve filtrar e ordenar pela chave em ordem crescente.
  // aoPagina(linhas): opcional, recebe cada página assim que chega (a tela vai se completando).
  async function consultarPorChave(fabrica, chave, tamanho, aoPagina) {
    chave = chave || 'id';
    tamanho = tamanho || 1000;
    var todas = [];
    var ultimo = null;
    for (var n = 0; n < 2000; n++) {
      var q = fabrica();
      if (ultimo !== null) q = q.gt(chave, ultimo);
      var pagina = (await consultar(q.limit(tamanho), 30000)) || [];
      if (aoPagina && pagina.length) aoPagina(pagina);
      for (var i = 0; i < pagina.length; i++) todas.push(pagina[i]);
      if (pagina.length < tamanho) break;
      ultimo = pagina[pagina.length - 1][chave];
    }
    return todas;
  }

  // Como consultarPorChave, mas em paralelo: o intervalo da chave (do menor ao maior valor, pedidos antes) é dividido
  // em faixas e cada faixa é paginada pela chave ao mesmo tempo que as outras. Continua sem offset.
  // limites(): Promise de { min, max } (null = sem linhas). As páginas chegam a aoPagina fora de ordem entre faixas.
  async function consultarPorChaveEmFaixas(fabrica, chave, tamanho, aoPagina, limites, faixas) {
    chave = chave || 'id';
    var lim = await limites();
    if (!lim || lim.min == null || lim.max == null) return [];
    faixas = Math.max(1, Math.min(faixas || 4, Math.ceil((lim.max - lim.min + 1) / (tamanho || 1000))));
    if (faixas === 1) return consultarPorChave(fabrica, chave, tamanho, aoPagina);
    var passo = (lim.max - lim.min + 1) / faixas;
    var tarefas = [];
    for (var f = 0; f < faixas; f++) {
      (function (de, ate) {
        tarefas.push(consultarPorChave(function () {
          var q = fabrica();
          if (de !== null) q = q.gt(chave, de);
          return q.lte(chave, ate);
        }, chave, tamanho, aoPagina));
      })(f === 0 ? null : Math.floor(lim.min - 1 + passo * f), f === faixas - 1 ? lim.max : Math.floor(lim.min - 1 + passo * (f + 1)));
    }
    var partes = await Promise.all(tarefas);
    return [].concat.apply([], partes);
  }

  // Como consultarTudo, mas pede várias páginas ao mesmo tempo (a ordem é mantida; a fabrica precisa ordenar
  // por uma chave única, como o id). Uma operação grande tem dezenas de milhares de posições: em fila, cada
  // página esperava a anterior.
  async function consultarTudoParalelo(fabrica, tamanho, simultaneas) {
    tamanho = tamanho || 1000;
    simultaneas = simultaneas || 4;
    var todas = [];
    for (var inicio = 0; inicio <= 500000; inicio += simultaneas * tamanho) {
      var lote = [];
      for (var k = 0; k < simultaneas; k++) {
        var de = inicio + k * tamanho;
        lote.push(consultar(fabrica().range(de, de + tamanho - 1)));
      }
      var paginas = await Promise.all(lote);
      var acabou = false;
      for (var j = 0; j < paginas.length; j++) {
        var pg = paginas[j] || [];
        for (var x = 0; x < pg.length; x++) todas.push(pg[x]);
        if (pg.length < tamanho) { acabou = true; break; }   // página curta: o resto não existe
      }
      if (acabou) break;
    }
    return todas;
  }

  /* ---------- Relógio do servidor --------------------------------------- */
  // Diferença entre o relógio do servidor e o do aparelho. Evita que um
  // celular com hora errada mostre "há 3 horas" para uma posição recente.
  var desvioRelogio = 0;
  async function sincronizarRelogio() {
    try {
      var t0 = Date.now();
      var agoraServidor = await rpc('agora', {}, 8000);
      var t1 = Date.now();
      var ms = Date.parse(agoraServidor);
      if (!isNaN(ms)) desvioRelogio = ms - (t0 + t1) / 2;
    } catch (e) { /* mantém o último valor */ }
    return desvioRelogio;
  }
  function agora() { return Date.now() + desvioRelogio; }
  // Link público: o relógio do servidor vem junto com os dados (sem a chamada 'agora', que ele não pode fazer)
  function definirRelogioServidor(ms) { if (typeof ms === 'number' && isFinite(ms)) desvioRelogio = ms - Date.now(); }

  /* ---------- Formatação ------------------------------------------------ */
  function paraMs(v) {
    if (v == null) return null;
    if (typeof v === 'number') return v;
    var ms = Date.parse(v);
    return isNaN(ms) ? null : ms;
  }

  function hora(v, comSegundos) {
    var ms = paraMs(v);
    if (ms == null) return '—';
    var d = new Date(ms);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    var txt = p(d.getHours()) + ':' + p(d.getMinutes());
    if (comSegundos !== false) txt += ':' + p(d.getSeconds());
    var hoje = new Date();
    if (d.toDateString() !== hoje.toDateString()) txt = p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + txt;
    return txt;
  }

  function idade(v, referencia) {
    var ms = paraMs(v);
    if (ms == null) return 'nunca';
    var s = Math.max(0, Math.round(((referencia || agora()) - ms) / 1000));
    if (s < 5) return 'agora';
    if (s < 60) return 'há ' + s + ' s';
    var m = Math.floor(s / 60);
    if (m < 60) return 'há ' + m + ' min';
    var h = Math.floor(m / 60);
    if (h < 48) return 'há ' + h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
    return 'há ' + Math.floor(h / 24) + ' dias';
  }

  function coord(v) { return v == null ? '—' : Number(v).toFixed(6); }

  function precisao(v) {
    if (v == null) return '—';
    return '± ' + (v < 10 ? Number(v).toFixed(1) : Math.round(v)) + ' m';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // Distância em metros (fórmula de haversine).
  function distancia(lat1, lng1, lat2, lng2) {
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /* ---------- Armazenamento local seguro --------------------------------- */
  var local = {
    ler: function (chave, padrao) {
      try {
        var v = localStorage.getItem(chave);
        return v == null ? padrao : JSON.parse(v);
      } catch (e) { return padrao; }
    },
    gravar: function (chave, valor) {
      try { localStorage.setItem(chave, JSON.stringify(valor)); return true; } catch (e) { return false; }
    },
    apagar: function (chave) {
      try { localStorage.removeItem(chave); } catch (e) { /* ignora */ }
    },
  };

  /* ---------- Mensagens (comandos) ---------------------------------------- */
  var TIPOS_MENSAGEM = {
    RETORNE: { rotulo: 'RETORNE', titulo: 'RETORNE', padrao: 'Retorne ao ponto de apoio ou ao local indicado.', critico: true, classe: 'cmd-retorne' },
    ATENCAO: { rotulo: 'ATENÇÃO / CUIDADO', titulo: 'ATENÇÃO — CUIDADO', padrao: 'Condição de risco na sua área. Redobre a atenção.', critico: true, classe: 'cmd-atencao' },
    MUDE_ROTA: { rotulo: 'MUDE A ROTA', titulo: 'MUDE A ROTA', padrao: 'Mude a direção conforme orientação do responsável.', critico: true, classe: 'cmd-rota' },
    PARE: { rotulo: 'PARE', titulo: 'PARE', padrao: 'Interrompa o deslocamento e aguarde instruções.', critico: true, classe: 'cmd-pare' },
    CONFIRME: { rotulo: 'CONFIRME', titulo: 'CONFIRME SUA SITUAÇÃO', padrao: 'Confirme o recebimento e informe sua situação.', critico: false, classe: 'cmd-confirme' },
    PERSONALIZADA: { rotulo: 'MENSAGEM PERSONALIZADA', titulo: 'MENSAGEM', padrao: '', critico: false, classe: 'cmd-livre' },
  };

  var RESPOSTAS = {
    CIENTE: 'Ciente',
    ESTOU_BEM: 'Estou bem',
    PRECISO_AJUDA: 'PRECISO DE AJUDA',
  };

  window.Comunicacao = {
    configurado: configurado,
    cliente: cliente,
    rpc: rpc,
    definirSomenteLeitura: function (v) { somenteLeitura = Boolean(v); },
    definirRelogioServidor: definirRelogioServidor,
    consultar: consultar,
    consultarTudo: consultarTudo,
    consultarTudoParalelo: consultarTudoParalelo,
    consultarPorChave: consultarPorChave,
    consultarPorChaveEmFaixas: consultarPorChaveEmFaixas,
    traduzirErro: traduzirErro,
    criarErro: criarErro,
    ehErroDeRede: ehErroDeRede,
    sincronizarRelogio: sincronizarRelogio,
    agora: agora,
    paraMs: paraMs,
    hora: hora,
    idade: idade,
    coord: coord,
    precisao: precisao,
    esc: esc,
    uuid: uuid,
    distancia: distancia,
    local: local,
    TIPOS_MENSAGEM: TIPOS_MENSAGEM,
    RESPOSTAS: RESPOSTAS,
  };
})();
