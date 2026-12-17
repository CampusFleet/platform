import { db as typedDb } from "@/lib/supabaseClient";
import { createMessageId } from "@/lib/id";
import { cacheGet, cacheSet, cacheDel, CACHE_TTL } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { getInitials, type ChatConversation, type ChatMessage, type ChatPoll, type ChatTemplate, type ChatUserSettings } from "@/types/chat";

/**
 * Chat store on Postgres (migration 20261223_chat_postgres.sql; replaced MongoDB in Dec 2026). Server-only.
 * Tables: chat_conversations, chat_messages, chat_user_settings. Multi-step writes are rpcs:
 * chat_sync_channels, chat_enroll, chat_leave, chat_send_message, chat_toggle_reaction, chat_vote_poll.
 *
 * Single-campus rules (Dec 2026):
 * - everyone: CampusFleet Main Group (`campusfleet-main`) and their own direct messages;
 * - super_admin & developer: ONLY `campusfleet-main` and their DMs (tagging @developer in ANY chat notifies
 *   developers for bug reports / app suggestions without exposing every campus chat);
 * - admin, transport_admin, transport_manager, transport_engineer: their own single campus's campus, bus,
 *   and ops / emergency / maintenance channels;
 * - students: their single campus (`students.campus_id || users.campus_id`), class and current bus channel;
 * - teachers: their single campus and assigned classes;
 * - crew (driver, conductor): their bus(es), campus, and their campus's ops / emergency / maintenance channels.
 * Lists are cached 30 s per user in Redis (`chat:user:channels:v2:<userId>`), cleared on role/campus changes.
 */
const db = typedDb as any;

export type { ChatConversation, ChatMessage, ChatPoll, ChatTemplate, ChatUserSettings };

const CAMPUS_OFFICE_ROLES = ["transport_admin", "transport_manager", "transport_engineer", "admin"];
const GLOBAL_MAIN_ONLY_ROLES = ["super_admin", "developer"];

export function campusOpsChannelIds(campusId: string): string[] {
  return [`ops-dispatch-${campusId}`, `emergency-sos-${campusId}`, `fleet-maintenance-${campusId}`];
}

export const chatChannelsCacheKey = (userId: string) => `chat:user:channels:v2:${userId}`;

const toConversation = (r: any): ChatConversation =>
  ({
    id: r.id,
    type: r.type || "GROUP",
    category: r.category || "direct",
    name: r.name,
    description: r.description ?? undefined,
    avatarInitials: r.avatar_initials || getInitials(r.name),
    avatarBg: r.avatar_bg || "bg-brand-600 text-white",
    campusId: r.campus_id ?? undefined,
    busId: r.bus_id ?? undefined,
    busNumber: r.bus_number ?? undefined,
    classId: r.class_id ?? undefined,
    routeId: r.route_id ?? undefined,
    isAutoAssigned: Boolean(r.is_auto_assigned),
    memberIds: r.member_ids || [],
    adminIds: r.admin_ids || [],
    lastMessage: r.last_message ?? undefined,
    unreadCount: 0,
    isArchived: Boolean(r.is_archived),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }) as ChatConversation;

const toMessage = (r: any): ChatMessage =>
  ({
    id: r.id,
    conversationId: r.conversation_id,
    senderId: r.sender_id,
    senderName: r.sender_name,
    senderRole: r.sender_role,
    senderAvatar: r.sender_avatar ?? undefined,
    text: r.text,
    poll: r.poll ?? undefined,
    mentions: r.mentions ?? undefined,
    attachments: r.attachments ?? undefined,
    reactions: r.reactions || [],
    replyTo: r.reply_to ?? undefined,
    isEdited: Boolean(r.is_edited),
    isDeleted: Boolean(r.is_deleted),
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? undefined,
  }) as ChatMessage;

/** Institutional channels from the database: per-campus operations lines, every campus, bus and class. */
export async function syncConversationsFromDatabase(): Promise<void> {
  const rows: Record<string, unknown>[] = [];
  const [{ data: campuses }, { data: buses }, { data: classes }] = await Promise.all([
    db.from("campuses").select("id, name, code"),
    db.from("buses").select("id, bus_number, campus_id, routes(campus_id)").order("bus_number"),
    db.from("classes").select("id, name, campus_id").order("name"),
  ]);
  for (const c of (campuses || []) as any[]) {
    const label = c.name || c.id;
    rows.push(
      {
        id: c.id, category: "campus", name: label, description: `Transport channel for ${label}.`,
        avatarInitials: c.code ? String(c.code).replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() : getInitials(label),
        avatarBg: "bg-emerald-600 text-white", campusId: c.id, welcome: `Transport channel for ${label}. Tag @transportadmin with questions, or @developer for app bugs & suggestions.`, welcomeFrom: "Transport office",
      },
      {
        id: `ops-dispatch-${c.id}`, category: "ops", name: `Operations · ${label}`, description: `Route changes, relief drivers and schedule changes for ${label}.`,
        avatarInitials: "OD", avatarBg: "bg-brand-600 text-white", campusId: c.id, welcome: `Operations channel for ${label} crew and transport office.`, welcomeFrom: "Transport office",
      },
      {
        id: `emergency-sos-${c.id}`, category: "emergency", name: `Emergencies · ${label}`, description: `SOS alerts, breakdowns and accidents for ${label}.`,
        avatarInitials: "SOS", avatarBg: "bg-rose-600 text-white", campusId: c.id, welcome: `Emergency channel for ${label}. Use SOS in the app for an emergency.`, welcomeFrom: "Transport office",
      },
      {
        id: `fleet-maintenance-${c.id}`, category: "maintenance", name: `Maintenance · ${label}`, description: `Defects, repairs and servicing for ${label}.`,
        avatarInitials: "FM", avatarBg: "bg-amber-600 text-white", campusId: c.id, welcome: `Report bus defects and repairs for ${label} here.`, welcomeFrom: "Transport office",
      }
    );
  }
  for (const b of (buses || []) as any[]) {
    const routeCampus = Array.isArray(b.routes) ? b.routes[0]?.campus_id : b.routes?.campus_id;
    const busCampus = b.campus_id ?? routeCampus ?? null;
    rows.push({
      id: `bus-${b.bus_number}`, category: "bus", name: `Bus ${b.bus_number}`, description: `Riders and crew of Bus ${b.bus_number}.`,
      avatarInitials: String(b.bus_number).padStart(2, "0"), avatarBg: "bg-amber-600 text-white", busId: String(b.id), busNumber: String(b.bus_number),
      campusId: busCampus, welcome: `Bus ${b.bus_number} channel. Tag @driver or @conductor.`, welcomeFrom: "Transport office",
    });
  }
  for (const k of (classes || []) as any[]) {
    rows.push({
      id: `class-${k.id}`, category: "class", name: k.name, description: `Transport channel for ${k.name}.`,
      avatarInitials: getInitials(k.name), avatarBg: "bg-brand-600 text-white", classId: k.id, campusId: k.campus_id ?? null,
      welcome: `Class channel for ${k.name}. Tag @teacher for leave-early requests.`, welcomeFrom: "Transport office",
    });
  }
  const { error } = await db.rpc("chat_sync_channels", { p_rows: rows });
  if (error) throw new Error(error.message);
}

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
/** Bookings that still count for "which bus do I ride" (not cancelled, moved or finished as absent). */
const LIVE_BOOKING = ["ASSIGNED", "SEAT_SELECTED", "BOARDED", "ALIGHTED", "COMPLETED"];

/**
 * Single campus, classes and buses this person belongs to now (from their own live DB records).
 * - busKnown / scopeKnown = false when a lookup failed, so nobody is removed from a group because of an error.
 */
async function userAttributes(userId: string, role: string) {
  const campusIds = new Set<string>();
  const classIds = new Set<string>();
  const busNumbers = new Set<string>();
  let busKnown = true;
  let scopeKnown = true;

  const { data: user, error: userErr } = await db.from("users").select("campus_id").eq("id", userId).maybeSingle();
  if (userErr) scopeKnown = false;
  const userCampusId: string | null = user?.campus_id || null;

  if (role === "student") {
    const { data: s, error: sErr } = await db.from("students").select("id, campus_id, class_id, primary_route_id").eq("user_id", userId).maybeSingle();
    if (sErr) scopeKnown = false;
    // Students keep exactly one campus: their onboarding row takes precedence over users.campus_id.
    const studentCampus = s?.campus_id || userCampusId;
    if (studentCampus) campusIds.add(studentCampus);
    if (s) {
      if (s.class_id) classIds.add(s.class_id);
      const { data: bookings, error: bErr } = await db
        .from("bus_reservations")
        .select("buses(bus_number)")
        .eq("student_id", s.id)
        .gte("reservation_date", todayIst())
        .in("status", LIVE_BOOKING)
        .limit(20);
      if (bErr) busKnown = false;
      for (const b of (bookings || []) as any[]) if (b?.buses?.bus_number != null) busNumbers.add(String(b.buses.bus_number));
      if (busNumbers.size === 0 && s.primary_route_id) {
        const { data: rb, error: rErr } = await db.from("buses").select("bus_number").eq("current_route_id", s.primary_route_id).limit(1).maybeSingle();
        if (rErr) busKnown = false;
        if (rb?.bus_number != null) busNumbers.add(String(rb.bus_number));
      }
    }
  } else {
    if (userCampusId) campusIds.add(userCampusId);
  }

  if (role === "teacher") {
    const { data: tc, error: tcErr } = await db.from("class_teachers").select("class_id").eq("teacher_id", userId);
    if (tcErr) scopeKnown = false;
    for (const r of (tc || []) as any[]) classIds.add(r.class_id);
  }

  if (role === "driver" || role === "conductor") {
    const { data: staff, error: stErr } = await db.from("staff").select("id").eq("user_id", userId).maybeSingle();
    if (stErr) busKnown = false;
    if (staff?.id) {
      const col = role === "driver" ? "driver_id" : "conductor_id";
      const [assigned, today] = await Promise.all([
        db.from("bus_crew_assignments").select("buses(bus_number, campus_id, routes(campus_id))").eq(col, staff.id),
        db.from("trips").select("buses(bus_number, campus_id), routes(campus_id)").eq(col, staff.id).eq("trip_date", todayIst()).neq("status", "CANCELLED"),
      ]);
      if (assigned.error || today.error) busKnown = false;
      for (const a of (assigned.data || []) as any[]) {
        if (a?.buses?.bus_number != null) busNumbers.add(String(a.buses.bus_number));
        if (!userCampusId && campusIds.size === 0) {
          const rCamp = Array.isArray(a?.buses?.routes) ? a.buses.routes[0]?.campus_id : a?.buses?.routes?.campus_id;
          const camp = a?.buses?.campus_id || rCamp;
          if (camp) campusIds.add(camp);
        }
      }
      for (const t of (today.data || []) as any[]) {
        if (t?.buses?.bus_number != null) busNumbers.add(String(t.buses.bus_number));
        if (!userCampusId && campusIds.size === 0) {
          const camp = t?.buses?.campus_id || t?.routes?.campus_id;
          if (camp) campusIds.add(camp);
        }
      }
    }
  }

  return {
    campusIds: Array.from(campusIds),
    classIds: Array.from(classIds),
    busNumbers: Array.from(busNumbers),
    busKnown,
    scopeKnown,
  };
}

export interface BusGroupNotice {
  /** Bus numbers whose groups the person left automatically, and the ones they joined. */
  left: string[];
  joined: string[];
  at: string;
}

/** Pure diff between previous and current dynamic group ids (tested). */
export function busGroupChange(prev: string[] | null | undefined, now: string[]): { left: string[]; joined: string[] } | null {
  if (!Array.isArray(prev)) return null; // first time: nothing to tell
  const left = prev.filter((b) => !now.includes(b));
  const joined = now.filter((b) => !prev.includes(b));
  return left.length || joined.length ? { left, joined } : null;
}

/**
 * Keeps dynamic memberships in sync in `chat_conversations.member_ids`:
 * - `autoBusGroups` tracks bus switches (shows the "you moved buses" notice for 3 days).
 * - `autoScopeGroups` tracks campus / class / ops / emergency / maintenance / bus groups so a campus transfer
 *   or role change removes stale `member_ids` entries cleanly via `chat_leave`.
 * Both keys are server-only (not in `SETTINGS_FIELDS`).
 */
async function trackDynamicGroups(
  userId: string,
  busNumbers: string[] | null,
  scopeGroupIds: string[] | null
) {
  const { data, error } = await db.from("chat_user_settings").select("settings").eq("user_id", userId).maybeSingle();
  if (error) return;
  const settings = (data?.settings || {}) as Record<string, any>;
  let dirty = false;
  const next: Record<string, any> = { ...settings };
  const toLeave = new Set<string>();

  if (busNumbers !== null) {
    const prevBus = settings.autoBusGroups as string[] | undefined;
    const busDiff = busGroupChange(prevBus, busNumbers);
    if (!Array.isArray(prevBus) || busDiff) {
      for (const b of busDiff?.left || []) toLeave.add(`bus-${b}`);
      next.autoBusGroups = busNumbers;
      if (busDiff && busDiff.left.length) next.busGroupNotice = { ...busDiff, at: new Date().toISOString() } satisfies BusGroupNotice;
      dirty = true;
    }
  }

  if (scopeGroupIds !== null) {
    const prevScope = settings.autoScopeGroups as string[] | undefined;
    const scopeDiff = busGroupChange(prevScope, scopeGroupIds);
    if (!Array.isArray(prevScope) || scopeDiff) {
      for (const id of scopeDiff?.left || []) toLeave.add(id);
      next.autoScopeGroups = scopeGroupIds;
      dirty = true;
    }
  }

  if (toLeave.size) {
    await db.rpc("chat_leave", { p_user: userId, p_ids: Array.from(toLeave) }).then(() => null, () => null);
  }
  if (dirty) {
    await db
      .from("chat_user_settings")
      .upsert({ user_id: userId, settings: next, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
      .then(() => null, () => null);
  }
}

/** The latest "you moved to another bus" notice (shown for 3 days), or null. */
export async function getBusGroupNotice(userId: string): Promise<BusGroupNotice | null> {
  const { data } = await db.from("chat_user_settings").select("settings").eq("user_id", userId).maybeSingle();
  const n = (data?.settings as any)?.busGroupNotice as BusGroupNotice | undefined;
  if (!n?.at || Date.now() - new Date(n.at).getTime() > 3 * 86400_000) return null;
  return n;
}

export async function getUserConversations(userId: string, userRole: string): Promise<ChatConversation[]> {
  if (!userId) return [];
  const cacheKey = chatChannelsCacheKey(userId);
  const cached = await cacheGet<ChatConversation[]>(cacheKey);
  if (cached && Array.isArray(cached) && cached.length > 0) return cached;

  // Channel refresh at most every 10 minutes (v2 key triggers immediate resync with per-campus ops & bus campus_id).
  if (!(await cacheGet<string>("chat:sync:channels_v2_last_run"))) {
    try {
      await syncConversationsFromDatabase();
      await cacheSet("chat:sync:channels_v2_last_run", "1", 600);
    } catch (e) {
      console.warn("[chat] channel sync failed:", (e as Error).message);
    }
  }

  const isGlobalMainOnly = GLOBAL_MAIN_ONLY_ROLES.includes(userRole);
  const isCampusOffice = CAMPUS_OFFICE_ROLES.includes(userRole);
  const isCrew = userRole === "driver" || userRole === "conductor";

  const attrs = isGlobalMainOnly
    ? { campusIds: [], classIds: [], busNumbers: [], busKnown: true, scopeKnown: true }
    : await userAttributes(userId, userRole);

  const opsIds = (isCampusOffice || isCrew) ? attrs.campusIds.flatMap(campusOpsChannelIds) : [];
  const dynamicIds = Array.from(
    new Set([
      ...attrs.campusIds,
      ...opsIds,
      ...attrs.classIds.map((c) => `class-${c}`),
      ...attrs.busNumbers.map((b) => `bus-${b}`),
    ])
  );

  // Sync memberships: drop stale campus/ops/bus groups cleanly when role or campus changes.
  const trackBus = !isGlobalMainOnly && attrs.busKnown && (userRole === "student" || isCrew) ? attrs.busNumbers.slice().sort() : null;
  const trackScope = attrs.scopeKnown && (!isCrew || attrs.busKnown) ? dynamicIds.slice().sort() : null;
  await trackDynamicGroups(userId, trackBus, isGlobalMainOnly ? [] : trackScope).catch(() => undefined);

  const ids = ["campusfleet-main", ...dynamicIds];
  if (dynamicIds.length) {
    await db.rpc("chat_enroll", { p_user: userId, p_ids: dynamicIds }).then(() => null, () => null);
  }

  const cols = "*";
  const queries = [
    db.from("chat_conversations").select(cols).in("id", ids),
    db.from("chat_conversations").select(cols).eq("type", "DIRECT").contains("member_ids", [userId]),
  ];
  // Campus-scoped office roles (admin, transport_admin, transport_manager, transport_engineer) see ONLY their campus's buses.
  if (isCampusOffice && attrs.campusIds.length) {
    queries.push(db.from("chat_conversations").select(cols).in("category", ["campus", "bus", "ops", "emergency", "maintenance"]).in("campus_id", attrs.campusIds));
  }
  if (!isCampusOffice && !isGlobalMainOnly && attrs.campusIds.length) {
    queries.push(db.from("chat_conversations").select(cols).eq("category", "campus").in("campus_id", attrs.campusIds));
  }
  if (!isCampusOffice && !isGlobalMainOnly && attrs.classIds.length) {
    queries.push(db.from("chat_conversations").select(cols).eq("category", "class").in("class_id", attrs.classIds));
  }
  if (!isCampusOffice && !isGlobalMainOnly && attrs.busNumbers.length) {
    queries.push(db.from("chat_conversations").select(cols).eq("category", "bus").in("bus_number", attrs.busNumbers));
  }

  const results = await Promise.all(queries);
  if (results.some((r: any) => r.error)) return [];
  const byId = new Map<string, any>();
  for (const r of results as any[]) for (const row of r.data || []) if (!row.is_archived) byId.set(row.id, row);
  const list = Array.from(byId.values())
    .map(toConversation)
    .sort((a, b) => String(b.lastMessage?.createdAt || b.updatedAt || "").localeCompare(String(a.lastMessage?.createdAt || a.updatedAt || "")));
  await cacheSet(cacheKey, list, CACHE_TTL.CHAT_CONVERSATIONS);
  return list;
}

export async function getConversationMessages(conversationId: string, limit = 60): Promise<ChatMessage[]> {
  const cacheKey = `chat:msgs:${conversationId}`;
  const cached = await cacheGet<ChatMessage[]>(cacheKey);
  if (cached && Array.isArray(cached) && cached.length > 0) return cached.slice(-limit);
  const { data, error } = await db
    .from("chat_messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  const messages = ((data || []) as any[]).reverse().map(toMessage);
  if (messages.length) await cacheSet(cacheKey, messages, CACHE_TTL.CHAT_MESSAGES);
  return messages;
}

const ROLE_TAGS = ["transportadmin", "transportmanager", "teacher", "driver", "conductor", "admin", "developer"];

/** Notifies developers when someone mentions @developer in any chat (rate-limited per sender). */
async function notifyDevelopersOnMention(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  text: string;
}): Promise<void> {
  if (params.senderRole === "developer") return;
  const rlKey = `chat:dev-mention-rl:${params.senderId}`;
  if (await cacheGet<string>(rlKey).catch(() => null)) return;
  await cacheSet(rlKey, "1", 10).catch(() => {});

  const [{ data: devs }, { data: conv }] = await Promise.all([
    db.from("users").select("id").eq("role", "developer"),
    db.from("chat_conversations").select("name").eq("id", params.conversationId).maybeSingle(),
  ]);
  const devIds = ((devs || []) as { id: string }[]).map((d) => d.id).filter((id) => id !== params.senderId);
  if (!devIds.length) return;
  const where = conv?.name || "Chat";
  const snippet = params.text.trim().slice(0, 220);
  await notifyUsers(devIds, {
    title: `@developer from ${params.senderName} (${where})`,
    message: snippet,
    url: "/chat",
    type: "DEV_FEEDBACK",
  });
}

export async function sendChatMessage(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  senderAvatar?: string;
  text: string;
  poll?: ChatMessage["poll"];
  attachments?: ChatMessage["attachments"];
  replyTo?: ChatMessage["replyTo"];
}): Promise<ChatMessage | null> {
  const mentions: NonNullable<ChatMessage["mentions"]> = [];
  const re = /@([a-zA-Z0-9_-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(params.text)) !== null) {
    const tag = m[1].toLowerCase();
    mentions.push(ROLE_TAGS.includes(tag) ? { type: "ROLE", role: tag, label: `@${m[1]}` } : { type: "USER", label: `@${m[1]}` });
  }
  const msg: ChatMessage = {
    id: createMessageId(),
    conversationId: params.conversationId,
    senderId: params.senderId,
    senderName: params.senderName,
    senderRole: params.senderRole,
    senderAvatar: params.senderAvatar,
    text: params.text,
    poll: params.poll,
    mentions: mentions.length ? mentions : undefined,
    attachments: params.attachments,
    replyTo: params.replyTo,
    reactions: [],
    createdAt: new Date().toISOString(),
  } as ChatMessage;
  const preview = params.poll ? `Poll: ${params.poll.question}` : params.text;
  const { error } = await db.rpc("chat_send_message", { p_msg: msg, p_preview: preview.slice(0, 200) });
  if (error) {
    console.warn("[chat] send failed:", error.message);
    return null;
  }
  const cacheKey = `chat:msgs:${params.conversationId}`;
  const cached = await cacheGet<ChatMessage[]>(cacheKey);
  if (cached && Array.isArray(cached)) await cacheSet(cacheKey, [...cached, msg].slice(-100), CACHE_TTL.CHAT_MESSAGES);
  else await cacheDel(cacheKey);

  if (mentions.some((x) => x.type === "ROLE" && x.role === "developer")) {
    notifyDevelopersOnMention({
      conversationId: params.conversationId,
      senderId: params.senderId,
      senderName: params.senderName,
      senderRole: params.senderRole,
      text: preview,
    }).catch(() => {});
  }
  return msg;
}

export async function voteChatMessagePoll(messageId: string, optionId: string, userId: string): Promise<ChatMessage["poll"] | null> {
  const { data, error } = await db.rpc("chat_vote_poll", { p_message: messageId, p_option: optionId, p_user: userId });
  if (error || !data) return null;
  const conv = await getMessageConversationId(messageId);
  if (conv) await cacheDel(`chat:msgs:${conv}`);
  return data as ChatMessage["poll"];
}

async function editOwnMessage(messageId: string, userId: string, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await db
    .from("chat_messages")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", messageId)
    .eq("sender_id", userId)
    .select("conversation_id");
  if (error || !data?.length) return false;
  await cacheDel(`chat:msgs:${data[0].conversation_id}`);
  return true;
}

export function updateChatMessage(messageId: string, newText: string, userId: string): Promise<boolean> {
  return editOwnMessage(messageId, userId, { text: newText, is_edited: true });
}

export function deleteChatMessage(messageId: string, userId: string): Promise<boolean> {
  return editOwnMessage(messageId, userId, { is_deleted: true, text: "This message was deleted.", attachments: [] });
}

export async function toggleMessageReaction(messageId: string, emoji: string, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc("chat_toggle_reaction", { p_message: messageId, p_emoji: emoji, p_user: userId });
  if (error || !data) return false;
  await cacheDel(`chat:msgs:${data}`);
  return true;
}

const DEFAULT_TEMPLATES = (): ChatTemplate[] => {
  const now = new Date().toISOString();
  return [
    { id: "tpl_1", title: "Running late", message: "Running 5 minutes late for my bus stop.", useIn: "All chats", createdAt: now },
    { id: "tpl_2", title: "Arrived at stop", message: "I have reached the stop and am waiting for the bus.", useIn: "All chats", createdAt: now },
    { id: "tpl_3", title: "Boarded", message: "I have boarded the bus.", useIn: "All chats", createdAt: now },
  ] as ChatTemplate[];
};

const defaultSettings = (userId: string, fullName: string): ChatUserSettings =>
  ({
    userId,
    fullName: fullName || "",
    about: "",
    soundEnabled: true,
    notificationsEnabled: false,
    notificationTone: "Classic",
    notifications: { sound: true, mentionsOnly: false, desktop: false, tone: "Classic" },
    quickReplies: ["Is the bus on time?", "I am at my stop.", "Running 5 minutes late."],
    templates: DEFAULT_TEMPLATES(),
    favorites: ["campusfleet-main"],
  }) as ChatUserSettings;

export async function getChatUserSettings(userId: string, fullName: string): Promise<ChatUserSettings> {
  const base = defaultSettings(userId, fullName);
  const { data } = await db.from("chat_user_settings").select("settings").eq("user_id", userId).maybeSingle();
  const saved = (data?.settings || {}) as Partial<ChatUserSettings>;
  const merged = { ...base, ...saved, userId } as ChatUserSettings;
  if (!merged.templates || merged.templates.length === 0) merged.templates = base.templates;
  return merged;
}

/** Fields a user may change on their own chat settings (never userId or anything else). */
const SETTINGS_FIELDS = ["fullName", "about", "soundEnabled", "notificationsEnabled", "notificationTone", "notifications", "quickReplies", "templates", "favorites", "theme"] as const;

export async function updateChatUserSettings(userId: string, updates: Record<string, unknown>): Promise<boolean> {
  const safe: Record<string, unknown> = {};
  for (const k of SETTINGS_FIELDS) if (k in updates) safe[k] = updates[k];
  if (Object.keys(safe).length === 0) return true;
  const { data } = await db.from("chat_user_settings").select("settings").eq("user_id", userId).maybeSingle();
  const { error } = await db
    .from("chat_user_settings")
    .upsert({ user_id: userId, settings: { ...(data?.settings || {}), ...safe }, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  return !error;
}

/** Can this user see the conversation? Same rules as the conversation list. */
export async function canAccessConversation(userId: string, role: string, conversationId: string): Promise<boolean> {
  const list = await getUserConversations(userId, role);
  return list.some((c) => c.id === conversationId);
}

/** Conversation a message belongs to (null if the message does not exist). */
export async function getMessageConversationId(messageId: string): Promise<string | null> {
  const { data } = await db.from("chat_messages").select("conversation_id").eq("id", messageId).maybeSingle();
  return data?.conversation_id ?? null;
}
