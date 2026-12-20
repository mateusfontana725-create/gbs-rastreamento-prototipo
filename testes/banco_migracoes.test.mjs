// Teste do banco (schema.sql e migrações 007–057) num PostgreSQL REAL rodando no Node (PGlite),
// simulando o Supabase: papéis anon/authenticated/service_role, auth.uid() pela claim do JWT,
// Storage (buckets/objects com RLS) e a publicação do Realtime. Confere instalação, idempotência,
// RLS e o fluxo completo (cadastro, vítimas, grupos, trilha com confirmação, deslocamento e retorno).
//
// Não faz parte do "npm test" (precisa de um pacote). Para rodar:
//   npm install --no-save @electric-sql/pglite@0.2.17
//   npm run test:banco
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch (e) {
  console.error('Instale antes: npm install --no-save @electric-sql/pglite@0.2.17');
  process.exit(1);
}

const RAIZ = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..');
const ler = (p) => readFileSync(join(RAIZ, p), 'utf8');
let ok = 0, falha = 0;
const chk = (c, m, x) => { if (c) { ok++; console.log('  ✔ ' + m); } else { falha++; console.log('  ✘ ' + m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } };

const db = new PGlite();

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, is_anonymous boolean not null default false,
    created_at timestamptz not null default now(), last_sign_in_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid,
    created_at timestamptz default now(), unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, delete on storage.objects to authenticated;
  create publication supabase_realtime;
`);

console.log('Instalação');
const schema = ler('supabase/schema.sql');
try { await db.exec(schema); chk(true, 'schema.sql completo executa num banco novo'); } catch (e) { chk(false, 'schema.sql num banco novo', e.message); process.exit(1); }
try { await db.exec(schema); chk(true, 'schema.sql executa de novo por cima (idempotente)'); } catch (e) { chk(false, 'schema.sql de novo', e.message); process.exit(1); }
for (const m of ['007_cadastro_operacao_vitimas', '008_grupos', '009_trilha_offline', '010_missoes_alertas', '011_vitima_localizada', '012_diario_relatorio', '013_permanencia_setor', '014_fotos_localizacao', '015_grupos_no_mapa_civil', '016_admin_todas_operacoes', '017_excluir_responsavel', '018_pedido_acesso_responsavel', '019_ipo_operacao', '020_admin_excluir_sem_restricao', '021_ipo_no_cadastro', '022_cadastro_inicial', '023_estudos_perfil_distancia', '024_admin_excluir_relatorio', '025_responsavel_registra_vitima', '026_operacao_encerrada_somente_leitura', '027_dados_so_saem_ao_excluir', '028_trilhas_manuais', '029_nomes_painel_cpf_opcional', '030_percursos_trajetos', '031_vitima_encontrada_detalhes', '032_controle_tempo_missoes', '033_cenario_busca_pod_poa', '034_poa_pod_guia', '035_pedidos_ajuda', '036_recursos_equipes', '037_briefing_comando', '038_poa_fora_origem', '039_missoes_busca_pos', '040_retencao_criar_operacao', '041_excluir_operacao_com_registros', '042_proveniencia_binomio_drone', '043_qualidade_estudos', '044_cadastro_rapido_convites', '045_sci', '046_sci_integrado', '047_convites_categorias_tipos_ponto', '048_dashboard_publico_vitimas', '049_relatorios_diario_passagem', '050_icones_grupos_categorias', '051_aplicativo_android', '052_relatorio_comando', '053_convite_responsavel', '054_relatorio_imprensa', '055_arquivamento_operacoes', '056_mensagens_app', '057_sci_posto_comando', '058_localizacao_responsavel', '059_cenario_operacao', '060_arquivamento_cenarios', '061_areas_proibidas', '062_ulv_por_vitima', '063_ulv_do_dashboard', '064_ponto_concluido', '065_mapa_participante', '066_trilhas_gravacao_base', '067_grupos_mensagem_e_unico', '068_zonas_perigo_descanso', '069_codigo_acesso_pedidos_publico_comando', '070_opacidade_setores', '071_trilhas_apagadas_borracha', '072_base_publico_mensagens_militar']) {
  try { await db.exec(ler('supabase/migracoes/' + m + '.sql')); chk(true, 'migração ' + m + ' executa de novo (idempotente)'); }
  catch (e) { chk(false, 'migração ' + m, e.message); }
}
const pub = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`)).rows.map((r) => r.tablename);
chk(['vitimas', 'grupos', 'grupo_membros', 'missoes', 'missao_membros', 'alertas'].every((t) => pub.includes(t)), 'tabelas novas publicadas no Realtime', pub);
const crit = (await db.query(`select proname, pg_get_function_identity_arguments(p.oid) a from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and proname='criar_operacao'`)).rows;
chk(crit.length === 1 && /jsonb/.test(crit[0].a), 'criar_operacao: só a versão nova (com p_dados) fica no banco', crit);

// --- usuários ---
async function usuario(email, anon) {
  return (await db.query(`insert into auth.users (email, is_anonymous) values ($1, $2) returning id`, [email, Boolean(anon)])).rows[0].id;
}
const resp1 = await usuario('r1@cbm', false), resp2 = await usuario('r2@cbm', false);
const anA = await usuario(null, true), anB = await usuario(null, true), anC = await usuario(null, true);
await db.query(`insert into public.responsaveis (user_id, nome) values ($1, 'Sgt Um'), ($2, 'Sgt Dois')`, [resp1, resp2]);

async function como(uid, sql, params, role) {
  await db.exec(`set role ${role || 'authenticated'}`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  try { return await db.query(sql, params || []); }
  finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); }
}
async function rpc(uid, fn, args) {
  // Desde a 038 o rascunho guarda "Fora da área". Os testes antigos (033/034) montam só os setores: aqui o "fora" é completado
  // com o que sobra, como a tela faz. Os testes da 038 usam "__sem_fora" para enviar sem esse campo.
  if (fn === 'cenario_salvar_rascunho' && typeof args.p_dados === 'string') {
    const d = JSON.parse(args.p_dados);
    if (d.__sem_fora) delete d.__sem_fora;
    else if (d.poa_fora === undefined) d.poa_fora = Math.max(0, Math.round((1 - (d.setores || []).reduce((a, x) => a + Number(x.poa), 0)) * 1e6) / 1e6);
    args = Object.assign({}, args, { p_dados: JSON.stringify(d) });
  }
  const nomes = Object.keys(args || {});
  const sql = `select public.${fn}(${nomes.map((k, i) => k + ' => $' + (i + 1)).join(', ')}) as r`;
  const r = await como(uid, sql, nomes.map((k) => args[k]));
  return r.rows[0].r;
}
async function erroDe(p) { try { await p; return null; } catch (e) { return e.message; } }

console.log('Cadastro da operação');
const agora = Date.now();
let op = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP TESTE', p_retencao_horas: 72, p_dados: JSON.stringify({
  tipo: 'outras', tipo_outro: 'Deslizamento', acionado_em: new Date(agora - 3600e3).toISOString(),
  local_endereco: 'Rua A, 1', local_lat: -22.9, local_lng: -43.2, descricao: 'Pessoa desaparecida' }) });
chk(op.tipo === 'outras' && op.tipo_outro === 'Deslizamento' && op.local_lat === -22.9 && op.gps_intervalo_s === 15, 'cria com tipo, acionamento, local e descrição', op);
// Migração 040: o painel envia 2160 h (90 dias, dados guardados até a exclusão); antes era recusado
const ret90 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP RETENCAO 90', p_retencao_horas: 2160, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
chk(ret90.retencao_horas === 2160, 'criar operação com retenção de 90 dias (2160 h) funciona', ret90.retencao_horas);
chk(/retencao_invalida/.test(await erroDe(rpc(resp1, 'criar_operacao', { p_codigo: 'OP RET X', p_retencao_horas: 100 }))), 'retenção fora da lista continua recusada');
const antiga = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP ANTIGA', p_retencao_horas: 0 });
chk(antiga.tipo === null && antiga.descricao === '', 'chamada antiga (só nome) continua funcionando e a operação fica válida');
const cadInicial = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP CADASTRO INICIAL', p_retencao_horas: 0, p_dados: JSON.stringify({ natureza_x: 1, ipo: { natureza: 'BUSCA', solicitante_nome: 'Israel' }, descricao: 'Breve' }) });
chk(cadInicial.tipo === null && cadInicial.acionado_em && Math.abs(Date.now() - new Date(cadInicial.acionado_em).getTime()) < 120e3, 'cadastro inicial sem tipo: aceito, com início automático (a hora da criação)', cadInicial);
chk(cadInicial.ipo.natureza === 'BUSCA' && cadInicial.descricao === 'Breve', 'cadastro inicial grava natureza no IPO e a observação na descrição');
chk(/acionamento_invalido/.test(await erroDe(rpc(resp1, 'criar_operacao', { p_codigo: 'X Y', p_retencao_horas: 0,
  p_dados: JSON.stringify({ tipo: 'terrestre', acionado_em: new Date(agora + 3600e3).toISOString() }) }))), 'acionamento no futuro: recusado');
chk(/tipo_operacao_invalido/.test(await erroDe(rpc(resp1, 'criar_operacao', { p_codigo: 'X Y', p_retencao_horas: 0,
  p_dados: JSON.stringify({ tipo: 'outras', acionado_em: new Date(agora).toISOString() }) }))), '"Outras" sem o texto: recusado');
const atu = await rpc(resp1, 'atualizar_operacao', { p_operacao: antiga.id, p_dados: JSON.stringify({ tipo: 'aquatica', acionado_em: new Date(agora - 60e3).toISOString() }) });
chk(atu.tipo === 'aquatica' && atu.tipo_outro === null && atu.atualizado_por_nome === 'Sgt Um', 'operação antiga completada depois');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'atualizar_operacao', { p_operacao: op.id, p_dados: '{}' }))), 'responsável de outra operação não edita');
const info = await rpc(null, 'info_operacao', { p_token: op.token_civil });
chk(info.operacao === 'OP TESTE' && !('descricao' in info) && !('local_endereco' in info), 'participante continua vendo só o nome da operação');

console.log('Ficha da vítima');
let v = await rpc(resp1, 'salvar_vitima', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'João', idade: 34, caracteristicas: 'alto', roupas: 'camisa azul' }) });
chk(v.nome === 'João' && v.idade === 34, 'ficha criada');
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_vitima', { p_operacao: op.id, p_id: v.id, p_dados: JSON.stringify({ idade: 200 }) }))), 'idade fora de 0–130: recusada');
const caminho = op.id + '/' + v.id + '/' + '11111111-1111-4111-8111-111111111111.jpg';
chk(/foto_nao_enviada/.test(await erroDe(rpc(resp1, 'definir_foto_vitima', { p_vitima: v.id, p_caminho: caminho }))), 'registrar foto sem o arquivo no Storage: recusado');
await como(resp1, `insert into storage.objects (bucket_id, name) values ('vitimas', $1)`, [caminho]);
chk(true, 'responsável da operação envia o arquivo ao bucket vitimas (regra do Storage)');
chk(/row-level security/.test(await erroDe(como(resp2, `insert into storage.objects (bucket_id, name) values ('vitimas', $1)`, [op.id + '/' + v.id + '/22222222-2222-4222-8222-222222222222.jpg']))), 'responsável de outra operação não envia foto');
v = await rpc(resp1, 'definir_foto_vitima', { p_vitima: v.id, p_caminho: caminho });
chk(v.foto_caminho === caminho, 'foto registrada na ficha');
chk((await como(resp1, `select count(*)::int n from storage.objects where bucket_id='vitimas'`)).rows[0].n === 1, 'responsável vê a foto (regra de leitura)');
chk((await como(resp1, `select count(*)::int n from public.vitimas`)).rows[0].n === 1, 'responsável lê a ficha');
chk((await como(resp2, `select count(*)::int n from public.vitimas`)).rows[0].n === 0, 'responsável de outra operação não lê a ficha');

console.log('Grupos e ingresso pelo link do grupo');
const g = await rpc(resp1, 'salvar_grupo', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'Polícia Civil', cor: '#3b82f6' }) });
const g2 = await rpc(resp1, 'salvar_grupo', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'Bombeiros' }) });
chk(/grupo_existente/.test(await erroDe(rpc(resp1, 'salvar_grupo', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'polícia civil' }) }))), 'nome de grupo repetido: recusado');
const link = await rpc(resp1, 'link_do_grupo', { p_grupo: g.id });
chk(link.token && link.token.length === 64, 'link do grupo gerado');
const infoG = await rpc(null, 'info_operacao', { p_token: link.token });
chk(infoG.grupo === 'Polícia Civil' && JSON.stringify(infoG.tipos_permitidos) === '["civil"]', 'tela inicial pelo link do grupo mostra o grupo (só civil)', infoG);
const cpf = '52998224725', tel = '21998765432';
const pA = await rpc(anA, 'ingressar', { p_token: link.token, p_nome: 'Ana', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
chk(pA.grupo === 'Polícia Civil' && pA.tipo === 'civil', 'entra pelo link do grupo: no grupo e como civil (link não concede militar)', pA);
const pB = await rpc(anB, 'ingressar', { p_token: op.token_civil, p_nome: 'Beto', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
const pC = await rpc(anC, 'ingressar', { p_token: op.token_civil, p_nome: 'Caio', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
await rpc(resp1, 'definir_membro', { p_grupo: g.id, p_participante: pB.participante_id, p_papel: 'responsavel' });
await rpc(resp1, 'definir_membro', { p_grupo: g2.id, p_participante: pC.participante_id, p_papel: 'membro' });
const papelA = (await como(anA, `select papel, origem from public.grupo_membros`)).rows;
chk(papelA.length === 1 && papelA[0].papel === 'membro' && papelA[0].origem === 'link', 'participante lê só a própria linha de membro (papel membro, pelo link)', papelA);
chk((await como(anA, `select nome from public.grupos`)).rows.map((r) => r.nome).join() === 'Polícia Civil', 'participante vê só o grupo dele');
chk((await como(anC, `select nome from public.grupos`)).rows.map((r) => r.nome).join() === 'Bombeiros', 'outro participante vê só o grupo dele');
chk((await como(anA, `select count(*)::int n from public.grupo_convites`)).rows[0].n === 0, 'participante não lê os links dos grupos');
chk((await como(anA, `select count(*)::int n from public.vitimas`)).rows[0].n === 0, 'participante não lê fichas de vítimas');
chk((await como(anA, `select count(*)::int n from storage.objects where bucket_id='vitimas'`)).rows[0].n === 0, 'participante não vê a foto da vítima');
chk((await como(resp2, `select count(*)::int n from public.grupos`)).rows[0].n === 0, 'responsável de outra operação não vê os grupos');
chk((await como(resp1, `select count(*)::int n from public.grupo_membros`)).rows[0].n === 3, 'responsável da operação vê todos os vínculos');
const meus = await rpc(anB, 'meus_grupos', { p_participante: pB.participante_id });
chk(meus.length === 1 && meus[0].papel === 'responsavel', 'meus_grupos: responsável do grupo no celular', meus);
chk(/row-level security|permission denied/.test(await erroDe(como(anA, `insert into public.grupo_membros (grupo_id, participante_id, operacao_id) values ($1, $2, $3)`, [g2.id, pA.participante_id, op.id]))), 'participante não grava vínculo direto na tabela');
const novo = await rpc(resp1, 'gerar_novo_link_grupo', { p_grupo: g.id });
chk(novo.token !== link.token && (await rpc(null, 'info_operacao', { p_token: link.token })) === null, 'novo link invalida o anterior na hora');

console.log('Trilha: lote com confirmação por ponto');
const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const M = 1 / 111320;
const pt = (n, lat, lng, t) => ({ id: uid(n), lat, lng, prec: 8, t: t == null ? Date.now() : t });
let lote = await rpc(anA, 'enviar_posicoes_lote', { p_participante: pA.participante_id, p_gps: 'ok', p_pontos: JSON.stringify([
  pt(1, -22.9, -43.2), { id: 'nao-e-uuid', lat: -22.9, lng: -43.2, t: Date.now() }, pt(2, -22.9, -43.2, Date.parse('2001-01-01'))]) });
chk(lote.confirmados.length === 1 && lote.confirmados[0] === uid(1) && lote.recusados.length === 2, 'confirma o válido e recusa os inválidos com o motivo', lote);
chk(lote.recusados.some((r) => r.motivo === 'fora_do_periodo') && lote.recusados.some((r) => r.motivo === 'invalido'), 'motivos: fora_do_periodo e invalido');
lote = await rpc(anA, 'enviar_posicoes_lote', { p_participante: pA.participante_id, p_gps: 'ok', p_pontos: JSON.stringify([pt(1, -22.9, -43.2)]) });
chk(lote.confirmados.length === 1 && lote.inseridos === 0, 'reenvio do mesmo ponto: confirmado de novo sem duplicar');
chk((await db.query(`select count(*)::int n from public.posicoes where participante_id = $1`, [pA.participante_id])).rows[0].n === 1, 'um único ponto gravado');
const sv = await rpc(anA, 'sinal_vida', { p_participante: pA.participante_id, p_rastreando: true, p_gps: 'ok' });
chk(sv.gps_intervalo_s === 15, 'sinal_vida informa o intervalo de GPS da operação');
const cfg = await rpc(resp1, 'configurar_gps_operacao', { p_operacao: op.id, p_intervalo_s: 20, p_lacuna_s: 90 });
chk(cfg.gps_intervalo_s === 20 && cfg.gps_lacuna_s === 90, 'intervalo e limite de falha configuráveis');
chk(/gps_config_invalida/.test(await erroDe(rpc(resp1, 'configurar_gps_operacao', { p_operacao: op.id, p_intervalo_s: 60, p_lacuna_s: 40 }))), 'limite de falha menor que o intervalo: recusado');

console.log('Destino ao grupo, eventos pela trilha e controle de retorno');
const setor = await rpc(resp1, 'salvar_setor', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'S1', forma: 'circulo', centro_lat: -22.95, centro_lng: -43.2, raio_m: 300 }) });
const base = await rpc(resp1, 'salvar_ponto', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ categoria: 'BASE', titulo: 'Base 1', lat: -22.9, lng: -43.2, raio_m: 100 }) });
chk(base.categoria === 'BASE' && base.raio_m === 100, 'ponto de interesse do tipo Base, com raio');
let n = 10;
async function andar(anon, part, lat, lng, t) { return rpc(anon, 'enviar_posicoes_lote', { p_participante: part, p_gps: 'ok', p_pontos: JSON.stringify([pt(n++, lat, lng, t)]) }); }
await andar(anB, pB.participante_id, -22.9, -43.2);   // B na base
chk(/grupo_vazio/.test(await erroDe(rpc(resp1, 'enviar_destino_grupo', { p_grupo: (await rpc(resp1, 'salvar_grupo', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'Vazio' }) })).id,
  p_nome: 'X', p_lat: -22.95, p_lng: -43.2 }))), 'grupo sem membros de campo: recusado');
chk(/grupo_sem_responsavel/.test(await erroDe(rpc(resp1, 'enviar_destino_grupo', { p_grupo: g2.id, p_nome: 'X', p_lat: -22.95, p_lng: -43.2, p_publico: 'responsavel' }))), 'só o responsável, num grupo sem responsável: recusado');
let env = await rpc(resp1, 'enviar_destino_grupo', { p_grupo: g.id, p_nome: 'Setor S1', p_lat: -22.95, p_lng: -43.2, p_publico: 'responsavel', p_modo: 'a_pe',
  p_setor: setor.id, p_ponto: null, p_base: base.id, p_raio_base_m: null, p_prazo_min: 5 });
const missao = env.missao;
chk(env.destinatarios === 1 && env.acompanhados === 2 && missao.raio_base_m === 100, 'só o responsável recebe o destino; os 2 membros são acompanhados', env);
const dB = await rpc(anB, 'meu_destino', { p_participante: pB.participante_id });
const dA = await rpc(anA, 'meu_destino', { p_participante: pA.participante_id });
chk(dB && dB.missao && dB.missao.pode_finalizar === true && dB.missao.grupo === 'Polícia Civil', 'celular do responsável do grupo: destino com a missão e o botão de finalizar', dB);
chk(dA === null, 'membro comum não recebe o destino (público: só o responsável)');
await andar(anA, pA.participante_id, -22.9 + 400 * M, -43.2);
let al = (await db.query(`select tipo from public.alertas order by id`)).rows.map((r) => r.tipo);
chk(al.join() === 'deslocamento_iniciado', 'início do deslocamento detectado pela trilha (≥ 100 m da posição no envio)', al);
await andar(anA, pA.participante_id, -22.95, -43.2);
al = (await db.query(`select tipo from public.alertas order by id`)).rows.map((r) => r.tipo);
chk(!al.includes('chegou_setor'), '1 ponto dentro do setor ainda não conta como chegada');
await andar(anA, pA.participante_id, -22.9501, -43.2001);
al = (await db.query(`select tipo from public.alertas order by id`)).rows.map((r) => r.tipo);
chk(al.join() === 'deslocamento_iniciado,chegou_setor', 'chegada ao setor com 2 pontos seguidos dentro do círculo', al);
await andar(anA, pA.participante_id, -22.9502, -43.2002);
chk((await db.query(`select count(*)::int n from public.alertas`)).rows[0].n === 2, 'novos pontos não repetem alertas');
chk(/sem_permissao/.test(await erroDe(rpc(anA, 'finalizar_busca', { p_missao: missao.id }))), 'membro comum não finaliza a busca');
const fin = await rpc(anB, 'finalizar_busca', { p_missao: missao.id });
chk(fin.status === 'busca_finalizada' && fin.prazo_retorno_em, 'responsável do grupo finaliza a busca pelo celular; prazo de retorno começa', fin.status);
const volta = await rpc(anA, 'meu_destino', { p_participante: pA.participante_id });
chk(volta && /Volte para a base/.test(volta.nome) && volta.missao.volta_base === true, 'todos recebem "Volte para a base"', volta && volta.nome);
chk(/sem_permissao/.test(await erroDe(rpc(resp1, 'verificar_retornos', {}))), 'verificar_retornos sem operação: só o agendador (pg_cron)');
chk((await rpc(resp1, 'verificar_retornos', { p_operacao: op.id })) === 0, 'antes do prazo: sem alerta de atraso');
await db.query(`update public.missoes set prazo_retorno_em = now() - interval '1 minute' where id = $1`, [missao.id]);
chk((await rpc(resp1, 'verificar_retornos', { p_operacao: op.id })) === 1, 'prazo vencido sem todos na base: alerta gerado');
const crit2 = (await db.query(`select nivel, titulo, texto from public.alertas where tipo = 'retorno_atrasado'`)).rows[0];
chk(crit2 && crit2.nivel === 'critico' && /PERDIDA/.test(crit2.titulo) && /Ana/.test(crit2.texto) && /Beto/.test(crit2.texto), 'alerta crítico lista quem falta', crit2);
chk((await db.query(`select verificar_retornos() n`)).rows[0].n === 0, 'pg_cron (sem usuário) roda e não repete o mesmo alerta');
await andar(anA, pA.participante_id, -22.9, -43.2);
chk((await db.query(`select status from public.missoes where id = $1`, [missao.id])).rows[0].status === 'retorno_atrasado', 'um membro na base, outro não: continua atrasado');
await andar(anB, pB.participante_id, -22.9002, -43.2);
const fim = (await db.query(`select status from public.missoes where id = $1`, [missao.id])).rows[0].status;
const tbase = (await db.query(`select texto from public.alertas where tipo = 'chegou_base'`)).rows[0];
chk(fim === 'na_base' && tbase && /depois do prazo/.test(tbase.texto), 'todos na base: missão "na base" e alerta informa que foi depois do prazo', [fim, tbase]);
chk((await rpc(anA, 'meu_destino', { p_participante: pA.participante_id })) === null, 'navegação até a base encerrada ao chegarem');
chk((await como(anA, `select count(*)::int n from public.alertas`)).rows[0].n === 0, 'participante não lê alertas');
chk((await como(resp2, `select count(*)::int n from public.missoes`)).rows[0].n === 0, 'responsável de outra operação não lê os deslocamentos');
const ack = await rpc(resp1, 'reconhecer_alerta', { p_alerta: (await db.query(`select id from public.alertas where tipo='retorno_atrasado'`)).rows[0].id });
chk(ack.reconhecido_por_nome === 'Sgt Um', 'Ciente registra quem reconheceu');
// polígono
const poli = await rpc(resp1, 'salvar_setor', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'P1', forma: 'poligono', pontos: [[-22.80, -43.30], [-22.80, -43.10], [-22.70, -43.10], [-22.70, -43.30]] }) });
const dentro = (await db.query(`select public.ponto_no_setor(s, -22.75, -43.2) d, public.ponto_no_setor(s, -22.85, -43.2) f from public.setores s where id = $1`, [poli.id])).rows[0];
chk(dentro.d === true && dentro.f === false, 'ponto dentro/fora de setor desenhado (polígono)');

console.log('Encontrei a vítima (condição só para os responsáveis)');
const anM = await usuario(null, true);
const pM = await rpc(anM, 'ingressar', { p_token: op.token_militar, p_nome: 'Cb Militar', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
console.log('Mapa do civil: integrantes do próprio grupo (migração 015)');
{
  // posições recentes para os civis do grupo, o militar sem grupo e o responsável do grupo
  await db.query(`update public.participantes set ultima_lat = -22.9, ultima_lng = -43.2, ultima_precisao = 8,
                    ultima_posicao_em = now(), rastreando = true, removido = false, liberado_em = null
                  where id = any($1::uuid[])`, [[pA.participante_id, pB.participante_id, pC.participante_id, pM.participante_id]]);
  const grupoDe = async (pid) => (await db.query(`select count(*)::int n from public.grupo_membros where participante_id = $1`, [pid])).rows[0].n;
  chk((await grupoDe(pM.participante_id)) === 0 && (await grupoDe(pA.participante_id)) === 1, 'pré-condição: militar sem grupo; civil no grupo G1');
  const porId = (lista) => Object.fromEntries((lista || []).map((x) => [x.id, x]));
  const eqA = await rpc(anA, 'equipe_no_mapa', { p_participante: pA.participante_id });
  const vistosA = porId(eqA);
  chk(vistosA[pB.participante_id] && vistosA[pB.participante_id].tipo === 'civil', 'civil vê o integrante civil do próprio grupo (responsável do grupo)', eqA);
  chk(vistosA[pB.participante_id] && vistosA[pB.participante_id].nome === 'Beto' && vistosA[pB.participante_id].grupo_papel === 'responsavel', 'nome e papel no grupo para quem é do mesmo grupo');
  chk(vistosA[pB.participante_id] && vistosA[pB.participante_id].grupo_cor === '#3b82f6' && vistosA[pB.participante_id].grupo_nome === 'Polícia Civil', 'cor e nome do grupo em comum');
  chk(vistosA[pM.participante_id] && vistosA[pM.participante_id].nome === null && vistosA[pM.participante_id].grupo_id === null, 'militar sem grupo continua visível, sem nome nem grupo (como antes)');
  chk(!vistosA[pC.participante_id], 'civil de OUTRO grupo não aparece para o civil do G1', Object.keys(vistosA));
  chk(!vistosA[pA.participante_id], 'a própria pessoa não aparece na lista dela');
  const eqC = await rpc(anC, 'equipe_no_mapa', { p_participante: pC.participante_id });
  chk(!porId(eqC)[pA.participante_id] && !porId(eqC)[pB.participante_id], 'civil de outro grupo NÃO vê integrantes do G1', Object.keys(porId(eqC)));
  chk(porId(eqC)[pM.participante_id] && porId(eqC)[pM.participante_id].nome === null, 'quem está no G2 vê o militar sem grupo, sem nome');
  const texto = JSON.stringify(eqA) + JSON.stringify(eqC);
  chk(!/cpf|telefone|trilha/i.test(texto) && !texto.includes('52998224725') && !texto.includes('21998765432'), 'nenhum CPF, telefone ou trilha na resposta');
  await db.query(`update public.participantes set rastreando = false where id = $1`, [pB.participante_id]);
  const eqA2 = await rpc(anA, 'equipe_no_mapa', { p_participante: pA.participante_id });
  chk(!porId(eqA2)[pB.participante_id], 'integrante do grupo que parou de compartilhar some do mapa do colega');
  await db.query(`update public.participantes set rastreando = true where id = $1`, [pB.participante_id]);
  chk(/participante_invalido/.test(await erroDe(rpc(anC, 'equipe_no_mapa', { p_participante: pA.participante_id }))), 'não consulta o mapa em nome de outro participante');
  const g1 = await db.query(`select count(*)::int n from public.grupo_membros where participante_id = $1`, [pC.participante_id]);
  chk(g1.rows[0].n === 1, 'pré-condição: civil do G2 segue no grupo');
}

const cidV = '33333333-3333-4333-8333-333333333333';
const neutra = await rpc(anM, 'participante_registrar_vitima', { p_participante: pM.participante_id, p_condicao: 'obito',
  p_lat: -22.91, p_lng: -43.21, p_precisao: 8, p_posicao_em: new Date().toISOString(), p_client_id: cidV });
chk(neutra.categoria === 'VITIMA' && neutra.texto === 'Localizada, ver protocolo' && !/obito|viva|morta/i.test(JSON.stringify(neutra)),
  'registro devolve só a mensagem neutra (sem a condição)', neutra);
const neutra2 = await rpc(anM, 'participante_registrar_vitima', { p_participante: pM.participante_id, p_condicao: 'viva', p_client_id: cidV });
chk(neutra2.id === neutra.id && (await db.query(`select count(*)::int n from public.vitima_localizacoes`)).rows[0].n === 1, 'reenvio com o mesmo client_id não duplica');
const reg = (await como(resp1, `select condicao, registrado_por_nome, registrado_por_tipo, lat, registrado_em from public.vitima_localizacoes`)).rows;
chk(reg.length === 1 && reg[0].condicao === 'obito' && reg[0].registrado_por_nome === 'Cb Militar' && reg[0].registrado_por_tipo === 'militar' && reg[0].lat === -22.91 && reg[0].registrado_em,
  'responsável da operação lê condição, local, data/hora e quem registrou', reg);
chk((await como(anM, `select count(*)::int n from public.vitima_localizacoes`)).rows[0].n === 0, 'quem registrou NÃO lê a condição (RLS)');
chk((await como(anA, `select count(*)::int n from public.vitima_localizacoes`)).rows[0].n === 0, 'outro participante de campo NÃO lê a condição (RLS)');
chk((await como(resp2, `select count(*)::int n from public.vitima_localizacoes`)).rows[0].n === 0, 'responsável de outra operação NÃO lê a condição');
chk(/permission denied/.test(await erroDe(como(null, `select * from public.vitima_localizacoes`, [], 'anon'))), 'anon não tem acesso à tabela');
chk(/permission denied|row-level security/.test(await erroDe(como(anM, `insert into public.vitima_localizacoes (operacao_id, participante_id, mensagem_id, condicao, registrado_por, registrado_por_nome, registrado_por_tipo)
  values ($1, $2, $3, 'viva', $4, 'x', 'civil')`, [op.id, pM.participante_id, neutra.id, anM]))), 'participante não grava direto na tabela');
const minhas = (await como(anM, `select texto, categoria from public.mensagens where direcao = 'entrada'`)).rows;
chk(minhas.length === 1 && minhas[0].texto === 'Localizada, ver protocolo', 'quem registrou vê na conversa só o termo neutro', minhas);
chk((await como(anA, `select count(*)::int n from public.mensagens where categoria = 'VITIMA'`)).rows[0].n === 0, 'outro participante não vê o registro');
const alV = (await como(resp1, `select nivel, titulo, texto, lat from public.alertas where tipo = 'vitima_localizada'`)).rows;
chk(alV.length === 1 && alV[0].nivel === 'critico' && alV[0].lat === -22.91 && !/obito|óbito|viva|morta/i.test(alV[0].titulo + alV[0].texto),
  'alerta crítico ao responsável, com texto neutro', alV);
chk(/tipo_invalido/.test(await erroDe(rpc(anA, 'participante_enviar_mensagem', { p_participante: pA.participante_id, p_categoria: 'VITIMA', p_texto: 'morta' }))),
  'categoria VITIMA com texto livre: recusada');
chk(/dados_invalidos/.test(await erroDe(rpc(anA, 'participante_registrar_vitima', { p_participante: pA.participante_id, p_condicao: 'ferida' }))), 'condição inválida: recusada');
chk(/participante_invalido/.test(await erroDe(rpc(anA, 'participante_registrar_vitima', { p_participante: pM.participante_id, p_condicao: 'viva' }))), 'não registra em nome de outro participante');
chk(/permission denied/.test(await erroDe(como(null, `select public.participante_registrar_vitima($1, 'viva')`, [pM.participante_id], 'anon'))), 'anon não chama a função');
const pubV = (await db.query(`select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'vitima_localizacoes'`)).rows;
chk(pubV.length === 1, 'vitima_localizacoes publicada no Realtime');

console.log('Responsável registra vítima encontrada (migração 025)');
{
  const opV = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP VITIMA RESP', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uE = await usuario(null, true);
  const enc = await rpc(uE, 'ingressar', { p_token: opV.token_militar, p_nome: 'Sd Achou', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const r = await rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'viva', p_lat: -22.95, p_lng: -43.25, p_precisao: 6,
    p_posicao_em: new Date().toISOString(), p_encontrou: enc.participante_id });
  chk(r.mensagem.categoria === 'VITIMA' && r.mensagem.texto === 'Localizada, ver protocolo' && r.registro.condicao === 'viva', 'responsável registra a vítima encontrada (mensagem neutra + condição)', r);
  const rv = (await como(resp1, `select condicao, registrado_por_tipo, registrado_por_nome, lat from public.vitima_localizacoes where operacao_id = $1`, [opV.id])).rows;
  chk(rv.length === 1 && rv[0].registrado_por_tipo === 'responsavel' && /Sgt Um \(encontrada por Sd Achou\)/.test(rv[0].registrado_por_nome) && rv[0].lat === -22.95,
    'registro com quem registrou (responsável) e quem encontrou', rv);
  const pr = (await db.query(`select tipo, nome from public.participantes where operacao_id = $1 and user_id = $2`, [opV.id, resp1])).rows;
  chk(pr.length === 1 && pr[0].tipo === 'responsavel', 'o registro do responsável na operação é criado se faltava', pr);
  const al = (await como(resp1, `select nivel, texto, participante_id from public.alertas where operacao_id = $1 and tipo = 'vitima_localizada'`, [opV.id])).rows;
  chk(al.length === 1 && al[0].nivel === 'critico' && al[0].participante_id === enc.participante_id && !/viva|óbito|obito|morta/i.test(al[0].texto),
    'alerta crítico neutro para os responsáveis, apontando quem encontrou', al);
  const dv = (await como(resp1, `select titulo from public.diario where operacao_id = $1 and tipo = 'vitima_localizada'`, [opV.id])).rows;
  chk(dv.length === 1 && /VIVA/.test(dv[0].titulo), 'entra no diário com a condição', dv);
  chk((await como(uE, `select count(*)::int n from public.mensagens where categoria = 'VITIMA'`)).rows[0].n === 0, 'participante de campo não vê o registro do responsável');
  const semLocal = await rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'obito' });
  chk(semLocal.registro.lat === null && semLocal.registro.condicao === 'obito', 'pode registrar sem localização (segunda vítima, por exemplo)', semLocal.registro);
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'viva' }))), 'responsável de outra operação não registra');
  chk(/sem_permissao/.test(await erroDe(rpc(uE, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'viva' }))), 'participante de campo não usa a função do responsável');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'ferida' }))), 'condição inválida: recusada');
  chk(/posicao_invalida/.test(await erroDe(rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'viva', p_lat: -22.9 }))), 'só latitude, sem longitude: recusada');
  chk(/participante_invalido/.test(await erroDe(rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'viva', p_encontrou: pM.participante_id }))), 'quem encontrou precisa ser desta operação');
  chk(/permission denied/.test(await erroDe(como(null, `select public.responsavel_registrar_vitima($1, 'viva')`, [opV.id], 'anon'))), 'anon não chama a função');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opV.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opV.id, p_condicao: 'viva' }))), 'operação encerrada: não registra');
}

console.log('Tempo de permanência em setor');
{
  const opP = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP PERMANENCIA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre', acionado_em: new Date(Date.now() - 6 * 3600e3).toISOString() }) });
  await db.query(`update public.operacoes set criada_em = now() - interval '5 hours' where id = $1`, [opP.id]);
  chk(opP.permanencia_limite_min === 60, 'limite padrão de permanência: 60 min', opP.permanencia_limite_min);
  const setorP = await rpc(resp1, 'salvar_setor', { p_operacao: opP.id, p_id: null, p_dados: JSON.stringify({ nome: 'Mata', forma: 'circulo', centro_lat: -23.5, centro_lng: -46.6, raio_m: 300 }) });
  const [uS, uG1, uG2] = [await usuario(null, true), await usuario(null, true), await usuario(null, true)];
  const solo = await rpc(uS, 'ingressar', { p_token: opP.token_militar, p_nome: 'Solo', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const g1 = await rpc(uG1, 'ingressar', { p_token: opP.token_militar, p_nome: 'Gama', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const g2m = await rpc(uG2, 'ingressar', { p_token: opP.token_civil, p_nome: 'Delta', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const grpP = await rpc(resp1, 'salvar_grupo', { p_operacao: opP.id, p_id: null, p_dados: JSON.stringify({ nome: 'Equipe Alfa' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: grpP.id, p_participante: g1.participante_id, p_papel: 'responsavel' });
  await rpc(resp1, 'definir_membro', { p_grupo: grpP.id, p_participante: g2m.participante_id, p_papel: 'membro' });
  const T0 = Date.now() - 150 * 60e3;
  const DENTRO = [-23.5005, -46.6003], FORA = [-23.51, -46.6];
  const minT = (m) => T0 + m * 60e3;
  async function trilha(u, pid, pts) {
    return rpc(u, 'enviar_posicoes_lote', { p_participante: pid, p_gps: 'ok', p_pontos: JSON.stringify(pts.map(([m, onde]) => pt(n++, onde[0], onde[1], minT(m)))) });
  }
  const alertasP = async () => (await db.query(`select tipo, titulo, texto, grupo_id, participante_id, chave from public.alertas where operacao_id = $1 and tipo = 'permanencia_setor' order by id`, [opP.id])).rows;
  const perms = async (pid) => (await db.query(`select id, entrou_em, saiu_em, avisado_min from public.setor_permanencias where participante_id = $1 order by entrou_em`, [pid])).rows;

  // pessoa sozinha: entra (2 pontos dentro), fica 65 min
  await trilha(uS, solo.participante_id, [[0, FORA], [1, DENTRO], [2, DENTRO]]);
  let ps = await perms(solo.participante_id);
  chk(ps.length === 1 && !ps[0].saiu_em && Math.abs(Date.parse(ps[0].entrou_em) - minT(1)) < 1500, 'entrada no setor pela trilha: começa no 1º ponto dentro', ps);
  const passos = []; for (let m = 7; m <= 55; m += 6) passos.push([m, DENTRO]);
  await trilha(uS, solo.participante_id, passos);
  chk((await alertasP()).length === 0, 'antes de 1 h no setor: sem alerta');
  await trilha(uS, solo.participante_id, [[63, DENTRO], [64, FORA], [65, DENTRO], [66, DENTRO]]);   // 1 ponto fora (oscilação) não é saída
  let al = await alertasP();
  chk(al.length === 1 && al[0].participante_id === solo.participante_id && /Solo/.test(al[0].titulo) && /1 h/.test(al[0].titulo) && /Avalie a troca/.test(al[0].texto),
    'passou de 1 h: um alerta para o responsável avaliar a troca', al);
  for (let m = 67; m <= 75; m += 2) await trilha(uS, solo.participante_id, [[m, DENTRO]]);
  chk((await alertasP()).length === 1, 'novos pontos no setor não repetem o alerta');
  await trilha(uS, solo.participante_id, [[76, DENTRO]]);   // reenvio do mesmo trecho com outros pontos não duplica
  ps = await perms(solo.participante_id);
  chk(ps.length === 1 && !ps[0].saiu_em && ps[0].avisado_min === 60, 'continua a mesma permanência (avisado até 60 min)', ps);
  // sai (3 pontos fora) e volta em 3 min: mesma permanência (não zera o tempo)
  await trilha(uS, solo.participante_id, [[77, FORA], [77.5, FORA], [78, FORA]]);
  ps = await perms(solo.participante_id);
  chk(ps.length === 1 && ps[0].saiu_em && Math.abs(Date.parse(ps[0].saiu_em) - minT(77)) < 1500, 'saída: 3 pontos fora; termina no 1º ponto fora', ps);
  await trilha(uS, solo.participante_id, [[80, DENTRO], [80.5, DENTRO]]);
  ps = await perms(solo.participante_id);
  chk(ps.length === 1 && !ps[0].saiu_em, 'voltou em menos de 5 min: a permanência continua (oscilação na borda)', ps);
  const resto = []; for (let m = 85; m <= 122; m += 6) resto.push([m, DENTRO]);
  await trilha(uS, solo.participante_id, resto);
  al = await alertasP();
  chk(al.length === 2 && /2 h/.test(al[1].titulo), '2× o limite: um segundo alerta (um por limite atingido)', al.map((a) => a.titulo));

  // grupo: dois membros no setor → UM alerta do grupo
  // os dois celulares enviam ao mesmo tempo (lotes intercalados)
  for (let m = 70; m <= 136; m += 6) {
    await trilha(uG1, g1.participante_id, m === 70 ? [[69, FORA], [m, DENTRO]] : [[m, DENTRO]]);
    await trilha(uG2, g2m.participante_id, m === 70 ? [[69, FORA], [m, DENTRO]] : [[m, DENTRO]]);
  }
  al = (await alertasP()).filter((a) => a.grupo_id === grpP.id);
  chk(al.length === 1 && /Equipe Alfa/.test(al[0].titulo) && /Gama/.test(al[0].texto) && /Delta/.test(al[0].texto), 'grupo no mesmo setor: um alerta só, listando os membros', al);

  // configuração do limite
  chk(/sem_permissao/.test(await erroDe(rpc(uS, 'configurar_permanencia', { p_operacao: opP.id, p_limite_min: 30 }))), 'participante não muda o limite');
  chk(/permanencia_invalida/.test(await erroDe(rpc(resp1, 'configurar_permanencia', { p_operacao: opP.id, p_limite_min: 5 }))), 'limite fora de 10–720 min: recusado');
  const cfg = await rpc(resp1, 'configurar_permanencia', { p_operacao: opP.id, p_limite_min: 0 });
  chk(cfg.permanencia_limite_min === 0, 'responsável desliga o alerta (0)');
  await trilha(uG1, g1.participante_id, [[140, DENTRO], [145, DENTRO]]);
  chk((await alertasP()).length === 3, 'desligado: não gera novos alertas');
  await rpc(resp1, 'configurar_permanencia', { p_operacao: opP.id, p_limite_min: 45 });
  const dlim = (await db.query(`select titulo from public.diario where operacao_id = $1 and tipo = 'permanencia_limite' order by id`, [opP.id])).rows;
  chk(dlim.length === 2 && /45 min/.test(dlim[1].titulo), 'mudança do limite registrada no diário', dlim);
  const dal = (await db.query(`select categoria from public.diario where operacao_id = $1 and tipo = 'alerta_permanencia_setor'`, [opP.id])).rows;
  chk(dal.length === 3 && dal.every((x) => x.categoria === 'alerta'), 'alertas de permanência entram no diário como Alerta', dal);

  // leitura (RLS) e deslocamentos continuam funcionando com o novo gancho
  chk((await como(resp1, `select count(*)::int n from public.setor_permanencias where operacao_id = $1`, [opP.id])).rows[0].n >= 3, 'responsável lê as permanências');
  chk((await como(uS, `select count(*)::int n from public.setor_permanencias`)).rows[0].n === 0, 'participante não lê as permanências');
  chk((await como(resp2, `select count(*)::int n from public.setor_permanencias where operacao_id = $1`, [opP.id])).rows[0].n === 0, 'responsável de outra operação não lê');
  chk(/permission denied/.test(await erroDe(como(resp1, `select * from public.setor_presenca`))), 'estado interno (setor_presenca) não é lido pelo navegador');
  const pub = (await db.query(`select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'setor_permanencias'`)).rows;
  chk(pub.length === 1, 'setor_permanencias publicada no Realtime');
  const gancho = (await db.query(`select prosrc from pg_proc where proname = 'apos_posicoes'`)).rows;
  chk(gancho.length === 1 && /apos_posicoes_missoes/.test(gancho[0].prosrc) && /avaliar_permanencia/.test(gancho[0].prosrc), 'gancho apos_posicoes chama deslocamentos e permanência');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opP.id });
}

console.log('Fotos: setor, localização pendente e atualização pelo GPS');
{
  const opF = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP FOTOS', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre', acionado_em: new Date(Date.now() - 3 * 3600e3).toISOString() }) });
  await db.query(`update public.operacoes set criada_em = now() - interval '2 hours' where id = $1`, [opF.id]);
  const setF = await rpc(resp1, 'salvar_setor', { p_operacao: opF.id, p_id: null, p_dados: JSON.stringify({ nome: 'Margem', forma: 'circulo', centro_lat: -23.6, centro_lng: -46.7, raio_m: 400 }) });
  const [uF, uF2] = [await usuario(null, true), await usuario(null, true)];
  const pF = await rpc(uF, 'ingressar', { p_token: opF.token_civil, p_nome: 'Fotógrafa', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const pF2 = await rpc(uF2, 'ingressar', { p_token: opF.token_civil, p_nome: 'Outro', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  let k = 900;
  async function foto(u, part, origem, extra) {
    const cid = uid(k++);
    await como(u, `insert into storage.objects (bucket_id, name) values ('fotos', $1)`, [opF.id + '/' + part + '/' + cid + '.jpg']);
    const f = await rpc(u, 'registrar_foto', Object.assign({ p_participante: part, p_client_id: cid, p_origem: origem, p_lat: null, p_lng: null, p_precisao: null,
      p_posicao_em: null, p_capturada_em: new Date().toISOString(), p_legenda: '', p_bytes: 1000, p_largura: 800, p_altura: 600 }, extra || {}));
    return { f, cid };
  }
  // com GPS no momento: dados completos e setor calculado
  const agora = Date.now();
  const a = await foto(uF, pF.participante_id, 'gps', { p_lat: -23.601, p_lng: -46.7005, p_precisao: 6, p_posicao_em: new Date(agora - 2000).toISOString(), p_capturada_em: new Date(agora).toISOString() });
  chk(a.f.origem_posicao === 'gps' && a.f.setor_id === setF.id && a.f.setor_nome === 'Margem' && a.f.capturada_em && a.f.precisao === 6 && a.f.autor_nome === 'Fotógrafa',
    'foto com GPS: horário do aparelho, coordenadas, precisão, operação, setor e autor gravados na tabela', a.f);
  // sem GPS: fica pendente; o celular completa quando o GPS responder
  const capt = Date.now() - 60e3;
  const b = await foto(uF, pF.participante_id, 'pendente', { p_capturada_em: new Date(capt).toISOString() });
  chk(b.f.origem_posicao === 'pendente' && b.f.lat === null && b.f.setor_id === null, 'sem GPS: foto registrada mesmo assim, com localização pendente', b.f);
  chk(/local_fora_do_prazo/.test(await erroDe(rpc(uF, 'atualizar_local_foto', { p_participante: pF.participante_id, p_client_id: b.cid,
    p_lat: -23.6, p_lng: -46.7, p_precisao: 10, p_posicao_em: new Date(capt + 15 * 60e3).toISOString() }))), 'leitura do GPS muito depois da captura (15 min): recusada');
  chk(/foto_nao_encontrada|participante_invalido/.test(await erroDe(rpc(uF2, 'atualizar_local_foto', { p_participante: pF2.participante_id, p_client_id: b.cid,
    p_lat: -23.6, p_lng: -46.7, p_precisao: 10, p_posicao_em: new Date(capt + 60e3).toISOString() }))), 'outra pessoa não altera o local da foto');
  const b2 = await rpc(uF, 'atualizar_local_foto', { p_participante: pF.participante_id, p_client_id: b.cid,
    p_lat: -23.6002, p_lng: -46.7001, p_precisao: 12, p_posicao_em: new Date(capt + 3 * 60e3).toISOString() });
  chk(b2.origem_posicao === 'gps' && b2.lat === -23.6002 && b2.setor_nome === 'Margem' && b2.local_atualizado_em, 'GPS respondeu 3 min depois: local completado e setor calculado', b2);
  const b3 = await rpc(uF, 'atualizar_local_foto', { p_participante: pF.participante_id, p_client_id: b.cid, p_lat: -23.7, p_lng: -46.8, p_precisao: 5, p_posicao_em: new Date(capt + 4 * 60e3).toISOString() });
  chk(b3.lat === -23.6002, 'local já completado não é trocado por um envio repetido');
  // pendente, mas a trilha GPS tem um ponto do momento da foto: completa sozinha
  const capt2 = Date.now() - 90e3;
  await rpc(uF, 'enviar_posicoes_lote', { p_participante: pF.participante_id, p_gps: 'ok', p_pontos: JSON.stringify([pt(k++, -23.6011, -46.7002, capt2 - 40e3)]) });
  const c = await foto(uF, pF.participante_id, 'pendente', { p_capturada_em: new Date(capt2).toISOString() });
  chk(c.f.origem_posicao === 'trilha' && c.f.lat === -23.6011 && c.f.setor_nome === 'Margem', 'pendente com ponto da trilha 40 s antes: completada pela trilha GPS na hora', c.f);
  // pendente, e a trilha chega depois (celular estava sem internet): completa quando os pontos chegam
  const capt3 = Date.now() - 10 * 60e3;   // longe dos pontos anteriores da trilha
  const d = await foto(uF, pF.participante_id, 'pendente', { p_capturada_em: new Date(capt3).toISOString() });
  chk(d.f.origem_posicao === 'pendente', 'pendente sem ponto na trilha: continua pendente');
  await rpc(uF, 'enviar_posicoes_lote', { p_participante: pF.participante_id, p_gps: 'ok', p_pontos: JSON.stringify([pt(k++, -23.59, -46.69, capt3 + 50e3)]) });
  const d2 = (await db.query(`select origem_posicao, lat, setor_id from public.fotos where client_id = $1`, [d.cid])).rows[0];
  chk(d2.origem_posicao === 'trilha' && d2.lat === -23.59 && d2.setor_id === null, 'pontos da trilha chegaram depois: foto pendente completada (fora de setor = sem setor)', d2);
  // desistiu: sem GPS até o fim do prazo
  const e = await foto(uF, pF.participante_id, 'pendente', { p_capturada_em: new Date(Date.now() - 20 * 60e3).toISOString() });
  const e2 = await rpc(uF, 'atualizar_local_foto', { p_participante: pF.participante_id, p_client_id: e.cid });
  chk(e.f.origem_posicao === 'pendente' && e2.origem_posicao === 'nenhuma', 'GPS não respondeu no prazo: fica "sem localização"');
  // setor criado depois e fotos antigas
  chk(/posicao_invalida/.test(await erroDe(foto(uF, pF.participante_id, 'pendente', { p_lat: -23.6, p_lng: -46.7 }))), 'pendente com coordenadas: recusado');
  // RLS: metadados só para quem tem acesso à operação
  chk((await como(resp1, `select count(*)::int n from public.fotos where operacao_id = $1`, [opF.id])).rows[0].n === 5, 'responsável da operação lê os metadados das fotos');
  chk((await como(resp2, `select count(*)::int n from public.fotos where operacao_id = $1`, [opF.id])).rows[0].n === 0, 'responsável de outra operação não lê');
  chk((await como(uF2, `select count(*)::int n from public.fotos where operacao_id = $1`, [opF.id])).rows[0].n === 0, 'outro participante não lê as fotos de quem tirou');
  chk((await como(uF, `select count(*)::int n from public.fotos where operacao_id = $1`, [opF.id])).rows[0].n === 5, 'quem tirou vê as próprias fotos');
  chk(/permission denied|row-level/.test(await erroDe(como(uF, `update public.fotos set lat = 1 where operacao_id = $1`, [opF.id]).then((r) => { if (!r.affectedRows) throw new Error('row-level: nada alterado'); }))), 'ninguém altera a tabela direto pelo navegador');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opF.id });
}

console.log('Diário da operação');
const tipos = async () => (await como(resp1, `select tipo from public.diario where operacao_id = $1`, [op.id])).rows.map((r) => r.tipo);
let td = await tipos();
chk(['operacao_criada', 'acionamento', 'pessoa_entrou', 'grupo_criado', 'ficha_vitima', 'missao_enviada', 'alerta_chegou_setor',
  'alerta_retorno_atrasado', 'alerta_chegou_base', 'alerta_ciente', 'vitima_localizada', 'setor_criado'].every((t) => td.includes(t)),
  'eventos automáticos chegam dos outros módulos (operação, pessoas, grupos, deslocamento, chegadas, alertas, vítima, setores)', td);
const vtx = (await como(resp1, `select titulo, nivel from public.diario where tipo = 'vitima_localizada'`)).rows[0];
chk(vtx && /MORTA/.test(vtx.titulo) && vtx.nivel === 'critico', 'vítima localizada no diário com a condição (só responsáveis leem)', vtx);
const setD = await rpc(resp1, 'salvar_setor', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'Diario S', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 300 }) });
await rpc(resp1, 'salvar_setor', { p_operacao: op.id, p_id: setD.id, p_dados: JSON.stringify({ status: 'andamento' }) });
await rpc(resp1, 'salvar_setor', { p_operacao: op.id, p_id: setD.id, p_dados: JSON.stringify({ status: 'concluido' }) });
td = await tipos();
chk(td.includes('setor_iniciado') && td.includes('setor_concluido'), 'início e fim da varredura do setor registrados pelo banco');
chk((await como(anA, `select count(*)::int n from public.diario`)).rows[0].n === 0, 'participante de campo NÃO lê o diário (RLS)');
chk((await como(resp2, `select count(*)::int n from public.diario where operacao_id = $1`, [op.id])).rows[0].n === 0, 'responsável de outra operação NÃO lê o diário');
const ob = await rpc(resp1, 'diario_adicionar', { p_operacao: op.id, p_ocorrido_em: new Date(Date.now() - 2 * 3600e3).toISOString(), p_texto: 'Chuva forte, buscas na encosta suspensas por 30 min.' });
chk(ob.origem === 'manual' && ob.autor_nome === 'Sgt Um' && Date.parse(ob.ocorrido_em) < Date.now() - 3600e3, 'responsável adiciona observação com data e hora no passado');
chk(/data_invalida/.test(await erroDe(rpc(resp1, 'diario_adicionar', { p_operacao: op.id, p_ocorrido_em: new Date(Date.now() + 3600e3).toISOString(), p_texto: 'x' }))), 'observação com data no futuro: recusada');
chk(/sem_permissao/.test(await erroDe(rpc(anA, 'diario_adicionar', { p_operacao: op.id, p_ocorrido_em: new Date().toISOString(), p_texto: 'x' }))), 'participante não escreve no diário');
await rpc(resp1, 'adicionar_responsavel', { p_operacao: op.id, p_email: 'r2@cbm' }).catch(() => db.query(`insert into public.operacao_responsaveis (operacao_id, user_id) values ($1, $2)`, [op.id, resp2]));
const ed = await rpc(resp2, 'diario_editar', { p_id: ob.id, p_ocorrido_em: ob.ocorrido_em, p_texto: 'Chuva forte: buscas na encosta suspensas por 40 min.' });
chk(ed.versao === 2 && ed.editado_por_nome === 'Sgt Dois' && ed.autor_nome === 'Sgt Um', 'outro responsável da operação edita a observação (autor original mantido)', ed);
const vers = (await como(resp1, `select versao, detalhe, autor_nome, substituida_por_nome from public.diario_versoes where diario_id = $1`, [ob.id])).rows;
chk(vers.length === 1 && /30 min/.test(vers[0].detalhe) && vers[0].substituida_por_nome === 'Sgt Dois', 'versão anterior guardada no histórico', vers);
const idAuto = (await como(resp1, `select id from public.diario where tipo = 'operacao_criada' and operacao_id = $1`, [op.id])).rows[0].id;
chk(/diario_evento_automatico/.test(await erroDe(rpc(resp1, 'diario_editar', { p_id: idAuto, p_ocorrido_em: new Date().toISOString(), p_texto: 'alterado' }))), 'evento automático não é editável');
chk(/permission denied|row-level/.test(await erroDe(como(resp1, `delete from public.diario where id = $1`, [ob.id]))), 'responsável não apaga observação direto na tabela');
chk(/diario_nao_apaga/.test(await erroDe(db.query(`delete from public.diario where id = $1`, [ob.id]))), 'nem o banco apaga linha do diário fora da exclusão da operação');
chk(/diario_somente_funcao|diario_evento_automatico/.test(await erroDe(db.query(`update public.diario set detalhe = 'x' where id = $1`, [idAuto]))), 'nem o banco altera evento automático');

console.log('Resultado e relatório final');
chk(/texto_obrigatorio/.test(await erroDe(rpc(resp1, 'definir_resultado', { p_operacao: op.id, p_resultado: 'outro', p_texto: '' }))), 'resultado "outro" exige texto');
const res = await rpc(resp1, 'definir_resultado', { p_operacao: op.id, p_resultado: 'localizada_obito', p_texto: 'Corpo localizado na encosta norte.' });
chk(res.resultado === 'localizada_obito' && res.resultado_por_nome === 'Sgt Um' && (await tipos()).includes('resultado'), 'resultado registrado e lançado no diário');
const relat = await rpc(resp1, 'relatorio_operacao', { p_operacao: op.id });
chk(relat.operacao.codigo === 'OP TESTE' && relat.operacao.resultado === 'localizada_obito' && relat.diario.length > 10 && relat.setores.length >= 1,
  'relatorio_operacao reúne cadastro, resultado, setores e diário', { d: relat.diario.length, s: relat.setores.length });
const sd = relat.setores.find((s) => s.nome === 'Diario S');
chk(sd && sd.inicio_em && sd.fim_em, 'setor no relatório com início e fim da varredura', sd);
chk(relat.participantes.every((p) => !p.cpf || /^\*\*\*\.\d{3}\.\d{3}-\*\*$/.test(p.cpf)), 'CPF mascarado no relatório', relat.participantes.map((p) => p.cpf));
chk(/sem_permissao/.test(await erroDe(rpc(anA, 'relatorio_operacao', { p_operacao: op.id }))), 'participante NÃO gera relatório');
const opR2 = await rpc(resp2, 'criar_operacao', { p_codigo: 'OP R2', p_retencao_horas: 0 });
const opSoR1 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP SO R1', p_retencao_horas: 0 });
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'relatorio_operacao', { p_operacao: opSoR1.id }))), 'responsável comum NÃO gera relatório de operação de outro responsável');
chk((await rpc(resp1, 'relatorio_operacao', { p_operacao: opR2.id })).operacao.codigo === 'OP R2', 'administrador gera relatório de qualquer operação');
const opsAdm = (await como(resp1, `select count(*)::int n from public.operacoes`)).rows[0].n;
const opsResp2 = (await como(resp2, `select count(*)::int n from public.operacoes`)).rows[0].n;
chk(opsAdm >= 3 && opsResp2 < opsAdm, 'administrador lista todas as operações; responsável comum só as que criou ou em que foi adicionado', { opsAdm, opsResp2 });
console.log('Excluir responsável (migração 017)');
const resp3 = await usuario('r3@cbm', false);
await db.query(`insert into public.responsaveis (user_id, nome) values ($1, 'Sgt Tres')`, [resp3]);
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_excluir_responsavel', { p_user: resp3 }))), 'responsável comum NÃO exclui outro responsável');
chk(/nao_pode_alterar_a_si/.test(await erroDe(rpc(resp1, 'admin_excluir_responsavel', { p_user: resp1 }))), 'administrador não exclui a si mesmo');
chk(/responsavel_com_registros/.test(await erroDe(rpc(resp1, 'admin_excluir_responsavel', { p_user: resp2 }))), 'responsável que criou operação NÃO é excluído (o histórico ficaria órfão)');
chk((await db.query(`select count(*)::int n from public.responsaveis where user_id = $1`, [resp2])).rows[0].n === 1, 'o cadastro recusado continua existindo');
const listaSemTres = await rpc(resp1, 'admin_excluir_responsavel', { p_user: resp3 });
chk(!listaSemTres.some((r) => r.user_id === resp3) && listaSemTres.some((r) => r.user_id === resp1), 'administrador exclui responsável sem histórico e recebe a lista atualizada', listaSemTres.map((r) => r.nome));
chk(/responsavel_nao_encontrado/.test(await erroDe(rpc(resp1, 'admin_excluir_responsavel', { p_user: resp3 }))), 'excluir de novo: responsável não encontrado');
chk(/permission denied/.test(await erroDe(como(null, `select public.admin_excluir_responsavel($1)`, [resp2], 'anon'))), 'visitante anônimo não executa a exclusão');
console.log('Pedido de acesso de responsável (migração 018)');
const pedinte = await usuario('pedinte@cbm', false);
await como(null, `select public.servidor_criar_solicitacao($1, $2, $3)`, [pedinte, 'Cb Novato', 'pedinte@cbm'], 'service_role');
const solId = (await db.query(`select id from public.solicitacoes_responsavel where user_id = $1`, [pedinte])).rows[0].id;
chk(/permission denied/.test(await erroDe(como(resp1, `select public.servidor_criar_solicitacao($1, $2, $3)`, [pedinte, 'X', 'x@x']))), 'pedido de acesso só é criado pelo servidor (chave secreta)');
chk(/permission denied/.test(await erroDe(como(pedinte, `select count(*) from public.solicitacoes_responsavel`))), 'quem pede acesso não lê a tabela de pedidos');
chk((await rpc(pedinte, 'meu_status_acesso', {})).status === 'pendente', 'pedido recém-enviado fica pendente, sem acesso', await rpc(pedinte, 'meu_status_acesso', {}));
chk((await rpc(anA, 'meu_status_acesso', {})).status === 'sem_pedido', 'visitante sem pedido recebe sem_pedido');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_listar_solicitacoes', {}))), 'responsável comum não vê os pedidos');
chk((await rpc(resp1, 'admin_listar_solicitacoes', {})).some((x) => x.nome === 'Cb Novato'), 'administrador vê o pedido pendente');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_decidir_solicitacao', { p_id: solId, p_aprovar: true }))), 'responsável comum não aprova pedido');
chk(/permission denied/.test(await erroDe(como(null, `select public.meu_status_acesso()`, [], 'anon'))), 'visitante anônimo não consulta status de acesso');
const recusou = await rpc(resp1, 'admin_decidir_solicitacao', { p_id: solId, p_aprovar: false });
chk(!recusou.some((x) => x.nome === 'Cb Novato'), 'recusar tira o pedido da lista de pendentes');
chk((await rpc(pedinte, 'meu_status_acesso', {})).status === 'recusada', 'pedido recusado: status recusada, sem acesso');
chk((await db.query(`select count(*)::int n from public.responsaveis where user_id = $1`, [pedinte])).rows[0].n === 0, 'pedido recusado não cria responsável');
await rpc(resp1, 'admin_decidir_solicitacao', { p_id: solId, p_aprovar: true });
const apr = (await db.query(`select nome, admin, ativo from public.responsaveis where user_id = $1`, [pedinte])).rows[0];
chk(apr && apr.nome === 'Cb Novato' && apr.admin === false && apr.ativo === true, 'aprovação cria responsável comum e ativo (sem administrador)', apr);
chk((await rpc(pedinte, 'meu_status_acesso', {})).status === 'ativo', 'depois da aprovação o status é ativo');
chk(/solicitacao_ja_decidida/.test(await erroDe(rpc(resp1, 'admin_decidir_solicitacao', { p_id: solId, p_aprovar: false }))), 'pedido já aprovado não muda de decisão');
console.log('IPO da operação (migração 019)');
const ipoDados = { destinatarios: '2 CRBM / 3 BBM', natureza: 'BUSCA TERRESTRE/AQUÁTICA – PESSOA', meio_liquido: 'lago', pessoas_perdidas: 1, procedimentos: ['scuba'] };
const ipoSalvo = await rpc(resp1, 'salvar_ipo_operacao', { p_operacao: opSoR1.id, p_ipo: ipoDados });
chk(ipoSalvo.ipo.meio_liquido === 'lago' && ipoSalvo.ipo.procedimentos[0] === 'scuba', 'o responsável salva o IPO da operação');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_ipo_operacao', { p_operacao: opSoR1.id, p_ipo: { natureza: 'x' } }))), 'responsável que não é dono não altera o IPO');
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_ipo_operacao', { p_operacao: opSoR1.id, p_ipo: ['lista'] }))), 'IPO que não é um objeto é recusado');
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_ipo_operacao', { p_operacao: opSoR1.id, p_ipo: { texto: 'x'.repeat(31000) } }))), 'IPO grande demais é recusado');
const relIpo = await rpc(resp1, 'relatorio_operacao', { p_operacao: opSoR1.id });
chk(relIpo.operacao.ipo && relIpo.operacao.ipo.natureza === 'BUSCA TERRESTRE/AQUÁTICA – PESSOA', 'o relatório devolve os dados do IPO');
console.log('IPO no cadastro (migração 021)');
const ipoAgora = new Date(Date.now() - 3600e3).toISOString();
const opIpo = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP IPO CADASTRO', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'aquatica', acionado_em: ipoAgora, local_endereco: 'Represa privada', descricao: 'Contexto do caso',
  ipo: { destinatarios: '2 CRBM / 3 BBM', natureza: 'BUSCA AQUÁTICA – PESSOA', meio_liquido: 'lago', pessoas_perdidas: 1, bms_envolvidos: 5 } }) });
chk(opIpo.ipo.natureza === 'BUSCA AQUÁTICA – PESSOA' && opIpo.ipo.bms_envolvidos === 5 && opIpo.local_endereco === 'Represa privada', 'criar com o IPO grava o IPO e o endereço no cadastro', opIpo.ipo);
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'criar_operacao', { p_codigo: 'OP IPO RUIM', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'aquatica', acionado_em: ipoAgora, ipo: ['x'] }) }))), 'IPO que não é objeto: recusado ao criar');
const ipoTroca = await rpc(resp1, 'atualizar_operacao', { p_operacao: opIpo.id, p_dados: JSON.stringify({ ipo: { natureza: 'BUSCA AQUÁTICA 2' } }) });
chk(ipoTroca.ipo.natureza === 'BUSCA AQUÁTICA 2', 'editar o cadastro troca o IPO');
const ipoMantem = await rpc(resp1, 'atualizar_operacao', { p_operacao: opIpo.id, p_dados: JSON.stringify({ descricao: 'Contexto novo' }) });
chk(ipoMantem.ipo.natureza === 'BUSCA AQUÁTICA 2' && ipoMantem.descricao === 'Contexto novo', 'editar outro campo do cadastro mantém o IPO');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'atualizar_operacao', { p_operacao: opIpo.id, p_dados: JSON.stringify({ ipo: { natureza: 'x' } }) }))), 'responsável de outra operação não altera o IPO pelo cadastro');

const vitIpo = await rpc(resp1, 'salvar_vitima', { p_operacao: opIpo.id, p_id: null, p_dados: JSON.stringify({ nome: 'Eduardo Dias', idade: 18, nascimento: '29/10/2008', sexo: 'M', origem: 'Bandeirantes' }) });
chk(vitIpo.sexo === 'M' && vitIpo.nascimento === '29/10/2008' && vitIpo.origem === 'Bandeirantes', 'ficha de vítima guarda nascimento, sexo e origem (vítima do IPO)', vitIpo);
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_vitima', { p_operacao: opIpo.id, p_id: vitIpo.id, p_dados: JSON.stringify({ sexo: 'X' }) }))), 'sexo fora de M/F: recusado');
const vitEd = await rpc(resp1, 'salvar_vitima', { p_operacao: opIpo.id, p_id: vitIpo.id, p_dados: JSON.stringify({ origem: 'Andirá' }) });
chk(vitEd.origem === 'Andirá' && vitEd.sexo === 'M', 'editar a ficha mantém sexo e nascimento');

const dIpo = (tipo, chave, texto, quando) => rpc(resp1, 'diario_registrar_ipo', { p_operacao: opIpo.id, p_ocorrido_em: quando || ipoAgora, p_tipo: tipo, p_chave: chave, p_texto: texto });
const procScuba = await dIpo('procedimento', 'scuba', 'Mergulho no ponto do sonar');
chk(procScuba.tipo === 'procedimento' && procScuba.ref_id === 'scuba' && procScuba.categoria === 'operacao' && procScuba.origem === 'manual', 'procedimento de busca entra no diário com a chave', procScuba);
chk(/procedimento_invalido/.test(await erroDe(dIpo('procedimento', 'drone', 'x'))), 'procedimento fora da lista: recusado');
chk(/texto_obrigatorio/.test(await erroDe(dIpo('recurso', null, '   '))), 'recurso sem descrição: recusado');
chk(/tipo_invalido/.test(await erroDe(dIpo('outro', null, 'x'))), 'tipo desconhecido: recusado');
chk(/data_invalida/.test(await erroDe(dIpo('desdobramento', null, 'Dia 1', new Date(Date.now() + 3 * 3600e3).toISOString()))), 'desdobramento no futuro: recusado');
const recIpo = await dIpo('recurso', null, 'ABS 0015/3º BBM');
const desIpo = await dIpo('desdobramento', null, 'Dia 1 - busca terrestre em solo');
chk(recIpo.tipo === 'recurso' && desIpo.tipo === 'desdobramento', 'recurso e desdobramento entram no diário');
chk(/sem_permissao/.test(await erroDe(rpc(anA, 'diario_registrar_ipo', { p_operacao: opIpo.id, p_ocorrido_em: ipoAgora, p_tipo: 'recurso', p_chave: null, p_texto: 'x' }))), 'participante não registra recurso no diário');
const relIpo2 = await rpc(resp1, 'relatorio_operacao', { p_operacao: opIpo.id });
chk(relIpo2.diario.some((d) => d.tipo === 'procedimento' && d.ref_id === 'scuba') && relIpo2.vitimas.some((v) => v.sexo === 'M' && v.origem === 'Andirá'), 'relatório traz procedimentos (com chave) e as vítimas com o IPO', { d: relIpo2.diario.length, v: relIpo2.vitimas });
const relEd = await rpc(resp1, 'diario_editar', { p_id: procScuba.id, p_ocorrido_em: ipoAgora, p_texto: 'Mergulho SCUBA, 2º ponto' });
chk(relEd.ref_id === 'scuba' && relEd.tipo === 'procedimento' && relEd.detalhe === 'Mergulho SCUBA, 2º ponto', 'procedimento editado mantém a chave e o tipo');

const pdfCam = op.id + '/44444444-4444-4444-8444-444444444444.pdf';

chk(/arquivo_nao_enviado/.test(await erroDe(rpc(resp1, 'registrar_relatorio', { p_operacao: op.id, p_caminho: pdfCam, p_paginas: 12, p_bytes: 1000, p_sha256: 'a'.repeat(64) }))), 'registrar relatório sem o PDF no Storage: recusado');
chk(/row-level security/.test(await erroDe(como(anA, `insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [pdfCam]))), 'participante não envia PDF ao bucket relatorios');
await como(resp1, `insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [pdfCam]);
const rr = await rpc(resp1, 'registrar_relatorio', { p_operacao: op.id, p_caminho: pdfCam, p_paginas: 12, p_bytes: 1000, p_sha256: 'a'.repeat(64) });
chk(rr.gerado_por_nome === 'Sgt Um' && (await tipos()).includes('relatorio_gerado'), 'relatório registrado e lançado no diário');
chk((await como(anA, `select count(*)::int n from storage.objects where bucket_id = 'relatorios'`)).rows[0].n === 0, 'participante não vê o PDF');
chk(/permission denied|row-level/.test(await erroDe(como(resp1, `delete from storage.objects where bucket_id = 'relatorios'`).then((r) => { if (!r.affectedRows) throw new Error('row-level: nada apagado'); }))), 'PDF do relatório não pode ser apagado pelo app');
chk(/relatorio_nao_apaga/.test(await erroDe(db.query(`delete from public.relatorios where id = $1`, [rr.id]))), 'registro do relatório não pode ser apagado');
const opComAtividade = await rpc(resp2, 'criar_operacao', { p_codigo: 'OP COM ATIVIDADE', p_retencao_horas: 0 });
const pdfAtividade = opComAtividade.id + '/55555555-5555-4555-8555-555555555555.pdf';
await db.query(`insert into public.relatorios (operacao_id, caminho, paginas, bytes, sha256, gerado_por_nome) values ($1, $2, 1, 10, $3, 'Sgt Dois')`, [opComAtividade.id, pdfAtividade, 'b'.repeat(64)]);
// Migração 041: quem criou exclui mesmo com atividade (antes: "operacao_com_registros")
const opCriador = await rpc(resp2, 'criar_operacao', { p_codigo: 'OP DO CRIADOR', p_retencao_horas: 0 });
const pdfCriador = opCriador.id + '/77777777-7777-4777-8777-777777777777.pdf';
await db.query(`insert into public.relatorios (operacao_id, caminho, paginas, bytes, sha256, gerado_por_nome) values ($1, $2, 1, 10, $3, 'Sgt Dois')`, [opCriador.id, pdfCriador, 'd'.repeat(64)]);
await rpc(resp2, 'diario_adicionar', { p_operacao: opCriador.id, p_ocorrido_em: new Date(Date.now() - 60e3).toISOString(), p_texto: 'Busca na encosta.' });
chk(/sem_permissao/.test(await erroDe(rpc(anA, 'excluir_operacao', { p_operacao: opCriador.id })) || ''), 'participante não exclui a operação');
const excCriador = await rpc(resp2, 'excluir_operacao', { p_operacao: opCriador.id });
chk(excCriador.operacao === 'OP DO CRIADOR', 'criador que não é administrador exclui operação com relatório e diário', excCriador);
chk((await db.query(`select (select count(*) from public.operacoes where id = $1)::int o, (select count(*) from public.diario where operacao_id = $1)::int d, (select count(*) from public.relatorios where operacao_id = $1)::int r`, [opCriador.id])).rows[0].o === 0, 'a operação do criador sai do banco com diário e relatórios');
chk((await db.query(`select bucket from public.arquivos_pendentes where caminho = $1`, [pdfCriador])).rows[0]?.bucket === 'relatorios', 'o PDF da operação excluída pelo criador entra na fila do Storage');

console.log('Administrador exclui relatório (migração 024)');
const caminhoRel = opSoR1.id + '/66666666-6666-4666-8666-666666666666.pdf';
await db.query(`insert into public.relatorios (operacao_id, caminho, paginas, bytes, sha256, gerado_por_nome) values ($1, $2, 1, 10, $3, 'Sgt Um')`, [opSoR1.id, caminhoRel, 'c'.repeat(64)]);
const idRel = (await db.query(`select id from public.relatorios where caminho = $1`, [caminhoRel])).rows[0].id;
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'excluir_relatorio', { p_relatorio: idRel }))), 'responsável comum não exclui relatório');
chk(/sem_permissao/.test(await erroDe(rpc(anA, 'excluir_relatorio', { p_relatorio: idRel }))), 'participante não exclui relatório');
chk(/relatorio_nao_apaga/.test(await erroDe(db.query(`delete from public.relatorios where id = $1`, [idRel]))), 'exclusão direta do registro continua bloqueada');
const exRel = await rpc(resp1, 'excluir_relatorio', { p_relatorio: idRel });
chk(exRel.id === idRel, 'administrador exclui o relatório', exRel);
chk((await db.query(`select count(*)::int n from public.relatorios where id = $1`, [idRel])).rows[0].n === 0, 'o relatório sai da lista');
const filaRel = (await db.query(`select bucket, excluido_por from public.arquivos_pendentes where caminho = $1`, [caminhoRel])).rows[0];
chk(filaRel && filaRel.bucket === 'relatorios' && filaRel.excluido_por === null, 'o PDF entra na fila de limpeza do Storage', filaRel);
chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'relatorio_excluido'`, [opSoR1.id])).rows[0].n === 1, 'a exclusão fica registrada no diário');
chk(/relatorio_nao_encontrado/.test(await erroDe(rpc(resp1, 'excluir_relatorio', { p_relatorio: idRel }))), 'excluir de novo: relatório não encontrado');

console.log('Perfil da vítima e estudos (migração 023)');
const fichaPerfil = await rpc(resp1, 'salvar_vitima', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'Idosa Teste', idade: 81, perfil: ['idoso', 'demencia'] }) });
chk(fichaPerfil.perfil.includes('idoso') && fichaPerfil.perfil.length === 2, 'ficha guarda o perfil', fichaPerfil.perfil);
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_vitima', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'X', perfil: ['zumbi'] }) }))), 'perfil fora da lista: recusado');
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_vitima', { p_operacao: op.id, p_id: null, p_dados: JSON.stringify({ nome: 'X', perfil: 'idoso' }) }))), 'perfil que não é lista: recusado');
const perfilEd = await rpc(resp1, 'salvar_vitima', { p_operacao: op.id, p_id: fichaPerfil.id, p_dados: JSON.stringify({ origem: 'Andirá' }) });
chk(perfilEd.perfil.length === 2, 'editar a ficha sem o perfil mantém o perfil', perfilEd.perfil);
// o ULV é da vítima: a distância da primeira localização é medida a partir do ULV da primeira vítima que tem um
await rpc(resp1, 'definir_ulv_vitima', { p_vitima: fichaPerfil.id, p_lat: -25.43, p_lng: -49.27, p_descricao: '' });
const estOp = await rpc(resp1, 'estudo_operacao', { p_operacao: op.id });
chk(estOp.localizacao && typeof estOp.localizacao.distancia_km === 'number' && estOp.localizacao.distancia_km >= 0, 'estudo da operação: distância do ULV à primeira localização', estOp.localizacao);
chk(estOp.perfis.idoso >= 1 && estOp.perfis.demencia >= 1, 'estudo da operação conta os perfis', estOp.perfis);
chk(!/Idosa Teste|cpf|telefone/i.test(JSON.stringify(estOp)), 'estudo da operação não traz nomes nem dados pessoais');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'estudo_operacao', { p_operacao: opSoR1.id }))), 'responsável de outra operação não vê o estudo da operação');
const estGeral = await rpc(resp1, 'estudo_geral', {});
chk(estGeral.operacoes.total >= 3, 'estudo geral conta as operações do administrador', estGeral.operacoes);
chk(estGeral.distancia_km.mediana === null && estGeral.distancia_km.casos === null, 'com menos de 5 casos, a mediana fica oculta', estGeral.distancia_km);
chk(estGeral.perfis.every((p) => p.fichas === null && p.mediana_km === null), 'perfis com menos de 5 fichas aparecem ocultos', estGeral.perfis);
chk(!/Idosa Teste|cpf/i.test(JSON.stringify(estGeral)), 'estudo geral não traz nomes');
chk(/permission denied/.test(await erroDe(como(null, `select public.estudo_geral()`, [], 'anon'))), 'anônimo não vê o estudo geral');

console.log('Operação encerrada: somente leitura (migração 026)');
{
  const opE = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP SO LEITURA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uE1 = await usuario(null, true);
  const pE = await rpc(uE1, 'ingressar', { p_token: opE.token_militar, p_nome: 'Cb Leitura', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const sE = await rpc(resp1, 'salvar_setor', { p_operacao: opE.id, p_id: null, p_dados: JSON.stringify({ nome: 'S1', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 200 }) });
  const ptE = await rpc(resp1, 'salvar_ponto', { p_operacao: opE.id, p_id: null, p_dados: JSON.stringify({ categoria: 'OUTRO', titulo: 'P1', lat: -22.9, lng: -43.2 }) });
  const gE = await rpc(resp1, 'salvar_grupo', { p_operacao: opE.id, p_id: null, p_dados: JSON.stringify({ nome: 'G' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: gE.id, p_participante: pE.participante_id, p_papel: 'membro' });
  const vE = await rpc(resp1, 'salvar_vitima', { p_operacao: opE.id, p_id: null, p_dados: JSON.stringify({ nome: 'Fulano' }) });
  const obE = await rpc(resp1, 'diario_adicionar', { p_operacao: opE.id, p_ocorrido_em: new Date().toISOString(), p_texto: 'antes de encerrar' });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opE.id });
  const bloqueado = async (rot, p) => chk(/operacao_encerrada/.test(await erroDe(p) || ''), 'encerrada: ' + rot + ' é recusado');
  await bloqueado('editar setor', rpc(resp1, 'salvar_setor', { p_operacao: opE.id, p_id: sE.id, p_dados: JSON.stringify({ status: 'concluido' }) }));
  await bloqueado('criar setor', rpc(resp1, 'salvar_setor', { p_operacao: opE.id, p_id: null, p_dados: JSON.stringify({ nome: 'S2', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 200 }) }));
  await bloqueado('excluir setor', rpc(resp1, 'excluir_setor', { p_id: sE.id }));
  await bloqueado('excluir ponto', rpc(resp1, 'excluir_ponto', { p_id: ptE.id }));
  await bloqueado('excluir grupo', rpc(resp1, 'excluir_grupo', { p_id: gE.id }));
  await bloqueado('tirar membro do grupo', rpc(resp1, 'remover_membro', { p_grupo: gE.id, p_participante: pE.participante_id }));
  await bloqueado('excluir ficha da vítima', rpc(resp1, 'excluir_vitima', { p_id: vE.id }));
  await bloqueado('adicionar responsável', rpc(resp1, 'adicionar_responsavel', { p_operacao: opE.id, p_email: 'r2@cbm' }));
  await bloqueado('anotação no diário', rpc(resp1, 'diario_adicionar', { p_operacao: opE.id, p_ocorrido_em: new Date().toISOString(), p_texto: 'depois' }));
  await bloqueado('editar anotação do diário', rpc(resp1, 'diario_editar', { p_id: obE.id, p_ocorrido_em: new Date().toISOString(), p_texto: 'mudou' }));
  await bloqueado('editar o cadastro', rpc(resp1, 'atualizar_operacao', { p_operacao: opE.id, p_dados: JSON.stringify({ descricao: 'mudou' }) }));
  await bloqueado('editar o IPO', rpc(resp1, 'salvar_ipo_operacao', { p_operacao: opE.id, p_ipo: JSON.stringify({ natureza: 'X' }) }));
  await bloqueado('remover participante', rpc(resp1, 'remover_participante', { p_participante: pE.participante_id }));
  const contE = (await db.query(`select (select count(*) from public.setores where operacao_id=$1)::int s, (select count(*) from public.pontos_interesse where operacao_id=$1)::int p,
    (select count(*) from public.grupo_membros where operacao_id=$1)::int m, (select count(*) from public.vitimas where operacao_id=$1)::int v,
    (select descricao from public.operacoes where id=$1) d`, [opE.id])).rows[0];
  chk(contE.s === 1 && contE.p === 1 && contE.m === 1 && contE.v === 1 && contE.d === '', 'nada foi alterado', contE);
  chk((await como(resp1, `select count(*)::int n from public.setores where operacao_id = $1`, [opE.id])).rows[0].n === 1, 'responsável continua vendo os dados da operação encerrada');
  const resE = await rpc(resp1, 'definir_resultado', { p_operacao: opE.id, p_resultado: 'nao_localizada', p_texto: '' });
  chk(resE.resultado === 'nao_localizada', 'encerrada: o resultado da operação continua podendo ser registrado', resE);
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'resultado'`, [opE.id])).rows[0].n === 1, 'e o evento automático do resultado entra no diário');
  chk(/apagar_dados_desativado/.test(await erroDe(rpc(resp1, 'apagar_dados_operacao', { p_operacao: opE.id })) || ''), 'encerrada: "apagar dados" está desativado (migração 027)');
  const depE = (await db.query(`select (select count(*) from public.setores where operacao_id=$1)::int s, (select count(*) from public.grupos where operacao_id=$1)::int g,
    (select count(*) from public.vitimas where operacao_id=$1)::int v, (select dados_apagados_em from public.operacoes where id=$1) a`, [opE.id])).rows[0];
  chk(depE.s === 1 && depE.g === 1 && depE.v === 1 && depE.a === null, 'encerrada: os dados continuam guardados', depE);
  const opZ = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP RETENCAO ZERO', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uZ = await usuario(null, true);
  const pZ = await rpc(uZ, 'ingressar', { p_token: opZ.token_militar, p_nome: 'Sd Zero', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const gZ = await rpc(resp1, 'salvar_grupo', { p_operacao: opZ.id, p_id: null, p_dados: JSON.stringify({ nome: 'GZ' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: gZ.id, p_participante: pZ.participante_id, p_papel: 'membro' });
  await rpc(resp1, 'salvar_setor', { p_operacao: opZ.id, p_id: null, p_dados: JSON.stringify({ nome: 'SZ', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 200 }) });
  const encZ = await rpc(resp1, 'encerrar_operacao', { p_operacao: opZ.id });
  const ficaZ = (await db.query(`select (select count(*) from public.participantes where operacao_id=$1)::int p, (select count(*) from public.grupo_membros where operacao_id=$1)::int m,
    (select count(*) from public.setores where operacao_id=$1)::int s`, [opZ.id])).rows[0];
  chk(encZ.status === 'encerrada' && !encZ.dados_apagados_em && encZ.expira_em === null && ficaZ.p === 1 && ficaZ.m === 1 && ficaZ.s === 1,
    'encerrar não apaga nada, nem a operação antiga com "apagar ao encerrar" (migração 027)', { encZ, ficaZ });
  const exZ = await rpc(resp1, 'excluir_operacao', { p_operacao: opZ.id });
  chk(exZ.operacao === 'OP RETENCAO ZERO', 'excluir operação encerrada continua funcionando', exZ);
}

console.log('Trilhas desenhadas à mão (migração 028)');
{
  const pubT = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(pubT.includes('trilhas_manuais') && pubT.includes('operacoes'), 'trilhas e operações publicadas no Realtime (painel e mapa do dashboard)', pubT);
  const opT = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP TRILHAS', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre', local_lat: -23.44, local_lng: -51.25 }) });
  const uT = await usuario(null, true);
  const pT = await rpc(uT, 'ingressar', { p_token: opT.token_militar, p_nome: 'Sd Trilha', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const gT = await rpc(resp1, 'salvar_grupo', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ nome: 'Alfa' }) });
  const sT = await rpc(resp1, 'salvar_setor', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ nome: 'S1', forma: 'poligono', pontos: [[-23.44, -51.25], [-23.44, -51.24], [-23.45, -51.24]] }) });
  const pontos = [[-23.4401, -51.2501], [-23.4405, -51.2490], [-23.4399, -51.2480], [-23.4410, -51.2475], [-23.4420, -51.2481]];
  const cid = '7c1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f';
  const t1 = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: cid, nome: 'Margem do córrego', estado: 'planejada', pontos, grupo_id: gT.id, participante_id: pT.participante_id, observacoes: 'Ida pela margem esquerda' }) });
  chk(t1.estado === 'planejada' && t1.percorrida_em === null && t1.criado_por_nome === 'Sgt Um' && t1.grupo_id === gT.id, 'cria trilha planejada (salvar não marca como percorrida)', t1);
  chk(JSON.stringify(t1.pontos) === JSON.stringify(pontos), 'os pontos ficam na ordem em que foram marcados');
  chk(t1.comprimento_m > 300 && t1.comprimento_m < 600, 'comprimento calculado pelo servidor (m)', t1.comprimento_m);
  const t1b = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ client_id: cid, nome: 'Margem do córrego', estado: 'planejada', pontos }) });
  const nT = async () => (await db.query(`select count(*)::int n from public.trilhas_manuais where operacao_id = $1`, [opT.id])).rows[0].n;
  chk(t1b.id === t1.id && await nT() === 1, 'reenviar o mesmo desenho (mesmo client_id) não duplica');
  chk(/nome_repetido/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: '8c1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f', nome: 'MARGEM DO CÓRREGO', estado: 'planejada', pontos }) })) || ''), 'nome repetido na mesma operação: recusado');
  chk(/trilha_invalida/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: '9c1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f', nome: 'Um ponto só', estado: 'planejada', pontos: [[-23.44, -51.25]] }) })) || ''), 'linha com 1 ponto: recusada');
  chk(/trilha_invalida/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: '9c1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f', nome: 'Fora do mundo', estado: 'planejada', pontos: [[-23.44, -51.25], [95, -51.2]] }) })) || ''), 'coordenada inválida: recusada');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: '9c1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f', nome: 'Sem estado', pontos }) })) || ''), 'sem informar planejada/percorrida: recusado');
  chk(/responsavel_trajeto_invalido/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ participante_id: pA.participante_id }) })) || ''), 'participante de outra operação: recusado');
  chk(/grupo_invalido/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ grupo_id: g.id }) })) || ''), 'grupo de outra operação: recusado');
  chk(/data_invalida/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ estado: 'percorrida', percorrida_em: new Date(Date.now() + 3600e3).toISOString() }) })) || ''), 'percorrida no futuro: recusada');
  chk((await como(resp2, `select count(*)::int n from public.trilhas_manuais`)).rows[0].n === 0, 'responsável de outra operação não lê as trilhas');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ nome: 'Invasão' }) })) || ''), 'responsável de outra operação não altera');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'excluir_trilha_manual', { p_id: t1.id })) || ''), 'responsável de outra operação não exclui');
  chk(/sem_permissao/.test(await erroDe(rpc(uT, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ nome: 'X' }) })) || ''), 'participante (celular) não altera trilhas');
  chk(/permission denied/.test(await erroDe(como(resp1, `insert into public.trilhas_manuais (operacao_id, client_id, nome, estado, pontos, criado_por_nome) values ($1, gen_random_uuid(), 'Direto', 'planejada', '[[0,1],[1,1]]', 'x')`, [opT.id])) || ''), 'gravação direta na tabela: bloqueada (só pela função)');
  const novos = [[-23.4401, -51.2501], [-23.4430, -51.2470]];
  const t1c = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ pontos: novos.concat([[-23.4440, -51.2460]]), nome: 'Margem do córrego (trecho 1)' }) });
  chk(t1c.pontos.length === 3 && t1c.estado === 'planejada' && t1c.observacoes === 'Ida pela margem esquerda', 'editar o traçado e o nome mantém os outros campos', t1c);
  const quando = new Date(Date.now() - 1800e3).toISOString();
  const t1d = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ estado: 'percorrida', percorrida_em: quando }) });
  chk(t1d.estado === 'percorrida' && Math.abs(new Date(t1d.percorrida_em) - new Date(quando)) < 1000 && t1d.percorrida_por_nome === 'Sgt Um', 'marcar como percorrida guarda quando e quem informou', t1d);
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'trilha_percorrida'`, [opT.id])).rows[0].n === 1, 'trajeto percorrido entra no diário');
  const t1e = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ estado: 'planejada' }) });
  chk(t1e.estado === 'planejada' && t1e.percorrida_em === null, 'voltar para planejada limpa o horário de percurso', t1e);
  const t2 = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: 'ac1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f', nome: 'Picada norte', estado: 'percorrida', pontos: [[-23.43, -51.25], [-23.431, -51.251], [-23.432, -51.249]] }) });
  chk(t2.estado === 'percorrida' && t2.percorrida_em, 'criar já como percorrida (escolha do usuário): horário = agora', t2);
  const sDepois = (await db.query(`select status, pontos from public.setores where id = $1`, [sT.id])).rows[0];
  chk(sDepois.status === 'pendente' && JSON.stringify(sDepois.pontos) === JSON.stringify(sT.pontos), 'trilhas não mudam setores (nem a situação do setor)', sDepois);
  await rpc(resp1, 'excluir_trilha_manual', { p_id: t2.id });
  const fica = (await db.query(`select (select count(*) from public.trilhas_manuais where operacao_id=$1)::int t, (select count(*) from public.setores where operacao_id=$1)::int s,
    (select count(*) from public.participantes where operacao_id=$1)::int p, (select count(*) from public.grupos where operacao_id=$1)::int g`, [opT.id])).rows[0];
  chk(fica.t === 1 && fica.s === 1 && fica.p === 1 && fica.g === 1, 'excluir uma trilha apaga só ela', fica);
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'trilha_excluida'`, [opT.id])).rows[0].n === 1, 'exclusão registrada no diário');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opT.id });
  chk((await como(resp1, `select count(*)::int n from public.trilhas_manuais where operacao_id = $1`, [opT.id])).rows[0].n === 1, 'encerrada: as trilhas continuam visíveis');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: t1.id, p_dados: JSON.stringify({ nome: 'Depois' }) })) || ''), 'encerrada: não edita trilha');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({
    client_id: 'bc1d2b8e-4f1a-4c3e-9b2a-1a2b3c4d5e6f', nome: 'Nova', estado: 'planejada', pontos }) })) || ''), 'encerrada: não cria trilha');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'excluir_trilha_manual', { p_id: t1.id })) || ''), 'encerrada: não exclui trilha');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opT.id });
  chk((await db.query(`select count(*)::int n from public.trilhas_manuais where operacao_id = $1`, [opT.id])).rows[0].n === 0, 'excluir a operação apaga as trilhas dela');
}

console.log('Nomes no painel e CPF opcional (migração 029)');
{
  const opN = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP NOMES', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const u1 = await usuario(null, true), u2 = await usuario(null, true), u3 = await usuario(null, true);
  const semCpf = await rpc(u1, 'ingressar', { p_token: opN.token_civil, p_nome: 'Civil Sem Documento', p_tipo: 'civil', p_cpf: null, p_telefone: tel });
  chk(semCpf.participante_id && semCpf.tipo === 'civil', 'civil entra sem CPF', semCpf);
  chk(/cpf_invalido/.test(await erroDe(rpc(u2, 'ingressar', { p_token: opN.token_civil, p_nome: 'Civil CPF Errado', p_tipo: 'civil', p_cpf: '12345678900', p_telefone: tel }))), 'CPF informado e inválido: recusado');
  chk(/telefone_invalido/.test(await erroDe(rpc(u2, 'ingressar', { p_token: opN.token_civil, p_nome: 'Civil Sem Celular', p_tipo: 'civil', p_cpf: null, p_telefone: null }))), 'civil sem celular: continua recusado');
  const comCpf = await rpc(u3, 'ingressar', { p_token: opN.token_civil, p_nome: 'Civil Com CPF', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  chk((await db.query(`select cpf from public.participantes where id = $1`, [comCpf.participante_id])).rows[0].cpf === cpf, 'CPF válido continua gravado');
  const r1 = await rpc(resp1, 'renomear_participante', { p_participante: semCpf.participante_id, p_nome: '  Voluntário   da  Ponte ' });
  chk(r1.nome_painel === 'Voluntário da Ponte' && r1.nome === 'Civil Sem Documento', 'responsável dá nome de exibição; nome original preservado', r1);
  await rpc(u1, 'ingressar', { p_token: opN.token_civil, p_nome: 'Civil Sem Documento', p_tipo: 'civil', p_cpf: null, p_telefone: tel });
  chk((await db.query(`select nome_painel from public.participantes where id = $1`, [semCpf.participante_id])).rows[0].nome_painel === 'Voluntário da Ponte', 'novo ingresso da pessoa não apaga o nome dado pelo responsável');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'renomear_participante', { p_participante: semCpf.participante_id, p_nome: 'Outro' }))), 'responsável de outra operação não renomeia');
  chk(/sem_permissao/.test(await erroDe(rpc(u3, 'renomear_participante', { p_participante: semCpf.participante_id, p_nome: 'Outro' }))), 'participante não renomeia ninguém');
  chk(/nome_invalido/.test(await erroDe(rpc(resp1, 'renomear_participante', { p_participante: semCpf.participante_id, p_nome: 'X' }))), 'nome com 1 letra: recusado');
  chk(/permission denied/.test(await erroDe(como(u1, `update public.participantes set nome_painel = 'Hack' where id = $1`, [semCpf.participante_id]))), 'gravação direta na tabela: recusada');
  const r2 = await rpc(resp1, 'renomear_participante', { p_participante: semCpf.participante_id, p_nome: '' });
  chk(r2.nome_painel === null, 'nome vazio volta ao nome original');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opN.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'renomear_participante', { p_participante: semCpf.participante_id, p_nome: 'Depois' }))), 'operação encerrada: só leitura');
}

console.log('Percursos de equipes e drones; trajeto desenhado como destino (migração 030)');
{
  const opR = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP TRAJETOS', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uA = await usuario(null, true), uB = await usuario(null, true), uX = await usuario(null, true);
  const pa = await rpc(uA, 'ingressar', { p_token: opR.token_militar, p_nome: 'Sd Alfa', p_tipo: 'militar', p_cpf: null, p_telefone: null });
  const pb = await rpc(uB, 'ingressar', { p_token: opR.token_militar, p_nome: 'Sd Bravo', p_tipo: 'militar', p_cpf: null, p_telefone: null });
  const gR = await rpc(resp1, 'salvar_grupo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ nome: 'Equipe R' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: gR.id, p_participante: pa.participante_id, p_papel: 'responsavel' });
  await rpc(resp1, 'definir_membro', { p_grupo: gR.id, p_participante: pb.participante_id, p_papel: 'membro' });
  const linha = [[-23.4401, -51.2501], [-23.4405, -51.2490], [-23.4399, -51.2480], [-23.4420, -51.2470]];
  // trilha de drone importada
  const td = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({
    client_id: '11111111-2222-4333-8444-555555555555', nome: 'Voo drone 1', estado: 'percorrida', pontos: linha, meio: 'drone', cor: '#ff00aa', origem: 'importada', arquivo: 'voo1.kmz' }) });
  chk(td.meio === 'drone' && td.cor === '#ff00aa' && td.origem === 'importada' && td.arquivo === 'voo1.kmz', 'trilha registra meio (drone), cor, origem e arquivo', td);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opR.id, p_id: td.id, p_dados: JSON.stringify({ meio: 'foguete' }) }))), 'meio desconhecido: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_trilha_manual', { p_operacao: opR.id, p_id: td.id, p_dados: JSON.stringify({ cor: 'vermelho' }) }))), 'cor fora do formato #rrggbb: recusada');
  const td2 = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opR.id, p_id: td.id, p_dados: JSON.stringify({ cor: '', nome: 'Voo drone 1 (setor norte)' }) });
  chk(td2.cor === null && td2.meio === 'drone' && td2.origem === 'importada', 'edição: cor volta ao padrão; meio e origem mantidos', td2);
  const dia = (await db.query(`select detalhe from public.diario where operacao_id = $1 and tipo = 'trilha_percorrida'`, [opR.id])).rows;
  chk(dia.length === 1 && /drone/.test(dia[0].detalhe), 'diário registra o percurso do drone', dia);
  const tm = await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ client_id: '21111111-2222-4333-8444-555555555555', nome: 'Antiga', estado: 'planejada', pontos: linha }) });
  chk(tm.meio === 'equipe' && tm.origem === 'desenho' && tm.cor === null, 'sem informar: equipe, desenhada, cor padrão');
  // trajeto para uma pessoa
  const d1 = await rpc(resp1, 'definir_destino_trajeto', { p_participante: pa.participante_id, p_nome: 'Siga a margem', p_trajeto: JSON.stringify(linha), p_modo: 'trilha' });
  chk(d1.lat === -23.442 && d1.lng === -51.247 && Array.isArray(d1.trajeto) && d1.trajeto.length === 4 && d1.modo === 'trilha', 'destino com trajeto: fim da linha é o destino', d1);
  const meu = await rpc(uA, 'meu_destino', { p_participante: pa.participante_id });
  chk(meu.id === d1.id && JSON.stringify(meu.trajeto) === JSON.stringify(linha), 'participante recebe o trajeto (meu_destino)', meu);
  const mapa = await rpc(uA, 'mapa_do_participante', { p_participante: pa.participante_id });
  chk(mapa.destino && mapa.destino.trajeto && mapa.destino.trajeto.length === 4, 'participante recebe o trajeto (mapa_do_participante)');
  chk(/trajeto_invalido/.test(await erroDe(rpc(resp1, 'definir_destino_trajeto', { p_participante: pa.participante_id, p_nome: 'X', p_trajeto: JSON.stringify([[-23.44, -51.25]]) }))), 'trajeto com 1 ponto: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'definir_destino_trajeto', { p_participante: pa.participante_id, p_nome: 'X', p_trajeto: JSON.stringify(linha) }))), 'responsável de outra operação não envia trajeto');
  chk(/sem_permissao/.test(await erroDe(rpc(uB, 'definir_destino_trajeto', { p_participante: pa.participante_id, p_nome: 'X', p_trajeto: JSON.stringify(linha) }))), 'participante não envia trajeto');
  const dSimples = await rpc(resp1, 'definir_destino', { p_participante: pa.participante_id, p_nome: 'Ponto', p_lat: -23.44, p_lng: -51.25 });
  chk(dSimples.trajeto === null && (await rpc(uA, 'meu_destino', { p_participante: pa.participante_id })).trajeto === null, 'destino comum continua sem trajeto (substitui o anterior)');
  // trajeto para um grupo
  const rg = await rpc(resp1, 'enviar_trajeto_grupo', { p_grupo: gR.id, p_nome: 'Varredura margem', p_trajeto: JSON.stringify(linha), p_publico: 'todos', p_modo: 'a_pe' });
  chk(rg.destinatarios === 2 && rg.missao.trajeto.length === 4 && rg.missao.lat === -23.442, 'grupo: missão com trajeto, os 2 membros recebem', rg);
  const db2 = await rpc(uB, 'meu_destino', { p_participante: pb.participante_id });
  chk(db2.trajeto && db2.trajeto.length === 4 && db2.missao && db2.missao.grupo === 'Equipe R', 'membro do grupo recebe o trajeto e a missão');
  chk(/permission denied/.test(await erroDe(como(resp1, `update public.destinos set trajeto = null where id = $1`, [db2.id]))), 'gravação direta no destino: recusada');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opR.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'definir_destino_trajeto', { p_participante: pa.participante_id, p_nome: 'X', p_trajeto: JSON.stringify(linha) }))), 'operação encerrada: recusado');
}

console.log('Vítima encontrada com detalhes e resultado no encerramento (migração 031)');
{
  const opV2 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP VITIMA DETALHE', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uE2 = await usuario(null, true);
  const pE2 = await rpc(uE2, 'ingressar', { p_token: opV2.token_militar, p_nome: 'Sd Achou', p_tipo: 'militar', p_cpf: null, p_telefone: null });
  const fic = await rpc(resp1, 'salvar_vitima', { p_operacao: opV2.id, p_id: null, p_dados: JSON.stringify({ nome: 'Seu Antônio' }) });
  const r1 = await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({
    condicao: 'viva', lat: -23.44, lng: -51.25, encontrou: pE2.participante_id, vitima_id: fic.id,
    local_descricao: 'Margem esquerda do córrego, sob a ponte', observacoes: 'Hipotermia leve; levado pelo SAMU ao HU' }) });
  chk(r1.registro.vitima_id === fic.id && r1.registro.condicao === 'viva' && r1.registro.local_descricao === 'Margem esquerda do córrego, sob a ponte'
    && /HU/.test(r1.registro.observacoes) && /Sd Achou/.test(r1.registro.registrado_por_nome), 'registra ficha, condição, local, estado e quem encontrou', r1.registro);
  const alerta = (await db.query(`select titulo from public.alertas where operacao_id = $1 and tipo = 'vitima_localizada'`, [opV2.id])).rows;
  chk(alerta.length === 1, 'dispara o alerta de vítima localizada (como a 025)');
  const di = (await db.query(`select titulo, detalhe from public.diario where operacao_id = $1 and tipo = 'vitima_localizada'`, [opV2.id])).rows;
  chk(di.length === 1 && /Seu Antônio/.test(di[0].titulo) && /sob a ponte/.test(di[0].detalhe) && /SAMU/.test(di[0].detalhe), 'diário (e relatório) com a vítima, o local e o estado', di);
  const r2 = await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({
    condicao: 'obito', vitima_nome: 'Criança não identificada', encontrada_por: 'Morador da chácara', local_descricao: 'Poço' }) });
  chk(r2.vitima && r2.vitima.nome === 'Criança não identificada' && r2.registro.vitima_id === r2.vitima.id && r2.registro.encontrada_por_texto === 'Morador da chácara'
    && r2.registro.lat === null, 'cria a ficha só com o nome; quem encontrou fora do sistema; sem GPS', r2.registro);
  chk(/encontrada por Morador/.test(r2.registro.registrado_por_nome), 'nome de quem encontrou aparece no registro');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({ condicao: 'talvez' }) }))), 'condição inválida: recusada');
  chk(/vitima_nao_encontrada/.test(await erroDe(rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({ condicao: 'viva', vitima_id: v.id }) }))), 'ficha de outra operação: recusada');
  chk(/posicao_invalida/.test(await erroDe(rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({ condicao: 'viva', lat: -23.4 }) }))), 'só latitude, sem longitude: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({ condicao: 'viva' }) }))), 'responsável de outra operação não registra');
  chk(/sem_permissao/.test(await erroDe(rpc(uE2, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({ condicao: 'viva' }) }))), 'participante não usa a função do painel');
  chk((await como(uE2, `select count(*)::int n from public.vitima_localizacoes where operacao_id = $1`, [opV2.id])).rows[0].n === 0, 'participante não lê a condição nem os detalhes');
  // encerramento: resultado registrado e operação encerrada
  await rpc(resp1, 'definir_resultado', { p_operacao: opV2.id, p_resultado: 'localizada_viva', p_texto: 'Localizado sob a ponte.' });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opV2.id });
  const opF = (await db.query(`select status, resultado, resultado_texto from public.operacoes where id = $1`, [opV2.id])).rows[0];
  chk(opF.status === 'encerrada' && opF.resultado === 'localizada_viva' && opF.resultado_texto === 'Localizado sob a ponte.', 'encerramento com o resultado registrado', opF);
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opV2.id, p_dados: JSON.stringify({ condicao: 'viva' }) }))), 'operação encerrada: não registra mais');
}

console.log('Dados só saem ao excluir a operação (migração 027)');
const contOp = async () => (await db.query(`select (select count(*) from public.vitimas where operacao_id=$1)::int v, (select count(*) from public.grupos where operacao_id=$1)::int g,
  (select count(*) from public.missoes where operacao_id=$1)::int m, (select count(*) from public.alertas where operacao_id=$1)::int a,
  (select count(*) from public.participantes where operacao_id=$1)::int p, (select count(*) from public.posicoes where operacao_id=$1)::int pos,
  (select count(*) from public.mensagens where operacao_id=$1)::int msg, (select count(*) from public.vitima_localizacoes where operacao_id=$1)::int vl`, [op.id])).rows[0];
const antes = await contOp();
const encOp = await rpc(resp1, 'encerrar_operacao', { p_operacao: op.id });
chk(encOp.status === 'encerrada' && encOp.expira_em === null && !encOp.dados_apagados_em, 'encerrar não marca prazo para apagar', encOp);
chk(JSON.stringify(await contOp()) === JSON.stringify(antes) && antes.p > 0 && antes.pos > 0 && antes.v > 0, 'encerrar mantém participantes, trilhas, mensagens, fichas, grupos, deslocamentos e alertas', antes);
chk(/apagar_dados_desativado/.test(await erroDe(rpc(resp1, 'apagar_dados_operacao', { p_operacao: op.id })) || ''), '"apagar dados agora" desativado');
await db.query(`update public.operacoes set expira_em = now() - interval '1 day' where id = $1`, [op.id]);
const purga = (await db.query(`select public.purgar_expiradas() r`)).rows[0].r;
chk(purga.operacoes_apagadas === 0 && JSON.stringify(await contOp()) === JSON.stringify(antes), 'limpeza diária não apaga dados de operação, nem com prazo vencido', purga);
chk((await db.query(`select dados_apagados_em from public.operacoes where id = $1`, [op.id])).rows[0].dados_apagados_em === null, 'a operação não fica marcada como apagada');
const relDepois = await rpc(resp1, 'relatorio_operacao', { p_operacao: op.id });
chk(relDepois.participantes.length > 0 && relDepois.diario.length > 10 && relDepois.operacao.resultado === 'localizada_obito', 'encerrada: o relatório sai completo (participantes, resultado e diário)');
chk(/permission denied/.test(await erroDe(como(resp1, `select public.purgar_expiradas()`)) || ''), 'a limpeza diária só roda no servidor');
const excOp = await rpc(resp1, 'excluir_operacao', { p_operacao: op.id });
chk(excOp.operacao === 'OP TESTE' && (await db.query(`select count(*)::int n from public.operacoes where id = $1`, [op.id])).rows[0].n === 0, 'excluir a operação: aí sim tudo sai', excOp);
const depoisExc = await contOp();
chk(depoisExc.v === 0 && depoisExc.p === 0 && depoisExc.pos === 0 && depoisExc.msg === 0 && depoisExc.vl === 0, 'excluída: participantes, trilhas, mensagens, fichas e registros apagados', depoisExc);
chk((await db.query(`select count(*)::int n from public.arquivos_pendentes where bucket = 'vitimas'`)).rows[0].n === 1, 'a foto da vítima entrou na fila de remoção do Storage (bucket vitimas)');
const pend = await rpc(resp1, 'meus_arquivos_pendentes_v2', {});
chk(pend.some((x) => x.bucket === 'vitimas'), 'meus_arquivos_pendentes_v2 informa o bucket', pend);
const v2 = await rpc(resp1, 'salvar_vitima', { p_operacao: antiga.id, p_id: null, p_dados: JSON.stringify({ nome: 'Não identificada' }) });
const exc = await rpc(resp1, 'excluir_operacao', { p_operacao: antiga.id });
chk(exc.vitimas === 1 && v2.nome === 'Não identificada', 'excluir operação informa as fichas apagadas', exc);

console.log('Administrador exclui sem restrição (migração 020)');
const excAdm = await rpc(resp1, 'excluir_operacao', { p_operacao: opComAtividade.id });
chk(excAdm.operacao === 'OP COM ATIVIDADE', 'administrador exclui operação de outro responsável, com relatório', excAdm);
chk((await db.query(`select count(*)::int n from public.operacoes where id = $1`, [opComAtividade.id])).rows[0].n === 0, 'a operação excluída pelo administrador sai do banco');
chk((await db.query(`select (select count(*) from public.diario where operacao_id = $1)::int d, (select count(*) from public.relatorios where operacao_id = $1)::int r`, [opComAtividade.id])).rows[0]
  .d === 0 && (await db.query(`select count(*)::int r from public.relatorios where caminho = $1`, [pdfAtividade])).rows[0].r === 0, 'o diário e os relatórios da operação excluída são apagados');
const filaPdf = (await db.query(`select bucket, excluido_por from public.arquivos_pendentes where caminho = $1`, [pdfAtividade])).rows[0];
chk(filaPdf && filaPdf.bucket === 'relatorios' && filaPdf.excluido_por === null, 'o PDF do relatório entra na fila de limpeza do Storage', filaPdf);

console.log('Controle de tempo: horários combinados, atrasos e falhas de comunicação (migração 032)');
{
  const opK = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP PRAZOS', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  await db.query(`update public.operacoes set criada_em = now() - interval '3 hours' where id = $1`, [opK.id]);
  const uK1 = await usuario(null, true), uK2 = await usuario(null, true);
  const k1 = await rpc(uK1, 'ingressar', { p_token: opK.token_militar, p_nome: 'Cabo Kilo', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const k2 = await rpc(uK2, 'ingressar', { p_token: opK.token_civil, p_nome: 'Lima Civil', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const gK = await rpc(resp1, 'salvar_grupo', { p_operacao: opK.id, p_id: null, p_dados: JSON.stringify({ nome: 'Equipe K' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: gK.id, p_participante: k1.participante_id, p_papel: 'responsavel' });
  await rpc(resp1, 'definir_membro', { p_grupo: gK.id, p_participante: k2.participante_id, p_papel: 'membro' });
  const baseK = await rpc(resp1, 'salvar_ponto', { p_operacao: opK.id, p_id: null, p_dados: JSON.stringify({ categoria: 'BASE', titulo: 'Base K', lat: -23.3, lng: -51.1, raio_m: 100 }) });
  let nk = 900;
  const andarK = (u, pid, lat, lng, t) => rpc(u, 'enviar_posicoes_lote', { p_participante: pid, p_gps: 'ok', p_pontos: JSON.stringify([pt(nk++, lat, lng, t)]) });
  await andarK(uK1, k1.participante_id, -23.3, -51.1);
  await andarK(uK2, k2.participante_id, -23.3001, -51.1);
  const envK = await rpc(resp1, 'enviar_destino_grupo', { p_grupo: gK.id, p_nome: 'Setor Rio', p_lat: -23.35, p_lng: -51.1, p_publico: 'todos', p_modo: 'a_pe',
    p_setor: null, p_ponto: null, p_base: baseK.id, p_raio_base_m: null, p_prazo_min: 15 });
  const mk = envK.missao;
  const col = (await db.query(`select tolerancia_min, sem_sinal_min, inicio_combinado_em from public.missoes where id = $1`, [mk.id])).rows[0];
  chk(col.tolerancia_min === 10 && col.sem_sinal_min === 10 && col.inicio_combinado_em === null, 'missão nova: tolerância 10 min, sem comunicação após 10 min, sem horários', col);
  const ini = new Date(Date.now() + 10 * 60e3).toISOString(), ret = new Date(Date.now() + 90 * 60e3).toISOString();
  const dp = await rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ inicio_combinado_em: ini, retorno_combinado_em: ret, tolerancia_min: 5, sem_sinal_min: 8, combinado_texto: '  Rádio canal 3 a cada 30 min ' }) });
  chk(Date.parse(dp.inicio_combinado_em) === Date.parse(ini) && Date.parse(dp.retorno_combinado_em) === Date.parse(ret) && dp.tolerancia_min === 5 && dp.sem_sinal_min === 8
    && dp.combinado_texto === 'Rádio canal 3 a cada 30 min' && dp.prazos_definidos_por_nome === 'Sgt Um', 'responsável registra horário combinado de início e de retorno, tolerância e o combinado', dp);
  const dd = (await db.query(`select titulo, detalhe as texto from public.diario where operacao_id = $1 and tipo = 'prazos_definidos'`, [opK.id])).rows;
  chk(dd.length === 1 && /Equipe K/.test(dd[0].titulo) && /iniciar até/.test(dd[0].texto) && /retornar até/.test(dd[0].texto), 'prazos registrados no diário', dd);
  const so = await rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ tolerancia_min: 7 }) });
  chk(so.tolerancia_min === 7 && Date.parse(so.inicio_combinado_em) === Date.parse(ini) && so.combinado_texto === 'Rádio canal 3 a cada 30 min', 'só as chaves enviadas mudam');
  chk(/horario_combinado_invalido/.test(await erroDe(rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ retorno_combinado_em: new Date(Date.now() + 5 * 60e3).toISOString() }) }))), 'retorno antes do início: recusado');
  chk(/horario_combinado_invalido/.test(await erroDe(rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ inicio_combinado_em: 'ontem' }) }))), 'horário ilegível: recusado');
  chk(/horario_combinado_invalido/.test(await erroDe(rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ inicio_combinado_em: new Date(Date.now() + 5 * 86400e3).toISOString(), retorno_combinado_em: '' }) }))), 'horário a mais de 2 dias: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ sem_sinal_min: 1 }) }))), 'sem comunicação < 3 min: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'definir_prazos_missao', { p_missao: mk.id, p_dados: '{}' }))), 'responsável de outra operação não define prazos');
  chk(/sem_permissao/.test(await erroDe(rpc(uK1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: '{}' }))), 'participante não define prazos');
  chk(/permission denied/.test(await erroDe(como(resp1, `update public.missoes set tolerancia_min = 0 where id = $1`, [mk.id]))), 'gravação direta na missão: recusada');
  chk(/permission denied/.test(await erroDe(como(null, `select public.definir_prazos_missao($1, '{}')`, [mk.id], 'anon'))), 'anon não chama a função');

  const tipos = async () => (await db.query(`select tipo from public.alertas where operacao_id = $1 order by id`, [opK.id])).rows.map((r) => r.tipo);
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 0 && (await tipos()).length === 0, 'dentro dos horários e com contato recente: nenhum alerta');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'verificar_prazos', { p_operacao: opK.id }))), 'outra operação não verifica estes prazos');
  chk(/sem_permissao/.test(await erroDe(rpc(resp1, 'verificar_prazos', {}))), 'verificar_prazos sem operação: só o agendador');

  // início combinado vencido (passou da tolerância) e ninguém saiu
  await db.query(`update public.missoes set inicio_combinado_em = now() - interval '20 minutes' where id = $1`, [mk.id]);
  chk((await rpc(resp1, 'verificar_retornos', { p_operacao: opK.id })) === 1, 'o agendador existente (verificar_retornos) também verifica os prazos combinados');
  const aIni = (await db.query(`select nivel, titulo, texto from public.alertas where operacao_id = $1 and tipo = 'inicio_atrasado'`, [opK.id])).rows;
  chk(aIni.length === 1 && aIni[0].nivel === 'critico' && /INÍCIO ATRASADO/.test(aIni[0].titulo) && /Rádio canal 3/.test(aIni[0].texto), 'alerta crítico de início atrasado, com o combinado', aIni);
  chk((await db.query(`select verificar_retornos() n`)).rows[0].n === 0, 'pg_cron não repete o mesmo alerta');
  await db.query(`update public.missoes set inicio_combinado_em = now() - interval '2 minutes' where id = $1`, [mk.id]);
  await rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: JSON.stringify({ inicio_combinado_em: new Date(Date.now() - 30 * 60e3).toISOString() }) });
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 1, 'novo horário combinado vencido: novo alerta (um por horário)');

  // o grupo sai: início detectado, não há mais atraso de início
  await andarK(uK1, k1.participante_id, -23.31, -51.1);
  await andarK(uK2, k2.participante_id, -23.31, -51.1);
  const iniciou = (await db.query(`select count(*) filter (where iniciou_em is not null)::int n from public.missao_membros where missao_id = $1`, [mk.id])).rows[0].n;
  chk(iniciou === 2, 'deslocamento iniciado pela trilha', iniciou);

  // falha de comunicação: um membro some (sem internet)
  await db.query(`update public.participantes set ultimo_contato_em = now() - interval '12 minutes', ultima_posicao_em = now() - interval '12 minutes' where id = $1`, [k2.participante_id]);
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 1, 'membro sem contato além do limite: alerta');
  const aSem = (await db.query(`select nivel, titulo, texto, participante_id, lat from public.alertas where operacao_id = $1 and tipo = 'sem_comunicacao'`, [opK.id])).rows;
  chk(aSem.length === 1 && aSem[0].nivel === 'critico' && /SEM COMUNICAÇÃO — Lima Civil/.test(aSem[0].titulo) && aSem[0].participante_id === k2.participante_id
    && aSem[0].lat !== null && /sem internet/.test(aSem[0].texto) && /Última posição conhecida às/.test(aSem[0].texto), 'alerta crítico de falta de comunicação com a última posição conhecida', aSem);
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 0, 'mesmo episódio sem contato: não repete');
  // volta o sinal: o celular envia as posições gravadas sem internet
  const lot = await rpc(uK2, 'enviar_posicoes_lote', { p_participante: k2.participante_id, p_gps: 'ok', p_pontos: JSON.stringify([
    pt(nk++, -23.32, -51.1, Date.now() - 9 * 60e3), pt(nk++, -23.33, -51.1, Date.now() - 5 * 60e3), pt(nk++, -23.34, -51.1)]) });
  chk(lot.confirmados.length === 3, 'posições gravadas sem internet são aceitas depois', lot);
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 1, 'contato de volta: aviso de comunicação restabelecida');
  const aOk = (await db.query(`select nivel, texto from public.alertas where operacao_id = $1 and tipo = 'comunicacao_restabelecida'`, [opK.id])).rows;
  chk(aOk.length === 1 && aOk[0].nivel === 'info' && /cerca de 1[0-9] min sem contato/.test(aOk[0].texto) && /2 posição\(ões\) gravada\(s\) sem internet/.test(aOk[0].texto),
    'informa o tempo sem contato e quantas posições chegaram atrasadas', aOk);
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 0, 'restabelecida: não repete');
  const diaK = (await db.query(`select tipo, categoria from public.diario where operacao_id = $1 and tipo in ('alerta_sem_comunicacao', 'alerta_inicio_atrasado', 'alerta_comunicacao_restabelecida')`, [opK.id])).rows;
  chk(diaK.some((d) => d.tipo === 'alerta_sem_comunicacao' && d.categoria === 'alerta') && diaK.some((d) => d.tipo === 'alerta_inicio_atrasado' && d.categoria === 'alerta'),
    'atrasos e falhas de comunicação entram no diário como alerta', diaK);

  // retorno combinado vencido com gente fora da base
  await db.query(`update public.missoes set retorno_combinado_em = now() - interval '10 minutes' where id = $1`, [mk.id]);
  chk((await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id })) === 1, 'retorno combinado vencido: alerta');
  const aRet = (await db.query(`select nivel, texto from public.alertas where operacao_id = $1 and tipo = 'prazo_atrasado'`, [opK.id])).rows;
  chk(aRet.length === 1 && aRet[0].nivel === 'critico' && /2 de 2 pessoa/.test(aRet[0].texto) && /Cabo Kilo \(último contato há/.test(aRet[0].texto), 'lista quem não voltou e há quanto tempo foi o último contato', aRet);
  chk((await como(uK1, `select count(*)::int n from public.alertas`)).rows[0].n === 0, 'participante não lê os alertas');
  chk((await como(resp2, `select count(*)::int n from public.alertas where operacao_id = $1`, [opK.id])).rows[0].n === 0, 'outra operação não lê os alertas');
  // todos voltam à base: missão concluída, sem novos alertas
  await rpc(uK1, 'finalizar_busca', { p_missao: mk.id });
  await andarK(uK1, k1.participante_id, -23.3, -51.1); await andarK(uK1, k1.participante_id, -23.3001, -51.1);
  await andarK(uK2, k2.participante_id, -23.3, -51.1); await andarK(uK2, k2.participante_id, -23.3001, -51.1);
  const stK = (await db.query(`select status from public.missoes where id = $1`, [mk.id])).rows[0].status;
  chk(/missao_encerrada/.test(await erroDe(rpc(resp1, 'definir_prazos_missao', { p_missao: mk.id, p_dados: '{}' })) || '') && stK === 'na_base', 'missão concluída: prazos não mudam mais', stK);
  await db.query(`update public.participantes set ultimo_contato_em = now() - interval '1 hour' where id = $1`, [k1.participante_id]);
  const antesN = (await tipos()).length;
  await rpc(resp1, 'verificar_prazos', { p_operacao: opK.id });
  chk((await tipos()).length === antesN, 'missão na base: não gera alertas de comunicação', stK);
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opK.id });
  chk((await db.query(`select verificar_retornos() n`)).rows[0].n === 0, 'operação encerrada: o agendador ignora');
}

// ---------- Migração 033: cenário por vítima (POA, versões imutáveis) e registro manual de busca (POD) ----------
console.log('\nCenário de busca (POA) e registro manual da busca (POD) — migração 033');
{
  const pubB = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(['busca_cenarios', 'busca_cenario_setores', 'busca_registros'].every((x) => pubB.includes(x)), 'cenários e registros de busca publicados no Realtime', pubB);

  const opB = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP CENARIO', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const vAna = await rpc(resp1, 'salvar_vitima', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Ana' }) });
  const vBeto = await rpc(resp1, 'salvar_vitima', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Beto' }) });
  const mkSetor = (nome, lat) => rpc(resp1, 'salvar_setor', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome, forma: 'circulo', centro_lat: lat, centro_lng: -49.2, raio_m: 300 }) });
  const sN = await mkSetor('Norte', -25.40), sS = await mkSetor('Sul', -25.42), sL = await mkSetor('Leste', -25.44);
  const dados = (itens, just, extra) => JSON.stringify(Object.assign({ justificativa: just == null ? '' : just, setores: itens }, extra || {}));
  const it = (s, poa, j) => ({ setor_id: s.id, poa, justificativa: j || '' });
  const q = async (uid, sql, params) => (await como(uid, sql, params)).rows;

  // --- cenário: rascunho ---
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.5)]) }))), 'responsável de outra operação não cria cenário');
  chk(/vitima_nao_encontrada/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: '00000000-0000-0000-0000-000000000000', p_dados: dados([]) }))), 'vítima inexistente: recusada');
  chk(/cenario_poa_acima_de_100/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.7), it(sS, 0.4)]) }))), 'soma dos POA acima de 100%: recusada');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 1.2)]) }))), 'POA fora de 0 a 1: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.3), it(sN, 0.2)]) }))), 'mesmo setor duas vezes: recusado');
  chk(/setor_nao_encontrado/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(setor, 0.3)]) }))), 'setor de outra operação: recusado');
  chk((await db.query(`select count(*)::int n from public.busca_cenarios where vitima_id = $1`, [vAna.id])).rows[0].n === 0, 'pedido recusado não deixa rascunho pela metade');

  const r1 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.5, 'última vez vista ao norte'), it(sS, 0.3)], 'Trilha do norte é a mais provável') });
  chk(r1.cenario.numero === 1 && r1.cenario.estado === 'rascunho' && r1.setores.length === 2 && r1.cenario.base_numero === null, 'rascunho vira a versão 1 com os POA por setor', r1);
  chk(Math.abs(r1.setores.reduce((a, s) => a + Number(s.poa), 0) - 0.8) < 1e-9 && r1.setores.find((s) => s.setor_nome === 'Norte').justificativa === 'última vez vista ao norte', 'guarda POA e justificativa por setor (os 20% restantes ficam fora dos setores)');
  const r1b = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.4), it(sS, 0.3), it(sL, 0.2)], 'Revisado', { atualizado_em: r1.cenario.atualizado_em }) });
  chk(r1b.cenario.id === r1.cenario.id && r1b.cenario.numero === 1 && r1b.setores.length === 3, 'salvar de novo edita o mesmo rascunho (continua a versão 1)', r1b);
  chk(/cenario_versao_desatualizada/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.1)], 'x', { atualizado_em: r1.cenario.atualizado_em }) }))), 'rascunho mudou por outro responsável: recusa gravar por cima');
  chk((await q(anA, `select count(*)::int n from public.busca_cenarios`))[0].n === 0 && (await q(anA, `select count(*)::int n from public.busca_registros`))[0].n === 0, 'participante não lê cenários nem registros');
  chk((await q(resp2, `select count(*)::int n from public.busca_cenarios`))[0].n === 0, 'responsável de outra operação não lê os cenários');
  chk((await q(resp1, `select count(*)::int n from public.busca_cenarios where vitima_id = $1`, [vAna.id]))[0].n === 1, 'responsável da operação lê o cenário');
  chk(/permission denied/i.test(await erroDe(como(resp1, `update public.busca_cenarios set justificativa = 'x' where id = $1`, [r1.cenario.id]))), 'sem escrita direta nas tabelas (só pelas funções)');

  // --- aprovar ---
  chk(/cenario_sem_justificativa/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: (await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.4), it(sS, 0.3), it(sL, 0.2)], 'curta') })).cenario.id }))), 'aprovar sem justificativa de verdade (mín. 10 caracteres): recusado');
  const rasc = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.4, 'trilha'), it(sS, 0.3), it(sL, 0.2)], 'Última posição ao norte; cão de trilha indicou o norte') });
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'cenario_aprovar', { p_cenario: rasc.cenario.id }))), 'outro responsável não aprova');
  const ap1 = await rpc(resp1, 'cenario_aprovar', { p_cenario: rasc.cenario.id });
  chk(ap1.cenario.estado === 'aprovada' && ap1.cenario.aprovada_por_nome === 'Sgt Um' && ap1.cenario.aprovada_em, 'versão aprovada: guarda quem e quando', ap1.cenario);
  const dia1 = (await db.query(`select titulo, detalhe, categoria from public.diario where operacao_id = $1 and tipo = 'cenario_aprovado'`, [opB.id])).rows;
  chk(dia1.length === 1 && /Ana \(versão 1\)/.test(dia1[0].titulo) && /Norte: 40%/.test(dia1[0].detalhe) && /cão de trilha/.test(dia1[0].detalhe), 'aprovação entra no diário com POA e justificativa', dia1);

  // --- versão aprovada não muda ---
  chk(/cenario_imutavel_aprovado/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: ap1.cenario.id }))), 'aprovar de novo a mesma versão: recusado');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(rpc(resp1, 'cenario_descartar_rascunho', { p_cenario: ap1.cenario.id }))), 'versão aprovada não pode ser descartada');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenarios set justificativa = 'adulterada' where id = $1`, [ap1.cenario.id]))), 'gatilho: nem o banco altera a versão aprovada');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenarios set estado = 'rascunho', aprovada_em = null where id = $1`, [ap1.cenario.id]))), 'gatilho: aprovada não volta a rascunho');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`delete from public.busca_cenarios where id = $1`, [ap1.cenario.id]))), 'gatilho: versão aprovada não é apagada');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenario_setores set poa = 0.9 where cenario_id = $1`, [ap1.cenario.id]))), 'gatilho: POA da versão aprovada não muda');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`delete from public.busca_cenario_setores where cenario_id = $1`, [ap1.cenario.id]))), 'gatilho: setores da versão aprovada não somem');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`insert into public.busca_cenario_setores (cenario_id, operacao_id, setor_id, setor_nome, poa) values ($1, $2, $3, 'X', 0.1)`, [ap1.cenario.id, opB.id, sL.id]))), 'gatilho: não entra setor novo na versão aprovada');

  // --- nova versão: o histórico fica ---
  const r2 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.1), it(sS, 0.6)], 'Buscas no norte sem vestígios; deslocando a probabilidade para o sul') });
  chk(r2.cenario.numero === 2 && r2.cenario.base_numero === 1 && r2.cenario.estado === 'rascunho', 'depois de aprovada, salvar cria a versão 2 (parte da 1)', r2.cenario);
  const ap2 = await rpc(resp1, 'cenario_aprovar', { p_cenario: r2.cenario.id });
  const hist = (await q(resp1, `select numero, estado, justificativa from public.busca_cenarios where vitima_id = $1 order by numero`, [vAna.id]));
  chk(hist.length === 2 && hist.every((h) => h.estado === 'aprovada') && /cão de trilha/.test(hist[0].justificativa) && /sul/.test(hist[1].justificativa), 'histórico guarda as duas versões aprovadas, a primeira intacta', hist);
  const p1 = (await q(resp1, `select s.setor_nome, s.poa from public.busca_cenario_setores s join public.busca_cenarios c on c.id = s.cenario_id where c.id = $1 order by 1`, [ap1.cenario.id]));
  chk(p1.length === 3 && Number(p1.find((x) => x.setor_nome === 'Norte').poa) === 0.4, 'POA da versão 1 continua os mesmos depois da versão 2', p1);
  const rb = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vBeto.id, p_dados: dados([it(sL, 0.7)], 'Beto saiu pelo leste') });
  chk(rb.cenario.numero === 1, 'cada vítima tem o seu próprio cenário (Beto começa na versão 1)', rb.cenario);
  const rbDesc = await rpc(resp1, 'cenario_descartar_rascunho', { p_cenario: rb.cenario.id });
  chk((await db.query(`select count(*)::int n from public.busca_cenarios where vitima_id = $1`, [vBeto.id])).rows[0].n === 0, 'rascunho pode ser descartado');
  const rb2 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vBeto.id, p_dados: dados([it(sL, 0.7)], 'Beto saiu pelo leste (rascunho aberto ao encerrar)') });

  // --- registro manual da busca (POD) ---
  const reg = (extra) => rpc(resp1, 'busca_registrar', { p_operacao: opB.id, p_dados: JSON.stringify(Object.assign({ setor_id: sN.id, pod: 0.6, base_estimativa: 'Varredura em linha, 5 m entre buscadores, mata média', equipe: 'Equipe Alfa' }, extra || {})) });
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'busca_registrar', { p_operacao: opB.id, p_dados: JSON.stringify({ setor_id: sN.id, pod: 0.5, base_estimativa: 'qualquer coisa' }) }))), 'outro responsável não registra busca');
  chk(/busca_pod_invalido/.test(await erroDe(reg({ pod: 1.5 }))) && /busca_pod_invalido/.test(await erroDe(reg({ pod: -0.1 }))), 'POD fora de 0 a 100%: recusado');
  chk(/busca_sem_base_estimativa/.test(await erroDe(reg({ base_estimativa: '' }))), 'sem dizer em que o POD se baseia: recusado');
  chk(/setor_nao_encontrado/.test(await erroDe(reg({ setor_id: setor.id }))), 'setor de outra operação: recusado');
  chk(/vitima_nao_encontrada/.test(await erroDe(reg({ vitima_id: v.id }))), 'vítima de outra operação: recusada');
  chk(/dados_invalidos/.test(await erroDe(reg({ inicio: '2026-01-02T10:00:00Z', fim: '2026-01-02T09:00:00Z' }))), 'fim antes do início: recusado');
  const b1 = await reg({ inicio: '2026-01-02T08:00:00Z', fim: '2026-01-02T10:00:00Z', condicoes: 'Chuva fraca, visibilidade média' });
  chk(Number(b1.pod) === 0.6 && b1.setor_nome === 'Norte' && b1.equipe === 'Equipe Alfa' && b1.vitima_id === null && b1.registrado_por_nome === 'Sgt Um' && !b1.anulado_em, 'registro guarda POD, setor, equipe, base e quem registrou (vale para todas as vítimas)', b1);
  const b2 = await reg({ pod: 0.35, vitima_id: vAna.id, equipe: '' });
  chk(b2.vitima_id === vAna.id, 'registro pode valer só para uma vítima', b2);
  chk(/busca_registrada/.test((await db.query(`select string_agg(tipo, ',') t from public.diario where operacao_id = $1`, [opB.id])).rows[0].t), 'registro entra no diário');
  chk(/busca_registro_imutavel/.test(await erroDe(db.query(`update public.busca_registros set pod = 0.99 where id = $1`, [b1.id]))), 'gatilho: o POD registrado não é editado');
  chk(/busca_registro_imutavel/.test(await erroDe(db.query(`delete from public.busca_registros where id = $1`, [b1.id]))), 'gatilho: registro não é apagado');
  chk(/busca_anulacao_sem_motivo/.test(await erroDe(rpc(resp1, 'busca_anular', { p_registro: b1.id, p_motivo: ' ' }))), 'anular exige motivo');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'busca_anular', { p_registro: b1.id, p_motivo: 'teste de permissão' }))), 'outro responsável não anula');
  const an = await rpc(resp1, 'busca_anular', { p_registro: b1.id, p_motivo: 'Setor errado no lançamento' });
  chk(an.anulado_em && an.anulado_motivo === 'Setor errado no lançamento' && an.anulado_por_nome === 'Sgt Um' && Number(an.pod) === 0.6, 'anulado: fica no histórico com motivo e quem anulou', an);
  chk(/busca_registro_ja_anulado/.test(await erroDe(rpc(resp1, 'busca_anular', { p_registro: b1.id, p_motivo: 'de novo' }))), 'anular duas vezes: recusado');
  chk(/busca_registro_imutavel/.test(await erroDe(db.query(`update public.busca_registros set anulado_em = null, anulado_motivo = null where id = $1`, [b1.id]))), 'gatilho: anulação não se desfaz');
  chk(/busca_registro_inexistente/.test(await erroDe(rpc(resp1, 'busca_anular', { p_registro: '00000000-0000-0000-0000-000000000000', p_motivo: 'não existe' }))), 'registro inexistente: recusado');
  chk(/busca_anulada/.test((await db.query(`select string_agg(tipo, ',') t from public.diario where operacao_id = $1`, [opB.id])).rows[0].t), 'anulação entra no diário');

  // --- exclusões em cascata não esbarram na proteção ---
  await rpc(resp1, 'excluir_setor', { p_id: sL.id });
  const orf = (await db.query(`select setor_id, setor_nome, poa from public.busca_cenario_setores s join public.busca_cenarios c on c.id = s.cenario_id where c.id = $1 and s.setor_nome = 'Leste'`, [ap1.cenario.id])).rows;
  chk(orf.length === 1 && orf[0].setor_id === null && Number(orf[0].poa) === 0.2, 'setor excluído: a versão aprovada guarda o nome e o POA (sem o vínculo)', orf);

  // --- operação encerrada: somente leitura ---
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opB.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: rb2.cenario.id }))), 'operação encerrada: não aprova cenário');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vAna.id, p_dados: dados([it(sN, 0.2)], 'depois de encerrar') }))), 'operação encerrada: não cria versão');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'cenario_descartar_rascunho', { p_cenario: rb2.cenario.id }))), 'operação encerrada: não descarta rascunho');
  chk(/operacao_encerrada/.test(await erroDe(reg())), 'operação encerrada: não registra busca');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'busca_anular', { p_registro: b2.id, p_motivo: 'depois de encerrar' }))), 'operação encerrada: não anula registro');
  chk((await q(resp1, `select count(*)::int n from public.busca_cenarios where operacao_id = $1`, [opB.id]))[0].n === 3 && (await q(resp1, `select count(*)::int n from public.busca_registros where operacao_id = $1`, [opB.id]))[0].n === 2, 'operação encerrada: continua aberta para consulta');

  // excluir a operação leva tudo junto (inclusive versões aprovadas)
  await db.query(`select set_config('gbs.excluindo_operacao', $1, false)`, [opB.id]);
  await db.query(`delete from public.operacoes where id = $1`, [opB.id]);
  await db.query(`select set_config('gbs.excluindo_operacao', '', false)`);
  chk((await db.query(`select (select count(*) from public.busca_cenarios where operacao_id = $1) + (select count(*) from public.busca_cenario_setores where operacao_id = $1) + (select count(*) from public.busca_registros where operacao_id = $1) as n`, [opB.id])).rows[0].n == 0, 'excluir a operação apaga cenários e registros (cascata passa pela proteção)');
}

// ---------- Migração 034: POA/POD conforme o guia (geometria, hipóteses, idempotência, POD planejada/não estimada) ----------
console.log('\nPOA e POD conforme o guia — migração 034');
{
  const opG = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP GUIA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const vA = await rpc(resp1, 'salvar_vitima', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome: 'Clara' }) });
  const vB = await rpc(resp1, 'salvar_vitima', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome: 'Davi' }) });
  const d = (m) => m / 111194.93;
  const circ = (nome, lat, r) => rpc(resp1, 'salvar_setor', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome, forma: 'circulo', centro_lat: lat, centro_lng: -49.2, raio_m: r }) });
  const sA = await circ('Alfa', -25.40, 300), sB = await circ('Bravo', -25.40 + d(400), 300), sC = await circ('Charlie', -25.40 + d(700), 300), sD = await circ('Delta', -25.40 + d(1500), 300);
  const ponto = await rpc(resp1, 'salvar_ponto', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ categoria: 'ULTIMA_LOCALIZACAO', titulo: 'Última vez vista', lat: -25.401, lng: -49.2 }) });
  const relato = await rpc(resp1, 'salvar_ponto', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ categoria: 'VESTIGIO', titulo: 'Pegada', lat: -25.402, lng: -49.2 }) });
  const dados = (itens, extra) => JSON.stringify(Object.assign({ justificativa: 'Hipótese principal: seguiu a trilha do rio', setores: itens }, extra || {}));
  const it = (s, poa) => ({ setor_id: s.id, poa, justificativa: '' });
  const q = async (uid, sql, params) => (await como(uid, sql, params)).rows;

  console.log('  geometria e sobreposição');
  const fr = (await db.query(`select public.busca_sobreposicao_fracao(public.busca_poligono('circulo', -25.40, -49.2, 300, null), public.busca_poligono('circulo', $1, -49.2, 300, null)) f`, [-25.40 + d(400)])).rows[0].f;
  chk(Math.abs(fr - 0.22033898305084745) < 1e-9, 'o banco mede a sobreposição como o app (22% de dois círculos a 400 m)', fr);
  const frQuad = (await db.query(`select public.busca_sobreposicao_fracao(public.busca_poligono('circulo', -25.40, -49.2, 300, null), $1::jsonb) f`,
    [JSON.stringify([[-25.40179864315756, -49.199100678421225], [-25.40179864315756, -49.1955033921061], [-25.39820135684244, -49.1955033921061], [-25.39820135684244, -49.199100678421225]])])).rows[0].f;
  chk(Math.abs(frQuad - 0.5088888888888888) < 1e-9, 'o banco mede círculo × polígono como o app (50,9%)', frQuad);
  chk((await db.query(`select public.busca_sobreposicao_fracao(public.busca_poligono('circulo', -25.40, -49.2, 300, null), public.busca_poligono('circulo', -25.40, -49.2, 100, null)) f`)).rows[0].f === 1, 'setor dentro de outro: 100%');
  const area = (await db.query(`select public.busca_area_m2('circulo', -25.4, -49.2, 100, null) a, public.busca_area_m2('poligono', null, null, null, $1::jsonb) b`,
    [JSON.stringify([[-25.40179864315756, -49.199100678421225], [-25.40179864315756, -49.1955033921061], [-25.39820135684244, -49.1955033921061], [-25.39820135684244, -49.199100678421225]])])).rows[0];
  chk(Math.abs(area.a - Math.PI * 1e4) < 1e-6 && area.b > 140000 && area.b < 175000, 'área em m² (círculo e polígono)', area);

  console.log('  cenário: hipóteses, ponto confiável, evidências e geometria na versão');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sA, 0.5)], { confianca: 'certeza' }) }))), 'confiança fora de baixa/média/alta: recusada');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sA, 0.5)], { origem_poa: 'modelo_validado' }) }))), 'origem "modelo validado" recusada: ainda não há catálogo de modelos');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sA, 0.5)], { ponto_confiavel_id: setor.id }) }))), 'ponto confiável que não é desta operação: recusado');
  const r1 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sA, 0.4), it(sB, 0.3)], {
    horario_referencia: '2026-10-20T08:00:00Z', hipoteses: 'Permaneceu perto da trilha', limitacoes: 'Sem testemunha do último avistamento', confianca: 'media',
    origem_poa: 'consenso_documentado', ponto_confiavel_id: ponto.id,
    evidencias: [{ ponto_id: relato.id, confirmada: false }, { descricao: 'Relato do vizinho (não confirmado)', confirmada: false }] }) });
  chk(r1.cenario.hipoteses === 'Permaneceu perto da trilha' && r1.cenario.limitacoes && r1.cenario.confianca === 'media' && r1.cenario.origem_poa === 'consenso_documentado' && new Date(r1.cenario.horario_referencia).toISOString() === '2026-10-20T08:00:00.000Z', 'versão guarda horário de referência, hipóteses, limitações, confiança e origem do POA', r1.cenario);
  chk(r1.cenario.ponto_confiavel_id === ponto.id && r1.cenario.ponto_confiavel.titulo === 'Última vez vista' && r1.cenario.ponto_confiavel.lat === -25.401, 'último ponto confiável: referência e cópia dos dados');
  chk(r1.evidencias.length === 2 && r1.evidencias.some((e) => /VESTIGIO — Pegada/.test(e.descricao) && e.confirmada === false && e.ponto_id === relato.id), 'evidências com situação de confirmação (a do ponto leva categoria e título)', r1.evidencias);
  const gA = r1.setores.find((s) => s.setor_nome === 'Alfa');
  chk(gA.forma === 'circulo' && gA.raio_m === 300 && gA.centro_lat === -25.40 && Math.abs(gA.area_m2 - Math.PI * 9e4) < 1e-6, 'geometria e área do setor copiadas para a versão', gA);
  const r1b = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sA, 0.4), it(sB, 0.3)], { atualizado_em: r1.cenario.atualizado_em, evidencias: [{ descricao: 'Nova pista', confirmada: true }] }) });
  chk(r1b.evidencias.length === 1 && r1b.evidencias[0].confirmada === true && r1b.cenario.ponto_confiavel_id === null, 'salvar de novo substitui as evidências do rascunho');

  console.log('  aprovação: sobreposição, revisão esperada e idempotência');
  chk(/cenario_setores_sobrepostos/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: r1.cenario.id }))), 'aprovar com setores sobrepostos (Alfa × Bravo): recusado; o rascunho pode existir');
  const r2 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sA, 0.4), it(sC, 0.3), { setor_id: sB.id, poa: 0, justificativa: 'já vistoriado' }], { atualizado_em: r1b.cenario.atualizado_em, hipoteses: 'H', evidencias: [{ ponto_id: relato.id, confirmada: true }] }) });
  chk(/cenario_versao_desatualizada/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: r2.cenario.id, p_revisao: r1b.cenario.atualizado_em }))), 'revisão esperada diferente da vigente: aprovação recusada');
  const ap = await rpc(resp1, 'cenario_aprovar', { p_cenario: r2.cenario.id, p_revisao: r2.cenario.atualizado_em, p_chave: 'chave-1' });
  chk(ap.cenario.estado === 'aprovada' && ap.cenario.aprovacao_chave === 'chave-1' && !ap.repetida, 'setores com POA zero não contam na sobreposição; aprovada com a revisão certa', ap.cenario);
  const antes = (await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'cenario_aprovado'`, [opG.id])).rows[0].n;
  const again = await rpc(resp1, 'cenario_aprovar', { p_cenario: r2.cenario.id, p_chave: 'chave-1' });
  const depois = (await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'cenario_aprovado'`, [opG.id])).rows[0].n;
  chk(again.repetida === true && again.cenario.id === ap.cenario.id && antes === 1 && depois === 1, 'mesma chave de idempotência repetida: mesmo resultado, sem duplicar o diário');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: r2.cenario.id, p_chave: 'outra' }))), 'outra chave para versão já aprovada: recusada');

  console.log('  a versão aprovada não depende do setor nem do ponto');
  await rpc(resp1, 'salvar_setor', { p_operacao: opG.id, p_id: sA.id, p_dados: JSON.stringify({ nome: 'Alfa editado', forma: 'circulo', centro_lat: -25.5, centro_lng: -49.0, raio_m: 50 }) });
  await rpc(resp1, 'excluir_setor', { p_id: sC.id });
  await rpc(resp1, 'excluir_ponto', { p_id: relato.id }).catch(() => db.query(`delete from public.pontos_interesse where id = $1`, [relato.id]));
  const hist = (await db.query(`select setor_nome, setor_id, raio_m, centro_lat, area_m2 from public.busca_cenario_setores where cenario_id = $1 order by setor_nome`, [ap.cenario.id])).rows;
  chk(hist.find((h) => h.setor_nome === 'Alfa').raio_m === 300 && hist.find((h) => h.setor_nome === 'Alfa').centro_lat === -25.40, 'setor editado depois: a geometria da versão aprovada continua a original', hist);
  chk(hist.find((h) => h.setor_nome === 'Charlie').setor_id === null && hist.find((h) => h.setor_nome === 'Charlie').raio_m === 300, 'setor excluído: a versão guarda nome, POA e geometria');
  const ev = (await db.query(`select descricao, ponto_id, confirmada from public.busca_cenario_evidencias where cenario_id = $1`, [ap.cenario.id])).rows;
  chk(ev.length === 1 && ev[0].ponto_id === null && /Pegada/.test(ev[0].descricao) && ev[0].confirmada === true, 'ponto excluído: a evidência da versão aprovada continua legível', ev);
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenario_evidencias set confirmada = false where cenario_id = $1`, [ap.cenario.id]))) && /cenario_imutavel_aprovado/.test(await erroDe(db.query(`delete from public.busca_cenario_evidencias where cenario_id = $1`, [ap.cenario.id]))), 'evidências de versão aprovada não mudam nem somem');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenarios set hipoteses = 'trocada' where id = $1`, [ap.cenario.id]))), 'hipóteses da versão aprovada não mudam');
  chk((await q(resp2, `select count(*)::int n from public.busca_cenario_evidencias`))[0].n === 0 && (await q(anA, `select count(*)::int n from public.busca_cenario_evidencias`))[0].n === 0, 'evidências só para os responsáveis da operação');

  console.log('  registro de busca: planejada, não estimada, parcial, método e idempotência');
  const reg = (extra) => rpc(resp1, 'busca_registrar', { p_operacao: opG.id, p_dados: JSON.stringify(Object.assign({ setor_id: sA.id, pod: 0.5, base_estimativa: 'Varredura em linha, 5 m entre buscadores' }, extra || {})) });
  chk(/busca_planejada_sem_pod/.test(await erroDe(reg({ finalidade: 'planejada', pod: null }))), 'busca planejada exige POD prevista');
  chk(/busca_cobertura_invalida/.test(await erroDe(reg({ alcance: 'parcial' }))) && /busca_cobertura_invalida/.test(await erroDe(reg({ alcance: 'parcial', cobertura_fracao: 1.2 }))) && /busca_cobertura_invalida/.test(await erroDe(reg({ cobertura_fracao: 0.4 }))), 'busca parcial exige a fração coberta (entre 0 e 1) e só ela');
  chk(/dados_invalidos/.test(await erroDe(reg({ origem_pod: 'modelo_validado' }))), 'POD por modelo validado recusado: não há catálogo de modelos');
  chk(/dados_invalidos/.test(await erroDe(reg({ missao_id: '00000000-0000-0000-0000-000000000000' }))), 'deslocamento (missão) inexistente: recusado');
  const bn = await reg({ pod: null, base_estimativa: 'Equipe sem GPS e sem observador treinado; não há base para estimar' });
  chk(bn.pod === null && bn.finalidade === 'pos_execucao', 'POD não estimada: registrada como nula (não vira zero)', bn);
  const bp = await reg({ finalidade: 'planejada', pod: 0.7 });
  chk(bp.finalidade === 'planejada' && Number(bp.pod) === 0.7, 'POD planejada registrada separada da pós-execução');
  const bc = await reg({ alcance: 'parcial', cobertura_fracao: 0.4, pod: 0.8, metodo: 'A pé, em linha', observadores: 6, impedimentos: 'Córrego cheio', areas_nao_observadas: 'Grota ao sul', origem_pod: 'consenso_documentado', condicoes: 'Visibilidade ruim' });
  chk(bc.alcance === 'parcial' && Number(bc.cobertura_fracao) === 0.4 && bc.metodo === 'A pé, em linha' && bc.observadores === 6 && bc.impedimentos === 'Córrego cheio' && bc.areas_nao_observadas === 'Grota ao sul' && bc.origem_pod === 'consenso_documentado', 'busca parcial com método, observadores, impedimentos e áreas não observadas', bc);
  const k1 = await reg({ chave_cliente: 'envio-1', pod: 0.3 });
  const k2 = await reg({ chave_cliente: 'envio-1', pod: 0.3 });
  chk(k1.id === k2.id && (await db.query(`select count(*)::int n from public.busca_registros where chave_cliente = 'envio-1'`)).rows[0].n === 1, 'reenviar o mesmo registro (mesma chave) não duplica');
  chk(/busca_chave_reutilizada/.test(await erroDe(reg({ chave_cliente: 'envio-1', pod: 0.9 }))), 'mesma chave com outro conteúdo: recusada');
  const tipos = (await db.query(`select tipo, titulo from public.diario where operacao_id = $1 and tipo like 'busca%'`, [opG.id])).rows;
  chk(tipos.some((x) => x.tipo === 'busca_planejada' && /Busca planejada em/.test(x.titulo)) && tipos.some((x) => /POD não estimada/.test(x.titulo)) && tipos.some((x) => /em 40% do setor/.test(x.titulo)), 'diário distingue planejada, não estimada e busca em parte do setor', tipos);
  chk(/busca_registro_imutavel/.test(await erroDe(db.query(`update public.busca_registros set cobertura_fracao = 0.9 where id = $1`, [bc.id]))), 'registro continua sem edição (nem nos campos novos)');

  console.log('  vítima localizada encerra o cenário dela');
  const rbDavi = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vB.id, p_dados: dados([it(sD, 0.6)]) });
  await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opG.id, p_dados: JSON.stringify({ condicao: 'viva', vitima_id: vB.id, local_descricao: 'Margem do rio' }) });
  chk(/cenario_vitima_localizada/.test(await erroDe(rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vB.id, p_dados: dados([it(sD, 0.5)]) }))), 'vítima localizada: não cria nem altera versões');
  chk(/cenario_vitima_localizada/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: rbDavi.cenario.id }))), 'vítima localizada: o rascunho que sobrou não pode ser aprovado');
  const r3 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vA.id, p_dados: dados([it(sD, 0.5)], { atualizado_em: null }) });
  chk(r3.cenario.numero === 2 && r3.cenario.base_numero === 1, 'as outras vítimas seguem com os cenários (Clara: nova versão 2)', r3.cenario);

  console.log('  operação encerrada: somente leitura');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opG.id });
  chk(/operacao_encerrada/.test(await erroDe(reg())) && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: r3.cenario.id }))), 'encerrada: sem registrar busca nem aprovar');
  chk((await q(resp1, `select count(*)::int n from public.busca_cenario_evidencias where operacao_id = $1`, [opG.id]))[0].n >= 1, 'encerrada: evidências continuam legíveis');
  await db.query(`select set_config('gbs.excluindo_operacao', $1, false)`, [opG.id]);
  await db.query(`delete from public.operacoes where id = $1`, [opG.id]);
  await db.query(`select set_config('gbs.excluindo_operacao', '', false)`);
  chk((await db.query(`select (select count(*) from public.busca_cenario_evidencias where operacao_id = $1) + (select count(*) from public.busca_cenarios where operacao_id = $1) as n`, [opG.id])).rows[0].n == 0, 'excluir a operação apaga tudo (cascata passa pela proteção)');
}

// ---------- Migração 035: pedidos de ajuda com fluxo completo ----------
console.log('\nPedidos de ajuda: estados, prioridade, histórico e escalação — migração 035');
{
  const opH = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP AJUDA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uBeto = await usuario(null, true), uAna = await usuario(null, true);
  const beto = await rpc(uBeto, 'ingressar', { p_token: opH.token_civil, p_nome: 'Beto', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const ana = await rpc(uAna, 'ingressar', { p_token: opH.token_militar, p_nome: 'Cb Ana', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const gH = await rpc(resp1, 'salvar_grupo', { p_operacao: opH.id, p_id: null, p_dados: JSON.stringify({ nome: 'Resgate' }) });
  const opOutra = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP OUTRA AJUDA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const gOutra = await rpc(resp1, 'salvar_grupo', { p_operacao: opOutra.id, p_id: null, p_dados: JSON.stringify({ nome: 'Grupo de outra operação' }) });
  const q = async (uid, sql, params) => (await como(uid, sql, params)).rows;

  console.log('  criação do pedido');
  await rpc(uBeto, 'participante_enviar_mensagem', { p_participante: beto.participante_id, p_categoria: 'AJUDA', p_texto: 'Torci o pé', p_lat: -22.9, p_lng: -43.2 });
  let ped = (await db.query(`select * from public.pedidos_ajuda where operacao_id = $1`, [opH.id])).rows;
  chk(ped.length === 1 && ped[0].estado === 'recebido' && ped[0].origem === 'botao' && ped[0].prioridade === 'alta' && ped[0].participante_nome === 'Beto' && ped[0].lat === -22.9 && /Torci o pé/.test(ped[0].texto), 'botão "Preciso de ajuda" cria o pedido: recebido, prioridade alta, com localização', ped[0]);
  const P1 = ped[0].id;
  chk((await db.query(`select tipo from public.pedido_ajuda_eventos where pedido_id = $1`, [P1])).rows.map((r) => r.tipo).join() === 'recebido', 'o histórico começa com "recebido"');
  // resposta "preciso de ajuda" a um comando
  const cmd = await rpc(resp1, 'enviar_mensagem', { p_participante: ana.participante_id, p_tipo: 'CONFIRME', p_texto: 'Tudo bem?' });
  await rpc(uAna, 'confirmar_mensagem', { p_mensagem: cmd.id, p_resposta: 'PRECISO_AJUDA' });
  ped = (await db.query(`select * from public.pedidos_ajuda where operacao_id = $1 order by recebido_em`, [opH.id])).rows;
  chk(ped.length === 2 && ped[1].origem === 'resposta' && ped[1].participante_nome === 'Cb Ana' && ped[1].estado === 'recebido', 'resposta "PRECISO DE AJUDA" a um comando também cria um pedido', ped[1]);
  const P2 = ped[1].id;
  await rpc(uAna, 'confirmar_mensagem', { p_mensagem: cmd.id, p_resposta: 'PRECISO_AJUDA' });
  chk((await db.query(`select count(*)::int n from public.pedidos_ajuda where operacao_id = $1`, [opH.id])).rows[0].n === 2, 'repetir a resposta não duplica o pedido');

  console.log('  permissões');
  chk((await q(uBeto, `select count(*)::int n from public.pedidos_ajuda`))[0].n === 0, 'participante não lê pedidos nem histórico');
  chk((await q(resp2, `select count(*)::int n from public.pedidos_ajuda where operacao_id = $1`, [opH.id]))[0].n === 0, 'responsável de outra operação não lê');
  chk((await q(resp1, `select count(*)::int n from public.pedidos_ajuda where operacao_id = $1`, [opH.id]))[0].n === 2, 'responsável da operação lê os pedidos');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'pedido_ajuda_assumir', { p_pedido: P1 }))) && /sem_permissao/.test(await erroDe(rpc(uBeto, 'pedido_ajuda_resolver', { p_pedido: P1, p_resolucao: 'atendido', p_texto: 'forjado pelo próprio' }))), 'quem não é responsável da operação (outra operação ou participante) não altera o pedido');
  chk(/permission denied/i.test(await erroDe(como(resp1, `update public.pedidos_ajuda set estado = 'resolvido' where id = $1`, [P1]))), 'sem escrita direta: só pelas funções');
  chk(/pedido_inexistente/.test(await erroDe(rpc(resp1, 'pedido_ajuda_assumir', { p_pedido: '00000000-0000-0000-0000-000000000000' }))), 'pedido inexistente: recusado');

  console.log('  "ciente" não resolve');
  await db.query(`update public.mensagens set lida_em = now(), lida_por_nome = 'Sgt Um' where operacao_id = $1`, [opH.id]);
  chk((await db.query(`select estado from public.pedidos_ajuda where id = $1`, [P1])).rows[0].estado === 'recebido', 'mensagem lida/ciente não muda o estado do pedido (continua "recebido")');

  console.log('  fluxo: assumir, prioridade, equipe, atendimento, resolução');
  const a1 = await rpc(resp1, 'pedido_ajuda_assumir', { p_pedido: P1 });
  chk(a1.estado === 'assumido' && a1.assumido_por_nome === 'Sgt Um' && a1.assumido_em, 'assumir: estado "assumido" por quem assumiu', a1);
  const a2 = await rpc(resp2, 'pedido_ajuda_assumir', { p_pedido: P1 }).catch((e) => e.message);
  chk(/sem_permissao/.test(String(a2)), 'outro responsável de fora não assume');
  chk(/pedido_prioridade_invalida/.test(await erroDe(rpc(resp1, 'pedido_ajuda_prioridade', { p_pedido: P1, p_prioridade: 'urgentissima' }))), 'prioridade inválida: recusada');
  const pr1 = await rpc(resp1, 'pedido_ajuda_prioridade', { p_pedido: P1, p_prioridade: 'critica' });
  chk(pr1.prioridade === 'critica', 'subir a prioridade não exige justificativa');
  chk(/pedido_justificativa_obrigatoria/.test(await erroDe(rpc(resp1, 'pedido_ajuda_prioridade', { p_pedido: P1, p_prioridade: 'baixa' }))), 'baixar a prioridade exige justificativa');
  const pr2 = await rpc(resp1, 'pedido_ajuda_prioridade', { p_pedido: P1, p_prioridade: 'media', p_justificativa: 'Só torceu o pé, caminha com apoio' });
  chk(pr2.prioridade === 'media', 'baixar com justificativa funciona');
  chk(/pedido_equipe_invalida/.test(await erroDe(rpc(resp1, 'pedido_ajuda_enviar_equipe', { p_pedido: P1, p_grupo: gOutra.id }))), 'equipe de outra operação: recusada');
  const eq = await rpc(resp1, 'pedido_ajuda_enviar_equipe', { p_pedido: P1, p_grupo: gH.id, p_nota: 'Saindo da base' });
  chk(eq.estado === 'equipe_enviada' && eq.equipe_nome === 'Resgate' && eq.equipe_enviada_em, 'enviar equipe: estado "equipe_enviada" com a equipe e a hora', eq);
  const at = await rpc(resp1, 'pedido_ajuda_iniciar_atendimento', { p_pedido: P1, p_nota: 'Equipe chegou' });
  chk(at.estado === 'em_atendimento' && at.atendimento_iniciado_em, 'iniciar atendimento: "em_atendimento"');
  await rpc(resp1, 'pedido_ajuda_nota', { p_pedido: P1, p_texto: 'Imobilizado; aguardando maca' });
  chk(/pedido_resolucao_invalida/.test(await erroDe(rpc(resp1, 'pedido_ajuda_resolver', { p_pedido: P1, p_resolucao: 'resolvido', p_texto: 'texto qualquer' }))), 'tipo de resolução inválido: recusado');
  chk(/pedido_resolucao_sem_texto/.test(await erroDe(rpc(resp1, 'pedido_ajuda_resolver', { p_pedido: P1, p_resolucao: 'atendido', p_texto: 'ok' }))), 'resolver exige justificativa (mín. 5 caracteres)');
  chk((await db.query(`select estado from public.pedidos_ajuda where id = $1`, [P1])).rows[0].estado === 'em_atendimento', 'resolução recusada não muda o estado');
  const rs = await rpc(resp1, 'pedido_ajuda_resolver', { p_pedido: P1, p_resolucao: 'atendido', p_texto: 'Levado à base e entregue ao SAMU' });
  chk(rs.estado === 'resolvido' && rs.resolucao === 'atendido' && rs.resolvido_por_nome === 'Sgt Um' && rs.resolvido_em, 'resolvido: guarda tipo, justificativa, quem e quando', rs);
  chk(/pedido_ja_resolvido/.test(await erroDe(rpc(resp1, 'pedido_ajuda_assumir', { p_pedido: P1 }))) && /pedido_ja_resolvido/.test(await erroDe(rpc(resp1, 'pedido_ajuda_resolver', { p_pedido: P1, p_resolucao: 'outro', p_texto: 'de novo, de novo' }))), 'pedido resolvido não é alterado nem resolvido de novo');
  chk(/pedido_nao_resolvido/.test(await erroDe(rpc(resp1, 'pedido_ajuda_reabrir', { p_pedido: P2, p_motivo: 'não está resolvido' }))), 'só se reabre pedido resolvido');
  const reab = await rpc(resp1, 'pedido_ajuda_reabrir', { p_pedido: P1, p_motivo: 'Dor voltou, precisa de novo atendimento' });
  chk(reab.estado === 'assumido' && reab.resolvido_em === null && reab.resolucao === null, 'reabrir volta para "assumido" e limpa a resolução atual');
  const hist = (await db.query(`select tipo, por_nome, detalhe, dados from public.pedido_ajuda_eventos where pedido_id = $1 order by id`, [P1])).rows;
  chk(hist.map((h) => h.tipo).join() === 'recebido,assumido,prioridade,prioridade,equipe_enviada,em_atendimento,nota,resolvido,reaberto', 'histórico completo, na ordem, sem apagar nada', hist.map((h) => h.tipo));
  chk(hist.find((h) => h.tipo === 'reaberto').dados.resolucao_anterior.resolucao === 'atendido' && /SAMU/.test(hist.find((h) => h.tipo === 'reaberto').dados.resolucao_anterior.texto), 'reabrir preserva a resolução anterior no histórico');
  chk(hist.find((h) => h.tipo === 'prioridade' && /baixa|media/.test(h.detalhe)).dados.justificativa === 'Só torceu o pé, caminha com apoio', 'a justificativa de baixar a prioridade fica no histórico');
  chk(/pedido_historico_imutavel/.test(await erroDe(db.query(`update public.pedido_ajuda_eventos set detalhe = 'forjado' where pedido_id = $1`, [P1]))) && /pedido_historico_imutavel/.test(await erroDe(db.query(`delete from public.pedido_ajuda_eventos where pedido_id = $1`, [P1]))), 'gatilho: o histórico não é editado nem apagado');
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo like 'pedido_ajuda_%'`, [opH.id])).rows[0].n >= 9, 'cada passo entra no diário');

  console.log('  escalação e tempo sem atendimento');
  await db.query(`update public.pedidos_ajuda set estado_em = now() - interval '10 minutes' where id = $1`, [P2]);
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 1, 'pedido recebido há 10 min (prioridade alta: prazo de 3 min) sem ninguém assumir: escala');
  const alE = (await db.query(`select tipo, nivel, titulo, texto, participante_id from public.alertas where operacao_id = $1 and tipo = 'ajuda_sem_atendimento'`, [opH.id])).rows;
  chk(alE.length === 1 && alE[0].nivel === 'critico' && /SEM ATENDIMENTO — Cb Ana/.test(alE[0].titulo) && /Ninguém assumiu/.test(alE[0].texto) && alE[0].participante_id === ana.participante_id, 'alerta crítico com o tempo sem atendimento e o nome', alE);
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 0, 'o mesmo prazo não repete o alerta');
  chk((await db.query(`select escalonamentos from public.pedidos_ajuda where id = $1`, [P2])).rows[0].escalonamentos === 1, 'o pedido conta as escalações');
  await db.query(`update public.pedidos_ajuda set estado_em = now() - interval '20 minutes' where id = $1`, [P2]);
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 1, 'passou outro prazo: escala de novo (nunca "esquece")');
  chk((await db.query(`select count(*)::int n from public.pedido_ajuda_eventos where pedido_id = $1 and tipo = 'escalado'`, [P2])).rows[0].n === 2, 'cada escalação fica no histórico');
  await rpc(resp1, 'pedido_ajuda_assumir', { p_pedido: P2 });
  await db.query(`update public.pedidos_ajuda set estado_em = now() - interval '5 minutes' where id = $1`, [P2]);
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 0, 'assumido há 5 min (prazo de 9 min sem equipe): ainda não escala');
  await db.query(`update public.pedidos_ajuda set estado_em = now() - interval '10 minutes' where id = $1`, [P2]);
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 1 && /PARADO — Cb Ana/.test((await db.query(`select titulo from public.alertas where chave like $1 || '%' order by id desc limit 1`, ['ajuda:' + P2])).rows[0].titulo), 'assumido mas sem equipe enviada além do prazo: escala como "parado"');
  await rpc(resp1, 'pedido_ajuda_iniciar_atendimento', { p_pedido: P2 });
  await db.query(`update public.pedidos_ajuda set estado_em = now() - interval '2 hours' where id = $1`, [P2]);
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 0, 'em atendimento não escala');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'verificar_pedidos_ajuda', { p_operacao: opH.id }))), 'só responsável da operação (ou o agendador) verifica');
  chk((await db.query(`select public.verificar_pedidos_ajuda() n`)).rows[0].n === 0, 'o agendador (sem usuário) também pode verificar');

  console.log('  o participante vê só o estado do próprio pedido');
  const mp = await rpc(uBeto, 'meu_pedido_ajuda', { p_participante: beto.participante_id });
  chk(mp.estado === 'assumido' && mp.assumido === true && !('assumido_por_nome' in mp) && !('resolucao_texto' in mp), 'participante vê o estado, sem nomes de quem atende nem anotações', mp);
  chk(/participante_invalido/.test(await erroDe(rpc(uBeto, 'meu_pedido_ajuda', { p_participante: ana.participante_id }))), 'participante não consulta o pedido de outro');

  console.log('  pedidos anteriores ao fluxo (carga inicial) e reexecução');
  const msgVelha = await db.query(`insert into public.mensagens (operacao_id, participante_id, remetente_id, remetente_nome, tipo, texto, direcao, categoria, criada_em)
    values ($1, $2, $3, 'Beto', 'PARTICIPANTE', 'socorro antigo', 'entrada', 'AJUDA', now() - interval '3 days') returning id`, [opH.id, beto.participante_id, uBeto]);
  await db.query(`delete from public.pedidos_ajuda where mensagem_id = $1`, [msgVelha.rows[0].id]);
  await db.exec(ler('supabase/migracoes/035_pedidos_ajuda.sql'));
  await db.exec(ler('supabase/migracoes/068_zonas_perigo_descanso.sql'));   // a 035 recria a lista de tipos de alerta sem os mais novos: reaplica a 068 por cima (em produção cada migração roda uma vez, em ordem)
  await db.exec(ler('supabase/migracoes/072_base_publico_mensagens_militar.sql'));   // a 068 refeita acima volta o envio de posições antigo
  const legado = (await db.query(`select estado, resolucao, resolucao_texto from public.pedidos_ajuda where mensagem_id = $1`, [msgVelha.rows[0].id])).rows;
  chk(legado.length === 1 && legado[0].estado === 'resolvido' && /anterior ao fluxo/.test(legado[0].resolucao_texto), 'pedido antigo (mais de 24 h) entra resolvido, marcado como registro anterior ao fluxo', legado);
  chk((await db.query(`select count(*)::int n from public.pedidos_ajuda where mensagem_id = $1`, [msgVelha.rows[0].id])).rows[0].n === 1, 'reexecutar a migração não duplica');

  console.log('  operação encerrada: somente leitura');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opH.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'pedido_ajuda_assumir', { p_pedido: P2 }))) && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'pedido_ajuda_resolver', { p_pedido: P2, p_resolucao: 'outro', p_texto: 'depois de encerrar' }))), 'encerrada: pedidos não mudam');
  chk((await q(resp1, `select count(*)::int n from public.pedido_ajuda_eventos where operacao_id = $1`, [opH.id]))[0].n > 10, 'encerrada: o histórico continua legível');
  chk((await rpc(resp1, 'verificar_pedidos_ajuda', { p_operacao: opH.id })) === 0, 'encerrada: não escala');
  const pubA = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(pubA.includes('pedidos_ajuda') && pubA.includes('pedido_ajuda_eventos'), 'pedidos e histórico publicados no Realtime');
}

// ---------- Migração 036: recursos e disponibilidade das equipes ----------
console.log('\nRecursos e disponibilidade das equipes — migração 036');
{
  const opR = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP RECURSOS', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'aquatica' }) });
  const gR = await rpc(resp1, 'salvar_grupo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ nome: 'Aquático' }) });
  const uCiv = await usuario(null, true);
  const q = async (uid, sql, params) => (await como(uid, sql, params)).rows;
  const def = await db.query(`select disponibilidade, disponibilidade_obs, capacidades, disponivel_em from public.grupos where id = $1`, [gR.id]);
  chk(def.rows[0].disponibilidade === 'disponivel' && def.rows[0].capacidades === '' && def.rows[0].disponivel_em === null, 'grupo novo: disponível, sem capacidades nem recursos');

  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({ disponibilidade: 'indisponivel' }) }))) && /sem_permissao/.test(await erroDe(rpc(uCiv, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({}) }))), 'quem não é responsável da operação não altera recursos');
  chk(/grupo_inexistente/.test(await erroDe(rpc(resp1, 'salvar_recursos_grupo', { p_grupo: '00000000-0000-0000-0000-000000000000', p_dados: '{}' }))), 'grupo inexistente: recusado');
  const ruim = (r) => rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify(r) });
  chk(/dados_invalidos/.test(await erroDe(ruim({ disponibilidade: 'dormindo' }))) && /dados_invalidos/.test(await erroDe(ruim({ recursos: [{ tipo: 'foguete' }] }))) && /dados_invalidos/.test(await erroDe(ruim({ recursos: [{ tipo: 'drone', quantidade: 0 }] })))
    && /dados_invalidos/.test(await erroDe(ruim({ recursos: [{ tipo: 'drone', quantidade: 100 }] }))) && /dados_invalidos/.test(await erroDe(ruim({ recursos: [{ tipo: 'drone', situacao: 'quebrado' }] }))) && /dados_invalidos/.test(await erroDe(ruim({ recursos: 'tudo' }))), 'disponibilidade, tipo, quantidade e situação inválidos: recusados');
  chk(/dados_invalidos/.test(await erroDe(ruim({ recursos: Array.from({ length: 31 }, () => ({ tipo: 'outro' })) }))), 'mais de 30 recursos: recusado');
  chk((await db.query(`select count(*)::int n from public.grupo_recursos where grupo_id = $1`, [gR.id])).rows[0].n === 0, 'pedido recusado não grava nada pela metade');

  const r1 = await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({
    disponibilidade: 'em_descanso', disponibilidade_obs: 'Turno de 12 h terminado', disponivel_em: '2026-10-28T20:00:00Z', capacidades: 'Mergulho autônomo; resgate aquático',
    recursos: [
      { tipo: 'embarcacao', identificacao: 'Bote ABT-3', quantidade: 1, situacao: 'operacional' },
      { tipo: 'viatura', identificacao: 'VTR ABT-12', quantidade: 2 },
      { tipo: 'drone', identificacao: 'Mavic 3T', situacao: 'limitado', observacao: 'Bateria reserva única' },
      { tipo: 'cao_busca', identificacao: 'Thor', quantidade: 1 },
      { tipo: 'comunicacao', identificacao: 'HT UHF', quantidade: 6 },
      { tipo: 'primeiros_socorros', identificacao: 'Mochila APH', quantidade: 1 },
    ] }) });
  chk(r1.grupo.disponibilidade === 'em_descanso' && r1.grupo.capacidades === 'Mergulho autônomo; resgate aquático' && r1.grupo.recursos_atualizado_por_nome === 'Sgt Um' && r1.recursos.length === 6, 'salva disponibilidade, capacidades e os seis tipos de recurso', r1.grupo);
  const rec = (await q(resp1, `select tipo, identificacao, quantidade, situacao, observacao from public.grupo_recursos where grupo_id = $1 order by tipo`, [gR.id]));
  chk(rec.find((x) => x.tipo === 'viatura').quantidade === 2 && rec.find((x) => x.tipo === 'drone').situacao === 'limitado' && rec.find((x) => x.tipo === 'drone').observacao === 'Bateria reserva única' && rec.find((x) => x.tipo === 'embarcacao').situacao === 'operacional', 'quantidade, situação e observação por recurso', rec);
  chk((await q(resp2, `select count(*)::int n from public.grupo_recursos`))[0].n === 0 && (await q(uCiv, `select count(*)::int n from public.grupo_recursos`))[0].n === 0, 'recursos só para os responsáveis da operação');
  chk(/permission denied/i.test(await erroDe(como(resp1, `delete from public.grupo_recursos where grupo_id = $1`, [gR.id]))), 'sem escrita direta nos recursos');
  const dia = (await db.query(`select titulo, detalhe from public.diario where operacao_id = $1 and tipo = 'equipe_recursos'`, [opR.id])).rows;
  chk(dia.length === 1 && /Equipe Aquático: disponibilidade em descanso/.test(dia[0].titulo) && /Bote ABT-3/.test(dia[0].detalhe) && /viatura ×2 \(VTR ABT-12\)/.test(dia[0].detalhe) && /Mergulho/.test(dia[0].detalhe) && /Volta a ficar disponível: 28\/10 17:00/.test(dia[0].detalhe), 'mudança entra no diário com recursos, capacidades e hora de retorno', dia);

  // só as chaves enviadas mudam; "recursos" substitui a lista inteira
  const r2 = await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({ disponibilidade: 'disponivel', disponivel_em: null }) });
  chk(r2.grupo.disponibilidade === 'disponivel' && r2.grupo.capacidades === 'Mergulho autônomo; resgate aquático' && r2.recursos.length === 6 && r2.grupo.disponivel_em === null, 'sem "recursos" na chamada, a lista continua; as capacidades também');
  const r3 = await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({ recursos: [{ tipo: 'viatura', identificacao: 'VTR nova' }] }) });
  chk(r3.recursos.length === 1 && r3.recursos[0].identificacao === 'VTR nova' && r3.grupo.disponibilidade === 'disponivel', 'com "recursos", a lista é substituída');
  const r4 = await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({ recursos: [] }) });
  chk(r4.recursos.length === 0, 'lista vazia limpa os recursos');
  const dia2 = (await db.query(`select titulo from public.diario where operacao_id = $1 and tipo = 'equipe_recursos' order by id`, [opR.id])).rows.map((x) => x.titulo);
  chk(dia2.length === 4 && /recursos atualizados/.test(dia2[2]) && /disponibilidade disponível/.test(dia2[1]), 'o diário distingue mudança de disponibilidade de mudança de recursos', dia2);

  console.log('  excluir equipe e operação encerrada');
  await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({ recursos: [{ tipo: 'drone' }] }) });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opR.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR.id, p_dados: JSON.stringify({ disponibilidade: 'indisponivel' }) }))), 'operação encerrada: recursos e disponibilidade não mudam');
  chk((await q(resp1, `select count(*)::int n from public.grupo_recursos where grupo_id = $1`, [gR.id]))[0].n === 1, 'encerrada: continua legível');
  const opR2 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP RECURSOS 2', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const gR2 = await rpc(resp1, 'salvar_grupo', { p_operacao: opR2.id, p_id: null, p_dados: JSON.stringify({ nome: 'Terrestre' }) });
  await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gR2.id, p_dados: JSON.stringify({ recursos: [{ tipo: 'cao_busca', identificacao: 'Rex' }] }) });
  await rpc(resp1, 'excluir_grupo', { p_id: gR2.id });
  chk((await db.query(`select count(*)::int n from public.grupo_recursos where grupo_id = $1`, [gR2.id])).rows[0].n === 0, 'excluir a equipe apaga os recursos dela');
  const pubR = (await db.query(`select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'grupo_recursos'`)).rows;
  chk(pubR.length === 1, 'recursos publicados no Realtime');
}

// ---------- Migração 037: briefing da operação e passagem de comando ----------
console.log('\nBriefing e passagem de comando — migração 037');
{
  const resp3 = await usuario('r3@cbm', false), resp4 = await usuario('r4@cbm', false), resp5 = await usuario('r5@cbm', false);
  await db.query(`insert into public.responsaveis (user_id, nome) values ($1, 'Cap Três'), ($2, 'Ten Quatro'), ($3, 'Sd Cinco')`, [resp3, resp4, resp5]);
  await db.query(`update public.responsaveis set ativo = false where user_id = $1`, [resp5]);
  const q = async (uid, sql, params) => (await como(uid, sql, params)).rows;
  const opB = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP BRIEFING', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre', descricao: 'Busca de idoso com demência desaparecido na mata' }) });
  await db.query(`insert into public.operacao_responsaveis (operacao_id, user_id) values ($1, $2), ($1, $3), ($1, $4)`, [opB.id, resp2, resp3, resp5]);
  const uBeto = await usuario(null, true);

  console.log('  comando inicial');
  const c0 = (await db.query(`select comando_user_id, comando_nome, comando_desde, criada_em from public.operacoes where id = $1`, [opB.id])).rows[0];
  chk(c0.comando_user_id === resp1 && c0.comando_nome === 'Sgt Um' && +c0.comando_desde === +c0.criada_em, 'operação nova: o comando começa com quem criou');
  chk((await db.query(`select count(*)::int n from public.operacoes where comando_user_id is null`)).rows[0].n === 0, 'operações que já existiam também ficaram com um comandante (o criador)');

  // dados para o briefing: vítima, último local visto, risco, equipe sem comunicação, cenário aprovado, pedido de ajuda, decisão
  const vit = await rpc(resp1, 'salvar_vitima', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Seu Antônio', idade: 78, caracteristicas: 'Usa bengala', roupas: 'Camisa xadrez', perfil: ['idoso', 'demencia'] }) });
  const vit2 = await rpc(resp1, 'salvar_vitima', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Dona Maria' }) });
  const setB = await rpc(resp1, 'salvar_setor', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Mata Norte', forma: 'circulo', centro_lat: -25.4, centro_lng: -49.2, raio_m: 300 }) });
  await rpc(resp1, 'salvar_setor', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Rio Sul', forma: 'circulo', centro_lat: -25.45, centro_lng: -49.2, raio_m: 300 }) });
  await rpc(resp1, 'salvar_ponto', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ categoria: 'ULTIMA_LOCALIZACAO', titulo: 'Casa do filho', lat: -25.401, lng: -49.2, descricao: 'Saiu às 14h' }) });
  await rpc(resp1, 'salvar_ponto', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ categoria: 'RISCO', titulo: 'Barranco instável', lat: -25.402, lng: -49.2, descricao: 'Queda de 8 m' }) });
  const gB = await rpc(resp1, 'salvar_grupo', { p_operacao: opB.id, p_id: null, p_dados: JSON.stringify({ nome: 'Alfa' }) });
  await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: gB.id, p_dados: JSON.stringify({ disponibilidade: 'em_descanso', capacidades: 'Busca em mata', recursos: [{ tipo: 'drone', identificacao: 'Mavic' }, { tipo: 'primeiros_socorros', identificacao: 'Mochila' }] }) });
  const rasc = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vit.id, p_dados: JSON.stringify({ justificativa: 'Perto da casa do filho, trilha conhecida', hipoteses: 'Seguiu a trilha da mata', limitacoes: 'Sem testemunha', confianca: 'media',
    setores: [{ setor_id: setB.id, poa: 0.7, justificativa: '' }] }) });
  await rpc(resp1, 'cenario_aprovar', { p_cenario: rasc.cenario.id });
  const beto = await rpc(uBeto, 'ingressar', { p_token: opB.token_civil, p_nome: 'Beto', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  await rpc(uBeto, 'participante_enviar_mensagem', { p_participante: beto.participante_id, p_categoria: 'AJUDA', p_texto: 'Machuquei a perna' });
  await rpc(resp1, 'decisao_criar', { p_operacao: opB.id, p_dados: JSON.stringify({ texto: 'Pedir apoio aéreo ao CBMPR?', responsavel: 'Cmt Geral', prazo: '2026-10-28T22:00:00Z' }) });

  console.log('  o briefing é montado com o que já existe');
  chk(/sem_permissao/.test(await erroDe(rpc(resp4, 'briefing_operacao_dados', { p_operacao: opB.id }))) && /sem_permissao/.test(await erroDe(rpc(uBeto, 'briefing_operacao_dados', { p_operacao: opB.id }))), 'só os responsáveis da operação leem o briefing');
  const b = await rpc(resp1, 'briefing_operacao_dados', { p_operacao: opB.id });
  chk(b.operacao.codigo === 'OP BRIEFING' && b.comando.nome === 'Sgt Um' && b.objetivo.texto === '' && /idoso com demência/.test(b.objetivo.sugerido), 'objetivo: sugerido pela descrição da operação (sem digitar de novo) e comando atual', b.objetivo);
  chk(b.vitimas.length === 2 && b.vitimas[0].nome === 'Seu Antônio' && b.vitimas[0].perfil.includes('demencia') && b.vitimas[0].idade === 78, 'vítimas vêm da ficha');
  chk(b.ultimo_local_visto.length === 1 && b.ultimo_local_visto[0].titulo === 'Casa do filho' && b.ultimo_local_visto[0].lat === -25.401, 'último local visto vem dos pontos de interesse');
  chk(b.hipoteses.length === 1 && b.hipoteses[0].vitima === 'Seu Antônio' && b.hipoteses[0].hipoteses === 'Seguiu a trilha da mata' && b.hipoteses[0].setores[0].nome === 'Mata Norte' && Number(b.hipoteses[0].setores[0].poa) === 0.7, 'hipóteses vêm do cenário aprovado (versão, hipóteses, limitações e setores com POA)', b.hipoteses);
  chk(b.riscos.pontos.length === 1 && b.riscos.pontos[0].titulo === 'Barranco instável' && b.riscos.pedidos_ajuda_abertos === 1, 'riscos: pontos de risco e pedidos de ajuda abertos');
  const alfa = b.equipes.find((e) => e.nome === 'Alfa');
  chk(alfa.disponibilidade_efetiva === 'em_descanso' && alfa.capacidades === 'Busca em mata' && alfa.recursos.length === 2 && alfa.sem_comunicacao === true && alfa.sem_primeiros_socorros === false, 'equipes: disponibilidade, recursos e alerta de "sem equipamento de comunicação"', alfa);
  chk(b.tarefas.setores.total === 2 && b.tarefas.setores.pendente === 2 && b.tarefas.setores.pendentes.length === 2 && b.tarefas.deslocamentos.length === 0, 'tarefas: setores por situação e deslocamentos ativos');
  chk(b.comunicacoes.dados.ultimas.length === 1 && /Machuquei a perna/.test(b.comunicacoes.dados.ultimas[0].texto) && b.comunicacoes.dados.ultimas[0].de === 'Beto', 'comunicações: últimas mensagens recebidas do campo');
  chk(b.decisoes_pendentes.length === 1 && b.decisoes_pendentes[0].texto === 'Pedir apoio aéreo ao CBMPR?' && b.decisoes_pendentes[0].responsavel === 'Cmt Geral', 'decisões pendentes escritas pelo comando');
  const auto = b.decisoes_automaticas.map((x) => x.texto);
  chk(auto.some((x) => /Pedido de ajuda de Beto \(recebido, prioridade alta\)/.test(x)) && auto.some((x) => /Vítima Dona Maria sem cenário/.test(x)) && !auto.some((x) => /Seu Antônio sem cenário/.test(x)), 'decisões que o sistema vê esperando: pedido de ajuda aberto, vítima sem cenário aprovado', auto);

  console.log('  textos do comando e decisões');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_briefing', { p_operacao: opB.id, p_dados: JSON.stringify({ objetivo: 'x'.repeat(1001) }) }))) && /sem_permissao/.test(await erroDe(rpc(resp4, 'salvar_briefing', { p_operacao: opB.id, p_dados: '{}' }))), 'texto acima de 1000 caracteres e quem não é responsável: recusados');
  await rpc(resp1, 'salvar_briefing', { p_operacao: opB.id, p_dados: JSON.stringify({ objetivo: 'Localizar o Sr. Antônio com vida', comunicacoes: 'Canal 3 UHF; QG 41 99999-0000' }) });
  await rpc(resp2, 'salvar_briefing', { p_operacao: opB.id, p_dados: JSON.stringify({ riscos: 'Chuva forte prevista às 18h' }) });
  const b2 = await rpc(resp1, 'briefing_operacao_dados', { p_operacao: opB.id });
  chk(b2.objetivo.texto === 'Localizar o Sr. Antônio com vida' && b2.comunicacoes.texto === 'Canal 3 UHF; QG 41 99999-0000' && b2.riscos.texto === 'Chuva forte prevista às 18h', 'só as chaves enviadas mudam; qualquer responsável da operação edita');
  chk(/decisao_texto_invalido/.test(await erroDe(rpc(resp1, 'decisao_criar', { p_operacao: opB.id, p_dados: JSON.stringify({ texto: 'oi' }) }))), 'decisão com texto curto: recusada');
  const dec = b2.decisoes_pendentes[0];
  chk(/decisao_sem_texto/.test(await erroDe(rpc(resp1, 'decisao_resolver', { p_decisao: dec.id, p_estado: 'decidida', p_texto: '' }))), 'decidir exige o texto da decisão');
  const dd = await rpc(resp2, 'decisao_resolver', { p_decisao: dec.id, p_estado: 'decidida', p_texto: 'Apoio aéreo solicitado às 16h10' });
  chk(dd.estado === 'decidida' && dd.decidida_por_nome === 'Sgt Dois', 'decisão tomada: guarda a decisão, quem e quando');
  chk(/decisao_ja_resolvida/.test(await erroDe(rpc(resp1, 'decisao_resolver', { p_decisao: dec.id, p_estado: 'cancelada', p_texto: 'x' }))), 'decisão já resolvida não muda');
  chk((await rpc(resp1, 'briefing_operacao_dados', { p_operacao: opB.id })).decisoes_pendentes.length === 0, 'decidida sai da lista de pendentes');
  const dec2 = await rpc(resp1, 'decisao_criar', { p_operacao: opB.id, p_dados: JSON.stringify({ texto: 'Trocar o turno das 18h?' }) });
  await rpc(resp1, 'decisao_resolver', { p_decisao: dec2.id, p_estado: 'cancelada', p_texto: 'Não será necessário' });
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo in ('decisao_pendente', 'decisao_decidida', 'decisao_cancelada', 'briefing_atualizado')`, [opB.id])).rows[0].n === 6, 'briefing e decisões entram no diário');

  console.log('  passagem de comando: foto, aceite e horário');
  chk(/passagem_so_do_comandante/.test(await erroDe(rpc(resp2, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp3 }))), 'só quem está no comando passa o comando');
  chk(/passagem_destino_invalido/.test(await erroDe(rpc(resp1, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp1 }))) && /passagem_destino_invalido/.test(await erroDe(rpc(resp1, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp4 })))
    && /passagem_destino_invalido/.test(await erroDe(rpc(resp1, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp5 }))), 'destino inválido: a própria pessoa, quem não é da operação e responsável suspenso');
  const p1 = await rpc(resp1, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp2, p_nota: 'Vou para o QG; atenção à chuva às 18h' });
  chk(p1.estado === 'pendente' && p1.para_nome === 'Sgt Dois' && p1.de_nome === 'Sgt Um' && p1.respondida_em === null && p1.resumo.vitimas.length === 2 && p1.resumo.hipoteses[0].hipoteses === 'Seguiu a trilha da mata' && p1.resumo.objetivo.texto === 'Localizar o Sr. Antônio com vida', 'passagem pendente guarda a foto do briefing (objetivo, vítimas, hipóteses…) e a nota', { e: p1.estado, para: p1.para_nome });
  chk((await db.query(`select comando_nome from public.operacoes where id = $1`, [opB.id])).rows[0].comando_nome === 'Sgt Um', 'o comando NÃO muda enquanto não houver aceite');
  chk(/passagem_pendente_existente/.test(await erroDe(rpc(resp1, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp3 }))), 'só uma passagem pendente por vez');
  chk(/sem_permissao/.test(await erroDe(rpc(resp3, 'passagem_responder', { p_passagem: p1.id, p_aceitar: true }))) && /sem_permissao/.test(await erroDe(rpc(resp1, 'passagem_responder', { p_passagem: p1.id, p_aceitar: true }))), 'só quem recebe responde (nem o outro responsável, nem quem passou)');
  // a situação muda depois da foto
  await rpc(resp1, 'salvar_vitima', { p_operacao: opB.id, p_id: vit2.id, p_dados: JSON.stringify({ nome: 'Dona Maria Silva' }) });
  const ac = await rpc(resp2, 'passagem_responder', { p_passagem: p1.id, p_aceitar: true, p_nota: 'Recebido' });
  chk(ac.estado === 'aceita' && ac.respondida_em && ac.resposta_nota === 'Recebido', 'aceite: guarda o estado, a hora e a nota');
  const cmd = (await db.query(`select comando_user_id, comando_nome, comando_desde from public.operacoes where id = $1`, [opB.id])).rows[0];
  chk(cmd.comando_user_id === resp2 && cmd.comando_nome === 'Sgt Dois' && +cmd.comando_desde === +new Date(ac.respondida_em), 'no aceite o comando passa para quem recebeu, com a hora do aceite', cmd);
  chk((await q(resp1, `select resumo from public.passagens_comando where id = $1`, [p1.id]))[0].resumo.vitimas.map((x) => x.nome).includes('Dona Maria'), 'a foto guardada continua a de quando o comando foi passado (não muda com o que mudou depois)');
  chk(/passagem_nao_pendente/.test(await erroDe(rpc(resp2, 'passagem_responder', { p_passagem: p1.id, p_aceitar: false, p_nota: 'mudei de ideia' }))), 'passagem já respondida não se responde de novo');
  chk(/passagem_imutavel/.test(await erroDe(db.query(`update public.passagens_comando set resumo = '{}'::jsonb where id = $1`, [p1.id]))) && /passagem_imutavel/.test(await erroDe(db.query(`update public.passagens_comando set estado = 'recusada' where id = $1`, [p1.id])))
    && /passagem_imutavel/.test(await erroDe(db.query(`delete from public.passagens_comando where id = $1`, [p1.id]))), 'gatilho: foto, quem passou/recebeu e resposta não mudam nem se apagam');
  const diaC = (await db.query(`select titulo, nivel from public.diario where operacao_id = $1 and tipo = 'comando_assumido'`, [opB.id])).rows;
  chk(diaC.length === 1 && /Sgt Um passou o comando a Sgt Dois/.test(diaC[0].titulo) && diaC[0].nivel === 'critico', 'o aceite entra no diário como evento de destaque', diaC);

  console.log('  recusa e cancelamento');
  const p2 = await rpc(resp2, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp3 });
  chk(/passagem_recusa_sem_motivo/.test(await erroDe(rpc(resp3, 'passagem_responder', { p_passagem: p2.id, p_aceitar: false, p_nota: '' }))), 'recusar exige motivo');
  const rf = await rpc(resp3, 'passagem_responder', { p_passagem: p2.id, p_aceitar: false, p_nota: 'Estou de saída, passe a outro' });
  chk(rf.estado === 'recusada' && (await db.query(`select comando_nome from public.operacoes where id = $1`, [opB.id])).rows[0].comando_nome === 'Sgt Dois', 'recusada: o comando continua com quem já estava');
  const p3 = await rpc(resp2, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp3 });
  chk(/sem_permissao/.test(await erroDe(rpc(resp3, 'passagem_cancelar', { p_passagem: p3.id }))), 'quem recebe não cancela a passagem de outro');
  const cn = await rpc(resp2, 'passagem_cancelar', { p_passagem: p3.id });
  chk(cn.estado === 'cancelada' && /passagem_nao_pendente/.test(await erroDe(rpc(resp2, 'passagem_cancelar', { p_passagem: p3.id }))), 'quem passou cancela enquanto está pendente');

  console.log('  comandante ausente: assumir com motivo');
  const p4 = await rpc(resp2, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp3 });
  chk(/comando_ja_seu/.test(await erroDe(rpc(resp2, 'comando_assumir', { p_operacao: opB.id, p_motivo: 'já estou no comando' }))), 'quem já comanda não precisa assumir');
  chk(/comando_motivo_obrigatorio/.test(await erroDe(rpc(resp3, 'comando_assumir', { p_operacao: opB.id, p_motivo: 'curto' }))), 'assumir exige motivo (mín. 10 caracteres)');
  chk(/sem_permissao/.test(await erroDe(rpc(resp4, 'comando_assumir', { p_operacao: opB.id, p_motivo: 'não sou da operação, mas quero' }))), 'só responsável da operação assume');
  const as = await rpc(resp1, 'comando_assumir', { p_operacao: opB.id, p_motivo: 'Dr Dois sem rádio há 40 minutos; assumindo para manter a busca' });
  chk(as.tipo === 'assuncao' && as.estado === 'assumida' && as.de_nome === 'Sgt Dois' && as.para_nome === 'Sgt Um' && /sem rádio/.test(as.motivo) && as.resumo.operacao.codigo === 'OP BRIEFING', 'assumir: registra de quem, para quem, o motivo e a foto do briefing', as);
  chk((await db.query(`select estado from public.passagens_comando where id = $1`, [p4.id])).rows[0].estado === 'cancelada' && (await db.query(`select comando_nome from public.operacoes where id = $1`, [opB.id])).rows[0].comando_nome === 'Sgt Um', 'a passagem pendente é cancelada e o comando muda');
  const diaA = (await db.query(`select titulo, nivel, detalhe from public.diario where operacao_id = $1 and tipo = 'comando_assumido_sem_aceite'`, [opB.id])).rows;
  chk(diaA.length === 1 && diaA[0].nivel === 'critico' && /sem aceite/.test(diaA[0].titulo) && /Dr Dois sem rádio/.test(diaA[0].detalhe), 'assumir sem aceite fica no diário em destaque, com o motivo');
  const hist = (await q(resp1, `select tipo, estado from public.passagens_comando where operacao_id = $1 order by criada_em, id`, [opB.id]));
  chk(hist.map((h) => h.estado).join() === 'aceita,recusada,cancelada,cancelada,assumida', 'histórico completo das passagens', hist);
  chk((await q(uBeto, `select count(*)::int n from public.passagens_comando`))[0].n === 0 && (await q(resp4, `select count(*)::int n from public.decisoes_pendentes`))[0].n === 0 && (await q(resp4, `select count(*)::int n from public.briefing_operacao`))[0].n === 0, 'participante e responsável de fora não leem passagens, decisões nem briefing');
  chk(/permission denied/i.test(await erroDe(como(resp1, `update public.operacoes set comando_nome = 'forjado' where id = $1`, [opB.id]))), 'o comando não muda por escrita direta');

  console.log('  operação encerrada: somente leitura');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opB.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'passagem_iniciar', { p_operacao: opB.id, p_para: resp2 }))) && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_briefing', { p_operacao: opB.id, p_dados: '{"objetivo":"x"}' })))
    && /operacao_encerrada/.test(await erroDe(rpc(resp2, 'comando_assumir', { p_operacao: opB.id, p_motivo: 'depois de encerrar a operação' }))), 'encerrada: sem passagem, briefing nem assumir comando');
  chk((await rpc(resp1, 'briefing_operacao_dados', { p_operacao: opB.id })).operacao.status === 'encerrada', 'encerrada: o briefing continua legível');
  const pubB = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(['briefing_operacao', 'decisoes_pendentes', 'passagens_comando'].every((x) => pubB.includes(x)), 'briefing, decisões e passagens publicados no Realtime');
}

// ---------- Migração 038: "Fora da área" guardado, soma exata de 100%, origem de cada valor ----------
console.log('\nPOA: Fora da área e origem dos valores — migração 038');
{
  const opF = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP FORA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const vE = await rpc(resp1, 'salvar_vitima', { p_operacao: opF.id, p_id: null, p_dados: JSON.stringify({ nome: 'Eva' }) });
  const d = (m) => m / 111194.93;
  const circ = (nome, lat) => rpc(resp1, 'salvar_setor', { p_operacao: opF.id, p_id: null, p_dados: JSON.stringify({ nome, forma: 'circulo', centro_lat: lat, centro_lng: -49.2, raio_m: 200 }) });
  const sA = await circ('Alfa', -25.40), sB = await circ('Bravo', -25.40 + d(2000)), sC = await circ('Charlie', -25.40 + d(4000));
  const it = (s, poa, extra) => Object.assign({ setor_id: s.id, poa, justificativa: '' }, extra || {});
  const dados = (itens, extra) => JSON.stringify(Object.assign({ justificativa: 'Seguiu a trilha do rio ao norte', setores: itens }, extra || {}));
  const salvar = (itens, extra, uid) => rpc(uid || resp1, 'cenario_salvar_rascunho', { p_vitima: vE.id, p_dados: dados(itens, extra) });

  console.log('  soma exata de 100% com "Fora da área"');
  const r0 = await salvar([it(sA, 0.5), it(sB, 0.3)], { __sem_fora: true });
  chk(r0.cenario.poa_fora === null, 'rascunho sem "Fora da área": o campo fica nulo (não é completado pelo servidor)', r0.cenario.poa_fora);
  chk(/cenario_fora_obrigatorio/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: r0.cenario.id }))), 'publicar sem informar "Fora da área": recusado no servidor');
  const r1 = await salvar([it(sA, 0.5), it(sB, 0.2)], { poa_fora: 0.2 });
  chk(Number(r1.cenario.poa_fora) === 0.2, 'o servidor guarda "Fora da área" (0,2)');
  chk(/cenario_soma_diferente_de_100/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: r1.cenario.id }))), '50 + 20 + 20 = 90%: publicar recusado (soma diferente de 100%)');
  chk(/cenario_poa_acima_de_100/.test(await erroDe(salvar([it(sA, 0.5), it(sB, 0.4)], { poa_fora: 0.2 }))), 'setores + fora acima de 100%: nem rascunho');
  chk(/dados_invalidos/.test(await erroDe(salvar([it(sA, 0.5)], { poa_fora: 1.5 }))) && /dados_invalidos/.test(await erroDe(salvar([it(sA, 0.5)], { poa_fora: -0.1 }))), '"Fora da área" fora de 0 a 1: recusado');
  const r2 = await salvar([it(sA, 0.5), it(sB, 0.3)], { poa_fora: 0.2 });
  chk(/sem_permissao/.test(await erroDe(salvar([it(sA, 0.5)], { poa_fora: 0.5 }, resp2))), 'outro responsável não grava');
  const ap = await rpc(resp1, 'cenario_aprovar', { p_cenario: r2.cenario.id });
  chk(ap.cenario.estado === 'aprovada' && Number(ap.cenario.poa_fora) === 0.2, '50 + 30 + 20 = 100%: publicada, com "Fora da área" guardado');
  const diario = (await db.query(`select detalhe from public.diario where operacao_id = $1 and tipo = 'cenario_aprovado'`, [opF.id])).rows;
  chk(diario.length === 1 && /fora dos setores: 20%/.test(diario[0].detalhe), 'o diário usa o "fora" guardado (20%)', diario);
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenarios set poa_fora = 0.1 where id = $1`, [ap.cenario.id]))), 'versão publicada: "Fora da área" não muda');

  console.log('  tolerância só do arredondamento de uma casa');
  const t1 = await salvar([it(sA, 0.3333), it(sB, 0.3333)], { poa_fora: 0.3334 });
  const apT = await rpc(resp1, 'cenario_aprovar', { p_cenario: t1.cenario.id });
  chk(apT.cenario.numero === 2, '33,33 + 33,33 + 33,34 = 100%: publica (versão 2)');
  const t2 = await salvar([it(sA, 0.333), it(sB, 0.333)], { poa_fora: 0.333 });
  chk(/cenario_soma_diferente_de_100/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: t2.cenario.id }))), '33,3 × 3 = 99,9%: recusado (a tolerância não cobre 0,1 ponto)');

  console.log('  origem de cada valor');
  chk(/dados_invalidos/.test(await erroDe(salvar([it(sA, 0.5, { origem: 'chute' })], { poa_fora: 0.5 }))) && /dados_invalidos/.test(await erroDe(salvar([it(sA, 0.5)], { poa_fora: 0.5, poa_fora_origem: 'x' }))), 'origem desconhecida: recusada');
  chk(/dados_invalidos/.test(await erroDe(salvar([it(sA, 0.5, { origem: 'calculo' })], { poa_fora: 0.5 }))), 'o cliente não pode declarar origem "calculo" (só o cálculo pós-busca)');
  const o1 = await salvar([it(sA, 0.6, { origem: 'ia' }), it(sB, 0.1), it(sC, 0.1, { origem: 'ia' })], { poa_fora: 0.2, poa_fora_origem: 'ia', ia_modelo: 'modelo-x' });
  const itens = (await db.query(`select setor_nome, origem, ia_revisado_por_nome from public.busca_cenario_setores where cenario_id = $1 order by setor_nome`, [o1.cenario.id])).rows;
  chk(itens.find((x) => x.setor_nome === 'Alfa').origem === 'ia' && itens.find((x) => x.setor_nome === 'Alfa').ia_revisado_por_nome === 'Sgt Um' && itens.find((x) => x.setor_nome === 'Bravo').origem === 'manual' && itens.find((x) => x.setor_nome === 'Bravo').ia_revisado_por_nome === null,
    'valor de IA guarda quem o revisou; valor manual não', itens);
  await rpc(resp1, 'cenario_aprovar', { p_cenario: o1.cenario.id });
  const dIa = (await db.query(`select detalhe from public.diario where operacao_id = $1 and tipo = 'cenario_aprovado' order by id desc limit 1`, [opF.id])).rows[0].detalhe;
  chk(/sugeridos por IA \(modelo-x\) e revisados por Sgt Um/.test(dIa), 'o diário registra "sugerido por IA, revisado por <nome>"', dIa);

  console.log('  a ordem das versões e a proteção');
  const vigente = (await db.query(`select max(numero) n from public.busca_cenarios where vitima_id = $1 and estado = 'aprovada'`, [vE.id])).rows[0].n;
  chk(vigente === 3, 'três versões publicadas (1, 2, 3)', vigente);
  const rr = await salvar([it(sA, 0.4)], { poa_fora: 0.6 });
  chk(/dados_invalidos/.test(await erroDe(db.query(`update public.busca_cenarios set numero = 9 where id = $1`, [rr.cenario.id]))), 'o número da versão não muda por fora da função de publicação');
  chk(rr.cenario.base_numero === 3, 'o rascunho guarda a versão vigente de que partiu (3)', rr.cenario.base_numero);
  const aprFim = await rpc(resp1, 'cenario_aprovar', { p_cenario: rr.cenario.id });
  chk(aprFim.cenario.numero === 4, 'publicar o rascunho mantém a numeração em ordem (4)');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opF.id });
  chk(/operacao_encerrada/.test(await erroDe(salvar([it(sA, 0.4)], { poa_fora: 0.6 }))), 'encerrada: sem novo rascunho');
}

// ---------- Migração 039: missão de busca (POD por missão) e cálculo pós-busca por versão ----------
console.log('\nMissão de busca e cálculo pós-busca — migração 039');
{
  const opM = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP MISSAO BUSCA', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const outraOp = await rpc(resp1, 'criar_operacao', { p_codigo: 'OUTRA OP', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const vit = (n) => rpc(resp1, 'salvar_vitima', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ nome: n }) });
  const vEva = await vit('Eva'), vFred = await vit('Fred'), vGil = await vit('Gil');
  const d = (m) => m / 111194.93;
  const circ = (op, nome, lat) => rpc(resp1, 'salvar_setor', { p_operacao: op, p_id: null, p_dados: JSON.stringify({ nome, forma: 'circulo', centro_lat: lat, centro_lng: -49.2, raio_m: 200 }) });
  const sA = await circ(opM.id, 'Alfa', -25.40), sB = await circ(opM.id, 'Bravo', -25.40 + d(2000)), sC = await circ(opM.id, 'Charlie', -25.40 + d(4000));
  const sOutro = await circ(outraOp.id, 'Outro', -25.40);
  const gM = await rpc(resp1, 'salvar_grupo', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ nome: 'Equipe A' }) });
  const publicar = async (vitima, itens, fora) => {
    const r = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vitima.id, p_dados: JSON.stringify({ justificativa: 'Seguiu a trilha do rio ao norte', poa_fora: fora, setores: itens.map(([s, poa]) => ({ setor_id: s.id, poa, justificativa: '' })) }) });
    return (await rpc(resp1, 'cenario_aprovar', { p_cenario: r.cenario.id })).cenario;
  };
  const eva1 = await publicar(vEva, [[sA, 0.5], [sB, 0.3]], 0.2);
  await publicar(vFred, [[sA, 0.2], [sB, 0.2]], 0.6);
  await publicar(vGil, [[sA, 1]], 0);
  const versoes = async (vitima) => (await db.query(`select numero, estado, origem_poa, poa_fora, base_numero, missao_id from public.busca_cenarios where vitima_id = $1 order by numero`, [vitima.id])).rows;
  const poas = async (cen) => Object.fromEntries((await db.query(`select setor_nome, poa, origem from public.busca_cenario_setores where cenario_id = $1`, [cen]) ).rows.map((r) => [r.setor_nome, Number(r.poa)]));
  const criar = (extra, uid) => rpc(uid || resp1, 'busca_missao_criar', { p_operacao: opM.id, p_dados: JSON.stringify(Object.assign({ setor_id: sA.id, vitima_id: vEva.id, grupo_id: gM.id, equipe: 'Equipe A', metodo: 'A pé, em linha', area_fracao: 1 }, extra || {})) });

  console.log('  criar a missão');
  chk(/busca_missao_equipe_obrigatoria/.test(await erroDe(criar({ grupo_id: null, equipe: '' }))), 'sem equipe: recusado');
  chk(/busca_missao_metodo_obrigatorio/.test(await erroDe(criar({ metodo: '' }))), 'sem método: recusado');
  chk(/busca_pod_sem_base/.test(await erroDe(criar({ pod: 0.6 }))), 'POD informada sem dizer em que se baseia: recusado');
  chk(/dados_invalidos/.test(await erroDe(criar({ pod: 1.2, pod_base: 'varredura em linha' }))) && /busca_cobertura_invalida/.test(await erroDe(criar({ area_fracao: 0 }))) && /busca_cobertura_invalida/.test(await erroDe(criar({ area_fracao: 1.5 }))), 'POD fora de 0 a 1 e área fora de 0 a 100%: recusados');
  chk(/sem_permissao/.test(await erroDe(criar({}, resp2))), 'outro responsável não cria missão');
  chk(/setor_nao_encontrado/.test(await erroDe(criar({ setor_id: sOutro.id }))), 'setor de outra operação: recusado');
  const m1r = await criar({ pod: 0.6, pod_base: 'Varredura em linha, 5 m entre buscadores', chave_cliente: 'k1' });
  const m1 = m1r.missao;
  chk(m1.estado === 'planejada' && Number(m1.pod_planejada) === 0.6 && m1.setor_nome === 'Alfa' && m1.calculo_estado === 'nao_aplicavel' && m1r.repetida === false, 'missão planejada com equipe, método, área e POD estimada');
  chk((await criar({ pod: 0.6, pod_base: 'Varredura em linha, 5 m entre buscadores', chave_cliente: 'k1' })).repetida === true, 'reenviar a mesma missão (mesma chave) não duplica');
  chk(/busca_chave_reutilizada/.test(await erroDe(criar({ pod: 0.7, pod_base: 'Varredura em linha, 5 m entre buscadores', chave_cliente: 'k1' }))), 'mesma chave com outro conteúdo: recusada');
  const m2 = (await criar({ setor_id: sB.id })).missao;
  chk(m2.pod_planejada === null, '"POD não estimada" fica nula, nunca zero', m2.pod_planejada);
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'busca_missao_criada'`, [opM.id])).rows[0].n === 2, 'a criação entra no diário');
  chk(/permission denied/.test(await erroDe(como(resp1, `insert into public.busca_missoes (operacao_id, setor_nome, equipe, metodo, criada_por_nome) values ($1, 'X', 'Y', 'Z', 'W')`, [opM.id]))), 'escrita direta na tabela é recusada');
  chk((await como(resp2, `select id from public.busca_missoes`)).rows.length === 0, 'outro responsável (sem acesso à operação) não lê as missões');

  console.log('  resultado negativo: r = p × (1 − q), Z = Σr, p\' = r/Z');
  chk(/busca_missao_resultado_invalido/.test(await erroDe(rpc(resp1, 'busca_missao_resultado', { p_missao: m1.id, p_dados: JSON.stringify({ resultado: 'talvez' }) }))), 'resultado inválido: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'busca_missao_resultado', { p_missao: m1.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) }))), 'outro responsável não registra o resultado');
  const r1 = await rpc(resp1, 'busca_missao_resultado', { p_missao: m1.id, p_dados: JSON.stringify({ resultado: 'nao_localizado', observacao: 'Mata fechada' }) });
  chk(r1.missao.estado === 'concluida' && r1.missao.calculo_estado === 'aplicado' && Number(r1.missao.cobertura_real_fracao) === 1, 'negativa: concluída, cobertura = área atribuída, cálculo aplicado');
  const vEvaDepois = await versoes(vEva);
  chk(vEvaDepois.length === 2 && vEvaDepois[1].origem_poa === 'calculo_pos_busca' && vEvaDepois[1].estado === 'aprovada' && vEvaDepois[1].base_numero === 1 && vEvaDepois[1].missao_id === m1.id, 'gerou a versão 2 aprovada (origem: cálculo pós-busca), a partir da 1');
  const p2 = await poas((await db.query(`select id from public.busca_cenarios where vitima_id = $1 and numero = 2`, [vEva.id])).rows[0].id);
  const esperado = { Alfa: 0.2 / 0.7, Bravo: 0.3 / 0.7 };
  chk(Math.abs(p2.Alfa - esperado.Alfa) < 1e-6 && Math.abs(p2.Bravo - esperado.Bravo) < 1e-6, 'Alfa 28,57% e Bravo 42,86%: 0,5×0,4÷0,7 e 0,3÷0,7', p2);
  chk(Math.abs(Number(vEvaDepois[1].poa_fora) - 0.2 / 0.7) < 1e-6 && Math.abs(p2.Alfa + p2.Bravo + Number(vEvaDepois[1].poa_fora) - 1) < 1e-9, '"Fora da área" 28,57% e a soma fecha em exatamente 100%');
  const eva1Itens = await poas(eva1.id);
  chk(eva1Itens.Alfa === 0.5 && eva1Itens.Bravo === 0.3 && (await versoes(vEva))[0].estado === 'aprovada' && Number((await versoes(vEva))[0].poa_fora) === 0.2, 'a versão 1 continua intacta');
  const ef = (await db.query(`select poa_setor_antes, poa_setor_depois, q, pos, z from public.busca_missao_efeitos where missao_id = $1`, [m1.id])).rows;
  chk(ef.length === 1 && Number(ef[0].pos) === 0.3 && Number(ef[0].q) === 0.6 && Math.abs(Number(ef[0].z) - 0.7) < 1e-6, 'POS da missão = POA do setor × POD = 50% × 60% = 30% ("chance de localizar nesta busca")', ef);
  chk((await db.query(`select count(*)::int n from public.busca_cenario_setores where cenario_id = (select id from public.busca_cenarios where vitima_id = $1 and numero = 2) and origem = 'calculo'`, [vEva.id])).rows[0].n === 2, 'os valores da versão calculada têm origem "calculo"');
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'cenario_pos_busca'`, [opM.id])).rows[0].n === 1, 'a atualização entra no diário');
  chk(/busca_missao_nao_planejada/.test(await erroDe(rpc(resp1, 'busca_missao_resultado', { p_missao: m1.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) }))), 'o resultado entra uma vez só');
  chk(/busca_missao_imutavel/.test(await erroDe(db.query(`update public.busca_missoes set equipe = 'Outra' where id = $1`, [m1.id]))) && /busca_missao_imutavel/.test(await erroDe(db.query(`delete from public.busca_missoes where id = $1`, [m1.id]))), 'missão concluída não muda nem some');
  chk(/busca_missao_imutavel/.test(await erroDe(db.query(`update public.busca_missao_efeitos set pos = 0`))), 'o efeito calculado não muda');

  console.log('  POD desconhecido: pendência, sem recalcular');
  const antes = (await versoes(vEva)).length;
  const r2 = await rpc(resp1, 'busca_missao_resultado', { p_missao: m2.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) });
  chk(r2.missao.calculo_estado === 'pendente_pod' && r2.missao.pod_final === null && (await versoes(vEva)).length === antes, 'POD não estimada: não recalcula e fica "pendente de POD" (não vira zero)');
  chk(/busca_pod_sem_base/.test(await erroDe(rpc(resp1, 'busca_missao_definir_pod', { p_missao: m2.id, p_pod: 0.5, p_base: '' }))) && /dados_invalidos/.test(await erroDe(rpc(resp1, 'busca_missao_definir_pod', { p_missao: m2.id, p_pod: 2, p_base: 'Estimativa da equipe' }))), 'informar o POD exige a base e valor entre 0 e 1');
  chk(/busca_missao_pod_nao_pendente/.test(await erroDe(rpc(resp1, 'busca_missao_definir_pod', { p_missao: m1.id, p_pod: 0.5, p_base: 'Estimativa da equipe' }))), 'missão sem pendência não aceita POD novo');
  const dp = await rpc(resp1, 'busca_missao_definir_pod', { p_missao: m2.id, p_pod: 0.5, p_base: 'Estimativa da equipe', p_origem: 'ia' });
  chk(dp.missao.calculo_estado === 'aplicado' && dp.missao.pod_final_origem === 'ia' && dp.missao.pod_final_revisor === 'Sgt Um', 'POD informado depois: recalcula; origem "ia" guarda quem revisou');
  const v3 = (await versoes(vEva))[2];
  const p3 = await poas((await db.query(`select id from public.busca_cenarios where vitima_id = $1 and numero = 3`, [vEva.id])).rows[0].id);
  const rA = (0.2 / 0.7), rB = (0.3 / 0.7) * 0.5, rF = 0.2 / 0.7, Z = rA + rB + rF;
  chk(v3 && v3.base_numero === 2 && Math.abs(p3.Alfa - rA / Z) < 1e-6 && Math.abs(p3.Bravo - rB / Z) < 1e-6 && Math.abs(Number(v3.poa_fora) - rF / Z) < 1e-6, 'versão 3 parte da versão vigente (2): as missões se aplicam em sequência, sem somar PODs', p3);
  chk(/busca_missao_pod_nao_pendente/.test(await erroDe(rpc(resp1, 'busca_missao_definir_pod', { p_missao: m2.id, p_pod: 0.9, p_base: 'Outra estimativa' }))), 'o POD informado depois não se troca');

  console.log('  casos que não recalculam');
  const nVer = (await versoes(vEva)).length;
  const mC = (await criar({ setor_id: sC.id, pod: 0.8, pod_base: 'Estimativa da equipe' })).missao;
  const rC = await rpc(resp1, 'busca_missao_resultado', { p_missao: mC.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) });
  chk(rC.missao.calculo_estado === 'nao_aplicavel' && (await versoes(vEva)).length === nVer, 'setor que não está no cenário (POA zero): nada a atualizar');
  const mL = (await criar({ pod: 0.5, pod_base: 'Estimativa da equipe' })).missao;
  const rL = await rpc(resp1, 'busca_missao_resultado', { p_missao: mL.id, p_dados: JSON.stringify({ resultado: 'localizado' }) });
  chk(rL.missao.calculo_estado === 'nao_aplicavel' && (await versoes(vEva)).length === nVer, 'localizado: não recalcula o POA');
  const mN = (await criar({ pod: 0.5, pod_base: 'Estimativa da equipe' })).missao;
  const rN = await rpc(resp1, 'busca_missao_resultado', { p_missao: mN.id, p_dados: JSON.stringify({ resultado: 'nao_concluido' }) });
  chk(rN.missao.calculo_estado === 'nao_aplicavel' && rN.missao.cobertura_real_fracao === null && (await versoes(vEva)).length === nVer, 'não concluído sem cobertura informada: não recalcula');
  const mN2 = (await criar({ pod: 0.5, pod_base: 'Estimativa da equipe' })).missao;
  const rN2 = await rpc(resp1, 'busca_missao_resultado', { p_missao: mN2.id, p_dados: JSON.stringify({ resultado: 'nao_concluido', cobertura: 0.4 }) });
  chk(rN2.missao.calculo_estado === 'aplicado' && Number(rN2.efeitos[0].q) === 0.2, 'não concluído com cobertura real (40%): recalcula com q = POD × cobertura = 20%', rN2.efeitos);
  chk(/busca_cobertura_invalida/.test(await erroDe(rpc(resp1, 'busca_missao_resultado', { p_missao: (await criar({})).missao.id, p_dados: JSON.stringify({ resultado: 'nao_localizado', cobertura: 1.5 }) }))), 'cobertura real fora de 0 a 100%: recusada');

  console.log('  várias vítimas e inconsistência');
  const mT = (await criar({ setor_id: sB.id, vitima_id: null, pod: 0.5, pod_base: 'Estimativa da equipe' })).missao;
  const rT = await rpc(resp1, 'busca_missao_resultado', { p_missao: mT.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) });
  chk(rT.efeitos.length === 2 && rT.efeitos.every((e) => e.vitima_id !== vGil.id), 'missão para todas as vítimas atualiza cada uma que tem o setor no cenário (Gil não tem Bravo: intacto)');
  chk((await versoes(vGil)).length === 1, 'a vítima sem o setor não ganha versão');
  const mZ = (await criar({ vitima_id: vGil.id, pod: 1, pod_base: 'Cobertura total confirmada' })).missao;
  const rZ = await rpc(resp1, 'busca_missao_resultado', { p_missao: mZ.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) });
  chk(rZ.missao.estado === 'concluida' && rZ.missao.calculo_estado === 'inconsistente' && /Z = Σ r = 0/.test(rZ.missao.calculo_detalhe), 'Z = 0 (tudo no setor e POD 100%): resultado registrado, cálculo INCONSISTENTE com o motivo');
  chk((await versoes(vGil)).length === 1 && Number((await versoes(vGil))[0].poa_fora) === 0, 'na inconsistência a versão anterior não é alterada');

  console.log('  rascunho em aberto e ordem das versões');
  const rascEva = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vEva.id, p_dados: JSON.stringify({ justificativa: 'Revisão do comando após as buscas', poa_fora: 0.5, setores: [{ setor_id: sA.id, poa: 0.3 }, { setor_id: sB.id, poa: 0.2 }] }) });
  const baseRasc = rascEva.cenario.base_numero;
  const mR = (await criar({ pod: 0.3, pod_base: 'Estimativa da equipe' })).missao;
  await rpc(resp1, 'busca_missao_resultado', { p_missao: mR.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) });
  chk(/cenario_base_desatualizada/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: rascEva.cenario.id }))), 'rascunho de antes de uma busca negativa: publicar é recusado (a vigente mudou)');
  const rasc2 = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vEva.id, p_dados: JSON.stringify({ justificativa: 'Revisão do comando após as buscas', poa_fora: 0.5, setores: [{ setor_id: sA.id, poa: 0.3 }, { setor_id: sB.id, poa: 0.2 }] }) });
  const maxAprov = (await db.query(`select max(numero) n from public.busca_cenarios where vitima_id = $1 and estado = 'aprovada'`, [vEva.id])).rows[0].n;
  chk(rasc2.cenario.base_numero === maxAprov && baseRasc < maxAprov, 'salvar o rascunho de novo atualiza a base para a versão vigente', [baseRasc, maxAprov]);
  const apFinal = await rpc(resp1, 'cenario_aprovar', { p_cenario: rasc2.cenario.id });
  chk(apFinal.cenario.numero === maxAprov + 1, 'o rascunho publicado fica depois da versão calculada (numeração em ordem)', apFinal.cenario.numero);

  console.log('  cancelar, encerrada e Realtime');
  const mK = (await criar({})).missao;
  chk(/busca_missao_cancelamento_sem_motivo/.test(await erroDe(rpc(resp1, 'busca_missao_cancelar', { p_missao: mK.id, p_motivo: '' }))), 'cancelar exige o motivo');
  const kc = await rpc(resp1, 'busca_missao_cancelar', { p_missao: mK.id, p_motivo: 'Equipe remanejada' });
  chk(kc.missao.estado === 'cancelada' && /busca_missao_nao_planejada/.test(await erroDe(rpc(resp1, 'busca_missao_resultado', { p_missao: mK.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) }))), 'cancelada fica no histórico e não recebe resultado');
  chk(/busca_missao_nao_planejada/.test(await erroDe(rpc(resp1, 'busca_missao_cancelar', { p_missao: m1.id, p_motivo: 'Tarde demais' }))), 'missão concluída não se cancela');
  const mE = (await criar({})).missao;
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opM.id });
  chk(/operacao_encerrada/.test(await erroDe(criar({}))) && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'busca_missao_resultado', { p_missao: mE.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) }))) && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'busca_missao_cancelar', { p_missao: mE.id, p_motivo: 'Encerrada a operação' }))), 'encerrada: sem criar, concluir nem cancelar missão');
  const pubM = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(['busca_missoes', 'busca_missao_efeitos'].every((x) => pubM.includes(x)), 'missões e efeitos publicados no Realtime');
}

console.log('Proveniência, incerteza, binômio, drone e água (migração 042)');
{
  const opR = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 042', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const uR = await usuario(null, true), uFora = await usuario(null, true);
  const pR = await rpc(uR, 'ingressar', { p_token: opR.token_civil, p_nome: 'Relatora', p_tipo: 'civil', p_cpf: null, p_telefone: tel });
  const rel = await rpc(uR, 'participante_enviar_mensagem', { p_participante: pR.participante_id, p_categoria: 'OBJETO', p_texto: 'mochila azul', p_lat: -22.9, p_lng: -43.2, p_precisao: 8, p_posicao_em: new Date(Date.now() - 600e3).toISOString() });

  console.log('  revisão de relatos');
  chk(/justificativa_obrigatoria/.test(await erroDe(rpc(resp1, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'confirmado', p_nota: '' }))), 'confirmar sem dizer como foi verificado: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'em_analise', p_nota: '' }))), 'responsável de fora da operação não revisa');
  chk(/sem_permissao/.test(await erroDe(rpc(uR, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'em_analise', p_nota: '' }))), 'participante não revisa o próprio relato');
  chk(/data_invalida/.test(await erroDe(rpc(resp1, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'em_analise', p_nota: '', p_fato_em: new Date(Date.now() + 3600e3).toISOString() }))), 'momento do fato no futuro: recusado');
  const v1 = await rpc(resp1, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'em_analise', p_nota: '', p_fato_em: new Date(Date.now() - 3 * 3600e3).toISOString(), p_fato_origem: 'estimado' });
  const v2 = await rpc(resp1, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'confirmado', p_nota: 'Equipe Alfa foi ao local e recolheu a mochila' });
  chk(v1.versao === 1 && v1.fato_origem === 'estimado' && v2.versao === 2 && v2.estado === 'confirmado', 'cada revisão é uma versão nova, com a origem da hora do fato', [v1.versao, v1.fato_origem, v2.versao]);
  chk((await db.query(`select count(*)::int n from public.relato_revisoes where mensagem_id = $1`, [rel.id])).rows[0].n === 2, 'as versões anteriores continuam guardadas');
  const dRel = (await db.query(`select titulo, detalhe from public.diario where operacao_id = $1 and tipo = 'relato_revisado' order by registrado_em`, [opR.id])).rows;
  chk(dRel.length === 2 && /confirmado/.test(dRel[1].titulo) && /Equipe Alfa/.test(dRel[1].detalhe), 'revisão registrada no diário', dRel);
  chk((await como(uR, `select count(*)::int n from public.relato_revisoes`)).rows[0].n === 0, 'participante não lê a revisão interna');
  chk((await como(uR, `select count(*)::int n from public.mensagens where id = $1`, [rel.id])).rows[0].n === 1, 'participante continua lendo a própria mensagem');
  chk((await como(resp1, `select count(*)::int n from public.relato_revisoes where mensagem_id = $1`, [rel.id])).rows[0].n === 2, 'responsável da operação lê as revisões');
  chk(/permission denied|row-level/.test(await erroDe(como(resp1, `insert into public.relato_revisoes (operacao_id, mensagem_id, versao, estado, revisado_por_nome) values ($1, $2, 9, 'confirmado', 'x')`, [opR.id, rel.id]))), 'revisão só pela função');
  const saida = await rpc(resp1, 'enviar_mensagem', { p_participante: pR.participante_id, p_tipo: 'PERSONALIZADA', p_texto: 'ok' }).catch(() => null);
  if (saida && saida.id) chk(/relato_nao_encontrado/.test(await erroDe(rpc(resp1, 'revisar_relato', { p_mensagem: saida.id, p_estado: 'em_analise', p_nota: '' }))), 'mensagem enviada pelo painel não é relato');

  console.log('  idade estimada da vítima');
  const vt = await rpc(resp1, 'salvar_vitima', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ nome: 'Pessoa', idade: 70, idade_qualidade: 'estimada' }) });
  chk(vt.idade === 70 && vt.idade_qualidade === 'estimada', 'idade marcada como estimada', vt);
  const vt2 = await rpc(resp1, 'salvar_vitima', { p_operacao: opR.id, p_id: vt.id, p_dados: JSON.stringify({ idade: null }) });
  chk(vt2.idade === null && vt2.idade_qualidade === null, 'sem idade: "não informada" (nada de zero nem de qualidade)', vt2);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_vitima', { p_operacao: opR.id, p_id: vt.id, p_dados: JSON.stringify({ idade: 30, idade_qualidade: 'chutada' }) }))), 'qualidade fora da lista: recusada');

  console.log('  binômio');
  const setorR = await rpc(resp1, 'salvar_setor', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ nome: 'S1', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 300 }) });
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_binomio_sessao', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ cao_nome: '' }) }))), 'sessão sem o nome do cão: recusada');
  const ses = await rpc(resp1, 'salvar_binomio_sessao', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ cao_nome: 'Thor', setor_id: setorR.id, condutor_participante_id: pR.participante_id, artigo_odor: 'camiseta', artigo_origem: 'quarto da pessoa', artigo_manipulacao: 'lacrada pela família', condicoes: 'vento fraco de leste' }) });
  chk(ses.estado === 'planejada' && ses.cao_gps === 'sem_dispositivo' && ses.setor_id === setorR.id, 'sessão criada ligada ao setor, GPS do cão sem dispositivo', ses);
  chk(/sessao_nao_iniciada/.test(await erroDe(rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'indicacao' }) }))), 'indicação só com a sessão iniciada');
  chk(/transicao_invalida/.test(await erroDe(rpc(resp1, 'binomio_controle', { p_sessao: ses.id, p_acao: 'pausar' }))), 'não pausa o que não começou');
  const s1 = await rpc(resp1, 'binomio_controle', { p_sessao: ses.id, p_acao: 'iniciar' });
  const s2 = await rpc(resp1, 'binomio_controle', { p_sessao: ses.id, p_acao: 'pausar' });
  const s3 = await rpc(resp1, 'binomio_controle', { p_sessao: ses.id, p_acao: 'retomar' });
  chk(s1.estado === 'em_andamento' && s1.iniciada_em && s2.estado === 'pausada' && s3.estado === 'em_andamento' && s3.pausas.length === 1 && s3.pausas[0].de && s3.pausas[0].ate, 'iniciar, pausar e retomar com a pausa guardada (início e fim)', s3.pausas);
  const i1 = await rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'indicacao', lat: -22.901, lng: -43.201, descricao: 'mudança de comportamento na trilha' }) });
  const i2 = await rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'indicacao' }) });
  chk(i1.codigo === 'I1' && i1.estado === 'em_analise' && i2.codigo === 'I2', 'indicações numeradas e sempre "em análise"', [i1.codigo, i1.estado, i2.codigo]);
  chk(/indicacao_obrigatoria/.test(await erroDe(rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'confirmacao', metodo: 'equipe' }) }))), 'confirmação precisa apontar a indicação');
  chk(/metodo_obrigatorio/.test(await erroDe(rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'confirmacao', relacionado_a: i1.id }) }))), 'confirmação precisa do método independente');
  const c1 = await rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'confirmacao', relacionado_a: i1.id, metodo: 'busca visual' }) });
  chk(c1.codigo === 'C1' && c1.estado === 'pendente' && c1.lat === -22.901, 'confirmação C1 pendente, no local da indicação', c1);
  chk(/justificativa_obrigatoria/.test(await erroDe(rpc(resp1, 'revisar_binomio_evento', { p_evento: c1.id, p_estado: 'confirmada', p_nota: '' }))), 'confirmar exige justificativa');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'revisar_binomio_evento', { p_evento: i1.id, p_estado: 'pendente', p_nota: '' }))), 'indicação não fica "pendente" (isso é da confirmação)');
  const rc = await rpc(resp1, 'revisar_binomio_evento', { p_evento: c1.id, p_estado: 'descartada', p_nota: 'nada encontrado no ponto' });
  chk(rc.estado === 'descartada' && rc.revisado_por_nome === 'Sgt Um', 'confirmação descartada com justificativa');
  const fim = await rpc(resp1, 'binomio_controle', { p_sessao: ses.id, p_acao: 'finalizar' });
  chk(fim.estado === 'finalizada' && fim.finalizada_em, 'sessão finalizada');
  chk(/sessao_nao_iniciada/.test(await erroDe(rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'indicacao' }) }))), 'sessão finalizada não recebe indicação nova');
  const c2 = await rpc(resp1, 'registrar_binomio_evento', { p_sessao: ses.id, p_dados: JSON.stringify({ tipo: 'confirmacao', relacionado_a: i2.id, metodo: 'drone' }) });
  chk(c2.codigo === 'C2', 'confirmação continua possível depois do fim da sessão');
  const tiposDiario = (await db.query(`select tipo from public.diario where operacao_id = $1 and tipo like 'binomio%'`, [opR.id])).rows.map((r) => r.tipo);
  chk(['binomio_sessao', 'binomio_iniciar', 'binomio_pausar', 'binomio_retomar', 'binomio_indicacao', 'binomio_confirmacao', 'binomio_revisao', 'binomio_finalizar'].every((t) => tiposDiario.includes(t)), 'sessão e eventos no diário', tiposDiario);
  chk((await como(uR, `select count(*)::int n from public.binomio_eventos`)).rows[0].n === 0 && (await como(resp2, `select count(*)::int n from public.binomio_sessoes`)).rows[0].n === 0, 'binômio só para os responsáveis da operação');

  console.log('  drone e água');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_observacao_campo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ modalidade: 'drone', tipo: 'indicacao_aquatica', titulo: 'x' }) }))), 'tipo e modalidade precisam combinar');
  const plano = await rpc(resp1, 'salvar_observacao_campo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ modalidade: 'drone', tipo: 'plano_voo', titulo: 'Voo S1', fonte: 'piloto Sgt Dois', geometria: { tipo: 'linha', pts: [[-22.9, -43.2], [-22.91, -43.21]] }, dados: { altitude_m: 60 } }) });
  chk(plano.estado === 'planejado' && plano.geometria.tipo === 'linha', 'plano de voo começa "planejado" (plano não prova voo)', plano.estado);
  const foco = await rpc(resp1, 'salvar_observacao_campo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ modalidade: 'drone', tipo: 'foco_termico', titulo: 'Foco 1', geometria: { tipo: 'ponto', pts: [[-22.905, -43.205]] } }) });
  chk(foco.estado === 'a_verificar', 'foco térmico começa "a verificar" (térmico não é vítima)');
  const agua = await rpc(resp1, 'salvar_observacao_campo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ modalidade: 'aquatica', tipo: 'indicacao_aquatica', titulo: 'Margem esquerda', dados: { corrente: 'desconhecida', vento: 'informar fonte', area_origem: 'curva do rio' } }) });
  chk(agua.estado === 'a_verificar' && agua.dados.corrente === 'desconhecida', 'indicação aquática com corrente desconhecida aceita');
  chk(/area_invalida/.test(await erroDe(rpc(resp1, 'salvar_observacao_campo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ modalidade: 'drone', tipo: 'area_observada', titulo: 'Área', geometria: { tipo: 'area', pts: [[-22.9, -43.2], [-22.91, -43.2]] } }) }))), 'área com menos de 3 pontos: recusada');
  chk(/justificativa_obrigatoria/.test(await erroDe(rpc(resp1, 'revisar_observacao_campo', { p_id: foco.id, p_estado: 'verificado', p_nota: '' }))), 'verificar foco exige justificativa');
  const fv = await rpc(resp1, 'revisar_observacao_campo', { p_id: foco.id, p_estado: 'descartado', p_nota: 'era um animal' });
  chk(fv.estado === 'descartado' && fv.nota === 'era um animal', 'foco descartado com justificativa');
  chk((await como(uR, `select count(*)::int n from public.observacoes_campo`)).rows[0].n === 0, 'observações só para os responsáveis');

  console.log('  encerrada e Realtime');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opR.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'revisar_relato', { p_mensagem: rel.id, p_estado: 'em_analise', p_nota: '' })))
    && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_observacao_campo', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ modalidade: 'drone', tipo: 'plano_voo', titulo: 'x' }) })))
    && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_binomio_sessao', { p_operacao: opR.id, p_id: null, p_dados: JSON.stringify({ cao_nome: 'Rex' }) }))), 'encerrada: somente leitura');
  const pub42 = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(['relato_revisoes', 'binomio_sessoes', 'binomio_eventos', 'observacoes_campo'].every((x) => pub42.includes(x)), 'tabelas novas no Realtime');
  const exc42 = await rpc(resp1, 'excluir_operacao', { p_operacao: opR.id });
  chk(exc42.operacao === 'OP 042' && (await db.query(`select (select count(*) from public.relato_revisoes where operacao_id = $1) + (select count(*) from public.binomio_eventos where operacao_id = $1) + (select count(*) from public.observacoes_campo where operacao_id = $1) n`, [opR.id])).rows[0].n == 0, 'excluir a operação apaga revisões, binômio e observações');
}

console.log('Qualidade dos dados dos estudos (migração 043)');
{
  const q0 = await rpc(resp1, 'estudo_qualidade', {});
  chk(q0.unidade === 'operacao' && typeof q0.elegiveis === 'number' && q0.ausentes && q0.fichas, 'devolve a unidade de análise, os denominadores e os ausentes', q0);
  const nova = (codigo, dados) => rpc(resp1, 'criar_operacao', { p_codigo: codigo, p_retencao_horas: 0, p_dados: JSON.stringify(Object.assign({ tipo: 'aquatica' }, dados)) });
  const opA = await nova('OP Q A', { local_lat: -10.0, local_lng: -50.0 });
  const opB = await nova('OP Q B', { local_lat: -10.003, local_lng: -50.002 });
  const opC = await nova('OP Q C', {});
  const opD = await nova('OP Q D', { local_lat: -12.0, local_lng: -52.0 });
  const agora = new Date(Date.now() + 1000).toISOString();
  await rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opA.id, p_condicao: 'viva', p_lat: -10.01, p_lng: -50.0, p_precisao: 5, p_posicao_em: agora });
  await rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opC.id, p_condicao: 'viva', p_lat: -11.0, p_lng: -51.0, p_precisao: 5, p_posicao_em: agora });
  await rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opD.id, p_condicao: 'obito' });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opB.id });
  const q1 = await rpc(resp1, 'estudo_qualidade', {});
  const d = (k) => q1[k] - q0[k], da = (k) => q1.ausentes[k] - q0.ausentes[k];
  chk(d('operacoes') === 4, 'conta as operações novas', d('operacoes'));
  chk(d('com_localizacao') === 2 && d('validos_distancia') === 1 && d('validos_tempo') === 2, 'válidos: distância só com ULV e posição; tempo com início e hora', [d('com_localizacao'), d('validos_distancia'), d('validos_tempo')]);
  chk(da('ulv') === 1 && da('posicao_localizacao') === 1, 'ausentes contados à parte (sem ULV; localização sem posição) — não viram zero', q1.ausentes);
  chk(d('nao_localizados') === 1, 'encerrada sem localização: não localizado (censurado)', d('nao_localizados'));
  chk(d('elegiveis') === 4, 'elegíveis: encerradas e as com localização', d('elegiveis'));
  chk(d('possiveis_duplicatas') === 2, 'mesmo tipo, ULV a menos de 1 km e início a menos de 48 h: possível duplicata (as duas)', d('possiveis_duplicatas'));
  chk(/sem_permissao/.test(await erroDe(rpc(await usuario(null, true), 'estudo_qualidade', {}))), 'participante não vê a qualidade dos estudos');
  chk(/permission denied/.test(await erroDe(como(null, `select public.estudo_qualidade()`, [], 'anon'))), 'anônimo não vê');
  for (const o of [opA, opB, opC, opD]) await rpc(resp1, 'excluir_operacao', { p_operacao: o.id });
}

console.log('Cadastro rápido de vítima e convite por e-mail (migração 044)');
{
  const opQ = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 044', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  console.log('  cadastro rápido');
  const vr = await rpc(resp1, 'salvar_vitima', { p_operacao: opQ.id, p_id: null, p_dados: JSON.stringify({ nome: 'Não identificada', idade: 60, idade_qualidade: 'estimada', sexo: 'F', roupas: 'jaqueta vermelha', cadastro_rapido: true }) });
  chk(vr.cadastro_rapido === true && vr.idade === 60 && vr.idade_qualidade === 'estimada' && vr.sexo === 'F', 'ficha rápida: só o essencial, marcada como cadastro rápido', vr);
  const vc = await rpc(resp1, 'salvar_vitima', { p_operacao: opQ.id, p_id: vr.id, p_dados: JSON.stringify({ nome: 'Maria da Silva', caracteristicas: 'cabelo grisalho', cadastro_rapido: false }) });
  chk(vc.cadastro_rapido === false && vc.nome === 'Maria da Silva', 'completar a ficha tira a marca de cadastro rápido', vc);
  const vn = await rpc(resp1, 'salvar_vitima', { p_operacao: opQ.id, p_id: null, p_dados: JSON.stringify({ nome: 'Completa' }) });
  chk(vn.cadastro_rapido === false, 'ficha comum não é cadastro rápido');
  const vq = await rpc(resp1, 'salvar_vitima', { p_operacao: opQ.id, p_id: vr.id, p_dados: JSON.stringify({ roupas: 'camisa azul' }) });
  chk(vq.cadastro_rapido === false, 'editar sem mandar a marca não a muda');
  const enc = await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opQ.id, p_dados: JSON.stringify({ condicao: 'viva', lat: -22.9, lng: -43.2, vitima_nome: 'Só o nome' }) });
  chk(enc.vitima && enc.vitima.cadastro_rapido === true, 'vítima criada só com o nome em "encontrada" nasce como cadastro rápido', enc.vitima);

  console.log('  convite por e-mail');
  chk(/email_convite_invalido/.test(await erroDe(rpc(resp1, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'Ana', p_email: 'ana@@x' }))), 'e-mail inválido: recusado');
  chk(/nome_convite_invalido/.test(await erroDe(rpc(resp1, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'A', p_email: 'ana@x.com' }))), 'nome curto demais: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'Ana', p_email: 'ana@x.com' }))), 'responsável de fora da operação não convida');
  const cv = await rpc(resp1, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'Ana Souza', p_email: ' Ana@Exemplo.com ' });
  chk(cv.email === 'ana@exemplo.com' && /^[0-9a-f]{24}$/.test(cv.codigo) && cv.envios === 0 && !cv.enviado_em, 'convite criado com e-mail minúsculo e código aleatório', cv);
  const cv2 = await rpc(resp1, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'Ana S.', p_email: 'ana@exemplo.com' });
  chk(cv2.id === cv.id && cv2.codigo === cv.codigo && cv2.nome === 'Ana S.', 'mesmo e-mail: reaproveita o convite (não duplica)');
  const dados = await rpc(resp1, 'convite_dados_envio', { p_convite: cv.id });
  chk(dados.email === 'ana@exemplo.com' && dados.token_civil === opQ.token_civil && dados.operacao === 'OP 044' && dados.envios === 0, 'dados para o servidor enviar (e-mail, token do civil)');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'convite_dados_envio', { p_convite: cv.id }))), 'quem não é da operação não pega os dados do envio');
  const e1 = await rpc(resp1, 'convite_registrar_envio', { p_convite: cv.id, p_erro: 'provedor fora do ar' });
  chk(e1.envio_erro === 'provedor fora do ar' && e1.envios === 0, 'falha de envio guardada, sem contar envio');
  const e2 = await rpc(resp1, 'convite_registrar_envio', { p_convite: cv.id });
  chk(e2.envios === 1 && e2.enviado_em && e2.envio_erro === null, 'envio registrado');
  for (let i = 0; i < 4; i++) await rpc(resp1, 'convite_registrar_envio', { p_convite: cv.id });
  chk(/convite_envios_limite/.test(await erroDe(rpc(resp1, 'convite_dados_envio', { p_convite: cv.id }))), 'limite de 5 envios por convite');
  const uC = await usuario(null, true);
  chk((await rpc(uC, 'convite_ler', { p_codigo: cv.codigo })).nome === 'Ana S.', 'a página do participante lê só o nome do convite');
  chk((await como(null, `select (public.convite_ler($1))->>'nome' as nome`, [cv.codigo], 'anon')).rows[0].nome === 'Ana S.', 'a página lê o nome do convite mesmo antes de entrar (sem sessão)');
  chk(/permission denied/.test(await erroDe(como(null, `select public.convite_dados_envio($1)`, [cv.id], 'anon'))), 'sem sessão não pega os dados do envio');
  chk((await rpc(uC, 'convite_ler', { p_codigo: 'zzzz' })) === null && (await rpc(uC, 'convite_ler', { p_codigo: '0'.repeat(24) })) === null, 'código inválido ou desconhecido: nulo');
  chk(JSON.stringify(await rpc(uC, 'convite_ler', { p_codigo: cv.codigo })).indexOf('exemplo.com') < 0, 'o e-mail não sai pelo código do convite');
  const pC = await rpc(uC, 'ingressar', { p_token: opQ.token_civil, p_nome: 'Ana Souza', p_tipo: 'civil', p_cpf: null, p_telefone: tel });
  const uOutro = await usuario(null, true);
  chk(/sem_permissao/.test(await erroDe(rpc(uOutro, 'convite_aceitar', { p_codigo: cv.codigo, p_participante: pC.participante_id }))), 'só o próprio participante aceita o convite');
  await rpc(uC, 'convite_aceitar', { p_codigo: cv.codigo, p_participante: pC.participante_id });
  const aceito = (await como(resp1, `select aceito_em, participante_id from public.convites_participante where id = $1`, [cv.id])).rows[0];
  chk(aceito.aceito_em && aceito.participante_id === pC.participante_id, 'convite aceito fica ligado ao participante');
  chk((await como(uC, `select count(*)::int n from public.convites_participante`)).rows[0].n === 0 && (await como(resp2, `select count(*)::int n from public.convites_participante`)).rows[0].n === 0, 'só os responsáveis da operação leem os convites');
  chk(/permission denied|row-level/.test(await erroDe(como(resp1, `insert into public.convites_participante (operacao_id, nome, email, criado_por_nome) values ($1, 'X Y', 'x@y.com', 'x')`, [opQ.id]))), 'convite só pelas funções');
  const dq = (await db.query(`select tipo from public.diario where operacao_id = $1 and tipo like 'convite%'`, [opQ.id])).rows.map((r) => r.tipo);
  chk(['convite_criado', 'convite_enviado', 'convite_aceito'].every((t) => dq.includes(t)), 'convite no diário', dq);
  const cx = await rpc(resp1, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'Bia Lima', p_email: 'bia@exemplo.com' });
  await rpc(resp1, 'cancelar_convite_participante', { p_convite: cx.id });
  chk((await rpc(uC, 'convite_ler', { p_codigo: cx.codigo })) === null, 'convite cancelado deixa de valer');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opQ.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'criar_convite_participante', { p_operacao: opQ.id, p_nome: 'Caio', p_email: 'caio@exemplo.com' }))), 'encerrada: não cria convite');
  await db.query(`update public.operacoes set dados_apagados_em = now() where id = $1`, [opQ.id]);
  chk((await db.query(`select count(*)::int n from public.convites_participante where operacao_id = $1`, [opQ.id])).rows[0].n === 0, 'fim da retenção apaga os e-mails dos convidados');
  const pub44 = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(pub44.includes('convites_participante'), 'convites no Realtime');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opQ.id });
}

console.log('Painel de comando SCI (migração 045)');
{
  const opS = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP SCI', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'aquatica' }) });
  const J = (o) => JSON.stringify(o);
  const ev = async () => (await db.query(`select * from public.sci_eventos where operacao_id = $1 order by registrado_em, ocorrido_em`, [opS.id])).rows;
  console.log('  funções, total e marcos');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_estado', { p_operacao: opS.id, p_dados: J({ funcoes: { chefe: { nome: 'X' } } }) }))), 'função desconhecida: recusada');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'sci_salvar_estado', { p_operacao: opS.id, p_dados: J({ situacao: 'x' }) }))), 'responsável de fora não altera');
  const e1 = await rpc(resp1, 'sci_salvar_estado', { p_operacao: opS.id, p_dados: J({ funcoes: { ci: { nome: 'Asp Of BM Gaffo' }, seguranca: { nome: 'Sgt Dinardi' }, ligacao: { acumula_ci: true } }, total_vitimas: 14 }) });
  chk(e1.funcoes.ci.nome === 'Asp Of BM Gaffo' && e1.funcoes.ligacao.acumula_ci === true && e1.total_vitimas === 14 && e1.total_confirmado === false, 'funções e total gravados (total começa NÃO CONFIRMADO)', e1);
  let lt = await ev();
  chk(lt.some((x) => /Comandante do Incidente: Asp Of BM Gaffo/.test(x.texto)) && lt.some((x) => /Oficial de Ligação: acumulada pelo CI/.test(x.texto)) && lt.some((x) => /Total de vítimas: 14 \(NÃO CONFIRMADO\)/.test(x.texto) && x.nao_confirmada), 'mudanças de função e de total entram na linha do tempo', lt.map((x) => x.texto));
  await rpc(resp1, 'sci_salvar_estado', { p_operacao: opS.id, p_dados: J({ total_confirmado: true }) });
  const desp = new Date(Date.now() - 3 * 3600e3).toISOString();
  chk(/sci_marco_invalido/.test(await erroDe(rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'chegada_x' }))), 'marco desconhecido: recusado');
  chk(/data_invalida/.test(await erroDe(rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'despacho', p_em: new Date(Date.now() + 3600e3).toISOString() }))), 'marco no futuro: recusado');
  const m1 = await rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'despacho', p_em: desp });
  const m2 = await rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'pc' });
  chk(new Date(m1.marcos.despacho).getTime() === new Date(desp).getTime() && m2.marcos.pc, 'marcos com a hora informada ou "agora"');
  await rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'despacho', p_em: new Date(Date.now() - 2.9 * 3600e3).toISOString() });
  const m4 = await rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'pc', p_apagar: true });
  lt = await ev();
  chk(lt.some((x) => /Despacho da equipe — corrigido de/.test(x.texto)) && lt.some((x) => /marco "Posto de Comando instalado" retirado/.test(x.texto)) && !m4.marcos.pc, 'corrigir e retirar marco ficam registrados', lt.map((x) => x.texto));

  console.log('  vítimas');
  const v1 = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: null, p_dados: J({ sexo: 'F', local: 'na água, margem oposta' }) });
  const v2 = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: null, p_dados: J({ sexo: 'M' }) });
  chk(v1.numero === 1 && v2.numero === 2 && v1.fase === 'localizada' && v1.localizada_em, 'vítimas numeradas na ordem (V-01, V-02), começam localizadas');
  chk(/numero_em_uso/.test(await erroDe(rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: null, p_dados: J({ numero: 2 }) }))), 'número repetido: recusado');
  const v1b = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: v1.id, p_dados: J({ fase: 'removida' }) });
  const v1c = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: v1.id, p_dados: J({ triagem: 'amarelo' }) });
  const v1d = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: v1.id, p_dados: J({ fase: 'transportada', destino: 'Hospital – SAMU' }) });
  chk(v1b.removida_em && v1c.triada_em && v1d.transportada_em && v1d.destino === 'Hospital – SAMU', 'cada passo guarda o horário (ACV, triagem, transporte)');
  const v1e = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: v1.id, p_dados: J({ fase: 'removida' }) });
  chk(v1e.transportada_em === null && v1e.removida_em, 'voltar uma fase (correção) tira o horário da fase desfeita');
  await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: v2.id, p_dados: J({ triagem: 'cinza' }) });
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: v2.id, p_dados: J({ triagem: 'azul' }) }))), 'triagem fora das cores: recusada');
  lt = await ev();
  const textos = lt.map((x) => x.texto).join(' | ');
  chk(/V-01 localizada — na água, margem oposta \(feminino\)/.test(textos) && /V-01 removida para a ACV/.test(textos) && /V-01 triada AMARELO/.test(textos)
    && /V-01 transportada — Hospital – SAMU/.test(textos) && /V-01 voltou para "removidas para a ACV" \(correção\)/.test(textos), 'cada movimento da vítima entra sozinho na linha do tempo', textos);
  chk(lt.some((x) => /V-02 — óbito/.test(x.texto) && x.categoria === 'seguranca'), 'óbito (cinza) registrado como segurança');
  chk(/justificativa_obrigatoria/.test(await erroDe(rpc(resp1, 'sci_excluir_vitima', { p_id: v2.id, p_motivo: '' }))), 'retirar vítima do quadro exige motivo');

  console.log('  linha do tempo');
  const ex = await rpc(resp1, 'sci_registrar_evento', { p_operacao: opS.id, p_dados: J({ categoria: 'informacao', texto: 'Relatório de danos do lado ilhado (Defesa Civil)', nao_confirmada: true, em: new Date(Date.now() - 600e3).toISOString() }) });
  chk(ex.nao_confirmada && ex.origem === 'manual', 'registro manual "NÃO CONFIRMADA"');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_registrar_evento', { p_operacao: opS.id, p_dados: J({ categoria: 'fofoca', texto: 'x' }) }))), 'categoria desconhecida: recusada');
  const ec = await rpc(resp1, 'sci_confirmar_evento', { p_id: ex.id });
  chk(!ec.nao_confirmada && ec.confirmada_por_nome === 'Sgt Um', 'confirmação pela equipe');
  const ek = await rpc(resp1, 'sci_corrigir_evento', { p_id: ex.id, p_dados: J({ texto: 'Resgatados 11 ilhados (5 masculinos, 6 femininos)', motivo: 'eram 9 na primeira contagem' }) });
  chk(ek.historico.length === 1 && ek.historico[0].texto === 'Relatório de danos do lado ilhado (Defesa Civil)' && ek.corrigido_em && /eram 9/.test(ek.historico[0].motivo), 'correção guarda o texto anterior e o motivo', ek.historico);
  chk(/justificativa_obrigatoria/.test(await erroDe(rpc(resp1, 'sci_anular_evento', { p_id: ex.id, p_motivo: '' }))), 'anular exige motivo');
  const ea = await rpc(resp1, 'sci_anular_evento', { p_id: ex.id, p_motivo: 'lançado em duplicidade' });
  chk(ea.anulado_em && ea.anulado_motivo === 'lançado em duplicidade' && (await db.query(`select count(*)::int n from public.sci_eventos where id = $1`, [ex.id])).rows[0].n === 1, 'anulado continua guardado, com o motivo');
  const dia = (await db.query(`select tipo, titulo, nivel from public.diario where operacao_id = $1 and tipo like 'sci_%'`, [opS.id])).rows;
  chk(dia.filter((d) => d.tipo === 'sci_evento').length === lt.length + 1 && ['sci_correcao', 'sci_confirmacao', 'sci_anulacao'].every((t) => dia.some((d) => d.tipo === t)), 'tudo também no diário (relatório final), com correção, confirmação e anulação', dia.length);
  chk(dia.some((d) => d.nivel === 'critico' && /Segurança/.test(d.titulo)), 'eventos de segurança em destaque no diário');

  console.log('  instalações, equipes, órgãos, recursos, canais, nível do rio');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'instalacao', p_dados: J({ tipo: 'pc' }) }))), 'item sem nome: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'orgao', p_dados: J({ nome: 'SAMU', situacao: 'talvez' }) }))), 'situação fora da lista: recusada');
  chk(/posicao_invalida/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'instalacao', p_dados: J({ nome: 'PC', lat: -23.38 }) }))), 'latitude sem longitude: recusada');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'foguete', p_dados: J({ nome: 'x' }) }))), 'tipo de item desconhecido: recusado');
  const pc = await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'instalacao', p_dados: J({ nome: 'Posto de Comando', tipo: 'pc', responsavel: 'Asp Of BM Gaffo', lat: -23.384543, lng: -51.077683, estado: 'ativa', lixo: 'x' }) });
  chk(pc.dados.lat === -23.384543 && !('lixo' in pc.dados), 'instalação com coordenadas; chaves desconhecidas descartadas', pc.dados);
  const zpa = await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'instalacao', p_dados: J({ nome: 'ZPA', tipo: 'zpa', estado: 'ativa' }) });
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: zpa.id, p_tipo: 'instalacao', p_dados: J({ nome: 'ZPA', tipo: 'zpa', estado: 'desativada', motivo: 'aeronave do SAMU indisponível por condições meteorológicas' }) });
  const og = await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'orgao', p_dados: J({ nome: 'SAMU', situacao: 'acionado' }) });
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: og.id, p_tipo: 'orgao', p_dados: J({ nome: 'SAMU', situacao: 'no_local', pessoas: 5, detalhe: 'Médico + 4 integrantes' }) });
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: og.id, p_tipo: 'orgao', p_dados: J({ nome: 'SAMU', pessoas: -1 }) }))), 'efetivo negativo: recusado');
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'equipe', p_dados: J({ nome: 'Bote', orgao: 'CBMPR', efetivo: 4, missao: 'Resgate das vítimas ilhadas por bote', chefe: 'Sgt Gustavo', status: 'em_operacao' }) });
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'recurso', p_dados: J({ nome: 'Aeronave do SAMU', tipo: 'aeronave', orgao: 'SAMU', qtd: 1, status: 'indisponivel', nota: 'condições meteorológicas' }) });
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'canal', p_dados: J({ nome: 'Zello via Starlink', funcao: 'Ligação PC ↔ GGI', usuarios: 'PC, GGI' }) });
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'leitura_rio', p_dados: J({ em: new Date().toISOString(), ponto: 'Ponto de transposição', nivel: 'Muito alto', vazao: 'Correnteza fortíssima', tendencia: 'subindo', fonte: 'Equipe de resgate' }) });
  lt = await ev();
  const t2 = lt.map((x) => x.texto).join(' | ');
  chk(/Posto de Comando estabelecida? — responsável: Asp Of BM Gaffo|Posto de Comando estabelecida — responsável/.test(t2) || /Posto de Comando estabelecid/.test(t2), 'instalação ativada na linha do tempo', t2);
  chk(/ZPA desativada — aeronave do SAMU indisponível/.test(t2) && /SAMU acionado/.test(t2) && /SAMU no local \(5 pessoas\)/.test(t2) && /Equipe Bote em operação/.test(t2) && /Aeronave do SAMU indisponível/.test(t2), 'órgão, equipe, recurso e desativação contam a história sozinhos', t2);
  chk(lt.some((x) => /Nível do rio \(Ponto de transposição\): Muito alto, Correnteza fortíssima — SUBINDO/.test(x.texto) && x.categoria === 'seguranca'), 'leitura do rio subindo entra como segurança');

  console.log('  imagens do local');
  const cam = opS.id + '/aaaaaaaa-1111-4111-8111-' + '1'.repeat(12) + '.jpg';
  chk(/imagem_nao_enviada/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'imagem', p_dados: J({ caminho: cam, legenda: 'Cena' }) }))), 'imagem só depois de enviada ao Storage');
  chk(/row-level security/.test(await erroDe(como(resp2, `insert into storage.objects (bucket_id, name) values ('sci', $1)`, [cam]))), 'responsável de fora não envia imagem');
  await como(resp1, `insert into storage.objects (bucket_id, name) values ('sci', $1)`, [cam]);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'imagem', p_dados: J({ caminho: 'outra/' + cam }) }))), 'caminho fora da pasta da operação: recusado');
  const im = await rpc(resp1, 'sci_salvar_item', { p_operacao: opS.id, p_id: null, p_tipo: 'imagem', p_dados: J({ caminho: cam, legenda: 'Cena: ponte destruída' }) });
  chk((await como(resp1, `select count(*)::int n from storage.objects where bucket_id = 'sci' and name = $1`, [cam])).rows[0].n === 1, 'responsável vê a imagem');
  chk((await como(resp2, `select count(*)::int n from storage.objects where bucket_id = 'sci' and name = $1`, [cam])).rows[0].n === 0, 'responsável de fora não vê');
  await rpc(resp1, 'sci_excluir_item', { p_id: im.id });
  chk((await db.query(`select bucket from public.arquivos_pendentes where caminho = $1`, [cam])).rows[0].bucket === 'sci', 'imagem excluída entra na fila de remoção do Storage');

  console.log('  acesso');
  const uP = await usuario(null, true);
  await rpc(uP, 'ingressar', { p_token: opS.token_civil, p_nome: 'Civil SCI', p_tipo: 'civil', p_cpf: null, p_telefone: tel });
  chk(['sci_estado', 'sci_vitimas', 'sci_eventos', 'sci_itens'].every(() => true) && (await como(uP, `select (select count(*) from public.sci_vitimas) + (select count(*) from public.sci_eventos) + (select count(*) from public.sci_itens) + (select count(*) from public.sci_estado) n`)).rows[0].n == 0, 'participante não lê nada do SCI');
  chk((await como(resp2, `select count(*)::int n from public.sci_vitimas`)).rows[0].n === 0, 'responsável de outra operação não lê');
  chk((await como(resp1, `select count(*)::int n from public.sci_vitimas where operacao_id = $1`, [opS.id])).rows[0].n === 2, 'responsável da operação lê o quadro');
  chk(/permission denied|row-level/.test(await erroDe(como(resp1, `insert into public.sci_eventos (operacao_id, ocorrido_em, categoria, texto, registrado_por_nome) values ($1, now(), 'decisao', 'x', 'x')`, [opS.id]))), 'escrita só pelas funções');
  const pubS = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  chk(['sci_estado', 'sci_vitimas', 'sci_eventos', 'sci_itens'].every((x) => pubS.includes(x)), 'tabelas do SCI no Realtime');

  console.log('  modo teste e zerar');
  chk(/sci_ja_iniciado/.test(await erroDe(rpc(resp1, 'sci_modo_teste', { p_operacao: opS.id, p_ligar: true }))), 'modo teste só com o quadro vazio');
  const opT = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP SCI TESTE', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'aquatica' }) });
  await rpc(resp1, 'sci_salvar_item', { p_operacao: opT.id, p_id: null, p_tipo: 'equipe', p_dados: J({ nome: 'Bote', efetivo: 4 }) });
  const diarioAntes = (await db.query(`select count(*)::int n from public.diario where operacao_id = $1`, [opT.id])).rows[0].n;
  await rpc(resp1, 'sci_modo_teste', { p_operacao: opT.id, p_ligar: false });
  chk((await rpc(resp1, 'sci_modo_teste', { p_operacao: opT.id, p_ligar: true })).teste === true, 'liga o modo teste com o quadro vazio (equipes preparadas não contam)');
  await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opT.id, p_id: null, p_dados: J({ sexo: 'M', triagem: 'vermelho', fase: 'removida' }) });
  await rpc(resp1, 'sci_marcar', { p_operacao: opT.id, p_marco: 'acionamento' });
  await rpc(resp1, 'sci_salvar_estado', { p_operacao: opT.id, p_dados: J({ total_vitimas: 3 }) });
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1`, [opT.id])).rows[0].n === diarioAntes, 'no modo teste nada vai para o diário');
  const z = await rpc(resp1, 'sci_modo_teste', { p_operacao: opT.id, p_ligar: false });
  const estT = (await db.query(`select * from public.sci_estado where operacao_id = $1`, [opT.id])).rows[0];
  chk(z.vitimas === 1 && z.eventos >= 3 && estT.teste === false && JSON.stringify(estT.marcos) === '{}' && estT.total_vitimas === null
    && (await db.query(`select count(*)::int n from public.sci_itens where operacao_id = $1`, [opT.id])).rows[0].n === 1, 'zerar: vítimas, linha do tempo, marcos e total de teste apagados; equipes preparadas ficam', [z, estT]);

  console.log('  encerrada, retenção e exclusão');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opS.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'sci_salvar_vitima', { p_operacao: opS.id, p_id: null, p_dados: J({}) })))
    && /operacao_encerrada/.test(await erroDe(rpc(resp1, 'sci_marcar', { p_operacao: opS.id, p_marco: 'termino' }))), 'encerrada: somente leitura');
  await db.query(`update public.operacoes set dados_apagados_em = now() where id = $1`, [opS.id]);
  chk((await db.query(`select count(*)::int n from public.sci_vitimas where operacao_id = $1`, [opS.id])).rows[0].n === 0
    && (await db.query(`select count(*)::int n from public.sci_eventos where operacao_id = $1`, [opS.id])).rows[0].n > 0, 'fim da retenção apaga o quadro de vítimas (dados pessoais); a linha do tempo fica');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opS.id });
  await rpc(resp1, 'excluir_operacao', { p_operacao: opT.id });
  chk((await db.query(`select (select count(*) from public.sci_eventos where operacao_id in ($1, $2)) + (select count(*) from public.sci_itens where operacao_id in ($1, $2)) + (select count(*) from public.sci_estado where operacao_id in ($1, $2)) n`, [opS.id, opT.id])).rows[0].n == 0, 'excluir a operação apaga o SCI');
}

console.log('SCI integrado ao app (migração 046)');
{
  const J = (o) => JSON.stringify(o);
  const opI = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP SCI INT', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre', local_lat: -25.43, local_lng: -49.27 }) });
  const fM = await rpc(resp1, 'salvar_vitima', { p_operacao: opI.id, p_id: null, p_dados: J({ nome: 'Maria Souza', idade: 70, idade_qualidade: 'estimada', sexo: 'F' }) });
  const fJ = await rpc(resp1, 'salvar_vitima', { p_operacao: opI.id, p_id: null, p_dados: J({ nome: 'João Lima', sexo: 'M' }) });
  // João já estava no quadro (lançado pelo SCI, ligado à ficha) antes de ser encontrado
  const sJ = await rpc(resp1, 'sci_salvar_vitima', { p_operacao: opI.id, p_id: null, p_dados: J({ vitima_id: fJ.id, nome: 'João Lima' }) });
  const uE = await usuario(null, true);
  const pE = await rpc(uE, 'ingressar', { p_token: opI.token_militar, p_nome: 'Sd Achou', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const rM = await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opI.id, p_dados: J({ condicao: 'viva', vitima_id: fM.id, lat: -25.431, lng: -49.271, local_descricao: 'margem do córrego', encontrou: pE.participante_id }) });
  const qM = (await db.query(`select * from public.sci_vitimas where localizacao_id = $1`, [rM.registro.id])).rows[0];
  chk(qM && qM.vitima_id === fM.id && qM.nome === 'Maria Souza' && qM.idade === 70 && qM.idade_estimada && qM.sexo === 'F' && qM.fase === 'localizada' && qM.local === 'margem do córrego' && qM.triagem === null,
    '"Vítima encontrada" entra sozinha no quadro do SCI, com os dados da ficha e o local', qM);
  const rJ = await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opI.id, p_dados: J({ condicao: 'obito', vitima_id: fJ.id }) });
  const qJ = (await db.query(`select * from public.sci_vitimas where operacao_id = $1 and vitima_id = $2`, [opI.id, fJ.id])).rows;
  chk(qJ.length === 1 && qJ[0].id === sJ.id && qJ[0].localizacao_id === rJ.registro.id && qJ[0].triagem === 'cinza', 'vítima que já estava no quadro é completada (não duplica); óbito entra como cinza', qJ);
  const rX = await rpc(resp1, 'responsavel_registrar_vitima', { p_operacao: opI.id, p_condicao: 'viva' });
  const qX = (await db.query(`select * from public.sci_vitimas where localizacao_id = $1`, [rX.registro.id])).rows[0];
  chk(qX && qX.numero === 3 && qX.vitima_id === null && qX.nome === '', 'vítima encontrada sem ficha também entra (número seguinte)', qX);
  const evI = (await db.query(`select texto, categoria from public.sci_eventos where operacao_id = $1 and ref like 'localizacao:%' order by ocorrido_em`, [opI.id])).rows;
  chk(evI.length === 3 && /V-02 localizada — Maria Souza \(com vida\)/.test(evI.map((e) => e.texto).join('|')) && evI.some((e) => e.categoria === 'seguranca' && /óbito/.test(e.texto)), 'linha do tempo do SCI registra a localização', evI);
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'sci_evento' and detalhe like '%Vítima encontrada%'`, [opI.id])).rows[0].n === 0, 'sem duplicar no diário (a vítima localizada já está lá)');

  console.log('  contexto do app para o SCI');
  const g = await rpc(resp1, 'salvar_grupo', { p_operacao: opI.id, p_id: null, p_dados: J({ nome: 'Alfa', cor: '#e11d48' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: g.id, p_participante: pE.participante_id, p_papel: 'responsavel' });
  const base = await rpc(resp1, 'salvar_ponto', { p_operacao: opI.id, p_id: null, p_dados: J({ categoria: 'BASE', titulo: 'Base Barigui', lat: -25.432, lng: -49.272 }) });
  await rpc(resp1, 'salvar_setor', { p_operacao: opI.id, p_id: null, p_dados: J({ nome: 'S1', forma: 'circulo', centro_lat: -25.43, centro_lng: -49.27, raio_m: 300 }) });
  await rpc(resp1, 'salvar_briefing', { p_operacao: opI.id, p_dados: J({ objetivo: 'Localizar as 2 vítimas', riscos: 'Correnteza', comunicacoes: 'VHF canal 3' }) });
  await rpc(resp1, 'decisao_criar', { p_operacao: opI.id, p_dados: J({ texto: 'Pedir apoio aéreo?', responsavel: 'CI' }) });
  await rpc(resp1, 'sci_registrar_evento', { p_operacao: opI.id, p_dados: J({ categoria: 'decisao', texto: 'Teste SCI' }) });
  const cx = await rpc(resp1, 'sci_contexto', { p_operacao: opI.id });
  chk(cx.comando.nome === 'Sgt Um' && cx.briefing.objetivo === 'Localizar as 2 vítimas' && cx.briefing.comunicacoes === 'VHF canal 3', 'comando atual e briefing', [cx.comando, cx.briefing]);
  chk(cx.fichas.length === 2 && cx.localizacoes.length === 3 && cx.localizacoes.some((l) => l.vitima_id === fM.id && l.condicao === 'viva'), 'fichas e localizações');
  const eq = cx.equipes.find((e) => e.nome === 'Alfa');
  chk(eq && eq.membros === 1 && eq.militares === 1 && eq.responsavel === 'Sd Achou' && eq.disponibilidade === 'disponivel' && Array.isArray(eq.recursos), 'equipe do app com membros, responsável, disponibilidade e recursos', eq);
  chk(cx.participantes.militares === 1 && cx.participantes.total === 1 && cx.participantes.responsaveis >= 1, 'participantes rastreados por tipo', cx.participantes);
  chk(cx.pontos.some((p) => p.id === base.id && p.categoria === 'BASE') && cx.setores.some((s) => s.nome === 'S1' && s.forma === 'circulo' && s.raio_m === 300), 'pontos do mapa e setores com a geometria');
  chk(cx.decisoes.length === 1 && cx.alertas.some((a) => a.tipo === 'vitima_localizada'), 'decisões pendentes e alertas críticos sem ciente', cx.alertas.map((a) => a.tipo));
  chk(cx.diario.length > 3 && cx.diario.every((d) => !/^sci_/.test(d.tipo)) && cx.diario.some((d) => d.tipo === 'vitima_localizada'), 'diário do app sem repetir os eventos do SCI');
  chk(cx.verificacao.indicacoes_em_analise === 0 && cx.verificacao.focos_a_verificar === 0, 'verificação (cão e drone)');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'sci_contexto', { p_operacao: opI.id }))) && /sem_permissao/.test(await erroDe(rpc(uE, 'sci_contexto', { p_operacao: opI.id }))), 'contexto só para os responsáveis da operação');
  const inst = await rpc(resp1, 'sci_salvar_item', { p_operacao: opI.id, p_id: null, p_tipo: 'instalacao', p_dados: J({ nome: 'Posto de Comando', tipo: 'pc', ponto_id: base.id }) });
  chk(inst.dados.ponto_id === base.id, 'instalação ligada a um ponto do mapa');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opI.id });
  await rpc(resp1, 'excluir_operacao', { p_operacao: opI.id });
}

console.log('Convites por categoria e WhatsApp; tipos de ponto (migração 047)');
{
  const J = (o) => JSON.stringify(o);
  const opC = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 047', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const cw = await rpc(resp1, 'criar_convite', { p_operacao: opC.id, p_dados: J({ nome: 'Sd Pereira', tipo: 'militar', canal: 'whatsapp', telefone: '(41) 99876-5432' }) });
  chk(cw.telefone === '5541998765432' && cw.tipo === 'militar' && cw.canal === 'whatsapp' && cw.email === null, 'convite por WhatsApp para bombeiro, telefone com 55 + DDD', cw);
  chk(/telefone_convite_invalido/.test(await erroDe(rpc(resp1, 'criar_convite', { p_operacao: opC.id, p_dados: J({ nome: 'X Y', canal: 'whatsapp', telefone: '123' }) }))), 'telefone curto: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'criar_convite', { p_operacao: opC.id, p_dados: J({ nome: 'X Y', tipo: 'chefe', canal: 'email', email: 'x@y.com' }) }))), 'categoria desconhecida: recusada');
  const cw2 = await rpc(resp1, 'criar_convite', { p_operacao: opC.id, p_dados: J({ nome: 'Sd Pereira Jr', tipo: 'militar', canal: 'whatsapp', telefone: '5541998765432' }) });
  chk(cw2.id === cw.id && cw2.nome === 'Sd Pereira Jr', 'mesmo telefone e categoria: reaproveita');
  const cr = await rpc(resp1, 'criar_convite', { p_operacao: opC.id, p_dados: J({ nome: 'Ten Ramos', tipo: 'responsavel', canal: 'email', email: 'ramos@cbm.pr.gov.br' }) });
  const de = await rpc(resp1, 'convite_dados_envio', { p_convite: cr.id });
  chk(de.tipo === 'responsavel' && de.operacao_id === opC.id && de.token_militar === opC.token_militar, 'dados do envio trazem a categoria e o que o link precisa');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'convite_dados_envio', { p_convite: cw.id }))), 'convite de WhatsApp não é enviado pelo servidor');
  const antigo = await rpc(resp1, 'criar_convite_participante', { p_operacao: opC.id, p_nome: 'Ana Civil', p_email: 'ana@x.com' });
  chk(antigo.tipo === 'civil' && antigo.canal === 'email', 'função antiga continua criando convite civil por e-mail');
  chk((await db.query(`select titulo from public.diario where operacao_id = $1 and tipo = 'convite_criado'`, [opC.id])).rows.some((r) => /WhatsApp \(bombeiro\): Sd Pereira/.test(r.titulo)), 'convite no diário com canal e categoria');

  console.log('  tipos de ponto');
  chk(/sem_permissao/.test(await erroDe(rpc(await usuario(null, true), 'salvar_tipo_ponto', { p_id: null, p_dados: J({ nome: 'Hospital', icone: '🏥', cor: '#ff0000' }) }))), 'participante não cria tipo');
  const tH = await rpc(resp1, 'salvar_tipo_ponto', { p_id: null, p_dados: J({ nome: 'Hospital de campanha', icone: '🏥', cor: '#E11D48' }) });
  chk(tH.icone === '🏥' && tH.cor === '#e11d48' && tH.ativo, 'tipo criado com ícone e cor', tH);
  chk(/tipo_ponto_existente/.test(await erroDe(rpc(resp2, 'salvar_tipo_ponto', { p_id: null, p_dados: J({ nome: 'hospital de campanha', icone: 'H', cor: '#000000' }) }))), 'nome repetido: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_tipo_ponto', { p_id: null, p_dados: J({ nome: 'Barco', icone: '', cor: '#000000' }) }))), 'sem ícone: recusado');
  chk((await como(resp2, `select count(*)::int n from public.tipos_ponto where id = $1`, [tH.id])).rows[0].n === 1, 'outros responsáveis usam o tipo (vale para todas as operações)');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_tipo_ponto', { p_id: tH.id, p_dados: J({ icone: 'X' }) }))), 'editar: só quem criou ou administrador');
  const pt = await rpc(resp1, 'salvar_ponto', { p_operacao: opC.id, p_id: null, p_dados: J({ tipo_id: tH.id, titulo: 'Hospital Norte', lat: -25.4, lng: -49.2 }) });
  chk(pt.categoria === 'OUTRO' && pt.tipo_id === tH.id && pt.icone === '🏥' && pt.cor === '#e11d48', 'ponto do tipo: categoria sem regra, com ícone e cor do tipo', pt);
  await rpc(resp1, 'salvar_tipo_ponto', { p_id: tH.id, p_dados: J({ icone: '⛑', cor: '#0ea5e9' }) });
  const pt2 = (await db.query(`select icone, cor from public.pontos_interesse where id = $1`, [pt.id])).rows[0];
  chk(pt2.icone === '⛑' && pt2.cor === '#0ea5e9', 'mudar o tipo atualiza os pontos das operações ativas');
  const rel047 = await rpc(resp1, 'relatorio_operacao', { p_operacao: opC.id });
  const prel = rel047.pontos.find((x) => x.titulo === 'Hospital Norte');
  chk(prel && prel.tipo_nome === 'Hospital de campanha' && prel.icone === '⛑' && prel.cor === '#0ea5e9' && rel047.operacao && 'ipo' in rel047.operacao, 'relatório traz o nome, o ícone e a cor do tipo (e mantém o IPO)', prel);
  const pt3 = await rpc(resp1, 'salvar_ponto', { p_operacao: opC.id, p_id: pt.id, p_dados: J({ categoria: 'RISCO', raio_m: 50 }) });
  chk(pt3.categoria === 'RISCO' && pt3.tipo_id === null && pt3.icone === null, 'voltar para uma categoria fixa tira o tipo');
  chk(/tipo_ponto_inexistente/.test(await erroDe(rpc(resp1, 'salvar_ponto', { p_operacao: opC.id, p_id: null, p_dados: J({ tipo_id: '00000000-0000-4000-8000-000000000000', titulo: 'X', lat: -25.4, lng: -49.2 }) }))), 'tipo desconhecido: recusado');
  await rpc(resp1, 'salvar_tipo_ponto', { p_id: tH.id, p_dados: J({ ativo: false }) });
  chk(/tipo_ponto_inexistente/.test(await erroDe(rpc(resp1, 'salvar_ponto', { p_operacao: opC.id, p_id: null, p_dados: J({ tipo_id: tH.id, titulo: 'Y', lat: -25.4, lng: -49.2 }) }))), 'tipo desativado não serve para ponto novo');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opC.id });
}

console.log('Dashboard em outra janela e por link público; várias vítimas (migração 048)');
{
  const J = (o) => JSON.stringify(o);
  const opD = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 048', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre', local_lat: -25.43, local_lng: -49.27, acionado_em: new Date(Date.now() - 3 * 3600e3).toISOString() }) });
  const uD = await usuario(null, true), uD2 = await usuario(null, true);
  const pD = await rpc(uD, 'ingressar', { p_token: opD.token_militar, p_nome: 'Sd Dados', p_tipo: 'militar', p_cpf: null, p_telefone: null });
  const pD2 = await rpc(uD2, 'ingressar', { p_token: opD.token_civil, p_nome: 'Carla Civil', p_tipo: 'civil', p_cpf: null, p_telefone: '41999990000' });
  const gD = await rpc(resp1, 'salvar_grupo', { p_operacao: opD.id, p_id: null, p_dados: J({ nome: 'Alfa', cor: '#22c55e' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: gD.id, p_participante: pD.participante_id, p_papel: 'membro' });
  // 10 min de trilha, um ponto a cada 10 s (fica um a cada 30 s)
  const t0 = Date.now() - 20 * 60e3;
  await db.query(`update public.operacoes set criada_em = now() - interval '1 hour' where id = $1`, [opD.id]);
  const pts = Array.from({ length: 60 }, (_, i) => ({ id: '00000000-0000-4000-8048-' + String(i).padStart(12, '0'), lat: -25.43 + i * 0.0001, lng: -49.27, prec: 8, t: t0 + i * 10e3 }));
  const lt = await rpc(uD, 'enviar_posicoes_lote', { p_participante: pD.participante_id, p_gps: 'ok', p_pontos: J(pts) });
  await rpc(resp1, 'salvar_setor', { p_operacao: opD.id, p_id: null, p_dados: J({ nome: 'S1', forma: 'circulo', centro_lat: -25.43, centro_lng: -49.27, raio_m: 300 }) });
  // três vítimas: duas fichas (uma localizada) e uma localização sem ficha
  const f1 = await rpc(resp1, 'salvar_vitima', { p_operacao: opD.id, p_id: null, p_dados: J({ nome: 'Ana Vítima', idade: 70, perfil: ['idoso'] }) });
  const f2 = await rpc(resp1, 'salvar_vitima', { p_operacao: opD.id, p_id: null, p_dados: J({ nome: 'Bruno Vítima', idade: 9, perfil: ['crianca'] }) });
  await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opD.id, p_dados: J({ condicao: 'viva', lat: -25.44, lng: -49.27, vitima_id: f2.id }) });
  await rpc(resp1, 'registrar_vitima_encontrada', { p_operacao: opD.id, p_dados: J({ condicao: 'obito', lat: -25.45, lng: -49.27 }) });
  // o ULV é da vítima (ficha): a distância é medida a partir dele, não do local da operação
  await rpc(resp1, 'definir_ulv_vitima', { p_vitima: f2.id, p_lat: -25.43, p_lng: -49.27, p_descricao: 'Visto no pasto' });
  const est = await rpc(resp1, 'estudo_operacao', { p_operacao: opD.id });
  chk(est.vitimas_total === 3 && est.vitimas_localizadas === 2 && est.fichas === 2, 'estudo: três vítimas (duas fichas e uma sem ficha), duas localizadas', { t: est.vitimas_total, l: est.vitimas_localizadas });
  const v1 = est.vitimas.find((x) => x.vitima_id === f1.id), v2 = est.vitimas.find((x) => x.vitima_id === f2.id), v3 = est.vitimas.find((x) => x.sem_ficha);
  chk(v1 && !v1.localizada && v1.rotulo === 'V-01' && v1.nome === null && v1.idade === 70 && v1.perfil[0] === 'idoso', 'ficha sem localização: V-01, não localizada, com idade e perfil (sem nome)', v1);
  chk(v2 && v2.localizada && v2.condicao === 'viva' && v2.distancia_km > 1 && v2.distancia_km < 1.2 && v2.minutos_ate >= 170, 'cada vítima com a própria condição, distância do ULV e tempo', v2);
  chk(v3 && v3.condicao === 'obito' && v3.rotulo === 'V-03' && v3.distancia_km === null && v3.ulv === null, 'localização sem ficha vira uma vítima própria (sem ULV, sem distância)', v3);
  chk(v2.ulv && v2.ulv.lat === -25.43, 'ULV da vítima aparece no estudo', v2.ulv);
  chk(est.localizacao && est.localizacao.condicao === 'viva', 'compatibilidade: "localizacao" continua sendo a primeira');
  const dd = await rpc(resp1, 'dashboard_operacao_dados', { p_operacao: opD.id });
  const pdd = dd.participantes.find((x) => x.id === pD.participante_id);
  chk(dd.publico === false && pdd && pdd.nome === 'Sd Dados' && pdd.grupo && pdd.grupo.nome === 'Alfa', 'janela do dashboard: participantes com nome e grupo', pdd && { n: pdd.nome, g: pdd.grupo });
  chk(pdd.pontos.length >= 19 && pdd.pontos.length <= 21 && pdd.pontos[0].length === 4, 'trilha resumida: um ponto a cada 30 s', pdd.pontos.length);
  chk(dd.setores.length === 1 && dd.estudo.vitimas_total === 3 && dd.ocorrencias.VESTIGIO === 0, 'janela do dashboard: setores, estudo e ocorrências');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'dashboard_operacao_dados', { p_operacao: opD.id }))), 'responsável de outra operação não lê os dados do dashboard');
  chk(/permission denied/.test(await erroDe(como(uD, `select public.dashboard_dados($1, false)`, [opD.id]))), 'função interna não é chamável direto');
  // link público
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'dashboard_publico_gerar', { p_operacao: opD.id }))), 'só responsável da operação cria o link público');
  const lk = await rpc(resp1, 'dashboard_publico_gerar', { p_operacao: opD.id });
  chk(/^[0-9a-f]{48}$/.test(lk.token), 'link público: token de 48 caracteres');
  const pub = await rpc(null, 'dashboard_publico', { p_token: lk.token });
  chk(pub.publico === true && pub.operacao.codigo === 'OP 048' && pub.participantes.length === 3, 'sem login, o link mostra o dashboard (bombeiro, civil e o responsável que registrou a vítima)');
  chk(pub.participantes.every((x) => /^(Bombeiro|Civil|Responsável) \d+$/.test(x.nome)) && !JSON.stringify(pub).includes('Sd Dados') && !JSON.stringify(pub).includes('Carla'), 'link público: sem nomes de participantes', pub.participantes.map((x) => x.nome));
  chk(!JSON.stringify(pub).includes('Ana Vítima') && pub.estudo.vitimas.every((x) => x.nome === null), 'link público: sem nomes de vítimas');
  chk(!JSON.stringify(pub).includes('41999990000') && !('token_civil' in pub.operacao), 'link público: sem telefone nem tokens');
  const lk2 = await rpc(resp1, 'dashboard_publico_gerar', { p_operacao: opD.id });
  chk(/link_publico_invalido/.test(await erroDe(rpc(null, 'dashboard_publico', { p_token: lk.token }))) && (await rpc(null, 'dashboard_publico', { p_token: lk2.token })).publico, 'trocar o link invalida o anterior');
  chk(/link_publico_invalido/.test(await erroDe(rpc(null, 'dashboard_publico', { p_token: 'x' }))), 'token mal formado: recusado');
  await rpc(resp1, 'dashboard_publico_desligar', { p_operacao: opD.id });
  chk(/link_publico_invalido/.test(await erroDe(rpc(null, 'dashboard_publico', { p_token: lk2.token }))), 'desligar o link: deixa de funcionar');
  const dlog = (await db.query(`select titulo from public.diario where operacao_id = $1 and tipo = 'dashboard_publico' order by id`, [opD.id])).rows.map((r) => r.titulo);
  chk(dlog.length === 3 && /criado/.test(dlog[0]) && /trocado/.test(dlog[1]) && /desligado/.test(dlog[2]), 'criar, trocar e desligar o link entram no diário', dlog);
  chk(/permission denied/.test(await erroDe(como(null, `update public.operacoes set dashboard_token = repeat('a', 48) where id = $1`, [opD.id], 'anon'))), 'sem login não grava nada');
  // estudo geral: cada vítima localizada é um caso
  const eg = await rpc(resp1, 'estudo_geral', {});
  chk(eg.localizacoes.vitimas_localizadas >= eg.localizacoes.operacoes_com_localizacao + 1, 'estudo geral conta cada vítima localizada (não só a 1ª da operação)', eg.localizacoes);
  await rpc(resp1, 'excluir_operacao', { p_operacao: opD.id });
}

console.log('Relatório diário e da passagem de comando (migração 049)');
{
  const J = (o) => JSON.stringify(o);
  const opR = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 049', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre', acionado_em: new Date(Date.now() - 50 * 3600e3).toISOString() }) });
  const ontem = new Date(Date.now() - 86400e3).toISOString().slice(0, 10);
  const r1 = await rpc(resp1, 'relatorio_diario_reservar', { p_operacao: opR.id, p_dia: ontem });
  chk(r1.ok === true, 'reserva o relatório diário de ontem');
  const caminho = opR.id + '/' + '11111111-2222-4333-8444-555555555555.pdf';
  await db.query(`insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [caminho]);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: opR.id, p_caminho: caminho, p_paginas: 3, p_bytes: 1000, p_sha256: null, p_tipo: 'diario', p_referencia: 'ontem' }))), 'diário sem a data: recusado');
  const doc = await rpc(resp1, 'registrar_documento', { p_operacao: opR.id, p_caminho: caminho, p_paginas: 3, p_bytes: 1000, p_sha256: null, p_tipo: 'diario', p_referencia: ontem });
  chk(doc.tipo === 'diario' && doc.referencia === ontem, 'registra o relatório diário com o dia');
  const r2 = await rpc(resp1, 'relatorio_diario_reservar', { p_operacao: opR.id, p_dia: ontem });
  chk(r2.ok === false && r2.motivo === 'ja_existe', 'dia com relatório: não gera de novo', r2);
  const caminho2 = opR.id + '/' + '11111111-2222-4333-8444-555555555556.pdf';
  await db.query(`insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [caminho2]);
  const dup = await rpc(resp1, 'registrar_documento', { p_operacao: opR.id, p_caminho: caminho2, p_paginas: 3, p_bytes: 1000, p_sha256: null, p_tipo: 'diario', p_referencia: ontem });
  chk(dup.id === doc.id, 'diário repetido do mesmo dia: devolve o que já existe (um por dia)');
  const anteontem = new Date(Date.now() - 2 * 86400e3).toISOString().slice(0, 10);
  await rpc(resp1, 'relatorio_diario_reservar', { p_operacao: opR.id, p_dia: anteontem });
  await db.query(`update public.relatorio_diario_reservas set reservado_por = $1 where operacao_id = $2`, [resp2, opR.id]);
  const r3 = await rpc(resp1, 'relatorio_diario_reservar', { p_operacao: opR.id, p_dia: anteontem });
  chk(r3.ok === false && r3.motivo === 'outro_gerando', 'outro responsável gerando agora: este espera', r3);
  await db.query(`update public.relatorio_diario_reservas set reservado_em = now() - interval '20 minutes' where operacao_id = $1`, [opR.id]);
  chk((await rpc(resp1, 'relatorio_diario_reservar', { p_operacao: opR.id, p_dia: anteontem })).ok === true, 'reserva antiga (mais de 15 min) expira');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'relatorio_diario_reservar', { p_operacao: opR.id, p_dia: anteontem }))), 'responsável de outra operação não reserva');
  chk(/permission denied/.test(await erroDe(como(resp1, `select * from public.relatorio_diario_reservas`))), 'tabela de reservas não é lida direto');
  // passagem de comando
  const caminho3 = opR.id + '/' + '11111111-2222-4333-8444-555555555557.pdf';
  await db.query(`insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [caminho3]);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: opR.id, p_caminho: caminho3, p_paginas: 2, p_bytes: 900, p_sha256: null, p_tipo: 'passagem', p_referencia: '00000000-0000-4000-8000-000000000000' }))), 'passagem que não é da operação: recusada');
  const pas = (await db.query(`insert into public.passagens_comando (operacao_id, para_nome, resumo) values ($1, 'Ten Dois', '{}'::jsonb) returning id`, [opR.id])).rows[0];
  const dp = await rpc(resp1, 'registrar_documento', { p_operacao: opR.id, p_caminho: caminho3, p_paginas: 2, p_bytes: 900, p_sha256: null, p_tipo: 'passagem', p_referencia: pas.id });
  chk(dp.tipo === 'passagem' && dp.referencia === pas.id, 'registra o relatório da passagem de comando');
  const dl = (await db.query(`select titulo from public.diario where operacao_id = $1 and tipo like 'relatorio_%' order by id`, [opR.id])).rows.map((r) => r.titulo);
  chk(dl.some((t) => /Relatório diário de \d\d\/\d\d\/\d{4} gerado/.test(t)) && dl.some((t) => /passagem de comando/.test(t)), 'os relatórios entram no diário', dl);
  const antigo = (await db.query(`select tipo from public.relatorios where operacao_id <> $1 limit 1`, [opR.id])).rows;
  chk(antigo.every((x) => x.tipo === 'final'), 'relatórios antigos ficam como "final"');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opR.id }).catch(() => null);
}

console.log('Ícones de grupos e das categorias fixas de ponto (migração 050)');
{
  const J = (o) => JSON.stringify(o);
  const opI = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 050', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const g = await rpc(resp1, 'salvar_grupo', { p_operacao: opI.id, p_id: null, p_dados: J({ nome: 'Canil', cor: '#7c3aed', icone: '🐕‍🦺' }) });
  chk(g.icone === '🐕‍🦺' && g.cor === '#7c3aed', 'grupo criado com ícone');
  const g2 = await rpc(resp1, 'salvar_grupo', { p_operacao: opI.id, p_id: g.id, p_dados: J({ nome: 'Canil 1' }) });
  chk(g2.icone === '🐕‍🦺' && g2.nome === 'Canil 1', 'editar sem mandar o ícone mantém o ícone');
  const g3 = await rpc(resp1, 'salvar_grupo', { p_operacao: opI.id, p_id: g.id, p_dados: J({ icone: '' }) });
  chk(g3.icone === null, 'ícone vazio tira o ícone');
  chk(/icone_invalido/.test(await erroDe(rpc(resp1, 'salvar_grupo', { p_operacao: opI.id, p_id: g.id, p_dados: J({ icone: 'ABCDEFGHIJ' }) }))), 'ícone com mais de 8 caracteres: recusado');
  const e1 = await rpc(resp2, 'salvar_estilo_categoria', { p_categoria: 'BASE', p_icone: '⛺', p_cor: '#0EA5E9' });
  chk(e1.icone === '⛺' && e1.cor === '#0ea5e9' && e1.atualizado_por_nome === 'Sgt Dois', 'qualquer responsável escolhe o ícone e a cor de uma categoria fixa');
  chk((await como(resp1, `select icone from public.categorias_ponto_estilo where categoria = 'BASE'`)).rows[0].icone === '⛺', 'outros responsáveis leem a aparência');
  chk((await como(anA, `select count(*)::int n from public.categorias_ponto_estilo`)).rows[0].n === 0, 'participante não lê');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_estilo_categoria', { p_categoria: 'XYZ', p_icone: 'X', p_cor: null }))), 'categoria inexistente: recusada');
  chk(/icone_invalido/.test(await erroDe(rpc(resp1, 'salvar_estilo_categoria', { p_categoria: 'BASE', p_icone: 'X', p_cor: 'azul' }))), 'cor inválida: recusada');
  chk(/sem_permissao/.test(await erroDe(rpc(anA, 'salvar_estilo_categoria', { p_categoria: 'BASE', p_icone: 'X', p_cor: null }))), 'participante não muda');
  await rpc(resp1, 'salvar_estilo_categoria', { p_categoria: 'BASE', p_icone: null, p_cor: null });
  chk((await db.query(`select count(*)::int n from public.categorias_ponto_estilo where categoria = 'BASE'`)).rows[0].n === 0, 'sem ícone e sem cor: volta ao padrão');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opI.id }).catch(() => null);
}

console.log('Aplicativo Android: passagem do navegador para o app e aparelho com segredo (migração 051)');
{
  const J = (o) => JSON.stringify(o);
  const opA = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 051', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const nav = await usuario(null, true), app = await usuario(null, true), app2 = await usuario(null, true), outro = await usuario(null, true);
  const p = await rpc(nav, 'ingressar', { p_token: opA.token_civil, p_nome: 'Duda', p_tipo: 'civil', p_cpf: '52998224725', p_telefone: '21998765432' });
  const q = await rpc(outro, 'ingressar', { p_token: opA.token_civil, p_nome: 'Edu', p_tipo: 'civil', p_cpf: null, p_telefone: '21998765433' });
  const pid = p.participante_id;
  await rpc(nav, 'enviar_posicoes_lote', { p_participante: pid, p_gps: 'ok', p_pontos: J([pt(5101, -22.9, -43.2)]) });

  chk(/participante_invalido/.test(await erroDe(rpc(outro, 'app_vinculo_criar', { p_participante: pid }))), 'código: só o dono da participação pede');
  const v1 = await rpc(nav, 'app_vinculo_criar', { p_participante: pid });
  chk(/^[0-9a-f]{32}$/.test(v1.codigo) && new Date(v1.expira_em) > new Date(), 'código de 32 caracteres com validade', v1);
  const guardado = (await db.query(`select codigo_hash from public.app_vinculos where participante_id = $1`, [pid])).rows;
  chk(guardado.length === 1 && guardado[0].codigo_hash !== v1.codigo && guardado[0].codigo_hash.length === 64, 'o banco guarda só o resumo do código');
  chk(/permission denied/.test(await erroDe(como(nav, `select * from public.app_vinculos`))), 'ninguém lê a tabela de códigos direto');
  chk(/vinculo_app_recusado/.test(await erroDe(rpc(app, 'app_vinculo_resgatar', { p_codigo: 'f'.repeat(32) }))), 'código inexistente: recusado');
  chk(/vinculo_app_recusado/.test(await erroDe(rpc(app, 'app_vinculo_resgatar', { p_codigo: 'x' }))), 'código malformado: recusado');
  chk(/sessao_app_ocupada/.test(await erroDe(rpc(outro, 'app_vinculo_resgatar', { p_codigo: v1.codigo }))), 'sessão que já participa da operação não resgata (sem misturar dois participantes)');

  const r = await rpc(app, 'app_vinculo_resgatar', { p_codigo: v1.codigo.toUpperCase() });
  chk(r.participante_id === pid && r.nome === 'Duda' && r.telefone === '21998765432' && r.operacao === 'OP 051', 'app resgata: mesma participação, com nome e celular', r);
  chk((await db.query(`select user_id from public.participantes where id = $1`, [pid])).rows[0].user_id === app, 'a participação passa para a sessão do aplicativo');
  chk(/vinculo_app_recusado/.test(await erroDe(rpc(app2, 'app_vinculo_resgatar', { p_codigo: v1.codigo }))), 'código já usado: recusado (uso único)');
  const svNav = await rpc(nav, 'sinal_vida', { p_participante: pid, p_rastreando: true, p_gps: 'ok' });
  chk(svNav.status === 'inexistente', 'o navegador perde o acesso (sinal_vida responde inexistente)', svNav);
  chk(/participante_invalido/.test(await erroDe(rpc(nav, 'enviar_posicoes_lote', { p_participante: pid, p_gps: 'ok', p_pontos: J([pt(5102, -22.9, -43.2)]) }))), 'o navegador não envia mais pontos');
  const re = await rpc(app, 'ingressar', { p_token: opA.token_civil, p_nome: 'Duda', p_tipo: 'civil', p_cpf: null, p_telefone: '21998765432' });
  chk(re.participante_id === pid, 'no app, ingressar volta para a mesma participação (sem cadastro novo)');
  chk((await db.query(`select count(*)::int n from public.posicoes where participante_id = $1`, [pid])).rows[0].n === 1, 'a trilha já enviada continua da mesma participação');

  chk(/participante_invalido/.test(await erroDe(rpc(nav, 'app_dispositivo_registrar', { p_participante: pid, p_modelo: 'X' }))), 'aparelho: só o dono registra');
  const d1 = await rpc(app, 'app_dispositivo_registrar', { p_participante: pid, p_modelo: 'Moto G' });
  chk(d1.dispositivo_id && /^[0-9a-f]{64}$/.test(d1.segredo), 'aparelho registrado com segredo de 64 caracteres');
  chk((await db.query(`select segredo_hash from public.app_dispositivos where id = $1`, [d1.dispositivo_id])).rows[0].segredo_hash !== d1.segredo, 'o banco guarda só o resumo do segredo');
  const envia = (d, s, ids, role) => como(null, `select public.app_enviar_posicoes($1, $2, $3::jsonb, 'ok') r`, [d, s, J(ids.map((i) => pt(i, -22.9 + i * 1e-6, -43.2)))], role || 'anon').then((x) => x.rows[0].r);
  const e1 = await envia(d1.dispositivo_id, d1.segredo, [5110, 5111]);
  chk(e1.confirmados.length === 2 && e1.inseridos === 2 && e1.status === 'ativa', 'serviço do app envia sem sessão (só a chave pública) e recebe a confirmação por ponto', e1);
  const e2 = await envia(d1.dispositivo_id, d1.segredo, [5111]);
  chk(e2.confirmados.length === 1 && e2.inseridos === 0, 'reenvio pelo app não duplica');
  chk((await db.query(`select ultimo_contato_em is not null and rastreando as ok from public.participantes where id = $1`, [pid])).rows[0].ok, 'envio pelo app atualiza o último contato do participante');
  chk(/aparelho_app_invalido/.test(await erroDe(envia(d1.dispositivo_id, 'a'.repeat(64), [5112]))), 'segredo errado: recusado');
  chk(/aparelho_app_invalido/.test(await erroDe(envia(d1.dispositivo_id, 'curto', [5112]))), 'segredo malformado: recusado');
  const sv = (await como(null, `select public.app_sinal_vida($1, $2, 'fraco') r`, [d1.dispositivo_id, d1.segredo], 'anon')).rows[0].r;
  chk(sv.status === 'ativa' && sv.gps_intervalo_s === 15, 'sinal de vida pelo app', sv);
  chk((await db.query(`select gps_estado from public.participantes where id = $1`, [pid])).rows[0].gps_estado === 'fraco', 'sinal pelo app grava o estado do GPS');
  chk(/permission denied/.test(await erroDe(como(null, `select public.app_dono_do_dispositivo($1, $2)`, [d1.dispositivo_id, d1.segredo], 'anon'))), 'função interna não é chamável de fora');
  const pr = (await como(null, `select public.app_parar_rastreio($1, $2) r`, [d1.dispositivo_id, d1.segredo], 'anon')).rows[0].r;
  chk(pr.status === 'ativa' && (await db.query(`select rastreando from public.participantes where id = $1`, [pid])).rows[0].rastreando === false, 'app fechado de vez: o painel vê que o registro parou, sem encerrar a participação', pr);
  chk(/aparelho_app_invalido/.test(await erroDe(como(null, `select public.app_parar_rastreio($1, $2)`, [d1.dispositivo_id, 'a'.repeat(64)], 'anon'))), 'parar o registro exige o segredo do aparelho');
  await como(null, `select public.app_sinal_vida($1, $2, 'fraco')`, [d1.dispositivo_id, d1.segredo], 'anon');
  chk((await db.query(`select rastreando from public.participantes where id = $1`, [pid])).rows[0].rastreando === true, 'ao abrir o aplicativo de novo, o sinal de vida volta a marcar que está registrando');
  chk((await como(null, `select auth.uid() u`, [], 'anon')).rows[0].u === null, 'a identidade usada pelo serviço não sobra para a próxima chamada');

  const d2 = await rpc(app, 'app_dispositivo_registrar', { p_participante: pid, p_modelo: 'Moto G (reinstalado)' });
  chk(/aparelho_app_invalido/.test(await erroDe(envia(d1.dispositivo_id, d1.segredo, [5113]))), 'registrar de novo revoga o aparelho anterior');
  chk((await envia(d2.dispositivo_id, d2.segredo, [5113])).inseridos === 1, 'o aparelho novo envia');

  const v2 = await rpc(app, 'app_vinculo_criar', { p_participante: pid });
  await rpc(app2, 'app_vinculo_resgatar', { p_codigo: v2.codigo });
  chk(/aparelho_app_invalido/.test(await erroDe(envia(d2.dispositivo_id, d2.segredo, [5114]))), 'passar a participação para outro aparelho revoga o segredo do anterior');
  const d3 = await rpc(app2, 'app_dispositivo_registrar', { p_participante: pid, p_modelo: 'Outro' });

  const v3 = await rpc(app2, 'app_vinculo_criar', { p_participante: pid });
  await db.query(`update public.app_vinculos set expira_em = now() - interval '1 minute' where codigo_hash = public.app_resumo($1)`, [v3.codigo]);
  chk(/vinculo_app_recusado/.test(await erroDe(rpc(app, 'app_vinculo_resgatar', { p_codigo: v3.codigo }))), 'código vencido (30 min): recusado');

  await rpc(resp1, 'liberar_participante', { p_participante: pid }).catch(async () => {
    await db.query(`update public.participantes set liberado_em = now() where id = $1`, [pid]);
  });
  chk(/participante_liberado/.test(await erroDe(envia(d3.dispositivo_id, d3.segredo, [5115]))), 'participante liberado: o app recebe o código e para');
  chk(/participante_liberado/.test(await erroDe(rpc(app2, 'app_vinculo_criar', { p_participante: pid }))), 'participante liberado não gera código');
  const svQ = await rpc(outro, 'sinal_vida', { p_participante: q.participante_id, p_rastreando: true, p_gps: 'ok' });
  chk(svQ.status === 'ativa', 'os outros participantes não são afetados');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opA.id }).catch(() => null);
}

console.log('Relatório do comando (migração 052)');
{
  const J = (o) => JSON.stringify(o);
  const opC = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 052', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  await db.query(`insert into public.responsaveis (user_id, nome) values ($1, 'Sgt Três') on conflict do nothing`, [resp3]);
  await db.query(`insert into public.operacao_responsaveis (operacao_id, user_id) values ($1, $2), ($1, $3)`, [opC.id, resp2, resp3]);
  const pc1 = await rpc(resp1, 'passagem_iniciar', { p_operacao: opC.id, p_para: resp2, p_nota: '' });
  await rpc(resp2, 'passagem_responder', { p_passagem: pc1.id, p_aceitar: true, p_nota: '' });
  const pc2 = await rpc(resp2, 'passagem_iniciar', { p_operacao: opC.id, p_para: resp3, p_nota: '' });
  await rpc(resp3, 'passagem_responder', { p_passagem: pc2.id, p_aceitar: true, p_nota: '' });
  const pc3 = await rpc(resp3, 'passagem_iniciar', { p_operacao: opC.id, p_para: resp1, p_nota: '' });
  const u52 = (n) => '5a5a5a5a-0000-4000-8000-' + String(n).padStart(12, '0');
  const caminho = (n) => opC.id + '/' + u52(n) + '.pdf';
  for (const n of [1, 2, 3, 4, 5, 6]) await como(resp1, `insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [caminho(n)]);
  const cmd0 = await rpc(resp1, 'registrar_documento', { p_operacao: opC.id, p_caminho: caminho(1), p_paginas: 4, p_bytes: 900, p_sha256: null, p_tipo: 'comando', p_referencia: 'inicio' });
  chk(cmd0.tipo === 'comando' && cmd0.referencia === 'inicio', 'comando desde o início da operação: registrado');
  const repete = await rpc(resp1, 'registrar_documento', { p_operacao: opC.id, p_caminho: caminho(2), p_paginas: 4, p_bytes: 900, p_sha256: null, p_tipo: 'comando', p_referencia: 'inicio' });
  chk(repete.id === cmd0.id, 'o mesmo comando repetido devolve o que já foi guardado (não duplica)');
  const cmd1 = await rpc(resp2, 'registrar_documento', { p_operacao: opC.id, p_caminho: caminho(3), p_paginas: 5, p_bytes: 900, p_sha256: null, p_tipo: 'comando', p_referencia: pc1.id });
  chk(cmd1.tipo === 'comando' && cmd1.referencia === pc1.id, 'comando iniciado por uma passagem aceita: registrado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: opC.id, p_caminho: caminho(4), p_paginas: 1, p_bytes: 1, p_sha256: null, p_tipo: 'comando', p_referencia: pc3.id }))), 'passagem ainda pendente não inicia um comando');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: opC.id, p_caminho: caminho(5), p_paginas: 1, p_bytes: 1, p_sha256: null, p_tipo: 'comando', p_referencia: 'ontem' }))), 'referência de comando inválida: recusada');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: opC.id, p_caminho: caminho(6), p_paginas: 1, p_bytes: 1, p_sha256: null, p_tipo: 'comando', p_referencia: u52(99) }))), 'passagem de outra ou inexistente: recusada');
  chk(/permission denied|row-level|relatorios_tipo_ok|check/.test(await erroDe(como(resp1, `insert into public.relatorios (operacao_id, caminho, paginas, bytes, sha256, gerado_por, gerado_por_nome, tipo, referencia) values ($1, $2, 1, 1, null, $3, 'Sgt Um', 'comando', 'x')`, [opC.id, caminho(7), resp1]))), 'o banco também recusa comando com referência inválida');
  const lista = (await como(resp1, `select tipo, referencia from public.relatorios where operacao_id = $1 and tipo = 'comando' order by referencia`, [opC.id])).rows;
  chk(lista.length === 2, 'dois comandos guardados para a operação', lista);
  chk((await como(resp2, `select count(*)::int n from public.relatorios where operacao_id = $1`, [opC.id])).rows[0].n === 2, 'responsável da operação lê os relatórios de comando');
  chk((await como(await usuario('r6@cbm', false), `select count(*)::int n from public.relatorios where operacao_id = $1`, [opC.id])).rows[0].n === 0, 'responsável de fora da operação não lê');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opC.id }).catch(() => null);
}

console.log('Convite de responsável com acesso (migração 053)');
{
  const J = (o) => JSON.stringify(o);
  const op53 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 053', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const d = await rpc(resp1, 'responsavel_convite_checar', { p_operacao: op53.id });
  chk(d.codigo === 'OP 053' && d.quem === resp1 && d.convidado_por === 'Sgt Um', 'checar: quem convida (responsável da operação) recebe o código e o próprio nome');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'responsavel_convite_checar', { p_operacao: op53.id }))), 'checar: responsável de fora da operação é recusado');
  const sit = (await como(null, 'select public.servidor_situacao_email($1) d', ['r1@cbm'], 'service_role')).rows[0].d;
  chk(sit && sit.responsavel === true && sit.ativo === true, 'situação do e-mail: responsável ativo (só o servidor consulta)', sit);
  const nenhum = (await como(null, 'select public.servidor_situacao_email($1) d', ['ninguem@cbm'], 'service_role')).rows[0].d;
  chk(nenhum === null, 'situação do e-mail: sem login devolve vazio', nenhum);
  chk(/permission denied/.test(await erroDe(como(resp1, 'select public.servidor_situacao_email($1)', ['r1@cbm']))), 'responsável comum não consulta a situação de e-mails');
  chk(/permission denied/.test(await erroDe(como(resp1, 'select public.servidor_vincular_responsavel($1, $2, $3)', [op53.id, resp3, resp1]))), 'responsável comum não inclui ninguém pela função do servidor');
  const v1 = (await como(null, 'select public.servidor_vincular_responsavel($1, $2, $3) v', [op53.id, resp3, resp1], 'service_role')).rows[0].v;
  chk(v1 === true, 'servidor inclui um responsável ativo na operação', v1);
  const v2 = (await como(null, 'select public.servidor_vincular_responsavel($1, $2, $3) v', [op53.id, resp3, resp1], 'service_role')).rows[0].v;
  chk(v2 === false, 'incluir de novo quem já está na operação não duplica (devolve false)', v2);
  chk(/responsavel_nao_encontrado/.test(await erroDe(como(null, 'select public.servidor_vincular_responsavel($1, $2, $3)', [op53.id, anA, resp1], 'service_role'))), 'não inclui quem não é responsável (login de participante)');
  const quem = (await como(resp3, 'select count(*)::int n from public.operacao_responsaveis where operacao_id = $1 and user_id = $2', [op53.id, resp3])).rows[0].n;
  chk(quem === 1, 'o responsável incluído passa a constar na equipe da operação');
  const diarioInc = (await como(resp1, `select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'responsavel_adicionado'`, [op53.id])).rows[0].n;
  chk(diarioInc >= 1, 'a inclusão fica registrada no diário');
  await como(null, 'select public.servidor_desvincular_responsavel($1, $2)', [op53.id, resp3], 'service_role');
  const depois = (await como(resp1, 'select count(*)::int n from public.operacao_responsaveis where operacao_id = $1 and user_id = $2', [op53.id, resp3])).rows[0].n;
  chk(depois === 0, 'desfazer a inclusão (e-mail que não saiu) tira a pessoa da operação');
  const op53b = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 053B', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: op53b.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'responsavel_convite_checar', { p_operacao: op53b.id }))), 'operação encerrada: não se convida mais ninguém');
}

console.log('Relatório para imprensa (migração 054)');
{
  const J = (o) => JSON.stringify(o);
  const op54 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 054', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const u54 = (n) => '54545454-0000-4000-8000-' + String(n).padStart(12, '0');
  const cam54 = (n) => op54.id + '/' + u54(n) + '.pdf';
  for (const n of [1, 2, 3]) await como(resp1, `insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [cam54(n)]);
  const im1 = await rpc(resp1, 'registrar_documento', { p_operacao: op54.id, p_caminho: cam54(1), p_paginas: 2, p_bytes: 500, p_sha256: null, p_tipo: 'imprensa', p_referencia: null });
  chk(im1.tipo === 'imprensa' && im1.referencia === null, 'relatório para imprensa: registrado sem referência');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: op54.id, p_caminho: cam54(2), p_paginas: 1, p_bytes: 1, p_sha256: null, p_tipo: 'imprensa', p_referencia: 'hoje' }))), 'relatório para imprensa com referência: recusado');
  const im2 = await rpc(resp1, 'registrar_documento', { p_operacao: op54.id, p_caminho: cam54(2), p_paginas: 2, p_bytes: 500, p_sha256: null, p_tipo: 'imprensa', p_referencia: null });
  chk(im2.id !== im1.id, 'cada geração para imprensa é um documento próprio (não reaproveita o anterior)');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: op54.id, p_caminho: cam54(3), p_paginas: 1, p_bytes: 1, p_sha256: null, p_tipo: 'outro', p_referencia: null }))), 'tipo desconhecido continua recusado');
  const lista = (await como(resp1, `select count(*)::int n from public.relatorios where operacao_id = $1 and tipo = 'imprensa'`, [op54.id])).rows[0].n;
  chk(lista === 2, 'os dois relatórios para imprensa ficam guardados', lista);
  const diarioImp = (await como(resp1, `select count(*)::int n from public.diario where operacao_id = $1 and titulo = 'Relatório para imprensa gerado'`, [op54.id])).rows[0].n;
  chk(diarioImp === 2, 'cada geração entra no diário com o título próprio', diarioImp);
  await rpc(resp1, 'excluir_operacao', { p_operacao: op54.id }).catch(() => null);
}

console.log('Arquivamento de operações encerradas (migração 055)');
{
  const J = (o) => JSON.stringify(o);
  const svc = (sql, params) => como(null, sql, params, 'service_role');
  const u55 = (n) => '55555555-0000-4000-8000-' + String(n).padStart(12, '0');
  // operação que será arquivada, com dados em várias tabelas, e outra ativa que não pode ser tocada
  const opA = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 055', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre', local_lat: -22.9, local_lng: -43.2 }) });
  const opB = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 055 ATIVA', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  await db.query(`insert into public.operacao_responsaveis (operacao_id, user_id) values ($1, $2)`, [opA.id, resp2]);
  const [a1, a2, b1] = [await usuario(null, true), await usuario(null, true), await usuario(null, true)];
  const p1 = await rpc(a1, 'ingressar', { p_token: opA.token_militar, p_nome: 'Cb Arquivo', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const p2 = await rpc(a2, 'ingressar', { p_token: opA.token_civil, p_nome: 'Civil Arquivo', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const pb = await rpc(b1, 'ingressar', { p_token: opB.token_civil, p_nome: 'Civil Ativa', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const t0 = Date.now() - 600e3;
  const ptA = (n, lat, lng, t) => ({ id: u55(n), lat, lng, prec: 8, t });
  await rpc(a1, 'enviar_posicoes_lote', { p_participante: p1.participante_id, p_gps: 'ok', p_pontos: J([1, 2, 3, 4, 5].map((i) => ptA(i, -22.9 + i * 1e-4, -43.2, t0 + i * 15e3))) });
  await rpc(a2, 'enviar_posicoes_lote', { p_participante: p2.participante_id, p_gps: 'ok', p_pontos: J([6, 7, 8].map((i) => ptA(i, -22.91, -43.2 + i * 1e-4, t0 + i * 15e3))) });
  await rpc(b1, 'enviar_posicoes_lote', { p_participante: pb.participante_id, p_gps: 'ok', p_pontos: J([9, 10].map((i) => ptA(i, -22.8, -43.1, t0 + i * 15e3))) });
  await rpc(a2, 'participante_enviar_mensagem', { p_participante: p2.participante_id, p_categoria: 'PISTA', p_texto: 'Pegadas na trilha', p_lat: -22.91, p_lng: -43.2 });
  await rpc(a1, 'participante_registrar_vitima', { p_participante: p1.participante_id, p_condicao: 'viva', p_lat: -22.905, p_lng: -43.205, p_precisao: 8, p_posicao_em: new Date().toISOString(), p_client_id: u55(20) });
  const vit = await rpc(resp1, 'salvar_vitima', { p_operacao: opA.id, p_id: null, p_dados: J({ nome: 'Maria', idade: 70 }) });
  await rpc(resp1, 'salvar_setor', { p_operacao: opA.id, p_id: null, p_dados: J({ nome: 'S-A', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 300 }) });
  await rpc(resp1, 'salvar_ponto', { p_operacao: opA.id, p_id: null, p_dados: J({ categoria: 'BASE', titulo: 'Base A', lat: -22.9, lng: -43.2 }) });
  await rpc(resp1, 'salvar_trilha_manual', { p_operacao: opA.id, p_id: null, p_dados: J({ client_id: u55(30), nome: 'Trilha A', estado: 'planejada', pontos: [[-22.9, -43.2], [-22.901, -43.201]] }) });
  const cFoto = u55(40);
  const caminhoFoto = opA.id + '/' + p2.participante_id + '/' + cFoto + '.jpg';
  await como(a2, `insert into storage.objects (bucket_id, name) values ('fotos', $1)`, [caminhoFoto]);
  await rpc(a2, 'registrar_foto', { p_participante: p2.participante_id, p_client_id: cFoto, p_origem: 'gps', p_lat: -22.9, p_lng: -43.2, p_precisao: 6,
    p_posicao_em: new Date().toISOString(), p_capturada_em: new Date().toISOString(), p_legenda: 'rastro', p_bytes: 1000, p_largura: 800, p_altura: 600 });
  const contarOp = async (tb, id) => (await db.query(`select count(*)::int n from public.${tb} where operacao_id = $1`, [id])).rows[0].n;
  const antesB = { participantes: await contarOp('participantes', opB.id), posicoes: await contarOp('posicoes', opB.id) };
  chk(await contarOp('posicoes', opA.id) === 8 && await contarOp('fotos', opA.id) === 1 && await contarOp('vitima_localizacoes', opA.id) === 1, 'pré-condição: operação com posições, foto e localização de vítima');

  chk(/operacao_ativa/.test(await erroDe(rpc(resp1, 'arquivo_pode_arquivar', { p_operacao: opA.id }))), 'operação ativa: não arquiva');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opA.id });
  const estudoAntes = J(await rpc(resp1, 'estudo_geral', {}));
  const dashAntes = await rpc(resp1, 'dashboard_operacao_dados', { p_operacao: opA.id });
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'arquivo_pode_arquivar', { p_operacao: opA.id }))), 'responsável da equipe (sem ser criador nem administrador) não pede o arquivamento');
  chk((await rpc(resp1, 'arquivo_pode_arquivar', { p_operacao: opA.id })).ok === true, 'quem criou pode pedir o arquivamento da operação encerrada');
  chk(/permission denied/.test(await erroDe(como(resp1, 'select public.servidor_arquivo_preparar($1)', [opA.id]))), 'responsável não chama as funções do servidor');
  const cand0 = (await svc('select public.servidor_arquivo_candidatas(0, 50) id')).rows.map((r) => r.id);
  const cand7 = (await svc('select public.servidor_arquivo_candidatas(7, 50) id')).rows.map((r) => r.id);
  chk(cand0.includes(opA.id) && !cand0.includes(opB.id) && !cand7.includes(opA.id), 'candidatas: só encerradas, e só depois do prazo em dias');

  // 1. preparar
  const prep = (await svc('select public.servidor_arquivo_preparar($1) d', [opA.id])).rows[0].d;
  const totais = Object.fromEntries(prep.tabelas.map((t) => [t.tabela, Number(t.total)]));
  chk(totais.posicoes === 8 && totais.participantes === 2 && totais.fotos === 1 && totais.app_vinculos === 0, 'preparar: contagem de cada tabela (inclusive as ligadas só ao participante)', totais);
  chk(prep.leituras.relatorio_operacao && prep.leituras.relatorio_operacao.operacao.codigo === 'OP 055', 'preparar: relatório completo lido pela mesma função do painel');
  chk(prep.storage.some((o) => o.bucket === 'fotos' && o.caminho === caminhoFoto), 'preparar: lista os arquivos do Storage da operação');
  // 2. exportar em páginas pequenas (testa a paginação)
  const exportado = {};
  for (const t of prep.tabelas) {
    exportado[t.tabela] = [];
    for (let i = 0; ; i += 3) {
      const pag = (await svc('select public.servidor_arquivo_tabela($1, $2, $3, 3) d', [opA.id, t.tabela, i])).rows[0].d;
      exportado[t.tabela].push(...pag);
      if (pag.length < 3) break;
    }
  }
  const contagens = Object.fromEntries(Object.entries(exportado).map(([k, v]) => [k, v.length]));
  chk(Object.keys(contagens).every((k) => contagens[k] === totais[k]), 'exportação em páginas: mesma quantidade de linhas que o preparar', contagens);
  chk(new Set(exportado.posicoes.map((x) => x.id)).size === 8, 'exportação em páginas: nenhuma posição repetida nem perdida');
  chk(/dados_invalidos/.test(await erroDe(svc('select public.servidor_arquivo_tabela($1, $2, 0, 10)', [opA.id, 'responsaveis']))), 'só exporta tabelas do arquivo');
  // 3. arquivo no Storage (o servidor envia e confere antes)
  const caminhoArq = opA.id + '/' + u55(50) + '.json.gz';
  chk(/arquivamento_sem_arquivo/.test(await erroDe(svc('select public.servidor_arquivo_confirmar($1, $2, 100, $3, $4)', [opA.id, caminhoArq, 'a'.repeat(64), J(contagens)]))), 'confirmar sem o arquivo no Storage: recusado');
  // upload do servidor (no Supabase a chave secreta grava no Storage; aqui, o superusuário faz esse papel)
  await db.query(`insert into storage.objects (bucket_id, name) values ('arquivos', $1)`, [caminhoArq]);
  const errado = Object.assign({}, contagens, { posicoes: 7 });
  const div = await erroDe(svc('select public.servidor_arquivo_confirmar($1, $2, 100, $3, $4)', [opA.id, caminhoArq, 'a'.repeat(64), J(errado)]));
  chk(/arquivo_divergente/.test(div), 'contagem do arquivo diferente da do banco: recusado', div);
  chk(await contarOp('posicoes', opA.id) === 8 && !(await db.query('select arquivada_em from public.operacoes where id = $1', [opA.id])).rows[0].arquivada_em, 'recusado: nada foi apagado e a operação não ficou arquivada');
  const semTabela = Object.assign({}, contagens); delete semTabela.fotos;
  chk(/arquivo_divergente/.test(await erroDe(svc('select public.servidor_arquivo_confirmar($1, $2, 100, $3, $4)', [opA.id, caminhoArq, 'a'.repeat(64), J(semTabela)]))), 'arquivo sem uma das tabelas: recusado');
  // 4. confirmar de verdade
  const pendAntes = (await db.query('select count(*)::int n from public.arquivos_pendentes where operacao_id = $1', [opA.id])).rows[0].n;
  const conf = (await svc('select public.servidor_arquivo_confirmar($1, $2, 100, $3, $4) d', [opA.id, caminhoArq, 'b'.repeat(64), J(contagens)])).rows[0].d;
  chk(conf.apagadas.posicoes === 8 && conf.apagadas.participantes === 2, 'confirmar: apaga as linhas da operação', conf.apagadas);
  const sobrou = [];
  for (const t of prep.tabelas.filter((x) => x.apagar && !['app_vinculos', 'permanencia_cursor'].includes(x.tabela))) if (await contarOp(t.tabela, opA.id)) sobrou.push(t.tabela);
  chk(sobrou.length === 0, 'nenhuma linha da operação sobrou nas tabelas do arquivo', sobrou);
  const vl = (await db.query('select participante_id, mensagem_id, condicao from public.vitima_localizacoes where operacao_id = $1', [opA.id])).rows;
  chk(vl.length === 1 && vl[0].participante_id === null && vl[0].mensagem_id === null && vl[0].condicao === 'viva', 'localização de vítima fica no banco (sem o vínculo com participante e mensagem)');
  chk(await contarOp('vitimas', opA.id) === 1, 'ficha de vítima fica no banco');
  chk((await db.query('select count(*)::int n from public.arquivos_pendentes where operacao_id = $1', [opA.id])).rows[0].n === pendAntes, 'nenhum arquivo do Storage foi para a fila de exclusão');
  chk((await db.query(`select count(*)::int n from storage.objects where bucket_id = 'fotos' and name = $1`, [caminhoFoto])).rows[0].n === 1, 'a foto continua no Storage');
  const regArq = (await db.query('select * from public.operacao_arquivos where operacao_id = $1', [opA.id])).rows[0];
  chk(regArq && regArq.resumo.participantes === 2 && regArq.resumo.posicoes === 8 && regArq.instantaneos.dashboard, 'registro do arquivo com resumo da lista e números do dashboard', regArq && regArq.resumo);
  chk(antesB.participantes === await contarOp('participantes', opB.id) && antesB.posicoes === await contarOp('posicoes', opB.id), 'operação ativa não foi tocada');
  // 5. depois do arquivamento
  const dashDepois = await rpc(resp1, 'dashboard_operacao_dados', { p_operacao: opA.id });
  const difs = (a, b, pre = '') => { const out = []; const ka = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const k of ka) { const x = a ? a[k] : undefined, y = b ? b[k] : undefined;
      if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) out.push(...difs(x, y, pre + k + '.'));
      else if (J(x) !== J(y)) out.push(pre + k + ': ' + J(x).slice(0, 80) + ' → ' + J(y).slice(0, 80)); } return out; };
  // mesmo conteúdo, sem depender da ordem das chaves (o banco guarda em jsonb) e sem o horário da consulta
  const canon = (v) => Array.isArray(v) ? v.map(canon) : (v && typeof v === 'object') ? Object.keys(v).filter((k) => k !== 'gerado_em').sort().reduce((o, k) => (o[k] = canon(v[k]), o), {}) : v;
  chk(J(canon(dashDepois)) === J(canon(dashAntes)), 'dashboard da operação: os mesmos números de antes do arquivamento', difs(canon(dashAntes), canon(dashDepois)));
  const estudoDepois = await rpc(resp1, 'estudo_geral', {});
  chk(J(canon(estudoDepois)) === J(canon(JSON.parse(estudoAntes))), 'dashboard geral (estudo_geral): igual ao de antes do arquivamento', difs(canon(JSON.parse(estudoAntes)), canon(estudoDepois)));
  chk((await rpc(resp1, 'estudo_operacao', { p_operacao: opA.id })) !== null, 'estudos da operação: vêm do que foi guardado');
  chk(/operacao_arquivada/.test(await erroDe(rpc(resp1, 'relatorio_operacao', { p_operacao: opA.id }))), 'relatório completo pelo servidor: recusado (o painel lê do arquivo)');
  chk((await como(resp2, `select count(*)::int n from storage.objects where bucket_id = 'arquivos'`)).rows[0].n === 1, 'responsável da equipe lê o arquivo no Storage');
  chk((await como(await usuario('r55@cbm', false), `select count(*)::int n from storage.objects where bucket_id = 'arquivos'`)).rows[0].n === 0, 'quem não é da operação não lê o arquivo');
  chk((await como(resp2, 'select count(*)::int n from public.operacao_arquivos where operacao_id = $1', [opA.id])).rows[0].n === 1, 'responsável da equipe lê o registro do arquivo');
  const relA = opA.id + '/' + u55(60) + '.pdf';
  await como(resp1, `insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [relA]);
  const doc = await rpc(resp1, 'registrar_documento', { p_operacao: opA.id, p_caminho: relA, p_paginas: 2, p_bytes: 900, p_sha256: null, p_tipo: 'imprensa', p_referencia: null });
  chk(doc.tipo === 'imprensa' && await contarOp('diario', opA.id) === 0, 'relatório novo de operação arquivada: guardado, sem recriar o diário no banco');
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_ponto', { p_operacao: opA.id, p_id: null, p_dados: J({ categoria: 'BASE', titulo: 'X', lat: -22.9, lng: -43.2 }) }))), 'operação arquivada continua só leitura');
  chk(/operacao_ja_arquivada/.test(await erroDe(svc('select public.servidor_arquivo_confirmar($1, $2, 100, $3, $4)', [opA.id, caminhoArq, 'b'.repeat(64), J(contagens)]))), 'arquivar de novo: recusado');
  // 6. excluir operação arquivada: os arquivos do Storage saem pela pasta da operação
  await rpc(resp1, 'excluir_operacao', { p_operacao: opA.id });
  const fila = (await db.query('select bucket, caminho from public.arquivos_pendentes where operacao_id = $1 order by bucket', [opA.id])).rows;
  chk(fila.some((x) => x.bucket === 'arquivos' && x.caminho === caminhoArq) && fila.some((x) => x.bucket === 'fotos' && x.caminho === caminhoFoto), 'excluir operação arquivada: o arquivo e a foto entram na fila de exclusão', fila);
  chk((await db.query('select count(*)::int n from public.operacao_arquivos where operacao_id = $1', [opA.id])).rows[0].n === 0, 'excluir operação arquivada: o registro do arquivo sai junto');
  await rpc(resp1, 'excluir_operacao', { p_operacao: opB.id }).catch(() => null);
}

console.log('Mensagens no aplicativo com a tela apagada (migração 056)');
{
  const J = (o) => JSON.stringify(o);
  const op56 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 056', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const app = await usuario(null, true), vizinho = await usuario(null, true);
  const p = await rpc(app, 'ingressar', { p_token: op56.token_civil, p_nome: 'Fabi', p_tipo: 'civil', p_cpf: null, p_telefone: '21998765440' });
  const q = await rpc(vizinho, 'ingressar', { p_token: op56.token_civil, p_nome: 'Gil', p_tipo: 'civil', p_cpf: null, p_telefone: '21998765441' });
  const d = await rpc(app, 'app_dispositivo_registrar', { p_participante: p.participante_id, p_modelo: 'Moto G' });
  const pend = (dd, s) => como(null, 'select public.app_mensagens_pendentes($1, $2) r', [dd, s], 'anon').then((x) => x.rows[0].r);
  chk(J(await pend(d.dispositivo_id, d.segredo)) === '[]', 'sem mensagens: lista vazia');
  const m1 = await rpc(resp1, 'enviar_mensagem', { p_participante: p.participante_id, p_tipo: 'RETORNE', p_texto: '' });
  const m2 = await rpc(resp1, 'enviar_mensagem', { p_participante: p.participante_id, p_tipo: 'PERSONALIZADA', p_texto: 'Volte pela trilha norte' });
  await rpc(resp1, 'enviar_mensagem', { p_participante: q.participante_id, p_tipo: 'PARE', p_texto: '' });
  await rpc(app, 'participante_enviar_mensagem', { p_participante: p.participante_id, p_categoria: 'MENSAGEM', p_texto: 'Estou no rio' });
  const l1 = await pend(d.dispositivo_id, d.segredo);
  chk(l1.length === 2 && l1[0].id === m1.id && l1[1].id === m2.id && l1[1].texto === 'Volte pela trilha norte' && l1[0].tipo === 'RETORNE',
    'o app recebe as mensagens dos bombeiros para este participante, em ordem (sem as de outros nem as que ele mesmo enviou)', l1);
  chk(l1.every((m) => m.remetente_nome && m.criada_em), 'cada mensagem vem com quem enviou e o horário');
  const ent = (await db.query('select count(*)::int n from public.mensagens where id = any($1) and entregue_em is not null', [[m1.id, m2.id]])).rows[0].n;
  chk(ent === 2, 'as mensagens buscadas pelo app ficam como entregues (o painel mostra "entregue")');
  const outra = (await db.query('select entregue_em from public.mensagens where participante_id = $1', [q.participante_id])).rows[0];
  chk(outra.entregue_em === null, 'a mensagem de outro participante não é marcada');
  await rpc(app, 'confirmar_mensagem', { p_mensagem: m1.id, p_resposta: 'CIENTE' });
  const l2 = await pend(d.dispositivo_id, d.segredo);
  chk(l2.length === 1 && l2[0].id === m2.id, 'confirmada no aparelho: sai da lista', l2);
  await db.query(`update public.mensagens set criada_em = now() - interval '13 hours' where id = $1`, [m2.id]);
  chk((await pend(d.dispositivo_id, d.segredo)).length === 0, 'mensagem com mais de 12 h não é mais avisada');
  chk(/aparelho_app_invalido/.test(await erroDe(pend(d.dispositivo_id, 'a'.repeat(64)))), 'segredo errado: recusado');
  chk(/aparelho_app_invalido/.test(await erroDe(pend(d.dispositivo_id, 'curto'))), 'segredo malformado: recusado');
  chk((await como(null, 'select auth.uid() u', [], 'anon')).rows[0].u === null, 'a identidade usada pelo serviço não sobra para a próxima chamada');
  const m3 = await rpc(resp1, 'enviar_mensagem', { p_participante: p.participante_id, p_tipo: 'ATENCAO', p_texto: '' });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: op56.id }).catch(async () => { await db.query(`update public.operacoes set status = 'encerrada', encerrada_em = now() where id = $1`, [op56.id]); });
  const l3 = await pend(d.dispositivo_id, d.segredo);
  chk(Array.isArray(l3) && l3.some((m) => m.id === m3.id), 'operação encerrada: a lista ainda responde (sem erro)', l3);
  await rpc(resp1, 'excluir_operacao', { p_operacao: op56.id }).catch(() => null);
}

console.log('SCI novo: Posto de Comando (migração 057, só acréscimos)');
{
  const J = (o) => JSON.stringify(o);
  const op7 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 057', p_retencao_horas: 0, p_dados: J({ tipo: 'aquatica' }) });
  const funcoesAntes = (await db.query(`select p.proname, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname not like 'sci2\\_%' order by 1, 2`)).rows;
  const est = (d) => rpc(resp1, 'sci2_salvar_estado', { p_operacao: op7.id, p_dados: J(d) });
  const org = (m, uid) => rpc(uid || resp1, 'sci2_organograma', { p_operacao: op7.id, p_mudancas: J(m) });
  const diario = async (padrao) => (await db.query(`select titulo, detalhe from public.diario where operacao_id = $1 and titulo like $2 order by id`, [op7.id, padrao])).rows;

  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'sci2_salvar_estado', { p_operacao: op7.id, p_dados: J({ boletim: 'x' }) }))), 'responsável de fora da operação não mexe no SCI');
  chk((await como(resp2, 'select count(*)::int n from public.sci2_estado where operacao_id = $1', [op7.id])).rows[0].n === 0, 'responsável de fora não lê o SCI da operação');
  chk(/permission denied/.test(await erroDe(como(resp1, `insert into public.sci2_estado (operacao_id) values ($1)`, [op7.id]))), 'escrita direta na tabela: recusada (só pelas funções)');
  const base = await rpc(resp1, 'salvar_ponto', { p_operacao: op7.id, p_id: null, p_dados: J({ categoria: 'BASE', titulo: 'PC Ponte', lat: -25.4, lng: -49.2 }) });
  let s = await est({ comando: { modalidade: 'unificado', instituicoes: ['CBMPR', ' Defesa Civil ', 'CBMPR', ''], pc_ponto_id: base.id, pc_texto: 'PC na ponte', canal_comando: 'Canal 1' } });
  chk(s.comando.modalidade === 'unificado' && J(s.comando.instituicoes.sort()) === J(['CBMPR', 'Defesa Civil']) && s.comando.pc_ponto_id === base.id && !s.estabelecido_em,
    'comando inicial salvo (instituições limpas, sem repetir; PC ligado ao ponto do mapa); ainda não estabelecido', s.comando);
  chk(/dados_invalidos/.test(await erroDe(est({ comando: { modalidade: 'triplo' } }))), 'modalidade desconhecida: recusada');
  chk(/dados_invalidos/.test(await erroDe(est({ comando: { qualquer: 1 } }))), 'campo de comando desconhecido: recusado');
  const outraOp = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 057b', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const pontoFora = await rpc(resp1, 'salvar_ponto', { p_operacao: outraOp.id, p_id: null, p_dados: J({ categoria: 'BASE', titulo: 'Outra', lat: -25, lng: -49 }) });
  chk(/ponto_invalido/.test(await erroDe(est({ comando: { base_ponto_id: pontoFora.id } }))), 'base apontando para ponto de outra operação: recusada');
  s = await est({ estabelecer: true, boletim: 'Busca nos setores 1 e 2.' });
  chk(s.estabelecido_em && s.estabelecido_por_nome === 'Sgt Um' && s.boletim === 'Busca nos setores 1 e 2.' && s.boletim_em, 'SCI estabelecido, com o boletim do CI');
  chk((await diario('SCI · SCI estabelecido')).length === 1 && /Comando unificado/.test((await diario('SCI · SCI estabelecido'))[0].detalhe) && (await diario('SCI · Boletim do CI')).length === 1,
    'estabelecer e o boletim vão para o diário da operação');
  const t0 = s.estabelecido_em;
  s = await est({ estabelecer: true });
  chk(s.estabelecido_em === t0 && (await diario('SCI · SCI estabelecido')).length === 1, 'estabelecer de novo não muda a hora nem duplica o registro');

  // organograma
  chk(/funcao_sci_sem_pai/.test(await erroDe(org([{ id: 'log.sup', ativa: true }]))), 'unidade sem a seção ativa: recusada');
  chk(/funcao_sci_invalida/.test(await erroDe(org([{ id: 'chefe.geral', ativa: true }]))), 'função fora do catálogo: recusada');
  chk(/dados_invalidos/.test(await erroDe(org([{ id: 'ops', ativa: false }]))), 'Operações não desativa');
  chk(/funcao_sci_invalida/.test(await erroDe(org([{ id: 'adm', nome: 'Ten X' }]))), 'designar em função não ativada: recusado');
  chk((await org([{ id: 'ops.espera', ativa: true }])).organograma.ativas['ops.espera'], 'unidade de Operações ativa sem precisar ativar Operações (sempre ativa)');
  s = await org([{ id: 'seg', ativa: true, nome: ' Sgt   Lima ' }, { id: 'log', ativa: true }, { id: 'log.apoio', ativa: true }, { id: 'log.sup', ativa: true, nome: 'Cb Dias' }, { id: 'ops', nome: 'Ten Souza' }]);
  const a = s.organograma.ativas;
  chk(a.seg.nome === 'Sgt Lima' && a.log && a['log.apoio'] && a['log.sup'].nome === 'Cb Dias' && a.ops.nome === 'Ten Souza', 'staff, seção, setor e unidade ativados e designados', a);
  const dono = (await db.query('select responsavel_id from public.operacoes where id = $1', [op7.id])).rows[0].responsavel_id;
  chk(/responsavel_fora_da_operacao/.test(await erroDe(org([{ id: 'seg', user_id: resp2 }]))), 'ligar a função a quem não é responsável da operação: recusado');
  chk((await org([{ id: 'seg', user_id: dono }])).organograma.ativas.seg.user_id === dono, 'função ligada à conta de um responsável da operação');
  s = await org([{ id: 'log', ativa: false }]);
  chk(!s.organograma.ativas.log && !s.organograma.ativas['log.apoio'] && !s.organograma.ativas['log.sup'] && s.organograma.ativas.seg, 'desativar a Logística leva o setor e a unidade; o resto fica');
  chk((await diario('SCI · Desativada: Seção de Logística%')).length === 1 && (await diario('SCI · Ativada: Oficial de Segurança')).length === 1, 'ativações e desativações no diário');
  const g = await rpc(resp1, 'salvar_grupo', { p_operacao: op7.id, p_id: null, p_dados: J({ nome: 'Alfa', cor: '#2563eb' }) });
  chk((await org([{ equipe: g.id, tipo: 'ft' }])).organograma.equipes[g.id] === 'ft', 'tipo da equipe no organograma (Força-Tarefa)');
  chk(/dados_invalidos/.test(await erroDe(org([{ equipe: g.id, tipo: 'tropa' }]))), 'tipo de equipe desconhecido: recusado');

  // informações iniciais
  const inf = await rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: null, p_dados: J({ texto: '2 pessoas caíram da ponte', fonte: 'COPOM' }) });
  chk(inf.confirmada_em === null && inf.fonte === 'COPOM', 'informação nasce NÃO CONFIRMADA, com a fonte');
  chk(/texto_obrigatorio/.test(await erroDe(rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: null, p_dados: J({ texto: '  ' }) }))), 'informação sem texto: recusada');
  chk(/data_invalida/.test(await erroDe(rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: null, p_dados: J({ texto: 'x', recebida_em: new Date(Date.now() + 3600e3).toISOString() }) }))), 'informação no futuro: recusada');
  chk((await rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: inf.id, p_dados: J({ confirmar: true }) })).confirmada_por_nome === 'Sgt Um', 'informação confirmada');
  const inf2 = await rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: null, p_dados: J({ texto: 'Carro no rio' }) });
  chk(/motivo_obrigatorio/.test(await erroDe(rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: inf2.id, p_dados: J({ descartar: '' }) }))), 'descartar sem motivo: recusado');
  chk((await rpc(resp1, 'sci2_informacao', { p_operacao: op7.id, p_id: inf2.id, p_dados: J({ descartar: 'trote' }) })).descartada_motivo === 'trote', 'informação descartada com motivo (fica no histórico)');

  // períodos
  const ini = new Date(), fim = new Date(Date.now() + 12 * 3600e3);
  const p1 = await rpc(resp1, 'sci2_periodo', { p_operacao: op7.id, p_id: null, p_dados: J({ inicio: ini.toISOString(), fim: fim.toISOString(), objetivos: [{ texto: 'Varrer setores 1 e 2' }, { texto: 'Leitura do rio a cada 30 min', estado: 'em_curso' }] }) });
  chk(p1.numero === 1 && p1.objetivos.length === 2 && p1.objetivos[0].estado === 'pendente', 'período 1 com objetivos (estado padrão: pendente)');
  chk(/periodo_invalido/.test(await erroDe(rpc(resp1, 'sci2_periodo', { p_operacao: op7.id, p_id: null, p_dados: J({ inicio: fim.toISOString(), fim: ini.toISOString() }) }))), 'fim antes do início: recusado');
  const p1b = await rpc(resp1, 'sci2_periodo', { p_operacao: op7.id, p_id: p1.id, p_dados: J({ objetivos: [{ texto: 'Varrer setores 1 e 2', estado: 'cumprido' }] }) });
  chk(p1b.objetivos[0].estado === 'cumprido' && p1b.numero === 1, 'objetivo marcado como cumprido');
  chk((await rpc(resp1, 'sci2_periodo', { p_operacao: op7.id, p_id: null, p_dados: J({ inicio: fim.toISOString(), fim: new Date(fim.getTime() + 12 * 3600e3).toISOString() }) })).numero === 2, 'próximo período recebe o número 2');

  // vítimas: plotada → remoção → ACV → entregue
  const anV = await usuario(null, true);
  const pV = await rpc(anV, 'ingressar', { p_token: op7.token_civil, p_nome: 'Gabi', p_tipo: 'civil', p_cpf: null, p_telefone: '21998765450' });
  await rpc(anV, 'participante_registrar_vitima', { p_participante: pV.participante_id, p_condicao: 'viva', p_lat: -25.41, p_lng: -49.21, p_precisao: 8, p_posicao_em: new Date().toISOString(), p_client_id: '57575757-0000-4000-8000-000000000001' });
  const loc = (await db.query('select id from public.vitima_localizacoes where operacao_id = $1', [op7.id])).rows[0].id;
  const vit = (id, d) => rpc(resp1, 'sci2_vitima', { p_operacao: op7.id, p_id: id, p_dados: J(d) });
  let v1 = await vit(null, { localizacao_id: loc });
  chk(v1.numero === 1 && v1.fase === 'plotada' && v1.condicao === 'viva' && v1.localizacao_id === loc, 'vítima encontrada no mapa entra no quadro como V-01, plotada, com a condição do registro');
  chk(/localizacao_ja_no_quadro/.test(await erroDe(vit(null, { localizacao_id: loc }))), 'a mesma vítima encontrada não entra duas vezes');
  chk(/vitima_sci_sem_equipe/.test(await erroDe(vit(v1.id, { fase: 'remocao' }))), 'iniciar remoção sem equipe: recusado');
  v1 = await vit(v1.id, { fase: 'remocao', equipe_grupo_id: g.id });
  chk(v1.fase === 'remocao' && v1.equipe_nome === 'Alfa' && v1.remocao_em, 'em remoção pela equipe Alfa (bloqueada)');
  const g2 = await rpc(resp1, 'salvar_grupo', { p_operacao: op7.id, p_id: null, p_dados: J({ nome: 'Bravo' }) });
  chk(/vitima_sci_bloqueada/.test(await erroDe(vit(v1.id, { fase: 'remocao', equipe_grupo_id: g2.id }))), 'trocar a equipe durante a remoção: recusado (precisa liberar antes)');
  chk(/vitima_sci_fase_invalida/.test(await erroDe(vit(v1.id, { fase: 'plotada' }))), 'voltar de fase: recusado (só liberando o bloqueio)');
  const lib = await vit(v1.id, { liberar: true });
  chk(lib.fase === 'plotada' && lib.equipe_grupo_id === null, 'liberar o bloqueio: volta a aguardar equipe');
  v1 = await vit(v1.id, { fase: 'remocao', equipe_grupo_id: g2.id });
  v1 = await vit(v1.id, { fase: 'acv' });
  chk(v1.fase === 'acv' && v1.acv_em && v1.equipe_nome === 'Bravo', 'check-in na ACV');
  chk(/vitima_sci_sem_destino/.test(await erroDe(vit(v1.id, { fase: 'entregue' }))), 'entregar sem destino: recusado');
  v1 = await vit(v1.id, { fase: 'entregue', destino: 'SAMU – HU' });
  chk(v1.fase === 'entregue' && v1.entregue_em && v1.destino === 'SAMU – HU', 'entregue ao SAMU');
  const v2 = await vit(null, { fase: 'acv', condicao: 'viva', observacao: 'chegou sem fita' });
  chk(v2.numero === 2 && v2.fase === 'acv' && v2.acv_em && v2.localizacao_id === null, 'chegou na ACV sem plotagem: V-02 direto na ACV');
  const dv = await diario('SCI · V-01%');
  chk(['SCI · V-01 no quadro de vítimas', 'SCI · V-01 em remoção', 'SCI · V-01: bloqueio liberado', 'SCI · V-01 check-in na ACV', 'SCI · V-01 entregue'].every((x) => dv.some((d) => d.titulo === x)),
    'cada passo da vítima vai para o diário', dv.map((d) => d.titulo));

  // só acréscimos: a migração só cria objetos sci2_ e rodá-la de novo não muda nenhuma função de fora
  const sql57 = ler('supabase/migracoes/057_sci_posto_comando.sql').replace(/--[^\n]*/g, '');
  const criadas = [...sql57.matchAll(/create\s+(?:or\s+replace\s+)?(?:function|table(?:\s+if\s+not\s+exists)?|index(?:\s+if\s+not\s+exists)?)\s+(?:public\.)?([a-z0-9_]+)/gi)].map((m) => m[1]);
  const alteradas = [...sql57.matchAll(/alter\s+table\s+public\.([a-z0-9_]+)/gi)].map((m) => m[1]);
  chk(criadas.length >= 12 && criadas.every((n) => n.startsWith('sci2_')) && alteradas.length === 0, 'a 057 só cria objetos com o prefixo sci2_ e não altera tabela existente', criadas.filter((n) => !n.startsWith('sci2_')));
  await db.exec(ler('supabase/migracoes/057_sci_posto_comando.sql'));
  const funcoesDepois = (await db.query(`select p.proname, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname not like 'sci2\\_%' order by 1, 2`)).rows;
  chk(J(funcoesAntes) === J(funcoesDepois), 'rodar a 057 de novo (e usar o SCI novo) não muda nenhuma função de fora do sci2_');
  const gatilhos = (await db.query(`select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and t.tgname like '%sci2%'`)).rows;
  chk(gatilhos.every((x) => x.relname.startsWith('sci2_')), 'gatilhos novos só nas tabelas novas', gatilhos);

  // operação encerrada: só leitura; arquivar e excluir continuam funcionando
  await rpc(resp1, 'encerrar_operacao', { p_operacao: op7.id });
  chk(/operacao_encerrada/.test(await erroDe(est({ boletim: 'depois' }))), 'operação encerrada: SCI só para consulta');
  chk((await como(resp1, 'select count(*)::int n from public.sci2_vitimas where operacao_id = $1', [op7.id])).rows[0].n === 2, 'quadro de vítimas continua legível depois de encerrar');
  chk((await db.query(`select count(*)::int n from public.arquivo_tabelas() where tabela like 'sci2\\_%' and apagar`)).rows[0].n === 5, 'as tabelas do SCI (as 4 da 057 e a de recursos da 080) entram no arquivamento da operação (migração 055) sozinhas');
  await rpc(resp1, 'excluir_operacao', { p_operacao: op7.id });
  chk((await db.query(`select (select count(*) from public.sci2_estado where operacao_id = $1) + (select count(*) from public.sci2_vitimas where operacao_id = $1)
    + (select count(*) from public.sci2_periodos where operacao_id = $1) + (select count(*) from public.sci2_informacoes where operacao_id = $1) n`, [op7.id])).rows[0].n == 0,
    'excluir a operação leva o SCI dela junto');
  await rpc(resp1, 'excluir_operacao', { p_operacao: outraOp.id }).catch(() => null);
}

// 058 — localização do responsável sem gravar a trilha (só acréscimo)
{
  const op58 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 058', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const r58 = await rpc(resp1, 'entrar_como_responsavel', { p_operacao: op58.id });
  const agora = Date.now();
  const trilha = async () => (await db.query(`select count(*)::int n from public.posicoes where participante_id = $1`, [r58.id])).rows[0].n;
  const ultima = async () => (await db.query(`select ultima_lat, ultima_lng, ultima_precisao, ultima_posicao_em, rastreando from public.participantes where id = $1`, [r58.id])).rows[0];
  const nova = await rpc(resp1, 'responsavel_posicao_atual', { p_participante: r58.id, p_lat: -25.43, p_lng: -49.27, p_precisao: 9, p_registrado_em: new Date(agora - 5000).toISOString() });
  chk(nova.status === 'ativa', 'o responsável atualiza a própria posição', nova);
  let u = await ultima();
  chk(Number(u.ultima_lat) === -25.43 && Number(u.ultima_lng) === -49.27 && Number(u.ultima_precisao) === 9 && u.rastreando === true, 'a última posição do responsável é gravada');
  chk((await trilha()) === 0, 'a posição atual NÃO grava pontos na trilha (posicoes)');
  await rpc(resp1, 'responsavel_posicao_atual', { p_participante: r58.id, p_lat: -25.5, p_lng: -49.5, p_precisao: 5, p_registrado_em: new Date(agora - 60000).toISOString() });
  u = await ultima();
  chk(Number(u.ultima_lat) === -25.43, 'leitura mais antiga que a última gravada não a substitui');
  await rpc(resp1, 'responsavel_posicao_atual', { p_participante: r58.id, p_lat: -25.44, p_lng: -49.28, p_precisao: 6, p_registrado_em: new Date(agora + 3600e3).toISOString() });
  u = await ultima();
  chk(new Date(u.ultima_posicao_em).getTime() <= Date.now() + 1000, 'hora no futuro é limitada ao agora (relógio do aparelho adiantado)');
  chk((await rpc(resp2, 'responsavel_posicao_atual', { p_participante: r58.id, p_lat: 1, p_lng: 1 })).status === 'inexistente', 'outro responsável não atualiza a posição deste');
  chk((await rpc(anA, 'responsavel_posicao_atual', { p_participante: pA.participante_id, p_lat: 1, p_lng: 1 })).status === 'inexistente', 'participante de campo (não responsável) não usa esta função');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'responsavel_posicao_atual', { p_participante: r58.id, p_lat: 95, p_lng: 1 }))), 'latitude inválida é recusada');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: op58.id });
  chk((await rpc(resp1, 'responsavel_posicao_atual', { p_participante: r58.id, p_lat: -25.4, p_lng: -49.2 })).status === 'encerrada', 'operação encerrada: a posição atual não é mais atualizada');
  chk((await trilha()) === 0, 'depois de tudo, a trilha continua sem pontos');
}

// ---------- Migração 059: cenário da operação (estimativa geral, sem vítima) ----------
console.log('\nCenário da operação (estimativa geral, sem vítima) — migração 059');
{
  const opG = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP CENARIO GERAL', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const d = (m) => m / 111194.93;
  const circ = (nome, lat) => rpc(resp1, 'salvar_setor', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome, forma: 'circulo', centro_lat: lat, centro_lng: -49.2, raio_m: 200 }) });
  const sN = await circ('Norte', -25.40), sS = await circ('Sul', -25.40 - d(2000)), sL = await circ('Leste', -25.40 + d(4000));
  const dadosG = (itens, fora, just, extra) => JSON.stringify(Object.assign({ justificativa: just, poa_fora: fora,
    setores: itens.map(([s, poa]) => ({ setor_id: s.id, poa, justificativa: '' })) }, extra || {}));
  const salvarG = (itens, fora, just, extra, uid) => rpc(uid || resp1, 'cenario_geral_salvar_rascunho', { p_operacao: opG.id, p_dados: dadosG(itens, fora, just, extra) });
  const geraisDe = async () => (await db.query(`select id, numero, estado, base_numero, origem_poa, missao_id, poa_fora from public.busca_cenarios where operacao_id = $1 and vitima_id is null order by numero`, [opG.id])).rows;
  const just = 'Área de avaria: maior chance no norte, pela última direção conhecida';

  console.log('  estimativa sem vítima');
  chk(/sem_permissao/.test(await erroDe(salvarG([[sN, 0.5]], 0.5, just, null, resp2))), 'responsável de outra operação não faz a estimativa desta');
  const g1 = await salvarG([[sN, 0.5], [sS, 0.3]], 0.2, just);
  chk(g1.cenario.vitima_id === null && g1.cenario.estado === 'rascunho' && g1.cenario.numero === 1 && g1.setores.length === 2, 'estimativa da operação: rascunho sem vítima, versão 1, com os setores');
  const g1b = await salvarG([[sN, 0.4], [sS, 0.3], [sL, 0.1]], 0.2, just, { atualizado_em: g1.cenario.atualizado_em });
  chk(g1b.cenario.id === g1.cenario.id && g1b.setores.length === 3, 'salvar de novo atualiza o mesmo rascunho (só um por operação)');
  chk(/cenario_versao_desatualizada/.test(await erroDe(salvarG([[sN, 0.1]], 0.9, just, { atualizado_em: g1.cenario.atualizado_em }))), 'rascunho mudou por outra gravação: recusado');
  chk(/cenario_poa_acima_de_100/.test(await erroDe(salvarG([[sN, 0.5], [sS, 0.3]], 0.3, just, { atualizado_em: g1b.cenario.atualizado_em }))), 'setores + fora da área acima de 100%: recusado ao salvar');
  const soma80 = await salvarG([[sN, 0.5], [sS, 0.3]], 0.1, just, { atualizado_em: g1b.cenario.atualizado_em });
  chk(/cenario_soma_diferente_de_100/.test(await erroDe(rpc(resp1, 'cenario_aprovar', { p_cenario: soma80.cenario.id }))), 'setores + fora da área = 90%: aprovação recusada');
  const g2 = await salvarG([[sN, 0.4], [sS, 0.4]], 0.2, just, { atualizado_em: soma80.cenario.atualizado_em });
  const ap1 = await rpc(resp1, 'cenario_aprovar', { p_cenario: g2.cenario.id, p_revisao: g2.cenario.atualizado_em });
  chk(ap1.cenario.estado === 'aprovada' && ap1.cenario.numero === 1 && ap1.cenario.vitima_id === null, 'aprovada: versão 1 da operação, sem vítima');
  const diarioG = (await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and categoria = 'operacao' and tipo = 'cenario_aprovado' and titulo like 'Estimativa geral%'`, [opG.id])).rows[0].n;
  chk(diarioG === 1, 'a aprovação da estimativa entra no diário (categoria operação)', diarioG);

  console.log('  vítima e operação numeram separado');
  const vit = await rpc(resp1, 'salvar_vitima', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome: 'Lia' }) });
  const rv = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vit.id, p_dados: dadosG([[sS, 0.6]], 0.4, 'Lia: trilha para o sul') });
  chk(rv.cenario.vitima_id === vit.id && rv.cenario.numero === 1, 'cenário da vítima começa na versão 1, sem contar a estimativa da operação');
  const apv = await rpc(resp1, 'cenario_aprovar', { p_cenario: rv.cenario.id });
  chk(apv.cenario.numero === 1 && apv.cenario.estado === 'aprovada', 'vítima aprovada na versão 1');
  const g3 = await salvarG([[sN, 0.4], [sS, 0.4]], 0.2, 'Segunda versão da estimativa: sem vestígios ao norte', null);
  chk(g3.cenario.id !== g1.cenario.id && g3.cenario.numero === 2, 'nova estimativa da operação: versão 2 (sem mexer na versão 1)');
  const ap2 = await rpc(resp1, 'cenario_aprovar', { p_cenario: g3.cenario.id, p_revisao: g3.cenario.atualizado_em });
  chk(ap2.cenario.numero === 2 && (await geraisDe()).length === 2, 'versão 2 aprovada; a operação tem duas versões gerais');
  chk(/dados_invalidos|cenario_imutavel_aprovado/.test(await erroDe(db.query(`update public.busca_cenarios set vitima_id = $1 where id = $2`, [vit.id, ap2.cenario.id]))), 'versão aprovada não passa para outra vítima (nem para a operação)');

  console.log('  busca negativa atualiza a estimativa da operação');
  const criarM = (extra) => rpc(resp1, 'busca_missao_criar', { p_operacao: opG.id, p_dados: JSON.stringify(Object.assign({ setor_id: sN.id, equipe: 'Equipe 1', metodo: 'A pé, em linha', pod: 0.6, pod_base: 'Varredura em linha', vitima_id: null }, extra || {})) });
  const mg = (await criarM({ chave_cliente: 'geral-1' })).missao;
  const res = await rpc(resp1, 'busca_missao_resultado', { p_missao: mg.id, p_dados: JSON.stringify({ resultado: 'nao_localizado' }) });
  chk(res.missao.calculo_estado === 'aplicado', 'missão sem vítima, negativa: cálculo aplicado', res.missao.calculo_estado);
  const gerais = await geraisDe();
  const nova = gerais[gerais.length - 1];
  const pN = Number((await db.query(`select poa from public.busca_cenario_setores where cenario_id = $1 and setor_nome = 'Norte'`, [nova.id])).rows[0].poa);
  // Norte 40% × (1 − 0,6) = 0,16 ; Sul 0,40 ; fora 0,20 ; Z = 0,76
  chk(gerais.length === 3 && nova.numero === 3 && nova.origem_poa === 'calculo_pos_busca' && nova.missao_id === mg.id, 'a estimativa da operação ganhou a versão 3 (origem: busca negativa)');
  chk(Math.abs(pN - 0.16 / 0.76) < 1e-5, 'Norte 21,05% = 0,4 × 0,4 ÷ 0,76 (r = p × (1 − q); p\' = r ÷ Σr)', pN);
  chk(Math.abs(Number(nova.poa_fora) - 0.2 / 0.76) < 1e-5, '"Fora da área" recalculado: 26,32%, soma fecha em 100%');
  chk((await db.query(`select count(*)::int n from public.busca_missao_efeitos where missao_id = $1 and vitima_id is null`, [mg.id])).rows[0].n === 1, 'o efeito da missão fica guardado com vítima nula (operação inteira)');
  chk((await db.query(`select count(*)::int n from public.busca_cenarios where vitima_id = $1`, [vit.id])).rows[0].n === 1, 'a vítima Lia não tem setor Norte no cenário: nenhuma versão nova dela');
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and categoria = 'operacao' and tipo = 'cenario_pos_busca'`, [opG.id])).rows[0].n === 1, 'a atualização da estimativa entra no diário');
}

// ---------- Migração 060: arquivar operação com POA aprovado ----------
console.log('\nArquivamento de operação com cenário aprovado — migração 060');
{
  const svc060 = (sql, params) => como(null, sql, params, 'service_role');
  const opC = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP ARQ CENARIO', p_retencao_horas: 24, p_dados: JSON.stringify({ tipo: 'terrestre' }) });
  const setorC = await rpc(resp1, 'salvar_setor', { p_operacao: opC.id, p_id: null, p_dados: JSON.stringify({ nome: 'Norte', forma: 'circulo', centro_lat: -25.4, centro_lng: -49.2, raio_m: 200 }) });
  const vitC = await rpc(resp1, 'salvar_vitima', { p_operacao: opC.id, p_id: null, p_dados: JSON.stringify({ nome: 'Ana' }) });
  const rascC = await rpc(resp1, 'cenario_salvar_rascunho', { p_vitima: vitC.id, p_dados: JSON.stringify({ justificativa: 'Trilha do norte, última vez vista ali', setores: [{ setor_id: setorC.id, poa: 0.5 }] }) });
  const apC = await rpc(resp1, 'cenario_aprovar', { p_cenario: rascC.cenario.id });
  chk(apC.cenario.estado === 'aprovada', 'operação com POA aprovado (o caso que não arquivava)');
  chk(/cenario_imutavel_aprovado/.test(await erroDe(db.query(`delete from public.busca_cenarios where id = $1`, [apC.cenario.id]))), 'fora do arquivamento, cenário aprovado continua sem poder ser apagado');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opC.id });
  const prepC = (await svc060('select public.servidor_arquivo_preparar($1) d', [opC.id])).rows[0].d;
  const totC = Object.fromEntries(prepC.tabelas.map((t) => [t.tabela, Number(t.total)]));
  chk(totC.busca_cenarios === 1 && totC.busca_cenario_setores === 1, 'o arquivo leva o cenário e os setores', totC);
  const caminhoC = opC.id + '/22222222-2222-4222-8222-222222222222.json.gz';
  await db.query(`insert into storage.objects (bucket_id, name) values ('arquivos', $1)`, [caminhoC]);
  const exportadoC = {};
  for (const t of prepC.tabelas) {
    exportadoC[t.tabela] = (await svc060('select public.servidor_arquivo_tabela($1, $2, 0, 5000) d', [opC.id, t.tabela])).rows[0].d;
  }
  const contC = Object.fromEntries(Object.entries(exportadoC).map(([k, v]) => [k, v.length]));
  const dC = (await svc060('select public.servidor_arquivo_confirmar($1, $2, 100, $3, $4) d', [opC.id, caminhoC, 'c'.repeat(64), JSON.stringify(contC)]).catch((e) => ({ erro: e.message }))).rows?.[0]?.d;
  chk(dC && !dC.erro, 'arquivar a operação com POA aprovado: confirmado', dC || (await erroDe(svc060('select 1'))));
  chk((await db.query(`select count(*)::int n from public.busca_cenarios where operacao_id = $1`, [opC.id])).rows[0].n === 0, 'depois do arquivamento, os cenários saem do banco (uma linha de operação, como antes)');
  chk((await db.query(`select count(*)::int n from public.busca_cenario_setores where operacao_id = $1`, [opC.id])).rows[0].n === 0, 'os setores do cenário também saem');
  chk((await db.query(`select count(*)::int n from public.vitimas where operacao_id = $1`, [opC.id])).rows[0].n === 1, 'vítimas ficam no banco (como antes)');
}

// --- Áreas proibidas (migração 061) ---
console.log('\nÁreas proibidas: desenhar, editar, excluir e encerrada');
const opAP = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP AREAS PROIBIDAS', p_retencao_horas: 0 });
const quadrado = [[-25.40, -49.30], [-25.40, -49.28], [-25.42, -49.28], [-25.42, -49.30]];
const areaAP = await rpc(resp1, 'salvar_area_proibida', { p_operacao: opAP.id, p_id: null, p_dados: JSON.stringify({ nome: 'Mina desativada', pontos: quadrado, motivo: 'Risco de desabamento' }) });
chk(areaAP && areaAP.id && areaAP.nome === 'Mina desativada' && Array.isArray(areaAP.pontos), 'responsável cria área proibida (polígono)', areaAP);
chk(/./.test(await erroDe(rpc(resp1, 'salvar_area_proibida', { p_operacao: opAP.id, p_id: null, p_dados: JSON.stringify({ nome: 'Dois pontos', pontos: [[-25.4, -49.3], [-25.41, -49.31]] }) }))), 'área com menos de 3 vértices é recusada');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_area_proibida', { p_operacao: opAP.id, p_id: null, p_dados: JSON.stringify({ nome: 'Intrusa', pontos: quadrado }) }))), 'responsável de outra operação não cria área aqui');
const editadaAP = await rpc(resp1, 'salvar_area_proibida', { p_operacao: opAP.id, p_id: areaAP.id, p_dados: JSON.stringify({ motivo: 'Interditada pela Defesa Civil' }) });
chk(editadaAP.motivo === 'Interditada pela Defesa Civil' && editadaAP.nome === 'Mina desativada', 'editar só o motivo mantém o nome e o polígono', editadaAP);
chk(/./.test(await erroDe(como(resp1, `insert into public.areas_proibidas (operacao_id, nome, pontos, criado_por_nome) values ($1, 'Direta', $2, 'x')`, [opAP.id, JSON.stringify(quadrado)]))), 'gravação direta na tabela é recusada (só pela RPC)');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'excluir_area_proibida', { p_id: areaAP.id }))), 'quem não desenhou nem administra a operação não exclui');
await rpc(resp1, 'encerrar_operacao', { p_operacao: opAP.id });
chk(/./.test(await erroDe(rpc(resp1, 'salvar_area_proibida', { p_operacao: opAP.id, p_id: null, p_dados: JSON.stringify({ nome: 'Depois', pontos: quadrado }) }))), 'operação encerrada: não cria área');
chk((await db.query(`select count(*)::int n from public.areas_proibidas where operacao_id = $1`, [opAP.id])).rows[0].n === 1, 'operação encerrada: a área continua no banco (só leitura)');

// --- Último local visto por vítima (migração 062) ---
console.log('\nÚltimo local visto (ULV) na ficha da vítima');
const opU = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP ULV', p_retencao_horas: 0 });
const vitU = await rpc(resp1, 'salvar_vitima', { p_operacao: opU.id, p_id: null, p_dados: JSON.stringify({ nome: 'Ana' }) });
const ulvOk = await rpc(resp1, 'definir_ulv_vitima', { p_vitima: vitU.id, p_lat: -25.4281, p_lng: -49.3205, p_descricao: 'Visto saindo da casa' });
chk(ulvOk.ulv_lat === -25.4281 && ulvOk.ulv_lng === -49.3205 && ulvOk.ulv_descricao === 'Visto saindo da casa' && ulvOk.ulv_em, 'responsável cadastra o último local visto na ficha', ulvOk);
chk(/posicao_invalida/.test(await erroDe(rpc(resp1, 'definir_ulv_vitima', { p_vitima: vitU.id, p_lat: -25.4, p_lng: null, p_descricao: '' }))), 'só latitude (sem longitude) é recusado');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'definir_ulv_vitima', { p_vitima: vitU.id, p_lat: -25.4, p_lng: -49.3, p_descricao: '' }))), 'responsável de outra operação não altera o ULV');
const est1 = (await db.query(`select public.estudo_vitimas($1, true) as j`, [opU.id])).rows[0].j;
chk(est1[0].ulv && est1[0].ulv.lat === -25.4281, 'estudo da operação mostra o ULV da vítima', est1[0]);
chk(est1[0].distancia_km === null, 'sem localização da vítima, a distância não é calculada (ainda)', est1[0]);
const tirado = await rpc(resp1, 'definir_ulv_vitima', { p_vitima: vitU.id, p_lat: null, p_lng: null, p_descricao: '' });
chk(tirado.ulv_lat === null && tirado.ulv_em === null, 'tirar o último local visto zera os campos', tirado);
await rpc(resp1, 'encerrar_operacao', { p_operacao: opU.id });
chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'definir_ulv_vitima', { p_vitima: vitU.id, p_lat: -25.4, p_lng: -49.3, p_descricao: '' }))), 'operação encerrada: o ULV não muda');

// --- Ponto de interesse concluído (migração 064) ---
console.log('\nPonto concluído');
const opPC = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP PONTO CONCLUIDO', p_retencao_horas: 0 });
const pontoPC = await rpc(resp1, 'salvar_ponto', { p_operacao: opPC.id, p_id: null, p_dados: JSON.stringify({ categoria: 'VESTIGIO', titulo: 'Chinelo na margem', lat: -25.43, lng: -49.27 }) });
const concl = await rpc(resp1, 'marcar_ponto_concluido', { p_operacao: opPC.id, p_id: pontoPC.id, p_concluido: true });
chk(concl.concluido_em && concl.concluido_por_nome === 'Sgt Um', 'responsável marca o ponto como concluído (com quem e quando)', concl);
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'marcar_ponto_concluido', { p_operacao: opPC.id, p_id: pontoPC.id, p_concluido: false }))), 'quem não administra a operação não muda o concluído');
const reaberto = await rpc(resp1, 'marcar_ponto_concluido', { p_operacao: opPC.id, p_id: pontoPC.id, p_concluido: false });
chk(reaberto.concluido_em === null && reaberto.concluido_por_nome === null, 'reabrir limpa o concluído', reaberto);
await rpc(resp1, 'encerrar_operacao', { p_operacao: opPC.id });
chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'marcar_ponto_concluido', { p_operacao: opPC.id, p_id: pontoPC.id, p_concluido: true }))), 'operação encerrada: o concluído não muda');

// --- Mapa do participante (migração 065) ---
console.log('\nMapa do participante: público e privado, áreas proibidas e trilhas da equipe');
const opM = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP MAPA PARTICIPANTE', p_retencao_horas: 0 });
const anM1 = await usuario(null, true), anM2 = await usuario(null, true);
const pm1 = await rpc(anM1, 'ingressar', { p_token: opM.token_civil, p_nome: 'Paulo', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
const pm2 = await rpc(anM2, 'ingressar', { p_token: opM.token_civil, p_nome: 'Rita', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
const mkSetor = (d) => rpc(resp1, 'salvar_setor', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify(Object.assign({ forma: 'circulo', centro_lat: -25.43, centro_lng: -49.27, raio_m: 200 }, d)) });
const sPub = await mkSetor({ nome: 'Público', visibilidade: 'publico' });
const sPriv = await mkSetor({ nome: 'Privado de ninguém' });
const sDele = await mkSetor({ nome: 'Atribuído ao Paulo', participante_id: pm1.participante_id });
chk(sPub.visibilidade === 'publico' && sPriv.visibilidade === null, 'setor guarda a visibilidade (vazio = privado)', [sPub.visibilidade, sPriv.visibilidade]);
chk(/dados_invalidos/.test(await erroDe(mkSetor({ nome: 'X', visibilidade: 'talvez' }))), 'visibilidade inválida é recusada');
const m1 = await rpc(anM1, 'mapa_do_participante', { p_participante: pm1.participante_id });
const m2 = await rpc(anM2, 'mapa_do_participante', { p_participante: pm2.participante_id });
chk(m1.setores.map((x) => x.nome).sort().join() === 'Atribuído ao Paulo,Público', 'participante vê o setor público e o atribuído a ele (não o privado dos outros)', m1.setores.map((x) => x.nome));
chk(m1.setores.find((x) => x.nome === 'Atribuído ao Paulo').meu === true && m1.setores.find((x) => x.nome === 'Público').meu === false, 'só o atribuído é "meu"');
chk(m2.setores.length === 1 && m2.setores[0].nome === 'Público', 'outro participante vê só o público', m2.setores.map((x) => x.nome));
const mkPonto = (d) => rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify(Object.assign({ lat: -25.43, lng: -49.27 }, d)) });
const ptRisco = await mkPonto({ categoria: 'RISCO', titulo: 'Risco (padrão público)' });
const ptPriv = await mkPonto({ categoria: 'VESTIGIO', titulo: 'Vestígio privado' });
const ptPub = await mkPonto({ categoria: 'VESTIGIO', titulo: 'Vestígio público', visibilidade: 'publico' });
const ptEnv = await mkPonto({ categoria: 'VESTIGIO', titulo: 'Vestígio enviado ao Paulo' });
await db.query(`insert into public.destinos (operacao_id, participante_id, nome, lat, lng, ponto_id, enviado_por_nome) values ($1, $2, 'Vestígio enviado ao Paulo', -25.43, -49.27, $3, 'Sgt Um')`, [opM.id, pm1.participante_id, ptEnv.id]);
const m1b = await rpc(anM1, 'mapa_do_participante', { p_participante: pm1.participante_id });
const m2b = await rpc(anM2, 'mapa_do_participante', { p_participante: pm2.participante_id });
chk(m1b.pontos.map((x) => x.titulo).sort().join('|') === 'Risco (padrão público)|Vestígio enviado ao Paulo|Vestígio público', 'participante vê pontos públicos, o risco padrão e o que recebeu', m1b.pontos.map((x) => x.titulo));
chk(m2b.pontos.map((x) => x.titulo).sort().join('|') === 'Risco (padrão público)|Vestígio público', 'outro participante não vê o ponto privado enviado ao Paulo', m2b.pontos.map((x) => x.titulo));
await rpc(resp1, 'salvar_area_proibida', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ nome: 'Pedreira', pontos: [[-25.40, -49.30], [-25.40, -49.28], [-25.42, -49.28]], motivo: 'Desabamento' }) });
const m1c = await rpc(anM1, 'mapa_do_participante', { p_participante: pm1.participante_id });
chk(m1c.areas_proibidas.length === 1 && m1c.areas_proibidas[0].nome === 'Pedreira', 'todos os participantes veem as áreas proibidas', m1c.areas_proibidas);
const vez = (n) => Array.from({ length: n }, (_, i) => `('${opM.id}', '${pm2.participante_id}', gen_random_uuid(), ${-25.43 + i * 0.0002}, -49.27, 8, now() - interval '${60 - i} minutes', now())`).join(',');
await db.query(`insert into public.posicoes (operacao_id, participante_id, client_id, lat, lng, precisao, registrado_em, recebido_em) values ${vez(10)}`);
await db.query(`insert into public.posicoes (operacao_id, participante_id, client_id, lat, lng, precisao, registrado_em, recebido_em) values ('${opM.id}', '${pm1.participante_id}', gen_random_uuid(), -25.5, -49.2, 8, now(), now()), ('${opM.id}', '${pm1.participante_id}', gen_random_uuid(), -25.51, -49.2, 8, now(), now())`);
const tr1 = await rpc(anM1, 'trilhas_da_equipe', { p_participante: pm1.participante_id });
chk(tr1.length === 1 && tr1[0].pontos.length === 10 && tr1[0].tipo === 'civil', 'participante vê a trilha dos outros, sem a própria', tr1.map((x) => x.pontos.length));
chk(!JSON.stringify(tr1).includes('Rita') && !JSON.stringify(tr1).includes(pm2.participante_id), 'a trilha da equipe não traz nome nem identificador');
chk(/participante_invalido/.test(await erroDe(rpc(anM2, 'trilhas_da_equipe', { p_participante: pm1.participante_id }))), 'não dá para pedir as trilhas como se fosse outro participante');

// --- Trilhas: gravação por participante, raio da base e áreas sem trilha (migração 066) ---
console.log('\nTrilhas: base sem gravação, gravação por participante e áreas sem trilha');
const opT = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP TRILHAS BASE', p_retencao_horas: 0 });
const anT1 = await usuario(null, true), anT2 = await usuario(null, true);
const pT1 = await rpc(anT1, 'ingressar', { p_token: opT.token_civil, p_nome: 'Tiago', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
const pT2 = await rpc(anT2, 'ingressar', { p_token: opT.token_civil, p_nome: 'Vera', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
await rpc(resp1, 'salvar_ponto', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ categoria: 'BASE', titulo: 'Base T', lat: -25.5, lng: -49.3, raio_m: 50 }) });
const tT = (k) => Date.now() - 120000 + k * 1000;
const mT = 1 / 111320;
const enviaT = (an, pid, pts) => rpc(an, 'enviar_posicoes_lote', { p_participante: pid, p_gps: 'ok', p_pontos: JSON.stringify(pts) });
const rT = await enviaT(anT1, pT1.participante_id, [
  pt(9001, -25.5 + 120 * mT, -49.3, tT(1)),   // fora (120 m)
  pt(9002, -25.5 + 10 * mT, -49.3, tT(2)),    // dentro: gravado e marcado na_base
  pt(9003, -25.5 + 5 * mT, -49.3, tT(3)),     // dentro: gravado (072) e marcado na_base
  pt(9004, -25.5 + 8 * mT, -49.3, tT(4)),     // dentro: gravado (072) e marcado na_base
  pt(9005, -25.5 + 90 * mT, -49.3, tT(5)),    // fora: guardado
]);
const gravT = (await db.query(`select client_id, na_base from public.posicoes where participante_id = $1 order by registrado_em`, [pT1.participante_id])).rows;
chk(gravT.map((r) => r.client_id).join() === [9001, 9002, 9003, 9004, 9005].map(uid).join(), 'dentro do raio da base a trilha também é gravada (072)', gravT.map((r) => r.client_id.slice(-4)));
chk(gravT.map((r) => r.na_base).join() === 'false,true,true,true,false', 'os pontos dentro da base ficam marcados na_base (fora do desenho)', gravT);
chk(rT.confirmados.length === 5 && [9001, 9002, 9003, 9004, 9005].every((n) => rT.confirmados.includes(uid(n))), 'todos os pontos são confirmados ao aparelho (inclusive os descartados)', rT.confirmados.length);
chk(rT.inseridos === 5, 'inseridos conta todos os gravados', rT.inseridos);
const rT2 = await enviaT(anT1, pT1.participante_id, [pt(9006, -25.5 + 3 * mT, -49.3, tT(10)), pt(9007, -25.5 + 2 * mT, -49.3, tT(11))]);
chk(rT2.inseridos === 2 && rT2.confirmados.length === 2, 'voltou à base: os pontos continuam sendo gravados', rT2);
const upT = (await db.query(`select ultima_lat, rastreando, gps_estado from public.participantes where id = $1`, [pT1.participante_id])).rows[0];
chk(Math.abs(upT.ultima_lat - (-25.5 + 2 * mT)) < 1e-9 && upT.gps_estado === 'ok', 'a posição atual segue o último ponto (na base)', upT);
// gravação desligada para uma pessoa
chk(/sem_permissao/.test(await erroDe(rpc(anT2, 'definir_gravacao_trilha', { p_participante: pT2.participante_id, p_gravar: false }))), 'participante não liga nem desliga a gravação');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'definir_gravacao_trilha', { p_participante: pT2.participante_id, p_gravar: false }))), 'responsável de outra operação não mexe na gravação');
const dg = await rpc(resp1, 'definir_gravacao_trilha', { p_participante: pT2.participante_id, p_gravar: false });
chk(dg.gravar_trilha === false, 'responsável desliga a gravação da trilha de uma pessoa', dg);
const rT3 = await enviaT(anT2, pT2.participante_id, [pt(9011, -25.45, -49.3, tT(20)), pt(9012, -25.449, -49.3, tT(21))]);
chk(rT3.inseridos === 0 && rT3.confirmados.length === 2 && rT3.gravar_trilha === false, 'com a gravação desligada nada entra na trilha, mas os pontos são confirmados', rT3);
chk((await db.query(`select count(*)::int n from public.posicoes where participante_id = $1`, [pT2.participante_id])).rows[0].n === 0, 'nenhuma posição gravada para quem está com a gravação desligada');
chk((await db.query(`select ultima_lat from public.participantes where id = $1`, [pT2.participante_id])).rows[0].ultima_lat === -25.449, 'a posição atual dela continua aparecendo');
const svT = await rpc(anT2, 'sinal_vida', { p_participante: pT2.participante_id, p_rastreando: true, p_gps: 'ok' });
chk(svT.gravar_trilha === false, 'o sinal de vida avisa o aparelho que a gravação está desligada', svT);
await rpc(resp1, 'definir_gravacao_trilha', { p_participante: pT2.participante_id, p_gravar: true });
const rT4 = await enviaT(anT2, pT2.participante_id, [pt(9013, -25.44, -49.3, tT(30))]);
chk(rT4.inseridos === 1 && rT4.gravar_trilha === true, 'religada, a trilha volta a ser gravada', rT4);
// trilha da equipe não traz o ponto de entrada na base
const trT = await rpc(anT2, 'trilhas_da_equipe', { p_participante: pT2.participante_id });
chk(trT.length === 1 && trT[0].pontos.length === 2, 'a trilha da equipe só traz os pontos fora da base', trT.map((x) => x.pontos.length));
// áreas sem trilha
const aT = await rpc(resp1, 'salvar_area_sem_trilha', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ nome: 'Estacionamento', lat: -25.5, lng: -49.3 }) });
chk(aT.raio_m === 50 && aT.ativa === true, 'área sem trilha começa com 50 m e ativa', aT);
chk(/raio_m|check/i.test(await erroDe(rpc(resp1, 'salvar_area_sem_trilha', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ lat: -25.5, lng: -49.3, raio_m: 2 }) }))), 'raio fora de 5 a 5000 m é recusado');
const aT2 = await rpc(resp1, 'salvar_area_sem_trilha', { p_operacao: opT.id, p_id: aT.id, p_dados: JSON.stringify({ raio_m: 120, ativa: false }) });
chk(aT2.raio_m === 120 && aT2.ativa === false && aT2.nome === 'Estacionamento', 'altera o raio e desativa sem perder o resto', aT2);
chk((await como(anT1, `select count(*)::int n from public.areas_sem_trilha`)).rows[0].n === 0, 'participante não lê as áreas sem trilha (RLS)');
chk((await como(resp1, `select count(*)::int n from public.areas_sem_trilha where operacao_id = $1`, [opT.id])).rows[0].n === 1, 'responsável da operação lê');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_area_sem_trilha', { p_operacao: opT.id, p_id: null, p_dados: JSON.stringify({ lat: -25.5, lng: -49.3 }) }))), 'responsável de outra operação não cria');
await rpc(resp1, 'excluir_area_sem_trilha', { p_id: aT.id });
chk((await db.query(`select count(*)::int n from public.areas_sem_trilha where operacao_id = $1`, [opT.id])).rows[0].n === 0, 'excluir remove a área');


// --- Grupos: uma pessoa em um grupo só e mensagem para o grupo inteiro (migração 067) ---
console.log('\nGrupos: um grupo por pessoa e mensagem para todos');
const opG = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP GRUPOS UNICO', p_retencao_horas: 0 });
const anG = [await usuario(null, true), await usuario(null, true), await usuario(null, true), await usuario(null, true)];
const pG = [];
for (let i = 0; i < 4; i++) pG.push(await rpc(anG[i], 'ingressar', { p_token: opG.token_civil, p_nome: 'Pessoa ' + (i + 1), p_tipo: 'civil', p_cpf: cpf, p_telefone: tel }));
const gA = await rpc(resp1, 'salvar_grupo', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome: 'Grupo A', cor: '#ff6a00' }) });
const gB = await rpc(resp1, 'salvar_grupo', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome: 'Grupo B', cor: '#0055ff' }) });
await rpc(resp1, 'definir_membro', { p_grupo: gA.id, p_participante: pG[0].participante_id, p_papel: 'membro' });
await rpc(resp1, 'definir_membro', { p_grupo: gA.id, p_participante: pG[1].participante_id, p_papel: 'membro' });
await rpc(resp1, 'definir_membro', { p_grupo: gA.id, p_participante: pG[2].participante_id, p_papel: 'membro' });
chk(/participante_em_outro_grupo/.test(await erroDe(rpc(resp1, 'definir_membro', { p_grupo: gB.id, p_participante: pG[0].participante_id, p_papel: 'membro' }))), 'quem já está num grupo não entra em outro pelo painel');
const mudaPapel = await rpc(resp1, 'definir_membro', { p_grupo: gA.id, p_participante: pG[0].participante_id, p_papel: 'responsavel' });
chk(mudaPapel.papel === 'responsavel', 'mudar o papel no mesmo grupo continua valendo', mudaPapel);
await rpc(resp1, 'remover_membro', { p_grupo: gA.id, p_participante: pG[2].participante_id });
const trocou = await rpc(resp1, 'definir_membro', { p_grupo: gB.id, p_participante: pG[2].participante_id, p_papel: 'membro' });
chk(trocou.grupo_id === gB.id, 'depois de tirar do grupo, a pessoa pode entrar em outro');
// link do grupo: quem já está em outro grupo segue na operação, sem entrar no segundo
const linkB = await rpc(resp1, 'gerar_novo_link_grupo', { p_grupo: gB.id });
const reingresso = await rpc(anG[0], 'ingressar', { p_token: linkB.token, p_nome: 'Pessoa 1', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
chk(reingresso.participante_id === pG[0].participante_id && reingresso.grupo === 'Grupo A', 'pelo link do grupo B, quem está no A continua no A e segue na operação', reingresso);
chk((await db.query(`select count(*)::int n from public.grupo_membros where participante_id = $1`, [pG[0].participante_id])).rows[0].n === 1, 'continua em um grupo só');
const novoNoLink = await rpc(anG[3], 'ingressar', { p_token: linkB.token, p_nome: 'Pessoa 4', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
chk(novoNoLink.grupo === 'Grupo B' && (await db.query(`select count(*)::int n from public.grupo_membros where participante_id = $1 and grupo_id = $2`, [pG[3].participante_id, gB.id])).rows[0].n === 1, 'quem não estava em grupo entra normalmente pelo link');
// dados antigos: quem já estava em dois grupos não é mexido, mas não entra em um terceiro
await db.query(`alter table public.grupo_membros disable trigger grupo_membros_um_grupo_ins`);
await db.query(`insert into public.grupo_membros (grupo_id, participante_id, operacao_id) values ($1, $2, $3)`, [gB.id, pG[1].participante_id, opG.id]);
await db.query(`alter table public.grupo_membros enable trigger grupo_membros_um_grupo_ins`);
chk((await db.query(`select count(*)::int n from public.grupo_membros where participante_id = $1`, [pG[1].participante_id])).rows[0].n === 2, 'quem já estava em dois grupos antes continua como está (nada é apagado)');
// mensagem para o grupo
const msgA = await rpc(resp1, 'enviar_mensagem_grupo', { p_grupo: gA.id, p_tipo: 'PERSONALIZADA', p_texto: 'Voltem para a base' });
chk(msgA.total === 2 && msgA.enviadas === 2 && msgA.falhas === 0 && msgA.mensagens.length === 2, 'a mensagem vai de uma vez para todos os integrantes do grupo', msgA);
const linhasA = (await db.query(`select participante_id, texto, tipo, direcao from public.mensagens where operacao_id = $1 and texto = 'Voltem para a base'`, [opG.id])).rows;
chk(linhasA.length === 2 && linhasA.every((r) => r.direcao === 'saida' && r.tipo === 'PERSONALIZADA') && new Set(linhasA.map((r) => r.participante_id)).size === 2 &&
  [pG[0].participante_id, pG[1].participante_id].every((id) => linhasA.some((r) => r.participante_id === id)), 'uma mensagem por integrante, cada uma com o próprio destinatário');
const ordem = await rpc(resp1, 'enviar_mensagem_grupo', { p_grupo: gA.id, p_tipo: 'RETORNE', p_texto: '' });
chk(ordem.enviadas === 2, 'orientação rápida (RETORNE) também vai para o grupo todo');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'enviar_mensagem_grupo', { p_grupo: gA.id, p_tipo: 'PERSONALIZADA', p_texto: 'x' }))), 'responsável de outra operação não manda ao grupo');
chk(/sem_permissao/.test(await erroDe(rpc(anG[0], 'enviar_mensagem_grupo', { p_grupo: gA.id, p_tipo: 'PERSONALIZADA', p_texto: 'x' }))), 'participante não manda ao grupo');
chk(/texto_obrigatorio/.test(await erroDe(rpc(resp1, 'enviar_mensagem_grupo', { p_grupo: gA.id, p_tipo: 'PERSONALIZADA', p_texto: '  ' }))), 'mensagem livre vazia é recusada');
chk(/tipo_invalido/.test(await erroDe(rpc(resp1, 'enviar_mensagem_grupo', { p_grupo: gA.id, p_tipo: 'XPTO', p_texto: 'a' }))), 'tipo inválido é recusado');
const gVazio = await rpc(resp1, 'salvar_grupo', { p_operacao: opG.id, p_id: null, p_dados: JSON.stringify({ nome: 'Grupo vazio', cor: '#00d84a' }) });
chk(/grupo_sem_integrantes/.test(await erroDe(rpc(resp1, 'enviar_mensagem_grupo', { p_grupo: gVazio.id, p_tipo: 'PERSONALIZADA', p_texto: 'a' }))), 'grupo sem integrantes: avisa, não envia');


// --- Segurança: alertas de zona (risco e proibida) e descanso na base (migração 068) ---
console.log('\nZonas de perigo, áreas proibidas e descanso na base');
const opZ = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP ZONAS', p_retencao_horas: 0 });
await db.query(`update public.operacoes set criada_em = now() - interval '6 hours' where id = $1`, [opZ.id]);
const anZ = [await usuario(null, true), await usuario(null, true), await usuario(null, true), await usuario(null, true)];
const pZ = [];
for (let i = 0; i < 4; i++) pZ.push(await rpc(anZ[i], 'ingressar', { p_token: opZ.token_civil, p_nome: 'Zona ' + (i + 1), p_tipo: 'civil', p_cpf: cpf, p_telefone: tel }));
const LZ = -25.6, GZ = -49.4;   // ponto de risco (raio 100 m)
await rpc(resp1, 'salvar_ponto', { p_operacao: opZ.id, p_id: null, p_dados: JSON.stringify({ categoria: 'RISCO', titulo: 'Barranco', lat: LZ, lng: GZ, raio_m: 100 }) });
const LP = -25.61, GP = -49.41;  // área proibida: quadrado de 200 m
const cLP = Math.cos(LP * Math.PI / 180);   // um grau de longitude vale menos metros que um de latitude
const quadZ = [[LP + 100 * mT, GP - 100 * mT / cLP], [LP + 100 * mT, GP + 100 * mT / cLP], [LP - 100 * mT, GP + 100 * mT / cLP], [LP - 100 * mT, GP - 100 * mT / cLP]];
await rpc(resp1, 'salvar_area_proibida', { p_operacao: opZ.id, p_id: null, p_dados: JSON.stringify({ nome: 'Pedreira', pontos: quadZ, motivo: 'Desabamento' }) });
const alertasZ = async () => (await db.query(`select tipo, nivel, titulo, texto, participante_id, posicao_em from public.alertas where operacao_id = $1 and tipo in ('zona_perigo', 'zona_proibida') order by id`, [opZ.id])).rows;
const agoraZ = Date.now();
const kz = (n) => 9100 + n;
// distância ao polígono (função)
const dpol = async (la, ln) => (await db.query(`select public.distancia_ao_poligono_m($1, $2, $3::jsonb) d`, [la, ln, JSON.stringify(quadZ)])).rows[0].d;
chk(await dpol(LP, GP) === 0, 'ponto dentro do polígono: distância 0');
const dfora = await dpol(LP, GP + 120 * mT / cLP);
chk(Math.abs(dfora - 20) < 1.5, 'ponto a 20 m da borda: distância ≈ 20 m', dfora);
// 1. ao vivo, dentro do raio de risco
await enviaT(anZ[0], pZ[0].participante_id, [pt(kz(1), LZ + 50 * mT, GZ, agoraZ - 2000)]);
let az = await alertasZ();
chk(az.length === 1 && az[0].tipo === 'zona_perigo' && az[0].nivel === 'critico' && /Barranco/.test(az[0].titulo), 'ponto ao vivo dentro do raio de risco gera alerta crítico', az);
chk(!/sem internet/.test(az[0].texto), 'ao vivo: sem a observação de trilha gravada sem internet', az[0].texto);
// reenvio e novo ponto na mesma janela: não repete
await enviaT(anZ[0], pZ[0].participante_id, [pt(kz(1), LZ + 50 * mT, GZ, agoraZ - 2000), pt(kz(2), LZ + 40 * mT, GZ, agoraZ - 1000)]);
chk((await alertasZ()).length === 1, 'reenviar os mesmos pontos (ou ficar na área) não repete o alerta');
// 2. ao vivo, dentro da área proibida
await enviaT(anZ[1], pZ[1].participante_id, [pt(kz(3), LP, GP, agoraZ - 2000)]);
az = await alertasZ();
chk(az.length === 2 && az[1].tipo === 'zona_proibida' && az[1].nivel === 'critico' && /ENTROU/.test(az[1].titulo), 'ponto dentro da área proibida gera alerta crítico "ENTROU"', az[1]);
// 3. passou perto (20 m fora) e longe (100 m fora)
await enviaT(anZ[2], pZ[2].participante_id, [pt(kz(4), LP, GP + 120 * mT / cLP, agoraZ - 2000)]);
az = await alertasZ();
chk(az.length === 3 && /perto de área proibida/.test(az[2].titulo) && /cerca de \d+ m/.test(az[2].texto), 'a 20 m da área proibida: "passou perto"', az[2]);
await enviaT(anZ[3], pZ[3].participante_id, [pt(kz(5), LP, GP + 300 * mT / cLP, agoraZ - 2000), pt(kz(6), LZ + 400 * mT, GZ, agoraZ - 1500)]);
chk((await alertasZ()).length === 3, 'longe das zonas (a 200 m da proibida e 300 m do risco): nenhum alerta');
// 4. trilha gravada sem internet, recebida agora
await db.query(`update public.participantes set gravar_trilha = false where id = $1`, [pZ[3].participante_id]);   // com a gravação desligada o alerta continua
const atras = agoraZ - 3 * 3600e3;
const rOff = await enviaT(anZ[3], pZ[3].participante_id, [pt(kz(7), LP + 10 * mT, GP, atras), pt(kz(8), LZ + 30 * mT, GZ, atras + 600e3)]);
az = await alertasZ();
const offs = az.filter((x) => x.participante_id === pZ[3].participante_id);
chk(offs.length === 2, 'trilha gravada sem internet que passou pelas duas zonas gera os dois alertas (mesmo com a gravação desligada)', offs.map((x) => x.tipo));
chk(offs.find((x) => x.tipo === 'zona_proibida').nivel === 'critico' && offs.find((x) => x.tipo === 'zona_perigo').nivel === 'info', 'trilha atrasada: proibida segue crítica; área de risco entra como informativo');
chk(offs.every((x) => /gravada sem internet/.test(x.texto)), 'o texto diz que a trilha foi gravada sem internet e recebida agora');
chk(offs.every((x) => x.posicao_em && Math.abs(new Date(x.posicao_em).getTime() - atras) < 3600e3), 'o alerta guarda o horário da passagem (pela trilha GPS), não o de recebimento');
chk(rOff.confirmados.length === 2, 'os pontos continuam sendo confirmados ao aparelho');
const antesDup = (await alertasZ()).length;
await enviaT(anZ[3], pZ[3].participante_id, [pt(kz(7), LP + 10 * mT, GP, atras), pt(kz(8), LZ + 30 * mT, GZ, atras + 600e3)]);
chk((await alertasZ()).length === antesDup, 'reenviar a trilha atrasada não repete os alertas');
chk((await db.query(`select count(*)::int n from public.diario d where d.operacao_id = $1 and d.categoria = 'alerta' and d.tipo in ('alerta_zona_perigo', 'alerta_zona_proibida')`, [opZ.id])).rows[0].n >= 4, 'os alertas de zona entram no diário (categoria alerta)');

// descanso na base
console.log('Descanso na base');
await rpc(resp1, 'salvar_ponto', { p_operacao: opZ.id, p_id: null, p_dados: JSON.stringify({ categoria: 'BASE', titulo: 'Base Z', lat: -25.7, lng: -49.5, raio_m: 50 }) });
const BL = -25.7, BG = -49.5;
const t0d = Date.now() - 600e3;
await enviaT(anZ[0], pZ[0].participante_id, [pt(kz(21), BL + 200 * mT, BG, t0d), pt(kz(22), BL + 10 * mT, BG, t0d + 60e3), pt(kz(23), BL + 5 * mT, BG, t0d + 120e3)]);
let ds = (await db.query(`select inicio, fim from public.descansos where participante_id = $1 order by id`, [pZ[0].participante_id])).rows;
chk(ds.length === 1 && ds[0].fim === null && Math.abs(new Date(ds[0].inicio).getTime() - (t0d + 60e3)) < 1500, 'o primeiro ponto dentro da base abre o descanso (e só um)', ds);
await enviaT(anZ[0], pZ[0].participante_id, [pt(kz(24), BL + 8 * mT, BG, t0d + 180e3)]);
chk((await db.query(`select count(*)::int n from public.descansos where participante_id = $1`, [pZ[0].participante_id])).rows[0].n === 1, 'continuar na base não abre outro descanso');
await enviaT(anZ[0], pZ[0].participante_id, [pt(kz(25), BL + 150 * mT, BG, t0d + 300e3)]);
ds = (await db.query(`select inicio, fim from public.descansos where participante_id = $1 order by id`, [pZ[0].participante_id])).rows;
chk(ds.length === 1 && ds[0].fim && Math.abs(new Date(ds[0].fim).getTime() - (t0d + 300e3)) < 1500, 'o primeiro ponto fora da base fecha o descanso', ds);
await enviaT(anZ[0], pZ[0].participante_id, [pt(kz(26), BL + 20 * mT, BG, t0d + 420e3)]);
ds = (await db.query(`select fim from public.descansos where participante_id = $1 order by id`, [pZ[0].participante_id])).rows;
chk(ds.length === 2 && ds[1].fim === null, 'voltar à base abre um novo descanso', ds);
chk((await como(anZ[0], `select count(*)::int n from public.descansos`)).rows[0].n === 0, 'participante não lê os descansos (RLS)');
chk((await como(resp1, `select count(*)::int n from public.descansos where operacao_id = $1`, [opZ.id])).rows[0].n === 2, 'responsável da operação lê');
chk(await (async () => { try { await como(resp1, `insert into public.descansos (operacao_id, participante_id, inicio) values ($1, $2, now())`, [opZ.id, pZ[1].participante_id]); return false; } catch (e) { return /permission|row-level/i.test(String(e.message)); } })(), 'ninguém escreve descanso direto (só o servidor)');


// --- Código de acesso, pedidos de acesso, tipos SARP/BREC e link público do comando (migração 069) ---
console.log('\nCódigo de acesso e pedidos de acesso');
const opC = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP CODIGO', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre', descricao: 'Segredo do caso', local_endereco: 'Rua do caso, 10', local_lat: -25.5, local_lng: -49.3 }) });
const cod1 = (await db.query(`select codigo_acesso, codigo_acesso_ativo from public.operacoes where id = $1`, [opC.id])).rows[0];
chk(/^[A-HJ-NP-Z2-9]{6}$/.test(cod1.codigo_acesso) && cod1.codigo_acesso_ativo === true, 'operação nova ganha código de 6 caracteres (sem 0/O/1/I), ligado', cod1);
const outrosCods = new Set([cod1.codigo_acesso]);
for (let i = 0; i < 6; i++) { const o = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP COD ' + i, p_retencao_horas: 0 }); outrosCods.add((await db.query(`select codigo_acesso c from public.operacoes where id = $1`, [o.id])).rows[0].c); }
chk(outrosCods.size === 7, 'os códigos não se repetem entre operações');
await db.query(`update public.operacoes set codigo_acesso = null where id = $1`, [opC.id]);
await db.exec(ler('supabase/migracoes/069_codigo_acesso_pedidos_publico_comando.sql'));
await db.exec(ler('supabase/migracoes/071_trilhas_apagadas_borracha.sql'));   // a 069 refeita acima desfaz as funções que a 071 redefine (em produção cada migração roda uma vez, em ordem)
await db.exec(ler('supabase/migracoes/072_base_publico_mensagens_militar.sql'));
const cod2 = (await db.query(`select codigo_acesso c from public.operacoes where id = $1`, [opC.id])).rows[0].c;
chk(/^[A-HJ-NP-Z2-9]{6}$/.test(cod2), 'operação ativa que já existia (sem código) recebe um ao aplicar a migração', cod2);
const CODIGO = cod2;

const anP = [await usuario(null, true), await usuario(null, true), await usuario(null, true), await usuario(null, true), await usuario(null, true)];
const pedir = (u, cod, nome, t, c) => rpc(u, 'solicitar_acesso_operacao', { p_codigo: cod, p_nome: nome, p_cpf: c === undefined ? null : c, p_telefone: t === undefined ? tel : t });
const minusc = CODIGO.slice(0, 3).toLowerCase() + ' - ' + CODIGO.slice(3).toLowerCase();
const ped0 = await pedir(anP[0], minusc, 'Maria Código');
chk(ped0.ok === true && ped0.status === 'pendente' && ped0.operacao === 'OP CODIGO', 'pedir acesso com o código (minúsculas, espaços e hífen são aceitos): pedido pendente', ped0);
chk(/telefone_invalido/.test(await erroDe(pedir(anP[1], CODIGO, 'Sem Fone', ''))), 'o celular é obrigatório no pedido');
chk(/nome_invalido/.test(await erroDe(pedir(anP[1], CODIGO, 'X'))), 'nome muito curto é recusado');
chk(/cpf_invalido/.test(await erroDe(pedir(anP[1], CODIGO, 'Cpf Ruim', tel, '111'))), 'CPF informado e inválido é recusado');
const ped0b = await pedir(anP[0], CODIGO, 'Maria Código Atualizada');
chk(ped0b.pedido === ped0.pedido && (await db.query(`select nome from public.pedidos_acesso where id = $1`, [ped0.pedido])).rows[0].nome === 'Maria Código Atualizada', 'pedir de novo atualiza o mesmo pedido (sem duplicar)');
const certo = (await rpc(anP[0], 'consultar_pedido_acesso', { p_pedido: ped0.pedido }));
chk(certo.status === 'pendente' && certo.token === null, 'enquanto pendente o aparelho não recebe o link', certo);
chk(/sem_permissao/.test(await erroDe(rpc(anP[1], 'consultar_pedido_acesso', { p_pedido: ped0.pedido }))), 'outra pessoa não consulta o pedido alheio');
chk((await como(anP[0], `select count(*)::int n from public.pedidos_acesso`)).rows[0].n === 0, 'participante não lê a tabela de pedidos (RLS)');
chk((await como(resp1, `select count(*)::int n from public.pedidos_acesso where operacao_id = $1`, [opC.id])).rows[0].n === 1, 'responsável da operação lê os pedidos');
chk((await como(resp2, `select count(*)::int n from public.pedidos_acesso where operacao_id = $1`, [opC.id])).rows[0].n === 0, 'responsável de fora da operação não lê os pedidos');
chk(await (async () => { try { await como(resp1, `update public.pedidos_acesso set status = 'aceito'`); return false; } catch (e) { return /permission|row-level/i.test(String(e.message)); } })(), 'ninguém altera pedido direto (só por RPC)');
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'decidir_pedido_acesso', { p_pedido: ped0.pedido, p_aceitar: true, p_tipo: 'civil' }))), 'responsável de fora não decide o pedido');
chk(/permission|denied/i.test(await erroDe(como(null, `select public.decidir_pedido_acesso($1, true, 'civil')`, [ped0.pedido], 'anon'))), 'sem login não decide');
chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'decidir_pedido_acesso', { p_pedido: ped0.pedido, p_aceitar: true, p_tipo: 'responsavel' }))), 'só civil ou militar pode ser concedido');
const dec0 = await rpc(resp1, 'decidir_pedido_acesso', { p_pedido: ped0.pedido, p_aceitar: true, p_tipo: 'militar' });
chk(dec0.status === 'aceito' && dec0.tipo_concedido === 'militar', 'o responsável aceita como militar', dec0);
const ap0 = await rpc(anP[0], 'consultar_pedido_acesso', { p_pedido: ped0.pedido });
chk(ap0.status === 'aceito' && ap0.token === opC.token_militar && ap0.tipo === 'militar', 'aceito: o aparelho recebe o link do tipo concedido', ap0);
const ing0 = await rpc(anP[0], 'ingressar', { p_token: ap0.token, p_nome: 'Maria Código Atualizada', p_tipo: 'militar', p_cpf: null, p_telefone: tel });
chk(ing0.tipo === 'militar' && ing0.operacao === 'OP CODIGO', 'com o link recebido a entrada termina pelo ingressar de sempre', ing0);
chk(/pedido_ja_aceito/.test(await erroDe(rpc(resp1, 'decidir_pedido_acesso', { p_pedido: ped0.pedido, p_aceitar: false, p_tipo: 'civil' }))), 'pedido aceito não volta atrás');
chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'pedido_acesso'`, [opC.id])).rows[0].n === 1, 'a decisão entra no diário');
const pedJa = await pedir(anP[0], CODIGO, 'Maria Código Atualizada');
chk(pedJa.status === 'aceito', 'quem já participa e pede de novo continua aceito', pedJa);

// recusa
const ped1 = await pedir(anP[1], CODIGO, 'João Recusado');
const rec1 = await rpc(resp1, 'decidir_pedido_acesso', { p_pedido: ped1.pedido, p_aceitar: false, p_tipo: 'civil' });
const rc1 = await rpc(anP[1], 'consultar_pedido_acesso', { p_pedido: ped1.pedido });
chk(rec1.status === 'recusado' && rc1.status === 'recusado' && rc1.token === null, 'recusado: o aparelho não recebe o link', rc1);
chk(/acesso_recusado/.test(await erroDe(pedir(anP[1], CODIGO, 'João Recusado'))), 'quem foi recusado não consegue pedir de novo');
const rev1 = await rpc(resp1, 'decidir_pedido_acesso', { p_pedido: ped1.pedido, p_aceitar: true, p_tipo: 'civil' });
chk(rev1.status === 'aceito' && (await rpc(anP[1], 'consultar_pedido_acesso', { p_pedido: ped1.pedido })).token === opC.token_civil, 'o responsável ainda pode aceitar quem recusou (civil recebe o link dos civis)');
// cancelamento
const ped2 = await pedir(anP[2], CODIGO, 'Ana Cancela');
await rpc(anP[2], 'cancelar_pedido_acesso', { p_pedido: ped2.pedido });
chk(/pedido_cancelado/.test(await erroDe(rpc(resp1, 'decidir_pedido_acesso', { p_pedido: ped2.pedido, p_aceitar: true, p_tipo: 'civil' }))), 'pedido cancelado não pode ser decidido');
chk((await pedir(anP[2], CODIGO, 'Ana Cancela')).status === 'pendente', 'depois de cancelar, a pessoa pode pedir de novo');
// código errado e limite de tentativas
chk((await pedir(anP[3], 'ZZZZZZ', 'Chute Um')).erro === 'codigo_acesso_invalido', 'código inexistente: erro "codigo_acesso_invalido" (sem revelar nada)');
chk((await pedir(anP[3], '12', 'Chute Dois')).erro === 'codigo_acesso_invalido', 'código mal formado: o mesmo erro');
for (let i = 0; i < 6; i++) await pedir(anP[3], 'AAAA' + (i + 2) + '2', 'Chute');
chk(/codigo_muitas_tentativas/.test(await erroDe(pedir(anP[3], CODIGO, 'Chute Certo'))), 'depois de 8 erros seguidos nem o código certo passa por 10 minutos');
await db.query(`delete from public.tentativas_codigo_acesso`);
// trocar e desligar
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'definir_codigo_acesso', { p_operacao: opC.id, p_trocar: true }))), 'só responsável da operação troca o código');
const novoCod = await rpc(resp1, 'definir_codigo_acesso', { p_operacao: opC.id, p_trocar: true });
chk(novoCod.codigo_acesso !== CODIGO && /^[A-HJ-NP-Z2-9]{6}$/.test(novoCod.codigo_acesso), 'trocar gera outro código', novoCod);
chk((await pedir(anP[3], CODIGO, 'Código Velho')).erro === 'codigo_acesso_invalido', 'o código anterior deixa de valer');
await rpc(resp1, 'definir_codigo_acesso', { p_operacao: opC.id, p_ativo: false });
chk((await pedir(anP[3], novoCod.codigo_acesso, 'Desligado')).erro === 'codigo_acesso_invalido', 'com a entrada por código desligada o código não funciona');
await rpc(resp1, 'definir_codigo_acesso', { p_operacao: opC.id, p_ativo: true });
chk((await pedir(anP[3], novoCod.codigo_acesso, 'Ligado De Novo')).status === 'pendente', 'ligar de novo volta a funcionar');
// operação encerrada
await rpc(resp1, 'encerrar_operacao', { p_operacao: opC.id });
chk(/operacao_encerrada/.test(await erroDe(pedir(anP[4], novoCod.codigo_acesso, 'Tarde Demais'))), 'operação encerrada: o código não aceita pedidos');
chk((await rpc(anP[3], 'consultar_pedido_acesso', { p_pedido: (await db.query(`select id from public.pedidos_acesso where user_id = $1`, [anP[3]])).rows[0].id })).status === 'encerrada', 'o aparelho com pedido pendente é avisado que a operação acabou');

console.log('Tipos de operação SARP e BREC');
for (const t of ['sarp', 'brec']) {
  const o = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP ' + t.toUpperCase(), p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: t, acionado_em: new Date(Date.now() - 60e3).toISOString() }) });
  chk(o.tipo === t && o.tipo_outro === null, 'cria operação do tipo ' + t.toUpperCase(), o.tipo);
}
chk(/tipo_operacao_invalido/.test(await erroDe(rpc(resp1, 'criar_operacao', { p_codigo: 'OP TIPO RUIM', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'sar', acionado_em: new Date(Date.now() - 60e3).toISOString() }) }))), 'tipo desconhecido continua recusado');
const opT2 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP TROCA TIPO', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'outras', tipo_outro: 'Teste', acionado_em: new Date(Date.now() - 60e3).toISOString() }) });
const trocado = await rpc(resp1, 'atualizar_operacao', { p_operacao: opT2.id, p_dados: JSON.stringify({ tipo: 'brec' }) });
chk(trocado.tipo === 'brec' && trocado.tipo_outro === null, 'trocar "Outras" por BREC limpa o texto livre', trocado);

console.log('Link público do painel do comando');
const opL = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP PUBLICA', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre', descricao: 'Segredo do caso', local_endereco: 'Rua do caso, 10', local_lat: -25.5, local_lng: -49.3 }) });
const anL = [await usuario(null, true), await usuario(null, true)];
const pL = [];
for (let i = 0; i < 2; i++) pL.push(await rpc(anL[i], 'ingressar', { p_token: opL.token_civil, p_nome: 'Fulano Secreto ' + (i + 1), p_tipo: 'civil', p_cpf: cpf, p_telefone: tel }));
const kl = (n) => 9500 + n;
await enviaT(anL[0], pL[0].participante_id, [pt(kl(1), -25.5, -49.3, Date.now() - 5000), pt(kl(2), -25.5001, -49.3, Date.now() - 4000)]);
await rpc(resp1, 'salvar_ponto', { p_operacao: opL.id, p_id: null, p_dados: JSON.stringify({ categoria: 'RISCO', titulo: 'Barranco público', lat: -25.51, lng: -49.31, raio_m: 80 }) });
const anonRpc = async (fn, ...args) => (await como(null, `select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(', ')}) r`, args, 'anon')).rows[0].r;
chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'comando_publico_gerar', { p_operacao: opL.id }))), 'só responsável da operação liga o link público do comando');
chk(/permission|denied/i.test(await erroDe(como(null, `select public.comando_publico_gerar($1)`, [opL.id], 'anon'))), 'sem login não liga o link');
const lkC = await rpc(resp1, 'comando_publico_gerar', { p_operacao: opL.id });
chk(/^[0-9a-f]{48}$/.test(lkC.token) && lkC.nomes === false, 'o link nasce com os nomes escondidos', lkC);
const docP = await anonRpc('comando_publico', lkC.token, null);
chk(docP.formato === 'gbs-arquivo-operacao' && docP.publico === true && docP.operacao.id === opL.id && docP.tabelas.participantes.length === 2 && docP.tabelas.posicoes.length === 2, 'sem login: devolve as linhas da operação no formato do arquivo', Object.keys(docP.tabelas));
const textoDoc = JSON.stringify(docP);
chk(!/Fulano Secreto/.test(textoDoc) && docP.tabelas.participantes.every((x) => /^Participante \d$/.test(x.nome)), 'os nomes das pessoas não saem (viram "Participante N")');
chk(!new RegExp(cpf.replace(/\D/g, '')).test(textoDoc) && !/"cpf"|"telefone"|"user_id"/.test(textoDoc), 'CPF, celular e identificadores de usuário nunca saem');
chk(!/Segredo do caso|Rua do caso|token_civil|token_militar|dashboard_token|comando_token|codigo_acesso|responsavel_id/.test(textoDoc), 'a operação sai sem descrição, endereço, links e código de acesso');
chk(docP.operacao.local_lat === -25.5 && docP.operacao.codigo === 'OP PUBLICA', 'mas o ponto da operação e o nome saem (o mapa precisa)');
chk(docP.tabelas.pontos_interesse.some((x) => x.titulo === 'Barranco público') && Array.isArray(docP.tabelas.tipos_ponto) && Array.isArray(docP.tabelas.categorias_ponto_estilo), 'pontos e catálogos do mapa saem');
chk(!/criado_por/.test(textoDoc), 'nomes e identificadores de quem registrou não saem');
chk(docP.posicoes_ate === docP.tabelas.posicoes[docP.tabelas.posicoes.length - 1].id && docP.incremental === false, 'informa o último id de posição (para a atualização só do que é novo)');
await enviaT(anL[1], pL[1].participante_id, [pt(kl(3), -25.52, -49.32, Date.now() - 3000)]);
const incr = await anonRpc('comando_publico', lkC.token, docP.posicoes_ate);
chk(incr.incremental === true && incr.tabelas.posicoes.length === 1 && incr.tabelas.posicoes[0].id > docP.posicoes_ate, 'atualização incremental traz só as posições novas', incr.tabelas.posicoes.length);
chk(/permission|denied/i.test(await erroDe(como(null, `select count(*) from public.participantes`, [], 'anon'))), 'sem login as tabelas continuam fechadas');
chk(/permission|denied/i.test(await erroDe(como(null, `select count(*) from public.posicoes`, [], 'anon'))), 'sem login as posições continuam fechadas');
const lkNomes = await rpc(resp1, 'comando_publico_gerar', { p_operacao: opL.id, p_nomes: true, p_trocar: false });
chk(lkNomes.token === lkC.token && lkNomes.nomes === true, 'mudar a opção de nomes não troca o link', lkNomes);
const docN = await anonRpc('comando_publico', lkC.token, null);
chk(docN.tabelas.participantes.some((x) => /Fulano Secreto/.test(x.nome)) && !/"cpf"|"telefone"|"user_id"/.test(JSON.stringify(docN)), 'com nomes ligados os nomes saem, CPF e celular continuam fora');
const lkC2 = await rpc(resp1, 'comando_publico_gerar', { p_operacao: opL.id });
chk(lkC2.token !== lkC.token && lkC2.nomes === true, 'trocar o link mantém a opção de nomes', lkC2);
chk(/link_publico_comando_invalido/.test(await erroDe(anonRpc('comando_publico', lkC.token, null))), 'o link anterior deixa de funcionar');
chk(/link_publico_comando_invalido/.test(await erroDe(anonRpc('comando_publico', 'x', null))), 'link mal formado: recusado');
chk((await anonRpc('comando_publico', lkC2.token, null)).operacao.id === opL.id, 'o link novo funciona');
chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'comando_publico'`, [opL.id])).rows[0].n >= 3, 'ligar, trocar e mudar a opção entram no diário');
await rpc(resp1, 'comando_publico_desligar', { p_operacao: opL.id });
chk(/link_publico_comando_invalido/.test(await erroDe(anonRpc('comando_publico', lkC2.token, null))), 'desligado: o link para de funcionar');


// --- Opacidade do preenchimento dos setores (migração 070) ---
console.log('\nOpacidade dos setores');
{
  const opO = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP OPACIDADE', p_retencao_horas: 0 });
  const sO = await rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: null, p_dados: JSON.stringify({ nome: 'Opaco', forma: 'circulo', centro_lat: -22.9, centro_lng: -43.2, raio_m: 300, cor: '#22c55e' }) });
  chk(sO.opacidade === null, 'setor novo sem opacidade: padrão (nula)', sO.opacidade);
  const com = await rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: sO.id, p_dados: JSON.stringify({ opacidade: 0.55 }) });
  chk(com.opacidade === 0.55 && com.nome === 'Opaco' && com.cor === '#22c55e' && com.raio_m === 300, 'editar só a opacidade: grava 0,55 e mantém nome, cor e raio', com);
  const outra = await rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: sO.id, p_dados: JSON.stringify({ nome: 'Opaco 2' }) });
  chk(outra.opacidade === 0.55, 'editar outro campo não apaga a opacidade', outra.opacidade);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: sO.id, p_dados: JSON.stringify({ opacidade: 0.95 }) }))), 'opacidade acima de 0,9 é recusada');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: sO.id, p_dados: JSON.stringify({ opacidade: 0.05 }) }))), 'opacidade abaixo de 0,1 é recusada');
  const padrao = await rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: sO.id, p_dados: JSON.stringify({ opacidade: null }) });
  chk(padrao.opacidade === null, 'opacidade nula volta à padrão da situação', padrao.opacidade);
  const linha = (await db.query(`select opacidade from public.setores where id = $1`, [sO.id])).rows[0];
  chk(linha.opacidade === null, 'a padrão fica gravada no banco (nula)', linha);
  await rpc(resp1, 'salvar_setor', { p_operacao: opO.id, p_id: sO.id, p_dados: JSON.stringify({ opacidade: 0.3 }) });
  chk((await db.query(`select opacidade from public.setores where id = $1`, [sO.id])).rows[0].opacidade === 0.3, 'a opacidade gravada volta do banco');
  chk(/permission|denied|row-level|sem_permissao/i.test(await erroDe(como(resp2, `update public.setores set opacidade = 0.4 where id = $1`, [sO.id]))) || (await db.query(`select opacidade from public.setores where id = $1`, [sO.id])).rows[0].opacidade === 0.3, 'quem não é da operação não altera a opacidade');
}

// --- Apagar trechos da trilha de GPS (migração 071) ---
console.log('\nBorracha na trilha de GPS (trechos apagados do mapa)');
{
  const opB = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP BORRACHA', p_retencao_horas: 0 });
  await db.query(`update public.operacoes set criada_em = now() - interval '8 hours' where id = $1`, [opB.id]);
  const anB = [await usuario(null, true), await usuario(null, true)];
  const pB = [];
  for (let i = 0; i < 2; i++) pB.push(await rpc(anB[i], 'ingressar', { p_token: opB.token_civil, p_nome: 'Borracha ' + (i + 1), p_tipo: 'civil', p_cpf: cpf, p_telefone: tel }));
  const t0 = Date.now() - 3 * 3600e3;
  const pts = []; for (let k = 0; k < 40; k++) pts.push(pt(9800 + k, -25.6 + k * 0.0001, -49.4, t0 + k * 15000));
  await enviaT(anB[0], pB[0].participante_id, pts);
  await enviaT(anB[1], pB[1].participante_id, pts.map((x, k) => pt(9900 + k, -25.7 + k * 0.0001, -49.4, t0 + k * 15000)));
  const ate = (k) => new Date(t0 + k * 15000).toISOString();
  const iv = [{ de: ate(10), ate: ate(19) }];
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify(iv) }))), 'responsável de fora da operação não apaga trechos');
  chk(/permission|denied/i.test(await erroDe(como(anB[0], `select public.salvar_trilha_oculta($1, $2::jsonb)`, [pB[0].participante_id, JSON.stringify(iv)]))) || /sem_permissao/.test(await erroDe(como(anB[0], `select public.salvar_trilha_oculta($1, $2::jsonb)`, [pB[0].participante_id, JSON.stringify(iv)]))), 'o próprio participante não apaga a trilha');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify([{ de: ate(5), ate: ate(1) }]) }))), 'intervalo com início depois do fim: recusado');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify([{ de: 'ontem', ate: 'hoje' }]) }))), 'horários que não são horários: recusados');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify({ de: 1 }) }))), 'o que não é lista: recusado');
  const gravado = await rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify(iv) });
  chk(gravado.intervalos.length === 1, 'o responsável grava o intervalo apagado', gravado);
  const antes = (await db.query(`select count(*)::int n from public.posicoes where participante_id = $1`, [pB[0].participante_id])).rows[0].n;
  chk(antes === 40, 'as 40 posições continuam no banco (nada é apagado)', antes);
  chk((await como(resp1, `select count(*)::int n from public.trilhas_ocultas where operacao_id = $1`, [opB.id])).rows[0].n === 1, 'responsável da operação lê');
  chk((await como(anB[0], `select count(*)::int n from public.trilhas_ocultas`)).rows[0].n === 0, 'participante não lê (RLS)');
  chk(await (async () => { try { await como(resp1, `update public.trilhas_ocultas set intervalos = '[]'`); return false; } catch (e) { return /permission|row-level/i.test(String(e.message)); } })(), 'ninguém escreve direto (só pela função)');
  // substitui a lista inteira
  const dois = await rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify([{ de: ate(2), ate: ate(4) }, { de: ate(30), ate: ate(35) }]) });
  chk(dois.intervalos.length === 2, 'salvar de novo troca a lista inteira');
  // trilhas da equipe: o participante 2 vê a trilha do 1 sem os pontos apagados
  await db.query(`update public.operacoes set criada_em = now() - interval '8 hours' where id = $1`, [opB.id]);
  const equipe = await rpc(anB[1], 'trilhas_da_equipe', { p_participante: pB[1].participante_id });
  const nEq = equipe.reduce((a, t) => a + t.pontos.length, 0);
  chk(equipe.length === 1 && nEq > 0 && nEq <= 40 - 3 - 6 + 2, 'trilhas da equipe (mapa do participante) sem os pontos apagados', nEq);
  await rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify([{ de: ate(0), ate: ate(39) }]) });
  chk((await rpc(anB[1], 'trilhas_da_equipe', { p_participante: pB[1].participante_id })).length === 0, 'trilha toda apagada: some do mapa dos outros');
  // link público: a lista vai junto, e as posições continuam no documento (o painel aplica o filtro)
  const lk = await rpc(resp1, 'comando_publico_gerar', { p_operacao: opB.id });
  const doc = (await como(null, `select public.comando_publico($1, null) r`, [lk.token], 'anon')).rows[0].r;
  chk(Array.isArray(doc.tabelas.trilhas_ocultas) && doc.tabelas.trilhas_ocultas.length === 1 && doc.tabelas.trilhas_ocultas[0].intervalos.length === 1, 'o link público recebe os trechos apagados', [doc.tabelas.trilhas_ocultas, Object.keys(doc.tabelas)]);
  chk(!/atualizado_por_nome|"user_id"/.test(JSON.stringify(doc.tabelas.trilhas_ocultas)), 'sem o nome de quem apagou');
  // restaurar
  const rest = await rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: '[]' });
  chk(rest.intervalos.length === 0 && (await rpc(anB[1], 'trilhas_da_equipe', { p_participante: pB[1].participante_id })).length === 1, 'lista vazia restaura tudo');
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'trilha_apagada'`, [opB.id])).rows[0].n >= 4, 'apagar e restaurar entram no diário');
  await rpc(resp1, 'encerrar_operacao', { p_operacao: opB.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'salvar_trilha_oculta', { p_participante: pB[0].participante_id, p_intervalos: JSON.stringify(iv) }))), 'operação encerrada: não apaga mais trechos');
}

// --- Migração 072: link público em partes, mensagem para vários, exclusão em lote, militar ---
console.log('\nLink público em partes, mensagem para vários, pontos em lote e funções do militar (072)');
{
  const opM = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 072', p_retencao_horas: 0 });
  await db.query(`update public.operacoes set criada_em = now() - interval '8 hours' where id = $1`, [opM.id]);
  const anM = [await usuario(null, true), await usuario(null, true), await usuario(null, true)];
  const civ = await rpc(anM[0], 'ingressar', { p_token: opM.token_civil, p_nome: 'Civil 72', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const mil = await rpc(anM[1], 'ingressar', { p_token: opM.token_militar, p_nome: 'Cb 72', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  const mil2 = await rpc(anM[2], 'ingressar', { p_token: opM.token_militar, p_nome: 'Sd 72', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  // link público: posições em partes
  const t0 = Date.now() - 3 * 3600e3;
  const muitos = []; for (let k = 0; k < 120; k++) muitos.push(pt(72000 + k, -25.6 + k * 0.0001, -49.4, t0 + k * 15000));
  await rpc(anM[0], 'enviar_posicoes_lote', { p_participante: civ.participante_id, p_gps: 'ok', p_pontos: JSON.stringify(muitos) });
  const lk = await rpc(resp1, 'comando_publico_gerar', { p_operacao: opM.id });
  const p1 = (await como(null, `select public.comando_publico_posicoes($1, 0, 50) r`, [lk.token], 'anon')).rows[0].r;
  chk(p1.posicoes.length === 50 && p1.fim === false && p1.ultimo === p1.posicoes[49].id, 'link público: primeira parte das posições (visitante sem login)', [p1.posicoes.length, p1.fim]);
  let todas = p1.posicoes.length, ult = p1.ultimo, fim = p1.fim;
  while (!fim) { const pp = (await como(null, `select public.comando_publico_posicoes($1, $2, 50) r`, [lk.token, ult], 'anon')).rows[0].r; todas += pp.posicoes.length; ult = pp.ultimo; fim = pp.fim; }
  chk(todas === 120, 'as partes juntas trazem todas as posições', todas);
  chk(/link_publico_comando_invalido/.test(await erroDe(como(null, `select public.comando_publico_posicoes($1, 0, 50) r`, ['f'.repeat(48)], 'anon'))), 'token errado: recusado');
  chk(!/user_id|cpf|telefone/.test(JSON.stringify(p1.posicoes[0])), 'as posições do link não trazem dados pessoais');
  // mensagem para todos e para grupos
  const gM = await rpc(resp1, 'salvar_grupo', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ nome: 'Alfa 72', cor: '#ff6a00' }) });
  await rpc(resp1, 'definir_membro', { p_grupo: gM.id, p_participante: mil.participante_id, p_papel: 'membro' });
  const todosR = await rpc(resp1, 'enviar_mensagem_varios', { p_operacao: opM.id, p_tipo: 'ATENCAO', p_texto: 'Atenção todos', p_grupos: null });
  chk(todosR.total === 3 && todosR.enviadas === 3, 'mensagem para todos os participantes de campo da operação', todosR);
  const grR = await rpc(resp1, 'enviar_mensagem_varios', { p_operacao: opM.id, p_tipo: 'PERSONALIZADA', p_texto: 'Só o Alfa', p_grupos: '{' + gM.id + '}' });
  chk(grR.total === 1 && grR.mensagens[0].participante_id === mil.participante_id, 'mensagem só para os integrantes dos grupos escolhidos', grR.total);
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'enviar_mensagem_varios', { p_operacao: opM.id, p_tipo: 'ATENCAO', p_texto: 'x', p_grupos: null }))), 'responsável de fora da operação não envia');
  chk(/texto_obrigatorio/.test(await erroDe(rpc(resp1, 'enviar_mensagem_varios', { p_operacao: opM.id, p_tipo: 'PERSONALIZADA', p_texto: '  ', p_grupos: null }))), 'mensagem livre vazia: recusada');
  chk(/grupo_invalido/.test(await erroDe(rpc(resp1, 'enviar_mensagem_varios', { p_operacao: opM.id, p_tipo: 'ATENCAO', p_texto: 'x', p_grupos: '{' + uid(1) + '}' }))), 'grupo de outra operação: recusado');
  // excluir pontos em lote
  const pa = await rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ categoria: 'VESTIGIO', titulo: 'P1', lat: -25.6, lng: -49.4 }) });
  const pb = await rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ categoria: 'OUTRO', titulo: 'P2', lat: -25.61, lng: -49.4 }) });
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'excluir_pontos', { p_ids: '{' + pa.id + ',' + pb.id + '}' }))), 'quem não pode excluir não exclui em lote');
  const ex = await rpc(resp1, 'excluir_pontos', { p_ids: '{' + pa.id + ',' + pb.id + '}' });
  chk(ex.excluidos === 2 && (await db.query(`select count(*)::int n from public.pontos_interesse where id in ($1, $2)`, [pa.id, pb.id])).rows[0].n === 0, 'exclui vários pontos de uma vez', ex);
  // militar: permissões
  const perm0 = (await db.query(`select permissoes_militar p from public.operacoes where id = $1`, [opM.id])).rows[0].p;
  chk(perm0.setores === true && perm0.pontos === true && perm0.ver_setores === true && perm0.situacao_setor === true, 'operação nova: funções do militar ligadas', perm0);
  const mapaM = await rpc(anM[1], 'mapa_do_participante', { p_participante: mil.participante_id });
  const mapaC = await rpc(anM[0], 'mapa_do_participante', { p_participante: civ.participante_id });
  chk(mapaM.permissoes.setores === true && Object.keys(mapaC.permissoes).length === 0, 'o mapa entrega as permissões ao militar e nada ao civil', [mapaM.permissoes, mapaC.permissoes]);
  const forma = { nome: 'Setor do Cb', forma: 'poligono', pontos: [[-25.6, -49.4], [-25.6, -49.39], [-25.61, -49.39]] };
  chk(/so_militar/.test(await erroDe(rpc(anM[0], 'participante_salvar_setor', { p_participante: civ.participante_id, p_id: null, p_dados: JSON.stringify(forma) }))), 'civil não cria setor');
  const sM = await rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify(forma) });
  chk(sM.nome === 'Setor do Cb' && /Cb 72 \(militar\)/.test(sM.criado_por_nome), 'militar cria setor (fica registrado quem criou)', sM.criado_por_nome);
  chk(/area_invalida/.test(await erroDe(rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify({ nome: 'X', forma: 'circulo', centro_lat: -25.6, centro_lng: -49.4, raio_m: 1 }) }))), 'círculo com raio inválido: recusado');
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_salvar_setor', { p_participante: mil2.participante_id, p_id: sM.id, p_dados: JSON.stringify({ nome: 'Outro nome' }) }))), 'outro militar não ajusta o setor de quem criou');
  const st = await rpc(anM[2], 'participante_salvar_setor', { p_participante: mil2.participante_id, p_id: sM.id, p_dados: JSON.stringify({ status: 'andamento' }) });
  chk(st.status === 'andamento', 'outro militar muda a situação (permissão situacao_setor)', st.status);
  const vistos2 = (await rpc(anM[2], 'mapa_do_participante', { p_participante: mil2.participante_id })).setores.map((x) => x.id);
  chk(vistos2.includes(sM.id), 'com "ver todos os setores", os outros militares veem o setor');
  const vistosC = (await rpc(anM[0], 'mapa_do_participante', { p_participante: civ.participante_id })).setores.map((x) => x.id);
  chk(!vistosC.includes(sM.id), 'o civil não vê o setor privado');
  const poM = await rpc(anM[1], 'participante_salvar_ponto', { p_participante: mil.participante_id, p_dados: JSON.stringify({ categoria: 'VESTIGIO', titulo: 'Pegada', lat: -25.605, lng: -49.395 }) });
  // 078: ações do militar feitas sem internet (id criado no aparelho; reenvio e exclusão repetida sem erro nem duplicação)
  await db.exec(ler('supabase/migracoes/078_militar_sem_internet.sql'));
  await db.exec(ler('supabase/migracoes/078_militar_sem_internet.sql'));
  chk(true, 'migração 078 executa duas vezes (idempotente)');
  const idS = '7a000000-0000-4000-8000-000000000001', idP = '7a000000-0000-4000-8000-000000000002';
  const sOff1 = await rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify(Object.assign({ novo_id: idS }, forma, { nome: 'Sem rede' })) });
  const sOff2 = await rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify(Object.assign({ novo_id: idS }, forma, { nome: 'Sem rede' })) });
  chk(sOff1.id === idS && sOff2.id === idS && (await db.query(`select count(*)::int n from public.setores where id = $1`, [idS])).rows[0].n === 1, 'setor criado sem internet nasce com o id do aparelho; o reenvio não duplica', [sOff1.id, sOff2.id]);
  const sOffSt = await rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: idS, p_dados: JSON.stringify({ status: 'concluido' }) });
  chk(sOffSt.status === 'concluido', 'a ação seguinte (situação) usa o id do aparelho');
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_salvar_setor', { p_participante: mil2.participante_id, p_id: null, p_dados: JSON.stringify(Object.assign({ novo_id: idS }, forma)) }))), 'outro militar não "reaproveita" o id de um setor que não é dele');
  chk(/dados_invalidos/.test(await erroDe(rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify(Object.assign({ novo_id: 'abc' }, forma)) }))), 'id do aparelho inválido: recusado');
  const pOff1 = await rpc(anM[1], 'participante_salvar_ponto', { p_participante: mil.participante_id, p_dados: JSON.stringify({ novo_id: idP, categoria: 'OUTRO', titulo: 'Sem rede', lat: -25.606, lng: -49.396 }) });
  const pOff2 = await rpc(anM[1], 'participante_salvar_ponto', { p_participante: mil.participante_id, p_dados: JSON.stringify({ novo_id: idP, categoria: 'OUTRO', titulo: 'Sem rede', lat: -25.606, lng: -49.396 }) });
  chk(pOff1.id === idP && pOff2.id === idP && (await db.query(`select count(*)::int n from public.pontos_interesse where id = $1`, [idP])).rows[0].n === 1, 'ponto criado sem internet: id do aparelho e reenvio sem duplicar');
  const pNormal = await rpc(anM[1], 'participante_salvar_ponto', { p_participante: mil.participante_id, p_dados: JSON.stringify({ categoria: 'OUTRO', titulo: 'Normal', lat: -25.607, lng: -49.397 }) });
  chk(pNormal.id && pNormal.id !== idP, 'sem novo_id continua igual (id do servidor)');
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_excluir_ponto', { p_participante: mil2.participante_id, p_id: idP }))), 'excluir o ponto de outro militar continua recusado');
  await rpc(anM[1], 'participante_excluir_ponto', { p_participante: mil.participante_id, p_id: idP });
  chk((await erroDe(rpc(anM[1], 'participante_excluir_ponto', { p_participante: mil.participante_id, p_id: idP }))) === null, 'excluir de novo o ponto que já saiu não é erro (reenvio)');
  await rpc(anM[1], 'participante_excluir_setor', { p_participante: mil.participante_id, p_id: idS });
  chk((await erroDe(rpc(anM[1], 'participante_excluir_setor', { p_participante: mil.participante_id, p_id: idS }))) === null, 'excluir de novo o setor que já saiu não é erro (reenvio)');
  await rpc(anM[1], 'participante_excluir_ponto', { p_participante: mil.participante_id, p_id: pNormal.id });
  chk(poM.visibilidade === 'publico' && /militar/.test(poM.criado_por_nome), 'militar marca ponto de interesse (público para a equipe)', poM);
  chk(/dados_invalidos/.test(await erroDe(rpc(anM[1], 'participante_salvar_ponto', { p_participante: mil.participante_id, p_dados: JSON.stringify({ categoria: 'VITIMA_ENCONTRADA', titulo: 'x', lat: -25.6, lng: -49.4 }) }))), 'categoria de vítima não (usa o relato de vítima)');
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_excluir_ponto', { p_participante: mil2.participante_id, p_id: poM.id }))), 'outro militar não exclui o ponto');
  // responsável desliga
  chk(/sem_permissao/.test(await erroDe(rpc(anM[1], 'definir_permissoes_militar', { p_operacao: opM.id, p_permissoes: JSON.stringify({ setores: true }) }))), 'militar não muda as próprias permissões');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'definir_permissoes_militar', { p_operacao: opM.id, p_permissoes: JSON.stringify({ setores: 'sim' }) }))), 'valor que não é sim/não: recusado');
  const pn = await rpc(resp1, 'definir_permissoes_militar', { p_operacao: opM.id, p_permissoes: JSON.stringify({ setores: false, situacao_setor: false, pontos: false, ver_setores: false }) });
  chk(pn.setores === false && pn.ver_setores === false, 'responsável desliga as funções', pn);
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify(forma) }))), 'desligado: não cria mais setor');
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_salvar_setor', { p_participante: mil2.participante_id, p_id: sM.id, p_dados: JSON.stringify({ status: 'concluido' }) }))), 'desligado: não muda a situação');
  chk(!(await rpc(anM[2], 'mapa_do_participante', { p_participante: mil2.participante_id })).setores.some((x) => x.id === sM.id), 'desligado "ver todos": o setor some para os outros');
  chk((await rpc(anM[1], 'mapa_do_participante', { p_participante: mil.participante_id })).setores.some((x) => x.id === sM.id && x.meu_criado), 'quem criou continua vendo o setor dele');
  chk((await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'permissoes_militar'`, [opM.id])).rows[0].n === 1, 'a mudança entra no diário');
  await rpc(resp1, 'definir_permissoes_militar', { p_operacao: opM.id, p_permissoes: JSON.stringify({ setores: true, pontos: true }) });
  await rpc(anM[1], 'participante_excluir_setor', { p_participante: mil.participante_id, p_id: sM.id });
  await rpc(anM[1], 'participante_excluir_ponto', { p_participante: mil.participante_id, p_id: poM.id });
  chk((await db.query(`select count(*)::int n from public.setores where id = $1`, [sM.id])).rows[0].n === 0, 'quem criou exclui o próprio setor e ponto');
  // 074: quem é responsável da operação exclui qualquer registro dela (mesmo sem ter criado); o militar edita só o que marcou
  const resp12 = await usuario('r12@cbm', false);
  await db.query(`insert into public.responsaveis (user_id, nome) values ($1, 'Sgt Doze')`, [resp12]);
  const pDoResp = await rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ categoria: 'OUTRO', titulo: 'Do responsável', lat: -25.62, lng: -49.4 }) });
  const sDoResp = await rpc(resp1, 'salvar_setor', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ nome: 'Setor do responsável', forma: 'poligono', pontos: [[-25.63, -49.41], [-25.63, -49.40], [-25.64, -49.40]] }) });
  chk(/sem_permissao/.test(await erroDe(rpc(resp12, 'excluir_ponto', { p_id: pDoResp.id }))), 'quem não é responsável da operação não exclui ponto');
  await db.query(`insert into public.operacao_responsaveis (operacao_id, user_id) values ($1, $2)`, [opM.id, resp12]);
  await rpc(resp12, 'excluir_ponto', { p_id: pDoResp.id });
  chk((await db.query(`select count(*)::int n from public.pontos_interesse where id = $1`, [pDoResp.id])).rows[0].n === 0, 'responsável adicionado exclui ponto que não criou');
  await rpc(resp12, 'excluir_setor', { p_id: sDoResp.id });
  chk((await db.query(`select count(*)::int n from public.setores where id = $1`, [sDoResp.id])).rows[0].n === 0, 'responsável adicionado exclui setor que não criou');
  const pMeu = await rpc(anM[1], 'participante_salvar_ponto', { p_participante: mil.participante_id, p_dados: JSON.stringify({ categoria: 'VESTIGIO', titulo: 'Pegada 2', lat: -25.606, lng: -49.396 }) });
  const editado = await rpc(anM[1], 'participante_editar_ponto', { p_participante: mil.participante_id, p_id: pMeu.id, p_dados: JSON.stringify({ titulo: 'Pegada revisada', categoria: 'RISCO' }) });
  chk(editado.titulo === 'Pegada revisada' && editado.categoria === 'RISCO' && /militar/.test(editado.atualizado_por_nome), 'militar edita o ponto que marcou', editado);
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_editar_ponto', { p_participante: mil2.participante_id, p_id: pMeu.id, p_dados: JSON.stringify({ titulo: 'x' }) }))), 'outro militar não edita o ponto');
  const pDoRespVivo = await rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ categoria: 'OUTRO', titulo: 'Do responsável vivo', lat: -25.621, lng: -49.4 }) });
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[1], 'participante_editar_ponto', { p_participante: mil.participante_id, p_id: pDoRespVivo.id, p_dados: JSON.stringify({ titulo: 'x' }) }))), 'militar não edita ponto do responsável');
  chk(/nome_invalido/.test(await erroDe(rpc(anM[1], 'participante_editar_ponto', { p_participante: mil.participante_id, p_id: pMeu.id, p_dados: JSON.stringify({ titulo: '  ' }) }))), 'militar: título vazio é recusado');
  const sMeu = await rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: null, p_dados: JSON.stringify(forma) });
  const sRen = await rpc(anM[1], 'participante_salvar_setor', { p_participante: mil.participante_id, p_id: sMeu.id, p_dados: JSON.stringify({ nome: 'Setor renomeado', observacoes: 'obs' }) });
  chk(sRen.nome === 'Setor renomeado' && sRen.observacoes === 'obs', 'militar edita o nome e as observações do setor que criou', sRen);
  chk(/funcao_nao_liberada/.test(await erroDe(rpc(anM[2], 'participante_salvar_setor', { p_participante: mil2.participante_id, p_id: sMeu.id, p_dados: JSON.stringify({ nome: 'Invadido' }) }))), 'outro militar não edita o nome do setor');
  await rpc(anM[1], 'participante_excluir_setor', { p_participante: mil.participante_id, p_id: sMeu.id });
  await rpc(anM[1], 'participante_excluir_ponto', { p_participante: mil.participante_id, p_id: pMeu.id });
  // 075: o participante recebe o local da operação (para o pacote de mapa offline)
  chk((await rpc(anM[1], 'local_da_operacao', { p_participante: mil.participante_id })).lat === null, 'operação sem endereço: o local vem vazio');
  await db.query(`update public.operacoes set local_lat = -25.43, local_lng = -49.27, local_endereco = 'Rua Teste, 100' where id = $1`, [opM.id]);
  const loc = await rpc(anM[1], 'local_da_operacao', { p_participante: mil.participante_id });
  chk(loc.lat === -25.43 && loc.lng === -49.27 && loc.endereco === 'Rua Teste, 100', 'participante lê o local da operação', loc);
  chk(/participante_invalido/.test(await erroDe(rpc(anM[2], 'local_da_operacao', { p_participante: mil.participante_id }))), 'outra conta não lê o local pelo participante dos outros');
  // 076: o responsável da operação apaga relatos (com o ponto criado a partir deles) e fotos dos participantes
  const relA = await rpc(anM[1], 'participante_enviar_mensagem', { p_participante: mil.participante_id, p_categoria: 'PISTA', p_texto: 'Pegada recente', p_lat: -25.6, p_lng: -49.4, p_client_id: uid(7001) });
  // 079: a mesma mensagem enviada de novo (ou em dois pedidos juntos) devolve a gravada, sem erro de duplicidade
  await db.exec(ler('supabase/migracoes/079_mensagem_reenvio_simultaneo.sql'));
  await db.exec(ler('supabase/migracoes/079_mensagem_reenvio_simultaneo.sql'));
  chk(true, 'migração 079 executa duas vezes (idempotente)');
  const relA2 = await rpc(anM[1], 'participante_enviar_mensagem', { p_participante: mil.participante_id, p_categoria: 'PISTA', p_texto: 'Pegada recente', p_lat: -25.6, p_lng: -49.4, p_client_id: uid(7001) });
  chk(relA2.id === relA.id && (await db.query(`select count(*)::int n from public.mensagens where client_id = $1`, [uid(7001)])).rows[0].n === 1, 'reenvio da mensagem (079) devolve a mesma, sem duplicar');
  const vit1 = await rpc(anM[1], 'participante_registrar_vitima', { p_participante: mil.participante_id, p_condicao: 'viva', p_lat: -25.6, p_lng: -49.4, p_client_id: uid(7004) });
  const vit2 = await rpc(anM[1], 'participante_registrar_vitima', { p_participante: mil.participante_id, p_condicao: 'viva', p_lat: -25.6, p_lng: -49.4, p_client_id: uid(7004) });
  chk(vit1.id === vit2.id && (await db.query(`select count(*)::int n from public.vitima_localizacoes where mensagem_id = $1`, [vit1.id])).rows[0].n === 1, 'reenvio do aviso de vítima (079) não duplica o registro');
  chk(/sem_permissao|permission denied|participante_invalido/.test(await erroDe(rpc(anM[2], 'participante_enviar_mensagem', { p_participante: mil.participante_id, p_categoria: 'PISTA', p_texto: 'x', p_client_id: uid(7001) }))), 'outra conta não lê a mensagem de outro participante pelo client_id');
  const ptRel = await rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ categoria: 'VESTIGIO', titulo: 'Do relato', lat: -25.6, lng: -49.4 }) });
  await db.query(`update public.pontos_interesse set mensagem_id = $1 where id = $2`, [relA.id, ptRel.id]);
  chk(/sem_permissao/.test(await erroDe(rpc(anM[1], 'excluir_relato', { p_id: relA.id }))), 'o participante não exclui o próprio relato pela função do responsável');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'excluir_relato', { p_id: relA.id }))), 'responsável de fora da operação não exclui relato');
  const saidaR = await rpc(resp1, 'enviar_mensagem', { p_participante: mil.participante_id, p_tipo: 'ATENCAO', p_texto: 'Atenção' });
  chk(/sem_permissao/.test(await erroDe(rpc(resp1, 'excluir_relato', { p_id: saidaR.id }))), 'mensagem do responsável para o participante não é relato: não exclui por aqui');
  const exR = await rpc(resp12, 'excluir_relato', { p_id: relA.id });
  chk(exR.pontos_excluidos === 1, 'responsável da operação (adicionado) exclui o relato e o ponto criado a partir dele', exR);
  chk((await db.query(`select (select count(*)::int from public.mensagens where id = $1) m, (select count(*)::int from public.pontos_interesse where id = $2) p`, [relA.id, ptRel.id])).rows[0].m === 0, 'o relato some do banco');
  const relB = await rpc(anM[1], 'participante_enviar_mensagem', { p_participante: mil.participante_id, p_categoria: 'AJUDA', p_texto: 'Preciso de ajuda', p_lat: -25.6, p_lng: -49.4, p_client_id: uid(7002) });
  const ptB = await rpc(resp1, 'salvar_ponto', { p_operacao: opM.id, p_id: null, p_dados: JSON.stringify({ categoria: 'OUTRO', titulo: 'Do relato B', lat: -25.6, lng: -49.4 }) });
  await db.query(`update public.pontos_interesse set mensagem_id = $1 where id = $2`, [relB.id, ptB.id]);
  const exB = await rpc(resp1, 'excluir_relato', { p_id: relB.id, p_com_ponto: false });
  chk(exB.pontos_excluidos === 0 && (await db.query(`select count(*)::int n from public.pontos_interesse where id = $1`, [ptB.id])).rows[0].n === 1, 'sem pedir para apagar o ponto, ele fica (só o vínculo se desfaz)');
  const cidFoto = uid(7003);
  await como(anM[1], `insert into storage.objects (bucket_id, name) values ('fotos', $1)`, [opM.id + '/' + mil.participante_id + '/' + cidFoto + '.jpg']);
  const fotoM = await rpc(anM[1], 'registrar_foto', { p_participante: mil.participante_id, p_client_id: cidFoto, p_origem: 'nenhuma', p_lat: null, p_lng: null, p_precisao: null, p_posicao_em: null, p_capturada_em: new Date().toISOString(), p_legenda: '', p_bytes: 1000, p_largura: 800, p_altura: 600 });
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'excluir_foto', { p_id: fotoM.id }))), 'responsável de fora da operação não exclui foto');
  await rpc(resp12, 'excluir_foto', { p_id: fotoM.id });
  chk((await db.query(`select count(*)::int n from public.fotos where id = $1`, [fotoM.id])).rows[0].n === 0, 'responsável da operação exclui a foto do participante');
  chk((await db.query(`select count(*)::int n from public.arquivos_pendentes where caminho = $1`, [opM.id + '/' + mil.participante_id + '/' + cidFoto + '.jpg'])).rows[0].n === 1, 'o arquivo da foto entra na fila para sair do Storage');
  // link público numa instalação sem a migração 050 (tabela categorias_ponto_estilo ausente): a 072 cria a tabela
  await db.exec('drop table public.categorias_ponto_estilo cascade');
  chk(/categorias_ponto_estilo|does not exist/.test(await erroDe(como(null, `select public.comando_publico($1, null) r`, [lk.token], 'anon'))), 'sem a tabela da 050, o link público falha (o caso relatado)');
  await db.exec(ler('supabase/migracoes/072_base_publico_mensagens_militar.sql'));
  const docPub = (await como(null, `select public.comando_publico($1, null) r`, [lk.token], 'anon')).rows[0].r;
  chk(docPub && docPub.tabelas && Array.isArray(docPub.tabelas.categorias_ponto_estilo), 'com a 072, o link público volta a abrir mesmo sem a 050');
  chk((await db.query(`select count(*)::int n from pg_tables where schemaname = 'public' and tablename = 'categorias_ponto_estilo'`)).rows[0].n === 1, 'a 072 deixa a tabela de categorias criada');
}

// --- Migração 073: link de militares só registra militar ---
console.log('\nLink de militares: só militar (073)');
{
  await db.exec(ler('supabase/migracoes/073_link_militar_so_militar.sql'));
  const op73 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 073', p_retencao_horas: 0 });
  const info73 = (await como(null, `select public.info_operacao($1) r`, [op73.token_militar], 'anon')).rows[0].r;
  chk(JSON.stringify(info73.tipos_permitidos) === '["militar"]', 'o link de militares devolve só "militar" (sem a escolha de civil)', info73.tipos_permitidos);
  const infoC73 = (await como(null, `select public.info_operacao($1) r`, [op73.token_civil], 'anon')).rows[0].r;
  chk(JSON.stringify(infoC73.tipos_permitidos) === '["civil"]', 'o link de civis devolve só "civil"', infoC73.tipos_permitidos);
  const an73 = await usuario(null, true);
  const p73 = await rpc(an73, 'ingressar', { p_token: op73.token_militar, p_nome: 'Sd Link', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  chk(p73.tipo === 'militar', 'pelo link de militares entra como militar, mesmo que a tela envie civil', p73.tipo);
  const an73c = await usuario(null, true);
  const p73c = await rpc(an73c, 'ingressar', { p_token: op73.token_civil, p_nome: 'Civil Link', p_tipo: 'militar', p_cpf: cpf, p_telefone: tel });
  chk(p73c.tipo === 'civil', 'pelo link de civis nunca entra como militar', p73c.tipo);
}

// --- Migração 077: bucket público "mapas" (mapa de ruas gratuito) ---
console.log('\nBucket público de mapas (077)');
{
  const b0 = (await db.query(`select public, file_size_limit from storage.buckets where id = 'mapas'`)).rows[0];
  chk(b0 && b0.public === true && Number(b0.file_size_limit) === 2147483648, 'schema.sql cria o bucket "mapas" público, até 2 GB por arquivo', b0);
  await db.exec(`update storage.buckets set public = false where id = 'mapas'`);
  await db.exec(ler('supabase/migracoes/077_bucket_mapas.sql'));
  await db.exec(ler('supabase/migracoes/077_bucket_mapas.sql'));
  const b1 = (await db.query(`select public from storage.buckets where id = 'mapas'`)).rows[0];
  chk(b1 && b1.public === true, 'a 077 (repetida) deixa o bucket público');
  chk(/row-level security|permission denied/.test(await erroDe(como(resp1, `insert into storage.objects (bucket_id, name) values ('mapas', 'parana.pmtiles')`))), 'responsável não grava no bucket de mapas pelo app');
}

console.log('SCI: recursos avulsos (migração 080)');
{
  const J = (o) => JSON.stringify(o);
  await db.exec(ler('supabase/migracoes/080_sci_recursos.sql'));
  await db.exec(ler('supabase/migracoes/080_sci_recursos.sql'));
  chk(true, 'migração 080 executa duas vezes (idempotente)');
  const op8 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 080', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const rec = (id, d, uid) => rpc(uid || resp1, 'sci2_recurso', { p_operacao: op8.id, p_id: id, p_dados: J(d) });
  chk(/recurso_sem_nome/.test(await erroDe(rec(null, { nome: '  ' }))), 'recurso sem nome: recusado');
  chk(/sem_permissao/.test(await erroDe(rec(null, { nome: 'Motosserra' }, resp2))), 'responsável de fora da operação não cadastra');
  const ms = await rec(null, { nome: 'Motosserra  Stihl', categoria: 'equipamento', quantidade: 3, instituicao: 'CBMPR' });
  chk(ms.nome === 'Motosserra Stihl' && ms.situacao === 'disponivel' && ms.quantidade === 3 && ms.checkin_em && !ms.designado_em, 'cadastro: disponível, com check-in e quantidade', ms);
  const amb = await rec(null, { nome: 'Ambulância SAMU 02', categoria: 'ambulancia', situacao: 'a_caminho' });
  chk(amb.situacao === 'a_caminho' && amb.checkin_em === null, 'recurso a caminho: ainda sem check-in', amb);
  const amb2 = await rec(amb.id, { situacao: 'disponivel' });
  chk(amb2.situacao === 'disponivel' && Boolean(amb2.checkin_em), 'chegada (check-in): disponível na Área de Espera', amb2);
  chk(/recurso_sem_destino/.test(await erroDe(rec(ms.id, { situacao: 'designado' }))), 'designar sem destino: recusado');
  const des = await rec(ms.id, { situacao: 'designado', destino: 'Rua das Flores, árvores caídas' });
  chk(des.situacao === 'designado' && des.destino === 'Rua das Flores, árvores caídas' && Boolean(des.designado_em), 'designado para um local', des);
  const volta = await rec(ms.id, { situacao: 'disponivel' });
  chk(volta.situacao === 'disponivel' && volta.destino === '' && volta.designado_em === null, 'voltou a disponível: o destino é limpo', volta);
  chk(/dados_invalidos/.test(await erroDe(rec(ms.id, { situacao: 'voando' }))) && /dados_invalidos/.test(await erroDe(rec(ms.id, { quantidade: 0 }))) &&
    /dados_invalidos/.test(await erroDe(rec(ms.id, { situacao: 'designado', setor_id: '00000000-0000-4000-8000-000000000000' }))), 'situação, quantidade e setor inválidos: recusados');
  chk((await como(resp2, 'select count(*)::int n from public.sci2_recursos where operacao_id = $1', [op8.id])).rows[0].n === 0, 'responsável de fora não lê os recursos');
  chk(/permission denied/.test(await erroDe(como(resp1, `insert into public.sci2_recursos (operacao_id, nome, criado_por_nome) values ($1, 'x', 'y')`, [op8.id]))), 'escrita direta na tabela: recusada');
  const dia = (await como(resp1, `select titulo, detalhe from public.diario where operacao_id = $1 and titulo like 'SCI · Recurso%' order by ocorrido_em, id`, [op8.id])).rows;
  chk(dia.some((x) => x.titulo === 'SCI · Recurso designado' && /Motosserra Stihl ×3 \(CBMPR\) → Rua das Flores/.test(x.detalhe)) && dia.some((x) => x.titulo === 'SCI · Recurso a caminho'), 'as mudanças de situação entram no diário', dia);
  const ex = await rec(amb.id, { excluir: true });
  chk(ex.excluido === true && (await como(resp1, 'select count(*)::int n from public.sci2_recursos where operacao_id = $1', [op8.id])).rows[0].n === 1, 'excluir do cadastro', ex);
}

console.log('Relatório resumido e IPO completo (migração 081)');
{
  const J = (o) => JSON.stringify(o);
  await db.exec(ler('supabase/migracoes/081_relatorio_resumido_ipo.sql'));
  await db.exec(ler('supabase/migracoes/081_relatorio_resumido_ipo.sql'));
  chk(true, 'migração 081 executa duas vezes (idempotente)');
  const op81 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 081', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  const cam81 = (n) => op81.id + '/81818181-0000-4000-8000-' + String(n).padStart(12, '0') + '.pdf';
  for (const n of [1, 2]) await como(resp1, `insert into storage.objects (bucket_id, name) values ('relatorios', $1)`, [cam81(n)]);
  const rs = await rpc(resp1, 'registrar_documento', { p_operacao: op81.id, p_caminho: cam81(1), p_paginas: 4, p_bytes: 900, p_sha256: null, p_tipo: 'resumido', p_referencia: null });
  chk(rs.tipo === 'resumido' && rs.referencia === null, 'relatório resumido: registrado sem referência', rs);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'registrar_documento', { p_operacao: op81.id, p_caminho: cam81(2), p_paginas: 1, p_bytes: 1, p_sha256: null, p_tipo: 'resumido', p_referencia: 'x' }))), 'resumido com referência: recusado');
  const dia81 = (await como(resp1, `select titulo from public.diario where operacao_id = $1 and tipo = 'relatorio_resumido'`, [op81.id])).rows;
  chk(dia81.length === 1 && dia81[0].titulo === 'Relatório resumido gerado', 'o diário registra o relatório resumido', dia81);
  // IPO de muitos dias (passava do limite antigo de 30 mil caracteres)
  const desd = Array.from({ length: 30 }, (_, k) => ({ dia: '2026-11-' + String((k % 28) + 1).padStart(2, '0'), texto: 'x'.repeat(1500) }));
  const ipoGrande = { natureza: 'BUSCA TERRESTRE – PESSOA', desdobramentos: desd };
  const sv = await rpc(resp1, 'salvar_ipo_operacao', { p_operacao: op81.id, p_ipo: J(ipoGrande) });
  chk(sv.ipo && sv.ipo.desdobramentos && sv.ipo.desdobramentos.length === 30, 'IPO com 30 dias de desdobramento (mais de 30 mil caracteres) é aceito');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_ipo_operacao', { p_operacao: op81.id, p_ipo: J({ texto: 'x'.repeat(210000) }) }))), 'IPO acima de 200 mil caracteres: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'salvar_ipo_operacao', { p_operacao: op81.id, p_ipo: J({ natureza: 'x' }) }))), 'quem não é responsável da operação não altera o IPO');
}

console.log('Retomar operação encerrada (migração 082)');
{
  const J = (o) => JSON.stringify(o);
  await db.exec(ler('supabase/migracoes/082_reabrir_operacao.sql'));
  await db.exec(ler('supabase/migracoes/082_reabrir_operacao.sql'));
  chk(true, 'migração 082 executa duas vezes (idempotente)');
  const op82 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 082', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  await rpc(resp1, 'encerrar_operacao', { p_operacao: op82.id });
  chk(/motivo_obrigatorio/.test(await erroDe(rpc(resp1, 'reabrir_operacao', { p_operacao: op82.id, p_motivo: '  a ' }))), 'retomar sem motivo: recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'reabrir_operacao', { p_operacao: op82.id, p_motivo: 'quero retomar' }))), 'quem não é responsável da operação não retoma');
  const re = await rpc(resp1, 'reabrir_operacao', { p_operacao: op82.id, p_motivo: 'Vítima avistada por morador,  retomar buscas' });
  chk(re.status === 'ativa' && re.encerrada_em === null && re.expira_em === null && re.reaberta_em && re.reaberta_por_nome === 'Sgt Um', 'retomar volta a operação para ativa e guarda quem retomou', re);
  const dia82 = (await db.query(`select tipo, detalhe from public.diario where operacao_id = $1 and tipo in ('operacao_reaberta_motivo') `, [op82.id])).rows;
  chk(dia82.length === 1 && dia82[0].detalhe === 'Vítima avistada por morador, retomar buscas', 'o motivo da retomada fica no diário', dia82);
  const reab = (await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and titulo ilike '%reaberta%'`, [op82.id])).rows[0].n;
  chk(reab >= 1, 'o diário registra "Operação reaberta"', reab);
  const de2 = await rpc(resp1, 'reabrir_operacao', { p_operacao: op82.id, p_motivo: 'de novo' });
  chk(de2.status === 'ativa', 'retomar operação já ativa não faz nada');
  // a operação retomada aceita alterações de novo e pode ser encerrada outra vez
  const enc2 = await rpc(resp1, 'encerrar_operacao', { p_operacao: op82.id });
  chk(enc2.status === 'encerrada', 'operação retomada pode ser encerrada de novo', enc2);
  // arquivada / dados apagados: não volta
  await db.exec('alter table public.operacoes disable trigger operacoes_cadastro_encerrada');   // só para montar o caso
  await db.query(`update public.operacoes set arquivada_em = now() where id = $1`, [op82.id]);
  chk(/reabrir_arquivada/.test(await erroDe(rpc(resp1, 'reabrir_operacao', { p_operacao: op82.id, p_motivo: 'quero retomar' }))), 'operação arquivada não é retomada');
  await db.query(`update public.operacoes set arquivada_em = null, dados_apagados_em = now() where id = $1`, [op82.id]);
  await db.exec('alter table public.operacoes enable trigger operacoes_cadastro_encerrada');
  chk(/reabrir_dados_apagados/.test(await erroDe(rpc(resp1, 'reabrir_operacao', { p_operacao: op82.id, p_motivo: 'quero retomar' }))), 'operação com dados apagados não é retomada');
  chk(/permission denied|sem_permissao/.test(await erroDe(como(null, `select public.reabrir_operacao($1, 'x y z')`, [op82.id], 'anon'))), 'anônimo não chama reabrir_operacao');
  // salvaguarda dos 30 dias conta da retomada
  const op82b = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 082B', p_retencao_horas: 0, p_dados: J({ tipo: 'terrestre' }) });
  await db.query(`update public.operacoes set criada_em = now() - interval '40 days', reaberta_em = now() - interval '2 days' where id = $1`, [op82b.id]);
  await db.query(`select public.purgar_expiradas()`);
  const st = (await db.query(`select status from public.operacoes where id = $1`, [op82b.id])).rows[0].status;
  chk(st === 'ativa', 'operação retomada há pouco não é encerrada pela salvaguarda dos 30 dias', st);
}

console.log('IPO (Diário): trilhas de cada dia (migração 083)');
{
  await db.exec(ler('supabase/migracoes/083_ipo_diario.sql').replace(/^notify .*$/m, ''));
  await db.exec(ler('supabase/migracoes/083_ipo_diario.sql').replace(/^notify .*$/m, ''));
  chk(true, 'migração 083 executa duas vezes (idempotente)');
  const op83 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 083', p_retencao_horas: 0 });
  const an83 = [await usuario(null, true), await usuario(null, true)];
  const p83 = [];
  for (let i = 0; i < 2; i++) p83.push(await rpc(an83[i], 'ingressar', { p_token: op83.token_civil, p_nome: 'Dia ' + (i + 1), p_tipo: 'civil', p_cpf: cpf, p_telefone: tel }));
  // pessoa 1: 3 pontos no dia 10 (um na base, um com precisão ruim) e 2 no dia 11; pessoa 2: só no dia 11
  const ins = (p, lat, quando, prec, base) => db.query(`insert into public.posicoes (operacao_id, participante_id, client_id, lat, lng, precisao, registrado_em, recebido_em, na_base)
    values ($1, $2, gen_random_uuid(), $3, -49.3, $4, ($5::timestamp at time zone 'America/Sao_Paulo'), now(), $6)`, [op83.id, p.participante_id, lat, prec, quando, base]);
  await ins(p83[0], -25.500, '2026-11-10 08:00', 8, true);
  await ins(p83[0], -25.501, '2026-11-10 09:00', 8, false);
  await ins(p83[0], -25.510, '2026-11-10 10:00', 8, false);
  await ins(p83[0], -25.600, '2026-11-10 11:00', 500, false);
  await ins(p83[0], -25.520, '2026-11-11 23:30', 8, false);
  await ins(p83[0], -25.530, '2026-11-11 23:50', 8, false);
  await ins(p83[1], -25.400, '2026-11-11 07:00', 8, false);
  await ins(p83[1], -25.401, '2026-11-11 07:10', 8, false);
  const r = await rpc(resp1, 'relatorio_trilhas_dias', { p_operacao: op83.id, p_ini: '2026-11-10', p_fim: '2026-11-11', p_fuso: 'America/Sao_Paulo' });
  const de = (nome, dia) => r.find((x) => x.nome === nome && x.dia === dia);
  chk(r.length === 3, 'uma linha por pessoa e por dia', r.map((x) => x.nome + ' ' + x.dia));
  const d10 = de('Dia 1', '2026-11-10');
  chk(d10 && d10.n === 3 && d10.pontos.length === 2, 'dia 10: conta o ponto da base, mas a linha não passa por ele; precisão ruim fica de fora', d10);
  chk(d10 && Math.abs(d10.km - 1.0) < 0.1, 'quilômetros do dia (sem a base)', d10 && d10.km);
  chk(de('Dia 1', '2026-11-11') && de('Dia 1', '2026-11-11').n === 2, 'o dia é contado no fuso informado (23h30 e 23h50 ficam no dia 11)');
  chk(de('Dia 2', '2026-11-11') && !de('Dia 2', '2026-11-10'), 'quem não andou no dia não aparece nele');
  const so10 = await rpc(resp1, 'relatorio_trilhas_dias', { p_operacao: op83.id, p_ini: '2026-11-10', p_fim: '2026-11-10', p_fuso: 'Fuso/Invalido' });
  chk(so10.length === 1 && so10[0].dia === '2026-11-10', 'período de um dia só (fuso inválido usa o de Brasília)', so10);
  // trecho apagado com a borracha não entra
  await rpc(resp1, 'salvar_trilha_oculta', { p_participante: p83[1].participante_id, p_intervalos: JSON.stringify([{ de: '2026-11-11T09:59:00Z', ate: '2026-11-11T10:11:00Z' }]) });
  const r2 = await rpc(resp1, 'relatorio_trilhas_dias', { p_operacao: op83.id, p_ini: '2026-11-11', p_fim: '2026-11-11', p_fuso: 'America/Sao_Paulo' });
  chk(!r2.find((x) => x.nome === 'Dia 2'), 'trecho apagado com a borracha não entra no relatório', r2.map((x) => x.nome));
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'relatorio_trilhas_dias', { p_operacao: op83.id, p_ini: '2026-11-10', p_fim: '2026-11-11' }))), 'quem não é responsável da operação não lê as trilhas');
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'relatorio_trilhas_dias', { p_operacao: op83.id, p_ini: '2026-11-11', p_fim: '2026-11-10' }))), 'período invertido: recusado');
  chk(/permission denied|sem_permissao/.test(await erroDe(como(null, `select public.relatorio_trilhas_dias($1, '2026-11-10', '2026-11-11')`, [op83.id], 'anon'))), 'anônimo não chama relatorio_trilhas_dias');
}

console.log('Tirar a localização de uma pessoa do mapa (migração 084)');
{
  const migr84 = ler('supabase/migracoes/084_tirar_do_mapa.sql').replace(/^notify .*$/m, '');
  await db.exec(migr84);
  await db.exec(migr84);
  chk(true, 'migração 084 executa duas vezes (idempotente)');
  const op84 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 084', p_retencao_horas: 0, p_dados: JSON.stringify({ tipo: 'terrestre', local_lat: -25.5, local_lng: -49.3 }) });
  const an84 = [await usuario(null, true), await usuario(null, true)];
  const p84 = [];
  for (let i = 0; i < 2; i++) p84.push(await rpc(an84[i], 'ingressar', { p_token: op84.token_civil, p_nome: 'Longe ' + (i + 1), p_tipo: 'civil', p_cpf: cpf, p_telefone: tel }));
  const k84 = (n) => 9700 + n;
  await enviaT(an84[0], p84[0].participante_id, [pt(k84(1), -23.0, -50.0, Date.now() - 9000), pt(k84(2), -23.001, -50.0, Date.now() - 8000)]);
  await enviaT(an84[1], p84[1].participante_id, [pt(k84(3), -25.5, -49.3, Date.now() - 7000), pt(k84(4), -25.5001, -49.3, Date.now() - 6000)]);
  const lk84 = await rpc(resp1, 'comando_publico_gerar', { p_operacao: op84.id });
  const antes = await anonRpc('comando_publico', lk84.token, null);
  chk(antes.tabelas.participantes.length === 2 && antes.tabelas.posicoes.length === 4, 'antes: as duas pessoas e as quatro posições no link público');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'tirar_do_mapa', { p_participante: p84[0].participante_id, p_fora: true }))), 'quem não é responsável da operação não tira ninguém do mapa');
  chk(/permission denied|sem_permissao/.test(await erroDe(como(null, `select public.tirar_do_mapa($1, true)`, [p84[0].participante_id], 'anon'))), 'anônimo não chama tirar_do_mapa');
  const t = await rpc(resp1, 'tirar_do_mapa', { p_participante: p84[0].participante_id, p_fora: true });
  chk(t.fora_do_mapa_em && t.fora_do_mapa_por_nome === 'Sgt Um', 'tirar do mapa guarda quando e quem', t);
  const nPos = (await db.query(`select count(*)::int n from public.posicoes where participante_id = $1`, [p84[0].participante_id])).rows[0].n;
  chk(nPos === 2, 'nenhuma posição é apagada', nPos);
  const dep = await anonRpc('comando_publico', lk84.token, null);
  chk(dep.tabelas.participantes.length === 1 && dep.tabelas.posicoes.length === 2 && dep.tabelas.posicoes.every((x) => x.participante_id === p84[1].participante_id), 'o link público não traz a pessoa nem as posições dela', dep.tabelas.participantes.length);
  const pg = await anonRpc('comando_publico_posicoes', lk84.token, 0, 5000);
  chk(pg.posicoes.length === 2 && pg.posicoes.every((x) => x.participante_id === p84[1].participante_id), 'as posições em partes do link público também não trazem a pessoa');
  const eq = await rpc(an84[1], 'trilhas_da_equipe', { p_participante: p84[1].participante_id });
  chk(eq.length === 0, 'o mapa dos colegas não traz a trilha de quem está fora do mapa', eq.length);
  const dia84 = (await db.query(`select titulo, detalhe from public.diario where operacao_id = $1 and tipo = 'pessoa_fora_do_mapa'`, [op84.id])).rows;
  chk(dia84.length === 1 && dia84[0].detalhe === 'Longe 1', 'o diário registra quem foi tirado do mapa', dia84);
  const de2 = await rpc(resp1, 'tirar_do_mapa', { p_participante: p84[0].participante_id, p_fora: true });
  chk(de2.fora_do_mapa_em === t.fora_do_mapa_em && (await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'pessoa_fora_do_mapa'`, [op84.id])).rows[0].n === 1, 'tirar de novo não muda nada nem repete no diário');
  // continua mandando posição: segue fora do mapa
  await enviaT(an84[0], p84[0].participante_id, [pt(k84(5), -23.002, -50.0, Date.now() - 3000)]);
  chk((await rpc(resp1, 'tirar_do_mapa', { p_participante: p84[0].participante_id, p_fora: true })).fora_do_mapa_em === t.fora_do_mapa_em, 'a pessoa que segue mandando posição continua fora do mapa');
  // entra de novo: volta ao mapa
  await rpc(an84[0], 'ingressar', { p_token: op84.token_civil, p_nome: 'Longe 1', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const volta = (await db.query(`select fora_do_mapa_em, fora_do_mapa_por_nome from public.participantes where id = $1`, [p84[0].participante_id])).rows[0];
  chk(volta.fora_do_mapa_em === null && volta.fora_do_mapa_por_nome === null, 'quem entra de novo na operação volta ao mapa', volta);
  // mostrar de novo, pelo responsável
  await rpc(resp1, 'tirar_do_mapa', { p_participante: p84[1].participante_id, p_fora: true });
  const mostra = await rpc(resp1, 'tirar_do_mapa', { p_participante: p84[1].participante_id, p_fora: false });
  chk(mostra.fora_do_mapa_em === null && (await db.query(`select count(*)::int n from public.diario where operacao_id = $1 and tipo = 'pessoa_no_mapa'`, [op84.id])).rows[0].n === 1, 'mostrar de novo limpa e registra no diário', mostra);
  // responsável também pode ser tirado
  const rr = await rpc(resp1, 'entrar_como_responsavel', { p_operacao: op84.id });
  const tr = await rpc(resp1, 'tirar_do_mapa', { p_participante: rr.id, p_fora: true });
  chk(tr.fora_do_mapa_em, 'um responsável também pode ser tirado do mapa');
  await rpc(resp1, 'entrar_como_responsavel', { p_operacao: op84.id });
  chk((await db.query(`select fora_do_mapa_em from public.participantes where id = $1`, [rr.id])).rows[0].fora_do_mapa_em !== null, 'abrir o painel de novo não traz o responsável de volta ao mapa');
  // operação encerrada: não muda
  await rpc(resp1, 'encerrar_operacao', { p_operacao: op84.id });
  chk(/operacao_encerrada/.test(await erroDe(rpc(resp1, 'tirar_do_mapa', { p_participante: p84[1].participante_id, p_fora: true }))), 'operação encerrada: não tira ninguém do mapa');
}

console.log('Trilhas de cada dia em trechos (migração 085)');
{
  const m85 = ler('supabase/migracoes/085_trilhas_dias_trechos.sql').replace(/^notify .*$/m, '');
  await db.exec(m85); await db.exec(m85);
  chk(true, 'migração 085 executa duas vezes (idempotente)');
  const op85 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 085', p_retencao_horas: 0 });
  const an85 = await usuario(null, true);
  const p85 = await rpc(an85, 'ingressar', { p_token: op85.token_civil, p_nome: 'Trecho', p_tipo: 'civil', p_cpf: cpf, p_telefone: tel });
  const ins = (lat, quando) => db.query(`insert into public.posicoes (operacao_id, participante_id, client_id, lat, lng, precisao, registrado_em, recebido_em)
    values ($1, $2, gen_random_uuid(), $3, -49.3, 8, ($4::timestamp at time zone 'America/Sao_Paulo'), now())`, [op85.id, p85.participante_id, lat, quando]);
  // andando (a cada 30 s), falha de 70 min, volta em outro lugar e anda de novo; depois um salto impossível (10 km em 30 s)
  for (let k = 0; k < 5; k++) await ins(-25.5000 + k * 0.0003, '2026-11-15 08:0' + k + ':00');
  for (let k = 0; k < 4; k++) await ins(-25.6000 + k * 0.0003, '2026-11-15 09:1' + k + ':00');
  await ins(-25.6000 + 4 * 0.0003, '2026-11-15 09:14:00');
  await ins(-25.7000, '2026-11-15 09:14:30');
  await ins(-25.7003, '2026-11-15 09:15:00');
  const r = (await rpc(resp1, 'relatorio_trilhas_dias', { p_operacao: op85.id, p_ini: '2026-11-15', p_fim: '2026-11-15', p_fuso: 'America/Sao_Paulo' }))[0];
  chk(Array.isArray(r.segmentos) && r.segmentos.length === 3, 'a trilha vem em 3 trechos: antes da falha, depois dela e depois do salto impossível', r.segmentos && r.segmentos.length);
  chk(r.segmentos[0].length === 5 && r.segmentos[0].every((p) => p[0] > -25.55), 'o 1º trecho fica antes da falha (não liga ao lugar onde voltou)');
  chk(r.km < 3, 'os quilômetros não somam o salto da falha nem o impossível', r.km);
  chk(r.pontos.length === 12, '"pontos" continua vindo (compatível)', r.pontos.length);
}

console.log('Designação sem destino no mapa (migração 086)');
{
  const m86 = ler('supabase/migracoes/086_designacao_sem_destino.sql').replace(/^notify .*$/m, '');
  await db.exec(m86); await db.exec(m86);
  chk(true, 'migração 086 executa duas vezes (idempotente)');
  const op86 = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 086 vendaval', p_retencao_horas: 0 });
  const g86 = await rpc(resp1, 'salvar_grupo', { p_operacao: op86.id, p_id: null, p_dados: JSON.stringify({ nome: 'Corte de árvores', cor: '#22c55e' }) });
  const r86 = await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: g86.id, p_dados: JSON.stringify({ disponibilidade: 'designado', disponibilidade_obs: 'Corte de árvores na Rua das Flores' }) });
  chk(r86.grupo.disponibilidade === 'designado' && r86.grupo.disponibilidade_obs === 'Corte de árvores na Rua das Flores', 'equipe designada para uma tarefa, sem destino no mapa');
  const dia86 = (await db.query(`select titulo from public.diario where operacao_id = $1 and tipo = 'equipe_recursos' order by ocorrido_em desc limit 1`, [op86.id])).rows[0];
  chk(dia86 && /DESIGNADA/.test(dia86.titulo), 'o diário registra a designação', dia86 && dia86.titulo);
  chk(/dados_invalidos/.test(await erroDe(rpc(resp1, 'salvar_recursos_grupo', { p_grupo: g86.id, p_dados: JSON.stringify({ disponibilidade: 'dormindo' }) }))), 'valor desconhecido continua recusado');
  const v86 = await rpc(resp1, 'salvar_recursos_grupo', { p_grupo: g86.id, p_dados: JSON.stringify({ disponibilidade: 'disponivel', disponibilidade_obs: '' }) });
  chk(v86.grupo.disponibilidade === 'disponivel', 'volta a ficar disponível');
}

console.log('Encerramento automático por inatividade (migração 087)');
{
  const m87 = ler('supabase/migracoes/087_encerrar_inativas.sql').replace(/^notify .*$/m, '');
  await db.exec(m87); await db.exec(m87);
  chk(true, 'migração 087 executa duas vezes (idempotente)');
  const setor87 = (op) => rpc(resp1, 'salvar_setor', { p_operacao: op, p_id: null, p_dados: JSON.stringify({ nome: 'S87', forma: 'circulo', centro_lat: -25.25, centro_lng: -48.81, raio_m: 300 }) });
  const opA = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 087 esquecida', p_retencao_horas: 0 });
  const opB = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 087 em uso', p_retencao_horas: 0 });
  const opC = await rpc(resp1, 'criar_operacao', { p_codigo: 'OP 087 trinta dias', p_retencao_horas: 72 });
  await setor87(opA.id); await setor87(opB.id); await setor87(opC.id);
  const T = (await db.query(`select (now() - interval '9 days') t`)).rows[0].t;
  // monta o passado sem os gatilhos (só para o caso de teste)
  await db.exec(`set session_replication_role = replica`);
  for (const [id, criada, mov] of [[opA.id, '20 days', '9 days'], [opB.id, '20 days', '3 days'], [opC.id, '40 days', '0 days']]) {
    await db.query(`update public.operacoes set criada_em = now() - $2::interval, atualizado_em = now() - $2::interval where id = $1`, [id, criada]);
    await db.query(`update public.diario set registrado_em = now() - $2::interval where operacao_id = $1`, [id, criada]);
    await db.query(`update public.setores set atualizado_em = now() - $2::interval where operacao_id = $1`, [id, mov]);
  }
  await db.query(`update public.setores set atualizado_em = $2 where operacao_id = $1`, [opA.id, T]);
  await db.exec(`set session_replication_role = origin`);
  chk(String((await db.query(`select public.ultima_movimentacao_operacao($1) u`, [opA.id])).rows[0].u) === String(T), 'última movimentação = o setor mexido há 9 dias');
  const pg87 = (await db.query(`select public.purgar_expiradas() r`)).rows[0].r;
  chk(pg87.operacoes_inativas_encerradas >= 1 && pg87.operacoes_apagadas === 0, 'a limpeza diária encerra a inativa e não apaga nada', pg87);
  const a = (await db.query(`select status, encerrada_em, encerrada_auto_em, dados_apagados_em, expira_em from public.operacoes where id = $1`, [opA.id])).rows[0];
  chk(a.status === 'encerrada', 'operação sem movimentação há mais de 7 dias é encerrada', a.status);
  chk(String(a.encerrada_em) === String(T), 'a data de encerramento é a da última movimentação, não a de hoje', a.encerrada_em);
  chk(a.encerrada_auto_em && Date.now() - new Date(a.encerrada_auto_em).getTime() < 3600e3, 'encerrada_auto_em guarda quando a limpeza encerrou');
  chk(a.dados_apagados_em === null && a.expira_em === null, 'nada marcado para apagar');
  chk(Number((await db.query(`select count(*) n from public.setores where operacao_id = $1`, [opA.id])).rows[0].n) === 1, 'o setor da operação continua lá');
  const dA = (await db.query(`select tipo, ocorrido_em, detalhe from public.diario where operacao_id = $1 and tipo in ('operacao_encerrada', 'operacao_encerrada_auto') order by tipo`, [opA.id])).rows;
  chk(dA.length === 2 && dA.every((x) => String(x.ocorrido_em) === String(T)) && /Retomar/.test(dA[1].detalhe), 'o diário registra o encerramento automático na data da última movimentação', dA);
  chk((await db.query(`select status from public.operacoes where id = $1`, [opB.id])).rows[0].status === 'ativa', 'operação com movimentação há 3 dias continua ativa');
  const cand = (await db.query(`select public.servidor_arquivo_candidatas(7, 100) id`)).rows.map((x) => x.id);
  chk(!cand.includes(opA.id), 'o arquivamento conta a partir do encerramento real: a encerrada hoje não é arquivada já', cand);
  // salvaguarda dos 30 dias: encerra, mas não apaga mais nada (correção da 082)
  const c = (await db.query(`select status, dados_apagados_em, expira_em from public.operacoes where id = $1`, [opC.id])).rows[0];
  chk(c.status === 'encerrada' && c.dados_apagados_em === null && c.expira_em === null, 'salvaguarda dos 30 dias encerra sem marcar dados para apagar', c);
  chk(Number((await db.query(`select count(*) n from public.setores where operacao_id = $1`, [opC.id])).rows[0].n) === 1, 'o setor da operação dos 30 dias continua lá');
  await db.query(`select public.purgar_expiradas()`);
  chk((await db.query(`select dados_apagados_em from public.operacoes where id = $1`, [opC.id])).rows[0].dados_apagados_em === null, 'nem na rodada seguinte os dados são apagados');
  // retomar limpa a marca; a operação retomada não é encerrada de novo na hora
  const rA = await rpc(resp1, 'reabrir_operacao', { p_operacao: opA.id, p_motivo: 'a busca continua' });
  chk(rA.status === 'ativa' && rA.encerrada_auto_em === null, 'retomar limpa o encerramento automático', rA);
  await db.query(`select public.purgar_expiradas()`);
  chk((await db.query(`select status from public.operacoes where id = $1`, [opA.id])).rows[0].status === 'ativa', 'operação retomada agora não é encerrada pela limpeza');
  chk(/permission denied/.test(await erroDe(como(resp1, `select public.encerrar_operacoes_inativas(7)`)) || ''), 'encerrar_operacoes_inativas só roda no servidor');
  chk(/permission denied/.test(await erroDe(como(resp1, `select public.ultima_movimentacao_operacao($1)`, [opB.id])) || ''), 'ultima_movimentacao_operacao só roda no servidor');
}

console.log('Perfil de funções do responsável (migração 088)');
{
  const m88 = ler('supabase/migracoes/088_perfil_funcoes.sql').replace(/^notify .*$/m, '');
  await db.exec(m88); await db.exec(m88);
  chk(true, 'migração 088 executa duas vezes (idempotente)');
  const proprio = async (uid) => (await como(uid, `select perfil_funcoes, funcoes_ocultas from public.responsaveis where user_id = $1`, [uid])).rows[0];
  const p0 = await proprio(resp2);
  chk(p0 && p0.perfil_funcoes === 'completo' && p0.funcoes_ocultas.length === 0, 'quem já existia fica com o perfil completo', p0);
  const l1 = await rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'personalizado', p_ocultas: ['sci', 'poa', 'sci', 'drone'] });
  const r2 = l1.find((x) => x.user_id === resp2);
  chk(r2.perfil_funcoes === 'personalizado' && JSON.stringify(r2.funcoes_ocultas) === JSON.stringify(['drone', 'poa', 'sci']), 'o administrador define as funções escondidas (sem repetir)', r2);
  const p1 = await proprio(resp2);
  chk(p1.perfil_funcoes === 'personalizado' && p1.funcoes_ocultas.includes('sci'), 'a própria pessoa lê o seu perfil (para a tela)', p1);
  const l2 = await rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'acompanhamento', p_ocultas: ['sci'] });
  chk(l2.find((x) => x.user_id === resp2).funcoes_ocultas.length === 0, 'perfil pronto não guarda lista de escondidas');
  chk(/perfil_funcoes_invalido/.test(await erroDe(rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'tudo', p_ocultas: [] }))), 'perfil desconhecido é recusado');
  chk(/perfil_funcoes_invalido/.test(await erroDe(rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'personalizado', p_ocultas: ['<script>'] }))), 'chave de função estranha é recusada');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'completo', p_ocultas: [] }))), 'quem não é administrador não muda o próprio perfil');
  chk(/permission denied/.test(await erroDe(como(resp2, `update public.responsaveis set perfil_funcoes = 'completo' where user_id = $1`, [resp2])) || ''), 'ninguém altera a tabela direto');
  await rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'completo', p_ocultas: [] });
}

console.log('Treinamento de cães (migração 089)');
{
  const m89 = ler('supabase/migracoes/089_treinamento_caes.sql').replace(/^notify .*$/m, '');
  await db.exec(m89); await db.exec(m89);
  chk(true, 'migração 089 executa duas vezes (idempotente)');
  const cao = await rpc(resp1, 'k9_salvar', { p_tipo: 'cao', p_id: null, p_dados: { nome: 'Thor', raca: 'Pastor Alemão' } });
  chk(cao.id && cao.tipo === 'cao' && cao.dados.nome === 'Thor', 'o responsável guarda um cão', cao);
  const alt = await rpc(resp1, 'k9_salvar', { p_tipo: 'cao', p_id: cao.id, p_dados: { nome: 'Thor II' } });
  chk(alt.id === cao.id && alt.dados.nome === 'Thor II', 'alterar mantém o mesmo registro');
  const l1 = await rpc(resp1, 'k9_listar', {});
  chk(l1.length === 1 && l1[0].dados.nome === 'Thor II', 'a lista traz só o que é da pessoa', l1);
  chk((await rpc(resp2, 'k9_listar', {})).length === 0, 'outro responsável não vê nada do primeiro');
  chk(/k9_registro_nao_encontrado/.test(await erroDe(rpc(resp2, 'k9_salvar', { p_tipo: 'cao', p_id: cao.id, p_dados: { nome: 'Roubado' } }))), 'ninguém altera registro de outra pessoa');
  chk(/k9_registro_nao_encontrado/.test(await erroDe(rpc(resp2, 'k9_excluir', { p_id: cao.id }))), 'ninguém exclui registro de outra pessoa');
  chk(/k9_registro_invalido/.test(await erroDe(rpc(resp1, 'k9_salvar', { p_tipo: 'cao', p_id: null, p_dados: { nome: '  ' } }))), 'cão sem nome é recusado');
  chk(/k9_registro_invalido/.test(await erroDe(rpc(resp1, 'k9_salvar', { p_tipo: 'viatura', p_id: null, p_dados: { nome: 'x' } }))), 'tipo desconhecido é recusado');
  chk(/k9_registro_invalido/.test(await erroDe(rpc(resp1, 'k9_salvar', { p_tipo: 'sessao', p_id: null, p_dados: { fase: 1 } }))), 'sessão sem cão é recusada');
  chk(/k9_registro_invalido/.test(await erroDe(rpc(resp1, 'k9_salvar', { p_tipo: 'binomio', p_id: null, p_dados: { cao_id: 'a' } }))), 'binômio sem condutor é recusado');
  chk(/k9_registro_invalido/.test(await erroDe(rpc(resp1, 'k9_salvar', { p_tipo: 'local', p_id: null, p_dados: { nome: 'x', obs: 'a'.repeat(61000) } }))), 'registro enorme é recusado');
  // configuração: uma só por pessoa, sempre substitui
  const c1 = await rpc(resp1, 'k9_salvar', { p_tipo: 'config', p_id: null, p_dados: { meta_semanal: 4 } });
  const c2 = await rpc(resp1, 'k9_salvar', { p_tipo: 'config', p_id: null, p_dados: { meta_semanal: 5 } });
  chk(c1.id === c2.id && c2.dados.meta_semanal === 5, 'a configuração é uma só e se substitui', c2);
  chk(/k9_registro_nao_encontrado/.test(await erroDe(rpc(resp1, 'k9_excluir', { p_id: c1.id }))), 'a configuração não se exclui');
  // exclusão tira só o registro pedido
  const sess = await rpc(resp1, 'k9_salvar', { p_tipo: 'sessao', p_id: null, p_dados: { cao: 'Thor II', fase: 1 } });
  await rpc(resp1, 'k9_excluir', { p_id: sess.id });
  const l2 = await rpc(resp1, 'k9_listar', {});
  chk(l2.length === 2 && !l2.some((x) => x.id === sess.id) && l2.some((x) => x.id === cao.id), 'excluir tira só o registro pedido');
  // tabela fechada para escrita direta e leitura só do dono
  chk(/permission denied/.test(await erroDe(como(resp1, `insert into public.k9_registros (tipo, dados) values ('cao', '{"nome":"x"}')`)) || ''), 'ninguém escreve direto na tabela');
  chk((await como(resp2, `select id from public.k9_registros`)).rows.length === 0, 'a leitura direta também respeita o dono');
  chk(/permission denied|sem_permissao/.test(await erroDe(como(null, `select public.k9_listar()`, [], 'anon')) || ''), 'sem login não lê');
}

console.log('Perfis de acesso criados pelo administrador (migração 090)');
{
  const m90 = ler('supabase/migracoes/090_perfis_acesso.sql').replace(/^notify .*$/m, '');
  await db.exec(m90); await db.exec(m90);
  chk(true, 'migração 090 executa duas vezes (idempotente)');
  const lp = await rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: '  Só   ver o mapa ', p_descricao: 'Mapa e camadas', p_funcoes: ['camadas', 'filtro-mapa', 'camadas'] });
  const mapa = lp.find((x) => x.nome === 'Só ver o mapa');
  chk(mapa && JSON.stringify(mapa.funcoes) === JSON.stringify(['camadas', 'filtro-mapa']) && Number(mapa.pessoas) === 0, 'o administrador cria um perfil (nome limpo, funções sem repetir)', lp);
  chk(/perfil_acesso_nome_repetido/.test(await erroDe(rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: 'só VER o mapa', p_descricao: '', p_funcoes: [] }))), 'nome repetido (maiúsculas não contam) é recusado');
  chk(/perfil_acesso_invalido/.test(await erroDe(rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: 'x', p_descricao: '', p_funcoes: [] }))), 'nome curto é recusado');
  chk(/perfil_acesso_invalido/.test(await erroDe(rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: 'Outro', p_descricao: '', p_funcoes: ['<b>'] }))), 'chave de função estranha é recusada');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: 'Meu', p_descricao: '', p_funcoes: [] }))), 'quem não é administrador não cria perfil');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_listar_perfis_acesso', {}))), 'quem não é administrador não lista os perfis');
  chk((await como(resp2, `select id from public.perfis_acesso`)).rows.length === 0, 'sem perfil, o responsável não lê nenhum perfil');
  // atribuir a uma pessoa
  const lr = await rpc(resp1, 'admin_definir_perfil_acesso', { p_user: resp2, p_perfil: mapa.id });
  const r2 = lr.find((x) => x.user_id === resp2);
  chk(r2.perfil_id === mapa.id && r2.perfil_nome === 'Só ver o mapa' && r2.perfil_lista.includes('camadas'), 'o administrador dá o perfil a uma pessoa (a lista mostra o nome)', r2);
  const proprio = (await como(resp2, `select p.nome, p.funcoes from public.responsaveis r join public.perfis_acesso p on p.id = r.perfil_id where r.user_id = $1`, [resp2])).rows[0];
  chk(proprio && proprio.nome === 'Só ver o mapa', 'a pessoa lê o próprio perfil (para a tela)', proprio);
  chk((await como(resp2, `select id from public.perfis_acesso`)).rows.length === 1, 'e só o próprio');
  chk(/permission denied/.test(await erroDe(como(resp2, `update public.perfis_acesso set funcoes = '{sci}'`)) || ''), 'ninguém altera a tabela direto');
  chk(/permission denied/.test(await erroDe(como(resp2, `update public.responsaveis set perfil_id = null where user_id = $1`, [resp2])) || ''), 'a pessoa não troca o próprio perfil');
  // alterar
  const la = await rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: mapa.id, p_nome: 'Só ver o mapa', p_descricao: 'Mapa', p_funcoes: ['camadas'] });
  chk(la.find((x) => x.id === mapa.id).funcoes.length === 1 && Number(la.find((x) => x.id === mapa.id).pessoas) === 1, 'alterar o perfil muda para quem usa (conta as pessoas)');
  chk(/perfil_acesso_nao_encontrado/.test(await erroDe(rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: '00000000-0000-0000-0000-000000000000', p_nome: 'Fantasma', p_descricao: '', p_funcoes: [] }))), 'alterar perfil que não existe é recusado');
  // perfil da 088 tira o criado
  const l88 = await rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'busca', p_ocultas: [] });
  chk(l88.find((x) => x.user_id === resp2).perfil_id === null, 'escolher um perfil pronto (088) tira o perfil criado');
  // atribuir vários de uma vez
  const resp3 = await usuario('r3perf@cbm', false);
  await db.query(`insert into public.responsaveis (user_id, nome) values ($1, 'Sd Três')`, [resp3]);
  let lv = await rpc(resp1, 'admin_atribuir_perfil_acesso', { p_perfil: mapa.id, p_usuarios: [resp2, resp3] });
  chk(lv.filter((x) => x.perfil_id === mapa.id).length === 2, 'vários de uma vez', lv.map((x) => x.perfil_id));
  lv = await rpc(resp1, 'admin_atribuir_perfil_acesso', { p_perfil: mapa.id, p_usuarios: [resp3] });
  chk(lv.find((x) => x.user_id === resp2).perfil_id === null && lv.find((x) => x.user_id === resp3).perfil_id === mapa.id, 'quem saiu da lista volta ao perfil pronto');
  // excluir: quem usava vai para outro perfil
  const lo = await rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: 'Comunicação', p_descricao: '', p_funcoes: ['mensagens'] });
  const com = lo.find((x) => x.nome === 'Comunicação');
  chk(/perfil_acesso_nao_encontrado/.test(await erroDe(rpc(resp1, 'admin_excluir_perfil_acesso', { p_id: mapa.id, p_mover_para: mapa.id }))), 'não move para o próprio perfil que sai');
  const le = await rpc(resp1, 'admin_excluir_perfil_acesso', { p_id: mapa.id, p_mover_para: com.id });
  chk(!le.some((x) => x.id === mapa.id) && Number(le.find((x) => x.id === com.id).pessoas) === 1, 'excluir passa as pessoas para o perfil escolhido', le);
  await rpc(resp1, 'admin_excluir_perfil_acesso', { p_id: com.id, p_mover_para: null });
  const r3 = (await como(resp3, `select perfil_id, perfil_funcoes from public.responsaveis where user_id = $1`, [resp3])).rows[0];
  chk(r3.perfil_id === null && r3.perfil_funcoes === 'completo', 'sem destino, volta ao perfil pronto (nada é apagado)', r3);
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_excluir_perfil_acesso', { p_id: com.id, p_mover_para: null }))), 'quem não é administrador não exclui');
  chk(/permission denied|sem_permissao/.test(await erroDe(como(null, `select public.admin_listar_perfis_acesso()`, [], 'anon')) || ''), 'sem login não lista');
  await rpc(resp1, 'admin_definir_funcoes', { p_user: resp2, p_perfil: 'completo', p_ocultas: [] });
}

console.log('Perfil padrão "Responsável" editável (migração 091)');
{
  const m91 = ler('supabase/migracoes/091_perfil_padrao.sql').replace(/^notify .*$/m, '');
  const antigo = await rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: null, p_nome: 'Antigo', p_descricao: '', p_funcoes: ['encerrar', 'camadas'] });
  const idAntigo = antigo.find((x) => x.nome === 'Antigo').id;
  await db.query(`update public.perfis_acesso set conhecidas = '{}' where id = $1`, [idAntigo]);
  await db.exec(m91); await db.exec(m91);
  chk(true, 'migração 091 executa duas vezes (idempotente)');
  let lp = await rpc(resp1, 'admin_listar_perfis_acesso', {});
  const pad = lp.filter((x) => x.padrao);
  chk(pad.length === 1 && pad[0].nome === 'Responsável' && pad[0].funcoes.includes('sci-ver') && pad[0].funcoes.includes('operacao-excluir') && lp[0].padrao, 'um só perfil padrão "Responsável" com todas as funções, primeiro da lista', lp.map((x) => x.nome));
  const ant = lp.find((x) => x.id === idAntigo);
  chk(ant.funcoes.includes('operacao-excluir') && ant.funcoes.includes('operacao-encerrar') && ant.funcoes.includes('camadas-ver') && ant.funcoes.includes('tutorial-ver') && !ant.funcoes.includes('sci-ver') && !ant.funcoes.includes('camadas') && ant.conhecidas.includes('sci-ver'), 'perfil antigo é convertido para o catálogo por módulo (encerrar → encerrar e excluir; o que todos viam continua)', ant);
  chk(Number(pad[0].pessoas) >= 1, 'quem não tem perfil próprio conta como usuário do padrão', pad[0].pessoas);
  chk((await como(resp2, `select nome from public.perfis_acesso where padrao`)).rows.length === 1, 'o responsável lê o perfil padrão (para a tela)');
  // editar o padrão
  lp = await rpc(resp1, 'admin_gravar_perfil_acesso', { p_id: pad[0].id, p_nome: 'Responsável', p_descricao: 'Sem SCI', p_funcoes: ['camadas', 'mensagens'], p_conhecidas: ['camadas', 'mensagens', 'sci'] });
  const pad2 = lp.find((x) => x.padrao);
  chk(pad2.funcoes.length === 2 && pad2.descricao === 'Sem SCI' && pad2.conhecidas.length === 3, 'o administrador edita o padrão (funções, descrição e catálogo)', pad2);
  lp = await rpc(resp1, 'admin_salvar_perfil_acesso', { p_id: pad[0].id, p_nome: 'Responsável', p_descricao: 'Sem SCI', p_funcoes: ['camadas'] });
  chk(lp.find((x) => x.padrao).conhecidas.length === 3, 'salvar pelo nome antigo (sem catálogo) mantém o catálogo');
  chk(/perfil_acesso_padrao/.test(await erroDe(rpc(resp1, 'admin_excluir_perfil_acesso', { p_id: pad[0].id, p_mover_para: null }))), 'o padrão não se exclui');
  chk(/perfil_acesso_invalido/.test(await erroDe(rpc(resp1, 'admin_gravar_perfil_acesso', { p_id: null, p_nome: 'X Y', p_descricao: '', p_funcoes: [], p_conhecidas: ['<x>'] }))), 'catálogo com chave estranha é recusado');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_gravar_perfil_acesso', { p_id: pad[0].id, p_nome: 'Responsável', p_descricao: '', p_funcoes: ['sci'], p_conhecidas: null }))), 'quem não é administrador não edita o padrão');
  // dar o padrão para alguém = sem perfil próprio
  await rpc(resp1, 'admin_definir_perfil_acesso', { p_user: resp2, p_perfil: idAntigo });
  const lr = await rpc(resp1, 'admin_definir_perfil_acesso', { p_user: resp2, p_perfil: pad[0].id });
  chk(lr.find((x) => x.user_id === resp2).perfil_id === null && lr.find((x) => x.user_id === resp2).perfil_funcoes === 'completo', 'escolher o padrão tira o perfil próprio');
  // excluir um perfil passando as pessoas para o padrão
  await rpc(resp1, 'admin_definir_perfil_acesso', { p_user: resp2, p_perfil: idAntigo });
  await rpc(resp1, 'admin_excluir_perfil_acesso', { p_id: idAntigo, p_mover_para: pad[0].id });
  const r2 = (await como(resp2, `select perfil_id, perfil_funcoes from public.responsaveis where user_id = $1`, [resp2])).rows[0];
  chk(r2.perfil_id === null && r2.perfil_funcoes === 'completo', 'excluir passando para o padrão deixa a pessoa sem perfil próprio', r2);
  // tornar outro o padrão: quem usava o antigo fica com ele como perfil próprio
  lp = await rpc(resp1, 'admin_gravar_perfil_acesso', { p_id: null, p_nome: 'Novo padrão', p_descricao: '', p_funcoes: ['mensagens'], p_conhecidas: ['mensagens'] });
  const novoP = lp.find((x) => x.nome === 'Novo padrão');
  chk(/sem_permissao/.test(await erroDe(rpc(resp2, 'admin_perfil_acesso_padrao', { p_id: novoP.id }))), 'quem não é administrador não troca o padrão');
  lp = await rpc(resp1, 'admin_perfil_acesso_padrao', { p_id: novoP.id });
  chk(lp.filter((x) => x.padrao).length === 1 && lp[0].id === novoP.id, 'outro perfil vira o padrão (um só)', lp.map((x) => [x.nome, x.padrao]));
  const r2b = (await como(resp2, `select perfil_id from public.responsaveis where user_id = $1`, [resp2])).rows[0];
  chk(r2b.perfil_id === pad[0].id, 'quem usava o padrão antigo continua com ele (agora como perfil próprio)', r2b);
  await rpc(resp1, 'admin_perfil_acesso_padrao', { p_id: pad[0].id });
  await rpc(resp1, 'admin_excluir_perfil_acesso', { p_id: novoP.id, p_mover_para: null });
  const r2c = (await como(resp2, `select perfil_id from public.responsaveis where user_id = $1`, [resp2])).rows[0];
  chk(r2c.perfil_id === null, 'voltar o padrão devolve as pessoas para ele', r2c);
}

console.log('\nMigrações 007–091 (PostgreSQL real): ' + ok + ' OK, ' + falha + ' falha(s)');
process.exit(falha ? 1 : 0);
