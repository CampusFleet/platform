-- Chat moves from MongoDB to Postgres (Phase 4 / 5: "Chat → Postgres", "remove MongoDB"). Re-run safe.
-- Apply in the Supabase SQL Editor. Old MongoDB chat history is not copied (development data).
-- All access is through the service role from src/lib/chat/store.ts (RLS on, no policies for anon/authenticated).

BEGIN;

CREATE TABLE IF NOT EXISTS public.chat_conversations (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'GROUP' CHECK (type IN ('GROUP', 'DIRECT', 'ANNOUNCEMENT')),
  category TEXT,
  name TEXT NOT NULL,
  description TEXT,
  avatar_initials TEXT,
  avatar_bg TEXT,
  campus_id TEXT,
  bus_id TEXT,
  bus_number TEXT,
  class_id TEXT,
  route_id TEXT,
  is_auto_assigned BOOLEAN NOT NULL DEFAULT false,
  member_ids TEXT[] NOT NULL DEFAULT '{}',
  admin_ids TEXT[] NOT NULL DEFAULT '{}',
  last_message JSONB,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_conversations_members_idx ON public.chat_conversations USING GIN (member_ids);
CREATE INDEX IF NOT EXISTS chat_conversations_category_idx ON public.chat_conversations (category);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  sender_name TEXT,
  sender_role TEXT,
  sender_avatar TEXT,
  text TEXT NOT NULL DEFAULT '',
  poll JSONB,
  mentions JSONB,
  attachments JSONB,
  reactions JSONB NOT NULL DEFAULT '[]'::jsonb,
  reply_to JSONB,
  is_edited BOOLEAN NOT NULL DEFAULT false,
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS chat_messages_conv_idx ON public.chat_messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.chat_user_settings (
  user_id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_conversations, public.chat_messages, public.chat_user_settings FROM anon, authenticated;

-- Institutional channels: insert new ones with a welcome line, refresh name / description of existing ones
-- (the last message and members are kept).
CREATE OR REPLACE FUNCTION public.chat_sync_channels(p_rows JSONB)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r JSONB; v_n INT := 0;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
    INSERT INTO chat_conversations (id, type, category, name, description, avatar_initials, avatar_bg, campus_id, bus_id, bus_number, class_id,
                                    is_auto_assigned, member_ids, last_message)
    VALUES (r->>'id', 'GROUP', r->>'category', r->>'name', r->>'description', r->>'avatarInitials', r->>'avatarBg', r->>'campusId', r->>'busId',
            r->>'busNumber', r->>'classId', true,
            COALESCE(ARRAY(SELECT jsonb_array_elements_text(r->'memberIds')), '{}'),
            jsonb_build_object('text', r->>'welcome', 'senderId', 'system', 'senderName', r->>'welcomeFrom', 'createdAt', now()))
    ON CONFLICT (id) DO UPDATE
      SET category = EXCLUDED.category, name = EXCLUDED.name, description = EXCLUDED.description,
          avatar_initials = EXCLUDED.avatar_initials, avatar_bg = EXCLUDED.avatar_bg, campus_id = EXCLUDED.campus_id,
          bus_id = EXCLUDED.bus_id, bus_number = EXCLUDED.bus_number, class_id = EXCLUDED.class_id, updated_at = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

-- Add a person to their channels (no duplicates).
CREATE OR REPLACE FUNCTION public.chat_enroll(p_user TEXT, p_ids TEXT[])
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE chat_conversations SET member_ids = array_append(member_ids, p_user)
   WHERE id = ANY (p_ids) AND NOT (p_user = ANY (member_ids));
$$;

-- Send: the message and the conversation's last line in one transaction.
CREATE OR REPLACE FUNCTION public.chat_send_message(p_msg JSONB, p_preview TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO chat_messages (id, conversation_id, sender_id, sender_name, sender_role, sender_avatar, text, poll, mentions, attachments, reply_to, created_at)
  VALUES (p_msg->>'id', p_msg->>'conversationId', p_msg->>'senderId', p_msg->>'senderName', p_msg->>'senderRole', p_msg->>'senderAvatar',
          COALESCE(p_msg->>'text', ''), p_msg->'poll', p_msg->'mentions', p_msg->'attachments', p_msg->'replyTo', (p_msg->>'createdAt')::timestamptz);
  UPDATE chat_conversations
     SET last_message = jsonb_build_object('text', p_preview, 'senderId', p_msg->>'senderId', 'senderName', p_msg->>'senderName', 'createdAt', p_msg->>'createdAt'),
         updated_at = now()
   WHERE id = p_msg->>'conversationId';
END;
$$;

-- Toggle one emoji reaction (row lock, so two taps at once never lose a reaction).
CREATE OR REPLACE FUNCTION public.chat_toggle_reaction(p_message TEXT, p_emoji TEXT, p_user TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_reactions JSONB; v_out JSONB := '[]'::jsonb; r JSONB; v_found BOOLEAN := false; v_users JSONB; v_conv TEXT;
BEGIN
  SELECT reactions, conversation_id INTO v_reactions, v_conv FROM chat_messages WHERE id = p_message FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(v_reactions, '[]'::jsonb)) LOOP
    IF r->>'emoji' = p_emoji THEN
      v_found := true;
      IF r->'userIds' ? p_user THEN
        SELECT COALESCE(jsonb_agg(u), '[]'::jsonb) INTO v_users FROM jsonb_array_elements(r->'userIds') u WHERE u #>> '{}' <> p_user;
      ELSE
        v_users := (r->'userIds') || to_jsonb(p_user);
      END IF;
      IF jsonb_array_length(v_users) > 0 THEN
        v_out := v_out || jsonb_build_array(jsonb_build_object('emoji', p_emoji, 'count', jsonb_array_length(v_users), 'userIds', v_users));
      END IF;
    ELSE
      v_out := v_out || jsonb_build_array(r);
    END IF;
  END LOOP;
  IF NOT v_found THEN
    v_out := v_out || jsonb_build_array(jsonb_build_object('emoji', p_emoji, 'count', 1, 'userIds', jsonb_build_array(p_user)));
  END IF;
  UPDATE chat_messages SET reactions = v_out WHERE id = p_message;
  RETURN v_conv;
END;
$$;

-- Vote on a poll option (toggle; single-choice polls move the vote). Returns the updated poll.
CREATE OR REPLACE FUNCTION public.chat_vote_poll(p_message TEXT, p_option TEXT, p_user TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_poll JSONB; v_multi BOOLEAN; o JSONB; v_opts JSONB := '[]'::jsonb; v_voters JSONB; v_all TEXT[] := '{}';
BEGIN
  SELECT poll INTO v_poll FROM chat_messages WHERE id = p_message FOR UPDATE;
  IF v_poll IS NULL THEN RETURN NULL; END IF;
  v_multi := COALESCE((v_poll->>'allowMultiple')::boolean, false);
  FOR o IN SELECT * FROM jsonb_array_elements(COALESCE(v_poll->'options', '[]'::jsonb)) LOOP
    v_voters := COALESCE(o->'voterIds', '[]'::jsonb);
    IF o->>'id' = p_option THEN
      IF v_voters ? p_user THEN
        SELECT COALESCE(jsonb_agg(u), '[]'::jsonb) INTO v_voters FROM jsonb_array_elements(v_voters) u WHERE u #>> '{}' <> p_user;
      ELSE
        v_voters := v_voters || to_jsonb(p_user);
      END IF;
    ELSIF NOT v_multi THEN
      SELECT COALESCE(jsonb_agg(u), '[]'::jsonb) INTO v_voters FROM jsonb_array_elements(v_voters) u WHERE u #>> '{}' <> p_user;
    END IF;
    v_opts := v_opts || jsonb_build_array(o || jsonb_build_object('voterIds', v_voters, 'votes', jsonb_array_length(v_voters)));
    v_all := v_all || ARRAY(SELECT jsonb_array_elements_text(v_voters));
  END LOOP;
  v_poll := v_poll || jsonb_build_object('options', v_opts, 'totalVotes', (SELECT count(DISTINCT x) FROM unnest(v_all) x));
  UPDATE chat_messages SET poll = v_poll, updated_at = now() WHERE id = p_message;
  RETURN v_poll;
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['chat_sync_channels(JSONB)', 'chat_enroll(TEXT, TEXT[])', 'chat_send_message(JSONB, TEXT)',
                           'chat_toggle_reaction(TEXT, TEXT, TEXT)', 'chat_vote_poll(TEXT, TEXT, TEXT)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

-- Main group is open to everyone.
INSERT INTO public.chat_conversations (id, type, category, name, description, avatar_initials, avatar_bg, is_auto_assigned, member_ids, last_message)
VALUES ('campusfleet-main', 'GROUP', 'main', 'CampusFleet Main Group', 'Transit news and help for everyone on CampusFleet.', 'CF',
        'bg-brand-600 text-white', true, ARRAY['*'],
        jsonb_build_object('text', 'Welcome to the CampusFleet main group.', 'senderId', 'system', 'senderName', 'Transport office', 'createdAt', now()))
ON CONFLICT (id) DO NOTHING;

COMMIT;
