/* =====================================================================
 * versao.js — número da versão do sistema (painel, página do participante e aplicativo) e as novidades de cada uma.
 *   A cada atualização: subir NUMERO (1.2.3 → correção 1.2.4; novidade 1.3.0), pôr a versão nova no topo de NOVIDADES e
 *   o mesmo número em public/versao.json e no <meta name="gbs-versao"> das páginas (o teste testes/versao.test.js confere).
 *   Onde aparece: qualquer elemento com o atributo data-versao recebe "Versão X" e, ao tocar, mostra as novidades.
 *   No aplicativo Android, mostra também a versão do aplicativo instalado (GBSApp.info().versao).
 *   API: window.GBSVersao = { numero, data, novidades, texto(), abrirNovidades() }.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  var NUMERO = '1.25.1';
  var DATA = '2026-12-26';
  // Mais recente primeiro. Textos curtos, para quem usa (não para quem programa).
  var NOVIDADES = [
    { versao: '1.25.1', data: '2026-12-26', itens: [
      'Nova operação › "Modelo de texto": preenchimento SEM IA. O botão copia um modelo com um campo por linha (Operação, Natureza, Endereço, Coordenada, Solicitante, Descrição, Vítima, Idade, Sexo, Origem, Características, Roupas, Observações). Escreva depois dos dois-pontos (no WhatsApp, no bloco de notas ou ali mesmo), cole com "Colar texto do caso" e o formulário se preenche na hora, sem internet e sem IA. Para mais de uma pessoa, repita a partir de "Vítima:". Texto fora do modelo continua indo para a IA.',
    ] },
    { versao: '1.25.0', data: '2026-12-26', itens: [
      'Nova operação › "Colar texto do caso": cole o relato (do WhatsApp, de uma mensagem, de onde for) e o formulário se preenche sozinho, com nome da operação, natureza, endereço, solicitante, descrição e a ficha da pessoa desaparecida (nome, idade, roupas, características). Os campos preenchidos ficam marcados em amarelo; você confere e toca em "Criar operação". Funciona em qualquer navegador, inclusive no celular, mesmo onde o preenchimento por voz não aparece.',
    ] },
    { versao: '1.24.1', data: '2026-12-21', itens: [
      'Cores mais fáceis de enxergar: fundo grafite neutro, texto mais claro, bordas visíveis e o destaque volta a ser âmbar. Rótulos pequenos ficaram maiores e mais fortes (botões da barra do mapa, do cabeçalho e da coluna de participantes). O tema claro ficou branco, com texto escuro e mais contraste.',
    ] },
    { versao: '1.24.0', data: '2026-12-21', itens: [
      'Layout montado por você: toque no cadeado "Layout" no cabeçalho (ou Ferramentas › Personalizar layout) e arraste qualquer botão entre o cabeçalho, a coluna de participantes, a barra do mapa e o menu Ferramentas. Funciona com mouse e com o dedo; no celular dá para tocar no botão e escolher a área.',
      'Novo arranjo padrão: Convidar, Mensagens, Mensagem para todos e Grupos ficam na coluna de participantes; Camadas, Dia, Tempo, Régua, Medir e Ir para coordenada ficam numa barra no lado do mapa; o cabeçalho fica com o planejamento da busca (Marcar ponto, Setor, Trilha, Foto, POA/POD, Dashboard).',
      'A lista de participantes pode ficar à esquerda ou à direita e ter a largura que você quiser (arraste a borda dela). A barra do mapa muda de lado e de altura pela alça. Tudo fica salvo neste aparelho; "Restaurar layout padrão" volta ao arranjo original.',
      'Visual novo: cores de carvão e papel, um só laranja de destaque para o que está ligado ou é a ação principal, letra IBM Plex sem caixa-alta, números alinhados, menos caixas e sem fundo quadriculado. O tema claro e a página do participante seguem o mesmo estilo.',
    ] },
    { versao: '1.23.1', data: '2026-12-21', itens: [
      'Sem brasão e sem menções à corporação por enquanto: o cabeçalho, a aba do navegador e os aplicativos usam um ícone neutro "GBS"; os relatórios saem sem logo; o IPO não traz mais unidade, recursos ou exemplos de uma corporação específica (o campo Destinatários começa vazio).',
    ] },
    { versao: '1.23.0', data: '2026-12-20', itens: [
      'Menu › Usuários (antes "Configurações"): cadastro de usuários e a aba Perfis e permissões.',
      'Permissões por módulo: em cada perfil, para cada parte do painel (Operação, Participantes, Grupos, Setores, Pontos, Trilhas, Fotos, Mensagens, Relatórios, SCI, ferramentas…), marque se pode Visualizar, Criar, Editar e Excluir, e as outras ações do módulo (por exemplo Encerrar, Retomar ou Link público da operação). Desmarcar Visualizar desmarca o resto do módulo.',
      'O perfil Responsável agora se edita: é o perfil padrão de todo usuário que não é administrador e não tem outro perfil. Dá para criar, editar, duplicar, excluir e tornar outro perfil o padrão. O Administrador continua vendo tudo e mostra o que só ele tem (todas as operações e a tela Usuários).',
      'Modelos para começar um perfil: Tudo, Só visualizar, Só ver o mapa, Só acompanhar, Busca e Nada. Os perfis que já existiam continuam mostrando o que mostravam.',
    ] },
    { versao: '1.22.3', data: '2026-12-20', itens: [
      'Perfis e permissões: os perfis prontos agora são só dois, Administrador (vê tudo: todas as operações e as Configurações) e Responsável (todas as funções, só nas operações que criou ou para as quais foi adicionado). No perfil de cada usuário dá para escolher Administrador direto. Os perfis antigos (Busca, Só acompanhar) só aparecem para quem ainda os usa.',
    ] },
    { versao: '1.22.2', data: '2026-12-20', itens: [
      'Em Menu › Configurações, "Responsáveis" passou a se chamar "Usuários": aba Usuários, Cadastrar usuário, Usuários cadastrados.',
    ] },
    { versao: '1.22.1', data: '2026-12-19', itens: [
      'Perfis e permissões mudou de lugar: saiu da tela de operações e agora fica em Menu › Configurações (o antigo "Responsáveis"), na aba "Perfis e permissões", ao lado da lista de responsáveis.',
    ] },
    { versao: '1.22.0', data: '2026-12-19', itens: [
      'Perfis e permissões (Menu › Configurações), só para o administrador: Crie quantos perfis quiser (por exemplo "Só ver o mapa"), marque as funções que cada um vê, comece de um modelo, duplique os perfis prontos e escolha quem usa cada perfil. O quadro de permissões mostra todas as funções × todos os perfis para marcar e salvar de uma vez. Administrador continua vendo tudo.',
      'Mais funções para escolher: criar operação, dashboard geral, camadas do mapa, filtro do mapa, menu Ferramentas inteiro e encerrar/excluir operação. Quem já usava "Só acompanhar" continua vendo o que via.',
      'Treinamento de cães como aplicativo Android: dentro do Treinamento de cães, o botão "Aplicativo (APK)" baixa e mostra como instalar o "GBS Treino de Cães" (também por QR Code). O aplicativo entra com a mesma conta e os mesmos registros, e a planilha vai para Downloads. Sem Android, a página treino-caes.html funciona no navegador.',
    ] },
    { versao: '1.21.1', data: '2026-12-14', itens: [
      'Treinamento de cães saiu de dentro da operação: agora é um botão "Treinamento de cães" na tela de operações, e dá para usar sem criar nenhuma operação. É uma função como as outras: o administrador escolhe quem a vê em Responsáveis › Funções visíveis (o administrador vê sempre).',
    ] },
    { versao: '1.21.0', data: '2026-12-13', itens: [
      'Treinamento de cães (binômios): o item que estava "em breve" em Ferramentas › Integrações agora abre. Cadastro de cães (com drives, microchip e certificações) e de condutores, binômios com ranking, diário de treino com checklist antes da sessão e cronômetro com avisos de fadiga (15, 20 e 30 minutos), protocolos de 20 fases (detecção de restos humanos e rastreamento) com sugestão de avanço, locais de treino, agenda com calendário e meta semanal, exames simulados (básico em 3 níveis e avançado em 4 fases) com laudo e formação do condutor (cursos e competências). Os registros são seus e não dependem de uma operação aberta. Material de apoio ao treino: não é avaliação nem certificação oficial. Precisa da migração 089 no Supabase.',
    ] },
    { versao: '1.20.1', data: '2026-12-11', itens: [
      'Tutorial do painel só no primeiro acesso da pessoa: quem já usava o painel não vê mais, e quem já viu (ou dispensou) num aparelho não vê de novo em outro. No primeiro acesso ele só pergunta se você quer ver ("Ver tutorial" ou "Agora não"); em qualquer passo dá para fechar no ×, no "Pular tutorial" ou com Esc. Para ver de novo: Ferramentas › Ajustes › Tutorial do painel.',
    ] },
    { versao: '1.20.0', data: '2026-11-29', itens: [
      'Funções visíveis: o administrador escolhe o que cada responsável vê no painel (Responsáveis › pessoa › Funções visíveis): Completo, Busca (sem o SCI), Só acompanhar (mapa, mensagens, dashboard, IPO, relatórios…) ou Personalizado, marcando função por função. O administrador sempre vê tudo. Precisa da migração 088 no Supabase.',
      'Tutorial do painel: na primeira vez que você entra numa operação, a tela escurece e cada função principal fica acesa com a explicação. Dá para pular, voltar e rever quando quiser em Ferramentas › Ajustes › Tutorial do painel.',
      'Novo grupo "Integrações (em breve)" em Ferramentas: Trilhas do drone e Treinamento de cães (binômios).',
    ] },
    { versao: '1.19.0', data: '2026-11-28', itens: [
      'Operação esquecida aberta: se passar 7 dias sem nenhuma movimentação (ninguém mandando posição, mensagem, diário, setor, ponto, foto…), ela é encerrada sozinha. A data de encerramento é a da última movimentação, não a do dia em que encerrou. O painel avisa "Encerrada automaticamente" e dá para retomar normalmente. Precisa da migração 087 no Supabase.',
      'Correção importante: a limpeza diária voltou a nunca apagar dados de operação. Ao encerrar uma operação esquecida há 30 dias, ela podia marcar os dados como apagados.',
    ] },
    { versao: '1.18.3', data: '2026-11-22', itens: [
      'Detalhes da trilha ("Trilha de …") reorganizados: no topo os números principais em destaque (distância, duração, em movimento e parado) e uma barra com a proporção do tempo em movimento × parado; depois blocos separados de Ritmo e velocidade, Altitude (com o perfil) e Registro do GPS.',
    ] },
    { versao: '1.18.2', data: '2026-11-22', itens: [
      'SCI: "Mapa operacional e setores" agora abre dentro do próprio SCI, no quadro de conteúdo, com o topo e o menu do SCI no lugar. No quadro fica a tela completa da operação: mapa, lista de participantes e todas as ferramentas (Marcar ponto, Foto, Setor, Trilha, Régua, POA/POD, Dashboard, Mensagens, Convidar e o menu Ferramentas). Para sair do mapa, é só escolher outra seção no menu do SCI.',
    ] },
    { versao: '1.18.1', data: '2026-11-22', itens: [
      'SCI: "Mapa operacional e setores" agora abre a tela COMPLETA da operação, com todas as ferramentas (Marcar ponto, Foto, Setor, Trilha, Régua, POA/POD, Dashboard, Mensagens, Convidar, menu Ferramentas e a lista de participantes). O SCI continua ligado; a faixa "SCI · Voltar ao SCI" no rodapé volta para a página em que você estava.',
    ] },
    { versao: '1.18.0', data: '2026-11-22', itens: [
      'IA mais resistente: quando o Gemini está sobrecarregado (503) ou no limite de uso (429), o servidor tenta de novo sozinho, com espera crescente, e depois usa um modelo reserva. Enquanto isso, a tela mostra "tentando de novo". Se não der, a mensagem diz claramente se foi sobrecarga ou limite.',
      'Nova operação por voz: no formulário de Nova operação, "🎤 Preencher por voz" (no Chrome, Edge e no Android). Fale o que aconteceu; o texto aparece e dá para corrigir; a IA preenche os campos (endereço, natureza, solicitante, observação, vítimas) e marca em amarelo para você conferir. A operação só é criada quando você clicar em "Criar operação".',
    ] },
    { versao: '1.17.0', data: '2026-11-22', itens: [
      'SCI para qualquer operação (não só busca): no "Designar…" da equipe há "Designar só para a tarefa", sem escolher destino no mapa. Escreva para quê (ex.: "Corte de árvores") e, se quiser, onde (ex.: "Rua das Flores"). A equipe vai para "Designados" com "→ tarefa · local". Precisa da migração 086 no Supabase.',
      'Equipe designada para uma tarefa aparece como "Designada" também no briefing e nos recursos da equipe; tirar de "Designados" encerra a tarefa.',
    ] },
    { versao: '1.16.1', data: '2026-11-22', itens: [
      'Personalizar o IPO: novo bloco "Do relatório Final detalhado", com as partes do Final detalhado para incluir se quiser: resumo em números, situação e desfecho, fichas das vítimas com foto, responsáveis/grupos/pessoas em detalhe, setores um a um com mapa, encontros e relatos de campo, diário consolidado completo e probabilidades de busca (POA, POD, POS).',
    ] },
    { versao: '1.16.0', data: '2026-11-22', itens: [
      'SCI › Recursos: "Designar…" no cartão da equipe pergunta QUEM vai e PARA QUÊ. Marcando só parte das pessoas (ex.: 5 de 10), elas viram uma subequipe com o nome da tarefa (ex.: "Equipe Alfa · Margem do rio"), com o destino próprio, e o resto fica disponível na equipe de origem para outra tarefa.',
      'O cartão da equipe mostra quem está nela e, quando designada, "→ tarefa · destino". A subequipe mostra de qual equipe saiu e tem "Juntar à …" para devolver as pessoas. Arrastar para "Designados" também abre essa escolha.',
    ] },
    { versao: '1.15.0', data: '2026-11-22', itens: [
      'Personalizar o IPO (geral e diário): em Relatórios › Opções › "✎ Personalizar…" abre uma tela com tudo o que pode entrar no relatório (informe, mapas, participantes, trilhas, mapa de cada trilha e de cada setor, tabela dos setores, pontos, linha do tempo, fotos e observações). Já vem marcado o formato de sempre; é só marcar ou desmarcar.',
      'Ao lado, a prévia do PDF vai mostrando como o relatório fica, folha por folha, e dá para rolar. Os mapas e as fotos aparecem como caixas na prévia e são desenhados de verdade ao gerar.',
      'Dá para editar o texto direto na prévia: toque num texto, escreva e confirme. As edições e a escolha ficam guardadas neste aparelho para a operação, e "Gerar PDF" sai exatamente com elas.',
    ] },
    { versao: '1.14.5', data: '2026-11-21', itens: [
      'O selo ✎ das trilhas desenhadas acompanha o zoom: diminui ao afastar o mapa e some de longe, para não poluir. De perto, aparece no tamanho normal.',
    ] },
    { versao: '1.14.4', data: '2026-11-21', itens: [
      'Trilha desenhada no mapa (planejada ou percorrida) não é mais tracejada: aparece como a trilha de GPS, linha cheia com as setinhas de sentido. Para saber que foi desenhada, ela tem um selo ✎ no começo, e o balão diz "desenhada no mapa".',
    ] },
    { versao: '1.14.3', data: '2026-11-21', itens: [
      'IPO diário: nova caixa "Também um mapa de cada setor trabalhado" (em Opções, em qualquer modo: um dia, período ou tudo). Cada setor trabalhado no dia sai num mapa, em destaque, com as trilhas daquele dia, 3 por página.',
    ] },
    { versao: '1.14.2', data: '2026-11-21', itens: [
      'IPO diário de um período ou de tudo: o mapa de cada trilha e o mapa dos pontos de interesse viraram opção (caixas em "Opções"), como no IPO geral, para o PDF não ficar enorme. De um dia só, continuam saindo sempre.',
    ] },
    { versao: '1.14.1', data: '2026-11-21', itens: [
      'Arquivos baixados (relatórios e exportações) vão para Downloads só com o nome deles, sem o "app busca gbs - " na frente. Fica mais fácil de achar pelo nome.',
    ] },
    { versao: '1.14.0', data: '2026-11-21', itens: [
      'Relatórios em lista: no lugar da grade de cartões, uma lista agrupada (IPO, Acompanhamento, Fechamento da operação). Cada linha tem o ícone, o nome, uma frase curta e, à direita, Gerar e Guardados.',
      'Gerar já usa o padrão (o dia de hoje, por exemplo). Para escolher dia, período, mapas extras ou o comando, toque em "Opções" na própria linha.',
    ] },
    { versao: '1.13.4', data: '2026-11-21', itens: [
      'IPO diário igual ao geral: em cada dia, "Buscas preliminares" começa na página seguinte, o "Mapa do dia" e as "Fotos do dia" começam cada um numa página nova.',
      'IPO diário: "Militares do dia" virou "Participantes do dia", com todo mundo (militares, civis e responsáveis), o nome e a hora em que entrou no dia, em ordem.',
      'IPO diário: mapas de trilha menores (3 por página) e todas as fotos do dia (antes eram no máximo 6), 3 por linha, com data e hora, quem tirou, descrição e coordenada.',
    ] },
    { versao: '1.13.3', data: '2026-11-21', itens: [
      'Relatórios (IPO): nas perguntas de escolha (buscas preliminares, possibilidade de vida, imagens anexas…) sai só a resposta marcada, sem as outras opções em branco. Sem resposta, sai "Não apurado".',
    ] },
    { versao: '1.13.2', data: '2026-11-21', itens: [
      'IPO geral: páginas organizadas. "Buscas preliminares" começa sempre na 2ª página, e o "Mapa da operação" e as "Fotos da operação" começam cada um numa página nova.',
    ] },
    { versao: '1.13.1', data: '2026-11-21', itens: [
      'IPO geral: a tabela "Militares" virou "Participantes", com todo mundo que entrou na busca (militares, civis e responsáveis), o nome e a data e hora em que entrou, em ordem de entrada.',
    ] },
    { versao: '1.13.0', data: '2026-11-21', itens: [
      'Girar o mapa do painel com o mouse: segure Ctrl (⌘ no Mac) e arraste o mapa em volta do centro. Arrastar sem o Ctrl continua movendo o mapa.',
      'Girar com dois dedos (celular e tablet): torça os dedos na tela. Agora só começa a girar depois de uma torção clara, então dar zoom de pinça não gira o mapa sem querer.',
      'Soltando o mapa quase no norte, ele volta certinho para o norte para cima.',
    ] },
    { versao: '1.12.2', data: '2026-11-21', itens: [
      'Correção: depois de salvar o Editar operação (ou os ajustes de GPS), a tela Dados da operação continuava mostrando os dados antigos, parecendo que os recursos empregados (e o resto) não tinham sido salvos. Agora ela reabre já atualizada.',
    ] },
    { versao: '1.12.1', data: '2026-11-21', itens: [
      'Local da operação: agora dá para ter o ponto no mapa (ou a sua posição) E o endereço, os dois juntos. O endereço (cidade, município, região, referência) não apaga mais o ponto, e vai para o IPO como Localidade/Município/Região.',
      'Correção: em tela deitada (computador), alguns campos do Editar operação voltavam a ficar lado a lado; agora ficam sempre um embaixo do outro.',
    ] },
    { versao: '1.12.0', data: '2026-11-21', itens: [
      'IPO geral: os mapas de cada trilha e de cada setor ficaram menores, cabem 3 por página.',
      'IPO geral: nova página com todas as fotos da operação, 3 por linha, com data e hora, quem tirou e a descrição (como no relatório final), sem separar por dia.',
    ] },
    { versao: '1.11.1', data: '2026-11-21', itens: [
      'Relatórios: o IPO de cada dia agora se chama "IPO diário" (no cartão, no título do PDF e no nome do arquivo), para não confundir com o "IPO geral".',
    ] },
    { versao: '1.11.0', data: '2026-11-21', itens: [
      'Dados da operação refeito: uma ficha limpa, seção por seção (Ocorrência, Local, Solicitante, Busca, Procedimentos e recursos, Vítimas), com o rótulo à esquerda e o valor à direita. Mostra também pessoas perdidas, BMs, procedimentos, recursos e as vítimas. O que falta preencher aparece num aviso no topo.',
      'Editar operação: seções numeradas, com títulos e rótulos legíveis, opções em botões e atalhos no topo para pular direto para cada parte. As vítimas viraram mais uma seção do formulário.',
      'Correção: operação com o ponto no mapa (sem endereço escrito) não aparece mais como "Cadastro incompleto".',
    ] },
    { versao: '1.10.3', data: '2026-11-21', itens: [
      'Ficha da vítima: a foto também ficou dentro do formulário. A foto atual aparece ali, escolher outra a substitui e "Tirar a foto atual" a retira ao salvar. Saíram os botões separados de adicionar, trocar e tirar foto.',
    ] },
    { versao: '1.10.2', data: '2026-11-21', itens: [
      'Ficha da vítima: o último local visto agora faz parte do próprio formulário (ponto no mapa, coordenada digitada ou a sua posição, e a descrição). Acabou o botão separado "Cadastrar último local visto". Vale também ao cadastrar vítimas na criação da operação.',
    ] },
    { versao: '1.10.1', data: '2026-11-21', itens: [
      'Recursos empregados (Editar operação): a lista já vem com ABS BM 13629 (Rolândia), ABRESC BM 004 e ABRESC BM 005 (Canil Setorial 3° BBM). Escolha e clique em Adicionar.',
      'Não achou o recurso na lista? "Novo recurso na lista" cadastra um novo, que passa a aparecer nas próximas vezes (neste aparelho). Os já adicionados dá para editar ou remover.',
    ] },
    { versao: '1.10.0', data: '2026-11-21', itens: [
      'Novo relatório IPO geral, o primeiro da lista de Relatórios: o IPO da operação inteira, curto e sem separar por dia. Traz o informe completo (procedimentos, recursos empregados, efetivo, desdobramentos, órgãos), o mapa da operação, os militares, as trilhas e os pontos de interesse.',
      'No IPO geral dá para marcar, se quiser: um mapa de cada trilha, o mapa dos pontos de interesse e um mapa de cada setor.',
    ] },
    { versao: '1.9.1', data: '2026-11-21', itens: [
      'IPO e Diário: o mapa de cada trilha e o mapa dos pontos de interesse agora saem SEMPRE no relatório. As caixas para escolher foram retiradas.',
    ] },
    { versao: '1.9.0', data: '2026-11-21', itens: [
      'Editar operação refeito como um formulário de verdade: uma coluna só, seções em blocos (Identificação, Local, Ocorrência, Solicitante, Busca, Procedimentos e recursos), campos um embaixo do outro, sem grade.',
      'Nº de pessoas perdidas e BMs diretamente envolvidos agora têm a opção "Não apurado".',
      'Documento da vítima (CPF, RG ou outro) na ficha: escolha o tipo e digite o número. Vai para o IPO.',
      'Novo no formulário: procedimentos de busca realizados e recursos da corporação empregados. Escolha o recurso na lista (os cadastrados em Recursos), ou digite um que não esteja nela; dá para editar e remover os adicionados.',
      'O GPS e o alerta de permanência em setor saíram do formulário: ficam em Dados da operação › Ajustar GPS e alertas.',
    ] },
    { versao: '1.8.3', data: '2026-11-19', itens: [
      'O mapa dos pontos de interesse agora é opcional, como o mapa de cada trilha: marque "Também um mapa dos pontos de interesse" no IPO ou no Diário. A coordenada de cada ponto continua sempre na tabela.',
    ] },
    { versao: '1.8.2', data: '2026-11-19', itens: [
      'IPO: os pontos de interesse do dia ganham um mapa só com eles, numerados, e a tabela traz o número e a coordenada de cada ponto (além do tipo, nome e descrição).',
    ] },
    { versao: '1.8.1', data: '2026-11-19', itens: [
      'Quilômetros percorridos mais reais: o dashboard e os relatórios contam o TERRENO percorrido, em que cada pedaço de chão conta uma vez. Quem fica andando em volta do mesmo lugar, o grupo que anda junto e a ida e volta pelo mesmo caminho não multiplicam mais os quilômetros. A soma do que cada pessoa andou continua no dashboard, em letra menor.',
      'O km de cada pessoa no painel e no dashboard (ficha, lista de trilhas) também não soma de novo as voltas no mesmo lugar.',
    ] },
    { versao: '1.8.0', data: '2026-11-19', itens: [
      'Mapa do dia nos relatórios (IPO e Diário) mais perto: enquadra o local da operação e o que foi feito no dia num raio de 5 km, como o filtro do dia no painel.',
      'Trilha do relatório não liga mais os dois lados de uma falha de GPS: a linha sai em trechos (o risco reto atravessando o mapa sumiu).',
      'O mapa do dia não mostra mais os setores (podem ter sido criados em outros dias); o que foi feito no dia são as trilhas e os pontos.',
      'IPO mostra os pontos de interesse do dia (ex.: ponto de perigo) com nome e descrição curta, e as fotos tiradas no dia (até 6, pequenas).',
    ] },
    { versao: '1.7.3', data: '2026-11-19', itens: [
      'Falhas de GPS não aparecem mais no mapa (nem as marcas "Sem posições a partir daqui" nem o tracejado), no painel e na tela do participante. No painel, a pessoa ganha só um aviso "⚠ GPS" na lista e um texto na ficha com quantas falhas teve e a maior.',
      'Ponto solto (a trilha vai longe e volta: salto do GPS ou última posição ruim antes de uma falha) sai do desenho da trilha no mapa e nos relatórios: não risca mais o mapa nem estica o zoom. As posições continuam guardadas.',
    ] },
    { versao: '1.7.2', data: '2026-11-19', itens: [
      'Formulário do IPO (Dados da ocorrência) com TODOS os campos do modelo para preencher: natureza, início das operações, tipo de meio líquido, nome, sexo, idade, origem e documento da vítima (quando não há ficha de vítima), nº de pessoas perdidas e contexto do desaparecimento, além dos que já tinha. Antes esses campos só existiam em outras telas (ou nem existiam), por isso faltavam no relatório.',
    ] },
    { versao: '1.7.1', data: '2026-11-19', itens: [
      'IPO completo: o relatório e o texto do WhatsApp trazem TODOS os campos do modelo (unidade, RGO, natureza, localidade, início, meio líquido, coordenada, nº de pessoas perdidas, sexo/idade, nome e origem da vítima, desaparecimento, acionamento, buscas preliminares, possibilidade de vida, procedimentos, contexto, recursos, efetivo, desdobramentos, órgãos de apoio, imagens e responsável). O que não foi preenchido sai como "Não apurado" (antes o campo vazio simplesmente sumia).',
      'IPO de um dia = IPO acumulado até aquele dia, como no modelo: o efetivo e os desdobramentos trazem todos os dias até ali, e procedimentos, recursos e órgãos somam o que foi usado até ali. "Copiar IPO do dia" também.',
      'Natureza: sem a natureza do IPO, vale o tipo da operação.',
      'Mapa do dia centrado no local da operação: trilha ou ponto longe do local (quem estava longe da busca) não estica mais o zoom.',
    ] },
    { versao: '1.7.0', data: '2026-11-19', itens: [
      'Corrigido: os setores sumiam do mapa do painel (problema da rotação do mapa da versão 1.5.0). Setores, trilhas desenhadas, pontos e rótulos voltaram e giram junto com o mapa.',
      'IPO: o "Responsável pelas informações" agora é quem gerou o relatório; sem quem gerou, a linha não sai (nunca mais um nome guardado qualquer).',
      'Relatórios IPO e Diário: o MAPA DO DIA é padrão — trilhas, pontos e setores marcados daquele dia, com o zoom um pouco mais aberto. Saiu o mapa de cada setor (o setor mostra onde foi marcado; o que foi varrido está nas trilhas). Opcional: um mapa de cada trilha.',
      'Relatórios: trilha só conta quem tem linha desenhada no dia; sem trilha, sem setor ou sem ponto no dia, a seção (e o mapa) não aparecem. Saiu a seção "Setores varridos".',
      'Tela de Relatórios mais compacta: IPO e Diário lado a lado, com a data na mesma linha e uma única caixa para o mapa de cada trilha.',
    ] },
    { versao: '1.6.0', data: '2026-11-18', itens: [
      'Participante: botão 💾 Arquivos para exportar a própria trilha (GPX, KML, GeoJSON ou CSV) e mandar por WhatsApp/e-mail quando a conexão com os bombeiros falhar, e para importar um arquivo recebido (GPX, KML, KMZ, GeoJSON, CSV, AlpineQuest) que aparece no mapa e fica guardado para abrir sem internet. No aplicativo, o arquivo sai pela folha de compartilhar do Android ou vai para Downloads (precisa do APK novo).',
      'Participante: o mapa pode girar conforme o celular (Camadas › Girar o mapa conforme o celular, ou toque na bússola): a frente do aparelho fica para cima, para saber para onde está apontando.',
      'Painel: a rosa da bússola do mapa girava para o lado errado ao girar o mapa; corrigido.',
    ] },
    { versao: '1.5.0', data: '2026-11-18', itens: [
      'Painel do responsável: girar o mapa em 2D. Dois dedos no celular, Shift + roda do mouse no computador, ou os botões ↺ ↻ (15° cada) ao lado do botão de enquadrar. A bússola do canto gira junto e, tocada, volta o norte para cima. No celular, o menu ☰ Mapa tem "Girar o mapa" e "Norte para cima".',
    ] },
    { versao: '1.4.1', data: '2026-11-18', itens: [
      'Relatórios IPO e Diário: os mapas agora são caixas para marcar — mapa do dia (tudo junto), mapa de cada setor e mapa de cada trilha, em qualquer combinação (um, dois, os três ou nenhum).',
    ] },
    { versao: '1.4.0', data: '2026-11-18', itens: [
      'Relatórios IPO e Diário: na hora de gerar você escolhe os mapas — um mapa com tudo do dia, setor por setor, trilha por trilha (uma por pessoa) ou todos eles.',
    ] },
    { versao: '1.3.4', data: '2026-11-18', itens: [
      'Relatório Diário: um único mapa por dia, com o zoom pegando todos os setores trabalhados no dia, as trilhas e os pontos daquele dia. Saíram os mapas setor por setor.',
    ] },
    { versao: '1.3.3', data: '2026-11-18', itens: [
      'Relatório Diário: sem nenhum teto de mapas de setor. Todos os setores do dia saem com mapa.',
    ] },
    { versao: '1.3.2', data: '2026-11-18', itens: [
      'Relatório Diário: todos os setores trabalhados no dia ganham o bloco com mapa, sem limite por dia (antes só os 8 primeiros). Em períodos com muitos setores o mapa de cada um sai menor, para o arquivo não ficar pesado, mas nenhum setor fica sem mapa.',
    ] },
    { versao: '1.3.1', data: '2026-11-18', itens: [
      'Relatório Diário mais detalhado: trilhas do dia pessoa a pessoa (início, fim, tempo em campo, quilômetros e setores percorridos) e um bloco para cada setor trabalhado (situação, horários, equipes, responsável, observações, cronologia e mapa em satélite com as trilhas do dia).',
    ] },
    { versao: '1.3.0', data: '2026-11-18', itens: [
      'Dois relatórios separados: IPO (curto) e Diário (detalhado). Os dois podem ser de um dia, de um período ou de tudo até o momento, separados dia a dia.',
      'Relatório IPO: o informe do dia, os militares só com graduação e QRA, os setores varridos, as trilhas feitas (com o mapa em satélite) e os pontos de interesse do dia, de forma resumida.',
      'Relatório Diário: o detalhe de cada dia (IPO do dia, pessoas em campo, mapa, setores, encontros, diário completo e pontos).',
    ] },
    { versao: '1.2.1', data: '2026-11-18', itens: [
      'Os mapas dos relatórios (setores, mapa geral, dia) agora usam imagem de satélite no fundo, e não o mapa de ruas.',
    ] },
    { versao: '1.2.0', data: '2026-11-18', itens: [
      'Relatório da imprensa refeito: sem linha do tempo. Traz resumo, pessoa procurada (sem nome), como aconteceu, buscas realizadas e meios, estratégia e próximos passos, forças envolvidas (Bombeiros, voluntários e órgãos de apoio como PM, Guarda Municipal, Defesa Civil) e recursos empregados.',
      'No IPO (Dados da ocorrência › Para a imprensa) você escreve "Como aconteceu" e "Estratégia e próximos passos"; em branco, sai um texto padrão com os dados da operação.',
    ] },
    { versao: '1.1.1', data: '2026-11-17', itens: [
      'O IPO é um só: tudo fica no IPO (Diário). Os dados da ocorrência (natureza, vítima, local) estão no cartão do topo, com Copiar IPO; saiu o item separado "IPO · dados gerais" do menu.',
    ] },
    { versao: '1.1.0', data: '2026-11-17', itens: [
      'Tirar a localização de uma pessoa do mapa (ficha › ⋮ Mais › Tirar do mapa): para quem entrou de longe só para acompanhar ou testar. Some do mapa, da trilha e do link público; nada é apagado e dá para mostrar de novo. Se a pessoa entrar de novo na operação, volta ao mapa.',
    ] },
    { versao: '1.0.0', data: '2026-11-17', itens: [
      'Número da versão no painel, na página do participante e no aplicativo, com esta lista de novidades.',
      'IPO (Diário): o IPO de cada dia junto com o diário (o que foi feito, efetivo, procedimentos, recursos, apoio e situação para o dia seguinte).',
      'Relatório IPO (Diário) de um dia, de um período ou de tudo, separado dia a dia (pessoas, quilômetros, trilhas, setores e diário de cada dia).',
      'Retomar uma operação encerrada (com o motivo registrado no diário).',
      'Relatórios: um de comando (escolha o comando ou todos), Final, Final detalhado e imprensa mais completa, com o IPO dentro.',
    ] },
  ];

  function texto() { return 'Versão ' + NUMERO; }
  function dataBr(k) { var p = String(k || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : k; }
  var appVersao = null;   // versão do aplicativo Android instalado (quando a página roda dentro dele)

  function abrirNovidades() {
    var UI = raiz.UI;
    var linhas = NOVIDADES.map(function (v) {
      return { titulo: 'Versão ' + v.versao + ' · ' + dataBr(v.data) + (v.versao === NUMERO ? ' (esta)' : ''), itens: v.itens };
    });
    if (!UI || !UI.abrirModal) {
      raiz.alert(texto() + '\n\n' + linhas.map(function (l) { return l.titulo + '\n- ' + l.itens.join('\n- '); }).join('\n\n'));
      return;
    }
    var el = UI.el;
    var fechar = UI.abrirModal(el('div', { classe: 'form-padrao novidades' }, [
      el('h2', { id: 'modal-titulo', texto: texto() }),
      el('p', { classe: 'muted', texto: 'Atualizada em ' + dataBr(DATA) + '.' + (appVersao ? ' Aplicativo Android instalado: ' + appVersao + '.' : '') +
        ' Se alguém estiver com um número diferente, é só recarregar a página (ou abrir o aplicativo de novo).' }),
    ].concat(linhas.map(function (l) {
      return el('section', { classe: 'novidades-versao' }, [el('h3', { texto: l.titulo }), el('ul', null, l.itens.map(function (t) { return el('li', { texto: t }); }))]);
    })).concat([UI.rodape([el('button', { classe: 'btn', type: 'button', texto: 'Fechar', onclick: function () { fechar(); } })])])), { tamanho: 'largo', empilhar: true });
  }

  function preencher() {
    var alvos = document.querySelectorAll('[data-versao]');
    Array.prototype.forEach.call(alvos, function (no) {
      no.textContent = texto() + (appVersao ? ' · app ' + appVersao : '');
      if (!no.getAttribute('title')) no.setAttribute('title', 'Ver as novidades desta versão');
      if (!no.__versao) {
        no.__versao = true;
        no.addEventListener('click', function (ev) { ev.preventDefault(); abrirNovidades(); });
      }
    });
  }
  function iniciar() {
    preencher();
    var app = raiz.GBSApp;
    if (app && app.disponivel && app.info) {
      app.info().then(function (i) { if (i && i.versao) { appVersao = String(i.versao); preencher(); } }).catch(function () { /* sem a informação */ });
    }
  }

  var api = { numero: NUMERO, data: DATA, novidades: NOVIDADES, texto: texto, abrirNovidades: abrirNovidades, preencher: preencher };
  raiz.GBSVersao = api;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
