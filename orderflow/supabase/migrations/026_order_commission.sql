-- Elite Farm commission is decided per ORDER, not per customer.
--
-- A Velcourt order may or may not be an Elite Farm order, so the question is
-- asked when each Velcourt order is entered, and the answer is kept on the
-- order. Orders for a customer marked Elite Farm count automatically.
--
--   orders.commission_group  ''           = not decided (anything older than this)
--                            'Elite Farm' = on the Elite Farm commission statement
--                            'none'       = decided: not a commission order
--   orders.commission_rate   10 / 15, the % agreed for that order (was only held
--                            on screen before, and lost on refresh)
--   customers.commission_ask true = ask "is this an Elite Farm order?" on every order
alter table orders add column if not exists commission_group text not null default '';
alter table orders add column if not exists commission_rate numeric;
alter table customers add column if not exists commission_ask boolean not null default false;

create index if not exists orders_commission_idx on orders (commission_group) where commission_group <> '';

-- Every Velcourt order is an Elite Farm order — no question asked.
update customers set commission_group = 'Elite Farm', commission_ask = false where name ilike '%velcourt%';

-- Customers named Elite Farm count on every order (as the old report assumed).
update customers set commission_group = 'Elite Farm'
where name ilike '%elite farm%' and coalesce(commission_group, '') = '';

-- One-off back-fill: every existing Velcourt order, and every order for a
-- customer already marked Elite Farm, goes onto the commission statement.
-- Only orders never decided ('') are touched, so re-running this never undoes
-- an order someone has since taken off the statement ('none').
update orders o set commission_group = 'Elite Farm'
where o.commission_group = ''
  and (
    o.customer_snapshot->>'name' ilike '%velcourt%'
    or exists (select 1 from customers c
               where c.id = o.customer_id
                 and (c.name ilike '%velcourt%' or lower(trim(coalesce(c.commission_group, ''))) = 'elite farm'))
  );
