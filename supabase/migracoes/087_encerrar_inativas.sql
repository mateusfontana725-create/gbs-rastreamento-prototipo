-- =====================================================================
-- 087 — Encerramento automático por inatividade (migração 087 — idempotente; exige a 082)
--
--  1. Operação ATIVA sem nenhuma movimentação há 7 dias é encerrada sozinha pela limpeza diária (purgar_expiradas,
--     /api/limpeza). Quase sempre a operação já tinha acabado e o responsável só esqueceu de encerrar.
--     A data de encerramento (encerrada_em) é a da ÚLTIMA movimentação, não a do dia em que a limpeza rodou.
--     Movimentação = o que alguém fez na operação: cadastro, retomada, participante entrando ou mandando posição/contato,
--     mensagem, diário, setor, ponto, foto, vítima, trilha desenhada (ultima_movimentacao_operacao).
--     encerrada_auto_em guarda QUANDO a limpeza encerrou (o painel avisa "encerrada automaticamente"); o diário recebe
--     a explicação. O responsável pode retomar normalmente (reabrir_operacao limpa a marca).
--  2. O arquivamento automático (servidor_arquivo_candidatas) passa a contar os dias a partir do encerramento REAL
--     (encerrada_auto_em), senão a operação encerrada com data antiga seria arquivada no mesmo dia, sem chance de retomar.
--  3. CORREÇÃO: a migração 082 recriou purgar_expiradas a partir de uma versão antiga que, ao encerrar uma operação
--     esquecida (salvaguarda dos 30 dias), marcava os dados como apagados na mesma rodada (participantes, posições,
--     mensagens, setores, pontos). Desde a migração 027 a regra é: dados só saem quando alguém EXCLUI a operação.
--     purgar_expiradas volta a NÃO apagar nada de operação.
-- =====================================================================

alter table public.operacoes add column if not exists encerrada_auto_em timestamptz;

-- Última movimentação da operação (o horário mais recente de qualquer ação nela)
create or replace function public.ultima_movimentacao_operacao(p_operacao uuid)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  select greatest(
    (select greatest(o.criada_em, o.reaberta_em, o.atualizado_em) from public.operacoes o where o.id = p_operacao),
    (select max(greatest(p.criado_em, p.ultima_posicao_em, p.ultimo_contato_em)) from public.participantes p where p.operacao_id = p_operacao),
    (select max(m.criada_em) from public.mensagens m where m.operacao_id = p_operacao),
    (select max(d.registrado_em) from public.diario d where d.operacao_id = p_operacao),
    (select max(s.atualizado_em) from public.setores s where s.operacao_id = p_operacao),
    (select max(pi.atualizado_em) from public.pontos_interesse pi where pi.operacao_id = p_operacao),
    (select max(f.registrada_em) from public.fotos f where f.operacao_id = p_operacao),
    (select max(v.atualizado_em) from public.vitimas v where v.operacao_id = p_operacao),
    (select max(t.atualizado_em) from public.trilhas_manuais t where t.operacao_id = p_operacao)
  );
$$;

-- Encerra as operações ativas sem movimentação há p_dias (padrão 7). Devolve quantas encerrou.
create or replace function public.encerrar_operacoes_inativas(p_dias integer default 7)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_dias integer := greatest(coalesce(p_dias, 7), 1);
  v_op record;
  v_ult timestamptz;
  v_n integer := 0;
begin
  for v_op in select id from public.operacoes where status = 'ativa' order by criada_em loop
    v_ult := least(coalesce(public.ultima_movimentacao_operacao(v_op.id), now()), now());
    continue when v_ult >= now() - make_interval(days => v_dias);
    perform public.diario_auto(v_op.id, v_ult, 'operacao', 'operacao_encerrada_auto', 'Encerrada automaticamente',
      'Sem movimentação há ' || v_dias || ' dias: a operação foi encerrada sozinha em '
        || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || ', com a data da última movimentação ('
        || to_char(v_ult at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') || '). Se ainda estiver em andamento, use "Retomar operação".',
      'operacao_encerrada_auto:' || v_op.id || ':' || extract(epoch from v_ult)::bigint, 'info', null, null, v_op.id::text, 'Sistema');
    update public.operacoes
       set status = 'encerrada', encerrada_em = v_ult, encerrada_auto_em = now(), expira_em = null
     where id = v_op.id and status = 'ativa';
    if found then
      update public.participantes set rastreando = false where operacao_id = v_op.id;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- Limpeza diária: encerra as inativas (7 dias) e as esquecidas abertas há mais de 30 dias. NADA de operação é apagado.
create or replace function public.purgar_expiradas()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_inativas integer := 0;
  v_encerradas integer := 0;
  v_anonimos integer := 0;
begin
  v_inativas := public.encerrar_operacoes_inativas(7);

  -- Salvaguarda: operações abertas há mais de 30 dias (contando da retomada) são encerradas. Nada é apagado.
  with x as (
    update public.operacoes
       set status = 'encerrada', encerrada_em = now(), encerrada_auto_em = now(), expira_em = null
     where status = 'ativa' and coalesce(reaberta_em, criada_em) < now() - interval '30 days'
    returning id
  )
  select count(*) into v_encerradas from x;

  -- Contas anônimas antigas que não participam de nenhuma operação guardada.
  begin
    with velhos as (
      delete from auth.users u
       where u.is_anonymous
         and u.created_at < now() - interval '7 days'
         and not exists (select 1 from public.participantes p where p.user_id = u.id)
      returning 1
    )
    select count(*) into v_anonimos from velhos;
  exception when others then
    v_anonimos := -1;   -- sem permissão no esquema auth: ignore
  end;

  return json_build_object('operacoes_inativas_encerradas', v_inativas, 'operacoes_encerradas', v_encerradas + v_inativas,
                           'operacoes_apagadas', 0, 'contas_anonimas_removidas', v_anonimos);
end;
$$;

-- Arquivamento: conta os dias a partir do encerramento real
create or replace function public.servidor_arquivo_candidatas(p_dias integer, p_limite integer)
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select id from public.operacoes
   where status = 'encerrada' and arquivada_em is null and encerrada_em is not null
     and greatest(encerrada_em, coalesce(encerrada_auto_em, encerrada_em)) <= now() - make_interval(days => greatest(coalesce(p_dias, 7), 0))
   order by greatest(encerrada_em, coalesce(encerrada_auto_em, encerrada_em))
   limit greatest(coalesce(p_limite, 5), 1);
$$;

-- Retomar limpa a marca de encerramento automático
do $$
declare
  def text;
begin
  def := pg_get_functiondef('public.reabrir_operacao(uuid, text)'::regprocedure);
  if position('encerrada_auto_em' in def) = 0 then
    def := replace(def, 'reaberta_em = now(), reaberta_por_nome = v_nome,', 'reaberta_em = now(), reaberta_por_nome = v_nome, encerrada_auto_em = null,');
    if position('encerrada_auto_em' in def) = 0 then
      raise exception 'migração 087: não achei o trecho de reabrir_operacao para ajustar';
    end if;
    execute def;
  end if;
end;
$$;

revoke execute on function public.ultima_movimentacao_operacao(uuid), public.encerrar_operacoes_inativas(integer),
  public.purgar_expiradas(), public.servidor_arquivo_candidatas(integer, integer) from public, anon, authenticated;
grant execute on function public.purgar_expiradas(), public.servidor_arquivo_candidatas(integer, integer) to service_role;

notify pgrst, 'reload schema';
