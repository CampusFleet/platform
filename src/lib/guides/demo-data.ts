/**
 * Demo data for practice mode only (src/components/guide/practice). Every value is visibly fake and every
 * practice screen carries a "Practice" banner, so nothing here can be mistaken for the user's real data
 * (AGENTS.md "no placeholder data as real"). Never import this outside src/components/guide/**.
 */
export const DEMO = {
  student: { name: "Demo Student", idCode: "DEMO-0001" },
  teacher: { name: "Demo Teacher" },
  driver: { name: "Demo Driver" },
  conductor: { name: "Demo Conductor" },
  bus: { number: 0, label: "Practice bus", registration: "DEMO 0000", capacity: 32 },
  route: { name: "Practice route" },
  shift: { name: "Morning pick-up (practice)", start: "07:45" },
  stops: [
    { id: "d1", name: "Practice stop A", time: "07:45" },
    { id: "d2", name: "Practice stop B", time: "07:58" },
    { id: "d3", name: "Practice stop C", time: "08:10" },
    { id: "d4", name: "Campus gate (practice)", time: "08:30" },
  ],
  fee: { amount: 1000, label: "Practice fee" },
  /** Later and earlier buses home (student leave early, teacher gate passes and timetable). */
  homeShift: { name: "Evening drop (practice)", start: "16:30", departs: "4:30 PM" },
  earlyShift: { name: "Early drop (practice)", start: "13:30", departs: "1:30 PM" },
  zones: { mine: "Practice zone 1", other: "Practice zone 2" },
  class: { name: "Practice class", section: "P" },
  reason: "Practice reason: doctor's appointment",
  riders: [
    { id: "r1", name: "Practice rider 1", seat: 3, stop: "Practice stop A" },
    { id: "r2", name: "Practice rider 2", seat: 7, stop: "Practice stop A" },
    { id: "r3", name: "Practice rider 3", seat: 12, stop: "Practice stop B" },
    { id: "r4", name: "Practice rider 4", seat: 15, stop: "Practice stop C" },
  ],
  /** On the chart without a seat (conductor seat map practice). */
  unseatedRider: { id: "r5", name: "Practice rider 5", stop: "Practice stop B" },
  // Staff practice (transport manager, transport admin, admin).
  bus2: { label: "Practice bus 2" },
  driver2: { name: "Demo Driver 2" },
  conductor2: { name: "Demo Conductor 2" },
  recorder: {
    deviceId: "DEMO-REC-01",
    plate: "DEMO 0000",
    channels: [
      { id: "CH1", name: "Front door (practice)" },
      { id: "CH2", name: "Cabin (practice)" },
      { id: "CH3", name: "Rear (practice)" },
    ],
  },
  incident: { type: "Unknown person at the door (practice)" },
  payment: { reference: "DEMO-REF-0001" },
  user: { name: "Practice User", email: "practice.user@example.invalid" },
  repair: { item: "Practice brake check", serial: 0 },
} as const;
