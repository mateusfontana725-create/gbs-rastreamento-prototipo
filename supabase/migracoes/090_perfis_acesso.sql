-- =====================================================================
-- 090 — Perfis de acesso criados pelo administrador (migração 090 — idempotente; exige a 088)
--
--  Tela "Perfis e permissões" (tela de operações, só administrador): o administrador cria quantos perfis quiser
--  (ex.: "Só ver o mapa"), marca as funções de cada um e escolhe quem usa cada perfil.
--    perfis_acesso.funcoes        chaves das funções que o perfil VÊ (catálogo em public/js/perfil-funcoes.js).
--                                 Guardar o que aparece (e não o que some) faz uma função nova do painel ficar
--                                 escondida nos perfis criados até o administrador marcá-la.
--    responsaveis.perfil_id       perfil criado (vale no lugar de perfil_funcoes da 088); nulo = perfil da 088.
--  Administrador sempre vê tudo. Como na 088, é a tela que muda: o servidor continua conferindo cada ação.
--  Nada é apagado: excluir um perfil passa quem o usava para outro perfil (ou para o da 088).
-- =====================================================================

create table if not exists public.perfis_acesso (
  id            uuid primary key default gen_random_uuid(),
  nome          text not null,
  descricao     text not null default '',
  funcoes       text[] not null default '{}',
  criado_por    uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint perfis_acesso_ok check (
    char_length(btrim(nome)) between 2 and 60 and char_length(descricao) <= 300 and cardinality(funcoes) <= 200)
);
create unique index if not exists perfis_acesso_nome_unico on public.perfis_acesso (lower(btrim(nome)));

alter table public.responsaveis add column if not exists perfil_id uuid references public.perfis_acesso(id) on delete set null;
create index if not exists responsaveis_perfil_id on public.responsaveis (perfil_id);

alter table public.perfis_acesso enable row level security;
-- leitura: administrador vê todos; cada responsável lê só o próprio perfil (o painel monta a tela com ele)
drop policy if exists perfis_acesso_ler on public.perfis_acesso;
create policy perfis_acesso_ler on public.perfis_acesso for select to authenticated using (
  public.eh_admin() or id = (select r.perfil_id from public.responsaveis r where r.user_id = auth.uid() and r.ativo)
);
revoke all on public.perfis_acesso from public, anon;
grant select on public.perfis_acesso to authenticated;

-- Lista de responsáveis (088) com o perfil criado
create or replace function public.admin_listar_responsaveis()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v json;
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  select coalesce(json_agg(x order by x.ativo desc, x.nome), '[]'::json) into v
    from (
      select r.user_id, r.nome, u.email, r.admin, r.ativo, r.criado_em,
             u.last_sign_in_at as ultimo_acesso,
             r.user_id = auth.uid() as eu,
             r.perfil_funcoes, r.funcoes_ocultas,
             r.perfil_id, p.nome as perfil_nome, p.funcoes as perfil_lista
        from public.responsaveis r
        join auth.users u on u.id = r.user_id
        left join public.perfis_acesso p on p.id = r.perfil_id
    ) x;
  return v;
end;
$$;

-- Perfil da 088 (completo/busca/acompanhamento/personalizado): escolher um deles tira o perfil criado
create or replace function public.admin_definir_funcoes(p_user uuid, p_perfil text, p_ocultas text[] default '{}')
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_perfil text := coalesce(nullif(btrim(p_perfil), ''), 'completo');
  v_ocultas text[];
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  if not exists (select 1 from public.responsaveis where user_id = p_user) then
    raise exception 'responsavel_nao_encontrado';
  end if;
  if v_perfil not in ('completo', 'busca', 'acompanhamento', 'personalizado') then
    raise exception 'perfil_funcoes_invalido';
  end if;
  select coalesce(array_agg(distinct c order by c), '{}') into v_ocultas
    from unnest(coalesce(p_ocultas, '{}')) c where c is not null;
  if exists (select 1 from unnest(v_ocultas) c where c !~ '^[a-z0-9-]{1,40}$') or cardinality(v_ocultas) > 80 then
    raise exception 'perfil_funcoes_invalido';
  end if;
  update public.responsaveis
     set perfil_funcoes = v_perfil,
         funcoes_ocultas = case when v_perfil = 'personalizado' then v_ocultas else '{}' end,
         perfil_id = null
   where user_id = p_user;
  return public.admin_listar_responsaveis();
end;
$$;

-- Perfis criados, com quantas pessoas usam cada um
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
  select coalesce(json_agg(x order by lower(x.nome)), '[]'::json) into v
    from (
      select p.id, p.nome, p.descricao, p.funcoes, p.criado_em, p.atualizado_em,
             (select count(*) from public.responsaveis r where r.perfil_id = p.id) as pessoas
        from public.perfis_acesso p
    ) x;
  return v;
end;
$$;

-- Cria (p_id nulo) ou altera um perfil. p_funcoes = chaves das funções que aparecem.
create or replace function public.admin_salvar_perfil_acesso(p_id uuid, p_nome text, p_descricao text, p_funcoes text[])
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_nome text := regexp_replace(btrim(coalesce(p_nome, '')), '\s+', ' ', 'g');
  v_desc text := btrim(coalesce(p_descricao, ''));
  v_funcoes text[];
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  select coalesce(array_agg(distinct c order by c), '{}') into v_funcoes
    from unnest(coalesce(p_funcoes, '{}')) c where c is not null;
  if char_length(v_nome) not between 2 and 60 or char_length(v_desc) > 300 or cardinality(v_funcoes) > 200
     or exists (select 1 from unnest(v_funcoes) c where c !~ '^[a-z0-9-]{1,40}$') then
    raise exception 'perfil_acesso_invalido';
  end if;
  if exists (select 1 from public.perfis_acesso where lower(btrim(nome)) = lower(v_nome) and id is distinct from p_id) then
    raise exception 'perfil_acesso_nome_repetido';
  end if;
  if p_id is null then
    if (select count(*) from public.perfis_acesso) >= 100 then
      raise exception 'perfil_acesso_limite';
    end if;
    insert into public.perfis_acesso (nome, descricao, funcoes) values (v_nome, v_desc, v_funcoes);
  else
    update public.perfis_acesso
       set nome = v_nome, descricao = v_desc, funcoes = v_funcoes, atualizado_em = now()
     where id = p_id;
    if not found then
      raise exception 'perfil_acesso_nao_encontrado';
    end if;
  end if;
  return public.admin_listar_perfis_acesso();
end;
$$;

-- Exclui um perfil; quem o usava passa para p_mover_para (outro perfil criado) ou volta ao perfil da 088 (nulo)
create or replace function public.admin_excluir_perfil_acesso(p_id uuid, p_mover_para uuid default null)
returns json
language plpgsql security definer set search_path = public
as $$
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  if not exists (select 1 from public.perfis_acesso where id = p_id) then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  if p_mover_para is not null and (p_mover_para = p_id or not exists (select 1 from public.perfis_acesso where id = p_mover_para)) then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  update public.responsaveis set perfil_id = p_mover_para where perfil_id = p_id;
  delete from public.perfis_acesso where id = p_id;
  return public.admin_listar_perfis_acesso();
end;
$$;

-- Um responsável passa a usar um perfil criado (p_perfil nulo = volta ao perfil da 088)
create or replace function public.admin_definir_perfil_acesso(p_user uuid, p_perfil uuid)
returns json
language plpgsql security definer set search_path = public
as $$
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  if not exists (select 1 from public.responsaveis where user_id = p_user) then
    raise exception 'responsavel_nao_encontrado';
  end if;
  if p_perfil is not null and not exists (select 1 from public.perfis_acesso where id = p_perfil) then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  update public.responsaveis set perfil_id = p_perfil where user_id = p_user;
  return public.admin_listar_responsaveis();
end;
$$;

-- Quem usa um perfil (de uma vez): os de p_usuarios passam a usá-lo; quem usava e saiu da lista volta ao perfil da 088
create or replace function public.admin_atribuir_perfil_acesso(p_perfil uuid, p_usuarios uuid[])
returns json
language plpgsql security definer set search_path = public
as $$
begin
  if not public.eh_admin() then
    raise exception 'sem_permissao';
  end if;
  if not exists (select 1 from public.perfis_acesso where id = p_perfil) then
    raise exception 'perfil_acesso_nao_encontrado';
  end if;
  if cardinality(coalesce(p_usuarios, '{}')) > 2000 then
    raise exception 'perfil_acesso_invalido';
  end if;
  update public.responsaveis set perfil_id = null
   where perfil_id = p_perfil and not (user_id = any (coalesce(p_usuarios, '{}')));
  update public.responsaveis set perfil_id = p_perfil
   where user_id = any (coalesce(p_usuarios, '{}'));
  return public.admin_listar_responsaveis();
end;
$$;

revoke execute on function public.admin_listar_perfis_acesso() from public, anon;
revoke execute on function public.admin_salvar_perfil_acesso(uuid, text, text, text[]) from public, anon;
revoke execute on function public.admin_excluir_perfil_acesso(uuid, uuid) from public, anon;
revoke execute on function public.admin_definir_perfil_acesso(uuid, uuid) from public, anon;
revoke execute on function public.admin_atribuir_perfil_acesso(uuid, uuid[]) from public, anon;
grant execute on function public.admin_listar_perfis_acesso() to authenticated;
grant execute on function public.admin_salvar_perfil_acesso(uuid, text, text, text[]) to authenticated;
grant execute on function public.admin_excluir_perfil_acesso(uuid, uuid) to authenticated;
grant execute on function public.admin_definir_perfil_acesso(uuid, uuid) to authenticated;
grant execute on function public.admin_atribuir_perfil_acesso(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';
