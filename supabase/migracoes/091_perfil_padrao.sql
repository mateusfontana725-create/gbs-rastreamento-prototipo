-- =====================================================================
-- 091 — Perfil padrão "Responsável" editável (migração 091 — idempotente; exige a 090)
--
--  Antes, "Responsável" era um perfil fixo (todas as funções) e não dava para mudar. Agora é uma linha de
--  perfis_acesso marcada com padrao = true: o administrador edita o nome, a descrição e as funções dele como de
--  qualquer outro perfil. Vale para todo usuário que não é administrador e não tem outro perfil (perfil_id nulo e
--  perfil_funcoes 'completo', o padrão da 088). Só um perfil é o padrão; ele não se exclui (dá para tornar outro o padrão).
--    perfis_acesso.conhecidas   funções que existiam quando o perfil foi salvo. Função NOVA do painel (fora dessa
--                               lista) aparece no perfil padrão e fica escondida nos outros até o administrador marcar.
--  Administrador continua vendo tudo (todas as operações e as Configurações); isso não é um perfil.
--  Como na 088/090, é a tela que muda: o servidor continua conferindo cada ação. Nada é apagado.
-- =====================================================================

alter table public.perfis_acesso add column if not exists padrao boolean not null default false;
alter table public.perfis_acesso add column if not exists conhecidas text[] not null default '{}';
alter table public.perfis_acesso drop constraint if exists perfis_acesso_conhecidas_ok;
alter table public.perfis_acesso add constraint perfis_acesso_conhecidas_ok check (cardinality(conhecidas) <= 200);
create unique index if not exists perfis_acesso_um_padrao on public.perfis_acesso (padrao) where padrao;

-- Catálogo por módulo (1.23.0): Visualizar, Criar, Editar, Excluir e outras ações; chave = '<módulo>-<ação>'.
-- Os perfis criados antes (chaves por função) são convertidos uma vez (os que ainda não têm "conhecidas") e continuam
-- mostrando o que mostravam, inclusive o que antes aparecia para todos (v_sempre). Depois, cria o perfil padrão.
do $$
declare
  v_todas text[] := array[
    'operacao-ver', 'operacao-criar', 'operacao-editar', 'operacao-excluir', 'operacao-encerrar', 'operacao-retomar',
    'operacao-link', 'operacao-equipe', 'operacao-militares', 'dashboard-geral-ver', 'treino-caes-ver',
    'participante-criar', 'participante-editar', 'participante-excluir', 'participante-fora-mapa',
    'participante-rota', 'participante-borracha', 'grupo-ver', 'grupo-criar', 'grupo-editar', 'grupo-excluir',
    'grupo-destino', 'vitima-criar', 'binomio-ver', 'setor-criar', 'setor-editar', 'setor-excluir', 'ponto-criar',
    'ponto-editar', 'ponto-excluir', 'trilha-criar', 'trilha-editar', 'trilha-excluir', 'trilha-enviar',
    'foto-criar', 'foto-excluir', 'areas-ver', 'mensagem-ver', 'mensagem-criar', 'mensagem-excluir', 'ajuda-ver',
    'poa-ver', 'drone-ver', 'dashboard-ver', 'briefing-ver', 'diario-ver', 'relatorio-ver', 'sci-ver',
    'ferramentas-ver', 'camadas-ver', 'filtro-mapa-ver', 'relevo-3d-ver', 'minha-trilha-ver', 'regua-ver',
    'medir-ver', 'coordenada-ver', 'importar-ver', 'exportar-ver', 'meteo-ver', 'personalizar-tela-ver',
    'diag-gps-ver', 'tutorial-ver', 'integracoes-ver'];
  v_sempre text[] := array['participante-editar', 'participante-excluir', 'participante-fora-mapa', 'participante-rota', 'operacao-retomar', 'relevo-3d-ver', 'personalizar-tela-ver', 'diag-gps-ver', 'tutorial-ver'];
begin
  update public.perfis_acesso p
     set funcoes = (
       select coalesce(array_agg(distinct n order by n), '{}')
         from (
           select unnest(coalesce(m.novas, array[c])) as n
             from unnest(p.funcoes) c
             left join (values
    ('nova-operacao', array['operacao-criar']),
    ('dashboard-geral', array['dashboard-geral-ver']),
    ('treino-caes', array['treino-caes-ver']),
    ('camadas', array['camadas-ver']),
    ('filtro-mapa', array['filtro-mapa-ver']),
    ('ferramentas', array['ferramentas-ver']),
    ('ponto', array['ponto-criar', 'ponto-editar', 'ponto-excluir']),
    ('foto', array['foto-criar', 'foto-excluir']),
    ('setor', array['setor-criar', 'setor-editar', 'setor-excluir']),
    ('trilha', array['trilha-criar', 'trilha-editar', 'trilha-excluir', 'trilha-enviar']),
    ('areas', array['areas-ver']),
    ('borracha', array['participante-borracha']),
    ('regua', array['regua-ver']),
    ('medir', array['medir-ver']),
    ('coordenada', array['coordenada-ver']),
    ('arquivos', array['importar-ver', 'exportar-ver']),
    ('meteo', array['meteo-ver']),
    ('poa', array['poa-ver']),
    ('grupos', array['grupo-ver', 'grupo-criar', 'grupo-editar', 'grupo-excluir']),
    ('destino', array['grupo-destino']),
    ('vitimas', array['vitima-criar']),
    ('binomio', array['binomio-ver']),
    ('drone', array['drone-ver']),
    ('minha-trilha', array['minha-trilha-ver']),
    ('mensagens', array['mensagem-ver', 'mensagem-criar', 'mensagem-excluir']),
    ('ajuda', array['ajuda-ver']),
    ('convite', array['participante-criar']),
    ('militares', array['operacao-militares']),
    ('equipe', array['operacao-equipe']),
    ('link', array['operacao-link']),
    ('dashboard', array['dashboard-ver']),
    ('briefing', array['briefing-ver']),
    ('diario', array['diario-ver']),
    ('relatorios', array['relatorio-ver']),
    ('dados', array['operacao-ver', 'operacao-editar']),
    ('encerrar', array['operacao-encerrar', 'operacao-excluir']),
    ('sci', array['sci-ver']),
    ('integracoes', array['integracoes-ver'])
             ) as m(antiga, novas) on m.antiga = c
           union all
           select unnest(v_sempre)
         ) t
        where n = any (v_todas))
   where cardinality(p.conhecidas) = 0 and not p.padrao;
  if not exists (select 1 from public.perfis_acesso where padrao) then
    if exists (select 1 from public.perfis_acesso where lower(btrim(nome)) = 'responsável') then
      update public.perfis_acesso set padrao = true where lower(btrim(nome)) = 'responsável';
    else
      insert into public.perfis_acesso (nome, descricao, funcoes, padrao, criado_por)
      values ('Responsável', 'Usuário que não é administrador: vê só as operações que criou ou para as quais foi adicionado.',
              v_todas, true, null);
    end if;
  end if;
  update public.perfis_acesso set conhecidas = v_todas where cardinality(conhecidas) = 0;
end $$;

-- leitura: administrador vê todos; cada responsável lê o próprio perfil e o padrão
drop policy if exists perfis_acesso_ler on public.perfis_acesso;
create policy perfis_acesso_ler on public.perfis_acesso for select to authenticated using (
  public.eh_admin() or padrao or id = (select r.perfil_id from public.responsaveis r where r.user_id = auth.uid() and r.ativo)
);

-- Lista: padrão primeiro; "pessoas" do padrão = quem não é administrador e não tem outro perfil
create or replace function public.admin_listar_perfis_acesso()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v json;
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  select coalesce(json_agg(x order by x.padrao desc, lower(x.nome)), '[]'::json) into v
    from (
      select p.id, p.nome, p.descricao, p.funcoes, p.conhecidas, p.padrao, p.criado_em, p.atualizado_em,
             (select count(*) from public.responsaveis r
               where not r.admin and (r.perfil_id = p.id
                  or (p.padrao and r.perfil_id is null and coalesce(r.perfil_funcoes, 'completo') = 'completo'))) as pessoas
        from public.perfis_acesso p
    ) x;
  return v;
end;
$$;

-- Cria (p_id nulo) ou altera um perfil. p_funcoes = as que aparecem; p_conhecidas = o catálogo da tela ao salvar.
-- (nome novo: o da 090, com 4 parâmetros, continua existindo e chama este sem o catálogo)
create or replace function public.admin_gravar_perfil_acesso(p_id uuid, p_nome text, p_descricao text, p_funcoes text[],
  p_conhecidas text[] default null)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_nome text := regexp_replace(btrim(coalesce(p_nome, '')), '\s+', ' ', 'g');
  v_desc text := btrim(coalesce(p_descricao, ''));
  v_funcoes text[];
  v_conhecidas text[];
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  select coalesce(array_agg(distinct c order by c), '{}') into v_funcoes
    from unnest(coalesce(p_funcoes, '{}')) c where c is not null;
  if p_conhecidas is not null then
    select coalesce(array_agg(distinct c order by c), '{}') into v_conhecidas
      from unnest(p_conhecidas) c where c is not null;
  end if;
  if char_length(v_nome) not between 2 and 60 or char_length(v_desc) > 300 or cardinality(v_funcoes) > 200
     or cardinality(coalesce(v_conhecidas, '{}')) > 200
     or exists (select 1 from unnest(v_funcoes || coalesce(v_conhecidas, '{}')) c where c !~ '^[a-z0-9-]{1,40}$') then
    raise exception 'perfil_acesso_invalido';
  end if;
  if exists (select 1 from public.perfis_acesso where lower(btrim(nome)) = lower(v_nome) and id is distinct from p_id) then
    raise exception 'perfil_acesso_nome_repetido';
  end if;
  if p_id is null then
    if (select count(*) from public.perfis_acesso) >= 100 then
      raise exception 'perfil_acesso_limite';
    end if;
    insert into public.perfis_acesso (nome, descricao, funcoes, conhecidas)
    values (v_nome, v_desc, v_funcoes, coalesce(v_conhecidas, '{}'));
  else
    update public.perfis_acesso
       set nome = v_nome, descricao = v_desc, funcoes = v_funcoes, conhecidas = coalesce(v_conhecidas, conhecidas),
           atualizado_em = now()
     where id = p_id;
    if not found then
      raise exception 'perfil_acesso_nao_encontrado';
    end if;
  end if;
  return public.admin_listar_perfis_acesso();
end;
$$;

create or replace function public.admin_salvar_perfil_acesso(p_id uuid, p_nome text, p_descricao text, p_funcoes text[])
returns json
language sql security definer set search_path = public
as $$ select public.admin_gravar_perfil_acesso(p_id, p_nome, p_descricao, p_funcoes, null) $$;

-- Exclui um perfil (o padrão não); quem usava vai para p_mover_para ou volta ao padrão (nulo)
create or replace function public.admin_excluir_perfil_acesso(p_id uuid, p_mover_para uuid default null)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_padrao boolean;
  v_destino_padrao boolean := false;
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  select padrao into v_padrao from public.perfis_acesso where id = p_id;
  if not found then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  if v_padrao then
    raise exception 'perfil_acesso_padrao';
  end if;
  if p_mover_para is not null then
    select padrao into v_destino_padrao from public.perfis_acesso where id = p_mover_para and id <> p_id;
    if not found then
      raise exception 'perfil_acesso_nao_encontrado';
    end if;
  end if;
  if p_mover_para is null or v_destino_padrao then
    update public.responsaveis set perfil_id = null, perfil_funcoes = 'completo', funcoes_ocultas = '{}' where perfil_id = p_id;
  else
    update public.responsaveis set perfil_id = p_mover_para where perfil_id = p_id;
  end if;
  delete from public.perfis_acesso where id = p_id;
  return public.admin_listar_perfis_acesso();
end;
$$;

-- Uma pessoa passa a usar um perfil; o padrão (ou nulo) = sem perfil próprio, usa o padrão
create or replace function public.admin_definir_perfil_acesso(p_user uuid, p_perfil uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_padrao boolean := true;
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  if not exists (select 1 from public.responsaveis where user_id = p_user) then
    raise exception 'responsavel_nao_encontrado';
  end if;
  if p_perfil is not null then
    select padrao into v_padrao from public.perfis_acesso where id = p_perfil;
    if not found then
      raise exception 'perfil_acesso_nao_encontrado';
    end if;
  end if;
  if v_padrao then
    update public.responsaveis set perfil_id = null, perfil_funcoes = 'completo', funcoes_ocultas = '{}' where user_id = p_user;
  else
    update public.responsaveis set perfil_id = p_perfil where user_id = p_user;
  end if;
  return public.admin_listar_responsaveis();
end;
$$;

-- Quem usa um perfil (de uma vez). No padrão, só acrescenta (quem sai do padrão escolhe outro perfil na lista).
create or replace function public.admin_atribuir_perfil_acesso(p_perfil uuid, p_usuarios uuid[])
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_padrao boolean;
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  select padrao into v_padrao from public.perfis_acesso where id = p_perfil;
  if not found then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  if cardinality(coalesce(p_usuarios, '{}')) > 2000 then
    raise exception 'perfil_acesso_invalido';
  end if;
  if v_padrao then
    update public.responsaveis set perfil_id = null, perfil_funcoes = 'completo', funcoes_ocultas = '{}'
     where user_id = any (coalesce(p_usuarios, '{}'));
  else
    update public.responsaveis set perfil_id = null
     where perfil_id = p_perfil and not (user_id = any (coalesce(p_usuarios, '{}')));
    update public.responsaveis set perfil_id = p_perfil
     where user_id = any (coalesce(p_usuarios, '{}'));
  end if;
  return public.admin_listar_responsaveis();
end;
$$;

-- Torna um perfil o padrão (o antigo padrão vira um perfil comum; ninguém muda de perfil sem querer:
-- quem usava o antigo padrão passa a tê-lo como perfil próprio)
create or replace function public.admin_perfil_acesso_padrao(p_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_antigo uuid;
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  if not exists (select 1 from public.perfis_acesso where id = p_id) then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  select id into v_antigo from public.perfis_acesso where padrao;
  if v_antigo is distinct from p_id then
    if v_antigo is not null then
      update public.responsaveis set perfil_id = v_antigo
       where not admin and perfil_id is null and coalesce(perfil_funcoes, 'completo') = 'completo';
      update public.perfis_acesso set padrao = false where id = v_antigo;
    end if;
    update public.responsaveis set perfil_id = null, perfil_funcoes = 'completo', funcoes_ocultas = '{}' where perfil_id = p_id;
    update public.perfis_acesso set padrao = true, atualizado_em = now() where id = p_id;
  end if;
  return public.admin_listar_perfis_acesso();
end;
$$;

revoke execute on function public.admin_gravar_perfil_acesso(uuid, text, text, text[], text[]) from public, anon;
revoke execute on function public.admin_perfil_acesso_padrao(uuid) from public, anon;
grant execute on function public.admin_gravar_perfil_acesso(uuid, text, text, text[], text[]) to authenticated;
grant execute on function public.admin_perfil_acesso_padrao(uuid) to authenticated;

notify pgrst, 'reload schema';
