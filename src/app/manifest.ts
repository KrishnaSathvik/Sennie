import type { MetadataRoute } from "next";

/** What a phone shows when Sennie is added to its home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sennie",
    short_name: "Sennie",
    description: "An AI companion you can talk to, play music for and share your world with.",
    start_url: "/talk",
    // Stays in the browser. As an app of its own, an iPhone would give it separate storage, and a guest would not find their conversations.
    display: "browser",
    background_color: "#fbf8f3",
    theme_color: "#fbf8f3",
    icons: [
      { src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
