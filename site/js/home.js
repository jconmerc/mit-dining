// The welcome on a first visit, and the "Add to Home Screen" help for phones.
const $ = (id) => document.getElementById(id);

function remember(key) {
  try {
    localStorage.setItem(key, "1");
  } catch {}
}
function seen(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- welcome

if (!seen("dining-welcomed")) $("welcome").hidden = false;
$("welcomeok").addEventListener("click", () => {
  remember("dining-welcomed");
  $("welcome").hidden = true;
});

// ---------------------------------------------------------- home screen

// Already opened from the home screen: nothing to add.
const installed = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const ua = navigator.userAgent;
// iPads ask for the desktop site, so they say "Macintosh"; a touch screen gives them away.
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);

// Chrome on Android offers its own install prompt once the page qualifies.
let offer = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  offer = event;
});
window.addEventListener("appinstalled", () => {
  $("install").hidden = true;
  $("howto").hidden = true;
});

const SHARE = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" /><path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" /></svg>`;
const ADD = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.5v7M8.5 12h7" /></svg>`;
const DOTS = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="12" cy="19" r="1.4" /></svg>`;

const STEPS = ios
  ? [
      `Tap the Share button ${SHARE} at the bottom of Safari. On an iPad, or in Chrome, it's at the top right.`,
      `Scroll down and tap <b>Add to Home Screen</b> ${ADD}.`,
      `Tap <b>Add</b>.`,
    ]
  : [`Tap the menu ${DOTS} at the top right of Chrome.`, `Tap <b>Add to Home screen</b> or <b>Install app</b>.`, `Tap <b>Install</b> or <b>Add</b>.`];

if (!installed && (ios || android)) $("install").hidden = false;

$("install").addEventListener("click", async () => {
  if (offer) {
    offer.prompt();
    const { outcome } = await offer.userChoice;
    offer = null;
    if (outcome === "accepted") $("install").hidden = true;
    return;
  }
  $("howtosteps").innerHTML = STEPS.map((step) => `<li>${step}</li>`).join("");
  $("howto").hidden = false;
  $("howtook").focus();
});
$("howtook").addEventListener("click", () => ($("howto").hidden = true));
$("howto").addEventListener("click", (event) => {
  if (event.target === $("howto")) $("howto").hidden = true;
});
