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
const pastaJs = path.join(__dirname, '..', 'public', 'js');
const js = fs.readdirSync(pastaJs).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(pastaJs, f), 'utf8')).join('\n');
// no HTML ou criado pelo comando.js (ex.: o botão da meteorologia, que é um controle do mapa)
const existe = (id) => new RegExp('id="' + id + '"').test(html) || js.indexOf('id="' + id + '"') !== -1 || js.indexOf("id: '" + id + "'") !== -1;

teste('toda função do catálogo aponta para elementos do painel', () => {
  P.FUNCOES.forEach((f) => f.ids.forEach((id) => assert.ok(existe(id), f.chave + ' → #' + id)));
  P.FUNCOES.forEach((f) => f.sel.forEach((x) => assert.ok(js.indexOf(x.replace(/^\./, '')) !== -1, f.chave + ' → ' + x)));
  P.FUNCOES.forEach((f) => assert.ok(f.ids.length || f.sel.length, f.chave + ' esconde algo'));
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
teste('busca esconde só o SCI', () => assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'busca' }), ['sci-ver']));
teste('só acompanhar mantém mensagens, dashboard, relatórios e IPO; sem criar setor/trilha', () => {
  const o = P.ocultas({ perfil_funcoes: 'acompanhamento' });
  ['mensagem-ver', 'mensagem-criar', 'dashboard-ver', 'relatorio-ver', 'diario-ver', 'operacao-ver', 'operacao-criar', 'operacao-encerrar',
    'camadas-ver', 'ferramentas-ver', 'dashboard-geral-ver', 'tutorial-ver', 'participante-rota'].forEach((c) => assert.ok(o.indexOf(c) === -1, c));
  ['setor-criar', 'trilha-criar', 'sci-ver', 'poa-ver', 'ponto-excluir'].forEach((c) => assert.ok(o.indexOf(c) !== -1, c));
});
teste('personalizado aceita chaves antigas (traduz) e ignora chave desconhecida', () => {
  assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'personalizado', funcoes_ocultas: ['sci', 'nao-existe'] }), ['sci-ver']);
  assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'personalizado', funcoes_ocultas: ['setor-excluir'] }), ['setor-excluir']);
});
teste('catálogo por módulo: Visualizar, Criar, Editar, Excluir e outras; chave = módulo-ação', () => {
  P.FUNCOES.forEach((f) => assert.strictEqual(f.chave, f.modulo + '-' + f.acao));
  const op = P.FUNCOES.filter((f) => f.modulo === 'operacao').map((f) => f.acao);
  ['ver', 'criar', 'editar', 'excluir', 'encerrar'].forEach((a) => assert.ok(op.indexOf(a) !== -1, a));
  ['setor', 'ponto', 'trilha'].forEach((m) => ['criar', 'editar', 'excluir'].forEach((a) => assert.ok(P.CHAVES.indexOf(m + '-' + a) !== -1, m + '-' + a)));
  assert.ok(P.CHAVES.length <= 80, 'cabe no limite do banco para o personalizado');
});
teste('toda chave antiga vira chaves novas que existem', () => {
  Object.keys(P.ANTIGAS).forEach((k) => P.ANTIGAS[k].forEach((n) => assert.ok(P.CHAVES.indexOf(n) !== -1, k + ' → ' + n)));
  P.SEMPRE_ANTES.forEach((n) => assert.ok(P.CHAVES.indexOf(n) !== -1, n));
  assert.deepStrictEqual(P.traduzir(['encerrar', 'camadas', 'camadas-ver']), ['operacao-encerrar', 'operacao-excluir', 'camadas-ver']);
});
teste('perfil criado guarda o que aparece: função nova fica escondida', () => {
  const r = { perfil_funcoes: 'completo', perfil_id: 'x', perfil_acesso: { id: 'x', nome: 'Só ver o mapa', funcoes: ['camadas-ver', 'filtro-mapa-ver', 'nao-existe'] } };
  assert.deepStrictEqual(P.visiveis(r), ['filtro-mapa-ver', 'camadas-ver'].sort((a, b) => P.CHAVES.indexOf(a) - P.CHAVES.indexOf(b)));
  assert.strictEqual(P.ocultas(r).length, P.CHAVES.length - 2);
  assert.ok(P.ve(r, 'camadas-ver') && P.ve(r, 'camadas') && !P.ve(r, 'treino-caes-ver') && !P.ve(r, 'sci-ver'));
  assert.strictEqual(P.nomePerfil(r), 'Só ver o mapa');
  assert.strictEqual(P.nomePerfil({ perfil_id: 'y', perfil_nome: 'Comunicação', perfil_lista: ['mensagem-ver'] }), 'Comunicação');
  assert.deepStrictEqual(P.ocultas(Object.assign({ admin: true }, r)), []);
});
teste('perfil gravado com chaves antigas (sem a 091) é traduzido e mantém o que todos viam', () => {
  const r = { perfil_id: 'x', perfil_acesso: { id: 'x', nome: 'Antigo', funcoes: ['camadas', 'encerrar'] } };
  const v = P.visiveis(r);
  ['camadas-ver', 'operacao-encerrar', 'operacao-excluir', 'tutorial-ver'].forEach((c) => assert.ok(v.indexOf(c) !== -1, c));
  assert.ok(v.indexOf('setor-criar') === -1);
});
teste('modelos usam só chaves do catálogo e "Só ver o mapa" deixa só camadas e filtro', () => {
  Object.keys(P.MODELOS).forEach((k) => P.MODELOS[k].funcoes.forEach((c) => assert.ok(P.CHAVES.indexOf(c) !== -1, k + ' → ' + c)));
  assert.deepStrictEqual(P.MODELOS.mapa.funcoes, ['camadas-ver', 'filtro-mapa-ver']);
  assert.ok(P.MODELOS.visualizar.funcoes.every((c) => /-ver$/.test(c)) && P.MODELOS.visualizar.funcoes.indexOf('operacao-ver') !== -1);
  assert.strictEqual(P.MODELOS.tudo.funcoes.length, P.CHAVES.length);
});
teste('Perfis e permissões fica em Menu › Usuários (tela dos usuários), não na tela de operações', () => {
  assert.ok(/id="btn-responsaveis"[^>]*>[^<]*<span[^>]*>[^<]*<\/span> Usuários/.test(html));
  const telaResp = html.slice(html.indexOf('id="tela-responsaveis"'), html.indexOf('id="tela-painel"'));
  assert.ok(telaResp.indexOf('id="cfg-btn-perfis"') !== -1 && telaResp.indexOf('id="perfis-corpo"') !== -1);
  assert.ok(html.indexOf('vista-btn-perfis') === -1);
  assert.ok(/js\/perfis-acesso\.js/.test(html));
  const pag = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'treino-caes-pagina.js'), 'utf8');
  assert.ok(/ve\(resp, 'treino-caes-ver'\)/.test(pag));
});
teste('seção "Integrações" e o item Tutorial estão no menu', () => {
  assert.ok(/data-secao="integracoes"/.test(html) && existe('menu-integ-drone') && existe('btn-treino-caes') && existe('menu-tutorial'));
  assert.ok(/js\/perfil-funcoes\.js/.test(html) && /js\/tutorial\.js/.test(html));
});

teste('perfil padrão (091): o banco cria o "Responsável" com todas as funções do catálogo', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migracoes', '091_perfil_padrao.sql'), 'utf8');
  const lista = sql.match(/v_todas text\[\] := array\[([^\]]*)\]/)[1].match(/'([a-z0-9-]+)'/g).map((x) => x.slice(1, -1));
  assert.deepStrictEqual(lista.slice().sort(), P.CHAVES.slice().sort());
});
teste('migração 091 converte as chaves antigas igual à tela (ANTIGAS e SEMPRE_ANTES)', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migracoes', '091_perfil_padrao.sql'), 'utf8');
  const mapa = {};
  sql.replace(/\('([a-z0-9-]+)', array\[([^\]]*)\]\)/g, (t, k, l) => { mapa[k] = l.match(/'([a-z0-9-]+)'/g).map((x) => x.slice(1, -1)); });
  assert.deepStrictEqual(mapa, P.ANTIGAS);
  const sempre = sql.match(/v_sempre text\[\] := array\[([^\]]*)\]/)[1].match(/'([a-z0-9-]+)'/g).map((x) => x.slice(1, -1));
  assert.deepStrictEqual(sempre, P.SEMPRE_ANTES);
});
teste('perfil padrão: quem não tem perfil próprio usa o padrão; função nova aparece só no padrão', () => {
  const pad = { id: 'p', nome: 'Responsável', padrao: true, funcoes: ['camadas-ver', 'mensagem-ver'], conhecidas: P.CHAVES.filter((c) => c !== 'tutorial-ver') };
  const o = P.ocultas({ perfil_funcoes: 'completo', perfil_padrao: pad });
  assert.ok(o.indexOf('camadas-ver') === -1 && o.indexOf('mensagem-ver') === -1 && o.indexOf('sci-ver') !== -1);
  assert.ok(o.indexOf('tutorial-ver') === -1, 'nova (fora de conhecidas) aparece no padrão');
  assert.strictEqual(P.nomePerfil({ perfil_funcoes: 'completo', perfil_padrao: pad }), 'Responsável');
  // perfil comum com a mesma função nova: escondida
  const comum = Object.assign({}, pad, { padrao: false });
  assert.ok(P.visiveisDoPerfil(comum).indexOf('tutorial-ver') === -1);
  // perfil próprio ou antigo (088) não usa o padrão
  assert.ok(P.ocultas({ perfil_funcoes: 'busca', perfil_padrao: pad }).indexOf('camadas-ver') === -1);
  assert.deepStrictEqual(P.ocultas({ perfil_funcoes: 'completo' }), [], 'sem a 091: tudo aparece');
  assert.deepStrictEqual(P.ocultas({ admin: true, perfil_padrao: pad }), []);
  assert.strictEqual(P.SO_ADMIN.length, 2);
});
console.log(falhas ? falhas + ' falha(s)' : 'Perfil de funções e tutorial: tudo certo.');
process.exit(falhas ? 1 : 0);
