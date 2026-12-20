SET local check_function_bodies = off;

CREATE TABLE "public"."jobs" (
  "id"               uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "router_model"     text                     NOT NULL,
  "address"          text                     NOT NULL,
  "status"           text                     DEFAULT 'pending'::text,
  "assigned_tech_id" uuid,
  "created_at"       timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  "job_type"         text                     DEFAULT '''Setup'''::text,
  CONSTRAINT "jobs_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."jobs"
  ENABLE ROW LEVEL SECURITY;

CREATE TABLE "public"."profiles" (
  "id"         uuid NOT NULL,
  "email"      text NOT NULL,
  "role"       text NOT NULL DEFAULT 'technician'::text,
  "first_name" text,
  "last_name"  text,
  "phone"      text,
  CONSTRAINT "profiles_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."profiles"
  ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.block_role_change()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
begin
  if auth.uid() is not null and new.role is distinct from old.role then
    raise exception 'role cannot be changed';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.force_technician_role()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
begin
  if auth.uid() is not null then
    new.role := 'technician';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  AS $function$
BEGIN
  INSERT INTO public.profiles (id, email, role)
  VALUES (new.id, new.email, 'technician');
  RETURN new;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$function$;

CREATE OR REPLACE FUNCTION public.limit_job_columns()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
declare
  allowed text[] := array['status', 'assigned_tech_id'];
  changed text;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  select key into changed
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o using (key)
  where n.value is distinct from o.value
    and key <> all (allowed)
  limit 1;

  if changed is not null then
    raise exception 'column % cannot be changed', changed;
  end if;

  if new.assigned_tech_id is distinct from old.assigned_tech_id then
    if not (old.assigned_tech_id is null and new.assigned_tech_id = auth.uid()) then
      raise exception 'invalid assignment change';
    end if;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
  RETURNS event_trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'pg_catalog'
  AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

ALTER TABLE "public"."profiles"
  ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE "public"."jobs"
  ADD CONSTRAINT "jobs_assigned_tech_id_fkey" FOREIGN KEY (assigned_tech_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

CREATE TRIGGER jobs_limit_columns
  BEFORE UPDATE ON public.jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.limit_job_columns();

CREATE TRIGGER profiles_block_role_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.block_role_change();

CREATE TRIGGER profiles_force_role
  BEFORE INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.force_technician_role();

CREATE POLICY "jobs admin all" ON "public"."jobs"
  FOR ALL
  TO "authenticated"
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "jobs claim unassigned" ON "public"."jobs"
  FOR UPDATE
  TO "authenticated"
  USING ((assigned_tech_id IS NULL))
  WITH CHECK ((assigned_tech_id = auth.uid()));

CREATE POLICY "jobs select admin or assigned or unassigned" ON "public"."jobs"
  FOR SELECT
  TO "authenticated"
  USING ((public.is_admin() OR (assigned_tech_id = auth.uid()) OR (assigned_tech_id IS NULL)));

CREATE POLICY "jobs update own" ON "public"."jobs"
  FOR UPDATE
  TO "authenticated"
  USING ((assigned_tech_id = auth.uid()))
  WITH CHECK ((assigned_tech_id = auth.uid()));

CREATE POLICY "profiles insert own" ON "public"."profiles"
  FOR INSERT
  TO "authenticated"
  WITH CHECK ((id = auth.uid()));

CREATE POLICY "profiles select own or admin" ON "public"."profiles"
  FOR SELECT
  TO "authenticated"
  USING (((id = auth.uid()) OR public.is_admin()));

CREATE POLICY "profiles update own" ON "public"."profiles"
  FOR UPDATE
  TO "authenticated"
  USING ((id = auth.uid()))
  WITH CHECK ((id = auth.uid()));

CREATE EVENT TRIGGER "ensure_rls"
  ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  EXECUTE FUNCTION "public"."rls_auto_enable"();

GRANT EXECUTE ON FUNCTION "public"."block_role_change"() TO PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."block_role_change"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."block_role_change"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."block_role_change"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."force_technician_role"() TO PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."force_technician_role"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."force_technician_role"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."force_technician_role"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."handle_new_user"() TO PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."handle_new_user"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."handle_new_user"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."is_admin"() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "public"."is_admin"() TO "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."is_admin"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."is_admin"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."is_admin"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."limit_job_columns"() TO PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."limit_job_columns"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."limit_job_columns"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."limit_job_columns"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."rls_auto_enable"() TO PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."rls_auto_enable"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."rls_auto_enable"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."rls_auto_enable"() TO "service_role";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."jobs" TO "anon", "authenticated";

REVOKE ALL ON TABLE "public"."jobs" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."jobs" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."jobs" TO "service_role";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."profiles" TO "anon", "authenticated";

REVOKE ALL ON TABLE "public"."profiles" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."profiles" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."profiles" TO "service_role";

