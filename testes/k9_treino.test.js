// Treinamento de cães (public/js/k9-treino.js) — rode com: node testes/k9_treino.test.js
globalThis.window = globalThis;
const K = require('../public/js/k9-treino.js');
const assert = require('assert');
let falhas = 0;
function teste(nome, fn) { try { fn(); console.log('  OK  ' + nome); } catch (e) { falhas++; console.log('  FALHA ' + nome + ': ' + e.message); } }

teste('catálogos: 20 fases em cada protocolo, 20 itens de checklist (14 obrigatórios)', () => {
  assert.strictEqual(K.FASES_HRD.length, 20); assert.strictEqual(K.FASES_RASTREAMENTO.length, 20);
  assert.strictEqual(K.CHECKLIST.length, 20); assert.strictEqual(K.CHECKLIST.filter((c) => c.obrigatorio).length, 14);
  assert.strictEqual(K.FASES_RASTREAMENTO[19].envelhecimento, '72 horas');
});
teste('exame básico: 3 níveis com 8 critérios', () => { K.NIVEIS_EXAME.forEach((n) => assert.strictEqual(n.criterios.length, 8)); });
teste('exame avançado: 4 fases, 35 minutos', () => {
  assert.strictEqual(K.FASES_EXAME_AVANCADO.length, 4);
  assert.strictEqual(K.FASES_EXAME_AVANCADO.reduce((a, f) => a + f.duracao_s, 0), 2100);
});
teste('"Alerta correto (V+)" conta como acerto e F+/F- como erro', () => {
  assert.ok(K.ehPositivo('Alerta correto (V+)')); assert.ok(K.ehPositivo('Aprovado'));
  assert.ok(!K.ehPositivo('Alerta incorreto (F+)')); assert.ok(K.ehNegativo('Alerta incorreto (F+)')); assert.ok(K.ehNegativo('Sem alerta (F-)'));
  assert.ok(!K.ehNegativo('Fadiga'));
});
teste('datas: só vale data que existe; BR vira ISO', () => {
  assert.strictEqual(K.dataValida('31/02/2026'), ''); assert.strictEqual(K.dataValida('2026-02-28'), '2026-02-28');
  assert.strictEqual(K.dataValida('05/03/2026'), '2026-03-05'); assert.strictEqual(K.dataBR('2026-03-05'), '05/03/2026');
});
teste('cão: nome limpo, padrões, microchip só dígitos, drive 0 é mantido (não vira 5)', () => {
  const c = K.normalizarCao({ nome: '  Thor ', drive_alimento: 0, microchip: '985-112 abc', prontidao: 'Falecido', motivo_falecimento: 'idade', certificacoes: [{ tipo: 'IRO', data: '2026-01-10' }, { tipo: '' }] });
  assert.strictEqual(c.nome, 'Thor'); assert.strictEqual(c.drive_alimento, 0); assert.strictEqual(c.drive_brinquedo, 5);
  assert.strictEqual(c.microchip, '985112'); assert.strictEqual(c.raca, 'SRD (sem raça definida)'); assert.strictEqual(c.certificacoes.length, 1);
  assert.strictEqual(K.normalizarCao({ nome: 'x', prontidao: 'Apto', motivo_falecimento: 'a' }).motivo_falecimento, '');
});
teste('sessão: valores fora da lista voltam ao padrão; resultado segue a trilha', () => {
  const s = K.normalizarSessao({ cao: 'Thor', fase: 99, ambiente: 'Lua', resultado: 'Aprovado', trilha: 'hrd', temperatura: '31,5', checklist: { saude_geral: true, xx: true } });
  assert.strictEqual(s.fase, 20); assert.strictEqual(s.ambiente, 'Campo aberto'); assert.strictEqual(s.resultado, 'Alerta correto (V+)');
  assert.strictEqual(s.temperatura, 31.5); assert.deepStrictEqual(s.checklist, { saude_geral: true });
  assert.strictEqual(K.normalizarSessao({ cao: 'a', trilha: 'rastreamento', resultado: 'Parcial' }).resultado, 'Parcial');
});
teste('checklist: lista os obrigatórios que faltam e o percentual', () => {
  assert.strictEqual(K.checklistPendentes({}).length, 14);
  const tudo = {}; K.CHECKLIST.filter((c) => c.obrigatorio).forEach((c) => { tudo[c.id] = true; });
  assert.strictEqual(K.checklistPendentes(tudo).length, 0); assert.strictEqual(K.checklistPercentual(tudo), 70);
});
const sess = (data, resultado, extra) => Object.assign({ data, resultado, fase: 1, trilha: 'hrd', cao_id: 'c1', cao: 'Thor', duracao_min: 30, ambiente: 'Mata fechada' }, extra);
teste('estatísticas: taxa de acerto, horas (minutos ÷ 60), fase mais alta', () => {
  const e = K.estatisticas([sess('2026-03-01', 'Alerta correto (V+)'), sess('2026-03-02', 'Alerta incorreto (F+)', { fase: 3 }), sess('2026-03-03', 'Alerta correto (V+)', { duracao_min: 90 })]);
  assert.strictEqual(e.total, 3); assert.strictEqual(e.taxa, 67); assert.strictEqual(e.horas, 2.5); assert.strictEqual(e.fase_maxima, 3); assert.strictEqual(e.ultima, '2026-03-03');
  assert.strictEqual(K.estatisticas([]).taxa, 0);
});
teste('progresso HRD: 3 sessões e 80% nas últimas 5', () => {
  const dois = [sess('2026-03-01', 'Alerta correto (V+)'), sess('2026-03-02', 'Alerta correto (V+)')];
  assert.ok(!K.progressoFase(dois, 'hrd', 1).pronto);
  const ok = dois.concat([sess('2026-03-03', 'Alerta correto (V+)'), sess('2026-03-04', 'Alerta correto (V+)')]);
  assert.ok(K.progressoFase(ok, 'hrd', 1).pronto);
  const ruim = ok.concat([sess('2026-03-05', 'Sem alerta (F-)'), sess('2026-03-06', 'Sem alerta (F-)')]);
  assert.ok(!K.progressoFase(ruim, 'hrd', 1).pronto);
  assert.ok(!K.progressoFase(ok, 'hrd', 2).pronto);
});
teste('progresso rastreamento: duas aprovadas seguidas (as mais recentes)', () => {
  const a = (d, r) => sess(d, r, { trilha: 'rastreamento' });
  assert.ok(K.progressoFase([a('2026-03-01', 'Reprovado'), a('2026-03-02', 'Aprovado'), a('2026-03-03', 'Aprovado')], 'rastreamento', 1).pronto);
  assert.ok(!K.progressoFase([a('2026-03-01', 'Aprovado'), a('2026-03-02', 'Aprovado'), a('2026-03-03', 'Reprovado')], 'rastreamento', 1).pronto);
});
teste('exame básico: nota ponderada; obrigatório não aprovado reprova mesmo com nota alta', () => {
  const n = K.NIVEIS_EXAME[0], tudo = {}; n.criterios.forEach((c) => { tudo[c.id] = true; });
  const r = K.resultadoExameBasico('I', tudo); assert.strictEqual(r.nota, 100); assert.ok(r.aprovado);
  const um = Object.assign({}, tudo, { L1_4: false }); // peso 20, obrigatório
  const r2 = K.resultadoExameBasico('I', um); assert.strictEqual(r2.nota, 80); assert.ok(!r2.aprovado); assert.deepStrictEqual(r2.reprovados, ['L1_4']);
  const opc = Object.assign({}, tudo, { L1_7: false }); // opcional: só tira nota
  assert.ok(K.resultadoExameBasico('I', opc).aprovado);
  const falta = Object.assign({}, tudo); delete falta.L1_1; // obrigatório não avaliado
  assert.ok(!K.resultadoExameBasico('I', falta).aprovado); assert.deepStrictEqual(K.resultadoExameBasico('I', falta).pendentes, ['L1_1']);
});
teste('exame avançado: precisa das 4 fases, dos obrigatórios e de 70', () => {
  const tudo = {}; K.FASES_EXAME_AVANCADO.forEach((f) => { tudo[f.id] = {}; f.criterios.forEach((c) => { tudo[f.id][c.id] = true; }); });
  const r = K.resultadoExameAvancado(tudo); assert.strictEqual(r.nota, 100); assert.ok(r.aprovado);
  const semFase = JSON.parse(JSON.stringify(tudo)); semFase.fase3 = {};
  assert.ok(!K.resultadoExameAvancado(semFase).aprovado); // fase sem avaliação
  const veto = JSON.parse(JSON.stringify(tudo)); veto.fase2.f2_4 = false;
  assert.ok(!K.resultadoExameAvancado(veto).aprovado);
  assert.ok(!K.resultadoExameAvancado(null).aprovado);
});
teste('meta semanal: conta dias de treino de segunda a domingo', () => {
  const agora = new Date('2026-03-04T12:00:00').getTime(); // quarta-feira
  const r = K.resumoSemana([sess('2026-03-02', 'Aprovado'), sess('2026-03-02', 'Aprovado'), sess('2026-03-04', 'Aprovado'), sess('2026-03-01', 'Aprovado')], 3, agora);
  assert.strictEqual(r.inicio, '2026-03-02'); assert.strictEqual(r.fim, '2026-03-08'); assert.strictEqual(r.dias_com_treino, 2); assert.strictEqual(r.faltam, 1); assert.ok(!r.atingida);
});
teste('ranking: só binômios ativos; pontos = 40% da taxa + 3 por fase + 2 por sessão nos 30 dias', () => {
  const agora = new Date('2026-03-10T12:00:00').getTime();
  const b = [{ id: 'b1', dados: { cao_id: 'c1', cao_nome: 'Thor', condutor_nome: 'Ana', ativo: true, inicio: '2026-01-01' } }, { id: 'b2', dados: { cao_id: 'c2', ativo: false } }];
  const r = K.rankingBinomios(b, [sess('2026-03-05', 'Alerta correto (V+)', { fase: 2 }), sess('2026-03-06', 'Alerta correto (V+)', { fase: 2 })], agora);
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].pontos, Math.round(100 * 0.4 + 2 * 3 + 2 * 2));
});
teste('relatório: texto com cão, condutor, estatísticas e aviso', () => {
  const t = K.textoRelatorioBinomio({ nome: 'Thor', raca: 'Pastor Alemão', sexo: 'Macho', prontidao: 'Apto', fase_hrd: 4, fase_rastreamento: 1, motivacao: 'Brinquedo', drive_alimento: 6, drive_brinquedo: 9, drive_aprovacao: 5 },
    { nome: 'Ana', patente: 'Soldado', unidade: '3º BBM' }, [sess('2026-03-05', 'Alerta correto (V+)')], { agora: new Date('2026-03-10T12:00:00').getTime() });
  assert.ok(/RELATÓRIO DO BINÔMIO — Thor/.test(t) && /Soldado Ana/.test(t) && /acerto 100%/.test(t) && /Não substitui avaliação/.test(t));
});
teste('planilha: protege contra fórmula e dobra aspas', () => {
  assert.strictEqual(K.celulaCsv('=1+1'), '"\'=1+1"'); assert.strictEqual(K.celulaCsv('diz "oi"'), '"diz ""oi"""');
  const csv = K.csvSessoes([sess('2026-03-05', 'Alerta correto (V+)', { notas: '=cmd' })]);
  assert.ok(csv.startsWith('﻿"Data"') && /"'=cmd"/.test(csv));
});
teste('cursos e competências: horas, certificados e pendentes', () => {
  const r = K.resumoCursos([{ dados: { carga_horas: 40, certificado: true, nivel: 'Básico' } }, { dados: { carga_horas: 20, certificado: false, nivel: 'Avançado' } }],
    [{ dados: { competencia: K.COMPETENCIAS_PADRAO[0], nivel: 'Avançado' } }, { dados: { competencia: 'Outra', nivel: 'Não avaliado' } }]);
  assert.strictEqual(r.horas, 60); assert.strictEqual(r.certificados, 1); assert.strictEqual(r.avaliadas, 1); assert.strictEqual(r.avancadas, 1); assert.strictEqual(r.pendentes.length, K.COMPETENCIAS_PADRAO.length - 1);
});
teste('duração em texto: minutos até 59, depois horas', () => {
  assert.strictEqual(K.duracaoTexto(0), '0 min'); assert.strictEqual(K.duracaoTexto(45), '45 min'); assert.strictEqual(K.duracaoTexto(90), '1,5 h'); assert.strictEqual(K.duracaoTexto(120), '2 h');
});
console.log(falhas ? '\n' + falhas + ' falha(s)' : '\nTudo certo.');
process.exit(falhas ? 1 : 0);
