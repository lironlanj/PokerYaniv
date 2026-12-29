// © 2026 לירון לנגר. כל הזכויות שמורות.
// Where the shared data lives: one encrypted JSON file inside a GitHub repo.
//   repo: "USERNAME/REPO"  (the same repo that hosts the site on GitHub Pages)
// Leave repo empty to run in local DEMO mode (data kept in this browser only).
export const GITHUB = {
  repo: "LironLanj/PokerYaniv",
  branch: "main",
  path: "db/poker.enc.json",
  apiBase: "https://api.github.com",
};

// Local testing against tools/dev_server.py:  http://127.0.0.1:8080/?dev
const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
if (isLocal && new URLSearchParams(location.search).has("dev")) {
  Object.assign(GITHUB, { repo: "dev/poker", apiBase: location.origin + "/api" });
}

export const APP_NAME = "פוקר יניב";
