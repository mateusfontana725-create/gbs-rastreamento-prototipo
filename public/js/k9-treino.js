/* =====================================================================
 * k9-treino.js — Treinamento de cães (binômios): listas, regras e cálculos, sem tela (a tela está em k9-treino-tela.js).
 *   Baseado nas especificações dos aplicativos de treino de cães (diário HRD, protocolos de 20 fases, exames simulados).
 *   Os conteúdos (fases, critérios, prazos) são material de apoio ao treino: NÃO são norma oficial nem certificação.
 *   Correções em relação aos aplicativos de origem: resultado "Alerta correto (V+)" conta como acerto; minutos viram horas;
 *   a meta semanal conta dias de treino da semana (segunda a domingo); no exame, item obrigatório não aprovado reprova
 *   (no básico e no avançado); datas ficam em AAAA-MM-DD e a exportação em planilha protege contra fórmulas.
 *   Os registros ficam em k9_registros (migração 089): { id, tipo, dados }. Aqui só se limpa e se calcula.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  /* ---------- Listas ---------------------------------------------------- */
  var RACAS = ['Pastor Alemão', 'Pastor Belga Malinois', 'Labrador Retriever', 'Golden Retriever', 'Border Collie', 'Rottweiler', 'Bloodhound', 'Beagle',
    'Springer Spaniel Inglês', 'Pastor Holandês', 'Pastor Branco Suíço', 'Weimaraner', 'Braco Alemão', 'Cocker Spaniel Inglês', 'Husky Siberiano', 'SRD (sem raça definida)', 'Outra'];
  var CORPORACOES = ['Corpo de Bombeiros Militar', 'Polícia Civil', 'Polícia Militar', 'Polícia Federal', 'Guarda Municipal', 'Perícia Criminal', 'Defesa Civil', 'Organização Voluntária', 'Particular'];
  var ESPECIALIDADES_BINOMIO = ['HRD (restos mortais)', 'SAR venteiro', 'SAR rastreador', 'BREC / escombros', 'Aquático', 'Avalanche', 'Múltiplas'];
  var ESPECIALIDADES_CONDUTOR = ['Rastreamento / Mantrailing', 'Detecção de substâncias', 'Busca em escombros', 'Busca aquática', 'Busca em área selvagem', 'Múltiplas especialidades'];
  var PATENTES = ['Soldado', 'Cabo', 'Sargento', '1º Sargento', 'Subtenente', 'Aspirante', '2º Tenente', '1º Tenente', 'Capitão', 'Major', 'Tenente-Coronel', 'Coronel', 'Civil', 'Outro'];
  var ESTADOS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
  var FASES_FISIOLOGICAS = ['Filhote (até 6 meses)', 'Jovem (6–18 meses)', 'Adulto (18 meses–7 anos)', 'Sênior (acima de 7 anos)'];
  var MOTIVACOES = ['Brinquedo', 'Alimento', 'Aprovação social', 'Misto'];
  var PRONTIDOES = ['Em treinamento', 'Apto', 'Certificado', 'Afastado', 'Aposentado', 'Falecido'];

  var TIPOS_AMOSTRA = ['Pseudoscent (odor sintético)', 'Sangue humano', 'Ossos (fragmentos)', 'Dentes', 'Cabelo/unhas', 'Tecido adiposo', 'Decomposição avançada', 'Solo contaminado', 'Roupa com odor', 'Amostra de cadáver'];
  var AMBIENTES = ['Campo aberto', 'Mata fechada', 'Área urbana', 'Edificação', 'Escombros', 'Veículo', 'Água/margem', 'Subterrâneo', 'Noturno', 'Chuva/adverso'];
  var RESULTADOS_HRD = ['Alerta correto (V+)', 'Alerta incorreto (F+)', 'Sem alerta (F-)', 'Busca incompleta', 'Distração', 'Fadiga'];
  var RESULTADOS_RASTREAMENTO = ['Aprovado', 'Parcial', 'Reprovado'];
  var COMPORTAMENTOS = ['Farejamento intenso', 'Farejamento superficial', 'Alerta falso', 'Distração por estímulo externo', 'Fadiga olfativa', 'Recusa de busca', 'Busca sistemática', 'Busca aleatória',
    'Vocalização', 'Escavação', 'Circling (círculos)', 'Foco prolongado', 'Retorno ao condutor', 'Indicação espontânea'];
  var INDICACOES = ['Passiva — sentar', 'Passiva — deitar', 'Passiva — parar', 'Ativa — cavar', 'Ativa — morder/puxar', 'Ativa — latir', 'Ativa — arranhar', 'Foco visual', 'Nariz no ponto', 'Sem indicação clara'];
  var TERRENOS = ['Grama', 'Terra batida', 'Asfalto/concreto', 'Areia', 'Pedras/cascalho', 'Lama/barro', 'Folhagem', 'Escombros', 'Madeira', 'Água/margem'];
  var RELEVOS = ['Plano', 'Levemente inclinado', 'Acentuado (>15°)', 'Irregular', 'Depressão/vala', 'Morro/elevado'];
  var DIRECOES_VENTO = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO', 'Variável'];
  var TRILHAS = [['hrd', 'Detecção de restos humanos (HRD)'], ['rastreamento', 'Rastreamento (trilha de odor)']];

  // Checklist antes da sessão: os 14 obrigatórios precisam estar marcados para começar
  var CHECKLIST = [
    ['saude_geral', 'Saúde do cão', 'Cão sem sinais de doença, lesão ou dor', true],
    ['hidratacao', 'Saúde do cão', 'Cão hidratado (urinou nas últimas 2 h)', true],
    ['alimentacao', 'Saúde do cão', 'Última refeição há pelo menos 2 horas', true],
    ['temperatura', 'Saúde do cão', 'Temperatura corporal normal (38–39 °C)', false],
    ['patas', 'Saúde do cão', 'Patas sem ferimentos ou irritações', false],
    ['amostra_epi', 'Biossegurança', 'EPI em uso: luvas nitrílicas, máscara N95', true],
    ['amostra_recipiente', 'Biossegurança', 'Amostra em recipiente hermético identificado', true],
    ['amostra_validade', 'Biossegurança', 'Amostra dentro do prazo de uso (máx. 6 meses)', true],
    ['amostra_descarte', 'Biossegurança', 'Saco de descarte de risco biológico disponível', false],
    ['area_segura', 'Segurança da área', 'Área de busca vistoriada, sem riscos físicos', true],
    ['sem_publico', 'Segurança da área', 'Área isolada de pessoas e animais', true],
    ['clima_ok', 'Segurança da área', 'Condições climáticas adequadas (sem tempestade)', true],
    ['calor_extremo', 'Segurança da área', 'Temperatura ambiente abaixo de 32 °C', false],
    ['coleira', 'Equipamentos', 'Coleira de trabalho e guia de treinamento', true],
    ['agua_campo', 'Equipamentos', 'Água para o cão disponível no local', true],
    ['recompensa', 'Equipamentos', 'Recompensa (brinquedo/petisco) preparada', true],
    ['kit_aph', 'Equipamentos', 'Kit de primeiros socorros para cães disponível', false],
    ['condutor_foco', 'Condutor', 'Condutor descansado e focado', true],
    ['plano_sessao', 'Condutor', 'Plano da sessão definido (fase, objetivo, critério)', true],
    ['registro', 'Condutor', 'Material de registro disponível', false],
  ].map(function (c) { return { id: c[0], grupo: c[1], texto: c[2], obrigatorio: c[3] }; });

  // Protocolo de 20 fases para detecção de restos humanos (resumo de cada fase)
  var FASES_HRD = [
    ['Introdução ao odor', 'Apresentação do odor-alvo (odor sintético ou amostra real) em ambiente controlado. Reforço positivo imediato.'],
    ['Alerta passivo', 'Treino do comportamento de alerta (sentar/deitar) ao detectar o odor-alvo.'],
    ['Busca em área restrita', 'Área de 10 × 10 m com 1 esconderijo. Amostra visível e depois oculta.'],
    ['Busca em área ampliada', 'Área de 20 × 20 m, 1 a 2 esconderijos. Variação de altura (solo, elevado).'],
    ['Variação de substrato', 'Amostras em substratos diferentes: terra, concreto, madeira, vegetação.'],
    ['Busca em ambiente interno', 'Edificações, cômodos fechados, porões, sótãos.'],
    ['Busca em ambiente externo', 'Campo aberto, mata, área urbana. Variação de vento e temperatura.'],
    ['Amostras enterradas', 'Detecção de amostras enterradas a 15–30 cm de profundidade.'],
    ['Amostras submersas', 'Água parada e corrente. Técnica de varredura na margem.'],
    ['Múltiplos esconderijos', '3 a 5 esconderijos por área. O cão deve indicar todos antes de encerrar.'],
    ['Distratores olfativos', 'Odores distratores (comida, outros animais, produtos químicos).'],
    ['Busca noturna', 'Baixa luminosidade. Adaptação do condutor e do cão.'],
    ['Busca em escombros', 'Escombros simulados. Segurança do cão em superfícies instáveis.'],
    ['Busca em veículos', 'Carros, caminhões, contêineres. Varredura pelo perímetro.'],
    ['Amostras fragmentadas', 'Fragmentos ósseos, dentes, cabelo, sangue seco.'],
    ['Busca em área extensa', 'Mais de 1 hectare. Planejamento de setores e cobertura sistemática.'],
    ['Simulação de cena de crime', 'Cena simulada, em conjunto com a equipe de perícia.'],
    ['Busca em condições adversas', 'Chuva, calor extremo, vento forte. Adaptação do protocolo.'],
    ['Operação integrada', 'Trabalho com outras equipes (busca e resgate urbano, polícia, perícia).'],
    ['Avaliação de certificação', 'Simulado completo, avaliado por examinador externo.'],
  ].map(function (f, i) { return { numero: i + 1, nome: f[0], descricao: f[1] }; });

  var FASES_RASTREAMENTO = [
 {
  "numero": 1,
  "nome": "Autofiguração Visual",
  "etapa": "Etapa 1 — Autofiguração",
  "tipo": "FV (Figurante Visual)",
  "envelhecimento": "0 min",
  "distancia": "50m",
  "curvas": "0",
  "repeticoes": "4",
  "tempo": "20 min",
  "ambiente": "Campo aberto, sem distrações",
  "criterio": "Cão segue o figurante com motivação e sem hesitação em 4/4 tentativas",
  "obs": "O figurante deve ser visível durante todo o percurso. Recompensa imediata ao encontrar.",
  "dica": "Use o brinquedo ou petisco de maior valor para o cão. O objetivo é criar associação positiva com a busca."
 },
 {
  "numero": 2,
  "nome": "Figurante Visual Oculto",
  "etapa": "Etapa 1 — Autofiguração",
  "tipo": "FVO (Figurante Visual Oculto)",
  "envelhecimento": "0 min",
  "distancia": "50m",
  "curvas": "0",
  "repeticoes": "4",
  "tempo": "20 min",
  "ambiente": "Campo aberto com obstáculo simples",
  "criterio": "Cão encontra figurante oculto em 4/4 tentativas com motivação alta",
  "obs": "Figurante se oculta parcialmente (atrás de árvore, muro). Cão deve usar visão e olfato.",
  "dica": "O figurante pode fazer pequenos sons para ajudar o cão nas primeiras tentativas."
 },
 {
  "numero": 3,
  "nome": "Figurante Visual Oculto — Distância",
  "etapa": "Etapa 1 — Autofiguração",
  "tipo": "FVO (Figurante Visual Oculto)",
  "envelhecimento": "0 min",
  "distancia": "100m",
  "curvas": "0",
  "repeticoes": "5",
  "tempo": "30 min",
  "ambiente": "Campo aberto ou parque",
  "criterio": "Cão encontra figurante em 5/5 tentativas com indicação clara",
  "obs": "Aumentar distância gradualmente. Cão deve mostrar indicação ativa (latido ou sentar).",
  "dica": "Comece a introduzir o comando de busca (\"Busca!\", \"Find it!\") nesta fase."
 },
 {
  "numero": 4,
  "nome": "Introdução do Odor — Envelhecimento Mínimo",
  "etapa": "Etapa 2 — Introdução do Odor Específico",
  "tipo": "FOO (Figurante Oculto + Odor)",
  "envelhecimento": "1-5 min",
  "distancia": "100m",
  "curvas": "0",
  "repeticoes": "5",
  "tempo": "30 min",
  "ambiente": "Campo aberto, vento leve",
  "criterio": "Cão usa o artigo de odor para iniciar a busca e encontra figurante em 4/5",
  "obs": "Primeira apresentação do artigo de odor. Use técnica padrão: luvas, frasco de vidro. Artigo deve ser do figurante.",
  "dica": "Deixe o cão farejar o artigo por 3-5 segundos antes de liberar. Observe a mudança de comportamento ao capturar o odor."
 },
 {
  "numero": 5,
  "nome": "Envelhecimento 5-10 min com Curva",
  "etapa": "Etapa 2 — Introdução do Odor Específico",
  "tipo": "FOO",
  "envelhecimento": "5-10 min",
  "distancia": "150-300m",
  "curvas": "1 (90°)",
  "repeticoes": "1-2",
  "tempo": "30 min",
  "ambiente": "Campo com vegetação baixa",
  "criterio": "Cão negocia a curva sem perder o odor em 1/2 tentativas",
  "obs": "Primeira curva de 90°. Observe como o cão reage ao perder o odor na curva.",
  "dica": "Não ajude o cão na curva. Deixe-o resolver sozinho. A frustração controlada é parte do aprendizado."
 },
 {
  "numero": 6,
  "nome": "Envelhecimento 10-15 min",
  "etapa": "Etapa 2 — Introdução do Odor Específico",
  "tipo": "FOO",
  "envelhecimento": "10-15 min",
  "distancia": "200-400m",
  "curvas": "2 (90°)",
  "repeticoes": "1-2",
  "tempo": "30 min",
  "ambiente": "Misto: campo e área urbana leve",
  "criterio": "Cão completa trilha com 2 curvas de forma independente",
  "obs": "Introduzir variação de ambiente. Parte da trilha pode passar por área com mais distrações.",
  "dica": "Documente o comportamento do cão em cada curva. Observe se ele \"casta\" (circunda) ou \"corta\" (vai direto)."
 },
 {
  "numero": 7,
  "nome": "Envelhecimento 15-20 min",
  "etapa": "Etapa 2 — Introdução do Odor Específico",
  "tipo": "FOO",
  "envelhecimento": "15-20 min",
  "distancia": "400-600m",
  "curvas": "2 (90°)",
  "repeticoes": "1-2",
  "tempo": "30 min",
  "ambiente": "Área semiurbana",
  "criterio": "Cão mantém foco e completa trilha com confiança",
  "obs": "Aumentar distância e complexidade do ambiente. Incluir superfícies variadas.",
  "dica": "Observe a posição do focinho do cão. Focinho alto = odor aéreo. Focinho baixo = odor de solo."
 },
 {
  "numero": 8,
  "nome": "Envelhecimento 20-30 min",
  "etapa": "Etapa 2 — Introdução do Odor Específico",
  "tipo": "FOO",
  "envelhecimento": "20-30 min",
  "distancia": "600m-1km",
  "curvas": "3 (90°)",
  "repeticoes": "1-2",
  "tempo": "30 min",
  "ambiente": "Urbano e rural",
  "criterio": "Cão completa trilha de 1km com 3 curvas de forma independente",
  "obs": "Trilha pode cruzar ruas, calçadas e áreas com odores concorrentes.",
  "dica": "Esta é a fase de transição. O cão deve mostrar confiança no odor mesmo com distrações."
 },
 {
  "numero": 9,
  "nome": "Envelhecimento 1 hora",
  "etapa": "Etapa 3 — Envelhecimento Prolongado",
  "tipo": "FOO",
  "envelhecimento": "1 hora",
  "distancia": "400-600m",
  "curvas": "1 (90°)",
  "repeticoes": "1-2",
  "tempo": "30 min",
  "ambiente": "Campo aberto (reduzir complexidade)",
  "criterio": "Cão encontra figurante após 1h de envelhecimento",
  "obs": "Ao aumentar envelhecimento, reduzir temporariamente a distância e complexidade.",
  "dica": "Com 1h de envelhecimento, o odor já está mais disperso. O cão precisará trabalhar mais."
 },
 {
  "numero": 10,
  "nome": "Envelhecimento 2 horas",
  "etapa": "Etapa 3 — Envelhecimento Prolongado",
  "tipo": "FOO",
  "envelhecimento": "2 horas",
  "distancia": "400-600m",
  "curvas": "2 (90°)",
  "repeticoes": "1-2",
  "tempo": "30 min",
  "ambiente": "Misto",
  "criterio": "Cão completa trilha com 2h de envelhecimento",
  "obs": "Temperatura e umidade afetam significativamente o odor com 2h. Treinar em condições variadas.",
  "dica": "Registre temperatura, umidade e vento. Esses dados são essenciais para entender o comportamento do cão."
 },
 {
  "numero": 11,
  "nome": "Envelhecimento 4 horas",
  "etapa": "Etapa 3 — Envelhecimento Prolongado",
  "tipo": "FOO",
  "envelhecimento": "4 horas",
  "distancia": "400-600m",
  "curvas": "2 (90°)",
  "repeticoes": "1-2",
  "tempo": "45 min",
  "ambiente": "Variado",
  "criterio": "Cão encontra figurante após 4h de envelhecimento",
  "obs": "Com 4h, o odor pode ter migrado significativamente. Observe como o cão lida com o \"cone de odor\" deslocado.",
  "dica": "Evite treinar com vento forte nesta fase. O odor se dispersa muito rapidamente."
 },
 {
  "numero": 12,
  "nome": "Envelhecimento 8 horas",
  "etapa": "Etapa 3 — Envelhecimento Prolongado",
  "tipo": "FOO",
  "envelhecimento": "8 horas",
  "distancia": "600m-1km",
  "curvas": "2 (90°)",
  "repeticoes": "1",
  "tempo": "60 min",
  "ambiente": "Variado",
  "criterio": "Cão encontra figurante após 8h de envelhecimento",
  "obs": "Treinar em diferentes horários do dia (manhã, tarde, noite) para expor o cão a variações de temperatura.",
  "dica": "O cão pode demorar mais para \"capturar\" o odor. Seja paciente. Não interfira."
 },
 {
  "numero": 13,
  "nome": "Envelhecimento 12 horas",
  "etapa": "Etapa 4 — Envelhecimento Avançado",
  "tipo": "FOO",
  "envelhecimento": "12 horas",
  "distancia": "1-1,5km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "60 min",
  "ambiente": "Urbano e rural",
  "criterio": "Cão completa trilha de 1,5km com 12h de envelhecimento",
  "obs": "Introduzir trilhas que cruzam áreas com alto tráfego de pessoas.",
  "dica": "Com 12h, o odor pode ter cruzado com outros odores humanos. O cão deve discriminar o odor específico."
 },
 {
  "numero": 14,
  "nome": "Envelhecimento 16 horas",
  "etapa": "Etapa 4 — Envelhecimento Avançado",
  "tipo": "FOO",
  "envelhecimento": "16 horas",
  "distancia": "1-2km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "90 min",
  "ambiente": "Variado com distrações",
  "criterio": "Cão discrimina odor específico em ambiente com múltiplos odores humanos",
  "obs": "Teste de discriminação: outras pessoas devem ter passado pela área após o figurante.",
  "dica": "Esta fase testa a verdadeira capacidade de discriminação olfativa. O cão deve ignorar odores de outras pessoas."
 },
 {
  "numero": 15,
  "nome": "Envelhecimento 24 horas",
  "etapa": "Etapa 4 — Envelhecimento Avançado",
  "tipo": "FOO",
  "envelhecimento": "24 horas",
  "distancia": "1,5-2km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "90 min",
  "ambiente": "Misto com chuva leve se possível",
  "criterio": "Cão encontra figurante após 24h, incluindo condições climáticas adversas",
  "obs": "Treinar com chuva leve é ideal. A umidade potencializa o odor. Chuva forte lava o odor.",
  "dica": "Após chuva, o odor pode estar concentrado em pontos baixos. Observe o comportamento do cão."
 },
 {
  "numero": 16,
  "nome": "Envelhecimento 36 horas",
  "etapa": "Etapa 4 — Envelhecimento Avançado",
  "tipo": "FOO",
  "envelhecimento": "36 horas",
  "distancia": "2-3km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "120 min",
  "ambiente": "Urbano complexo",
  "criterio": "Cão completa trilha urbana de 2km com 36h de envelhecimento",
  "obs": "Trilha deve incluir: asfalto, calçada, parque, área comercial.",
  "dica": "Em ambiente urbano, o odor pode \"escalar\" prédios e \"viajar\" por correntes de ar entre edifícios."
 },
 {
  "numero": 17,
  "nome": "Envelhecimento 48 horas",
  "etapa": "Etapa 5 — Nível Operacional",
  "tipo": "FOO",
  "envelhecimento": "48 horas",
  "distancia": "2-3km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "120 min",
  "ambiente": "Operacional variado",
  "criterio": "Cão encontra figurante após 48h em ambiente operacional",
  "obs": "Simular condições reais de operação. Equipe completa, equipamentos, comunicação.",
  "dica": "Nesta fase, o cão está próximo do nível operacional. Comece a treinar com equipe completa."
 },
 {
  "numero": 18,
  "nome": "Envelhecimento 56 horas",
  "etapa": "Etapa 5 — Nível Operacional",
  "tipo": "FOO",
  "envelhecimento": "56 horas",
  "distancia": "2-3km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "120 min",
  "ambiente": "Noturno e diurno",
  "criterio": "Cão trabalha eficientemente em condições noturnas",
  "obs": "Treinar à noite. Temperatura mais baixa e umidade mais alta potencializam o odor.",
  "dica": "Cães trabalham melhor à noite. Menos distrações visuais, mais foco no olfato."
 },
 {
  "numero": 19,
  "nome": "Envelhecimento 64 horas",
  "etapa": "Etapa 5 — Nível Operacional",
  "tipo": "FOO",
  "envelhecimento": "64 horas",
  "distancia": "2-3km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "150 min",
  "ambiente": "Simulação operacional completa",
  "criterio": "Binômio completa simulação operacional com sucesso",
  "obs": "Simulação completa: ULV, briefing, busca, encontro, relatório.",
  "dica": "Documente tudo. Este é o pré-teste para a certificação operacional."
 },
 {
  "numero": 20,
  "nome": "Envelhecimento 72 horas — Nível Operacional",
  "etapa": "Etapa 5 — Nível Operacional",
  "tipo": "FOO",
  "envelhecimento": "72 horas",
  "distancia": "2-3km",
  "curvas": "3 (90°)",
  "repeticoes": "1",
  "tempo": "150 min",
  "ambiente": "Operacional real ou simulado",
  "criterio": "Cão encontra figurante após 72h. Binômio apto para operações reais.",
  "obs": "Conclusão do protocolo. Cão certificado para operações com envelhecimento de até 72h.",
  "dica": "Parabéns! Ao concluir esta fase, o binômio está pronto para operações reais. Mantenha treinos semanais para manter o condicionamento."
 }
];

  // Exame simulado básico (3 níveis). Peso soma ao total; "obrigatorio" reprova se não aprovado.
  var NIVEIS_EXAME = [
    { id: 'I', nome: 'Nível I (básico)', limite_s: 900, nota_minima: 70, criterios: [
      ['L1_1', 'Cão demonstra interesse e motivação para o trabalho', 1, 10], ['L1_2', 'Condutor faz o briefing correto antes da busca', 1, 8],
      ['L1_3', 'Cão trabalha em área de 200 m² em até 15 minutos', 1, 15], ['L1_4', 'Cão faz indicação passiva clara e sustentada (mín. 5 s)', 1, 20],
      ['L1_5', 'Condutor lê e comunica a indicação corretamente', 1, 15], ['L1_6', 'Amostra com envelhecimento mínimo de 24 h', 0, 10],
      ['L1_7', 'Cão não se distrai com estímulos externos (pessoas, animais)', 0, 8], ['L1_8', 'Condutor mantém o controle do cão durante toda a avaliação', 1, 14]] },
    { id: 'II', nome: 'Nível II (intermediário)', limite_s: 1200, nota_minima: 70, criterios: [
      ['L2_1', 'Cão trabalha em área de 500 m² em até 20 minutos', 1, 15], ['L2_2', 'Amostra com envelhecimento mínimo de 72 h', 1, 10],
      ['L2_3', 'Ambiente com distrações (outros odores, ruídos)', 0, 8], ['L2_4', 'Cão localiza amostra enterrada a até 30 cm de profundidade', 1, 20],
      ['L2_5', 'Indicação passiva sustentada em solo irregular', 1, 15], ['L2_6', 'Condutor não auxilia o cão durante a busca', 1, 12],
      ['L2_7', 'Cão volta ao trabalho após distração sem comando adicional', 0, 8], ['L2_8', 'Resultado comunicado ao avaliador em até 30 segundos', 1, 12]] },
    { id: 'III', nome: 'Nível III (avançado)', limite_s: 1500, nota_minima: 70, criterios: [
      ['L3_1', 'Cão trabalha em área de 1000 m² em até 25 minutos', 1, 15], ['L3_2', 'Amostra com envelhecimento mínimo de 7 dias', 1, 10],
      ['L3_3', 'Ambiente urbano ou estrutura colapsada', 1, 12], ['L3_4', 'Cão localiza amostra em ambiente aquático (margem)', 0, 10],
      ['L3_5', 'Várias amostras: o cão indica todas sem falso positivo', 1, 20], ['L3_6', 'Condutor faz relatório verbal completo ao avaliador', 1, 13],
      ['L3_7', 'Cão trabalha em condições adversas (chuva, calor, noite)', 0, 8], ['L3_8', 'Binômio mostra comunicação fluida e eficiente', 1, 12]] },
  ].map(function (n) {
    return { id: n.id, nome: n.nome, limite_s: n.limite_s, nota_minima: n.nota_minima,
      criterios: n.criterios.map(function (c) { return { id: c[0], texto: c[1], obrigatorio: !!c[2], peso: c[3] }; }) };
  });

  // Exame avançado em 4 fases (35 minutos no total)
  var FASES_EXAME_AVANCADO = [
    { id: 'fase1', nome: 'Preparação e briefing', duracao_s: 300, criterios: [
      ['f1_1', 'Condutor apresentou a documentação do binômio', 1, 5], ['f1_2', 'Cão em condição física adequada', 1, 10], ['f1_3', 'EPI em uso pelo condutor', 1, 5],
      ['f1_4', 'Amostra apresentada corretamente ao avaliador', 1, 10], ['f1_5', 'Condutor conhece o protocolo HRD', 0, 5]] },
    { id: 'fase2', nome: 'Busca em área aberta', duracao_s: 900, criterios: [
      ['f2_1', 'Cão cobre sistematicamente toda a área designada', 1, 15], ['f2_2', 'Condutor mantém o controle sem interferir no trabalho do cão', 1, 10],
      ['f2_3', 'Cão em busca ativa (farejamento)', 1, 15], ['f2_4', 'Indicação clara e sustentada na fonte', 1, 20],
      ['f2_5', 'Condutor reconhece e confirma a indicação corretamente', 1, 15], ['f2_6', 'Nenhum alerta falso (F+)', 0, 10]] },
    { id: 'fase3', nome: 'Busca em área confinada', duracao_s: 600, criterios: [
      ['f3_1', 'Cão entra e trabalha em espaço confinado sem hesitar', 1, 15], ['f3_2', 'Indicação precisa em local de difícil acesso', 1, 20],
      ['f3_3', 'Condutor adapta a técnica ao ambiente confinado', 0, 10], ['f3_4', 'Cão sem sinais de estresse excessivo', 1, 10]] },
    { id: 'fase4', nome: 'Debrief e avaliação final', duracao_s: 300, criterios: [
      ['f4_1', 'Condutor apresenta relato preciso da sessão', 0, 5], ['f4_2', 'Cão recebe recompensa adequada após o trabalho', 1, 5], ['f4_3', 'Condutor identifica pontos de melhoria', 0, 5]] },
  ].map(function (f) {
    return { id: f.id, nome: f.nome, duracao_s: f.duracao_s,
      criterios: f.criterios.map(function (c) { return { id: c[0], texto: c[1], obrigatorio: !!c[2], peso: c[3] }; }) };
  });
  var NOTA_MINIMA_AVANCADO = 70;
  var ENTIDADES = ['LIGABOM', 'SENABOM', 'IRO', 'NASAR', 'ISAR', 'Particular'];

  var TIPOS_AGENDA = ['Treinamento HRD', 'Rastreamento', 'Obediência', 'Condicionamento físico', 'Avaliação/teste', 'Revisão veterinária', 'Vacina/saúde', 'Outro'];
  var LEMBRETES = [[0, 'Sem lembrete'], [30, '30 min antes'], [60, '1 h antes'], [120, '2 h antes'], [1440, '1 dia antes']];
  var AMBIENTES_LOCAL = ['Urbano', 'Rural', 'Mata', 'Aquático', 'Industrial', 'Residencial', 'Cemitério', 'Outro'];
  var DIFICULDADES = ['Fácil', 'Moderado', 'Difícil', 'Extremo'];
  var NIVEIS_CURSO = ['Básico', 'Intermediário', 'Avançado', 'Especialização'];
  var NIVEIS_COMPETENCIA = ['Não avaliado', 'Iniciante', 'Básico', 'Intermediário', 'Avançado', 'Especialista'];
  var COMPETENCIAS_PADRAO = ['Obediência básica e controle do cão', 'Leitura do comportamento de alerta', 'Técnica de busca em área aberta', 'Técnica de busca em ambiente fechado',
    'Técnica de busca em escombros', 'Técnica de busca aquática (borda/barco)', 'Busca noturna com iluminação', 'Interpretação de variáveis ambientais', 'Registro e documentação de missões',
    'Cadeia de custódia e pericial', 'Primeiros socorros para cães', 'Descontaminação K9', 'Comunicação em operações (SCI)', 'Uso de GPS e cartografia', 'Condicionamento físico do cão'];

  /* ---------- Utilidades ------------------------------------------------ */
  function txt(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max || 200); }
  function num(v, min, max, padrao) {
    if (v === '' || v == null) return padrao == null ? null : padrao;
    var n = Number(String(v).replace(',', '.'));
    if (!isFinite(n)) return padrao == null ? null : padrao;
    if (min != null && n < min) n = min;
    if (max != null && n > max) n = max;
    return n;
  }
  function dd(n) { return (n < 10 ? '0' : '') + n; }
  function isoDe(d) { return d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate()); }
  function hojeIso(agora) { return isoDe(agora ? new Date(agora) : new Date()); }
  // Aceita AAAA-MM-DD ou DD/MM/AAAA e só devolve datas que existem
  function dataValida(v) {
    var s = String(v == null ? '' : v).trim(), m, a, me, di;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) { a = +m[1]; me = +m[2]; di = +m[3]; }
    else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { a = +m[3]; me = +m[2]; di = +m[1]; }
    else return '';
    var d = new Date(a, me - 1, di);
    if (d.getFullYear() !== a || d.getMonth() !== me - 1 || d.getDate() !== di || a < 1990 || a > 2100) return '';
    return a + '-' + dd(me) + '-' + dd(di);
  }
  function dataBR(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || ''); }
  function horaValida(v) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim()); return m && +m[1] < 24 && +m[2] < 60 ? dd(+m[1]) + ':' + m[2] : ''; }
  function emLista(v, lista, padrao) { return lista.indexOf(v) !== -1 ? v : padrao; }
  function listaDe(v, lista, max) {
    var s = Array.isArray(v) ? v : [], r = [];
    s.forEach(function (x) { if (lista.indexOf(x) !== -1 && r.indexOf(x) === -1) r.push(x); });
    return r.slice(0, max || 30);
  }
  function idadeTexto(nasc, agora) {
    var d = dataValida(nasc);
    if (!d) return '';
    var a = new Date(d + 'T12:00:00'), h = agora ? new Date(agora) : new Date();
    var meses = (h.getFullYear() - a.getFullYear()) * 12 + h.getMonth() - a.getMonth() - (h.getDate() < a.getDate() ? 1 : 0);
    if (meses < 0) return '';
    if (meses < 24) return meses + (meses === 1 ? ' mês' : ' meses');
    var anos = Math.floor(meses / 12), r = meses % 12;
    return anos + ' anos' + (r ? ' e ' + r + (r === 1 ? ' mês' : ' meses') : '');
  }
  // Para planilha: texto que começa com = + - @ vira texto (protege contra fórmula) e aspas dobradas
  function celulaCsv(v) {
    var s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
    if (/^[=+\-@\t]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  /* ---------- Limpeza dos registros ------------------------------------- */
  function normalizarCao(d) {
    d = d || {};
    return {
      nome: txt(d.nome, 80), raca: txt(d.raca, 60) || 'SRD (sem raça definida)', sexo: emLista(d.sexo, ['Macho', 'Fêmea'], 'Macho'),
      nascimento: dataValida(d.nascimento), peso_kg: num(d.peso_kg, 0.5, 120), fase_fisiologica: emLista(d.fase_fisiologica, FASES_FISIOLOGICAS, FASES_FISIOLOGICAS[2]),
      drive_alimento: num(d.drive_alimento, 0, 10, 5), drive_brinquedo: num(d.drive_brinquedo, 0, 10, 5), drive_aprovacao: num(d.drive_aprovacao, 0, 10, 5),
      motivacao: emLista(d.motivacao, MOTIVACOES, 'Brinquedo'), microchip: txt(d.microchip, 15).replace(/\D/g, ''), tatuagem: txt(d.tatuagem, 30), registro: txt(d.registro, 40),
      pelagem: txt(d.pelagem, 40), prontidao: emLista(d.prontidao, PRONTIDOES, 'Em treinamento'), motivo_falecimento: d.prontidao === 'Falecido' ? txt(d.motivo_falecimento, 300) : '',
      fase_hrd: num(d.fase_hrd, 1, 21, 1), fase_rastreamento: num(d.fase_rastreamento, 1, 21, 1), observacoes: txt(d.observacoes, 1000),
      certificacoes: (Array.isArray(d.certificacoes) ? d.certificacoes : []).map(function (c) {
        return { tipo: txt(c && c.tipo, 80), orgao: txt(c && c.orgao, 80), data: dataValida(c && c.data), validade: dataValida(c && c.validade), nivel: txt(c && c.nivel, 40) };
      }).filter(function (c) { return c.tipo; }).slice(0, 30),
    };
  }
  function normalizarCondutor(d) {
    d = d || {};
    return {
      nome: txt(d.nome, 80), patente: emLista(d.patente, PATENTES, ''), unidade: txt(d.unidade, 80), estado: emLista(d.estado, ESTADOS, ''), cidade: txt(d.cidade, 60),
      matricula: txt(d.matricula, 30), corporacao: txt(d.corporacao, 60), especialidade: emLista(d.especialidade, ESPECIALIDADES_CONDUTOR, ''),
      anos_experiencia: num(d.anos_experiencia, 0, 60), certificacoes: (Array.isArray(d.certificacoes) ? d.certificacoes : []).map(function (x) { return txt(x, 80); }).filter(Boolean).slice(0, 30),
      observacoes: txt(d.observacoes, 1000), ativo: d.ativo !== false,
    };
  }
  function normalizarBinomio(d) {
    d = d || {};
    return { cao_id: txt(d.cao_id, 60), condutor_id: txt(d.condutor_id, 60), cao_nome: txt(d.cao_nome, 80), condutor_nome: txt(d.condutor_nome, 80),
      especialidade: emLista(d.especialidade, ESPECIALIDADES_BINOMIO, ESPECIALIDADES_BINOMIO[0]), inicio: dataValida(d.inicio) || hojeIso(), fim: dataValida(d.fim),
      ativo: d.ativo !== false && !dataValida(d.fim), observacoes: txt(d.observacoes, 600) };
  }
  function normalizarSessao(d) {
    d = d || {};
    var trilha = emLista(d.trilha, TRILHAS.map(function (t) { return t[0]; }), 'hrd');
    var resultados = trilha === 'hrd' ? RESULTADOS_HRD : RESULTADOS_RASTREAMENTO;
    var chk = {};
    CHECKLIST.forEach(function (c) { if (d.checklist && d.checklist[c.id] === true) chk[c.id] = true; });
    return {
      data: dataValida(d.data) || hojeIso(), hora: horaValida(d.hora), cao: txt(d.cao, 80), cao_id: txt(d.cao_id, 60), condutor: txt(d.condutor, 80), trilha: trilha,
      fase: num(d.fase, 1, 20, 1), amostra: emLista(d.amostra, TIPOS_AMOSTRA, TIPOS_AMOSTRA[0]), ambiente: emLista(d.ambiente, AMBIENTES, AMBIENTES[0]),
      resultado: emLista(d.resultado, resultados, resultados[0]), duracao_min: num(d.duracao_min, 0, 600), notas: txt(d.notas, 1000),
      temperatura: num(d.temperatura, -30, 60), umidade: num(d.umidade, 0, 100), vento: num(d.vento, 0, 200), direcao_vento: emLista(d.direcao_vento, DIRECOES_VENTO, ''),
      terreno: emLista(d.terreno, TERRENOS, ''), relevo: emLista(d.relevo, RELEVOS, ''), envelhecimento_min: num(d.envelhecimento_min, 0, 100000), distancia_m: num(d.distancia_m, 0, 100000),
      local_id: txt(d.local_id, 60), local_nome: txt(d.local_nome, 80), checklist: chk, comportamentos: listaDe(d.comportamentos, COMPORTAMENTOS), indicacoes: listaDe(d.indicacoes, INDICACOES),
    };
  }
  function normalizarLocal(d) {
    d = d || {};
    return { nome: txt(d.nome, 80), descricao: txt(d.descricao, 600), endereco: txt(d.endereco, 120), cidade: txt(d.cidade, 60), estado: emLista(d.estado, ESTADOS, 'PR'),
      latitude: num(d.latitude, -90, 90), longitude: num(d.longitude, -180, 180), ambiente: emLista(d.ambiente, AMBIENTES_LOCAL, 'Rural'), dificuldade: emLista(d.dificuldade, DIFICULDADES, 'Moderado'),
      area_m2: num(d.area_m2, 0, 1e9), acesso_veicular: !!d.acesso_veicular, agua: !!d.agua, sombra: !!d.sombra, autorizacao: !!d.autorizacao, contato: txt(d.contato, 120),
      observacoes: txt(d.observacoes, 600), avaliacao: num(d.avaliacao, 1, 5, 3), visitas: num(d.visitas, 0, 100000, 0), ultima_visita: dataValida(d.ultima_visita) };
  }
  function normalizarAgenda(d) {
    d = d || {};
    return { data: dataValida(d.data), hora: horaValida(d.hora) || '08:00', tipo: emLista(d.tipo, TIPOS_AGENDA, TIPOS_AGENDA[0]), fase: num(d.fase, 1, 20), cao_nome: txt(d.cao_nome, 80),
      local: txt(d.local, 100), observacoes: txt(d.observacoes, 400), lembrete_min: [0, 30, 60, 120, 1440].indexOf(Number(d.lembrete_min)) !== -1 ? Number(d.lembrete_min) : 60, concluida: !!d.concluida };
  }
  function normalizarCurso(d) {
    d = d || {};
    return { nome: txt(d.nome, 120), instituicao: txt(d.instituicao, 100), nivel: emLista(d.nivel, NIVEIS_CURSO, 'Básico'), carga_horas: Math.round(num(d.carga_horas, 0, 5000, 0)),
      inicio: dataValida(d.inicio), conclusao: dataValida(d.conclusao), certificado: !!d.certificado, observacoes: txt(d.observacoes, 400), condutor_id: txt(d.condutor_id, 60) };
  }
  function normalizarCompetencia(d) {
    d = d || {};
    return { competencia: txt(d.competencia, 120), nivel: emLista(d.nivel, NIVEIS_COMPETENCIA, 'Não avaliado'), data: dataValida(d.data), avaliador: txt(d.avaliador, 80), observacoes: txt(d.observacoes, 400), condutor_id: txt(d.condutor_id, 60) };
  }
  function normalizarConfig(d) {
    d = d || {};
    return { cao_ativo: txt(d.cao_ativo, 60), meta_semanal: Math.round(num(d.meta_semanal, 1, 7, 3)) };
  }

  /* ---------- Resultados e estatísticas -------------------------------- */
  function ehPositivo(r) { return /^(Alerta correto|Aprovado)/.test(String(r || '')); }
  function ehNegativo(r) { return /^(Alerta incorreto|Sem alerta|Reprovado)/.test(String(r || '')); }
  function pct(a, b) { return b > 0 ? Math.round(a / b * 100) : 0; }

  function estatisticas(sessoes) {
    var total = sessoes.length, pos = 0, neg = 0, min = 0, comDur = 0, faseMax = 0, amb = {}, ultima = '';
    sessoes.forEach(function (s) {
      var d = s.dados || s;
      if (ehPositivo(d.resultado)) pos++;
      if (ehNegativo(d.resultado)) neg++;
      if (d.duracao_min > 0) { min += d.duracao_min; comDur++; }
      if (d.fase > faseMax) faseMax = d.fase;
      if (d.ambiente) amb[d.ambiente] = (amb[d.ambiente] || 0) + 1;
      if (d.data && d.data > ultima) ultima = d.data;
    });
    var topo = Object.keys(amb).sort(function (a, b) { return amb[b] - amb[a] || (a < b ? -1 : 1); })[0] || '';
    return { total: total, positivas: pos, negativas: neg, taxa: pct(pos, total), horas: Math.round(min / 60 * 10) / 10, minutos: min,
      duracao_media: comDur ? Math.round(min / comDur) : 0, fase_maxima: faseMax, ambiente_top: topo, ultima: ultima };
  }

  // Sessões de um cão: pelo ID; sem ID (texto livre), pelo nome igual
  function sessoesDoCao(sessoes, cao) {
    return sessoes.filter(function (s) {
      var d = s.dados || s;
      return d.cao_id ? d.cao_id === cao.id : txt(d.cao).toLowerCase() === txt(cao.dados ? cao.dados.nome : cao.nome).toLowerCase();
    });
  }

  function checklistPendentes(marcados) {
    return CHECKLIST.filter(function (c) { return c.obrigatorio && !(marcados && marcados[c.id]); });
  }
  function checklistPercentual(marcados) {
    var n = CHECKLIST.filter(function (c) { return marcados && marcados[c.id]; }).length;
    return Math.round(n / CHECKLIST.length * 100);
  }

  // Progresso na fase: pelo menos 3 sessões da fase e 80% de acertos nas últimas 5 (sugestão de avanço; quem decide é o condutor)
  function progressoFase(sessoes, trilha, fase) {
    var da = sessoes.map(function (s) { return s.dados || s; }).filter(function (d) { return (d.trilha || 'hrd') === trilha && Number(d.fase) === fase; })
      .sort(function (a, b) { return (b.data + (b.hora || '')) < (a.data + (a.hora || '')) ? -1 : 1; });
    var ultimas = da.slice(0, 5), acertos = ultimas.filter(function (d) { return ehPositivo(d.resultado); }).length;
    var seguidas = 0;
    for (var i = 0; i < da.length && ehPositivo(da[i].resultado); i++) seguidas++;
    var taxa = pct(acertos, ultimas.length);
    var pronto = trilha === 'rastreamento' ? seguidas >= 2 : (ultimas.length >= 3 && taxa >= 80);
    return { sessoes: da.length, consideradas: ultimas.length, acertos: acertos, taxa: taxa, seguidas: seguidas, pronto: pronto,
      regra: trilha === 'rastreamento' ? 'duas sessões aprovadas seguidas' : 'ao menos 3 sessões na fase e 80% de acertos nas últimas 5' };
  }

  /* ---------- Exames ---------------------------------------------------- */
  // resultados: { idCriterio: true|false } (ausente = não avaliado). Nota = pesos aprovados / pesos totais.
  function notaCriterios(criterios, resultados) {
    var tot = 0, ok = 0, pend = [], reprov = [];
    criterios.forEach(function (c) {
      tot += c.peso;
      var r = resultados ? resultados[c.id] : undefined;
      if (r === true) ok += c.peso;
      if (c.obrigatorio && r !== true) (r === false ? reprov : pend).push(c.id);
    });
    return { nota: tot ? Math.round(ok / tot * 100) : 0, pendentes: pend, reprovados: reprov, avaliados: criterios.filter(function (c) { return resultados && typeof resultados[c.id] === 'boolean'; }).length, total: criterios.length };
  }
  function resultadoExameBasico(nivel, resultados) {
    var n = NIVEIS_EXAME.filter(function (x) { return x.id === nivel; })[0] || NIVEIS_EXAME[0];
    var c = notaCriterios(n.criterios, resultados);
    var obrigatoriosOk = !c.pendentes.length && !c.reprovados.length;
    return { nivel: n.id, nota: c.nota, nota_minima: n.nota_minima, obrigatorios_ok: obrigatoriosOk, pendentes: c.pendentes, reprovados: c.reprovados,
      aprovado: c.nota >= n.nota_minima && obrigatoriosOk, avaliados: c.avaliados, total: c.total };
  }
  // Avançado: nota de cada fase e média ponderada pelo total de pesos da fase; todas as fases e todos os obrigatórios contam
  function resultadoExameAvancado(resultadosPorFase) {
    var porFase = [], somaPeso = 0, somaOk = 0, obrigOk = true, completo = true;
    FASES_EXAME_AVANCADO.forEach(function (f) {
      var r = resultadosPorFase ? resultadosPorFase[f.id] : null;
      var c = notaCriterios(f.criterios, r);
      var pesoFase = f.criterios.reduce(function (a, x) { return a + x.peso; }, 0);
      somaPeso += pesoFase; somaOk += c.nota / 100 * pesoFase;
      if (c.pendentes.length || c.reprovados.length) obrigOk = false;
      if (!c.avaliados) completo = false;
      porFase.push({ id: f.id, nome: f.nome, nota: c.nota, pendentes: c.pendentes, reprovados: c.reprovados });
    });
    var nota = somaPeso ? Math.round(somaOk / somaPeso * 100) : 0;
    return { fases: porFase, nota: nota, obrigatorios_ok: obrigOk, completo: completo, aprovado: completo && obrigOk && nota >= NOTA_MINIMA_AVANCADO };
  }
  // 45 → "45 min"; 90 → "1,5 h"
  function duracaoTexto(min) {
    min = Math.max(0, Math.round(min || 0));
    if (min < 60) return min + ' min';
    return (Math.round(min / 60 * 10) / 10).toString().replace('.', ',') + ' h';
  }
  function tempoMinSeg(s) { s = Math.max(0, Math.round(s)); return dd(Math.floor(s / 60)) + ':' + dd(s % 60); }

  /* ---------- Binômios, ranking, agenda -------------------------------- */
  // Ranking dos binômios ativos: 40% taxa de acerto + 3 por fase da trilha HRD + 2 por sessão nos últimos 30 dias
  function rankingBinomios(binomios, sessoes, agora) {
    var limite = hojeIso((agora || Date.now()) - 30 * 86400000);
    return binomios.filter(function (b) { return (b.dados || b).ativo !== false; }).map(function (b) {
      var d = b.dados || b;
      var ss = sessoes.map(function (s) { return s.dados || s; }).filter(function (s) { return s.cao_id === d.cao_id && (!d.inicio || s.data >= d.inicio); });
      var est = estatisticas(ss), recentes = ss.filter(function (s) { return s.data >= limite; }).length;
      return { id: b.id, cao: d.cao_nome, condutor: d.condutor_nome, taxa: est.taxa, total: est.total, recentes: recentes, fase: est.fase_maxima,
        pontos: Math.round(est.taxa * 0.4 + est.fase_maxima * 3 + recentes * 2) };
    }).sort(function (a, b) { return b.pontos - a.pontos || b.total - a.total; });
  }
  function segundaDaSemana(iso) {
    var d = new Date(iso + 'T12:00:00'), dow = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - dow);
    return isoDe(d);
  }
  function resumoSemana(sessoes, meta, agora) {
    var hoje = hojeIso(agora), ini = segundaDaSemana(hoje), f = new Date(ini + 'T12:00:00'); f.setDate(f.getDate() + 6);
    var fim = isoDe(f), dias = {};
    sessoes.forEach(function (s) { var d = s.dados || s; if (d.data >= ini && d.data <= fim) dias[d.data] = true; });
    var n = Object.keys(dias).length, m = meta || 3;
    return { inicio: ini, fim: fim, dias_com_treino: n, meta: m, atingida: n >= m, faltam: Math.max(0, m - n), percentual: Math.min(100, pct(n, m)) };
  }
  function agendaProxima(agenda, agora) {
    var hoje = hojeIso(agora);
    return agenda.map(function (a) { return a.dados ? { id: a.id, d: a.dados } : { id: a.id, d: a }; }).filter(function (x) { return !x.d.concluida && x.d.data >= hoje; })
      .sort(function (a, b) { return (a.d.data + a.d.hora) < (b.d.data + b.d.hora) ? -1 : 1; });
  }
  function resumoCursos(cursos, competencias) {
    var porNivel = {};
    NIVEIS_CURSO.forEach(function (n) { porNivel[n] = 0; });
    var horas = 0, cert = 0;
    cursos.forEach(function (c) { var d = c.dados || c; horas += d.carga_horas || 0; if (d.certificado) cert++; porNivel[d.nivel] = (porNivel[d.nivel] || 0) + 1; });
    var av = competencias.filter(function (c) { return (c.dados || c).nivel !== 'Não avaliado'; }).length;
    var alto = competencias.filter(function (c) { var n = (c.dados || c).nivel; return n === 'Avançado' || n === 'Especialista'; }).length;
    return { cursos: cursos.length, horas: horas, certificados: cert, por_nivel: porNivel, avaliadas: av, avancadas: alto,
      pendentes: COMPETENCIAS_PADRAO.filter(function (p) { return !competencias.some(function (c) { return (c.dados || c).competencia === p; }); }) };
  }

  /* ---------- Relatório e planilha ------------------------------------- */
  function textoRelatorioBinomio(cao, condutor, sessoes, opcoes) {
    opcoes = opcoes || {};
    var c = cao.dados || cao, cd = condutor ? (condutor.dados || condutor) : null;
    var ss = sessoes.map(function (s) { return s.dados || s; }).slice().sort(function (a, b) { return (b.data + (b.hora || '')) < (a.data + (a.hora || '')) ? -1 : 1; });
    var e = estatisticas(ss), L = [];
    L.push('*RELATÓRIO DO BINÔMIO — ' + c.nome + '*');
    L.push('Gerado em ' + dataBR(hojeIso(opcoes.agora)));
    L.push('');
    L.push('*Cão:* ' + c.nome + ' · ' + c.raca + ' · ' + c.sexo + (idadeTexto(c.nascimento, opcoes.agora) ? ' · ' + idadeTexto(c.nascimento, opcoes.agora) : '') + (c.peso_kg ? ' · ' + c.peso_kg + ' kg' : ''));
    L.push('Prontidão: ' + c.prontidao + ' · Fase HRD ' + Math.min(20, c.fase_hrd) + '/20 · Fase rastreamento ' + Math.min(20, c.fase_rastreamento) + '/20');
    L.push('Motivação: ' + c.motivacao + ' (alimento ' + c.drive_alimento + ', brinquedo ' + c.drive_brinquedo + ', aprovação ' + c.drive_aprovacao + ' de 10)');
    if (cd) L.push('*Condutor:* ' + [cd.patente, cd.nome].filter(Boolean).join(' ') + (cd.unidade ? ' · ' + cd.unidade : '') + (cd.especialidade ? ' · ' + cd.especialidade : ''));
    L.push('');
    L.push('*Treinos:* ' + e.total + ' sessões · ' + duracaoTexto(e.minutos) + ' · acerto ' + e.taxa + '% · fase mais alta ' + e.fase_maxima + (e.ambiente_top ? ' · ambiente mais treinado: ' + e.ambiente_top : ''));
    if (e.ultima) L.push('Último treino: ' + dataBR(e.ultima));
    L.push('');
    L.push('*Últimas sessões*');
    if (!ss.length) L.push('Nenhuma sessão registrada.');
    ss.slice(0, 5).forEach(function (s) {
      L.push('• ' + dataBR(s.data) + ' — fase ' + s.fase + ' — ' + s.resultado + (s.duracao_min ? ' — ' + s.duracao_min + ' min' : '') + ' — ' + s.ambiente);
    });
    L.push('');
    L.push(e.total < 5 ? 'Avaliação: poucas sessões para concluir; continue registrando.' : e.taxa >= 80 ? 'Avaliação: bom desempenho (80% ou mais de acertos).' : e.taxa >= 60 ? 'Avaliação: desempenho regular (60% a 79%).' : 'Avaliação: pede atenção (menos de 60%).');
    L.push('Material de apoio ao treino. Não substitui avaliação nem certificação oficial.');
    return L.join('\n');
  }
  function csvSessoes(sessoes) {
    var cab = ['Data', 'Hora', 'Cão', 'Condutor', 'Trilha', 'Fase', 'Amostra', 'Ambiente', 'Resultado', 'Duração (min)', 'Temperatura (°C)', 'Umidade (%)', 'Vento (km/h)', 'Direção do vento',
      'Terreno', 'Relevo', 'Envelhecimento (min)', 'Distância (m)', 'Local', 'Comportamentos', 'Indicações', 'Notas'];
    var linhas = [cab.map(celulaCsv).join(';')];
    sessoes.map(function (s) { return s.dados || s; }).forEach(function (d) {
      linhas.push([dataBR(d.data), d.hora, d.cao, d.condutor, d.trilha === 'rastreamento' ? 'Rastreamento' : 'HRD', d.fase, d.amostra, d.ambiente, d.resultado, d.duracao_min, d.temperatura, d.umidade, d.vento,
        d.direcao_vento, d.terreno, d.relevo, d.envelhecimento_min, d.distancia_m, d.local_nome, (d.comportamentos || []).join(', '), (d.indicacoes || []).join(', '), d.notas].map(celulaCsv).join(';'));
    });
    return '﻿' + linhas.join('\r\n');
  }

  raiz.K9Treino = {
    RACAS: RACAS, CORPORACOES: CORPORACOES, ESPECIALIDADES_BINOMIO: ESPECIALIDADES_BINOMIO, ESPECIALIDADES_CONDUTOR: ESPECIALIDADES_CONDUTOR, PATENTES: PATENTES, ESTADOS: ESTADOS,
    FASES_FISIOLOGICAS: FASES_FISIOLOGICAS, MOTIVACOES: MOTIVACOES, PRONTIDOES: PRONTIDOES, TIPOS_AMOSTRA: TIPOS_AMOSTRA, AMBIENTES: AMBIENTES, RESULTADOS_HRD: RESULTADOS_HRD,
    RESULTADOS_RASTREAMENTO: RESULTADOS_RASTREAMENTO, COMPORTAMENTOS: COMPORTAMENTOS, INDICACOES: INDICACOES, TERRENOS: TERRENOS, RELEVOS: RELEVOS, DIRECOES_VENTO: DIRECOES_VENTO, TRILHAS: TRILHAS,
    CHECKLIST: CHECKLIST, FASES_HRD: FASES_HRD, FASES_RASTREAMENTO: FASES_RASTREAMENTO, NIVEIS_EXAME: NIVEIS_EXAME, FASES_EXAME_AVANCADO: FASES_EXAME_AVANCADO, NOTA_MINIMA_AVANCADO: NOTA_MINIMA_AVANCADO,
    ENTIDADES: ENTIDADES, TIPOS_AGENDA: TIPOS_AGENDA, LEMBRETES: LEMBRETES, AMBIENTES_LOCAL: AMBIENTES_LOCAL, DIFICULDADES: DIFICULDADES, NIVEIS_CURSO: NIVEIS_CURSO,
    NIVEIS_COMPETENCIA: NIVEIS_COMPETENCIA, COMPETENCIAS_PADRAO: COMPETENCIAS_PADRAO,
    normalizarCao: normalizarCao, normalizarCondutor: normalizarCondutor, normalizarBinomio: normalizarBinomio, normalizarSessao: normalizarSessao, normalizarLocal: normalizarLocal,
    normalizarAgenda: normalizarAgenda, normalizarCurso: normalizarCurso, normalizarCompetencia: normalizarCompetencia, normalizarConfig: normalizarConfig,
    ehPositivo: ehPositivo, ehNegativo: ehNegativo, estatisticas: estatisticas, sessoesDoCao: sessoesDoCao, checklistPendentes: checklistPendentes, checklistPercentual: checklistPercentual,
    progressoFase: progressoFase, notaCriterios: notaCriterios, resultadoExameBasico: resultadoExameBasico, resultadoExameAvancado: resultadoExameAvancado, tempoMinSeg: tempoMinSeg, duracaoTexto: duracaoTexto,
    rankingBinomios: rankingBinomios, resumoSemana: resumoSemana, agendaProxima: agendaProxima, resumoCursos: resumoCursos, textoRelatorioBinomio: textoRelatorioBinomio, csvSessoes: csvSessoes,
    dataValida: dataValida, dataBR: dataBR, hojeIso: hojeIso, horaValida: horaValida, idadeTexto: idadeTexto, celulaCsv: celulaCsv, txt: txt, num: num,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = raiz.K9Treino;
})(typeof window !== 'undefined' ? window : globalThis);
