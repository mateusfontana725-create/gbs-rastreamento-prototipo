// Perfil de funções (public/js/perfil-funcoes.js) e tutorial (public/js/tutorial.js) — rode com: node testes/perfil_funcoes.test.js
// Confere que cada função do catálogo e cada passo do tutorial apontam para elementos que existem no comando.html
// (um id renomeado faria o filtro ou o tutorial falharem sem aviso) e as regras dos perfis.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
require('../public/js/perfil-funcoes.js');
require('../public/js/tutorial.js');
const P = globalThis.PerfilFuncoes, T = globalThis.Tutorial;
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'comando.html'), 'utf8');
let falhas = 0;
function teste(nome, fn) { try { fn(); console.log('  OK  ' + nome); } catch (e) { falhas++; console.log('  FALHA ' + nome + ': ' + e.message); } }
const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'comando.js'), 'utf8');
// no HTML ou criado pelo comando.js (ex.: o botão da meteorologia, que é um controle do mapa)
const existe = (id) => new RegExp('id="' + id + '"').test(html) || js.indexOf('id="' + id + '"') !== -1;

teste('toda função do catálogo aponta para elementos do painel', () => {
  P.FUNCOES.forEach((f) => f.ids.forEach((id) => assert.ok(existe(id), f.chave + ' → #' + id)));
});
teste('chaves únicas e no formato aceito pelo banco (^[a-z0-9-]{1,40}$)', () => {
  const ch = P.FUNCOES.map((f) => f.chave);
  assert.strictEqual(new Set(ch).size, ch.length);
  ch.forEach((c) => assert.ok(/^[a-z0-9-]{1,40}$/.test(c), c));
});
teste('todo passo do tutorial aponta para um elemento do painel', () => {
  T.PASSOS.filter((p) => p.alvo).forEach((p) => assert.ok(existe(p.alvo.slice(1)), p.alvo));
});
teste('administrador vê tudo, qualquer que seja o perfil', () => {
  assert.deepStrictEqual(P.ocultas({ admin: true, perfil_funcoes: 'acompanhamento' }), []);
});
teste('completo e sem migração (sem perfil) não escondem nada', () => {
  assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'completo' }), []);
  assert.deepStrictEqual(P.ocultas({ nome: 'x' }), []);
});
teste('busca esconde só o SCI', () => assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'busca' }), ['sci']));
teste('só acompanhar mantém mensagens, dashboard, relatórios e IPO', () => {
  const o = P.ocultas({ perfil_funcoes: 'acompanhamento' });
  ['mensagens', 'dashboard', 'relatorios', 'diario', 'dados'].forEach((c) => assert.ok(o.indexOf(c) === -1, c));
  ['setor', 'trilha', 'sci', 'poa'].forEach((c) => assert.ok(o.indexOf(c) !== -1, c));
});
teste('personalizado usa a lista e ignora chave desconhecida', () => {
  assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'personalizado', funcoes_ocultas: ['sci', 'nao-existe'] }), ['sci']);
});
teste('só acompanhar não perde as funções que entraram no catálogo na 1.22.0', () => {
  const o = P.ocultas({ perfil_funcoes: 'acompanhamento' });
  ['nova-operacao', 'dashboard-geral', 'camadas', 'filtro-mapa', 'ferramentas', 'encerrar'].forEach((c) => assert.ok(o.indexOf(c) === -1, c));
});
teste('perfil criado (090) guarda o que aparece: função nova fica escondida', () => {
  const r = { perfil_funcoes: 'completo', perfil_id: 'x', perfil_acesso: { id: 'x', nome: 'Só ver o mapa', funcoes: ['camadas', 'filtro-mapa', 'nao-existe'] } };
  assert.deepStrictEqual(P.visiveis(r), ['camadas', 'filtro-mapa']);
  assert.strictEqual(P.ocultas(r).length, P.CHAVES.length - 2);
  assert.ok(P.ve(r, 'camadas') && !P.ve(r, 'treino-caes') && !P.ve(r, 'sci'));
  assert.strictEqual(P.nomePerfil(r), 'Só ver o mapa');
  // linha da lista do administrador (admin_listar_responsaveis)
  assert.strictEqual(P.nomePerfil({ perfil_id: 'y', perfil_nome: 'Comunicação', perfil_lista: ['mensagens'] }), 'Comunicação');
  // administrador continua vendo tudo
  assert.deepStrictEqual(P.ocultas(Object.assign({ admin: true }, r)), []);
});
teste('modelos usam só chaves do catálogo e "Só ver o mapa" deixa só camadas e filtro', () => {
  Object.keys(P.MODELOS).forEach((k) => P.MODELOS[k].funcoes.forEach((c) => assert.ok(P.CHAVES.indexOf(c) !== -1, k + ' → ' + c)));
  assert.deepStrictEqual(P.MODELOS.mapa.funcoes, ['camadas', 'filtro-mapa']);
  assert.strictEqual(P.MODELOS.tudo.funcoes.length, P.CHAVES.length);
});
teste('Perfis e permissões fica em Menu › Configurações (tela dos responsáveis), não na tela de operações', () => {
  assert.ok(/id="btn-responsaveis"[^>]*>[^<]*<span[^>]*>[^<]*<\/span> Configurações/.test(html));
  const telaResp = html.slice(html.indexOf('id="tela-responsaveis"'), html.indexOf('id="tela-painel"'));
  assert.ok(telaResp.indexOf('id="cfg-btn-perfis"') !== -1 && telaResp.indexOf('id="perfis-corpo"') !== -1);
  assert.ok(html.indexOf('vista-btn-perfis') === -1);
  assert.ok(/js\/perfis-acesso\.js/.test(html));
  const pag = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'treino-caes-pagina.js'), 'utf8');
  assert.ok(/ve\(resp, 'treino-caes'\)/.test(pag));
});
teste('seção "Integrações" e o item Tutorial estão no menu', () => {
  assert.ok(/data-secao="integracoes"/.test(html) && existe('menu-integ-drone') && existe('btn-treino-caes') && existe('menu-tutorial'));
  assert.ok(/js\/perfil-funcoes\.js/.test(html) && /js\/tutorial\.js/.test(html));
});

console.log(falhas ? falhas + ' falha(s)' : 'Perfil de funções e tutorial: tudo certo.');
process.exit(falhas ? 1 : 0);
