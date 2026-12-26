import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { DRIVER_CABIN_CAMERA_TOUR_ID, DRIVER_HOME_TOUR_ID } from "@/lib/tours/driver";

/**
 * "How it works" for the driver console (/driver, src/components/driver/DriverConsole.tsx).

 */
export const driverGuide: Guide = {
  role: "driver",
  version: 4,
  title: "How the driver console works",
  intro: "Your trip for today, the stops in order, and help when something goes wrong. Everything is on the Drive screen.",
  helpHref: HELP_HREF.driver,
  welcome: [
    {
      title: "Your trip is ready for you",
      body: "The transport manager assigns your bus and route. Open Drive to see today's trip. You do not pick a bus.",
      href: "/driver",
      icon: "bus",
    },
    {
      title: "Start the trip to share the bus",
      body: "Allow location, then tap “Start trip”. Students see where the bus is while the trip runs.",
      href: "/driver",
      icon: "route",
    },
    {
      title: "The stops move on as you drive",
      body: "Near the next stop the app moves on by itself. You can also tap “Arrived at” the stop.",
      href: "/driver",
      icon: "map",
    },
    {
      title: "Your trip can change on the way",
      body: "If buses merge at a merge stop or evening runs are combined, you get a notice. Follow the stops shown in Drive.",
      href: "/driver",
      icon: "route",
    },
    {
      title: "SOS is always one tap away",
      body: "Tap the red “SOS · Report a problem” button to tell the transport office about a breakdown, traffic or an emergency.",
      href: "/driver",
      icon: "sos",
    },
  ],
  tasks: [
    {
      id: "driver-see-trip",
      title: "See today's trip",
      summary: "Check which bus, route and shift you drive before you leave.",
      steps: [
        "Open Drive. The trip card shows your bus number, route and shift times.",
        "The conductor's name is under the route when one is assigned.",
        "If you drive more than one run today, the strip on top shows them. The current run is picked for you.",
        "“No trip assigned today” means the manager has not given you a bus yet. Call the transport office.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
      tourId: DRIVER_HOME_TOUR_ID,
    },
    {
      id: "driver-start",
      title: "Start a trip",
      summary: "Starting the trip shares the bus position with students and the office.",
      steps: [
        "Open Drive and allow location when the phone asks.",
        "Check the GPS tile. It shows how exact the position is, or “No fix” while it searches.",
        "Tap “Start trip”. The badge changes to “On route”.",
        "“Sharing location” shows at the bottom while the trip runs. Keep the Drive screen open.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
      tourId: DRIVER_HOME_TOUR_ID,
    },
    {
      id: "driver-stops",
      title: "Arrive at the next stop",
      summary: "The stop list shows where to go next and how many riders wait there.",
      steps: [
        "The next stop has a “Next” badge and the distance to it.",
        "A number next to a stop is how many riders to pick up there.",
        "Within 150 m of the next stop the app moves on by itself.",
        "Or tap “Arrived at” and the stop name when you stop there.",
        "Tap “Navigate” for driving directions to the next stop in Google Maps.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
      tourId: DRIVER_HOME_TOUR_ID,
    },
    {
      id: "driver-sos",
      title: "Report a problem (SOS)",
      summary: "Tell the transport office right away about a breakdown, traffic or an emergency.",
      steps: [
        "Tap the red “SOS · Report a problem” button under the trip card.",
        "Pick what happened: “Bus breakdown”, “Traffic jam or road blocked” or “Medical emergency or accident”.",
        "Your bus is sent with the report, and your location when the GPS has a fix.",
        "Wait for “Reported to the transport office.” If it says it was not sent, try again or call the office.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
      tourId: DRIVER_HOME_TOUR_ID,
    },
    {
      id: "driver-fuel-bill",
      title: "Add a fuel bill",
      summary: "Take a photo of the fuel bill at the pump for today's bus.",
      steps: [
        "Stand next to your bus at the pump. Tap “Add fuel bill” under the SOS button.",
        "Allow the camera and location. Hold the bill flat and tap “Take photo”.",
        "Type the “Litres” and the “Amount (₹)” from the bill. Type the odometer if asked.",
        "Tap “Save bill”. It shows the price per litre and any warnings.",
        "You can only add a bill for today's bus, and only within 300 m of it.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
    },
    {
      id: "driver-past-stop",
      title: "Students still on board past their stop",
      summary: "The app warns you when a student did not get off at their stop.",
      steps: [
        "A yellow alert on the trip card lists each student, their drop stop and where the bus is now.",
        "Tell the conductor so they can check on the student.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
    },
    {
      id: "driver-cabin-camera",
      title: "Use the cabin camera",
      summary: "The phone camera marks students on and off the bus by face.",
      when: (ctx) => ctx.locks.faceId,
      steps: [
        "Scroll down to “Cabin camera” and tap “Start camera”. Allow the camera.",
        "Place the phone so faces at the door are in the frame.",
        "Use “Getting on” or “Getting off” to say which way people are going.",
        "With “Auto scan on” a steady face is checked by itself. Or tap “Scan now”.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
      tourId: DRIVER_CABIN_CAMERA_TOUR_ID,
    },
    {
      id: "driver-end",
      title: "End the trip",
      summary: "End the trip at the last stop so location sharing stops.",
      steps: [
        "Tap “End trip”.",
        "Check the question “End this trip?” and tap “End trip” again.",
        "Location sharing stops and the card shows “Trip completed”.",
        "If you have another run today, it becomes the current trip.",
      ],
      tryHref: "/driver",
      tryLabel: "Open Drive",
      tourId: DRIVER_HOME_TOUR_ID,
    },
  ],
  faqs: [
    {
      q: "The GPS tile says “No fix”. Can I still drive?",
      a: "Yes, you can start the trip. The bus position is shared once the phone finds GPS. Move to open sky and keep the Drive screen open.",
    },
    {
      q: "It says location permission is off.",
      a: "Allow location for this site in your browser or phone settings, then reload Drive. Without it students cannot see the bus.",
    },
    {
      q: "It says “No trip assigned today”.",
      a: "The transport manager has not assigned you a bus for today, or your login is not linked to a driver profile. Call the transport office.",
    },
    {
      q: "Can I choose a different bus or run?",
      a: "No. The transport manager assigns your bus and runs. The current run is picked for you and moves on when you end a trip.",
    },
    {
      q: "It says “End the current run before starting the next one”.",
      a: "Another of your trips is still running. Open it, tap “End trip”, then start the next one.",
    },
    {
      q: "The stop list moved on before I reached the stop.",
      a: "The app moves on when the bus is within 150 m of the next stop. Keep driving the route; the list now shows the stop after it.",
    },
    {
      q: "Does closing the app stop sharing the bus?",
      a: "Yes. The position is shared only while the Drive screen is open and the trip is running. Keep it open until you end the trip.",
    },
  ],
};
