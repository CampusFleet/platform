import { HELP_HREF } from "./help-href";
import type { Guide } from "./types";
import {
  TEACHER_ATTENDANCE_TOUR_ID,
  TEACHER_COMMUTE_TOUR_ID,
  TEACHER_GATE_PASSES_TOUR_ID,
  TEACHER_HUB_TOUR_ID,
  TEACHER_TIMETABLE_TOUR_ID,
} from "@/lib/tours/teacher";

/**
 * Teacher "How it works" (docs/GUIDE_BRIEF.md). Words match TeacherHubDashboard, TeacherAttendanceView,
 * TeacherGatePassesView, TeacherScheduleShiftView/DayCard, TeacherBusSettings and CommuteHome (teacher view).
 */
export const teacherGuide: Guide = {
  role: "teacher",
  version: 2,
  title: "How it works",
  intro: "See who came by bus, answer leave-early requests, set your class timetable and manage your own bus.",
  helpHref: HELP_HREF.teacher,
  welcome: [
    {
      title: "Who came by bus",
      body: "Attendance and arrivals shows which students in your classes boarded a bus today.",
      href: "/teacher/attendance",
      icon: "users",
    },
    {
      title: "Gate passes",
      body: "Students ask to go home on an earlier bus. You approve or decline, and they are told.",
      href: "/teacher/gate-passes",
      icon: "list",
    },
    {
      title: "Class timetable",
      body: "Pick the bus to campus and the bus home for each day. Student passes follow it.",
      href: "/teacher/schedule",
      icon: "calendar",
    },
    {
      title: "Your own bus",
      body: "Set your route, stop and shifts in Settings. My commute then shows your bus.",
      href: "/teacher/settings",
      icon: "bus",
    },
  ],
  tasks: [
    {
      id: "desk",
      title: "Find your way around Teacher desk",
      summary: "Today's numbers and the screens you use most.",
      tryHref: "/teacher",
      tryLabel: "Open Teacher desk",
      tourId: TEACHER_HUB_TOUR_ID,
      steps: [
        "Open Teacher desk. The numbers at the top are for today.",
        "“Gate passes” shows how many leave-early requests are waiting for you.",
        "Under “What do you need?”, tap a card to open that screen.",
        "“Your classes” lists the classes linked to your profile.",
      ],
    },
    {
      id: "attendance",
      title: "See who boarded today",
      summary: "Bus arrivals for students in your classes.",
      tryHref: "/teacher/attendance",
      tryLabel: "Open attendance",
      tourId: TEACHER_ATTENDANCE_TOUR_ID,
      steps: [
        "On Teacher desk, tap “Attendance and arrivals”.",
        "Pick a class, or keep “All classes”.",
        "Tap “Not boarded” to see who has not checked in on a bus.",
        "Search by student, bus or stop.",
        "Tap “Refresh” after the morning buses arrive.",
      ],
    },
    {
      id: "gate-passes",
      title: "Answer a leave-early request",
      summary: "Approve or decline a gate pass.",
      tryHref: "/teacher/gate-passes",
      tryLabel: "Open gate passes",
      tourId: TEACHER_GATE_PASSES_TOUR_ID,
      steps: [
        "On Teacher desk, tap “Gate passes”. New requests are under “Waiting”.",
        "Read the bus they want and their reason.",
        "Add a note for the student if you like.",
        "Tap “Approve” to book them on that bus and free their usual seat.",
        "Tap “Don't approve” to keep their usual bus home. Either way the student is told.",
      ],
    },
    {
      id: "timetable",
      title: "Set your class timetable",
      summary: "The bus to campus and the bus home for each weekday.",
      tryHref: "/teacher/schedule",
      tryLabel: "Open timetable",
      tourId: TEACHER_TIMETABLE_TOUR_ID,
      steps: [
        "On Teacher desk, tap “Class timetable” and pick your class.",
        "Use a quick preset, or set each day by hand.",
        "For each day, choose “Bus to campus” and “Bus home”.",
        "No classes that day? Tap “Mark day off”. Student passes are off that day.",
        "Tap “Save timetable”. Student passes and the crew's lists update.",
      ],
    },
    {
      id: "my-bus",
      title: "Set up your own bus",
      summary: "Route, stop, shifts and days you ride.",
      tryHref: "/teacher/settings",
      tryLabel: "Open Settings",
      steps: [
        "Open Settings and find “My bus”.",
        "Choose your route, then your pickup stop.",
        "Choose your morning bus and bus home, or “I don't take it”.",
        "Pick the days you ride and tap “Save bus settings”.",
        "You are added to the bus from the next boarding chart.",
      ],
    },
    {
      id: "commute",
      title: "Check your bus today",
      summary: "Your bus, times, stop and seat.",
      tryHref: "/teacher/commute",
      tryLabel: "Open My commute",
      tourId: TEACHER_COMMUTE_TOUR_ID,
      steps: [
        "On Teacher desk, tap “My commute”.",
        "The big number is your bus. “Departs” and “At your stop” are today's times.",
        "“Reaches campus” is about when you arrive, with the ride time. “(estimated)” means it may change.",
        "Your seat shows once it is assigned. Teachers get front seats.",
        "Tap “Call conductor” to reach the crew.",
        "If you see “No bus assigned yet”, tap “Set my bus” and check your settings.",
      ],
    },
  ],
  faqs: [
    {
      q: "I don't see any classes.",
      a: "Your classes are linked by the transport office. Ask them to link your classes to your profile.",
    },
    {
      q: "A student says they came by bus but shows “Not boarded”.",
      a: "Tap “Refresh”. A student shows as boarded once the bus checks them in. The list is for today only.",
    },
    {
      q: "What happens when I approve a gate pass?",
      a: "The student is booked on the bus they picked, their usual seat home is freed, and they are told.",
    },
    {
      q: "What does “Mark day off” do?",
      a: "No bus is planned for that class on that day, and student passes for the class are off that day.",
    },
    {
      q: "Can I set the timetable for all my classes at once?",
      a: "Yes. If you have more than one class, tick “Apply changes to all my classes” before saving.",
    },
    {
      q: "I saved my bus settings but no bus shows.",
      a: "You are added from the next boarding chart, usually within 5 minutes. Tap “Check again” on My commute.",
    },
  ],
};
