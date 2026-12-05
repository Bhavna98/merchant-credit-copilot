#!/bin/sh
# Runs the database security tests against a LOCAL Postgres that imitates Supabase sign-in.
# Not needed for the demo. Needs PostgreSQL 15+ and psql. Connection comes from the usual
# PGHOST / PGPORT / PGUSER settings, for example:
#   PGHOST=localhost PGUSER=postgres sh tests/run_supabase_tests.sh
set -e
cd "$(dirname "$0")/.."
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
run -d postgres -c "drop database if exists mcc_test;" -c "create database mcc_test;"
run -d mcc_test -f tests/fake_supabase_auth.sql
run -d mcc_test -f supabase/schema.sql 2>/dev/null
run -d mcc_test -f supabase/seed.sql
run -d mcc_test -f tests/supabase_rls_test.sql
