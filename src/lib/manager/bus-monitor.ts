import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheGet } from "@/lib/redis";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { getSecurityIncidents } from "@/lib/biometrics";
import type { BusSecurityIncident } from "@/lib/types";

/**
 * Server-only Bus Monitor & MDVR Command Center data service.
 * Powers /transport-manager/buses and /transport-manager/buses/[busId].
 */

import { buildRecorderChannels, type RecorderChannel } from "@/lib/mdvr/channels";
export type { ChannelHealthState, RecorderChannel } from "@/lib/mdvr/channels";

export interface MdvrConfigInfo {
  id: string;
  busId: number;
  deviceIdNo: string;
  plateNo: string | null;
  server1Host: string | null;
  server2Host: string | null;
  cmsv6BaseUrl: string | null;
  streamLiveUrl: string | null;
  /** Channels reported by the recorder; empty until it is linked from Lagaam. */
  channels: RecorderChannel[];
  channelHealthAt: string | null;
  online: boolean | null;
  snapshotIntervalS: number;
  voltageV: number | null;
  sdUsedGb: number | null;
  sdTotalGb: number | null;
  gpsSatellites: number | null;
  signalDbm: number | null;
  lastHeartbeat: string | null;
  firmwareApp: string | null;
  firmwareMcu: string | null;
}

export interface BusDirectoryItem {
  id: number;
  busNumber: number;
  registrationNo: string;
  capacity: number | null;
  model: string | null;
  status: string | null;
  routeName: string | null;
  driverName: string | null;
  conductorName: string | null;
  gps: {
    latitude: number;
    longitude: number;
    speedKmh: number;
    headingDeg: number;
    ageSeconds: number;
  } | null;
  activeTrip: {
    status: string;
    shiftName: string | null;
    startTime: string | null;
    boarded: number;
    assigned: number;
  } | null;
  mdvr: {
    configured: boolean;
    deviceIdNo: string | null;
    channels: RecorderChannel[] | null;
    voltageV: number | null;
    signalDbm: number | null;
    lastHeartbeat: string | null;
    pairedGateDeviceSeenAt: string | null;
  };
  alerts: {
    active: number;
    critical: number;
  };
  todayCaptures: {
    total: number;
    matched: number;
    unauthorized: number;
    lastCapturedAt: string | null;
  };
}

export interface BusVideoClip {
  id: string;
  busId: number;
  tripId: string | null;
  channel: "CH1" | "CH2" | "CH3" | "CH4";
  resolution: "720P" | "1080P";
  startedAt: string;
  endedAt: string;
  status: "REQUESTED" | "DOWNLOADING" | "READY" | "FAILED";
  blobUrl: string | null;
  fileSizeBytes: number | null;
  incidentId: string | null;
  notes: string | null;
  error: string | null;
  createdAt: string;
}

export interface BusRosterEntry {
  id: string;
  studentId: string;
  studentName: string | null;
  studentCode: string | null;
  tripId: string | null;
  shiftName: string | null;
  shiftStart: string | null;
  stopName: string | null;
  chosenSeat: string | null;
  status: string;
  boardedAt: string | null;
  lastSeenAt: string | null;
  alightedAt: string | null;
  alightingConfidence: string | null;
}

export interface BusCaptureEntry {
  id: string;
  door: string;
  status: string;
  outcome: string | null;
  capturedAt: string;
  matchedStudentName: string | null;
  matchDistance: number | null;
  matchScope: string | null;
}

export interface BusMonitorDetail {
  migrationReady: boolean;
  bus: {
    id: number;
    busNumber: number;
    registrationNo: string;
    capacity: number | null;
    model: string | null;
    status: string | null;
    routeId: string | null;
    routeName: string | null;
    gpsDeviceId: string | null;
    rfidDeviceId: string | null;
    seatLayout: string | null;
    totalRows: number | null;
  };
  crew: {
    driverName: string | null;
    driverPhone: string | null;
    conductorName: string | null;
    conductorPhone: string | null;
  };
  gps: {
    latitude: number;
    longitude: number;
    speedKmh: number;
    headingDeg: number;
    ageSeconds: number;
    timestamp: string | null;
  } | null;
  mdvr: MdvrConfigInfo | null;
  gateDevices: {
    id: string;
    deviceMac: string;
    kind: string;
    door: string;
    label: string | null;
    lastSeenAt: string | null;
    lastIp: string | null;
  }[];
  todayTrips: {
    tripId: string;
    status: string;
    shiftName: string | null;
    startTime: string | null;
    endTime: string | null;
    direction: string | null;
    routeName: string | null;
    currentStopIndex: number;
    stopCount: number;
    delayMinutes: number;
    boarded: number;
    assigned: number;
    absent: number;
  }[];
  /** Route drawn on the bus map: the run under way, else today's first run, else the bus's standing route. */
  mapRoute: {
    id: string;
    name: string | null;
    currentStopIndex: number | null;
    stops: { id: string; name: string; latitude: number; longitude: number; order: number }[];
  } | null;
  roster: BusRosterEntry[];
  incidents: BusSecurityIncident[];
  recentCaptures: BusCaptureEntry[];
  clips: BusVideoClip[];
  captureStats: {
    total: number;
    matched: number;
    unauthorized: number;
    rejected: number;
    lastCapturedAt: string | null;
  };
}


const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const istStartIso = (date: string) => `${date}T00:00:00+05:30`;
const rawDb = db as any; // new MDVR tables are absent from database.types.ts until gen-db-types runs


function mapMdvrRow(r: any): MdvrConfigInfo {
  return {
    id: r.id,
    busId: Number(r.bus_id),
    deviceIdNo: r.device_id_no,
    plateNo: r.plate_no ?? null,
    server1Host: r.server1_host ?? null,
    server2Host: r.server2_host ?? null,
    cmsv6BaseUrl: r.cmsv6_base_url ?? null,
    streamLiveUrl: r.stream_live_url ?? null,
    channels: buildRecorderChannels(r.channel_names, r.channel_health, r.channel_health_at ?? null, r.online ?? null),
    channelHealthAt: r.channel_health_at ?? null,
    online: typeof r.online === "boolean" ? r.online : null,
    snapshotIntervalS: Number(r.snapshot_interval_s) || 300,
    voltageV: r.voltage_v != null ? Number(r.voltage_v) : null,
    sdUsedGb: r.sd_used_gb != null ? Number(r.sd_used_gb) : null,
    sdTotalGb: r.sd_total_gb != null ? Number(r.sd_total_gb) : null,
    gpsSatellites: r.gps_satellites != null ? Number(r.gps_satellites) : null,
    signalDbm: r.signal_dbm != null ? Number(r.signal_dbm) : null,
    lastHeartbeat: r.last_heartbeat ?? null,
    firmwareApp: r.firmware_app ?? null,
    firmwareMcu: r.firmware_mcu ?? null,
  };
}

async function readBusGps(busId: number) {
  const loc = await cacheGet<any>(`telematics:bus:${busId}`).catch(() => null);
  if (!loc || !Number.isFinite(Number(loc.latitude)) || !Number.isFinite(Number(loc.longitude))) return null;
  const tsRaw = loc.timestamp || loc.lastPingAt || null;
  const ts = tsRaw ? new Date(tsRaw).getTime() : 0;
  return {
    latitude: Number(loc.latitude),
    longitude: Number(loc.longitude),
    speedKmh: Number(loc.speedKmh ?? loc.speed) || 0,
    headingDeg: Number(loc.headingDeg ?? loc.heading) || 0,
    ageSeconds: ts ? Math.max(0, Math.round((Date.now() - ts) / 1000)) : 9999,
    timestamp: tsRaw ? String(tsRaw) : null,
  };
}

export async function getBusDirectory(): Promise<{ migrationReady: boolean; buses: BusDirectoryItem[] }> {
  const today = todayIst();
  const dayStart = istStartIso(today);

  const [busesRes, routesRes, crewRes, staffRes, tripsRes, resRes, gateDevsRes, incidentsRes, capturesRes, mdvrRes] =
    await Promise.all([
      db.from("buses").select("id, bus_number, registration_no, capacity, model, status, current_route_id").order("bus_number"),
      db.from("routes").select("id, name"),
      rawDb.from("bus_crew_assignments").select("bus_id, driver_id, conductor_id"),
      db.from("staff").select("id, full_name, role"),
      db
        .from("trips")
        .select("id, bus_id, status, shift_id, driver_id, conductor_id, shift:shifts(name, start_time)")
        .eq("trip_date", today)
        .neq("status", "CANCELLED"),
      db.from("bus_reservations").select("trip_id, bus_id, status").eq("reservation_date", today).neq("status", "CANCELLED"),
      db.from("gate_devices").select("bus_id, kind, last_seen_at").is("revoked_at", null).eq("kind", "MDVR_STREAM"),
      db.from("bus_security_incidents").select("bus_id, severity, status").neq("status", "RESOLVED"),
      db.from("gate_captures").select("bus_id, status, outcome, matched_student_id, captured_at").gte("captured_at", dayStart),
      rawDb.from("mdvr_device_config").select("*"),
    ]);

  const buses = busesRes.data || [];
  const routeMap = new Map((routesRes.data || []).map((r) => [r.id, r.name]));
  const staffMap = new Map((staffRes.data || []).map((s) => [s.id, s.full_name]));
  const crewMap = new Map<number, { driverId: string | null; conductorId: string | null }>(
    ((crewRes.data || []) as any[]).map((c) => [Number(c.bus_id), { driverId: c.driver_id, conductorId: c.conductor_id }])
  );

  // Per-trip rider counts today
  const tripRiders = new Map<string, { boarded: number; assigned: number }>();
  for (const r of resRes.data || []) {
    if (!r.trip_id) continue;
    const c = tripRiders.get(r.trip_id) || { boarded: 0, assigned: 0 };
    c.assigned++;
    if (r.status === "BOARDED" || r.status === "ALIGHTED") c.boarded++;
    tripRiders.set(r.trip_id, c);
  }

  // Pick active or next trip per bus
  const tripsByBus = new Map<number, any[]>();
  for (const t of (tripsRes.data || []) as any[]) {
    if (t.bus_id == null) continue;
    const arr = tripsByBus.get(Number(t.bus_id)) || [];
    arr.push(t);
    tripsByBus.set(Number(t.bus_id), arr);
  }

  const gateSeenByBus = new Map<number, string | null>();
  for (const d of gateDevsRes.data || []) {
    if (d.bus_id != null) gateSeenByBus.set(Number(d.bus_id), d.last_seen_at ?? null);
  }

  const alertsByBus = new Map<number, { active: number; critical: number }>();
  for (const inc of incidentsRes.data || []) {
    const cur = alertsByBus.get(inc.bus_id) || { active: 0, critical: 0 };
    cur.active++;
    if (inc.severity === "CRITICAL") cur.critical++;
    alertsByBus.set(inc.bus_id, cur);
  }

  const capByBus = new Map<number, { total: number; matched: number; unauthorized: number; lastCapturedAt: string | null }>();
  for (const cap of capturesRes.data || []) {
    const cur = capByBus.get(cap.bus_id) || { total: 0, matched: 0, unauthorized: 0, lastCapturedAt: null };
    cur.total++;
    if (cap.matched_student_id) cur.matched++;
    if (cap.outcome === "UNAUTHORIZED") cur.unauthorized++;
    if (!cur.lastCapturedAt || cap.captured_at > cur.lastCapturedAt) cur.lastCapturedAt = cap.captured_at;
    capByBus.set(cap.bus_id, cur);
  }

  const migrationReady = !mdvrRes.error || mdvrRes.error.code !== "42P01";
  const mdvrByBus = new Map<number, MdvrConfigInfo>();
  if (!mdvrRes.error && Array.isArray(mdvrRes.data)) {
    for (const row of mdvrRes.data) {
      mdvrByBus.set(Number(row.bus_id), mapMdvrRow(row));
    }
  }

  const gpsList = await Promise.all(buses.map((b) => readBusGps(b.id)));

  const items: BusDirectoryItem[] = buses.map((b, idx) => {
    const busTrips = tripsByBus.get(b.id) || [];
    const active =
      busTrips.find((t) => t.status === "IN_PROGRESS") ||
      busTrips.find((t) => t.status === "SCHEDULED" || t.status === "DELAYED") ||
      busTrips[0] ||
      null;
    const crew = crewMap.get(b.id);
    const driverId = active?.driver_id ?? crew?.driverId ?? null;
    const conductorId = active?.conductor_id ?? crew?.conductorId ?? null;
    const mdvr = mdvrByBus.get(b.id) || null;
    const pairedSeen = gateSeenByBus.get(b.id) ?? null;
    const counts = active ? tripRiders.get(active.id) || { boarded: 0, assigned: 0 } : { boarded: 0, assigned: 0 };

    return {
      id: b.id,
      busNumber: b.bus_number,
      registrationNo: b.registration_no,
      capacity: b.capacity ?? null,
      model: b.model ?? null,
      status: b.status ?? null,
      routeName: b.current_route_id ? routeMap.get(b.current_route_id) || null : null,
      driverName: driverId ? staffMap.get(driverId) || null : null,
      conductorName: conductorId ? staffMap.get(conductorId) || null : null,
      gps: gpsList[idx],
      activeTrip: active
        ? {
            status: active.status || "SCHEDULED",
            shiftName: active.shift?.name || null,
            startTime: active.shift?.start_time ? String(active.shift.start_time).slice(0, 5) : null,
            boarded: counts.boarded,
            assigned: counts.assigned,
          }
        : null,
      mdvr: {
        configured: Boolean(mdvr || pairedSeen),
        deviceIdNo: mdvr?.deviceIdNo ?? null,
        channels: mdvr?.channels ?? null,
        voltageV: mdvr?.voltageV ?? null,
        signalDbm: mdvr?.signalDbm ?? null,
        lastHeartbeat: mdvr?.lastHeartbeat ?? null,
        pairedGateDeviceSeenAt: pairedSeen,
      },
      alerts: alertsByBus.get(b.id) || { active: 0, critical: 0 },
      todayCaptures: capByBus.get(b.id) || { total: 0, matched: 0, unauthorized: 0, lastCapturedAt: null },
    };
  });

  return { migrationReady, buses: items };
}

export async function getBusMonitorDetail(busId: number): Promise<BusMonitorDetail | null> {
  const { data: bus } = await db
    .from("buses")
    .select("id, bus_number, registration_no, capacity, model, status, current_route_id, gps_device_id, rfid_device_id, seat_layout, total_rows")
    .eq("id", busId)
    .maybeSingle();

  if (!bus) return null;

  const today = todayIst();
  const dayStart = istStartIso(today);

  const [
    routeRes,
    crewRes,
    tripsRes,
    gateDevsRes,
    capturesRes,
    incidents,
    mdvrRes,
    clipsRes,
    gps,
  ] = await Promise.all([
    bus.current_route_id ? db.from("routes").select("id, name").eq("id", bus.current_route_id).maybeSingle() : Promise.resolve({ data: null }),
    rawDb.from("bus_crew_assignments").select("driver_id, conductor_id").eq("bus_id", busId).maybeSingle(),
    db
      .from("trips")
      .select("id, status, current_stop_index, delay_minutes, route_id, shift_id, driver_id, conductor_id, route:routes(name), shift:shifts(name, start_time, end_time, direction)")
      .eq("bus_id", busId)
      .eq("trip_date", today)
      .neq("status", "CANCELLED")
      .order("started_at", { ascending: true, nullsFirst: false }),
    db
      .from("gate_devices")
      .select("id, device_mac, kind, door, label, last_seen_at, last_ip")
      .eq("bus_id", busId)
      .is("revoked_at", null)
      .order("paired_at", { ascending: false }),
    db
      .from("gate_captures")
      .select("id, door, status, outcome, captured_at, matched_student_id, match_distance, match_scope")
      .eq("bus_id", busId)
      .gte("captured_at", dayStart)
      .order("captured_at", { ascending: false })
      .limit(50),
    getSecurityIncidents({ busId, limit: 30 }).catch(() => [] as BusSecurityIncident[]),
    rawDb.from("mdvr_device_config").select("*").eq("bus_id", busId).maybeSingle(),
    rawDb.from("mdvr_video_clips").select("*").eq("bus_id", busId).order("created_at", { ascending: false }).limit(25),
    readBusGps(busId),
  ]);

  const trips = (tripsRes.data || []) as any[];
  const routeIds = Array.from(new Set(trips.map((t) => t.route_id).filter(Boolean)));
  const activeTrip = trips.find((t) => t.status === "IN_PROGRESS") || trips[0] || null;
  const driverId = activeTrip?.driver_id ?? crewRes.data?.driver_id ?? null;
  const conductorId = activeTrip?.conductor_id ?? crewRes.data?.conductor_id ?? null;
  const staffIds = [driverId, conductorId].filter(Boolean) as string[];

  // Reservation query with graceful fallback if 20261126 CIBO columns are not yet in live DB
  const baseResSelect = "id, student_id, trip_id, status, chosen_seat, boarded_at, alighted_at, shift:shifts(name, start_time), stop:stops!fk_br_stops(name)";
  let resQuery = await db
    .from("bus_reservations")
    .select(`${baseResSelect}, last_seen_at, alighting_confidence` as any)
    .eq("bus_id", busId)
    .eq("reservation_date", today)
    .neq("status", "CANCELLED");

  if (resQuery.error?.code === "42703") {
    resQuery = await db
      .from("bus_reservations")
      .select(baseResSelect as any)
      .eq("bus_id", busId)
      .eq("reservation_date", today)
      .neq("status", "CANCELLED");
  }

  const resRows = (resQuery.data || []) as any[];
  const studentIds = Array.from(
    new Set([
      ...resRows.map((r) => r.student_id).filter(Boolean),
      ...(capturesRes.data || []).map((c) => c.matched_student_id).filter(Boolean),
    ])
  ) as string[];

  const mapRouteId: string | null = activeTrip?.route_id ?? bus.current_route_id ?? null;
  const [staffRowsRes, routeStopsRes, studentsRes, mapStopsRes] = await Promise.all([
    staffIds.length ? db.from("staff").select("id, full_name, phone").in("id", staffIds) : Promise.resolve({ data: [] as any[] }),
    routeIds.length ? db.from("route_stops").select("route_id").in("route_id", routeIds) : Promise.resolve({ data: [] as any[] }),
    studentIds.length ? db.from("students_full").select("id, full_name, student_id_code").in("id", studentIds) : Promise.resolve({ data: [] as any[] }),
    mapRouteId
      ? db.from("route_stops").select("stop_order, stop:stops(id, name, latitude, longitude)").eq("route_id", mapRouteId).order("stop_order")
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const mapStops = ((mapStopsRes.data || []) as any[])
    .map((rs) => ({
      id: String(rs.stop?.id ?? ""),
      name: rs.stop?.name || "Stop",
      latitude: Number(rs.stop?.latitude),
      longitude: Number(rs.stop?.longitude),
      order: Number(rs.stop_order) || 0,
    }))
    .filter((s) => s.id && Number.isFinite(s.latitude) && Number.isFinite(s.longitude) && !(s.latitude === 0 && s.longitude === 0));
  const mapRouteName =
    activeTrip?.route_id === mapRouteId ? activeTrip?.route?.name ?? null : mapRouteId === bus.current_route_id ? routeRes.data?.name ?? null : null;

  const staffById = new Map((staffRowsRes.data || []).map((s) => [s.id, s]));
  const studentById = new Map((studentsRes.data || []).map((s) => [s.id, s]));
  const stopCountByRoute = new Map<string, number>();
  for (const rs of routeStopsRes.data || []) {
    stopCountByRoute.set(rs.route_id, (stopCountByRoute.get(rs.route_id) || 0) + 1);
  }

  const tripStats = new Map<string, { boarded: number; assigned: number; absent: number }>();
  for (const r of resRows) {
    if (!r.trip_id) continue;
    const c = tripStats.get(r.trip_id) || { boarded: 0, assigned: 0, absent: 0 };
    c.assigned++;
    if (r.status === "BOARDED" || r.status === "ALIGHTED") c.boarded++;
    if (r.status === "ABSENT" || r.status === "NO_SHOW") c.absent++;
    tripStats.set(r.trip_id, c);
  }

  const driver = driverId ? staffById.get(driverId) : null;
  const conductor = conductorId ? staffById.get(conductorId) : null;
  const allCaptures = capturesRes.data || [];

  const migrationReady = !mdvrRes.error || mdvrRes.error.code !== "42P01";

  return {
    migrationReady,
    bus: {
      id: bus.id,
      busNumber: bus.bus_number,
      registrationNo: bus.registration_no,
      capacity: bus.capacity ?? null,
      model: bus.model ?? null,
      status: bus.status ?? null,
      routeId: bus.current_route_id ?? null,
      routeName: routeRes.data?.name ?? null,
      gpsDeviceId: bus.gps_device_id ?? null,
      rfidDeviceId: bus.rfid_device_id ?? null,
      seatLayout: bus.seat_layout ?? null,
      totalRows: bus.total_rows ?? null,
    },
    crew: {
      driverName: driver?.full_name ?? null,
      driverPhone: driver?.phone ?? null,
      conductorName: conductor?.full_name ?? null,
      conductorPhone: conductor?.phone ?? null,
    },
    gps,
    mapRoute: mapRouteId
      ? {
          id: mapRouteId,
          name: mapRouteName,
          currentStopIndex: activeTrip?.status === "IN_PROGRESS" && activeTrip.route_id === mapRouteId ? activeTrip.current_stop_index ?? null : null,
          stops: mapStops,
        }
      : null,
    mdvr: !mdvrRes.error && mdvrRes.data ? mapMdvrRow(mdvrRes.data) : null,
    gateDevices: (gateDevsRes.data || []).map((d) => ({
      id: d.id,
      deviceMac: d.device_mac,
      kind: d.kind,
      door: d.door,
      label: d.label ?? null,
      lastSeenAt: d.last_seen_at ?? null,
      lastIp: d.last_ip ?? null,
    })),
    todayTrips: trips.map((t) => {
      const counts = tripStats.get(t.id) || { boarded: 0, assigned: 0, absent: 0 };
      return {
        tripId: t.id,
        status: t.status || "SCHEDULED",
        shiftName: t.shift?.name ?? null,
        startTime: t.shift?.start_time ? String(t.shift.start_time).slice(0, 5) : null,
        endTime: t.shift?.end_time ? String(t.shift.end_time).slice(0, 5) : null,
        direction: t.shift?.direction ?? null,
        routeName: t.route?.name ?? null,
        currentStopIndex: Number(t.current_stop_index) || 0,
        stopCount: t.route_id ? stopCountByRoute.get(t.route_id) || 0 : 0,
        delayMinutes: Number(t.delay_minutes) || 0,
        ...counts,
      };
    }),
    roster: resRows.map((r) => {
      const st = studentById.get(r.student_id);
      return {
        id: r.id,
        studentId: r.student_id,
        studentName: st?.full_name ?? null,
        studentCode: st?.student_id_code ?? null,
        tripId: r.trip_id ?? null,
        shiftName: r.shift?.name ?? null,
        shiftStart: r.shift?.start_time ? String(r.shift.start_time).slice(0, 5) : null,
        stopName: r.stop?.name ?? null,
        chosenSeat: r.chosen_seat ?? null,
        status: r.status || "ASSIGNED",
        boardedAt: r.boarded_at ?? null,
        lastSeenAt: r.last_seen_at ?? null,
        alightedAt: r.alighted_at ?? null,
        alightingConfidence: r.alighting_confidence ?? null,
      };
    }),
    incidents,
    recentCaptures: allCaptures.slice(0, 20).map((c) => {
      const st = c.matched_student_id ? studentById.get(c.matched_student_id) : null;
      return {
        id: c.id,
        door: c.door,
        status: c.status,
        outcome: c.outcome ?? null,
        capturedAt: c.captured_at,
        matchedStudentName: st?.full_name ?? null,
        matchDistance: c.match_distance ?? null,
        matchScope: c.match_scope ?? null,
      };
    }),
    clips: !clipsRes.error && Array.isArray(clipsRes.data)
      ? clipsRes.data.map((c: any) => ({
          id: c.id,
          busId: Number(c.bus_id),
          tripId: c.trip_id ?? null,
          channel: c.channel,
          resolution: c.resolution,
          startedAt: c.started_at,
          endedAt: c.ended_at,
          status: c.status,
          blobUrl: c.blob_url ?? null,
          fileSizeBytes: c.file_size_bytes != null ? Number(c.file_size_bytes) : null,
          incidentId: c.incident_id ?? null,
          notes: c.notes ?? null,
          error: c.error ?? null,
          createdAt: c.created_at,
        }))
      : [],
    captureStats: {
      total: allCaptures.length,
      matched: allCaptures.filter((c) => Boolean(c.matched_student_id)).length,
      unauthorized: allCaptures.filter((c) => c.outcome === "UNAUTHORIZED").length,
      rejected: allCaptures.filter((c) => c.status === "REJECTED").length,
      lastCapturedAt: allCaptures[0]?.captured_at ?? null,
    },
  };
}

export const MdvrConfigInputSchema = z.object({
  deviceIdNo: z.string().trim().min(1, "MDVR Device ID is required").max(64),
  plateNo: z.string().trim().max(32).nullable().optional(),
  server1Host: z.string().trim().max(120).nullable().optional(),
  server2Host: z.string().trim().max(120).nullable().optional(),
  cmsv6BaseUrl: z.string().trim().max(300).nullable().optional(),
  streamLiveUrl: z.string().trim().max(500).nullable().optional(),
  snapshotIntervalS: z.coerce.number().int().min(30).max(3600).default(300),
});

export type MdvrConfigInput = z.infer<typeof MdvrConfigInputSchema>;

export async function saveMdvrConfig(
  busId: number,
  input: MdvrConfigInput,
  actor: AuditActor
): Promise<{ ok: true; mdvr: MdvrConfigInfo } | { ok: false; error: string; status: number }> {
  const { data: bus } = await db.from("buses").select("id, registration_no").eq("id", busId).maybeSingle();
  if (!bus) return { ok: false, error: "Bus not found.", status: 404 };

  const payload = {
    bus_id: busId,
    device_id_no: input.deviceIdNo,
    plate_no: input.plateNo || bus.registration_no || null,
    server1_host: input.server1Host || null,
    server2_host: input.server2Host || null,
    cmsv6_base_url: input.cmsv6BaseUrl || null,
    stream_live_url: input.streamLiveUrl || null,
    snapshot_interval_s: input.snapshotIntervalS,
updated_at: new Date().toISOString(),
  };

  const { data, error } = await rawDb
    .from("mdvr_device_config")
    .upsert(payload, { onConflict: "bus_id" })
    .select("*")
    .single();

  if (error) {
    if (error.code === "42P01") {
      return { ok: false, error: "Database migration 20261130_mdvr_device_config.sql has not been applied yet.", status: 503 };
    }
    if (error.code === "23505") {
      return { ok: false, error: `Device ID '${input.deviceIdNo}' is already assigned to another bus.`, status: 409 };
    }
    return { ok: false, error: error.message || "Failed to save MDVR configuration.", status: 500 };
  }

  await writeAudit(actor, {
    action: "MDVR_CONFIG_UPDATED",
    entity: "bus",
    entityId: busId,
    newValue: { deviceIdNo: input.deviceIdNo, snapshotIntervalS: input.snapshotIntervalS },
  });

  return { ok: true, mdvr: mapMdvrRow(data) };
}

export const ClipRequestInputSchema = z
  .object({
    channel: z.enum(["CH1", "CH2", "CH3", "CH4"]).default("CH2"),
    resolution: z.enum(["720P", "1080P"]).default("1080P"),
    startedAt: z.string().refine((v) => Number.isFinite(Date.parse(v)), "Invalid start timestamp"),
    endedAt: z.string().refine((v) => Number.isFinite(Date.parse(v)), "Invalid end timestamp"),
    notes: z.string().trim().max(300).nullable().optional(),
    incidentId: z.string().uuid().nullable().optional(),
    tripId: z.string().max(128).nullable().optional(),
  })
  .refine((d) => Date.parse(d.endedAt) > Date.parse(d.startedAt), {
    message: "End time must be after start time.",
    path: ["endedAt"],
  })
  .refine((d) => Date.parse(d.endedAt) - Date.parse(d.startedAt) <= 30 * 60_000, {
    message: "Clip duration cannot exceed 30 minutes per request.",
    path: ["endedAt"],
  });

export type ClipRequestInput = z.infer<typeof ClipRequestInputSchema>;

export async function requestVideoClip(
  busId: number,
  input: ClipRequestInput,
  actorUserId: string
): Promise<{ ok: true; clip: BusVideoClip } | { ok: false; error: string; status: number }> {
  const { data: bus } = await db.from("buses").select("id").eq("id", busId).maybeSingle();
  if (!bus) return { ok: false, error: "Bus not found.", status: 404 };

  const { data, error } = await rawDb
    .from("mdvr_video_clips")
    .insert({
      bus_id: busId,
      trip_id: input.tripId || null,
      channel: input.channel,
      resolution: input.resolution,
      started_at: new Date(input.startedAt).toISOString(),
      ended_at: new Date(input.endedAt).toISOString(),
      status: "REQUESTED",
      incident_id: input.incidentId || null,
      requested_by: actorUserId,
      notes: input.notes || null,
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "42P01") {
      return { ok: false, error: "Database migration 20261130_mdvr_device_config.sql has not been applied yet.", status: 503 };
    }
    return { ok: false, error: error.message || "Failed to queue video clip request.", status: 500 };
  }

  return {
    ok: true,
    clip: {
      id: data.id,
      busId: Number(data.bus_id),
      tripId: data.trip_id ?? null,
      channel: data.channel,
      resolution: data.resolution,
      startedAt: data.started_at,
      endedAt: data.ended_at,
      status: data.status,
      blobUrl: data.blob_url ?? null,
      fileSizeBytes: data.file_size_bytes != null ? Number(data.file_size_bytes) : null,
      incidentId: data.incident_id ?? null,
      notes: data.notes ?? null,
      error: data.error ?? null,
      createdAt: data.created_at,
    },
  };
}
