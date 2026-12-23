import { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CampusFleet | Smart University Transit",
    short_name: "CampusFleet",
    description: "Safe, guaranteed & stress-free campus commute. redBus-style seat reservations, 15s live bus GPS radar, and cryptographic digital QR passes.",
    start_url: "/",
    id: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0f172a",
    theme_color: "#7c3aed",
    // From tools/gen-brand.mjs (CampusFleet mark). Maskable keeps the mark inside the 80% safe zone.
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: "Live Bus Radar",
        url: "/portal/tracker",
        description: "Track fleet GPS coordinates and stop arrival ETA",
      },
      {
        name: "Digital QR Pass",
        url: "/portal/pass",
        description: "View encrypted rotating student QR pass",
      },
      {
        name: "Reserve Seat",
        url: "/portal/booking",
        description: "Book a guaranteed seat on your commute shift",
      },
    ],
  };
}
