-- New account roles: owner (top), transport_engineer, developer (see src/lib/security/roles.ts).
-- Re-run safe. Apply in the Supabase SQL Editor (project zdjooiztjzmbiwaknfir).
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK (role = ANY (ARRAY[
  'owner', 'admin', 'transport_admin', 'transport_manager', 'transport_engineer', 'developer',
  'teacher', 'driver', 'conductor', 'student'
]));

-- Make the first owner once (replace the email with yours, then run this line on its own):
--   UPDATE public.users SET role = 'owner'
--    WHERE email = 'you@example.com' AND NOT EXISTS (SELECT 1 FROM public.users WHERE role = 'owner');
-- After that only an owner can make another owner, administrator or developer (in the app).
