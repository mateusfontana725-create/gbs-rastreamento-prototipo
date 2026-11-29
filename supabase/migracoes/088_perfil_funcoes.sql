-- =====================================================================
-- 088 — Perfil de funções do responsável (migração 088 — idempotente; exige a 002)
--
--  O painel cresceu: cada responsável passa a ver só as funções úteis para ele. Quem define é o ADMINISTRADOR
--  (Responsáveis › pessoa › Funções visíveis); a própria pessoa não muda. Administrador sempre vê tudo.
--    responsaveis.perfil_funcoes  'completo' (padrão, como sempre foi) | 'busca' | 'acompanhamento' | 'personalizado'
--    responsaveis.funcoes_ocultas  só no 'personalizado': as chaves das funções escondidas (catálogo em
--                                  public/js/perfil-funcoes.js)
--  É só para deixar a tela mais simples: as permissões continuam as mesmas (o servidor confere cada ação como antes).
--  Nada é apagado; quem já está cadastrado fica com 'completo'.
-- =====================================================================

alter table public.responsaveis add column if not exists perfil_funcoes text not null default 'completo';
alter table public.responsaveis add column if not exists funcoes_ocultas text[] not null default '{}';
alter table public.responsaveis drop constraint if exists responsaveis_perfil_funcoes_ok;
alter table public.responsaveis add constraint responsaveis_perfil_funcoes_ok check (
  perfil_funcoes in ('completo', 'busca', 'acompanhamento', 'personalizado') and cardinality(funcoes_ocultas) <= 80);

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
             r.perfil_funcoes, r.funcoes_ocultas
        from public.responsaveis r
        join auth.users u on u.id = r.user_id
    ) x;
  return v;
end;
$$;

-- O administrador define o perfil de funções de um responsável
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
         funcoes_ocultas = case when v_perfil = 'personalizado' then v_ocultas else '{}' end
   where user_id = p_user;
  return public.admin_listar_responsaveis();
end;
$$;

revoke execute on function public.admin_definir_funcoes(uuid, text, text[]) from public, anon;
grant execute on function public.admin_definir_funcoes(uuid, text, text[]) to authenticated;

notify pgrst, 'reload schema';
