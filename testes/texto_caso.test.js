// Leitura do texto da Nova operação no modelo "Campo: valor" (public/js/texto-caso.js), sem IA.
const assert = require('assert');
const TC = require('../public/js/texto-caso.js');
require('../public/js/ipo.js');
const NAT = globalThis.Ipo.NATUREZAS;
let falhas = 0;
function teste(nome, fn) { try { fn(); console.log('  OK  ' + nome); } catch (e) { falhas++; console.log('  FALHA ' + nome + ': ' + e.message); } }

const EXEMPLO = [
  'Operação: Busca Exemplo',
  'Natureza: Terrestre',
  'Endereço: ',
  'Solicitante: Vizinho',
  'Descrição: Saiu para caminhar na trilha e não voltou no horário de sempre.',
  'Foi achado um boné perto da ponte.',
  'Vítima: Fulano de Tal',
  'Idade: 30 anos',
  'Sexo: Masculino',
  'Características: Alto, barba.',
  'Roupas: Camiseta verde e bermuda.',
  'Observações: Leva celular.',
  'Conhece bem a região.',
].join('\n');

teste('modelo preenchido: operação e vítima', () => {
  const r = TC.interpretar(EXEMPLO, NAT);
  const c = r.campos;
  assert.strictEqual(c.codigo, 'Busca Exemplo');
  assert.strictEqual(c.natureza, 'BUSCA TERRESTRE – PESSOA');
  assert.strictEqual(c.endereco, null);
  assert.strictEqual(c.solicitante_nome, 'Vizinho');
  assert.ok(/trilha/.test(c.descricao) && /boné/.test(c.descricao), 'linha seguinte continua a descrição');
  assert.strictEqual(c.vitimas.length, 1);
  const v = c.vitimas[0];
  assert.deepStrictEqual([v.nome, v.idade, v.sexo], ['Fulano de Tal', 30, 'M']);
  assert.ok(/barba/.test(v.caracteristicas));
  assert.ok(/camiseta verde/i.test(v.roupas));
  assert.ok(/celular/.test(v.observacoes) && /região/.test(v.observacoes));
  assert.deepStrictEqual(r.faltando, ['endereco']);
  assert.ok(r.reconhecidos >= 10);
});

teste('modelo vazio não preenche nada', () => {
  const r = TC.interpretar(TC.MODELO, NAT);
  assert.strictEqual(r.campos.codigo, null);
  assert.strictEqual(r.campos.vitimas.length, 0);
});

teste('WhatsApp: negrito, marcadores, sem acento e maiúsculas', () => {
  const r = TC.interpretar('*Operacao:* Busca Teste\n- *VITIMA:* Pessoa C\n• idade: 8\n*sexo*: F\nnatureza: afogamento no rio', NAT);
  assert.strictEqual(r.campos.codigo, 'Busca Teste');
  assert.strictEqual(r.campos.natureza, 'BUSCA AQUÁTICA – PESSOA');
  assert.deepStrictEqual([r.campos.vitimas[0].nome, r.campos.vitimas[0].idade, r.campos.vitimas[0].sexo], ['Pessoa C', 8, 'F']);
});

teste('duas vítimas e campo desconhecido vai para as observações', () => {
  const r = TC.interpretar('Vítima: Pessoa A\nIdade: 70\nCalçado: botina\nVítima: Pessoa B\nIdade: 68', NAT);
  assert.strictEqual(r.campos.vitimas.length, 2);
  assert.strictEqual(r.campos.vitimas[0].observacoes, 'Calçado: botina');
  assert.strictEqual(r.campos.vitimas[1].nome, 'Pessoa B');
});

teste('natureza fora da lista vira "outra"; observação antes da vítima vai para a descrição', () => {
  const r = TC.interpretar('Natureza: Vendaval\nObs: telhados destelhados', NAT);
  assert.strictEqual(r.campos.natureza, null);
  assert.strictEqual(r.campos.natureza_outra, 'Vendaval');
  assert.strictEqual(r.campos.descricao, 'telhados destelhados');
});

teste('terrestre e aquática; texto livre não conta como modelo', () => {
  assert.strictEqual(TC.interpretar('Natureza: terrestre e aquática\nOperação: X1', NAT).campos.natureza, 'BUSCA TERRESTRE/AQUÁTICA – PESSOA');
  assert.ok(TC.interpretar('Fulano, 30 anos, saiu cedo para a trilha e não voltou.', NAT).reconhecidos < 2);
});

teste('limites do formulário', () => {
  const r = TC.interpretar('Operação: ' + 'x'.repeat(200) + '\nVítima: ' + 'y'.repeat(200) + '\nIdade: 300', NAT);
  assert.strictEqual(r.campos.codigo.length, 80);
  assert.strictEqual(r.campos.vitimas[0].nome.length, 80);
  assert.strictEqual(r.campos.vitimas[0].idade, null);
});

console.log(falhas ? '\n' + falhas + ' falha(s) no texto do caso.' : '\nTexto do caso: tudo certo.');
process.exit(falhas ? 1 : 0);
