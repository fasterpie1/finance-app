do $migration$
begin
  if to_regclass('public.user_open_finance_items') is null
      and to_regclass('public.user_pluggy_items') is not null then
    alter table public.user_pluggy_items rename to user_open_finance_items;
  end if;

  if to_regclass('public.user_open_finance_transactions') is null
      and to_regclass('public.user_pluggy_transactions') is not null then
    alter table public.user_pluggy_transactions rename to user_open_finance_transactions;
  end if;

  if to_regclass('public.user_open_finance_transactions_pending_idx') is null
      and to_regclass('public.user_pluggy_transactions_pending_idx') is not null then
    alter index public.user_pluggy_transactions_pending_idx
      rename to user_open_finance_transactions_pending_idx;
  end if;

  if to_regclass('public.user_open_finance_items') is not null then
    alter table public.user_open_finance_items enable row level security;
    drop policy if exists "Users can view own Pluggy items" on public.user_open_finance_items;
    drop policy if exists "Test account can view own Pluggy items" on public.user_open_finance_items;
    drop policy if exists "Users can view own Open Finance items" on public.user_open_finance_items;
    execute 'create policy "Users can view own Open Finance items" on public.user_open_finance_items for select using (auth.uid() = user_id)';
  end if;

  if to_regclass('public.user_open_finance_transactions') is not null then
    alter table public.user_open_finance_transactions enable row level security;
    drop policy if exists "Users can view own pending Pluggy transactions" on public.user_open_finance_transactions;
    drop policy if exists "Test account can view own pending Pluggy transactions" on public.user_open_finance_transactions;
    drop policy if exists "Users can view own Open Finance transactions" on public.user_open_finance_transactions;
    execute 'create policy "Users can view own Open Finance transactions" on public.user_open_finance_transactions for select using (auth.uid() = user_id)';
  end if;
end
$migration$;
