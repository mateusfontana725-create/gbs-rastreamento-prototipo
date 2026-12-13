-- =====================================================================
-- 089 — Treinamento de cães (binômios) — migração 089 — idempotente; exige a 002
--
--  Espaço do painel (Ferramentas › Integrações › Treinamento de cães) para o responsável cuidar do treino dos binômios:
--  cães, condutores, binômios, sessões de treino (diário HRD com checklist), locais de treino, agenda e meta semanal,
--  exames simulados, cursos e competências do condutor.
--  Os registros são do PRÓPRIO responsável (não ficam presos a uma operação): uma tabela só, `k9_registros`, com o tipo
--  e os campos em JSON (a tela é quem conhece cada formato; o servidor confere tipo, tamanho e dono).
--  Escrita só pelas funções abaixo (SECURITY DEFINER); cada pessoa só enxerga e muda o que é dela. Nada aqui mexe em operação.
-- =====================================================================

create table if not exists public.k9_registros (
  id uuid primary key default gen_random_uuid(),
  dono uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tipo text not null,
  dados jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.k9_registros drop constraint if exists k9_registros_tipo_ok;
alter table public.k9_registros add constraint k9_registros_tipo_ok check (
  tipo in ('cao', 'condutor', 'binomio', 'sessao', 'local', 'agenda', 'exame', 'curso', 'competencia', 'config'));
alter table public.k9_registros drop constraint if exists k9_registros_dados_ok;
alter table public.k9_registros add constraint k9_registros_dados_ok check (jsonb_typeof(dados) = 'object');
create index if not exists k9_registros_dono_tipo_idx on public.k9_registros (dono, tipo, criado_em desc);
-- só uma linha de configuração (cão ativo, meta semanal) por pessoa
create unique index if not exists k9_registros_config_uq on public.k9_registros (dono) where tipo = 'config';

alter table public.k9_registros enable row level security;
drop policy if exists k9_registros_ler on public.k9_registros;
create policy k9_registros_ler on public.k9_registros for select to authenticated using (dono = auth.uid() and public.eh_responsavel());
revoke all on public.k9_registros from anon, authenticated;
grant select on public.k9_registros to authenticated;

-- Tudo o que a pessoa guardou, do mais novo para o mais antigo
create or replace function public.k9_listar()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v json;
begin
  if not public.eh_responsavel() then
    raise exception 'sem_permissao';
  end if;
  select coalesce(json_agg(json_build_object('id', r.id, 'tipo', r.tipo, 'dados', r.dados, 'criado_em', r.criado_em, 'atualizado_em', r.atualizado_em)
                           order by r.criado_em desc), '[]'::json) into v
    from public.k9_registros r where r.dono = auth.uid();
  return v;
end;
$$;

-- Cria (p_id nulo) ou altera um registro da própria pessoa. A configuração é uma só: sempre substitui a anterior.
create or replace function public.k9_salvar(p_tipo text, p_id uuid, p_dados jsonb)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v public.k9_registros;
  v_id uuid := p_id;
begin
  if not public.eh_responsavel() then
    raise exception 'sem_permissao';
  end if;
  if p_tipo is null or p_tipo not in ('cao', 'condutor', 'binomio', 'sessao', 'local', 'agenda', 'exame', 'curso', 'competencia', 'config') then
    raise exception 'k9_registro_invalido';
  end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' or length(p_dados::text) > 60000 then
    raise exception 'k9_registro_invalido';
  end if;
  -- cão, condutor, local, curso e competência precisam de nome; sessão, de cão (nome) ; binômio, de cão e condutor
  if p_tipo in ('cao', 'condutor', 'local', 'curso') and btrim(coalesce(p_dados->>'nome', '')) = '' then
    raise exception 'k9_registro_invalido';
  end if;
  if p_tipo = 'competencia' and btrim(coalesce(p_dados->>'competencia', '')) = '' then
    raise exception 'k9_registro_invalido';
  end if;
  if p_tipo = 'sessao' and btrim(coalesce(p_dados->>'cao', '')) = '' then
    raise exception 'k9_registro_invalido';
  end if;
  if p_tipo = 'binomio' and (btrim(coalesce(p_dados->>'cao_id', '')) = '' or btrim(coalesce(p_dados->>'condutor_id', '')) = '') then
    raise exception 'k9_registro_invalido';
  end if;

  if p_tipo = 'config' then
    select id into v_id from public.k9_registros where dono = auth.uid() and tipo = 'config';
  end if;

  if v_id is not null then
    update public.k9_registros set dados = p_dados, atualizado_em = now()
     where id = v_id and dono = auth.uid() and tipo = p_tipo
     returning * into v;
    if v.id is null then
      if p_tipo = 'config' then v_id := null; else raise exception 'k9_registro_nao_encontrado'; end if;
    end if;
  end if;
  if v.id is null then
    if (select count(*) from public.k9_registros where dono = auth.uid()) >= 3000 then
      raise exception 'k9_limite';
    end if;
    insert into public.k9_registros (dono, tipo, dados) values (auth.uid(), p_tipo, p_dados) returning * into v;
  end if;
  return json_build_object('id', v.id, 'tipo', v.tipo, 'dados', v.dados, 'criado_em', v.criado_em, 'atualizado_em', v.atualizado_em);
end;
$$;

-- Tira um registro da própria pessoa (só aquele; não leva mais nada junto)
create or replace function public.k9_excluir(p_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  n integer;
begin
  if not public.eh_responsavel() then
    raise exception 'sem_permissao';
  end if;
  delete from public.k9_registros where id = p_id and dono = auth.uid() and tipo <> 'config';
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'k9_registro_nao_encontrado';
  end if;
  return true;
end;
$$;

revoke execute on function public.k9_listar() from public, anon;
revoke execute on function public.k9_salvar(text, uuid, jsonb) from public, anon;
revoke execute on function public.k9_excluir(uuid) from public, anon;
grant execute on function public.k9_listar() to authenticated;
grant execute on function public.k9_salvar(text, uuid, jsonb) to authenticated;
grant execute on function public.k9_excluir(uuid) to authenticated;

notify pgrst, 'reload schema';
