begin;

alter table public.races
  drop constraint races_rules_version_check,
  add constraint races_rules_version_check check (rules_version > 0);

commit;
