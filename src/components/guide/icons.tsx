import { AlertTriangle, BusFront, CalendarDays, Camera, IndianRupee, LayoutList, Map, MessageSquare, QrCode, Route, ScanLine, Settings, ShieldAlert, Ticket, Users, Armchair } from "lucide-react";
import type { WelcomeCard } from "@/lib/guides/types";

export const GUIDE_ICONS: Record<WelcomeCard["icon"], typeof BusFront> = {
  pass: Ticket,
  map: Map,
  bus: BusFront,
  pay: IndianRupee,
  scan: ScanLine,
  list: LayoutList,
  seat: Armchair,
  alert: AlertTriangle,
  camera: Camera,
  route: Route,
  users: Users,
  money: IndianRupee,
  calendar: CalendarDays,
  settings: Settings,
  chat: MessageSquare,
  sos: ShieldAlert,
};
export { QrCode };
