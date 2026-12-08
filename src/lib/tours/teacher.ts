import type { TourStep } from "@/components/tour/TourProvider";

/**
 * Coach-mark tours for the teacher portal.
 * Every anchor matches a data-tour attribute on a real element. Never mention trip ids or codes.
 */

/** Teacher desk (TeacherHubDashboard, /teacher). */
export const TEACHER_HUB_TOUR_ID = "teacher-hub-v1";

export const teacherHubTourSteps: TourStep[] = [
  {
    anchor: "teacher-hub-stats",
    title: "Today at a glance",
    description: "Your classes, students, who arrived by bus today and gate passes waiting for you.",
  },
  {
    anchor: "teacher-hub-attendance",
    title: "Attendance and arrivals",
    description: "See which students in your classes boarded a bus today.",
  },
  {
    anchor: "teacher-hub-gate-passes",
    title: "Gate passes",
    description: "Leave-early requests from your students. The badge shows how many are waiting.",
  },
  {
    anchor: "teacher-hub-timetable",
    title: "Class timetable",
    description: "Pick the bus to campus and the bus home for each weekday of a class.",
  },
  {
    anchor: "teacher-hub-commute",
    title: "My commute",
    description: "Your own bus today: number, times, stop and seat.",
  },
];

/** Attendance and arrivals (TeacherAttendanceView, /teacher/attendance). */
export const TEACHER_ATTENDANCE_TOUR_ID = "teacher-attendance-v1";

export const teacherAttendanceTourSteps: TourStep[] = [
  {
    anchor: "teacher-attendance-stats",
    title: "Today's count",
    description: "How many students are in the class, how many boarded and how many have not.",
  },
  {
    anchor: "teacher-attendance-filters",
    title: "Pick a class and status",
    description: "Choose a class or “All classes”, then “Boarded” or “Not boarded”.",
  },
  {
    anchor: "teacher-attendance-search",
    title: "Find a student",
    description: "Search by student name, bus number or stop.",
  },
  {
    anchor: "teacher-attendance-list",
    title: "Who boarded",
    description: "Each student with their stop, bus and the time they boarded today.",
    side: "top",
  },
  {
    anchor: "teacher-attendance-refresh",
    title: "Refresh",
    description: "Tap “Refresh” after the morning buses arrive to load the latest check-ins.",
  },
];

/** Gate passes (TeacherGatePassesView, /teacher/gate-passes). Request steps show when a request waits. */
export const TEACHER_GATE_PASSES_TOUR_ID = "teacher-gate-passes-v1";

export const teacherGatePassesTourSteps: TourStep[] = [
  {
    anchor: "teacher-gate-filter",
    title: "Requests by status",
    description: "New requests are under “Waiting”. Past answers are under “Approved” and “Not approved”.",
  },
  {
    anchor: "teacher-gate-request",
    title: "A leave-early request",
    description: "The student, the earlier bus they want and their reason.",
  },
  {
    anchor: "teacher-gate-note",
    title: "Note for the student",
    description: "Optional. The student sees this note with your answer.",
  },
  {
    anchor: "teacher-gate-approve",
    title: "Approve",
    description: "Books the student on the bus they picked and frees their usual seat home.",
  },
  {
    anchor: "teacher-gate-decline",
    title: "Don't approve",
    description: "Keeps their usual bus home. Either way the student is told.",
  },
];

/** Class timetable (TeacherScheduleShiftView, /teacher/schedule). */
export const TEACHER_TIMETABLE_TOUR_ID = "teacher-timetable-v1";

export const teacherTimetableTourSteps: TourStep[] = [
  {
    anchor: "teacher-schedule-classes",
    title: "Pick a class",
    description: "Tap a class to edit its week. The selected class has a coloured border.",
  },
  {
    anchor: "teacher-schedule-presets",
    title: "Quick presets",
    description: "Fill the whole week in one go, then adjust single days by hand.",
  },
  {
    anchor: "teacher-schedule-day",
    title: "One day",
    description: "Choose “Bus to campus” and “Bus home” for each day with classes.",
    side: "top",
  },
  {
    anchor: "teacher-schedule-day-off",
    title: "No classes that day",
    description: "“Mark day off” plans no bus for the class. Student passes are off that day.",
  },
  {
    anchor: "teacher-schedule-save",
    title: "Save timetable",
    description: "Nothing changes until you tap “Save timetable”. Passes and crew lists then update.",
    side: "top",
  },
];

/** My commute (CommuteHome audience="teacher", /teacher/commute). Shares the commute card's anchors. */
export const TEACHER_COMMUTE_TOUR_ID = "teacher-commute-v2";

export const teacherCommuteTourSteps: TourStep[] = [
  {
    anchor: "student-bus-number",
    title: "Your bus today",
    description: "Your bus number, route and shift for today, from your bus settings.",
  },
  {
    anchor: "student-departs",
    title: "When it leaves",
    description: "“Departs” is when the bus starts its run. “At your stop” is your pickup stop, set under “My bus”.",
  },
  {
    anchor: "student-reaches",
    title: "When you arrive",
    description: "About when the bus reaches campus or your stop, and the ride time. “Estimated” means it may change.",
  },
  {
    anchor: "student-seat",
    title: "Your seat",
    description: "Shows once the boarding chart gives you a seat. Teachers get front seats.",
  },
  {
    anchor: "student-call-conductor",
    title: "Call the conductor",
    description: "Tap to phone the conductor of today's bus.",
  },
];
