# Database migrations

Every schema change lives here as a numbered file. **All files are safe to
re-run** (`if not exists` everywhere), so the simple rule is:

> Open Supabase → SQL Editor → paste each file below **in order** → Run.

If a statement was already applied it does nothing. When a new feature lands,
a new numbered file appears here — run just that one.

| File | What it adds |
|---|---|
| 001_customer_defaults.sql | contact columns, label price, delivery defaults, default letterhead |
| 002_delivery_tiers_and_addresses.sql | pallet-band delivery tiers, multi-address JSON columns |
| 003_adr_columns.sql | ADR hazard classification columns on products |
| 004_price_row_extras.sql | per-product delivery charge, quantity-break tiers, tier basis |
| 005_three_tier_pricing.sql | Trade / Buyer group / Retail price columns |
| 006_per_pallet_delivery.sql | £/pallet base rate + per-product override |
| 007_seasonal_pricing.sql | seasonal price window columns |
| 008_order_no_unique.sql | **duplicate DN-number protection** (check for dupes first — see file) |
| 009_app_users_roles.sql | **admin / general roles** (edit the emails before running!) |
| 010_order_status_rename.sql | folds 'In progress' into 'New', renames generated → created |
| 011_three_stage_status.sql | three stages: New Order → On Board → Delivery Note Printed |
| 012_proformas_storage.sql | storage policies for the private 'proformas' bucket (proforma email links) |
| 013_proforma_links.sql | short public /p/<token> links for proformas (needs SUPABASE_SERVICE_ROLE_KEY env var) |
| 014_unified_addresses.sql | single `addresses` list per customer (merges invoice + delivery) |
| 015_messages.sql | staff-to-staff messages for the floating chat panel (private to the two people in each conversation) |
| 016_purchases.sql | raw material & packaging purchases for the admin Purchasing page (admin-only RLS) |
| 017_commission_group.sql | marks which customers earn Elite Farm commission (for the monthly statement) |
| 018_no_vat.sql | per-order "no VAT" flag for export orders |
| 019_leads.sql | cold-outreach leads tracker (private to Rahul — RLS locks it to his email) |
| 020_report_month_and_rob.sql | order `report_month` override (invoice this/next/last month) + lets Rob into Purchasing via role 'purchasing' (set his role in the Table Editor after running) |
| 021_supersede_notes.sql | `superseded_at` on delivery notes — regenerating a note auto-hides the previous copies (kept, not deleted) |
| 022_order_extra_ref.sql | optional third order reference (`ref2`) printed on the paperwork |
| 023_report_exclude.sql | (no longer used — dropping an order from the Ilex report is now a one-off in the browser, not a saved flag; safe to skip) |
| 024_soft_delete_orders.sql | soft-delete (`deleted_at`) — deleted orders go to a recoverable Trash instead of being destroyed |
| 025_supplier_contacts.sql | contact name / email / phone for each supplier on the Purchasing page |
| 026_order_commission.sql | Elite Farm commission recorded per order, rate saved; back-fills all past Velcourt orders onto the statement |
| 027_velcourt_always_elite.sql | every Velcourt order counts as Elite Farm automatically (no popup); safe with or without 026 |
