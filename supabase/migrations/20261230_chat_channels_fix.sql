-- Chat groups for campus, class and bus were never created: only "CampusFleet Main Group" existed.
-- Re-run safe. Apply in the Supabase SQL Editor after 20261223 and 20261225.
--
-- Cause: 20261225 changed chat_conversations.bus_id to BIGINT and class_id to UUID (with foreign keys), but
-- chat_sync_channels (20261223) still inserted them as text. Postgres refuses text → bigint / uuid, so every
-- sync failed ("column bus_id is of type bigint but expression is of type text") and, being one statement,
-- no channel was saved. The app only logged a warning.
--
-- Fix: explicit casts, and each row in its own sub-transaction so one bad row (e.g. a class deleted between
-- reading and saving) is skipped instead of losing every channel. Returns the number of channels saved.
BEGIN;

CREATE OR REPLACE FUNCTION public.chat_sync_channels(p_rows JSONB)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r JSONB; v_n INT := 0; v_bus BIGINT; v_class UUID;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
    BEGIN
      v_bus := CASE WHEN r->>'busId' ~ '^[0-9]+$' THEN (r->>'busId')::bigint END;
      v_class := CASE WHEN r->>'classId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r->>'classId')::uuid END;
      INSERT INTO chat_conversations (id, type, category, name, description, avatar_initials, avatar_bg, campus_id, bus_id, bus_number, class_id,
                                      is_auto_assigned, member_ids, last_message)
      VALUES (r->>'id', 'GROUP', r->>'category', r->>'name', r->>'description', r->>'avatarInitials', r->>'avatarBg',
              NULLIF(r->>'campusId', ''), v_bus, NULLIF(r->>'busNumber', ''), v_class, true,
              COALESCE(ARRAY(SELECT jsonb_array_elements_text(r->'memberIds')), '{}'),
              jsonb_build_object('text', r->>'welcome', 'senderId', 'system', 'senderName', r->>'welcomeFrom', 'createdAt', now()))
      ON CONFLICT (id) DO UPDATE
        SET category = EXCLUDED.category, name = EXCLUDED.name, description = EXCLUDED.description,
            avatar_initials = EXCLUDED.avatar_initials, avatar_bg = EXCLUDED.avatar_bg, campus_id = EXCLUDED.campus_id,
            bus_id = EXCLUDED.bus_id, bus_number = EXCLUDED.bus_number, class_id = EXCLUDED.class_id, updated_at = now();
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'chat_sync_channels: skipped % (%)', r->>'id', SQLERRM;
    END;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_sync_channels(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_sync_channels(JSONB) TO service_role;

COMMIT;
