-- Every Velcourt order counts as an Elite Farm order automatically.
--
-- 026 first set Velcourt to be ASKED on each order; it is now simply every
-- order. Safe to run whether or not 026 has been run (and to re-run).
alter table customers add column if not exists commission_ask boolean not null default false;
alter table orders add column if not exists commission_group text not null default '';
alter table orders add column if not exists commission_rate numeric;

update customers set commission_group = 'Elite Farm', commission_ask = false
where name ilike '%velcourt%';

-- Any Velcourt order not yet decided goes onto the statement. Orders someone
-- deliberately took off the statement ('none') are left alone.
update orders o set commission_group = 'Elite Farm'
where o.commission_group = ''
  and (
    o.customer_snapshot->>'name' ilike '%velcourt%'
    or exists (select 1 from customers c where c.id = o.customer_id and c.name ilike '%velcourt%')
  );
