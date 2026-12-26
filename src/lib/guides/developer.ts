import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { DEV_INBOX_TOUR_ID } from "@/lib/tours/developer";

/** "How it works" for the developer portal (src/app/developer). */
export const developerGuide: Guide = {
  role: "developer",
  version: 2,
  title: "Welcome, developer",
  intro: "See every error any role hits, with the request that caused it, and track the fix. Install the bus card readers and door displays.",
  helpHref: HELP_HREF.developer,
  welcome: [
    { title: "Error inbox", body: "Errors from the server and from browsers, grouped by kind.", href: "/developer", icon: "alert" },
    { title: "Bus devices", body: "Install, set up again or remove each bus's card reader and door display.", href: "/developer/devices", icon: "settings" },
  ],
  tasks: [
    {
      id: "read-error",
      title: "Find out what went wrong",
      summary: "Each error keeps its latest requests: who, which page, the stack and the server log.",
      steps: [
        "Open Errors. “Open” shows errors nobody has handled.",
        "Tap an error to see its details.",
        "Pick an occurrence to see its request, user, role, stack and log lines.",
        "Tap “Copy” to paste it into a bug report.",
      ],
      tryHref: "/developer",
      tryLabel: "Open Errors",
      tourId: DEV_INBOX_TOUR_ID,
    },
    {
      id: "close-error",
      title: "Mark an error fixed or ignored",
      summary: "Fixed errors come back as open if they happen again.",
      steps: ["Open the error.", "Tap “Mark fixed” after the fix is live, or “Ignore” for noise.", "Ignored errors send no more alerts."],
      tryHref: "/developer",
      tryLabel: "Open Errors",
    },
    {
      id: "install-reader",
      title: "Install a bus card reader",
      summary: "Wire an ESP32 and an RC522, plug it in by USB and follow the steps. Use Chrome or Edge, or Chrome on Android.",
      steps: [
        "Open Devices, pick the campus, then find the bus.",
        "Wire the reader as the drawing shows, then connect the board with a USB data cable.",
        "Tap “Set up reader”. Install the firmware if asked, then pick the bus Wi-Fi and type its password.",
        "Send the bus key. Only this board can open it; the bus's old reader stops working.",
        "Tap a card to test, then fit the reader at the bus door.",
        "The transport engineer switches the reader on. Until then it marks no one on board.",
      ],
      tryHref: "/developer/devices",
      tryLabel: "Open Devices",
    },
    {
      id: "install-door-display",
      title: "Install a bus door display",
      summary: "A screen at the bus door shows a QR code that changes every 2 seconds. Students scan it when they board.",
      steps: [
        "Open Devices, pick the campus, then find the bus.",
        "Wire the clock and the screen with the wiring guide, with the USB cable unplugged.",
        "Connect the board by USB: Chrome or Edge on a computer, or the CampusFleet Staff app on an Android phone.",
        "Tap “Set up display” and choose the board. The firmware installs and the bus key goes to the display sealed.",
        "Check the screen: it shows the bus number and a QR code that changes every 2 seconds.",
        "Tap “Check display” and scan its QR to check the clock. Check again when it shows “Check the clock”.",
        "Fit it at the door. It works without internet. The transport engineer switches it on.",
      ],
      tryHref: "/developer/devices",
      tryLabel: "Open Devices",
    },
    {
      id: "remove-device",
      title: "Remove or replace a device",
      summary: "Remove a broken or moved reader or display, or put a new board on the bus.",
      steps: [
        "Open Devices, pick the campus, then find the bus.",
        "To replace, tap “Set up again” on the bus with the new board. The old one stops working.",
        "To remove, tap “Remove” on the reader or display. The bus shows “No reader installed” to the engineer.",
        "A bus with no device is not live: students there do not see “Link RFID card”.",
      ],
      tryHref: "/developer/devices",
      tryLabel: "Open Devices",
    },
  ],
  faqs: [
    { q: "Why are some values “[removed]”?", a: "Passwords, codes, tokens, keys and cookies are removed before an error is saved. Photos show only their size." },
    { q: "When am I notified?", a: "For a new error, one that comes back after “Mark fixed”, or a spike (10 or more in an hour and five times the hour before). At most once an hour per error." },
    { q: "How long are errors kept?", a: "30 days." },
    {
      q: "I installed a reader but students do not see it.",
      a: "A device works only when it is installed and the transport engineer switched it on for that bus. Ask them to switch it on.",
    },
  ],
};
