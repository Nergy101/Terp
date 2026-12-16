import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { useTerp } from "./store";
import { startUsageTracking } from "./lib/usageTracking";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/800.css";
import "./theme/graphite.css";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: false,
    },
  },
});

// `/?demo` (dev builds only): answer every backend command with made-up data, for screenshots.
// The dynamic import keeps the demo data out of production bundles.
const demoHost =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has("demo")
    ? import("./demo/mockTauri").then((m) => m.installDemoHost())
    : Promise.resolve();

// Apply the persisted theme before first paint (dark by default).
document.documentElement.dataset.theme = useTerp.getState().theme;

void demoHost.then(() => {
  startUsageTracking();
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </React.StrictMode>,
  );
});
