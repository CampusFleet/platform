-- Bus chat groups follow the rider's current bus (src/lib/chat/store.ts trackBusGroups): when the bus
-- changes, the person is taken off the old group's member list. Re-run safe. Apply after 20261223.
BEGIN;
CREATE OR REPLACE FUNCTION public.chat_leave(p_user TEXT, p_ids TEXT[])
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE chat_conversations SET member_ids = array_remove(member_ids, p_user), updated_at = now()
   WHERE id = ANY (p_ids) AND p_user = ANY (member_ids) AND id <> 'campusfleet-main';
$$;
REVOKE ALL ON FUNCTION public.chat_leave(TEXT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_leave(TEXT, TEXT[]) TO service_role;
COMMIT;
