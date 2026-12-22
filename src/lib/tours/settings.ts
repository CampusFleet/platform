import type { TourStep } from "@/components/tour/TourProvider";
/**
 * Coach-mark tour on the shared Settings page (SettingsView, every role's /<portal>/settings).
 * Runs only in a browser tab, not in the installed app (display-mode standalone).
 * Anchors: install row and button (settings/DataSection), "Notifications on this phone" (settings/PushNotificationsRow).
 */
export const SETTINGS_INSTALL_TOUR_ID = "settings-install-v1";
export const settingsInstallTourSteps: TourStep[] = [
  {
    anchor: "settings-install-why",
    title: "Why install the app",
    description: "Roll call and bus alerts arrive reliably in the installed app. On iPhone only there (iOS 16.4+).",
  },
  {
    anchor: "settings-install-button",
    title: "Install the app",
    description: "“Install App” opens the download page with the right CampusFleet app for your device (and Add to Home Screen steps on iPhone).",
    side: "top",
  },
  {
    anchor: "settings-push-switch",
    title: "Notifications on this phone",
    description: "Turn this switch on so alerts reach this phone even when the app is closed.",
  },
  {
    anchor: "settings-push-status",
    title: "What the word means",
    description: "“On”, “Off”, “Blocked” (allow it in browser settings) or “Install the app first on iPhone”.",
  },
];
